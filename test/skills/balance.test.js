// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, measure } = require("../../skills/territory-balance/scripts/balance.js");
const csv = require("../../skills/territory-balance/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "territory-balance", "scripts", "balance.js");
const sample = path.join(__dirname, "..", "..", "skills", "territory-balance", "sample", "accounts.csv");

function balance(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-balance-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "accounts.csv");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(balance(...argv, "--json").out);
const HEADER = "Account Name,Owner,Employees,Pipeline\n";

test("the sample file gives the numbers shown in the README", () => {
  const result = balance(sample, "--value", "Employees", "--value", "Pipeline");
  assert.equal(result.code, 0);
  assert.match(result.out, /Accounts: 25 \(23 with an owner, 2 with none\)/);
  assert.match(result.out, /Columns used: Owner \(owner\), Employees \(value\), Pipeline \(value\)/);
  assert.match(result.out, /Accounts across owners: 23 accounts with an owner, 5 owners\. An even split is 4\.6 each\./);
  assert.match(result.out, /Juniper Vale\s+9\s+39\.1%\s+\+4\.4/);
  assert.match(result.out, /Most: Juniper Vale, 9 \(39\.1%\)\nFewest: Pip Larkin, 1 \(4\.3%\)\nMost to fewest: 9 to 1\nOut of place: 22\.6%/);
  assert.match(result.out, /Employees across owners: 6,360 in total\. An even split is 1,272 each\./);
  assert.match(result.out, /Not counted in Employees: 1 cell that is not a number\./);
  assert.match(result.out, /Pipeline across owners: 552,000 in total/);
  assert.match(result.out, /Not counted in Pipeline: 2 empty cells\./);
  assert.match(result.out, /Pipeline on accounts with no owner: 13,500\. It is not in the total above\./);
});

test("an even split reads as even, and the two measures are worked out as described", (t) => {
  const even = json(fileWith(t, HEADER + "A,Ada,10,100\nB,Bo,10,100\nC,Ada,10,100\nD,Bo,10,100\n"), "--value", "Employees");
  assert.equal(even.measures[0].evenSplit, 2);
  assert.equal(even.measures[0].mostToFewest, 1);
  assert.equal(even.measures[0].outOfPlace, 0);
  assert.deepEqual(even.measures[0].rows.map((row) => [row.owner, row.total, row.share, row.fromEven]), [
    ["Ada", 2, 50, 0],
    ["Bo", 2, 50, 0],
  ]);
  // Ada 6, Bo 3, Cy 1: even is 3.33, so 2.67 of 10 accounts are above it.
  const rows = ["Ada", "Ada", "Ada", "Ada", "Ada", "Ada", "Bo", "Bo", "Bo", "Cy"].map((owner, index) => `Account ${index},${owner},${index + 1},`);
  const uneven = json(fileWith(t, HEADER + rows.join("\n") + "\n"), "--value", "Employees");
  const counts = uneven.measures[0];
  assert.equal(counts.total, 10);
  assert.equal(counts.owners, 3);
  assert.equal(counts.evenSplit, 3.3);
  assert.deepEqual(counts.most, { owner: "Ada", total: 6, share: 60 });
  assert.deepEqual(counts.fewest, { owner: "Cy", total: 1, share: 10 });
  assert.equal(counts.mostToFewest, 6);
  assert.equal(counts.outOfPlace, 26.7);
  assert.deepEqual(counts.rows.map((row) => row.fromEven), [2.7, -0.3, -2.3]);
  // Employees: Ada 1+2+3+4+5+6 = 21, Bo 7+8+9 = 24, Cy 10. The order follows the value, not the count.
  const employees = uneven.measures[1];
  assert.equal(employees.measure, "Employees");
  assert.equal(employees.total, 55);
  assert.deepEqual(employees.rows.map((row) => [row.owner, row.total, row.perAccount]), [
    ["Bo", 24, 8],
    ["Ada", 21, 3.5],
    ["Cy", 10, 10],
  ]);
  assert.equal(employees.mostToFewest, 2.4);
  const shared = measure("x", [
    { owner: "b", amount: 5, accounts: 1 },
    { owner: "a", amount: 5, accounts: 1 },
  ]);
  assert.deepEqual(shared.rows.map((row) => row.owner), ["a", "b"], "ties are ordered by name");
});

test("empty owners and named unassigned values are counted apart, and owner names are trimmed", (t) => {
  const file = fileWith(t, HEADER + "A, Ada ,10,100\nB,Ada,10,100\nC,,10,50\nD,Unassigned,10,25\nE,house,10,5\nF,Bo,10,100\n");
  const plain = json(file, "--value", "Pipeline");
  assert.equal(plain.accounts, 6);
  assert.equal(plain.noOwner, 1);
  assert.equal(plain.owners, 4);
  assert.equal(plain.measures[1].withNoOwner, 50);
  const named = json(file, "--value", "Pipeline", "--unassigned", "unassigned, House");
  assert.equal(named.noOwner, 3);
  assert.equal(named.withOwner, 3);
  assert.deepEqual(named.measures[0].rows.map((row) => [row.owner, row.total]), [
    ["Ada", 2],
    ["Bo", 1],
  ]);
  assert.equal(named.measures[1].total, 300);
  assert.equal(named.measures[1].withNoOwner, 80);
  assert.deepEqual(named.unassignedValues, ["unassigned", "House"]);
  assert.match(balance(file, "--unassigned", "Unassigned,House").out, /No owner means: an empty owner cell, or one of: Unassigned, House/);
  assert.match(balance(file, "--unassigned", " , ").err, /--unassigned needs at least one value/);
});

test("cells that are empty, not a number or below zero are left out of a value and counted", (t) => {
  const file = fileWith(t, HEADER + 'A,Ada,"1,250",$40\nB,Ada,,n/a\nC,Bo,abc,-5\nD,Bo,0,10\n');
  const result = json(file, "--value", "Employees", "--value", "Pipeline");
  assert.deepEqual(result.measures[1].notCounted, { empty: 1, notANumber: 1, belowZero: 0 });
  assert.deepEqual(result.measures[2].notCounted, { empty: 0, notANumber: 1, belowZero: 1 });
  assert.equal(result.measures[1].total, 1250);
  assert.equal(result.measures[2].total, 50);
  // Bo holds nothing in Employees, so there is no ratio to give.
  assert.equal(result.measures[1].mostToFewest, null);
  const text = balance(file, "--value", "Employees", "--value", "Pipeline").out;
  assert.match(text, /Most to fewest: n\/a, the smallest total is 0/);
  assert.match(text, /Not counted in Employees: 1 empty cell, 1 cell that is not a number\. Those accounts still count as accounts\./);
  assert.match(text, /Not counted in Pipeline: 1 cell that is not a number, 1 cell below zero\./);
});

test("the owner column is guessed, can be named, and value columns must be named", (t) => {
  const file = fileWith(t, "Account,Rep Name,Territory,Size\nA,Ada,West,5\nB,Bo,West,5\nC,Bo,East,5\n");
  assert.equal(json(file).columns.owner, "Territory");
  assert.deepEqual(json(file).columns.values, []);
  assert.match(balance(file).out, /Value columns: none\. Only accounts are counted\. Name a number column with --value\./);
  assert.equal(json(file, "--owner", "rep name").columns.owner, "Rep Name");
  assert.equal(json(file, "--owner", "2", "--value", "4").columns.values[0], "Size");
  const none = fileWith(t, "Account,Person\nA,Ada\n");
  assert.match(balance(none).err, /No owner or territory column was found\. The columns are: Account, Person\. Name one with --owner\./);
  assert.match(balance(file, "--owner", "none").err, /No owner or territory column was found/);
  assert.match(balance(file, "--owner", "Nope").err, /--owner: there is no column called Nope/);
  assert.match(balance(file, "--value", "Nope").err, /--value: there is no column called Nope/);
  assert.match(balance(file, "--value", "Territory").err, /--value cannot be the owner column/);
  assert.match(balance(file, "--value", "Size", "--value", "4").err, /--value names Size twice/);
  const many = ["--value", "1", "--value", "2", "--value", "4", "--value", "1", "--value", "2", "--value", "4"];
  assert.match(balance(file, ...many).err, /--value can be given up to 5 times/);
});

test("a file where nobody owns anything says so and still runs", (t) => {
  const file = fileWith(t, HEADER + "A,,1,1\nB,,2,2\n");
  const result = balance(file, "--value", "Employees");
  assert.equal(result.code, 0);
  assert.match(result.out, /Accounts: 2 \(0 with an owner, 2 with none\)/);
  assert.match(result.out, /No account has an owner, so there is nothing to compare\./);
  const parsed = json(file, "--value", "Employees");
  assert.equal(parsed.owners, 0);
  assert.equal(parsed.measures[0].most, null);
  assert.equal(parsed.measures[0].outOfPlace, null);
});

test("the small-book note shows only when owners hold fewer than 10 accounts on average", (t) => {
  assert.match(balance(sample).out, /With fewer than 10 accounts per owner/);
  const rows = Array.from({ length: 20 }, (_, index) => `Account ${index},${index % 2 === 0 ? "Ada" : "Bo"},1,1`);
  assert.doesNotMatch(balance(fileWith(t, HEADER + rows.join("\n") + "\n")).out, /With fewer than 10 accounts per owner/);
});

test("--out saves one row per owner and leaves the input alone", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "in.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input);
  const out = path.join(dir, "balance.csv");
  const result = balance(input, "--value", "Employees", "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 5 owners to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Owner", "Accounts", "Share of accounts", "Accounts from even", "Employees total", "Employees share", "Employees from even", "Employees per account"]);
  assert.equal(saved.rows.length, 5);
  assert.deepEqual(saved.rows[0], ["Juniper Vale", "9", "39.1%", "4.4", "2190", "34.4%", "918", "243.3"]);
  assert.deepEqual(saved.rows[4], ["Pip Larkin", "1", "4.3%", "-3.6", "35", "0.6%", "-1237", "35"]);
  assert.ok(fs.readFileSync(input).equals(before));
  assert.match(balance(input, "--out", out).err, /already exists\. Use --force/);
  assert.equal(balance(input, "--out", out, "--force").code, 0);
  assert.equal(JSON.parse(balance(input, "--out", out, "--force", "--json").out).saved, out);
});

test("--limit sets how many owners are printed, and the summary lines stay", (t) => {
  const rows = Array.from({ length: 25 }, (_, index) => `Account ${index},Owner ${String(index).padStart(2, "0")},1,1`);
  const file = fileWith(t, HEADER + rows.join("\n") + "\n");
  assert.match(balance(file).out, /\.\.\.and 5 more owners\. Use --limit or --out to see them all\./);
  const none = balance(file, "--limit", "0").out;
  assert.doesNotMatch(none, /^Owner 00/m);
  assert.match(none, /Most: Owner 00, 1 \(4\.0%\)/);
  assert.equal(json(file, "--limit", "0").measures[0].rows.length, 25, "JSON carries every owner");
  assert.equal(balance(file, "--limit", "-1").code, 2);
});

test("help, unknown options and missing files", () => {
  const help = balance("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /--value <column>/);
  assert.match(help.out, /Exit codes: 0 done, 2 could not run\./);
  assert.equal(balance().code, 2);
  assert.match(balance(sample, "--nope").err, /Unknown option --nope/);
  assert.match(balance("missing.csv").err, /Cannot find missing\.csv/);
  assert.match(balance(sample, sample).err, /Give one input file/);
  assert.match(balance(sample, "--out", "--force").err, /--out needs a value, but --force is an option/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--value", "Employees"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.match(good.stdout, /Out of place: 22\.6%/);
  assert.equal(good.stderr, "");
  const asJson = spawnSync(process.execPath, [script, sample, "--json"], { encoding: "utf8" });
  assert.equal(JSON.parse(asJson.stdout).owners, 5);
  const bad = spawnSync(process.execPath, [script, "no-such-file.csv"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /Cannot find/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^balance\.js:/);
});
