#!/usr/bin/env node
// Checks how leads in a CSV export were handed out: who has none, how they
// are spread across owners, whether each sits with an owner who covers its
// territory, and how long assignment took.
// Reads one file and an optional rules file, prints a report, and writes only
// where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--rules": "rules",
    "--today": "today",
    "--by": "by",
    "--assign-hours": "assignHours",
    "--unassigned": "unassigned",
    "--owner": "owner",
    "--territory": "territory",
    "--created": "created",
    "--assigned": "assigned",
    "--name": "name",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
  repeat: ["by"],
};

const HELP = `routing.js: check how leads were handed out to owners.

Usage:
  node routing.js <leads.csv> [options]

What it reports:
  leads with no owner, how leads are spread across owners against an even
  split, leads whose territory is not one the owner covers (with --rules),
  and the time from created to assigned when the file has both.

Options:
  --rules <file>         Which territories each owner covers, as JSON or CSV.
                         Without it the territory check does not run.
  --by <column>          Also show the spread inside each value of a column,
                         such as Territory or Source. Can be given up to 3 times.
  --assign-hours <n>     Flag leads that took more than n hours to be assigned.
                         There is no default. Without it nothing is flagged as slow.
  --unassigned <a,b,c>   Owner values that mean no owner, such as "Unassigned"
                         or the name of a queue. An empty cell always does.
  --today YYYY-MM-DD     The date to count from when saying how long a lead has
                         had no owner. Default: this machine's date. Pass it so
                         the same file gives the same answer later.
  --day-first            Read 3/4/2026 as 3 April, not March 4.
  --limit <n>            Flagged rows to print. Default 10.
  --out <file.csv>       Save every flagged row with a "Problems" column.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --owner --territory --created --assigned --name

The rules file, as JSON:
  {
    "name": "Example territories",
    "owners": [
      { "owner": "Ada Example", "territories": ["West", "Mountain"] },
      { "owner": "Bo Example", "territories": ["East"] }
    ]
  }
or as CSV with an Owner column and a Territory column, one pair per row.
Names are compared without regard to letter case. An owner who is not in the
rules is not checked.

An even split is a yardstick, not a target. Routing is often weighted on
purpose, and the script cannot know that.

The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

const MAX_RULES_BYTES = 64 * 1024;
const MAX_OWNERS = 2000;
const MAX_TERRITORIES = 500;
const MAX_TEXT = 200;
const TOP_KEYS = ["name", "notes", "owners"];
const OWNER_KEYS = ["owner", "territories"];

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "owner", option: "--owner", label: "owner", names: ["owner", "lead owner", "owner name", "assigned to", "assigned rep", "sales rep", "rep"] },
  { key: "territory", option: "--territory", label: "territory", names: ["territory", "sales territory", "region", "sales region"] },
  {
    key: "created",
    option: "--created",
    label: "created",
    names: ["created at", "created", "created date", "create date", "created time", "date created", "lead created", "lead created at", "submitted at", "received at"],
  },
  {
    key: "assigned",
    option: "--assigned",
    label: "assigned",
    names: ["assigned at", "assigned date", "assigned time", "date assigned", "owner assigned at", "owner assigned date", "assignment date", "routed at", "routed date"],
  },
  { key: "name", option: "--name", label: "name", names: ["company", "company name", "account", "account name", "lead name", "lead", "name", "full name"] },
];

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Refuses any key that is not on the list. This also stops "__proto__" and
// the like, and means a rules file has nowhere to put a file name.
function checkKeys(object, allowed, where) {
  Object.keys(object).forEach((key) => {
    if (!allowed.includes(key)) throw new Error(`${where} has a key that is not allowed: "${key}". Allowed: ${allowed.join(", ")}.`);
  });
}

function text(value, where, max) {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${where} must be text.`);
  if (value.length > (max || MAX_TEXT)) throw new Error(`${where} is too long. The limit is ${max || MAX_TEXT} characters.`);
  return value.trim();
}

// Turns a checked list of { owner, territories } into the lookups the check uses.
// merge: rows of a CSV for one owner add up. In JSON an owner may appear once.
function buildRules(name, list, merge) {
  const owners = new Map();
  list.forEach((entry) => {
    const key = entry.owner.toLowerCase();
    if (owners.has(key) && !merge) throw new Error(`Two entries are for the owner "${entry.owner}". Put all of their territories in one entry.`);
    if (!owners.has(key)) owners.set(key, { owner: entry.owner, territories: [], keys: new Set() });
    const known = owners.get(key);
    entry.territories.forEach((territory) => {
      if (known.keys.has(territory.toLowerCase())) return;
      known.keys.add(territory.toLowerCase());
      known.territories.push(territory);
    });
    if (known.territories.length > MAX_TERRITORIES) throw new Error(`"${entry.owner}" has more than ${MAX_TERRITORIES} territories.`);
  });
  if (owners.size === 0) throw new Error("The rules name no owner.");
  if (owners.size > MAX_OWNERS) throw new Error(`The rules may name at most ${c.count(MAX_OWNERS)} owners.`);
  const covers = new Map();
  owners.forEach((known) =>
    known.keys.forEach((territory) => {
      if (!covers.has(territory)) covers.set(territory, []);
      covers.get(territory).push(known.owner);
    }),
  );
  return { name, owners, covers };
}

// Checks rules written as JSON, strictly. Returns { ok, rules } or { ok: false, message }.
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
    const list = data.owners.map((raw, index) => {
      const where = `Owner ${index + 1}`;
      if (!isPlainObject(raw)) throw new Error(`${where} must be an object.`);
      checkKeys(raw, OWNER_KEYS, where);
      const owner = text(raw.owner, `${where} "owner"`);
      if (!Array.isArray(raw.territories) || raw.territories.length === 0) throw new Error(`${where} "territories" must be a list with at least one territory.`);
      if (raw.territories.length > MAX_TERRITORIES) throw new Error(`${where} "territories" may hold at most ${MAX_TERRITORIES} territories.`);
      return { owner, territories: raw.territories.map((value) => text(typeof value === "number" ? String(value) : value, `${where} "territories"`)) };
    });
    return { ok: true, rules: buildRules(name, list, false) };
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

// Checks rules that came as a CSV table: one owner and one territory per row.
// Several territories may share a cell, separated by semicolons.
function rulesFromTable(table) {
  try {
    const ownerColumn = c.guessColumn(table.headers, ["owner", "owner name", "lead owner", "rep", "sales rep"]);
    const territoryColumn = c.guessColumn(table.headers, ["territory", "territories", "sales territory", "region", "regions", "sales region"]);
    if (ownerColumn === -1 || territoryColumn === -1) throw new Error("A rules CSV needs a column called Owner and a column called Territory.");
    if (table.rows.length > MAX_OWNERS * 10) throw new Error("The rules file has too many rows.");
    const list = table.rows.map((row, index) => {
      const where = `Row ${c.rowNumber(table, index)}`;
      const owner = text(row[ownerColumn], `${where} owner`);
      const territories = row[territoryColumn]
        .split(";")
        .map((value) => value.trim())
        .filter((value) => value !== "");
      if (territories.length === 0) throw new Error(`${where} has no territory.`);
      territories.forEach((value) => text(value, `${where} territory`));
      return { owner, territories };
    });
    return { ok: true, rules: buildRules("", list, true) };
  } catch (error) {
    return { ok: false, message: error.message };
  }
}

// Minutes as short readable text.
function duration(minutes) {
  if (minutes === null) return "n/a";
  if (minutes < 10) return `${Number(minutes.toFixed(1))} min`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const whole = Math.round(minutes);
  if (whole < 24 * 60) return `${Math.floor(whole / 60)} h ${whole % 60} min`;
  return `${Math.floor(whole / 1440)} d ${Math.floor((whole % 1440) / 60)} h`;
}

// A difference with its sign, to one decimal place. Zero has no sign.
function signed(number) {
  const rounded = Number(number.toFixed(1));
  if (rounded === 0) return "0";
  return (rounded > 0 ? "+" : "") + c.count(rounded);
}

// How a set of leads is spread over the owners that hold them, against an
// even split between those same owners.
function spread(counts) {
  const total = Array.from(counts.values()).reduce((sum, leads) => sum + leads, 0);
  const even = counts.size > 0 ? total / counts.size : 0;
  const owners = Array.from(counts, ([owner, leads]) => ({
    owner,
    leads,
    share: total > 0 ? leads / total : null,
    fromEven: leads - even,
    fromEvenShare: even > 0 ? (leads - even) / even : null,
  })).sort((a, b) => b.leads - a.leads || c.byText(a.owner, b.owner));
  return { leads: total, owners: owners.length, evenSplit: even, rows: owners };
}

// A number to one decimal place, as the even split is shown.
function oneDecimal(number) {
  return c.count(Number(number.toFixed(1)));
}

function fromEvenText(row) {
  if (row.fromEvenShare === null) return `${signed(row.fromEven)} (n/a)`;
  const share = (row.fromEvenShare * 100).toFixed(1);
  return `${signed(row.fromEven)} (${Number(share) === 0 ? "0.0" : (Number(share) > 0 ? "+" : "") + share}%)`;
}

function some(list, max) {
  return list.slice(0, max).join(", ") + (list.length > max ? ", and more" : "");
}

function analyse(table, options, rules) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.owner === -1) throw new c.UsageError(`Could not tell which column holds the owner. ${c.columnList(headers)} Name it with --owner.`);
  if (rules && columns.territory === -1) throw new c.UsageError(`--rules needs a territory column. ${c.columnList(headers)} Name it with --territory.`);

  const todayText = options.today === undefined ? c.localToday() : String(options.today).trim();
  const today = /^\d{4}-\d{2}-\d{2}$/.test(todayText) ? c.parseDate(todayText) : null;
  if (!today) throw new c.UsageError("--today must be a date written as YYYY-MM-DD, such as 2026-03-09.");
  const todayDay = c.dayNumber(today);
  const usesToday = columns.created !== -1;

  const hasTimes = columns.created !== -1 && columns.assigned !== -1;
  let assignHours = null;
  if (options.assignHours !== undefined) {
    assignHours = c.wholeNumber(options.assignHours, "--assign-hours", 1, 100000);
    if (!hasTimes) throw new c.UsageError("--assign-hours needs a created column and an assigned column. Name them with --created and --assigned.");
  }
  let unassigned = [];
  if (options.unassigned !== undefined) {
    unassigned = String(options.unassigned)
      .split(",")
      .map((name) => name.trim().toLowerCase())
      .filter((name) => name !== "");
    if (unassigned.length === 0) throw new c.UsageError('--unassigned needs at least one value, such as --unassigned "Unassigned,Lead Queue".');
  }
  const byOptions = options.by || [];
  if (byOptions.length > 3) throw new c.UsageError("--by can be given up to 3 times.");
  const byColumns = byOptions.map((wanted) => c.chooseColumn(headers, wanted, [], "--by")).filter((index) => index !== -1);

  const problems = [{ key: "noOwner", label: "No owner" }];
  if (rules) problems.push({ key: "wrongTerritory", label: "Territory not in the owner's rules" });
  if (assignHours !== null) problems.push({ key: "slow", label: `Took over ${c.plural(assignHours, "hour", "hours")} to assign` });
  const totals = new Map(problems.map((problem) => [problem.key, 0]));

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const unreadable = { created: 0, assigned: 0 };
  const dateOf = (row, key) => {
    const value = cell(row, key);
    if (value === "") return null;
    const date = c.parseDate(value, options.dayFirst);
    if (!date) unreadable[key]++;
    return date;
  };

  const ownerCounts = new Map();
  const ownerTimes = new Map();
  const groups = byColumns.map(() => new Map());
  const territory = { checked: 0, matched: 0, mismatched: 0, noTerritory: 0, ownerNotInRules: new Map(), uncovered: new Map(), byOwner: new Map() };
  const timing = { times: [], mixedZone: 0, backwards: 0, dateOnly: 0, ownedNoAssignedDate: 0 };
  const flagged = [];
  let owned = 0;

  table.rows.forEach((row, index) => {
    const owner = cell(row, "owner");
    const hasOwner = owner !== "" && !unassigned.includes(owner.toLowerCase());
    const found = [];
    const created = dateOf(row, "created");
    const assigned = dateOf(row, "assigned");

    if (!hasOwner) {
      let waited = "";
      if (created && todayDay - c.dayNumber(created) >= 0) {
        const days = todayDay - c.dayNumber(created);
        waited = days === 0 ? ", created today" : `, created ${c.plural(days, "day", "days")} ago`;
      }
      found.push({ key: "noOwner", text: `${owner === "" ? "No owner" : `No owner (${owner})`}${waited}` });
    } else {
      owned++;
      ownerCounts.set(owner, (ownerCounts.get(owner) || 0) + 1);
      byColumns.forEach((column, position) => {
        const value = row[column].trim() || "(empty)";
        if (!groups[position].has(value)) groups[position].set(value, new Map());
        const counts = groups[position].get(value);
        counts.set(owner, (counts.get(owner) || 0) + 1);
      });
    }

    if (rules && hasOwner) {
      const place = cell(row, "territory");
      const known = rules.owners.get(owner.toLowerCase());
      if (!known) territory.ownerNotInRules.set(owner, (territory.ownerNotInRules.get(owner) || 0) + 1);
      else if (place === "") territory.noTerritory++;
      else {
        territory.checked++;
        if (!territory.byOwner.has(known.owner)) territory.byOwner.set(known.owner, { owner: known.owner, checked: 0, outside: 0 });
        const entry = territory.byOwner.get(known.owner);
        entry.checked++;
        if (known.keys.has(place.toLowerCase())) territory.matched++;
        else {
          territory.mismatched++;
          entry.outside++;
          const others = rules.covers.get(place.toLowerCase());
          if (!others) territory.uncovered.set(place, (territory.uncovered.get(place) || 0) + 1);
          found.push({
            key: "wrongTerritory",
            text: `Territory ${place} is not in the rules for ${known.owner} (${some(known.territories, 5)}). ${others ? `The rules give it to ${some(others, 5)}` : "No owner in the rules covers it"}`,
          });
        }
      }
    }

    if (hasTimes) {
      if (created && assigned) {
        if ((created.offset === null) !== (assigned.offset === null)) timing.mixedZone++;
        else {
          // When both carry an offset, move the assigned time onto the created
          // time's clock so the gap is right. Nothing else is shifted.
          const shift = assigned.offset === null ? 0 : (created.offset - assigned.offset) * c.MINUTE;
          const minutes = (assigned.ms + shift - created.ms) / c.MINUTE;
          if (minutes < 0) timing.backwards++;
          else {
            timing.times.push({ row: c.rowNumber(table, index), minutes });
            if (!created.hasTime || !assigned.hasTime) timing.dateOnly++;
            if (hasOwner) {
              if (!ownerTimes.has(owner)) ownerTimes.set(owner, []);
              ownerTimes.get(owner).push(minutes);
            }
            if (assignHours !== null && minutes > assignHours * 60) found.push({ key: "slow", text: `Took ${duration(minutes)} to assign` });
          }
        }
      } else if (hasOwner && cell(row, "assigned") === "") timing.ownedNoAssignedDate++;
    }

    if (found.length === 0) return;
    found.forEach((problem) => totals.set(problem.key, totals.get(problem.key) + 1));
    flagged.push({ row: c.rowNumber(table, index), name: cell(row, "name"), owner, territory: cell(row, "territory"), problems: found.map((problem) => problem.text), cells: row });
  });

  const overall = spread(ownerCounts);
  overall.rows.forEach((row) => {
    const times = (ownerTimes.get(row.owner) || []).slice().sort((a, b) => a - b);
    row.medianMinutesToAssign = hasTimes ? c.median(times) : null;
  });
  const within = byColumns.map((column, position) => ({
    column: headers[column],
    groups: Array.from(groups[position], ([value, counts]) => Object.assign({ value }, spread(counts))).sort((a, b) => b.leads - a.leads || c.byText(a.value, b.value)),
  }));
  const sortedTimes = timing.times.map((entry) => entry.minutes).sort((a, b) => a - b);
  const countList = (map) => Array.from(map, ([value, leads]) => ({ value, leads })).sort((a, b) => b.leads - a.leads || c.byText(a.value, b.value));
  // Most problems first, then file order.
  const worst = flagged.slice().sort((a, b) => b.problems.length - a.problems.length || a.row - b.row);
  return {
    today: todayText,
    todayFromMachine: options.today === undefined,
    usesToday,
    assignHours,
    unassigned,
    columns,
    leads: table.rows.length,
    owned,
    noOwner: table.rows.length - owned,
    problems: problems.map((problem) => ({ key: problem.key, label: problem.label, leads: totals.get(problem.key) })),
    flaggedCount: flagged.length,
    overall,
    within,
    territory: rules
      ? {
          checked: territory.checked,
          matched: territory.matched,
          mismatched: territory.mismatched,
          noTerritory: territory.noTerritory,
          ownersNotInRules: countList(territory.ownerNotInRules),
          territoriesNoOwnerCovers: countList(territory.uncovered),
          byOwner: Array.from(territory.byOwner.values()).sort((a, b) => b.outside - a.outside || b.checked - a.checked || c.byText(a.owner, b.owner)),
        }
      : null,
    timing: hasTimes
      ? {
          leads: sortedTimes.length,
          medianMinutes: c.median(sortedTimes),
          p90Minutes: c.percentile(sortedTimes, 0.9),
          longestMinutes: sortedTimes.length > 0 ? sortedTimes[sortedTimes.length - 1] : null,
          ownedWithNoAssignedDate: timing.ownedNoAssignedDate,
          mixedZone: timing.mixedZone,
          assignedBeforeCreated: timing.backwards,
          dateOnly: timing.dateOnly,
        }
      : null,
    unreadable,
    flagged,
    worst,
  };
}

function columnsUsed(headers, columns) {
  return COLUMNS.filter((column) => columns[column.key] !== -1)
    .map((column) => `${c.show(headers[columns[column.key]], 40)} (${column.label})`)
    .join(", ");
}

// Reads the rules file as JSON or CSV, going by its name and then by how it starts.
function loadRules(file, session) {
  const source = c.readInput(file, session, MAX_RULES_BYTES, "is too large for a rules file. The limit is 64 KB.");
  const lower = String(file).toLowerCase();
  const asJson = lower.endsWith(".json") || (!lower.endsWith(".csv") && source.trimStart().startsWith("{"));
  const parsed = asJson ? parseRules(source) : rulesFromTable(c.parseTable(file, source));
  if (!parsed.ok) throw new c.UsageError(`${c.show(file, 200)}: ${c.show(parsed.message, 600)}`);
  return parsed.rules;
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const rules = options.rules === undefined ? null : loadRules(options.rules, session);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options, rules);
  const headers = table.headers;

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Problems"])];
    result.flagged.forEach((lead) => rows.push([lead.row].concat(lead.cells, [lead.problems.join("; ")])));
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
    session.out(
      c.toJson({
        file,
        today: result.usesToday ? result.today : null,
        columns,
        rules: rules ? { file: options.rules, name: rules.name, owners: rules.owners.size } : null,
        assignHours: result.assignHours,
        unassignedValues: result.unassigned,
        leads: result.leads,
        withOwner: result.owned,
        noOwner: result.noOwner,
        flagged: result.flaggedCount,
        problems: result.problems.map((problem) => ({ problem: problem.label, leads: problem.leads })),
        spread: result.overall,
        spreadWithin: result.within,
        territory: result.territory,
        timeToAssign: result.timing,
        couldNotRead: result.unreadable,
        rows: result.worst.map((lead) => ({ row: lead.row, name: lead.name, owner: lead.owner, territory: lead.territory, problems: lead.problems })),
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  const overall = result.overall;
  out(`File: ${c.show(file, 200)}`);
  out(`Leads: ${c.count(result.leads)} (${c.count(result.owned)} with an owner, ${c.count(result.noOwner)} with none)`);
  if (result.usesToday) out(`Today: ${result.today}${result.todayFromMachine ? " (this machine's date. Pass --today to fix it.)" : ""}`);
  out(`Columns used: ${columnsUsed(headers, result.columns)}`);
  out(`No owner means: an empty owner cell${result.unassigned.length > 0 ? `, or one of: ${result.unassigned.map((name) => c.show(name, 40)).join(", ")}` : ""}`);
  if (rules) out(`Rules: ${c.show(options.rules, 200)}${rules.name ? ` ("${c.show(rules.name, 60)}")` : ""}, ${c.plural(rules.owners.size, "owner", "owners")}`);
  out("An even split is a yardstick, not a target. Routing is often weighted on purpose.");

  out("");
  out(`Leads with a problem: ${c.count(result.flaggedCount)} of ${c.count(result.leads)} (${c.percent(result.flaggedCount, result.leads)})`);
  out("");
  const problemRows = [["Problem", "Leads"]];
  result.problems.forEach((problem) => problemRows.push([problem.label, c.count(problem.leads)]));
  c.table(problemRows, [1]).forEach(out);
  out("A lead with two problems is counted in both lines.");
  if (!rules) out("Not checked: territory against owner. No rules file was given. Pass one with --rules.");
  if (!result.timing) out(`Not checked: time from created to assigned. No ${result.columns.created === -1 ? "created" : "assigned"} column was found.`);
  else if (result.assignHours === null) out("Not flagged: slow assignment. Pass --assign-hours to set a limit.");
  const unread = [
    ["created", "created date", "created dates"],
    ["assigned", "assigned date", "assigned dates"],
  ]
    .filter((entry) => result.unreadable[entry[0]] > 0)
    .map((entry) => c.plural(result.unreadable[entry[0]], entry[1], entry[2]));
  if (unread.length > 0) out(`Could not read: ${unread.join(", ")}. Those cells were not used.`);

  if (overall.owners > 0) {
    out("");
    out(`Spread across owners: ${c.plural(overall.leads, "lead", "leads")} with an owner, ${c.plural(overall.owners, "owner", "owners")}. An even split is ${oneDecimal(overall.evenSplit)} each.`);
    const shown = overall.rows.slice(0, 20);
    const ownerRows = [["Owner", "Leads", "Share", "From even"].concat(result.timing ? ["Median to assign"] : [])];
    shown.forEach((row) => ownerRows.push([c.show(row.owner, 30), c.count(row.leads), c.percent(row.leads, overall.leads), fromEvenText(row)].concat(result.timing ? [duration(row.medianMinutesToAssign)] : [])));
    c.table(ownerRows, [1, 2, 3, 4]).forEach(out);
    if (overall.rows.length > shown.length) out(`...and ${c.plural(overall.rows.length - shown.length, "more owner", "more owners")}.`);
    out("From even is the number of leads above or below an even split, then the same as a share of the even split.");
  }

  result.within.forEach((breakdown) => {
    out("");
    const title = c.show(breakdown.column, 30);
    out(`Spread inside each ${title}. The even split is between the owners who hold leads there.`);
    const rows = [[title, "Owner", "Leads", "Share", "Even split", "From even"]];
    let printed = 0;
    let groupsShown = 0;
    breakdown.groups.forEach((group) => {
      if (printed >= 40) return;
      groupsShown++;
      group.rows.forEach((row, position) => {
        printed++;
        rows.push([position === 0 ? c.show(group.value, 30) : "", c.show(row.owner, 30), c.count(row.leads), c.percent(row.leads, group.leads), oneDecimal(group.evenSplit), fromEvenText(row)]);
      });
    });
    c.table(rows, [2, 3, 4, 5]).forEach(out);
    if (breakdown.groups.length > groupsShown) out(`...and ${c.plural(breakdown.groups.length - groupsShown, "more value", "more values")}. Use --json to see them all.`);
  });

  if (result.territory) {
    const checks = result.territory;
    out("");
    out(`Territory against the rules: ${c.plural(checks.checked, "lead", "leads")} checked, ${c.count(checks.matched)} with an owner who covers the territory, ${c.count(checks.mismatched)} without.`);
    if (checks.byOwner.length > 0) {
      const rows = [["Owner", "Checked", "Outside their territories"]];
      checks.byOwner.slice(0, 20).forEach((entry) => rows.push([c.show(entry.owner, 30), c.count(entry.checked), `${c.count(entry.outside)} (${c.percent(entry.outside, entry.checked)})`]));
      c.table(rows, [1, 2]).forEach(out);
      if (checks.byOwner.length > 20) out(`...and ${c.plural(checks.byOwner.length - 20, "more owner", "more owners")}.`);
    }
    const listed = (list) => some(list.map((entry) => `${c.show(entry.value, 30)} (${c.count(entry.leads)})`), 10);
    if (checks.noTerritory > 0) out(`Not checked: ${c.plural(checks.noTerritory, "lead", "leads")} with no territory value.`);
    if (checks.ownersNotInRules.length > 0) out(`Not checked: leads whose owner is not in the rules: ${listed(checks.ownersNotInRules)}`);
    if (checks.territoriesNoOwnerCovers.length > 0) out(`Territories that no owner in the rules covers: ${listed(checks.territoriesNoOwnerCovers)}`);
  }

  if (result.timing) {
    const timing = result.timing;
    out("");
    out(`Time from created to assigned: ${c.plural(timing.leads, "lead", "leads")} with both times`);
    if (timing.leads > 0) {
      out(`Median: ${duration(timing.medianMinutes)}`);
      out(`90th percentile: ${duration(timing.p90Minutes)}`);
      out(`Longest: ${duration(timing.longestMinutes)}`);
    }
    const left = [
      timing.ownedWithNoAssignedDate > 0 ? `${c.plural(timing.ownedWithNoAssignedDate, "lead has", "leads have")} an owner and no assigned time` : "",
      timing.mixedZone > 0 ? `${c.count(timing.mixedZone)} where only one of the two times names a time zone` : "",
      timing.assignedBeforeCreated > 0 ? `${c.count(timing.assignedBeforeCreated)} where the assigned time is before the created time` : "",
    ].filter(Boolean);
    if (left.length > 0) out(`Left out of the times: ${left.join(", ")}.`);
    if (timing.dateOnly > 0) out(`Note: ${c.plural(timing.dateOnly, "lead has", "leads have")} a date with no time of day, read as midnight. Their times are rough.`);
    out("Dates are read as written. No time zone change.");
  }

  if (limit > 0 && result.worst.length > 0) {
    out("");
    out("Flagged rows (most problems first, then file order)");
    result.worst.slice(0, limit).forEach((lead) => {
      const parts = [c.show(lead.name, 40), c.show(lead.owner, 24) || "(no owner)", c.show(lead.territory, 24)].filter((part) => part !== "");
      out(`  row ${String(lead.row).padEnd(6)} ${parts.join(" | ")}`);
      out(`             ${lead.problems.map((problem) => c.show(problem, 300)).join("; ")}`);
    });
    if (result.worst.length > limit) out(`...and ${c.plural(result.worst.length - limit, "more flagged row", "more flagged rows")}. Use --limit or --out to see them all.`);
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.flaggedCount, "flagged row", "flagged rows")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, parseRules, rulesFromTable, spread, duration, signed, COLUMNS, TOP_KEYS, OWNER_KEYS };
if (require.main === module) c.main(run);
