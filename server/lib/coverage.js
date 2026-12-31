// Works out pipeline coverage from a table of open deals and a few numbers:
// what is left to close, the coverage the team has and the coverage its own
// win rate calls for, the pipeline that cannot close in time, the weighted
// pipeline, and how many new deals are needed and by when.
// The same math as the Pipeline Coverage Calculator, by the same author.
// Pure logic: it takes parsed rows and options and returns a result.
"use strict";

const c = require("./common.js");

const MAX_MONEY = 1e12;
const MAX_DAYS = 3660;
const MAX_STAGE_RATES = 30;
const NO_STAGE = "(no stage)";
// The most records to check that are kept by row. The counts cover all of them.
const MAX_FLAGGED = 50;

const NOTE = "The coverage needed is 1 divided by your own win rate, not a rule of thumb. A deal cannot close in time when its close date is after the period ends, or when it was created so recently that an average cycle runs past the end.";

// Whole header names, best first. A header must equal one of these.
const COLUMNS = [
  { key: "amount", argument: "amount_column", label: "amount", names: ["amount", "deal amount", "opportunity amount", "deal value", "value", "deal size", "acv", "arr", "tcv"] },
  { key: "stage", argument: "stage_column", label: "stage", names: ["stage", "stage name", "deal stage", "opportunity stage", "sales stage", "pipeline stage"] },
  { key: "closeDate", argument: "close_date_column", label: "close date", names: ["close date", "expected close date", "closing date", "expected close"] },
  { key: "created", argument: "created_column", label: "created", names: ["created date", "created", "created at", "create date", "date created", "created on", "open date", "opened"] },
];

// The records worth a second look, in the order they are reported.
const FLAGS = [
  { key: "pastClose", label: "Close date before the as-of date" },
  { key: "noAmount", label: "No amount" },
  { key: "noCloseDate", label: "No close date" },
];

// A stage with one of these whole words anywhere in it is a closed deal, not
// open pipeline: "Closed Won", "7 - Closed Lost", "Deal Won", "Won - verbal".
const CLOSED_STAGE = /\b(closed|won|lost)\b/i;

function isClosed(stage, closedList) {
  const text = stage.trim().toLowerCase();
  if (closedList) return closedList.includes(text);
  return CLOSED_STAGE.test(text);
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

function dateOption(value, argument) {
  if (value === undefined) throw new c.UsageError(`The ${argument} argument is required. There is no default, so the same file and arguments always give the same answer.`);
  const text = String(value).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? c.parseDate(text) : null;
  if (!date) throw new c.UsageError(`${argument} must be a real date written as YYYY-MM-DD, such as 2026-03-09.`);
  return { text, day: c.dayNumber(date) };
}

function numberOption(value, argument, low, high, lowIsAllowed) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < low || value > high || (!lowIsAllowed && value === low)) {
    throw new c.UsageError(`${argument} must be a number ${lowIsAllowed ? "from" : "above"} ${c.count(low)} ${lowIsAllowed ? "to" : "and at most"} ${c.count(high)}.`);
  }
  return value;
}

// Reads stage win rates written as "Stage=percent", such as "Proposal=25".
// The name is everything before the last equals sign. Returns a Map from
// the stage name in lower case to { stage, rate }.
function stageRates(given) {
  const map = new Map();
  if (given === undefined) return map;
  if (!Array.isArray(given) || given.length > MAX_STAGE_RATES) throw new c.UsageError(`stage_rates can hold at most ${MAX_STAGE_RATES} items.`);
  given.forEach((item, index) => {
    const text = String(item);
    const at = text.lastIndexOf("=");
    const name = at === -1 ? "" : text.slice(0, at).trim();
    const rate = at === -1 ? null : c.parseNumber(text.slice(at + 1));
    if (name === "" || rate === null || rate < 0 || rate > 100) throw new c.UsageError(`stage_rates item ${index + 1} must be a stage, an equals sign and a percent from 0 to 100, such as Proposal=25.`);
    const key = name.toLowerCase();
    if (map.has(key)) throw new c.UsageError(`stage_rates names the stage "${c.show(name, 40)}" twice.`);
    map.set(key, { stage: name, rate });
  });
  return map;
}

const tally = () => ({ deals: 0, amount: 0 });
function add(to, amount) {
  to.deals++;
  to.amount += amount;
}

// table: { headers, rows }.
// options: { target, closedWon, winRate, cycleDays, asOf, periodEnd,
//            averageDeal, stageRates: [text], closedStages: [text], dayFirst,
//            columns: { amount, stage, closeDate, created } }
// winRate and each stage rate are percents from 0 to 100. asOf and
// periodEnd are required: nothing here reads the clock.
function analyse(table, options) {
  const headers = table.headers;
  const wanted = options.columns || {};
  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = c.chooseColumn(headers, wanted[column.key], column.names, column.argument)));
  if (columns.amount === -1) throw new c.UsageError(`Could not tell which column holds the amount. ${c.columnList(headers)} Name it with amount_column.`);

  const target = numberOption(options.target, "target", 0, MAX_MONEY, false);
  const closedWon = options.closedWon === undefined ? 0 : numberOption(options.closedWon, "closed_won", 0, MAX_MONEY, true);
  const winRate = numberOption(options.winRate, "win_rate", 0, 100, true);
  // Part of a day in the cycle counts as a whole day.
  const cycleDays = Math.ceil(numberOption(options.cycleDays, "cycle_days", 0, MAX_DAYS, true));
  const averageDeal = options.averageDeal === undefined ? null : numberOption(options.averageDeal, "average_deal", 0, MAX_MONEY, false);
  const asOf = dateOption(options.asOf, "as_of");
  const periodEnd = dateOption(options.periodEnd, "period_end");
  const daysLeft = periodEnd.day - asOf.day;
  if (daysLeft < 0) throw new c.UsageError("period_end is before as_of. Give the last day of the period you are measuring.");
  if (daysLeft > MAX_DAYS) throw new c.UsageError(`period_end can be at most ${c.count(MAX_DAYS)} days after as_of.`);

  let closedList = null;
  if (options.closedStages !== undefined) {
    closedList = options.closedStages.map((name) => String(name).trim().toLowerCase()).filter((name) => name !== "");
    if (closedList.length === 0) throw new c.UsageError("closed_stages needs at least one stage name.");
    if (columns.stage === -1) throw new c.UsageError("closed_stages needs a stage column. Name it with stage_column.");
  }
  const typedRates = stageRates(options.stageRates);
  if (typedRates.size > 0 && columns.stage === -1) throw new c.UsageError("stage_rates needs a stage column. Name it with stage_column.");

  const cell = (row, key) => (columns[key] === -1 ? "" : row[columns[key]].trim());
  // The order of day and month is the caller's when given. Otherwise it is
  // worked out from every date in the file.
  let order = { dayFirst: Boolean(options.dayFirst), settled: true };
  const orderGiven = options.dayFirst !== undefined;
  if (!orderGiven) {
    const dates = [];
    table.rows.forEach((row) => ["closeDate", "created"].forEach((key) => columns[key] !== -1 && dates.push(row[columns[key]])));
    order = dayOrder(dates);
  }
  // A blank date is null. A date that cannot be read is undefined.
  const dayOf = (text) => {
    if (text === "") return null;
    const day = readDay(text, order.dayFirst);
    return day === null ? undefined : day;
  };

  const stageMap = new Map();
  const stages = [];
  const late = { afterEnd: tally(), tooNew: tally(), total: tally() };
  const flags = { pastClose: tally(), noAmount: tally(), noCloseDate: tally(), deals: 0, rows: [] };
  const skipped = { amount: 0, closeDate: 0, created: 0 };
  let closedLeftOut = 0;
  let deals = 0;
  let open = 0;
  let usable = 0;

  table.rows.forEach((row, index) => {
    const stageText = cell(row, "stage");
    if (columns.stage !== -1 && isClosed(stageText, closedList)) {
      closedLeftOut++;
      return;
    }
    const amountText = cell(row, "amount");
    const amount = amountText === "" ? null : readAmount(amountText);
    if (amountText !== "" && amount === null) {
      skipped.amount++;
      return;
    }
    const closeDay = dayOf(cell(row, "closeDate"));
    if (closeDay === undefined) {
      skipped.closeDate++;
      return;
    }
    const createdDay = dayOf(cell(row, "created"));
    if (createdDay === undefined) {
      skipped.created++;
      return;
    }
    const value = amount === null ? 0 : amount;
    deals++;
    open += value;

    // Cannot close in time: the close date is after the period ends, or the
    // deal is so new that an average cycle runs past the end.
    let lateFor = null;
    if (closeDay !== null && closeDay > periodEnd.day) lateFor = "afterEnd";
    else if (createdDay !== null && createdDay + cycleDays > periodEnd.day) lateFor = "tooNew";
    if (lateFor) {
      add(late[lateFor], value);
      add(late.total, value);
    }

    const stageName = stageText === "" ? NO_STAGE : stageText;
    const stageKey = stageName.toLowerCase();
    let stage = stageMap.get(stageKey);
    if (!stage) {
      const typed = typedRates.get(stageKey);
      stage = { stage: stageName, deals: 0, amount: 0, usableDeals: 0, usableAmount: 0, rate: typed ? typed.rate : winRate, rateIsOwn: Boolean(typed), weighted: 0 };
      stageMap.set(stageKey, stage);
      stages.push(stage);
    }
    stage.deals++;
    stage.amount += value;
    if (!lateFor) {
      usable += value;
      stage.usableDeals++;
      stage.usableAmount += value;
      stage.weighted += (value * stage.rate) / 100;
    }

    const reasons = [];
    if (closeDay !== null && closeDay < asOf.day) {
      reasons.push("pastClose");
      add(flags.pastClose, value);
    }
    if (amount === null || amount === 0) {
      reasons.push("noAmount");
      add(flags.noAmount, 0);
    }
    if (columns.closeDate !== -1 && closeDay === null) {
      reasons.push("noCloseDate");
      add(flags.noCloseDate, value);
    }
    if (reasons.length > 0) {
      flags.deals++;
      if (flags.rows.length < MAX_FLAGGED) flags.rows.push({ row: c.rowNumber(table, index), stage: stageName, amount, closeDate: closeDay === null ? null : c.isoDay(closeDay * c.DAY), reasons });
    }
  });

  // The weighted total is the sum over the stages, of deals that can close in time.
  const weighted = stages.reduce((sum, stage) => sum + stage.weighted, 0);
  const rate = winRate / 100;
  const remaining = Math.max(0, target - closedWon);
  const landing = closedWon + weighted;
  const shortfall = Math.max(0, target - landing);
  // New pipeline closes at the overall win rate, so the amount to create is
  // the shortfall divided by it.
  let newPipeline = null;
  let newDeals = null;
  if (shortfall === 0) {
    newPipeline = 0;
    newDeals = 0;
  } else if (rate > 0) {
    newPipeline = shortfall / rate;
    if (averageDeal !== null) newDeals = Math.ceil(newPipeline / averageDeal - 1e-9);
  }
  // The last day a deal can be created and still close in the period.
  const createByDay = periodEnd.day - cycleDays;

  return {
    columns,
    dayFirst: order.dayFirst,
    dayFirstGiven: orderGiven,
    datesSettled: order.settled,
    rows: table.rows.length,
    deals,
    closedLeftOut,
    closedList,
    skipped,
    target,
    closedWon,
    winRate,
    cycleDays,
    averageDeal,
    asOf: asOf.text,
    periodEnd: periodEnd.text,
    daysLeft,
    met: closedWon >= target,
    over: Math.max(0, closedWon - target),
    remaining,
    open,
    usable,
    weighted,
    late,
    coverage: remaining > 0 ? open / remaining : null,
    usableCoverage: remaining > 0 ? usable / remaining : null,
    neededCoverage: rate > 0 ? 1 / rate : null,
    landing,
    shortfall,
    surplus: Math.max(0, landing - target),
    newPipeline,
    newDeals,
    createBy: c.isoDay(createByDay * c.DAY),
    createByPassed: createByDay < asOf.day,
    daysToCreate: createByDay - asOf.day,
    stages,
    ratesNotInFile: Array.from(typedRates.entries())
      .filter(([key]) => !stageMap.has(key))
      .map(([, entry]) => entry.stage),
    flags,
  };
}

const STAGE_CAP = 20;
const times = (number) => (number === null ? "n/a" : number.toFixed(2) + "x");
const percentText = (number) => c.count(number) + "%";

// Turns a result into { lines, data }. shown: the file name, already cleaned.
// limit: records to check that are listed by row.
function report(shown, table, result, limit) {
  const headers = table.headers;
  const lines = [];
  const out = (line) => lines.push(line);
  const used = COLUMNS.filter((column) => result.columns[column.key] !== -1).map((column) => `${c.show(headers[result.columns[column.key]], 40)} (${column.label})`);
  const skippedTotal = result.skipped.amount + result.skipped.closeDate + result.skipped.created;
  const hasStage = result.columns.stage !== -1;

  out(`File: ${shown}`);
  out(`Rows: ${c.count(result.rows)} (${c.plural(result.deals, "open deal", "open deals")} counted, ${c.count(result.closedLeftOut)} closed and left out, ${c.count(skippedTotal)} left out as unreadable)`);
  out(`Columns used: ${used.join(", ")}`);
  out(`As of ${result.asOf}, with ${c.plural(result.daysLeft, "day", "days")} left to ${result.periodEnd}. Win rate ${percentText(result.winRate)}, cycle ${c.plural(result.cycleDays, "day", "days")}.`);
  if (result.dayFirst && !result.dayFirstGiven) out("Dates such as 25/03/2027 were read day first, because a first number in the file is above 12 and no second number is. Give day_first to set the order yourself.");
  if (!result.datesSettled) out("Dates such as 03/04/2027 were read month first. No date in the file shows which number is the day. Give day_first to set the order yourself.");
  out(NOTE);
  out("");
  const figures = [
    ["Target", c.count(result.target), ""],
    ["Closed won", c.count(result.closedWon), ""],
    ["Left to close, the gap", c.count(result.remaining), ""],
    ["Open pipeline", c.count(result.open), c.plural(result.deals, "deal", "deals")],
    ["Cannot close in time", c.count(result.late.total.amount), c.plural(result.late.total.deals, "deal", "deals")],
    ["Pipeline that can close in time", c.count(result.usable), c.plural(result.deals - result.late.total.deals, "deal", "deals")],
    ["Weighted pipeline", c.count(result.weighted), hasStage ? "each stage at its win rate" : `at the ${percentText(result.winRate)} win rate`],
    ["Expected landing", c.count(result.landing), "closed won plus weighted pipeline"],
    [result.shortfall > 0 || result.surplus === 0 ? "Expected shortfall" : "Expected surplus", c.count(result.shortfall > 0 ? result.shortfall : result.surplus), ""],
  ];
  c.table(figures, [1]).forEach(out);
  out("");
  if (result.met) out(`The target is already met${result.over > 0 ? `, by ${c.count(result.over)}` : ""}. There is nothing left to cover.`);
  else out(`Coverage you have: ${times(result.coverage)} of what is left to close, and ${times(result.usableCoverage)} counting only pipeline that can close in time.`);
  if (result.neededCoverage === null) out("Coverage you need: cannot be worked out at a 0% win rate.");
  else out(`Coverage you need: ${times(result.neededCoverage)}, which is 1 divided by the ${percentText(result.winRate)} win rate.`);
  if (result.shortfall === 0) out("New deals needed: 0. The weighted pipeline covers the target.");
  else if (result.newPipeline === null) out("New pipeline needed: cannot be worked out at a 0% win rate.");
  else {
    out(`New pipeline needed: ${c.count(result.newPipeline)}, the shortfall divided by the win rate.`);
    if (result.newDeals === null) out("New deals needed: give average_deal to turn that amount into a count of deals.");
    else out(`New deals needed: ${c.count(result.newDeals)}, at an average deal of ${c.count(result.averageDeal)}.`);
  }
  const when = result.createByPassed ? `${c.plural(-result.daysToCreate, "day", "days")} before the as-of date, so a deal created now is too late at this cycle` : `${c.plural(result.daysToCreate, "day", "days")} after the as-of date`;
  out(`Last create date: ${result.createBy}, ${when}. It is the period end less the ${c.count(result.cycleDays)} day cycle.`);

  out("");
  out(`Cannot close in time: ${c.plural(result.late.total.deals, "deal", "deals")}, ${c.count(result.late.total.amount)}`);
  const lateLine = (label, entry, key, missing) => out(`  ${label}: ${result.columns[key] === -1 ? `not checked, because the file has no ${missing} column` : `${c.plural(entry.deals, "deal", "deals")}, ${c.count(entry.amount)}`}`);
  lateLine("Close date after the period ends", result.late.afterEnd, "closeDate", "close date");
  lateLine("Created too recently for the cycle", result.late.tooNew, "created", "created date");

  const stages = result.stages.slice(0, STAGE_CAP);
  if (hasStage && stages.length > 0) {
    out("");
    const stageRows = [["Stage", "Deals", "Amount", "Can close in time", "Win rate", "Weighted"]];
    stages.forEach((stage) => stageRows.push([c.show(stage.stage, 40), c.count(stage.deals), c.count(stage.amount), c.count(stage.usableAmount), percentText(stage.rate) + (stage.rateIsOwn ? "" : " (overall)"), c.count(stage.weighted)]));
    c.table(stageRows, [1, 2, 3, 4, 5]).forEach(out);
    if (result.stages.length > stages.length) out(`Capped: ${c.plural(result.stages.length - stages.length, "more stage is", "more stages are")} not shown. The totals count them.`);
  }
  const strangers = result.ratesNotInFile.slice(0, STAGE_CAP);
  if (strangers.length > 0) out(`stage_rates names ${c.plural(result.ratesNotInFile.length, "stage that is", "stages that are")} not among the open deals: ${strangers.map((name) => c.show(name, 40)).join(", ")}${result.ratesNotInFile.length > strangers.length ? ", and more" : ""}.`);

  const rows = result.flags.rows.slice(0, limit);
  out("");
  out(`Records to check: ${c.plural(result.flags.deals, "deal", "deals")}`);
  FLAGS.forEach((flag) => {
    const entry = result.flags[flag.key];
    if (entry.deals > 0) out(`  ${flag.label}: ${c.plural(entry.deals, "deal", "deals")}${flag.key === "noAmount" ? "" : `, ${c.count(entry.amount)}`}`);
  });
  const labels = new Map(FLAGS.map((flag) => [flag.key, flag.label]));
  rows.forEach((entry) => {
    const parts = [hasStage ? c.show(entry.stage, 30) : "", entry.amount === null ? "no amount" : c.count(entry.amount), entry.closeDate === null ? "" : `close ${entry.closeDate}`].filter((part) => part !== "");
    out(`  row ${String(entry.row).padEnd(6)} ${parts.join(" | ")}`);
    out(`             ${entry.reasons.map((reason) => labels.get(reason)).join("; ")}`);
  });
  if (result.flags.deals > rows.length) out(`Capped: ${c.plural(result.flags.deals - rows.length, "more record is", "more records are")} not shown.`);
  if (skippedTotal > 0) out(`Left out as unreadable: ${c.count(result.skipped.amount)} by the amount, ${c.count(result.skipped.closeDate)} by the close date, ${c.count(result.skipped.created)} by the created date.`);

  const columns = {};
  COLUMNS.forEach((column) => (columns[column.key] = result.columns[column.key] === -1 ? null : headers[result.columns[column.key]]));
  const money = (entry) => ({ deals: entry.deals, amount: c.round2(entry.amount) });
  const data = {
    file: shown,
    columns,
    rows: result.rows,
    openDeals: result.deals,
    closedLeftOut: result.closedLeftOut,
    leftOutAsUnreadable: { rows: skippedTotal, amount: result.skipped.amount, closeDate: result.skipped.closeDate, created: result.skipped.created },
    asOf: result.asOf,
    periodEnd: result.periodEnd,
    daysLeft: result.daysLeft,
    datesReadDayFirst: result.dayFirst,
    dateOrderSettled: result.datesSettled,
    target: result.target,
    closedWon: result.closedWon,
    winRatePercent: result.winRate,
    cycleDays: result.cycleDays,
    averageDeal: result.averageDeal,
    targetMet: result.met,
    gap: c.round2(result.remaining),
    openPipeline: c.round2(result.open),
    cannotCloseInTime: { deals: result.late.total.deals, amount: c.round2(result.late.total.amount), closeDateAfterPeriod: money(result.late.afterEnd), createdTooRecently: money(result.late.tooNew) },
    usablePipeline: c.round2(result.usable),
    weightedPipeline: c.round2(result.weighted),
    coverageHave: c.round2(result.coverage),
    usableCoverageHave: c.round2(result.usableCoverage),
    coverageNeeded: c.round2(result.neededCoverage),
    expectedLanding: c.round2(result.landing),
    expectedShortfall: c.round2(result.shortfall),
    expectedSurplus: c.round2(result.surplus),
    newPipelineNeeded: c.round2(result.newPipeline),
    newDealsNeeded: result.newDeals,
    lastCreateDate: result.createBy,
    lastCreateDatePassed: result.createByPassed,
    daysToLastCreateDate: result.daysToCreate,
    stages: stages.map((stage) => ({ stage: stage.stage, deals: stage.deals, amount: c.round2(stage.amount), canCloseInTime: c.round2(stage.usableAmount), winRatePercent: stage.rate, rateIsOwn: stage.rateIsOwn, weighted: c.round2(stage.weighted) })),
    stagesNotShown: result.stages.length - stages.length,
    stageRatesNotInFile: strangers,
    recordsToCheck: {
      deals: result.flags.deals,
      closeDateBeforeAsOf: money(result.flags.pastClose),
      noAmount: result.flags.noAmount.deals,
      noCloseDate: money(result.flags.noCloseDate),
      rows: rows.map((entry) => ({ row: entry.row, stage: entry.stage, amount: entry.amount, closeDate: entry.closeDate, reasons: entry.reasons.map((reason) => labels.get(reason)) })),
      rowsNotShown: result.flags.deals - rows.length,
    },
  };
  return { lines, data };
}

module.exports = { analyse, report, stageRates, isClosed, readAmount, readDay, dayOrder, COLUMNS, NOTE, MAX_MONEY, MAX_DAYS, MAX_STAGE_RATES, MAX_FLAGGED };
