// The math of the sales capacity plan: how much a team is expected to book
// in a period, the gap to a target, and how many more hires close it.
// The same math as the Sales Capacity Planner, by the same author.
// Numbers and lists of reps in, numbers and plain lines out. It reads no
// file, loads nothing and never reads the clock. It predicts nothing and
// holds no benchmarks: every rate is one the caller gave.
//
// This file is the same, byte for byte, in GTM Agent Skills and in the GTM
// MCP Server, and a test in each pins its hash, so both give the same answer.
//
// A month is a whole number: the year times 12, plus the month counted from 0.
// Inside the period, months are counted from 0 (the first month).
//
// The rules, in order:
//   ramp          a rep in the first month on the team works at the first
//                 percent in the ramp list, the next month at the second, and
//                 so on. After the list ends the rep is fully ramped (100%).
//   attrition     each month, annual attrition / 12 of a group of reps leaves,
//                 counted on the size the group had when it joined the plan.
//                 Leavers work through the month and are gone the next.
//   backfill      a leaver's seat stays empty for the months to backfill, then
//                 a new rep starts at the first ramp month. With no time to
//                 backfill given, leavers are not replaced.
//   ramped reps   the sum over every group of reps x ramp percent.
//   bookings      ramped-equivalent reps x quota / 12 x attainment
//                 x (1 - non-selling time) x the month's seasonality.
//   seasonality   a month's weight / the average of the twelve weights.
//   hires needed  gap / the bookings one new hire adds by the end of the
//                 period, rounded up.
//   on plan       a gap under half a currency unit is rounding, not a gap.
"use strict";

const MAX_MONEY = 1e12;
const MAX_REPS = 100000;
const MAX_MONTHS = 36;
const MAX_RAMP = 36;
const MAX_ROWS = 30;
const MAX_ATTAINMENT = 1000;
const MAX_BACKFILL = 36;
const MAX_WEIGHT = 1000000;
const MIN_MONTH = 1990 * 12;
const MAX_MONTH = 2100 * 12 + 11;
const DEFAULT_MONTHS = 12;
const MAX_NAME = 60;
const KEYS = ["name", "currency", "first_month", "months", "target", "quota", "attainment", "ramp", "non_selling", "seasonality", "ramped_reps", "ramping", "attrition", "backfill_months", "planned_hires", "earliest_hire"];
const ROW_KEYS = ["start", "reps"];
// Below this, an amount of money or a share of a rep counts as nothing.
const TINY = 1e-9;
// A gap smaller than half a currency unit is rounding, not a gap.
const HALF_UNIT = 0.5;
// The currencies. The code picks the sign and nothing else.
const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD"];
const SIGNS = ["$", "\u20ac", "\u00a3", "CA$", "A$"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const NOTE = "This is arithmetic on the numbers given. It is not a forecast, and it holds no benchmarks. Reps are counted in fractions, and only the hires needed are rounded up to whole people.";

// A mistake in the numbers given. The message is written for a person.
class PlanError extends Error {}

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

// ---- Months ----

// "2027-03" as a month number, or null for anything else.
function parseMonth(value) {
  const found = /^(\d{4})-(\d{2})$/.exec(String(value === null || value === undefined ? "" : value).trim());
  if (!found) return null;
  const month = Number(found[2]);
  const index = Number(found[1]) * 12 + month - 1;
  return month >= 1 && month <= 12 && index >= MIN_MONTH && index <= MAX_MONTH ? index : null;
}

// A month number as "2027-03".
function isoMonth(index) {
  const month = (((index % 12) + 12) % 12) + 1;
  return Math.floor(index / 12) + "-" + (month < 10 ? "0" + month : String(month));
}

// A month number as "Mar 2027".
function monthLabel(index) {
  return MONTH_NAMES[((index % 12) + 12) % 12] + " " + Math.floor(index / 12);
}

// ---- Words ----

function commas(digits) {
  return /^\d+$/.test(digits) ? digits.replace(/\B(?=(\d{3})+$)/g, ",") : digits;
}

// A whole number with commas between the thousands.
function count(value) {
  const whole = Math.round(Math.abs(value));
  return (value < 0 && whole > 0 ? "-" : "") + commas(String(whole));
}

// A number with at most two decimal places and no trailing zeros, such as
// "7.25", "8" or "0.5". Used for reps, which are often not whole.
function decimal(value) {
  const rounded = Math.round(Math.abs(value) * 100) / 100;
  const parts = rounded.toFixed(2).split(".");
  const tail = parts[1].replace(/0+$/, "");
  return (value < 0 && rounded > 0 ? "-" : "") + commas(parts[0]) + (tail === "" ? "" : "." + tail);
}

function plural(value, one, many) {
  return count(value) + " " + (value === 1 ? one : many);
}

// The same rounding as the words above, for the structured result.
function round2(value) {
  return value === null ? null : Math.round(value * 100) / 100;
}
function whole(value) {
  return value === null ? null : Math.round(value);
}

// Text that was given, made one line and cut to a fixed length. Control and
// text-direction characters become spaces, and characters that show nothing
// (zero width characters, the soft hyphen and the tag characters) are taken
// out, so a name cannot hide text.
function clean(value, max) {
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

// Refuses any key that is not on the list, so a plan has nowhere to put a
// file name or a key such as "__proto__".
function checkKeys(object, allowed, where) {
  Object.keys(object).forEach((key) => {
    if (!allowed.includes(key)) throw new PlanError(`${where} has a key that is not allowed: "${clean(key, 40)}". Allowed: ${allowed.join(", ")}.`);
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
  if (!isNumber(value) || value < min || value > max) throw new PlanError(`${what} must be ${range}.`);
  return value;
}

function wholeIn(value, min, max, what) {
  if (!isNumber(value) || Math.floor(value) !== value || value < min || value > max) throw new PlanError(`${what} must be a whole number from ${min} to ${max}.`);
  return value;
}

function monthIn(value, what) {
  const month = parseMonth(value);
  if (month === null) throw new PlanError(`${what} must be a month written as YYYY-MM, such as 2027-03, from 1990-01 to 2100-12.`);
  return month;
}

// Rows of { start: "YYYY-MM", reps: number }.
function rowsIn(rows, what) {
  if (rows === undefined || rows === null) return [];
  if (!Array.isArray(rows)) throw new PlanError(`${what} must be a list of rows, each with a start month and a number of reps.`);
  if (rows.length > MAX_ROWS) throw new PlanError(`${what} can hold at most ${MAX_ROWS} rows.`);
  return rows.map((row, index) => {
    const where = `${what} row ${index + 1}`;
    if (row === null || typeof row !== "object" || Array.isArray(row)) throw new PlanError(`${where} must have a start month and a number of reps.`);
    checkKeys(row, ROW_KEYS, where);
    const month = monthIn(row.start, `The start month of ${where.charAt(0).toLowerCase() + where.slice(1)}`);
    if (!isNumber(row.reps) || row.reps <= 0 || row.reps > MAX_REPS) throw new PlanError(`The reps of ${where.charAt(0).toLowerCase() + where.slice(1)} must be a number above 0, up to ${count(MAX_REPS)}.`);
    return { month, count: row.reps };
  });
}

const given = (value) => value !== undefined && value !== null;

// Checks what was given and returns the plan the math runs on.
// input: { name, currency, first_month, months, target, quota, attainment, ramp,
//          non_selling, seasonality, ramped_reps, ramping, attrition,
//          backfill_months, planned_hires, earliest_hire }
// first_month, quota and attainment are needed. Everything else may be left out.
function check(input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new PlanError("The plan must be an object with first_month, quota and attainment.");
  const source = input;
  checkKeys(source, KEYS, "The plan");
  if (given(source.name) && typeof source.name !== "string") throw new PlanError("The name must be text.");
  let currency = "USD";
  if (given(source.currency)) {
    if (!CURRENCIES.includes(source.currency)) throw new PlanError(`The currency must be one of ${CURRENCIES.join(", ")}.`);
    currency = source.currency;
  }
  if (!given(source.first_month)) throw new PlanError("The first month of the period is needed, written as YYYY-MM, such as 2027-01.");
  const startMonth = monthIn(source.first_month, "The first month of the period");
  const months = given(source.months) ? wholeIn(source.months, 1, MAX_MONTHS, "The number of months") : DEFAULT_MONTHS;
  if (startMonth + months - 1 > MAX_MONTH) throw new PlanError("The period must end by 2100-12.");
  if (!given(source.quota)) throw new PlanError("The quota is needed: what one fully ramped rep is asked to book in a year.");
  const quota = numberIn(source.quota, 0, MAX_MONEY, "The quota", "a number from 0 to 1,000,000,000,000");
  if (!given(source.attainment)) throw new PlanError("The attainment is needed: the percent of quota you expect a ramped rep to book, such as 80.");
  const attainment = numberIn(source.attainment, 0, MAX_ATTAINMENT, "The attainment", "a percent from 0 to 1,000");
  const target = given(source.target) ? numberIn(source.target, 0, MAX_MONEY, "The target", "a number from 0 to 1,000,000,000,000") : null;

  let ramp = [];
  if (given(source.ramp)) {
    if (!Array.isArray(source.ramp)) throw new PlanError("The ramp must be a list of percents, one for each month on the team, such as 0, 25, 50, 75, 100.");
    if (source.ramp.length > MAX_RAMP) throw new PlanError(`The ramp can hold at most ${MAX_RAMP} months.`);
    ramp = source.ramp.map((value, index) => numberIn(value, 0, 100, `Ramp month ${index + 1}`, "a percent from 0 to 100"));
  }
  let season = null;
  if (given(source.seasonality)) {
    if (!Array.isArray(source.seasonality) || source.seasonality.length !== 12) throw new PlanError("The seasonality must be twelve weights, January to December.");
    season = source.seasonality.map((value, index) => numberIn(value, 0, MAX_WEIGHT, `Seasonality weight ${index + 1}`, "a number from 0 to 1,000,000"));
    if (season.every((weight) => weight === 0)) throw new PlanError("The seasonality weights cannot all be 0.");
  }
  const ramping = rowsIn(source.ramping, "Ramping");
  const hires = rowsIn(source.planned_hires, "Planned hires");
  return {
    name: clean(source.name, MAX_NAME),
    currency,
    startMonth,
    months,
    target,
    quota,
    attainment,
    ramp,
    nonSelling: given(source.non_selling) ? numberIn(source.non_selling, 0, 100, "The non-selling time", "a percent from 0 to 100") : null,
    season,
    rampedReps: given(source.ramped_reps) ? numberIn(source.ramped_reps, 0, MAX_REPS, "The ramped reps", "a number from 0 to 100,000") : null,
    team: ramping,
    hires,
    attrition: given(source.attrition) ? numberIn(source.attrition, 0, 100, "The attrition", "a percent from 0 to 100 a year") : null,
    backfill: given(source.backfill_months) ? wholeIn(source.backfill_months, 0, MAX_BACKFILL, "The months to backfill") : null,
    earliestHire: given(source.earliest_hire) ? monthIn(source.earliest_hire, "The earliest hire month") : null,
  };
}

// ---- The math ----

function zeros(length) {
  const list = [];
  for (let i = 0; i < length; i++) list.push(0);
  return list;
}

// The share of full productivity at an age in months, counted from 0.
function rampAt(ramp, age) {
  if (age < 0) return 0;
  return age < ramp.length ? ramp[age] / 100 : 1;
}

// The share of a group still on the team after `months` of attrition.
function surviving(rate, months) {
  const share = 1 - rate * months;
  return share < 1e-12 ? 0 : share;
}

// Walks the groups of reps through the period, month by month.
//   length    months in the period
//   ramp      percents by month on the team
//   rate      the share of a group that leaves each month
//   backfill  months a seat stays empty, or null when leavers are not replaced
//   groups    [{ start, size, ramped }], start counted from the first month
//             of the period and below zero for a rep already on the team
// Returns the reps on the team, the ramped-equivalent reps, the leavers and
// the backfill starts for each month.
function walk(length, ramp, rate, backfill, groups) {
  const reps = zeros(length);
  const ramped = zeros(length);
  const leavers = zeros(length);
  const refills = zeros(length);

  function add(start, size, alwaysRamped) {
    const from = Math.max(start, 0);
    for (let i = from; i < length; i++) {
      const share = surviving(rate, i - from);
      if (share <= 0) break;
      const heads = size * share;
      reps[i] += heads;
      ramped[i] += heads * (alwaysRamped ? 1 : rampAt(ramp, i - start));
      const gone = size * (share - surviving(rate, i - from + 1));
      if (gone > 0) {
        leavers[i] += gone;
        const seat = i + 1 + (backfill === null ? length : backfill);
        if (seat < length) refills[seat] += gone;
      }
    }
  }

  groups.forEach((group) => {
    if (group.start < length && group.size > 0) add(group.start, group.size, group.ramped === true);
  });
  // A backfill is a new group that starts later than the leaver it
  // replaces, so one pass from the first month to the last covers them all.
  for (let m = 0; m < length; m++) if (refills[m] > 0) add(m, refills[m], false);
  return { reps, ramped, leavers, refills };
}

// What one fully ramped rep is expected to book in each month of the period.
function unitBookings(plan) {
  const base = (plan.quota / 12) * (plan.attainment / 100) * (1 - (plan.nonSelling === null ? 0 : plan.nonSelling) / 100);
  let mean = 1;
  if (plan.season) {
    mean = 0;
    plan.season.forEach((weight) => {
      mean += weight / 12;
    });
  }
  const factors = [];
  const units = [];
  for (let i = 0; i < plan.months; i++) {
    const calendar = (((plan.startMonth + i) % 12) + 12) % 12;
    const factor = plan.season ? plan.season[calendar] / mean : 1;
    factors.push(factor);
    units.push(base * factor);
  }
  return { base, factors, units };
}

// The groups of reps in the order they are reported: the ramped reps, the
// reps still ramping and the planned hires. A group that starts before the
// period is still ramping. One that starts in it or after it is a planned hire.
function groupsOf(plan) {
  const groups = [];
  if (plan.rampedReps !== null && plan.rampedReps > 0) groups.push({ kind: "ramped", month: null, start: 0, size: plan.rampedReps, ramped: true });
  plan.team.concat(plan.hires).forEach((row) => {
    const start = row.month - plan.startMonth;
    groups.push({ kind: start < 0 ? "ramping" : "planned hire", month: row.month, start, size: row.count, ramped: false });
  });
  return groups;
}

// How many more hires close a gap, and the latest month each can start.
//   gap       the bookings still missing
//   values    what one new hire adds by the end of the period, by start month
//   earliest  the first month a new hire can start, counted from 0
function hirePlan(gap, values, earliest) {
  const length = values.length;
  let best = -1;
  let bestValue = 0;
  let lastUseful = -1;
  for (let s = 0; s < length; s++) {
    if (values[s] > TINY) lastUseful = s;
    if (s >= earliest && values[s] > TINY && values[s] > bestValue * (1 + 1e-12)) {
      best = s;
      bestValue = values[s];
    }
  }
  const plan = {
    earliest,
    best: best === -1 ? null : best,
    value: best === -1 ? 0 : bestValue,
    lastUseful: lastUseful === -1 ? null : lastUseful,
    // No rep books anything in any month, so no hire can help.
    noBookings: lastUseful === -1,
    tooLate: best === -1,
    exact: null,
    needed: null,
    schedule: [],
    byStart: [],
  };
  for (let m = Math.max(0, earliest); m < length; m++) {
    const value = values[m] > TINY ? values[m] : 0;
    const exact = value > 0 ? gap / value : null;
    plan.byStart.push({ offset: m, value, exact, hires: exact === null ? null : Math.max(1, Math.ceil(exact - 1e-9)) });
  }
  if (best === -1) return plan;

  plan.exact = gap / bestValue;
  plan.needed = Math.max(1, Math.ceil(plan.exact - 1e-9));

  // Work backwards. Rounding up leaves some room to spare. The last hire
  // takes the latest month that room allows, then the one before it, and
  // so on. Whoever is left starts in the best month.
  const counts = zeros(length);
  let room = plan.needed * bestValue - gap;
  const tolerance = 1e-9 * Math.max(1, gap);
  let left = plan.needed;
  for (let step = 0; step < 500 && left > 0; step++) {
    let pick = best;
    for (let late = length - 1; late > best; late--) {
      if (bestValue - values[late] <= room + tolerance) {
        pick = late;
        break;
      }
    }
    const cost = bestValue - values[pick];
    if (pick === best || cost <= tolerance) {
      counts[pick] += left;
      left = 0;
    } else {
      counts[pick] += 1;
      left -= 1;
      room -= cost;
    }
  }
  counts[best] += left;
  let first = 1;
  for (let at = 0; at < length; at++) {
    if (counts[at] === 0) continue;
    plan.schedule.push({ offset: at, count: counts[at], first, last: first + counts[at] - 1, value: values[at] });
    first += counts[at];
  }
  return plan;
}

// Runs a checked plan. Every figure is at full precision.
function calculate(plan) {
  const length = plan.months;
  const unit = unitBookings(plan);
  const rate = (plan.attrition === null ? 0 : plan.attrition) / 1200;
  const groups = groupsOf(plan);
  const path = walk(length, plan.ramp, rate, plan.backfill, groups);
  const bookingsOf = (walked) => {
    let sum = 0;
    for (let j = 0; j < length; j++) sum += walked.ramped[j] * unit.units[j];
    return sum;
  };
  const months = [];
  let total = 0;
  let leavers = 0;
  let refills = 0;
  let ramped = 0;
  for (let i = 0; i < length; i++) {
    const bookings = path.ramped[i] * unit.units[i];
    total += bookings;
    leavers += path.leavers[i];
    refills += path.refills[i];
    ramped += path.ramped[i];
    months.push({
      offset: i,
      month: plan.startMonth + i,
      reps: path.reps[i],
      ramped: path.ramped[i],
      factor: unit.factors[i],
      bookings,
      cumulative: total,
      left: plan.target === null ? null : Math.max(0, plan.target - total),
    });
  }
  const hasTarget = plan.target !== null && plan.target > 0;
  const difference = hasTarget ? plan.target - total : null;
  const short = hasTarget && difference >= HALF_UNIT;
  const endMonth = plan.startMonth + length - 1;
  const result = {
    plan,
    months,
    total,
    unit,
    hasTarget,
    short,
    gap: hasTarget ? (short ? difference : 0) : null,
    surplus: hasTarget ? (short ? 0 : Math.max(0, -difference)) : null,
    hire: null,
    endMonth,
    repMonth: unit.base,
    startReps: months[0].reps,
    endReps: months[length - 1].reps,
    leavers,
    refills,
    averageRamped: ramped / length,
    // What each group, with the backfills of its own leavers, books in the period.
    groups: groups.map((group) => ({ kind: group.kind, month: group.month, reps: group.size, outside: group.start >= length, bookings: bookingsOf(walk(length, plan.ramp, rate, plan.backfill, [group])) })),
    earliestOutside: plan.earliestHire !== null && plan.earliestHire > endMonth,
  };
  if (short) {
    const values = [];
    for (let s = 0; s < length; s++) values.push(bookingsOf(walk(length, plan.ramp, rate, plan.backfill, [{ start: s, size: 1, ramped: false }])));
    result.hire = hirePlan(difference, values, plan.earliestHire === null ? 0 : Math.max(0, plan.earliestHire - plan.startMonth));
  }
  return result;
}

// ---- The report ----

// "3 (2.64 before rounding up)", or just "3" when nothing was rounded.
function hiresText(needed, exact) {
  if (Math.abs(needed - exact) < 0.005) return count(needed);
  return `${count(needed)} (${decimal(exact)} before rounding up)`;
}

// The one line that answers the question.
function answer(result, money) {
  const span = `${monthLabel(result.plan.startMonth)} to ${monthLabel(result.endMonth)}`;
  if (!result.hasTarget) return `Expected bookings for ${span} are ${money(result.total)}. Give a target to see the gap.`;
  if (!result.short) {
    return result.surplus >= HALF_UNIT
      ? `On plan. Expected bookings of ${money(result.total)} are ${money(result.surplus)} over the target. No more hires are needed.`
      : `On plan. Expected bookings of ${money(result.total)} meet the target. No more hires are needed.`;
  }
  const start = `Short by ${money(result.gap)}.`;
  const hire = result.hire;
  if (hire.noBookings) return `${start} With these inputs a new hire books nothing in this period, so no number of hires closes the gap. Check the quota, the attainment, the ramp and the non-selling time.`;
  if (hire.tooLate) {
    return result.earliestOutside
      ? `${start} It is too late in this period for a new hire to help: the earliest a new hire can start is after ${monthLabel(result.endMonth)}.`
      : `${start} It is too late in this period for a new hire to help: one who starts in ${monthLabel(result.plan.startMonth + hire.earliest)} or later books nothing before the end of ${monthLabel(result.endMonth)}.`;
  }
  const rounded = Math.abs(hire.needed - hire.exact) < 0.005 ? "" : ` (${decimal(hire.exact)} before rounding up)`;
  return `${start} You need ${plural(hire.needed, "more hire", "more hires")} starting in ${monthLabel(result.plan.startMonth + hire.best)}${rounded}.`;
}

// Turns a result into { lines, data }: the text and the same numbers as an
// object. In the object, money is rounded to the whole unit and reps to two
// decimal places, as in the text. limit: start months to list for a new hire.
function report(result, limit) {
  const plan = result.plan;
  const sign = SIGNS[CURRENCIES.indexOf(plan.currency)];
  const money = (value) => (value < 0 && Math.round(Math.abs(value)) > 0 ? "-" : "") + sign + count(Math.abs(value));
  const at = (offset) => plan.startMonth + offset;
  const lines = [];
  const out = (line) => lines.push(line);
  const said = answer(result, money);
  const hire = result.hire;
  const most = limit === undefined || limit === null ? MAX_MONTHS : limit;

  out(`Answer: ${said}`);
  if (plan.name) out(`Plan: ${plan.name}`);
  out(`Period: ${monthLabel(plan.startMonth)} to ${monthLabel(result.endMonth)} (${plural(plan.months, "month", "months")})`);
  if (result.hasTarget) out(`Bookings target: ${money(plan.target)}`);
  out(`Expected bookings: ${money(result.total)}`);
  if (result.hasTarget) out(result.short ? `Gap to target: ${money(result.gap)}` : `Over the target by: ${money(result.surplus)}`);
  out(`One fully ramped rep, in an average month: ${money(result.repMonth)} (${money(plan.quota)} / 12 x ${decimal(plan.attainment)}%${plan.nonSelling === null ? "" : ` x (1 - ${decimal(plan.nonSelling)}%)`})`);
  out(plan.ramp.length === 0 ? "Ramp: none given, so a rep counts as fully ramped from the first month." : `Ramp: ${plan.ramp.map((value) => decimal(value) + "%").join(", ")} by month on the team, then 100%`);
  if (plan.season) out(`Seasonality weights, January to December: ${plan.season.map(decimal).join(", ")}`);
  if (plan.attrition !== null && plan.attrition > 0) {
    const refill = plan.backfill === null ? "Leavers are not replaced, because no months to backfill were given." : `A seat is empty for ${plural(plan.backfill, "month", "months")}, then filled by a rep at the first ramp month.`;
    out(`Attrition: ${decimal(plan.attrition)}% a year, so ${decimal(plan.attrition / 12)}% of each group of reps leaves each month. ${refill}`);
  }
  out(`Reps on the team: ${decimal(result.startReps)} in the first month, ${decimal(result.endReps)} in the last`);
  out(`Ramped-equivalent reps, average over the period: ${decimal(result.averageRamped)}`);
  out(`Reps expected to leave in the period: ${decimal(result.leavers)}`);
  out(`Backfills that start in the period: ${decimal(result.refills)}`);
  out(NOTE);

  out("");
  out("Capacity by month");
  const monthRows = [["Month", "Reps on the team", "Ramped-equivalent reps", "Expected bookings", "Cumulative bookings"].concat(result.hasTarget ? ["Target left"] : [])];
  result.months.forEach((month) => monthRows.push([monthLabel(month.month), decimal(month.reps), decimal(month.ramped), money(month.bookings), money(month.cumulative)].concat(result.hasTarget ? [money(month.left)] : [])));
  table(monthRows, [1, 2, 3, 4, 5]).forEach(out);

  if (result.groups.length > 0) {
    out("");
    out("What each group of reps books in the period, with the backfills of its own leavers");
    const groupRows = [["Group", "Reps", "Bookings"]];
    result.groups.forEach((group) => groupRows.push([groupLabel(group), decimal(group.reps), group.outside ? "Starts after the period ends" : money(group.bookings)]));
    table(groupRows, [1, 2]).forEach(out);
  }
  const outside = result.groups.filter((group) => group.outside).length;
  if (outside > 0) out(`${plural(outside, "group starts", "groups start")} after ${monthLabel(result.endMonth)}, so ${outside === 1 ? "it adds" : "they add"} nothing in this period.`);

  const byStart = hire ? hire.byStart.slice(0, most) : [];
  if (hire && !hire.tooLate) {
    out("");
    out(`More hires needed: ${hiresText(hire.needed, hire.exact)}`);
    out(
      `One new hire who starts in ${monthLabel(at(hire.best))} adds ${money(hire.value)} by the end of ${monthLabel(result.endMonth)}, after ramp, attrition and backfill. ${money(result.gap)} / ${money(hire.value)} = ${decimal(hire.exact)}${
        Math.abs(hire.needed - hire.exact) < 0.005 ? "." : `, rounded up to ${count(hire.needed)}.`
      } A hire who starts after ${monthLabel(at(hire.lastUseful))} adds nothing in this period.`,
    );
    const startRows = [["If every new hire starts in", "One hire adds", "Hires needed"]];
    byStart.forEach((entry) => startRows.push([monthLabel(at(entry.offset)), money(entry.value), entry.hires === null ? "Too late, adds nothing" : hiresText(entry.hires, entry.exact)]));
    table(startRows, [1]).forEach(out);
    if (hire.byStart.length > byStart.length) out(`Capped: ${plural(hire.byStart.length - byStart.length, "more start month is", "more start months are")} not shown.`);
    out(`Rounding up leaves some room, so not every hire has to start in ${monthLabel(at(hire.best))}. Working backwards from the end of the period, these are the latest start months that still close the gap with ${plural(hire.needed, "hire", "hires")}:`);
    hire.schedule.forEach((entry) => out(`  ${entry.first === entry.last ? `Hire ${count(entry.first)}` : `Hires ${count(entry.first)} to ${count(entry.last)}`}: ${monthLabel(at(entry.offset))}`));
  }
  if (result.earliestOutside && !(hire && hire.tooLate)) out(`The earliest hire month is after ${monthLabel(result.endMonth)}, so it changes nothing in this period.`);

  const label = (index) => ({ month: isoMonth(index), label: monthLabel(index) });
  const data = {
    answer: said,
    name: plan.name || null,
    currency: plan.currency,
    period: { firstMonth: isoMonth(plan.startMonth), lastMonth: isoMonth(result.endMonth), months: plan.months, label: `${monthLabel(plan.startMonth)} to ${monthLabel(result.endMonth)}` },
    inputs: {
      target: plan.target,
      quota: plan.quota,
      attainmentPercent: plan.attainment,
      rampPercents: plan.ramp,
      nonSellingPercent: plan.nonSelling,
      seasonalityWeights: plan.season,
      rampedReps: plan.rampedReps,
      attritionPercentAYear: plan.attrition,
      attritionPercentAMonth: plan.attrition === null ? null : round2(plan.attrition / 12),
      backfillMonths: plan.backfill,
      earliestHireMonth: plan.earliestHire === null ? null : isoMonth(plan.earliestHire),
    },
    expectedBookings: whole(result.total),
    onPlan: result.hasTarget ? !result.short : null,
    gapToTarget: whole(result.gap),
    overTarget: whole(result.surplus),
    oneRampedRepAverageMonth: whole(result.repMonth),
    repsFirstMonth: round2(result.startReps),
    repsLastMonth: round2(result.endReps),
    averageRampedReps: round2(result.averageRamped),
    repsExpectedToLeave: round2(result.leavers),
    backfillsThatStart: round2(result.refills),
    byMonth: result.months.map((month) => Object.assign(label(month.month), { reps: round2(month.reps), rampedReps: round2(month.ramped), expectedBookings: whole(month.bookings), cumulativeBookings: whole(month.cumulative), targetLeft: whole(month.left) })),
    groups: result.groups.map((group) => ({ group: groupLabel(group), kind: group.kind, startMonth: group.month === null ? null : isoMonth(group.month), reps: round2(group.reps), startsAfterThePeriod: group.outside, bookings: whole(group.bookings) })),
    moreHiresNeeded: hire ? hire.needed : result.hasTarget ? 0 : null,
    moreHiresExact: hire ? round2(hire.exact) : result.hasTarget ? 0 : null,
    newHires:
      hire === null
        ? null
        : {
            tooLateToHelp: hire.tooLate,
            noHireBooksAnything: hire.noBookings,
            startIn: hire.best === null ? null : label(at(hire.best)),
            oneHireAdds: hire.best === null ? null : whole(hire.value),
            lastStartThatStillAdds: hire.lastUseful === null ? null : label(at(hire.lastUseful)),
            byStartMonth: byStart.map((entry) => Object.assign(label(at(entry.offset)), { oneHireAdds: whole(entry.value), hiresNeeded: entry.hires, hiresExact: round2(entry.exact) })),
            startMonthsNotShown: hire.byStart.length - byStart.length,
            latestStarts: hire.schedule.map((entry) => Object.assign({ firstHire: entry.first, lastHire: entry.last }, label(at(entry.offset)))),
          },
    note: NOTE,
  };
  return { lines, data };
}

function groupLabel(group) {
  if (group.kind === "ramped") return "Fully ramped today";
  return group.kind === "ramping" ? `Still ramping, started ${monthLabel(group.month)}` : `Planned hire, ${monthLabel(group.month)}`;
}

module.exports = {
  PlanError,
  check,
  calculate,
  report,
  parseMonth,
  isoMonth,
  monthLabel,
  rampAt,
  walk,
  hirePlan,
  CURRENCIES,
  NOTE,
  MAX_MONEY,
  MAX_REPS,
  MAX_MONTHS,
  MAX_RAMP,
  MAX_ROWS,
  MAX_ATTAINMENT,
  MAX_BACKFILL,
  MAX_WEIGHT,
  DEFAULT_MONTHS,
  MAX_NAME,
  KEYS,
};
