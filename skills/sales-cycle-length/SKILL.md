---
name: sales-cycle-length
description: Measures how many days deals take to close in a CSV export of opportunities. Reports the median and the 90th percentile of days from the created date to the close date for won deals and for lost deals, overall and for each value of one column the user picks such as segment or owner, with a warning where there are too few deals to compare. Flags every row whose close date is before its created date and leaves it out of the numbers. Use when the user asks for sales cycle length, days to close, time to close, deal velocity by segment, or asks "how long do our deals take" or "do enterprise deals take longer". Runs a local script on a file the user names. It describes deals that already closed, predicts nothing and nothing is uploaded.
---

# Sales cycle length

Measure the days from created to closed for won and for lost deals, overall and by one column.

## When to use this

- The user has a CSV export of opportunities with a created date, a close date and a stage or outcome, and wants to know how long deals take.
- The user wants to compare cycle length across segments, owners or sources.
- The user wants to find deals with dates that cannot be right, such as a close date before the created date.

Do not use it to forecast a close date, to judge a rep, or to explain why a deal was slow. It counts days between two dates as the records hold them.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export closed opportunities from their CRM as CSV with stage, created date, close date and segment.
2. Which one column to compare on, such as Segment or Owner. If they do not care, leave it out.
3. Only if they want one period: a first and last close date.
4. Only if the file spells them another way: the values that mean won and lost.

Do not ask about column names up front. The script guesses them and prints what it used.

## Run it

The script is `scripts/cycle.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/cycle.js" "/path/to/opportunities.csv" --by Segment
```

The plugin's MCP server also has a read-only tool, `sales_cycle`, that works on files in the exports folder. Use this script when the file is somewhere else, when the user wants one period with `--from` and `--to`, or when the user wants a saved file with `--out`. The tool prints the deal count beside each number and does not mark a small sample.

Useful options:

- `--by Segment` shows the days for each value of one column, won and lost apart.
- `--won "Closed Won,Signed"` and `--lost "Closed Lost,Disqualified"` name the values that mean each outcome, matched exactly. By default a value with the word "won" in it is won, and one with the word "lost" in it is lost, so "7 - Closed Won" counts. "Not won" counts as lost. A value that is only "win" or "loss" counts too.
- `--from 2026-07-01` and `--to 2026-09-30` count only deals closed between those days, both included.
- `--min-sample 20` changes how many deals a line needs before it is shown without a small-sample warning. The default of 10 is a setting, not a standard.
- `--out counted-deals.csv` saves every counted and flagged deal with "Outcome", "Days to close" and "Problem" columns. Offer this when the user wants to fix the flagged rows or check which deals were counted.
- `--day-first` reads 3/4/2026 as 3 April. `--limit 25` prints more flagged rows and group values. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/cycle.js" "${CLAUDE_SKILL_DIR}/sample/opportunities.csv" --by Segment
```

## Check the columns first

Read the "Columns used", "Won means" and "Lost means" lines before anything else.

- If a column was not picked up or was guessed wrong, name it by header text or position: `--created "Open Date"`, `--close-date 7`, `--outcome Status`.
- The script stops when it finds no outcome, created or close date column. It needs all three.
- `--name` picks the column printed beside a flagged row. Pass `--name none` to print row numbers only.
- If the won and lost lines do not match how the user names closed deals, rerun with `--won` and `--lost`.

## How to read the output

- The "Deals" line splits the file into counted, flagged, left out and not closed. Open deals are never counted.
- Days are whole days between the created date and the close date. A deal created and closed on the same day is 0.
- "Median" is the middle deal. Half the deals closed in that many days or fewer.
- "90th percentile" is the smallest number of days that at least 90% of the deals are at or below. It shows the slow end without letting one extreme deal set it. With few deals it is close to the longest.
- "small sample" marks a line with fewer deals than `--min-sample`. With that few, a few deals move the numbers a lot.
- "Close date before created date" lists rows whose dates cannot both be right. They are left out of every number. Often the created date was reset by an import or the close date was typed wrong.
- "Left out" counts won or lost deals with a date that is empty, could not be read, or is outside the period.

## What to report back

Keep it short and lead with how many deals were counted.

1. One line: the median and the 90th percentile for won deals, and the same for lost deals.
2. The same by group, naming first the lines that are not marked small sample.
3. The rows with a close date before the created date, by row number, and that they were left out.
4. What else was left out, and any small sample.
5. An offer to save the counted and flagged deals with `--out`.

Report a difference between groups as what the file shows. Do not say why one group is slower.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never fix or drop a flagged row yourself, and never guess which of its two dates is wrong. Show it to the user.
- Never compare groups on a line marked small sample, and never present the default of 10 deals as a standard.
- Never call a cycle length good or bad against an industry figure. The script has none, and neither do you.
- Never predict when an open deal will close from these numbers, and never judge an owner from them. The mix of deals each one holds differs.
- Never change anything in the CRM. This skill reads an export.
- Say plainly what was not checked: flagged rows, deals left out for a missing or unreadable date, deals outside the period, small samples, that the created date is whatever the CRM holds, and that the script only knows what is in the file.
