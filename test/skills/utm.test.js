// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, inspect, wordKey, DEFAULT_MEDIUMS } = require("../../skills/utm-audit/scripts/utm.js");
const csv = require("../../skills/utm-audit/scripts/csv.js");

const folder = path.join(__dirname, "..", "..", "skills", "utm-audit");
const script = path.join(folder, "scripts", "utm.js");
const sample = path.join(folder, "sample", "links.csv");

function utm(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-utm-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fileWith(t, text, name) {
  const file = path.join(tempDir(t), name || "links.txt");
  fs.writeFileSync(file, text);
  return file;
}

const json = (...argv) => JSON.parse(utm(...argv, "--json").out);
const counts = (result) => Object.fromEntries(result.problems.filter((problem) => problem.links > 0).map((problem) => [problem.problem, problem.links]));
const GOOD = "https://shop.example/page?utm_source=newsletter&utm_medium=email&utm_campaign=spring";
const problemsOf = (link) => inspect(link).problems.map((problem) => problem.text);

test("the sample file gives the numbers shown in the README", () => {
  const result = utm(sample);
  assert.equal(result.code, 0);
  assert.match(result.out, /Links: 17 \(column URL\)/);
  assert.match(result.out, /Links with a problem: 12 of 17 \(70\.6%\)/);
  assert.deepEqual(counts(json(sample)), {
    "No UTM tags at all": 1,
    "Missing utm_source": 1,
    "Missing utm_medium": 1,
    "Missing utm_campaign": 2,
    "A tag appears more than once": 1,
    "Tag name not in lower case": 1,
    "Value has a space or an unusual character": 1,
    "Value written differently on other links": 3,
    "utm_medium not on the allowed list": 2,
    "Not a web link": 1,
  });
  assert.match(result.out, /utm_medium: "paid_social" \(2\), "paid-social" \(1\)\. They differ by separator\./);
  assert.match(result.out, /utm_source: "newsletter" \(5\), "Newsletter" \(1\)\. They differ by letter case\./);
  assert.match(result.out, /Links are read as text only\. None was opened\./);
});

test("a well tagged link has no problems", () => {
  const result = inspect(GOOD);
  assert.equal(result.ok, true);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(Array.from(result.tags), [
    ["utm_source", "newsletter"],
    ["utm_medium", "email"],
    ["utm_campaign", "spring"],
  ]);
  assert.deepEqual(problemsOf(GOOD + "&utm_term=a.b-c_d&utm_content=x1&utm_id=7&other=has space&ref=A B"), []);
  assert.deepEqual(problemsOf("HTTP://SHOP.EXAMPLE/?utm_source=a&utm_medium=b&utm_campaign=c#utm_source=ignored one"), []);
});

test("missing and empty tags are reported one by one", () => {
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=a"), ["Missing utm_medium", "Missing utm_campaign"]);
  assert.deepEqual(problemsOf("https://shop.example/?utm_medium=email&utm_campaign=c"), ["Missing utm_source"]);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=&utm_medium=email&utm_campaign=%20"), ["utm_source is empty", "utm_campaign is empty"]);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source&utm_medium=email&utm_campaign=c"), ["utm_source is empty"]);
});

test("a link with no tags at all is its own case", () => {
  assert.deepEqual(problemsOf("https://shop.example/pricing"), ["No UTM tags at all"]);
  assert.deepEqual(problemsOf("https://shop.example/pricing?page=2&ref=home#top"), ["No UTM tags at all"]);
  assert.deepEqual(problemsOf("https://shop.example/pricing?"), ["No UTM tags at all"]);
});

test("duplicate tags, tag names in the wrong case, and unusual characters", () => {
  assert.deepEqual(problemsOf(GOOD + "&utm_campaign=summer&utm_campaign=fall"), ["utm_campaign appears more than once"]);
  assert.deepEqual(problemsOf("https://shop.example/?UTM_Source=a&utm_medium=b&Utm_Campaign=c"), ["Tag name UTM_Source is not lower case", "Tag name Utm_Campaign is not lower case"]);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=a&UTM_SOURCE=b&utm_medium=b&utm_campaign=c"), ["utm_source appears more than once", "Tag name UTM_SOURCE is not lower case"]);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=my list&utm_medium=email&utm_campaign=c"), ['utm_source value "my list" has a space']);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=my%20list&utm_medium=email&utm_campaign=c"), ['utm_source value "my list" has a space']);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=my+list&utm_medium=email&utm_campaign=c"), ['utm_source value "my list" has a space']);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=a&utm_medium=email&utm_campaign={campaign}"), ['utm_campaign value "{campaign}" has a character other than letters, digits, - _ and .']);
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=a%26b&utm_medium=email&utm_campaign=c"), ['utm_source value "a&b" has a character other than letters, digits, - _ and .']);
  // A value that cannot be decoded is checked as written.
  assert.deepEqual(problemsOf("https://shop.example/?utm_source=a%ZZ&utm_medium=email&utm_campaign=c"), ['utm_source value "a%ZZ" has a character other than letters, digits, - _ and .']);
});

test("lines that are not web links are refused, never guessed", () => {
  ["www.shop.example/?utm_source=a", "shop.example", "ftp://shop.example/x", "javascript:alert(1)", "file:///etc/passwd", "mailto:a@b.example", "https://", "https:// shop.example", "not a link", "https://shop.example/?" + "x".repeat(4000)].forEach((line) => {
    assert.equal(inspect(line).ok, false, line);
  });
  assert.equal(inspect("  https://shop.example/x  ").ok, true);
});

test("wordKey drops letter case and separators only", () => {
  assert.equal(wordKey("Paid-Social"), "paidsocial");
  assert.equal(wordKey("paid_social"), "paidsocial");
  assert.equal(wordKey("paid social"), "paidsocial");
  assert.equal(wordKey("paid.social"), "paidsocial");
  assert.notEqual(wordKey("paid_social"), wordKey("paid_socials"));
  assert.notEqual(wordKey("e-mail"), wordKey("mail"));
});

test("the same value written more than one way is found per tag", (t) => {
  const link = (source, medium, campaign) => `https://shop.example/?utm_source=${source}&utm_medium=${medium}&utm_campaign=${campaign}`;
  const file = fileWith(
    t,
    [
      link("newsletter", "email", "spring_sale"),
      link("newsletter", "email", "spring_sale"),
      link("Newsletter", "email", "spring-sale"),
      link("NEWSLETTER", "Email", "springsale"),
      link("partner", "email", "email"), // "email" as a campaign is a different tag, so no clash with the medium
      link("tie_a", "email", "x"),
      link("tie-a", "email", "x"),
    ].join("\n"),
  );
  const result = json(file);
  assert.deepEqual(result.writtenMoreThanOneWay, [
    { tag: "utm_source", mostUsed: "newsletter", differBy: "letter case", spellings: [{ value: "newsletter", links: 2 }, { value: "Newsletter", links: 1 }, { value: "NEWSLETTER", links: 1 }] },
    { tag: "utm_source", mostUsed: "tie_a", differBy: "separator", spellings: [{ value: "tie_a", links: 1 }, { value: "tie-a", links: 1 }] },
    { tag: "utm_medium", mostUsed: "email", differBy: "letter case", spellings: [{ value: "email", links: 6 }, { value: "Email", links: 1 }] },
    { tag: "utm_campaign", mostUsed: "spring_sale", differBy: "separator", spellings: [{ value: "spring_sale", links: 2 }, { value: "spring-sale", links: 1 }, { value: "springsale", links: 1 }] },
  ]);
  assert.deepEqual(result.rows.map((row) => [row.line, row.problems]), [
    [3, ['utm_source "Newsletter" is written "newsletter" on other links', 'utm_campaign "spring-sale" is written "spring_sale" on other links']],
    [4, ['utm_source "NEWSLETTER" is written "newsletter" on other links', 'utm_medium "Email" is written "email" on other links', 'utm_campaign "springsale" is written "spring_sale" on other links']],
    [7, ['utm_source "tie-a" is written "tie_a" on other links']],
  ]);
  assert.equal(counts(result)["Value written differently on other links"], 3);
});

test("the allowed medium list has a default and can be replaced", (t) => {
  const file = fileWith(t, ["email", "EMAIL", "cpc", "banner", "newsletter"].map((medium) => `https://shop.example/?utm_source=a&utm_medium=${medium}&utm_campaign=c`).join("\n"));
  const byDefault = json(file);
  assert.deepEqual(byDefault.allowedMediums, DEFAULT_MEDIUMS);
  assert.equal(counts(byDefault)["utm_medium not on the allowed list"], 2);
  const own = json(file, "--mediums", "Banner, newsletter ,,");
  assert.deepEqual(own.allowedMediums, ["banner", "newsletter"]);
  assert.equal(counts(own)["utm_medium not on the allowed list"], 3);
  assert.match(utm(file, "--mediums", " , ").err, /--mediums needs at least one value/);
  assert.match(utm(file).out, /Allowed utm_medium values \(the default list\. Replace it with --mediums\): email, cpc/);
  assert.match(utm(file, "--mediums", "email").out, /Allowed utm_medium values: email$/m);
  assert.ok(DEFAULT_MEDIUMS.every((medium) => /^[a-z_]+$/.test(medium)));
});

test("a text file is read one link per line, with line numbers and blank lines skipped", (t) => {
  const file = fileWith(t, `\n${GOOD}\r\n\r\nnot a link\n  https://shop.example/x  \n`);
  const result = json(file);
  assert.equal(result.source, "one link per line");
  assert.equal(result.links, 3);
  assert.deepEqual(result.rows, [
    { line: 4, link: "not a link", problems: ["Not a web link that starts with http:// or https://"] },
    { line: 5, link: "https://shop.example/x", problems: ["No UTM tags at all"] },
  ]);
  assert.match(utm(file).out, /Lines with problems\n {2}line 4 /);
  assert.match(utm(fileWith(t, "\n \n")).err, /That file is empty/);
});

test("a CSV is read by its link column, guessed from a whole header name or named", (t) => {
  const rows = `Asset,Landing Page URL,URL Notes\nHero,${GOOD},x\nFooter,,y\nSide,https://shop.example/,z\n`;
  const file = fileWith(t, rows, "links.csv");
  const result = json(file);
  assert.equal(result.source, "column Landing Page URL");
  assert.equal(result.links, 2);
  assert.deepEqual(result.rows, [{ row: 4, link: "https://shop.example/", problems: ["No UTM tags at all"] }]);
  assert.match(utm(file).out, /Links: 2 \(column Landing Page URL\)\. 1 row has no link and was skipped\./);
  const unknown = fileWith(t, `Asset,Target,URL Notes\nHero,${GOOD},x\n`, "links.csv");
  const refused = utm(unknown);
  assert.equal(refused.code, 2);
  assert.match(refused.err, /Could not tell which column holds the links\. The columns are: Asset, Target, URL Notes\. Name it with --column\./);
  assert.equal(json(unknown, "--column", "Target").links, 1);
  assert.equal(json(unknown, "--column", "2").links, 1);
  assert.match(utm(unknown, "--column", "Nope").err, /--column: there is no column called Nope/);
  // A file of bare links is read by line even when it is called .csv.
  const bare = fileWith(t, `${GOOD}\n${GOOD},extra\n`, "links.csv");
  assert.equal(json(bare).source, "one link per line");
  assert.equal(json(bare).links, 2);
  // --column forces CSV reading of a .txt file.
  const forced = fileWith(t, rows, "links.txt");
  assert.equal(json(forced, "--column", "Landing Page URL").links, 2);
});

test("values in use are counted per tag", (t) => {
  const file = fileWith(t, [GOOD, GOOD, "https://shop.example/?utm_source=partner&utm_medium=referral&utm_campaign=spring"].join("\n"));
  const result = json(file);
  assert.deepEqual(result.valuesInUse, [
    { tag: "utm_source", values: [{ value: "newsletter", links: 2 }, { value: "partner", links: 1 }] },
    { tag: "utm_medium", values: [{ value: "email", links: 2 }, { value: "referral", links: 1 }] },
    { tag: "utm_campaign", values: [{ value: "spring", links: 3 }] },
  ]);
  assert.equal(result.withProblems, 0);
  const text = utm(file).out;
  assert.match(text, /Links with a problem: 0 of 3 \(0\.0%\)/);
  assert.doesNotMatch(text, /Values written more than one way|with problems/);
});

test("values named after built-in object properties are counted like any other", (t) => {
  const file = fileWith(t, ["__proto__", "constructor", "toString", "__proto__"].map((value) => `https://shop.example/?utm_source=${value}&utm_medium=${value}&utm_campaign=${value}`).join("\n"));
  const result = json(file);
  assert.deepEqual(result.valuesInUse[0].values, [
    { value: "__proto__", links: 2 },
    { value: "constructor", links: 1 },
    { value: "toString", links: 1 },
  ]);
  assert.equal(counts(result)["utm_medium not on the allowed list"], 4);
});

test("--out saves the flagged links and leaves the input alone", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "links.csv");
  fs.copyFileSync(sample, input);
  const before = fs.readFileSync(input);
  const out = path.join(dir, "problems.csv");
  const result = utm(input, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 12 links to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Row", "Link", "Problems"]);
  assert.equal(saved.rows.length, 12);
  assert.deepEqual(saved.rows[saved.rows.length - 1], ["18", "https://www.copperleaf.example/stories?utm_campaign=customer_stories", "Missing utm_source; Missing utm_medium"]);
  assert.ok(fs.readFileSync(input).equals(before));
  assert.match(utm(input, "--out", out).err, /already exists/);
  assert.match(utm(input, "--out", input, "--force").err, /is a file being read/);
  const lines = fileWith(t, "nope\n");
  const linesOut = path.join(path.dirname(lines), "out.csv");
  utm(lines, "--out", linesOut);
  assert.deepEqual(csv.parse(fs.readFileSync(linesOut, "utf8")).headers, ["Line", "Link", "Problems"]);
});

test("--limit, help and bad options", () => {
  const text = utm(sample, "--limit", "2").out;
  assert.equal((text.match(/^ {2}row /gm) || []).length, 2);
  assert.match(text, /\.\.\.and 10 more\./);
  const help = utm("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /No link is ever opened/);
  assert.equal(utm().code, 2);
  assert.match(utm(sample, "--fetch").err, /Unknown option --fetch/);
  assert.match(utm(sample, "--column", "--json").err, /is an option/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--json"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.equal(JSON.parse(good.stdout).links, 17);
  const bad = spawnSync(process.execPath, [script, path.join(folder, "sample")], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /is not a file/);
});
