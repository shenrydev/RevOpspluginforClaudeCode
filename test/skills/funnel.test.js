// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, outcomeOf } = require("../../skills/funnel-conversion/scripts/funnel.js");
const csv = require("../../skills/funnel-conversion/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "funnel-conversion", "scripts", "funnel.js");
const sample = path.join(__dirname, "..", "..", "skills", "funnel-conversion", "sample", "opportunities.csv");

function funnel(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-funnel-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "deals.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(funnel(...argv, "--json").out);
const HEADER = "Deal Name,Stage,Stage Before Lost,Created Date\n";
const STAGES = ["--stages", "Qualification,Discovery,Proposal,Negotiation"];
const reached = (result) => result.stages.map((entry) => entry.reached);

test("the sample file gives the numbers shown in the README", () => {
  const result = funnel(sample, ...STAGES);
  assert.equal(result.code, 0);
  assert.match(result.out, /Records: 40 \(20 open, 5 won, 14 lost, 1 left out\)/);
  assert.match(result.out, /Stage order: Qualification, Discovery, Proposal, Negotiation, then Won/);
  assert.match(result.out, /Columns used: Stage \(stage\), Stage Before Lost \(lost at\)/);
  assert.match(result.out, /Left out: 1 record \(1 with a stage that is not in --stages\)\. Every number below is for the other 39\./);
  assert.match(result.out, /Not placed: On Hold \(1\)\. Add a stage to --stages to count it\./);
  assert.match(result.out, /Qualification\s+39\s+7\s+7\s+25\s+64\.1%$/m);
  assert.match(result.out, /Discovery\s+25\s+6\s+3\s+16\s+64\.0%$/m);
  assert.match(result.out, /Proposal\s+16\s+5\s+2\s+9\s+56\.3%$/m);
  assert.match(result.out, /Negotiation\s+9\s+2\s+2\s+5\s+55\.6%\s+small sample$/m);
  assert.match(result.out, /^Won\s+5$/m);
  assert.match(result.out, /Small sample: 1 stage has under 10 records\. One record moves that rate a lot\. Do not rely on it\./);
  assert.match(result.out, /Qualification to won: 12\.8% \(5 won of 39 that reached Qualification\)/);
  assert.match(result.out, /Lost records: 12 placed by the Stage Before Lost column\./);
  assert.match(result.out, /Counted in the first stage only: 2 lost records \(2 with that cell empty\)/);
});

test("a record is counted in its stage and in every stage before it", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Qualification,,2026-01-01\n" +
      "B,discovery,,2026-01-01\n" +
      "C, Proposal ,,2026-01-01\n" +
      "D,Negotiation,,2026-01-01\n" +
      "E,Closed Won,,2026-01-01\n" +
      "F,Closed Lost,Proposal,2026-01-01\n" +
      "G,Closed Lost,Discovery,2026-01-01\n" +
      "H,Closed Lost,,2026-01-01\n",
  );
  const result = json(file, ...STAGES);
  assert.deepEqual([result.records, result.placed, result.open, result.won, result.lost], [8, 8, 4, 1, 3]);
  assert.deepEqual(result.stageOrder, ["Qualification", "Discovery", "Proposal", "Negotiation"]);
  assert.deepEqual(result.stages, [
    { stage: "Qualification", reached: 8, open: 1, lost: 1, movedOn: 6, rateToNext: 75, smallSample: true },
    { stage: "Discovery", reached: 6, open: 1, lost: 1, movedOn: 4, rateToNext: 66.7, smallSample: true },
    { stage: "Proposal", reached: 4, open: 1, lost: 1, movedOn: 2, rateToNext: 50, smallSample: true },
    { stage: "Negotiation", reached: 2, open: 1, lost: 0, movedOn: 1, rateToNext: 50, smallSample: true },
    { stage: "Won", reached: 1, open: 0, lost: 0, movedOn: null, rateToNext: null, smallSample: false },
  ]);
  assert.deepEqual(result.firstStageToWon, { stage: "Qualification", reached: 8, won: 1, rate: 12.5, smallSample: true });
  assert.deepEqual(result.lostRecords, { hasLostAtColumn: true, placedByColumn: 2, noStage: 1, stageNotKnown: 0 });
  // Every stage sums: reached is open here, plus lost here, plus moved on.
  result.stages.slice(0, -1).forEach((entry) => assert.equal(entry.reached, entry.open + entry.lost + entry.movedOn, entry.stage));
});

test("a stage with too few records is marked, and --min-sample moves the line", (t) => {
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push(`Q${i},Qualification,,2026-01-01`);
  for (let i = 0; i < 9; i++) rows.push(`D${i},Discovery,,2026-01-01`);
  rows.push("W,Closed Won,,2026-01-01");
  const file = fileWith(t, HEADER + rows.join("\n") + "\n");
  const result = json(file, "--stages", "Qualification,Discovery");
  assert.deepEqual(reached(result), [22, 10, 1]);
  assert.deepEqual(result.stages.map((entry) => entry.smallSample), [false, false, false]);
  assert.equal(result.minSample, 10);
  assert.doesNotMatch(funnel(file, "--stages", "Qualification,Discovery").out, /small sample/i);
  const strict = funnel(file, "--stages", "Qualification,Discovery", "--min-sample", "11");
  assert.match(strict.out, /Discovery\s+10\s+9\s+0\s+1\s+10\.0%\s+small sample/);
  assert.match(strict.out, /Small sample: 1 stage has under 11 records\./);
  assert.match(funnel(file, "--stages", "Qualification,Discovery", "--min-sample", "23").out, /Small sample: 2 stages have under 23 records\./);
  assert.match(funnel(file, "--stages", "Qualification,Discovery", "--min-sample", "0").err, /--min-sample must be 1 or more/);
});

test("lost records with no known stage are counted in the first stage only, and the report says so", (t) => {
  const none = fileWith(t, "Deal Name,Stage\nA,Discovery\nB,Closed Lost\nC,Closed Lost\nD,Closed Won\n");
  const result = json(none, "--stages", "Qualification,Discovery");
  assert.deepEqual(reached(result), [4, 2, 1]);
  assert.deepEqual(result.lostRecords, { hasLostAtColumn: false, placedByColumn: 0, noStage: 2, stageNotKnown: 0 });
  assert.equal(result.columns.lostAt, null);
  const text = funnel(none, "--stages", "Qualification,Discovery").out;
  assert.match(text, /Lost records: no column says which stage a record was lost in, so all 2 are counted in the first stage only\./);
  assert.match(text, /That makes the first rate read low and the later rates read high\. Name the column with --lost-at\./);

  const odd = fileWith(t, "Deal Name,Stage,Last Stage\nA,Closed Lost,Discovery\nB,Closed Lost,Legal review\nC,Closed Lost,\nD,Closed Lost,Closed Won\n");
  const placed = json(odd, "--stages", "Qualification,Discovery");
  assert.equal(placed.columns.lostAt, "Last Stage");
  assert.deepEqual(placed.lostRecords, { hasLostAtColumn: true, placedByColumn: 1, noStage: 1, stageNotKnown: 2 });
  assert.deepEqual(reached(placed), [4, 1, 0]);
  assert.match(funnel(odd, "--stages", "Qualification,Discovery").out, /Counted in the first stage only: 3 lost records \(1 with that cell empty, 2 with a value that is not in --stages\)/);
  // The guess can be turned off, or another column named.
  assert.equal(json(odd, "--stages", "Qualification,Discovery", "--lost-at", "none").lostRecords.hasLostAtColumn, false);
  assert.match(funnel(odd, "--stages", "Qualification,Discovery", "--lost-at", "Nope").err, /--lost-at: there is no column called Nope/);
});

test("--stages is needed, in order, with no repeats and no closed stages", (t) => {
  const file = fileWith(t, HEADER + "A,Discovery,,2026-01-01\nB,Discovery,,2026-01-01\nC,Demo,,2026-01-01\nD,Closed Won,,2026-01-01\nE,,,2026-01-01\n");
  const missing = funnel(file);
  assert.equal(missing.code, 2);
  assert.equal(missing.out, "");
  assert.match(missing.err, /--stages is needed: your open stages in order, earliest first/);
  assert.match(missing.err, /The stage values in this file are: Discovery \(2\), Closed Won \(1\), Demo \(1\)\./);
  assert.match(funnel(file, "--stages", "Discovery").err, /--stages needs at least two stages/);
  assert.match(funnel(file, "--stages", "Discovery,discovery").err, /--stages names discovery twice/);
  assert.match(funnel(file, "--stages", "Discovery,Closed Won").err, /--stages lists open stages only, and Closed Won reads as won or lost/);
  assert.match(funnel(file, "--stages", " , ").err, /--stages needs at least one value/);
  // The order given is the order used, whatever the file's order is.
  const result = json(file, "--stages", "Demo, Discovery");
  assert.deepEqual(result.stages.map((entry) => [entry.stage, entry.reached]), [["Demo", 4], ["Discovery", 3], ["Won", 1]]);
  assert.deepEqual(result.leftOut, { total: 1, noStage: 1, notInStages: 0, noCreated: 0, createdNotRead: 0, beforePeriod: 0, afterPeriod: 0 });
  // A stage in the file that is not in the list is left out and named.
  const partial = json(file, "--stages", "Qualification,Discovery");
  assert.deepEqual(partial.notPlacedValues, [{ value: "Demo", records: 1 }]);
  assert.equal(partial.leftOut.notInStages, 1);
  assert.match(funnel(file, "--stages", "Qualification,Discovery").out, /Left out: 2 records \(1 with no stage, 1 with a stage that is not in --stages\)/);
  assert.match(funnel(file, "--stage", "Nope", "--stages", "a,b").err, /--stage: there is no column called Nope/);
  assert.match(funnel(fileWith(t, "Deal,Amount\nA,1\n"), "--stages", "a,b").err, /No stage column was found\. The columns are: Deal, Amount\. Name one with --stage\./);
});

test("won and lost are read from the word in the value, or from the names given", (t) => {
  assert.equal(outcomeOf("Closed Won", null, null), "won");
  assert.equal(outcomeOf("Closed/Lost", null, null), "lost");
  assert.equal(outcomeOf("Not won", null, null), "lost");
  assert.equal(outcomeOf("Wonderful", null, null), null);
  assert.equal(outcomeOf("Signed", ["signed"], null), "won");
  const file = fileWith(t, "Deal,Stage\nA,Signed\nB,Dead\nC,Trial\nD,Trial\nE,Closed Won\n");
  const result = json(file, "--stages", "Trial,Closed Won", "--won", "Signed", "--lost", "dead");
  assert.deepEqual([result.open, result.won, result.lost], [3, 1, 1]);
  assert.deepEqual(reached(result), [5, 2, 1]);
  assert.deepEqual(result.wonValues, ["signed"]);
  assert.match(funnel(file, "--stages", "Trial,Demo", "--won", "Signed").out, /Won means: signed\nLost means: any value with the word "lost" in it/);
  assert.match(funnel(file, "--stages", "Trial,Demo", "--won", "x", "--lost", "X").err, /--won and --lost name the same value/);
});

test("--from and --to keep only records created in the period", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Old,Discovery,,2026-03-31\n" +
      "First,Discovery,,2026-04-01\n" +
      "Last,Closed Won,,6/30/2026\n" +
      "Late,Closed Won,,2026-07-01\n" +
      "Blank,Discovery,,\n" +
      "Odd,Discovery,,June\n",
  );
  const all = json(file, "--stages", "Qualification,Discovery");
  assert.equal(all.placed, 6);
  assert.deepEqual(all.period, { from: null, to: null });
  assert.equal(all.columns.created, null, "the created column is not used without a period");
  assert.match(funnel(file, "--stages", "Qualification,Discovery").out, /Period: not applied\. Records of every created date are counted\./);
  const some = json(file, "--stages", "Qualification,Discovery", "--from", "2026-04-01", "--to", "2026-06-30");
  assert.equal(some.placed, 2);
  assert.equal(some.columns.created, "Created Date");
  assert.deepEqual(some.leftOut, { total: 4, noStage: 0, notInStages: 0, noCreated: 1, createdNotRead: 1, beforePeriod: 1, afterPeriod: 1 });
  assert.match(funnel(file, "--stages", "Qualification,Discovery", "--from", "2026-04-01", "--to", "2026-06-30").out, /Period: created dates from 2026-04-01 to 2026-06-30/);
  assert.match(funnel(file, "--stages", "Qualification,Discovery", "--to", "2026-06-30").out, /Period: created dates up to 2026-06-30/);
  assert.match(funnel(file, "--stages", "Qualification,Discovery", "--from", "2026-07-01").out, /Period: created dates from 2026-07-01\n/);
  assert.match(funnel(file, "--stages", "Qualification,Discovery", "--from", "2026-07-01", "--to", "2026-06-01").err, /The period starts on 2026-07-01, after it ends on 2026-06-01/);
  assert.match(funnel(file, "--stages", "Qualification,Discovery", "--from", "July").err, /--from must be a date written as YYYY-MM-DD/);
  assert.match(funnel(fileWith(t, "Deal,Stage\nA,Discovery\n"), "--stages", "Qualification,Discovery", "--from", "2026-01-01").err, /--from and --to need a created date column/);
  // 3/4/2026 is March 4 unless --day-first is given.
  const dated = fileWith(t, HEADER + "A,Discovery,,3/4/2026\n");
  assert.equal(json(dated, "--stages", "Qualification,Discovery", "--from", "2026-04-01").placed, 0);
  assert.equal(json(dated, "--stages", "Qualification,Discovery", "--from", "2026-04-01", "--day-first").placed, 1);
});

test("an empty funnel gives n/a, not a divide by zero", (t) => {
  const file = fileWith(t, "Deal,Stage\nA,Other\n");
  const result = json(file, "--stages", "Qualification,Discovery");
  assert.deepEqual(reached(result), [0, 0, 0]);
  assert.equal(result.stages[0].rateToNext, null);
  assert.equal(result.firstStageToWon.rate, null);
  assert.match(funnel(file, "--stages", "Qualification,Discovery").out, /Qualification to won: n\/a \(0 won of 0 that reached Qualification\)/);
});

test("--out saves every placed record with its status and furthest stage, and never by accident", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "placed.csv");
  const result = funnel(sample, ...STAGES, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 39 records to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers.slice(0, 2), ["Row", "Opportunity ID"]);
  assert.deepEqual(saved.headers.slice(-2), ["Status", "Furthest stage"]);
  assert.equal(saved.rows.length, 39);
  const tally = (column, value) => saved.rows.filter((row) => row[saved.headers.indexOf(column)] === value).length;
  assert.deepEqual([tally("Status", "Open"), tally("Status", "Won"), tally("Status", "Lost")], [20, 5, 14]);
  assert.deepEqual(["Qualification", "Discovery", "Proposal", "Negotiation", "Won"].map((stage) => tally("Furthest stage", stage)), [14, 9, 7, 4, 5]);
  const again = funnel(sample, ...STAGES, "--out", out);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists\. Use --force to replace it\./);
  assert.equal(funnel(sample, ...STAGES, "--out", out, "--force").code, 0);
  assert.equal(json(sample, ...STAGES).saved, null);
});

test("the script runs from the command line, prints help, and never needs the clock", () => {
  const result = spawnSync(process.execPath, [script, sample, ...STAGES], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /Qualification to won: 12\.8%/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^funnel\.js: count how many records reached each stage/);
  const none = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage:/);
  assert.doesNotMatch(fs.readFileSync(script, "utf8"), /--today|localToday|Date\.now/);
});
