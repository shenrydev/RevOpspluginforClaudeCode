---
name: pipeline-hygiene
description: Finds open deals that need attention in a CSV export of opportunities from your CRM. Flags deals with no recent activity, a close date in the past, no close date, no amount, no next step, no owner, or too long in one stage, then totals them by problem and by owner. Use when the user asks to clean up the pipeline, check pipeline hygiene, find stale or stuck deals, review open opportunities before a forecast call, or asks "which deals need attention" or "what is wrong with my pipeline". Runs a local script on a file the user names. Nothing is uploaded.
---

# Pipeline hygiene

Find the open deals that will make a forecast wrong, and say who owns them.

## When to use this

- The user has a CSV export of opportunities or deals and wants to know which ones need work.
- Before a pipeline review or forecast call.
- The user asks about stale deals, stuck deals, past close dates or missing fields.

Do not use it to forecast revenue or to judge whether a deal will close. It checks whether the record is kept up. It cannot tell if the deal is real.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export open opportunities from their CRM as CSV, with stage, amount, close date, last activity date, next step and owner.
2. The date to measure from. Use today's date unless they say otherwise, and always pass it with `--today` so the same file gives the same answer later.
3. Only if they bring it up: how many days without activity counts as stale (default 30), and how long in one stage counts as stuck (default 60). These are starting points, not standards. Use the user's own numbers when they have them.

Do not ask about column names up front. The script guesses them and prints what it used.

## Run it

The script is `scripts/pipeline.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/pipeline.js" "/path/to/opportunities.csv" --today 2026-12-15
```

The plugin's MCP server also has a read-only tool, `pipeline_hygiene`, that works on files in the exports folder. Use this script when the file is somewhere else, or when the user wants a saved file with `--out`.

Useful options:

- `--stale-days 21` and `--stage-days 45` change the two limits.
- `--closed "Closed Won,Closed Lost,Disqualified"` names the stages that mean a deal is closed. By default a stage is closed when it has the whole word "closed", "won" or "lost" anywhere in it, such as "7 - Closed Won". Pass this list when an open stage has one of those words.
- `--out flagged-deals.csv` saves every flagged row with a "Problems" column. Offer this when there are more flagged rows than fit on the screen.
- `--day-first` reads 3/4/2026 as 3 April.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.
- `--help` lists everything.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/pipeline.js" "${CLAUDE_SKILL_DIR}/sample/opportunities.csv" --today 2026-12-15
```

## Check the columns first

Read the "Columns used" line before anything else.

- If a column the user has was not picked up, name it. Use the header text or the position: `--last-activity "Last Touch Date"`, `--owner 9`.
- If a column was guessed wrong, name the right one, or pass `none` to turn that check off: `--stage-date none`.
- Column options: `--name`, `--stage`, `--amount`, `--close-date`, `--last-activity`, `--next-step`, `--owner`, `--stage-date`.
- A "Not checked" line means the file has no column for that check. Tell the user which checks did not run.
- If the "Closed stages" line does not match how the user names closed deals, rerun with `--closed`.

## How to read the output

- "Open deals with a problem" counts each deal once.
- In the problem table a deal with two problems is counted on both lines, so the lines add up to more than the total. Do not add them together.
- "Amount" is the sum of the Amount column for those deals, in whatever currency the file uses. The script does not convert currencies. If the file mixes currencies, say the totals are not meaningful.
- "Could not read" counts cells with a date or amount the script was not sure of. Those cells were skipped, not guessed.
- The owner table is sorted by flagged deals. "(no owner)" is deals with an empty owner cell.
- "Worst rows" lists the deals with the most problems first. Row numbers are the rows of the file as a spreadsheet program numbers them, blank rows counted, with the header on row 1 unless blank rows come before it.

## What to report back

Keep it short and lead with what to do.

1. One line: how many open deals, how many have a problem, and the amount on them.
2. The two or three biggest problems, with counts taken from the output.
3. Who has the most flagged deals.
4. The worst few deals by name, with their problems.
5. What was not checked, and any "Could not read" counts.
6. An offer to save the flagged rows with `--out`.

Suggest next actions per problem, in plain words: set a next step, move or correct the close date, close out deals nobody has touched. Say that these are suggestions for the deal owners to judge.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never present the default limits of 30 and 60 days as an industry standard. They are settings.
- Never say a deal is lost or will not close. Say what the record shows.
- Never change anything in the CRM. This skill reads an export.
- Say plainly what was not checked: any "Not checked" line, any unreadable cells, and that the script only knows what is in the file.
