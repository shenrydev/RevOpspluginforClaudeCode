// Checks whether each open deal's forecast category is supported by its own
// record, in a table of opportunities. It checks record keeping only and
// does not predict which deals will close.
// Pure logic: it takes parsed rows and options and returns a result.
"use strict";

const c = require("./common.js");

const NOTE = "This checks record keeping only. It does not predict which deals will close.";

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "category", argument: "category_column", label: "forecast category", names: ["forecast category", "forecast", "forecast status", "forecast type", "category"] },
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
  { key: "probability", argument: "probability_column", label: "probability", names: ["probability", "probability %", "win probability", "probability percent", "stage probability"] },
];

// The two categories that are checked, with the spellings each one is read
// from unless the caller gives their own.
const CHECKED = [
  { key: "commit", argument: "commit_values", label: "Commit", values: ["commit", "committed", "commitment"] },
  { key: "bestCase", argument: "best_case_values", label: "Best case", values: ["best case", "bestcase", "best", "upside"] },
];

// Text in lower case with punctuation turned into single spaces, so that
// "Best Case", "best-case" and "BEST_CASE" are one value.
function plain(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// A stage with one of these whole words anywhere in it is a closed deal:
// "Closed Won", "7 - Closed Lost", "Deal Won", "Won - verbal". pipeline_coverage
// and the scripts in GTM Agent Skills use the same rule.
const CLOSED_STAGE = /\b(closed|won|lost)\b/i;

function isClosed(stage, closedList) {
  const text = stage.trim().toLowerCase();
  if (closedList) return closedList.includes(text);
  return CLOSED_STAGE.test(text);
}

// A list argument with its blank items dropped. It must keep at least one.
function list(values, argument) {
  const names = values.map((value) => String(value).trim()).filter((value) => value !== "");
  if (names.length === 0) throw new c.UsageError(`${argument} needs at least one value.`);
  return names;
}

// Works out which category values mean commit and which mean best case.
// Returns a Map from a plain value to a category key.
function categoryMap(options) {
  const map = new Map();
  CHECKED.forEach((category) => {
    const given = options[category.key + "Values"];
    const values = given === undefined ? category.values : list(given, category.argument).map(plain);
    values.forEach((value) => {
      if (value === "") throw new c.UsageError(`${category.argument} has a value with no letters or digits in it.`);
      if (map.has(value) && map.get(value) !== category.key) throw new c.UsageError(`The category value "${c.show(value, 40)}" is listed for both commit and best case. Give each value to one of them with commit_values and best_case_values.`);
      map.set(value, category.key);
    });
  });
  return map;
}

function dateOption(value, argument) {
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${argument} must be a real date written as YYYY-MM-DD, such as 2026-03-09.`);
  return { text, day: c.dayNumber(date) };
}

// Decides which stages are early for a commit deal. Returns null when there
// is nothing to go on, and then the check does not run.
// rows: the open deals as { stage, probability }, probability a number or null.
function earlyStages(options, hasStage, hasProbability, rows) {
  if (options.commitFrom !== undefined && options.stages === undefined) throw new c.UsageError("commit_from needs stages, your stages in order.");
  if (options.stages !== undefined) {
    if (options.commitProbability !== undefined) throw new c.UsageError("Use stages or commit_probability, not both.");
    if (!hasStage) throw new c.UsageError("stages needs a stage column. Name it with stage_column.");
    const order = list(options.stages, "stages");
    const keys = order.map((name) => name.toLowerCase());
    if (new Set(keys).size !== keys.length) throw new c.UsageError("stages names a stage twice.");
    if (keys.length < 2) throw new c.UsageError("stages needs at least two stages, earliest first.");
    let from = Math.floor(keys.length / 2);
    if (options.commitFrom !== undefined) {
      from = keys.indexOf(String(options.commitFrom).trim().toLowerCase());
      if (from === -1) throw new c.UsageError(`commit_from must be one of the stages in stages: ${order.map((name) => c.show(name, 40)).join(", ")}.`);
      if (from === 0) throw new c.UsageError("commit_from is the first stage, so no stage would count as early. Name a later stage, or leave stages out.");
    }
    return { source: "list", early: order.slice(0, from), earlyKeys: new Set(keys.slice(0, from)), known: new Set(keys), commitFrom: order[from] };
  }
  if (!hasStage || !hasProbability) {
    if (options.commitProbability !== undefined) throw new c.UsageError("commit_probability needs a stage column and a probability column. Name them with stage_column and probability_column.");
    return null;
  }
  const limit = options.commitProbability === undefined ? 50 : options.commitProbability;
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
  const early = order.filter((entry) => entry.probability < limit).map((entry) => entry.stage);
  return { source: "probability", early, earlyKeys: new Set(early.map((stage) => stage.toLowerCase())), known: new Set(order.map((entry) => entry.stage.toLowerCase())), limit };
}

// table: { headers, rows }.
// options: { today, periodEnd, staleDays, stages: [text], commitFrom,
//            commitProbability, closedStages: [text], commitValues: [text],
//            bestCaseValues: [text], dayFirst, columns: { one per COLUMNS key } }
// today is required. There is no default, so the same file and arguments
// always give the same answer.
function analyse(table, options) {
  const headers = table.headers;
  const wanted = options.columns || {};
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, wanted[column.key], column.names, column.argument)));
  if (columns.category === -1) throw new c.UsageError(`Could not tell which column holds the forecast category. ${c.columnList(headers)} Name it with category_column.`);

  if (options.today === undefined) throw new c.UsageError("The today argument is required. Give the date to measure from as YYYY-MM-DD.");
  const today = dateOption(options.today, "today");
  const periodEnd = options.periodEnd === undefined ? null : dateOption(options.periodEnd, "period_end");
  if (periodEnd && periodEnd.day < today.day) throw new c.UsageError("period_end is before today. Give the last day of the period you are forecasting.");
  if (periodEnd && columns.closeDate === -1) throw new c.UsageError("period_end needs a close date column. Name it with close_date_column.");
  const staleDays = options.staleDays === undefined ? 30 : options.staleDays;
  let closedList = null;
  if (options.closedStages !== undefined) {
    closedList = list(options.closedStages, "closed_stages").map((name) => name.toLowerCase());
    if (columns.stage === -1) throw new c.UsageError("closed_stages needs a stage column. Name it with stage_column.");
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
    const category = written === "" ? "none" : categories.get(plain(written)) || "other";
    deals.push({ row: c.rowNumber(table, index), cells: row, amount, probability, written, category, stage: cell(row, "stage") });
  });

  // A column written as 0.6 and not 60 is a share of 1. Read it as a percentage.
  const read = deals.filter((deal) => deal.probability !== null);
  if (read.length > 0 && read.every((deal) => deal.probability <= 1) && read.some((deal) => deal.probability > 0 && deal.probability < 1)) {
    read.forEach((deal) => (deal.probability = deal.probability * 100));
  }
  const stages = earlyStages(options, columns.stage !== -1, columns.probability !== -1, deals);

  const noClose = "No close date column was found.";
  const problems = [
    { key: "pastClose", label: "Close date in the past", ready: columns.closeDate !== -1, missing: noClose },
    { key: "afterPeriod", label: "Close date after the period ends", ready: columns.closeDate !== -1 && periodEnd !== null, missing: columns.closeDate === -1 ? noClose : "Give period_end, the last day of the period." },
    { key: "noClose", label: "No close date", ready: columns.closeDate !== -1, missing: noClose },
    {
      key: "earlyStage",
      label: "Commit in an early stage",
      ready: stages !== null,
      missing: columns.stage === -1 ? "No stage column was found." : "Give stages, your stages in order. Without it the order is only worked out when the file has a probability column.",
    },
    { key: "stale", label: `No activity in over ${staleDays} days`, ready: columns.lastActivity !== -1, missing: "No last activity column was found." },
    { key: "noActivity", label: "No activity date", ready: columns.lastActivity !== -1, missing: "No last activity column was found." },
    { key: "noNextStep", label: "No next step", ready: columns.nextStep !== -1, missing: "No next step column was found." },
    { key: "noAmount", label: "No amount", ready: columns.amount !== -1, missing: "No amount column was found." },
  ];
  const checked = problems.filter((problem) => problem.ready);
  const blank = () => ({ deals: 0, amount: 0, flagged: 0, flaggedAmount: 0 });
  const totals = new Map(["commit", "bestCase", "other", "none"].map((key) => [key, blank()]));
  const problemTotals = new Map(checked.map((problem) => [problem.key, { commit: 0, bestCase: 0 }]));
  const owners = new Map();
  const otherValues = new Map();
  const flagged = [];
  let stageNotKnown = 0;

  deals.forEach((deal) => {
    const row = deal.cells;
    const total = totals.get(deal.category);
    total.deals++;
    total.amount += deal.amount;
    if (deal.category === "other") {
      const key = plain(deal.written) || deal.written.toLowerCase();
      if (!otherValues.has(key)) otherValues.set(key, { value: deal.written, deals: 0 });
      otherValues.get(key).deals++;
    }
    if (deal.category !== "commit" && deal.category !== "bestCase") return;

    const found = [];
    if (columns.closeDate !== -1) {
      const close = dateOf(row, "closeDate");
      if (cell(row, "closeDate") === "") found.push({ key: "noClose", text: "No close date" });
      else if (close && c.dayNumber(close) < today.day) found.push({ key: "pastClose", text: `Close date ${c.isoDay(close.ms)} is in the past` });
      else if (close && periodEnd && c.dayNumber(close) > periodEnd.day) found.push({ key: "afterPeriod", text: `Close date ${c.isoDay(close.ms)} is after the period ends on ${periodEnd.text}` });
    }
    if (stages && deal.category === "commit") {
      const stage = deal.stage.toLowerCase();
      if (stages.earlyKeys.has(stage)) found.push({ key: "earlyStage", text: `Commit in an early stage (${c.show(deal.stage, 40)})` });
      else if (!stages.known.has(stage)) stageNotKnown++;
    }
    if (columns.lastActivity !== -1) {
      const last = dateOf(row, "lastActivity");
      if (cell(row, "lastActivity") === "") found.push({ key: "noActivity", text: "No activity date" });
      else if (last && today.day - c.dayNumber(last) > staleDays) found.push({ key: "stale", text: `No activity in ${c.count(today.day - c.dayNumber(last))} days` });
    }
    if (columns.nextStep !== -1 && cell(row, "nextStep") === "") found.push({ key: "noNextStep", text: "No next step" });
    if (columns.amount !== -1 && deal.amount === 0) found.push({ key: "noAmount", text: "No amount" });

    const ownerName = columns.owner === -1 ? null : cell(row, "owner") || "(no owner)";
    if (ownerName !== null) {
      if (!owners.has(ownerName)) owners.set(ownerName, { owner: ownerName, deals: 0, flagged: 0, amount: 0, flaggedAmount: 0 });
      const entry = owners.get(ownerName);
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
    found.forEach((problem) => problemTotals.get(problem.key)[deal.category]++);
    flagged.push({
      row: deal.row,
      name: cell(row, "name"),
      category: deal.category,
      stage: deal.stage,
      owner: cell(row, "owner"),
      amount: deal.amount,
      problems: found.map((problem) => problem.text),
    });
  });

  // Commit before best case, then most problems, then the largest amount, then file order.
  const worst = flagged.slice().sort((a, b) => (a.category === b.category ? 0 : a.category === "commit" ? -1 : 1) || b.problems.length - a.problems.length || b.amount - a.amount || a.row - b.row);
  return {
    today: today.text,
    periodEnd: periodEnd ? periodEnd.text : null,
    staleDays,
    closedList,
    columns,
    stages,
    stageNotKnown,
    deals: table.rows.length,
    open: deals.length,
    closed,
    totals,
    problems: checked.map((problem) => ({ key: problem.key, label: problem.label, commit: problemTotals.get(problem.key).commit, bestCase: problemTotals.get(problem.key).bestCase })),
    notChecked: problems.filter((problem) => !problem.ready).map((problem) => ({ label: problem.label, missing: problem.missing })),
    unreadable,
    otherValues: Array.from(otherValues.values()).sort((a, b) => b.deals - a.deals || c.byText(a.value, b.value)),
    byOwner: Array.from(owners.values()).sort((a, b) => b.flagged - a.flagged || b.flaggedAmount - a.flaggedAmount || c.byText(a.owner, b.owner)),
    worst,
  };
}

const OWNER_CAP = 20;
const VALUE_CAP = 12;
const LABELS = { commit: "Commit", bestCase: "Best case", other: "Other value, not checked", none: "No category, not checked" };

// Turns a result into { lines, data }. shown: the file name, already cleaned.
// limit: worst rows to list.
function report(shown, table, result, limit) {
  const headers = table.headers;
  const hasAmount = result.columns.amount !== -1;
  const lines = [];
  const out = (line) => lines.push(line);
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);
  const checkedDeals = result.totals.get("commit").deals + result.totals.get("bestCase").deals;
  const flaggedDeals = result.totals.get("commit").flagged + result.totals.get("bestCase").flagged;

  out(`File: ${shown}`);
  out(`Deals: ${c.count(result.deals)} (${c.count(result.open)} open, ${c.count(result.closed)} closed)`);
  out(`Today: ${result.today}`);
  out(`Period ends: ${result.periodEnd || "not given"}`);
  out(`Columns used: ${used.join(", ")}`);
  if (result.columns.stage === -1) out("Closed stages: no stage column was found, so every deal is treated as open.");
  else if (result.closedList) out(`Closed stages: ${result.closedList.map((name) => c.show(name, 40)).join(", ")}`);
  else out('Closed stages: any stage with the whole word "closed", "won" or "lost" in it, such as "7 - Closed Won"');
  if (result.stages) {
    const names = result.stages.early.slice(0, VALUE_CAP).map((name) => c.show(name, 40)).join(", ") || "none";
    const more = result.stages.early.length > VALUE_CAP ? `, and ${c.count(result.stages.early.length - VALUE_CAP)} more` : "";
    out(`Early stages for a commit deal: ${names}${more} (${result.stages.source === "list" ? `the stages before ${c.show(result.stages.commitFrom, 40)} in the order given` : `stages whose median probability is under ${result.stages.limit}`})`);
  }
  out(NOTE);
  out("");
  out(`Commit and best case deals with a problem: ${c.count(flaggedDeals)} of ${c.count(checkedDeals)} (${c.percent(flaggedDeals, checkedDeals)})`);
  out("");
  const categoryRows = [["Category", "Open deals"].concat(hasAmount ? ["Amount"] : [], ["With a problem"], hasAmount ? ["Amount with a problem"] : [])];
  ["commit", "bestCase", "other", "none"].forEach((key) => {
    const total = result.totals.get(key);
    const isChecked = key === "commit" || key === "bestCase";
    categoryRows.push([LABELS[key], c.count(total.deals)].concat(hasAmount ? [c.count(total.amount)] : [], [isChecked ? c.count(total.flagged) : ""], hasAmount ? [isChecked ? c.count(total.flaggedAmount) : ""] : []));
  });
  c.table(categoryRows, [1, 2, 3, 4]).forEach(out);
  const others = result.otherValues.slice(0, VALUE_CAP);
  if (others.length > 0) out(`Other values: ${others.map((entry) => `${c.show(entry.value, 40)} (${c.count(entry.deals)})`).join(", ")}${result.otherValues.length > VALUE_CAP ? `, and ${c.count(result.otherValues.length - VALUE_CAP)} more` : ""}`);

  out("");
  c.table([["Problem", "Commit", "Best case"]].concat(result.problems.map((problem) => [problem.label, c.count(problem.commit), problem.key === "earlyStage" ? "" : c.count(problem.bestCase)])), [1, 2]).forEach(out);
  out("A deal with two problems is counted in both lines.");
  result.notChecked.forEach((problem) => out(`Not checked: ${problem.label}. ${problem.missing}`));
  if (result.stageNotKnown > 0) out(`${c.plural(result.stageNotKnown, "commit deal is", "commit deals are")} in a stage that is not in the stage order, so the early stage check skipped ${result.stageNotKnown === 1 ? "it" : "them"}.`);
  const unread = [
    ["closeDate", "close date", "close dates"],
    ["lastActivity", "last activity date", "last activity dates"],
    ["amount", "amount", "amounts"],
    ["probability", "probability", "probabilities"],
  ]
    .filter((entry) => result.unreadable[entry[0]] > 0)
    .map((entry) => c.plural(result.unreadable[entry[0]], entry[1], entry[2]));
  if (unread.length > 0) out(`Could not read: ${unread.join(", ")}. Those cells were not checked.${result.unreadable.amount > 0 ? " An unreadable amount counts as no amount." : ""}`);

  const owners = result.byOwner.slice(0, OWNER_CAP);
  if (owners.length > 0) {
    out("");
    const ownerRows = [["Owner", "Commit and best case", "With a problem"].concat(hasAmount ? ["Amount with a problem"] : [])];
    owners.forEach((entry) => ownerRows.push([c.show(entry.owner, 30), c.count(entry.deals), c.count(entry.flagged)].concat(hasAmount ? [c.count(entry.flaggedAmount)] : [])));
    c.table(ownerRows, [1, 2, 3]).forEach(out);
    if (result.byOwner.length > owners.length) out(`Capped: ${c.plural(result.byOwner.length - owners.length, "more owner is", "more owners are")} not shown.`);
  }

  const rows = result.worst.slice(0, limit);
  if (rows.length > 0) {
    out("");
    out("Worst rows (commit first, then most problems, then largest amount)");
    rows.forEach((deal) => {
      const parts = [c.show(deal.name, 40), LABELS[deal.category], c.show(deal.stage, 24), c.show(deal.owner, 24) || "(no owner)"].filter((part) => part !== "");
      if (hasAmount) parts.push(c.count(deal.amount));
      out(`  row ${String(deal.row).padEnd(6)} ${parts.join(" | ")}`);
      out(`             ${deal.problems.join("; ")}`);
    });
  }
  if (result.worst.length > rows.length) out(`Capped: ${c.plural(result.worst.length - rows.length, "more flagged row is", "more flagged rows are")} not shown.`);

  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
  const money = (number) => (hasAmount ? c.round2(number) : null);
  const data = {
    file: shown,
    today: result.today,
    periodEnd: result.periodEnd,
    staleDays: result.staleDays,
    columns,
    deals: result.deals,
    open: result.open,
    closed: result.closed,
    checked: checkedDeals,
    flagged: flaggedDeals,
    categories: ["commit", "bestCase", "other", "none"].map((key) => {
      const total = result.totals.get(key);
      const isChecked = key === "commit" || key === "bestCase";
      return { category: LABELS[key], deals: total.deals, amount: money(total.amount), flagged: isChecked ? total.flagged : null, flaggedAmount: isChecked ? money(total.flaggedAmount) : null };
    }),
    otherValues: others.map((entry) => ({ value: entry.value, deals: entry.deals })),
    otherValuesNotShown: result.otherValues.length - others.length,
    earlyStages: result.stages ? result.stages.early.slice(0, VALUE_CAP) : null,
    problems: result.problems.map((problem) => ({ problem: problem.label, commit: problem.commit, bestCase: problem.key === "earlyStage" ? null : problem.bestCase })),
    notChecked: result.notChecked.map((problem) => problem.label),
    couldNotRead: result.unreadable,
    byOwner: owners.map((entry) => ({ owner: entry.owner, deals: entry.deals, flagged: entry.flagged, amount: money(entry.amount), flaggedAmount: money(entry.flaggedAmount) })),
    ownersNotShown: result.byOwner.length - owners.length,
    rows: rows.map((deal) => ({ row: deal.row, name: deal.name, category: LABELS[deal.category], stage: deal.stage, owner: deal.owner, amount: hasAmount ? deal.amount : null, problems: deal.problems })),
    rowsNotShown: result.worst.length - rows.length,
  };
  return { lines, data };
}

module.exports = { analyse, report, plain, isClosed, COLUMNS, NOTE };
