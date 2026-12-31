// Finds open deals that need attention in a table of opportunities.
// Pure logic: it takes parsed rows and options and returns a result.
"use strict";

const c = require("./common.js");

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "name", argument: "name_column", label: "name", names: ["opportunity name", "deal name", "opportunity", "deal", "name"] },
  { key: "stage", argument: "stage_column", label: "stage", names: ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage"] },
  { key: "amount", argument: "amount_column", label: "amount", names: ["amount", "deal amount", "opportunity amount", "deal value", "value", "acv", "arr"] },
  { key: "closeDate", argument: "close_date_column", label: "close date", names: ["close date", "expected close date", "closing date", "expected close"] },
  {
    key: "lastActivity",
    argument: "last_activity_column",
    label: "last activity",
    names: ["last activity", "last activity date", "last activity at", "last touch", "last touch date", "last contacted", "last contact date"],
  },
  { key: "nextStep", argument: "next_step_column", label: "next step", names: ["next step", "next steps", "next action"] },
  { key: "owner", argument: "owner_column", label: "owner", names: ["owner", "deal owner", "opportunity owner", "owner name", "sales rep", "rep", "assigned to"] },
  {
    key: "stageDate",
    argument: "stage_date_column",
    label: "stage date",
    names: ["stage date", "stage changed", "stage change date", "last stage change", "last stage change date", "stage entered", "stage entered date", "date entered stage", "entered stage"],
  },
];

// A stage with one of these whole words anywhere in it is a closed deal:
// "Closed Won", "7 - Closed Lost", "Deal Won", "Won - verbal". pipeline_coverage
// and the scripts in GTM Agent Skills use the same rule.
const CLOSED_STAGE = /\b(closed|won|lost)\b/i;

function isClosed(stage, closedList) {
  const text = stage.trim().toLowerCase();
  if (closedList) return closedList.includes(text);
  return CLOSED_STAGE.test(text);
}

// table: { headers, rows }.
// options: { today, staleDays, stageDays, closedStages: [text], dayFirst,
//            columns: { name, stage, amount, closeDate, lastActivity, nextStep, owner, stageDate } }
function analyse(table, options) {
  const headers = table.headers;
  const wanted = options.columns || {};
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, wanted[column.key], column.names, column.argument)));

  const todayText = options.today === undefined ? c.localToday() : String(options.today).trim();
  const today = /^\d{4}-\d{2}-\d{2}$/.test(todayText) ? c.parseDate(todayText) : null;
  if (!today) throw new c.UsageError("today must be a date written as YYYY-MM-DD, such as 2026-03-09.");
  const todayDay = c.dayNumber(today);
  const staleDays = options.staleDays === undefined ? 30 : options.staleDays;
  const stageDays = options.stageDays === undefined ? 60 : options.stageDays;
  let closedList = null;
  if (options.closedStages !== undefined) {
    closedList = options.closedStages.map((name) => String(name).trim().toLowerCase()).filter((name) => name !== "");
    if (closedList.length === 0) throw new c.UsageError("closed_stages needs at least one stage name.");
    if (columns.stage === -1) throw new c.UsageError("closed_stages needs a stage column. Name it with stage_column.");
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
  if (checked.length === 0) throw new c.UsageError(`None of the columns this check needs were found. ${c.columnList(headers)} Name them with the column arguments.`);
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
    worst,
  };
}

const OWNER_CAP = 20;

// Turns a result into { lines, data }: the text summary and the same numbers
// as an object. shown: the file name, already cleaned. limit: worst rows to list.
function report(shown, table, result, limit) {
  const headers = table.headers;
  const hasAmount = result.columns.amount !== -1;
  const lines = [];
  const out = (line) => lines.push(line);
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);

  out(`File: ${shown}`);
  out(`Deals: ${c.count(result.deals)} (${c.count(result.open)} open, ${c.count(result.closed)} closed)`);
  out(`Today: ${result.today}${result.todayFromMachine ? " (this machine's date, because no today was given)" : ""}`);
  out(`Columns used: ${used.length > 0 ? used.join(", ") : "none"}`);
  if (result.columns.stage === -1) out("Closed stages: no stage column was found, so every deal is treated as open.");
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

  const owners = result.byOwner.slice(0, OWNER_CAP);
  if (owners.length > 0) {
    out("");
    const ownerRows = [["Owner", "Open", "Flagged"].concat(hasAmount ? ["Amount flagged"] : [])];
    owners.forEach((entry) => ownerRows.push([c.show(entry.owner, 30), c.count(entry.open), c.count(entry.flagged)].concat(hasAmount ? [c.count(entry.flaggedAmount)] : [])));
    c.table(ownerRows, [1, 2, 3]).forEach(out);
    if (result.byOwner.length > owners.length) out(`Capped: ${c.plural(result.byOwner.length - owners.length, "more owner is", "more owners are")} not shown.`);
  }

  const rows = result.worst.slice(0, limit);
  if (rows.length > 0) {
    out("");
    out("Worst rows (most problems first, then largest amount)");
    rows.forEach((deal) => {
      const parts = [c.show(deal.name, 40), c.show(deal.stage, 24), c.show(deal.owner, 24) || "(no owner)"].filter((part) => part !== "");
      if (hasAmount) parts.push(c.count(deal.amount));
      out(`  row ${String(deal.row).padEnd(6)} ${parts.join(" | ")}`);
      out(`             ${deal.problems.join("; ")}`);
    });
  }
  if (result.worst.length > rows.length) out(`Capped: ${c.plural(result.worst.length - rows.length, "more flagged row is", "more flagged rows are")} not shown.`);

  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
  const data = {
    file: shown,
    today: result.today,
    staleDays: result.staleDays,
    stageDays: result.stageDays,
    columns,
    deals: result.deals,
    open: result.open,
    closed: result.closed,
    openAmount: hasAmount ? c.round2(result.openAmount) : null,
    flagged: result.flaggedCount,
    flaggedAmount: hasAmount ? c.round2(result.flaggedAmount) : null,
    problems: result.problems.map((problem) => ({ problem: problem.label, deals: problem.deals, amount: hasAmount ? c.round2(problem.amount) : null })),
    notChecked: result.notChecked.map((problem) => problem.label),
    couldNotRead: result.unreadable,
    byOwner: owners.map((entry) => ({ owner: entry.owner, open: entry.open, flagged: entry.flagged, openAmount: c.round2(entry.openAmount), flaggedAmount: c.round2(entry.flaggedAmount) })),
    ownersNotShown: result.byOwner.length - owners.length,
    rows: rows.map((deal) => ({ row: deal.row, name: deal.name, stage: deal.stage, owner: deal.owner, amount: hasAmount ? deal.amount : null, problems: deal.problems })),
    rowsNotShown: result.worst.length - rows.length,
  };
  return { lines, data };
}

module.exports = { analyse, report, isClosed, COLUMNS };
