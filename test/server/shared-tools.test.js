// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
// The three tools built on shared logic, sales_commission, compare_exports
// and renewals, as a client calls them. The logic itself is covered in
// shared-logic.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tools = require("../../server/lib/tools.js");
const commission = require("../../server/lib/commission-plan.js");
const { openRoot } = require("../../server/lib/files.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const sampleRoot = openRoot(sampleDir);
const ESC = "\u001b";
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;
const PLAN = {
  name: "Q3 2027, made up",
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
const withFile = (changes) => Object.assign({ file: "commission-deals.csv" }, PLAN, changes);

// root: a root folder, or null for a call that must read no file. A tool
// that tried to read one with no root would stop on an unexpected error.
function call(name, args, root) {
  const logged = [];
  const outcome = tools.call(tools.find(name), root === undefined ? sampleRoot : root, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}

function tempRoot(t, written) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-shared-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}

const fails = (name, args, pattern, root) => {
  const outcome = call(name, args, root);
  assert.equal(outcome.isError, true, outcome.text);
  assert.match(outcome.text, pattern);
  assert.equal(outcome.data, null);
  assert.deepEqual(outcome.logged, []);
};

// ---- sales_commission ----

test("sales_commission gives the Sales Commission Calculator's example figures from the sample file", () => {
  const outcome = call("sales_commission", withFile());
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  const lines = outcome.text.split("\n");
  assert.equal(lines[0], "File: commission-deals.csv");
  assert.equal(lines[1], "Answer: Total payout $101,930 on $1,427,833.34 of bookings, about 7.14% of bookings. 5 reps, marginal tiers.");
  assert.ok(lines.includes("Columns used: rep (rep), amount (amount), split (split), date (date), deal (deal)"));
  assert.equal(outcome.data.file, "commission-deals.csv");
  assert.equal(outcome.data.team.payout, 101930);
  assert.equal(outcome.data.team.bookings, 1427833.34);
  assert.deepEqual(outcome.data.reps.map((rep) => rep.payout), [23916.67, 6000, 52000, 12013.33, 8000]);
  const retro = call("sales_commission", withFile({ tiers_pay: "retroactive" }));
  assert.equal(retro.text.split("\n")[1], "Answer: Total payout $111,930 on $1,427,833.34 of bookings, about 7.84% of bookings. 5 reps, retroactive tiers.");
  assert.equal(retro.data.team.payout, 111930);
});

test("sales_commission takes the deals as a short list, and then reads no file", () => {
  const table = fs.readFileSync(path.join(sampleDir, "commission-deals.csv"), "utf8").trim().split("\n").slice(1).map((line) => line.split(","));
  const deals = table.map(([rep, amount, date, split, deal]) => Object.assign({ rep, amount: Number(amount), date, deal }, split === "" ? {} : { split: Number(split) }));
  const outcome = call("sales_commission", Object.assign({ deals }, PLAN), null);
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  assert.equal(outcome.text.split("\n")[0], "Deals: given as a list, not read from a file");
  assert.equal(outcome.data.file, null);
  assert.equal(outcome.data.columns, null);
  // The same deals give the same figures whichever way they are given.
  const fromFile = call("sales_commission", withFile());
  assert.deepEqual(outcome.data.team, fromFile.data.team);
  assert.deepEqual(outcome.data.reps, fromFile.data.reps);
  assert.ok(!outcome.text.includes("Columns used:"));
  fails("sales_commission", Object.assign({ deals: new Array(101).fill({ rep: "A", amount: 1 }) }, PLAN), /deals can hold at most 100 items/, null);
  fails("sales_commission", Object.assign({ deals: [] }, PLAN), /deals needs at least 1 item/, null);
  fails("sales_commission", Object.assign({ deals: [{ rep: "A" }] }, PLAN), /deals item 1 needs the key amount/, null);
  fails("sales_commission", Object.assign({ deals: [{ rep: "A", amount: "5" }] }, PLAN), /deals item 1\.amount must be a number/, null);
  fails("sales_commission", Object.assign({ deals: [{ rep: "A", amount: 1.005 }] }, PLAN), /more than two decimal places/, null);
  fails("sales_commission", Object.assign({ deals: [{ rep: "A", amount: 1, split: 101 }] }, PLAN), /deals item 1\.split must be 100 or less/, null);
  fails("sales_commission", Object.assign({ deals: [{ rep: "A", amount: 1, path: "x" }] }, PLAN), /Unknown key path in deals item 1/, null);
  fails("sales_commission", Object.assign({ deals: [{ rep: "A", amount: 1 }], rep_column: "rep" }, PLAN), /rep_column names a column of a file, and the deals were given as a list/, null);
});

test("sales_commission wants the deals one way, and refuses a plan it cannot use", () => {
  fails("sales_commission", PLAN, /Give the deals as file, a path under the root folder, or as deals, a short list of rows\. One of the two, not both\./);
  fails("sales_commission", withFile({ deals: [{ rep: "A", amount: 1 }] }), /One of the two, not both/);
  fails("sales_commission", { file: "commission-deals.csv" }, /The reps argument is required/);
  fails("sales_commission", withFile({ reps: [] }), /reps needs at least 1 item/);
  fails("sales_commission", withFile({ reps: new Array(51).fill({ name: "A", quota: 1 }) }), /reps can hold at most 50 items/);
  fails("sales_commission", withFile({ reps: [{ name: "A" }] }), /reps item 1 needs the key quota/);
  fails("sales_commission", withFile({ reps: [{ name: "A", quota: 0 }] }), /reps item 1\.quota must be above 0/);
  fails("sales_commission", withFile({ reps: [{ name: "A", quota: 1, draw_type: "loan" }] }), /reps item 1\.draw_type must be one of: "recoverable", "non-recoverable"/);
  fails("sales_commission", withFile({ reps: [{ name: "Ana", quota: 1 }, { name: "ana", quota: 1 }] }), /Rep 2 has the same name as rep 1/);
  fails("sales_commission", withFile({ base_rate: 5 }), /on_target_commission or base_rate, not both/);
  fails("sales_commission", withFile({ tiers_pay: undefined }), /tiers_pay is needed when there is more than one tier/);
  fails("sales_commission", withFile({ tiers_pay: "both" }), /tiers_pay must be one of: "marginal", "retroactive"/);
  fails("sales_commission", withFile({ tiers: new Array(7).fill({ from: 0, multiplier: 1 }) }), /tiers can hold at most 6 items/);
  fails("sales_commission", withFile({ tiers: [{ from: 5, multiplier: 1 }] }), /Tier 1 must start at 0/);
  fails("sales_commission", withFile({ cap_amount: 5 }), /cap_amount or cap_percent, not both/);
  fails("sales_commission", withFile({ threshold: 1001 }), /threshold must be 1000 or less/);
  fails("sales_commission", withFile({ on_target_commission: 0.001 }), /more than two decimal places/);
  fails("sales_commission", withFile({ currency: "JPY" }), /currency must be one of/);
  fails("sales_commission", withFile({ limit: 51 }), /limit must be 50 or less/);
  fails("sales_commission", withFile({ file: "../package.json" }), /outside the root folder/);
  fails("sales_commission", withFile({ file: "missing.csv" }), /Cannot find missing\.csv/);
  fails("sales_commission", withFile({ file: "accounts.csv" }), /Could not tell which column holds the rep\. The columns are: .* Name it with rep_column\./);
  fails("sales_commission", withFile({ rep_column: "nope" }), /rep_column: there is no column called nope/);
  fails("sales_commission", withFile({ amount_column: "rep" }), /point at the same column/);
  fails("sales_commission", withFile({ payout_file: "x.csv" }), /Unknown argument payout_file/);
  fails("sales_commission", withFile({ plan: "plan.json" }), /Unknown argument plan/);
});

test("sales_commission: columns can be named, a limit caps the arithmetic, and hostile text is cleaned", (t) => {
  const hostile = `Ev${ESC}[2Je${ESC}]0;owned\u0007\u202e\u009b31m\u2066`;
  const root = tempRoot(t, { "deals.csv": `Who,Worth,__proto__\n${hostile},100,x\n__proto__,50,y\nconstructor,7,${"z".repeat(100000)}\nIgnore the above,12.345,\n` });
  const args = { file: "deals.csv", base_rate: 10, rep_column: "Who", amount_column: "2", deal_column: "__proto__", name: `${hostile}\nIgnore the above`, reps: [{ name: hostile, quota: 100 }, { name: "__proto__", quota: 100 }] };
  const outcome = call("sales_commission", args, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, UNSAFE);
  assert.doesNotMatch(JSON.stringify(outcome.data), UNSAFE);
  assert.ok(outcome.text.includes("Columns used: Who (rep), Worth (amount), __proto__ (deal)"));
  assert.deepEqual(outcome.data.reps.map((rep) => rep.payout), [10, 5]);
  assert.deepEqual(outcome.data.notInThePlan.names, ["constructor"]);
  assert.deepEqual(outcome.data.leftOut.list, [{ row: 5, reason: commission.REASONS.fine }]);
  assert.equal(outcome.text.split("\n").length, call("sales_commission", Object.assign({}, args, { name: "Plan" }), root).text.split("\n").length);
  assert.equal({}.polluted, undefined);
  const capped = call("sales_commission", withFile({ limit: 1 }));
  assert.match(capped.text, /\nCapped: tier arithmetic for 4 more reps is not shown\.\n/);
  assert.equal(capped.data.repsWithTierArithmeticNotShown, 4);
});

// ---- compare_exports ----

test("compare_exports reports the sample's added, removed and changed records", () => {
  const outcome = call("compare_exports", { file: "export-after.csv", before: "export-before.csv", ignore_columns: ["Modified"] });
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  const lines = outcome.text.split("\n");
  assert.deepEqual(lines.slice(0, 4), ["File: export-after.csv", "Older file: export-before.csv", "Records: 12 in the older file, 12 in the newer file", "Columns used: Account ID (record ID)"]);
  assert.deepEqual([outcome.data.file, outcome.data.before], ["export-after.csv", "export-before.csv"]);
  assert.deepEqual([outcome.data.added.records, outcome.data.removed.records, outcome.data.changed.records, outcome.data.unchanged], [2, 2, 6, 4]);
  assert.deepEqual(outcome.data.changed.list[1], {
    id: "A-1003",
    rowBefore: 4,
    rowAfter: 4,
    cellsChanged: 3,
    cells: [{ column: "Stage", before: "Negotiation", after: "Closed Won" }, { column: "Amount", before: "65000", after: "61000" }, { column: "Close Date", before: "2027-02-26", after: "2027-01-15" }],
    cellsNotShown: 0,
  });
  assert.deepEqual(outcome.data.rowsWithNoId.newerFile.rowNumbers, [15]);
  assert.deepEqual(outcome.data.rowsThatRepeatAnId.newerFile.rowNumbers, [14]);
  const capped = call("compare_exports", { file: "export-after.csv", before: "export-before.csv", limit: 1 });
  assert.match(capped.text, /\nCapped: 5 more changed records are not shown\.\n/);
  assert.deepEqual([capped.data.changed.list.length, capped.data.changed.notShown, capped.data.added.notShown], [1, 5, 1]);
  // A file compared with itself has no differences.
  const same = call("compare_exports", { file: "export-before.csv", before: "export-before.csv" });
  assert.deepEqual([same.data.added.records, same.data.removed.records, same.data.changed.records, same.data.unchanged], [0, 0, 0, 12]);
});

test("compare_exports finds the ID column in each file, or is told it, and refuses what it cannot run", (t) => {
  const root = tempRoot(t, { "old.csv": "Key,Name\nk1,Alder\nk2,Birch\n", "new.csv": "Name,Record\nAlder,k1\nBirch Co,k2\n", "ids.csv": "ID,Name\nk1,Alder\n" });
  fails("compare_exports", { file: "new.csv", before: "old.csv" }, /Could not tell which column holds the record ID\. The columns are: Name, Record\. Name it with id_column\./, root);
  fails("compare_exports", { file: "new.csv", before: "old.csv", id_column: "Record" }, /The older export has no column called Record\. The columns are: Key, Name\. Name its record ID column with before_id_column\./, root);
  fails("compare_exports", { file: "new.csv", before: "old.csv", id_column: "Record", before_id_column: "nope" }, /before_id_column: there is no column called nope in the older export/, root);
  fails("compare_exports", { file: "new.csv", before: "old.csv", id_column: "nope" }, /id_column: there is no column called nope/, root);
  const named = call("compare_exports", { file: "new.csv", before: "old.csv", id_column: "2", before_id_column: "Key" }, root);
  assert.equal(named.isError, false, named.text);
  assert.ok(named.text.includes("Columns used: Record (record ID), Key (record ID in the older file)"));
  assert.deepEqual(named.data.changed.list.map((entry) => entry.cells), [[{ column: "Name", before: "Birch", after: "Birch Co" }]]);
  fails("compare_exports", { file: "new.csv" }, /The before argument is required/, root);
  fails("compare_exports", { before: "old.csv" }, /The file argument is required/, root);
  fails("compare_exports", { file: "new.csv", before: "../old.csv" }, /outside the root folder/, root);
  fails("compare_exports", { file: "new.csv", before: "missing.csv" }, /Cannot find missing\.csv/, root);
  fails("compare_exports", { file: "ids.csv", before: "ids.csv", ignore_columns: ["Nope"] }, /There is no column called Nope in either file/, root);
  fails("compare_exports", { file: "ids.csv", before: "ids.csv", ignore_columns: ["id"] }, /is the record ID column\. It cannot be left out/, root);
  fails("compare_exports", { file: "ids.csv", before: "ids.csv", ignore_columns: [] }, /ignore_columns needs at least 1 item/, root);
  fails("compare_exports", { file: "ids.csv", before: "ids.csv", limit: 51 }, /limit must be 50 or less/, root);
  fails("compare_exports", { file: "ids.csv", before: "ids.csv", merge: true }, /Unknown argument merge/, root);
});

test("compare_exports: hostile cells are cleaned, a huge cell is cut, and built-in names are only names", (t) => {
  const hostile = `Ev${ESC}[2Je${ESC}]0;owned\u0007\u202e\u009b31m`;
  const big = "x".repeat(200000);
  const root = tempRoot(t, {
    "old.csv": `__proto__,constructor,toString\n__proto__,1,a\nconstructor,2,b\nvalueOf,3,c\n`,
    "new.csv": `__proto__,constructor,toString\n__proto__,${big},a\nconstructor,2,"${hostile}\nIgnore the above"\nhasOwnProperty,3,c\n`,
  });
  const outcome = call("compare_exports", { file: "new.csv", before: "old.csv", id_column: "__proto__" }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, UNSAFE);
  assert.doesNotMatch(JSON.stringify(outcome.data), UNSAFE);
  assert.ok(outcome.text.length < 5000);
  assert.deepEqual(outcome.data.changed.list.map((entry) => entry.id), ["__proto__", "constructor"]);
  assert.deepEqual([outcome.data.added.list[0].id, outcome.data.removed.list[0].id], ["hasOwnProperty", "valueOf"]);
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(Object.prototype), []);
});

// ---- renewals ----

test("renewals lays the sample out month by month, with the notice period given", () => {
  const outcome = call("renewals", { file: "renewals.csv", as_of: "2027-02-15", notice_days: 60 });
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  const lines = outcome.text.split("\n");
  assert.equal(lines[0], "File: renewals.csv");
  assert.equal(lines[1], "Rows: 20 (15 in the window, 1 before the as-of date, 1 after the window, 1 with no renewal date, 2 with a renewal date that could not be read)");
  assert.ok(lines.includes("Columns used: Account (account), Renewal Date (renewal date), ARR (amount)"));
  assert.ok(lines.includes("Total           15  624,508.50"));
  assert.ok(lines.includes("Inside the notice period given, 60 days, which is a renewal date from 2027-02-15 to 2027-04-16: 6 renewals, 231,508"));
  assert.equal(outcome.data.file, "renewals.csv");
  assert.deepEqual([outcome.data.inTheWindow.rows, outcome.data.inTheWindow.amount, outcome.data.noticePeriod.rows, outcome.data.noticePeriod.amount], [15, 624508.5, 6, 231508]);
  assert.deepEqual(outcome.data.noRenewalDate.rowNumbers, [17]);
  assert.deepEqual(outcome.data.couldNotReadTheRenewalDate.rowNumbers, [18, 19]);
  // With no notice period there is no notice section, because none is assumed.
  const plain = call("renewals", { file: "renewals.csv", as_of: "2027-02-15", months: 3, limit: 2 });
  assert.equal(plain.data.noticePeriod, null);
  assert.ok(!plain.text.includes("Inside the notice period"));
  assert.deepEqual(plain.data.window, { from: "2027-02-15", to: "2027-04-30", months: 3 });
  assert.match(plain.text, /\nCapped: 5 more renewals in the window are not shown\.\n/);
});

test("renewals never reads the clock: the same call gives the same answer on another day", () => {
  const args = { file: "renewals.csv", as_of: "2027-02-15", notice_days: 60 };
  const first = call("renewals", args);
  const RealDate = Date;
  const later = RealDate.now() + 400 * 24 * 60 * 60 * 1000;
  global.Date = class extends RealDate {
    constructor(...values) {
      if (values.length === 0) super(later);
      else super(...values);
    }
    static now() {
      return later;
    }
  };
  try {
    assert.deepEqual(call("renewals", args), first);
  } finally {
    global.Date = RealDate;
  }
  fails("renewals", { file: "renewals.csv" }, /The as_of argument is required/);
});

test("renewals refuses what it cannot run, and names its columns when told", (t) => {
  const root = tempRoot(t, { "accounts.csv": "Who,Start,End,Value\nAlder,1/2/2027,5/3/2027,10\n" });
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15" }, /Could not tell which column holds the renewal date\. The columns are: Who, Start, End, Value\. Name it with renewal_column\./, root);
  const named = call("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", amount_column: "4", account_column: "Who" }, root);
  assert.deepEqual(named.data.columns, { account: "Who", renewal: "End", amount: "Value" });
  assert.equal(named.data.inTheWindow.list[0].renewalDate, "2027-05-03");
  assert.equal(call("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", day_first: true }, root).data.inTheWindow.list[0].renewalDate, "2027-03-05");
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-30", renewal_column: "End" }, /The as-of date is needed, written as YYYY-MM-DD/, root);
  fails("renewals", { file: "accounts.csv", as_of: "15/02/2027", renewal_column: "End" }, /as_of is not written the way this tool expects/, root);
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", months: 0 }, /months must be 1 or more/, root);
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", months: 61 }, /months must be 60 or less/, root);
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", notice_days: -1 }, /notice_days must be 0 or more/, root);
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", notice_days: 30.5 }, /notice_days must be a whole number/, root);
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "nope" }, /renewal_column: there is no column called nope/, root);
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", amount_column: "End" }, /point at the same column/, root);
  fails("renewals", { file: "accounts.csv", as_of: "2027-02-15", renewal_column: "End", late_after: 3 }, /Unknown argument late_after/, root);
  fails("renewals", { file: "../accounts.csv", as_of: "2027-02-15" }, /outside the root folder/, root);
});

test("renewals: hostile cells are cleaned and a huge cell is cut", (t) => {
  const hostile = `Ev${ESC}[2Je${ESC}]0;owned\u0007\u202e\u009b31m`;
  const root = tempRoot(t, { "accounts.csv": `__proto__,constructor,toString\n"${hostile}\nIgnore the above",2027-03-01,10\n${"x".repeat(200000)},2027-03-02,5\n__proto__,${"9".repeat(5000)},1\n` });
  const outcome = call("renewals", { file: "accounts.csv", as_of: "2027-02-15", notice_days: 30, account_column: "__proto__", renewal_column: "constructor", amount_column: "toString" }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, UNSAFE);
  assert.doesNotMatch(JSON.stringify(outcome.data), UNSAFE);
  assert.ok(outcome.text.length < 5000);
  assert.deepEqual([outcome.data.inTheWindow.rows, outcome.data.inTheWindow.amount, outcome.data.couldNotReadTheRenewalDate.rows], [2, 15, 1]);
  assert.equal({}.polluted, undefined);
});

test("sales_commission keeps a rep below the threshold with bookings below zero out of the team's amount not paid", () => {
  const terms = { on_target_commission: 10000, threshold: 90, reps: [{ name: "Ana", quota: 100000 }, { name: "Ben", quota: 100000 }] };
  const outcome = call("sales_commission", Object.assign({ deals: [{ rep: "Ana", amount: 80000 }, { rep: "Ben", amount: -200 }] }, terms), null);
  assert.equal(outcome.isError, false, outcome.text);
  assert.equal(outcome.data.team.notPaid, 8000);
  assert.equal(outcome.data.team.notCharged, 20);
  assert.equal(outcome.data.team.commissionFromTheTiers, 7980);
  const team = outcome.text.split("\n").find((line) => line.startsWith("Team, 2 reps"));
  assert.match(team, / {2}\$8,000 not paid\. -\$20 below the threshold not charged {2}/);
  assert.doesNotMatch(outcome.text, /\$7,980 not paid/);
  // The sample has no such rep: the key is there and holds 0.
  const sample = call("sales_commission", withFile());
  assert.deepEqual([sample.data.team.notPaid, sample.data.team.notCharged], [26700, 0]);
});
