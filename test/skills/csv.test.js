// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const csv = require("../../skills/pipeline-hygiene/scripts/csv.js");

test("reads a simple file into headers and rows", () => {
  const parsed = csv.parse("Name,Amount\nFirst deal,100\nSecond deal,200\n");
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.headers, ["Name", "Amount"]);
  assert.deepEqual(parsed.rows, [
    ["First deal", "100"],
    ["Second deal", "200"],
  ]);
  assert.equal(parsed.truncated, false);
});

test("handles quoted cells, doubled quotes and line breaks inside quotes", () => {
  const parsed = csv.parse('Name,Note\r\n"Harbor, Inc.","said ""yes"""\r\n"Two\nlines",x\r\n');
  assert.deepEqual(parsed.rows, [
    ["Harbor, Inc.", 'said "yes"'],
    ["Two\nlines", "x"],
  ]);
});

test("detects semicolon, tab and pipe separated files", () => {
  assert.equal(csv.parse("a;b\n1;2\n").delimiter, ";");
  assert.equal(csv.parse("a\tb\n1\t2\n").delimiter, "\t");
  assert.equal(csv.parse("a|b\n1|2\n").delimiter, "|");
  assert.deepEqual(csv.parse("a;b\n1;2\n").rows, [["1", "2"]]);
  // A delimiter inside quotes in the header does not count.
  assert.equal(csv.detectDelimiter('"a;b;c;d",x,y\n'), ",");
});

test("skips blank rows, pads short rows and trims long ones", () => {
  const parsed = csv.parse("a,b,c\n\n1\n , ,\n1,2,3,4\n");
  assert.deepEqual(parsed.rows, [
    ["1", "", ""],
    ["1", "2", "3"],
  ]);
});

test("removes a byte order mark and names empty or repeated headers", () => {
  const parsed = csv.parse("\ufeffName,,name,Name\nx,y,z,w\n");
  assert.deepEqual(parsed.headers, ["Name", "Column 2", "name (2)", "Name (3)"]);
});

test("headers named after built-in object properties are kept as plain text", () => {
  const parsed = csv.parse("__proto__,constructor,toString,constructor\n1,2,3,4\n");
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.headers, ["__proto__", "constructor", "toString", "constructor (2)"]);
});

test("refuses empty files, header-only files, non-text and NUL bytes", () => {
  assert.equal(csv.parse("").ok, false);
  assert.equal(csv.parse("\n\n").ok, false);
  assert.match(csv.parse("a,b\n").message, /header row but no records/);
  assert.equal(csv.parse(null).ok, false);
  assert.equal(csv.parse("a,b\n1,\u00002\n").ok, false);
});

test("stops at the row limit and says so", () => {
  const text = "n\n" + Array.from({ length: 50 }, (_, index) => index).join("\n");
  const parsed = csv.parse(text, { maxRows: 10 });
  assert.equal(parsed.rows.length, 10);
  assert.equal(parsed.truncated, true);
  assert.equal(csv.parse(text, { maxRows: 50 }).truncated, false);
});

test("a file with no line break at the end keeps its last row", () => {
  assert.deepEqual(csv.parse("a,b\n1,2").rows, [["1", "2"]]);
});

test("formula cells get a leading apostrophe when saved", () => {
  ["=1+1", "+cmd", "-cmd", "@sum", "\tx", "\rx", "=HYPERLINK(\"x\")", "-1+1", "+1 (555) 010-0199 x=1"].forEach((value) => {
    assert.equal(csv.safeCell(value), "'" + value, value);
  });
});

test("plain signed numbers and phone numbers stay as typed", () => {
  ["-40", "+12", "-1,250.50", "+0.5", "+1 555 010 0199", "+1 (555) 010-0199", "+44 20.5550.0100"].forEach((value) => {
    assert.equal(csv.safeCell(value), value, value);
  });
  ["plain", "12", "a=b", "", "x-1"].forEach((value) => assert.equal(csv.safeCell(value), value));
  assert.equal(csv.safeCell(null), "");
  assert.equal(csv.safeCell(undefined), "");
  assert.equal(csv.safeCell(7), "7");
  assert.equal(csv.safeCell(-7), "-7");
});

test("serialize quotes what needs quoting and round trips through parse", () => {
  const rows = [
    ["Name", "Note"],
    ['Harbor, "Inc."', "line one\nline two"],
    ["=SUM(A1)", "-5"],
  ];
  const text = csv.serialize(rows);
  assert.equal(text.split("\r\n")[0], "Name,Note");
  const parsed = csv.parse(text);
  assert.deepEqual(parsed.rows, [
    ['Harbor, "Inc."', "line one\nline two"],
    ["'=SUM(A1)", "-5"],
  ]);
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
