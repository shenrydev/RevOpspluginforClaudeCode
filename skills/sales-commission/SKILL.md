---
name: sales-commission
description: Works out what each rep is paid under a commission plan from the user's own plan and a CSV of closed deals, in exact cents. Handles tiers as multipliers of a base rate, paid marginally or retroactively, a threshold that works as a cliff, a cap, a recoverable or non-recoverable draw, a balance brought forward, split credit and clawbacks as negative deals, and shows the arithmetic for every band. Use when the user asks what a rep or a team is owed, wants to check a commission statement, or wants to see what a plan pays on a set of deals. Runs a local script on a plan file and a deals file. It holds no benchmarks, and nothing is uploaded.
---

# Sales commission

Work out what a commission plan pays each rep for the deals they closed, and show the arithmetic behind every figure.

## When to use this

- The user has a commission plan and a list of closed deals and wants the payout for each rep.
- The user wants to check a commission statement someone else worked out, band by band.
- The user wants to see what a different tier, cap or threshold would pay. Write a second plan file as a new file with the change the user gives, run it on the same deals, and compare the two results.

Do not use it to say whether a plan is fair, generous or well designed. It holds no benchmarks. It is not payroll, tax or legal advice, and the signed plan document is what counts.

## What to ask the user for

1. The deals as a CSV file: one row for each closed deal with the rep and the amount. A split percent is used if it is there. A date and a deal name are accepted and checked but not used in the result. A clawback is a row with a negative amount.
2. Each rep's name as it is written in the deals file, and each rep's quota.
3. The on-target commission, for the plan or for each rep, or else the base rate in percent of bookings. Never both.
4. The tiers: the percent of quota each one starts at and its multiplier of the base rate.
5. When there is more than one tier, whether tiers are paid marginally (each band at its own rate) or retroactively (the highest tier reached pays on all bookings). Always ask. The same plan pays different amounts under each.
6. Only if the plan has them: a threshold in percent of quota, a cap as an amount or as a percent of target commission, and for each rep a draw, whether it is recoverable, and a balance brought forward.

These must come from the user's plan. If they do not know one, say what cannot be worked out without it. Never fill one in.

## Write the plan file

The script reads the plan from a small JSON file. Write it as a new file, show it to the user, and ask if it matches their plan before you run anything:

- `"on_target_commission": 20000` or `"base_rate": 8`
- `"tiers": [{ "from": 0, "multiplier": 1 }, { "from": 100, "multiplier": 1.5 }]` with `"tiers_pay": "marginal"` or `"retroactive"`
- `"reps": [{ "name": "Ana Okafor", "quota": 300000 }, { "name": "Ben Castillo", "quota": 300000, "draw": 6000, "draw_type": "recoverable", "balance": 3000 }]`
- Optional: `"threshold": 40`, `"cap_percent": 200` or `"cap_amount": 50000`, `"period": "quarter"`, `"currency": "USD"`, `"name": "Q3 plan"`

Percents are written as numbers, such as 40 for 40%. Amounts have at most two decimal places. Tier 1 starts at 0, and its `"from"` may be left out. A rep may have an `"on_target_commission"` of their own.

## Run it

The script is `scripts/commission.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/commission.js" "/path/to/deals.csv" --plan "/path/to/plan.json"
```

The plugin's MCP server also has a read-only tool, `sales_commission`, that works from the same plan. It takes each key of the plan file as an argument of the same name, such as `reps`, `on_target_commission`, `tiers` and `tiers_pay`. It takes the deals as `file`, a file in the exports folder, or as `deals`, a list of at most 100 rows given in the conversation, so no file has to be written. Use the tool when it is there. Use this script when the tool is not available, when the deals file is somewhere else, when the user already has a plan file or wants to keep one beside the result, or wants the deal credits saved with `--out`.

The two use the same math, so the same plan and the same deals give the same answer. On the sample both pay $101,930 on $1,427,833.34 of bookings with marginal tiers. With `tiers_pay` changed to retroactive and nothing else, both pay $111,930. They differ in three places. The script prints a "Plan file" line and the tool does not. Given the 14 sample deals as `deals`, the tool prints "Deals: given as a list, not read from a file" in place of the "File" and "Columns used" lines, pays the same $101,930, and refuses a list of 101 rows. The tool saves nothing, so only the script can write the file of deal credits. Say which one you used.

Useful options:

- `--rep`, `--amount`, `--split`, `--date` and `--deal` name a column by its header or its position when the guess is wrong. `none` skips one.
- `--out deal-credits.csv` saves every deal row with the credit it earned and what it was counted as.
- `--limit 50` lists the tier arithmetic for more reps. The default is 10. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample, which is made up:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/commission.js" "${CLAUDE_SKILL_DIR}/sample/deals.csv" --plan "${CLAUDE_SKILL_DIR}/sample/plan.json"
```

## Check the setup lines first

- "Deal rows" shows how many rows were counted, how many were left out and how many are for a rep who is not in the plan. A row is matched to a rep by name, ignoring capitals. If rows are for a rep who is not in the plan, ask whether the name is spelled differently in the two files.
- "Columns used" shows which header was read as the rep, the amount and the split. If one is wrong, name it and run again.
- The tier lines, the threshold line and the cap line repeat the plan as the script read it. Read them back to the user.
- A message that a key is not allowed means a key in the plan file you wrote is misspelled. Ask the user about any value the script refuses. Do not guess.

## How to read the output

- "From the tiers" is the commission before the threshold and the cap. "Commission" is after them. "Payout" is after the draw and the balance.
- "Commission by tier" shows the arithmetic for each band: the bookings in the band, the base rate and the multiplier.
- The threshold is a cliff. Below it nothing is paid. At or above it, commission is paid on all bookings from the first unit. A rep below the threshold gets zero commission whatever the bookings are, including below zero: the report says no commission is paid and no commission below zero is carried forward for that rep. That speaks of commission only. A draw and a balance brought forward are still settled, so such a rep can still have a draw top-up, a balance carried forward and a payout.
- On the team row, "not paid" is what the threshold and the cap took off, rep by rep. A rep below the threshold with bookings below zero does not lower it. The amount from the tiers that such a rep was not charged is named beside it, as in `$8,000 not paid. -$20 below the threshold not charged`. The structured output holds the two as `team.notPaid` and `team.notCharged`, both zero or above.
- A recoverable draw top-up is added to the balance the rep owes. A non-recoverable one is written off. Commission above the draw repays the balance brought forward before it is paid out.
- A clawback lowers bookings before the tiers are applied. Commission below zero is never taken out of a payout. It is carried forward as a balance, unless the plan has a threshold and the rep is below it: then commission is zero and no commission below zero is carried. A draw top-up and a balance brought forward are still carried as before.
- An amount with more than two decimal places is left out and named, not rounded. The places are counted as written, zeros included, so `1.200` is left out too: it may be one thousand two hundred written with a dot. Ask the user what such an amount means. Do not fix it yourself.
- Row numbers are the rows of the file as a spreadsheet program numbers them, blank rows counted.
- A commission, a payout or a total past 50,000,000,000,000 is refused, because past that a number in the structured output may not hold every cent. A message that a commission is too large to give exactly means a quota, an on-target amount or a deal amount is almost certainly wrong. Ask the user.

## What to report back

Keep it short and lead with the answer line.

1. The total payout, the bookings it is on, and whether tiers were paid marginally or retroactively.
2. The payout for each rep, with any rule that changed it: the threshold, the cap, a draw top-up or a balance recovered.
3. The balance each rep carries forward, if any.
4. Rows left out and rows for a rep who is not in the plan, with the reason the script gave.
5. An offer to save the deal credits with `--out`, or to run it again on a new plan file with one term changed.

State the figures and how they were worked out. Do not say whether the plan or a payout is good.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file when it is one the user gave you. A plan file you wrote for this skill may be corrected, but only after the user agrees to the change. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output, and every term in the plan file must come from the user.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never supply a rate, a multiplier, a threshold, a cap or a draw from general knowledge or an industry figure. The script has none, and neither do you.
- Never choose between marginal and retroactive tiers for the user, and never choose whether a draw is recoverable. Ask.
- Never call the result a payroll figure, and never say what a rep is legally owed. The signed plan document decides that.
- Never rank or judge reps on these figures.
- Say plainly what was not checked: whether the plan file matches the signed plan, whether every deal is in the file and belongs to the period, rows left out, rows for a rep who is not in the plan, taxes and deductions, rules the script does not have such as accelerators by product or payment on cash received, and that nothing is prorated.
