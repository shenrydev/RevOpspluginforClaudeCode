// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ.
// The sales-commission script: reading the plan and the deals, the report,
// --json and --out. The math itself is covered in shared-logic.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, MAX_PLAN_BYTES } = require("../../skills/sales-commission/scripts/commission.js");
const csv = require("../../skills/sales-commission/scripts/csv.js");

const script = path.join(__dirname, "..", "..", "skills", "sales-commission", "scripts", "commission.js");
const deals = path.join(__dirname, "..", "..", "skills", "sales-commission", "sample", "deals.csv");
const plan = path.join(__dirname, "..", "..", "skills", "sales-commission", "sample", "plan.json");
const PLAN = JSON.parse(fs.readFileSync(plan, "utf8"));

function commission(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-commission-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function write(dir, name, value) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

test("the sample gives the Sales Commission Calculator's example figures, marginal and retroactive", (t) => {
  const result = commission(deals, "--plan", plan);
  assert.equal(result.code, 0);
  assert.equal(result.err, "");
  const lines = result.out.split("\n");
  assert.equal(lines[0], `File: ${deals}`);
  assert.equal(lines[1], `Plan file: ${plan}`);
  assert.equal(lines[2], "Answer: Total payout $101,930 on $1,427,833.34 of bookings, about 7.14% of bookings. 5 reps, marginal tiers.");
  assert.ok(lines.includes("Deal rows: 14 given, 14 counted, 0 left out, 0 for a rep who is not in the plan"));
  assert.ok(lines.includes("Columns used: rep (rep), amount (amount), split (split), date (date), deal (deal)"));
  const retro = write(tempDir(t), "retro.json", Object.assign({}, PLAN, { tiers_pay: "retroactive" }));
  assert.equal(commission(deals, "--plan", retro).out.split("\n")[2], "Answer: Total payout $111,930 on $1,427,833.34 of bookings, about 7.84% of bookings. 5 reps, retroactive tiers.");
});

test("--json carries the same figures, with the two files named", () => {
  const data = JSON.parse(commission(deals, "--plan", plan, "--json").out);
  assert.equal(data.file, deals);
  assert.equal(data.plan, plan);
  assert.equal(data.saved, null);
  assert.equal(data.team.payout, 101930);
  assert.equal(data.team.bookings, 1427833.34);
  assert.deepEqual(data.reps.map((rep) => rep.payout), [23916.67, 6000, 52000, 12013.33, 8000]);
  assert.deepEqual(data.columns, { rep: "rep", amount: "amount", split: "split", date: "date", deal: "deal" });
});

test("--limit sets how many reps have their tier arithmetic listed", () => {
  const two = commission(deals, "--plan", plan, "--limit", "2").out;
  assert.match(two, /\nCapped: tier arithmetic for 3 more reps is not shown\.\n/);
  assert.doesNotMatch(two, /Chidi Larsen +Tier 1/);
  assert.doesNotMatch(commission(deals, "--plan", plan, "--limit", "0").out, /Commission by tier/);
});

test("--out saves every deal row as given, with its credit and what it was counted as", (t) => {
  const dir = tempDir(t);
  const input = write(dir, "deals.csv", "Owner,Deal Value,Share,Notes\nana okafor,61333.33,50,=keep()\nBen Castillo,-100,,\nNobody,40,,x\nAna Okafor,12.345,,y\n,5,,z\n");
  const out = path.join(dir, "credits.csv");
  const result = commission(input, "--plan", plan, "--out", out);
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /\nSaved 5 deal rows to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.deepEqual(saved.headers, ["Row", "Owner", "Deal Value", "Share", "Notes", "Credit", "Counted as"]);
  assert.deepEqual(saved.rows, [
    ["2", "ana okafor", "61333.33", "50", "'=keep()", "30666.67", "Bookings"],
    ["3", "Ben Castillo", "-100", "", "", "-100", "Clawback"],
    ["4", "Nobody", "40", "", "x", "40", "Not counted: the rep is not in the plan"],
    ["5", "Ana Okafor", "12.345", "", "y", "", "Left out: the amount has more than two decimal places"],
    ["6", "", "5", "", "z", "", "Left out: no rep"],
  ]);
  // The input files are left as they were, and a file that exists is not replaced.
  assert.equal(fs.readFileSync(input, "utf8").split("\n")[1], "ana okafor,61333.33,50,=keep()");
  const again = commission(input, "--plan", plan, "--out", out);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists/);
  assert.equal(commission(input, "--plan", plan, "--out", out, "--force").code, 0);
  assert.equal(commission(input, "--plan", plan, "--out", plan).code, 2);
  assert.equal(commission(input, "--plan", plan, "--out", input, "--force").code, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(plan, "utf8")), PLAN);
});

test("columns are guessed from exact header names, and can be named by header or position", (t) => {
  const dir = tempDir(t);
  const input = write(dir, "deals.csv", "Who,How much,Opportunity Owner,ACV\nAna Okafor,10,Ben Castillo,300000\n");
  const guessed = JSON.parse(commission(input, "--plan", plan, "--json").out);
  assert.deepEqual(guessed.columns, { rep: "Opportunity Owner", amount: "ACV" });
  assert.equal(guessed.reps[1].bookings, 300000);
  const named = JSON.parse(commission(input, "--plan", plan, "--rep", "Who", "--amount", "2", "--json").out);
  assert.deepEqual(named.columns, { rep: "Who", amount: "How much" });
  assert.equal(named.reps[0].bookings, 10);
  const none = commission(write(dir, "none.csv", "a,b\n1,2\n"), "--plan", plan);
  assert.equal(none.code, 2);
  assert.match(none.err, /Could not find the rep column\. Name it with --rep\. The columns are: a, b\./);
  assert.match(commission(input, "--plan", plan, "--amount", "none").err, /Could not find the amount column/);
  assert.match(commission(input, "--plan", plan, "--rep", "nope").err, /--rep: there is no column called nope/);
  assert.match(commission(input, "--plan", plan, "--rep", "1", "--amount", "1").err, /point at the same column/);
});

test("a plan or a deals file that cannot be used is refused with a plain message and exit code 2", (t) => {
  const dir = tempDir(t);
  const refused = (planValue, pattern, name) => {
    const result = commission(deals, "--plan", write(dir, name || "plan.json", planValue));
    assert.equal(result.code, 2, String(pattern));
    assert.equal(result.out, "");
    assert.match(result.err, pattern);
  };
  assert.match(commission(deals).err, /Name the plan file with --plan/);
  assert.equal(commission(deals).code, 2);
  refused("{ not json", /is not valid JSON/);
  refused("[]", /The plan must be an object/);
  refused({ reps: [{ name: "A", quota: 1 }] }, /Rep 1 has no on-target commission/);
  refused(Object.assign({}, PLAN, { tiers_pay: undefined }), /tiers_pay is needed when there is more than one tier/);
  refused(Object.assign({}, PLAN, { base_rate: 5 }), /not both/);
  refused(Object.assign({}, PLAN, { out: "x.csv" }), /The plan has a key that is not allowed: "out"/);
  refused('{"__proto__": {"polluted": 1}, "base_rate": 5, "reps": [{"name": "A", "quota": 1}]}', /key that is not allowed: "__proto__"/);
  refused(Object.assign({}, PLAN, { name: "x".repeat(MAX_PLAN_BYTES) }), /is over 64 KB/);
  assert.equal({}.polluted, undefined);
  assert.equal(MAX_PLAN_BYTES, 64 * 1024);
  const missing = commission(deals, "--plan", path.join(dir, "missing.json"));
  assert.equal(missing.code, 2);
  assert.match(missing.err, /missing\.json/);
  assert.equal(commission(path.join(dir, "missing.csv"), "--plan", plan).code, 2);
  assert.equal(commission(deals, "--plan", plan, "--limit", "x").code, 2);
  assert.equal(commission(deals, "--plan", plan, "--payout", "x").code, 2);
});

test("the script works from the command line and reads no clock", () => {
  const result = spawnSync(process.execPath, [script, deals, "--plan", plan], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^File: .*\nPlan file: .*\nAnswer: Total payout \$101,930 on \$1,427,833\.34 of bookings/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout + help.stderr, /commission\.js: what each rep is paid/);
  const bad = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  const code = fs.readFileSync(script, "utf8");
  assert.doesNotMatch(code, /\bDate\b|localToday|--today/);
});

test("a rep below the threshold with bookings below zero does not lower the team's amount not paid, in the report and in --json", (t) => {
  const dir = tempDir(t);
  const planFile = write(dir, "plan.json", { on_target_commission: 10000, threshold: 90, reps: [{ name: "Ana", quota: 100000 }, { name: "Ben", quota: 100000 }] });
  const dealsFile = write(dir, "deals.csv", "rep,amount\nAna,80000\nBen,-200\n");
  const result = commission(dealsFile, "--plan", planFile);
  assert.equal(result.code, 0, result.err);
  const team = result.out.split("\n").find((line) => line.startsWith("Team, 2 reps"));
  assert.match(team, / {2}\$8,000 not paid\. -\$20 below the threshold not charged {2}/);
  assert.doesNotMatch(result.out, /\$7,980 not paid/);
  const data = JSON.parse(commission(dealsFile, "--plan", planFile, "--json").out);
  assert.equal(data.team.notPaid, 8000);
  assert.equal(data.team.notCharged, 20);
  assert.equal(data.team.commissionFromTheTiers, 7980);
  // The sample has no such rep: the key is there and holds 0.
  const sample = JSON.parse(commission(deals, "--plan", plan, "--json").out);
  assert.deepEqual([sample.team.notPaid, sample.team.notCharged], [26700, 0]);
});
