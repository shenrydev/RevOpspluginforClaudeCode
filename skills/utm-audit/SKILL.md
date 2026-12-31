---
name: utm-audit
description: Checks the UTM tags on a list of links before a campaign goes out. Finds links with no utm_source, utm_medium or utm_campaign, a tag used twice, tag names in the wrong letter case, values with spaces or odd characters, the same value written more than one way such as Email and email or paid-social and paid_social, and a utm_medium that is not on the allowed list. Use when the user asks to audit UTMs, check tracking links, clean up campaign tagging, find out why a channel report shows the same source twice, or asks "are these links tagged right". Reads links as text from a file. It never opens a link and nothing is uploaded.
---

# UTM audit

Catch tagging mistakes on campaign links before they split one channel into several lines of a report.

## When to use this

- The user has a list of campaign links, in a text file or a spreadsheet export, and wants them checked.
- A report shows what should be one source or medium as two or more.
- Before a launch, to check a batch of new links against the team's naming rules.

Do not use it to check that a link works or where it leads. The script reads the text of each link and never opens one.

## What to ask the user for

1. The path to the file. It can be a text file with one link per line, or a CSV with a column of links.
2. Their allowed list of `utm_medium` values, if they have one. If they do not, use the default list and say that it is only a starting set.
3. Nothing else up front. If the CSV column is not found, the script lists the columns so you can name one.

If the user pastes links into the chat, save them to a new text file, one per line, and run the script on that file. Tell them where you saved it.

## Run it

The script is `scripts/utm.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/utm.js" "/path/to/links.csv"
```

The plugin's MCP server also has a read-only tool, `audit_utms`, that works on files in the exports folder. Use this script when the file is somewhere else, or when the user wants a saved file with `--out`.

Useful options:

- `--column "Final URL"` names the CSV column that holds the links, by header or position.
- `--mediums email,cpc,paid_social,organic_social` replaces the default allowed list with the user's own.
- `--out utm-problems.csv` saves every link that has a problem, with the problems listed.
- `--limit 50` prints more rows. `--help` lists the options.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/utm.js" "${CLAUDE_SKILL_DIR}/sample/links.csv"
```

## How to read the output

- "Links with a problem" counts each link once. In the problem table a link with two problems is on both lines.
- "No UTM tags at all" is its own line. Such a link may be fine. Links between pages of the user's own site should not carry UTM tags. Ask before calling it a mistake.
- "Missing" covers a tag that is absent and a tag with an empty value.
- "A tag appears more than once" means the link has, for example, two `utm_campaign` tags. Which one a reporting tool keeps varies, so one should be removed.
- "Tag name not in lower case" means something like `UTM_Source`. Many reporting tools only read the lower case names.
- "Value has a space or an unusual character" flags anything other than letters, digits, hyphen, underscore and period. This includes ad platform placeholders in curly braces. If the user uses those on purpose, say the flag can be ignored for them.
- "Values written more than one way" lists each value with its spellings and how many links use each. The most used spelling is treated as the intended one, and the first seen when there is a tie. Links with any other spelling are flagged. The script does not know which spelling is right. Ask the user which they want.
- "Not on the allowed list" compares `utm_medium` with the list in use, ignoring letter case. With the default list this is only a prompt to look. It is not an error until the user confirms their list.
- "Not a web link" is a line that does not start with `http://` or `https://`, such as a link with the scheme left off.
- Row numbers are spreadsheet rows for a CSV, blank rows counted, with the header on row 1 unless blank rows come before it, and line numbers for a text file.

## What to report back

1. How many links were read and how many have a problem.
2. The problems with counts, largest first, leaving out the lines with zero.
3. Each value written more than one way, with a question: which spelling do you want to keep?
4. The exact rows to fix, with the fix in plain words.
5. Whether the allowed medium list was the default or the user's own.
6. An offer to save the flagged links with `--out`.

If the user asks for corrected links, write them to a new file and show the before and after for each. Do not change the original.

## Never

- Never open, fetch or follow any link in the file. Not to "check it works", not for any reason. Links are read as text only.
- Never upload the file or send its contents anywhere. The script runs on this machine.
- Never edit the input file. Save results with `--out` to a new file. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Counts come from the script's output.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never decide the naming standard for the user. Show the spellings in use and ask.
- Say plainly what was not checked: whether the links load, whether they redirect, whether the landing pages keep the tags, and whether the values match what the user's reporting tool expects.
