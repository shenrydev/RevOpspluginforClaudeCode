// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
// The math of the two calculators, sales capacity and CAC payback and LTV.
// The two math files are the same bytes in GTM Agent Skills and in the GTM
// MCP Server, and this test is the same in both below its first lines, so
// the same numbers always give the same answer in either one.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const CAPACITY_FILE = path.join(__dirname, "..", "..", "skills", "sales-capacity", "scripts", "capacity-plan.js");
const LTV_FILE = path.join(__dirname, "..", "..", "skills", "cac-payback-ltv", "scripts", "ltv-model.js");
const capacity = require(CAPACITY_FILE);
const ltv = require(LTV_FILE);
// SHA-256 of each file with its line ends as LF, so a checkout that changes them still matches.
const hashOf = (file) => crypto.createHash("sha256").update(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex");
const CAPACITY_HASH = "c57d8a4be066490108b780a8944208578659995fb2cec346a67361cdbcb9f997";
const LTV_HASH = "9dd93ec3b1fa7bb3b0f6fa4094ccfa1498efcf484db14c51a565c2033bf9d2f5";

// ---- Everything below this line is the same in both repositories. ----

const CAPACITY_EXAMPLE = {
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
const LTV_EXAMPLE = {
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

const planOf = (input, limit) => capacity.report(capacity.calculate(capacity.check(input)), limit);
const ltvOf = (input, limit) => ltv.report(ltv.calculate(ltv.check(input)), limit);
const withPlan = (changes) => Object.assign({}, CAPACITY_EXAMPLE, changes);
const withNumbers = (changes) => Object.assign({}, LTV_EXAMPLE, changes);

test("the two math files are the same bytes in GTM Agent Skills and in the GTM MCP Server", () => {
  assert.equal(hashOf(CAPACITY_FILE), CAPACITY_HASH);
  assert.equal(hashOf(LTV_FILE), LTV_HASH);
});

test("the two math files load nothing, read no clock and hold no state", () => {
  [CAPACITY_FILE, LTV_FILE].forEach((file) => {
    const code = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(code, /\brequire\b|\bimport\b|\bprocess\b|\bDate\b|Math\.random|\bfetch\b|\beval\b|Function\(/, file);
    assert.match(code, /^"use strict";$/m);
  });
  // The same input gives the same answer, and the input is left as it was.
  const input = JSON.parse(JSON.stringify(CAPACITY_EXAMPLE));
  assert.deepEqual(planOf(input), planOf(input));
  assert.deepEqual(input, CAPACITY_EXAMPLE);
  const numbers = JSON.parse(JSON.stringify(LTV_EXAMPLE));
  assert.deepEqual(ltvOf(numbers), ltvOf(numbers));
  assert.deepEqual(numbers, LTV_EXAMPLE);
});

test("sales capacity: the worked example gives the published answer", () => {
  const { lines, data } = planOf(CAPACITY_EXAMPLE);
  assert.equal(lines[0], "Answer: Short by $1,067,281. You need 3 more hires starting in Mar 2027 (2.64 before rounding up).");
  assert.equal(data.answer, "Short by $1,067,281. You need 3 more hires starting in Mar 2027 (2.64 before rounding up).");
  assert.deepEqual(data.period, { firstMonth: "2027-01", lastMonth: "2027-12", months: 12, label: "Jan 2027 to Dec 2027" });
  assert.deepEqual(
    [data.expectedBookings, data.onPlan, data.gapToTarget, data.overTarget, data.oneRampedRepAverageMonth, data.repsFirstMonth, data.repsLastMonth, data.averageRampedReps, data.repsExpectedToLeave, data.backfillsThatStart, data.moreHiresNeeded, data.moreHiresExact],
    [5732719, false, 1067281, 0, 55200, 8, 9.73, 8.59, 1.52, 1.1, 3, 2.64],
  );
  assert.deepEqual(data.byMonth.map((month) => month.expectedBookings), [276000, 343413, 473806, 406755, 474358, 597089, 406898, 364654, 572280, 519712, 571256, 726498]);
  assert.deepEqual(data.byMonth.map((month) => month.rampedReps), [6.25, 6.91, 7.8, 8.19, 8.59, 9.01, 9.21, 9.44, 9.42, 9.42, 9.41, 9.4]);
  assert.equal(data.byMonth[11].cumulativeBookings, 5732719);
  assert.equal(data.byMonth[11].targetLeft, 1067281);
  assert.deepEqual(data.groups.map((group) => [group.group, group.reps, group.bookings]), [
    ["Fully ramped today", 5, 3162594],
    ["Still ramping, started Nov 2026", 2, 1196348],
    ["Still ramping, started Dec 2026", 1, 560069],
    ["Planned hire, Feb 2027", 1, 459507],
    ["Planned hire, Apr 2027", 1, 354202],
  ]);
  assert.deepEqual(data.newHires.startIn, { month: "2027-03", label: "Mar 2027" });
  assert.equal(data.newHires.oneHireAdds, 404898);
  assert.deepEqual(data.newHires.lastStartThatStillAdds, { month: "2027-11", label: "Nov 2027" });
  assert.deepEqual(data.newHires.byStartMonth.map((entry) => [entry.label, entry.hiresNeeded, entry.hiresExact]), [
    ["Mar 2027", 3, 2.64],
    ["Apr 2027", 4, 3.01],
    ["May 2027", 4, 3.49],
    ["Jun 2027", 5, 4.16],
    ["Jul 2027", 6, 5.08],
    ["Aug 2027", 7, 6.7],
    ["Sep 2027", 11, 10.78],
    ["Oct 2027", 21, 20.27],
    ["Nov 2027", 56, 55.94],
    ["Dec 2027", null, null],
  ]);
  assert.deepEqual(data.newHires.latestStarts, [
    { firstHire: 1, lastHire: 2, month: "2027-03", label: "Mar 2027" },
    { firstHire: 3, lastHire: 3, month: "2027-05", label: "May 2027" },
  ]);
  assert.ok(lines.includes("  Hires 1 to 2: Mar 2027") && lines.includes("  Hire 3: May 2027"));
  assert.ok(lines.includes("Dec 2027                                $0  Too late, adds nothing"));
});

test("sales capacity: the hires found really close the gap, and one fewer does not", () => {
  const base = capacity.calculate(capacity.check(CAPACITY_EXAMPLE));
  const starts = (rows) => capacity.calculate(capacity.check(withPlan({ planned_hires: CAPACITY_EXAMPLE.planned_hires.concat(rows) })));
  const closed = starts([{ start: "2027-03", reps: 2 }, { start: "2027-05", reps: 1 }]);
  assert.equal(closed.short, false);
  assert.ok(closed.total >= 6800000);
  // One of the three a month later than its latest start, and the gap is open again.
  assert.equal(starts([{ start: "2027-03", reps: 2 }, { start: "2027-06", reps: 1 }]).short, true);
  assert.equal(starts([{ start: "2027-03", reps: 2 }]).short, true);
  assert.ok(Math.abs(base.gap - (6800000 - base.total)) < 1e-6);
});

test("sales capacity: a gap under half a currency unit counts as on plan", () => {
  // One ramped rep at a quota of 120,000 and 100% books exactly 120,000 in twelve months.
  const flat = { first_month: "2027-01", quota: 120000, attainment: 100, ramped_reps: 1 };
  assert.equal(capacity.calculate(capacity.check(flat)).total, 120000);
  const under = planOf(Object.assign({ target: 120000.4 }, flat));
  assert.equal(under.data.onPlan, true);
  assert.equal(under.data.gapToTarget, 0);
  assert.equal(under.data.moreHiresNeeded, 0);
  assert.equal(under.data.newHires, null);
  assert.equal(under.lines[0], "Answer: On plan. Expected bookings of $120,000 meet the target. No more hires are needed.");
  // A cent short is on plan too. It used to be called a gap and ask for a hire.
  assert.equal(planOf(Object.assign({ target: 120000.01 }, flat)).data.onPlan, true);
  const half = planOf(Object.assign({ target: 120000.5 }, flat));
  assert.equal(half.data.onPlan, false);
  assert.equal(half.data.moreHiresNeeded, 1);
  const over = planOf(Object.assign({ target: 100000 }, flat));
  assert.equal(over.lines[0], "Answer: On plan. Expected bookings of $120,000 are $20,000 over the target. No more hires are needed.");
  assert.equal(over.data.overTarget, 20000);
});

test("sales capacity: ramp, attrition, backfill and seasonality each do what the rules say", () => {
  const flat = { first_month: "2027-01", months: 3, quota: 120000, attainment: 50 };
  // 2 reps who start in the first month at 0%, 50%, then 100%: 0 + 1 + 2 ramped reps at 5,000 a month.
  const ramp = planOf(Object.assign({ planned_hires: [{ start: "2027-01", reps: 2 }], ramp: [0, 50] }, flat)).data;
  assert.deepEqual(ramp.byMonth.map((month) => [month.reps, month.rampedReps, month.expectedBookings]), [[2, 0, 0], [2, 1, 5000], [2, 2, 10000]]);
  // 12% a year is 1% of the starting ten each month. Leavers work through the month.
  const leave = planOf(Object.assign({ ramped_reps: 10, attrition: 12 }, flat)).data;
  assert.deepEqual(leave.byMonth.map((month) => month.reps), [10, 9.9, 9.8]);
  assert.equal(leave.repsExpectedToLeave, 0.3);
  assert.equal(leave.backfillsThatStart, 0);
  // With no gap before a backfill, the seat is filled the next month by a rep at the first ramp month.
  const refill = planOf(Object.assign({ ramped_reps: 10, attrition: 12, backfill_months: 0, ramp: [0] }, flat)).data;
  assert.deepEqual(refill.byMonth.map((month) => month.reps), [10, 10, 10]);
  assert.deepEqual(refill.byMonth.map((month) => month.rampedReps), [10, 9.9, 9.9]);
  assert.equal(refill.backfillsThatStart, 0.2);
  // Weights of 1, 2 and 3 with nine months of zero average 0.5, so the factors are 2, 4 and 6.
  const season = planOf(Object.assign({ ramped_reps: 1, seasonality: [1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, flat)).data;
  assert.deepEqual(season.byMonth.map((month) => month.expectedBookings), [10000, 20000, 30000]);
  // A period that starts in November runs into the next year's weights.
  const wrap = planOf({ first_month: "2026-11", months: 4, quota: 120000, attainment: 100, ramped_reps: 1, seasonality: [2, 2, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0] }).data;
  assert.deepEqual(wrap.byMonth.map((month) => [month.month, month.expectedBookings]), [["2026-11", 0], ["2026-12", 0], ["2027-01", 20000], ["2027-02", 20000]]);
  // Non-selling time takes its share off every month.
  assert.equal(planOf(Object.assign({ ramped_reps: 1, non_selling: 20 }, flat)).data.oneRampedRepAverageMonth, 4000);
});

test("sales capacity: says when no hire can help, and when nothing is asked", () => {
  const late = planOf({ first_month: "2027-01", months: 3, target: 1000000, quota: 120000, attainment: 100, ramped_reps: 1, ramp: [0, 0, 0] });
  assert.match(late.lines[0], /^Answer: Short by \$970,000\. With these inputs a new hire books nothing in this period/);
  assert.equal(late.data.newHires.noHireBooksAnything, true);
  assert.equal(late.data.moreHiresNeeded, null);
  const after = planOf({ first_month: "2027-01", months: 3, target: 1000000, quota: 120000, attainment: 100, ramped_reps: 1, earliest_hire: "2027-06" });
  assert.equal(after.lines[0], "Answer: Short by $970,000. It is too late in this period for a new hire to help: the earliest a new hire can start is after Mar 2027.");
  assert.equal(after.data.newHires.tooLateToHelp, true);
  const lastMonth = planOf({ first_month: "2027-01", months: 3, target: 1000000, quota: 120000, attainment: 100, ramped_reps: 1, ramp: [0], earliest_hire: "2027-03" });
  assert.equal(lastMonth.lines[0], "Answer: Short by $970,000. It is too late in this period for a new hire to help: one who starts in Mar 2027 or later books nothing before the end of Mar 2027.");
  const none = planOf({ first_month: "2027-01", quota: 120000, attainment: 100, ramped_reps: 2 });
  assert.equal(none.lines[0], "Answer: Expected bookings for Jan 2027 to Dec 2027 are $240,000. Give a target to see the gap.");
  assert.deepEqual([none.data.onPlan, none.data.gapToTarget, none.data.moreHiresNeeded, none.data.newHires], [null, null, null, null]);
  // A planned hire after the period adds nothing and is said to.
  const outside = planOf({ first_month: "2027-01", months: 2, quota: 120000, attainment: 100, planned_hires: [{ start: "2027-06", reps: 3 }] });
  assert.equal(outside.data.expectedBookings, 0);
  assert.ok(outside.lines.includes("1 group starts after Feb 2027, so it adds nothing in this period."));
  // The list of start months can be capped, and the cap is said.
  const capped = planOf(CAPACITY_EXAMPLE, 2);
  assert.equal(capped.data.newHires.byStartMonth.length, 2);
  assert.equal(capped.data.newHires.startMonthsNotShown, 8);
  assert.ok(capped.lines.includes("Capped: 8 more start months are not shown."));
});

test("sales capacity: other currencies change the sign and nothing else", () => {
  const usd = planOf(CAPACITY_EXAMPLE);
  const signs = { EUR: "\u20ac", GBP: "\u00a3", CAD: "CA$", AUD: "A$" };
  Object.keys(signs).forEach((code) => {
    const other = planOf(withPlan({ currency: code }));
    assert.equal(other.lines[0], `Answer: Short by ${signs[code]}1,067,281. You need 3 more hires starting in Mar 2027 (2.64 before rounding up).`);
    assert.deepEqual(Object.assign({}, other.data, { currency: "USD", answer: usd.data.answer }), usd.data);
  });
});

test("sales capacity: a wrong number is refused with a plain message", () => {
  const refused = (changes, pattern) => assert.throws(() => capacity.check(withPlan(changes)), (error) => error instanceof capacity.PlanError && pattern.test(error.message), JSON.stringify(changes));
  refused({ first_month: undefined }, /The first month of the period is needed/);
  refused({ first_month: "2027-13" }, /The first month of the period must be a month written as YYYY-MM/);
  refused({ first_month: "1989-12" }, /from 1990-01 to 2100-12/);
  refused({ first_month: "2100-06", months: 12 }, /The period must end by 2100-12/);
  refused({ quota: undefined }, /The quota is needed/);
  refused({ quota: -1 }, /The quota must be a number from 0 to/);
  refused({ quota: "900000" }, /The quota must be a number/);
  refused({ quota: Infinity }, /The quota must be a number/);
  refused({ attainment: null }, /The attainment is needed/);
  refused({ attainment: 1001 }, /The attainment must be a percent from 0 to 1,000/);
  refused({ months: 0 }, /The number of months must be a whole number from 1 to 36/);
  refused({ months: 37 }, /from 1 to 36/);
  refused({ months: 1.5 }, /whole number/);
  refused({ target: NaN }, /The target must be a number/);
  refused({ ramp: "0,50" }, /The ramp must be a list of percents/);
  refused({ ramp: [0, 101] }, /Ramp month 2 must be a percent from 0 to 100/);
  refused({ ramp: new Array(37).fill(50) }, /at most 36 months/);
  refused({ non_selling: 101 }, /The non-selling time must be a percent from 0 to 100/);
  refused({ seasonality: [1, 2, 3] }, /must be twelve weights/);
  refused({ seasonality: new Array(12).fill(0) }, /cannot all be 0/);
  refused({ seasonality: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1] }, /Seasonality weight 12 must be a number from 0 to/);
  refused({ ramped_reps: -1 }, /The ramped reps must be a number from 0 to 100,000/);
  refused({ ramping: {} }, /Ramping must be a list of rows/);
  refused({ ramping: [{ start: "2026-11", reps: 0 }] }, /The reps of ramping row 1 must be a number above 0/);
  refused({ ramping: [{ start: "Nov 2026", reps: 1 }] }, /The start month of ramping row 1 must be a month written as YYYY-MM/);
  refused({ planned_hires: [{ start: "2027-02", reps: 1 }, null] }, /Planned hires row 2 must have a start month and a number of reps/);
  refused({ planned_hires: new Array(31).fill({ start: "2027-02", reps: 1 }) }, /at most 30 rows/);
  refused({ attrition: 101 }, /The attrition must be a percent from 0 to 100 a year/);
  refused({ backfill_months: 1.5 }, /The months to backfill must be a whole number from 0 to 36/);
  refused({ earliest_hire: "soon" }, /The earliest hire month must be a month written as YYYY-MM/);
  refused({ currency: "usd" }, /The currency must be one of USD, EUR, GBP, CAD, AUD/);
  refused({ name: 7 }, /The name must be text/);
  refused({ out: "x.csv" }, /The plan has a key that is not allowed: "out"/);
  refused({ ramping: [{ start: "2026-11", reps: 1, file: "x" }] }, /Ramping row 1 has a key that is not allowed: "file"/);
  [null, undefined, [], "x", 5].forEach((value) => assert.throws(() => capacity.check(value), capacity.PlanError));
  // A key named after a built-in property is refused by name, and changes nothing.
  assert.throws(() => capacity.check(JSON.parse('{"__proto__": {"polluted": 1}, "first_month": "2027-01", "quota": 1, "attainment": 1}')), /key that is not allowed: "__proto__"/);
  assert.equal({}.polluted, undefined);
});

test("sales capacity: a name is one clean line, and extreme numbers still give finite text", () => {
  const named = planOf(withPlan({ name: `  Pl\u001b[31man\u202e\n two\u0007 ${"x".repeat(100)}` }));
  assert.equal(named.data.name.length, 60);
  assert.ok(named.data.name.startsWith("Pl [31man two x"));
  assert.doesNotMatch(named.lines.join("\n"), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  const huge = planOf({ first_month: "2027-01", months: 36, target: 1e12, quota: 1e12, attainment: 1000, ramped_reps: 100000, attrition: 100, backfill_months: 0, ramp: new Array(36).fill(0) });
  assert.doesNotMatch(huge.lines.join("\n"), /NaN|Infinity|undefined|e\+/);
  JSON.stringify(huge.data, (key, value) => {
    if (typeof value === "number") assert.ok(Number.isFinite(value), key);
    return value;
  });
  const zero = planOf({ first_month: "2027-01", target: 100, quota: 0, attainment: 0 });
  assert.match(zero.lines[0], /a new hire books nothing in this period/);
  assert.doesNotMatch(zero.lines.join("\n"), /NaN|Infinity|undefined/);
});

test("CAC payback and LTV: the worked example gives the published answer", () => {
  const { lines, data } = ltvOf(LTV_EXAMPLE);
  assert.equal(lines[0], "Answer: CAC $4,500. Paid back in 11.3 months on gross margin. Lifetime value $12,111, 2.7x CAC.");
  assert.equal(data.answer, "CAC $4,500. Paid back in 11.3 months on gross margin. Lifetime value $12,111, 2.7x CAC.");
  assert.equal(data.cac, 4500);
  assert.deepEqual([data.spend.linesCounted, data.spend.counted, data.spend.leftOut, data.spend.total, data.spend.cacWithEveryLine], [4, 540000, 60000, 600000, 5000]);
  assert.equal(data.marginEachMonth, 400);
  assert.deepEqual(data.churn, { percent: 24, unit: "year", monthlyPercent: 2.26, yearlyPercent: 24, dividedByTwelvePercent: 2 });
  assert.deepEqual(data.expansion, { percentAYear: 5, monthlyPercent: 0.41 });
  assert.deepEqual(data.discount, { percentAYear: 10, monthlyPercent: 0.8 });
  assert.deepEqual([data.payback.grossMarginMonths, data.payback.simpleRevenueMonths, data.payback.breakEvenMonth, data.payback.grossMarginPastCap], [11.3, 9, 13, false]);
  assert.deepEqual(data.lifetimeMonths, { headline: 33, notCapped: 44.2, capped: 33, reason: null });
  assert.deepEqual(data.ltv.variants.map((variant) => [variant.kind, variant.ltv, variant.ltvToCac, variant.headline]), [
    ["uncapped", 21473, 4.8, false],
    ["capped", 14524, 3.2, false],
    ["discounted", 12111, 2.7, true],
  ]);
  assert.deepEqual([data.ltv.headline, data.ltv.headlineKind, data.ltvToCac], [12111, "discounted", 2.7]);
  assert.deepEqual(data.curve.slice(0, 3).map((row) => [row.month, row.marginInTheMonth, row.addedUp, row.cacEarnedBack]), [[1, 400, 400, false], [2, 392.55, 792.55, false], [3, 385.24, 1178, false]]);
  assert.deepEqual([data.curve[11].addedUp, data.curve[11].cacEarnedBack, data.curve[12].addedUp, data.curve[12].cacEarnedBack], [4338, false, 4657, true]);
  assert.equal(data.curve.length, 24);
  assert.equal(data.curveMonthsNotShown, 36);
  assert.equal(ltvOf(LTV_EXAMPLE, 600).data.curve[59].addedUp, 14524);
  assert.ok(lines.includes("  Monthly churn = 1 - (1 - 24%)^(1/12) = 2.26%. Dividing by 12 would give 2%, which is not the same thing."));
});

test("CAC payback and LTV: a discounted lifetime value with no cap is finite whenever each discounted month is worth less than the last", () => {
  // Churn 1% a month and expansion 13% a year: each month is worth more than
  // the one before, so the plain sum has no end. At 20% a year the discount
  // outruns it, so the discounted sum does.
  const grows = { spend: [{ amount: 1000 }], customers: 1, revenue: 100, margin: 50, churn: 1, expansion: 13 };
  const plain = ltvOf(grows);
  assert.equal(plain.data.ltv.headline, null);
  assert.match(plain.data.ltv.reason, /^Expansion is as large as churn or larger/);
  assert.match(plain.lines[0], /No finite lifetime value\. Expansion is as large as churn or larger/);
  const discounted = ltvOf(Object.assign({ discount: 20 }, grows));
  const keep = 0.99 * Math.pow(1.13, 1 / 12);
  const kept = keep / Math.pow(1.2, 1 / 12);
  assert.ok(keep > 1 && kept < 1);
  assert.equal(discounted.data.ltv.headline, Math.round(50 / (1 - kept)));
  assert.equal(discounted.data.ltv.headline, 3345);
  assert.equal(discounted.data.ltv.headlineKind, "discounted");
  assert.equal(discounted.data.ltvToCac, 3.3);
  assert.deepEqual(discounted.data.ltv.variants.map((variant) => [variant.kind, variant.ltv]), [["uncapped", null], ["discounted", 3345]]);
  assert.equal(discounted.lines[0], "Answer: CAC $1,000. Paid back in 20 months on gross margin. Lifetime value $3,345, 3.3x CAC.");
  // A discount too small to outrun the growth still has no end, and says so.
  const small = ltvOf(Object.assign({}, grows, { expansion: 20, discount: 1 }));
  assert.equal(small.data.ltv.headline, null);
  assert.match(small.data.ltv.reason, /^Expansion is as large as churn and the discount rate together, or larger/);
  // Zero churn and no growth: any discount above zero gives a figure, and zero gives none.
  const flat = { spend: [{ amount: 1000 }], customers: 1, revenue: 100, margin: 50, churn: 0 };
  assert.equal(ltvOf(Object.assign({ discount: 12 }, flat)).data.ltv.headline, Math.round(50 / (1 - 1 / Math.pow(1.12, 1 / 12))));
  assert.match(ltvOf(Object.assign({ discount: 0 }, flat)).data.ltv.reason, /^Churn is zero, so the lifetime has no end/);
  // The closed form agrees with adding the months up one at a time.
  let sum = 0;
  for (let month = 0; month < 5000; month++) sum += 50 * Math.pow(kept, month);
  assert.ok(Math.abs(sum - 50 / (1 - kept)) < 1e-6);
});

test("CAC payback and LTV: the headline uses every input given, and each definition is the stated arithmetic", () => {
  const base = { spend: [{ amount: 12000 }], customers: 10, revenue: 200, margin: 50, churn: 5 };
  const plain = ltvOf(base).data;
  // CAC 1,200. Margin 100 a month. Payback 12 months. Lifetime 1 / 5% = 20 months. LTV 100 / 5% = 2,000.
  assert.deepEqual([plain.cac, plain.marginEachMonth, plain.payback.grossMarginMonths, plain.payback.simpleRevenueMonths, plain.lifetimeMonths.headline, plain.ltv.headline, plain.ltv.headlineKind, plain.ltvToCac], [1200, 100, 12, 6, 20, 2000, "uncapped", 1.7]);
  assert.equal(plain.churn.yearlyPercent, 45.96);
  // The curve counts churn, so it breaks even later than the payback that ignores it.
  assert.equal(plain.payback.breakEvenMonth, 18);
  const capped = ltvOf(Object.assign({ cap_months: 12 }, base)).data;
  const twelve = (1 - Math.pow(0.95, 12)) / 0.05;
  assert.deepEqual([capped.ltv.headlineKind, capped.ltv.headline, capped.lifetimeMonths.headline], ["capped", Math.round(100 * twelve * 100) / 100, Math.round(twelve * 10) / 10]);
  assert.equal(capped.payback.breakEvenMonth, null);
  assert.equal(capped.payback.breakEvenReason, "Not reached within the cap of 12 months.");
  const short = ltvOf(Object.assign({ cap_months: 6 }, base));
  assert.equal(short.data.payback.grossMarginPastCap, true);
  assert.equal(short.lines[0], "Answer: CAC $1,200. Not paid back on gross margin within the cap of 6 months. Lifetime value $529.82, 0.4x CAC.");
  // Revenue for a year is divided by 12, and yearly churn is compounded, not divided.
  const yearly = ltvOf({ spend: [{ amount: 12000 }], customers: 10, revenue: 2400, revenue_unit: "year", margin: 50, churn: 45.96, churn_unit: "year" }).data;
  assert.deepEqual([yearly.revenue.eachMonth, yearly.marginEachMonth, yearly.churn.monthlyPercent, yearly.churn.dividedByTwelvePercent], [200, 100, 5, 3.83]);
  assert.ok(Math.abs(ltv.monthlyChurn(0.24) - (1 - Math.pow(0.76, 1 / 12))) < 1e-15);
  assert.ok(Math.abs(ltv.annualChurn(ltv.monthlyChurn(0.24)) - 0.24) < 1e-12);
  assert.equal(ltv.geometric(1, 7), 7);
  assert.equal(ltv.geometric(0.5, 3), 1.75);
});

test("CAC payback and LTV: what cannot be worked out is null and comes with its reason", () => {
  const base = { spend: [{ amount: 1000 }], customers: 10, revenue: 100, margin: 50, churn: 5 };
  const none = ltvOf(Object.assign({}, base, { customers: 0 }));
  assert.equal(none.data.cac, null);
  assert.equal(none.lines[0], "Answer: No CAC. No customers were won, so there is nothing to divide the spend by. Lifetime value $1,000.");
  assert.deepEqual([none.data.ltvToCac, none.data.payback.grossMarginMonths, none.data.payback.breakEvenMonth, none.data.spend.cacWithEveryLine], [null, null, null, null]);
  const loss = ltvOf(Object.assign({}, base, { margin: -20 }));
  assert.match(loss.lines[0], /^Answer: CAC \$100\. Never paid back: margin from one account is zero or below, so the cost is never earned back\. Lifetime value -\$400, -4\.0x CAC\.$/);
  assert.equal(loss.data.payback.grossMarginMonths, null);
  assert.equal(loss.data.payback.simpleRevenueMonths, 1);
  const free = ltvOf(Object.assign({}, base, { spend: [{ amount: 0 }] }));
  assert.deepEqual([free.data.cac, free.data.payback.grossMarginMonths, free.data.payback.breakEvenMonth, free.data.ltvToCac, free.data.ltvToCacReason], [0, 0, 0, null, "CAC is zero, so there is no ratio."]);
  const forever = ltvOf(Object.assign({}, base, { churn: 0 }));
  assert.equal(forever.data.lifetimeMonths.headline, null);
  assert.match(forever.lines.join("\n"), /Expected lifetime: no end\. Churn is zero/);
  assert.equal(forever.data.ltv.headline, null);
  const all = ltvOf(Object.assign({}, base, { churn: 100 }));
  assert.deepEqual([all.data.lifetimeMonths.headline, all.data.ltv.headline], [1, 50]);
  const nothing = ltvOf(Object.assign({}, base, { revenue: 0 }));
  assert.equal(nothing.data.payback.simpleRevenueReason, "Revenue from one account is zero, so the cost is never earned back.");
  [none, loss, free, forever, all, nothing].forEach((made) => assert.doesNotMatch(made.lines.join("\n"), /NaN|Infinity|undefined|null/));
});

test("CAC payback and LTV: a wrong number is refused with a plain message", () => {
  const refused = (changes, pattern) => assert.throws(() => ltv.check(withNumbers(changes)), (error) => error instanceof ltv.ModelError && pattern.test(error.message), JSON.stringify(changes));
  refused({ spend: undefined }, /The spend is needed/);
  refused({ spend: [] }, /The spend is needed/);
  refused({ spend: "540000" }, /The spend is needed/);
  refused({ spend: new Array(21).fill({ amount: 1 }) }, /at most 20 lines/);
  refused({ spend: [{ name: "x" }] }, /The amount of spend line 1 must be a number from 0 to/);
  refused({ spend: [{ amount: -1 }] }, /The amount of spend line 1 must be a number/);
  refused({ spend: [{ amount: "5" }] }, /The amount of spend line 1 must be a number/);
  refused({ spend: [{ amount: 5, in_cac: "no" }] }, /Spend line 1: in_cac must be true or false/);
  refused({ spend: [{ amount: 5, name: 7 }] }, /Spend line 1: the name must be text/);
  refused({ spend: [{ amount: 5, in_cac: false }] }, /No spend line is counted in CAC/);
  refused({ spend: [{ amount: 5 }, 7] }, /Spend line 2 must have an amount/);
  refused({ spend: [{ amount: 5, path: "x" }] }, /Spend line 1 has a key that is not allowed: "path"/);
  refused({ customers: undefined }, /The new customers won in the period are needed/);
  refused({ customers: -1 }, /The new customers must be a number from 0 to 1,000,000,000/);
  refused({ revenue: null }, /The average revenue from one account is needed/);
  refused({ revenue: 1e13 }, /The revenue from one account must be a number/);
  refused({ revenue_unit: "quarter" }, /The revenue unit must be month or year/);
  refused({ margin: undefined }, /The gross margin is needed/);
  refused({ margin: 101 }, /The gross margin must be a percent from -100 to 100/);
  refused({ margin: -101 }, /from -100 to 100/);
  refused({ churn: undefined }, /The churn is needed/);
  refused({ churn: 101 }, /The churn must be a percent from 0 to 100/);
  refused({ churn_unit: "Year" }, /The churn unit must be month or year/);
  refused({ expansion: -1 }, /The expansion must be a percent from 0 to 1,000 a year/);
  refused({ discount: 1001 }, /The discount rate must be a percent from 0 to 1,000 a year/);
  refused({ cap_months: 0 }, /The cap on lifetime must be a whole number of months from 1 to 600/);
  refused({ cap_months: 601 }, /from 1 to 600/);
  refused({ cap_months: 12.5 }, /whole number of months/);
  refused({ currency: "JPY" }, /The currency must be one of USD, EUR, GBP, CAD, AUD/);
  refused({ name: {} }, /The name must be text/);
  refused({ force: true }, /The set of numbers has a key that is not allowed: "force"/);
  [null, undefined, [], "x", 5].forEach((value) => assert.throws(() => ltv.check(value), ltv.ModelError));
  assert.throws(() => ltv.check(JSON.parse('{"__proto__": {"polluted": 1}, "spend": [{"amount": 1}], "customers": 1, "revenue": 1, "margin": 1, "churn": 1}')), /key that is not allowed: "__proto__"/);
  assert.equal({}.polluted, undefined);
});

test("CAC payback and LTV: names are one clean line, and extreme numbers are never written in exponent form", () => {
  const named = ltvOf(withNumbers({ name: `Nu\u001b[31mm\u202e\nbers ${"x".repeat(100)}`, spend: [{ name: `Pa\u001b]0;x\u0007id\u2066 ${"y".repeat(100)}`, amount: 5 }, { amount: 7 }] }));
  assert.equal(named.data.name.length, 60);
  assert.equal(named.data.spend.lines[0].name.length, 40);
  assert.equal(named.data.spend.lines[1].name, "Line 2");
  assert.doesNotMatch(named.lines.join("\n"), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
  const huge = ltvOf({ spend: [{ amount: 1e12 }], customers: 1, revenue: 1e12, margin: 100, churn: 0, expansion: 1000, cap_months: 600 }, 600);
  const text = huge.lines.join("\n");
  assert.doesNotMatch(text, /NaN|Infinity|undefined|\de\+/);
  assert.match(text, /more than \$999,999,999,999,999,999,999/);
  JSON.stringify(huge.data, (key, value) => {
    if (typeof value === "number") assert.ok(Number.isFinite(value), key);
    return value;
  });
  // Other currencies change the sign and nothing else.
  assert.equal(ltvOf(withNumbers({ currency: "GBP" })).lines[0], "Answer: CAC \u00a34,500. Paid back in 11.3 months on gross margin. Lifetime value \u00a312,111, 2.7x CAC.");
});
