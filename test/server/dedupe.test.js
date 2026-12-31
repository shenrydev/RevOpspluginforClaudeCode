// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const csv = require("../../server/lib/csv.js");
const dedupe = require("../../server/lib/dedupe.js");
const match = require("../../server/lib/match.js");
const { UsageError } = require("../../server/lib/common.js");
const { openRoot } = require("../../server/lib/files.js");

const sample = csv.parse(fs.readFileSync(path.join(__dirname, "..", "..", "server", "sample", "crm-accounts.csv"), "utf8"));
const fails = (data, options, pattern) => assert.throws(() => dedupe.analyse(data, options), (error) => error instanceof UsageError && pattern.test(error.message));

test("the sample file gives the numbers shown in the README", () => {
  const result = dedupe.analyse(sample, {});
  assert.deepEqual(result.used, ["name", "website", "email", "phone"]);
  assert.equal(result.stats.records, 12);
  assert.equal(result.stats.groups, 3);
  assert.equal(result.stats.strongGroups, 2);
  assert.equal(result.stats.recordsInGroups, 6);
  assert.equal(result.stats.extraRecords, 3);
  assert.equal(result.stats.shareAffected, 50);
  assert.deepEqual(result.groups.map((group) => [group.confidence, group.members.map((member) => member + 2)]), [["strong", [2, 4]], ["strong", [3, 7]], ["review", [9, 12]]]);
});

test("close_names links names that are one typed character apart, as a group to review", () => {
  const data = csv.parse("Name\nLantern Fish Studio\nLanternfish Studio\nBrightwell Labs\nBrightwel Labs\nStore 12\nStore 13\n");
  assert.equal(dedupe.analyse(data, {}).stats.groups, 0);
  const result = dedupe.analyse(data, { closeNames: true });
  assert.equal(result.stats.groups, 2);
  assert.deepEqual(result.groups.map((group) => [group.confidence, group.members]), [["review", [0, 1]], ["review", [2, 3]]]);
  assert.equal(result.groups[0].reasons[0].label, "Similar name");
});

test("the report lists groups with reasons, caps them and says so", () => {
  const made = dedupe.report("crm-accounts.csv", sample, dedupe.analyse(sample, {}), 1);
  const text = made.lines.join("\n");
  assert.match(text, /Duplicate groups: 3 \(2 strong, 1 to review\)/);
  assert.match(text, /Records in a group: 6 \(50\.0% of the file\)/);
  assert.match(text, /Group 1\. Strong match\. 2 records\n {2}Why: Same website: copperleaf\.example; Same phone: 5550100141; Same name: copperleaf freight/);
  assert.match(text, /Capped: 2 more groups are not shown\.$/);
  assert.equal(made.data.groupList.length, 1);
  assert.equal(made.data.groupsNotShown, 2);
  assert.deepEqual(made.data.groupList[0].rows.map((row) => row.row), [2, 4]);
  assert.equal(made.data.columns.email, "Billing Email");
  assert.equal(made.data.columns.address, null);
  assert.equal(dedupe.report("f.csv", sample, dedupe.analyse(sample, {}), 0).data.groupList.length, 0);
});

test("a shared email alone is strong, a shared phone alone needs review", () => {
  const data = csv.parse("Name,Email,Phone\nAlpha,a@alpha.example,\nBeta,A@alpha.example,\nGamma,,555-010-0101\nDelta,,(555) 010 0101\n");
  const result = dedupe.analyse(data, {});
  assert.deepEqual(result.groups.map((group) => group.confidence), ["strong", "review"]);
});

test("a person is matched only with their company", () => {
  const data = csv.parse("First Name,Last Name,Company,Email\nAda,Vale,Northgate,\nAda,Vale,Northgate Inc.,\nAda,Vale,Elsewhere,\nAda,Vale,,\n");
  const result = dedupe.analyse(data, {});
  assert.equal(result.stats.groups, 1);
  assert.deepEqual(result.groups[0].members, [0, 1]);
  assert.equal(result.groups[0].reasons[0].label, "Same person at the same company");
});

test("a value on too many records is set aside and reported", () => {
  let rows = "";
  for (let i = 1; i <= 6; i++) rows += `Company ${i},555-010-0100\n`;
  const data = csv.parse("Name,Phone\n" + rows);
  const result = dedupe.analyse(data, { maxShared: 5 });
  assert.equal(result.stats.groups, 0);
  assert.deepEqual(result.tooCommon.map((entry) => [entry.type, entry.count]), [["phone", 6]]);
  assert.match(dedupe.report("f.csv", data, result, 5).lines.join("\n"), /Not used: same phone 5550100100 is on 6 records, too many to mean a duplicate\./);
  assert.equal(dedupe.analyse(data, { maxShared: 6 }).stats.groups, 1);
});

test("email_domains links records at the same company domain", () => {
  const data = csv.parse("Name,Email\nOne,ann@copperleaf.example\nTwo,bob@copperleaf.example\nThree,cy@tidewater.example\n");
  assert.equal(dedupe.analyse(data, {}).stats.groups, 0);
  const result = dedupe.analyse(data, { emailDomains: true });
  assert.equal(result.stats.groups, 1);
  assert.deepEqual(result.groups[0].members, [0, 1]);
  assert.equal(result.groups[0].confidence, "review");
  assert.equal(match.isFreeEmailDomain("copperleaf.example"), false);
});

test("columns can be named, turned off, and are checked", () => {
  const data = csv.parse("Label,Site,Contact\nA,a.example,x@a.example\nB,a.example,y@a.example\n");
  const named = dedupe.analyse(data, { columns: { name: "Label", website: "2" } });
  assert.equal(named.stats.groups, 1);
  assert.equal(dedupe.analyse(data, { columns: { website: "none", email: "none", name: "Label" } }).stats.groups, 0);
  fails(data, { columns: { phone: "Mobile" } }, /phone_column: there is no column called Mobile\. The columns are: Label, Site, Contact\./);
  fails(data, { columns: { city: "Label" } }, /city_column needs a street address column/);
  fails(csv.parse("Alpha,Beta\n1,2\n"), {}, /Could not tell which columns to match on\. The columns are: Alpha, Beta\./);
});

test("addresses match across spellings, and an address alone needs review", () => {
  const data = csv.parse("Name,Street,City\nA Co,\"100 Main Street, Suite 200\",Tampa\nB Co,100 main st. #200,Tampa\nC Co,100 Main St Unit 200,Denver\n");
  const result = dedupe.analyse(data, {});
  assert.equal(result.stats.groups, 1);
  assert.deepEqual(result.groups[0].members, [0, 1]);
  assert.equal(result.groups[0].confidence, "review");
});

test("a formula-like cell is reported as plain text and control characters are cleaned", () => {
  const data = csv.parse('Name,Email\n"=HYPERLINK(""http://x.example"",""click"")",a@x.example\n"+SUM(1)\u001b[31m",a@x.example\n');
  const made = dedupe.report("f.csv", data, dedupe.analyse(data, {}), 5);
  const text = made.lines.join("\n");
  assert.match(text, /row 2 +=HYPERLINK\("http:\/\/x\.example","click"\) \| a@x\.example/);
  assert.match(text, /row 3 +\+SUM\(1\) \[31m \| a@x\.example/);
  assert.ok(!text.includes("\u001b"));
  assert.equal(made.data.groupList[0].rows[0].label, '=HYPERLINK("http://x.example","click") | a@x.example');
});

test("a large group lists six records and says how many more", () => {
  let rows = "";
  for (let i = 1; i <= 9; i++) rows += `Site ${i},shared.example\n`;
  const data = csv.parse("Name,Website\n" + rows);
  const made = dedupe.report("f.csv", data, dedupe.analyse(data, {}), 5);
  assert.equal(made.data.groupList[0].records, 9);
  assert.equal(made.data.groupList[0].rows.length, 6);
  assert.equal(made.data.groupList[0].rowsNotShown, 3);
  assert.match(made.lines.join("\n"), /Capped: 3 more records in this group not shown\./);
});

test("a very long cell is not matched on and does not slow the run", () => {
  const long = "a@" + ".".repeat(200000) + "@";
  const data = csv.parse(`Name,Email\nA,${long}\nB,${long}\nC,same@x.example\nD,same@x.example\n`);
  const started = Date.now();
  const result = dedupe.analyse(data, {});
  assert.ok(Date.now() - started < 2000);
  assert.equal(result.stats.groups, 1);
  assert.deepEqual(result.groups[0].members, [2, 3]);
});

test("the matching engine cleans names, sites, emails and phones the documented way", () => {
  assert.equal(match.normalizeName("The Harbor & Pine Company, Inc."), "harbor and pine");
  assert.equal(match.normalizeDomain("https://www.Harborpine.example/about?x=1"), "harborpine.example");
  assert.equal(match.normalizeEmail(" Billing@Harborpine.example "), "billing@harborpine.example");
  assert.equal(match.normalizePhone("+1 (555) 010-0199 ext. 4"), "5550100199");
  assert.equal(match.normalizePhone("0000000"), "");
  assert.equal(match.normalizeName("n/a"), "");
  assert.equal(match.normalizeAddress("100 Main Street, Suite #200"), "100 main st unit 200");
  assert.equal(match.normalizePostal("33912-1234"), "33912");
  // The engine is the file the Dedupe CLI and the CRM Dedupe Auditor carry, so
  // it holds more than this server calls. test/shared-engine.test.js pins the
  // whole list. These are the ones this server uses.
  ["findDuplicates", "guessAddressColumns", "guessColumns", "groupTies", "normalizeAddress", "normalizeDomain", "normalizeEmail", "normalizeName", "normalizePhone", "normalizePostal", "signalValues", "strongTie"].forEach((name) => assert.equal(typeof match[name], "function", name));
});

// ---- Fixes from the code review ----

test("a chain of single shared values is not a strong match", () => {
  const engine = require("../../server/lib/match.js");
  // Two records share a name, and one of them shares a switchboard number with a third company.
  const chain = engine.findDuplicates(
    [
      { name: "Acme", phone: "555-010-0101" },
      { name: "Acme", phone: "555-010-0199" },
      { name: "Globex", phone: "555-010-0199" },
    ],
    {},
  );
  assert.equal(chain.groups.length, 1);
  assert.equal(chain.groups[0].confidence, "review");
  // An email tie to one record and a phone tie to another is still a chain.
  const mixed = engine.findDuplicates(
    [
      { name: "Bolt", email: "a@bolt.example" },
      { name: "Bolt Works", email: "a@bolt.example", phone: "555-010-0150" },
      { name: "Cog", phone: "555-010-0150" },
    ],
    {},
  );
  assert.equal(mixed.groups[0].members.length, 3);
  assert.equal(mixed.groups[0].confidence, "review");
  // One pair that agrees on two kinds of value is strong, and so is a shared email.
  const pair = engine.findDuplicates([{ name: "Acme", phone: "555-010-0101" }, { name: "Acme", phone: "555-010-0101" }], {});
  assert.equal(pair.groups[0].confidence, "strong");
  const email = engine.findDuplicates([{ name: "A", email: "x@acme.example" }, { name: "B", email: "X@acme.example" }], {});
  assert.equal(email.groups[0].confidence, "strong");
  // Three records that each agree with the next on two kinds are strong all the way through.
  const through = engine.findDuplicates(
    [
      { name: "Acme", phone: "555-010-0101", website: "" },
      { name: "Acme", phone: "555-010-0101", website: "acme.example" },
      { name: "Acme", phone: "", website: "acme.example" },
    ],
    {},
  );
  assert.equal(through.groups[0].confidence, "strong");
});

test("names in other scripts are compared on their own letters, not on a legal ending", () => {
  const engine = require("../../server/lib/match.js");
  assert.notEqual(engine.normalizeName("\u6771\u4eac\u96fb\u529b Co"), engine.normalizeName("\u5927\u962a\u30ac\u30b9 Co"));
  assert.equal(engine.normalizeName("\u6771\u4eac\u96fb\u529b Co"), engine.normalizeName("\u6771\u4eac\u96fb\u529b"));
  assert.notEqual(engine.normalizeName("\u0420\u043e\u043c\u0430\u0448\u043a\u0430 LLC"), engine.normalizeName("\u041b\u044e\u0442\u0438\u043a LLC"));
  const found = engine.findDuplicates(
    [
      { name: "\u6771\u4eac\u96fb\u529b Co" },
      { name: "\u5927\u962a\u30ac\u30b9 Co" },
      { name: "\u0420\u043e\u043c\u0430\u0448\u043a\u0430 LLC" },
      { name: "\u041b\u044e\u0442\u0438\u043a LLC" },
      { name: "\u6771\u4eac\u96fb\u529b" },
    ],
    {},
  );
  assert.equal(found.groups.length, 1);
  assert.deepEqual(found.groups[0].members, [0, 4]);
  // Accents still fold, as before.
  assert.equal(engine.normalizeName("Caf\u00e9 M\u00fcller GmbH"), "cafe muller");
});

test("max_shared stops at a number the matching engine can hold, and says so", () => {
  const tools = require("../../server/lib/tools.js");
  assert.equal(dedupe.MAX_SHARED, 2000);
  ["find_duplicates", "explain_match"].forEach((name) => {
    const argument = tools.find(name).inputSchema.properties.max_shared;
    assert.equal(argument.maximum, 2000, name);
    assert.match(argument.description, /Default 25, at most 2,000\. The engine compares every pair of records that share a value, so a higher number could not be held in memory\./, name);
  });
});

test("a value on 2,000 records is compared at the highest max_shared, and one more is refused", (t) => {
  const tools = require("../../server/lib/tools.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-shared-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  let text = "Name,Phone\n";
  for (let index = 0; index < 2000; index++) text += `Company ${index},(555) 010-0148\n`;
  fs.writeFileSync(path.join(dir, "shared.csv"), text);
  const root = openRoot(dir);
  const most = tools.call(tools.find("find_duplicates"), root, { file: "shared.csv", max_shared: 2000, limit: 1 });
  assert.equal(most.isError, false, most.text);
  assert.equal(most.data.groups, 1);
  assert.equal(most.data.recordsInGroups, 2000);
  ["find_duplicates", "explain_match"].forEach((name) => {
    const over = tools.call(tools.find(name), root, Object.assign({ file: "shared.csv", max_shared: 2001 }, name === "explain_match" ? { row: 2 } : {}));
    assert.equal(over.isError, true, name);
    assert.match(over.text, /max_shared must be 2000 or less/, name);
  });
});

test("an engine that runs out of room gives a message about max_shared, not an unexpected error", () => {
  assert.throws(
    () =>
      dedupe.withinMemory(25, () => {
        throw new RangeError("Map maximum size exceeded");
      }),
    (error) => error instanceof UsageError && /Too many records share the same values to compare them all with max_shared 25\. Lower max_shared, or list the common values in ignore_values\./.test(error.message),
  );
  assert.equal(dedupe.withinMemory(25, () => 7), 7);
  // Any other error is not dressed up as a mistake in the arguments.
  assert.throws(() => dedupe.withinMemory(25, () => { throw new TypeError("x"); }), TypeError);
});
