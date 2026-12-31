// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
// The snapshot-diff script: reading the two exports, the report, --json
// and --out. The comparing itself is covered in shared-logic.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run } = require("../../skills/snapshot-diff/scripts/diff.js");
const csv = require("../../skills/snapshot-diff/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "snapshot-diff", "scripts", "diff.js");
const after = path.join(__dirname, "..", "..", "skills", "snapshot-diff", "sample", "after.csv");
const before = path.join(__dirname, "..", "..", "skills", "snapshot-diff", "sample", "before.csv");

function diff(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-diff-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test("the sample: two added, two removed, six changed and four unchanged", () => {
  const result = diff(after, "--before", before, "--ignore", "Modified");
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  const lines = result.out.split("\n");
  assert.equal(lines[0], `File: ${after}`);
  assert.equal(lines[1], `Older file: ${before}`);
  assert.equal(lines[2], "Records: 12 in the older file, 12 in the newer file");
  assert.equal(lines[3], "Columns used: Account ID (record ID)");
  ["Added: 2 (in the newer file only)", "Removed: 2 (in the older file only)", "Changed: 6 (in both, with at least one compared cell that differs)", "Unchanged: 4", "Only in the newer file, so not compared: Next Step", "Left out as asked: Modified"].forEach((line) => assert.ok(lines.includes(line), line));
  assert.ok(lines.includes('    Amount: "65000" became "61000"'));
  assert.ok(lines.includes('    Amount: "31000" became "31,000"'));
  assert.ok(lines.includes("  A-1013  row 12  Maple Example Co | Chidi Larsen | Qualification"));
  assert.ok(lines.includes("  Newer file, row 15"));
  const data = JSON.parse(diff(after, "--before", before, "--ignore", "Modified", "--json").out);
  assert.deepEqual([data.file, data.before, data.saved], [after, before, null]);
  assert.deepEqual([data.added.records, data.removed.records, data.changed.records, data.unchanged], [2, 2, 6, 4]);
  assert.deepEqual(data.changesByColumn, [{ column: "Stage", records: 3 }, { column: "Amount", records: 2 }, { column: "Close Date", records: 2 }, { column: "Owner", records: 1 }]);
  // Without --ignore the date stamp shows up as the column that changed most.
  assert.deepEqual(JSON.parse(diff(after, "--before", before, "--json").out).changesByColumn[0], { column: "Modified", records: 6 });
});

test("the two files are told apart by position: the file named first is the newer one", () => {
  const forward = JSON.parse(diff(after, "--before", before, "--json").out);
  const back = JSON.parse(diff(before, "--before", after, "--json").out);
  assert.deepEqual(back.added.list.map((entry) => entry.id), forward.removed.list.map((entry) => entry.id));
  assert.deepEqual(back.removed.list.map((entry) => entry.id), forward.added.list.map((entry) => entry.id));
  assert.equal(back.changed.records, forward.changed.records);
  const same = JSON.parse(diff(before, "--before", before, "--json").out);
  assert.deepEqual([same.added.records, same.removed.records, same.changed.records, same.unchanged], [0, 0, 0, 12]);
});

test("--limit caps each list and says how many more there are", () => {
  const result = diff(after, "--before", before, "--limit", "1").out;
  assert.match(result, /\nCapped: 5 more changed records are not shown\.\n/);
  assert.match(result, /\nCapped: 1 more added record is not shown\.\n/);
  assert.match(result, /\nCapped: 1 more removed record is not shown\./);
});

test("--out saves one row for each difference, with the cells as they were written", (t) => {
  const dir = tempDir(t);
  const older = write(dir, "older.csv", "ID,Name,Note\n1,Alder,was\n2,Birch,same\n3,Cedar,gone\n");
  const newer = write(dir, "newer.csv", "Note,ID,Name\n=now() ,1,Alder Co\nsame,2,Birch\nnew,4,Dogwood\n");
  const out = path.join(dir, "differences.csv");
  const result = diff(newer, "--before", older, "--out", out);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /\nSaved 4 differences to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Change", "ID", "Column", "Before", "After", "Row in the older file", "Row in the newer file"]);
  assert.deepEqual(saved.rows, [
    ["Added", "4", "", "", "", "", "4"],
    ["Removed", "3", "", "", "", "4", ""],
    ["Changed", "1", "Note", "was", "'=now() ", "2", "2"],
    ["Changed", "1", "Name", "Alder", "Alder Co", "2", "2"],
  ]);
  assert.equal(fs.readFileSync(older, "utf8"), "ID,Name,Note\n1,Alder,was\n2,Birch,same\n3,Cedar,gone\n");
  assert.equal(diff(newer, "--before", older, "--out", out).code, 2);
  assert.equal(diff(newer, "--before", older, "--out", older, "--force").code, 2);
  assert.equal(diff(newer, "--before", older, "--out", newer, "--force").code, 2);
});

test("the ID column is guessed, or named for each file", (t) => {
  const dir = tempDir(t);
  const older = write(dir, "older.csv", "Key,Name\nk1,Alder\nk2,Birch\n");
  const newer = write(dir, "newer.csv", "Name,Record\nAlder,k1\nBirch Co,k2\n");
  const none = diff(newer, "--before", older);
  assert.equal(none.code, 2);
  assert.match(none.err, /Could not find a record ID column in the newer file\. Name it with --id\. The columns are: Name, Record\./);
  const half = diff(newer, "--before", older, "--id", "Record");
  assert.equal(half.code, 2);
  assert.match(half.err, /The older file has no column called Record\. Name its record ID column with --before-id\./);
  const both = diff(newer, "--before", older, "--id", "2", "--before-id", "Key");
  assert.equal(both.code, 0, both.err);
  assert.match(both.out, /\nColumns used: Record \(record ID\), Key \(record ID in the older file\)\n/);
  assert.match(both.out, /\nChanged: 1 /);
  assert.match(diff(newer, "--before", older, "--id", "nope").err, /--id: there is no column called nope/);
  assert.match(diff(newer, "--before", older, "--id", "2", "--before-id", "nope").err, /--before-id: there is no column called nope/);
});

test("a request that cannot be run is refused with a plain message and exit code 2", (t) => {
  const dir = tempDir(t);
  const missing = diff(after);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /Name the older export with --before/);
  assert.equal(diff(after, "--before", path.join(dir, "missing.csv")).code, 2);
  assert.equal(diff(path.join(dir, "missing.csv"), "--before", before).code, 2);
  assert.match(diff(after, "--before", before, "--ignore", "Nope").err, /There is no column called Nope in either file/);
  assert.match(diff(after, "--before", before, "--ignore", "account id").err, /is the record ID column\. It cannot be left out/);
  assert.equal(diff(after, "--before", before, "--limit", "-1").code, 2);
  assert.equal(diff(after, "--before", before, "--merge").code, 2);
  assert.equal(diff(after, "--before", dir).code, 2);
});

test("the script works from the command line and reads no clock", () => {
  const result = spawnSync(process.execPath, [script, after, "--before", before, "--ignore", "Modified"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\nAdded: 2 \(in the newer file only\)\nRemoved: 2 \(in the older file only\)\nChanged: 6 /);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout + help.stderr, /diff\.js: what changed between two exports/);
  assert.doesNotMatch(fs.readFileSync(script, "utf8"), /\bDate\b|localToday|--today/);
});
