import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adfToText, textToAdf } from '../src/lib/adf.js';
import { buildIncidentContext, extractCodeRefs, evidenceIds, contextToPrompt } from '../src/lib/context.js';
import { normalizeDraft, parseJsonObject, fallbackDraft, draftToMarkdown, buildMessages, unwrapCited } from '../src/lib/draft.js';
import { draftToStorage, esc } from '../src/lib/storage-format.js';
import { issue, comments, changelog } from './fixtures/incident.js';

const ctx = buildIncidentContext({ issue, comments, changelog, baseUrl: 'https://acme.atlassian.net' });

test('adfToText flattens nested ADF and keeps links', () => {
  const doc = { type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Hello ' }, { type: 'mention', attrs: { text: '@Ada' } }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'inlineCard', attrs: { url: 'https://x.io' } }] }] }] },
  ] };
  const text = adfToText(doc);
  assert.match(text, /Hello @Ada/);
  assert.match(text, /- https:\/\/x\.io/);
  assert.equal(adfToText(null), '');
  assert.equal(textToAdf('a\n\nb').content.length, 2);
});

test('context assigns evidence ids, orders events and computes duration', () => {
  assert.equal(ctx.issue.key, 'OPS-42');
  assert.equal(ctx.workItemOpenMinutes, 95);
  assert.equal(ctx.comments.length, 4);
  assert.equal(ctx.events[0].kind, 'created');
  assert.equal(ctx.events.at(-1).kind, 'resolved');
  const times = ctx.events.map((e) => Date.parse(e.at));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
  assert.ok(!ctx.events.some((e) => /description/i.test(e.text)), 'untracked fields are ignored');
  assert.equal(ctx.linkedIssues[0].key, 'PAY-7');
  assert.equal(ctx.linkedIssues[0].url, 'https://acme.atlassian.net/browse/PAY-7');
  assert.ok(evidenceIds(ctx).has('C2'));
  assert.ok(evidenceIds(ctx).has('L1'));
});

test('code references are extracted from comments', () => {
  const titles = ctx.codeChanges.map((c) => c.title);
  assert.ok(ctx.codeChanges.some((c) => c.url === 'https://github.com/acme/payments/pull/311'));
  assert.ok(titles.includes('commit abc1234f'));
  assert.equal(extractCodeRefs(['nothing here']).length, 0);
});

test('prompt contains all evidence ids', () => {
  const p = contextToPrompt(ctx);
  ['[D]', '[C1]', '[E1]', '[L1]', '[P1]'].forEach((id) => assert.ok(p.includes(id), id));
  assert.equal(buildMessages(ctx).length, 2);
});

test('parseJsonObject tolerates code fences and prose', () => {
  assert.deepEqual(parseJsonObject('Here:\n```json\n{"a":1}\n```'), { a: 1 });
  assert.throws(() => parseJsonObject('no json'));
});

test('normalizeDraft drops invented citations and clamps enums', () => {
  const raw = {
    title: 'Postmortem: checkout 502s',
    severity: 'CRITICAL',
    summary: 'Checkout failed for 95 minutes.',
    impact: { text: '38% of checkouts failed', sources: ['D', 'C99'] },
    timeline: [{ at: ctx.events[2].at, event: 'Rollback', sources: ['C3'] }, { at: ctx.events[0].at, event: 'Created', sources: ['E1'] }],
    rootCause: { text: 'Pool size lowered to 5', confidence: 'certain', sources: ['C2'] },
    followUps: [{ summary: 'Add config validation for pool size', priority: 'P0', category: 'prevent', sources: ['C2', 'X1'] }, { summary: '' }],
    wentWell: ['Fast rollback'],
    openQuestions: ['How many orders were lost?'],
  };
  const d = normalizeDraft(raw, ctx, { generator: 'forge-llm', model: 'm' });
  assert.equal(d.severity, 'SEV1', 'invalid severity falls back to the one inferred from priority');
  assert.equal(d.meta.severityInferred, true);
  assert.ok(d.openQuestions.some((q) => q.includes('inferred from the Jira priority')));
  assert.deepEqual(d.impact.sources, ['D']);
  assert.equal(d.rootCause.confidence, 'low');
  assert.equal(d.followUps.length, 1);
  assert.equal(d.followUps[0].priority, 'Medium');
  assert.deepEqual(d.followUps[0].sources, ['C2']);
  assert.equal(d.timeline[0].event, 'Created', 'timeline sorted');
  assert.equal(d.wentWell[0].text, 'Fast rollback');
  assert.ok(d.meta.evidence.cited >= 4);
});

test('fallback draft is valid and labelled', () => {
  const d = fallbackDraft(ctx, 'llm down');
  assert.equal(d.meta.generator, 'fallback-template');
  assert.equal(d.severity, 'SEV1');
  assert.ok(d.timeline.length > 3);
  assert.ok(d.followUps.length >= 1);
});

test('storage format escapes content and includes macros + ticket links', () => {
  const d = fallbackDraft(ctx);
  d.summary = 'Uses <script> & "quotes"';
  const html = draftToStorage(d, ctx, { createdTickets: [{ key: 'OPS-43', url: 'https://acme.atlassian.net/browse/OPS-43', summary: d.followUps[0].summary }] });
  assert.ok(html.includes('&lt;script&gt; &amp; &quot;quotes&quot;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('ac:name="status"'));
  assert.ok(html.includes('ac:name="expand"'));
  assert.ok(html.includes('>OPS-43</a>'));
  assert.equal(esc('<a>'), '&lt;a&gt;');
  // Balanced tags (cheap well-formedness check)
  const opens = (html.match(/<(table|tbody|tr|ul|ac:structured-macro|ac:rich-text-body)[\s>]/g) || []).length;
  const closes = (html.match(/<\/(table|tbody|tr|ul|ac:structured-macro|ac:rich-text-body)>/g) || []).length;
  assert.equal(opens, closes);
});

test('markdown rendering includes sections and citations', () => {
  const md = draftToMarkdown(fallbackDraft(ctx), ctx);
  assert.match(md, /^# Postmortem:/);
  assert.match(md, /## Timeline \(UTC\)/);
  assert.match(md, /_\[E1\]_/);
});

test('incident window is normalised from the model output', () => {
  const d = normalizeDraft({ window: { start: '2026-11-18T09:04:00Z', end: '2026-11-18T09:41:00Z', sources: ['C1', 'C4', 'Z9'] } }, ctx);
  assert.equal(d.window.durationMinutes, 37);
  assert.deepEqual(d.window.sources, ['C1', 'C4']);
  assert.equal(normalizeDraft({ window: { start: 'garbage' } }, ctx).window, null);
  const html = draftToStorage(d, ctx);
  assert.ok(html.includes('Impact started'));
  assert.ok(html.includes('37 min'));
});

test("the app's own comment and follow-up tickets are not treated as evidence", () => {
  const own = { created: new Date().toISOString(), author: { displayName: 'Ada Obi' }, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '📝 Draft postmortem published by Postmortem Pilot: x' }] }] } };
  const withFollowUp = structuredClone(issue);
  withFollowUp.fields.issuelinks.push({ type: { inward: 'relates to', outward: 'relates to' }, inwardIssue: { key: 'PLAT-99', fields: { summary: 'Add alert', status: { name: 'To Do' }, issuetype: { name: 'Task' } } } });
  const c = buildIncidentContext({ issue: withFollowUp, comments: [...comments, own], changelog, linkedDetails: { 'PLAT-99': { labels: ['postmortem-follow-up'] } } });
  assert.equal(c.comments.length, 4);
  assert.equal(c.linkedIssues.length, 1);
  assert.deepEqual(c.previousFollowUps, ['PLAT-99']);
});

test('nested fields returned as JSON strings are recovered', () => {
  const d = normalizeDraft({
    severity: 'SEV2',
    detection: { text: '{"text": "Alert fired at 09:06" "sources": ["C1", "E1"]}', sources: [] },
    resolution: '{"text":"Rolled back","sources":["C3"]}',
  }, ctx);
  assert.equal(d.detection.text, 'Alert fired at 09:06');
  assert.deepEqual(d.detection.sources, ['C1', 'E1']);
  assert.equal(d.resolution.text, 'Rolled back');
  assert.deepEqual(d.resolution.sources, ['C3']);
  assert.equal(d.severity, 'SEV2');
  assert.equal(d.meta.severityInferred, false);
  assert.equal(unwrapCited('plain text'), 'plain text');
});
