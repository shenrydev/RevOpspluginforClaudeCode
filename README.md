# RevOps plugin for Claude Code

One install gives a RevOps person twenty-four skills, one analyst agent and a local, read-only MCP server with twenty-two tools, for work on CRM exports: pipeline hygiene, forecast record checks, speed to lead, lead routing, account scoring, UTM checks, duplicates, data health, funnel conversion, sales cycle length and pipeline coverage. It also works back from a revenue target to the leads it takes, scores your go-to-market systems from your own answers, checks a sales capacity plan against a bookings target, and works out CAC, payback and lifetime value from your own numbers. New in this version: what each rep is paid under a commission plan, what changed between two exports of the same records, a renewal calendar, a week over week comparison in the weekly review, and a doctor command that checks the setup.

Everything is in this repository. Nothing is downloaded when a skill or a tool runs. There are no dependencies, no hooks, no install scripts and no network code. Your files stay on your machine.

Version 0.6.0. MIT license. More about it: https://seankhenry.com/tools/revops-plugin

## What is inside

| Part | What it is |
|---|---|
| 24 skills | Plain instruction files. Each one is also a slash command, so there are 24 commands. Twenty come from the open source GTM Agent Skills pack, version 0.7.0. Four are written for the plugin: three combine the pieces and one checks the setup. |
| 18 scripts | Small Node programs that eighteen of the skills run on a file you name. Copied unchanged from GTM Agent Skills. |
| 1 doctor script | A small Node program written for this plugin. It checks the setup and only reads. |
| 1 MCP server | The open source GTM MCP Server, version 0.7.0, copied unchanged into `server/`. Twenty-two read-only tools, confined to one folder you choose. |
| 1 agent | `revops-analyst`, a careful analyst that cites the file and column behind every number. |
| 18 sample files | Made-up exports in `sample/` to try everything on. |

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

## Check your setup

Run `/revops:doctor`. It reports pass or fail, in plain words, for six things:

1. Node is version 20 or newer.
2. The exports folder exists, is a folder and can be read.
3. The exports folder holds at least one data file (.csv, .tsv or .txt).
4. The rules and rubric files (.json) in the exports folder are valid JSON of at most 64 KB. At most 200 are checked, and the line says so when there are more.
5. The plugin's own settings files are valid JSON, `.mcp.json` starts Node on the bundled server with the exports folder and nothing else, the server's start file, read as text, loads the server's code and calls it, and every bundled file of the server, the skills and the samples is the file `upstream.json` lists, by its SHA-256, with no file added.
6. The bundled MCP server's code runs on that folder inside the doctor's process and lists its tools, every one marked read-only.

It only reads. It writes no file, changes no setting, uses no network and starts no other program. The same check runs from a shell, in the repository folder:

```bash
node skills/doctor/scripts/doctor.js sample
```

On the sample folder it prints "Answer: All 6 checks passed.", then one line for each check, such as "PASS  3. Data files: 16 data files found" and "PASS  6. Bundled MCP server: The code of gtm-mcp-server 0.7.0 ran inside this process on the exports folder and listed 22 tools, every one marked read-only. The server was not started as a separate program." On a folder that does not exist it prints "Answer: 4 of 6 checks failed: Exports folder, Data files, Rules and rubric files, Bundled MCP server.", with a "To fix" line under each failed check.

The exit code is 0 when every check passed, 1 when at least one failed, and 2 when it could not run. `--json` prints the same result as one JSON object.

Check 6 runs the bundled server's own code inside the doctor's process, over the same line transport the server uses. Check 5 reads the server's start file as text and fails when it is empty or does not load and call that code. Neither launches the server as a separate program. Together they show that the server's code works on your folder and that the start file hands over to it. They cannot show an error that only happens when the start file itself runs. It does not show that Claude Code started it in your session. The skill tries one tool call for that and says what happened.

Check 5 also fails when `.mcp.json` is not exactly the entry the plugin ships: one server named `gtm`, the command `node`, the three arguments, and no `env` or other setting. The line names what differs.

Check 5 reads all 150 bundled files and compares the SHA-256 of each with the one in `upstream.json`, using Node's built-in hashing. A file that is missing or changed fails the check and is named, the first five and then a count, as in "1 of the 150 bundled files listed in upstream.json is missing or changed: server/lib/csv.js (changed)." A file in a bundled folder that is not on the list is named too. Check 6 is then not run. On the sample folder the line ends "All 150 bundled files listed in upstream.json were read and match their SHA-256, and no other file is in the bundled folders."

The search for files does not look in folders more than 7 levels below the exports folder and stops after 20,000 files and folders. When check 3 or check 4 reached a limit, its line says so, and what it did not look at is not called valid. If a file of the bundled server that the doctor loads is broken, missing or empty, check 6 fails in plain words and names it, check 5 names it as missing or changed, checks 3 and 4 are reported as not checked, and the Node check is still reported. The last line of the report says that check 6 ran the server's code only when it did.

## Skills

Each skill runs by its slash name, or when you ask for the thing it does.

### New in the plugin

| Slash name | What it does |
|---|---|
| `/revops:weekly-revops-review` | Runs pipeline hygiene, the forecast record check, speed to lead and data health on the exports folder, and writes one summary with at most five top actions. When the folder has an export of open and closed opportunities with their dates, it also runs funnel conversion and sales cycle length. When it does not, the summary says so in one line. Give it a target, your own win rate and your cycle length and it also runs pipeline coverage on the open deals. Give it last week's export of the same file and it also lists the records added, removed and changed since then, with no judgment about them. |
| `/revops:crm-health-check` | Column health, likely duplicates and lead routing against your own rules, in one report. |
| `/revops:explain-my-export` | Lists and previews the files in the exports folder and says which skill fits which file. Start here. |
| `/revops:doctor` | Checks the setup and reports pass or fail for the Node version, the exports folder, its data files, its rules and rubric files, the plugin's settings files and the bundled server. Reads only. |

The first three are instructions only. They use the MCP tools, ask before reading any file outside the exports folder, and are told never to send file contents anywhere. The doctor runs one script written for this plugin, described under "Check your setup" above.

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
| `/revops:pipeline-coverage` | Whether your open deals are enough pipeline to reach a target, at your own win rate, and how many more deals you need by when. | Script |
| `/revops:reverse-funnel` | Works back from a revenue target to the count each stage needs, and the date each must exist by. You give the rates. | Script |
| `/revops:gtm-systems-scorecard` | Thirty questions about your go-to-market systems in six areas, scored, with the gaps ranked and a 90 day plan. | Script |
| `/revops:sales-capacity` | What your team is expected to book in a period from your own quota, attainment and ramp, the gap to a bookings target, and how many more hires close it by when. | Script |
| `/revops:cac-payback-ltv` | CAC, payback and lifetime value from your own spend, customers, revenue, margin and churn, with every definition stated. | Script |
| `/revops:sales-commission` | What each rep is paid under your commission plan on a file of closed deals, in exact cents: tiers paid marginally or retroactively, a threshold, a cap, a draw, split credit and clawbacks, with the arithmetic of every band. | Script |
| `/revops:snapshot-diff` | What changed between two exports of the same records: the records added, removed and changed, by a record ID column, with each changed cell as it was and as it is. | Script |
| `/revops:renewal-calendar` | The renewals in a file of accounts, month by month, with the amount in each month and the renewals inside a notice period you give. | Script |
| `/revops:utm-audit` | UTM tags on a list of links. Links are read as text and never opened. | Script |
| `/revops:crm-dedupe` | Likely duplicate records, with the reason each group matched. Can leave out values you name, and explain one record. Audit only. | MCP tools |
| `/revops:cold-email-review` | A checklist review and a rewrite of an outbound email you paste. | Text only |

The scripts can save a file of flagged rows when you pass `--out`. The MCP tools never write.

**About `crm-dedupe`.** In the standalone skills pack this skill downloads a command line tool. In this plugin it does not. It uses the bundled `find_duplicates` and `explain_match` tools and only audits. Writing a cleaned file is out of scope for the plugin. A separate open source tool, the Dedupe CLI, does that: https://github.com/shenrydev/dedupe-cli Installing it is your choice. The plugin does not fetch it.

## The agent

`revops-analyst` is a subagent for questions that need more than one check. Ask for it by name, or mention it with `@agent-revops:revops-analyst`.

It reports each number with the file and column it came from, never fills in a number the file does not hold, and says when a file or a group is too small to compare. It repeats the "Columns used" line of each result and says whether a number came from a tool or from a script, because the two can differ. See the limits below.

## The twenty-two MCP tools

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
| `reverse_funnel` | Works back from a revenue target to the count each funnel stage needs at your rates, and the last day each can be created. Reads no file. |
| `pipeline_coverage` | Works out the gap to target, the coverage you have and the coverage your win rate calls for, the pipeline that cannot close in time and the new deals needed. |
| `systems_scorecard` | Scores your answers to thirty questions in six areas, with a level, the gaps ranked and a 90 day plan. Reads no file. |
| `sales_capacity` | Works out the bookings a team is expected to produce in a period from your quota, attainment, ramp, attrition and planned hires, the gap to a target, the hires that close it and the latest month each can start. Reads no file. |
| `cac_payback_ltv` | Works out CAC, gross margin payback beside simple revenue payback, the break-even month, expected lifetime, lifetime value capped, uncapped and discounted, and LTV to CAC, from your own numbers. Reads no file. |
| `sales_commission` | Works out what each rep is paid under a commission plan you give, from deals in a file or a short list of deal rows, in exact cents, with the arithmetic of every band. |
| `compare_exports` | Compares two exports of the same records by a record ID column: the records added, removed and changed, and each changed cell as it was and as it is. |
| `renewals` | Lays out the renewals in an export of accounts by month, with the amount in each month and the renewals inside a notice period you give. |
| `suggest_mapping` | Proposes, for one file, which column each tool would use, and says which tools the file does not fit. Reads the headers only and runs no check. |

`find_duplicates` and `explain_match` take `ignore_values`: values that must never link records, such as a shared switchboard number, a shared mailbox or a parent company's website. Name the value when you ask, and the agent passes it on.

`funnel_conversion` needs `stages`: your stages in order, earliest first, ending with the stage that means won. It marks a rate that starts from fewer than 30 records as too few to trust, and `min_records` changes that line. `sales_cycle` takes `segment_column` to break the numbers down by one column, and `result_column` when the won or lost result is in a column it did not pick.

`pipeline_coverage` needs `target`, `win_rate`, `cycle_days`, `as_of` and `period_end`. Each is your own number or date. It has no defaults for them, and the coverage it says you need is 1 divided by your win rate. `reverse_funnel` needs `target`, `deal_size`, `stages` and `rates`, and gives create by dates when you add `stage_days` and `period_end`. `systems_scorecard` takes `answers`, one for each question you can answer. These two work on what you tell them and open no file.

`sales_capacity` needs `first_month`, `quota` and `attainment`, and takes a `target`, a `ramp`, `attrition`, `planned_hires` and the rest of a plan when you have them. `cac_payback_ltv` needs `spend`, `customers`, `revenue`, `margin` and `churn`, with `revenue_unit` and `churn_unit` to say a month or a year. Every number is yours. Neither tool has a default rate, holds a benchmark or opens a file. Ask for a capacity plan, or for CAC payback and LTV, give the numbers, and the matching skill calls the tool. When the tool is not available, the skill runs its script on a small file of the same numbers.

`sales_commission` needs `reps`, each with a name and a quota, and either `on_target_commission` or `base_rate`. It takes the deals as `file`, a file in the exports folder, or as `deals`, a list of at most 100 rows. When the plan has more than one tier it needs `tiers_pay`, marginal or retroactive, and never assumes one, because the same plan pays different amounts under each. `compare_exports` needs `file`, the newer export, and `before`, the older one, and takes `id_column` and `ignore_columns`. It says what differs and not why. `renewals` needs `file` and `as_of`, the date to count from, and takes `notice_days`. It has no default notice period and calls no renewal late or at risk. `suggest_mapping` needs `file` and reads its headers only.

## Try it in five minutes

The `sample/` folder holds eighteen made-up files. To use them, get a copy of this repository and point the plugin at its `sample` folder:

```bash
git clone https://github.com/shenrydev/RevOpspluginforClaudeCode
```

Then run `/plugin configure revops@shenrydev-gtm` and set the exports folder to the full path of `RevOpspluginforClaudeCode/sample`.

1. **See what is there.** Run `/revops:explain-my-export`. It should list sixteen data files and match each to a check. The two `.json` files are a scoring rubric and routing rules.
2. **Pipeline.** Ask: "Run pipeline hygiene on opportunities.csv as of 2026-12-15." The answer should say 18 deals, 15 open, and 8 of 15 open deals with a problem.
3. **Speed to lead.** Ask: "How fast are we answering leads in leads.csv, by owner?" Expect 24 of 27 leads answered, a median of 31 minutes, and 10 of 27 within 5 minutes.
4. **Duplicates.** Run `/revops:crm-dedupe` on `crm-accounts.csv`. Expect 12 records and 3 duplicate groups, 2 strong and 1 to review.
   - Then ask: "Why is row 12 in a group?" Expect one tie, the same phone as row 9, marked not strong on its own.
   - Then say: "555-010-0148 is a shared switchboard number, leave it out." Expect 2 duplicate groups, 2 strong and 0 to review.
5. **Health check.** Run `/revops:crm-health-check` on `contacts.csv` and `routed-leads.csv` with `routing-rules.json`. Expect 155 of 200 clean cells in the contacts file, and 12 of 30 leads with a routing problem.
6. **Funnel.** Ask: "Run funnel conversion on deal-history.csv with the stages Qualification, Discovery, Proposal, Negotiation, Closed Won." Expect 46 of 48 records placed, 20 of 46 from the first stage to the last, and one rate marked too few to trust.
7. **Sales cycle.** Ask: "How long do deals in deal-history.csv take to close, by Segment?" Expect 18 won deals measured with a median of 45.5 days, 13 lost deals with a median of 51 days, and 2 rows left out because the close date is before the created date.
8. **Coverage.** Ask: "Run pipeline coverage on open-deals.csv as of 2027-02-15. The target is 1,000,000, 380,000 is closed won, our win rate is 25 percent, the cycle is 40 days, the period ends 2027-03-31 and the average deal is 35,000." Expect 2.01x coverage from pipeline that can close in time against the 4.00x needed, an expected shortfall of 309,000, and 36 new deals needed by 2027-02-19.
9. **Reverse funnel.** Ask: "Work back from a target of 500,000 at 18,000 a deal, with the stages Lead, Qualified lead, Meeting, Opportunity, Closed won and the rates 25, 40, 50 and 22 percent." Expect 28 deals needed and 2,526 leads. This one reads no file.
10. **Scorecard.** Run `/revops:gtm-systems-scorecard` and ask it to score the sample answers that come with the skill. Expect an overall score of 39%, the level Ad hoc, and 19 gaps. To answer the thirty questions for your own team, run it with no file.
11. **Capacity.** Run `/revops:sales-capacity` and ask it to use the sample plan that comes with the skill. Expect a shortfall of $1,067,281 against a target of $6,800,000, and 3 more hires starting in Mar 2027, which is 2.64 before rounding up. This one reads no export.
12. **Unit economics.** Run `/revops:cac-payback-ltv` and ask it to use the sample numbers that come with the skill. Expect a CAC of $4,500, a gross margin payback of 11.3 months beside a simple revenue payback of 9 months, a break-even in month 13, and a headline lifetime value of $12,111, which is 2.7x CAC. This one reads no export either.
13. **Commission.** Ask: "Work out commission on commission-deals.csv with the sample plan that comes with the sales-commission skill." Expect a total payout of $101,930 on $1,427,833.34 of bookings with marginal tiers, with two reps below the 40% threshold and paid their draw, and one rep capped at $52,000. Then ask for the same plan with retroactive tiers. Expect a total payout of $111,930. The deals and the plan are made up.
14. **What changed.** Ask: "What changed between export-before.csv and export-after.csv? Leave out the Modified column." Expect 2 records added, 2 removed, 6 changed and 4 unchanged, with Stage changed on 3 records, and one row left out for a missing ID and one for a repeated ID.
15. **Renewals.** Ask: "Which renewals in renewals.csv are coming up as of 2027-02-15, with a notice period of 60 days?" Expect 15 renewals in the window with 624,508.50 up for renewal, 6 of them inside the notice period with 231,508, and 3 rows left out for a renewal date that is missing or cannot be read.

For the full run, ask for `/revops:weekly-revops-review` with the date 2026-12-15 and the period end 2026-12-31. The forecast part uses `forecast.csv` and should report 8 of 15 commit and best case deals with a problem. Give it the stages from step 6 and it also runs funnel conversion and sales cycle length on `deal-history.csv`. In a folder with no such file, the summary says "Funnel conversion: not run." and "Sales cycle length: not run." with the reason. Tell it that `export-before.csv` is last week's export of `export-after.csv` and it also runs the week over week comparison, with the numbers of step 14. Without last week's file, the summary says "Week over week comparison: not run." with the reason. The comparison lists what differs. It never says whether a change is good or bad.

You can check the same numbers without Claude Code. From the repository folder:

```bash
node skills/pipeline-hygiene/scripts/pipeline.js sample/opportunities.csv --today 2026-12-15
```

```bash
node skills/win-loss-summary/scripts/win-loss.js sample/closed-deals.csv --today 2026-12-15 --by Source
```

```bash
node skills/gtm-systems-scorecard/scripts/scorecard.js skills/gtm-systems-scorecard/sample/answers.csv
```

```bash
node skills/sales-commission/scripts/commission.js sample/commission-deals.csv --plan skills/sales-commission/sample/plan.json
```

The first prints "Open deals with a problem: 8 of 15 (53.3%)". The second prints "Win rate by deals: 47.4% (18 won of 38 closed)". The third prints "Overall score: 39%, Ad hoc (34 of 87 points)". The fourth prints "Answer: Total payout $101,930 on $1,427,833.34 of bookings, about 7.14% of bookings. 5 reps, marginal tiers."

| Sample file | Fits |
|---|---|
| `opportunities.csv` | pipeline hygiene |
| `forecast.csv` | forecast check |
| `closed-deals.csv` | win loss summary |
| `deal-history.csv` | funnel conversion and sales cycle length |
| `open-deals.csv` | pipeline coverage |
| `commission-deals.csv` | sales commission, with the sample plan in the skill's folder |
| `export-before.csv` and `export-after.csv` | snapshot diff, and the week over week comparison in the weekly review |
| `renewals.csv` | renewal calendar |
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
- **A doctor that only reads.** `/revops:doctor` writes nothing, changes no setting, uses no network and starts no other program.

What the plugin cannot promise: a skill is guidance to an agent, not a lock. The agent, not this plugin, decides what else it does in your session, and what you type or what a tool returns goes to the model that runs your session, as with any work in Claude Code. Read [SECURITY.md](SECURITY.md) for the full list, the limits, and how to check each claim yourself.

## Limits

- It works on exports. It does not connect to a CRM and changes nothing in one.
- The MCP tools read .csv, .tsv and .txt data files, and .json rubric and rules files. No .xlsx.
- A file over 50 MB or over 500,000 rows is refused. A rubric or rules file over 64 KB is refused.
- The MCP tools see only the exports folder. For a file elsewhere, use a skill script or move the file.
- Territory balance and win loss summary have a script and no MCP tool. `suggest_mapping` is a tool with no script.
- A script and its tool do not always give the same number. They run the same kind of check and agree on most files, but they are not the same code. The next points are where they differ. Say which one a number came from, and do not mix the two.
- The lead routing script and the `audit_lead_routing` tool count differently. The tool counts a lead whose owner is not in the rules, or whose territory no rule covers, as a problem. The script lists those as not checked. On the sample the tool reports 12 of 30 leads and the script 9 of 30.
- The funnel script and the `funnel_conversion` tool count differently. The tool takes the won stage as the last item of `stages`, and the script adds won itself. They also differ on a lost record with no usable furthest stage: one whose furthest stage cell is empty, or holds a value that is not in the stage order. The tool leaves it out and lists it. The script counts it in the first stage only. On `deal-history.csv` the tool places 46 of 48 records and the script places all 48, so the script reports a first stage rate of 83.3% from 48 records that reached Qualification, and the tool 87.0% from 46 placed records. The later rates are the same in both. The tool marks a rate that starts from under 30 records, and the script a stage with under 10.
- The coverage script and the `pipeline_coverage` tool ask for different things. The tool takes the date as `as_of` and needs `cycle_days`. The script takes `--today`, treats the cycle as optional, and adds a table by owner. In `sample/open-deals.csv` the last stage is named "Contract sent". In the skill's own sample it is named "Contract".
- The renewals script and the `renewals` tool treat a missing date differently. The tool requires `as_of` and stops with "The as_of argument is required." without it. The script falls back to the machine's date when `--today` is left out, and says so on its "Today" line. On `sample/renewals.csv` both count 15 renewals in the window as of 2027-02-15, and the script run on 2026-12-31 with no `--today` counts 14. Always pass `--today`. The script also prints a "Today" line that the tool does not.
- The commission script and the `sales_commission` tool use the same math file, so the same plan and deals give the same payout: $101,930 with marginal tiers and $111,930 with retroactive tiers on `sample/commission-deals.csv` with the sample plan. They differ in how they are fed. The script always reads a deals file and a plan file, and prints a "Plan file" line. The tool takes the plan as arguments, and takes the deals as a file in the exports folder or as `deals`, a list of at most 100 rows. Given the 14 sample deals as a list it prints "Deals: given as a list, not read from a file" in place of the "File" and "Columns used" lines and pays the same $101,930. A list of 101 rows is refused.
- The diff script and the `compare_exports` tool use the same comparison. On `sample/export-after.csv` and `sample/export-before.csv`, with the Modified column left out, both report 2 records added, 2 removed, 6 changed and 4 unchanged. The script names each file by the path you gave and the tool by its name in the exports folder. The tool lists at most 50 records of each kind and refuses a `limit` of 51, where the script accepts `--limit 51`. The tool saves nothing, so past its cap only the script's `--out` file holds every difference.
- The week over week comparison in the weekly review is a comparison of two files. It lists the records added, removed and changed. It does not say why a record changed, and a record that is not in this week's file is reported as removed from the export, not as won, lost or deleted.
- Sales commission is arithmetic on your plan and your deals. It is not payroll, tax or legal advice, and the signed plan document is what counts. Nothing is prorated. The renewal calendar adds up amounts as written, converts no currency, and assumes no notice period. An amount with more than two decimal places is not rounded: commission leaves the row out and names it, and the renewal calendar counts it as an amount that could not be read.
- Pipeline coverage, as a script and as a tool, reads amounts and dates more widely than the other checks: a currency sign or a three letter code, a comma as the decimal mark, a date with a month name, and day first dates worked out from the file. A percent is not read as an amount. The day comes first only when a first number in the file is above 12 and no second number is. When no date settles it, the result says the dates were read month first. The other checks read `3/4/2026` month first unless you say otherwise.
- Pipeline coverage, pipeline hygiene and the forecast check count a stage as closed when it has the whole word closed, won or lost anywhere in it, such as "7 - Closed Won" or "Deal Won". Before version 0.5.0 of this plugin, pipeline hygiene and the forecast check counted a stage as closed only when it started with "Closed", or was "Won" or "Lost", so a numbered stage name that used to count as open is now closed. Check saved numbers against a new run. Pass `closed_stages` to any of the three tools to name the closed stages yourself.
- `reverse_funnel`, `systems_scorecard`, `sales_capacity` and `cac_payback_ltv` read no file. The matching skill scripts read a small file of stages, of answers or of numbers that you or the agent write. A plan or numbers file over 64 KB, or one with a key the script does not know, is refused.
- Pipeline coverage, the reverse funnel, sales capacity and CAC payback and LTV are arithmetic on the numbers you give. None holds a benchmark, and none says whether a figure is good. The scorecard scores what you tell it and compares you with no one.
- Sales capacity knows nothing about pipeline that already exists or deals already booked, and it spreads attrition evenly over the year. CAC payback and LTV works on averages for one period, with logo churn, and does not replace a cohort analysis.
- No cleaned files and no merging. See the note on `crm-dedupe` above.
- The checks look at record keeping. They do not forecast revenue or say whether a deal will close. A conversion rate or a cycle length describes the records in the file.
- Default limits, such as 30 days without activity or a 5 minute response target, are settings and not standards.
- The doctor checks the setup, not the data. Its server check runs the bundled server's code inside its own process and reads the server's start file as text. It starts no second program, so it cannot show whether Claude Code started the server in your session, or an error that only happens when the start file runs. A `.json` file in the exports folder that is over 64 KB or is not valid JSON fails the check, whatever the file is for. It checks at most 200 `.json` files and does not look in folders more than 7 levels down, and says so when it stopped at either limit.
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

Do not edit a file under `server/`, or a `scripts` or `sample` folder under `skills/`. Change it upstream, copy it in, and update `upstream.json` in the same commit. The one exception is `skills/doctor/scripts/doctor.js`, which is written for this plugin and is not a copy.

## More free GTM tools

This is one of a series of open source tools. Each one is free, has no signup, and keeps your data on your machine. Three of them can optionally send text you pick to a model provider, with your own key, and only when you turn that on.

| Tool | What it does | Code |
|---|---|---|
| [Speed-to-Lead Calculator](https://seankhenry.com/tools/speed-to-lead-calculator) | How fast your team answers new leads, and what the delay costs. Runs in the browser. | [Source](https://github.com/shenrydev/speed-to-lead-calculator) |
| [CRM Dedupe Auditor](https://seankhenry.com/tools/crm-dedupe-auditor) | Finds likely duplicate records in a CRM export and says why each pair matched. Runs in the browser. | [Source](https://github.com/shenrydev/crm-dedupe-auditor) |
| [Rev Share and Payout Calculator](https://seankhenry.com/tools/rev-share-payout-calculator) | Partner payouts, tiers, holds and statements from one file. Runs in the browser. | [Source](https://github.com/shenrydev/rev-share-payout-calculator) |
| [Dedupe CLI](https://seankhenry.com/tools/dedupe-cli) | The duplicate finder as a terminal command, with merge plans and cleaned files. | [Source](https://github.com/shenrydev/Dedupe-CLI) |
| [GTM Agent Skills](https://seankhenry.com/tools/gtm-agent-skills) | Skills that teach a coding agent common RevOps jobs. | [Source](https://github.com/shenrydev/gtm-agent-skills) |
| [GTM MCP Server](https://seankhenry.com/tools/gtm-mcp-server) | A read-only local MCP server with tools for CRM exports. | [Source](https://github.com/shenrydev/GTMMCPserver) |
| [Awesome GTM Engineering](https://seankhenry.com/tools/awesome-gtm-engineering) | A curated list of open source GTM tools, with the license on every entry. | [Source](https://github.com/shenrydev/awesome-gtm-engineering) |
| [Agent Guardrail Starter](https://seankhenry.com/tools/agent-guardrail-starter) | A plan, limits, approval, a receipt and an undo between an automated agent and changes to your CRM records. | [Source](https://github.com/shenrydev/agent-guardrail-starter) |
| [GTM Systems Scorecard](https://seankhenry.com/tools/gtm-systems-scorecard) | Grades your go-to-market systems across six areas and ranks your own gaps. Runs in the browser. | [Source](https://github.com/shenrydev/GTM-Systems-Scorecard) |
| [ICP Account Scorer](https://seankhenry.com/tools/icp-account-scorer) | Scores every account in a CSV from 0 to 100 against your ideal customer profile, with a tier and the reasons. Runs in the browser. | [Source](https://github.com/shenrydev/ICP-account-scorer) |
| [Reverse Funnel Calculator](https://seankhenry.com/tools/reverse-funnel-calculator) | Works backwards from a revenue target to the deals, meetings and leads it takes, and the date each must exist by. Runs in the browser. | [Source](https://github.com/shenrydev/reverse-funnel-calculator) |
| [Pipeline Coverage Calculator](https://seankhenry.com/tools/pipeline-coverage-calculator) | Whether you have enough pipeline to hit the number, and how much more you need if not. Runs in the browser. | [Source](https://github.com/shenrydev/pipeline-coverage-calculator) |
| [Account Research Brief](https://seankhenry.com/tools/account-research-brief) | Paste what you already have about one account and get a one-page brief with fixed sections, every signal quoted from your own text. Runs in the browser. | [Source](https://github.com/shenrydev/account-research-brief) |
| [Call Transcript to CRM Notes](https://seankhenry.com/tools/call-transcript-to-crm-notes) | Paste one sales call transcript and get CRM-ready notes with fixed sections, every next step quoted from the transcript. Runs in the browser. | [Source](https://github.com/shenrydev/call-transcript-to-crm-notes) |
| [Sales Capacity Planner](https://seankhenry.com/tools/sales-capacity-planner) | How many reps you need, hired by when, to hit the number, from your own quota, ramp, attrition and hiring plan. Runs in the browser. | [Source](https://github.com/shenrydev/sales-capacity-planner) |
| [CAC Payback and LTV Calculator](https://seankhenry.com/tools/cac-payback-ltv-calculator) | What a customer costs to win, how long it takes to earn that back, and what a customer is worth, with the definition used shown. Runs in the browser. | [Source](https://github.com/shenrydev/cac-payback-ltv-calculator) |
| [Sales Commission Calculator](https://seankhenry.com/tools/sales-commission-calculator) | What each rep is paid on a set of closed deals under a tiered plan, with quota, tiers, a cap and a draw, and the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/sales-commission-calculator) |
| [Discount Impact Calculator](https://seankhenry.com/tools/discount-impact-calculator) | What a discount does to margin per deal and how many more deals it takes to make the same total margin, with the working shown line by line. Runs in the browser. | [Source](https://github.com/shenrydev/discount-impact-calculator) |
| [Outbound Math Calculator](https://seankhenry.com/tools/outbound-math-calculator) | How many accounts, contacts, replies and touches it takes to hold the meetings you need, from your own rates, with a check against the team's time. Runs in the browser. | [Source](https://github.com/shenrydev/outbound-math-calculator) |

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE). The bundled server carries its own copy of the same license in `server/LICENSE`.
