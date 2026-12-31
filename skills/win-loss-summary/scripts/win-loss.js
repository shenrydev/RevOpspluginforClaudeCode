#!/usr/bin/env node
// Summarizes closed deals in a CSV export of opportunities: win rate by count
// and by amount, cycle length, loss reasons, and win rate by one group column.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--today": "today",
    "--from": "from",
    "--to": "to",
    "--days": "days",
    "--by": "by",
    "--won": "won",
    "--lost": "lost",
    "--min-sample": "minSample",
    "--outcome": "outcome",
    "--amount": "amount",
    "--close-date": "closeDate",
    "--created": "created",
    "--loss-reason": "lossReason",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `win-loss.js: summarize won and lost deals.

Usage:
  node win-loss.js <opportunities.csv> [options]

What it reports on closed deals:
  win rate by number of deals and by amount, days from created to closed for
  won and for lost deals, the most common loss reasons, and the win rate for
  each value of one column you choose.

Options:
  --today YYYY-MM-DD     The last day counted. Default: this machine's date.
                         Pass it so the same file gives the same answer later.
  --from YYYY-MM-DD      Count only deals closed on or after this day.
  --to YYYY-MM-DD        Count only deals closed on or before this day.
                         Default: the --today date.
  --days <n>             Count only deals closed in the n days up to --today.
                         Not used together with --from or --to.
  --by <column>          Also show the win rate for each value of this column,
                         such as Source or Owner.
  --won <a,b,c>          Values that mean a deal was won. Default: any value
                         with the word "won" in it.
  --lost <a,b,c>         Values that mean a deal was lost. Default: any value
                         with the word "lost" in it.
  --min-sample <n>       Closed deals needed before a rate is shown without a
                         small-sample warning. Default 10. A setting, not a standard.
  --day-first            Read 3/4/2026 as 3 April, not March 4.
  --limit <n>            Loss reasons and group values to print. Default 10.
  --out <file.csv>       Save every counted deal with "Outcome" and
                         "Cycle days" columns.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --outcome --amount --close-date --created --loss-reason

A win rate is won deals divided by won plus lost deals. Open deals are not counted.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "outcome", option: "--outcome", label: "outcome", names: ["outcome", "result", "stage", "stage name", "deal stage", "opportunity stage", "sales stage", "status"] },
  { key: "amount", option: "--amount", label: "amount", names: ["amount", "deal amount", "opportunity amount", "deal value", "value", "acv", "arr"] },
  { key: "closeDate", option: "--close-date", label: "close date", names: ["close date", "closed date", "closing date", "closed at", "date closed"] },
  { key: "created", option: "--created", label: "created", names: ["created date", "created at", "created", "create date", "date created", "created on", "open date"] },
  { key: "lossReason", option: "--loss-reason", label: "loss reason", names: ["loss reason", "lost reason", "closed lost reason", "reason lost", "close reason", "closed reason"] },
];

// A number rounded to one decimal place, so the text and the JSON agree.
function round1(number) {
  return Math.round(number * 10) / 10;
}

// A share of a whole as a percentage with one decimal place, or null when the whole is nothing.
function rate(part, whole) {
  return whole > 0 ? round1((part / whole) * 100) : null;
}

function rateText(value) {
  return value === null ? "n/a" : value.toFixed(1) + "%";
}

function nameList(value, option) {
  const names = String(value)
    .split(",")
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "");
  if (names.length === 0) throw new c.UsageError(`${option} needs at least one value, such as ${option} "Closed Won".`);
  return names;
}

// "won", "lost" or null for a deal that is still open or has another outcome.
// With no --won or --lost list, the words decide. "Not won" and "won't
// proceed" are not wins: a "won" with a negation before it counts as lost, and
// a value that holds both words is left out, because it cannot be told apart.
const WON_WORD = /\b(closed)?won\b/;
const LOST_WORD = /\b(closed)?lost\b/;
const NOT_WON = /\b(not|non|no|never)[\s_-]*won\b|\bunwon\b/;
function outcomeOf(value, wonList, lostList) {
  const text = value.trim().toLowerCase();
  if (wonList || lostList) {
    if (wonList ? wonList.includes(text) : wordOutcome(text) === "won") return "won";
    if (lostList ? lostList.includes(text) : wordOutcome(text) === "lost") return "lost";
    return null;
  }
  return wordOutcome(text);
}
function wordOutcome(text) {
  const words = text.replace(/['\u2019]/g, "");
  if (NOT_WON.test(words)) return "lost";
  const won = WON_WORD.test(words);
  const lost = LOST_WORD.test(words);
  if (won && lost) return null;
  return won ? "won" : lost ? "lost" : null;
}

function dayOption(value, option) {
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${option} must be a date written as YYYY-MM-DD, such as 2026-03-09.`);
  return { text, day: c.dayNumber(date) };
}

// Counts and rates for a list of counted deals.
function tally(deals) {
  const won = deals.filter((deal) => deal.outcome === "won");
  const lost = deals.filter((deal) => deal.outcome === "lost");
  const sum = (list) => list.reduce((total, deal) => total + deal.amount, 0);
  const wonAmount = sum(won);
  const lostAmount = sum(lost);
  return {
    closed: deals.length,
    won: won.length,
    lost: lost.length,
    winRate: rate(won.length, deals.length),
    wonAmount,
    lostAmount,
    closedAmount: wonAmount + lostAmount,
    winRateByAmount: rate(wonAmount, wonAmount + lostAmount),
  };
}

// Days from created to closed for the deals where both dates could be read.
function cycle(deals) {
  const days = deals
    .filter((deal) => deal.cycleDays !== null)
    .map((deal) => deal.cycleDays)
    .sort((a, b) => a - b);
  if (days.length === 0) return { deals: 0, averageDays: null, medianDays: null, shortestDays: null, longestDays: null };
  return {
    deals: days.length,
    averageDays: round1(days.reduce((total, value) => total + value, 0) / days.length),
    medianDays: c.median(days),
    shortestDays: days[0],
    longestDays: days[days.length - 1],
  };
}

function analyse(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.outcome === -1) throw new c.UsageError(`No outcome or stage column was found. ${c.columnList(headers)} Name one with --outcome.`);
  let byColumn = -1;
  if (options.by !== undefined) {
    byColumn = c.findColumn(headers, options.by);
    if (byColumn === -1) throw new c.UsageError(`--by: there is no column called ${c.show(options.by, 60)}. ${c.columnList(headers)}`);
  }
  const wonList = options.won === undefined ? null : nameList(options.won, "--won");
  const lostList = options.lost === undefined ? null : nameList(options.lost, "--lost");
  if (wonList && lostList && wonList.some((name) => lostList.includes(name))) throw new c.UsageError("--won and --lost name the same value. A deal cannot be both.");
  const minSample = options.minSample === undefined ? 10 : c.wholeNumber(options.minSample, "--min-sample", 1, 100000);

  const todayText = options.today === undefined ? c.localToday() : String(options.today).trim();
  const today = dayOption(todayText, "--today");
  const hasRange = options.from !== undefined || options.to !== undefined || options.days !== undefined;
  if (options.days !== undefined && (options.from !== undefined || options.to !== undefined)) throw new c.UsageError("--days cannot be used with --from or --to. Give one or the other.");
  if (hasRange && columns.closeDate === -1) throw new c.UsageError("--from, --to and --days need a close date column. Name it with --close-date.");
  const to = options.to === undefined ? today : dayOption(options.to, "--to");
  let from = options.from === undefined ? null : dayOption(options.from, "--from");
  const days = options.days === undefined ? null : c.wholeNumber(options.days, "--days", 1, 100000);
  if (days !== null) from = { text: c.isoDay((today.day - days + 1) * c.DAY), day: today.day - days + 1 };
  if (from && from.day > to.day) throw new c.UsageError(`The period starts on ${from.text}, after it ends on ${to.text}.`);

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const leftOut = { noCloseDate: 0, closeDateNotRead: 0, beforePeriod: 0, afterPeriod: 0 };
  const unreadable = { amount: 0, created: 0, negativeAmount: 0 };
  const cycleLeftOut = { noCreated: 0, createdAfterClose: 0 };
  const counted = [];
  let notClosed = 0;

  table.rows.forEach((row, index) => {
    const outcome = outcomeOf(cell(row, "outcome"), wonList, lostList);
    if (outcome === null) {
      notClosed++;
      return;
    }
    let close = null;
    if (columns.closeDate !== -1) {
      const text = cell(row, "closeDate");
      close = text === "" ? null : c.parseDate(text, options.dayFirst);
      if (text === "") return void leftOut.noCloseDate++;
      if (!close) return void leftOut.closeDateNotRead++;
      const day = c.dayNumber(close);
      if (from && day < from.day) return void leftOut.beforePeriod++;
      if (day > to.day) return void leftOut.afterPeriod++;
    }
    let amount = 0;
    const amountText = cell(row, "amount");
    if (amountText !== "") {
      const parsed = c.parseNumber(amountText);
      if (parsed === null) unreadable.amount++;
      // An amount below zero, such as a credit or a refund row, would push the
      // win rate by amount past 100%. It is counted as 0 and reported.
      else if (parsed < 0) unreadable.negativeAmount++;
      else amount = parsed;
    }
    let cycleDays = null;
    if (columns.created !== -1 && close) {
      const text = cell(row, "created");
      const created = text === "" ? null : c.parseDate(text, options.dayFirst);
      if (text === "") cycleLeftOut.noCreated++;
      else if (!created) unreadable.created++;
      else if (c.dayNumber(created) > c.dayNumber(close)) cycleLeftOut.createdAfterClose++;
      else cycleDays = c.dayNumber(close) - c.dayNumber(created);
    }
    const deal = { row: c.rowNumber(table, index), outcome, amount, cycleDays, reason: cell(row, "lossReason") || "(no reason given)", group: byColumn === -1 ? null : row[byColumn].trim() || "(empty)", cells: row };
    counted.push(deal);
  });

  const overall = tally(counted);
  const lost = counted.filter((deal) => deal.outcome === "lost");
  // Reasons and groups are counted in Maps, so text from the file is never a property name.
  let reasons = null;
  if (columns.lossReason !== -1) {
    const found = new Map();
    lost.forEach((deal) => {
      if (!found.has(deal.reason)) found.set(deal.reason, { reason: deal.reason, deals: 0, shareOfLost: null, amount: 0 });
      const entry = found.get(deal.reason);
      entry.deals++;
      entry.amount += deal.amount;
    });
    reasons = Array.from(found.values()).sort((a, b) => b.deals - a.deals || b.amount - a.amount || c.byText(a.reason, b.reason));
    reasons.forEach((entry) => (entry.shareOfLost = rate(entry.deals, lost.length)));
  }
  let groups = null;
  if (byColumn !== -1) {
    const found = new Map();
    counted.forEach((deal) => {
      if (!found.has(deal.group)) found.set(deal.group, []);
      found.get(deal.group).push(deal);
    });
    groups = Array.from(found, ([value, deals]) => Object.assign({ value }, tally(deals), { smallSample: deals.length < minSample })).sort((a, b) => b.closed - a.closed || c.byText(a.value, b.value));
  }
  const hasCycle = columns.created !== -1 && columns.closeDate !== -1;
  return {
    today: todayText,
    todayFromMachine: options.today === undefined,
    period: { from: from ? from.text : null, to: columns.closeDate === -1 ? null : to.text, days },
    columns,
    byColumn,
    wonList,
    lostList,
    minSample,
    deals: table.rows.length,
    notClosed,
    leftOut,
    leftOutTotal: leftOut.noCloseDate + leftOut.closeDateNotRead + leftOut.beforePeriod + leftOut.afterPeriod,
    overall,
    smallSample: overall.closed < minSample,
    cycle: hasCycle ? { won: cycle(counted.filter((deal) => deal.outcome === "won")), lost: cycle(lost), leftOut: cycleLeftOut } : null,
    reasons,
    groups,
    unreadable,
    counted,
  };
}

function columnsUsed(headers, result) {
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);
  if (result.byColumn !== -1) used.push(`${c.show(headers[result.byColumn], 40)} (group)`);
  return used.join(", ");
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const headers = table.headers;
  const overall = result.overall;
  const hasAmount = result.columns.amount !== -1;

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Outcome", "Cycle days"])];
    result.counted.forEach((deal) => rows.push([deal.row].concat(deal.cells, [deal.outcome === "won" ? "Won" : "Lost", deal.cycleDays === null ? "" : deal.cycleDays])));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
    columns.by = result.byColumn === -1 ? null : headers[result.byColumn];
    const sums = (entry) => Object.assign({}, entry, hasAmount ? {} : { wonAmount: null, lostAmount: null, closedAmount: null, winRateByAmount: null });
    session.out(
      c.toJson({
        file,
        today: result.today,
        period: result.period,
        columns,
        wonValues: result.wonList,
        lostValues: result.lostList,
        minSample: result.minSample,
        deals: result.deals,
        notClosed: result.notClosed,
        leftOut: Object.assign({ total: result.leftOutTotal }, result.leftOut),
        overall: sums(overall),
        smallSample: result.smallSample,
        cycle: result.cycle,
        lossReasons: result.reasons === null ? null : result.reasons.map((entry) => Object.assign({}, entry, hasAmount ? {} : { amount: null })),
        by: result.groups === null ? null : { column: columns.by, groups: result.groups.map(sums) },
        couldNotRead: result.unreadable,
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  const period = result.period;
  out(`File: ${c.show(file, 200)}`);
  out(`Deals: ${c.count(result.deals)} (${c.count(overall.won)} won, ${c.count(overall.lost)} lost, ${c.count(result.notClosed)} not closed, ${c.count(result.leftOutTotal)} left out)`);
  out(`Today: ${result.today}${result.todayFromMachine ? " (this machine's date. Pass --today to fix it.)" : ""}`);
  if (period.to === null) out("Period: not applied. No close date column was found. Name one with --close-date.");
  else if (period.from === null) out(`Period: every close date up to ${period.to}`);
  else out(`Period: close dates from ${period.from} to ${period.to}${period.days === null ? "" : ` (${c.plural(period.days, "day", "days")})`}`);
  out(`Columns used: ${columnsUsed(headers, result)}`);
  out(`Won means: ${result.wonList ? result.wonList.map((name) => c.show(name, 40)).join(", ") : 'any value with the word "won" in it, unless "not" or "no" comes before it'}`);
  out(`Lost means: ${result.lostList ? result.lostList.map((name) => c.show(name, 40)).join(", ") : 'any value with the word "lost" in it'}`);
  if (result.leftOutTotal > 0) {
    const leftOut = result.leftOut;
    const parts = [
      leftOut.noCloseDate > 0 ? `${c.count(leftOut.noCloseDate)} with no close date` : "",
      leftOut.closeDateNotRead > 0 ? `${c.count(leftOut.closeDateNotRead)} with a close date that could not be read` : "",
      leftOut.beforePeriod > 0 ? `${c.count(leftOut.beforePeriod)} closed before the period` : "",
      leftOut.afterPeriod > 0 ? `${c.count(leftOut.afterPeriod)} closed after the period` : "",
    ].filter(Boolean);
    out(`Left out: ${c.plural(result.leftOutTotal, "won or lost deal", "won or lost deals")} (${parts.join(", ")}). Every number below is for the other ${c.count(overall.closed)}.`);
  }
  out("This describes deals that already closed. It does not predict the next one.");

  out("");
  out(`Win rate by deals: ${rateText(overall.winRate)} (${c.count(overall.won)} won of ${c.count(overall.closed)} closed)`);
  if (hasAmount) out(`Win rate by amount: ${rateText(overall.winRateByAmount)} (${c.count(overall.wonAmount)} won of ${c.count(overall.closedAmount)} closed)`);
  else out("Not checked: win rate by amount. No amount column was found.");
  if (result.smallSample) out(`Small sample: ${c.plural(overall.closed, "closed deal", "closed deals")}, under the ${c.count(result.minSample)} set by --min-sample. One deal moves the rate a lot.`);
  if (result.unreadable.amount > 0) out(`Could not read: ${c.plural(result.unreadable.amount, "amount", "amounts")}. An unreadable amount counts as 0.`);
  if (result.unreadable.negativeAmount > 0) out(`Left out: ${c.plural(result.unreadable.negativeAmount, "amount", "amounts")} below zero. An amount below zero counts as 0. The deal is still counted.`);

  out("");
  if (result.cycle === null) out(`Not checked: days from created to closed. No ${result.columns.created === -1 ? "created" : "close date"} column was found.`);
  else {
    out("Days from created to closed");
    const number = (value) => (value === null ? "n/a" : c.count(value));
    const rows = [["Outcome", "Deals", "Average", "Median", "Shortest", "Longest"]];
    [["Won", result.cycle.won], ["Lost", result.cycle.lost]].forEach(([label, entry]) => rows.push([label, c.count(entry.deals), number(entry.averageDays), number(entry.medianDays), number(entry.shortestDays), number(entry.longestDays)]));
    c.table(rows, [1, 2, 3, 4, 5]).forEach(out);
    const skipped = [
      result.cycle.leftOut.noCreated > 0 ? `${c.count(result.cycle.leftOut.noCreated)} with no created date` : "",
      result.unreadable.created > 0 ? `${c.count(result.unreadable.created)} with a created date that could not be read` : "",
      result.cycle.leftOut.createdAfterClose > 0 ? `${c.count(result.cycle.leftOut.createdAfterClose)} created after the close date` : "",
    ].filter(Boolean);
    if (skipped.length > 0) out(`Left out of the days: ${skipped.join(", ")}.`);
  }

  out("");
  if (result.reasons === null) out("Not checked: loss reasons. No loss reason column was found.");
  else if (overall.lost === 0) out("Loss reasons: no lost deals in the period.");
  else {
    out(`Loss reasons: ${c.plural(overall.lost, "lost deal", "lost deals")}`);
    if (limit > 0) {
      const rows = [["Reason", "Lost", "Share of lost"].concat(hasAmount ? ["Amount"] : [])];
      result.reasons.slice(0, limit).forEach((entry) => rows.push([c.show(entry.reason, 50), c.count(entry.deals), rateText(entry.shareOfLost)].concat(hasAmount ? [c.count(entry.amount)] : [])));
      c.table(rows, [1, 2, 3]).forEach(out);
      if (result.reasons.length > limit) out(`...and ${c.plural(result.reasons.length - limit, "more reason", "more reasons")}. Use --limit or --json to see them all.`);
    }
  }

  if (result.groups !== null) {
    out("");
    out(`Win rate by ${c.show(headers[result.byColumn], 30)}`);
    if (limit > 0) {
      const rows = [[c.show(headers[result.byColumn], 30), "Closed", "Won", "Lost", "Win rate"].concat(hasAmount ? ["Won amount", "By amount"] : [], [""])];
      result.groups.slice(0, limit).forEach((entry) =>
        rows.push([c.show(entry.value, 30), c.count(entry.closed), c.count(entry.won), c.count(entry.lost), rateText(entry.winRate)].concat(hasAmount ? [c.count(entry.wonAmount), rateText(entry.winRateByAmount)] : [], [entry.smallSample ? "small sample" : ""])),
      );
      c.table(rows, [1, 2, 3, 4, 5, 6]).forEach(out);
      if (result.groups.length > limit) out(`...and ${c.plural(result.groups.length - limit, "more value", "more values")}. Use --limit or --json to see them all.`);
    }
    const small = result.groups.filter((entry) => entry.smallSample).length;
    if (small > 0) out(`Small sample: ${c.plural(small, "value has", "values have")} under ${c.count(result.minSample)} closed deals. Do not rank on those rates.`);
  } else {
    out("");
    out("Not shown: win rate by group. Name a column with --by, such as --by Source.");
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(overall.closed, "deal", "deals")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, outcomeOf, tally, cycle, COLUMNS };
if (require.main === module) c.main(run);
