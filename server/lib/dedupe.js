// Finds duplicate groups in a table of accounts, contacts or leads, using the
// matching engine in match.js, and explains why one record matched. It only
// reports. It does not choose a record to keep and it does not merge anything.
// Pure logic: it takes parsed rows and options and returns a result.
"use strict";

const c = require("./common.js");
const match = require("./match.js");

const SIGNALS = [
  { key: "name", argument: "name_column" },
  { key: "website", argument: "website_column" },
  { key: "email", argument: "email_column" },
  { key: "phone", argument: "phone_column" },
  { key: "firstName", argument: "first_name_column" },
  { key: "lastName", argument: "last_name_column" },
  { key: "company", argument: "company_column" },
  { key: "address", argument: "address_column" },
  { key: "city", argument: "city_column" },
  { key: "postal", argument: "postal_column" },
];
const MEMBER_CAP = 6;
const REASON_CAP = 8;
const COMMON_CAP = 10;
const TIE_CAP = 20;
const ROW_LIST_CAP = 30;
// The most values an ignore list may hold, and the longest one may be.
const MAX_IGNORE_VALUES = 100;
const MAX_IGNORE_LENGTH = 200;

// Works out which column holds each signal: the guess from the headers,
// replaced by any column the caller named. "none" turns a guess off.
function buildMapping(headers, wanted) {
  const mapping = Object.assign(match.guessColumns(headers), match.guessAddressColumns(headers));
  SIGNALS.forEach((signal) => {
    const given = wanted[signal.key];
    if (given === undefined) return;
    if (String(given).trim().toLowerCase() === "none") {
      mapping[signal.key] = -1;
      return;
    }
    const index = c.findColumn(headers, given);
    if (index === -1) throw new c.UsageError(`${signal.argument}: there is no column called ${c.show(given, 60)}. ${c.columnList(headers)}`);
    mapping[signal.key] = index;
  });
  // City and postal code only mean something next to a street address.
  if (!(mapping.address >= 0)) {
    const alone = SIGNALS.filter((signal) => (signal.key === "city" || signal.key === "postal") && wanted[signal.key] !== undefined && mapping[signal.key] >= 0);
    if (alone.length > 0) throw new c.UsageError(`${alone[0].argument} needs a street address column. Name it with address_column.`);
    mapping.city = mapping.postal = -1;
  }
  const used = SIGNALS.map((signal) => signal.key).filter((key) => mapping[key] >= 0);
  const person = mapping.firstName >= 0 && mapping.lastName >= 0;
  const usable = ["name", "website", "email", "phone", "address"].some((key) => mapping[key] >= 0) || person;
  if (!usable) throw new c.UsageError(`Could not tell which columns to match on. ${c.columnList(headers)} Name them with the column arguments.`);
  return { mapping, used };
}

// No name, email, phone or address is this long. A longer cell is treated as
// empty for matching, so a very long cell costs nothing to compare.
const MAX_SIGNAL_LENGTH = 1000;

function toRecords(rows, mapping) {
  return rows.map((row) => {
    const record = {};
    SIGNALS.forEach((signal) => {
      if (mapping[signal.key] < 0) return;
      const cell = row[mapping[signal.key]];
      record[signal.key] = cell.length > MAX_SIGNAL_LENGTH ? "" : cell;
    });
    return record;
  });
}

// One value of an ignore list, cleaned the way the column it would sit in is
// cleaned. An email is only an email. Digits and phone punctuation are only a
// phone number, and that is tested before the website, which would take
// "555.010.0100" for a site. Anything else is tried as a website, a name and
// a street address.
function cleanIgnored(value) {
  const email = match.normalizeEmail(value);
  if (email !== "") return [{ type: "email", value: email }];
  if (!/[^\d\s()+.\/-]/.test(value.replace(/(ext|x)\.?\s*\d+\s*$/i, ""))) {
    const phone = match.normalizePhone(value);
    return phone === "" ? [] : [{ type: "phone", value: phone }];
  }
  return [
    ["website", match.normalizeDomain],
    ["name", match.normalizeName],
    ["address", match.normalizeAddress],
  ]
    .map(([type, cleaner]) => ({ type, value: cleaner(value) }))
    .filter((item) => item.value !== "");
}

// Turns the ignore_values argument into what the matching engine asks:
// values that must never link records, such as a switchboard number or a
// shared mailbox. values: a list of text, or undefined for no list.
// Returns null for no list, or
//   { has(type, value), ignore(type, value), summary() }.
// has only answers. ignore also notes that the value was found in the data.
function compileIgnore(values) {
  if (values === undefined || values === null) return null;
  if (!Array.isArray(values)) throw new c.UsageError("ignore_values must be a list.");
  if (values.length > MAX_IGNORE_VALUES) throw new c.UsageError(`ignore_values can hold at most ${MAX_IGNORE_VALUES} items.`);
  const sets = { email: new Set(), website: new Set(), phone: new Set(), name: new Set(), address: new Set() };
  const entries = [];
  let notUnderstood = 0;
  values.forEach((given, index) => {
    if (typeof given !== "string") throw new c.UsageError(`ignore_values item ${index + 1} must be text.`);
    if (given.length > MAX_IGNORE_LENGTH) throw new c.UsageError(`ignore_values item ${index + 1} can be at most ${MAX_IGNORE_LENGTH} characters.`);
    const cleaned = cleanIgnored(given.trim());
    if (cleaned.length === 0) {
      notUnderstood++;
      return;
    }
    cleaned.forEach((item) => sets[item.type].add(item.value));
    entries.push(cleaned);
  });
  const keyOf = (type, value) => type + "\n" + value;
  // The key of the listed value that a cleaned value from a record matches, or "".
  const listed = (type, value) => {
    // A listed website also covers the same domain in an email address.
    const kind = type === "emailDomain" ? "website" : type;
    if (!Object.hasOwn(sets, kind)) return "";
    // A street is matched together with its postal code or city, after a
    // comma. The street is what is listed.
    const cleaned = kind === "address" ? value.split(", ")[0] : value;
    return sets[kind].has(cleaned) ? keyOf(kind, cleaned) : "";
  };
  const found = new Set();
  return {
    has: (type, value) => listed(type, value) !== "",
    ignore: (type, value) => {
      const key = listed(type, value);
      if (key === "") return false;
      found.add(key);
      return true;
    },
    summary: () => {
      const matched = entries.filter((cleaned) => cleaned.some((item) => found.has(keyOf(item.type, item.value)))).length;
      return { given: values.length, used: entries.length, matched, matchedNothing: entries.length - matched, notUnderstood };
    },
  };
}

// One line saying how many listed values were used and how many matched nothing.
function ignoredNote(summary) {
  let note = `Ignored values: ${c.plural(summary.used, "value", "values")} used, ${c.count(summary.matchedNothing)} matched nothing in the file. A listed value links no records.`;
  if (summary.notUnderstood > 0) {
    note += ` ${c.plural(summary.notUnderstood, "value was", "values were")} not understood as an email, phone number, website, name or street address.`;
  }
  return note;
}

// The most records one value can be on and still link them. The engine
// compares every pair of records that share a value, and keeps the pairs, so
// a value on many thousands of records is more pairs than it can hold.
const MAX_SHARED = 2000;

// Runs a step of the matching engine. When the engine runs out of room for
// the pairs it keeps, that is said in words that name the way out.
function withinMemory(maxShared, work) {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new c.UsageError(`Too many records share the same values to compare them all with max_shared ${c.count(maxShared)}. Lower max_shared, or list the common values in ignore_values.`);
  }
}

// table: { headers, rows }.
// options: { columns: { name, website, ... }, closeNames, emailDomains,
//            maxShared, ignoreValues }
function analyse(table, options) {
  const built = buildMapping(table.headers, options.columns || {});
  const records = toRecords(table.rows, built.mapping);
  const ignored = compileIgnore(options.ignoreValues);
  const chosen = {
    closeNames: Boolean(options.closeNames),
    emailDomains: Boolean(options.emailDomains),
    maxShared: options.maxShared === undefined ? 25 : options.maxShared,
  };
  const result = withinMemory(chosen.maxShared, () => match.findDuplicates(records, ignored ? Object.assign({ ignore: ignored.ignore }, chosen) : chosen));
  return {
    mapping: built.mapping,
    used: built.used,
    groups: result.groups,
    tooCommon: result.tooCommon,
    stats: result.stats,
    records,
    chosen,
    ignored,
    ignoreValues: ignored ? ignored.summary() : null,
  };
}

// The cells of a row that were matched on, as one line of text.
function rowLabel(row, mapping, used) {
  const seen = new Set();
  return used
    .map((key) => mapping[key])
    .filter((index) => !seen.has(index) && seen.add(index))
    .map((index) => c.show(row[index], 60))
    .filter((cell) => cell !== "")
    .join(" | ");
}

// Turns a result into { lines, data }: the text summary and the same numbers
// as an object. shown: the file name, already cleaned. limit: groups to list.
// Cells are reported as plain text. A cell that starts with = or + is not
// changed, because nothing here is written to a file a spreadsheet would open.
function report(shown, table, result, limit) {
  const stats = result.stats;
  const lines = [];
  const out = (line) => lines.push(line);
  const matchedOn = result.used.map((key) => `${c.show(table.headers[result.mapping[key]], 40)} (${key})`);

  out(`File: ${shown}`);
  out(`Records: ${c.count(stats.records)}`);
  out(`Matching on: ${matchedOn.join(", ")}`);
  out("");
  out(`Duplicate groups: ${c.count(stats.groups)} (${c.count(stats.strongGroups)} strong, ${c.count(stats.groups - stats.strongGroups)} to review)`);
  out(`Records in a group: ${c.count(stats.recordsInGroups)} (${stats.shareAffected.toFixed(1)}% of the file)`);
  out(`Extra records if every group were merged: ${c.count(stats.extraRecords)}`);
  out("A strong match shares an email, or two different kinds of signal. A group to review shares one.");
  if (result.ignoreValues) out(ignoredNote(result.ignoreValues));

  const common = result.tooCommon.slice(0, COMMON_CAP);
  common.forEach((entry) => out(`Not used: ${entry.label.toLowerCase()} ${c.show(entry.value, 60)} is on ${c.plural(entry.count, "record", "records")}, too many to mean a duplicate.`));
  if (result.tooCommon.length > common.length) out(`Capped: ${c.plural(result.tooCommon.length - common.length, "more common value is", "more common values are")} not shown.`);

  const groups = result.groups.slice(0, limit).map((group, index) => {
    const reasons = group.reasons.slice(0, REASON_CAP).map((reason) => ({ signal: reason.label, value: c.show(reason.value, 80), records: reason.count }));
    const members = group.members.slice(0, MEMBER_CAP).map((member) => ({ row: c.rowNumber(table, member), label: rowLabel(table.rows[member], result.mapping, result.used) }));
    out("");
    out(`Group ${index + 1}. ${group.confidence === "strong" ? "Strong match" : "Needs review"}. ${c.plural(group.members.length, "record", "records")}`);
    out(`  Why: ${reasons.map((reason) => `${reason.signal}: ${reason.value}`).join("; ")}${group.reasons.length > reasons.length ? `; and ${c.count(group.reasons.length - reasons.length)} more` : ""}`);
    members.forEach((member) => out(`  row ${String(member.row).padEnd(6)} ${member.label}`.trimEnd()));
    if (group.members.length > members.length) out(`  Capped: ${c.plural(group.members.length - members.length, "more record", "more records")} in this group not shown.`);
    return {
      group: index + 1,
      confidence: group.confidence,
      records: group.members.length,
      reasons,
      reasonsNotShown: group.reasons.length - reasons.length,
      rows: members,
      rowsNotShown: group.members.length - members.length,
    };
  });
  if (result.groups.length > groups.length) {
    out("");
    out(`Capped: ${c.plural(result.groups.length - groups.length, "more group is", "more groups are")} not shown.`);
  }

  const columns = {};
  SIGNALS.forEach((signal) => (columns[signal.key] = result.mapping[signal.key] >= 0 ? table.headers[result.mapping[signal.key]] : null));
  const data = {
    file: shown,
    records: stats.records,
    columns,
    groups: stats.groups,
    strongGroups: stats.strongGroups,
    reviewGroups: stats.groups - stats.strongGroups,
    recordsInGroups: stats.recordsInGroups,
    extraRecords: stats.extraRecords,
    shareAffectedPercent: Number(stats.shareAffected.toFixed(1)),
    tooCommon: common.map((entry) => ({ signal: entry.label, value: c.show(entry.value, 80), records: entry.count })),
    tooCommonNotShown: result.tooCommon.length - common.length,
    groupList: groups,
    groupsNotShown: result.groups.length - groups.length,
  };
  if (result.ignoreValues) data.ignoreValues = result.ignoreValues;
  return { lines, data };
}

// What each kind of cleaned value is called when one record is explained.
const VALUE_NAMES = {
  email: "Email",
  website: "Website",
  phone: "Phone",
  name: "Name",
  person: "Person at a company",
  address: "Address",
  emailDomain: "Email domain",
};

// Explains one record of a result from analyse: the cleaned values it is
// matched on, the group it is in, the rows it shares a value with, and
// whether each tie is strong by itself.
// row: the record's row in the file, blank rows counted. With no blank row
// before it, row 1 holds the headers.
function explain(table, result, row) {
  const rows = table.rows;
  if (rows.length === 0) throw new c.UsageError("The file has no records.");
  // The record on that row. A table read from a file carries the row of
  // every record, and a blank row holds no record.
  const index = c.recordAt(table, row);
  if (index === -1) {
    const headerRow = Number.isInteger(table.headerRow) ? table.headerRow : 1;
    const first = c.rowNumber(table, 0);
    const last = c.rowNumber(table, rows.length - 1);
    const where = `Row ${c.count(headerRow)} holds the column names, and the records are on rows ${c.count(first)} to ${c.count(last)}.`;
    // Every row of the file up to the last record that holds neither the
    // column names nor a record is a blank row, before the first record too.
    if (Number.isInteger(row) && row >= 1 && row < last && row !== headerRow) throw new c.UsageError(`row: row ${c.count(row)} is a blank row, so there is no record on it. ${where}`);
    throw new c.UsageError(`row: there is no row ${c.count(row)}. ${where}`);
  }
  const ignored = result.ignored;
  // The engine is asked without counting, so explaining changes no totals.
  const options = ignored ? Object.assign({ ignore: ignored.has }, result.chosen) : result.chosen;
  const group = result.groups.find((entry) => entry.members.includes(index)) || null;
  const groupNumber = group ? result.groups.indexOf(group) + 1 : 0;
  const ties = group ? withinMemory(result.chosen.maxShared, () => match.groupTies(group, result.records, options)) : [];

  // status: "linked", "similar", "ignored", "too common" or "not shared".
  // records: how many records hold the value, when the engine counted them.
  const values = match.signalValues(result.records[index], result.chosen).map((item) => {
    if (ignored && ignored.has(item.type, item.value)) return Object.assign(item, { status: "ignored" });
    const linked = ties.find((tie) => tie.type === item.type && tie.value === item.value);
    if (linked) return Object.assign(item, { status: "linked", records: linked.members.length });
    const common = result.tooCommon.find((entry) => entry.type === item.type && entry.value === item.value);
    if (common) return Object.assign(item, { status: "too common", records: common.count });
    return Object.assign(item, { status: "not shared", records: 1 });
  });

  const nameOf = (member) => match.normalizeName(result.records[member].name);
  const tiedTo = [];
  const notTiedDirectly = [];
  if (group) {
    group.members.forEach((member) => {
      if (member === index) return;
      const matches = ties
        .filter((tie) => tie.members.includes(index) && tie.members.includes(member))
        // A similar name ties the two spellings. Records with the same
        // spelling are tied by the name itself.
        .filter((tie) => tie.type !== "closeName" || nameOf(index) !== nameOf(member))
        .map((tie) => ({ type: tie.type, label: tie.label, value: tie.value }));
      if (matches.length === 0) {
        notTiedDirectly.push(member);
        return;
      }
      if (matches.some((item) => item.type === "closeName")) {
        const own = values.find((item) => item.type === "name" && item.status === "not shared");
        if (own) own.status = "similar";
      }
      tiedTo.push({ member, matches, strong: match.strongTie(matches.map((item) => item.type)) });
    });
  }
  return { index, row, values, group, groupNumber, ties: tiedTo, notTiedDirectly };
}

// Turns an explanation into { lines, data }, as report does for a result.
function reportExplain(shown, table, result, found) {
  const lines = [];
  const out = (line) => lines.push(line);
  const label = (member) => rowLabel(table.rows[member], result.mapping, result.used) || "(no value in the matching columns)";
  const matchedOn = result.used.map((key) => `${c.show(table.headers[result.mapping[key]], 40)} (${key})`);
  const maxShared = result.chosen.maxShared;

  out(`File: ${shown}`);
  out(`Records: ${c.count(result.stats.records)}`);
  out(`Matching on: ${matchedOn.join(", ")}`);
  if (result.ignoreValues) out(ignoredNote(result.ignoreValues));
  out("");
  out(`Row ${found.row}: ${label(found.index)}`);
  out("");

  const values = found.values.map((item) => ({
    kind: VALUE_NAMES[item.type],
    value: c.show(item.value, 80),
    status: item.status,
    records: item.records === undefined ? null : item.records,
  }));
  if (values.length === 0) {
    out("Cleaned values on this row: none. Nothing in its matching columns can be used, so it can match nothing.");
  } else {
    out("Cleaned values on this row");
    const notes = values.map((item) =>
      item.status === "linked"
        ? `On ${c.plural(item.records, "row", "rows")}. Links this row.`
        : item.status === "ignored"
          ? "On the ignore list. Links nothing."
          : item.status === "too common"
            ? `On ${c.plural(item.records, "row", "rows")}, more than max_shared ${c.count(maxShared)}. Too common to link anything.`
            : item.status === "similar"
              ? "On this row only. Linked by a similar name."
              : "On this row only. Links nothing.",
    );
    c.table(values.map((item, position) => [item.kind, item.value, notes[position]]), [], "  ").forEach(out);
  }
  out("");

  const group = found.group;
  const shownTies = found.ties.slice(0, TIE_CAP).map((tie) => ({
    row: c.rowNumber(table, tie.member),
    label: label(tie.member),
    strong: tie.strong,
    matches: tie.matches.map((item) => ({ signal: item.label, value: c.show(item.value, 80) })),
  }));
  const rowList = (members) => members.slice(0, ROW_LIST_CAP).map((member) => c.rowNumber(table, member)).join(", ") + (members.length > ROW_LIST_CAP ? ` and ${c.count(members.length - ROW_LIST_CAP)} more` : "");
  if (!group) {
    out("This row is in no duplicate group. None of its values links it to another row.");
  } else {
    out(`Group ${found.groupNumber}. ${group.confidence === "strong" ? "Strong match" : "Needs review"}. ${c.plural(group.members.length, "record", "records")}, on rows ${rowList(group.members)}.`);
    out("");
    out("Tied to");
    shownTies.forEach((tie) => {
      out(`  row ${String(tie.row).padEnd(6)} ${tie.label}`.trimEnd());
      tie.matches.forEach((item) => out(`    ${item.signal}: ${item.value}`));
      out(`    ${tie.strong ? "Strong on its own: the same email, or two kinds of value agree." : "Not strong on its own: one kind of value, or a guess."}`);
    });
    if (found.ties.length > shownTies.length) out(`  Capped: ${c.plural(found.ties.length - shownTies.length, "more tied row", "more tied rows")} not shown.`);
    if (found.notTiedDirectly.length > 0) {
      out(`In the group but sharing no value with this row: ${found.notTiedDirectly.length === 1 ? "row" : "rows"} ${rowList(found.notTiedDirectly)}. They are joined through another record.`);
    }
    out("A group is a strong match only when strong ties join all of its records.");
  }

  const data = {
    file: shown,
    records: result.stats.records,
    row: found.row,
    label: label(found.index),
    values,
    inGroup: group !== null,
    group: group
      ? {
          group: found.groupNumber,
          confidence: group.confidence,
          records: group.members.length,
          rows: group.members.slice(0, ROW_LIST_CAP).map((member) => c.rowNumber(table, member)),
          rowsNotShown: Math.max(0, group.members.length - ROW_LIST_CAP),
        }
      : null,
    ties: shownTies,
    tiesNotShown: found.ties.length - shownTies.length,
    rowsNotTiedDirectly: found.notTiedDirectly.slice(0, ROW_LIST_CAP).map((member) => c.rowNumber(table, member)),
  };
  if (result.ignoreValues) data.ignoreValues = result.ignoreValues;
  return { lines, data };
}

module.exports = { analyse, report, explain, reportExplain, buildMapping, cleanIgnored, compileIgnore, SIGNALS, MAX_IGNORE_VALUES, MAX_IGNORE_LENGTH, MAX_SHARED, withinMemory };
