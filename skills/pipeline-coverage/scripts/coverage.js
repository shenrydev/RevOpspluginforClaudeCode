#!/usr/bin/env node
// Works out whether a CSV of open deals is enough pipeline to reach a target:
// the gap, the coverage there is and the coverage needed, the pipeline that
// cannot close in time, the weighted pipeline and the new deals still needed.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--target": "target",
    "--closed-won": "closedWon",
    "--win-rate": "winRate",
    "--cycle-days": "cycleDays",
    "--period-end": "periodEnd",
    "--avg-deal": "avgDeal",
    "--stage-rates": "stageRates",
    "--today": "today",
    "--amount": "amount",
    "--stage": "stage",
    "--close-date": "closeDate",
    "--created": "created",
    "--owner": "owner",
    "--name": "name",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
};

const HELP = `coverage.js: is there enough open pipeline to reach the target, and if not, how much more.

Usage:
  node coverage.js <open-deals.csv> --target <amount> --win-rate <percent> --period-end <date> [options]

What it reports:
  the gap to target, the coverage you have and the coverage you need
  (1 divided by your win rate), the pipeline that cannot close in time, the
  weighted pipeline, the expected landing, and the new pipeline and new deals
  still needed with the last day they can be created.

Options:
  --target <amount>         Needed. The quota or target for the period.
  --win-rate <percent>      Needed. Your historical win rate by amount, 0 to 100.
  --period-end YYYY-MM-DD   Needed. The last day of the period.
  --closed-won <amount>     Closed won so far in the period. Default 0.
  --cycle-days <n>          Your average sales cycle in days. Without it, no
                            deal is counted as too new and no last create day
                            is worked out.
  --avg-deal <amount>       Your average deal size, to turn new pipeline into
                            a number of deals.
  --stage-rates <a=n,b=n>   A win rate in percent for a stage, such as
                            "Proposal=25,Negotiation=45". A stage that is not
                            listed uses --win-rate.
  --today YYYY-MM-DD        The day to count from. Default: this machine's date.
  --day-first               Read 3/4/2027 as 3 April, not March 4. Without it
                            the order is worked out from the dates in the
                            file: day first only when a first number is above
                            12 and no second number is, otherwise month first.
  --limit <n>               Deals to check to print. Default 10.
  --out <file.csv>          Save every open deal with "Counted as",
                            "Win rate %", "Weighted amount" and "To check" columns.
  --force                   Allow --out to replace a file that exists.
  --json                    Print the result as JSON.
  --help                    Show this text.

Columns are guessed from exact header names and printed. To name one yourself,
give its header or its position (1 is the first column), or "none" to skip it:
  --amount --stage --close-date --created --owner --name

Cannot close in time: the close date is after the period ends, or the created
date plus the average sales cycle is after the period ends. Those deals are
left out of usable pipeline. A row in a stage named closed, won or lost is
left out altogether, because it is not open pipeline.
Amounts may carry a currency sign or code and either decimal mark: $12,500.00,
12 500, 1.250,50, EUR 2000. Dates may be 2027-03-09, 2027/03/09, 3/9/2027,
3.9.27, 9 Mar 2027 or March 9, 2027. A time after a date is ignored. A row
whose amount or date cannot be read, such as an amount of 25%, is skipped.
This is arithmetic on your own numbers. It is an estimate, not a forecast.
The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

// Whole header names, best first. A header must equal one of these.
// The pipeline_coverage tool of the GTM MCP Server guesses the amount, stage,
// close date and created columns from the same lists.
const COLUMNS = [
  { key: "amount", option: "--amount", label: "amount", names: ["amount", "deal amount", "opportunity amount", "deal value", "value", "deal size", "acv", "arr", "tcv"] },
  { key: "stage", option: "--stage", label: "stage", names: ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage"] },
  { key: "closeDate", option: "--close-date", label: "close date", names: ["close date", "expected close date", "closing date", "expected close"] },
  { key: "created", option: "--created", label: "created", names: ["created date", "created", "created at", "create date", "date created", "created on", "open date", "opened"] },
  { key: "owner", option: "--owner", label: "owner", names: ["owner", "deal owner", "opportunity owner", "owner name", "sales rep", "rep", "assigned to"] },
  { key: "name", option: "--name", label: "name", names: ["opportunity name", "deal name", "opportunity", "deal", "name"] },
];

const MAX_MONEY = 1e12;
const MAX_DAYS = 3660;
const MAX_OWNERS = 50;
const OTHER_OWNERS = "All other owners";
const NO_STAGE = "(no stage)";
const NO_OWNER = "(no owner)";
// A stage with one of these words is a closed deal, not open pipeline.
const CLOSED_STAGE = /\b(closed|won|lost)\b/i;
function isClosed(stage) {
  return CLOSED_STAGE.test(stage.trim());
}
// The one win rate at which the "3x" rule of thumb is right.
const THREE_X_WIN_RATE = 100 / 3;

// An amount rounded to two decimal places, so the text and the JSON agree.
function round2(number) {
  return number === null ? null : Math.round(number * 100) / 100;
}

function round1(number) {
  return number === null ? null : Math.round(number * 10) / 10;
}

// A coverage ratio, such as "4.0x".
function ratio(value) {
  return value === null ? "n/a" : value.toFixed(1) + "x";
}

function money(value) {
  return value === null ? "n/a" : c.count(value);
}

function rateText(value) {
  return c.count(value) + "%";
}

// The amount and date readers below follow the rules of the Pipeline Coverage
// Calculator, so the same file gives the same totals in both.

// Reads an amount as typed or exported: "$12,500.00", "12 500", "1.250,50",
// "EUR 2000", "1'000". Returns a number of zero or more, or null for text
// that is not a plain amount, such as "25%", "-50", "(500)" or "1e5".
function readAmount(value) {
  let text = String(value).replace(/[\s\u00a0\u202f']/g, "");
  if (text === "" || text.length > 40) return null;
  // A currency sign or a three letter code may sit at either end.
  text = text.replace(/^(?:[A-Z]{1,3})?[$\u20ac\u00a3\u00a5]?/, "").replace(/[$\u20ac\u00a3\u00a5]?(?:[A-Z]{3})?$/, "");
  if (!/^[\d.,]+$/.test(text) || !/\d/.test(text)) return null;
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  let plain = text;
  if (lastDot !== -1 && lastComma !== -1) {
    // Both are there: the one that comes last is the decimal mark.
    const decimal = lastDot > lastComma ? "." : ",";
    const pieces = text.split(decimal);
    if (pieces.length !== 2) return null;
    plain = pieces[0].split(decimal === "." ? "," : ".").join("") + "." + pieces[1];
  } else if (lastComma !== -1) {
    // "1,250,000" groups thousands. "1,5" is one and a half.
    if (/^\d{1,3}(,\d{3})+$/.test(text)) plain = text.split(",").join("");
    else if (/^\d+,\d{1,2}$/.test(text)) plain = text.replace(",", ".");
    else return null;
  } else if (lastDot !== -1) {
    // "1.234.567" groups thousands. One dot alone is a decimal point.
    if (/^\d{1,3}(\.\d{3}){2,}$/.test(text)) plain = text.split(".").join("");
    else if (!/^\d*\.\d*$/.test(text)) return null;
  }
  const number = Number(plain);
  return Number.isFinite(number) && number >= 0 && number <= MAX_MONEY ? number : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
// Two short numbers and a year, such as 03/04/2027, 3-4-27 or 3.4.2027.
const SHORT_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[T ,].*)?$/;

// The count of days from 1970 of a real calendar date from 1990 to 2100, or null.
function toDay(year, month, day) {
  if (!(year >= 1990 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return Math.round(ms / c.DAY);
}

// The month a name stands for, by its first three letters, or 0.
const monthOf = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

// Reads a date as a count of days from 1970, or null for text that is not a
// date. A time after the date is ignored. These forms are read:
//   2027-03-09   2027/03/09   2027.03.09   2027-03-09T14:05:00Z
//   3/9/2027     3-9-2027     3.9.27       (9/3/2027 with dayFirst)
//   9 Mar 2027   9-Mar-2027   March 9, 2027
function readDay(value, dayFirst) {
  const text = String(value).trim();
  if (text === "" || text.length > 40) return null;
  let found = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(text);
  if (found) return toDay(Number(found[1]), Number(found[2]), Number(found[3]));
  found = SHORT_DATE.exec(text);
  if (found) {
    // A year of two digits is in this century.
    const year = Number(found[3]) + (found[3].length === 2 ? 2000 : 0);
    return dayFirst ? toDay(year, Number(found[2]), Number(found[1])) : toDay(year, Number(found[1]), Number(found[2]));
  }
  found = /^(\d{1,2})[ -]([A-Za-z]{3,9})\.?[ ,-]+(\d{4})$/.exec(text);
  if (found) return toDay(Number(found[3]), monthOf(found[2]), Number(found[1]));
  found = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(text);
  if (found) return toDay(Number(found[3]), monthOf(found[1]), Number(found[2]));
  return null;
}

// Looks at the dates written as two short numbers and a year. Returns
// { dayFirst, settled }. The day comes first only when a first number is
// above 12 and no second number is. settled is false when such dates are
// there and none shows which number is the day, so month first is assumed.
function dayOrder(values) {
  let dayFirst = false;
  let monthFirst = false;
  let seen = false;
  values.forEach((value) => {
    const found = SHORT_DATE.exec(String(value).trim());
    if (!found) return;
    seen = true;
    if (Number(found[1]) > 12) dayFirst = true;
    if (Number(found[2]) > 12) monthFirst = true;
  });
  if (dayFirst && !monthFirst) return { dayFirst: true, settled: true };
  return { dayFirst: false, settled: !seen || (monthFirst && !dayFirst) };
}

// An amount typed on the command line: a number of zero or more.
function amountOption(value, option) {
  const number = c.parseNumber(value);
  if (number === null) throw new c.UsageError(`${option} must be a number, such as ${option} 250000.`);
  if (number < 0) throw new c.UsageError(`${option} must be 0 or more.`);
  if (number > MAX_MONEY) throw new c.UsageError(`${option} is too large to work with.`);
  return number;
}

function percentOption(value, option) {
  const number = c.parseNumber(value);
  if (number === null || number < 0 || number > 100) throw new c.UsageError(`${option} must be a percent from 0 to 100, such as ${option} 25.`);
  return number;
}

function dayOption(value, option) {
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${option} must be a date written as YYYY-MM-DD, such as 2027-03-31.`);
  return { text, day: c.dayNumber(date) };
}

// "Proposal=25,Negotiation=45" as a Map from the stage name in lower case to
// { name, rate }. Names are looked up in a Map, so text is never a property name.
function stageRateList(value) {
  const rates = new Map();
  String(value)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .forEach((part) => {
      const at = part.lastIndexOf("=");
      const name = at === -1 ? "" : part.slice(0, at).trim();
      if (name === "") throw new c.UsageError(`--stage-rates takes a stage and a percent joined by "=", such as "Proposal=25,Negotiation=45". It could not read ${c.show(part, 60)}.`);
      const rate = c.parseNumber(part.slice(at + 1));
      if (rate === null || rate < 0 || rate > 100) throw new c.UsageError(`--stage-rates: the rate for ${c.show(name, 40)} must be a percent from 0 to 100.`);
      if (rates.has(name.toLowerCase())) throw new c.UsageError(`--stage-rates names ${c.show(name, 40)} twice.`);
      rates.set(name.toLowerCase(), { name, rate });
    });
  if (rates.size === 0) throw new c.UsageError('--stage-rates needs at least one stage, such as "Proposal=25".');
  return rates;
}

function tally() {
  return { deals: 0, amount: 0 };
}

function add(to, amount) {
  to.deals++;
  to.amount += amount;
}

const PROBLEMS = { noAmount: "No amount", pastClose: "Close date has passed", noCloseDate: "No close date" };
const LATE = { afterEnd: "Close date after the period ends", tooNew: "Created too recently to close in the period" };

function analyse(table, options) {
  const headers = table.headers;
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, options[column.key], column.names, column.option)));
  if (columns.amount === -1) throw new c.UsageError(`No amount column was found. ${c.columnList(headers)} Name one with --amount.`);

  if (options.target === undefined) throw new c.UsageError("--target is needed: the quota or target for the period, such as --target 1000000.");
  const target = amountOption(options.target, "--target");
  if (target === 0) throw new c.UsageError("--target must be above 0.");
  if (options.winRate === undefined) throw new c.UsageError("--win-rate is needed: your historical win rate by amount in percent, such as --win-rate 25.");
  const winRate = percentOption(options.winRate, "--win-rate");
  if (options.periodEnd === undefined) throw new c.UsageError("--period-end is needed: the last day of the period, such as --period-end 2027-03-31.");
  const periodEnd = dayOption(options.periodEnd, "--period-end");
  const closed = options.closedWon === undefined ? 0 : amountOption(options.closedWon, "--closed-won");
  const cycleDays = options.cycleDays === undefined ? null : c.wholeNumber(options.cycleDays, "--cycle-days", 0, MAX_DAYS);
  let avgDeal = null;
  if (options.avgDeal !== undefined) {
    avgDeal = amountOption(options.avgDeal, "--avg-deal");
    if (avgDeal === 0) throw new c.UsageError("--avg-deal must be above 0.");
  }
  const stageRates = options.stageRates === undefined ? new Map() : stageRateList(options.stageRates);
  const todayFromMachine = options.today === undefined;
  const today = dayOption(todayFromMachine ? c.localToday() : options.today, "--today");
  const daysLeft = periodEnd.day - today.day;
  if (daysLeft < 0) throw new c.UsageError(`The period ended on ${periodEnd.text}, before ${today.text}. Give the last day of a period that has not ended.`);
  if (daysLeft > MAX_DAYS) throw new c.UsageError(`The period ends on ${periodEnd.text}, more than ${c.count(MAX_DAYS)} days after ${today.text}. Check --period-end and --today.`);

  const remaining = Math.max(0, target - closed);
  const met = closed >= target;
  const rate = winRate / 100;
  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  // The order of day and month is day first when asked. Otherwise it is
  // worked out from every date in the file.
  let order = { dayFirst: true, settled: true };
  if (!options.dayFirst) {
    const dates = [];
    table.rows.forEach((row) => ["closeDate", "created"].forEach((key) => columns[key] !== -1 && dates.push(row[columns[key]])));
    order = dayOrder(dates);
  }
  const skipped = { amount: 0, closeDate: 0, created: 0 };
  let closedLeftOut = 0;
  const deals = [];
  const stageMap = new Map();
  const ownerMap = new Map();
  const stages = [];
  const late = { afterEnd: tally(), tooNew: tally(), total: tally() };
  const flags = { pastClose: tally(), noAmount: tally(), noCloseDate: tally(), total: 0 };
  const usedRates = new Set();
  let open = 0;
  let usable = 0;

  table.rows.forEach((row, index) => {
    const stageName = cell(row, "stage") || NO_STAGE;
    if (columns.stage !== -1 && isClosed(stageName)) return void closedLeftOut++;
    // A blank amount counts as zero and is flagged. One that cannot be read skips the row.
    const amountText = cell(row, "amount");
    const amount = amountText === "" ? null : readAmount(amountText);
    if (amountText !== "" && amount === null) return void skipped.amount++;
    const closeText = cell(row, "closeDate");
    const closeDay = closeText === "" ? null : readDay(closeText, order.dayFirst);
    if (closeText !== "" && closeDay === null) return void skipped.closeDate++;
    const createdText = cell(row, "created");
    const createdDay = createdText === "" ? null : readDay(createdText, order.dayFirst);
    if (createdText !== "" && createdDay === null) return void skipped.created++;
    const value = amount === null ? 0 : amount;
    const ownerName = cell(row, "owner") || NO_OWNER;
    open += value;

    // Cannot close in time: the close date is after the period ends, or the
    // deal is so new that an average cycle runs past the end.
    let lateBy = null;
    if (closeDay !== null && closeDay > periodEnd.day) lateBy = "afterEnd";
    else if (createdDay !== null && cycleDays !== null && createdDay + cycleDays > periodEnd.day) lateBy = "tooNew";
    if (lateBy) {
      add(late[lateBy], value);
      add(late.total, value);
    }

    const reasons = [];
    if (amount === null || amount === 0) {
      reasons.push("noAmount");
      add(flags.noAmount, 0);
    }
    if (closeDay !== null && closeDay < today.day) {
      reasons.push("pastClose");
      add(flags.pastClose, value);
    }
    if (columns.closeDate !== -1 && closeDay === null) {
      reasons.push("noCloseDate");
      add(flags.noCloseDate, value);
    }
    if (reasons.length > 0) flags.total++;

    const stageKey = stageName.toLowerCase();
    let stage = stageMap.get(stageKey);
    if (!stage) {
      const own = stageRates.get(stageKey);
      if (own) usedRates.add(stageKey);
      stage = { stage: stageName, deals: 0, amount: 0, usableDeals: 0, usableAmount: 0, winRate: own ? own.rate : winRate, rateIsOwn: Boolean(own), weighted: 0 };
      stageMap.set(stageKey, stage);
      stages.push(stage);
    }
    stage.deals++;
    stage.amount += value;
    let owner = ownerMap.get(ownerName);
    if (!owner) {
      owner = { owner: ownerName, deals: 0, amount: 0, usableAmount: 0, weighted: 0 };
      ownerMap.set(ownerName, owner);
    }
    owner.deals++;
    owner.amount += value;
    let weighted = 0;
    if (!lateBy) {
      weighted = (value * stage.winRate) / 100;
      usable += value;
      stage.usableDeals++;
      stage.usableAmount += value;
      stage.weighted += weighted;
      owner.usableAmount += value;
      owner.weighted += weighted;
    }
    deals.push({ row: c.rowNumber(table, index), amount, stage: stageName, owner: ownerName, name: cell(row, "name"), closeDay, lateBy, reasons, winRate: stage.winRate, weighted, cells: row });
  });

  // The weighted total is the sum over the stages.
  let weighted = 0;
  stages.forEach((stage) => (weighted += stage.weighted));

  let owners = [];
  if (columns.owner !== -1) {
    owners = Array.from(ownerMap.values()).sort((a, b) => b.amount - a.amount || c.byText(a.owner, b.owner));
    if (owners.length > MAX_OWNERS) {
      const rest = owners.slice(MAX_OWNERS - 1);
      owners = owners.slice(0, MAX_OWNERS - 1);
      const other = { owner: OTHER_OWNERS, deals: 0, amount: 0, usableAmount: 0, weighted: 0, lumped: rest.length };
      rest.forEach((entry) => {
        other.deals += entry.deals;
        other.amount += entry.amount;
        other.usableAmount += entry.usableAmount;
        other.weighted += entry.weighted;
      });
      owners.push(other);
    }
    // What is still to close is split evenly across the owners in the file.
    const share = owners.length === 0 ? null : remaining / owners.length;
    owners.forEach((entry) => {
      entry.stillToClose = share;
      entry.coverage = share !== null && share > 0 ? entry.usableAmount / share : null;
      entry.expectedGap = share === null ? null : Math.max(0, share - entry.weighted);
    });
  }

  const landing = closed + weighted;
  const shortfall = Math.max(0, target - landing);
  const short = shortfall > 0;
  // New pipeline closes at the overall win rate, so the amount to create is
  // the shortfall divided by it.
  let newPipeline = null;
  let newDeals = null;
  if (!short) {
    newPipeline = 0;
    newDeals = 0;
  } else if (rate > 0) {
    newPipeline = shortfall / rate;
    if (avgDeal !== null) newDeals = Math.ceil(newPipeline / avgDeal - 1e-9);
  }
  // The last day a deal can be created and still close in the period.
  const createByDay = cycleDays === null ? null : periodEnd.day - cycleDays;

  return {
    columns,
    today: today.text,
    todayFromMachine,
    periodEnd: periodEnd.text,
    daysLeft,
    dayFirst: order.dayFirst,
    dayFirstAsked: Boolean(options.dayFirst),
    datesSettled: order.settled,
    target,
    closed,
    winRate,
    cycleDays,
    avgDeal,
    stageRates: Array.from(stageRates.values()),
    stageRatesNotInFile: Array.from(stageRates.entries())
      .filter(([key]) => !usedRates.has(key))
      .map(([, entry]) => entry.name),
    rows: table.rows.length,
    deals,
    closedLeftOut,
    skipped,
    skippedTotal: skipped.amount + skipped.closeDate + skipped.created,
    met,
    over: met ? closed - target : 0,
    remaining,
    open,
    late,
    usable,
    coverage: remaining > 0 ? open / remaining : null,
    usableCoverage: remaining > 0 ? usable / remaining : null,
    // The coverage this team needs is one divided by its own win rate.
    neededCoverage: rate > 0 ? 1 / rate : null,
    zeroWinRate: rate === 0,
    weighted,
    landing,
    shortfall,
    surplus: Math.max(0, landing - target),
    short,
    newPipeline,
    newDeals,
    createBy: createByDay === null ? null : c.isoDay(createByDay * c.DAY),
    createByPassed: createByDay !== null && createByDay < today.day,
    daysToCreate: createByDay === null ? null : createByDay - today.day,
    flags,
    flagged: deals.filter((deal) => deal.reasons.length > 0),
    stages,
    owners,
  };
}

// The one line that answers the question.
function verdict(result) {
  if (result.met) return result.over > 0 ? `Target already met. Closed won is ${money(round2(result.over))} over the target.` : "Target already met. Closed won equals the target.";
  if (!result.short) return result.surplus > 0 ? `On pace. Expected landing is ${money(round2(result.landing))}, which is ${money(round2(result.surplus))} over the target.` : `On pace. Expected landing is ${money(round2(result.landing))}, which meets the target.`;
  const start = `Short by ${money(round2(result.shortfall))}.`;
  if (result.zeroWinRate) return `${start} At a 0% win rate no amount of new pipeline closes that. Check the win rate.`;
  const need = result.newDeals === null ? `${money(round2(result.newPipeline))} of new pipeline` : c.plural(result.newDeals, "more deal", "more deals");
  if (result.createBy === null) return `${start} You need ${need}.`;
  if (result.createByPassed) return `${start} That takes ${need}, but the last day to create a deal and still close it in this period was ${result.createBy}. A new deal has to close faster than your average of ${c.plural(result.cycleDays, "day", "days")}.`;
  return `${start} You need ${need} created by ${result.createBy}.`;
}

function inDays(days) {
  return days === 0 ? "today" : days > 0 ? `in ${c.plural(days, "day", "days")}` : `${c.plural(-days, "day", "days")} ago`;
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 10 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const headers = table.headers;
  const hasStage = result.columns.stage !== -1;
  const problemText = (deal) => deal.reasons.map((reason) => PROBLEMS[reason]).join("; ");

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Counted as", "Win rate %", "Weighted amount", "To check"])];
    result.deals.forEach((deal) => rows.push([deal.row].concat(deal.cells, [deal.lateBy ? `Cannot close in time: ${LATE[deal.lateBy]}` : "Usable", deal.winRate, round2(deal.weighted), problemText(deal)])));
    c.saveCsv(options.out, rows, session, options);
  }

  const headline = verdict(result);
  if (options.json) {
    const columns = {};
    COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
    const sum = (entry) => ({ deals: entry.deals, amount: round2(entry.amount) });
    session.out(
      c.toJson({
        file,
        today: result.today,
        todayFromMachine: result.todayFromMachine,
        periodEnd: result.periodEnd,
        daysLeft: result.daysLeft,
        datesReadDayFirst: result.dayFirst,
        dateOrderSettled: result.datesSettled,
        columns,
        inputs: { target: result.target, closedWon: result.closed, winRate: result.winRate, cycleDays: result.cycleDays, avgDeal: result.avgDeal, stageRates: result.stageRates },
        stageRatesNotInFile: result.stageRatesNotInFile,
        rows: result.rows,
        openDeals: result.deals.length,
        closedLeftOut: result.closedLeftOut,
        skipped: Object.assign({ total: result.skippedTotal }, result.skipped),
        headline,
        targetMet: result.met,
        gapToTarget: round2(result.remaining),
        openPipeline: round2(result.open),
        cannotCloseInTime: { total: sum(result.late.total), closeDateAfterPeriod: sum(result.late.afterEnd), createdTooRecently: sum(result.late.tooNew) },
        usablePipeline: round2(result.usable),
        coverage: { have: round1(result.usableCoverage), haveCountingAllOpen: round1(result.coverage), needed: round1(result.neededCoverage) },
        weightedPipeline: round2(result.weighted),
        expectedLanding: round2(result.landing),
        shortOfTarget: round2(result.shortfall),
        overTarget: round2(result.surplus),
        newPipelineNeeded: round2(result.newPipeline),
        newDealsNeeded: result.newDeals,
        lastDayToCreate: result.createBy,
        daysToCreate: result.daysToCreate,
        lastDayToCreatePassed: result.createByPassed,
        byStage: result.stages.map((stage) => ({ stage: stage.stage, deals: stage.deals, amount: round2(stage.amount), usableDeals: stage.usableDeals, usableAmount: round2(stage.usableAmount), winRate: stage.winRate, rateIsOwn: stage.rateIsOwn, weighted: round2(stage.weighted) })),
        byOwner: result.owners.map((owner) => ({
          owner: owner.owner,
          deals: owner.deals,
          amount: round2(owner.amount),
          usableAmount: round2(owner.usableAmount),
          weighted: round2(owner.weighted),
          stillToClose: round2(owner.stillToClose),
          coverage: round1(owner.coverage),
          expectedGap: round2(owner.expectedGap),
          ownersAddedTogether: owner.lumped === undefined ? null : owner.lumped,
        })),
        dealsToCheck: {
          total: result.flags.total,
          closeDatePassed: sum(result.flags.pastClose),
          noCloseDate: sum(result.flags.noCloseDate),
          noAmount: result.flags.noAmount.deals,
          list: result.flagged.slice(0, limit).map((deal) => ({ row: deal.row, name: deal.name, stage: deal.stage, owner: deal.owner, amount: deal.amount, closeDate: deal.closeDay === null ? null : c.isoDay(deal.closeDay * c.DAY), problems: deal.reasons.map((reason) => PROBLEMS[reason]) })),
        },
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  out(`File: ${c.show(file, 200)}`);
  out(`Today: ${result.today}${result.todayFromMachine ? " (this machine's date. Pass --today to fix it.)" : ""}`);
  out(`Period ends: ${result.periodEnd} (${inDays(result.daysLeft)})`);
  out(`Columns used: ${COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`).join(", ")}`);
  out(`Rows: ${c.count(result.rows)} (${c.count(result.deals.length)} open deals, ${c.count(result.closedLeftOut)} left out as closed, ${c.count(result.skippedTotal)} skipped)`);
  if (result.closedLeftOut > 0) out(`Left out as closed: ${c.plural(result.closedLeftOut, "row", "rows")} in a stage named closed, won or lost. They are not open pipeline.`);
  if (result.skippedTotal > 0) {
    const parts = [
      result.skipped.amount > 0 ? `${c.count(result.skipped.amount)} with an amount that could not be read` : "",
      result.skipped.closeDate > 0 ? `${c.count(result.skipped.closeDate)} with a close date that could not be read` : "",
      result.skipped.created > 0 ? `${c.count(result.skipped.created)} with a created date that could not be read` : "",
    ].filter(Boolean);
    out(`Skipped: ${c.plural(result.skippedTotal, "row", "rows")} (${parts.join(", ")}). Every number below is for the other ${c.count(result.deals.length)}.`);
  }
  if (result.dayFirst && !result.dayFirstAsked) out("Dates such as 25/03/2027 were read day first, because a first number in the file is above 12 and no second number is.");
  if (!result.datesSettled) out("Dates such as 03/04/2027 were read month first. No date in the file shows which number is the day. Pass --day-first if the day comes first.");
  const ownRates = result.stageRates.map((entry) => `${c.show(entry.name, 40)} ${rateText(entry.rate)}`);
  out(`Win rate: ${rateText(result.winRate)}${ownRates.length > 0 ? `. Stage rates: ${ownRates.join(", ")}` : ". No stage rates were given, so every stage uses it."}`);
  if (result.stageRatesNotInFile.length > 0) out(`Stage rates not used: ${result.stageRatesNotInFile.map((name) => c.show(name, 40)).join(", ")}. No open deal in the file is in a stage with that name.`);
  if (result.cycleDays === null) out("Sales cycle: not given, so no deal is counted as too new and no last create day is worked out. Pass --cycle-days.");
  else out(`Sales cycle: ${c.plural(result.cycleDays, "day", "days")}`);

  out("");
  out(headline);
  out("");
  const rows = [["Measure", "Value"]];
  rows.push(["Target", money(result.target)]);
  rows.push(["Closed won so far", money(result.closed)]);
  rows.push(["Gap to target", result.met ? "0 (target met)" : money(round2(result.remaining))]);
  rows.push(["Open pipeline", `${money(round2(result.open))} in ${c.plural(result.deals.length, "deal", "deals")}`]);
  rows.push(["Cannot close in time", `${money(round2(result.late.total.amount))} in ${c.plural(result.late.total.deals, "deal", "deals")}`]);
  rows.push(["Usable pipeline", money(round2(result.usable))]);
  rows.push(["Coverage you have (usable pipeline / gap)", result.met ? "Not needed, target met" : ratio(result.usableCoverage)]);
  rows.push(["Coverage you need (1 / win rate)", result.zeroWinRate ? "No amount is enough at a 0% win rate" : `${ratio(result.neededCoverage)} at a ${rateText(result.winRate)} win rate`]);
  rows.push([`Weighted pipeline${ownRates.length > 0 ? " (by stage)" : ""}`, money(round2(result.weighted))]);
  rows.push(["Expected landing (closed won + weighted)", money(round2(result.landing))]);
  if (result.short) rows.push(["Short of target by", money(round2(result.shortfall))]);
  else rows.push(["Over target by", money(round2(result.surplus))]);
  rows.push(["New pipeline needed", result.short && result.zeroWinRate ? "No amount is enough at a 0% win rate" : money(round2(result.newPipeline))]);
  if (result.avgDeal !== null && result.newDeals !== null) rows.push(["New deals needed", `${c.count(result.newDeals)} at ${money(result.avgDeal)} each`]);
  if (result.createBy !== null) rows.push(["Last day to create a deal that can close in time", `${result.createBy} (${inDays(result.daysToCreate)})`]);
  c.table(rows).forEach(out);
  if (!result.zeroWinRate) {
    const side = Math.abs(result.winRate - THREE_X_WIN_RATE) < 0.05 ? "That is your win rate, so 3x happens to fit." : result.winRate < THREE_X_WIN_RATE ? "Yours is below that, so you need more than 3x." : "Yours is above that, so you need less than 3x.";
    out(`The coverage you need is 1 divided by your win rate. The "3x" rule of thumb is only right at a 33.3% win rate. ${side}`);
  }

  if (result.late.total.deals > 0) {
    out("");
    out(`Cannot close in time: ${c.plural(result.late.total.deals, "deal", "deals")}, ${money(round2(result.late.total.amount))}. Left out of usable pipeline.`);
    if (result.late.afterEnd.deals > 0) out(`  ${LATE.afterEnd}: ${c.plural(result.late.afterEnd.deals, "deal", "deals")}, ${money(round2(result.late.afterEnd.amount))}`);
    if (result.late.tooNew.deals > 0) out(`  Created so recently that a ${c.count(result.cycleDays)} day cycle runs past the end: ${c.plural(result.late.tooNew.deals, "deal", "deals")}, ${money(round2(result.late.tooNew.amount))}`);
  }

  if (hasStage && result.stages.length > 0) {
    out("");
    const stageRows = [["Stage", "Deals", "Open pipeline", "Usable pipeline", "Win rate", "Weighted"]];
    result.stages.forEach((stage) => stageRows.push([c.show(stage.stage, 40), c.count(stage.deals), money(round2(stage.amount)), money(round2(stage.usableAmount)), rateText(stage.winRate), money(round2(stage.weighted))]));
    c.table(stageRows, [1, 2, 3, 4, 5]).forEach(out);
  }

  if (result.owners.length > 0) {
    out("");
    out("What is still to close is split evenly across the owners in the file. Coverage is usable pipeline divided by that share.");
    const ownerRows = [["Owner", "Deals", "Open pipeline", "Usable pipeline", "Weighted", "Still to close", "Coverage", "Expected gap"]];
    result.owners.forEach((owner) =>
      ownerRows.push([
        owner.lumped === undefined ? c.show(owner.owner, 40) : `${OTHER_OWNERS} (${c.count(owner.lumped)})`,
        c.count(owner.deals),
        money(round2(owner.amount)),
        money(round2(owner.usableAmount)),
        money(round2(owner.weighted)),
        money(round2(owner.stillToClose)),
        ratio(owner.coverage),
        money(round2(owner.expectedGap)),
      ]),
    );
    c.table(ownerRows, [1, 2, 3, 4, 5, 6, 7]).forEach(out);
  }

  if (result.flags.total > 0) {
    const flags = result.flags;
    const parts = [
      flags.pastClose.deals > 0 ? `${c.count(flags.pastClose.deals)} with a close date that has passed` : "",
      flags.noCloseDate.deals > 0 ? `${c.count(flags.noCloseDate.deals)} with no close date` : "",
      flags.noAmount.deals > 0 ? `${c.count(flags.noAmount.deals)} with no amount` : "",
    ].filter(Boolean);
    out("");
    out(`Deals to check: ${c.count(flags.total)} (${parts.join(", ")}). They stay in usable pipeline. A deal with no amount counts as zero.`);
    if (limit > 0) {
      const listed = result.flagged.slice(0, limit).map((deal) => [`row ${c.count(deal.row)}`, problemText(deal), [deal.name, deal.stage, deal.owner].filter((text) => text !== "" && text !== NO_STAGE && text !== NO_OWNER).map((text) => c.show(text, 40)).join(" | ")]);
      c.table(listed, [], "  ").forEach(out);
      if (result.flagged.length > limit) out(`  ...and ${c.plural(result.flagged.length - limit, "more deal", "more deals")}. Use --limit or --out to see them all.`);
    }
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.deals.length, "deal", "deals")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, verdict, stageRateList, readAmount, readDay, dayOrder, isClosed, COLUMNS };
if (require.main === module) c.main(run);
