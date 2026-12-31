#!/usr/bin/env node
// Compares two CSV exports of the same records by a record ID column:
// which records were added, which were removed and which changed, with the
// cells that changed for each one.
// Reads the two files, prints a report, and writes only where --out says.
// The comparing is in export-diff.js.
"use strict";

const c = require("./common.js");
const diff = require("./export-diff.js");

const SPEC = {
  values: { "--before": "before", "--id": "id", "--before-id": "beforeId", "--ignore": "ignore", "--limit": "limit", "--out": "out" },
  repeat: ["ignore"],
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `diff.js: what changed between two exports of the same records.

Usage:
  node diff.js <newer.csv> --before <older.csv> [options]

What it reports:
  records added, removed, changed and unchanged, how many records changed
  in each column, and for each changed record the cells that differ, as
  they were and as they are.

Options:
  --before <older.csv>   Needed. The older export. The file named first is
                         the newer one.
  --id <column>          The record ID column, by header or by position
                         (1 is the first column). Without it, it is
                         guessed from exact header names and printed.
  --before-id <column>   The record ID column of the older file, when its
                         header is not the same as in the newer file.
  --ignore <column>      A column that is not compared, such as a last
                         modified date. Repeat it for more columns.
  --limit <n>            Records of each kind to print. Default 10.
  --out <file.csv>       Save one row for each added record, each removed
                         record and each changed cell, whole.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

A record is known by the text in its ID cell, compared exactly. Every
column whose header is in both files is compared, whatever the column
order, and headers are matched without regard to letter case. Cells are
compared as text with the spaces around them taken off, so "1,000" and
"1000" count as a change. A row with no ID, and a later row that repeats
an ID, is left out, counted and listed.
It says what differs. It does not say why. Nothing is merged or changed.
The input files are never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

function body(file, options, session) {
  if (options.before === undefined) throw new c.UsageError("Name the older export with --before <older.csv>. The file named first is the newer one.");
  const limit = options.limit === undefined ? diff.DEFAULT_LIMIT : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const after = c.loadTable(file, session);
  const before = c.loadTable(options.before, session);
  c.checkOutput(options.out, session, options);

  // Records are matched by the ID column, so "none" is not a choice here.
  const isNone = (value) => value !== undefined && String(value).trim().toLowerCase() === "none";
  if (isNone(options.id)) throw new c.UsageError("--id needs a column: the header or the position of the record ID column. Two files cannot be compared without one, so it cannot be none.");
  if (isNone(options.beforeId)) throw new c.UsageError("--before-id needs a column: the header or the position of the older file's record ID column. Two files cannot be compared without one, so it cannot be none.");
  const idAfter = c.chooseColumn(after.headers, options.id, diff.ID_NAMES, "--id");
  if (idAfter === -1) throw new c.UsageError(`Could not find a record ID column in the newer file. Name it with --id. ${c.columnList(after.headers)}`);
  let idBefore;
  if (options.beforeId !== undefined) idBefore = c.chooseColumn(before.headers, options.beforeId, diff.ID_NAMES, "--before-id");
  else {
    // The newer file's ID header is carried over as text, never as a
    // position: a header such as "7" names the column called 7, not the
    // seventh column. A position is only for a value that was typed.
    const wanted = after.headers[idAfter].trim().toLowerCase();
    idBefore = before.headers.findIndex((header) => header.trim().toLowerCase() === wanted);
  }
  if (idBefore === -1) throw new c.UsageError(`The older file has no column called ${c.show(after.headers[idAfter], 60)}. Name its record ID column with --before-id. ${c.columnList(before.headers)}`);

  let result;
  try {
    result = diff.compare(before, after, { idBefore, idAfter, ignore: options.ignore || [] });
  } catch (error) {
    if (error instanceof diff.DiffError) throw new c.UsageError(error.message);
    throw error;
  }
  const { lines, data } = diff.report(result, limit);

  let savedRows = 0;
  if (options.out !== undefined) {
    // One row for each difference. Cells are saved as they were written.
    const rows = [["Change", "ID", "Column", "Before", "After", "Row in the older file", "Row in the newer file"]];
    const raw = (table, record, index) => (index < table.rows[record].length ? table.rows[record][index] : "");
    result.added.forEach((entry) => rows.push(["Added", entry.id, "", "", "", "", entry.row]));
    result.removed.forEach((entry) => rows.push(["Removed", entry.id, "", "", "", entry.row, ""]));
    result.changed.forEach((entry) => entry.fields.forEach((field) => rows.push(["Changed", entry.id, field.column, raw(before, entry.index.before, field.at.before), raw(after, entry.index.after, field.at.after), entry.rowBefore, entry.rowAfter])));
    savedRows = rows.length - 1;
    c.saveCsv(options.out, rows, session, options);
  }
  const saved = options.out === undefined ? null : options.out;

  if (options.json) {
    session.out(c.toJson(Object.assign({ file, before: options.before, saved }, data)));
    return;
  }
  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Older file: ${c.show(options.before, 200)}`);
  lines.forEach(out);
  if (saved !== null) {
    out("");
    out(`Saved ${c.plural(savedRows, "difference", "differences")} to ${c.show(saved, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run };
if (require.main === module) c.main(run);
