// Checks the UTM tags on a list of links. It reads the links as text.
// It has no code that could open or follow a link.
// Pure logic: it takes text or parsed rows and returns a result.
"use strict";

const c = require("./common.js");

const DEFAULT_MEDIUMS = ["email", "cpc", "paid_social", "organic_social", "social", "display", "affiliate", "referral", "partner", "video", "sms", "event", "print", "qr"];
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

// Pulls the links out of a file that has already been read.
// name: the file name. text: its text. column: the column the caller named,
// if any. parseTable(text): turns CSV text into { headers, rows }.
// maxRows: the most links a file may hold.
// A file is read as one link per line when its first line is a link or its
// name ends in .txt, unless a column was named.
function readLinks(name, text, column, parseTable, maxRows) {
  const firstLine = (text.split(/\r?\n/).find((line) => line.trim() !== "") || "").trim();
  const linesMode = column === undefined && (/^https?:\/\//i.test(firstLine) || /\.txt$/i.test(name));
  if (linesMode) {
    const links = [];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      if (lines[index].trim() === "") continue;
      if (links.length >= maxRows) throw new c.UsageError(`${c.show(name, 200)} has more than ${c.count(maxRows)} links. Split it and run each part.`);
      links.push({ row: index + 1, link: lines[index].trim() });
    }
    if (links.length === 0) throw new c.UsageError(`${c.show(name, 200)}: That file is empty.`);
    return { links, source: "one link per line", rowWord: "line", empty: 0 };
  }
  const table = parseTable(text);
  const index = c.chooseColumn(table.headers, column, URL_COLUMNS, "column");
  if (index === -1) throw new c.UsageError(`Could not tell which column holds the links. ${c.columnList(table.headers)} Name it with the column argument.`);
  return {
    links: table.rows.map((row, position) => ({ row: c.rowNumber(table, position), link: row[index].trim() })).filter((entry) => entry.link !== ""),
    source: `column ${c.show(table.headers[index], 40)}`,
    rowWord: "row",
    empty: table.rows.filter((row) => row[index].trim() === "").length,
  };
}

function analyse(links, options) {
  let mediums = DEFAULT_MEDIUMS;
  if (options.mediums !== undefined) {
    mediums = options.mediums.map((value) => String(value).trim().toLowerCase()).filter((value) => value !== "");
    if (mediums.length === 0) throw new c.UsageError("mediums needs at least one value, such as email.");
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

const VALUE_CAP = 12;
const VARIANT_CAP = 20;

// Turns a result into { lines, data }: the text summary and the same numbers
// as an object. shown: the file name, already cleaned. read: what readLinks
// returned. limit: rows with problems to list.
function report(shown, read, result, limit) {
  const lines = [];
  const out = (line) => lines.push(line);
  const rowTitle = read.rowWord === "line" ? "Line" : "Row";

  out(`File: ${shown}`);
  out(`Links: ${c.count(result.total)} (${read.source})${read.empty ? `. ${c.plural(read.empty, "row has", "rows have")} no link and ${read.empty === 1 ? "was" : "were"} skipped.` : ""}`);
  out("Links are read as text only. None was opened.");
  out("");
  out(`Links with a problem: ${c.count(result.flagged.length)} of ${c.count(result.total)} (${c.percent(result.flagged.length, result.total)})`);
  out("");
  const rows = [["Problem", "Links"]];
  result.problems.forEach((problem) => rows.push([problem.label, c.count(problem.links)]));
  c.table(rows, [1]).forEach(out);
  out("A link with two problems is counted in both lines.");

  const variants = result.variants.slice(0, VARIANT_CAP);
  if (variants.length > 0) {
    out("");
    out("Values written more than one way");
    variants.forEach((variant) => {
      const spellings = variant.spellings.slice(0, VALUE_CAP).map((item) => `"${c.show(item.value, 40)}" (${c.count(item.links)})`).join(", ");
      out(`  ${variant.tag}: ${spellings}. They differ by ${variant.differBy}.`);
    });
    if (result.variants.length > variants.length) out(`Capped: ${c.plural(result.variants.length - variants.length, "more value is", "more values are")} not shown.`);
  }
  out("");
  out("Values in use");
  result.inUse.forEach((entry) => {
    const listed = entry.values.slice(0, VALUE_CAP).map((item) => `${c.show(item.value, 40)} (${c.count(item.links)})`);
    out(`  ${entry.tag}: ${listed.length > 0 ? listed.join(", ") : "none"}${entry.values.length > VALUE_CAP ? `, and ${c.count(entry.values.length - VALUE_CAP)} more` : ""}`);
  });
  out(`Allowed utm_medium values${result.mediumsFromUser ? "" : " (the default list)"}: ${result.mediums.map((value) => c.show(value, 40)).join(", ")}`);

  const flagged = result.flagged.slice(0, limit);
  if (flagged.length > 0) {
    out("");
    out(`${rowTitle}s with problems`);
    flagged.forEach((item) => {
      out(`  ${read.rowWord} ${String(item.row).padEnd(6)} ${c.show(item.link, 110)}`);
      out(`             ${item.problems.map((problem) => c.show(problem.text, 120)).join("; ")}`);
    });
  }
  if (result.flagged.length > flagged.length) out(`Capped: ${c.plural(result.flagged.length - flagged.length, "more link with a problem is", "more links with a problem are")} not shown.`);

  const data = {
    file: shown,
    source: read.source,
    links: result.total,
    rowsWithNoLink: read.empty,
    withProblems: result.flagged.length,
    problems: result.problems.map((problem) => ({ problem: problem.label, links: problem.links })),
    writtenMoreThanOneWay: variants.map((variant) => ({ tag: variant.tag, mostUsed: variant.mostUsed, differBy: variant.differBy, spellings: variant.spellings.slice(0, VALUE_CAP) })),
    valuesInUse: result.inUse.map((entry) => ({ tag: entry.tag, values: entry.values.slice(0, VALUE_CAP), valuesNotShown: Math.max(0, entry.values.length - VALUE_CAP) })),
    allowedMediums: result.mediums,
    rows: flagged.map((item) => ({ [read.rowWord]: item.row, link: c.show(item.link, 300), problems: item.problems.map((problem) => c.show(problem.text, 200)) })),
    rowsNotShown: result.flagged.length - flagged.length,
  };
  return { lines, data };
}

module.exports = { inspect, analyse, readLinks, report, wordKey, DEFAULT_MEDIUMS, URL_COLUMNS };
