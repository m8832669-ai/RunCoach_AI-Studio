import type { AppState, DailyProposal, EnvData, IntensityLevel, WorkoutItem, WorkoutStep } from '../types';
import { fmtPace, getISOWeekKey, parseISODateSafe, todayStr } from './dates';
import { getPlanPaceSet, getTodayFreshSleep } from './runnerProfile';
import { calcStepsExactKm, calcStepsExactMin, enforceWeekly8020Guardrail, recomputeWeekLedgers } from './scheduler';

export const WEEKLY_SETTLE_BOUNDS: Record<
  IntensityLevel,
  {
    volMin: number;
    volMax: number;
    illFloor: number;
    easyMin: number;
    easyMax: number;
    qMin: number;
    qMax: number;
    lrMin: number;
    lrMax: number;
    paceRelaxMax: number;
  }
> = {
  steady: { volMin: -0.15, volMax: 0.05, illFloor: -0.3, easyMin: -0.2, easyMax: 0.1, qMin: -0.25, qMax: 0.1, lrMin: -0.2, lrMax: 0.05, paceRelaxMax: 20 },
  balanced: { volMin: -0.15, volMax: 0.05, illFloor: -0.3, easyMin: -0.2, easyMax: 0.1, qMin: -0.25, qMax: 0.1, lrMin: -0.2, lrMax: 0.05, paceRelaxMax: 20 },
  intense: { volMin: -0.15, volMax: 0.05, illFloor: -0.3, easyMin: -0.2, easyMax: 0.1, qMin: -0.25, qMax: 0.1, lrMin: -0.2, lrMax: 0.05, paceRelaxMax: 20 },
};

export interface RawCoachAdjustment {
  volDeltaPct?: number;
  easyDurDeltaPct?: number;
  qMainDeltaPct?: number;
  lrDeltaPct?: number;
  paceDeltaSec?: number;
  maxQualityCount?: number;
  dropHighIntensity?: boolean;
  lrCapMinOverride?: number | null;
  heavyMiss?: boolean;
}

export function canUpgradeBaselinePace(lastUpgradeDate: string | undefined, todayIso: string = todayStr()): boolean {
  if (!lastUpgradeDate) return true;
  const a = parseISODateSafe(lastUpgradeDate);
  const b = parseISODateSafe(todayIso);
  if (!a || !b) return true;
  return Math.round((b.getTime() - a.getTime()) / 86400000) >= 21;
}

/** Layer 2 硬截斷器：所有教練／AI 微調必經此關，只准放慢配速 +0~+20s/km，嚴禁擅自調快 */
export function clampCoachCalibration(rawAdj: RawCoachAdjustment | null | undefined, intensity: IntensityLevel = 'balanced') {
  const b = WEEKLY_SETTLE_BOUNDS[intensity] || WEEKLY_SETTLE_BOUNDS.balanced;
  const vMin = rawAdj?.heavyMiss ? b.illFloor : b.volMin;
  return {
    volDeltaPct: Math.max(vMin, Math.min(b.volMax, Number(rawAdj?.volDeltaPct) || 0)),
    easyDurDeltaPct: Math.max(b.easyMin, Math.min(b.easyMax, Number(rawAdj?.easyDurDeltaPct) || 0)),
    qMainDeltaPct: Math.max(b.qMin, Math.min(b.qMax, Number(rawAdj?.qMainDeltaPct) || 0)),
    lrDeltaPct: Math.max(b.lrMin, Math.min(b.lrMax, Number(rawAdj?.lrDeltaPct) || 0)),
    paceDeltaSec: Math.max(0, Math.min(b.paceRelaxMax, Math.round(Number(rawAdj?.paceDeltaSec) || 0))),
    maxQualityCount: rawAdj?.maxQualityCount != null ? Math.max(0, Math.min(2, Number(rawAdj.maxQualityCount))) : 2,
    dropHighIntensity: Boolean(rawAdj?.dropHighIntensity),
    lrCapMinOverride: rawAdj?.lrCapMinOverride ? Math.max(75, Math.min(165, Number(rawAdj.lrCapMinOverride))) : null,
  };
}

export function detectMultiDayFatigueSignal(st: Pick<AppState, 'wellness' | 'wellnessSeries'>) {
  const wl = st.wellness || {};
  const acwrHigh = wl.acwr != null && wl.acwr > 1.35;
  const series = (st.wellnessSeries || []).slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const recent3 = series.slice(-3);
  const poorSleepStreak = recent3.length >= 3 && recent3.every((d) => d.sleepHrs != null && d.sleepHrs < 6.0);
  const hrvVals = series.slice(-14).map((d) => d.hrv).filter((v): v is number => typeof v === 'number' && v > 0);
  const baseHrv = hrvVals.length >= 5 ? hrvVals.reduce((s, x) => s + x, 0) / hrvVals.length : null;
  const recent3Hrv = recent3.map((d) => d.hrv).filter((v): v is number => typeof v === 'number' && v > 0);
  const hrvDropStreak = Boolean(baseHrv && recent3Hrv.length >= 3 && recent3Hrv.every((v) => v < baseHrv * 0.88));
  return {
    acwrHigh,
    poorSleepStreak,
    hrvDropStreak,
    isChronicFatigue: Boolean(acwrHigh || poorSleepStreak || hrvDropStreak),
  };
}

export function applyWeeklyCoachSettlement(st: AppState, todayIso: string = todayStr()): boolean {
  if (!st.weeks || st.weeks.length < 2 || st.currentWeekIdx <= 0) return false;
  const prevWk = st.weeks[st.currentWeekIdx - 1];
  const curWk = st.weeks[st.currentWeekIdx];
  if (!prevWk || !curWk || curWk.phaseKey === 'race') return false;
  const curKey = getISOWeekKey(curWk.startDate || todayIso);
  if (st.lastSettledWeekKey === curKey) return false;
  if (prevWk.isResidualNew) {
    st.lastSettledWeekKey = curKey;
    return false;
  }

  recomputeWeekLedgers(prevWk, st.raceType);
  const plannedRefKm = Math.max(10, prevWk.plannedKm || prevWk.totalKm || 30);
  const completedKm = prevWk.workouts.reduce((s, wo) => {
    if (wo.realActivity) return s + (Number(wo.realActivity.distKm) || 0);
    if (wo.completed) return s + (Number(wo.distKm) || 0);
    return s;
  }, 0);
  const compRate = completedKm / plannedRefKm;
  const missedQuality = prevWk.workouts.some((wo) => wo.type === 'quality' && !wo.completed && !wo.realActivity);
  const chronic = detectMultiDayFatigueSignal(st);

  let rawAdj: RawCoachAdjustment = {
    volDeltaPct: 0,
    easyDurDeltaPct: 0,
    qMainDeltaPct: 0,
    lrDeltaPct: 0,
    paceDeltaSec: 0,
    maxQualityCount: 2,
    dropHighIntensity: false,
    heavyMiss: false,
  };
  let summary = '';

  if (compRate < 0.5) {
    rawAdj = {
      volDeltaPct: -0.25,
      easyDurDeltaPct: -0.15,
      qMainDeltaPct: -0.25,
      lrDeltaPct: -0.2,
      paceDeltaSec: 10,
      maxQualityCount: 0,
      dropHighIntensity: true,
      lrCapMinOverride: 110,
      heavyMiss: true,
    };
    summary = `上週完成率 ${Math.round(compRate * 100)}%（重度漏跑／緩衝重啟）：本週自動轉為純有氧重啟（取消高強度品質、長跑封頂 110 分、不補課）。`;
  } else if (compRate < 0.7) {
    rawAdj = { volDeltaPct: -0.15, easyDurDeltaPct: -0.1, qMainDeltaPct: -0.15, lrDeltaPct: -0.12, paceDeltaSec: 6, maxQualityCount: 1 };
    summary = `上週完成率 ${Math.round(compRate * 100)}%（中度漏跑）：本週自動微退至 85%、收斂為單堂主品質並微調長跑，禁止塞補課。`;
  } else if (compRate < 0.9) {
    rawAdj = { volDeltaPct: -0.07, easyDurDeltaPct: -0.05, qMainDeltaPct: missedQuality ? -0.12 : 0, lrDeltaPct: -0.05, paceDeltaSec: 0, maxQualityCount: 2 };
    summary = `上週完成率 ${Math.round(compRate * 100)}%（輕度漏跑）：本週維持平盤 90–95% 不加量不補課${missedQuality ? '，次品質略縮 12%' : ''}。`;
  } else if (chronic.isChronicFatigue) {
    const sig = chronic.acwrHigh
      ? `ACWR ${st.wellness.acwr?.toFixed(2)} 偏高`
      : chronic.poorSleepStreak
        ? '連續 3 日睡眠不足'
        : '連續 3 日 HRV 下滑';
    rawAdj = { volDeltaPct: -0.12, easyDurDeltaPct: -0.1, qMainDeltaPct: -0.15, lrDeltaPct: -0.1, paceDeltaSec: 8, maxQualityCount: 1 };
    summary = `偵測到跨日累積疲勞（${sig}）：本週自動下修 12%、放慢目標配速 +8s/km 並降為單堂品質。`;
  } else {
    st.lastSettledWeekKey = curKey;
    st.lastSettlementLog = `上週完成率 ${Math.round(Math.min(1.2, compRate) * 100)}%（狀態穩定）：本週按原科學週期與波浪節奏正常推進。`;
    return true;
  }

  const adj = clampCoachCalibration(rawAdj, st.intensity);
  const paces = getPlanPaceSet(st, todayIso);
  let keptQ = 0;

  curWk.workouts.forEach((wo) => {
    if (wo.completed || wo.realActivity || (wo.date && wo.date < todayIso) || wo.type === 'race' || wo.type === 'b-race') return;
    if (wo.type === 'quality') {
      if (adj.dropHighIntensity || keptQ >= adj.maxQualityCount) {
        const dur = Math.max(30, Math.min(55, Math.round((wo.durationMin || 50) * 0.78)));
        wo.type = 'easy';
        wo.title = '緩衝恢復輕鬆跑 (Z2)';
        wo.priority = false;
        wo.priorityLabel = '';
        wo.durationMin = dur;
        wo.distKm = +((dur * 60) / paces.easySec).toFixed(1);
        wo.qualityWorkMin = 0;
        wo.paceSec = paces.easySec;
        wo.pace = fmtPace(paces.easySec);
        wo.lead = '依上週完成率／累積疲勞自動降階為純有氧輕鬆跑，保護恢復節奏。';
        wo.steps = [{ kind: 'main', duration: `${dur} 分鐘`, paceSec: paces.easySec, note: '穩定 Zone 2，不追配速' }];
        return;
      }
      keptQ++;
      if (adj.qMainDeltaPct < 0) {
        const scale = 1 + adj.qMainDeltaPct;
        (wo.steps || []).forEach((s) => {
          if (s.repeat && s.repeat >= 3) s.repeat = Math.max(2, Math.round(s.repeat * scale));
          else if (s.kind === 'main' && /分鐘/.test(s.duration || '')) {
            const m = /(\d+)\s*分鐘/.exec(s.duration || '');
            if (m) s.duration = `${Math.max(12, Math.round(Number(m[1]) * scale))} 分鐘`;
          }
          if (adj.paceDeltaSec > 0 && s.paceSec) s.paceSec += adj.paceDeltaSec;
        });
        if (adj.paceDeltaSec > 0 && wo.paceSec) {
          wo.paceSec += adj.paceDeltaSec;
          wo.pace = fmtPace(wo.paceSec);
        }
        wo.distKm = calcStepsExactKm(wo.steps, wo.paceSec);
        wo.durationMin = calcStepsExactMin(wo.steps, wo.paceSec);
        wo.qualityWorkMin = Math.round((wo.qualityWorkMin || 20) * scale);
      }
    } else if (wo.type === 'long') {
      const scale = 1 + adj.lrDeltaPct;
      let nextDur = Math.max(60, Math.round((wo.durationMin || 90) * scale));
      if (adj.lrCapMinOverride) nextDur = Math.min(nextDur, adj.lrCapMinOverride);
      const nextPace = (wo.paceSec || paces.easySec) + adj.paceDeltaSec;
      const nextKm = Math.max(8, +((nextDur * 60) / nextPace).toFixed(1));
      if (adj.dropHighIntensity || nextKm < wo.distKm) {
        wo.durationMin = nextDur;
        wo.distKm = nextKm;
        wo.paceSec = nextPace;
        wo.pace = fmtPace(nextPace);
        if (adj.dropHighIntensity) {
          wo.title = '緩衝長距離有氧 (Z2)';
          wo.qualityWorkMin = 0;
          wo.steps = [{ kind: 'main', duration: `${nextKm} km`, paceSec: paces.easySec, note: '純有氧緩衝長跑，重建節奏' }];
        } else {
          const mainS = (wo.steps || []).find((s) => s.kind === 'main');
          if (mainS && /km/i.test(mainS.duration || '')) mainS.duration = `${nextKm} km`;
          if (adj.paceDeltaSec > 0) (wo.steps || []).forEach((s) => { if (s.paceSec) s.paceSec += adj.paceDeltaSec; });
        }
      }
    } else if (wo.type === 'easy' && adj.easyDurDeltaPct < 0) {
      const nextDur = Math.max(25, Math.round((wo.durationMin || 45) * (1 + adj.easyDurDeltaPct)));
      wo.durationMin = nextDur;
      wo.distKm = +((nextDur * 60) / (wo.paceSec || paces.easySec)).toFixed(1);
      const mainS = (wo.steps || []).find((s) => s.kind === 'main');
      if (mainS) mainS.duration = `${nextDur} 分鐘`;
    }
  });

  enforceWeekly8020Guardrail(curWk.workouts, paces);
  recomputeWeekLedgers(curWk, st.raceType);
  st.lastSettledWeekKey = curKey;
  st.lastSettlementLog = summary;
  return true;
}

export function buildWorkoutProposal(
  wo: WorkoutItem,
  envData: EnvData | null | undefined,
  st: AppState,
  todayIso: string = todayStr()
): DailyProposal | null {
  if (!wo || wo.completed || wo.realActivity || wo.type === 'race' || wo.type === 'b-race') return null;
  if (wo.date !== todayIso) return null;
  if (wo.proposalDismissed || wo.proposalAccepted) return null;

  const isTm = Boolean(wo.treadmillMode);
  const adjSec = isTm ? 0 : envData?.adjSec || 0;
  const fresh = getTodayFreshSleep(st.wellness, todayIso);
  const sleepHrs = fresh.sleepHrs;
  const acwr = st.wellness?.acwr ?? null;
  const readiness = st.wellness?.readiness ?? null;
  const reasons: string[] = [];

  let scaleDur = 1.0;
  if (sleepHrs != null && sleepHrs < 5.5) {
    scaleDur = Math.min(scaleDur, 0.8);
    reasons.push(`睡眠僅 ${sleepHrs.toFixed(1)}h`);
  } else if (sleepHrs != null && sleepHrs < 6.5) {
    scaleDur = Math.min(scaleDur, 0.9);
    reasons.push(`睡眠偏少 (${sleepHrs.toFixed(1)}h)`);
  }
  if (acwr != null && acwr > 1.5) {
    scaleDur = Math.min(scaleDur, 0.82);
    reasons.push(`ACWR 負荷偏高 (${acwr.toFixed(2)})`);
  }
  if (readiness != null && readiness < 55) {
    scaleDur = Math.min(scaleDur, 0.85);
    reasons.push(`準備度偏低 (${readiness})`);
  }
  if (!isTm && adjSec >= 10) {
    reasons.push(`高溫／空品配速補正 +${adjSec}s/km`);
  }

  if (reasons.length === 0) return null;

  const safePaceDelta = Math.max(0, Math.min(20, adjSec));
  const origDur = wo.durationMin || 45;
  const origDist = wo.distKm || 7;
  const origPace = wo.paceSec || 360;

  const nextDur = Math.max(20, Math.round(origDur * scaleDur));
  const nextPace = origPace + safePaceDelta;
  const nextSteps: WorkoutStep[] = JSON.parse(JSON.stringify(wo.steps || []));

  nextSteps.forEach((s) => {
    if (safePaceDelta > 0 && s.paceSec) s.paceSec += safePaceDelta;
    if (scaleDur < 0.98) {
      if (s.repeat && s.repeat >= 3) {
        s.repeat = Math.max(2, Math.round(s.repeat * scaleDur));
      } else if (s.kind === 'main' && s.duration) {
        const mMin = /([\d.]+)\s*分鐘/.exec(s.duration);
        const mKm = /([\d.]+)\s*km/i.exec(s.duration);
        if (mMin) s.duration = `${Math.max(15, Math.round(parseFloat(mMin[1]) * scaleDur))} 分鐘`;
        else if (mKm) s.duration = `${Math.max(4, +(parseFloat(mKm[1]) * scaleDur).toFixed(1))} km`;
      }
    }
  });

  const nextDist = nextSteps.length ? calcStepsExactKm(nextSteps, nextPace) : +((origDist * scaleDur).toFixed(1));
  const effNextDur = nextSteps.length ? Math.max(20, calcStepsExactMin(nextSteps, nextPace)) : nextDur;
  const changed = {
    dur: Math.abs(effNextDur - origDur) >= 3,
    dist: Math.abs(nextDist - origDist) >= 0.4,
    pace: safePaceDelta >= 5,
  };
  if (!changed.dur && !changed.dist && !changed.pace) return null;

  return {
    intro: `依據今日狀態（${reasons.join('、')}），建議微調課表以守住品質與恢復安全邊界。`,
    changeType: scaleDur < 0.95 && safePaceDelta >= 5 ? '減量＋降速' : scaleDur < 0.95 ? '保護減量' : '環境配速補正',
    orig: { durationMin: origDur, distKm: origDist, paceSec: origPace },
    next: { durationMin: effNextDur, distKm: nextDist, paceSec: nextPace, steps: nextSteps },
    changed,
  };
}
