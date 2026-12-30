---
name: icp-scoring
description: Scores a CSV list of accounts against a simple points rubric and shows the reason for every point. The rubric is a small JSON file of rules such as industry is one of a list, employee count is in a range, or a field is filled in, plus tier cutoffs. Use when the user asks to score accounts, rank a target account list, build or apply an ideal customer profile, tier accounts into A, B and C, prioritize a territory, or asks "which accounts fit best" or "help me build a scoring rubric". Helps the user draft the rubric first. The weights are the user's judgment, not a trained model. Runs a local script. Nothing is uploaded.
---

# ICP scoring

Score accounts with a rubric the user can read, argue with and change. Every point has a stated reason.

## When to use this

- The user has a CSV of accounts and wants them ranked or sorted into tiers.
- The user wants to write down what a good-fit account looks like and apply it the same way to every row.

Do not use it to predict who will buy. This is a points model that the user sets by hand. Say so every time you report results.

## What to ask the user for

1. The path to the accounts CSV.
2. What a good-fit account looks like, in their words, and what rules an account out.
3. Whether they already have a rubric file. If so, skip to step 2 below.

## Step 1: draft the rubric with the user

Do this before running anything. Do not write a rubric on your own and present its output as fact.

1. Read only the header row and a few rows of the file to learn which columns exist.
2. Take what the user said about a good fit and what rules an account out.
3. Turn each statement into a rule on a real column. If a trait they name has no column, say so. Do not invent a stand-in.
4. Propose points and tier cutoffs, show the rubric, and ask them to change it. Tell them the weights are their judgment. If they have no view, say the starting weights are a guess to be tuned.
5. Save the rubric as a new JSON file next to their data, such as `rubric.json`.

## The rubric file

```json
{
  "name": "Fit score, first draft",
  "notes": "Free text for the user. Who set the weights and why.",
  "rules": [
    { "label": "Industry we sell to most", "column": "Industry", "test": "one_of", "values": ["Logistics", "Construction"], "points": 30 },
    { "label": "50 to 500 employees", "column": "Employees", "test": "between", "min": 50, "max": 500, "points": 20 },
    { "label": "Has a website on file", "column": "Website", "test": "is_filled", "points": 5 },
    { "label": "Fewer than 20 employees", "column": "Employees", "test": "at_most", "value": 19, "points": -15 }
  ],
  "tiers": [
    { "name": "A", "min": 40 },
    { "name": "B", "min": 20 },
    { "name": "C", "min": 0 }
  ]
}
```

| Test | Needs | Meets the rule when |
|---|---|---|
| `equals` | `value` | the cell is that text, in any letter case |
| `one_of` | `values` | the cell is any one of the listed texts |
| `contains` | `value` | the cell has that text somewhere in it |
| `at_least` | `value` | the cell is a number at or above it |
| `at_most` | `value` | the cell is a number at or below it |
| `between` | `min`, `max` | the cell is a number from min to max, both included |
| `is_filled` | nothing | the cell is not empty |
| `is_empty` | nothing | the cell is empty |

- `column` is the header text exactly as it appears in the file, in any letter case.
- `points` is a whole number from -1000 to 1000. Negative points are a penalty.
- `label` is optional. Use it to say what the rule means in the user's words.
- A tier holds every account that scores at or above its `min` and below the next tier's. An account under every cutoff is shown as "No tier".
- The file is checked strictly. A key that is not listed here is refused, and so is a file over 64 KB. A rubric cannot name a file.
- Rules do not exclude each other. If two rules on one column can both be met, both score. Check ranges for overlap.

A full example is in `sample/rubric.json` in this skill's folder.

## Step 2: run it

The script is `scripts/score.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/score.js" "/path/to/accounts.csv" --rubric "/path/to/rubric.json"
```

The plugin's MCP server also has a read-only tool, `score_accounts`, that works on files in the exports folder. Use this script when the file is somewhere else, or when the user wants a saved file with `--out`.

- `--out scored-accounts.csv` saves every account with Score, Tier and Reasons columns.
- `--name "Company"` names the column that identifies each account.
- `--limit 25` prints more of the top accounts. `--help` lists the options.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/score.js" "${CLAUDE_SKILL_DIR}/sample/accounts.csv" --rubric "${CLAUDE_SKILL_DIR}/sample/rubric.json"
```

## How to read the output

- The tier table shows how many accounts land in each tier. If nearly all land in one tier, the cutoffs or points need another look.
- The rule table shows how many accounts met each rule. A rule met by none or by all does not separate anything. Point that out.
- "Could not read ... as a number" means a number rule met a cell such as "about 40". Those rows got no points from number rules on that column. Tell the user so they can fix the data or accept it.
- An empty cell meets no rule except `is_empty`. A low score can mean missing data, not a poor fit. Say this when many cells are empty.
- Each top account lists the rules it met and the points for each.

## What to report back

1. The tier counts.
2. The top accounts with their reasons.
3. Rules that matched nobody or everybody, and any unreadable numbers.
4. A clear statement that the score reflects the rubric the user approved. It is not a learned model and does not predict revenue.
5. An offer to adjust the rubric and rerun, or to save the scored list with `--out`.

## Never

- Never upload the accounts file or send its rows anywhere. The script runs on this machine.
- Never edit the input file. Save results with `--out` to a new file. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Scores, counts and shares come from the script's output.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never call the score a prediction, a propensity or a probability.
- Never score people on personal traits. This is for company-level fit using fields the user chose.
- Never add a rule the user did not agree to.
- Say plainly what was not checked: the script does not verify that the data in the file is true or current, and it does not look anything up.
