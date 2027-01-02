// Lays out the renewals in a table of accounts on a calendar: how many
// renew in each month of a window and for how much, which fall inside a
// notice period the caller gives, and which rows have no renewal day or one
// that cannot be read.
// A table and a few choices in, counts and plain lines out. It reads no
// file, loads nothing and never reads the clock: the day to count from is
// always given. It holds no benchmarks and no view of what is late.
//
// This file is the same, byte for byte, in GTM Agent Skills and in the GTM
// MCP Server, and a test in each pins its hash, so both give the same answer.
//
// The rules:
//   as of     the day everything is counted from. It is given, never read
//             from the machine, so the same table gives the same answer.
//   window    from the as-of day to the last day of the last month. The
//             month of the as-of day is month 1, so a window of 12 months
//             that starts in February ends on the last day of January.
//   month     a renewal is counted in the month of its renewal day.
//   notice    with a notice period of N days, a renewal is inside it when
//             its day is from the as-of day to N days after it. Its notice
//             day is the renewal day less N days. No period is assumed.
//   left out  a row with no renewal day, one that cannot be read, one
//             before the as-of day and one after the window. Each kind is
//             counted on its own line.
//   amounts   are added up in whole cents, read from the text and never
//             rounded. A total past 50,000,000,000,000 is refused, because
//             a plain number no longer holds every cent of it. A row with no amount, or one that cannot be read, is
//             still counted, with no amount. An amount with more than two
//             decimal places is one that cannot be read.
//   rows      a row is named by its row in the file. A table read from a
//             file carries the row of each record in rowNumbers, blank rows
//             counted. Without it the header is row 1 and the records count
//             from row 2.
"use strict";

const DEFAULT_MONTHS = 12;
const MAX_MONTHS = 60;
const MAX_NOTICE_DAYS = 3650;
const MAX_CENTS = 100000000000000;
// The most a total can be, in cents. A total is given divided by 100, and a
// plain number holds every cent only up to 2 to the power 46 units, about
// 7.03e15 cents. This is below that, and far below 2 to the power 53, so
// every sum here is exact and every total given is the exact figure.
const MAX_TOTAL_CENTS = 5000000000000000;
const DEFAULT_LIMIT = 10;
const ROW_CAP = 10;
const CELL = 40;
const FIRST_YEAR = 1970;
const LAST_YEAR = 2200;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// What each column is for, and the whole header names each is guessed
// from, best first. A header must equal one of the names.
const COLUMNS = [
  { key: "account", label: "account", names: ["account", "account name", "customer", "customer name", "company", "company name", "client", "client name", "name"] },
  {
    key: "renewal",
    label: "renewal date",
    names: ["renewal date", "renewal", "renews on", "renews", "next renewal", "next renewal date", "contract end", "contract end date", "end date", "term end", "term end date", "expiration date", "expiry date", "expires", "expires on", "subscription end", "subscription end date"],
  },
  { key: "amount", label: "amount", names: ["amount", "renewal amount", "arr", "acv", "annual value", "annual contract value", "contract value", "value", "mrr", "tcv"] },
];

const NOTE = "A renewal is counted in the month of its renewal date, and amounts are added up as written, with no currency changed. Nothing here says whether a renewal is late, at risk or likely. The notice period is the one given, and none is assumed.";

// A mistake in what was asked for. The message is written for a person.
class CalendarError extends Error {}

// ---- Days, counted by hand so that nothing here touches the clock ----

function isLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysIn(year, month) {
  return [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

// Whole days from 1970-01-01 to a day of the calendar.
function dayNumber(year, month, day) {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const dayOfYear = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

// The day of the calendar for a count of days from 1970-01-01.
function fromDayNumber(number) {
  const z = number + 719468;
  const era = Math.floor(z / 146097);
  const dayOfEra = z - era * 146097;
  const yearOfEra = Math.floor((dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36524) - Math.floor(dayOfEra / 146096)) / 365);
  const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shifted = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * shifted + 2) / 5) + 1;
  const month = shifted < 10 ? shifted + 3 : shifted - 9;
  return { year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0), month, day };
}

const two = (value) => String(value).padStart(2, "0");
const iso = (day) => `${day.year}-${two(day.month)}-${two(day.day)}`;
const isoOf = (number) => iso(fromDayNumber(number));
const monthKey = (year, month) => `${year}-${two(month)}`;
const monthLabel = (year, month) => `${MONTH_NAMES[month - 1]} ${year}`;

function validDay(year, month, day) {
  if (year < FIRST_YEAR || year > LAST_YEAR || month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) return null;
  return { year, month, day, number: dayNumber(year, month, day) };
}

// Reads a day exactly as written, with or without a time after it, which is
// not used. Returns null for anything it is not sure of.
//   2027-03-09      2027-03-09 14:05      2027-03-09T14:05:30Z
//   3/9/2027        3/9/2027 2:05 PM      (9/3/2027 with dayFirst)
function readDay(value, dayFirst) {
  const text = String(value === null || value === undefined ? "" : value).trim();
  if (text === "" || text.length > 40) return null;
  let found = /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?\s?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.exec(text);
  if (found) return validDay(Number(found[1]), Number(found[2]), Number(found[3]));
  found = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s?(?:AM|PM))?)?$/i.exec(text);
  if (!found) return null;
  return validDay(Number(found[3]), Number(dayFirst ? found[2] : found[1]), Number(dayFirst ? found[1] : found[2]));
}

// Reads an amount such as "1,250", "$40,000.50" or "-3" as whole cents.
// Returns null for anything else. The cents are taken from the digits as
// they are written, so nothing is rounded: an amount with more than two
// decimal places, such as "1.005" or "1.000", is not read.
function readCents(value) {
  const whole = String(value === null || value === undefined ? "" : value).trim();
  if (whole.length > 40) return null;
  const text = whole.replace(/^(-?)\s*(?:CA\$|A\$|[$\u20ac\u00a3\u00a5])\s*/, "$1");
  let digits = null;
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(text)) digits = text.replace(/,/g, "");
  else if (/^-?\d+(\.\d+)?$/.test(text)) digits = text;
  if (digits === null) return null;
  const negative = digits.charAt(0) === "-";
  const body = negative ? digits.slice(1) : digits;
  const cut = body.indexOf(".");
  const units = (cut === -1 ? body : body.slice(0, cut)).replace(/^0+(?=\d)/, "");
  const rest = cut === -1 ? "" : body.slice(cut + 1);
  if (rest.length > 2) return null;
  // An amount past a million million is not read. One amount is then far
  // below MAX_TOTAL_CENTS, and the sums are checked against it as they grow.
  if (units.length > 13) return null;
  const cents = Number(units) * 100 + Number(rest.padEnd(2, "0"));
  if (cents > MAX_CENTS) return null;
  return negative && cents !== 0 ? -cents : cents;
}

// ---- Words ----

function commas(digits) {
  return digits.replace(/\B(?=(\d{3})+$)/g, ",");
}

function count(value) {
  return commas(String(value));
}

function plural(value, one, many) {
  return `${count(value)} ${value === 1 ? one : many}`;
}

// Cents as an amount, such as 1,250 or 1,250.50, with no currency sign.
function amountText(cents) {
  const size = Math.abs(cents);
  const whole = Math.floor(size / 100);
  const rest = size % 100;
  return (cents < 0 ? "-" : "") + commas(String(whole)) + (rest === 0 ? "" : "." + two(rest));
}

const amountOf = (cents) => cents / 100;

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

// Lines up rows of text in columns. right: positions to align right.
function table(rows, right, indent) {
  const widths = [];
  rows.forEach((row) => row.forEach((cell, index) => (widths[index] = Math.max(widths[index] || 0, String(cell).length))));
  return rows.map((row) => ((indent || "") + row.map((cell, index) => (right.includes(index) ? String(cell).padStart(widths[index]) : String(cell).padEnd(widths[index]))).join("  ")).trimEnd());
}

// ---- The calendar ----

// data: { headers, rows }, each row a list of cells.
// options: { asOf, months, noticeDays, dayFirst, columns: { account, renewal, amount } }
//   asOf is needed, as YYYY-MM-DD. columns holds the position of each
//   column, -1 for none. The renewal column is needed.
// Returns every row in its place, whole. report() is what cuts it to size.
function calendar(data, options) {
  const settings = options || {};
  const asOfText = typeof settings.asOf === "string" ? settings.asOf.trim() : "";
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(asOfText) ? readDay(asOfText, false) : null;
  if (asOf === null) throw new CalendarError("The as-of date is needed, written as YYYY-MM-DD, such as 2027-02-15. It is never taken from the machine, so the same file gives the same answer later.");
  const months = settings.months === undefined || settings.months === null ? DEFAULT_MONTHS : settings.months;
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) throw new CalendarError(`The months in the window must be a whole number from 1 to ${MAX_MONTHS}.`);
  const notice = settings.noticeDays === undefined || settings.noticeDays === null ? null : settings.noticeDays;
  if (notice !== null && (!Number.isInteger(notice) || notice < 0 || notice > MAX_NOTICE_DAYS)) throw new CalendarError(`The notice period must be a whole number of days from 0 to ${count(MAX_NOTICE_DAYS)}.`);

  const picked = {};
  COLUMNS.forEach((column) => {
    const index = settings.columns && Number.isInteger(settings.columns[column.key]) ? settings.columns[column.key] : -1;
    picked[column.key] = index >= 0 && index < data.headers.length ? index : -1;
  });
  if (picked.renewal === -1) throw new CalendarError("The file needs a column for the renewal date.");
  if (picked.amount === picked.renewal || picked.account === picked.renewal || (picked.account !== -1 && picked.account === picked.amount)) throw new CalendarError("Two of the account, the renewal date and the amount point at the same column. Give each its own column.");

  // The months of the window, in order. Each is found by its place.
  const calendarMonths = [];
  for (let i = 0; i < months; i++) {
    const position = asOf.month - 1 + i;
    const year = asOf.year + Math.floor(position / 12);
    const month = (position % 12) + 1;
    calendarMonths.push({ month: monthKey(year, month), label: monthLabel(year, month), renewals: 0, cents: 0 });
  }
  const lastMonth = calendarMonths[months - 1].month.split("-").map(Number);
  const lastDay = dayNumber(lastMonth[0], lastMonth[1], daysIn(lastMonth[0], lastMonth[1]));

  const cell = (row, key) => (picked[key] === -1 || picked[key] >= row.length || row[picked[key]] === undefined || row[picked[key]] === null ? "" : String(row[picked[key]]).trim());
  const group = () => ({ rows: 0, cents: 0, list: [] });
  // Adds an amount to a total, and refuses a total too large to give exactly.
  const add = (holder, cents) => {
    holder.cents += cents;
    if (Math.abs(holder.cents) > MAX_TOTAL_CENTS) throw new CalendarError(`The amounts add up to more than ${commas(String(MAX_TOTAL_CENTS / 100))}, which is too large to give exactly. Check the amount column.`);
  };
  const out = {
    asOf: iso(asOf),
    months,
    windowEnd: isoOf(lastDay),
    noticeDays: notice,
    noticeEnd: notice === null ? null : isoOf(asOf.number + notice),
    dayFirst: Boolean(settings.dayFirst),
    columns: COLUMNS.filter((column) => picked[column.key] !== -1).map((column) => ({ key: column.key, label: column.label, header: data.headers[picked[column.key]] })),
    hasAmount: picked.amount !== -1,
    total: data.rows.length,
    calendarMonths,
    inWindow: group(),
    before: group(),
    after: group(),
    noDay: [],
    unreadable: [],
    notice: group(),
    noAmount: 0,
    amountNotRead: 0,
    every: [],
  };
  data.rows.forEach((row, index) => {
    const line = Array.isArray(data.rowNumbers) ? data.rowNumbers[index] : index + 2;
    const account = cell(row, "account");
    const written = cell(row, "renewal");
    const amountCell = cell(row, "amount");
    const cents = amountCell === "" ? null : readCents(amountCell);
    // amountRead says whether the row has an amount that could be read.
    const entry = { row: line, account, written, amountRead: !out.hasAmount ? null : amountCell === "" ? "none" : cents === null ? "not read" : "read", cents: cents === null ? 0 : cents, date: null, days: null, month: null, status: "", insideNotice: null, noticeDate: null };
    out.every.push(entry);
    if (written === "") {
      entry.status = "No renewal date";
      out.noDay.push(line);
      return;
    }
    const day = readDay(written, settings.dayFirst);
    if (day === null) {
      entry.status = "Could not read the renewal date";
      out.unreadable.push(line);
      return;
    }
    entry.date = iso(day);
    entry.days = day.number - asOf.number;
    if (notice !== null) {
      entry.noticeDate = isoOf(Math.max(day.number - notice, dayNumber(FIRST_YEAR, 1, 1)));
      entry.insideNotice = entry.days >= 0 && entry.days <= notice;
    }
    const place = entry.days < 0 ? out.before : day.number > lastDay ? out.after : out.inWindow;
    entry.status = entry.days < 0 ? "Before the as-of date" : day.number > lastDay ? "After the window" : "In the window";
    place.rows++;
    add(place, entry.cents);
    place.list.push(entry);
    if (place === out.inWindow) {
      const bucket = calendarMonths[(day.year - asOf.year) * 12 + day.month - asOf.month];
      entry.month = bucket.month;
      bucket.renewals++;
      add(bucket, entry.cents);
      if (entry.amountRead === "none") out.noAmount++;
      else if (entry.amountRead === "not read") out.amountNotRead++;
    }
    if (entry.insideNotice) {
      out.notice.rows++;
      add(out.notice, entry.cents);
      out.notice.list.push(entry);
    }
  });
  // Soonest first, and in file order on the same day.
  const soonest = (a, b) => a.days - b.days || a.row - b.row;
  out.inWindow.list.sort(soonest);
  out.notice.list.sort(soonest);
  out.after.list.sort(soonest);
  // The most recent first for what is already past.
  out.before.list.sort((a, b) => b.days - a.days || a.row - b.row);
  return out;
}

const rowList = (rows) => rows.slice(0, ROW_CAP).join(", ") + (rows.length > ROW_CAP ? `, and ${count(rows.length - ROW_CAP)} more` : "");

// Turns a calendar into { lines, data }: a text summary and the same
// counts and rows as an object. limit: how many rows of each list are shown.
function report(result, limit) {
  const most = limit === undefined || limit === null ? DEFAULT_LIMIT : limit;
  const lines = [];
  const out = (line) => lines.push(line);
  const money = result.hasAmount;
  const withAmount = (group) => (money ? `, ${amountText(group.cents)}` : "");

  out(`Rows: ${count(result.total)} (${count(result.inWindow.rows)} in the window, ${count(result.before.rows)} before the as-of date, ${count(result.after.rows)} after the window, ${count(result.noDay.length)} with no renewal date, ${count(result.unreadable.length)} with a renewal date that could not be read)`);
  out(`As of: ${result.asOf}`);
  out(`Window: ${result.asOf} to ${result.windowEnd} (${plural(result.months, "month", "months")}, counting the month of the as-of date)`);
  out(`Columns used: ${result.columns.map((column) => `${show(column.header, CELL)} (${column.label})`).join(", ")}`);
  const dates = `read as written, ${result.dayFirst ? "day first" : "month first"} for dates like 3/4/2026. A time after a date is not used.`;
  out(`Dates: ${dates}`);
  if (!money) out("Amount: no amount column, so renewals are counted and not added up.");
  out(NOTE);

  out("");
  out("Renewals by month");
  const monthRows = [money ? ["Month", "Renewals", "Amount"] : ["Month", "Renewals"]];
  result.calendarMonths.forEach((month) => monthRows.push(money ? [month.label, count(month.renewals), amountText(month.cents)] : [month.label, count(month.renewals)]));
  monthRows.push(money ? ["Total", count(result.inWindow.rows), amountText(result.inWindow.cents)] : ["Total", count(result.inWindow.rows)]);
  table(monthRows, [1, 2]).forEach(out);
  if (result.asOf.slice(8) !== "01") out(`${result.calendarMonths[0].label} is counted from ${result.asOf}, not from the first of the month.`);
  if (money && (result.noAmount > 0 || result.amountNotRead > 0)) out(`In the window, ${plural(result.noAmount, "renewal has", "renewals have")} no amount and ${plural(result.amountNotRead, "has", "have")} an amount that could not be read. They are counted with no amount.`);

  const rowOf = (entry) => ({ row: entry.row, renewalDate: entry.date, daysFromAsOf: entry.days, account: show(entry.account, CELL), amount: money && entry.amountRead === "read" ? amountOf(entry.cents) : null, amountRead: entry.amountRead, noticeDate: entry.noticeDate });
  const days = (value) => `${value < 0 ? "-" : ""}${count(Math.abs(value))} ${Math.abs(value) === 1 ? "day" : "days"}`;
  const listed = (group, withNotice) => {
    const shown = group.list.slice(0, most);
    const rows = shown.map((entry) => {
      const cells = [`row ${entry.row}`, entry.date, days(entry.days)];
      if (withNotice) cells.push(`notice date ${entry.noticeDate}`);
      cells.push(show(entry.account, CELL));
      if (money) cells.push(entry.amountRead === "read" ? amountText(entry.cents) : entry.amountRead === "none" ? "(no amount)" : "(amount not read)");
      return cells;
    });
    table(rows, [2], "  ").forEach(out);
    return shown.map(rowOf);
  };
  const capped = (group, shown, one, many) => {
    if (group.rows > shown.length) out(`Capped: ${plural(group.rows - shown.length, one, many)} not shown.`);
  };

  let noticeList = [];
  if (result.noticeDays !== null) {
    out("");
    out(`Inside the notice period given, ${plural(result.noticeDays, "day", "days")}, which is a renewal date from ${result.asOf} to ${result.noticeEnd}: ${plural(result.notice.rows, "renewal", "renewals")}${withAmount(result.notice)}`);
    if (result.notice.rows > 0) out(`The notice date is the renewal date less ${plural(result.noticeDays, "day", "days")}. Days are counted from the as-of date.`);
    noticeList = listed(result.notice, true);
    capped(result.notice, noticeList, "more renewal inside the notice period is", "more renewals inside the notice period are");
  }

  out("");
  out(`In the window, soonest first: ${plural(result.inWindow.rows, "renewal", "renewals")}${withAmount(result.inWindow)}`);
  const windowList = listed(result.inWindow, false);
  capped(result.inWindow, windowList, "more renewal in the window is", "more renewals in the window are");

  let beforeList = [];
  if (result.before.rows > 0) {
    out("");
    out(`Renewal date before the as-of date, not in the window: ${plural(result.before.rows, "row", "rows")}${withAmount(result.before)}`);
    beforeList = listed(result.before, false);
    capped(result.before, beforeList, "more row before the as-of date is", "more rows before the as-of date are");
  }
  if (result.after.rows > 0 || result.noDay.length > 0 || result.unreadable.length > 0) out("");
  if (result.after.rows > 0) out(`Renewal date after the window: ${plural(result.after.rows, "row", "rows")}${withAmount(result.after)}. Not listed.`);
  if (result.noDay.length > 0) out(`No renewal date: ${plural(result.noDay.length, "row", "rows")}, left out. ${result.noDay.length === 1 ? "Row" : "Rows"} ${rowList(result.noDay)}.`);
  if (result.unreadable.length > 0) out(`Could not read the renewal date: ${plural(result.unreadable.length, "row", "rows")}, left out. ${result.unreadable.length === 1 ? "Row" : "Rows"} ${rowList(result.unreadable)}.`);

  const columns = {};
  COLUMNS.forEach((column) => {
    const used = result.columns.find((entry) => entry.key === column.key);
    columns[column.key] = used ? show(used.header, CELL) : null;
  });
  const sum = (group) => ({ rows: group.rows, amount: money ? amountOf(group.cents) : null });
  const rowsOf = (rows) => ({ rows: rows.length, rowNumbers: rows.slice(0, ROW_CAP), rowNumbersNotShown: Math.max(0, rows.length - ROW_CAP) });
  const data = {
    asOf: result.asOf,
    window: { from: result.asOf, to: result.windowEnd, months: result.months },
    columns,
    dayFirst: result.dayFirst,
    dates,
    rows: result.total,
    inTheWindow: Object.assign(sum(result.inWindow), { list: windowList, notShown: result.inWindow.rows - windowList.length, withNoAmount: money ? result.noAmount : null, withAnAmountNotRead: money ? result.amountNotRead : null }),
    byMonth: result.calendarMonths.map((month) => ({ month: month.month, label: month.label, renewals: month.renewals, amount: money ? amountOf(month.cents) : null })),
    noticePeriod: result.noticeDays === null ? null : Object.assign({ days: result.noticeDays, from: result.asOf, to: result.noticeEnd }, sum(result.notice), { list: noticeList, notShown: result.notice.rows - noticeList.length }),
    beforeTheAsOfDate: Object.assign(sum(result.before), { list: beforeList, notShown: result.before.rows - beforeList.length }),
    afterTheWindow: sum(result.after),
    noRenewalDate: rowsOf(result.noDay),
    couldNotReadTheRenewalDate: rowsOf(result.unreadable),
    note: NOTE,
  };
  return { lines, data };
}

module.exports = { CalendarError, calendar, report, readDay, readCents, dayNumber, fromDayNumber, daysIn, show, COLUMNS, NOTE, DEFAULT_MONTHS, MAX_MONTHS, MAX_NOTICE_DAYS, DEFAULT_LIMIT, ROW_CAP, CELL };
