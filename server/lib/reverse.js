// Works backwards from a revenue target: the deals it takes, then the count
// each earlier stage needs at the conversion rates given, and the last day
// each stage can be created and still close inside the period.
// The same math as the Reverse Funnel Calculator, by the same author.
// Pure logic: it takes numbers, names and dates and returns a result.
// It reads no file.
"use strict";

const c = require("./common.js");

const MIN_STAGES = 2;
const MAX_STAGES = 20;
// The largest amount, and the most days between two stages, that are accepted.
const MAX_VALUE = 1e15;
const MAX_DAYS = 3650;

const NOTE = "Every figure is worked out at full precision. Each count is rounded up on its own from its exact figure, because part of a record cannot be created.";

// Rounds a count up to a whole number. Division leaves tiny errors behind,
// such as 21 / 0.35 giving 60.00000000000001. A figure that close to a whole
// number is that whole number, so it is not pushed up to the next one.
function roundUp(value) {
  const nearest = Math.round(value);
  if (Math.abs(value - nearest) <= 1e-9 * Math.max(1, Math.abs(value))) return nearest;
  return Math.ceil(value);
}

function amount(value, argument) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new c.UsageError(`${argument} must be a number above 0.`);
  if (value > MAX_VALUE) throw new c.UsageError(`${argument} is too large to work with.`);
  return value;
}

// A date argument as a count of whole days, or null when it was not given.
function dayOf(value, argument) {
  if (value === undefined) return null;
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${argument} must be a real date written as YYYY-MM-DD, such as 2026-03-09.`);
  return c.dayNumber(date);
}

// What the caller typed (the target, the deal size and each rate) is shown
// with up to four decimal places, and a figure worked out from them with up
// to two. Either kind under 0.01 is shown with two significant digits, so a
// small deal size or rate never prints as 0.
const TYPED_FORMAT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const SMALL_FORMAT = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 2, maximumFractionDigits: 20 });
const isSmall = (number) => number !== 0 && Math.abs(number) < 0.01;
const typed = (number) => (isSmall(number) ? SMALL_FORMAT : TYPED_FORMAT).format(number);
const figure = (number) => (isSmall(number) ? SMALL_FORMAT.format(number) : c.count(number));
// The same rounding for a worked out figure in the structured result.
const rounded = (number) => (isSmall(number) ? Number(number.toPrecision(2)) : c.round2(number));

// Characters that take no room on a line. A stage name made only of these
// would print as nothing, so they are dropped before a name is checked.
const INVISIBLE = /[\u00ad\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200d\u2060-\u2064\u206a-\u206f\u3164\ufe00-\ufe0f\uffa0]/g;
// A stage name as it is shown: no invisible, control or text-direction
// characters, and one space between words.
function cleanName(value) {
  return c.show(String(value).replace(INVISIBLE, "")).replace(/\s+/g, " ");
}

const iso = (day) => (day === null ? null : c.isoDay(day * c.DAY));

// options: { target, dealSize, stages: [text], rates: [number],
//            stageDays: [number], periodStart, periodEnd, today }
// stages is the funnel in order, earliest first, ending with the stage that
// means won. rates holds one percent for each step between two stages, and
// stageDays one count of days for each step. The dates are YYYY-MM-DD text.
function plan(options) {
  const target = amount(options.target, "target");
  const dealSize = amount(options.dealSize, "deal_size");

  if (!Array.isArray(options.stages)) throw new c.UsageError("The stages argument is required. Give your stages in order, earliest first.");
  // A name is checked as it will be shown, so one that would print blank is refused
  // and two that would print the same count as one stage named twice.
  const names = options.stages.map(cleanName);
  const blank = names.indexOf("");
  if (blank !== -1) throw new c.UsageError(`stages item ${blank + 1} has no visible characters. Give every stage a name.`);
  if (names.length < MIN_STAGES) throw new c.UsageError("stages needs at least two stages, earliest first.");
  if (names.length > MAX_STAGES) throw new c.UsageError(`stages can hold at most ${MAX_STAGES} stages.`);
  if (new Set(names.map((name) => name.toLowerCase())).size !== names.length) throw new c.UsageError("stages names a stage twice.");
  const steps = names.length - 1;
  const stepCount = `${c.plural(steps, "number", "numbers")} for ${c.count(names.length)} stages`;

  if (!Array.isArray(options.rates)) throw new c.UsageError("The rates argument is required. Give one conversion rate in percent for each step between two stages.");
  if (options.rates.length !== steps) throw new c.UsageError(`rates needs one rate for each step between two stages: ${stepCount}. It has ${c.count(options.rates.length)}.`);
  const rates = options.rates.map((rate, index) => {
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0 || rate > 100) {
      throw new c.UsageError(`rates item ${index + 1} must be a percent above 0 and at most 100. At 0% no volume is ever enough.`);
    }
    return rate;
  });

  let days = null;
  if (options.stageDays !== undefined) {
    if (!Array.isArray(options.stageDays) || options.stageDays.length !== steps) {
      throw new c.UsageError(`stage_days needs the days for each step between two stages: ${stepCount}. It has ${Array.isArray(options.stageDays) ? c.count(options.stageDays.length) : "none"}.`);
    }
    days = options.stageDays.map((value, index) => {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_DAYS) throw new c.UsageError(`stage_days item ${index + 1} must be a number from 0 to ${MAX_DAYS}.`);
      return value;
    });
  }

  const startDay = dayOf(options.periodStart, "period_start");
  const endDay = dayOf(options.periodEnd, "period_end");
  const today = dayOf(options.today, "today");
  if (endDay === null && startDay !== null) throw new c.UsageError("period_start needs period_end. The create by dates count back from the last day of the period.");
  if (endDay === null && today !== null) throw new c.UsageError("today needs period_end. It is only used to say when a create by date has passed.");
  if (startDay !== null && endDay < startDay) throw new c.UsageError("period_end is before period_start.");

  // Works back from the deals needed: each stage is the next stage divided
  // by the rate between them. Nothing is rounded on the way.
  const dealsExact = target / dealSize;
  const exact = new Array(names.length);
  exact[steps] = dealsExact;
  for (let index = steps - 1; index >= 0; index--) exact[index] = exact[index + 1] / (rates[index] / 100);
  if (!Number.isFinite(exact[0]) || exact[0] > MAX_VALUE) throw new c.UsageError("The counts are too large to work with. Check the rates: each is a percent, so 25 means 25%.");

  // Days from each stage to the close, adding up the steps after it.
  const toClose = new Array(names.length);
  toClose[steps] = 0;
  for (let index = steps - 1; index >= 0; index--) toClose[index] = toClose[index + 1] + (days === null ? 0 : days[index]);
  const cycleDays = toClose[0];
  const periodDays = startDay === null ? null : endDay - startDay + 1;

  const stages = names.map((name, index) => {
    const createDay = endDay === null ? null : endDay - roundUp(toClose[index]);
    return {
      name,
      rate: index < steps ? rates[index] : null,
      days: index < steps && days !== null ? days[index] : null,
      exact: exact[index],
      count: roundUp(exact[index]),
      daysToClose: toClose[index],
      createBy: iso(createDay),
      past: createDay !== null && today !== null && createDay < today,
      early: createDay !== null && startDay !== null && createDay < startDay,
    };
  });

  const warnings = [];
  const first = c.show(names[0], 40);
  const listed = (list) => list.map((stage) => `${c.show(stage.name, 40)} (${stage.createBy})`).join(", ");
  if (endDay !== null) {
    if (days === null) warnings.push("No stage_days were given, so every step counts as 0 days and every create by date is the last day of the period.");
    if (today !== null && endDay < today) warnings.push(`The period ended on ${iso(endDay)}, which is before today.`);
    if (periodDays !== null && cycleDays > periodDays) {
      warnings.push(`The full cycle is ${c.plural(cycleDays, "day", "days")} and the period is ${c.plural(periodDays, "day", "days")} long. ${first} volume created on the first day of the period cannot close inside it.`);
    }
    const early = stages.filter((stage) => stage.early);
    if (early.length > 0) warnings.push(`Must exist before the period starts on ${iso(startDay)}: ${listed(early)}. Volume created inside the period is too late for these at the stage lengths given.`);
    const past = stages.filter((stage) => stage.past);
    if (past.length > 0) warnings.push(`Create by date already in the past: ${listed(past)}. Whatever did not exist by then cannot close inside the period at the stage lengths given.`);
  }

  return {
    target,
    dealSize,
    dealsExact,
    deals: roundUp(dealsExact),
    stages,
    hasDays: days !== null,
    cycleDays,
    period: endDay === null ? null : { start: iso(startDay), end: iso(endDay), days: periodDays },
    today: iso(today),
    warnings,
  };
}

function noteFor(stage) {
  if (stage.past && stage.early) return "in the past, and before the period starts";
  if (stage.past) return "in the past";
  return stage.early ? "before the period starts" : "";
}

// Turns a result into { lines, data }.
function report(result) {
  const lines = [];
  const out = (line) => lines.push(line);
  const stages = result.stages;
  const first = stages[0];
  const last = stages[stages.length - 1];
  const whole = Math.abs(result.deals - result.dealsExact) < 1e-9;
  const sum = `${typed(result.target)} / ${typed(result.dealSize)} = ${figure(result.dealsExact)}`;

  out(`Target: ${typed(result.target)} at an average deal size of ${typed(result.dealSize)}`);
  out(`Deals needed: ${c.count(result.deals)} (${sum}${whole ? " exactly" : ", rounded up because part of a deal cannot be closed"})`);
  out(`${c.show(first.name, 40)} needed: ${c.count(first.count)}, to end with ${c.plural(result.deals, "deal", "deals")} at ${c.show(last.name, 40)}`);
  if (result.period) {
    const span = result.period.start === null ? `ends ${result.period.end}` : `${result.period.start} to ${result.period.end} (${c.plural(result.period.days, "day", "days")})`;
    out(`Period: ${span}${result.today === null ? "" : `. Today: ${result.today}`}`);
  }
  if (result.hasDays) out(`Full cycle: ${c.plural(result.cycleDays, "day", "days")} from ${c.show(first.name, 40)} to ${c.show(last.name, 40)}`);
  out(NOTE);
  out("");

  const header = ["Stage", "Rate to next", "Needed", "Exact"];
  if (result.hasDays) header.push("Days to close");
  if (result.period) header.push("Create by", "Note");
  const rows = [header];
  stages.forEach((stage) => {
    const row = [c.show(stage.name, 40), stage.rate === null ? "" : typed(stage.rate) + "%", c.count(stage.count), figure(stage.exact)];
    if (result.hasDays) row.push(c.count(stage.daysToClose));
    if (result.period) row.push(stage.createBy, noteFor(stage));
    rows.push(row);
  });
  c.table(rows, result.hasDays ? [1, 2, 3, 4] : [1, 2, 3]).forEach(out);
  if (result.warnings.length > 0) out("");
  result.warnings.forEach(out);
  if (!result.period) out("No period_end was given, so there are no create by dates.");

  const data = {
    target: result.target,
    dealSize: result.dealSize,
    dealsNeeded: result.deals,
    dealsExact: rounded(result.dealsExact),
    cycleDays: result.hasDays ? result.cycleDays : null,
    period: result.period,
    today: result.today,
    stages: stages.map((stage) => ({
      stage: stage.name,
      ratePercent: stage.rate,
      daysToNext: stage.days,
      needed: stage.count,
      exact: rounded(stage.exact),
      daysToClose: result.hasDays ? stage.daysToClose : null,
      createBy: stage.createBy,
      inThePast: stage.past,
      beforePeriodStart: stage.early,
    })),
    warnings: result.warnings,
  };
  return { lines, data };
}

module.exports = { plan, report, roundUp, typed, figure, cleanName, NOTE, MIN_STAGES, MAX_STAGES, MAX_VALUE, MAX_DAYS };
