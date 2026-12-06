// Jira REST calls. Everything runs asUser(), so the app only ever sees and
// changes what the person using it is allowed to see and change.

import api, { route } from '@forge/api';
import { textToAdf, adf } from '../lib/adf.js';

export const PROPERTY_KEY = 'postmortem-pilot';
const ISSUE_FIELDS = 'summary,description,status,priority,labels,components,created,resolutiondate,resolution,reporter,assignee,issuelinks,issuetype,project';

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function jira(path, options = {}) {
  const res = await api.asUser().requestJira(path, {
    ...options,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  const body = text ? safeJson(text) : null;
  if (!res.ok) {
    const msg = body?.errorMessages?.join('; ') || JSON.stringify(body?.errors || body || text).slice(0, 500);
    throw new ApiError(`Jira API ${res.status}: ${msg}`, res.status, body);
  }
  return body;
}

const safeJson = (t) => { try { return JSON.parse(t); } catch { return t; } };

// No module-level caching: a warm runtime can serve several sites.
export async function getJiraBaseUrl(siteUrl) {
  if (siteUrl) return siteUrl.replace(/\/$/, '');
  try {
    const info = await jira(route`/rest/api/3/serverInfo`);
    return (info?.baseUrl || '').replace(/\/$/, '');
  } catch {
    return '';
  }
}

export async function getIssue(issueKey) {
  const params = new URLSearchParams({ fields: ISSUE_FIELDS, properties: PROPERTY_KEY });
  return jira(route`/rest/api/3/issue/${issueKey}?${params}`);
}

export async function getComments(issueKey) {
  const params = new URLSearchParams({ maxResults: '100', orderBy: 'created' });
  const res = await jira(route`/rest/api/3/issue/${issueKey}/comment?${params}`);
  return res?.comments || [];
}

export async function getChangelog(issueKey) {
  const all = [];
  let startAt = 0;
  for (let page = 0; page < 3; page += 1) {
    const params = new URLSearchParams({ startAt: String(startAt), maxResults: '100' });
    const res = await jira(route`/rest/api/3/issue/${issueKey}/changelog?${params}`);
    const values = res?.values || [];
    all.push(...values);
    if (res?.isLast !== false || !values.length) break;
    startAt += values.length;
  }
  return all;
}

/** Fetch descriptions of up to `max` linked work items (best effort). */
export async function getLinkedDetails(issue, max = 15) {
  const keys = (issue.fields?.issuelinks || [])
    .map((l) => (l.outwardIssue || l.inwardIssue)?.key)
    .filter(Boolean)
    .slice(0, max);
  const out = {};
  await Promise.all(keys.map(async (key) => {
    try {
      const params = new URLSearchParams({ fields: 'description,labels' });
      const res = await jira(route`/rest/api/3/issue/${key}?${params}`);
      out[key] = { description: res?.fields?.description, labels: res?.fields?.labels || [] };
    } catch {
      // The user may not have access to every linked item; skip it.
    }
  }));
  return out;
}

export async function searchIssues(jql, maxResults = 15) {
  const params = new URLSearchParams({
    jql,
    maxResults: String(Math.min(Math.max(maxResults, 1), 50)),
    fields: 'summary,status,priority,created,resolutiondate,labels,issuetype,assignee',
    properties: PROPERTY_KEY,
  });
  const res = await jira(route`/rest/api/3/search/jql?${params}`);
  return res?.issues || [];
}

export async function getPostmortemProperty(issueKey) {
  try {
    const res = await jira(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`);
    return res?.value || null;
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export async function setPostmortemProperty(issueKey, value) {
  await jira(route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY_KEY}`, {
    method: 'PUT',
    body: JSON.stringify(value),
  });
}

async function pickIssueType(projectKey) {
  const res = await jira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  const types = res?.issueTypes || res?.values || [];
  const standard = types.filter((t) => !t.subtask);
  return standard.find((t) => /^task$/i.test(t.name))
    || standard.find((t) => /task|story|bug/i.test(t.name))
    || standard[0];
}

/**
 * Create a follow-up work item and link it to the incident.
 * Returns { key, id, url, summary, linked }.
 */
export async function createFollowUp({ incidentKey, projectKey, summary, description, priority, category, baseUrl }) {
  const type = await pickIssueType(projectKey);
  if (!type) throw new ApiError(`No usable work type found in project ${projectKey}`, 400);

  const body = adf.doc(
    adf.p(adf.text(description || summary)),
    adf.p(
      adf.text('Follow-up from the postmortem of '),
      baseUrl ? adf.link(incidentKey, `${baseUrl}/browse/${incidentKey}`) : adf.bold(incidentKey),
      adf.text(`. Category: ${category || 'prevent'}. Suggested priority: ${priority || 'Medium'}. Created by Postmortem Pilot.`),
    ),
  );
  const fields = {
    project: { key: projectKey },
    issuetype: { id: type.id },
    summary: summary.slice(0, 250),
    description: body,
    labels: ['postmortem-follow-up', `postmortem-${incidentKey}`.replace(/[^A-Za-z0-9_-]/g, '-')],
  };

  let created;
  try {
    created = await jira(route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields: { ...fields, ...(priority ? { priority: { name: priority } } : {}) } }) });
  } catch (e) {
    // Priority may not be on the create screen, or names may differ: retry without it.
    if (e.status !== 400 || !priority) throw e;
    created = await jira(route`/rest/api/3/issue`, { method: 'POST', body: JSON.stringify({ fields }) });
  }

  let linked = false;
  try {
    await jira(route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: JSON.stringify({ type: { name: 'Relates' }, inwardIssue: { key: created.key }, outwardIssue: { key: incidentKey } }),
    });
    linked = true;
  } catch {
    // Link type may be missing on custom sites; the label still ties it to the incident.
  }
  return { key: created.key, id: created.id, url: baseUrl ? `${baseUrl}/browse/${created.key}` : '', summary, linked };
}

export async function addRemoteLink(issueKey, { url, title, pageId }) {
  await jira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
    method: 'POST',
    body: JSON.stringify({
      globalId: `postmortem-pilot:page:${pageId}`,
      relationship: 'Postmortem',
      object: { url, title },
    }),
  });
}

export async function addComment(issueKey, adfBody) {
  await jira(route`/rest/api/3/issue/${issueKey}/comment`, { method: 'POST', body: JSON.stringify({ body: adfBody }) });
}

export { textToAdf };
