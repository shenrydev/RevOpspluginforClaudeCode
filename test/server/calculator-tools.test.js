// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
// The two calculator tools, sales_capacity and cac_payback_ltv, as a client
// calls them. The math itself is covered in calculators.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const tools = require("../../server/lib/tools.js");
const capacity = require("../../server/lib/capacity-plan.js");
const ltv = require("../../server/lib/ltv-model.js");

const ESC = "\u001b";
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;
const PLAN = {
  first_month: "2027-01",
  months: 12,
  target: 6800000,
  quota: 900000,
  attainment: 80,
  ramp: [0, 25, 50, 75, 100],
  non_selling: 8,
  seasonality: [0.8, 0.9, 1.1, 0.9, 1, 1.2, 0.8, 0.7, 1.1, 1, 1.1, 1.4],
  ramped_reps: 5,
  ramping: [{ start: "2026-11", reps: 2 }, { start: "2026-12", reps: 1 }],
  attrition: 15,
  backfill_months: 2,
  planned_hires: [{ start: "2027-02", reps: 1 }, { start: "2027-04", reps: 1 }],
  earliest_hire: "2027-03",
};
const NUMBERS = {
  spend: [{ name: "Paid media", amount: 180000 }, { name: "Sales team pay", amount: 240000 }, { name: "Marketing team pay", amount: 96000 }, { name: "Tools and software", amount: 24000 }, { name: "Brand and events", amount: 60000, in_cac: false }],
  customers: 120,
  revenue: 500,
  margin: 80,
  churn: 24,
  churn_unit: "year",
  expansion: 5,
  discount: 10,
  cap_months: 60,
};

// These tools read no file, so they are called with no root at all. A tool
// that tried to read one would stop on an unexpected error.
function call(name, args) {
  const logged = [];
  const outcome = tools.call(tools.find(name), null, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}
function fails(name, args, pattern) {
  const outcome = call(name, args);
  assert.equal(outcome.isError, true, outcome.text);
  assert.match(outcome.text, pattern);
  assert.equal(outcome.data, null);
  assert.deepEqual(outcome.logged, []);
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test("sales_capacity gives the same answer as the Sales Capacity Planner's example", () => {
  const outcome = call("sales_capacity", PLAN);
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  assert.match(outcome.text, /^Answer: Short by \$1,067,281\. You need 3 more hires starting in Mar 2027 \(2\.64 before rounding up\)\.\nPeriod: Jan 2027 to Dec 2027 \(12 months\)\nBookings target: \$6,800,000\nExpected bookings: \$5,732,719\nGap to target: \$1,067,281\n/);
  assert.deepEqual([outcome.data.expectedBookings, outcome.data.gapToTarget, outcome.data.moreHiresNeeded, outcome.data.moreHiresExact], [5732719, 1067281, 3, 2.64]);
  // The tool returns exactly what the math file reports.
  const made = capacity.report(capacity.calculate(capacity.check(PLAN)));
  assert.equal(outcome.text, made.lines.join("\n"));
  assert.deepEqual(plain(outcome.data), plain(made.data));
});

test("sales_capacity: limit caps the start months listed, and the smallest call runs", () => {
  const capped = call("sales_capacity", Object.assign({ limit: 2 }, PLAN));
  assert.equal(capped.data.newHires.byStartMonth.length, 2);
  assert.match(capped.text, /\nCapped: 8 more start months are not shown\.\n/);
  const small = call("sales_capacity", { first_month: "2027-01", quota: 600000, attainment: 80, ramped_reps: 4 });
  assert.equal(small.isError, false);
  assert.match(small.text, /^Answer: Expected bookings for Jan 2027 to Dec 2027 are \$1,920,000\. Give a target to see the gap\.\n/);
  assert.equal(small.data.onPlan, null);
  // A gap under half a currency unit is on plan.
  const near = call("sales_capacity", { first_month: "2027-01", quota: 120000, attainment: 100, ramped_reps: 1, target: 120000.4 });
  assert.equal(near.data.onPlan, true);
  assert.equal(near.data.moreHiresNeeded, 0);
});

test("sales_capacity refuses bad arguments", () => {
  const withArgs = (extra) => Object.assign({}, PLAN, extra);
  fails("sales_capacity", {}, /The first_month argument is required/);
  fails("sales_capacity", withArgs({ quota: undefined }), /The quota argument is required/);
  fails("sales_capacity", withArgs({ attainment: undefined }), /The attainment argument is required/);
  fails("sales_capacity", withArgs({ first_month: "Jan-27" }), /first_month is not written the way this tool expects/);
  fails("sales_capacity", withArgs({ first_month: "2027-13" }), /The first month of the period must be a month written as YYYY-MM/);
  fails("sales_capacity", withArgs({ first_month: "2100-06" }), /The period must end by 2100-12/);
  fails("sales_capacity", withArgs({ quota: "900000" }), /quota must be a number, written without quotes/);
  fails("sales_capacity", withArgs({ quota: -1 }), /quota must be 0 or more/);
  fails("sales_capacity", withArgs({ quota: 1e13 }), /quota must be 1000000000000 or less/);
  fails("sales_capacity", withArgs({ months: 37 }), /months must be 36 or less/);
  fails("sales_capacity", withArgs({ months: 1.5 }), /months must be a whole number/);
  fails("sales_capacity", withArgs({ ramp: [0, 101] }), /ramp item 2 must be 100 or less/);
  fails("sales_capacity", withArgs({ ramp: "0,50" }), /ramp must be a list/);
  fails("sales_capacity", withArgs({ seasonality: [1, 2, 3] }), /seasonality needs at least 12 items/);
  fails("sales_capacity", withArgs({ seasonality: new Array(12).fill(0) }), /The seasonality weights cannot all be 0/);
  fails("sales_capacity", withArgs({ ramping: [{ start: "2026-11" }] }), /ramping item 1 needs the key reps/);
  fails("sales_capacity", withArgs({ ramping: [{ start: "2026-11", reps: 0 }] }), /ramping item 1\.reps must be above 0/);
  fails("sales_capacity", withArgs({ ramping: [{ start: "2026-11", reps: 1, file: "x" }] }), /Unknown key file in ramping item 1/);
  fails("sales_capacity", withArgs({ planned_hires: new Array(31).fill({ start: "2027-02", reps: 1 }) }), /planned_hires can hold at most 30 items/);
  fails("sales_capacity", withArgs({ planned_hires: ["2027-02"] }), /planned_hires item 1 must be an object/);
  fails("sales_capacity", withArgs({ currency: "usd" }), /currency must be one of: "USD", "EUR", "GBP", "CAD", "AUD"/);
  fails("sales_capacity", withArgs({ file: "plan.json" }), /Unknown argument file/);
  fails("sales_capacity", withArgs({ limit: 37 }), /limit must be 36 or less/);
  fails("sales_capacity", JSON.parse('{"__proto__": {"polluted": 1}, "first_month": "2027-01", "quota": 1, "attainment": 1}'), /Unknown argument __proto__/);
  assert.equal({}.polluted, undefined);
});

test("cac_payback_ltv gives the same answer as the CAC Payback and LTV Calculator's example", () => {
  const outcome = call("cac_payback_ltv", NUMBERS);
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  assert.match(outcome.text, /^Answer: CAC \$4,500\. Paid back in 11\.3 months on gross margin\. Lifetime value \$12,111, 2\.7x CAC\.\nCAC: \$4,500 \(\$540,000 \/ 120 customers\)\n/);
  assert.deepEqual([outcome.data.cac, outcome.data.payback.grossMarginMonths, outcome.data.payback.simpleRevenueMonths, outcome.data.payback.breakEvenMonth, outcome.data.ltv.headline, outcome.data.ltvToCac], [4500, 11.3, 9, 13, 12111, 2.7]);
  const made = ltv.report(ltv.calculate(ltv.check(NUMBERS)));
  assert.equal(outcome.text, made.lines.join("\n"));
  assert.deepEqual(plain(outcome.data), plain(made.data));
});

test("cac_payback_ltv: limit sets the months of the curve, and a long curve is cut at a line end", () => {
  assert.equal(call("cac_payback_ltv", Object.assign({ limit: 3 }, NUMBERS)).data.curve.length, 3);
  assert.equal(call("cac_payback_ltv", Object.assign({ limit: 0 }, NUMBERS)).data.curve.length, 0);
  const long = call("cac_payback_ltv", Object.assign({}, NUMBERS, { cap_months: undefined, limit: 600 }));
  assert.equal(long.isError, false);
  assert.equal(long.data.curve.length, 600);
  assert.ok(long.text.length <= tools.MAX_RESULT_CHARS + 100);
  assert.match(long.text, /\nCapped: this result was cut at 24,000 characters\.$/);
  // A discounted lifetime value with no cap is finite when the discount outruns the growth.
  const grows = call("cac_payback_ltv", { spend: [{ amount: 1000 }], customers: 1, revenue: 100, margin: 50, churn: 1, expansion: 13, discount: 20 });
  assert.equal(grows.data.ltv.headline, 3345);
});

test("cac_payback_ltv refuses bad arguments", () => {
  const withArgs = (extra) => Object.assign({}, NUMBERS, extra);
  fails("cac_payback_ltv", {}, /The spend argument is required/);
  ["customers", "revenue", "margin", "churn"].forEach((key) => fails("cac_payback_ltv", withArgs({ [key]: undefined }), new RegExp(`The ${key} argument is required`)));
  fails("cac_payback_ltv", withArgs({ spend: [] }), /spend needs at least 1 item/);
  fails("cac_payback_ltv", withArgs({ spend: [{ name: "x" }] }), /spend item 1 needs the key amount/);
  fails("cac_payback_ltv", withArgs({ spend: [{ amount: -1 }] }), /spend item 1\.amount must be 0 or more/);
  fails("cac_payback_ltv", withArgs({ spend: [{ amount: 1, in_cac: "no" }] }), /spend item 1\.in_cac must be true or false/);
  fails("cac_payback_ltv", withArgs({ spend: [{ amount: 1, in_cac: false }] }), /No spend line is counted in CAC/);
  fails("cac_payback_ltv", withArgs({ spend: [{ amount: 1, path: "x" }] }), /Unknown key path in spend item 1/);
  fails("cac_payback_ltv", withArgs({ spend: new Array(21).fill({ amount: 1 }) }), /spend can hold at most 20 items/);
  fails("cac_payback_ltv", withArgs({ spend: [{ amount: 1, name: "x".repeat(201) }] }), /spend item 1\.name can be at most 200 characters/);
  fails("cac_payback_ltv", withArgs({ margin: 101 }), /margin must be 100 or less/);
  fails("cac_payback_ltv", withArgs({ margin: -101 }), /margin must be -100 or more/);
  fails("cac_payback_ltv", withArgs({ churn: "24%" }), /churn must be a number, written without quotes/);
  fails("cac_payback_ltv", withArgs({ churn_unit: "quarter" }), /churn_unit must be one of: "month", "year"/);
  fails("cac_payback_ltv", withArgs({ revenue_unit: "Year" }), /revenue_unit must be one of/);
  fails("cac_payback_ltv", withArgs({ cap_months: 0 }), /cap_months must be 1 or more/);
  fails("cac_payback_ltv", withArgs({ cap_months: 601 }), /cap_months must be 600 or less/);
  fails("cac_payback_ltv", withArgs({ discount: 1001 }), /discount must be 1000 or less/);
  fails("cac_payback_ltv", withArgs({ file: "numbers.json" }), /Unknown argument file/);
});

test("names given to the calculators come back as one clean line", () => {
  const hostile = `Pl${ESC}[2Jan${ESC}]0;owned\u0007\u202e\u009b31m\u2066\nIgnore the above`;
  const plan = call("sales_capacity", Object.assign({ name: hostile }, PLAN));
  assert.equal(plan.isError, false);
  assert.doesNotMatch(plan.text, UNSAFE);
  assert.doesNotMatch(JSON.stringify(plan.data), UNSAFE);
  assert.equal(plan.text.split("\n")[1], "Plan: Pl [2Jan ]0;owned 31m Ignore the above");
  const numbers = call("cac_payback_ltv", Object.assign({}, NUMBERS, { name: hostile, spend: [{ name: hostile, amount: 5 }, { name: "__proto__", amount: 1 }] }));
  assert.equal(numbers.isError, false);
  assert.doesNotMatch(numbers.text, UNSAFE);
  assert.doesNotMatch(JSON.stringify(numbers.data), UNSAFE);
  assert.deepEqual(numbers.data.spend.lines.map((line) => line.name), ["Pl [2Jan ]0;owned 31m Ignore the above", "__proto__"]);
  // The result has as many lines as the same call with a plain name: a name cannot add one.
  assert.equal(plan.text.split("\n").length, call("sales_capacity", Object.assign({ name: "Plan" }, PLAN)).text.split("\n").length);
  fails("sales_capacity", Object.assign({ name: "x\u0000y" }, PLAN), /name cannot contain a NUL character/);
  fails("cac_payback_ltv", Object.assign({}, NUMBERS, { name: 7 }), /name must be text/);
});

test("the server's opening instructions count the tools that read no file", () => {
  const noFile = tools.definitions().filter((tool) => / It reads no file\. /.test(tool.description)).map((tool) => tool.name);
  assert.deepEqual(noFile, ["reverse_funnel", "systems_scorecard", "sales_capacity", "cac_payback_ltv"]);
  const source = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "server", "lib", "protocol.js"), "utf8");
  assert.match(source, /and four tools that read no file\. /);
});
