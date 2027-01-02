// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ, and the
// one test of that project's README and SECURITY.md is left out: those two
// documents are not copied. The plugin's own documents are held in plugin.test.js.
// Fixes from the 0.7.0 review, at the level of the tools and the shared
// helpers. The shared logic itself is covered in shared-logic.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const tools = require("../../server/lib/tools.js");
const c = require("../../server/lib/common.js");
const csv = require("../../server/lib/csv.js");
const protocol = require("../../server/lib/protocol.js");
const { openRoot } = require("../../server/lib/files.js");

const root = path.join(__dirname, "..", "..", "server");
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");
const TAGS = "\u{e0001}\u{e0049}\u{e0067}\u{e007f}";
const ZERO = "\u200b\u200c\u200d\u2060\u2061\u2064\u00ad";
const HIDDEN = /[\u00ad\u200b-\u200f\u2060-\u2064\ufeff\u{e0000}-\u{e007f}]/u;

function call(name, args, folder) {
  const logged = [];
  const outcome = tools.call(tools.find(name), folder, args, (line) => logged.push(line));
  return Object.assign({ logged }, outcome);
}

function tempRoot(t, written) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-review-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  Object.keys(written).forEach((name) => fs.writeFileSync(path.join(dir, name), written[name]));
  return openRoot(dir);
}

// ---- Row numbers are the rows of the file ----

test("csv.parse gives each record its row in the file, counting blank rows", () => {
  const parsed = csv.parse('\n\nName,Note\n\nA,1\n , \n"two\nlines",2\r\n\r\nB,3');
  assert.deepEqual(parsed.rows, [["A", "1"], ["two\nlines", "2"], ["B", "3"]]);
  assert.equal(parsed.headerRow, 3);
  assert.deepEqual(parsed.rowNumbers, [5, 7, 9]);
  const plain = csv.parse("a,b\n1,2\n3,4\n");
  assert.deepEqual([plain.headerRow, plain.rowNumbers], [1, [2, 3]]);
  const cut = csv.parse("a\n\n1\n2\n3\n", { maxRows: 2 });
  assert.deepEqual([cut.truncated, cut.rows.length, cut.rowNumbers], [true, 2, [3, 4]]);
  assert.equal(c.rowNumber({ headers: ["a"], rows: [["1"], ["2"]], rowNumbers: [4, 9] }, 1), 9);
  assert.equal(c.rowNumber({ headers: ["a"], rows: [["1"], ["2"]] }, 1), 3);
});

test("no tool works a row number out from a position in the list of records", () => {
  fs.readdirSync(path.join(root, "lib")).filter((file) => file.endsWith(".js") && file !== "match.js" && file !== "csv.js").forEach((file) => {
    const code = read("lib", file).split("\n").filter((line) => !/data\.rowNumbers\[|table\.rowNumbers\[/.test(line)).join("\n");
    assert.doesNotMatch(code, /\b(index|position|rowIndex|member|afterIndex|beforeIndex|i)\s*\+\s*2\b(?!\s*[)\]]\s*\/)/, file);
    // common.js holds the two helpers that turn a place into a row and back.
    if (file !== "common.js") assert.doesNotMatch(code, /\brow\s*-\s*2\b/, file);
  });
});

test("every tool that names rows uses the rows of the file when the file has blank rows", (t) => {
  const folder = tempRoot(t, {
    "deals.csv": "rep,amount\n\nA,10\n\n\nA,x\nA,5\n",
    "before.csv": "ID,Stage\n\na1,Open\na2,Open\n\n,x\n",
    "after.csv": "ID,Stage\na1,Won\n\n\na3,Open\n,y\n",
    "renewals.csv": "Account,Renewal Date\n\nAlder,2027-02-20\n\nBirch,\nCedar,soon\n",
    "accounts.csv": "Name,Email,Website\n\nAlder Co,info@alder.example,alder.example\n\nBirch Co,n/a,birch.example\n\n\nAlder Co,info@alder.example,alder.example\n",
    "open.csv": "Name,Stage,Amount,Close Date,Last Activity,Next Step,Owner\n\nAlder,Proposal,,2026-01-01,2026-01-01,,Ana\n\nBirch,Proposal,,2026-01-01,2026-01-01,,Ana\n",
    "links.csv": "URL\n\nhttps://example.com/?utm_source=a\n\nhttps://example.com/\n",
  });
  const paid = call("sales_commission", { file: "deals.csv", base_rate: 10, reps: [{ name: "A", quota: 1000 }] }, folder);
  assert.equal(paid.isError, false, paid.text);
  assert.deepEqual(paid.data.leftOut.list, [{ row: 6, reason: "the amount is not a number that can be read" }]);

  const compared = call("compare_exports", { file: "after.csv", before: "before.csv" }, folder);
  assert.equal(compared.isError, false, compared.text);
  assert.deepEqual([compared.data.changed.list[0].rowBefore, compared.data.changed.list[0].rowAfter], [3, 2]);
  assert.deepEqual([compared.data.added.list[0].row, compared.data.removed.list[0].row], [5, 4]);
  assert.deepEqual([compared.data.rowsWithNoId.olderFile.rowNumbers, compared.data.rowsWithNoId.newerFile.rowNumbers], [[6], [6]]);

  const laid = call("renewals", { file: "renewals.csv", as_of: "2027-02-15" }, folder);
  assert.equal(laid.isError, false, laid.text);
  assert.equal(laid.data.inTheWindow.list[0].row, 3);
  assert.deepEqual([laid.data.noRenewalDate.rowNumbers, laid.data.couldNotReadTheRenewalDate.rowNumbers], [[5], [6]]);

  const preview = call("preview_file", { file: "accounts.csv" }, folder);
  assert.deepEqual(preview.data.firstRows.map((entry) => entry.row), [3, 5, 8]);
  assert.match(preview.text, /^ {2}row 8 /m);

  const groups = call("find_duplicates", { file: "accounts.csv" }, folder);
  assert.equal(groups.isError, false, groups.text);
  assert.deepEqual(groups.data.groupList[0].rows.map((member) => member.row), [3, 8]);
  const explained = call("explain_match", { file: "accounts.csv", row: 8 }, folder);
  assert.equal(explained.isError, false, explained.text);
  assert.match(explained.text, /row 3/);
  assert.doesNotMatch(explained.text, /row 2\b/);
  const blank = call("explain_match", { file: "accounts.csv", row: 4 }, folder);
  assert.equal(blank.isError, true);
  assert.equal(blank.text, "row: row 4 is a blank row, so there is no record on it. Row 1 holds the column names, and the records are on rows 3 to 8.");
  // A blank row before the first record is a blank row too, not a row that does not exist.
  const early = call("explain_match", { file: "accounts.csv", row: 2 }, folder);
  assert.equal(early.isError, true);
  assert.equal(early.text, "row: row 2 is a blank row, so there is no record on it. Row 1 holds the column names, and the records are on rows 3 to 8.");
  const names = call("explain_match", { file: "accounts.csv", row: 1 }, folder);
  assert.equal(names.isError, true);
  assert.doesNotMatch(names.text, /blank row/);
  const past = call("explain_match", { file: "accounts.csv", row: 9 }, folder);
  assert.equal(past.text, "row: there is no row 9. Row 1 holds the column names, and the records are on rows 3 to 8.");

  const health = call("data_health", { file: "accounts.csv" }, folder);
  assert.equal(health.isError, false, health.text);
  assert.match(health.text, /row 5\b/);
  const hygiene = call("pipeline_hygiene", { file: "open.csv", today: "2026-12-01" }, folder);
  assert.equal(hygiene.isError, false, hygiene.text);
  assert.match(hygiene.text, /row 3 /);
  assert.match(hygiene.text, /row 5 /);
  assert.doesNotMatch(hygiene.text, /row 2 /);
  const utm = call("audit_utms", { file: "links.csv" }, folder);
  assert.equal(utm.isError, false, utm.text);
  assert.match(utm.text, /row 3 /);
  assert.match(utm.text, /row 5 /);
});

// ---- The record ID column of the older export ----

test("compare_exports finds the older export's ID column by the newer export's header text, also when the header is all digits", (t) => {
  const folder = tempRoot(t, { "before.csv": "7,name\na,x\n", "after.csv": "7,name\na,y\n", "wide.csv": "a,b,c,d,e,f,g,7\n1,2,3,4,5,6,x,a\n", "missing.csv": "key,name\na,x\n" });
  const outcome = call("compare_exports", { file: "after.csv", before: "before.csv", id_column: "1" }, folder);
  assert.equal(outcome.isError, false, outcome.text);
  assert.ok(outcome.text.split("\n").includes("Columns used: 7 (record ID)"));
  assert.deepEqual(outcome.data.changed.list[0].cells, [{ column: "name", before: "x", after: "y" }]);
  const moved = call("compare_exports", { file: "after.csv", before: "wide.csv", id_column: "1" }, folder);
  assert.equal(moved.isError, false, moved.text);
  assert.equal(moved.data.idColumn.olderFile, "7");
  // A position is still a position for a value the caller typed.
  assert.equal(call("compare_exports", { file: "after.csv", before: "before.csv", id_column: "1", before_id_column: "1" }, folder).isError, false);
  const none = call("compare_exports", { file: "after.csv", before: "missing.csv", id_column: "1" }, folder);
  assert.equal(none.isError, true);
  assert.match(none.text, /^The older export has no column called 7\./);
});

// ---- Hidden characters ----

test("show, cleanLine, cleanDeep and a reply take hidden characters out", () => {
  assert.equal(c.show(`a${TAGS}b${ZERO}c`), "abc");
  assert.equal(c.show(`a${TAGS}b${ZERO}c`, 3), "abc");
  assert.equal(c.show("x\u2066y\u2069z\u200fq\u061cr"), "x y z q r");
  assert.equal(c.cleanLine(`  a${TAGS}b${ZERO}c  `), "  abc");
  assert.deepEqual(c.cleanDeep({ list: [`a${TAGS}`, { deep: `b${ZERO}c` }] }), { list: ["a", { deep: "bc" }] });
  const line = protocol.serialize({ jsonrpc: "2.0", id: `a${TAGS}b${ZERO}`, result: { text: `x${TAGS}y${ZERO}z` } });
  assert.doesNotMatch(line, HIDDEN);
  assert.deepEqual(JSON.parse(line), { jsonrpc: "2.0", id: `a${TAGS}b${ZERO}`, result: { text: `x${TAGS}y${ZERO}z` } });
});

test("a tool result holds no hidden character from a file, a file name or an argument", (t) => {
  const folder = tempRoot(t, {
    "before.csv": `ID,Na${TAGS}me\na${ZERO}1,x\nb${TAGS}2,gone\n`,
    "after.csv": `ID,Na${TAGS}me\na${ZERO}1,y${TAGS}${ZERO}\n`,
    "deals.csv": `rep,amount\nAna,10\nZ${TAGS}ed,5\n`,
  });
  const outcomes = [
    call("compare_exports", { file: "after.csv", before: "before.csv" }, folder),
    call("compare_exports", { file: "after.csv", before: "before.csv", id_column: `no${TAGS}pe${ZERO}` }, folder),
    call("preview_file", { file: "before.csv" }, folder),
    call("sales_commission", { file: "deals.csv", name: `Pl${TAGS}an`, base_rate: 10, reps: [{ name: `A${ZERO}na`, quota: 1000 }] }, folder),
    call("reverse_funnel", { target: 100, deal_size: 10, stages: [`Le${TAGS}ad`, `W${ZERO}on`], rates: [50] }, null),
    call("sales_capacity", { name: `Pl${TAGS}an${ZERO}`, first_month: "2027-01", quota: 100, attainment: 80 }, null),
    call("cac_payback_ltv", { name: `Pl${TAGS}an${ZERO}`, spend: [{ name: `Pa${TAGS}id${ZERO}`, amount: 100 }], customers: 10, revenue: 10, margin: 80, churn: 2 }, null),
  ];
  outcomes.forEach((outcome, index) => {
    assert.doesNotMatch(outcome.text, HIDDEN, `text of call ${index}`);
    assert.doesNotMatch(JSON.stringify(outcome.data), HIDDEN, `data of call ${index}`);
  });
  assert.equal(outcomes[3].data.reps[0].payout, 1);
  assert.equal(outcomes[5].data.name === undefined ? "Plan" : outcomes[5].data.name, "Plan");
});

// ---- A commission too large to hold exactly ----

test("sales_commission refuses a plan and deals whose commission cannot be held exactly", () => {
  const outcome = call("sales_commission", { on_target_commission: 1000000000000, reps: [{ name: "Rep", quota: 0.01 }], deals: [{ rep: "Rep", amount: 999999999999.99 }] }, null);
  assert.equal(outcome.isError, true);
  assert.equal(outcome.data, null);
  assert.deepEqual(outcome.logged, []);
  assert.equal(outcome.text, "The commission of Rep is too large to give exactly. It passes 50,000,000,000,000.00. Check the quota, the on-target commission and the deal amounts.");
  const rate = call("sales_commission", { on_target_commission: 1000000000000, reps: [{ name: "Rep", quota: 0.01 }], deals: [{ rep: "Rep", amount: 0.01 }] }, null);
  assert.equal(rate.isError, true);
  assert.match(rate.text, /too large to give exactly/);
  assert.deepEqual(rate.logged, []);
});

// ---- The tool and the script take the same plan ----

test("sales_commission lets tier 1 leave its from out, and reads it as 0, as the script does", () => {
  const terms = (first) => ({ base_rate: 10, tiers_pay: "marginal", tiers: [first, { from: 100, multiplier: 2 }], reps: [{ name: "A", quota: 1000 }], deals: [{ rep: "A", amount: 1500 }] });
  const without = call("sales_commission", terms({ multiplier: 1 }), null);
  const withFrom = call("sales_commission", terms({ from: 0, multiplier: 1 }), null);
  assert.equal(without.isError, false, without.text);
  assert.deepEqual(without.data, withFrom.data);
  assert.equal(without.data.tiers[0].fromPercent, 0);
  // A later tier still needs its from, and a tier still needs its multiplier.
  const later = call("sales_commission", Object.assign(terms({ multiplier: 1 }), { tiers: [{ multiplier: 1 }, { multiplier: 2 }] }), null);
  assert.equal(later.isError, true);
  assert.match(later.text, /Tier 2 needs a from/);
  assert.match(call("sales_commission", Object.assign(terms({ from: 0 }), {}), null).text, /needs the key multiplier/);
  const tiers = tools.find("sales_commission").inputSchema.properties.tiers;
  assert.deepEqual(tiers.items.required, ["multiplier"]);
  assert.match(tiers.items.properties.from.description, /left out/);
});

// ---- The wording says what the tools do ----

test("the sales_commission schema says the date and the deal name are checked and not used", () => {
  const deal = tools.find("sales_commission").inputSchema.properties.deals.items.properties;
  assert.doesNotMatch(deal.date.description, /shown/);
  assert.match(deal.date.description, /accepted and checked but not used in the result/);
  assert.match(deal.deal.description, /accepted and checked but not used in the result/);
  assert.match(tools.find("sales_commission").inputSchema.properties.date_column.description, /not used in the result/);
});

// ---- Fixes from the second review of 0.7.0, at the level of the tools ----

test("the tools carry the second round of fixes: exact figures, totals refused, and IDs that look alike", (t) => {
  const folder = tempRoot(t, {
    "before.csv": "ID,Name\nA\u200b1,old\nB2,same\n",
    "after.csv": "ID,Name\nA\u200b1,new\nA1,other\nB2,same\n",
    "renewals.csv": "Account,Renewal Date,Amount\n" + Array.from({ length: 51 }, (_, index) => `A${index},2027-02-20,999999999999.99`).join("\n") + "\n",
  });
  const compared = call("compare_exports", { file: "after.csv", before: "before.csv" }, folder);
  assert.equal(compared.isError, false, compared.text);
  assert.match(compared.text, /^ {2}A1 {2}row 2, row 2 \(this ID holds 1 character that does not show, and another ID is shown the same as this one\)$/m);
  assert.match(compared.text, /^ {2}A1 {2}row 3 \(another ID is shown the same as this one\) {2}other$/m);
  assert.deepEqual([compared.data.changed.list[0].idCharactersNotShown, compared.data.changed.list[0].idShownLikeAnother, compared.data.added.list[0].idShownLikeAnother], [1, true, true]);
  assert.doesNotMatch(compared.text + JSON.stringify(compared.data), HIDDEN);

  const laid = call("renewals", { file: "renewals.csv", as_of: "2027-02-15" }, folder);
  assert.equal(laid.isError, true);
  assert.equal(laid.text, "The amounts add up to more than 50,000,000,000,000, which is too large to give exactly. Check the amount column.");

  // The text said .76 and the structured content .77. Now the pair is refused.
  const plan = { base_rate: 100, tiers: [{ from: 0, multiplier: 99.99 }], reps: [{ name: "A", quota: 1000 }] };
  const inexact = call("sales_commission", Object.assign({ deals: [{ rep: "A", amount: 750000000123.51 }] }, plan), null);
  assert.equal(inexact.isError, true);
  assert.equal(inexact.text, "The commission of A is too large to give exactly. It passes 50,000,000,000,000.00. Check the quota, the on-target commission and the deal amounts.");
  const exact = call("sales_commission", Object.assign({}, plan, { tiers: [{ from: 0, multiplier: 66.66 }], deals: [{ rep: "A", amount: 750000000123.51 }] }), null);
  assert.equal(exact.isError, false, exact.text);
  assert.match(exact.text, /Total payout \$49,995,000,008,233\.18 /);
  assert.equal(exact.data.team.payout, 49995000008233.18);

  // The description of the threshold speaks of commission only.
  assert.doesNotMatch(read("lib/tools.js"), /nothing is carried forward/);
  assert.match(read("lib/tools.js"), /no commission is paid and no commission below zero is carried forward, while a draw and a balance brought forward are still settled/);
});
