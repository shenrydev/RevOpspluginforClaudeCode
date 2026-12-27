# RevOps plugin for Claude Code

One install gives a RevOps person fifteen skills, one analyst agent and a local, read-only MCP server with thirteen tools, for work on CRM exports: pipeline hygiene, forecast record checks, speed to lead, lead routing, account scoring, UTM checks, duplicates, data health, funnel conversion and sales cycle length.

Everything is in this repository. Nothing is downloaded when a skill or a tool runs. There are no dependencies, no hooks, no install scripts and no network code. Your files stay on your machine.

Version 0.3.0. MIT license. More about it: https://seankhenry.com/tools/revops-plugin

## What is inside

| Part | What it is |
|---|---|
| 15 skills | Plain instruction files. Twelve come from the open source GTM Agent Skills pack, version 0.4.0. Three are new and combine the pieces. |
| 10 scripts | Small Node programs that ten of the skills run on a file you name. Copied unchanged from GTM Agent Skills. |
| 1 MCP server | The open source GTM MCP Server, version 0.4.0, copied unchanged into `server/`. Thirteen read-only tools, confined to one folder you choose. |
| 1 agent | `revops-analyst`, a careful analyst that cites the file and column behind every number. |
| 13 sample files | Made-up exports in `sample/` to try everything on. |

It needs Node 20 or newer on your machine.

## Install

In Claude Code:

```
/plugin marketplace add shenrydev/RevOpspluginforClaudeCode
```

```
/plugin install revops@shenrydev-gtm
```

The only official source is `github.com/shenrydev/RevOpspluginforClaudeCode`. See [SECURITY.md](SECURITY.md) before installing a copy from anywhere else.

## Set the exports folder

The plugin has one setting: **Exports folder**. It is the one folder the MCP server may read. Put your CSV exports there.

- Claude Code asks for it when the plugin is turned on.
- To change it later, run `/plugin configure revops@shenrydev-gtm`.
- From a shell, pass it at install time: `claude plugin install revops@shenrydev-gtm --config exports_folder=/path/to/exports`

Use a folder that holds exports and nothing else. Do not point it at your home folder.

The MCP server does not start until the folder is set. The skill scripts do not use this setting. They read the file you name.

## Skills

Each skill runs by its slash name, or when you ask for the thing it does.

### New in the plugin

| Slash name | What it does |
|---|---|
| `/revops:weekly-revops-review` | Runs pipeline hygiene, the forecast record check, speed to lead and data health on the exports folder, and writes one summary with at most five top actions. When the folder has an export of open and closed opportunities with their dates, it also runs funnel conversion and sales cycle length. When it does not, the summary says so in one line. |
| `/revops:crm-health-check` | Column health, likely duplicates and lead routing against your own rules, in one report. |
| `/revops:explain-my-export` | Lists and previews the files in the exports folder and says which skill fits which file. Start here. |

These three are instructions only. They use the MCP tools, ask before reading any file outside the exports folder, and are told never to send file contents anywhere.

### From GTM Agent Skills

| Slash name | What it does | How it runs |
|---|---|---|
| `/revops:pipeline-hygiene` | Open deals that need attention: stale, past due, stuck, or missing fields. | Script |
| `/revops:forecast-check` | Whether commit and best case deals are supported by their own records. | Script |
| `/revops:speed-to-lead-audit` | How long leads waited for a first response. | Script |
| `/revops:lead-routing-audit` | Leads checked against routing rules you write. | Script |
| `/revops:icp-scoring` | Accounts scored with a points rubric you write. | Script |
| `/revops:territory-balance` | How accounts and their value are spread across owners. | Script |
| `/revops:win-loss-summary` | Win rate, cycle length and loss reasons for closed deals. | Script |
| `/revops:funnel-conversion` | How many records reached each stage, and the share that moved on to the next. You give the stage order. | Script |
| `/revops:sales-cycle-length` | Median and 90th percentile days from created to closed, for won and lost deals, overall and by one column. | Script |
| `/revops:utm-audit` | UTM tags on a list of links. Links are read as text and never opened. | Script |
| `/revops:crm-dedupe` | Likely duplicate records, with the reason each group matched. Can leave out values you name, and explain one record. Audit only. | MCP tools |
| `/revops:cold-email-review` | A checklist review and a rewrite of an outbound email you paste. | Text only |

The scripts can save a file of flagged rows when you pass `--out`. The MCP tools never write.

**About `crm-dedupe`.** In the standalone skills pack this skill downloads a command line tool. In this plugin it does not. It uses the bundled `find_duplicates` and `explain_match` tools and only audits. Writing a cleaned file is out of scope for the plugin. A separate open source tool, the Dedupe CLI, does that: https://github.com/shenrydev/dedupe-cli Installing it is your choice. The plugin does not fetch it.

## The agent

`revops-analyst` is a subagent for questions that need more than one check. Ask for it by name, or mention it with `@agent-revops:revops-analyst`.

It reports each number with the file and column it came from, never fills in a number the file does not hold, and says when a file or a group is too small to compare.

## The thirteen MCP tools

The bundled server is named `gtm`. Every tool only reads.

| Tool | What it does |
|---|---|
| `list_files` | Lists the .csv, .tsv and .txt files in the exports folder. |
| `preview_file` | Shows the headers, the row count and the first rows of one file. |
| `pipeline_hygiene` | Finds open deals that need attention. |
| `speed_to_lead` | Measures how long leads waited for a first response. |
| `score_accounts` | Scores accounts with a rubric you saved as a .json file in the folder. |
| `audit_utms` | Checks the UTM tags on a list of links. |
| `find_duplicates` | Finds likely duplicate accounts, contacts or leads. |
| `audit_lead_routing` | Checks leads against routing rules you saved as a .json file in the folder. |
| `check_forecast` | Checks whether commit and best case deals are supported by their records. |
| `data_health` | Measures how complete and clean each column is. |
| `explain_match` | Explains why one record is, or is not, in a duplicate group. |
| `funnel_conversion` | Counts how many records reached each stage, in the stage order you give, and the share that went on to the next. |
| `sales_cycle` | Measures the days from created to closed for won and lost deals, overall and by one column. |

`find_duplicates` and `explain_match` take `ignore_values`: values that must never link records, such as a shared switchboard number, a shared mailbox or a parent company's website. Name the value when you ask, and the agent passes it on.

`funnel_conversion` needs `stages`: your stages in order, earliest first, ending with the stage that means won. It marks a rate that starts from fewer than 30 records as too few to trust, and `min_records` changes that line. `sales_cycle` takes `segment_column` to break the numbers down by one column, and `result_column` when the won or lost result is in a column it did not pick.

## Try it in five minutes

The `sample/` folder holds thirteen made-up files. To use them, get a copy of this repository and point the plugin at its `sample` folder:

```bash
git clone https://github.com/shenrydev/RevOpspluginforClaudeCode
```

Then run `/plugin configure revops@shenrydev-gtm` and set the exports folder to the full path of `RevOpspluginforClaudeCode/sample`.

1. **See what is there.** Run `/revops:explain-my-export`. It should list eleven data files and match each to a check. The two `.json` files are a scoring rubric and routing rules.
2. **Pipeline.** Ask: "Run pipeline hygiene on opportunities.csv as of 2026-12-15." The answer should say 18 deals, 15 open, and 8 of 15 open deals with a problem.
3. **Speed to lead.** Ask: "How fast are we answering leads in leads.csv, by owner?" Expect 24 of 27 leads answered, a median of 31 minutes, and 10 of 27 within 5 minutes.
4. **Duplicates.** Run `/revops:crm-dedupe` on `crm-accounts.csv`. Expect 12 records and 3 duplicate groups, 2 strong and 1 to review.
   - Then ask: "Why is row 12 in a group?" Expect one tie, the same phone as row 9, marked not strong on its own.
   - Then say: "555-010-0148 is a shared switchboard number, leave it out." Expect 2 duplicate groups, 2 strong and 0 to review.
5. **Health check.** Run `/revops:crm-health-check` on `contacts.csv` and `routed-leads.csv` with `routing-rules.json`. Expect 155 of 200 clean cells in the contacts file, and 12 of 30 leads with a routing problem.
6. **Funnel.** Ask: "Run funnel conversion on deal-history.csv with the stages Qualification, Discovery, Proposal, Negotiation, Closed Won." Expect 46 of 48 records placed, 20 of 46 from the first stage to the last, and one rate marked too few to trust.
7. **Sales cycle.** Ask: "How long do deals in deal-history.csv take to close, by Segment?" Expect 18 won deals measured with a median of 45.5 days, 13 lost deals with a median of 51 days, and 2 rows left out because the close date is before the created date.

For the full run, ask for `/revops:weekly-revops-review` with the date 2026-12-15 and the period end 2026-12-31. The forecast part uses `forecast.csv` and should report 8 of 15 commit and best case deals with a problem. Give it the stages from step 6 and it also runs funnel conversion and sales cycle length on `deal-history.csv`. In a folder with no such file, the summary says "Funnel conversion: not run." and "Sales cycle length: not run." with the reason.

You can check the same numbers without Claude Code. From the repository folder:

```bash
node skills/pipeline-hygiene/scripts/pipeline.js sample/opportunities.csv --today 2026-12-15
```

```bash
node skills/win-loss-summary/scripts/win-loss.js sample/closed-deals.csv --today 2026-12-15 --by Source
```

The first prints "Open deals with a problem: 8 of 15 (53.3%)". The second prints "Win rate by deals: 47.4% (18 won of 38 closed)".

| Sample file | Fits |
|---|---|
| `opportunities.csv` | pipeline hygiene |
| `forecast.csv` | forecast check |
| `closed-deals.csv` | win loss summary |
| `deal-history.csv` | funnel conversion and sales cycle length |
| `leads.csv` | speed to lead |
| `routed-leads.csv` with `routing-rules.json` | lead routing audit |
| `accounts.csv` with `rubric.json` | account scoring |
| `territory-accounts.csv` | territory balance |
| `links.csv` | UTM audit |
| `crm-accounts.csv` | duplicates |
| `contacts.csv` | data health |

## Privacy and safety

- **Local only.** No part of the plugin opens a network connection. There is no telemetry, no update check and no login.
- **Read-only server.** The MCP server reads files inside the exports folder and nowhere else. It has no code that writes a file.
- **No hooks.** Nothing in the plugin runs on its own. A skill runs when you call it or ask for what it does. A tool runs when the agent calls it and you allow it.
- **Nothing to install.** No `node_modules`, no install script, no build step. What is in the repository is what runs.
- **Scripts write only on request.** A skill script saves a file only with `--out`, to the path given, and will not replace a file without `--force`.
- **Pinned copies.** `upstream.json` lists the SHA-256 of every file copied from the two upstream projects. A test fails if one changes.

What the plugin cannot promise: a skill is guidance to an agent, not a lock. The agent, not this plugin, decides what else it does in your session, and what you type or what a tool returns goes to the model that runs your session, as with any work in Claude Code. Read [SECURITY.md](SECURITY.md) for the full list, the limits, and how to check each claim yourself.

## Limits

- It works on exports. It does not connect to a CRM and changes nothing in one.
- The MCP tools read .csv, .tsv and .txt data files, and .json rubric and rules files. No .xlsx.
- A file over 50 MB or over 500,000 rows is refused. A rubric or rules file over 64 KB is refused.
- The MCP tools see only the exports folder. For a file elsewhere, use a skill script or move the file.
- Territory balance and win loss summary have a script and no MCP tool.
- The lead routing script and the `audit_lead_routing` tool count differently. The tool counts a lead whose owner is not in the rules, or whose territory no rule covers, as a problem. The script lists those as not checked. On the sample the tool reports 12 of 30 leads and the script 9 of 30.
- The funnel script and the `funnel_conversion` tool count differently. The tool takes the won stage as the last item of `stages` and leaves out a lost record when no column says how far it got. The script adds won itself and counts such a record in the first stage only. On `deal-history.csv` the tool places 46 of 48 records and the script places all 48.
- No cleaned files and no merging. See the note on `crm-dedupe` above.
- The checks look at record keeping. They do not forecast revenue or say whether a deal will close. A conversion rate or a cycle length describes the records in the file.
- Default limits, such as 30 days without activity or a 5 minute response target, are settings and not standards.
- The copies of the server and the scripts are fixed at the versions named above. They change only with a new version of this plugin.

## Development

```bash
node --test
```

No install step is needed. The tests check the manifests, the layout, the promises in SECURITY.md, the hashes in `upstream.json`, and the numbers on the sample files. The folders `test/skills` and `test/server` hold the upstream projects' own tests for the copied code.

To check the manifests the way Claude Code does:

```bash
claude plugin validate . --strict
```

To load a working copy for one session without installing it:

```bash
claude --plugin-dir .
```

The copied code comes from two repositories by the same author:

- https://github.com/shenrydev/gtm-agent-skills
- https://github.com/shenrydev/gtmmcpserver

Do not edit a file under `server/`, or a `scripts` or `sample` folder under `skills/`. Change it upstream, copy it in, and update `upstream.json` in the same commit.

## More free GTM tools

This is one of eight open source tools in the same series. Each one is free, has no signup, and keeps your data on your machine.

| Tool | What it does | Code |
|---|---|---|
| [Speed-to-Lead Calculator](https://seankhenry.com/tools/speed-to-lead-calculator) | How fast your team answers new leads, and what the delay costs. Runs in the browser. | [Source](https://github.com/shenrydev/speed-to-lead-calculator) |
| [CRM Dedupe Auditor](https://seankhenry.com/tools/crm-dedupe-auditor) | Finds likely duplicate records in a CRM export and says why each pair matched. Runs in the browser. | [Source](https://github.com/shenrydev/crm-dedupe-auditor) |
| [Rev Share and Payout Calculator](https://seankhenry.com/tools/rev-share-payout-calculator) | Partner payouts, tiers, holds and statements from one file. Runs in the browser. | [Source](https://github.com/shenrydev/rev-share-payout-calculator) |
| [Dedupe CLI](https://seankhenry.com/tools/dedupe-cli) | The duplicate finder as a terminal command, with merge plans and cleaned files. | [Source](https://github.com/shenrydev/Dedupe-CLI) |
| [GTM Agent Skills](https://seankhenry.com/tools/gtm-agent-skills) | Twelve skills that teach a coding agent common RevOps jobs. | [Source](https://github.com/shenrydev/gtm-agent-skills) |
| [GTM MCP Server](https://seankhenry.com/tools/gtm-mcp-server) | A read-only local MCP server with thirteen tools for CRM exports. | [Source](https://github.com/shenrydev/GTMMCPserver) |
| [Awesome GTM Engineering](https://seankhenry.com/tools/awesome-gtm-engineering) | A curated list of open source GTM tools, with the license on every entry. | [Source](https://github.com/shenrydev/awesome-gtm-engineering) |

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE). The bundled server carries its own copy of the same license in `server/LICENSE`.
