import type {
  AppState,
  DerivedRacePrediction,
  EFSeriesPoint,
  HRZones,
  IntensityLevel,
  IntensityParams,
  PaceTrace,
  PaceZones,
  PlanPaceSet,
  RaceType,
  RunActivity,
  WellnessState,
} from '../types';
import { daysUntil, fmtDate, fmtPace, parsePaceToSec, todayStr } from './dates';

/**
 * 跑者程度判斷核心模組（Runner Profiling Engine）
 * 獨立於排課與 UI 之外，統一管理：
 * 1. 心率區間計算（LTHR 優先 → HRR 儲備心率 fallback）
 * 2. 配速區間推估（Streams 最佳 20'/12' 窗口 → ICU 門檻錨點 → 戶外 IQR-EF×LTHR → 近期紀錄）
 * 3. 效率因子 EF 與 7 日／28 日趨勢
 * 4. 今日新鮮睡眠檢核與 Readiness 準備度評分
 * 5. 菁英速度壓縮的完賽預測模型 & Tier 1–3 能力分級
 * 6. 嚴格單調配速階梯（VO2 < T < Sub-T < MP < FloatTight < FloatStd < FloatLoose < Easy < Recovery）
 */

export interface StreamData {
  time?: number[];
  velocity_smooth?: number[];
  heartrate?: number[];
  distance?: number[];
  altitude?: number[];
}

export interface StreamWindowResult {
  speedMs: number;
  avgHR: number | null;
  paceSec: number;
}

export function isIndoorRun(act: Partial<RunActivity> | null | undefined): boolean {
  if (!act) return false;
  if (act.isIndoor === true || act.trainer === true) return true;
  const txt = `${act.type || ''} ${act.name || ''}`.toLowerCase();
  return /indoor|treadmill|trainer|virtual|室內|跑步機/.test(txt);
}

export function trimOutliersIQR(vals: number[]): number[] {
  if (vals.length < 4) return vals;
  const s = [...vals].sort((a, b) => a - b);
  const q1 = s[Math.floor(s.length * 0.25)];
  const q3 = s[Math.floor(s.length * 0.75)];
  const iqr = Math.max(0.02, q3 - q1);
  const filtered = s.filter((v) => v >= q1 - 1.5 * iqr && v <= q3 + 1.5 * iqr);
  return filtered.length ? filtered : s;
}

export function computeStreakFromActivities(acts: RunActivity[], todayIso: string = todayStr()): number {
  if (!acts.length) return 0;
  const dateSet = new Set(acts.map((a) => a.date).filter(Boolean));
  const cur = new Date(`${todayIso}T00:00:00`);
  cur.setHours(0, 0, 0, 0);
  let streak = 0;
  if (!dateSet.has(fmtDate(cur))) cur.setDate(cur.getDate() - 1);
  while (dateSet.has(fmtDate(cur))) {
    streak++;
    cur.setDate(cur.getDate() - 1);
  }
  return streak;
}

export function computeHRZones(
  lthr: number | null | undefined,
  maxHR: number | null | undefined,
  rhr: number | null | undefined,
  age?: string | number | null
): HRZones | null {
  if (lthr && lthr > 100) {
    const l = Math.round(lthr);
    return {
      z1: Math.round(l * 0.8),
      z2: Math.round(l * 0.89),
      z3: Math.round(l * 0.93),
      z4: Math.round(l * 0.99),
      z5: Math.round(l * 1.07),
      method: `LTHR (${l} bpm) 自動計算`,
    };
  }
  const numAge = Number(age);
  const mHR = maxHR && maxHR > 0 ? maxHR : numAge > 0 ? Math.round(208 - 0.7 * numAge) : null;
  const rest = rhr && rhr > 0 ? rhr : 60;
  if (mHR && mHR > rest + 40) {
    const hrr = mHR - rest;
    return {
      z1: Math.round(rest + hrr * 0.6),
      z2: Math.round(rest + hrr * 0.72),
      z3: Math.round(rest + hrr * 0.82),
      z4: Math.round(rest + hrr * 0.9),
      z5: Math.round(mHR),
      method: `HRR 儲備心率計算（最大 ${mHR} / 靜息 ${rest}）`,
    };
  }
  return null;
}

export function findBestWindowInStreams(
  streams: StreamData,
  windowSec: number,
  minHr: number | null,
  maxHr: number | null
): StreamWindowResult | null {
  const vel = streams.velocity_smooth;
  const hr = streams.heartrate;
  const time = streams.time;
  if (!vel || vel.length < 30 || !time || time.length !== vel.length) return null;

  let bestSpeed = 0;
  let bestAvgHR: number | null = null;
  let left = 0;
  let sumVel = 0;
  let sumHR = 0;
  let hrCnt = 0;

  for (let right = 0; right < vel.length; right++) {
    sumVel += vel[right] || 0;
    if (hr && hr[right] > 60) {
      sumHR += hr[right];
      hrCnt++;
    }
    while (left < right && time[right] - time[left] > windowSec) {
      sumVel -= vel[left] || 0;
      if (hr && hr[left] > 60) {
        sumHR -= hr[left];
        hrCnt--;
      }
      left++;
    }
    if (time[right] - time[left] >= windowSec * 0.96) {
      const avgV = sumVel / (right - left + 1);
      const avgH = hrCnt > 0 ? sumHR / hrCnt : null;
      const hrOk =
        (!minHr && !maxHr) ||
        (avgH != null && (!minHr || avgH >= minHr) && (!maxHr || avgH <= maxHr));
      if (hrOk && avgV > bestSpeed && avgV >= 1.5 && avgV <= 6.5) {
        bestSpeed = avgV;
        bestAvgHR = avgH ? Math.round(avgH) : null;
      }
    }
  }

  return bestSpeed > 0 ? { speedMs: bestSpeed, avgHR: bestAvgHR, paceSec: 1000 / bestSpeed } : null;
}

export function computePacesFromStreams(
  streamsList: Array<{ date: string; streams: StreamData | null }>,
  lthr: number | null | undefined
): PaceZones | null {
  if (!streamsList || !streamsList.length) return null;
  const tiers: Array<[number | null, number | null, 'high' | 'low']> = lthr
    ? [
        [lthr * 0.94, lthr * 1.06, 'high'],
        [lthr * 0.86, lthr * 1.1, 'low'],
        [null, null, 'low'],
      ]
    : [[null, null, 'low']];

  for (const [minHr, maxHr, conf] of tiers) {
    let best20: (StreamWindowResult & { date: string }) | null = null;
    let best12: (StreamWindowResult & { date: string }) | null = null;
    for (const item of streamsList) {
      if (!item.streams) continue;
      const w20 = findBestWindowInStreams(item.streams, 1200, minHr, maxHr);
      if (w20 && (!best20 || w20.speedMs > best20.speedMs)) best20 = { ...w20, date: item.date };
      const w12 = findBestWindowInStreams(item.streams, 720, minHr, maxHr);
      if (w12 && (!best12 || w12.speedMs > best12.speedMs)) best12 = { ...w12, date: item.date };
    }
    const anchor = best20 || best12;
    if (anchor) {
      const tSec = best20 ? best20.paceSec * 1.04 : best12!.paceSec * 1.07;
      const label = best20
        ? `逐秒最佳 20 分鐘段 (${best20.date})`
        : `逐秒最佳 12 分鐘段 (${best12!.date})`;
      return {
        z2: fmtPace(tSec * 1.23),
        t: fmtPace(tSec),
        v: fmtPace(tSec * 0.905),
        source: `${label}${anchor.avgHR ? ` · 均心率 ${anchor.avgHR}` : ''}`,
        confidence: conf,
        reason: 'STREAM_WINDOW',
      };
    }
  }
  return null;
}

/** 從歷史跑步紀錄中挑出最適合抓逐秒串流的戶外候選趟次（兼顧最快實跑與最新實跑） */
export function pickStreamTargetRuns(runs: RunActivity[], limit = 6): RunActivity[] {
  if (!Array.isArray(runs) || limit <= 0) return [];
  const eligible = runs.filter(
    (a) =>
      a &&
      a.id &&
      !isIndoorRun(a) &&
      a.durationMin >= 20 &&
      a.distKm > 0
  );
  if (eligible.length <= limit) return eligible;

  const fastQuota = Math.ceil(limit / 2);
  const byFastest = [...eligible]
    .filter((a) => {
      const sec = (a.durationMin * 60) / a.distKm;
      return sec >= 180 && sec <= 660;
    })
    .sort((a, b) => a.durationMin / a.distKm - b.durationMin / b.distKm);

  const byNewest = [...eligible].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const picked: RunActivity[] = [];
  const seen = new Set<string>();
  const add = (r: RunActivity) => {
    const id = r.id as string;
    if (seen.has(id) || picked.length >= limit) return;
    seen.add(id);
    picked.push(r);
  };

  for (const r of byFastest.slice(0, fastQuota)) add(r);
  for (const r of byNewest) add(r);
  return picked;
}

/** 決定最終配速來源：實際門檻／高信心串流優先，無高強度錨點時保留純 EF × LTHR 外推（不另加折扣係數） */
export function chooseBestPaceResult(
  actPaceRes: { paces: PaceZones | null; trace: PaceTrace },
  streamPaces: PaceZones | null
): { paces: PaceZones | null; trace: PaceTrace } {
  if (streamPaces && streamPaces.confidence === 'high') {
    return {
      paces: streamPaces,
      trace: { ...actPaceRes.trace, chosenTier: 'STREAM_WINDOW', reason: 'STREAM_HIGH_CONF' },
    };
  }
  if (actPaceRes.trace.chosenTier === 'T2_EF_LTHR' && actPaceRes.paces) {
    return actPaceRes;
  }
  if (streamPaces) {
    return {
      paces: streamPaces,
      trace: { ...actPaceRes.trace, chosenTier: 'STREAM_WINDOW', reason: 'STREAM_FALLBACK' },
    };
  }
  return actPaceRes;
}

export function computePacesFromActivities(
  runs: RunActivity[],
  athleteThresholdMs: number | null | undefined,
  lthr: number | null | undefined,
  fallbackHrzZ4?: number | null
): { paces: PaceZones | null; trace: PaceTrace } {
  const allRuns = Array.isArray(runs) ? runs : [];
  const outdoorRuns = allRuns.filter((a) => !isIndoorRun(a));
  const poolRuns = outdoorRuns.length ? outdoorRuns : allRuns;
  const isFallbackIndoor = outdoorRuns.length === 0 && allRuns.length > 0;
  const trace: PaceTrace = {
    totalRuns: allRuns.length,
    outdoorRuns: outdoorRuns.length,
    usedIndoorFallback: isFallbackIndoor,
    chosenTier: null,
    reason: '',
  };

  if (athleteThresholdMs && athleteThresholdMs > 1.2 && athleteThresholdMs < 8.0) {
    const tSec = 1000 / athleteThresholdMs;
    trace.chosenTier = 'T1_ICU_THRESHOLD';
    trace.reason = 'OK';
    return {
      paces: {
        z2: fmtPace(tSec * 1.23),
        t: fmtPace(tSec),
        v: fmtPace(tSec * 0.905),
        source: 'Intervals.icu 門檻配速錨點',
        confidence: 'high',
        reason: 'ICU_THRESHOLD',
      },
      trace,
    };
  }

  const targetLthr = lthr || (fallbackHrzZ4 ? Math.round(fallbackHrzZ4 / 0.99) : null);
  if (targetLthr && targetLthr > 100) {
    const efRuns = poolRuns.filter(
      (a) => a.distKm >= 3 && a.durationMin >= 15 && a.avgHR && a.avgHR >= 95
    );
    if (efRuns.length >= 2) {
      const rawEfs = efRuns.map((a) => (a.distKm * 1000) / a.durationMin / (a.avgHR as number));
      const cleanEfs = trimOutliersIQR(rawEfs).sort((a, b) => b - a);
      const topCnt = Math.max(1, Math.ceil(cleanEfs.length * 0.25));
      const baseEF = cleanEfs.slice(0, topCnt).reduce((s, x) => s + x, 0) / topCnt;
      const tSec = (1000 / (baseEF * (targetLthr * 0.99))) * 60;
      if (tSec >= 180 && tSec <= 600) {
        trace.chosenTier = 'T2_EF_LTHR';
        trace.reason = isFallbackIndoor ? 'INDOOR_FALLBACK' : 'OK';
        return {
          paces: {
            z2: fmtPace(tSec * 1.23),
            t: fmtPace(tSec),
            v: fmtPace(tSec * 0.905),
            source: isFallbackIndoor ? '室內 EF × LTHR 估算（低信心）' : '戶外 EF × LTHR 推算',
            confidence: isFallbackIndoor ? 'low' : 'medium',
            reason: trace.reason,
          },
          trace,
        };
      }
    }
  }

  const valid = poolRuns.filter((a) => a.distKm >= 1.5 && a.durationMin >= 10);
  if (valid.length >= 1) {
    const pacesSec = valid
      .map((a) => (a.durationMin * 60) / a.distKm)
      .filter((s) => s >= 180 && s <= 660)
      .sort((a, b) => a - b);
    if (pacesSec.length) {
      const tSec = pacesSec[Math.max(0, Math.floor(pacesSec.length * 0.25))] * 0.93;
      trace.chosenTier = 'T3_RECENT_RUNS';
      trace.reason = isFallbackIndoor ? 'INDOOR_FALLBACK' : 'LOW_SAMPLE';
      return {
        paces: {
          z2: fmtPace(tSec * 1.23),
          t: fmtPace(tSec),
          v: fmtPace(tSec * 0.905),
          source: isFallbackIndoor ? '室內紀錄估算（低信心）' : '近期戶外紀錄估算',
          confidence: 'low',
          reason: trace.reason,
        },
        trace,
      };
    }
  }

  trace.chosenTier = 'T4_NONE';
  trace.reason = 'NO_ELIGIBLE_RUNS';
  return { paces: null, trace };
}

export function computeEFStats(
  runs: RunActivity[],
  nowMs: number = Date.now()
): { ef: number | null; deltaPct: number | null; series: EFSeriesPoint[] } {
  const withHR = runs.filter(
    (a) => !isIndoorRun(a) && a.distKm >= 4 && a.durationMin >= 15 && a.avgHR && a.avgHR > 90
  );
  if (!withHR.length) return { ef: null, deltaPct: null, series: [] };
  const items = withHR
    .map((a) => ({ date: a.date, ef: (a.distKm * 1000) / a.durationMin / (a.avgHR as number) }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const w1 = items.filter((x) => nowMs - new Date(`${x.date}T00:00:00`).getTime() <= 7 * 86400000);
  const w4 = items.filter((x) => nowMs - new Date(`${x.date}T00:00:00`).getTime() <= 28 * 86400000);
  const avg = (arr: typeof items) => arr.reduce((s, x) => s + x.ef, 0) / arr.length;
  const curEF = w1.length ? avg(w1) : avg(items.slice(-3));
  const baseEF = w4.length >= 2 ? avg(w4) : curEF;
  const deltaPct = baseEF > 0 ? +(((curEF - baseEF) / baseEF) * 100).toFixed(1) : 0;

  return {
    ef: +curEF.toFixed(2),
    deltaPct,
    series: items.slice(-16).map((x) => ({ date: x.date, ef: +x.ef.toFixed(2) })),
  };
}

export function getTodayFreshSleep(wl: WellnessState, todayIso: string = todayStr()) {
  const upd = wl?.updatedDates || {};
  const sleepFresh = Boolean(upd.sleep === todayIso && wl.sleepHrs != null);
  const scoreFresh = Boolean(upd.sleepScoreDate === todayIso && wl.sleepScore != null);
  return {
    today: todayIso,
    isFresh: sleepFresh || scoreFresh,
    sleepFresh,
    scoreFresh,
    sleepHrs: sleepFresh ? wl.sleepHrs : null,
    sleepScore: scoreFresh ? wl.sleepScore : null,
    lastDate: upd.sleep || upd.sleepScoreDate || '',
    lastHrs: wl.sleepHrs != null ? wl.sleepHrs : null,
    isManual: Boolean(upd.sleepManualDate === todayIso),
  };
}

export function computeReadiness(wl: WellnessState, todayIso: string = todayStr()): number | null {
  let score = 70;
  let count = 0;
  const fresh = getTodayFreshSleep(wl, todayIso);
  if (fresh.sleepHrs != null) {
    count++;
    score +=
      fresh.sleepHrs >= 7.5 ? 15 : fresh.sleepHrs >= 6.5 ? 5 : fresh.sleepHrs >= 5.5 ? -8 : -20;
  }
  if (wl.hrv != null) {
    count++;
    score += wl.hrv >= 50 ? 10 : wl.hrv >= 35 ? 2 : -10;
  }
  if (wl.acwr != null) {
    count++;
    score += wl.acwr >= 0.8 && wl.acwr <= 1.3 ? 8 : wl.acwr > 1.5 ? -15 : -5;
  }
  if (wl.rhr != null) {
    count++;
    score += wl.rhr <= 55 ? 7 : wl.rhr >= 68 ? -8 : 0;
  }
  if (!count) return null;
  return Math.max(15, Math.min(99, Math.round(score)));
}

export function getIntensityParams(intensity: IntensityLevel | string): IntensityParams {
  if (intensity === 'steady') {
    return {
      label: 'Easy',
      slope: 1.05,
      deloadCycle: 4,
      durScale: 0.88,
      lrStep: 1.4,
      longCapMinFM: 145,
      longCapMinHM: 110,
      longKmCapFM: 28,
      longKmCapHM: 18,
      qCapMin: 80,
      easyMinMin: 30,
      easyMaxMin: 65,
      ltCapMin: 24,
      ltCapKm: 9.0,
      ltPct: 0.08,
      ctCapMin: 32,
      ctCapKm: 11.0,
      ctPct: 0.1,
      stCapMin: 40,
      stCapKm: 13.0,
      stPct: 0.14,
      maCapMin: 34,
      maCapKm: 11.0,
      maPct: 0.15,
      miCapMin: 44,
      miCapKm: 13.5,
      miPct: 0.18,
      lrMpTimeCap: 40,
      lrMpKmCap: 10.0,
      lrSubtCap: 32,
      lrProgCap: 30,
      peakFloorMult: 1.08,
      wkGain: 0.003,
      maxGain: 0.075,
    };
  }
  if (intensity === 'intense') {
    return {
      label: 'Hard',
      slope: 1.09,
      deloadCycle: 4,
      durScale: 1.12,
      lrStep: 2.2,
      longCapMinFM: 165,
      longCapMinHM: 120,
      longKmCapFM: 35,
      longKmCapHM: 22,
      qCapMin: 100,
      easyMinMin: 30,
      easyMaxMin: 85,
      ltCapMin: 30,
      ltCapKm: 10.5,
      ltPct: 0.08,
      ctCapMin: 40,
      ctCapKm: 12.5,
      ctPct: 0.1,
      stCapMin: 50,
      stCapKm: 15.0,
      stPct: 0.14,
      maCapMin: 48,
      maCapKm: 13.0,
      maPct: 0.15,
      miCapMin: 60,
      miCapKm: 15.0,
      miPct: 0.18,
      lrMpTimeCap: 55,
      lrMpKmCap: 14.0,
      lrSubtCap: 45,
      lrProgCap: 40,
      peakFloorMult: 1.2,
      wkGain: 0.006,
      maxGain: 0.155,
    };
  }
  return {
    label: 'Normal',
    slope: 1.07,
    deloadCycle: 4,
    durScale: 1.0,
    lrStep: 1.8,
    longCapMinFM: 160,
    longCapMinHM: 120,
    longKmCapFM: 32,
    longKmCapHM: 20,
    qCapMin: 90,
    easyMinMin: 30,
    easyMaxMin: 75,
    ltCapMin: 28,
    ltCapKm: 10.0,
    ltPct: 0.08,
    ctCapMin: 36,
    ctCapKm: 12.0,
    ctPct: 0.1,
    stCapMin: 45,
    stCapKm: 14.0,
    stPct: 0.14,
    maCapMin: 42,
    maCapKm: 12.0,
    maPct: 0.15,
    miCapMin: 54,
    miCapKm: 14.5,
    miPct: 0.18,
    lrMpTimeCap: 50,
    lrMpKmCap: 12.0,
    lrSubtCap: 40,
    lrProgCap: 35,
    peakFloorMult: 1.14,
    wkGain: 0.0045,
    maxGain: 0.115,
  };
}

export function paceAtPctMP(mpSec: number, pct: number): number {
  return Math.round(mpSec / (pct / 100));
}

export function getBaselineRaceMin(
  st: Pick<AppState, 'raceType' | 'paces'>
): number {
  const distKm = st.raceType === 'HM' ? 21.0975 : 42.195;
  const multT = st.raceType === 'HM' ? 1.04 : 1.11;
  const multZ2 = st.raceType === 'HM' ? 0.84 : 0.9;
  const tSec = parsePaceToSec(st.paces?.t);
  if (tSec) return Math.round((tSec * multT * distKm) / 60);
  const z2Sec = parsePaceToSec(st.paces?.z2);
  if (z2Sec) return Math.round((z2Sec * multZ2 * distKm) / 60);
  return st.raceType === 'HM' ? 125 : 262;
}

export function getDerivedMarathonPaceAndDur(
  st: Pick<AppState, 'raceType' | 'paces' | 'raceDate' | 'bRaceDate' | 'intensity' | 'wellness'>,
  todayIso: string = todayStr()
): DerivedRacePrediction {
  const isHM = st.raceType === 'HM';
  const distKm = isHM ? 21.0975 : 42.195;
  const baseMin = getBaselineRaceMin(st);
  const days = daysUntil(st.raceDate || st.bRaceDate, todayIso);
  const totalWeeks = days != null ? Math.max(1, Math.ceil(days / 7)) : 8;
  const effWeeks = Math.max(0, totalWeeks - 2);
  const p = getIntensityParams(st.intensity);
  const ctlFactor =
    st.wellness && st.wellness.ctl != null
      ? Math.max(0.65, Math.min(1.1, 1 - (st.wellness.ctl - 40) * 0.005))
      : 1.0;

  // 菁英／快手速度壓縮：越接近生理極限（FM < 210' / HM < 100'），同週期百分比進步空間越收斂
  const eliteKnee = isHM ? 100 : 210;
  const eliteFloor = isHM ? 65 : 140;
  const speedFactor =
    baseMin < eliteKnee
      ? Math.max(0.32, Math.min(1.0, 0.32 + 0.68 * ((baseMin - eliteFloor) / Math.max(1, eliteKnee - eliteFloor))))
      : 1.0;

  const effMaxGain = p.maxGain * speedFactor;
  const rawExp = p.wkGain * effWeeks * ctlFactor * speedFactor;
  const gain = effMaxGain > 0 ? effMaxGain * (1 - Math.exp(-rawExp / effMaxGain)) : 0;
  const predMin = Math.round(baseMin * (1 - gain));
  const currentMpSec = Math.round((baseMin * 60) / distKm);
  const predMpSec = Math.round((predMin * 60) / distKm);

  return {
    durMin: predMin,
    baseMin,
    currentMpSec,
    paceSec: predMpSec,
    pace: fmtPace(predMpSec),
    gainPct: +(gain * 100).toFixed(1),
    effWeeks,
    isMultiBlock: totalWeeks > 24,
    totalWeeks,
  };
}

export function determineTier(raceType: RaceType, projectedMin: number): 1 | 2 | 3 {
  if (raceType === 'HM') {
    if (projectedMin > 135) return 1;
    if (projectedMin >= 105) return 2;
    return 3;
  }
  if (projectedMin > 285) return 1;
  if (projectedMin >= 225) return 2;
  return 3;
}

export function getPlanPaceSet(
  st: Pick<AppState, 'raceType' | 'paces' | 'raceDate' | 'bRaceDate' | 'intensity' | 'wellness'>,
  todayIso: string = todayStr()
): PlanPaceSet {
  const mp = getDerivedMarathonPaceAndDur(st, todayIso);
  // 嚴格錨定當下能力 MP（避免長週期 Hard 預測 MP 過快導致 Sub-T 反超輸入 T 配速）
  const mpSec = mp.currentMpSec || mp.paceSec || 360;
  const tSec = parsePaceToSec(st.paces?.t) || Math.round(mpSec / 1.055);
  let vSec = parsePaceToSec(st.paces?.v) || Math.round(mpSec / 1.135);
  let easySec = parsePaceToSec(st.paces?.z2) || Math.round(mpSec / 0.855);

  // 強制嚴格單調階梯防反轉與擠壓：VO2 < T < Sub-T < MP < FloatTight < FloatStd < FloatLoose < Easy < Rec
  const effMpSec = Math.max(tSec + 10, mpSec);
  vSec = Math.min(tSec - 10, vSec);
  const subTSec = Math.max(tSec + 5, Math.min(effMpSec - 5, Math.round(effMpSec / 1.025)));
  const subTSpecSec = Math.max(subTSec, Math.min(effMpSec - 4, Math.round(effMpSec / 1.018)));
  const floatTightSec = Math.max(effMpSec + 6, Math.round(effMpSec / 0.955));
  easySec = Math.max(floatTightSec + 14, easySec);
  const floatStdSec = Math.max(floatTightSec + 6, Math.min(easySec - 6, Math.round(effMpSec / 0.915)));
  const floatLooseSec = Math.max(floatStdSec + 3, Math.min(easySec - 3, Math.round(effMpSec / 0.875)));

  return {
    mpSec: effMpSec,
    goalMpSec: mp.paceSec || effMpSec,
    subTSec,
    subTSpecSec,
    tSec,
    vo2Sec: vSec,
    floatLooseSec,
    floatStdSec,
    floatTightSec,
    floatSec: floatStdSec,
    easySec,
    recSec: easySec + 20,
  };
}

/** 診斷用：檢查配速階梯是否嚴格單調遞增（數字越小越快） */
export function verifyPaceLadderMonotonic(ps: PlanPaceSet): boolean {
  return (
    ps.vo2Sec < ps.tSec &&
    ps.tSec < ps.subTSec &&
    ps.subTSec <= ps.subTSpecSec &&
    ps.subTSpecSec < ps.mpSec &&
    ps.mpSec < ps.floatTightSec &&
    ps.floatTightSec < ps.floatStdSec &&
    ps.floatStdSec < ps.floatLooseSec &&
    ps.floatLooseSec < ps.easySec &&
    ps.easySec < ps.recSec
  );
}
