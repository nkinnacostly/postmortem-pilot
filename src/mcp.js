// Tools exposed to external AI agents (Claude, Cursor, Rovo, ...) through the
// Atlassian MCP server via the rovo:mcp module. Each handler receives the tool
// inputs plus `context`, and runs with the invoking user's permissions.

import { searchIssues, createFollowUp, getJiraBaseUrl, PROPERTY_KEY } from './services/jira.js';
import { listSpaces } from './services/confluence.js';
import {
  fetchIncidentContext, saveDraft, loadDraft, publishPostmortem, parseDraftJson, draftToMarkdown, assertIssueKey,
} from './services/postmortem.js';
import { generateDraft } from './services/llm.js';

const DEFAULT_JQL = 'labels in (incident, outage, postmortem-needed) ORDER BY created DESC';

const ok = (data) => data;
const toolError = (e) => ({ ok: false, error: e.message || String(e), hint: hintFor(e) });
const hintFor = (e) => {
  if (e.status === 404) return 'Check the key and that you can see it in Jira/Confluence.';
  if (e.status === 401 || e.status === 403) return 'You do not have permission for this in Jira/Confluence.';
  if (e.status === 424) return 'Ask a site admin to connect Confluence to Postmortem Pilot.';
  return undefined;
};
const accountOf = (payload) => payload?.context?.accountId || payload?.context?.principal?.accountId || 'mcp-user';
const cloudOf = (payload) => payload?.context?.cloudId;

export async function findIncidents(payload) {
  try {
    const jql = (payload.jql || '').trim() || DEFAULT_JQL;
    const limit = Number(payload.limit) || 10;
    const baseUrl = await getJiraBaseUrl();
    const issues = await searchIssues(jql, limit);
    return ok({
      jql,
      incidents: issues.map((i) => {
        const pm = i.properties?.[PROPERTY_KEY];
        return {
          key: i.key,
          summary: i.fields?.summary,
          status: i.fields?.status?.name,
          priority: i.fields?.priority?.name,
          created: i.fields?.created,
          resolved: i.fields?.resolutiondate,
          url: baseUrl ? `${baseUrl}/browse/${i.key}` : undefined,
          postmortem: pm ? { status: pm.status, url: pm.pageUrl } : null,
        };
      }),
    });
  } catch (e) {
    return toolError(e);
  }
}

export async function getIncidentContext(payload) {
  try {
    const ctx = await fetchIncidentContext(payload.issueKey, { cloudId: cloudOf(payload) });
    return ok({
      note: 'Evidence ids: D = description, C# = comment, E# = timeline event, L# = linked work item, P# = code change. Cite them when drafting.',
      ...ctx,
    });
  } catch (e) {
    return toolError(e);
  }
}

export async function draftPostmortem(payload) {
  try {
    const issueKey = assertIssueKey(payload.issueKey);
    const ctx = await fetchIncidentContext(issueKey, { cloudId: cloudOf(payload) });
    const draft = await generateDraft(ctx, { tier: 'fast', maxTokens: 4000 });
    await saveDraft(issueKey, accountOf(payload), ctx, draft);
    return ok({
      issueKey,
      generator: draft.meta.generator,
      model: draft.meta.model,
      evidenceCoverage: draft.meta.evidence,
      markdown: draftToMarkdown(draft, ctx),
      draft,
      next: 'Review with the user, then call publish-postmortem (optionally passing an edited draftJson).',
    });
  } catch (e) {
    return toolError(e);
  }
}

export async function listConfluenceSpaces(payload) {
  try {
    const spaces = await listSpaces(payload.query || '');
    return ok({ spaces: spaces.slice(0, 50) });
  } catch (e) {
    return toolError(e);
  }
}

export async function publishPostmortemTool(payload) {
  try {
    const issueKey = assertIssueKey(payload.issueKey);
    if (!payload.spaceKey) throw Object.assign(new Error('spaceKey is required (use list-confluence-spaces).'), { status: 400 });
    const accountId = accountOf(payload);
    let ctx;
    let draft;
    if (payload.draftJson) {
      ctx = await fetchIncidentContext(issueKey, { cloudId: cloudOf(payload) });
      draft = parseDraftJson(payload.draftJson, ctx);
    } else {
      const saved = await loadDraft(issueKey, accountId);
      if (saved) ({ ctx, draft } = saved);
      else {
        ctx = await fetchIncidentContext(issueKey, { cloudId: cloudOf(payload) });
        draft = await generateDraft(ctx, { tier: 'fast', maxTokens: 4000 });
      }
    }
    const followUpIndexes = payload.createFollowUps ? draft.followUps.map((_, i) => i) : [];
    const result = await publishPostmortem({ issueKey, accountId, ctx, draft, spaceKey: payload.spaceKey, followUpIndexes, projectKey: payload.projectKey });
    await saveDraft(issueKey, accountId, ctx, draft);
    return ok({ ok: true, page: result.page, followUpTickets: result.tickets, warnings: result.warnings });
  } catch (e) {
    return toolError(e);
  }
}

export async function createFollowUpTicket(payload) {
  try {
    const issueKey = assertIssueKey(payload.issueKey);
    if (!payload.summary) throw Object.assign(new Error('summary is required'), { status: 400 });
    const baseUrl = await getJiraBaseUrl();
    const projectKey = (payload.projectKey || issueKey.split('-')[0]).toUpperCase();
    const ticket = await createFollowUp({
      incidentKey: issueKey,
      projectKey,
      summary: String(payload.summary).slice(0, 120),
      description: payload.description || '',
      priority: ['Highest', 'High', 'Medium', 'Low'].includes(payload.priority) ? payload.priority : 'Medium',
      category: payload.category || 'prevent',
      baseUrl,
    });
    return ok({ ok: true, ticket });
  } catch (e) {
    return toolError(e);
  }
}
