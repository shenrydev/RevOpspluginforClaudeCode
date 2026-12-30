// Ported from the tests of GTM Agent Skills 0.6.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, stats } = require("../../skills/sales-cycle-length/scripts/cycle.js");
const csv = require("../../skills/sales-cycle-length/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "sales-cycle-length", "scripts", "cycle.js");
const sample = path.join(__dirname, "..", "..", "skills", "sales-cycle-length", "sample", "opportunities.csv");

function cycle(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-cycle-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "deals.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(cycle(...argv, "--json").out);
const HEADER = "Deal Name,Stage,Created Date,Close Date,Segment\n";

test("the sample file gives the numbers shown in the README", () => {
  const result = cycle(sample, "--by", "Segment");
  assert.equal(result.code, 0);
  assert.match(result.out, /Deals: 43 \(37 counted, 2 flagged, 1 left out, 3 not closed\)/);
  assert.match(result.out, /Columns used: Stage \(outcome\), Created Date \(created\), Close Date \(close date\), Opportunity Name \(name\), Segment \(group\)/);
  assert.match(result.out, /Left out: 1 won or lost deal \(1 with no created date\)\./);
  assert.match(result.out, /^Won\s+20\s+38\s+78\s+12\s+131$/m);
  assert.match(result.out, /^Lost\s+17\s+63\s+143\s+20\s+176$/m);
  assert.match(result.out, /^Won and lost\s+37\s+48\s+120\s+12\s+176$/m);
  assert.match(result.out, /^SMB\s+Won\s+11\s+25\s+41\s+12\s+58$/m);
  assert.match(result.out, /^\s+Lost\s+6\s+36\s+52\s+20\s+52\s+small sample$/m);
  assert.match(result.out, /^Mid-Market\s+Won\s+6\s+48\s+71\s+35\s+71\s+small sample$/m);
  assert.match(result.out, /^\s+Lost\s+7\s+70\s+110\s+48\s+110\s+small sample$/m);
  assert.match(result.out, /^Enterprise\s+Won\s+3\s+96\s+131\s+78\s+131\s+small sample$/m);
  assert.match(result.out, /^\s+Lost\s+4\s+131\.5\s+176\s+88\s+176\s+small sample$/m);
  assert.match(result.out, /Small sample: 5 lines have under 10 deals\./);
  assert.match(result.out, /Close date before created date: 2 rows\. Left out of the days\. Check those dates in the CRM\./);
  assert.match(result.out, /row 4\s+Lost\s+created 2026-05-02\s+closed 2026-04-11\s+Juniper Hollow Veterinary Group pilot/);
  assert.match(result.out, /row 13\s+Won\s+created 2026-08-27\s+closed 2026-08-18\s+Stonebridge Logistics new logo/);
});

test("the median is the middle deal and the 90th percentile is the nearest rank", () => {
  assert.deepEqual(stats([], 10), { deals: 0, medianDays: null, p90Days: null, shortestDays: null, longestDays: null, smallSample: true });
  assert.deepEqual(stats([7], 1), { deals: 1, medianDays: 7, p90Days: 7, shortestDays: 7, longestDays: 7, smallSample: false });
  assert.deepEqual(stats([30, 10, 20, 40], 10), { deals: 4, medianDays: 25, p90Days: 40, shortestDays: 10, longestDays: 40, smallSample: true });
  // Ten deals: the 90th percentile is the ninth, not the longest.
  const ten = [100, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  assert.deepEqual(stats(ten, 10), { deals: 10, medianDays: 5.5, p90Days: 9, shortestDays: 1, longestDays: 100, smallSample: false });
  // Twenty deals: the eighteenth.
  const twenty = Array.from({ length: 20 }, (_, index) => index + 1);
  assert.equal(stats(twenty, 10).p90Days, 18);
  assert.equal(stats(twenty.concat([21]), 10).p90Days, 19);
});

test("days are counted for won and lost deals apart, and open deals are never counted", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Closed Won,2026-01-01,2026-01-11,SMB\n" +
      "B,Closed Won,2026-01-01 09:00,2026-01-31 08:00,SMB\n" +
      "C,closed lost,1/1/2026,2/10/2026,Enterprise\n" +
      "D,Lost,2026-01-01,2026-01-01,Enterprise\n" +
      "E,Proposal,2026-01-01,2026-03-01,SMB\n" +
      "F,,2026-01-01,2026-03-01,SMB\n",
  );
  const result = json(file);
  assert.deepEqual([result.deals, result.counted, result.notClosed], [6, 4, 2]);
  assert.deepEqual(result.overall.won, { deals: 2, medianDays: 20, p90Days: 30, shortestDays: 10, longestDays: 30, smallSample: true });
  assert.deepEqual(result.overall.lost, { deals: 2, medianDays: 20, p90Days: 40, shortestDays: 0, longestDays: 40, smallSample: true });
  assert.deepEqual(result.overall.all, { deals: 4, medianDays: 20, p90Days: 40, shortestDays: 0, longestDays: 40, smallSample: true });
  assert.equal(result.by, null);
  assert.deepEqual(result.closedBeforeCreated, { rows: 0, list: [] });
  const text = cycle(file).out;
  assert.match(text, /Not shown: days to close by group\. Name a column with --by, such as --by Segment\./);
  assert.match(text, /Close date before created date: none\./);
  assert.match(text, /Small sample: 2 lines have under 10 deals\./);
  assert.doesNotMatch(cycle(file, "--min-sample", "2").out, /small sample/i);
});

test("a close date before the created date is flagged and left out of every number", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Good,Closed Won,2026-03-01,2026-03-21,SMB\n" +
      "Backwards,Closed Won,2026-03-21,2026-03-01,SMB\n" +
      "One day,Closed Lost,2026-03-02,2026-03-01,SMB\n" +
      "Same day,Closed Lost,2026-03-01 17:00,2026-03-01 09:00,SMB\n" +
      "Open backwards,Proposal,2026-03-21,2026-03-01,SMB\n",
  );
  const result = json(file, "--by", "Segment");
  assert.equal(result.counted, 2);
  assert.deepEqual(result.closedBeforeCreated, {
    rows: 2,
    list: [
      { row: 3, name: "Backwards", outcome: "won", created: "2026-03-21", closed: "2026-03-01", daysBefore: 20 },
      { row: 4, name: "One day", outcome: "lost", created: "2026-03-02", closed: "2026-03-01", daysBefore: 1 },
    ],
  });
  assert.equal(result.overall.won.longestDays, 20);
  assert.equal(result.overall.won.shortestDays, 20);
  assert.equal(result.overall.lost.shortestDays, 0, "the same day counts as 0, whatever the time of day");
  assert.equal(result.by.groups[0].all.deals, 2);
  const text = cycle(file);
  assert.match(text.out, /Deals: 5 \(2 counted, 2 flagged, 0 left out, 1 not closed\)/);
  assert.match(text.out, /Close date before created date: 2 rows\./);
  assert.match(text.out, /row 3\s+Won\s+created 2026-03-21\s+closed 2026-03-01\s+Backwards/);
  // --limit cuts the list and says how many more there are.
  assert.match(cycle(file, "--limit", "1").out, /\.\.\.and 1 more row\. Use --limit, --out or --json to see them all\./);
  // The name column can be turned off.
  assert.doesNotMatch(cycle(file, "--name", "none").out, /Backwards/);
});

test("the days are shown for each value of the --by column, largest group first", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Closed Won,2026-01-01,2026-01-11,SMB\n" +
      "B,Closed Won,2026-01-01,2026-01-21,SMB\n" +
      "C,Closed Lost,2026-01-01,2026-01-31,SMB\n" +
      "D,Closed Won,2026-01-01,2026-04-11,Enterprise\n" +
      "E,Closed Lost,2026-01-01,2026-03-02,\n",
  );
  const result = json(file, "--by", "Segment", "--min-sample", "2");
  assert.equal(result.by.column, "Segment");
  assert.deepEqual(result.by.groups.map((entry) => entry.value), ["SMB", "(empty)", "Enterprise"]);
  assert.deepEqual(result.by.groups[0].won, { deals: 2, medianDays: 15, p90Days: 20, shortestDays: 10, longestDays: 20, smallSample: false });
  assert.deepEqual(result.by.groups[0].lost, { deals: 1, medianDays: 30, p90Days: 30, shortestDays: 30, longestDays: 30, smallSample: true });
  assert.deepEqual(result.by.groups[2].lost, { deals: 0, medianDays: null, p90Days: null, shortestDays: null, longestDays: null, smallSample: true });
  const text = cycle(file, "--by", "5", "--min-sample", "2").out;
  assert.match(text, /Days to close by Segment/);
  assert.match(text, /^Enterprise\s+Won\s+1\s+100\s+100\s+100\s+100\s+small sample$/m);
  assert.match(text, /^\s+Lost\s+0\s+n\/a\s+n\/a\s+n\/a\s+n\/a\s+small sample$/m);
  assert.match(cycle(file, "--by", "Segment", "--limit", "1").out, /\.\.\.and 2 more values\. Use --limit or --json to see them all\./);
  assert.match(cycle(file, "--by", "Region").err, /--by: there is no column called Region\. The columns are: Deal Name, Stage, Created Date, Close Date, Segment\./);
});

test("deals with a date that is missing, unreadable or outside the period are left out and counted", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "Old,Closed Won,2026-01-01,2026-03-31,x\n" +
      "First,Closed Won,2026-01-01,2026-04-01,x\n" +
      "Last,Closed Lost,2026-01-01,2026-06-30,x\n" +
      "Late,Closed Lost,2026-01-01,2026-07-01,x\n" +
      "No close,Closed Lost,2026-01-01,,x\n" +
      "Odd close,Closed Won,2026-01-01,June,x\n" +
      "No created,Closed Won,,2026-05-01,x\n" +
      "Odd created,Closed Won,Feb 30,2026-05-01,x\n",
  );
  const all = json(file);
  assert.equal(all.counted, 4);
  assert.deepEqual(all.period, { from: null, to: null });
  assert.deepEqual(all.leftOut, { total: 4, noCloseDate: 1, closeDateNotRead: 1, beforePeriod: 0, afterPeriod: 0, noCreated: 1, createdNotRead: 1 });
  assert.match(cycle(file).out, /Left out: 4 won or lost deals \(1 with no close date, 1 with a close date that could not be read, 1 with no created date, 1 with a created date that could not be read\)\./);
  const some = json(file, "--from", "2026-04-01", "--to", "2026-06-30");
  assert.equal(some.counted, 2);
  assert.deepEqual([some.leftOut.beforePeriod, some.leftOut.afterPeriod], [1, 1]);
  assert.match(cycle(file, "--from", "2026-04-01", "--to", "2026-06-30").out, /Period: close dates from 2026-04-01 to 2026-06-30/);
  assert.match(cycle(file, "--to", "2026-06-30").out, /Period: close dates up to 2026-06-30/);
  assert.match(cycle(file, "--from", "2026-07-01", "--to", "2026-06-01").err, /The period starts on 2026-07-01, after it ends on 2026-06-01/);
  assert.match(cycle(file, "--to", "soon").err, /--to must be a date written as YYYY-MM-DD/);
  // 1/2/2026 to 1/4/2026 is two days in January, or February 1 to April 1 with --day-first.
  const dated = fileWith(t, HEADER + "A,Closed Won,1/2/2026,1/4/2026,x\n");
  assert.equal(json(dated).overall.won.medianDays, 2);
  assert.equal(json(dated, "--day-first").overall.won.medianDays, 59);
});

test("the three columns are needed, and won and lost can be named", (t) => {
  const file = fileWith(t, "Deal,Status,Began,Shut\nA,Signed,2026-01-01,2026-01-11\nB,Dead,2026-01-01,2026-01-21\nC,Closed Won,2026-01-01,2026-01-31\n");
  assert.match(cycle(file).err, /No created date column was found\. The columns are: Deal, Status, Began, Shut\. Name one with --created\./);
  assert.match(cycle(file, "--created", "Began").err, /No close date column was found\..* Name one with --close-date\./);
  assert.match(cycle(fileWith(t, "Deal,Began\nA,1\n")).err, /No outcome or stage column was found\./);
  const named = json(file, "--created", "Began", "--close-date", "4");
  assert.deepEqual([named.overall.won.deals, named.overall.lost.deals, named.notClosed], [1, 0, 2]);
  const listed = json(file, "--created", "Began", "--close-date", "4", "--won", "Signed", "--lost", "dead");
  assert.deepEqual([listed.overall.won.medianDays, listed.overall.lost.medianDays, listed.notClosed], [10, 20, 1]);
  assert.deepEqual(listed.columns, { outcome: "Status", created: "Began", closeDate: "Shut", name: "Deal", by: null });
  assert.match(cycle(file, "--created", "Began", "--close-date", "4", "--won", "x", "--lost", "X").err, /--won and --lost name the same value/);
  assert.match(cycle(file, "--created", "Began", "--close-date", "4", "--min-sample", "few").err, /--min-sample must be a whole number/);
});

test("with no --won or --lost, the whole word decides, and a list is matched exactly", (t) => {
  const { outcomeOf } = require("../../skills/sales-cycle-length/scripts/cycle.js");
  const read = (value) => outcomeOf(value, null, null);
  ["7 - Closed Won", "Deal Won", "Won - verbal", "CLOSED_WON", "closed-won", "ClosedWon", "won", "Win"].forEach((value) => assert.equal(read(value), "won", value));
  ["7 - Closed Lost", "Deal Lost", "closed_lost", "Loss", "Closed - Not Won", "not won", "No-Won", "Never won", "unwon"].forEach((value) => assert.equal(read(value), "lost", value));
  ["Wonderful", "Lostwithiel", "Won or lost", "Negotiation", "Winning", "Win back", "", "won't say"].forEach((value) => assert.equal(read(value), null, value));
  const file = fileWith(t, HEADER + "A,7 - Closed Won,2026-01-01,2026-01-11,S\nB,Signed,2026-01-01,2026-01-21,S\nC,8 - Closed Lost,2026-01-01,2026-01-31,S\nD,Deal Lost,2026-01-01,2026-01-05,S\n");
  const plainRun = json(file);
  assert.deepEqual([plainRun.overall.won.deals, plainRun.overall.lost.deals, plainRun.notClosed], [1, 2, 1]);
  assert.match(cycle(file).out, /\nWon means: any value with the word "won" in it, unless "not" or "no" comes before it, or the value "win"\nLost means: any value with the word "lost" in it, or the value "loss"\n/);
  // A list is exact, without regard to letter case or punctuation. The side with no list keeps the word rule.
  const both = json(file, "--won", "SIGNED", "--lost", "deal-lost");
  assert.deepEqual([both.overall.won.deals, both.overall.lost.deals, both.notClosed], [1, 1, 2]);
  const half = json(file, "--won", "signed");
  assert.deepEqual([half.overall.won.deals, half.overall.lost.deals, half.notClosed], [1, 2, 1]);
  assert.deepEqual(half.wonValues, ["signed"]);
  assert.equal(half.lostValues, null);
  assert.match(cycle(file, "--won", "!!").err, /--won has a value with no letters or digits in it/);
});

test("--out saves every counted and flagged deal with its days, and never by accident", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "counted.csv");
  const result = cycle(sample, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 39 deals to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers.slice(0, 2), ["Row", "Opportunity ID"]);
  assert.deepEqual(saved.headers.slice(-3), ["Outcome", "Days to close", "Problem"]);
  assert.equal(saved.rows.length, 39);
  const flagged = saved.rows.filter((row) => row[row.length - 1] !== "");
  assert.deepEqual(flagged.map((row) => [row[0], row[row.length - 3], row[row.length - 2], row[row.length - 1]]), [
    ["4", "Lost", "", "Close date before created date"],
    ["13", "Won", "", "Close date before created date"],
  ]);
  const days = saved.rows.filter((row) => row[row.length - 3] === "Won" && row[row.length - 2] !== "").map((row) => Number(row[row.length - 2]));
  assert.equal(days.length, 20);
  assert.equal(Math.max(...days), 131);
  const again = cycle(sample, "--out", out);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists\. Use --force to replace it\./);
  assert.equal(cycle(sample, "--out", out, "--force").code, 0);
  assert.equal(json(sample).saved, null);
});

test("the script runs from the command line, prints help, and never needs the clock", () => {
  const result = spawnSync(process.execPath, [script, sample, "--by", "Segment"], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /Won and lost\s+37\s+48\s+120/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^cycle\.js: measure how many days deals take to close/);
  const none = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage:/);
  assert.doesNotMatch(fs.readFileSync(script, "utf8"), /--today|localToday|Date\.now/);
});
