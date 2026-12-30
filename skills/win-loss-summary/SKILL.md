---
name: win-loss-summary
description: Summarizes won and lost deals in a CSV export of closed opportunities. Reports the win rate by number of deals and by amount, the days from created to closed for won and for lost deals, the most common loss reasons, and the win rate for each value of one column the user picks such as source or owner, with a warning where there are too few deals to read a rate from. Use when the user asks for a win loss summary, a win rate, why deals are being lost, how long deals take to close, or asks "which source wins most" or "what is our win rate this quarter". Runs a local script on a file the user names. It describes past deals, predicts nothing and nothing is uploaded.
---

# Win loss summary

Count what was won and lost in a period, how long it took, and what the loss reasons say.

## When to use this

- The user has a CSV export of closed opportunities and wants a win rate, cycle length or loss reasons.
- Before a quarterly review, to compare sources, owners or segments on closed deals.
- The user wants the same summary for a fixed period, so it can be compared later.

Do not use it to forecast, to judge a rep, or to explain why a deal was lost. It counts what the records say. A loss reason is whatever was typed into the CRM.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export closed opportunities from their CRM as CSV with stage, amount, created date, close date, loss reason, source and owner.
2. The period. Ask for a start and an end day, or a number of days. If they want everything in the file, use today's date as the last day, and always pass it with `--today` so the same file gives the same answer later.
3. Which one column to compare win rates on, such as Source or Owner. If they do not care, leave it out.
4. Only if the file spells them another way: the values that mean won and lost.

Do not ask about column names up front. The script guesses them and prints what it used.

## Run it

The script is `scripts/win-loss.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/win-loss.js" "/path/to/opportunities.csv" --today 2026-12-15 --by Source
```

This skill has no matching MCP tool. The script is the only way to run it.

Useful options:

- `--from 2026-10-01` and `--to 2026-12-31` count only deals closed between those days, both included. `--to` defaults to the `--today` date.
- `--days 90` counts only deals closed in the 90 days up to `--today`. It is not used together with `--from` or `--to`.
- `--by Owner` shows the win rate for each value of one column.
- `--won "Closed Won,Signed"` and `--lost "Closed Lost,Disqualified"` name the values that mean each outcome. By default a value with the word "won" in it is won, and one with the word "lost" in it is lost. "Not won" counts as lost, and a value with both words is left out. An amount below zero counts as 0.
- `--min-sample 20` changes how many closed deals a rate needs before it is shown without a small-sample warning. The default of 10 is a setting, not a standard.
- `--out counted-deals.csv` saves every counted deal with "Outcome" and "Cycle days" columns. Offer this when the user wants to check which deals were counted.
- `--day-first` reads 3/4/2026 as 3 April. `--limit 25` prints more loss reasons and group values. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/win-loss.js" "${CLAUDE_SKILL_DIR}/sample/opportunities.csv" --today 2026-12-15 --by Source
```

## Check the columns first

Read the "Columns used", "Won means" and "Lost means" lines before anything else.

- If a column was not picked up, name it by header text or position: `--created "Open Date"`, `--loss-reason 7`.
- If a column was guessed wrong, name the right one, or pass `none` to turn it off: `--loss-reason none`.
- Column options: `--outcome`, `--amount`, `--close-date`, `--created`, `--loss-reason`.
- If the won and lost lines do not match how the user names closed deals, rerun with `--won` and `--lost`.
- A "Not checked" line means the file has no column for that part. Tell the user which parts did not run.

## How to read the output

- The "Deals" line splits the file into won, lost, not closed and left out. Open deals are never counted in a rate.
- "Period" is the range of close dates counted. "Left out" counts won or lost deals outside it, or with a close date that is empty or could not be read.
- "Win rate by deals" is won deals divided by won plus lost deals. "Win rate by amount" is the won amount divided by the won plus lost amount. A few large deals can pull the two far apart, so give both.
- Amounts are sums of the amount column in whatever currency the file uses. The script does not convert currencies. If the file mixes currencies, say the amount figures are not meaningful.
- "Days from created to closed" counts whole days between the two dates, for deals where both could be read. The average is pulled up by a few long deals. The median is the middle deal.
- "Loss reasons" are the values typed into the file, counted as written. "Price" and "Pricing" are two lines. "(no reason given)" is an empty cell.
- In the group table, "small sample" marks a value with fewer closed deals than `--min-sample`. With that few deals, one more win or loss moves the rate a lot.

## What to report back

Keep it short and lead with the period.

1. One line: the period, how many deals were won and lost, and the two win rates.
2. Days to close for won against lost, with the average and the median.
3. The top two or three loss reasons, with counts and their share of lost deals.
4. The win rate by group, naming first the values that are not marked small sample.
5. What was left out or not checked, and any "Could not read" counts.
6. An offer to save the counted deals with `--out`.

Report a difference between groups as what the file shows. Do not say why one group wins more.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never rank groups on a rate marked small sample, and never present the default of 10 deals as a standard.
- Never call a win rate good or bad against an industry figure. The script has none, and neither do you.
- Never say why deals were lost beyond the reasons in the file, and never predict a future win rate from this one.
- Never judge an owner from these numbers. The mix of deals each one holds differs.
- Never change anything in the CRM. This skill reads an export.
- Say plainly what was not checked: any "Not checked" line, deals left out of the period, unreadable cells, small samples, and that the script only knows what is in the file.
