// Measures how complete and how clean each column of a table is: the share
// of cells filled, the number of distinct values, placeholder values, emails
// and phone numbers that cannot be read, and spaces around a value.
// Pure logic: it takes parsed rows and options and returns a result.
"use strict";

const c = require("./common.js");

// Values that fill a cell without saying anything. Compared in lower case.
const DEFAULT_PLACEHOLDERS = ["n/a", "na", "#n/a", "none", "null", "nil", "undefined", "unknown", "tbd", "todo", "test", "testing", "asdf", "xxx", "-", "--", "?", "."];
// A header that ends in one of these is checked as an email or a phone number.
const EMAIL_ENDINGS = ["email", "e mail", "email address", "e mail address"];
const PHONE_ENDINGS = ["phone", "phone number", "mobile", "mobile number", "telephone", "tel", "fax", "cell"];
const MAX_PLACEHOLDER = 40;
const MAX_EMAIL = 254;
const MAX_PHONE = 40;
const EXAMPLES = 3;
// Distinct values are counted exactly until this many have been kept across
// all columns. After that a count is a floor, and the result says so.
const DISTINCT_BUDGET = 2000000;

function endsWith(header, endings) {
  const plain = c.plainHeader(header);
  return endings.some((ending) => plain === ending || plain.endsWith(" " + ending));
}

// One email address, checked by its shape only. Nothing is looked up.
// A long cell is refused before any pattern runs on it.
function isEmail(text) {
  if (text.length > MAX_EMAIL) return false;
  const at = text.indexOf("@");
  if (at < 1 || at !== text.lastIndexOf("@")) return false;
  const local = text.slice(0, at);
  if (local.length > 64 || local.startsWith(".") || local.endsWith(".") || local.includes("..") || /[\s"(),:;<>[\]\\]/.test(local)) return false;
  const labels = text.slice(at + 1).split(".");
  if (labels.length < 2) return false;
  if (!labels.every((label) => label.length >= 1 && label.length <= 63 && /^[\p{L}\p{N}-]+$/u.test(label) && !label.startsWith("-") && !label.endsWith("-"))) return false;
  return !/^\d+$/.test(labels[labels.length - 1]);
}

// A phone number is read when it holds 7 to 15 digits and nothing but
// digits, spaces, brackets, dots, hyphens, one leading plus sign, and an
// extension at the end such as "x12" or "ext 12".
function isPhone(text) {
  if (text.length > MAX_PHONE) return false;
  const main = text.replace(/\s*(?:extension|ext\.?|x)\s*\d{1,8}$/i, "");
  if (!/^\+?[\d\s().-]+$/.test(main)) return false;
  const digits = main.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
}

// The columns a list argument names, as positions. Each item is a header or
// a position.
function namedColumns(headers, wanted, argument) {
  const found = new Set();
  wanted.forEach((name) => {
    const index = c.findColumn(headers, name);
    if (index === -1) throw new c.UsageError(`${argument}: there is no column called ${c.show(name, 60)}. ${c.columnList(headers)}`);
    found.add(index);
  });
  return found;
}

// table: { headers, rows }.
// options: { placeholders: [text], emailColumns: [text], phoneColumns: [text] }
function analyse(table, options) {
  const headers = table.headers;
  let placeholders = DEFAULT_PLACEHOLDERS;
  if (options.placeholders !== undefined) {
    placeholders = Array.from(new Set(options.placeholders.map((value) => String(value).trim().toLowerCase()).filter((value) => value !== "")));
    if (placeholders.length === 0) throw new c.UsageError("placeholders needs at least one value, such as n/a.");
  }
  const placeholderSet = new Set(placeholders);
  const emails = options.emailColumns === undefined ? null : namedColumns(headers, options.emailColumns, "email_columns");
  const phones = options.phoneColumns === undefined ? null : namedColumns(headers, options.phoneColumns, "phone_columns");
  if (emails && phones) emails.forEach((index) => {
    if (phones.has(index)) throw new c.UsageError(`The column ${c.show(headers[index], 40)} is named in both email_columns and phone_columns. Name it in one.`);
  });

  const stats = headers.map((header, index) => {
    let kind = "text";
    if (emails ? emails.has(index) : !(phones && phones.has(index)) && endsWith(header, EMAIL_ENDINGS)) kind = "email";
    else if (phones ? phones.has(index) : endsWith(header, PHONE_ENDINGS)) kind = "phone";
    return { position: index + 1, header, kind, filled: 0, placeholders: 0, invalid: 0, padded: 0, clean: 0, distinct: new Set(), distinctIsFloor: false, examples: [] };
  });
  let budget = DISTINCT_BUDGET;
  const example = (column, row, value, problem) => {
    if (column.examples.length < EXAMPLES) column.examples.push({ row, value: c.show(value, 40), problem });
  };

  table.rows.forEach((row, rowIndex) => {
    for (let index = 0; index < stats.length; index++) {
      const column = stats[index];
      const raw = row[index];
      const value = raw.trim();
      if (value === "") continue;
      column.filled++;
      if (!column.distinct.has(value)) {
        if (budget > 0) {
          budget--;
          column.distinct.add(value);
        } else column.distinctIsFloor = true;
      }
      let clean = true;
      if (value.length <= MAX_PLACEHOLDER && placeholderSet.has(value.toLowerCase())) {
        column.placeholders++;
        clean = false;
        example(column, c.rowNumber(table, rowIndex), value, "placeholder");
      } else if (column.kind === "email" && !isEmail(value)) {
        column.invalid++;
        clean = false;
        example(column, c.rowNumber(table, rowIndex), value, "not an email address");
      } else if (column.kind === "phone" && !isPhone(value)) {
        column.invalid++;
        clean = false;
        example(column, c.rowNumber(table, rowIndex), value, "not a phone number");
      }
      if (raw.length !== value.length) {
        column.padded++;
        if (clean) example(column, c.rowNumber(table, rowIndex), value, "spaces around the value");
        clean = false;
      }
      if (clean) column.clean++;
    }
  });

  const rows = table.rows.length;
  const columns = stats.map((column) => ({
    position: column.position,
    header: column.header,
    kind: column.kind,
    filled: column.filled,
    empty: rows - column.filled,
    distinct: column.distinct.size,
    distinctIsFloor: column.distinctIsFloor,
    placeholders: column.placeholders,
    invalid: column.kind === "text" ? null : column.invalid,
    padded: column.padded,
    clean: column.clean,
    examples: column.examples,
  }));
  const cells = rows * columns.length;
  const sum = (key) => columns.reduce((total, column) => total + (column[key] || 0), 0);
  // The smallest share of clean cells first, then the order in the file.
  const worst = columns.slice().sort((a, b) => a.clean - b.clean || a.position - b.position);
  return {
    rows,
    cells,
    filled: sum("filled"),
    clean: sum("clean"),
    placeholderCells: sum("placeholders"),
    invalidCells: sum("invalid"),
    paddedCells: sum("padded"),
    placeholders,
    placeholdersFromUser: options.placeholders !== undefined,
    emailColumns: columns.filter((column) => column.kind === "email"),
    phoneColumns: columns.filter((column) => column.kind === "phone"),
    emptyColumns: columns.filter((column) => column.filled === 0),
    withProblems: columns.filter((column) => column.clean < rows).length,
    columns: worst,
  };
}

const NAME_CAP = 10;

function names(columns) {
  if (columns.length === 0) return "none";
  return columns.slice(0, NAME_CAP).map((column) => c.show(column.header, 40)).join(", ") + (columns.length > NAME_CAP ? `, and ${c.count(columns.length - NAME_CAP)} more` : "");
}

// Turns a result into { lines, data }. shown: the file name, already cleaned.
// limit: columns to list, worst first.
function report(shown, result, limit) {
  const lines = [];
  const out = (line) => lines.push(line);
  const total = result.columns.length;
  out(`File: ${shown}`);
  out(`Rows: ${c.count(result.rows)} (not counting the header row)`);
  out(`Columns: ${c.count(total)}`);
  out(`Checked as email: ${names(result.emailColumns)}`);
  out(`Checked as phone: ${names(result.phoneColumns)}`);
  out(`Placeholder values looked for${result.placeholdersFromUser ? "" : " (the default list)"}: ${result.placeholders.slice(0, 30).map((value) => c.show(value, 40)).join(", ")}${result.placeholders.length > 30 ? ", and more" : ""}`);
  out("");
  out(`Cells filled: ${c.count(result.filled)} of ${c.count(result.cells)} (${c.percent(result.filled, result.cells)})`);
  out(`Clean cells: ${c.count(result.clean)} of ${c.count(result.cells)} (${c.percent(result.clean, result.cells)})`);
  out("A clean cell is filled, is not a placeholder, has no spaces around it, and reads as an email or phone number where the column is one.");
  out(`Placeholder cells: ${c.count(result.placeholderCells)}`);
  out(`Emails and phone numbers that could not be read: ${c.count(result.invalidCells)}`);
  out(`Cells with spaces around the value: ${c.count(result.paddedCells)}`);
  out(`Columns with at least one cell that is not clean: ${c.count(result.withProblems)} of ${c.count(total)}`);
  if (result.emptyColumns.length > 0) out(`Columns with no value at all: ${names(result.emptyColumns)}`);

  const listed = result.columns.slice(0, limit);
  if (listed.length > 0) {
    out("");
    out("Columns, least clean first");
    const rows = [["Column", "Checked as", "Filled", "Distinct", "Placeholder", "Not valid", "Spaces", "Clean"]];
    listed.forEach((column) =>
      rows.push([
        c.show(column.header, 30),
        column.kind,
        `${c.count(column.filled)} (${c.percent(column.filled, result.rows)})`,
        c.count(column.distinct) + (column.distinctIsFloor ? " or more" : ""),
        c.count(column.placeholders),
        column.invalid === null ? "" : c.count(column.invalid),
        c.count(column.padded),
        `${c.count(column.clean)} (${c.percent(column.clean, result.rows)})`,
      ]),
    );
    c.table(rows, [2, 3, 4, 5, 6, 7]).forEach(out);
    const withExamples = listed.filter((column) => column.examples.length > 0);
    if (withExamples.length > 0) {
      out("");
      out(`Examples (up to ${EXAMPLES} for each column)`);
      withExamples.forEach((column) => out(`  ${c.show(column.header, 30)}: ${column.examples.map((entry) => `row ${entry.row} "${entry.value}" (${entry.problem})`).join("; ")}`));
    }
  }
  if (total > listed.length) out(`Capped: ${c.plural(total - listed.length, "more column is", "more columns are")} not shown.`);
  if (result.columns.some((column) => column.distinctIsFloor)) out(`Capped: distinct values were counted exactly up to ${c.count(DISTINCT_BUDGET)} values across the file. A count marked "or more" is a floor.`);

  const data = {
    file: shown,
    rows: result.rows,
    columns: total,
    cells: result.cells,
    filledCells: result.filled,
    cleanCells: result.clean,
    placeholderCells: result.placeholderCells,
    invalidCells: result.invalidCells,
    paddedCells: result.paddedCells,
    columnsWithProblems: result.withProblems,
    emptyColumns: result.emptyColumns.slice(0, NAME_CAP).map((column) => c.show(column.header, 60)),
    emptyColumnsNotShown: Math.max(0, result.emptyColumns.length - NAME_CAP),
    placeholders: result.placeholders.slice(0, 30),
    columnList: listed.map((column) => ({
      column: c.show(column.header, 60),
      position: column.position,
      checkedAs: column.kind,
      filled: column.filled,
      empty: column.empty,
      filledShare: result.rows > 0 ? c.round2(column.filled / result.rows) : null,
      distinct: column.distinct,
      distinctIsFloor: column.distinctIsFloor,
      placeholders: column.placeholders,
      notValid: column.invalid,
      spaces: column.padded,
      clean: column.clean,
      cleanShare: result.rows > 0 ? c.round2(column.clean / result.rows) : null,
      examples: column.examples,
    })),
    columnsNotShown: total - listed.length,
  };
  return { lines, data };
}

module.exports = { analyse, report, isEmail, isPhone, DEFAULT_PLACEHOLDERS, DISTINCT_BUDGET };
