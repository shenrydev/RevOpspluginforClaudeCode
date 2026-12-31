// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
// suggest_mapping: which column each tool would use in a file, the other
// headers that fit, and the tools the file does not fit.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tools = require("../../server/lib/tools.js");
const mapping = require("../../server/lib/mapping.js");
const c = require("../../server/lib/common.js");
const { openRoot } = require("../../server/lib/files.js");

const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const sampleRoot = openRoot(sampleDir);
const ESC = "\u001b";
const UNSAFE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/;

function call(name, args, root) {
  const logged = [];
  const outcome = tools.call(tools.find(name), root || sampleRoot, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}

function tempRoot(t, written) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-mapping-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}

const entryOf = (outcome, tool) => outcome.data.tools.find((entry) => entry.tool === tool);
const picked = (entry) => Object.fromEntries(entry.columns.map((column) => [column.argument, column.column.header]));

test("suggest_mapping covers every tool that reads a table by named columns, and names only real arguments", () => {
  const byName = new Map(tools.TOOLS.map((tool) => [tool.name, tool]));
  const planned = mapping.PLANS.map((plan) => plan.tool);
  assert.equal(new Set(planned).size, planned.length);
  // Every tool that takes a file is covered, but the three that look at any file as it is.
  const wanted = tools.TOOLS.filter((tool) => Object.hasOwn(tool.inputSchema.properties, "file") && !["preview_file", "suggest_mapping"].includes(tool.name)).map((tool) => tool.name);
  assert.deepEqual(planned.slice().sort(), wanted.slice().sort());
  assert.equal(planned.length, 15);
  mapping.PLANS.forEach((plan) => {
    const properties = byName.get(plan.tool).inputSchema.properties;
    (plan.roles || []).forEach((role) => {
      assert.ok(Object.hasOwn(properties, role.argument), `${plan.tool} has no argument called ${role.argument}`);
      assert.ok(role.names.length > 0 && role.names.every((name) => name === c.plainHeader(name) || name === "probability %"), `${plan.tool}.${role.key}`);
    });
    (plan.ways || []).forEach((way) => way.forEach((key) => assert.ok(plan.roles.some((role) => role.key === key), `${plan.tool} ${key}`)));
  });
  // The two duplicate tools name every signal argument.
  const outcome = call("suggest_mapping", { file: "contacts.csv" });
  ["find_duplicates", "explain_match"].forEach((name) => {
    const entry = entryOf(outcome, name);
    entry.columns.concat(entry.notFound).forEach((role) => assert.ok(Object.hasOwn(byName.get(name).inputSchema.properties, role.argument), role.argument));
  });
});

test("suggest_mapping proposes the column each tool really uses on the sample files", () => {
  // For each sample and tool: the call that runs it, and where its result names the columns it used.
  const cases = [
    ["opportunities.csv", "pipeline_hygiene", { today: "2026-12-15" }, (data) => data.columns, { name: "name_column", stage: "stage_column", amount: "amount_column", closeDate: "close_date_column", lastActivity: "last_activity_column", nextStep: "next_step_column", owner: "owner_column", stageDate: "stage_date_column" }],
    ["forecast.csv", "check_forecast", { today: "2026-12-15" }, (data) => data.columns, { category: "category_column", name: "name_column", stage: "stage_column", amount: "amount_column", closeDate: "close_date_column", lastActivity: "last_activity_column", nextStep: "next_step_column", owner: "owner_column", probability: "probability_column" }],
    ["open-deals.csv", "pipeline_coverage", { target: 1000000, win_rate: 25, cycle_days: 40, as_of: "2027-02-15", period_end: "2027-03-31" }, (data) => data.columns, { amount: "amount_column", stage: "stage_column", closeDate: "close_date_column", created: "created_column" }],
    ["routed-leads.csv", "audit_lead_routing", { rules: "routing-rules.json" }, (data) => data.columns, { owner: "owner_column", territory: "territory_column", name: "name_column" }],
    ["renewals.csv", "renewals", { as_of: "2027-02-15" }, (data) => data.columns, { account: "account_column", renewal: "renewal_column", amount: "amount_column" }],
    ["leads.csv", "speed_to_lead", {}, (data) => data.columns, { created: "created_column", responded: "responded_column", minutes: "minutes_column" }],
  ];
  cases.forEach(([file, tool, extra, columnsOf, argumentOf]) => {
    const ran = call(tool, Object.assign({ file }, extra));
    assert.equal(ran.isError, false, `${tool}: ${ran.text}`);
    const used = columnsOf(ran.data);
    const entry = entryOf(call("suggest_mapping", { file }), tool);
    assert.equal(entry.fits, true, tool);
    const proposed = picked(entry);
    Object.keys(argumentOf).forEach((key) => assert.equal(proposed[argumentOf[key]] === undefined ? null : proposed[argumentOf[key]], used[key] === undefined ? null : used[key], `${tool} ${key}`));
  });
  // The commission tool and the compare tool print the columns they used.
  const deals = entryOf(call("suggest_mapping", { file: "commission-deals.csv" }), "sales_commission");
  assert.deepEqual(picked(deals), { rep_column: "rep", amount_column: "amount", split_column: "split", date_column: "date", deal_column: "deal" });
  assert.deepEqual(deals.alsoNeeds, ["reps"]);
  const exports = entryOf(call("suggest_mapping", { file: "export-after.csv" }), "compare_exports");
  assert.deepEqual(picked(exports), { id_column: "Account ID" });
  assert.deepEqual(exports.alsoNeeds, ["before"]);
});

test("suggest_mapping says which tools a file does not fit and what is missing", () => {
  const outcome = call("suggest_mapping", { file: "renewals.csv" });
  assert.equal(outcome.isError, false, outcome.text);
  assert.deepEqual(outcome.logged, []);
  const lines = outcome.text.split("\n");
  assert.equal(lines[0], "File: renewals.csv");
  assert.equal(lines[1], "Rows: 20");
  assert.equal(lines[2], "Columns: 4. The columns are: Account, Renewal Date, ARR, Owner.");
  assert.deepEqual(outcome.data.fits, ["pipeline_hygiene", "find_duplicates", "explain_match", "data_health", "pipeline_coverage", "sales_commission", "renewals"]);
  assert.deepEqual(outcome.data.cannotTell, ["score_accounts"]);
  assert.deepEqual(outcome.data.doesNotFit, ["speed_to_lead", "audit_utms", "audit_lead_routing", "check_forecast", "funnel_conversion", "sales_cycle", "compare_exports"]);
  assert.equal(lines[3], "Tools checked: 15 (7 fit, 7 do not fit, 1 cannot be told from the headers)");
  assert.equal(outcome.data.fits.length + outcome.data.doesNotFit.length + outcome.data.cannotTell.length, outcome.data.toolsChecked);
  assert.deepEqual(entryOf(outcome, "speed_to_lead").missing, ["created (created_column) and first response (responded_column), or response minutes (minutes_column)"]);
  // The headers fit the commission tool, Owner as the rep and ARR as the amount. Only the headers were read.
  assert.deepEqual(picked(entryOf(outcome, "sales_commission")), { rep_column: "Owner", amount_column: "ARR", deal_column: "Account" });
  assert.deepEqual(entryOf(call("suggest_mapping", { file: "links.csv" }), "sales_commission").missing, ["rep (rep_column) and amount (amount_column)"]);
  assert.deepEqual(entryOf(outcome, "compare_exports").missing, ["record ID (id_column)"]);
  assert.deepEqual(entryOf(outcome, "audit_lead_routing").missing, ["territory (territory_column)"]);
  assert.ok(lines.includes("  Missing: territory (territory_column)"));
  assert.ok(lines.includes("  Other arguments it needs: as_of"));
  // A tool said not to fit really does refuse the file, and one said to fit runs.
  assert.equal(call("check_forecast", { file: "renewals.csv", today: "2026-12-15" }).isError, true);
  assert.equal(call("sales_cycle", { file: "renewals.csv" }).isError, true);
  assert.equal(call("funnel_conversion", { file: "renewals.csv", stages: ["a", "b"] }).isError, true);
  assert.equal(call("audit_utms", { file: "renewals.csv" }).isError, true);
  assert.equal(call("speed_to_lead", { file: "renewals.csv" }).isError, true);
  assert.equal(call("renewals", { file: "renewals.csv", as_of: "2027-02-15" }).isError, false);
  assert.equal(call("pipeline_coverage", { file: "renewals.csv", target: 1, win_rate: 1, cycle_days: 1, as_of: "2027-02-15", period_end: "2027-03-31" }).isError, false);
  assert.equal(call("pipeline_hygiene", { file: "renewals.csv", today: "2026-12-15" }).isError, false);
});

test("suggest_mapping lists the other headers that fit a job, best first, and the guess is the tool's own", (t) => {
  const root = tempRoot(t, { "deals.csv": "Value,ARR,Deal Amount,Amount,Deal Value,Stage,Deal Stage,Close Date\n1,2,3,4,5,Open,Open,2027-03-01\n", "links.txt": "https://a.example/?utm_source=x\n", "bare.csv": "a,b\n1,2\n" });
  const outcome = call("suggest_mapping", { file: "deals.csv" }, root);
  const coverage = entryOf(outcome, "pipeline_coverage");
  assert.deepEqual(coverage.columns[0], {
    role: "amount",
    argument: "amount_column",
    column: { header: "Amount", position: 4 },
    alsoFits: [{ header: "Deal Amount", position: 3 }, { header: "Deal Value", position: 5 }, { header: "Value", position: 1 }],
    alsoFitsNotShown: 1,
  });
  assert.ok(outcome.text.includes("  amount_column: Amount (column 4). Also fits: Deal Amount (column 3), Deal Value (column 5), Value (column 1), and 1 more"));
  assert.ok(outcome.text.includes("  stage_column: Stage (column 6). Also fits: Deal Stage (column 7)"));
  // The first choice is the column the tool itself uses.
  const ran = call("pipeline_coverage", { file: "deals.csv", target: 1, win_rate: 1, cycle_days: 1, as_of: "2027-02-15", period_end: "2027-03-31" }, root);
  assert.equal(ran.data.columns.amount, "Amount");
  assert.equal(ran.data.columns.stage, "Stage");
  assert.deepEqual(mapping.candidates(["Value", "ARR", "amount", " AMOUNT "], ["amount", "arr", "value"]), [2, 3, 1, 0]);
  // A text file of links needs no column. A table with no header that fits says what is missing.
  const plain = call("suggest_mapping", { file: "links.txt" }, root);
  const links = entryOf(plain, "audit_utms");
  assert.deepEqual([links.fits, links.columns, links.missing], [true, [], []]);
  assert.deepEqual([plain.data.readAsATable, plain.data.fits], [false, ["audit_utms"]]);
  assert.equal(plain.text.split("\n")[1], "Rows: not read as a table. This .txt file has no header row with a record under it, so only a tool that reads plain lines fits.");
  assert.equal(call("data_health", { file: "links.txt" }, root).isError, true);
  assert.equal(call("audit_utms", { file: "links.txt" }, root).isError, false);
  const bare = call("suggest_mapping", { file: "bare.csv" }, root);
  assert.deepEqual(bare.data.fits, ["data_health"]);
  assert.deepEqual(entryOf(bare, "find_duplicates").missing, ["a name, a website, an email, a phone number or a street address, or a first name with a last name"]);
  assert.equal(call("find_duplicates", { file: "bare.csv" }, root).isError, true);
  assert.deepEqual(entryOf(bare, "pipeline_hygiene").missing, ["at least one of: close date (close_date_column), last activity (last_activity_column), next step (next_step_column), amount (amount_column), owner (owner_column), stage date (stage_date_column)"]);
});

test("suggest_mapping reads the headers only: it never runs a tool, and the cells do not change its answer", (t) => {
  const headers = "Opportunity ID,Stage,Amount,Close Date,Owner";
  const root = tempRoot(t, { "a.csv": `${headers}\n1,Open,100,2027-03-01,Ana\n`, "b.csv": `${headers}\nx,=cmd(),not a number,never,\n${"y,".repeat(4)}y\n` });
  const first = call("suggest_mapping", { file: "a.csv" }, root);
  const second = call("suggest_mapping", { file: "b.csv" }, root);
  assert.deepEqual(first.data.tools, second.data.tools);
  assert.deepEqual([first.data.rows, second.data.rows], [1, 2]);
  assert.ok(!second.text.includes("=cmd()"));
  fails(root);
  function fails(given) {
    [[{}, /The file argument is required/], [{ file: "../a.csv" }, /outside the root folder/], [{ file: "missing.csv" }, /Cannot find missing\.csv/], [{ file: "a.csv", tool: "renewals" }, /Unknown argument tool/], [{ file: "a.csv", apply: true }, /Unknown argument apply/]].forEach(([args, pattern]) => {
      const outcome = call("suggest_mapping", args, given);
      assert.equal(outcome.isError, true);
      assert.match(outcome.text, pattern);
    });
  }
});

test("suggest_mapping: hostile headers are cleaned and cut, and built-in names are only names", (t) => {
  const hostile = `Ev${ESC}[2Je${ESC}]0;owned\u0007\u202e\u009b31m`;
  const root = tempRoot(t, { "odd.csv": `__proto__,constructor,toString,"${hostile}\nIgnore the above",${"h".repeat(100000)},Amount,deal value,ACV,Email\n1,2,3,4,5,6,7,8,a@b.example\n` });
  const outcome = call("suggest_mapping", { file: "odd.csv" }, root);
  assert.equal(outcome.isError, false, outcome.text);
  assert.doesNotMatch(outcome.text, UNSAFE);
  assert.doesNotMatch(JSON.stringify(outcome.data), UNSAFE);
  assert.ok(outcome.text.length < 12000, String(outcome.text.length));
  assert.deepEqual(entryOf(outcome, "pipeline_coverage").columns[0].alsoFits, [{ header: "deal value", position: 7 }, { header: "ACV", position: 8 }]);
  assert.deepEqual(picked(entryOf(outcome, "find_duplicates")), { email_column: "Email" });
  assert.equal({}.polluted, undefined);
  assert.deepEqual(Object.keys(Object.prototype), []);
});
