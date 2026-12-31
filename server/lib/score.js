// Scores accounts with a points rubric the user wrote.
// Every point is explained. Nothing is learned or predicted.
// Pure logic: it takes parsed rows and a checked rubric and returns a result.
"use strict";

const c = require("./common.js");

const MAX_RUBRIC_BYTES = 64 * 1024;
const MAX_RULES = 100;
const MAX_TIERS = 20;
const MAX_VALUES = 200;
const MAX_TEXT = 200;
const MAX_POINTS = 1000;
const NAME_COLUMNS = ["account name", "company name", "company", "account", "name"];

// The keys each test must have besides "column", "test" and "points".
const TESTS = {
  equals: ["value"],
  one_of: ["values"],
  contains: ["value"],
  at_least: ["value"],
  at_most: ["value"],
  between: ["min", "max"],
  is_filled: [],
  is_empty: [],
};
const NUMBER_TESTS = ["at_least", "at_most", "between"];
const TOP_KEYS = ["name", "notes", "rules", "tiers"];
const TIER_KEYS = ["name", "min"];

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Refuses any key that is not on the list. This also stops "__proto__" and
// the like, and means a rubric has nowhere to put a file name. The key is
// not named in the message, so a .json file that is not a rubric gives
// away nothing about what it holds.
function checkKeys(object, allowed, where) {
  Object.keys(object).forEach((key) => {
    if (!allowed.includes(key)) throw new Error(`${where} has a key that is not allowed. Allowed: ${allowed.join(", ")}.`);
  });
}

function text(value, where, max) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${where} must be text.`);
  if (value.length > (max || MAX_TEXT)) throw new Error(`${where} is too long. The limit is ${max || MAX_TEXT} characters.`);
  return value.trim();
}

function number(value, where) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${where} must be a number, written without quotes.`);
  return value;
}

// Checks rubric text strictly. Returns { ok, rubric } or { ok: false, message }.
function parseRubric(source) {
  try {
    if (typeof source !== "string" || source.length > MAX_RUBRIC_BYTES) throw new Error("The rubric is too large. The limit is 64 KB.");
    let data;
    try {
      data = JSON.parse(source);
    } catch {
      throw new Error("The rubric is not valid JSON. Check for a missing comma, quote or bracket.");
    }
    if (!isPlainObject(data)) throw new Error('The rubric must be an object with "rules" and "tiers".');
    checkKeys(data, TOP_KEYS, "The rubric");
    const name = data.name === undefined ? "" : text(data.name, '"name"');
    if (data.notes !== undefined) text(data.notes, '"notes"', 2000);

    if (!Array.isArray(data.rules) || data.rules.length === 0) throw new Error('"rules" must be a list with at least one rule.');
    if (data.rules.length > MAX_RULES) throw new Error(`"rules" may hold at most ${MAX_RULES} rules.`);
    const rules = data.rules.map((raw, index) => {
      const where = `Rule ${index + 1}`;
      if (!isPlainObject(raw)) throw new Error(`${where} must be an object.`);
      const test = raw.test;
      if (typeof test !== "string" || !Object.hasOwn(TESTS, test)) throw new Error(`${where} needs a "test" that is one of: ${Object.keys(TESTS).join(", ")}.`);
      checkKeys(raw, ["label", "column", "test", "points"].concat(TESTS[test]), `${where} (${test})`);
      TESTS[test].forEach((key) => {
        if (raw[key] === undefined) throw new Error(`${where} (${test}) needs "${key}".`);
      });
      const rule = { test, column: text(raw.column, `${where} "column"`), points: number(raw.points, `${where} "points"`) };
      if (!Number.isInteger(rule.points) || Math.abs(rule.points) > MAX_POINTS) throw new Error(`${where} "points" must be a whole number from -${MAX_POINTS} to ${MAX_POINTS}.`);
      if (test === "equals" || test === "contains") rule.value = text(typeof raw.value === "number" ? String(raw.value) : raw.value, `${where} "value"`);
      if (test === "one_of") {
        if (!Array.isArray(raw.values) || raw.values.length === 0) throw new Error(`${where} "values" must be a list with at least one value.`);
        if (raw.values.length > MAX_VALUES) throw new Error(`${where} "values" may hold at most ${MAX_VALUES} values.`);
        rule.values = raw.values.map((value) => text(typeof value === "number" ? String(value) : value, `${where} "values"`));
      }
      if (test === "at_least" || test === "at_most") rule.value = number(raw.value, `${where} "value"`);
      if (test === "between") {
        rule.min = number(raw.min, `${where} "min"`);
        rule.max = number(raw.max, `${where} "max"`);
        if (rule.min > rule.max) throw new Error(`${where} "min" is above "max".`);
      }
      rule.label = raw.label === undefined ? describe(rule) : text(raw.label, `${where} "label"`);
      return rule;
    });

    if (!Array.isArray(data.tiers) || data.tiers.length === 0) throw new Error('"tiers" must be a list with at least one tier.');
    if (data.tiers.length > MAX_TIERS) throw new Error(`"tiers" may hold at most ${MAX_TIERS} tiers.`);
    const tiers = data.tiers.map((raw, index) => {
      const where = `Tier ${index + 1}`;
      if (!isPlainObject(raw)) throw new Error(`${where} must be an object.`);
      checkKeys(raw, TIER_KEYS, where);
      return { name: text(raw.name, `${where} "name"`, 40), min: number(raw.min, `${where} "min"`) };
    });
    tiers.sort((a, b) => b.min - a.min);
    tiers.forEach((tier, index) => {
      if (index > 0 && tier.min === tiers[index - 1].min) throw new Error(`Two tiers start at ${tier.min}. Give each tier its own cutoff.`);
      if (tiers.findIndex((other) => other.name.toLowerCase() === tier.name.toLowerCase()) !== index) throw new Error(`Two tiers are called "${tier.name}".`);
    });
    return { ok: true, rubric: { name, rules, tiers } };
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

// A rule in plain words, used when the rubric gives no label.
function describe(rule) {
  const column = rule.column;
  if (rule.test === "equals") return `${column} is ${rule.value}`;
  if (rule.test === "one_of") return `${column} is one of ${rule.values.join(", ")}`;
  if (rule.test === "contains") return `${column} contains ${rule.value}`;
  if (rule.test === "at_least") return `${column} is at least ${c.count(rule.value)}`;
  if (rule.test === "at_most") return `${column} is at most ${c.count(rule.value)}`;
  if (rule.test === "between") return `${column} is between ${c.count(rule.min)} and ${c.count(rule.max)}`;
  if (rule.test === "is_filled") return `${column} is filled in`;
  return `${column} is empty`;
}

// Returns true, false, or null when a number test meets a cell that is not a number.
function meets(rule, cell) {
  const value = cell.trim();
  const lower = value.toLowerCase();
  if (rule.test === "is_filled") return value !== "";
  if (rule.test === "is_empty") return value === "";
  if (rule.test === "equals") return lower === rule.value.toLowerCase();
  if (rule.test === "one_of") return rule.values.some((wanted) => wanted.toLowerCase() === lower);
  if (rule.test === "contains") return lower.includes(rule.value.toLowerCase());
  if (value === "") return false;
  const amount = c.parseNumber(value);
  if (amount === null) return null;
  if (rule.test === "at_least") return amount >= rule.value;
  if (rule.test === "at_most") return amount <= rule.value;
  return amount >= rule.min && amount <= rule.max;
}

function tierFor(score, tiers) {
  const tier = tiers.find((candidate) => score >= candidate.min);
  return tier ? tier.name : "No tier";
}

function signed(points) {
  return (points >= 0 ? "+" : "") + c.count(points);
}

function scoreTable(table, rubric) {
  const headers = table.headers;
  const rules = rubric.rules.map((rule) => {
    const index = headers.findIndex((header) => header.trim().toLowerCase() === rule.column.toLowerCase());
    if (index === -1) throw new c.UsageError(`The rubric names a column called ${c.show(rule.column, 60)}, and the file has no such column. ${c.columnList(headers)}`);
    // The label goes first so a saved Reasons cell never starts with + or -.
    return Object.assign({ index, matched: 0, unread: 0, reason: `${rule.label} (${signed(rule.points)})` }, rule);
  });
  const accounts = table.rows.map((row, position) => {
    let score = 0;
    const reasons = [];
    rules.forEach((rule) => {
      const result = meets(rule, row[rule.index]);
      if (result === null) rule.unread++;
      if (result !== true) return;
      rule.matched++;
      score += rule.points;
      reasons.push(rule.reason);
    });
    return { row: c.rowNumber(table, position), score, tier: tierFor(score, rubric.tiers), reasons, cells: row };
  });
  const tierNames = rubric.tiers.map((tier) => tier.name);
  if (accounts.some((account) => account.tier === "No tier")) tierNames.push("No tier");
  const tiers = tierNames.map((name, index) => {
    const tier = rubric.tiers[index];
    const above = index > 0 && tier ? rubric.tiers[index - 1].min : null;
    return {
      name,
      cutoff: !tier ? `under ${c.count(rubric.tiers[rubric.tiers.length - 1].min)}` : above === null ? `${c.count(tier.min)} or more` : `${c.count(tier.min)} to under ${c.count(above)}`,
      accounts: accounts.filter((account) => account.tier === name).length,
    };
  });
  const sorted = accounts.map((account) => account.score).sort((a, b) => a - b);
  return { rules, accounts, tiers, lowest: sorted[0], median: c.median(sorted), highest: sorted[sorted.length - 1] };
}

// Turns a result into { lines, data }: the text summary and the same numbers
// as an object. shown, rubricShown: file names, already cleaned.
// nameWanted: the name column the caller asked for, if any. limit: top accounts to list.
function report(shown, rubricShown, table, rubric, result, nameWanted, limit) {
  const nameColumn = c.chooseColumn(table.headers, nameWanted, NAME_COLUMNS, "name_column");
  const total = result.accounts.length;
  const nameOf = (account) => (nameColumn === -1 ? "" : account.cells[nameColumn].trim());
  // Highest score first, then file order.
  const ranked = result.accounts.slice().sort((a, b) => b.score - a.score || a.row - b.row);
  const top = ranked.slice(0, limit);
  const lines = [];
  const out = (line) => lines.push(line);

  out(`File: ${shown}`);
  out(`Accounts: ${c.count(total)}`);
  out(`Rubric: ${rubricShown}${rubric.name ? ` ("${c.show(rubric.name, 60)}")` : ""}, ${c.plural(result.rules.length, "rule", "rules")}, ${c.plural(rubric.tiers.length, "tier", "tiers")}`);
  out(`Name column: ${nameColumn === -1 ? "none found" : c.show(table.headers[nameColumn], 40)}`);
  out("The points and cutoffs come from the rubric. They are the judgment of whoever wrote it, not a prediction.");
  out("");
  const tierRows = [["Tier", "Score", "Accounts", "Share"]];
  result.tiers.forEach((tier) => tierRows.push([c.show(tier.name, 40), tier.cutoff, c.count(tier.accounts), c.percent(tier.accounts, total)]));
  c.table(tierRows, [2, 3]).forEach(out);
  out(`Scores: lowest ${c.count(result.lowest)}, median ${c.count(result.median)}, highest ${c.count(result.highest)}`);
  out("");
  const ruleRows = [["Rule", "Points", "Accounts that met it"]];
  result.rules.forEach((rule) => ruleRows.push([c.show(rule.label, 60), signed(rule.points), `${c.count(rule.matched)} (${c.percent(rule.matched, total)})`]));
  c.table(ruleRows, [1, 2]).forEach(out);
  // Rules on the same column fail on the same cells, so say it once per column.
  const unread = new Map();
  result.rules.filter((rule) => rule.unread > 0).forEach((rule) => unread.set(rule.index, rule));
  unread.forEach((rule) => out(`Could not read ${c.show(rule.column, 40)} as a number in ${c.plural(rule.unread, "row", "rows")}. The number rules on that column gave those rows no points.`));

  if (top.length > 0) {
    out("");
    out("Top accounts (highest score first)");
    top.forEach((account) => {
      out(`  row ${String(account.row).padEnd(6)} ${String(account.score).padStart(4)}  ${c.show(account.tier, 20).padEnd(8)} ${c.show(nameOf(account), 50)}`.trimEnd());
      out(`             ${account.reasons.length > 0 ? account.reasons.map((reason) => c.show(reason, 80)).join("; ") : "No rule matched."}`);
    });
  }
  if (ranked.length > top.length) out(`Capped: ${c.plural(ranked.length - top.length, "more account is", "more accounts are")} not shown.`);

  const data = {
    file: shown,
    rubric: { file: rubricShown, name: rubric.name, rules: result.rules.length, tiers: rubric.tiers },
    nameColumn: nameColumn === -1 ? null : table.headers[nameColumn],
    accounts: total,
    tiers: result.tiers,
    scores: { lowest: result.lowest, median: result.median, highest: result.highest },
    rules: result.rules.map((rule) => ({ label: rule.label, column: rule.column, test: rule.test, points: rule.points, matched: rule.matched, notANumber: rule.unread })),
    rows: top.map((account) => ({ row: account.row, name: nameOf(account), score: account.score, tier: account.tier, reasons: account.reasons })),
    rowsNotShown: ranked.length - top.length,
  };
  return { lines, data };
}

module.exports = { parseRubric, meets, tierFor, scoreTable, report, TESTS, TOP_KEYS, TIER_KEYS, MAX_RUBRIC_BYTES, NAME_COLUMNS };
