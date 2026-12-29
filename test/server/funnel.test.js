// Ported from the tests of GTM MCP Server 0.5.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const funnel = require("../../server/lib/funnel.js");
const tools = require("../../server/lib/tools.js");
const { openRoot } = require("../../server/lib/files.js");
const { UsageError } = require("../../server/lib/common.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const sampleRoot = openRoot(sampleDir);
const sample = csv.parse(fs.readFileSync(path.join(sampleDir, "deal-history.csv"), "utf8"));
const STAGES = ["Qualification", "Discovery", "Proposal", "Negotiation", "Closed Won"];
const table = (text) => csv.parse("Deal,Stage,Furthest Stage\n" + text);
const run = (text, options) => funnel.analyse(table(text), Object.assign({ stages: ["A", "B", "C"] }, options));
const throwsUsage = (action, pattern) => assert.throws(action, (error) => error instanceof UsageError && pattern.test(error.message));
const ESC = "\u001b";

function call(args, root) {
  const logged = [];
  const outcome = tools.call(tools.find("funnel_conversion"), root || sampleRoot, args, (line) => logged.push(line));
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-funnel-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}

test("the sample file gives the numbers shown in the README", () => {
  const result = funnel.analyse(sample, { stages: STAGES });
  assert.equal(result.records, 48);
  assert.equal(result.placed, 46);
  assert.equal(result.byFurthest, 12);
  assert.equal(result.minRecords, 30);
  assert.deepEqual(
    result.stages.map((entry) => [entry.stage, entry.reached, entry.wentOn, entry.tooFew]),
    [
      ["Qualification", 46, 40, false],
      ["Discovery", 40, 30, false],
      ["Proposal", 30, 24, false],
      ["Negotiation", 24, 20, true],
      ["Closed Won", 20, null, false],
    ],
  );
  assert.equal(result.stages[1].rate, 0.75);
  assert.equal(result.stages[4].rate, null);
  assert.deepEqual(result.leftOut, [{ stage: "Closed Lost", records: 2 }]);
});

test("a record reaches its own stage and every stage before it", () => {
  const result = run("1,A,\n2,B,\n3,b,\n4,C,\n5,C,\n6,C,\n");
  assert.deepEqual(result.stages.map((entry) => entry.reached), [6, 5, 3]);
  assert.deepEqual(result.stages.map((entry) => entry.wentOn), [5, 3, null]);
  assert.equal(result.stages[0].rate, 5 / 6);
  assert.equal(result.stages[1].rate, 0.6);
  // The order is the caller's. Reversing it reverses who reached what.
  assert.deepEqual(run("1,A,\n2,B,\n3,C,\n", { stages: ["C", "B", "A"] }).stages.map((entry) => [entry.stage, entry.reached]), [["C", 3], ["B", 2], ["A", 1]]);
});

test("a stage that is not in the order is placed by the furthest stage column, or left out and counted", () => {
  const rows = "1,A,A\n2,Lost,B\n3,Lost,C\n4,Lost,\n5,Lost,Nowhere\n6,,\n7,Parked,\n8,A,C\n";
  const result = run(rows);
  assert.equal(result.placed, 4);
  assert.equal(result.byFurthest, 2);
  assert.deepEqual(result.stages.map((entry) => entry.reached), [4, 3, 2]);
  assert.deepEqual(result.leftOut, [{ stage: "Lost", records: 2 }, { stage: "(empty)", records: 1 }, { stage: "Parked", records: 1 }]);
  const without = run(rows, { columns: { furthest: "none" } });
  assert.equal(without.placed, 2);
  assert.equal(without.byFurthest, 0);
  assert.deepEqual(without.stages.map((entry) => entry.reached), [2, 0, 0]);
  assert.equal(without.stages[1].rate, null);
  const made = funnel.report("f.csv", table(rows), without);
  assert.match(made.lines.join("\n"), /Left out, stage not in the order: Lost \(4\), \(empty\) \(1\), Parked \(1\)/);
  assert.match(made.lines.join("\n"), /Name a column that does with furthest_stage_column\. Leaving them out makes the rates look higher than they are\./);
  assert.match(made.lines.join("\n"), /\nB +0 +0 +n\/a {2}too few to trust\n/);
  assert.equal(made.data.stages[1].ratePercent, null);
  assert.equal(made.data.firstToLastPercent, 0);
});

test("a rate that starts from too few records is marked, and the line can be moved", () => {
  let rows = "";
  for (let i = 0; i < 30; i++) rows += `${i},${i < 29 ? "B" : "A"},\n`;
  const result = run(rows);
  assert.deepEqual(result.stages.map((entry) => [entry.reached, entry.tooFew]), [[30, false], [29, true], [0, false]]);
  assert.deepEqual(run(rows, { minRecords: 29 }).stages.map((entry) => entry.tooFew), [false, false, false]);
  assert.deepEqual(run(rows, { minRecords: 31 }).stages.map((entry) => entry.tooFew), [true, true, false]);
  const made = funnel.report("f.csv", table(rows), run(rows, { minRecords: 29 }));
  assert.match(made.lines.join("\n"), /Every rate starts from at least 29 records\./);
  assert.match(funnel.report("f.csv", table(rows), result).lines.join("\n"), /Too few to trust: 1 rate starts from under 30 records\./);
});

test("the stage column and the stage order are needed", () => {
  throwsUsage(() => funnel.analyse(csv.parse("Deal,Step\n1,A\n"), { stages: ["A", "B"] }), /Could not tell which column holds the stage\. The columns are: Deal, Step\. Name it with stage_column\./);
  assert.equal(funnel.analyse(csv.parse("Deal,Step\n1,A\n"), { stages: ["A", "B"], columns: { stage: "Step" } }).placed, 1);
  throwsUsage(() => run("1,A,\n", { stages: undefined }), /The stages argument is required/);
  throwsUsage(() => run("1,A,\n", { stages: ["A", " "] }), /at least two stages/);
  throwsUsage(() => run("1,A,\n", { stages: ["A", "a"] }), /names a stage twice/);
  throwsUsage(() => run("1,A,\n", { columns: { furthest: "Nope" } }), /furthest_stage_column: there is no column called Nope/);
});

test("funnel_conversion on the sample", () => {
  const outcome = call({ file: "deal-history.csv", stages: STAGES });
  assert.equal(outcome.isError, false, outcome.text);
  assert.match(outcome.text, /^File: deal-history\.csv\nRecords: 48 \(46 placed in the stage order, 2 left out\)\nColumns used: Stage \(stage\), Furthest Stage \(furthest stage\)\nStage order: Qualification, Discovery, Proposal, Negotiation, Closed Won\n/);
  assert.match(outcome.text, /\nNegotiation +24 +20 +83\.3% {2}too few to trust\n/);
  assert.match(outcome.text, /First stage to last stage: 20 of 46 \(43\.5%\)/);
  assert.match(outcome.text, /Placed by the furthest stage column: 12 records whose own stage is not in the order\./);
  assert.deepEqual(outcome.data.stages[0], { stage: "Qualification", reached: 46, wentOn: 40, ratePercent: 87, tooFewToTrust: false });
  assert.equal(outcome.data.firstToLastPercent, 43.5);
  assert.equal(outcome.data.leftOut, 2);
  assert.deepEqual(outcome.data.leftOutStages, [{ stage: "Closed Lost", records: 2 }]);
  const again = call({ file: "deal-history.csv", stages: STAGES });
  assert.equal(again.text, outcome.text);
  assert.deepEqual(again.data, outcome.data);
  const other = call({ file: "opportunities.csv", stages: STAGES, min_records: 10 });
  assert.equal(other.isError, false, other.text);
  assert.deepEqual(other.data.stages.map((entry) => [entry.reached, entry.tooFewToTrust]), [[17, false], [14, false], [10, false], [5, true], [2, false]]);
  assert.equal(other.data.columns.furthest, null);
});

test("funnel_conversion refuses bad arguments and paths outside the root", () => {
  const withArgs = (extra) => Object.assign({ file: "deal-history.csv", stages: STAGES }, extra);
  fails({ file: "deal-history.csv" }, /The stages argument is required/);
  fails({ stages: STAGES }, /The file argument is required/);
  fails(withArgs({ file: "../package.json" }), /\.\.\/package\.json is outside the root folder/);
  fails(withArgs({ file: path.join(__dirname, "funnel.test.js") }), /is outside the root folder/);
  fails(withArgs({ file: "routing-rules.json" }), /reads files that end in \.csv, \.tsv, \.txt/);
  fails(withArgs({ file: "deal-history.csv\u0000" }), /file cannot contain a NUL character/);
  fails(withArgs({ stages: "Discovery,Proposal" }), /stages must be a list/);
  fails(withArgs({ stages: ["Only"] }), /stages needs at least 2 items/);
  fails(withArgs({ stages: Array.from({ length: 51 }, (_, index) => "S" + index) }), /stages can hold at most 50 items/);
  fails(withArgs({ stages: ["A", 2] }), /stages item 2 must be text/);
  fails(withArgs({ stages: ["A", "x".repeat(101)] }), /stages item 2 can be at most 100 characters/);
  fails(withArgs({ stages: ["A", "a"] }), /names a stage twice/);
  fails(withArgs({ min_records: 0 }), /min_records must be 1 or more/);
  fails(withArgs({ min_records: 100001 }), /min_records must be 100000 or less/);
  fails(withArgs({ min_records: 2.5 }), /min_records must be a whole number/);
  fails(withArgs({ stage_column: "Step" }), /stage_column: there is no column called Step/);
  fails(withArgs({ out: "funnel.csv" }), /Unknown argument out/);
  fails(JSON.parse('{"file":"deal-history.csv","stages":["A","B"],"__proto__":{"min_records":1}}'), /Unknown argument __proto__/);
  fails(JSON.parse('{"file":"deal-history.csv","stages":["A","B"],"constructor":{"prototype":{"x":1}}}'), /Unknown argument constructor/);
  fails(withArgs({ file: "leads.csv" }), /Could not tell which column holds the stage/);
  assert.equal({}.min_records, undefined);
});

test("funnel_conversion keeps hostile and oversized cells out of the result", (t) => {
  const evil = `${ESC}[2J${ESC}]0;owned\u0007\u202eevil\u2066x\u2069\u200f\u0008`;
  const big = "B".repeat(200000);
  let deals = "Deal,Stage,Furthest Stage\n";
  deals += `1,"Open${evil}",\n`;
  deals += `2,${big},${big}\n`;
  deals += `3,"Lost\nFile: fake.csv\nRecords: 0",\n`;
  deals += `4,__proto__,constructor\n`;
  deals += `5,=HYPERLINK("x"),\n`;
  for (let i = 0; i < 3000; i++) deals += `${i},Stage ${i} ${"y".repeat(150)},\n`;
  const root = tempRoot(t, { "deals.csv": deals });
  const outcome = call({ file: "deals.csv", stages: [`Open${evil}`, "__proto__", "Late"] }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/);
  assert.doesNotMatch(JSON.stringify(outcome.data), /\\u00(0|1|7f|8|9)|\\u20(0e|0f|28|29|2a|2b|2c|2d|2e|66|67|68|69)/i);
  assert.ok(outcome.text.length <= tools.MAX_RESULT_CHARS + 80, String(outcome.text.length));
  assert.ok(JSON.stringify(outcome.data).length < 20000, String(JSON.stringify(outcome.data).length));
  assert.ok(outcome.text.split("\n").every((line) => line.length < 900), String(Math.max(...outcome.text.split("\n").map((line) => line.length))));
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("File:")).length, 1);
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("Records:")).length, 1);
  assert.match(outcome.text, /Open \[2J \]0;owned +evil x/);
  assert.equal(outcome.data.placed, 2);
  assert.deepEqual(outcome.data.stages.map((entry) => entry.reached), [2, 1, 0]);
  assert.equal(outcome.data.leftOutStages.length, 12);
  assert.equal(outcome.data.leftOutStagesNotShown, 2991);
  assert.equal({}.reached, undefined);
});
