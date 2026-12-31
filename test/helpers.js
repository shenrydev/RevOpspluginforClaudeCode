// Shared by the plugin's own tests. Not loaded by any skill, tool or agent.
"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, ...name.split("/")), "utf8");
const readJson = (name) => JSON.parse(read(name));
const exists = (name) => fs.existsSync(path.join(root, ...name.split("/")));

// Every file under a folder of the repository, as paths with forward slashes.
// The git folder is left out. A node_modules folder is not, so a test can find one.
function filesUnder(folder) {
  const list = [];
  const walk = (dir) => {
    fs.readdirSync(path.join(root, ...dir.split("/").filter(Boolean)), { withFileTypes: true }).forEach((entry) => {
      const name = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.name === ".git" && !dir) return;
      if (entry.isDirectory()) walk(name);
      else list.push(name);
    });
  };
  walk(folder || "");
  return list.sort();
}

// The twenty skills copied from GTM Agent Skills and the four written for the plugin.
const SCRIPTS = {
  "pipeline-hygiene": "pipeline.js",
  "speed-to-lead-audit": "response-times.js",
  "icp-scoring": "score.js",
  "utm-audit": "utm.js",
  "lead-routing-audit": "routing.js",
  "forecast-check": "forecast.js",
  "territory-balance": "balance.js",
  "win-loss-summary": "win-loss.js",
  "funnel-conversion": "funnel.js",
  "sales-cycle-length": "cycle.js",
  "reverse-funnel": "reverse-funnel.js",
  "pipeline-coverage": "coverage.js",
  "gtm-systems-scorecard": "scorecard.js",
  "sales-capacity": "capacity.js",
  "cac-payback-ltv": "cac-ltv.js",
  "sales-commission": "commission.js",
  "snapshot-diff": "diff.js",
  "renewal-calendar": "renewals.js",
};
// A script may also carry a file of fixed content that it loads. The scorecard
// keeps its thirty questions in one. Such a file holds data and loads nothing.
// The two calculators each keep their math in one, which loads nothing and is
// the same file, byte for byte, as in the bundled server. So do the commission,
// snapshot diff and renewal scripts.
const MATH = { "sales-capacity": "capacity-plan.js", "cac-payback-ltv": "ltv-model.js", "sales-commission": "commission-plan.js", "snapshot-diff": "export-diff.js", "renewal-calendar": "renewal-calendar.js" };
const DATA = Object.assign({ "gtm-systems-scorecard": ["questions.js"] }, Object.fromEntries(Object.entries(MATH).map(([skill, file]) => [skill, [file]])));
const filesOf = (name) => ["common.js", "csv.js", SCRIPTS[name]].concat(DATA[name] || []);
const TEXT_ONLY = ["cold-email-review", "crm-dedupe"];
const PLUGIN_ONLY = ["crm-health-check", "explain-my-export", "weekly-revops-review"];
// The one skill written for the plugin that runs a program of its own. The
// program is not a copy, so it is not in upstream.json. It reads and never writes.
const OWN_SCRIPTS = { doctor: "doctor.js" };
const SKILLS = Object.keys(SCRIPTS).concat(TEXT_ONLY, PLUGIN_ONLY, Object.keys(OWN_SCRIPTS)).sort();
const TOOLS = ["list_files", "preview_file", "pipeline_hygiene", "speed_to_lead", "score_accounts", "audit_utms", "find_duplicates", "audit_lead_routing", "check_forecast", "data_health", "explain_match", "funnel_conversion", "sales_cycle", "reverse_funnel", "pipeline_coverage", "systems_scorecard", "sales_capacity", "cac_payback_ltv", "sales_commission", "compare_exports", "renewals", "suggest_mapping"];
// The tools that work on their arguments alone and read no file.
const NO_FILE_TOOLS = ["reverse_funnel", "systems_scorecard", "sales_capacity", "cac_payback_ltv"];

// The front matter of a Markdown file as [key, value] pairs, and the body after it.
function frontMatter(text) {
  const normal = text.replace(/\r\n/g, "\n");
  if (!normal.startsWith("---\n")) return { pairs: [], body: normal };
  const end = normal.indexOf("\n---\n", 4);
  const pairs = normal
    .slice(4, end)
    .split("\n")
    .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]);
  return { pairs, body: normal.slice(end + 5) };
}

// The fenced code blocks of a Markdown file, each as its lines joined.
function codeBlocks(text) {
  return Array.from(text.replace(/\r\n/g, "\n").matchAll(/```[a-z]*\n([\s\S]*?)\n```/g), (found) => found[1]);
}

// Runs a skill script in this process and returns what it printed.
function runScript(skill, argv) {
  const { run } = require(path.join(root, "skills", skill, "scripts", SCRIPTS[skill]));
  const out = [];
  const err = [];
  const code = run(argv, { out: (line) => out.push(line), err: (line) => err.push(line) });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

module.exports = { root, read, readJson, exists, filesUnder, frontMatter, codeBlocks, runScript, SCRIPTS, DATA, MATH, filesOf, TEXT_ONLY, PLUGIN_ONLY, OWN_SCRIPTS, SKILLS, TOOLS, NO_FILE_TOOLS };
