// Ported from the tests of GTM MCP Server 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const c = require("../../server/lib/common.js");

const ESC = "\u001b";

test("show turns control and text-direction characters into spaces", () => {
  assert.equal(c.show(`a${ESC}[31mb`), "a [31mb");
  assert.equal(c.show("a\u0007b\u0000c"), "a b c");
  assert.equal(c.show("line one\nline two\r\n\tend"), "line one line two   end");
  assert.equal(c.show("safe\u202egnp.exe"), "safe gnp.exe");
  assert.equal(c.show("x\u2066y\u2069z\u200fq\u061cr"), "x y z q r");
  assert.equal(c.show("a\u2028b\u2029c\u0085d\u009be"), "a b c d e");
  assert.equal(c.show("\ufeffname"), "name");
});

test("show handles empty values, numbers and length limits", () => {
  assert.equal(c.show(null), "");
  assert.equal(c.show(undefined), "");
  assert.equal(c.show(42), "42");
  assert.equal(c.show("  padded  "), "padded");
  assert.equal(c.show("abcdefghij", 5), "abcd\u2026");
  assert.equal(c.show("abcde", 5), "abcde");
});

test("show keeps ordinary text from other alphabets", () => {
  assert.equal(c.show("Zo\u00eb \u0141ukasz \u65e5\u672c"), "Zo\u00eb \u0141ukasz \u65e5\u672c");
});

test("cleanLine keeps leading spaces and cleans the rest", () => {
  assert.equal(c.cleanLine(`  row 2  a${ESC}b  `), "  row 2  a b");
});

test("cleanDeep cleans every string in a result and keeps numbers", () => {
  const cleaned = c.cleanDeep({ a: `x${ESC}y`, list: ["p\u202eq", 3, null, true], inner: { n: 1.5, bad: NaN, gone: undefined } });
  assert.deepEqual(cleaned, { a: "x y", list: ["p q", 3, null, true], inner: { n: 1.5, bad: null, gone: null } });
  assert.equal(c.cleanDeep("z".repeat(600)).length, 500);
});

test("findColumn finds by header in any case, or by position", () => {
  const headers = ["Deal Name", " Stage ", "Amount"];
  assert.equal(c.findColumn(headers, "stage"), 1);
  assert.equal(c.findColumn(headers, "AMOUNT"), 2);
  assert.equal(c.findColumn(headers, "1"), 0);
  assert.equal(c.findColumn(headers, "3"), 2);
  assert.equal(c.findColumn(headers, "4"), -1);
  assert.equal(c.findColumn(headers, "0"), -1);
  assert.equal(c.findColumn(headers, "Owner"), -1);
});

test("guessColumn takes whole header names only", () => {
  assert.equal(c.guessColumn(["Stage Notes", "Stage"], ["stage"]), 1);
  assert.equal(c.guessColumn(["Close_Date"], ["close date"]), 0);
  assert.equal(c.guessColumn(["Owner Email"], ["owner"]), -1);
});

test("chooseColumn uses the named column, the guess, or none", () => {
  const headers = ["Name", "Stage"];
  assert.equal(c.chooseColumn(headers, undefined, ["stage"], "stage_column"), 1);
  assert.equal(c.chooseColumn(headers, "none", ["stage"], "stage_column"), -1);
  assert.equal(c.chooseColumn(headers, "Name", ["stage"], "stage_column"), 0);
  assert.throws(() => c.chooseColumn(headers, `Miss${ESC}ing`, [], "stage_column"), (error) => {
    assert.ok(error instanceof c.UsageError);
    assert.match(error.message, /stage_column: there is no column called Miss ing\. The columns are: Name, Stage\./);
    return true;
  });
});

test("parseNumber reads plain, grouped, money and percent text", () => {
  assert.equal(c.parseNumber("1,250"), 1250);
  assert.equal(c.parseNumber("$40,000.50"), 40000.5);
  assert.equal(c.parseNumber("-3"), -3);
  assert.equal(c.parseNumber("12%"), 12);
  assert.equal(c.parseNumber("\u20ac 7"), 7);
  assert.equal(c.parseNumber("1,25"), null);
  assert.equal(c.parseNumber("about 5"), null);
  assert.equal(c.parseNumber(""), null);
  assert.equal(c.parseNumber("1e9"), null);
  assert.equal(c.parseNumber("9".repeat(41)), null);
});

test("parseDate reads the written forms and refuses the rest", () => {
  assert.equal(c.parseDate("2026-03-09").ms, Date.UTC(2026, 2, 9));
  assert.equal(c.parseDate("2026-03-09").hasTime, false);
  assert.equal(c.parseDate("2026-03-09 14:05").ms, Date.UTC(2026, 2, 9, 14, 5));
  assert.equal(c.parseDate("2026-03-09T14:05:30Z").offset, 0);
  assert.equal(c.parseDate("2026-03-09T14:05:30+02:00").offset, 120);
  assert.equal(c.parseDate("2026-03-09T14:05:30-0530").offset, -330);
  assert.equal(c.parseDate("3/9/2026").ms, Date.UTC(2026, 2, 9));
  assert.equal(c.parseDate("3/9/2026", true).ms, Date.UTC(2026, 8, 3));
  assert.equal(c.parseDate("3/9/2026 2:05 PM").ms, Date.UTC(2026, 2, 9, 14, 5));
  assert.equal(c.parseDate("3/9/2026 12:05 AM").ms, Date.UTC(2026, 2, 9, 0, 5));
  ["", "soon", "2026-02-30", "2026-13-01", "13/13/2026", "3/9/26", "2026-03-09 25:00", "3/9/2026 13:00 PM", "1969-01-01", "x".repeat(50)].forEach((text) => {
    assert.equal(c.parseDate(text), null, text);
  });
});

test("count, plural, percent and round2 format numbers the same everywhere", () => {
  assert.equal(c.count(1250.5), "1,250.5");
  assert.equal(c.count(317750.5), "317,750.5");
  assert.equal(c.plural(1, "row", "rows"), "1 row");
  assert.equal(c.plural(2000, "row", "rows"), "2,000 rows");
  assert.equal(c.percent(8, 15), "53.3%");
  assert.equal(c.percent(1, 0), "n/a");
  assert.equal(c.round2(1.23456), 1.23);
  assert.equal(c.round2(null), null);
});

test("median and percentile", () => {
  assert.equal(c.median([]), null);
  assert.equal(c.median([1, 3, 9]), 3);
  assert.equal(c.median([1, 3, 5, 9]), 4);
  assert.equal(c.percentile([], 0.9), null);
  assert.equal(c.percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9);
  assert.equal(c.percentile([5], 0.9), 5);
});

test("table lines up columns and trims the right edge", () => {
  assert.deepEqual(c.table([["Name", "N"], ["a", "10"], ["long name", "2"]], [1]), ["Name        N", "a          10", "long name   2"]);
});

test("dayNumber and isoDay", () => {
  const day = c.parseDate("2026-12-15");
  assert.equal(c.dayNumber(c.parseDate("2026-12-16")) - c.dayNumber(day), 1);
  assert.equal(c.isoDay(day.ms), "2026-12-15");
  assert.match(c.localToday(), /^\d{4}-\d{2}-\d{2}$/);
});

test("a very long cell is refused as a number or a date at once", () => {
  const cell = "1" + " ".repeat(2000000) + "x";
  const started = Date.now();
  assert.equal(c.parseNumber(cell), null);
  assert.equal(c.parseDate(cell), null);
  assert.ok(Date.now() - started < 2000);
});
