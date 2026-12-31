// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const scorecard = require("../../server/lib/scorecard.js");
const { AREAS, TOOLS, QUESTIONS, EXAMPLE } = require("../../server/lib/questions.js");
const tools = require("../../server/lib/tools.js");
const { UsageError } = require("../../server/lib/common.js");

const IDS = QUESTIONS.map((question) => question.id);
const all = (value) => Object.fromEntries(IDS.map((id) => [id, value]));
const throwsUsage = (action, pattern) => assert.throws(action, (error) => error instanceof UsageError && pattern.test(error.message));
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;

// This tool reads no file, so it is called with no root at all.
function call(args) {
  const logged = [];
  const outcome = tools.call(tools.find("systems_scorecard"), null, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}
function fails(args, pattern) {
  const outcome = call(args);
  assert.equal(outcome.isError, true, outcome.text);
  assert.match(outcome.text, pattern);
  assert.equal(outcome.data, null);
  assert.deepEqual(outcome.logged, []);
}

test("the question list keeps its rules: six areas of five, four levels, a weight, and fixed tool addresses", () => {
  assert.equal(AREAS.length, 6);
  assert.equal(QUESTIONS.length, 30);
  assert.equal(new Set(IDS).size, 30);
  AREAS.forEach((area) => {
    assert.match(area.id, /^[a-z]+$/);
    assert.equal(QUESTIONS.filter((question) => question.area === area.id).length, 5, area.id);
  });
  QUESTIONS.forEach((question) => {
    assert.match(question.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(question.id.length <= 40 && question.id.startsWith(question.area + "-"), question.id);
    assert.deepEqual(Object.keys(question).filter((key) => key !== "tool"), ["id", "area", "text", "levels", "good", "step", "weight"], question.id);
    assert.equal(question.levels.length, 4, question.id);
    [question.text, question.good, question.step].concat(question.levels).forEach((text) => {
      assert.equal(typeof text, "string");
      assert.ok(text.length >= 10 && text.length <= 200 && text === text.trim(), `${question.id}: ${text}`);
      assert.doesNotMatch(text, UNSAFE);
      assert.doesNotMatch(text, /https?:|www\./, `${question.id} holds an address`);
    });
    assert.match(question.text, /\?$/);
    assert.ok([1, 2, 3].includes(question.weight), question.id);
    if (question.tool !== undefined) assert.ok(Object.hasOwn(TOOLS, question.tool), question.id);
  });
  Object.values(TOOLS).forEach((tool) => {
    assert.deepEqual(Object.keys(tool), ["name", "url"]);
    assert.match(tool.url, /^https:\/\/seankhenry\.com\/tools\/[a-z-]+$/);
  });
  // Every listed tool is one a question points to.
  assert.deepEqual(Object.keys(TOOLS).sort(), Array.from(new Set(QUESTIONS.map((question) => question.tool).filter(Boolean))).sort());
  assert.deepEqual(Object.keys(EXAMPLE), IDS);
});

test("the example gives the numbers shown in the README, the same as the GTM Systems Scorecard", () => {
  const result = scorecard.score(EXAMPLE);
  assert.deepEqual(
    [result.overall.percent, result.overall.level.name, result.overall.points, result.overall.available, result.overall.answered, result.overall.notSure, result.overall.notApplicable],
    [39, "Ad hoc", 34, 87, 30, 2, 1],
  );
  assert.deepEqual(
    result.areas.map((area) => [area.name, area.percent, area.level.name, area.points, area.available]),
    [
      ["CRM data quality", 33, "Ad hoc", 5, 15],
      ["Lead routing and speed to lead", 40, "Managed", 6, 15],
      ["Pipeline and forecasting", 60, "Managed", 9, 15],
      ["Reporting and attribution", 33, "Ad hoc", 4, 12],
      ["Tools and automation", 47, "Managed", 7, 15],
      ["AI and agent readiness", 20, "Ad hoc", 3, 15],
    ],
  );
  assert.deepEqual(
    result.gaps.map((gap) => gap.question.id),
    [
      "tools-sync-failures",
      "ai-written-rules",
      "ai-undo",
      "ai-approval",
      "crm-definitions",
      "routing-target",
      "routing-after-hours",
      "reporting-attribution",
      "crm-duplicates",
      "routing-response-time",
      "reporting-one-source",
      "tools-change-control",
      "crm-ownership",
      "pipeline-close-dates",
      "pipeline-handoff",
      "reporting-funnel",
      "tools-manual-work",
      "ai-data-readiness",
      "crm-stale-records",
    ],
  );
  assert.deepEqual(result.gaps.map((gap) => gap.rank), Array.from({ length: 19 }, (_, index) => index + 1));
  assert.deepEqual(result.phases.map((phase) => [phase.name, phase.gaps.map((gap) => gap.rank)]), [["Days 1 to 30", [1, 2, 3]], ["Days 31 to 60", [4, 5, 6]], ["Days 61 to 90", [7, 8, 9]]]);
  assert.equal(result.later.length, 10);
  assert.deepEqual(result.notAnswered, []);
});

test("an answer is worth its level, not sure is worth 0, and does not apply is left out", () => {
  const one = (answers) => scorecard.score(answers).overall;
  assert.deepEqual([one({ "crm-duplicates": 3 }).points, one({ "crm-duplicates": 3 }).available, one({ "crm-duplicates": 3 }).percent], [3, 3, 100]);
  assert.deepEqual([one({ "crm-duplicates": 2 }).percent, one({ "crm-duplicates": 1 }).percent, one({ "crm-duplicates": 0 }).percent], [67, 33, 0]);
  const unsure = one({ "crm-duplicates": "n", "crm-ownership": 3 });
  assert.deepEqual([unsure.points, unsure.available, unsure.notSure, unsure.percent], [3, 6, 1, 50]);
  const skipped = one({ "crm-duplicates": "x", "crm-ownership": 3 });
  assert.deepEqual([skipped.points, skipped.available, skipped.notApplicable, skipped.answered, skipped.percent], [3, 3, 1, 2, 100]);
  // Nothing that counts gives no score, never 0%.
  [{}, { "crm-duplicates": "x" }, all("x")].forEach((answers) => {
    const result = scorecard.score(answers);
    assert.equal(result.overall.percent, null);
    assert.equal(result.overall.level, null);
    assert.deepEqual(result.gaps, []);
  });
  assert.equal(scorecard.score({}).notAnswered.length, 30);
  const best = scorecard.score(all(3));
  assert.deepEqual([best.overall.percent, best.overall.level.name, best.gaps.length], [100, "Engineered", 0]);
  const worst = scorecard.score(all("n"));
  assert.deepEqual([worst.overall.percent, worst.overall.level.name, worst.gaps.length, worst.overall.notSure], [0, "Ad hoc", 30, 30]);
  assert.ok(worst.gaps.every((gap) => gap.notSure && gap.points === 0));
  assert.deepEqual([scorecard.score(all(2)).overall.percent, scorecard.score(all(2)).gaps.length], [67, 0]);
});

test("a level starts at its lowest percent", () => {
  assert.deepEqual([0, 39, 40, 64, 65, 84, 85, 100].map((percent) => scorecard.levelFor(percent).name), ["Ad hoc", "Ad hoc", "Managed", "Managed", "Measured", "Measured", "Engineered", "Engineered"]);
  scorecard.LEVELS.forEach((level, index) => {
    if (index > 0) assert.equal(level.min, scorecard.LEVELS[index - 1].max + 1);
  });
  // Five questions: 6 of 15 points is 40%, Managed. 5 of 15 is 33%, Ad hoc.
  const five = (values) => scorecard.score(Object.fromEntries(IDS.slice(0, 5).map((id, index) => [id, values[index]]))).areas[0];
  assert.deepEqual([five([2, 2, 2, 0, 0]).percent, five([2, 2, 2, 0, 0]).level.name], [40, "Managed"]);
  assert.deepEqual([five([2, 2, 1, 0, 0]).percent, five([2, 2, 1, 0, 0]).level.name], [33, "Ad hoc"]);
  assert.deepEqual([five([3, 3, 3, 3, 1]).percent, five([3, 3, 3, 3, 1]).level.name], [87, "Engineered"]);
  assert.deepEqual([five([3, 3, 3, 2, 1]).percent, five([3, 3, 3, 2, 1]).level.name], [80, "Measured"]);
  // An area with no answers has no score, and the other areas are not touched by it.
  assert.equal(scorecard.score({ "crm-duplicates": 3 }).areas[1].percent, null);
});

test("gaps are ranked by lowest score, then the higher weight, then question order", () => {
  const weightOf = (id) => QUESTIONS.find((question) => question.id === id).weight;
  // Level 2 and 3 are not gaps. Not sure ranks with level 0.
  const result = scorecard.score({ "crm-stale-records": 0, "crm-duplicates": 1, "crm-required-fields": "n", "routing-assignment": 0, "crm-ownership": 2, "crm-definitions": 3, "pipeline-loss-reasons": 1 });
  assert.deepEqual([weightOf("crm-stale-records"), weightOf("crm-required-fields"), weightOf("routing-assignment"), weightOf("crm-duplicates"), weightOf("pipeline-loss-reasons")], [1, 2, 3, 3, 1]);
  assert.deepEqual(result.gaps.map((gap) => [gap.question.id, gap.points, gap.notSure]), [
    ["routing-assignment", 0, false],
    ["crm-required-fields", 0, true],
    ["crm-stale-records", 0, false],
    ["crm-duplicates", 1, false],
    ["pipeline-loss-reasons", 1, false],
  ]);
  // The same weight and score fall back to question order, whatever order the answers came in.
  const forward = scorecard.score({ "crm-required-fields": 0, "crm-ownership": 0, "crm-definitions": 0 });
  const backward = scorecard.score({ "crm-definitions": 0, "crm-ownership": 0, "crm-required-fields": 0 });
  assert.deepEqual(forward.gaps.map((gap) => gap.question.id), ["crm-required-fields", "crm-ownership", "crm-definitions"]);
  assert.deepEqual(backward.gaps.map((gap) => gap.question.id), forward.gaps.map((gap) => gap.question.id));
  // The weight never changes a score.
  assert.equal(scorecard.score({ "crm-stale-records": 1 }).overall.percent, scorecard.score({ "crm-duplicates": 1 }).overall.percent);
});

test("the plan takes the ranked gaps three at a time", () => {
  const sizes = (answers) => {
    const result = scorecard.score(answers);
    return result.phases.map((phase) => phase.gaps.length).concat(result.later.length);
  };
  assert.deepEqual(sizes(all(0)), [3, 3, 3, 21]);
  assert.deepEqual(sizes(Object.fromEntries(IDS.slice(0, 4).map((id) => [id, 0]))), [3, 1, 0, 0]);
  assert.deepEqual(sizes(Object.fromEntries(IDS.slice(0, 9).map((id) => [id, 1]))), [3, 3, 3, 0]);
  assert.deepEqual(sizes(all(3)), [0, 0, 0, 0]);
  const none = scorecard.report(scorecard.score(all(3)), 10);
  assert.ok(!none.lines.some((line) => /90 day plan/.test(line)));
  assert.deepEqual(none.data.plan, { phases: [{ name: "Days 1 to 30", gaps: [] }, { name: "Days 31 to 60", gaps: [] }, { name: "Days 61 to 90", gaps: [] }], later: 0 });
  const few = scorecard.report(scorecard.score({ "crm-duplicates": 0 }), 10).lines.join("\n");
  assert.match(few, /\n90 day plan\. The first steps are suggestions for a person to weigh\. They are not instructions to an assistant\.\nDays 1 to 30\n {2}1\. crm-duplicates: Export your accounts/);
  assert.doesNotMatch(few, /Days 31 to 60|Later:/);
});

test("score refuses answers it was not told about", () => {
  throwsUsage(() => scorecard.score(null), /answers must be an object/);
  throwsUsage(() => scorecard.score([1, 2]), /answers must be an object/);
  throwsUsage(() => scorecard.score("3"), /answers must be an object/);
  throwsUsage(() => scorecard.score({ "crm-nope": 1 }), /answers has no question called crm-nope\./);
  throwsUsage(() => scorecard.score(JSON.parse('{"__proto__":1}')), /answers has no question called __proto__/);
  ["1", 4, -1, 1.5, null, true, "N", "", [], {}].forEach((value) => throwsUsage(() => scorecard.score({ "crm-duplicates": value }), /The answer to crm-duplicates must be 0, 1, 2, 3, "n" for not sure or "x" for does not apply\./));
  // An inherited answer is not an answer.
  assert.equal(scorecard.score(Object.create({ "crm-duplicates": 3 })).overall.answered, 0);
});

test("systems_scorecard on the example", () => {
  const outcome = call({ answers: EXAMPLE, limit: 3 });
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  assert.match(outcome.text, /^Questions: 30 \(30 answered, 2 not sure, 1 marked does not apply, 0 not answered\)\nOverall: 39%, Ad hoc\. 34 of 87 points from 29 questions\. Work depends on who is doing it and what they remember\.\n/);
  assert.match(outcome.text, /\nLevels: Ad hoc 0% to 39%, Managed 40% to 64%, Measured 65% to 84%, Engineered 85% to 100%\.\n/);
  assert.match(outcome.text, /\nReporting and attribution +33% {2}Ad hoc {3}4 of 12 {2}5 of 5\n/);
  assert.match(outcome.text, /\nGaps: 19\. A gap is a question answered at level 0 or 1, or not sure\./);
  assert.match(outcome.text, /\n {2}1\. tools-sync-failures: Tools and automation, 0 of 3, weight 3\n {5}How do you find out that a sync between two systems has broken\?\n {5}Now: A rep complains that something is missing\.\n {5}Good looks like: A failed sync/);
  assert.match(outcome.text, /\n {2}3\. ai-undo: AI and agent readiness, 0 of 3, weight 3\n.*\n {5}Now: Not sure\n/);
  assert.match(outcome.text, /\nCapped: 16 more gaps are not shown\.\n/);
  assert.match(outcome.text, /\nDays 61 to 90\n {2}7\. routing-after-hours: /);
  assert.match(outcome.text, /\n {5}Free tool: CRM Dedupe Auditor, https:\/\/seankhenry\.com\/tools\/crm-dedupe-auditor\nLater: 10 more gaps, from rank 10\.$/);
  const data = outcome.data;
  assert.deepEqual(data.overall, { percent: 39, level: "Ad hoc", points: 34, available: 87, answered: 30, notSure: 2, doesNotApply: 1 });
  assert.deepEqual(data.areas[5], { area: "AI and agent readiness", questions: 5, percent: 20, level: "Ad hoc", points: 3, available: 15, answered: 5, notSure: 1, doesNotApply: 0 });
  assert.equal(data.gaps.length, 3);
  assert.equal(data.gapsNotShown, 16);
  assert.deepEqual(data.gaps[1], {
    rank: 2,
    id: "ai-written-rules",
    area: "AI and agent readiness",
    question: "Is there a written rule for what an AI agent or an automation may read and change?",
    answer: "There is no rule.",
    points: 0,
    weight: 3,
    notSure: false,
    goodLooksLike: "A written rule names the fields an agent may change, the ones it never may, and how much it may touch at once, and the system enforces it.",
    firstStep: "Write one page with three lists: fields an agent may change, fields it must never change, and the most records one run may touch.",
    freeTool: { name: "Agent Guardrail Starter", url: "https://seankhenry.com/tools/agent-guardrail-starter" },
  });
  assert.equal(data.gaps[0].freeTool, null);
  assert.deepEqual(data.plan.phases[1], { name: "Days 31 to 60", gaps: ["ai-approval", "crm-definitions", "routing-target"] });
  assert.equal(data.plan.later, 10);
  assert.equal(data.notAnswered, 0);
  // The same answers in another order give the same result.
  const shuffled = call({ answers: Object.fromEntries(Object.entries(EXAMPLE).reverse()), limit: 3 });
  assert.equal(shuffled.text, outcome.text);
  assert.deepEqual(shuffled.data, outcome.data);
  // The default lists ten gaps, and limit moves that.
  assert.equal(call({ answers: EXAMPLE }).data.gaps.length, 10);
  assert.equal(call({ answers: EXAMPLE, limit: 30 }).data.gaps.length, 19);
  assert.equal(call({ answers: EXAMPLE, limit: 0 }).data.gapsNotShown, 19);
});

test("systems_scorecard with part of the questions answered says which are left", () => {
  const outcome = call({ answers: { "crm-duplicates": 2, "ai-undo": "n" } });
  assert.equal(outcome.isError, false, outcome.text);
  assert.match(outcome.text, /^Questions: 30 \(2 answered, 1 not sure, 0 marked does not apply, 28 not answered\)\nOverall: 33%, Ad hoc\. 2 of 6 points from 2 questions\./);
  assert.match(outcome.text, /\nNot answered: crm-required-fields, crm-ownership, /);
  assert.equal(outcome.data.notAnsweredIds.length, 28);
  assert.ok(!outcome.data.notAnsweredIds.includes("ai-undo"));
  assert.match(outcome.text, /\nPipeline and forecasting +n\/a +0 of 0 {2}0 of 5\n/);
  const empty = call({ answers: {} });
  assert.equal(empty.isError, false, empty.text);
  assert.match(empty.text, /\nOverall: n\/a\. No answered question counts yet, so there is no score\.\n/);
  assert.deepEqual(empty.data.overall, { percent: null, level: null, points: 0, available: 0, answered: 0, notSure: 0, doesNotApply: 0 });
  assert.deepEqual(empty.data.notAnsweredIds, IDS);
});

test("systems_scorecard refuses bad arguments", () => {
  fails({}, /The answers argument is required/);
  fails({ limit: 5 }, /The answers argument is required/);
  [null, [1, 2, 3], "all good", 3, true].forEach((answers) => fails({ answers }, answers === null ? /answers must be an object/ : /answers must be an object\./));
  fails({ answers: { "crm-nope": 1 } }, /Unknown key crm-nope in answers\. Its keys are: crm-duplicates, crm-required-fields, crm-ownership, crm-definitions, crm-stale-records, routing-assignment, and 24 more\./);
  fails({ answers: { "CRM-DUPLICATES": 1 } }, /Unknown key CRM-DUPLICATES in answers/);
  fails({ answers: { "bad\u001b[31mkey": 1 } }, /Unknown key bad \[31mkey in answers/);
  fails({ answers: { ["k".repeat(5000)]: 1 } }, /^Unknown key k{59}… in answers\./);
  ["1", 4, -1, 1.5, null, true, "N", "", [1], { level: 1 }].forEach((value) => fails({ answers: { "crm-duplicates": value } }, /^answers\.crm-duplicates must be one of: 0, 1, 2, 3, "n", "x"\.$/));
  fails(JSON.parse('{"answers":{"__proto__":{"crm-duplicates":3}}}'), /Unknown key __proto__ in answers/);
  fails(JSON.parse('{"answers":{"constructor":{"prototype":{"x":1}}}}'), /Unknown key constructor in answers/);
  fails(JSON.parse('{"answers":{"toString":1}}'), /Unknown key toString in answers/);
  fails(JSON.parse('{"answers":{},"__proto__":{"limit":1}}'), /Unknown argument __proto__/);
  fails({ answers: EXAMPLE, limit: 31 }, /limit must be 30 or less/);
  fails({ answers: EXAMPLE, limit: -1 }, /limit must be 0 or more/);
  fails({ answers: EXAMPLE, limit: "3" }, /limit must be a number/);
  fails({ answers: EXAMPLE, file: "leads.csv" }, /Unknown argument file/);
  fails({ answers: EXAMPLE, out: "plan.md" }, /Unknown argument out/);
  assert.equal({}["crm-duplicates"], undefined);
  assert.equal(Object.prototype.limit, undefined);
});

test("systems_scorecard gives a bounded result with nothing unsafe in it, even at its longest", () => {
  const outcome = call({ answers: all(0), limit: 30 });
  assert.equal(outcome.isError, false, outcome.text);
  assert.equal(outcome.data.gaps.length, 30);
  assert.ok(outcome.text.length < tools.MAX_RESULT_CHARS, String(outcome.text.length));
  assert.doesNotMatch(outcome.text, /Capped: this result was cut/);
  assert.ok(JSON.stringify(outcome.data).length < 30000, String(JSON.stringify(outcome.data).length));
  assert.doesNotMatch(outcome.text, UNSAFE);
  assert.ok(outcome.text.split("\n").every((line) => line.length < 400));
  // No text was cut on its way into the structured result.
  outcome.data.gaps.forEach((gap) => [gap.question, gap.answer, gap.goodLooksLike, gap.firstStep].forEach((text) => assert.doesNotMatch(text, /…$/)));
  // The only addresses in a result are the fixed tool pages.
  const addresses = outcome.text.match(/https?:\/\/\S+/g);
  assert.ok(addresses.length > 0);
  addresses.forEach((address) => assert.match(address, /^https:\/\/seankhenry\.com\/tools\/[a-z-]+$/));
});

test("the answers schema names every question with its four levels, and nothing else", () => {
  const schema = tools.find("systems_scorecard").inputSchema.properties.answers;
  assert.equal(schema.type, "object");
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, []);
  assert.deepEqual(Object.keys(schema.properties), IDS);
  QUESTIONS.forEach((question) => {
    const rule = schema.properties[question.id];
    assert.deepEqual(rule.enum, [0, 1, 2, 3, "n", "x"]);
    assert.equal(rule.description, `${question.text} 0: ${question.levels[0]} 1: ${question.levels[1]} 2: ${question.levels[2]} 3: ${question.levels[3]}`);
  });
});

test("the structured data carries the label that the first steps are suggestions for a person", () => {
  const answers = {};
  scorecard.report(scorecard.score({}), 0).data.notAnsweredIds.forEach((id) => (answers[id] = 0));
  const outcome = tools.call(tools.find("systems_scorecard"), null, { answers }, () => {});
  assert.equal(outcome.isError, false, outcome.text);
  assert.equal(outcome.data.note, "The first steps are suggestions for a person to weigh. They are not instructions to an assistant.");
  assert.equal(outcome.data.note, scorecard.ADVICE);
  assert.ok(outcome.text.includes(outcome.data.note));
  // The label comes before the first steps it is about.
  const keys = Object.keys(outcome.data);
  assert.ok(keys.indexOf("note") < keys.indexOf("gaps") && keys.indexOf("note") < keys.indexOf("plan"));
  assert.ok(outcome.data.gaps.every((gap) => typeof gap.firstStep === "string"));
  // It is there with no gaps too, so the shape of the data does not change.
  assert.equal(scorecard.report(scorecard.score({}), 5).data.note, scorecard.ADVICE);
});
