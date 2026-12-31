#!/usr/bin/env node
// Checks the UTM tags on a list of links. It reads the links as text.
// It never opens, fetches or follows a link.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: { "--column": "column", "--mediums": "mediums", "--limit": "limit", "--out": "out" },
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const DEFAULT_MEDIUMS = ["email", "cpc", "paid_social", "organic_social", "social", "display", "affiliate", "referral", "partner", "video", "sms", "event", "print", "qr"];

const HELP = `utm.js: check the UTM tags on a list of links.

Usage:
  node utm.js <links.csv or links.txt> [options]

The file is either one link per line, or a CSV with a column of links.

What it reports:
  links with no UTM tags at all
  links with no utm_source, utm_medium or utm_campaign
  a tag that appears twice in one link
  a tag name that is not lower case, such as UTM_Source
  values with spaces or characters other than letters, digits, - _ and .
  the same value written more than one way, such as Email and email,
  or paid-social and paid_social
  a utm_medium that is not on your allowed list
  lines that are not a web link

Options:
  --column <column>     The CSV column that holds the links. Default: guessed.
  --mediums <a,b,c>     Your allowed utm_medium values. This replaces the
                        default list: ${DEFAULT_MEDIUMS.join(", ")}.
  --limit <n>           Rows with problems to print. Default 10.
  --out <file.csv>      Save every link that has a problem, with the problems.
  --force               Allow --out to replace a file that exists.
  --json                Print the result as JSON.
  --help                Show this text.

Links are only read as text. No link is ever opened. Nothing is sent anywhere.
The input file is never changed.
Exit codes: 0 done, 2 could not run.`;

const URL_COLUMNS = ["url", "link", "links", "urls", "landing page url", "destination url", "final url", "tracking url", "tracked url", "full url", "link url"];
const REQUIRED = ["utm_source", "utm_medium", "utm_campaign"];
const TAGS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "utm_id"];
const MAX_LINK = 4000;

function decode(text) {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
}

// Reads one link as text. Returns { ok: false } or { ok: true, tags, problems }.
// tags: Map of tag name to its first value. problems: list of { key, text }.
function inspect(raw) {
  const text = raw.trim();
  if (text.length > MAX_LINK || !/^https?:\/\/[^\s/?#]+/i.test(text)) return { ok: false };
  const afterQuestion = text.indexOf("?") === -1 ? "" : text.slice(text.indexOf("?") + 1);
  const query = afterQuestion.split("#")[0];
  const tags = new Map();
  const problems = [];
  const seen = new Map();
  query.split("&").forEach((pair) => {
    if (pair === "") return;
    const equals = pair.indexOf("=");
    const rawKey = decode(equals === -1 ? pair : pair.slice(0, equals)).trim();
    const key = rawKey.toLowerCase();
    if (!TAGS.includes(key)) return;
    const value = decode(equals === -1 ? "" : pair.slice(equals + 1));
    seen.set(key, (seen.get(key) || 0) + 1);
    if (seen.get(key) === 2) problems.push({ key: "duplicate", text: `${key} appears more than once` });
    if (rawKey !== key && !problems.some((problem) => problem.key === "tagCase" && problem.tag === key)) {
      problems.push({ key: "tagCase", tag: key, text: `Tag name ${rawKey} is not lower case` });
    }
    if (seen.get(key) > 1) return;
    tags.set(key, value);
    if (value.trim() !== "" && /[^A-Za-z0-9._-]/.test(value)) {
      problems.push({ key: "unsafe", text: `${key} value "${value}" has ${/\s/.test(value) ? "a space" : "a character other than letters, digits, - _ and ."}` });
    }
  });
  // A link with no tags at all is its own case. It is often a link that was
  // never meant to be tagged, such as one between pages of the same site.
  if (seen.size === 0) return { ok: true, tags, problems: [{ key: "untagged", text: "No UTM tags at all" }] };
  REQUIRED.forEach((tag) => {
    if (!tags.has(tag)) problems.push({ key: "missing_" + tag, text: `Missing ${tag}` });
    else if (tags.get(tag).trim() === "") problems.push({ key: "missing_" + tag, text: `${tag} is empty` });
  });
  return { ok: true, tags, problems };
}

// Two values are the same word when they match after dropping letter case and
// the separators - _ . and space.
function wordKey(value) {
  return value.toLowerCase().replace(/[-_.\s]+/g, "");
}

function readLinks(file, options, session) {
  const text = c.readInput(file, session);
  const firstLine = (text.split(/\r?\n/).find((line) => line.trim() !== "") || "").trim();
  const linesMode = options.column === undefined && (/^https?:\/\//i.test(firstLine) || !/\.csv$/i.test(file));
  if (linesMode) {
    const links = [];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      if (lines[index].trim() === "") continue;
      if (links.length >= c.MAX_ROWS) throw new c.UsageError(`${c.show(file, 200)} has more than ${c.count(c.MAX_ROWS)} links. Split it and run each part.`);
      links.push({ row: index + 1, link: lines[index].trim() });
    }
    if (links.length === 0) throw new c.UsageError(`${c.show(file, 200)}: That file is empty.`);
    return { links, source: "one link per line", rowWord: "line" };
  }
  const table = c.parseTable(file, text);
  const column = c.chooseColumn(table.headers, options.column, URL_COLUMNS, "--column");
  if (column === -1) throw new c.UsageError(`Could not tell which column holds the links. ${c.columnList(table.headers)} Name it with --column.`);
  return {
    links: table.rows.map((row, index) => ({ row: c.rowNumber(table, index), link: row[column].trim() })).filter((entry) => entry.link !== ""),
    source: `column ${c.show(table.headers[column], 40)}`,
    rowWord: "row",
    empty: table.rows.filter((row) => row[column].trim() === "").length,
  };
}

function analyse(links, options) {
  let mediums = DEFAULT_MEDIUMS;
  if (options.mediums !== undefined) {
    mediums = String(options.mediums)
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter((value) => value !== "");
    if (mediums.length === 0) throw new c.UsageError("--mediums needs at least one value, such as --mediums email,cpc,social.");
  }

  // values: tag -> wordKey -> spelling -> count
  const values = new Map(TAGS.map((tag) => [tag, new Map()]));
  const entries = links.map((entry) => {
    const result = inspect(entry.link);
    const item = { row: entry.row, link: entry.link, ok: result.ok, tags: result.ok ? result.tags : new Map(), problems: result.ok ? result.problems : [{ key: "unreadable", text: "Not a web link that starts with http:// or https://" }] };
    item.tags.forEach((value, tag) => {
      const spelling = value.trim();
      if (spelling === "") return;
      const words = values.get(tag);
      const key = wordKey(spelling);
      if (!words.has(key)) words.set(key, new Map());
      words.get(key).set(spelling, (words.get(key).get(spelling) || 0) + 1);
    });
    return item;
  });

  // A value written more than one way. The most used spelling is taken as the
  // intended one, the first seen when there is a tie. Links that use another
  // spelling are flagged.
  const variants = [];
  const preferred = new Map(TAGS.map((tag) => [tag, new Map()]));
  values.forEach((words, tag) => {
    words.forEach((spellings, key) => {
      if (spellings.size < 2) return;
      const list = Array.from(spellings, ([value, links]) => ({ value, links }));
      const most = list.reduce((best, item) => (item.links > best.links ? item : best), list[0]);
      const caseOnly = new Set(list.map((item) => item.value.toLowerCase())).size === 1;
      preferred.get(tag).set(key, most.value);
      variants.push({ tag, mostUsed: most.value, differBy: caseOnly ? "letter case" : "separator", spellings: list.sort((a, b) => b.links - a.links) });
    });
  });
  entries.forEach((item) => {
    item.tags.forEach((value, tag) => {
      const spelling = value.trim();
      const most = preferred.get(tag).get(wordKey(spelling));
      if (spelling !== "" && most !== undefined && most !== spelling) {
        item.problems.push({ key: "inconsistent", text: `${tag} "${spelling}" is written "${most}" on other links` });
      }
    });
    const medium = (item.tags.get("utm_medium") || "").trim();
    if (medium !== "" && !mediums.includes(medium.toLowerCase())) item.problems.push({ key: "medium", text: `utm_medium "${medium}" is not on the allowed list` });
  });

  const kinds = [
    { key: "untagged", label: "No UTM tags at all" },
    { key: "missing_utm_source", label: "Missing utm_source" },
    { key: "missing_utm_medium", label: "Missing utm_medium" },
    { key: "missing_utm_campaign", label: "Missing utm_campaign" },
    { key: "duplicate", label: "A tag appears more than once" },
    { key: "tagCase", label: "Tag name not in lower case" },
    { key: "unsafe", label: "Value has a space or an unusual character" },
    { key: "inconsistent", label: "Value written differently on other links" },
    { key: "medium", label: "utm_medium not on the allowed list" },
    { key: "unreadable", label: "Not a web link" },
  ];
  const problems = kinds.map((kind) => ({ key: kind.key, label: kind.label, links: entries.filter((item) => item.problems.some((problem) => problem.key === kind.key)).length }));
  const inUse = REQUIRED.map((tag) => {
    const totals = new Map();
    values.get(tag).forEach((spellings) => spellings.forEach((links, value) => totals.set(value, links)));
    return { tag, values: Array.from(totals, ([value, links]) => ({ value, links })).sort((a, b) => b.links - a.links || c.byText(a.value, b.value)) };
  });
  const flagged = entries.filter((item) => item.problems.length > 0);
  return { mediums, mediumsFromUser: options.mediums !== undefined, total: entries.length, flagged, problems, variants, inUse };
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const read = readLinks(file, options, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(read.links, options);
  const rowTitle = read.rowWord === "line" ? "Line" : "Row";

  if (options.out !== undefined) {
    const rows = [[rowTitle, "Link", "Problems"]];
    result.flagged.forEach((item) => rows.push([item.row, item.link, item.problems.map((problem) => problem.text).join("; ")]));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    session.out(
      c.toJson({
        file,
        source: read.source,
        links: result.total,
        rowsWithNoLink: read.empty || 0,
        withProblems: result.flagged.length,
        problems: result.problems.map((problem) => ({ problem: problem.label, links: problem.links })),
        writtenMoreThanOneWay: result.variants,
        valuesInUse: result.inUse,
        allowedMediums: result.mediums,
        rows: result.flagged.map((item) => ({ [read.rowWord]: item.row, link: item.link, problems: item.problems.map((problem) => problem.text) })),
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Links: ${c.count(result.total)} (${read.source})${read.empty ? `. ${c.plural(read.empty, "row has", "rows have")} no link and ${read.empty === 1 ? "was" : "were"} skipped.` : ""}`);
  out("Links are read as text only. None was opened.");
  out("");
  out(`Links with a problem: ${c.count(result.flagged.length)} of ${c.count(result.total)} (${c.percent(result.flagged.length, result.total)})`);
  out("");
  const rows = [["Problem", "Links"]];
  result.problems.forEach((problem) => rows.push([problem.label, c.count(problem.links)]));
  c.table(rows, [1]).forEach(out);
  out("A link with two problems is counted in both lines.");

  if (result.variants.length > 0) {
    out("");
    out("Values written more than one way");
    result.variants.forEach((variant) => {
      const spellings = variant.spellings.map((item) => `"${c.show(item.value, 40)}" (${c.count(item.links)})`).join(", ");
      out(`  ${variant.tag}: ${spellings}. They differ by ${variant.differBy}.`);
    });
  }
  out("");
  out("Values in use");
  result.inUse.forEach((entry) => {
    const shown = entry.values.slice(0, 12).map((item) => `${c.show(item.value, 40)} (${c.count(item.links)})`);
    out(`  ${entry.tag}: ${shown.length > 0 ? shown.join(", ") : "none"}${entry.values.length > 12 ? `, and ${c.count(entry.values.length - 12)} more` : ""}`);
  });
  out(`Allowed utm_medium values${result.mediumsFromUser ? "" : " (the default list. Replace it with --mediums)"}: ${result.mediums.map((value) => c.show(value, 40)).join(", ")}`);

  if (limit > 0 && result.flagged.length > 0) {
    out("");
    out(`${rowTitle}s with problems`);
    result.flagged.slice(0, limit).forEach((item) => {
      out(`  ${read.rowWord} ${String(item.row).padEnd(6)} ${c.show(item.link, 110)}`);
      out(`             ${item.problems.map((problem) => c.show(problem.text, 120)).join("; ")}`);
    });
    if (result.flagged.length > limit) out(`...and ${c.count(result.flagged.length - limit)} more. Use --limit or --out to see them all.`);
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.flagged.length, "link", "links")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, inspect, analyse, wordKey, DEFAULT_MEDIUMS };
if (require.main === module) c.main(run);
