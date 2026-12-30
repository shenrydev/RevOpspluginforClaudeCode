---
name: speed-to-lead-audit
description: Measures how fast leads get a first response, from a CSV export with a created time and a first response time for each lead. Reports the median and 90th percentile response time, the share answered within a target such as 5 minutes, leads never answered, and breakdowns by owner, source, day of week and hour of arrival. Use when the user asks about speed to lead, lead response time, how fast reps follow up, time to first touch, an SLA on inbound leads, or asks "how long do leads wait" or "which leads never got a reply". Runs a local script on a file the user names. Nothing is uploaded.
---

# Speed to lead audit

Measure how long inbound leads wait for a first response, and where the waits are longest.

## When to use this

- The user has a CSV of leads with the time each one arrived and the time someone first responded.
- The user wants to know if a response time target is being met, and by whom.
- The user already has a column of response minutes and wants it summarized.

Do not use it to claim what faster responses would do to conversion. The file does not hold that, and this skill ships no such figures.

## What to ask the user for

1. The path to the CSV file. It needs one row per lead with a created time and a first response time. An empty response cell means the lead was never answered.
2. Their target response time in minutes. The default is 5. Use theirs if they have one.
3. Whether to count all hours or only working hours. Ask this, because it changes every number. If working hours, ask which hours and whether weekends count.
4. Which columns to break the numbers down by, such as Owner or Source.

## Run it

The script is `scripts/response-times.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/response-times.js" "/path/to/leads.csv" --by Owner --by Source
```

The plugin's MCP server also has a read-only tool, `speed_to_lead`, that works on files in the exports folder. Use this script when the file is somewhere else, or when the user wants a saved file with `--out`.

Useful options:

- `--target 15` sets the target in minutes.
- `--business-hours 9-17` counts only 9:00 to 17:00. `--weekdays` counts only Monday to Friday. Use them together for a working-week clock.
- `--created "Created At"` and `--responded "First Reply"` name the two columns by header or position.
- `--minutes "Response Minutes"` uses a ready-made minutes column and skips the dates.
- `--day-first` reads 3/4/2026 as 3 April.
- `--out lead-response-times.csv` saves every lead with its response minutes and a status.
- `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/response-times.js" "${CLAUDE_SKILL_DIR}/sample/leads.csv" --by Owner --by Source
```

## Check the setup lines first

- "Columns used" shows which columns were taken as created and first response. If either is wrong, name it and rerun.
- "Clock" shows whether all hours or only working hours were counted. Repeat this to the user with every number you report.
- "Dates" says dates were read as written. The script applies no time zone. If the two columns come from systems in different time zones, the gaps are wrong by that difference. Ask the user if you are not sure.
- "Left out" counts rows that could not be measured: a date that could not be read, a response before the lead was created, or only one of the two times naming a time zone. Those rows are in none of the numbers.

## How to read the output

- Median: half of the answered leads were answered faster than this.
- 90th percentile: nine in ten answered leads were answered at least this fast. It shows the slow tail that a median hides.
- Both are for answered leads only. A team that answers few leads quickly can have a good median. Always report "Never answered" next to it.
- "Within N minutes" counts every measured lead, answered or not, so unanswered leads pull it down.
- With working hours on, a lead that arrives outside them starts its clock at the next opening. A lead answered before opening shows 0 minutes.
- A date with no time of day is read as midnight. The script says how many rows that affects. Treat those minutes as rough.
- The day and hour tables are by when the lead arrived, not when it was answered.
- Small groups swing widely. Say the group size when you quote a group's median.

## What to report back

1. The clock used and the target, in one line.
2. Answered and never answered counts, the median, the 90th percentile, and the share within target. Copy them from the output.
3. The one or two widest gaps in the breakdowns, with group sizes.
4. The leads never answered, oldest first, so someone can act on them today.
5. Rows left out and why.
6. An offer to save per-lead results with `--out`.

## Never

- Never upload the file or send its rows anywhere. The script runs on this machine.
- Never edit the input file. Save results with `--out` to a new file. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number, and never quote outside figures about response time and conversion. Report only what the script printed for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never shift times to another time zone yourself. Say that the script reads times as written.
- Never rank people on a handful of leads without saying how few there are.
- Never present the 5 minute default as a rule. It is a setting.
- Say plainly what was not checked: rows left out, whether working hours were applied, and that the script cannot see calls, texts or emails that were never logged in the file.
