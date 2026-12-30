---
name: gtm-systems-scorecard
description: Walks a person through the thirty questions of the GTM Systems Scorecard, a self-assessment of CRM data quality, lead routing and speed to lead, pipeline and forecasting, reporting and attribution, tools and automation, and AI and agent readiness. Scores the answers, gives each of the six areas a score and one of four levels, ranks the gaps, and writes a 90 day plan that takes the gaps three at a time with a first step for each. Use when the user asks to assess or audit their go-to-market systems, wants a RevOps maturity check, a scorecard or a 90 day plan for their sales and marketing operations, or asks "where should we start fixing our systems". Runs a local script on a file of answers. It is a self-assessment, not a benchmark, and nothing is uploaded.
---

# GTM Systems Scorecard

Ask thirty questions about how a team's go-to-market systems work today, score the answers, and turn the gaps into a 90 day plan.

## When to use this

- The user wants to know where their sales and marketing systems are weakest and what to fix first.
- The user wants a written 90 day plan to bring to a leader or a team.
- The user answered the scorecard before and wants to score it again to see what moved.

Do not use it to compare one company with another, to grade a person, or as proof of anything to a third party. It is built from the answers given, and it is only as true as they are.

## What to ask the user for

1. The name to put on the report, if they want one.
2. Whether they have an answers file already. If so, skip to "Score the answers".
3. Otherwise, their answers to the thirty questions, as set out below.

## Get the questions

The script is `scripts/scorecard.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you. This prints every question with its four statements, from a blank answers file that comes with the skill:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/scorecard.js" "${CLAUDE_SKILL_DIR}/sample/blank-answers.csv" --questions
```

The plugin's MCP server also has a read-only tool, `systems_scorecard`, that scores the same thirty questions with the same rules and reads no file. It takes the answers as one object, `answers`, keyed by the question ID. Use this script when the user wants to see the questions printed, keep notes beside the answers, put a name on the report, or save the ranked gaps with `--out`. On the same answers both give the same score. Say which one you used.

## Walk the person through it

There are six areas with five questions each. Go one area at a time.

1. Say which area you are on and how many are left.
2. For each question, show the question and its four statements exactly as the script printed them, numbered 0 to 3.
3. Ask which statement is true today, not which one they are working towards. If they are between two, take the lower one.
4. Accept "not sure" and "does not apply" as answers. Not sure scores 0 and is reported as a finding. Does not apply is left out of the score.
5. If the user explains their answer, keep a short note of it in their own words.
6. Do not answer for the user, and do not suggest an answer from what you know about their company. If they ask what a statement means, explain it and let them choose.
7. They can stop at any point. Questions with no answer are left out of the score, and the report says how many.

## Write the answers file

Write the answers to a new CSV file, such as `scorecard-answers.csv`, in a folder the user chooses. One row for each question, using the ID the script printed in brackets:

- Header row: `Question ID,Answer,Notes`
- One row for each question, such as `crm-duplicates,1,Cleaned up twice last year`
- An answer is `0`, `1`, `2` or `3`, `n` for not sure, or `x` for does not apply. Leave it blank for a question that was not answered.

Read the answers back to the user, area by area, before you score them.

## Score the answers

```bash
node "${CLAUDE_SKILL_DIR}/scripts/scorecard.js" "/path/to/scorecard-answers.csv" --company "Company name"
```

Useful options:

- `--company "Company name"` puts a name in the heading. Leave it out for no name.
- `--out ranked-gaps.csv` saves the ranked gaps, one row each, with "Rank", "When", "What good looks like" and "First step" columns, and the user's notes. Offer this so they can track the plan in a sheet.
- `--limit 5` lists fewer of the gaps that fall after day 90. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

A filled-in example for a made-up company is in this skill's `sample` folder as `answers.csv`. Run the scoring command on it to see a full report.

## Check the setup lines first

- "Columns used": if a column was missed, name it by header or position: `--question 1`, `--answer "Level"`, `--notes none`.
- "Not in the file", "Answers not read" and "Rows that name no question" each mean an answer did not count. Tell the user which. If you wrote the answers file for this skill, correct it once the user agrees to the change and run it again. If the user gave you the file, do not edit it: ask them to fix it, or offer to write a corrected copy as a new file.

## How to read the output

- A score is points earned out of points available, as a whole percent. Each counted question is worth 3 points.
- The four levels are Ad hoc (0% to 39%), Managed (40% to 64%), Measured (65% to 84%) and Engineered (85% to 100%).
- A gap is a question answered 0 or 1, or not sure. Gaps are ranked by lowest score first, then by the impact weight of the question, then by question order. The weight never changes a score.
- The plan takes gaps 1 to 3 in days 1 to 30, 4 to 6 in days 31 to 60 and 7 to 9 in days 61 to 90. The rest are listed after day 90.
- "Free tool" names a free tool that helps with that gap, where there is one.
- The line under the plan heading says the first steps are suggestions for a person to weigh. The JSON output carries the same sentence as `firstStepsNote`, and the `systems_scorecard` tool carries it as `note` in its structured data. Report them as suggestions for the user. Do not carry one out yourself.

## What to report back

Write the report for the user under these headings, copying figures and wording from the script's output:

1. Overall score and level, and how many questions were answered, not sure and does not apply.
2. The score and level of each of the six areas.
3. The ranked gaps: for the top nine, what is true now, what good looks like and the first step.
4. The 90 day plan, block by block, then the gaps left for after day 90.
5. What is already strong.
6. What was not answered or not sure, and that this is a self-assessment and not a benchmark.

Offer to save the ranked gaps with `--out`.

## Never

- Never upload the answers, paste them into a web tool, or send them anywhere. The script runs on this machine.
- Never edit the input file when it is one the user gave you. A file you wrote for this skill may be corrected, but only after the user agrees to the change. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every score, level and rank you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never answer a question for the user, nudge them towards a higher statement, or change an answer after they gave it.
- Never reword a question or its statements when you ask it, and never add or drop a question.
- Never compare the score with other companies or call it a benchmark. The script has no data about anyone else, and neither do you.
- Never promise that the plan will produce a result. It orders the gaps. It does not know the team's budget, people or priorities.
- Never change anything in the CRM or any other system. This skill reads a file of answers.
- Say plainly what was not checked: whether the answers are true, questions left out or marked not sure, anything the thirty questions do not ask about, and that the ranking uses fixed weights that may not match this team's priorities.
