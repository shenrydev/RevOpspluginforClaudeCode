// Compares two exports of the same records, taken at two times, by a record
// ID column: which records were added, which were removed, and which
// changed, with the cells that changed for each one.
// Two tables in, counts and plain lines out. It reads no file, loads
// nothing and never reads the clock. It changes nothing and merges nothing.
//
// This file is the same, byte for byte, in GTM Agent Skills and in the GTM
// MCP Server, and a test in each pins its hash, so both give the same answer.
//
// The rules:
//   a record   is one row, known by the text in its ID cell, with the
//              spaces around it taken off. IDs are compared exactly, so
//              "a1" and "A1" are two records. An ID is shown cleaned and
//              cut, so an ID that holds characters that do not show, and
//              an ID shown as the same text as another, is said to be so.
//   added      the ID is in the newer table and not in the older one.
//   removed    the ID is in the older table and not in the newer one.
//   changed    the ID is in both, and at least one compared cell differs.
//   compared   every column whose header is in both tables, whatever the
//              column order, but not the ID column and not a column the
//              caller asked to leave out. Headers are matched without
//              regard to letter case. Cells are compared as text with the
//              spaces around them taken off, so "1,000" and "1000" differ.
//              When the two ID columns have different headers, a column
//              in one table with the header of the other table's ID column
//              has nothing to be compared with. It is listed, with the reason.
//   rows       a record is named by its row in its file. A table read from
//              a file carries the row of each record in rowNumbers, blank
//              rows counted. Without it the header is row 1 and the records
//              count from row 2.
//   left out   a row with no ID, and every row after the first that
//              carries an ID already seen in the same table. Each is
//              counted and listed.
"use strict";

const DEFAULT_LIMIT = 10;
// The most changed cells listed for one record, and the most cells shown
// beside an added or a removed record.
const FIELD_CAP = 8;
const CONTEXT_CELLS = 3;
// The most columns named in one line, and the most rows named in one line.
const NAME_CAP = 20;
const ROW_CAP = 10;
const MAX_IGNORED = 50;
const CELL = 40;

// Whole header names the record ID column is guessed from, best first.
const ID_NAMES = ["id", "record id", "account id", "contact id", "lead id", "opportunity id", "deal id", "company id", "customer id", "object id", "external id", "unique id", "uid", "key"];

const NOTE = "Records are matched by the ID column alone, and IDs are compared exactly. Cells are compared as text, so the same value written two ways counts as a change. This describes the two files. It does not say why anything changed.";

// A mistake in what was asked for. The message is written for a person.
class DiffError extends Error {}

// Text from a file is never put into a result raw. Control characters and
// text-direction characters become spaces, characters that show nothing
// (zero width characters, the soft hyphen and the tag characters) are taken
// out, and a long cell is cut.
function show(value, max) {
  const text = String(value === null || value === undefined ? "" : value)
    .replace(/[\u00ad\u200b-\u200d\u2060-\u2064\u{e0000}-\u{e007f}]/gu, "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, " ")
    .trim();
  return max && text.length > max ? text.slice(0, max - 1) + "\u2026" : text;
}

// How many characters of a text do not show: those that show() takes out
// and those it turns into a space.
function notShown(value) {
  const found = String(value).match(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu);
  return found === null ? 0 : found.length;
}

function commas(value) {
  return String(value).replace(/\B(?=(\d{3})+$)/g, ",");
}

function plural(value, one, many) {
  return `${commas(value)} ${value === 1 ? one : many}`;
}

const headerKey = (header) => String(header).trim().toLowerCase();
const cellOf = (row, index) => (index < row.length && row[index] !== undefined && row[index] !== null ? String(row[index]).trim() : "");
// The row of a record in its file: the one the reader gave, or its place
// in the table with the header as row 1.
const rowOf = (data, index) => (Array.isArray(data.rowNumbers) ? data.rowNumbers[index] : index + 2);

// The rows of one table by ID. The first row with an ID is the record. A
// row with no ID and a later row with the same ID are counted and left out.
function byId(data, idIndex) {
  const first = new Map();
  const noId = [];
  const repeats = [];
  data.rows.forEach((row, index) => {
    const id = cellOf(row, idIndex);
    if (id === "") noId.push(rowOf(data, index));
    else if (first.has(id)) repeats.push(rowOf(data, index));
    else first.set(id, index);
  });
  return { first, noId, repeats };
}

// before, after: { headers, rows }, each row a list of cells.
// options: { idBefore, idAfter, ignore: [header] }
//   idBefore and idAfter are the position of the ID column in each table.
//   ignore names columns that are not compared.
// Returns every difference, whole. report() is what cuts it down to size.
// A changed cell carries its position in each table (at), and a record its
// row in its file and its place in the table (index), so a caller can save
// the cells as written.
function compare(before, after, options) {
  const settings = options || {};
  const checkId = (data, index, which) => {
    if (!Number.isInteger(index) || index < 0 || index >= data.headers.length) throw new DiffError(`The ${which} file needs a record ID column.`);
  };
  checkId(before, settings.idBefore, "older");
  checkId(after, settings.idAfter, "newer");

  // Where each header sits in each table. Names are kept in maps, never as
  // the keys of an object, so a header such as "constructor" is only a name.
  const place = (headers) => {
    const map = new Map();
    headers.forEach((header, index) => {
      const key = headerKey(header);
      if (!map.has(key)) map.set(key, index);
    });
    return map;
  };
  const inBefore = place(before.headers);
  const inAfter = place(after.headers);
  const idKeys = [headerKey(before.headers[settings.idBefore]), headerKey(after.headers[settings.idAfter])];

  const ignored = new Map();
  const wanted = settings.ignore === undefined || settings.ignore === null ? [] : settings.ignore;
  if (!Array.isArray(wanted)) throw new DiffError("The columns to leave out must be a list of headers.");
  if (wanted.length > MAX_IGNORED) throw new DiffError(`At most ${MAX_IGNORED} columns can be left out.`);
  wanted.forEach((name) => {
    const key = headerKey(name);
    if (key === "") throw new DiffError("A column to leave out has no name.");
    if (!inBefore.has(key) && !inAfter.has(key)) throw new DiffError(`There is no column called ${show(name, 60)} in either file, so it cannot be left out.`);
    if (idKeys.includes(key)) throw new DiffError(`${show(name, 60)} is the record ID column. It cannot be left out.`);
    ignored.set(key, show(inAfter.has(key) ? after.headers[inAfter.get(key)] : before.headers[inBefore.get(key)], CELL));
  });

  // The compared columns, in the order of the newer table. A column whose
  // header is the header of the other table's ID column has no column to
  // be compared with, so it is kept on a list of its own.
  const compared = [];
  const onlyAfter = [];
  const idNamedAfter = [];
  after.headers.forEach((header, index) => {
    const key = headerKey(header);
    if (inAfter.get(key) !== index || index === settings.idAfter || ignored.has(key)) return;
    if (!inBefore.has(key)) onlyAfter.push(header);
    else if (inBefore.get(key) === settings.idBefore) idNamedAfter.push(header);
    else compared.push({ name: header, before: inBefore.get(key), after: index });
  });
  const onlyBefore = [];
  const idNamedBefore = [];
  before.headers.forEach((header, index) => {
    const key = headerKey(header);
    if (inBefore.get(key) !== index || index === settings.idBefore || ignored.has(key)) return;
    if (!inAfter.has(key)) onlyBefore.push(header);
    else if (inAfter.get(key) === settings.idAfter) idNamedBefore.push(header);
  });

  const old = byId(before, settings.idBefore);
  const now = byId(after, settings.idAfter);
  const added = [];
  const changed = [];
  let unchanged = 0;
  const perColumn = compared.map(() => 0);
  now.first.forEach((afterIndex, id) => {
    if (!old.first.has(id)) {
      added.push({ id, row: rowOf(after, afterIndex), index: afterIndex });
      return;
    }
    const beforeIndex = old.first.get(id);
    const fields = [];
    compared.forEach((column, position) => {
      const was = cellOf(before.rows[beforeIndex], column.before);
      const is = cellOf(after.rows[afterIndex], column.after);
      if (was === is) return;
      fields.push({ column: column.name, before: was, after: is, at: { before: column.before, after: column.after } });
      perColumn[position]++;
    });
    if (fields.length === 0) unchanged++;
    else changed.push({ id, rowBefore: rowOf(before, beforeIndex), rowAfter: rowOf(after, afterIndex), index: { before: beforeIndex, after: afterIndex }, fields });
  });
  const removed = [];
  old.first.forEach((beforeIndex, id) => {
    if (!now.first.has(id)) removed.push({ id, row: rowOf(before, beforeIndex), index: beforeIndex });
  });

  // IDs are compared exactly but shown cleaned and cut, so two different
  // IDs can be shown as the same text. Those shown texts are kept, so the
  // report can say so beside each such ID.
  const shownOnce = new Map();
  const shownAlike = new Set();
  const note = (id) => {
    const text = show(id, CELL);
    if (!shownOnce.has(text)) shownOnce.set(text, id);
    else if (shownOnce.get(text) !== id) shownAlike.add(text);
  };
  old.first.forEach((index, id) => note(id));
  now.first.forEach((index, id) => note(id));

  // A few cells beside an added or a removed record, so a person can tell
  // which record it is: the first columns that are not the ID.
  const context = (data, idIndex, entry) => {
    const cells = [];
    for (let index = 0; index < data.headers.length && cells.length < CONTEXT_CELLS; index++) {
      if (index !== idIndex) cells.push(cellOf(data.rows[entry.index], index));
    }
    return { id: entry.id, row: entry.row, cells };
  };

  return {
    idBefore: before.headers[settings.idBefore],
    idAfter: after.headers[settings.idAfter],
    records: { before: old.first.size, after: now.first.size },
    rows: { before: before.rows.length, after: after.rows.length },
    compared: compared.map((column) => column.name),
    onlyBefore,
    onlyAfter,
    idNamed: { before: idNamedBefore, after: idNamedAfter },
    ignored: Array.from(ignored.values()),
    added: added.map((entry) => context(after, settings.idAfter, entry)),
    removed: removed.map((entry) => context(before, settings.idBefore, entry)),
    changed,
    unchanged,
    shownAlike,
    byColumn: compared.map((column, position) => ({ column: column.name, records: perColumn[position] })).filter((entry) => entry.records > 0).sort((a, b) => b.records - a.records),
    noId: { before: old.noId, after: now.noId },
    repeats: { before: old.repeats, after: now.repeats },
  };
}

const written = (value) => (value === "" ? "(empty)" : `"${show(value, CELL)}"`);

// How many characters of a cell are shown on each side of the place where
// two cells first differ.
const WINDOW_BEFORE = 10;
const WINDOW_AFTER = 20;

// Two cells that differ can be shown the same: the change is past the cut,
// or it is in spacing or in characters that are cleaned before anything is
// shown. Then this says where they first differ. Returns null when the two
// are shown differently, and otherwise
// { at, before, after, onlyInSpacingOrHiddenCharacters }: at is the first
// character that differs, 1 being the first, and before and after are a
// short piece of each cleaned cell around it.
function difference(before, after) {
  if (written(before) !== written(after) && show(before) !== show(after)) return null;
  const firstApart = (a, b) => {
    let at = 0;
    while (at < a.length && at < b.length && a[at] === b[at]) at++;
    // Never point at the second half of a character that takes two.
    if (at > 0 && at < a.length && a.charCodeAt(at) >= 0xdc00 && a.charCodeAt(at) <= 0xdfff) at--;
    return at;
  };
  const cleanBefore = show(before);
  const cleanAfter = show(after);
  if (cleanBefore === cleanAfter) return { at: firstApart(before, after) + 1, before: null, after: null, onlyInSpacingOrHiddenCharacters: true };
  const at = firstApart(cleanBefore, cleanAfter);
  const piece = (text) => {
    let from = Math.max(0, at - WINDOW_BEFORE);
    let to = Math.min(text.length, at + WINDOW_AFTER);
    if (from > 0 && text.charCodeAt(from) >= 0xdc00 && text.charCodeAt(from) <= 0xdfff) from--;
    if (to < text.length && text.charCodeAt(to) >= 0xdc00 && text.charCodeAt(to) <= 0xdfff) to--;
    return (from > 0 ? "\u2026" : "") + text.slice(from, to) + (to < text.length ? "\u2026" : "");
  };
  return { at: at + 1, before: piece(cleanBefore), after: piece(cleanAfter), onlyInSpacingOrHiddenCharacters: false };
}

// What is said after two cells that are shown the same, or nothing.
function differenceText(found) {
  if (found === null) return "";
  if (found.onlyInSpacingOrHiddenCharacters) return `. The two differ only in spacing or in characters that do not show, first at character ${commas(found.at)}.`;
  return `. The two first differ at character ${commas(found.at)}: "${found.before}" became "${found.after}".`;
}

// What is said beside an ID that is not what it looks like: it holds
// characters that do not show, or another ID is shown as the same text.
// Returns { hidden, alike, text }, with text empty for a plain ID.
function idNote(id, shownAlike) {
  const hidden = notShown(id);
  const alike = Boolean(shownAlike) && shownAlike.has(show(id, CELL));
  const parts = [];
  if (hidden > 0) parts.push(`this ID holds ${plural(hidden, "character that does not show", "characters that do not show")}`);
  if (alike) parts.push("another ID is shown the same as this one");
  return { hidden, alike, text: parts.length === 0 ? "" : ` (${parts.join(", and ")})` };
}
// The keys an entry of the structured result carries for such an ID.
function idKeys(found) {
  const keys = {};
  if (found.hidden > 0) keys.idCharactersNotShown = found.hidden;
  if (found.alike) keys.idShownLikeAnother = true;
  return keys;
}
const nameList = (names) => names.slice(0, NAME_CAP).map((name) => show(name, CELL)).join(", ") + (names.length > NAME_CAP ? `, and ${commas(names.length - NAME_CAP)} more` : "");
const rowList = (rows) => rows.slice(0, ROW_CAP).join(", ") + (rows.length > ROW_CAP ? `, and ${commas(rows.length - ROW_CAP)} more` : "");

// Turns a result into { lines, data }: a text summary and the same counts
// and rows as an object. limit: how many records of each kind are listed.
function report(result, limit) {
  const most = limit === undefined || limit === null ? DEFAULT_LIMIT : limit;
  const lines = [];
  const out = (line) => lines.push(line);
  const sameHeader = headerKey(result.idBefore) === headerKey(result.idAfter);

  out(`Records: ${commas(result.records.before)} in the older file, ${commas(result.records.after)} in the newer file`);
  out(`Columns used: ${show(result.idAfter, CELL)} (record ID)${sameHeader ? "" : `, ${show(result.idBefore, CELL)} (record ID in the older file)`}`);
  out(result.compared.length === 0 ? "Compared: no column. The two files share no header but the record ID, so only added and removed records can be told." : `Compared: ${plural(result.compared.length, "column that is", "columns that are")} in both files: ${nameList(result.compared)}`);
  if (result.onlyBefore.length > 0) out(`Only in the older file, so not compared: ${nameList(result.onlyBefore)}`);
  if (result.onlyAfter.length > 0) out(`Only in the newer file, so not compared: ${nameList(result.onlyAfter)}`);
  if (result.idNamed.before.length > 0) out(`In the older file, not compared, because its header is the header of the newer file's record ID column: ${nameList(result.idNamed.before)}`);
  if (result.idNamed.after.length > 0) out(`In the newer file, not compared, because its header is the header of the older file's record ID column: ${nameList(result.idNamed.after)}`);
  if (result.ignored.length > 0) out(`Left out as asked: ${nameList(result.ignored)}`);
  out(NOTE);

  out("");
  out(`Added: ${commas(result.added.length)} (in the newer file only)`);
  out(`Removed: ${commas(result.removed.length)} (in the older file only)`);
  out(`Changed: ${commas(result.changed.length)} (in both, with at least one compared cell that differs)`);
  out(`Unchanged: ${commas(result.unchanged)}`);

  const columns = result.byColumn.slice(0, NAME_CAP);
  if (columns.length > 0) {
    out("");
    out("Changes by column");
    const width = Math.max(6, ...columns.map((entry) => show(entry.column, CELL).length));
    out(`${"Column".padEnd(width)}  Records changed`);
    columns.forEach((entry) => out(`${show(entry.column, CELL).padEnd(width)}  ${commas(entry.records).padStart(15)}`));
    if (result.byColumn.length > columns.length) out(`Capped: ${plural(result.byColumn.length - columns.length, "more column is", "more columns are")} not shown.`);
  }

  const changed = result.changed.slice(0, most).map((entry) => ({
    id: show(entry.id, CELL),
    ...idKeys(idNote(entry.id, result.shownAlike)),
    rowBefore: entry.rowBefore,
    rowAfter: entry.rowAfter,
    cellsChanged: entry.fields.length,
    // A cell whose two sides are shown the same also says where they differ.
    cells: entry.fields.slice(0, FIELD_CAP).map((field) => {
      const found = difference(field.before, field.after);
      const cell = { column: show(field.column, CELL), before: show(field.before, CELL), after: show(field.after, CELL) };
      return found === null ? cell : Object.assign(cell, { difference: found });
    }),
    cellsNotShown: Math.max(0, entry.fields.length - FIELD_CAP),
  }));
  if (changed.length > 0) {
    out("");
    out("Changed records (row in the older file, row in the newer file)");
    changed.forEach((entry, position) => {
      out(`  ${entry.id}  row ${entry.rowBefore}, row ${entry.rowAfter}${idNote(result.changed[position].id, result.shownAlike).text}`);
      result.changed[position].fields.slice(0, FIELD_CAP).forEach((field, place) => out(`    ${show(field.column, CELL)}: ${written(field.before)} became ${written(field.after)}${differenceText(entry.cells[place].difference || null)}`));
      if (entry.cellsNotShown > 0) out(`    Capped: ${plural(entry.cellsNotShown, "more changed cell is", "more changed cells are")} not shown.`);
    });
  }
  if (result.changed.length > changed.length) out(`Capped: ${plural(result.changed.length - changed.length, "more changed record is", "more changed records are")} not shown.`);

  const listOf = (entries) => entries.slice(0, most).map((entry) => ({ id: show(entry.id, CELL), ...idKeys(idNote(entry.id, result.shownAlike)), row: entry.row, cells: entry.cells.map((cell) => show(cell, CELL)) }));
  const section = (title, entries, shown, one, many) => {
    if (shown.length > 0) {
      out("");
      out(title);
      shown.forEach((entry, position) => out(`  ${entry.id}  row ${entry.row}${idNote(entries[position].id, result.shownAlike).text}${entry.cells.length > 0 ? `  ${entry.cells.join(" | ")}` : ""}`));
    }
    if (entries.length > shown.length) out(`Capped: ${plural(entries.length - shown.length, one, many)} not shown.`);
  };
  const added = listOf(result.added);
  const removed = listOf(result.removed);
  section("Added records (row in the newer file)", result.added, added, "more added record is", "more added records are");
  section("Removed records (row in the older file)", result.removed, removed, "more removed record is", "more removed records are");

  const noId = result.noId.before.length + result.noId.after.length;
  const repeats = result.repeats.before.length + result.repeats.after.length;
  if (noId > 0 || repeats > 0) out("");
  if (noId > 0) {
    out(`Rows with no ID, left out: ${commas(result.noId.before.length)} in the older file, ${commas(result.noId.after.length)} in the newer file.`);
    if (result.noId.before.length > 0) out(`  Older file, ${result.noId.before.length === 1 ? "row" : "rows"} ${rowList(result.noId.before)}`);
    if (result.noId.after.length > 0) out(`  Newer file, ${result.noId.after.length === 1 ? "row" : "rows"} ${rowList(result.noId.after)}`);
  }
  if (repeats > 0) {
    out(`Rows that repeat an ID already seen in the same file, left out: ${commas(result.repeats.before.length)} in the older file, ${commas(result.repeats.after.length)} in the newer file. The first row with an ID is the one compared.`);
    if (result.repeats.before.length > 0) out(`  Older file, ${result.repeats.before.length === 1 ? "row" : "rows"} ${rowList(result.repeats.before)}`);
    if (result.repeats.after.length > 0) out(`  Newer file, ${result.repeats.after.length === 1 ? "row" : "rows"} ${rowList(result.repeats.after)}`);
  }

  const rowsOf = (rows) => ({ rows: rows.length, rowNumbers: rows.slice(0, ROW_CAP), rowNumbersNotShown: Math.max(0, rows.length - ROW_CAP) });
  const data = {
    idColumn: { olderFile: show(result.idBefore, CELL), newerFile: show(result.idAfter, CELL) },
    records: { olderFile: result.records.before, newerFile: result.records.after },
    rows: { olderFile: result.rows.before, newerFile: result.rows.after },
    comparedColumns: result.compared.slice(0, NAME_CAP).map((name) => show(name, CELL)),
    comparedColumnCount: result.compared.length,
    onlyInTheOlderFile: result.onlyBefore.slice(0, NAME_CAP).map((name) => show(name, CELL)),
    onlyInTheNewerFile: result.onlyAfter.slice(0, NAME_CAP).map((name) => show(name, CELL)),
    notComparedBecauseOfAnIdHeader: { olderFile: result.idNamed.before.slice(0, NAME_CAP).map((name) => show(name, CELL)), newerFile: result.idNamed.after.slice(0, NAME_CAP).map((name) => show(name, CELL)) },
    leftOutAsAsked: result.ignored,
    columnNamesNotShown: Math.max(0, result.compared.length - NAME_CAP) + Math.max(0, result.onlyBefore.length - NAME_CAP) + Math.max(0, result.onlyAfter.length - NAME_CAP) + Math.max(0, result.idNamed.before.length - NAME_CAP) + Math.max(0, result.idNamed.after.length - NAME_CAP),
    added: { records: result.added.length, list: added, notShown: result.added.length - added.length },
    removed: { records: result.removed.length, list: removed, notShown: result.removed.length - removed.length },
    changed: { records: result.changed.length, list: changed, notShown: result.changed.length - changed.length },
    unchanged: result.unchanged,
    changesByColumn: columns.map((entry) => ({ column: show(entry.column, CELL), records: entry.records })),
    changedColumnsNotShown: result.byColumn.length - columns.length,
    rowsWithNoId: { olderFile: rowsOf(result.noId.before), newerFile: rowsOf(result.noId.after) },
    rowsThatRepeatAnId: { olderFile: rowsOf(result.repeats.before), newerFile: rowsOf(result.repeats.after) },
    note: NOTE,
  };
  return { lines, data };
}

module.exports = { DiffError, compare, report, show, ID_NAMES, NOTE, DEFAULT_LIMIT, FIELD_CAP, CONTEXT_CELLS, NAME_CAP, ROW_CAP, MAX_IGNORED, CELL };
