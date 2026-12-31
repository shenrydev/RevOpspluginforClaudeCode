#!/usr/bin/env node
// Checks whether each open deal's forecast category is supported by its own
// record, in a CSV export of opportunities. It checks record keeping only.
// It does not predict which deals will close.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--today": "today",
    "--period-end": "periodEnd",
    "--stale-days": "staleDays",
    "--stages": "stages",
    "--commit-from": "commitFrom",
    "--commit-probability": "commitProbability",
    "--closed": "closed",
    "--commit": "commit",
    "--best-case": "bestCase",
    "--pipeline": "pipeline",
    "--omitted": "omitted",
    "--name": "name",
    "--stage": "stage",
    "--amount": "amount",
    "--close-date": "closeDate",
    "--last-activity": "lastActivity",
    "--next-step": "nextStep",
    "--owner": "owner",
    "--category": "category",
    "--probability": "probability",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const NOTE = "This checks record keeping only. It does not predict which deals will close.";

const HELP = `forecast.js: check that each deal's forecast category is supported by its record.

Usage:
  node forecast.js <opportunities.csv> [options]

${NOTE}

What it flags on open deals in commit and best case:
  close date in the past, close date after the period ends, no close date,
  no activity in over N days, no activity date, no next step and no amount.
  On commit deals only: an early stage.
Deals in pipeline, omitted or any other category are totalled and not checked.

Options:
  --today YYYY-MM-DD        The date to measure from. Default: this machine's date.
                            Pass it so the same file gives the same answer later.
  --period-end YYYY-MM-DD   The last day of the forecast period. Without it,
                            close dates after the period are not checked.
  --stale-days <n>          Days without activity before a deal is stale. Default 30.
  --stages <a,b,c>          Your open stages in order, earliest first. The first
                            half counts as early for a commit deal.
  --commit-from <stage>     With --stages: the earliest stage that supports commit.
  --commit-probability <n>  Without --stages, and only when the file has a
                            probability column: stages are ordered by their median
                            probability, and a stage under n is early. Default 50.
  --closed <a,b,c>          Stage names that mean a deal is closed. Default: any
                            stage with the whole word "closed", "won" or "lost" in
                            it, such as "7 - Closed Won".
  --commit <a,b,c>          Category values that mean commit. Default: commit,
                            committed, commitment.
  --best-case <a,b,c>       Values that mean best case. Default: best case,
                            bestcase, best, upside.
  --pipeline <a,b,c>        Values that mean pipeline. Default: pipeline, pipe.
  --omitted <a,b,c>         Values that mean omitted. Default: omitted, omit,
                            excluded, not included.
  --day-first               Read 3/4/2026 as 3 April, not March 4.
  --limit <n>               Worst rows to print. Default 10.
  --out <file.csv>          Save every flagged row with "Category read as" and
                            "Problems" columns.
  --force                   Allow --out to replace a file that exists.
  --json                    Print the result as JSON.
  --help                    Show this text.

Category values are compared without regard to letter case or punctuation.
Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --category --name --stage --amount --close-date --last-activity --next-step
  --owner --probability

The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "category", option: "--category", label: "forecast category", names: ["forecast category", "forecast", "forecast status", "forecast type", "category"] },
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
  { key: "probability", option: "--probability", label: "probability", names: ["probability", "probability %", "win probability", "probability percent", "stage probability"] },
];

// The four categories, in the order they are reported, with the spellings
// each one is read from unless the user gives their own.
const CATEGORIES = [
  { key: "commit", option: "--commit", label: "Commit", values: ["commit", "committed", "commitment"] },
  { key: "bestCase", option: "--best-case", label: "Best case", values: ["best case", "bestcase", "best", "upside"] },
  { key: "pipeline", option: "--pipeline", label: "Pipeline", values: ["pipeline", "pipe"] },
  { key: "omitted", option: "--omitted", label: "Omitted", values: ["omitted", "omit", "excluded", "not included"] },
];
const OTHER = { key: "other", label: "Other value" };
const NONE = { key: "none", label: "No category" };
const CHECKED = ["commit", "bestCase"];

// Text in lower case with punctuation turned into single spaces, so that
// "Best Case", "best-case" and "BEST_CASE" are one value.
function plain(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// A stage with one of these whole words anywhere in it is a closed deal:
// "Closed Won", "7 - Closed Lost", "Deal Won", "Won - verbal". The pipeline
// coverage check and the tools of the GTM MCP Server use the same rule.
const CLOSED_STAGE = /\b(closed|won|lost)\b/i;

function isClosed(stage, closedList) {
  const text = stage.trim().toLowerCase();
  if (closedList) return closedList.includes(text);
  return CLOSED_STAGE.test(text);
}

function list(value, option, example) {
  const names = String(value)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  if (names.length === 0) throw new c.UsageError(`${option} needs at least one value, such as ${option} "${example}".`);
  return names;
}

// Works out which category values mean what. Returns a Map from a plain
// value to a category key. A value may belong to one category only.
function categoryMap(options) {
  const map = new Map();
  CATEGORIES.forEach((category) => {
    const values = options[category.key] === undefined ? category.values : list(options[category.key], category.option, category.label).map(plain);
    values.forEach((value) => {
      if (value === "") throw new c.UsageError(`${category.option} has a value with no letters or digits in it.`);
      if (map.has(value) && map.get(value) !== category.key) {
        const other = CATEGORIES.find((entry) => entry.key === map.get(value));
        throw new c.UsageError(`The category value "${c.show(value, 40)}" is listed for both ${other.label.toLowerCase()} and ${category.label.toLowerCase()}. Give each value to one of them with ${other.option} and ${category.option}.`);
      }
      map.set(value, category.key);
    });
  });
  return map;
}

function dateOption(value, option) {
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${option} must be a date written as YYYY-MM-DD, such as 2026-03-09.`);
  return { text, day: c.dayNumber(date) };
}

// Decides which stages are early for a commit deal. Returns null when there
// is nothing to go on, and then the check does not run.
// rows: the open deals as { stage, probability } with probability a number or null.
function earlyStages(options, hasStage, hasProbability, rows) {
  if (options.commitFrom !== undefined && options.stages === undefined) throw new c.UsageError("--commit-from needs --stages, your stages in order.");
  if (options.stages !== undefined) {
    if (options.commitProbability !== undefined) throw new c.UsageError("Use --stages or --commit-probability, not both.");
    if (!hasStage) throw new c.UsageError("--stages needs a stage column. Name it with --stage.");
    const order = list(options.stages, "--stages", "Qualification,Discovery,Proposal,Negotiation");
    const keys = order.map((name) => name.toLowerCase());
    if (new Set(keys).size !== keys.length) throw new c.UsageError("--stages names a stage twice.");
    if (keys.length < 2) throw new c.UsageError("--stages needs at least two stages, earliest first.");
    let from = Math.floor(keys.length / 2);
    if (options.commitFrom !== undefined) {
      from = keys.indexOf(String(options.commitFrom).trim().toLowerCase());
      if (from === -1) throw new c.UsageError(`--commit-from must be one of the stages in --stages: ${order.map((name) => c.show(name, 40)).join(", ")}.`);
      if (from === 0) throw new c.UsageError("--commit-from is the first stage, so no stage would count as early. Name a later stage, or leave --stages out.");
    }
    return { source: "list", order: order.map((name) => ({ stage: name })), early: new Set(keys.slice(0, from)), known: new Set(keys), commitFrom: order[from], fromOption: options.commitFrom !== undefined };
  }
  if (!hasStage || !hasProbability) {
    if (options.commitProbability !== undefined) throw new c.UsageError("--commit-probability needs a stage column and a probability column. Name them with --stage and --probability.");
    return null;
  }
  const limit = options.commitProbability === undefined ? 50 : c.wholeNumber(options.commitProbability, "--commit-probability", 1, 100);
  const byStage = new Map();
  rows.forEach((row) => {
    if (row.stage === "" || row.probability === null) return;
    const key = row.stage.toLowerCase();
    if (!byStage.has(key)) byStage.set(key, { stage: row.stage, values: [] });
    byStage.get(key).values.push(row.probability);
  });
  if (byStage.size === 0) return null;
  const order = Array.from(byStage.values())
    .map((entry) => ({ stage: entry.stage, probability: c.median(entry.values.sort((a, b) => a - b)) }))
    .sort((a, b) => a.probability - b.probability || c.byText(a.stage, b.stage));
  return {
    source: "probability",
    order,
    early: new Set(order.filter((entry) => entry.probability < limit).map((entry) => entry.stage.toLowerCase())),
    known: new Set(order.map((entry) => entry.stage.toLowerCase())),
    limit,
  };
}

function analyse(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.category === -1) throw new c.UsageError(`Could not tell which column holds the forecast category. ${c.columnList(headers)} Name it with --category.`);

  const today = dateOption(options.today === undefined ? c.localToday() : options.today, "--today");
  const periodEnd = options.periodEnd === undefined ? null : dateOption(options.periodEnd, "--period-end");
  if (periodEnd && periodEnd.day < today.day) throw new c.UsageError("--period-end is before --today. Give the last day of the period you are forecasting.");
  if (periodEnd && columns.closeDate === -1) throw new c.UsageError("--period-end needs a close date column. Name it with --close-date.");
  const staleDays = options.staleDays === undefined ? 30 : c.wholeNumber(options.staleDays, "--stale-days", 1, 100000);
  let closedList = null;
  if (options.closed !== undefined) {
    closedList = list(options.closed, "--closed", "Closed Won,Closed Lost").map((name) => name.toLowerCase());
    if (columns.stage === -1) throw new c.UsageError("--closed needs a stage column. Name it with --stage.");
  }
  const categories = categoryMap(options);

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const unreadable = { closeDate: 0, lastActivity: 0, amount: 0, probability: 0 };
  const dateOf = (row, key) => {
    const text = cell(row, key);
    if (text === "") return null;
    const date = c.parseDate(text, options.dayFirst);
    if (!date) unreadable[key]++;
    return date;
  };

  // First pass: the open deals, with what was read from each.
  let closed = 0;
  const deals = [];
  table.rows.forEach((row, index) => {
    if (columns.stage !== -1 && isClosed(cell(row, "stage"), closedList)) {
      closed++;
      return;
    }
    let amount = 0;
    const amountText = cell(row, "amount");
    if (amountText !== "") {
      const parsed = c.parseNumber(amountText);
      if (parsed === null) unreadable.amount++;
      else amount = parsed;
    }
    let probability = null;
    const probabilityText = cell(row, "probability");
    if (probabilityText !== "") {
      probability = c.parseNumber(probabilityText);
      if (probability === null || probability < 0 || probability > 100) {
        unreadable.probability++;
        probability = null;
      }
    }
    const written = cell(row, "category");
    const category = written === "" ? NONE.key : categories.get(plain(written)) || OTHER.key;
    deals.push({ row: c.rowNumber(table, index), cells: row, amount, probability, written, category, stage: cell(row, "stage") });
  });

  // A column written as 0.6 and not 60 is a share of 1. Read it as a percentage.
  const read = deals.filter((deal) => deal.probability !== null);
  const fractions = read.length > 0 && read.every((deal) => deal.probability <= 1) && read.some((deal) => deal.probability > 0 && deal.probability < 1);
  if (fractions) read.forEach((deal) => (deal.probability = deal.probability * 100));
  const stages = earlyStages(options, columns.stage !== -1, columns.probability !== -1, deals);

  const problems = [
    { key: "pastClose", label: "Close date in the past", ready: columns.closeDate !== -1, missing: "No close date column was found." },
    { key: "afterPeriod", label: "Close date after the period ends", ready: columns.closeDate !== -1 && periodEnd !== null, missing: columns.closeDate === -1 ? "No close date column was found." : "Pass --period-end with the last day of the period." },
    { key: "noClose", label: "No close date", ready: columns.closeDate !== -1, missing: "No close date column was found." },
    {
      key: "earlyStage",
      label: "Commit in an early stage",
      ready: stages !== null,
      missing: columns.stage === -1 ? "No stage column was found." : "Pass --stages with your stages in order. Without it the order is only worked out when the file has a probability column.",
    },
    { key: "stale", label: `No activity in over ${staleDays} days`, ready: columns.lastActivity !== -1, missing: "No last activity column was found." },
    { key: "noActivity", label: "No activity date", ready: columns.lastActivity !== -1, missing: "No last activity column was found." },
    { key: "noNextStep", label: "No next step", ready: columns.nextStep !== -1, missing: "No next step column was found." },
    { key: "noAmount", label: "No amount", ready: columns.amount !== -1, missing: "No amount column was found." },
  ];
  const checked = problems.filter((problem) => problem.ready);
  const blank = () => ({ deals: 0, amount: 0, flagged: 0, flaggedAmount: 0 });
  const totals = new Map(CATEGORIES.concat([OTHER, NONE]).map((category) => [category.key, blank()]));
  const problemTotals = new Map(checked.map((problem) => [problem.key, { commit: blank(), bestCase: blank() }]));
  const owners = new Map();
  const otherValues = new Map();
  const flagged = [];
  let stageNotKnown = 0;

  deals.forEach((deal) => {
    const row = deal.cells;
    const total = totals.get(deal.category);
    total.deals++;
    total.amount += deal.amount;
    if (deal.category === OTHER.key) otherValues.set(deal.written, (otherValues.get(deal.written) || 0) + 1);
    const isChecked = CHECKED.includes(deal.category);

    const found = [];
    if (isChecked) {
      if (columns.closeDate !== -1) {
        const close = dateOf(row, "closeDate");
        if (cell(row, "closeDate") === "") found.push({ key: "noClose", text: "No close date" });
        else if (close && c.dayNumber(close) < today.day) found.push({ key: "pastClose", text: `Close date ${c.isoDay(close.ms)} is in the past` });
        else if (close && periodEnd && c.dayNumber(close) > periodEnd.day) found.push({ key: "afterPeriod", text: `Close date ${c.isoDay(close.ms)} is after the period ends on ${periodEnd.text}` });
      }
      if (stages && deal.category === "commit") {
        const stage = deal.stage.toLowerCase();
        if (stages.early.has(stage)) found.push({ key: "earlyStage", text: `Commit in an early stage (${deal.stage})` });
        else if (!stages.known.has(stage)) stageNotKnown++;
      }
      if (columns.lastActivity !== -1) {
        const last = dateOf(row, "lastActivity");
        if (cell(row, "lastActivity") === "") found.push({ key: "noActivity", text: "No activity date" });
        else if (last && today.day - c.dayNumber(last) > staleDays) found.push({ key: "stale", text: `No activity in ${c.count(today.day - c.dayNumber(last))} days` });
      }
      if (columns.nextStep !== -1 && cell(row, "nextStep") === "") found.push({ key: "noNextStep", text: "No next step" });
      if (columns.amount !== -1 && deal.amount === 0) found.push({ key: "noAmount", text: "No amount" });
    }

    const ownerName = columns.owner === -1 ? null : cell(row, "owner") || "(no owner)";
    if (ownerName !== null && isChecked) {
      if (!owners.has(ownerName)) owners.set(ownerName, { owner: ownerName, commit: blank(), bestCase: blank() });
      const entry = owners.get(ownerName)[deal.category];
      entry.deals++;
      entry.amount += deal.amount;
      if (found.length > 0) {
        entry.flagged++;
        entry.flaggedAmount += deal.amount;
      }
    }
    if (found.length === 0) return;
    total.flagged++;
    total.flaggedAmount += deal.amount;
    found.forEach((problem) => {
      const entry = problemTotals.get(problem.key)[deal.category];
      entry.deals++;
      entry.amount += deal.amount;
    });
    const label = CATEGORIES.find((category) => category.key === deal.category).label;
    flagged.push({ row: deal.row, name: cell(row, "name"), stage: deal.stage, owner: cell(row, "owner"), category: label, amount: deal.amount, problems: found.map((problem) => problem.text), cells: row });
  });

  // Commit before best case, then most problems, then the largest amount, then file order.
  const worst = flagged.slice().sort((a, b) => (a.category === b.category ? 0 : a.category === "Commit" ? -1 : 1) || b.problems.length - a.problems.length || b.amount - a.amount || a.row - b.row);
  const byOwner = Array.from(owners.values()).sort(
    (a, b) => b.commit.flaggedAmount + b.bestCase.flaggedAmount - (a.commit.flaggedAmount + a.bestCase.flaggedAmount) || b.commit.flagged + b.bestCase.flagged - (a.commit.flagged + a.bestCase.flagged) || c.byText(a.owner, b.owner),
  );
  return {
    today: today.text,
    todayFromMachine: options.today === undefined,
    periodEnd: periodEnd ? periodEnd.text : null,
    staleDays,
    closedList,
    columns,
    stages,
    fractions,
    deals: table.rows.length,
    open: deals.length,
    closed,
    categories: CATEGORIES.concat([OTHER, NONE])
      .map((category) => Object.assign({ key: category.key, category: category.label, checked: CHECKED.includes(category.key) }, totals.get(category.key)))
      .filter((entry) => entry.deals > 0 || CHECKED.includes(entry.key)),
    categoryValues: CATEGORIES.map((category) => ({ category: category.label, values: Array.from(categories).filter((entry) => entry[1] === category.key).map((entry) => entry[0]) })),
    otherValues: Array.from(otherValues, ([value, count]) => ({ value, deals: count })).sort((a, b) => b.deals - a.deals || c.byText(a.value, b.value)),
    problems: checked.map((problem) => ({ key: problem.key, label: problem.label, commit: problemTotals.get(problem.key).commit, bestCase: problemTotals.get(problem.key).bestCase })),
    notChecked: problems.filter((problem) => !problem.ready).map((problem) => ({ label: problem.label, missing: problem.missing })),
    stageNotKnown,
    unreadable,
    byOwner,
    flaggedCount: flagged.length,
    flagged,
    worst,
  };
}

function columnsUsed(headers, columns) {
  return COLUMNS.filter((column) => columns[column.key] !== -1)
    .map((column) => `${c.show(headers[columns[column.key]], 40)} (${column.label})`)
    .join(", ");
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const hasAmount = result.columns.amount !== -1;
  const stages = result.stages;

  if (options.out !== undefined) {
    const rows = [["Row"].concat(table.headers, ["Category read as", "Problems"])];
    result.flagged.forEach((deal) => rows.push([deal.row].concat(deal.cells, [deal.category, deal.problems.join("; ")])));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : table.headers[result.columns[column.key]]));
    const sums = (entry) => ({ deals: entry.deals, amount: hasAmount ? entry.amount : null, flagged: entry.flagged, flaggedAmount: hasAmount ? entry.flaggedAmount : null });
    session.out(
      c.toJson({
        file,
        note: NOTE,
        today: result.today,
        periodEnd: result.periodEnd,
        staleDays: result.staleDays,
        columns,
        categoryValues: result.categoryValues,
        earlyStages: stages
          ? { from: stages.source === "list" ? "the --stages list" : "the probability column", order: stages.order, early: stages.order.filter((entry) => stages.early.has(entry.stage.toLowerCase())).map((entry) => entry.stage) }
          : null,
        deals: result.deals,
        open: result.open,
        closed: result.closed,
        categories: result.categories.map((entry) => Object.assign({ category: entry.category, checked: entry.checked }, sums(entry), entry.checked ? {} : { flagged: null, flaggedAmount: null })),
        otherValues: result.otherValues,
        flagged: result.flaggedCount,
        problems: result.problems.map((problem) => ({
          problem: problem.label,
          commit: { deals: problem.commit.deals, amount: hasAmount ? problem.commit.amount : null },
          bestCase: { deals: problem.bestCase.deals, amount: hasAmount ? problem.bestCase.amount : null },
        })),
        notChecked: result.notChecked.map((problem) => problem.label),
        couldNotRead: result.unreadable,
        byOwner: result.byOwner.map((entry) => ({ owner: entry.owner, commit: sums(entry.commit), bestCase: sums(entry.bestCase) })),
        rows: result.worst.map((deal) => ({ row: deal.row, name: deal.name, stage: deal.stage, owner: deal.owner, category: deal.category, amount: hasAmount ? deal.amount : null, problems: deal.problems })),
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Deals: ${c.count(result.deals)} (${c.count(result.open)} open, ${c.count(result.closed)} closed)`);
  out(`Today: ${result.today}${result.todayFromMachine ? " (this machine's date. Pass --today to fix it.)" : ""}`);
  out(`Period ends: ${result.periodEnd === null ? "not given. Pass --period-end to check for close dates after it." : result.periodEnd}`);
  out(`Columns used: ${columnsUsed(table.headers, result.columns)}`);
  if (result.columns.stage === -1) out("Closed stages: no stage column was found, so every deal is treated as open. Name one with --stage.");
  else if (result.closedList) out(`Closed stages: ${result.closedList.map((name) => c.show(name, 40)).join(", ")}`);
  else out('Closed stages: any stage with the whole word "closed", "won" or "lost" in it, such as "7 - Closed Won"');
  out(`Categories read as: ${result.categoryValues.map((entry) => `${entry.category.toLowerCase()} = ${entry.values.map((value) => c.show(value, 30)).join(", ")}`).join("; ")}`);
  if (stages) {
    const early = stages.order.filter((entry) => stages.early.has(entry.stage.toLowerCase())).map((entry) => c.show(entry.stage, 30));
    if (stages.source === "list") {
      out(`Stage order: ${stages.order.map((entry) => c.show(entry.stage, 30)).join(", ")} (from --stages)`);
      out(`Early for a commit deal: ${early.join(", ")}. ${stages.fromOption ? "Set with --commit-from." : "That is the first half of the list. Change it with --commit-from."}`);
    } else {
      out(`Stage order: ${stages.order.map((entry) => `${c.show(entry.stage, 30)} (${c.count(entry.probability)})`).join(", ")}. Worked out from the median of the probability column for each stage${result.fractions ? ", read as a share of 1" : ""}.`);
      out(`Early for a commit deal: ${early.length > 0 ? early.join(", ") : "none"}. Those are the stages under ${stages.limit}. That limit is a setting, not a standard. Change it with --commit-probability, or give your own order with --stages.`);
    }
  }
  out(NOTE);

  out("");
  const share = (part, whole) => (hasAmount ? `${c.count(part.flaggedAmount)} of ${c.count(whole.amount)} (${c.percent(part.flaggedAmount, whole.amount)})` : "");
  result.categories
    .filter((entry) => entry.checked)
    .forEach((entry) => {
      out(`${entry.category} deals with a problem: ${c.count(entry.flagged)} of ${c.count(entry.deals)} (${c.percent(entry.flagged, entry.deals)})`);
      if (hasAmount) out(`${entry.category} amount on those deals: ${share(entry, entry)}`);
    });

  out("");
  const categoryRows = [["Category", "Deals"].concat(hasAmount ? ["Amount"] : [], ["Flagged"], hasAmount ? ["Amount flagged"] : [])];
  result.categories.forEach((entry) =>
    categoryRows.push([entry.category, c.count(entry.deals)].concat(hasAmount ? [c.count(entry.amount)] : [], [entry.checked ? c.count(entry.flagged) : "not checked"], hasAmount ? [entry.checked ? c.count(entry.flaggedAmount) : ""] : [])),
  );
  c.table(categoryRows, [1, 2, 3, 4]).forEach(out);
  if (result.otherValues.length > 0) {
    const shown = result.otherValues.slice(0, 10).map((entry) => `"${c.show(entry.value, 30)}" (${c.count(entry.deals)})`);
    out(`Other values in the category column: ${shown.join(", ")}${result.otherValues.length > 10 ? ", and more" : ""}. If one of them means commit or best case, say so with --commit or --best-case.`);
  }

  out("");
  const problemRows = [["Problem", "Commit"].concat(hasAmount ? ["Amount"] : [], ["Best case"], hasAmount ? ["Amount"] : [])];
  result.problems.forEach((problem) => {
    const onlyCommit = problem.key === "earlyStage";
    problemRows.push([problem.label, c.count(problem.commit.deals)].concat(hasAmount ? [c.count(problem.commit.amount)] : [], [onlyCommit ? "" : c.count(problem.bestCase.deals)], hasAmount ? [onlyCommit ? "" : c.count(problem.bestCase.amount)] : []));
  });
  if (result.problems.length > 0) {
    c.table(problemRows, [1, 2, 3, 4]).forEach(out);
    out("A deal with two problems is counted in both lines.");
  }
  result.notChecked.forEach((problem) => out(`Not checked: ${problem.label}. ${problem.missing}`));
  if (result.stageNotKnown > 0) {
    out(`Not checked for an early stage: ${c.plural(result.stageNotKnown, "commit deal", "commit deals")} in a stage that is ${stages.source === "list" ? "not in the --stages list" : "never given a probability"}.`);
  }
  const unread = [
    ["closeDate", "close date", "close dates"],
    ["lastActivity", "last activity date", "last activity dates"],
    ["amount", "amount", "amounts"],
    ["probability", "probability", "probabilities"],
  ]
    .filter((entry) => result.unreadable[entry[0]] > 0)
    .map((entry) => c.plural(result.unreadable[entry[0]], entry[1], entry[2]));
  if (unread.length > 0) out(`Could not read: ${unread.join(", ")} on open deals. Those cells were not checked.${result.unreadable.amount > 0 ? " An unreadable amount counts as no amount." : ""}`);

  if (result.byOwner.length > 0) {
    out("");
    const shown = result.byOwner.slice(0, 20);
    const pair = (deals, amount) => (hasAmount ? `${c.count(amount)} (${c.count(deals)})` : c.count(deals));
    const ownerRows = [["Owner", "Commit", "Commit flagged", "Best case", "Best case flagged"]];
    shown.forEach((entry) =>
      ownerRows.push([c.show(entry.owner, 30), pair(entry.commit.deals, entry.commit.amount), pair(entry.commit.flagged, entry.commit.flaggedAmount), pair(entry.bestCase.deals, entry.bestCase.amount), pair(entry.bestCase.flagged, entry.bestCase.flaggedAmount)]),
    );
    c.table(ownerRows, [1, 2, 3, 4]).forEach(out);
    if (result.byOwner.length > shown.length) out(`...and ${c.plural(result.byOwner.length - shown.length, "more owner", "more owners")}.`);
    out(hasAmount ? "Each cell is the amount, then the number of deals in brackets." : "Each cell is a number of deals.");
  }

  if (limit > 0 && result.worst.length > 0) {
    out("");
    out("Worst rows (commit first, then most problems, then largest amount)");
    result.worst.slice(0, limit).forEach((deal) => {
      const parts = [deal.category, c.show(deal.name, 40), c.show(deal.stage, 24), c.show(deal.owner, 24) || "(no owner)"].filter((part) => part !== "");
      if (hasAmount) parts.push(c.count(deal.amount));
      out(`  row ${String(deal.row).padEnd(6)} ${parts.join(" | ")}`);
      out(`             ${deal.problems.map((problem) => c.show(problem, 200)).join("; ")}`);
    });
    if (result.worst.length > limit) out(`...and ${c.plural(result.worst.length - limit, "more flagged row", "more flagged rows")}. Use --limit or --out to see them all.`);
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.flaggedCount, "flagged row", "flagged rows")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, isClosed, plain, categoryMap, earlyStages, COLUMNS, CATEGORIES, NOTE };
if (require.main === module) c.main(run);
