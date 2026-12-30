---
name: territory-balance
description: Shows how evenly accounts are spread across owners or territories in a CSV export of accounts. Counts accounts per owner with each owner's share, totals value columns the user names such as employees or open pipeline, names who holds the most and the fewest, and gives two plain measures of how far the split is from even. Use when the user asks to check territory balance, compare account books, plan or review a territory carve, see who holds the most accounts or pipeline, or asks "are the territories even" or "is this book too big". Runs a local script on a file the user names. It never moves an account, never judges a rep and nothing is uploaded.
---

# Territory balance

Show who holds how many accounts, and how much value sits on them, against an even split.

## When to use this

- The user has a CSV export of accounts with an owner or territory column and wants to know how even the books are.
- Before or after a territory change, to compare the split.
- The user wants to compare owners on more than account count, such as employees or open pipeline.

Do not use it to decide what a fair split is, or to judge how an owner works their accounts. An even split is a yardstick. Many teams weight books on purpose, by segment, seniority or part-time hours, and the script cannot know that.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export accounts from their CRM as CSV with the owner or territory and any number columns they care about.
2. Which column to compare: the owner or the territory. The script guesses one and prints it.
3. Which number columns stand for the size of an account, such as employees or open pipeline. Do not pick these for the user. Without one, only accounts are counted.
4. Only if the file uses one: the owner value that stands for a house account or "Unassigned".

## Run it

The script is `scripts/balance.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/balance.js" "/path/to/accounts.csv" --value "Open Pipeline"
```

This skill has no matching MCP tool. The script is the only way to run it.

Useful options:

- `--owner Territory` compares another column. Give the header text or the position, where 1 is the first column.
- `--value Employees` totals a number column per owner. It can be given up to 5 times, such as `--value Employees --value "Open Pipeline"`.
- `--unassigned "Unassigned,House"` names owner values that mean no owner. An empty cell always does.
- `--out balance.csv` saves one row per owner with every count and share. Offer this when the user wants to work on the split in a spreadsheet.
- `--limit 50` prints more owners. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/balance.js" "${CLAUDE_SKILL_DIR}/sample/accounts.csv" --value Employees --value Pipeline
```

## Check the columns first

Read the "Columns used" line before anything else.

- If the owner column was guessed wrong, name the right one with `--owner`.
- A value column is only used when it is named with `--value`. If the user named none, say that only accounts were counted.
- If the "No owner means" line misses a value the user treats as unassigned, rerun with `--unassigned`.

## How to read the output

- "Accounts across owners" covers accounts that have an owner. The even split is those accounts divided by the number of owners who hold at least one. An owner with no accounts at all is not in the file, so they are not counted. Say so if the user expected someone who is missing.
- "From even" is how far an owner is above or below the even split, in accounts or in the value column's own unit.
- "Most to fewest" is the largest owner's total divided by the smallest owner's. "3 to 1" means the largest holds three times as much. One very small book makes this number large, so read it with the table.
- "Out of place" is the share that would have to change owner for every owner to hold the same. 0.0% is even. It says how far the split is from even, not which accounts to move.
- Each value column gets its own table. "Per account" is that owner's total divided by their accounts.
- "Not counted in" lists cells in a value column that were empty, not a number, or below zero. Those accounts still count as accounts.
- Totals are in whatever unit the file uses. The script does not convert currencies. If a column mixes currencies, say the totals are not meaningful.
- With fewer than 10 accounts per owner the script says so. Small books swing these numbers.

## What to report back

Keep it short and lead with what stands out.

1. One line: how many accounts, how many owners, how many accounts have no owner.
2. Who holds the most and the fewest accounts, with counts and shares from the output.
3. The same for each value column, and whether it tells a different story from the account count.
4. The two measures, each with its plain meaning.
5. What was not counted, and any accounts with no owner.
6. An offer to save the per-owner table with `--out`.

Describe the split as a fact about the file. Ask whether the books are meant to be weighted before calling them uneven.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never say an owner has too many or too few accounts, or that a split is unfair. The file shows where accounts sit, not why.
- Never present an even split as the correct split, or either measure as a standard to hit.
- Never choose the value column for the user and present the result as the answer. What makes an account large is theirs to state.
- Never move an account or change anything in the CRM. This skill reads an export.
- Say plainly what was not checked: cells that were not counted, accounts with no owner, owners who hold no accounts, and that the script only knows what is in the file.
