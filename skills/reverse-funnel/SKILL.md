---
name: reverse-funnel
description: Works back from a revenue target to the number of deals, opportunities, meetings and leads it takes, using the user's own average deal size and stage to stage conversion rates. Shows the count needed at each stage, per month, per week and per rep, and the latest date each stage's volume must exist for the deals to close inside the period, with a warning when that date has passed or falls before the period starts. Use when the user asks how many leads or meetings they need to hit a number, wants a reverse funnel, a funnel plan or lead targets worked back from quota, or asks "how much top of funnel do we need". Runs a local script on a small file of stages. It is arithmetic on the rates given, not a forecast, and nothing is uploaded.
---

# Reverse funnel

Start from a revenue target and work backwards to the count needed at each stage, and the date each count must exist by.

## When to use this

- The user has a revenue target for a month, a quarter or a year and wants to know how many deals, opportunities, meetings and leads it takes.
- The user wants to know how late the top of the funnel can be created and still close inside the period.
- The user wants to see what a different rate or deal size does to the counts. For a deal size, run it again with another `--deal-size`. For a rate, write a second stages file as a new file with the rate the user gives, and run it on that. Compare the two results.

Do not use it to forecast, to judge a team, or to say what a conversion rate should be. It multiplies and divides the numbers the user gives. It knows nothing about pipeline that already exists, renewals or expansion, so ask the user to take those off the target first.

## What to ask the user for

1. The revenue target and the period it is for: a month, a quarter or a year.
2. The average deal size, in the same currency.
3. Their funnel stages in order, earliest first, ending with the stage where a deal is won. Two to eight stages.
4. For each stage but the last, the share that moves on to the next stage, in percent. These must be the user's own rates. If they do not know one, say that the stages before it cannot be worked out, and offer the funnel-conversion skill to measure it from an export.
5. Only if they want dates: the first day of the period, and the days each step takes. Use today's date to check those dates against, and always pass it with `--today` so the same file gives the same answer later.
6. Only if they want per rep figures: the number of reps.

## Write the stages file

The script reads a small CSV with one row for each stage. Write it as a new file, show it to the user, and ask if the stages and rates are right before you run anything. The last row is the stage where a deal is won, so its rate and days stay blank:

- Header row: `Stage,Conversion Rate,Days To Next`
- One row for each stage, such as `Lead,25,5` and `Opportunity,22,60`
- Last row, such as `Closed won,,`

Leave the days column out if the user gave no days.

## Run it

The script is `scripts/reverse-funnel.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/reverse-funnel.js" "/path/to/stages.csv" --target 500000 --deal-size 18000 --period quarter --start 2027-01-01 --today 2026-12-28
```

The plugin's MCP server also has a read-only tool, `reverse_funnel`, that works from the same numbers and reads no file. It takes the stages and the rates as two lists, `stages` and `rates`, the days as `stage_days`, and the first and last day of the period as `period_start` and `period_end`. Use this script when the user wants per month, per week or per rep figures, which the tool does not give, or a saved file with `--out`.

The two give the same counts. On the sample both need 28 deals and 2,526 leads. The script works out the last day of the period from `--period` and `--start`. The tool is given it as `period_end`. Say which one you used.

Useful options:

- `--target 500000` and `--deal-size 18000` are needed. Use one currency and leave out the symbol.
- `--period month`, `--period quarter` or `--period year`. The default is a quarter.
- `--start 2027-01-01` is the first day of the period. Without it no create by dates are worked out.
- `--reps 4` adds a per rep column. It divides the count for the whole period evenly.
- `--out stage-counts.csv` saves one row for each stage with the count, the exact figure it was rounded up from, and the create by date.
- `--limit 25` prints more warnings. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/reverse-funnel.js" "${CLAUDE_SKILL_DIR}/sample/funnel.csv" --target 500000 --deal-size 18000 --start 2027-01-01 --reps 4 --today 2026-12-28
```

## Check the setup lines first

- "Columns used": if a column was missed or guessed wrong, name it by header or position: `--stage 1`, `--rate "Win %"`, `--days none`.
- "Target" and "Period" show the numbers and dates the script used. Read them back to the user.
- "Cannot be worked out" lists a rate that is blank, zero, below zero or over 100. The stages that depend on it show n/a. Ask the user for the rate. Do not fill one in. Put the rate they give into a stages file you wrote, or into a new copy when the file was theirs.

## How to read the output

- "Deals needed" is the target divided by the deal size, rounded up, with the division shown.
- "Needed" at each stage is the count at the next stage divided by the rate between them. It starts from the exact deals figure, and each count is rounded up on its own. So a shown count times a shown rate can be off by one from the next shown count. That is expected.
- "Per week" takes a year as 52 weeks, so a quarter is 13 weeks.
- "Create by" is the last day of the period minus the days from that stage to the won deal. It is the latest date for the last of that stage's volume. Most of it has to exist earlier.
- "Already in the past" means that volume had to exist before today. "Before the period starts" means volume created inside the period is too late for that stage.
- "Full cycle" longer than the period means the first stage's volume cannot start and close inside the same period.

## What to report back

Keep it short and lead with the inputs used.

1. One line: the target, the deal size, the period and the deals needed.
2. The count needed at each stage, with the rate that produced it.
3. The create by date for each stage, and every stage flagged as already in the past or before the period starts.
4. Every warning the script printed, in plain words.
5. What could not be worked out and which rate is missing.
6. An offer to save the stage counts with `--out`, or to run it again with a changed rate or deal size.

Report the counts as what these rates require. Do not say the target will or will not be hit.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file when it is one the user gave you. A file you wrote for this skill may be corrected, but only after the user agrees to the change. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output, and every rate in the stages file must come from the user.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never supply a conversion rate, a deal size or a stage length from general knowledge or an industry figure. The script has none, and neither do you.
- Never round a count down, and never multiply a shown count by a shown rate to check another. Use the script's figures.
- Never present the counts as a forecast or a promise. They are arithmetic on fixed rates, and a rate often drops when volume is pushed up.
- Never change anything in the CRM. This skill reads a file of stages.
- Say plainly what was not checked: whether the rates are right, pipeline that already exists, renewals and expansion, deals that differ from the average size, working days and holidays, and that every stage is assumed to take its average days.
