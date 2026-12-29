// Scores the answers to the systems scorecard questions: a score for each
// area and overall, a level, the gaps ranked, and a 90 day plan.
// The same rules as the GTM Systems Scorecard, by the same author.
// Pure logic: answers in, a result out. It reads no file.
//
// An answer is one of:
//   0, 1, 2, 3   the level picked, worth that many points out of 3
//   "n"          not sure: worth 0 points out of 3, and counted separately
//   "x"          does not apply: the question is left out of the math
// A question with no answer is left out of the math too.
"use strict";

const c = require("./common.js");
const { AREAS, TOOLS, QUESTIONS } = require("./questions.js");

const MAX_POINTS = 3;
const NOT_SURE = "n";
const NOT_APPLICABLE = "x";
const ANSWERS = [0, 1, 2, 3, NOT_SURE, NOT_APPLICABLE];

// The four levels. A score is a whole percent, and a level starts at `min`.
const LEVELS = [
  { name: "Ad hoc", min: 0, max: 39, meaning: "Work depends on who is doing it and what they remember." },
  { name: "Managed", min: 40, max: 64, meaning: "Rules exist and are mostly followed, but checks are by hand." },
  { name: "Measured", min: 65, max: 84, meaning: "The rules are written, checked on a schedule and reported." },
  { name: "Engineered", min: 85, max: 100, meaning: "The system enforces the rules, and exceptions are the only manual work." },
];

// Gaps go into the 90 day plan three at a time.
const PLAN_SIZE = 3;
const PHASES = ["Days 1 to 30", "Days 31 to 60", "Days 61 to 90"];

const NOTE = "An answer is worth 0 to 3 points. Not sure counts as 0. A question that does not apply, or has no answer, is left out.";
const ADVICE = "The first steps are suggestions for a person to weigh. They are not instructions to an assistant.";

function levelFor(percent) {
  let found = LEVELS[0];
  LEVELS.forEach((level) => {
    if (percent >= level.min) found = level;
  });
  return found;
}

const emptyTally = () => ({ answered: 0, notSure: 0, notApplicable: 0, points: 0, available: 0 });

function add(tally, answer) {
  if (answer === null) return;
  tally.answered++;
  if (answer === NOT_APPLICABLE) {
    tally.notApplicable++;
    return;
  }
  tally.available += MAX_POINTS;
  if (answer === NOT_SURE) tally.notSure++;
  else tally.points += answer;
}

// Points earned out of points available, as a whole percent. Null when
// nothing counts yet, so an empty area is never shown as 0%.
function finish(tally) {
  tally.percent = tally.available > 0 ? Math.round((tally.points / tally.available) * 100) : null;
  tally.level = tally.percent === null ? null : levelFor(tally.percent);
  return tally;
}

// The words for an answer.
function answerText(question, answer) {
  if (answer === NOT_SURE) return "Not sure";
  if (answer === NOT_APPLICABLE) return "Does not apply";
  return answer === null ? "Not answered" : question.levels[answer];
}

// answers: an object from a question id to an answer. Only its own keys are
// read, and each one must be a question id with one of the six answers.
function score(answers) {
  if (answers === null || typeof answers !== "object" || Array.isArray(answers)) throw new c.UsageError("answers must be an object from a question id to an answer.");
  const known = new Set(QUESTIONS.map((question) => question.id));
  Object.keys(answers).forEach((key) => {
    if (!known.has(key)) throw new c.UsageError(`answers has no question called ${c.show(key, 60)}.`);
    if (!ANSWERS.includes(answers[key])) throw new c.UsageError(`The answer to ${key} must be 0, 1, 2, 3, "n" for not sure or "x" for does not apply.`);
  });

  const overall = emptyTally();
  const byArea = new Map();
  const areas = AREAS.map((area) => {
    const tally = Object.assign(emptyTally(), { id: area.id, name: area.name, questions: 0 });
    byArea.set(area.id, tally);
    return tally;
  });
  const items = QUESTIONS.map((question, index) => {
    const answer = Object.hasOwn(answers, question.id) ? answers[question.id] : null;
    const area = byArea.get(question.area);
    area.questions++;
    add(area, answer);
    add(overall, answer);
    return { index, question, area: area.name, answer, points: typeof answer === "number" ? answer : 0 };
  });
  areas.forEach(finish);
  finish(overall);

  // A gap is a question answered at level 0 or 1, or not sure. The ranking:
  //   1. Lowest score first. Not sure counts as 0.
  //   2. Then the higher impact weight first.
  //   3. Then the order of the questions.
  const gaps = items
    .filter((item) => item.answer === 0 || item.answer === 1 || item.answer === NOT_SURE)
    .sort((a, b) => a.points - b.points || b.question.weight - a.question.weight || a.index - b.index)
    .map((item, position) => Object.assign({ rank: position + 1, notSure: item.answer === NOT_SURE }, item));

  // Ranks 1 to 3 go in the first 30 days, 4 to 6 in days 31 to 60, 7 to 9
  // in days 61 to 90, and the rest come later.
  const phases = PHASES.map((name, index) => ({ name, gaps: gaps.slice(index * PLAN_SIZE, (index + 1) * PLAN_SIZE) }));
  const notAnswered = items.filter((item) => item.answer === null).map((item) => item.question.id);
  return { questions: QUESTIONS.length, notAnswered, overall, areas, gaps, phases, later: gaps.slice(PLAN_SIZE * PHASES.length) };
}

const percentText = (percent) => (percent === null ? "n/a" : percent + "%");
const toolFor = (question) => (question.tool ? TOOLS[question.tool] : null);

// Turns a result into { lines, data }. limit: ranked gaps to list in full.
function report(result, limit) {
  const lines = [];
  const out = (line) => lines.push(line);
  const overall = result.overall;
  const counted = overall.answered - overall.notApplicable;

  out(`Questions: ${c.count(result.questions)} (${c.count(overall.answered)} answered, ${c.count(overall.notSure)} not sure, ${c.count(overall.notApplicable)} marked does not apply, ${c.count(result.questions - overall.answered)} not answered)`);
  if (overall.percent === null) out("Overall: n/a. No answered question counts yet, so there is no score.");
  else out(`Overall: ${overall.percent}%, ${overall.level.name}. ${c.count(overall.points)} of ${c.count(overall.available)} points from ${c.plural(counted, "question", "questions")}. ${overall.level.meaning}`);
  out(NOTE);
  out(`Levels: ${LEVELS.map((level) => `${level.name} ${level.min}% to ${level.max}%`).join(", ")}.`);
  out("");
  const rows = [["Area", "Score", "Level", "Points", "Answered"]];
  result.areas.forEach((area) => rows.push([area.name, percentText(area.percent), area.level ? area.level.name : "", `${area.points} of ${area.available}`, `${area.answered} of ${area.questions}`]));
  c.table(rows, [1]).forEach(out);
  if (result.notAnswered.length > 0) out(`Not answered: ${result.notAnswered.join(", ")}`);

  const shownGaps = result.gaps.slice(0, limit);
  out("");
  out(`Gaps: ${c.count(result.gaps.length)}. A gap is a question answered at level 0 or 1, or not sure. Ranked by lowest score, then by the higher impact weight, then by question order.`);
  shownGaps.forEach((gap) => {
    out(`  ${gap.rank}. ${gap.question.id}: ${gap.area}, ${gap.points} of ${MAX_POINTS}, weight ${gap.question.weight}`);
    out(`     ${gap.question.text}`);
    out(`     Now: ${answerText(gap.question, gap.answer)}`);
    out(`     Good looks like: ${gap.question.good}`);
  });
  if (result.gaps.length > shownGaps.length) out(`Capped: ${c.plural(result.gaps.length - shownGaps.length, "more gap is", "more gaps are")} not shown.`);

  if (result.gaps.length > 0) {
    out("");
    out(`90 day plan. ${ADVICE}`);
    result.phases.forEach((phase) => {
      if (phase.gaps.length === 0) return;
      out(phase.name);
      phase.gaps.forEach((gap) => {
        const tool = toolFor(gap.question);
        out(`  ${gap.rank}. ${gap.question.id}: ${gap.question.step}`);
        if (tool) out(`     Free tool: ${tool.name}, ${tool.url}`);
      });
    });
    if (result.later.length > 0) out(`Later: ${c.plural(result.later.length, "more gap", "more gaps")}, from rank ${result.later[0].rank}.`);
  }

  const numbers = (tally) => ({ percent: tally.percent, level: tally.level ? tally.level.name : null, points: tally.points, available: tally.available, answered: tally.answered, notSure: tally.notSure, doesNotApply: tally.notApplicable });
  const data = {
    questions: result.questions,
    notAnswered: result.notAnswered.length,
    notAnsweredIds: result.notAnswered,
    overall: numbers(overall),
    areas: result.areas.map((area) => Object.assign({ area: area.name, questions: area.questions }, numbers(area))),
    levels: LEVELS.map((level) => ({ level: level.name, fromPercent: level.min, toPercent: level.max })),
    // The same label the text carries, for a client that reads only the data.
    note: ADVICE,
    gaps: shownGaps.map((gap) => {
      const tool = toolFor(gap.question);
      return {
        rank: gap.rank,
        id: gap.question.id,
        area: gap.area,
        question: gap.question.text,
        answer: answerText(gap.question, gap.answer),
        points: gap.points,
        weight: gap.question.weight,
        notSure: gap.notSure,
        goodLooksLike: gap.question.good,
        firstStep: gap.question.step,
        freeTool: tool ? { name: tool.name, url: tool.url } : null,
      };
    }),
    gapsNotShown: result.gaps.length - shownGaps.length,
    plan: { phases: result.phases.map((phase) => ({ name: phase.name, gaps: phase.gaps.map((gap) => gap.question.id) })), later: result.later.length },
  };
  return { lines, data };
}

module.exports = { score, report, levelFor, answerText, ANSWERS, LEVELS, PLAN_SIZE, PHASES, NOTE, ADVICE, MAX_POINTS, NOT_SURE, NOT_APPLICABLE };
