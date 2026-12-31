#!/usr/bin/env node
// Works back from a revenue target to the count needed at each stage of a
// funnel, and the latest date each stage's volume must exist.
// Reads one CSV of stages, prints a report, and writes only where --out says.
//
// Rounding rule, used everywhere: every figure is worked out at full
// precision. A count is rounded up only when it is shown, and each count is
// rounded up on its own from its exact figure, never from another rounded one.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--target": "target",
    "--deal-size": "dealSize",
    "--period": "period",
    "--start": "start",
    "--reps": "reps",
    "--today": "today",
    "--stage": "stage",
    "--rate": "rate",
    "--days": "days",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `reverse-funnel.js: work back from a revenue target to the count needed at each stage.

Usage:
  node reverse-funnel.js <stages.csv> --target <amount> --deal-size <amount> [options]

The file has one row for each stage of your funnel, earliest first, with the
last row being the stage where a deal is won. Each row but the last holds the
share that moves on to the next stage, in percent, and can hold the days that
step takes:
  Stage,Conversion Rate,Days To Next
  Lead,25,5
  Opportunity,22,60
  Closed won,,

What it reports:
  the deals needed, then for each stage the count needed, per month, per week
  and per rep, and the latest date that count must exist for the deals to
  close inside the period.

Options:
  --target <amount>      Needed. The revenue target for the period.
  --deal-size <amount>   Needed. The average deal size, in the same currency.
  --period <name>        month, quarter or year. Default quarter.
  --start YYYY-MM-DD     The first day of the period. Without it no create by
                         dates are worked out.
  --reps <n>             The number of reps, for the per rep figures.
  --today YYYY-MM-DD     The day to check the create by dates against. Used
                         only with --start. Default: this machine's date.
  --limit <n>            Problems and warnings to print. Default 10.
  --out <file.csv>       Save one row for each stage with its figures.
  --force                Allow --out to replace a file that exists.
  --json                 Print the result as JSON.
  --help                 Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --stage --rate --days

A funnel has 2 to 8 stages. A rate must be above 0 and at most 100. A blank or
wrong rate never gives a wrong number: the stages that depend on it show n/a.
A count is rounded up to a whole number, each from its own exact figure.
This is arithmetic on the rates you give. It is not a forecast.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "stage", option: "--stage", label: "stage", names: ["stage", "stage name", "funnel stage", "step", "name"] },
  { key: "rate", option: "--rate", label: "rate", names: ["conversion rate", "rate", "rate to next", "rate to next stage", "conversion", "conversion to next", "conversion rate to next stage", "converts", "moves on"] },
  { key: "days", option: "--days", label: "days", names: ["days to next", "days", "days to next stage", "stage days", "days in stage", "step days"] },
];

const MIN_STAGES = 2;
const MAX_STAGES = 8;
// The largest amount, and the most days between two stages, that are accepted.
const MAX_VALUE = 1e15;
const MAX_DAYS = 3650;
const PERIODS = new Map([
  ["month", 1],
  ["quarter", 3],
  ["year", 12],
]);
// A year is taken as 52 weeks, so a month is 52 / 12 weeks and a quarter is 13.
const WEEKS_PER_MONTH = 52 / 12;

// Rounds a count up to a whole number. Division leaves tiny errors behind,
// such as 21 / 0.35 giving 60.00000000000001. A figure that close to a whole
// number is that whole number, so it is not pushed up to the next one.
function roundUp(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const nearest = Math.round(value);
  if (Math.abs(value - nearest) <= 1e-9 * Math.max(1, Math.abs(value))) return nearest;
  return Math.ceil(value);
}

// Rounds a per month, per week or per rep figure up to the next tenth.
function roundUpTenth(value) {
  const tenths = roundUp(value === null ? null : value * 10);
  return tenths === null ? null : tenths / 10;
}

// A figure with up to four decimal places and thousands separators.
const FOUR_PLACES = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
function figure(value) {
  return FOUR_PLACES.format(value);
}

function countText(value) {
  return value === null ? "n/a" : c.count(value);
}

// Works back from the deals needed. exact[last] is the deals, and each stage
// before it is the next stage divided by the rate between them. A missing
// rate leaves that stage and every stage before it as null, so nothing is
// ever divided by zero.
function chain(deals, rates) {
  const exact = new Array(rates.length + 1);
  exact[rates.length] = typeof deals === "number" && Number.isFinite(deals) ? deals : null;
  for (let i = rates.length - 1; i >= 0; i--) {
    const rate = rates[i];
    const next = exact[i + 1];
    const usable = next !== null && typeof rate === "number" && rate > 0 && rate <= 100;
    const value = usable ? next / (rate / 100) : null;
    exact[i] = value !== null && Number.isFinite(value) ? value : null;
  }
  return exact;
}

// The same day of the month, `months` later, as a day number. A day that does
// not exist in the new month, such as the 31st, becomes that month's last day.
function addMonths(day, months) {
  const date = new Date(day * c.DAY);
  const total = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return Math.round(Date.UTC(year, month, Math.min(date.getUTCDate(), last)) / c.DAY);
}

// An amount typed on the command line: a number above zero.
function amountOption(value, option, what) {
  if (value === undefined) throw new c.UsageError(`${option} is needed: ${what}, such as ${option} ${option === "--target" ? "500000" : "18000"}.`);
  const number = c.parseNumber(value);
  if (number === null) throw new c.UsageError(`${option} must be a number, such as ${option === "--target" ? "500000" : "18000"}.`);
  if (number <= 0) throw new c.UsageError(`${option} must be above 0.`);
  if (number > MAX_VALUE) throw new c.UsageError(`${option} is too large to work with.`);
  return number;
}

function dayOption(value, option) {
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${option} must be a date written as YYYY-MM-DD, such as 2027-01-01.`);
  return { text, day: c.dayNumber(date) };
}

// A conversion rate in percent. It must be above 0 and at most 100.
function rateOf(text) {
  if (text === "") return { value: null, problem: "is blank" };
  const number = c.parseNumber(text);
  if (number === null) return { value: null, problem: "is not a number" };
  if (number === 0) return { value: null, problem: "is 0%, and at 0% no volume is ever enough" };
  if (number < 0) return { value: null, problem: "is below 0%" };
  if (number > 100) return { value: null, problem: "is over 100%" };
  return { value: number, problem: null };
}

function joinNames(names) {
  if (names.length <= 1) return names.join("");
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}

function analyse(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.stage === -1) throw new c.UsageError(`No stage column was found. ${c.columnList(headers)} Name one with --stage.`);
  if (columns.rate === -1) throw new c.UsageError(`No conversion rate column was found. ${c.columnList(headers)} Name one with --rate.`);
  if (columns.rate === columns.stage || columns.days === columns.stage || columns.days === columns.rate) throw new c.UsageError("--stage, --rate and --days must name three different columns.");
  const count = table.rows.length;
  if (count < MIN_STAGES) throw new c.UsageError("The file needs at least 2 stages: one row for each stage, earliest first, with the stage where a deal is won last.");
  if (count > MAX_STAGES) throw new c.UsageError(`The file has ${c.count(count)} stages. A funnel here has ${MAX_STAGES} at most. Leave out the stages you do not measure.`);

  const target = amountOption(options.target, "--target", "the revenue target for the period");
  const deal = amountOption(options.dealSize, "--deal-size", "the average deal size");
  const periodName = options.period === undefined ? "quarter" : String(options.period).trim().toLowerCase();
  if (!PERIODS.has(periodName)) throw new c.UsageError("--period must be month, quarter or year.");
  const months = PERIODS.get(periodName);
  const weeks = months * WEEKS_PER_MONTH;
  let reps = null;
  if (options.reps !== undefined) {
    reps = c.parseNumber(options.reps);
    if (reps === null || reps <= 0 || reps > MAX_VALUE) throw new c.UsageError("--reps must be a number above 0.");
  }
  const start = options.start === undefined ? null : dayOption(options.start, "--start");
  // Today's date is only used to say that a create by date has passed.
  let today = null;
  let todayFromMachine = false;
  if (start !== null) {
    todayFromMachine = options.today === undefined;
    today = dayOption(todayFromMachine ? c.localToday() : options.today, "--today");
  } else if (options.today !== undefined) dayOption(options.today, "--today");
  const endDay = start === null ? null : addMonths(start.day, months) - 1;
  const periodDays = start === null ? null : endDay - start.day + 1;

  const steps = count - 1;
  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  const names = table.rows.map((row, index) => cell(row, "stage") || `Stage ${index + 1}`);
  const shown = names.map((name) => c.show(name, 40));
  const stepName = (index) => `${shown[index]} to ${shown[index + 1]}`;
  const problems = [];
  const warnings = [];

  const rates = table.rows.slice(0, steps).map((row) => rateOf(cell(row, "rate")));
  rates.forEach((rate, index) => {
    if (!rate.problem) return;
    problems.push(`The rate from ${stepName(index)} ${rate.problem}. The count for ${shown[index]}${index > 0 ? " and every stage before it" : ""} cannot be worked out.`);
  });
  const dealsExact = target / deal;
  const exact = chain(dealsExact, rates.map((rate) => rate.value));

  // Days between stages, the cycle, and the days from each stage to the won deal.
  let blankDays = 0;
  const days = table.rows.slice(0, steps).map((row, index) => {
    const text = cell(row, "days");
    if (text === "") {
      blankDays++;
      return null;
    }
    const number = c.parseNumber(text);
    if (number === null || number < 0 || number > MAX_DAYS) {
      warnings.push(`The days from ${stepName(index)} are not a number from 0 to ${c.count(MAX_DAYS)}, so they count as 0.`);
      return null;
    }
    return number;
  });
  const toClose = new Array(count);
  toClose[steps] = 0;
  for (let i = steps - 1; i >= 0; i--) toClose[i] = toClose[i + 1] + (days[i] === null ? 0 : days[i]);
  const cycleDays = toClose[0];

  const stages = names.map((name, index) => {
    const value = exact[index];
    const createDay = endDay === null ? null : endDay - roundUp(toClose[index]);
    let flag = null;
    if (createDay !== null) {
      const past = createDay < today.day;
      const early = createDay < start.day;
      flag = past && early ? "both" : past ? "past" : early ? "before start" : null;
    }
    return {
      row: c.rowNumber(table, index),
      name,
      rate: index < steps ? rates[index].value : null,
      days: index < steps ? days[index] : null,
      exact: value,
      count: roundUp(value),
      perMonth: value === null ? null : roundUpTenth(value / months),
      perWeek: value === null ? null : roundUpTenth(value / weeks),
      perRep: value === null || reps === null ? null : roundUpTenth(value / reps),
      daysToClose: toClose[index],
      createBy: createDay === null ? null : c.isoDay(createDay * c.DAY),
      flag,
      note: flag === "both" ? "Already in the past, and before the period starts" : flag === "past" ? "Already in the past" : flag === "before start" ? "Before the period starts" : "",
    };
  });

  const lastRow = table.rows[steps];
  if (cell(lastRow, "rate") !== "" || cell(lastRow, "days") !== "") warnings.push(`${shown[steps]} is the last stage, where a deal is won, so the rate and days on its row are not used.`);
  if (start !== null) {
    const endText = c.isoDay(endDay * c.DAY);
    if (endDay < today.day) warnings.push(`The period ended on ${endText}, which is before today.`);
    if (cycleDays > periodDays) warnings.push(`The full cycle is ${c.plural(cycleDays, "day", "days")} and the period is ${c.plural(periodDays, "day", "days")} long. ${shown[0]} volume created on the first day of the period cannot close inside it.`);
    const early = stages.filter((stage) => stage.flag === "before start" || stage.flag === "both");
    if (early.length > 0) warnings.push(`Must exist before the period starts on ${start.text}: ${joinNames(early.map((stage) => `${c.show(stage.name, 40)} (by ${stage.createBy})`))}. Volume created inside the period is too late for these at the stage lengths given.`);
    const past = stages.filter((stage) => stage.flag === "past" || stage.flag === "both");
    if (past.length > 0) warnings.push(`Create by date already in the past: ${joinNames(past.map((stage) => `${c.show(stage.name, 40)} (${stage.createBy})`))}. Whatever did not exist by then cannot close inside the period at the stage lengths given.`);
  }
  if (blankDays > 0 && blankDays < steps) warnings.push(`${c.plural(blankDays, "step has", "steps have")} no days, so ${blankDays === 1 ? "it counts" : "they count"} as 0 days in the cycle and the dates.`);

  const deals = roundUp(dealsExact);
  const whole = Math.abs(deals - dealsExact) < 1e-9;
  return {
    columns,
    target,
    deal,
    reps,
    period: { name: periodName, months, weeks, start: start === null ? null : start.text, end: endDay === null ? null : c.isoDay(endDay * c.DAY), days: periodDays },
    today: today === null ? null : today.text,
    todayFromMachine,
    dealsExact,
    deals,
    dealsNote: `${figure(target)} / ${figure(deal)} = ${figure(dealsExact)}${whole ? " deals exactly." : `, rounded up to ${c.count(deals)} because part of a deal cannot be closed.`}`,
    cycleDays,
    hasDays: columns.days !== -1 && blankDays < steps,
    stages,
    problems,
    warnings,
  };
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const headers = table.headers;
  const period = result.period;

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Needed", "Needed, exact figure", "Per month", "Per week", "Per rep", "Days to the won deal", "Create by", "Note"])];
    const blank = (value) => (value === null ? "" : value);
    result.stages.forEach((stage, index) =>
      rows.push([stage.row].concat(table.rows[index], [blank(stage.count), blank(stage.exact), blank(stage.perMonth), blank(stage.perWeek), blank(stage.perRep), stage.daysToClose, blank(stage.createBy), stage.note])),
    );
    c.saveCsv(options.out, rows, session, options);
  }

  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
    session.out(
      c.toJson({
        file,
        today: result.today,
        todayFromMachine: result.todayFromMachine,
        columns,
        target: result.target,
        dealSize: result.deal,
        reps: result.reps,
        period,
        dealsExact: result.dealsExact,
        deals: result.deals,
        dealsNote: result.dealsNote,
        cycleDays: result.cycleDays,
        stages: result.stages,
        problems: result.problems,
        warnings: result.warnings,
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  if (result.today !== null) out(`Today: ${result.today}${result.todayFromMachine ? " (this machine's date. Pass --today to fix it.)" : ""}`);
  out(`Columns used: ${COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`).join(", ")}`);
  out(`Target: ${figure(result.target)} in one ${period.name}. Average deal size: ${figure(result.deal)}.`);
  if (period.start === null) out("Period: no start date was given, so no create by dates are worked out. Pass --start to see them.");
  else out(`Period: ${period.start} to ${period.end} (${c.plural(period.days, "day", "days")})`);
  out(`Deals needed: ${c.count(result.deals)}. ${result.dealsNote}`);
  if (result.hasDays) out(`Full cycle: ${c.plural(result.cycleDays, "day", "days")} from ${c.show(result.stages[0].name, 40)} to ${c.show(result.stages[result.stages.length - 1].name, 40)}`);
  else out("Full cycle: no days were given for any step, so every create by date is the last day of the period.");
  out("Each count is rounded up on its own from its exact figure. This is arithmetic on the rates given, not a forecast.");

  out("");
  const hasReps = result.reps !== null;
  const hasDates = period.start !== null;
  const head = ["Stage", "Rate to next", "Needed", "Per month", "Per week"];
  if (hasReps) head.push("Per rep");
  if (hasDates) head.push("Create by", "");
  const rows = [head];
  result.stages.forEach((stage, index) => {
    const last = index === result.stages.length - 1;
    const row = [c.show(stage.name, 40), last ? "" : stage.rate === null ? "n/a" : figure(stage.rate) + "%", countText(stage.count), countText(stage.perMonth), countText(stage.perWeek)];
    if (hasReps) row.push(countText(stage.perRep));
    if (hasDates) row.push(stage.createBy, stage.note);
    rows.push(row);
  });
  c.table(rows, hasReps ? [1, 2, 3, 4, 5] : [1, 2, 3, 4]).forEach(out);
  if (hasReps) out(`Per rep divides the count for the whole period evenly across ${c.plural(result.reps, "rep", "reps")}.`);

  const list = (label, lines) => {
    if (lines.length === 0) return;
    out("");
    out(`${label}: ${c.count(lines.length)}`);
    lines.slice(0, limit).forEach((line) => out(`  ${line}`));
    if (lines.length > limit) out(`  ...and ${c.count(lines.length - limit)} more. Use --limit or --json to see them all.`);
  };
  list("Cannot be worked out", result.problems);
  list("Warnings", result.warnings);
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.stages.length, "stage", "stages")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, chain, roundUp, roundUpTenth, addMonths, COLUMNS };
if (require.main === module) c.main(run);
