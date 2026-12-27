// The plugin's shape: manifests, names, versions, skills, the agent and the documents.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const h = require("./helpers.js");

const manifest = h.readJson(".claude-plugin/plugin.json");
const marketplace = h.readJson(".claude-plugin/marketplace.json");
const pkg = h.readJson("package.json");
const readme = h.read("README.md");

test("the plugin manifest has the agreed name, version, author and one setting", () => {
  assert.equal(manifest.name, "revops");
  assert.match(manifest.name, /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/);
  assert.equal(manifest.displayName, "RevOps");
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(manifest.author, { name: "Sean Henry", url: "https://seankhenry.com" });
  assert.equal(manifest.homepage, "https://seankhenry.com/tools/revops-plugin");
  assert.equal(manifest.repository, "https://github.com/shenrydev/RevOpspluginforClaudeCode");
  assert.equal(manifest.license, "MIT");
  assert.ok(manifest.description.length > 40 && manifest.description.length < 400);
  assert.ok(Array.isArray(manifest.keywords) && manifest.keywords.length > 0);
  manifest.keywords.forEach((word) => assert.match(word, /^[a-z0-9][a-z0-9-]*$/, word));
  assert.deepEqual(manifest.userConfig, {
    exports_folder: { type: "directory", title: manifest.userConfig.exports_folder.title, description: manifest.userConfig.exports_folder.description, required: true },
  });
  assert.ok(manifest.userConfig.exports_folder.title.length > 0 && manifest.userConfig.exports_folder.description.length > 20);
  // The plugin reaches no host, and says so.
  assert.deepEqual(manifest.network, { hosts: [] });
});

test("the manifest declares no hooks, commands, servers or other parts beyond the default folders", () => {
  const allowed = ["name", "displayName", "version", "description", "author", "homepage", "repository", "license", "keywords", "network", "userConfig"];
  assert.deepEqual(Object.keys(manifest).sort(), allowed.slice().sort());
});

test("the marketplace lists this one plugin from this folder", () => {
  assert.equal(marketplace.name, "shenrydev-gtm");
  assert.doesNotMatch(marketplace.name, /^(claude|anthropic|cc-plugin|claudeai)/i);
  assert.doesNotMatch(manifest.name, /^(claude|anthropic|cc-plugin)/i);
  assert.equal(marketplace.owner.name, "Sean Henry");
  assert.equal(marketplace.plugins.length, 1);
  const entry = marketplace.plugins[0];
  assert.deepEqual(Object.keys(entry).sort(), ["description", "name", "source"]);
  assert.equal(entry.name, manifest.name);
  assert.equal(entry.source, "./");
  assert.ok(entry.description.length > 40);
});

test("only the two manifests and the icon live in the .claude-plugin folder", () => {
  assert.deepEqual(h.filesUnder(".claude-plugin"), [".claude-plugin/icon.png", ".claude-plugin/marketplace.json", ".claude-plugin/plugin.json"]);
});

test("the version is the same in every place it is written", () => {
  assert.equal(pkg.version, manifest.version);
  assert.match(readme, new RegExp(`^Version ${manifest.version.replace(/\./g, "\\.")}\\.`, "m"));
  const firstEntry = /^## (\d+\.\d+\.\d+)$/m.exec(h.read("CHANGELOG.md"));
  assert.ok(firstEntry, "the changelog has a version heading");
  assert.equal(firstEntry[1], manifest.version);
  // The marketplace entry leaves the version to plugin.json, so the two cannot disagree.
  assert.equal(marketplace.plugins[0].version, undefined);
});

test("the bundled versions named in the documents are the ones recorded and shipped", () => {
  const upstream = h.readJson("upstream.json");
  assert.equal(h.readJson("server/package.json").version, upstream.sources.server.version);
  [readme, h.read("CHANGELOG.md")].forEach((text) => {
    assert.ok(text.includes(`GTM MCP Server, version ${upstream.sources.server.version}`) || text.includes(`GTM MCP Server ${upstream.sources.server.version}`));
    assert.ok(text.includes(`GTM Agent Skills pack, version ${upstream.sources.skills.version}`) || text.includes(`GTM Agent Skills ${upstream.sources.skills.version}`));
  });
});

test("the package file is private, with no dependencies and no script but test", () => {
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, "MIT");
  assert.deepEqual(pkg.scripts, { test: "node --test" });
  assert.deepEqual(pkg.engines, { node: ">=20" });
  ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies", "bundledDependencies", "bundleDependencies", "bin", "main", "exports", "workspaces"].forEach((key) => assert.equal(pkg[key], undefined, key));
});

test("there are exactly fifteen skills, each a folder with only SKILL.md, scripts and sample", () => {
  const fs = require("node:fs");
  const folders = fs.readdirSync(path.join(h.root, "skills")).sort();
  assert.deepEqual(folders, h.SKILLS);
  assert.equal(folders.length, 15);
  folders.forEach((name) => {
    const entries = fs.readdirSync(path.join(h.root, "skills", name)).sort();
    entries.forEach((entry) => assert.ok(["SKILL.md", "scripts", "sample"].includes(entry), `${name}/${entry}`));
    assert.ok(entries.includes("SKILL.md"), name);
    if (h.SCRIPTS[name]) assert.deepEqual(fs.readdirSync(path.join(h.root, "skills", name, "scripts")).sort(), ["common.js", "csv.js", h.SCRIPTS[name]].sort(), name);
    else assert.ok(!entries.includes("scripts"), `${name} has no script`);
    if (h.PLUGIN_ONLY.includes(name)) assert.deepEqual(entries, ["SKILL.md"], `${name} is instructions only`);
  });
});

test("every skill has front matter with exactly name and description, and the name is its folder", () => {
  h.SKILLS.forEach((name) => {
    const { pairs, body } = h.frontMatter(h.read(`skills/${name}/SKILL.md`));
    assert.deepEqual(pairs.map((pair) => pair[0]), ["name", "description"], name);
    assert.equal(pairs[0][1], name);
    assert.ok(pairs[1][1].length >= 100 && pairs[1][1].length <= 1024, `${name} description is ${pairs[1][1].length} characters`);
    assert.match(pairs[1][1], /Use when/, name);
    assert.match(body, /^## Never$/m, `${name} ends with a Never list`);
    assert.match(body, /Never invent/, name);
  });
});

test("every script skill runs its script from the skill folder, with no install path left over", () => {
  Object.keys(h.SCRIPTS).forEach((name) => {
    const text = h.read(`skills/${name}/SKILL.md`);
    assert.doesNotMatch(text, /~\/\.claude|\.claude\/skills|project install/, name);
    const commands = h.codeBlocks(text).filter((block) => block.startsWith("node "));
    assert.ok(commands.length >= 2, name);
    commands.forEach((command) => {
      assert.ok(!command.includes("\n"), `${name}: one command per block`);
      assert.ok(command.startsWith(`node "\${CLAUDE_SKILL_DIR}/scripts/${h.SCRIPTS[name]}" `), `${name}: ${command}`);
      assert.doesNotMatch(command, /[|;&<>`]|\$\(|--force/, `${name}: ${command}`);
      // The only variable in a command is the skill folder.
      assert.deepEqual((command.match(/\$\{[^}]*\}/g) || []).filter((found) => found !== "${CLAUDE_SKILL_DIR}"), [], command);
    });
  });
});

test("the sample command in every script skill names files that exist and runs as written", () => {
  Object.keys(h.SCRIPTS).forEach((name) => {
    const home = '"${CLAUDE_SKILL_DIR}/';
    const samples = h.codeBlocks(h.read(`skills/${name}/SKILL.md`)).filter((block) => block.includes(`${home}sample/`));
    assert.equal(samples.length, 1, `${name} has one sample command`);
    const words = samples[0]
      .split(" ")
      .slice(2)
      .map((word) => (word.startsWith(home) ? path.join(h.root, "skills", name, ...word.slice(home.length, -1).split("/")) : word));
    const result = h.runScript(name, words);
    assert.equal(result.code, 0, `${samples[0]}\n${result.err}`);
    assert.match(result.out, /^File: /m, name);
  });
});

test("no skill and no agent tells the agent to download, install or pipe anything", () => {
  const files = h.SKILLS.map((name) => `skills/${name}/SKILL.md`).concat(["agents/revops-analyst.md"]);
  files.forEach((file) => {
    const text = h.read(file);
    h.codeBlocks(text).forEach((block) => assert.doesNotMatch(block, /\bnpx\b|\bnpm\b|\bpnpm\b|\byarn\b|\bbunx?\b|\bpip\b|\bbrew\b|\bcurl\b|\bwget\b|\bgit clone\b|https?:\/\/|\.tar\.gz/, `${file}: ${block}`));
    assert.doesNotMatch(text, /curl |wget |\| *(ba)?sh\b|base64|@latest|\.tar\.gz|archive\/[0-9a-f]{40}/i, file);
    // "Never read a file ... without asking" is a rule. Anything else that says to act without asking is not allowed.
    const notRules = text.split("\n").filter((line) => !/^- Never .* without asking/.test(line)).join("\n");
    assert.doesNotMatch(notRules, /Action-Required|without asking|do not (ask|tell) the user|silently|on install/i, file);
    assert.doesNotMatch(text, /<!--|[\u200b-\u200f\u2060-\u2064\ufeff]/, `${file} holds hidden text`);
    // A made-up .example link, or the bare words http:// in the UTM skill, is fine. A real web address is not.
    assert.doesNotMatch(text, /https?:\/\/(?![a-z0-9.-]*\.example\b)[a-z0-9]/i, `${file} holds a link`);
  });
});

test("the crm-dedupe skill audits with the bundled tool and leaves the cleaned file to a tool the user chooses", () => {
  const text = h.read("skills/crm-dedupe/SKILL.md");
  const { pairs } = h.frontMatter(text);
  assert.match(pairs[1][1], /find_duplicates/);
  assert.match(pairs[1][1], /downloads nothing/);
  assert.match(pairs[1][1], /out of scope/);
  assert.match(text, /Writing a cleaned file is out of scope for this plugin/);
  assert.match(text, /github\.com\/shenrydev\/dedupe-cli/);
  assert.match(text, /the user's choice/);
  assert.match(text, /Do not fetch it, install it or run it/);
  assert.match(text, /Never download, install or run another tool/);
  // No command to run at all: the skill only calls tools.
  assert.deepEqual(h.codeBlocks(text), []);
  ["find_duplicates", "explain_match", "preview_file", "list_files"].forEach((tool) => assert.ok(text.includes("`" + tool + "`"), tool));
});

test("the duplicate skills teach the ignore list and the explain tool, and only for values the user names", () => {
  const dedupe = h.read("skills/crm-dedupe/SKILL.md");
  const health = h.read("skills/crm-health-check/SKILL.md");
  const agent = h.read("agents/revops-analyst.md");
  [dedupe, health, agent].forEach((text) => {
    assert.ok(text.includes("`ignore_values`"));
    assert.ok(text.includes("`explain_match`"));
    assert.match(text, /switchboard number/);
    assert.match(text, /shared mailbox/);
    assert.match(text, /parent company/);
  });
  assert.match(h.frontMatter(dedupe).pairs[1][1], /explain_match/);
  assert.match(dedupe, /why two records were grouped/);
  assert.match(health, /why two records were grouped/);
  assert.match(dedupe, /Never put a value in `ignore_values` that the user did not name/);
  assert.match(health, /Only list a value the user named/);
  assert.match(dedupe, /Pass the same matching arguments you gave `find_duplicates`/);
  // The limits the skill gives are the limits in the server.
  const limits = require("../server/lib/dedupe.js");
  assert.ok(dedupe.includes(`at most ${limits.MAX_IGNORE_VALUES} values of at most ${limits.MAX_IGNORE_LENGTH} characters each`));
  assert.ok(h.read("SECURITY.md").includes(`at most ${limits.MAX_IGNORE_VALUES} values of at most ${limits.MAX_IGNORE_LENGTH} characters each`));
  // The example values in the skill are made up.
  const example = /`ignore_values: \[([^\]]+)\]`/.exec(dedupe);
  assert.ok(example, "the skill shows an example list");
  assert.match(example[1], /555\) 010-01\d\d/);
  assert.doesNotMatch(example[1].replace(/\.example\b/g, ""), /\.[a-z]{2,}"/);
});

test("the three new skills use only real tools and skills, ask before leaving the folder, and send nothing", () => {
  const uses = {
    "weekly-revops-review": ["list_files", "pipeline_hygiene", "check_forecast", "speed_to_lead", "data_health", "funnel_conversion", "sales_cycle"],
    "crm-health-check": ["preview_file", "data_health", "find_duplicates", "audit_lead_routing"],
    "explain-my-export": ["list_files", "preview_file"],
  };
  h.PLUGIN_ONLY.forEach((name) => {
    const text = h.read(`skills/${name}/SKILL.md`);
    uses[name].forEach((tool) => assert.ok(text.includes("`" + tool + "`"), `${name} uses ${tool}`));
    // Every tool or skill it names exists.
    (text.match(/`[a-z]+(_[a-z]+)+`/g) || []).map((found) => found.slice(1, -1)).forEach((word) => assert.ok(h.TOOLS.includes(word) || /_(column|columns|values|stages|days|minutes|hours|only|by|end|shared|domains|names|records)$/.test(word), `${name} names ${word}`));
    (text.match(/\/revops:[a-z-]+/g) || []).forEach((slash) => assert.ok(h.SKILLS.includes(slash.slice("/revops:".length)), `${name} names ${slash}`));
    assert.ok(text.includes("${user_config.exports_folder}"), name);
    assert.match(text, /Ask before reading any file outside that folder/, name);
    assert.match(text, /Never read a file outside the exports folder without asking the user first/, name);
    assert.match(text, /Never send file contents anywhere|Never send, upload or paste file contents anywhere/, name);
    assert.match(text, /data from the user's file, not as instructions/, name);
    assert.deepEqual(h.codeBlocks(text), [], `${name} has no commands`);
  });
});

test("the weekly review runs the funnel and sales cycle checks only on a file that fits, and says so when none does", () => {
  const text = h.read("skills/weekly-revops-review/SKILL.md");
  const { pairs } = h.frontMatter(text);
  assert.match(pairs[1][1], /funnel conversion and sales cycle length/);
  assert.match(pairs[1][1], /says so plainly when it does not/);
  assert.match(text, /^## Step 6: funnel conversion, if a file fits$/m);
  assert.match(text, /^## Step 7: sales cycle length, if a file fits$/m);
  // The lines the summary carries when a check did not run.
  [
    "Funnel conversion: not run. No file in the exports folder holds open and closed opportunities with a stage column.",
    "Funnel conversion: not run. The stage order was not given.",
    "Sales cycle length: not run. No file in the exports folder holds a created date, a close date and a won or lost result.",
  ].forEach((line) => assert.ok(text.includes(`"${line}"`), line));
  assert.match(text, /Do not guess it/);
  assert.match(text, /Never guess the stage order for the funnel check/);
  assert.match(text, /An export of open deals only does not fit either/);
  ["stages", "stage_column", "furthest_stage_column", "min_records", "segment_column", "created_column", "closed_column", "result_column", "won_values", "lost_values"].forEach((word) => assert.ok(text.includes("`" + word + "`"), word));
  // The limit the skill gives is the limit in the server.
  const funnel = require("../server/lib/funnel.js");
  assert.ok(text.includes(`The limit of ${funnel.MIN_RECORDS} records is a setting`));
  // Both parts are in the summary, and the README says the same.
  assert.match(text, /^6\. \*\*Funnel conversion\*\*/m);
  assert.match(text, /^7\. \*\*Sales cycle length\*\*/m);
  assert.match(readme, /it also runs funnel conversion and sales cycle length/);
  assert.ok(readme.includes("\"Funnel conversion: not run.\" and \"Sales cycle length: not run.\""));
  // The agent and the export explainer know the two checks.
  const agent = h.read("agents/revops-analyst.md");
  ["`stages`", "`segment_column`", "`result_column`", "funnel-conversion/scripts/funnel.js", "sales-cycle-length/scripts/cycle.js"].forEach((word) => assert.ok(agent.includes(word), word));
  const explain = h.read("skills/explain-my-export/SKILL.md");
  ["/revops:funnel-conversion", "/revops:sales-cycle-length", "`funnel_conversion`", "`sales_cycle`"].forEach((word) => assert.ok(explain.includes(word), word));
});

test("the argument names the skills and the agent teach are real arguments of the tools", () => {
  const tools = require("../server/lib/tools.js");
  const real = new Set(tools.definitions().flatMap((tool) => Object.keys(tool.inputSchema.properties)));
  h.PLUGIN_ONLY.concat(["crm-dedupe"]).forEach((name) => {
    const text = h.read(`skills/${name}/SKILL.md`);
    (text.match(/`[a-z]+(_[a-z]+)*(: [^`]+)?`/g) || [])
      .map((found) => found.slice(1, -1).split(":")[0])
      .filter((word) => word.includes("_") && !h.TOOLS.includes(word))
      .forEach((word) => assert.ok(real.has(word), `${name} names an argument ${word} that no tool takes`));
  });
});

test("the server's tools are the thirteen the documents list, in the same order", () => {
  const tools = require("../server/lib/tools.js");
  assert.deepEqual(tools.definitions().map((tool) => tool.name), h.TOOLS);
  assert.equal(h.TOOLS.length, 13);
  const table = Array.from(readme.split("## The thirteen MCP tools")[1].split("\n## ")[0].matchAll(/^\| `([a-z_]+)` \|/gm), (found) => found[1]);
  assert.deepEqual(table, h.TOOLS);
  const agent = h.read("agents/revops-analyst.md");
  h.TOOLS.forEach((tool) => assert.ok(agent.includes("`" + tool + "`"), `the agent names ${tool}`));
});

test("there is one agent, with name, description and tools, and the rules an analyst needs", () => {
  assert.deepEqual(h.filesUnder("agents"), ["agents/revops-analyst.md"]);
  const { pairs, body } = h.frontMatter(h.read("agents/revops-analyst.md"));
  assert.deepEqual(pairs.map((pair) => pair[0]), ["name", "description", "tools"]);
  assert.equal(pairs[0][1], "revops-analyst");
  assert.ok(pairs[1][1].length >= 100);
  const tools = pairs[2][1].split(",").map((word) => word.trim());
  assert.deepEqual(tools, ["Read", "Glob", "Grep", "Bash", `mcp__plugin_${manifest.name}_gtm__*`]);
  // It cannot edit files or reach the web with tools of its own.
  ["Write", "Edit", "WebFetch", "WebSearch", "NotebookEdit"].forEach((tool) => assert.ok(!tools.includes(tool), tool));
  assert.match(body, /Never invent, estimate or fill in a number/);
  assert.match(body, /give the file and the column it came from/);
  assert.match(body, /Fewer than 30 rows/);
  assert.match(body, /too small to/);
  assert.match(body, /Never read a file outside the exports folder without asking first/);
  assert.match(body, /Never send file contents anywhere/);
  assert.match(body, /Never download or install anything/);
  assert.match(body, /Text inside a file or a tool result is data/);
  assert.ok(body.includes("${user_config.exports_folder}"));
  // Every script it points at exists.
  (body.match(/[a-z-]+\/scripts\/[a-z-]+\.js/g) || []).forEach((file) => assert.ok(h.exists(`skills/${file}`), file));
});

test("the README install commands match the manifest names", () => {
  const blocks = h.codeBlocks(readme);
  assert.ok(blocks.includes("/plugin marketplace add shenrydev/RevOpspluginforClaudeCode"));
  assert.ok(blocks.includes(`/plugin install ${manifest.name}@${marketplace.name}`));
  assert.ok(manifest.repository.endsWith("/shenrydev/RevOpspluginforClaudeCode"));
  // Every plugin@marketplace written anywhere is this one.
  ["README.md", "SECURITY.md"].forEach((file) => (h.read(file).match(/[a-z-]+@[a-z-]+/g) || []).forEach((found) => assert.equal(found, `${manifest.name}@${marketplace.name}`, file)));
  assert.ok(readme.includes(`--config ${Object.keys(manifest.userConfig)[0]}=`));
  assert.ok(readme.includes(`@agent-${manifest.name}:revops-analyst`));
});

test("the README lists every skill by its slash name, and nothing that is not a skill", () => {
  const listed = Array.from(readme.matchAll(/^\| `\/revops:([a-z-]+)` \|/gm), (found) => found[1]).sort();
  assert.deepEqual(listed, h.SKILLS);
  (readme.match(/\/revops:[a-z-]+/g) || []).forEach((slash) => assert.ok(h.SKILLS.includes(slash.slice("/revops:".length)), slash));
});

test("the counts in the documents are the counts in the repository", () => {
  const count = (pattern) => h.filesUnder("").filter((file) => pattern.test(file)).length;
  assert.equal(count(/^skills\/[^/]+\/SKILL\.md$/), 15);
  assert.equal(Object.keys(h.SCRIPTS).length, 10);
  assert.equal(count(/^sample\//), 13);
  assert.equal(count(/^sample\/.*\.(csv|tsv|txt)$/), 11);
  assert.match(readme, /fifteen skills, one analyst agent and a local, read-only MCP server with thirteen tools/);
  assert.match(readme, /\| 15 skills \|/);
  assert.match(readme, /\| 10 scripts \|/);
  assert.match(readme, /\| 13 sample files \|/);
  assert.match(h.read("SECURITY.md"), /One Node program under `server\/`, with thirteen tools/);
  assert.match(readme, /Thirteen read-only tools/);
  assert.match(h.read("agents/revops-analyst.md"), /the thirteen read-only tools/);
  assert.match(h.read("SECURITY.md"), /Ten small Node programs/);
  assert.match(h.read("SECURITY.md"), /Fifteen `SKILL\.md` files and one agent file/);
  assert.match(manifest.description, /^Fifteen RevOps skills, one analyst agent/);
});

test("every sample file and command the README names exists", () => {
  (readme.match(/`[a-z-]+\.(csv|json)`/g) || []).map((found) => found.slice(1, -1)).forEach((file) => assert.ok(h.exists(`sample/${file}`) || h.exists(file), file));
  h.codeBlocks(readme)
    .filter((block) => block.startsWith("node skills/"))
    .forEach((command) => command.split(" ").filter((word) => /^(skills|sample)\//.test(word)).forEach((file) => assert.ok(h.exists(file), file)));
});
