// Pure functions that turn raw Jira / Teamwork Graph responses into a compact,
// citation-friendly "incident context". Every fact gets an evidence id
// (D = description, C# = comment, E# = history event, L# = linked work item,
// P# = code change) so the AI draft can cite where each statement came from.

import { adfToText } from './adf.js';

const MAX_COMMENT_CHARS = 1500;
const MAX_DESCRIPTION_CHARS = 6000;
const MAX_COMMENTS = 80;
const TRACKED_FIELDS = new Set(['status', 'priority', 'assignee', 'resolution', 'labels', 'Severity', 'severity', 'Fix Version', 'Component']);

export const APP_COMMENT_MARKER = 'Draft postmortem published by Postmortem Pilot';
export const FOLLOW_UP_LABEL = 'postmortem-follow-up';

const clip = (s, n) => (s && s.length > n ? `${s.slice(0, n)}… [truncated]` : s || '');

export function buildIncidentContext({ issue, comments = [], changelog = [], linkedDetails = {}, pullRequests = [], baseUrl = '' }) {
  const f = issue.fields || {};
  const description = clip(adfToText(f.description), MAX_DESCRIPTION_CHARS);

  // Ignore what Postmortem Pilot itself wrote, so a regenerated draft does not cite its own output.
  const ownComments = comments.filter((c) => adfToText(c.body).includes(APP_COMMENT_MARKER));
  const humanComments = comments.filter((c) => !ownComments.includes(c));
  const commentItems = humanComments.slice(-MAX_COMMENTS).map((c, i) => ({
    id: `C${i + 1}`,
    at: c.created,
    author: c.author?.displayName || 'Unknown',
    text: clip(adfToText(c.body), MAX_COMMENT_CHARS),
  }));

  // History events from the changelog (status, priority, assignee, ...).
  const historyEvents = [];
  changelog.forEach((h) => {
    (h.items || []).forEach((item) => {
      if (!TRACKED_FIELDS.has(item.field)) return;
      historyEvents.push({
        at: h.created,
        actor: h.author?.displayName || 'Automation',
        field: item.field,
        from: item.fromString || item.from || '',
        to: item.toString || item.to || '',
      });
    });
  });

  const events = [];
  events.push({ at: f.created, kind: 'created', actor: f.reporter?.displayName || 'Unknown', text: `Incident ${issue.key} created: "${f.summary}"` });
  historyEvents.forEach((e) => {
    const label = e.field.charAt(0).toUpperCase() + e.field.slice(1);
    events.push({
      at: e.at,
      kind: e.field.toLowerCase(),
      actor: e.actor,
      text: `${label} changed${e.from ? ` from "${e.from}"` : ''} to "${e.to || '(none)'}" by ${e.actor}`,
    });
  });
  commentItems.forEach((c) => {
    events.push({ at: c.at, kind: 'comment', actor: c.author, text: `${c.author} commented (${c.id}): ${firstSentence(c.text)}`, ref: c.id });
  });
  if (f.resolutiondate) {
    events.push({ at: f.resolutiondate, kind: 'resolved', actor: f.assignee?.displayName || '', text: `Resolved${f.resolution?.name ? ` as "${f.resolution.name}"` : ''}` });
  }
  events.sort((a, b) => new Date(a.at) - new Date(b.at));
  events.forEach((e, i) => { e.id = `E${i + 1}`; });

  const followUpKeys = [];
  const linkedIssues = (f.issuelinks || []).filter((link) => {
    const other = link.outwardIssue || link.inwardIssue;
    if ((linkedDetails[other?.key]?.labels || []).includes(FOLLOW_UP_LABEL)) {
      followUpKeys.push(other.key);
      return false;
    }
    return true;
  }).map((link, i) => {
    const other = link.outwardIssue || link.inwardIssue;
    const relation = link.outwardIssue ? link.type?.outward : link.type?.inward;
    const extra = linkedDetails[other?.key] || {};
    return {
      id: `L${i + 1}`,
      key: other?.key,
      summary: other?.fields?.summary || '',
      status: other?.fields?.status?.name || '',
      type: other?.fields?.issuetype?.name || '',
      relation: relation || 'relates to',
      description: clip(adfToText(extra.description), 600),
      url: baseUrl && other?.key ? `${baseUrl}/browse/${other.key}` : '',
    };
  });

  const mentioned = extractCodeRefs([description, ...commentItems.map((c) => c.text)]);
  const seen = new Set();
  const codeChanges = [...pullRequests.map((pr) => ({ ...pr, source: 'teamwork-graph' })), ...mentioned]
    .filter((c) => {
      const k = c.url || c.title;
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 25)
    .map((c, i) => ({ id: `P${i + 1}`, ...c }));

  const startedAt = f.created;
  const endedAt = f.resolutiondate || null;

  return {
    issue: {
      key: issue.key,
      id: issue.id,
      url: baseUrl ? `${baseUrl}/browse/${issue.key}` : '',
      summary: f.summary || '',
      type: f.issuetype?.name || '',
      status: f.status?.name || '',
      priority: f.priority?.name || '',
      labels: f.labels || [],
      components: (f.components || []).map((c) => c.name),
      created: startedAt,
      resolved: endedAt,
      reporter: f.reporter?.displayName || '',
      assignee: f.assignee?.displayName || '',
      project: { id: f.project?.id, key: f.project?.key, name: f.project?.name },
      description,
    },
    events,
    comments: commentItems,
    linkedIssues,
    codeChanges,
    workItemOpenMinutes: endedAt ? Math.max(0, Math.round((new Date(endedAt) - new Date(startedAt)) / 60000)) : null,
    previousFollowUps: followUpKeys,
    stats: {
      comments: commentItems.length,
      historyEvents: historyEvents.length,
      linkedIssues: linkedIssues.length,
      codeChanges: codeChanges.length,
      codeChangesFromGraph: pullRequests.length,
    },
  };
}

function firstSentence(text) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{20,220}?[.!?])(\s|$)/);
  return m ? m[1] : clip(t, 220);
}

const CODE_URL_RE = /https?:\/\/(?:www\.)?(github\.com|bitbucket\.org|gitlab\.com)\/[\w.-]+\/[\w.-]+\/(pull|pull-requests|merge_requests|-\/merge_requests|commit|commits|-\/commit)\/[\w.-]+/gi;
const SHA_RE = /\b(?:commit|sha|revert(?:ed)?|hotfix)\s+([0-9a-f]{7,40})\b/gi;

/** Find pull request / commit references mentioned in free text. */
export function extractCodeRefs(texts) {
  const refs = [];
  texts.forEach((text) => {
    if (!text) return;
    for (const m of text.matchAll(CODE_URL_RE)) {
      const url = m[0].replace(/[).,]+$/, '');
      const kind = /commit/i.test(m[2]) ? 'commit' : 'pull request';
      refs.push({ title: `${kind} ${url.split('/').slice(-3).join('/')}`, url, kind, source: 'mentioned' });
    }
    for (const m of text.matchAll(SHA_RE)) {
      refs.push({ title: `commit ${m[1]}`, url: '', kind: 'commit', source: 'mentioned' });
    }
  });
  return refs;
}

/** Valid evidence ids for a context, used to drop invented citations. */
export function evidenceIds(ctx) {
  const ids = new Set(['D']);
  ctx.comments.forEach((c) => ids.add(c.id));
  ctx.events.forEach((e) => ids.add(e.id));
  ctx.linkedIssues.forEach((l) => ids.add(l.id));
  ctx.codeChanges.forEach((p) => ids.add(p.id));
  return ids;
}

/** Render the context as compact text for the LLM prompt. */
export function contextToPrompt(ctx) {
  const i = ctx.issue;
  const lines = [];
  lines.push(`INCIDENT ${i.key}: ${i.summary}`);
  lines.push(`Type: ${i.type} | Status: ${i.status} | Priority: ${i.priority} | Labels: ${i.labels.join(', ') || 'none'} | Components: ${i.components.join(', ') || 'none'}`);
  lines.push(`Reporter: ${i.reporter || 'unknown'} | Assignee: ${i.assignee || 'unassigned'}`);
  lines.push(`Created: ${i.created} | Resolved: ${i.resolved || 'not resolved'}${ctx.workItemOpenMinutes != null ? ` | Work item open for: ${ctx.workItemOpenMinutes} min (ticket bookkeeping, not necessarily the impact window)` : ''}`);
  lines.push('', '[D] DESCRIPTION:', i.description || '(empty)');
  lines.push('', 'TIMELINE EVENTS (from Jira history and comments):');
  ctx.events.forEach((e) => lines.push(`[${e.id}] ${e.at} — ${e.text}`));
  lines.push('', 'COMMENTS:');
  if (!ctx.comments.length) lines.push('(none)');
  ctx.comments.forEach((c) => lines.push(`[${c.id}] ${c.at} ${c.author}: ${c.text}`));
  lines.push('', 'LINKED WORK ITEMS:');
  if (!ctx.linkedIssues.length) lines.push('(none)');
  ctx.linkedIssues.forEach((l) => lines.push(`[${l.id}] ${l.relation} ${l.key} (${l.type}, ${l.status}): ${l.summary}${l.description ? ` — ${l.description}` : ''}`));
  lines.push('', 'CODE CHANGES (pull requests / commits):');
  if (!ctx.codeChanges.length) lines.push('(none found)');
  ctx.codeChanges.forEach((p) => lines.push(`[${p.id}] ${p.title}${p.status ? ` (${p.status})` : ''}${p.author ? ` by ${p.author}` : ''}${p.url ? ` ${p.url}` : ''} [source: ${p.source}]`));
  return lines.join('\n');
}
