#!/usr/bin/env node
// Works out what a sales team is expected to book in a period, the gap to a
// target, and how many more hires close it.
// Reads one small JSON file of numbers, prints a report, and writes only
// where --out says. The math is in capacity-plan.js.
"use strict";

const c = require("./common.js");
const plan = require("./capacity-plan.js");

const SPEC = {
  values: { "--limit": "limit", "--out": "out" },
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `capacity.js: what a sales team is expected to book, the gap to a target, and the hires that close it.

Usage:
  node capacity.js <plan.json> [options]

The file is a small JSON object of numbers you give. Three are needed:
  "first_month"      the first month of the period, as "2027-01"
  "quota"            what one fully ramped rep is asked to book in a year
  "attainment"       the percent of quota you expect a ramped rep to book

The rest may be left out:
  "name"             a name for the plan
  "currency"         USD, EUR, GBP, CAD or AUD. Default USD. It picks the sign only.
  "months"           months in the period, 1 to 36. Default 12.
  "target"           the bookings target for the period
  "ramp"             percents by month on the team, such as [0, 25, 50, 75, 100]
  "non_selling"      the percent of time not spent selling
  "seasonality"      twelve weights, January to December
  "ramped_reps"      reps who are fully ramped today
  "ramping"          reps still ramping: [{ "start": "2026-11", "reps": 2 }]
  "attrition"        the percent of reps who leave in a year
  "backfill_months"  months a leaver's seat stays empty. Without it leavers are not replaced.
  "planned_hires"    hires already planned: [{ "start": "2027-02", "reps": 1 }]
  "earliest_hire"    the first month a new hire could start, as "2027-03"

What it reports:
  capacity by month, expected bookings, the gap to the target, the hires
  needed rounded up with the exact figure, and the latest month each can start.

Options:
  --limit <n>        Start months to list for a new hire. Default: all of them.
  --out <file.csv>   Save one row for each month with its figures.
  --force            Allow --out to replace a file that exists.
  --json             Print the result as JSON.
  --help             Show this text.

A gap under half a currency unit counts as on plan.
This is arithmetic on the numbers you give. It is not a forecast, and it
holds no benchmarks. The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// The largest plan file that is read.
const MAX_PLAN_BYTES = 64 * 1024;

// Reads the plan file strictly and returns the checked plan.
function readPlan(file, session) {
  const text = c.readInput(file, session, MAX_PLAN_BYTES, "is over 64 KB. A plan is a small file of numbers.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new c.UsageError(`${c.show(file, 200)} is not valid JSON. Check for a missing comma, quote or bracket.`);
  }
  try {
    return plan.check(data);
  } catch (error) {
    if (error instanceof plan.PlanError) throw new c.UsageError(error.message);
    throw error;
  }
}

function body(file, options, session) {
  const limit = options.limit === undefined ? plan.MAX_MONTHS : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const checked = readPlan(file, session);
  c.checkOutput(options.out, session, options);
  const { lines, data } = plan.report(plan.calculate(checked), limit);

  if (options.out !== undefined) {
    const rows = [["Month", "Reps on the team", "Ramped-equivalent reps", "Expected bookings", "Cumulative bookings", "Target left"]];
    data.byMonth.forEach((month) => rows.push([month.month, month.reps, month.rampedReps, month.expectedBookings, month.cumulativeBookings, month.targetLeft === null ? "" : month.targetLeft].map(String)));
    c.saveCsv(options.out, rows, session, options);
  }
  const saved = options.out === undefined ? null : options.out;

  if (options.json) {
    session.out(c.toJson(Object.assign({ file, saved }, data)));
    return;
  }
  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  lines.forEach(out);
  if (saved !== null) {
    out("");
    out(`Saved ${c.plural(data.byMonth.length, "month", "months")} to ${c.show(saved, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, readPlan, MAX_PLAN_BYTES };
if (require.main === module) c.main(run);
