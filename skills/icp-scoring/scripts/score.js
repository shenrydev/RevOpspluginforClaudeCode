#!/usr/bin/env node
// Scores accounts in a CSV with a points rubric the user wrote.
// Every point is explained. Nothing is learned or predicted.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: { "--rubric": "rubric", "--name": "name", "--limit": "limit", "--out": "out" },
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `score.js: score accounts with a points rubric and show the reasons.

Usage:
  node score.js <accounts.csv> --rubric <rubric.json> [options]

Options:
  --rubric <file.json>   The rules, points and tier cutoffs. Required.
  --name <column>        The column that names each account. Default: guessed.
  --limit <n>            Top accounts to print. Default 10.
  --out <file.csv>       Save every account with Score, Tier and Reasons columns.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

The rubric is a JSON file:
  {
    "name": "Example fit score",
    "rules": [
      { "column": "Industry", "test": "one_of", "values": ["Logistics", "Retail"], "points": 30 },
      { "column": "Employees", "test": "between", "min": 50, "max": 500, "points": 25 },
      { "column": "Website", "test": "is_filled", "points": 5 }
    ],
    "tiers": [ { "name": "A", "min": 50 }, { "name": "B", "min": 25 }, { "name": "C", "min": 0 } ]
  }

Tests: equals, one_of, contains, at_least, at_most, between, is_filled, is_empty.
Text is compared without regard to letter case. Points may be negative.
A rule may carry a "label" to say in your own words what it means.

The score is the sum of the points of the rules an account meets. The weights
are your judgment. This is not a model and it predicts nothing.

The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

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
// the like, and means a rubric has nowhere to put a file name.
function checkKeys(object, allowed, where) {
  Object.keys(object).forEach((key) => {
    if (!allowed.includes(key)) throw new Error(`${where} has a key that is not allowed: "${key}". Allowed: ${allowed.join(", ")}.`);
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

function body(file, options, session) {
  if (options.rubric === undefined) throw new c.UsageError("Name the rubric file with --rubric <rubric.json>. Run with --help to see what it holds.");
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const source = c.readInput(options.rubric, session, MAX_RUBRIC_BYTES, "is too large for a rubric. The limit is 64 KB.");
  const parsed = parseRubric(source);
  if (!parsed.ok) throw new c.UsageError(`${c.show(options.rubric, 200)}: ${c.show(parsed.message, 600)}`);
  const rubric = parsed.rubric;
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const nameColumn = c.chooseColumn(table.headers, options.name, NAME_COLUMNS, "--name");
  const result = scoreTable(table, rubric);
  const total = result.accounts.length;
  const nameOf = (account) => (nameColumn === -1 ? "" : account.cells[nameColumn].trim());
  // Highest score first, then file order.
  const ranked = result.accounts.slice().sort((a, b) => b.score - a.score || a.row - b.row);

  if (options.out !== undefined) {
    const rows = [["Row"].concat(table.headers, ["Score", "Tier", "Reasons"])];
    // A score is a number the script worked out, so it is saved as a number.
    result.accounts.forEach((account) => rows.push([account.row].concat(account.cells, [account.score, account.tier, account.reasons.join("; ")])));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    session.out(
      c.toJson({
        file,
        rubric: { file: options.rubric, name: rubric.name, rules: result.rules.length, tiers: rubric.tiers },
        accounts: total,
        tiers: result.tiers,
        scores: { lowest: result.lowest, median: result.median, highest: result.highest },
        rules: result.rules.map((rule) => ({ label: rule.label, column: rule.column, test: rule.test, points: rule.points, matched: rule.matched, notANumber: rule.unread })),
        rows: ranked.map((account) => ({ row: account.row, name: nameOf(account), score: account.score, tier: account.tier, reasons: account.reasons })),
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Accounts: ${c.count(total)}`);
  out(`Rubric: ${c.show(options.rubric, 200)}${rubric.name ? ` ("${c.show(rubric.name, 60)}")` : ""}, ${c.plural(result.rules.length, "rule", "rules")}, ${c.plural(rubric.tiers.length, "tier", "tiers")}`);
  out(`Name column: ${nameColumn === -1 ? "none found. Name one with --name." : c.show(table.headers[nameColumn], 40)}`);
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

  if (limit > 0) {
    out("");
    out(`Top accounts (highest score first)`);
    ranked.slice(0, limit).forEach((account) => {
      out(`  row ${String(account.row).padEnd(6)} ${String(account.score).padStart(4)}  ${c.show(account.tier, 20).padEnd(8)} ${c.show(nameOf(account), 50)}`.trimEnd());
      out(`             ${account.reasons.length > 0 ? account.reasons.map((reason) => c.show(reason, 80)).join("; ") : "No rule matched."}`);
    });
    if (ranked.length > limit) out(`...and ${c.plural(ranked.length - limit, "more account", "more accounts")}. Use --limit or --out to see them all.`);
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(total, "account", "accounts")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, parseRubric, meets, tierFor, scoreTable, TESTS, TOP_KEYS, TIER_KEYS };
if (require.main === module) c.main(run);
