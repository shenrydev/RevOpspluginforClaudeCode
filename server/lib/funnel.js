// Counts how many records reached each stage of a funnel, in a table of
// opportunities, and the share that went on from each stage to the next.
// The stage order is the caller's. Nothing is predicted.
// Pure logic: it takes parsed rows and options and returns a result.
"use strict";

const c = require("./common.js");

const NOTE = "A record counts as having reached its own stage and every stage before it. Open records may still move on, so a rate can rise later.";

// Whole header names, best first. A header must equal one of these.
// The funnel conversion script in GTM Agent Skills guesses from the same two
// lists, so the same file is read the same way by both.
const COLUMNS = [
  { key: "stage", argument: "stage_column", label: "stage", names: ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage", "status"] },
  {
    key: "furthest",
    argument: "furthest_stage_column",
    label: "furthest stage",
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
];

const MIN_RECORDS = 30;

// table: { headers, rows }.
// options: { stages: [text], minRecords, columns: { stage, furthest } }
// stages is required: the stages in order, earliest first.
function analyse(table, options) {
  const headers = table.headers;
  const wanted = options.columns || {};
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, wanted[column.key], column.names, column.argument)));
  if (columns.stage === -1) throw new c.UsageError(`Could not tell which column holds the stage. ${c.columnList(headers)} Name it with stage_column.`);

  if (options.stages === undefined) throw new c.UsageError("The stages argument is required. Give your stages in order, earliest first.");
  const order = options.stages.map((value) => String(value).trim()).filter((value) => value !== "");
  const keys = order.map((name) => name.toLowerCase());
  if (keys.length < 2) throw new c.UsageError("stages needs at least two stages, earliest first.");
  if (new Set(keys).size !== keys.length) throw new c.UsageError("stages names a stage twice.");
  const position = new Map(keys.map((key, index) => [key, index]));
  const minRecords = options.minRecords === undefined ? MIN_RECORDS : options.minRecords;

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const place = (text) => (position.has(text.toLowerCase()) ? position.get(text.toLowerCase()) : -1);
  const furthestAt = order.map(() => 0);
  const leftOut = new Map();
  let placed = 0;
  let byFurthest = 0;

  table.rows.forEach((row) => {
    const stage = cell(row, "stage");
    const own = place(stage);
    const other = place(cell(row, "furthest"));
    const index = Math.max(own, other);
    if (index === -1) {
      const key = stage.toLowerCase();
      if (!leftOut.has(key)) leftOut.set(key, { stage: stage === "" ? "(empty)" : stage, records: 0 });
      leftOut.get(key).records++;
      return;
    }
    placed++;
    if (own === -1) byFurthest++;
    furthestAt[index]++;
  });

  // Reached a stage: every record placed at that stage or a later one.
  const reached = order.map(() => 0);
  let running = 0;
  for (let index = order.length - 1; index >= 0; index--) {
    running += furthestAt[index];
    reached[index] = running;
  }
  const stages = order.map((name, index) => {
    const last = index === order.length - 1;
    return {
      stage: name,
      reached: reached[index],
      wentOn: last ? null : reached[index + 1],
      rate: last || reached[index] === 0 ? null : reached[index + 1] / reached[index],
      tooFew: !last && reached[index] < minRecords,
    };
  });
  return {
    columns,
    minRecords,
    records: table.rows.length,
    placed,
    byFurthest,
    stages,
    leftOut: Array.from(leftOut.values()).sort((a, b) => b.records - a.records || c.byText(a.stage, b.stage)),
  };
}

const VALUE_CAP = 12;
const rateText = (rate) => (rate === null ? "n/a" : (rate * 100).toFixed(1) + "%");
const ratePercent = (rate) => (rate === null ? null : Number((rate * 100).toFixed(1)));

// Turns a result into { lines, data }. shown: the file name, already cleaned.
function report(shown, table, result) {
  const headers = table.headers;
  const lines = [];
  const out = (line) => lines.push(line);
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);
  const notPlaced = result.records - result.placed;
  const first = result.stages[0];
  const last = result.stages[result.stages.length - 1];
  const overall = first.reached === 0 ? null : last.reached / first.reached;
  const few = result.stages.filter((entry) => entry.tooFew);

  out(`File: ${shown}`);
  out(`Records: ${c.count(result.records)} (${c.count(result.placed)} placed in the stage order, ${c.count(notPlaced)} left out)`);
  out(`Columns used: ${used.join(", ")}`);
  out(`Stage order: ${result.stages.map((entry) => c.show(entry.stage, 40)).join(", ")}`);
  out(NOTE);
  out("");
  const rows = [["Stage", "Reached", "Went on", "To the next stage", "Note"]];
  result.stages.forEach((entry) => rows.push([c.show(entry.stage, 40), c.count(entry.reached), entry.wentOn === null ? "" : c.count(entry.wentOn), entry.wentOn === null ? "" : rateText(entry.rate), entry.tooFew ? "too few to trust" : ""]));
  c.table(rows, [1, 2, 3]).forEach(out);
  out("");
  out(`First stage to last stage: ${c.count(last.reached)} of ${c.count(first.reached)} (${rateText(overall)})`);
  if (few.length > 0) out(`Too few to trust: ${c.plural(few.length, "rate starts", "rates start")} from under ${c.count(result.minRecords)} records. Change the line with min_records.`);
  else out(`Every rate starts from at least ${c.count(result.minRecords)} records.`);
  if (result.columns.furthest !== -1) out(`Placed by the furthest stage column: ${c.plural(result.byFurthest, "record", "records")} whose own stage is not in the order.`);
  const others = result.leftOut.slice(0, VALUE_CAP);
  if (others.length > 0) {
    out(`Left out, stage not in the order: ${others.map((entry) => `${c.show(entry.stage, 40)} (${c.count(entry.records)})`).join(", ")}${result.leftOut.length > VALUE_CAP ? `, and ${c.count(result.leftOut.length - VALUE_CAP)} more` : ""}`);
    out(`The file does not say how far those records got${result.columns.furthest === -1 ? ". Name a column that does with furthest_stage_column" : ""}. Leaving them out makes the rates look higher than they are.`);
  }

  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
  const data = {
    file: shown,
    columns,
    records: result.records,
    placed: result.placed,
    placedByFurthestStage: result.byFurthest,
    leftOut: notPlaced,
    minRecords: result.minRecords,
    stages: result.stages.map((entry) => ({ stage: entry.stage, reached: entry.reached, wentOn: entry.wentOn, ratePercent: ratePercent(entry.rate), tooFewToTrust: entry.tooFew })),
    firstToLastPercent: ratePercent(overall),
    leftOutStages: others.map((entry) => ({ stage: entry.stage, records: entry.records })),
    leftOutStagesNotShown: result.leftOut.length - others.length,
  };
  return { lines, data };
}

module.exports = { analyse, report, COLUMNS, NOTE, MIN_RECORDS };
