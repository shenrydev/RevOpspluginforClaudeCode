#!/usr/bin/env node
// Measures how long leads waited for a first response, from a CSV export.
// Reads one file, prints a report, and writes only where --out says.
"use strict";

const c = require("./common.js");

const SPEC = {
  values: {
    "--created": "created",
    "--responded": "responded",
    "--minutes": "minutes",
    "--by": "by",
    "--target": "target",
    "--business-hours": "businessHours",
    "--limit": "limit",
    "--out": "out",
  },
  flags: { "--weekdays": "weekdays", "--day-first": "dayFirst", "--json": "json", "--force": "force", "--help": "help", "-h": "help" },
  repeat: ["by"],
};

const HELP = `response-times.js: measure how long leads waited for a first response.

Usage:
  node response-times.js <leads.csv> [options]

It needs a created time and a first response time for each lead, or one
column that already holds the response time in minutes.

Options:
  --created <column>       When the lead arrived.
  --responded <column>     When someone first responded. Empty means never.
  --minutes <column>       Use a ready-made minutes column and skip the dates.
  --target <minutes>       The response time you are aiming for. Default 5.
  --by <column>            Break the numbers down by a column, such as Owner or
                           Source. Can be given up to 5 times.
  --business-hours <a-b>   Count only the hours from a to b, such as 9-17.
  --weekdays               Count only Monday to Friday.
  --day-first              Read 3/4/2026 as 3 April, not March 4.
  --limit <n>              Slowest and unanswered rows to print. Default 5.
  --out <file.csv>         Save every lead with its response minutes and status.
  --force                  Allow --out to replace a file that exists.
  --json                   Print the result as JSON.
  --help                   Show this text.

Columns are guessed from exact header names and printed. Name a column by its
header or its position (1 is the first column).

Dates are read as written, such as 2026-03-09 14:05 or 3/9/2026 2:05 PM. No
time zone is applied. A date that cannot be read is counted and left out.

The input file is never changed. Nothing is sent anywhere.
Exit codes: 0 done, 2 could not run.`;

const CREATED = ["created at", "created", "created date", "create date", "created time", "date created", "lead created", "lead created at", "submitted at", "received at"];
const RESPONDED = [
  "first response at",
  "first response",
  "first response date",
  "first responded at",
  "first reply at",
  "first reply",
  "first contacted at",
  "first contacted",
  "first touch at",
  "first touch",
  "first activity",
  "first activity date",
  "responded at",
];
const MINUTES = ["response minutes", "response time minutes", "minutes to first response", "minutes to respond", "time to first response minutes", "response time min"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const BLOCK_HOURS = 3;

// Working time from 1970 up to a moment, in milliseconds. The difference
// between two of these is the working time between two moments. It is worked
// out with whole weeks, so far-apart dates cost no more than close ones.
function workedUntil(ms, clock) {
  const dayLength = (clock.end - clock.start) * c.HOUR;
  const days = Math.floor(ms / c.DAY);
  const works = (day) => {
    const weekday = (day + 4) % 7; // 1 January 1970 was a Thursday. 0 is Sunday.
    return !clock.weekdays || (weekday >= 1 && weekday <= 5);
  };
  const weeks = Math.floor(days / 7);
  let workingDays = weeks * (clock.weekdays ? 5 : 7);
  for (let day = weeks * 7; day < days; day++) if (works(day)) workingDays++;
  let total = workingDays * dayLength;
  if (works(days)) {
    const intoDay = ms - days * c.DAY;
    total += Math.min(Math.max(intoDay - clock.start * c.HOUR, 0), dayLength);
  }
  return total;
}

function parseClock(options) {
  let start = 0;
  let end = 24;
  if (options.businessHours !== undefined) {
    const found = /^(\d{1,2})-(\d{1,2})$/.exec(String(options.businessHours).trim());
    if (!found || Number(found[1]) >= Number(found[2]) || Number(found[2]) > 24) {
      throw new c.UsageError("--business-hours must be two whole hours on a 24 hour clock, start before end, such as 9-17.");
    }
    start = Number(found[1]);
    end = Number(found[2]);
  }
  const limited = options.businessHours !== undefined || Boolean(options.weekdays);
  return { start, end, weekdays: Boolean(options.weekdays), limited };
}

function clockText(clock) {
  if (!clock.limited) return "every hour of every day";
  return `${clock.start}:00 to ${clock.end}:00, ${clock.weekdays ? "Monday to Friday" : "every day"}. Time outside that is not counted.`;
}

// Minutes as short readable text.
function duration(minutes) {
  if (minutes === null) return "n/a";
  if (minutes < 10) return `${Number(minutes.toFixed(1))} min`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const whole = Math.round(minutes);
  if (whole < 24 * 60) return `${Math.floor(whole / 60)} h ${whole % 60} min`;
  return `${Math.floor(whole / 1440)} d ${Math.floor((whole % 1440) / 60)} h`;
}

function summarize(leads, target) {
  const times = leads
    .filter((lead) => lead.minutes !== null)
    .map((lead) => lead.minutes)
    .sort((a, b) => a - b);
  const within = times.filter((minutes) => minutes <= target).length;
  return {
    leads: leads.length,
    answered: times.length,
    never: leads.length - times.length,
    medianMinutes: c.median(times),
    p90Minutes: c.percentile(times, 0.9),
    withinTarget: within,
    withinTargetShare: leads.length > 0 ? within / leads.length : null,
  };
}

function groupBy(leads, keyOf, target) {
  const groups = new Map();
  leads.forEach((lead) => {
    const key = keyOf(lead);
    if (key === null) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(lead);
  });
  return Array.from(groups, ([value, list]) => Object.assign({ value }, summarize(list, target)));
}

function analyse(table, options) {
  const headers = table.headers;
  const target = options.target === undefined ? 5 : c.parseNumber(options.target);
  if (target === null || target <= 0 || target > 1000000) throw new c.UsageError("--target must be a number of minutes above 0, such as 5.");
  const clock = parseClock(options);

  let minutesColumn = c.chooseColumn(headers, options.minutes, [], "--minutes");
  let createdColumn = c.chooseColumn(headers, options.created, CREATED, "--created");
  let respondedColumn = c.chooseColumn(headers, options.responded, RESPONDED, "--responded");
  if (options.minutes !== undefined && options.responded !== undefined) throw new c.UsageError("Use --responded or --minutes, not both.");
  // A ready-made minutes column is guessed only when there is no pair of dates to use.
  if (options.minutes === undefined && (createdColumn === -1 || respondedColumn === -1)) minutesColumn = c.guessColumn(headers, MINUTES);
  const useMinutes = minutesColumn !== -1;
  if (useMinutes) respondedColumn = -1;
  if (!useMinutes && (createdColumn === -1 || respondedColumn === -1)) {
    const missing = [createdColumn === -1 ? "a created time (--created)" : "", respondedColumn === -1 ? "a first response time (--responded)" : ""].filter(Boolean).join(" and ");
    throw new c.UsageError(`Could not tell which column holds ${missing}. ${c.columnList(headers)} Or name a ready-made minutes column with --minutes.`);
  }
  if (useMinutes && clock.limited) throw new c.UsageError("--business-hours and --weekdays need a created time and a response time. They cannot be used with a minutes column.");

  const byOptions = options.by || [];
  if (byOptions.length > 5) throw new c.UsageError("--by can be given up to 5 times.");
  const byColumns = byOptions.map((wanted) => c.chooseColumn(headers, wanted, [], "--by")).filter((index) => index !== -1);

  const leads = [];
  const skipped = { created: 0, responded: 0, minutes: 0, mixedZone: 0, backwards: 0 };
  const statuses = [];
  let dateOnly = 0;

  table.rows.forEach((row, index) => {
    const lead = { row: c.rowNumber(table, index), cells: row, created: null, minutes: null };
    let problem = null;
    if (createdColumn !== -1) {
      const text = row[createdColumn].trim();
      lead.created = c.parseDate(text, options.dayFirst);
      if (!lead.created && !(useMinutes && text === "")) problem = "created";
    }
    if (!problem && useMinutes) {
      const text = row[minutesColumn].trim();
      if (text !== "") {
        const minutes = c.parseNumber(text);
        if (minutes === null || minutes < 0) problem = "minutes";
        else lead.minutes = minutes;
      }
    } else if (!problem) {
      const text = row[respondedColumn].trim();
      if (text !== "") {
        const responded = c.parseDate(text, options.dayFirst);
        if (!responded) problem = "responded";
        else if ((responded.offset === null) !== (lead.created.offset === null)) problem = "mixedZone";
        else {
          // When both carry an offset, move the response onto the created
          // time's clock so the gap is right. Nothing else is shifted.
          const shift = responded.offset === null ? 0 : (lead.created.offset - responded.offset) * c.MINUTE;
          const respondedMs = responded.ms + shift;
          if (respondedMs < lead.created.ms) problem = "backwards";
          else {
            const elapsed = clock.limited ? workedUntil(respondedMs, clock) - workedUntil(lead.created.ms, clock) : respondedMs - lead.created.ms;
            lead.minutes = elapsed / c.MINUTE;
            if (!responded.hasTime || !lead.created.hasTime) dateOnly++;
          }
        }
      }
    }
    if (problem) {
      skipped[problem]++;
      statuses.push({ minutes: "", status: "Could not read" });
      return;
    }
    leads.push(lead);
    statuses.push({
      minutes: lead.minutes === null ? "" : String(Number(lead.minutes.toFixed(2))),
      status: lead.minutes === null ? "Never answered" : lead.minutes <= target ? "Answered within target" : "Answered after target",
    });
  });

  const overall = summarize(leads, target);
  const breakdowns = byColumns.map((column) => ({
    column: headers[column],
    groups: groupBy(leads, (lead) => lead.cells[column].trim() || "(empty)", target).sort((a, b) => b.leads - a.leads || c.byText(String(a.value), String(b.value))),
  }));
  const withTime = leads.filter((lead) => lead.created && lead.created.hasTime);
  const dated = leads.filter((lead) => lead.created);
  const weekday = (lead) => (Math.floor(lead.created.ms / c.DAY) + 4) % 7;
  const byDay = groupBy(dated, weekday, target).sort((a, b) => ((a.value + 6) % 7) - ((b.value + 6) % 7));
  byDay.forEach((group) => (group.value = DAYS[group.value]));
  const block = (lead) => Math.floor(new Date(lead.created.ms).getUTCHours() / BLOCK_HOURS);
  const two = (number) => String(number).padStart(2, "0");
  const byHour = groupBy(withTime, block, target).sort((a, b) => a.value - b.value);
  byHour.forEach((group) => (group.value = `${two(group.value * BLOCK_HOURS)}:00 to ${two(group.value * BLOCK_HOURS + BLOCK_HOURS - 1)}:59`));

  const slowest = leads
    .filter((lead) => lead.minutes !== null)
    .sort((a, b) => b.minutes - a.minutes || a.row - b.row);
  const never = leads.filter((lead) => lead.minutes === null);
  if (createdColumn !== -1) never.sort((a, b) => (a.created ? a.created.ms : 0) - (b.created ? b.created.ms : 0) || a.row - b.row);
  return {
    target,
    clock,
    columns: { created: createdColumn, responded: respondedColumn, minutes: minutesColumn, by: byColumns },
    rows: table.rows.length,
    skipped,
    skippedTotal: Object.values(skipped).reduce((sum, value) => sum + value, 0),
    dateOnly,
    overall,
    breakdowns,
    byDay,
    byHour,
    slowest,
    never,
    statuses,
  };
}

function groupTable(title, groups, target, limit) {
  const rows = [[title, "Leads", "Answered", "Never", "Median", `Within ${target} min`]];
  groups.slice(0, limit).forEach((group) =>
    rows.push([c.show(group.value, 30), c.count(group.leads), c.count(group.answered), c.count(group.never), duration(group.medianMinutes), `${c.count(group.withinTarget)} (${c.percent(group.withinTarget, group.leads)})`]),
  );
  const lines = c.table(rows, [1, 2, 3, 4, 5]);
  if (groups.length > limit) lines.push(`...and ${c.plural(groups.length - limit, "more value", "more values")}.`);
  return lines;
}

function body(file, options, session) {
  const limit = options.limit === undefined ? 5 : c.wholeNumber(options.limit, "--limit", 0, 100000);
  const table = c.loadTable(file, session);
  c.checkOutput(options.out, session, options);
  const result = analyse(table, options);
  const headers = table.headers;
  const columns = result.columns;
  const target = result.target;

  if (options.out !== undefined) {
    const rows = [["Row"].concat(headers, ["Response minutes", "Status"])];
    table.rows.forEach((row, index) => rows.push([c.rowNumber(table, index)].concat(row, [result.statuses[index].minutes, result.statuses[index].status])));
    c.saveCsv(options.out, rows, session, options);
  }

  const publicGroup = (group) => group;
  if (options.json) {
    const lite = (lead) => ({ row: lead.row, minutes: lead.minutes === null ? null : Number(lead.minutes.toFixed(2)) });
    session.out(
      c.toJson({
        file,
        targetMinutes: target,
        clock: { startHour: result.clock.start, endHour: result.clock.end, weekdaysOnly: result.clock.weekdays },
        columns: {
          created: columns.created === -1 ? null : headers[columns.created],
          responded: columns.responded === -1 ? null : headers[columns.responded],
          minutes: columns.minutes === -1 ? null : headers[columns.minutes],
        },
        rows: result.rows,
        couldNotRead: result.skipped,
        dateOnlyRows: result.dateOnly,
        overall: result.overall,
        by: result.breakdowns.map((breakdown) => ({ column: breakdown.column, groups: breakdown.groups.map(publicGroup) })),
        byDayOfArrival: result.byDay,
        byHourOfArrival: result.byHour,
        slowest: result.slowest.slice(0, limit).map(lite),
        neverAnswered: result.never.slice(0, limit).map(lite),
        saved: options.out === undefined ? null : options.out,
      }),
    );
    return;
  }

  const out = session.out;
  const overall = result.overall;
  out(`File: ${c.show(file, 200)}`);
  out(`Leads: ${c.count(result.rows)}`);
  const used = [];
  if (columns.created !== -1) used.push(`${c.show(headers[columns.created], 40)} (created)`);
  if (columns.responded !== -1) used.push(`${c.show(headers[columns.responded], 40)} (first response)`);
  if (columns.minutes !== -1) used.push(`${c.show(headers[columns.minutes], 40)} (response minutes)`);
  out(`Columns used: ${used.join(", ")}`);
  if (columns.minutes === -1) {
    out(`Clock: ${clockText(result.clock)}`);
    out(`Dates: read as written, ${options.dayFirst ? "day" : "month"} first for dates like 3/4/2026. No time zone change.`);
  }
  if (result.skippedTotal > 0) {
    const skipped = result.skipped;
    const parts = [
      skipped.created > 0 ? `${c.count(skipped.created)} with a created time that could not be read` : "",
      skipped.responded > 0 ? `${c.count(skipped.responded)} with a response time that could not be read` : "",
      skipped.minutes > 0 ? `${c.count(skipped.minutes)} with minutes that are not a number` : "",
      skipped.mixedZone > 0 ? `${c.count(skipped.mixedZone)} where only one of the two times names a time zone` : "",
      skipped.backwards > 0 ? `${c.count(skipped.backwards)} where the response is before the lead was created` : "",
    ].filter(Boolean);
    out(`Left out: ${c.plural(result.skippedTotal, "row", "rows")} (${parts.join(", ")}). Every number below is for the other ${c.count(overall.leads)}.`);
  }
  if (result.dateOnly > 0) out(`Note: ${c.plural(result.dateOnly, "row has", "rows have")} a date with no time of day, read as midnight. Their minutes are rough.`);

  out("");
  out(`Answered: ${c.count(overall.answered)} of ${c.count(overall.leads)} (${c.percent(overall.answered, overall.leads)})`);
  out(`Never answered: ${c.count(overall.never)}`);
  out(`Median response: ${duration(overall.medianMinutes)}`);
  out(`90th percentile: ${duration(overall.p90Minutes)}`);
  out(`Within ${target} minutes: ${c.count(overall.withinTarget)} of ${c.count(overall.leads)} leads (${c.percent(overall.withinTarget, overall.leads)})`);
  out("Median and 90th percentile are for answered leads. The share within target counts every lead, answered or not.");

  result.breakdowns.forEach((breakdown) => {
    out("");
    groupTable(`By ${c.show(breakdown.column, 30)}`, breakdown.groups, target, 20).forEach(out);
  });
  if (result.byDay.length > 0) {
    out("");
    groupTable("By day of arrival", result.byDay, target, 7).forEach(out);
  }
  if (result.byHour.length > 0) {
    out("");
    groupTable("By hour of arrival", result.byHour, target, 24).forEach(out);
  }
  if (columns.created === -1) {
    out("");
    out("Not checked: day and hour of arrival. No created time column was found.");
  }

  const label = (lead) => {
    const parts = [];
    if (columns.created !== -1) parts.push(c.show(lead.cells[columns.created], 24));
    columns.by.forEach((column) => parts.push(c.show(lead.cells[column], 24) || "(empty)"));
    return parts.join(" | ");
  };
  if (limit > 0 && result.slowest.length > 0) {
    out("");
    out("Slowest answered leads");
    result.slowest.slice(0, limit).forEach((lead) => out(`  row ${String(lead.row).padEnd(6)} ${duration(lead.minutes).padEnd(11)} ${label(lead)}`.trimEnd()));
  }
  if (limit > 0 && result.never.length > 0) {
    out("");
    out(`Never answered${columns.created !== -1 ? " (oldest first)" : ""}`);
    result.never.slice(0, limit).forEach((lead) => out(`  row ${String(lead.row).padEnd(6)} ${label(lead)}`.trimEnd()));
    if (result.never.length > limit) out(`...and ${c.count(result.never.length - limit)} more. Use --limit or --out to see them all.`);
  }
  if (options.out !== undefined) {
    out("");
    out(`Saved ${c.plural(result.rows, "row", "rows")} to ${c.show(options.out, 200)}`);
  }
}

const run = c.runner(SPEC, HELP, body);
module.exports = { run, analyse, workedUntil, duration, summarize };
if (require.main === module) c.main(run);
