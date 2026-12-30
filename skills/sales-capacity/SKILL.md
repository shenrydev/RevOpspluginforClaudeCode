---
name: sales-capacity
description: Works out what a sales team is expected to book in a period from the user's own quota, attainment, ramp, non-selling time, seasonality, attrition and planned hires, then shows the gap to a bookings target, how many more hires close it, rounded up with the exact figure, and the latest month each hire can start. Use when the user asks whether the team can hit the number, how many reps they need to hire, when a hire must start to count this year, or wants a sales capacity plan or a headcount plan checked. Runs a local script on a small file of numbers the user gives. It is arithmetic, not a forecast, it holds no benchmarks, and nothing is uploaded.
---

# Sales capacity

Start from the team and the numbers the user gives, and work out the bookings that team is expected to produce, the gap to the target, and the hires that close it.

## When to use this

- The user has a bookings target for a period and wants to know if the reps they have, and the hires they have planned, are enough.
- The user wants to know how many more reps to hire and the latest month each one can start and still count in the period.
- The user wants to see what a different attainment, ramp or attrition does to the answer. Write a second plan file as a new file with the number the user gives, run it on that, and compare the two results.

Do not use it to forecast, to judge a rep or a team, or to say what a quota, an attainment or a ramp should be. It multiplies the numbers the user gives. It knows nothing about pipeline that already exists, deals already booked or renewals, so ask the user to take those off the target first.

## What to ask the user for

1. The first month of the period and how many months it runs. The default is 12 months.
2. The bookings target for the period. Without it the script reports capacity and no gap.
3. The quota: what one fully ramped rep is asked to book in a year.
4. The attainment: the percent of quota they expect a ramped rep to book. This must be their own number.
5. How many reps are fully ramped today, and the start month and headcount of each group still ramping.
6. Only if they have them: the ramp as percents by month on the team, the percent of time not spent selling, twelve seasonality weights, the percent of reps who leave in a year, the months it takes to backfill a leaver, the hires already planned with their start months, and the first month a new hire could start.

If the user does not know a number, leave it out and say what that means. Never fill one in.

## Write the plan file

The script reads a small JSON file. Write it as a new file, show it to the user, and ask if the numbers are right before you run anything. Only `first_month`, `quota` and `attainment` are needed:

- `"first_month": "2027-01"`, `"months": 12`, `"target": 6800000`
- `"quota": 900000`, `"attainment": 80`, `"non_selling": 8`
- `"ramp": [0, 25, 50, 75, 100]` is the percent of full productivity in each month on the team. After the list ends a rep is fully ramped.
- `"seasonality"` is a list of twelve weights, January to December. Only their size against each other matters.
- `"ramped_reps": 5`, and `"ramping": [{ "start": "2026-11", "reps": 2 }]` for reps who started before the period.
- `"attrition": 15` is percent a year. `"backfill_months": 2` is how long a seat stays empty. Without it leavers are not replaced.
- `"planned_hires": [{ "start": "2027-02", "reps": 1 }]`, and `"earliest_hire": "2027-03"`.
- `"currency"` is USD, EUR, GBP, CAD or AUD and picks the sign only. `"name"` is a label for the plan.

Percents are written as numbers, such as 80 for 80%. Months are written as `"YYYY-MM"`.

## Run it

The script is `scripts/capacity.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/capacity.js" "/path/to/plan.json"
```

The plugin's MCP server also has a read-only tool, `sales_capacity`, that works from the same numbers and reads no file. It takes each key of the plan file as an argument of the same name, such as `first_month`, `quota`, `attainment`, `ramped_reps` and `planned_hires`, so no file has to be written. Use the tool when it is there and the user gives the numbers in the conversation. Use this script when the tool is not available, when the user already has a plan file, wants to keep one beside the result, or wants the months saved with `--out`.

The two use the same math, so the same numbers give the same answer. On the sample both are short by $1,067,281 and need 3 more hires starting in Mar 2027, 2.64 before rounding up. Say which one you used.

Useful options:

- `--out capacity-by-month.csv` saves one row for each month with the reps, the ramped-equivalent reps and the bookings.
- `--limit 6` lists fewer start months for a new hire. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/capacity.js" "${CLAUDE_SKILL_DIR}/sample/capacity-plan.json"
```

## Check the setup lines first

- "Period", "Bookings target" and "One fully ramped rep, in an average month" show the numbers the script used. Read them back to the user.
- "Ramp", "Seasonality weights" and "Attrition" appear only when they were given. If one is missing that the user gave, the key in the plan file you wrote is misspelled. The script refuses a key it does not know and names it.
- A message that a number must be in a range means a value was typed wrong. Ask the user for it. Do not guess.

## How to read the output

- "Answer" is the one line to lead with: on plan, or short by an amount with the hires needed.
- "Ramped-equivalent reps" counts a rep at 50% of the ramp as half a rep. Reps are counted in fractions, because attrition takes a share of each group every month.
- "Expected bookings" for a month is the ramped-equivalent reps times quota / 12, times attainment, times the selling time, times that month's seasonality.
- "More hires needed" is the gap divided by what one new hire adds by the end of the period, rounded up. The exact figure is shown beside it.
- The table "If every new hire starts in" shows how the number grows when hiring slips a month. "Too late" means a hire then books nothing in the period.
- The latest start months work backwards from the end of the period. They are the last months that still close the gap, with no room to spare.
- A gap under half a currency unit counts as on plan.

## What to report back

Keep it short and lead with the answer line.

1. The answer: on plan, or short by how much, and the hires needed with the exact figure before rounding up.
2. The period, the target and the expected bookings, and the inputs that produced them.
3. The latest start month for each hire, and what one month of delay does to the count.
4. The months where capacity is lowest, if the user asked where the risk is.
5. An offer to save the months with `--out`, or to run it again on a new plan file with one number changed.

Report the figures as what these inputs produce. Do not say the target will or will not be hit.

## Never

- Never upload the file, paste its contents into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file when it is one the user gave you. A file you wrote for this skill may be corrected, but only after the user agrees to the change. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output, and every number in the plan file must come from the user.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never supply a quota, an attainment, a ramp, an attrition rate or a seasonality weight from general knowledge or an industry figure. The script has none, and neither do you.
- Never round the hires needed down, and never present the result as a forecast or a promise. It is arithmetic on fixed rates.
- Never use the output to rate a named rep. The plan holds headcount, not people.
- Say plainly what was not checked: whether the inputs are right, pipeline and bookings that already exist, deals that take longer than a month to close, reps who differ from the average, territories, time to recruit a hire, and that attrition is spread evenly over the year.
