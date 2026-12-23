# Changelog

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
