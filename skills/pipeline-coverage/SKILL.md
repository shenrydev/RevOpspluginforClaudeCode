---
name: pipeline-coverage
description: Works out whether a CSV export of open deals is enough pipeline to reach a target. Shows the gap to target, the coverage the team has and the coverage it needs, which is 1 divided by its own win rate, the pipeline that cannot close in time, the weighted pipeline, the expected landing, and the new pipeline and new deals still needed with the last day they can be created. Lists deals with a past close date, no close date or no amount. Use when the user asks if they have enough pipeline, asks for pipeline coverage, a coverage ratio or a gap to quota, or asks "do we have 3x coverage" or "how many more deals do we need this quarter". Runs a local script on a file the user names. It is an estimate from the numbers given, not a forecast, and nothing is uploaded.
---

# Pipeline coverage

Find out whether the open pipeline is enough to reach the target, and if not, how much more is needed and by when.

## When to use this

- The user has a CSV export of open deals and a target for the period, and wants to know if the pipeline covers it.
- The user wants the coverage their own win rate calls for, not a rule of thumb.
- The user wants to know how many new deals are still needed and the last day one can be created and still close in the period.

Do not use it to forecast revenue, to say which deals will close, or to judge a rep. It assumes the future closes like the past. Say so every time you report results.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export open deals from their CRM as CSV with amount, stage, close date, created date and owner.
2. The target for the period, and what has been closed won so far in it.
3. Their historical win rate by amount, in percent. This must be their own number. If they do not have it, offer the win-loss-summary skill to measure it from closed deals.
4. The last day of the period, for `--period-end`. Do not guess it from the calendar. Fiscal periods differ.
5. Their average sales cycle in days, and their average deal size. Both are optional, and the report says what is left out without them.
6. The date to count from. Use today's date unless they say otherwise, and always pass it with `--today` so the same file gives the same answer later.
7. Only if they have them: a win rate for each stage.

Do not ask about column names up front. The script guesses them and prints what it used.

## Run it

The script is `scripts/coverage.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/coverage.js" "/path/to/open-deals.csv" --target 1000000 --closed-won 380000 --win-rate 25 --cycle-days 40 --avg-deal 35000 --period-end 2027-03-31 --today 2027-02-15
```

The plugin's MCP server also has a read-only tool, `pipeline_coverage`, that works on files in the exports folder. Use this script when the file is somewhere else, when the user wants the table by owner, or when the user wants a saved file with `--out`. Both read amounts and dates by the same rules and work the order of day and month out from the file. In the tool, `day_first` sets the order.

The two do not ask for the same things. The tool takes the date to count from as `as_of`, and `cycle_days` is required. The script takes `--today`, and `--cycle-days` is optional. The tool has no table by owner. It gives coverage two ways, against all open pipeline and against the pipeline that can close in time. The script gives the second one. On the plugin's `open-deals.csv` sample the last stage is named "Contract sent", and in this skill's own sample it is named "Contract". With a stage rate under the matching name, both are short by 221,950 and need 26 more deals. Say which one you used.

Useful options:

- `--target 1000000`, `--win-rate 25` and `--period-end 2027-03-31` are needed. Use one currency and leave out the symbol.
- `--closed-won 380000` is what has closed in the period so far. The default is 0.
- `--cycle-days 40` is the average sales cycle. Without it no deal is counted as too new, and no last create day is worked out.
- `--avg-deal 35000` turns the new pipeline needed into a number of deals.
- `--stage-rates "Proposal=25,Negotiation=45"` gives a win rate for a stage. A stage that is not listed uses `--win-rate`.
- `--out counted-deals.csv` saves every open deal with "Counted as", "Win rate %", "Weighted amount" and "To check" columns. Offer this when the user wants to see how a deal was counted.
- `--day-first` reads 3/4/2027 as 3 April. Without it the script works the order out from the dates in the file, and says so when it reads them day first or when no date settles it. If it says no date settles it, ask the user which comes first. `--limit 25` prints more deals to check. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/coverage.js" "${CLAUDE_SKILL_DIR}/sample/open-deals.csv" --target 1000000 --closed-won 380000 --win-rate 25 --cycle-days 40 --avg-deal 35000 --period-end 2027-03-31 --today 2027-02-15 --stage-rates Discovery=10,Qualified=15,Proposal=25,Negotiation=45,Contract=70
```

## Check the setup lines first

Read the lines at the top of the output before anything else.

- "Columns used": if a column was missed or guessed wrong, name it by header or position, or pass `none` to turn it off. Column options: `--amount`, `--stage`, `--close-date`, `--created`, `--owner`, `--name`.
- "Rows" says how many rows were left out as closed and how many were skipped. A row in a stage named closed, won or lost is not open pipeline. A row with an amount or a date that cannot be read is skipped. Tell the user both counts.
- "Stage rates not used" lists a stage in `--stage-rates` that no open deal is in. Check the spelling against the stage table.

## How to read the output

- The first line after the setup is the answer: short by how much, how many more deals, created by when. Or on pace, or target met.
- "Gap to target" is the target less closed won. "Coverage you have" is usable pipeline divided by that gap.
- "Coverage you need" is 1 divided by the win rate. At 25% that is 4.0x. The popular "3x" figure is only right at a 33.3% win rate.
- "Cannot close in time" is deals with a close date after the period ends, or created so recently that an average cycle runs past the end. They are left out of usable pipeline.
- "Weighted pipeline" is usable pipeline times the win rate, stage by stage when stage rates are given. "Expected landing" is closed won plus weighted pipeline.
- "New pipeline needed" is the shortfall divided by the overall win rate, because a deal that does not exist yet has no stage.
- "Last day to create a deal" is the period end less the average cycle. If it has passed, the answer line says so.
- "Deals to check" stay in usable pipeline. A deal whose close date has passed may be dead, so the real figure can be lower.
- The owner table splits what is still to close evenly across the owners in the file. It does not know what each owner has already closed.

## What to report back

Keep it short and lead with the answer line and the date it was worked out for.

1. The answer line, as printed.
2. The gap to target, the coverage they have and the coverage they need, with the win rate behind it.
3. The pipeline that cannot close in time, as an amount and a number of deals, and why.
4. The weighted pipeline, the expected landing, and the new pipeline and new deals needed with the last create day.
5. The deals to check, with their row numbers.
6. What was left out or skipped, and which optional inputs were not given.
7. An offer to save the counted deals with `--out`.

Report the result as an estimate from their own numbers. Do not say the target will or will not be hit.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never supply a win rate, a stage rate, a cycle length or a deal size from general knowledge or an industry figure. The script has none, and neither do you.
- Never say that 3x coverage, or any other fixed ratio, is the right amount. The coverage needed comes from the user's own win rate.
- Never call the expected landing a forecast, and never say a deal will or will not close.
- Never rank or judge owners on the owner table. The even split is a yardstick, and it does not know what each owner has already closed.
- Never change anything in the CRM. This skill reads an export.
- Say plainly what was not checked: whether the win rate still holds, deals that differ from the average cycle or size, rows left out or skipped, deals to check that may be dead, mixed currencies, and that the script only knows what is in the file.
