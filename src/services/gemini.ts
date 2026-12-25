import type { AppState, ModelAttempt } from '../types';
import { GEMINI_DEFAULT_CANDIDATES } from '../core/constants';

let cachedModels: string[] = [];
let cachedFp = '';

export async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

export function keyFingerprint(key: string): string {
  const s = String(key || '').trim();
  if (!s) return '';
  return `${s.slice(0, 6)}_${s.length}_${s.slice(-4)}`;
}

export function resetGeminiCache(forceFull = false) {
  cachedModels = [];
  if (forceFull) cachedFp = '';
}

export function isEligibleTextGeminiModel(name: string): boolean {
  const n = String(name || '').toLowerCase();
  if (!n.includes('gemini')) return false;
  if (/embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|learnlm/.test(n)) return false;
  return true;
}

export function scoreGeminiModel(name: string): number {
  const n = String(name || '').toLowerCase();
  let score = 0;
  if (n.includes('2.5-flash') && !n.includes('lite')) score += 120;
  else if (n.includes('2.5-pro')) score += 110;
  else if (n.includes('2.0-flash')) score += 95;
  else if (n.includes('flash')) score += 75;
  else if (n.includes('pro')) score += 65;
  if (n.includes('lite')) score -= 20;
  if (n.includes('exp') || n.includes('preview')) score -= 10;
  return score;
}

export async function discoverGeminiModels(apiKey: string): Promise<string[]> {
  const fp = keyFingerprint(apiKey);
  if (cachedModels.length && cachedFp === fp) return cachedModels;
  try {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      {},
      9000
    );
    if (!res.ok) return [...GEMINI_DEFAULT_CANDIDATES];
    const data = (await res.json()) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const names = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter(isEligibleTextGeminiModel)
      .sort((a, b) => scoreGeminiModel(b) - scoreGeminiModel(a));
    if (names.length) {
      cachedModels = names;
      cachedFp = fp;
      return names;
    }
  } catch {
    // fallback to defaults
  }
  return [...GEMINI_DEFAULT_CANDIDATES];
}

export function buildGeminiBody(model: string, promptText: string, useThinkingConfig = true) {
  const body: Record<string, unknown> = {
    contents: [{ parts: [{ text: promptText }] }],
    generationConfig: {
      temperature: 0.55,
      maxOutputTokens: 1200,
    },
  };
  if (useThinkingConfig && /2\.5/.test(model)) {
    (body.generationConfig as Record<string, unknown>).thinkingConfig = { thinkingBudget: 0 };
  }
  return body;
}

export async function callGemini(
  st: AppState,
  promptText: string,
  opts: { preferredModel?: string; timeoutMs?: number } = {}
): Promise<{ text: string; model: string; attempts: ModelAttempt[] }> {
  const apiKey = String(st.geminiKey || '').trim();
  if (!apiKey) {
    throw new Error('請先於「設定」填入 Gemini API 金鑰');
  }

  const discovered = await discoverGeminiModels(apiKey);
  const preferred = (opts.preferredModel || st.geminiPreferredModel || '').trim();
  const ordered = Array.from(
    new Set([preferred, st.geminiModel, ...discovered, ...GEMINI_DEFAULT_CANDIDATES].filter(Boolean))
  ).slice(0, 6);

  const attempts: ModelAttempt[] = [];
  for (const model of ordered) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildGeminiBody(model, promptText, true)),
        },
        opts.timeoutMs || 18000
      );
      if (!res.ok) {
        let msg = '';
        try {
          const errJson = (await res.json()) as { error?: { message?: string } };
          msg = errJson?.error?.message || '';
        } catch {
          msg = res.statusText;
        }
        attempts.push({ model, status: res.status, msg: msg.slice(0, 120) });
        if (res.status === 401 || res.status === 403) break;
        continue;
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
      if (text) {
        attempts.push({ model, status: 200 });
        return { text, model, attempts };
      }
      attempts.push({ model, status: 'EMPTY' });
    } catch (e) {
      attempts.push({ model, status: 'ERR', msg: e instanceof Error ? e.message : 'timeout' });
    }
  }

  const lastErr = attempts[attempts.length - 1];
  throw new Error(`Gemini 呼叫失敗（${lastErr?.model || 'none'}: ${lastErr?.status || 'ERR'} ${lastErr?.msg || ''}）`);
}
