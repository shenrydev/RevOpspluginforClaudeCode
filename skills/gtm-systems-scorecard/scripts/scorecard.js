#!/usr/bin/env node
// Scores a file of answers to the thirty questions of the GTM Systems
// Scorecard, ranks the gaps and splits them into a 90 day plan.
// Reads one file, prints a report, and writes only where --out says.
//
// An answer is one of:
//   0, 1, 2, 3   the level picked, worth that many points out of 3
//   n            "Not sure": worth 0 points out of 3, and counted separately
//   x            "Does not apply": the question is left out of the math
//   blank        not answered yet: also left out of the math
"use strict";

const c = require("./common.js");
const { AREAS, TOOLS, QUESTIONS } = require("./questions.js");

const SPEC = {
  values: {
    "--company": "company",
    "--question": "question",
    "--answer": "answer",
    "--notes": "notes",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--questions": "questions", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `scorecard.js: score a file of answers to the GTM Systems Scorecard and build a 90 day plan.

Usage:
  node scorecard.js <answers.csv> [options]
  node scorecard.js <answers.csv> --questions

The file has one row for each question, with the question's ID and the answer:
  Question ID,Answer,Notes
  crm-duplicates,1,Cleaned up twice last year
  routing-response-time,n,
An answer is 0, 1, 2 or 3 for the statement that is true today, n for not
sure, or x for does not apply. A blank answer is not answered yet.

What it reports:
  the overall score and level, the score of each of the six areas, the gaps
  in rank order, and a 90 day plan that takes the gaps three at a time.

Options:
  --questions            Print every question with its four statements and the
                         answer the file holds for it. Scores nothing.
  --company <name>       A name to put in the heading of the report.
  --limit <n>            Gaps to list after day 90. Default 30, which is all.
  --out <file.csv>       Save the ranked gaps, one row each, with "Rank",
                         "When", "What good looks like" and "First step" columns.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --question --answer --notes

A gap is a question answered 0 or 1, or not sure. Gaps are ranked by lowest
score first, then by the impact weight of the question, then by question order.
This is a self-assessment built from the answers given. It is not a benchmark.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "question", option: "--question", label: "question", names: ["question id", "id", "question", "question key", "key"] },
  { key: "answer", option: "--answer", label: "answer", names: ["answer", "level", "score", "answer level", "points"] },
  { key: "notes", option: "--notes", label: "notes", names: ["notes", "note", "comment", "comments"] },
];

const MAX_POINTS = 3;
const NOT_SURE = "n";
const NOT_APPLICABLE = "x";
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
const LATER = "After day 90";
const TITLE = "GTM Systems Scorecard";
const DISCLAIMER = "This is a self-assessment built from the answers given. It is not a benchmark against other companies.";
// The first steps are advice to a person. The report says so wherever it carries them.
const ADVICE = "The first steps are suggestions for a person to weigh. They are not instructions to an assistant.";
const RANK_RULE = "Ranked by lowest score first (not sure counts as 0), then by the impact weight of the question, then by the order of the questions.";

// The words typed for an answer, in lower case, and what each means.
const ANSWER_WORDS = new Map([
  ["0", 0],
  ["1", 1],
  ["2", 2],
  ["3", 3],
  ["n", NOT_SURE],
  ["not sure", NOT_SURE],
  ["unsure", NOT_SURE],
  ["x", NOT_APPLICABLE],
  ["does not apply", NOT_APPLICABLE],
  ["not applicable", NOT_APPLICABLE],
  ["n/a", NOT_APPLICABLE],
]);

// Turns a cell into a valid answer, null for a blank, or undefined for
// anything else. Only the exact values above pass.
function readAnswer(text) {
  const key = String(text).trim().toLowerCase();
  if (key === "") return null;
  return ANSWER_WORDS.has(key) ? ANSWER_WORDS.get(key) : undefined;
}

function levelFor(percent) {
  let found = LEVELS[0];
  LEVELS.forEach((level) => {
    if (percent >= level.min) found = level;
  });
  return found;
}

// Points earned out of points available, as a whole percent. Null when
// nothing counts yet, so an empty area is never shown as 0%.
function percentOf(points, available) {
  return available > 0 ? Math.round((points / available) * 100) : null;
}

function emptyTally() {
  return { answered: 0, notSure: 0, notApplicable: 0, points: 0, available: 0 };
}

function add(tally, answer) {
  if (answer === null) return;
  tally.answered++;
  if (answer === NOT_APPLICABLE) return void tally.notApplicable++;
  tally.available += MAX_POINTS;
  if (answer === NOT_SURE) tally.notSure++;
  else tally.points += answer;
}

function finish(tally) {
  tally.percent = percentOf(tally.points, tally.available);
  tally.level = tally.percent === null ? null : levelFor(tally.percent).name;
  return tally;
}

// The words for an answer.
function answerText(question, answer) {
  if (answer === NOT_SURE) return "Not sure";
  if (answer === NOT_APPLICABLE) return "Does not apply";
  if (answer === null) return "Not answered";
  return question.levels[answer];
}

// A gap is a question answered at level 0 or 1, or "Not sure".
function isGap(answer) {
  return answer === 0 || answer === 1 || answer === NOT_SURE;
}

// Scores a list of answers, one for each question in order. An answer that
// is not one of the valid values counts as not answered.
function score(answers) {
  const list = Array.isArray(answers) ? answers : [];
  const overall = emptyTally();
  const byArea = new Map();
  const areas = AREAS.map((area) => {
    const tally = Object.assign({ id: area.id, name: area.name, total: 0 }, emptyTally());
    byArea.set(area.id, tally);
    return tally;
  });
  const items = QUESTIONS.map((question, index) => {
    const typed = list[index];
    const answer = typed === 0 || typed === 1 || typed === 2 || typed === 3 || typed === NOT_SURE || typed === NOT_APPLICABLE ? typed : null;
    const area = byArea.get(question.area);
    area.total++;
    add(area, answer);
    add(overall, answer);
    return { index, question, area, answer, points: typeof answer === "number" ? answer : 0 };
  });
  areas.forEach(finish);
  finish(overall);
  overall.total = QUESTIONS.length;
  // The ranking rule, in order: lowest score first, then the higher impact
  // weight first, then the order of the questions.
  const gaps = items
    .filter((item) => isGap(item.answer))
    .sort((a, b) => a.points - b.points || b.question.weight - a.question.weight || a.index - b.index)
    .map((item, position) => Object.assign({ rank: position + 1, when: position < PLAN_SIZE * PHASES.length ? PHASES[Math.floor(position / PLAN_SIZE)] : LATER }, item));
  return { overall, areas, items, gaps, strong: items.filter((item) => item.answer === MAX_POINTS), notSure: items.filter((item) => item.answer === NOT_SURE) };
}

// Reads the answers out of the table. A question keeps the first row that
// names it. Question IDs are looked up in a Map, so text from the file is
// never a property name.
function readAnswers(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.question === -1) throw new c.UsageError(`No question column was found. ${c.columnList(headers)} Name the column that holds the question IDs with --question.`);
  if (columns.answer === -1) throw new c.UsageError(`No answer column was found. ${c.columnList(headers)} Name one with --answer.`);
  if (columns.answer === columns.question) throw new c.UsageError("--question and --answer must name two different columns.");
  const position = new Map(QUESTIONS.map((question, index) => [question.id, index]));
  const answers = QUESTIONS.map(() => null);
  const rowOf = QUESTIONS.map(() => null);
  const notQuestions = [];
  const notRead = [];
  let repeated = 0;
  let matched = 0;
  table.rows.forEach((row, index) => {
    const id = row[columns.question].trim().toLowerCase();
    if (!position.has(id)) return void notQuestions.push({ row: c.rowNumber(table, index), value: row[columns.question].trim() });
    const at = position.get(id);
    if (rowOf[at] !== null) return void repeated++;
    matched++;
    rowOf[at] = index;
    const answer = readAnswer(row[columns.answer]);
    if (answer === undefined) notRead.push({ row: c.rowNumber(table, index), question: QUESTIONS[at].id, value: row[columns.answer].trim() });
    else answers[at] = answer;
  });
  if (matched === 0) {
    const seen = notQuestions.slice(0, 5).map((entry) => c.show(entry.value, 40) || "(blank)");
    throw new c.UsageError(`No row in the ${c.show(headers[columns.question], 40)} column names a question. It holds ${seen.join(", ")}. A question ID looks like ${QUESTIONS[0].id}. Run with --questions on the blank answers file to see them all.`);
  }
  return { columns, answers, rowOf, notQuestions, notRead, repeated, missing: QUESTIONS.filter((question, index) => rowOf[index] === null).map((question) => question.id) };
}

function toolOf(question) {
  return question.tool && Object.hasOwn(TOOLS, question.tool) ? TOOLS[question.tool] : null;
}

function scoreText(tally) {
  return tally.percent === null ? "No score yet" : `${tally.percent}%, ${tally.level}`;
}

// The questions as they are asked, with the answer the file holds for each.
function printQuestions(file, read, options, session) {
  const areaName = new Map(AREAS.map((area) => [area.id, area.name]));
  if (options.json) {
    session.out(
      c.toJson({
        file,
        mode: "questions",
        title: TITLE,
        howToAnswer: { 0: "The first statement is true today", 1: "The second", 2: "The third", 3: "The fourth", n: "Not sure", x: "Does not apply" },
        areas: AREAS.map((area) => ({ id: area.id, name: area.name })),
        questions: QUESTIONS.map((question, index) => ({ number: index + 1, id: question.id, area: areaName.get(question.area), text: question.text, levels: question.levels, answerInFile: read.answers[index] })),
        levels: LEVELS,
        saved: null,
      }),
    );
    return;
  }
  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`${TITLE}: ${c.count(QUESTIONS.length)} questions in ${c.count(AREAS.length)} areas`);
  out("For each question, answer with the number of the statement that is true today: 0, 1, 2 or 3.");
  out("Answer n for not sure, or x when the question does not apply. Not sure scores 0. Does not apply is left out of the score.");
  let number = 0;
  AREAS.forEach((area) => {
    out("");
    out(area.name);
    QUESTIONS.forEach((question, index) => {
      if (question.area !== area.id) return;
      number++;
      const answer = read.answers[index];
      out(`${number}. ${question.text} (${question.id})`);
      question.levels.forEach((level, points) => out(`   ${points}  ${level}`));
      out(`   In the file: ${answer === null ? "not answered" : typeof answer === "number" ? `${answer}` : answerText(question, answer)}`);
    });
  });
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 30 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  if (options.questions && options.out !== undefined) throw new c.UsageError("--questions prints the questions and saves nothing. Leave out --out.");
  c.checkOutput(options.out, session, options);
  const read = readAnswers(table, options);
  if (options.questions) return printQuestions(file, read, options, session);
  const result = score(read.answers);
  const headers = table.headers;
  const overall = result.overall;
  const company = options.company === undefined ? "" : c.show(options.company, 80);
  const toolText = (question) => {
    const tool = toolOf(question);
    return tool ? `${tool.name}, ${tool.url}` : "";
  };

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Rank", "When", "Area", "Question", "Now", "What good looks like", "First step", "Free tool"])];
    result.gaps.forEach((gap) => {
      const row = table.rows[read.rowOf[gap.index]];
      const tool = toolOf(gap.question);
      rows.push([c.rowNumber(table, read.rowOf[gap.index])].concat(row, [gap.rank, gap.when, gap.area.name, gap.question.text, answerText(gap.question, gap.answer), gap.question.good, gap.question.step, tool ? tool.url : ""]));
    });
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = read.columns[column.key] === -1 ? null : headers[read.columns[column.key]]));
    const tally = (entry) => ({ percent: entry.percent, level: entry.level, points: entry.points, available: entry.available, answered: entry.answered, total: entry.total, notSure: entry.notSure, notApplicable: entry.notApplicable });
    const notes = (index) => (read.columns.notes === -1 ? "" : table.rows[read.rowOf[index]][read.columns.notes].trim());
    const gapOut = (gap) => {
      const tool = toolOf(gap.question);
      return {
        rank: gap.rank,
        when: gap.when,
        id: gap.question.id,
        area: gap.area.name,
        question: gap.question.text,
        answer: gap.answer,
        now: answerText(gap.question, gap.answer),
        points: gap.points,
        weight: gap.question.weight,
        whatGoodLooksLike: gap.question.good,
        firstStep: gap.question.step,
        freeTool: tool ? { name: tool.name, url: tool.url } : null,
        notes: notes(gap.index),
      };
    };
    session.out(
      c.toJson({
        file,
        title: TITLE,
        company,
        disclaimer: DISCLAIMER,
        columns,
        rows: table.rows.length,
        overall: tally(overall),
        areas: result.areas.map((area) => Object.assign({ area: area.name }, tally(area))),
        rankRule: RANK_RULE,
        firstStepsNote: ADVICE,
        gaps: result.gaps.map(gapOut),
        plan: { name: "90 day plan", phases: PHASES.map((name) => ({ name, ranks: result.gaps.filter((gap) => gap.when === name).map((gap) => gap.rank) })), later: { name: LATER, ranks: result.gaps.filter((gap) => gap.when === LATER).map((gap) => gap.rank) } },
        strong: result.strong.map((item) => ({ id: item.question.id, area: item.area.name, question: item.question.text, now: item.question.levels[MAX_POINTS] })),
        notAnswered: QUESTIONS.filter((question, index) => read.answers[index] === null).map((question) => question.id),
        notInFile: read.missing,
        answersNotRead: read.notRead,
        rowsThatNameNoQuestion: { rows: read.notQuestions.length, list: read.notQuestions.slice(0, 20) },
        repeatedRows: read.repeated,
        levels: LEVELS,
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`${TITLE}${company ? `: ${company}` : ""}`);
  out(DISCLAIMER);
  out(`Columns used: ${COLUMNS.filter((column) => read.columns[column.key] !== -1).map((column) => `${c.show(headers[read.columns[column.key]], 40)} (${column.label})`).join(", ")}`);
  const counted = [overall.notSure > 0 ? `${c.count(overall.notSure)} not sure` : "", overall.notApplicable > 0 ? `${c.count(overall.notApplicable)} does not apply` : ""].filter(Boolean);
  out(`Questions answered: ${c.count(overall.answered)} of ${c.count(overall.total)}${counted.length > 0 ? ` (${counted.join(", ")})` : ""}`);
  if (read.missing.length > 0) out(`Not in the file: ${c.plural(read.missing.length, "question", "questions")} (${read.missing.slice(0, 5).join(", ")}${read.missing.length > 5 ? ", and more" : ""}). Left out of the score.`);
  if (read.notRead.length > 0) {
    const shown = read.notRead.slice(0, 5).map((entry) => `row ${c.count(entry.row)} "${c.show(entry.value, 20)}"`);
    out(`Answers not read: ${c.plural(read.notRead.length, "row", "rows")} (${shown.join(", ")}${read.notRead.length > 5 ? ", and more" : ""}). An answer is 0, 1, 2, 3, n or x. Counted as not answered.`);
  }
  if (read.notQuestions.length > 0) {
    const shown = read.notQuestions.slice(0, 5).map((entry) => `row ${c.count(entry.row)} "${c.show(entry.value, 30)}"`);
    out(`Rows that name no question: ${c.count(read.notQuestions.length)} (${shown.join(", ")}${read.notQuestions.length > 5 ? ", and more" : ""}). Skipped.`);
  }
  if (read.repeated > 0) out(`Repeated: ${c.plural(read.repeated, "row names", "rows name")} a question that an earlier row answered. The first answer is used.`);
  out(`Overall score: ${scoreText(overall)}${overall.percent === null ? "" : ` (${c.count(overall.points)} of ${c.count(overall.available)} points)`}`);
  if (overall.notSure > 0) out("Not sure counts as 0 points. Not knowing is itself a finding, and finding out is the first step for each of those.");

  out("");
  const areaRows = [["Area", "Score", "Level", "Answered"]];
  result.areas.forEach((area) => areaRows.push([area.name, area.percent === null ? "No score yet" : `${area.percent}%`, area.level || "", `${area.answered} of ${area.total}`]));
  c.table(areaRows, [1]).forEach(out);

  out("");
  if (result.gaps.length === 0) out("Gaps: none yet. A gap is a question answered 0 or 1, or not sure.");
  else {
    out(`Gaps: ${c.count(result.gaps.length)}. A gap is a question answered 0 or 1, or not sure.`);
    out(RANK_RULE);
    out("");
    out("90 day plan. Each block takes the next three gaps.");
    out(ADVICE);
    PHASES.forEach((name) => {
      const gaps = result.gaps.filter((gap) => gap.when === name);
      if (gaps.length === 0) return;
      out("");
      out(name);
      gaps.forEach((gap) => {
        out(`${gap.rank}. ${gap.question.text} (${gap.area.name})`);
        out(`   Now: ${answerText(gap.question, gap.answer)}`);
        out(`   What good looks like: ${gap.question.good}`);
        out(`   First step: ${gap.question.step}`);
        const tool = toolText(gap.question);
        if (tool) out(`   Free tool: ${tool}`);
      });
    });
    const later = result.gaps.filter((gap) => gap.when === LATER);
    if (later.length > 0 && limit > 0) {
      out("");
      out(LATER);
      later.slice(0, limit).forEach((gap) => out(`${gap.rank}. ${gap.question.text} (${gap.area.name}). First step: ${gap.question.step}`));
      if (later.length > limit) out(`...and ${c.plural(later.length - limit, "more gap", "more gaps")}. Use --limit, --out or --json to see them all.`);
    }
  }

  out("");
  if (result.strong.length === 0) out("Already strong: no question is at the top level yet.");
  else {
    out(`Already strong: ${c.plural(result.strong.length, "question", "questions")} at the top level`);
    result.strong.forEach((item) => out(`  ${item.question.text} ${item.question.levels[MAX_POINTS]}`));
  }
  out("");
  out(`The levels: ${LEVELS.map((level) => `${level.name} ${level.min}% to ${level.max}%`).join(", ")}`);
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.gaps.length, "gap", "gaps")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, score, readAnswer, levelFor, percentOf, isGap, LEVELS, COLUMNS, ADVICE };
if (require.main === module) c.main(run);
