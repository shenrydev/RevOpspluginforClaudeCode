---
name: snapshot-diff
description: Compares two CSV exports of the same records, taken at two times, by a record ID column. Reports which records were added, which were removed and which changed, with the cells that changed for each record as they were and as they are, how many records changed in each column, and the rows left out because they have no ID or repeat one. Use when the user asks what changed between two exports, wants to check what a bulk update, an import or a cleanup did, or wants to compare this week's pipeline export with last week's. Runs a local script on two files. It changes nothing, merges nothing, and nothing is uploaded.
---

# Snapshot diff

Compare two exports of the same records and say exactly what is different: the records added, the records removed, and the cells that changed.

## When to use this

- The user has an export from before and after a bulk update, an import, a cleanup or a migration and wants to see what it did.
- The user has two exports of the same list from two dates, such as open deals last week and this week, and wants the differences.
- The user wants proof that a change touched only the records and columns it was meant to.

Do not use it to find duplicates inside one file (use crm-dedupe), or to say why something changed. It compares text. It does not merge files or write anything back.

## What to ask the user for

1. The older export and the newer export, both as CSV files, and which is which.
2. The record ID column, if the guess is wrong. It must be a stable ID from the source system, not a name, because a renamed record would count as one removed and one added.
3. Any columns to leave out of the comparison, such as a last modified date that changes on every save.

## Run it

The script is `scripts/diff.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you. The newer file is named first:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/diff.js" "/path/to/newer.csv" --before "/path/to/older.csv"
```

The plugin's MCP server also has a read-only tool, `compare_exports`, that works on files in the exports folder. It takes the newer export as `file` and the older one as `before`, with `id_column`, `before_id_column` and `ignore_columns` for what `--id`, `--before-id` and `--ignore` do here. Use this script when a file is somewhere else, or when the user wants every difference saved with `--out`.

The two use the same comparison, so the same two files give the same answer. On the plugin's `export-after.csv` and `export-before.csv` samples, with the Modified column left out, both report 2 records added, 2 removed, 6 changed and 4 unchanged. They differ in three places. The script names each file by the path you gave and the tool by its name in the exports folder. The tool lists at most 50 records of each kind, and a `limit` of 51 is refused, where `--limit 51` is accepted here. The tool saves nothing, so past its cap only this script's `--out` file holds every difference. Say which one you used.

Useful options:

- `--id 'Account ID'` names the record ID column by its header or its position. `--before-id` names it in the older file when the header differs there. Without it, the older file's ID column is the one with the same header text. Neither option takes `none`.
- `--ignore 'Last Modified'` leaves a column out of the comparison. Repeat it for more columns.
- `--out differences.csv` saves one row for each added record, each removed record and each changed cell, whole.
- `--limit 50` lists more records of each kind. The default is 10. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample, which is made up:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/diff.js" "${CLAUDE_SKILL_DIR}/sample/after.csv" --before "${CLAUDE_SKILL_DIR}/sample/before.csv" --ignore Modified
```

## Check the setup lines first

- "Columns used" shows the record ID column. If it is a name or anything that can change, ask the user for the real ID column and run again.
- "Compared" lists the columns that are in both files. A column in only one file is listed apart and is not compared. When the two ID columns have different headers, a column with the header of the other file's ID column is listed as not compared, with that reason.
- "Rows with no ID" and "Rows that repeat an ID" are left out. If there are many, the ID column is probably wrong.
- If almost every record is added and removed, the two files do not share IDs. Say so and ask.

## How to read the output

- "Added" is in the newer file only. "Removed" is in the older file only. "Changed" is in both, with at least one compared cell that differs.
- "Changes by column" counts the records that changed in each column. A column that changed on every record is often a date stamp to leave out with `--ignore`.
- Each changed record lists its cells as they were and as they are, with its row in each file. Row numbers are the rows of the file as a spreadsheet program numbers them, blank rows counted.
- A cell is shown up to 40 characters. When the two sides are shown the same, the line also says where they first differ, or that they differ only in spacing or in characters that do not show. Pass that on as it is.
- An ID is shown up to 40 characters, cleaned. When an ID holds characters that do not show, or two different IDs are shown as the same text, the line says so in brackets after the row, as in `(this ID holds 1 character that does not show, and another ID is shown the same as this one)`. Pass that on: such records look alike and are not the same record. The structured output carries it as `idCharactersNotShown` and `idShownLikeAnother` on such a record.
- Cells are compared as text with the spaces around them taken off. "31000" and "31,000" count as a change. Say so when a change looks like formatting only.
- The lists are capped. The line that starts "Capped" says how many more there are. The saved file has them all.

## What to report back

Keep it short.

1. How many records were added, removed, changed and unchanged.
2. Which columns changed most, and anything that looks like formatting only.
3. A few changed records that matter, with the cell as it was and as it is.
4. Rows left out for a missing or repeated ID, and columns that are in only one file.
5. An offer to save every difference with `--out`.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for these two files.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never say why a record changed or who changed it. The files do not say.
- Never call a change an error or a fix. The user decides which it is.
- Never merge the files, undo a change or change anything in the CRM. This skill reads two exports.
- Say plainly what was not checked: columns that are in only one file, columns left out with `--ignore`, rows with no ID or a repeated ID, records whose ID itself changed (they show as one removed and one added), changes that were made and undone between the two exports, and the records past the cap unless `--out` was used.
