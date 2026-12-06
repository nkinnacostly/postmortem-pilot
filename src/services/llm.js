// Forge LLM (Runs on Atlassian): the incident data never leaves Atlassian's platform.

import { chat } from '@forge/llm';
import { buildMessages, parseJsonObject, normalizeDraft, fallbackDraft } from '../lib/draft.js';

// Quality first for the async panel flow; fast model for synchronous MCP calls.
export const MODELS = {
  quality: ['claude-sonnet-5-5', 'claude-sonnet-5', 'claude-haiku-5-5'],
  fast: ['claude-haiku-5-5', 'claude-haiku-4-5-20251001'],
};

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
        const res = await chat({ model, messages, max_completion_tokens: maxTokens });
        const text = contentText(res?.choices?.[0]?.message);
        try {
          const raw = parseJsonObject(text);
          return normalizeDraft(raw, ctx, { generator: 'forge-llm', model, usage: res?.usage || null });
        } catch (parseErr) {
          errors.push(`${model}: ${parseErr.message}`);
          messages = [...messages, { role: 'assistant', content: text.slice(0, 20000) }, { role: 'user', content: 'That was not valid JSON. Reply again with only the JSON object, no prose and no code fences.' }];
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
