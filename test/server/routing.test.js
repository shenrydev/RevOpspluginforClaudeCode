// Ported from the tests of GTM MCP Server 0.2.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const routing = require("../../server/lib/routing.js");
const tools = require("../../server/lib/tools.js");
const { openRoot } = require("../../server/lib/files.js");
const { UsageError } = require("../../server/lib/common.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const sampleRoot = openRoot(sampleDir);
const leads = csv.parse(fs.readFileSync(path.join(sampleDir, "routed-leads.csv"), "utf8"));
const rulesText = fs.readFileSync(path.join(sampleDir, "routing-rules.json"), "utf8");
const ESC = "\u001b";

const rulesOf = (object) => routing.parseRules(JSON.stringify(object));
const OWNERS = [
  { owner: "Ann", territories: ["West"] },
  { owner: "Bo", territories: ["East", "North"] },
];
const RULES = rulesOf({ owners: OWNERS }).rules;
const table = (text) => csv.parse("Company,Territory,Owner\n" + text);
const run = (text, options) => routing.analyse(table(text), RULES, options || {});
const bad = (object, pattern) => {
  const parsed = typeof object === "string" ? routing.parseRules(object) : rulesOf(object);
  assert.equal(parsed.ok, false);
  assert.match(parsed.message, pattern);
};

function call(name, args, root) {
  const logged = [];
  const outcome = tools.call(tools.find(name), root || sampleRoot, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}
function fails(args, pattern, root) {
  const outcome = call("audit_lead_routing", args, root);
  assert.equal(outcome.isError, true, outcome.text);
  assert.match(outcome.text, pattern);
  assert.equal(outcome.data, null);
  assert.deepEqual(outcome.logged, []);
}
function tempRoot(t, written) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-routing-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}

test("the sample leads and rules give the numbers shown in the README", () => {
  const parsed = routing.parseRules(rulesText);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rules.owners.size, 4);
  assert.equal(parsed.rules.territories, 4);
  const result = routing.analyse(leads, parsed.rules, { unassigned: ["Lead Queue"] });
  assert.equal(result.leads, 30);
  assert.equal(result.matched, 18);
  assert.equal(result.flagged.length, 12);
  assert.deepEqual(result.totals, { wrongOwner: 6, unassigned: 4, noRule: 3 });
  assert.deepEqual(result.byOwner.map((entry) => [entry.owner, entry.leads, entry.matched, entry.wrongOwner, entry.noRule]), [
    ["Juniper Vale", 7, 5, 2, 0],
    ["Otto Fenwick", 7, 5, 2, 0],
    ["Marisol Quince", 6, 3, 1, 2],
    ["Pia Hollis", 1, 0, 1, 0],
    ["Bram Thistle", 5, 5, 0, 0],
  ]);
  assert.deepEqual(result.uncovered, [{ territory: "Overseas", leads: 2 }, { territory: "(empty)", leads: 1 }]);
  assert.equal(result.flagged[0].row, 23);
  assert.deepEqual(result.flagged[0].problems, ["No owner", "No rule covers the territory Overseas"]);
});

test("without the unassigned list a queue name is an owner the rules do not name", () => {
  const parsed = routing.parseRules(rulesText);
  const result = routing.analyse(leads, parsed.rules, {});
  assert.deepEqual(result.totals, { wrongOwner: 7, unassigned: 3, noRule: 3 });
  const queue = result.flagged.find((lead) => lead.row === 15);
  assert.deepEqual(queue.problems, ["The rules give East to Marisol Quince, Bram Thistle, not to Lead Queue, who is not in the rules"]);
});

test("each lead lands in the right group", () => {
  const result = run("A,West,Ann\nB,west,ANN\nC,East,Ann\nD,East,\nE,South,Bo\nF,,Bo\nG,,\nH,North,Cy\n");
  assert.equal(result.matched, 2);
  assert.deepEqual(result.totals, { wrongOwner: 2, unassigned: 2, noRule: 3 });
  const problems = new Map(result.flagged.map((lead) => [lead.name, lead.problems]));
  assert.deepEqual(problems.get("C"), ["The rules give East to Bo, not to Ann"]);
  assert.deepEqual(problems.get("D"), ["No owner. The rules give East to Bo"]);
  assert.deepEqual(problems.get("E"), ["No rule covers the territory South"]);
  assert.deepEqual(problems.get("F"), ["No territory, so no rule applies"]);
  assert.deepEqual(problems.get("G"), ["No owner", "No territory, so no rule applies"]);
  assert.deepEqual(problems.get("H"), ["The rules give North to Bo, not to Cy, who is not in the rules"]);
  // Two problems first, then file order.
  assert.deepEqual(result.flagged.map((lead) => lead.name), ["G", "C", "D", "E", "F", "H"]);
  // Two spellings of one owner are one line.
  assert.equal(result.byOwner.find((entry) => entry.owner === "Ann").leads, 3);
});

test("the owner and territory columns are needed, and can be named", () => {
  const data = csv.parse("Who,Where\nAnn,West\nBo,West\n");
  assert.throws(() => routing.analyse(data, RULES, {}), (error) => error instanceof UsageError && /Could not tell which column holds the owner\. The columns are: Who, Where\./.test(error.message));
  assert.throws(() => routing.analyse(data, RULES, { columns: { owner: "Who" } }), /Could not tell which column holds the territory/);
  const result = routing.analyse(data, RULES, { columns: { owner: "1", territory: "Where" } });
  assert.equal(result.matched, 1);
  assert.equal(result.totals.wrongOwner, 1);
  assert.throws(() => routing.analyse(data, RULES, { columns: { owner: "Rep", territory: "Where" } }), /owner_column: there is no column called Rep/);
  assert.throws(() => routing.analyse(data, RULES, { columns: { owner: "Who", territory: "Where" }, unassigned: ["  "] }), /unassigned needs at least one value/);
});

test("rules are checked strictly", () => {
  bad("{", /not valid JSON/);
  bad("[]", /must be an object with "owners"/);
  bad("null", /must be an object with "owners"/);
  bad({}, /"owners" must be a list with at least one owner/);
  bad({ owners: [] }, /"owners" must be a list with at least one owner/);
  bad({ owners: "Ann" }, /"owners" must be a list/);
  bad({ owners: ["Ann"] }, /Owner 1 must be an object/);
  bad({ owners: [{ owner: "", territories: ["West"] }] }, /Owner 1 "owner" must be text/);
  bad({ owners: [{ owner: 7, territories: ["West"] }] }, /Owner 1 "owner" must be text/);
  bad({ owners: [{ owner: "Ann" }] }, /Owner 1 "territories" must be a list with at least one territory/);
  bad({ owners: [{ owner: "Ann", territories: [] }] }, /at least one territory/);
  bad({ owners: [{ owner: "Ann", territories: [null] }] }, /Owner 1 "territories" must be text/);
  bad({ owners: [{ owner: "Ann", territories: [["West"]] }] }, /Owner 1 "territories" must be text/);
  bad({ owners: [{ owner: "Ann", territories: ["West"] }, { owner: "ANN", territories: ["East"] }] }, /Owner 2 repeats an owner/);
  bad({ owners: [{ owner: "x".repeat(201), territories: ["West"] }] }, /too long\. The limit is 200 characters/);
  bad({ owners: [{ owner: "Ann", territories: Array.from({ length: 501 }, (_, index) => "T" + index) }] }, /at most 500 territories/);
  bad({ owners: Array.from({ length: 2001 }, (_, index) => ({ owner: "O" + index, territories: ["T"] })) }, /at most 2,000 owners|too large/);
  bad(" ".repeat(64 * 1024 + 1), /too large\. The limit is 64 KB/);
  bad({ name: 5, owners: OWNERS }, /"name" must be text/);
  bad({ notes: "x".repeat(2001), owners: OWNERS }, /"notes" is too long/);
});

test("rules refuse unknown keys and prototype keys, and do not name the key", () => {
  bad({ owners: OWNERS, path: "/etc/passwd" }, /^The rules file has a key that is not allowed\. Allowed: name, notes, owners\.$/);
  bad({ owners: [{ owner: "Ann", territories: ["West"], file: "x" }] }, /^Owner 1 has a key that is not allowed\. Allowed: owner, territories\.$/);
  bad('{"__proto__":{"owners":[]},"owners":[{"owner":"Ann","territories":["West"]}]}', /^The rules file has a key that is not allowed\./);
  bad('{"owners":[{"owner":"Ann","territories":["West"],"__proto__":{"polluted":true}}]}', /^Owner 1 has a key that is not allowed\./);
  bad('{"constructor":{"prototype":{"polluted":true}},"owners":[{"owner":"Ann","territories":["West"]}]}', /key that is not allowed/);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.owners, undefined);
});

test("owners and territories named after object internals are plain data", () => {
  const parsed = rulesOf({ owners: [{ owner: "__proto__", territories: ["constructor", "toString"] }, { owner: "hasOwnProperty", territories: ["__proto__"] }] });
  assert.equal(parsed.ok, true);
  const data = csv.parse("Company,Territory,Owner\nA,constructor,__proto__\nB,__proto__,__proto__\nC,valueOf,hasOwnProperty\nD,toString,constructor\n");
  const result = routing.analyse(data, parsed.rules, {});
  assert.equal(result.matched, 1);
  assert.deepEqual(result.totals, { wrongOwner: 2, unassigned: 0, noRule: 1 });
  assert.equal({}.leads, undefined);
});

test("a number is allowed as a territory, and a repeated territory counts once", () => {
  const parsed = rulesOf({ owners: [{ owner: "Ann", territories: [1, "1", "one", "ONE"] }] });
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rules.owners.get("ann").territories, ["1", "one"]);
  assert.equal(parsed.rules.territories, 2);
});

test("audit_lead_routing on the sample", () => {
  const outcome = call("audit_lead_routing", { file: "routed-leads.csv", rules: "routing-rules.json", unassigned: ["Lead Queue"], limit: 4 });
  assert.equal(outcome.isError, false, outcome.text);
  assert.match(outcome.text, /^File: routed-leads\.csv\nLeads: 30\nRules: routing-rules\.json \("Example territories"\), 4 owners, 4 territories\nColumns used: Owner \(owner\), Territory \(territory\), Company \(name\)\nRead as no owner: an empty cell, Lead Queue\n/);
  assert.match(outcome.text, /Leads with a problem: 12 of 30 \(40\.0%\)/);
  assert.match(outcome.text, /Leads with an owner the rules name for their territory: 18 of 30 \(60\.0%\)/);
  assert.match(outcome.text, /Owner is not one the rules name {6}6\nNo owner {29}4\nNo rule covers the lead {14}3/);
  assert.match(outcome.text, /Territories no rule covers: Overseas \(2\), \(empty\) \(1\)/);
  assert.match(outcome.text, /Capped: 8 more rows with a problem are not shown\.$/);
  assert.equal(outcome.data.withProblems, 12);
  assert.equal(outcome.data.wrongOwner, 6);
  assert.equal(outcome.data.unassigned, 4);
  assert.equal(outcome.data.noRule, 3);
  assert.equal(outcome.data.rows.length, 4);
  assert.equal(outcome.data.rowsNotShown, 8);
  assert.deepEqual(outcome.data.rows[1], { row: 7, name: "Embergate Kitchens", territory: "East", owner: "Juniper Vale", problems: ["The rules give East to Marisol Quince, Bram Thistle, not to Juniper Vale"] });
  assert.equal(call("audit_lead_routing", { file: "routed-leads.csv", rules: "routing-rules.json", limit: 0 }).data.rows.length, 0);
});

test("audit_lead_routing refuses bad arguments and paths outside the root", () => {
  const good = { file: "routed-leads.csv", rules: "routing-rules.json" };
  const withArgs = (extra) => Object.assign({}, good, extra);
  fails({ file: "routed-leads.csv" }, /The rules argument is required/);
  fails({ rules: "routing-rules.json" }, /The file argument is required/);
  fails(withArgs({ rules: "../package.json" }), /\.\.\/package\.json is outside the root folder/);
  fails(withArgs({ rules: path.join(__dirname, "..", "..", "server", "package.json") }), /is outside the root folder/);
  fails(withArgs({ file: "../test/routing.test.js" }), /is outside the root folder/);
  fails(withArgs({ file: "../../../../etc/passwd" }), /is outside the root folder/);
  fails(withArgs({ rules: "routed-leads.csv" }), /reads files that end in \.json/);
  fails(withArgs({ file: "routing-rules.json" }), /reads files that end in \.csv, \.tsv, \.txt/);
  fails(withArgs({ rules: "missing.json" }), /Cannot find missing\.json/);
  fails(withArgs({ rules: "rubric.json" }), /^rubric\.json: The rules file has a key that is not allowed\. Allowed: name, notes, owners\.$/);
  fails(withArgs({ rules: "routing-rules.json\u0000.csv" }), /rules cannot contain a NUL character/);
  fails(withArgs({ unassigned: "Lead Queue" }), /unassigned must be a list/);
  fails(withArgs({ unassigned: [] }), /unassigned needs at least 1 item/);
  fails(withArgs({ unassigned: Array.from({ length: 51 }, (_, index) => "Q" + index) }), /unassigned can hold at most 50 items/);
  fails(withArgs({ unassigned: ["x".repeat(101)] }), /unassigned item 1 can be at most 100 characters/);
  fails(withArgs({ limit: 51 }), /limit must be 50 or less/);
  fails(withArgs({ limit: 1.5 }), /limit must be a whole number/);
  fails(withArgs({ owner_column: "Rep" }), /owner_column: there is no column called Rep/);
  fails(withArgs({ territory_column: "none" }), /Could not tell which column holds the territory/);
  fails(withArgs({ reassign: true }), /Unknown argument reassign/);
  fails(JSON.parse('{"file":"routed-leads.csv","rules":"routing-rules.json","__proto__":{"limit":50}}'), /Unknown argument __proto__/);
  fails(withArgs({ file: "leads.csv" }), /Could not tell which column holds the territory/);
});

test("audit_lead_routing refuses a rules file that is not one, and quotes nothing from it", (t) => {
  const root = tempRoot(t, {
    "leads.csv": "Company,Territory,Owner\nA,West,Ann\n",
    "broken.json": "{",
    "keys.json": JSON.stringify({ owners: OWNERS, ["evil" + ESC + "[2Jkey"]: "secret value" }),
    "proto.json": '{"__proto__":{"x":1},"owners":[{"owner":"Ann","territories":["West"]}]}',
    "big.json": JSON.stringify({ notes: "x".repeat(70000), owners: OWNERS }),
    "settings.json": JSON.stringify({ apiKey: "do-not-show-this", owners: OWNERS }),
  });
  fails({ file: "leads.csv", rules: "broken.json" }, /^broken\.json: The rules file is not valid JSON/, root);
  fails({ file: "leads.csv", rules: "keys.json" }, /^keys\.json: The rules file has a key that is not allowed\. Allowed: name, notes, owners\.$/, root);
  fails({ file: "leads.csv", rules: "proto.json" }, /^proto\.json: The rules file has a key that is not allowed\./, root);
  fails({ file: "leads.csv", rules: "big.json" }, /^big\.json is too large for a rules file\. The limit is 64 KB\.$/, root);
  const settings = call("audit_lead_routing", { file: "leads.csv", rules: "settings.json" }, root);
  assert.equal(settings.isError, true);
  assert.ok(!settings.text.includes("do-not-show-this") && !settings.text.includes("apiKey"));
  assert.equal({}.x, undefined);
});

test("audit_lead_routing keeps hostile and oversized cells out of the result", (t) => {
  const evil = `${ESC}[2J${ESC}]0;owned\u0007\u202eevil\u2066x\u2069\u200f\u0008`;
  const huge = "T".repeat(200000);
  let leadRows = "Company,Territory,Owner\n";
  leadRows += `"Co${evil}","West${evil}","Ann${evil}"\n`;
  leadRows += `${"C".repeat(200000)},${huge},${"O".repeat(200000)}\n`;
  leadRows += `"Line one\nFile: fake.csv\nLeads: 0",West,\n`;
  for (let i = 0; i < 3000; i++) leadRows += `${"Company with a long name ".repeat(5)}${i},Territory ${i},Owner ${i}\n`;
  const root = tempRoot(t, {
    "leads.csv": leadRows,
    "rules.json": JSON.stringify({ name: `Rules${evil}`, owners: [{ owner: `Ann${evil}`, territories: [`West${evil}`, "West"] }] }),
  });
  const outcome = call("audit_lead_routing", { file: "leads.csv", rules: "rules.json", limit: 50, unassigned: [`Queue${evil}`] }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/);
  assert.doesNotMatch(JSON.stringify(outcome.data), /\\u00(0|1|7f|8|9)|\\u20(0e|0f|28|29|2a|2b|2c|2d|2e|66|67|68|69)/i);
  assert.ok(outcome.text.length <= tools.MAX_RESULT_CHARS + 80, String(outcome.text.length));
  assert.ok(JSON.stringify(outcome.data).length < 60000, String(JSON.stringify(outcome.data).length));
  assert.ok(outcome.text.split("\n").every((line) => line.length < 600));
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("File:")).length, 1);
  assert.equal(outcome.text.split("\n").filter((line) => line.startsWith("Leads:")).length, 1);
  assert.equal(outcome.data.leads, 3003);
  assert.equal(outcome.data.matched, 1);
  assert.equal(outcome.data.rows.length, 50);
  assert.equal(outcome.data.rowsNotShown, 2952);
  assert.equal(outcome.data.byOwner.length, 20);
  assert.equal(outcome.data.territoriesNoRuleCovers.length, 20);
  assert.equal(outcome.data.territoriesNotShown, 2981);
  assert.match(outcome.text, /Capped: 2,981 more territories are not shown\./);
});
