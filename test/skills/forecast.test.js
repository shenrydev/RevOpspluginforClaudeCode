// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, isClosed, plain, categoryMap, earlyStages, NOTE } = require("../../skills/forecast-check/scripts/forecast.js");
const csv = require("../../skills/forecast-check/scripts/csv.js");

const folder = path.join(__dirname, "..", "..", "skills", "forecast-check");
const script = path.join(folder, "scripts", "forecast.js");
const sample = path.join(folder, "sample", "opportunities.csv");

function forecast(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-forecast-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "deals.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(forecast(...argv, "--json").out);
const HEADER = "Deal Name,Stage,Forecast Category,Amount,Close Date,Last Activity,Next Step,Owner\n";
const TODAY = ["--today", "2026-12-15"];
const PERIOD = ["--period-end", "2026-12-31"];
const STAGES = ["--stages", "Qualification,Discovery,Proposal,Negotiation"];
const problemsByName = (result) => Object.fromEntries(result.rows.map((row) => [row.name, row.problems]));
const categoryCounts = (result) => Object.fromEntries(result.categories.map((entry) => [entry.category, entry.deals]));

test("the sample file gives the numbers shown in the README", () => {
  const result = forecast(sample, ...TODAY, ...PERIOD, "--limit", "4");
  assert.equal(result.code, 0);
  assert.match(result.out, /Deals: 22 \(20 open, 2 closed\)/);
  assert.match(result.out, /^Today: 2026-12-15$/m);
  assert.match(result.out, /^Period ends: 2026-12-31$/m);
  assert.match(result.out, /Stage order: Qualification \(10\), Discovery \(25\), Proposal \(50\), Negotiation \(75\)\. Worked out from the median of the probability column for each stage\./);
  assert.match(result.out, /Early for a commit deal: Qualification, Discovery\. Those are the stages under 50\./);
  assert.match(result.out, /Commit deals with a problem: 5 of 9 \(55\.6%\)/);
  assert.match(result.out, /Commit amount on those deals: 135,000 of 293,000 \(46\.1%\)/);
  assert.match(result.out, /Best case deals with a problem: 3 of 6 \(50\.0%\)/);
  assert.match(result.out, /Best case amount on those deals: 40,000 of 87,750\.5 \(45\.6%\)/);
  assert.match(result.out, /Pipeline +2 +34,000 +not checked/);
  assert.match(result.out, /Other values in the category column: "Stretch" \(1\)\./);
  assert.match(result.out, /Commit in an early stage +2 +40,000\n/);
  assert.match(result.out, /Close date after the period ends +1 +40,000 +1 +31,000/);
  assert.match(result.out, /Could not read: 1 close date on open deals/);
  assert.match(result.out, /Bram Thistle +118,000 \(3\) +63,000 \(2\) +46,500 \(2\) +0 \(0\)/);
  assert.match(result.out, /row 3 +Commit \| Tidewater Looms expansion \| Proposal \| Otto Fenwick \| 32,000\n +Close date 2026-11-30 is in the past; No activity in 74 days; No next step/);
  assert.match(result.out, /\.\.\.and 4 more flagged rows\./);
});

test("it says that it checks record keeping only, in the report, the JSON and the help", () => {
  assert.equal(NOTE, "This checks record keeping only. It does not predict which deals will close.");
  const text = forecast(sample, ...TODAY, ...PERIOD, "--limit", "50").out;
  assert.ok(text.split("\n").includes(NOTE));
  assert.equal(json(sample, ...TODAY).note, NOTE);
  assert.ok(forecast("--help").out.includes(NOTE));
  // Nothing in the report reads as a prediction.
  assert.doesNotMatch(text.replace(NOTE, ""), /predict|will close|will slip|likely|at risk|expected to|weighted|win rate/i);
});

test("a commit deal with a kept-up record is not flagged, and closed deals are not checked", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Good,Negotiation,Commit,1000,2026-12-20,2026-12-10,Send order form,Ada\n" +
      "Old win,Closed Won,Commit,5000,2025-01-10,2025-01-10,,\n" +
      "Old loss,closed lost,Omitted,5000,2025-01-10,2025-01-10,,\n" +
      "Short loss,Lost,Commit,1,,,,\n",
  );
  const result = json(file, ...TODAY, ...PERIOD);
  assert.equal(result.deals, 4);
  assert.equal(result.open, 1);
  assert.equal(result.closed, 3);
  assert.equal(result.flagged, 0);
  assert.deepEqual(result.rows, []);
  assert.deepEqual(result.categories, [
    { category: "Commit", checked: true, deals: 1, amount: 1000, flagged: 0, flaggedAmount: 0 },
    { category: "Best case", checked: true, deals: 0, amount: 0, flagged: 0, flaggedAmount: 0 },
  ]);
});

test("each problem is found on its own in a commit deal", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Past close,Negotiation,Commit,100,2026-12-14,2026-12-10,Step,Ada\n" +
      "Closes today,Negotiation,Commit,100,2026-12-15,2026-12-10,Step,Ada\n" +
      "After period,Negotiation,Commit,100,2027-01-01,2026-12-10,Step,Ada\n" +
      "Last day of period,Negotiation,Commit,100,2026-12-31,2026-12-10,Step,Ada\n" +
      "No close,Negotiation,Commit,100,,2026-12-10,Step,Ada\n" +
      "Early,Discovery,Commit,100,2026-12-20,2026-12-10,Step,Ada\n" +
      "Stale,Negotiation,Commit,100,2026-12-20,2026-11-14,Step,Ada\n" + // 31 days
      "Not stale yet,Negotiation,Commit,100,2026-12-20,2026-11-15,Step,Ada\n" + // 30 days
      "No activity,Negotiation,Commit,100,2026-12-20,,Step,Ada\n" +
      "No step,Negotiation,Commit,100,2026-12-20,2026-12-10, ,Ada\n" +
      "No amount,Negotiation,Commit,,2026-12-20,2026-12-10,Step,Ada\n" +
      "Zero amount,Negotiation,Commit,0,2026-12-20,2026-12-10,Step,Ada\n",
  );
  const result = json(file, ...TODAY, ...PERIOD, ...STAGES);
  assert.deepEqual(problemsByName(result), {
    "Past close": ["Close date 2026-12-14 is in the past"],
    "After period": ["Close date 2027-01-01 is after the period ends on 2026-12-31"],
    "No close": ["No close date"],
    Early: ["Commit in an early stage (Discovery)"],
    Stale: ["No activity in 31 days"],
    "No activity": ["No activity date"],
    "No step": ["No next step"],
    "No amount": ["No amount"],
    "Zero amount": ["No amount"],
  });
  assert.equal(result.flagged, 9);
  assert.equal(result.open, 12);
  const counts = Object.fromEntries(result.problems.map((problem) => [problem.problem, problem.commit.deals]));
  assert.deepEqual(counts, {
    "Close date in the past": 1,
    "Close date after the period ends": 1,
    "No close date": 1,
    "Commit in an early stage": 1,
    "No activity in over 30 days": 1,
    "No activity date": 1,
    "No next step": 1,
    "No amount": 2,
  });
  assert.deepEqual(result.notChecked, []);
  result.problems.forEach((problem) => assert.equal(problem.bestCase.deals, 0));
});

test("best case deals get every check but the early stage one, and other categories get none", (t) => {
  const bad = "Discovery,CATEGORY,,2026-11-01,2026-09-01,,Ada\n";
  const file = fileWith(t, HEADER + ["Commit", "Best Case", "Pipeline", "Omitted", "Stretch", ""].map((category, index) => `Deal ${index},` + bad.replace("CATEGORY", category)).join(""));
  const result = json(file, ...TODAY, ...PERIOD, ...STAGES);
  assert.deepEqual(problemsByName(result), {
    "Deal 0": ["Close date 2026-11-01 is in the past", "Commit in an early stage (Discovery)", "No activity in 105 days", "No next step", "No amount"],
    "Deal 1": ["Close date 2026-11-01 is in the past", "No activity in 105 days", "No next step", "No amount"],
  });
  assert.deepEqual(categoryCounts(result), { Commit: 1, "Best case": 1, Pipeline: 1, Omitted: 1, "Other value": 1, "No category": 1 });
  // Categories that are only totalled carry no flagged count at all.
  result.categories.filter((entry) => !entry.checked).forEach((entry) => assert.deepEqual([entry.flagged, entry.flaggedAmount], [null, null], entry.category));
  assert.deepEqual(result.otherValues, [{ value: "Stretch", deals: 1 }]);
  const text = forecast(file, ...TODAY, ...PERIOD, ...STAGES).out;
  assert.match(text, /Commit in an early stage +1 +0\n/);
  assert.match(text, /No category +1 +0 +not checked/);
  assert.match(text, /Other value +1 +0 +not checked/);
});

test("category values are read in their common spellings, in any case and punctuation", (t) => {
  const values = ["Commit", "COMMITTED", " commitment ", "Best Case", "best-case", "BEST_CASE", "Bestcase", "Best", "Upside", "Pipeline", "pipe", "Omitted", "Omit", "Excluded", "Not Included", "Closed", "Most Likely", ""];
  const file = fileWith(t, HEADER + values.map((value, index) => `Deal ${index},Proposal,${value},100,2026-12-20,2026-12-10,Step,Ada`).join("\n") + "\n");
  const result = json(file, ...TODAY);
  assert.deepEqual(categoryCounts(result), { Commit: 3, "Best case": 6, Pipeline: 2, Omitted: 4, "Other value": 2, "No category": 1 });
  assert.deepEqual(result.otherValues, [
    { value: "Closed", deals: 1 },
    { value: "Most Likely", deals: 1 },
  ]);
  assert.equal(plain("  Best-Case!! "), "best case");
  assert.equal(plain("BEST_CASE"), "best case");
  assert.match(forecast(file, ...TODAY).out, /Categories read as: commit = commit, committed, commitment; best case = best case, bestcase, best, upside; pipeline = pipeline, pipe; omitted = omitted, omit, excluded, not included/);
});

test("--commit, --best-case, --pipeline and --omitted replace the spellings for one category", (t) => {
  const values = ["Commit", "Likely", "Most Likely", "Upside", "Probable", "Funnel", "Parked", "Pipeline"];
  const file = fileWith(t, HEADER + values.map((value, index) => `Deal ${index},Proposal,${value},100,2026-12-20,2026-12-10,Step,Ada`).join("\n") + "\n");
  const custom = json(file, ...TODAY, "--commit", "Likely, most-likely", "--best-case", "Probable", "--pipeline", "Funnel", "--omitted", "Parked");
  // "Commit", "Upside" and "Pipeline" are no longer known, because each list was replaced.
  assert.deepEqual(categoryCounts(custom), { Commit: 2, "Best case": 1, Pipeline: 1, Omitted: 1, "Other value": 3 });
  assert.deepEqual(custom.categoryValues[0], { category: "Commit", values: ["likely", "most likely"] });
  assert.deepEqual(categoryCounts(json(file, ...TODAY, "--commit", "Commit,Likely")), { Commit: 2, "Best case": 1, Pipeline: 1, "Other value": 4 });
  const clash = forecast(file, ...TODAY, "--commit", "Commit,Upside");
  assert.equal(clash.code, 2);
  assert.match(clash.err, /The category value "upside" is listed for both commit and best case\. Give each value to one of them with --commit and --best-case\./);
  assert.match(forecast(file, "--commit", "x", "--pipeline", "X").err, /listed for both commit and pipeline/);
  assert.match(forecast(file, "--best-case", " , ").err, /--best-case needs at least one value/);
  assert.match(forecast(file, "--commit", "!!!").err, /--commit has a value with no letters or digits in it/);
  const map = categoryMap({});
  assert.equal(map.get("upside"), "bestCase");
  assert.equal(map.get("not included"), "omitted");
  assert.equal(map.size, 13);
});

test("--stages gives the order, and the first half is early unless --commit-from says otherwise", (t) => {
  const stages = ["Qualification", "Discovery", "Proposal", "Negotiation", "Verbal"];
  const file = fileWith(t, HEADER + stages.map((stage) => `In ${stage},${stage.toUpperCase()},Commit,100,2026-12-20,2026-12-10,Step,Ada`).join("\n") + "\nElsewhere,Legal Review,Commit,100,2026-12-20,2026-12-10,Step,Ada\n");
  const flagged = (...extra) => json(file, ...TODAY, ...extra).rows.map((row) => row.name);
  assert.deepEqual(flagged(...STAGES), ["In Qualification", "In Discovery"]);
  // Five stages: the first two are the first half.
  assert.deepEqual(flagged("--stages", stages.join(",")), ["In Qualification", "In Discovery"]);
  assert.deepEqual(flagged("--stages", stages.join(","), "--commit-from", "negotiation"), ["In Qualification", "In Discovery", "In Proposal"]);
  assert.deepEqual(flagged("--stages", stages.join(","), "--commit-from", "Discovery"), ["In Qualification"]);
  const result = json(file, ...TODAY, ...STAGES);
  assert.deepEqual(result.earlyStages, { from: "the --stages list", order: [{ stage: "Qualification" }, { stage: "Discovery" }, { stage: "Proposal" }, { stage: "Negotiation" }], early: ["Qualification", "Discovery"] });
  const text = forecast(file, ...TODAY, ...STAGES).out;
  assert.match(text, /Stage order: Qualification, Discovery, Proposal, Negotiation \(from --stages\)/);
  assert.match(text, /Early for a commit deal: Qualification, Discovery\. That is the first half of the list\. Change it with --commit-from\./);
  // "Verbal" and "Legal Review" are not in the four-stage list, so they are not judged.
  assert.match(text, /Not checked for an early stage: 2 commit deals in a stage that is not in the --stages list\./);
  assert.match(forecast(file, ...TODAY, ...STAGES, "--commit-from", "Proposal").out, /Early for a commit deal: Qualification, Discovery\. Set with --commit-from\./);
});

test("--stages and --commit-from refuse settings that cannot work", (t) => {
  const file = fileWith(t, HEADER + "A,Proposal,Commit,100,2026-12-20,2026-12-10,Step,Ada\n");
  const refuse = (pattern, ...extra) => {
    const result = forecast(file, ...TODAY, ...extra);
    assert.equal(result.code, 2, extra.join(" "));
    assert.match(result.err, pattern);
    assert.equal(result.out, "");
  };
  refuse(/--commit-from needs --stages, your stages in order\./, "--commit-from", "Proposal");
  refuse(/--commit-from must be one of the stages in --stages: A, B\./, "--stages", "A,B", "--commit-from", "C");
  refuse(/--commit-from is the first stage, so no stage would count as early/, "--stages", "A,B", "--commit-from", "a");
  refuse(/--stages names a stage twice\./, "--stages", "A,B,a");
  refuse(/--stages needs at least two stages, earliest first\./, "--stages", "A");
  refuse(/--stages needs at least one value/, "--stages", " , ");
  refuse(/Use --stages or --commit-probability, not both\./, "--stages", "A,B", "--commit-probability", "40");
  refuse(/--stages needs a stage column\. Name it with --stage\./, "--stages", "A,B", "--stage", "none");
  refuse(/--commit-probability needs a stage column and a probability column/, "--commit-probability", "40");
});

test("without --stages, the order is worked out only when the file has a probability column", (t) => {
  const rows = "A,Discovery,Commit,100,2026-12-20,2026-12-10,Step,Ada\nB,Negotiation,Commit,100,2026-12-20,2026-12-10,Step,Ada\n";
  const noProbability = fileWith(t, HEADER + rows);
  const plainRun = json(noProbability, ...TODAY);
  assert.equal(plainRun.flagged, 0);
  assert.equal(plainRun.earlyStages, null);
  assert.deepEqual(plainRun.notChecked, ["Close date after the period ends", "Commit in an early stage"]);
  const text = forecast(noProbability, ...TODAY).out;
  assert.match(text, /Not checked: Commit in an early stage\. Pass --stages with your stages in order\. Without it the order is only worked out when the file has a probability column\./);
  assert.match(text, /Not checked: Close date after the period ends\. Pass --period-end with the last day of the period\./);
  assert.doesNotMatch(text, /Stage order/);
  // A stage name alone is never read as early or late.
  assert.equal(earlyStages({}, true, false, [{ stage: "Qualification", probability: null }]), null);
  assert.equal(earlyStages({}, false, true, [{ stage: "", probability: 10 }]), null);
});

test("with a probability column, stages are ordered by their median probability", (t) => {
  const header = "Deal Name,Stage,Probability,Forecast Category,Amount,Close Date,Last Activity,Next Step,Owner\n";
  const row = (name, stage, probability, category) => `${name},${stage},${probability},${category},100,2026-12-20,2026-12-10,Step,Ada\n`;
  const file = fileWith(
    t,
    header +
      row("A", "Verbal", "90%", "Commit") +
      row("B", "Intro", "10", "Commit") +
      row("C", "Intro", "20", "Pipeline") +
      row("D", "intro", "60", "Pipeline") + // median of 10, 20, 60 is 20
      row("E", "Demo", "40", "Commit") +
      row("F", "Demo", "60", "Best Case") + // median 50: not under 50
      row("G", "Quote", "", "Commit") + // a stage never given a probability
      row("H", "Trial", "high", "Commit") + // unreadable
      row("I", "Trial", "45", "Best Case") +
      row("J", "Closed Won", "0", "Commit"),
  );
  const result = json(file, ...TODAY);
  assert.deepEqual(result.earlyStages, {
    from: "the probability column",
    order: [
      { stage: "Intro", probability: 20 },
      { stage: "Trial", probability: 45 },
      { stage: "Demo", probability: 50 },
      { stage: "Verbal", probability: 90 },
    ],
    early: ["Intro", "Trial"],
  });
  assert.deepEqual(problemsByName(result), { B: ["Commit in an early stage (Intro)"], H: ["Commit in an early stage (Trial)"] });
  assert.equal(result.couldNotRead.probability, 1);
  const text = forecast(file, ...TODAY).out;
  assert.match(text, /Stage order: Intro \(20\), Trial \(45\), Demo \(50\), Verbal \(90\)\./);
  assert.match(text, /That limit is a setting, not a standard\. Change it with --commit-probability, or give your own order with --stages\./);
  assert.match(text, /Not checked for an early stage: 1 commit deal in a stage that is never given a probability\./);
  assert.match(text, /Could not read: 1 probability on open deals/);
  // A higher limit makes more stages early, and a lower one fewer.
  assert.deepEqual(json(file, ...TODAY, "--commit-probability", "51").earlyStages.early, ["Intro", "Trial", "Demo"]);
  assert.deepEqual(json(file, ...TODAY, "--commit-probability", "20").earlyStages.early, []);
  assert.match(forecast(file, ...TODAY, "--commit-probability", "20").out, /Early for a commit deal: none\./);
  ["0", "101", "half", "49.5"].forEach((value) => assert.equal(forecast(file, ...TODAY, "--commit-probability", value).code, 2, value));
  // The user's own order wins over the probabilities.
  assert.deepEqual(json(file, ...TODAY, "--stages", "Verbal,Intro").rows.map((entry) => entry.name), ["A"]);
  assert.equal(json(file, ...TODAY, "--probability", "none").earlyStages, null);
});

test("a probability column written as a share of 1 is read as a percentage", (t) => {
  const header = "Deal Name,Stage,Probability,Forecast Category\n";
  const file = fileWith(t, header + "A,Intro,0.1,Commit\nB,Quote,0.75,Commit\nC,Quote,1,Commit\n");
  const result = json(file, ...TODAY);
  assert.deepEqual(result.earlyStages.order, [
    { stage: "Intro", probability: 10 },
    { stage: "Quote", probability: 87.5 },
  ]);
  assert.deepEqual(result.rows.map((row) => row.name), ["A"]);
  assert.match(forecast(file, ...TODAY).out, /Worked out from the median of the probability column for each stage, read as a share of 1\./);
  // Whole numbers that happen to be 0 and 1 are left as percentages.
  const whole = fileWith(t, header + "A,Intro,0,Commit\nB,Quote,1,Commit\n");
  assert.deepEqual(json(whole, ...TODAY).earlyStages.order, [
    { stage: "Intro", probability: 0 },
    { stage: "Quote", probability: 1 },
  ]);
  // A value outside 0 to 100 is not a probability.
  const odd = fileWith(t, header + "A,Intro,150,Commit\nB,Quote,-5,Commit\nC,Quote,60,Commit\n");
  assert.equal(json(odd, ...TODAY).couldNotRead.probability, 2);
});

test("--today changes the answer and must be a real date", (t) => {
  const file = fileWith(t, HEADER + "Deal,Negotiation,Commit,100,2026-12-20,2026-12-01,Step,Ada\n");
  assert.equal(json(file, "--today", "2026-12-15").flagged, 0);
  assert.deepEqual(json(file, "--today", "2027-03-01").rows[0].problems, ["Close date 2026-12-20 is in the past", "No activity in 90 days"]);
  ["12/15/2026", "2026-02-30", "today", "2026-12-15 10:00", ""].forEach((value) => {
    const result = forecast(file, "--today", value);
    assert.equal(result.code, 2, value);
    assert.match(result.err, /--today must be a date written as YYYY-MM-DD/);
  });
  const fromMachine = forecast(file);
  assert.equal(fromMachine.code, 0);
  assert.match(fromMachine.out, /Today: \d{4}-\d{2}-\d{2} \(this machine's date\. Pass --today to fix it\.\)/);
  assert.match(forecast(file, ...TODAY).out, /^Today: 2026-12-15$/m);
});

test("--period-end sets the last day of the period and is never guessed from the calendar", (t) => {
  const file = fileWith(t, HEADER + "Deal,Negotiation,Commit,100,2027-01-15,2026-12-10,Step,Ada\n");
  const without = forecast(file, ...TODAY);
  assert.match(without.out, /Period ends: not given\. Pass --period-end to check for close dates after it\./);
  assert.equal(json(file, ...TODAY).flagged, 0);
  assert.equal(json(file, ...TODAY).periodEnd, null);
  assert.deepEqual(json(file, ...TODAY, ...PERIOD).rows[0].problems, ["Close date 2027-01-15 is after the period ends on 2026-12-31"]);
  assert.equal(json(file, ...TODAY, "--period-end", "2027-01-15").flagged, 0);
  // The period may end today.
  assert.equal(forecast(file, ...TODAY, "--period-end", "2026-12-15").code, 0);
  assert.match(forecast(file, ...TODAY, "--period-end", "2026-12-14").err, /--period-end is before --today/);
  ["Q4", "12/31/2026", "2026-13-01", ""].forEach((value) => assert.match(forecast(file, ...TODAY, "--period-end", value).err, /--period-end must be a date written as YYYY-MM-DD/, value));
  assert.match(forecast(file, ...TODAY, ...PERIOD, "--close-date", "none").err, /--period-end needs a close date column/);
});

test("--stale-days moves the activity limit", (t) => {
  const file = fileWith(t, HEADER + "Deal,Negotiation,Best Case,100,2026-12-20,2026-12-01,Step,Ada\n");
  assert.equal(json(file, ...TODAY).flagged, 0);
  const tight = json(file, ...TODAY, "--stale-days", "13");
  assert.deepEqual(tight.rows[0].problems, ["No activity in 14 days"]);
  assert.equal(tight.problems.find((problem) => problem.problem === "No activity in over 13 days").bestCase.deals, 1);
  assert.equal(json(file, ...TODAY, "--stale-days=14").flagged, 0);
  assert.equal(forecast(file, "--stale-days", "0").code, 2);
  assert.equal(forecast(file, "--stale-days", "two").code, 2);
});

test("amounts are summed by category, by problem and by owner", (t) => {
  const file = fileWith(
    t,
    HEADER +
      'A,Negotiation,Commit,"$1,000.50",,2026-12-10,,Ada\n' + // no close, no step
      "B,Negotiation,Commit,2000,2026-12-20,2026-12-10,,Ada\n" + // no step
      "C,Negotiation,Commit,4000,2026-12-20,2026-12-10,Step,Bo\n" + // fine
      "D,Negotiation,Best Case,lots,2026-12-20,2026-12-10,Step,Bo\n" + // unreadable amount
      "E,Negotiation,Best Case,8000,2026-12-01,2026-12-10,Step,\n" + // past close, no owner
      "F,Negotiation,Pipeline,16000,2026-12-01,,,Cy\n", // not checked
  );
  const result = json(file, ...TODAY);
  assert.deepEqual(result.categories, [
    { category: "Commit", checked: true, deals: 3, amount: 7000.5, flagged: 2, flaggedAmount: 3000.5 },
    { category: "Best case", checked: true, deals: 2, amount: 8000, flagged: 2, flaggedAmount: 8000 },
    { category: "Pipeline", checked: false, deals: 1, amount: 16000, flagged: null, flaggedAmount: null },
  ]);
  const byProblem = Object.fromEntries(result.problems.map((problem) => [problem.problem, [problem.commit.deals, problem.commit.amount, problem.bestCase.deals, problem.bestCase.amount]]));
  assert.deepEqual(byProblem["No close date"], [1, 1000.5, 0, 0]);
  assert.deepEqual(byProblem["No next step"], [2, 3000.5, 0, 0]);
  assert.deepEqual(byProblem["Close date in the past"], [0, 0, 1, 8000]);
  assert.deepEqual(byProblem["No amount"], [0, 0, 1, 0]);
  assert.deepEqual(result.couldNotRead, { closeDate: 0, lastActivity: 0, amount: 1, probability: 0 });
  // Owners with a pipeline deal only are not in the table. It is sorted by flagged amount.
  assert.deepEqual(result.byOwner, [
    { owner: "(no owner)", commit: { deals: 0, amount: 0, flagged: 0, flaggedAmount: 0 }, bestCase: { deals: 1, amount: 8000, flagged: 1, flaggedAmount: 8000 } },
    { owner: "Ada", commit: { deals: 2, amount: 3000.5, flagged: 2, flaggedAmount: 3000.5 }, bestCase: { deals: 0, amount: 0, flagged: 0, flaggedAmount: 0 } },
    { owner: "Bo", commit: { deals: 1, amount: 4000, flagged: 0, flaggedAmount: 0 }, bestCase: { deals: 1, amount: 0, flagged: 1, flaggedAmount: 0 } },
  ]);
  // Commit rows come first, then most problems, then the largest amount.
  assert.deepEqual(result.rows.map((row) => row.name), ["A", "B", "E", "D"]);
  const text = forecast(file, ...TODAY).out;
  assert.match(text, /Commit amount on those deals: 3,000\.5 of 7,000\.5 \(42\.9%\)/);
  assert.match(text, /Ada +3,000\.5 \(2\) +3,000\.5 \(2\) +0 \(0\) +0 \(0\)/);
  assert.match(text, /Each cell is the amount, then the number of deals in brackets\./);
  assert.match(text, /An unreadable amount counts as no amount\./);
});

test("a file with no amount column reports counts only", (t) => {
  const file = fileWith(t, "Deal Name,Stage,Forecast Category,Close Date,Owner\nA,Negotiation,Commit,2026-12-01,Ada\nB,Negotiation,Best Case,2026-12-20,Ada\n");
  const result = json(file, ...TODAY);
  assert.equal(result.categories[0].amount, null);
  assert.equal(result.rows[0].amount, null);
  assert.deepEqual(result.notChecked.sort(), ["Close date after the period ends", "Commit in an early stage", "No activity date", "No activity in over 30 days", "No amount", "No next step"].sort());
  const text = forecast(file, ...TODAY).out;
  assert.doesNotMatch(text, /Amount|amount on those/);
  assert.match(text, /Commit deals with a problem: 1 of 1 \(100\.0%\)/);
  assert.match(text, /Ada +1 +1 +1 +0\nEach cell is a number of deals\./);
  assert.match(text, /Not checked: No amount\. No amount column was found\./);
});

test("dates that cannot be read are counted and never guessed", (t) => {
  const file = fileWith(
    t,
    HEADER + "A,Negotiation,Commit,100,soon,next week,Step,Ada\n" + "B,Negotiation,Commit,100,12/28/2026,12/09/2026,Step,Ada\n" + "C,Closed Won,Commit,100,nope,nope,,\n" + "D,Negotiation,Pipeline,100,nope,nope,,\n",
  );
  const result = json(file, ...TODAY, ...PERIOD);
  assert.equal(result.flagged, 0);
  // Only cells that a check needed are counted: not the closed deal and not the pipeline deal.
  assert.deepEqual(result.couldNotRead, { closeDate: 1, lastActivity: 1, amount: 0, probability: 0 });
  assert.match(forecast(file, ...TODAY).out, /Could not read: 1 close date, 1 last activity date on open deals\. Those cells were not checked\./);
});

test("--day-first changes how 3/4/2026 is read", (t) => {
  const file = fileWith(t, HEADER + "A,Negotiation,Commit,100,5/1/2026,4/3/2026,Step,Ada\n");
  // Month first: close 1 May, activity 3 April. Day first: close 5 January, activity 4 March.
  assert.equal(json(file, "--today", "2026-04-20").flagged, 0);
  assert.deepEqual(json(file, "--today", "2026-04-20", "--day-first").rows[0].problems, ["Close date 2026-01-05 is in the past", "No activity in 47 days"]);
});

test("the category column is needed, and columns can be guessed, named or turned off", (t) => {
  const file = fileWith(t, "Opp,Phase,Forecast Notes,Bucket,Deal Value,Closing,Rep\nA,Proposal,n/a,Commit,500,2026-01-01,Ada\n");
  const refused = forecast(file, ...TODAY);
  assert.equal(refused.code, 2);
  // "Forecast Notes" only contains a known word, so it is not taken.
  assert.match(refused.err, /Could not tell which column holds the forecast category\. The columns are: Opp, Phase, Forecast Notes, Bucket, Deal Value, Closing, Rep\. Name it with --category\./);
  assert.equal(refused.out, "");
  const named = json(file, ...TODAY, "--category", "bucket", "--close-date", "6", "--name", "1");
  assert.deepEqual(named.columns, { category: "Bucket", name: "Opp", stage: null, amount: "Deal Value", closeDate: "Closing", lastActivity: null, nextStep: null, owner: "Rep", probability: null });
  assert.deepEqual(named.rows, [{ row: 2, name: "A", stage: "", owner: "Ada", category: "Commit", amount: 500, problems: ["Close date 2026-01-01 is in the past"] }]);
  const text = forecast(file, ...TODAY, "--category", "4").out;
  assert.match(text, /Columns used: Bucket \(forecast category\), Deal Value \(amount\), Rep \(owner\)/);
  assert.match(text, /no stage column was found, so every deal is treated as open/);
  assert.match(text, /Not checked: Commit in an early stage\. No stage column was found\./);
  assert.match(forecast(file, "--category", "Nobody").err, /--category: there is no column called Nobody\./);
  assert.equal(forecast(file, ...TODAY, "--category", "none").code, 2);
});

test("closed stages follow the default rule or the list given", (t) => {
  assert.equal(isClosed("Closed Won", null), true);
  assert.equal(isClosed(" closed - lost ", null), true);
  assert.equal(isClosed("Closedown review", null), false);
  assert.equal(isClosed("Disqualified", ["disqualified"]), true);
  assert.equal(isClosed("Closed Won", ["disqualified"]), false);
  const file = fileWith(t, HEADER + "A,Disqualified,Commit,,,,,\nB,Closed Won,Commit,,,,,\n");
  assert.equal(json(file, ...TODAY).open, 1);
  const custom = json(file, ...TODAY, "--closed", "Disqualified, Parked");
  assert.equal(custom.open, 1);
  assert.equal(custom.rows[0].name, "B");
  assert.equal(forecast(file, "--closed", " , ").code, 2);
  assert.match(forecast(file, "--closed", "x", "--stage", "none").err, /--closed needs a stage column/);
  assert.match(forecast(file, ...TODAY, "--closed", "Disqualified").out, /Closed stages: disqualified/);
});

test("owners and categories named after built-in object properties are counted like any other", (t) => {
  const file = fileWith(
    t,
    HEADER + "A,__proto__,Commit,10,2020-01-01,2020-01-01,,__proto__\nB,constructor,toString,10,2020-01-01,2020-01-01,,constructor\nC,valueOf,Best Case,10,2020-01-01,2020-01-01,,hasOwnProperty\nD,toString,__proto__,10,,,,toString\n",
  );
  const result = json(file, ...TODAY, "--stages", "__proto__,constructor,toString,valueOf", "--commit", "commit,toString");
  assert.deepEqual(result.byOwner.map((entry) => entry.owner).sort(), ["__proto__", "constructor", "hasOwnProperty"]);
  assert.deepEqual(result.otherValues, [{ value: "__proto__", deals: 1 }]);
  assert.deepEqual(categoryCounts(result), { Commit: 2, "Best case": 1, "Other value": 1 });
  assert.deepEqual(result.rows.map((row) => row.problems[1]), ["Commit in an early stage (__proto__)", "Commit in an early stage (constructor)", "No activity in 2,540 days"]);
  assert.deepEqual(Object.keys(Object.prototype), []);
});

test("--out saves the flagged rows with the category and the problems, and leaves the input alone", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "in.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input);
  const out = path.join(dir, "flagged.csv");
  const result = forecast(input, ...TODAY, ...PERIOD, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 8 flagged rows to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.equal(saved.headers[0], "Row");
  assert.deepEqual(saved.headers.slice(-2), ["Category read as", "Problems"]);
  assert.equal(saved.headers.length, 14);
  assert.equal(saved.rows.length, 8);
  // The saved rows are in file order, and the category is the one it was read as.
  assert.deepEqual(saved.rows.map((row) => Number(row[0])), saved.rows.map((row) => Number(row[0])).sort((a, b) => a - b));
  const fernhollow = saved.rows.find((row) => row[1] === "O-4010");
  assert.equal(fernhollow[6], "Upside");
  assert.deepEqual(fernhollow.slice(-2), ["Best case", "No amount"]);
  const tidewater = saved.rows.find((row) => row[1] === "O-4002");
  assert.equal(tidewater[0], "3");
  assert.equal(tidewater[13], "Close date 2026-11-30 is in the past; No activity in 74 days; No next step");
  assert.ok(fs.readFileSync(input).equals(before));
  assert.match(forecast(input, ...TODAY, "--out", out).err, /already exists\. Use --force/);
  assert.match(forecast(input, ...TODAY, "--out", input, "--force").err, /is a file being read/);
  assert.equal(forecast(input, ...TODAY, "--out", out, "--force").code, 0);
  assert.equal(JSON.parse(forecast(input, ...TODAY, "--out", out, "--force", "--json").out).saved, out);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["flagged.csv", "in.csv"]);
});

test("--limit sets how many rows are printed, and more than 20 owners are cut short", (t) => {
  const two = forecast(sample, ...TODAY, ...PERIOD, "--limit", "2").out;
  assert.equal((two.match(/^ {2}row /gm) || []).length, 2);
  assert.match(two, /\.\.\.and 6 more flagged rows\./);
  assert.doesNotMatch(forecast(sample, ...TODAY, "--limit", "0").out, /Worst rows/);
  assert.equal(forecast(sample, "--limit", "-1").code, 2);
  const rows = Array.from({ length: 25 }, (_, index) => `Deal ${index},Negotiation,Commit,100,2026-12-20,2026-12-10,Step,Owner ${String(index).padStart(2, "0")}`);
  assert.match(forecast(fileWith(t, HEADER + rows.join("\n") + "\n"), ...TODAY).out, /\.\.\.and 5 more owners\./);
});

test("help, unknown options and missing files", () => {
  const help = forecast("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /--today YYYY-MM-DD/);
  assert.match(help.out, /--period-end YYYY-MM-DD/);
  assert.match(help.out, /Exit codes: 0 done, 2 could not run\./);
  assert.equal(forecast().code, 2);
  assert.match(forecast(sample, "--nope").err, /Unknown option --nope/);
  assert.match(forecast("missing.csv").err, /Cannot find missing\.csv/);
  assert.match(forecast(sample, sample).err, /Give one input file/);
  assert.match(forecast(sample, "--out", "--force").err, /--out needs a value, but --force is an option/);
  assert.match(forecast(sample, "--today", "2026-12-15", "--today", "2026-12-16").err, /--today was given twice/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--today", "2026-12-15", "--period-end", "2026-12-31", "--limit", "1"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.match(good.stdout, /Commit deals with a problem: 5 of 9/);
  assert.equal(good.stderr, "");
  const bad = spawnSync(process.execPath, [script, "no-such-file.csv"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /Cannot find/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^forecast\.js:/);
});
