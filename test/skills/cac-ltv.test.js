// Ported from the tests of GTM Agent Skills 0.6.0. Only the paths differ.
// The cac-payback-ltv script: reading the numbers file, the report, --json and --out.
// The math itself is covered in calculators.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, MAX_INPUT_BYTES } = require("../../skills/cac-payback-ltv/scripts/cac-ltv.js");
const model = require("../../skills/cac-payback-ltv/scripts/ltv-model.js");
const csv = require("../../skills/cac-payback-ltv/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "cac-payback-ltv", "scripts", "cac-ltv.js");
const sample = path.join(__dirname, "..", "..", "skills", "cac-payback-ltv", "sample", "unit-economics.json");
const SAMPLE = JSON.parse(fs.readFileSync(sample, "utf8"));

function cacLtv(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-cac-ltv-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, value, name) {
  const file = path.join(tempDir(t), name || "numbers.json");
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

test("the sample gives the same answer as the CAC Payback and LTV Calculator's example", () => {
  const result = cacLtv(sample);
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  const lines = result.out.split("\n");
  assert.equal(lines[0], `File: ${sample}`);
  assert.equal(lines[1], "Answer: CAC $4,500. Paid back in 11.3 months on gross margin. Lifetime value $12,111, 2.7x CAC.");
  assert.equal(lines[2], "Name: Sample numbers");
  assert.ok(lines.includes("Spend counted in CAC: 4 of 5 lines, $540,000 of $600,000. Left out: Brand and events ($60,000). With every line counted, CAC would be $5,000."));
  assert.ok(lines.includes("Churn: 24% a year, which is 2.26% a month, converted by compounding."));
  assert.ok(lines.includes("Expected lifetime: 33 months inside the cap (44.2 months with no cap)"));
  assert.ok(lines.includes("Capped at 60 months and discounted at 10% a year  $12,111        2.7x  Yes"));
  assert.ok(lines.includes("Capped: 36 more months are not shown."));
});

test("the script prints exactly what the math file reports, after the file line", () => {
  const made = model.report(model.calculate(model.check(SAMPLE)), 24);
  assert.equal(cacLtv(sample).out, [`File: ${sample}`].concat(made.lines).join("\n"));
  assert.deepEqual(JSON.parse(cacLtv(sample, "--json").out), JSON.parse(JSON.stringify(Object.assign({ file: sample, saved: null }, made.data))));
});

test("--limit sets the months of the curve that are listed", () => {
  const few = cacLtv(sample, "--limit", "2");
  assert.match(few.out, /\n    2 +\$392\.55 +\$792\.55  No\nCapped: 58 more months are not shown\.\n/);
  const all = JSON.parse(cacLtv(sample, "--limit", "600", "--json").out);
  assert.equal(all.curve.length, 60);
  assert.equal(all.curveMonthsNotShown, 0);
  const none = cacLtv(sample, "--limit", "0");
  assert.doesNotMatch(none.out, /The curve:/);
  assert.match(none.out, /\nAnswer: CAC \$4,500\./);
});

test("--out saves every month of the curve, whatever --limit says", (t) => {
  const out = path.join(tempDir(t), "curve.csv");
  const result = cacLtv(sample, "--limit", "3", "--out", out);
  assert.equal(result.code, 0);
  assert.ok(result.out.endsWith(`\nSaved 60 months of the curve to ${out}`));
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Month", "Margin in the month", "Added up", "CAC earned back"]);
  assert.equal(saved.rows.length, 60);
  assert.deepEqual(saved.rows[0], ["1", "400", "400", "No"]);
  assert.deepEqual(saved.rows[12], ["13", "319.2", "4657", "Yes"]);
  assert.deepEqual(saved.rows[59].slice(0, 1).concat(saved.rows[59].slice(2)), ["60", "14524", "Yes"]);
  // With no cap the curve runs for 600 months.
  const open = path.join(path.dirname(out), "open.csv");
  const uncapped = fileWith(t, Object.assign({}, SAMPLE, { cap_months: undefined }));
  assert.equal(cacLtv(uncapped, "--out", open).code, 0);
  assert.equal(csv.parse(fs.readFileSync(open, "utf8")).rows.length, 600);
});

test("the smallest file runs, and a missing optional number is not filled in", (t) => {
  const result = cacLtv(fileWith(t, { spend: [{ amount: 12000 }], customers: 10, revenue: 200, margin: 50, churn: 5 }));
  assert.equal(result.code, 0);
  assert.match(result.out, /\nAnswer: CAC \$1,200\. Paid back in 12 months on gross margin\. Lifetime value \$2,000, 1\.7x CAC\.\n/);
  assert.match(result.out, /\nCap on lifetime: none\.\n/);
  assert.doesNotMatch(result.out, /Expansion:|Discount rate:|Name:/);
  assert.match(result.out, /\nLine 1 +\$12,000  Counted\n/);
});

test("a numbers file that cannot be used is refused with a plain message and exit code 2", (t) => {
  const refused = (value, pattern) => {
    const result = cacLtv(fileWith(t, value));
    assert.equal(result.code, 2, result.out);
    assert.equal(result.out, "");
    assert.match(result.err, pattern);
  };
  refused("{ spend: [] }", /is not valid JSON\. Check for a missing comma, quote or bracket\./);
  refused("[]", /The numbers must be an object with spend, customers, revenue, margin and churn\./);
  refused({ customers: 1, revenue: 1, margin: 1, churn: 1 }, /The spend is needed/);
  refused(Object.assign({}, SAMPLE, { churn: "24%" }), /The churn must be a percent from 0 to 100/);
  refused(Object.assign({}, SAMPLE, { Churn: 24 }), /The set of numbers has a key that is not allowed: "Churn"\. Allowed: name, currency, spend/);
  refused(Object.assign({}, SAMPLE, { spend: [{ amount: 1, include: false }] }), /Spend line 1 has a key that is not allowed: "include"\. Allowed: name, amount, in_cac\./);
  refused(JSON.stringify(Object.assign({}, SAMPLE, { name: "x".repeat(MAX_INPUT_BYTES) })), /is over 64 KB\. This reads a small file of numbers\./);
  assert.match(cacLtv(path.join(tempDir(t), "missing.json")).err, /^Cannot find /);
  assert.match(cacLtv(sample, "--limit", "-1").err, /Unknown option -1|--limit must be a whole number/);
  assert.match(cacLtv(sample, "--cap", "12").err, /Unknown option --cap/);
  assert.equal(cacLtv().code, 2);
});

test("the script works from the command line and reads no clock", () => {
  const result = spawnSync(process.execPath, [script, sample], { encoding: "utf8" });
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /^File: .*\nAnswer: CAC \$4,500\./);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^cac-ltv\.js: /);
  ["cac-ltv.js", "ltv-model.js"].forEach((file) => assert.doesNotMatch(fs.readFileSync(path.join(path.dirname(script), file), "utf8"), /Date\.now|new Date\(|localToday/));
});
