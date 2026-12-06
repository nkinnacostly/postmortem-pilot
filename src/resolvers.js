// Backend for the Jira issue panel (UI Kit). Resolvers have a 25 s budget, so
// AI generation runs in an async-event consumer and the panel polls for it.

import Resolver from '@forge/resolver';
import { Queue } from '@forge/events';
import { kvs } from '@forge/kvs';
import { listSpaces } from './services/confluence.js';
import { getPostmortemProperty } from './services/jira.js';
import { fetchIncidentContext, loadDraft, saveDraft, storeKeys, publishPostmortem, assertIssueKey } from './services/postmortem.js';
import { generateDraft } from './services/llm.js';

export const DRAFT_QUEUE = 'postmortem-drafts';
const queue = new Queue({ key: DRAFT_QUEUE });
const resolver = new Resolver();

const issueKeyFrom = (req) => assertIssueKey(req.payload?.issueKey || req.context?.extension?.issue?.key);
const fail = (e) => {
  console.error('[resolver]', e?.status || '', e?.message, e?.stack?.split('\n').slice(0, 4).join(' | '));
  return { error: e.message || String(e), status: e.status || 500 };
};

resolver.define('getState', async (req) => {
  try {
    const issueKey = issueKeyFrom(req);
    const k = storeKeys(issueKey, req.context.accountId);
    const [published, job, saved] = await Promise.all([
      getPostmortemProperty(issueKey),
      kvs.get(k.job),
      loadDraft(issueKey, req.context.accountId),
    ]);
    return { issueKey, published, job: job || null, draft: saved?.draft || null, stats: saved?.ctx?.stats || null, sources: saved?.ctx?.sources || null };
  } catch (e) {
    return fail(e);
  }
});

resolver.define('startDraft', async (req) => {
  try {
    const issueKey = issueKeyFrom(req);
    const { accountId, cloudId, siteUrl } = req.context;
    const ctx = await fetchIncidentContext(issueKey, { cloudId, siteUrl });
    const k = storeKeys(issueKey, accountId);
    await kvs.set(k.ctx, ctx);
    await kvs.set(k.job, { status: 'queued', startedAt: new Date().toISOString(), stats: ctx.stats });
    try {
      await queue.push({ body: { issueKey, accountId } });
    } catch (e) {
      await kvs.set(k.job, { status: 'failed', error: `Could not queue the draft job: ${e.message}`, startedAt: new Date().toISOString() });
      throw e;
    }
    return { status: 'queued', stats: ctx.stats, sources: ctx.sources };
  } catch (e) {
    return fail(e);
  }
});

resolver.define('getJob', async (req) => {
  try {
    const issueKey = issueKeyFrom(req);
    const k = storeKeys(issueKey, req.context.accountId);
    const job = await kvs.get(k.job);
    if (job?.status === 'done') {
      const saved = await loadDraft(issueKey, req.context.accountId);
      return { job, draft: saved?.draft || null, stats: saved?.ctx?.stats || null };
    }
    // A consumer that died silently (e.g. timeout) should not spin forever.
    if (job && job.status !== 'failed' && Date.now() - Date.parse(job.startedAt) > 6 * 60 * 1000) {
      const stale = { ...job, status: 'failed', error: 'Generation timed out. Please try again.' };
      await kvs.set(k.job, stale);
      return { job: stale };
    }
    return { job: job || null };
  } catch (e) {
    return fail(e);
  }
});

resolver.define('updateDraft', async (req) => {
  try {
    const issueKey = issueKeyFrom(req);
    const saved = await loadDraft(issueKey, req.context.accountId);
    if (!saved) return { error: 'No draft to update', status: 404 };
    const patch = req.payload?.patch || {};
    const draft = { ...saved.draft };
    ['title', 'summary'].forEach((f) => { if (typeof patch[f] === 'string') draft[f] = patch[f].slice(0, f === 'title' ? 200 : 1500); });
    ['impact', 'rootCause'].forEach((f) => { if (typeof patch[f] === 'string') draft[f] = { ...draft[f], text: patch[f].slice(0, 4000) }; });
    if (Array.isArray(patch.followUpSummaries)) {
      draft.followUps = draft.followUps.map((fu, i) => (typeof patch.followUpSummaries[i] === 'string' && patch.followUpSummaries[i].trim()
        ? { ...fu, summary: patch.followUpSummaries[i].trim().slice(0, 120) } : fu));
    }
    draft.meta = { ...draft.meta, editedAt: new Date().toISOString() };
    await saveDraft(issueKey, req.context.accountId, saved.ctx, draft);
    return { draft };
  } catch (e) {
    return fail(e);
  }
});

resolver.define('getSpaces', async (req) => {
  try {
    const spaces = await listSpaces();
    const last = await kvs.get(`pref:space:${String(req.context.accountId || 'anonymous')}`);
    return { spaces, lastSpaceId: last || null };
  } catch (e) {
    return fail(e);
  }
});

resolver.define('publish', async (req) => {
  try {
    const issueKey = issueKeyFrom(req);
    const { accountId, siteUrl } = req.context;
    const saved = await loadDraft(issueKey, accountId);
    if (!saved) return { error: 'Generate a draft first.', status: 404 };
    const { spaceId, followUpIndexes, projectKey } = req.payload || {};
    if (!spaceId) return { error: 'Choose a Confluence space.', status: 400 };
    const result = await publishPostmortem({ issueKey, accountId, ctx: saved.ctx, draft: saved.draft, spaceId, followUpIndexes, projectKey, siteUrl });
    await Promise.all([
      kvs.set(`pref:space:${String(accountId || 'anonymous')}`, spaceId),
      saveDraft(issueKey, accountId, saved.ctx, saved.draft),
    ]);
    return result;
  } catch (e) {
    return fail(e);
  }
});

export const handler = resolver.getDefinitions();

// ---- Async event consumer: runs the LLM (up to 5 minutes) ------------------
export async function consumerHandler(event) {
  const { issueKey, accountId } = event?.body || event?.payload || {};
  const k = storeKeys(issueKey, accountId);
  const job = (await kvs.get(k.job)) || {};
  try {
    const ctx = await kvs.get(k.ctx);
    if (!ctx) throw new Error('Incident context expired; please generate again.');
    await kvs.set(k.job, { ...job, status: 'running', runningAt: new Date().toISOString() });
    const draft = await generateDraft(ctx, { tier: 'quality' });
    await kvs.set(k.draft, draft);
    await kvs.set(k.job, { ...job, status: 'done', finishedAt: new Date().toISOString(), generator: draft.meta.generator, model: draft.meta.model });
  } catch (e) {
    console.error('[consumer] draft generation failed', e?.message, e?.stack);
    await kvs.set(k.job, { ...job, status: 'failed', error: e.message, finishedAt: new Date().toISOString() });
  }
}
