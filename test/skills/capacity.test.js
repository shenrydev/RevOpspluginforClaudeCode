// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
// The sales-capacity script: reading the plan file, the report, --json and --out.
// The math itself is covered in calculators.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, MAX_PLAN_BYTES } = require("../../skills/sales-capacity/scripts/capacity.js");
const plan = require("../../skills/sales-capacity/scripts/capacity-plan.js");
const csv = require("../../skills/sales-capacity/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "sales-capacity", "scripts", "capacity.js");
const sample = path.join(__dirname, "..", "..", "skills", "sales-capacity", "sample", "capacity-plan.json");
const SAMPLE = JSON.parse(fs.readFileSync(sample, "utf8"));

function capacity(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-capacity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, value, name) {
  const file = path.join(tempDir(t), name || "plan.json");
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

test("the sample gives the same answer as the Sales Capacity Planner's example", () => {
  const result = capacity(sample);
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  const lines = result.out.split("\n");
  assert.equal(lines[0], `File: ${sample}`);
  assert.equal(lines[1], "Answer: Short by $1,067,281. You need 3 more hires starting in Mar 2027 (2.64 before rounding up).");
  assert.equal(lines[2], "Plan: Sample plan");
  assert.ok(lines.includes("Expected bookings: $5,732,719"));
  assert.ok(lines.includes("More hires needed: 3 (2.64 before rounding up)"));
  assert.ok(lines.includes("Dec 2027              9.73                     9.4           $726,498           $5,732,719   $1,067,281"));
});

test("the script prints exactly what the math file reports, after the file line", () => {
  const made = plan.report(plan.calculate(plan.check(SAMPLE)));
  assert.equal(capacity(sample).out, [`File: ${sample}`].concat(made.lines).join("\n"));
  assert.deepEqual(JSON.parse(capacity(sample, "--json").out), JSON.parse(JSON.stringify(Object.assign({ file: sample, saved: null }, made.data))));
});

test("--limit lists fewer start months and says how many are left out", () => {
  const result = capacity(sample, "--limit", "3");
  assert.match(result.out, /\nMay 2027 +\$306,019 +4 \(3\.49 before rounding up\)\nCapped: 7 more start months are not shown\.\n/);
  assert.doesNotMatch(result.out, /\nJun 2027 +\$256,555/);
  const parsed = JSON.parse(capacity(sample, "--limit", "0", "--json").out);
  assert.deepEqual(parsed.newHires.byStartMonth, []);
  assert.equal(parsed.newHires.startMonthsNotShown, 10);
  assert.equal(parsed.moreHiresNeeded, 3);
});

test("--out saves one row for each month, and the file can be read back", (t) => {
  const out = path.join(tempDir(t), "months.csv");
  const result = capacity(sample, "--out", out);
  assert.equal(result.code, 0);
  assert.ok(result.out.endsWith(`\nSaved 12 months to ${out}`));
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Month", "Reps on the team", "Ramped-equivalent reps", "Expected bookings", "Cumulative bookings", "Target left"]);
  assert.equal(saved.rows.length, 12);
  assert.deepEqual(saved.rows[0], ["2027-01", "8", "6.25", "276000", "276000", "6524000"]);
  assert.deepEqual(saved.rows[11], ["2027-12", "9.73", "9.4", "726498", "5732719", "1067281"]);
  // With no target the last column is empty, not a zero.
  const bare = path.join(path.dirname(out), "bare.csv");
  const none = fileWith(t, { first_month: "2027-01", months: 2, quota: 120000, attainment: 100, ramped_reps: 1 });
  assert.equal(capacity(none, "--out", bare).code, 0);
  assert.deepEqual(csv.parse(fs.readFileSync(bare, "utf8")).rows, [["2027-01", "1", "1", "10000", "10000", ""], ["2027-02", "1", "1", "10000", "20000", ""]]);
});

test("the smallest plan runs, and a missing optional number is not filled in", (t) => {
  const result = capacity(fileWith(t, { first_month: "2027-01", quota: 600000, attainment: 80, ramped_reps: 4 }));
  assert.equal(result.code, 0);
  assert.match(result.out, /\nAnswer: Expected bookings for Jan 2027 to Dec 2027 are \$1,920,000\. Give a target to see the gap\.\n/);
  assert.match(result.out, /\nRamp: none given, so a rep counts as fully ramped from the first month\.\n/);
  assert.doesNotMatch(result.out, /Seasonality|Attrition:|Bookings target|Plan:/);
});

test("a plan file that cannot be used is refused with a plain message and exit code 2", (t) => {
  const refused = (value, pattern, name) => {
    const result = capacity(fileWith(t, value, name));
    assert.equal(result.code, 2, result.out);
    assert.equal(result.out, "");
    assert.match(result.err, pattern);
  };
  refused("{ first_month: 2027 }", /is not valid JSON\. Check for a missing comma, quote or bracket\./);
  refused("", /is not valid JSON/);
  refused("[]", /The plan must be an object with first_month, quota and attainment\./);
  refused("null", /The plan must be an object/);
  refused('"2027-01"', /The plan must be an object/);
  refused({ quota: 1, attainment: 1 }, /The first month of the period is needed/);
  refused({ first_month: "2027-01", quota: "900000", attainment: 80 }, /The quota must be a number/);
  refused({ first_month: "2027-01", quota: 1, attainment: 1, Quota: 2 }, /The plan has a key that is not allowed: "Quota"\. Allowed: name, currency, first_month/);
  refused(JSON.stringify({ first_month: "2027-01", quota: 1, attainment: 1, name: "x".repeat(MAX_PLAN_BYTES) }), /is over 64 KB\. A plan is a small file of numbers\./);
  assert.match(capacity(path.join(tempDir(t), "missing.json")).err, /^Cannot find /);
  assert.match(capacity(sample, "--limit", "x").err, /--limit must be a whole number/);
  assert.match(capacity(sample, "--today", "2027-01-01").err, /Unknown option --today/);
  assert.match(capacity(sample, sample).err, /Give one input file/);
  assert.equal(capacity().code, 2);
});

test("the script works from the command line and reads no clock", () => {
  const result = spawnSync(process.execPath, [script, sample], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /^File: .*\nAnswer: Short by \$1,067,281\./);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^capacity\.js: /);
  ["capacity.js", "capacity-plan.js"].forEach((file) => assert.doesNotMatch(fs.readFileSync(path.join(path.dirname(script), file), "utf8"), /Date\.now|new Date\(|localToday/));
});
