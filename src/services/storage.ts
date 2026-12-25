import type { AppState, PastPlanEntry, WorkoutItem } from '../types';
import { AUTH_BACKUP_KEY, LOCAL_SECRETS_KEY, STORAGE_KEY } from '../core/constants';
import { addDays, todayStr } from '../core/dates';
import { normalizeRunDaysState } from '../core/reviews';
import { assignStableWorkoutUids } from '../core/scheduler';
import { isValidIcuId, stripSecretsForExport } from '../core/security';

export interface LocalSecrets {
  ghToken?: string;
  ghGistId?: string;
  icuId?: string;
  icuKey?: string;
  geminiKey?: string;
  geminiPreferredModel?: string;
  onboardingDone?: boolean;
  ts?: number;
}

export function emptyState(): AppState {
  return {
    userName: '',
    age: '',
    sex: '',
    maxHR: '',
    raceType: 'FM',
    raceName: '',
    raceDate: '',
    goalTime: '',
    bRace: '',
    bRaceDate: '',
    bRaceDist: '21.1',
    intensity: 'balanced',
    daysPerWeek: 4,
    initMileage: '',
    initLongRun: '',
    deloadCycle: 4,
    longCapMin: 160,
    lastSettlementLog: '',
    lastSettledWeekKey: '',
    lastPaceUpgradeDate: '',
    planCapacityWarning: '',
    paceSyncNotice: '',
    runDays: ['週二', '週四', '週六', '週日'],
    weekTemplate: ['rest', 'quality1', 'rest', 'easy', 'rest', 'quality2', 'long'],
    onboardingDone: false,
    pastPlans: [],
    activityArchive: {},
    fetchedRanges: {},
    restOverrideDates: [],
    ghToken: '',
    ghGistId: '',
    cloudBaseRev: 0,
    cloudDirty: false,
    cloudLastSync: '',
    cloudLastError: '',
    localUpdatedAt: '',
    birthdate: '',
    heightCm: '',
    weightKg: '',
    locName: 'Taipei',
    runHour: '06',
    lat: 25.033,
    lon: 121.5654,
    autoGpsToday: true,
    prefGelCarbG: 25,
    aiStylePrefs: { tags: [], notes: [] },
    lastIcuSyncMs: 0,
    planDirty: false,
    shoes: [],
    efSeries: [],
    paces: { z2: '', t: '', v: '', source: '尚未同步' },
    hrz: { z1: null, z2: null, z3: null, z4: null, z5: null, method: '尚未設定' },
    wellness: {
      readiness: null,
      rhr: null,
      hrv: null,
      sleepHrs: null,
      sleepScore: null,
      acwr: null,
      ctl: null,
      ctlTrend: '--',
      vo2max: null,
      ef: null,
      efDeltaPct: null,
      pm25: null,
      updatedDates: {},
    },
    wellnessSeries: [],
    activities: [],
    recentNonRunLoads: [],
    icuId: '',
    icuKey: '',
    geminiKey: '',
    geminiModel: '',
    geminiPreferredModel: '',
    geminiKeyFp: '',
    lastModelAttempts: [],
    diag: { paceTrace: null, planTrace: null, syncTrace: null },
    lastSync: '',
    lastSyncError: '',
    streak: 0,
    totalDistKm: 0,
    planCreatedAt: '',
    planTier: 2,
    proposalDismissed: false,
    selectedWeekIdx: 0,
    currentWeekIdx: 0,
    weeks: [],
    reviews: {},
    chat: [
      {
        role: 'ai',
        text: '嗨！我是你的 RunCoach 個人跑步教練。完成設定或同步 Intervals.icu 後，我可以陪你解讀心率／配速區間、調整當日課表，或檢視週期進度。',
      },
    ],
  };
}

export function loadLocalSecrets(): LocalSecrets | null {
  let merged: LocalSecrets = {};
  try {
    const rawOld = localStorage.getItem(AUTH_BACKUP_KEY);
    if (rawOld) {
      const b = JSON.parse(rawOld) as LocalSecrets;
      if (b && typeof b === 'object') merged = { ...merged, ...b };
    }
  } catch {
    // ignore corrupted legacy backup
  }
  try {
    const rawNew = localStorage.getItem(LOCAL_SECRETS_KEY);
    if (rawNew) {
      const s = JSON.parse(rawNew) as LocalSecrets;
      if (s && typeof s === 'object') {
        (Object.entries(s) as Array<[keyof LocalSecrets, unknown]>).forEach(([k, v]) => {
          if (v !== undefined && v !== null && String(v).trim() !== '') {
            (merged as Record<string, unknown>)[k] = v;
          }
        });
      }
    }
  } catch {
    // ignore corrupted secrets
  }
  return Object.keys(merged).length ? merged : null;
}

/** 集中保存私密金鑰於 rc_local_secrets（並自動遷移舊鍵） */
export function saveLocalSecrets(st: AppState, explicitClearFields: string[] = []) {
  try {
    const clearSet = new Set(explicitClearFields);
    const prev = loadLocalSecrets() || {};
    const safeIcuId = isValidIcuId(st.icuId) ? st.icuId || '' : '0';
    const pick = (k: keyof LocalSecrets, curVal: string) => {
      if (clearSet.has(k)) return '';
      const v = String(curVal || '').trim();
      if (v) return v;
      return String(prev[k] || '').trim();
    };
    const backup: LocalSecrets = {
      ghToken: pick('ghToken', st.ghToken),
      ghGistId: pick('ghGistId', st.ghGistId),
      icuId: pick('icuId', safeIcuId),
      icuKey: pick('icuKey', st.icuKey),
      geminiKey: pick('geminiKey', st.geminiKey),
      geminiPreferredModel: clearSet.has('geminiPreferredModel')
        ? ''
        : st.geminiPreferredModel || prev.geminiPreferredModel || '',
      onboardingDone: Boolean(st.onboardingDone || prev.onboardingDone),
      ts: Date.now(),
    };
    localStorage.setItem(LOCAL_SECRETS_KEY, JSON.stringify(backup));
    // 保留相容讀取，寫入端統一以 LOCAL_SECRETS_KEY 為主
    localStorage.setItem(AUTH_BACKUP_KEY, JSON.stringify(backup));
  } catch {
    // quota or disabled storage
  }
}

export function slimStateForStorage(st: AppState, aggressive = false) {
  if (Array.isArray(st.weeks)) {
    st.weeks.forEach((w) =>
      (w.workouts || []).forEach((wo) => {
        if (aggressive && wo.realActivity?.telemetry?.series) {
          delete wo.realActivity.telemetry.series;
        }
      })
    );
  }
  if (st.activityArchive && typeof st.activityArchive === 'object') {
    const keepN = aggressive ? 0 : 10;
    const entries = Object.entries(st.activityArchive).sort((a, b) =>
      String(b[1]?.date || b[1]?.updatedAt || '').localeCompare(String(a[1]?.date || a[1]?.updatedAt || ''))
    );
    entries.forEach(([, rec], idx) => {
      if (idx >= keepN && rec?.telemetry?.series) delete rec.telemetry.series;
    });
  }
  if (aggressive) {
    if (Array.isArray(st.chat) && st.chat.length > 16) st.chat = st.chat.slice(-16);
    if (Array.isArray(st.activities) && st.activities.length > 180) st.activities = st.activities.slice(-180);
    if (Array.isArray(st.wellnessSeries) && st.wellnessSeries.length > 180) st.wellnessSeries = st.wellnessSeries.slice(-180);
  }
}

function sanitizeLoadedState(st: AppState): AppState {
  if (st.icuId && !isValidIcuId(st.icuId)) st.icuId = '0';
  const bak = loadLocalSecrets();
  if (bak) {
    if (!st.ghToken && bak.ghToken) st.ghToken = bak.ghToken;
    if (!st.ghGistId && bak.ghGistId) st.ghGistId = bak.ghGistId;
    if (!st.icuId && bak.icuId && isValidIcuId(bak.icuId)) st.icuId = bak.icuId;
    if (!st.icuKey && bak.icuKey) st.icuKey = bak.icuKey;
    if (!st.geminiKey && bak.geminiKey) st.geminiKey = bak.geminiKey;
    if (!st.geminiPreferredModel && bak.geminiPreferredModel) st.geminiPreferredModel = bak.geminiPreferredModel;
  }
  assignStableWorkoutUids(st.weeks);
  return normalizeRunDaysState(st);
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppState>;
      if (parsed && typeof parsed === 'object') {
        return sanitizeLoadedState({ ...emptyState(), ...parsed });
      }
    }
    for (const oldKey of ['runcoach_v8', 'runcoach_v6', 'runcoach_v5_datafirst', 'runcoach_v4_clean', 'runcoach_v3_state']) {
      const oldRaw = localStorage.getItem(oldKey);
      if (oldRaw) {
        const p = JSON.parse(oldRaw) as Partial<AppState>;
        const st = emptyState();
        Object.assign(st, {
          icuId: p.icuId || '',
          icuKey: p.icuKey || '',
          geminiKey: p.geminiKey || '',
          userName: p.userName || '',
          age: p.age || '',
          sex: p.sex || '',
          birthdate: p.birthdate || '',
          heightCm: p.heightCm || '',
          weightKg: p.weightKg || '',
          maxHR: p.maxHR || '',
          raceType: p.raceType || 'FM',
          raceName: p.raceName || '',
          raceDate: p.raceDate || '',
          bRace: p.bRace || '',
          bRaceDate: p.bRaceDate || '',
          bRaceDist: p.bRaceDist || '21.1',
          intensity: p.intensity || 'balanced',
          daysPerWeek: p.daysPerWeek || 4,
          runDays: Array.isArray(p.runDays) && p.runDays.length ? p.runDays : st.runDays,
          shoes: Array.isArray(p.shoes) ? p.shoes : [],
          locName: p.locName || st.locName,
          runHour: p.runHour || st.runHour,
          lat: p.lat ?? st.lat,
          lon: p.lon ?? st.lon,
        });
        return sanitizeLoadedState(st);
      }
    }
  } catch {
    // ignore storage errors
  }
  return sanitizeLoadedState(emptyState());
}

export function saveState(st: AppState, explicitClearSecretFields: string[] = []) {
  if (st.icuId && !isValidIcuId(st.icuId)) st.icuId = '0';
  saveLocalSecrets(st, explicitClearSecretFields);
  slimStateForStorage(st, false);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
  } catch {
    try {
      slimStateForStorage(st, true);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
    } catch {
      // storage full
    }
  }
}

export function saveToActivityArchive(st: AppState, wo: WorkoutItem) {
  const act = wo.realActivity;
  if (!act || !act.id) return;
  st.activityArchive = st.activityArchive || {};
  st.activityArchive[act.id] = {
    id: act.id,
    date: act.date || wo.date,
    workoutTitle: wo.title,
    activity: JSON.parse(JSON.stringify({ ...act, telemetry: null })),
    telemetry: act.telemetry ? JSON.parse(JSON.stringify(act.telemetry)) : null,
    aiPostCache: wo.aiPostCache ? JSON.parse(JSON.stringify(wo.aiPostCache)) : null,
    postFeedback: wo.postFeedback || '',
    updatedAt: new Date().toISOString(),
  };
}

export function resolveWorkoutWithArchive(st: AppState, wo: WorkoutItem): WorkoutItem {
  const aid = wo.realActivity?.id;
  if (!aid || !st.activityArchive?.[aid]) return wo;
  const arch = st.activityArchive[aid];
  return {
    ...wo,
    realActivity: wo.realActivity
      ? {
          ...wo.realActivity,
          telemetry: wo.realActivity.telemetry || arch.telemetry || null,
        }
      : arch.activity,
    aiPostCache: wo.aiPostCache || arch.aiPostCache || undefined,
    postFeedback: wo.postFeedback || arch.postFeedback || '',
  };
}

export function archiveCurrentPlan(st: AppState, status: 'completed' | 'cancelled' = 'cancelled') {
  if (!st.weeks || !st.weeks.length) return;
  const allWos = st.weeks.flatMap((w) => w.workouts || []);
  const doneCount = allWos.filter((x) => x.completed || x.realActivity).length;
  const entry: PastPlanEntry = {
    id: `pp_${Date.now()}`,
    status,
    raceType: st.raceType,
    raceName: st.raceName || (st.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松'),
    raceDate: st.raceDate || addDays(todayStr(), 7),
    createdAt: st.planCreatedAt || todayStr(),
    archivedAt: new Date().toISOString(),
    intensity: st.intensity,
    tier: st.planTier || 2,
    predMin: st.weeks.find((w) => w.phaseKey === 'race')?.workouts.find((x) => x.type === 'race')?.durationMin || 0,
    doneCount,
    totalCount: allWos.length,
    weeks: JSON.parse(JSON.stringify(st.weeks)),
  };
  st.pastPlans = [entry, ...(st.pastPlans || [])].slice(0, 12);
}

/** 匯出安全備份 JSON（自動經由金鑰防火牆清除所有 Token / API Key） */
export function exportSafeBackupJson(st: AppState): string {
  const safe = stripSecretsForExport(st);
  return JSON.stringify(
    {
      schema: 'runcoach_backup_v16',
      exportedAt: new Date().toISOString(),
      data: safe,
    },
    null,
    2
  );
}

export function parseBackupJsonText(text: string): Partial<AppState> | null {
  try {
    const parsed = JSON.parse(text) as { schema?: string; data?: Partial<AppState> } & Partial<AppState>;
    const payload = parsed?.data && typeof parsed.data === 'object' ? parsed.data : parsed;
    if (!payload || typeof payload !== 'object') return null;
    // Import never overwrites local secrets with empty values
    delete payload.ghToken;
    delete payload.icuKey;
    delete payload.geminiKey;
    return payload;
  } catch {
    return null;
  }
}
