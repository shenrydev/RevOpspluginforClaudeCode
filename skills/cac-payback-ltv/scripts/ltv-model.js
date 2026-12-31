// The math of customer acquisition cost, payback, expected lifetime and
// lifetime value, with every definition spelled out.
// The same math as the CAC Payback and LTV Calculator, by the same author.
// Numbers and names in, numbers and plain lines out. It reads no file, loads
// nothing and never reads the clock. It holds no benchmarks and no targets.
//
// This file is the same, byte for byte, in GTM Agent Skills and in the GTM
// MCP Server, and a test in each pins its hash, so both give the same answer.
//
// The model, for one customer, month by month:
//   month 1 is paid in full. After each month a share of customers leaves
//   (monthly churn c), and the revenue of those who stay grows by the monthly
//   expansion g. So the expected margin in month t is
//     m x ((1 - c) x (1 + g))^(t - 1)        with m = revenue x gross margin.
//   The discounted variant divides month t by (1 + d)^(t - 1).
// Every figure is a sum of that series, in closed form.
"use strict";

const MAX_MONEY = 1e12;
const MAX_CUSTOMERS = 1e9;
// The most months the curve is ever counted over, and the largest cap.
const MAX_MONTHS = 600;
const MAX_RATE = 1000;
const MIN_MARGIN = -100;
const MAX_LINES = 20;
const MAX_NAME = 40;
const KEYS = ["name", "currency", "spend", "customers", "revenue", "revenue_unit", "margin", "churn", "churn_unit", "expansion", "discount", "cap_months"];
const LINE_KEYS = ["name", "amount", "in_cac"];
const DEFAULT_CURVE_MONTHS = 24;
// The currencies. The code picks the sign and nothing else.
const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD"];
const SIGNS = ["$", "\u20ac", "\u00a3", "CA$", "A$"];
const UNITS = ["month", "year"];

const NOTE = "This is arithmetic on the numbers given. It holds no benchmarks and no targets, and it does not say what a good figure is. Churn here is logo churn, the share of customers who leave, and lifetime value is counted on gross margin, not on revenue.";

// A mistake in the numbers given. The message is written for a person.
class ModelError extends Error {}

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

// ---- Words ----

// From here up a number is not written out, because it would print in
// exponent form. The text says "more than" the largest figure written in full.
const LIMIT = 1e21;
const LIMIT_TEXT = "999,999,999,999,999,999,999";

function commas(digits) {
  return /^\d+$/.test(digits) ? digits.replace(/\B(?=(\d{3})+$)/g, ",") : digits;
}

// A number with commas between the thousands and a fixed number of decimal places.
function fixed(value, places) {
  const size = Math.abs(value);
  if (size >= LIMIT) return (value < 0 ? "less than -" : "more than ") + LIMIT_TEXT;
  const text = size >= 1e15 ? String(Math.round(size)) : size.toFixed(places);
  const cut = text.indexOf(".");
  const digits = cut === -1 ? text : text.slice(0, cut);
  const rest = cut === -1 ? "" : text.slice(cut);
  const zero = /^[0.]*$/.test(text);
  return (value < 0 && !zero ? "-" : "") + commas(digits) + rest;
}

function count(value) {
  return fixed(value, 0);
}

// A number with at most `places` decimal places and no trailing zeros.
function number(value, places) {
  const text = fixed(value, places);
  return text.indexOf(".") === -1 ? text : text.replace(/\.?0+$/, "");
}

// Money is shown in whole units from 1,000 up, and with two decimal places
// below that when there is a part of a unit to show.
function showsCents(value) {
  return Math.abs(value) < 1000 && Math.round(value * 100) !== Math.round(value) * 100;
}

function percent(value) {
  return number(value, 2) + "%";
}

// A length of time, such as "11.3 months" or "1 month".
function monthsText(value) {
  const text = number(value, 1);
  return text + (text === "1" ? " month" : " months");
}

function ratioText(value) {
  return fixed(value, 1) + "x";
}

function plural(value, one, many) {
  return count(value) + " " + (value === 1 ? one : many);
}

// The same rounding as the words above, for the structured result.
function roundTo(value, places) {
  if (value === null || !Number.isFinite(value)) return null;
  const scale = Math.pow(10, places);
  return Math.round(value * scale) / scale;
}
function roundMoney(value) {
  return value === null ? null : roundTo(value, showsCents(value) ? 2 : 0);
}

// A name, made one line and cut to a fixed length. Control and
// text-direction characters become spaces, and characters that show nothing
// (zero width characters, the soft hyphen and the tag characters) are taken
// out, so a name cannot hide text.
function cleanName(value, most) {
  const max = most || MAX_NAME;
  let text = typeof value === "string" ? value : "";
  text = text
    .replace(/[\u00ad\u200b-\u200d\u2060-\u2064\u{e0000}-\u{e007f}]/gu, "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > max) {
    text = text.slice(0, max);
    const last = text.charCodeAt(text.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) text = text.slice(0, -1);
    text = text.trim();
  }
  return text;
}

// Refuses any key that is not on the list, so the numbers have nowhere to
// put a file name or a key such as "__proto__".
function checkKeys(object, allowed, where) {
  Object.keys(object).forEach((key) => {
    if (!allowed.includes(key)) throw new ModelError(`${where} has a key that is not allowed: "${cleanName(key)}". Allowed: ${allowed.join(", ")}.`);
  });
}

// Lines up rows of text in columns. right: positions to align right.
function table(rows, right) {
  const widths = [];
  rows.forEach((row) => row.forEach((cell, index) => (widths[index] = Math.max(widths[index] || 0, String(cell).length))));
  return rows.map((row) => row.map((cell, index) => (right.includes(index) ? String(cell).padStart(widths[index]) : String(cell).padEnd(widths[index]))).join("  ").trimEnd());
}

// ---- Checking what was given ----

function numberIn(value, min, max, what, range) {
  if (!isNumber(value) || value < min || value > max) throw new ModelError(`${what} must be ${range}.`);
  return value;
}

const given = (value) => value !== undefined && value !== null;

function unitIn(value, what) {
  if (!given(value)) return "month";
  if (!UNITS.includes(value)) throw new ModelError(`${what} must be month or year.`);
  return value;
}

// Checks what was given and returns the inputs the math runs on.
// input: { name, currency, spend: [{ name, amount, in_cac }], customers, revenue,
//          revenue_unit, margin, churn, churn_unit, expansion, discount,
//          cap_months }
// spend, customers, revenue, margin and churn are needed.
function check(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new ModelError("The numbers must be an object with spend, customers, revenue, margin and churn.");
  const source = input;
  checkKeys(source, KEYS, "The set of numbers");
  if (given(source.name) && typeof source.name !== "string") throw new ModelError("The name must be text.");
  let currency = "USD";
  if (given(source.currency)) {
    if (!CURRENCIES.includes(source.currency)) throw new ModelError(`The currency must be one of ${CURRENCIES.join(", ")}.`);
    currency = source.currency;
  }
  if (!Array.isArray(source.spend) || source.spend.length === 0) throw new ModelError("The spend is needed: at least one line of sales and marketing spend, with its amount.");
  if (source.spend.length > MAX_LINES) throw new ModelError(`The spend can hold at most ${MAX_LINES} lines.`);
  const lines = source.spend.map((line, index) => {
    const where = `Spend line ${index + 1}`;
    if (line === null || typeof line !== "object" || Array.isArray(line)) throw new ModelError(`${where} must have an amount.`);
    checkKeys(line, LINE_KEYS, where);
    if (given(line.name) && typeof line.name !== "string") throw new ModelError(`${where}: the name must be text.`);
    if (given(line.in_cac) && typeof line.in_cac !== "boolean") throw new ModelError(`${where}: in_cac must be true or false.`);
    return { name: cleanName(line.name) || `Line ${index + 1}`, amount: numberIn(line.amount, 0, MAX_MONEY, `The amount of ${where.charAt(0).toLowerCase() + where.slice(1)}`, "a number from 0 to 1,000,000,000,000"), included: line.in_cac !== false };
  });
  if (!lines.some((line) => line.included)) throw new ModelError("No spend line is counted in CAC. Count at least one.");
  if (!given(source.customers)) throw new ModelError("The new customers won in the period are needed.");
  if (!given(source.revenue)) throw new ModelError("The average revenue from one account is needed.");
  if (!given(source.margin)) throw new ModelError("The gross margin is needed, in percent.");
  if (!given(source.churn)) throw new ModelError("The churn is needed, in percent.");
  const cap = given(source.cap_months) ? source.cap_months : null;
  if (cap !== null && (!isNumber(cap) || Math.floor(cap) !== cap || cap < 1 || cap > MAX_MONTHS)) throw new ModelError(`The cap on lifetime must be a whole number of months from 1 to ${MAX_MONTHS}.`);
  return {
    name: cleanName(source.name, 60),
    currency,
    lines,
    customers: numberIn(source.customers, 0, MAX_CUSTOMERS, "The new customers", "a number from 0 to 1,000,000,000"),
    revenueTyped: numberIn(source.revenue, 0, MAX_MONEY, "The revenue from one account", "a number from 0 to 1,000,000,000,000"),
    revenueUnit: unitIn(source.revenue_unit, "The revenue unit"),
    margin: numberIn(source.margin, MIN_MARGIN, 100, "The gross margin", "a percent from -100 to 100"),
    churnTyped: numberIn(source.churn, 0, 100, "The churn", "a percent from 0 to 100"),
    churnUnit: unitIn(source.churn_unit, "The churn unit"),
    expansion: given(source.expansion) ? numberIn(source.expansion, 0, MAX_RATE, "The expansion", "a percent from 0 to 1,000 a year") : null,
    discountTyped: given(source.discount) ? numberIn(source.discount, 0, MAX_RATE, "The discount rate", "a percent from 0 to 1,000 a year") : null,
    cap,
  };
}

// ---- The math ----

// A yearly rate as the monthly rate that compounds to it.
// Churn: 1 - (1 - a)^(1/12). Growth and discount: (1 + a)^(1/12) - 1.
function monthlyChurn(annual) {
  return 1 - Math.pow(1 - annual, 1 / 12);
}

function annualChurn(monthly) {
  return 1 - Math.pow(1 - monthly, 12);
}

function monthlyGrowth(annual) {
  return Math.pow(1 + annual, 1 / 12) - 1;
}

// 1 + q + q^2 + ... for n terms.
function geometric(q, n) {
  if (Math.abs(q - 1) < 1e-12) return n;
  return (1 - Math.pow(q, n)) / (1 - q);
}

const NO_CUSTOMERS = "No customers were won, so there is nothing to divide the spend by.";
const NO_MARGIN = "Margin from one account is zero or below, so the cost is never earned back.";
const NO_REVENUE = "Revenue from one account is zero, so the cost is never earned back.";
const UNBOUNDED_CHURN = "Churn is zero, so the lifetime has no end. Set a cap on lifetime to get a figure.";
const UNBOUNDED_GROWTH = "Expansion is as large as churn or larger, so lifetime value grows without bound. Set a cap on lifetime to get a figure.";
const UNBOUNDED_DISCOUNT = "Expansion is as large as churn and the discount rate together, or larger, so lifetime value grows without bound even when discounted. Set a cap on lifetime to get a figure.";
const ZERO_CAC = "CAC is zero, so there is no ratio.";

// Every figure for one set of numbers.
//   spend, customers           what was spent and how many were won
//   arpa                       revenue from one account each month
//   margin                     gross margin, in percent
//   churn, growth, discount    monthly rates as fractions (growth and discount may be null)
//   cap                        whole months, or null for no cap
// A figure that cannot be worked out is null and comes with a reason.
function metrics(p) {
  const out = {
    cac: null,
    cacReason: "",
    marginMonthly: (p.arpa * p.margin) / 100,
    paybackMargin: null,
    paybackMarginReason: "",
    paybackMarginPastCap: false,
    paybackRevenue: null,
    paybackRevenueReason: "",
    paybackRevenuePastCap: false,
    lifetimeUncapped: null,
    lifetimeCapped: null,
    lifetime: null,
    lifetimeReason: "",
    ltvUncapped: null,
    ltvUncappedReason: "",
    ltvCapped: null,
    ltvDiscounted: null,
    ltvDiscountedReason: "",
    ltv: null,
    ltvKind: null,
    ltvReason: "",
    ratio: null,
    ratioReason: "",
    breakEven: null,
    breakEvenReason: "",
    horizon: p.cap === null ? MAX_MONTHS : p.cap,
    keep: null,
    curve: null,
  };
  const growth = p.growth === null ? 0 : p.growth;

  if (p.customers === 0) out.cacReason = NO_CUSTOMERS;
  else out.cac = p.spend / p.customers;

  if (out.cac !== null) {
    if (out.cac === 0) out.paybackMargin = 0;
    else if (out.marginMonthly <= 0) out.paybackMarginReason = NO_MARGIN;
    else out.paybackMargin = out.cac / out.marginMonthly;
    out.paybackMarginPastCap = out.paybackMargin !== null && p.cap !== null && out.paybackMargin > p.cap;
    if (out.cac === 0) out.paybackRevenue = 0;
    else if (p.arpa === 0) out.paybackRevenueReason = NO_REVENUE;
    else out.paybackRevenue = out.cac / p.arpa;
    out.paybackRevenuePastCap = out.paybackRevenue !== null && p.cap !== null && out.paybackRevenue > p.cap;
  }

  if (p.churn > 0) out.lifetimeUncapped = 1 / p.churn;
  if (p.cap !== null) out.lifetimeCapped = geometric(1 - p.churn, p.cap);
  out.lifetime = p.cap !== null ? out.lifetimeCapped : out.lifetimeUncapped;
  if (out.lifetime === null) out.lifetimeReason = UNBOUNDED_CHURN;

  // What one month's expected margin is, as a share of the month before.
  const keep = (1 - p.churn) * (1 + growth);
  out.keep = keep;
  const unboundedReason = p.churn === 0 && growth === 0 ? UNBOUNDED_CHURN : UNBOUNDED_GROWTH;
  if (keep < 1) out.ltvUncapped = out.marginMonthly / (1 - keep);
  else out.ltvUncappedReason = unboundedReason;
  if (p.cap !== null) out.ltvCapped = out.marginMonthly * geometric(keep, p.cap);
  if (p.discount !== null) {
    const kept = keep / (1 + p.discount);
    if (p.cap !== null) out.ltvDiscounted = out.marginMonthly * geometric(kept, p.cap);
    // With no cap the discounted sum has an end whenever each discounted
    // month is worth less than the one before, even if the plain sum has none.
    else if (kept < 1) out.ltvDiscounted = out.marginMonthly / (1 - kept);
    else out.ltvDiscountedReason = p.discount > 0 ? UNBOUNDED_DISCOUNT : unboundedReason;
  }
  // The headline uses every input that was given.
  if (p.discount !== null) {
    out.ltv = out.ltvDiscounted;
    out.ltvKind = "discounted";
    out.ltvReason = out.ltvDiscountedReason;
  } else if (p.cap !== null) {
    out.ltv = out.ltvCapped;
    out.ltvKind = "capped";
  } else {
    out.ltv = out.ltvUncapped;
    out.ltvKind = "uncapped";
    out.ltvReason = out.ltvUncappedReason;
  }

  // The curve: what one customer has brought in, in margin, by the end of
  // each month. Not discounted.
  const curve = [0];
  let total = 0;
  let month = out.marginMonthly;
  for (let t = 1; t <= out.horizon; t++) {
    total += month;
    curve.push(total);
    month *= keep;
  }
  out.curve = curve;
  if (out.cac !== null) {
    if (out.cac === 0) out.breakEven = 0;
    else if (out.marginMonthly <= 0) out.breakEvenReason = NO_MARGIN;
    else {
      for (let b = 1; b <= out.horizon; b++) {
        if (curve[b] >= out.cac * (1 - 1e-12)) {
          out.breakEven = b;
          break;
        }
      }
      if (out.breakEven === null) out.breakEvenReason = p.cap !== null ? `Not reached within the cap of ${p.cap} months.` : `Not reached within ${MAX_MONTHS} months, the most this counts.`;
    }
  }

  if (out.ltv !== null && out.cac !== null) {
    if (out.cac === 0) out.ratioReason = ZERO_CAC;
    else out.ratio = out.ltv / out.cac;
  }
  return out;
}

// Runs checked inputs. Every figure is at full precision.
function calculate(inputs) {
  let included = 0;
  let excluded = 0;
  let counted = 0;
  inputs.lines.forEach((line) => {
    if (line.included) {
      included += line.amount;
      counted++;
    } else excluded += line.amount;
  });
  const arpa = inputs.revenueUnit === "year" ? inputs.revenueTyped / 12 : inputs.revenueTyped;
  const churn = inputs.churnUnit === "year" ? monthlyChurn(inputs.churnTyped / 100) : inputs.churnTyped / 100;
  const growth = inputs.expansion === null ? null : monthlyGrowth(inputs.expansion / 100);
  const discount = inputs.discountTyped === null ? null : monthlyGrowth(inputs.discountTyped / 100);
  return {
    inputs,
    spend: { included, excluded, total: included + excluded, counted },
    arpa,
    churn,
    churnAnnual: annualChurn(churn),
    growth,
    discount,
    main: metrics({ spend: included, customers: inputs.customers, arpa, margin: inputs.margin, churn, growth, discount, cap: inputs.cap }),
  };
}

// ---- The report ----

// The one line that answers the question.
function answer(result, money) {
  const m = result.main;
  const parts = [];
  if (m.cac === null) parts.push(`No CAC. ${m.cacReason}`);
  else {
    parts.push(`CAC ${money(m.cac)}.`);
    if (m.paybackMargin !== null) {
      if (m.paybackMarginPastCap) {
        parts.push(`Not paid back on gross margin within the cap of ${monthsText(result.inputs.cap)}${m.breakEven !== null && m.breakEven > 0 ? `, but the curve, which counts churn and expansion, breaks even in month ${m.breakEven}.` : "."}`);
      } else parts.push(`Paid back in ${monthsText(m.paybackMargin)} on gross margin.`);
    } else parts.push(`Never paid back: ${m.paybackMarginReason.charAt(0).toLowerCase()}${m.paybackMarginReason.slice(1)}`);
  }
  if (m.ltv !== null) parts.push(`Lifetime value ${money(m.ltv)}${m.ratio !== null ? `, ${ratioText(m.ratio)} CAC.` : "."}`);
  else parts.push(`No finite lifetime value. ${m.ltvReason}`);
  return parts.join(" ");
}

// Turns a result into { lines, data }: the text and the same numbers as an
// object, rounded as in the text. limit: months of the curve to list.
function report(result, limit) {
  const inputs = result.inputs;
  const m = result.main;
  const sign = SIGNS[CURRENCIES.indexOf(inputs.currency)];
  const money = (value) => {
    if (Math.abs(value) >= LIMIT) return (value < 0 ? "less than -" : "more than ") + sign + LIMIT_TEXT;
    const text = fixed(value, showsCents(value) ? 2 : 0);
    return text.charAt(0) === "-" ? "-" + sign + text.slice(1) : sign + text;
  };
  const lines = [];
  const out = (line) => lines.push(line);
  const said = answer(result, money);
  const yearly = (unit) => (unit === "year" ? "a year" : "a month");
  const capText = inputs.cap === null ? null : monthsText(inputs.cap);
  const arithmetic = [];
  const step = (line) => arithmetic.push(line);

  // The arithmetic, line by line, with the numbers given.
  if (m.cac !== null) step(`CAC = ${money(result.spend.included)} / ${plural(inputs.customers, "customer", "customers")} = ${money(m.cac)}`);
  if (inputs.revenueUnit === "year") step(`Revenue from one account each month = ${money(inputs.revenueTyped)} / 12 = ${money(result.arpa)}`);
  step(`Margin from one account each month = ${money(result.arpa)} x ${percent(inputs.margin)} = ${money(m.marginMonthly)}`);
  if (m.paybackMargin !== null && m.cac > 0) step(`Gross margin payback = ${money(m.cac)} / ${money(m.marginMonthly)} = ${monthsText(m.paybackMargin)}`);
  if (m.paybackRevenue !== null && m.cac > 0) step(`Simple revenue payback = ${money(m.cac)} / ${money(result.arpa)} = ${monthsText(m.paybackRevenue)}`);
  if (inputs.churnUnit === "year") step(`Monthly churn = 1 - (1 - ${percent(inputs.churnTyped)})^(1/12) = ${percent(result.churn * 100)}. Dividing by 12 would give ${percent(inputs.churnTyped / 12)}, which is not the same thing.`);
  if (m.lifetimeUncapped !== null) step(`Expected lifetime with no cap = 1 / ${percent(result.churn * 100)} = ${monthsText(m.lifetimeUncapped)}`);
  if (m.lifetimeCapped !== null) step(`Expected lifetime inside the cap = the share of customers still there in each of the first ${capText}, added up = ${monthsText(m.lifetimeCapped)}`);
  if (result.growth !== null) step(`Monthly expansion = (1 + ${percent(inputs.expansion)})^(1/12) - 1 = ${percent(result.growth * 100)}`);
  if (result.discount !== null) step(`Monthly discount rate = (1 + ${percent(inputs.discountTyped)})^(1/12) - 1 = ${percent(result.discount * 100)}`);
  if (m.ltvUncapped !== null) step(`Lifetime value with no cap = ${money(m.marginMonthly)} / (1 - (1 - ${percent(result.churn * 100)})${result.growth !== null && result.growth > 0 ? ` x (1 + ${percent(result.growth * 100)})` : ""}) = ${money(m.ltvUncapped)}`);

  out(`Answer: ${said}`);
  if (inputs.name) out(`Name: ${inputs.name}`);
  out(m.cac === null ? `CAC: no figure. ${m.cacReason}` : `CAC: ${money(m.cac)} (${money(result.spend.included)} / ${plural(inputs.customers, "customer", "customers")})`);
  const left = inputs.lines.filter((line) => !line.included);
  let spendLine = `Spend counted in CAC: ${count(result.spend.counted)} of ${plural(inputs.lines.length, "line", "lines")}, ${money(result.spend.included)} of ${money(result.spend.total)}.`;
  if (left.length > 0) {
    spendLine += ` Left out: ${left.map((line) => `${line.name} (${money(line.amount)})`).join(", ")}.`;
    if (inputs.customers > 0) spendLine += ` With every line counted, CAC would be ${money(result.spend.total / inputs.customers)}.`;
  }
  out(spendLine);
  out(`Revenue from one account: ${money(inputs.revenueTyped)} ${yearly(inputs.revenueUnit)}. Gross margin: ${percent(inputs.margin)}. Margin from one account each month: ${money(m.marginMonthly)}.`);
  out(`Churn: ${percent(inputs.churnTyped)} ${yearly(inputs.churnUnit)}${inputs.churnUnit === "year" ? `, which is ${percent(result.churn * 100)} a month, converted by compounding` : `, which is ${percent(result.churnAnnual * 100)} a year, by compounding`}.`);
  if (inputs.expansion !== null) out(`Expansion: ${percent(inputs.expansion)} a year, which is ${percent(result.growth * 100)} a month.`);
  if (inputs.discountTyped !== null) out(`Discount rate: ${percent(inputs.discountTyped)} a year, which is ${percent(result.discount * 100)} a month.`);
  out(inputs.cap === null ? "Cap on lifetime: none." : `Cap on lifetime: ${capText}.`);
  out(m.lifetime === null ? `Expected lifetime: no end. ${m.lifetimeReason}` : `Expected lifetime: ${monthsText(m.lifetime)}${inputs.cap !== null ? ` inside the cap${m.lifetimeUncapped !== null ? ` (${monthsText(m.lifetimeUncapped)} with no cap)` : ""}` : ""}`);
  out(NOTE);

  out("");
  out("Spend lines");
  table([["Line", "Amount", "In CAC"]].concat(inputs.lines.map((line) => [line.name, money(line.amount), line.included ? "Counted" : "Left out"])), [1]).forEach(out);

  const paybackOf = (months, reason, pastCap) => (months === null ? (reason ? "Never" : "No figure") : pastCap ? `Not within ${capText}` : monthsText(months));
  const breakEvenText = m.breakEven === 0 ? "At once" : m.breakEven !== null ? `Month ${m.breakEven}` : m.cac === null ? "No figure" : m.marginMonthly <= 0 ? "Never" : "Not reached";
  out("");
  out("Payback, three ways");
  table(
    [
      ["Measure", "Value", "How it is counted"],
      ["Gross margin payback", paybackOf(m.paybackMargin, m.paybackMarginReason, m.paybackMarginPastCap), "CAC / (revenue from one account each month x gross margin). It ignores churn."],
      ["Simple revenue payback", paybackOf(m.paybackRevenue, m.paybackRevenueReason, m.paybackRevenuePastCap), "CAC / revenue from one account each month. It ignores margin, so it is never the longer one."],
      ["Break-even month on the curve", breakEvenText, "The first month where one customer's added up margin reaches CAC, with churn and expansion counted."],
    ],
    [],
  ).forEach(out);
  if (m.breakEvenReason && m.cac !== null && m.marginMonthly > 0) out(`Break-even: ${m.breakEvenReason}`);

  // Every way lifetime value is counted, and which one is the headline.
  const variants = [{ kind: "uncapped", label: "Not capped, not discounted", value: m.ltvUncapped, reason: m.ltvUncappedReason }];
  if (inputs.cap !== null) variants.push({ kind: "capped", label: `Capped at ${capText}`, value: m.ltvCapped, reason: "" });
  if (inputs.discountTyped !== null) variants.push({ kind: "discounted", label: `${inputs.cap !== null ? `Capped at ${capText} and discounted` : "Discounted"} at ${percent(inputs.discountTyped)} a year`, value: m.ltvDiscounted, reason: m.ltvDiscountedReason });
  const ratioOf = (value) => (value !== null && m.cac !== null && m.cac > 0 ? value / m.cac : null);
  out("");
  out("Lifetime value, each way");
  table([["Variant", "LTV", "LTV to CAC", "Headline"]].concat(variants.map((variant) => [variant.label, variant.value === null ? "No finite figure" : money(variant.value), ratioOf(variant.value) === null ? "" : ratioText(ratioOf(variant.value)), variant.kind === m.ltvKind ? "Yes" : ""])), [1, 2]).forEach(out);
  variants.filter((variant) => variant.value === null).forEach((variant) => out(`${variant.label}: ${variant.reason}`));
  if (m.ratio === null && m.ratioReason) out(m.ratioReason);

  const most = Math.min(limit === undefined || limit === null ? DEFAULT_CURVE_MONTHS : limit, m.horizon);
  const curve = [];
  let monthMargin = m.marginMonthly;
  for (let t = 1; t <= most; t++) {
    curve.push({ month: t, margin: monthMargin, total: m.curve[t], paidBack: m.cac !== null && m.breakEven !== null && t >= m.breakEven });
    monthMargin *= m.keep;
  }
  if (curve.length > 0) {
    out("");
    out("The curve: the margin one customer has brought in by the end of each month, with churn and expansion counted and no discount");
    table([["Month", "Margin in the month", "Added up", "CAC earned back"]].concat(curve.map((row) => [count(row.month), money(row.margin), money(row.total), m.cac === null ? "" : row.paidBack ? "Yes" : "No"])), [0, 1, 2]).forEach(out);
    if (m.horizon > curve.length) out(`Capped: ${plural(m.horizon - curve.length, "more month is", "more months are")} not shown.`);
  }

  out("");
  out("The arithmetic");
  arithmetic.forEach((line) => out(`  ${line}`));

  const data = {
    answer: said,
    name: inputs.name || null,
    currency: inputs.currency,
    cac: roundMoney(m.cac),
    cacReason: m.cacReason || null,
    spend: {
      lines: inputs.lines.map((line) => ({ name: line.name, amount: roundMoney(line.amount), countedInCac: line.included })),
      linesCounted: result.spend.counted,
      counted: roundMoney(result.spend.included),
      leftOut: roundMoney(result.spend.excluded),
      total: roundMoney(result.spend.total),
      cacWithEveryLine: inputs.customers > 0 ? roundMoney(result.spend.total / inputs.customers) : null,
    },
    customers: inputs.customers,
    revenue: { amount: roundMoney(inputs.revenueTyped), unit: inputs.revenueUnit, eachMonth: roundMoney(result.arpa) },
    grossMarginPercent: inputs.margin,
    marginEachMonth: roundMoney(m.marginMonthly),
    churn: { percent: inputs.churnTyped, unit: inputs.churnUnit, monthlyPercent: roundTo(result.churn * 100, 2), yearlyPercent: roundTo(result.churnAnnual * 100, 2), dividedByTwelvePercent: inputs.churnUnit === "year" ? roundTo(inputs.churnTyped / 12, 2) : null },
    expansion: inputs.expansion === null ? null : { percentAYear: inputs.expansion, monthlyPercent: roundTo(result.growth * 100, 2) },
    discount: inputs.discountTyped === null ? null : { percentAYear: inputs.discountTyped, monthlyPercent: roundTo(result.discount * 100, 2) },
    capMonths: inputs.cap,
    payback: {
      grossMarginMonths: roundTo(m.paybackMargin, 1),
      grossMarginPastCap: m.paybackMarginPastCap,
      grossMarginReason: m.paybackMarginReason || null,
      simpleRevenueMonths: roundTo(m.paybackRevenue, 1),
      simpleRevenuePastCap: m.paybackRevenuePastCap,
      simpleRevenueReason: m.paybackRevenueReason || null,
      breakEvenMonth: m.breakEven,
      breakEvenReason: m.breakEvenReason || null,
    },
    lifetimeMonths: { headline: roundTo(m.lifetime, 1), notCapped: roundTo(m.lifetimeUncapped, 1), capped: roundTo(m.lifetimeCapped, 1), reason: m.lifetimeReason || null },
    ltv: {
      headline: roundMoney(m.ltv),
      headlineKind: m.ltvKind,
      reason: m.ltvReason || null,
      variants: variants.map((variant) => ({ kind: variant.kind, label: variant.label, ltv: roundMoney(variant.value), ltvToCac: roundTo(ratioOf(variant.value), 1), headline: variant.kind === m.ltvKind, reason: variant.reason || null })),
    },
    ltvToCac: roundTo(m.ratio, 1),
    ltvToCacReason: m.ratio === null ? m.ratioReason || m.ltvReason || m.cacReason || null : null,
    curve: curve.map((row) => ({ month: row.month, marginInTheMonth: roundMoney(row.margin), addedUp: roundMoney(row.total), cacEarnedBack: m.cac === null ? null : row.paidBack })),
    curveMonthsNotShown: m.horizon - curve.length,
    arithmetic,
    note: NOTE,
  };
  return { lines, data };
}

module.exports = {
  ModelError,
  check,
  calculate,
  report,
  metrics,
  monthlyChurn,
  annualChurn,
  monthlyGrowth,
  geometric,
  cleanName,
  CURRENCIES,
  UNITS,
  NOTE,
  MAX_MONEY,
  MAX_CUSTOMERS,
  MAX_MONTHS,
  MAX_RATE,
  MIN_MARGIN,
  MAX_LINES,
  MAX_NAME,
  DEFAULT_CURVE_MONTHS,
  KEYS,
};
