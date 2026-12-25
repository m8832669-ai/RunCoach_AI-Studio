import type { AppState, ModelAttempt } from '../types';

const DEFAULT_SERVER_MODELS = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;

let cachedModels: string[] = [];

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

export function resetGeminiCache(_forceFull = false) {
  cachedModels = [];
}

export async function discoverGeminiModels(): Promise<string[]> {
  if (cachedModels.length) return cachedModels;
  try {
    const res = await fetchWithTimeout('/api/gemini/models', {}, 8000);
    if (!res.ok) return [...DEFAULT_SERVER_MODELS];
    const data = (await res.json()) as { models?: string[] };
    if (Array.isArray(data.models) && data.models.length > 0) {
      cachedModels = data.models.filter((m) => typeof m === 'string' && m.trim());
      if (cachedModels.length) return cachedModels;
    }
  } catch {
    // fallback to default server-side list
  }
  return [...DEFAULT_SERVER_MODELS];
}

export async function callGemini(
  st: AppState,
  promptText: string,
  opts: { preferredModel?: string; systemInstruction?: string; timeoutMs?: number } = {}
): Promise<{ text: string; model: string; attempts: ModelAttempt[] }> {
  const preferred = (opts.preferredModel || st.geminiPreferredModel || '').trim();

  const res = await fetchWithTimeout(
    '/api/gemini/generate',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: promptText,
        ...(preferred ? { model: preferred } : {}),
        ...(opts.systemInstruction ? { systemInstruction: opts.systemInstruction } : {}),
      }),
    },
    opts.timeoutMs || 90000
  );

  let data: { text?: string; model?: string; attempts?: ModelAttempt[]; error?: string } = {};
  try {
    data = (await res.json()) as typeof data;
  } catch {
    data = {};
  }

  if (!res.ok) {
    throw new Error(data.error || `AI 服務呼叫失敗（HTTP ${res.status}）`);
  }

  const text = String(data.text || '').trim();
  if (!text) {
    throw new Error(data.error || 'AI 服務未回傳文字內容，請稍後再試。');
  }

  const model = data.model || preferred || DEFAULT_SERVER_MODELS[0];
  const attempts: ModelAttempt[] = Array.isArray(data.attempts) ? data.attempts : [{ model, status: 200 }];
  return { text, model, attempts };
}
