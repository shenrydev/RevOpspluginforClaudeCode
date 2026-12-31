#!/usr/bin/env node
// Finds open deals that need attention in a CSV export of opportunities.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--today": "today",
    "--stale-days": "staleDays",
    "--stage-days": "stageDays",
    "--closed": "closed",
    "--name": "name",
    "--stage": "stage",
    "--amount": "amount",
    "--close-date": "closeDate",
    "--last-activity": "lastActivity",
    "--next-step": "nextStep",
    "--owner": "owner",
    "--stage-date": "stageDate",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `pipeline.js: find open deals that need attention.

Usage:
  node pipeline.js <opportunities.csv> [options]

What it flags on open deals:
  no activity in over N days, no activity date, close date in the past,
  no close date, no amount, no next step, no owner, and too long in one stage.

Options:
  --today YYYY-MM-DD     The date to measure from. Default: this machine's date.
                         Pass it so the same file gives the same answer later.
  --stale-days <n>       Days without activity before a deal is stale. Default 30.
  --stage-days <n>       Days in one stage before a deal is stuck. Default 60.
                         Only used when the file has a stage date column.
  --closed <a,b,c>       Stage names that mean a deal is closed. Default: any
                         stage with the whole word "closed", "won" or "lost" in
                         it, such as "7 - Closed Won".
  --day-first            Read 3/4/2026 as 3 April, not March 4.
  --limit <n>            Worst rows to print. Default 10.
  --out <file.csv>       Save every flagged row with a "Problems" column.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --name --stage --amount --close-date --last-activity --next-step --owner --stage-date

The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "name", option: "--name", label: "name", names: ["opportunity name", "deal name", "opportunity", "deal", "name"] },
  { key: "stage", option: "--stage", label: "stage", names: ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage"] },
  { key: "amount", option: "--amount", label: "amount", names: ["amount", "deal amount", "opportunity amount", "deal value", "value", "acv", "arr"] },
  { key: "closeDate", option: "--close-date", label: "close date", names: ["close date", "expected close date", "closing date", "expected close"] },
  {
    key: "lastActivity",
    option: "--last-activity",
    label: "last activity",
    names: ["last activity", "last activity date", "last activity at", "last touch", "last touch date", "last contacted", "last contact date"],
  },
  { key: "nextStep", option: "--next-step", label: "next step", names: ["next step", "next steps", "next action"] },
  { key: "owner", option: "--owner", label: "owner", names: ["owner", "deal owner", "opportunity owner", "owner name", "sales rep", "rep", "assigned to"] },
  {
    key: "stageDate",
    option: "--stage-date",
    label: "stage date",
    names: ["stage date", "stage changed", "stage change date", "last stage change", "last stage change date", "stage entered", "stage entered date", "date entered stage", "entered stage"],
  },
];

// A stage with one of these whole words anywhere in it is a closed deal:
// "Closed Won", "7 - Closed Lost", "Deal Won", "Won - verbal". The pipeline
// coverage check and the tools of the GTM MCP Server use the same rule.
const CLOSED_STAGE = /\b(closed|won|lost)\b/i;

function isClosed(stage, closedList) {
  const text = stage.trim().toLowerCase();
  if (closedList) return closedList.includes(text);
  return CLOSED_STAGE.test(text);
}

function analyse(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));

  const todayText = options.today === undefined ? c.localToday() : String(options.today).trim();
  const today = /^\d{4}-\d{2}-\d{2}$/.test(todayText) ? c.parseDate(todayText) : null;
  if (!today) throw new c.UsageError("--today must be a date written as YYYY-MM-DD, such as 2026-03-09.");
  const todayDay = c.dayNumber(today);
  const staleDays = options.staleDays === undefined ? 30 : c.wholeNumber(options.staleDays, "--stale-days", 1, 100000);
  const stageDays = options.stageDays === undefined ? 60 : c.wholeNumber(options.stageDays, "--stage-days", 1, 100000);
  let closedList = null;
  if (options.closed !== undefined) {
    closedList = String(options.closed)
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== "");
    if (closedList.length === 0) throw new c.UsageError('--closed needs at least one stage name, such as --closed "Closed Won,Closed Lost".');
    if (columns.stage === -1) throw new c.UsageError("--closed needs a stage column. Name it with --stage.");
  }

  const problems = [
    { key: "stale", label: `No activity in over ${staleDays} days`, needs: "lastActivity" },
    { key: "noActivity", label: "No activity date", needs: "lastActivity" },
    { key: "pastClose", label: "Close date in the past", needs: "closeDate" },
    { key: "noClose", label: "No close date", needs: "closeDate" },
    { key: "noAmount", label: "No amount", needs: "amount" },
    { key: "noNextStep", label: "No next step", needs: "nextStep" },
    { key: "noOwner", label: "No owner", needs: "owner" },
    { key: "stuck", label: `In one stage over ${stageDays} days`, needs: "stageDate" },
  ];
  const checked = problems.filter((problem) => columns[problem.needs] !== -1);
  const notChecked = problems.filter((problem) => columns[problem.needs] === -1);
  if (checked.length === 0) throw new c.UsageError(`None of the columns this check needs were found. ${c.columnList(headers)} Name them with the column options. Run with --help to see them.`);
  const totals = new Map(checked.map((problem) => [problem.key, { deals: 0, amount: 0 }]));
  const unreadable = { closeDate: 0, lastActivity: 0, stageDate: 0, amount: 0 };
  const owners = new Map();
  const flagged = [];
  let open = 0;
  let closed = 0;
  let openAmount = 0;
  let flaggedAmount = 0;

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  // Returns the parsed date, or null when the cell is empty or cannot be read.
  const dateOf = (row, key) => {
    const text = cell(row, key);
    if (text === "") return null;
    const date = c.parseDate(text, options.dayFirst);
    if (!date) unreadable[key]++;
    return date;
  };

  table.rows.forEach((row, index) => {
    if (columns.stage !== -1 && isClosed(cell(row, "stage"), closedList)) {
      closed++;
      return;
    }
    open++;
    let amount = 0;
    const amountText = cell(row, "amount");
    if (amountText !== "") {
      const parsed = c.parseNumber(amountText);
      if (parsed === null) unreadable.amount++;
      else amount = parsed;
    }
    openAmount += amount;

    const found = [];
    if (columns.lastActivity !== -1) {
      const last = dateOf(row, "lastActivity");
      if (cell(row, "lastActivity") === "") found.push({ key: "noActivity", text: "No activity date" });
      else if (last && todayDay - c.dayNumber(last) > staleDays) {
        found.push({ key: "stale", text: `No activity in ${c.count(todayDay - c.dayNumber(last))} days` });
      }
    }
    if (columns.closeDate !== -1) {
      const close = dateOf(row, "closeDate");
      if (cell(row, "closeDate") === "") found.push({ key: "noClose", text: "No close date" });
      else if (close && c.dayNumber(close) < todayDay) found.push({ key: "pastClose", text: `Close date ${c.isoDay(close.ms)} is in the past` });
    }
    if (columns.amount !== -1 && amount === 0) found.push({ key: "noAmount", text: "No amount" });
    if (columns.nextStep !== -1 && cell(row, "nextStep") === "") found.push({ key: "noNextStep", text: "No next step" });
    if (columns.owner !== -1 && cell(row, "owner") === "") found.push({ key: "noOwner", text: "No owner" });
    if (columns.stageDate !== -1) {
      const since = dateOf(row, "stageDate");
      if (since && todayDay - c.dayNumber(since) > stageDays) {
        found.push({ key: "stuck", text: `In this stage for ${c.count(todayDay - c.dayNumber(since))} days` });
      }
    }

    const ownerName = columns.owner === -1 ? null : cell(row, "owner") || "(no owner)";
    if (ownerName !== null) {
      if (!owners.has(ownerName)) owners.set(ownerName, { owner: ownerName, open: 0, flagged: 0, openAmount: 0, flaggedAmount: 0 });
      const entry = owners.get(ownerName);
      entry.open++;
      entry.openAmount += amount;
      if (found.length > 0) {
        entry.flagged++;
        entry.flaggedAmount += amount;
      }
    }
    if (found.length === 0) return;
    flaggedAmount += amount;
    found.forEach((problem) => {
      const total = totals.get(problem.key);
      total.deals++;
      total.amount += amount;
    });
    flagged.push({
      row: c.rowNumber(table, index),
      name: cell(row, "name"),
      stage: cell(row, "stage"),
      owner: cell(row, "owner"),
      amount,
      problems: found.map((problem) => problem.text),
      cells: row,
    });
  });

  // Most problems first, then the largest amount, then file order.
  const worst = flagged.slice().sort((a, b) => b.problems.length - a.problems.length || b.amount - a.amount || a.row - b.row);
  const byOwner = Array.from(owners.values()).sort((a, b) => b.flagged - a.flagged || b.flaggedAmount - a.flaggedAmount || c.byText(a.owner, b.owner));
  return {
    today: todayText,
    todayFromMachine: options.today === undefined,
    staleDays,
    stageDays,
    closedList,
    columns,
    deals: table.rows.length,
    open,
    closed,
    openAmount,
    flaggedCount: flagged.length,
    flaggedAmount,
    problems: checked.map((problem) => ({ key: problem.key, label: problem.label, deals: totals.get(problem.key).deals, amount: totals.get(problem.key).amount })),
    notChecked: notChecked.map((problem) => ({ label: problem.label, missing: COLUMNS.find((column) => column.key === problem.needs).label })),
    unreadable,
    byOwner,
    flagged,
    worst,
  };
}

function columnsUsed(headers, columns) {
  const used = COLUMNS.filter((column) => columns[column.key] !== -1).map((column) => `${c.show(headers[columns[column.key]], 40)} (${column.label})`);
  return used.length > 0 ? used.join(", ") : "none";
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const hasAmount = result.columns.amount !== -1;

  if (options.out !== undefined) {
    const rows = [["Row"].concat(table.headers, ["Problems"])];
    result.flagged.forEach((deal) => rows.push([deal.row].concat(deal.cells, [deal.problems.join("; ")])));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : table.headers[result.columns[column.key]]));
    session.out(
      c.toJson({
        file,
        today: result.today,
        staleDays: result.staleDays,
        stageDays: result.stageDays,
        columns,
        deals: result.deals,
        open: result.open,
        closed: result.closed,
        openAmount: hasAmount ? result.openAmount : null,
        flagged: result.flaggedCount,
        flaggedAmount: hasAmount ? result.flaggedAmount : null,
        problems: result.problems.map((problem) => ({ problem: problem.label, deals: problem.deals, amount: hasAmount ? problem.amount : null })),
        notChecked: result.notChecked.map((problem) => problem.label),
        couldNotRead: result.unreadable,
        byOwner: result.byOwner,
        rows: result.worst.map((deal) => ({ row: deal.row, name: deal.name, stage: deal.stage, owner: deal.owner, amount: hasAmount ? deal.amount : null, problems: deal.problems })),
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Deals: ${c.count(result.deals)} (${c.count(result.open)} open, ${c.count(result.closed)} closed)`);
  out(`Today: ${result.today}${result.todayFromMachine ? " (this machine's date. Pass --today to fix it.)" : ""}`);
  out(`Columns used: ${columnsUsed(table.headers, result.columns)}`);
  if (result.columns.stage === -1) out("Closed stages: no stage column was found, so every deal is treated as open. Name one with --stage.");
  else if (result.closedList) out(`Closed stages: ${result.closedList.map((name) => c.show(name, 40)).join(", ")}`);
  else out('Closed stages: any stage with the whole word "closed", "won" or "lost" in it, such as "7 - Closed Won"');

  out("");
  out(`Open deals with a problem: ${c.count(result.flaggedCount)} of ${c.count(result.open)} (${c.percent(result.flaggedCount, result.open)})`);
  if (hasAmount) out(`Amount on those deals: ${c.count(result.flaggedAmount)} of ${c.count(result.openAmount)} open`);
  out("");
  const problemRows = [["Problem", "Deals"].concat(hasAmount ? ["Amount"] : [])];
  result.problems.forEach((problem) => problemRows.push([problem.label, c.count(problem.deals)].concat(hasAmount ? [c.count(problem.amount)] : [])));
  c.table(problemRows, [1, 2]).forEach(out);
  out("A deal with two problems is counted in both lines.");
  result.notChecked.forEach((problem) => out(`Not checked: ${problem.label}. No ${problem.missing} column was found.`));
  const unread = [
    ["closeDate", "close date", "close dates"],
    ["lastActivity", "last activity date", "last activity dates"],
    ["stageDate", "stage date", "stage dates"],
    ["amount", "amount", "amounts"],
  ]
    .filter((entry) => result.unreadable[entry[0]] > 0)
    .map((entry) => c.plural(result.unreadable[entry[0]], entry[1], entry[2]));
  if (unread.length > 0) out(`Could not read: ${unread.join(", ")} on open deals. Those cells were not checked.${result.unreadable.amount > 0 ? " An unreadable amount counts as no amount." : ""}`);

  if (result.byOwner.length > 0) {
    out("");
    const shown = result.byOwner.slice(0, 20);
    const ownerRows = [["Owner", "Open", "Flagged"].concat(hasAmount ? ["Amount flagged"] : [])];
    shown.forEach((entry) => ownerRows.push([c.show(entry.owner, 30), c.count(entry.open), c.count(entry.flagged)].concat(hasAmount ? [c.count(entry.flaggedAmount)] : [])));
    c.table(ownerRows, [1, 2, 3]).forEach(out);
    if (result.byOwner.length > shown.length) out(`...and ${c.plural(result.byOwner.length - shown.length, "more owner", "more owners")}.`);
  }

  if (limit > 0 && result.worst.length > 0) {
    out("");
    out(`Worst rows (most problems first, then largest amount)`);
    result.worst.slice(0, limit).forEach((deal) => {
      const parts = [c.show(deal.name, 40), c.show(deal.stage, 24), c.show(deal.owner, 24) || "(no owner)"].filter((part) => part !== "");
      if (hasAmount) parts.push(c.count(deal.amount));
      out(`  row ${String(deal.row).padEnd(6)} ${parts.join(" | ")}`);
      out(`             ${deal.problems.join("; ")}`);
    });
    if (result.worst.length > limit) out(`...and ${c.plural(result.worst.length - limit, "more flagged row", "more flagged rows")}. Use --limit or --out to see them all.`);
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.flaggedCount, "flagged row", "flagged rows")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, isClosed, COLUMNS };
if (require.main === module) c.main(run);
