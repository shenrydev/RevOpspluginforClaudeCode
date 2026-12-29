// Ported from the tests of GTM MCP Server 0.5.0. Only the paths differ.
// The real program, started as a client would start it and driven over its
// standard streams.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { lineSplitter, MAX_LINE_BYTES } = require("../../server/lib/stdio.js");

const bin = path.join(__dirname, "..", "..", "server", "bin", "gtm-mcp.js");
const sampleDir = path.join(__dirname, "..", "..", "server", "sample");
const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} };
const INIT = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" } } };
const READY = { jsonrpc: "2.0", method: "notifications/initialized" };

// Starts the server, writes the input, closes it and waits for the exit.
// input: text, a Buffer, or a list of messages to send one per line.
function session(input, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bin].concat(args || ["--root", sampleDir]), { stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8");
      resolve({ code, stdout, stderr: Buffer.concat(err).toString("utf8"), lines: stdout.split("\n").filter((line) => line !== "") });
    });
    child.stdin.on("error", () => {});
    const body = Array.isArray(input) ? input.map((message) => (typeof message === "string" ? message : JSON.stringify(message))).join("\n") + "\n" : input;
    child.stdin.end(body);
  });
}
const replies = (result) => result.lines.map((line) => JSON.parse(line));

test("a full handshake session: initialize, initialized, ping, tools/list, tools/call", async () => {
  const result = await session([
    INIT,
    READY,
    { jsonrpc: "2.0", id: 2, method: "ping" },
    { jsonrpc: "2.0", id: 3, method: "tools/list" },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "pipeline_hygiene", arguments: { file: "opportunities.csv", today: "2026-12-15", limit: 2 } } },
  ]);
  assert.equal(result.code, 0);
  const [init, ping, list, call] = replies(result);
  assert.equal(result.lines.length, 4);
  assert.equal(init.id, 1);
  assert.equal(init.result.protocolVersion, "2025-11-25");
  assert.deepEqual(init.result.serverInfo, { name: "gtm-mcp-server", title: "GTM MCP Server", version: "0.5.0" });
  assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(ping, { jsonrpc: "2.0", id: 2, result: {} });
  assert.equal(list.result.tools.length, 16);
  assert.equal(call.result.isError, false);
  assert.match(call.result.content[0].text, /Open deals with a problem: 8 of 15 \(53\.3%\)/);
  assert.equal(call.result.structuredContent.flagged, 8);
});

test("a stateless session: discover, tools/list and tools/call with no handshake", async () => {
  const result = await session([
    { jsonrpc: "2.0", id: "d", method: "server/discover", params: { _meta: META } },
    { jsonrpc: "2.0", id: "l", method: "tools/list", params: { _meta: META } },
    { jsonrpc: "2.0", id: "c", method: "tools/call", params: { _meta: META, name: "speed_to_lead", arguments: { file: "leads.csv" } } },
    { jsonrpc: "2.0", id: "v", method: "tools/list", params: { _meta: Object.assign({}, META, { "io.modelcontextprotocol/protocolVersion": "2031-01-01" }) } },
  ]);
  assert.equal(result.code, 0);
  const [discover, list, call, version] = replies(result);
  assert.deepEqual(discover.result.supportedVersions, ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
  assert.equal(discover.result.resultType, "complete");
  assert.equal(list.result.tools.length, 16);
  assert.equal(call.result.resultType, "complete");
  assert.match(call.result.content[0].text, /Answered: 24 of 27 \(88\.9%\)/);
  assert.equal(version.error.code, -32022);
  assert.equal(version.error.data.requested, "2031-01-01");
});

test("standard output carries only protocol messages, one JSON object per line", async () => {
  const result = await session([INIT, READY, "this is not json", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "preview_file", arguments: { file: "leads.csv" } } }, { jsonrpc: "2.0", id: 3, method: "nope" }]);
  assert.ok(result.stdout.endsWith("\n"));
  assert.ok(!result.stdout.includes("\r"));
  assert.equal(result.lines.length, 4);
  result.lines.forEach((line) => {
    const message = JSON.parse(line);
    assert.equal(message.jsonrpc, "2.0");
    assert.ok(Object.hasOwn(message, "id"));
    assert.ok(!Object.hasOwn(message, "method"), "the server sent a request or a notification");
  });
  assert.doesNotMatch(result.stdout, /ready|gtm-mcp:/);
});

test("diagnostics go to standard error and never include file contents or the root path", async () => {
  const result = await session([INIT, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "preview_file", arguments: { file: "leads.csv", rows: 20 } } }, "garbage", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "preview_file", arguments: { file: "../secret.csv" } } }]);
  assert.match(result.stderr, /^gtm-mcp: ready\. Reading files under one root folder\. Version 0\.5\.0\.\n$/);
  assert.doesNotMatch(result.stderr, /Copperleaf|Juniper|L-5001|secret\.csv/);
  assert.ok(!result.stderr.includes(sampleDir));
});

test("a malformed line gets an error and the server keeps running", async () => {
  const result = await session(["{oops", "[1,2", { jsonrpc: "2.0", id: 9, method: "ping" }]);
  const [first, second, third] = replies(result);
  assert.deepEqual([first.error.code, first.id], [-32700, null]);
  assert.deepEqual([second.error.code, second.id], [-32700, null]);
  assert.deepEqual(third, { jsonrpc: "2.0", id: 9, result: {} });
  assert.equal(result.code, 0);
});

test("a line over 1 MB gets an error, is not read, and the server keeps running", async () => {
  const huge = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "preview_file", arguments: { file: "x".repeat(MAX_LINE_BYTES + 10) } } });
  const result = await session([{ jsonrpc: "2.0", id: "before", method: "ping" }, huge, { jsonrpc: "2.0", id: "after", method: "ping" }]);
  const [before, tooLong, after] = replies(result);
  assert.equal(result.lines.length, 3);
  assert.equal(before.id, "before");
  assert.equal(tooLong.id, null);
  assert.equal(tooLong.error.code, -32600);
  assert.match(tooLong.error.message, /over the 1 MB limit/);
  assert.deepEqual(after, { jsonrpc: "2.0", id: "after", result: {} });
  assert.equal(result.code, 0);
});

test("a very long line with no line break at all is dropped and the server exits cleanly", async () => {
  const result = await session(Buffer.alloc(3 * MAX_LINE_BYTES, 0x61));
  assert.equal(result.code, 0);
  assert.equal(result.lines.length, 1);
  assert.equal(JSON.parse(result.lines[0]).error.code, -32600);
});

test("a line just under the limit is still read", async () => {
  const padding = "x".repeat(MAX_LINE_BYTES - 200);
  const result = await session([{ jsonrpc: "2.0", id: 1, method: "ping", params: { padding } }]);
  assert.deepEqual(replies(result), [{ jsonrpc: "2.0", id: 1, result: {} }]);
});

test("Windows line endings, blank lines and a last line with no line break are all read", async () => {
  const result = await session(`${JSON.stringify(INIT)}\r\n\r\n\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" })}\r\n${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" })}`);
  assert.deepEqual(replies(result).map((reply) => reply.id), [1, 2, 3]);
});

test("bytes that are not text do not stop the server", async () => {
  const noise = Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0x80, 0x0a]), Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }) + "\n")]);
  const result = await session(noise);
  const [first, second] = replies(result);
  assert.equal(first.error.code, -32700);
  assert.deepEqual(second, { jsonrpc: "2.0", id: 2, result: {} });
});

test("text from other alphabets survives the round trip when a message is split across chunks", async () => {
  const child = spawn(process.execPath, [bin, "--root", sampleDir], { stdio: ["pipe", "pipe", "ignore"] });
  const out = [];
  child.stdout.on("data", (chunk) => out.push(chunk));
  const done = new Promise((resolve) => child.on("close", resolve));
  const bytes = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: "\u65e5\u672c-\u00e9", method: "ping" }) + "\n");
  for (let i = 0; i < bytes.length; i += 3) {
    child.stdin.write(bytes.subarray(i, i + 3));
    await new Promise((resolve) => setImmediate(resolve));
  }
  child.stdin.end();
  await done;
  assert.deepEqual(JSON.parse(Buffer.concat(out).toString("utf8")), { jsonrpc: "2.0", id: "\u65e5\u672c-\u00e9", result: {} });
});

test("replies arrive while the input is still open, in the order asked", async () => {
  const child = spawn(process.execPath, [bin, "--root", sampleDir], { stdio: ["pipe", "pipe", "ignore"] });
  let buffer = "";
  const waiting = [];
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let at;
    while ((at = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      waiting.shift()(JSON.parse(line));
    }
  });
  const ask = (message) =>
    new Promise((resolve) => {
      waiting.push(resolve);
      child.stdin.write(JSON.stringify(message) + "\n");
    });
  assert.equal((await ask(INIT)).id, 1);
  assert.deepEqual((await ask({ jsonrpc: "2.0", id: 2, method: "ping" })).result, {});
  assert.equal((await ask({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_files" } })).result.structuredContent.total, 10);
  const closed = new Promise((resolve) => child.on("close", resolve));
  child.stdin.end();
  assert.equal(await closed, 0);
});

test("the server exits when its input closes, with nothing sent", async () => {
  const result = await session("");
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "");
});

test("a tool error over the wire is a result with isError, and the next call still works", async () => {
  const result = await session([
    INIT,
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "score_accounts", arguments: { file: "accounts.csv", rubric: "../package.json" } } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "score_accounts", arguments: { file: "accounts.csv", rubric: "rubric.json", limit: 1 } } },
  ]);
  const [, refused, worked] = replies(result);
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /outside the root folder/);
  assert.equal(worked.result.isError, false);
  assert.equal(worked.result.structuredContent.accounts, 16);
});

test("--root is required", () => {
  const result = spawnSync(process.execPath, [bin], { input: JSON.stringify(INIT) + "\n", encoding: "utf8" });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^gtm-mcp: --root <folder> is required\./);
});

test("a root that is missing, is a file, or is named twice stops the start", () => {
  const run = (...args) => spawnSync(process.execPath, [bin].concat(args), { input: "", encoding: "utf8" });
  const missing = run("--root", path.join(sampleDir, "no-such-folder"));
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /Cannot find the root folder/);
  assert.equal(missing.stdout, "");
  const file = run("--root", path.join(sampleDir, "leads.csv"));
  assert.equal(file.status, 2);
  assert.match(file.stderr, /is not a folder/);
  const twice = run("--root", sampleDir, "--root", sampleDir);
  assert.equal(twice.status, 2);
  assert.match(twice.stderr, /--root was given twice/);
  const bare = run("--root");
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /--root needs a folder name/);
  const flag = run("--root", "--help");
  assert.equal(flag.status, 2);
  const unknown = run("--root", sampleDir, "--allow-write");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Unknown option --allow-write/);
  assert.equal(unknown.stdout, "");
});

test("--root=folder works the same as --root folder", async () => {
  const result = await session([{ jsonrpc: "2.0", id: 1, method: "ping" }], ["--root=" + sampleDir]);
  assert.deepEqual(replies(result), [{ jsonrpc: "2.0", id: 1, result: {} }]);
});

test("--help and --version print to standard error and exit 0, so standard output stays clean", () => {
  const help = spawnSync(process.execPath, [bin, "--help"], { encoding: "utf8" });
  assert.equal(help.status, 0);
  assert.equal(help.stdout, "");
  assert.match(help.stderr, /Usage:\n {2}gtm-mcp --root <folder>/);
  assert.match(help.stderr, /Protocol versions: 2026-07-28, 2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05\./);
  const version = spawnSync(process.execPath, [bin, "--version"], { encoding: "utf8" });
  assert.equal(version.status, 0);
  assert.equal(version.stdout, "");
  assert.equal(version.stderr.trim(), "0.5.0");
});

test("the server works from any working folder and with a relative root", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gtm-mcp-cwd-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "exports"));
  fs.writeFileSync(path.join(dir, "exports", "deals.csv"), "Deal,Stage,Amount\nA,Open,\n");
  fs.writeFileSync(path.join(dir, "outside.csv"), "Deal,Stage,Amount\nB,Open,\n");
  const result = await new Promise((resolve) => {
    const child = spawn(process.execPath, [bin, "--root", "exports"], { cwd: dir, stdio: ["pipe", "pipe", "ignore"] });
    const out = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.on("close", () => resolve(Buffer.concat(out).toString("utf8").trim().split("\n").map((line) => JSON.parse(line))));
    child.stdin.end(
      [
        INIT,
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "pipeline_hygiene", arguments: { file: "deals.csv", today: "2026-12-15" } } },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "pipeline_hygiene", arguments: { file: "../outside.csv", today: "2026-12-15" } } },
        { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "pipeline_hygiene", arguments: { file: "outside.csv", today: "2026-12-15" } } },
      ]
        .map((message) => JSON.stringify(message))
        .join("\n") + "\n",
    );
  });
  assert.equal(result[1].result.isError, false);
  assert.equal(result[1].result.structuredContent.deals, 1);
  assert.match(result[2].result.content[0].text, /outside the root folder/);
  assert.match(result[3].result.content[0].text, /Cannot find outside\.csv in the root folder/);
});

test("lineSplitter splits on line feeds and never holds more than the limit", () => {
  const seen = [];
  const splitter = lineSplitter((text, tooLong) => seen.push(tooLong ? "TOO LONG" : text), 10);
  splitter.push(Buffer.from("abc\nde"));
  splitter.push(Buffer.from("f\r\n\n"));
  splitter.push(Buffer.from("0123456789\n"));
  splitter.push(Buffer.from("0123456789A"));
  splitter.push(Buffer.from("more and more and more"));
  splitter.push(Buffer.from(" still\nok\nlast"));
  splitter.finish();
  assert.deepEqual(seen, ["abc", "def", "0123456789", "TOO LONG", "ok", "last"]);
  assert.equal(MAX_LINE_BYTES, 1024 * 1024);
});
