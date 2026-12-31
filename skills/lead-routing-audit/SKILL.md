---
name: lead-routing-audit
description: Checks how leads in a CSV export were handed out to owners. Reports leads with no owner, how leads are spread across owners against an even split overall and inside a group such as territory or source, leads sitting with an owner who does not cover their territory when the user gives a small rules file, and the time from created to assigned. Use when the user asks to audit lead routing or lead assignment, check round robin fairness, find unassigned leads, check territory assignment, or asks "who is getting all the leads" or "are leads going to the right rep". Runs a local script on a file the user names. It never reassigns a lead, never judges a rep and nothing is uploaded.
---

# Lead routing audit

Show where leads went, who got more or fewer than an even share, and which ones sit with the wrong owner or with nobody.

## When to use this

- The user has a CSV export of leads with an owner column and wants to know if routing is working.
- The user suspects that leads are piling up with one person, or sitting with no owner.
- The user has territories and wants to find leads that went to an owner outside them.

Do not use it to judge how well an owner works their leads, or to decide what a fair split is. An even split is a yardstick. Many teams weight routing on purpose, by capacity, seniority or part-time hours, and the script cannot know that.

## What to ask the user for

1. The path to the CSV file. If they have not exported one, ask them to export leads from their CRM as CSV with owner, territory or region, created date and assigned date.
2. Whether owners have territories. If so, draft the rules file with them (see below). If not, skip it and say the territory check did not run.
3. The date to count from. Use today's date unless they say otherwise, and always pass it with `--today` so the same file gives the same answer later.
4. Only if they bring it up: how many hours is too long for a lead to wait for an owner. There is no default. Without `--assign-hours` nothing is flagged as slow.
5. Only if the file uses one: the owner value that stands for a queue or "Unassigned".

Do not ask about column names up front. The script guesses them and prints what it used.

## The rules file

A small file the user writes that says which territories each owner usually covers. Draft it with the user. Do not write one on your own and present its output as fact. Save it as a new file next to their data, such as `rules.json`.

```json
{
  "name": "Territories, first draft",
  "notes": "Free text for the user. Who set these and when.",
  "owners": [
    { "owner": "Ada Example", "territories": ["West", "Mountain"] },
    { "owner": "Bo Example", "territories": ["East"] }
  ]
}
```

- `owner` is the name exactly as it appears in the owner column, in any letter case.
- `territories` are values exactly as they appear in the territory column, in any letter case.
- The same rules can be a CSV with an `Owner` column and a `Territory` column, one pair per row.
- An owner who is not in the rules is not checked. Leave out anyone who takes leads from everywhere.
- The file is checked strictly. A key that is not listed here is refused, and so is a file over 64 KB. A rules file cannot name a file.

A full example is in `sample/rules.json` in this skill's folder.

## Run it

The script is `scripts/routing.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/routing.js" "/path/to/leads.csv" --rules "/path/to/rules.json" --today 2026-12-15
```

The plugin's MCP server also has a read-only tool, `audit_lead_routing`, that works on files in the exports folder. Use this script when the file is somewhere else, or when the user wants a saved file with `--out`.

The two do not count the same way. The tool counts a lead as a problem when its owner is not in the rules or when no rule covers its territory. This script lists those leads as not checked. So the totals for one file can differ. Say which one you used, and do not mix their numbers.

Useful options:

- `--by Territory` also shows the spread inside each value of a column. It can be given up to 3 times, such as `--by Territory --by Source`.
- `--assign-hours 24` flags leads that took more than that many hours to be assigned.
- `--unassigned "Unassigned,Lead Queue"` names owner values that mean no owner. An empty cell always does.
- `--out flagged-leads.csv` saves every flagged row with a "Problems" column. Offer this when there are more flagged rows than fit on the screen.
- `--day-first` reads 3/4/2026 as 3 April.
- `--limit 25` prints more flagged rows. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/routing.js" "${CLAUDE_SKILL_DIR}/sample/leads.csv" --rules "${CLAUDE_SKILL_DIR}/sample/rules.json" --by Territory --assign-hours 24 --today 2026-12-15
```

## Check the columns first

Read the "Columns used" line before anything else.

- If a column was not picked up, name it by header text or position: `--owner "Lead Owner"`, `--territory 4`.
- If a column was guessed wrong, name the right one, or pass `none` to turn it off: `--assigned none`.
- Column options: `--owner`, `--territory`, `--created`, `--assigned`, `--name`.
- A "Not checked" line means a check did not run. Tell the user which and why.

## How to read the output

- "Leads with a problem" counts each lead once. In the problem table a lead with two problems is on both lines, so do not add the lines together.
- "Spread across owners" covers leads that have an owner. The even split is those leads divided by the number of owners who hold at least one. An owner with no leads at all is not in the file, so they are not counted. Say so if the user expected someone who is missing.
- "From even" is the number of leads above or below an even split, then the same as a share of the even split. With few leads the gaps are noise. Say that when the counts are small.
- "Spread inside each" group compares only the owners who hold leads in that group.
- "Territory against the rules" counts only leads whose owner is in the rules and whose territory cell is filled in. The lines under it say what was left out, and name any territory that no owner in the rules covers.
- "Time from created to assigned" uses leads with both times. Dates are read as written, with no time zone change. A date with no time of day is read as midnight.
- "No owner, created 7 days ago" counts days from the `--today` date.
- Row numbers are the rows of the file as a spreadsheet program numbers them, blank rows counted, with the header on row 1 unless blank rows come before it.

## What to report back

Keep it short and lead with what to do.

1. One line: how many leads, how many have no owner, how many have a problem.
2. Who holds the most and the fewest leads against the even split, with the counts from the output.
3. The territory mismatches, by owner, and any territory nobody covers.
4. The median and 90th percentile time to assign, and the leads still waiting.
5. What was not checked, and any "Could not read" counts.
6. An offer to save the flagged rows with `--out`.

Describe the spread as a fact about the file. Ask whether the split is meant to be weighted before calling it uneven.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never say an owner is underperforming, or that routing is unfair. The file shows where leads went, not why.
- Never present an even split as the correct split, or any number of hours as a standard for assignment time.
- Never reassign a lead or change anything in the CRM. This skill reads an export.
- Never write the rules file without the user. The territories are theirs to state.
- Say plainly what was not checked: any "Not checked" line, owners missing from the rules, unreadable dates, and that the script only knows what is in the file.
