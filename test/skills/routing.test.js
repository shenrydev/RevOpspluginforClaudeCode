// Ported from the tests of GTM Agent Skills 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { run, parseRules, rulesFromTable, spread, duration, signed, TOP_KEYS, OWNER_KEYS } = require("../../skills/lead-routing-audit/scripts/routing.js");
const csv = require("../../skills/lead-routing-audit/scripts/csv.js");

const folder = path.join(__dirname, "..", "..", "skills", "lead-routing-audit");
const script = path.join(folder, "scripts", "routing.js");
const sample = path.join(folder, "sample", "leads.csv");
const sampleRules = path.join(folder, "sample", "rules.json");

function routing(...argv) {
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-routing-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Writes a leads file and, when given, a rules file next to it.
function files(t, leads, rules, rulesName) {
  const dir = tempDir(t);
  const data = path.join(dir, "leads.csv");
  fs.writeFileSync(data, leads);
  const rulesFile = path.join(dir, rulesName || "rules.json");
  if (rules !== undefined) fs.writeFileSync(rulesFile, typeof rules === "string" ? rules : JSON.stringify(rules));
  return { dir, data, rules: rulesFile };
}

const json = (...argv) => JSON.parse(routing(...argv, "--json").out);
const HEADER = "Company,Owner,Territory,Created At,Assigned At\n";
const TODAY = ["--today", "2026-12-15"];
const RULES = {
  owners: [
    { owner: "Ada", territories: ["West", "Mountain"] },
    { owner: "Bo", territories: ["East"] },
  ],
};

test("the sample file and rules give the numbers shown in the README", () => {
  const result = routing(sample, "--rules", sampleRules, "--by", "Territory", "--assign-hours", "24", ...TODAY, "--limit", "4");
  assert.equal(result.code, 0);
  assert.match(result.out, /Leads: 30 \(28 with an owner, 2 with none\)/);
  assert.match(result.out, /^Today: 2026-12-15$/m);
  assert.match(result.out, /"Example territories"\), 4 owners/);
  assert.match(result.out, /Leads with a problem: 8 of 30 \(26\.7%\)/);
  assert.match(result.out, /No owner +2\n/);
  assert.match(result.out, /Territory not in the owner's rules +5\n/);
  assert.match(result.out, /Took over 24 hours to assign +2\n/);
  assert.match(result.out, /28 leads with an owner, 5 owners\. An even split is 5\.6 each\./);
  assert.match(result.out, /Juniper Vale +12 +42\.9% +\+6\.4 \(\+114\.3%\) +2 min/);
  assert.match(result.out, /Pip Larkin +1 +3\.6% +-4\.6 \(-82\.1%\) +2 d 16 h/);
  assert.match(result.out, /West +Juniper Vale +8 +88\.9% +4\.5 +\+3\.5 \(\+77\.8%\)/);
  assert.match(result.out, /26 leads checked, 21 with an owner who covers the territory, 5 without\./);
  assert.match(result.out, /Not checked: leads whose owner is not in the rules: Pip Larkin \(1\)/);
  assert.match(result.out, /Territories that no owner in the rules covers: South \(1\)/);
  assert.match(result.out, /26 leads with both times\nMedian: 2 min\n90th percentile: 18 h 10 min\nLongest: 2 d 16 h/);
  assert.match(result.out, /Could not read: 1 assigned date\./);
  assert.match(result.out, /row 10 +Fernhollow Outfitters \| \(no owner\) \| North\n +No owner, created 7 days ago/);
  assert.match(result.out, /\.\.\.and 4 more flagged rows\./);
  assert.match(result.out, /An even split is a yardstick, not a target\./);
});

test("a lead with no owner is flagged, with the days since it was created", (t) => {
  const { data } = files(
    t,
    HEADER +
      "A,Ada,West,2026-12-10 09:00,2026-12-10 09:05\n" +
      "B,,West,2026-12-05 09:00,\n" + // 10 days
      "C, ,West,2026-12-15 08:00,\n" + // today
      "D,,West,2026-12-20,\n" + // created after today: no count
      "E,,West,not a date,\n" +
      "F,,West,,\n",
  );
  const result = json(data, ...TODAY);
  assert.equal(result.leads, 6);
  assert.equal(result.withOwner, 1);
  assert.equal(result.noOwner, 5);
  assert.equal(result.flagged, 5);
  assert.deepEqual(result.rows.map((row) => row.problems), [["No owner, created 10 days ago"], ["No owner, created today"], ["No owner"], ["No owner"], ["No owner"]]);
  assert.deepEqual(result.problems, [{ problem: "No owner", leads: 5 }]);
  assert.equal(result.couldNotRead.created, 1);
  // One day is written in the singular.
  assert.deepEqual(json(data, "--today", "2026-12-06").rows[0].problems, ["No owner, created 1 day ago"]);
});

test("--unassigned names owner values that mean no owner", (t) => {
  const { data } = files(t, HEADER + "A,Ada,West,,\nB,Unassigned,West,2026-12-14,\nC,LEAD QUEUE,East,,\nD,,East,,\n");
  assert.equal(json(data, ...TODAY).noOwner, 1);
  const result = json(data, ...TODAY, "--unassigned", "unassigned, Lead Queue");
  assert.equal(result.noOwner, 3);
  assert.deepEqual(result.unassignedValues, ["unassigned", "lead queue"]);
  assert.deepEqual(result.rows.map((row) => row.problems[0]), ["No owner (Unassigned), created 1 day ago", "No owner (LEAD QUEUE)", "No owner"]);
  // A queue is not an owner, so it is not in the spread.
  assert.deepEqual(result.spread.rows.map((row) => row.owner), ["Ada"]);
  assert.match(routing(data, ...TODAY, "--unassigned", "Unassigned").out, /No owner means: an empty owner cell, or one of: unassigned/);
  assert.equal(routing(data, "--unassigned", " , ").code, 2);
});

test("the spread is measured against an even split between the owners who hold leads", (t) => {
  const rows = ["Ada", "Ada", "Ada", "Ada", "Ada", "Bo", "Bo", "Cy", ""].map((owner, index) => `Lead ${index},${owner},West,,`);
  const { data } = files(t, HEADER + rows.join("\n") + "\n");
  const result = json(data, ...TODAY);
  assert.equal(result.spread.leads, 8);
  assert.equal(result.spread.owners, 3);
  assert.equal(result.spread.evenSplit, 8 / 3);
  const byOwner = Object.fromEntries(result.spread.rows.map((row) => [row.owner, row]));
  assert.deepEqual(result.spread.rows.map((row) => row.owner), ["Ada", "Bo", "Cy"]);
  assert.equal(byOwner.Ada.leads, 5);
  assert.equal(byOwner.Ada.share, 5 / 8);
  assert.equal(byOwner.Ada.fromEven, 5 - 8 / 3);
  assert.equal(byOwner.Cy.fromEvenShare, (1 - 8 / 3) / (8 / 3));
  // The differences from even always add up to nothing.
  assert.ok(Math.abs(result.spread.rows.reduce((sum, row) => sum + row.fromEven, 0)) < 1e-9);
  const text = routing(data, ...TODAY).out;
  assert.match(text, /8 leads with an owner, 3 owners\. An even split is 2\.7 each\./);
  assert.match(text, /Ada +5 +62\.5% +\+2\.3 \(\+87\.5%\)/);
  assert.match(text, /Bo +2 +25\.0% +-0\.7 \(-25\.0%\)/);
  assert.match(text, /Cy +1 +12\.5% +-1\.7 \(-62\.5%\)/);
  // The time cells are all empty, so there is no time to report.
  assert.match(text, /Time from created to assigned: 0 leads with both times/);
  assert.doesNotMatch(text, /^Median:/m);
});

test("an exactly even split shows zero, and a file with no owner at all has no spread", (t) => {
  const even = files(t, HEADER + "A,Ada,West,,\nB,Bo,West,,\n").data;
  assert.match(routing(even, ...TODAY).out, /Ada +1 +50\.0% +0 \(0\.0%\)/);
  const nobody = files(t, HEADER + "A,,West,,\nB,,West,,\n").data;
  const result = routing(nobody, ...TODAY);
  assert.equal(result.code, 0);
  assert.match(result.out, /Leads: 2 \(0 with an owner, 2 with none\)/);
  assert.doesNotMatch(result.out, /Spread across owners/);
  assert.deepEqual(json(nobody, ...TODAY).spread, { leads: 0, owners: 0, evenSplit: 0, rows: [] });
});

test("spread, signed and duration work on their own", () => {
  const result = spread(
    new Map([
      ["b", 1],
      ["a", 1],
      ["c", 4],
    ]),
  );
  assert.deepEqual(result.rows.map((row) => row.owner), ["c", "a", "b"]);
  assert.equal(result.evenSplit, 2);
  assert.deepEqual(result.rows.map((row) => row.fromEven), [2, -1, -1]);
  assert.deepEqual(spread(new Map()), { leads: 0, owners: 0, evenSplit: 0, rows: [] });
  assert.equal(signed(2.34), "+2.3");
  assert.equal(signed(-0.04), "0");
  assert.equal(signed(0), "0");
  assert.equal(signed(-1234.56), "-1,234.6");
  assert.equal(duration(null), "n/a");
  assert.equal(duration(1.5), "1.5 min");
  assert.equal(duration(59.4), "59 min");
  assert.equal(duration(60), "1 h 0 min");
  assert.equal(duration(3 * 1440 + 125), "3 d 2 h");
});

test("--by shows the spread inside each value of a column", (t) => {
  const { data } = files(
    t,
    "Company,Owner,Territory,Source\n" + "A,Ada,West,Web\nB,Ada,West,Web\nC,Ada,West,Event\nD,Bo,West,Web\nE,Bo,East,Event\nF,Bo,,Web\nG,,East,Web\n",
  );
  const result = json(data, ...TODAY, "--by", "Territory", "--by", "source");
  assert.deepEqual(result.spreadWithin.map((entry) => entry.column), ["Territory", "Source"]);
  const territory = result.spreadWithin[0].groups;
  assert.deepEqual(territory.map((group) => [group.value, group.leads, group.owners, group.evenSplit]), [["West", 4, 2, 2], ["(empty)", 1, 1, 1], ["East", 1, 1, 1]]);
  assert.deepEqual(territory[0].rows.map((row) => [row.owner, row.leads, row.fromEven]), [["Ada", 3, 1], ["Bo", 1, -1]]);
  // The lead with no owner is in no group.
  assert.equal(result.spreadWithin[1].groups.reduce((sum, group) => sum + group.leads, 0), 6);
  const text = routing(data, ...TODAY, "--by", "Territory").out;
  assert.match(text, /Spread inside each Territory\. The even split is between the owners who hold leads there\./);
  assert.match(text, /West +Ada +3 +75\.0% +2 +\+1 \(\+50\.0%\)\n +Bo +1 +25\.0% +2 +-1 \(-50\.0%\)/);
  assert.match(text, /\(empty\) +Bo +1 +100\.0% +1 +0 \(0\.0%\)/);
  assert.match(routing(data, "--by", "Nope").err, /--by: there is no column called Nope\. The columns are: Company, Owner, Territory, Source\./);
  assert.match(routing(data, "--by", "1", "--by", "2", "--by", "3", "--by", "4").err, /--by can be given up to 3 times/);
});

test("a long --by breakdown is cut short on screen and whole in JSON", (t) => {
  const rows = Array.from({ length: 60 }, (_, index) => `Lead ${index},Owner ${index % 2},Zone ${String(index).padStart(2, "0")}`);
  const { data } = files(t, "Company,Owner,Territory\n" + rows.join("\n") + "\n");
  assert.match(routing(data, ...TODAY, "--by", "Territory").out, /\.\.\.and 20 more values\. Use --json to see them all\./);
  assert.equal(json(data, ...TODAY, "--by", "Territory").spreadWithin[0].groups.length, 60);
});

test("with rules, a lead with an owner outside its territory is flagged", (t) => {
  const { data, rules } = files(
    t,
    HEADER +
      "A,Ada,West,,\n" + // match
      "B,ada,MOUNTAIN,,\n" + // match in any letter case
      "C,Ada,East,,\n" + // Bo's
      "D,Bo,West,,\n" + // Ada's
      "E,Bo,South,,\n" + // nobody's
      "F,Bo,,,\n" + // no territory
      "G,Cy,West,,\n" + // not in the rules
      "H,Cy,East,,\n" +
      "I,,East,,\n", // no owner: not a territory problem
    RULES,
  );
  const result = json(data, "--rules", rules, ...TODAY);
  assert.deepEqual(result.rules, { file: rules, name: "", owners: 2 });
  assert.deepEqual(result.territory, {
    checked: 5,
    matched: 2,
    mismatched: 3,
    noTerritory: 1,
    ownersNotInRules: [{ value: "Cy", leads: 2 }],
    territoriesNoOwnerCovers: [{ value: "South", leads: 1 }],
    byOwner: [
      { owner: "Bo", checked: 2, outside: 2 },
      { owner: "Ada", checked: 3, outside: 1 },
    ],
  });
  const byName = Object.fromEntries(result.rows.map((row) => [row.name, row.problems]));
  assert.deepEqual(byName, {
    C: ["Territory East is not in the rules for Ada (West, Mountain). The rules give it to Bo"],
    D: ["Territory West is not in the rules for Bo (East). The rules give it to Ada"],
    E: ["Territory South is not in the rules for Bo (East). No owner in the rules covers it"],
    I: ["No owner"],
  });
  assert.deepEqual(result.problems, [
    { problem: "No owner", leads: 1 },
    { problem: "Territory not in the owner's rules", leads: 3 },
  ]);
  const text = routing(data, "--rules", rules, ...TODAY).out;
  assert.match(text, /5 leads checked, 2 with an owner who covers the territory, 3 without\./);
  assert.match(text, /Bo +2 +2 \(100\.0%\)\nAda +3 +1 \(33\.3%\)/);
  assert.match(text, /Not checked: 1 lead with no territory value\./);
  assert.match(text, /Not checked: leads whose owner is not in the rules: Cy \(2\)/);
});

test("without rules the territory check does not run and says so, and rules need a territory column", (t) => {
  const { data, rules } = files(t, "Company,Owner\nA,Ada\nB,Bo\n", RULES);
  const plainRun = routing(data, ...TODAY);
  assert.equal(plainRun.code, 0);
  assert.match(plainRun.out, /Not checked: territory against owner\. No rules file was given\. Pass one with --rules\./);
  assert.equal(json(data, ...TODAY).territory, null);
  const refused = routing(data, "--rules", rules);
  assert.equal(refused.code, 2);
  assert.match(refused.err, /--rules needs a territory column\. The columns are: Company, Owner\. Name it with --territory\./);
  assert.equal(routing(data, "--rules", rules, "--territory", "Company", ...TODAY).code, 0);
  assert.match(routing(data, "--rules", path.join(path.dirname(rules), "nope.json")).err, /Cannot find/);
});

test("rules can be a CSV of owner and territory pairs", (t) => {
  const leads = HEADER + "A,Ada,West,,\nB,Ada,East,,\nC,Bo,East,,\nD,Bo,North,,\nE,Bo,West,,\n";
  const asCsv = files(t, leads, "Owner,Territory,Note\nAda,West,first\nada,Mountain,second\nBo,East; North,\nBo,east,again\n", "rules.csv");
  const result = json(asCsv.data, "--rules", asCsv.rules, ...TODAY);
  assert.equal(result.rules.owners, 2);
  assert.equal(result.territory.matched, 3);
  assert.equal(result.territory.mismatched, 2);
  assert.deepEqual(result.rows.map((row) => row.problems[0]), [
    "Territory East is not in the rules for Ada (West, Mountain). The rules give it to Bo",
    "Territory West is not in the rules for Bo (East, North). The rules give it to Ada",
  ]);
  // A semicolon file works too, and so does a file with no .csv or .json at the end.
  const semicolons = files(t, leads, "Region;Rep\r\nWest;Ada\r\nEast;Bo\r\n", "rules.txt");
  assert.equal(json(semicolons.data, "--rules", semicolons.rules, ...TODAY).territory.mismatched, 3);
  const noExtension = files(t, leads, "  " + JSON.stringify(RULES), "rules");
  assert.equal(json(noExtension.data, "--rules", noExtension.rules, ...TODAY).territory.mismatched, 3);
});

test("a rules CSV that cannot be read as pairs is refused with the reason", (t) => {
  const leads = HEADER + "A,Ada,West,,\n";
  const refuse = (rules, pattern) => {
    const made = files(t, leads, rules, "rules.csv");
    const result = routing(made.data, "--rules", made.rules, ...TODAY);
    assert.equal(result.code, 2, rules);
    assert.match(result.err, pattern);
    assert.equal(result.out, "");
  };
  refuse("Name,Zone\nAda,West\n", /A rules CSV needs a column called Owner and a column called Territory\./);
  refuse("Owner,Territory\n,West\n", /Row 2 owner must be text\./);
  refuse("Owner,Territory\nAda,West\nBo, ; \n", /Row 3 has no territory\./);
  refuse("Owner,Territory\n", /has a header row but no records/);
  refuse("", /is empty/);
  refuse(`Owner,Territory\nAda,${"x".repeat(201)}\n`, /Row 2 territory is too long\. The limit is 200 characters\./);
  const table = csv.parse("Owner,Territory\nAda,West\n");
  assert.equal(rulesFromTable(table).ok, true);
});

test("JSON rules are checked strictly", () => {
  const good = parseRules(JSON.stringify({ name: "Team", notes: "who set these", owners: [{ owner: " Ada ", territories: ["West", 12, "west"] }] }));
  assert.equal(good.ok, true);
  assert.equal(good.rules.name, "Team");
  // The owner is trimmed, a number is read as text, and a repeat is dropped.
  assert.deepEqual(good.rules.owners.get("ada").territories, ["West", "12"]);
  assert.deepEqual(good.rules.covers.get("west"), ["Ada"]);
  assert.deepEqual(TOP_KEYS, ["name", "notes", "owners"]);
  assert.deepEqual(OWNER_KEYS, ["owner", "territories"]);
  const bad = [
    ["{", /not valid JSON/],
    ["[]", /must be an object with "owners"/],
    ['"text"', /must be an object/],
    ["null", /must be an object/],
    ["{}", /"owners" must be a list with at least one owner/],
    ['{"owners": []}', /at least one owner/],
    ['{"owners": {}}', /"owners" must be a list/],
    ['{"owners": ["Ada"]}', /Owner 1 must be an object/],
    ['{"owners": [{"territories": ["West"]}]}', /Owner 1 "owner" must be text/],
    ['{"owners": [{"owner": 7, "territories": ["West"]}]}', /Owner 1 "owner" must be text/],
    ['{"owners": [{"owner": " ", "territories": ["West"]}]}', /Owner 1 "owner" must be text/],
    ['{"owners": [{"owner": "Ada"}]}', /Owner 1 "territories" must be a list with at least one territory/],
    ['{"owners": [{"owner": "Ada", "territories": "West"}]}', /"territories" must be a list/],
    ['{"owners": [{"owner": "Ada", "territories": []}]}', /at least one territory/],
    ['{"owners": [{"owner": "Ada", "territories": [null]}]}', /Owner 1 "territories" must be text/],
    ['{"owners": [{"owner": "Ada", "territories": [["West"]]}]}', /"territories" must be text/],
    ['{"owners": [{"owner": "Ada", "territories": ["West"]}, {"owner": "ADA", "territories": ["East"]}]}', /Two entries are for the owner "ADA"/],
    ['{"owners": [{"owner": "Ada", "territories": ["West"], "weight": 2}]}', /Owner 1 has a key that is not allowed: "weight"\. Allowed: owner, territories\./],
    ['{"owners": [{"owner": "Ada", "territories": ["West"]}], "default": "Bo"}', /The rules file has a key that is not allowed: "default"\. Allowed: name, notes, owners\./],
    ['{"name": 5, "owners": [{"owner": "Ada", "territories": ["West"]}]}', /"name" must be text/],
    [JSON.stringify({ owners: [{ owner: "x".repeat(201), territories: ["West"] }] }), /"owner" is too long\. The limit is 200 characters\./],
    [JSON.stringify({ notes: "x".repeat(2001), owners: [{ owner: "Ada", territories: ["West"] }] }), /"notes" is too long\. The limit is 2000 characters\./],
    [JSON.stringify({ owners: [{ owner: "Ada", territories: Array.from({ length: 501 }, (_, index) => "T" + index) }] }), /may hold at most 500 territories/],
    [JSON.stringify({ owners: Array.from({ length: 2001 }, (_, index) => ({ owner: "O" + index, territories: ["a"] })) }), /too large|at most 2,000 owners/],
    ["x".repeat(70000), /too large\. The limit is 64 KB/],
  ];
  bad.forEach(([source, pattern]) => {
    const result = parseRules(source);
    assert.equal(result.ok, false, source.slice(0, 80));
    assert.match(result.message, pattern, source.slice(0, 80));
  });
  assert.equal(parseRules(5).ok, false);
});

test("the time from created to assigned is measured for leads with both times", (t) => {
  const { data } = files(
    t,
    HEADER +
      "A,Ada,West,2026-12-07 09:00,2026-12-07 09:10\n" + // 10 min
      "B,Ada,West,2026-12-07 09:00,2026-12-07 09:30\n" + // 30 min
      "C,Bo,West,2026-12-07 09:00,2026-12-07 11:00\n" + // 2 h
      "D,Bo,West,12/7/2026 9:00 AM,12/9/2026 9:00 AM\n" + // 2 d
      "E,Bo,West,2026-12-07 09:00,2026-12-07 08:00\n" + // backwards
      "F,Bo,West,2026-12-07T09:00:00Z,2026-12-07 09:05\n" + // one names a zone
      "G,Bo,West,2026-12-07T09:00:00+02:00,2026-12-07T08:30:00Z\n" + // 90 min once on one clock
      "H,Bo,West,2026-12-07 09:00,\n" + // an owner, no assigned time
      "I,Bo,West,2026-12-07 09:00,tomorrow\n" + // unreadable
      "J,Bo,West,2026-12-07,2026-12-08\n" + // dates only: 1 d
      "K,,West,2026-12-07 09:00,\n", // no owner
  );
  const result = json(data, ...TODAY);
  assert.deepEqual(result.timeToAssign, {
    leads: 6,
    medianMinutes: 105,
    p90Minutes: 2880,
    longestMinutes: 2880,
    ownedWithNoAssignedDate: 1,
    mixedZone: 1,
    assignedBeforeCreated: 1,
    dateOnly: 1,
  });
  assert.deepEqual(result.couldNotRead, { created: 0, assigned: 1 });
  const byOwner = Object.fromEntries(result.spread.rows.map((row) => [row.owner, row.medianMinutesToAssign]));
  assert.deepEqual(byOwner, { Ada: 20, Bo: 780 });
  // Nothing is flagged as slow until a limit is given.
  assert.equal(result.flagged, 1);
  const text = routing(data, ...TODAY).out;
  assert.match(text, /Time from created to assigned: 6 leads with both times\nMedian: 1 h 45 min\n90th percentile: 2 d 0 h\nLongest: 2 d 0 h/);
  assert.match(text, /Left out of the times: 1 lead has an owner and no assigned time, 1 where only one of the two times names a time zone, 1 where the assigned time is before the created time\./);
  assert.match(text, /Note: 1 lead has a date with no time of day, read as midnight\. Their times are rough\./);
  assert.match(text, /Not flagged: slow assignment\. Pass --assign-hours to set a limit\./);
  assert.match(text, /Could not read: 1 assigned date\. Those cells were not used\./);
  assert.match(text, /Ada +2 +20\.0% .* 20 min/);
});

test("--assign-hours flags leads that took longer, and needs both time columns", (t) => {
  const { data } = files(
    t,
    HEADER + "A,Ada,West,2026-12-07 09:00,2026-12-07 11:00\n" + "B,Ada,West,2026-12-07 09:00,2026-12-07 11:01\n" + "C,Ada,West,2026-12-07 09:00,2026-12-10 10:00\n" + "D,Ada,West,2026-12-07 09:00,\n",
  );
  const result = json(data, ...TODAY, "--assign-hours", "2");
  assert.equal(result.assignHours, 2);
  // Exactly two hours is not over two hours.
  assert.deepEqual(result.rows.map((row) => [row.name, row.problems]), [["B", ["Took 2 h 1 min to assign"]], ["C", ["Took 3 d 1 h to assign"]]]);
  assert.deepEqual(result.problems[1], { problem: "Took over 2 hours to assign", leads: 2 });
  assert.match(routing(data, ...TODAY, "--assign-hours", "1").out, /Took over 1 hour to assign +3/);
  ["0", "1.5", "-2", "soon", ""].forEach((value) => assert.equal(routing(data, ...TODAY, "--assign-hours", value).code, 2, value));
  const noTimes = files(t, "Company,Owner\nA,Ada\n").data;
  assert.match(routing(noTimes, "--assign-hours", "4").err, /--assign-hours needs a created column and an assigned column/);
  assert.match(routing(noTimes, ...TODAY).out, /Not checked: time from created to assigned\. No created column was found\./);
  assert.match(routing(data, ...TODAY, "--assigned", "none").out, /Not checked: time from created to assigned\. No assigned column was found\./);
});

test("--today changes the answer, must be a real date, and is only shown when it is used", (t) => {
  const { data } = files(t, HEADER + "A,,West,2026-12-01,\n");
  assert.deepEqual(json(data, "--today", "2026-12-15").rows[0].problems, ["No owner, created 14 days ago"]);
  assert.deepEqual(json(data, "--today", "2027-12-01").rows[0].problems, ["No owner, created 365 days ago"]);
  assert.equal(json(data, "--today", "2026-12-15").today, "2026-12-15");
  ["12/15/2026", "2026-02-30", "today", "2026-12-15 10:00", ""].forEach((value) => {
    const result = routing(data, "--today", value);
    assert.equal(result.code, 2, value);
    assert.match(result.err, /--today must be a date written as YYYY-MM-DD/);
  });
  const fromMachine = routing(data);
  assert.equal(fromMachine.code, 0);
  assert.match(fromMachine.out, /Today: \d{4}-\d{2}-\d{2} \(this machine's date\. Pass --today to fix it\.\)/);
  // With no created column there is no day to count from, so no date is shown.
  const noDates = files(t, "Company,Owner\nA,\nB,Ada\n").data;
  const quiet = routing(noDates);
  assert.equal(quiet.code, 0);
  assert.doesNotMatch(quiet.out, /Today:|machine/);
  assert.equal(json(noDates).today, null);
  assert.equal(routing(noDates).out, routing(noDates, "--today", "2031-01-01").out);
});

test("--day-first changes how 3/4/2026 is read", (t) => {
  const { data } = files(t, HEADER + "A,,West,3/4/2026,\n");
  assert.deepEqual(json(data, "--today", "2026-04-05").rows[0].problems, ["No owner, created 32 days ago"]);
  assert.deepEqual(json(data, "--today", "2026-04-05", "--day-first").rows[0].problems, ["No owner, created 2 days ago"]);
});

test("columns are guessed from whole header names and can be named or turned off", (t) => {
  const { data } = files(t, "Lead Name,Owner Email,Rep,Region Notes,Sales Region,Date Created,Routed At\nA,x@y.example,Ada,n/a,West,2026-12-01 09:00,2026-12-01 09:30\nB,,,n/a,West,2026-12-01 09:00,\n");
  const guessed = json(data, ...TODAY);
  // "Owner Email" and "Region Notes" only contain a known word, so they are not taken.
  assert.deepEqual(guessed.columns, { owner: "Rep", territory: "Sales Region", created: "Date Created", assigned: "Routed At", name: "Lead Name" });
  assert.equal(guessed.noOwner, 1);
  const named = json(data, ...TODAY, "--owner", "owner email", "--name", "3", "--created", "none", "--territory", "none");
  assert.deepEqual(named.columns, { owner: "Owner Email", territory: null, created: null, assigned: "Routed At", name: "Rep" });
  assert.deepEqual(named.rows, [{ row: 3, name: "", owner: "", territory: "", problems: ["No owner"] }]);
  assert.equal(named.timeToAssign, null);
  assert.match(routing(data, ...TODAY).out, /Columns used: Rep \(owner\), Sales Region \(territory\), Date Created \(created\), Routed At \(assigned\), Lead Name \(name\)/);
  const missing = routing(data, "--owner", "Nobody");
  assert.equal(missing.code, 2);
  assert.match(missing.err, /--owner: there is no column called Nobody\. The columns are: Lead Name, Owner Email/);
});

test("a file with no owner column is refused with the list of columns", (t) => {
  const { data } = files(t, "Alpha,Beta\n1,2\n");
  const result = routing(data, ...TODAY);
  assert.equal(result.code, 2);
  assert.match(result.err, /Could not tell which column holds the owner\. The columns are: Alpha, Beta\. Name it with --owner\./);
  assert.equal(result.out, "");
  assert.equal(routing(data, ...TODAY, "--owner", "none").code, 2);
  assert.equal(routing(data, ...TODAY, "--owner", "2").code, 0);
});

test("owners named after built-in object properties are counted like any other", (t) => {
  const { data, rules } = files(
    t,
    HEADER + "A,__proto__,constructor,,\nB,constructor,toString,,\nC,toString,__proto__,,\nD,hasOwnProperty,valueOf,,\nE,__proto__,valueOf,,\n",
    { owners: [{ owner: "__proto__", territories: ["constructor"] }, { owner: "constructor", territories: ["__proto__"] }, { owner: "toString", territories: ["__proto__", "valueOf"] }] },
  );
  const result = json(data, "--rules", rules, ...TODAY, "--by", "Territory", "--unassigned", "hasOwnProperty");
  assert.deepEqual(result.spread.rows.map((row) => [row.owner, row.leads]), [["__proto__", 2], ["constructor", 1], ["toString", 1]]);
  assert.equal(result.noOwner, 1);
  assert.equal(result.territory.checked, 4);
  assert.equal(result.territory.mismatched, 2);
  assert.deepEqual(result.territory.territoriesNoOwnerCovers, [{ value: "toString", leads: 1 }]);
  assert.deepEqual(result.spreadWithin[0].groups.map((group) => group.value).sort(), ["__proto__", "constructor", "toString", "valueOf"]);
  assert.deepEqual(Object.keys(Object.prototype), []);
});

test("--out saves the flagged rows with a Problems column and leaves the inputs alone", (t) => {
  const dir = tempDir(t);
  const input = path.join(dir, "in.csv");
  const rules = path.join(dir, "rules.json");
  fs.copyFileSync(sample, input);
  fs.copyFileSync(sampleRules, rules);
  const before = fs.readFileSync(input);
  const rulesBefore = fs.readFileSync(rules);
  const out = path.join(dir, "flagged.csv");
  const result = routing(input, "--rules", rules, "--assign-hours", "24", ...TODAY, "--out", out);
  assert.equal(result.code, 0);
  assert.match(result.out, /Saved 8 flagged rows to /);
  const saved = csv.parse(fs.readFileSync(out, "utf8"));
  assert.equal(saved.headers[0], "Row");
  assert.equal(saved.headers[saved.headers.length - 1], "Problems");
  assert.equal(saved.headers.length, 9);
  assert.equal(saved.rows.length, 8);
  // The saved rows are in file order.
  assert.deepEqual(saved.rows.map((row) => Number(row[0])), saved.rows.map((row) => Number(row[0])).sort((a, b) => a - b));
  const quillfeather = saved.rows.find((row) => row[1] === "L-6016");
  assert.equal(quillfeather[0], "17");
  assert.equal(quillfeather[8], "Territory West is not in the rules for Otto Fenwick (Central). The rules give it to Juniper Vale; Took 1 d 10 h to assign");
  assert.ok(fs.readFileSync(input).equals(before));
  assert.ok(fs.readFileSync(rules).equals(rulesBefore));
  assert.match(routing(input, ...TODAY, "--out", out).err, /already exists\. Use --force/);
  assert.match(routing(input, "--rules", rules, ...TODAY, "--out", rules, "--force").err, /is a file being read/);
  assert.match(routing(input, "--rules", rules, ...TODAY, "--out", input, "--force").err, /is a file being read/);
  assert.equal(routing(input, ...TODAY, "--out", out, "--force").code, 0);
  assert.equal(csv.parse(fs.readFileSync(out, "utf8")).rows.length, 2);
  assert.equal(JSON.parse(routing(input, ...TODAY, "--out", out, "--force", "--json").out).saved, out);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["flagged.csv", "in.csv", "rules.json"]);
});

test("--limit sets how many rows are printed, and more than 20 owners are cut short", (t) => {
  const args = [sample, "--rules", sampleRules, ...TODAY];
  const two = routing(...args, "--limit", "2").out;
  assert.equal((two.match(/^ {2}row /gm) || []).length, 2);
  assert.match(two, /\.\.\.and 5 more flagged rows\./);
  assert.doesNotMatch(routing(...args, "--limit", "0").out, /Flagged rows/);
  assert.equal(routing(sample, "--limit", "-1").code, 2);
  const rows = Array.from({ length: 25 }, (_, index) => `Lead ${index},Owner ${String(index).padStart(2, "0")},West,,`);
  assert.match(routing(files(t, HEADER + rows.join("\n") + "\n").data, ...TODAY).out, /\.\.\.and 5 more owners\./);
});

test("the report never calls a split unfair or an owner slow", () => {
  const text = routing(sample, "--rules", sampleRules, "--by", "Territory", "--by", "Source", "--assign-hours", "1", ...TODAY, "--limit", "50").out;
  assert.doesNotMatch(text, /unfair|should|underperform|lazy|too many|too few|overloaded|best|worst/i);
  assert.match(text, /An even split is a yardstick, not a target\. Routing is often weighted on purpose\./);
});

test("help, unknown options and missing files", () => {
  const help = routing("--help");
  assert.equal(help.code, 0);
  assert.match(help.out, /--today YYYY-MM-DD/);
  assert.match(help.out, /An even split is a yardstick, not a target\./);
  assert.match(help.out, /Exit codes: 0 done, 2 could not run\./);
  assert.equal(routing().code, 2);
  assert.match(routing(sample, "--nope").err, /Unknown option --nope/);
  assert.match(routing("missing.csv").err, /Cannot find missing\.csv/);
  assert.match(routing(sample, sample).err, /Give one input file/);
  assert.match(routing(sample, "--out", "--force").err, /--out needs a value, but --force is an option/);
  assert.match(routing(sample, "--rules").err, /--rules needs a value/);
  assert.match(routing(sample, "--rules", sampleRules, "--rules", sampleRules).err, /--rules was given twice/);
});

test("runs from the command line with exit codes 0 and 2", () => {
  const good = spawnSync(process.execPath, [script, sample, "--rules", sampleRules, "--today", "2026-12-15", "--limit", "1"], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.match(good.stdout, /Leads with a problem: 7 of 30/);
  assert.equal(good.stderr, "");
  const bad = spawnSync(process.execPath, [script, "no-such-file.csv"], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.match(bad.stderr, /Cannot find/);
  const help = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^routing\.js:/);
});
