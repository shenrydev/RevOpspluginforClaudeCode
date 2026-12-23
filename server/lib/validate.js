// Checks tool arguments against a tool's input schema by hand.
// It understands only the few schema words the tools use, and it refuses
// anything it was not told about. Nothing is copied from the arguments by
// name into an existing object, so a key such as "__proto__" has no effect.
"use strict";

const { UsageError, show } = require("./common.js");

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkValue(value, rule, name) {
  if (rule.type === "string") {
    if (typeof value !== "string") throw new UsageError(`${name} must be text.`);
    if (value.includes("\u0000")) throw new UsageError(`${name} cannot contain a NUL character.`);
    if (rule.minLength !== undefined && value.trim().length < rule.minLength) throw new UsageError(`${name} cannot be empty.`);
    if (rule.maxLength !== undefined && value.length > rule.maxLength) throw new UsageError(`${name} can be at most ${rule.maxLength} characters.`);
    if (rule.pattern !== undefined && !new RegExp(rule.pattern).test(value)) throw new UsageError(`${name} is not written the way this tool expects. ${String(rule.description || "").split(". ")[0]}.`.replace(/\.\.$/, "."));
    return value;
  }
  if (rule.type === "integer" || rule.type === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new UsageError(`${name} must be a number, written without quotes.`);
    if (rule.type === "integer" && !Number.isSafeInteger(value)) throw new UsageError(`${name} must be a whole number.`);
    if (rule.minimum !== undefined && value < rule.minimum) throw new UsageError(`${name} must be ${rule.minimum} or more.`);
    if (rule.exclusiveMinimum !== undefined && value <= rule.exclusiveMinimum) throw new UsageError(`${name} must be above ${rule.exclusiveMinimum}.`);
    if (rule.maximum !== undefined && value > rule.maximum) throw new UsageError(`${name} must be ${rule.maximum} or less.`);
    return value;
  }
  if (rule.type === "boolean") {
    if (typeof value !== "boolean") throw new UsageError(`${name} must be true or false, written without quotes.`);
    return value;
  }
  if (rule.type === "array") {
    if (!Array.isArray(value)) throw new UsageError(`${name} must be a list.`);
    if (rule.minItems !== undefined && value.length < rule.minItems) throw new UsageError(`${name} needs at least ${rule.minItems} ${rule.minItems === 1 ? "item" : "items"}.`);
    if (rule.maxItems !== undefined && value.length > rule.maxItems) throw new UsageError(`${name} can hold at most ${rule.maxItems} items.`);
    return value.map((item, index) => checkValue(item, rule.items, `${name} item ${index + 1}`));
  }
  throw new Error(`The schema for ${name} uses a type this server does not check.`);
}

// Returns a new object that holds only the arguments the schema names, each
// one checked. Throws a UsageError that says what is wrong.
function checkArguments(schema, given) {
  if (!isPlainObject(given)) throw new UsageError("The arguments must be an object.");
  const allowed = Object.keys(schema.properties);
  Object.keys(given).forEach((key) => {
    if (!Object.hasOwn(schema.properties, key)) {
      throw new UsageError(`Unknown argument ${show(key, 60)}. The arguments are: ${allowed.join(", ")}.`);
    }
  });
  const checked = Object.create(null);
  allowed.forEach((key) => {
    if (!Object.hasOwn(given, key) || given[key] === undefined) return;
    checked[key] = checkValue(given[key], schema.properties[key], key);
  });
  (schema.required || []).forEach((key) => {
    if (!Object.hasOwn(checked, key)) throw new UsageError(`The ${key} argument is required.`);
  });
  return checked;
}

module.exports = { checkArguments, isPlainObject };
