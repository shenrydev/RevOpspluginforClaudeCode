// Shared helpers for the tools: cleaning text before it goes into a result,
// finding columns, reading numbers and dates, and laying out small tables.
// Nothing here touches the file system.
"use strict";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// An error whose message is safe and useful to send back to the caller.
// Anything else that is thrown is reported without its message.
class UsageError extends Error {}

// Control characters, and the characters that change the direction of the
// text around them, with the byte order mark.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
// Characters that show nothing: zero width characters, the soft hyphen and
// the tag characters, which can carry text no person sees.
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060-\u2064\u{e0000}-\u{e007f}]/gu;

// Text from a file or an argument never goes into a result raw. Control
// characters could move a cursor, recolor a terminal or hide text, and
// text-direction characters could reorder what a person sees, so they
// become spaces. Characters that show nothing are taken out.
function show(value, max) {
  const text = String(value === null || value === undefined ? "" : value)
    .replace(INVISIBLE, "")
    .replace(UNSAFE, " ")
    .trim();
  return max && text.length > max ? text.slice(0, max - 1) + "…" : text;
}

// The same cleaning for one line of a text result. Leading spaces are kept,
// because they line up the columns.
function cleanLine(value) {
  return String(value).replace(INVISIBLE, "").replace(UNSAFE, " ").trimEnd();
}

// The same cleaning for a whole result object. Every string in it is cleaned
// and cut to a fixed length. Keys are written by this server, never by a file.
function cleanDeep(value, max) {
  if (typeof value === "string") return show(value, max || 500);
  if (Array.isArray(value)) return value.map((item) => cleanDeep(item, max));
  if (value !== null && typeof value === "object") {
    const cleaned = {};
    Object.keys(value).forEach((key) => {
      cleaned[key] = cleanDeep(value[key], max);
    });
    return cleaned;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return value === undefined ? null : value;
}

// The row of a record in its file, for the record at `index` in table.rows.
// A table read from a file carries the row of every record, counted the way
// a spreadsheet program numbers them, blank rows included. A table built by
// hand has none, and its records count from row 2, the header being row 1.
function rowNumber(table, index) {
  return Array.isArray(table.rowNumbers) ? table.rowNumbers[index] : index + 2;
}

// The other way round: where in table.rows the record on a row of the file
// is, or -1 when that row holds no record.
function recordAt(table, row) {
  if (Array.isArray(table.rowNumbers)) return table.rowNumbers.indexOf(row);
  return Number.isInteger(row) && row >= 2 && row <= table.rows.length + 1 ? row - 2 : -1;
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

// The column for one job: the one the caller named, or else the guess.
// "none" turns the guess off. Returns -1 when there is no such column.
function chooseColumn(headers, wanted, names, argument) {
  if (wanted === undefined) return guessColumn(headers, names);
  if (String(wanted).trim().toLowerCase() === "none") return -1;
  const index = findColumn(headers, wanted);
  if (index === -1) throw new UsageError(`${argument}: there is no column called ${show(wanted, 60)}. ${columnList(headers)}`);
  return index;
}

function columnList(headers) {
  const names = headers.slice(0, 40).map((header) => show(header, 40));
  return `The columns are: ${names.join(", ")}${headers.length > 40 ? ", and more" : ""}.`;
}

// Reads a number such as "1,250", "$40,000.50" or "-3". Returns null for anything else.
function parseNumber(value) {
  const whole = String(value === null || value === undefined ? "" : value).trim();
  // No real number is this long, and a very long cell should cost nothing to refuse.
  if (whole.length > 40) return null;
  const text = whole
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

// Rounds a number that goes into a result to two places.
function round2(number) {
  return number === null || number === undefined ? null : Number(Number(number).toFixed(2));
}

module.exports = {
  MINUTE,
  HOUR,
  DAY,
  UsageError,
  show,
  cleanLine,
  cleanDeep,
  rowNumber,
  recordAt,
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
  round2,
};
