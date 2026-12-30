// Ported from the tests of GTM Agent Skills 0.6.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, stageRateList, readAmount, readDay, dayOrder } = require("../../skills/pipeline-coverage/scripts/coverage.js");
const csv = require("../../skills/pipeline-coverage/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "pipeline-coverage", "scripts", "coverage.js");
const sample = path.join(__dirname, "..", "..", "skills", "pipeline-coverage", "sample", "open-deals.csv");

function coverage(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-coverage-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "deals.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(coverage(...argv, "--json").out);
// The inputs of the Pipeline Coverage Calculator's built-in example.
const QUICK = ["--target", "1000000", "--closed-won", "380000", "--win-rate", "25", "--cycle-days", "40", "--avg-deal", "35000", "--period-end", "2027-03-31", "--today", "2027-02-15"];
const RATES = ["--stage-rates", "Discovery=10,Qualified=15,Proposal=25,Negotiation=45,Contract=70"];
const HEADER = "Deal,Stage,Amount,Close Date,Created Date,Owner\n";
// A small period: today is March 1 and the period ends March 31.
const BASE = ["--target", "1000", "--win-rate", "50", "--period-end", "2027-03-31", "--today", "2027-03-01"];

test("the sample gives the same numbers as the Pipeline Coverage Calculator's example", () => {
  const result = coverage(sample, ...QUICK, ...RATES);
  assert.equal(result.code, 0);
  assert.match(result.out, /^Today: 2027-02-15$/m);
  assert.match(result.out, /^Period ends: 2027-03-31 \(in 44 days\)$/m);
  assert.match(result.out, /Columns used: Amount \(amount\), Stage \(stage\), Close date \(close date\), Created date \(created\), Owner \(owner\), Deal \(name\)/);
  assert.match(result.out, /Rows: 40 \(40 open deals, 0 left out as closed, 0 skipped\)/);
  assert.match(result.out, /^Short by 221,950\. You need 26 more deals created by 2027-02-19\.$/m);
  assert.match(result.out, /^Target\s+1,000,000$/m);
  assert.match(result.out, /^Closed won so far\s+380,000$/m);
  assert.match(result.out, /^Gap to target\s+620,000$/m);
  assert.match(result.out, /^Open pipeline\s+1,469,000 in 40 deals$/m);
  assert.match(result.out, /^Cannot close in time\s+225,000 in 6 deals$/m);
  assert.match(result.out, /^Usable pipeline\s+1,244,000$/m);
  assert.match(result.out, /^Coverage you have \(usable pipeline \/ gap\)\s+2\.0x$/m);
  assert.match(result.out, /^Coverage you need \(1 \/ win rate\)\s+4\.0x at a 25% win rate$/m);
  assert.match(result.out, /^Weighted pipeline \(by stage\)\s+398,050$/m);
  assert.match(result.out, /^Expected landing \(closed won \+ weighted\)\s+778,050$/m);
  assert.match(result.out, /^Short of target by\s+221,950$/m);
  assert.match(result.out, /^New pipeline needed\s+887,800$/m);
  assert.match(result.out, /^New deals needed\s+26 at 35,000 each$/m);
  assert.match(result.out, /^Last day to create a deal that can close in time\s+2027-02-19 \(in 4 days\)$/m);
  assert.match(result.out, /The "3x" rule of thumb is only right at a 33\.3% win rate\. Yours is below that, so you need more than 3x\./);
  assert.match(result.out, /^Discovery\s+9\s+251,000\s+134,000\s+10%\s+13,400$/m);
  assert.match(result.out, /^Qualified\s+10\s+328,000\s+252,000\s+15%\s+37,800$/m);
  assert.match(result.out, /^Proposal\s+10\s+427,000\s+395,000\s+25%\s+98,750$/m);
  assert.match(result.out, /^Negotiation\s+7\s+304,000\s+304,000\s+45%\s+136,800$/m);
  assert.match(result.out, /^Contract\s+4\s+159,000\s+159,000\s+70%\s+111,300$/m);
  assert.match(result.out, /^Priya\s+10\s+413,000\s+321,000\s+105,400\s+155,000\s+2\.1x\s+49,600$/m);
  assert.match(result.out, /^Jordan\s+10\s+329,000\s+288,000\s+76,350\s+155,000\s+1\.9x\s+78,650$/m);
  assert.match(result.out, /Deals to check: 5 \(3 with a close date that has passed, 1 with no close date, 1 with no amount\)\./);
  assert.match(result.out, /^  row 11\s+No amount\s+Example deal 10 \| Qualified \| Avery$/m);
});

test("the JSON carries the same figures as numbers", () => {
  const result = json(sample, ...QUICK, ...RATES);
  assert.equal(result.headline, "Short by 221,950. You need 26 more deals created by 2027-02-19.");
  assert.deepEqual(
    [result.gapToTarget, result.openPipeline, result.usablePipeline, result.weightedPipeline, result.expectedLanding, result.shortOfTarget, result.newPipelineNeeded, result.newDealsNeeded],
    [620000, 1469000, 1244000, 398050, 778050, 221950, 887800, 26],
  );
  assert.deepEqual(result.coverage, { have: 2, haveCountingAllOpen: 2.4, needed: 4 });
  assert.deepEqual(result.cannotCloseInTime, { total: { deals: 6, amount: 225000 }, closeDateAfterPeriod: { deals: 6, amount: 225000 }, createdTooRecently: { deals: 0, amount: 0 } });
  assert.deepEqual([result.lastDayToCreate, result.daysToCreate, result.lastDayToCreatePassed, result.daysLeft], ["2027-02-19", 4, false, 44]);
  assert.deepEqual(result.dealsToCheck.closeDatePassed, { deals: 3, amount: 69000 });
  assert.deepEqual(result.dealsToCheck.noCloseDate, { deals: 1, amount: 31000 });
  assert.deepEqual([result.dealsToCheck.total, result.dealsToCheck.noAmount], [5, 1]);
  assert.deepEqual(result.dealsToCheck.list.map((deal) => deal.row), [7, 11, 21, 26, 37]);
  assert.deepEqual(result.byOwner.map((owner) => [owner.owner, owner.expectedGap]), [["Priya", 49600], ["Avery", 43500], ["Mateo", 50200], ["Jordan", 78650]]);
  assert.equal(result.targetMet, false);
});

test("without stage rates every stage uses the overall win rate", () => {
  const result = json(sample, ...QUICK);
  // 1,244,000 of usable pipeline at 25%.
  assert.deepEqual([result.weightedPipeline, result.expectedLanding, result.shortOfTarget, result.newPipelineNeeded, result.newDealsNeeded], [311000, 691000, 309000, 1236000, 36]);
  assert.deepEqual(result.byStage.map((stage) => [stage.winRate, stage.rateIsOwn]), Array(5).fill([25, false]));
  const text = coverage(sample, ...QUICK).out;
  assert.match(text, /Win rate: 25%\. No stage rates were given, so every stage uses it\./);
  assert.match(text, /^Weighted pipeline\s+311,000$/m);
  assert.match(text, /^Short by 309,000\. You need 36 more deals created by 2027-02-19\.$/m);
});

test("a deal that cannot close in time is left out of usable pipeline", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Proposal,100,2027-03-31,2027-01-01,Ada\n" + // closes on the last day: usable
      "B,Proposal,200,2027-04-01,2027-01-01,Ada\n" + // closes the day after: too late
      "C,Proposal,400,2027-03-20,2027-02-20,Bo\n" + // created 20 Feb, plus 40 days is 1 April: too new
      "D,Proposal,800,2027-03-20,2027-02-19,Bo\n" + // plus 40 days is 31 March: usable
      "E,Proposal,1600,,2027-02-25,Bo\n" + // no close date, and too new
      "F,Proposal,3200,2027-05-01,2027-02-25,Cy\n", // both: counted once, as a late close date
  );
  const result = json(file, ...BASE, "--cycle-days", "40");
  assert.equal(result.openPipeline, 6300);
  assert.deepEqual(result.cannotCloseInTime, { total: { deals: 4, amount: 5400 }, closeDateAfterPeriod: { deals: 2, amount: 3400 }, createdTooRecently: { deals: 2, amount: 2000 } });
  assert.equal(result.usablePipeline, 900);
  assert.deepEqual(result.coverage, { have: 0.9, haveCountingAllOpen: 6.3, needed: 2 });
  assert.equal(result.weightedPipeline, 450);
  assert.equal(result.shortOfTarget, 550);
  assert.equal(result.newPipelineNeeded, 1100);
  assert.equal(result.newDealsNeeded, null);
  const text = coverage(file, ...BASE, "--cycle-days", "40").out;
  assert.match(text, /Cannot close in time: 4 deals, 5,400\. Left out of usable pipeline\./);
  assert.match(text, /Close date after the period ends: 2 deals, 3,400/);
  assert.match(text, /Created so recently that a 40 day cycle runs past the end: 2 deals, 2,000/);
  assert.match(text, /^Short by 550\. That takes 1,100 of new pipeline, but the last day to create a deal and still close it in this period was 2027-02-19\./m);
  // Without a cycle length no deal is too new, and there is no last create day.
  const loose = json(file, ...BASE);
  assert.deepEqual(loose.cannotCloseInTime.createdTooRecently, { deals: 0, amount: 0 });
  assert.equal(loose.usablePipeline, 2900);
  assert.equal(loose.lastDayToCreate, null);
  assert.match(coverage(file, ...BASE).out, /Sales cycle: not given, so no deal is counted as too new and no last create day is worked out\. Pass --cycle-days\./);
  assert.match(coverage(file, ...BASE).out, /^On pace\. Expected landing is 1,450, which is 450 over the target\.$/m);
});

test("closed rows are left out, unreadable rows are skipped, and both are counted", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Proposal,100,2027-03-10,2027-01-01,Ada\n" +
      "B,Closed Won,5000,2027-02-01,2027-01-01,Ada\n" +
      "C,closed lost,700,2027-02-01,2027-01-01,Ada\n" +
      "D,Won,700,2027-02-01,2027-01-01,Ada\n" +
      "E,Proposal,lots,2027-03-10,2027-01-01,Ada\n" +
      "F,Proposal,-50,2027-03-10,2027-01-01,Ada\n" +
      "G,Proposal,100,March 10,2027-01-01,Ada\n" +
      "H,Proposal,100,2027-03-10,13/13/2027,Ada\n" +
      "I,Wonderful fit,\"$1,250.50\",2027-03-10,2027-01-01,\n" +
      "J,,0,2027-03-10,2027-01-01,Bo\n",
  );
  const result = json(file, ...BASE);
  assert.deepEqual([result.rows, result.openDeals, result.closedLeftOut], [10, 3, 3]);
  assert.deepEqual(result.skipped, { total: 4, amount: 2, closeDate: 1, created: 1 });
  assert.equal(result.openPipeline, 1350.5);
  // A stage that only contains the word, such as "Wonderful fit", is still open.
  assert.deepEqual(result.byStage.map((stage) => stage.stage), ["Proposal", "Wonderful fit", "(no stage)"]);
  assert.deepEqual(result.byOwner.map((owner) => owner.owner), ["(no owner)", "Ada", "Bo"]);
  assert.equal(result.dealsToCheck.noAmount, 1);
  const text = coverage(file, ...BASE).out;
  assert.match(text, /Rows: 10 \(3 open deals, 3 left out as closed, 4 skipped\)/);
  assert.match(text, /Left out as closed: 3 rows in a stage named closed, won or lost\. They are not open pipeline\./);
  assert.match(text, /Skipped: 4 rows \(2 with an amount that could not be read, 1 with a close date that could not be read, 1 with a created date that could not be read\)\. Every number below is for the other 3\./);
  // With no stage column nothing is left out as closed.
  assert.equal(json(file, ...BASE, "--stage", "none").closedLeftOut, 0);
});

test("the answer line covers target met, on pace, a zero win rate and a create day that has passed", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,1000,2027-03-10,2027-01-01,Ada\n");
  const line = (...argv) => json(file, ...argv).headline;
  const base = ["--period-end", "2027-03-31", "--today", "2027-03-01"];
  assert.equal(line(...base, "--target", "1000", "--win-rate", "50", "--closed-won", "1200"), "Target already met. Closed won is 200 over the target.");
  assert.equal(line(...base, "--target", "1000", "--win-rate", "50", "--closed-won", "1000"), "Target already met. Closed won equals the target.");
  assert.equal(line(...base, "--target", "1000", "--win-rate", "50", "--closed-won", "500"), "On pace. Expected landing is 1,000, which meets the target.");
  assert.equal(line(...base, "--target", "1000", "--win-rate", "50", "--closed-won", "600"), "On pace. Expected landing is 1,100, which is 100 over the target.");
  assert.equal(line(...base, "--target", "1000", "--win-rate", "0"), "Short by 1,000. At a 0% win rate no amount of new pipeline closes that. Check the win rate.");
  assert.equal(line(...base, "--target", "2000", "--win-rate", "50"), "Short by 1,500. You need 3,000 of new pipeline.");
  assert.equal(line(...base, "--target", "2000", "--win-rate", "50", "--avg-deal", "700"), "Short by 1,500. You need 5 more deals.");
  assert.equal(line(...base, "--target", "2000", "--win-rate", "50", "--avg-deal", "3000", "--cycle-days", "30"), "Short by 1,500. You need 1 more deal created by 2027-03-01.");
  assert.equal(
    line(...base, "--target", "2000", "--win-rate", "50", "--avg-deal", "750", "--cycle-days", "45"),
    "Short by 1,500. That takes 4 more deals, but the last day to create a deal and still close it in this period was 2027-02-14. A new deal has to close faster than your average of 45 days.",
  );
  const met = json(file, ...base, "--target", "1000", "--win-rate", "50", "--closed-won", "1200");
  assert.deepEqual([met.targetMet, met.gapToTarget, met.coverage.have, met.shortOfTarget, met.newPipelineNeeded, met.newDealsNeeded], [true, 0, null, 0, 0, 0]);
  assert.match(coverage(file, ...base, "--target", "1000", "--win-rate", "50", "--closed-won", "1200").out, /^Coverage you have \(usable pipeline \/ gap\)\s+Not needed, target met$/m);
  const zero = coverage(file, ...base, "--target", "1000", "--win-rate", "0").out;
  assert.match(zero, /^Coverage you need \(1 \/ win rate\)\s+No amount is enough at a 0% win rate$/m);
  assert.match(zero, /^New pipeline needed\s+No amount is enough at a 0% win rate$/m);
  assert.equal(json(file, ...base, "--target", "1000", "--win-rate", "0").coverage.needed, null);
  const passed = json(file, ...base, "--target", "2000", "--win-rate", "50", "--cycle-days", "45");
  assert.deepEqual([passed.lastDayToCreate, passed.daysToCreate, passed.lastDayToCreatePassed], ["2027-02-14", -15, true]);
  assert.match(coverage(file, ...base, "--target", "2000", "--win-rate", "50", "--cycle-days", "45").out, /2027-02-14 \(15 days ago\)/);
});

test("the coverage needed is 1 divided by the win rate, and the 3x note follows it", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,1000,2027-03-10,2027-01-01,Ada\n");
  const base = ["--target", "5000", "--period-end", "2027-03-31", "--today", "2027-03-01"];
  assert.equal(json(file, ...base, "--win-rate", "20").coverage.needed, 5);
  assert.equal(json(file, ...base, "--win-rate", "50").coverage.needed, 2);
  assert.equal(json(file, ...base, "--win-rate", "12.5").coverage.needed, 8);
  assert.match(coverage(file, ...base, "--win-rate", "50").out, /Yours is above that, so you need less than 3x\./);
  assert.match(coverage(file, ...base, "--win-rate", "33.3").out, /That is your win rate, so 3x happens to fit\./);
  assert.match(coverage(file, ...base, "--win-rate", "20").out, /^Coverage you need \(1 \/ win rate\)\s+5\.0x at a 20% win rate$/m);
  // The 1,000 open is worth 200 at 20%, so 4,800 is short and 4,800 / 0.2 = 24,000 of new pipeline is needed.
  // New deals are rounded up: that is 2.4 deals of 10,000, so 3. It is exactly 2 deals of 12,000.
  assert.equal(json(file, ...base, "--win-rate", "20").newPipelineNeeded, 24000);
  assert.equal(json(file, ...base, "--win-rate", "20", "--avg-deal", "10000").newDealsNeeded, 3);
  assert.equal(json(file, ...base, "--win-rate", "20", "--avg-deal", "12000").newDealsNeeded, 2);
  assert.equal(json(file, ...base, "--win-rate", "20", "--avg-deal", "11999").newDealsNeeded, 3);
});

test("stage rates are matched by name in any letter case, and one that fits no stage is reported", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,1000,2027-03-10,2027-01-01,Ada\nB,proposal,1000,2027-03-10,2027-01-01,Ada\nC,Verbal = yes,1000,2027-03-10,2027-01-01,Bo\nD,Discovery,1000,2027-03-10,2027-01-01,Bo\n");
  const result = json(file, ...BASE, "--stage-rates", "PROPOSAL=80, Verbal = yes = 90 ,Legal=5");
  assert.deepEqual(result.byStage.map((stage) => [stage.stage, stage.deals, stage.winRate, stage.rateIsOwn, stage.weighted]), [["Proposal", 2, 80, true, 1600], ["Verbal = yes", 1, 90, true, 900], ["Discovery", 1, 50, false, 500]]);
  assert.equal(result.weightedPipeline, 3000);
  assert.deepEqual(result.stageRatesNotInFile, ["Legal"]);
  assert.match(coverage(file, ...BASE, "--stage-rates", "Legal=5").out, /Stage rates not used: Legal\. No open deal in the file is in a stage with that name\./);
  assert.equal(stageRateList("A=10,B=20.5").get("b").rate, 20.5);
  [
    ["Proposal", /takes a stage and a percent joined by "="/],
    ["=40", /takes a stage and a percent joined by "="/],
    ["Proposal=high", /the rate for Proposal must be a percent from 0 to 100/],
    ["Proposal=140", /the rate for Proposal must be a percent from 0 to 100/],
    ["Proposal=10,proposal=20", /names proposal twice/],
    [" , ", /needs at least one stage/],
  ].forEach(([value, pattern]) => {
    const refused = coverage(file, ...BASE, "--stage-rates", value);
    assert.equal(refused.code, 2, value);
    assert.match(refused.err, pattern);
  });
});

test("owners split what is left evenly, and past fifty the smallest are added together", (t) => {
  const two = fileWith(t, HEADER + "A,Proposal,600,2027-03-10,2027-01-01,Ada\nB,Proposal,200,2027-04-10,2027-01-01,Bo\nC,Proposal,100,2027-03-10,2027-01-01,Bo\n");
  const result = json(two, ...BASE, "--closed-won", "400");
  // 600 is left to close, so 300 each.
  assert.deepEqual(result.byOwner, [
    { owner: "Ada", deals: 1, amount: 600, usableAmount: 600, weighted: 300, stillToClose: 300, coverage: 2, expectedGap: 0, ownersAddedTogether: null },
    { owner: "Bo", deals: 2, amount: 300, usableAmount: 100, weighted: 50, stillToClose: 300, coverage: 0.3, expectedGap: 250, ownersAddedTogether: null },
  ]);
  assert.deepEqual(json(two, ...BASE, "--owner", "none").byOwner, []);
  assert.doesNotMatch(coverage(two, ...BASE, "--owner", "none").out, /Still to close/);
  const rows = [];
  for (let i = 1; i <= 60; i++) rows.push(`D${i},Proposal,${i * 10},2027-03-10,2027-01-01,Owner ${String(i).padStart(2, "0")}`);
  const many = json(fileWith(t, HEADER + rows.join("\n") + "\n"), ...BASE);
  assert.equal(many.byOwner.length, 50);
  assert.equal(many.byOwner[0].owner, "Owner 60");
  // The eleven smallest, 10 to 110, are one row.
  assert.deepEqual([many.byOwner[49].owner, many.byOwner[49].deals, many.byOwner[49].amount, many.byOwner[49].ownersAddedTogether], ["All other owners", 11, 660, 11]);
  assert.equal(many.byOwner[0].stillToClose, 20);
});

test("deals to check are listed up to --limit and stay in usable pipeline", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,100,2027-02-01,2027-01-01,Ada\nB,Proposal,,2027-03-10,2027-01-01,Ada\nC,Proposal,300,,2027-01-01,Ada\nD,Proposal,0,2027-02-28,2027-01-01,Ada\nE,Proposal,500,2027-03-01,2027-01-01,Ada\n");
  const result = json(file, ...BASE);
  assert.equal(result.usablePipeline, 900);
  assert.deepEqual(result.dealsToCheck.list.map((deal) => [deal.row, deal.problems]), [[2, ["Close date has passed"]], [3, ["No amount"]], [4, ["No close date"]], [5, ["No amount", "Close date has passed"]]]);
  assert.deepEqual([result.dealsToCheck.total, result.dealsToCheck.noAmount, result.dealsToCheck.closeDatePassed.deals, result.dealsToCheck.noCloseDate.deals], [4, 2, 2, 1]);
  const text = coverage(file, ...BASE, "--limit", "1").out;
  assert.match(text, /Deals to check: 4 \(2 with a close date that has passed, 1 with no close date, 2 with no amount\)\. They stay in usable pipeline\. A deal with no amount counts as zero\./);
  assert.match(text, /^  row 2  Close date has passed  A \| Proposal \| Ada$/m);
  assert.match(text, /\.\.\.and 3 more deals\. Use --limit or --out to see them all\./);
  assert.equal(json(file, ...BASE, "--limit", "1").dealsToCheck.list.length, 1);
  // With no close date column, a missing close date is not a problem to check.
  assert.equal(json(file, ...BASE, "--close-date", "none").dealsToCheck.total, 2);
});

test("dates are read month first unless --day-first is passed, and --today defaults to the machine's date", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,100,4/3/2027,1/2/2027,Ada\n");
  assert.equal(json(file, ...BASE).cannotCloseInTime.total.deals, 1);
  assert.equal(json(file, ...BASE, "--day-first").cannotCloseInTime.total.deals, 0);
  const args = ["--target", "1000", "--win-rate", "50", "--period-end", "2199-12-31"];
  const far = fileWith(t, HEADER + "A,Proposal,100,,,Ada\n");
  assert.match(coverage(far, ...args).err, /more than 3,660 days after \d{4}-\d{2}-\d{2}\. Check --period-end and --today\./);
  const result = coverage(far, "--target", "1000", "--win-rate", "50", "--period-end", "2199-12-31", "--today", "2199-12-31");
  assert.match(result.out, /^Period ends: 2199-12-31 \(today\)$/m);
  const RealDate = Date;
  global.Date = class extends RealDate {
    constructor(...values) {
      if (values.length === 0) super(RealDate.UTC(2027, 2, 1, 12));
      else super(...values);
    }
  };
  t.after(() => (global.Date = RealDate));
  const machine = coverage(file, "--target", "1000", "--win-rate", "50", "--period-end", "2027-03-31");
  assert.match(machine.out, /^Today: 2027-0[23]-\d\d \(this machine's date\. Pass --today to fix it\.\)$/m);
});

test("mistakes are refused with a plain message and exit code 2", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,100,2027-03-10,2027-01-01,Ada\n");
  const refuse = (pattern, ...argv) => {
    const result = coverage(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.equal(result.out, "");
    assert.match(result.err, pattern);
  };
  refuse(/--target is needed: the quota or target for the period, such as --target 1000000\./, file, "--win-rate", "25", "--period-end", "2027-03-31");
  refuse(/--win-rate is needed: your historical win rate by amount in percent, such as --win-rate 25\./, file, "--target", "10", "--period-end", "2027-03-31");
  refuse(/--period-end is needed: the last day of the period, such as --period-end 2027-03-31\./, file, "--target", "10", "--win-rate", "25");
  refuse(/--target must be above 0\./, file, "--target", "0", "--win-rate", "25", "--period-end", "2027-03-31");
  refuse(/--target must be a number/, file, "--target", "big", "--win-rate", "25", "--period-end", "2027-03-31");
  refuse(/--target is too large to work with\./, file, "--target", "10000000000000", "--win-rate", "25", "--period-end", "2027-03-31");
  refuse(/--win-rate must be a percent from 0 to 100/, file, "--target", "10", "--win-rate", "125", "--period-end", "2027-03-31");
  refuse(/--win-rate must be a percent from 0 to 100/, file, "--target", "10", "--win-rate", "high", "--period-end", "2027-03-31");
  refuse(/--period-end must be a date written as YYYY-MM-DD/, file, "--target", "10", "--win-rate", "25", "--period-end", "3/31/2027");
  refuse(/--today must be a date written as YYYY-MM-DD/, file, ...BASE.slice(0, 6), "--today", "now");
  refuse(/The period ended on 2027-03-31, before 2027-04-01\. Give the last day of a period that has not ended\./, file, ...BASE.slice(0, 6), "--today", "2027-04-01");
  refuse(/--closed-won must be 0 or more\./, file, ...BASE, "--closed-won", "-5");
  refuse(/--cycle-days must be a whole number\./, file, ...BASE, "--cycle-days", "40.5");
  refuse(/--cycle-days must be 3660 or less\./, file, ...BASE, "--cycle-days", "4000");
  refuse(/--avg-deal must be above 0\./, file, ...BASE, "--avg-deal", "0");
  refuse(/--limit must be a whole number\./, file, ...BASE, "--limit", "-1");
  refuse(/Unknown option --quota/, file, ...BASE, "--quota", "5");
  refuse(/No amount column was found\. The columns are: Deal, Size\. Name one with --amount\./, fileWith(t, "Deal,Size\nA,100\n"), ...BASE);
  refuse(/--owner: there is no column called Rep name/, file, ...BASE, "--owner", "Rep name");
  // A column can be named by header or position.
  assert.equal(json(fileWith(t, "Deal,Size\nA,100\n"), ...BASE, "--amount", "2").openPipeline, 100);
  assert.equal(json(fileWith(t, "Deal,Size\nA,100\n"), ...BASE, "--amount", "size").columns.amount, "Size");
});

test("--out saves every open deal with how it was counted", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "counted.csv");
  const result = coverage(sample, ...QUICK, ...RATES, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 40 deals to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Row", "Deal", "Owner", "Stage", "Amount", "Close date", "Created date", "Counted as", "Win rate %", "Weighted amount", "To check"]);
  assert.equal(saved.rows.length, 40);
  assert.deepEqual(saved.rows[0], ["2", "Example deal 01", "Avery", "Discovery", "18000", "2027-03-26", "2027-01-28", "Usable", "10", "1800", ""]);
  assert.deepEqual(saved.rows[1].slice(7), ["Cannot close in time: Close date after the period ends", "10", "0", ""]);
  assert.deepEqual(saved.rows[5].slice(7), ["Usable", "25", "6750", "Close date has passed"]);
  assert.deepEqual(saved.rows[9].slice(7), ["Usable", "15", "0", "No amount"]);
  // The saved weighted amounts add up to the weighted pipeline.
  assert.equal(saved.rows.reduce((sum, row) => sum + Number(row[9]), 0), 398050);
  assert.match(coverage(sample, ...QUICK, "--out", out).err, /already exists\. Use --force to replace it\./);
  assert.equal(coverage(sample, ...QUICK, "--out", out, "--force").code, 0);
  const tooNew = path.join(dir, "too-new.csv");
  const file = path.join(dir, "deals.csv");
  fs.writeFileSync(file, HEADER + "A,Proposal,100,2027-03-10,2027-02-25,Ada\n");
  assert.equal(coverage(file, ...BASE, "--cycle-days", "40", "--out", tooNew).code, 0);
  assert.equal(csv.parse(fs.readFileSync(tooNew, "utf8")).rows[0][7], "Cannot close in time: Created too recently to close in the period");
});

test("it runs from the command line, prints help, and needs a file", () => {
  const result = spawnSync(process.execPath, [script, sample, ...QUICK, ...RATES], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /Short by 221,950\. You need 26 more deals created by 2027-02-19\./);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /coverage\.js: is there enough open pipeline to reach the target/);
  const none = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage:/);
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
  AMOUNT_CELLS.forEach(([cell, expected]) => assert.equal(readAmount(cell), expected, `amount ${JSON.stringify(cell)}`));
  const iso = (day) => (day === null ? null : new Date(day * 86400000).toISOString().slice(0, 10));
  DATE_CELLS.forEach(([cell, monthFirst, dayFirst]) => {
    assert.equal(iso(readDay(cell, false)), monthFirst, `date ${cell} month first`);
    assert.equal(iso(readDay(cell, true)), dayFirst, `date ${cell} day first`);
  });
  // A percent is not an amount, and a very long cell costs nothing to refuse.
  assert.equal(readAmount("25%"), null);
  assert.equal(readAmount("1".repeat(41)), null);
  assert.equal(readDay("2027-03-10 " + "x".repeat(40), false), null);
  // The order of day and month is worked out from the whole file.
  assert.deepEqual(dayOrder(["2027-03-10", "", "10 Mar 2027"]), { dayFirst: false, settled: true });
  assert.deepEqual(dayOrder(["3/4/2027", "25/03/2027"]), { dayFirst: true, settled: true });
  assert.deepEqual(dayOrder(["3/4/2027", "03/25/2027"]), { dayFirst: false, settled: true });
  assert.deepEqual(dayOrder(["3/4/2027", "5-6-27"]), { dayFirst: false, settled: false });
  assert.deepEqual(dayOrder(["25/03/2027", "03/25/2027"]), { dayFirst: false, settled: false });
});

test("a messy export gives the totals the Pipeline Coverage Calculator gives for the same file", (t) => {
  const file = fileWith(t, MESSY, "messy.csv");
  // With no order given the file settles it: 25/03/2027 can only be day first.
  [[], ["--day-first"]].forEach((extra) => {
    const data = json(file, ...BASE, "--cycle-days", "10", ...extra);
    assert.equal(data.openDeals, 15);
    assert.equal(data.openPipeline, 2271870.98);
    assert.equal(data.closedLeftOut, 2);
    assert.deepEqual(data.skipped, { total: 9, amount: 5, closeDate: 3, created: 1 });
    assert.equal(data.datesReadDayFirst, true);
    assert.equal(data.dateOrderSettled, true);
    // Deals that close after 31 March: rows 13, 15 and 20.
    assert.deepEqual(data.cannotCloseInTime, { total: { deals: 3, amount: 5300.5 }, closeDateAfterPeriod: { deals: 3, amount: 5300.5 }, createdTooRecently: { deals: 0, amount: 0 } });
    assert.deepEqual(data.dealsToCheck.list.map((deal) => [deal.row, deal.closeDate, deal.problems]), [[18, "2027-03-10", ["No amount"]], [23, null, ["No close date"]]]);
  });
  const text = coverage(file, ...BASE);
  assert.match(text.out, /^Rows: 26 \(15 open deals, 2 left out as closed, 9 skipped\)$/m);
  assert.match(text.out, /^Skipped: 9 rows \(5 with an amount that could not be read, 3 with a close date that could not be read, 1 with a created date that could not be read\)/m);
  assert.match(text.out, /^Dates such as 25\/03\/2027 were read day first, because a first number in the file is above 12 and no second number is\.$/m);
  assert.doesNotMatch(coverage(file, ...BASE, "--day-first").out, /were read/);
  // A file that cannot settle the order is read month first, and the report says so.
  const unsettled = fileWith(t, HEADER + "A,Proposal,100,3/4/2027,,Ada\n");
  assert.match(coverage(unsettled, ...BASE).out, /^Dates such as 03\/04\/2027 were read month first\. No date in the file shows which number is the day\. Pass --day-first if the day comes first\.$/m);
  assert.equal(json(unsettled, ...BASE).dateOrderSettled, false);
  assert.equal(json(unsettled, ...BASE).datesReadDayFirst, false);
  assert.doesNotMatch(coverage(unsettled, ...BASE, "--day-first").out, /were read/);
  // A percent in the amount column is skipped, not read as 25.
  const percent = json(fileWith(t, HEADER + "A,Proposal,25%,,,Ada\nB,Proposal,100,,,Ada\n"), ...BASE);
  assert.equal(percent.openPipeline, 100);
  assert.equal(percent.skipped.amount, 1);
});

test("numbered and worded closed stages are left out, the same as the server tool and the calculator", (t) => {
  const data = json(fileWith(t, "Stage,Amount\nProposal,100\n7 - Closed Won,500\nDeal Won,300\nClosed Lost,50\nWon - verbal,70\n"), ...BASE);
  assert.equal(data.openDeals, 1);
  assert.equal(data.closedLeftOut, 4);
  assert.equal(data.openPipeline, 100);
  assert.equal(data.weightedPipeline, 50);
  assert.equal(data.shortOfTarget, 950);
});
