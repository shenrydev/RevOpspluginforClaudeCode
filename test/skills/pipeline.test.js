// Ported from the tests of GTM Agent Skills 0.6.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, isClosed } = require("../../skills/pipeline-hygiene/scripts/pipeline.js");
const csv = require("../../skills/pipeline-hygiene/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "pipeline-hygiene", "scripts", "pipeline.js");
const sample = path.join(__dirname, "..", "..", "skills", "pipeline-hygiene", "sample", "opportunities.csv");

function pipeline(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-pipeline-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "deals.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(pipeline(...argv, "--json").out);
const HEADER = "Deal Name,Stage,Amount,Close Date,Last Activity,Next Step,Owner,Stage Changed\n";
const TODAY = ["--today", "2026-12-15"];

test("the sample file gives the numbers shown in the README", () => {
  const result = pipeline(sample, ...TODAY);
  assert.equal(result.code, 0);
  assert.match(result.out, /Deals: 18 \(15 open, 3 closed\)/);
  assert.match(result.out, /Open deals with a problem: 8 of 15 \(53\.3%\)/);
  assert.match(result.out, /Amount on those deals: 142,500 of 317,750\.5 open/);
  assert.match(result.out, /No activity in over 30 days\s+4\s+108,500/);
  assert.match(result.out, /In one stage over 60 days\s+4\s+108,500/);
  assert.match(result.out, /Could not read: 1 close date on open deals/);
  assert.match(result.out, /row 6 +Larkspur Print Works upgrade \| Proposal \| \(no owner\) \| 27,500/);
});

test("a healthy deal is not flagged and a closed deal is not checked", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Good deal,Proposal,1000,2027-01-10,2026-12-10,Send quote,Ada,2026-12-01\n" +
      "Old win,Closed Won,5000,2025-01-10,2025-01-10,,,2025-01-10\n" +
      "Old loss,closed lost,5000,2025-01-10,2025-01-10,,,\n" +
      "Short loss,Lost,1,,,,,\n",
  );
  const result = json(file, ...TODAY);
  assert.equal(result.deals, 4);
  assert.equal(result.open, 1);
  assert.equal(result.closed, 3);
  assert.equal(result.flagged, 0);
  assert.equal(result.openAmount, 1000);
  assert.deepEqual(result.rows, []);
});

test("each problem is found on its own", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Stale,Proposal,100,2027-01-10,2026-11-14,Step,Ada,2026-12-01\n" + // 31 days
      "Not stale yet,Proposal,100,2027-01-10,2026-11-15,Step,Ada,2026-12-01\n" + // 30 days
      "No activity,Proposal,100,2027-01-10,,Step,Ada,2026-12-01\n" +
      "Past close,Proposal,100,2026-12-14,2026-12-10,Step,Ada,2026-12-01\n" +
      "Closes today,Proposal,100,2026-12-15,2026-12-10,Step,Ada,2026-12-01\n" +
      "No close,Proposal,100,,2026-12-10,Step,Ada,2026-12-01\n" +
      "No amount,Proposal,,2027-01-10,2026-12-10,Step,Ada,2026-12-01\n" +
      "Zero amount,Proposal,0,2027-01-10,2026-12-10,Step,Ada,2026-12-01\n" +
      "No step,Proposal,100,2027-01-10,2026-12-10, ,Ada,2026-12-01\n" +
      "No owner,Proposal,100,2027-01-10,2026-12-10,Step,,2026-12-01\n" +
      "Stuck,Proposal,100,2027-01-10,2026-12-10,Step,Ada,2026-10-15\n" + // 61 days
      "Not stuck yet,Proposal,100,2027-01-10,2026-12-10,Step,Ada,2026-10-16\n", // 60 days
  );
  const result = json(file, ...TODAY);
  const byName = Object.fromEntries(result.rows.map((row) => [row.name, row.problems]));
  assert.deepEqual(byName, {
    Stale: ["No activity in 31 days"],
    "No activity": ["No activity date"],
    "Past close": ["Close date 2026-12-14 is in the past"],
    "No close": ["No close date"],
    "No amount": ["No amount"],
    "Zero amount": ["No amount"],
    "No step": ["No next step"],
    "No owner": ["No owner"],
    Stuck: ["In this stage for 61 days"],
  });
  assert.equal(result.flagged, 9);
  assert.equal(result.open, 12);
  const counts = Object.fromEntries(result.problems.map((problem) => [problem.problem, problem.deals]));
  assert.deepEqual(counts, {
    "No activity in over 30 days": 1,
    "No activity date": 1,
    "Close date in the past": 1,
    "No close date": 1,
    "No amount": 2,
    "No next step": 1,
    "No owner": 1,
    "In one stage over 60 days": 1,
  });
});

test("--stale-days and --stage-days move the limits", (t) => {
  const file = fileWith(t, HEADER + "Deal,Proposal,100,2027-01-10,2026-12-01,Step,Ada,2026-12-01\n");
  assert.equal(json(file, ...TODAY).flagged, 0);
  const tight = json(file, ...TODAY, "--stale-days", "13", "--stage-days", "13");
  assert.deepEqual(tight.rows[0].problems, ["No activity in 14 days", "In this stage for 14 days"]);
  assert.equal(tight.problems[0].problem, "No activity in over 13 days");
  assert.equal(json(file, ...TODAY, "--stale-days", "14", "--stage-days=14").flagged, 0);
  assert.equal(pipeline(file, "--stale-days", "0").code, 2);
  assert.equal(pipeline(file, "--stage-days", "two").code, 2);
});

test("--today changes the answer and must be a real date", (t) => {
  const file = fileWith(t, HEADER + "Deal,Proposal,100,2026-12-20,2026-12-01,Step,Ada,2026-12-01\n");
  assert.equal(json(file, "--today", "2026-12-15").flagged, 0);
  assert.deepEqual(json(file, "--today", "2027-03-01").rows[0].problems, ["No activity in 90 days", "Close date 2026-12-20 is in the past", "In this stage for 90 days"]);
  ["12/15/2026", "2026-02-30", "today", "2026-12-15 10:00", ""].forEach((value) => {
    const result = pipeline(file, "--today", value);
    assert.equal(result.code, 2, value);
    assert.match(result.err, /--today must be a date written as YYYY-MM-DD/);
  });
  const fromMachine = pipeline(file);
  assert.equal(fromMachine.code, 0);
  assert.match(fromMachine.out, /Today: \d{4}-\d{2}-\d{2} \(this machine's date\. Pass --today to fix it\.\)/);
});

test("amounts are summed per problem, by owner and in total", (t) => {
  const file = fileWith(
    t,
    HEADER +
      'A,Proposal,"$1,000.50",,2026-12-10,,Ada,2026-12-01\n' + // no close, no step
      "B,Proposal,2000,2027-01-10,2026-12-10,,Ada,2026-12-01\n" + // no step
      "C,Proposal,4000,2027-01-10,2026-12-10,Step,Bo,2026-12-01\n" + // fine
      "D,Proposal,lots,2027-01-10,2026-12-10,Step,Bo,2026-12-01\n", // unreadable amount
  );
  const result = json(file, ...TODAY);
  assert.equal(result.openAmount, 7000.5);
  assert.equal(result.flaggedAmount, 3000.5);
  const amounts = Object.fromEntries(result.problems.map((problem) => [problem.problem, problem.amount]));
  assert.equal(amounts["No close date"], 1000.5);
  assert.equal(amounts["No next step"], 3000.5);
  assert.equal(amounts["No amount"], 0);
  assert.deepEqual(result.couldNotRead, { closeDate: 0, lastActivity: 0, stageDate: 0, amount: 1 });
  assert.deepEqual(result.byOwner, [
    { owner: "Ada", open: 2, flagged: 2, openAmount: 3000.5, flaggedAmount: 3000.5 },
    { owner: "Bo", open: 2, flagged: 1, openAmount: 4000, flaggedAmount: 0 },
  ]);
  // Most problems first, then largest amount.
  assert.deepEqual(result.rows.map((row) => row.name), ["A", "B", "D"]);
});

test("dates that cannot be read are counted and never guessed", (t) => {
  const file = fileWith(
    t,
    HEADER + "A,Proposal,100,soon,next week,Step,Ada,Q3\n" + "B,Proposal,100,12/28/2026,12/09/2026,Step,Ada,11/25/2026\n" + "C,Closed Won,100,nope,nope,,,nope\n",
  );
  const result = json(file, ...TODAY);
  assert.equal(result.flagged, 0);
  assert.deepEqual(result.couldNotRead, { closeDate: 1, lastActivity: 1, stageDate: 1, amount: 0 });
  const text = pipeline(file, ...TODAY).out;
  assert.match(text, /Could not read: 1 close date, 1 last activity date, 1 stage date on open deals\. Those cells were not checked\./);
});

test("--day-first changes how 3/4/2026 is read", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,100,5/1/2026,4/3/2026,Step,Ada,4/3/2026\n");
  // Month first: close 1 May, activity 3 April. Day first: close 5 January, activity 4 March.
  assert.equal(json(file, "--today", "2026-04-20").flagged, 0);
  assert.deepEqual(json(file, "--today", "2026-04-20", "--day-first").rows[0].problems, ["No activity in 47 days", "Close date 2026-01-05 is in the past"]);
});

test("columns are guessed from whole header names and can be named or turned off", (t) => {
  const file = fileWith(t, "Opp,Phase,Value Notes,Deal Value,Closing,Owner Email,Rep\nA,Proposal,n/a,500,2026-01-01,x@y.example,Ada\n");
  const guessed = json(file, ...TODAY);
  // "Value Notes" and "Owner Email" only contain a known word, so they are not taken.
  assert.deepEqual(guessed.columns, { name: null, stage: null, amount: "Deal Value", closeDate: null, lastActivity: null, nextStep: null, owner: "Rep", stageDate: null });
  assert.equal(guessed.flagged, 0);
  assert.deepEqual(guessed.notChecked.sort(), ["Close date in the past", "In one stage over 60 days", "No activity date", "No activity in over 30 days", "No close date", "No next step"].sort());
  const named = json(file, ...TODAY, "--close-date", "closing", "--name", "1", "--stage", "Phase", "--owner", "none");
  assert.equal(named.columns.closeDate, "Closing");
  assert.equal(named.columns.name, "Opp");
  assert.equal(named.columns.owner, null);
  assert.deepEqual(named.rows, [{ row: 2, name: "A", stage: "Proposal", owner: "", amount: 500, problems: ["Close date 2026-01-01 is in the past"] }]);
  const missing = pipeline(file, "--owner", "Nobody");
  assert.equal(missing.code, 2);
  assert.match(missing.err, /--owner: there is no column called Nobody\. The columns are: Opp, Phase/);
  const text = pipeline(file, ...TODAY).out;
  assert.match(text, /Columns used: Deal Value \(amount\), Rep \(owner\)/);
  assert.match(text, /no stage column was found, so every deal is treated as open/);
  assert.match(text, /Not checked: No close date\. No close date column was found\./);
});

test("a file with none of the columns is refused with the list of columns", (t) => {
  const file = fileWith(t, "Alpha,Beta\n1,2\n");
  const result = pipeline(file, ...TODAY);
  assert.equal(result.code, 2);
  assert.match(result.err, /None of the columns this check needs were found\. The columns are: Alpha, Beta\./);
});

test("closed stages follow the default rule or the list given", (t) => {
  assert.equal(isClosed("Closed Won", null), true);
  assert.equal(isClosed(" closed - lost ", null), true);
  assert.equal(isClosed("won", null), true);
  assert.equal(isClosed("Closedown review", null), false);
  // The whole word decides, wherever it sits, so a numbered or prefixed stage is closed too.
  assert.equal(isClosed("7 - Closed Won", null), true);
  assert.equal(isClosed("Deal Lost", null), true);
  assert.equal(isClosed("Won back", null), true);
  assert.equal(isClosed("Wonderful", null), false);
  assert.equal(isClosed("", null), false);
  assert.equal(isClosed("Disqualified", ["disqualified"]), true);
  assert.equal(isClosed("Closed Won", ["disqualified"]), false);
  const file = fileWith(t, HEADER + "A,Disqualified,,,,,,\nB,Closed Won,,,,,,\n");
  assert.equal(json(file, ...TODAY).open, 1);
  const custom = json(file, ...TODAY, "--closed", "Disqualified, Parked");
  assert.equal(custom.open, 1);
  assert.equal(custom.rows[0].name, "B");
  assert.equal(pipeline(file, "--closed", " , ").code, 2);
  assert.match(pipeline(file, "--closed", "x", "--stage", "none").err, /--closed needs a stage column/);
  assert.match(pipeline(file, ...TODAY, "--closed", "Disqualified").out, /Closed stages: disqualified/);
});

test("--out saves the flagged rows with a Problems column and leaves the input alone", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "in.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input);
  const out = path.join(dir, "flagged.csv");
  const result = pipeline(input, ...TODAY, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 8 flagged rows to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.equal(saved.headers[0], "Row");
  assert.equal(saved.headers[saved.headers.length - 1], "Problems");
  assert.equal(saved.headers.length, 12);
  assert.equal(saved.rows.length, 8);
  const larkspur = saved.rows.find((row) => row[1] === "O-3005");
  assert.equal(larkspur[0], "6");
  assert.equal(larkspur[11], "No activity in 87 days; Close date 2026-11-14 is in the past; No next step; No owner; In this stage for 167 days");
  assert.ok(fs.readFileSync(input).equals(before));
  assert.match(pipeline(input, ...TODAY, "--out", out).err, /already exists\. Use --force/);
  assert.equal(pipeline(input, ...TODAY, "--out", out, "--force").code, 0);
  assert.equal(JSON.parse(pipeline(input, ...TODAY, "--out", out, "--force", "--json").out).saved, out);
});

test("--limit sets how many rows are printed", () => {
  const two = pipeline(sample, ...TODAY, "--limit", "2").out;
  assert.equal((two.match(/^ {2}row /gm) || []).length, 2);
  assert.match(two, /\.\.\.and 6 more flagged rows\./);
  const none = pipeline(sample, ...TODAY, "--limit", "0").out;
  assert.doesNotMatch(none, /Worst rows/);
  assert.equal(pipeline(sample, "--limit", "-1").code, 2);
});

test("more than 20 owners are cut short with a count", (t) => {
  const rows = Array.from({ length: 25 }, (_, index) => `Deal ${index},Proposal,100,2027-01-10,2026-12-10,Step,Owner ${String(index).padStart(2, "0")},2026-12-01`);
  const text = pipeline(fileWith(t, HEADER + rows.join("\n") + "\n"), ...TODAY).out;
  assert.match(text, /\.\.\.and 5 more owners\./);
});

test("help, unknown options and missing files", () => {
  const help = pipeline("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /--today YYYY-MM-DD/);
  assert.match(help.out, /Exit codes: 0 done, 2 could not run\./);
  assert.equal(pipeline().code, 2);
  assert.match(pipeline(sample, "--nope").err, /Unknown option --nope/);
  assert.match(pipeline("missing.csv").err, /Cannot find missing\.csv/);
  assert.match(pipeline(sample, sample).err, /Give one input file/);
  assert.match(pipeline(sample, "--out", "--force").err, /--out needs a value, but --force is an option/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--today", "2026-12-15", "--limit", "1"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.match(good.stdout, /Open deals with a problem: 8 of 15/);
  assert.equal(good.stderr, "");
  const bad = spawnSync(process.execPath, [script, "no-such-file.csv"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /Cannot find/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^pipeline\.js:/);
});
