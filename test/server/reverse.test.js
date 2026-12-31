// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const reverse = require("../../server/lib/reverse.js");
const tools = require("../../server/lib/tools.js");
const { UsageError } = require("../../server/lib/common.js");

const STAGES = ["Lead", "Qualified lead", "Meeting", "Opportunity", "Closed won"];
const EXAMPLE = { target: 500000, deal_size: 18000, stages: STAGES, rates: [25, 40, 50, 22], stage_days: [5, 10, 21, 60], period_start: "2027-01-01", period_end: "2027-03-31", today: "2026-12-29" };
const plan = (options) => reverse.plan(Object.assign({ target: 100, dealSize: 10, stages: ["A", "B", "C"], rates: [50, 20] }, options));
const throwsUsage = (action, pattern) => assert.throws(action, (error) => error instanceof UsageError && pattern.test(error.message));
const ESC = "\u001b";
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;

// This tool reads no file, so it is called with no root at all. A tool that
// tried to read one would stop on an unexpected error.
function call(args) {
  const logged = [];
  const outcome = tools.call(tools.find("reverse_funnel"), null, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}
function fails(args, pattern) {
  const outcome = call(args);
  assert.equal(outcome.isError, true, outcome.text);
  assert.match(outcome.text, pattern);
  assert.equal(outcome.data, null);
  assert.deepEqual(outcome.logged, []);
}
const withArgs = (extra) => Object.assign({}, EXAMPLE, extra);

test("the example gives the numbers shown in the README, the same as the Reverse Funnel Calculator", () => {
  const result = reverse.plan({ target: 500000, dealSize: 18000, stages: STAGES, rates: [25, 40, 50, 22], stageDays: [5, 10, 21, 60], periodStart: "2027-01-01", periodEnd: "2027-03-31", today: "2026-12-29" });
  assert.equal(result.deals, 28);
  assert.equal(result.dealsExact, 500000 / 18000);
  assert.equal(result.cycleDays, 96);
  assert.deepEqual(result.period, { start: "2027-01-01", end: "2027-03-31", days: 90 });
  assert.deepEqual(
    result.stages.map((stage) => [stage.name, stage.count, stage.daysToClose, stage.createBy, stage.past, stage.early]),
    [
      ["Lead", 2526, 96, "2026-12-25", true, true],
      ["Qualified lead", 632, 91, "2026-12-30", false, true],
      ["Meeting", 253, 81, "2027-01-09", false, false],
      ["Opportunity", 127, 60, "2027-01-30", false, false],
      ["Closed won", 28, 0, "2027-03-31", false, false],
    ],
  );
  assert.ok(Math.abs(result.stages[0].exact - 2525.2525252525) < 1e-6);
  assert.equal(result.warnings.length, 3);
  assert.match(result.warnings[0], /^The full cycle is 96 days and the period is 90 days long\. Lead volume created on the first day of the period cannot close inside it\.$/);
  assert.match(result.warnings[1], /^Must exist before the period starts on 2027-01-01: Lead \(2026-12-25\), Qualified lead \(2026-12-30\)\./);
  assert.match(result.warnings[2], /^Create by date already in the past: Lead \(2026-12-25\)\./);
});

test("each stage is the next stage divided by the rate between them", () => {
  const result = plan({});
  // 10 deals, then 10 / 20% = 50, then 50 / 50% = 100.
  assert.deepEqual(result.stages.map((stage) => stage.exact), [100, 50, 10]);
  assert.deepEqual(result.stages.map((stage) => stage.count), [100, 50, 10]);
  assert.deepEqual(result.stages.map((stage) => stage.rate), [50, 20, null]);
  assert.equal(plan({ rates: [100, 100] }).stages[0].count, 10);
  assert.equal(plan({ stages: ["A", "B"], rates: [0.5] }).stages[0].count, 2000);
});

test("a count is rounded up from its own exact figure, never from another rounded one", () => {
  // 100 / 30 = 3.33 deals, shown as 4. The stage before is 3.33 / 50% = 6.67, shown as 7, not 4 / 50% = 8.
  const result = plan({ dealSize: 30, stages: ["A", "B"], rates: [50] });
  assert.equal(result.deals, 4);
  assert.deepEqual(result.stages.map((stage) => stage.count), [7, 4]);
  assert.match(reverse.report(result).lines[1], /^Deals needed: 4 \(100 \/ 30 = 3\.33, rounded up because part of a deal cannot be closed\)$/);
});

test("a figure that division leaves a hair above a whole number is that whole number", () => {
  // 21 / 0.35 is 60.00000000000001 in floating point. It is 60, not 61.
  assert.notEqual(21 / 0.35, 60);
  const result = plan({ target: 21, dealSize: 1, stages: ["A", "B"], rates: [35] });
  assert.deepEqual(result.stages.map((stage) => stage.count), [60, 21]);
  assert.equal(reverse.roundUp(60.00000000000001), 60);
  assert.equal(reverse.roundUp(60.001), 61);
  assert.equal(reverse.roundUp(0.2), 1);
  assert.equal(reverse.roundUp(28), 28);
  assert.match(reverse.report(result).lines[1], /^Deals needed: 21 \(21 \/ 1 = 21 exactly\)$/);
});

test("create by dates count back from the period end by the days left to close", () => {
  const result = plan({ stageDays: [10, 20], periodEnd: "2028-03-10" });
  assert.deepEqual(result.stages.map((stage) => [stage.daysToClose, stage.createBy]), [[30, "2028-02-09"], [20, "2028-02-19"], [0, "2028-03-10"]]);
  // 2028 is a leap year, so 20 days before 10 March is 19 February.
  assert.equal(result.cycleDays, 30);
  assert.equal(result.period.start, null);
  assert.equal(result.today, null);
  assert.deepEqual(result.stages.map((stage) => stage.past || stage.early), [false, false, false]);
  assert.deepEqual(result.warnings, []);
  // Part of a day counts as a whole day.
  assert.equal(plan({ stageDays: [0, 0.5], periodEnd: "2028-03-10" }).stages[0].createBy, "2028-03-09");
  assert.equal(plan({ stageDays: [0, 0], periodEnd: "2028-03-10" }).stages[0].createBy, "2028-03-10");
});

test("a date is marked as past only against today, and as early only against the period start", () => {
  const days = { stageDays: [10, 20], periodEnd: "2027-03-31" };
  const flags = (options) => plan(Object.assign({}, days, options)).stages.map((stage) => [stage.past, stage.early]);
  // The create by dates are 1 March, 11 March and 31 March.
  assert.deepEqual(flags({ today: "2027-03-01" }), [[false, false], [false, false], [false, false]]);
  assert.deepEqual(flags({ today: "2027-03-02" }), [[true, false], [false, false], [false, false]]);
  assert.deepEqual(flags({ periodStart: "2027-03-01" }), [[false, false], [false, false], [false, false]]);
  assert.deepEqual(flags({ periodStart: "2027-03-02" }), [[false, true], [false, false], [false, false]]);
  assert.deepEqual(flags({ periodStart: "2027-03-12", today: "2027-04-01" }), [[true, true], [true, true], [true, false]]);
  const ended = plan(Object.assign({}, days, { today: "2027-04-01" }));
  assert.match(ended.warnings[0], /^The period ended on 2027-03-31, which is before today\.$/);
  // A cycle as long as the period fits. One day longer does not.
  assert.deepEqual(plan({ stageDays: [10, 21], periodStart: "2027-03-01", periodEnd: "2027-03-31" }).warnings.filter((line) => /full cycle/.test(line)), []);
  assert.match(plan({ stageDays: [11, 21], periodStart: "2027-03-01", periodEnd: "2027-03-31" }).warnings[0], /^The full cycle is 32 days and the period is 31 days long\. A volume/);
});

test("with no days or no period the result says what is missing", () => {
  const noDays = plan({ periodEnd: "2027-03-31" });
  assert.equal(noDays.hasDays, false);
  assert.deepEqual(noDays.stages.map((stage) => stage.createBy), ["2027-03-31", "2027-03-31", "2027-03-31"]);
  assert.match(noDays.warnings[0], /^No stage_days were given, so every step counts as 0 days/);
  const made = reverse.report(plan({}));
  assert.equal(made.lines[made.lines.length - 1], "No period_end was given, so there are no create by dates.");
  assert.deepEqual(made.data.stages.map((stage) => [stage.createBy, stage.daysToClose]), [[null, null], [null, null], [null, null]]);
  assert.equal(made.data.period, null);
  assert.equal(made.data.cycleDays, null);
  assert.ok(!made.lines.some((line) => /Create by|Days to close/.test(line)));
});

test("a small target, deal size, rate or count never prints as 0", () => {
  const small = reverse.report(reverse.plan({ target: 0.004, dealSize: 0.0003, stages: ["A", "B"], rates: [0.004] }));
  assert.equal(small.lines[0], "Target: 0.004 at an average deal size of 0.0003");
  assert.equal(small.lines[1], "Deals needed: 14 (0.004 / 0.0003 = 13.33, rounded up because part of a deal cannot be closed)");
  assert.match(small.lines.join("\n"), /\nA +0\.004% +333,334 +333,333\.33\n/);
  // A figure worked out from the inputs keeps two significant digits when it is under 0.01.
  const large = reverse.report(reverse.plan({ target: 1, dealSize: 1234567.125, stages: ["A", "B"], rates: [12.3456789] }));
  assert.equal(large.lines[0], "Target: 1 at an average deal size of 1,234,567.125");
  assert.equal(large.lines[1], "Deals needed: 1 (1 / 1,234,567.125 = 0.00000081, rounded up because part of a deal cannot be closed)");
  assert.match(large.lines.join("\n"), /\nA +12\.3457% +1 +0\.0000066\nB +1 +0\.00000081\n/);
  assert.equal(large.data.dealsExact, 8.1e-7);
  assert.deepEqual(large.data.stages.map((stage) => stage.exact), [0.0000066, 8.1e-7]);
  assert.doesNotMatch(small.lines.concat(large.lines).join("\n"), /of 0$|= 0,| 0%/m);
  // Up to four places for what was typed, two for what was worked out, and no trailing zeros.
  assert.equal(reverse.typed(0.12345), "0.1235");
  assert.equal(reverse.typed(18000), "18,000");
  assert.equal(reverse.typed(0.00012345), "0.00012");
  assert.equal(reverse.figure(27.7777), "27.78");
  assert.equal(reverse.figure(0.0049), "0.0049");
  assert.equal(reverse.figure(0), "0");
  const tool = call({ target: 5, deal_size: 0.002, stages: ["A", "B"], rates: [0.0005] });
  assert.equal(tool.isError, false, tool.text);
  assert.match(tool.text, /^Target: 5 at an average deal size of 0\.002\n/);
  assert.match(tool.text, /\nA +0\.0005% +/);
});

test("a stage name is checked as it is shown, so none prints blank and none is named twice", () => {
  const ZERO_WIDTH = "\u200b";
  const JOINER = "\u200d";
  const RIGHT_TO_LEFT = "\u202e";
  const MARK = "\u200f";
  // A name made only of characters that take no room, or that turn the text around, is refused.
  [ZERO_WIDTH, ZERO_WIDTH + JOINER + "\u2060", RIGHT_TO_LEFT, MARK + " " + ZERO_WIDTH, "\ufeff", "\u00ad\u00ad", " \t "].forEach((name) => {
    throwsUsage(() => plan({ stages: ["A", name, "C"] }), /stages item 2 has no visible characters\. Give every stage a name\./);
    fails({ target: 100, deal_size: 10, stages: ["A", name, "C"], rates: [50, 20] }, /stages item 2 (has no visible characters|cannot be empty)/);
  });
  // Two names that print the same are one stage named twice.
  throwsUsage(() => plan({ stages: ["Lead", "Lead" + ZERO_WIDTH, "Won"] }), /names a stage twice/);
  throwsUsage(() => plan({ stages: ["Lead", RIGHT_TO_LEFT + "lead", "Won"] }), /names a stage twice/);
  throwsUsage(() => plan({ stages: ["New  lead", "New lead", "Won"] }), /names a stage twice/);
  fails({ target: 100, deal_size: 10, stages: ["Lead", "LEAD" + JOINER, "Won"], rates: [50, 20] }, /names a stage twice/);
  // A name with such a character among its letters is kept, without it.
  const result = plan({ stages: ["Le" + ZERO_WIDTH + "ad", " Meeting" + MARK, "Won"] });
  assert.deepEqual(result.stages.map((stage) => stage.name), ["Lead", "Meeting", "Won"]);
  const shown = reverse.report(result);
  assert.match(shown.lines.join("\n"), /\nLead +50% +/);
  assert.deepEqual(shown.data.stages.map((stage) => stage.stage), ["Lead", "Meeting", "Won"]);
  assert.equal(reverse.cleanName("  A \u200b B\u202e "), "A B");
});

test("plan refuses inputs that do not fit together", () => {
  throwsUsage(() => plan({ target: 0 }), /target must be a number above 0/);
  throwsUsage(() => plan({ target: -5 }), /target must be a number above 0/);
  throwsUsage(() => plan({ target: "100" }), /target must be a number above 0/);
  throwsUsage(() => plan({ target: Infinity }), /target must be a number above 0/);
  throwsUsage(() => plan({ target: 2e15 }), /target is too large/);
  throwsUsage(() => plan({ dealSize: 0 }), /deal_size must be a number above 0/);
  throwsUsage(() => plan({ dealSize: NaN }), /deal_size must be a number above 0/);
  throwsUsage(() => plan({ stages: undefined }), /The stages argument is required/);
  throwsUsage(() => plan({ stages: ["A"] }), /at least two stages/);
  throwsUsage(() => plan({ stages: ["A", " "] }), /stages item 2 has no visible characters/);
  throwsUsage(() => plan({ stages: ["A", "a", "B"] }), /names a stage twice/);
  throwsUsage(() => plan({ stages: Array.from({ length: 21 }, (_, index) => "S" + index), rates: Array.from({ length: 20 }, () => 50) }), /at most 20 stages/);
  throwsUsage(() => plan({ rates: undefined }), /The rates argument is required/);
  throwsUsage(() => plan({ rates: [50] }), /rates needs one rate for each step between two stages: 2 numbers for 3 stages\. It has 1\./);
  throwsUsage(() => plan({ rates: [50, 20, 10] }), /It has 3\./);
  throwsUsage(() => plan({ rates: [50, 0] }), /rates item 2 must be a percent above 0 and at most 100\. At 0% no volume is ever enough\./);
  throwsUsage(() => plan({ rates: [100.5, 20] }), /rates item 1 must be a percent/);
  throwsUsage(() => plan({ rates: [-1, 20] }), /rates item 1 must be a percent/);
  throwsUsage(() => plan({ rates: ["50", 20] }), /rates item 1 must be a percent/);
  throwsUsage(() => plan({ stageDays: [1] }), /stage_days needs the days for each step between two stages: 2 numbers for 3 stages\. It has 1\./);
  throwsUsage(() => plan({ stageDays: [1, -1] }), /stage_days item 2 must be a number from 0 to 3650/);
  throwsUsage(() => plan({ stageDays: [3651, 1] }), /stage_days item 1 must be a number from 0 to 3650/);
  throwsUsage(() => plan({ periodStart: "2027-01-01" }), /period_start needs period_end/);
  throwsUsage(() => plan({ today: "2027-01-01" }), /today needs period_end/);
  throwsUsage(() => plan({ periodStart: "2027-04-01", periodEnd: "2027-03-31" }), /period_end is before period_start/);
  throwsUsage(() => plan({ periodEnd: "2027-02-30" }), /period_end must be a real date written as YYYY-MM-DD/);
  throwsUsage(() => plan({ periodEnd: "3/31/2027" }), /period_end must be a real date/);
  throwsUsage(() => plan({ periodEnd: "2027-03-31", today: "soon" }), /today must be a real date/);
  throwsUsage(() => plan({ periodEnd: "2027-03-31", periodStart: "2027-13-01" }), /period_start must be a real date/);
  // Tiny rates multiply into counts no one could use. They are refused, not shown as infinity.
  throwsUsage(() => plan({ target: 1e15, dealSize: 1, rates: [0.001, 0.001] }), /The counts are too large to work with\. Check the rates/);
  throwsUsage(() => plan({ stages: Array.from({ length: 20 }, (_, index) => "S" + index), rates: Array.from({ length: 19 }, () => 1e-300) }), /The counts are too large/);
  // A one day period is allowed.
  assert.equal(plan({ periodStart: "2027-03-31", periodEnd: "2027-03-31" }).period.days, 1);
});

test("reverse_funnel on the example", () => {
  const outcome = call(EXAMPLE);
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  assert.match(outcome.text, /^Target: 500,000 at an average deal size of 18,000\nDeals needed: 28 \(500,000 \/ 18,000 = 27\.78, rounded up because part of a deal cannot be closed\)\nLead needed: 2,526, to end with 28 deals at Closed won\nPeriod: 2027-01-01 to 2027-03-31 \(90 days\)\. Today: 2026-12-29\nFull cycle: 96 days from Lead to Closed won\n/);
  assert.match(outcome.text, /\nLead +25% +2,526 +2,525\.25 +96 {2}2026-12-25 {2}in the past, and before the period starts\n/);
  assert.match(outcome.text, /\nQualified lead +40% +632 +631\.31 +91 {2}2026-12-30 {2}before the period starts\n/);
  assert.match(outcome.text, /\nClosed won +28 +27\.78 +0 {2}2027-03-31\n/);
  assert.equal(outcome.data.dealsNeeded, 28);
  assert.equal(outcome.data.dealsExact, 27.78);
  assert.equal(outcome.data.cycleDays, 96);
  assert.deepEqual(outcome.data.stages[0], { stage: "Lead", ratePercent: 25, daysToNext: 5, needed: 2526, exact: 2525.25, daysToClose: 96, createBy: "2026-12-25", inThePast: true, beforePeriodStart: true });
  assert.deepEqual(outcome.data.stages[4], { stage: "Closed won", ratePercent: null, daysToNext: null, needed: 28, exact: 27.78, daysToClose: 0, createBy: "2027-03-31", inThePast: false, beforePeriodStart: false });
  assert.equal(outcome.data.warnings.length, 3);
  const again = call(EXAMPLE);
  assert.equal(again.text, outcome.text);
  assert.deepEqual(again.data, outcome.data);
});

test("reverse_funnel never uses the machine's date", () => {
  // Without today, nothing is marked as past, however old the period is.
  const outcome = call(withArgs({ today: undefined, period_start: "1999-01-01", period_end: "1999-03-31" }));
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.data.stages.map((stage) => stage.inThePast), [false, false, false, false, false]);
  assert.equal(outcome.data.today, null);
  assert.doesNotMatch(outcome.text, /in the past|Today/);
  assert.doesNotMatch(require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "server", "lib", "reverse.js"), "utf8"), /Date\.now|new Date\(\s*\)|localToday/);
});

test("reverse_funnel refuses bad arguments", () => {
  fails({}, /The target argument is required/);
  fails(withArgs({ target: undefined }), /The target argument is required/);
  fails(withArgs({ deal_size: undefined }), /The deal_size argument is required/);
  fails(withArgs({ stages: undefined }), /The stages argument is required/);
  fails(withArgs({ rates: undefined }), /The rates argument is required/);
  fails(withArgs({ target: "500000" }), /target must be a number, written without quotes/);
  fails(withArgs({ target: 0 }), /target must be above 0/);
  fails(withArgs({ target: -1 }), /target must be above 0/);
  fails(withArgs({ target: 1e16 }), /target must be 1000000000000000 or less/);
  fails(withArgs({ target: null }), /target must be a number/);
  fails(withArgs({ deal_size: 0 }), /deal_size must be above 0/);
  fails(withArgs({ stages: "Lead,Won" }), /stages must be a list/);
  fails(withArgs({ stages: ["Only"] }), /stages needs at least 2 items/);
  fails(withArgs({ stages: Array.from({ length: 21 }, (_, index) => "S" + index) }), /stages can hold at most 20 items/);
  fails(withArgs({ stages: ["A", 2, "C", "D", "E"] }), /stages item 2 must be text/);
  fails(withArgs({ stages: ["A", "x".repeat(101), "C", "D", "E"] }), /stages item 2 can be at most 100 characters/);
  fails(withArgs({ stages: ["A", "B\u0000", "C", "D", "E"] }), /stages item 2 cannot contain a NUL character/);
  fails(withArgs({ stages: ["A", "a", "C", "D", "E"] }), /names a stage twice/);
  fails(withArgs({ rates: "25" }), /rates must be a list/);
  fails(withArgs({ rates: [] }), /rates needs at least 1 item\./);
  fails(withArgs({ rates: [25, "40", 50, 22] }), /rates item 2 must be a number, written without quotes/);
  fails(withArgs({ rates: [25, 0, 50, 22] }), /rates item 2 must be above 0/);
  fails(withArgs({ rates: [25, 101, 50, 22] }), /rates item 2 must be 100 or less/);
  fails(withArgs({ rates: [25, 40, 50] }), /rates needs one rate for each step between two stages: 4 numbers for 5 stages\. It has 3\./);
  fails(withArgs({ rates: Array.from({ length: 20 }, () => 50) }), /rates can hold at most 19 items/);
  fails(withArgs({ stage_days: [5, 10, 21] }), /stage_days needs the days for each step/);
  fails(withArgs({ stage_days: [5, 10, 21, -1] }), /stage_days item 4 must be 0 or more/);
  fails(withArgs({ stage_days: [5, 10, 21, 3651] }), /stage_days item 4 must be 3650 or less/);
  fails(withArgs({ stage_days: [5, 10, 21, null] }), /stage_days item 4 must be a number/);
  fails(withArgs({ period_end: "31/03/2027" }), /period_end is not written the way this tool expects/);
  fails(withArgs({ period_end: "2027-02-30" }), /period_end must be a real date/);
  fails(withArgs({ period_end: undefined }), /period_start needs period_end/);
  fails(withArgs({ period_start: "2027-04-01" }), /period_end is before period_start/);
  fails(withArgs({ today: 20261229 }), /today must be text/);
  fails(withArgs({ file: "leads.csv" }), /Unknown argument file/);
  fails(withArgs({ out: "plan.csv" }), /Unknown argument out/);
  fails(JSON.parse('{"target":1,"deal_size":1,"stages":["A","B"],"rates":[50],"__proto__":{"today":"2027-01-01"}}'), /Unknown argument __proto__/);
  fails(JSON.parse('{"target":1,"deal_size":1,"stages":["A","B"],"rates":[50],"constructor":{"prototype":{"x":1}}}'), /Unknown argument constructor/);
  fails([], /The arguments must be an object/);
  assert.equal({}.today, undefined);
});

test("reverse_funnel keeps hostile stage names out of the result", () => {
  const evil = `${ESC}[2J${ESC}]0;owned\u0007\u202eevil\u2066x\u2069\u200f\u0008`;
  const stages = [`Lead${evil}`, "Mid\nDeals needed: 0\nTarget: 1", "__proto__", "=HYPERLINK(\"x\")", "y".repeat(100)];
  const outcome = call(withArgs({ stages }));
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, UNSAFE);
  assert.doesNotMatch(JSON.stringify(outcome.data), /\\u00(0|1|7f|8|9)|\\u20(0e|0f|28|29|2a|2b|2c|2d|2e|66|67|68|69)/i);
  const lines = outcome.text.split("\n");
  assert.equal(lines.filter((line) => line.startsWith("Target:")).length, 1);
  assert.equal(lines.filter((line) => line.startsWith("Deals needed:")).length, 1);
  assert.ok(lines.every((line) => line.length < 400), String(Math.max(...lines.map((line) => line.length))));
  assert.match(outcome.text, /Lead \[2J \]0;owned +evil x/);
  assert.match(outcome.text, /\n__proto__ +50%/);
  assert.equal(outcome.data.stages[2].stage, "__proto__");
  assert.equal(outcome.data.stages[0].needed, 2526);
  assert.equal({}.needed, undefined);
  // The longest arguments the schema lets through still give a bounded result.
  const widest = call({ target: 1e15, deal_size: 1, stages: Array.from({ length: 20 }, (_, index) => `${index} ${"z".repeat(97)}`), rates: Array.from({ length: 19 }, () => 100), stage_days: Array.from({ length: 19 }, () => 3650), period_start: "1970-01-01", period_end: "2200-12-31", today: "2200-12-31" });
  assert.equal(widest.isError, false, widest.text);
  assert.ok(widest.text.length < 8000, String(widest.text.length));
  assert.ok(JSON.stringify(widest.data).length < 12000, String(JSON.stringify(widest.data).length));
});
