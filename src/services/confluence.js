// Confluence REST v2 calls (asUser). Requires Confluence to be connected to the
// app on the site (multi-app compatibility: Jira required, Confluence optional).

import api, { route } from '@forge/api';
import { ApiError } from './jira.js';

async function confluence(path, options = {}) {
  let res;
  try {
    res = await api.asUser().requestConfluence(path, {
      ...options,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
  } catch (e) {
    throw new ApiError(`Confluence is not reachable from Postmortem Pilot on this site. Ask a site admin to connect Confluence to the app. (${e.message})`, 424);
  }
  const text = await res.text();
  const body = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    const msg = body?.errors?.map((e) => e.title || e.detail).join('; ') || body?.message || String(text).slice(0, 400);
    throw new ApiError(`Confluence API ${res.status}: ${msg}`, res.status, body);
  }
  return body;
}

export async function listSpaces(query = '') {
  const params = new URLSearchParams({ limit: '100', status: 'current', sort: 'name' });
  const res = await confluence(route`/wiki/api/v2/spaces?${params}`);
  const q = query.trim().toLowerCase();
  return (res?.results || [])
    .map((s) => ({ id: s.id, key: s.key, name: s.name, type: s.type }))
    .filter((s) => !q || s.name.toLowerCase().includes(q) || s.key.toLowerCase().includes(q))
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'global' ? -1 : 1));
}

export async function getSpaceByKey(spaceKey) {
  const params = new URLSearchParams({ keys: spaceKey, limit: '1' });
  const res = await confluence(route`/wiki/api/v2/spaces?${params}`);
  const s = res?.results?.[0];
  if (!s) throw new ApiError(`Confluence space "${spaceKey}" not found or not visible to you`, 404);
  return { id: s.id, key: s.key, name: s.name };
}

/** Create a page; on a duplicate title, retry once with a timestamp suffix. */
export async function createPage({ spaceId, title, storage, jiraBaseUrl }) {
  const attempt = (t) => confluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    body: JSON.stringify({ spaceId, status: 'current', title: t, body: { representation: 'storage', value: storage } }),
  });
  let page;
  try {
    page = await attempt(title);
  } catch (e) {
    if (e.status !== 400 || !/title/i.test(e.message)) throw e;
    page = await attempt(`${title} (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`);
  }
  const base = page?._links?.base || (jiraBaseUrl ? `${jiraBaseUrl}/wiki` : '');
  return { id: page.id, title: page.title, url: page?._links?.webui ? `${base}${page._links.webui}` : base };
}
