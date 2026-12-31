#!/usr/bin/env node
// Lays out the renewals in a CSV of accounts on a calendar: how many renew
// in each month of a window and for how much, which fall inside a notice
// period you give, and which rows have no renewal date or one that cannot
// be read.
// Reads one file, prints a report, and writes only where --out says.
// The calendar is in renewal-calendar.js.
"use strict";

const c = require("./common.js");
const calendar = require("./renewal-calendar.js");

const SPEC = {
  values: { "--today": "today", "--months": "months", "--notice-days": "noticeDays", "--account": "account", "--renewal": "renewal", "--amount": "amount", "--limit": "limit", "--out": "out" },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `renewals.js: the renewals in a file, month by month, with the ones inside your notice period.

Usage:
  node renewals.js <accounts.csv> --today <date> [options]

What it reports:
  renewals and their amount for each month of a window, the renewals
  inside a notice period you give, the renewals in the window soonest
  first, and the rows with a renewal date before today, after the window,
  missing, or not readable.

Options:
  --today YYYY-MM-DD   The day to count from. Default: this machine's date.
  --months <n>         Months in the window, counting the month of that
                       day. Default 12. 1 to 60.
  --notice-days <n>    Your notice period in days. With it, the renewals
                       from that day to n days after it are listed with
                       their notice date. Without it there is no notice
                       section, because no period is assumed.
  --day-first          Read 3/4/2027 as 3 April, not March 4.
  --limit <n>          Rows of each list to print. Default 10.
  --out <file.csv>     Save every row with "Renewal date read", "Days from
                       today", "Month", "Status", "Inside the notice
                       period" and "Notice date" columns.
  --force              Allow --out to replace a file that exists.
  --json               Print the result as JSON.
  --help               Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --account --renewal --amount

Dates may be 2027-03-09 or 3/9/2027, with or without a time after them,
which is not used. A date in any other form is counted as not readable
and its row is named. Amounts are added up as written, in whole cents,
with no currency changed. A row with no amount is counted with no amount.
It does not say whether a renewal is late, at risk or likely.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

const OPTIONS = { account: "--account", renewal: "--renewal", amount: "--amount" };

function body(file, options, session) {
  const limit = options.limit === undefined ? calendar.DEFAULT_LIMIT : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const months = options.months === undefined ? calendar.DEFAULT_MONTHS : c.wholeNumber(options.months, "--months", 1, calendar.MAX_MONTHS);
  const noticeDays = options.noticeDays === undefined ? null : c.wholeNumber(options.noticeDays, "--notice-days", 0, calendar.MAX_NOTICE_DAYS);
  const todayFromMachine = options.today === undefined;
  const today = todayFromMachine ? c.localToday() : String(options.today).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || calendar.readDay(today, false) === null) throw new c.UsageError("--today must be a real date written as YYYY-MM-DD, such as 2027-02-15.");
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const columns = {};
  calendar.COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(table.headers, options[column.key], column.names, OPTIONS[column.key])));
  if (columns.renewal === -1) throw new c.UsageError(`Could not find the renewal date column. Name it with --renewal. ${c.columnList(table.headers)}`);

  let result;
  try {
    result = calendar.calendar(table, { asOf: today, months, noticeDays, dayFirst: Boolean(options.dayFirst), columns });
  } catch (error) {
    if (error instanceof calendar.CalendarError) throw new c.UsageError(error.message);
    throw error;
  }
  const { lines, data } = calendar.report(result, limit);

  if (options.out !== undefined) {
    const rows = [["Row"].concat(table.headers, ["Renewal date read", "Days from today", "Month", "Status", "Inside the notice period", "Notice date"])];
    result.every.forEach((entry, index) => rows.push([entry.row].concat(table.rows[index], [entry.date || "", entry.days === null ? "" : entry.days, entry.month || "", entry.status, entry.insideNotice === null ? "" : entry.insideNotice ? "Yes" : "No", entry.noticeDate || ""])));
    c.saveCsv(options.out, rows, session, options);
  }
  const saved = options.out === undefined ? null : options.out;

  if (options.json) {
    session.out(c.toJson(Object.assign({ file, today, todayFromMachine, saved }, data)));
    return;
  }
  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Today: ${today}${todayFromMachine ? " (this machine's date. Pass --today to fix it.)" : ""}`);
  lines.forEach(out);
  if (saved !== null) {
    out("");
    out(`Saved ${c.plural(table.rows.length, "row", "rows")} to ${c.show(saved, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run };
if (require.main === module) c.main(run);
