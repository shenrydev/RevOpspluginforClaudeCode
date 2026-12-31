// Shared helpers: reading the input safely, parsing options, printing text
// from a file safely, and the one function that writes a file.
// Every skill with a script carries its own copy of this file, so a skill
// folder works when it is copied somewhere alone. A test keeps the copies identical.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const csv = require("./csv.js");

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_ROWS = 500000;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// An error whose message is meant for the person at the keyboard.
class UsageError extends Error {}

// Characters that show nothing: zero width characters, the soft hyphen and
// the tag characters, which can carry text no person sees.
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060-\u2064\u{e0000}-\u{e007f}]/gu;
// Control characters, and the characters that change the direction of the
// text around them, with the byte order mark.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;

// Text from a file or an argument is never printed raw. Control characters
// could move the cursor, recolor the terminal or hide text, and direction
// characters could reorder what a person sees, so they become spaces.
// Characters that show nothing are taken out.
function show(value, max) {
  const text = String(value === null || value === undefined ? "" : value)
    .replace(INVISIBLE, "")
    .replace(UNSAFE, " ")
    .trim();
  return max && text.length > max ? text.slice(0, max - 1) + "…" : text;
}

// spec: { values: { "--out": "out" }, flags: { "--json": "json" }, repeat: ["by"] }
// Options are looked up in those fixed lists and nowhere else.
function parseArgs(argv, spec) {
  const options = {};
  const positional = [];
  const repeat = spec.repeat || [];
  const isOption = (text) => Object.hasOwn(spec.values, text) || Object.hasOwn(spec.flags, text);
  for (let i = 0; i < argv.length; i++) {
    let arg = String(argv[i]);
    let inline = null;
    if (arg.startsWith("--") && arg.includes("=")) {
      inline = arg.slice(arg.indexOf("=") + 1);
      arg = arg.slice(0, arg.indexOf("="));
    }
    if (Object.hasOwn(spec.values, arg)) {
      const value = inline !== null ? inline : argv[++i];
      if (value === undefined) throw new UsageError(`${arg} needs a value.`);
      // "--out --force" is a slip, not a file called "--force".
      if (isOption(value)) throw new UsageError(`${arg} needs a value, but ${value} is an option. Put the value right after ${arg}.`);
      const name = spec.values[arg];
      if (repeat.includes(name)) {
        if (!Object.hasOwn(options, name)) options[name] = [];
        options[name].push(value);
      } else {
        if (Object.hasOwn(options, name)) throw new UsageError(`${arg} was given twice.`);
        options[name] = value;
      }
    } else if (Object.hasOwn(spec.flags, arg)) {
      if (inline !== null) throw new UsageError(`${arg} does not take a value.`);
      options[spec.flags[arg]] = true;
    } else if (arg.startsWith("-") && arg !== "-") {
      throw new UsageError(`Unknown option ${show(arg, 40)}. Run the script with --help to see the options.`);
    } else {
      positional.push(arg);
    }
  }
  return { options, positional };
}

function wholeNumber(value, label, min, max) {
  if (!/^\d{1,9}$/.test(String(value))) throw new UsageError(`${label} must be a whole number.`);
  const number = Number(value);
  if (number < min) throw new UsageError(`${label} must be ${min} or more.`);
  if (max !== undefined && number > max) throw new UsageError(`${label} must be ${max} or less.`);
  return number;
}

// Reads a named file as UTF-8 text after checking that it is a file, that it
// is not too large, and that it is text. Every file read is remembered, so
// nothing can be saved over it.
function readInput(file, session, maxBytes, tooBig) {
  if (file === "-") throw new UsageError("Give a file name. This script does not read standard input.");
  const limit = maxBytes || MAX_FILE_BYTES;
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new UsageError(`Cannot find ${show(file, 200)}.`);
  }
  if (!stat.isFile()) throw new UsageError(`${show(file, 200)} is not a file.`);
  if (stat.size > limit) throw new UsageError(`${show(file, 200)} ${tooBig || "is over 50 MB. Split it and run each part."}`);
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch (error) {
    throw new UsageError(`Could not read ${show(file, 200)}: ${error.code || "unknown error"}.`);
  }
  if (bytes.length > limit) throw new UsageError(`${show(file, 200)} ${tooBig || "is over 50 MB. Split it and run each part."}`);
  if (bytes.includes(0)) throw new UsageError(`${show(file, 200)} is not plain text. Save it as a UTF-8 CSV or text file and try again.`);
  session.inputs.push(file);
  const text = bytes.toString("utf8");
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// Reads a CSV file into { headers, rows }. A file past the row limit is
// refused, because numbers from part of a file would mislead.
function loadTable(file, session) {
  return parseTable(file, readInput(file, session));
}

// Turns CSV text that has already been read into { headers, rows }.
function parseTable(file, text) {
  const parsed = csv.parse(text, { maxRows: MAX_ROWS });
  if (!parsed.ok) throw new UsageError(`${show(file, 200)}: ${parsed.message}`);
  if (parsed.truncated) throw new UsageError(`${show(file, 200)} has more than ${count(MAX_ROWS)} rows. Split it and run each part.`);
  return { headers: parsed.headers, rows: parsed.rows, rowNumbers: parsed.rowNumbers, headerRow: parsed.headerRow };
}

// The row of a record in its file, for the record at `index` in table.rows.
// A table read from a file carries the row of every record, counted the way
// a spreadsheet program numbers them, blank rows included. A table built by
// hand has none, and its records count from row 2, the header being row 1.
function rowNumber(table, index) {
  return Array.isArray(table.rowNumbers) ? table.rowNumbers[index] : index + 2;
}

// A header in lower case with punctuation turned into single spaces.
function plainHeader(header) {
  return String(header)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Finds a column by header text (any letter case) or by position, 1 being the first.
function findColumn(headers, wanted) {
  const text = String(wanted).trim();
  if (/^\d+$/.test(text)) {
    const position = Number(text);
    return position >= 1 && position <= headers.length ? position - 1 : -1;
  }
  return headers.findIndex((header) => header.trim().toLowerCase() === text.toLowerCase());
}

// Guesses a column from a list of whole header names, best first. A header has
// to be one of the names exactly. A header that only contains one is not taken.
function guessColumn(headers, names) {
  const plain = headers.map(plainHeader);
  for (const name of names) {
    const index = plain.indexOf(name);
    if (index !== -1) return index;
  }
  return -1;
}

// The column for one job: the one the user named, or else the guess.
// "none" turns the guess off. Returns -1 when there is no such column.
function chooseColumn(headers, wanted, names, option) {
  if (wanted === undefined) return guessColumn(headers, names);
  if (String(wanted).trim().toLowerCase() === "none") return -1;
  const index = findColumn(headers, wanted);
  if (index === -1) throw new UsageError(`${option}: there is no column called ${show(wanted, 60)}. ${columnList(headers)}`);
  return index;
}

function columnList(headers) {
  const names = headers.slice(0, 40).map((header) => show(header, 40));
  return `The columns are: ${names.join(", ")}${headers.length > 40 ? ", and more" : ""}.`;
}

// Reads a number such as "1,250", "$40,000.50" or "-3". Returns null for anything else.
function parseNumber(value) {
  const text = String(value === null || value === undefined ? "" : value)
    .trim()
    .replace(/^(-?)\s*[$€£¥]\s*/, "$1")
    .replace(/\s*%$/, "");
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) return Number(text.replace(/,/g, ""));
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  return null;
}

// Reads a date, with or without a time, exactly as written. No time zone is
// applied: "09:30" stays 09:30. Returns null for anything it is not sure of.
//   2026-03-09            2026-03-09 14:05      2026-03-09T14:05:30Z
//   3/9/2026              3/9/2026 2:05 PM      (9/3/2026 with dayFirst)
// Returns { ms, hasTime, offset }. ms counts from 1970 as if the wall clock
// time were UTC. offset is the minutes east of UTC when the text carried one,
// otherwise null.
function parseDate(value, dayFirst) {
  const text = String(value === null || value === undefined ? "" : value).trim();
  if (text === "" || text.length > 40) return null;
  let year, month, day, hour = 0, minute = 0, second = 0, hasTime = false, offset = null;
  let found = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?\s?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text);
  if (found) {
    year = Number(found[1]);
    month = Number(found[2]);
    day = Number(found[3]);
    if (found[4] !== undefined) {
      hasTime = true;
      hour = Number(found[4]);
      minute = Number(found[5]);
      second = Number(found[6] || 0);
    }
    if (found[7] !== undefined) {
      const zone = found[7].toUpperCase();
      if (zone === "Z") offset = 0;
      else {
        const digits = zone.slice(1).replace(":", "");
        const zoneHours = Number(digits.slice(0, 2));
        const zoneMinutes = Number(digits.slice(2));
        if (zoneHours > 14 || zoneMinutes > 59) return null;
        offset = (zone[0] === "-" ? -1 : 1) * (zoneHours * 60 + zoneMinutes);
      }
    }
  } else {
    found = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s?(AM|PM))?)?$/i.exec(text);
    if (!found) return null;
    year = Number(found[3]);
    month = Number(dayFirst ? found[2] : found[1]);
    day = Number(dayFirst ? found[1] : found[2]);
    if (found[4] !== undefined) {
      hasTime = true;
      hour = Number(found[4]);
      minute = Number(found[5]);
      second = Number(found[6] || 0);
      if (found[7] !== undefined) {
        if (hour < 1 || hour > 12) return null;
        const afternoon = found[7].toUpperCase() === "PM";
        hour = (hour % 12) + (afternoon ? 12 : 0);
      }
    }
  }
  if (year < 1970 || year > 2200 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  // A day that does not exist, such as February 30, rolls into the next month. Refuse it.
  const check = new Date(ms);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return { ms, hasTime, offset };
}

// Today's date on this machine as YYYY-MM-DD.
function localToday() {
  const now = new Date();
  const two = (number) => String(number).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// Whole days since 1970 for a parsed date. Used to count days between dates.
function dayNumber(date) {
  return Math.floor(date.ms / DAY);
}

function isoDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

// One formatter, made once. Making one per number is slow on a large file.
const NUMBER_FORMAT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

// A number with thousands separators, such as 1,250.5.
function count(number) {
  return NUMBER_FORMAT.format(number);
}

function plural(number, one, many) {
  return `${count(number)} ${number === 1 ? one : many}`;
}

function percent(part, whole) {
  return whole > 0 ? ((part / whole) * 100).toFixed(1) + "%" : "n/a";
}

// Orders two texts the same way on every machine, whatever its language setting.
function byText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// The middle value of a sorted list, or the mean of the two middle values.
function median(sorted) {
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Nearest-rank percentile of a sorted list: the smallest value that at least
// `share` of the list is at or below.
function percentile(sorted, share) {
  if (sorted.length === 0) return null;
  return sorted[Math.max(0, Math.ceil(share * sorted.length) - 1)];
}

// Lines up rows of already-cleaned text in columns. right: positions to align right.
function table(rows, right, indent) {
  const widths = [];
  rows.forEach((row) => row.forEach((cell, index) => (widths[index] = Math.max(widths[index] || 0, String(cell).length))));
  return rows.map((row) =>
    ((indent || "") + row.map((cell, index) => ((right || []).includes(index) ? String(cell).padStart(widths[index]) : String(cell).padEnd(widths[index]))).join("  ")).trimEnd(),
  );
}

// JSON for --json. JSON already escapes the low control characters. This also
// escapes the remaining ones, the text-direction characters and the
// characters that show nothing, so the output is safe to print to a terminal
// and holds nothing a person cannot see. A character past U+FFFF is written
// as its two halves, the way JSON writes it.
function toJson(value) {
  return JSON.stringify(value, null, 2).replace(/[\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu, (char) =>
    Array.from({ length: char.length }, (unused, index) => "\\u" + char.charCodeAt(index).toString(16).padStart(4, "0")).join(""),
  );
}

// Never writes over a file being read, also through a link to it.
function guardOutput(target, session) {
  if (target === "-" || String(target).trim() === "") throw new UsageError("--out needs a file name.");
  const resolved = path.resolve(target);
  const sameFile = (other) => {
    if (path.resolve(other) === resolved) return true;
    try {
      if (fs.realpathSync(other) === fs.realpathSync(resolved)) return true;
      const a = fs.statSync(other);
      const b = fs.statSync(resolved);
      return a.ino !== 0 && a.ino === b.ino && a.dev === b.dev;
    } catch {
      return false;
    }
  };
  if (session.inputs.some(sameFile)) {
    throw new UsageError(`${show(target, 200)} is a file being read. Choose a different name for the output.`);
  }
  return resolved;
}

// Checks the output before any work is printed, so a run that cannot save says so first.
function checkOutput(target, session, options) {
  if (target === undefined) return;
  const resolved = guardOutput(target, session);
  if (!options.force && fs.existsSync(resolved)) throw new UsageError(`${show(target, 200)} already exists. Use --force to replace it.`);
}

// This is the only place a script writes to disk. It never replaces a file
// unless told to, and saved files can be read only by their owner, because
// they hold records from the input.
function saveFile(target, text, session, options) {
  const resolved = guardOutput(target, session);
  try {
    fs.writeFileSync(resolved, text, { flag: options.force ? "w" : "wx", mode: 0o600 });
    // A file that was replaced keeps its old permissions, so set them again.
    if (options.force) fs.chmodSync(resolved, 0o600);
  } catch (error) {
    if (error.code === "EEXIST") throw new UsageError(`${show(target, 200)} already exists. Use --force to replace it.`);
    throw new UsageError(`Could not write ${show(target, 200)}: ${error.code || "unknown error"}.`);
  }
  session.outputs.push(target);
}

// Every CSV a script saves goes through the serializer that makes formula cells safe.
function saveCsv(target, rows, session, options) {
  saveFile(target, csv.serialize(rows) + "\r\n", session, options);
}

// Wraps a script body: parses options, prints help, and turns a UsageError
// into a message and exit code 2.
// body(file, options, session) returns nothing. io is { out(line), err(line) }.
function runner(spec, help, body) {
  return function run(argv, io) {
    const session = { out: io.out, err: io.err, inputs: [], outputs: [] };
    try {
      const { options, positional } = parseArgs(argv, spec);
      if (options.help) {
        io.out(help);
        return 0;
      }
      if (positional.length === 0) {
        io.err(help);
        return 2;
      }
      if (positional.length > 1) throw new UsageError("Give one input file. Put quotes around a file name that has spaces.");
      body(positional[0], options, session);
      return 0;
    } catch (error) {
      if (error instanceof UsageError) {
        io.err(error.message);
        return 2;
      }
      throw error;
    }
  };
}

// Runs a script from the command line. Exit codes: 0 done, 2 could not run.
function main(run) {
  // Piping into a program that stops reading early, such as "head", is not an error.
  process.stdout.on("error", (error) => {
    if (error.code === "EPIPE") process.exit(0);
    throw error;
  });
  try {
    process.exitCode = run(process.argv.slice(2), {
      out: (line) => process.stdout.write(line + "\n"),
      err: (line) => process.stderr.write(line + "\n"),
    });
  } catch (error) {
    process.stderr.write(`The script stopped on an unexpected error: ${show(error && error.message, 300)}\n`);
    process.exitCode = 2;
  }
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_ROWS,
  MINUTE,
  HOUR,
  DAY,
  UsageError,
  show,
  parseArgs,
  wholeNumber,
  readInput,
  loadTable,
  parseTable,
  rowNumber,
  plainHeader,
  findColumn,
  guessColumn,
  chooseColumn,
  columnList,
  parseNumber,
  parseDate,
  localToday,
  dayNumber,
  isoDay,
  count,
  plural,
  percent,
  byText,
  median,
  percentile,
  table,
  toJson,
  guardOutput,
  checkOutput,
  saveFile,
  saveCsv,
  runner,
  main,
};
