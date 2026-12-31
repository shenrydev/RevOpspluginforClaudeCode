// Proposes, for one file, which column each tool would use for each job,
// which other headers would fit the same job, and which tools the file
// does not fit and what is missing.
// It looks at the headers only. It runs no tool, reads no cell and changes
// nothing. Each guess comes from the same list of header names the tool
// itself uses, so what is proposed here is what the tool would pick.
"use strict";

const c = require("./common.js");
const pipeline = require("./pipeline.js");
const speed = require("./speed.js");
const score = require("./score.js");
const utm = require("./utm.js");
const dedupe = require("./dedupe.js");
const routing = require("./routing.js");
const forecast = require("./forecast.js");
const funnel = require("./funnel.js");
const cycle = require("./cycle.js");
const coverage = require("./coverage.js");
const commission = require("./commission-plan.js");
const diff = require("./export-diff.js");
const calendar = require("./renewal-calendar.js");

// The most other headers named beside a guess.
const ALTERNATIVES = 3;
const HEADER = 40;

const withArgument = (columns) => columns.map((column) => ({ key: column.key, argument: column.argument || `${column.key}_column`, label: column.label, names: column.names }));
const SIGNAL_LABELS = { name: "name", website: "website", email: "email", phone: "phone", firstName: "first name", lastName: "last name", company: "company", address: "street address", city: "city", postal: "postal code" };

// One entry for each tool that reads a table and uses named columns.
//   roles  the jobs a column can do, with the argument that names it
//   ways   the sets of jobs that are enough for the tool to run. The file
//          fits when every job of at least one set has a column.
//   note   something a person should know that the headers cannot show
const PLANS = [
  {
    tool: "pipeline_hygiene",
    roles: withArgument(pipeline.COLUMNS),
    ways: [["closeDate"], ["lastActivity"], ["nextStep"], ["amount"], ["owner"], ["stageDate"]],
    note: "Each check runs only when its column is found. A check with no column is reported as not checked.",
  },
  {
    tool: "speed_to_lead",
    roles: [
      { key: "created", argument: "created_column", label: "created", names: speed.CREATED },
      { key: "responded", argument: "responded_column", label: "first response", names: speed.RESPONDED },
      { key: "minutes", argument: "minutes_column", label: "response minutes", names: speed.MINUTES },
    ],
    ways: [["created", "responded"], ["minutes"]],
  },
  {
    tool: "score_accounts",
    roles: [{ key: "name", argument: "name_column", label: "name", names: score.NAME_COLUMNS }],
    ways: null,
    note: "The columns it scores are named in the rubric file, which was not read here. It fits when the file has every column the rubric names.",
  },
  { tool: "audit_utms", roles: [{ key: "links", argument: "column", label: "links", names: utm.URL_COLUMNS }], ways: [["links"]] },
  { tool: "find_duplicates", roles: null, ways: null },
  { tool: "explain_match", roles: null, ways: null },
  { tool: "audit_lead_routing", roles: withArgument(routing.COLUMNS), ways: [["owner", "territory"]] },
  { tool: "check_forecast", roles: withArgument(forecast.COLUMNS), ways: [["category"]] },
  { tool: "data_health", roles: [], ways: [[]], note: "It works on any table and needs no column named." },
  { tool: "funnel_conversion", roles: withArgument(funnel.COLUMNS), ways: [["stage"]] },
  { tool: "sales_cycle", roles: withArgument(cycle.COLUMNS), ways: [["created", "closed", "result"]] },
  { tool: "pipeline_coverage", roles: withArgument(coverage.COLUMNS), ways: [["amount"]] },
  { tool: "sales_commission", roles: withArgument(commission.COLUMNS), ways: [["rep", "amount"]], note: "It also needs on_target_commission or base_rate, and tiers_pay when the plan has more than one tier." },
  {
    tool: "compare_exports",
    roles: [{ key: "id", argument: "id_column", label: "record ID", names: diff.ID_NAMES }],
    ways: [["id"]],
    note: "It needs a second export of the same records, with the same record ID column.",
  },
  { tool: "renewals", roles: withArgument(calendar.COLUMNS), ways: [["renewal"]] },
];

// Every header that fits one job, best first: in the order of the job's
// list of names, and then in the order of the file. The first is the one
// the tool would pick.
function candidates(headers, names) {
  const plain = headers.map((header) => c.plainHeader(header));
  const found = [];
  names.forEach((name) => {
    plain.forEach((header, index) => {
      if (header === name && !found.includes(index)) found.push(index);
    });
  });
  return found;
}

const columnOf = (headers, index) => ({ header: c.show(headers[index], HEADER), position: index + 1 });

// The duplicate tools guess their columns with the matching engine, which
// reads patterns and not lists of names, so no second choice is offered.
function duplicatePlan(headers) {
  let built = null;
  try {
    built = dedupe.buildMapping(headers, {});
  } catch (error) {
    if (!(error instanceof c.UsageError)) throw error;
  }
  const roles = dedupe.SIGNALS.map((signal) => {
    const index = built === null ? -1 : built.mapping[signal.key];
    return { role: SIGNAL_LABELS[signal.key], argument: signal.argument, column: index >= 0 ? columnOf(headers, index) : null, alsoFits: [], alsoFitsNotShown: 0 };
  });
  return {
    fits: built !== null,
    roles,
    missing: built === null ? ["a name, a website, an email, a phone number or a street address, or a first name with a last name"] : [],
    note: "Its columns are guessed from patterns in the headers, so no second choice is listed. City and postal code are used only beside a street address.",
  };
}

// table: { name, headers, rows }, with notATable set for a .txt file that
// holds plain lines and no table. required: for each tool name, the other
// arguments it cannot run without. Returns one entry for each tool in PLANS.
function suggest(table, required) {
  const headers = table.headers;
  const linesOnly = /\.txt$/i.test(String(table.name || ""));
  const tools = PLANS.map((plan) => {
    const entry = { tool: plan.tool, fits: null, columns: [], notFound: [], missing: [], alsoNeeds: (required && required[plan.tool]) || [], note: plan.note || null };
    if (plan.roles === null) {
      const built = duplicatePlan(headers);
      entry.fits = built.fits;
      entry.columns = built.roles.filter((role) => role.column !== null);
      entry.notFound = built.roles.filter((role) => role.column === null).map((role) => ({ role: role.role, argument: role.argument }));
      entry.missing = built.missing;
      entry.note = built.note;
      return entry;
    }
    const has = new Map();
    plan.roles.forEach((role) => {
      const fit = candidates(headers, role.names);
      has.set(role.key, fit.length > 0);
      if (fit.length === 0) {
        entry.notFound.push({ role: role.label, argument: role.argument });
        return;
      }
      const others = fit.slice(1);
      entry.columns.push({ role: role.label, argument: role.argument, column: columnOf(headers, fit[0]), alsoFits: others.slice(0, ALTERNATIVES).map((index) => columnOf(headers, index)), alsoFitsNotShown: Math.max(0, others.length - ALTERNATIVES) });
    });
    if (plan.ways === null) return entry;
    entry.fits = !table.notATable && plan.ways.some((way) => way.every((key) => has.get(key)));
    if (plan.tool === "audit_utms" && linesOnly) {
      // A .txt file is read one link to a line, so there is no column to find.
      entry.fits = true;
      entry.columns = [];
      entry.notFound = [];
      entry.note = "A .txt file is read as one link on each line, so no column is needed.";
      return entry;
    }
    if (plan.tool === "speed_to_lead" && has.get("created") && has.get("responded")) {
      // The tool uses the two times when it finds both, and leaves the minutes alone.
      entry.columns = entry.columns.filter((column) => column.argument !== "minutes_column");
      entry.notFound = entry.notFound.filter((role) => role.argument !== "minutes_column");
    }
    if (!entry.fits && plan.roles.length === 0) entry.missing = ["a header row with at least one record under it"];
    else if (!entry.fits) {
      const labelOf = (key) => {
        const role = plan.roles.find((item) => item.key === key);
        return `${role.label} (${role.argument})`;
      };
      const single = plan.ways.every((way) => way.length === 1);
      if (single && plan.ways.length > 1) entry.missing = [`at least one of: ${plan.ways.map((way) => labelOf(way[0])).join(", ")}`];
      else entry.missing = [plan.ways.map((way) => way.filter((key) => !has.get(key)).map(labelOf).join(" and ")).join(", or ")];
    }
    return entry;
  });
  return { rows: table.rows.length, headers: headers.length, readAsATable: !table.notATable, tools };
}

// Turns a result into { lines, data }.
function report(shown, table, result) {
  const lines = [];
  const out = (line) => lines.push(line);
  const fits = result.tools.filter((entry) => entry.fits === true);
  const not = result.tools.filter((entry) => entry.fits === false);
  const unknown = result.tools.filter((entry) => entry.fits === null);
  const named = (column) => `${column.header} (column ${column.position})`;

  out(`File: ${shown}`);
  if (result.readAsATable) {
    out(`Rows: ${c.count(result.rows)}`);
    out(`Columns: ${c.count(result.headers)}. ${c.columnList(table.headers)}`);
  } else out("Rows: not read as a table. This .txt file has no header row with a record under it, so only a tool that reads plain lines fits.");
  out(`Tools checked: ${c.count(result.tools.length)} (${c.count(fits.length)} fit, ${c.count(not.length)} do not fit, ${c.count(unknown.length)} cannot be told from the headers)`);
  out("Only the headers were read. A column is proposed when its header equals a name the tool knows, so a proposal says what the tool would pick, not that the cells hold what the header says. To use another column, give its header or its position in the argument shown.");

  const detail = (entry) => {
    entry.columns.forEach((column) => {
      let line = `  ${column.argument}: ${named(column.column)}`;
      if (column.alsoFits.length > 0) line += `. Also fits: ${column.alsoFits.map(named).join(", ")}${column.alsoFitsNotShown > 0 ? `, and ${c.count(column.alsoFitsNotShown)} more` : ""}`;
      out(line);
    });
    if (entry.missing.length > 0) out(`  Missing: ${entry.missing.join("; ")}`);
    const optional = entry.notFound.filter(() => entry.fits !== false);
    if (optional.length > 0) out(`  Not found, so not used: ${optional.map((role) => `${role.role} (${role.argument})`).join(", ")}`);
    if (entry.alsoNeeds.length > 0) out(`  Other arguments it needs: ${entry.alsoNeeds.join(", ")}`);
    if (entry.note) out(`  ${entry.note}`);
  };
  const section = (title, entries) => {
    if (entries.length === 0) return;
    out("");
    out(title);
    entries.forEach((entry) => {
      out(entry.tool);
      detail(entry);
    });
  };
  section("Fits", fits);
  section("Cannot be told from the headers", unknown);
  section("Does not fit", not);

  return {
    lines,
    data: {
      file: shown,
      readAsATable: result.readAsATable,
      rows: result.rows,
      columns: result.headers,
      toolsChecked: result.tools.length,
      fits: fits.map((entry) => entry.tool),
      doesNotFit: not.map((entry) => entry.tool),
      cannotTell: unknown.map((entry) => entry.tool),
      tools: result.tools,
    },
  };
}

module.exports = { suggest, report, candidates, PLANS, ALTERNATIVES };
