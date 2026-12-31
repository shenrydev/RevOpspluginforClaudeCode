#!/usr/bin/env node
// Starts the GTM MCP Server on standard input and output.
//   gtm-mcp --root <folder>
// The server reads files inside that folder and nowhere else. It writes no
// files and opens no network connection.
"use strict";

const { openRoot } = require("../lib/files.js");
const { createHandler, SUPPORTED_VERSIONS } = require("../lib/protocol.js");
const { serve } = require("../lib/stdio.js");
const { UsageError, show } = require("../lib/common.js");
const pkg = require("../package.json");

const HELP = `gtm-mcp ${pkg.version}: a read-only MCP server for go-to-market files.

Usage:
  gtm-mcp --root <folder>

It is started by an MCP client, which talks to it over standard input and
output. It reads .csv, .tsv and .txt files, and .json rubrics, inside the
root folder and nowhere else. It writes no files and sends nothing anywhere.

Options:
  --root <folder>   The folder that holds your exports. Required.
  --version         Print the version.
  --help            Show this text.

Protocol versions: ${SUPPORTED_VERSIONS.join(", ")}.
Tools: list_files, preview_file, pipeline_hygiene, speed_to_lead,
score_accounts, audit_utms, find_duplicates, audit_lead_routing,
check_forecast, data_health, explain_match, funnel_conversion,
sales_cycle, reverse_funnel, pipeline_coverage, systems_scorecard,
sales_capacity, cac_payback_ltv, sales_commission, compare_exports,
renewals, suggest_mapping.`;

// Diagnostics go to standard error. Standard output is for the protocol.
const log = (line) => process.stderr.write(`gtm-mcp: ${line}\n`);

function parse(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    let arg = String(argv[i]);
    let inline = null;
    if (arg.startsWith("--root=")) {
      inline = arg.slice("--root=".length);
      arg = "--root";
    }
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--version") options.version = true;
    else if (arg === "--root") {
      const value = inline !== null ? inline : argv[++i];
      if (value === undefined || value === "" || String(value).startsWith("--")) throw new UsageError("--root needs a folder name.");
      if (Object.hasOwn(options, "root")) throw new UsageError("--root was given twice. This server reads one folder.");
      options.root = String(value);
    } else throw new UsageError(`Unknown option ${show(arg, 40)}. Run with --help to see the options.`);
  }
  return options;
}

function main() {
  let root;
  try {
    const options = parse(process.argv.slice(2));
    if (options.help) {
      process.stderr.write(HELP + "\n");
      return;
    }
    if (options.version) {
      process.stderr.write(pkg.version + "\n");
      return;
    }
    if (options.root === undefined) throw new UsageError("--root <folder> is required. It names the one folder this server may read. Run with --help for more.");
    root = openRoot(options.root);
  } catch (error) {
    log(error instanceof UsageError ? error.message : "could not start.");
    process.exitCode = 2;
    return;
  }

  const handler = createHandler({ root, serverInfo: { name: pkg.name, title: "GTM MCP Server", version: pkg.version }, log });
  // A client that stops reading is not an error worth a stack trace.
  process.stdout.on("error", () => process.exit(0));
  // Nothing should reach here, because every message is handled inside a
  // try. If something does, say so without details and keep serving.
  process.on("uncaughtException", (error) => log(`unexpected error (${show(error && error.name, 40) || "Error"}).`));
  // When the client closes the input, the last replies are left to finish
  // writing and the process then ends by itself.
  serve(handler, { input: process.stdin, output: process.stdout, onClose: () => (process.exitCode = 0) });
  log(`ready. Reading files under one root folder. Version ${pkg.version}.`);
}

main();
