import type { ActivityArchiveEntry, AppState, CloudBundle, PastPlanEntry, ReviewCacheEntry } from '../types';
import { APP_VERSION, GIST_DESC_MARKER } from '../core/constants';
import { refreshPlanMetadata } from '../core/scheduler';
import { scanPayloadForSecrets } from '../core/security';
import { fetchWithTimeout } from './gemini';

export function getDeviceLabel(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua)) return 'Windows';
  return 'Web';
}

function stripHeavyTelemetryForCloud(weeks: AppState['weeks']) {
  return (weeks || []).map((w) => ({
    ...w,
    workouts: (w.workouts || []).map((wo) => ({
      ...wo,
      realActivity: wo.realActivity ? { ...wo.realActivity, telemetry: null } : undefined,
    })),
  }));
}

export function buildCloudGistFiles(st: AppState, nextRev: number): Record<string, { content: string }> {
  const core = {
    schema: 'runcoach_gist_v15',
    appVersion: APP_VERSION,
    rev: nextRev,
    updatedAt: new Date().toISOString(),
    deviceName: getDeviceLabel(),
    icuId: st.icuId || '',
    profile: {
      userName: st.userName,
      age: st.age,
      sex: st.sex,
      birthdate: st.birthdate,
      heightCm: st.heightCm,
      weightKg: st.weightKg,
      maxHR: st.maxHR,
      locName: st.locName,
      runHour: st.runHour,
      lat: st.lat,
      lon: st.lon,
      autoGpsToday: st.autoGpsToday,
      prefGelCarbG: st.prefGelCarbG,
    },
    aiStylePrefs: st.aiStylePrefs,
    wellnessSnapshot: st.wellness,
    paces: st.paces,
    hrz: st.hrz,
    plan: {
      raceType: st.raceType,
      raceName: st.raceName,
      raceDate: st.raceDate,
      goalTime: st.goalTime,
      bRace: st.bRace,
      bRaceDate: st.bRaceDate,
      bRaceDist: st.bRaceDist,
      intensity: st.intensity,
      daysPerWeek: st.daysPerWeek,
      initMileage: st.initMileage,
      initLongRun: st.initLongRun,
      runDays: st.runDays,
      weekTemplate: st.weekTemplate,
      onboardingDone: st.onboardingDone,
      restOverrideDates: st.restOverrideDates,
      planCreatedAt: st.planCreatedAt,
      planTier: st.planTier,
      weeks: stripHeavyTelemetryForCloud(st.weeks),
    },
    shoes: st.shoes,
  };

  const scan = scanPayloadForSecrets(core, [st.geminiKey, st.icuKey, st.ghToken], 'core.json');
  if (scan.blocked) {
    throw new Error(`雲端防火牆攔截（${scan.path}）：${scan.reason}`);
  }

  const files: Record<string, { content: string }> = {
    'core.json': { content: JSON.stringify(core, null, 2) },
  };

  const byYear: Record<
    string,
    {
      activityArchive: Record<string, ActivityArchiveEntry>;
      reviews: Record<string, ReviewCacheEntry>;
      pastPlans: PastPlanEntry[];
    }
  > = {};
  const ensureYr = (y: string) => {
    const yr = /^\d{4}$/.test(y) ? y : String(new Date().getFullYear());
    if (!byYear[yr]) byYear[yr] = { activityArchive: {}, reviews: {}, pastPlans: [] };
    return byYear[yr];
  };

  Object.entries(st.activityArchive || {}).forEach(([id, rec]) => {
    ensureYr(String(rec.date || '').slice(0, 4)).activityArchive[id] = {
      ...rec,
      telemetry: rec.telemetry ? { ...rec.telemetry, series: undefined } : null,
    };
  });
  Object.entries(st.reviews || {}).forEach(([k, v]) => {
    ensureYr(k.slice(0, 4)).reviews[k] = v;
  });
  (st.pastPlans || []).forEach((pp) => {
    ensureYr(String(pp.raceDate || pp.createdAt || '').slice(0, 4)).pastPlans.push(pp);
  });

  Object.entries(byYear).forEach(([yr, payload]) => {
    const yrScan = scanPayloadForSecrets(payload, [st.geminiKey, st.icuKey, st.ghToken], `history_${yr}.json`);
    if (yrScan.blocked) throw new Error(`雲端防火牆攔截（${yrScan.path}）：${yrScan.reason}`);
    files[`history_${yr}.json`] = { content: JSON.stringify(payload) };
  });

  return files;
}

async function fetchGitHubApi<T = unknown>(url: string, token: string, opts: RequestInit = {}): Promise<T> {
  const res = await fetchWithTimeout(
    url,
    {
      ...opts,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        ...(opts.headers || {}),
      },
    },
    15000
  );
  if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function parseGistBundle(
  gistData: { id: string; files?: Record<string, { content?: string; raw_url?: string; truncated?: boolean }> },
  token: string
): Promise<CloudBundle | null> {
  const files = gistData.files || {};
  if (!files['core.json']) return null;

  const readContent = async (f: { content?: string; raw_url?: string; truncated?: boolean }) => {
    if (!f.truncated && typeof f.content === 'string') return f.content;
    if (f.raw_url) {
      const r = await fetchWithTimeout(f.raw_url, { headers: { Authorization: `Bearer ${token}` } }, 12000);
      if (r.ok) return await r.text();
    }
    return f.content || '{}';
  };

  const core = JSON.parse(await readContent(files['core.json'])) as CloudBundle['core'];
  const activityArchive: Record<string, ActivityArchiveEntry> = {};
  const reviews: Record<string, ReviewCacheEntry> = {};
  const pastPlans: PastPlanEntry[] = [];

  for (const [fname, fObj] of Object.entries(files)) {
    if (/^history_\d{4}\.json$/.test(fname)) {
      const yrData = JSON.parse(await readContent(fObj)) as {
        activityArchive?: Record<string, ActivityArchiveEntry>;
        reviews?: Record<string, ReviewCacheEntry>;
        pastPlans?: PastPlanEntry[];
      };
      Object.assign(activityArchive, yrData.activityArchive || {});
      Object.assign(reviews, yrData.reviews || {});
      if (Array.isArray(yrData.pastPlans)) pastPlans.push(...yrData.pastPlans);
    }
  }

  return { gistId: gistData.id, core, activityArchive, reviews, pastPlans };
}

export function applyCloudBundleToLocal(st: AppState, bundle: CloudBundle): AppState {
  const c = bundle.core;
  const prof = (c.profile || {}) as Partial<AppState>;
  const plan = (c.plan || {}) as Partial<AppState>;
  return refreshPlanMetadata({
    ...st,
    // 本機金鑰永遠不受雲端覆蓋
    ghToken: st.ghToken,
    ghGistId: bundle.gistId || st.ghGistId,
    icuKey: st.icuKey,
    geminiKey: st.geminiKey,
    geminiPreferredModel: st.geminiPreferredModel,
    icuId: c.icuId || st.icuId,
    userName: prof.userName ?? st.userName,
    age: prof.age ?? st.age,
    sex: prof.sex ?? st.sex,
    birthdate: prof.birthdate ?? st.birthdate,
    heightCm: prof.heightCm ?? st.heightCm,
    weightKg: prof.weightKg ?? st.weightKg,
    maxHR: prof.maxHR ?? st.maxHR,
    locName: prof.locName ?? st.locName,
    runHour: prof.runHour ?? st.runHour,
    lat: prof.lat ?? st.lat,
    lon: prof.lon ?? st.lon,
    autoGpsToday: prof.autoGpsToday ?? st.autoGpsToday,
    prefGelCarbG: prof.prefGelCarbG ?? st.prefGelCarbG,
    aiStylePrefs: c.aiStylePrefs || st.aiStylePrefs,
    paces: c.paces || st.paces,
    hrz: c.hrz || st.hrz,
    shoes: c.shoes || st.shoes,
    raceType: plan.raceType || st.raceType,
    raceName: plan.raceName ?? st.raceName,
    raceDate: plan.raceDate ?? st.raceDate,
    goalTime: plan.goalTime ?? st.goalTime,
    bRace: plan.bRace ?? st.bRace,
    bRaceDate: plan.bRaceDate ?? st.bRaceDate,
    bRaceDist: plan.bRaceDist ?? st.bRaceDist,
    intensity: plan.intensity || st.intensity,
    daysPerWeek: plan.daysPerWeek || st.daysPerWeek,
    initMileage: plan.initMileage ?? st.initMileage,
    initLongRun: plan.initLongRun ?? st.initLongRun,
    runDays: plan.runDays || st.runDays,
    weekTemplate: plan.weekTemplate || st.weekTemplate,
    onboardingDone: Boolean(plan.onboardingDone ?? st.onboardingDone),
    restOverrideDates: plan.restOverrideDates || st.restOverrideDates,
    planCreatedAt: plan.planCreatedAt ?? st.planCreatedAt,
    planTier: plan.planTier ?? st.planTier,
    weeks: plan.weeks || st.weeks,
    activityArchive: { ...(st.activityArchive || {}), ...(bundle.activityArchive || {}) },
    reviews: { ...(st.reviews || {}), ...(bundle.reviews || {}) },
    pastPlans: bundle.pastPlans?.length ? bundle.pastPlans : st.pastPlans,
    cloudBaseRev: c.rev || 1,
    cloudDirty: false,
    cloudLastSync: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }),
    cloudLastError: '',
  });
}

export async function connectGitHubGist(st: AppState): Promise<{ gistId: string; foundExisting: boolean; bundle: CloudBundle | null }> {
  const token = st.ghToken.trim();
  if (!token) throw new Error('請先填入 GitHub Gist Token');
  if (st.ghGistId.trim()) {
    const g = await fetchGitHubApi<{ id: string; files?: Record<string, { content?: string; raw_url?: string; truncated?: boolean }> }>(
      `https://api.github.com/gists/${encodeURIComponent(st.ghGistId.trim())}`,
      token
    );
    return { gistId: g.id, foundExisting: true, bundle: await parseGistBundle(g, token) };
  }
  const list = await fetchGitHubApi<Array<{ id: string; description?: string; files?: Record<string, unknown> }>>(
    'https://api.github.com/gists?per_page=50',
    token
  );
  const existing = list.find((g) => g.description?.includes(GIST_DESC_MARKER) && g.files?.['core.json']);
  if (existing) {
    const full = await fetchGitHubApi<{ id: string; files?: Record<string, { content?: string; raw_url?: string; truncated?: boolean }> }>(
      `https://api.github.com/gists/${existing.id}`,
      token
    );
    return { gistId: existing.id, foundExisting: true, bundle: await parseGistBundle(full, token) };
  }
  const created = await fetchGitHubApi<{ id: string }>('https://api.github.com/gists', token, {
    method: 'POST',
    body: JSON.stringify({
      description: `${GIST_DESC_MARKER} (Private)`,
      public: false,
      files: buildCloudGistFiles(st, 1),
    }),
  });
  return { gistId: created.id, foundExisting: false, bundle: null };
}

export async function pushToGitHubGist(st: AppState): Promise<{ rev: number; conflict: CloudBundle | null; gistId: string }> {
  const token = st.ghToken.trim();
  if (!token) throw new Error('未設定 GitHub Gist Token');
  let gistId = st.ghGistId.trim();
  if (!gistId) {
    const conn = await connectGitHubGist(st);
    return { rev: 1, conflict: conn.bundle, gistId: conn.gistId };
  }
  const remote = await fetchGitHubApi<{ id: string; files?: Record<string, { content?: string; raw_url?: string; truncated?: boolean }> }>(
    `https://api.github.com/gists/${gistId}`,
    token
  );
  const bundle = await parseGistBundle(remote, token);
  if (bundle && (bundle.core.rev || 0) > (st.cloudBaseRev || 0)) {
    return { rev: st.cloudBaseRev, conflict: bundle, gistId };
  }
  const nextRev = Math.max(st.cloudBaseRev || 0, bundle?.core.rev || 0) + 1;
  await fetchGitHubApi(`https://api.github.com/gists/${gistId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ files: buildCloudGistFiles(st, nextRev) }),
  });
  return { rev: nextRev, conflict: null, gistId };
}

export async function pullFromGitHubGist(st: AppState): Promise<CloudBundle | null> {
  const token = st.ghToken.trim();
  const gistId = st.ghGistId.trim();
  if (!token || !gistId) throw new Error('尚未連結 GitHub Gist');
  const remote = await fetchGitHubApi<{ id: string; files?: Record<string, { content?: string; raw_url?: string; truncated?: boolean }> }>(
    `https://api.github.com/gists/${gistId}`,
    token
  );
  return parseGistBundle(remote, token);
}
