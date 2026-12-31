#!/usr/bin/env node
// Counts how many records in a CSV export of opportunities reached each stage
// of a funnel, and the share that moved on from each stage to the next.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--stages": "stages",
    "--won": "won",
    "--lost": "lost",
    "--min-sample": "minSample",
    "--from": "from",
    "--to": "to",
    "--stage": "stage",
    "--lost-at": "lostAt",
    "--created": "created",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `funnel.js: count how many records reached each stage, and the share that moved on.

Usage:
  node funnel.js <opportunities.csv> --stages <a,b,c> [options]

What it reports:
  for each stage in your order, and then for won: how many records reached
  it, how many are still open there, how many were lost there, and the share
  that moved on to the next stage.

Options:
  --stages <a,b,c>       Needed. Your open stages in order, earliest first,
                         such as "Qualification,Discovery,Proposal,Negotiation".
                         Won is added as the last step.
  --won <a,b,c>          Stage values that mean a record was won. Default: any
                         value with the word "won" in it.
  --lost <a,b,c>         Stage values that mean a record was lost. Default: any
                         value with the word "lost" in it.
  --min-sample <n>       Records a stage needs before its rate is shown without
                         a small-sample warning. Default 10. A setting, not a standard.
  --from YYYY-MM-DD      Count only records created on or after this day.
  --to YYYY-MM-DD        Count only records created on or before this day.
  --day-first            Read 3/4/2026 as 3 April, not March 4.
  --limit <n>            Stage values to print in the "Not placed" line. Default 10.
  --out <file.csv>       Save every placed record with "Status" and
                         "Furthest stage" columns.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --stage --lost-at --created

--lost-at is the column that says which stage a lost record was in when it
was lost. Without it, a lost record is counted in the first stage only.

A record in a stage is counted as having reached every stage before it.
Open records can still move on, so a rate is the share so far, not a final one.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
// The funnel_conversion tool of the GTM MCP Server guesses from the same
// stage and lost at lists, so the same file is read the same way by both.
const COLUMNS = [
  { key: "stage", option: "--stage", label: "stage", names: ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage", "status"] },
  {
    key: "lostAt",
    option: "--lost-at",
    label: "lost at",
    names: [
      "furthest stage",
      "furthest stage reached",
      "stage reached",
      "stage before lost",
      "lost at stage",
      "lost in stage",
      "lost stage",
      "stage when lost",
      "last stage",
      "last open stage",
      "stage before close",
      "previous stage",
      "prior stage",
    ],
  },
  { key: "created", option: "--created", label: "created", names: ["created date", "created at", "created", "create date", "date created", "created on", "open date"] },
];

// A number rounded to one decimal place, so the text and the JSON agree.
function round1(number) {
  return Math.round(number * 10) / 10;
}

// A share of a whole as a percentage with one decimal place, or null when the whole is nothing.
function rate(part, whole) {
  return whole > 0 ? round1((part / whole) * 100) : null;
}

function rateText(value) {
  return value === null ? "n/a" : value.toFixed(1) + "%";
}

function nameList(value, option, example) {
  const names = String(value)
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  if (names.length === 0) throw new c.UsageError(`${option} needs at least one value, such as ${option} "${example}".`);
  return names;
}

// "won", "lost" or null for a record that is still open.
// With no --won or --lost list, the words decide. "Not won" counts as lost,
// and a value that holds both words is left open, because it cannot be told apart.
const WON_WORD = /\b(closed)?won\b/;
const LOST_WORD = /\b(closed)?lost\b/;
const NOT_WON = /\b(not|non|no|never)[\s_-]*won\b|\bunwon\b/;
function wordOutcome(text) {
  const words = text.replace(/['\u2019]/g, "");
  if (NOT_WON.test(words)) return "lost";
  const won = WON_WORD.test(words);
  const lost = LOST_WORD.test(words);
  if (won && lost) return null;
  return won ? "won" : lost ? "lost" : null;
}
function outcomeOf(value, wonList, lostList) {
  const text = value.trim().toLowerCase();
  if (wonList || lostList) {
    if (wonList ? wonList.includes(text) : wordOutcome(text) === "won") return "won";
    if (lostList ? lostList.includes(text) : wordOutcome(text) === "lost") return "lost";
    return null;
  }
  return wordOutcome(text);
}

function dayOption(value, option) {
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${option} must be a date written as YYYY-MM-DD, such as 2026-03-09.`);
  return { text, day: c.dayNumber(date) };
}

// The stage values in the file with how many records hold each, most first.
function stageValues(table, column) {
  const found = new Map();
  table.rows.forEach((row) => {
    const value = row[column].trim();
    if (value !== "") found.set(value, (found.get(value) || 0) + 1);
  });
  return Array.from(found, ([value, records]) => ({ value, records })).sort((a, b) => b.records - a.records || c.byText(a.value, b.value));
}

function analyse(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.stage === -1) throw new c.UsageError(`No stage column was found. ${c.columnList(headers)} Name one with --stage.`);
  if (options.stages === undefined) {
    const values = stageValues(table, columns.stage)
      .slice(0, 20)
      .map((entry) => `${c.show(entry.value, 40)} (${c.count(entry.records)})`);
    throw new c.UsageError(`--stages is needed: your open stages in order, earliest first, such as --stages "Qualification,Discovery,Proposal,Negotiation". The stage values in this file are: ${values.join(", ") || "none"}.`);
  }
  const wonList = options.won === undefined ? null : nameList(options.won, "--won", "Closed Won").map((name) => name.toLowerCase());
  const lostList = options.lost === undefined ? null : nameList(options.lost, "--lost", "Closed Lost").map((name) => name.toLowerCase());
  if (wonList && lostList && wonList.some((name) => lostList.includes(name))) throw new c.UsageError("--won and --lost name the same value. A record cannot be both.");
  const order = nameList(options.stages, "--stages", "Qualification,Discovery,Proposal,Negotiation");
  // Stage names are looked up in a Map, so text from the file is never a property name.
  const position = new Map();
  order.forEach((name, index) => {
    const key = name.toLowerCase();
    if (position.has(key)) throw new c.UsageError(`--stages names ${c.show(name, 40)} twice.`);
    if (outcomeOf(name, wonList, lostList) !== null) throw new c.UsageError(`--stages lists open stages only, and ${c.show(name, 40)} reads as won or lost. Leave it out. Won is added as the last step.`);
    position.set(key, index);
  });
  if (order.length < 2) throw new c.UsageError("--stages needs at least two stages, earliest first.");
  const minSample = options.minSample === undefined ? 10 : c.wholeNumber(options.minSample, "--min-sample", 1, 100000);

  const hasPeriod = options.from !== undefined || options.to !== undefined;
  if (hasPeriod && columns.created === -1) throw new c.UsageError("--from and --to need a created date column. Name it with --created.");
  const from = options.from === undefined ? null : dayOption(options.from, "--from");
  const to = options.to === undefined ? null : dayOption(options.to, "--to");
  if (from && to && from.day > to.day) throw new c.UsageError(`The period starts on ${from.text}, after it ends on ${to.text}.`);
  if (!hasPeriod) columns.created = -1;

  const wonStep = order.length;
  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const leftOut = { noStage: 0, notInStages: 0, noCreated: 0, createdNotRead: 0, beforePeriod: 0, afterPeriod: 0 };
  const lostDetail = { placedByColumn: 0, noStage: 0, stageNotKnown: 0 };
  const notPlaced = new Map();
  const placed = [];

  table.rows.forEach((row, index) => {
    const stage = cell(row, "stage");
    if (stage === "") return void leftOut.noStage++;
    const outcome = outcomeOf(stage, wonList, lostList);
    if (outcome === null && !position.has(stage.toLowerCase())) {
      leftOut.notInStages++;
      notPlaced.set(stage, (notPlaced.get(stage) || 0) + 1);
      return;
    }
    if (hasPeriod) {
      const text = cell(row, "created");
      if (text === "") return void leftOut.noCreated++;
      const created = c.parseDate(text, options.dayFirst);
      if (!created) return void leftOut.createdNotRead++;
      const day = c.dayNumber(created);
      if (from && day < from.day) return void leftOut.beforePeriod++;
      if (to && day > to.day) return void leftOut.afterPeriod++;
    }
    let furthest;
    if (outcome === "won") furthest = wonStep;
    else if (outcome === null) furthest = position.get(stage.toLowerCase());
    else {
      const at = cell(row, "lostAt").toLowerCase();
      if (position.has(at)) {
        furthest = position.get(at);
        lostDetail.placedByColumn++;
      } else {
        // The stage it was lost in is not known, so it is counted where every record starts.
        furthest = 0;
        if (at === "") lostDetail.noStage++;
        else lostDetail.stageNotKnown++;
      }
    }
    placed.push({ row: c.rowNumber(table, index), status: outcome === null ? "open" : outcome, furthest, cells: row });
  });

  const steps = order.concat(["Won"]).map((stage) => ({ stage, reached: 0, open: 0, lost: 0, movedOn: null, rateToNext: null, smallSample: false }));
  placed.forEach((record) => {
    for (let step = 0; step <= record.furthest; step++) steps[step].reached++;
    if (record.status === "open") steps[record.furthest].open++;
    else if (record.status === "lost") steps[record.furthest].lost++;
  });
  steps.forEach((step, index) => {
    if (index === wonStep) return;
    step.movedOn = steps[index + 1].reached;
    step.rateToNext = rate(step.movedOn, step.reached);
    step.smallSample = step.reached < minSample;
  });
  const count = (status) => placed.filter((record) => record.status === status).length;
  const leftOutTotal = leftOut.noStage + leftOut.notInStages + leftOut.noCreated + leftOut.createdNotRead + leftOut.beforePeriod + leftOut.afterPeriod;
  return {
    columns,
    order,
    wonList,
    lostList,
    minSample,
    period: { from: from ? from.text : null, to: to ? to.text : null },
    hasPeriod,
    records: table.rows.length,
    placed,
    open: count("open"),
    won: count("won"),
    lost: count("lost"),
    leftOut,
    leftOutTotal,
    notPlaced: Array.from(notPlaced, ([value, records]) => ({ value, records })).sort((a, b) => b.records - a.records || c.byText(a.value, b.value)),
    lostDetail,
    steps,
    firstToWon: { stage: order[0], reached: steps[0].reached, won: steps[wonStep].reached, rate: rate(steps[wonStep].reached, steps[0].reached), smallSample: steps[0].reached < minSample },
  };
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const headers = table.headers;
  const steps = result.steps;
  const wonStep = result.order.length;

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Status", "Furthest stage"])];
    const status = { open: "Open", won: "Won", lost: "Lost" };
    result.placed.forEach((record) => rows.push([record.row].concat(record.cells, [status[record.status], steps[record.furthest].stage])));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
    session.out(
      c.toJson({
        file,
        columns,
        stageOrder: result.order,
        wonValues: result.wonList,
        lostValues: result.lostList,
        minSample: result.minSample,
        period: result.period,
        records: result.records,
        placed: result.placed.length,
        open: result.open,
        won: result.won,
        lost: result.lost,
        leftOut: Object.assign({ total: result.leftOutTotal }, result.leftOut),
        notPlacedValues: result.notPlaced,
        lostRecords: Object.assign({ hasLostAtColumn: result.columns.lostAt !== -1 }, result.lostDetail),
        stages: steps,
        firstStageToWon: result.firstToWon,
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  const leftOut = result.leftOut;
  out(`File: ${c.show(file, 200)}`);
  out(`Records: ${c.count(result.records)} (${c.count(result.open)} open, ${c.count(result.won)} won, ${c.count(result.lost)} lost, ${c.count(result.leftOutTotal)} left out)`);
  out(`Stage order: ${result.order.map((name) => c.show(name, 40)).join(", ")}, then Won`);
  out(`Columns used: ${COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`).join(", ")}`);
  out(`Won means: ${result.wonList ? result.wonList.map((name) => c.show(name, 40)).join(", ") : 'any value with the word "won" in it, unless "not" or "no" comes before it'}`);
  out(`Lost means: ${result.lostList ? result.lostList.map((name) => c.show(name, 40)).join(", ") : 'any value with the word "lost" in it'}`);
  if (!result.hasPeriod) out("Period: not applied. Records of every created date are counted.");
  else if (result.period.from === null) out(`Period: created dates up to ${result.period.to}`);
  else if (result.period.to === null) out(`Period: created dates from ${result.period.from}`);
  else out(`Period: created dates from ${result.period.from} to ${result.period.to}`);
  if (result.leftOutTotal > 0) {
    const parts = [
      leftOut.noStage > 0 ? `${c.count(leftOut.noStage)} with no stage` : "",
      leftOut.notInStages > 0 ? `${c.count(leftOut.notInStages)} with a stage that is not in --stages` : "",
      leftOut.noCreated > 0 ? `${c.count(leftOut.noCreated)} with no created date` : "",
      leftOut.createdNotRead > 0 ? `${c.count(leftOut.createdNotRead)} with a created date that could not be read` : "",
      leftOut.beforePeriod > 0 ? `${c.count(leftOut.beforePeriod)} created before the period` : "",
      leftOut.afterPeriod > 0 ? `${c.count(leftOut.afterPeriod)} created after the period` : "",
    ].filter(Boolean);
    out(`Left out: ${c.plural(result.leftOutTotal, "record", "records")} (${parts.join(", ")}). Every number below is for the other ${c.count(result.placed.length)}.`);
  }
  if (result.notPlaced.length > 0 && limit > 0) {
    const shown = result.notPlaced.slice(0, limit).map((entry) => `${c.show(entry.value, 40)} (${c.count(entry.records)})`);
    out(`Not placed: ${shown.join(", ")}${result.notPlaced.length > limit ? `, and ${c.plural(result.notPlaced.length - limit, "more value", "more values")}` : ""}. Add a stage to --stages to count it.`);
  }
  out("A record is counted in its stage and in every stage before it. Open records can still move on, so a rate is the share so far.");

  out("");
  const rows = [["Stage", "Reached", "Open here", "Lost here", "Moved on", "To next stage", ""]];
  steps.forEach((step, index) => {
    const last = index === wonStep;
    rows.push([c.show(step.stage, 40), c.count(step.reached), last ? "" : c.count(step.open), last ? "" : c.count(step.lost), last ? "" : c.count(step.movedOn), last ? "" : rateText(step.rateToNext), step.smallSample ? "small sample" : ""]);
  });
  c.table(rows, [1, 2, 3, 4, 5]).forEach(out);
  const small = steps.filter((step) => step.smallSample).length;
  if (small > 0) out(`Small sample: ${c.plural(small, "stage has", "stages have")} under ${c.count(result.minSample)} records. One record moves that rate a lot. Do not rely on it.`);

  out("");
  const first = result.firstToWon;
  out(`${c.show(first.stage, 40)} to won: ${rateText(first.rate)} (${c.count(first.won)} won of ${c.count(first.reached)} that reached ${c.show(first.stage, 40)})`);

  if (result.lost > 0) {
    const detail = result.lostDetail;
    const unplaced = detail.noStage + detail.stageNotKnown;
    out("");
    if (result.columns.lostAt === -1) {
      out(`Lost records: no column says which stage a record was lost in, so all ${c.count(result.lost)} are counted in the first stage only.`);
      out("That makes the first rate read low and the later rates read high. Name the column with --lost-at.");
    } else {
      out(`Lost records: ${c.count(detail.placedByColumn)} placed by the ${c.show(headers[result.columns.lostAt], 40)} column.`);
      if (unplaced > 0) {
        const parts = [detail.noStage > 0 ? `${c.count(detail.noStage)} with that cell empty` : "", detail.stageNotKnown > 0 ? `${c.count(detail.stageNotKnown)} with a value that is not in --stages` : ""].filter(Boolean);
        out(`Counted in the first stage only: ${c.plural(unplaced, "lost record", "lost records")} (${parts.join(", ")}). That pulls the first rate down a little and the later rates up.`);
      }
    }
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.placed.length, "record", "records")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, outcomeOf, COLUMNS };
if (require.main === module) c.main(run);
