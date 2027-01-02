#!/usr/bin/env node
// Works out what each rep is paid under a commission plan, from a plan file
// and a CSV of closed deals: tiers, threshold, cap, draw, balance brought
// forward and clawbacks, in exact cents.
// Reads the two files, prints a report, and writes only where --out says.
// The math is in commission-plan.js.
"use strict";

const c = require("./common.js");
const plan = require("./commission-plan.js");

const SPEC = {
  values: { "--plan": "plan", "--rep": "rep", "--amount": "amount", "--split": "split", "--date": "date", "--deal": "deal", "--limit": "limit", "--out": "out" },
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `commission.js: what each rep is paid under a commission plan, tier by tier, in exact cents.

Usage:
  node commission.js <deals.csv> --plan <plan.json> [options]

The deals file is a CSV with one row for each closed deal: the rep and the
amount, and if you have it a split percent. A date and a deal name are
accepted and checked but not used in the result. A row with a negative
amount is a clawback.

The plan is a small JSON file you write. "reps" is needed:
  "reps"                  [{ "name": "Ana Okafor", "quota": 300000 }]
                          A rep may also have "on_target_commission",
                          "draw", "draw_type" ("recoverable" or
                          "non-recoverable") and "balance", the balance
                          brought forward that the rep owes.
One of these two is needed:
  "on_target_commission"  the commission at 100% of quota. The base rate
                          is this divided by the rep's quota.
  "base_rate"             the base rate itself, in percent of bookings
The rest may be left out:
  "tiers"                 [{ "from": 0, "multiplier": 1 },
                           { "from": 100, "multiplier": 1.5 }]
                          "from" is a percent of quota. Tier 1 starts at 0,
                          and its "from" may be left out.
  "tiers_pay"             "marginal" or "retroactive". Needed when there is
                          more than one tier. It is never assumed.
  "threshold"             a percent of quota. Below it commission is zero
                          whatever the bookings are, including below zero:
                          no commission is paid and no commission below
                          zero is carried forward. A draw and a balance
                          brought forward are still settled.
  "cap_amount"            a cap on each rep's commission, as an amount
  "cap_percent"           or as a percent of target commission
  "name"                  a name for the plan or the period
  "period"                "month", "quarter" or "year". It is a label only.
  "currency"              USD, EUR, GBP, CAD or AUD. Default USD. It picks the sign only.

Options:
  --plan <plan.json>   Needed. The plan file.
  --limit <n>          Reps whose tier arithmetic is listed. Default 10.
  --out <file.csv>     Save every deal row with "Credit" and "Counted as" columns.
  --force              Allow --out to replace a file that exists.
  --json               Print the result as JSON.
  --help               Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --rep --amount --split --date --deal

Every amount is held in whole cents. An amount with more than two digits
after the decimal point, zeros included, is left out and named, not
rounded. Each band's commission is rounded once, to the nearest cent, a
half away from zero. A deal row for a rep who is not in the plan is counted
apart and pays nothing.
This is arithmetic on your plan and your deals. It is not payroll, tax or
legal advice. The input files are never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// The largest plan file that is read.
const MAX_PLAN_BYTES = 64 * 1024;

const OPTIONS = { rep: "--rep", amount: "--amount", split: "--split", date: "--date", deal: "--deal" };

// Runs the shared math and turns its mistakes into usage mistakes.
function guarded(work) {
  try {
    return work();
  } catch (error) {
    if (error instanceof plan.PlanError) throw new c.UsageError(error.message);
    throw error;
  }
}

// Reads the plan file strictly and returns the checked plan.
function readPlan(file, session) {
  const text = c.readInput(file, session, MAX_PLAN_BYTES, "is over 64 KB. A plan is a small file.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new c.UsageError(`${c.show(file, 200)} is not valid JSON. Check for a missing comma, quote or bracket.`);
  }
  return guarded(() => plan.check(data));
}

function body(file, options, session) {
  if (options.plan === undefined) throw new c.UsageError("Name the plan file with --plan <plan.json>. Run with --help to see what it holds.");
  const limit = options.limit === undefined ? plan.DEFAULT_REPS_LISTED : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const checked = readPlan(options.plan, session);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const columns = {};
  plan.COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(table.headers, options[column.key], column.names, OPTIONS[column.key])));
  if (columns.rep === -1) throw new c.UsageError(`Could not find the rep column. Name it with --rep. ${c.columnList(table.headers)}`);
  if (columns.amount === -1) throw new c.UsageError(`Could not find the amount column. Name it with --amount. ${c.columnList(table.headers)}`);
  const deals = guarded(() => plan.dealsFromTable(table, columns));
  const result = guarded(() => plan.calculate(checked, deals));
  // The report refuses a figure too large to hold exactly, so it is guarded too.
  const { lines, data } = guarded(() => plan.report(result, limit));

  if (options.out !== undefined) {
    // Every deal row as it was given, with what it was counted as.
    const inPlan = new Set(checked.reps.map((rep) => rep.key));
    const counted = new Map();
    deals.rows.forEach((row) => counted.set(row.row, row));
    const leftOut = new Map();
    deals.leftOut.forEach((entry) => leftOut.set(entry.row, entry.reason));
    const rows = [["Row"].concat(table.headers, ["Credit", "Counted as"])];
    table.rows.forEach((cells, index) => {
      const line = c.rowNumber(table, index);
      const row = counted.get(line);
      // A credit is a number the script worked out, so it is saved as a number.
      if (!row) rows.push([line].concat(cells, ["", `Left out: ${leftOut.get(line)}`]));
      else rows.push([line].concat(cells, [Number(row.credit) / 100, inPlan.has(row.key) ? (row.credit < 0n ? "Clawback" : "Bookings") : "Not counted: the rep is not in the plan"]));
    });
    c.saveCsv(options.out, rows, session, options);
  }
  const saved = options.out === undefined ? null : options.out;

  if (options.json) {
    session.out(c.toJson(Object.assign({ file, plan: options.plan, saved }, data)));
    return;
  }
  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Plan file: ${c.show(options.plan, 200)}`);
  lines.forEach(out);
  if (saved !== null) {
    out("");
    out(`Saved ${c.plural(table.rows.length, "deal row", "deal rows")} to ${c.show(saved, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, readPlan, MAX_PLAN_BYTES };
if (require.main === module) c.main(run);
