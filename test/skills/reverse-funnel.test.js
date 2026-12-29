// Ported from the tests of GTM Agent Skills 0.5.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, chain, roundUp, roundUpTenth, addMonths } = require("../../skills/reverse-funnel/scripts/reverse-funnel.js");
const csv = require("../../skills/reverse-funnel/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "reverse-funnel", "scripts", "reverse-funnel.js");
const sample = path.join(__dirname, "..", "..", "skills", "reverse-funnel", "sample", "funnel.csv");

function reverse(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-reverse-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "stages.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(reverse(...argv, "--json").out);
const HEADER = "Stage,Conversion Rate,Days To Next\n";
// The inputs of the Reverse Funnel Calculator's built-in example, with one source.
const EXAMPLE = ["--target", "500000", "--deal-size", "18000", "--period", "quarter", "--start", "2027-01-01", "--reps", "4", "--today", "2026-12-28"];
const day = (text) => Date.parse(text + "T00:00:00Z") / 86400000;

test("the sample gives the same numbers as the Reverse Funnel Calculator's example at its main rates", () => {
  const result = reverse(sample, ...EXAMPLE);
  assert.equal(result.code, 0);
  assert.match(result.out, /^Today: 2026-12-28$/m);
  assert.match(result.out, /Columns used: Stage \(stage\), Conversion Rate \(rate\), Days To Next \(days\)/);
  assert.match(result.out, /Target: 500,000 in one quarter\. Average deal size: 18,000\./);
  assert.match(result.out, /Period: 2027-01-01 to 2027-03-31 \(90 days\)/);
  assert.match(result.out, /Deals needed: 28\. 500,000 \/ 18,000 = 27\.7778, rounded up to 28 because part of a deal cannot be closed\./);
  assert.match(result.out, /Full cycle: 96 days from Lead to Closed won/);
  assert.match(result.out, /^Lead\s+25%\s+2,526\s+841\.8\s+194\.3\s+631\.4\s+2026-12-25\s+Already in the past, and before the period starts$/m);
  assert.match(result.out, /^Qualified lead\s+40%\s+632\s+210\.5\s+48\.6\s+157\.9\s+2026-12-30\s+Before the period starts$/m);
  assert.match(result.out, /^Meeting\s+50%\s+253\s+84\.2\s+19\.5\s+63\.2\s+2027-01-09$/m);
  assert.match(result.out, /^Opportunity\s+22%\s+127\s+42\.1\s+9\.8\s+31\.6\s+2027-01-30$/m);
  assert.match(result.out, /^Closed won\s+28\s+9\.3\s+2\.2\s+7\s+2027-03-31$/m);
  assert.match(result.out, /Warnings: 3/);
  assert.match(result.out, /The full cycle is 96 days and the period is 90 days long\. Lead volume created on the first day of the period cannot close inside it\./);
  assert.match(result.out, /Must exist before the period starts on 2027-01-01: Lead \(by 2026-12-25\) and Qualified lead \(by 2026-12-30\)\./);
  assert.match(result.out, /Create by date already in the past: Lead \(2026-12-25\)\./);
  assert.doesNotMatch(result.out, /Cannot be worked out/);
});

test("the JSON carries the exact figure behind every rounded count", () => {
  const result = json(sample, ...EXAMPLE);
  assert.equal(result.deals, 28);
  assert.ok(Math.abs(result.dealsExact - 500000 / 18000) < 1e-12);
  assert.deepEqual(result.period, { name: "quarter", months: 3, weeks: 13, start: "2027-01-01", end: "2027-03-31", days: 90 });
  assert.equal(result.cycleDays, 96);
  assert.deepEqual(result.stages.map((stage) => stage.name), ["Lead", "Qualified lead", "Meeting", "Opportunity", "Closed won"]);
  assert.deepEqual(result.stages.map((stage) => stage.count), [2526, 632, 253, 127, 28]);
  assert.deepEqual(result.stages.map((stage) => stage.rate), [25, 40, 50, 22, null]);
  assert.deepEqual(result.stages.map((stage) => stage.daysToClose), [96, 91, 81, 60, 0]);
  assert.deepEqual(result.stages.map((stage) => stage.flag), ["both", "before start", null, null, null]);
  // Worked out by hand: each stage is the next one divided by the rate between them.
  const deals = 500000 / 18000;
  const expected = [deals / 0.22 / 0.5 / 0.4 / 0.25, deals / 0.22 / 0.5 / 0.4, deals / 0.22 / 0.5, deals / 0.22, deals];
  result.stages.forEach((stage, index) => assert.ok(Math.abs(stage.exact - expected[index]) < 1e-6, stage.name));
  assert.equal(result.problems.length, 0);
  assert.equal(result.todayFromMachine, false);
});

test("a count is rounded up from its own exact figure, and floating point dust does not push it up", (t) => {
  // 21 deals at 35% is 60, though a computer works out 21 / 0.35 as 60.00000000000001.
  assert.notEqual(21 / 0.35, 60);
  assert.equal(roundUp(21 / 0.35), 60);
  assert.equal(roundUp(60.2), 61);
  assert.equal(roundUp(60), 60);
  assert.equal(roundUp(null), null);
  assert.equal(roundUp(Infinity), null);
  assert.equal(roundUpTenth(9.2592), 9.3);
  assert.equal(roundUpTenth(2), 2);
  assert.equal(roundUpTenth(null), null);
  const file = fileWith(t, HEADER + "Lead,35,\nWon,,\n");
  assert.deepEqual(json(file, "--target", "21", "--deal-size", "1").stages.map((stage) => stage.count), [60, 21]);
  // Stage counts start from the exact deals figure, not the rounded one:
  // 10 / 3 = 3.33 deals, so 6.67 leads at 50%, shown as 7. From 4 deals it would be 8.
  const half = fileWith(t, HEADER + "Lead,50,\nWon,,\n");
  const result = json(half, "--target", "10", "--deal-size", "3");
  assert.deepEqual(result.stages.map((stage) => stage.count), [7, 4]);
  assert.match(result.dealsNote, /10 \/ 3 = 3\.3333, rounded up to 4/);
  assert.match(json(half, "--target", "10", "--deal-size", "5").dealsNote, /10 \/ 5 = 2 deals exactly\./);
});

test("chain works back through the rates and stops at one that is missing", () => {
  assert.deepEqual(chain(10, [50, 20]), [100, 50, 10]);
  assert.deepEqual(chain(10, [50, null]), [null, null, 10]);
  assert.deepEqual(chain(10, [null, 20]), [null, 50, 10]);
  assert.deepEqual(chain(10, [0, 20]), [null, 50, 10]);
  assert.deepEqual(chain(10, [101, 20]), [null, 50, 10]);
  assert.deepEqual(chain(null, [50]), [null, null]);
  assert.deepEqual(chain(10, []), [10]);
});

test("a rate that is blank, zero, negative, over 100 or not a number never gives a wrong count", (t) => {
  const file = fileWith(t, HEADER + "A,50,\nB,,\nC,0,\nD,-5,\nE,140,\nF,abc,\nG,25,\nWon,,\n");
  const result = reverse(file, "--target", "100", "--deal-size", "10");
  assert.equal(result.code, 0);
  assert.match(result.out, /^A\s+50%\s+n\/a\s+n\/a\s+n\/a$/m);
  assert.match(result.out, /^F\s+n\/a\s+n\/a\s+n\/a\s+n\/a$/m);
  assert.match(result.out, /^G\s+25%\s+40\s+13\.4\s+3\.1$/m);
  assert.match(result.out, /Cannot be worked out: 5/);
  assert.match(result.out, /The rate from B to C is blank\. The count for B and every stage before it cannot be worked out\./);
  assert.match(result.out, /The rate from C to D is 0%, and at 0% no volume is ever enough\./);
  assert.match(result.out, /The rate from D to E is below 0%\./);
  assert.match(result.out, /The rate from E to F is over 100%\./);
  assert.match(result.out, /The rate from F to G is not a number\./);
  const parsed = json(file, "--target", "100", "--deal-size", "10");
  assert.deepEqual(parsed.stages.map((stage) => stage.count), [null, null, null, null, null, null, 40, 10]);
  assert.equal(parsed.problems.length, 5);
  // A rate written with a percent sign is read, and 100% is allowed.
  const signs = fileWith(t, HEADER + "A,50%,\nB,100,\nWon,,\n");
  assert.deepEqual(json(signs, "--target", "100", "--deal-size", "10").stages.map((stage) => stage.count), [20, 10, 10]);
  assert.match(reverse(file, "--target", "100", "--deal-size", "10", "--limit", "2").out, /\.\.\.and 3 more\. Use --limit or --json to see them all\./);
});

test("the period sets the months and weeks, and its last day is the day before the same date later", (t) => {
  const file = fileWith(t, HEADER + "Lead,50,10\nWon,,\n");
  const base = ["--target", "120", "--deal-size", "1", "--today", "2026-01-01"];
  const month = json(file, ...base, "--period", "month", "--start", "2027-01-31");
  // January 31 plus one month is the last day of February, so the period ends the day before.
  assert.deepEqual(month.period, { name: "month", months: 1, weeks: 52 / 12, start: "2027-01-31", end: "2027-02-27", days: 28 });
  assert.deepEqual(month.stages.map((stage) => stage.perMonth), [240, 120]);
  assert.deepEqual(month.stages.map((stage) => stage.perWeek), [55.4, 27.7]);
  const year = json(file, ...base, "--period", "YEAR", "--start", "2028-01-01");
  assert.deepEqual([year.period.end, year.period.days, year.period.weeks], ["2028-12-31", 366, 52]);
  assert.deepEqual(year.stages.map((stage) => stage.perMonth), [20, 10]);
  assert.deepEqual(year.stages.map((stage) => stage.createBy), ["2028-12-21", "2028-12-31"]);
  const quarter = json(file, ...base, "--start", "2027-11-30");
  assert.deepEqual([quarter.period.name, quarter.period.end], ["quarter", "2028-02-28"]);
  assert.equal(addMonths(day("2028-01-31"), 1), day("2028-02-29"));
  assert.equal(addMonths(day("2027-12-15"), 3), day("2028-03-15"));
  assert.match(reverse(file, ...base, "--period", "week").err, /--period must be month, quarter or year\./);
});

test("without a start date there are no create by dates, and the clock is never read", (t) => {
  const file = fileWith(t, HEADER + "Lead,50,10\nWon,,\n");
  const RealDate = Date;
  global.Date = class extends RealDate {
    constructor(...values) {
      if (values.length === 0) throw new Error("the clock was read");
      super(...values);
    }
  };
  t.after(() => (global.Date = RealDate));
  const result = reverse(file, "--target", "100", "--deal-size", "10");
  assert.equal(result.code, 0);
  assert.doesNotMatch(result.out, /^Today:/m);
  assert.match(result.out, /Period: no start date was given, so no create by dates are worked out\. Pass --start to see them\./);
  assert.doesNotMatch(result.out, /Create by/);
  const parsed = json(file, "--target", "100", "--deal-size", "10");
  assert.deepEqual([parsed.today, parsed.period.start, parsed.period.end, parsed.stages[0].createBy, parsed.stages[0].flag], [null, null, null, null, null]);
  // A --today that is given is still checked.
  assert.match(reverse(file, "--target", "100", "--deal-size", "10", "--today", "soon").err, /--today must be a date written as YYYY-MM-DD/);
  // With a start date, a fixed --today still keeps the clock out of it.
  assert.equal(reverse(file, "--target", "100", "--deal-size", "10", "--start", "2027-01-01", "--today", "2026-12-01").code, 0);
});

test("with a start date and no --today, the machine's date is used and the report says so", (t) => {
  const file = fileWith(t, HEADER + "Lead,50,10\nWon,,\n");
  const result = reverse(file, "--target", "100", "--deal-size", "10", "--start", "2027-01-01");
  assert.match(result.out, /^Today: \d{4}-\d{2}-\d{2} \(this machine's date\. Pass --today to fix it\.\)$/m);
  assert.equal(json(file, "--target", "100", "--deal-size", "10", "--start", "2027-01-01").todayFromMachine, true);
});

test("create by dates are flagged when they have passed or fall before the period", (t) => {
  const file = fileWith(t, HEADER + "Lead,50,20\nMeeting,50,30.5\nWon,,\n");
  const base = ["--target", "100", "--deal-size", "10", "--period", "month", "--start", "2027-03-01"];
  // The period ends on March 31. Part of a day is rounded up, so the date is never late.
  const early = json(file, ...base, "--today", "2027-01-01");
  assert.deepEqual(early.stages.map((stage) => stage.createBy), ["2027-02-08", "2027-02-28", "2027-03-31"]);
  assert.deepEqual(early.stages.map((stage) => stage.flag), ["before start", "before start", null]);
  assert.equal(early.cycleDays, 50.5);
  const mid = json(file, ...base, "--today", "2027-02-20");
  assert.deepEqual(mid.stages.map((stage) => stage.flag), ["both", "before start", null]);
  assert.deepEqual(mid.stages.map((stage) => stage.note), ["Already in the past, and before the period starts", "Before the period starts", ""]);
  const late = reverse(file, ...base, "--today", "2027-04-05");
  assert.match(late.out, /The period ended on 2027-03-31, which is before today\./);
  assert.match(late.out, /Create by date already in the past: Lead \(2027-02-08\), Meeting \(2027-02-28\) and Won \(2027-03-31\)\./);
  // A date on today itself has not passed.
  const short = fileWith(t, HEADER + "Lead,50,5\nWon,,\n");
  assert.deepEqual(json(short, ...base, "--today", "2027-03-26").stages.map((stage) => stage.flag), [null, null]);
  assert.deepEqual(json(short, ...base, "--today", "2027-03-27").stages.map((stage) => stage.flag), ["past", null]);
  assert.doesNotMatch(reverse(short, ...base, "--today", "2027-03-01").out, /Warnings/);
});

test("days that are blank or wrong count as zero and the report says so", (t) => {
  const file = fileWith(t, HEADER + "A,50,10\nB,50,\nC,50,-3\nD,50,4000\nE,50,soon\nWon,,\n");
  const result = reverse(file, "--target", "100", "--deal-size", "10", "--start", "2027-01-01", "--today", "2026-06-01");
  assert.match(result.out, /Full cycle: 10 days from A to Won/);
  assert.match(result.out, /The days from C to D are not a number from 0 to 3,650, so they count as 0\./);
  assert.match(result.out, /The days from D to E are not a number from 0 to 3,650, so they count as 0\./);
  assert.match(result.out, /The days from E to Won are not a number from 0 to 3,650, so they count as 0\./);
  assert.match(result.out, /1 step has no days, so it counts as 0 days in the cycle and the dates\./);
  const none = fileWith(t, "Stage,Rate\nLead,50\nWon,\n");
  const plain = reverse(none, "--target", "100", "--deal-size", "10", "--start", "2027-01-01", "--today", "2026-06-01");
  assert.match(plain.out, /Columns used: Stage \(stage\), Rate \(rate\)$/m);
  assert.match(plain.out, /Full cycle: no days were given for any step, so every create by date is the last day of the period\./);
  assert.match(plain.out, /^Lead\s+50%\s+20\s+6\.7\s+1\.6\s+2027-03-31$/m);
  assert.doesNotMatch(plain.out, /Warnings/);
  // A rate or days typed on the last stage is not used, and the report says so.
  const extra = fileWith(t, HEADER + "Lead,50,10\nWon,90,3\n");
  const noted = reverse(extra, "--target", "100", "--deal-size", "10");
  assert.match(noted.out, /Won is the last stage, where a deal is won, so the rate and days on its row are not used\./);
  assert.match(noted.out, /^Lead\s+50%\s+20\b/m);
});

test("per rep figures appear only with --reps", (t) => {
  const file = fileWith(t, HEADER + "Lead,50,\nWon,,\n");
  const without = reverse(file, "--target", "100", "--deal-size", "10");
  assert.doesNotMatch(without.out, /Per rep/);
  const result = reverse(file, "--target", "100", "--deal-size", "10", "--reps", "3");
  assert.match(result.out, /^Lead\s+50%\s+20\s+6\.7\s+1\.6\s+6\.7$/m);
  assert.match(result.out, /Per rep divides the count for the whole period evenly across 3 reps\./);
  assert.deepEqual(json(file, "--target", "100", "--deal-size", "10", "--reps", "3").stages.map((stage) => stage.perRep), [6.7, 3.4]);
  assert.deepEqual(json(file, "--target", "100", "--deal-size", "10").stages.map((stage) => stage.perRep), [null, null]);
  ["0", "-2", "many"].forEach((value) => assert.match(reverse(file, "--target", "100", "--deal-size", "10", "--reps", value).err, /--reps must be a number above 0\./, value));
});

test("mistakes are refused with a plain message and exit code 2", (t) => {
  const file = fileWith(t, HEADER + "Lead,50,\nWon,,\n");
  const refuse = (pattern, ...argv) => {
    const result = reverse(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.equal(result.out, "");
    assert.match(result.err, pattern);
  };
  refuse(/--target is needed: the revenue target for the period, such as --target 500000\./, file, "--deal-size", "10");
  refuse(/--deal-size is needed: the average deal size, such as --deal-size 18000\./, file, "--target", "10");
  refuse(/--target must be a number/, file, "--target", "lots", "--deal-size", "10");
  refuse(/--target must be a number/, file, "--target", "1e5", "--deal-size", "10");
  refuse(/--target must be above 0\./, file, "--target", "0", "--deal-size", "10");
  refuse(/--deal-size must be above 0\./, file, "--target", "10", "--deal-size", "-4");
  refuse(/--target is too large to work with\./, file, "--target", "10000000000000000", "--deal-size", "10");
  refuse(/--start must be a date written as YYYY-MM-DD/, file, "--target", "10", "--deal-size", "1", "--start", "1/1/2027");
  refuse(/--start must be a date written as YYYY-MM-DD/, file, "--target", "10", "--deal-size", "1", "--start", "2027-02-30");
  refuse(/--today must be a date written as YYYY-MM-DD/, file, "--target", "10", "--deal-size", "1", "--start", "2027-01-01", "--today", "today");
  refuse(/--limit must be a whole number\./, file, "--target", "10", "--deal-size", "1", "--limit", "x");
  refuse(/Unknown option --rates/, file, "--target", "10", "--deal-size", "1", "--rates", "25,40");
  refuse(/--target was given twice\./, file, "--target", "10", "--target", "20", "--deal-size", "1");
  refuse(/The file needs at least 2 stages/, fileWith(t, HEADER + "Lead,50,\n"), "--target", "10", "--deal-size", "1");
  refuse(/The file has 9 stages\. A funnel here has 8 at most\./, fileWith(t, HEADER + "A,50,\n".repeat(8) + "Won,,\n"), "--target", "10", "--deal-size", "1");
  refuse(/No stage column was found\. The columns are: Step name, Share\. Name one with --stage\./, fileWith(t, "Step name,Share\nLead,50\nWon,\n"), "--target", "10", "--deal-size", "1");
  refuse(/No conversion rate column was found\. The columns are: Stage, Share\. Name one with --rate\./, fileWith(t, "Stage,Share\nLead,50\nWon,\n"), "--target", "10", "--deal-size", "1");
  refuse(/--stage, --rate and --days must name three different columns\./, file, "--target", "10", "--deal-size", "1", "--rate", "1");
  refuse(/--rate: there is no column called Win/, file, "--target", "10", "--deal-size", "1", "--rate", "Win");
  // Eight stages are allowed.
  assert.equal(reverse(fileWith(t, HEADER + "A,50,\n".repeat(7) + "Won,,\n"), "--target", "10", "--deal-size", "1").code, 0);
});

test("columns can be named by header or position, and a stage with no name gets one", (t) => {
  const file = fileWith(t, "Note;Step name;Share;Wait\nx;Lead;25;5\ny;;50;10\nz;Won;;\n");
  const result = json(file, "--target", "100", "--deal-size", "10", "--stage", "step NAME", "--rate", "3", "--days", "Wait");
  assert.deepEqual(result.columns, { stage: "Step name", rate: "Share", days: "Wait" });
  assert.deepEqual(result.stages.map((stage) => [stage.name, stage.count, stage.days]), [["Lead", 80, 5], ["Stage 2", 20, 10], ["Won", 10, null]]);
  assert.deepEqual(result.stages.map((stage) => stage.row), [2, 3, 4]);
  const off = json(file, "--target", "100", "--deal-size", "10", "--stage", "2", "--rate", "3", "--days", "none");
  assert.equal(off.columns.days, null);
  assert.equal(off.cycleDays, 0);
  // Amounts and rates are read with a currency sign and thousands separators.
  assert.equal(json(file, "--target", "$1,000,000", "--deal-size", "12,500.50", "--stage", "2", "--rate", "3").deals, 80);
});

test("--out saves one row for each stage, safe to open in a spreadsheet", (t) => {
  const dir = tempDir(t);
  const out = path.join(dir, "counts.csv");
  const result = reverse(sample, ...EXAMPLE, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 5 stages to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Row", "Stage", "Conversion Rate", "Days To Next", "Needed", "Needed, exact figure", "Per month", "Per week", "Per rep", "Days to the won deal", "Create by", "Note"]);
  assert.deepEqual(saved.rows[0].slice(0, 5), ["2", "Lead", "25", "5", "2526"]);
  assert.ok(Math.abs(Number(saved.rows[0][5]) - 2525.2525252525) < 1e-6);
  assert.deepEqual(saved.rows[0].slice(6), ["841.8", "194.3", "631.4", "96", "2026-12-25", "Already in the past, and before the period starts"]);
  assert.deepEqual(saved.rows[4].slice(0, 5), ["6", "Closed won", "", "", "28"]);
  assert.match(reverse(sample, ...EXAMPLE, "--out", out).err, /already exists\. Use --force to replace it\./);
  assert.equal(reverse(sample, ...EXAMPLE, "--out", out, "--force").code, 0);
  // A stage that cannot be worked out is saved with empty cells, not a zero.
  const broken = path.join(dir, "broken.csv");
  const file = path.join(dir, "stages.csv");
  fs.writeFileSync(file, HEADER + "=Lead,,\nWon,,\n");
  assert.equal(reverse(file, "--target", "10", "--deal-size", "1", "--out", broken).code, 0);
  const rows = csv.parse(fs.readFileSync(broken, "utf8")).rows;
  assert.deepEqual(rows[0].slice(0, 6), ["2", "'=Lead", "", "", "", ""]);
  assert.equal(json(sample, ...EXAMPLE, "--out", path.join(dir, "again.csv")).saved, path.join(dir, "again.csv"));
});

test("it runs from the command line, prints help, and needs a file", () => {
  const result = spawnSync(process.execPath, [script, sample, ...EXAMPLE], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /Deals needed: 28\./);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /reverse-funnel\.js: work back from a revenue target/);
  const none = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage:/);
  const missing = spawnSync(process.execPath, [script, path.join(__dirname, "no-such-file.csv"), "--target", "1", "--deal-size", "1"], { encoding: "utf8" });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /Cannot find /);
});
