# Changelog

## 0.6.0

Commission, a comparison of two exports and a renewal calendar, as skills and as tools, a week over week comparison in the weekly review, and a doctor command. The plugin now has twenty-four skills, each one a slash command, eighteen copied scripts, one script of its own and twenty-two read-only tools.

- The bundled server moves to GTM MCP Server 0.7.0, with four new tools. `sales_commission` works out what each rep is paid under a commission plan you give, in exact cents, from deals in a file or a list of at most 100 deal rows. `compare_exports` compares two exports of the same records by a record ID column and lists the records added, removed and changed. `renewals` lays out the renewals in an export of accounts by month, with the ones inside a notice period you give. `suggest_mapping` reads the headers of one file and says which column each tool would use and which tools the file does not fit.
- The copied skills move to GTM Agent Skills 0.7.0, with three new skills, `sales-commission`, `snapshot-diff` and `renewal-calendar`. Each has a script and a sample. Their instruction files are adapted for the plugin like the others: the script runs from the skill folder, each names its matching tool, and each lists where the script and the tool differ, with the numbers the samples give.
- Each of the three new skills keeps its logic in one file beside its script: `commission-plan.js`, `export-diff.js` and `renewal-calendar.js`. Each is the same file, byte for byte, as the copy in `server/lib/`, and a test holds them equal. On the made-up sample deals the commission script and tool both pay $101,930 on $1,427,833.34 of bookings with marginal tiers, and $111,930 with retroactive tiers. The diff script and tool both report 2 records added, 2 removed, 6 changed and 4 unchanged. The renewals script and tool both count 15 renewals in the window as of 2027-02-15.
- Where a script and its tool differ is written down in the README, the skills and the agent. The renewals script falls back to the machine's date when `--today` is left out, and the tool requires `as_of`: on the sample the script run on 2026-12-31 with no date counts 14 renewals where both count 15 as of 2027-02-15. The commission tool takes the deals as a list as well as a file, and a list of 101 rows is refused. The compare tool lists at most 50 records of each kind and saves nothing.
- The `weekly-revops-review` skill gains an optional week over week comparison. Give it last week's export of one of this week's files and it calls `compare_exports` and lists the records added, removed and changed, and the columns that changed most. It never says whether a change is good or bad, and it never picks last week's file itself. When no earlier file is given, the summary says "Week over week comparison: not run." with the reason. The summary now has eleven parts: the comparison is part 9, the top actions part 10 and what was not checked part 11.
- New skill `doctor`, the command `/revops:doctor`. It runs one script, `skills/doctor/scripts/doctor.js`, that reports pass or fail in plain words for six checks: the Node version, the exports folder, its data files, its rules and rubric files, the plugin's own settings files, and the bundled server starting and listing its tools. It only reads, uses no network and starts no other program. The exit code is 0 when every check passed, 1 when one failed and 2 when it could not run. It is the first program in the plugin that is not a copy, so it is not in `upstream.json`, and the security tests hold it to its own short list of modules and read calls.
- The `explain-my-export` skill and the `revops-analyst` agent know the new checks and the `suggest_mapping` tool.
- Four new sample files, copied from the server: `commission-deals.csv`, `export-before.csv`, `export-after.csv` and `renewals.csv`. The sample folder now holds eighteen files.
- `upstream.json` records the new commits, the new versions and the SHA-256 of every new or changed file: 150 files, of which 29 are new and 6 changed. The copy of `lib/match.js` is unchanged.
- The README table of other tools gains the Sales Commission Calculator.
- Still no dependencies, no hooks and no network code. The server still writes nothing.

Nothing changes in the results of the checks that were already there, except for the fixes listed under Fixed. Apart from those fixes, the only changed copies of existing code are the server's start file and package file, its tool list, and three files that now share their header names with the new mapping tool.

### Fixed

The copies were synced again to both upstream projects after a code review of their 0.7.0 versions. The version numbers are the same. The commits are new, and some results change.

- Row numbers are the rows of the file. Blank rows were dropped before rows were numbered. Every row number a tool or a script gives is now the row a spreadsheet program shows, blank rows counted, and `explain_match` takes its `row` the same way. A file with no blank rows gives the same numbers as before.
- Hidden characters. Zero width characters, the invisible operators U+2060 to U+2064, the soft hyphen and the Unicode tag characters are taken out of everything a tool returns or a script prints.
- A saved CSV. A cell with a semicolon, a tab or a pipe is now saved in quotes, and a cell is guarded part by part: every part before or after a comma, a semicolon, a tab, a pipe or a line break that starts, after any spaces and quote marks, with `=`, `+`, `-` or `@` gets a `'` in front of it. So `x;=cmd` is saved as `x;'=cmd`. An earlier fix in this version put one `'` at the start of the whole cell, which left the part after the semicolon a live formula in a spreadsheet program set to split on semicolons. A cell that is a plain signed number or a phone number as a whole is left as typed. The `'` is text in the saved file and shows in those parts.
- Commission, below the threshold with bookings below zero. The rule is unchanged: commission is zero and no commission below zero is carried forward. The result no longer prints an amount "not paid" for such a rep. It says no commission is paid and no commission below zero is carried forward, which speaks of commission only: a draw and a balance brought forward are still settled, so such a rep can still have a draw top-up, a balance carried forward and a payout. No figure changed.
- Commission, the team's amount not paid. A rep below the threshold with bookings below zero lowered it: $8,000 not paid for one rep and -$20 from the tiers for such a rep gave "$7,980 not paid". The amount is now added rep by rep, only where the threshold or the cap took commission off, so it stays $8,000. What such a rep was not charged is named beside it, as in "$8,000 not paid. -$20 below the threshold not charged", and the structured result has the new key `team.notCharged` next to `team.notPaid`. No payout changed. This came from one more commit in each upstream project: the two copies of `commission-plan.js` changed, `upstream.json` records the two newer commits and the new SHA-256, and the upstream tests for it come along.
- Commission, amounts. In a file, an amount or a split percent with more than two digits after the decimal point is left out and named, zeros included, so `1.200` is left out like `1.234`. A plan and deals whose commission, payout or team total would pass 50,000,000,000,000.00 are refused. Up to that amount every number in the structured result is the figure in the text, to the cent.
- Commission, the plan. The `sales_commission` tool now lets the first tier leave out its `from`, as the script always did. A date and a deal name are accepted and checked but not used in the result, and the skill now says so.
- Comparison of two exports. When the two sides of a changed cell are shown the same, the line says where they first differ, or that they differ only in spacing or in characters that do not show. When the two ID columns have different headers, a column with the header of the other file's ID column is listed as not compared, with the reason. The newer file's ID header is matched in the older file as text, so a header such as `7` is not read as a position. `--id none` and `--before-id none` are refused in plain words.
- Renewals. An amount with more than two decimal places is never rounded. It counts as an amount that could not be read. Amounts that add up to more than 50,000,000,000,000 are refused with a plain message, because a total that large cannot be given exactly.
- Comparison of two exports, IDs that look the same. A listed ID that holds characters that do not show says how many, and an ID shown as the same text as another ID says so, in the text and in the structured result (`idCharactersNotShown`, `idShownLikeAnother`).
- The bundled server, links. A link inside the exports folder told whether a path outside it exists: one answer for a file that was there and another for one that was not. Both now get "is outside the root folder". `explain_match` given a blank row before the first record now says it is a blank row.
- These came from one more commit in each upstream project. 28 of the 150 copied files changed, none added or removed, `upstream.json` records the two newer commits and the new SHA-256, and the changed upstream tests come along.
- `upstream.json` records the two new commits and the SHA-256 of the 75 copied files that changed, out of 150. No file was added or removed. The copy of `lib/match.js` is unchanged. The changed upstream tests come along, with a new file of tests for these fixes in `test/server` and in `test/skills`.
- The instruction files of seven skills, and of `crm-dedupe`, say how rows are numbered and carry the points above. SECURITY.md gains the rows on hidden characters and on cells with a semicolon, and now gives one count of the doctor's file system calls: two calls, `readdirSync` and `readFileSync`, each in two places.
- The doctor, the server's start file. With an empty or broken `server/bin/gtm-mcp.js` the doctor passed all six checks, because it only looked that the file was there. Check 5 now reads the start file as text and fails when it is empty or does not load the server's code and call it. The file is never run. The lines of checks 5 and 6, the README and the skill now say what is done: the server's code runs inside the doctor's process, the start file is read, and the server is not started as a separate program. An error that only happens when the start file runs is still not seen.
- The doctor, bundled files that are empty or changed. An empty `server/lib/csv.js`, or any other file of the server the doctor does not load itself, still gave "All 6 checks passed" while the real server failed every file tool. A start file with the right words inside a text, with a line that is not JavaScript added, or with `process.exit(1);` at its top passed the check of its text. Check 5 now reads `upstream.json` and all 150 files it lists and compares the SHA-256 of each, with Node's built-in `node:crypto`, used for `crypto.createHash` and nothing else. A file that is missing or changed is named, the first five and then a count, and so is a file in a bundled folder that is not on the list, other than the doctor's own script. Check 6 is then not run. The doctor still has six checks. The passing line of check 5 now ends "All 150 bundled files listed in upstream.json were read and match their SHA-256, and no other file is in the bundled folders."
- The doctor, a server file that loads and exports nothing. An empty `server/lib/files.js`, or one that exports `{}` or `null`, stopped the doctor with a stack trace before it printed anything, `--help` included, and an empty `score.js` or a `stdio.js` that exports `null` gave exit code 2 with no file named. What each of the six files exports is now looked at before it is used, a miss counts as "could not be loaded" with the file named, a file is loaded after the files it loads so the broken one is the one named, and `--help` no longer depends on any file of the server.
- The doctor, the last line. It said "Check 6 ran the bundled server's code inside this process" when check 6 was not run, as with no folder. It now says that only when check 6 ran the code, and otherwise "Check 6 did not run the bundled server's code, so this run does not show that the server's code works on your exports folder." `--json` carries the same as `serverCodeRan`.
- The doctor's file system calls are still two, `readdirSync` and `readFileSync`, now each in three places. The guard test allows exactly one more module, `node:crypto`, on one line, and fails if the name `crypto` is used for anything but `crypto.createHash(`.
- The doctor, a broken server file. A file under `server/lib` that was broken or missing, or a Node too old to read one, gave a stack trace and no answer line. The files are now loaded inside a try. Check 6 fails in plain words and names the file, checks 3 and 4 are reported as not checked, and the Node check and the settings check still run.
- The doctor, `.mcp.json`. A changed `.mcp.json` with an extra argument, an `env` block, a second server or a start file from another folder passed check 5. It must now be exactly the entry the plugin ships, and the line names what differs.
- The doctor, limits. Check 4 stopped at 200 `.json` files, at 20,000 files and folders and at folders more than 7 levels down, and still said the files were valid, and check 3 said no data file was found without saying how far it looked. A check that reached a limit now says so, and the `--json` result marks it with `capped`. A limit by itself does not fail check 4. The README and the skill no longer say "every" `.json` file.
- The doctor, file names. A `.json` file whose name is not valid UTF-8 was reported as missing, and a file under a path of more than 1,024 characters was not named. Both are now named, and the first is said to have a name that cannot be read as text.
- The doctor, the folder. A real folder whose name holds `${` was treated as a setting that is not filled in. Only the setting's own placeholder is now treated that way.
- The test that holds the doctor to reading only now counts every use of the name `fs` against its four read calls, and refuses `eval`, `Function(`, `import(`, `process.binding` and `child_process`, so a write through another name for the module fails the test.

## 0.5.0

Commands for capacity and unit economics, as skills and as tools. The plugin now has twenty skills, fifteen scripts and eighteen read-only tools.

- The bundled server moves to GTM MCP Server 0.6.0, with two new tools. `sales_capacity` works out what a sales team is expected to book in a period from your own quota, attainment, ramp, non-selling time, seasonality, attrition and planned hires, the gap to a target, how many more hires close it, and the latest month each can start. `cac_payback_ltv` works out customer acquisition cost, gross margin payback beside simple revenue payback, the break-even month, expected lifetime, lifetime value capped, uncapped and discounted, and LTV to CAC. Both read no file, take only your own numbers and hold no benchmarks.
- The copied skills move to GTM Agent Skills 0.6.0, with two new skills, `sales-capacity` and `cac-payback-ltv`. Each has a script and a sample. Ask for a capacity plan, or for CAC payback and LTV, and the skill uses the matching tool when the numbers come from the conversation. When the tool is not available, or you already have a file of the numbers, it runs its script.
- Each of the two skills keeps its math in one file beside its script, `capacity-plan.js` and `ltv-model.js`. Each is the same file, byte for byte, as the copy in `server/lib/`, and a test holds them equal, so the script and the tool give the same report on the same numbers. On the sample plan both are short by $1,067,281 and need 3 more hires. On the sample numbers both give a CAC of $4,500 and a gross margin payback of 11.3 months.
- The `explain-my-export` skill and the `revops-analyst` agent know the two new checks.
- `upstream.json` records the new commits, the new versions and the SHA-256 of every new or changed file. The copy of `lib/match.js` is unchanged.
- The README table of other tools lists every tool in the series.

Fixes from a code review of the plugin's own words:

- The `revops-analyst` agent no longer says that the skill scripts do the same checks as the tools. It now names where the two differ, with the numbers the samples give. For funnel conversion, a lost record with no usable furthest stage is counted in the first stage by the script and left out by the tool, so on `sample/deal-history.csv` the script reports a first stage rate of 83.3% from 48 records that reached Qualification, and the tool 87.0% from 46 placed records. For lead routing, the tool reports 12 of 30 leads with a problem and the script 9 of 30. The agent is told to repeat the "Columns used" line of every result and to say which path produced each number. The README and the `funnel-conversion` skill say the same, and a test runs both paths and holds the wording to what they print.
- Every skill that runs a script, and the agent, now says how to pass a value taken from a file to a command: in single quotes, stop and ask the user when it holds a single quote, a backtick or a dollar sign, and name a column by its position when its header looks odd. The line is the one GTM Agent Skills 0.6.0 added to its own skills. The skills that only call tools run no command and do not carry it.

Results that change in this version, from the fixes in the two copied projects. Check any saved numbers against a new run:

- Pipeline hygiene and the forecast check, as scripts and as tools, now count a stage as closed when it has the whole word closed, won or lost anywhere in it, such as "7 - Closed Won". Before, the stage had to start with "Closed", or be "Won" or "Lost". Pipeline coverage already worked this way, so the three agree.
- The `sales_cycle` tool now reads won and lost from whole words, so a numbered stage such as "7 - Closed Won" is measured, and its result states the rule in `Won means` and `Lost means` lines. The sales cycle script also reads "win", "loss" and values written with an underscore.
- The funnel script, the sales cycle script and the coverage script guess their columns from the same header lists as the tools. The funnel script now finds the "Furthest Stage" column in `sample/deal-history.csv` on its own and places 12 of the 14 lost records by it.
- A file with the same header more than once: the first keeps its name and each repeat gets a number that no other header in the file has.
- `max_shared` in `find_duplicates` and `explain_match` has a maximum of 2,000, and a call that asks for too much comes back with a plain message.

## 0.4.0

Three new checks, as skills and as tools. The plugin now has eighteen skills and sixteen read-only tools.

- The bundled server moves to GTM MCP Server 0.5.0, with three new tools. `pipeline_coverage` reads an export of open deals and works out the gap to target, the coverage you have and the coverage your own win rate calls for, the pipeline that cannot close in time, the new deals needed and the last day to create one. `reverse_funnel` works back from a revenue target to the count each stage needs at your rates. `systems_scorecard` scores answers to thirty fixed questions in six areas and ranks the gaps into a 90 day plan. The last two read no file.
- The copied skills move to GTM Agent Skills 0.5.0, with three new skills, `pipeline-coverage`, `reverse-funnel` and `gtm-systems-scorecard`. Each has a script and a sample. Their instruction files are adapted for the plugin like the others: the script runs from the skill folder, and each names its matching tool and says where the two differ.
- The scorecard skill keeps its thirty questions in `questions.js`, beside its script. It holds data and loads nothing. The plugin now has thirteen scripts.
- The `weekly-revops-review` skill also runs pipeline coverage on the open deals when you give it a target, your own win rate, your cycle length and the last day of the period. When you do not, the summary says "Pipeline coverage: not run." with the reason. It never supplies one of those numbers.
- Both copies carry the review fixes made to the two projects after their 0.5.0 work. Pipeline coverage counts a stage with the whole word closed, won or lost anywhere in it as closed, reads currency codes, a comma as the decimal mark and dates with a month name, works day first dates out from the file and says in the result which order it used. A percent is not read as an amount. `reverse_funnel` shows a small deal size, rate or figure with enough places that it never prints as 0, and checks stage names as they are shown. The scorecard says that its first steps are suggestions for a person, in the tool's `note` field and in the script's report and JSON as `firstStepsNote`. The `reverse-funnel` and `gtm-systems-scorecard` skills state one rule for the input file: never edit a file the user gave, and correct a file written for the skill only after the user agrees.
- The `explain-my-export` skill and the `revops-analyst` agent know the three new checks.
- One new sample file, `sample/open-deals.csv`, copied from the server. The sample folder now holds fourteen files.
- `upstream.json` records the new commits, the new versions and the SHA-256 of every new or changed file. The copies of `lib/files.js` and `lib/match.js` are unchanged.
- The README list of other tools in the series lists every tool, and its first line no longer counts them.
- Still no dependencies, no hooks and no network code. The server still writes nothing.

## 0.3.0

Two new checks, as skills and as tools. The plugin now has fifteen skills and thirteen read-only tools.

- The bundled server moves to GTM MCP Server 0.4.0, with two new tools. `funnel_conversion` counts how many records reached each stage, in the stage order you give, and the share that went on to the next. `sales_cycle` measures the median and 90th percentile days from the created date to the close date for won and lost deals, overall and by one column.
- The copied skills move to GTM Agent Skills 0.4.0, with two new skills, `funnel-conversion` and `sales-cycle-length`. Each has a script and a sample. Their instruction files are adapted for the plugin like the others: the script runs from the skill folder, and each names its matching tool.
- The `weekly-revops-review` skill also runs funnel conversion and sales cycle length when the exports folder has an export of open and closed opportunities with their dates. When it does not, the summary says "not run" for each, with the reason. It asks for the stage order and does not guess it.
- The `explain-my-export` skill and the `revops-analyst` agent know the two new checks.
- One new sample file, `sample/deal-history.csv`, copied from the server. The sample folder now holds thirteen files.
- `upstream.json` records the new commits, the new versions and the SHA-256 of every new or changed file. The copies of `lib/files.js` and `lib/match.js` are unchanged.
- The README list of other tools in the series now has eight tools.
- Still no dependencies, no hooks and no network code. The server still writes nothing.

## 0.2.0

The bundled server moves to GTM MCP Server 0.3.0. The plugin now has eleven read-only tools.

- New tool `explain_match`: why one record is, or is not, in a duplicate group. It shows the cleaned values the record is matched on, the rows it is tied to and on which values, and whether each tie is strong on its own.
- `find_duplicates` and `explain_match` take `ignore_values`: up to 100 values that must never link records, such as a shared switchboard number, a shared mailbox or a parent company's website.
- The `crm-dedupe` skill tells the agent to pass `ignore_values` when you name such a value, and to call `explain_match` when you ask why two records were grouped. The `crm-health-check` skill and the `revops-analyst` agent say the same.
- `server/lib/match.js` is now the matching engine shared with the Dedupe CLI and the CRM Dedupe Auditor. Results on the sample files are unchanged.
- The copied skill files are recorded against GTM Agent Skills 0.3.1. They are the same files, byte for byte, as before.
- `upstream.json` records the new commits and the new SHA-256 of each changed file.

Also in this version, from changes made since 0.1.0 without a new version number:

- The win and loss script is corrected. A stage that says not won is counted as a loss, and an amount below zero counts as 0.
- The server's help text lists every tool.
- The plugin has a listing icon, and a test holds it to its exact bytes.
- The tests run on Linux and Windows only.
- A contributing guide and issue templates are added.

## 0.1.0

First version.

- Thirteen skills: ten from GTM Agent Skills 0.3.0 and three new ones, `weekly-revops-review`, `crm-health-check` and `explain-my-export`.
- The GTM MCP Server 0.2.0 is bundled under `server/` with its ten read-only tools. It is started with the exports folder you set and reads nowhere else.
- One subagent, `revops-analyst`.
- The `crm-dedupe` skill is rewritten for the plugin. It audits with the bundled `find_duplicates` tool and downloads nothing. Writing a cleaned file is out of scope.
- One setting, the exports folder.
- Twelve made-up sample files in `sample/`.
- `upstream.json` records the SHA-256 of every copied file, and a test compares them.
- No dependencies, no hooks, no install scripts and no network code.
