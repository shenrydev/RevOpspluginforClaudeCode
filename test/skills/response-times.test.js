// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, workedUntil, duration, summarize } = require("../../skills/speed-to-lead-audit/scripts/response-times.js");
const csv = require("../../skills/speed-to-lead-audit/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "speed-to-lead-audit", "scripts", "response-times.js");
const sample = path.join(__dirname, "..", "..", "skills", "speed-to-lead-audit", "sample", "leads.csv");

function times(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-leads-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text) {
  const file = path.join(tempDir(t), "leads.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(times(...argv, "--json").out);
const HEADER = "Lead,Owner,Created At,First Response At\n";
const at = (ms) => Date.UTC(2026, 11, 7) + ms; // Monday 7 December 2026
const H = 3600000;

test("the sample file gives the numbers shown in the README", () => {
  const result = times(sample, "--by", "Owner", "--by", "Source");
  assert.equal(result.code, 0);
  assert.match(result.out, /Leads: 28/);
  assert.match(result.out, /Left out: 1 row \(1 with a response time that could not be read\)\. Every number below is for the other 27\./);
  assert.match(result.out, /Answered: 24 of 27 \(88\.9%\)/);
  assert.match(result.out, /Never answered: 3/);
  assert.match(result.out, /Median response: 31 min/);
  assert.match(result.out, /90th percentile: 1 d 17 h/);
  assert.match(result.out, /Within 5 minutes: 10 of 27 leads \(37\.0%\)/);
  assert.match(result.out, /Juniper Vale +7 +7 +0 +3 min +6 \(85\.7%\)/);
  assert.match(result.out, /Web form +16 +15 +1 +4 min +8 \(50\.0%\)/);
  const working = times(sample, "--business-hours", "9-17", "--weekdays");
  assert.match(working.out, /Clock: 9:00 to 17:00, Monday to Friday\. Time outside that is not counted\./);
  assert.match(working.out, /Median response: 4 min/);
  assert.match(working.out, /90th percentile: 2 h 35 min/);
  assert.match(working.out, /Within 5 minutes: 13 of 27 leads \(48\.1%\)/);
});

test("response time, median, 90th percentile and share within target", (t) => {
  const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100].map((minutes, index) => {
    const end = new Date(Date.UTC(2026, 11, 7, 9, minutes)).toISOString().slice(0, 16).replace("T", " ");
    return `L${index},Ada,2026-12-07 09:00,${end}`;
  });
  rows.push("L10,Ada,2026-12-07 09:00,");
  rows.push("L11,Bo,2026-12-07 09:00,");
  const result = json(fileWith(t, HEADER + rows.join("\n") + "\n"));
  assert.deepEqual(result.overall, { leads: 12, answered: 10, never: 2, medianMinutes: 5.5, p90Minutes: 9, withinTarget: 5, withinTargetShare: 5 / 12 });
  assert.equal(result.slowest[0].minutes, 100);
  assert.deepEqual(result.neverAnswered.map((lead) => lead.row), [12, 13]);
});

test("a response exactly on the target counts as within it, and --target moves it", (t) => {
  const file = fileWith(t, HEADER + "A,Ada,2026-12-07 09:00:00,2026-12-07 09:05:00\nB,Ada,2026-12-07 09:00:00,2026-12-07 09:05:01\n");
  assert.equal(json(file).overall.withinTarget, 1);
  assert.equal(json(file, "--target", "6").overall.withinTarget, 2);
  assert.equal(json(file, "--target", "0.5").overall.withinTarget, 0);
  assert.equal(json(file, "--target", "6").targetMinutes, 6);
  ["0", "-5", "soon", ""].forEach((value) => assert.equal(times(file, "--target", value).code, 2, value));
  assert.match(times(file, "--target", "15").out, /Within 15 minutes: 2 of 2 leads \(100\.0%\)/);
});

test("rows that cannot be measured are counted by reason and left out", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Ada,2026-12-07 09:00,2026-12-07 09:10\n" +
      "B,Ada,whenever,2026-12-07 09:10\n" +
      "C,Ada,,2026-12-07 09:10\n" +
      "D,Ada,2026-12-07 09:00,later\n" +
      "E,Ada,2026-12-07 09:00,2026-12-07 08:00\n" +
      "F,Ada,2026-12-07T09:00:00Z,2026-12-07 09:10\n" +
      "G,Ada,2026-12-07 09:00,\n",
  );
  const result = json(file);
  assert.deepEqual(result.couldNotRead, { created: 2, responded: 1, minutes: 0, mixedZone: 1, backwards: 1 });
  assert.deepEqual(result.overall, { leads: 2, answered: 1, never: 1, medianMinutes: 10, p90Minutes: 10, withinTarget: 0, withinTargetShare: 0 });
  const text = times(file).out;
  assert.match(text, /Left out: 5 rows \(2 with a created time that could not be read, 1 with a response time that could not be read, 1 where only one of the two times names a time zone, 1 where the response is before the lead was created\)/);
});

test("times are read as written, and matching offsets give the true gap", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Ada,2026-12-07T09:00:00Z,2026-12-07T09:30:00Z\n" +
      "B,Ada,2026-12-07T09:00:00+02:00,2026-12-07T08:30:00+01:00\n" + // 07:00Z to 07:30Z
      "C,Ada,2026-12-07T23:50:00-05:00,2026-12-08T05:20:00Z\n", // 04:50Z to 05:20Z
  );
  const result = json(file);
  assert.equal(result.overall.answered, 3);
  assert.equal(result.overall.medianMinutes, 30);
  assert.equal(result.overall.p90Minutes, 30);
  // The hour of arrival is the hour as written, 23:50, not a shifted one.
  assert.deepEqual(result.byHourOfArrival.map((group) => [group.value, group.leads]), [
    ["09:00 to 11:59", 2],
    ["21:00 to 23:59", 1],
  ]);
});

test("dates without a time of day are read as midnight and counted", (t) => {
  const file = fileWith(t, HEADER + "A,Ada,2026-12-07,2026-12-08\nB,Ada,12/7/2026 9:00 AM,12/7/2026 9:03 AM\n");
  const result = json(file);
  assert.equal(result.dateOnlyRows, 1);
  assert.deepEqual(result.slowest.map((lead) => lead.minutes), [1440, 3]);
  assert.match(times(file).out, /Note: 1 row has a date with no time of day, read as midnight\./);
  // A date with no time has no hour of arrival.
  assert.deepEqual(result.byHourOfArrival.map((group) => group.leads), [1]);
  assert.deepEqual(result.byDayOfArrival.map((group) => [group.value, group.leads]), [["Monday", 2]]);
});

test("--day-first swaps day and month", (t) => {
  const file = fileWith(t, HEADER + "A,Ada,1/2/2026 09:00,2/2/2026 09:00\n");
  assert.equal(json(file).couldNotRead.backwards, 0);
  assert.equal(json(file).slowest[0].minutes, 31 * 24 * 60); // 2 January to 2 February
  assert.equal(json(file, "--day-first").slowest[0].minutes, 24 * 60); // 1 February to 2 February
  assert.match(times(file, "--day-first").out, /Dates: read as written, day first/);
});

test("working time counts only the hours and days asked for", () => {
  const office = { start: 9, end: 17, weekdays: true };
  const worked = (from, to, clock) => (workedUntil(to, clock) - workedUntil(from, clock)) / H;
  // Monday 10:00 to Monday 12:30.
  assert.equal(worked(at(10 * H), at(12.5 * H), office), 2.5);
  // Monday 16:00 to Tuesday 10:00: one hour Monday, one hour Tuesday.
  assert.equal(worked(at(16 * H), at(34 * H), office), 2);
  // Monday 20:00 to Tuesday 08:00: nothing.
  assert.equal(worked(at(20 * H), at(32 * H), office), 0);
  // Friday 16:00 to the next Monday 10:00: one hour Friday, one hour Monday.
  assert.equal(worked(at(4 * 24 * H + 16 * H), at(7 * 24 * H + 10 * H), office), 2);
  // Saturday noon to Sunday noon: nothing on weekdays only.
  assert.equal(worked(at(5 * 24 * H + 12 * H), at(6 * 24 * H + 12 * H), office), 0);
  // The same weekend with every day counted: 5 hours Saturday, 3 hours Sunday.
  assert.equal(worked(at(5 * 24 * H + 12 * H), at(6 * 24 * H + 12 * H), { start: 9, end: 17, weekdays: false }), 8);
  // Weekdays only, all hours: Friday 12:00 to Monday 12:00 is 24 hours.
  assert.equal(worked(at(4 * 24 * H + 12 * H), at(7 * 24 * H + 12 * H), { start: 0, end: 24, weekdays: true }), 24);
  // A whole year of working weeks: 2 January 2023 is a Monday, and 1 January 2024 is too.
  assert.equal(worked(Date.UTC(2023, 0, 2), Date.UTC(2024, 0, 1), office), 52 * 5 * 8);
  // Far-apart dates are worked out directly.
  assert.equal(worked(Date.UTC(1970, 0, 1), Date.UTC(2200, 0, 1), { start: 0, end: 24, weekdays: false }), ((Date.UTC(2200, 0, 1) - 0) / H));
});

test("--business-hours and --weekdays change the numbers and are checked", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Ada,2026-12-07 16:30,2026-12-08 09:15\n" + // 30 min Monday, 15 min Tuesday
      "B,Ada,2026-12-11 18:00,2026-12-14 09:00\n" + // Friday evening to Monday opening
      "C,Ada,2026-12-12 10:00,2026-12-12 11:00\n", // Saturday
  );
  assert.deepEqual(json(file).slowest.map((lead) => lead.minutes), [3780, 1005, 60]);
  assert.deepEqual(json(file, "--business-hours", "9-17", "--weekdays").slowest.map((lead) => [lead.row, lead.minutes]), [
    [2, 45],
    [3, 0],
    [4, 0],
  ]);
  assert.deepEqual(json(file, "--business-hours", "9-17").slowest.map((lead) => [lead.row, lead.minutes]), [
    [3, 960],
    [4, 60],
    [2, 45],
  ]);
  assert.deepEqual(json(file, "--weekdays").clock, { startHour: 0, endHour: 24, weekdaysOnly: true });
  ["17-9", "9", "9-25", "9-9", "nine-five", "9:00-17:00", ""].forEach((value) => {
    const result = times(file, "--business-hours", value);
    assert.equal(result.code, 2, value);
    assert.match(result.err, /--business-hours must be two whole hours/);
  });
});

test("a ready-made minutes column can be used in place of dates", (t) => {
  const file = fileWith(t, "Lead,Owner,Response Minutes\nA,Ada,3\nB,Ada,12.5\nC,Bo,\nD,Bo,soon\nE,Bo,-4\nF,Bo,\"1,440\"\n");
  const result = json(file, "--by", "Owner");
  assert.deepEqual(result.columns, { created: null, responded: null, minutes: "Response Minutes" });
  assert.deepEqual(result.couldNotRead, { created: 0, responded: 0, minutes: 2, mixedZone: 0, backwards: 0 });
  assert.deepEqual(result.overall, { leads: 4, answered: 3, never: 1, medianMinutes: 12.5, p90Minutes: 1440, withinTarget: 1, withinTargetShare: 0.25 });
  assert.deepEqual(result.byDayOfArrival, []);
  const text = times(file).out;
  assert.match(text, /Columns used: Response Minutes \(response minutes\)/);
  assert.match(text, /Not checked: day and hour of arrival\. No created time column was found\./);
  assert.doesNotMatch(text, /Clock:/);
  assert.match(times(file, "--weekdays").err, /cannot be used with a minutes column/);
  assert.match(times(file, "--business-hours", "9-17").err, /cannot be used with a minutes column/);
});

test("--minutes wins over dates when named, and keeps the created time for arrival tables", (t) => {
  const file = fileWith(t, "Created At,First Response At,Mins\n2026-12-07 09:00,2026-12-07 10:00,7\n2026-12-08 13:00,,\n");
  assert.equal(json(file).slowest[0].minutes, 60);
  const named = json(file, "--minutes", "Mins");
  assert.equal(named.slowest[0].minutes, 7);
  assert.equal(named.columns.responded, null);
  assert.deepEqual(named.byDayOfArrival.map((group) => group.value), ["Monday", "Tuesday"]);
  assert.match(times(file, "--minutes", "Mins", "--responded", "First Response At").err, /Use --responded or --minutes, not both/);
});

test("columns are guessed from whole header names, or named", (t) => {
  const loose = fileWith(t, "Created By,Response Notes,Made,Answered\nAda,none,2026-12-07 09:00,2026-12-07 09:01\n");
  const refused = times(loose);
  assert.equal(refused.code, 2);
  assert.match(refused.err, /Could not tell which column holds a created time \(--created\) and a first response time \(--responded\)\. The columns are: Created By, Response Notes, Made, Answered\./);
  const named = json(loose, "--created", "Made", "--responded", "4");
  assert.deepEqual(named.columns, { created: "Made", responded: "Answered", minutes: null });
  assert.equal(named.overall.medianMinutes, 1);
  assert.match(times(loose, "--created", "Nope").err, /--created: there is no column called Nope/);
  const half = fileWith(t, "Created At,Other\n2026-12-07 09:00,x\n");
  assert.match(times(half).err, /Could not tell which column holds a first response time \(--responded\)/);
});

test("--by breaks the numbers down, sorted by lead count, with empty values named", (t) => {
  const file = fileWith(
    t,
    HEADER + "A,Ada,2026-12-07 09:00,2026-12-07 09:02\nB,Ada,2026-12-07 09:00,2026-12-07 09:20\nC,Ada,2026-12-07 09:00,\nD,,2026-12-07 09:00,2026-12-07 09:01\nE,__proto__,2026-12-07 09:00,\n",
  );
  const result = json(file, "--by", "Owner");
  assert.equal(result.by.length, 1);
  assert.equal(result.by[0].column, "Owner");
  assert.deepEqual(result.by[0].groups.map((group) => [group.value, group.leads, group.answered, group.never, group.medianMinutes, group.withinTarget]), [
    ["Ada", 3, 2, 1, 11, 1],
    ["(empty)", 1, 1, 0, 1, 1],
    ["__proto__", 1, 0, 1, null, 0],
  ]);
  assert.match(times(file, "--by", "Nope").err, /--by: there is no column called Nope/);
  assert.match(times(file, "--by", "1", "--by", "1", "--by", "1", "--by", "1", "--by", "1", "--by", "1").err, /--by can be given up to 5 times/);
  const many = fileWith(t, HEADER + Array.from({ length: 30 }, (_, index) => `L,Owner ${index},2026-12-07 09:00,`).join("\n") + "\n");
  assert.match(times(many, "--by", "Owner").out, /\.\.\.and 10 more values\./);
});

test("day and hour tables are by arrival, in calendar order", (t) => {
  const file = fileWith(
    t,
    HEADER +
      "A,Ada,2026-12-13 23:10,2026-12-14 00:10\n" + // Sunday late evening
      "B,Ada,2026-12-07 00:05,2026-12-07 00:06\n" + // Monday just after midnight
      "C,Ada,2026-12-09 14:59,2026-12-09 15:01\n", // Wednesday
  );
  const result = json(file);
  assert.deepEqual(result.byDayOfArrival.map((group) => group.value), ["Monday", "Wednesday", "Sunday"]);
  assert.deepEqual(result.byHourOfArrival.map((group) => group.value), ["00:00 to 02:59", "12:00 to 14:59", "21:00 to 23:59"]);
});

test("durations read naturally", () => {
  assert.equal(duration(null), "n/a");
  assert.equal(duration(0), "0 min");
  assert.equal(duration(3.5), "3.5 min");
  assert.equal(duration(9.96), "10 min");
  assert.equal(duration(31.4), "31 min");
  assert.equal(duration(60), "1 h 0 min");
  assert.equal(duration(1036), "17 h 16 min");
  assert.equal(duration(1440), "1 d 0 h");
  assert.equal(duration(2475), "1 d 17 h");
});

test("summarize handles a group where nobody was answered", () => {
  assert.deepEqual(summarize([{ minutes: null }, { minutes: null }], 5), { leads: 2, answered: 0, never: 2, medianMinutes: null, p90Minutes: null, withinTarget: 0, withinTargetShare: 0 });
  assert.deepEqual(summarize([], 5), { leads: 0, answered: 0, never: 0, medianMinutes: null, p90Minutes: null, withinTarget: 0, withinTargetShare: null });
});

test("--out saves every lead with minutes and a status, and leaves the input alone", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "in.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input);
  const out = path.join(dir, "out.csv");
  const result = times(input, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 28 rows to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers.slice(-2), ["Response minutes", "Status"]);
  assert.equal(saved.rows.length, 28);
  const status = (id) => saved.rows.find((row) => row[1] === id).slice(-2);
  assert.deepEqual(status("L-5001"), ["3", "Answered within target"]);
  assert.deepEqual(status("L-5002"), ["75", "Answered after target"]);
  assert.deepEqual(status("L-5009"), ["", "Never answered"]);
  assert.deepEqual(status("L-5027"), ["", "Could not read"]);
  assert.ok(fs.readFileSync(input).equals(before));
  assert.match(times(input, "--out", out).err, /already exists\. Use --force/);
  assert.match(times(input, "--out", input, "--force").err, /is a file being read/);
  assert.ok(fs.readFileSync(input).equals(before));
});

test("--limit, help and bad options", () => {
  const text = times(sample, "--limit", "1").out;
  assert.equal((text.match(/^ {2}row /gm) || []).length, 2);
  assert.match(text, /\.\.\.and 2 more\./);
  assert.doesNotMatch(times(sample, "--limit", "0").out, /Slowest answered leads|Never answered \(/);
  const help = times("-h");
  assert.equal(help.code, 0);
  assert.match(help.out, /--business-hours <a-b>/);
  assert.equal(times().code, 2);
  assert.match(times(sample, "--target").err, /--target needs a value/);
  assert.match(times(sample, "--weekdays=yes").err, /does not take a value/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--json"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.equal(JSON.parse(good.stdout).overall.answered, 24);
  const bad = spawnSync(process.execPath, [script, sample, "--business-hours", "25-26"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--business-hours/);
});
