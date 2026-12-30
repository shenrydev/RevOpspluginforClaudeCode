// Ported from the tests of GTM MCP Server 0.6.0. Only the paths differ.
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

// A schema with a list of numbers, a fixed list of values and an object
// inside it, as reverse_funnel and systems_scorecard use.
const NESTED = {
  type: "object",
  properties: {
    rates: { type: "array", items: { type: "number", exclusiveMinimum: 0, maximum: 100 }, minItems: 1, maxItems: 3 },
    pick: { enum: [0, 1, "n"] },
    answers: {
      type: "object",
      properties: { "q-one": { enum: [0, 1, 2, 3, "n", "x"] }, "q-two": { enum: [0, 1, 2, 3, "n", "x"] }, a: { type: "string", maxLength: 3 }, b: { type: "integer", minimum: 0, maximum: 9 }, c: { enum: [1] }, d: { enum: [1] }, e: { enum: [1] }, f: { enum: [1] } },
      required: [],
      additionalProperties: false,
    },
    strict: { type: "object", properties: { must: { type: "boolean" } }, required: ["must"], additionalProperties: false },
  },
  required: [],
  additionalProperties: false,
};
const refusesNested = (given, pattern) =>
  assert.throws(() => checkArguments(NESTED, given), (error) => {
    assert.ok(error instanceof UsageError, String(error && error.stack));
    assert.match(error.message, pattern);
    return true;
  });

test("a list of numbers is checked item by item", () => {
  assert.deepEqual(checkArguments(NESTED, { rates: [25, 0.5, 100] }).rates, [25, 0.5, 100]);
  refusesNested({ rates: [25, "40"] }, /rates item 2 must be a number, written without quotes/);
  refusesNested({ rates: [0] }, /rates item 1 must be above 0/);
  refusesNested({ rates: [100.01] }, /rates item 1 must be 100 or less/);
  refusesNested({ rates: [1, 2, 3, 4] }, /rates can hold at most 3 items/);
  refusesNested({ rates: [null] }, /rates item 1 must be a number/);
  refusesNested({ rates: [[1]] }, /rates item 1 must be a number/);
  refusesNested({ rates: json("[1e999]") }, /rates item 1 must be a number/);
});

test("a value from a fixed list must be one of them exactly", () => {
  assert.equal(checkArguments(NESTED, { pick: 0 }).pick, 0);
  assert.equal(checkArguments(NESTED, { pick: "n" }).pick, "n");
  ["0", "1", 2, "N", null, true, false, [0], {}, 0.5, ""].forEach((pick) => refusesNested({ pick }, /^pick must be one of: 0, 1, "n"\.$/));
});

test("an object inside the arguments holds only the keys its schema names", () => {
  const checked = checkArguments(NESTED, { answers: { "q-two": "x", "q-one": 3, b: 9 } });
  assert.deepEqual(Object.assign({}, checked.answers), { "q-one": 3, "q-two": "x", b: 9 });
  assert.equal(Object.getPrototypeOf(checked.answers), null);
  assert.deepEqual(Object.keys(checkArguments(NESTED, { answers: {} }).answers), []);
  [null, [], "x", 3, true].forEach((answers) => refusesNested({ answers }, /^answers must be an object\.$/));
  refusesNested({ answers: { "q-one": 4 } }, /^answers\.q-one must be one of: 0, 1, 2, 3, "n", "x"\.$/);
  refusesNested({ answers: { a: "long" } }, /^answers\.a can be at most 3 characters\.$/);
  refusesNested({ answers: { b: 10 } }, /^answers\.b must be 9 or less\.$/);
  refusesNested({ answers: { "q-three": 1 } }, /^Unknown key q-three in answers\. Its keys are: q-one, q-two, a, b, c, d, and 2 more\.$/);
  refusesNested({ answers: { "bad\u001b[31mkey": 1 } }, /Unknown key bad \[31mkey in answers/);
  refusesNested({ strict: {} }, /^strict needs the key must\.$/);
  assert.deepEqual(Object.assign({}, checkArguments(NESTED, { strict: { must: false } }).strict), { must: false });
});

test("an object inside the arguments refuses __proto__ and constructor, takes no inherited key and pollutes nothing", () => {
  refusesNested(json('{"answers":{"__proto__":{"q-one":3}}}'), /Unknown key __proto__ in answers/);
  refusesNested(json('{"answers":{"constructor":{"prototype":{"polluted":true}}}}'), /Unknown key constructor in answers/);
  refusesNested(json('{"answers":{"hasOwnProperty":1}}'), /Unknown key hasOwnProperty in answers/);
  const inherited = Object.create({ "q-one": 3 });
  assert.deepEqual(Object.keys(checkArguments(NESTED, { answers: inherited }).answers), []);
  assert.equal({}.polluted, undefined);
  assert.equal({}["q-one"], undefined);
  assert.equal(Object.prototype.polluted, undefined);
});
