import type { AppState } from '../types';
import { LOCAL_SECRET_FIELDS } from './constants';

export function isValidIcuId(val: unknown): boolean {
  const s = String(val ?? '').trim();
  if (!s) return true;
  return /^(0|i?\d{1,12})$/i.test(s);
}

export function detectSecretPattern(val: unknown): string | null {
  const s = String(val ?? '');
  if (!s || s.length < 12) return null;
  if (/AQ\.[A-Za-z0-9_\-]{12,}/.test(s)) return 'Google Cloud / Gemini API Key (AQ.)';
  if (/AIza[0-9A-Za-z\-_]{20,}/.test(s)) return 'Google API Key (AIza)';
  if (/gh[pousr]_[A-Za-z0-9_]{20,}/.test(s)) return 'GitHub Token (ghp_)';
  if (/github_pat_[A-Za-z0-9_]{20,}/.test(s)) return 'GitHub Fine-Grained Token';
  return null;
}

export function validateKeyPlacement(
  fieldKey: 'icuId' | 'geminiKey' | 'ghToken' | 'icuKey',
  val: unknown
): { ok: true } | { ok: false; msg: string } {
  const s = String(val ?? '').trim();
  if (!s) return { ok: true };
  if (fieldKey === 'icuId') {
    const sec = detectSecretPattern(s);
    if (sec) {
      return { ok: false, msg: `已攔截：這看起來是 ${sec}，請勿貼在運動員編號欄。運動員編號請填 0 或 i 開頭短碼。` };
    }
    if (!isValidIcuId(s)) {
      return { ok: false, msg: '運動員編號格式無效：請填 0（自動對應本人）或 i 開頭數字編號。' };
    }
  }
  if (fieldKey === 'geminiKey' && /^(gh[pousr]_|github_pat_)/i.test(s)) {
    return { ok: false, msg: '貼錯格了：這是 GitHub Token，請貼到「跨裝置雲端同步」欄位。' };
  }
  if (fieldKey === 'ghToken' && (/^AQ\./.test(s) || /^AIza/.test(s))) {
    return { ok: false, msg: '貼錯格了：這是 Gemini API Key，請貼到「AI 教練金鑰」欄位。' };
  }
  if (fieldKey === 'icuKey') {
    const sec = detectSecretPattern(s);
    if (sec) {
      return { ok: false, msg: `貼錯格了：這看起來是 ${sec}，不是 Intervals.icu API 金鑰。` };
    }
  }
  return { ok: true };
}

export function scanPayloadForSecrets(
  obj: unknown,
  knownSecretValues: string[] = [],
  path = 'root'
): { blocked: false } | { blocked: true; path: string; reason: string } {
  const knownSecrets = knownSecretValues
    .map((k) => String(k || '').trim())
    .filter((k) => k.length >= 14);

  const walk = (node: unknown, p: string): { blocked: true; path: string; reason: string } | null => {
    if (typeof node === 'string') {
      const pat = detectSecretPattern(node);
      if (pat) return { blocked: true, path: p, reason: pat };
      for (const ks of knownSecrets) {
        if (node.includes(ks)) return { blocked: true, path: p, reason: '偵測到本機私密金鑰' };
      }
      return null;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const hit = walk(node[i], `${p}[${i}]`);
        if (hit) return hit;
      }
      return null;
    }
    if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        const hit = walk(v, `${p}.${k}`);
        if (hit) return hit;
      }
    }
    return null;
  };

  return walk(obj, path) || { blocked: false };
}

export function stripSecretsForExport(st: AppState): Partial<AppState> {
  const cloned = JSON.parse(JSON.stringify(st)) as Partial<AppState>;
  for (const k of LOCAL_SECRET_FIELDS) {
    delete cloned[k];
  }
  // Explicitly blank any stray key fields
  cloned.ghToken = '';
  cloned.icuKey = '';
  cloned.geminiKey = '';
  return cloned;
}
