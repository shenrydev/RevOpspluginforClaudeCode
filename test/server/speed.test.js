// Ported from the tests of GTM MCP Server 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const speed = require("../../server/lib/speed.js");
const c = require("../../server/lib/common.js");

const sample = csv.parse(fs.readFileSync(path.join(__dirname, "..", "..", "server", "sample", "leads.csv"), "utf8"));
const table = (text) => csv.parse("Owner,Created At,First Response At\n" + text);
const fails = (data, options, pattern) => assert.throws(() => speed.analyse(data, options), (error) => error instanceof c.UsageError && pattern.test(error.message));

test("the sample file gives the numbers shown in the README", () => {
  const result = speed.analyse(sample, { by: ["Owner"] });
  assert.equal(result.rows, 28);
  assert.equal(result.skippedTotal, 1);
  assert.equal(result.skipped.responded, 1);
  assert.equal(result.overall.leads, 27);
  assert.equal(result.overall.answered, 24);
  assert.equal(result.overall.never, 3);
  assert.equal(result.overall.withinTarget, 10);
  assert.equal(speed.duration(result.overall.medianMinutes), "31 min");
  assert.equal(speed.duration(result.overall.p90Minutes), "1 d 17 h");
  assert.deepEqual(
    result.breakdowns[0].groups.map((group) => [group.value, group.leads, group.answered, group.withinTarget]),
    [
      ["Bram Thistle", 7, 4, 0],
      ["Juniper Vale", 7, 7, 6],
      ["Otto Fenwick", 7, 7, 0],
      ["Marisol Quince", 6, 6, 4],
    ],
  );
  assert.deepEqual(result.byDay.map((group) => group.value), ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
  assert.equal(result.slowest[0].row, 23);
  assert.deepEqual(result.never.map((lead) => lead.row), [10, 17, 25]);
});

test("the report caps the slowest and unanswered rows and says so", () => {
  const result = speed.analyse(sample, { by: ["Owner"] });
  const made = speed.report("leads.csv", sample, result, 2, false);
  const text = made.lines.join("\n");
  assert.match(text, /Answered: 24 of 27 \(88\.9%\)/);
  assert.match(text, /Within 5 minutes: 10 of 27 leads \(37\.0%\)/);
  assert.match(text, /Capped: 22 more answered leads are not shown\./);
  assert.match(text, /Capped: 1 more unanswered lead is not shown\./);
  assert.equal(made.data.slowest.length, 2);
  assert.equal(made.data.neverAnswered.length, 2);
  assert.equal(made.data.neverAnsweredNotShown, 1);
  assert.equal(made.data.overall.answered, 24);
  assert.equal(made.data.overall.medianMinutes, 31);
  assert.equal(made.data.by[0].column, "Owner");
  assert.equal(made.data.slowest[0].label, "2026-12-11 16:40 | Otto Fenwick");
});

test("the target decides what counts as in time, and a lead never answered never does", () => {
  const data = table("A,2026-12-07 09:00,2026-12-07 09:05\nA,2026-12-07 09:00,2026-12-07 09:06\nA,2026-12-07 09:00,\n");
  assert.equal(speed.analyse(data, {}).overall.withinTarget, 1);
  assert.equal(speed.analyse(data, { target: 6 }).overall.withinTarget, 2);
  assert.equal(speed.analyse(data, { target: 0.5 }).overall.withinTarget, 0);
  assert.equal(speed.analyse(data, {}).overall.withinTargetShare, 1 / 3);
  fails(data, { target: 0 }, /target_minutes must be a number of minutes above 0/);
  fails(data, { target: "5" }, /target_minutes must be a number/);
});

test("business hours and weekdays only count working time", () => {
  // Friday 16:00 to Monday 10:00.
  const data = table("A,2026-12-11 16:00,2026-12-14 10:00\n");
  assert.equal(speed.analyse(data, {}).overall.medianMinutes, 66 * 60);
  assert.equal(speed.analyse(data, { businessHours: "9-17" }).overall.medianMinutes, (1 + 8 + 8 + 1) * 60);
  assert.equal(speed.analyse(data, { businessHours: "9-17", weekdays: true }).overall.medianMinutes, 120);
  assert.equal(speed.analyse(data, { weekdays: true }).overall.medianMinutes, 18 * 60);
  ["17-9", "9-25", "nine-five", "9", "9-9"].forEach((text) => fails(data, { businessHours: text }, /business_hours must be two whole hours/));
});

test("workedUntil counts whole weeks without walking them", () => {
  const clock = { start: 9, end: 17, weekdays: true };
  const monday = Date.UTC(2026, 11, 14, 9, 0);
  const nextMonday = Date.UTC(2126, 11, 16, 9, 0);
  assert.equal(speed.workedUntil(monday + 60 * c.MINUTE, clock) - speed.workedUntil(monday, clock), 60 * c.MINUTE);
  assert.ok(speed.workedUntil(nextMonday, clock) > speed.workedUntil(monday, clock));
});

test("rows that cannot be measured are counted and left out", () => {
  const data = table(
    [
      "A,2026-12-07 09:00,2026-12-07 09:10",
      "A,not a date,2026-12-07 09:10",
      "A,2026-12-07 09:00,later",
      "A,2026-12-07 09:00,2026-12-07 08:00",
      "A,2026-12-07T09:00:00Z,2026-12-07 09:10",
      "A,2026-12-07T09:00:00+00:00,2026-12-07T10:30:00+01:00",
    ].join("\n") + "\n",
  );
  const result = speed.analyse(data, {});
  assert.deepEqual(result.skipped, { created: 1, responded: 1, minutes: 0, mixedZone: 1, backwards: 1 });
  assert.equal(result.overall.leads, 2);
  assert.deepEqual(result.slowest.map((lead) => lead.minutes), [30, 10]);
  assert.match(speed.report("f.csv", data, result, 5, false).lines.join("\n"), /Left out: 4 rows .*Every number below is for the other 2\./);
});

test("a date with no time of day is read as midnight and noted", () => {
  const data = table("A,2026-12-07,2026-12-08\n");
  const result = speed.analyse(data, {});
  assert.equal(result.dateOnly, 1);
  assert.equal(result.overall.medianMinutes, 1440);
  assert.match(speed.report("f.csv", data, result, 5, false).lines.join("\n"), /Note: 1 row has a date with no time of day/);
});

test("a ready-made minutes column is used when named or when there are no dates", () => {
  const data = csv.parse("Owner,Response Minutes\nA,3\nA,12.5\nA,\nA,fast\nA,-4\n");
  const result = speed.analyse(data, {});
  assert.equal(result.columns.minutes, 1);
  assert.equal(result.overall.answered, 2);
  assert.equal(result.overall.never, 1);
  assert.equal(result.skipped.minutes, 2);
  assert.match(speed.report("f.csv", data, result, 5, false).lines.join("\n"), /Not checked: day and hour of arrival/);
  fails(data, { businessHours: "9-17" }, /cannot be used with a minutes column/);
  fails(data, { minutes: "Response Minutes", responded: "Owner" }, /Give responded_column or minutes_column, not both/);
});

test("it says which column it could not find", () => {
  fails(csv.parse("Owner,When\nA,2026-12-07\n"), {}, /Could not tell which column holds a created time \(created_column\) and a first response time \(responded_column\)\. The columns are: Owner, When\./);
  fails(sample, { by: ["Team"] }, /group_by: there is no column called Team/);
  fails(sample, { by: ["1", "2", "3", "4", "5", "6"] }, /group_by can name up to 5 columns/);
  fails(sample, { created: "Nope" }, /created_column: there is no column called Nope/);
});

test("a breakdown is capped at 20 values and says so", () => {
  let rows = "";
  for (let i = 1; i <= 23; i++) rows += `Owner ${i},2026-12-07 09:00,2026-12-07 09:0${i % 10}\n`;
  const data = table(rows);
  const made = speed.report("f.csv", data, speed.analyse(data, { by: ["Owner"] }), 1, false);
  assert.equal(made.data.by[0].groups.length, 20);
  assert.equal(made.data.by[0].groupsNotShown, 3);
  assert.match(made.lines.join("\n"), /Capped: 3 more values are not shown\./);
});

test("duration reads as short text", () => {
  assert.equal(speed.duration(null), "n/a");
  assert.equal(speed.duration(3.5), "3.5 min");
  assert.equal(speed.duration(31.4), "31 min");
  assert.equal(speed.duration(75), "1 h 15 min");
  assert.equal(speed.duration(2 * 1440 + 16 * 60), "2 d 16 h");
});
