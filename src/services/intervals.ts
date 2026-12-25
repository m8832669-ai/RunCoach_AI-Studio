import type { ActivityTelemetry, AppState, RunActivity, WellnessSeriesPoint, WorkoutItem } from '../types';
import { addDays, fmtPace, fmtTreadmillSpeed, todayStr } from '../core/dates';
import {
  chooseBestPaceResult,
  computeEFStats,
  computeHRZones,
  computePacesFromActivities,
  computePacesFromStreams,
  computeReadiness,
  computeStreakFromActivities,
  isIndoorRun,
  pickStreamTargetRuns,
  type StreamData,
} from '../core/runnerProfile';
import { findMatchingShoe } from '../core/reviews';
import { makeStableWorkoutUid, recomputeWeekLedgers } from '../core/scheduler';
import { isValidIcuId } from '../core/security';
import { buildSegmentsFromTelemetry, parseStreamsCsv, type IcuIntervalLike } from '../core/telemetry';
import { saveToActivityArchive } from './storage';
import { fetchWithTimeout } from './gemini';

function makeAuth(icuKey: string): string {
  return 'Basic ' + btoa(`API_KEY:${icuKey}`);
}

export async function fetchIcuJson<T = unknown>(url: string, auth: string): Promise<T> {
  const res = await fetchWithTimeout(url, { headers: { Authorization: auth } }, 12000);
  if (!res.ok) throw new Error(`Intervals.icu HTTP ${res.status}`);
  return (await res.json()) as T;
}

export async function fetchActivityStreams(actId: string, auth: string): Promise<StreamData | null> {
  if (!actId) return null;
  try {
    const arr = await fetchIcuJson<Array<{ type?: string; data?: number[] }>>(
      `https://intervals.icu/api/v1/activity/${actId}/streams?types=time,velocity_smooth,heartrate,distance,altitude`,
      auth
    );
    if (!Array.isArray(arr)) return null;
    const out: StreamData = {};
    arr.forEach((s) => {
      if (s?.type && Array.isArray(s.data)) {
        (out as Record<string, number[]>)[s.type] = s.data;
      }
    });
    return out;
  } catch {
    return null;
  }
}

export function buildIcuDesc(wo: WorkoutItem): string {
  const isTm = Boolean(wo.treadmillMode);
  const lines = [wo.title, wo.lead || ''];
  (wo.steps || []).forEach((s) => {
    if (s.repeat) {
      lines.push(`- ${s.repeat}x ${s.workDur} @ ${isTm ? fmtTreadmillSpeed(s.paceSec) : `${fmtPace(s.paceSec)}/km`} / 休 ${s.restDur}`);
    } else if (s.kind === 'warmup' || s.kind === 'cooldown') {
      lines.push(`- ${s.label || s.duration} @ ${fmtPace(s.paceSec)}/km`);
    } else {
      lines.push(`- ${s.stepTitle || ''} ${s.icuDur || s.duration || ''} @ ${fmtPace(s.paceSec)}/km`.trim());
    }
  });
  return lines.filter(Boolean).join('\n');
}

export function dedupeRunCandidates(list: RunActivity[], curId?: string | null): RunActivity[] {
  const seen = new Set<string>();
  const out: RunActivity[] = [];
  for (const a of list) {
    const key = a.id || `${a.date}_${a.distKm}_${a.durationMin}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out.sort((a, b) => {
    if (curId && a.id === curId) return -1;
    if (curId && b.id === curId) return 1;
    return (b.date || '').localeCompare(a.date || '');
  });
}

export interface LinkCandidatesResult {
  list: RunActivity[];
  fromCache: boolean;
  reason: string;
}

export async function fetchRecentRunsForLinkingDetailed(
  st: AppState,
  days = 14,
  curId?: string | null
): Promise<LinkCandidatesResult> {
  const newest = todayStr();
  const oldest = addDays(newest, -days);
  const cacheList = () =>
    dedupeRunCandidates(
      (st.activities || []).filter((a) => !a.date || (a.date >= oldest && a.date <= newest) || a.id === curId),
      curId
    );

  if (!st.icuId || !st.icuKey || !isValidIcuId(st.icuId)) {
    return { list: cacheList(), fromCache: true, reason: '本機尚未填妥有效的 Intervals.icu 運動員編號或 API 金鑰' };
  }
  const auth = makeAuth(st.icuKey);
  const encId = encodeURIComponent(st.icuId);
  try {
    const res = await fetchWithTimeout(
      `https://intervals.icu/api/v1/athlete/${encId}/activities?oldest=${oldest}&newest=${newest}&_ts=${Date.now()}`,
      { headers: { Authorization: auth }, cache: 'no-store' },
      14000
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = (await res.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(raw)) return { list: [], fromCache: false, reason: '' };
    const runs: RunActivity[] = raw
      .filter((a) => /run/i.test(String(a.type || '')))
      .map((a) => mapRawIcuActivity(a));
    return { list: dedupeRunCandidates(runs, curId), fromCache: false, reason: '' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : '逾時';
    return {
      list: cacheList(),
      fromCache: true,
      reason: `Intervals.icu 連線失敗 (${msg})，暫時顯示本機快取`,
    };
  }
}

export async function fetchRecentRunsForLinking(st: AppState, days = 14, curId?: string | null): Promise<RunActivity[]> {
  const res = await fetchRecentRunsForLinkingDetailed(st, days, curId);
  return res.list;
}

function mapRawIcuActivity(a: Record<string, unknown>): RunActivity {
  const distM = Number(a.distance || 0);
  const durSec = Number(a.moving_time || a.elapsed_time || 0);
  const distKm = +(distM / 1000).toFixed(2);
  const durationMin = Math.round(durSec / 60);
  const avgSpeed = Number(a.average_speed || 0);
  const avgPaceSec = avgSpeed > 0.5 ? Math.round(1000 / avgSpeed) : distKm > 0 ? Math.round(durSec / distKm) : undefined;
  const obj: RunActivity = {
    id: a.id != null ? String(a.id) : null,
    name: String(a.name || 'Run'),
    type: String(a.type || 'Run'),
    trainer: Boolean(a.trainer),
    date: String(a.start_date_local || a.start_date || '').slice(0, 10),
    distKm,
    durationMin,
    elevM: Math.round(Number(a.total_elevation_gain || 0)),
    load: Math.round(Number(a.icu_training_load || 0)),
    avgHR: a.average_heartrate ? Math.round(Number(a.average_heartrate)) : null,
    avgPaceSec,
    rpe: a.icu_rpe != null ? Number(a.icu_rpe) : null,
    feel: a.feel != null ? Number(a.feel) : null,
    hrZones: Array.isArray(a.icu_hr_zone_times) ? (a.icu_hr_zone_times as number[]) : null,
    decoupling: a.decoupling != null ? Number(a.decoupling) : null,
    avgCadence: a.average_cadence ? Math.round(Number(a.average_cadence) < 115 ? Number(a.average_cadence) * 2 : Number(a.average_cadence)) : null,
    avgStride: a.average_stride ? Number(a.average_stride) : null,
  };
  obj.isIndoor = isIndoorRun(obj);
  return obj;
}

export async function fetchDeepActivityTelemetry(
  st: AppState,
  actId: string,
  baseAct: Partial<RunActivity>,
  wo?: WorkoutItem | null
): Promise<ActivityTelemetry | null> {
  if (!actId || !st.icuId || !st.icuKey) return null;
  const auth = makeAuth(st.icuKey);
  try {
    const [detail, intervals, csvRes] = await Promise.all([
      fetchIcuJson<Record<string, unknown>>(`https://intervals.icu/api/v1/activity/${actId}`, auth).catch(() => null),
      fetchIcuJson<{ icu_intervals?: IcuIntervalLike[] }>(`https://intervals.icu/api/v1/activity/${actId}/intervals`, auth).catch(() => null),
      fetchWithTimeout(`https://intervals.icu/api/v1/activity/${actId}/streams.csv`, { headers: { Authorization: auth } }, 12000).catch(() => null),
    ]);
    const csvText = csvRes && csvRes.ok ? await csvRes.text() : '';
    const parsed = csvText ? parseStreamsCsv(csvText) : null;
    const mergedAct: Partial<RunActivity> = {
      ...baseAct,
      trainer: Boolean(detail?.trainer ?? baseAct.trainer),
      type: String(detail?.type || baseAct.type || 'Run'),
      name: String(detail?.name || baseAct.name || 'Run'),
    };
    return buildSegmentsFromTelemetry(mergedAct, intervals, parsed, wo);
  } catch {
    return null;
  }
}

export async function deleteSingleIcuWorkout(st: AppState, wo: WorkoutItem): Promise<boolean> {
  if (!st.icuId || !st.icuKey || !wo.date) return false;
  const auth = makeAuth(st.icuKey);
  const encId = encodeURIComponent(st.icuId);
  try {
    const events = await fetchIcuJson<Array<{ id: number; external_id?: string }>>(
      `https://intervals.icu/api/v1/athlete/${encId}/events?oldest=${wo.date}&newest=${wo.date}`,
      auth
    );
    const stableUid = wo.uid || makeStableWorkoutUid(wo.date, wo.role || wo.type, wo.id);
    const targets = (events || []).filter(
      (ev) => ev.external_id === `rc_${stableUid}` || ev.external_id === `rc_${wo.id}`
    );
    await Promise.all(
      targets.map((ev) =>
        fetchWithTimeout(`https://intervals.icu/api/v1/athlete/${encId}/events/${ev.id}`, {
          method: 'DELETE',
          headers: { Authorization: auth },
        })
      )
    );
    return true;
  } catch {
    return false;
  }
}

/** 推送未來課表至 Intervals.icu（使用穩定 external_id，並支援超過 42 堂的分批推送） */
export async function autoPushPlanToIntervals(
  st: AppState,
  vacatedDates: string[] = []
): Promise<{ pushed: number; deleted: number }> {
  if (!st.icuId || !st.icuKey || !st.weeks?.length) return { pushed: 0, deleted: 0 };
  const auth = makeAuth(st.icuKey);
  const encId = encodeURIComponent(st.icuId);
  const today = todayStr();
  const upcoming = st.weeks
    .flatMap((w) => w.workouts || [])
    .filter((wo) => wo.date >= today && !wo.completed && !wo.realActivity);

  const horizonEnd = addDays(today, 90);
  const existingEvents = await fetchIcuJson<Array<{ id: number; start_date_local?: string; external_id?: string }>>(
    `https://intervals.icu/api/v1/athlete/${encId}/events?oldest=${today}&newest=${horizonEnd}`,
    auth
  ).catch(() => []);

  const vacatedSet = new Set(vacatedDates);
  const toDelete = (existingEvents || []).filter(
    (ev) => ev.external_id?.startsWith('rc_') && vacatedSet.has(String(ev.start_date_local || '').slice(0, 10))
  );
  await Promise.all(
    toDelete.map((ev) =>
      fetchWithTimeout(`https://intervals.icu/api/v1/athlete/${encId}/events/${ev.id}`, {
        method: 'DELETE',
        headers: { Authorization: auth },
      }).catch(() => null)
    )
  );

  // 分批推送（每次 25 堂，完整覆蓋未來 90 天不受 42 堂上限截斷）
  const pushList = upcoming.filter((wo) => wo.date <= horizonEnd);
  let pushed = 0;
  for (let i = 0; i < pushList.length; i += 25) {
    const chunk = pushList.slice(i, i + 25).map((wo) => {
      const uid = wo.uid || makeStableWorkoutUid(wo.date, wo.role || wo.type, wo.id);
      return {
        category: 'WORKOUT',
        type: 'Run',
        start_date_local: `${wo.date}T06:00:00`,
        name: `[RunCoach] ${wo.title}`,
        description: buildIcuDesc(wo),
        moving_time: Math.round((wo.durationMin || 45) * 60),
        distance: Math.round((wo.distKm || 6) * 1000),
        external_id: `rc_${uid}`,
      };
    });
    const res = await fetchWithTimeout(
      `https://intervals.icu/api/v1/athlete/${encId}/events/bulk?upsert=true`,
      {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(chunk),
      },
      15000
    );
    if (res.ok) pushed += chunk.length;
  }

  return { pushed, deleted: toDelete.length };
}

export async function ensureHistoricalRangeFromIcu(
  st: AppState,
  rangeKey: string,
  oldest: string,
  newest: string,
  force = false
): Promise<{ activities: RunActivity[]; wellnessSeries: WellnessSeriesPoint[] } | null> {
  if (!st.icuId || !st.icuKey) return null;
  if (!force && st.fetchedRanges?.[rangeKey]) return null;
  const auth = makeAuth(st.icuKey);
  const encId = encodeURIComponent(st.icuId);
  try {
    const [rawActs, rawWl] = await Promise.all([
      fetchIcuJson<Array<Record<string, unknown>>>(`https://intervals.icu/api/v1/athlete/${encId}/activities?oldest=${oldest}&newest=${newest}`, auth),
      fetchIcuJson<Array<Record<string, unknown>>>(`https://intervals.icu/api/v1/athlete/${encId}/wellness?oldest=${oldest}&newest=${newest}`, auth),
    ]);
    const acts = (rawActs || []).filter((a) => /run/i.test(String(a.type || ''))).map(mapRawIcuActivity);
    const wl = (rawWl || []).map(mapRawWellness);
    st.fetchedRanges = { ...(st.fetchedRanges || {}), [rangeKey]: new Date().toISOString() };
    return { activities: acts, wellnessSeries: wl };
  } catch {
    return null;
  }
}

function mapRawWellness(w: Record<string, unknown>): WellnessSeriesPoint {
  return {
    date: String(w.id || w.date || '').slice(0, 10),
    rhr: w.restingHR != null ? Number(w.restingHR) : null,
    hrv: w.hrv != null ? Math.round(Number(w.hrv)) : null,
    sleepHrs: w.sleepSecs != null ? +(Number(w.sleepSecs) / 3600).toFixed(2) : null,
    sleepScore: w.sleepScore != null ? Math.round(Number(w.sleepScore)) : null,
    ctl: w.ctl != null ? +Number(w.ctl).toFixed(1) : null,
    atl: w.atl != null ? +Number(w.atl).toFixed(1) : null,
    vo2max: w.vo2max != null ? +Number(w.vo2max).toFixed(1) : null,
  };
}

function latestNonNull<T extends Record<string, unknown>, K extends keyof T>(list: T[], field: K): { val: T[K] | null; date: string } {
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i][field] != null) return { val: list[i][field], date: String(list[i].date || '') };
  }
  return { val: null, date: '' };
}

export async function silentSyncDayFromIntervals(st: AppState, dateStr: string): Promise<{ run: RunActivity | null; wellness: WellnessSeriesPoint | null }> {
  if (!st.icuId || !st.icuKey) return { run: null, wellness: null };
  const auth = makeAuth(st.icuKey);
  const encId = encodeURIComponent(st.icuId);
  try {
    const [rawActs, rawWl] = await Promise.all([
      fetchIcuJson<Array<Record<string, unknown>>>(`https://intervals.icu/api/v1/athlete/${encId}/activities?oldest=${dateStr}&newest=${dateStr}`, auth).catch(() => []),
      fetchIcuJson<Array<Record<string, unknown>>>(`https://intervals.icu/api/v1/athlete/${encId}/wellness?oldest=${dateStr}&newest=${dateStr}`, auth).catch(() => []),
    ]);
    const runs = (rawActs || []).filter((a) => /run/i.test(String(a.type || ''))).map(mapRawIcuActivity);
    const wl = (rawWl || []).map(mapRawWellness);
    return { run: runs[0] || null, wellness: wl[0] || null };
  } catch {
    return { run: null, wellness: null };
  }
}

/** v15.3 啟動／同步後掃描近 14 天未連結課表卡：僅有 [RunCoach] 記號才自動抓取綁定，無記號留空不打擾 */
export function autoLinkRunCoachActivities(st: AppState): number {
  if (!st.weeks?.length || !st.activities?.length) return 0;
  const today = todayStr();
  const oldest14 = addDays(today, -14);
  const rcActs = st.activities.filter(
    (a) => a && a.id && a.date && a.date >= oldest14 && a.date <= today && /\[runcoach\]/i.test(a.name || '')
  );
  if (!rcActs.length) return 0;
  const usedIds = new Set<string>();
  st.weeks.forEach((w) =>
    (w.workouts || []).forEach((wo) => {
      if (wo.realActivity?.id) usedIds.add(wo.realActivity.id);
    })
  );
  let linkedCount = 0;
  st.weeks.forEach((w) =>
    (w.workouts || []).forEach((wo) => {
      if (wo.realActivity || !wo.date || wo.date < oldest14 || wo.date > today) return;
      const hit = rcActs.find((a) => a.date === wo.date && a.id && !usedIds.has(a.id));
      if (!hit || !hit.id) return;
      usedIds.add(hit.id);
      const wasCompleted = Boolean(wo.completed);
      wo.realActivity = {
        ...hit,
        avgPaceSec:
          hit.avgPaceSec || (hit.distKm > 0 && hit.durationMin > 0 ? Math.round((hit.durationMin * 60) / hit.distKm) : 0),
      };
      wo.completed = true;
      if (!wasCompleted) {
        const sh = findMatchingShoe(st.shoes || [], wo);
        if (sh && hit.distKm) sh.km = +((Number(sh.km) || 0) + hit.distKm).toFixed(1);
      }
      saveToActivityArchive(st, wo);
      linkedCount++;
    })
  );
  if (linkedCount > 0) {
    st.weeks.forEach((w) => recomputeWeekLedgers(w, st.raceType));
  }
  return linkedCount;
}

export async function syncIntervalsICU(st: AppState): Promise<AppState> {
  if (!st.icuId || !st.icuKey) throw new Error('請先填入 Intervals.icu 運動員編號與 API 金鑰');
  const auth = makeAuth(st.icuKey);
  const encId = encodeURIComponent(st.icuId);
  const today = todayStr();
  const oldest = addDays(today, -120);

  const [athlete, rawActs, rawWl] = await Promise.all([
    fetchIcuJson<Record<string, unknown>>(`https://intervals.icu/api/v1/athlete/${encId}`, auth),
    fetchIcuJson<Array<Record<string, unknown>>>(`https://intervals.icu/api/v1/athlete/${encId}/activities?oldest=${oldest}&newest=${today}`, auth),
    fetchIcuJson<Array<Record<string, unknown>>>(`https://intervals.icu/api/v1/athlete/${encId}/wellness?oldest=${oldest}&newest=${today}`, auth),
  ]);

  const runs = (rawActs || []).filter((a) => /run/i.test(String(a.type || ''))).map(mapRawIcuActivity);
  const nonRuns = (rawActs || [])
    .filter((a) => !/run/i.test(String(a.type || '')))
    .slice(-20)
    .map((a) => ({
      date: String(a.start_date_local || '').slice(0, 10),
      type: String(a.type || 'Other'),
      name: String(a.name || ''),
      durationMin: Math.round(Number(a.moving_time || 0) / 60),
      load: Math.round(Number(a.icu_training_load || 0)),
      rpe: a.icu_rpe != null ? Number(a.icu_rpe) : null,
      feel: a.feel != null ? Number(a.feel) : null,
    }));

  const wlSeries = (rawWl || []).map(mapRawWellness).sort((a, b) => a.date.localeCompare(b.date));
  const lastRhr = latestNonNull(wlSeries as unknown as Array<Record<string, unknown>>, 'rhr');
  const lastHrv = latestNonNull(wlSeries as unknown as Array<Record<string, unknown>>, 'hrv');
  const lastSleep = latestNonNull(wlSeries as unknown as Array<Record<string, unknown>>, 'sleepHrs');
  const lastSleepScore = latestNonNull(wlSeries as unknown as Array<Record<string, unknown>>, 'sleepScore');
  const lastCtl = latestNonNull(wlSeries as unknown as Array<Record<string, unknown>>, 'ctl');
  const lastAtl = latestNonNull(wlSeries as unknown as Array<Record<string, unknown>>, 'atl');
  const lastVo2 = latestNonNull(wlSeries as unknown as Array<Record<string, unknown>>, 'vo2max');

  const sportSettings = (Array.isArray(athlete.sportSettings) ? athlete.sportSettings : []) as Array<Record<string, unknown>>;
  const runSetting = sportSettings.find((s) => Array.isArray(s.types) && (s.types as string[]).includes('Run')) || {};
  const lthr = Number(runSetting.lthr || athlete.lthr || 0) || null;
  const maxHR = Number(runSetting.max_hr || athlete.max_hr || st.maxHR || 0) || null;
  const athleteThresholdMs = Number(runSetting.threshold_pace || athlete.threshold_pace || 0) || null;

  const hrz = computeHRZones(lthr, maxHR, (lastRhr.val as number) || null, st.age);
  let resolvedPace = computePacesFromActivities(runs, athleteThresholdMs, lthr, hrz?.z4);
  let nextPaces = resolvedPace.paces || st.paces;

  // 若無 ICU 門檻配速，補抓近 120 天內最快 + 最新的戶外長跑（最多 6 趟）串流跑滑動視窗
  if (!athleteThresholdMs) {
    const streamTargets = pickStreamTargetRuns(runs, 6);
    const streamResList = await Promise.all(
      streamTargets.map(async (r) => ({ date: r.date, streams: await fetchActivityStreams(r.id!, auth) }))
    );
    const streamPaces = computePacesFromStreams(streamResList, lthr);
    resolvedPace = chooseBestPaceResult(resolvedPace, streamPaces);
    if (resolvedPace.paces) nextPaces = resolvedPace.paces;
  }

  const efStats = computeEFStats(runs);
  const ctlVal = lastCtl.val as number | null;
  const atlVal = lastAtl.val as number | null;
  const acwr = ctlVal && atlVal && ctlVal > 3 ? +(atlVal / ctlVal).toFixed(2) : null;

  const nextWellness = {
    ...st.wellness,
    rhr: lastRhr.val as number | null,
    hrv: lastHrv.val as number | null,
    sleepHrs: lastSleep.val as number | null,
    sleepScore: lastSleepScore.val as number | null,
    ctl: ctlVal,
    atl: atlVal,
    acwr,
    ctlTrend: ctlVal != null && wlSeries.length >= 14 && wlSeries[wlSeries.length - 14]?.ctl != null
      ? ctlVal > (wlSeries[wlSeries.length - 14].ctl as number)
        ? '上升'
        : ctlVal < (wlSeries[wlSeries.length - 14].ctl as number)
          ? '下降'
          : '持平'
      : '--',
    vo2max: lastVo2.val as number | null,
    ef: efStats.ef,
    efDeltaPct: efStats.deltaPct,
    updatedDates: {
      ...(st.wellness.updatedDates || {}),
      rhr: lastRhr.date || undefined,
      hrv: lastHrv.date || undefined,
      sleep: lastSleep.date || undefined,
      sleepScoreDate: lastSleepScore.date || undefined,
      vo2max: lastVo2.date || undefined,
    },
  };
  nextWellness.readiness = computeReadiness(nextWellness, today);

  const next: AppState = {
    ...st,
    userName: st.userName || String(athlete.name || ''),
    maxHR: st.maxHR || (maxHR ? String(maxHR) : ''),
    hrz: hrz || st.hrz,
    paces: nextPaces,
    wellness: nextWellness,
    wellnessSeries: wlSeries,
    efSeries: efStats.series,
    activities: runs,
    recentNonRunLoads: nonRuns,
    streak: computeStreakFromActivities(runs, today),
    totalDistKm: +runs.reduce((s, r) => s + (r.distKm || 0), 0).toFixed(1),
    lastSync: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }),
    lastSyncError: '',
    lastIcuSyncMs: Date.now(),
    diag: {
      ...(st.diag || { paceTrace: null, planTrace: null, syncTrace: null }),
      paceTrace: resolvedPace.trace,
      syncTrace: {
        totalRuns: runs.length,
        outdoorRuns: runs.filter((r) => !r.isIndoor).length,
        lthr,
        hasThresholdPace: Boolean(athleteThresholdMs),
        paceSource: nextPaces.source,
      },
    },
  };
  autoLinkRunCoachActivities(next);
  return next;
}
