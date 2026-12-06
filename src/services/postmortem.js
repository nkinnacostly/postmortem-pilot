// The end-to-end workflow shared by the Jira panel and the MCP tools.

import { kvs } from '@forge/kvs';
import * as jira from './jira.js';
import * as confluence from './confluence.js';
import { getLinkedPullRequests } from './teamworkGraph.js';
import { buildIncidentContext } from '../lib/context.js';
import { normalizeDraft, draftToMarkdown } from '../lib/draft.js';
import { draftToStorage } from '../lib/storage-format.js';
import { adf } from '../lib/adf.js';

const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;

export function assertIssueKey(issueKey) {
  const key = String(issueKey || '').trim().toUpperCase();
  if (!ISSUE_KEY_RE.test(key)) throw new jira.ApiError(`"${issueKey}" is not a valid Jira work item key (e.g. OPS-42)`, 400);
  return key;
}

// Drafts are stored per user: a draft can contain comments only its author may see.
const userKey = (accountId) => String(accountId || 'anonymous').replace(/[^a-zA-Z0-9:._-]/g, '_');
export const storeKeys = (issueKey, accountId) => ({
  ctx: `ctx:${issueKey}:${userKey(accountId)}`,
  draft: `draft:${issueKey}:${userKey(accountId)}`,
  job: `job:${issueKey}:${userKey(accountId)}`,
});

/** Collect everything the app knows about an incident (as the current user). */
export async function fetchIncidentContext(issueKeyInput, { cloudId, siteUrl } = {}) {
  const issueKey = assertIssueKey(issueKeyInput);
  const [issue, baseUrl] = await Promise.all([jira.getIssue(issueKey), jira.getJiraBaseUrl(siteUrl)]);
  const [comments, changelog, linkedDetails, twg] = await Promise.all([
    jira.getComments(issueKey),
    jira.getChangelog(issueKey),
    jira.getLinkedDetails(issue),
    getLinkedPullRequests(cloudId, issue.id),
  ]);
  const ctx = buildIncidentContext({ issue, comments, changelog, linkedDetails, pullRequests: twg.pullRequests, baseUrl });
  ctx.existingPostmortem = issue.properties?.[jira.PROPERTY_KEY] || null;
  ctx.sources = { teamworkGraph: twg.note };
  return ctx;
}

export async function saveDraft(issueKey, accountId, ctx, draft) {
  const k = storeKeys(issueKey, accountId);
  await Promise.all([kvs.set(k.ctx, ctx), kvs.set(k.draft, draft)]);
}

export async function loadDraft(issueKey, accountId) {
  const k = storeKeys(issueKey, accountId);
  const [ctx, draft] = await Promise.all([kvs.get(k.ctx), kvs.get(k.draft)]);
  return ctx && draft ? { ctx, draft } : null;
}

/**
 * Publish: create the selected follow-up tickets, then the Confluence page
 * (which links to them), then link everything back to the incident.
 */
export async function publishPostmortem({ issueKey, accountId, ctx, draft, spaceId, spaceKey, followUpIndexes, projectKey, siteUrl }) {
  const key = assertIssueKey(issueKey);
  const baseUrl = ctx.issue.url ? ctx.issue.url.replace(/\/browse\/.*$/, '') : await jira.getJiraBaseUrl(siteUrl);
  const space = spaceId ? { id: spaceId } : await confluence.getSpaceByKey(spaceKey);

  const indexes = (followUpIndexes || []).filter((i) => Number.isInteger(i) && draft.followUps[i]);
  const targetProject = (projectKey || ctx.issue.project.key || '').toUpperCase();
  const results = await Promise.allSettled(indexes.map((i) => jira.createFollowUp({
    incidentKey: key,
    projectKey: targetProject,
    baseUrl,
    ...draft.followUps[i],
  })));
  const tickets = [];
  const ticketErrors = [];
  results.forEach((r, n) => {
    if (r.status === 'fulfilled') {
      tickets.push(r.value);
      draft.followUps[indexes[n]].key = r.value.key;
    } else {
      ticketErrors.push(`${draft.followUps[indexes[n]].summary}: ${r.reason?.message}`);
    }
  });

  const storage = draftToStorage(draft, ctx, { createdTickets: tickets });
  const page = await confluence.createPage({ spaceId: space.id, title: draft.title, storage, jiraBaseUrl: baseUrl });

  const property = {
    status: 'published',
    pageId: page.id,
    pageUrl: page.url,
    title: page.title,
    publishedAt: new Date().toISOString(),
    publishedBy: accountId || null,
    severity: draft.severity,
    generator: draft.meta?.generator,
    followUps: tickets.map((t) => ({ key: t.key, summary: t.summary, url: t.url })),
  };

  const followUpNodes = tickets.length
    ? [adf.p(adf.text('Follow-up work items: '), ...tickets.flatMap((t, i) => [i ? adf.text(', ') : null, t.url ? adf.link(t.key, t.url) : adf.text(t.key)]).filter(Boolean))]
    : [];
  const sideEffects = await Promise.allSettled([
    jira.setPostmortemProperty(key, property),
    jira.addRemoteLink(key, { url: page.url, title: page.title, pageId: page.id }),
    jira.addComment(key, adf.doc(
      adf.p(adf.text('📝 Draft postmortem published by Postmortem Pilot: '), adf.link(page.title, page.url)),
      ...followUpNodes,
      adf.p(adf.text('Please review the draft and resolve its open questions before the postmortem review.')),
    )),
  ]);
  const warnings = [
    ...ticketErrors,
    ...sideEffects.filter((r) => r.status === 'rejected').map((r) => r.reason?.message),
  ].filter(Boolean);

  return { page, tickets, warnings, property };
}

export function parseDraftJson(draftJson, ctx, generator = 'external-agent') {
  let raw;
  try {
    raw = typeof draftJson === 'string' ? JSON.parse(draftJson) : draftJson;
  } catch (e) {
    throw new jira.ApiError(`draftJson is not valid JSON: ${e.message}`, 400);
  }
  return normalizeDraft(raw, ctx, { generator });
}

export { draftToMarkdown };
