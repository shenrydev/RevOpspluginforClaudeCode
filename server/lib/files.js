// The only module that touches the file system, and it only reads.
// Every path a tool receives goes through resolveInside, which refuses
// anything that is not a regular file inside the root folder.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const csv = require("./csv.js");
const { UsageError, show, count } = require("./common.js");

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_ROWS = 500000;
const MAX_RUBRIC_BYTES = 64 * 1024;
const MAX_PATH_LENGTH = 1024;
// The most links followed by their text when working out where a path that
// is not there would lead.
const MAX_LINK_HOPS = 40;
const DATA_EXTENSIONS = [".csv", ".tsv", ".txt"];
const RUBRIC_EXTENSIONS = [".json"];
const LIST_MAX_DEPTH = 8;
const LIST_MAX_ENTRIES = 20000;
const SKIPPED_FOLDERS = ["node_modules"];

// True when `inner` is `outer` or sits somewhere below it. Both must already
// be absolute. path.relative compares the way the operating system does, so
// letter case is ignored on Windows.
function isInside(outer, inner) {
  const relative = path.relative(outer, inner);
  return relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

// A path relative to the root, written with forward slashes on every system.
function relativeName(root, full) {
  return path.relative(root, full).split(path.sep).join("/");
}

// Opens a root folder. Returns the object every tool reads files through.
// limits: used by tests to try the size and row limits with small files.
function openRoot(folder, limits) {
  const maxBytes = (limits && limits.maxBytes) || MAX_FILE_BYTES;
  const maxRows = (limits && limits.maxRows) || MAX_ROWS;
  if (typeof folder !== "string" || folder.trim() === "" || folder.includes("\u0000")) throw new UsageError("--root needs a folder name.");
  let root;
  try {
    root = fs.realpathSync(path.resolve(folder));
  } catch {
    throw new UsageError(`Cannot find the root folder ${show(folder, 200)}.`);
  }
  if (!fs.statSync(root).isDirectory()) throw new UsageError(`The root ${show(folder, 200)} is not a folder.`);
  // Serving a whole drive would make the root check meaningless.
  if (path.dirname(root) === root) throw new UsageError("The root cannot be the top of a drive. Name the folder that holds your exports.");

  // Where a path that is not there would be: the real path of its deepest
  // parent that exists, with the rest of the path after it. A link whose
  // target is not there is followed by its text, so it counts as where it
  // points. Nothing is opened. A chain of more than MAX_LINK_HOPS links, or
  // a link that points at itself, is taken to be where it was first found.
  function whereItLeads(target, hops) {
    try {
      return fs.realpathSync(target);
    } catch {
      // Not there, or a link to something that is not there.
    }
    const parent = path.dirname(target);
    if (parent === target) return target;
    const base = whereItLeads(parent, hops);
    const here = path.join(base, path.basename(target));
    let pointsTo = null;
    try {
      if (hops < MAX_LINK_HOPS && fs.lstatSync(here).isSymbolicLink()) pointsTo = fs.readlinkSync(here);
    } catch {
      // Not there at all.
    }
    return pointsTo === null ? here : whereItLeads(path.resolve(base, pointsTo), hops + 1);
  }

  // Turns a path argument into the real path of something inside the root.
  // kind: "file" or "folder". extensions: the file endings allowed.
  function resolveInside(given, kind, extensions) {
    if (typeof given !== "string" || given.trim() === "") throw new UsageError("A path must be text and cannot be empty.");
    if (given.includes("\u0000")) throw new UsageError("A path cannot contain a NUL character.");
    if (given.length > MAX_PATH_LENGTH) throw new UsageError(`A path can be at most ${count(MAX_PATH_LENGTH)} characters.`);
    const shown = show(given, 200);
    const outside = `${shown} is outside the root folder. Only files inside the root can be read.`;
    // First by the text of the path, so nothing outside the root is ever looked at.
    const resolved = path.resolve(root, given);
    if (!isInside(root, resolved)) throw new UsageError(outside);
    // Then by where it really is, so a link inside the root cannot lead out of it.
    let real;
    try {
      real = fs.realpathSync(resolved);
    } catch {
      // It is not there. Where it would be is worked out the same way, so a
      // link that leads outside the root gets the one answer a file outside
      // the root gets, whether or not anything is there.
      if (!isInside(root, whereItLeads(resolved, 0))) throw new UsageError(outside);
      throw new UsageError(`Cannot find ${shown} in the root folder.`);
    }
    if (!isInside(root, real)) throw new UsageError(outside);
    let stat;
    try {
      stat = fs.statSync(real);
    } catch {
      throw new UsageError(`Cannot find ${shown} in the root folder.`);
    }
    if (kind === "folder") {
      if (!stat.isDirectory()) throw new UsageError(`${shown} is not a folder.`);
      return { real, stat, shown, name: relativeName(root, real) || "." };
    }
    if (!stat.isFile()) throw new UsageError(`${shown} is not a regular file.`);
    const extension = path.extname(real).toLowerCase();
    if (!extensions.includes(extension)) throw new UsageError(`${shown} cannot be read. This tool reads files that end in ${extensions.join(", ")}.`);
    return { real, stat, shown, name: relativeName(root, real) };
  }

  // Reads a file inside the root as UTF-8 text, after checking its size and
  // that it is text. A file over the limit is refused, never cut short.
  function readText(given, extensions, limit, tooBig) {
    const found = resolveInside(given, "file", extensions);
    const bytesAllowed = limit || maxBytes;
    const refusal = `${found.shown} ${tooBig || "is over the 50 MB limit. Split it and run each part."}`;
    if (found.stat.size > bytesAllowed) throw new UsageError(refusal);
    let bytes;
    try {
      bytes = fs.readFileSync(found.real);
    } catch (error) {
      throw new UsageError(`Could not read ${found.shown}: ${show(error && error.code, 20) || "unknown error"}.`);
    }
    if (bytes.length > bytesAllowed) throw new UsageError(refusal);
    if (bytes.includes(0)) throw new UsageError(`${found.shown} is not plain text. Save it as a UTF-8 CSV or text file.`);
    const text = bytes.toString("utf8");
    return { name: found.name, shown: show(found.name, 200), text: text.charCodeAt(0) === 0xfeff ? text.slice(1) : text };
  }

  // Turns CSV text into { headers, rows }. A file past the row limit is
  // refused, because numbers from part of a file would mislead.
  function parseTable(shown, text) {
    const parsed = csv.parse(text, { maxRows });
    if (!parsed.ok) throw new UsageError(`${shown}: ${parsed.message}`);
    if (parsed.truncated) throw new UsageError(`${shown} has more than ${count(maxRows)} rows. Split it and run each part.`);
    return { headers: parsed.headers, rows: parsed.rows, rowNumbers: parsed.rowNumbers, headerRow: parsed.headerRow, delimiter: parsed.delimiter };
  }

  // Reads a data file inside the root into { name, shown, headers, rows }.
  function loadTable(given) {
    const read = readText(given, DATA_EXTENSIONS);
    return Object.assign({ name: read.name, shown: read.shown }, parseTable(read.shown, read.text));
  }

  function readData(given) {
    return readText(given, DATA_EXTENSIONS);
  }

  function readRubric(given) {
    return readText(given, RUBRIC_EXTENSIONS, MAX_RUBRIC_BYTES, "is too large for a rubric. The limit is 64 KB.");
  }

  // Routing rules are a small .json file, read under the same limit as a rubric.
  function readRules(given) {
    return readText(given, RUBRIC_EXTENSIONS, MAX_RUBRIC_BYTES, "is too large for a rules file. The limit is 64 KB.");
  }

  // Lists the data files under the root, or under one folder in it. Links are
  // not followed and not listed. Hidden folders are skipped. Returns
  // { folder, files, total, capped }, the files sorted by path.
  function listFiles(given, limit) {
    const start = given === undefined ? { real: root, name: "." } : resolveInside(given, "folder");
    const files = [];
    let entriesSeen = 0;
    let stoppedEarly = false;
    const walk = (folder, depth) => {
      let entries;
      try {
        entries = fs.readdirSync(folder, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const entry of entries) {
        if (++entriesSeen > LIST_MAX_ENTRIES) {
          stoppedEarly = true;
          return;
        }
        const full = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (entry.name.startsWith(".") || SKIPPED_FOLDERS.includes(entry.name)) continue;
          if (depth >= LIST_MAX_DEPTH) {
            stoppedEarly = true;
            continue;
          }
          walk(full, depth + 1);
          if (entriesSeen > LIST_MAX_ENTRIES) return;
        } else if (entry.isFile() && DATA_EXTENSIONS.includes(path.extname(entry.name).toLowerCase())) {
          let stat;
          try {
            stat = fs.lstatSync(full);
          } catch {
            continue;
          }
          if (!stat.isFile()) continue;
          files.push({ path: relativeName(root, full), bytes: stat.size, modified: new Date(stat.mtimeMs).toISOString().slice(0, 19) + "Z" });
        }
      }
    };
    walk(start.real, 1);
    files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return { folder: start.name, files: files.slice(0, limit), total: files.length, capped: files.length > limit, stoppedEarly };
  }

  return { root, maxBytes, maxRows, resolveInside, loadTable, readData, readRubric, readRules, parseTable, listFiles };
}

module.exports = { openRoot, isInside, MAX_FILE_BYTES, MAX_ROWS, MAX_RUBRIC_BYTES, MAX_PATH_LENGTH, DATA_EXTENSIONS, RUBRIC_EXTENSIONS };
