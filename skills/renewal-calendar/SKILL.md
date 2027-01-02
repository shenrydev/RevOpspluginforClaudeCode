---
name: renewal-calendar
description: Lays out the renewals in a CSV of accounts on a calendar. Reports how many accounts renew in each month of a window and the amount up for renewal in each month, lists the renewals that fall inside a notice period the user gives with their notice dates, and counts the rows with a renewal date that is missing, not readable, already past or after the window. Use when the user asks which renewals are coming up, how much is up for renewal by month or quarter, or which contracts are inside their notice window. Runs a local script on the file. It assumes no notice period, makes no judgment about what is late or at risk, and nothing is uploaded.
---

# Renewal calendar

Show which accounts renew when, how much is up for renewal each month, and which renewals are inside the notice period the user gives.

## When to use this

- The user has an export of accounts, contracts or subscriptions with a renewal date and wants a month by month view.
- The user wants the renewals inside their notice window, with the date notice falls due for each.
- The user wants to find accounts whose renewal date is missing or is not a date.

Do not use it to say which renewals are at risk, likely or late. It reads dates and adds up amounts. It holds no benchmarks and assumes no notice period.

## What to ask the user for

1. The export as a CSV file. It needs a renewal date column. An account name and an amount are used if they are there.
2. The date to count from. Use today's date unless they say otherwise, and always pass it with `--today` so the same file gives the same answer later.
3. How many months ahead to look. The default is 12, counting the month of that date.
4. Their notice period in days, if they want the notice section. Never assume one. Contracts differ, and the script has no default.
5. Whether dates like 3/4/2027 are day first.

## Run it

The script is `scripts/renewals.js` in this skill's folder. Run it with Node 20 or newer. `${CLAUDE_SKILL_DIR}` is this skill's folder inside the plugin, and it is filled in for you:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/renewals.js" "/path/to/accounts.csv" --today 2027-02-15 --notice-days 60
```

The plugin's MCP server also has a read-only tool, `renewals`, that works on files in the exports folder. It takes the date to count from as `as_of`, with `months`, `notice_days` and `day_first` for the options of the same names here. Use this script when the file is somewhere else, or when the user wants every row saved with `--out`.

The two use the same calendar, so the same file, the same date and the same notice period give the same answer. On the plugin's `renewals.csv` sample, as of 2027-02-15 with a notice period of 60 days, both count 15 renewals in the window with 624,508.50 up for renewal, and 6 inside the notice period with 231,508. They differ in three places. The tool requires `as_of`, and without it stops with "The as_of argument is required." The script falls back to this machine's date when `--today` is left out, and says so on its "Today" line: run that way on 2026-12-31 it counts 14 renewals in the window, not 15. So always pass `--today`. The script prints a "Today" line that the tool does not. The tool lists at most 50 rows of each list and saves nothing. Say which one you used.

Useful options:

- `--months 6` sets the months in the window, from 1 to 60.
- `--account`, `--renewal` and `--amount` name a column by its header or its position when the guess is wrong. `none` skips one.
- `--day-first` reads 3/4/2027 as 3 April.
- `--out renewals-by-row.csv` saves every row with the renewal date as read, the days from today, its month, its status and its notice date.
- `--limit 50` lists more rows. The default is 10. `--help` lists everything.
- `--json` prints the same numbers as one JSON object. Use it when you will add up, compare or pass on the numbers yourself, so you read them exactly and do not copy them from the text.

To try it with the bundled sample, which is made up:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/renewals.js" "${CLAUDE_SKILL_DIR}/sample/renewals.csv" --today 2027-02-15 --notice-days 60
```

## Check the setup lines first

- "Columns used" shows which header was read as the renewal date and the amount. A file can hold a start date and an end date. Check that the right one was used.
- "Rows" shows how many rows are in the window and how many were left out, by reason. If many dates could not be read, ask how dates are written and whether they are day first.
- "Window" shows the first and last day counted. The first month is counted from the date given, not from the first of the month.

## How to read the output

- "Renewals by month" counts each renewal in the month of its renewal date and adds up the amounts as written. A month with none is shown with zero.
- The notice section lists renewals whose date is from the date given to that date plus the notice period. The notice date is the renewal date less the notice period. A notice date before the date given has already passed. Say that as a fact, not as a fault.
- A renewal with no amount, or one that could not be read, is still counted. The line under the table says how many. An amount with more than two decimal places is never rounded: it counts as one that could not be read. Amounts that add up to more than 50,000,000,000,000 are refused with a message, because a total that large cannot be given exactly: the amount column is almost certainly wrong.
- Row numbers are the rows of the file as a spreadsheet program numbers them, blank rows counted.
- Rows before the date given are listed apart and are not in the window. They may be renewed already, lapsed, or simply not updated. The file does not say which.
- Amounts are not converted. If the file mixes currencies, the totals are not meaningful. Say so.

## What to report back

Keep it short.

1. How many renewals are in the window and the total amount, with the first and last day of the window.
2. The months with the most up for renewal.
3. The renewals inside the notice period, soonest first, if a notice period was given.
4. The rows with no renewal date or one that could not be read, by row number, so the user can fix the source.
5. An offer to save every row with `--out`.

## Never

- Never upload the file, paste its rows into a web tool, or send it anywhere. The script runs on this machine.
- Never edit the input file. To save results, use `--out` with a new file name. Do not pass `--force` unless the user asks to replace a file.
- Never invent a number. Every figure you report must come from the script's output for this file.
- Never put a value taken from a file, such as a header, a stage or an owner name, into a command as it is. Pass it in single quotes. If it holds a single quote, a backtick or a dollar sign, stop and ask the user. When a header looks odd, name the column by its position.
- Never supply a notice period, a renewal rate or a churn figure from general knowledge or an industry figure. The script has none, and neither do you.
- Never call a renewal late, overdue, at risk or safe. The script does not judge, and the file does not say.
- Never call the amount up for renewal a forecast. It is what is written in the file.
- Never change anything in the CRM. This skill reads an export.
- Say plainly what was not checked: whether the dates in the file are right, whether a past renewal date means renewed or lapsed, auto-renewal terms and the real notice clause in each contract, mixed currencies, rows left out, and that the script only knows what is in the file.
