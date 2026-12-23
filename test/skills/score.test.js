// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, parseRubric, meets, tierFor, TESTS, TOP_KEYS, TIER_KEYS } = require("../../skills/icp-scoring/scripts/score.js");
const csv = require("../../skills/icp-scoring/scripts/csv.js");

const folder = path.join(__dirname, "..", "..", "skills", "icp-scoring");
const script = path.join(folder, "scripts", "score.js");
const sample = path.join(folder, "sample", "accounts.csv");
const sampleRubric = path.join(folder, "sample", "rubric.json");

function score(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-score-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function files(t, accounts, rubric) {
  const dir = tempDir(t);
  const data = path.join(dir, "accounts.csv");
  const rules = path.join(dir, "rubric.json");
  fs.writeFileSync(data, accounts);
  fs.writeFileSync(rules, typeof rubric === "string" ? rubric : JSON.stringify(rubric));
  return { dir, data, rules };
}

const TIERS = [
  { name: "A", min: 50 },
  { name: "B", min: 20 },
  { name: "C", min: 0 },
];
const rubricWith = (rules, tiers) => JSON.stringify({ rules, tiers: tiers || TIERS });
const rule = (extra) => Object.assign({ column: "Industry", test: "is_filled", points: 1 }, extra);

test("the sample file and rubric give the numbers shown in the README", () => {
  const result = score(sample, "--rubric", sampleRubric, "--limit", "3");
  assert.equal(result.code, 0);
  assert.match(result.out, /Accounts: 16/);
  assert.match(result.out, /"Example fit score"\), 8 rules, 3 tiers/);
  assert.match(result.out, /A +80 or more +5 +31\.3%/);
  assert.match(result.out, /B +50 to under 80 +4 +25\.0%/);
  assert.match(result.out, /C +0 to under 50 +6 +37\.5%/);
  assert.match(result.out, /No tier +under 0 +1 +6\.3%/);
  assert.match(result.out, /Scores: lowest -10, median 57\.5, highest 100/);
  assert.match(result.out, /Fewer than 20 employees +-15 +2 \(12\.5%\)/);
  assert.match(result.out, /Could not read Employees as a number in 1 row\./);
  assert.equal((result.out.match(/Could not read/g) || []).length, 1);
  assert.match(result.out, /row 8 +100 +A +Embergate Kitchens/);
  assert.match(result.out, /\.\.\.and 13 more accounts\./);
  assert.match(result.out, /not a prediction/);
});

test("every test type meets or misses as described", () => {
  const on = (extra, cell) => meets(Object.assign({ column: "X" }, extra), cell);
  assert.equal(on({ test: "equals", value: "Yes" }, " yes "), true);
  assert.equal(on({ test: "equals", value: "Yes" }, "yes please"), false);
  assert.equal(on({ test: "one_of", values: ["Retail", "Logistics"] }, "LOGISTICS"), true);
  assert.equal(on({ test: "one_of", values: ["Retail", "Logistics"] }, "Logistic"), false);
  assert.equal(on({ test: "contains", value: "route" }, "Asked about Route planning"), true);
  assert.equal(on({ test: "contains", value: "route" }, ""), false);
  assert.equal(on({ test: "at_least", value: 50 }, "50"), true);
  assert.equal(on({ test: "at_least", value: 50 }, "49.9"), false);
  assert.equal(on({ test: "at_most", value: 19 }, "19"), true);
  assert.equal(on({ test: "at_most", value: 19 }, "1,200"), false);
  assert.equal(on({ test: "between", min: 50, max: 500 }, "50"), true);
  assert.equal(on({ test: "between", min: 50, max: 500 }, "500"), true);
  assert.equal(on({ test: "between", min: 50, max: 500 }, "501"), false);
  assert.equal(on({ test: "between", min: 50, max: 500 }, "$250"), true);
  assert.equal(on({ test: "is_filled" }, " x "), true);
  assert.equal(on({ test: "is_filled" }, "   "), false);
  assert.equal(on({ test: "is_empty" }, ""), true);
  assert.equal(on({ test: "is_empty" }, "0"), false);
  // An empty cell misses a number test. Text that is not a number is reported, not guessed.
  assert.equal(on({ test: "at_least", value: 0 }, ""), false);
  assert.equal(on({ test: "at_most", value: 100 }, ""), false);
  assert.equal(on({ test: "at_least", value: 1 }, "about 40"), null);
  assert.equal(on({ test: "between", min: 1, max: 9 }, "five"), null);
});

test("tiers are picked from the highest cutoff down", () => {
  const tiers = [
    { name: "A", min: 50 },
    { name: "B", min: 20 },
  ];
  assert.equal(tierFor(50, tiers), "A");
  assert.equal(tierFor(49, tiers), "B");
  assert.equal(tierFor(20, tiers), "B");
  assert.equal(tierFor(19, tiers), "No tier");
  assert.equal(tierFor(-5, tiers), "No tier");
});

test("scores add up, reasons are listed in rubric order, and ties keep file order", (t) => {
  const { data, rules } = files(
    t,
    "Company,Industry,Employees,Site\nNorth,Retail,100,n.example\nSouth,retail,10,\nEast,Mining,100,e.example\nWest,,,\n",
    {
      name: "Test rubric",
      rules: [
        { column: "Industry", test: "equals", value: "Retail", points: 30 },
        { column: "employees", test: "between", min: 50, max: 500, points: 20 },
        { label: "Tiny", column: "Employees", test: "at_most", value: 19, points: -15 },
        { column: "Site", test: "is_empty", points: -5 },
      ],
      tiers: [
        { name: "Low", min: 0 },
        { name: "High", min: 50 },
      ],
    },
  );
  const result = JSON.parse(score(data, "--rubric", rules, "--json").out);
  assert.deepEqual(result.rows, [
    { row: 2, name: "North", score: 50, tier: "High", reasons: ["Industry is Retail (+30)", "employees is between 50 and 500 (+20)"] },
    { row: 4, name: "East", score: 20, tier: "Low", reasons: ["employees is between 50 and 500 (+20)"] },
    { row: 3, name: "South", score: 10, tier: "Low", reasons: ["Industry is Retail (+30)", "Tiny (-15)", "Site is empty (-5)"] },
    { row: 5, name: "West", score: -5, tier: "No tier", reasons: ["Site is empty (-5)"] },
  ]);
  assert.deepEqual(result.tiers, [
    { name: "High", cutoff: "50 or more", accounts: 1 },
    { name: "Low", cutoff: "0 to under 50", accounts: 2 },
    { name: "No tier", cutoff: "under 0", accounts: 1 },
  ]);
  assert.deepEqual(result.scores, { lowest: -5, median: 15, highest: 50 });
  assert.deepEqual(result.rules.map((entry) => entry.matched), [2, 2, 1, 2]);
  assert.equal(result.rubric.name, "Test rubric");
});

test("an account that meets no rule scores zero and says so", (t) => {
  const { data, rules } = files(t, "Company,Industry\nNorth,Mining\n", rubricWith([rule({ test: "equals", value: "Retail", points: 10 })]));
  const result = score(data, "--rubric", rules);
  assert.match(result.out, /row 2 +0 +C +North\n +No rule matched\./);
  assert.doesNotMatch(result.out, /No tier/);
});

test("the default labels describe each rule in plain words", () => {
  const parsed = parseRubric(
    rubricWith([
      rule({ test: "one_of", values: ["a", "b"] }),
      rule({ test: "contains", value: "x" }),
      rule({ test: "at_least", value: 1000 }),
      rule({ test: "at_most", value: 5 }),
      rule({ test: "is_filled" }),
      rule({ test: "equals", value: 7 }),
    ]),
  );
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rubric.rules.map((entry) => entry.label), ["Industry is one of a, b", "Industry contains x", "Industry is at least 1,000", "Industry is at most 5", "Industry is filled in", "Industry is 7"]);
});

test("the sample rubric parses and tiers are sorted from the top", () => {
  const parsed = parseRubric(fs.readFileSync(sampleRubric, "utf8"));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rubric.rules.length, 8);
  const sorted = parseRubric(rubricWith([rule()], [{ name: "C", min: 0 }, { name: "A", min: 9 }, { name: "B", min: 5 }]));
  assert.deepEqual(sorted.rubric.tiers.map((tier) => tier.name), ["A", "B", "C"]);
});

test("a rubric that is not exactly the expected shape is refused", () => {
  const bad = (text, pattern) => {
    const parsed = parseRubric(typeof text === "string" ? text : JSON.stringify(text));
    assert.equal(parsed.ok, false, JSON.stringify(text));
    assert.match(parsed.message, pattern);
  };
  bad("{not json", /not valid JSON/);
  bad("[]", /must be an object/);
  bad("null", /must be an object/);
  bad('"text"', /must be an object/);
  bad({ tiers: TIERS }, /"rules" must be a list/);
  bad({ rules: [], tiers: TIERS }, /at least one rule/);
  bad({ rules: [rule()] }, /"tiers" must be a list/);
  bad({ rules: [rule()], tiers: [] }, /at least one tier/);
  bad({ rules: [rule()], tiers: TIERS, extra: 1 }, /key that is not allowed: "extra"/);
  bad({ rules: ["x"], tiers: TIERS }, /Rule 1 must be an object/);
  bad({ rules: [rule({ test: "regex" })], tiers: TIERS }, /Rule 1 needs a "test" that is one of/);
  bad({ rules: [rule({ test: "toString" })], tiers: TIERS }, /needs a "test"/);
  bad({ rules: [rule({ test: "constructor" })], tiers: TIERS }, /needs a "test"/);
  bad({ rules: [rule({ test: undefined })], tiers: TIERS }, /needs a "test"/);
  bad({ rules: [rule({ test: "equals" })], tiers: TIERS }, /Rule 1 \(equals\) needs "value"/);
  bad({ rules: [rule({ test: "equals", value: "x", values: ["x"] })], tiers: TIERS }, /key that is not allowed: "values"/);
  bad({ rules: [rule({ test: "is_filled", value: "x" })], tiers: TIERS }, /key that is not allowed: "value"/);
  bad({ rules: [rule({ test: "between", min: 5 })], tiers: TIERS }, /needs "max"/);
  bad({ rules: [rule({ test: "between", min: 9, max: 5 })], tiers: TIERS }, /"min" is above "max"/);
  bad({ rules: [rule({ test: "at_least", value: "50" })], tiers: TIERS }, /must be a number, written without quotes/);
  bad({ rules: [rule({ test: "one_of", values: [] })], tiers: TIERS }, /at least one value/);
  bad({ rules: [rule({ test: "one_of", values: "Retail" })], tiers: TIERS }, /must be a list/);
  bad({ rules: [rule({ test: "one_of", values: [{}] })], tiers: TIERS }, /must be text/);
  bad({ rules: [rule({ test: "one_of", values: Array.from({ length: 201 }, (_, index) => "v" + index) })], tiers: TIERS }, /at most 200 values/);
  bad({ rules: [rule({ column: "" })], tiers: TIERS }, /"column" must be text/);
  bad({ rules: [rule({ column: 3 })], tiers: TIERS }, /"column" must be text/);
  bad({ rules: [rule({ column: "x".repeat(201) })], tiers: TIERS }, /too long/);
  bad({ rules: [rule({ points: "10" })], tiers: TIERS }, /"points" must be a number/);
  bad({ rules: [rule({ points: 1.5 })], tiers: TIERS }, /whole number from -1000 to 1000/);
  bad({ rules: [rule({ points: 1001 })], tiers: TIERS }, /whole number from -1000 to 1000/);
  bad({ rules: [rule({ label: "" })], tiers: TIERS }, /"label" must be text/);
  bad({ rules: Array.from({ length: 101 }, () => rule()), tiers: TIERS }, /at most 100 rules/);
  bad({ rules: [rule()], tiers: Array.from({ length: 21 }, (_, index) => ({ name: "T" + index, min: index })) }, /at most 20 tiers/);
  bad({ rules: [rule()], tiers: [{ name: "A", min: 1 }, { name: "B", min: 1 }] }, /Two tiers start at 1/);
  bad({ rules: [rule()], tiers: [{ name: "A", min: 1 }, { name: "a", min: 2 }] }, /Two tiers are called/);
  bad({ rules: [rule()], tiers: [{ name: "A", min: "1" }] }, /"min" must be a number/);
  bad({ rules: [rule()], tiers: [{ name: "A", min: 1, max: 5 }] }, /key that is not allowed: "max"/);
  bad({ rules: [rule()], tiers: ["A"] }, /Tier 1 must be an object/);
  bad({ name: 5, rules: [rule()], tiers: TIERS }, /"name" must be text/);
  bad({ notes: "x".repeat(2001), rules: [rule()], tiers: TIERS }, /too long/);
  bad('{"rules": [{"column":"a","test":"is_filled","points":1e999}], "tiers": [{"name":"A","min":0}]}', /"points" must be a number/);
  bad(" ".repeat(64 * 1024 + 1), /too large/);
});

test("a rubric cannot carry prototype keys or name a file", () => {
  const withProto = '{"__proto__": {"rules": []}, "rules": [{"column":"a","test":"is_filled","points":1}], "tiers": [{"name":"A","min":0}]}';
  assert.match(parseRubric(withProto).message, /key that is not allowed: "__proto__"/);
  const ruleProto = '{"rules": [{"__proto__": {"points": 999}, "column":"a","test":"is_filled","points":1}], "tiers": [{"name":"A","min":0}]}';
  assert.match(parseRubric(ruleProto).message, /key that is not allowed: "__proto__"/);
  const tierProto = '{"rules": [{"column":"a","test":"is_filled","points":1}], "tiers": [{"name":"A","min":0,"constructor":1}]}';
  assert.match(parseRubric(tierProto).message, /key that is not allowed: "constructor"/);
  ["out", "file", "path", "output", "rubric", "force", "include", "extends"].forEach((key) => {
    assert.equal(parseRubric(JSON.stringify({ rules: [rule()], tiers: TIERS, [key]: "/tmp/x.csv" })).ok, false, key);
    assert.equal(parseRubric(JSON.stringify({ rules: [rule({ [key]: "/tmp/x.csv" })], tiers: TIERS })).ok, false, key);
  });
  const allowed = TOP_KEYS.concat(TIER_KEYS, ["label", "column", "test", "points"], ...Object.values(TESTS));
  allowed.forEach((key) => assert.doesNotMatch(key, /out|file|path|force|dir|save|write|include|import|require/i, key));
  assert.equal({}.polluted, undefined);
});

test("a rubric column that is not in the file is refused, and never read as a path", (t) => {
  const { dir, data, rules } = files(t, "Company,Industry\nNorth,Retail\n", rubricWith([rule({ column: "../../etc/passwd" })]));
  const result = score(data, "--rubric", rules);
  assert.equal(result.code, 2);
  assert.match(result.err, /The rubric names a column called \.\.\/\.\.\/etc\/passwd, and the file has no such column\. The columns are: Company, Industry\./);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["accounts.csv", "rubric.json"]);
});

test("--rubric is required, must exist, must be small and must be valid", (t) => {
  const { dir, data, rules } = files(t, "Company,Industry\nNorth,Retail\n", "{oops");
  assert.match(score(data).err, /Name the rubric file with --rubric/);
  assert.match(score(data, "--rubric", path.join(dir, "nope.json")).err, /Cannot find/);
  assert.match(score(data, "--rubric", rules).err, /rubric\.json: The rubric is not valid JSON/);
  fs.writeFileSync(rules, " ".repeat(64 * 1024 + 1));
  assert.match(score(data, "--rubric", rules).err, /is too large for a rubric\. The limit is 64 KB\./);
  assert.match(score(data, "--rubric", dir).err, /is not a file/);
});

test("--name picks the label column, and a missing one is said plainly", (t) => {
  const { data, rules } = files(t, "Ref,Trading As,Industry\nR1,North,Retail\n", rubricWith([rule()]));
  assert.match(score(data, "--rubric", rules).out, /Name column: none found\. Name one with --name\./);
  const named = score(data, "--rubric", rules, "--name", "Trading As");
  assert.match(named.out, /Name column: Trading As/);
  assert.match(named.out, /row 2 +1 +C +North/);
  assert.match(score(data, "--rubric", rules, "--name", "Nope").err, /--name: there is no column called Nope/);
});

test("--out saves every account with Score, Tier and Reasons, and protects both inputs", (t) => {
  const dir = tempDir(t);
  const data = path.join(dir, "accounts.csv");
  const rules = path.join(dir, "rubric.json");
  fs.copyFileSync(sample, data);
  fs.copyFileSync(sampleRubric, rules);
  const before = [fs.readFileSync(data), fs.readFileSync(rules)];
  const out = path.join(dir, "scored.csv");
  const result = score(data, "--rubric", rules, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 16 accounts to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers.slice(-3), ["Score", "Tier", "Reasons"]);
  assert.equal(saved.rows.length, 16);
  const row = (id) => saved.rows.find((cells) => cells[1] === id).slice(-3);
  assert.deepEqual(row("A-7007"), ["100", "A", "Industry we sell to most (+30); Has crews on the road (+25); 50 to 500 employees (+20); In a country we serve (+10); Notes mention route planning (+10); Has a website on file (+5)"]);
  // A negative score is a plain number, so it is saved as typed.
  assert.deepEqual(row("A-7008"), ["-10", "No tier", "Has a website on file (+5); Fewer than 20 employees (-15)"]);
  assert.match(score(data, "--rubric", rules, "--out", data, "--force").err, /is a file being read/);
  assert.match(score(data, "--rubric", rules, "--out", rules, "--force").err, /is a file being read/);
  assert.match(score(data, "--rubric", rules, "--out", out).err, /already exists/);
  assert.ok(fs.readFileSync(data).equals(before[0]));
  assert.ok(fs.readFileSync(rules).equals(before[1]));
});

test("help and bad options", () => {
  const help = score("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /Tests: equals, one_of, contains, at_least, at_most, between, is_filled, is_empty\./);
  assert.match(help.out, /This is not a model and it predicts nothing\./);
  assert.equal(score().code, 2);
  assert.match(score(sample, "--rubric", "--json").err, /--rubric needs a value, but --json is an option/);
  assert.match(score(sample, "--rubric", sampleRubric, "--limit", "x").err, /--limit must be a whole number/);
  assert.doesNotMatch(score(sample, "--rubric", sampleRubric, "--limit", "0").out, /Top accounts/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--rubric", sampleRubric, "--json"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.equal(JSON.parse(good.stdout).accounts, 16);
  const bad = spawnSync(process.execPath, [script, sample], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--rubric/);
});
