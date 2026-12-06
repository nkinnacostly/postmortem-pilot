---
name: postmortem-pilot
description: Draft blameless incident postmortems from Jira incidents and publish them to Confluence with linked follow-up work items, using the Postmortem Pilot MCP tools. Use when the user asks to write, draft or publish a postmortem, incident review, RCA or retro for a Jira incident, or to find incidents that still need one.
---

# Postmortem Pilot

You have access to the **Postmortem Pilot** MCP server (an Atlassian Forge app exposed through the
Atlassian MCP server). Its tools run with the user's own Jira and Confluence permissions.

| Tool | Kind | Use it to |
|---|---|---|
| `find-incidents` | read | List incidents (default JQL: labels `incident`, `outage`, `postmortem-needed`) and see which already have a postmortem |
| `get-incident-context` | read | Get the evidence for one incident: description `D`, comments `C#`, history events `E#`, linked work items `L#`, code changes `P#` (pull requests from Teamwork Graph and links found in comments) |
| `draft-postmortem` | read | Have Forge LLM draft the postmortem. Returns Markdown and a structured `draft` JSON |
| `list-confluence-spaces` | read | Find the space key to publish in |
| `publish-postmortem` | **write** | Create the Confluence page, optionally create all follow-ups, and link everything to the incident |
| `create-follow-up-ticket` | **write** | Create one follow-up work item linked to the incident |

## Workflow

1. **Find the incident.** If the user gave a key (e.g. `OPS-42`), use it. Otherwise call
   `find-incidents` (pass a JQL if the user describes the incidents) and ask which one.
2. **Gather evidence.** Call `get-incident-context`. Skim the timeline, comments and code changes.
3. **Draft.** Either call `draft-postmortem`, or write the draft yourself from the context using the
   same JSON shape (`title, severity, summary, impact, timeline[], rootCause{confidence}, contributingFactors[],
   detection, resolution, wentWell[], wentPoorly[], lucky[], followUps[], openQuestions[]`), citing
   evidence ids in every `sources` array.
4. **Review with the user.** Show the Markdown. Point out low-confidence root causes and every open
   question. Ask the user to correct facts. Never present a guess as a fact.
5. **Publish only after explicit confirmation.** Ask which Confluence space (use
   `list-confluence-spaces`) and whether to create the follow-up work items. Then call
   `publish-postmortem` with `issueKey`, `spaceKey`, `createFollowUps`, and `draftJson` (stringified JSON) if you edited
   the draft. Report the page URL and the created work item keys.

## Rules

- **Blameless:** describe systems, signals and decisions. Never attribute fault to a person.
- **Evidence or question:** every statement cites `D`, `C#`, `E#`, `L#` or `P#`. Anything the record
  does not show goes into `openQuestions`. Do not invent impact numbers, times or causes.
- **Write tools need consent:** `publish-postmortem` and `create-follow-up-ticket` change Jira and
  Confluence. Confirm the exact action with the user first, every time.
- **Follow-ups** should be specific, testable and tied to a cause or a detection/response gap
  (category `prevent`, `detect`, `mitigate` or `process`). Prefer 2–6 strong items over many weak ones.
- If a tool returns `ok: false`, show the `error` and `hint` to the user. For example, Confluence may need a
  site admin to connect it to the app.

## Connect

- Claude Code: `claude mcp add --transport http postmortem-pilot https://mcp.atlassian.com/forge/e46b6ca8-0d11-48aa-a347-eb02017384f5`
  then run `/mcp` to sign in with your Atlassian account.
- A site admin must first go to
  **admin.atlassian.com → your site → Connected apps → Postmortem Pilot → Tools** and turn on **Expose tools to MCP-compatible apps**.
- On a development install, tool names carry the environment as a suffix (for example `draft-postmortem_development`).
