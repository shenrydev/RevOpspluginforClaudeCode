# Changelog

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
