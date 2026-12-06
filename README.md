# Postmortem Pilot

**Turn a Jira incident into a draft postmortem in Confluence, plus linked follow-up work items. You can do it from the Jira issue view or from any AI agent through the Atlassian MCP server.**

Postmortem Pilot is an Atlassian Forge app built for Codegeist 2026 (Apps for Software Teams, Best app with Atlassian MCP).

---

## The problem

After an incident is fixed, someone still has to write the postmortem. That means piecing together the timeline from Jira history and comments, digging up the PR that caused or fixed it, and turning "we should really…" comments into tracked work. It is slow, tedious and often skipped. When it is skipped, the follow-up actions never become tickets and the same incident happens again.

## What it does

1. **Collects the evidence** for an incident as the current user: description, comments, status, priority and assignee history, linked work items, and pull requests linked to the work item through the **Teamwork Graph** (plus PR and commit links mentioned in comments).
2. **Drafts a blameless postmortem with Forge LLM** (runs on Atlassian): summary, impact, timeline, root cause with a confidence level, contributing factors, detection, resolution, what went well or poorly, where you got lucky, follow-up actions, and **open questions** for anything the record does not answer.
3. **Cites evidence for every statement.** Each item points to `D`, `C3`, `E5`, `L1` or `P2` (description, comment, history event, linked item, code change). Citations the model invents are removed, and the panel shows how many statements are backed by evidence.
4. **Lets you review and edit** in the Jira issue panel: draft, timeline table, follow-ups you can select, and open questions.
5. **Publishes in one click.** It creates the selected follow-up work items (labelled and linked to the incident), then a Confluence page using status macros, a timeline table, an evidence appendix and links to the new work items. It then adds a web link and a comment to the incident and records the result in an issue property.
6. **Exposes six MCP tools** (`rovo:mcp`) so Claude, Cursor, Rovo or any MCP client can run the same workflow, with an open-source [`SKILL.md`](skills/postmortem-pilot/SKILL.md) that teaches the agent to stay blameless and evidence-based and to ask before any write.

## Architecture

```
Jira issue panel (UI Kit)                   External AI agent (Claude, Cursor, Rovo…)
        │ invoke                                       │ MCP (OAuth, user's permissions)
        ▼                                              ▼
 resolver (25 s) ──push──► async event queue    Atlassian MCP server ─► rovo:mcp tools (actions)
        │                    │                                   │
        │              consumer (300 s)                          │
        │              Forge LLM (Claude)                        │
        ▼                    ▼                                   ▼
 ┌──────────────────── shared workflow (src/services) ───────────────────────┐
 │ Jira REST v3 (asUser) · Teamwork Graph curated query (asUser)              │
 │ Confluence REST v2 (asUser) · Forge KVS (per-user drafts)                  │
 └────────────────────────────────────────────────────────────────────────────┘
```

| Piece | Forge / Atlassian feature |
|---|---|
| Issue panel | `jira:issuePanel`, UI Kit (`render: native`) |
| Long AI calls | Async events (`consumer` + `@forge/events` Queue), 300 s timeout, panel polls |
| AI | Forge LLM (`llm` module, `@forge/llm`): Claude Sonnet 5.5 for the panel, Claude Haiku 5.5 for synchronous MCP calls. The draft comes back through a tool call with a JSON Schema, with a plain-JSON retry, a second model and a non-AI template draft as fallbacks |
| MCP | `rovo:mcp` module + 6 `action` modules |
| Code context | Teamwork Graph curated query `jiraWorkItemLinkedExternalPullRequests` |
| Confluence | Multiple-app compatibility (Jira required, Confluence optional), REST v2 `POST /wiki/api/v2/pages` |
| Storage | Forge KVS, keyed per incident **and per user** |

### MCP tools

| Tool | Verb | What it does |
|---|---|---|
| `find-incidents` | GET | JQL search (default: labels `incident`/`outage`/`postmortem-needed`) and whether each has a postmortem |
| `get-incident-context` | GET | All evidence with ids (description, comments, history, linked items, code changes) |
| `draft-postmortem` | GET | Forge LLM draft, returned as Markdown and JSON |
| `list-confluence-spaces` | GET | Spaces the user can publish to |
| `publish-postmortem` | CREATE | Page + optional follow-ups + links back to the incident (accepts an agent-edited `draftJson`) |
| `create-follow-up-ticket` | CREATE | One linked follow-up work item |

## Security and privacy

- Every Jira, Confluence and Teamwork Graph call runs **as the current user** (`asUser()`), so the app never shows or changes anything the user could not already see or change.
- Drafts are stored **per user** in Forge KVS. A draft built from comments only you can see is never shown to someone else.
- Incident data is processed by **Forge LLM on Atlassian's platform**. No external egress and no third-party API keys. `forge deploy` reports the app as eligible for the Runs on Atlassian program.
- The write tools (`publish-postmortem`, `create-follow-up-ticket`) are declared as `CREATE` actions, and the skill tells agents to confirm with the user first.

## Install (judges)

1. Open the installation link from the Devpost submission and install on a Cloud site where you are an admin. Choose **Jira** and connect **Confluence** when prompted (Confluence is needed for publishing).
2. Approve the scopes. The app requests Jira read and write, Confluence page read and write, space read, app storage and two Teamwork Graph read scopes.
3. Open any Jira work item and expand **Postmortem Pilot** in the issue view. To get a realistic incident quickly, run the seed script (below) or label any resolved bug `incident`.
4. Click **Generate postmortem draft**. The draft takes about 20–60 s. Review it, choose a Confluence space, select follow-ups and click **Publish**.

**Linked pull requests:** they appear when the site has a development tool such as GitHub or Bitbucket connected to Jira and the PR references the issue key. Without that, the app still picks up PR and commit links written in comments.

### Try the MCP tools

1. As a site admin, go to **admin.atlassian.com → your site → Connected apps → Postmortem Pilot → Tools** and turn on **Expose tools to MCP-compatible apps**.
2. In Claude Code:
   ```bash
   claude mcp add --transport http postmortem-pilot https://mcp.atlassian.com/forge/e46b6ca8-0d11-48aa-a347-eb02017384f5
   ```
   Run `/mcp` to sign in, then ask: *"Find incidents that still need a postmortem and draft one for the latest."* On a development install, tool names carry the environment as a suffix (for example `draft-postmortem_development`).
3. Optionally copy `skills/postmortem-pilot/` into your agent's skills folder (for Claude Code, `~/.claude/skills/`).

### Seed a demo incident

```bash
JIRA_SITE=https://your-site.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=<token> node scripts/seed-demo.mjs OPS checkout
```

The second argument picks the incident: `checkout` (502s after a deploy) or `search` (empty search results after an index migration).

## Develop

```bash
npm install
npm test                 # unit tests for context building, citation checks, rendering
forge login
forge register           # once, creates your own app id
forge deploy
forge install --site <your-site>.atlassian.net --product jira
forge install --site <your-site>.atlassian.net --product confluence   # needed to publish pages
```

Requires Node.js 22 or 24 (the Forge CLI's supported versions) and `@forge/cli` 16.

## Limitations (honest list)

- Timeline accuracy depends on what is in Jira. Times mentioned only in comment text are interpreted by the model, and they are cited so reviewers can check them.
- Teamwork Graph and `rovo:mcp` are Forge **Preview** features.
- The Teamwork Graph pull-request query was tested on a site with no development tool connected, so it returned no PRs there. The demo's code changes come from PR and commit links in comments.
- If the Jira priority is the only severity signal, the severity is inferred from it and the draft asks the team to confirm.
- Comments are capped at the latest 80 and the history at 300 entries per incident.
- Not yet published on the Atlassian Marketplace.

## License

MIT. See [LICENSE](LICENSE).
