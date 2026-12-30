// Ported from the tests of GTM MCP Server 0.6.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const cycle = require("../../server/lib/cycle.js");
const tools = require("../../server/lib/tools.js");
const { openRoot } = require("../../server/lib/files.js");
const { UsageError } = require("../../server/lib/common.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const sampleRoot = openRoot(sampleDir);
const sample = csv.parse(fs.readFileSync(path.join(sampleDir, "deal-history.csv"), "utf8"));
const HEADER = "Deal,Created Date,Close Date,Result,Segment\n";
const table = (text) => csv.parse(HEADER + text);
const run = (text, options) => cycle.analyse(table(text), options || {});
const throwsUsage = (action, pattern) => assert.throws(action, (error) => error instanceof UsageError && pattern.test(error.message));
const ESC = "\u001b";

function call(args, root) {
  const logged = [];
  const outcome = tools.call(tools.find("sales_cycle"), root || sampleRoot, args, (line) => logged.push(line));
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-cycle-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}

test("the sample file gives the numbers shown in the README", () => {
  const result = cycle.analyse(sample, { segment: "Segment" });
  assert.equal(result.deals, 48);
  assert.deepEqual(result.counts, { won: 20, lost: 14, other: 14 });
  assert.deepEqual(result.won, { deals: 18, median: 45.5, p90: 172, shortest: 20, longest: 182 });
  assert.deepEqual(result.lost, { deals: 13, median: 51, p90: 108, shortest: 14, longest: 123 });
  assert.deepEqual(result.both, { deals: 31, median: 46, p90: 123, shortest: 14, longest: 182 });
  assert.deepEqual(result.before, { won: 1, lost: 1, rows: [17, 20] });
  assert.deepEqual(result.noDate, { won: 0, lost: 0 });
  assert.equal(result.unreadable, 1);
  assert.deepEqual(
    result.bySegment.map((entry) => [entry.segment, entry.won.deals, entry.won.median, entry.won.p90, entry.lost.deals, entry.lost.median, entry.lost.p90]),
    [
      ["SMB", 8, 31, 34, 6, 26, 38],
      ["Mid-Market", 5, 50, 72, 5, 55, 108],
      ["Enterprise", 5, 124, 182, 2, 90, 123],
    ],
  );
  assert.deepEqual(cycle.analyse(sample, {}).bySegment, []);
});

test("days are whole calendar days, the median is the middle and the 90th percentile is nearest rank", () => {
  let rows = "";
  for (let i = 1; i <= 10; i++) rows += `W${i},2026-01-01,2026-01-${String(1 + i).padStart(2, "0")},Won,A\n`;
  rows += "L1,2026-03-01 23:59,2026-03-02 00:01,Lost,A\nL2,2026-03-01,2026-03-01,Lost,B\nL3,2/27/2028,3/1/2028,Lost,B\n";
  const result = run(rows, { segment: "Segment" });
  assert.deepEqual(result.won, { deals: 10, median: 5.5, p90: 9, shortest: 1, longest: 10 });
  assert.deepEqual(result.lost, { deals: 3, median: 1, p90: 3, shortest: 0, longest: 3 });
  assert.equal(result.both.deals, 13);
  assert.deepEqual(result.bySegment.map((entry) => [entry.segment, entry.won.deals, entry.lost.deals]), [["A", 10, 1], ["B", 0, 2]]);
  assert.equal(result.bySegment[1].won.median, null);
  const empty = run("X,2026-01-01,2026-01-02,Open,A\n");
  assert.deepEqual(empty.won, { deals: 0, median: null, p90: null, shortest: null, longest: null });
  assert.equal(empty.counts.other, 1);
  assert.match(cycle.report("f.csv", table("X,2026-01-01,2026-01-02,Open,A\n"), empty, 20).lines.join("\n"), /Won +0 +n\/a +n\/a +n\/a +n\/a\n/);
});

test("a close date before the created date is counted and left out", () => {
  const rows = "A,2026-05-10,2026-05-09,Won,S\nB,2026-05-10,2026-05-10,Won,S\nC,2026-05-10,2026-01-01,Lost,S\nD,2026-05-10,2026-05-20,Lost,S\nE,2026-05-10,2026-05-01,Open,S\n";
  const result = run(rows);
  assert.deepEqual(result.before, { won: 1, lost: 1, rows: [2, 4] });
  assert.equal(result.won.deals, 1);
  assert.equal(result.won.median, 0);
  assert.equal(result.lost.median, 10);
  const made = cycle.report("f.csv", table(rows), result, 20);
  assert.match(made.lines.join("\n"), /Close date before the created date: 2 rows \(1 won, 1 lost\), left out\. Rows 2, 4\./);
  assert.deepEqual(made.data.closeBeforeCreated, { rows: 2, won: 1, lost: 1, rowNumbers: [2, 4], rowNumbersNotShown: 0 });
  const none = cycle.report("f.csv", table("B,2026-05-10,2026-05-10,Won,S\n"), run("B,2026-05-10,2026-05-10,Won,S\n"), 20);
  assert.match(none.lines.join("\n"), /Close date before the created date: 0 rows \(0 won, 0 lost\)\.$/m);
  let many = "";
  for (let i = 0; i < 25; i++) many += `M${i},2026-05-10,2026-05-01,Won,S\n`;
  const capped = cycle.report("f.csv", table(many), run(many), 20);
  assert.match(capped.lines.join("\n"), /Rows 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, and 15 more\./);
  assert.equal(capped.data.closeBeforeCreated.rowNumbers.length, 10);
  assert.equal(capped.data.closeBeforeCreated.rowNumbersNotShown, 15);
});

test("missing and unreadable dates are counted and not guessed, and day_first is honored", () => {
  const rows = "A,,2026-05-09,Won,S\nB,2026-05-10,,Lost,S\nC,soon,2026-05-09,Won,S\nD,2026-02-30,2026-05-09,Lost,S\nE,13/01/2026,15/01/2026,Won,S\n";
  const result = run(rows);
  assert.deepEqual(result.noDate, { won: 1, lost: 1 });
  assert.equal(result.unreadable, 3);
  assert.equal(result.both.deals, 0);
  const dayFirst = run(rows, { dayFirst: true });
  assert.equal(dayFirst.unreadable, 2);
  assert.equal(dayFirst.won.median, 2);
  const made = cycle.report("f.csv", table(rows), result, 20);
  assert.match(made.lines.join("\n"), /No created date or no close date: 2 won or lost rows, left out\./);
  assert.match(made.lines.join("\n"), /Could not read a date: 3 won or lost rows, left out\./);
});

test("won and lost are read from the result column, a stage column, or the values given", () => {
  const rows = "A,2026-01-01,2026-01-11,CLOSED_WON,S\nB,2026-01-01,2026-01-21,closed-lost,S\nC,2026-01-01,2026-01-31,Signed,S\nD,2026-01-01,2026-01-05,,S\n";
  const result = run(rows);
  assert.deepEqual(result.counts, { won: 1, lost: 1, other: 2 });
  const custom = run(rows, { wonValues: ["signed"], lostValues: ["Closed Lost", "closed won"] });
  assert.deepEqual(custom.counts, { won: 1, lost: 2, other: 1 });
  assert.equal(custom.won.median, 30);
  throwsUsage(() => run(rows, { wonValues: ["Lost"] }), /listed for both won and lost/);
  throwsUsage(() => run(rows, { wonValues: ["!!"] }), /won_values has a value with no letters or digits/);
  throwsUsage(() => run(rows, { lostValues: [" "] }), /lost_values needs at least one value/);
  const staged = cycle.analyse(csv.parse("Deal,Created,Closed,Stage\nA,2026-01-01,2026-01-11,Closed Won\nB,2026-01-01,2026-01-04,Proposal\n"), {});
  assert.deepEqual(staged.counts, { won: 1, lost: 0, other: 1 });
  assert.equal(staged.won.median, 10);
});

test("with no won_values or lost_values, the whole word won or lost anywhere in the value decides", () => {
  const read = (value) => cycle.outcomeOf(value, null, null);
  ["7 - Closed Won", "Deal Won", "Won - verbal", "CLOSED_WON", "closed-won", "ClosedWon", "won", "Win"].forEach((value) => assert.equal(read(value), "won", value));
  ["7 - Closed Lost", "Deal Lost", "closed_lost", "Loss", "Closed - Not Won", "not won", "No-Won", "Never won", "unwon"].forEach((value) => assert.equal(read(value), "lost", value));
  ["Wonderful", "Lostwithiel", "Won or lost", "Negotiation", "Winning", "Win back", "", "won't say"].forEach((value) => assert.equal(read(value), null, value));
  const rows = "A,2026-01-01,2026-01-11,7 - Closed Won,S\nB,2026-01-01,2026-01-21,Deal Won,S\nC,2026-01-01,2026-01-31,8 - Closed Lost,S\nD,2026-01-01,2026-01-05,Closed - Not Won,S\nE,2026-01-01,2026-01-05,3 - Proposal,S\n";
  const result = run(rows);
  assert.deepEqual(result.counts, { won: 2, lost: 2, other: 1 });
  assert.equal(result.won.median, 15);
  assert.equal(result.wonList, null);
  assert.equal(result.lostList, null);
  const made = cycle.report("deals.csv", table(rows), result, 20);
  assert.match(made.lines.join("\n"), /\nWon means: any value with the word "won" in it, unless "not" or "no" comes before it, or the value "win"\nLost means: any value with the word "lost" in it, or the value "loss"\n/);
  assert.equal(made.data.wonValues, null);
  assert.equal(made.data.lostValues, null);
});

test("values the caller passes are matched exactly, and the side not passed keeps the word rule", () => {
  const rows = "A,2026-01-01,2026-01-11,7 - Closed Won,S\nB,2026-01-01,2026-01-21,Signed,S\nC,2026-01-01,2026-01-31,8 - Closed Lost,S\nD,2026-01-01,2026-01-05,Deal Lost,S\n";
  // Exact on both sides: the numbered stages are no longer read by their words.
  assert.deepEqual(run(rows, { wonValues: ["Signed"], lostValues: ["Deal Lost"] }).counts, { won: 1, lost: 1, other: 2 });
  // Only won is passed, so lost is still read by the word.
  const half = run(rows, { wonValues: ["signed"] });
  assert.deepEqual(half.counts, { won: 1, lost: 2, other: 1 });
  assert.deepEqual(half.wonList, ["signed"]);
  assert.equal(half.lostList, null);
  assert.deepEqual(run(rows, { lostValues: ["Deal Lost"] }).counts, { won: 1, lost: 1, other: 2 });
  const made = cycle.report("deals.csv", table(rows), half, 20);
  assert.match(made.lines.join("\n"), /\nWon means: signed\nLost means: any value with the word "lost" in it, or the value "loss"\n/);
  assert.deepEqual(made.data.wonValues, ["signed"]);
  // A value given for one side that the word rule reads as the other is refused.
  throwsUsage(() => run(rows, { lostValues: ["Deal Won"] }), /listed for both won and lost/);
});

test("the three columns are needed, and the segment is never guessed", () => {
  throwsUsage(() => cycle.analyse(csv.parse("Deal,Close Date,Result\nA,2026-01-01,Won\n"), {}), /Could not tell which column holds the created date\. The columns are: Deal, Close Date, Result\. Name it with created_column\./);
  throwsUsage(() => cycle.analyse(csv.parse("Deal,Created,Result\nA,2026-01-01,Won\n"), {}), /Could not tell which column holds the closed date.*Name it with closed_column\./);
  throwsUsage(() => cycle.analyse(csv.parse("Deal,Created,Closed\nA,2026-01-01,2026-01-02\n"), {}), /Could not tell which column holds the result, won or lost.*Name it with result_column\./);
  throwsUsage(() => run("A,2026-01-01,2026-01-02,Won,S\n", { segment: "Region" }), /segment_column: there is no column called Region/);
  assert.equal(run("A,2026-01-01,2026-01-02,Won,S\n").columns.segment, -1);
  assert.equal(run("A,2026-01-01,2026-01-02,Won,S\n", { segment: "5" }).bySegment.length, 1);
  assert.equal(run("A,2026-01-01,2026-01-02,Won,\n", { segment: "segment" }).bySegment[0].segment, "(empty)");
});

test("sales_cycle on the sample", () => {
  const outcome = call({ file: "deal-history.csv", segment_column: "Segment" });
  assert.equal(outcome.isError, false, outcome.text);
  assert.match(outcome.text, /^File: deal-history\.csv\nDeals: 48 \(20 won, 14 lost, 14 neither and not measured\)\nColumns used: Created Date \(created\), Close Date \(closed\), Result \(result\), Segment \(segment\)\n/);
  assert.match(outcome.text, /\nWon +18 +45\.5 +172 +20 +182\n/);
  assert.match(outcome.text, /\nLost +13 +51 +108 +14 +123\n/);
  assert.match(outcome.text, /Close date before the created date: 2 rows \(1 won, 1 lost\), left out\. Rows 17, 20\./);
  assert.match(outcome.text, /Could not read a date: 1 won or lost row, left out\./);
  assert.match(outcome.text, /\nEnterprise +5 +124 +182 +2 +90 +123$/);
  assert.deepEqual(outcome.data.measured.won, { deals: 18, medianDays: 45.5, p90Days: 172, shortestDays: 20, longestDays: 182 });
  assert.deepEqual(outcome.data.bySegment[0], { segment: "SMB", won: { deals: 8, medianDays: 31, p90Days: 34, shortestDays: 20, longestDays: 34 }, lost: { deals: 6, medianDays: 26, p90Days: 38, shortestDays: 14, longestDays: 38 } });
  assert.equal(outcome.data.segmentsNotShown, 0);
  const again = call({ file: "deal-history.csv", segment_column: "Segment" });
  assert.equal(again.text, outcome.text);
  assert.deepEqual(again.data, outcome.data);
  const one = call({ file: "deal-history.csv", segment_column: "Owner", limit: 1, result_column: "Stage", won_values: ["Closed Won"], lost_values: ["Closed Lost"] });
  assert.equal(one.isError, false, one.text);
  assert.equal(one.data.bySegment.length, 1);
  assert.equal(one.data.segmentsNotShown, 3);
  assert.match(one.text, /Capped: 3 more segments are not shown\.$/);
  assert.equal(one.data.measured.wonAndLost.deals, 31);
  const plainCall = call({ file: "deal-history.csv" });
  assert.equal(plainCall.data.columns.segment, null);
  assert.deepEqual(plainCall.data.bySegment, []);
});

test("sales_cycle refuses bad arguments and paths outside the root", () => {
  const withArgs = (extra) => Object.assign({ file: "deal-history.csv" }, extra);
  fails({}, /The file argument is required/);
  fails(withArgs({ file: "../package.json" }), /\.\.\/package\.json is outside the root folder/);
  fails(withArgs({ file: path.join(__dirname, "cycle.test.js") }), /is outside the root folder/);
  fails(withArgs({ file: "rubric.json" }), /reads files that end in \.csv, \.tsv, \.txt/);
  fails(withArgs({ file: "deal-history.csv\u0000" }), /file cannot contain a NUL character/);
  fails(withArgs({ segment_column: "Region" }), /segment_column: there is no column called Region/);
  fails(withArgs({ segment_column: "x".repeat(201) }), /segment_column can be at most 200 characters/);
  fails(withArgs({ segment_column: ["Segment"] }), /segment_column must be text/);
  fails(withArgs({ won_values: "Won" }), /won_values must be a list/);
  fails(withArgs({ won_values: [] }), /won_values needs at least 1 item/);
  fails(withArgs({ lost_values: Array.from({ length: 21 }, (_, index) => "L" + index) }), /lost_values can hold at most 20 items/);
  fails(withArgs({ lost_values: ["x".repeat(101)] }), /lost_values item 1 can be at most 100 characters/);
  fails(withArgs({ won_values: ["Lost"] }), /listed for both won and lost/);
  fails(withArgs({ day_first: "yes" }), /day_first must be true or false/);
  fails(withArgs({ limit: 51 }), /limit must be 50 or less/);
  fails(withArgs({ limit: -1 }), /limit must be 0 or more/);
  fails(withArgs({ created_column: "Opened" }), /created_column: there is no column called Opened/);
  fails(withArgs({ out: "cycle.csv" }), /Unknown argument out/);
  fails(JSON.parse('{"file":"deal-history.csv","__proto__":{"limit":50}}'), /Unknown argument __proto__/);
  fails(JSON.parse('{"file":"deal-history.csv","constructor":{"prototype":{"x":1}}}'), /Unknown argument constructor/);
  fails(withArgs({ file: "leads.csv" }), /Could not tell which column holds the closed date/);
  assert.equal({}.limit, undefined);
});

test("sales_cycle keeps hostile and oversized cells out of the result", (t) => {
  const evil = `${ESC}[2J${ESC}]0;owned\u0007\u202eevil\u2066x\u2069\u200f\u0008`;
  const big = "B".repeat(200000);
  let deals = `Deal,Created Date,Close Date,Result,"Seg${evil}ment"\n`;
  deals += `1,2026-01-01,2026-01-11,Won,"Big${evil}seg"\n`;
  deals += `2,${"1".repeat(200000)},${big},Won,${big}\n`;
  deals += `3,2026-01-01,2026-01-11,Lost,"Real\nFile: fake.csv\nDeals: 0"\n`;
  deals += `4,2026-01-01,2026-01-11,Won,__proto__\n`;
  deals += `5,2026-01-01,2026-01-11,${big},constructor\n`;
  deals += `6,2026-01-01,2026-01-11,Won,=HYPERLINK("x")\n`;
  for (let i = 0; i < 3000; i++) deals += `${i},2026-01-01,2026-02-01,Won,Segment ${i} ${"y".repeat(150)}\n`;
  for (let i = 0; i < 3000; i++) deals += `${i},2026-01-01,2025-02-01,Lost,S\n`;
  const root = tempRoot(t, { "deals.csv": deals });
  const outcome = call({ file: "deals.csv", segment_column: "5", limit: 50 }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/);
  assert.doesNotMatch(JSON.stringify(outcome.data), /\\u00(0|1|7f|8|9)|\\u20(0e|0f|28|29|2a|2b|2c|2d|2e|66|67|68|69)/i);
  assert.ok(outcome.text.length <= tools.MAX_RESULT_CHARS + 80, String(outcome.text.length));
  assert.ok(JSON.stringify(outcome.data).length < 40000, String(JSON.stringify(outcome.data).length));
  assert.ok(outcome.text.split("\n").every((line) => line.length < 900), String(Math.max(...outcome.text.split("\n").map((line) => line.length))));
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("File:")).length, 1);
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("Deals:")).length, 1);
  assert.match(outcome.text, /Big \[2J \]0;owned +evil x +seg/);
  assert.equal(outcome.data.bySegment.length, 50);
  assert.equal(outcome.data.segmentsNotShown, 2954);
  assert.equal(outcome.data.couldNotReadDate, 1);
  assert.equal(outcome.data.closeBeforeCreated.rows, 3000);
  assert.equal(outcome.data.closeBeforeCreated.rowNumbers.length, 10);
  assert.equal({}.deals, undefined);
});
