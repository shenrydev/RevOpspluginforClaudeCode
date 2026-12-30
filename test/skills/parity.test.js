// Ported from the tests of GTM Agent Skills 0.6.0. Only the paths differ.
// Pins what these scripts share with the tools of the GTM MCP Server: the
// header names each check guesses a column from, the words that mean won,
// lost and closed, and small worked examples. The same lists and the same
// numbers are pinned in that repository's test/parity.test.js, so the two
// give the same answer on the same file.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const skill = (name, script) => require(path.join(__dirname, "..", "..", "skills", name, "scripts", script));
const funnel = skill("funnel-conversion", "funnel.js");
const cycle = skill("sales-cycle-length", "cycle.js");
const coverage = skill("pipeline-coverage", "coverage.js");
const pipeline = skill("pipeline-hygiene", "pipeline.js");
const forecast = skill("forecast-check", "forecast.js");

const namesOf = (columns, key) => columns.find((column) => column.key === key).names;

function fileWith(t, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-parity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "deals.csv");
  fs.writeFileSync(file, text);
  return file;
}

// Runs a script with --json and returns what it printed as an object.
function json(script, ...argv) {
  const out = [];
  const err = [];
  const code = script.run(argv.concat("--json"), { out: (line) => out.push(line), err: (line) => err.push(line) });
  assert.equal(code, 0, err.join("\n"));
  return JSON.parse(out.join("\n"));
}

test("funnel conversion guesses the stage and lost at columns from the shared lists", () => {
  assert.deepEqual(namesOf(funnel.COLUMNS, "stage"), ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage", "status"]);
  assert.deepEqual(namesOf(funnel.COLUMNS, "lostAt"), [
    "furthest stage",
    "furthest stage reached",
    "stage reached",
    "stage before lost",
    "lost at stage",
    "lost in stage",
    "lost stage",
    "stage when lost",
    "last stage",
    "last open stage",
    "stage before close",
    "previous stage",
    "prior stage",
  ]);
});

// Ten records: three open, three won and four lost, each lost one with the
// stage it was lost in. Both repositories pin the same counts for it.
const FUNNEL_ROWS = "1,A,\n2,B,\n3,C,\n4,Closed Won,\n5,Closed Won,\n6,Closed Won,\n7,Closed Lost,A\n8,Closed Lost,B\n9,Closed Lost,B\n10,Closed Lost,C\n";

test("funnel conversion reads the header the server sample uses, and gives the shared worked example", (t) => {
  ["Furthest Stage", "Stage Before Lost", "Lost In Stage", "Prior Stage"].forEach((header) => {
    const result = json(funnel, fileWith(t, `Deal,Stage,${header}\n` + FUNNEL_ROWS), "--stages", "A,B,C");
    assert.equal(result.columns.lostAt, header);
    assert.equal(result.lostRecords.placedByColumn, 4, header);
    assert.deepEqual(result.stages.map((entry) => entry.reached), [10, 8, 5, 3], header);
    assert.deepEqual(result.stages.map((entry) => entry.rateToNext), [80, 62.5, 60, null], header);
  });
});

test("sales cycle guesses its columns from the shared lists", () => {
  assert.deepEqual(namesOf(cycle.COLUMNS, "created"), ["created date", "created", "created at", "create date", "date created", "created on", "open date", "opened"]);
  assert.deepEqual(namesOf(cycle.COLUMNS, "closeDate"), ["close date", "closed date", "closing date", "closed", "closed at", "date closed", "closed on", "actual close date"]);
  assert.deepEqual(namesOf(cycle.COLUMNS, "outcome"), ["outcome", "result", "won lost", "win loss", "stage", "stage name", "deal stage", "opportunity stage", "sales stage", "status"]);
});

// What each value reads as with no list of won or lost values given.
const OUTCOMES = [
  ["7 - Closed Won", "won"],
  ["Deal Won", "won"],
  ["Won - verbal", "won"],
  ["CLOSED_WON", "won"],
  ["ClosedWon", "won"],
  ["Win", "won"],
  ["8 - Closed Lost", "lost"],
  ["Deal Lost", "lost"],
  ["closed_lost", "lost"],
  ["Loss", "lost"],
  ["Closed - Not Won", "lost"],
  ["No-Won", "lost"],
  ["unwon", "lost"],
  ["Won or lost", null],
  ["Wonderful", null],
  ["Lostwithiel", null],
  ["Win back", null],
  ["won't say", null],
  ["3 - Proposal", null],
  ["", null],
];

// Nine deals with numbered stage names. Both repositories pin the same
// counts, medians and 90th percentiles for it.
const CYCLE_FILE =
  "Deal,Created Date,Close Date,Stage\n" +
  "A,2026-01-01,2026-01-11,7 - Closed Won\nB,2026-01-01,2026-01-21,7 - Closed Won\nC,2026-01-01,2026-02-10,Deal Won\nD,2026-01-01,2026-01-06,CLOSED_WON\n" +
  "E,2026-01-01,2026-01-31,8 - Closed Lost\nF,2026-01-01,2026-03-02,Closed - Not Won\nG,2026-01-01,2026-01-15,Loss\n" +
  "H,2026-01-01,2026-01-08,3 - Proposal\nI,2026-01-01,2026-01-09,Won or lost\n";

test("sales cycle reads won and lost by the shared word rule, and gives the shared worked example", (t) => {
  OUTCOMES.forEach(([value, outcome]) => assert.equal(cycle.outcomeOf(value, null, null), outcome, value));
  const result = json(cycle, fileWith(t, CYCLE_FILE));
  assert.equal(result.notClosed, 2);
  const numbers = (entry) => [entry.deals, entry.medianDays, entry.p90Days];
  assert.deepEqual(numbers(result.overall.won), [4, 15, 40]);
  assert.deepEqual(numbers(result.overall.lost), [3, 30, 60]);
  assert.deepEqual(numbers(result.overall.all), [7, 20, 60]);
});

test("pipeline coverage guesses its columns from the shared lists", (t) => {
  assert.deepEqual(namesOf(coverage.COLUMNS, "amount"), ["amount", "deal amount", "opportunity amount", "deal value", "value", "deal size", "acv", "arr", "tcv"]);
  assert.deepEqual(namesOf(coverage.COLUMNS, "stage"), ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage"]);
  assert.deepEqual(namesOf(coverage.COLUMNS, "closeDate"), ["close date", "expected close date", "closing date", "expected close"]);
  assert.deepEqual(namesOf(coverage.COLUMNS, "created"), ["created date", "created", "created at", "create date", "date created", "created on", "open date", "opened"]);
  // The headers the server already took and this script did not.
  [["TCV", "Opened"], ["Deal Size", "Opened"]].forEach(([amount, created]) => {
    const file = fileWith(t, `Deal,Stage,${amount},Close Date,${created}\nA,Proposal,40000,2027-03-20,2027-01-05\nB,Discovery,60000,2027-03-25,2027-01-20\n`);
    const result = json(coverage, file, "--target", "200000", "--win-rate", "25", "--period-end", "2027-03-31", "--today", "2027-02-15", "--cycle-days", "40");
    assert.equal(result.columns.amount, amount);
    assert.equal(result.columns.created, created);
  });
});

// A stage with the whole word closed, won or lost anywhere in it is closed.
const CLOSED = ["Closed Won", "7 - Closed Won", "8 - Closed Lost", "Deal Won", "Won - verbal", "6. LOST", "closed", "Closed/Lost", " closed - lost ", "won", "Lost"];
const OPEN = ["Proposal", "3 - Negotiation", "Closing soon", "Closedown review", "Wonder stage", "Disclosed", "Lostwood", "Enclosed", "closed_won", ""];

test("pipeline hygiene, forecast check and pipeline coverage read a closed stage by the same whole word rule", () => {
  [pipeline, forecast, coverage].forEach((check, index) => {
    CLOSED.forEach((stage) => assert.equal(check.isClosed(stage, null), true, `${index}: ${stage}`));
    OPEN.forEach((stage) => assert.equal(check.isClosed(stage, null), false, `${index}: ${stage}`));
  });
  // A list from the user replaces the rule in the two scripts that take one.
  [pipeline, forecast].forEach((check) => {
    assert.equal(check.isClosed("7 - Closed Won", ["signed"]), false);
    assert.equal(check.isClosed("Signed", ["signed"]), true);
  });
});

// Six deals with numbered stage names: three closed and three open. Both
// repositories pin the same counts for it.
const NUMBERED = "Deal,Stage,Amount,Close Date,Last Activity,Next Step,Owner,Forecast Category\nA,7 - Closed Won,100,2026-11-01,2026-11-01,x,Ann,Commit\nB,8 - Closed Lost,100,2026-11-01,2026-11-01,x,Ann,Commit\nC,3 - Proposal,100,2027-01-10,2026-12-10,x,Ann,Commit\nD,4 - Negotiation,100,2027-01-10,2026-12-10,x,Ann,Best Case\nE,2 - Discovery,100,2027-01-10,2026-12-10,x,Ann,Pipeline\nF,Deal Won,100,2026-11-01,2026-11-01,x,Ann,Commit\n";

test("numbered stage names: pipeline hygiene and forecast check leave the closed deals out", (t) => {
  const file = fileWith(t, NUMBERED);
  const hygiene = json(pipeline, file, "--today", "2026-12-15");
  assert.deepEqual([hygiene.deals, hygiene.open, hygiene.closed], [6, 3, 3]);
  const checked = json(forecast, file, "--today", "2026-12-15");
  assert.deepEqual([checked.deals, checked.open, checked.closed], [6, 3, 3]);
});
