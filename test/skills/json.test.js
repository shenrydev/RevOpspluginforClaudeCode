// Ported from the tests of GTM Agent Skills 0.7.0. Only the paths differ, one test of that project's README is left out,
// and the plugin's own doctor script, which is not from that project and has its own tests, is set aside by name.
// Checks that --json gives one JSON object with the same numbers as the text report,
// for every script, and that the text report is still the default.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.join(__dirname, "..", "..");
const sampleOf = (name, file) => path.join(root, "skills", name, "sample", file);
// Each script with its sample and the options that switch on every part of its report.
const SCRIPTS = {
  "pipeline-hygiene": { script: "pipeline.js", sample: "opportunities.csv", extra: ["--today", "2026-12-15"] },
  "speed-to-lead-audit": { script: "response-times.js", sample: "leads.csv", extra: ["--by", "Owner"] },
  "icp-scoring": { script: "score.js", sample: "accounts.csv", extra: ["--rubric", sampleOf("icp-scoring", "rubric.json")] },
  "utm-audit": { script: "utm.js", sample: "links.csv", extra: [] },
  "lead-routing-audit": { script: "routing.js", sample: "leads.csv", extra: ["--rules", sampleOf("lead-routing-audit", "rules.json"), "--today", "2026-12-15", "--by", "Territory", "--assign-hours", "24"] },
  "forecast-check": { script: "forecast.js", sample: "opportunities.csv", extra: ["--today", "2026-12-15", "--period-end", "2026-12-31"] },
  "territory-balance": { script: "balance.js", sample: "accounts.csv", extra: ["--value", "Employees", "--value", "Pipeline"] },
  "win-loss-summary": { script: "win-loss.js", sample: "opportunities.csv", extra: ["--today", "2026-12-15", "--by", "Source"] },
  "funnel-conversion": { script: "funnel.js", sample: "opportunities.csv", extra: ["--stages", "Qualification,Discovery,Proposal,Negotiation"] },
  "sales-cycle-length": { script: "cycle.js", sample: "opportunities.csv", extra: ["--by", "Segment"] },
  "reverse-funnel": { script: "reverse-funnel.js", sample: "funnel.csv", extra: ["--target", "500000", "--deal-size", "18000", "--start", "2027-01-01", "--reps", "4", "--today", "2026-12-28"] },
  "pipeline-coverage": {
    script: "coverage.js",
    sample: "open-deals.csv",
    extra: ["--target", "1000000", "--closed-won", "380000", "--win-rate", "25", "--cycle-days", "40", "--avg-deal", "35000", "--period-end", "2027-03-31", "--today", "2027-02-15", "--stage-rates", "Discovery=10,Qualified=15,Proposal=25,Negotiation=45,Contract=70"],
  },
  "gtm-systems-scorecard": { script: "scorecard.js", sample: "answers.csv", extra: ["--company", "Larkspur Freight"] },
  "sales-capacity": { script: "capacity.js", sample: "capacity-plan.json", extra: [] },
  "cac-payback-ltv": { script: "cac-ltv.js", sample: "unit-economics.json", extra: [] },
  "sales-commission": { script: "commission.js", sample: "deals.csv", extra: ["--plan", sampleOf("sales-commission", "plan.json")] },
  "snapshot-diff": { script: "diff.js", sample: "after.csv", extra: ["--before", sampleOf("snapshot-diff", "before.csv"), "--ignore", "Modified"] },
  "renewal-calendar": { script: "renewals.js", sample: "renewals.csv", extra: ["--today", "2027-02-15", "--notice-days", "60"] },
};
const NAMES = Object.keys(SCRIPTS);

function runScript(name, ...argv) {
  const { run } = require(path.join(root, "skills", name, "scripts", SCRIPTS[name].script));
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out, err };
}

// Every number in a parsed JSON value, as text: the numbers themselves and
// any written inside a string, such as "No activity in 87 days".
function numbersIn(value, found) {
  if (typeof value === "number") {
    found.add(String(Math.abs(value)));
    found.add(String(Math.abs(Math.round(value * 10) / 10)));
  } else if (typeof value === "string") (value.match(/\d+(\.\d+)?/g) || []).forEach((text) => found.add(String(Number(text))));
  else if (value && typeof value === "object") Object.values(value).forEach((inner) => numbersIn(inner, found));
  return found;
}

test("this file covers every script in the repository", () => {
  const withScripts = fs.readdirSync(path.join(root, "skills")).filter((name) => name !== "doctor" && fs.existsSync(path.join(root, "skills", name, "scripts")));
  assert.deepEqual(withScripts.sort(), NAMES.slice().sort());
  assert.equal(NAMES.length, 18);
});

NAMES.forEach((name) => {
  const { sample, extra } = SCRIPTS[name];
  const input = sampleOf(name, sample);

  test(`${name}: --json prints one JSON object and nothing else`, () => {
    const result = runScript(name, input, ...extra, "--limit", "100", "--json");
    assert.equal(result.code, 0);
    assert.deepEqual(result.err, []);
    assert.equal(result.out.length, 1, "one write to standard output");
    const parsed = JSON.parse(result.out[0]);
    assert.equal(Object.prototype.toString.call(parsed), "[object Object]");
    assert.equal(parsed.file, input);
    assert.equal(parsed.saved, null);
    assert.ok(Object.keys(parsed).length >= 8);
    // The text report is still the default, and is not JSON.
    const text = runScript(name, input, ...extra);
    assert.equal(text.out[0], `File: ${input}`);
    assert.throws(() => JSON.parse(text.out.join("\n")));
  });

  test(`${name}: every number in the text report is in the JSON`, () => {
    const text = runScript(name, input, ...extra, "--limit", "100").out;
    const have = numbersIn(JSON.parse(runScript(name, input, ...extra, "--limit", "100", "--json").out[0]), new Set());
    // The nine newer scripts carry their percentages in the JSON. The six
    // older ones carry the counts behind each percentage, and minutes in place
    // of a written-out time such as "17 h 16 min", so those are not compared.
    const derived = ["territory-balance", "win-loss-summary", "funnel-conversion", "sales-cycle-length", "reverse-funnel", "pipeline-coverage", "gtm-systems-scorecard", "sales-capacity", "cac-payback-ltv", "sales-commission", "snapshot-diff", "renewal-calendar"].includes(name) ? /$^/g : /[+-]?\d+(\.\d+)?%|\b\d+(\.\d+)? (d|h|min)\b/g;
    let checked = 0;
    text.slice(1).forEach((line) => {
      // Wording that is the same for every file, not a result.
      const cleaned = line.replace(derived, "").replace(/such as "7 - Closed Won"|\b90th percentile|1 divided by your win rate|"3x" rule of thumb is only right at a 33\.3% win rate|than 3x|\(1 \/ win rate\)|dates like 3\/4\/2026|under 10 accounts|fewer than 10 accounts|1 to 1 is even|0\.0% is even|\b\d{4}-\d{2}-\d{2}( \d{1,2}:\d{2})?|\b\d{2}:\d{2} to \d{2}:\d{2}/g, "");
      (cleaned.match(/\d[\d,]*(\.\d+)?/g) || []).forEach((shown) => {
        checked++;
        assert.ok(have.has(String(Number(shown.replace(/,/g, "")))), `${name}: ${shown} is in the text and not in the JSON. Line: ${line}`);
      });
    });
    assert.ok(checked >= 20, `${name} compared ${checked} numbers`);
  });

  test(`${name}: --json works from the command line`, () => {
    const result = spawnSync(process.execPath, [path.join(root, "skills", name, "scripts", SCRIPTS[name].script), input, ...extra, "--json"], { encoding: "utf8" });
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(JSON.parse(result.stdout).file, input);
    assert.ok(result.stdout.endsWith("}\n"));
  });
});

test("--json with --out still saves the file and names it", (t) => {
  const os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-json-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  NAMES.forEach((name) => {
    const out = path.join(dir, `${name}.csv`);
    const result = runScript(name, sampleOf(name, SCRIPTS[name].sample), ...SCRIPTS[name].extra, "--json", "--out", out);
    assert.equal(result.code, 0, name);
    assert.equal(JSON.parse(result.out[0]).saved, out, name);
    assert.ok(fs.statSync(out).size > 0, name);
  });
});

test("the link checker's JSON counts the rows it skipped for having no link", (t) => {
  const os = require("node:os");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-json-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "links.csv");
  fs.writeFileSync(file, "Asset,URL\na,https://a.example/?utm_source=x&utm_medium=email&utm_campaign=c\nb,\nc,\n");
  assert.match(runScript("utm-audit", file).out.join("\n"), /2 rows have no link and were skipped/);
  const parsed = JSON.parse(runScript("utm-audit", file, "--json").out[0]);
  assert.equal(parsed.links, 1);
  assert.equal(parsed.rowsWithNoLink, 2);
  assert.equal(JSON.parse(runScript("utm-audit", sampleOf("utm-audit", "links.csv"), "--json").out[0]).rowsWithNoLink, 0);
});
