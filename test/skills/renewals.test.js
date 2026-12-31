// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
// The renewal-calendar script: reading the file, the report, --today,
// --json and --out. The calendar itself is covered in shared-logic.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run } = require("../../skills/renewal-calendar/scripts/renewals.js");
const csv = require("../../skills/renewal-calendar/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "renewal-calendar", "scripts", "renewals.js");
const sample = path.join(__dirname, "..", "..", "skills", "renewal-calendar", "sample", "renewals.csv");
const FIXED = ["--today", "2027-02-15"];

function renewals(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-renewals-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, text) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
}

test("the sample: fifteen renewals in the window, month by month, with the rows left out by reason", () => {
  const result = renewals(sample, ...FIXED);
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  const lines = result.out.split("\n");
  assert.equal(lines[0], `File: ${sample}`);
  assert.equal(lines[1], "Today: 2027-02-15");
  assert.equal(lines[2], "Rows: 20 (15 in the window, 1 before the as-of date, 1 after the window, 1 with no renewal date, 2 with a renewal date that could not be read)");
  assert.ok(lines.includes("Window: 2027-02-15 to 2028-01-31 (12 months, counting the month of the as-of date)"));
  assert.ok(lines.includes("Columns used: Account (account), Renewal Date (renewal date), ARR (amount)"));
  assert.ok(lines.includes("Mar 2027         3     156,000"));
  assert.ok(lines.includes("Total           15  624,508.50"));
  assert.ok(lines.includes("No renewal date: 1 row, left out. Row 17."));
  assert.ok(lines.includes("Could not read the renewal date: 2 rows, left out. Rows 18, 19."));
  assert.ok(!lines.some((line) => line.startsWith("Inside the notice period")), "no notice section unless a notice period is given");
  const data = JSON.parse(renewals(sample, ...FIXED, "--json").out);
  assert.deepEqual([data.file, data.today, data.todayFromMachine, data.saved], [sample, "2027-02-15", false, null]);
  assert.deepEqual([data.inTheWindow.rows, data.inTheWindow.amount, data.noticePeriod], [15, 624508.5, null]);
  assert.equal(data.byMonth.length, 12);
  assert.deepEqual(data.byMonth[1], { month: "2027-03", label: "Mar 2027", renewals: 3, amount: 156000 });
});

test("--notice-days lists the renewals inside the notice period, and --months sets the window", () => {
  const data = JSON.parse(renewals(sample, ...FIXED, "--notice-days", "60", "--months", "3", "--json").out);
  assert.deepEqual([data.noticePeriod.days, data.noticePeriod.to, data.noticePeriod.rows, data.noticePeriod.amount], [60, "2027-04-16", 6, 231508]);
  assert.deepEqual(data.window, { from: "2027-02-15", to: "2027-04-30", months: 3 });
  assert.equal(data.inTheWindow.rows, 7);
  const text = renewals(sample, ...FIXED, "--notice-days", "60", "--limit", "2").out;
  assert.match(text, /\nInside the notice period given, 60 days, which is a renewal date from 2027-02-15 to 2027-04-16: 6 renewals, 231,508\n/);
  assert.match(text, /\nCapped: 4 more renewals inside the notice period are not shown\.\n/);
  assert.match(text, /\nCapped: 13 more renewals in the window are not shown\.\n/);
});

test("without --today the machine's date is used and the report says so", () => {
  const result = renewals(sample);
  assert.equal(result.code, 0);
  assert.match(result.out.split("\n")[1], /^Today: \d{4}-\d{2}-\d{2} \(this machine's date\. Pass --today to fix it\.\)$/);
  assert.equal(JSON.parse(renewals(sample, "--json").out).todayFromMachine, true);
  // With --today the answer does not depend on the day it is run.
  assert.equal(renewals(sample, ...FIXED).out, renewals(sample, ...FIXED).out);
});

test("--out saves every row as given, with what was read and where it was counted", (t) => {
  const dir = tempDir(t);
  const input = write(dir, "accounts.csv", "Customer,Contract End,ACV,Notes\nAlder,2027-03-01,100,=x()\nBirch,2/20/2027,,\nCedar,soon,5,\nDogwood,,7,\nElm,2027-01-01,9,\nFir,2030-01-01,1,\n");
  const out = path.join(dir, "rows.csv");
  const result = renewals(input, ...FIXED, "--notice-days", "10", "--out", out);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /\nColumns used: Customer \(account\), Contract End \(renewal date\), ACV \(amount\)\n/);
  assert.match(result.out, /\nSaved 6 rows to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Row", "Customer", "Contract End", "ACV", "Notes", "Renewal date read", "Days from today", "Month", "Status", "Inside the notice period", "Notice date"]);
  assert.deepEqual(saved.rows, [
    ["2", "Alder", "2027-03-01", "100", "'=x()", "2027-03-01", "14", "2027-03", "In the window", "No", "2027-02-19"],
    ["3", "Birch", "2/20/2027", "", "", "2027-02-20", "5", "2027-02", "In the window", "Yes", "2027-02-10"],
    ["4", "Cedar", "soon", "5", "", "", "", "", "Could not read the renewal date", "", ""],
    ["5", "Dogwood", "", "7", "", "", "", "", "No renewal date", "", ""],
    ["6", "Elm", "2027-01-01", "9", "", "2027-01-01", "-45", "", "Before the as-of date", "No", "2026-12-22"],
    ["7", "Fir", "2030-01-01", "1", "", "2030-01-01", "1051", "", "After the window", "No", "2029-12-22"],
  ]);
  assert.equal(renewals(input, ...FIXED, "--out", out).code, 2);
  assert.equal(renewals(input, ...FIXED, "--out", input, "--force").code, 2);
});

test("columns can be named, dates can be day first, and a wrong request is refused with exit code 2", (t) => {
  const dir = tempDir(t);
  const input = write(dir, "accounts.csv", "Who,Start,End,Value\nAlder,1/2/2027,5/3/2027,10\n");
  const none = renewals(input, ...FIXED);
  assert.equal(none.code, 2);
  assert.match(none.err, /Could not find the renewal date column\. Name it with --renewal\. The columns are: Who, Start, End, Value\./);
  const named = JSON.parse(renewals(input, ...FIXED, "--renewal", "End", "--amount", "4", "--account", "1", "--json").out);
  assert.deepEqual(named.columns, { account: "Who", renewal: "End", amount: "Value" });
  assert.equal(named.inTheWindow.list[0].renewalDate, "2027-05-03");
  assert.equal(JSON.parse(renewals(input, ...FIXED, "--renewal", "End", "--day-first", "--json").out).inTheWindow.list[0].renewalDate, "2027-03-05");
  assert.equal(JSON.parse(renewals(input, ...FIXED, "--renewal", "End", "--amount", "none", "--json").out).inTheWindow.amount, null);
  const fails = (argv, pattern) => {
    const result = renewals(input, ...argv);
    assert.equal(result.code, 2, argv.join(" "));
    assert.equal(result.out, "");
    assert.match(result.err, pattern);
  };
  fails(["--today", "2027-02-30", "--renewal", "End"], /--today must be a real date written as YYYY-MM-DD/);
  fails(["--today", "15/02/2027", "--renewal", "End"], /--today must be a real date/);
  fails([...FIXED, "--renewal", "End", "--months", "0"], /--months/);
  fails([...FIXED, "--renewal", "End", "--months", "61"], /--months/);
  fails([...FIXED, "--renewal", "End", "--notice-days", "x"], /--notice-days must be a whole number/);
  fails([...FIXED, "--renewal", "End", "--notice-days", "3651"], /--notice-days/);
  fails([...FIXED, "--renewal", "nope"], /--renewal: there is no column called nope/);
  fails([...FIXED, "--renewal", "End", "--amount", "End"], /point at the same column/);
  fails([...FIXED, "--renewal", "End", "--late-after", "3"], /Unknown option/);
});

test("the script works from the command line", () => {
  const result = spawnSync(process.execPath, [script, sample, ...FIXED, "--notice-days", "60"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^File: .*\nToday: 2027-02-15\nRows: 20 \(15 in the window/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout + help.stderr, /renewals\.js: the renewals in a file, month by month/);
  assert.equal(spawnSync(process.execPath, [script], { encoding: "utf8" }).status, 2);
});
