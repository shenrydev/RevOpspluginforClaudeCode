#!/usr/bin/env node
// Checks that the plugin can run on this machine and says pass or fail for
// each thing it looked at: the Node version, the exports folder, the rules
// and settings files, and the bundled MCP server.
// It reads and never writes. It starts no other program and opens no network
// connection. The server check runs the bundled server's own code inside this
// process, over the same line transport the real server uses. The server's
// start file is read as text and is never run. Every bundled file is read
// and held to the SHA-256 that upstream.json lists for it.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// The files of the bundled server this program uses, with what it uses from
// each and the kind of thing that must be. Each is loaded inside a try, and
// what it exports is looked at before it is used, so a file that is broken,
// missing or empty, or a Node too old to read one, is a failed check in plain
// words and not a stack trace.
const SERVER_FILES = [
  // A file comes after the files it loads, so when one is broken it is the one named.
  ["common", () => require("../../../server/lib/common.js"), { UsageError: "function", show: "function", plural: "function" }],
  ["files", () => require("../../../server/lib/files.js"), { openRoot: "function", DATA_EXTENSIONS: "list", RUBRIC_EXTENSIONS: "list", MAX_PATH_LENGTH: "number" }],
  ["score", () => require("../../../server/lib/score.js"), { parseRubric: "function" }],
  ["routing", () => require("../../../server/lib/routing.js"), { parseRules: "function" }],
  ["stdio", () => require("../../../server/lib/stdio.js"), { serve: "function" }],
  ["protocol", () => require("../../../server/lib/protocol.js"), { createHandler: "function" }],
];
// True when a value a server file exports is the kind of thing this program uses it as.
const isKind = (value, kind) => (kind === "list" ? Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string") : kind === "number" ? Number.isInteger(value) && value > 0 : typeof value === kind);

// What is used when the server's code cannot be loaded. A test holds the
// three values equal to the server's own.
const FALLBACK = {
  DATA_EXTENSIONS: [".csv", ".tsv", ".txt"],
  RUBRIC_EXTENSIONS: [".json"],
  MAX_PATH_LENGTH: 1024,
  // Keeps the plain printable characters and nothing else.
  show: (value, max) => {
    const text = String(value === null || value === undefined ? "" : value).replace(/[^\x20-\x7e]/g, " ").trim();
    return max && text.length > max ? text.slice(0, max - 3) + "..." : text;
  },
  plural: (number, one, many) => `${number} ${number === 1 ? one : many}`,
  UsageError: class UsageError extends Error {},
};

// Returns { lib, problem }: the loaded files by name, or null and what went wrong.
function loadServer() {
  const lib = {};
  for (const [name, load, uses] of SERVER_FILES) {
    try {
      lib[name] = load();
    } catch (error) {
      return { lib: null, problem: `server/lib/${name}.js could not be loaded (${FALLBACK.show(error && (error.code || error.name), 40) || "unknown error"})` };
    }
    // A file that is empty, or was replaced, loads without an error and
    // exports nothing of use. That counts as not loaded, with the file named.
    const exported = lib[name];
    if ((typeof exported !== "object" && typeof exported !== "function") || exported === null) return { lib: null, problem: `server/lib/${name}.js could not be loaded (it exports nothing)` };
    const missing = Object.keys(uses).find((key) => !isKind(exported[key], uses[key]));
    if (missing !== undefined) return { lib: null, problem: `server/lib/${name}.js could not be loaded (it does not export ${missing})` };
  }
  return { lib, problem: null };
}

const SERVER = loadServer();
const LOADED = SERVER.lib !== null;
const { DATA_EXTENSIONS, RUBRIC_EXTENSIONS, MAX_PATH_LENGTH } = LOADED ? SERVER.lib.files : FALLBACK;
const { UsageError, show, plural } = LOADED ? SERVER.lib.common : FALLBACK;
const NOT_LOADED = "Not checked, because the bundled server's code could not be loaded.";
const REINSTALL = "Install the plugin again from its official source.";
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

// The oldest Node this plugin runs on. The same number as "engines" in package.json.
const MIN_NODE_MAJOR = 20;
// The plugin's own folder: this file is in skills/doctor/scripts.
const PLUGIN_ROOT = path.join(__dirname, "..", "..", "..");
// The plugin's own settings files, and the server's package file, which names its version.
const SETTINGS_FILES = [".claude-plugin/plugin.json", ".mcp.json", "server/package.json"];
const SERVER_ENTRY = "server/bin/gtm-mcp.js";
// The list of every file copied into the plugin, with the SHA-256 of each.
const BUNDLE_LIST = "upstream.json";
// The folders that hold copies and nothing else, apart from this program.
const BUNDLED_FOLDERS = ["sample", "server"];
const SKILLS_FOLDER = "skills";
const SKILL_PARTS = ["sample", "scripts"];
const OWN_SCRIPT = "skills/doctor/scripts/doctor.js";
// The most files looked at under the bundled folders. The plugin ships 151.
const MAX_BUNDLED = 5000;
// The arguments .mcp.json gives the server, and no others. Claude Code fills in the two names.
const SERVER_ARGS = ["${CLAUDE_PLUGIN_ROOT}/" + SERVER_ENTRY, "--root", "${user_config.exports_folder}"];
// What the start file must load from the server, and call, to start it. These
// are the same three files the server check below runs.
const START_NEEDS = [
  ["files.js", "openRoot"],
  ["protocol.js", "createHandler"],
  ["stdio.js", "serve"],
];
// The setting as Claude Code leaves it when no folder was chosen.
const UNFILLED = /^\$\{user_config\.[A-Za-z0-9_]+\}$/;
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
  3. The exports folder holds at least one data file (${FALLBACK.DATA_EXTENSIONS.join(", ")}).
  4. The rules and rubric files (${FALLBACK.RUBRIC_EXTENSIONS.join(", ")}) in the exports folder are valid JSON
     of at most 64 KB. At most ${MAX_JSON_FILES} are checked, and the line says so when
     there are more.
  5. The plugin's own settings files are valid JSON, .mcp.json starts node on
     the bundled server and nothing else, the server's start file, read
     as text, loads the server's code and calls it, and every bundled file
     of the server, the skills and the samples is the file upstream.json
     lists, by its SHA-256, with no file added.
  6. The bundled MCP server's code runs on that folder inside this process
     and lists its tools.

Options:
  --json   Print the result as JSON.
  --help   Show this text.

It only reads. It writes no file, changes no setting, starts no other
program and sends nothing anywhere. Check 6 runs the bundled server's own
code inside this process, and check 5 reads the server's start file and
the other bundled files without running them. The server is not started as a separate program, so this does
not show whether Claude Code has started the server in your session.
The search for files does not look in folders more than ${MAX_DEPTH - 1} levels below the
exports folder and stops after 20,000 files and folders. A check that
reached a limit says so.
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
  if (folder === undefined || folder.trim() === "" || UNFILLED.test(folder.trim())) {
    return { check: fail(name, "No exports folder was given, or the setting is not filled in.", fix), root: null };
  }
  let root = null;
  if (LOADED) {
    try {
      root = SERVER.lib.files.openRoot(folder);
    } catch (error) {
      return { check: fail(name, error instanceof UsageError ? error.message.replace(/^--root needs a folder name\.$/, "The folder name is empty or cannot be used.") : "The folder could not be opened.", fix), root: null };
    }
  }
  try {
    fs.readdirSync(LOADED ? root.root : path.resolve(folder));
  } catch (error) {
    const code = show(error && error.code, 20) || "unknown error";
    if (!LOADED) return { check: fail(name, `${show(folder, 200)} could not be opened as a folder (${code}).`, fix), root: null };
    return { check: fail(name, `${show(folder, 200)} is there, but it cannot be read (${code}).`, "Give your user account permission to read the folder."), root: null };
  }
  return { check: pass(name, `${show(folder, 200)} exists, is a folder and can be read.${LOADED ? "" : " The server's own guard for the folder was not applied, because the bundled server's code could not be loaded."}`), root };
}

function checkDataFiles(root) {
  const name = "Data files";
  if (!LOADED) return fail(name, NOT_LOADED, REINSTALL);
  if (root === null) return fail(name, "Not checked, because the exports folder could not be opened.", "Fix the exports folder first.");
  const listed = root.listFiles(undefined, MAX_NAMED);
  // The server's own search has the same two limits, and says when it reached one, not which.
  const limit = `The search does not look in folders more than ${MAX_DEPTH - 1} levels below the exports folder and stops after ${plural(MAX_ENTRIES, "file", "files")} and folders, and it reached one of those limits.`;
  const reads = `The plugin reads files that end in ${DATA_EXTENSIONS.join(", ")}.`;
  if (listed.total === 0 && listed.stoppedEarly) return Object.assign(fail(name, `No data file was found in the part of the exports folder that was looked in. ${limit} ${reads}`, `Put at least one CSV export in the exports folder, no more than ${MAX_DEPTH - 1} folders down.`), { capped: true });
  if (listed.total === 0) return fail(name, `No data file was found. ${reads}`, "Put at least one CSV export in the exports folder.");
  const found = `${plural(listed.total, "data file", "data files")} found: ${named(listed.files.map((file) => file.path))}${listed.total > MAX_NAMED ? `, and ${listed.total - MAX_NAMED} more` : ""}.`;
  if (listed.stoppedEarly) return Object.assign(pass(name, `${found} ${limit} There may be more data files than were counted.`), { capped: true });
  return pass(name, found);
}

// The .json files under the exports folder, as paths relative to it. Links
// are not followed. Hidden folders and node_modules are skipped. Returns
// { files, notes }. Each note is one sentence about a limit that stopped the
// search or a folder that was not looked in. With no note, files is every one.
function jsonFiles(rootPath) {
  const files = [];
  const hit = { more: false, entries: false, depth: false, unread: 0 };
  let seen = 0;
  const walk = (folder, relative, depth) => {
    let entries;
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      hit.unread += 1;
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (hit.more || hit.entries) return;
      if (++seen > MAX_ENTRIES) {
        hit.entries = true;
        return;
      }
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIPPED_FOLDERS.includes(entry.name)) continue;
        if (depth >= MAX_DEPTH) hit.depth = true;
        else walk(path.join(folder, entry.name), next, depth + 1);
      } else if (entry.isFile() && RUBRIC_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) {
        if (files.length >= MAX_JSON_FILES) hit.more = true;
        else files.push(next);
      }
    }
  };
  walk(rootPath, "", 1);
  const notes = [];
  if (hit.more) notes.push(`Only the first ${MAX_JSON_FILES} .json files were checked. There are more, and they were not checked.`);
  if (hit.entries) notes.push(`The search stopped after ${plural(MAX_ENTRIES, "file", "files")} and folders, so the rest of the exports folder was not looked in.`);
  if (hit.depth) notes.push(`Folders more than ${MAX_DEPTH - 1} levels below the exports folder were not looked in.`);
  if (hit.unread > 0) notes.push(`${plural(hit.unread, "folder", "folders")} inside the exports folder could not be opened, and ${hit.unread === 1 ? "was" : "were"} not looked in.`);
  return { files, notes };
}

// Why one .json file cannot be used, as words that always name the file.
function unusable(file, error) {
  const shown = show(file, 120);
  if (file.length > MAX_PATH_LENGTH) return `${shown} has a path of more than 1,024 characters, so no tool can open it. Its name ends in ${show(file.slice(file.lastIndexOf("/") + 1), 120)}`;
  if (!(error instanceof UsageError)) return `${shown} could not be read`;
  // A name with a byte that is not valid UTF-8 comes back with U+FFFD in its
  // place. That name is not the file's name, so looking it up finds nothing.
  if (file.includes("\ufffd") && error.message.startsWith("Cannot find ")) return `${shown} has a name that cannot be read as text, so no tool can open it by that name`;
  const message = error.message.replace(/\.$/, "");
  return message.includes(show(file, 200)) ? message : `${shown} cannot be used. ${message}`;
}

// Each .json file in the exports folder is read through the server's guard,
// under the server's 64 KB limit, and must be valid JSON.
function checkRules(root) {
  const name = "Rules and rubric files";
  if (!LOADED) return fail(name, NOT_LOADED, REINSTALL);
  if (root === null) return fail(name, "Not checked, because the exports folder could not be opened.", "Fix the exports folder first.");
  const { files, notes } = jsonFiles(root.root);
  // A check that reached a limit says so, and is marked in the JSON result.
  const noted = (check) => (notes.length > 0 ? Object.assign(check, { detail: `${check.detail} ${notes.join(" ")}`, capped: true }) : check);
  const needs = "Account scoring and the lead routing audit each need one that you write.";
  if (files.length === 0 && notes.length > 0) return Object.assign(pass(name, `No .json file was found in the part of the exports folder that was looked in. ${notes.join(" ")} ${needs}`), { capped: true });
  if (files.length === 0) return pass(name, `No .json file is in the exports folder, so there is nothing to check. ${needs}`);
  const kinds = { rubric: [], rules: [], other: [] };
  const broken = [];
  files.forEach((file) => {
    let text;
    try {
      text = root.readRules(file).text;
    } catch (error) {
      broken.push(unusable(file, error));
      return;
    }
    try {
      JSON.parse(text);
    } catch {
      broken.push(`${show(file, 120)} is not valid JSON`);
      return;
    }
    if (SERVER.lib.score.parseRubric(text).ok) kinds.rubric.push(file);
    else if (SERVER.lib.routing.parseRules(text).ok) kinds.rules.push(file);
    else kinds.other.push(file);
  });
  if (broken.length > 0) {
    return noted(fail(name, `${plural(broken.length, "file", "files")} of ${files.length} cannot be used. ${broken.slice(0, MAX_NAMED).join(". ")}${broken.length > MAX_NAMED ? `. And ${broken.length - MAX_NAMED} more` : ""}.`, "Correct each file named here, or move it out of the exports folder. This command does not change a file."));
  }
  const parts = [];
  if (kinds.rubric.length > 0) parts.push(`${plural(kinds.rubric.length, "reads", "read")} as a scoring rubric (${named(kinds.rubric)})`);
  if (kinds.rules.length > 0) parts.push(`${plural(kinds.rules.length, "reads", "read")} as routing rules (${named(kinds.rules)})`);
  if (kinds.other.length > 0) parts.push(`${plural(kinds.other.length, "is", "are")} valid JSON that no tool here would accept as a rubric or as routing rules (${named(kinds.other)})`);
  return noted(pass(name, `${plural(files.length, ".json file is", ".json files are")} valid JSON: ${parts.join(", ")}.`));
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

// What in .mcp.json differs from the one entry the plugin ships: one server
// named gtm, the command node, the three arguments and nothing else. Returns
// a sentence without its full stop, or null when nothing differs.
function mcpDifference(mcp) {
  const servers = mcp.mcpServers;
  if (!isObject(servers) || !has(servers, "gtm") || !isObject(servers.gtm)) return "It has no server named gtm";
  const others = Object.keys(servers).filter((key) => key !== "gtm");
  if (others.length > 0) return `It names ${plural(others.length, "server", "servers")} other than gtm: ${named(others)}`;
  const outside = Object.keys(mcp).filter((key) => key !== "mcpServers");
  if (outside.length > 0) return `It has ${plural(outside.length, "setting", "settings")} other than mcpServers: ${named(outside)}`;
  const entry = servers.gtm;
  const extra = Object.keys(entry).filter((key) => key !== "command" && key !== "args");
  if (extra.length > 0) return `The gtm server has ${plural(extra.length, "setting", "settings")} other than command and args: ${named(extra)}`;
  if (typeof entry.command !== "string") return "The command of the gtm server is not text";
  if (entry.command !== "node") return `The command of the gtm server is ${show(entry.command, 120)}, not node`;
  if (!Array.isArray(entry.args)) return "The gtm server has no list of arguments";
  const args = entry.args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)));
  if (args.length !== SERVER_ARGS.length) return `The gtm server is given ${plural(args.length, "argument", "arguments")}, not the ${SERVER_ARGS.length} expected: ${args.map((arg) => show(arg, 120)).join(", ")}`;
  const wrong = SERVER_ARGS.findIndex((expected, index) => entry.args[index] !== expected);
  if (wrong !== -1) return `Argument ${wrong + 1} of the gtm server is ${show(args[wrong], 120)}, not ${SERVER_ARGS[wrong]}`;
  return null;
}

// What is wrong with the server's start file, from its text alone. The file
// is never run here: loading it would start the server. Returns a sentence
// without its full stop, or null when the file loads the server's code and
// calls it. This cannot show an error that only happens when the file runs.
function startDifference(text) {
  const code = String(text)
    .replace(/^#!.*$/m, "")
    .replace(/\/\*[^]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  if (code.trim() === "") return "is empty";
  for (const [file, entry] of START_NEEDS) {
    if (!new RegExp(`\\brequire\\(\\s*["']\\.\\./lib/${file.replace(".", "\\.")}["']\\s*\\)`).test(code)) return `does not load ../lib/${file}`;
    if (!new RegExp(`\\b${entry}\\s*\\(`).test(code)) return `loads ../lib/${file} but never calls ${entry}`;
  }
  if (!/^main\(\);?\s*$/m.test(code)) return "never calls its main function";
  return null;
}

// Every file under the folders that hold copies, as paths from the plugin's
// folder with forward slashes. Links are not followed: a link is listed by
// its own name, so it shows as a file that is not on the list. Returns
// { files, capped }.
function bundledFiles(pluginRoot) {
  const files = [];
  let capped = false;
  // What a folder of the plugin holds, or nothing when it cannot be listed.
  const entriesOf = (relative) => {
    try {
      return fs.readdirSync(path.join(pluginRoot, ...relative.split("/")), { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const walk = (relative) => {
    for (const entry of entriesOf(relative)) {
      if (files.length >= MAX_BUNDLED) {
        capped = true;
        return;
      }
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else files.push(next);
    }
  };
  BUNDLED_FOLDERS.forEach((folder) => walk(folder));
  // With no skills folder every listed skill file is reported as missing.
  const skills = entriesOf(SKILLS_FOLDER).filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  skills.forEach((skill) => SKILL_PARTS.forEach((part) => walk(`${SKILLS_FOLDER}/${skill}/${part}`)));
  return { files: files.filter((file) => file !== OWN_SCRIPT).sort(), capped };
}

// Holds every bundled file to the SHA-256 that upstream.json lists for it,
// and looks for a file in a bundled folder that is not on the list. Each file
// is read, never run. A file checked out with Windows line ends is hashed
// with them taken off, as the list says. Returns { listed, problem }: problem
// is null when every file is the listed one and none was added.
function bundleDifference(pluginRoot) {
  const cannot = "so the bundled files cannot be checked against it.";
  const list = readSetting(pluginRoot, BUNDLE_LIST);
  if (list.problem) return { listed: 0, problem: `${list.problem}, ${cannot}` };
  const wanted = isObject(list.data.files) ? Object.keys(list.data.files) : [];
  const usable = wanted.length > 0 && wanted.every((file) => /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(file) && typeof list.data.files[file] === "string" && /^[0-9a-f]{64}$/.test(list.data.files[file]));
  if (!usable) return { listed: 0, problem: `${BUNDLE_LIST} does not list the bundled files with a SHA-256 for each, so they cannot be checked against it.` };
  const wrong = [];
  wanted.sort().forEach((file) => {
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(pluginRoot, ...file.split("/")));
    } catch {
      wrong.push(`${file} (missing)`);
      return;
    }
    const found = crypto.createHash("sha256").update(bytes.toString("latin1").replace(/\r\n/g, "\n"), "latin1").digest("hex");
    if (found !== list.data.files[file]) wrong.push(`${file} (changed)`);
  });
  const there = bundledFiles(pluginRoot);
  const extra = there.files.filter((file) => !has(list.data.files, file));
  const parts = [];
  if (wrong.length > 0) parts.push(`${wrong.length} of the ${wanted.length} bundled files listed in ${BUNDLE_LIST} ${wrong.length === 1 ? "is" : "are"} missing or changed: ${named(wrong)}.`);
  if (extra.length > 0) parts.push(`${plural(extra.length, "file in the bundled folders is", "files in the bundled folders are")} not listed in ${BUNDLE_LIST}: ${named(extra)}.`);
  if (there.capped) parts.push(`The bundled folders hold more than ${MAX_BUNDLED} files, and the rest were not looked at.`);
  if (parts.length === 0) return { listed: wanted.length, problem: null };
  return { listed: wanted.length, problem: `${parts.join(" ")} The plugin's files are not the ones it shipped with, so nothing past this point was run.` };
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
  const differs = mcpDifference(mcp);
  if (differs !== null) return { check: fail(name, `.mcp.json does not start node on the bundled ${SERVER_ENTRY}. ${differs}.`, fix), server: null };
  if (!isObject(manifest.userConfig) || !has(manifest.userConfig, "exports_folder")) return { check: fail(name, ".claude-plugin/plugin.json has no exports_folder setting.", fix), server: null };
  if (typeof server.name !== "string" || typeof server.version !== "string") return { check: fail(name, "server/package.json has no name or no version.", fix), server: null };
  let start;
  try {
    start = fs.readFileSync(path.join(pluginRoot, ...SERVER_ENTRY.split("/")), "utf8");
  } catch {
    return { check: fail(name, `The bundled ${SERVER_ENTRY} is missing.`, fix), server: null };
  }
  const unfit = startDifference(start);
  if (unfit !== null) return { check: fail(name, `The bundled ${SERVER_ENTRY} ${unfit}, so the server cannot start.`, fix), server: null };
  // The words of the start file can be right in a file that cannot start, and
  // a file of the server this program never loads can be empty. So every
  // bundled file is held to the list the plugin ships.
  const bundle = bundleDifference(pluginRoot);
  if (bundle.problem !== null) return { check: fail(name, bundle.problem, fix), server: null, bundle: false };
  return {
    check: pass(name, `${SETTINGS_FILES.join(", ")} are valid JSON. The plugin is version ${show(manifest.version, 20)}. .mcp.json starts node on the bundled ${SERVER_ENTRY} with the exports folder and nothing else. That start file was read, not run: it loads the server's code and calls it. All ${bundle.listed} bundled files listed in ${BUNDLE_LIST} were read and match their SHA-256, and no other file is in the bundled folders.`),
    server: { name: server.name, version: server.version },
  };
}

// Runs the bundled server's handler on the exports folder, inside this
// process, and talks to it over the server's own line transport, with the
// three messages an MCP client opens with. Nothing leaves this process, and
// the server is not started as a program of its own.
function checkServer(root, server, bundle) {
  const name = "Bundled MCP server";
  if (!LOADED) return fail(name, `The bundled server's code could not be loaded, so it cannot run here. ${SERVER.problem}.`, `Check that Node is version ${MIN_NODE_MAJOR} or newer, then install the plugin again from its official source.`);
  if (server === null && bundle === false) return fail(name, "Not run, because a bundled file is missing or changed. See check 5.", REINSTALL);
  if (server === null) return fail(name, "Not checked, because the plugin's settings files could not be used.", "Fix the settings files first.");
  if (root === null) return fail(name, "Not run. The server's code needs the exports folder, and it could not be opened.", "Fix the exports folder first. The server does not start without it.");
  const { createHandler } = SERVER.lib.protocol;
  const { serve } = SERVER.lib.stdio;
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
    return fail(name, "The server's code stopped with an error when it was run inside this process.", REINSTALL);
  }
  let replies;
  try {
    replies = written.join("").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch {
    return fail(name, "The server's code answered with something that is not JSON.", REINSTALL);
  }
  const hello = replies.find((reply) => reply.id === 1);
  const list = replies.find((reply) => reply.id === 2);
  const tools = list && list.result && Array.isArray(list.result.tools) ? list.result.tools : [];
  if (!closed || replies.length !== 2 || !hello || !hello.result || !hello.result.serverInfo || tools.length === 0) {
    return fail(name, "The server's code ran but did not answer the opening messages with a list of tools.", REINSTALL);
  }
  const writers = tools.filter((tool) => !tool.annotations || tool.annotations.readOnlyHint !== true);
  if (writers.length > 0) return fail(name, `${plural(writers.length, "tool is", "tools are")} not marked read-only: ${named(writers.map((tool) => tool.name))}.`, REINSTALL);
  return Object.assign(
    ranHere(pass(name, `The code of ${show(hello.result.serverInfo.name, 60)} ${show(hello.result.serverInfo.version, 20)} ran inside this process on the exports folder and listed ${plural(tools.length, "tool", "tools")}, every one marked read-only. The server was not started as a separate program.`)),
    { tools: tools.map((tool) => String(tool.name)) }
  );
}

// Marks the server check as one that ran the server's code. The mark is not
// listed with the check's own keys, so the JSON result does not carry it.
function ranHere(check) {
  return Object.defineProperty(check, "ran", { value: true, enumerable: false });
}

// Runs every check. Returns the checks in the order they are printed.
function examine(folder, nodeVersion, pluginRoot) {
  const opened = checkFolder(folder);
  const settings = checkSettings(pluginRoot === undefined ? PLUGIN_ROOT : pluginRoot);
  return [checkNode(nodeVersion), opened.check, checkDataFiles(opened.root), checkRules(opened.root), settings.check, checkServer(opened.root, settings.server, settings.bundle)];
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
  // Whether the last check ran the server's code, which it does only when it passed.
  const serverCodeRan = checks[checks.length - 1].ran === true;
  const answer = failed.length === 0 ? `All ${checks.length} checks passed.` : `${failed.length} of ${checks.length} checks failed: ${failed.map((check) => check.name).join(", ")}.`;
  if (options.json) {
    io.out(JSON.stringify({ ok: failed.length === 0, answer, checks, serverCodeRan, note: "This command only read. It wrote no file, changed no setting, started no other program and sent nothing anywhere." }, null, 2));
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
  if (serverCodeRan) io.out("Check 6 ran the bundled server's code inside this process, and check 5 read the server's start file without running it. The server was not started as a separate program, so it does not show whether Claude Code has started the server in your session.");
  else io.out("Check 6 did not run the bundled server's code, so this run does not show that the server's code works on your exports folder. No check started the server as a separate program.");
  return failed.length === 0 ? 0 : 1;
}

module.exports = { run, examine, checkNode, MIN_NODE_MAJOR, SETTINGS_FILES, FALLBACK };
if (require.main === module) {
  // Piping into a program that stops reading early, such as "head", is not an
  // error. The exit code still says whether a check failed.
  process.stdout.on("error", (error) => {
    if (error.code === "EPIPE") process.exit(process.exitCode || 0);
    throw error;
  });
  process.exitCode = run(process.argv.slice(2), { out: (line) => process.stdout.write(line + "\n"), err: (line) => process.stderr.write(line + "\n") });
}
