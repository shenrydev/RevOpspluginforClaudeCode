// Ported from the tests of GTM MCP Server 0.2.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const forecast = require("../../server/lib/forecast.js");
const tools = require("../../server/lib/tools.js");
const { openRoot } = require("../../server/lib/files.js");
const { UsageError } = require("../../server/lib/common.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const sampleRoot = openRoot(sampleDir);
const sample = csv.parse(fs.readFileSync(path.join(sampleDir, "forecast.csv"), "utf8"));
const TODAY = "2026-12-15";
const HEADER = "Deal Name,Stage,Forecast Category,Amount,Close Date,Last Activity,Next Step,Owner\n";
const table = (text) => csv.parse(HEADER + text);
const run = (text, options) => forecast.analyse(table(text), Object.assign({ today: TODAY }, options));
const problem = (result, key) => result.problems.find((entry) => entry.key === key);
const throwsUsage = (action, pattern) => assert.throws(action, (error) => error instanceof UsageError && pattern.test(error.message));
const ESC = "\u001b";

function call(args, root) {
  const logged = [];
  const outcome = tools.call(tools.find("check_forecast"), root || sampleRoot, args, (line) => logged.push(line));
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-forecast-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}

test("the sample file gives the numbers shown in the README", () => {
  const result = forecast.analyse(sample, { today: TODAY, periodEnd: "2026-12-31" });
  assert.equal(result.deals, 22);
  assert.equal(result.open, 20);
  assert.equal(result.closed, 2);
  assert.deepEqual(result.totals.get("commit"), { deals: 9, amount: 293000, flagged: 5, flaggedAmount: 135000 });
  assert.deepEqual(result.totals.get("bestCase"), { deals: 6, amount: 87750.5, flagged: 3, flaggedAmount: 40000 });
  assert.equal(result.totals.get("other").deals, 4);
  assert.equal(result.totals.get("none").deals, 1);
  assert.deepEqual(
    result.problems.map((entry) => [entry.key, entry.commit, entry.bestCase]),
    [
      ["pastClose", 1, 1],
      ["afterPeriod", 1, 1],
      ["noClose", 1, 0],
      ["earlyStage", 2, 0],
      ["stale", 1, 1],
      ["noActivity", 0, 0],
      ["noNextStep", 1, 1],
      ["noAmount", 0, 1],
    ],
  );
  assert.deepEqual(result.stages.early, ["Qualification", "Discovery"]);
  assert.equal(result.unreadable.closeDate, 1);
  assert.deepEqual(result.otherValues, [{ value: "Pipeline", deals: 2 }, { value: "Omitted", deals: 1 }, { value: "Stretch", deals: 1 }]);
  assert.equal(result.worst[0].row, 3);
  assert.deepEqual(result.worst[0].problems, ["Close date 2026-11-30 is in the past", "No activity in 74 days", "No next step"]);
  assert.deepEqual(result.byOwner.map((entry) => [entry.owner, entry.deals, entry.flagged]), [["Otto Fenwick", 3, 3], ["Bram Thistle", 5, 2], ["Juniper Vale", 4, 2], ["Marisol Quince", 3, 1]]);
});

test("the same file and arguments always give the same answer, and today is required", () => {
  const first = forecast.report("f.csv", sample, forecast.analyse(sample, { today: TODAY }), 10);
  const second = forecast.report("f.csv", sample, forecast.analyse(sample, { today: TODAY }), 10);
  assert.deepEqual(first, second);
  throwsUsage(() => forecast.analyse(sample, {}), /The today argument is required/);
  throwsUsage(() => forecast.analyse(sample, { today: "2026-02-30" }), /today must be a real date written as YYYY-MM-DD/);
  throwsUsage(() => forecast.analyse(sample, { today: "15/12/2026" }), /today must be a real date/);
  // A later today finds more close dates in the past. Nothing comes from the clock.
  const later = forecast.analyse(sample, { today: "2027-06-01" });
  assert.equal(problem(later, "pastClose").commit, 8);
});

test("the boundaries: a close date today is fine, and stale means over the limit", () => {
  const rows = [
    "A,Open,Commit,10,2026-12-15,2026-11-15,x,Ann",
    "B,Open,Commit,10,2026-12-14,2026-11-14,x,Ann",
    "C,Open,Best Case,10,2026-12-31,2026-12-15,x,Ann",
    "D,Open,Best Case,10,2027-01-01,2026-12-15,x,Ann",
  ].join("\n");
  const result = run(rows + "\n", { periodEnd: "2026-12-31" });
  assert.deepEqual(result.worst.map((deal) => [deal.name, deal.problems]), [
    ["B", ["Close date 2026-12-14 is in the past", "No activity in 31 days"]],
    ["D", ["Close date 2027-01-01 is after the period ends on 2026-12-31"]],
  ]);
  assert.equal(run(rows + "\n", { staleDays: 29 }).worst.length, 2);
  assert.equal(problem(run(rows + "\n", {}), "afterPeriod"), undefined);
  assert.deepEqual(run(rows + "\n", {}).notChecked.map((entry) => entry.label), ["Close date after the period ends", "Commit in an early stage"]);
  throwsUsage(() => run(rows + "\n", { periodEnd: "2026-12-14" }), /period_end is before today/);
  throwsUsage(() => run(rows + "\n", { periodEnd: "2026-13-01" }), /period_end must be a real date/);
});

test("only open commit and best case deals are checked", () => {
  const rows = [
    "A,Closed Won,Commit,,2020-01-01,,,",
    "B,Open,Pipeline,,2020-01-01,,,",
    "C,Open,,,2020-01-01,,,",
    "D,Open,COMMITTED,,2020-01-01,,,",
    "E,Open,best-case,5,2027-01-01,2026-12-14,x,Ann",
    "F,Open,Up_Side,5,2027-01-01,2026-12-14,x,Ann",
  ].join("\n");
  const result = run(rows + "\n", {});
  assert.equal(result.closed, 1);
  assert.equal(result.totals.get("commit").deals, 1);
  assert.equal(result.totals.get("bestCase").deals, 1);
  assert.equal(result.totals.get("other").deals, 2);
  assert.equal(result.totals.get("none").deals, 1);
  assert.deepEqual(result.worst.map((deal) => deal.name), ["D"]);
  assert.deepEqual(result.worst[0].problems, ["Close date 2020-01-01 is in the past", "No activity date", "No next step", "No amount"]);
  const custom = run(rows + "\n", { commitValues: ["Pipeline"], bestCaseValues: ["up side"] });
  assert.equal(custom.totals.get("commit").deals, 1);
  assert.equal(custom.totals.get("bestCase").deals, 1);
  assert.deepEqual(custom.worst.map((deal) => deal.name), ["B"]);
  throwsUsage(() => run(rows + "\n", { commitValues: ["Upside"] }), /listed for both commit and best case/);
  throwsUsage(() => run(rows + "\n", { commitValues: ["!!"] }), /commit_values has a value with no letters or digits/);
  throwsUsage(() => run(rows + "\n", { bestCaseValues: [" "] }), /best_case_values needs at least one value/);
  const closed = run(rows + "\n", { closedStages: ["open"] });
  assert.equal(closed.closed, 5);
  assert.equal(closed.open, 1);
});

test("an early stage is worked out from the stage order, or from the probability column", () => {
  const rows = "A,Discovery,Commit,10,2027-01-01,2026-12-14,x,Ann\nB,Proposal,Commit,10,2027-01-01,2026-12-14,x,Ann\nC,Negotiation,Commit,10,2027-01-01,2026-12-14,x,Ann\nD,Discovery,Best Case,10,2027-01-01,2026-12-14,x,Ann\nE,Parked,Commit,10,2027-01-01,2026-12-14,x,Ann\n";
  const half = run(rows, { stages: ["Qualification", "Discovery", "Proposal", "Negotiation"] });
  assert.deepEqual(half.stages.early, ["Qualification", "Discovery"]);
  assert.deepEqual(half.worst.map((deal) => [deal.name, deal.problems]), [["A", ["Commit in an early stage (Discovery)"]]]);
  assert.equal(half.stageNotKnown, 1);
  const from = run(rows, { stages: ["Qualification", "discovery", "Proposal", "Negotiation"], commitFrom: "negotiation" });
  assert.deepEqual(from.worst.map((deal) => deal.name), ["A", "B"]);
  assert.equal(run(rows, {}).stages, null);
  throwsUsage(() => run(rows, { commitFrom: "Proposal" }), /commit_from needs stages/);
  throwsUsage(() => run(rows, { stages: ["A", "B"], commitFrom: "C" }), /commit_from must be one of the stages in stages: A, B\./);
  throwsUsage(() => run(rows, { stages: ["A", "B"], commitFrom: "A" }), /commit_from is the first stage/);
  throwsUsage(() => run(rows, { stages: ["A"] }), /at least two stages/);
  throwsUsage(() => run(rows, { stages: ["A", "a"] }), /names a stage twice/);
  throwsUsage(() => run(rows, { stages: ["A", "B"], commitProbability: 60 }), /Use stages or commit_probability, not both/);
  throwsUsage(() => run(rows, { commitProbability: 60 }), /commit_probability needs a stage column and a probability column/);

  const withProbability = csv.parse("Deal,Stage,Probability,Forecast Category\nA,Discovery,0.2,Commit\nB,Discovery,0.3,Commit\nC,Proposal,0.6,Commit\nD,Negotiation,0.8,Commit\nE,Proposal,lots,Commit\n");
  const guessed = forecast.analyse(withProbability, { today: TODAY });
  assert.deepEqual(guessed.stages.early, ["Discovery"]);
  assert.equal(guessed.unreadable.probability, 1);
  assert.deepEqual(guessed.worst.map((deal) => deal.name), ["A", "B"]);
  assert.deepEqual(forecast.analyse(withProbability, { today: TODAY, commitProbability: 70 }).stages.early, ["Discovery", "Proposal"]);
});

test("dates and amounts that cannot be read are counted and not guessed", () => {
  const result = run('A,Open,Commit,lots,soon,yesterday,x,Ann\nB,Open,Commit,"$1,200",3/4/2027,12/14/2026,x,Ann\n', {});
  assert.deepEqual(result.unreadable, { closeDate: 1, lastActivity: 1, amount: 1, probability: 0 });
  assert.deepEqual(result.worst.map((deal) => [deal.name, deal.problems]), [["A", ["No amount"]]]);
  assert.equal(result.totals.get("commit").amount, 1200);
  const dayFirst = run("A,Open,Commit,1,3/4/2027,14/12/2026,x,Ann\n", { dayFirst: true });
  assert.equal(dayFirst.unreadable.lastActivity, 0);
  assert.equal(dayFirst.worst.length, 0);
});

test("the category column is needed, and a missing column turns its checks off and says so", () => {
  throwsUsage(() => forecast.analyse(csv.parse("Deal,Stage\nA,Open\n"), { today: TODAY }), /Could not tell which column holds the forecast category\. The columns are: Deal, Stage\./);
  const result = forecast.analyse(csv.parse("Deal,Status\nA,Commit\nB,Upside\n"), { today: TODAY, columns: { category: "Status" } });
  assert.equal(result.problems.length, 0);
  assert.equal(result.notChecked.length, 8);
  assert.equal(result.worst.length, 0);
  const made = forecast.report("f.csv", csv.parse("Deal,Status\nA,Commit\nB,Upside\n"), result, 10);
  assert.match(made.lines.join("\n"), /Not checked: No amount\. No amount column was found\./);
  assert.match(made.lines.join("\n"), /Closed stages: no stage column was found, so every deal is treated as open\./);
  assert.equal(made.data.categories[0].amount, null);
  throwsUsage(() => forecast.analyse(csv.parse("Deal,Status\nA,Commit\n"), { today: TODAY, periodEnd: "2026-12-31", columns: { category: "Status" } }), /period_end needs a close date column/);
  throwsUsage(() => forecast.analyse(csv.parse("Deal,Status\nA,Commit\n"), { today: TODAY, closedStages: ["Won"], columns: { category: "Status" } }), /closed_stages needs a stage column/);
});

test("check_forecast on the sample", () => {
  const outcome = call({ file: "forecast.csv", today: TODAY, period_end: "2026-12-31", limit: 3 });
  assert.equal(outcome.isError, false, outcome.text);
  assert.match(outcome.text, /^File: forecast\.csv\nDeals: 22 \(20 open, 2 closed\)\nToday: 2026-12-15\nPeriod ends: 2026-12-31\n/);
  assert.match(outcome.text, /This checks record keeping only\. It does not predict which deals will close\./);
  assert.match(outcome.text, /Commit and best case deals with a problem: 8 of 15 \(53\.3%\)/);
  assert.match(outcome.text, /Commit {29}9 {3}293,000 {15}5 {16}135,000/);
  assert.match(outcome.text, /Other values: Pipeline \(2\), Omitted \(1\), Stretch \(1\)/);
  assert.match(outcome.text, /row 3 {6}Tidewater Looms expansion \| Commit \| Proposal \| Otto Fenwick \| 32,000\n {13}Close date 2026-11-30 is in the past; No activity in 74 days; No next step/);
  assert.match(outcome.text, /Capped: 5 more flagged rows are not shown\.$/);
  assert.equal(outcome.data.checked, 15);
  assert.equal(outcome.data.flagged, 8);
  assert.equal(outcome.data.categories[0].flaggedAmount, 135000);
  assert.equal(outcome.data.rows.length, 3);
  assert.equal(outcome.data.rowsNotShown, 5);
  assert.deepEqual(outcome.data.earlyStages, ["Qualification", "Discovery"]);
  const again = call({ file: "forecast.csv", today: TODAY, period_end: "2026-12-31", limit: 3 });
  assert.equal(again.text, outcome.text);
  assert.deepEqual(again.data, outcome.data);
  const listed = call({ file: "forecast.csv", today: TODAY, stages: ["Qualification", "Discovery", "Proposal", "Negotiation"], commit_from: "Negotiation", stale_days: 5, closed_stages: ["Closed Won", "Closed Lost"], commit_values: ["Commit"], best_case_values: ["Best Case", "Upside", "Stretch"], owner_column: "none", limit: 50 });
  assert.equal(listed.isError, false, listed.text);
  assert.match(listed.text, /Early stages for a commit deal: Qualification, Discovery, Proposal \(the stages before Negotiation in the order given\)/);
  assert.match(listed.text, /Not checked: Close date after the period ends\. Give period_end, the last day of the period\./);
  assert.equal(listed.data.columns.owner, null);
  assert.equal(listed.data.byOwner.length, 0);
  assert.equal(listed.data.categories[1].deals, 7);
});

test("check_forecast refuses bad arguments and paths outside the root", () => {
  const withArgs = (extra) => Object.assign({ file: "forecast.csv", today: TODAY }, extra);
  fails({ file: "forecast.csv" }, /The today argument is required/);
  fails({ today: TODAY }, /The file argument is required/);
  fails(withArgs({ today: "15/12/2026" }), /today is not written the way this tool expects\. The date to measure from, as YYYY-MM-DD\./);
  fails(withArgs({ today: "2026-02-30" }), /today must be a real date written as YYYY-MM-DD/);
  fails(withArgs({ today: 20261215 }), /today must be text/);
  fails(withArgs({ period_end: "next month" }), /period_end is not written the way this tool expects/);
  fails(withArgs({ period_end: "2026-12-01" }), /period_end is before today/);
  fails(withArgs({ file: "../package.json" }), /\.\.\/package\.json is outside the root folder/);
  fails(withArgs({ file: path.join(__dirname, "forecast.test.js") }), /is outside the root folder/);
  fails(withArgs({ file: "routing-rules.json" }), /reads files that end in \.csv, \.tsv, \.txt/);
  fails(withArgs({ file: "forecast.csv\u0000" }), /file cannot contain a NUL character/);
  fails(withArgs({ stale_days: 0 }), /stale_days must be 1 or more/);
  fails(withArgs({ stale_days: 100001 }), /stale_days must be 100000 or less/);
  fails(withArgs({ commit_probability: 101 }), /commit_probability must be 100 or less/);
  fails(withArgs({ commit_probability: 50.5 }), /commit_probability must be a whole number/);
  fails(withArgs({ stages: "Discovery,Proposal" }), /stages must be a list/);
  fails(withArgs({ stages: Array.from({ length: 51 }, (_, index) => "S" + index) }), /stages can hold at most 50 items/);
  fails(withArgs({ stages: ["A", 2] }), /stages item 2 must be text/);
  fails(withArgs({ commit_values: [] }), /commit_values needs at least 1 item/);
  fails(withArgs({ best_case_values: ["x".repeat(101)] }), /best_case_values item 1 can be at most 100 characters/);
  fails(withArgs({ day_first: "yes" }), /day_first must be true or false/);
  fails(withArgs({ limit: 51 }), /limit must be 50 or less/);
  fails(withArgs({ category_column: "Bucket" }), /category_column: there is no column called Bucket/);
  fails(withArgs({ out: "flagged.csv" }), /Unknown argument out/);
  fails(JSON.parse('{"file":"forecast.csv","today":"2026-12-15","__proto__":{"limit":50}}'), /Unknown argument __proto__/);
  fails(JSON.parse('{"file":"forecast.csv","today":"2026-12-15","constructor":{"prototype":{"x":1}}}'), /Unknown argument constructor/);
  fails(withArgs({ file: "leads.csv" }), /Could not tell which column holds the forecast category/);
  assert.equal({}.limit, undefined);
});

test("check_forecast keeps hostile and oversized cells out of the result", (t) => {
  const evil = `${ESC}[2J${ESC}]0;owned\u0007\u202eevil\u2066x\u2069\u200f\u0008`;
  const big = "B".repeat(200000);
  let deals = HEADER;
  deals += `"Big${evil}deal","Open${evil}",Commit,100,2020-01-01,2020-01-01,,"Own${evil}er"\n`;
  deals += `${big},${big},Commit,${"9".repeat(200000)},${"1".repeat(200000)},${big},,${big}\n`;
  deals += `"Real deal\nFile: fake.csv\nDeals: 0",Open,Commit,,,,,Ann\n`;
  deals += `=HYPERLINK("x"),Open,"__proto__",5,2027-01-01,2026-12-14,x,constructor\n`;
  deals += `Other,Open,${big},5,2027-01-01,2026-12-14,x,Ann\n`;
  for (let i = 0; i < 3000; i++) deals += `${"Deal name that is long ".repeat(6)}${i},Open,Commit,,2020-01-01,2020-01-01,,Owner ${i}\n`;
  for (let i = 0; i < 100; i++) deals += `Odd ${i},Open,Category ${i} ${"y".repeat(150)},1,2027-01-01,2026-12-14,x,Ann\n`;
  const root = tempRoot(t, { "deals.csv": deals });
  const outcome = call({ file: "deals.csv", today: TODAY, limit: 50, stages: ["Open", `Late${evil}`] }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/);
  assert.doesNotMatch(JSON.stringify(outcome.data), /\\u00(0|1|7f|8|9)|\\u20(0e|0f|28|29|2a|2b|2c|2d|2e|66|67|68|69)/i);
  assert.ok(outcome.text.length <= tools.MAX_RESULT_CHARS + 80, String(outcome.text.length));
  assert.ok(JSON.stringify(outcome.data).length < 60000, String(JSON.stringify(outcome.data).length));
  assert.ok(outcome.text.split("\n").every((line) => line.length < 900), String(Math.max(...outcome.text.split("\n").map((line) => line.length))));
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("File:")).length, 1);
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("Deals:")).length, 1);
  assert.match(outcome.text, /Own \[2J \]0;owned +evil x +er/);
  assert.equal(outcome.data.rows.length, 50);
  assert.equal(outcome.data.rowsNotShown, 2953);
  assert.equal(outcome.data.byOwner.length, 20);
  assert.equal(outcome.data.otherValues.length, 12);
  assert.equal(outcome.data.otherValuesNotShown, 90);
  assert.equal(outcome.data.couldNotRead.closeDate, 1);
  assert.equal({}.deals, undefined);
});
