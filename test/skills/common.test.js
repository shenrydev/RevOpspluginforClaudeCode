// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const c = require("../../skills/pipeline-hygiene/scripts/common.js");

const SPEC = { values: { "--out": "out", "--limit": "limit", "--by": "by" }, flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" }, repeat: ["by"] };

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-common-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("parseArgs reads values, flags, inline values and positionals", () => {
  const parsed = c.parseArgs(["file.csv", "--out", "x.csv", "--limit=5", "--json", "-h"], SPEC);
  assert.deepEqual(parsed.positional, ["file.csv"]);
  assert.deepEqual(parsed.options, { out: "x.csv", limit: "5", json: true, help: true });
});

test("parseArgs collects an option that may repeat", () => {
  assert.deepEqual(c.parseArgs(["--by", "Owner", "--by=Source"], SPEC).options.by, ["Owner", "Source"]);
});

test("parseArgs refuses unknown options, missing values and repeated options", () => {
  assert.throws(() => c.parseArgs(["--nope"], SPEC), /Unknown option --nope/);
  assert.throws(() => c.parseArgs(["-x"], SPEC), /Unknown option/);
  assert.throws(() => c.parseArgs(["--out"], SPEC), /--out needs a value/);
  assert.throws(() => c.parseArgs(["--out", "a", "--out", "b"], SPEC), /given twice/);
  assert.throws(() => c.parseArgs(["--json=yes"], SPEC), /does not take a value/);
});

test("parseArgs refuses a value that is itself an option", () => {
  assert.throws(() => c.parseArgs(["--out", "--force"], SPEC), /--out needs a value, but --force is an option/);
  assert.throws(() => c.parseArgs(["--out", "--limit", "5"], SPEC), /is an option/);
  assert.throws(() => c.parseArgs(["--out=--json"], SPEC), /is an option/);
  assert.throws(() => c.parseArgs(["--by", "-h"], SPEC), /is an option/);
});

test("parseArgs never reads inherited property names as options", () => {
  ["--__proto__", "--constructor", "--toString", "--hasOwnProperty", "--valueOf"].forEach((name) => {
    assert.throws(() => c.parseArgs([name, "x"], SPEC), /Unknown option/);
  });
  const parsed = c.parseArgs(["__proto__", "constructor"], SPEC);
  assert.deepEqual(parsed.positional, ["__proto__", "constructor"]);
  assert.equal(Object.keys(parsed.options).length, 0);
});

test("a lone dash is a positional, so the reader can refuse it with a clear message", () => {
  assert.deepEqual(c.parseArgs(["-"], SPEC).positional, ["-"]);
  assert.throws(() => c.readInput("-", { inputs: [] }), /does not read standard input/);
});

test("show strips control and text-direction characters and truncates", () => {
  assert.equal(c.show("a\u001b[31mb\u202ec"), "a [31mb c");
  assert.equal(c.show("x\u0000\u0007\u009b\u2066\u2069\u2028y"), "x      y");
  assert.equal(c.show(null), "");
  assert.equal(c.show(undefined), "");
  assert.equal(c.show(12), "12");
  assert.equal(c.show("abcdefghij", 5), "abcd…");
  assert.equal(c.show("abc", 5), "abc");
});

test("wholeNumber accepts digits within the range only", () => {
  assert.equal(c.wholeNumber("30", "--x", 1), 30);
  ["", "3.5", "-1", "1e3", "abc", "12345678901"].forEach((value) => assert.throws(() => c.wholeNumber(value, "--x", 0), /whole number/));
  assert.throws(() => c.wholeNumber("0", "--x", 1), /1 or more/);
  assert.throws(() => c.wholeNumber("9", "--x", 1, 5), /5 or less/);
});

test("parseNumber reads plain, comma and currency numbers and nothing else", () => {
  assert.equal(c.parseNumber("1250"), 1250);
  assert.equal(c.parseNumber(" 1,250.50 "), 1250.5);
  assert.equal(c.parseNumber("$40,000"), 40000);
  assert.equal(c.parseNumber("-3"), -3);
  assert.equal(c.parseNumber("-$3.5"), -3.5);
  assert.equal(c.parseNumber("45%"), 45);
  ["", "about 40", "1,25", "12k", "1.2.3", "1e5", "Infinity", "0x10", "ten", null, undefined].forEach((value) => assert.equal(c.parseNumber(value), null, String(value)));
});

test("parseDate reads ISO dates and times as written", () => {
  assert.deepEqual(c.parseDate("2026-03-09"), { ms: Date.UTC(2026, 2, 9), hasTime: false, offset: null });
  assert.deepEqual(c.parseDate("2026-03-09 14:05"), { ms: Date.UTC(2026, 2, 9, 14, 5), hasTime: true, offset: null });
  assert.deepEqual(c.parseDate("2026-03-09T14:05:30"), { ms: Date.UTC(2026, 2, 9, 14, 5, 30), hasTime: true, offset: null });
  assert.equal(c.parseDate("2026-03-09T14:05:30.123Z").offset, 0);
  assert.equal(c.parseDate("2026-03-09T14:05:30.123Z").ms, Date.UTC(2026, 2, 9, 14, 5, 30));
  assert.equal(c.parseDate("2026-03-09T14:05:30+02:00").offset, 120);
  assert.equal(c.parseDate("2026-03-09T14:05:30-0530").offset, -330);
  // The wall clock time is kept. An offset is recorded, never applied.
  assert.equal(c.parseDate("2026-03-09T14:05:30+02:00").ms, Date.UTC(2026, 2, 9, 14, 5, 30));
});

test("parseDate reads slash dates month first, or day first when asked", () => {
  assert.equal(c.parseDate("3/9/2026").ms, Date.UTC(2026, 2, 9));
  assert.equal(c.parseDate("3/9/2026", true).ms, Date.UTC(2026, 8, 3));
  assert.equal(c.parseDate("12/28/2026 2:05 PM").ms, Date.UTC(2026, 11, 28, 14, 5));
  assert.equal(c.parseDate("12/28/2026 12:05 AM").ms, Date.UTC(2026, 11, 28, 0, 5));
  assert.equal(c.parseDate("12/28/2026 12:05pm").ms, Date.UTC(2026, 11, 28, 12, 5));
  assert.equal(c.parseDate("12/28/2026, 14:05:09").ms, Date.UTC(2026, 11, 28, 14, 5, 9));
  assert.equal(c.parseDate("28/12/2026"), null);
  assert.equal(c.parseDate("28/12/2026", true).ms, Date.UTC(2026, 11, 28));
});

test("parseDate refuses anything it is not sure of", () => {
  [
    "",
    "soon",
    "last week",
    "2026-02-30",
    "2026-13-01",
    "2026-00-10",
    "2026-3-9",
    "3/9/26",
    "2026-03-09 25:00",
    "2026-03-09 10:60",
    "3/9/2026 13:00 PM",
    "3/9/2026 0:30 AM",
    "1969-12-31",
    "2201-01-01",
    "2026-03-09T10:00+15:00",
    "46090",
    "March 9, 2026",
    "2026-03-09 extra",
    "x".repeat(41),
    null,
    undefined,
  ].forEach((value) => assert.equal(c.parseDate(value), null, String(value)));
  assert.notEqual(c.parseDate("2028-02-29"), null);
  assert.equal(c.parseDate("2027-02-29"), null);
});

test("dayNumber and isoDay agree with the calendar", () => {
  const a = c.parseDate("2026-12-15");
  const b = c.parseDate("2026-11-14 23:59");
  assert.equal(c.dayNumber(a) - c.dayNumber(b), 31);
  assert.equal(c.isoDay(b.ms), "2026-11-14");
  assert.match(c.localToday(), /^\d{4}-\d{2}-\d{2}$/);
  assert.notEqual(c.parseDate(c.localToday()), null);
});

test("column guessing takes whole header names only", () => {
  const headers = ["Account Owner Notes", "Owner", "Renamed Stage", "stage_name", "Close  Date"];
  assert.equal(c.guessColumn(headers, ["owner"]), 1);
  assert.equal(c.guessColumn(headers, ["stage", "stage name"]), 3);
  assert.equal(c.guessColumn(headers, ["close date"]), 4);
  assert.equal(c.guessColumn(["Username", "Filename", "Surname"], ["name"]), -1);
  assert.equal(c.guessColumn(["Preamount", "Amount Paid"], ["amount"]), -1);
  // The order of the name list decides, not the order of the columns.
  assert.equal(c.guessColumn(["Name", "Deal Name"], ["deal name", "name"]), 1);
  assert.equal(c.plainHeader("  Close-Date (UTC) "), "close date utc");
});

test("findColumn takes a header in any letter case or a position", () => {
  const headers = ["Name", "Work Email", "3"];
  assert.equal(c.findColumn(headers, "work email"), 1);
  assert.equal(c.findColumn(headers, " NAME "), 0);
  assert.equal(c.findColumn(headers, "2"), 1);
  assert.equal(c.findColumn(headers, "3"), 2);
  assert.equal(c.findColumn(headers, "0"), -1);
  assert.equal(c.findColumn(headers, "4"), -1);
  assert.equal(c.findColumn(headers, "Email"), -1);
  assert.equal(c.findColumn(["__proto__"], "constructor"), -1);
});

test("chooseColumn uses the named column, the guess, or none", () => {
  const headers = ["Deal", "Rep"];
  assert.equal(c.chooseColumn(headers, undefined, ["owner"], "--owner"), -1);
  assert.equal(c.chooseColumn(headers, "Rep", ["owner"], "--owner"), 1);
  assert.equal(c.chooseColumn(headers, "none", ["deal"], "--name"), -1);
  assert.throws(() => c.chooseColumn(headers, "Owner", ["owner"], "--owner"), /--owner: there is no column called Owner\. The columns are: Deal, Rep\./);
  const many = Array.from({ length: 60 }, (_, index) => "Column " + index);
  assert.match(c.columnList(many), /and more\.$/);
});

test("median and percentile", () => {
  assert.equal(c.median([]), null);
  assert.equal(c.median([4]), 4);
  assert.equal(c.median([1, 3]), 2);
  assert.equal(c.median([1, 3, 10]), 3);
  assert.equal(c.percentile([], 0.9), null);
  assert.equal(c.percentile([7], 0.9), 7);
  assert.equal(c.percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
  assert.equal(c.percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0.9), 10);
  assert.equal(c.percentile([1, 2], 0.9), 2);
});

test("count, plural and percent", () => {
  assert.equal(c.count(1234567), "1,234,567");
  assert.equal(c.count(1250.5), "1,250.5");
  assert.equal(c.plural(1, "row", "rows"), "1 row");
  assert.equal(c.plural(2, "row", "rows"), "2 rows");
  assert.equal(c.percent(1, 3), "33.3%");
  assert.equal(c.percent(0, 0), "n/a");
});

test("table lines up columns", () => {
  assert.deepEqual(c.table([["Name", "N"], ["Long name", "12"], ["x", "3"]], [1]), ["Name        N", "Long name  12", "x           3"]);
  assert.deepEqual(c.table([["a", "b"]], [], "  "), ["  a  b"]);
});

test("toJson escapes the characters JSON leaves alone", () => {
  const text = c.toJson({ value: "a\u001b[31m\u202e\u009b\u2066\u2028\u007fz" });
  assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
  assert.equal(JSON.parse(text).value, "a\u001b[31m\u202e\u009b\u2066\u2028\u007fz");
});

test("readInput refuses missing files, folders, oversized files and binary files", (t) => {
  const dir = tempDir(t);
  const session = { inputs: [] };
  assert.throws(() => c.readInput(path.join(dir, "nope.csv"), session), /Cannot find/);
  assert.throws(() => c.readInput(dir, session), /is not a file/);
  const binary = path.join(dir, "binary.csv");
  fs.writeFileSync(binary, Buffer.from([0x61, 0x2c, 0x62, 0x0a, 0x00, 0x01]));
  assert.throws(() => c.readInput(binary, session), /is not plain text/);
  const small = path.join(dir, "small.csv");
  fs.writeFileSync(small, "\ufeffa,b\n1,2\n");
  assert.throws(() => c.readInput(small, session, 4, "is too large."), /is too large\./);
  assert.deepEqual(session.inputs, []);
  assert.equal(c.readInput(small, session), "a,b\n1,2\n");
  assert.deepEqual(session.inputs, [small]);
});

test("the limits are 50 MB and 500,000 rows", () => {
  assert.equal(c.MAX_FILE_BYTES, 50 * 1024 * 1024);
  assert.equal(c.MAX_ROWS, 500000);
});

test("saveFile creates owner-only files and never replaces one unless forced", { skip: process.platform === "win32" }, (t) => {
  const dir = tempDir(t);
  const session = { inputs: [], outputs: [] };
  const target = path.join(dir, "out.csv");
  c.saveFile(target, "one", session, {});
  assert.equal(fs.readFileSync(target, "utf8"), "one");
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.throws(() => c.saveFile(target, "two", session, {}), /already exists\. Use --force/);
  assert.equal(fs.readFileSync(target, "utf8"), "one");
  fs.chmodSync(target, 0o644);
  c.saveFile(target, "three", session, { force: true });
  assert.equal(fs.readFileSync(target, "utf8"), "three");
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  assert.throws(() => c.saveFile(path.join(dir, "missing", "out.csv"), "x", session, {}), /Could not write .*ENOENT/);
  assert.throws(() => c.saveFile(dir, "x", session, { force: true }), /Could not write/);
  assert.throws(() => c.guardOutput("-", session), /needs a file name/);
  assert.throws(() => c.guardOutput(" ", session), /needs a file name/);
});

test("guardOutput refuses the input by name, by relative path, by symlink and by hard link", { skip: process.platform === "win32" }, (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "in.csv");
  fs.writeFileSync(input, "a\n1\n");
  const session = { inputs: [input], outputs: [] };
  assert.throws(() => c.guardOutput(input, session), /is a file being read/);
  assert.throws(() => c.guardOutput(path.join(dir, "sub", "..", "in.csv"), session), /is a file being read/);
  const link = path.join(dir, "link.csv");
  fs.symlinkSync(input, link);
  assert.throws(() => c.guardOutput(link, session), /is a file being read/);
  const hard = path.join(dir, "hard.csv");
  fs.linkSync(input, hard);
  assert.throws(() => c.guardOutput(hard, session), /is a file being read/);
  assert.throws(() => c.saveFile(hard, "x", session, { force: true }), /is a file being read/);
  assert.equal(fs.readFileSync(input, "utf8"), "a\n1\n");
  assert.equal(c.guardOutput(path.join(dir, "new.csv"), session), path.join(dir, "new.csv"));
});

test("runner prints help, refuses no file or two files, and turns a UsageError into exit code 2", () => {
  const calls = [];
  const run = c.runner(SPEC, "HELP TEXT", (file, options) => {
    calls.push(file);
    if (options.json) throw new c.UsageError("told you");
  });
  const io = () => {
    const lines = { out: [], err: [] };
    return { lines, out: (line) => lines.out.push(line), err: (line) => lines.err.push(line) };
  };
  let streams = io();
  assert.equal(run(["--help"], streams), 0);
  assert.deepEqual(streams.lines.out, ["HELP TEXT"]);
  streams = io();
  assert.equal(run([], streams), 2);
  assert.deepEqual(streams.lines.err, ["HELP TEXT"]);
  streams = io();
  assert.equal(run(["a", "b"], streams), 2);
  assert.match(streams.lines.err[0], /Give one input file/);
  streams = io();
  assert.equal(run(["a"], streams), 0);
  assert.equal(run(["a", "--json"], streams), 2);
  assert.deepEqual(streams.lines.err, ["told you"]);
  assert.deepEqual(calls, ["a", "a"]);
  const broken = c.runner(SPEC, "", () => {
    throw new TypeError("bug");
  });
  assert.throws(() => broken(["a"], io()), TypeError);
});
