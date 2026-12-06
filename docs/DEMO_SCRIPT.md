# Demo video script: Postmortem Pilot (target 3:30, hard limit 5:00)

**Setup before recording:** seed two fresh incidents with `scripts/seed-demo.mjs`: `checkout` for the panel part and `search` for the MCP part. Use the production install (no DEV badge, tool names without the `_development` suffix), set up Claude Code with the MCP server, and pick a Confluence space to publish in. Use 1080p, browser zoom 110%, and close notifications. No copyrighted music.

| Time | Screen | Voice-over |
|---|---|---|
| 0:00–0:20 | Title card, then the Jira incident OPS-xx with its comments | "When an incident is over, someone still has to write the postmortem: the timeline, the root cause, the follow-ups. It's slow, so it gets skipped, and the follow-ups never become tickets. Postmortem Pilot fixes that." |
| 0:20–0:40 | Scroll the incident: description, 5 comments, history, linked release task | "Everything needed is already here: what customers saw, the on-call comments, the status changes, the release that went out and the pull request behind it." |
| 0:40–1:05 | Open the Postmortem Pilot panel and click **Generate**. Show the progress card listing comments, history events, linked items and code changes | "One click. The app reads the incident as me, with my permissions, including PR and commit links, and sends the work to Forge LLM, which runs on Atlassian. When a dev tool is connected, it also pulls linked PRs from the Teamwork Graph." |
| 1:05–1:50 | Draft tab: severity, "N/N statements cite evidence", root cause with confidence, went well or poorly. Zoom in on the evidence ids. Then the Timeline tab | "The draft is blameless, and every statement cites where it came from: comment C3, history event E5, the commit in a comment. Citations the model makes up are removed. What the record doesn't say becomes an open question instead of a guess." |
| 1:50–2:10 | Follow-ups tab: untick one, then **Edit text** to tweak the summary | "You stay in control. Edit the text and pick the follow-ups worth doing." |
| 2:10–2:40 | Choose the "Incident Reviews" space → **Publish page & create 3 work items**. Open the Confluence page: info panel, status macros, timeline table, follow-ups with ticket links, evidence appendix | "Publish creates the follow-up work items, linked to the incident, then the Confluence page with the timeline, the actions linked to those tickets, and an evidence appendix reviewers can check." |
| 2:40–2:50 | Back in Jira: the new comment, the web link and the linked work items | "And the incident now links to its postmortem and its follow-ups." |
| 2:50–3:35 | Terminal with Claude Code (MCP connected): "Find incidents that still need a postmortem." → `find-incidents`. "Draft one for the latest." → `get-incident-context` + `draft-postmortem`. The user corrects the impact. Claude asks to confirm, then `publish-postmortem` with `createFollowUps: true` | "The same workflow is available to any AI agent through the Atlassian MCP server. Six tools are exposed with the rovo:mcp module, plus an open-source skill file that keeps agents blameless, evidence-based and asking before they write." |
| 3:35–3:50 | Closing card: "Postmortem Pilot: Forge · Forge LLM · Teamwork Graph · Atlassian MCP" | "Postmortem Pilot: from incident to postmortem and tracked follow-ups in a minute, so teams actually learn from every incident." |

## Recording tips
- Do the panel generation live, and cut the 20–60 s wait to about 3 s with a visible "time skipped" label.
- Zoom in on the evidence ids and the "statements cite evidence" counter. That is the trust story.
- Make sure the video shows the real app working on the dev site (a rules requirement). Don't use mock-ups.
- Upload to YouTube as **Public** and paste the link into Devpost.
