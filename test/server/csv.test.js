// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const csv = require("../../server/lib/csv.js");

test("parses quoted cells, doubled quotes and line breaks inside quotes", () => {
  const parsed = csv.parse('Name,Note\r\n"Harbor, Inc.","said ""hi""\nthen left"\nPlain,x\n');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.headers, ["Name", "Note"]);
  assert.deepEqual(parsed.rows, [
    ["Harbor, Inc.", 'said "hi"\nthen left'],
    ["Plain", "x"],
  ]);
});

test("reads the same rows with LF and CRLF line endings", () => {
  const unix = csv.parse("a,b\n1,2\n3,4\n");
  const windows = csv.parse("a,b\r\n1,2\r\n3,4\r\n");
  assert.deepEqual(unix.rows, windows.rows);
  assert.deepEqual(unix.headers, windows.headers);
});

test("detects comma, semicolon, tab and pipe", () => {
  assert.equal(csv.parse("a;b\n1;2\n").delimiter, ";");
  assert.equal(csv.parse("a\tb\n1\t2\n").delimiter, "\t");
  assert.equal(csv.parse("a|b\n1|2\n").delimiter, "|");
  assert.equal(csv.parse("a,b\n1,2\n").delimiter, ",");
  assert.equal(csv.detectDelimiter('"a;b;c;d",x\n'), ",");
});

test("names empty and repeated headers, and pads short rows", () => {
  const parsed = csv.parse("Name,,Name\nx\n1,2,3,4\n");
  assert.deepEqual(parsed.headers, ["Name", "Column 2", "Name (2)"]);
  assert.deepEqual(parsed.rows, [
    ["x", "", ""],
    ["1", "2", "3"],
  ]);
});

test("drops a byte order mark and skips blank rows", () => {
  const parsed = csv.parse("\ufeffa,b\n\n1,2\n , \n");
  assert.deepEqual(parsed.headers, ["a", "b"]);
  assert.equal(parsed.rows.length, 1);
});

test("refuses empty text, a header with no records, binary text and text that is not a string", () => {
  assert.equal(csv.parse("").ok, false);
  assert.equal(csv.parse("\n\n").ok, false);
  assert.match(csv.parse("a,b\n").message, /header row but no records/);
  assert.equal(csv.parse("a,b\n1,\u0000\n").ok, false);
  assert.equal(csv.parse(null).ok, false);
});

test("says when a file has more rows than the limit", () => {
  const within = csv.parse("a\n1\n2\n3\n", { maxRows: 3 });
  assert.equal(within.truncated, false);
  assert.equal(within.rows.length, 3);
  const over = csv.parse("a\n1\n2\n3\n4\n", { maxRows: 3 });
  assert.equal(over.truncated, true);
});

test("a header named like an object property is only ever a name", () => {
  const parsed = csv.parse("__proto__,constructor,toString\n1,2,3\n");
  assert.deepEqual(parsed.headers, ["__proto__", "constructor", "toString"]);
  assert.equal({}.polluted, undefined);
});

test("this module makes no CSV text, because the server writes nothing", () => {
  assert.deepEqual(Object.keys(csv).sort(), ["detectDelimiter", "parse"]);
});

test("every header gets a name no other column has, also when a later header is written like a numbered one", () => {
  const headers = (line) => csv.parse(line + "\n1\n").headers;
  // The header that is written "A (2)" keeps its name, and the repeat counts on to the next free number.
  assert.deepEqual(headers("A,A,A (2)"), ["A", "A (3)", "A (2)"]);
  assert.deepEqual(headers("A,A (2),A"), ["A", "A (2)", "A (3)"]);
  assert.deepEqual(headers("A,a,A (2),A (3),A"), ["A", "a (4)", "A (2)", "A (3)", "A (5)"]);
  assert.deepEqual(headers("A (2),A (2),A,A"), ["A (2)", "A (2) (2)", "A", "A (3)"]);
  assert.deepEqual(headers(",Column 1,,Column 3"), ["Column 1", "Column 1 (2)", "Column 3", "Column 3 (2)"]);
  assert.deepEqual(headers("x,X,x,X (2)"), ["x", "X (3)", "x (4)", "X (2)"]);
  // Whatever the first row holds, no two names are the same, in any letter case.
  ["A,A,A (2),a (3),A (3) (2),A", "N (2),N,N,N (2),n,N (3)", ",,,Column 2,column 2 (2),COLUMN 3"].forEach((line) => {
    const names = headers(line).map((name) => name.toLowerCase());
    assert.equal(new Set(names).size, names.length, line);
  });
  // A wide header row of one name is still named in one pass.
  const wide = headers(new Array(20000).fill("Same").join(","));
  assert.equal(wide[19999], "Same (20000)");
  assert.equal(new Set(wide).size, 20000);
});
