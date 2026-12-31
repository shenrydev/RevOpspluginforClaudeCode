// Checks leads against routing rules the user wrote: which owner covers
// which territory. It reports leads that sit with the wrong owner, leads
// with no owner, and leads no rule covers. It moves nothing.
// Pure logic: it takes parsed rows and checked rules and returns a result.
"use strict";

const c = require("./common.js");

const MAX_RULES_BYTES = 64 * 1024;
const MAX_OWNERS = 2000;
const MAX_TERRITORIES = 500;
const MAX_TEXT = 200;
const TOP_KEYS = ["name", "notes", "owners"];
const OWNER_KEYS = ["owner", "territories"];

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "owner", argument: "owner_column", label: "owner", names: ["owner", "lead owner", "owner name", "assigned to", "assigned rep", "sales rep", "rep"] },
  { key: "territory", argument: "territory_column", label: "territory", names: ["territory", "sales territory", "region", "sales region"] },
  { key: "name", argument: "name_column", label: "name", names: ["company", "company name", "account", "account name", "lead name", "lead", "name", "full name"] },
];

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Refuses any key that is not on the list. This also stops "__proto__" and
// the like, and means a rules file has nowhere to put a file name. The key
// is not named in the message, so a .json file that is not a rules file
// gives away nothing about what it holds.
function checkKeys(object, allowed, where) {
  Object.keys(object).forEach((key) => {
    if (!allowed.includes(key)) throw new Error(`${where} has a key that is not allowed. Allowed: ${allowed.join(", ")}.`);
  });
}

function text(value, where, max) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${where} must be text.`);
  if (value.length > (max || MAX_TEXT)) throw new Error(`${where} is too long. The limit is ${max || MAX_TEXT} characters.`);
  return value.trim();
}

// Checks rules text strictly. Returns { ok, rules } or { ok: false, message }.
// rules: { name, owners, covers, territories }.
//   owners: Map from an owner in lower case to { owner, territories, keys }.
//   covers: Map from a territory in lower case to the owners who cover it.
// Names are kept in maps and sets, never as property names on an object.
function parseRules(source) {
  try {
    if (typeof source !== "string" || source.length > MAX_RULES_BYTES) throw new Error("The rules file is too large. The limit is 64 KB.");
    let data;
    try {
      data = JSON.parse(source);
    } catch {
      throw new Error("The rules file is not valid JSON. Check for a missing comma, quote or bracket.");
    }
    if (!isPlainObject(data)) throw new Error('The rules must be an object with "owners".');
    checkKeys(data, TOP_KEYS, "The rules file");
    const name = data.name === undefined ? "" : text(data.name, '"name"');
    if (data.notes !== undefined) text(data.notes, '"notes"', 2000);
    if (!Array.isArray(data.owners) || data.owners.length === 0) throw new Error('"owners" must be a list with at least one owner.');
    if (data.owners.length > MAX_OWNERS) throw new Error(`"owners" may hold at most ${c.count(MAX_OWNERS)} owners.`);

    const owners = new Map();
    const covers = new Map();
    data.owners.forEach((raw, index) => {
      const where = `Owner ${index + 1}`;
      if (!isPlainObject(raw)) throw new Error(`${where} must be an object.`);
      checkKeys(raw, OWNER_KEYS, where);
      const owner = text(raw.owner, `${where} "owner"`);
      if (owners.has(owner.toLowerCase())) throw new Error(`${where} repeats an owner that is already listed. Put all of an owner's territories in one entry.`);
      if (!Array.isArray(raw.territories) || raw.territories.length === 0) throw new Error(`${where} "territories" must be a list with at least one territory.`);
      if (raw.territories.length > MAX_TERRITORIES) throw new Error(`${where} "territories" may hold at most ${MAX_TERRITORIES} territories.`);
      const known = { owner, territories: [], keys: new Set() };
      raw.territories.forEach((value) => {
        const territory = text(typeof value === "number" && Number.isFinite(value) ? String(value) : value, `${where} "territories"`);
        const key = territory.toLowerCase();
        if (known.keys.has(key)) return;
        known.keys.add(key);
        known.territories.push(territory);
        if (!covers.has(key)) covers.set(key, []);
        covers.get(key).push(owner);
      });
      owners.set(owner.toLowerCase(), known);
    });
    return { ok: true, rules: { name, owners, covers, territories: covers.size } };
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

function some(list, max) {
  return list.slice(0, max).map((value) => c.show(value, 40)).join(", ") + (list.length > max ? ", and more" : "");
}

// table: { headers, rows }. rules: what parseRules returned.
// options: { unassigned: [text], columns: { owner, territory, name } }
function analyse(table, rules, options) {
  const headers = table.headers;
  const wanted = options.columns || {};
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, wanted[column.key], column.names, column.argument)));
  if (columns.owner === -1) throw new c.UsageError(`Could not tell which column holds the owner. ${c.columnList(headers)} Name it with owner_column.`);
  if (columns.territory === -1) throw new c.UsageError(`Could not tell which column holds the territory. ${c.columnList(headers)} Name it with territory_column.`);

  let unassigned = [];
  let unassignedShown = [];
  if (options.unassigned !== undefined) {
    unassignedShown = options.unassigned.map((value) => String(value).trim()).filter((value) => value !== "");
    unassigned = unassignedShown.map((value) => value.toLowerCase());
    if (unassigned.length === 0) throw new c.UsageError('unassigned needs at least one value, such as "Unassigned" or the name of a queue.');
  }

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const totals = { wrongOwner: 0, unassigned: 0, noRule: 0 };
  const owners = new Map();
  const uncovered = new Map();
  const flagged = [];
  let matched = 0;

  table.rows.forEach((row, index) => {
    const owner = cell(row, "owner");
    const place = cell(row, "territory");
    const hasOwner = owner !== "" && !unassigned.includes(owner.toLowerCase());
    const holders = place === "" ? null : rules.covers.get(place.toLowerCase()) || null;
    const found = [];
    let entry = null;
    if (hasOwner) {
      const key = owner.toLowerCase();
      if (!owners.has(key)) owners.set(key, { owner, leads: 0, matched: 0, wrongOwner: 0, noRule: 0 });
      entry = owners.get(key);
      entry.leads++;
    } else {
      found.push({ key: "unassigned", text: `${owner === "" ? "No owner" : `No owner (${c.show(owner, 40)})`}${holders ? `. The rules give ${c.show(place, 40)} to ${some(holders, 5)}` : ""}` });
    }
    if (!holders) {
      const key = place.toLowerCase();
      if (!uncovered.has(key)) uncovered.set(key, { territory: place === "" ? "(empty)" : place, leads: 0 });
      uncovered.get(key).leads++;
      if (entry) entry.noRule++;
      found.push({ key: "noRule", text: place === "" ? "No territory, so no rule applies" : `No rule covers the territory ${c.show(place, 40)}` });
    } else if (hasOwner) {
      const known = rules.owners.get(owner.toLowerCase());
      if (known && known.keys.has(place.toLowerCase())) {
        matched++;
        entry.matched++;
      } else {
        entry.wrongOwner++;
        found.push({ key: "wrongOwner", text: `The rules give ${c.show(place, 40)} to ${some(holders, 5)}, not to ${c.show(owner, 40)}${known ? "" : ", who is not in the rules"}` });
      }
    }
    if (found.length === 0) return;
    found.forEach((problem) => totals[problem.key]++);
    flagged.push({ row: c.rowNumber(table, index), name: cell(row, "name"), territory: place, owner, problems: found.map((problem) => problem.text) });
  });

  // Most problems first, then file order.
  const worst = flagged.slice().sort((a, b) => b.problems.length - a.problems.length || a.row - b.row);
  return {
    columns,
    unassigned: unassignedShown,
    leads: table.rows.length,
    matched,
    totals,
    flagged: worst,
    byOwner: Array.from(owners.values()).sort((a, b) => b.wrongOwner - a.wrongOwner || b.leads - a.leads || c.byText(a.owner, b.owner)),
    uncovered: Array.from(uncovered.values()).sort((a, b) => b.leads - a.leads || c.byText(a.territory, b.territory)),
  };
}

const OWNER_CAP = 20;
const TERRITORY_CAP = 20;

// Turns a result into { lines, data }. shown and rulesShown: the two file
// names, already cleaned. limit: rows with problems to list.
function report(shown, rulesShown, table, rules, result, limit) {
  const headers = table.headers;
  const lines = [];
  const out = (line) => lines.push(line);
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);

  out(`File: ${shown}`);
  out(`Leads: ${c.count(result.leads)}`);
  out(`Rules: ${rulesShown}${rules.name ? ` ("${c.show(rules.name, 80)}")` : ""}, ${c.plural(rules.owners.size, "owner", "owners")}, ${c.plural(rules.territories, "territory", "territories")}`);
  out(`Columns used: ${used.join(", ")}`);
  out(`Read as no owner: an empty cell${result.unassigned.length > 0 ? `, ${result.unassigned.map((value) => c.show(value, 40)).join(", ")}` : ""}`);
  out("The rules are the ones in the rules file. This tool checks leads against them and does not judge the rules.");
  out("");
  out(`Leads with a problem: ${c.count(result.flagged.length)} of ${c.count(result.leads)} (${c.percent(result.flagged.length, result.leads)})`);
  out(`Leads with an owner the rules name for their territory: ${c.count(result.matched)} of ${c.count(result.leads)} (${c.percent(result.matched, result.leads)})`);
  out("");
  const problems = [
    { label: "Owner is not one the rules name", leads: result.totals.wrongOwner },
    { label: "No owner", leads: result.totals.unassigned },
    { label: "No rule covers the lead", leads: result.totals.noRule },
  ];
  c.table([["Problem", "Leads"]].concat(problems.map((problem) => [problem.label, c.count(problem.leads)])), [1]).forEach(out);
  out("A lead with two problems is counted in both lines.");

  const owners = result.byOwner.slice(0, OWNER_CAP);
  if (owners.length > 0) {
    out("");
    const rows = [["Owner", "Leads", "As the rules say", "Wrong owner", "No rule"]];
    owners.forEach((entry) => rows.push([c.show(entry.owner, 30), c.count(entry.leads), c.count(entry.matched), c.count(entry.wrongOwner), c.count(entry.noRule)]));
    c.table(rows, [1, 2, 3, 4]).forEach(out);
    if (result.byOwner.length > owners.length) out(`Capped: ${c.plural(result.byOwner.length - owners.length, "more owner is", "more owners are")} not shown.`);
  }
  const territories = result.uncovered.slice(0, TERRITORY_CAP);
  if (territories.length > 0) {
    out("");
    out(`Territories no rule covers: ${territories.map((entry) => `${c.show(entry.territory, 40)} (${c.count(entry.leads)})`).join(", ")}`);
    if (result.uncovered.length > territories.length) out(`Capped: ${c.plural(result.uncovered.length - territories.length, "more territory is", "more territories are")} not shown.`);
  }

  const rows = result.flagged.slice(0, limit);
  if (rows.length > 0) {
    out("");
    out("Rows with problems (most problems first)");
    rows.forEach((lead) => {
      const parts = [c.show(lead.name, 40), c.show(lead.territory, 24) || "(no territory)", c.show(lead.owner, 24) || "(no owner)"].filter((part) => part !== "");
      out(`  row ${String(lead.row).padEnd(6)} ${parts.join(" | ")}`);
      out(`             ${lead.problems.join("; ")}`);
    });
  }
  if (result.flagged.length > rows.length) out(`Capped: ${c.plural(result.flagged.length - rows.length, "more row with a problem is", "more rows with a problem are")} not shown.`);

  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
  const data = {
    file: shown,
    rules: rulesShown,
    rulesName: rules.name,
    ownersInRules: rules.owners.size,
    territoriesInRules: rules.territories,
    columns,
    leads: result.leads,
    matched: result.matched,
    withProblems: result.flagged.length,
    wrongOwner: result.totals.wrongOwner,
    unassigned: result.totals.unassigned,
    noRule: result.totals.noRule,
    byOwner: owners.map((entry) => ({ owner: entry.owner, leads: entry.leads, matched: entry.matched, wrongOwner: entry.wrongOwner, noRule: entry.noRule })),
    ownersNotShown: result.byOwner.length - owners.length,
    territoriesNoRuleCovers: territories.map((entry) => ({ territory: entry.territory, leads: entry.leads })),
    territoriesNotShown: result.uncovered.length - territories.length,
    rows: rows.map((lead) => ({ row: lead.row, name: lead.name, territory: lead.territory, owner: lead.owner, problems: lead.problems })),
    rowsNotShown: result.flagged.length - rows.length,
  };
  return { lines, data };
}

module.exports = { parseRules, analyse, report, COLUMNS, MAX_RULES_BYTES };
