// Ported from the tests of GTM MCP Server 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const pipeline = require("../../server/lib/pipeline.js");
const { UsageError } = require("../../server/lib/common.js");

const sample = csv.parse(fs.readFileSync(path.join(__dirname, "..", "..", "server", "sample", "opportunities.csv"), "utf8"));
const HEADER = "Deal Name,Stage,Amount,Close Date,Last Activity,Next Step,Owner,Stage Changed\n";
const TODAY = "2026-12-15";
const table = (text) => csv.parse(HEADER + text);
const run = (text, options) => pipeline.analyse(table(text), Object.assign({ today: TODAY }, options));
const problemsOf = (result, key) => result.problems.find((problem) => problem.key === key);

test("the sample file gives the numbers shown in the README", () => {
  const result = pipeline.analyse(sample, { today: TODAY });
  assert.equal(result.deals, 18);
  assert.equal(result.open, 15);
  assert.equal(result.closed, 3);
  assert.equal(result.flaggedCount, 8);
  assert.equal(result.flaggedAmount, 142500);
  assert.equal(result.openAmount, 317750.5);
  assert.deepEqual(
    result.problems.map((problem) => [problem.key, problem.deals, problem.amount]),
    [
      ["stale", 4, 108500],
      ["noActivity", 1, 22000],
      ["pastClose", 3, 68500],
      ["noClose", 1, 12000],
      ["noAmount", 2, 0],
      ["noNextStep", 3, 68500],
      ["noOwner", 1, 27500],
      ["stuck", 4, 108500],
    ],
  );
  assert.equal(result.unreadable.closeDate, 1);
  assert.equal(result.worst[0].row, 6);
  assert.equal(result.worst[0].problems.length, 5);
  assert.deepEqual(result.byOwner.map((entry) => entry.owner), ["Bram Thistle", "Otto Fenwick", "Juniper Vale", "(no owner)", "Marisol Quince"]);
});

test("the report caps the worst rows and says how many are not shown", () => {
  const result = pipeline.analyse(sample, { today: TODAY });
  const made = pipeline.report("opportunities.csv", sample, result, 3);
  const text = made.lines.join("\n");
  assert.match(text, /^File: opportunities\.csv\nDeals: 18 \(15 open, 3 closed\)\nToday: 2026-12-15\n/);
  assert.match(text, /Open deals with a problem: 8 of 15 \(53\.3%\)/);
  assert.match(text, /Amount on those deals: 142,500 of 317,750\.5 open/);
  assert.match(text, /Capped: 5 more flagged rows are not shown\.$/);
  assert.equal(made.data.rows.length, 3);
  assert.equal(made.data.rowsNotShown, 5);
  assert.equal(made.data.flagged, 8);
  assert.equal(made.data.columns.stageDate, "Stage Changed");
  const none = pipeline.report("opportunities.csv", sample, result, 0);
  assert.equal(none.data.rows.length, 0);
  assert.doesNotMatch(none.lines.join("\n"), /Worst rows/);
  assert.match(none.lines.join("\n"), /Capped: 8 more flagged rows are not shown\./);
});

test("a deal is stale only after more than the set number of days", () => {
  const rows = "A,Open,10,2027-01-01,2026-11-15,x,Ann,2026-12-01\nB,Open,10,2027-01-01,2026-11-14,x,Ann,2026-12-01\n";
  assert.equal(problemsOf(run(rows), "stale").deals, 1);
  assert.equal(problemsOf(run(rows, { staleDays: 31 }), "stale").deals, 0);
  assert.equal(problemsOf(run(rows, { staleDays: 1 }), "stale").deals, 2);
});

test("a close date of today is not in the past, yesterday is", () => {
  const result = run("A,Open,10,2026-12-15,2026-12-14,x,Ann,2026-12-01\nB,Open,10,2026-12-14,2026-12-14,x,Ann,2026-12-01\n");
  assert.equal(problemsOf(result, "pastClose").deals, 1);
  assert.equal(result.worst[0].name, "B");
  assert.deepEqual(result.worst[0].problems, ["Close date 2026-12-14 is in the past"]);
});

test("closed deals are left out, by the default rule or by a given list", () => {
  const rows = "A,Closed Won,10,2020-01-01,,,,\nB,won,10,2020-01-01,,,,\nC,Lost,1,,,,,\nD,Closing soon,5,2027-01-01,2026-12-14,x,Ann,2026-12-10\nE,Parked,5,2027-01-01,2026-12-14,x,Ann,2026-12-10\n";
  const standard = run(rows);
  assert.equal(standard.closed, 3);
  assert.equal(standard.open, 2);
  const custom = run(rows, { closedStages: [" parked ", "LOST"] });
  assert.equal(custom.closed, 2);
  assert.equal(custom.open, 3);
  assert.equal(pipeline.isClosed("Closed - Lost", null), true);
  assert.equal(pipeline.isClosed("Closedown review", null), false);
});

test("an amount that cannot be read counts as no amount and is counted", () => {
  const result = run("A,Open,lots,2027-01-01,2026-12-14,x,Ann,2026-12-10\nB,Open,\"$1,200\",2027-01-01,2026-12-14,x,Ann,2026-12-10\n");
  assert.equal(result.unreadable.amount, 1);
  assert.equal(problemsOf(result, "noAmount").deals, 1);
  assert.equal(result.openAmount, 1200);
});

test("dates that cannot be read are counted and not flagged", () => {
  const result = run("A,Open,10,someday,last week,x,Ann,spring\n");
  assert.deepEqual(result.unreadable, { closeDate: 1, lastActivity: 1, stageDate: 1, amount: 0 });
  assert.equal(result.flaggedCount, 0);
});

test("day_first reads 3/4/2026 as 3 April", () => {
  const rows = "A,Open,10,2027-01-01,3/4/2026,x,Ann,2026-12-10\n";
  assert.match(run(rows, { today: "2026-04-10", staleDays: 20 }).worst[0].problems[0], /No activity in 37 days/);
  assert.equal(run(rows, { today: "2026-04-10", staleDays: 20, dayFirst: true }).flaggedCount, 0);
});

test("a check with no column is listed as not checked", () => {
  const result = pipeline.analyse(csv.parse("Deal,Stage,Amount\nA,Open,\nB,Open,5\n"), { today: TODAY });
  assert.deepEqual(result.problems.map((problem) => problem.key), ["noAmount"]);
  assert.equal(result.notChecked.length, 7);
  const text = pipeline.report("f.csv", csv.parse("Deal,Stage,Amount\nA,Open,\nB,Open,5\n"), result, 10).lines.join("\n");
  assert.match(text, /Not checked: No owner\. No owner column was found\./);
});

test("columns can be named by header or position, or turned off", () => {
  const data = csv.parse("Title,Phase,Worth,Rep\nA,Open,,\nB,Done,5,Ann\n");
  const result = pipeline.analyse(data, { today: TODAY, closedStages: ["done"], columns: { name: "Title", stage: "2", amount: "worth", owner: "Rep" } });
  assert.equal(result.closed, 1);
  assert.deepEqual(result.worst[0].problems, ["No amount", "No owner"]);
  const off = pipeline.analyse(data, { today: TODAY, columns: { amount: "Worth", owner: "none", stage: "none" } });
  assert.equal(off.open, 2);
  assert.deepEqual(off.problems.map((problem) => problem.key), ["noAmount"]);
});

test("mistakes in the options are reported in words", () => {
  const fails = (options, pattern) =>
    assert.throws(() => pipeline.analyse(table("A,Open,1,,,,,\n"), options), (error) => error instanceof UsageError && pattern.test(error.message));
  fails({ today: "12/15/2026" }, /today must be a date written as YYYY-MM-DD/);
  fails({ today: "2026-02-30" }, /today must be a date/);
  fails({ today: TODAY, closedStages: [" "] }, /closed_stages needs at least one stage name/);
  fails({ today: TODAY, columns: { owner: "Nobody" } }, /owner_column: there is no column called Nobody/);
  assert.throws(() => pipeline.analyse(csv.parse("X,Y\n1,2\n"), { today: TODAY }), /None of the columns this check needs were found\. The columns are: X, Y\./);
  assert.throws(() => pipeline.analyse(csv.parse("Deal,Amount\nA,1\n"), { today: TODAY, closedStages: ["won"] }), /closed_stages needs a stage column/);
});

test("without today it uses the machine's date and says so", () => {
  const result = pipeline.analyse(table("A,Open,1,2027-01-01,2026-12-14,x,Ann,2026-12-10\n"), {});
  assert.equal(result.todayFromMachine, true);
  assert.match(pipeline.report("f.csv", table("A,Open,1,2027-01-01,2026-12-14,x,Ann,2026-12-10\n"), result, 1).lines[2], /this machine's date/);
});

test("the owner table is capped at 20 and says so", () => {
  let rows = "";
  for (let i = 1; i <= 25; i++) rows += `Deal ${i},Open,,2027-01-01,2026-12-14,x,Owner ${String(i).padStart(2, "0")},2026-12-10\n`;
  const data = table(rows);
  const made = pipeline.report("f.csv", data, pipeline.analyse(data, { today: TODAY }), 2);
  assert.equal(made.data.byOwner.length, 20);
  assert.equal(made.data.ownersNotShown, 5);
  assert.match(made.lines.join("\n"), /Capped: 5 more owners are not shown\./);
});
