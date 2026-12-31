#!/usr/bin/env node
// Measures days from created to closed for won and for lost deals in a CSV
// export of opportunities: the median and the 90th percentile, overall and
// for each value of one column, and flags rows that closed before they were created.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--by": "by",
    "--won": "won",
    "--lost": "lost",
    "--min-sample": "minSample",
    "--from": "from",
    "--to": "to",
    "--outcome": "outcome",
    "--created": "created",
    "--close-date": "closeDate",
    "--name": "name",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `cycle.js: measure how many days deals take to close.

Usage:
  node cycle.js <opportunities.csv> [options]

What it reports on won and lost deals:
  the median and the 90th percentile of days from created to closed, with the
  shortest and the longest, overall and for each value of one column you
  choose. Rows with a close date before the created date are flagged and
  left out of the days.

Options:
  --by <column>          Also show the days for each value of this column,
                         such as Segment or Owner.
  --won <a,b,c>          Values that mean a deal was won, matched exactly.
                         Default: any value with the word "won" in it, such
                         as "7 - Closed Won", and the value "win".
  --lost <a,b,c>         Values that mean a deal was lost, matched exactly.
                         Default: any value with the word "lost" in it, a
                         value that says not won, and the value "loss".
  --min-sample <n>       Deals needed before a line is shown without a
                         small-sample warning. Default 10. A setting, not a standard.
  --from YYYY-MM-DD      Count only deals closed on or after this day.
  --to YYYY-MM-DD        Count only deals closed on or before this day.
  --day-first            Read 3/4/2026 as 3 April, not March 4.
  --limit <n>            Flagged rows and group values to print. Default 10.
  --out <file.csv>       Save every counted and flagged deal with "Outcome",
                         "Days to close" and "Problem" columns.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column):
  --outcome --created --close-date --name
--name also takes "none" to skip it.

Days are whole days between the two dates. A deal created and closed on the
same day counts as 0. The 90th percentile is the nearest rank: the smallest
number of days that at least 90% of the deals are at or below.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
// The sales_cycle tool of the GTM MCP Server guesses the outcome, created
// and close date columns from the same lists.
const COLUMNS = [
  { key: "outcome", option: "--outcome", label: "outcome", names: ["outcome", "result", "won lost", "win loss", "stage", "stage name", "deal stage", "opportunity stage", "sales stage", "status"] },
  { key: "created", option: "--created", label: "created", names: ["created date", "created", "created at", "create date", "date created", "created on", "open date", "opened"] },
  { key: "closeDate", option: "--close-date", label: "close date", names: ["close date", "closed date", "closing date", "closed", "closed at", "date closed", "closed on", "actual close date"] },
  { key: "name", option: "--name", label: "name", names: ["opportunity name", "deal name", "name", "opportunity", "deal", "account name", "account"] },
];

// Text in lower case with punctuation turned into single spaces, so that
// "Closed Won", "closed-won" and "CLOSED_WON" are one value.
function plain(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function nameList(value, option) {
  const names = String(value)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  if (names.length === 0) throw new c.UsageError(`${option} needs at least one value, such as ${option} "Closed Won".`);
  const plainNames = names.map(plain);
  if (plainNames.includes("")) throw new c.UsageError(`${option} has a value with no letters or digits in it.`);
  return plainNames;
}

// "won", "lost" or null for a deal that is still open.
// With no --won or --lost list, the words decide: the whole word won or lost
// anywhere in the value, so "7 - Closed Won" and "Deal Won" are won. "Not won"
// counts as lost, and a value that holds both words is left out, because it
// cannot be told apart. A value that is only "win" or "loss" counts too.
// The sales_cycle tool of the GTM MCP Server reads a value by the same rule.
const WON_WORD = /\b(closed)?won\b/;
const LOST_WORD = /\b(closed)?lost\b/;
const NOT_WON = /\b(not|non|no|never)[\s_-]*won\b|\bunwon\b/;
const WON_EXACT = ["won", "closed won", "win"];
const LOST_EXACT = ["lost", "closed lost", "loss"];
function wordOutcome(text) {
  const words = text.replace(/['\u2019]/g, "");
  if (NOT_WON.test(words)) return "lost";
  const won = WON_WORD.test(words);
  const lost = LOST_WORD.test(words);
  if (won && lost) return null;
  if (won || lost) return won ? "won" : "lost";
  const exact = plain(words);
  return WON_EXACT.includes(exact) ? "won" : LOST_EXACT.includes(exact) ? "lost" : null;
}

// wonList and lostList: the plain values given with --won and --lost, or
// null. A list is matched exactly. An outcome with no list keeps the word rule.
function outcomeOf(value, wonList, lostList) {
  const text = String(value).trim().toLowerCase();
  if (wonList || lostList) {
    const exact = plain(text);
    if (wonList ? wonList.includes(exact) : wordOutcome(text) === "won") return "won";
    if (lostList ? lostList.includes(exact) : wordOutcome(text) === "lost") return "lost";
    return null;
  }
  return wordOutcome(text);
}

function dayOption(value, option) {
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${option} must be a date written as YYYY-MM-DD, such as 2026-03-09.`);
  return { text, day: c.dayNumber(date) };
}

// The median, the 90th percentile and the range of a list of day counts.
function stats(days, minSample) {
  const sorted = days.slice().sort((a, b) => a - b);
  if (sorted.length === 0) return { deals: 0, medianDays: null, p90Days: null, shortestDays: null, longestDays: null, smallSample: true };
  return {
    deals: sorted.length,
    medianDays: c.median(sorted),
    p90Days: c.percentile(sorted, 0.9),
    shortestDays: sorted[0],
    longestDays: sorted[sorted.length - 1],
    smallSample: sorted.length < minSample,
  };
}

// The three lines of numbers for a list of counted deals: won, lost and both.
function summary(deals, minSample) {
  const days = (outcome) => deals.filter((deal) => outcome === null || deal.outcome === outcome).map((deal) => deal.days);
  return { won: stats(days("won"), minSample), lost: stats(days("lost"), minSample), all: stats(days(null), minSample) };
}

function analyse(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.outcome === -1) throw new c.UsageError(`No outcome or stage column was found. ${c.columnList(headers)} Name one with --outcome.`);
  if (columns.created === -1) throw new c.UsageError(`No created date column was found. ${c.columnList(headers)} Name one with --created.`);
  if (columns.closeDate === -1) throw new c.UsageError(`No close date column was found. ${c.columnList(headers)} Name one with --close-date.`);
  let byColumn = -1;
  if (options.by !== undefined) {
    byColumn = c.findColumn(headers, options.by);
    if (byColumn === -1) throw new c.UsageError(`--by: there is no column called ${c.show(options.by, 60)}. ${c.columnList(headers)}`);
  }
  const wonList = options.won === undefined ? null : nameList(options.won, "--won");
  const lostList = options.lost === undefined ? null : nameList(options.lost, "--lost");
  if (wonList && lostList && wonList.some((name) => lostList.includes(name))) throw new c.UsageError("--won and --lost name the same value. A deal cannot be both.");
  const minSample = options.minSample === undefined ? 10 : c.wholeNumber(options.minSample, "--min-sample", 1, 100000);
  const from = options.from === undefined ? null : dayOption(options.from, "--from");
  const to = options.to === undefined ? null : dayOption(options.to, "--to");
  if (from && to && from.day > to.day) throw new c.UsageError(`The period starts on ${from.text}, after it ends on ${to.text}.`);

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const leftOut = { noCloseDate: 0, closeDateNotRead: 0, beforePeriod: 0, afterPeriod: 0, noCreated: 0, createdNotRead: 0 };
  const counted = [];
  const flagged = [];
  let notClosed = 0;

  table.rows.forEach((row, index) => {
    const outcome = outcomeOf(cell(row, "outcome"), wonList, lostList);
    if (outcome === null) return void notClosed++;
    const closeText = cell(row, "closeDate");
    if (closeText === "") return void leftOut.noCloseDate++;
    const close = c.parseDate(closeText, options.dayFirst);
    if (!close) return void leftOut.closeDateNotRead++;
    const closeDay = c.dayNumber(close);
    if (from && closeDay < from.day) return void leftOut.beforePeriod++;
    if (to && closeDay > to.day) return void leftOut.afterPeriod++;
    const createdText = cell(row, "created");
    if (createdText === "") return void leftOut.noCreated++;
    const created = c.parseDate(createdText, options.dayFirst);
    if (!created) return void leftOut.createdNotRead++;
    const deal = {
      row: c.rowNumber(table, index),
      outcome,
      name: cell(row, "name"),
      created: c.isoDay(created.ms),
      closed: c.isoDay(close.ms),
      days: closeDay - c.dayNumber(created),
      group: byColumn === -1 ? null : row[byColumn].trim() || "(empty)",
      cells: row,
    };
    // A deal cannot close before it exists. The dates are wrong, so the row is
    // shown to the user and kept out of every number.
    if (deal.days < 0) flagged.push(deal);
    else counted.push(deal);
  });

  // Groups are collected in a Map, so text from the file is never a property name.
  let groups = null;
  if (byColumn !== -1) {
    const found = new Map();
    counted.forEach((deal) => {
      if (!found.has(deal.group)) found.set(deal.group, []);
      found.get(deal.group).push(deal);
    });
    groups = Array.from(found, ([value, deals]) => Object.assign({ value }, summary(deals, minSample))).sort((a, b) => b.all.deals - a.all.deals || c.byText(a.value, b.value));
  }
  return {
    columns,
    byColumn,
    wonList,
    lostList,
    minSample,
    period: { from: from ? from.text : null, to: to ? to.text : null },
    deals: table.rows.length,
    notClosed,
    leftOut,
    leftOutTotal: leftOut.noCloseDate + leftOut.closeDateNotRead + leftOut.beforePeriod + leftOut.afterPeriod + leftOut.noCreated + leftOut.createdNotRead,
    overall: summary(counted, minSample),
    groups,
    counted,
    flagged,
  };
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const headers = table.headers;
  const PROBLEM = "Close date before created date";

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Outcome", "Days to close", "Problem"])];
    result.counted
      .concat(result.flagged)
      .sort((a, b) => a.row - b.row)
      .forEach((deal) => rows.push([deal.row].concat(deal.cells, [deal.outcome === "won" ? "Won" : "Lost", deal.days < 0 ? "" : deal.days, deal.days < 0 ? PROBLEM : ""])));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
    columns.by = result.byColumn === -1 ? null : headers[result.byColumn];
    session.out(
      c.toJson({
        file,
        columns,
        wonValues: result.wonList,
        lostValues: result.lostList,
        minSample: result.minSample,
        period: result.period,
        deals: result.deals,
        counted: result.counted.length,
        notClosed: result.notClosed,
        leftOut: Object.assign({ total: result.leftOutTotal }, result.leftOut),
        overall: result.overall,
        by: result.groups === null ? null : { column: columns.by, groups: result.groups },
        closedBeforeCreated: {
          rows: result.flagged.length,
          list: result.flagged.map((deal) => ({ row: deal.row, name: deal.name, outcome: deal.outcome, created: deal.created, closed: deal.closed, daysBefore: -deal.days })),
        },
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  const leftOut = result.leftOut;
  const number = (value) => (value === null ? "n/a" : c.count(value));
  const line = (label, entry) => [label, c.count(entry.deals), number(entry.medianDays), number(entry.p90Days), number(entry.shortestDays), number(entry.longestDays), entry.smallSample ? "small sample" : ""];
  out(`File: ${c.show(file, 200)}`);
  out(`Deals: ${c.count(result.deals)} (${c.count(result.counted.length)} counted, ${c.count(result.flagged.length)} flagged, ${c.count(result.leftOutTotal)} left out, ${c.count(result.notClosed)} not closed)`);
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);
  if (result.byColumn !== -1) used.push(`${c.show(headers[result.byColumn], 40)} (group)`);
  out(`Columns used: ${used.join(", ")}`);
  out(`Won means: ${result.wonList ? result.wonList.map((name) => c.show(name, 40)).join(", ") : 'any value with the word "won" in it, unless "not" or "no" comes before it, or the value "win"'}`);
  out(`Lost means: ${result.lostList ? result.lostList.map((name) => c.show(name, 40)).join(", ") : 'any value with the word "lost" in it, or the value "loss"'}`);
  if (result.period.from === null && result.period.to === null) out("Period: not applied. Deals of every close date are counted.");
  else if (result.period.from === null) out(`Period: close dates up to ${result.period.to}`);
  else if (result.period.to === null) out(`Period: close dates from ${result.period.from}`);
  else out(`Period: close dates from ${result.period.from} to ${result.period.to}`);
  if (result.leftOutTotal > 0) {
    const parts = [
      leftOut.noCloseDate > 0 ? `${c.count(leftOut.noCloseDate)} with no close date` : "",
      leftOut.closeDateNotRead > 0 ? `${c.count(leftOut.closeDateNotRead)} with a close date that could not be read` : "",
      leftOut.beforePeriod > 0 ? `${c.count(leftOut.beforePeriod)} closed before the period` : "",
      leftOut.afterPeriod > 0 ? `${c.count(leftOut.afterPeriod)} closed after the period` : "",
      leftOut.noCreated > 0 ? `${c.count(leftOut.noCreated)} with no created date` : "",
      leftOut.createdNotRead > 0 ? `${c.count(leftOut.createdNotRead)} with a created date that could not be read` : "",
    ].filter(Boolean);
    out(`Left out: ${c.plural(result.leftOutTotal, "won or lost deal", "won or lost deals")} (${parts.join(", ")}).`);
  }
  out("Days are whole days from the created date to the close date. This describes deals that already closed.");

  out("");
  out("Days to close");
  const rows = [["Outcome", "Deals", "Median", "90th percentile", "Shortest", "Longest", ""]];
  rows.push(line("Won", result.overall.won), line("Lost", result.overall.lost), line("Won and lost", result.overall.all));
  c.table(rows, [1, 2, 3, 4, 5]).forEach(out);

  out("");
  if (result.groups === null) out("Not shown: days to close by group. Name a column with --by, such as --by Segment.");
  else {
    const title = c.show(headers[result.byColumn], 30);
    out(`Days to close by ${title}`);
    if (limit > 0) {
      const grouped = [[title, "Outcome", "Deals", "Median", "90th percentile", "Shortest", "Longest", ""]];
      result.groups.slice(0, limit).forEach((entry) => {
        grouped.push([c.show(entry.value, 30)].concat(line("Won", entry.won)), [""].concat(line("Lost", entry.lost)));
      });
      c.table(grouped, [2, 3, 4, 5, 6]).forEach(out);
      if (result.groups.length > limit) out(`...and ${c.plural(result.groups.length - limit, "more value", "more values")}. Use --limit or --json to see them all.`);
    }
  }
  const small = [result.overall.won, result.overall.lost].concat(result.groups === null ? [] : result.groups.flatMap((entry) => [entry.won, entry.lost])).filter((entry) => entry.smallSample).length;
  if (small > 0) out(`Small sample: ${c.plural(small, "line has", "lines have")} under ${c.count(result.minSample)} deals. A few deals move those numbers a lot. Do not compare on them.`);

  out("");
  if (result.flagged.length === 0) out("Close date before created date: none.");
  else {
    out(`Close date before created date: ${c.plural(result.flagged.length, "row", "rows")}. Left out of the days. Check those dates in the CRM.`);
    const listed = result.flagged.slice(0, limit).map((deal) => [`row ${c.count(deal.row)}`, deal.outcome === "won" ? "Won" : "Lost", `created ${deal.created}`, `closed ${deal.closed}`, c.show(deal.name, 40)]);
    c.table(listed, [], "  ").forEach(out);
    if (result.flagged.length > limit) out(`...and ${c.plural(result.flagged.length - limit, "more row", "more rows")}. Use --limit, --out or --json to see them all.`);
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.counted.length + result.flagged.length, "deal", "deals")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, outcomeOf, plain, stats, COLUMNS };
if (require.main === module) c.main(run);
