// Ported from the tests of GTM MCP Server 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const utm = require("../../server/lib/utm.js");
const { UsageError } = require("../../server/lib/common.js");

const sampleText = fs.readFileSync(path.join(__dirname, "..", "..", "server", "sample", "links.csv"), "utf8");
const parseTable = (text) => csv.parse(text);
const readLines = (lines) => utm.readLinks("links.txt", lines.join("\n") + "\n", undefined, parseTable, 500000);
const keys = (link) => utm.inspect(link).problems.map((problem) => problem.key);
const countOf = (result, key) => result.problems.find((problem) => problem.key === key).links;

test("the sample file gives the numbers shown in the README", () => {
  const read = utm.readLinks("links.csv", sampleText, undefined, parseTable, 500000);
  assert.equal(read.source, "column URL");
  const result = utm.analyse(read.links, {});
  assert.equal(result.total, 17);
  assert.equal(result.flagged.length, 12);
  assert.deepEqual(
    result.problems.map((problem) => problem.links),
    [1, 1, 1, 2, 1, 1, 1, 3, 2, 1],
  );
  assert.equal(result.variants.length, 4);
  const made = utm.report("links.csv", read, result, 2);
  const text = made.lines.join("\n");
  assert.match(text, /Links: 17 \(column URL\)/);
  assert.match(text, /Links with a problem: 12 of 17 \(70\.6%\)/);
  assert.match(text, /utm_medium: "paid_social" \(2\), "paid-social" \(1\)\. They differ by separator\./);
  assert.match(text, /Capped: 10 more links with a problem are not shown\.$/);
  assert.equal(made.data.rows.length, 2);
  assert.equal(made.data.rows[0].row, 4);
  assert.equal(made.data.rowsNotShown, 10);
  assert.equal(made.data.withProblems, 12);
});

test("inspect finds each kind of problem in one link", () => {
  assert.deepEqual(keys("https://a.example/page"), ["untagged"]);
  assert.deepEqual(keys("https://a.example/?utm_source=x&utm_medium=email"), ["missing_utm_campaign"]);
  assert.deepEqual(keys("https://a.example/?utm_source=&utm_medium=email&utm_campaign=c"), ["missing_utm_source"]);
  assert.deepEqual(keys("https://a.example/?utm_source=x&utm_source=y&utm_medium=email&utm_campaign=c"), ["duplicate"]);
  assert.deepEqual(keys("https://a.example/?UTM_Source=x&utm_medium=email&utm_campaign=c"), ["tagCase"]);
  assert.deepEqual(keys("https://a.example/?utm_source=x&utm_medium=email&utm_campaign=spring%20sale"), ["unsafe"]);
  assert.deepEqual(keys("https://a.example/?utm_source=x&utm_medium=email&utm_campaign=c#utm_term=ignored"), []);
  assert.equal(utm.inspect("ftp://a.example/x").ok, false);
  assert.equal(utm.inspect("javascript:alert(1)").ok, false);
  assert.equal(utm.inspect("not a link").ok, false);
  assert.equal(utm.inspect("https://a.example/?" + "x".repeat(5000)).ok, false);
  assert.equal(utm.inspect("https://a.example/?utm_source=%E0%A4%A&utm_medium=email&utm_campaign=c").ok, true);
});

test("a value written two ways is flagged on the links that use the less common spelling", () => {
  const read = readLines([
    "https://a.example/?utm_source=news&utm_medium=email&utm_campaign=c",
    "https://a.example/?utm_source=news&utm_medium=email&utm_campaign=c",
    "https://a.example/?utm_source=News&utm_medium=e-mail&utm_campaign=c",
  ]);
  assert.equal(read.rowWord, "line");
  const result = utm.analyse(read.links, { mediums: ["email", "e-mail"] });
  assert.equal(countOf(result, "inconsistent"), 1);
  assert.deepEqual(result.flagged[0].problems.map((problem) => problem.text), ['utm_source "News" is written "news" on other links', 'utm_medium "e-mail" is written "email" on other links']);
  assert.deepEqual(result.variants.map((variant) => variant.differBy), ["letter case", "separator"]);
  assert.equal(utm.wordKey("Paid-Social"), utm.wordKey("paid_social"));
});

test("the allowed mediums can be replaced, and an empty list is refused", () => {
  const read = readLines(["https://a.example/?utm_source=x&utm_medium=podcast&utm_campaign=c"]);
  assert.equal(countOf(utm.analyse(read.links, {}), "medium"), 1);
  assert.equal(countOf(utm.analyse(read.links, { mediums: [" Podcast "] }), "medium"), 0);
  assert.throws(() => utm.analyse(read.links, { mediums: [" "] }), (error) => error instanceof UsageError && /mediums needs at least one value/.test(error.message));
});

test("a .txt file is read one link per line, with line numbers that count blank lines", () => {
  const read = utm.readLinks("list.txt", "\r\nhttps://a.example/\r\n\r\nnot a link\r\n", undefined, parseTable, 500000);
  assert.deepEqual(read.links, [{ row: 2, link: "https://a.example/" }, { row: 4, link: "not a link" }]);
  const result = utm.analyse(read.links, {});
  assert.equal(countOf(result, "unreadable"), 1);
  assert.match(utm.report("list.txt", read, result, 5).lines.join("\n"), /Lines with problems\n {2}line 2 /);
});

test("a table needs a link column, guessed or named", () => {
  const text = "Asset,Target\nHero,https://a.example/?utm_source=x&utm_medium=email&utm_campaign=c\nFooter,\n";
  assert.throws(() => utm.readLinks("links.csv", text, undefined, parseTable, 500000), /Could not tell which column holds the links\. The columns are: Asset, Target\./);
  const read = utm.readLinks("links.csv", text, "Target", parseTable, 500000);
  assert.equal(read.links.length, 1);
  assert.equal(read.empty, 1);
  assert.match(utm.report("links.csv", read, utm.analyse(read.links, {}), 5).lines[1], /1 row has no link and was skipped\./);
  assert.throws(() => utm.readLinks("links.csv", text, "Nope", parseTable, 500000), /column: there is no column called Nope/);
});

test("a list over the row limit is refused, and an empty list too", () => {
  assert.throws(() => utm.readLinks("l.txt", "https://a.example/\nhttps://b.example/\nhttps://c.example/\n", undefined, parseTable, 2), /has more than 2 links/);
  assert.throws(() => utm.readLinks("l.txt", "\n\n", undefined, parseTable, 2), /That file is empty/);
});

test("no code here could open a link", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "..", "server", "lib", "utm.js"), "utf8");
  assert.doesNotMatch(source, /\bfetch\s*\(|\bnew\s+URL\b|\brequire\((?!"\.\/common\.js"\))/);
});
