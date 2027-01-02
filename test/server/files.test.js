// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
// The root folder check: what can be read, and everything that cannot.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const files = require("../../server/lib/files.js");
const { UsageError } = require("../../server/lib/common.js");

// A temp folder with a root inside it and a secret file beside the root.
function sandbox(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-files-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const rootDir = path.join(base, "exports");
  fs.mkdirSync(path.join(rootDir, "sub"), { recursive: true });
  fs.writeFileSync(path.join(rootDir, "deals.csv"), "Name,Stage\nA,Open\nB,Won\n");
  fs.writeFileSync(path.join(rootDir, "sub", "leads.tsv"), "Name\tOwner\nA\tB\n");
  fs.writeFileSync(path.join(rootDir, "links.txt"), "https://a.example/?utm_source=x\n");
  fs.writeFileSync(path.join(rootDir, "rubric.json"), "{}");
  fs.writeFileSync(path.join(rootDir, "notes.md"), "not a data file\n");
  fs.writeFileSync(path.join(base, "secret.csv"), "Key,Value\napi,hunter2\n");
  fs.mkdirSync(path.join(base, "exports-other"));
  fs.writeFileSync(path.join(base, "exports-other", "x.csv"), "a,b\n1,2\n");
  return { base, rootDir, root: files.openRoot(rootDir) };
}

// Makes a link, or skips the test where the system does not allow links.
function link(t, target, at, type) {
  try {
    fs.symlinkSync(target, at, type);
    return true;
  } catch (error) {
    if (["EPERM", "EACCES", "ENOSYS", "UNKNOWN"].includes(error.code)) {
      t.skip("this system does not allow making links");
      return false;
    }
    throw error;
  }
}

const refuses = (action, pattern) =>
  assert.throws(action, (error) => {
    assert.ok(error instanceof UsageError, `expected a UsageError, got ${error && error.stack}`);
    assert.match(error.message, pattern);
    return true;
  });

test("the limits are 50 MB, 500,000 rows and 64 KB for a rubric", () => {
  assert.equal(files.MAX_FILE_BYTES, 50 * 1024 * 1024);
  assert.equal(files.MAX_ROWS, 500000);
  assert.equal(files.MAX_RUBRIC_BYTES, 64 * 1024);
  assert.deepEqual(files.DATA_EXTENSIONS, [".csv", ".tsv", ".txt"]);
  assert.deepEqual(files.RUBRIC_EXTENSIONS, [".json"]);
});

test("openRoot needs a folder that exists", (t) => {
  const { rootDir, base } = sandbox(t);
  refuses(() => files.openRoot(path.join(base, "missing")), /Cannot find the root folder/);
  refuses(() => files.openRoot(path.join(rootDir, "deals.csv")), /is not a folder/);
  refuses(() => files.openRoot(""), /--root needs a folder name/);
  refuses(() => files.openRoot("a\u0000b"), /--root needs a folder name/);
  refuses(() => files.openRoot(undefined), /--root needs a folder name/);
  refuses(() => files.openRoot(path.parse(rootDir).root), /top of a drive/);
});

test("reads files inside the root by relative or absolute path", (t) => {
  const { root, rootDir } = sandbox(t);
  const table = root.loadTable("deals.csv");
  assert.deepEqual(table.headers, ["Name", "Stage"]);
  assert.equal(table.rows.length, 2);
  assert.equal(table.name, "deals.csv");
  assert.equal(root.loadTable(path.join(rootDir, "deals.csv")).rows.length, 2);
  assert.equal(root.loadTable("sub/leads.tsv").name, "sub/leads.tsv");
  assert.equal(root.loadTable("sub/leads.tsv").delimiter, "\t");
  assert.equal(root.loadTable("sub/../deals.csv").name, "deals.csv");
  assert.equal(root.loadTable("./deals.csv").name, "deals.csv");
});

test("refuses .. paths that leave the root", (t) => {
  const { root } = sandbox(t);
  ["../secret.csv", "sub/../../secret.csv", "../exports-other/x.csv", "..", "../", "sub/../.."].forEach((given) => {
    refuses(() => root.loadTable(given), /is outside the root folder/);
  });
  if (process.platform === "win32") refuses(() => root.loadTable("..\\secret.csv"), /is outside the root folder/);
});

test("refuses absolute paths outside the root, also a sibling folder whose name starts the same", (t) => {
  const { root, base } = sandbox(t);
  refuses(() => root.loadTable(path.join(base, "secret.csv")), /is outside the root folder/);
  refuses(() => root.loadTable(path.join(base, "exports-other", "x.csv")), /is outside the root folder/);
  refuses(() => root.loadTable(path.join(os.tmpdir(), "nothing-here.csv")), /is outside the root folder/);
  refuses(() => root.loadTable(process.platform === "win32" ? "C:\\Windows\\win.ini" : "/etc/passwd"), /is outside the root folder/);
});

test("a path outside the root gets the same answer whether or not it exists", (t) => {
  const { root, base } = sandbox(t);
  const message = (given) => {
    try {
      root.loadTable(given);
    } catch (error) {
      return error.message.replace(given, "PATH");
    }
    return "no error";
  };
  assert.equal(message(path.join(base, "secret.csv")), message(path.join(base, "absent.csv")));
});

test("refuses NUL bytes, empty paths, very long paths and paths that are not text", (t) => {
  const { root } = sandbox(t);
  refuses(() => root.loadTable("deals.csv\u0000.txt"), /NUL character/);
  refuses(() => root.loadTable("\u0000"), /NUL character/);
  refuses(() => root.loadTable(""), /cannot be empty/);
  refuses(() => root.loadTable("   "), /cannot be empty/);
  refuses(() => root.loadTable("a".repeat(2000) + ".csv"), /at most 1,024 characters/);
  refuses(() => root.loadTable(42), /must be text/);
  refuses(() => root.loadTable(null), /must be text/);
  refuses(() => root.loadTable(["deals.csv"]), /must be text/);
});

test("refuses a missing file, a folder and a file type it does not read", (t) => {
  const { root } = sandbox(t);
  refuses(() => root.loadTable("absent.csv"), /Cannot find absent\.csv in the root folder/);
  refuses(() => root.loadTable("sub"), /is not a regular file/);
  refuses(() => root.loadTable("."), /is not a regular file/);
  refuses(() => root.loadTable("notes.md"), /reads files that end in \.csv, \.tsv, \.txt/);
  refuses(() => root.loadTable("rubric.json"), /reads files that end in \.csv, \.tsv, \.txt/);
  refuses(() => root.readRubric("deals.csv"), /reads files that end in \.json/);
  assert.equal(root.readRubric("rubric.json").text, "{}");
});

test("refuses a link inside the root that points to a file outside it", (t) => {
  const { root, rootDir, base } = sandbox(t);
  if (!link(t, path.join(base, "secret.csv"), path.join(rootDir, "innocent.csv"), "file")) return;
  refuses(() => root.loadTable("innocent.csv"), /is outside the root folder/);
  refuses(() => root.readData("innocent.csv"), /is outside the root folder/);
});

test("refuses a file reached through a linked folder that leads outside the root", (t) => {
  const { root, rootDir, base } = sandbox(t);
  if (!link(t, base, path.join(rootDir, "up"), "dir")) return;
  refuses(() => root.loadTable("up/secret.csv"), /is outside the root folder/);
  refuses(() => root.listFiles("up", 10), /is outside the root folder/);
});

test("refuses a link to a folder where a file is expected", (t) => {
  const { root, rootDir } = sandbox(t);
  if (!link(t, path.join(rootDir, "sub"), path.join(rootDir, "folder.csv"), "dir")) return;
  refuses(() => root.loadTable("folder.csv"), /is not a regular file/);
});

test("follows a link that stays inside the root", (t) => {
  const { root, rootDir } = sandbox(t);
  if (!link(t, path.join(rootDir, "deals.csv"), path.join(rootDir, "alias.csv"), "file")) return;
  assert.equal(root.loadTable("alias.csv").rows.length, 2);
});

test("a broken link that stays inside the root is reported as not found", (t) => {
  const { root, rootDir } = sandbox(t);
  if (!link(t, path.join(rootDir, "gone.csv"), path.join(rootDir, "broken.csv"), "file")) return;
  refuses(() => root.loadTable("broken.csv"), /Cannot find broken\.csv/);
  if (!link(t, "sub/gone.csv", path.join(rootDir, "relative.csv"), "file")) return;
  refuses(() => root.loadTable("relative.csv"), /Cannot find relative\.csv/);
});

// A link inside the root must not tell whether something outside the root
// exists. The answer is the same for a file that is there and one that is not.
test("a link that leads outside the root gives one answer, whether or not the file outside exists", (t) => {
  const { root, rootDir, base } = sandbox(t);
  const messageOf = (action) => {
    try {
      action();
    } catch (error) {
      assert.ok(error instanceof UsageError, String(error && error.stack));
      return error.message;
    }
    return assert.fail("expected a refusal");
  };
  const same = (there, missing) => {
    [(name) => root.loadTable(name), (name) => root.readData(name), (name) => root.readRules(name)].forEach((read) => {
      const found = messageOf(() => read(there));
      const absent = messageOf(() => read(missing));
      assert.match(found, /is outside the root folder\. Only files inside the root can be read\.$/);
      assert.equal(absent.replace(missing, there), found, `${there} and ${missing}`);
    });
  };
  // Through a linked folder.
  if (!link(t, base, path.join(rootDir, "linkdir"), "dir")) return;
  same("linkdir/secret.csv", "linkdir/nopee.csv");
  same("linkdir/exports-other/x.csv", "linkdir/exports-other/y.csv");
  same("linkdir/exports-other/x.csv", "linkdir/no-such-folder/deep/y.csv");
  assert.equal(messageOf(() => root.listFiles("linkdir/no-such-folder", 10)).replace("linkdir/no-such-folder", "linkdir/exports-other"), messageOf(() => root.listFiles("linkdir/exports-other", 10)));
  // Through a linked file, with the file outside there and not there.
  if (!link(t, path.join(base, "secret.csv"), path.join(rootDir, "there.csv"), "file")) return;
  if (!link(t, path.join(base, "absent.csv"), path.join(rootDir, "never.csv"), "file")) return;
  same("there.csv", "never.csv");
  // Through a link that is written relative to its own folder.
  if (!link(t, "../../absent.csv", path.join(rootDir, "sub", "rel-x.csv"), "file")) return;
  if (!link(t, "../../secret.csv", path.join(rootDir, "sub", "rel-y.csv"), "file")) return;
  same("sub/rel-y.csv", "sub/rel-x.csv");
  // Through a chain of two links, the second one outside the root.
  if (!link(t, path.join(base, "absent.csv"), path.join(base, "hop.csv"), "file")) return;
  if (!link(t, path.join(base, "hop.csv"), path.join(rootDir, "chain.csv"), "file")) return;
  same("there.csv", "chain.csv");
  // A link that points at itself is inside the root and is simply not found.
  if (!link(t, path.join(rootDir, "loop.csv"), path.join(rootDir, "loop.csv"), "file")) return;
  refuses(() => root.loadTable("loop.csv"), /Cannot find loop\.csv/);
  // A path with no link in it that is not there is still not found.
  refuses(() => root.loadTable("sub/nothing.csv"), /Cannot find sub\/nothing\.csv/);
  refuses(() => root.loadTable("no-folder/nothing.csv"), /Cannot find no-folder\/nothing\.csv/);
});

test("a root given through a link still holds its files and still shuts out the rest", (t) => {
  const { rootDir, base } = sandbox(t);
  if (!link(t, rootDir, path.join(base, "shortcut"), "dir")) return;
  const root = files.openRoot(path.join(base, "shortcut"));
  assert.equal(root.root, rootDir);
  assert.equal(root.loadTable("deals.csv").rows.length, 2);
  refuses(() => root.loadTable("../secret.csv"), /is outside the root folder/);
});

test("refuses a file over the size limit and does not read part of it", (t) => {
  const { rootDir } = sandbox(t);
  const small = files.openRoot(rootDir, { maxBytes: 20 });
  refuses(() => small.loadTable("deals.csv"), /is over the 50 MB limit\. Split it/);
  fs.writeFileSync(path.join(rootDir, "tiny.csv"), "a,b\n1,2\n");
  assert.equal(small.loadTable("tiny.csv").rows.length, 1);
});

test("refuses a file over the row limit and does not report on part of it", (t) => {
  const { rootDir } = sandbox(t);
  fs.writeFileSync(path.join(rootDir, "rows.csv"), "n\n1\n2\n3\n4\n");
  refuses(() => files.openRoot(rootDir, { maxRows: 3 }).loadTable("rows.csv"), /has more than 3 rows\. Split it/);
  assert.equal(files.openRoot(rootDir, { maxRows: 4 }).loadTable("rows.csv").rows.length, 4);
});

test("refuses a rubric over 64 KB", (t) => {
  const { root, rootDir } = sandbox(t);
  fs.writeFileSync(path.join(rootDir, "big.json"), JSON.stringify({ notes: "x".repeat(70000) }));
  refuses(() => root.readRubric("big.json"), /too large for a rubric\. The limit is 64 KB/);
});

test("reads routing rules through the same guard as a rubric, and refuses one over 64 KB", (t) => {
  const { root, rootDir, base } = sandbox(t);
  fs.writeFileSync(path.join(rootDir, "rules.json"), '{"owners":[]}');
  fs.writeFileSync(path.join(rootDir, "big.json"), JSON.stringify({ notes: "x".repeat(70000) }));
  fs.writeFileSync(path.join(base, "outside.json"), '{"owners":[]}');
  assert.deepEqual(root.readRules("rules.json"), { name: "rules.json", shown: "rules.json", text: '{"owners":[]}' });
  refuses(() => root.readRules("big.json"), /too large for a rules file\. The limit is 64 KB/);
  refuses(() => root.readRules("../outside.json"), /is outside the root folder/);
  refuses(() => root.readRules(path.join(base, "outside.json")), /is outside the root folder/);
  refuses(() => root.readRules("deals.csv"), /reads files that end in \.json/);
  if (!link(t, path.join(base, "outside.json"), path.join(rootDir, "linked.json"), "file")) return;
  refuses(() => root.readRules("linked.json"), /is outside the root folder/);
});

test("refuses a file that is not text, an empty file and a header with no rows", (t) => {
  const { root, rootDir } = sandbox(t);
  fs.writeFileSync(path.join(rootDir, "binary.csv"), Buffer.from([80, 75, 3, 4, 0, 0, 1, 2]));
  fs.writeFileSync(path.join(rootDir, "empty.csv"), "");
  fs.writeFileSync(path.join(rootDir, "header.csv"), "a,b\n");
  refuses(() => root.loadTable("binary.csv"), /is not plain text/);
  refuses(() => root.loadTable("empty.csv"), /That file is empty/);
  refuses(() => root.loadTable("header.csv"), /header row but no records/);
});

test("drops a byte order mark", (t) => {
  const { root, rootDir } = sandbox(t);
  fs.writeFileSync(path.join(rootDir, "bom.csv"), "\ufeffName,Stage\nA,Open\n");
  assert.deepEqual(root.loadTable("bom.csv").headers, ["Name", "Stage"]);
});

test("listFiles lists data files only, sorted, with forward slashes", (t) => {
  const { root, rootDir } = sandbox(t);
  fs.mkdirSync(path.join(rootDir, ".hidden"));
  fs.writeFileSync(path.join(rootDir, ".hidden", "x.csv"), "a\n1\n");
  fs.mkdirSync(path.join(rootDir, "node_modules"));
  fs.writeFileSync(path.join(rootDir, "node_modules", "y.csv"), "a\n1\n");
  fs.writeFileSync(path.join(rootDir, "UPPER.CSV"), "a\n1\n");
  const found = root.listFiles(undefined, 100);
  assert.deepEqual(found.files.map((file) => file.path), ["UPPER.CSV", "deals.csv", "links.txt", "sub/leads.tsv"]);
  assert.equal(found.total, 4);
  assert.equal(found.capped, false);
  assert.equal(found.folder, ".");
  const deals = found.files.find((file) => file.path === "deals.csv");
  assert.equal(deals.bytes, 24);
  assert.match(deals.modified, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  assert.deepEqual(root.listFiles("sub", 100).files.map((file) => file.path), ["sub/leads.tsv"]);
});

test("listFiles caps the list and says so", (t) => {
  const { root } = sandbox(t);
  const found = root.listFiles(undefined, 2);
  assert.equal(found.files.length, 2);
  assert.equal(found.total, 3);
  assert.equal(found.capped, true);
});

test("listFiles refuses a folder outside the root, a file, and a missing folder", (t) => {
  const { root, base } = sandbox(t);
  refuses(() => root.listFiles("..", 10), /is outside the root folder/);
  refuses(() => root.listFiles(base, 10), /is outside the root folder/);
  refuses(() => root.listFiles("deals.csv", 10), /is not a folder/);
  refuses(() => root.listFiles("nope", 10), /Cannot find nope/);
});

test("listFiles does not list links and does not walk into linked folders", (t) => {
  const { root, rootDir, base } = sandbox(t);
  if (!link(t, path.join(base, "secret.csv"), path.join(rootDir, "linked.csv"), "file")) return;
  if (!link(t, base, path.join(rootDir, "up"), "dir")) return;
  const paths = root.listFiles(undefined, 100).files.map((file) => file.path);
  assert.deepEqual(paths, ["deals.csv", "links.txt", "sub/leads.tsv"]);
});

test("listFiles stops at eight folders deep and says part was not looked at", (t) => {
  const { root, rootDir } = sandbox(t);
  let folder = rootDir;
  for (let depth = 1; depth <= 9; depth++) {
    folder = path.join(folder, "d" + depth);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "f.csv"), "a\n1\n");
  }
  const found = root.listFiles(undefined, 100);
  assert.equal(found.stoppedEarly, true);
  assert.ok(found.files.some((file) => file.path === "d1/d2/d3/d4/d5/d6/d7/f.csv"));
  assert.ok(!found.files.some((file) => file.path.includes("d8")));
});

test("isInside compares whole folder names", () => {
  const outer = path.resolve("a", "exports");
  assert.equal(files.isInside(outer, outer), true);
  assert.equal(files.isInside(outer, path.join(outer, "x.csv")), true);
  assert.equal(files.isInside(outer, path.join(outer, "..data", "x.csv")), true);
  assert.equal(files.isInside(outer, path.resolve("a", "exports-other", "x.csv")), false);
  assert.equal(files.isInside(outer, path.resolve("a")), false);
  assert.equal(files.isInside(outer, path.resolve("a", "x.csv")), false);
});

test("a name with control characters is cleaned in the error message", { skip: process.platform === "win32" }, (t) => {
  const { root } = sandbox(t);
  refuses(() => root.loadTable("no\u001b[31mfile\u202e.csv"), /^Cannot find no \[31mfile \.csv in the root folder\.$/);
});
