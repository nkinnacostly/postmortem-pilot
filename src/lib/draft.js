// Postmortem draft: prompt construction, response parsing/validation, and a
// deterministic fallback used when the LLM is unavailable. No Forge imports
// here so the logic can be unit-tested with plain Node.

import { contextToPrompt, evidenceIds } from './context.js';

export const SYSTEM_PROMPT = `You are Postmortem Pilot, an assistant that drafts blameless incident postmortems for software teams.
Rules:
- Use ONLY facts present in the incident record you are given. Never invent times, numbers, people, systems or causes.
- Every statement must cite its evidence ids in "sources", e.g. ["C3","E5"]. Use only ids that appear in the record.
- If something is unknown (for example customer impact or the exact root cause), say so plainly and add a question to "openQuestions" instead of guessing.
- Blameless language: describe systems and decisions, not individual fault.
- Follow-up actions must be specific, testable and owned by a team, and each must tie back to a cause or a gap in detection/response.
- Responders often type the real incident times into comments. Prefer those times for the timeline and the incident window over when the Jira ticket was created or closed, and do not critique Jira bookkeeping.
- Severity: use an explicit severity if the record states one. Otherwise infer it from priority and impact (Highest/Blocker = SEV1, High = SEV2, Medium = SEV3, Low = SEV4) and add an open question asking the team to confirm it.
- Respond with a single JSON object and nothing else.`;

const SCHEMA_HINT = `Return JSON with exactly this shape:
{
  "title": string,                       // "Postmortem: <short incident name>"
  "severity": "SEV1"|"SEV2"|"SEV3"|"SEV4"|"Unknown",
  "window": {"start": ISO-8601 string|null, "end": ISO-8601 string|null, "sources": [string]},   // when customer impact started and ended, from the evidence
  "summary": string,                     // 2-4 sentences
  "impact": {"text": string, "sources": [string]},
  "timeline": [{"at": ISO-8601 string, "event": string, "sources": [string]}],   // 4-15 key moments, chronological
  "rootCause": {"text": string, "confidence": "high"|"medium"|"low", "sources": [string]},
  "contributingFactors": [{"text": string, "sources": [string]}],
  "detection": {"text": string, "sources": [string]},
  "resolution": {"text": string, "sources": [string]},
  "wentWell": [{"text": string, "sources": [string]}],
  "wentPoorly": [{"text": string, "sources": [string]}],
  "lucky": [{"text": string, "sources": [string]}],
  "followUps": [{"summary": string (max 120 chars, imperative), "description": string, "priority": "Highest"|"High"|"Medium"|"Low", "category": "prevent"|"detect"|"mitigate"|"process", "sources": [string]}],  // 2-6 items
  "openQuestions": [string]
}`;

export function buildMessages(ctx) {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    {
      role: 'user',
      content: `${SCHEMA_HINT}\n\nIncident record (evidence ids in square brackets):\n\n${contextToPrompt(ctx)}\n\nWrite the postmortem draft JSON now.`,
    },
  ];
}

/** Extract the first JSON object from an LLM response. */
export function parseJsonObject(text) {
  if (!text) throw new Error('Empty model response');
  const cleaned = String(text).replace(/^```(?:json)?/m, '').replace(/```\s*$/m, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object in model response');
  return JSON.parse(cleaned.slice(start, end + 1));
}

const SEVERITIES = ['SEV1', 'SEV2', 'SEV3', 'SEV4', 'Unknown'];
const PRIORITIES = ['Highest', 'High', 'Medium', 'Low'];
const CATEGORIES = ['prevent', 'detect', 'mitigate', 'process'];
const CONFIDENCE = ['high', 'medium', 'low'];

const str = (v, max = 4000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const pick = (v, allowed, dflt) => (allowed.includes(v) ? v : dflt);

/**
 * Normalise a raw draft object: enforce types, clamp sizes and drop any
 * citation that does not exist in the incident record.
 */
export function normalizeDraft(raw, ctx, meta = {}) {
  const valid = evidenceIds(ctx);
  let cited = 0;
  let statements = 0;
  const src = (arr) => {
    const out = Array.isArray(arr) ? [...new Set(arr.map(String).map((s) => s.replace(/[[\]\s]/g, '')).filter((s) => valid.has(s)))] : [];
    statements += 1;
    if (out.length) cited += 1;
    return out;
  };
  const item = (o) => ({ text: str(o?.text ?? o), sources: src(o?.sources) });
  const list = (arr, max = 10) => (Array.isArray(arr) ? arr.slice(0, max).map(item).filter((x) => x.text) : []);

  const draft = {
    title: str(raw.title, 200) || `Postmortem: ${ctx.issue.summary}`.slice(0, 200),
    severity: pick(raw.severity, SEVERITIES, 'Unknown'),
    window: normalizeWindow(raw.window, src),
    summary: str(raw.summary, 1500),
    impact: item(raw.impact),
    timeline: (Array.isArray(raw.timeline) ? raw.timeline : []).slice(0, 25).map((t) => ({
      at: str(t?.at, 40),
      event: str(t?.event, 500),
      sources: src(t?.sources),
    })).filter((t) => t.event),
    rootCause: { ...item(raw.rootCause), confidence: pick(raw.rootCause?.confidence, CONFIDENCE, 'low') },
    contributingFactors: list(raw.contributingFactors),
    detection: item(raw.detection),
    resolution: item(raw.resolution),
    wentWell: list(raw.wentWell),
    wentPoorly: list(raw.wentPoorly),
    lucky: list(raw.lucky, 5),
    followUps: (Array.isArray(raw.followUps) ? raw.followUps : []).slice(0, 8).map((f) => ({
      summary: str(f?.summary, 120),
      description: str(f?.description, 2000),
      priority: pick(f?.priority, PRIORITIES, 'Medium'),
      category: pick(f?.category, CATEGORIES, 'prevent'),
      sources: src(f?.sources),
    })).filter((f) => f.summary),
    openQuestions: (Array.isArray(raw.openQuestions) ? raw.openQuestions : []).map((q) => str(q, 400)).filter(Boolean).slice(0, 10),
  };
  draft.timeline.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  draft.meta = {
    issueKey: ctx.issue.key,
    generatedAt: new Date().toISOString(),
    generator: meta.generator || 'unknown',
    model: meta.model || null,
    usage: meta.usage || null,
    evidence: { statements, cited },
    contextStats: ctx.stats,
  };
  return draft;
}

function normalizeWindow(w, src) {
  const iso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const start = iso(w?.start);
  let end = iso(w?.end);
  if (start && end && Date.parse(end) < Date.parse(start)) end = null;
  if (!start && !end) return null;
  return {
    start,
    end,
    durationMinutes: start && end ? Math.round((Date.parse(end) - Date.parse(start)) / 60000) : null,
    sources: src(w?.sources),
  };
}

/**
 * Deterministic draft built only from the record (no AI). Used when the LLM
 * call fails so the team still gets a structured starting point.
 */
export function fallbackDraft(ctx, reason) {
  const i = ctx.issue;
  const timeline = ctx.events.filter((e) => e.kind !== 'comment' || ctx.events.length < 20).slice(0, 20)
    .map((e) => ({ at: e.at, event: e.text, sources: [e.id] }));
  const sev = /highest|blocker|critical/i.test(i.priority) ? 'SEV1' : /high/i.test(i.priority) ? 'SEV2' : i.priority ? 'SEV3' : 'Unknown';
  const raw = {
    title: `Postmortem: ${i.summary}`,
    severity: sev,
    summary: `${i.key} "${i.summary}" was opened ${i.created}${i.resolved ? ` and resolved ${i.resolved}` : ' and is not yet resolved'}. This draft was assembled from the Jira record without AI analysis; fill in the narrative sections with the team.`,
    impact: { text: 'Impact not yet described. Confirm affected users, services and duration.', sources: ['D'] },
    timeline,
    rootCause: { text: 'Root cause not yet determined.', confidence: 'low', sources: [] },
    contributingFactors: [],
    detection: { text: `Detected/reported by ${i.reporter || 'unknown'} at ${i.created}.`, sources: [ctx.events[0]?.id].filter(Boolean) },
    resolution: { text: i.resolved ? `Marked resolved at ${i.resolved}.` : 'Not yet resolved.', sources: [] },
    wentWell: [],
    wentPoorly: [],
    lucky: [],
    followUps: [{
      summary: `Hold postmortem review for ${i.key}`,
      description: `Review the draft postmortem for ${i.key}, confirm root cause and agree on corrective actions.`,
      priority: 'Medium',
      category: 'process',
      sources: [],
    }],
    openQuestions: ['What was the customer impact?', 'What was the root cause?', 'How could this have been detected earlier?'],
  };
  return normalizeDraft(raw, ctx, { generator: 'fallback-template', model: null, usage: { note: reason || null } });
}

/** Render a draft as Markdown (used by MCP tools and for previews). */
export function draftToMarkdown(draft, ctx) {
  const s = (sources) => (sources?.length ? ` _[${sources.join(', ')}]_` : '');
  const bullets = (items) => (items.length ? items.map((x) => `- ${x.text}${s(x.sources)}`).join('\n') : '- _None identified yet_');
  const lines = [
    `# ${draft.title}`,
    '',
    `**Incident:** ${ctx?.issue?.key || draft.meta?.issueKey || ''} · **Severity:** ${draft.severity} · **Status:** Draft — needs review`,
    '',
    '## Summary', draft.summary || '_TBD_', '',
    '## Impact', `${draft.impact.text || '_TBD_'}${s(draft.impact.sources)}`, '',
    '## Timeline (UTC)',
    ...(draft.timeline.length ? draft.timeline.map((t) => `- **${t.at}** — ${t.event}${s(t.sources)}`) : ['- _No events_']),
    '',
    `## Root cause (confidence: ${draft.rootCause.confidence})`, `${draft.rootCause.text || '_TBD_'}${s(draft.rootCause.sources)}`, '',
    '### Contributing factors', bullets(draft.contributingFactors), '',
    '## Detection', `${draft.detection.text || '_TBD_'}${s(draft.detection.sources)}`, '',
    '## Resolution', `${draft.resolution.text || '_TBD_'}${s(draft.resolution.sources)}`, '',
    '## What went well', bullets(draft.wentWell), '',
    '## What went poorly', bullets(draft.wentPoorly), '',
    '## Where we got lucky', bullets(draft.lucky), '',
    '## Follow-up actions',
    ...(draft.followUps.length ? draft.followUps.map((f) => `- [ ] **${f.summary}** (${f.priority}, ${f.category})${f.key ? ` → ${f.key}` : ''} — ${f.description}${s(f.sources)}`) : ['- _None_']),
    '',
    '## Open questions', ...(draft.openQuestions.length ? draft.openQuestions.map((q) => `- ${q}`) : ['- _None_']),
  ];
  return lines.join('\n');
}
