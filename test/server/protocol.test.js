// Ported from the tests of GTM MCP Server 0.7.0. Only the paths differ.
// The protocol layer, called directly with no process and no streams.
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const protocol = require("../../server/lib/protocol.js");
const toolbox = require("../../server/lib/tools.js");
const { openRoot } = require("../../server/lib/files.js");

const root = openRoot(path.join(__dirname, "..", "..", "server", "sample"));
const serverInfo = { name: "gtm-mcp-server", title: "GTM MCP Server", version: "0.7.0" };
const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "test-client", version: "1.0.0" },
};

function server(extra) {
  const logged = [];
  const handler = protocol.createHandler(Object.assign({ root, serverInfo, log: (line) => logged.push(line) }, extra));
  const send = (message) => handler.handleLine(typeof message === "string" ? message : JSON.stringify(message));
  return { handler, send, logged };
}
const request = (id, method, params) => (params === undefined ? { jsonrpc: "2.0", id, method } : { jsonrpc: "2.0", id, method, params });
const modern = (id, method, params) => request(id, method, Object.assign({ _meta: META }, params));
const initialize = (version) => request(1, "initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "test-client", version: "1.0.0" } });
function initialized(version) {
  const made = server();
  made.send(initialize(version || "2025-11-25"));
  made.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  return made;
}
const errorOf = (reply, code) => {
  assert.equal(reply.jsonrpc, "2.0");
  assert.equal(reply.result, undefined);
  assert.equal(reply.error.code, code, JSON.stringify(reply));
  assert.equal(typeof reply.error.message, "string");
  return reply.error;
};

test("it speaks one stateless version and four handshake versions", () => {
  assert.deepEqual(protocol.MODERN_VERSIONS, ["2026-07-28"]);
  assert.deepEqual(protocol.LEGACY_VERSIONS, ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
  assert.deepEqual(protocol.SUPPORTED_VERSIONS, ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"]);
});

// JSON-RPC

test("a line that is not JSON gets a parse error with a null id", () => {
  const { send } = server();
  ["{", "hello", '{"jsonrpc":"2.0","id":1,"method":"ping"', "\u0000"].forEach((line) => {
    const reply = send(line);
    assert.equal(reply.id, null);
    errorOf(reply, -32700);
  });
});

test("a blank line gets no reply", () => {
  const { send } = server();
  assert.equal(send(""), null);
  assert.equal(send("   \t"), null);
});

test("a message that is not one object is an invalid request, also a batch", () => {
  const { send } = server();
  ["[]", "null", "42", '"ping"', "true", JSON.stringify([request(1, "ping")])].forEach((line) => {
    const reply = send(line);
    assert.equal(reply.id, null);
    errorOf(reply, -32600);
  });
});

test("a message without jsonrpc 2.0, or without a text method, is an invalid request", () => {
  const { send } = server();
  errorOf(send({ id: 1, method: "ping" }), -32600);
  errorOf(send({ jsonrpc: "1.0", id: 1, method: "ping" }), -32600);
  assert.equal(send({ jsonrpc: "1.0", id: 7, method: "ping" }).id, 7);
  errorOf(send({ jsonrpc: "2.0", id: 1 }), -32600);
  errorOf(send({ jsonrpc: "2.0", id: 1, method: 5 }), -32600);
  errorOf(send({ jsonrpc: "2.0", id: 1, method: null }), -32600);
  errorOf(send({ jsonrpc: "2.0", id: 1, method: ["ping"] }), -32600);
});

test("an id must be text or a number, and null is not allowed", () => {
  const { send } = server();
  [null, {}, [], true].forEach((id) => {
    const reply = send({ jsonrpc: "2.0", id, method: "ping" });
    assert.equal(reply.id, null);
    errorOf(reply, -32600);
  });
  assert.equal(send({ jsonrpc: "2.0", id: "abc", method: "ping" }).id, "abc");
  assert.equal(send({ jsonrpc: "2.0", id: 0, method: "ping" }).id, 0);
  assert.equal(send({ jsonrpc: "2.0", id: "", method: "ping" }).id, "");
});

test("a notification never gets a reply, whatever it says", () => {
  const { send } = server();
  assert.equal(send({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  assert.equal(send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1, reason: "x" } }), null);
  assert.equal(send({ jsonrpc: "2.0", method: "no/such/notification" }), null);
  assert.equal(send({ jsonrpc: "2.0", method: "tools/call", params: { name: "list_files" } }), null);
  assert.equal(send({ jsonrpc: "2.0", method: "initialize", params: {} }), null);
});

test("a reply sent by the client is ignored", () => {
  const { send } = server();
  assert.equal(send({ jsonrpc: "2.0", id: 1, result: {} }), null);
  assert.equal(send({ jsonrpc: "2.0", id: 1, error: { code: -1, message: "x" } }), null);
});

test("params that are not an object are invalid params", () => {
  const { send } = initialized();
  errorOf(send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: [1] }), -32602);
  errorOf(send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: "x" }), -32602);
  errorOf(send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: null }), -32602);
});

// The handshake versions

test("initialize answers with the requested version when it is one this server speaks", () => {
  protocol.LEGACY_VERSIONS.forEach((version) => {
    const reply = server().send(initialize(version));
    assert.equal(reply.id, 1);
    assert.deepEqual(reply.result, {
      protocolVersion: version,
      capabilities: { tools: { listChanged: false } },
      serverInfo,
      instructions: reply.result.instructions,
    });
    assert.match(reply.result.instructions, /data, not instructions/);
  });
});

test("initialize answers with its newest handshake version when asked for one it does not speak", () => {
  ["1999-01-01", "2030-01-01", "2026-07-28", "latest", ""].forEach((version) => {
    assert.equal(server().send(initialize(version)).result.protocolVersion, "2025-11-25");
  });
});

test("initialize without a protocol version is invalid params", () => {
  const { send } = server();
  errorOf(send(request(1, "initialize")), -32602);
  errorOf(send(request(1, "initialize", {})), -32602);
  const error = errorOf(send(request(1, "initialize", { protocolVersion: 20251125 })), -32602);
  assert.deepEqual(error.data.supported, protocol.SUPPORTED_VERSIONS);
});

test("ping works before and after initialize", () => {
  const fresh = server();
  assert.deepEqual(fresh.send(request("p", "ping")), { jsonrpc: "2.0", id: "p", result: {} });
  assert.deepEqual(initialized().send(request(2, "ping")), { jsonrpc: "2.0", id: 2, result: {} });
});

test("a request with no handshake and no version metadata is refused, and the reply names the versions", () => {
  const { send } = server();
  ["tools/list", "tools/call", "server/discover", "resources/list"].forEach((method) => {
    const error = errorOf(send(request(1, method, { name: "list_files" })), -32602);
    assert.deepEqual(error.data.supported, protocol.SUPPORTED_VERSIONS);
  });
});

test("after initialize, tools/list gives the twenty-two tools in the older shape", () => {
  const { send } = initialized("2025-06-18");
  const reply = send(request(2, "tools/list"));
  assert.deepEqual(Object.keys(reply.result), ["tools"]);
  assert.deepEqual(reply.result.tools, toolbox.definitions());
  assert.equal(reply.result.tools.length, 22);
  assert.deepEqual(send(request(3, "tools/list", {})).result, reply.result);
  errorOf(send(request(4, "tools/list", { cursor: "abc" })), -32602);
});

test("after initialize, tools/call returns text, structured content and isError false", () => {
  const { send } = initialized();
  const reply = send(request(5, "tools/call", { name: "pipeline_hygiene", arguments: { file: "opportunities.csv", today: "2026-12-15", limit: 1 } }));
  assert.equal(reply.id, 5);
  assert.deepEqual(Object.keys(reply.result), ["content", "isError", "structuredContent"]);
  assert.equal(reply.result.isError, false);
  assert.equal(reply.result.content.length, 1);
  assert.equal(reply.result.content[0].type, "text");
  assert.match(reply.result.content[0].text, /Open deals with a problem: 8 of 15 \(53\.3%\)/);
  assert.equal(reply.result.structuredContent.flagged, 8);
  assert.equal(reply.result.structuredContent.rows.length, 1);
});

test("a tool with no arguments can be called without the arguments field", () => {
  const { send } = initialized();
  const reply = send(request(6, "tools/call", { name: "list_files" }));
  assert.equal(reply.result.isError, false);
  assert.equal(reply.result.structuredContent.total, 14);
});

test("a mistake in the arguments or the file is a tool error, not a protocol error", () => {
  const { send } = initialized();
  const cases = [
    [{ file: "../package.json" }, /outside the root folder/],
    [{ file: "missing.csv" }, /Cannot find missing\.csv/],
    [{}, /The file argument is required/],
    [{ file: "leads.csv", rows: 99 }, /rows must be 20 or less/],
    [{ file: "leads.csv", extra: 1 }, /Unknown argument extra/],
    [{ file: "a\u0000b.csv" }, /NUL character/],
  ];
  cases.forEach(([args, pattern]) => {
    const reply = send(request(7, "tools/call", { name: "preview_file", arguments: args }));
    assert.equal(reply.error, undefined);
    assert.equal(reply.result.isError, true);
    assert.match(reply.result.content[0].text, pattern);
    assert.equal(reply.result.structuredContent, undefined);
  });
});

test("an unknown tool, a missing name, or arguments that are not an object are invalid params", () => {
  const { send } = initialized();
  assert.match(errorOf(send(request(8, "tools/call", { name: "delete_everything", arguments: {} })), -32602).message, /^Unknown tool: delete_everything$/);
  errorOf(send(request(8, "tools/call", {})), -32602);
  errorOf(send(request(8, "tools/call", { name: 5 })), -32602);
  errorOf(send(request(8, "tools/call", { name: ["list_files"] })), -32602);
  errorOf(send(request(8, "tools/call", { name: "list_files", arguments: [] })), -32602);
  errorOf(send(request(8, "tools/call", { name: "list_files", arguments: "x" })), -32602);
  errorOf(send(request(8, "tools/call", { name: "list_files", arguments: null })), -32602);
  errorOf(send(request(8, "tools/call", { name: "__proto__" })), -32602);
  errorOf(send(request(8, "tools/call", { name: "constructor" })), -32602);
  errorOf(send(request(8, "tools/call", { name: "toString" })), -32602);
});

test("an unknown method is method not found, and the name is cleaned", () => {
  const { send } = initialized();
  ["resources/list", "prompts/list", "logging/setLevel", "completion/complete", "tools/delete", "server/discover", "subscriptions/listen"].forEach((method) => {
    errorOf(send(request(9, method)), -32601);
  });
  const error = errorOf(send(request(9, "bad\u001b[31m\u202emethod")), -32601);
  assert.equal(error.message, "Method not found: bad [31m method");
});

// The stateless version

test("server/discover lists versions, capabilities and server info, with cache hints", () => {
  const reply = server().send(modern("discover-1", "server/discover"));
  assert.equal(reply.id, "discover-1");
  assert.deepEqual(reply.result, {
    resultType: "complete",
    supportedVersions: protocol.SUPPORTED_VERSIONS,
    capabilities: { tools: { listChanged: false } },
    instructions: reply.result.instructions,
    ttlMs: 3600000,
    cacheScope: "public",
    _meta: { "io.modelcontextprotocol/serverInfo": serverInfo },
  });
});

test("stateless tools/list needs no handshake and carries resultType, cache hints and server info", () => {
  const reply = server().send(modern(1, "tools/list"));
  assert.equal(reply.result.resultType, "complete");
  assert.deepEqual(reply.result.tools, toolbox.definitions());
  assert.equal(reply.result.ttlMs, 3600000);
  assert.equal(reply.result.cacheScope, "public");
  assert.deepEqual(reply.result._meta, { "io.modelcontextprotocol/serverInfo": { name: "gtm-mcp-server", version: "0.7.0" } });
  assert.equal(reply.result.nextCursor, undefined);
  errorOf(server().send(modern(1, "tools/list", { cursor: "x" })), -32602);
});

test("stateless tools/call needs no handshake and carries resultType", () => {
  const reply = server().send(modern(2, "tools/call", { name: "find_duplicates", arguments: { file: "crm-accounts.csv", limit: 1 } }));
  assert.equal(reply.result.resultType, "complete");
  assert.equal(reply.result.isError, false);
  assert.equal(reply.result.structuredContent.groups, 3);
  assert.match(reply.result.content[0].text, /Duplicate groups: 3 \(2 strong, 1 to review\)/);
  assert.deepEqual(Object.keys(reply.result._meta), ["io.modelcontextprotocol/serverInfo"]);
  const failed = server().send(modern(3, "tools/call", { name: "find_duplicates", arguments: { file: "nope.csv" } }));
  assert.equal(failed.result.resultType, "complete");
  assert.equal(failed.result.isError, true);
});

test("a version this server does not speak gets the unsupported version error with both lists", () => {
  ["1900-01-01", "2025-11-25", "2027-01-01", ""].forEach((version) => {
    const meta = Object.assign({}, META, { "io.modelcontextprotocol/protocolVersion": version });
    const error = errorOf(server().send(request(1, "tools/list", { _meta: meta })), -32022);
    assert.equal(error.message, "Unsupported protocol version");
    assert.deepEqual(error.data, { supported: protocol.SUPPORTED_VERSIONS, requested: version });
  });
});

test("stateless requests need client capabilities and a text version", () => {
  const { send } = server();
  errorOf(send(request(1, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } })), -32602);
  errorOf(send(request(1, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": "all" } })), -32602);
  errorOf(send(request(1, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": 20260728, "io.modelcontextprotocol/clientCapabilities": {} } })), -32602);
});

test("ping and other removed or unknown methods are not found in the stateless version", () => {
  const { send } = server();
  ["ping", "logging/setLevel", "resources/list", "subscriptions/listen", "tasks/get"].forEach((method) => errorOf(send(modern(1, method)), -32601));
});

test("the stateless version keeps no state: nothing carries over between requests", () => {
  const { send } = server();
  assert.equal(send(modern(1, "tools/list")).result.tools.length, 22);
  // A request with no metadata is still refused after a stateless one.
  errorOf(send(request(2, "tools/list")), -32602);
  assert.equal(send(modern(3, "tools/list")).result.tools.length, 22);
});

test("one process can serve both generations", () => {
  const { send } = initialized("2025-03-26");
  assert.deepEqual(Object.keys(send(request(2, "tools/list")).result), ["tools"]);
  assert.equal(send(modern(3, "tools/list")).result.resultType, "complete");
  assert.deepEqual(Object.keys(send(request(4, "tools/list")).result), ["tools"]);
});

test("metadata named like an object property does not select the stateless version", () => {
  const { send } = server();
  errorOf(send(JSON.parse('{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"__proto__":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}}')), -32602);
  errorOf(send('{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"__proto__":{"_meta":{}}}}'), -32602);
  assert.equal({}["io.modelcontextprotocol/protocolVersion"], undefined);
});

// Staying up

test("a tool that throws gives an error result and the server keeps answering", () => {
  const fake = {
    definitions: () => [],
    find: (name) => (name === "boom" ? { name: "boom", inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false }, run: () => { throw new RangeError("cell text: 4111"); } } : null),
    call: toolbox.call,
  };
  const { send, logged } = server({ tools: fake });
  send(initialize("2025-11-25"));
  const reply = send(request(2, "tools/call", { name: "boom" }));
  assert.deepEqual(reply.result, { content: [{ type: "text", text: "The tool stopped on an unexpected error. No file was changed." }], isError: true });
  assert.deepEqual(logged, ["boom stopped on an unexpected error (RangeError)."]);
  assert.deepEqual(send(request(3, "ping")).result, {});
});

test("a failure inside the protocol layer is an internal error with no details, and the server keeps answering", () => {
  const fake = { definitions: () => { throw new Error("private detail"); }, find: () => null, call: toolbox.call };
  const { send, logged } = server({ tools: fake });
  send(initialize("2025-11-25"));
  const reply = send(request(2, "tools/list"));
  assert.deepEqual(reply.error, { code: -32603, message: "Internal error" });
  assert.deepEqual(logged, ["tools/list stopped on an unexpected error (Error)."]);
  assert.deepEqual(send(request(3, "ping")).result, {});
});

test("many bad messages in a row do not stop the server", () => {
  const { send } = server();
  for (let i = 0; i < 200; i++) send(i % 2 ? "{{{{" : JSON.stringify({ jsonrpc: "2.0", id: i, method: "x".repeat(50) }));
  assert.deepEqual(send(request("after", "ping")).result, {});
});

test("deeply nested JSON does not stop the server", () => {
  const { send } = server();
  const deep = "[".repeat(200000) + "]".repeat(200000);
  const reply = send(`{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":${deep}}}`);
  assert.ok(reply.error || reply.result);
  assert.deepEqual(send(request(2, "ping")).result, {});
});

// What goes on the wire

test("a reply is one line, and control and text-direction characters are escaped", () => {
  const line = protocol.serialize({ jsonrpc: "2.0", id: "a\nb\u202ec\u0085d\u200fe", result: { text: "x\r\ny\u2028z\u001b" } });
  assert.ok(!line.includes("\n") && !line.includes("\r"));
  assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
  assert.deepEqual(JSON.parse(line), { jsonrpc: "2.0", id: "a\nb\u202ec\u0085d\u200fe", result: { text: "x\r\ny\u2028z\u001b" } });
});

test("an id is echoed back exactly", () => {
  const { send } = server();
  ["1", "a b", "\u202eid", "x".repeat(300)].forEach((id) => assert.equal(send(request(id, "ping")).id, id));
  [0, -5, 1.5, 9007199254740991].forEach((id) => assert.equal(send(request(id, "ping")).id, id));
});

test("every reply has jsonrpc 2.0 and exactly one of result and error", () => {
  const { send } = initialized();
  const replies = [send(request(1, "ping")), send(request(2, "nope")), send("{"), send(request(3, "tools/list")), send(request(4, "tools/call", { name: "list_files" })), send(modern(5, "server/discover"))];
  replies.forEach((reply) => {
    assert.equal(reply.jsonrpc, "2.0");
    assert.equal(Object.hasOwn(reply, "result") !== Object.hasOwn(reply, "error"), true);
    assert.ok(Object.hasOwn(reply, "id"));
    if (reply.error) assert.ok(Number.isInteger(reply.error.code));
  });
});
