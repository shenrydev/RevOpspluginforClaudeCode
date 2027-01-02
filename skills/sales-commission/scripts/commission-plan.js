// The math of a sales commission plan: what each rep is paid for the deals
// they closed, tier by tier, with the threshold, the cap, the draw, the
// balance brought forward and clawbacks.
// The same rules as the Sales Commission Calculator, by the same author,
// written again for Node. A plan and deal rows in, numbers and plain lines
// out. It reads no file, loads nothing and never reads the clock. It holds
// no benchmarks, and it never says whether a plan or a payout is good.
//
// This file is the same, byte for byte, in GTM Agent Skills and in the GTM
// MCP Server, and a test in each pins its hash, so both give the same answer.
//
// Every amount is a whole number of cents held as a BigInt, so a sum is
// exact. A rate is never turned into a fraction of its own. A band's
// commission is one exact division, rounded once. The one rounding rule:
// to the nearest cent, a half away from zero. divRound is the only place
// it happens.
//
// The rules, for one rep:
//   bookings    the sum of the rep's deal credits. A credit is the amount x
//               the split percent, rounded to the cent. A row with a
//               negative amount is a clawback and lowers bookings.
//   base rate   on-target commission / quota, or the percent given.
//   tier        starts at quota x its start percent, rounded to the cent,
//               and pays the base rate x its multiplier.
//   marginal    each band of bookings is paid at its own tier's rate.
//   retroactive the highest tier reached pays on all bookings.
//   threshold   below it, commission is zero, whatever the bookings are,
//               also when they are below zero: no commission is paid and
//               no commission below zero is carried forward. A draw and a
//               balance brought forward are still settled. At or above it,
//               commission is paid on all bookings from the first unit. It
//               is a cliff.
//   cap         commission from the tiers is cut to the cap.
//   draw        the rep is paid the larger of commission and the draw. A
//               recoverable top-up is added to the balance the rep owes. A
//               non-recoverable top-up is written off.
//   balance     commission above the draw repays the balance brought
//               forward before it is paid out.
"use strict";

const MAX_TIERS = 6;
const MAX_REPS = 50;
const MAX_NAME = 40;
const MAX_DEAL_NAME = 60;
// The largest amount of money in one field or on one row.
const MAX_MONEY = 1000000000000;
const MAX_CENTS = 100000000000000n;
// A base rate in percent, a multiplier, a tier start or threshold in percent
// of quota, and a cap in percent of target commission.
const MAX_BASE_RATE = 100;
const MAX_MULTIPLIER = 100;
const MAX_START = 1000;
const MAX_CAP_PERCENT = 10000;
// The most deal rows that can be given as a list in place of a table.
const MAX_INLINE_DEALS = 100;
// How many rows of a list of problems are named one by one.
const ROW_CAP = 10;
const DEFAULT_REPS_LISTED = 10;

const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD"];
const SIGNS = ["$", "\u20ac", "\u00a3", "CA$", "A$"];
const PERIODS = ["month", "quarter", "year"];
const TIER_RULES = ["marginal", "retroactive"];
const DRAW_TYPES = ["recoverable", "non-recoverable"];

const KEYS = ["name", "currency", "period", "on_target_commission", "base_rate", "tiers_pay", "tiers", "threshold", "cap_amount", "cap_percent", "reps"];
const TIER_KEYS = ["from", "multiplier"];
const REP_KEYS = ["name", "quota", "on_target_commission", "draw", "draw_type", "balance"];
const DEAL_KEYS = ["rep", "amount", "split", "date", "deal"];

// What each column of a table of deals is for, and the whole header names
// each is guessed from, best first. A header must equal one of the names.
const COLUMNS = [
  { key: "rep", label: "rep", names: ["rep", "sales rep", "rep name", "owner", "deal owner", "opportunity owner", "owner name", "seller", "salesperson", "account executive", "ae", "assigned to"] },
  { key: "amount", label: "amount", names: ["amount", "deal amount", "opportunity amount", "bookings", "booking", "deal value", "value", "acv", "arr", "tcv", "revenue"] },
  { key: "split", label: "split", names: ["split", "split percent", "split pct", "credit split", "credit percent", "credit share", "share"] },
  { key: "date", label: "date", names: ["close date", "closed date", "date", "closed", "closed on", "date closed", "booking date", "booked date"] },
  { key: "deal", label: "deal", names: ["deal", "deal name", "opportunity", "opportunity name", "account", "account name", "customer", "company", "company name"] },
];

// Why a row of a table of deals is left out. The words are fixed: no part
// of a cell is ever put into one.
const REASONS = {
  rep: "no rep",
  amount: "no amount",
  number: "the amount is not a number that can be read",
  fine: "the amount has more than two decimal places",
  large: "the amount is too large",
  split: "the split is not a percent from 0 to 100 with at most two decimal places",
};

const ROUNDING = "Every amount is held in whole cents. Each band's commission is rounded to the nearest cent, a half away from zero, and the rounded bands are added up. A tier boundary, a split credit, a percent cap and a base rate target are rounded to the cent the same way.";
const NOTE = "This is arithmetic on the plan and the deal rows given. It is not payroll, tax or legal advice, and the signed plan document is what counts. It holds no benchmarks and does not say whether a plan or a payout is good.";

// A mistake in the plan or the deals. The message is written for a person.
class PlanError extends Error {}

// ---- Exact numbers ----

// n / d rounded to the nearest whole number. A half rounds away from zero:
// 0.5 becomes 1 and -0.5 becomes -1. This is the only rounding there is.
function divRound(n, d) {
  let top = n;
  let bottom = d;
  if (bottom < 0n) {
    top = -top;
    bottom = -bottom;
  }
  const negative = top < 0n;
  const size = negative ? -top : top;
  const quotient = (2n * size + bottom) / (2n * bottom);
  return negative ? -quotient : quotient;
}

// Plain digits with an optional decimal part, and optional commas between
// the thousands, as a whole number of 10^-places. More decimal places than
// `places` is refused, not rounded, so nothing given is changed without a
// word. The places are counted in the text as it is written, zeros at the
// end included: "1.200" may be one thousand two hundred written with a dot,
// so it is not read as 1.20.
// Returns { value } or { bad }, where bad is "number", "fine" or "large".
function scaled(text, places) {
  let body = text;
  if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(body)) body = body.replace(/,/g, "");
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(body)) return { bad: "number" };
  const cut = body.indexOf(".");
  const whole = (cut === -1 ? body : body.slice(0, cut)).replace(/^0+(?=\d)/, "");
  const rest = cut === -1 ? "" : body.slice(cut + 1);
  if (rest.length > places) return { bad: "fine" };
  if (whole.length > 15) return { bad: "large" };
  return { value: BigInt((whole === "" ? "0" : whole) + rest.padEnd(places, "0")) };
}

// A number from a plan, as a whole number of 10^-places. A number is read
// from its own shortest written form, so 61333.33 is exactly 6,133,333
// cents. Returns { value } or { bad }.
function fromNumber(value, places, signed) {
  if (typeof value !== "number" || !Number.isFinite(value)) return { bad: "number" };
  if (value < 0 && !signed) return { bad: "number" };
  const text = String(Math.abs(value));
  // A number so large or so small that it is written with an exponent.
  if (/e/i.test(text)) return { bad: Math.abs(value) >= 1 ? "large" : "fine" };
  const read = scaled(text, places);
  if (read.bad) return read;
  return { value: value < 0 ? -read.value : read.value };
}

// An amount of money typed in a cell, as cents. "1200", "1,200.50",
// "$1,200.5" and "-1200" all read. Returns { blank }, { bad } or { value }.
function moneyCell(cell) {
  let text = String(cell === null || cell === undefined ? "" : cell).trim();
  if (text === "") return { blank: true };
  if (text.length > 40) return { bad: "number" };
  let negative = false;
  if (text.charAt(0) === "-") {
    negative = true;
    text = text.slice(1).trim();
  }
  text = text.replace(/^(CA\$|A\$|\$|\u20ac|\u00a3)\s?/, "");
  const read = scaled(text, 2);
  if (read.bad) return read;
  if (read.value > MAX_CENTS) return { bad: "large" };
  return { value: negative ? -read.value : read.value };
}

// A split percent typed in a cell, as hundredths of a percent. "50", "50%"
// and "12.5 %" all read.
function splitCell(cell) {
  const text = String(cell === null || cell === undefined ? "" : cell).trim();
  if (text === "") return { blank: true };
  if (text.length > 40) return { bad: "split" };
  const read = scaled(text.replace(/\s?%$/, ""), 2);
  if (read.bad || read.value > 10000n) return { bad: "split" };
  return { value: read.value };
}

// ---- Words ----

function commas(digits) {
  return digits.replace(/\B(?=(\d{3})+$)/g, ",");
}

// A whole number of 10^-places written out, such as 15000 with four places
// as "1.5". Zeros at the end of the decimal part are dropped unless `keep`.
function decimal(value, places, keep) {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  let rest = places > 0 ? digits.slice(digits.length - places) : "";
  if (!keep) rest = rest.replace(/0+$/, "");
  return (negative ? "-" : "") + commas(whole) + (rest === "" ? "" : "." + rest);
}

// An amount of money from cents. Cents are shown when there are any:
// "$1,200" and "$1,200.50". A negative amount has its sign first.
function moneyText(cents, sign) {
  const negative = cents < 0n;
  const size = negative ? -cents : cents;
  return (negative ? "-" : "") + sign + decimal(size, 2, size % 100n !== 0n);
}

// n / d as a percent with two decimal places, rounded a half away from
// zero. Returns { text, exact } with no "about" in the text.
function share(n, d) {
  const top = n * 10000n;
  const rounded = divRound(top, d);
  return { text: decimal(rounded, 2) + "%", exact: rounded * d === top, hundredths: rounded };
}

function about(part) {
  return (part.exact ? "" : "about ") + part.text;
}

function count(value) {
  return commas(String(value));
}

function plural(value, one, many) {
  return count(value) + " " + (value === 1 ? one : many);
}

// Cents, hundredths of a percent and ten thousandths as plain numbers for
// the structured result. A figure is given there divided by 100 or by
// 10,000, and a plain number holds every cent only up to 2 to the power 46
// units, about 7.03e15 cents, and every ten thousandth only up to about
// 5.49e15. SAFE is below both, so every number given is the exact figure,
// and it is the most that fifty reps at the top amount can add up to, so no
// plan inside the limits is refused for its quota or its bookings. A figure
// past SAFE is refused, never rounded.
const SAFE = 5000000000000000n;

function plain(value) {
  if (value > SAFE || value < -SAFE) throw new PlanError("A figure in the result is too large to give exactly. Check the quota, the on-target commission and the deal amounts.");
  return Number(value);
}
function units(cents) {
  return cents === null ? null : plain(cents) / 100;
}
function hundredths(value) {
  return value === null ? null : plain(value) / 100;
}
function tenThousandths(value) {
  return value === null ? null : plain(value) / 10000;
}

// Lines up rows of text in columns. right: positions to align right.
function table(rows, right) {
  const widths = [];
  rows.forEach((row) => row.forEach((cell, index) => (widths[index] = Math.max(widths[index] || 0, String(cell).length))));
  return rows.map((row) => row.map((cell, index) => (right.includes(index) ? String(cell).padStart(widths[index]) : String(cell).padEnd(widths[index]))).join("  ").trimEnd());
}

// Characters that show nothing or change the direction of the text around
// them are taken out of a name, and control characters become spaces, so a
// name is one clean line and cannot hide text or start a new line. The tag
// characters, U+E0000 to U+E007F, show nothing and are taken out too.
const HIDDEN = /[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]/gu;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

function cleanName(value, most) {
  const max = most || MAX_NAME;
  let text = typeof value === "string" ? value : "";
  // Far more than any name needs. It keeps the work small for a huge cell.
  if (text.length > 4000) text = text.slice(0, 4000);
  text = text.replace(CONTROL, " ").replace(HIDDEN, "").replace(/\s+/g, " ").trim();
  if (text.length > max) {
    text = text.slice(0, max);
    const last = text.charCodeAt(text.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) text = text.slice(0, -1);
    text = text.trim();
  }
  return text;
}

// ---- Checking the plan ----

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Refuses any key that is not on the list, so a plan has nowhere to put a
// file name or a key such as "__proto__".
function checkKeys(object, allowed, where) {
  Object.keys(object).forEach((key) => {
    if (!allowed.includes(key)) throw new PlanError(`${where} has a key that is not allowed: "${cleanName(key)}". Allowed: ${allowed.join(", ")}.`);
  });
}

function given(object, key) {
  return Object.hasOwn(object, key) && object[key] !== undefined && object[key] !== null;
}

function moneyOf(object, key, label) {
  if (!given(object, key)) return null;
  const read = fromNumber(object[key], 2, false);
  if (read.bad === "fine") throw new PlanError(`${label} has more than two decimal places. It is not rounded for you.`);
  if (read.bad || read.value > MAX_CENTS) throw new PlanError(`${label} must be a number from 0 to ${count(MAX_MONEY)}, written without quotes, with at most two decimal places.`);
  return read.value;
}

function percentOf(object, key, places, most, label) {
  if (!given(object, key)) return null;
  const read = fromNumber(object[key], places, false);
  const top = BigInt(most) * 10n ** BigInt(places);
  if (read.bad || read.value > top) throw new PlanError(`${label} must be a number from 0 to ${count(most)}, written without quotes, with at most ${places === 2 ? "two" : "four"} decimal places.`);
  return read.value;
}

function choiceOf(object, key, list, label) {
  if (!given(object, key)) return null;
  if (!list.includes(object[key])) throw new PlanError(`${label} must be one of: ${list.join(", ")}.`);
  return object[key];
}

// Checks a plan and returns it as exact numbers. Throws a PlanError that
// says what is wrong. Nothing is filled in but what the messages name: the
// currency, one tier at 1 x when no tiers are given, and a recoverable draw.
function check(input) {
  if (!isObject(input)) throw new PlanError("The plan must be an object of keys and values.");
  checkKeys(input, KEYS, "The plan");

  if (given(input, "name") && typeof input.name !== "string") throw new PlanError("The name must be text.");
  const plan = {
    name: cleanName(input.name, 60),
    currency: choiceOf(input, "currency", CURRENCIES, "The currency") || "USD",
    period: choiceOf(input, "period", PERIODS, "The period"),
    basis: "otc",
    otc: moneyOf(input, "on_target_commission", "The on-target commission"),
    rate: percentOf(input, "base_rate", 4, MAX_BASE_RATE, "The base rate"),
    method: choiceOf(input, "tiers_pay", TIER_RULES, "tiers_pay"),
    tiers: [],
    threshold: percentOf(input, "threshold", 2, MAX_START, "The threshold") || 0n,
    cap: null,
    reps: [],
  };
  if (plan.otc !== null && plan.rate !== null) throw new PlanError("Give on_target_commission or base_rate, not both. One sets the base rate from the on-target amount and the quota, the other is the base rate itself.");
  if (plan.rate !== null) plan.basis = "rate";

  // The tiers. The first starts at zero, and each starts above the one before.
  if (given(input, "tiers")) {
    if (!Array.isArray(input.tiers) || input.tiers.length === 0) throw new PlanError("tiers must be a list of at least one tier.");
    if (input.tiers.length > MAX_TIERS) throw new PlanError(`A plan can have at most ${MAX_TIERS} tiers.`);
    input.tiers.forEach((tier, index) => {
      const where = `Tier ${index + 1}`;
      if (!isObject(tier)) throw new PlanError(`${where} must have a from and a multiplier.`);
      checkKeys(tier, TIER_KEYS, where);
      const from = percentOf(tier, "from", 2, MAX_START, `The start of tier ${index + 1}`);
      const mult = percentOf(tier, "multiplier", 4, MAX_MULTIPLIER, `The multiplier of tier ${index + 1}`);
      if (mult === null) throw new PlanError(`${where} needs a multiplier, such as 1 or 1.5.`);
      if (index === 0 && from !== null && from !== 0n) throw new PlanError("Tier 1 must start at 0, because the first unit of bookings has to fall in a tier.");
      if (index > 0 && from === null) throw new PlanError(`${where} needs a from: the percent of quota it starts at.`);
      if (index > 0 && from <= plan.tiers[index - 1].from) throw new PlanError(`${where} must start above the tier before it.`);
      plan.tiers.push({ from: index === 0 ? 0n : from, mult });
    });
  } else plan.tiers.push({ from: 0n, mult: 10000n });
  if (plan.method === null) {
    if (plan.tiers.length > 1) throw new PlanError("tiers_pay is needed when there is more than one tier: marginal or retroactive. The same plan pays different amounts under each, so it is never assumed.");
    plan.method = "marginal";
  }

  const capAmount = moneyOf(input, "cap_amount", "The cap amount");
  const capPercent = percentOf(input, "cap_percent", 2, MAX_CAP_PERCENT, "The cap percent");
  if (capAmount !== null && capPercent !== null) throw new PlanError("Give cap_amount or cap_percent, not both.");
  if (capAmount !== null) plan.cap = { type: "amount", value: capAmount };
  if (capPercent !== null) plan.cap = { type: "percent", value: capPercent };

  if (!Array.isArray(input.reps) || input.reps.length === 0) throw new PlanError("The plan needs reps: a list with a name and a quota for each rep.");
  if (input.reps.length > MAX_REPS) throw new PlanError(`A plan can have at most ${MAX_REPS} reps.`);
  // Names are held in a Map, never as the keys of an object.
  const seen = new Map();
  input.reps.forEach((row, index) => {
    const where = `Rep ${index + 1}`;
    if (!isObject(row)) throw new PlanError(`${where} must have a name and a quota.`);
    checkKeys(row, REP_KEYS, where);
    if (typeof row.name !== "string") throw new PlanError(`${where} needs a name, as text.`);
    const name = cleanName(row.name);
    if (name === "") throw new PlanError(`${where} needs a name.`);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new PlanError(`${where} has the same name as rep ${seen.get(key) + 1}, ignoring capitals. Deals are matched to a rep by name, so each name can be used once.`);
    seen.set(key, index);
    const quota = moneyOf(row, "quota", `The quota of rep ${index + 1}`);
    if (quota === null || quota === 0n) throw new PlanError(`${where} needs a quota above zero.`);
    const own = moneyOf(row, "on_target_commission", `The on-target commission of rep ${index + 1}`);
    const rep = { name, key, quota, otc: null, ownOtc: false, rate: null, target: null };
    if (plan.basis === "otc") {
      rep.ownOtc = own !== null;
      rep.otc = rep.ownOtc ? own : plan.otc;
      if (rep.otc === null) throw new PlanError(`${where} has no on-target commission. Give on_target_commission for the plan or for the rep, or give a base_rate for the plan.`);
      rep.rate = { num: rep.otc, den: quota };
      rep.target = rep.otc;
    } else {
      if (own !== null) throw new PlanError(`${where} has an on-target commission of its own, but the plan pays a base rate. Take one of the two out.`);
      rep.rate = { num: plan.rate, den: 1000000n };
      // Commission at exactly 100 percent of quota at the base rate.
      rep.target = divRound(quota * plan.rate, 1000000n);
    }
    rep.draw = moneyOf(row, "draw", `The draw of rep ${index + 1}`) || 0n;
    rep.drawType = choiceOf(row, "draw_type", DRAW_TYPES, `The draw type of rep ${index + 1}`) || "recoverable";
    rep.opening = moneyOf(row, "balance", `The balance brought forward of rep ${index + 1}`) || 0n;
    plan.reps.push(rep);
  });
  return plan;
}

// ---- Reading the deals ----

const DATE_SHAPE = /^(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}\.\d{1,2}\.\d{2,4})$/;

function dealRow(row, rep, amount, share, date, deal) {
  return {
    row,
    rep,
    key: rep.toLowerCase(),
    amount,
    split: share,
    // The credit for a split is rounded to the cent, a half away from zero.
    credit: divRound(amount * share, 10000n),
    date,
    deal,
  };
}

// Reads the deals from a table: { headers, rows }, each row a list of cells.
// columns: the position of each column by key, -1 for none. rep and amount
// are needed. A row that cannot be used is left out and named by its row
// in the file, with a fixed reason. data.rowNumbers, when the reader gives
// it, holds the row of each record in the file, blank rows counted. Without
// it the header is row 1 and the records count from row 2.
function dealsFromTable(data, columns) {
  const picked = {};
  COLUMNS.forEach((column) => {
    const index = columns && Number.isInteger(columns[column.key]) ? columns[column.key] : -1;
    picked[column.key] = index >= 0 && index < data.headers.length ? index : -1;
  });
  if (picked.rep === -1 || picked.amount === -1) throw new PlanError("The deals need a column for the rep and a column for the amount.");
  const used = new Map();
  COLUMNS.forEach((column) => {
    const index = picked[column.key];
    if (index === -1) return;
    if (used.has(index)) throw new PlanError(`The ${used.get(index)} and the ${column.label} point at the same column. Give each its own column.`);
    used.set(index, column.label);
  });
  const out = {
    source: "table",
    total: data.rows.length,
    columns: COLUMNS.filter((column) => picked[column.key] !== -1).map((column) => ({ key: column.key, label: column.label, header: cleanName(data.headers[picked[column.key]]) })),
    rows: [],
    leftOut: [],
    datesNotKept: 0,
  };
  const cell = (row, key) => (picked[key] === -1 || picked[key] >= row.length ? "" : row[picked[key]]);
  data.rows.forEach((row, index) => {
    const line = Array.isArray(data.rowNumbers) ? data.rowNumbers[index] : index + 2;
    const leave = (reason) => out.leftOut.push({ row: line, reason: REASONS[reason] });
    const rep = cleanName(cell(row, "rep"));
    if (rep === "") return leave("rep");
    const amount = moneyCell(cell(row, "amount"));
    if (amount.blank) return leave("amount");
    if (amount.bad) return leave(amount.bad);
    const split = splitCell(cell(row, "split"));
    if (split.bad) return leave("split");
    let date = String(cell(row, "date")).trim();
    if (date !== "" && !DATE_SHAPE.test(date)) {
      out.datesNotKept++;
      date = "";
    }
    out.rows.push(dealRow(line, rep, amount.value, split.blank ? 10000n : split.value, date, cleanName(cell(row, "deal"), MAX_DEAL_NAME)));
    return undefined;
  });
  return out;
}

// Reads the deals from a short list of rows given in place of a table:
// [{ rep, amount, split, date, deal }]. These are typed by the caller, so a
// row that cannot be used is a mistake and the whole list is refused.
function dealsFromRows(list) {
  if (!Array.isArray(list)) throw new PlanError("The deals must be a list of rows.");
  if (list.length > MAX_INLINE_DEALS) throw new PlanError(`At most ${MAX_INLINE_DEALS} deal rows can be given as a list. Save more than that as a CSV file.`);
  const out = { source: "list", total: list.length, columns: null, rows: [], leftOut: [], datesNotKept: 0 };
  list.forEach((row, index) => {
    const where = `Deal row ${index + 1}`;
    if (!isObject(row)) throw new PlanError(`${where} must have a rep and an amount.`);
    checkKeys(row, DEAL_KEYS, where);
    if (typeof row.rep !== "string" || cleanName(row.rep) === "") throw new PlanError(`${where} needs a rep, as text.`);
    if (!given(row, "amount")) throw new PlanError(`${where} needs an amount.`);
    const amount = fromNumber(row.amount, 2, true);
    if (amount.bad === "fine") throw new PlanError(`The amount of deal row ${index + 1} has more than two decimal places. It is not rounded for you.`);
    if (amount.bad || amount.value > MAX_CENTS || amount.value < -MAX_CENTS) throw new PlanError(`The amount of deal row ${index + 1} must be a number from -${count(MAX_MONEY)} to ${count(MAX_MONEY)}, written without quotes, with at most two decimal places.`);
    let share = 10000n;
    if (given(row, "split")) {
      const split = fromNumber(row.split, 2, false);
      if (split.bad || split.value > 10000n) throw new PlanError(`The split of deal row ${index + 1} must be a percent from 0 to 100 with at most two decimal places.`);
      share = split.value;
    }
    ["date", "deal"].forEach((key) => {
      if (given(row, key) && typeof row[key] !== "string") throw new PlanError(`${where}: the ${key} must be text.`);
    });
    let date = given(row, "date") ? row.date.trim() : "";
    if (date !== "" && !DATE_SHAPE.test(date)) {
      out.datesNotKept++;
      date = "";
    }
    out.rows.push(dealRow(index + 1, cleanName(row.rep), amount.value, share, date, cleanName(row.deal, MAX_DEAL_NAME)));
  });
  return out;
}

// ---- The math ----

// What a rep earns on `bookings`, before any draw. A band's commission is
//   bookings in the band x rate.num x multiplier / (rate.den x 10,000)
// rounded to the cent.
function earn(bookings, rep, plan) {
  // A tier starts at quota x its start, rounded to the cent.
  const bounds = plan.tiers.map((tier) => divRound(rep.quota * tier.from, 10000n));
  let reached = 0;
  for (let i = 1; i < bounds.length; i++) if (bookings >= bounds[i]) reached = i;
  const band = (tier, low, high, amount) => ({ tier, low, high, amount, mult: plan.tiers[tier].mult, commission: divRound(amount * rep.rate.num * plan.tiers[tier].mult, rep.rate.den * 10000n) });

  const bands = [];
  if (bookings < 0n || plan.method === "retroactive") {
    // Bookings below zero are charged at the first tier's rate. With
    // retroactive tiers, the tier reached pays on every unit of bookings.
    bands.push(band(reached, null, null, bookings));
  } else {
    for (let t = 0; t <= reached; t++) {
      const high = t + 1 < bounds.length ? bounds[t + 1] : null;
      const top = high !== null && bookings > high ? high : bookings;
      const amount = top - bounds[t];
      if (amount > 0n || t === 0) bands.push(band(t, bounds[t], high, amount));
    }
  }
  let tierTotal = 0n;
  bands.forEach((item) => (tierTotal += item.commission));

  const thresholdAt = plan.threshold > 0n ? divRound(rep.quota * plan.threshold, 10000n) : null;
  const below = thresholdAt !== null && bookings < thresholdAt;
  let commission = below ? 0n : tierTotal;

  let capAt = null;
  if (plan.cap !== null) capAt = plan.cap.type === "amount" ? plan.cap.value : divRound(rep.target * plan.cap.value, 10000n);
  let cut = 0n;
  if (capAt !== null && commission > capAt) {
    cut = commission - capAt;
    commission = capAt;
  }
  return { bounds, reached, bands, tierTotal, thresholdAt, below, capAt, cut, commission };
}

// Turns commission into a payout, with the draw and any balance owed.
//   commission at or above the draw: the rep is paid the commission, less
//     whatever of the balance brought forward the part above the draw repays.
//   commission below the draw: the rep is paid the draw. The top-up is added
//     to the balance when the draw is recoverable, and written off when not.
//   commission below zero: nothing is taken out of this payout. The amount
//     is added to the balance the rep owes.
function settle(commission, draw, type, opening) {
  const owed = commission < 0n ? -commission : 0n;
  const earned = commission > 0n ? commission : 0n;
  if (earned >= draw) {
    const above = earned - draw;
    const recovered = above < opening ? above : opening;
    return { earned, owed, topUp: 0n, forgiven: 0n, recovered, payout: earned - recovered, closing: opening - recovered + owed };
  }
  const topUp = draw - earned;
  const keep = type === "recoverable";
  return { earned, owed, topUp, forgiven: keep ? 0n : topUp, recovered: 0n, payout: draw, closing: opening + owed + (keep ? topUp : 0n) };
}

// Runs a checked plan over deals that were read. Each deal row goes to the
// rep with its name, small and capital letters counting as the same. A row
// for a rep who is not in the plan is counted apart and pays nothing.
function calculate(plan, deals) {
  const byKey = new Map();
  const reps = plan.reps.map((rep) => {
    const entry = Object.assign({}, rep, { deals: 0, won: 0n, clawed: 0n, bookings: 0n });
    byKey.set(rep.key, entry);
    return entry;
  });
  const strangers = new Map();
  const notInPlan = { rows: 0, total: 0n, names: [] };
  deals.rows.forEach((row) => {
    const rep = byKey.get(row.key);
    if (!rep) {
      notInPlan.rows++;
      notInPlan.total += row.credit;
      if (!strangers.has(row.key)) {
        strangers.set(row.key, true);
        notInPlan.names.push(row.rep);
      }
      return;
    }
    rep.deals++;
    if (row.credit < 0n) rep.clawed += row.credit;
    else rep.won += row.credit;
    rep.bookings += row.credit;
  });
  const sum = (pick) => reps.reduce((total, rep) => total + pick(rep), 0n);
  reps.forEach((rep) => {
    // Far past any real team, and it keeps every figure inside what the
    // structured result can hold exactly.
    if (rep.won > MAX_CENTS || -rep.clawed > MAX_CENTS) throw new PlanError(`The deals of ${rep.name} add up to more than ${count(MAX_MONEY)}. Check the amount column.`);
    rep.earned = earn(rep.bookings, rep, plan);
    rep.commission = rep.earned.commission;
    rep.settled = settle(rep.commission, rep.draw, rep.drawType, rep.opening);
    rep.payout = rep.settled.payout;
    // A commission or a payout past SAFE cents may not be given to the cent
    // as a plain number, so the plan and the deals are refused, not rounded.
    const figures = [rep.earned.tierTotal, rep.commission, rep.payout, rep.settled.closing].concat(rep.earned.bands.map((item) => item.commission));
    if (figures.some((value) => value > SAFE || value < -SAFE)) throw new PlanError(`The commission of ${rep.name} is too large to give exactly. It passes ${decimal(SAFE, 2, true)}. Check the quota, the on-target commission and the deal amounts.`);
  });
  const totals = {
    reps: reps.length,
    deals: reps.reduce((total, rep) => total + rep.deals, 0),
    quota: sum((rep) => rep.quota),
    won: sum((rep) => rep.won),
    clawed: sum((rep) => rep.clawed),
    bookings: sum((rep) => rep.bookings),
    tierTotal: sum((rep) => rep.earned.tierTotal),
    // What the threshold and the cap took off, rep by rep. A rep below the
    // threshold with bookings below zero has nothing taken off and nothing
    // charged, so that rep never lowers this figure. What was not charged
    // is held on its own, as an amount above zero.
    notPaid: sum((rep) => (rep.earned.tierTotal > rep.commission ? rep.earned.tierTotal - rep.commission : 0n)),
    notCharged: sum((rep) => (rep.earned.below && rep.earned.tierTotal < 0n ? -rep.earned.tierTotal : 0n)),
    commission: sum((rep) => rep.commission),
    topUp: sum((rep) => rep.settled.topUp),
    forgiven: sum((rep) => rep.settled.forgiven),
    recovered: sum((rep) => rep.settled.recovered),
    opening: sum((rep) => rep.opening),
    closing: sum((rep) => rep.settled.closing),
    payout: sum((rep) => rep.payout),
  };
  if ([totals.tierTotal, totals.commission, totals.payout, totals.closing, totals.notPaid, totals.notCharged].some((value) => value > SAFE || value < -SAFE)) throw new PlanError(`The commission of the team is too large to give exactly. It passes ${decimal(SAFE, 2, true)}. Check the quotas, the on-target commission and the deal amounts.`);
  return { plan, deals, reps, totals, notInPlan };
}

// ---- The report ----

// Turns a result into { lines, data }: a text summary and the same figures
// as an object. limit: for how many reps the tier arithmetic is listed.
function report(result, limit) {
  const { plan, deals, reps, totals, notInPlan } = result;
  const sign = SIGNS[CURRENCIES.indexOf(plan.currency)];
  const M = (cents) => moneyText(cents, sign);
  const percent = (value) => decimal(value, 2) + "%";
  const times = (value) => decimal(value, 4) + " x";
  const method = plan.method === "retroactive" ? "retroactive tiers" : "marginal tiers";
  const lines = [];
  const out = (line) => lines.push(line);

  let said = `Total payout ${M(totals.payout)} on ${M(totals.bookings)} of bookings`;
  said += totals.bookings > 0n ? `, ${about(share(totals.payout, totals.bookings))} of bookings. ` : ". ";
  said += `${plural(totals.reps, "rep", "reps")}, ${method}.`;
  out(`Answer: ${said}`);
  if (plan.name !== "") out(`Plan: ${plan.name}`);
  const leftOut = deals.leftOut.length;
  out(`Deal rows: ${count(deals.total)} given, ${count(totals.deals)} counted, ${count(leftOut)} left out, ${count(notInPlan.rows)} for a rep who is not in the plan`);
  if (deals.columns) out(`Columns used: ${deals.columns.map((column) => `${column.header} (${column.label})`).join(", ")}`);
  if (plan.period !== null) out(`Period: one ${plan.period}. Every quota, on-target amount and draw is for this one ${plan.period}. Nothing is prorated.`);
  if (plan.basis === "otc") {
    const own = reps.filter((rep) => rep.ownOtc).length;
    out(`Commission basis: on-target commission. A rep's base rate is the rep's on-target commission / the rep's quota.${plan.otc !== null ? ` The plan's on-target commission is ${M(plan.otc)}.` : ""}${own > 0 ? ` ${plural(own, "rep has", "reps have")} an on-target amount of their own.` : ""}`);
  } else out(`Commission basis: a base rate of ${decimal(plan.rate, 4)}% of bookings. Target commission is quota x the base rate.`);
  out(
    plan.method === "retroactive"
      ? "Tiers are retroactive: the multiplier of the highest tier reached is paid on all bookings, back to the first unit."
      : "Tiers are marginal: each band of bookings is paid at its own tier's rate, and reaching a tier changes nothing below it.",
  );
  plan.tiers.forEach((tier, index) => {
    const next = index + 1 < plan.tiers.length ? ` up to ${percent(plan.tiers[index + 1].from)}` : " and up";
    out(`  Tier ${index + 1}: from ${percent(tier.from)} of quota${next}, ${times(tier.mult)} the base rate`);
  });
  out(plan.threshold > 0n ? `Threshold: below ${percent(plan.threshold)} of quota nothing is paid. At ${percent(plan.threshold)} or above, commission is paid on all bookings, from the first unit.` : "Threshold: none.");
  out(plan.cap === null ? "Cap: none." : plan.cap.type === "amount" ? `Cap: commission from the tiers is capped at ${M(plan.cap.value)} for each rep.` : `Cap: commission from the tiers is capped at ${percent(plan.cap.value)} of target commission.`);
  out(
    "Clawbacks: a deal row with a negative amount lowers the rep's bookings before the tiers are applied. Commission below zero is never taken out of a payout. It is carried forward as a balance the rep owes." +
      (plan.threshold > 0n ? " A rep below the threshold gets zero commission whatever the bookings are, including below zero, so that rep is paid no commission and no commission below zero is carried forward." : ""),
  );
  out(`Rounding: ${ROUNDING}`);
  out(NOTE);

  const teamShare = totals.quota > 0n ? share(totals.bookings, totals.quota) : null;
  const cost = totals.bookings > 0n ? share(totals.payout, totals.bookings) : null;
  out("");
  out("Team");
  table(
    [
      ["Bookings", M(totals.bookings)],
      ["Team attainment", teamShare.text],
      [`Commission, ${method}`, M(totals.commission)],
      ["Total payout", M(totals.payout)],
      ["Cost of commission", cost === null ? "n/a" : `${cost.text} of bookings`],
    ],
    [1],
  ).forEach(out);

  // One row for each rep, with every rule that changed a number named.
  const changed = (rep) => {
    const earned = rep.earned;
    // Below the threshold with bookings below zero there is no commission
    // to pay and none to charge, so the line says that and names no amount.
    // It speaks of commission only: a draw and a balance brought forward
    // are still settled and shown in the draw table.
    if (earned.below && earned.tierTotal < 0n) return `Below the ${percent(plan.threshold)} threshold: no commission is paid and no commission below zero is carried forward`;
    if (earned.below) return `Below the ${percent(plan.threshold)} threshold: ${M(earned.tierTotal)} not paid`;
    if (earned.cut > 0n) return `Capped at ${M(earned.capAt)}: ${M(earned.cut)} taken off`;
    return "None";
  };
  const drawn = (rep) => {
    const settled = rep.settled;
    const parts = [];
    if (settled.topUp > 0n) parts.push(`Draw top-up ${M(settled.topUp)}, ${rep.drawType === "recoverable" ? "recoverable" : "not recoverable"}`);
    if (settled.recovered > 0n) parts.push(`${M(settled.recovered)} of the balance recovered`);
    if (settled.owed > 0n) parts.push(`${M(settled.owed)} below zero added to the balance`);
    return parts.length === 0 ? "None" : parts.join(". ");
  };
  const effective = (rep) => (rep.bookings > 0n ? share(rep.payout, rep.bookings) : null);
  out("");
  out(`By rep, ${method}`);
  const repRows = [["Rep", "Quota", "Bookings", "Attainment", "From the tiers", "Threshold or cap", "Commission", "Draw and balance", "Payout", "Effective rate"]];
  reps.forEach((rep) => repRows.push([rep.name, M(rep.quota), M(rep.bookings), share(rep.bookings, rep.quota).text, M(rep.earned.tierTotal), changed(rep), M(rep.commission), drawn(rep), M(rep.payout), effective(rep) === null ? "n/a" : effective(rep).text]));
  // What the threshold and the cap did to the team, in words.
  const teamChanged = [];
  if (totals.notPaid > 0n) teamChanged.push(`${M(totals.notPaid)} not paid`);
  if (totals.notCharged > 0n) teamChanged.push(`${M(-totals.notCharged)} below the threshold not charged`);
  const teamDraw = [];
  if (totals.topUp > 0n) teamDraw.push(`Top-ups ${M(totals.topUp)}`);
  if (totals.recovered > 0n) teamDraw.push(`recovered ${M(totals.recovered)}`);
  repRows.push([`Team, ${plural(totals.reps, "rep", "reps")}`, M(totals.quota), M(totals.bookings), teamShare.text, M(totals.tierTotal), teamChanged.length === 0 ? "None" : teamChanged.join(". "), M(totals.commission), teamDraw.length === 0 ? "None" : teamDraw.join(", "), M(totals.payout), cost === null ? "n/a" : cost.text]);
  table(repRows, [1, 2, 3, 4, 6, 8, 9]).forEach(out);

  // The arithmetic for every band, for the first reps.
  const rateOf = (rep, mult) => share(rep.rate.num * mult, rep.rate.den * 10000n);
  const baseText = (rep) => (plan.basis === "otc" ? `(${M(rep.rate.num)} / ${M(rep.rate.den)})` : `${decimal(rep.rate.num, 4)}%`);
  const bandLabel = (item) => {
    if (item.low === null) return `Tier ${item.tier + 1}: all bookings`;
    return `Tier ${item.tier + 1}: ${M(item.low)} ${item.high === null ? "and up" : `to ${M(item.high)}`}`;
  };
  const arithmetic = (rep, item) => `${M(item.amount)} x ${baseText(rep)} x ${decimal(item.mult, 4)} = ${M(item.commission)}`;
  const most = Math.min(limit === undefined || limit === null ? DEFAULT_REPS_LISTED : limit, reps.length);
  if (most > 0) {
    out("");
    out(`Commission by tier, ${method}`);
    const bandRows = [["Rep", "Tier and band", "Bookings in the band", "Rate", "Arithmetic", "Commission"]];
    reps.slice(0, most).forEach((rep) => {
      rep.earned.bands.forEach((item) => bandRows.push([rep.name, bandLabel(item), M(item.amount), about(rateOf(rep, item.mult)), arithmetic(rep, item), M(item.commission)]));
      if (rep.earned.below && rep.earned.tierTotal < 0n) bandRows.push([rep.name, "Below the threshold", "", "", `${share(rep.bookings, rep.quota).text} is below ${percent(plan.threshold)}, so the ${M(rep.earned.tierTotal)} from the tiers is not charged: no commission is paid and no commission below zero is carried forward`, ""]);
      else if (rep.earned.below) bandRows.push([rep.name, "Below the threshold", "", "", `${share(rep.bookings, rep.quota).text} is below ${percent(plan.threshold)}, so nothing is paid`, M(-rep.earned.tierTotal)]);
      if (rep.earned.cut > 0n) bandRows.push([rep.name, "Cap", "", "", `Commission is capped at ${M(rep.earned.capAt)}`, M(-rep.earned.cut)]);
    });
    table(bandRows, [2, 5]).forEach(out);
  }
  if (reps.length > most) out(`Capped: tier arithmetic for ${plural(reps.length - most, "more rep", "more reps")} is not shown.`);

  const withDraw = reps.filter((rep) => rep.draw > 0n || rep.opening > 0n || rep.settled.closing > 0n);
  if (withDraw.length > 0) {
    out("");
    out("Draws and balances");
    const drawRows = [["Rep", "Draw", "Draw type", "Balance brought forward", "Commission", "Top-up paid", "Recovered", "Written off", "Balance carried forward", "Payout"]];
    withDraw.forEach((rep) => {
      const settled = rep.settled;
      drawRows.push([rep.name, M(rep.draw), rep.draw === 0n ? "No draw" : rep.drawType === "recoverable" ? "Recoverable" : "Non-recoverable", M(rep.opening), M(rep.commission), M(settled.topUp), M(settled.recovered), M(settled.forgiven), M(settled.closing), M(rep.payout)]);
    });
    table(drawRows, [1, 3, 4, 5, 6, 7, 8, 9]).forEach(out);
  }

  const listed = deals.leftOut.slice(0, ROW_CAP);
  const names = notInPlan.names.slice(0, ROW_CAP);
  if (leftOut > 0 || notInPlan.rows > 0 || deals.datesNotKept > 0) out("");
  if (leftOut > 0) {
    out(`Left out: ${plural(leftOut, "deal row", "deal rows")}. Nothing in them was counted.`);
    listed.forEach((entry) => out(`  row ${entry.row}: ${entry.reason}`));
    if (leftOut > listed.length) out(`Capped: ${plural(leftOut - listed.length, "more row that was left out is", "more rows that were left out are")} not shown.`);
  }
  if (notInPlan.rows > 0) {
    out(`For a rep who is not in the plan: ${plural(notInPlan.rows, "deal row", "deal rows")}, ${M(notInPlan.total)} of credit. They pay nothing here. ${notInPlan.names.length === 1 ? "Name" : "Names"}: ${names.join(", ")}${notInPlan.names.length > names.length ? `, and ${count(notInPlan.names.length - names.length)} more` : ""}.`);
  }
  if (deals.datesNotKept > 0) out(`Dates not kept: ${count(deals.datesNotKept)}. A date is accepted and checked but not used in the result, so those rows are still counted.`);

  const data = {
    answer: said,
    name: plan.name || null,
    currency: plan.currency,
    period: plan.period,
    tiersPay: plan.method,
    basis: plan.basis === "otc" ? "on-target commission" : "base rate",
    onTargetCommission: units(plan.otc),
    baseRatePercent: tenThousandths(plan.rate),
    tiers: plan.tiers.map((tier, index) => ({ tier: index + 1, fromPercent: hundredths(tier.from), multiplier: tenThousandths(tier.mult) })),
    thresholdPercent: plan.threshold > 0n ? hundredths(plan.threshold) : null,
    cap: plan.cap === null ? null : plan.cap.type === "amount" ? { type: "amount", amount: units(plan.cap.value) } : { type: "percent of target commission", percent: hundredths(plan.cap.value) },
    dealRows: { given: deals.total, counted: totals.deals, leftOut, forARepNotInThePlan: notInPlan.rows, datesNotKept: deals.datesNotKept },
    columns: deals.columns ? Object.fromEntries(deals.columns.map((column) => [column.key, column.header])) : null,
    team: {
      reps: totals.reps,
      quota: units(totals.quota),
      won: units(totals.won),
      clawedBack: units(-totals.clawed),
      bookings: units(totals.bookings),
      attainmentPercent: hundredths(teamShare.hundredths),
      commissionFromTheTiers: units(totals.tierTotal),
      notPaid: units(totals.notPaid),
      notCharged: units(totals.notCharged),
      commission: units(totals.commission),
      topUps: units(totals.topUp),
      writtenOff: units(totals.forgiven),
      recovered: units(totals.recovered),
      balanceBroughtForward: units(totals.opening),
      balanceCarriedForward: units(totals.closing),
      payout: units(totals.payout),
      costOfCommissionPercent: cost === null ? null : hundredths(cost.hundredths),
    },
    reps: reps.map((rep) => ({
      rep: rep.name,
      quota: units(rep.quota),
      onTargetCommission: units(rep.otc),
      targetCommission: units(rep.target),
      dealRows: rep.deals,
      won: units(rep.won),
      clawedBack: units(-rep.clawed),
      bookings: units(rep.bookings),
      attainmentPercent: hundredths(share(rep.bookings, rep.quota).hundredths),
      tierReached: rep.earned.reached + 1,
      commissionFromTheTiers: units(rep.earned.tierTotal),
      belowThreshold: rep.earned.below,
      thresholdAt: units(rep.earned.thresholdAt),
      capAt: units(rep.earned.capAt),
      takenOffByTheCap: units(rep.earned.cut),
      commission: units(rep.commission),
      draw: units(rep.draw),
      drawType: rep.draw === 0n ? null : rep.drawType,
      topUpPaid: units(rep.settled.topUp),
      writtenOff: units(rep.settled.forgiven),
      balanceBroughtForward: units(rep.opening),
      recovered: units(rep.settled.recovered),
      commissionBelowZeroAddedToTheBalance: units(rep.settled.owed),
      balanceCarriedForward: units(rep.settled.closing),
      payout: units(rep.payout),
      effectiveRatePercent: effective(rep) === null ? null : hundredths(effective(rep).hundredths),
      bands: rep.earned.bands.map((item) => ({
        tier: item.tier + 1,
        from: units(item.low),
        to: units(item.high),
        bookings: units(item.amount),
        multiplier: tenThousandths(item.mult),
        ratePercent: hundredths(rateOf(rep, item.mult).hundredths),
        commission: units(item.commission),
      })),
    })),
    repsWithTierArithmeticNotShown: reps.length - most,
    leftOut: { rows: leftOut, list: listed, notShown: leftOut - listed.length },
    notInThePlan: { rows: notInPlan.rows, credit: units(notInPlan.total), names, namesNotShown: notInPlan.names.length - names.length },
    rounding: ROUNDING,
    note: NOTE,
  };
  return { lines, data };
}

module.exports = {
  PlanError,
  check,
  dealsFromTable,
  dealsFromRows,
  calculate,
  report,
  earn,
  settle,
  divRound,
  cleanName,
  COLUMNS,
  CURRENCIES,
  PERIODS,
  TIER_RULES,
  DRAW_TYPES,
  KEYS,
  TIER_KEYS,
  REP_KEYS,
  DEAL_KEYS,
  REASONS,
  ROUNDING,
  NOTE,
  MAX_TIERS,
  MAX_REPS,
  MAX_NAME,
  MAX_DEAL_NAME,
  MAX_MONEY,
  MAX_BASE_RATE,
  MAX_MULTIPLIER,
  MAX_START,
  MAX_CAP_PERCENT,
  MAX_INLINE_DEALS,
  DEFAULT_REPS_LISTED,
};
