# Postmortem Pilot: Privacy Policy

Effective 6 December 2026. Postmortem Pilot is published by Cloop Universe Tech Ltd ("we").

## What the app reads
When you use the app, it reads the Jira work item you open (description, comments, history, linked work items), pull requests linked to it through the Teamwork Graph, and the Confluence spaces you can see. Every request runs **as you**, so the app only reads what you are already allowed to see.

## Where the data is processed
Everything runs on Atlassian's Forge platform. The draft is written by Forge LLM, which runs on Atlassian's platform. The app makes no calls to servers outside Atlassian, and we do not run any servers of our own. We do not use analytics or tracking.

## What the app stores
In Forge storage, hosted by Atlassian:
- your latest draft and the incident evidence behind it, per work item, keyed by your Atlassian account ID. This can include the display names of people who commented on the incident. It is kept until you generate a new draft for that work item.
- the Confluence space you last published to, keyed by your account ID.

In your Jira and Confluence site, when you choose to publish: the postmortem page, follow-up work items, a comment, a web link and an issue property on the incident. That content belongs to your site and is managed like any other content there.

## Sharing
We do not sell or share your data. We cannot see your site's data: it stays in Atlassian's platform.

## Deleting your data
Uninstalling the app removes its access to your site. Atlassian handles app data in Forge storage under its own policies for Forge apps. To ask about your data, open an issue at https://github.com/nkinnacostly/postmortem-pilot/issues.

## Changes
We will post changes to this policy in this file.
