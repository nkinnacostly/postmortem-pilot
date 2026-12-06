// Helpers for Atlassian Document Format (ADF): Jira descriptions and comments
// arrive as ADF JSON; new Jira issues and comments must be sent as ADF.

const BLOCK_TYPES = new Set([
  'paragraph', 'heading', 'blockquote', 'codeBlock', 'listItem', 'panel',
  'rule', 'tableRow', 'mediaSingle', 'expand', 'nestedExpand', 'decisionItem', 'taskItem',
]);

/** Convert an ADF document (or a plain string) to readable plain text. */
export function adfToText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  const out = [];
  walk(node, out);
  return out.join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function walk(node, out) {
  if (!node || typeof node !== 'object') return;
  switch (node.type) {
    case 'text':
      out.push(node.text || '');
      return;
    case 'hardBreak':
      out.push('\n');
      return;
    case 'mention':
      out.push(node.attrs?.text || '@user');
      return;
    case 'emoji':
      out.push(node.attrs?.text || node.attrs?.shortName || '');
      return;
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      out.push(node.attrs?.url || '');
      if (node.type !== 'inlineCard') out.push('\n');
      return;
    case 'date':
      if (node.attrs?.timestamp) out.push(new Date(Number(node.attrs.timestamp)).toISOString().slice(0, 10));
      return;
    case 'status':
      out.push(`[${node.attrs?.text || ''}]`);
      return;
    case 'tableCell':
    case 'tableHeader':
      (node.content || []).forEach((c) => walk(c, out));
      out.push(' | ');
      return;
    default:
      break;
  }
  if (node.type === 'listItem') out.push('- ');
  if (node.type === 'taskItem') out.push(node.attrs?.state === 'DONE' ? '[x] ' : '[ ] ');
  (node.content || []).forEach((c) => walk(c, out));
  if (BLOCK_TYPES.has(node.type)) out.push('\n');
}

/** Build a minimal ADF document from plain text (paragraph per blank-line block). */
export function textToAdf(text) {
  const blocks = String(text || '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return {
    type: 'doc',
    version: 1,
    content: (blocks.length ? blocks : ['']).map((block) => ({
      type: 'paragraph',
      content: block ? interleaveBreaks(block) : [],
    })),
  };
}

function interleaveBreaks(block) {
  const lines = block.split('\n');
  const content = [];
  lines.forEach((line, i) => {
    if (i > 0) content.push({ type: 'hardBreak' });
    if (line) content.push({ type: 'text', text: line });
  });
  return content;
}

/** ADF paragraph nodes helpers for composing richer documents. */
export const adf = {
  doc: (...content) => ({ type: 'doc', version: 1, content: content.flat().filter(Boolean) }),
  p: (...inline) => ({ type: 'paragraph', content: inline.flat().filter(Boolean) }),
  text: (text, marks) => (marks ? { type: 'text', text, marks } : { type: 'text', text }),
  bold: (text) => ({ type: 'text', text, marks: [{ type: 'strong' }] }),
  link: (text, href) => ({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }),
  bullets: (items) => ({
    type: 'bulletList',
    content: items.map((inline) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [inline].flat() }] })),
  }),
};
