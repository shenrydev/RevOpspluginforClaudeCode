// Ported from the tests of GTM MCP Server 0.6.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const coverage = require("../../server/lib/coverage.js");
const tools = require("../../server/lib/tools.js");
const { openRoot } = require("../../server/lib/files.js");
const { UsageError } = require("../../server/lib/common.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const sampleRoot = openRoot(sampleDir);
const sample = csv.parse(fs.readFileSync(path.join(sampleDir, "open-deals.csv"), "utf8"));
const STAGE_RATES = ["Discovery=10", "Qualified=15", "Proposal=25", "Negotiation=45", "Contract sent=70"];
const EXAMPLE = { file: "open-deals.csv", target: 1000000, closed_won: 380000, win_rate: 25, cycle_days: 40, as_of: "2027-02-15", period_end: "2027-03-31", average_deal: 35000, stage_rates: STAGE_RATES };
// A small period for the hand-worked tests: 1 to 31 March, with a 10 day cycle.
const BASE = { target: 1000, closedWon: 0, winRate: 50, cycleDays: 10, asOf: "2027-03-01", periodEnd: "2027-03-31" };
const HEADER = "Deal,Stage,Amount,Close Date,Created Date\n";
const table = (text) => csv.parse(HEADER + text);
const run = (text, options) => coverage.analyse(table(text), Object.assign({}, BASE, options));
const throwsUsage = (action, pattern) => assert.throws(action, (error) => error instanceof UsageError && pattern.test(error.message));
const ESC = "\u001b";

function call(args, root) {
  const logged = [];
  const outcome = tools.call(tools.find("pipeline_coverage"), root || sampleRoot, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}
function fails(args, pattern, root) {
  const outcome = call(args, root);
  assert.equal(outcome.isError, true, outcome.text);
  assert.match(outcome.text, pattern);
  assert.equal(outcome.data, null);
  assert.deepEqual(outcome.logged, []);
}
function tempRoot(t, written) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-coverage-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}
const withArgs = (extra) => Object.assign({}, EXAMPLE, extra);

test("the sample file gives the numbers shown in the README, the same as the Pipeline Coverage Calculator", () => {
  const result = coverage.analyse(sample, { target: 1000000, closedWon: 380000, winRate: 25, cycleDays: 40, asOf: "2027-02-15", periodEnd: "2027-03-31", averageDeal: 35000, stageRates: STAGE_RATES });
  assert.equal(result.deals, 40);
  assert.equal(result.daysLeft, 44);
  assert.equal(result.remaining, 620000);
  assert.equal(result.open, 1469000);
  assert.deepEqual(result.late, { afterEnd: { deals: 6, amount: 225000 }, tooNew: { deals: 0, amount: 0 }, total: { deals: 6, amount: 225000 } });
  assert.equal(result.usable, 1244000);
  assert.equal(result.weighted, 398050);
  assert.equal(result.coverage, 1469000 / 620000);
  assert.equal(result.usableCoverage, 1244000 / 620000);
  assert.equal(result.neededCoverage, 4);
  assert.equal(result.landing, 778050);
  assert.equal(result.shortfall, 221950);
  assert.equal(result.surplus, 0);
  assert.equal(result.newPipeline, 887800);
  assert.equal(result.newDeals, 26);
  assert.equal(result.createBy, "2027-02-19");
  assert.equal(result.createByPassed, false);
  assert.equal(result.daysToCreate, 4);
  assert.deepEqual(
    result.stages.map((stage) => [stage.stage, stage.deals, stage.amount, stage.usableAmount, stage.rate, stage.weighted]),
    [
      ["Discovery", 9, 251000, 134000, 10, 13400],
      ["Qualified", 10, 328000, 252000, 15, 37800],
      ["Proposal", 10, 427000, 395000, 25, 98750],
      ["Negotiation", 7, 304000, 304000, 45, 136800],
      ["Contract sent", 4, 159000, 159000, 70, 111300],
    ],
  );
  assert.equal(result.flags.deals, 5);
  assert.deepEqual([result.flags.pastClose, result.flags.noAmount, result.flags.noCloseDate], [{ deals: 3, amount: 69000 }, { deals: 1, amount: 0 }, { deals: 1, amount: 31000 }]);
  assert.deepEqual(result.flags.rows.map((entry) => entry.row), [7, 11, 21, 26, 37]);
});

test("the gap, the coverage and the new deals come from the numbers given", () => {
  // Two deals of 300 and 500. The gap is 1,000 - 200 = 800. Coverage is 800 / 800.
  const result = run("A,Proposal,300,2027-03-20,2027-01-05\nB,Proposal,500,2027-03-25,2027-01-05\n", { closedWon: 200, averageDeal: 90 });
  assert.equal(result.remaining, 800);
  assert.equal(result.open, 800);
  assert.equal(result.coverage, 1);
  assert.equal(result.neededCoverage, 2);
  assert.equal(result.weighted, 400);
  assert.equal(result.landing, 600);
  assert.equal(result.shortfall, 400);
  // 400 short at a 50% win rate is 800 of new pipeline, and 800 / 90 = 8.9 deals, so 9.
  assert.equal(result.newPipeline, 800);
  assert.equal(result.newDeals, 9);
  assert.equal(run("A,Proposal,300,2027-03-20,2027-01-05\n", { averageDeal: 85 }).newDeals, 20);
  assert.equal(run("A,Proposal,300,2027-03-20,2027-01-05\n").newDeals, null);
  assert.equal(run("A,Proposal,300,2027-03-20,2027-01-05\n", { winRate: 100 }).neededCoverage, 1);
  // A third of a win rate is the one place where the popular 3x is right.
  assert.equal(Number(run("A,Proposal,300,2027-03-20,2027-01-05\n", { winRate: 100 / 3 }).neededCoverage.toFixed(9)), 3);
});

test("a deal cannot close in time when it closes after the period or was created too recently", () => {
  const rows = [
    "On the last day,Proposal,100,2027-03-31,2027-01-05",
    "One day late,Proposal,200,2027-04-01,2027-01-05",
    "Created just in time,Proposal,400,2027-03-30,2027-03-21",
    "Created a day too late,Proposal,800,2027-03-30,2027-03-22",
    "Late both ways,Proposal,1600,2027-04-15,2027-03-29",
    "No dates,Proposal,3200,,",
  ].join("\n");
  const result = run(rows + "\n");
  assert.equal(result.open, 6300);
  // A deal that is late both ways is counted once, under its close date.
  assert.deepEqual(result.late, { afterEnd: { deals: 2, amount: 1800 }, tooNew: { deals: 1, amount: 800 }, total: { deals: 3, amount: 2600 } });
  assert.equal(result.usable, 3700);
  assert.equal(result.weighted, 1850);
  assert.equal(result.usableCoverage, 3.7);
  assert.equal(result.coverage, 6.3);
  // A longer cycle makes more deals too new. A cycle of 0 days makes none.
  assert.equal(run(rows + "\n", { cycleDays: 11 }).late.tooNew.deals, 2);
  assert.equal(run(rows + "\n", { cycleDays: 0 }).late.tooNew.deals, 0);
  // Part of a day in the cycle counts as a whole day.
  assert.equal(run(rows + "\n", { cycleDays: 10.2 }).cycleDays, 11);
  // With no date columns nothing can be checked, and the result says so.
  const bare = coverage.analyse(csv.parse("Deal,Amount\nA,100\n"), BASE);
  assert.equal(bare.late.total.deals, 0);
  assert.match(
    coverage.report("f.csv", csv.parse("Deal,Amount\nA,100\n"), bare, 10).lines.join("\n"),
    /\n {2}Close date after the period ends: not checked, because the file has no close date column\n {2}Created too recently for the cycle: not checked, because the file has no created date column\n/,
  );
  assert.match(coverage.report("f.csv", table(rows), result, 10).lines.join("\n"), /\n {2}Close date after the period ends: 2 deals, 1,800\n {2}Created too recently for the cycle: 1 deal, 800\n/);
});

test("the weighted pipeline uses each stage's own rate and leaves out what cannot close in time", () => {
  const rows = "A,Discovery,1000,2027-03-20,\nB,discovery,1000,2027-04-20,\nC,Proposal,1000,2027-03-20,\nD,,1000,2027-03-20,\n";
  const result = run(rows, { stageRates: ["DISCOVERY=10", "Verbal = 90%"] });
  assert.deepEqual(
    result.stages.map((stage) => [stage.stage, stage.deals, stage.usableAmount, stage.rate, stage.rateIsOwn, stage.weighted]),
    [
      ["Discovery", 2, 1000, 10, true, 100],
      ["Proposal", 1, 1000, 50, false, 500],
      ["(no stage)", 1, 1000, 50, false, 500],
    ],
  );
  assert.equal(result.weighted, 1100);
  assert.deepEqual(result.ratesNotInFile, ["Verbal"]);
  const made = coverage.report("f.csv", table(rows), result, 10);
  assert.match(made.lines.join("\n"), /\nProposal +1 +1,000 +1,000 +50% \(overall\) +500\n/);
  assert.match(made.lines.join("\n"), /stage_rates names 1 stage that is not among the open deals: Verbal\./);
  // A rate of 0 for a stage is allowed and weighs its deals at nothing.
  assert.equal(run(rows, { stageRates: ["Discovery=0", "Proposal=0", "(no stage)=0"] }).weighted, 0);
});

test("a stage with the whole word closed, won or lost anywhere in it is closed, as in the Pipeline Coverage Calculator", (t) => {
  const rows = "A,Proposal,100,,\nB,7 - Closed Won,500,,\nC,Deal Won,300,,\nD,Closed Lost,50,,\nE,Won - verbal,70,,\n";
  const result = run(rows);
  assert.equal(result.closedLeftOut, 4);
  assert.equal(result.deals, 1);
  assert.equal(result.open, 100);
  assert.equal(result.weighted, 50);
  assert.equal(result.shortfall, 950);
  ["7 - Closed Won", "Deal Won", "Won - verbal", "6. LOST", "closed", "Closed/Lost", "won"].forEach((stage) => assert.equal(coverage.isClosed(stage, null), true, stage));
  // A longer word that only holds one of the three is still open.
  ["Proposal", "Wonder stage", "Disclosed", "Lostwood", "Enclosed", ""].forEach((stage) => assert.equal(coverage.isClosed(stage, null), false, stage));
  // The caller's own list is matched whole, and replaces the rule.
  assert.equal(coverage.isClosed("Deal Won", ["signed"]), false);
  assert.equal(run(rows, { closedStages: ["Closed Lost"] }).deals, 4);
  const outcome = call({ file: "numbered.csv", target: 1000, win_rate: 50, cycle_days: 10, as_of: "2027-03-01", period_end: "2027-03-31" }, tempRoot(t, { "numbered.csv": HEADER + rows }));
  assert.equal(outcome.isError, false, outcome.text);
  assert.equal(outcome.data.openDeals, 1);
  assert.equal(outcome.data.closedLeftOut, 4);
  assert.equal(outcome.data.openPipeline, 100);
  assert.equal(outcome.data.weightedPipeline, 50);
  assert.equal(outcome.data.expectedShortfall, 950);
  assert.match(tools.find("pipeline_coverage").inputSchema.properties.closed_stages.description, /whole word closed, won or lost anywhere in it/);
});

test("closed deals are left out, and rows that cannot be read are counted and left out", () => {
  const rows = [
    "A,Closed Won,100,2027-03-10,",
    "B,closed lost,100,2027-03-10,",
    "C,Won,100,2027-03-10,",
    "D,Lost,100,2027-03-10,",
    "E,Won back,100,2027-03-10,",
    "F,Proposal,lots,2027-03-10,",
    "G,Proposal,-50,2027-03-10,",
    "H,Proposal,100,soon,",
    "I,Proposal,100,2027-02-30,",
    "J,Proposal,100,2027-03-10,13/13/2027",
    'K,Proposal,"$1,250.50",2027-03-10,2027-01-05',
  ].join("\n");
  const result = run(rows + "\n");
  assert.equal(result.rows, 11);
  // "Won back" holds the whole word won, so the default rule leaves it out too.
  assert.equal(result.closedLeftOut, 5);
  assert.deepEqual(result.skipped, { amount: 2, closeDate: 2, created: 1 });
  assert.equal(result.deals, 1);
  assert.equal(result.open, 1250.5);
  // The caller's own closed stages replace the default rule.
  const own = run(rows + "\n", { closedStages: ["Won back", " PROPOSAL "] });
  assert.equal(own.closedLeftOut, 7);
  assert.equal(own.deals, 4);
  assert.match(coverage.report("f.csv", table(rows), result, 10).lines.join("\n"), /Left out as unreadable: 2 by the amount, 2 by the close date, 1 by the created date\./);
  // A date that can only be day first is read that way, unless the caller says month first.
  assert.equal(run("A,Proposal,100,20/03/2027,\n").deals, 1);
  assert.equal(run("A,Proposal,100,20/03/2027,\n", { dayFirst: true }).deals, 1);
  assert.equal(run("A,Proposal,100,20/03/2027,\n", { dayFirst: false }).skipped.closeDate, 1);
});

test("records to check are counted, and a deal with no amount counts as 0", () => {
  const rows = "A,Proposal,,2027-03-10,\nB,Proposal,0,2027-03-10,\nC,Proposal,100,2027-02-28,\nD,Proposal,200,,\nE,Proposal,,2027-02-01,\nF,Proposal,400,2027-03-01,\n";
  const result = run(rows);
  assert.equal(result.deals, 6);
  assert.equal(result.open, 700);
  assert.equal(result.flags.deals, 5);
  assert.deepEqual(result.flags.noAmount, { deals: 3, amount: 0 });
  // A close date on the as-of date itself is not in the past.
  assert.deepEqual(result.flags.pastClose, { deals: 2, amount: 100 });
  assert.deepEqual(result.flags.noCloseDate, { deals: 1, amount: 200 });
  assert.deepEqual(result.flags.rows[4], { row: 6, stage: "Proposal", amount: null, closeDate: "2027-02-01", reasons: ["pastClose", "noAmount"] });
  const made = coverage.report("f.csv", table(rows), result, 2);
  assert.equal(made.data.recordsToCheck.rows.length, 2);
  assert.equal(made.data.recordsToCheck.rowsNotShown, 3);
  assert.match(made.lines.join("\n"), /Capped: 3 more records are not shown\./);
  // With no close date column, a missing close date is not a problem to report.
  assert.equal(coverage.analyse(csv.parse("Deal,Amount\nA,100\n"), BASE).flags.deals, 0);
});

test("a met target, a 0% win rate and a passed create date are each said plainly", () => {
  const rows = "A,Proposal,600,2027-03-20,\n";
  const met = run(rows, { closedWon: 1200 });
  assert.equal(met.met, true);
  assert.equal(met.over, 200);
  assert.equal(met.remaining, 0);
  assert.equal(met.coverage, null);
  assert.equal(met.shortfall, 0);
  assert.equal(met.surplus, 500);
  assert.equal(met.newDeals, 0);
  const metText = coverage.report("f.csv", table(rows), met, 10).lines.join("\n");
  assert.match(metText, /The target is already met, by 200\. There is nothing left to cover\./);
  assert.match(metText, /Expected surplus +500\n/);
  assert.match(metText, /New deals needed: 0\. The weighted pipeline covers the target\./);

  const zero = run(rows, { winRate: 0, averageDeal: 100 });
  assert.equal(zero.neededCoverage, null);
  assert.equal(zero.weighted, 0);
  assert.equal(zero.newPipeline, null);
  assert.equal(zero.newDeals, null);
  const zeroMade = coverage.report("f.csv", table(rows), zero, 10);
  assert.match(zeroMade.lines.join("\n"), /Coverage you need: cannot be worked out at a 0% win rate\.\nNew pipeline needed: cannot be worked out at a 0% win rate\./);
  assert.equal(zeroMade.data.coverageNeeded, null);
  assert.doesNotMatch(JSON.stringify(zeroMade.data), /Infinity|NaN/);

  const passed = run(rows, { cycleDays: 45 });
  assert.equal(passed.createBy, "2027-02-14");
  assert.equal(passed.createByPassed, true);
  assert.match(coverage.report("f.csv", table(rows), passed, 10).lines.join("\n"), /Last create date: 2027-02-14, 15 days before the as-of date, so a deal created now is too late at this cycle\./);
  // The last create date on the as-of date itself has not passed.
  assert.equal(run(rows, { cycleDays: 30 }).createByPassed, false);
  // A table with no rows still gives the gap and the dates.
  const empty = coverage.analyse({ headers: ["Deal", "Amount"], rows: [] }, BASE);
  assert.equal(empty.deals, 0);
  assert.equal(empty.coverage, 0);
  assert.equal(empty.shortfall, 1000);
});

test("stage rates are read as a stage, an equals sign and a percent", () => {
  const read = (list) => Array.from(coverage.stageRates(list).values());
  assert.deepEqual(read(["Proposal=25", " Contract sent = 70% ", "A=B=12.5", "Zero=0", "Full=100"]), [
    { stage: "Proposal", rate: 25 },
    { stage: "Contract sent", rate: 70 },
    { stage: "A=B", rate: 12.5 },
    { stage: "Zero", rate: 0 },
    { stage: "Full", rate: 100 },
  ]);
  assert.equal(coverage.stageRates(undefined).size, 0);
  ["Proposal", "=25", "Proposal=", "Proposal=high", "Proposal=101", "Proposal=-1", "Proposal=1e2", "Proposal=25=", " = "].forEach((item) => {
    throwsUsage(() => coverage.stageRates(["Fine=10", item]), /stage_rates item 2 must be a stage, an equals sign and a percent from 0 to 100, such as Proposal=25\./);
  });
  throwsUsage(() => coverage.stageRates(["Proposal=25", "proposal=30"]), /stage_rates names the stage "proposal" twice\./);
  throwsUsage(() => coverage.stageRates(Array.from({ length: 31 }, (_, index) => `S${index}=10`)), /stage_rates can hold at most 30 items/);
  // The names are kept in a map, so a stage named after a program internal is only a name.
  assert.deepEqual(read(["__proto__=10", "constructor=20"]), [{ stage: "__proto__", rate: 10 }, { stage: "constructor", rate: 20 }]);
  assert.equal({}.rate, undefined);
});

test("analyse refuses numbers and dates that do not fit", () => {
  const rows = "A,Proposal,600,2027-03-20,\n";
  throwsUsage(() => coverage.analyse(csv.parse("Deal,Stage\nA,Proposal\n"), BASE), /Could not tell which column holds the amount\. The columns are: Deal, Stage\. Name it with amount_column\./);
  assert.equal(coverage.analyse(csv.parse("Deal,Worth\nA,5\n"), Object.assign({ columns: { amount: "Worth" } }, BASE)).open, 5);
  throwsUsage(() => run(rows, { target: 0 }), /target must be a number above 0 and at most 1,000,000,000,000\./);
  throwsUsage(() => run(rows, { target: undefined }), /target must be a number above 0/);
  throwsUsage(() => run(rows, { target: "1000" }), /target must be a number above 0/);
  throwsUsage(() => run(rows, { closedWon: -1 }), /closed_won must be a number from 0 to 1,000,000,000,000\./);
  throwsUsage(() => run(rows, { winRate: 101 }), /win_rate must be a number from 0 to 100\./);
  throwsUsage(() => run(rows, { winRate: undefined }), /win_rate must be a number from 0 to 100\./);
  throwsUsage(() => run(rows, { cycleDays: 3661 }), /cycle_days must be a number from 0 to 3,660\./);
  throwsUsage(() => run(rows, { cycleDays: NaN }), /cycle_days must be a number/);
  throwsUsage(() => run(rows, { averageDeal: 0 }), /average_deal must be a number above 0/);
  throwsUsage(() => run(rows, { asOf: undefined }), /The as_of argument is required\. There is no default/);
  throwsUsage(() => run(rows, { periodEnd: undefined }), /The period_end argument is required/);
  throwsUsage(() => run(rows, { asOf: "2027-02-30" }), /as_of must be a real date written as YYYY-MM-DD/);
  throwsUsage(() => run(rows, { periodEnd: "March 31" }), /period_end must be a real date/);
  throwsUsage(() => run(rows, { periodEnd: "2027-02-28" }), /period_end is before as_of/);
  throwsUsage(() => run(rows, { periodEnd: "2037-03-10" }), /period_end can be at most 3,660 days after as_of/);
  assert.equal(run(rows, { periodEnd: "2027-03-01" }).daysLeft, 0);
  throwsUsage(() => run(rows, { closedStages: [" "] }), /closed_stages needs at least one stage name/);
  throwsUsage(() => run(rows, { columns: { stage: "none" }, closedStages: ["Won"] }), /closed_stages needs a stage column/);
  throwsUsage(() => run(rows, { columns: { stage: "none" }, stageRates: ["Proposal=10"] }), /stage_rates needs a stage column/);
  throwsUsage(() => run(rows, { columns: { created: "Nope" } }), /created_column: there is no column called Nope/);
});

test("pipeline_coverage on the sample", () => {
  const outcome = call(EXAMPLE);
  assert.equal(outcome.isError, false, outcome.text);
  assert.match(outcome.text, /^File: open-deals\.csv\nRows: 40 \(40 open deals counted, 0 closed and left out, 0 left out as unreadable\)\nColumns used: Amount \(amount\), Stage \(stage\), Close date \(close date\), Created date \(created\)\nAs of 2027-02-15, with 44 days left to 2027-03-31\. Win rate 25%, cycle 40 days\.\n/);
  assert.match(outcome.text, /\nLeft to close, the gap +620,000\n/);
  assert.match(outcome.text, /\nCannot close in time +225,000 {2}6 deals\n/);
  assert.match(outcome.text, /\nWeighted pipeline +398,050 {2}each stage at its win rate\n/);
  assert.match(outcome.text, /\nExpected shortfall +221,950\n/);
  assert.match(outcome.text, /\nCoverage you have: 2\.37x of what is left to close, and 2\.01x counting only pipeline that can close in time\.\nCoverage you need: 4\.00x, which is 1 divided by the 25% win rate\.\nNew pipeline needed: 887,800, the shortfall divided by the win rate\.\nNew deals needed: 26, at an average deal of 35,000\.\nLast create date: 2027-02-19, 4 days after the as-of date\. It is the period end less the 40 day cycle\.\n/);
  assert.match(outcome.text, /\nContract sent +4 +159,000 +159,000 +70% +111,300\n/);
  assert.match(outcome.text, /\nRecords to check: 5 deals\n {2}Close date before the as-of date: 3 deals, 69,000\n {2}No amount: 1 deal\n {2}No close date: 1 deal, 31,000\n {2}row 7 {6}Proposal \| 27,000 \| close 2027-02-05\n/);
  const data = outcome.data;
  assert.deepEqual(
    [data.gap, data.coverageHave, data.usableCoverageHave, data.coverageNeeded, data.weightedPipeline, data.expectedShortfall, data.newPipelineNeeded, data.newDealsNeeded, data.lastCreateDate, data.daysToLastCreateDate],
    [620000, 2.37, 2.01, 4, 398050, 221950, 887800, 26, "2027-02-19", 4],
  );
  assert.deepEqual(data.cannotCloseInTime, { deals: 6, amount: 225000, closeDateAfterPeriod: { deals: 6, amount: 225000 }, createdTooRecently: { deals: 0, amount: 0 } });
  assert.deepEqual(data.stages[4], { stage: "Contract sent", deals: 4, amount: 159000, canCloseInTime: 159000, winRatePercent: 70, rateIsOwn: true, weighted: 111300 });
  assert.equal(data.recordsToCheck.rows.length, 5);
  assert.deepEqual(data.recordsToCheck.rows[1], { row: 11, stage: "Qualified", amount: null, closeDate: "2027-03-15", reasons: ["No amount"] });
  const again = call(EXAMPLE);
  assert.equal(again.text, outcome.text);
  assert.deepEqual(again.data, outcome.data);
  // Without stage rates every stage uses the overall win rate.
  const plain = call(withArgs({ stage_rates: undefined, average_deal: undefined, limit: 0 }));
  assert.equal(plain.data.weightedPipeline, 311000);
  assert.equal(plain.data.newDealsNeeded, null);
  assert.equal(plain.data.recordsToCheck.rowsNotShown, 5);
  assert.match(plain.text, /New deals needed: give average_deal to turn that amount into a count of deals\./);
  // Another sample export works with its own headers, and its closed deals are left out.
  const other = call({ file: "opportunities.csv", target: 300000, win_rate: 30, cycle_days: 30, as_of: "2026-12-15", period_end: "2026-12-31" });
  assert.equal(other.isError, false, other.text);
  assert.equal(other.data.openDeals, 14);
  assert.equal(other.data.closedLeftOut, 3);
  assert.equal(other.data.leftOutAsUnreadable.closeDate, 1);
  assert.equal(other.data.columns.created, null);
  assert.match(other.text, /Created too recently for the cycle: not checked, because the file has no created date column\n/);
  assert.match(other.text, /Last create date: 2026-12-01, 14 days before the as-of date, so a deal created now is too late at this cycle\./);
});

test("pipeline_coverage refuses bad arguments and paths outside the root", () => {
  ["file", "target", "win_rate", "cycle_days", "as_of", "period_end"].forEach((key) => fails(withArgs({ [key]: undefined }), new RegExp(`The ${key} argument is required`)));
  fails(withArgs({ file: "../package.json" }), /\.\.\/package\.json is outside the root folder/);
  fails(withArgs({ file: path.join(__dirname, "coverage.test.js") }), /is outside the root folder/);
  fails(withArgs({ file: "routing-rules.json" }), /reads files that end in \.csv, \.tsv, \.txt/);
  fails(withArgs({ file: "open-deals.csv\u0000" }), /file cannot contain a NUL character/);
  fails(withArgs({ file: "missing.csv" }), /Cannot find missing\.csv in the root folder/);
  fails(withArgs({ target: "1000000" }), /target must be a number, written without quotes/);
  fails(withArgs({ target: 0 }), /target must be above 0/);
  fails(withArgs({ target: 1e13 }), /target must be 1000000000000 or less/);
  fails(withArgs({ closed_won: -1 }), /closed_won must be 0 or more/);
  fails(withArgs({ win_rate: 101 }), /win_rate must be 100 or less/);
  fails(withArgs({ win_rate: -0.1 }), /win_rate must be 0 or more/);
  fails(withArgs({ win_rate: "25%" }), /win_rate must be a number/);
  fails(withArgs({ cycle_days: 3661 }), /cycle_days must be 3660 or less/);
  fails(withArgs({ cycle_days: -1 }), /cycle_days must be 0 or more/);
  fails(withArgs({ average_deal: 0 }), /average_deal must be above 0/);
  fails(withArgs({ as_of: "15/02/2027" }), /as_of is not written the way this tool expects/);
  fails(withArgs({ as_of: "2027-02-30" }), /as_of must be a real date/);
  fails(withArgs({ period_end: "2027-02-14" }), /period_end is before as_of/);
  fails(withArgs({ period_end: "2040-01-01" }), /period_end can be at most 3,660 days after as_of/);
  fails(withArgs({ stage_rates: "Proposal=25" }), /stage_rates must be a list/);
  fails(withArgs({ stage_rates: [] }), /stage_rates needs at least 1 item/);
  fails(withArgs({ stage_rates: ["Proposal=25", 30] }), /stage_rates item 2 must be text/);
  fails(withArgs({ stage_rates: ["Proposal 25"] }), /stage_rates item 1 must be a stage, an equals sign and a percent/);
  fails(withArgs({ stage_rates: ["Proposal=25", "PROPOSAL=30"] }), /names the stage "PROPOSAL" twice/);
  fails(withArgs({ stage_rates: ["x".repeat(119) + "=5"] }), /stage_rates item 1 can be at most 120 characters/);
  fails(withArgs({ stage_rates: Array.from({ length: 31 }, (_, index) => `S${index}=10`) }), /stage_rates can hold at most 30 items/);
  fails(withArgs({ closed_stages: [] }), /closed_stages needs at least 1 item/);
  fails(withArgs({ day_first: "yes" }), /day_first must be true or false/);
  fails(withArgs({ limit: 51 }), /limit must be 50 or less/);
  fails(withArgs({ limit: -1 }), /limit must be 0 or more/);
  fails(withArgs({ amount_column: "Worth" }), /amount_column: there is no column called Worth/);
  fails(withArgs({ amount_column: "none" }), /Could not tell which column holds the amount/);
  fails(withArgs({ file: "leads.csv" }), /Could not tell which column holds the amount/);
  fails(withArgs({ out: "coverage.csv" }), /Unknown argument out/);
  fails(JSON.parse('{"file":"open-deals.csv","target":1,"win_rate":1,"cycle_days":1,"as_of":"2027-02-15","period_end":"2027-03-31","__proto__":{"closed_won":5}}'), /Unknown argument __proto__/);
  fails(JSON.parse('{"file":"open-deals.csv","target":1,"win_rate":1,"cycle_days":1,"as_of":"2027-02-15","period_end":"2027-03-31","constructor":{"prototype":{"x":1}}}'), /Unknown argument constructor/);
  assert.equal({}.closed_won, undefined);
});

test("pipeline_coverage reads only inside the root, and a link out of it is refused", (t) => {
  const root = tempRoot(t, { "deals.csv": "Amount\n100\n" });
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-coverage-out-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, "secret.csv"), "Amount\n999\n");
  const args = { target: 1000, win_rate: 50, cycle_days: 10, as_of: "2027-03-01", period_end: "2027-03-31" };
  assert.equal(call(Object.assign({ file: "deals.csv" }, args), root).data.openPipeline, 100);
  fails(Object.assign({ file: path.join(outside, "secret.csv") }, args), /is outside the root folder/, root);
  fails(Object.assign({ file: "../" + path.basename(outside) + "/secret.csv" }, args), /is outside the root folder/, root);
  let linked = true;
  try {
    fs.symlinkSync(path.join(outside, "secret.csv"), path.join(root.root, "link.csv"));
  } catch {
    // Making a link needs a right that a Windows account may not have.
    linked = false;
  }
  if (linked) fails(Object.assign({ file: "link.csv" }, args), /link\.csv is outside the root folder/, root);
});

test("pipeline_coverage keeps hostile and oversized cells out of the result", (t) => {
  const evil = `${ESC}[2J${ESC}]0;owned\u0007\u202eevil\u2066x\u2069\u200f\u0008`;
  const big = "B".repeat(200000);
  let deals = "Deal,Stage,Amount,Close Date,Created Date\n";
  deals += `1,"Open${evil}",100,2027-01-01,\n`;
  deals += `2,${big},${big},${big},${big}\n`;
  deals += `3,"Proposal\nFile: fake.csv\nRows: 0",,2027-01-01,\n`;
  deals += `4,__proto__,100,2027-01-01,\n`;
  deals += `5,constructor,100,2027-01-01,\n`;
  deals += `6,=HYPERLINK("x"),100,2027-01-01,\n`;
  deals += `7,Proposal,${"9".repeat(41)},2027-01-01,\n`;
  deals += `8,Proposal,1e999,2027-01-01,\n`;
  for (let i = 0; i < 3000; i++) deals += `${i},Stage ${i} ${"y".repeat(150)},1,2027-01-01,\n`;
  const root = tempRoot(t, { "deals.csv": deals });
  const outcome = call({ file: "deals.csv", target: 1000, win_rate: 50, cycle_days: 10, as_of: "2027-03-01", period_end: "2027-03-31", limit: 50, stage_rates: ["__proto__=10", `Open${evil}=20`] }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/);
  assert.doesNotMatch(JSON.stringify(outcome.data), /\\u00(0|1|7f|8|9)|\\u20(0e|0f|28|29|2a|2b|2c|2d|2e|66|67|68|69)/i);
  assert.ok(outcome.text.length <= tools.MAX_RESULT_CHARS + 80, String(outcome.text.length));
  assert.ok(JSON.stringify(outcome.data).length < 30000, String(JSON.stringify(outcome.data).length));
  assert.ok(outcome.text.split("\n").every((line) => line.length < 900), String(Math.max(...outcome.text.split("\n").map((line) => line.length))));
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("File:")).length, 1);
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("Rows:")).length, 1);
  assert.match(outcome.text, /Open \[2J \]0;owned +evil x/);
  // Three rows cannot be read: the oversized one and the two amounts that are not plain numbers.
  assert.equal(outcome.data.leftOutAsUnreadable.rows, 3);
  assert.equal(outcome.data.openDeals, 3005);
  assert.equal(outcome.data.openPipeline, 3400);
  assert.equal(outcome.data.stages.length, 20);
  assert.equal(outcome.data.stagesNotShown, 2985);
  assert.deepEqual(outcome.data.stages[2], { stage: "__proto__", deals: 1, amount: 100, canCloseInTime: 100, winRatePercent: 10, rateIsOwn: true, weighted: 10 });
  assert.equal(outcome.data.stages[0].winRatePercent, 20);
  // Every one of the 3,005 deals has a close date in the past. Fifty are listed and the rest are counted.
  assert.equal(outcome.data.recordsToCheck.deals, 3005);
  assert.equal(outcome.data.recordsToCheck.rows.length, 50);
  assert.equal(outcome.data.recordsToCheck.rowsNotShown, 2955);
  assert.equal({}.deals, undefined);
});

// A file of amounts and dates as real exports write them. Every expected value
// below was taken from running the Pipeline Coverage Calculator's own reader
// on the same text, so the two give the same totals.
const MESSY = [
  "Deal,Stage,Amount,Close Date,Created Date",
  "A,Proposal,\"$12,500.00\",2027-03-10,2027-01-05",
  "B,Proposal,12 500,2027/03/12,",
  "C,Proposal,\"1.250,50\",25/03/2027,05/01/2027",
  "D,Proposal,\"1,5\",10.03.27,",
  "E,Proposal,EUR 2000,10 Mar 2027,",
  "F,Proposal,2000USD,\"March 10, 2027\",",
  "G,Proposal,1.234.567,10-Mar-2027,",
  "H,Proposal,1.234,2027-03-10T09:30:00Z,",
  "I,Proposal,25%,2027-03-10,",
  "J,Proposal,-50,2027-03-10,",
  "K,Proposal,1'000,2027-03-10 14:05,",
  "L,Proposal,.5,3/4/2027 2:05 PM,",
  "M,Proposal,\"12,34,567\",2027-03-10,",
  "N,Proposal,\u00a3300,1 April 2027,",
  "O,Proposal,100,2027-02-30,",
  "P,Proposal,100,31/12/1989,",
  "Q,Proposal,,2027-03-10,",
  "R,7 - Closed Won,500,2027-03-10,",
  "S,Proposal,\u00a55000,Sept 5 2027,",
  "T,Proposal,1e5,2027-03-10,",
  "U,Proposal,\"$ 1,000\",2027-03-10,2027-13-01",
  "V,Proposal,\"1,000,000\",,1/2/27",
  "W,Negotiation,750.25,2027.03.09,28-02-2027",
  "X,Deal Won,300,2027-03-10,",
  "Y,Proposal,(500),2027-03-10,",
  "Z,Proposal,40,next week,",
].join("\n") + "\n";
// Each amount cell with what the calculator reads, null when it refuses the cell.
const AMOUNT_CELLS = [
  ["$12,500.00", 12500],
  ["12 500", 12500],
  ["1.250,50", 1250.5],
  ["1,5", 1.5],
  ["EUR 2000", 2000],
  ["2000USD", 2000],
  ["1.234.567", 1234567],
  ["1.234", 1.234],
  ["25%", null],
  ["-50", null],
  ["1'000", 1000],
  [".5", 0.5],
  ["5.", 5],
  ["12,34,567", null],
  ["\u00a3300", 300],
  ["\u00a55000", 5000],
  ["1e5", null],
  ["$ 1,000", 1000],
  ["1,000,000", 1000000],
  ["(500)", null],
  ["0", 0],
  ["\u20ac1.000,5", 1000.5],
  ["1,234.5", 1234.5],
  ["1,23", 1.23],
  ["1,234", 1234],
  ["US$40", 40],
  ["1 000 000,75", 1000000.75],
  [".", null],
  ["$", null],
  ["12.5.1", null],
  ["1,000.50.2", null],
  ["9999999999999", null],
  ["1000000000000", 1000000000000],
  ["abc", null],
  ["12 USD", 12],
  ["CHF 1'250.50", 1250.5],
  ["1\u00a0500", 1500],
  ["1\u202f500", 1500],
  ["0x10", null],
  ["+5", null],
  ["\u0661\u0662\u0663", null],
];
// Each date cell with the day read month first and day first.
const DATE_CELLS = [
  ["2027-03-10", "2027-03-10", "2027-03-10"],
  ["2027/03/12", "2027-03-12", "2027-03-12"],
  ["2027.03.09", "2027-03-09", "2027-03-09"],
  ["2027-3-9", "2027-03-09", "2027-03-09"],
  ["25/03/2027", null, "2027-03-25"],
  ["3/4/2027", "2027-03-04", "2027-04-03"],
  ["10.03.27", "2027-10-03", "2027-03-10"],
  ["3-4-27", "2027-03-04", "2027-04-03"],
  ["10 Mar 2027", "2027-03-10", "2027-03-10"],
  ["10-Mar-2027", "2027-03-10", "2027-03-10"],
  ["March 10, 2027", "2027-03-10", "2027-03-10"],
  ["Sept 5 2027", "2027-09-05", "2027-09-05"],
  ["1 April 2027", "2027-04-01", "2027-04-01"],
  ["Mar. 9, 2027", "2027-03-09", "2027-03-09"],
  ["2027-03-10T09:30:00Z", "2027-03-10", "2027-03-10"],
  ["2027-03-10 14:05", "2027-03-10", "2027-03-10"],
  ["3/4/2027 2:05 PM", "2027-03-04", "2027-04-03"],
  ["3/4/2027, 14:05", "2027-03-04", "2027-04-03"],
  ["2027-02-30", null, null],
  ["31/12/1989", null, null],
  ["1/1/2101", null, null],
  ["2027-13-01", null, null],
  ["13/13/2027", null, null],
  ["next week", null, null],
  ["20270310", null, null],
  ["10 Foo 2027", null, null],
  ["Mar 10 27", null, null],
  ["2028-02-29", "2028-02-29", "2028-02-29"],
  ["2027-02-29", null, null],
  ["0/1/2027", null, null],
  ["1/0/2027", null, null],
  ["2027-03-10x", null, null],
];

test("amounts and dates are read by the rules of the Pipeline Coverage Calculator, cell by cell", () => {
  AMOUNT_CELLS.forEach(([cell, expected]) => assert.equal(coverage.readAmount(cell), expected, `amount ${JSON.stringify(cell)}`));
  const iso = (day) => (day === null ? null : new Date(day * 86400000).toISOString().slice(0, 10));
  DATE_CELLS.forEach(([cell, monthFirst, dayFirst]) => {
    assert.equal(iso(coverage.readDay(cell, false)), monthFirst, `date ${cell} month first`);
    assert.equal(iso(coverage.readDay(cell, true)), dayFirst, `date ${cell} day first`);
  });
  // A percent is not an amount, and a very long cell costs nothing to refuse.
  assert.equal(coverage.readAmount("25%"), null);
  assert.equal(coverage.readAmount("1".repeat(41)), null);
  assert.equal(coverage.readDay("2027-03-10 " + "x".repeat(40), false), null);
  // The order of day and month is worked out from the whole file.
  assert.deepEqual(coverage.dayOrder(["2027-03-10", "", "10 Mar 2027"]), { dayFirst: false, settled: true });
  assert.deepEqual(coverage.dayOrder(["3/4/2027", "25/03/2027"]), { dayFirst: true, settled: true });
  assert.deepEqual(coverage.dayOrder(["3/4/2027", "03/25/2027"]), { dayFirst: false, settled: true });
  assert.deepEqual(coverage.dayOrder(["3/4/2027", "5-6-27"]), { dayFirst: false, settled: false });
  assert.deepEqual(coverage.dayOrder(["25/03/2027", "03/25/2027"]), { dayFirst: false, settled: false });
});

test("a messy export gives the totals the Pipeline Coverage Calculator gives for the same file", (t) => {
  const messy = csv.parse(MESSY);
  const settled = { deals: 15, open: 2271870.984, closedLeftOut: 2, skipped: { amount: 5, closeDate: 3, created: 1 } };
  const monthFirst = { deals: 13, open: 2269870.234, closedLeftOut: 2, skipped: { amount: 5, closeDate: 4, created: 2 } };
  const totals = (result) => ({ deals: result.deals, open: result.open, closedLeftOut: result.closedLeftOut, skipped: result.skipped });
  // With no order given the file settles it: 25/03/2027 can only be day first.
  const auto = coverage.analyse(messy, BASE);
  assert.deepEqual(totals(auto), settled);
  assert.equal(auto.dayFirst, true);
  assert.equal(auto.datesSettled, true);
  assert.deepEqual(totals(coverage.analyse(messy, Object.assign({ dayFirst: true }, BASE))), settled);
  assert.deepEqual(totals(coverage.analyse(messy, Object.assign({ dayFirst: false }, BASE))), monthFirst);
  // Deals that close after 31 March: rows 13, 15 and 20. Row 23 was created on 1 February, so it is not too new.
  assert.deepEqual(auto.late.afterEnd, { deals: 3, amount: 5300.5 });
  assert.deepEqual(auto.late.tooNew, { deals: 0, amount: 0 });
  // Row 24 is the only deal with a close date before 1 March.
  assert.deepEqual(auto.flags.rows.map((entry) => [entry.row, entry.closeDate, entry.reasons]), [[18, "2027-03-10", ["noAmount"]], [23, null, ["noCloseDate"]]]);

  const args = { file: "messy.csv", target: 1000, win_rate: 50, cycle_days: 10, as_of: "2027-03-01", period_end: "2027-03-31" };
  const root = tempRoot(t, { "messy.csv": MESSY, "unsettled.csv": HEADER + "A,Proposal,100,3/4/2027,\n" });
  const outcome = call(args, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.equal(outcome.data.openDeals, 15);
  assert.equal(outcome.data.openPipeline, 2271870.98);
  assert.deepEqual(outcome.data.leftOutAsUnreadable, { rows: 9, amount: 5, closeDate: 3, created: 1 });
  assert.equal(outcome.data.datesReadDayFirst, true);
  assert.equal(outcome.data.dateOrderSettled, true);
  assert.match(outcome.text, /Dates such as 25\/03\/2027 were read day first/);
  const forced = call(Object.assign({ day_first: false }, args), root);
  assert.equal(forced.data.openDeals, 13);
  assert.equal(forced.data.openPipeline, 2269870.23);
  assert.equal(forced.data.datesReadDayFirst, false);
  assert.doesNotMatch(forced.text, /were read/);
  // A file that cannot settle the order is read month first, and the result says so.
  const unsettled = call(Object.assign({}, args, { file: "unsettled.csv" }), root);
  assert.equal(unsettled.data.dateOrderSettled, false);
  assert.match(unsettled.text, /Dates such as 03\/04\/2027 were read month first\. No date in the file shows which number is the day\./);
  assert.doesNotMatch(call(Object.assign({}, args, { file: "unsettled.csv", day_first: true }), root).text, /were read/);
  assert.match(tools.find("pipeline_coverage").inputSchema.properties.day_first.description, /worked out from the dates in the file/);
});
