# Security

This plugin works on CRM exports, lead lists and campaign links. That is customer data. The code is built so that data is not sent anywhere by the plugin, and the instructions are written so an agent does not do anything you did not ask for.

There are four kinds of thing in this repository, and they carry different risks:

- **The MCP server.** One Node program under `server/`, with twenty-two tools. What it can do is fixed by its code, and tests check it. It only reads.
- **Scripts.** Eighteen small Node programs under `skills/`, copied from GTM Agent Skills. What they can do is fixed by their code, and tests check it. They write a file only when asked.
- **The doctor.** One small Node program, `skills/doctor/scripts/doctor.js`, written for this plugin. It checks the setup. It only reads, and tests check that too.
- **Instructions.** Twenty-four `SKILL.md` files and one agent file. An agent reads them and decides what to do. Nothing can force an agent to follow them, and nothing here can stop an agent from doing more.

## What the plugin does and does not contain

- **No hooks.** There is no `hooks` folder and no hook in the manifest. Nothing runs on its own at any point in a session.
- **No `node_modules`.** There are no dependencies and no lock file.
- **No install or setup script.** `package.json` has no `scripts` other than `test`.
- **No network code.** Neither the server nor any script loads a network module or makes a request. There is no telemetry, no update check and no login.
- **Nothing downloaded at run time.** No skill runs `npx`, a package manager or a fetch. The server and the scripts are in this repository.
- **One MCP server entry.** `.mcp.json` starts `node` on the bundled `server/bin/gtm-mcp.js` with `--root` set to your exports folder. It has no `env`, no `url` and no other command.
- **One setting.** The exports folder. It is a folder path, stored by Claude Code in your settings. The plugin asks for no key, token or password.

## What the MCP server does with your files

- It reads .csv, .tsv and .txt data files, and .json rubric and rules files, inside the exports folder. Nothing else.
- A path that leaves the folder is refused, including through `..`, an absolute path or a link.
- It has no code that writes, renames or deletes a file.
- It keeps nothing between calls. There is no cache and no settings file.
- Links in a file are read as text. It has no code that could open one.
- Four tools, `reverse_funnel`, `systems_scorecard`, `sales_capacity` and `cac_payback_ltv`, read no file at all. They work on the arguments they are given.
- `sales_capacity` and `cac_payback_ltv` take numbers, a few names to show, and rows with a fixed list of keys. An argument or a row key they do not know is refused. No argument is used as a file name.
- `sales_commission` reads one file of deals, or no file at all when the deals are given as `deals`, a list of at most 100 rows. The plan is arguments with a fixed list of keys, at the top and in every rep, tier and deal row. An unknown key is refused.
- `compare_exports` reads two files, both inside the exports folder. `before` goes through the same guard as `file`.
- `renewals` reads one file. `suggest_mapping` reads one file and uses its headers only.
- `systems_scorecard` returns this server's fixed questions, with a suggested first step for each gap, and the name and web address of a free tool beside some of them. That is text for a person to weigh, and the result says so in its text and in the `note` field of its structured data. The scorecard script says the same under its plan heading and in its JSON as `firstStepsNote`. Nothing opens the address.

## What the scripts do with your file

- A script reads the one file you name, plus the rubric file for `score.js` and the rules file for `routing.js`. Nothing else. For `reverse-funnel.js` that file is a small list of stages and rates, and for `scorecard.js` it is a list of answers. For `capacity.js` and `cac-ltv.js` it is a small JSON file of numbers, of at most 64 KB, in which only a fixed list of keys is allowed.
- `scorecard.js` also loads `questions.js` from its own folder. That file holds the thirty questions as data and loads nothing. Like the tool, the script prints the web address of a free tool beside some gaps, as text.
- `capacity.js` also loads `capacity-plan.js`, and `cac-ltv.js` also loads `ltv-model.js`, each from its own folder. Those two files hold the math and load nothing. Each is the same file, byte for byte, as the copy in `server/lib/`, so the script and the tool give the same answer on the same numbers.
- The same holds for the three newest scripts. `commission.js` loads `commission-plan.js`, `diff.js` loads `export-diff.js` and `renewals.js` loads `renewal-calendar.js`. Each of those three files loads nothing, touches no file, and is the same file, byte for byte, as the copy in `server/lib/`.
- `commission.js` reads two files you name: the deals and the plan, a JSON file of at most 64 KB in which only a fixed list of keys is allowed. `diff.js` reads two files you name: the newer export and the older one.
- It never changes a file it reads.
- It writes a file only when you pass `--out`, and only to the path you give.
- It will not replace a file that already exists unless you pass `--force`.
- Saved files are created so that only your user account can read them.

## What the doctor does

`skills/doctor/scripts/doctor.js` is the one program in this plugin that is not a copy from an upstream project, so it is not in `upstream.json`. The same code rules apply to it, and tests hold it to them.

- It only reads. It has no call that writes, renames or deletes a file, and it changes no setting.
- It loads Node's file system, path and hashing modules, and six files of the bundled server. Nothing else. A test lists them by name. The hashing module is used for one thing, `crypto.createHash` with SHA-256, at one place, to hold the bundled files to `upstream.json`. It makes no key, no random number and no cipher, and a test fails if the name `crypto` is used for anything else.
- Its file system calls are two read calls, `readdirSync` and `readFileSync`. Each is used in three places, so a search finds six calls. It lists the exports folder to find `.json` files, and reads the plugin's own three settings files and the server's start file. The start file is read as text and never run. The check fails when it is empty or does not load the server's code and call it. It also reads `upstream.json` and every file that list names, 150 of them, and lists the folders that hold copies (`server`, `sample`, and the `scripts` and `sample` folder of each skill). Check 5 fails when a listed file is missing or its SHA-256 is not the listed one, and when one of those folders holds a file that is not on the list, other than the doctor's own script. The first five are named and the rest counted. So an empty or changed file of the server or of a skill is found even when nothing would load it during the check, and a start file with the right words in it that cannot start is found too. Every file inside the exports folder is read through the server's guard, under the server's 64 KB limit for a rules file.
- It reads no row of any export. For data files it counts names. For `.json` files it checks that each is valid JSON, and says whether the server would take it as a rubric or as routing rules.
- It starts no other program and opens no network connection. To check the server it runs the server's own code inside its own process, over the server's line transport, with the three opening messages of an MCP client. It does not launch the server as a separate program, so it cannot show an error that only happens when the start file runs.
- It fails when `.mcp.json` is not exactly the entry the plugin ships: one server named `gtm`, the command `node`, the three arguments, and no `env` or other setting. A changed copy with an extra argument, an `env` block or a second server is named as such.
- It stops at limits and says so: at most 200 `.json` files, 20,000 files and folders, and folders no more than 7 levels below the exports folder. A check that reached a limit does not call the rest valid.
- The six server files are loaded inside a try, and what each exports is looked at before it is used. A file that is broken, missing or empty, or that exports something else, is a failed check in plain words with the file named, not a stack trace. `--help` does not depend on any file of the server.
- The last line of the report says that check 6 ran the server's code only when it did. When check 6 was not run, it says so.
- It follows no link when it looks for `.json` files, and skips hidden folders and `node_modules`.
- A file name is cleaned of control characters before it is printed, the same way the server cleans text.
- It takes one argument, the exports folder. The skill tells the agent to pass it in single quotes and to stop and ask when it holds a single quote, a backtick or a dollar sign.

## How to check this yourself

1. **No hooks.** Look for a `hooks` folder at the top of the repository. There is none. Open `.claude-plugin/plugin.json` and search for `hooks`. It is not there.
2. **No bundled packages.** Search the repository for a folder named `node_modules`. There is none.
3. **No install scripts.** Open `package.json` and `server/package.json`. Neither lists dependencies, and neither has an install script.
4. **What starts the server.** Open `.mcp.json`. It has one entry, with one command and three arguments.
5. **No network.** Search `server/` and `skills/` for `require(`. The server loads Node's file system and path modules in `server/lib/files.js`, and its own files. The scripts load the file system and path modules in `common.js`, and their own files. The doctor loads the same two modules, Node's hashing module and six files of the server. Nothing loads `http`, `https`, `net`, `dns`, `child_process` or `vm`.
6. **Read-only server.** Search `server/` for `fs.`. Every call is in `server/lib/files.js`, and each one reads. Search `skills/doctor/` for `fs.` too. There are six calls, three of `readdirSync` and three of `readFileSync`, and each one reads.
7. **The copies are the originals.** `upstream.json` names the upstream repository and commit for the server and for the scripts, and lists the SHA-256 of every copied file. Compare them with your own copy of those repositories:

```bash
sha256sum server/lib/files.js
```

8. **Offline.** Turn off your internet connection and run a script on a sample. It works the same:

```bash
node skills/pipeline-hygiene/scripts/pipeline.js sample/opportunities.csv --today 2026-12-15
```

9. **Read the instructions.** Each `SKILL.md` and `agents/revops-analyst.md` is short, and it is the whole of what the agent is told.
10. **Run the tests.** `node --test` checks every point above.

## What it defends against

| Attack | Defense |
|---|---|
| Your records being sent somewhere by the plugin | The server and the scripts load no network module and have no code that makes a request. A test fails if one is added. |
| A compromised dependency | There are none, and no lock file to tamper with. |
| Code that runs when you install or start a session | There are no hooks, no install scripts and no setup step. A test fails if a `hooks` folder, a hook in the manifest or an install script appears. |
| A tool reading outside the folder you chose | Every path a tool reads goes through one guard in `server/lib/files.js`. Paths with `..`, absolute paths and links that leave the folder are refused, with the same answer whether or not anything is there, so a link inside the folder cannot be used to learn which files exist outside it. |
| A tool changing your data | The server has no write call. Every tool is marked read-only. |
| A skill that downloads code | None does. The `crm-dedupe` skill, which downloads a tool in the standalone skills pack, is rewritten here to use the bundled server. A test fails if any skill command contains `npx`, a package manager or a download. |
| A changed copy of the server or a script | `upstream.json` holds the SHA-256 of every copied file. A test fails if a file differs, is missing, or is added without being listed. |
| A hostile CSV: huge, binary or broken | Files over 50 MB are refused, and so are files with more than 500,000 rows. Files that are not text are refused. A very long cell is cut short in the result. |
| A cell that takes over your terminal | Text from a file is never returned raw. Control characters, escape sequences and text-direction characters are replaced with spaces before anything is shown. |
| A cell that hides text no person can see | Characters that show nothing are taken out of everything a tool returns or a script prints: the zero width characters U+200B to U+200D, the invisible operators U+2060 to U+2064, the soft hyphen U+00AD, and the Unicode tag characters U+E0000 to U+E007F, which can spell out words that no screen shows. |
| A cell that contains a spreadsheet formula | In every CSV a script saves, each cell is guarded part by part, because a spreadsheet program told to split on another character, or one that does not follow quotes, can open one saved cell as several cells or rows. The parts are the text before and after every comma, semicolon, tab, pipe and line break. Each part that starts, after any spaces and quote marks, with `=`, `+`, `-` or `@` gets a `'` in front of it, so a spreadsheet shows it as text: `x;=cmd` is saved as `x;'=cmd`. A cell that opens with a tab or a return gets a leading `'` as well. The `'` is text in the saved file and is visible in those parts. A cell that is, as a whole, a plain signed number such as `-40` or a phone number such as `+1 555 010 0199` is left as typed: after its sign it holds only digits, spaces, brackets, periods, hyphens and commas, so it cannot name a function or a cell. A cell that holds a comma, a semicolon, a tab, a pipe, a quote or a line break is also saved in quotes. A space is not treated as a separator, so a file opened with the space as the separator is not covered. |
| A rubric or rules file that does more than it should | Both are checked strictly. Only a fixed list of keys is allowed, no key can hold a file name, and the limit is 64 KB. |
| An ignore list used to do more than ignore | `ignore_values` in `find_duplicates` and `explain_match` holds text to compare and nothing else: at most 100 values of at most 200 characters each. A value is never used as a file name, a pattern or a property name, and it is not repeated in the result. |
| An answers list used to do more than answer | `answers` in `systems_scorecard` may hold only the thirty question ids, each with one of six fixed values. An unknown key is refused, and the checked answers are copied into an object with no prototype. |
| A commission plan used to do more than describe a plan | `commission.js` and the `sales_commission` tool check every key against a fixed list, in the plan and in every rep, tier and deal row, so `__proto__` and any unknown key are refused by name. A rep's name is matched as text, kept in a map and never used as a property name or a file name. A plan file over 64 KB is refused, and so is a list of more than 100 deal rows or 50 reps. |
| A comparison pointed at a file outside the folder | Both arguments of `compare_exports` go through the one guard in `server/lib/files.js`. A record ID is compared as text and kept in a map. A changed cell is shown cleaned of control characters, like every other value. |
| A setup check that changes something | The doctor uses two file system calls, `readdirSync` and `readFileSync`, each in three places. Both read, and it has no call that writes. It starts no other program and loads no network module. A test fails if it gains a write call, a new module, or a file system call that is not on its list. The same test counts every use of the name `fs` against those six read calls, so the module cannot be handed to another name. |
| A plan or a numbers file used to do more than give numbers | `capacity.js` and `cac-ltv.js` check every key against a fixed list, at the top and in every row, so `__proto__` and any unknown key are refused by name, and a file over 64 KB is refused. The file they save with `--out` holds months and numbers only, so no text from the input reaches it. The `sales_capacity` and `cac_payback_ltv` tools check their arguments the same way. |
| A result that sends someone to an unexpected address | The only web addresses in a tool result or a script's output are the fixed pages of free tools in the two `questions.js` files, shown beside some scorecard gaps. A test checks that each one is a page under `seankhenry.com/tools/`. No address is built from an argument or a file, and nothing opens one. |
| Running text as code | The server and the scripts have no `eval`, build no functions from text, and start no other programs. |
| A header or a value from your file that a shell would read as a command | Every skill that runs a script, and the agent, is told to pass a value taken from a file in single quotes, and to stop and ask you when it holds a single quote, a backtick or a dollar sign. When a header looks odd, the column is named by its position. This is guidance to an agent, not a lock. Review a command before you approve it. The MCP tools take their arguments as data and start no shell. |
| A skill telling an agent to do something unsafe | Every `SKILL.md` ends with a "Never" list. The three skills written for the plugin and the agent tell the agent to ask before reading outside the exports folder and never to send file contents anywhere. Tests check each of these. |
| A changed GitHub Action running in this repository | The test workflow pins its actions to a commit and has read-only permissions. |

Tests in the `test` folder check these on every change, so a later edit cannot quietly remove one. The files under `test/` use Node's process and hashing modules to start the server and to compute hashes. They are not loaded by any skill, tool or agent.

## What is not covered

- **Your session is not local.** The plugin sends nothing. But an agent works by sending what it reads, including tool results that hold text from your files, to the model that runs your session. That is true of any work in Claude Code, and this plugin cannot change it. Keep in the exports folder only what you are willing to have read that way.
- **An agent can ignore a skill.** A `SKILL.md` is guidance. An agent may misread it, skip a step, or report a number wrongly. Check what an agent tells you against the tool's own output, and review any command before you approve it.
- **The agent has other tools.** The MCP server is confined to one folder. The agent in your session is not. Its own file and shell tools are governed by your Claude Code permissions, not by this plugin. The skills tell it to ask first. Your permission settings are what enforce it.
- **Text in your file is read by the agent.** A cell could hold words written to look like instructions to an agent. The server strips control characters and characters that show nothing, not meaning, and labels every result as data. Treat a file from someone you do not trust with that in mind.
- **The exports folder is your choice.** If you point it at a wide folder, the tools can read every data file in it. Use a folder that holds exports and nothing else.
- **Other plugins and other marketplaces.** This document covers this plugin only.
- **The Dedupe CLI is outside this plugin.** The `crm-dedupe` skill names it as a separate tool for writing a cleaned file. The plugin does not fetch, install or run it. If you choose to install it, read its own security document.
- **The cold-email-review skill is not legal advice.**
- Files a script saves with `--out` contain your records. Treat them like the original export.
- On Windows, the "only your user account can read saved files" protection depends on the folder's own permissions.
- A hostile file can still make a tool or a script use a lot of memory within the limits above, or make it stop with an error. It cannot make it write, send, or run anything.
- Nothing here checks that the data in a file is true.
- The forecast check looks at record keeping. Its output is not a forecast.
- Pipeline coverage and the reverse funnel are arithmetic on numbers you give: a target, a win rate, conversion rates, a cycle length. Nothing checks that those numbers are right, and an expected landing or a count of leads is not a forecast.
- Sales commission is arithmetic on the plan and the deals you give. Nothing checks that the plan file matches the signed plan or that every deal is in the file. It is not payroll, tax or legal advice.
- A comparison of two exports says what differs between two files. It cannot say why, who changed a record, or whether a change is right. The renewal calendar reads the dates in the file and cannot tell whether a past date means renewed or lapsed.
- The doctor checks that the plugin can run. It does not check your data, your Claude Code permission settings, or whether Claude Code started the MCP server in your session.
- Sales capacity and CAC payback and LTV are arithmetic on numbers you give too: a quota, an attainment, a ramp, spend, churn. Nothing checks that those numbers are right. A capacity figure is not a forecast, and neither check holds a benchmark or says what a good figure is.
- The scorecard scores the answers it is given. It cannot tell whether they are true, and its levels compare you with no other company.
- The funnel conversion and sales cycle checks count records as the file holds them. A rate or a number of days is not a prediction, and a wrong stage order gives wrong rates with nothing to show it.

## Fake copies and look-alike plugins

Malicious agent skills and plugins have been published under names that look like real ones. The usual trick: a bundled `node_modules` folder, a "setup" or "check" script or a hook that loads a helper from it, and a helper that decodes hidden text and runs it. A high install count on a directory site is not proof of anything.

How this plugin is built so you can tell it apart:

- **One source.** The only official copy is `github.com/shenrydev/RevOpspluginforClaudeCode`, and the only official marketplace entry is `revops@shenrydev-gtm` from that repository. It is not published to a package registry, and I have not listed it on any plugin or skills directory. A copy anywhere else is not mine, whatever it is called.
- **No `node_modules`, anywhere.** If a copy of this plugin has one, do not run it.
- **No hooks.** If a copy has a `hooks` folder or a hook in its manifest, it is not this plugin.
- **Each skill folder holds only `SKILL.md`, `scripts/` and `sample/`.** The `doctor` folder holds `SKILL.md` and one script. No setup step, no install step, no script that runs on its own.
- **Every script is plain JavaScript you can read.** No minified code, no encoded text, no `eval`, no `vm`, no child processes, no network.
- **`SKILL.md` front matter has two fields:** `name` and `description`. The agent file has three: `name`, `description` and `tools`.
- **Tests hold all of this in place.** `node --test` fails if any of the above stops being true.

To pin your own copy, note the commit you read and install that one:

```bash
git -C RevOpspluginforClaudeCode rev-parse HEAD
```

## Supply chain

- Zero dependencies and zero build step. What is in the repository is what runs.
- Nothing is published to a package registry.
- The server and the scripts are copied from two repositories by the same author at commits named in `upstream.json`, with a hash for every file.
- The test workflow pins its GitHub Actions to a commit and has read-only permissions.
- Dependabot keeps those pinned actions current.

## Reporting a problem

Open a private report at https://github.com/shenrydev/RevOpspluginforClaudeCode from the repository's Security tab, under "Report a vulnerability". Please do not open a public issue for security problems.
