# Changelog

## 0.2.0

The bundled server moves to GTM MCP Server 0.3.0. The plugin now has eleven read-only tools.

- New tool `explain_match`: why one record is, or is not, in a duplicate group. It shows the cleaned values the record is matched on, the rows it is tied to and on which values, and whether each tie is strong on its own.
- `find_duplicates` and `explain_match` take `ignore_values`: up to 100 values that must never link records, such as a shared switchboard number, a shared mailbox or a parent company's website.
- The `crm-dedupe` skill tells the agent to pass `ignore_values` when you name such a value, and to call `explain_match` when you ask why two records were grouped. The `crm-health-check` skill and the `revops-analyst` agent say the same.
- `server/lib/match.js` is now the matching engine shared with the Dedupe CLI and the CRM Dedupe Auditor. Results on the sample files are unchanged.
- The copied skill files are recorded against GTM Agent Skills 0.3.1. They are the same files, byte for byte, as before.
- `upstream.json` records the new commits and the new SHA-256 of each changed file.

Also in this version, from changes made since 0.1.0 without a new version number:

- The win and loss script is corrected. A stage that says not won is counted as a loss, and an amount below zero counts as 0.
- The server's help text lists every tool.
- The plugin has a listing icon, and a test holds it to its exact bytes.
- The tests run on Linux and Windows only.
- A contributing guide and issue templates are added.

## 0.1.0

First version.

- Thirteen skills: ten from GTM Agent Skills 0.3.0 and three new ones, `weekly-revops-review`, `crm-health-check` and `explain-my-export`.
- The GTM MCP Server 0.2.0 is bundled under `server/` with its ten read-only tools. It is started with the exports folder you set and reads nowhere else.
- One subagent, `revops-analyst`.
- The `crm-dedupe` skill is rewritten for the plugin. It audits with the bundled `find_duplicates` tool and downloads nothing. Writing a cleaned file is out of scope.
- One setting, the exports folder.
- Twelve made-up sample files in `sample/`.
- `upstream.json` records the SHA-256 of every copied file, and a test compares them.
- No dependencies, no hooks, no install scripts and no network code.
