---
name: funnel-conversion
description: Counts how many records in a CSV export of opportunities reached each stage of a sales funnel, and the share that moved on from each stage to the next. Shows for every stage how many records reached it, how many are still open there and how many were lost there, plus the share of the first stage that ended as won, with a warning on any stage that has too few records to trust its rate. Use when the user asks for funnel conversion, stage to stage conversion rates, where deals drop out of the pipeline, or asks "what share of proposals reach negotiation" or "where are we losing deals". Runs a local script on a file the user names. It counts where records stand in the export, predicts nothing and nothing is uploaded.
---

# Funnel conversion

Count how many records reached each stage, and the share that moved on to the next one.

## When to use this

- The user has a CSV export of opportunities with a stage column and wants stage to stage conversion rates.
- The user wants to see at which stage records stop: still open there, or lost there.
- Before a pipeline review, to compare the same funnel for two created date ranges.

Do not use it to forecast, to judge a rep, or to say why records stop at a stage. It counts where records stand in the export. It does not know how long a record sat in a stage, or whether it skipped one.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export opportunities, open and closed, from their CRM as CSV with stage and created date.
2. Their open stages in order, earliest first. The script cannot know the order, so always ask for it or read it back from the file's stage values and have the user confirm it.
3. Whether the export has a column that says which stage a lost record was in when it was lost. Without one, the rates are skewed, and you must say so.
4. Only if they want one cohort: a first and last created date.
5. Only if the file spells them another way: the values that mean won and lost.

Do not ask about column names up front. The script guesses them and prints what it used.

## Run it

The script is `scripts/funnel.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/funnel.js" "/path/to/opportunities.csv" --stages "Qualification,Discovery,Proposal,Negotiation"
```

The plugin's MCP server also has a read-only tool, `funnel_conversion`, that works on files in the exports folder. Use this script when the file is somewhere else, or when the user wants a saved file with `--out`.

The two do not count the same way. The tool takes the stage that means won as the last item of its `stages` list, and the script adds won itself. They also differ on a lost record with no usable furthest stage: one whose lost at cell is empty, or holds a value that is not in `--stages`. The tool leaves it out and lists it. The script counts it in the first stage only. On the plugin's `deal-history.csv` sample the tool places 46 of 48 records and the script places all 48, so the script reports a first stage rate of 83.3% from 48 records that reached Qualification, and the tool 87.0% from 46 placed records. The later rates are the same in both. The tool marks a rate that starts from under 30 records, and the script a stage with under 10. Say which one you used, repeat its "Columns used" line, and do not mix their numbers.

Useful options:

- `--stages "Qualification,Discovery,Proposal,Negotiation"` is needed. It lists the open stages in order. Won is added as the last step, so do not list it. Run the script without it to see the stage values in the file.
- `--won "Closed Won,Signed"` and `--lost "Closed Lost,Disqualified"` name the values that mean each outcome. By default a value with the word "won" in it is won, and one with the word "lost" in it is lost.
- `--lost-at "Stage Before Lost"` names the column that says which stage a lost record was in. Without that column a lost record is counted in the first stage only.
- `--from 2026-07-01` and `--to 2026-09-30` count only records created between those days, both included.
- `--min-sample 20` changes how many records a stage needs before its rate is shown without a small-sample warning. The default of 10 is a setting, not a standard.
- `--out placed-records.csv` saves every placed record with "Status" and "Furthest stage" columns. Offer this when the user wants to check how a record was counted.
- `--day-first` reads 3/4/2026 as 3 April. `--limit 25` prints more of the stage values that were not placed. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/funnel.js" "${CLAUDE_SKILL_DIR}/sample/opportunities.csv" --stages Qualification,Discovery,Proposal,Negotiation
```

## Check the columns first

Read the "Stage order", "Columns used", "Won means" and "Lost means" lines before anything else.

- If a column was not picked up, name it by header text or position: `--stage "Deal Stage"`, `--created 7`.
- If the lost at column was guessed wrong, name the right one, or pass `none` to turn it off: `--lost-at none`.
- A "Not placed" line lists stage values that are not in `--stages`. Ask the user where each belongs, then rerun with it added, or tell them those records were left out.
- If the won and lost lines do not match how the user names closed records, rerun with `--won` and `--lost`.

## How to read the output

- "Reached" counts a record in its own stage and in every stage before it. A record in Proposal reached Qualification and Discovery too. A won record reached every stage.
- "Open here" is records sitting in that stage now. "Lost here" is lost records placed in that stage. "Moved on" is the records that reached the next stage.
- "To next stage" is moved on divided by reached. Open records can still move on, so it is the share so far, not a final rate. An older created date range has fewer open records and a steadier rate.
- "small sample" marks a stage with fewer records than `--min-sample`. With that few, one record moves the rate a lot.
- The last line is won records divided by records that reached the first stage.
- "Lost records" says how the lost ones were placed. A lost record with no known stage is counted in the first stage only. That makes the first rate read low and the later rates read high.

## What to report back

Keep it short and lead with the stage order used.

1. One line: how many records were placed, and how many are open, won and lost.
2. The rate from each stage to the next with the counts behind it, such as 16 of 25.
3. The stage with the lowest rate, unless it is marked small sample.
4. The share of the first stage that ended as won.
5. How lost records were placed, what was left out or not placed, and any small sample.
6. An offer to save the placed records with `--out`.

Report a low rate as what the file shows. Do not say why records stop there.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never guess the stage order for the user. A wrong order gives wrong rates with nothing to show it.
- Never rank or compare stages on a rate marked small sample, and never present the default of 10 records as a standard.
- Never call a conversion rate good or bad against an industry figure. The script has none, and neither do you.
- Never present a rate as final while records in that stage are still open, and never predict a future rate from this one.
- Never change anything in the CRM. This skill reads an export.
- Say plainly what was not checked: records left out or not placed, lost records with no known stage, small samples, that a record is assumed to have passed through every earlier stage, and that the script only knows what is in the file.
