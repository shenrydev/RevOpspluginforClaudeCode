---
name: cac-payback-ltv
description: Works out customer acquisition cost, payback and lifetime value from the user's own spend, new customers, revenue from one account, gross margin and churn, with every definition spelled out. Shows which spend lines are counted in CAC, gross margin payback beside simple revenue payback, the break-even month once churn and expansion are counted, expected lifetime, lifetime value capped, uncapped and discounted with the headline marked, and LTV to CAC. Use when the user asks for CAC, CAC payback, LTV, LTV to CAC or unit economics, or wants to check a figure someone else worked out. Runs a local script on a small file of numbers the user gives. It holds no benchmarks or targets, and nothing is uploaded.
---

# CAC payback and LTV

Work out what a customer costs to win, how long the cost takes to earn back, and what a customer is worth, and say exactly how each figure was counted.

## When to use this

- The user wants CAC, payback or lifetime value from their own numbers, and wants the definitions stated.
- The user has a figure from a board deck or a model and wants to see which definition gives it.
- The user wants to see what a different churn, margin or cap does. Write a second numbers file as a new file with the number the user gives, run it on that, and compare the two results.

Do not use it to say whether a figure is good or bad, or what it should be. It holds no benchmarks and no targets. It works on averages for one period, so it does not replace a cohort analysis.

## What to ask the user for

1. The sales and marketing spend for a period, as lines with amounts, and which lines they count in CAC. Ask about pay, tools and brand spend, because leaving a line out changes CAC.
2. The new customers won in the same period.
3. The average revenue from one account, and whether that is for a month or a year.
4. Gross margin, in percent.
5. Churn, in percent, and whether it is for a month or a year. This is logo churn: the share of customers who leave.
6. Only if they have them: the percent a staying account's revenue grows in a year, a yearly discount rate, and a cap on lifetime in months.

These must be the user's own numbers. If they do not know one, say which figures cannot be worked out without it. Never fill one in.

## Write the numbers file

The script reads a small JSON file. Write it as a new file, show it to the user, and ask if the numbers are right before you run anything:

- `"spend": [{ "name": "Paid media", "amount": 180000 }, { "name": "Brand and events", "amount": 60000, "in_cac": false }]`
- `"customers": 120`
- `"revenue": 500` with `"revenue_unit": "month"` or `"year"`
- `"margin": 80`
- `"churn": 24` with `"churn_unit": "month"` or `"year"`
- Optional: `"expansion": 5`, `"discount": 10`, `"cap_months": 60`, `"currency": "USD"`, `"name": "FY27 plan"`

Percents are written as numbers, such as 80 for 80%. A unit left out means a month.

## Run it

The script is `scripts/cac-ltv.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/cac-ltv.js" "/path/to/numbers.json"
```

The plugin's MCP server also has a read-only tool, `cac_payback_ltv`, that works from the same numbers and reads no file. It takes each key of the numbers file as an argument of the same name, such as `spend`, `customers`, `revenue`, `margin` and `churn`, with `revenue_unit` and `churn_unit` for a month or a year, so no file has to be written. Use the tool when it is there and the user gives the numbers in the conversation. Use this script when the tool is not available, when the user already has a numbers file, wants to keep one beside the result, or wants the curve saved with `--out`.

The two use the same math, so the same numbers give the same answer. On the sample both give a CAC of $4,500, a gross margin payback of 11.3 months and a headline lifetime value of $12,111, which is 2.7x CAC. Say which one you used.

Useful options:

- `--out margin-curve.csv` saves one row for each month of the curve: the margin in the month and the margin added up so far.
- `--limit 60` lists more months of the curve. The default is 24. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/cac-ltv.js" "${CLAUDE_SKILL_DIR}/sample/unit-economics.json"
```

## Check the setup lines first

- "Spend counted in CAC" shows how many lines were counted, what was left out, and what CAC would be with every line. Read it back to the user.
- "Revenue from one account" and "Churn" show the unit that was used. A yearly figure read as monthly, or the other way round, changes every result.
- A message that a key is not allowed means a key in the numbers file you wrote is misspelled. A message that a number must be in a range means a value was typed wrong. Ask the user. Do not guess.

## How to read the output

- "CAC" is the counted spend divided by the new customers.
- "Gross margin payback" is CAC divided by the margin from one account each month. It ignores churn. "Simple revenue payback" divides by revenue, ignores margin, and is always the shorter one. Say which one you are quoting.
- "Break-even month on the curve" counts churn and expansion month by month, so it can be later than the gross margin payback.
- A yearly churn rate is converted to a monthly one by compounding. The arithmetic section shows the result beside the figure that dividing by 12 would give.
- "Lifetime value, each way" lists every variant. "Headline: Yes" marks the one in the answer line: discounted when a discount rate was given, else capped when a cap was given, else uncapped.
- "No finite figure" means the sum has no end, for example with zero churn and no cap. The line under the table says why.

## What to report back

Keep it short and lead with the answer line.

1. CAC, and which spend lines it counts and leaves out.
2. Payback, naming the definition: on gross margin, on revenue, or the break-even month on the curve.
3. Lifetime value, naming the variant: capped or not, discounted or not, and LTV to CAC on the same variant.
4. Anything that could not be worked out, with the reason the script gave.
5. An offer to save the curve with `--out`, or to run it again on a new numbers file with one number changed.

State the figures and their definitions. Do not say whether they are good.

## Never

- Never upload the file, paste its contents into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file when it is one the user gave you. A file you wrote for this skill may be corrected, but only after the user agrees to the change. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output, and every number in the numbers file must come from the user.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never supply a churn rate, a margin, a discount rate or a cap from general knowledge or an industry figure. The script has none, and neither do you.
- Never compare the result to a rule of thumb or a benchmark, and never call a ratio healthy or unhealthy. The user decides what is good.
- Never quote a payback or a lifetime value without its definition. Two people using different ones will not agree.
- Say plainly what was not checked: whether the inputs are right, whether the spend and the customers are from the same period, the time between spend and a won customer, differences between segments and cohorts, revenue churn as opposed to logo churn, and that churn and expansion are assumed to stay the same every month.
