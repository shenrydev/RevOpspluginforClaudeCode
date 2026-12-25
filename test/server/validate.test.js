// Ported from the tests of GTM MCP Server 0.3.0. Only the paths differ.
const test = require("node:test");
const assert = require("node:assert/strict");
const { checkArguments, isPlainObject } = require("../../server/lib/validate.js");
const { UsageError } = require("../../server/lib/common.js");

const SCHEMA = {
  type: "object",
  properties: {
    file: { type: "string", minLength: 1, maxLength: 20 },
    day: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "A date as YYYY-MM-DD. More words." },
    limit: { type: "integer", minimum: 0, maximum: 50 },
    target: { type: "number", exclusiveMinimum: 0, maximum: 100 },
    flag: { type: "boolean" },
    list: { type: "array", items: { type: "string", minLength: 1, maxLength: 5 }, minItems: 1, maxItems: 3 },
  },
  required: ["file"],
  additionalProperties: false,
};
const refuses = (given, pattern) =>
  assert.throws(() => checkArguments(SCHEMA, given), (error) => {
    assert.ok(error instanceof UsageError, String(error && error.stack));
    assert.match(error.message, pattern);
    return true;
  });
// Arguments arrive as JSON, so tests build them the same way.
const json = (text) => JSON.parse(text);

test("accepts arguments that fit and returns only those", () => {
  const checked = checkArguments(SCHEMA, { file: "a.csv", day: "2026-12-15", limit: 0, target: 0.5, flag: false, list: ["a", "b"] });
  assert.deepEqual(Object.assign({}, checked), { file: "a.csv", day: "2026-12-15", limit: 0, target: 0.5, flag: false, list: ["a", "b"] });
  assert.equal(Object.getPrototypeOf(checked), null);
  assert.deepEqual(Object.keys(checkArguments(SCHEMA, { file: "a.csv" })), ["file"]);
});

test("refuses arguments that are not an object", () => {
  [null, [], "file", 3, true, undefined].forEach((given) => refuses(given, /The arguments must be an object/));
});

test("refuses a missing required argument", () => {
  refuses({}, /The file argument is required/);
  refuses({ limit: 3 }, /The file argument is required/);
});

test("refuses unknown arguments and names the ones it knows", () => {
  refuses({ file: "a.csv", out: "x.csv" }, /Unknown argument out\. The arguments are: file, day, limit, target, flag, list\./);
  refuses({ file: "a.csv", File: "b.csv" }, /Unknown argument File/);
  refuses({ file: "a.csv", "bad\u001b[31mkey": 1 }, /Unknown argument bad \[31mkey/);
});

test("refuses __proto__, constructor and prototype as arguments, and pollutes nothing", () => {
  refuses(json('{"file":"a.csv","__proto__":{"polluted":true}}'), /Unknown argument __proto__/);
  refuses(json('{"file":"a.csv","constructor":{"prototype":{"polluted":true}}}'), /Unknown argument constructor/);
  refuses(json('{"file":"a.csv","prototype":{"polluted":true}}'), /Unknown argument prototype/);
  refuses(json('{"file":"a.csv","toString":"x"}'), /Unknown argument toString/);
  refuses(json('{"file":"a.csv","hasOwnProperty":"x"}'), /Unknown argument hasOwnProperty/);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.polluted, undefined);
});

test("an inherited property is not taken for an argument", () => {
  const given = Object.create({ file: "inherited.csv" });
  refuses(given, /The file argument is required/);
});

test("checks text: type, NUL, empty and length", () => {
  refuses({ file: 5 }, /file must be text/);
  refuses({ file: null }, /file must be text/);
  refuses({ file: ["a.csv"] }, /file must be text/);
  refuses({ file: { path: "a.csv" } }, /file must be text/);
  refuses({ file: "a\u0000.csv" }, /file cannot contain a NUL character/);
  refuses({ file: "" }, /file cannot be empty/);
  refuses({ file: "   " }, /file cannot be empty/);
  refuses({ file: "x".repeat(21) }, /file can be at most 20 characters/);
});

test("checks a pattern and says what was expected", () => {
  refuses({ file: "a", day: "12/15/2026" }, /^day is not written the way this tool expects\. A date as YYYY-MM-DD\.$/);
  refuses({ file: "a", day: "2026-12-15\n" }, /day is not written/);
});

test("checks numbers: type, whole, and bounds", () => {
  refuses({ file: "a", limit: "5" }, /limit must be a number, written without quotes/);
  refuses({ file: "a", limit: 2.5 }, /limit must be a whole number/);
  refuses({ file: "a", limit: -1 }, /limit must be 0 or more/);
  refuses({ file: "a", limit: 51 }, /limit must be 50 or less/);
  refuses({ file: "a", limit: 1e308 }, /limit must be a whole number/);
  refuses({ file: "a", limit: null }, /limit must be a number/);
  refuses({ file: "a", target: 0 }, /target must be above 0/);
  refuses({ file: "a", target: 101 }, /target must be 100 or less/);
  refuses(json('{"file":"a","target":1e999}'), /target must be a number/);
  assert.equal(checkArguments(SCHEMA, { file: "a", limit: 50 }).limit, 50);
});

test("checks true and false", () => {
  refuses({ file: "a", flag: "true" }, /flag must be true or false/);
  refuses({ file: "a", flag: 1 }, /flag must be true or false/);
});

test("checks lists: type, size and every item", () => {
  refuses({ file: "a", list: "x" }, /list must be a list/);
  refuses({ file: "a", list: [] }, /list needs at least 1 item/);
  refuses({ file: "a", list: ["a", "b", "c", "d"] }, /list can hold at most 3 items/);
  refuses({ file: "a", list: ["a", 2] }, /list item 2 must be text/);
  refuses({ file: "a", list: ["toolong"] }, /list item 1 can be at most 5 characters/);
  refuses({ file: "a", list: [["a"]] }, /list item 1 must be text/);
});

test("isPlainObject", () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject(Object.create(null)), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject("x"), false);
});
