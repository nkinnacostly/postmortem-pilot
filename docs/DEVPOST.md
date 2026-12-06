# Devpost submission: Postmortem Pilot

> Paste-ready text for codegeist2026.devpost.com. All values are filled in; the installation link is kept out of this public repo.

## Project name
Postmortem Pilot

## Elevator pitch (≤200 chars)
Turn a Jira incident into a blameless, evidence-cited postmortem in Confluence plus linked follow-up tickets, from the issue view or from any AI agent via Atlassian MCP.

## Category and bonus
- **Category:** Apps for Software Teams
- **Bonus prize:** Best app with Atlassian MCP

## Links
- Demo video (YouTube, public, 2:44): https://youtu.be/oU5jjwAR7S0
- Installation link: in the developer console → Distribution (Sharing with anyone). Kept out of this public repo; paste it from there.
- Source code: https://github.com/nkinnacostly/postmortem-pilot

---

## About the project

### Inspiration
Every engineering team agrees that postmortems matter, and almost every team falls behind on them. The facts are already in Jira: who noticed what and when, the status changes, the "rolling back now" comment, the PR that caused it. Pulling all of that into a timeline is the dull part, so the postmortem gets written late or never. The "we should add an alert for this" comment never becomes a ticket, and the same incident comes back.

### What it does
Postmortem Pilot reads an incident in Jira and drafts the postmortem for you.

- **Collects the evidence** as the current user: description, comments, status, priority and assignee history, linked work items, and **pull requests linked through the Teamwork Graph**.
- **Drafts a blameless postmortem with Forge LLM**: summary, impact, timeline, root cause with a confidence level, contributing factors, detection, resolution, what went well or poorly, where we got lucky, follow-up actions and open questions.
- **Cites evidence for every statement.** Each one cites the comment (C3), history event (E5), linked item (L1) or PR (P2) it came from. Invented citations are removed, and anything the record doesn't answer becomes an open question instead of a guess.
- **Review in the issue panel**, edit the text and pick which follow-ups to keep.
- **One-click publish**: creates the follow-up Jira work items (labelled and linked to the incident) and a Confluence page with a timeline table, status macros, an evidence appendix and links to those work items. It also posts a comment and a web link on the incident.
- **Works from any AI agent.** Six MCP tools (find incidents, get context, draft, list spaces, publish, create follow-up) are exposed through the **Atlassian MCP server** with the `rovo:mcp` module. An open-source `SKILL.md` teaches agents to stay blameless and evidence-based and to confirm before writing.

### How we built it
- **Forge UI Kit** `jira:issuePanel` for the review experience.
- **Async events**: the resolver collects context and queues a job. A consumer with a 300-second timeout runs the LLM, and the panel polls for the result. This keeps the 25-second resolver limit out of the way.
- **Forge LLM** (`@forge/llm`): Claude Sonnet 5.5 for the panel, Claude Haiku 5.5 for synchronous MCP calls. The model returns the draft through a tool call with a JSON Schema. A plain-JSON retry, a second model and a deterministic template draft are the fallbacks. Incident data stays on Atlassian's platform.
- **Teamwork Graph** curated query `jiraWorkItemLinkedExternalPullRequests` with `requestTeamworkGraph` (asUser).
- **Multiple-app compatibility** (Jira required, Confluence optional) and Confluence REST v2 to create the page in storage format.
- **rovo:mcp** with six `action` modules sharing the same service layer as the panel.
- **Forge KVS** for drafts, keyed per incident *and per user*, so a draft built from restricted comments is never shown to someone else.
- Unit tests (Node test runner) for context building, citation validation, JSON repair and Confluence rendering.

### Challenges we ran into
- **Trust.** An AI postmortem that confidently invents a root cause is worse than none. We designed around evidence ids: the model must cite them, the app drops citations that don't exist, and the panel shows how much of the draft is backed by evidence. Unknowns become explicit open questions.
- **Time limits.** Drafting can take longer than a resolver is allowed to run, so generation moved to an async-event consumer with polling and stale-job recovery.
- **One app across two products.** Publishing to Confluence from a Jira panel meant using Forge's multiple-app compatibility and handling the case where Confluence isn't connected.
- **MCP tool inputs are primitive types.** Agents pass an edited draft back to `publish-postmortem` as a JSON string, which the app validates and normalises.
- **Valid JSON from a fast model.** MCP calls are synchronous, so they use Claude Haiku, which sometimes returned malformed JSON. We switched to Forge LLM tool calling with a JSON Schema and added a retry and field recovery.
- **The app citing itself.** After a publish, a regenerated draft cited the app's own comment and follow-up tickets as evidence. The app now leaves its own output out of the evidence.

### Accomplishments that we're proud of
- The full loop from incident to postmortem page to tracked follow-ups to links back to the incident, in one click or one agent conversation.
- The model must cite evidence for each statement, and the panel shows how many do. In the demo video, 32 of 32 statements cite evidence.
- The same workflow powers both the in-product UI and the MCP tools.

### What we learned
- `rovo:mcp` tools only reach MCP clients after a site admin turns on **Expose tools to MCP-compatible apps** for the app, and on a development install the tool names carry an environment suffix such as `_development`.
- Teamwork Graph curated queries are strongly typed, so we introspected the schema to get the pull-request fields right. Linked PRs only exist when a development tool is connected, so we also read PR and commit links from comments.
- Responders type the real incident times into comments. Ticket created and resolved times are bookkeeping, so the draft takes the impact window from the comments and cites them.
- Structured output through tool calling was far more reliable than asking for JSON in text.

### What's next for Postmortem Pilot
- Publish to the Atlassian Marketplace.
- Trigger automatically when an incident is resolved (Jira event plus a Rovo agent).
- Pull deployments from the Teamwork Graph (`jiraWorkItemLinkedExternalDeployments`) and JSM alert timelines.
- Trend reports across postmortems, such as recurring contributing factors and follow-up completion rate.

## Built with
forge, atlassian-forge, ui-kit, forge-llm, rovo-mcp, teamwork-graph, jira, confluence, javascript, react, node.js

---

## Required write-ups

### How the project meets the main technology requirement
Postmortem Pilot is a Forge app (manifest, Forge runtime nodejs24.x). It uses a Jira issue panel (UI Kit), Forge resolvers, async events, Forge LLM, Forge KVS and the `rovo:mcp` and `action` modules. It integrates Jira (read incident, create and link work items, comments, remote links, issue properties), Confluence (create pages through multiple-app compatibility) and the Teamwork Graph (linked pull requests).

### Bonus: Best app with Atlassian MCP
The app declares a `rovo:mcp` module exposing six tools through the Atlassian MCP server at `https://mcp.atlassian.com/forge/e46b6ca8-0d11-48aa-a347-eb02017384f5`: `find-incidents`, `get-incident-context`, `draft-postmortem`, `list-confluence-spaces`, `publish-postmortem` and `create-follow-up-ticket`. They run with the calling user's permissions. Read tools use `GET`; the two tools that change data use `CREATE`. The repo includes an open-source `skills/postmortem-pilot/SKILL.md` that users add to third-party agents such as Claude Code. It defines the workflow (find → gather evidence → draft → review → publish), requires citations, keeps the language blameless and makes the agent confirm before any write. We tested all six tools from Claude Code on our dev site: it found incidents, read the evidence, drafted a postmortem, published a Confluence page and created a linked follow-up work item.

### Testing instructions for judges
1. Install with the installation link on a site with **Jira and Confluence**. Connect Confluence when prompted and approve the scopes.
2. Open a resolved Jira work item with a few comments. You can label any bug `incident`, or create the demo incident with `scripts/seed-demo.mjs` (see README).
3. In the issue view, open **Postmortem Pilot** → **Generate postmortem draft** (about 20–60 s).
4. Review the Draft, Timeline, Follow-ups and Open questions tabs. Optionally click **Edit text**.
5. Choose a Confluence space → **Publish page & create N work items**. Open the page link; the new work items are linked to the incident.
6. MCP: as a site admin, go to **admin.atlassian.com → your site → Connected apps → Postmortem Pilot → Tools** and turn on **Expose tools to MCP-compatible apps**. Then `claude mcp add --transport http postmortem-pilot https://mcp.atlassian.com/forge/e46b6ca8-0d11-48aa-a347-eb02017384f5`, `/mcp` to sign in, and ask *"Draft a postmortem for <KEY>"*.

Linked pull requests appear when a development tool is connected to Jira. Without one, PR and commit links mentioned in comments are still used.
