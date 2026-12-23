// Finds duplicate groups in a table of accounts, contacts or leads, using the
// matching engine in match.js. It only reports. It does not choose a record
// to keep and it does not merge anything.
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

// table: { headers, rows }.
// options: { columns: { name, website, ... }, closeNames, emailDomains, maxShared }
function analyse(table, options) {
  const built = buildMapping(table.headers, options.columns || {});
  const records = toRecords(table.rows, built.mapping);
  const result = match.findDuplicates(records, {
    closeNames: Boolean(options.closeNames),
    emailDomains: Boolean(options.emailDomains),
    maxShared: options.maxShared === undefined ? 25 : options.maxShared,
  });
  return { mapping: built.mapping, used: built.used, groups: result.groups, tooCommon: result.tooCommon, stats: result.stats };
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

  const common = result.tooCommon.slice(0, COMMON_CAP);
  common.forEach((entry) => out(`Not used: ${entry.label.toLowerCase()} ${c.show(entry.value, 60)} is on ${c.plural(entry.count, "record", "records")}, too many to mean a duplicate.`));
  if (result.tooCommon.length > common.length) out(`Capped: ${c.plural(result.tooCommon.length - common.length, "more common value is", "more common values are")} not shown.`);

  const groups = result.groups.slice(0, limit).map((group, index) => {
    const reasons = group.reasons.slice(0, REASON_CAP).map((reason) => ({ signal: reason.label, value: c.show(reason.value, 80), records: reason.count }));
    const members = group.members.slice(0, MEMBER_CAP).map((member) => ({ row: member + 2, label: rowLabel(table.rows[member], result.mapping, result.used) }));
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
  return { lines, data };
}

module.exports = { analyse, report, buildMapping, SIGNALS };
