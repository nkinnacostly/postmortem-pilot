// Forge LLM (Runs on Atlassian): the incident data never leaves Atlassian's platform.

import { chat } from '@forge/llm';
import { buildMessages, parseJsonObject, normalizeDraft, fallbackDraft, DRAFT_SCHEMA } from '../lib/draft.js';

// Quality first for the async panel flow; fast model for synchronous MCP calls.
export const MODELS = {
  quality: ['claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5'],
  fast: ['claude-haiku-5-5', 'claude-haiku-4-5-20251001'],
};

const SUBMIT_TOOL = {
  type: 'function',
  function: {
    name: 'submit_postmortem',
    description: 'Submit the postmortem draft. Every statement must cite evidence ids from the incident record.',
    parameters: DRAFT_SCHEMA,
  },
};

/** Prefer the structured tool call; fall back to JSON in the text reply. */
function extractDraftJson(message) {
  const call = (message?.tool_calls || []).find((c) => c?.function?.name === 'submit_postmortem');
  if (call) {
    const args = call.function.arguments;
    return typeof args === 'string' ? JSON.parse(args) : args;
  }
  return parseJsonObject(contentText(message));
}

const contentText = (message) => {
  const c = message?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => p.text || '').join('');
  return '';
};

/**
 * Generate a draft. Tries each model in turn; retries a bad JSON reply once.
 * Falls back to a deterministic template draft if every attempt fails.
 */
export async function generateDraft(ctx, { tier = 'quality', maxTokens = 6000 } = {}) {
  const errors = [];
  for (const model of MODELS[tier]) {
    let messages = buildMessages(ctx);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const useTool = attempt === 0;
        const res = await chat({
          model,
          messages,
          max_completion_tokens: maxTokens,
          ...(useTool ? { tools: [SUBMIT_TOOL], tool_choice: { type: 'function', function: { name: 'submit_postmortem' } } } : {}),
        });
        const message = res?.choices?.[0]?.message;
        const text = contentText(message);
        try {
          const raw = extractDraftJson(message);
          const draft = normalizeDraft(raw, ctx, { generator: 'forge-llm', model, usage: res?.usage || null });
          if (errors.length) draft.meta.fallbackFrom = errors.map((m) => m.slice(0, 300));
          return draft;
        } catch (parseErr) {
          errors.push(`${model}: ${parseErr.message}`);
          console.warn('[forge-llm] unparseable reply from', model, parseErr.message, String(text).slice(0, 200));
          messages = [...buildMessages(ctx), { role: 'user', content: 'Reply with only the JSON object described above: no prose, no code fences, and double-check that it is valid JSON (commas between array elements).' }];
        }
      } catch (e) {
        const detail = e?.context?.responseText || e.message;
        errors.push(`${model}: ${String(detail).slice(0, 300)}`);
        console.error('[forge-llm]', model, detail);
        break; // try next model
      }
    }
  }
  return fallbackDraft(ctx, errors.join(' | ').slice(0, 1000));
}
