import { prisma } from '../db.js';
import { loadEnv } from '../env.js';
import { log } from '../log.js';

const env = loadEnv();

export type LlmPurpose = 'commentary' | 'ask_intent' | 'moderate' | 'summary';

interface ProviderDef {
  name: string;
  model: string;
  url: string;
  key: string | undefined;
  style: 'gemini' | 'openai';
}

function providers(): ProviderDef[] {
  const list: ProviderDef[] = [];
  if (env.LLM_PROVIDER === 'mock') {
    list.push({ name: 'mock', model: 'mock', url: '', key: 'mock', style: 'openai' });
    return list;
  }
  if (env.GEMINI_API_KEY) {
    list.push({
      name: 'gemini', model: env.GEMINI_MODEL,
      url: `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent`,
      key: env.GEMINI_API_KEY, style: 'gemini',
    });
  }
  if (env.GROQ_API_KEY) {
    list.push({
      name: 'groq', model: env.GROQ_MODEL,
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: env.GROQ_API_KEY, style: 'openai',
    });
  }
  return list;
}

// circuit breaker per provider
const breaker = new Map<string, { fails: number; openUntil: number }>();
const BREAKER_THRESHOLD = 5;
const BREAKER_OPEN_MS = 60_000;

// daily budget (in-memory; resets at UTC midnight)
let budgetDay = new Date().toISOString().slice(0, 10);
let budgetUsed = 0;
function budgetOk() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== budgetDay) { budgetDay = today; budgetUsed = 0; }
  return budgetUsed < env.LLM_DAILY_BUDGET;
}

async function callProvider(p: ProviderDef, prompt: string, opts: { maxTokens: number; temperature: number; timeoutMs: number; json?: boolean }): Promise<string | null> {
  if (p.name === 'mock') {
    // deterministic canned responses for tests/dev without keys
    if (currentPurpose === 'moderate') return 'ALLOW';
    if (currentPurpose === 'ask_intent') return '{"intent":"unsupported","params":{}}';
    if (currentPurpose === 'summary') return 'Mock summary line one.\nMock summary line two.\nMock summary line three.';
    return 'What a delivery — the bowler asks questions, the batter answers.';
  }
  const b = breaker.get(p.name) ?? { fails: 0, openUntil: 0 };
  if (b.openUntil > Date.now()) return null;
  if (!budgetOk()) return null;

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeoutMs);
  const started = Date.now();
  try {
    let res: Response;
    let body: unknown;
    if (p.style === 'gemini') {
      res = await fetch(`${p.url}?key=${p.key}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { maxOutputTokens: opts.maxTokens, temperature: opts.temperature },
        }),
        signal: ctrl.signal,
      });
      body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`gemini ${res.status}`);
      const text = (body as any)?.candidates?.[0]?.content?.parts?.[0]?.text;
      budgetUsed++;
      void logLlm(p, opts, Date.now() - started, true, 0);
      return typeof text === 'string' ? text.trim() : null;
    } else {
      res = await fetch(p.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
        body: JSON.stringify({
          model: p.model,
          messages: [{ role: 'user', content: prompt }],
          max_tokens: opts.maxTokens,
          temperature: opts.temperature,
          ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
        }),
        signal: ctrl.signal,
      });
      body = await res.json().catch(() => null);
      if (res.status === 429) {
        const ra = Number(res.headers.get('retry-after') || '0');
        breaker.set(p.name, { fails: b.fails + 1, openUntil: Date.now() + Math.min(ra * 1000 || BREAKER_OPEN_MS, 120_000) });
        void logLlm(p, opts, Date.now() - started, false, 0);
        return null;
      }
      if (!res.ok) throw new Error(`${p.name} ${res.status}`);
      const text = (body as any)?.choices?.[0]?.message?.content;
      budgetUsed++;
      void logLlm(p, opts, Date.now() - started, true, 0);
      return typeof text === 'string' ? text.trim() : null;
    }
  } catch (e) {
    const fails = b.fails + 1;
    breaker.set(p.name, { fails, openUntil: fails >= BREAKER_THRESHOLD ? Date.now() + BREAKER_OPEN_MS : 0 });
    void logLlm(p, opts, Date.now() - started, false, 0);
    log.debug({ provider: p.name, err: (e as Error).message }, 'llm call failed');
    return null;
  } finally {
    clearTimeout(t);
  }
}

function logLlm(p: ProviderDef, opts: unknown, latencyMs: number, ok: boolean, tokens: number) {
  // purpose is set via AsyncLocalStorage-free approach: callers wrap with withPurpose
  void prisma.llmCall.create({
    data: { provider: p.name, model: p.model, purpose: currentPurpose, tokens, ok, latencyMs },
  }).catch(() => {});
}

let currentPurpose: string = 'unknown';
export async function withPurpose<T>(purpose: LlmPurpose, fn: () => Promise<T>): Promise<T> {
  const prev = currentPurpose;
  currentPurpose = purpose;
  try { return await fn(); } finally { currentPurpose = prev; }
}

/** Try providers in order; return first non-null result. */
export async function llmComplete(prompt: string, opts: { maxTokens?: number; temperature?: number; timeoutMs?: number; json?: boolean } = {}): Promise<string | null> {
  const ps = providers();
  if (!ps.length) return null;
  for (const p of ps) {
    const out = await callProvider(p, prompt, {
      maxTokens: opts.maxTokens ?? 256,
      temperature: opts.temperature ?? 0.7,
      timeoutMs: opts.timeoutMs ?? 8000,
      json: opts.json,
    });
    if (out) return out;
  }
  return null;
}

export function llmEnabled(): boolean {
  return providers().length > 0;
}
