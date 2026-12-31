---
name: forecast-check
description: Checks whether each open deal's forecast category is supported by its own record, in a CSV export of opportunities. Flags commit and best case deals with a close date in the past or after the period ends, no close date, no recent activity, no next step or no amount, and commit deals still in an early stage, then totals deals and amounts by category, by problem and by owner. Use when the user asks to check or scrub the forecast, review commit deals before a forecast call, find sandbagged or unsupported forecast categories, or asks "does our commit hold up" or "which commit deals look wrong". Runs a local script on a file the user names. It checks record keeping only, never predicts which deals will close and nothing is uploaded.
---

# Forecast check

Find the deals whose forecast category says more than the record does, and total what is at stake.

## When to use this

- The user has a CSV export of open opportunities with a forecast category column and wants it checked before a forecast call.
- The user wants to know how much of the commit or best case number rests on records that are out of date.

Do not use it to forecast revenue, to say whether a deal will close, or to produce a number to commit to. It checks record keeping only. It does not predict anything. Say so every time you report results.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export open opportunities from their CRM as CSV with forecast category, stage, amount, close date, last activity date, next step and owner.
2. The date to measure from. Use today's date unless they say otherwise, and always pass it with `--today` so the same file gives the same answer later.
3. The last day of the period being forecast, for `--period-end`. Do not guess it from the calendar. Fiscal periods differ. Without it, close dates after the period are not checked, and you must say so.
4. Their open stages in order, earliest first, for `--stages`. If they do not give them and the file has a probability column, the script works the order out from it and prints what it did.
5. Only if they bring it up: how many days without activity counts as stale (default 30). That is a setting, not a standard.

Do not ask about column names or category spellings up front. The script guesses them and prints what it used.

## Run it

The script is `scripts/forecast.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/forecast.js" "/path/to/opportunities.csv" --today 2026-12-15 --period-end 2026-12-31
```

The plugin's MCP server also has a read-only tool, `check_forecast`, that works on files in the exports folder. Use this script when the file is somewhere else, or when the user wants a saved file with `--out`.

Useful options:

- `--stages "Qualification,Discovery,Proposal,Negotiation"` gives the stage order. The first half counts as early for a commit deal. `--commit-from Proposal` names the earliest stage that supports commit.
- `--commit-probability 60` is for a file with a probability column and no `--stages`. A stage whose median probability is under that number is early. The default is 50.
- `--commit "Commit,Likely"` and `--best-case "Upside,Probable"` name the values that mean each category when the file spells them another way. `--pipeline` and `--omitted` do the same.
- `--stale-days 21` changes the activity limit.
- `--closed "Closed Won,Closed Lost,Disqualified"` names the stages that mean a deal is closed. By default a stage is closed when it has the whole word "closed", "won" or "lost" anywhere in it, such as "7 - Closed Won". Pass this list when an open stage has one of those words.
- `--out flagged-forecast.csv` saves every flagged row with "Category read as" and "Problems" columns. Offer this when there are more flagged rows than fit on the screen.
- `--day-first` reads 3/4/2026 as 3 April. `--limit 25` prints more rows. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/forecast.js" "${CLAUDE_SKILL_DIR}/sample/opportunities.csv" --today 2026-12-15 --period-end 2026-12-31
```

## Check the setup lines first

Read the lines at the top of the output before anything else.

- "Columns used": if a column was missed or guessed wrong, name it by header or position, or pass `none` to turn it off. Column options: `--category`, `--name`, `--stage`, `--amount`, `--close-date`, `--last-activity`, `--next-step`, `--owner`, `--probability`.
- "Categories read as" lists the spellings each category is read from. "Other values in the category column" lists what was not recognized. Ask the user what those mean, and rerun with `--commit` or `--best-case` if one of them belongs there.
- "Stage order" and "Early for a commit deal" show what counts as early and where that came from. If the order was worked out from probabilities, show it to the user and ask if it is right.
- "Period ends" must show the user's date. If it says "not given", ask for it.

## How to read the output

- Only commit and best case deals are checked. Pipeline, omitted, other and empty categories are totalled and marked "not checked".
- "Commit deals with a problem" counts each deal once. In the problem table a deal with two problems is on both lines, so do not add the lines together.
- "Commit in an early stage" applies to commit deals only.
- "Amount" is the sum of the amount column in whatever currency the file uses. Nothing is converted. If the file mixes currencies, say the totals are not meaningful.
- The amount flagged is the amount on deals with a record problem. It is not an estimate of what will slip or be lost.
- "Could not read" counts cells with a date, amount or probability the script was not sure of. Those cells were skipped, not guessed.
- In the owner table each cell is the amount, then the number of deals in brackets.
- Row numbers are the rows of the file as a spreadsheet program numbers them, blank rows counted, with the header on row 1 unless blank rows come before it.

## What to report back

Keep it short and lead with what to do.

1. One line: the commit total, and how much of it sits on deals with a record problem. The same for best case.
2. The two or three biggest problems, with counts and amounts taken from the output.
3. Who owns the most flagged commit amount.
4. The worst few deals by name, with their problems.
5. What was not checked, any other category values, and any "Could not read" counts.
6. The sentence: this checks record keeping only and does not predict which deals will close.
7. An offer to save the flagged rows with `--out`.

Suggest next actions per problem in plain words: update the close date, set a next step, log the latest activity, or move the deal to the category the record supports. Say that these are for the deal owners to judge.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never call any figure a forecast, a prediction, a probability of closing or an amount at risk of being lost. The script reads records. It knows nothing about the buyer.
- Never say a deal will slip or will not close, or that an owner is sandbagging. Say what the record shows.
- Never present the 30 day limit, the probability limit of 50, or "the first half of the stages" as an industry standard. They are settings.
- Never change a forecast category or anything else in the CRM. This skill reads an export.
- Say plainly what was not checked: any "Not checked" line, categories that were only totalled, unreadable cells, and that the script only knows what is in the file.
