#!/usr/bin/env node
// Checks that the plugin can run on this machine and says pass or fail for
// each thing it looked at: the Node version, the exports folder, the rules
// and settings files, and the bundled MCP server.
// It reads and never writes. It starts no other program and opens no network
// connection. The server check runs the bundled server's own code inside this
// process, over the same line transport the real server uses.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { openRoot, DATA_EXTENSIONS, RUBRIC_EXTENSIONS } = require("../../../server/lib/files.js");
const { createHandler } = require("../../../server/lib/protocol.js");
const { serve } = require("../../../server/lib/stdio.js");
const { UsageError, show, plural } = require("../../../server/lib/common.js");
const { parseRubric } = require("../../../server/lib/score.js");
const { parseRules } = require("../../../server/lib/routing.js");

// The oldest Node this plugin runs on. The same number as "engines" in package.json.
const MIN_NODE_MAJOR = 20;
// The plugin's own folder: this file is in skills/doctor/scripts.
const PLUGIN_ROOT = path.join(__dirname, "..", "..", "..");
// The plugin's own settings files, and the server's package file, which names its version.
const SETTINGS_FILES = [".claude-plugin/plugin.json", ".mcp.json", "server/package.json"];
const SERVER_ENTRY = "server/bin/gtm-mcp.js";
// How far the search for .json files goes, the same limits the server lists data files with.
const MAX_DEPTH = 8;
const MAX_ENTRIES = 20000;
const MAX_JSON_FILES = 200;
const SKIPPED_FOLDERS = ["node_modules"];
const MAX_NAMED = 5;

const HELP = `doctor.js: checks that the RevOps plugin can run here, and says pass or fail for each check.

Usage:
  node doctor.js <exports folder> [options]

What it checks:
  1. Node is version ${MIN_NODE_MAJOR} or newer.
  2. The exports folder exists, is a folder and can be read.
  3. The exports folder holds at least one data file (${DATA_EXTENSIONS.join(", ")}).
  4. Every rules or rubric file (${RUBRIC_EXTENSIONS.join(", ")}) in the exports folder is valid JSON
     of at most 64 KB.
  5. The plugin's own settings files are valid JSON and name the bundled server.
  6. The bundled MCP server starts on that folder and lists its tools.

Options:
  --json   Print the result as JSON.
  --help   Show this text.

It only reads. It writes no file, changes no setting, starts no other
program and sends nothing anywhere. Check 6 runs the bundled server's own
code inside this process, so it does not show whether Claude Code has
started the server in your session.
Exit codes: 0 every check passed, 1 at least one check failed, 2 could not run.`;

function parseArgs(argv) {
  const options = { folders: [] };
  argv.forEach((raw) => {
    const arg = String(raw);
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (arg.startsWith("--")) throw new UsageError(`Unknown option ${show(arg, 40)}. Run with --help to see the options.`);
    else options.folders.push(arg);
  });
  if (options.folders.length > 1) throw new UsageError("Give one exports folder. If its path has a space in it, put the path in quotes.");
  return options;
}

const pass = (name, detail) => ({ name, ok: true, detail });
const fail = (name, detail, fix) => ({ name, ok: false, detail, fix });

// The first few names of a list, cleaned, with a count of the rest.
function named(list) {
  const shown = list.slice(0, MAX_NAMED).map((item) => show(item, 120));
  return shown.join(", ") + (list.length > MAX_NAMED ? `, and ${list.length - MAX_NAMED} more` : "");
}

function checkNode(version) {
  const name = "Node version";
  // Digits only, so text such as "2e1" is not read as a number.
  const found = /^(\d{1,4})\.\d+\.\d+/.exec(String(version));
  if (found && Number(found[1]) >= MIN_NODE_MAJOR) return pass(name, `Node ${show(version, 40)} is running. The plugin needs ${MIN_NODE_MAJOR} or newer.`);
  return fail(name, `Node ${show(version, 40)} is running. The plugin needs ${MIN_NODE_MAJOR} or newer.`, `Install Node ${MIN_NODE_MAJOR} or newer and run this again.`);
}

// Opens the exports folder through the server's own read-only guard, then
// lists it once to show it can be read. Returns { check, root }.
function checkFolder(folder) {
  const name = "Exports folder";
  const fix = "Set the plugin's Exports folder setting to the folder that holds your CSV exports.";
  if (folder === undefined || folder.trim() === "" || folder.includes("${")) {
    return { check: fail(name, "No exports folder was given, or the setting is not filled in.", fix), root: null };
  }
  let root;
  try {
    root = openRoot(folder);
  } catch (error) {
    return { check: fail(name, error instanceof UsageError ? error.message.replace(/^--root needs a folder name\.$/, "The folder name is empty or cannot be used.") : "The folder could not be opened.", fix), root: null };
  }
  try {
    fs.readdirSync(root.root);
  } catch (error) {
    return { check: fail(name, `${show(folder, 200)} is there, but it cannot be read (${show(error && error.code, 20) || "unknown error"}).`, "Give your user account permission to read the folder."), root: null };
  }
  return { check: pass(name, `${show(folder, 200)} exists, is a folder and can be read.`), root };
}

function checkDataFiles(root) {
  const name = "Data files";
  if (root === null) return fail(name, "Not checked, because the exports folder could not be opened.", "Fix the exports folder first.");
  const listed = root.listFiles(undefined, MAX_NAMED);
  if (listed.total === 0) return fail(name, `No data file was found. The plugin reads files that end in ${DATA_EXTENSIONS.join(", ")}.`, "Put at least one CSV export in the exports folder.");
  return pass(name, `${plural(listed.total, "data file", "data files")} found: ${named(listed.files.map((file) => file.path))}${listed.total > MAX_NAMED ? `, and ${listed.total - MAX_NAMED} more` : ""}.`);
}

// The .json files under the exports folder, as paths relative to it. Links
// are not followed. Hidden folders and node_modules are skipped.
function jsonFiles(rootPath) {
  const found = [];
  let seen = 0;
  const walk = (folder, relative, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES || found.length >= MAX_JSON_FILES) return;
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIPPED_FOLDERS.includes(entry.name) || depth >= MAX_DEPTH) continue;
        walk(path.join(folder, entry.name), next, depth + 1);
      } else if (entry.isFile() && RUBRIC_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) found.push(next);
    }
  };
  walk(rootPath, "", 1);
  return found;
}

// Each .json file in the exports folder is read through the server's guard,
// under the server's 64 KB limit, and must be valid JSON.
function checkRules(root) {
  const name = "Rules and rubric files";
  if (root === null) return fail(name, "Not checked, because the exports folder could not be opened.", "Fix the exports folder first.");
  const files = jsonFiles(root.root);
  if (files.length === 0) return pass(name, "No .json file is in the exports folder, so there is nothing to check. Account scoring and the lead routing audit each need one that you write.");
  const kinds = { rubric: [], rules: [], other: [] };
  const broken = [];
  files.forEach((file) => {
    let text;
    try {
      text = root.readRules(file).text;
    } catch (error) {
      broken.push(error instanceof UsageError ? error.message.replace(/\.$/, "") : `${show(file, 120)} could not be read`);
      return;
    }
    try {
      JSON.parse(text);
    } catch {
      broken.push(`${show(file, 120)} is not valid JSON`);
      return;
    }
    if (parseRubric(text).ok) kinds.rubric.push(file);
    else if (parseRules(text).ok) kinds.rules.push(file);
    else kinds.other.push(file);
  });
  if (broken.length > 0) {
    return fail(name, `${plural(broken.length, "file", "files")} of ${files.length} cannot be used. ${broken.slice(0, MAX_NAMED).join(". ")}${broken.length > MAX_NAMED ? `. And ${broken.length - MAX_NAMED} more` : ""}.`, "Correct each file named here, or move it out of the exports folder. This command does not change a file.");
  }
  const parts = [];
  if (kinds.rubric.length > 0) parts.push(`${plural(kinds.rubric.length, "reads", "read")} as a scoring rubric (${named(kinds.rubric)})`);
  if (kinds.rules.length > 0) parts.push(`${plural(kinds.rules.length, "reads", "read")} as routing rules (${named(kinds.rules)})`);
  if (kinds.other.length > 0) parts.push(`${plural(kinds.other.length, "is", "are")} valid JSON that no tool here would accept as a rubric or as routing rules (${named(kinds.other)})`);
  return pass(name, `${plural(files.length, ".json file is", ".json files are")} valid JSON: ${parts.join(", ")}.`);
}

// Reads one of the plugin's own files as JSON. Returns { data } or { problem }.
function readSetting(pluginRoot, file) {
  let text;
  try {
    text = fs.readFileSync(path.join(pluginRoot, ...file.split("/")), "utf8");
  } catch (error) {
    return { problem: `${file} could not be read (${show(error && error.code, 20) || "unknown error"})` };
  }
  try {
    const data = JSON.parse(text);
    if (typeof data !== "object" || data === null || Array.isArray(data)) return { problem: `${file} is not a JSON object` };
    return { data };
  } catch {
    return { problem: `${file} is not valid JSON` };
  }
}

// The plugin's own settings files parse, name the bundled server and its one setting.
// pluginRoot: the plugin's folder. Tests give another one to try broken files.
function checkSettings(pluginRoot) {
  const name = "Plugin settings files";
  const fix = "Install the plugin again from its official source. This command does not change a file.";
  const read = SETTINGS_FILES.map((file) => readSetting(pluginRoot, file));
  const problems = read.filter((entry) => entry.problem).map((entry) => entry.problem);
  if (problems.length > 0) return { check: fail(name, `${problems.join(". ")}.`, fix), server: null };
  const [manifest, mcp, server] = read.map((entry) => entry.data);
  const entry = mcp.mcpServers && typeof mcp.mcpServers === "object" ? mcp.mcpServers.gtm : undefined;
  const args = entry && Array.isArray(entry.args) ? entry.args.map(String) : [];
  if (!entry || entry.command !== "node" || !args.some((arg) => arg.endsWith(`/${SERVER_ENTRY}`))) return { check: fail(name, `.mcp.json does not start node on the bundled ${SERVER_ENTRY}.`, fix), server: null };
  if (!manifest.userConfig || typeof manifest.userConfig !== "object" || !Object.hasOwn(manifest.userConfig, "exports_folder")) return { check: fail(name, ".claude-plugin/plugin.json has no exports_folder setting.", fix), server: null };
  if (typeof server.name !== "string" || typeof server.version !== "string") return { check: fail(name, "server/package.json has no name or no version.", fix), server: null };
  try {
    fs.readFileSync(path.join(pluginRoot, ...SERVER_ENTRY.split("/")));
  } catch {
    return { check: fail(name, `The bundled ${SERVER_ENTRY} is missing.`, fix), server: null };
  }
  return {
    check: pass(name, `${SETTINGS_FILES.join(", ")} are valid JSON. The plugin is version ${show(manifest.version, 20)}, and .mcp.json starts node on the bundled ${SERVER_ENTRY}.`),
    server: { name: server.name, version: server.version },
  };
}

// Starts the bundled server's handler on the exports folder and talks to it
// over the server's own line transport, with the three messages an MCP
// client opens with. Nothing leaves this process.
function checkServer(root, server) {
  const name = "Bundled MCP server";
  if (server === null) return fail(name, "Not checked, because the plugin's settings files could not be used.", "Fix the settings files first.");
  if (root === null) return fail(name, "Not started. The server needs the exports folder, and it could not be opened.", "Fix the exports folder first. The server does not start without it.");
  const messages = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "revops-doctor", version: "1" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
  ];
  const written = [];
  const listeners = {};
  let closed = false;
  try {
    const handler = createHandler({ root, serverInfo: { name: server.name, title: "GTM MCP Server", version: server.version }, log: () => {} });
    serve(handler, { input: { on: (event, listener) => (listeners[event] = listener) }, output: { write: (text) => written.push(text) }, onClose: () => (closed = true) });
    listeners.data(Buffer.from(messages.map((message) => JSON.stringify(message)).join("\n") + "\n", "utf8"));
    listeners.end();
  } catch {
    return fail(name, "The server's code stopped with an error when it was started.", "Install the plugin again from its official source.");
  }
  let replies;
  try {
    replies = written.join("").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return fail(name, "The server answered with something that is not JSON.", "Install the plugin again from its official source.");
  }
  const hello = replies.find((reply) => reply.id === 1);
  const list = replies.find((reply) => reply.id === 2);
  const tools = list && list.result && Array.isArray(list.result.tools) ? list.result.tools : [];
  if (!closed || replies.length !== 2 || !hello || !hello.result || !hello.result.serverInfo || tools.length === 0) {
    return fail(name, "The server started but did not answer the opening messages with a list of tools.", "Install the plugin again from its official source.");
  }
  const writers = tools.filter((tool) => !tool.annotations || tool.annotations.readOnlyHint !== true);
  if (writers.length > 0) return fail(name, `${plural(writers.length, "tool is", "tools are")} not marked read-only: ${named(writers.map((tool) => tool.name))}.`, "Install the plugin again from its official source.");
  return Object.assign(
    pass(name, `${show(hello.result.serverInfo.name, 60)} ${show(hello.result.serverInfo.version, 20)} started on the exports folder and listed ${plural(tools.length, "tool", "tools")}, every one marked read-only.`),
    { tools: tools.map((tool) => String(tool.name)) }
  );
}

// Runs every check. Returns the checks in the order they are printed.
function examine(folder, nodeVersion, pluginRoot) {
  const opened = checkFolder(folder);
  const settings = checkSettings(pluginRoot === undefined ? PLUGIN_ROOT : pluginRoot);
  return [checkNode(nodeVersion), opened.check, checkDataFiles(opened.root), checkRules(opened.root), settings.check, checkServer(opened.root, settings.server)];
}

// argv: the arguments after the script name. io: { out(line), err(line) }.
// Returns the exit code.
function run(argv, io) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    io.err(`doctor.js: ${error instanceof UsageError ? error.message : "could not read the arguments."}`);
    return 2;
  }
  if (options.help) {
    io.out(HELP);
    return 0;
  }
  let checks;
  try {
    checks = examine(options.folders[0], process.versions.node);
  } catch {
    io.err("doctor.js: stopped on an unexpected error. Nothing was changed.");
    return 2;
  }
  const failed = checks.filter((check) => !check.ok);
  const answer = failed.length === 0 ? `All ${checks.length} checks passed.` : `${failed.length} of ${checks.length} checks failed: ${failed.map((check) => check.name).join(", ")}.`;
  if (options.json) {
    io.out(JSON.stringify({ ok: failed.length === 0, answer, checks, note: "This command only read. It wrote no file, changed no setting, started no other program and sent nothing anywhere." }, null, 2));
    return failed.length === 0 ? 0 : 1;
  }
  io.out(`Answer: ${answer}`);
  io.out("");
  checks.forEach((check, index) => {
    io.out(`${check.ok ? "PASS" : "FAIL"}  ${index + 1}. ${check.name}: ${check.detail}`);
    if (!check.ok && check.fix) io.out(`      To fix: ${check.fix}`);
  });
  io.out("");
  io.out("This command only read. It wrote no file, changed no setting, started no other program and sent nothing anywhere.");
  io.out("Check 6 ran the bundled server's own code inside this process, so it does not show whether Claude Code has started the server in your session.");
  return failed.length === 0 ? 0 : 1;
}

module.exports = { run, examine, checkNode, MIN_NODE_MAJOR, SETTINGS_FILES };
if (require.main === module) {
  // Piping into a program that stops reading early, such as "head", is not an
  // error. The exit code still says whether a check failed.
  process.stdout.on("error", (error) => {
    if (error.code === "EPIPE") process.exit(process.exitCode || 0);
    throw error;
  });
  process.exitCode = run(process.argv.slice(2), { out: (line) => process.stdout.write(line + "\n"), err: (line) => process.stderr.write(line + "\n") });
}
