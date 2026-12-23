// Ported from the tests of GTM MCP Server 0.2.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const score = require("../../server/lib/score.js");
const { UsageError } = require("../../server/lib/common.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const accounts = csv.parse(fs.readFileSync(path.join(sampleDir, "accounts.csv"), "utf8"));
const rubricText = fs.readFileSync(path.join(sampleDir, "rubric.json"), "utf8");
const rubricOf = (object) => score.parseRubric(JSON.stringify(object));
const TIERS = [{ name: "A", min: 10 }, { name: "B", min: 0 }];
const bad = (object, pattern) => {
  const parsed = typeof object === "string" ? score.parseRubric(object) : rubricOf(object);
  assert.equal(parsed.ok, false);
  assert.match(parsed.message, pattern);
};

test("the sample file and rubric give the numbers shown in the README", () => {
  const parsed = score.parseRubric(rubricText);
  assert.equal(parsed.ok, true);
  const result = score.scoreTable(accounts, parsed.rubric);
  assert.equal(result.accounts.length, 16);
  assert.deepEqual(result.tiers.map((tier) => [tier.name, tier.accounts]), [["A", 5], ["B", 4], ["C", 6], ["No tier", 1]]);
  assert.equal(result.lowest, -10);
  assert.equal(result.median, 57.5);
  assert.equal(result.highest, 100);
  assert.deepEqual(result.rules.map((rule) => rule.matched), [7, 8, 9, 2, 13, 3, 14, 2]);
  const made = score.report("accounts.csv", "rubric.json", accounts, parsed.rubric, result, undefined, 2);
  const text = made.lines.join("\n");
  assert.match(text, /Rubric: rubric\.json \("Example fit score"\), 8 rules, 3 tiers/);
  assert.match(text, /row 8 +100 +A +Embergate Kitchens/);
  assert.match(text, /Could not read Employees as a number in 1 row\./);
  assert.match(text, /Capped: 14 more accounts are not shown\.$/);
  assert.equal(made.data.rows.length, 2);
  assert.equal(made.data.rowsNotShown, 14);
  assert.deepEqual(made.data.rows[0], {
    row: 8,
    name: "Embergate Kitchens",
    score: 100,
    tier: "A",
    reasons: ["Industry we sell to most (+30)", "Has crews on the road (+25)", "50 to 500 employees (+20)", "In a country we serve (+10)", "Notes mention route planning (+10)", "Has a website on file (+5)"],
  });
});

test("every test type scores the way it reads", () => {
  const rule = (extra) => Object.assign({ column: "X", points: 1 }, extra);
  assert.equal(score.meets(rule({ test: "equals", value: "yes" }), " YES "), true);
  assert.equal(score.meets(rule({ test: "equals", value: "yes" }), "yes please"), false);
  assert.equal(score.meets(rule({ test: "one_of", values: ["a", "b"] }), "B"), true);
  assert.equal(score.meets(rule({ test: "contains", value: "route" }), "Asked about Route planning"), true);
  assert.equal(score.meets(rule({ test: "at_least", value: 50 }), "50"), true);
  assert.equal(score.meets(rule({ test: "at_least", value: 50 }), "49.9"), false);
  assert.equal(score.meets(rule({ test: "at_most", value: 19 }), "1,200"), false);
  assert.equal(score.meets(rule({ test: "between", min: 50, max: 500 }), "500"), true);
  assert.equal(score.meets(rule({ test: "between", min: 50, max: 500 }), "about 80"), null);
  assert.equal(score.meets(rule({ test: "between", min: 50, max: 500 }), ""), false);
  assert.equal(score.meets(rule({ test: "is_filled" }), " "), false);
  assert.equal(score.meets(rule({ test: "is_empty" }), " "), true);
});

test("tiers go by cutoff, highest first, and a score under every cutoff has no tier", () => {
  const tiers = [{ name: "A", min: 80 }, { name: "B", min: 50 }];
  assert.equal(score.tierFor(80, tiers), "A");
  assert.equal(score.tierFor(79, tiers), "B");
  assert.equal(score.tierFor(49, tiers), "No tier");
});

test("a rubric is checked strictly", () => {
  bad("{not json", /not valid JSON/);
  bad("[]", /must be an object/);
  bad({ rules: [], tiers: TIERS }, /"rules" must be a list with at least one rule/);
  bad({ rules: [{ column: "X", test: "is_filled", points: 1 }] }, /"tiers" must be a list/);
  bad({ rules: [{ column: "X", test: "matches", points: 1 }], tiers: TIERS }, /needs a "test" that is one of/);
  bad({ rules: [{ column: "X", test: "is_filled", points: "5" }], tiers: TIERS }, /"points" must be a number/);
  bad({ rules: [{ column: "X", test: "is_filled", points: 1.5 }], tiers: TIERS }, /whole number from -1000 to 1000/);
  bad({ rules: [{ column: "X", test: "is_filled", points: 5000 }], tiers: TIERS }, /whole number from -1000 to 1000/);
  bad({ rules: [{ column: "X", test: "between", min: 9, max: 1, points: 1 }], tiers: TIERS }, /"min" is above "max"/);
  bad({ rules: [{ column: "X", test: "equals", points: 1 }], tiers: TIERS }, /needs "value"/);
  bad({ rules: [{ column: "", test: "is_filled", points: 1 }], tiers: TIERS }, /"column" must be text/);
  bad({ rules: [{ column: "X", test: "is_filled", points: 1 }], tiers: [{ name: "A", min: 1 }, { name: "B", min: 1 }] }, /Two tiers start at 1/);
  bad({ rules: [{ column: "X", test: "is_filled", points: 1 }], tiers: [{ name: "A", min: 1 }, { name: "a", min: 0 }] }, /Two tiers are called/);
  bad({ rules: new Array(101).fill({ column: "X", test: "is_filled", points: 1 }), tiers: TIERS }, /at most 100 rules/);
  bad(JSON.stringify({ notes: "x".repeat(70000) }), /too large\. The limit is 64 KB/);
});

test("a rubric cannot carry keys it was not told about, such as a file name or __proto__", () => {
  bad({ rules: [{ column: "X", test: "is_filled", points: 1 }], tiers: TIERS, file: "/etc/passwd" }, /has a key that is not allowed\. Allowed: /);
  bad({ rules: [{ column: "X", test: "is_filled", points: 1, run: "x" }], tiers: TIERS }, /has a key that is not allowed\. Allowed: /);
  bad({ rules: [{ column: "X", test: "is_filled", points: 1 }], tiers: [{ name: "A", min: 0, path: "x" }] }, /has a key that is not allowed\. Allowed: /);
  bad('{"__proto__":{"polluted":true},"rules":[{"column":"X","test":"is_filled","points":1}],"tiers":[{"name":"A","min":0}]}', /has a key that is not allowed\. Allowed: /);
  bad('{"rules":[{"column":"X","test":"constructor","points":1}],"tiers":[{"name":"A","min":0}]}', /needs a "test" that is one of/);
  bad('{"rules":[{"column":"X","test":"is_filled","points":1,"constructor":{"prototype":{"polluted":true}}}],"tiers":[{"name":"A","min":0}]}', /has a key that is not allowed\. Allowed: /);
  assert.equal({}.polluted, undefined);
});

test("a .json file that is not a rubric gives away none of its keys or values", () => {
  const parsed = score.parseRubric(JSON.stringify({ private_key: "s3cret-value", client_email: "robot@service.example" }));
  assert.equal(parsed.ok, false);
  assert.equal(parsed.message, "The rubric has a key that is not allowed. Allowed: name, notes, rules, tiers.");
  ["[1,2,3]", '"s3cret-value"', '{"rules":"s3cret-value","tiers":[]}', '{"rules":[{"test":"s3cret-value"}],"tiers":[]}', '{"rules":[{"test":"equals","column":"s3cret-value","value":"x","points":"s3cret-value"}],"tiers":[]}'].forEach((text) => {
    const refused = score.parseRubric(text);
    assert.equal(refused.ok, false);
    assert.doesNotMatch(refused.message, /s3cret/);
  });
});

test("a rubric that names a column the file lacks is refused with the column list", () => {
  const parsed = rubricOf({ rules: [{ column: "Revenue", test: "is_filled", points: 1 }], tiers: TIERS });
  assert.throws(() => score.scoreTable(accounts, parsed.rubric), (error) => error instanceof UsageError && /no such column\. The columns are: Account ID, Account Name/.test(error.message));
});

test("points may be negative and reasons carry the sign", () => {
  const parsed = rubricOf({ rules: [{ column: "Size", test: "at_most", value: 5, points: -15 }, { column: "Size", test: "is_filled", points: 5 }], tiers: [{ name: "Fit", min: 0 }] });
  const data = csv.parse("Company,Size\nSmall Co,3\nBig Co,900\n");
  const result = score.scoreTable(data, parsed.rubric);
  assert.deepEqual(result.accounts.map((account) => [account.score, account.tier]), [[-10, "No tier"], [5, "Fit"]]);
  assert.deepEqual(result.accounts[0].reasons, ["Size is at most 5 (-15)", "Size is filled in (+5)"]);
  const made = score.report("f.csv", "r.json", data, parsed.rubric, result, "Company", 10);
  assert.equal(made.data.nameColumn, "Company");
  assert.equal(made.data.rows[0].name, "Big Co");
  assert.throws(() => score.report("f.csv", "r.json", data, parsed.rubric, result, "Nope", 10), /name_column: there is no column called Nope/);
});
