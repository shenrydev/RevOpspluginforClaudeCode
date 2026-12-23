// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, outcomeOf } = require("../../skills/win-loss-summary/scripts/win-loss.js");
const csv = require("../../skills/win-loss-summary/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "win-loss-summary", "scripts", "win-loss.js");
const sample = path.join(__dirname, "..", "..", "skills", "win-loss-summary", "sample", "opportunities.csv");

function winLoss(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-winloss-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "deals.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(winLoss(...argv, "--json").out);
const HEADER = "Deal Name,Stage,Amount,Created Date,Close Date,Loss Reason,Source\n";
const TODAY = ["--today", "2026-12-15"];

test("the sample file gives the numbers shown in the README", () => {
  const result = winLoss(sample, ...TODAY, "--by", "Source");
  assert.equal(result.code, 0);
  assert.match(result.out, /Deals: 42 \(18 won, 20 lost, 2 not closed, 2 left out\)/);
  assert.match(result.out, /Period: every close date up to 2026-12-15/);
  assert.match(result.out, /Left out: 2 won or lost deals \(1 with a close date that could not be read, 1 closed after the period\)\. Every number below is for the other 38\./);
  assert.match(result.out, /Win rate by deals: 47\.4% \(18 won of 38 closed\)/);
  assert.match(result.out, /Win rate by amount: 46\.2% \(408,500 won of 883,500 closed\)/);
  assert.match(result.out, /Won\s+18\s+49\.2\s+46\.5\s+21\s+78/);
  assert.match(result.out, /Lost\s+19\s+74\.1\s+68\s+31\s+122/);
  assert.match(result.out, /Left out of the days: 1 with no created date\./);
  assert.match(result.out, /No decision\s+6\s+30\.0%\s+149,000/);
  assert.match(result.out, /Referral\s+8\s+6\s+2\s+75\.0%\s+166,500\s+78\.2%\s+small sample/);
  assert.match(result.out, /Small sample: 3 values have under 10 closed deals\. Do not rank on those rates\./);
});

test("win rates count won and lost deals only, by deals and by amount", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Closed Won,900,2026-01-01,2026-01-11,,Inbound\n" +
      "B,Closed Lost,100,2026-01-01,2026-01-31,Price,Inbound\n" +
      "C,closed lost,100,2026-01-01,2026-02-10,Price,Outbound\n" +
      "D,Lost,,2026-01-01,2026-02-20,,Outbound\n" +
      "E,Proposal,5000,2026-01-01,2026-03-01,,Inbound\n" +
      "F,,5000,2026-01-01,2026-03-01,,Inbound\n",
  );
  const result = json(file, ...TODAY);
  assert.equal(result.deals, 6);
  assert.equal(result.notClosed, 2);
  assert.deepEqual(result.overall, { closed: 4, won: 1, lost: 3, winRate: 25, wonAmount: 900, lostAmount: 200, closedAmount: 1100, winRateByAmount: 81.8 });
  assert.equal(result.smallSample, true);
  assert.deepEqual(result.cycle.won, { deals: 1, averageDays: 10, medianDays: 10, shortestDays: 10, longestDays: 10 });
  assert.deepEqual(result.cycle.lost, { deals: 3, averageDays: 40, medianDays: 40, shortestDays: 30, longestDays: 50 });
  assert.deepEqual(result.lossReasons, [
    { reason: "Price", deals: 2, shareOfLost: 66.7, amount: 200 },
    { reason: "(no reason given)", deals: 1, shareOfLost: 33.3, amount: 0 },
  ]);
  assert.equal(result.by, null);
  const text = winLoss(file, ...TODAY).out;
  assert.match(text, /Small sample: 4 closed deals, under the 10 set by --min-sample\. One deal moves the rate a lot\./);
  assert.match(text, /Not shown: win rate by group\. Name a column with --by, such as --by Source\./);
  assert.doesNotMatch(winLoss(file, ...TODAY, "--min-sample", "4").out, /Small sample/);
});

test("won and lost are read from the word in the value, or from the names given", (t) => {
  assert.equal(outcomeOf("Closed Won", null, null), "won");
  assert.equal(outcomeOf(" closed - WON ", null, null), "won");
  assert.equal(outcomeOf("Closed/Lost", null, null), "lost");
  assert.equal(outcomeOf("Wonderful", null, null), null);
  assert.equal(outcomeOf("Negotiation", null, null), null);
  assert.equal(outcomeOf("", null, null), null);
  assert.equal(outcomeOf("Signed", ["signed"], null), "won");
  assert.equal(outcomeOf("Closed Won", ["signed"], null), null, "a list replaces the default");
  const file = fileWith(t, HEADER + "A,Signed,10,,2026-01-11,,x\nB,Dead,10,,2026-01-11,,x\nC,Closed Won,10,,2026-01-11,,x\nD,Closed Lost,10,,2026-01-11,,x\n");
  const result = json(file, ...TODAY, "--won", "Signed", "--lost", "dead, Closed Lost");
  assert.deepEqual([result.overall.won, result.overall.lost, result.notClosed], [1, 2, 1]);
  assert.deepEqual(result.wonValues, ["signed"]);
  assert.match(winLoss(file, ...TODAY, "--won", "Signed").out, /Won means: signed\nLost means: any value with the word "lost" in it/);
  assert.match(winLoss(file, ...TODAY, "--won", "x", "--lost", "X").err, /--won and --lost name the same value/);
  assert.match(winLoss(file, ...TODAY, "--won", ",").err, /--won needs at least one value/);
});

test("the period is every close date up to today, or the range given", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Old,Closed Won,10,2026-01-01,2026-03-31,,x\n" +
      "First,Closed Won,10,2026-01-01,2026-04-01,,x\n" +
      "Last,Closed Lost,10,2026-01-01,2026-06-30,,x\n" +
      "Late,Closed Lost,10,2026-01-01,2026-07-01,,x\n" +
      "Blank,Closed Lost,10,2026-01-01,,,x\n" +
      "Odd,Closed Won,10,2026-01-01,June,,x\n",
  );
  const all = json(file, "--today", "2026-06-30");
  assert.deepEqual(all.period, { from: null, to: "2026-06-30", days: null });
  assert.deepEqual(all.leftOut, { total: 3, noCloseDate: 1, closeDateNotRead: 1, beforePeriod: 0, afterPeriod: 1 });
  assert.equal(all.overall.closed, 3);
  const quarter = json(file, ...TODAY, "--from", "2026-04-01", "--to", "2026-06-30");
  assert.deepEqual(quarter.period, { from: "2026-04-01", to: "2026-06-30", days: null });
  assert.deepEqual(quarter.leftOut, { total: 4, noCloseDate: 1, closeDateNotRead: 1, beforePeriod: 1, afterPeriod: 1 });
  assert.deepEqual([quarter.overall.won, quarter.overall.lost], [1, 1]);
  // 91 days up to and including 30 June start on 1 April.
  const days = json(file, "--today", "2026-06-30", "--days", "91");
  assert.deepEqual(days.period, { from: "2026-04-01", to: "2026-06-30", days: 91 });
  assert.equal(days.overall.closed, 2);
  assert.equal(json(file, "--today", "2026-06-30", "--days", "1").overall.closed, 1);
  // --to can reach past today.
  assert.equal(json(file, "--today", "2026-06-30", "--to", "2026-07-01").overall.closed, 4);
  assert.match(winLoss(file, "--today", "2026-06-30", "--days", "91").out, /Period: close dates from 2026-04-01 to 2026-06-30 \(91 days\)/);
  assert.match(winLoss(file, ...TODAY, "--days", "30", "--from", "2026-01-01").err, /--days cannot be used with --from or --to/);
  assert.match(winLoss(file, ...TODAY, "--from", "2026-07-01", "--to", "2026-06-30").err, /The period starts on 2026-07-01, after it ends on 2026-06-30\./);
  assert.match(winLoss(file, ...TODAY, "--from", "1/4/2026").err, /--from must be a date written as YYYY-MM-DD/);
  assert.match(winLoss(file, "--today", "2026-02-30").err, /--today must be a date written as YYYY-MM-DD/);
  assert.match(winLoss(file, ...TODAY, "--days", "0").err, /--days must be 1 or more/);
});

test("the date measured from is printed, and the same --today gives the same answer", (t) => {
  const file = fileWith(t, HEADER + "A,Closed Won,10,2026-01-01,2026-12-10,,x\nB,Closed Lost,10,2026-01-01,2026-12-20,,x\n");
  assert.equal(json(file, "--today", "2026-12-15").overall.closed, 1);
  assert.equal(json(file, "--today", "2026-12-20").overall.closed, 2);
  assert.match(winLoss(file, "--today", "2026-12-15").out, /^Today: 2026-12-15$/m);
  assert.match(winLoss(file).out, /^Today: \d{4}-\d{2}-\d{2} \(this machine's date\. Pass --today to fix it\.\)$/m);
});

test("a file with no close date column is counted whole, and a range is refused", (t) => {
  const file = fileWith(t, "Deal,Outcome,Value\nA,Won,10\nB,Lost,30\nC,Open,5\n");
  const result = json(file, ...TODAY);
  assert.deepEqual(result.period, { from: null, to: null, days: null });
  assert.equal(result.overall.winRate, 50);
  assert.equal(result.overall.winRateByAmount, 25);
  assert.equal(result.cycle, null);
  assert.equal(result.lossReasons, null);
  const text = winLoss(file, ...TODAY).out;
  assert.match(text, /Period: not applied\. No close date column was found\. Name one with --close-date\./);
  assert.match(text, /Not checked: days from created to closed\. No created column was found\./);
  assert.match(text, /Not checked: loss reasons\. No loss reason column was found\./);
  assert.match(winLoss(file, ...TODAY, "--days", "30").err, /--from, --to and --days need a close date column/);
  const bare = fileWith(t, "Deal,Outcome\nA,Won\nB,Lost\n");
  assert.match(winLoss(bare, ...TODAY).out, /Not checked: win rate by amount\. No amount column was found\./);
  assert.equal(json(bare, ...TODAY).overall.wonAmount, null);
  assert.equal(json(bare, ...TODAY).overall.winRate, 50);
});

test("cycle days leave out deals with no created date, an unreadable one, or one after the close", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Closed Won,10,2026-01-01,2026-01-21,,x\n" +
      "B,Closed Won,10,2026-01-01 09:00,2026-01-31 08:00,,x\n" +
      "C,Closed Won,10,,2026-01-31,,x\n" +
      "D,Closed Won,10,soon,2026-01-31,,x\n" +
      "E,Closed Won,10,2026-02-05,2026-01-31,,x\n" +
      "F,Closed Won,10,2026-01-31,2026-01-31,,x\n",
  );
  const result = json(file, ...TODAY);
  assert.deepEqual(result.cycle.won, { deals: 3, averageDays: 16.7, medianDays: 20, shortestDays: 0, longestDays: 30 });
  assert.deepEqual(result.cycle.lost, { deals: 0, averageDays: null, medianDays: null, shortestDays: null, longestDays: null });
  assert.deepEqual(result.cycle.leftOut, { noCreated: 1, createdAfterClose: 1 });
  assert.equal(result.couldNotRead.created, 1);
  const text = winLoss(file, ...TODAY).out;
  assert.match(text, /Left out of the days: 1 with no created date, 1 with a created date that could not be read, 1 created after the close date\./);
  assert.match(text, /Lost\s+0\s+n\/a\s+n\/a\s+n\/a\s+n\/a/);
  assert.match(text, /Loss reasons: no lost deals in the period\./);
});

test("--day-first changes how a slash date is read", (t) => {
  const file = fileWith(t, HEADER + "A,Closed Won,10,1/2/2026,3/2/2026,,x\n");
  assert.equal(json(file, ...TODAY).cycle.won.averageDays, 59); // 2 January to 2 March
  assert.equal(json(file, ...TODAY, "--day-first").cycle.won.averageDays, 2); // 1 February to 3 February
});

test("--by gives a win rate for each value and marks small samples", (t) => {
  const rows = [];
  for (let index = 0; index < 12; index++) rows.push(`In ${index},${index < 9 ? "Closed Won" : "Closed Lost"},100,2026-01-01,2026-02-01,Price,Inbound`);
  for (let index = 0; index < 4; index++) rows.push(`Out ${index},${index < 1 ? "Closed Won" : "Closed Lost"},50,2026-01-01,2026-02-01,Timing,Outbound`);
  rows.push("None,Closed Lost,10,2026-01-01,2026-02-01,Timing,");
  const file = fileWith(t, HEADER + rows.join("\n") + "\n");
  const result = json(file, ...TODAY, "--by", "source");
  assert.equal(result.columns.by, "Source");
  assert.deepEqual(result.by.groups, [
    { value: "Inbound", closed: 12, won: 9, lost: 3, winRate: 75, wonAmount: 900, lostAmount: 300, closedAmount: 1200, winRateByAmount: 75, smallSample: false },
    { value: "Outbound", closed: 4, won: 1, lost: 3, winRate: 25, wonAmount: 50, lostAmount: 150, closedAmount: 200, winRateByAmount: 25, smallSample: true },
    { value: "(empty)", closed: 1, won: 0, lost: 1, winRate: 0, wonAmount: 0, lostAmount: 10, closedAmount: 10, winRateByAmount: 0, smallSample: true },
  ]);
  const text = winLoss(file, ...TODAY, "--by", "7").out;
  assert.match(text, /Win rate by Source/);
  assert.match(text, /Inbound\s+12\s+9\s+3\s+75\.0%\s+900\s+75\.0%$/m);
  assert.match(text, /Outbound\s+4\s+1\s+3\s+25\.0%\s+50\s+25\.0%\s+small sample$/m);
  assert.match(text, /Small sample: 2 values have under 10 closed deals/);
  assert.doesNotMatch(winLoss(file, ...TODAY, "--by", "Source", "--min-sample", "1").out, /small sample/i);
  assert.equal(json(file, ...TODAY, "--by", "Source", "--min-sample", "13").by.groups[0].smallSample, true);
  assert.match(winLoss(file, ...TODAY, "--by", "Nope").err, /--by: there is no column called Nope/);
  assert.match(winLoss(file, ...TODAY, "--by", "Source", "--by", "Stage").err, /--by was given twice/);
});

test("columns are guessed from whole header names and can be named or turned off", (t) => {
  const file = fileWith(t, "Deal,Result,Deal Value,Opened,Shut,Why\nA,Won,10,2026-01-01,2026-01-11,\nB,Lost,10,2026-01-01,2026-01-11,Price\n");
  const guessed = json(file, ...TODAY);
  assert.deepEqual(guessed.columns, { outcome: "Result", amount: "Deal Value", closeDate: null, created: null, lossReason: null, by: null });
  const named = json(file, ...TODAY, "--close-date", "shut", "--created", "4", "--loss-reason", "Why", "--amount", "none");
  assert.deepEqual(named.columns, { outcome: "Result", amount: null, closeDate: "Shut", created: "Opened", lossReason: "Why", by: null });
  assert.equal(named.cycle.won.averageDays, 10);
  assert.equal(named.lossReasons[0].amount, null);
  const none = fileWith(t, "Deal,Phase\nA,Won\n");
  assert.match(winLoss(none, ...TODAY).err, /No outcome or stage column was found\. The columns are: Deal, Phase\. Name one with --outcome\./);
  assert.equal(json(none, ...TODAY, "--outcome", "Phase").overall.won, 1);
  assert.match(winLoss(file, ...TODAY, "--amount", "Nope").err, /--amount: there is no column called Nope/);
});

test("an amount that cannot be read counts as 0 and is reported", (t) => {
  const file = fileWith(t, HEADER + 'A,Closed Won,"$1,500.50",,2026-01-11,,x\nB,Closed Lost,lots,,2026-01-11,,x\n');
  const result = json(file, ...TODAY);
  assert.equal(result.overall.wonAmount, 1500.5);
  assert.equal(result.overall.lostAmount, 0);
  assert.equal(result.couldNotRead.amount, 1);
  assert.match(winLoss(file, ...TODAY).out, /Could not read: 1 amount\. An unreadable amount counts as 0\./);
});

test("--out saves the counted deals with Outcome and Cycle days columns and leaves the input alone", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "in.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input);
  const out = path.join(dir, "counted.csv");
  const result = winLoss(input, ...TODAY, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 38 deals to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.equal(saved.headers[0], "Row");
  assert.deepEqual(saved.headers.slice(-2), ["Outcome", "Cycle days"]);
  assert.equal(saved.headers.length, 12);
  assert.equal(saved.rows.length, 38);
  assert.deepEqual(saved.rows[0].slice(0, 2).concat(saved.rows[0].slice(-2)), ["2", "O-5001", "Won", "21"]);
  const noCreated = saved.rows.find((row) => row[1] === "O-5009");
  assert.deepEqual(noCreated.slice(-2), ["Lost", ""]);
  assert.ok(fs.readFileSync(input).equals(before));
  assert.match(winLoss(input, ...TODAY, "--out", out).err, /already exists\. Use --force/);
  assert.equal(winLoss(input, ...TODAY, "--out", out, "--force").code, 0);
  assert.equal(JSON.parse(winLoss(input, ...TODAY, "--out", out, "--force", "--json").out).saved, out);
});

test("--limit sets how many reasons and group values are printed", (t) => {
  const rows = Array.from({ length: 15 }, (_, index) => `Deal ${index},Closed Lost,10,2026-01-01,2026-02-01,Reason ${String(index).padStart(2, "0")},Source ${String(index).padStart(2, "0")}`);
  const file = fileWith(t, HEADER + rows.join("\n") + "\n");
  const text = winLoss(file, ...TODAY, "--by", "Source").out;
  assert.match(text, /\.\.\.and 5 more reasons\. Use --limit or --json to see them all\./);
  assert.match(text, /\.\.\.and 5 more values\. Use --limit or --json to see them all\./);
  const none = winLoss(file, ...TODAY, "--by", "Source", "--limit", "0").out;
  assert.doesNotMatch(none, /Reason 00/);
  assert.match(none, /Loss reasons: 15 lost deals/);
  assert.equal(json(file, ...TODAY, "--by", "Source", "--limit", "0").lossReasons.length, 15, "JSON carries every reason");
  assert.equal(winLoss(file, ...TODAY, "--limit", "-1").code, 2);
});

test("help, unknown options and missing files", () => {
  const help = winLoss("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /--today YYYY-MM-DD/);
  assert.match(help.out, /Exit codes: 0 done, 2 could not run\./);
  assert.equal(winLoss().code, 2);
  assert.match(winLoss(sample, "--nope").err, /Unknown option --nope/);
  assert.match(winLoss("missing.csv").err, /Cannot find missing\.csv/);
  assert.match(winLoss(sample, sample).err, /Give one input file/);
  assert.match(winLoss(sample, "--out", "--force").err, /--out needs a value, but --force is an option/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--today", "2026-12-15", "--limit", "1"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.match(good.stdout, /Win rate by deals: 47\.4% \(18 won of 38 closed\)/);
  assert.equal(good.stderr, "");
  const asJson = spawnSync(process.execPath, [script, sample, "--today", "2026-12-15", "--json"], { encoding: "utf8" });
  assert.equal(JSON.parse(asJson.stdout).overall.winRate, 47.4);
  const bad = spawnSync(process.execPath, [script, "no-such-file.csv"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /Cannot find/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^win-loss\.js:/);
});

// ---- Fixes from the code review ----

test("a stage that says not won is a loss, and a value with both words is left out", () => {
  ["Closed - Not Won", "not won", "Closed Not-Won", "No Won", "Never won", "Won't proceed", "unwon"].forEach((value) =>
    assert.notEqual(outcomeOf(value, null, null), "won", value),
  );
  ["Closed - Not Won", "not won", "Closed Not-Won", "unwon"].forEach((value) => assert.equal(outcomeOf(value, null, null), "lost", value));
  assert.equal(outcomeOf("Won or lost", null, null), null);
  // The usual values still read as before, with or without a space.
  ["Closed Won", "won", "WON", "ClosedWon", "closed-won"].forEach((value) => assert.equal(outcomeOf(value, null, null), "won", value));
  ["Closed Lost", "lost", "ClosedLost"].forEach((value) => assert.equal(outcomeOf(value, null, null), "lost", value));
  ["Negotiation", "Wonderful", "Lostwithiel", ""].forEach((value) => assert.equal(outcomeOf(value, null, null), null, value));
  // A list given on the command line decides on its own.
  assert.equal(outcomeOf("Closed - Not Won", ["closed - not won"], null), "won");
  assert.equal(outcomeOf("Closed - Not Won", ["signed"], null), "lost");
});

test("an amount below zero counts as 0, is reported, and cannot push a rate past 100%", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "win-loss-negative-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "deals.csv");
  fs.writeFileSync(
    file,
    HEADER +
      "A,Closed Won,1300,2026-10-01,2026-11-01,,Web\n" +
      "B,Closed Lost,-500,2026-10-01,2026-11-02,Price,Web\n" +
      "C,Closed Lost,200,2026-10-01,2026-11-03,Price,Web\n",
  );
  const text = winLoss(file, "--today", "2026-12-15");
  assert.equal(text.code, 0);
  assert.match(text.out, /Win rate by amount: 86\.7% \(1,300 won of 1,500 closed\)/);
  assert.match(text.out, /Left out: 1 amount below zero\. An amount below zero counts as 0\. The deal is still counted\./);
  const data = json(file, "--today", "2026-12-15");
  assert.equal(data.couldNotRead.negativeAmount, 1);
  assert.equal(data.overall.winRateByAmount, 86.7);
  data.lossReasons.forEach((entry) => assert.ok(entry.amount >= 0));
});
