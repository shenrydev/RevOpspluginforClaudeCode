#!/usr/bin/env node
// Shows how evenly accounts, and the value on them, are spread across owners
// or territories in a CSV export of accounts.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: { "--owner": "owner", "--value": "value", "--unassigned": "unassigned", "--limit": "limit", "--out": "out" },
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
  repeat: ["value"],
};

const MAX_VALUES = 5;

const HELP = `balance.js: show how evenly accounts are spread across owners or territories.

Usage:
  node balance.js <accounts.csv> [options]

What it reports:
  accounts per owner and each owner's share, the total of each value column
  per owner, who holds the most and the fewest, and two plain measures of
  how far the split is from even.

Options:
  --owner <column>       The owner or territory column to compare. Guessed
                         from the header row when left out.
  --value <column>       A number column to total per owner, such as
                         Employees or Open Pipeline. Give it up to ${MAX_VALUES} times.
                         Without it only accounts are counted.
  --unassigned <a,b,c>   Owner values that mean no owner, such as "Unassigned".
                         An empty owner cell always means no owner.
  --limit <n>            Owners to print in each table. Default 20.
  --out <file.csv>       Save one row per owner with every count and share.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

A column is named by its header or its position (1 is the first column).

The two measures:
  Most to fewest   The largest owner's total divided by the smallest owner's.
                   1 is even. 3 means the largest holds three times as much.
  Out of place     The share that would have to change owner for every owner
                   to hold the same. 0% is even.

An even split is a yardstick, not a target. Books are often weighted on purpose.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
const OWNER_NAMES = ["owner", "account owner", "owner name", "territory", "territory name", "sales rep", "rep", "assigned to", "account manager", "region"];

// A number rounded to one decimal place, so the text and the JSON agree.
function round1(number) {
  return Math.round(number * 10) / 10;
}

// A share of a whole as a percentage with one decimal place, or null when the whole is nothing.
function share(part, whole) {
  return whole > 0 ? round1((part / whole) * 100) : null;
}

function shareText(value) {
  return value === null ? "n/a" : value.toFixed(1) + "%";
}

function signed(number) {
  const rounded = round1(number);
  return (rounded > 0 ? "+" : "") + c.count(rounded);
}

// Works out the split of one measure. amounts: [{ owner, amount, accounts }].
function measure(label, amounts) {
  const total = amounts.reduce((sum, entry) => sum + entry.amount, 0);
  const even = amounts.length > 0 ? total / amounts.length : 0;
  const rows = amounts
    .map((entry) => ({
      owner: entry.owner,
      total: entry.amount,
      share: share(entry.amount, total),
      fromEven: round1(entry.amount - even),
      perAccount: entry.accounts > 0 ? round1(entry.amount / entry.accounts) : null,
    }))
    // Largest first, then by name, so ties come out the same on every machine.
    .sort((a, b) => b.total - a.total || c.byText(a.owner, b.owner));
  const most = rows[0] || null;
  const fewest = rows[rows.length - 1] || null;
  const above = amounts.reduce((sum, entry) => sum + Math.max(0, entry.amount - even), 0);
  const pick = (row) => (row === null ? null : { owner: row.owner, total: row.total, share: row.share });
  return {
    measure: label,
    total,
    owners: rows.length,
    evenSplit: round1(even),
    most: pick(most),
    fewest: pick(fewest),
    mostToFewest: most !== null && fewest.total > 0 ? round1(most.total / fewest.total) : null,
    outOfPlace: share(above, total),
    rows,
  };
}

function analyse(table, options) {
  const headers = table.headers;
  const ownerColumn = c.chooseColumn(headers, options.owner, OWNER_NAMES, "--owner");
  if (ownerColumn === -1) throw new c.UsageError(`No owner or territory column was found. ${c.columnList(headers)} Name one with --owner.`);
  const wanted = options.value || [];
  if (wanted.length > MAX_VALUES) throw new c.UsageError(`--value can be given up to ${MAX_VALUES} times.`);
  const valueColumns = [];
  wanted.forEach((name) => {
    const index = c.findColumn(headers, name);
    if (index === -1) throw new c.UsageError(`--value: there is no column called ${c.show(name, 60)}. ${c.columnList(headers)}`);
    if (index === ownerColumn) throw new c.UsageError("--value cannot be the owner column.");
    if (valueColumns.includes(index)) throw new c.UsageError(`--value names ${c.show(headers[index], 60)} twice.`);
    valueColumns.push(index);
  });
  let unassigned = [];
  if (options.unassigned !== undefined) {
    unassigned = String(options.unassigned)
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name !== "");
    if (unassigned.length === 0) throw new c.UsageError('--unassigned needs at least one value, such as --unassigned "Unassigned,House".');
  }
  const noOwnerValues = unassigned.map((name) => name.toLowerCase());

  // Owners are kept in a Map, so a name from the file is never a property name.
  const owners = new Map();
  const noOwner = { accounts: 0, totals: valueColumns.map(() => 0) };
  const skipped = valueColumns.map(() => ({ empty: 0, notANumber: 0, belowZero: 0 }));
  table.rows.forEach((row) => {
    const owner = row[ownerColumn].trim();
    const hasOwner = owner !== "" && !noOwnerValues.includes(owner.toLowerCase());
    let entry = noOwner;
    if (hasOwner) {
      if (!owners.has(owner)) owners.set(owner, { owner, accounts: 0, totals: valueColumns.map(() => 0) });
      entry = owners.get(owner);
    }
    entry.accounts++;
    valueColumns.forEach((column, index) => {
      const text = row[column].trim();
      const number = text === "" ? null : c.parseNumber(text);
      if (text === "") skipped[index].empty++;
      else if (number === null) skipped[index].notANumber++;
      else if (number < 0) skipped[index].belowZero++;
      else entry.totals[index] += number;
    });
  });

  const list = Array.from(owners.values());
  const measures = [measure("Accounts", list.map((entry) => ({ owner: entry.owner, amount: entry.accounts, accounts: entry.accounts })))];
  valueColumns.forEach((column, index) => {
    const result = measure(headers[column], list.map((entry) => ({ owner: entry.owner, amount: entry.totals[index], accounts: entry.accounts })));
    result.notCounted = skipped[index];
    result.withNoOwner = noOwner.totals[index];
    measures.push(result);
  });
  return {
    ownerColumn,
    valueColumns,
    unassigned,
    accounts: table.rows.length,
    withOwner: table.rows.length - noOwner.accounts,
    noOwner: noOwner.accounts,
    owners: list.length,
    measures,
  };
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 20 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const headers = table.headers;
  const counts = result.measures[0];
  const values = result.measures.slice(1);

  if (options.out !== undefined) {
    const title = ["Owner", "Accounts", "Share of accounts", "Accounts from even"];
    values.forEach((value) => title.push(`${value.measure} total`, `${value.measure} share`, `${value.measure} from even`, `${value.measure} per account`));
    const rows = [title];
    counts.rows.forEach((entry) => {
      const line = [entry.owner, entry.total, shareText(entry.share), entry.fromEven];
      values.forEach((value) => {
        const found = value.rows.find((row) => row.owner === entry.owner);
        line.push(found.total, shareText(found.share), found.fromEven, found.perAccount === null ? "" : found.perAccount);
      });
      rows.push(line);
    });
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    session.out(
      c.toJson({
        file,
        columns: { owner: headers[result.ownerColumn], values: result.valueColumns.map((column) => headers[column]) },
        unassignedValues: result.unassigned,
        accounts: result.accounts,
        withOwner: result.withOwner,
        noOwner: result.noOwner,
        owners: result.owners,
        measures: result.measures,
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Accounts: ${c.count(result.accounts)} (${c.count(result.withOwner)} with an owner, ${c.count(result.noOwner)} with none)`);
  const used = [`${c.show(headers[result.ownerColumn], 40)} (owner)`].concat(result.valueColumns.map((column) => `${c.show(headers[column], 40)} (value)`));
  out(`Columns used: ${used.join(", ")}`);
  out(`No owner means: an empty owner cell${result.unassigned.length > 0 ? `, or one of: ${result.unassigned.map((name) => c.show(name, 40)).join(", ")}` : ""}`);
  if (values.length === 0) out("Value columns: none. Only accounts are counted. Name a number column with --value.");
  out("An even split is a yardstick, not a target. Books are often weighted on purpose.");
  if (result.owners === 0) {
    out("");
    out("No account has an owner, so there is nothing to compare.");
  }

  const pick = (entry) => `${c.show(entry.owner, 30)}, ${c.count(entry.total)} (${shareText(entry.share)})`;
  result.measures.forEach((entry, index) => {
    if (result.owners === 0) return;
    const name = c.show(entry.measure, 30);
    out("");
    if (index === 0) out(`Accounts across owners: ${c.plural(entry.total, "account", "accounts")} with an owner, ${c.plural(entry.owners, "owner", "owners")}. An even split is ${c.count(entry.evenSplit)} each.`);
    else out(`${name} across owners: ${c.count(entry.total)} in total. An even split is ${c.count(entry.evenSplit)} each.`);
    if (limit > 0) {
      const rows = [["Owner", index === 0 ? "Accounts" : name, "Share", "From even"].concat(index === 0 ? [] : ["Per account"])];
      entry.rows.slice(0, limit).forEach((row) => rows.push([c.show(row.owner, 30), c.count(row.total), shareText(row.share), signed(row.fromEven)].concat(index === 0 ? [] : [row.perAccount === null ? "n/a" : c.count(row.perAccount)])));
      c.table(rows, [1, 2, 3, 4]).forEach(out);
      if (entry.rows.length > limit) out(`...and ${c.plural(entry.rows.length - limit, "more owner", "more owners")}. Use --limit or --out to see them all.`);
    }
    out(`Most: ${pick(entry.most)}`);
    out(`Fewest: ${pick(entry.fewest)}`);
    out(`Most to fewest: ${entry.mostToFewest === null ? "n/a, the smallest total is 0" : `${c.count(entry.mostToFewest)} to 1`}`);
    out(`Out of place: ${shareText(entry.outOfPlace)}`);
    if (index === 0) return;
    const skipped = [
      entry.notCounted.empty > 0 ? c.plural(entry.notCounted.empty, "empty cell", "empty cells") : "",
      entry.notCounted.notANumber > 0 ? c.plural(entry.notCounted.notANumber, "cell that is not a number", "cells that are not a number") : "",
      entry.notCounted.belowZero > 0 ? c.plural(entry.notCounted.belowZero, "cell below zero", "cells below zero") : "",
    ].filter(Boolean);
    if (skipped.length > 0) out(`Not counted in ${name}: ${skipped.join(", ")}. Those accounts still count as accounts.`);
    if (result.noOwner > 0) out(`${name} on accounts with no owner: ${c.count(entry.withNoOwner)}. It is not in the total above.`);
  });

  if (result.owners > 0) {
    out("");
    out("From even is how far an owner is above or below an even split.");
    out("Most to fewest is the largest total divided by the smallest. 1 to 1 is even.");
    out("Out of place is the share that would have to change owner for every owner to hold the same. 0.0% is even.");
    if (counts.total / result.owners < 10) out("With fewer than 10 accounts per owner, moving a few accounts changes these numbers a lot.");
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.owners, "owner", "owners")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, measure, OWNER_NAMES };
if (require.main === module) c.main(run);
