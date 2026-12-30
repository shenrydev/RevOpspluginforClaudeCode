#!/usr/bin/env node
// Works out customer acquisition cost, payback, expected lifetime and
// lifetime value, with every definition spelled out.
// Reads one small JSON file of numbers, prints a report, and writes only
// where --out says. The math is in ltv-model.js.
"use strict";

const c = require("./common.js");
const model = require("./ltv-model.js");

const SPEC = {
  values: { "--limit": "limit", "--out": "out" },
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `cac-ltv.js: CAC, payback and lifetime value, with every definition spelled out.

Usage:
  node cac-ltv.js <numbers.json> [options]

The file is a small JSON object of numbers you give. Five are needed:
  "spend"         sales and marketing spend for the period, as lines:
                  [{ "name": "Paid media", "amount": 180000 }]
                  Add "in_cac": false to a line to leave it out of CAC.
  "customers"     new customers won in the same period
  "revenue"       the average revenue from one account
  "margin"        gross margin, in percent
  "churn"         the percent of customers who leave

The rest may be left out:
  "name"          a name for this set of numbers
  "currency"      USD, EUR, GBP, CAD or AUD. Default USD. It picks the sign only.
  "revenue_unit"  "month" or "year". Default month.
  "churn_unit"    "month" or "year". Default month. A yearly rate is
                  converted by compounding, not by dividing by 12.
  "expansion"     the percent a staying account's revenue grows in a year
  "discount"      a yearly discount rate, in percent
  "cap_months"    a cap on lifetime, in whole months, 1 to 600

What it reports:
  CAC and what is counted in it, gross margin payback, simple revenue
  payback, the break-even month on the curve, expected lifetime, lifetime
  value each way with the headline marked, and LTV to CAC.

Options:
  --limit <n>        Months of the curve to list. Default 24.
  --out <file.csv>   Save one row for each month of the curve.
  --force            Allow --out to replace a file that exists.
  --json             Print the result as JSON.
  --help             Show this text.

Churn here is logo churn, and lifetime value is counted on gross margin.
This is arithmetic on the numbers you give. It holds no benchmarks and no
targets. The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// The largest file of numbers that is read.
const MAX_INPUT_BYTES = 64 * 1024;

// Reads the file strictly and returns the checked numbers.
function readNumbers(file, session) {
  const text = c.readInput(file, session, MAX_INPUT_BYTES, "is over 64 KB. This reads a small file of numbers.");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new c.UsageError(`${c.show(file, 200)} is not valid JSON. Check for a missing comma, quote or bracket.`);
  }
  try {
    return model.check(data);
  } catch (error) {
    if (error instanceof model.ModelError) throw new c.UsageError(error.message);
    throw error;
  }
}

function body(file, options, session) {
  const limit = options.limit === undefined ? model.DEFAULT_CURVE_MONTHS : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const checked = readNumbers(file, session);
  c.checkOutput(options.out, session, options);
  const result = model.calculate(checked);
  const { lines, data } = model.report(result, limit);

  let savedMonths = 0;
  if (options.out !== undefined) {
    // The saved file holds every month of the curve, not only those listed.
    const whole = model.report(result, model.MAX_MONTHS).data.curve;
    const rows = [["Month", "Margin in the month", "Added up", "CAC earned back"]];
    whole.forEach((month) => rows.push([String(month.month), String(month.marginInTheMonth), String(month.addedUp), month.cacEarnedBack === null ? "" : month.cacEarnedBack ? "Yes" : "No"]));
    savedMonths = whole.length;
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
    out(`Saved ${c.plural(savedMonths, "month", "months")} of the curve to ${c.show(saved, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, readNumbers, MAX_INPUT_BYTES };
if (require.main === module) c.main(run);
