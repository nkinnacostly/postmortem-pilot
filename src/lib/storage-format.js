// Render a postmortem draft as Confluence storage format (XHTML + macros).

export const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const SEV_COLOUR = { SEV1: 'Red', SEV2: 'Yellow', SEV3: 'Blue', SEV4: 'Grey', Unknown: 'Grey' };
const CONF_COLOUR = { high: 'Green', medium: 'Yellow', low: 'Red' };
const PRIO_COLOUR = { Highest: 'Red', High: 'Yellow', Medium: 'Blue', Low: 'Grey' };

const status = (title, colour) =>
  `<ac:structured-macro ac:name="status" ac:schema-version="1"><ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${esc(title)}</ac:parameter></ac:structured-macro>`;

const panel = (type, body, title) =>
  `<ac:structured-macro ac:name="${type}" ac:schema-version="1">${title ? `<ac:parameter ac:name="title">${esc(title)}</ac:parameter>` : ''}<ac:rich-text-body>${body}</ac:rich-text-body></ac:structured-macro>`;

const cite = (sources) => (sources?.length ? ` <sup><em>[${esc(sources.join(', '))}]</em></sup>` : '');

const para = (text, sources) => `<p>${esc(text || 'TBD')}${cite(sources)}</p>`;

const bullets = (items, empty = 'None identified yet — add during review.') =>
  (items?.length ? `<ul>${items.map((x) => `<li>${esc(x.text)}${cite(x.sources)}</li>`).join('')}</ul>` : `<p><em>${esc(empty)}</em></p>`);

function fmtTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return esc(iso || '');
  return esc(d.toISOString().replace('T', ' ').slice(0, 16));
}

function fmtDuration(min) {
  if (min == null) return 'Ongoing / unknown';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h >= 48 ? `${Math.round(h / 24)} days` : `${h} h ${m} min`;
}

/**
 * @param {object} draft normalised draft
 * @param {object} ctx incident context
 * @param {object} opts { createdTickets: [{key, url, summary}] }
 */
export function draftToStorage(draft, ctx, opts = {}) {
  const i = ctx.issue;
  const tickets = opts.createdTickets || [];
  const issueLink = i.url ? `<a href="${esc(i.url)}">${esc(i.key)}</a>` : esc(i.key);
  const generated = draft.meta?.generator === 'fallback-template'
    ? 'assembled from the Jira record (AI analysis was unavailable)'
    : `drafted with AI (${esc(draft.meta?.model || 'Forge LLM')}) from the Jira record`;

  const parts = [];
  parts.push(panel('info', `<p>This postmortem was ${generated} by <strong>Postmortem Pilot</strong> on ${fmtTime(draft.meta?.generatedAt)} UTC. It is a <strong>draft</strong>: review every statement with the team. References like <em>[C3, E5]</em> point to the evidence appendix at the bottom of this page.</p>`));

  parts.push('<table><tbody>');
  parts.push(`<tr><th>Incident</th><td>${issueLink} — ${esc(i.summary)}</td></tr>`);
  parts.push(`<tr><th>Severity</th><td>${status(draft.severity, SEV_COLOUR[draft.severity] || 'Grey')}</td></tr>`);
  parts.push(`<tr><th>Postmortem status</th><td>${status('Draft', 'Yellow')}</td></tr>`);
  const w = draft.window;
  if (w && (w.start || w.end)) {
    parts.push(`<tr><th>Impact started</th><td>${w.start ? `${fmtTime(w.start)} UTC` : 'Unknown'}${cite(w.sources)}</td></tr>`);
    parts.push(`<tr><th>Impact ended</th><td>${w.end ? `${fmtTime(w.end)} UTC` : 'Unknown'}</td></tr>`);
    parts.push(`<tr><th>Duration of impact</th><td>${esc(fmtDuration(w.durationMinutes))}</td></tr>`);
  } else {
    parts.push(`<tr><th>Started</th><td>${fmtTime(i.created)} UTC <em>(work item created)</em></td></tr>`);
    parts.push(`<tr><th>Resolved</th><td>${i.resolved ? `${fmtTime(i.resolved)} UTC <em>(work item resolved)</em>` : 'Not resolved'}</td></tr>`);
    parts.push(`<tr><th>Duration</th><td>${esc(fmtDuration(ctx.workItemOpenMinutes))}</td></tr>`);
  }
  parts.push(`<tr><th>Incident owner</th><td>${esc(i.assignee || 'Unassigned')}</td></tr>`);
  parts.push('</tbody></table>');

  parts.push('<h2>Summary</h2>', para(draft.summary));
  parts.push('<h2>Impact</h2>', para(draft.impact.text, draft.impact.sources));

  parts.push('<h2>Timeline (UTC)</h2>');
  if (draft.timeline.length) {
    parts.push('<table data-layout="wide"><colgroup><col style="width: 160.0px;" /><col style="width: 580.0px;" /><col style="width: 130.0px;" /></colgroup><tbody><tr><th>Time (UTC)</th><th>Event</th><th>Evidence</th></tr>');
    draft.timeline.forEach((t) => parts.push(`<tr><td>${fmtTime(t.at)}</td><td>${esc(t.event)}</td><td>${esc(t.sources.join(', '))}</td></tr>`));
    parts.push('</tbody></table>');
  } else {
    parts.push('<p><em>No timeline events found.</em></p>');
  }

  parts.push(`<h2>Root cause ${status(`confidence: ${draft.rootCause.confidence}`, CONF_COLOUR[draft.rootCause.confidence] || 'Grey')}</h2>`);
  parts.push(para(draft.rootCause.text, draft.rootCause.sources));
  parts.push('<h3>Contributing factors</h3>', bullets(draft.contributingFactors));
  parts.push('<h2>Detection</h2>', para(draft.detection.text, draft.detection.sources));
  parts.push('<h2>Resolution</h2>', para(draft.resolution.text, draft.resolution.sources));
  parts.push('<h2>What went well</h2>', bullets(draft.wentWell));
  parts.push('<h2>What went poorly</h2>', bullets(draft.wentPoorly));
  parts.push('<h2>Where we got lucky</h2>', bullets(draft.lucky));

  parts.push('<h2>Follow-up actions</h2>');
  if (draft.followUps.length || tickets.length) {
    parts.push('<table data-layout="wide"><colgroup><col style="width: 560.0px;" /><col style="width: 100.0px;" /><col style="width: 100.0px;" /><col style="width: 110.0px;" /></colgroup><tbody><tr><th>Action</th><th>Priority</th><th>Type</th><th>Ticket</th></tr>');
    draft.followUps.forEach((f) => {
      const t = tickets.find((x) => x.summary === f.summary);
      const ticketCell = t ? `<a href="${esc(t.url)}">${esc(t.key)}</a>` : '<em>not created</em>';
      parts.push(`<tr><td><strong>${esc(f.summary)}</strong><br/>${esc(f.description)}${cite(f.sources)}</td><td>${status(f.priority, PRIO_COLOUR[f.priority] || 'Grey')}</td><td>${esc(f.category)}</td><td>${ticketCell}</td></tr>`);
    });
    parts.push('</tbody></table>');
  } else {
    parts.push('<p><em>No follow-up actions proposed.</em></p>');
  }

  if (draft.openQuestions.length) {
    parts.push('<h2>Open questions</h2>');
    parts.push(panel('warning', `<p>The incident record did not answer these. Resolve them in the review meeting:</p><ul>${draft.openQuestions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>`, 'Needs input from the team'));
  }

  // Evidence appendix — everything the draft was allowed to cite.
  const ev = [];
  ev.push(`<li><strong>D</strong> — Description of ${esc(i.key)}</li>`);
  ctx.comments.forEach((c) => ev.push(`<li><strong>${c.id}</strong> — ${esc(c.author)}, ${fmtTime(c.at)}: ${esc(c.text.slice(0, 300))}${c.text.length > 300 ? '…' : ''}</li>`));
  ctx.events.filter((e) => e.kind !== 'comment').forEach((e) => ev.push(`<li><strong>${e.id}</strong> — ${fmtTime(e.at)}: ${esc(e.text)}</li>`));
  ctx.linkedIssues.forEach((l) => ev.push(`<li><strong>${l.id}</strong> — ${esc(l.relation)} ${l.url ? `<a href="${esc(l.url)}">${esc(l.key)}</a>` : esc(l.key)}: ${esc(l.summary)} (${esc(l.status)})</li>`));
  ctx.codeChanges.forEach((p) => ev.push(`<li><strong>${p.id}</strong> — ${p.url ? `<a href="${esc(p.url)}">${esc(p.title)}</a>` : esc(p.title)}${p.status ? ` (${esc(p.status)})` : ''} <em>via ${esc(p.source)}</em></li>`));
  parts.push(`<ac:structured-macro ac:name="expand" ac:schema-version="1"><ac:parameter ac:name="title">Evidence appendix (${ev.length} items)</ac:parameter><ac:rich-text-body><ul>${ev.join('')}</ul></ac:rich-text-body></ac:structured-macro>`);

  return parts.join('\n');
}
