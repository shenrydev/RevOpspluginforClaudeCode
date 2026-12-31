// Measures how long closed deals took, in a table of opportunities: the
// median and 90th percentile days from the created date to the close date,
// for won and lost deals, overall and by one column. Rows whose close date
// is before the created date are counted and left out.
// Pure logic: it takes parsed rows and options and returns a result.
"use strict";

const c = require("./common.js");

const NOTE = "Days are whole calendar days from the created date to the close date. A group with few deals gives a rough number, so read the deal count beside it.";

// Whole header names, best first. A header must equal one of these.
// The sales cycle script in GTM Agent Skills guesses from the same lists.
const COLUMNS = [
  { key: "created", argument: "created_column", label: "created", names: ["created date", "created", "created at", "create date", "date created", "created on", "open date", "opened"] },
  { key: "closed", argument: "closed_column", label: "closed", names: ["close date", "closed date", "closing date", "closed", "closed at", "date closed", "closed on", "actual close date"] },
  { key: "result", argument: "result_column", label: "result", names: ["outcome", "result", "won lost", "win loss", "stage", "stage name", "deal stage", "opportunity stage", "sales stage", "status"] },
];

// The two results that are measured.
const RESULTS = [
  { key: "won", argument: "won_values", label: "Won" },
  { key: "lost", argument: "lost_values", label: "Lost" },
];

// Text in lower case with punctuation turned into single spaces, so that
// "Closed Won", "closed-won" and "CLOSED_WON" are one value.
function plain(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// "won", "lost" or null for a deal that is neither.
// With no list of values given, the words decide: the whole word won or lost
// anywhere in the value, so "7 - Closed Won" and "Deal Won" are won. "Not won"
// counts as lost, and a value that holds both words is left out, because it
// cannot be told apart. A value that is only "win" or "loss" counts too.
// The sales cycle script in GTM Agent Skills reads a value by the same rule.
const WON_WORD = /\b(closed)?won\b/;
const LOST_WORD = /\b(closed)?lost\b/;
const NOT_WON = /\b(not|non|no|never)[\s_-]*won\b|\bunwon\b/;
const WON_EXACT = ["won", "closed won", "win"];
const LOST_EXACT = ["lost", "closed lost", "loss"];
function wordOutcome(text) {
  const words = text.replace(/['\u2019]/g, "");
  if (NOT_WON.test(words)) return "lost";
  const won = WON_WORD.test(words);
  const lost = LOST_WORD.test(words);
  if (won && lost) return null;
  if (won || lost) return won ? "won" : "lost";
  const exact = plain(words);
  return WON_EXACT.includes(exact) ? "won" : LOST_EXACT.includes(exact) ? "lost" : null;
}

// wonList and lostList: the plain values the caller gave for each result, or
// null. A list is matched exactly. A result with no list keeps the word rule.
function outcomeOf(value, wonList, lostList) {
  const text = String(value).trim().toLowerCase();
  if (wonList || lostList) {
    const exact = plain(text);
    if (wonList ? wonList.includes(exact) : wordOutcome(text) === "won") return "won";
    if (lostList ? lostList.includes(exact) : wordOutcome(text) === "lost") return "lost";
    return null;
  }
  return wordOutcome(text);
}

// The values the caller gave for won and for lost, as plain text, or null
// for a result that was not given. Returns { won, lost }.
function resultLists(options) {
  const lists = { won: null, lost: null };
  RESULTS.forEach((result) => {
    const given = options[result.key + "Values"];
    if (given === undefined) return;
    const names = given.map((value) => String(value).trim()).filter((value) => value !== "");
    if (names.length === 0) throw new c.UsageError(`${result.argument} needs at least one value.`);
    lists[result.key] = names.map(plain);
    if (lists[result.key].includes("")) throw new c.UsageError(`${result.argument} has a value with no letters or digits in it.`);
  });
  // A value cannot mean both. That covers a value given for one result that
  // the other result's list, or the word rule in its place, also takes.
  RESULTS.forEach((result) => {
    const other = result.key === "won" ? "lost" : "won";
    (lists[result.key] || []).forEach((value) => {
      const clash = lists[other] ? lists[other].includes(value) : wordOutcome(value) === other;
      if (clash) throw new c.UsageError(`The result value "${c.show(value, 40)}" is listed for both won and lost. Give each value to one of them with won_values and lost_values.`);
    });
  });
  return lists;
}

const blank = () => ({ won: [], lost: [] });

// The numbers for one list of day counts.
function measure(days) {
  const sorted = days.slice().sort((a, b) => a - b);
  return { deals: sorted.length, median: c.median(sorted), p90: c.percentile(sorted, 0.9), shortest: sorted.length ? sorted[0] : null, longest: sorted.length ? sorted[sorted.length - 1] : null };
}

// table: { headers, rows }.
// options: { segment, dayFirst, wonValues: [text], lostValues: [text],
//            columns: { created, closed, result } }
// segment is a header or a position. It is never guessed.
function analyse(table, options) {
  const headers = table.headers;
  const wanted = options.columns || {};
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, wanted[column.key], column.names, column.argument)));
  COLUMNS.forEach((column) => {
    if (columns[column.key] === -1) throw new c.UsageError(`Could not tell which column holds the ${column.label === "result" ? "result, won or lost" : column.label + " date"}. ${c.columnList(headers)} Name it with ${column.argument}.`);
  });
  columns.segment = options.segment === undefined ? -1 : c.chooseColumn(headers, options.segment, [], "segment_column");
  const lists = resultLists(options);

  const cell = (row, index) => (index === -1 ? "" : row[index].trim());
  const overall = blank();
  const segments = new Map();
  const counts = { won: 0, lost: 0, other: 0 };
  const before = { won: 0, lost: 0, rows: [] };
  const noDate = { won: 0, lost: 0 };
  let unreadable = 0;

  table.rows.forEach((row, index) => {
    const written = cell(row, columns.result);
    const result = outcomeOf(written, lists.won, lists.lost);
    if (result === null) {
      counts.other++;
      return;
    }
    counts[result]++;
    const createdText = cell(row, columns.created);
    const closedText = cell(row, columns.closed);
    if (createdText === "" || closedText === "") {
      noDate[result]++;
      return;
    }
    const created = c.parseDate(createdText, options.dayFirst);
    const closed = c.parseDate(closedText, options.dayFirst);
    if (!created || !closed) {
      unreadable++;
      return;
    }
    const days = c.dayNumber(closed) - c.dayNumber(created);
    if (days < 0) {
      before[result]++;
      before.rows.push(c.rowNumber(table, index));
      return;
    }
    overall[result].push(days);
    if (columns.segment !== -1) {
      const name = cell(row, columns.segment);
      const key = name.toLowerCase();
      if (!segments.has(key)) segments.set(key, Object.assign({ segment: name === "" ? "(empty)" : name }, blank()));
      segments.get(key)[result].push(days);
    }
  });

  return {
    columns,
    wonList: lists.won,
    lostList: lists.lost,
    deals: table.rows.length,
    counts,
    won: measure(overall.won),
    lost: measure(overall.lost),
    both: measure(overall.won.concat(overall.lost)),
    before,
    noDate,
    unreadable,
    bySegment: Array.from(segments.values())
      .map((entry) => ({ segment: entry.segment, won: measure(entry.won), lost: measure(entry.lost) }))
      .sort((a, b) => b.won.deals + b.lost.deals - (a.won.deals + a.lost.deals) || c.byText(a.segment, b.segment)),
  };
}

const ROW_CAP = 10;
const WON_RULE = 'any value with the word "won" in it, unless "not" or "no" comes before it, or the value "win"';
const LOST_RULE = 'any value with the word "lost" in it, or the value "loss"';
const days = (number) => (number === null ? "n/a" : c.count(number));

// Turns a result into { lines, data }. shown: the file name, already cleaned.
// limit: segments to list.
function report(shown, table, result, limit) {
  const headers = table.headers;
  const lines = [];
  const out = (line) => lines.push(line);
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);
  if (result.columns.segment !== -1) used.push(`${c.show(headers[result.columns.segment], 40)} (segment)`);
  const beforeTotal = result.before.won + result.before.lost;
  const noDateTotal = result.noDate.won + result.noDate.lost;

  out(`File: ${shown}`);
  out(`Deals: ${c.count(result.deals)} (${c.count(result.counts.won)} won, ${c.count(result.counts.lost)} lost, ${c.count(result.counts.other)} neither and not measured)`);
  out(`Columns used: ${used.join(", ")}`);
  out(`Won means: ${result.wonList ? result.wonList.map((name) => c.show(name, 40)).join(", ") : WON_RULE}`);
  out(`Lost means: ${result.lostList ? result.lostList.map((name) => c.show(name, 40)).join(", ") : LOST_RULE}`);
  out(NOTE);
  out("");
  const rows = [["Result", "Deals measured", "Median days", "90th percentile", "Shortest", "Longest"]];
  [["Won", result.won], ["Lost", result.lost], ["Won and lost", result.both]].forEach(([label, entry]) => rows.push([label, c.count(entry.deals), days(entry.median), days(entry.p90), days(entry.shortest), days(entry.longest)]));
  c.table(rows, [1, 2, 3, 4, 5]).forEach(out);
  out("");
  const shownRows = result.before.rows.slice(0, ROW_CAP);
  out(
    `Close date before the created date: ${c.plural(beforeTotal, "row", "rows")} (${c.count(result.before.won)} won, ${c.count(result.before.lost)} lost)${beforeTotal > 0 ? `, left out. ${shownRows.length === 1 ? "Row" : "Rows"} ${shownRows.join(", ")}${result.before.rows.length > shownRows.length ? `, and ${c.count(result.before.rows.length - shownRows.length)} more` : ""}.` : "."}`,
  );
  if (noDateTotal > 0) out(`No created date or no close date: ${c.plural(noDateTotal, "won or lost row", "won or lost rows")}, left out.`);
  if (result.unreadable > 0) out(`Could not read a date: ${c.plural(result.unreadable, "won or lost row", "won or lost rows")}, left out.`);

  const segments = result.bySegment.slice(0, limit);
  if (segments.length > 0) {
    out("");
    const segmentRows = [[c.show(headers[result.columns.segment], 30), "Won", "Median", "90th", "Lost", "Median", "90th"]];
    segments.forEach((entry) => segmentRows.push([c.show(entry.segment, 30), c.count(entry.won.deals), days(entry.won.median), days(entry.won.p90), c.count(entry.lost.deals), days(entry.lost.median), days(entry.lost.p90)]));
    c.table(segmentRows, [1, 2, 3, 4, 5, 6]).forEach(out);
  }
  if (result.bySegment.length > segments.length) out(`Capped: ${c.plural(result.bySegment.length - segments.length, "more segment is", "more segments are")} not shown.`);

  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = headers[result.columns[column.key]]));
  columns.segment = result.columns.segment === -1 ? null : headers[result.columns.segment];
  const numbers = (entry) => ({ deals: entry.deals, medianDays: entry.median, p90Days: entry.p90, shortestDays: entry.shortest, longestDays: entry.longest });
  const data = {
    file: shown,
    columns,
    wonValues: result.wonList,
    lostValues: result.lostList,
    deals: result.deals,
    won: result.counts.won,
    lost: result.counts.lost,
    notWonOrLost: result.counts.other,
    measured: { won: numbers(result.won), lost: numbers(result.lost), wonAndLost: numbers(result.both) },
    closeBeforeCreated: { rows: beforeTotal, won: result.before.won, lost: result.before.lost, rowNumbers: shownRows, rowNumbersNotShown: result.before.rows.length - shownRows.length },
    noDate: noDateTotal,
    couldNotReadDate: result.unreadable,
    bySegment: segments.map((entry) => ({ segment: entry.segment, won: numbers(entry.won), lost: numbers(entry.lost) })),
    segmentsNotShown: result.bySegment.length - segments.length,
  };
  return { lines, data };
}

module.exports = { analyse, report, plain, outcomeOf, COLUMNS, NOTE };
