// Ported from the tests of GTM Agent Skills 0.6.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, score, readAnswer, levelFor, percentOf, isGap, LEVELS, ADVICE } = require("../../skills/gtm-systems-scorecard/scripts/scorecard.js");
const { AREAS, TOOLS, QUESTIONS } = require("../../skills/gtm-systems-scorecard/scripts/questions.js");
const csv = require("../../skills/gtm-systems-scorecard/scripts/csv.js");

const folder = path.join(__dirname, "..", "..", "skills", "gtm-systems-scorecard");
const script = path.join(folder, "scripts", "scorecard.js");
const sample = path.join(folder, "sample", "answers.csv");
const blank = path.join(folder, "sample", "blank-answers.csv");

function scorecard(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-scorecard-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "answers.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(scorecard(...argv, "--json").out);
// An answers file from a list with one answer for each question, in order.
const answersFile = (t, answers) => fileWith(t, "Question ID,Answer\n" + QUESTIONS.map((question, index) => `${question.id},${answers[index] === null || answers[index] === undefined ? "" : answers[index]}`).join("\n") + "\n");
// The made-up company of the GTM Systems Scorecard's "Load an example" button.
const EXAMPLE = [1, 2, 1, 0, 1, 3, 1, 0, 0, 2, 2, 1, 2, 3, 1, 1, 2, "n", 1, "x", 3, 0, 1, 1, 2, 0, "n", 1, 0, 2];

test("the sample scores 39%, Ad hoc, the same as the GTM Systems Scorecard's example", () => {
  const result = scorecard(sample, "--company", "Larkspur Freight (made-up example)");
  assert.equal(result.code, 0);
  assert.match(result.out, /^GTM Systems Scorecard: Larkspur Freight \(made-up example\)$/m);
  assert.match(result.out, /This is a self-assessment built from the answers given\. It is not a benchmark against other companies\./);
  assert.match(result.out, /Columns used: Question ID \(question\), Answer \(answer\), Notes \(notes\)/);
  assert.match(result.out, /^Questions answered: 30 of 30 \(2 not sure, 1 does not apply\)$/m);
  assert.match(result.out, /^Overall score: 39%, Ad hoc \(34 of 87 points\)$/m);
  assert.match(result.out, /^CRM data quality\s+33%\s+Ad hoc\s+5 of 5$/m);
  assert.match(result.out, /^Lead routing and speed to lead\s+40%\s+Managed\s+5 of 5$/m);
  assert.match(result.out, /^Pipeline and forecasting\s+60%\s+Managed\s+5 of 5$/m);
  assert.match(result.out, /^Reporting and attribution\s+33%\s+Ad hoc\s+5 of 5$/m);
  assert.match(result.out, /^Tools and automation\s+47%\s+Managed\s+5 of 5$/m);
  assert.match(result.out, /^AI and agent readiness\s+20%\s+Ad hoc\s+5 of 5$/m);
  assert.match(result.out, /^Gaps: 19\. A gap is a question answered 0 or 1, or not sure\.$/m);
  assert.match(result.out, /^Days 1 to 30\n1\. How do you find out that a sync between two systems has broken\? \(Tools and automation\)\n   Now: A rep complains that something is missing\.$/m);
  assert.match(result.out, /^3\. Can a change made by an agent or a bulk automation be undone\? \(AI and agent readiness\)\n   Now: Not sure$/m);
  assert.match(result.out, /^   Free tool: Agent Guardrail Starter, https:\/\/seankhenry\.com\/tools\/agent-guardrail-starter$/m);
  assert.match(result.out, /^Days 31 to 60\n4\. /m);
  assert.match(result.out, /^Days 61 to 90\n7\. /m);
  assert.match(result.out, /^After day 90\n10\. Do you know how long a new lead waits for a first response\?/m);
  assert.match(result.out, /^19\. What happens to records nobody has touched in a long time\? \(CRM data quality\)\. First step: /m);
  assert.match(result.out, /^Already strong: 3 questions at the top level$/m);
  assert.match(result.out, /^The levels: Ad hoc 0% to 39%, Managed 40% to 64%, Measured 65% to 84%, Engineered 85% to 100%$/m);
});

test("the sample answers are the example's, and the gaps come out in its order", () => {
  const rows = csv.parse(fs.readFileSync(sample, "utf8")).rows;
  assert.deepEqual(rows.map((row) => row[0]), QUESTIONS.map((question) => question.id));
  assert.deepEqual(rows.map((row) => row[1]), EXAMPLE.map(String));
  const result = json(sample);
  assert.deepEqual(result.overall, { percent: 39, level: "Ad hoc", points: 34, available: 87, answered: 30, total: 30, notSure: 2, notApplicable: 1 });
  assert.deepEqual(result.areas.map((area) => [area.percent, area.points, area.available]), [[33, 5, 15], [40, 6, 15], [60, 9, 15], [33, 4, 12], [47, 7, 15], [20, 3, 15]]);
  assert.deepEqual(
    result.gaps.map((gap) => gap.id),
    [
      "tools-sync-failures", "ai-written-rules", "ai-undo", "ai-approval", "crm-definitions", "routing-target", "routing-after-hours", "reporting-attribution", "crm-duplicates", "routing-response-time",
      "reporting-one-source", "tools-change-control", "crm-ownership", "pipeline-close-dates", "pipeline-handoff", "reporting-funnel", "tools-manual-work", "ai-data-readiness", "crm-stale-records",
    ],
  );
  assert.deepEqual(result.gaps.map((gap) => gap.rank), Array.from({ length: 19 }, (unused, index) => index + 1));
  assert.deepEqual(result.plan.phases, [{ name: "Days 1 to 30", ranks: [1, 2, 3] }, { name: "Days 31 to 60", ranks: [4, 5, 6] }, { name: "Days 61 to 90", ranks: [7, 8, 9] }]);
  assert.deepEqual(result.plan.later, { name: "After day 90", ranks: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19] });
  assert.deepEqual(result.strong.map((item) => item.id), ["routing-assignment", "pipeline-loss-reasons", "tools-inventory"]);
  assert.deepEqual(result.gaps[2].freeTool, { name: "Agent Guardrail Starter", url: "https://seankhenry.com/tools/agent-guardrail-starter" });
  assert.equal(result.gaps[4].freeTool, null);
  assert.deepEqual(result.notAnswered, []);
});

test("the question data is whole: six areas of five questions, four statements each", () => {
  assert.equal(QUESTIONS.length, 30);
  assert.equal(AREAS.length, 6);
  assert.equal(new Set(QUESTIONS.map((question) => question.id)).size, 30);
  AREAS.forEach((area) => assert.equal(QUESTIONS.filter((question) => question.area === area.id).length, 5, area.name));
  // The questions of an area sit together, in the order of the areas.
  assert.deepEqual(QUESTIONS.map((question) => question.area), AREAS.flatMap((area) => Array(5).fill(area.id)));
  QUESTIONS.forEach((question) => {
    assert.match(question.id, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.deepEqual(Object.keys(question).filter((key) => key !== "tool"), ["id", "area", "text", "levels", "good", "step", "weight"]);
    assert.equal(question.levels.length, 4, question.id);
    [question.text, question.good, question.step].concat(question.levels).forEach((text) => {
      assert.equal(typeof text, "string");
      assert.ok(text.length >= 10 && text.length <= 300 && text === text.trim(), `${question.id}: ${text}`);
    });
    assert.match(question.text, /\?$/);
    assert.ok([1, 2, 3].includes(question.weight), question.id);
    if (question.tool !== undefined) assert.ok(Object.hasOwn(TOOLS, question.tool), question.id);
  });
  Object.values(TOOLS).forEach((tool) => assert.match(tool.url, /^https:\/\/seankhenry\.com\/tools\/[a-z-]+$/));
  // The blank answers file that the skill hands out lists the same questions, with no answer.
  const table = csv.parse(fs.readFileSync(blank, "utf8"));
  assert.deepEqual(table.headers, ["Question ID", "Area", "Question", "Answer", "Notes"]);
  const areaName = new Map(AREAS.map((area) => [area.id, area.name]));
  assert.deepEqual(table.rows, QUESTIONS.map((question) => [question.id, areaName.get(question.area), question.text, "", ""]));
});

test("a score is points earned out of points available, as a whole percent", (t) => {
  const all = (value) => QUESTIONS.map(() => value);
  assert.deepEqual([score(all(3)).overall.percent, score(all(3)).overall.level, score(all(3)).gaps.length, score(all(3)).strong.length], [100, "Engineered", 0, 30]);
  assert.deepEqual([score(all(0)).overall.percent, score(all(0)).overall.level, score(all(0)).gaps.length], [0, "Ad hoc", 30]);
  assert.deepEqual([score(all(2)).overall.percent, score(all(2)).overall.level, score(all(2)).gaps.length], [67, "Measured", 0]);
  assert.deepEqual([score(all(1)).overall.percent, score(all(1)).overall.level, score(all(1)).gaps.length], [33, "Ad hoc", 30]);
  // Not sure is worth 0 of 3. Does not apply and no answer are left out of the math.
  const unsure = score(all("n")).overall;
  assert.deepEqual([unsure.percent, unsure.points, unsure.available, unsure.notSure, unsure.answered], [0, 0, 90, 30, 30]);
  const none = score(all("x")).overall;
  assert.deepEqual([none.percent, none.level, none.available, none.notApplicable, none.answered], [null, null, 0, 30, 30]);
  const empty = score([]).overall;
  assert.deepEqual([empty.percent, empty.answered, empty.available], [null, 0, 0]);
  // Anything that is not a valid answer counts as not answered.
  assert.equal(score(all("3")).overall.answered, 0);
  assert.equal(score(all(4)).overall.answered, 0);
  assert.equal(score("no").overall.answered, 0);
  const mixed = score([3, "x", null, "n", 1]);
  assert.deepEqual([mixed.overall.points, mixed.overall.available, mixed.overall.percent, mixed.overall.answered], [4, 9, 44, 4]);
  assert.deepEqual([mixed.areas[0].percent, mixed.areas[0].level, mixed.areas[1].percent, mixed.areas[1].level], [44, "Managed", null, null]);
  assert.equal(percentOf(1, 3), 33);
  assert.equal(percentOf(2, 3), 67);
  assert.equal(percentOf(0, 0), null);
  const file = answersFile(t, all("x"));
  const text = scorecard(file).out;
  assert.match(text, /^Overall score: No score yet$/m);
  assert.match(text, /^CRM data quality\s+No score yet\s+5 of 5$/m);
  assert.match(text, /^Gaps: none yet\./m);
});

test("the four levels start at 0, 40, 65 and 85 percent", () => {
  assert.deepEqual(LEVELS.map((level) => [level.name, level.min, level.max]), [["Ad hoc", 0, 39], ["Managed", 40, 64], ["Measured", 65, 84], ["Engineered", 85, 100]]);
  [[0, "Ad hoc"], [39, "Ad hoc"], [40, "Managed"], [64, "Managed"], [65, "Measured"], [84, "Measured"], [85, "Engineered"], [100, "Engineered"]].forEach(([percent, name]) => assert.equal(levelFor(percent).name, name, String(percent)));
  // 12 of 30 points is 40%, the first Managed score. 35 of 90 is 39%, the last Ad hoc one.
  const twelve = QUESTIONS.map((question, index) => (index < 10 ? (index < 4 ? 3 : 0) : "x"));
  assert.deepEqual([score(twelve).overall.points, score(twelve).overall.available, score(twelve).overall.percent, score(twelve).overall.level], [12, 30, 40, "Managed"]);
  const thirtyFive = QUESTIONS.map((question, index) => (index < 11 ? 3 : index === 11 ? 2 : 0));
  assert.deepEqual([score(thirtyFive).overall.points, score(thirtyFive).overall.percent, score(thirtyFive).overall.level], [35, 39, "Ad hoc"]);
});

test("gaps are ranked by lowest score, then impact weight, then question order", () => {
  assert.deepEqual([0, 1, "n", 2, 3, "x", null].map(isGap), [true, true, true, false, false, false, false]);
  const answers = QUESTIONS.map(() => 3);
  const at = (id) => QUESTIONS.findIndex((question) => question.id === id);
  // crm-stale-records has weight 1, crm-ownership 2 and crm-duplicates 3.
  answers[at("crm-stale-records")] = 0;
  answers[at("crm-ownership")] = 0;
  answers[at("crm-duplicates")] = 1;
  answers[at("routing-assignment")] = "n";
  answers[at("ai-undo")] = 1;
  answers[at("tools-inventory")] = 2;
  const result = score(answers);
  assert.deepEqual(result.gaps.map((gap) => [gap.question.id, gap.points, gap.question.weight]), [["routing-assignment", 0, 3], ["crm-ownership", 0, 2], ["crm-stale-records", 0, 1], ["crm-duplicates", 1, 3], ["ai-undo", 1, 3]]);
  assert.deepEqual(result.gaps.map((gap) => gap.when), ["Days 1 to 30", "Days 1 to 30", "Days 1 to 30", "Days 31 to 60", "Days 31 to 60"]);
  // The weight never changes a score.
  assert.equal(result.overall.points, 24 * 3 + 2 + 1 + 1);
  const every = score(QUESTIONS.map(() => 0)).gaps;
  assert.deepEqual(every.map((gap) => gap.when).filter((when, index, list) => list.indexOf(when) === index), ["Days 1 to 30", "Days 31 to 60", "Days 61 to 90", "After day 90"]);
  assert.equal(every.filter((gap) => gap.when === "After day 90").length, 21);
  for (let i = 1; i < every.length; i++) assert.ok(every[i - 1].question.weight >= every[i].question.weight);
});

test("an answer is 0 to 3, n or x, in a few spellings, and anything else is reported", (t) => {
  assert.deepEqual(["0", " 1 ", "2", "3", "n", "N", "Not sure", "unsure", "x", "X", "Does not apply", "n/a", ""].map(readAnswer), [0, 1, 2, 3, "n", "n", "n", "n", "x", "x", "x", "x", null]);
  assert.deepEqual(["4", "-1", "yes", "1.5", "three", "0 1"].map(readAnswer), [undefined, undefined, undefined, undefined, undefined, undefined]);
  const file = fileWith(
    t,
    "Question ID,Answer,Notes\n" +
      "crm-duplicates,3,\n" +
      "CRM-Ownership, n ,\n" +
      "crm-definitions,yes,\n" +
      "crm-stale-records,,\n" +
      "crm-duplicates,0,second time\n" +
      "not-a-question,2,\n" +
      ",1,\n" +
      "ai-undo,X,\n",
  );
  const result = json(file);
  assert.deepEqual(result.overall, { percent: 50, level: "Managed", points: 3, available: 6, answered: 3, total: 30, notSure: 1, notApplicable: 1 });
  assert.deepEqual(result.answersNotRead, [{ row: 4, question: "crm-definitions", value: "yes" }]);
  assert.deepEqual(result.rowsThatNameNoQuestion, { rows: 2, list: [{ row: 7, value: "not-a-question" }, { row: 8, value: "" }] });
  assert.equal(result.repeatedRows, 1);
  assert.equal(result.notAnswered.length, 27);
  // Not answered covers a blank answer, an answer that was not read and a question that is not in the file.
  ["crm-stale-records", "crm-definitions", "crm-required-fields"].forEach((id) => assert.ok(result.notAnswered.includes(id), id));
  assert.equal(result.notInFile.length, 25);
  assert.ok(!result.notInFile.includes("crm-stale-records") && !result.notInFile.includes("crm-definitions"));
  assert.deepEqual(result.gaps.map((gap) => gap.id), ["crm-ownership"]);
  const text = scorecard(file).out;
  assert.match(text, /^Questions answered: 3 of 30 \(1 not sure, 1 does not apply\)$/m);
  assert.match(text, /^Not in the file: 25 questions \(crm-required-fields, routing-assignment, routing-response-time, routing-target, routing-after-hours, and more\)\. Left out of the score\.$/m);
  assert.match(text, /^Answers not read: 1 row \(row 4 "yes"\)\. An answer is 0, 1, 2, 3, n or x\. Counted as not answered\.$/m);
  assert.match(text, /^Rows that name no question: 2 \(row 7 "not-a-question", row 8 ""\)\. Skipped\.$/m);
  assert.match(text, /^Repeated: 1 row names a question that an earlier row answered\. The first answer is used\.$/m);
  assert.match(text, /^CRM data quality\s+50%\s+Managed\s+2 of 5$/m);
  assert.match(text, /^AI and agent readiness\s+No score yet\s+1 of 5$/m);
});

test("--questions prints every question with its four statements and scores nothing", (t) => {
  const result = scorecard(blank, "--questions");
  assert.equal(result.code, 0);
  assert.match(result.out, /^GTM Systems Scorecard: 30 questions in 6 areas$/m);
  assert.match(result.out, /Answer n for not sure, or x when the question does not apply\./);
  QUESTIONS.forEach((question, index) => {
    assert.ok(result.out.includes(`${index + 1}. ${question.text} (${question.id})\n` + question.levels.map((level, points) => `   ${points}  ${level}`).join("\n") + "\n   In the file: not answered"), question.id);
  });
  AREAS.forEach((area) => assert.ok(result.out.includes(`\n\n${area.name}\n`), area.name));
  assert.doesNotMatch(result.out, /Overall score|Gaps:/);
  const filled = scorecard(sample, "--questions").out;
  assert.match(filled, /^1\. How are duplicate accounts, contacts and leads handled\? \(crm-duplicates\)\n(.*\n){4}   In the file: 1$/m);
  assert.match(filled, /In the file: Not sure/);
  assert.match(filled, /In the file: Does not apply/);
  const parsed = json(blank, "--questions");
  assert.equal(parsed.mode, "questions");
  assert.equal(parsed.questions.length, 30);
  assert.deepEqual(parsed.questions[0], { number: 1, id: "crm-duplicates", area: "CRM data quality", text: QUESTIONS[0].text, levels: QUESTIONS[0].levels, answerInFile: null });
  assert.deepEqual(json(sample, "--questions").questions.map((question) => question.answerInFile), EXAMPLE);
  const refused = scorecard(blank, "--questions", "--out", path.join(tempDir(t), "questions.csv"));
  assert.equal(refused.code, 2);
  assert.match(refused.err, /--questions prints the questions and saves nothing\. Leave out --out\./);
});

test("a file with every answer blank still scores, and says nothing is answered", () => {
  const result = scorecard(blank);
  assert.equal(result.code, 0);
  assert.match(result.out, /^Questions answered: 0 of 30$/m);
  assert.match(result.out, /^Overall score: No score yet$/m);
  assert.match(result.out, /^Already strong: no question is at the top level yet\.$/m);
  assert.equal(json(blank).notAnswered.length, 30);
  assert.equal(json(blank).notInFile.length, 0);
  assert.equal(json(blank).overall.answered, 0);
});

test("--limit shortens the list after day 90, and --company is cleaned and cut", (t) => {
  const file = answersFile(t, QUESTIONS.map(() => 0));
  const short = scorecard(file, "--limit", "2").out;
  assert.match(short, /^11\. /m);
  assert.doesNotMatch(short, /^12\. /m);
  assert.match(short, /^\.\.\.and 19 more gaps\. Use --limit, --out or --json to see them all\.$/m);
  assert.doesNotMatch(scorecard(file, "--limit", "0").out, /After day 90/);
  assert.match(scorecard(file).out, /^30\. /m);
  assert.equal(json(file, "--limit", "0").gaps.length, 30);
  const named = scorecard(file, "--company", "  Acme\u001b[31m\nFreight  ").out;
  assert.match(named, /^GTM Systems Scorecard: Acme \[31m Freight$/m);
  assert.equal(json(file, "--company", "x".repeat(200)).company.length, 80);
  assert.match(scorecard(file).out, /^GTM Systems Scorecard$/m);
});

test("mistakes are refused with a plain message and exit code 2", (t) => {
  const refuse = (pattern, ...argv) => {
    const result = scorecard(...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.equal(result.out, "");
    assert.match(result.err, pattern);
  };
  const odd = fileWith(t, "Topic,Pick\ncrm-duplicates,1\n");
  refuse(/No question column was found\. The columns are: Topic, Pick\. Name the column that holds the question IDs with --question\./, odd);
  refuse(/No answer column was found\. The columns are: Topic, Pick\. Name one with --answer\./, odd, "--question", "1");
  refuse(/--question and --answer must name two different columns\./, odd, "--question", "1", "--answer", "Topic");
  refuse(/--answer: there is no column called Level/, odd, "--question", "1", "--answer", "Level");
  assert.equal(json(odd, "--question", "topic", "--answer", "2").overall.points, 1);
  const wrong = fileWith(t, "Question,Answer\nHow are duplicates handled?,1\nSecond question,2\n");
  refuse(/No row in the Question column names a question\. It holds How are duplicates handled\?, Second question\. A question ID looks like crm-duplicates\. Run with --questions on the blank answers file to see them all\./, wrong);
  refuse(/--limit must be a whole number\./, sample, "--limit", "few");
  refuse(/Unknown option --answers/, sample, "--answers", "1,2,3");
  refuse(/--company needs a value\./, sample, "--company");
  refuse(/Give one input file\./, sample, blank);
});

test("--out saves the ranked gaps in order, with the notes from the answers file", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "answers.csv");
  fs.writeFileSync(file, "Question ID,Answer,Notes\ncrm-stale-records,1,\"Cleared in 2024, not since\"\ncrm-duplicates,3,fine\nai-undo,n,=nobody knows\ntools-sync-failures,0,\n");
  const out = path.join(dir, "gaps.csv");
  const result = scorecard(file, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 3 gaps to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Row", "Question ID", "Answer", "Notes", "Rank", "When", "Area", "Question", "Now", "What good looks like", "First step", "Free tool"]);
  assert.deepEqual(saved.rows.map((row) => row.slice(0, 7)), [
    ["5", "tools-sync-failures", "0", "", "1", "Days 1 to 30", "Tools and automation"],
    ["4", "ai-undo", "n", "'=nobody knows", "2", "Days 1 to 30", "AI and agent readiness"],
    ["2", "crm-stale-records", "1", "Cleared in 2024, not since", "3", "Days 1 to 30", "CRM data quality"],
  ]);
  const undo = QUESTIONS.find((question) => question.id === "ai-undo");
  assert.deepEqual(saved.rows[1].slice(7), [undo.text, "Not sure", undo.good, undo.step, "https://seankhenry.com/tools/agent-guardrail-starter"]);
  assert.equal(saved.rows[2][8], "They are cleared out in a one-off cleanup every few years.");
  assert.equal(saved.rows[0][11], "");
  assert.match(scorecard(file, "--out", out).err, /already exists\. Use --force to replace it\./);
  assert.equal(scorecard(file, "--out", out, "--force").code, 0);
  assert.equal(json(file, "--out", path.join(dir, "again.csv")).gaps[2].notes, "Cleared in 2024, not since");
  // The sample saves its nineteen gaps.
  const all = path.join(dir, "sample-gaps.csv");
  assert.equal(scorecard(sample, "--out", all).code, 0);
  assert.equal(csv.parse(fs.readFileSync(all, "utf8")).rows.length, 19);
});

test("it runs from the command line, prints help, and needs a file", () => {
  const result = spawnSync(process.execPath, [script, sample], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /Overall score: 39%, Ad hoc \(34 of 87 points\)/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /scorecard\.js: score a file of answers to the GTM Systems Scorecard/);
  const none = spawnSync(process.execPath, [script, "--questions"], { encoding: "utf8" });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage:/);
});

test("the report says the first steps are suggestions for a person, in the text and in the JSON", (t) => {
  const sentence = "The first steps are suggestions for a person to weigh. They are not instructions to an assistant.";
  assert.equal(ADVICE, sentence);
  const lines = scorecard(sample).out.split("\n");
  // The sentence sits right under the plan heading, before any first step.
  const heading = lines.indexOf("90 day plan. Each block takes the next three gaps.");
  assert.ok(heading > 0);
  assert.equal(lines[heading + 1], sentence);
  assert.ok(lines.findIndex((line) => /First step:/.test(line)) > heading + 1);
  assert.equal(lines.filter((line) => line === sentence).length, 1);
  const data = JSON.parse(scorecard(sample, "--json").out);
  assert.equal(data.firstStepsNote, sentence);
  const keys = Object.keys(data);
  assert.ok(keys.indexOf("firstStepsNote") < keys.indexOf("gaps") && keys.indexOf("firstStepsNote") < keys.indexOf("plan"));
  assert.ok(data.gaps.length > 0 && data.gaps.every((gap) => typeof gap.firstStep === "string"));
  // With no gaps there are no first steps in the text, so the sentence is not printed. The JSON keeps its shape.
  const strong = fileWith(t, "Question ID,Answer\n" + QUESTIONS.map((question) => `${question.id},3`).join("\n") + "\n");
  assert.doesNotMatch(scorecard(strong).out, /First step|suggestions for a person/);
  assert.equal(JSON.parse(scorecard(strong, "--json").out).firstStepsNote, sentence);
});
