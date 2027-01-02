// Reads and writes CSV text. No dependencies and no file access.
// Every skill that reads a CSV carries its own copy of this file, so a skill
// folder works when it is copied somewhere alone. A test keeps the copies identical.
"use strict";

const DELIMITERS = [",", ";", "\t", "|"];

// Picks the delimiter that appears most often in the first line, ignoring quoted text.
function detectDelimiter(text) {
  const counts = { ",": 0, ";": 0, "\t": 0, "|": 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (char === "\n" || char === "\r")) break;
    else if (!inQuotes && Object.hasOwn(counts, char)) counts[char]++;
  }
  let best = ",";
  DELIMITERS.forEach((delimiter) => {
    if (counts[delimiter] > counts[best]) best = delimiter;
  });
  return best;
}

// Splits CSV text into rows of cells. Handles quoted cells, doubled quotes,
// line breaks inside quotes, and both Windows and Unix line endings.
// Blank rows are skipped, and still counted: `numbers` holds, for each row
// that is kept, its row in the file, the first being 1. That is the number
// a spreadsheet program shows beside the row, so a blank row before it
// counts, and a cell with a line break inside quotes is still one row.
function parseRows(text, delimiter, maxRows) {
  const rows = [];
  const numbers = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  let number = 0;

  function endRow() {
    row.push(cell);
    cell = "";
    number++;
    const blank = row.every((value) => value.trim() === "");
    if (!blank) {
      rows.push(row);
      numbers.push(number);
    }
    row = [];
  }

  function cut() {
    rows.length = maxRows;
    numbers.length = maxRows;
    return { rows, numbers, truncated: true };
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += char;
    } else if (char === '"' && cell === "") inQuotes = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      endRow();
      if (rows.length > maxRows) return cut();
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) endRow();
  if (rows.length > maxRows) return cut();
  return { rows, numbers, truncated: false };
}

// Turns the first row into unique, non-empty column names. The first column
// with a name keeps it. A repeat gets a number after it, counted up until the
// name is one no column has, also not a later one that is written that way:
// "A, A, A (2)" becomes "A, A (3), A (2)".
function cleanHeaders(first) {
  const names = first.map((raw, index) => raw.trim() || "Column " + (index + 1));
  const taken = new Set(names.map((name) => name.toLowerCase()));
  const seen = new Map();
  return names.map((name) => {
    const key = name.toLowerCase();
    let number = (seen.get(key) || 0) + 1;
    let unique = name;
    if (number > 1) {
      unique = name + " (" + number + ")";
      while (taken.has(unique.toLowerCase())) {
        number++;
        unique = name + " (" + number + ")";
      }
      taken.add(unique.toLowerCase());
    }
    seen.set(key, number);
    return unique;
  });
}

// Returns { ok, headers, rows, rowNumbers, headerRow, delimiter, truncated }
// or { ok: false, message }. `maxRows` counts data rows, not the header.
// rowNumbers[i] is the row of rows[i] in the file and headerRow is the row
// of the header. With no blank row in the file the header is row 1 and the
// records are rows 2, 3, 4 and so on.
function parse(text, options) {
  const maxRows = (options && options.maxRows) || 500000;
  if (typeof text !== "string") return { ok: false, message: "That file could not be read as text." };
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.indexOf("\u0000") !== -1) return { ok: false, message: "That does not look like a CSV file. Export it as CSV and try again." };

  const delimiter = detectDelimiter(text);
  const parsed = parseRows(text, delimiter, maxRows + 1);
  const all = parsed.rows;
  if (all.length === 0) return { ok: false, message: "That file is empty." };
  if (all.length === 1) return { ok: false, message: "That file has a header row but no records." };
  const headers = cleanHeaders(all[0]);
  const rows = all.slice(1).map((row) => {
    const padded = row.slice(0, headers.length);
    while (padded.length < headers.length) padded.push("");
    return padded;
  });
  return { ok: true, headers, rows, rowNumbers: parsed.numbers.slice(1), headerRow: parsed.numbers[0], delimiter, truncated: parsed.truncated };
}

// Spreadsheet programs run a cell as a formula if it starts with one of
// these characters: = + - @. A saved cell is quoted by the rules, but a
// program told to split on another character, or one that does not follow
// quotes, can still open one saved cell as several cells or several rows.
// So a cell is looked at in parts: the text before and after every comma,
// semicolon, tab, pipe and line break. Each part that starts, after any
// spaces and quote marks, with one of the four characters gets an apostrophe
// in front of it, which makes a spreadsheet program show it as text. The
// apostrophe is part of the saved text and shows in the cell.
//
// One kind of cell is left as typed: a cell that is, as a whole, a plain
// signed number such as "-40" or "-1,250.50", or a phone number such as
// "+1 555 010 0199". After its sign such a cell holds only digits, spaces,
// brackets, periods, hyphens and commas, so no part of it can name a
// function, a cell or another file. The most a program could do with it is
// arithmetic on its own digits. A signed number or a phone number inside a
// longer cell is not left: it is a part like any other and gets the mark.
const PLAIN_SIGNED = /^[+-]\d[\d,]*(\.\d+)?$/;
const PLAIN_PHONE = /^\+\d[\d ().-]*$/;
const PART_ENDS = /([,;\t|\r\n])/;

function couldRun(part) {
  const body = part.replace(/^[\s"]+/, "");
  return /^[=+\-@]/.test(body);
}

function safeCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (PLAIN_SIGNED.test(text) || PLAIN_PHONE.test(text)) return text;
  // Split with the separators kept, so the parts go back together unchanged.
  const guarded = text
    .split(PART_ENDS)
    .map((piece, index) => (index % 2 === 0 && couldRun(piece) ? "'" + piece : piece))
    .join("");
  // A cell that opens with a tab or a return is marked as text as a whole too.
  return /^[\t\r]/.test(guarded) ? "'" + guarded : guarded;
}

// A cell is quoted when it holds a quote, a line break or any character a
// spreadsheet program may split a line on: comma, semicolon, tab or pipe.
function quote(text) {
  return /[",;\t|\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
}

// Writes rows as CSV text that is safe to open in a spreadsheet.
function serialize(rows) {
  return rows.map((row) => row.map((value) => quote(safeCell(value))).join(",")).join("\r\n");
}

module.exports = { parse, serialize, safeCell, detectDelimiter };
