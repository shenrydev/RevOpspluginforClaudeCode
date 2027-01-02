// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
// The shared logic of sales commission, snapshot diff and the renewal
// calendar. The three files are the same bytes in GTM Agent Skills and in
// the GTM MCP Server, and this test is the same in both below its first
// lines, so the same input always gives the same answer in either one.
const path = require("node:path");

const COMMISSION_FILE = path.join(__dirname, "..", "..", "skills", "sales-commission", "scripts", "commission-plan.js");
const DIFF_FILE = path.join(__dirname, "..", "..", "skills", "snapshot-diff", "scripts", "export-diff.js");
const CALENDAR_FILE = path.join(__dirname, "..", "..", "skills", "renewal-calendar", "scripts", "renewal-calendar.js");
const COMMISSION_HASH = "1e5c853c8598d6be2f3f9b3f5c5d768d51947cb59bcd026f33e3c179a2864e87";
const DIFF_HASH = "798524bfd71ad4722f7c476b371cbbe5dccc339d80e7f07571bfa0ce639ef831";
const CALENDAR_HASH = "f87cdcc4d532d470cca7b83bc9a43c2c8f80a5ec523536db8ec194afd17a7b2c";

// ---- Everything below this line is the same in both repositories. ----

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");

const commission = require(COMMISSION_FILE);
const diff = require(DIFF_FILE);
const calendar = require(CALENDAR_FILE);
// SHA-256 of each file with its line ends as LF, so a checkout that changes them still matches.
const hashOf = (file) => crypto.createHash("sha256").update(fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n")).digest("hex");
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const ESC = "\u001b";

// The example of the Sales Commission Calculator. Every name and number is made up.
const PLAN = {
  name: "Q3 2027, made up",
  currency: "USD",
  period: "quarter",
  on_target_commission: 20000,
  tiers_pay: "marginal",
  tiers: [{ from: 0, multiplier: 1 }, { from: 100, multiplier: 1.5 }, { from: 150, multiplier: 2 }],
  threshold: 40,
  cap_percent: 200,
  reps: [
    { name: "Ana Okafor", quota: 300000 },
    { name: "Ben Castillo", quota: 300000, draw: 6000, draw_type: "recoverable" },
    { name: "Chidi Larsen", quota: 400000, on_target_commission: 26000 },
    { name: "Dana Whitfield", quota: 250000, draw: 5000, draw_type: "recoverable", balance: 3000 },
    { name: "Eli Novak", quota: 150000, draw: 8000, draw_type: "non-recoverable" },
  ],
};
const DEALS = {
  headers: ["rep", "amount", "date", "split", "deal"],
  rows: [
    ["Ana Okafor", "84000", "2027-07-08", "", "Alder Example Co"],
    ["Ana Okafor", "126500", "2027-07-29", "", "Birch Example Co"],
    ["Ana Okafor", "61333.33", "2027-08-17", "50", "Cedar Example Co"],
    ["Ana Okafor", "98000", "2027-09-21", "", "Dogwood Example Co"],
    ["Ben Castillo", "52000", "2027-07-15", "", "Elm Example Co"],
    ["Ben Castillo", "44000", "2027-09-02", "", "Fir Example Co"],
    ["Chidi Larsen", "310000", "2027-07-06", "", "Ginkgo Example Co"],
    ["Chidi Larsen", "225000", "2027-08-11", "", "Hazel Example Co"],
    ["Chidi Larsen", "225000", "2027-09-24", "", "Ivy Example Co"],
    ["Dana Whitfield", "61333.33", "2027-08-17", "50", "Cedar Example Co"],
    ["Dana Whitfield", "92000", "2027-07-20", "", "Juniper Example Co"],
    ["Dana Whitfield", "78500", "2027-08-30", "", "Koa Example Co"],
    ["Dana Whitfield", "-13500", "2027-09-09", "", "Clawback: Larch Example Co"],
    ["Eli Novak", "45000", "2027-09-16", "", "Maple Example Co"],
  ],
};
const DEAL_COLUMNS = { rep: 0, amount: 1, date: 2, split: 3, deal: 4 };
const withPlan = (changes) => Object.assign({}, PLAN, changes);
const payOf = (plan, deals, columns, limit) => commission.report(commission.calculate(commission.check(plan), commission.dealsFromTable(deals || DEALS, columns || DEAL_COLUMNS)), limit);
// One rep on a plan, with the deals given as plain amounts.
const one = (terms, amounts, rep) => {
  const plan = Object.assign({ reps: [Object.assign({ name: "Rep", quota: 100000 }, rep)] }, terms);
  return commission.report(commission.calculate(commission.check(plan), commission.dealsFromRows(amounts.map((amount) => ({ rep: "Rep", amount }))))).data;
};
const refusesPlan = (plan, pattern) => assert.throws(() => commission.check(plan), (error) => error instanceof commission.PlanError && pattern.test(error.message), String(pattern));

test("the three shared files are the same bytes in GTM Agent Skills and in the GTM MCP Server", () => {
  assert.equal(hashOf(COMMISSION_FILE), COMMISSION_HASH);
  assert.equal(hashOf(DIFF_FILE), DIFF_HASH);
  assert.equal(hashOf(CALENDAR_FILE), CALENDAR_HASH);
});

test("the three shared files load nothing, read no clock and hold no state", () => {
  [COMMISSION_FILE, DIFF_FILE, CALENDAR_FILE].forEach((file) => {
    const code = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(code, /\brequire\b|\bimport\b|\bprocess\b|\bDate\b|Math\.random|\bfetch\b|\beval\b|Function\(/, file);
    assert.match(code, /^"use strict";$/m);
  });
  const plan = JSON.parse(JSON.stringify(PLAN));
  const deals = JSON.parse(JSON.stringify(DEALS));
  assert.deepEqual(payOf(plan, deals), payOf(plan, deals));
  assert.deepEqual(plan, PLAN);
  assert.deepEqual(deals, DEALS);
});

// ---- Sales commission ----

test("sales commission: the example gives the Sales Commission Calculator's published figures, marginal and retroactive", () => {
  const { lines, data } = payOf(PLAN);
  assert.equal(lines[0], "Answer: Total payout $101,930 on $1,427,833.34 of bookings, about 7.14% of bookings. 5 reps, marginal tiers.");
  assert.equal(data.team.payout, 101930);
  assert.equal(data.team.bookings, 1427833.34);
  assert.deepEqual(data.team, {
    reps: 5,
    quota: 1400000,
    won: 1441333.34,
    clawedBack: 13500,
    bookings: 1427833.34,
    attainmentPercent: 101.99,
    commissionFromTheTiers: 117630,
    notPaid: 26700,
    notCharged: 0,
    commission: 90930,
    topUps: 14000,
    writtenOff: 8000,
    recovered: 3000,
    balanceBroughtForward: 3000,
    balanceCarriedForward: 6000,
    payout: 101930,
    costOfCommissionPercent: 7.14,
  });
  assert.deepEqual(data.reps.map((rep) => [rep.rep, rep.bookings, rep.commissionFromTheTiers, rep.commission, rep.payout, rep.balanceCarriedForward]), [
    ["Ana Okafor", 339166.67, 23916.67, 23916.67, 23916.67, 0],
    ["Ben Castillo", 96000, 6400, 0, 6000, 6000],
    ["Chidi Larsen", 760000, 66300, 52000, 52000, 0],
    ["Dana Whitfield", 187666.67, 15013.33, 15013.33, 12013.33, 0],
    ["Eli Novak", 45000, 6000, 0, 8000, 0],
  ]);
  assert.deepEqual(data.dealRows, { given: 14, counted: 14, leftOut: 0, forARepNotInThePlan: 0, datesNotKept: 0 });
  assert.ok(lines.includes("Columns used: rep (rep), amount (amount), split (split), date (date), deal (deal)"));

  const retro = payOf(withPlan({ tiers_pay: "retroactive" }));
  assert.equal(retro.lines[0], "Answer: Total payout $111,930 on $1,427,833.34 of bookings, about 7.84% of bookings. 5 reps, retroactive tiers.");
  assert.equal(retro.data.team.payout, 111930);
  // Only the rep past the first tier and under the cap is paid more: all bookings at 1.5 x.
  assert.deepEqual(retro.data.reps.map((rep) => rep.payout), [33916.67, 6000, 52000, 12013.33, 8000]);
  assert.deepEqual(retro.data.reps[0].bands, [{ tier: 2, from: null, to: null, bookings: 339166.67, multiplier: 1.5, ratePercent: 10, commission: 33916.67 }]);
});

test("sales commission: every band is the stated arithmetic, and the bands add up to the commission", () => {
  const { data, lines } = payOf(PLAN);
  assert.deepEqual(data.reps[2].bands, [
    { tier: 1, from: 0, to: 400000, bookings: 400000, multiplier: 1, ratePercent: 6.5, commission: 26000 },
    { tier: 2, from: 400000, to: 600000, bookings: 200000, multiplier: 1.5, ratePercent: 9.75, commission: 19500 },
    { tier: 3, from: 600000, to: null, bookings: 160000, multiplier: 2, ratePercent: 13, commission: 20800 },
  ]);
  data.reps.forEach((rep) => {
    const cents = rep.bands.reduce((sum, band) => sum + Math.round(band.commission * 100), 0);
    assert.equal(cents, Math.round(rep.commissionFromTheTiers * 100), rep.rep);
  });
  assert.ok(lines.some((line) => /^Ana Okafor +Tier 2: \$300,000 to \$450,000 +\$39,166\.67 +10% +\$39,166\.67 x \(\$20,000 \/ \$300,000\) x 1\.5 = \$3,916\.67 +\$3,916\.67$/.test(line)));
  assert.ok(lines.some((line) => /^Chidi Larsen +Cap +Commission is capped at \$52,000 +-\$14,300$/.test(line)));
  assert.ok(lines.some((line) => /^Ben Castillo +Below the threshold +32% is below 40%, so nothing is paid +-\$6,400$/.test(line)));
});

test("sales commission: a split credit and a band are each rounded once, a half away from zero", () => {
  assert.equal(commission.divRound(5n, 10n), 1n);
  assert.equal(commission.divRound(-5n, 10n), -1n);
  assert.equal(commission.divRound(4n, 10n), 0n);
  assert.equal(commission.divRound(-15n, 10n), -2n);
  assert.equal(commission.divRound(15n, -10n), -2n);
  // 61,333.33 at 50 percent is 30,666.665, which is credited as 30,666.67.
  const split = commission.dealsFromRows([{ rep: "Rep", amount: 61333.33, split: 50 }, { rep: "Rep", amount: -61333.33, split: 50 }]);
  assert.deepEqual(split.rows.map((row) => row.credit), [3066667n, -3066667n]);
  // 0.05 at 10 percent is half a cent, which is paid as one cent.
  assert.equal(one({ base_rate: 10 }, [0.05]).team.commission, 0.01);
  assert.equal(one({ base_rate: 10 }, [0.04]).team.commission, 0);
  // Two bands that each end on half a cent are each rounded, then added.
  const bands = one({ base_rate: 10, tiers_pay: "marginal", tiers: [{ from: 0, multiplier: 1 }, { from: 50, multiplier: 1 }] }, [0.1], { quota: 0.1 });
  assert.deepEqual(bands.reps[0].bands.map((band) => band.commission), [0.01, 0.01]);
  assert.equal(bands.team.commission, 0.02);
  assert.equal(one({ base_rate: 10 }, [0.1], { quota: 0.1 }).team.commission, 0.01);
});

test("sales commission: marginal and retroactive tiers differ only above the first tier", () => {
  const tiers = { on_target_commission: 10000, tiers: [{ from: 0, multiplier: 0.5 }, { from: 50, multiplier: 1 }, { from: 100, multiplier: 2 }] };
  const marginal = (amount) => one(Object.assign({ tiers_pay: "marginal" }, tiers), [amount]).team.commission;
  const retro = (amount) => one(Object.assign({ tiers_pay: "retroactive" }, tiers), [amount]).team.commission;
  assert.deepEqual([marginal(40000), retro(40000)], [2000, 2000]);
  // 50,000 at 0.5 x 10 percent, then 30,000 at 10 percent.
  assert.deepEqual([marginal(80000), retro(80000)], [5500, 8000]);
  // A tier is reached at its start exactly, and not one cent below it.
  assert.deepEqual([retro(49999.99), retro(50000)], [2500, 5000]);
  assert.deepEqual([marginal(100000), retro(100000)], [7500, 20000]);
  assert.deepEqual([marginal(120000), retro(120000)], [11500, 24000]);
  // The tier boundary is quota x the start, rounded to the cent.
  const odd = one({ base_rate: 10, tiers_pay: "marginal", tiers: [{ from: 0, multiplier: 1 }, { from: 33.33, multiplier: 2 }] }, [100], { quota: 100.01 });
  assert.equal(odd.reps[0].bands[0].to, 33.33);
});

test("sales commission: the threshold is a cliff and the cap cuts commission from the tiers", () => {
  const cliff = (amount) => one({ on_target_commission: 10000, threshold: 50 }, [amount]).reps[0];
  assert.deepEqual([cliff(49999.99).commission, cliff(49999.99).belowThreshold], [0, true]);
  assert.deepEqual([cliff(50000).commission, cliff(50000).belowThreshold], [5000, false]);
  assert.equal(cliff(49999.99).commissionFromTheTiers, 5000);
  const capped = one({ on_target_commission: 10000, cap_amount: 12000 }, [150000]).reps[0];
  assert.deepEqual([capped.commissionFromTheTiers, capped.capAt, capped.takenOffByTheCap, capped.commission], [15000, 12000, 3000, 12000]);
  const percent = one({ on_target_commission: 10000, cap_percent: 125 }, [150000]).reps[0];
  assert.deepEqual([percent.capAt, percent.commission], [12500, 12500]);
  // With a base rate, target commission is quota x the rate.
  const rate = one({ base_rate: 8, cap_percent: 50 }, [100000]).reps[0];
  assert.deepEqual([rate.targetCommission, rate.capAt, rate.commission], [8000, 4000, 4000]);
  assert.equal(one({ on_target_commission: 10000, cap_amount: 12000 }, [120000]).reps[0].takenOffByTheCap, 0);
});

test("sales commission: draws, balances and clawbacks settle the way the rules say", () => {
  const settle = (commissionCents, draw, type, opening) => {
    const made = commission.settle(commissionCents, draw, type, opening);
    return [made.payout, made.topUp, made.forgiven, made.recovered, made.closing];
  };
  // Commission below the draw: the draw is paid, and a recoverable top-up is owed.
  assert.deepEqual(settle(400n, 1000n, "recoverable", 0n), [1000n, 600n, 0n, 0n, 600n]);
  assert.deepEqual(settle(400n, 1000n, "non-recoverable", 0n), [1000n, 600n, 600n, 0n, 0n]);
  // Commission above the draw repays the balance from the part above the draw only.
  assert.deepEqual(settle(1500n, 1000n, "recoverable", 300n), [1200n, 0n, 0n, 300n, 0n]);
  assert.deepEqual(settle(1500n, 1000n, "recoverable", 900n), [1000n, 0n, 0n, 500n, 400n]);
  assert.deepEqual(settle(1000n, 1000n, "recoverable", 900n), [1000n, 0n, 0n, 0n, 900n]);
  // Commission below zero is never taken out of a payout. It is carried forward.
  assert.deepEqual(settle(-700n, 0n, "recoverable", 100n), [0n, 0n, 0n, 0n, 800n]);
  assert.deepEqual(settle(-700n, 1000n, "non-recoverable", 100n), [1000n, 1000n, 1000n, 0n, 800n]);

  // A clawback lowers bookings before the tiers are applied.
  const clawed = one({ on_target_commission: 10000, tiers_pay: "marginal", tiers: [{ from: 0, multiplier: 1 }, { from: 100, multiplier: 2 }] }, [110000, -20000]).reps[0];
  assert.deepEqual([clawed.won, clawed.clawedBack, clawed.bookings, clawed.commission], [110000, 20000, 90000, 9000]);
  // Bookings below zero are charged at the first tier's rate and owed, with nothing paid.
  const under = one({ on_target_commission: 10000, threshold: 40 }, [5000, -8000]).reps[0];
  assert.deepEqual([under.bookings, under.commission, under.payout, under.balanceCarriedForward], [-3000, 0, 0, 0]);
  const owed = one({ on_target_commission: 10000 }, [5000, -8000]).reps[0];
  assert.deepEqual([owed.commission, owed.payout, owed.commissionBelowZeroAddedToTheBalance, owed.balanceCarriedForward], [-300, 0, 300, 300]);
});

test("sales commission: deal rows are matched by name, and a row that cannot be used is left out and named", () => {
  const table = {
    headers: ["Owner", "Deal Value", "Share"],
    rows: [["ana okafor ", "$1,000.50", ""], ["ANA OKAFOR", "2,000", "25%"], ["", "50", ""], ["Ana Okafor", "", ""], ["Ana Okafor", "12.345", ""], ["Ana Okafor", "1e5", ""], ["Ana Okafor", "9999999999999999", ""], ["Ana Okafor", "10", "101"], ["Zed", "70", ""], ["zed", "-20", ""], ["Yan", "5", ""]],
  };
  const { data, lines } = payOf({ base_rate: 10, reps: [{ name: "Ana Okafor", quota: 1000 }] }, table, { rep: 0, amount: 1, split: 2 });
  assert.equal(data.reps[0].bookings, 1500.5);
  assert.deepEqual(data.dealRows, { given: 11, counted: 2, leftOut: 6, forARepNotInThePlan: 3, datesNotKept: 0 });
  assert.deepEqual(data.leftOut.list, [
    { row: 4, reason: "no rep" },
    { row: 5, reason: "no amount" },
    { row: 6, reason: "the amount has more than two decimal places" },
    { row: 7, reason: "the amount is not a number that can be read" },
    { row: 8, reason: "the amount is too large" },
    { row: 9, reason: "the split is not a percent from 0 to 100 with at most two decimal places" },
  ]);
  assert.deepEqual(data.notInThePlan, { rows: 3, credit: 55, names: ["Zed", "Yan"], namesNotShown: 0 });
  assert.ok(lines.includes("Columns used: Owner (rep), Deal Value (amount), Share (split)"));
  assert.ok(lines.includes("For a rep who is not in the plan: 3 deal rows, $55 of credit. They pay nothing here. Names: Zed, Yan."));
  assert.throws(() => commission.dealsFromTable(table, { rep: 0, amount: 0 }), /point at the same column/);
  assert.throws(() => commission.dealsFromTable(table, { rep: 0, amount: -1 }), /need a column for the rep and a column for the amount/);
  assert.throws(() => commission.dealsFromTable(table, { rep: 0, amount: 99 }), /need a column for the rep/);
});

test("sales commission: deal rows given as a list are strict, and at most 100", () => {
  const rows = (list) => () => commission.dealsFromRows(list);
  assert.equal(commission.dealsFromRows(new Array(100).fill({ rep: "A", amount: 1 })).rows.length, 100);
  assert.throws(rows(new Array(101).fill({ rep: "A", amount: 1 })), /At most 100 deal rows/);
  assert.throws(rows({}), /must be a list of rows/);
  assert.throws(rows([{ rep: "A" }]), /Deal row 1 needs an amount/);
  assert.throws(rows([{ amount: 1 }]), /Deal row 1 needs a rep/);
  assert.throws(rows([{ rep: "A", amount: "5" }]), /amount of deal row 1 must be a number/);
  assert.throws(rows([{ rep: "A", amount: 1.005 }]), /more than two decimal places/);
  assert.throws(rows([{ rep: "A", amount: 1e21 }]), /amount of deal row 1 must be a number from/);
  assert.throws(rows([{ rep: "A", amount: 1, split: 100.5 }]), /split of deal row 1/);
  assert.throws(rows([{ rep: "A", amount: 1, date: 7 }]), /the date must be text/);
  assert.throws(rows([{ rep: "A", amount: 1, file: "x" }]), /Deal row 1 has a key that is not allowed: "file"/);
  assert.throws(rows(JSON.parse('[{"rep": "A", "amount": 1, "__proto__": {"polluted": 1}}]')), /key that is not allowed: "__proto__"/);
  assert.equal({}.polluted, undefined);
});

test("sales commission: a wrong plan is refused with a plain message", () => {
  refusesPlan(null, /must be an object/);
  refusesPlan([], /must be an object/);
  refusesPlan({}, /needs reps/);
  refusesPlan(withPlan({ reps: [] }), /needs reps/);
  refusesPlan(withPlan({ reps: new Array(51).fill({ name: "A", quota: 1 }) }), /at most 50 reps/);
  refusesPlan(withPlan({ base_rate: 5 }), /on_target_commission or base_rate, not both/);
  refusesPlan({ reps: [{ name: "A", quota: 1 }] }, /Rep 1 has no on-target commission/);
  refusesPlan({ base_rate: 5, reps: [{ name: "A", quota: 1, on_target_commission: 5 }] }, /the plan pays a base rate/);
  refusesPlan(withPlan({ tiers_pay: undefined }), /tiers_pay is needed when there is more than one tier/);
  refusesPlan(withPlan({ tiers_pay: "both" }), /tiers_pay must be one of: marginal, retroactive/);
  refusesPlan(withPlan({ tiers: [] }), /at least one tier/);
  refusesPlan(withPlan({ tiers: new Array(7).fill({ from: 0, multiplier: 1 }) }), /at most 6 tiers/);
  refusesPlan(withPlan({ tiers: [{ from: 10, multiplier: 1 }] }), /Tier 1 must start at 0/);
  refusesPlan(withPlan({ tiers: [{ from: 0, multiplier: 1 }, { from: 0, multiplier: 2 }] }), /Tier 2 must start above the tier before it/);
  refusesPlan(withPlan({ tiers: [{ from: 0 }] }), /Tier 1 needs a multiplier/);
  refusesPlan(withPlan({ tiers: [{ from: 0, multiplier: 101 }] }), /multiplier of tier 1 must be a number from 0 to 100/);
  refusesPlan(withPlan({ tiers: [{ from: 0, multiplier: 1, rate: 5 }] }), /Tier 1 has a key that is not allowed: "rate"/);
  refusesPlan(withPlan({ threshold: 1001 }), /threshold must be a number from 0 to 1,000/);
  refusesPlan(withPlan({ threshold: "40" }), /threshold must be a number/);
  refusesPlan(withPlan({ cap_amount: 5 }), /cap_amount or cap_percent, not both/);
  refusesPlan(withPlan({ currency: "JPY" }), /currency must be one of: USD, EUR, GBP, CAD, AUD/);
  refusesPlan(withPlan({ period: "week" }), /period must be one of: month, quarter, year/);
  refusesPlan(withPlan({ on_target_commission: 20000.005 }), /more than two decimal places/);
  refusesPlan(withPlan({ on_target_commission: 1e13 }), /on-target commission must be a number from 0 to 1,000,000,000,000/);
  refusesPlan(withPlan({ on_target_commission: -1 }), /on-target commission must be a number from 0/);
  refusesPlan(withPlan({ reps: [{ name: "A" }] }), /Rep 1 needs a quota above zero/);
  refusesPlan(withPlan({ reps: [{ name: "A", quota: 0 }] }), /Rep 1 needs a quota above zero/);
  refusesPlan(withPlan({ reps: [{ name: "  ", quota: 1 }] }), /Rep 1 needs a name/);
  refusesPlan(withPlan({ reps: [{ name: 7, quota: 1 }] }), /Rep 1 needs a name, as text/);
  refusesPlan(withPlan({ reps: [{ name: "Ana", quota: 1 }, { name: "ANA", quota: 1 }] }), /Rep 2 has the same name as rep 1/);
  refusesPlan(withPlan({ reps: [{ name: "A", quota: 1, draw_type: "loan" }] }), /draw type of rep 1 must be one of: recoverable, non-recoverable/);
  refusesPlan(withPlan({ reps: [{ name: "A", quota: 1, path: "x" }] }), /Rep 1 has a key that is not allowed: "path"/);
  ["__proto__", "constructor", "toString", "out", "file", "path", "force", "include"].forEach((key) => refusesPlan(JSON.parse(`{"${key}": {"polluted": 1}, "base_rate": 5, "reps": [{"name": "A", "quota": 1}]}`), /The plan has a key that is not allowed/));
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(Object.prototype), []);
});

test("sales commission: names are one clean line, built-in names are only names, and other currencies change the sign alone", () => {
  const hostile = `Ev${ESC}[2Je${ESC}]0;owned\u0007\u202e\u009b31m\u2066 Mallory`;
  const plan = { name: hostile, base_rate: 10, reps: [{ name: hostile, quota: 100 }, { name: "__proto__", quota: 100 }, { name: "constructor", quota: 100, draw: 5 }, { name: "x".repeat(500), quota: 100 }] };
  const table = { headers: [hostile, "Amount"], rows: [[hostile, "100"], ["__proto__", "50"], ["constructor", "20"], ["toString", "7"], ["x".repeat(500), "1"], ["y".repeat(1024 * 1024), "3"]] };
  const { lines, data } = payOf(plan, table, { rep: 0, amount: 1 });
  lines.forEach((line) => assert.doesNotMatch(line, CONTROL));
  assert.ok(lines.join("\n").length < 20000);
  assert.deepEqual(data.reps.map((rep) => [rep.rep.length <= 40, rep.payout]), [[true, 10], [true, 5], [true, 5], [true, 0.1]]);
  assert.equal(data.reps[1].rep, "__proto__");
  assert.deepEqual(data.notInThePlan.names, ["toString", "y".repeat(40)]);
  assert.equal({}.polluted, undefined);
  const euro = payOf(withPlan({ currency: "EUR" }));
  assert.equal(euro.lines[0], "Answer: Total payout \u20ac101,930 on \u20ac1,427,833.34 of bookings, about 7.14% of bookings. 5 reps, marginal tiers.");
  assert.deepEqual(euro.data.team, payOf(PLAN).data.team);
  // The largest amounts that can be given exactly to the cent still give exact figures and plain text.
  const large = one({ base_rate: 100, tiers: [{ from: 0, multiplier: 50 }] }, [1000000000000], { quota: 1000000000000 });
  assert.equal(large.team.commission, 50000000000000);
  assert.doesNotMatch(JSON.stringify(large), /e\+|Infinity|NaN/);
  // Past 5,000,000,000,000,000 cents a plain number may no longer hold every cent, so the result is refused.
  assert.throws(() => one({ base_rate: 100, tiers: [{ from: 0, multiplier: 90 }] }, [1000000000000], { quota: 1000000000000 }), (error) => error instanceof commission.PlanError && /too large to give exactly/.test(error.message));
  assert.throws(() => one({ base_rate: 100, tiers: [{ from: 0, multiplier: 100 }] }, [1000000000000], { quota: 1000000000000 }), (error) => error instanceof commission.PlanError && /too large to give exactly/.test(error.message));
});

test("sales commission: the limit caps the tier arithmetic and says how many reps are not shown", () => {
  const made = payOf(PLAN, DEALS, DEAL_COLUMNS, 2);
  assert.ok(made.lines.includes("Capped: tier arithmetic for 3 more reps is not shown."));
  assert.equal(made.data.repsWithTierArithmeticNotShown, 3);
  assert.equal(made.data.reps.length, 5);
  assert.ok(!payOf(PLAN, DEALS, DEAL_COLUMNS, 0).lines.some((line) => line.startsWith("Commission by tier")));
});

// ---- Snapshot diff ----

const BEFORE = {
  headers: ["ID", "Name", "Stage", "Amount", "Modified"],
  rows: [["a1", "Alder", "Proposal", "100", "d1"], ["a2", "Birch", "Open", "200", "d1"], ["a3", "Cedar", "Open", "300", "d1"], ["a4", "Dogwood", "Open", "400", "d1"]],
};
const AFTER = {
  headers: ["Amount", "id", "name", "Stage", "Modified", "Next Step"],
  rows: [["100", "a1", "Alder", "Won", "d2", "x"], ["200", " a2 ", "Birch ", "Open", "d1", ""], ["350", "a3", "Cedar Co", "Open", "d2", ""], ["9", "a5", "Elm", "Open", "d2", ""], ["1", "a1", "Again", "Lost", "d3", ""], ["2", "", "No id", "Open", "d3", ""]],
};
const diffOf = (before, after, options, limit) => diff.report(diff.compare(before, after, Object.assign({ idBefore: 0, idAfter: 1 }, options)), limit);

test("snapshot diff: added, removed and changed records, with the cells that changed", () => {
  const { lines, data } = diffOf(BEFORE, AFTER, { ignore: ["modified"] });
  assert.deepEqual([data.added.records, data.removed.records, data.changed.records, data.unchanged], [1, 1, 2, 1]);
  assert.deepEqual(data.changed.list, [
    { id: "a1", rowBefore: 2, rowAfter: 2, cellsChanged: 1, cells: [{ column: "Stage", before: "Proposal", after: "Won" }], cellsNotShown: 0 },
    { id: "a3", rowBefore: 4, rowAfter: 4, cellsChanged: 2, cells: [{ column: "Amount", before: "300", after: "350" }, { column: "name", before: "Cedar", after: "Cedar Co" }], cellsNotShown: 0 },
  ]);
  assert.deepEqual(data.added.list, [{ id: "a5", row: 5, cells: ["9", "Elm", "Open"] }]);
  assert.deepEqual(data.removed.list, [{ id: "a4", row: 5, cells: ["Dogwood", "Open", "400"] }]);
  assert.deepEqual(data.changesByColumn, [{ column: "Amount", records: 1 }, { column: "name", records: 1 }, { column: "Stage", records: 1 }]);
  assert.deepEqual(data.comparedColumns, ["Amount", "name", "Stage"]);
  assert.deepEqual(data.onlyInTheNewerFile, ["Next Step"]);
  assert.deepEqual(data.leftOutAsAsked, ["Modified"]);
  assert.deepEqual(data.rowsWithNoId.newerFile, { rows: 1, rowNumbers: [7], rowNumbersNotShown: 0 });
  assert.deepEqual(data.rowsThatRepeatAnId.newerFile, { rows: 1, rowNumbers: [6], rowNumbersNotShown: 0 });
  assert.deepEqual(data.records, { olderFile: 4, newerFile: 4 });
  assert.ok(lines.includes("Columns used: id (record ID), ID (record ID in the older file)") || lines.includes("Columns used: id (record ID)"));
  assert.ok(lines.includes('    Stage: "Proposal" became "Won"'));
  assert.ok(lines.includes("Added: 1 (in the newer file only)"));
  // Without the ignore list, the date stamp counts as a change.
  assert.equal(diffOf(BEFORE, AFTER).data.changed.records, 2);
  assert.deepEqual(diffOf(BEFORE, AFTER).data.changesByColumn[0], { column: "Modified", records: 2 });
});

test("snapshot diff: every record is in exactly one group, and a file compared with itself has no differences", () => {
  const { data } = diffOf(BEFORE, AFTER);
  assert.equal(data.added.records + data.changed.records + data.unchanged, data.records.newerFile);
  assert.equal(data.removed.records + data.changed.records + data.unchanged, data.records.olderFile);
  const same = diff.report(diff.compare(BEFORE, BEFORE, { idBefore: 0, idAfter: 0 })).data;
  assert.deepEqual([same.added.records, same.removed.records, same.changed.records, same.unchanged], [0, 0, 0, 4]);
  // Swapping the two files swaps added with removed, and before with after.
  const back = diff.report(diff.compare(AFTER, BEFORE, { idBefore: 1, idAfter: 0 })).data;
  assert.deepEqual([back.added.records, back.removed.records, back.changed.records, back.unchanged], [data.removed.records, data.added.records, data.changed.records, data.unchanged]);
  assert.deepEqual(back.changed.list[0].cells.find((cell) => cell.column === "Stage"), { column: "Stage", before: "Won", after: "Proposal" });
});

test("snapshot diff: IDs are exact, cells are text, and an empty cell is shown as empty", () => {
  const before = { headers: ["ID", "Amount", "Note"], rows: [["a1", "1000", ""], ["A1", "5", "x"], ["a2", "7", "same"]] };
  const after = { headers: ["ID", "Amount", "Note"], rows: [["a1", "1,000", "new"], ["A1", "5", ""], ["a2", " 7 ", "same"]] };
  const { lines, data } = diffOf(before, after, { idAfter: 0 });
  assert.equal(data.changed.records, 2);
  assert.equal(data.unchanged, 1);
  assert.ok(lines.includes('    Amount: "1000" became "1,000"'));
  assert.ok(lines.includes('    Note: (empty) became "new"'));
  assert.ok(lines.includes('    Note: "x" became (empty)'));
  // A short row counts as empty cells, not as a mistake.
  const short = diffOf(before, { headers: ["ID", "Amount", "Note"], rows: [["a1"]] }, { idAfter: 0 });
  assert.deepEqual(short.data.changed.list[0].cells, [{ column: "Amount", before: "1000", after: "" }]);
});

test("snapshot diff: the lists are capped with counts, and nothing is lost from the counts", () => {
  const many = (count, value) => ({ headers: ["ID"].concat(Array.from({ length: 12 }, (unused, index) => `C${index}`)), rows: Array.from({ length: count }, (unused, index) => [`r${index}`].concat(new Array(12).fill(value))) });
  const { lines, data } = diffOf(many(40, "a"), many(25, "b"), { idAfter: 0 }, 3);
  assert.deepEqual([data.changed.records, data.changed.list.length, data.changed.notShown], [25, 3, 22]);
  assert.deepEqual([data.removed.records, data.removed.list.length, data.removed.notShown], [15, 3, 12]);
  assert.deepEqual([data.changed.list[0].cellsChanged, data.changed.list[0].cells.length, data.changed.list[0].cellsNotShown], [12, 8, 4]);
  assert.ok(lines.includes("Capped: 22 more changed records are not shown."));
  assert.ok(lines.includes("Capped: 12 more removed records are not shown."));
  assert.ok(lines.includes("    Capped: 4 more changed cells are not shown."));
  const none = diffOf(many(40, "a"), many(25, "b"), { idAfter: 0 }, 0);
  assert.equal(none.data.changed.list.length, 0);
  assert.ok(none.lines.includes("Capped: 25 more changed records are not shown."));
  // The default is ten of each kind.
  assert.equal(diffOf(many(40, "a"), many(25, "b"), { idAfter: 0 }).data.changed.list.length, 10);
});

test("snapshot diff: a wrong request is refused with a plain message", () => {
  const refuses = (options, pattern) => assert.throws(() => diff.compare(BEFORE, AFTER, options), (error) => error instanceof diff.DiffError && pattern.test(error.message), String(pattern));
  refuses({ idBefore: -1, idAfter: 1 }, /older file needs a record ID column/);
  refuses({ idBefore: 0, idAfter: 99 }, /newer file needs a record ID column/);
  refuses({ idBefore: 0 }, /newer file needs a record ID column/);
  refuses({ idBefore: 0, idAfter: 1, ignore: ["nope"] }, /no column called nope in either file/);
  refuses({ idBefore: 0, idAfter: 1, ignore: ["ID"] }, /ID is the record ID column/);
  refuses({ idBefore: 0, idAfter: 1, ignore: [" "] }, /has no name/);
  refuses({ idBefore: 0, idAfter: 1, ignore: "Stage" }, /must be a list of headers/);
  refuses({ idBefore: 0, idAfter: 1, ignore: new Array(51).fill("Stage") }, /At most 50 columns/);
});

test("snapshot diff: hostile cells and headers named after built-in properties are only text", () => {
  const big = "x".repeat(1024 * 1024);
  const hostile = `Ev${ESC}[2Je${ESC}]0;owned\u0007\u202e\u009b31m`;
  const before = { headers: ["__proto__", "constructor", "toString", hostile], rows: [["__proto__", "1", "a", "x"], ["constructor", "2", "b", "y"], ["valueOf", "3", "c", "z"], [hostile, "4", "d", "w"]] };
  const after = { headers: ["__proto__", "constructor", "toString", hostile], rows: [["__proto__", big, "a", hostile], ["constructor", "2", "b", "y"], ["hasOwnProperty", "3", "c", "z"], [hostile, "4", hostile, big]] };
  const { lines, data } = diff.report(diff.compare(before, after, { idBefore: 0, idAfter: 0 }));
  lines.forEach((line) => assert.doesNotMatch(line, CONTROL));
  assert.ok(lines.join("\n").length < 20000);
  assert.deepEqual(data.changed.list.map((entry) => entry.id.slice(0, 9)), ["__proto__", "Ev [2Je ]"]);
  assert.deepEqual(data.added.list.map((entry) => entry.id), ["hasOwnProperty"]);
  assert.deepEqual(data.removed.list.map((entry) => entry.id), ["valueOf"]);
  assert.equal(data.changed.list[0].cells[0].after.length, 40);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(Object.prototype), []);
});

// ---- Renewal calendar ----

const RENEWALS = {
  headers: ["Account", "Renewal Date", "ARR"],
  rows: [
    ["Alder", "2027-02-20", "48000"],
    ["Birch", "2027-03-05", "36,000"],
    ["Cedar", "3/31/2027", "$120,000.50"],
    ["Dogwood", "2027-02-15", ""],
    ["Elm", "2027-02-14", "100"],
    ["Fir", "2027-04-30 09:30", "TBD"],
    ["Ginkgo", "2027-05-01", "7"],
    ["Hazel", "", "9"],
    ["Ivy", "next spring", "9"],
    ["Juniper", "2027-02-30", "9"],
  ],
};
const calendarOf = (options, table, limit) => calendar.report(calendar.calendar(table || RENEWALS, Object.assign({ asOf: "2027-02-15", months: 3, columns: { account: 0, renewal: 1, amount: 2 } }, options)), limit);

test("renewal calendar: renewals by month for the window, with the rows left out counted by reason", () => {
  const { lines, data } = calendarOf();
  assert.deepEqual(data.window, { from: "2027-02-15", to: "2027-04-30", months: 3 });
  assert.deepEqual(data.byMonth, [
    { month: "2027-02", label: "Feb 2027", renewals: 2, amount: 48000 },
    { month: "2027-03", label: "Mar 2027", renewals: 2, amount: 156000.5 },
    { month: "2027-04", label: "Apr 2027", renewals: 1, amount: 0 },
  ]);
  assert.deepEqual([data.inTheWindow.rows, data.inTheWindow.amount, data.inTheWindow.withNoAmount, data.inTheWindow.withAnAmountNotRead], [5, 204000.5, 1, 1]);
  assert.deepEqual([data.beforeTheAsOfDate.rows, data.beforeTheAsOfDate.amount, data.afterTheWindow.rows, data.afterTheWindow.amount], [1, 100, 1, 7]);
  assert.deepEqual(data.noRenewalDate, { rows: 1, rowNumbers: [9], rowNumbersNotShown: 0 });
  assert.deepEqual(data.couldNotReadTheRenewalDate, { rows: 2, rowNumbers: [10, 11], rowNumbersNotShown: 0 });
  assert.equal(data.noticePeriod, null);
  assert.equal(lines[0], "Rows: 10 (5 in the window, 1 before the as-of date, 1 after the window, 1 with no renewal date, 2 with a renewal date that could not be read)");
  assert.ok(lines.includes("Columns used: Account (account), Renewal Date (renewal date), ARR (amount)"));
  assert.ok(lines.includes("Window: 2027-02-15 to 2027-04-30 (3 months, counting the month of the as-of date)"));
  assert.ok(lines.includes("Mar 2027         2  156,000.50"));
  assert.ok(!lines.some((line) => /notice/i.test(line) && !line.startsWith("A renewal is counted")), "no notice section without a notice period");
  // Every row is in exactly one place.
  assert.equal(data.inTheWindow.rows + data.beforeTheAsOfDate.rows + data.afterTheWindow.rows + data.noRenewalDate.rows + data.couldNotReadTheRenewalDate.rows, data.rows);
  assert.equal(data.byMonth.reduce((sum, month) => sum + month.renewals, 0), data.inTheWindow.rows);
  // Soonest first, with the days counted from the as-of date.
  assert.deepEqual(data.inTheWindow.list.map((row) => [row.row, row.renewalDate, row.daysFromAsOf, row.amount, row.amountRead]), [
    [5, "2027-02-15", 0, null, "none"],
    [2, "2027-02-20", 5, 48000, "read"],
    [3, "2027-03-05", 18, 36000, "read"],
    [4, "2027-03-31", 44, 120000.5, "read"],
    [7, "2027-04-30", 74, null, "not read"],
  ]);
  assert.deepEqual(data.beforeTheAsOfDate.list.map((row) => [row.row, row.daysFromAsOf]), [[6, -1]]);
});

test("renewal calendar: the notice period is the one given, and none is assumed", () => {
  const { lines, data } = calendarOf({ noticeDays: 30 });
  assert.deepEqual([data.noticePeriod.days, data.noticePeriod.from, data.noticePeriod.to, data.noticePeriod.rows, data.noticePeriod.amount], [30, "2027-02-15", "2027-03-17", 3, 84000]);
  assert.deepEqual(data.noticePeriod.list.map((row) => [row.row, row.renewalDate, row.noticeDate]), [[5, "2027-02-15", "2027-01-16"], [2, "2027-02-20", "2027-01-21"], [3, "2027-03-05", "2027-02-03"]]);
  assert.ok(lines.includes("Inside the notice period given, 30 days, which is a renewal date from 2027-02-15 to 2027-03-17: 3 renewals, 84,000"));
  // The last day of the period is inside it, and the day after is not.
  assert.equal(calendarOf({ noticeDays: 18 }).data.noticePeriod.rows, 3);
  assert.equal(calendarOf({ noticeDays: 17 }).data.noticePeriod.rows, 2);
  assert.equal(calendarOf({ noticeDays: 0 }).data.noticePeriod.rows, 1);
  // A notice period longer than the window still lists renewals past the window.
  assert.equal(calendarOf({ noticeDays: 365, months: 1 }).data.noticePeriod.rows, 6);
  // No word of judgment is in any line.
  assert.doesNotMatch(calendarOf({ noticeDays: 30 }).lines.filter((line) => !line.startsWith("A renewal is counted")).join("\n"), /\blate\b|overdue|at risk|urgent|missed/i);
});

test("renewal calendar: the window counts whole months from the month of the as-of date, across years and leap days", () => {
  const windowOf = (asOf, months) => calendarOf({ asOf, months }).data.window.to;
  assert.equal(windowOf("2027-02-15", 1), "2027-02-28");
  assert.equal(windowOf("2028-02-01", 1), "2028-02-29");
  assert.equal(windowOf("2027-02-15", 12), "2028-01-31");
  assert.equal(windowOf("2027-12-31", 2), "2028-01-31");
  assert.equal(windowOf("2027-11-10", 60), "2032-10-31");
  assert.deepEqual(calendarOf({ asOf: "2027-11-10", months: 4 }).data.byMonth.map((month) => month.label), ["Nov 2027", "Dec 2027", "Jan 2028", "Feb 2028"]);
  // Day counts agree with the calendar, leap day included.
  assert.equal(calendar.dayNumber(1970, 1, 1), 0);
  assert.equal(calendar.dayNumber(2028, 3, 1) - calendar.dayNumber(2028, 2, 28), 2);
  assert.equal(calendar.dayNumber(2027, 3, 1) - calendar.dayNumber(2027, 2, 28), 1);
  assert.equal(calendar.dayNumber(2100, 3, 1) - calendar.dayNumber(2100, 2, 28), 1);
  assert.equal(calendar.dayNumber(2000, 3, 1) - calendar.dayNumber(2000, 2, 28), 2);
  for (let number = 0; number < 84000; number += 37) {
    const day = calendar.fromDayNumber(number);
    assert.equal(calendar.dayNumber(day.year, day.month, day.day), number);
  }
  assert.deepEqual(calendar.fromDayNumber(20864), { year: 2027, month: 2, day: 15 });
});

test("renewal calendar: dates are read as written or not at all, and day first is a choice", () => {
  const read = (text, dayFirst) => {
    const day = calendar.readDay(text, dayFirst);
    return day === null ? null : `${day.year}-${day.month}-${day.day}`;
  };
  assert.equal(read("2027-03-09"), "2027-3-9");
  assert.equal(read("2027-03-09T14:05:30Z"), "2027-3-9");
  assert.equal(read("2027-03-09 14:05"), "2027-3-9");
  assert.equal(read("3/9/2027"), "2027-3-9");
  assert.equal(read("3/9/2027", true), "2027-9-3");
  assert.equal(read("3/9/2027 2:05 PM"), "2027-3-9");
  assert.equal(read("13/9/2027"), null);
  assert.equal(read("13/9/2027", true), "2027-9-13");
  ["2027-02-30", "2027-13-01", "2027-3-9", "03/09/27", "9 Mar 2027", "March 9, 2027", "20270309", "2027-03-09x", "0000-00-00", "1969-12-31", "2201-01-01", "", "x".repeat(50), "46455"].forEach((text) => assert.equal(read(text), null, text));
  assert.equal(calendar.readCents("1,250"), 125000);
  assert.equal(calendar.readCents("$40,000.50"), 4000050);
  assert.equal(calendar.readCents("-3"), -300);
  assert.equal(calendar.readCents("0.29"), 29);
  ["TBD", "1e5", "12,34", "1.2.3", "", "5%", "99999999999999999999"].forEach((text) => assert.equal(calendar.readCents(text), null, text));
  const dayFirst = calendarOf({ dayFirst: true, months: 12 }, { headers: ["a", "d", "v"], rows: [["x", "5/3/2027", "1"]] });
  assert.equal(dayFirst.data.inTheWindow.list[0].renewalDate, "2027-03-05");
  assert.ok(dayFirst.lines.includes("Dates: read as written, day first for dates like 3/4/2026. A time after a date is not used."));
});

test("renewal calendar: it works with no amount and no account column, and caps its lists with counts", () => {
  const table = { headers: ["When"], rows: Array.from({ length: 30 }, (unused, index) => [`2027-03-${String(index + 1).padStart(2, "0")}`]).concat([["bad"], ["2026-01-01"]]) };
  const { lines, data } = calendarOf({ columns: { renewal: 0 }, noticeDays: 20 }, table, 4);
  assert.deepEqual([data.inTheWindow.rows, data.inTheWindow.amount, data.inTheWindow.list.length, data.inTheWindow.notShown], [30, null, 4, 26]);
  assert.deepEqual([data.noticePeriod.rows, data.noticePeriod.list.length, data.noticePeriod.notShown], [7, 4, 3]);
  assert.deepEqual(data.columns, { account: null, renewal: "When", amount: null });
  assert.ok(lines.includes("Amount: no amount column, so renewals are counted and not added up."));
  assert.ok(lines.includes("Capped: 26 more renewals in the window are not shown."));
  assert.ok(lines.includes("Capped: 3 more renewals inside the notice period are not shown."));
  assert.ok(lines.includes("Mar 2027        30"));
  const twelve = { headers: ["When"], rows: Array.from({ length: 12 }, () => ["nope"]) };
  assert.deepEqual(calendarOf({ columns: { renewal: 0 } }, twelve).data.couldNotReadTheRenewalDate, { rows: 12, rowNumbers: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11], rowNumbersNotShown: 2 });
});

test("renewal calendar: a wrong request is refused with a plain message", () => {
  const refuses = (options, pattern) => assert.throws(() => calendarOf(options), (error) => error instanceof calendar.CalendarError && pattern.test(error.message), String(pattern));
  refuses({ asOf: undefined }, /as-of date is needed, written as YYYY-MM-DD/);
  refuses({ asOf: "2027-02-30" }, /as-of date is needed/);
  refuses({ asOf: "2/15/2027" }, /as-of date is needed/);
  refuses({ asOf: 20270215 }, /as-of date is needed/);
  refuses({ months: 0 }, /whole number from 1 to 60/);
  refuses({ months: 61 }, /whole number from 1 to 60/);
  refuses({ months: 1.5 }, /whole number from 1 to 60/);
  refuses({ noticeDays: -1 }, /whole number of days from 0 to 3,650/);
  refuses({ noticeDays: 3651 }, /whole number of days from 0 to 3,650/);
  refuses({ columns: { account: 0, amount: 2 } }, /needs a column for the renewal date/);
  refuses({ columns: { renewal: 1, amount: 1 } }, /point at the same column/);
  refuses({ columns: { renewal: 99 } }, /needs a column for the renewal date/);
});

test("renewal calendar: hostile cells and headers named after built-in properties are only text", () => {
  const big = "x".repeat(1024 * 1024);
  const hostile = `Ev${ESC}[2Je${ESC}]0;owned\u0007\u202e\u009b31m`;
  const table = { headers: ["__proto__", "constructor", hostile], rows: [[big, "2027-03-01", "10"], ["__proto__", "2027-03-02", big], [hostile, big, "5"], ["constructor", "2027-03-03", hostile], ["toString", `2027-03-04${ESC}`, "1"]] };
  const { lines, data } = calendarOf({ noticeDays: 30 }, table);
  lines.forEach((line) => assert.doesNotMatch(line, CONTROL));
  assert.ok(lines.join("\n").length < 20000);
  assert.deepEqual([data.inTheWindow.rows, data.inTheWindow.amount, data.couldNotReadTheRenewalDate.rows], [3, 10, 2]);
  assert.deepEqual(data.inTheWindow.list.map((row) => row.account.slice(0, 11)), ["x".repeat(11), "__proto__", "constructor"]);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(Object.prototype), []);
});

// ---- Fixes from the 0.7.0 review ----

test("sales commission: below the threshold with bookings below zero, the lines say no commission is paid and none below zero is carried", () => {
  const plan = commission.check({ on_target_commission: 10000, threshold: 40, reps: [{ name: "Rep", quota: 100000 }] });
  const { lines, data } = commission.report(commission.calculate(plan, commission.dealsFromRows([{ rep: "Rep", amount: -5000 }])));
  // The math is the rule of the Sales Commission Calculator and is not changed.
  assert.deepEqual([data.reps[0].bookings, data.reps[0].commissionFromTheTiers, data.reps[0].commission, data.reps[0].payout, data.reps[0].balanceCarriedForward, data.reps[0].belowThreshold], [-5000, -500, 0, 0, 0, true]);
  const text = lines.join("\n");
  assert.doesNotMatch(text, /-\$500 not paid/);
  assert.doesNotMatch(text, /so nothing is paid\s+\$500$/m);
  assert.match(text, /Below the 40% threshold: no commission is paid and no commission below zero is carried forward/);
  assert.match(text, /-5% is below 40%, so the -\$500 from the tiers is not charged: no commission is paid and no commission below zero is carried forward$/m);
  assert.doesNotMatch(text, /nothing to pay|nothing carried forward|nothing is carried/);
  const clawbacks = lines.find((line) => line.startsWith("Clawbacks: "));
  assert.match(clawbacks, /A rep below the threshold gets zero commission whatever the bookings are, including below zero, so that rep is paid no commission and no commission below zero is carried forward\.$/);
  // With no threshold the line is as it was, and commission below zero is carried.
  const open = commission.report(commission.calculate(commission.check({ on_target_commission: 10000, reps: [{ name: "Rep", quota: 100000 }] }), commission.dealsFromRows([{ rep: "Rep", amount: -5000 }])));
  assert.ok(open.lines.includes("Clawbacks: a deal row with a negative amount lowers the rep's bookings before the tiers are applied. Commission below zero is never taken out of a payout. It is carried forward as a balance the rep owes."));
  assert.equal(open.data.reps[0].balanceCarriedForward, 500);
  // A rep below the threshold with bookings above zero reads as before.
  const usual = one({ on_target_commission: 10000, threshold: 40 }, [5000]);
  assert.equal(usual.reps[0].commissionFromTheTiers, 500);
  const usualLines = commission.report(commission.calculate(commission.check({ on_target_commission: 10000, threshold: 40, reps: [{ name: "Rep", quota: 100000 }] }), commission.dealsFromRows([{ rep: "Rep", amount: 5000 }]))).lines.join("\n");
  assert.match(usualLines, /Below the 40% threshold: \$500 not paid/);
  assert.match(usualLines, /5% is below 40%, so nothing is paid\s+-\$500$/m);
});

test("sales commission: an amount with more than two digits after the decimal point is left out or refused, zeros included", () => {
  const table = { headers: ["rep", "amount", "split"], rows: [["A", "1.200", ""], ["A", "45.000", ""], ["A", "1.234", ""], ["A", "1,200.000", ""], ["A", "1.20", ""], ["A", "7.", ""], ["A", "10", "50.000"], ["A", "10", "50.00"]] };
  const { data } = payOf({ base_rate: 10, reps: [{ name: "A", quota: 1000 }] }, table, { rep: 0, amount: 1, split: 2 });
  const fine = "the amount has more than two decimal places";
  assert.deepEqual(data.leftOut.list, [
    { row: 2, reason: fine },
    { row: 3, reason: fine },
    { row: 4, reason: fine },
    { row: 5, reason: fine },
    { row: 8, reason: "the split is not a percent from 0 to 100 with at most two decimal places" },
  ]);
  assert.equal(data.reps[0].bookings, 13.2);
  // A number in a plan or a list has no written zeros to count, and three real places are refused.
  assert.equal(one({ base_rate: 10 }, [1.2]).reps[0].bookings, 1.2);
  assert.throws(() => commission.dealsFromRows([{ rep: "A", amount: 1.234 }]), /more than two decimal places/);
});

test("sales commission: the date and the deal name are checked and not used, and the wording says so", () => {
  const table = { headers: ["rep", "amount", "date", "deal"], rows: [["A", "10", "someday", "Alder"], ["A", "10", "2027-01-05", "Birch"]] };
  const { lines, data } = payOf({ base_rate: 10, reps: [{ name: "A", quota: 1000 }] }, table, { rep: 0, amount: 1, date: 2, deal: 3 });
  assert.equal(data.dealRows.datesNotKept, 1);
  assert.ok(lines.includes("Dates not kept: 1. A date is accepted and checked but not used in the result, so those rows are still counted."));
  assert.doesNotMatch(lines.join("\n"), /is shown/);
  assert.doesNotMatch(lines.join("\n"), /Alder|Birch|2027-01-05/);
});

test("sales commission: a result too large to hold exactly is refused with a plain message", () => {
  const huge = () => commission.report(commission.calculate(commission.check({ on_target_commission: 1000000000000, reps: [{ name: "Rep", quota: 0.01 }] }), commission.dealsFromRows([{ rep: "Rep", amount: 999999999999.99 }])));
  assert.throws(huge, (error) => error instanceof commission.PlanError && /^The commission of Rep is too large to give exactly\. It passes 50,000,000,000,000\.00\. Check the quota, the on-target commission and the deal amounts\.$/.test(error.message));
  // The largest amounts that the plan limits allow at a sane rate still work.
  const large = one({ base_rate: 100, tiers: [{ from: 0, multiplier: 50 }] }, [1000000000000], { quota: 1000000000000 });
  assert.equal(large.team.commission, 50000000000000);
  // A rate too large for the structured result is refused too, not rounded.
  assert.throws(() => commission.report(commission.calculate(commission.check({ on_target_commission: 1000000000000, reps: [{ name: "Rep", quota: 0.01 }] }), commission.dealsFromRows([{ rep: "Rep", amount: 0.01 }]))), (error) => error instanceof commission.PlanError && /too large to give exactly/.test(error.message));
  const safe = (value) => {
    if (typeof value === "number") assert.ok(Number.isFinite(value) && Math.abs(value) <= 50000000000000, String(value));
    else if (value !== null && typeof value === "object") Object.values(value).forEach(safe);
  };
  safe(large);
});

test("the shared files take hidden characters out of everything they show", () => {
  const TAGS = "\u{e0001}\u{e0049}\u{e0067}\u{e007f}";
  const ZERO = "\u200b\u200c\u200d\u2060\u2061\u2064\u00ad";
  const HIDDEN = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff\u{e0000}-\u{e007f}]/u;
  const name = `Ana${TAGS} Oka${ZERO}for`;
  // Commission: a name with hidden characters is the same rep as the clean name.
  assert.equal(commission.cleanName(name), "Ana Okafor");
  const paid = commission.report(commission.calculate(commission.check({ name, base_rate: 10, reps: [{ name, quota: 100 }] }), commission.dealsFromTable({ headers: [`rep${TAGS}`, "amount"], rows: [["Ana Okafor", "100"], [`Zed${TAGS}${ZERO}`, "5"]] }, { rep: 0, amount: 1 })));
  assert.equal(paid.data.reps[0].payout, 10);
  paid.lines.forEach((line) => assert.doesNotMatch(line, HIDDEN));
  assert.doesNotMatch(JSON.stringify(paid.data), HIDDEN);
  // Snapshot diff and the renewal calendar: show() takes them out.
  [diff.show, calendar.show].forEach((show) => {
    assert.equal(show(`a${TAGS}b${ZERO}c`), "abc");
    assert.equal(show(`a${TAGS}b${ZERO}c`, 3), "abc");
    assert.equal(show("x\u2066y\u2069z\u200fq\u061cr"), "x y z q r");
    assert.equal(show(`${ESC}[2Jx`), "[2Jx");
  });
  const changed = diff.report(diff.compare({ headers: ["ID", `Na${TAGS}me`], rows: [[`a${TAGS}1`, "x"]] }, { headers: ["ID", `Na${TAGS}me`], rows: [[`a${TAGS}1`, `y${ZERO}${TAGS}`]] }, { idBefore: 0, idAfter: 0 }));
  changed.lines.forEach((line) => assert.doesNotMatch(line, HIDDEN));
  assert.doesNotMatch(JSON.stringify(changed.data), HIDDEN);
  const renewals = calendar.report(calendar.calendar({ headers: [`Acc${TAGS}ount`, "Renewal Date"], rows: [[`Al${ZERO}der${TAGS}`, "2027-02-20"]] }, { asOf: "2027-02-15", months: 1, columns: { account: 0, renewal: 1, amount: -1 } }));
  renewals.lines.forEach((line) => assert.doesNotMatch(line, HIDDEN));
  assert.doesNotMatch(JSON.stringify(renewals.data), HIDDEN);
  assert.equal(renewals.data.inTheWindow.list[0].account, "Alder");
});

test("snapshot diff: two cells that are shown the same say where they differ", () => {
  const long = "a".repeat(50);
  const before = { headers: ["ID", "Note", "Name", "Code"], rows: [["r1", `${long}X tail`, "Ana\tOkafor", "ab\u200bc"], ["r2", "same", "same", "same"]] };
  const after = { headers: ["ID", "Note", "Name", "Code"], rows: [["r1", `${long}Y tail`, "Ana Okafor", "abc"], ["r2", "same", "same", "same2"]] };
  const { lines, data } = diffOf(before, after, { idAfter: 0 });
  const shown = `"${"a".repeat(39)}\u2026"`;
  assert.ok(lines.includes(`    Note: ${shown} became ${shown}. The two first differ at character 51: "\u2026aaaaaaaaaaX tail" became "\u2026aaaaaaaaaaY tail".`), lines.join("\n"));
  assert.ok(lines.includes('    Name: "Ana Okafor" became "Ana Okafor". The two differ only in spacing or in characters that do not show, first at character 4.'));
  assert.ok(lines.includes('    Code: "abc" became "abc". The two differ only in spacing or in characters that do not show, first at character 3.'));
  // A change that can be seen is printed as it always was.
  assert.ok(lines.includes('    Code: "same" became "same2"'));
  lines.filter((line) => line.includes(" became ")).forEach((line) => {
    const sides = /: (.+?) became (.+?)(\. The two |$)/.exec(line);
    assert.ok(sides[1] !== sides[2] || sides[3] !== "", line);
  });
  const cells = data.changed.list[0].cells;
  assert.deepEqual(cells[0].difference, { at: 51, before: "\u2026aaaaaaaaaaX tail", after: "\u2026aaaaaaaaaaY tail", onlyInSpacingOrHiddenCharacters: false });
  assert.deepEqual(cells[1].difference, { at: 4, before: null, after: null, onlyInSpacingOrHiddenCharacters: true });
  assert.deepEqual(data.changed.list[1].cells, [{ column: "Code", before: "same", after: "same2" }]);
  // A long window is cut on both sides, and the window never holds a control character.
  const far = diffOf({ headers: ["ID", "Note"], rows: [["r1", `${long}X${"b".repeat(80)}`]] }, { headers: ["ID", "Note"], rows: [["r1", `${long}${ESC}${"b".repeat(80)}`]] }, { idAfter: 0 });
  const line = far.lines.find((entry) => entry.includes("first differ"));
  assert.match(line, /The two first differ at character 51: "\u2026a{10}Xb{19}\u2026" became "\u2026a{10} b{19}\u2026"\.$/);
  assert.doesNotMatch(line, CONTROL);
});

test("snapshot diff: a column with the header of the other file's ID column is listed as not compared", () => {
  const before = { headers: ["Email", "Id", "Stage"], rows: [["a@example.com", "1", "Open"]] };
  const after = { headers: ["Id", "Email", "Stage"], rows: [["a@example.com", "b@example.com", "Won"]] };
  const { lines, data } = diff.report(diff.compare(before, after, { idBefore: 0, idAfter: 0 }));
  assert.deepEqual(data.comparedColumns, ["Stage"]);
  assert.ok(lines.includes("In the newer file, not compared, because its header is the header of the older file's record ID column: Email"), lines.join("\n"));
  assert.ok(lines.includes("In the older file, not compared, because its header is the header of the newer file's record ID column: Id"));
  assert.deepEqual(data.notComparedBecauseOfAnIdHeader, { olderFile: ["Id"], newerFile: ["Email"] });
  // Every column of each file is the ID, compared, only in one file, left out as asked, or on these lines.
  assert.deepEqual([data.onlyInTheOlderFile, data.onlyInTheNewerFile], [[], []]);
  // With the same ID header in both files there is nothing to list.
  const same = diffOf(BEFORE, AFTER);
  assert.deepEqual(same.data.notComparedBecauseOfAnIdHeader, { olderFile: [], newerFile: [] });
  assert.ok(!same.lines.some((line) => line.includes("because its header is")));
});

test("the shared files number a row as the file does when the table carries its row numbers", () => {
  // A table read from a file with blank lines carries rowNumbers: the real row of each record.
  const deals = { headers: ["rep", "amount"], rows: [["A", "10"], ["A", "x"], ["", "5"]], rowNumbers: [3, 6, 9] };
  const paid = payOf({ base_rate: 10, reps: [{ name: "A", quota: 1000 }] }, deals, { rep: 0, amount: 1 });
  assert.deepEqual(paid.data.leftOut.list, [{ row: 6, reason: "the amount is not a number that can be read" }, { row: 9, reason: "no rep" }]);
  assert.deepEqual(commission.dealsFromTable(deals, { rep: 0, amount: 1 }).rows.map((row) => row.row), [3]);
  const before = { headers: ["ID", "Stage"], rows: [["a1", "Open"], ["a2", "Open"], ["", "x"], ["a1", "again"]], rowNumbers: [2, 4, 5, 9] };
  const after = { headers: ["ID", "Stage"], rows: [["a1", "Won"], ["a3", "Open"], ["", "x"], ["a3", "again"]], rowNumbers: [3, 4, 7, 8] };
  const { data } = diff.report(diff.compare(before, after, { idBefore: 0, idAfter: 0 }));
  assert.deepEqual([data.changed.list[0].rowBefore, data.changed.list[0].rowAfter], [2, 3]);
  assert.deepEqual([data.added.list[0].row, data.removed.list[0].row], [4, 4]);
  assert.deepEqual([data.rowsWithNoId.olderFile.rowNumbers, data.rowsWithNoId.newerFile.rowNumbers], [[5], [7]]);
  assert.deepEqual([data.rowsThatRepeatAnId.olderFile.rowNumbers, data.rowsThatRepeatAnId.newerFile.rowNumbers], [[9], [8]]);
  const made = calendar.calendar({ headers: ["Account", "Renewal Date"], rows: [["Alder", "2027-02-20"], ["Birch", ""], ["Cedar", "soon"]], rowNumbers: [2, 5, 11] }, { asOf: "2027-02-15", months: 1, columns: { account: 0, renewal: 1, amount: -1 } });
  assert.deepEqual([made.every.map((entry) => entry.row), made.noDay, made.unreadable], [[2, 5, 11], [5], [11]]);
  // A table built by hand has none, and its rows count from 2.
  assert.deepEqual(commission.dealsFromTable({ headers: ["rep", "amount"], rows: [["A", "10"]] }, { rep: 0, amount: 1 }).rows[0].row, 2);
});

test("renewal calendar: cents are read from the text, and more than two decimal places is an amount not read", () => {
  assert.deepEqual(["1.005", "8.325", "2.675", "1.000", "0.001"].map((text) => calendar.readCents(text)), [null, null, null, null, null]);
  assert.deepEqual(["1", "1.5", "1.50", "8.32", "2.68", "-3", "-0.07", "$40,000.50", "1,250", "0.29", "1.15", "999999999999.99", "1000000000000", "1000000000000.01", "0001.10"].map((text) => calendar.readCents(text)), [100, 150, 150, 832, 268, -300, -7, 4000050, 125000, 29, 115, 99999999999999, 100000000000000, null, 110]);
  assert.deepEqual(["", "1.", ".5", "1e3", "1,25", "12 000", "abc", "9".repeat(41)].map((text) => calendar.readCents(text)), [null, null, null, null, null, null, null, null]);
  const { lines, data } = calendarOf({}, { headers: ["Account", "Renewal Date", "ARR"], rows: [["Alder", "2027-02-20", "1.005"], ["Birch", "2027-02-21", "8.32"]] });
  assert.equal(data.inTheWindow.amount, 8.32);
  assert.deepEqual(data.inTheWindow.list.map((row) => row.amountRead), ["not read", "read"]);
  assert.ok(lines.includes("In the window, 0 renewals have no amount and 1 has an amount that could not be read. They are counted with no amount."), lines.join("\n"));
  assert.ok(lines.some((line) => /^ {2}row 2 .*\(amount not read\)$/.test(line)));
});

test("sales commission: a rep below the threshold with bookings below zero does not lower the team's amount not paid", () => {
  const plan = () => commission.check({ on_target_commission: 10000, threshold: 90, reps: [{ name: "Ana", quota: 100000 }, { name: "Ben", quota: 100000 }] });
  const both = commission.report(commission.calculate(plan(), commission.dealsFromRows([{ rep: "Ana", amount: 80000 }, { rep: "Ben", amount: -200 }])));
  assert.deepEqual(both.data.reps.map((rep) => [rep.commissionFromTheTiers, rep.commission, rep.belowThreshold]), [[8000, 0, true], [-20, 0, true]]);
  assert.equal(both.data.team.commissionFromTheTiers, 7980);
  assert.equal(both.data.team.notPaid, 8000);
  assert.equal(both.data.team.notCharged, 20);
  const teamLine = (lines) => lines.find((line) => line.startsWith("Team, 2 reps"));
  assert.match(teamLine(both.lines), / {2}\$8,000 not paid\. -\$20 below the threshold not charged {2}/);
  assert.doesNotMatch(both.lines.join("\n"), /\$7,980 not paid/);
  assert.doesNotMatch(both.lines.join("\n"), /-\$?[\d,.]+ not paid/);
  // Alone, such a rep leaves the team with nothing not paid.
  const alone = commission.report(commission.calculate(plan(), commission.dealsFromRows([{ rep: "Ben", amount: -200 }])));
  assert.deepEqual([alone.data.team.notPaid, alone.data.team.notCharged], [0, 20]);
  assert.match(teamLine(alone.lines), / {2}-\$20 below the threshold not charged {2}/);
  assert.doesNotMatch(teamLine(alone.lines), /not paid/);
  // A cap and a threshold with bookings above zero count as before, and nothing is called not charged.
  const example = payOf(PLAN);
  assert.deepEqual([example.data.team.notPaid, example.data.team.notCharged], [26700, 0]);
  assert.match(example.lines.find((line) => line.startsWith("Team, 5 reps")), / {2}\$26,700 not paid {2}/);
  assert.doesNotMatch(example.lines.join("\n"), /not charged/);
  // With no threshold, commission below zero is carried, so nothing is not paid and nothing is not charged.
  const open = commission.report(commission.calculate(commission.check({ on_target_commission: 10000, reps: [{ name: "Ben", quota: 100000 }] }), commission.dealsFromRows([{ rep: "Ben", amount: -200 }])));
  assert.deepEqual([open.data.team.notPaid, open.data.team.notCharged, open.data.team.balanceCarriedForward], [0, 0, 20]);
});

// ---- Fixes from the second review of 0.7.0 ----

test("sales commission: every figure in the structured result is the figure in the text, to the cent, and a larger one is refused", () => {
  const report = (multiplier, amount) => commission.report(commission.calculate(commission.check({ base_rate: 100, tiers: [{ from: 0, multiplier }], reps: [{ name: "A", quota: 1000 }] }), commission.dealsFromRows([{ rep: "A", amount }])));
  // 74,992,500,012,349.76 cannot be held to the cent as a plain number, so it is refused, not given as .77.
  assert.throws(() => report(99.99, 750000000123.51), (error) => error instanceof commission.PlanError && error.message === "The commission of A is too large to give exactly. It passes 50,000,000,000,000.00. Check the quota, the on-target commission and the deal amounts.");
  // Up to the limit the number and the text are the same figure.
  const textOf = (lines) => lines[0].match(/^Answer: Total payout \$([\d,.]+) on /)[1].replace(/,/g, "");
  const asText = (number) => {
    const text = String(number);
    assert.doesNotMatch(text, /e/);
    return text;
  };
  [[66.66, 750000000123.51], [66.66, 750000000123.49], [50, 999999999999.99], [49.9999, 999999999999.99], [33.3333, 999999999999.97], [12.3457, 987654321098.76]].forEach(([multiplier, amount]) => {
    const { lines, data } = report(multiplier, amount);
    const text = textOf(lines);
    assert.equal(asText(data.team.payout), text.replace(/\.?0+$/, (zeros) => (text.includes(".") ? "" : zeros)), `${multiplier} x ${amount}`);
    assert.equal(asText(data.reps[0].commission), asText(data.team.payout));
    assert.equal(BigInt(Math.round(data.team.payout * 100)), BigInt(text.replace(".", "").padEnd(text.includes(".") ? 0 : text.length + 2, "0")), `${multiplier} x ${amount}`);
  });
  assert.equal(report(66.66, 750000000123.51).data.team.payout, 49995000008233.18);
  assert.equal(textOf(report(66.66, 750000000123.51).lines), "49995000008233.18");
  // Exactly at the limit is given, and one cent more is refused.
  assert.equal(report(50, 1000000000000).data.team.payout, 50000000000000);
  assert.throws(() => report(50.0001, 1000000000000), (error) => error instanceof commission.PlanError && /too large to give exactly\. It passes 50,000,000,000,000\.00\./.test(error.message));
  // The most quota a plan can hold, fifty reps at the top amount, is still inside the limit.
  const reps = Array.from({ length: 50 }, (_, index) => ({ name: "R" + index, quota: 1000000000000 }));
  const full = commission.report(commission.calculate(commission.check({ base_rate: 1, reps }), commission.dealsFromRows(reps.map((rep) => ({ rep: rep.name, amount: 1000000000000 })))));
  assert.equal(full.data.team.quota, 50000000000000);
  assert.equal(full.data.team.bookings, 50000000000000);
});

test("sales commission: below the threshold with bookings below zero, a draw and a balance are still settled, and the lines speak of commission only", () => {
  const plan = commission.check({ on_target_commission: 20000, threshold: 40, reps: [{ name: "Rep", quota: 100000, draw: 5000, draw_type: "recoverable", balance: 1000 }] });
  const { lines, data } = commission.report(commission.calculate(plan, commission.dealsFromRows([{ rep: "Rep", amount: -5000 }])));
  const rep = data.reps[0];
  // The rep is paid the draw and owes it with the balance brought forward, so something is paid and something is carried.
  assert.deepEqual([rep.bookings, rep.commissionFromTheTiers, rep.commission, rep.belowThreshold], [-5000, -1000, 0, true]);
  assert.deepEqual([rep.topUpPaid, rep.balanceBroughtForward, rep.balanceCarriedForward, rep.payout], [5000, 1000, 6000, 5000]);
  const text = lines.join("\n");
  assert.doesNotMatch(text, /nothing to pay|nothing carried forward|nothing is paid and nothing is carried|nothing is carried/);
  assert.match(text, /Below the 40% threshold: no commission is paid and no commission below zero is carried forward/);
  assert.match(text, /-5% is below 40%, so the -\$1,000 from the tiers is not charged: no commission is paid and no commission below zero is carried forward$/m);
  assert.match(lines.find((line) => line.startsWith("Clawbacks: ")), /so that rep is paid no commission and no commission below zero is carried forward\.$/);
  // The draw table of the same report shows the top-up, the balance carried forward and the payout.
  assert.ok(lines.some((line) => /^Rep +\$5,000 +Recoverable +\$1,000 +\$0 +\$5,000 +\$0 +\$0 +\$6,000 +\$5,000$/.test(line)), text);
});

test("renewal calendar: a total past what can be given exactly is refused, and the largest total that can is exact", () => {
  const table = (count) => ({ headers: ["Account", "Renewal Date", "Amount"], rows: Array.from({ length: count }, (_, index) => ["A" + index, "2027-02-20", "999999999999.99"]) });
  const settings = { asOf: "2027-02-15", months: 1, columns: { account: 0, renewal: 1, amount: 2 } };
  const most = calendar.report(calendar.calendar(table(50), settings));
  assert.equal(most.data.inTheWindow.amount, 49999999999999.5);
  assert.ok(most.lines.some((line) => /^Total +50 +49,999,999,999,999\.50$/.test(line)), most.lines.join("\n"));
  const refused = (made) => assert.throws(made, (error) => error instanceof calendar.CalendarError && error.message === "The amounts add up to more than 50,000,000,000,000, which is too large to give exactly. Check the amount column.");
  refused(() => calendar.calendar(table(51), settings));
  // The same holds for renewals outside the window and for amounts below zero.
  refused(() => calendar.calendar(table(51), Object.assign({}, settings, { asOf: "2027-03-15" })));
  refused(() => calendar.calendar({ headers: ["Account", "Renewal Date", "Amount"], rows: Array.from({ length: 51 }, (_, index) => ["A" + index, "2027-02-20", "-999999999999.99"]) }, settings));
  // 9,008 rows of the top amount pass 2 to the power 53 cents, where a plain sum starts to drift.
  refused(() => calendar.calendar(table(9008), settings));
});

test("snapshot diff: an ID with characters that do not show, and two IDs shown the same, are said to be so", () => {
  const before = { headers: ["ID", "Name"], rows: [["A\u200b1", "old"], ["B2", "same"], ["C\u200b\u200d3", "gone"], ["D\u00094", "tab"]] };
  const after = { headers: ["ID", "Name"], rows: [["A\u200b1", "new"], ["A1", "other"], ["B2", "same"], ["D\u00094", "tabbed"]] };
  const { lines, data } = diff.report(diff.compare(before, after, { idBefore: 0, idAfter: 0 }));
  const text = lines.join("\n");
  assert.doesNotMatch(text, /\u200b|\u200d|\u0009/);
  assert.ok(lines.includes("  A1  row 2, row 2 (this ID holds 1 character that does not show, and another ID is shown the same as this one)"), text);
  assert.ok(lines.includes("  D 4  row 5, row 5 (this ID holds 1 character that does not show)"), text);
  assert.ok(lines.includes("  A1  row 3 (another ID is shown the same as this one)  other"), text);
  assert.ok(lines.includes("  C3  row 4 (this ID holds 2 characters that do not show)  gone"), text);
  assert.deepEqual(data.changed.list.map((entry) => [entry.id, entry.idCharactersNotShown, entry.idShownLikeAnother]), [["A1", 1, true], ["D 4", 1, undefined]]);
  assert.deepEqual(data.added.list.map((entry) => [entry.id, entry.idCharactersNotShown, entry.idShownLikeAnother]), [["A1", undefined, true]]);
  assert.deepEqual(data.removed.list.map((entry) => [entry.id, entry.idCharactersNotShown, entry.idShownLikeAnother]), [["C3", 2, undefined]]);
  // Two long IDs that differ past what is shown are shown the same too.
  const long = "x".repeat(45);
  const cut = diff.report(diff.compare({ headers: ["ID", "Name"], rows: [[long + "1", "a"]] }, { headers: ["ID", "Name"], rows: [[long + "2", "a"]] }, { idBefore: 0, idAfter: 0 }));
  assert.equal(cut.data.added.list[0].idShownLikeAnother, true);
  assert.equal(cut.data.removed.list[0].idShownLikeAnother, true);
  assert.equal(cut.lines.filter((line) => / \(another ID is shown the same as this one\)/.test(line)).length, 2);
  // An ID shown the same as an unchanged record's ID is said to be so too.
  const quiet = diff.report(diff.compare({ headers: ["ID", "Name"], rows: [["A1", "a"]] }, { headers: ["ID", "Name"], rows: [["A1", "a"], ["A\u200b1", "b"]] }, { idBefore: 0, idAfter: 0 }));
  assert.deepEqual([quiet.data.added.list[0].idCharactersNotShown, quiet.data.added.list[0].idShownLikeAnother], [1, true]);
  // Plain IDs carry no such word, in the text or in the data.
  const plain = diffOf(BEFORE, AFTER);
  assert.doesNotMatch(plain.lines.join("\n"), /does not show|shown the same/);
  assert.doesNotMatch(JSON.stringify(plain.data), /idCharactersNotShown|idShownLikeAnother/);
});
