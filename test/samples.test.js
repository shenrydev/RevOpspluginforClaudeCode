// The bundled scripts and the bundled server really run on the sample folder,
// and give the numbers the README promises.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawn } = require("node:child_process");
const h = require("./helpers.js");

const tools = require("../server/lib/tools.js");
const { openRoot } = require("../server/lib/files.js");

const sampleDir = path.join(h.root, "sample");
const sample = (name) => path.join(sampleDir, name);
const readme = h.read("README.md");
const TODAY = "2026-12-15";
const STAGES = ["Qualification", "Discovery", "Proposal", "Negotiation", "Closed Won"];
const skillSample = (skill, name) => path.join(h.root, "skills", skill, "sample", name);
// The numbers the coverage, reverse funnel and scorecard checks are tried with, in the README and here.
const COVERAGE = { file: "open-deals.csv", target: 1000000, closed_won: 380000, win_rate: 25, cycle_days: 40, as_of: "2027-02-15", period_end: "2027-03-31", average_deal: 35000 };
const STAGE_RATES = ["Discovery=10", "Qualified=15", "Proposal=25", "Negotiation=45", "Contract sent=70"];
const REVERSE = { target: 500000, deal_size: 18000, stages: ["Lead", "Qualified lead", "Meeting", "Opportunity", "Closed won"], rates: [25, 40, 50, 22] };
const ANSWERS = require("../server/lib/questions.js").EXAMPLE;
// The plan and the numbers the two calculators are tried with: the sample file of each skill, given to the tool as its arguments.
const PLAN = h.readJson("skills/sales-capacity/sample/capacity-plan.json");
const NUMBERS = h.readJson("skills/cac-payback-ltv/sample/unit-economics.json");

function call(name, args) {
  const logged = [];
  const outcome = tools.call(tools.find(name), openRoot(sampleDir), args, (line) => logged.push(line));
  assert.notEqual(outcome.isError, true, outcome.text);
  assert.deepEqual(logged, []);
  return outcome.text;
}

// Runs something with the clock moved a year on, to show the answer does not depend on the day.
function onAnotherDay(work) {
  const RealDate = Date;
  const shift = 365 * 24 * 60 * 60 * 1000;
  global.Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + shift);
      else super(...args);
    }
    static now() {
      return RealDate.now() + shift;
    }
  };
  try {
    return work();
  } finally {
    global.Date = RealDate;
  }
}

test("the fifteen skill scripts give stable numbers on the sample folder", () => {
  const runs = {
    "pipeline-hygiene": [[sample("opportunities.csv"), "--today", TODAY], [/Deals: 18 \(15 open, 3 closed\)/, /Open deals with a problem: 8 of 15 \(53\.3%\)/, /Amount on those deals: 142,500 of 317,750\.5 open/]],
    "forecast-check": [[sample("forecast.csv"), "--today", TODAY, "--period-end", "2026-12-31"], [/Deals: 22 \(20 open, 2 closed\)/, /Commit deals with a problem: 5 of 9 \(55\.6%\)/, /Best case deals with a problem: 3 of 6 \(50\.0%\)/]],
    "speed-to-lead-audit": [[sample("leads.csv"), "--by", "Owner"], [/Leads: 28/, /Answered: 24 of 27 \(88\.9%\)/, /Median response: 31 min/, /Within 5 minutes: 10 of 27 leads \(37\.0%\)/]],
    "lead-routing-audit": [[sample("routed-leads.csv"), "--rules", sample("routing-rules.json"), "--today", TODAY], [/Leads: 30 \(27 with an owner, 3 with none\)/, /Leads with a problem: 9 of 30 \(30\.0%\)/, /Not checked: leads whose owner is not in the rules: Lead Queue \(1\), Pia Hollis \(1\)/]],
    "icp-scoring": [[sample("accounts.csv"), "--rubric", sample("rubric.json")], [/Accounts: 16/, /A +80 or more +5 +31\.3%/, /Scores: lowest -10, median 57\.5, highest 100/]],
    "territory-balance": [[sample("territory-accounts.csv"), "--value", "Employees", "--value", "Pipeline"], [/Accounts: 25 \(23 with an owner, 2 with none\)/, /Most to fewest: 9 to 1/]],
    "win-loss-summary": [[sample("closed-deals.csv"), "--today", TODAY, "--by", "Source"], [/Deals: 42 \(18 won, 20 lost, 2 not closed, 2 left out\)/, /Win rate by deals: 47\.4% \(18 won of 38 closed\)/]],
    "utm-audit": [[sample("links.csv")], [/Links: 17/, /Links with a problem: 12 of 17 \(70\.6%\)/]],
    "funnel-conversion": [[sample("deal-history.csv"), "--stages", "Qualification,Discovery,Proposal,Negotiation"], [/Records: 48 \(14 open, 20 won, 14 lost, 0 left out\)/, /Qualification to won: 41\.7% \(20 won of 48 that reached Qualification\)/]],
    "sales-cycle-length": [[sample("deal-history.csv"), "--by", "Segment"], [/Deals: 48 \(31 counted, 2 flagged, 1 left out, 14 not closed\)/, /Won +18 +45\.5 +172 +20 +182/, /Close date before created date: 2 rows/]],
    "pipeline-coverage": [
      [sample("open-deals.csv"), "--target", "1000000", "--closed-won", "380000", "--win-rate", "25", "--cycle-days", "40", "--avg-deal", "35000", "--period-end", "2027-03-31", "--today", "2027-02-15", "--stage-rates", STAGE_RATES.join(",")],
      [/Rows: 40 \(40 open deals, 0 left out as closed, 0 skipped\)/, /Short by 221,950\. You need 26 more deals created by 2027-02-19\./, /Coverage you have \(usable pipeline \/ gap\) +2\.0x/, /Coverage you need \(1 \/ win rate\) +4\.0x at a 25% win rate/],
    ],
    "reverse-funnel": [
      [skillSample("reverse-funnel", "funnel.csv"), "--target", "500000", "--deal-size", "18000", "--start", "2027-01-01", "--reps", "4", "--today", "2026-12-28"],
      [/Deals needed: 28\./, /Lead +25% +2,526 /, /Full cycle: 96 days from Lead to Closed won/, /Warnings: 3/],
    ],
    "gtm-systems-scorecard": [[skillSample("gtm-systems-scorecard", "answers.csv"), "--company", "Larkspur Freight"], [/Questions answered: 30 of 30 \(2 not sure, 1 does not apply\)/, /Overall score: 39%, Ad hoc \(34 of 87 points\)/, /Gaps: 19\./]],
    "sales-capacity": [[skillSample("sales-capacity", "capacity-plan.json")], [/^Answer: Short by \$1,067,281\. You need 3 more hires starting in Mar 2027 \(2\.64 before rounding up\)\.$/m, /^Expected bookings: \$5,732,719$/m, /^ {2}Hire 3: May 2027$/m]],
    "cac-payback-ltv": [[skillSample("cac-payback-ltv", "unit-economics.json")], [/^Answer: CAC \$4,500\. Paid back in 11\.3 months on gross margin\. Lifetime value \$12,111, 2\.7x CAC\.$/m, /Break-even month on the curve +Month 13 /, /Left out: Brand and events \(\$60,000\)\. With every line counted, CAC would be \$5,000\./]],
  };
  assert.deepEqual(Object.keys(runs).sort(), Object.keys(h.SCRIPTS).sort());
  Object.entries(runs).forEach(([name, [argv, expected]]) => {
    const first = h.runScript(name, argv);
    assert.equal(first.code, 0, `${name}: ${first.err}`);
    expected.forEach((pattern) => assert.match(first.out, pattern, name));
    assert.doesNotMatch(first.out, /this machine's date/, name);
    assert.equal(onAnotherDay(() => h.runScript(name, argv)).out, first.out, `${name} gives a different answer on another day`);
    // The same numbers as JSON, so an agent can read them exactly.
    const asJson = h.runScript(name, argv.concat("--json"));
    assert.equal(asJson.code, 0, name);
    assert.equal(typeof JSON.parse(asJson.out), "object", name);
  });
});

test("a script writes nothing unless asked: the sample folder is unchanged after every run", () => {
  const before = h.filesUnder("sample");
  Object.keys(h.SCRIPTS).forEach((name) => h.runScript(name, ["--help"]));
  assert.deepEqual(h.filesUnder("sample"), before);
  assert.equal(before.length, 14);
});

test("the eighteen tools give stable numbers on the sample folder", () => {
  const listed = call("list_files", {});
  assert.match(listed, /Data files: 12 \(\.csv, \.tsv and \.txt\)/);
  ["accounts.csv", "closed-deals.csv", "contacts.csv", "crm-accounts.csv", "deal-history.csv", "forecast.csv", "leads.csv", "links.csv", "open-deals.csv", "opportunities.csv", "routed-leads.csv", "territory-accounts.csv"].forEach((name) => assert.ok(listed.includes(name), name));
  assert.ok(!listed.includes("rubric.json"));

  const preview = call("preview_file", { file: "opportunities.csv", rows: 2 });
  assert.match(preview, /Rows: 18 \(not counting the header row\)/);
  assert.match(preview, /Columns: 10, separated by comma/);

  const pipeline = call("pipeline_hygiene", { file: "opportunities.csv", today: TODAY });
  assert.match(pipeline, /Deals: 18 \(15 open, 3 closed\)/);
  assert.match(pipeline, /Open deals with a problem: 8 of 15 \(53\.3%\)/);

  const speed = call("speed_to_lead", { file: "leads.csv", group_by: ["Owner"] });
  assert.match(speed, /Answered: 24 of 27 \(88\.9%\)/);
  assert.match(speed, /Median response: 31 min/);
  assert.match(speed, /Within 5 minutes: 10 of 27 leads \(37\.0%\)/);

  const scores = call("score_accounts", { file: "accounts.csv", rubric: "rubric.json" });
  assert.match(scores, /Accounts: 16/);
  assert.match(scores, /Scores: lowest -10, median 57\.5, highest 100/);

  const utms = call("audit_utms", { file: "links.csv" });
  assert.match(utms, /Links with a problem: 12 of 17 \(70\.6%\)/);
  assert.match(utms, /None was opened/);

  const duplicates = call("find_duplicates", { file: "crm-accounts.csv" });
  assert.match(duplicates, /Records: 12/);
  assert.match(duplicates, /Duplicate groups: 3 \(2 strong, 1 to review\)/);
  assert.match(duplicates, /Extra records if every group were merged: 3/);

  const routing = call("audit_lead_routing", { file: "routed-leads.csv", rules: "routing-rules.json" });
  assert.match(routing, /Leads with a problem: 12 of 30 \(40\.0%\)/);

  // The script counts 9 of 30 on the same file, because it lists two kinds of lead as not checked.
  // The README and both skills say so.
  assert.ok(readme.includes("On the sample the tool reports 12 of 30 leads and the script 9 of 30."));
  assert.match(h.read("skills/lead-routing-audit/SKILL.md"), /The two do not count the same way/);

  const forecast = call("check_forecast", { file: "forecast.csv", today: TODAY, period_end: "2026-12-31" });
  assert.match(forecast, /Commit and best case deals with a problem: 8 of 15 \(53\.3%\)/);

  const health = call("data_health", { file: "contacts.csv" });
  assert.match(health, /Rows: 20 \(not counting the header row\)/);
  assert.match(health, /Clean cells: 155 of 200 \(77\.5%\)/);

  const explained = call("explain_match", { file: "crm-accounts.csv", row: 4 });
  assert.match(explained, /Group 1\. Strong match\. 2 records, on rows 2, 4\./);
  assert.match(explained, /Same website: copperleaf\.example/);

  const funnel = call("funnel_conversion", { file: "deal-history.csv", stages: STAGES });
  assert.match(funnel, /Records: 48 \(46 placed in the stage order, 2 left out\)/);
  assert.match(funnel, /First stage to last stage: 20 of 46 \(43\.5%\)/);
  assert.match(funnel, /Negotiation +24 +20 +83\.3% +too few to trust/);

  const cycle = call("sales_cycle", { file: "deal-history.csv", segment_column: "Segment" });
  assert.match(cycle, /Deals: 48 \(20 won, 14 lost, 14 neither and not measured\)/);
  assert.match(cycle, /Won +18 +45\.5 +172 +20 +182/);
  assert.match(cycle, /Lost +13 +51 +108 +14 +123/);
  assert.match(cycle, /Close date before the created date: 2 rows \(1 won, 1 lost\), left out\. Rows 17, 20\./);
  assert.match(cycle, /Enterprise +5 +124 +182 +2 +90 +123/);

  const coverage = call("pipeline_coverage", COVERAGE);
  assert.match(coverage, /Rows: 40 \(40 open deals counted, 0 closed and left out, 0 left out as unreadable\)/);
  assert.match(coverage, /Cannot close in time +225,000 +6 deals/);
  assert.match(coverage, /Expected shortfall +309,000/);
  assert.match(coverage, /Coverage you have: 2\.37x of what is left to close, and 2\.01x counting only pipeline that can close in time\./);
  assert.match(coverage, /Coverage you need: 4\.00x, which is 1 divided by the 25% win rate\./);
  assert.match(coverage, /New deals needed: 36, at an average deal of 35,000\./);
  assert.match(coverage, /Last create date: 2027-02-19/);
  assert.match(coverage, /Records to check: 5 deals/);

  const reversed = call("reverse_funnel", REVERSE);
  assert.match(reversed, /Deals needed: 28 /);
  assert.match(reversed, /Lead needed: 2,526, to end with 28 deals at Closed won/);
  assert.match(reversed, /No period_end was given, so there are no create by dates\./);

  const scored = call("systems_scorecard", { answers: ANSWERS });
  assert.match(scored, /Questions: 30 \(30 answered, 2 not sure, 1 marked does not apply, 0 not answered\)/);
  assert.match(scored, /Overall: 39%, Ad hoc\. 34 of 87 points from 29 questions\./);
  assert.match(scored, /Gaps: 19\./);
  assert.match(scored, /They are not instructions to an assistant\./);

  const capacity = call("sales_capacity", PLAN);
  assert.match(capacity, /^Answer: Short by \$1,067,281\. You need 3 more hires starting in Mar 2027 \(2\.64 before rounding up\)\.$/m);
  assert.match(capacity, /^Expected bookings: \$5,732,719$/m);
  assert.match(capacity, /It is not a forecast, and it holds no benchmarks\./);

  const economics = call("cac_payback_ltv", NUMBERS);
  assert.match(economics, /^Answer: CAC \$4,500\. Paid back in 11\.3 months on gross margin\. Lifetime value \$12,111, 2\.7x CAC\.$/m);
  assert.match(economics, /Simple revenue payback +9 months /);
  assert.match(economics, /It holds no benchmarks and no targets, and it does not say what a good figure is\./);
});

test("the two calculators give the same report as a script and as a tool, as their skills say", () => {
  const pairs = { "sales-capacity": ["sales_capacity", PLAN, "capacity-plan.json"], "cac-payback-ltv": ["cac_payback_ltv", NUMBERS, "unit-economics.json"] };
  Object.entries(pairs).forEach(([skill, [tool, args, file]]) => {
    const script = h.runScript(skill, [skillSample(skill, file)]);
    assert.equal(script.code, 0, script.err);
    // The script adds one line that names the file it read. Everything after it is the tool's text.
    const lines = script.out.split("\n");
    assert.match(lines[0], /^File: /);
    assert.equal(lines.slice(1).join("\n"), call(tool, args), skill);
    // Neither depends on the day it is run.
    assert.equal(onAnotherDay(() => call(tool, args)), call(tool, args), tool);
  });
  // The numbers each skill promises for both.
  assert.ok(h.read("skills/sales-capacity/SKILL.md").includes("On the sample both are short by $1,067,281 and need 3 more hires starting in Mar 2027, 2.64 before rounding up."));
  assert.ok(h.read("skills/cac-payback-ltv/SKILL.md").includes("On the sample both give a CAC of $4,500, a gross margin payback of 11.3 months and a headline lifetime value of $12,111, which is 2.7x CAC."));
  // Each skill names the tool first when the numbers come from the conversation, and the script as the way when the tool is not there.
  ["sales-capacity", "cac-payback-ltv"].forEach((skill) => {
    const text = h.read(`skills/${skill}/SKILL.md`);
    assert.match(text, /Use the tool when it is there and the user gives the numbers in the conversation\. Use this script when the tool is not available,/, skill);
  });
});

test("the two calculator tools take the user's own numbers only: a missing one, an unknown key or a file is refused", () => {
  const fails = (name, args, pattern) => {
    const outcome = tools.call(tools.find(name), openRoot(sampleDir), args, () => {});
    assert.equal(outcome.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(outcome.text, pattern);
    assert.equal(outcome.data, null);
  };
  const without = (object, key) => Object.fromEntries(Object.entries(object).filter((pair) => pair[0] !== key));
  ["first_month", "quota", "attainment"].forEach((key) => fails("sales_capacity", without(PLAN, key), new RegExp(`${key} argument is required`)));
  ["spend", "customers", "revenue", "margin", "churn"].forEach((key) => fails("cac_payback_ltv", without(NUMBERS, key), new RegExp(`${key} argument is required`)));
  // Neither takes a path, and a key that is not a number of the plan is refused by name.
  fails("sales_capacity", Object.assign({ file: "contacts.csv" }, PLAN), /file/);
  fails("cac_payback_ltv", Object.assign({ file: "contacts.csv" }, NUMBERS), /file/);
  fails("sales_capacity", Object.assign({ benchmark: 3 }, PLAN), /benchmark/);
  fails("cac_payback_ltv", Object.assign({}, NUMBERS, { spend: [{ name: "Paid media", amount: 100, path: "../README.md" }] }), /path/);
  // A number out of range is refused. It is not bent into one that fits.
  fails("sales_capacity", Object.assign({}, PLAN, { attainment: -5 }), /attainment/);
  fails("cac_payback_ltv", Object.assign({}, NUMBERS, { churn: 250 }), /churn/);
  fails("sales_capacity", Object.assign({}, PLAN, { first_month: "2027-13" }), /The first month of the period must be a month written as YYYY-MM/);
  // With no target there is capacity and no gap, and the tool says so.
  const open = call("sales_capacity", without(PLAN, "target"));
  assert.match(open, /^Expected bookings: \$5,732,719$/m);
  assert.doesNotMatch(open, /Short by|More hires needed/);
  // A name is shown as text and nothing else: an escape sequence in it does not reach the result.
  const named = call("sales_capacity", Object.assign({}, PLAN, { name: "Plan \u001b[31m=cmd" }));
  assert.doesNotMatch(named, /\u001b/);
});

test("the coverage script and tool agree on the sample when the stage rates use the names in the file", () => {
  const tool = call("pipeline_coverage", Object.assign({ stage_rates: STAGE_RATES }, COVERAGE));
  assert.match(tool, /Expected shortfall +221,950/);
  assert.match(tool, /New deals needed: 26, at an average deal of 35,000\./);
  assert.match(tool, /Contract sent +4 +159,000 +159,000 +70% +111,300/);
  // The skill's own sample names the last stage "Contract", and gives the same answer under that name.
  const own = h.runScript("pipeline-coverage", [skillSample("pipeline-coverage", "open-deals.csv"), "--target", "1000000", "--closed-won", "380000", "--win-rate", "25", "--cycle-days", "40", "--avg-deal", "35000", "--period-end", "2027-03-31", "--today", "2027-02-15", "--stage-rates", "Discovery=10,Qualified=15,Proposal=25,Negotiation=45,Contract=70"]);
  assert.equal(own.code, 0, own.err);
  assert.match(own.out, /Short by 221,950\. You need 26 more deals created by 2027-02-19\./);
  // A rate under a name that is not in the file is reported and not used.
  const wrong = call("pipeline_coverage", Object.assign({ stage_rates: ["Contract=70"] }, COVERAGE));
  assert.match(wrong, /stage_rates names 1 stage that is not among the open deals: Contract\./);
  assert.match(wrong, /Expected shortfall +309,000/);
  // The documents say what the two samples call that stage, and the numbers both give.
  const skill = h.read("skills/pipeline-coverage/SKILL.md");
  assert.ok(skill.includes("both are short by 221,950 and need 26 more deals"));
  assert.ok(skill.includes('the last stage is named "Contract sent"'));
  assert.ok(readme.includes('In `sample/open-deals.csv` the last stage is named "Contract sent".'));
  assert.ok(h.read("skills/reverse-funnel/SKILL.md").includes("On the sample both need 28 deals and 2,526 leads."));
});

test("the three newest tools ask for the user's own numbers and say so when one is missing or a file does not fit", () => {
  const fails = (name, args, pattern) => {
    const outcome = tools.call(tools.find(name), openRoot(sampleDir), args, () => {});
    assert.equal(outcome.isError, true, `${name} ${JSON.stringify(args)}`);
    assert.match(outcome.text, pattern);
    assert.equal(outcome.data, null);
  };
  const without = (object, key) => Object.fromEntries(Object.entries(object).filter((pair) => pair[0] !== key));
  // No target, win rate, cycle, date or period end is ever filled in.
  ["target", "win_rate", "cycle_days", "as_of", "period_end"].forEach((key) => fails("pipeline_coverage", without(COVERAGE, key), new RegExp(`${key} argument is required`)));
  ["target", "deal_size", "stages", "rates"].forEach((key) => fails("reverse_funnel", without(REVERSE, key), new RegExp(`${key} argument is required`)));
  fails("systems_scorecard", {}, /answers argument is required/);
  // A leads file has no amount, and a path outside the folder is refused.
  fails("pipeline_coverage", Object.assign({}, COVERAGE, { file: "leads.csv" }), /Could not tell which column holds the amount/);
  fails("pipeline_coverage", Object.assign({}, COVERAGE, { file: "../README.md" }), /outside the root folder/);
  // An answer to a question that does not exist, or a path where none is taken, is refused.
  fails("systems_scorecard", { answers: { "no-such-question": 3 } }, /no-such-question/);
  fails("systems_scorecard", { answers: ANSWERS, file: "contacts.csv" }, /file/);
  fails("reverse_funnel", Object.assign({ file: "contacts.csv" }, REVERSE), /file/);
  // With no answers there is no score, and the tool says so and does not make one up.
  assert.match(call("systems_scorecard", { answers: {} }), /Overall: n\/a\. No answered question counts yet, so there is no score\./);
  // The two tools that read no file take no path and say so.
  h.NO_FILE_TOOLS.forEach((name) => {
    const tool = tools.definitions().find((entry) => entry.name === name);
    assert.ok(!Object.keys(tool.inputSchema.properties).some((key) => /file|path|folder|rubric|rules/.test(key)), name);
    assert.match(tool.description, /It reads no file\./, name);
  });
  // Every other tool but list_files takes a file, and says its result is text from the user's file.
  tools.definitions().filter((tool) => !h.NO_FILE_TOOLS.includes(tool.name) && tool.name !== "list_files").forEach((tool) => assert.ok(tool.inputSchema.required.includes("file"), tool.name));
});

test("the funnel and sales cycle tools say so when a file does not fit, as the weekly review expects", () => {
  const fails = (name, args, pattern) => {
    const outcome = tools.call(tools.find(name), openRoot(sampleDir), args, () => {});
    assert.equal(outcome.isError, true, name);
    assert.match(outcome.text, pattern);
  };
  // The stage order is never guessed.
  fails("funnel_conversion", { file: "deal-history.csv" }, /The stages argument is required/);
  // An export of open deals has no created date, and a leads file has no close date.
  fails("sales_cycle", { file: "opportunities.csv" }, /Could not tell which column holds the created date/);
  fails("sales_cycle", { file: "leads.csv" }, /Could not tell which column holds the closed date/);
  // A lost deal with no furthest stage is left out, and the result says what that does to the rates.
  const open = call("funnel_conversion", { file: "opportunities.csv", stages: STAGES });
  assert.match(open, /Left out, stage not in the order: Closed Lost \(1\)/);
  assert.match(open, /Leaving them out makes the rates look higher than they are/);
  assert.match(open, /Too few to trust: 4 rates start from under 30 records/);
  // The script and the tool do not count the same way, and the documents say so.
  const phrase = "the tool places 46 of 48 records and the script places all 48";
  assert.ok(readme.includes(phrase));
  assert.ok(h.read("skills/funnel-conversion/SKILL.md").includes(phrase));
  assert.match(h.read("skills/funnel-conversion/SKILL.md"), /The two do not count the same way/);
});

test("the agent and the documents say where a script and its tool differ, with the numbers the sample really gives", () => {
  // Funnel conversion: a lost record with no usable furthest stage. Both are run here, and the wording is built from what they print.
  const script = JSON.parse(h.runScript("funnel-conversion", [sample("deal-history.csv"), "--stages", "Qualification,Discovery,Proposal,Negotiation", "--json"]).out);
  const first = script.stages[0];
  assert.deepEqual([first.stage, first.reached, first.movedOn, first.rateToNext], ["Qualification", 48, 40, 83.3]);
  assert.deepEqual(script.lostRecords, { hasLostAtColumn: true, placedByColumn: 12, noStage: 1, stageNotKnown: 1 });
  const tool = tools.call(tools.find("funnel_conversion"), openRoot(sampleDir), { file: "deal-history.csv", stages: STAGES }, () => {});
  const row = tool.data.stages[0];
  assert.deepEqual([row.stage, row.reached, row.wentOn, row.ratePercent], ["Qualification", 46, 40, 87]);
  assert.match(tool.text, /^Qualification +46 +40 +87\.0%/m);
  assert.match(tool.text, /Left out, stage not in the order: Closed Lost \(2\)/);
  // After the first stage the two agree, rate for rate.
  assert.deepEqual(script.stages.slice(1, 4).map((stage) => stage.rateToNext), tool.data.stages.slice(1, 4).map((stage) => stage.ratePercent));
  const funnelLine = `the script reports a first stage rate of ${first.rateToNext.toFixed(1)}% from ${first.reached} records that reached ${first.stage}, and the tool ${row.ratePercent.toFixed(1)}% from ${row.reached} placed records`;
  assert.equal(funnelLine, "the script reports a first stage rate of 83.3% from 48 records that reached Qualification, and the tool 87.0% from 46 placed records");

  // Lead routing: a lead whose owner is not in the rules, or whose territory no rule covers.
  const routedScript = JSON.parse(h.runScript("lead-routing-audit", [sample("routed-leads.csv"), "--rules", sample("routing-rules.json"), "--today", TODAY, "--json"]).out);
  const routedTool = call("audit_lead_routing", { file: "routed-leads.csv", rules: "routing-rules.json" });
  assert.match(routedTool, /Leads with a problem: 12 of 30 \(40\.0%\)/);
  assert.match(h.runScript("lead-routing-audit", [sample("routed-leads.csv"), "--rules", sample("routing-rules.json"), "--today", TODAY]).out, /Leads with a problem: 9 of 30 \(30\.0%\)/);
  assert.equal(typeof routedScript, "object");
  const routingLine = "the tool reports 12 of 30 leads with a problem and the script 9 of 30";

  // The small sample line is drawn at a different size in each.
  assert.equal(script.minSample, 10);
  assert.equal(require("../server/lib/funnel.js").MIN_RECORDS, 30);

  const agent = h.read("agents/revops-analyst.md");
  // The agent no longer says the two paths are the same, and it carries both differences with the real numbers.
  assert.doesNotMatch(agent, /do the same checks/);
  [funnelLine, routingLine].forEach((line) => assert.ok(agent.includes(line), line));
  assert.match(agent, /The script counts it in the first stage only\. The `funnel_conversion` tool leaves it out/);
  assert.match(agent, /under 10 records, a line that `--min-sample` moves\. The tool marks a rate that starts from under 30, a line that `min_records` moves/);
  // It repeats the columns line and names the path behind every number.
  assert.match(agent, /Always repeat the "Columns used" line/);
  assert.match(agent, /say which path produced each number: the tool or the script/);
  assert.match(agent, /Never mix numbers from the two paths/);
  // The README and the funnel skill carry the same funnel numbers and name each rule.
  [readme, h.read("skills/funnel-conversion/SKILL.md")].forEach((text) => {
    assert.ok(text.includes(funnelLine));
    assert.match(text, /lost record with no usable furthest stage/);
  });
  assert.match(readme, /A script and its tool do not always give the same number/);
  // Both results print the line the agent is told to repeat.
  [tool.text, h.runScript("funnel-conversion", [sample("deal-history.csv"), "--stages", "Qualification,Discovery,Proposal,Negotiation"]).out, routedTool].forEach((text) => assert.match(text, /^Columns used: /m));
});

test("an ignored value links nothing, and the explain tool says why a record was grouped, as the documents say", () => {
  // The one group to review on the sample shares only a phone number.
  const before = call("find_duplicates", { file: "crm-accounts.csv" });
  assert.match(before, /Group 3\. Needs review\. 2 records\n {2}Why: Same phone: 5550100148/);
  const why = call("explain_match", { file: "crm-accounts.csv", row: 12 });
  assert.match(why, /Row 12: Hollowbrook Feed and Seed/);
  assert.match(why, /Group 3\. Needs review\. 2 records, on rows 9, 12\./);
  assert.match(why, /Same phone: 5550100148\n\s+Not strong on its own/);
  assert.equal((why.match(/^ {2}row \d+/gm) || []).length, 1, "one tie");

  // Written another way than in the file, the number still counts as the same one.
  const args = { file: "crm-accounts.csv", ignore_values: ["(555) 010-0148"] };
  const after = call("find_duplicates", args);
  assert.match(after, /Records: 12/);
  assert.match(after, /Duplicate groups: 2 \(2 strong, 0 to review\)/);
  assert.match(after, /Ignored values: 1 value used, 0 matched nothing in the file\./);
  assert.ok(!after.includes("Hollowbrook"));
  const alone = call("explain_match", Object.assign({ row: 12 }, args));
  assert.match(alone, /On the ignore list\. Links nothing\./);
  assert.doesNotMatch(alone, /^Group \d/m);

  // A value that is in no row changes nothing, and the result says so.
  const unused = call("find_duplicates", { file: "crm-accounts.csv", ignore_values: ["555-010-0199"] });
  assert.match(unused, /Duplicate groups: 3 \(2 strong, 1 to review\)/);
  assert.match(unused, /Ignored values: 1 value used, 1 matched nothing in the file\./);

  // The README and the skill promise these numbers.
  const tryIt = readme.split("## Try it in five minutes")[1].split("\n## ")[0];
  ["Expect 2 duplicate groups, 2 strong and 0 to review.", "Expect one tie, the same phone as row 9, marked not strong on its own."].forEach((phrase) => assert.ok(tryIt.includes(phrase), phrase));
  const skill = h.read("skills/crm-dedupe/SKILL.md");
  assert.ok(skill.includes('On the sample, `ignore_values: ["(555) 010-0148"]` takes the result from 3 groups to 2'));
  assert.ok(skill.includes("shows one tie, the same phone as row 9, marked not strong on its own."));
});

test("the tools give the same answer on another day", () => {
  const each = () => [call("pipeline_hygiene", { file: "opportunities.csv", today: TODAY }), call("check_forecast", { file: "forecast.csv", today: TODAY }), call("speed_to_lead", { file: "leads.csv" })].join("\n");
  assert.equal(onAnotherDay(each), each());
});

test("the numbers in the README try-it section are the ones the samples give", () => {
  const tryIt = readme.split("## Try it in five minutes")[1].split("\n## ")[0];
  ["list twelve data files", "2.01x coverage from pipeline that can close in time against the 4.00x needed, an expected shortfall of 309,000, and 36 new deals needed by 2027-02-19", "28 deals needed and 2,526 leads", "an overall score of 39%, the level Ad hoc, and 19 gaps", "a shortfall of $1,067,281 against a target of $6,800,000, and 3 more hires starting in Mar 2027, which is 2.64 before rounding up", "a CAC of $4,500, a gross margin payback of 11.3 months beside a simple revenue payback of 9 months, a break-even in month 13, and a headline lifetime value of $12,111, which is 2.7x CAC", "46 of 48 records placed, 20 of 46 from the first stage to the last, and one rate marked too few to trust", "18 won deals measured with a median of 45.5 days, 13 lost deals with a median of 51 days, and 2 rows left out because the close date is before the created date", "Qualification, Discovery, Proposal, Negotiation, Closed Won", "18 deals, 15 open, and 8 of 15 open deals with a problem", "24 of 27 leads answered, a median of 31 minutes, and 10 of 27 within 5 minutes", "12 records and 3 duplicate groups, 2 strong and 1 to review", "155 of 200 clean cells", "12 of 30 leads with a routing problem", "8 of 15 commit and best case deals with a problem"].forEach((phrase) => assert.ok(tryIt.includes(phrase), phrase));
  const quoted = Array.from(tryIt.matchAll(/prints "([^"]+)"/g), (found) => found[1]);
  const commands = h.codeBlocks(tryIt).filter((block) => block.startsWith("node skills/"));
  assert.equal(quoted.length, 3);
  assert.equal(commands.length, 3);
  commands.forEach((command, index) => {
    const words = command.split(" ").slice(1);
    const skill = words[0].split("/")[1];
    const argv = words.slice(1).map((word) => (/^(sample|skills)\//.test(word) ? path.join(h.root, ...word.split("/")) : word));
    const result = h.runScript(skill, argv);
    assert.equal(result.code, 0, command);
    assert.ok(result.out.includes(quoted[index]), `${command} does not print ${quoted[index]}`);
  });
});

test("the tools refuse a file outside the folder they were given", () => {
  ["../README.md", "../server/package.json", path.join(h.root, "README.md")].forEach((file) => {
    const outcome = tools.call(tools.find("preview_file"), openRoot(sampleDir), { file }, () => {});
    assert.equal(outcome.isError, true, file);
    assert.equal(outcome.data, null);
  });
});

// Starts the server the way the plugin's .mcp.json says to, with the two
// variables filled in as Claude Code would, and talks to it over its pipes.
function session(messages) {
  const entry = h.readJson(".mcp.json").mcpServers.gtm;
  const fill = (word) => word.replace("${CLAUDE_PLUGIN_ROOT}", h.root).replace("${user_config.exports_folder}", sampleDir);
  assert.equal(entry.command, "node");
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, entry.args.map(fill), { stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, err, replies: out.split("\n").filter(Boolean).map((line) => JSON.parse(line)) }));
    child.stdin.end(messages.map((message) => JSON.stringify(message)).join("\n") + "\n");
  });
}

test("started as the plugin starts it, the server lists eighteen read-only tools and answers a call", async () => {
  const { code, err, replies } = await session([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "plugin-test", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "find_duplicates", arguments: { file: "crm-accounts.csv" } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "preview_file", arguments: { file: "../README.md" } } },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "find_duplicates", arguments: { file: "crm-accounts.csv", ignore_values: ["(555) 010-0148"] } } },
    { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "explain_match", arguments: { file: "crm-accounts.csv", row: 12 } } },
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "explain_match", arguments: { file: "../README.md", row: 2 } } },
    { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "funnel_conversion", arguments: { file: "deal-history.csv", stages: STAGES } } },
    { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "sales_cycle", arguments: { file: "deal-history.csv", segment_column: "Segment" } } },
    { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "sales_cycle", arguments: { file: "../README.md" } } },
    { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "pipeline_coverage", arguments: COVERAGE } },
    { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "reverse_funnel", arguments: REVERSE } },
    { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "systems_scorecard", arguments: { answers: ANSWERS } } },
    { jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "pipeline_coverage", arguments: Object.assign({}, COVERAGE, { file: "../README.md" }) } },
    { jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "sales_capacity", arguments: PLAN } },
    { jsonrpc: "2.0", id: 16, method: "tools/call", params: { name: "cac_payback_ltv", arguments: NUMBERS } },
    { jsonrpc: "2.0", id: 17, method: "tools/call", params: { name: "sales_capacity", arguments: { quota: 900000, attainment: 80 } } },
  ]);
  assert.equal(code, 0, err);
  assert.equal(replies.length, 17);
  const byId = Object.fromEntries(replies.map((reply) => [reply.id, reply]));
  assert.equal(byId[1].result.serverInfo.name, "gtm-mcp-server");
  assert.equal(byId[1].result.serverInfo.version, h.readJson("upstream.json").sources.server.version);
  assert.deepEqual(byId[2].result.tools.map((tool) => tool.name), h.TOOLS);
  byId[2].result.tools.forEach((tool) => {
    assert.equal(tool.annotations.readOnlyHint, true, tool.name);
    assert.equal(tool.annotations.destructiveHint, false, tool.name);
    assert.equal(tool.annotations.openWorldHint, false, tool.name);
  });
  assert.notEqual(byId[3].result.isError, true);
  assert.match(byId[3].result.content[0].text, /Duplicate groups: 3 \(2 strong, 1 to review\)/);
  assert.equal(byId[4].result.isError, true);
  assert.match(byId[4].result.content[0].text, /outside the root folder/);
  assert.equal(byId[2].result.tools.length, 18);
  assert.match(byId[5].result.content[0].text, /Duplicate groups: 2 \(2 strong, 0 to review\)/);
  assert.match(byId[6].result.content[0].text, /Group 3\. Needs review\. 2 records, on rows 9, 12\./);
  assert.equal(byId[7].result.isError, true);
  assert.match(byId[7].result.content[0].text, /outside the root folder/);
  assert.match(byId[8].result.content[0].text, /First stage to last stage: 20 of 46 \(43\.5%\)/);
  assert.match(byId[9].result.content[0].text, /Won +18 +45\.5 +172 +20 +182/);
  assert.equal(byId[10].result.isError, true);
  assert.match(byId[10].result.content[0].text, /outside the root folder/);
  assert.match(byId[11].result.content[0].text, /New deals needed: 36, at an average deal of 35,000\./);
  assert.match(byId[12].result.content[0].text, /Lead needed: 2,526, to end with 28 deals at Closed won/);
  assert.match(byId[13].result.content[0].text, /Overall: 39%, Ad hoc\./);
  assert.equal(byId[14].result.isError, true);
  assert.match(byId[14].result.content[0].text, /outside the root folder/);
  assert.match(byId[15].result.content[0].text, /^Answer: Short by \$1,067,281\. You need 3 more hires starting in Mar 2027/);
  assert.match(byId[16].result.content[0].text, /^Answer: CAC \$4,500\. Paid back in 11\.3 months on gross margin\./);
  assert.equal(byId[17].result.isError, true);
  assert.match(byId[17].result.content[0].text, /first_month argument is required/);
  // Diagnostics name no folder and hold no file contents.
  assert.ok(!err.includes(sampleDir));
  assert.ok(!err.includes("Copperleaf"));
});

test("with no folder set, the server does not start", async () => {
  const child = spawn(process.execPath, [path.join(h.root, "server", "bin", "gtm-mcp.js")], { stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  child.stdin.end();
  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(code, 2);
  assert.equal(out, "");
});
