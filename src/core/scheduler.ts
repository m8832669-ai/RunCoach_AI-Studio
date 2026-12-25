import type {
  AppState,
  IntensityLevel,
  IntensityParams,
  PaceZones,
  PhaseKey,
  PlanPaceSet,
  RaceType,
  TrainingWeek,
  WeekTemplateRole,
  WorkoutItem,
  WorkoutStep,
} from '../types';
import { LR_SHARE_CAPS_BY_DAYS, WEEK_DAYS_MON } from './constants';
import { addDays, fmtPace, getMondayOfWeek, parseISODateSafe, todayStr, validateFutureRaceDate } from './dates';
import { getCircularDayGap, normalizeRunDaysState } from './reviews';
import {
  determineTier,
  getDerivedMarathonPaceAndDur,
  getIntensityParams,
  getPlanPaceSet,
  paceAtPctMP,
} from './runnerProfile';

export interface SplitMemory {
  sub_t?: { n: number; d: number; tot: number };
  sub_t_anchor?: number;
  cruise_t?: { n: number; d: number; tot: number };
  cruise_t_anchor?: number;
  mp_int?: { n: number; d: number; tot: number };
  mp_int_anchor?: number;
  alt?: { g: number; n: number; df: number; dr: number; tot: number; fast: number };
  lastAltTotalMin?: number;
  thresholdAtCeiling?: boolean;
}

export interface PhaseMapEntry {
  phase: PhaseKey;
  weekInPhase: number;
  totalPhaseWeeks: number;
  blockLabel: string;
  isBlockStart: boolean;
}

const QUALITY_PURPOSE_BUCKETS: Record<string, string[]> = {
  aerobic: ['progression_light', 'progression', 'steady_state_light', 'steady_state', 'fartlek_light', 'fartlek_medium'],
  threshold: ['sub_t_bridge', 'sub_threshold', 'cruise_intervals', 'tempo_short', 'tempo_lt', 'alternations_float'],
  ceiling: ['int_400', 'int_800', 'vo2max_bridge'],
  marathon: ['mp_micro_adapt', 'mp_adapt_short', 'mp_intervals', 'mp_adapt', 'taper_dual_sharpen', 'taper_mp_maintain', 'race_shakeout'],
};

const ALT_GEARS: Array<[number, number]> = [
  [2, 2],
  [3, 2],
  [4, 3],
  [5, 3],
];

export function computePhaseAllocation(totalWeeks: number, raceType: RaceType = 'FM') {
  if (totalWeeks <= 2) return { base: 0, build: 0, specific: 0, taper: totalWeeks };
  const directSpecMax = raceType === 'HM' ? 4 : 6;
  if (totalWeeks <= directSpecMax) return { base: 0, build: 0, specific: totalWeeks - 2, taper: 2 };
  if (totalWeeks <= 7) {
    const t = 2;
    const r = totalWeeks - t;
    const b = r <= 2 ? 1 : 2;
    return { base: 0, build: b, specific: r - b, taper: t };
  }
  if (totalWeeks <= 10) {
    const t = 2;
    const ba = totalWeeks >= 9 ? totalWeeks - 8 : 0;
    const r = totalWeeks - t - ba;
    const b = Math.ceil(r / 2);
    return { base: ba, build: b, specific: r - b, taper: t };
  }
  if (totalWeeks <= 13) return { base: totalWeeks - 9, build: 4, specific: 3, taper: 2 };
  if (totalWeeks <= 17) return { base: totalWeeks - 12, build: 6, specific: 4, taper: 2 };
  return { base: totalWeeks - 13, build: 7, specific: 4, taper: 2 };
}

export function buildMultiBlockPhaseMap(totalWeeks: number, raceType: RaceType = 'FM'): PhaseMapEntry[] {
  if (totalWeeks <= 24) {
    const alloc = computePhaseAllocation(totalWeeks, raceType);
    const pm: PhaseMapEntry[] = [];
    for (let i = 0; i < alloc.base; i++) pm.push({ phase: 'base', weekInPhase: i + 1, totalPhaseWeeks: alloc.base, blockLabel: '', isBlockStart: false });
    for (let i = 0; i < alloc.build; i++) pm.push({ phase: 'build', weekInPhase: i + 1, totalPhaseWeeks: alloc.build, blockLabel: '', isBlockStart: false });
    for (let i = 0; i < alloc.specific; i++) pm.push({ phase: 'specific', weekInPhase: i + 1, totalPhaseWeeks: alloc.specific, blockLabel: '', isBlockStart: false });
    const taperWks = Math.max(0, alloc.taper - 1);
    for (let i = 0; i < taperWks; i++) pm.push({ phase: 'taper', weekInPhase: i + 1, totalPhaseWeeks: Math.max(1, taperWks), blockLabel: '', isBlockStart: false });
    while (pm.length < totalWeeks - 1) pm.push({ phase: 'taper', weekInPhase: 1, totalPhaseWeeks: 1, blockLabel: '', isBlockStart: false });
    pm.push({ phase: 'race', weekInPhase: 1, totalPhaseWeeks: 1, blockLabel: '', isBlockStart: false });
    return pm;
  }

  const mainWks = totalWeeks >= 36 ? 18 : 16;
  const preWks = totalWeeks - mainWks;
  const pm: PhaseMapEntry[] = [];
  let rem = preWks;
  let blkIdx = 1;
  while (rem > 0) {
    const len = rem <= 14 ? rem : Math.min(12, Math.max(8, Math.round(rem / Math.ceil(rem / 11))));
    const baseLen = Math.max(1, Math.round(len * 0.55));
    const buildLen = Math.max(0, len - baseLen);
    const lbl = `強化循環${blkIdx}`;
    for (let i = 0; i < baseLen; i++) {
      pm.push({ phase: 'base', weekInPhase: i + 1, totalPhaseWeeks: baseLen, blockLabel: lbl, isBlockStart: blkIdx > 1 && i === 0 });
    }
    for (let i = 0; i < buildLen; i++) {
      pm.push({ phase: 'build', weekInPhase: i + 1, totalPhaseWeeks: buildLen, blockLabel: lbl, isBlockStart: false });
    }
    rem -= len;
    blkIdx++;
  }
  const alloc = computePhaseAllocation(mainWks, raceType);
  const mLbl = '主備賽';
  for (let i = 0; i < alloc.base; i++) pm.push({ phase: 'base', weekInPhase: i + 1, totalPhaseWeeks: alloc.base, blockLabel: mLbl, isBlockStart: i === 0 });
  for (let i = 0; i < alloc.build; i++) pm.push({ phase: 'build', weekInPhase: i + 1, totalPhaseWeeks: alloc.build, blockLabel: mLbl, isBlockStart: alloc.base === 0 && i === 0 });
  for (let i = 0; i < alloc.specific; i++) pm.push({ phase: 'specific', weekInPhase: i + 1, totalPhaseWeeks: alloc.specific, blockLabel: mLbl, isBlockStart: false });
  const taperWks = Math.max(0, alloc.taper - 1);
  for (let i = 0; i < taperWks; i++) pm.push({ phase: 'taper', weekInPhase: i + 1, totalPhaseWeeks: Math.max(1, taperWks), blockLabel: mLbl, isBlockStart: false });
  while (pm.length < totalWeeks - 1) pm.push({ phase: 'taper', weekInPhase: 1, totalPhaseWeeks: 1, blockLabel: mLbl, isBlockStart: false });
  pm.push({ phase: 'race', weekInPhase: 1, totalPhaseWeeks: 1, blockLabel: mLbl, isBlockStart: false });
  return pm;
}

export function isLatePhase(weekInPhase: number, totalPhaseWeeks: number): boolean {
  if (totalPhaseWeeks <= 1) return false;
  return weekInPhase >= Math.ceil(totalPhaseWeeks * 0.6);
}

export function getRoleBucket(role: string): string {
  for (const [bucket, list] of Object.entries(QUALITY_PURPOSE_BUCKETS)) {
    if (list.includes(role)) return bucket;
  }
  return 'threshold';
}

export function getRolePaceZone(role: string): string {
  if (!role) return 'easy';
  if (['progression_light', 'progression', 'steady_state_light', 'steady_state', 'fartlek_light', 'fartlek_medium', 'lr_progression', 'lr_steady'].includes(role)) return 'aerobic';
  if (['sub_t_bridge', 'sub_threshold', 'alternations_float', 'lr_build_subt'].includes(role)) return 'subt';
  if (['cruise_intervals', 'tempo_short', 'tempo_lt'].includes(role)) return 't';
  if (['int_400', 'int_800', 'vo2max_bridge'].includes(role)) return 'vo2';
  if (
    [
      'mp_micro_adapt',
      'mp_adapt_short',
      'mp_intervals',
      'mp_adapt',
      'taper_dual_sharpen',
      'taper_mp_maintain',
      'race_shakeout',
      'lr_build_mp_bridge',
      'lr_specific_mp',
      'lr_specific_mp_light',
    ].includes(role)
  ) {
    return 'mp';
  }
  return 'easy';
}

export function getLrIntensityTier(lrRole: string): number {
  if (!lrRole || lrRole === 'lr_pure' || lrRole === 'taper_medium_lr') return 0;
  if (lrRole === 'lr_progression' || lrRole === 'lr_steady') return 1;
  if (lrRole === 'lr_build_subt') return 2;
  if (lrRole === 'lr_build_mp_bridge' || lrRole === 'lr_specific_mp' || lrRole === 'lr_specific_mp_light') return 3;
  return 0;
}

export function getWeekdayQualityBucketPlan(
  tier: number,
  phase: PhaseKey,
  late: boolean,
  weeksToRace = 99,
  raceType: RaceType = 'FM',
  thresholdAtCeiling = false
): Array<{ bucket: string; roles: string[] }> {
  const speedCutoff = raceType === 'HM' ? 4 : 6;
  const altCutoff = raceType === 'HM' ? 2 : 3;
  const allowCeiling = !late && weeksToRace > speedCutoff;

  if (phase === 'base') {
    if (tier === 1) {
      return late
        ? [
            { bucket: 'aerobic', roles: ['steady_state_light', 'fartlek_light', 'progression_light'] },
            { bucket: 'threshold', roles: ['sub_t_bridge'] },
          ]
        : [{ bucket: 'aerobic', roles: ['steady_state_light', 'fartlek_light', 'progression_light'] }];
    }
    if (tier === 2) {
      return late
        ? [
            { bucket: 'threshold', roles: ['sub_t_bridge'] },
            { bucket: 'aerobic', roles: ['fartlek_medium', 'steady_state', 'progression', 'fartlek_light'] },
          ]
        : [{ bucket: 'aerobic', roles: ['steady_state', 'fartlek_light', 'progression', 'fartlek_medium'] }];
    }
    return late
      ? [
          { bucket: 'threshold', roles: ['sub_t_bridge', 'alternations_float'] },
          { bucket: 'aerobic', roles: ['fartlek_medium', 'steady_state', 'progression', 'fartlek_light'] },
        ]
      : [{ bucket: 'aerobic', roles: ['steady_state', 'fartlek_medium', 'progression', 'fartlek_light'] }];
  }

  if (phase === 'build') {
    if (tier === 1) {
      return late
        ? [
            { bucket: 'marathon', roles: ['mp_micro_adapt'] },
            { bucket: 'threshold', roles: ['sub_t_bridge', 'tempo_short'] },
            { bucket: 'aerobic', roles: ['steady_state_light', 'progression'] },
          ]
        : [
            { bucket: 'aerobic', roles: ['steady_state_light', 'progression'] },
            { bucket: 'threshold', roles: ['sub_t_bridge', 'tempo_short'] },
          ];
    }
    if (thresholdAtCeiling && late) {
      return [
        { bucket: 'marathon', roles: ['mp_intervals', 'mp_adapt'] },
        { bucket: 'threshold', roles: ['sub_threshold', 'cruise_intervals'] },
      ];
    }
    if (tier === 2) {
      return allowCeiling
        ? [
            { bucket: 'threshold', roles: ['sub_threshold', 'cruise_intervals', 'alternations_float', 'tempo_lt'] },
            { bucket: 'ceiling', roles: ['int_400', 'int_800'] },
          ]
        : [
            { bucket: 'threshold', roles: ['sub_threshold', 'cruise_intervals', 'alternations_float', 'tempo_lt'] },
            { bucket: 'marathon', roles: ['mp_intervals'] },
          ];
    }
    return allowCeiling
      ? [
          { bucket: 'threshold', roles: ['sub_threshold', 'cruise_intervals', 'alternations_float', 'tempo_lt'] },
          { bucket: 'ceiling', roles: ['int_800', 'vo2max_bridge', 'int_400'] },
        ]
      : [
          { bucket: 'threshold', roles: ['sub_threshold', 'cruise_intervals', 'alternations_float', 'tempo_lt'] },
          { bucket: 'marathon', roles: ['mp_intervals'] },
        ];
  }

  if (phase === 'specific') {
    if (tier === 1) {
      return weeksToRace <= altCutoff
        ? [{ bucket: 'marathon', roles: ['mp_adapt_short', 'mp_micro_adapt'] }]
        : [
            { bucket: 'marathon', roles: ['mp_adapt_short'] },
            { bucket: 'threshold', roles: ['sub_t_bridge'] },
          ];
    }
    if (weeksToRace <= altCutoff) {
      return [{ bucket: 'marathon', roles: ['mp_intervals', 'mp_adapt'] }];
    }
    if (tier === 2) {
      return [
        { bucket: 'marathon', roles: ['mp_intervals', 'mp_adapt'] },
        { bucket: 'threshold', roles: ['alternations_float', 'sub_threshold'] },
      ];
    }
    return [
      { bucket: 'marathon', roles: ['mp_intervals', 'mp_adapt'] },
      { bucket: 'threshold', roles: ['alternations_float', 'cruise_intervals'] },
    ];
  }

  if (phase === 'taper') {
    return [{ bucket: 'marathon', roles: tier === 3 ? ['taper_dual_sharpen'] : ['taper_mp_maintain'] }];
  }
  if (phase === 'race') {
    return [{ bucket: 'marathon', roles: ['race_shakeout'] }];
  }
  return [];
}

export function pickQualityFromBuckets(args: {
  bucketPlan: Array<{ bucket: string; roles: string[] }>;
  phase: PhaseKey;
  weeksToRace: number;
  raceType: RaceType;
  phaseBucketCursor: Record<string, number>;
  bucketCursor: Record<string, number>;
  lastWeekdayQ: string | null;
  lastBucket: string | null;
  usedThisWeekRoles: Set<string>;
  usedThisWeekBuckets: Set<string>;
  usedThisWeekZones: Set<string>;
  blockCeiling: boolean;
}): { role: string; bucket: string; zone: string } | null {
  const {
    bucketPlan,
    phase,
    weeksToRace,
    raceType,
    phaseBucketCursor,
    bucketCursor,
    lastWeekdayQ,
    lastBucket,
    usedThisWeekRoles,
    usedThisWeekBuckets,
    usedThisWeekZones,
    blockCeiling,
  } = args;

  const usable = bucketPlan.filter((b) => b.roles.length > 0 && !(blockCeiling && b.bucket === 'ceiling'));
  if (!usable.length) return null;

  const altCutoff = raceType === 'HM' ? 2 : 3;
  const isStrictZoneAvoid = phase === 'base' || phase === 'build' || (phase === 'specific' && weeksToRace > altCutoff);
  const isSpecTail = phase === 'specific' && weeksToRace <= altCutoff;

  const pickOrder: Array<{ bucket: string; roles: string[] }> = [];
  const startIdx = (phaseBucketCursor[phase] || 0) % usable.length;
  for (let i = 0; i < usable.length; i++) pickOrder.push(usable[(startIdx + i) % usable.length]);

  pickOrder.sort((a, b) => {
    const aFresh = a.roles.some((r) => !usedThisWeekZones.has(getRolePaceZone(r)) && !usedThisWeekRoles.has(r)) ? 0 : 1;
    const bFresh = b.roles.some((r) => !usedThisWeekZones.has(getRolePaceZone(r)) && !usedThisWeekRoles.has(r)) ? 0 : 1;
    if (isStrictZoneAvoid && aFresh !== bFresh) return aFresh - bFresh;
    const aUsedW = usedThisWeekBuckets.has(a.bucket) ? 1 : 0;
    const bUsedW = usedThisWeekBuckets.has(b.bucket) ? 1 : 0;
    if (aUsedW !== bUsedW) return aUsedW - bUsedW;
    const aCeilRep = a.bucket === 'ceiling' && lastBucket === 'ceiling' ? 1 : 0;
    const bCeilRep = b.bucket === 'ceiling' && lastBucket === 'ceiling' ? 1 : 0;
    return aCeilRep - bCeilRep;
  });

  const chosen = pickOrder[0];
  phaseBucketCursor[phase] = (phaseBucketCursor[phase] || 0) + 1;
  const bKey = chosen.bucket;
  const roles = chosen.roles;
  let cursor = bucketCursor[bKey] || 0;
  let picked = roles[cursor % roles.length];
  cursor++;

  for (let g = 0; g < roles.length; g++) {
    const z = getRolePaceZone(picked);
    const sameRole = usedThisWeekRoles.has(picked);
    const sameZoneClash = isStrictZoneAvoid && usedThisWeekZones.has(z);
    const repeatLast = roles.length > 1 && picked === lastWeekdayQ;
    const tailRepeatFormat = isSpecTail && sameRole;
    if (roles.length > 1 && (sameRole || sameZoneClash || tailRepeatFormat || repeatLast)) {
      picked = roles[cursor % roles.length];
      cursor++;
    } else break;
  }
  bucketCursor[bKey] = cursor;
  return { role: picked, bucket: bKey, zone: getRolePaceZone(picked) };
}

export function getWeekendLongRunType(
  tier: number,
  phase: PhaseKey,
  late: boolean,
  isQualityLrWeek: boolean,
  isDeload: boolean,
  baseQualityLrIdx = 0
): string {
  if (phase === 'race') return 'race_day';
  if (phase === 'taper') return 'taper_medium_lr';
  if (isDeload || !isQualityLrWeek) return 'lr_pure';
  if (phase === 'base') {
    if (tier < 2) return 'lr_pure';
    return baseQualityLrIdx % 2 === 0 ? 'lr_steady' : 'lr_progression';
  }
  if (phase === 'build') {
    if (tier === 1) return late ? 'lr_progression' : 'lr_pure';
    return late ? 'lr_build_mp_bridge' : 'lr_build_subt';
  }
  if (phase === 'specific') return tier === 1 ? 'lr_specific_mp_light' : 'lr_specific_mp';
  return 'lr_pure';
}

export function getDynamicWarmupCooldown(mainPlusRestMin: number) {
  if (mainPlusRestMin <= 24) return { wu: 10, cd: 8 };
  if (mainPlusRestMin <= 40) return { wu: 12, cd: 8 };
  return { wu: 15, cd: 10 };
}

export function calcTripleCappedWork(
  tCap: number,
  kmCap: number,
  pctCap: number,
  paceSec: number,
  weekRefKm: number,
  restRatio: number,
  qCapMin: number,
  desiredMin: number | null = null
) {
  const maxByKm = (kmCap * paceSec) / 60;
  const maxByPct = (Math.max(15, weekRefKm) * pctCap * paceSec) / 60;
  const capW = Math.min(tCap, maxByKm, maxByPct);
  let w = desiredMin != null ? Math.min(desiredMin, capW) : capW;
  let rest = w * restRatio;
  let wc = getDynamicWarmupCooldown(w + rest);
  if (wc.wu + wc.cd + w + rest > qCapMin) {
    w = (qCapMin - wc.wu - wc.cd) / (1 + restRatio);
    rest = w * restRatio;
    wc = getDynamicWarmupCooldown(w + rest);
  }
  w = Math.max(10, Math.round(w));
  rest = Math.round(w * restRatio);
  wc = getDynamicWarmupCooldown(w + rest);
  if (wc.wu + wc.cd + w + rest > qCapMin) {
    w = Math.max(10, Math.floor((qCapMin - wc.wu - wc.cd) / (1 + restRatio)));
    rest = Math.round(w * restRatio);
  }
  return { workMin: w, restMin: rest, wu: wc.wu, cd: wc.cd, capMin: Math.max(10, Math.floor(capW)) };
}

export function splitExtensionFirst(
  W: number,
  dMin: number,
  dMax: number,
  progressP: number,
  step: number,
  nMin: number,
  nMax: number,
  prevState: { n: number; d: number; tot: number } | null = null,
  dCapFloor: number | null = null,
  anchorTot: number | null = null
) {
  const rawCap = dMin + Math.max(0, Math.min(1, progressP)) * (dMax - dMin);
  const dCap = dCapFloor != null ? Math.max(dCapFloor, rawCap) : rawCap;
  const dVals: number[] = [];
  for (let cur = dMin; cur <= dMax + 0.001; cur += step) {
    if (cur <= dCap + 0.001) dVals.push(cur);
  }
  if (!dVals.length) dVals.push(dMin);

  const effW = anchorTot && !prevState ? Math.max(W, Math.round(anchorTot * 0.92)) : W;
  const candidates: Array<{ score: number; n: number; d: number; tot: number }> = [];
  for (const d of dVals) {
    for (let N = nMin; N <= nMax; N++) {
      const tot = N * d;
      if (prevState) {
        const { n: pN, d: pd, tot: ptot } = prevState;
        if (tot > Math.max(ptot * 1.25, ptot + 5)) continue;
        if (d < pd - 2) continue;
        if (N < pN && tot < ptot * 0.92 && d < pd + 2) continue;
        if (tot < ptot * 0.88) continue;
      }
      candidates.push({ score: Math.abs(tot - effW) + N * 1.5, n: N, d, tot });
    }
  }
  if (!candidates.length) {
    if (prevState) return { ...prevState };
    const fallbackN = Math.max(nMin, Math.min(nMax, Math.ceil(effW / dCap)));
    const fallbackD = Math.max(dMin, Math.min(dMax, Math.round(effW / fallbackN / step) * step));
    return { n: fallbackN, d: fallbackD, tot: fallbackN * fallbackD };
  }
  candidates.sort((a, b) => a.score - b.score || a.n - b.n || b.d - a.d);
  return { n: candidates[0].n, d: candidates[0].d, tot: candidates[0].tot };
}

export function splitTimeGatedVO2(
  targetKm: number,
  vo2Sec: number,
  mode: '400' | 'long' = 'long',
  weekRefKm = 50,
  qCapMin = 90
) {
  const sciKmCap = Math.min(5.0, Math.max(1.6, weekRefKm * 0.08));
  const effTargetKm = Math.min(targetKm, sciKmCap);
  const cands =
    mode === '400'
      ? [{ m: 400, restR: 1.0 }]
      : [
          { m: 1000, restR: 0.8 },
          { m: 800, restR: 0.85 },
          { m: 600, restR: 0.9 },
          { m: 400, restR: 1.0 },
        ];

  let chosen: { m: number; restR: number; repSec: number; isTimeBased: boolean } | null = null;
  for (const c of cands) {
    const repSec = vo2Sec * (c.m / 1000);
    if (repSec <= 300 && (3 * c.m) / 1000 <= sciKmCap + 0.001) {
      chosen = { ...c, repSec, isTimeBased: false };
      break;
    }
  }
  if (!chosen) {
    const repSec = mode === '400' ? 90 : 150;
    const estM = Math.max(250, Math.round((repSec / vo2Sec) * 1000));
    chosen = { m: estM, restR: mode === '400' ? 1.0 : 0.9, repSec, isTimeBased: true };
  }

  const maxByCap = Math.floor((sciKmCap * 1000) / chosen.m);
  let reps = Math.max(3, Math.min(maxByCap, Math.round((effTargetKm * 1000) / chosen.m)));
  if (reps > maxByCap) reps = Math.max(2, maxByCap);

  while (reps > 2) {
    const wMin = (reps * chosen.repSec) / 60;
    const rMin = ((reps - 1) * chosen.repSec * chosen.restR) / 60;
    const wc = getDynamicWarmupCooldown(wMin + rMin);
    if (wMin <= 22 && wc.wu + wc.cd + wMin + rMin <= qCapMin && (reps * chosen.m) / 1000 <= sciKmCap + 0.001) {
      break;
    }
    reps--;
  }

  const repMin = chosen.repSec / 60;
  const restMin = +Math.max(1.0, Math.min(3.5, (chosen.repSec * chosen.restR) / 60)).toFixed(1);
  const setCap = chosen.m <= 400 ? 8 : 6;
  const sets = reps > setCap ? [Math.ceil(reps / 2), Math.floor(reps / 2)] : [reps];
  const unitLabel = chosen.isTimeBased ? `${Math.round((chosen.repSec / 60) * 10) / 10} 分鐘 @ VO2max` : `${chosen.m}m @ VO2max`;
  const restLabel = `${restMin} 分鐘慢跑恢復（跑休 1:${chosen.restR.toFixed(2)}）`;

  return {
    isTimeBased: chosen.isTimeBased,
    distM: chosen.m,
    sets,
    totalReps: reps,
    unitLabel,
    restLabel,
    repMin,
    restMin,
    setBreakMin: 3,
  };
}

export function splitAlternationsCoupling(
  T_target: number,
  prevState: { g: number; n: number; df: number; dr: number; tot: number; fast: number } | null = null,
  minGearIdx = 0,
  maxN = 8,
  isDeload = false
) {
  let allowedGears: number[] = [];
  if (!prevState || isDeload) {
    allowedGears =
      minGearIdx > 0
        ? [minGearIdx, Math.min(ALT_GEARS.length - 1, minGearIdx + 1)]
        : T_target >= 30
          ? [0, 1]
          : [0];
  } else {
    const baseG = Math.max(minGearIdx, prevState.g);
    allowedGears = [baseG];
    if (baseG + 1 < ALT_GEARS.length) allowedGears.push(baseG + 1);
  }

  const nFloor = isDeload ? 3 : 4;
  const candidates: Array<{ score: number; g: number; n: number; df: number; dr: number; tot: number; fast: number }> = [];
  for (const g of allowedGears) {
    const [df, dr] = ALT_GEARS[g];
    const cycle = df + dr;
    for (let N = nFloor; N <= maxN; N++) {
      const tot = N * cycle;
      const fast = N * df;
      if (prevState && !isDeload && g >= prevState.g) {
        if (tot > Math.max(prevState.tot * 1.18, prevState.tot + 5)) continue;
        if (fast > Math.max(prevState.fast * 1.22, prevState.fast + 4)) continue;
        if (tot < prevState.tot * (g > prevState.g ? 0.9 : 0.98)) continue;
        if (fast < prevState.fast) continue;
      }
      const err = Math.abs(tot - T_target);
      const gearBonus = prevState && !isDeload && g > prevState.g && prevState.n >= maxN ? -2.0 : 0;
      const crowdPen = N >= maxN ? 1.5 : 0;
      candidates.push({ score: err + crowdPen + gearBonus, g, n: N, df, dr, tot, fast });
    }
  }
  if (!candidates.length) {
    const g = allowedGears[0];
    const [df, dr] = ALT_GEARS[g];
    const capByPrev = prevState && !isDeload ? Math.max(nFloor, Math.floor(Math.max(prevState.fast * 1.25, prevState.fast + 4) / df)) : maxN;
    const effFloor = prevState && !isDeload ? Math.min(nFloor, capByPrev) : nFloor;
    const N = Math.max(effFloor, Math.min(maxN, capByPrev, Math.round(T_target / (df + dr))));
    return { g, n: N, df, dr, tot: N * (df + dr), fast: N * df };
  }
  candidates.sort((a, b) => a.score - b.score);
  const b = candidates[0];
  return { g: b.g, n: b.n, df: b.df, dr: b.dr, tot: b.tot, fast: b.fast };
}

export function calcStepsExactKm(steps: WorkoutStep[], fallbackPaceSec: number): number {
  let km = 0;
  const parsePart = (txt: string | undefined, pSec: number) => {
    const s = String(txt || '');
    const mKm = /([\d.]+)\s*km/i.exec(s);
    if (mKm) return parseFloat(mKm[1]);
    const mMin = /([\d.]+)\s*分鐘/.exec(s);
    if (mMin) return (parseFloat(mMin[1]) * 60) / pSec;
    const mSec = /([\d.]+)\s*秒/.exec(s);
    if (mSec) return parseFloat(mSec[1]) / pSec;
    const mM = /(\d+)\s*m\b/i.exec(s);
    if (mM) return parseFloat(mM[1]) / 1000;
    return 0;
  };
  (steps || []).forEach((st) => {
    const p = st.paceSec || fallbackPaceSec || 390;
    if (st.repeat) {
      const wKm = parsePart(st.workDur, p);
      const rPace = st.restPaceSec || p + 65;
      const rKm = parsePart(st.restDur, rPace) || (1.5 * 60) / rPace;
      km += st.repeat * (wKm + rKm);
    } else {
      km += parsePart(st.duration || st.label, p);
    }
  });
  return +km.toFixed(1);
}

export function calcStepsExactMin(steps: WorkoutStep[], fallbackPaceSec: number): number {
  let min = 0;
  const parsePartMin = (txt: string | undefined, pSec: number) => {
    const s = String(txt || '');
    const mMin = /([\d.]+)\s*分鐘/.exec(s);
    if (mMin) return parseFloat(mMin[1]);
    const mSec = /([\d.]+)\s*秒/.exec(s);
    if (mSec) return parseFloat(mSec[1]) / 60;
    const mKm = /([\d.]+)\s*km/i.exec(s);
    if (mKm) return (parseFloat(mKm[1]) * pSec) / 60;
    const mM = /(\d+)\s*m\b/i.exec(s);
    if (mM) return ((parseFloat(mM[1]) / 1000) * pSec) / 60;
    return 0;
  };
  (steps || []).forEach((st) => {
    const p = st.paceSec || fallbackPaceSec || 390;
    if (st.repeat) {
      const wMin = parsePartMin(st.workDur, p);
      const rPace = st.restPaceSec || p + 65;
      const rMin = parsePartMin(st.restDur, rPace) || 1.5;
      min += st.repeat * (wMin + rMin);
    } else {
      min += parsePartMin(st.duration || st.label, p);
    }
  });
  return Math.round(min);
}

export function getWorkoutQualityWorkMin(wo: Partial<WorkoutItem> | null | undefined): number {
  if (!wo || wo.type === 'easy' || wo.type === 'race') return 0;
  if (typeof wo.qualityWorkMin === 'number') return wo.qualityWorkMin;
  if (wo.type === 'quality') return Math.max(0, (wo.durationMin || 0) - 22);
  return 0;
}

/** 計算單堂課表中真正高強度（閾值 T / VO2max，paceSec <= tSec + 3）的作業分鐘數，不含 MP / Sub-T */
export function getWorkoutHighIntensityMin(
  wo: Partial<WorkoutItem> | null | undefined,
  paces: Pick<PlanPaceSet, 'tSec'>
): number {
  if (!wo || wo.type === 'easy' || wo.type === 'race') return 0;
  const hiCeil = paces.tSec + 3;
  const parseMin = (s: string | undefined, pSec: number): number => {
    if (!s) return 0;
    const mMin = /(\d+(?:\.\d+)?)\s*分鐘/.exec(s);
    if (mMin) return parseFloat(mMin[1]);
    const mSec = /(\d+(?:\.\d+)?)\s*秒/.exec(s);
    if (mSec) return parseFloat(mSec[1]) / 60;
    const mKm = /([\d.]+)\s*km/i.exec(s);
    if (mKm) return (parseFloat(mKm[1]) * pSec) / 60;
    const mM = /(\d+)\s*m\b/i.exec(s);
    if (mM) return ((parseFloat(mM[1]) / 1000) * pSec) / 60;
    return 0;
  };
  if (Array.isArray(wo.steps) && wo.steps.length) {
    let hi = 0;
    for (const st of wo.steps) {
      if (st.kind === 'warmup' || st.kind === 'cooldown' || st.kind === 'strides') continue;
      const p = st.paceSec || wo.paceSec || 999;
      if (p > hiCeil) continue;
      if (st.repeat) {
        hi += st.repeat * parseMin(st.workDur, p);
      } else {
        hi += parseMin(st.duration || st.label, p);
      }
    }
    return Math.round(hi);
  }
  if ((wo.paceSec || 999) <= hiCeil) return getWorkoutQualityWorkMin(wo);
  return 0;
}

export type EasyPacePresetKey = 'unknown' | 'relaxed' | 'moderate' | 'fast';

export const EASY_PACE_PRESETS: Array<{
  key: EasyPacePresetKey;
  label: string;
  z2: string;
}> = [
  { key: 'unknown', label: '尚未填寫（保守估算）', z2: '' },
  { key: 'relaxed', label: '偏輕鬆（6:45/km 以上）', z2: '7:00' },
  { key: 'moderate', label: '中等（5:50–6:45/km）', z2: '6:15' },
  { key: 'fast', label: '偏快（5:50/km 以內）', z2: '5:30' },
];

export function hasRealPaceData(paces?: Partial<PaceZones> | null): boolean {
  if (!paces) return false;
  const hasAny = Boolean((paces.z2 && paces.z2.trim()) || (paces.t && paces.t.trim()));
  if (!hasAny) return false;
  const src = String(paces.source || '').trim();
  if (src === '尚未同步' || src === '初始估算') return false;
  return true;
}

export function inferEasyPacePresetKey(paces?: Partial<PaceZones> | null): EasyPacePresetKey {
  if (!paces || paces.source !== '初始估算') return 'unknown';
  const match = EASY_PACE_PRESETS.find((p) => p.key !== 'unknown' && p.z2 === paces.z2);
  return match ? match.key : 'unknown';
}

export function applyEasyPacePreset(key: EasyPacePresetKey): PaceZones {
  const preset = EASY_PACE_PRESETS.find((p) => p.key === key) || EASY_PACE_PRESETS[0];
  if (!preset.z2) {
    return { z2: '', t: '', v: '', source: '尚未同步' };
  }
  return { z2: preset.z2, t: '', v: '', source: '初始估算' };
}

/**
 * 長跑隔天恢復跑階梯式上限（依當週目標跑量與訓練階段）：
 * - 減量／賽前減量：≤ 35 分
 * - B 級賽事後品質鎖定：≤ 45 分
 * - 中低週量（< 60 km）：≤ 45 分（Barnett 2006 / Dupuy 2018：純主動恢復，保護肝醣回補）
 * - 中高週量（60–84 km）：≤ 60 分（對齊 Pfitzinger 55 / Hansons / Daniels）
 * - 高週量後期（≥ 85 km）：≤ 75 分（對齊 Pfitzinger 70–85 / Kotcha 低強度有氧維持）
 */
export function getRecoveryDurCapMin(
  weekRefKm: number,
  opts: { isDeload?: boolean; isTaper?: boolean; isPostRaceLock?: boolean } = {}
): number {
  if (opts.isDeload || opts.isTaper) return 35;
  if (opts.isPostRaceLock) return 45;
  if (weekRefKm >= 85) return 75;
  if (weekRefKm >= 60) return 60;
  return 45;
}

export interface CapacityIssue {
  code: 'mileage_over_cap' | 'mileage_under_min' | 'long_run_over_cap' | 'long_run_over_share' | 'long_run_under_min';
  message: string;
}

export interface CapacityEvalResult {
  ok: boolean;
  daysCount: number;
  minInitKm: number;
  maxSafeInitKm: number;
  maxWeeklyKmByTime: number;
  recoveryCapMin: number;
  hasRecoverySlot: boolean;
  lrShareCap: number;
  hardLrCap: number;
  maxInitLrByShare: number;
  maxSafeInitLr: number;
  effectiveLrCapMin: number;
  lrKmCap: number;
  qCapMin: number;
  lowBaseGap: boolean;
  hasRealPace: boolean;
  blockers: CapacityIssue[];
  suggestedAddDayTemplate: WeekTemplateRole[] | null;
}

export function suggestAddOneDayTemplate(template: WeekTemplateRole[]): WeekTemplateRole[] | null {
  if (!Array.isArray(template) || template.length !== 7) return null;
  const restIndices = template.map((r, i) => (r === 'rest' ? i : -1)).filter((i) => i >= 0);
  if (!restIndices.length) return null;
  const hardIndices = template
    .map((r, i) => (r === 'long' || r === 'quality1' || r === 'quality2' ? i : -1))
    .filter((i) => i >= 0);
  const longIdx = template.indexOf('long');
  // 優先補在離品質／長跑最遠的休息日，並避開長跑隔天（留給真正恢復）
  const bestRest = [...restIndices].sort((a, b) => {
    const aAfterLong = longIdx >= 0 && a === (longIdx + 1) % 7 ? 1 : 0;
    const bAfterLong = longIdx >= 0 && b === (longIdx + 1) % 7 ? 1 : 0;
    if (aAfterLong !== bAfterLong) return aAfterLong - bAfterLong;
    const aMinGap = hardIndices.length ? Math.min(...hardIndices.map((h) => getCircularDayGap(a, h))) : 3;
    const bMinGap = hardIndices.length ? Math.min(...hardIndices.map((h) => getCircularDayGap(b, h))) : 3;
    return bMinGap - aMinGap;
  })[0];
  const next = [...template];
  next[bestRest] = 'easy';
  return next;
}

export function evaluatePlanCapacity(args: {
  raceType: RaceType;
  intensity: IntensityLevel;
  weekTemplate: WeekTemplateRole[];
  initMileage: number;
  initLongRun: number;
  paces: Pick<PlanPaceSet, 'easySec' | 'mpSec' | 'recSec'>;
  hasRealPace: boolean;
}): CapacityEvalResult {
  const { raceType, intensity, weekTemplate, initMileage, initLongRun, paces, hasRealPace } = args;
  const isHM = raceType === 'HM';
  const tpl = Array.isArray(weekTemplate) && weekTemplate.length === 7 ? weekTemplate : [];
  const monSlots = tpl.map((r, i) => (r !== 'rest' ? i : -1)).filter((i) => i >= 0);
  const daysCount = Math.max(1, monSlots.length);
  const tplLongSlot = tpl.indexOf('long') >= 0 ? tpl.indexOf('long') : monSlots[monSlots.length - 1] ?? 6;
  const nextAfterLong = (tplLongSlot + 1) % 7;
  const hasRecoverySlot = daysCount >= 4 && monSlots.includes(nextAfterLong) && tpl[nextAfterLong] === 'easy';

  const baseIp = getIntensityParams(intensity);
  const minSafeInitKm = isHM ? (daysCount <= 2 ? 12 : 18) : daysCount <= 2 ? 22 : 28;
  const minSafeInitLr = isHM ? 8 : 12;
  const lowBaseGap = initMileage < minSafeInitKm || initLongRun < minSafeInitLr || (!isHM && daysCount <= 2);
  const ip: IntensityParams = lowBaseGap
    ? {
        ...baseIp,
        slope: Math.min(baseIp.slope, 1.05),
        lrStep: Math.min(baseIp.lrStep, 1.4),
        deloadCycle: Math.min(baseIp.deloadCycle, 3),
      }
    : baseIp;

  const effectiveLrCapMin = isHM ? ip.longCapMinHM : ip.longCapMinFM;
  const lrKmCap = isHM ? ip.longKmCapHM : ip.longKmCapFM;
  const lrShareCap = LR_SHARE_CAPS_BY_DAYS[daysCount] || 0.4;
  const hardLrCap = +Math.min(lrKmCap, (effectiveLrCapMin * 60) / paces.easySec).toFixed(1);
  const qRepPaceSec = Math.round(paces.easySec * 0.4 + paces.mpSec * 0.6);
  const lrRepPaceSec = Math.round(paces.easySec * 0.7 + paces.mpSec * 0.3);

  const computeCapForRecMin = (recCapMin: number): number => {
    let otherMax = 0;
    if (monSlots.length) {
      monSlots.forEach((s) => {
        const r = tpl[s];
        if (r === 'long') return;
        if (r === 'quality1' || r === 'quality2') {
          otherMax += (ip.qCapMin * 0.85 * 60) / qRepPaceSec;
        } else if (hasRecoverySlot && s === nextAfterLong) {
          otherMax += (recCapMin * 60) / paces.recSec;
        } else {
          otherMax += (ip.easyMaxMin * 60) / paces.easySec;
        }
      });
    } else {
      otherMax = Math.max(0, daysCount - 1) * ((ip.easyMaxMin * 60) / paces.easySec);
    }
    const lrShareMax = otherMax * (lrShareCap / Math.max(0.1, 1 - lrShareCap));
    const lrTimeMax = (effectiveLrCapMin * 60) / lrRepPaceSec;
    const maxLr = Math.min(lrKmCap, lrTimeMax, lrShareMax);
    return +(otherMax + maxLr).toFixed(1);
  };

  const km45 = computeCapForRecMin(45);
  const km60 = computeCapForRecMin(60);
  const km75 = computeCapForRecMin(75);
  let recoveryCapMin = 45;
  let maxWeeklyKmByTime = km45;
  if (km75 >= 85) {
    recoveryCapMin = 75;
    maxWeeklyKmByTime = km75;
  } else if (km60 >= 60) {
    recoveryCapMin = 60;
    maxWeeklyKmByTime = km60;
  }

  const minInitKm = daysCount * 4;
  const maxSafeInitKm = Math.max(minInitKm, Math.round(maxWeeklyKmByTime));
  const maxInitLrByShare = Math.max(8, Math.floor(initMileage * (lrShareCap + 0.05) + 0.001));
  const maxSafeInitLr = Math.max(6, Math.min(Math.floor(hardLrCap), maxInitLrByShare));

  const blockers: CapacityIssue[] = [];
  if (initMileage < minInitKm) {
    blockers.push({
      code: 'mileage_under_min',
      message: `每週 ${daysCount} 天至少建議 ${minInitKm} km/週起跳（目前填 ${initMileage} km）。`,
    });
  }
  if (initMileage > maxSafeInitKm) {
    blockers.push({
      code: 'mileage_over_cap',
      message: `以每週 ${daysCount} 天與目前配速／強度（長跑 ≤${effectiveLrCapMin} 分、恢復跑 ≤${recoveryCapMin} 分），安全週量上限約 ${maxSafeInitKm} km，高於你的設定 ${initMileage} km。`,
    });
  }
  if (initLongRun < 6) {
    blockers.push({
      code: 'long_run_under_min',
      message: `目前最長單次跑量至少需 6 km（目前填 ${initLongRun} km）。`,
    });
  }
  if (initLongRun > Math.ceil(hardLrCap)) {
    blockers.push({
      code: 'long_run_over_cap',
      message: `依目前配速與${isHM ? '半馬' : '全馬'}單次時間上限（≤${effectiveLrCapMin} 分／${lrKmCap} km），最長單次上限約 ${Math.floor(hardLrCap)} km（目前填 ${initLongRun} km）。`,
    });
  } else if (initMileage >= minInitKm && initLongRun > maxInitLrByShare) {
    blockers.push({
      code: 'long_run_over_share',
      message: `每週 ${daysCount} 天時，最長單次建議不超過起始週量的 ${Math.round((lrShareCap + 0.05) * 100)}%（目前週量 ${initMileage} km 下建議 ≤ ${maxInitLrByShare} km）。`,
    });
  }

  return {
    ok: blockers.length === 0,
    daysCount,
    minInitKm,
    maxSafeInitKm,
    maxWeeklyKmByTime,
    recoveryCapMin,
    hasRecoverySlot,
    lrShareCap,
    hardLrCap,
    maxInitLrByShare,
    maxSafeInitLr,
    effectiveLrCapMin,
    lrKmCap,
    qCapMin: ip.qCapMin,
    lowBaseGap,
    hasRealPace,
    blockers,
    suggestedAddDayTemplate: suggestAddOneDayTemplate(tpl),
  };
}

export function getBRaceLockDays(bRaceDist: string | number | undefined): number {
  const d = Number(bRaceDist) || 21.1;
  if (d <= 10.5) return 4;
  if (d <= 25) return 6;
  return 14;
}

/** 穩定的課表外部 ID（修掉舊版用 w0_q0 導致改課後 Intervals.icu 對應錯亂的問題） */
export function makeStableWorkoutUid(date: string, role?: string, fallbackId?: string): string {
  const cleanRole = String(role || 'run').replace(/[^a-z0-9_]/gi, '_');
  if (date) return `${date}_${cleanRole}`;
  return String(fallbackId || `wo_${Date.now()}`);
}

export function assignStableWorkoutUids(weeks: TrainingWeek[]) {
  for (const w of weeks || []) {
    for (const wo of w.workouts || []) {
      if (!wo.uid) wo.uid = makeStableWorkoutUid(wo.date, wo.role || wo.type, wo.id);
    }
  }
}

export function recomputeWeekLedgers(w: TrainingWeek, raceType: RaceType = 'FM') {
  if (!w || !Array.isArray(w.workouts)) return;
  const hasRace = w.workouts.some((x) => x.type === 'race');
  const plannedSum = w.workouts.reduce((s, x) => s + (x.type === 'race' ? 0 : Number(x.distKm) || 0), 0);
  const actualSum = w.workouts.reduce((s, x) => s + (x.realActivity ? Number(x.realActivity.distKm) || 0 : 0), 0);
  const plannedMin = w.workouts.reduce((s, x) => s + (Number(x.durationMin) || 0), 0);
  w.plannedKm = hasRace ? Math.round(plannedSum + (raceType === 'HM' ? 21.1 : 42.2)) : Math.round(plannedSum);
  w.plannedMin = plannedMin;
  w.totalKm = w.plannedKm;
  w.totalMin = plannedMin;
  w.actualKm = +actualSum.toFixed(1);
}

export function enforceWeekly8020Guardrail(workouts: WorkoutItem[], paces: PlanPaceSet, phase: PhaseKey = 'build') {
  if (!Array.isArray(workouts) || workouts.length < 2) return;
  const isLowFreq = workouts.length <= 3;
  // 週期化金字塔 TID（Filipas 2022 / Kenneally & Casado 2018）：
  // - 2–3 天低頻率：堂數邏輯，總品質 ≤ 32%，真高強度（T/VO2）≤ 15%
  // - 4+ 天基礎／建構／減量：金字塔型，總品質 ≤ 24.8%（Z1 ≥ 75%），真高強度 ≤ 10%
  // - 4+ 天專項期（馬配／半馬專項）：專項金字塔，總品質 ≤ 28%（容許更多 MP/Sub-T Z2），真高強度 ≤ 10%
  const isSpecific = phase === 'specific';
  const hiLimit = isLowFreq ? 0.15 : 0.1;
  const hiTarget = isLowFreq ? 0.14 : 0.09;
  const totalLimit = isLowFreq ? 0.32 : isSpecific ? 0.28 : 0.248;
  const totalTarget = isLowFreq ? 0.3 : isSpecific ? 0.265 : 0.235;

  const calcStats = () => {
    const totMin = workouts.reduce((s, x) => s + (x.durationMin || 0), 0) || 1;
    const qMin = workouts.reduce((s, x) => s + getWorkoutQualityWorkMin(x), 0);
    const hiMin = workouts.reduce((s, x) => s + getWorkoutHighIntensityMin(x, paces), 0);
    return { qMin, hiMin, totMin, pct: qMin / totMin, hiPct: hiMin / totMin };
  };
  let cur = calcStats();
  if (cur.pct <= totalLimit && cur.hiPct <= hiLimit) return;

  const trimQualityWorkInWo = (wo: WorkoutItem, targetQ: number, minBlockMin: number): boolean => {
    const oldQ = getWorkoutQualityWorkMin(wo);
    if (targetQ >= oldQ || !Array.isArray(wo.steps)) return false;
    const ratio = targetQ / Math.max(1, oldQ);
    let adjusted = false;
    let newQ = 0;

    wo.steps.forEach((st) => {
      if (st.kind === 'interval' && st.repeat && st.repeat >= 2) {
        const minM = /(\d+(?:\.\d+)?)\s*分鐘/.exec(st.workDur || '');
        const repMin = minM ? Number(minM[1]) : 0;
        let nextR = st.repeat;
        if (st.repeat >= 3) {
          nextR = Math.max(2, Math.floor(st.repeat * ratio));
          if (nextR < st.repeat) {
            st.repeat = nextR;
            adjusted = true;
          }
        }
        if (repMin > 0) {
          const curTotal = nextR * repMin;
          const desiredRepMin = Math.max(minBlockMin, Math.floor((curTotal * ratio) / nextR));
          if (desiredRepMin < repMin) {
            st.workDur = (st.workDur || '').replace(/(\d+(?:\.\d+)?)\s*分鐘/, `${desiredRepMin} 分鐘`);
            adjusted = true;
            newQ += nextR * desiredRepMin;
          } else {
            newQ += curTotal;
          }
        }
      } else if (st.kind === 'main' && st.duration) {
        const minM = /(\d+(?:\.\d+)?)\s*分鐘/.exec(st.duration);
        const kmM = /([\d.]+)\s*km/i.exec(st.duration);
        if (minM) {
          const origMin = Number(minM[1]);
          const nextMin = Math.max(minBlockMin, Math.floor(origMin * ratio));
          if (nextMin < origMin) {
            st.duration = st.duration.replace(/(\d+(?:\.\d+)?)\s*分鐘/, `${nextMin} 分鐘`);
            adjusted = true;
            newQ += nextMin;
          } else {
            newQ += origMin;
          }
        } else if (kmM) {
          const origKm = Number(kmM[1]);
          const pSec = st.paceSec || wo.paceSec || paces.mpSec;
          const minKm = Math.max(1.5, +((minBlockMin * 60) / pSec).toFixed(1));
          const nextKm = Math.max(minKm, +(origKm * ratio).toFixed(1));
          if (nextKm < origKm) {
            st.duration = st.duration.replace(/[\d.]+\s*km/i, `${nextKm} km`);
            adjusted = true;
            newQ += Math.round((nextKm * pSec) / 60);
          } else {
            newQ += Math.round((origKm * pSec) / 60);
          }
        }
      }
    });

    if (adjusted) {
      wo.qualityWorkMin = Math.max(0, newQ > 0 ? newQ : targetQ);
      wo.distKm = calcStepsExactKm(wo.steps, wo.paceSec || paces.mpSec);
      wo.durationMin = calcStepsExactMin(wo.steps, wo.paceSec || paces.mpSec);
    }
    return adjusted;
  };

  // Iterative pass:
  // Phase 1: strictly cap true high-intensity (T/VO2max) <= 20% for all frequencies
  // Phase 2: cap total quality incl. MP/Sub-T <= 25% (4+ days/wk) or <= 32% (2-3 days/wk pyramidal)
  for (let iter = 0; iter < 6; iter++) {
    cur = calcStats();
    if (cur.hiPct <= hiLimit && cur.pct <= totalLimit) break;
    let changedAny = false;

    if (cur.hiPct > hiLimit) {
      const hiList = workouts
        .filter((x) => getWorkoutHighIntensityMin(x, paces) > 0)
        .sort((a, b) => (a.priorityLabel === '次品質' ? -1 : 1));
      for (const wo of hiList) {
        cur = calcStats();
        if (cur.hiPct <= hiTarget) break;
        const oldQ = getWorkoutQualityWorkMin(wo);
        const exactCut = Math.ceil((cur.hiMin - hiTarget * cur.totMin) / (1 - hiTarget));
        if (exactCut <= 0) break;
        const targetQ = Math.max(8, oldQ - exactCut);
        if (trimQualityWorkInWo(wo, targetQ, 4)) changedAny = true;
      }
    }

    cur = calcStats();
    if (cur.pct > totalLimit) {
      const qList = workouts
        .filter((x) => x.type === 'quality' && getWorkoutQualityWorkMin(x) > 0)
        .sort((a, b) => getWorkoutQualityWorkMin(b) - getWorkoutQualityWorkMin(a));
      for (const qWo of qList) {
        cur = calcStats();
        if (cur.pct <= totalTarget) break;
        const oldQ = getWorkoutQualityWorkMin(qWo);
        const exactCut = Math.ceil((cur.qMin - totalTarget * cur.totMin) / (1 - totalTarget));
        if (exactCut <= 0) break;
        const targetQ = Math.max(8, oldQ - exactCut);
        if (trimQualityWorkInWo(qWo, targetQ, 4)) changedAny = true;
      }
    }

    cur = calcStats();
    if (cur.pct > totalLimit) {
      const lrList = workouts.filter((x) => x.type === 'long' && getWorkoutQualityWorkMin(x) > 0);
      for (const lrWo of lrList) {
        cur = calcStats();
        if (cur.pct <= totalTarget) break;
        const oldQ = getWorkoutQualityWorkMin(lrWo);
        const exactCut = Math.ceil((cur.qMin - totalTarget * cur.totMin) / (1 - totalTarget));
        if (exactCut <= 0) break;
        const targetQ = Math.max(8, oldQ - exactCut);
        const trimmed = trimQualityWorkInWo(lrWo, targetQ, 4);
        if (trimmed) {
          changedAny = true;
        } else if (workouts.length <= 2 && lrWo.steps) {
          const easyDurKm = lrWo.distKm;
          lrWo.title = '核心長跑：純有氧穩態';
          lrWo.paceSec = paces.easySec;
          lrWo.qualityWorkMin = 0;
          lrWo.steps = [{ kind: 'main', duration: `${easyDurKm.toFixed(1)} km`, paceSec: paces.easySec, note: '穩定心率不漂移（控制週強度比例，避免低頻率過載）' }];
          lrWo.distKm = calcStepsExactKm(lrWo.steps, paces.easySec);
          lrWo.durationMin = calcStepsExactMin(lrWo.steps, paces.easySec);
          changedAny = true;
        }
      }
    }

    if (!changedAny) break;
  }
}

/**
 * 漸進跑等距階梯配速產生器：
 * 直接錨定跑者真實的 (mpSec, easySec) 區間做線性等分，避免固定 % MP 在不同 E–MP 寬度下
 * 遭 easySec 硬截斷而產生「前段只差 2–3 秒、末段突然暴衝 15–20 秒」的不均勻速差。
 */
export function buildProgressionStepPaces(
  paces: Pick<PlanPaceSet, 'mpSec' | 'easySec'>,
  segments: number,
  isBaseProg: boolean
): { stepPaces: number[]; pcts: number[] } {
  const n = Math.max(2, Math.round(segments));
  const gaps = n - 1;
  const span = Math.max(12, paces.easySec - paces.mpSec);
  const endOffset = isBaseProg ? Math.max(n === 4 ? 6 : 8, Math.min(10, Math.round(span * 0.2))) : 0;
  const endSec = paces.mpSec + endOffset;
  const startMargin = Math.max(5, Math.min(8, Math.round(span * 0.16)));
  const maxStep = n === 4 ? 12 : 14;
  const minStep = 4;
  const rawStartSec = Math.max(endSec + minStep * gaps, paces.easySec - startMargin);
  const startSec = Math.min(rawStartSec, endSec + maxStep * gaps);
  const clampedStart = Math.max(endSec + gaps, Math.min(paces.easySec - 2, startSec));

  const stepPaces = Array.from({ length: n }, (_, i) =>
    Math.round(clampedStart - ((clampedStart - endSec) * i) / gaps)
  );
  const pcts = stepPaces.map((pSec) => Math.round((paces.mpSec / pSec) * 100));
  return { stepPaces, pcts };
}

export interface BuildWorkoutArgs {
  id: string;
  date: string;
  dayLabel: string;
  role: string;
  phase: PhaseKey;
  tier: number;
  paces: PlanPaceSet;
  targetKm: number;
  extIdx: number;
  scaleFactor: number;
  st: Pick<AppState, 'intensity' | 'bRace' | 'bRaceDist' | 'raceName' | 'raceType'>;
  ip: IntensityParams;
  isBRace?: boolean;
  easyMinMin?: number;
  easyMaxMin?: number;
  qCapMin?: number;
  lrCapMin?: number;
  lrKmCap?: number;
  weekRefKm?: number;
  daysCount?: number;
  isDeload?: boolean;
  isSoftReturn?: boolean;
  isTaper?: boolean;
  allowStrides?: boolean;
  progressP?: number;
  splitMemory?: SplitMemory | null;
  weeksToRace?: number;
}

export function buildWorkoutItem(args: BuildWorkoutArgs): WorkoutItem {
  const {
    id,
    date,
    dayLabel,
    role,
    phase,
    tier,
    paces,
    targetKm,
    extIdx,
    scaleFactor,
    st,
    ip,
    isBRace = false,
    easyMinMin = 30,
    easyMaxMin = 75,
    qCapMin = 90,
    lrCapMin = 160,
    lrKmCap = 32,
    weekRefKm = 50,
    daysCount = 4,
    isDeload = false,
    isSoftReturn = false,
    isTaper = false,
    allowStrides = true,
    progressP = 0.5,
    splitMemory = null,
    weeksToRace = 99,
  } = args;

  const pSpec = ip || getIntensityParams(st.intensity);
  const stridesCount = tier === 1 ? 4 : tier === 2 ? 5 : 6;
  const kmFromMin = (min: number, sec: number) => +((min * 60) / sec).toFixed(1);
  const minFromKm = (km: number, sec: number) => Math.round((km * sec) / 60);
  const sc = Math.max(0.6, Math.min(1.22, scaleFactor || 1.0));
  const mem: SplitMemory = splitMemory || {};
  const uid = makeStableWorkoutUid(date, isBRace ? 'b_race' : role, id);

  if (isBRace) {
    const bDist = Number(st.bRaceDist) || 21.1;
    const dur = minFromKm(bDist, paces.mpSec);
    return {
      id,
      uid,
      date,
      day: dayLabel,
      role: 'b_race',
      title: `B 級賽事：${st.bRace || '以賽代練'}`,
      type: 'b-race',
      durationMin: dur,
      distKm: bDist,
      qualityWorkMin: Math.round(dur * 0.8),
      pace: fmtPace(paces.mpSec),
      paceSec: paces.mpSec,
      elevM: 25,
      priority: true,
      completed: false,
      lead: '檢視比賽配速與補給節奏，切忌拼到力竭；隔天強制休跑。',
      steps: [
        { kind: 'warmup', label: '12 分鐘暖身', paceSec: paces.easySec },
        { kind: 'main', duration: `${bDist} km`, paceSec: paces.mpSec, note: '穩定巡航，練習補給節奏' },
        { kind: 'cooldown', label: '8 分鐘收操', paceSec: paces.recSec },
      ],
    };
  }

  if (role === 'race_day') {
    const dist = st.raceType === 'HM' ? 21.1 : 42.2;
    const pSec = paces.goalMpSec || paces.mpSec;
    const dur = minFromKm(dist, pSec);
    return {
      id,
      uid,
      date,
      day: dayLabel,
      role: 'race_day',
      title: `${st.raceName || (st.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松')} 比賽日`,
      type: 'race',
      durationMin: dur,
      distKm: dist,
      qualityWorkMin: 0,
      pace: fmtPace(pSec),
      paceSec: pSec,
      elevM: 45,
      priority: true,
      completed: false,
      lead: '前半段嚴守目標配速不搶快，規律補給，享受完賽！',
      steps: [{ kind: 'main', duration: `${dist} km`, paceSec: pSec, note: '每 25–35 分鐘規律補水、補鈉與能量膠' }],
    };
  }

  if (role === 'recovery' || role === 'post_race_easy') {
    const isPostLock = role === 'post_race_easy';
    const durCap = getRecoveryDurCapMin(weekRefKm, { isDeload, isTaper, isPostRaceLock: isPostLock });
    const pSec = isPostLock ? paces.easySec : paces.recSec;
    const dur = Math.min(durCap, Math.max(25, minFromKm(targetKm, pSec)));
    const km = kmFromMin(dur, pSec);
    const title = isPostLock
      ? '賽後恢復輕鬆跑 (Z2)'
      : durCap >= 60
        ? '恢復兼低強度有氧跑 (Z1–Z2)'
        : '恢復跑 (Z1–Z2)';
    const lead = isPostLock
      ? 'B 級賽事後品質鎖定保護：純 Zone 2 輕鬆慢跑（不加 Strides），徹底清除賽事肌損。'
      : durCap >= 60
        ? `高週量恢復上限放寬至 ${durCap} 分鐘：全程嚴守 Z1–低 Z2（不追配速），兼顧血液循環與有氧堆量。`
        : '極輕鬆恢復慢跑（上限 45 分，不含暖收），促進下肢循環與肝醣回補。';
    return {
      id,
      uid,
      date,
      day: dayLabel,
      role,
      title,
      type: 'easy',
      durationMin: dur,
      distKm: km,
      qualityWorkMin: 0,
      pace: fmtPace(pSec),
      paceSec: pSec,
      elevM: 8,
      priority: false,
      completed: false,
      lead,
      steps: [{ kind: 'main', duration: `${dur} 分鐘`, paceSec: pSec, note: '全程可輕鬆對話，不追配速' }],
    };
  }

  if (role === 'easy_strides' || role === 'easy_pure' || role === 'race_easy') {
    const isRaceWk = role === 'race_easy';
    const doStrides = !isRaceWk && role === 'easy_strides' && allowStrides;
    const walkPaceSec = Math.max(paces.recSec + 300, 750);
    const stridesMin = doStrides ? Math.round((stridesCount * (20 + 50)) / 60) : 0;
    const effEasyCap = isTaper
      ? Math.round((easyMaxMin || 75) * (weeksToRace <= 1 ? 0.65 : 0.78))
      : isDeload
        ? Math.round((easyMaxMin || 75) * 0.8)
        : easyMaxMin || 75;
    const maxMainEasy = Math.max(isTaper ? 20 : 25, effEasyCap - stridesMin);
    const minEasy = isTaper || isRaceWk ? 20 : isDeload ? 25 : easyMinMin || 30;
    const dur = isRaceWk ? 25 : Math.min(maxMainEasy, Math.max(minEasy, minFromKm(targetKm, paces.easySec)));
    const steps: WorkoutStep[] = [
      { kind: 'main', duration: `${dur} 分鐘`, paceSec: paces.easySec, note: '穩定 Zone 2 有氧底盤（不含額外暖收）' },
    ];
    if (doStrides) {
      steps.push({
        kind: 'strides',
        repeat: stridesCount,
        workDur: '20 秒快跑',
        restDur: '50 秒慢走恢復',
        paceSec: paces.vo2Sec,
        restPaceSec: walkPaceSec,
        note: '輕快彈性步頻（時間已內扣，當週限 1 天）',
      });
    }
    const km = calcStepsExactKm(steps, paces.easySec);
    const exactMin = calcStepsExactMin(steps, paces.easySec);
    return {
      id,
      uid,
      date,
      day: dayLabel,
      role,
      title: isRaceWk ? '賽前輕鬆喚醒慢跑' : doStrides ? `有氧輕鬆跑 + ${stridesCount} 趟 Strides` : '有氧輕鬆跑 (Z2)',
      type: 'easy',
      durationMin: exactMin,
      distKm: km,
      qualityWorkMin: 0,
      pace: fmtPace(paces.easySec),
      paceSec: paces.easySec,
      elevM: 12,
      priority: false,
      completed: false,
      lead: isRaceWk
        ? '輕鬆維持雙腿彈性，不累積疲勞。'
        : doStrides
          ? '穩定累積 Zone 2 有氧底盤，尾段以 Strides 維持神經彈性。'
          : '純 Zone 2 輕鬆有氧累積，心率平穩不漂移。',
      steps,
    };
  }

  if (role === 'lr_pure' || role === 'taper_medium_lr') {
    const cappedKm = Math.min(+targetKm.toFixed(1), lrKmCap || 32, kmFromMin(lrCapMin || 160, paces.easySec));
    const finalKm = Math.max(role === 'taper_medium_lr' ? 5 : 8, +cappedKm.toFixed(1));
    const dur = minFromKm(finalKm, paces.easySec);
    return {
      id,
      uid,
      date,
      day: dayLabel,
      role,
      title: role === 'taper_medium_lr' ? '減量期中長跑 (Z2)' : '長距離有氧 (Z2)',
      type: 'long',
      durationMin: dur,
      distKm: finalKm,
      qualityWorkMin: 0,
      pace: fmtPace(paces.easySec),
      paceSec: paces.easySec,
      elevM: 28,
      priority: true,
      completed: false,
      lead: '全程穩定 Zone 2 有氧長跑（不含額外暖收），練習規律補給。',
      steps: [{ kind: 'main', duration: `${finalKm.toFixed(1)} km`, paceSec: paces.easySec, note: '穩定心率不漂移' }],
    };
  }

  if (role.startsWith('lr_')) {
    const avgQLrPace = Math.round(paces.easySec * 0.7 + paces.mpSec * 0.3);
    const maxKmByTime = (lrCapMin * 60) / avgQLrPace;
    const lockedTotalKm = Math.max(8, +Math.min(targetKm, lrKmCap || 32, maxKmByTime).toFixed(1));
    const estTotalMin = Math.min(lrCapMin, Math.round((lockedTotalKm * avgQLrPace) / 60));
    const cdMin = 10;
    const cdKm = kmFromMin(cdMin, paces.recSec);
    const usableKm = Math.max(6, +(lockedTotalKm - cdKm).toFixed(1));

    let title = '核心長跑';
    let lead = '前半段有氧兼暖身，後段執行專項強度，僅尾段加 10 分鐘收操。';
    let mainP = paces.mpSec;
    let steps: WorkoutStep[] = [];
    let qualMin = 0;

    if (role === 'lr_progression') {
      const isBaseProg = phase === 'base';
      title = isBaseProg ? '長跑後段漸加速（基礎 4 段）' : '長跑後段漸加速（4 段）';
      const { stepPaces, pcts } = buildProgressionStepPaces(paces, 4, isBaseProg);
      mainP = stepPaces[stepPaces.length - 1];
      const maxProgMin = Math.min(pSpec.lrProgCap || 35, Math.round(estTotalMin * 0.25));
      const progMin = Math.max(16, maxProgMin);
      qualMin = Math.round(progMin * (isBaseProg ? 0.5 : 0.65));
      const avgProgPace = stepPaces.reduce((a, b) => a + b, 0) / stepPaces.length;
      const progKm = Math.min(usableKm * 0.45, +((progMin * 60) / avgProgPace).toFixed(1));
      const segKm = Math.max(1.0, +(progKm / 4).toFixed(1));
      const baseKm = Math.max(3.0, +(usableKm - segKm * 4).toFixed(1));
      const labels = isBaseProg
        ? ['有氧微提速', '穩定有氧', '穩態有氧', '準馬配（不衝 MP）']
        : ['有氧巡航', '穩態有氧', '準馬配壓迫', '目標馬配'];
      const pctTrail = pcts.map((p) => `${p}%`).join(' → ');
      lead = isBaseProg
        ? `前段有氧打底後，依個人輕鬆跑～馬配區間等距 4 段溫和提速（約 ${pctTrail} MP），基礎期不提前衝到目標馬配。`
        : `前段有氧打底後，依個人輕鬆跑～馬配區間等距 4 段加速至馬配（約 ${pctTrail} MP），訓練後段疲勞抗性。`;
      steps = [
        { kind: 'warmup', label: `${baseKm} km 有氧巡航（兼暖身）`, paceSec: paces.easySec },
        ...pcts.map((pct, i) => {
          const pSec = stepPaces[i];
          const sMin = Math.max(4, Math.round((segKm * pSec) / 60));
          return {
            kind: 'prog' as const,
            progIdx: i + 1,
            pctMP: pct,
            stepTitle: `漸加速 第 ${i + 1} 段（${pct}% MP）`,
            duration: `${segKm} km（約 ${sMin} 分）`,
            icuDur: `${segKm}km`,
            paceSec: pSec,
            note: labels[i],
          };
        }),
        { kind: 'cooldown', label: '10 分鐘收操', paceSec: paces.recSec },
      ];
    } else if (role === 'lr_steady') {
      title = '核心長跑：後段穩態有氧';
      const steadyRaw = paceAtPctMP(paces.mpSec, 90);
      mainP = Math.max(paces.mpSec + 10, Math.min(paces.easySec - 8, steadyRaw));
      const capMin = Math.min(pSpec.lrProgCap || 35, Math.round(estTotalMin * 0.28));
      const steadyMin = Math.max(15, capMin);
      const sKm = +Math.min(usableKm * 0.38, (steadyMin * 60) / mainP).toFixed(1);
      const eKm = Math.max(3.0, +(usableKm - sKm).toFixed(1));
      qualMin = Math.max(10, Math.round(((sKm * mainP) / 60) * 0.5));
      lead = '前段穩定 Zone 2 有氧打底，後段切入有氧穩態（約 90% MP、快於輕鬆跑且慢於馬配）維持均速。';
      steps = [
        { kind: 'warmup', label: `${eKm} km 有氧打底（兼暖身）`, paceSec: paces.easySec },
        { kind: 'main', duration: `${sKm} km`, paceSec: mainP, note: '穩定維持有氧穩態配速，不衝到目標馬配' },
        { kind: 'cooldown', label: '10 分鐘收操', paceSec: paces.recSec },
      ];
    } else if (role === 'lr_build_subt') {
      title = '核心長跑：後段加次閾值';
      mainP = paces.subTSec;
      const capMin = Math.min(pSpec.lrSubtCap || 40, Math.round(estTotalMin * 0.28));
      qualMin = Math.max(15, capMin);
      const sKm = +Math.min(usableKm * 0.36, (qualMin * 60) / paces.subTSec).toFixed(1);
      const eKm = Math.max(3.0, +(usableKm - sKm).toFixed(1));
      steps = [
        { kind: 'warmup', label: `${eKm} km 有氧打底（兼暖身）`, paceSec: paces.easySec },
        { kind: 'main', duration: `${sKm} km`, paceSec: paces.subTSec, note: '疲勞下維持穩定 Sub-Threshold 配速' },
        { kind: 'cooldown', label: '10 分鐘收操', paceSec: paces.recSec },
      ];
    } else if (role === 'lr_build_mp_bridge') {
      title = '核心長跑：混微量馬配 [後期過渡]';
      mainP = paces.mpSec;
      const capMpMin = Math.min(
        Math.round((pSpec.lrMpTimeCap || 50) * 0.85),
        Math.round(estTotalMin * 0.3),
        Math.round(((pSpec.lrMpKmCap || 12) * 0.85 * paces.mpSec) / 60)
      );
      const reps = Math.max(2, Math.min(5, Math.floor(capMpMin / 10)));
      qualMin = reps * 10;
      const workAndRestKm = +(reps * (kmFromMin(10, paces.mpSec) + kmFromMin(2, paces.easySec))).toFixed(1);
      const eKm = Math.max(3.5, +(usableKm - workAndRestKm).toFixed(1));
      steps = [
        { kind: 'warmup', label: `${eKm} km 有氧暖身巡航`, paceSec: paces.easySec },
        {
          kind: 'interval',
          repeat: reps,
          workDur: '10 分鐘 @ MP',
          restDur: '2 分鐘輕鬆慢跑',
          restPaceSec: paces.easySec,
          paceSec: paces.mpSec,
          note: '提早微劑量接觸馬拉松配速',
        },
        { kind: 'cooldown', label: '10 分鐘收操', paceSec: paces.recSec },
      ];
    } else {
      const mpPctCap = daysCount <= 3 ? 0.3 : role === 'lr_specific_mp_light' ? 0.24 : 0.33;
      const maxMpMinByTime = Math.round(estTotalMin * mpPctCap);
      const maxMpMinByKm = Math.round(((pSpec.lrMpKmCap || 12) * paces.mpSec) / 60);
      const finalMpMin = Math.max(15, Math.min(maxMpMinByTime, pSpec.lrMpTimeCap || 50, maxMpMinByKm));
      qualMin = finalMpMin;
      title = role === 'lr_specific_mp_light' ? '核心長跑：末段少量馬配' : '核心長跑：混合馬配';
      const mKm = +Math.min(usableKm * 0.37, (finalMpMin * 60) / paces.mpSec).toFixed(1);
      const eKm = Math.max(3.5, +(usableKm - mKm).toFixed(1));
      steps = [
        { kind: 'warmup', label: `${eKm} km 有氧巡航（兼暖身）`, paceSec: paces.easySec },
        { kind: 'main', duration: `${mKm} km`, paceSec: paces.mpSec, note: '鎖定比賽配速經濟性與補給節奏' },
        { kind: 'cooldown', label: '10 分鐘收操', paceSec: paces.recSec },
      ];
    }

    let exactMin = calcStepsExactMin(steps, paces.easySec);
    let exactKm = calcStepsExactKm(steps, paces.easySec);
    if ((lrCapMin && exactMin > lrCapMin) || (lrKmCap && exactKm > lrKmCap)) {
      const overKmByTime = lrCapMin && exactMin > lrCapMin ? ((exactMin - lrCapMin) * 60) / paces.easySec : 0;
      const overKmByDist = lrKmCap && exactKm > lrKmCap ? exactKm - lrKmCap : 0;
      const trimKm = Math.max(overKmByTime, overKmByDist);
      const wuStep = steps.find((x) => x.kind === 'warmup');
      if (wuStep && wuStep.label && trimKm > 0) {
        const mKm = /([\d.]+)\s*km/i.exec(wuStep.label);
        if (mKm) {
          const nextWuKm = Math.max(3.0, +(parseFloat(mKm[1]) - trimKm).toFixed(1));
          wuStep.label = wuStep.label.replace(/[\d.]+\s*km/i, `${nextWuKm} km`);
        }
      }
      exactMin = calcStepsExactMin(steps, paces.easySec);
      exactKm = calcStepsExactKm(steps, paces.easySec);
    }

    return {
      id,
      uid,
      date,
      day: dayLabel,
      role,
      title,
      type: 'long',
      durationMin: exactMin,
      distKm: exactKm,
      qualityWorkMin: qualMin,
      pace: fmtPace(mainP),
      paceSec: mainP,
      elevM: 32,
      priority: true,
      completed: false,
      lead,
      steps,
    };
  }

  let title = '品質課表';
  let lead = '穩定控制配速在目標區間內，切忌前段衝爆。';
  let mainSteps: WorkoutStep[] = [];
  let mainP = paces.subTSec;
  let qualWorkMin = 20;
  let wuMin = 12;
  let cdMin = 8;

  if (role === 'progression' || role === 'progression_light') {
    const isBaseProg = phase === 'base';
    title =
      role === 'progression_light'
        ? isBaseProg
          ? '漸進加速跑（基礎輕量 · 3 段）'
          : '漸進加速跑（輕量 · 3 段）'
        : isBaseProg
          ? '漸進加速跑（基礎 · 3 段）'
          : '漸進加速跑（3 段）';
    const desired = Math.round(((role === 'progression_light' ? 24 : 30) + Math.min(3, extIdx) * 4) * sc);
    const { stepPaces, pcts } = buildProgressionStepPaces(paces, 3, isBaseProg);
    const c = calcTripleCappedWork(pSpec.maCapMin, pSpec.maCapKm, pSpec.maPct, stepPaces[stepPaces.length - 1], weekRefKm, 0, qCapMin, desired);
    const seg = Math.max(6, Math.floor(c.workMin / 3));
    wuMin = c.wu;
    cdMin = c.cd;
    qualWorkMin = Math.round(seg * (isBaseProg ? 1.5 : 2));
    mainP = stepPaces[stepPaces.length - 1];
    const pctTrail = pcts.map((p) => `${p}%`).join(' → ');
    lead = isBaseProg
      ? `${wuMin} 分鐘暖身後依個人輕鬆跑～馬配區間等距 3 段溫和提速（約 ${pctTrail} MP），基礎期避免過早衝到目標馬配。`
      : `${wuMin} 分鐘暖身後依個人輕鬆跑～馬配區間等距 3 段加速至馬配（約 ${pctTrail} MP），每段維持穩態再換檔。`;
    mainSteps = pcts.map((pct, i) => ({
      kind: 'prog' as const,
      progIdx: i + 1,
      pctMP: pct,
      stepTitle: `漸加速 第 ${i + 1} 段（${pct}% MP）`,
      duration: `${seg} 分鐘`,
      icuDur: `${seg}m`,
      paceSec: stepPaces[i],
      note: isBaseProg ? ['有氧微提速', '穩定有氧', '準馬配穩態'][i] : ['穩定有氧', '中強有氧', '目標馬配'][i],
    }));
  } else if (role === 'steady_state' || role === 'steady_state_light') {
    const isLight = role === 'steady_state_light';
    title = isLight ? '穩態有氧跑（輕量）' : '穩態有氧跑（Steady State）';
    const steadyRaw = paceAtPctMP(paces.mpSec, isLight ? 89 : 91);
    mainP = Math.max(paces.mpSec + 10, Math.min(paces.easySec - 8, steadyRaw));
    const desired = Math.round(((isLight ? 20 : 26) + Math.min(3, extIdx) * 4) * sc);
    const c = calcTripleCappedWork(pSpec.maCapMin, pSpec.maCapKm, pSpec.maPct, mainP, weekRefKm, 0, qCapMin, desired);
    const workMin = Math.max(14, c.workMin);
    wuMin = c.wu;
    cdMin = c.cd;
    qualWorkMin = Math.round(workMin * 0.5);
    lead = `${wuMin} 分鐘暖身後穩定巡航有氧穩態配速（約 ${isLight ? 89 : 91}% MP、快於輕鬆跑且慢於馬配），建立有氧耐久度。`;
    mainSteps = [
      {
        kind: 'main',
        duration: `${workMin} 分鐘`,
        paceSec: mainP,
        note: '維持均勻呼吸與步頻，不衝刺',
      },
    ];
  } else if (role === 'fartlek_light') {
    title = '輕量 Fartlek（1 分快 / 1 分慢）';
    const maxReps = Math.max(6, Math.floor((qCapMin - 20) / 2));
    const reps = Math.max(6, Math.min(maxReps, Math.round((8 + Math.min(3, extIdx) * 2) * sc)));
    const wc = getDynamicWarmupCooldown(reps * 2);
    wuMin = wc.wu;
    cdMin = wc.cd;
    qualWorkMin = reps;
    mainP = paces.subTSec;
    mainSteps = [
      {
        kind: 'interval',
        repeat: reps,
        workDur: '1 分鐘輕快跑',
        restDur: '1 分鐘輕鬆慢跑 (1:1)',
        restPaceSec: paces.easySec,
        paceSec: paces.subTSec,
        note: '平順切換快慢節奏，喚醒步頻與跑感',
      },
    ];
  } else if (role === 'fartlek_medium') {
    title = '中段節奏 Fartlek（2 分快 / 2 分慢）';
    const maxReps = Math.max(4, Math.floor((qCapMin - 20) / 4));
    const reps = Math.max(4, Math.min(maxReps, Math.round((5 + Math.min(2, extIdx)) * sc)));
    const wc = getDynamicWarmupCooldown(reps * 4);
    wuMin = wc.wu;
    cdMin = wc.cd;
    qualWorkMin = reps * 2;
    mainP = Math.max(paces.mpSec, Math.min(paces.easySec - 12, paces.subTSpecSec));
    mainSteps = [
      {
        kind: 'interval',
        repeat: reps,
        workDur: '2 分鐘節奏快跑',
        restDur: '2 分鐘輕鬆慢跑 (1:1)',
        restPaceSec: paces.easySec,
        paceSec: mainP,
        note: '穩定控制呼吸，無痛銜接建構期節奏',
      },
    ];
  } else if (role === 'sub_t_bridge' || role === 'sub_threshold') {
    const isBridge = role === 'sub_t_bridge';
    title = isBridge ? '短段 Sub-T 銜接 [後期過渡]' : 'Sub-Threshold 次門檻間歇';
    const rawDesired = isBridge ? 20 + Math.min(2, extIdx) * 4 : 28 + extIdx * 4.5;
    const holdMaint = !isDeload && mem.thresholdAtCeiling && phase === 'specific';
    const desiredW = holdMaint ? Math.round(pSpec.stCapMin * 0.72) : Math.round(rawDesired * sc);
    const effStCapMin = isDeload ? Math.max(12, Math.round(pSpec.stCapMin * 0.68)) : pSpec.stCapMin;
    const effStCapKm = isDeload ? +(pSpec.stCapKm * 0.68).toFixed(1) : pSpec.stCapKm;
    const c = calcTripleCappedWork(effStCapMin, effStCapKm, pSpec.stPct, paces.subTSec, weekRefKm, 0.15, qCapMin, desiredW);
    const relaxMemSubT = isDeload || isSoftReturn;
    const split = splitExtensionFirst(
      c.workMin,
      6,
      12,
      progressP,
      1,
      2,
      5,
      relaxMemSubT ? null : mem.sub_t || null,
      7,
      relaxMemSubT ? null : mem.sub_t_anchor || null
    );
    if (split.tot > c.capMin) {
      const nSafe = Math.max(2, Math.floor(c.capMin / Math.max(6, split.d)));
      split.n = nSafe;
      split.tot = nSafe * split.d;
    }
    if (!isDeload && !isSoftReturn) {
      mem.sub_t = split;
      mem.sub_t_anchor = Math.max(mem.sub_t_anchor || 0, split.tot);
      if (split.tot >= c.capMin * 0.92) mem.thresholdAtCeiling = true;
    }
    const restSec = Math.max(60, Math.min(105, Math.round(split.d * 60 * 0.15)));
    const restMin = +(restSec / 60).toFixed(1);
    const wc = getDynamicWarmupCooldown(split.tot + split.n * restMin);
    wuMin = wc.wu;
    cdMin = wc.cd;
    qualWorkMin = split.tot;
    mainP = paces.subTSec;
    lead = '挪威單課 Sub-T 邏輯：壓在 LT2 拐點下累積較高有效分鐘（≤ 14% 週量），短休 60–90 秒維持低疲勞。';
    mainSteps = [
      {
        kind: 'interval',
        repeat: split.n,
        workDur: `${split.d} 分鐘 @ Sub-T`,
        restDur: `${restMin} 分鐘輕鬆慢跑（短休）`,
        restPaceSec: paces.easySec,
        paceSec: paces.subTSec,
        note: '不越過乳酸閾值爆掉',
      },
    ];
  } else if (role === 'cruise_intervals') {
    title = '巡航間歇 (T-Pace)';
    const holdMaint = !isDeload && mem.thresholdAtCeiling && phase === 'specific';
    const desiredW = holdMaint ? Math.round(pSpec.ctCapMin * 0.72) : Math.round((22 + extIdx * 3.5) * sc);
    const effCtCapMin = isDeload ? Math.max(10, Math.round(pSpec.ctCapMin * 0.68)) : pSpec.ctCapMin;
    const effCtCapKm = isDeload ? +(pSpec.ctCapKm * 0.68).toFixed(1) : pSpec.ctCapKm;
    const c = calcTripleCappedWork(effCtCapMin, effCtCapKm, pSpec.ctPct, paces.tSec, weekRefKm, 0.18, qCapMin, desiredW);
    const relaxMemCr = isDeload || isSoftReturn;
    const split = splitExtensionFirst(
      c.workMin,
      5,
      10,
      progressP,
      1,
      2,
      5,
      relaxMemCr ? null : mem.cruise_t || null,
      6,
      relaxMemCr ? null : mem.cruise_t_anchor || null
    );
    if (split.tot > c.capMin) {
      const nSafe = Math.max(2, Math.floor(c.capMin / Math.max(5, split.d)));
      split.n = nSafe;
      split.tot = nSafe * split.d;
    }
    if (!isDeload && !isSoftReturn) {
      mem.cruise_t = split;
      mem.cruise_t_anchor = Math.max(mem.cruise_t_anchor || 0, split.tot);
      if (split.tot >= c.capMin * 0.92) mem.thresholdAtCeiling = true;
    }
    const restSec = Math.max(60, Math.min(120, Math.round(split.d * 60 * 0.18)));
    const restMin = +(restSec / 60).toFixed(1);
    const wc = getDynamicWarmupCooldown(split.tot + split.n * restMin);
    wuMin = wc.wu;
    cdMin = wc.cd;
    qualWorkMin = split.tot;
    mainP = paces.tSec;
    lead = 'Daniels 巡航門檻間歇（≤ 10% 週量）：短休排酸讓有效品質時間穩定長於連續節奏跑。';
    mainSteps = [
      {
        kind: 'interval',
        repeat: split.n,
        workDur: `${split.d} 分鐘 @ T-Pace`,
        restDur: `${restMin} 分鐘短休慢跑（5:1 短休）`,
        restPaceSec: paces.easySec,
        paceSec: paces.tSec,
      },
    ];
  } else if (role === 'tempo_lt' || role === 'tempo_short') {
    title = role === 'tempo_short' ? '乳酸門檻節奏跑（短段）' : '乳酸門檻節奏跑';
    const rawCap = role === 'tempo_short' ? Math.min(22, pSpec.ltCapMin) : pSpec.ltCapMin;
    const desiredW = Math.round(((role === 'tempo_short' ? 15 : 18) + Math.min(4, extIdx) * 2.5) * sc);
    const c = calcTripleCappedWork(rawCap, pSpec.ltCapKm, pSpec.ltPct, paces.tSec, weekRefKm, 0, qCapMin, desiredW);
    wuMin = c.wu;
    cdMin = c.cd;
    qualWorkMin = c.workMin;
    mainP = paces.tSec + 4;
    lead = '連續無中斷乳酸門檻輸出（≤ 8% 週量），嚴格短於分段巡航間歇以防血乳酸後期漂移失控。';
    mainSteps = [{ kind: 'main', duration: `${c.workMin} 分鐘`, paceSec: mainP, note: '穩定連續輸出，訓練配速感與專注力' }];
  } else if (role === 'int_400' || role === 'int_800' || role === 'vo2max_bridge') {
    const is400 = role === 'int_400';
    const rawKm = is400
      ? Math.max(2.0, Math.min(4.4, (2.8 + Math.min(2, extIdx) * 0.5) * sc))
      : Math.max(2.4, Math.min(5.0, (3.2 + Math.min(3, extIdx) * 0.5) * sc));
    const vo2Split = splitTimeGatedVO2(rawKm, paces.vo2Sec, is400 ? '400' : 'long', weekRefKm, qCapMin);
    mainP = paces.vo2Sec;
    qualWorkMin = Math.round(vo2Split.totalReps * vo2Split.repMin);
    const totMain =
      qualWorkMin +
      (vo2Split.totalReps - 1) * vo2Split.restMin +
      (vo2Split.sets.length > 1 ? vo2Split.setBreakMin : 0);
    const wc = getDynamicWarmupCooldown(totMain);
    wuMin = wc.wu;
    cdMin = wc.cd;
    if (is400) {
      title = vo2Split.isTimeBased ? '短間歇速度經濟（時間制）' : '400m 速度經濟間歇';
      lead = '建構前段穿插短間歇（≤ 8% 週量與 5km 上限），提升跑步經濟性與速度天花板。';
    } else {
      title = vo2Split.isTimeBased ? 'VO2max 時間制間歇' : `${vo2Split.distM}m VO2max 間歇`;
      lead = '單趟控制在 ≤ 5 分鐘黃金攝氧區間、總量 ≤ min(8% 週量, 5km)，組間確實慢跑恢復。';
    }
    if (vo2Split.sets.length === 1) {
      mainSteps = [
        {
          kind: 'interval',
          repeat: vo2Split.sets[0],
          workDur: vo2Split.unitLabel,
          restDur: vo2Split.restLabel,
          restPaceSec: paces.easySec,
          paceSec: paces.vo2Sec,
        },
      ];
    } else {
      mainSteps = [
        {
          kind: 'interval',
          repeat: vo2Split.sets[0],
          workDur: `${vo2Split.unitLabel}（第 1 大組）`,
          restDur: vo2Split.restLabel,
          restPaceSec: paces.easySec,
          paceSec: paces.vo2Sec,
        },
        { kind: 'main', duration: `${vo2Split.setBreakMin} 分鐘`, paceSec: paces.recSec, note: '大組間長休慢跑，讓心率徹底回落' },
        {
          kind: 'interval',
          repeat: vo2Split.sets[1],
          workDur: `${vo2Split.unitLabel}（第 2 大組）`,
          restDur: vo2Split.restLabel,
          restPaceSec: paces.easySec,
          paceSec: paces.vo2Sec,
        },
      ];
    }
  } else if (role === 'mp_intervals') {
    title = '馬配間歇 (MP Intervals)';
    const rawDesired =
      !isDeload && phase === 'specific' && mem.lastAltTotalMin && !mem.mp_int
        ? Math.max(30, mem.lastAltTotalMin)
        : Math.round((32 + extIdx * 5.5) * sc);
    const effMiCapMin = isDeload ? Math.max(18, Math.round(pSpec.miCapMin * 0.68)) : pSpec.miCapMin;
    const effMiCapKm = isDeload ? +(pSpec.miCapKm * 0.68).toFixed(1) : pSpec.miCapKm;
    const c = calcTripleCappedWork(effMiCapMin, effMiCapKm, pSpec.miPct, paces.mpSec, weekRefKm, 0.1, qCapMin, rawDesired);
    const maxSingleD = Math.min(24, Math.max(12, Math.floor(c.capMin / 2)));
    const relaxMemMp = isDeload || isSoftReturn;
    let split = splitExtensionFirst(
      c.workMin,
      10,
      maxSingleD,
      progressP,
      1,
      2,
      3,
      relaxMemMp ? null : mem.mp_int || null,
      10,
      relaxMemMp ? null : mem.mp_int_anchor || null
    );
    if (split.tot > c.capMin) {
      const nSafe = Math.max(2, Math.min(3, Math.ceil(c.capMin / maxSingleD)));
      const dSafe = Math.max(10, Math.floor(c.capMin / nSafe));
      split = { n: nSafe, d: dSafe, tot: nSafe * dSafe };
    }
    if (!isDeload && !isSoftReturn && mem.mp_int && mem.mp_int.tot === split.tot && mem.mp_int.n === split.n && split.tot >= c.capMin - 2) {
      const altN = split.n === 3 ? 2 : 3;
      const altD = Math.round(split.tot / altN);
      if (altD >= 10 && altD <= 25 && altN * altD <= c.capMin) split = { n: altN, d: altD, tot: altN * altD };
    }
    if (!isDeload && !isSoftReturn) {
      mem.mp_int = split;
      mem.mp_int_anchor = Math.max(mem.mp_int_anchor || 0, split.tot);
    }
    const restPerRep = split.d >= 18 ? 3 : 2;
    const wc = getDynamicWarmupCooldown(split.tot + (split.n - 1) * restPerRep);
    wuMin = wc.wu;
    cdMin = wc.cd;
    qualWorkMin = split.tot;
    mainP = paces.mpSec;
    lead = '馬拉松專項分段配速（≤ 18% 週量、平日 ≤ 15 km），透過短休比連續 MP 累積更長專項經濟性。';
    mainSteps = [
      {
        kind: 'interval',
        repeat: split.n,
        workDur: `${split.d} 分鐘 @ MP`,
        restDur: `${restPerRep} 分鐘輕鬆慢跑`,
        restPaceSec: paces.easySec,
        paceSec: paces.mpSec,
      },
    ];
  } else if (role === 'mp_adapt' || role === 'mp_adapt_short' || role === 'mp_micro_adapt') {
    title =
      role === 'mp_micro_adapt'
        ? '微量馬配適應 [後期過渡]'
        : role === 'mp_adapt_short'
          ? '馬拉松配速適應（短段）'
          : '馬拉松配速適應';
    const roleMax = role === 'mp_micro_adapt' ? 28 : role === 'mp_adapt_short' ? 34 : pSpec.maCapMin;
    const baseD = role === 'mp_micro_adapt' ? 18 : role === 'mp_adapt_short' ? 22 : 26;
    const desiredW = Math.round((baseD + Math.min(5, extIdx) * 4.5) * sc);
    const c = calcTripleCappedWork(roleMax, pSpec.maCapKm, pSpec.maPct, paces.mpSec, weekRefKm, 0, qCapMin, desiredW);
    wuMin = c.wu;
    cdMin = c.cd;
    qualWorkMin = c.workMin;
    mainP = paces.mpSec;
    lead = '連續穩定馬配輸出（≤ 15% 週量，嚴格短於分段 MP 間歇），建立比賽配速神經肌肉記憶。';
    mainSteps = [{ kind: 'main', duration: `${c.workMin} 分鐘`, paceSec: paces.mpSec, note: '穩定維持比賽配速肌肉張力' }];
  } else if (role === 'alternations_float') {
    const isSpec = phase === 'specific';
    const tierRanges: Record<number, [number, number]> = { 1: [20, 32], 2: [24, 44], 3: [28, 52] };
    const [tMin, rawTMax] = tierRanges[tier] || tierRanges[2];
    const c = calcTripleCappedWork(Math.min(rawTMax, pSpec.stCapMin + 6), pSpec.stCapKm * 1.1, pSpec.stPct * 1.15, paces.subTSec, weekRefKm, 0, qCapMin);
    const altScale = isDeload ? Math.min(0.75, sc) : Math.min(1.12, Math.max(0.85, sc));
    const baseT = Math.max(16, Math.min(c.capMin, Math.round(tMin * Math.pow(1.1, extIdx) * altScale)));
    const relaxMemAlt = isDeload || isSoftReturn;
    const minGear = isSpec && !relaxMemAlt ? (mem.alt ? Math.min(2, mem.alt.g + 1) : 1) : 0;
    const alt = splitAlternationsCoupling(baseT, relaxMemAlt ? null : mem.alt || null, minGear, 8, relaxMemAlt);
    if (!isDeload && !isSoftReturn) {
      mem.alt = alt;
      mem.lastAltTotalMin = alt.tot;
    }
    const fastP = isSpec ? paces.subTSpecSec : paces.subTSec;
    const floatP = isSpec ? paces.floatTightSec : phase === 'base' ? paces.floatLooseSec : paces.floatStdSec;
    const floatTag = isSpec ? '緊浮動 95% MP' : phase === 'base' ? '鬆浮動 88% MP' : '標準浮動 92% MP';
    const wc = getDynamicWarmupCooldown(alt.tot);
    wuMin = wc.wu;
    cdMin = wc.cd;
    qualWorkMin = alt.fast;
    title = isSpec ? '乳酸清除／緊浮動交替（專項版）' : '乳酸清除／交替跑 (Alternations)';
    mainP = fastP;
    lead = isSpec
      ? '專項期長段緊浮動交替：快段微高於馬配、慢段收緊至 ~95% MP，整趟加權均速逼近目標馬配。'
      : '快段產生適量乳酸、浮動段維持有氧高檔氧化清除（不靜止休息）。';
    mainSteps = [
      {
        kind: 'float',
        repeat: alt.n,
        workDur: `${alt.df} 分鐘 @ Sub-T`,
        restDur: `${alt.dr} 分鐘 @ ${floatTag} (${fmtPace(floatP)}/km)`,
        restPaceSec: floatP,
        paceSec: fastP,
      },
    ];
  } else if (role === 'taper_dual_sharpen') {
    title = '減量期：雙段配速喚醒';
    wuMin = 12;
    cdMin = 8;
    qualWorkMin = 16;
    mainP = paces.mpSec;
    lead = 'Tier 3 專屬雙段神經喚醒：先穩住 10 分鐘馬配鎖定比賽觸感，再接 2 趟短門檻維持雙腿彈性。';
    mainSteps = [
      { kind: 'main', duration: '10 分鐘', paceSec: paces.mpSec, note: '鎖定比賽配速節奏' },
      { kind: 'main', duration: '2 分鐘', paceSec: paces.easySec, note: '輕鬆慢跑過渡' },
      { kind: 'interval', repeat: 2, workDur: '3 分鐘 @ T-Pace', restDur: '1 分鐘慢跑', restPaceSec: paces.easySec, paceSec: paces.tSec, note: '低量高質神經喚醒' },
    ];
  } else if (role === 'taper_mp_maintain') {
    title = '減量期：短程馬配維持';
    const isTinyVol = daysCount <= 2 || weekRefKm < 26;
    const reps = isTinyVol ? 1 : 2;
    const repDur = isTinyVol ? 8 : 10;
    wuMin = isTinyVol ? 8 : 12;
    cdMin = isTinyVol ? 6 : 8;
    qualWorkMin = reps * repDur;
    mainP = paces.mpSec;
    mainSteps = [{ kind: 'interval', repeat: reps, workDur: `${repDur} 分鐘 @ MP`, restDur: '2 分鐘慢跑', restPaceSec: paces.easySec, paceSec: paces.mpSec, note: '低疲勞維持配速記憶' }];
  } else {
    title = '比賽週：輕快節奏啟動跑';
    wuMin = 10;
    cdMin = 8;
    qualWorkMin = 10;
    mainP = paces.mpSec;
    mainSteps = [{ kind: 'interval', repeat: 5, workDur: '2 分鐘 @ MP', restDur: '1 分鐘慢跑', restPaceSec: paces.easySec, paceSec: paces.mpSec, note: '賽前 ≥2 天神經啟動，不累積疲勞' }];
  }

  const wu: WorkoutStep = { kind: 'warmup', label: `${wuMin} 分鐘暖身`, paceSec: paces.easySec };
  const cd: WorkoutStep = { kind: 'cooldown', label: `${cdMin} 分鐘收操`, paceSec: paces.recSec };
  const allSteps = [wu, ...mainSteps, cd];
  const exactKm = calcStepsExactKm(allSteps, mainP);
  const exactMin = calcStepsExactMin(allSteps, mainP);
  return {
    id,
    uid,
    date,
    day: dayLabel,
    role,
    title,
    type: 'quality',
    durationMin: exactMin > 0 ? exactMin : wuMin + cdMin + qualWorkMin,
    distKm:
      exactKm > 0
        ? exactKm
        : +(kmFromMin(wuMin, paces.easySec) + kmFromMin(cdMin, paces.recSec) + kmFromMin(qualWorkMin, mainP)).toFixed(1),
    qualityWorkMin: qualWorkMin,
    pace: fmtPace(mainP),
    paceSec: mainP,
    elevM: 12,
    priority: true,
    completed: false,
    lead,
    steps: allSteps,
  };
}

export function buildTrainingPlan(
  st: AppState,
  opts: { isFreshCreate?: boolean; todayIso?: string } = {}
): TrainingWeek[] {
  const todayIso = opts.todayIso || todayStr();
  const isFreshCreate = Boolean(opts.isFreshCreate);
  const startMonday = getMondayOfWeek(todayIso);
  const raceCheck = validateFutureRaceDate(st.raceDate || '', todayIso);
  const bRaceCheck = validateFutureRaceDate(st.bRaceDate || '', todayIso);
  const parsedRace = raceCheck.ok ? raceCheck.dt : null;
  const parsedBRace = bRaceCheck.ok ? bRaceCheck.dt : null;
  const targetDate = raceCheck.ok ? raceCheck.date : bRaceCheck.ok ? bRaceCheck.date : '';
  const raceMonday = targetDate ? getMondayOfWeek(targetDate) : addDays(startMonday, 7 * 7);
  const rawDiff = Math.round(
    ((parseISODateSafe(raceMonday)?.getTime() || 0) - (parseISODateSafe(startMonday)?.getTime() || 0)) / 86400000
  );
  const diffDays = Number.isFinite(rawDiff) && rawDiff >= 0 ? rawDiff : 49;
  const totalWeeks = Math.max(1, Math.min(104, Math.floor(diffDays / 7) + 1));
  const raceWeekIdx = targetDate ? totalWeeks - 1 : -1;
  const raceDayMonIdx = targetDate ? ((parseISODateSafe(targetDate)?.getDay() ?? 0) + 6) % 7 : 6;

  st.diag = {
    ...(st.diag || { paceTrace: null, planTrace: null, syncTrace: null }),
    planTrace: {
      todayIso,
      targetDate: targetDate || null,
      raceErr: raceCheck.ok ? null : raceCheck.code,
      diffDays,
      totalWeeks,
      raceWeekIdx,
      raceDayMonIdx,
    },
  };

  let bRaceWeekIdx = -1;
  let bRaceDateStr = '';
  let bRaceNextDayStr = '';
  let bRaceLockDays = 0;
  let bRaceLockEndStr = '';
  let bRaceForcesTaperAfter = false;
  if (parsedBRace && parsedRace && bRaceCheck.ok && raceCheck.ok && bRaceCheck.date < raceCheck.date) {
    const bMon = getMondayOfWeek(bRaceCheck.date);
    const bDiff = Math.round(
      ((parseISODateSafe(bMon)?.getTime() || 0) - (parseISODateSafe(startMonday)?.getTime() || 0)) / 86400000
    );
    const idx = Math.floor(bDiff / 7);
    if (idx >= 0 && idx < totalWeeks - 1) {
      bRaceWeekIdx = idx;
      bRaceDateStr = bRaceCheck.date;
      bRaceNextDayStr = addDays(bRaceDateStr, 1);
      bRaceLockDays = getBRaceLockDays(st.bRaceDist);
      bRaceLockEndStr = addDays(bRaceDateStr, bRaceLockDays);
      const lockEndDt = parseISODateSafe(bRaceLockEndStr);
      const daysAfterLockToMain = lockEndDt ? Math.round((parsedRace.getTime() - lockEndDt.getTime()) / 86400000) : 99;
      if (daysAfterLockToMain <= 21) bRaceForcesTaperAfter = true;
    }
  }

  const raceType: RaceType = st.raceType || 'FM';
  const isHM = raceType === 'HM';
  const mp = getDerivedMarathonPaceAndDur(st, todayIso);
  const tier = determineTier(raceType, mp.durMin);
  st.planTier = tier;
  const paces = getPlanPaceSet(st, todayIso);
  const baseIp = getIntensityParams(st.intensity);
  const phaseMap = buildMultiBlockPhaseMap(totalWeeks, raceType);

  normalizeRunDaysState(st);
  const tpl = st.weekTemplate;
  const monSlots = tpl.map((r, i) => (r !== 'rest' ? i : -1)).filter((i) => i >= 0);
  const daysCount = monSlots.length;
  const tplLongSlot = tpl.indexOf('long') >= 0 ? tpl.indexOf('long') : monSlots[monSlots.length - 1];
  const tplQ1Slot = tpl.indexOf('quality1');
  const tplQ2Slot = tpl.indexOf('quality2');

  const initKm = Math.max(Number(st.initMileage) || Math.round((st.totalDistKm || 180) / 6) || 30, daysCount * 4);
  const initLr = Number(st.initLongRun) || (isHM ? 12 : 16);

  const minSafeInitKm = isHM ? (daysCount <= 2 ? 12 : 18) : daysCount <= 2 ? 22 : 28;
  const minSafeInitLr = isHM ? 8 : 12;
  const lowBaseGap = initKm < minSafeInitKm || initLr < minSafeInitLr || (!isHM && daysCount <= 2);
  const ip: IntensityParams = lowBaseGap
    ? {
        ...baseIp,
        slope: Math.min(baseIp.slope, 1.05),
        lrStep: Math.min(baseIp.lrStep, 1.4),
        deloadCycle: Math.min(baseIp.deloadCycle, 3),
      }
    : baseIp;

  const effectiveLrCapMin = isHM ? ip.longCapMinHM : ip.longCapMinFM;
  const lrKmCap = isHM ? ip.longKmCapHM : ip.longKmCapFM;
  st.longCapMin = effectiveLrCapMin;
  const capEval = evaluatePlanCapacity({
    raceType,
    intensity: st.intensity,
    weekTemplate: tpl,
    initMileage: initKm,
    initLongRun: initLr,
    paces,
    hasRealPace: hasRealPaceData(st.paces),
  });
  const lrShareCap = capEval.lrShareCap;
  const hardLrCap = capEval.hardLrCap;
  const maxWeeklyKmByTime = capEval.maxWeeklyKmByTime;
  const peakCap = Math.max(daysCount * 5, Math.round(maxWeeklyKmByTime));

  const d30Ago = addDays(todayIso, -30);
  const rawRecent30Max = (st.activities || [])
    .filter((a) => a.date && a.date >= d30Ago)
    .reduce((m, a) => Math.max(m, Number(a.distKm) || 0), 0);
  const validRecent30 = rawRecent30Max >= initLr * 0.8 && rawRecent30Max <= initLr * 1.35 ? rawRecent30Max : initLr;
  const rollingSingleHist: Array<{ date: string; km: number }> = [
    { date: addDays(todayIso, -7), km: Math.max(initLr, validRecent30) },
    ...(st.activities || [])
      .filter((a) => a.date && a.date >= d30Ago && a.date <= todayIso && Number(a.distKm) > 0)
      .map((a) => ({ date: a.date, km: Number(a.distKm) })),
  ];
  const getMax30Single = (refDate: string): number => {
    const cutoff = addDays(refDate, -30);
    let maxKm = 0;
    for (const entry of rollingSingleHist) {
      if (entry.date >= cutoff && entry.date < refDate && entry.km > maxKm) maxKm = entry.km;
    }
    return maxKm > 0 ? maxKm : initLr;
  };
  const rollingNormalWeekHist = [initKm, initKm];

  let runningBaseKm = Math.min(initKm, peakCap);
  let runningBaseLr = Math.min(initLr, +(runningBaseKm * lrShareCap).toFixed(1), hardLrCap);
  let lastNormalPeakKm = runningBaseKm;
  let lastNormalPeakLrKm = runningBaseLr;
  let lastNormalWeekKm = runningBaseKm;
  let lastNormalWeekLrKm = runningBaseLr;
  let prevLrDurMin = Math.round((runningBaseLr * paces.easySec) / 60);
  let prevLrIntTier = 0;
  let prevWeekWasDeloadOrBRace = false;
  let prevTaperPlannedKm: number | null = null;
  let dynamicThreeWeekTaper = false;

  const phaseBucketCursor: Record<string, number> = { base: 0, build: 0, specific: 0, taper: 0, race: 0 };
  const bucketCursor: Record<string, number> = { aerobic: 0, threshold: 0, ceiling: 0, marathon: 0 };
  const extCounts: Record<string, number> = {};
  const splitMemory: SplitMemory = {};
  let lastWeekdayQ: string | null = null;
  let lastBucket: string | null = null;
  let qualityLrToggle = 0;
  let baseQualityLrCount = 0;
  let weeksSinceDeload = 0;
  let lastNormalPhase: PhaseKey | null = null;
  let lastNormalWasQualityLr = false;
  let prevWeekWasBRaceLock = false;

  const weeks: TrainingWeek[] = [];
  for (let w = 0; w < totalWeeks; w++) {
    const weekStart = addDays(startMonday, w * 7);
    const pInfo = phaseMap[w];
    let phase: PhaseKey = pInfo.phase;
    const weeksToRace = raceWeekIdx >= 0 ? raceWeekIdx - w : 99;
    const isRaceWeek = w === raceWeekIdx;
    const hasBRace = w === bRaceWeekIdx;
    const nextWeekHasBRace = bRaceWeekIdx >= 0 && w + 1 === bRaceWeekIdx;

    if (!isRaceWeek && bRaceForcesTaperAfter && bRaceWeekIdx >= 0 && w > bRaceWeekIdx) {
      phase = 'taper';
    }
    // 動態減量期：全馬實際峰值 ≥ 70 km（且總週數 ≥ 11）升級為 3 週單調遞減；< 70 km（與半馬）維持 2 週
    if (!isRaceWeek && !hasBRace && !isHM && totalWeeks >= 11 && w === totalWeeks - 3 && lastNormalPeakKm >= 70) {
      phase = 'taper';
      dynamicThreeWeekTaper = true;
    }

    const late = phase === 'base' || phase === 'build' ? isLatePhase(pInfo.weekInPhase, pInfo.totalPhaseWeeks) : false;
    const isTaper = !isRaceWeek && (phase === 'taper' || totalWeeks <= 2);

    const naturalDeloadDue =
      !isRaceWeek &&
      !isTaper &&
      !hasBRace &&
      !nextWeekHasBRace &&
      totalWeeks > 4 &&
      w < totalWeeks - 3 &&
      weeksSinceDeload + 1 >= ip.deloadCycle;
    const isDeload = naturalDeloadDue && !prevWeekWasDeloadOrBRace;
    const isBlockBridge = Boolean(pInfo.isBlockStart && w > 0 && !isDeload && !isTaper && !isRaceWeek);
    const isPostDeloadRebound = !isRaceWeek && !isTaper && !isDeload && !hasBRace && prevWeekWasDeloadOrBRace;

    if (isBlockBridge) {
      runningBaseKm = Math.max(daysCount * 5, +(runningBaseKm * 0.94).toFixed(1));
      runningBaseLr = Math.max(10, +(runningBaseLr * 0.92).toFixed(1));
    }

    const isDateInBRaceLock = (dt: string) => Boolean(bRaceDateStr && bRaceLockDays && dt && dt > bRaceDateStr && dt <= bRaceLockEndStr);

    const isPostBRaceReturn = prevWeekWasBRaceLock && !isDeload && !isTaper && !isRaceWeek && !hasBRace && !isBlockBridge;
    const isSpecificEntry = phase === 'specific' && lastNormalPhase !== null && lastNormalPhase !== 'specific';
    let isQualityLrWeek = false;
    if (!isDeload && !isTaper && !isRaceWeek && !hasBRace && !isBlockBridge && !isPostBRaceReturn) {
      if (phase === 'specific' || (phase === 'build' && tier >= 2) || (phase === 'base' && tier >= 2) || (phase === 'build' && tier === 1 && late)) {
        if (isSpecificEntry && !lastNormalWasQualityLr) {
          // 剛切換進入專項期且上一正常週為純長跑：先維持純長跑過渡一週，避免品質量暴衝
          isQualityLrWeek = false;
          qualityLrToggle = 1;
        } else {
          isQualityLrWeek = qualityLrToggle % 2 === 1;
          qualityLrToggle++;
        }
      }
    }

    const weekEndRef = addDays(weekStart, 6);
    const max30Single = getMax30Single(weekEndRef);
    const singleSessionCapKm = +(max30Single * 1.1).toFixed(1);
    const prevNorm1 = rollingNormalWeekHist[rollingNormalWeekHist.length - 1] || initKm;
    const prevNorm2 = rollingNormalWeekHist[rollingNormalWeekHist.length - 2] || initKm;
    const biweeklyCapKm = +((prevNorm1 + prevNorm2) * 1.2 - prevNorm1).toFixed(1);

    let weekTargetKm = runningBaseKm;
    let weekLrKm = runningBaseLr;
    if (isRaceWeek) {
      weekTargetKm = +(lastNormalPeakKm * 0.3).toFixed(1);
      weekLrKm = isHM ? 21.1 : 42.2;
    } else if (isTaper) {
      const taperMult =
        dynamicThreeWeekTaper && weeksToRace >= 2 ? 0.8 : weeksToRace >= 2 ? 0.78 : isHM ? 0.62 : 0.6;
      weekTargetKm = Math.min(lastNormalPeakKm * 0.82, +(lastNormalPeakKm * taperMult).toFixed(1));
      if (prevTaperPlannedKm !== null) {
        // 強制減量期單調遞減（防止 42.2k B 賽保護週後隔週反彈）
        weekTargetKm = Math.min(weekTargetKm, prevTaperPlannedKm);
      }
      weekLrKm = Math.min(
        hardLrCap * (weeksToRace >= 2 ? 0.78 : 0.62),
        singleSessionCapKm,
        +(lastNormalPeakLrKm * (weeksToRace >= 2 ? 0.78 : 0.56)).toFixed(1),
        +(weekTargetKm * 0.42).toFixed(1)
      );
    } else if (isDeload) {
      // 波浪減量週（Bompa 20–40% / 甜蜜點 25–30%）：同時比區塊高峰減 28% 並確保相對前一正常週至少減 20%
      weekTargetKm = +Math.min(lastNormalPeakKm * 0.72, lastNormalWeekKm * 0.8).toFixed(1);
      weekLrKm = Math.min(
        singleSessionCapKm,
        +Math.min(lastNormalPeakLrKm * 0.72, lastNormalWeekLrKm * 0.78).toFixed(1)
      );
    } else if (hasBRace) {
      weekTargetKm = +(lastNormalPeakKm * 0.78).toFixed(1);
      weekLrKm = Math.min(singleSessionCapKm, +(lastNormalPeakLrKm * 0.75).toFixed(1));
    } else if (isPostDeloadRebound) {
      weekTargetKm = Math.min(peakCap, +(lastNormalPeakKm * 0.99).toFixed(1));
      // 方案 A：減量後回升恢復至 lastNormalPeakLrKm（100%），仍受單次 +10%、時間上限與占比限制
      weekLrKm = Math.min(hardLrCap, singleSessionCapKm, +lastNormalPeakLrKm.toFixed(1), +(weekTargetKm * lrShareCap).toFixed(1));
      runningBaseKm = Math.max(runningBaseKm, weekTargetKm);
    } else {
      if (w > 0 && !isBlockBridge) {
        runningBaseKm = Math.min(peakCap, +(runningBaseKm * ip.slope).toFixed(1));
        runningBaseLr = Math.min(hardLrCap, singleSessionCapKm, +(runningBaseLr + ip.lrStep).toFixed(1), +(runningBaseKm * lrShareCap).toFixed(1));
      }
      const fluct = isQualityLrWeek ? 0.97 : 1.03;
      weekTargetKm = Math.min(peakCap, Math.max(runningBaseKm * 0.95, Math.min(biweeklyCapKm, +(runningBaseKm * fluct).toFixed(1))));
      weekLrKm = Math.min(hardLrCap, singleSessionCapKm, +runningBaseLr.toFixed(1), +(weekTargetKm * lrShareCap).toFixed(1));
    }

    const bRaceDayMonIdx = parsedBRace ? (parsedBRace.getDay() + 6) % 7 : -1;
    const lrSlot = isRaceWeek ? raceDayMonIdx : hasBRace ? bRaceDayMonIdx : tplLongSlot;
    let activeSlots = [...monSlots];
    if (isRaceWeek) {
      activeSlots = activeSlots.filter((s) => s < raceDayMonIdx);
      activeSlots.push(raceDayMonIdx);
    }
    if (hasBRace && !activeSlots.includes(bRaceDayMonIdx)) activeSlots.push(bRaceDayMonIdx);
    if (bRaceNextDayStr) activeSlots = activeSlots.filter((s) => addDays(weekStart, s) !== bRaceNextDayStr);

    const isResidualNewW1 = w === 0 && isFreshCreate && todayIso > weekStart;
    if (isResidualNewW1) {
      activeSlots = activeSlots.filter((s) => addDays(weekStart, s) >= todayIso);
      if (!activeSlots.length && !isRaceWeek) {
        const todayMonIdx = ((parseISODateSafe(todayIso)?.getDay() ?? 0) + 6) % 7;
        activeSlots = [todayMonIdx];
      }
    }
    activeSlots = Array.from(new Set(activeSlots)).sort((a, b) => a - b);

    const effLrSlot = activeSlots.includes(lrSlot) ? lrSlot : activeSlots[activeSlots.length - 1];
    const lrDateStr = addDays(weekStart, effLrSlot);
    const lrLockedByBRace = isDateInBRaceLock(lrDateStr);
    const slotRoles: Record<number, string> = {};
    let lrRole =
      isRaceWeek && effLrSlot === raceDayMonIdx
        ? 'race_day'
        : hasBRace && effLrSlot === bRaceDayMonIdx
          ? 'b_race'
          : getWeekendLongRunType(tier, phase, late, isQualityLrWeek, isDeload, baseQualityLrCount);
    if (phase === 'base' && isQualityLrWeek && (lrRole === 'lr_steady' || lrRole === 'lr_progression')) {
      baseQualityLrCount++;
    }
    if (lrLockedByBRace && lrRole !== 'race_day' && lrRole !== 'b_race') {
      lrRole = 'lr_pure';
      weekLrKm = Math.min(weekLrKm, +(lastNormalPeakLrKm * 0.75).toFixed(1));
    }

    const curLrIntTier = getLrIntensityTier(lrRole);
    let effLrCapMinThisWk = effectiveLrCapMin;
    if (!isDeload && !isTaper && !isRaceWeek && !hasBRace && !isPostDeloadRebound && w > 0 && curLrIntTier > prevLrIntTier && prevLrDurMin > 0) {
      // 方案 A：升階品質長跑放寬至 +8% 時間彈性，避免長跑長時間卡死
      const upgradedCapMin = Math.round(prevLrDurMin * 1.08);
      effLrCapMinThisWk = Math.min(effectiveLrCapMin, upgradedCapMin);
      const lockedAvgP = Math.round(paces.easySec * 0.72 + paces.mpSec * 0.28);
      weekLrKm = Math.min(weekLrKm, +((upgradedCapMin * 60) / lockedAvgP).toFixed(1));
    }

    slotRoles[effLrSlot] = lrRole;
    const otherSlots = activeSlots.filter((s) => s !== effLrSlot);
    const lrTakesQuality = lrRole === 'b_race' || (lrRole !== 'lr_pure' && lrRole !== 'taper_medium_lr' && lrRole !== 'race_day');

    let weekQualityBudget = 1;
    if (hasBRace || isRaceWeek || isTaper || isDeload || isBlockBridge || isResidualNewW1) {
      weekQualityBudget = 1;
    } else if (daysCount <= 3) {
      weekQualityBudget = lrTakesQuality ? 2 : 1;
    } else if (st.intensity === 'steady' || tier === 1) {
      weekQualityBudget = lrTakesQuality ? 2 : 1;
    } else {
      weekQualityBudget = 2;
    }
    let weekdayQBudget = isRaceWeek ? 1 : Math.max(0, weekQualityBudget - (lrTakesQuality ? 1 : 0));
    if (daysCount <= 3 && !hasBRace && !isTaper && !isDeload && !isRaceWeek) weekdayQBudget = Math.min(1, weekdayQBudget);
    if (isResidualNewW1) weekdayQBudget = Math.min(1, weekdayQBudget);

    let recSlot: number | null = null;
    if (daysCount >= 4 && !isRaceWeek && !isTaper && !isResidualNewW1) {
      const nextDay = (effLrSlot + 1) % 7;
      if (otherSlots.includes(nextDay) && tpl[nextDay] === 'easy') {
        recSlot = nextDay;
        slotRoles[recSlot] = 'recovery';
      }
    }
    const remSlots = otherSlots.filter((s) => s !== recSlot);

    const chosenQ: number[] = [];
    if (isRaceWeek && weekdayQBudget >= 1 && remSlots.length) {
      const safeShake = remSlots.filter((s) => raceDayMonIdx - s >= 2);
      if (safeShake.length) {
        const best = [...safeShake].sort((a, b) => Math.abs(raceDayMonIdx - a - 3) - Math.abs(raceDayMonIdx - b - 3))[0];
        chosenQ.push(best);
      }
    } else {
      const q1Available = tplQ1Slot >= 0 && remSlots.includes(tplQ1Slot) && (!isResidualNewW1 || Math.abs(tplQ1Slot - effLrSlot) >= 2);
      const q2Available = tplQ2Slot >= 0 && remSlots.includes(tplQ2Slot);
      if (q1Available && weekdayQBudget >= 1) chosenQ.push(tplQ1Slot);
      else if (weekdayQBudget >= 1 && remSlots.length) {
        const spaced = remSlots.filter((s) => getCircularDayGap(s, effLrSlot) >= 2);
        const srcPool = spaced.length ? spaced : isResidualNewW1 ? [] : remSlots;
        if (srcPool.length) {
          chosenQ.push([...srcPool].sort((a, b) => getCircularDayGap(b, effLrSlot) - getCircularDayGap(a, effLrSlot))[0]);
        }
      }
      if (q2Available && weekdayQBudget >= 2 && !chosenQ.includes(tplQ2Slot)) chosenQ.push(tplQ2Slot);
    }

    const bucketPlan = getWeekdayQualityBucketPlan(tier, phase, late, weeksToRace, raceType, Boolean(splitMemory.thresholdAtCeiling));
    const finalChosenQ: number[] = [];
    const usedThisWeekRoles = new Set([lrRole]);
    const usedThisWeekBuckets = new Set<string>();
    const usedThisWeekZones = new Set<string>();
    const lrZone = getRolePaceZone(lrRole);
    if (lrZone !== 'easy') usedThisWeekZones.add(lrZone);

    chosenQ.forEach((s) => {
      const sDate = addDays(weekStart, s);
      if (isDateInBRaceLock(sDate)) {
        slotRoles[s] = 'post_race_easy';
        return;
      }
      const blockCeiling = isDeload || hasBRace || isBlockBridge || lastBucket === 'ceiling';
      const res = pickQualityFromBuckets({
        bucketPlan,
        phase,
        weeksToRace,
        raceType,
        phaseBucketCursor,
        bucketCursor,
        lastWeekdayQ,
        lastBucket,
        usedThisWeekRoles,
        usedThisWeekBuckets,
        usedThisWeekZones,
        blockCeiling,
      });
      if (!res) {
        slotRoles[s] = 'easy_pure';
        return;
      }
      lastWeekdayQ = res.role;
      lastBucket = res.bucket;
      usedThisWeekRoles.add(res.role);
      usedThisWeekBuckets.add(res.bucket);
      if (res.zone && res.zone !== 'easy') usedThisWeekZones.add(res.zone);
      slotRoles[s] = res.role;
      finalChosenQ.push(s);
    });

    const dayBeforeLr = (effLrSlot + 6) % 7;
    const candidateStrides = remSlots.filter((s) => {
      if (slotRoles[s]) return false;
      const sDate = addDays(weekStart, s);
      return !isDateInBRaceLock(sDate) && !isRaceWeek;
    });
    const stridesSlot = candidateStrides.includes(dayBeforeLr)
      ? dayBeforeLr
      : candidateStrides.length
        ? [...candidateStrides].sort((a, b) => {
            const distA = (effLrSlot - a + 7) % 7;
            const distB = (effLrSlot - b + 7) % 7;
            // 避免長跑隔天（距離=6）優先排在長跑前 1~2 天
            const scoreA = distA === 6 ? 99 : distA;
            const scoreB = distB === 6 ? 99 : distB;
            return scoreA - scoreB;
          })[0]
        : -1;
    remSlots.forEach((s) => {
      if (!slotRoles[s]) {
        const sDate = addDays(weekStart, s);
        if (isDateInBRaceLock(sDate)) slotRoles[s] = 'post_race_easy';
        else if (isRaceWeek) slotRoles[s] = 'race_easy';
        else if (s === stridesSlot) slotRoles[s] = 'easy_strides';
        else slotRoles[s] = 'easy_pure';
      }
    });

    const returnSoftMult = isPostBRaceReturn ? 0.76 : isPostDeloadRebound ? 0.94 : isSpecificEntry ? 0.85 : 1.0;
    const baseIntervalScale = (isDeload ? 0.72 : lrTakesQuality ? (daysCount <= 3 ? 0.82 : 0.9) : 1.0) * ip.durScale * returnSoftMult;
    const progressP = pInfo.totalPhaseWeeks > 1 ? (pInfo.weekInPhase - 1) / (pInfo.totalPhaseWeeks - 1) : 0.6;
    const builtBySlot: Record<number, WorkoutItem> = {};
    let usedKm = 0;

    let q1BuiltDur = ip.qCapMin;
    finalChosenQ.forEach((s, qi) => {
      const qRole = slotRoles[s];
      const qExt = extCounts[qRole] || 0;
      if (!isDeload && !isPostBRaceReturn) extCounts[qRole] = qExt + 1;
      const slotQCap = qi === 0 ? ip.qCapMin : Math.min(ip.qCapMin, Math.max(Math.round(ip.qCapMin * 0.82), q1BuiltDur));
      const qScale = qi === 0 ? baseIntervalScale : baseIntervalScale * 0.85;
      builtBySlot[s] = buildWorkoutItem({
        id: `w${w}_q${qi}`,
        date: addDays(weekStart, s),
        dayLabel: WEEK_DAYS_MON[s],
        role: qRole,
        phase,
        tier,
        paces,
        targetKm: 8,
        extIdx: qExt,
        scaleFactor: qScale,
        st,
        ip,
        easyMinMin: ip.easyMinMin,
        easyMaxMin: ip.easyMaxMin,
        qCapMin: slotQCap,
        lrCapMin: effLrCapMinThisWk,
        lrKmCap,
        weekRefKm: weekTargetKm,
        daysCount,
        isDeload,
        isSoftReturn: isPostBRaceReturn,
        isTaper,
        progressP,
        splitMemory,
        weeksToRace,
      });
      if (qi === 0) q1BuiltDur = Math.min(ip.qCapMin, builtBySlot[s].durationMin || ip.qCapMin);
      // 單次 +10% 保護（Frandsen & Nielsen 2025）：平日品質課整趟總距離亦受過去 30 天最長單次跑 +10% 約束
      const qWoBuilt = builtBySlot[s];
      const qSingleCap = +(getMax30Single(qWoBuilt.date) * 1.1).toFixed(1);
      if (qWoBuilt.distKm > qSingleCap && Array.isArray(qWoBuilt.steps)) {
        const wuStep = qWoBuilt.steps.find((x) => x.kind === 'warmup');
        const cdStep = qWoBuilt.steps.find((x) => x.kind === 'cooldown');
        const trimWuCd = (step: WorkoutStep | undefined, minM: number) => {
          if (!step || !step.label || qWoBuilt.distKm <= qSingleCap) return;
          const m = /(\d+(?:\.\d+)?)\s*分鐘/.exec(step.label);
          if (!m) return;
          const origM = Number(m[1]);
          const excessKm = qWoBuilt.distKm - qSingleCap;
          const pSec = step.paceSec || paces.easySec;
          const cutM = Math.ceil((excessKm * pSec) / 60);
          const nextM = Math.max(minM, origM - cutM);
          if (nextM < origM) {
            step.label = step.label.replace(/(\d+(?:\.\d+)?)\s*分鐘/, `${nextM} 分鐘`);
            qWoBuilt.distKm = calcStepsExactKm(qWoBuilt.steps || [], qWoBuilt.paceSec);
            qWoBuilt.durationMin = calcStepsExactMin(qWoBuilt.steps || [], qWoBuilt.paceSec);
          }
        };
        trimWuCd(wuStep, 6);
        trimWuCd(cdStep, 5);
        if (qWoBuilt.distKm > qSingleCap) {
          const intStep = qWoBuilt.steps.find((x) => x.kind === 'interval' && x.repeat && x.repeat >= 2);
          if (intStep && intStep.repeat) {
            while (intStep.repeat > 1 && qWoBuilt.distKm > qSingleCap) {
              intStep.repeat--;
              qWoBuilt.distKm = calcStepsExactKm(qWoBuilt.steps, qWoBuilt.paceSec);
              qWoBuilt.durationMin = calcStepsExactMin(qWoBuilt.steps, qWoBuilt.paceSec);
              const wMinM = /(\d+(?:\.\d+)?)\s*分鐘/.exec(intStep.workDur || '');
              if (wMinM) qWoBuilt.qualityWorkMin = Math.max(0, Math.round(intStep.repeat * Number(wMinM[1])));
            }
          }
        }
        if (qWoBuilt.distKm > qSingleCap) {
          const mStep = qWoBuilt.steps.find((x) => x.kind === 'main' && x.duration);
          const minM = mStep?.duration ? /(\d+(?:\.\d+)?)\s*分鐘/.exec(mStep.duration) : null;
          if (mStep && mStep.duration && minM) {
            const pSec = mStep.paceSec || qWoBuilt.paceSec || paces.mpSec;
            const cutM = Math.ceil(((qWoBuilt.distKm - qSingleCap) * pSec) / 60);
            const nextM = Math.max(8, Number(minM[1]) - cutM);
            mStep.duration = mStep.duration.replace(/(\d+(?:\.\d+)?)\s*分鐘/, `${nextM} 分鐘`);
            qWoBuilt.qualityWorkMin =
              qWoBuilt.role === 'steady_state' || qWoBuilt.role === 'steady_state_light'
                ? Math.round(nextM * 0.5)
                : nextM;
            qWoBuilt.distKm = calcStepsExactKm(qWoBuilt.steps, qWoBuilt.paceSec);
            qWoBuilt.durationMin = calcStepsExactMin(qWoBuilt.steps, qWoBuilt.paceSec);
          }
        }
      }
      usedKm += qWoBuilt.distKm;
    });

    if (recSlot !== null) {
      const recDate = addDays(weekStart, recSlot);
      const isPostLock = isDateInBRaceLock(recDate);
      const recCapMin = getRecoveryDurCapMin(weekTargetKm, { isDeload, isTaper, isPostRaceLock: isPostLock });
      const recTargetKm = isDeload || isTaper ? 4.5 : Math.max(5.5, +(((recCapMin * 0.85) * 60) / paces.recSec).toFixed(1));
      builtBySlot[recSlot] = buildWorkoutItem({
        id: `w${w}_rec`,
        date: recDate,
        dayLabel: WEEK_DAYS_MON[recSlot],
        role: isPostLock ? 'post_race_easy' : 'recovery',
        phase,
        tier,
        paces,
        targetKm: recTargetKm,
        extIdx: 0,
        scaleFactor: 1.0,
        st,
        ip,
        easyMinMin: ip.easyMinMin,
        easyMaxMin: ip.easyMaxMin,
        qCapMin: ip.qCapMin,
        lrCapMin: effLrCapMinThisWk,
        lrKmCap,
        weekRefKm: weekTargetKm,
        daysCount,
        isDeload,
        isTaper,
        progressP,
        splitMemory,
        weeksToRace,
      });
      usedKm += builtBySlot[recSlot].distKm;
    }

    const easySlots = activeSlots.filter((s) => s !== effLrSlot && !builtBySlot[s]);
    const estEasyBudget = Math.max(easySlots.length * 4.0, weekTargetKm - usedKm - weekLrKm);
    const perEasy = easySlots.length ? +(estEasyBudget / easySlots.length).toFixed(1) : 0;
    easySlots.forEach((s, ei) => {
      builtBySlot[s] = buildWorkoutItem({
        id: `w${w}_e${ei}`,
        date: addDays(weekStart, s),
        dayLabel: WEEK_DAYS_MON[s],
        role: slotRoles[s],
        phase,
        tier,
        paces,
        targetKm: perEasy,
        extIdx: 0,
        scaleFactor: 1.0,
        st,
        ip,
        easyMinMin: ip.easyMinMin,
        easyMaxMin: ip.easyMaxMin,
        qCapMin: ip.qCapMin,
        lrCapMin: effLrCapMinThisWk,
        lrKmCap,
        weekRefKm: weekTargetKm,
        daysCount,
        isDeload,
        isTaper,
        allowStrides: slotRoles[s] === 'easy_strides',
        progressP,
        splitMemory,
        weeksToRace,
      });
      usedKm += builtBySlot[s].distKm;
    });

    const weekHasBRaceLock = activeSlots.some((s) => isDateInBRaceLock(addDays(weekStart, s)));
    // 修正順序 Bug：在計算長跑占比上限前，先將週量差額補進非恢復輕鬆跑（絕不把長跑隔天恢復跑灌爆成 12 km！）
    if (!isRaceWeek && !isTaper && !isDeload && !hasBRace && !weekHasBRaceLock && !isResidualNewW1) {
      let preDeficit = +(weekTargetKm - weekLrKm - usedKm).toFixed(1);
      if (preDeficit > 1.0 && easySlots.length) {
        const easyMaxKm = +(((ip.easyMaxMin || 75) * 60) / paces.easySec).toFixed(1);
        for (const s of easySlots) {
          if (preDeficit <= 0.8) break;
          const eWo = builtBySlot[s];
          if (!eWo || eWo.role === 'post_race_easy' || !Array.isArray(eWo.steps)) continue;
          const roomKm = +(easyMaxKm - eWo.distKm).toFixed(1);
          if (roomKm < 0.8) continue;
          const addKm = Math.min(preDeficit, roomKm);
          const addMin = Math.round((addKm * paces.easySec) / 60);
          const mainStep = eWo.steps.find((x) => x.kind === 'main' && x.duration);
          const mMin = mainStep?.duration ? /(\d+(?:\.\d+)?)\s*分鐘/.exec(mainStep.duration) : null;
          if (mainStep && mainStep.duration && mMin && addMin > 0) {
            const nextMin = Number(mMin[1]) + addMin;
            mainStep.duration = mainStep.duration.replace(/(\d+(?:\.\d+)?)\s*分鐘/, `${nextMin} 分鐘`);
            const prevKm = eWo.distKm;
            eWo.distKm = calcStepsExactKm(eWo.steps, paces.easySec);
            eWo.durationMin = calcStepsExactMin(eWo.steps, paces.easySec);
            const delta = Math.max(0, +(eWo.distKm - prevKm).toFixed(1));
            usedKm += delta;
            preDeficit = +(preDeficit - delta).toFixed(1);
          }
        }
      }
    }

    // 解開向下連鎖鎖：若平日品質課因主課安全上限偏短、導致週量尚有缺口，
    // 在計算長跑占比上限前，先把純有氧暖身（≤22分）／收操（≤18分）補進品質課（嚴格 ≤ qCapMin 與單次 +10% 上限），
    // 完全不增加高強度作業量，反而提升 Z1 有氧比例並避免長跑被比例上限誤砍。
    if (!isRaceWeek && !isTaper && !isDeload && !hasBRace && !weekHasBRaceLock && !isResidualNewW1 && finalChosenQ.length) {
      let preQDeficit = +(weekTargetKm - weekLrKm - usedKm).toFixed(1);
      if (preQDeficit > 1.0) {
        let q1Dur = builtBySlot[finalChosenQ[0]]?.durationMin || ip.qCapMin;
        finalChosenQ.forEach((s, qi) => {
          if (preQDeficit <= 0.8) return;
          const qWo = builtBySlot[s];
          if (!qWo || !Array.isArray(qWo.steps)) return;
          const qCapSingle = +(getMax30Single(qWo.date) * 1.1).toFixed(1);
          const slotCap = qi === 0 ? ip.qCapMin : Math.min(ip.qCapMin, q1Dur);
          const availMin = Math.max(0, slotCap - (qWo.durationMin || 0));
          if (availMin < 4 || qWo.distKm >= qCapSingle - 0.5) return;
          const wuStep = qWo.steps.find((x) => x.kind === 'warmup');
          const cdStep = qWo.steps.find((x) => x.kind === 'cooldown');
          const origWuLabel = wuStep?.label;
          const origCdLabel = cdStep?.label;
          const needMin = Math.round((preQDeficit * paces.easySec) / 60);
          let remBudget = Math.min(availMin, Math.max(0, needMin));
          let addMin = 0;
          if (wuStep && wuStep.label && remBudget >= 2) {
            const m = /(\d+)\s*分鐘/.exec(wuStep.label);
            if (m && Number(m[1]) < 22) {
              const inc = Math.min(22 - Number(m[1]), Math.ceil(remBudget * 0.55));
              if (inc > 0) {
                wuStep.label = `${Number(m[1]) + inc} 分鐘暖身`;
                addMin += inc;
                remBudget -= inc;
              }
            }
          }
          if (cdStep && cdStep.label && remBudget >= 2) {
            const m = /(\d+)\s*分鐘/.exec(cdStep.label);
            if (m && Number(m[1]) < 18) {
              const inc = Math.min(18 - Number(m[1]), remBudget);
              if (inc > 0) {
                cdStep.label = `${Number(m[1]) + inc} 分鐘收操`;
                addMin += inc;
                remBudget -= inc;
              }
            }
          }
          if (addMin > 0) {
            const prevKm = qWo.distKm;
            const nextKm = calcStepsExactKm(qWo.steps, qWo.paceSec);
            if (nextKm <= qCapSingle) {
              qWo.distKm = nextKm;
              qWo.durationMin = calcStepsExactMin(qWo.steps, qWo.paceSec);
              const newWuM = wuStep?.label ? /(\d+)\s*分鐘/.exec(wuStep.label) : null;
              if (newWuM && qWo.lead) {
                qWo.lead = qWo.lead.replace(/^\d+\s*分鐘暖身後/, `${newWuM[1]} 分鐘暖身後`);
              }
              if (qi === 0) q1Dur = qWo.durationMin;
              const delta = Math.max(0, +(qWo.distKm - prevKm).toFixed(1));
              usedKm += delta;
              preQDeficit = +(preQDeficit - delta).toFixed(1);
            } else {
              if (wuStep && origWuLabel !== undefined) wuStep.label = origWuLabel;
              if (cdStep && origCdLabel !== undefined) cdStep.label = origCdLabel;
            }
          }
        });
      }
    }

    const otherRealKm = usedKm;
    const shareKmCapThisWk = otherRealKm > 0 ? +(otherRealKm * (lrShareCap / Math.max(0.1, 1 - lrShareCap))).toFixed(1) : lrKmCap;
    const taperLrBudget = isTaper ? Math.max(5, +(weekTargetKm - otherRealKm).toFixed(1)) : lrKmCap;
    const lrSingleCap = +(getMax30Single(lrDateStr) * 1.1).toFixed(1);
    const finalTargetLrKm =
      isRaceWeek || hasBRace
        ? weekLrKm
        : isTaper
          ? Math.max(5, +Math.min(weekLrKm, lrKmCap, taperLrBudget, lrSingleCap).toFixed(1))
          : Math.max(isDeload ? 6 : 8, +Math.min(weekLrKm, lrKmCap, shareKmCapThisWk, lrSingleCap).toFixed(1));

    const lrExt = extCounts[lrRole] || 0;
    if (!isDeload) extCounts[lrRole] = lrExt + 1;
    builtBySlot[effLrSlot] = buildWorkoutItem({
      id: `w${w}_lr`,
      date: lrDateStr,
      dayLabel: WEEK_DAYS_MON[effLrSlot],
      role: lrRole,
      phase,
      tier,
      paces,
      targetKm: finalTargetLrKm,
      extIdx: lrExt,
      scaleFactor: baseIntervalScale,
      st,
      ip,
      isBRace: hasBRace && effLrSlot === bRaceDayMonIdx,
      easyMinMin: ip.easyMinMin,
      easyMaxMin: ip.easyMaxMin,
      qCapMin: ip.qCapMin,
      lrCapMin: effLrCapMinThisWk,
      lrKmCap,
      weekRefKm: otherRealKm + finalTargetLrKm,
      daysCount,
      isDeload,
      isTaper,
      progressP,
      splitMemory,
      weeksToRace,
    });
    if (!isRaceWeek) usedKm += builtBySlot[effLrSlot].distKm;

    if (!isRaceWeek && !isTaper && !isDeload && !hasBRace && !weekHasBRaceLock && !isResidualNewW1) {
      let deficit = +(weekTargetKm - usedKm).toFixed(1);
      // 恢復跑維持真正恢復功能（≤ 45 分鐘），不再被差額灌爆成 12 km；差額優先給平日輕鬆跑與品質課暖收
      if (deficit > 1.2 && easySlots.length) {
        const easyMaxKm = +(((ip.easyMaxMin || 75) * 60) / paces.easySec).toFixed(1);
        for (const s of easySlots) {
          if (deficit <= 1.0) break;
          const eWo = builtBySlot[s];
          if (!eWo || !Array.isArray(eWo.steps)) continue;
          const roomKm = +(easyMaxKm - eWo.distKm).toFixed(1);
          if (roomKm < 0.8) continue;
          const addMin = Math.round((Math.min(deficit, roomKm) * paces.easySec) / 60);
          const mainStep = eWo.steps.find((x) => x.kind === 'main' && x.duration);
          const mMin = mainStep?.duration ? /(\d+(?:\.\d+)?)\s*分鐘/.exec(mainStep.duration) : null;
          if (mainStep && mainStep.duration && mMin && addMin > 0) {
            mainStep.duration = mainStep.duration.replace(/(\d+(?:\.\d+)?)\s*分鐘/, `${Number(mMin[1]) + addMin} 分鐘`);
            const prevKm = eWo.distKm;
            eWo.distKm = calcStepsExactKm(eWo.steps, paces.easySec);
            eWo.durationMin = calcStepsExactMin(eWo.steps, paces.easySec);
            usedKm += Math.max(0, +(eWo.distKm - prevKm).toFixed(1));
            deficit = +(weekTargetKm - usedKm).toFixed(1);
          }
        }
      }
      if (deficit > 1.2 && recSlot !== null && builtBySlot[recSlot] && builtBySlot[recSlot].role === 'recovery') {
        const recWo = builtBySlot[recSlot];
        const recCapMin = getRecoveryDurCapMin(weekTargetKm, { isDeload, isTaper });
        const mainStep = recWo.steps?.find((x) => x.kind === 'main' && x.duration);
        const mMin = mainStep?.duration ? /(\d+(?:\.\d+)?)\s*分鐘/.exec(mainStep.duration) : null;
        if (mainStep && mainStep.duration && mMin && Number(mMin[1]) < recCapMin) {
          const roomMin = recCapMin - Number(mMin[1]);
          const needMin = Math.round((deficit * paces.recSec) / 60);
          const addMin = Math.min(roomMin, Math.max(0, needMin));
          if (addMin >= 3) {
            mainStep.duration = mainStep.duration.replace(/(\d+(?:\.\d+)?)\s*分鐘/, `${Number(mMin[1]) + addMin} 分鐘`);
            const prevKm = recWo.distKm;
            recWo.distKm = calcStepsExactKm(recWo.steps, paces.recSec);
            recWo.durationMin = calcStepsExactMin(recWo.steps, paces.recSec);
            usedKm += Math.max(0, +(recWo.distKm - prevKm).toFixed(1));
            deficit = +(weekTargetKm - usedKm).toFixed(1);
          }
        }
      }
      if (deficit > 1.2 && finalChosenQ.length) {
        let q1FinalDur = builtBySlot[finalChosenQ[0]]?.durationMin || ip.qCapMin;
        finalChosenQ.forEach((s, qi) => {
          if (deficit <= 1.0) return;
          const qWo = builtBySlot[s];
          if (!qWo || !Array.isArray(qWo.steps)) return;
          const qCapSingle = +(getMax30Single(qWo.date) * 1.1).toFixed(1);
          const slotCap = qi === 0 ? ip.qCapMin : Math.min(ip.qCapMin, q1FinalDur);
          const availMin = Math.max(0, slotCap - (qWo.durationMin || 0));
          if (availMin < 4 || qWo.distKm >= qCapSingle - 0.5) return;
          const wuStep = qWo.steps.find((x) => x.kind === 'warmup');
          const cdStep = qWo.steps.find((x) => x.kind === 'cooldown');
          const origWuLabel = wuStep?.label;
          const origCdLabel = cdStep?.label;
          let addMin = 0;
          if (wuStep && wuStep.label && availMin - addMin >= 3) {
            const m = /(\d+)\s*分鐘/.exec(wuStep.label);
            if (m && Number(m[1]) < 15) {
              const inc = Math.min(15 - Number(m[1]), availMin - addMin);
              wuStep.label = `${Number(m[1]) + inc} 分鐘暖身`;
              addMin += inc;
            }
          }
          if (cdStep && cdStep.label && availMin - addMin >= 2) {
            const m = /(\d+)\s*分鐘/.exec(cdStep.label);
            if (m && Number(m[1]) < 12) {
              const inc = Math.min(12 - Number(m[1]), availMin - addMin);
              cdStep.label = `${Number(m[1]) + inc} 分鐘收操`;
              addMin += inc;
            }
          }
          if (addMin > 0) {
            const prevKm = qWo.distKm;
            const nextKm = calcStepsExactKm(qWo.steps, qWo.paceSec);
            if (nextKm <= qCapSingle) {
              qWo.distKm = nextKm;
              qWo.durationMin = calcStepsExactMin(qWo.steps, qWo.paceSec);
              const newWuM = wuStep?.label ? /(\d+)\s*分鐘/.exec(wuStep.label) : null;
              if (newWuM && qWo.lead) {
                qWo.lead = qWo.lead.replace(/^\d+\s*分鐘暖身後/, `${newWuM[1]} 分鐘暖身後`);
              }
              if (qi === 0) q1FinalDur = qWo.durationMin;
              usedKm += Math.max(0, +(qWo.distKm - prevKm).toFixed(1));
              deficit = +(weekTargetKm - usedKm).toFixed(1);
            } else {
              if (wuStep && origWuLabel !== undefined) wuStep.label = origWuLabel;
              if (cdStep && origCdLabel !== undefined) cdStep.label = origCdLabel;
            }
          }
        });
      }
    }

    const workouts = activeSlots.map((s) => builtBySlot[s]).filter(Boolean);
    workouts.forEach((x) => {
      x.priority = false;
      x.priorityLabel = '';
    });
    const isLightWeek = isRaceWeek || isTaper || isDeload || hasBRace || weekHasBRaceLock;
    const coreCandidates = [
      ...workouts.filter((x) => x.type === 'race' || x.type === 'b-race'),
      ...workouts.filter((x) => x.type === 'quality'),
      ...workouts.filter((x) => x.type === 'long'),
    ];
    coreCandidates.slice(0, isLightWeek ? 1 : 2).forEach((wo, idx) => {
      wo.priority = true;
      if (wo.type === 'race') wo.priorityLabel = '比賽日';
      else if (wo.type === 'b-race') wo.priorityLabel = 'B 級賽事';
      else wo.priorityLabel = idx === 0 ? '主品質' : '次品質';
    });

    if (!isRaceWeek && !hasBRace) enforceWeekly8020Guardrail(workouts, paces, phase);
    if (w === 0 && workouts.length) workouts[0].featured = true;

    const plannedActualKm = +workouts.reduce((sum, x) => sum + (x.type === 'race' ? 0 : x.distKm), 0).toFixed(1);
    const plannedActualMin = workouts.reduce((sum, x) => sum + (x.durationMin || 0), 0);
    const lrBuilt = builtBySlot[effLrSlot];

    // 寫入當週所有非正賽課表的實際日期與距離，供後續真正的 30 天滑動窗口檢查
    if (!isRaceWeek) {
      for (const wo of workouts) {
        if (wo.type !== 'race' && wo.date && wo.distKm > 0) {
          rollingSingleHist.push({ date: wo.date, km: wo.distKm });
        }
      }
    }
    if (isTaper) {
      prevTaperPlannedKm = prevTaperPlannedKm === null ? Math.round(plannedActualKm) : Math.min(prevTaperPlannedKm, Math.round(plannedActualKm));
    }
    if (!isRaceWeek && !isTaper && !isDeload && !hasBRace && !weekHasBRaceLock && !isResidualNewW1) {
      rollingNormalWeekHist.push(plannedActualKm);
      lastNormalPeakKm = Math.max(lastNormalPeakKm, plannedActualKm);
      lastNormalWeekKm = plannedActualKm;
      if (lrBuilt && lrBuilt.type === 'long') {
        lastNormalPeakLrKm = Math.max(lastNormalPeakLrKm, lrBuilt.distKm);
        lastNormalWeekLrKm = lrBuilt.distKm;
        prevLrDurMin = lrBuilt.durationMin || prevLrDurMin;
        prevLrIntTier = curLrIntTier;
      }
      weeksSinceDeload++;
      prevWeekWasDeloadOrBRace = false;
      prevWeekWasBRaceLock = false;
      lastNormalPhase = phase;
      lastNormalWasQualityLr = lrTakesQuality;
    } else if (isDeload || hasBRace) {
      weeksSinceDeload = 0;
      prevWeekWasDeloadOrBRace = true;
      prevWeekWasBRaceLock = hasBRace;
    } else if (weekHasBRaceLock) {
      weeksSinceDeload = 0;
      prevWeekWasDeloadOrBRace = true;
      prevWeekWasBRaceLock = true;
    } else if (isResidualNewW1) {
      weeksSinceDeload = 0;
      prevWeekWasDeloadOrBRace = false;
      prevWeekWasBRaceLock = false;
    }

    const totalKmDisplay = isRaceWeek ? Math.round(plannedActualKm + (isHM ? 21.1 : 42.2)) : Math.round(plannedActualKm);
    weeks.push({
      weekNum: w + 1,
      startDate: weekStart,
      phaseKey: phase,
      latePhase: late,
      blockLabel: pInfo.blockLabel || '',
      isDeload,
      isPostDeloadRebound,
      isResidualNew: isResidualNewW1,
      hasBRace,
      hasBRaceRecovery: weekHasBRaceLock,
      isBlockBridge,
      isPeak: false,
      subtitle: '',
      plannedKm: totalKmDisplay,
      plannedMin: plannedActualMin,
      totalKm: totalKmDisplay,
      totalMin: plannedActualMin,
      actualKm: 0,
      restOverrideCount: 0,
      workouts,
    });
  }

  let actualPeakKm = 0;
  if (totalWeeks > 3) {
    let peakIdx = -1;
    let bestKm = -1;
    weeks.forEach((w, idx) => {
      if (w.phaseKey !== 'taper' && w.phaseKey !== 'race' && !w.hasBRace && !w.isDeload && !w.isResidualNew && w.plannedKm >= bestKm) {
        bestKm = w.plannedKm;
        peakIdx = idx;
      }
    });
    if (peakIdx < 0) {
      weeks.forEach((w, idx) => {
        if (w.phaseKey !== 'taper' && w.phaseKey !== 'race' && !w.hasBRace && !w.isDeload && w.plannedKm >= bestKm) {
          bestKm = w.plannedKm;
          peakIdx = idx;
        }
      });
    }
    if (peakIdx >= 0) {
      weeks[peakIdx].isPeak = true;
      actualPeakKm = bestKm;
    }
  } else if (weeks.length) {
    const fullNonRace = weeks.filter((w) => w.phaseKey !== 'race' && !w.isResidualNew);
    actualPeakKm = fullNonRace.length
      ? Math.max(...fullNonRace.map((w) => w.plannedKm))
      : Math.max(...weeks.map((w) => w.plannedKm));
  }

  const warnMsgs: string[] = [];
  if (lowBaseGap) {
    warnMsgs.push(
      `保守銜接保護：目前進場跑量（週 ${initKm}k／長跑 ${initLr}k／每週 ${daysCount} 天）偏低，引擎已自動切換保守爬升斜率與 3 週波浪減量以降低受傷風險。`
    );
  }
  const hasTimeCapWarn = totalWeeks > 3 && actualPeakKm > 0 && maxWeeklyKmByTime < initKm - 2;
  if (hasTimeCapWarn) {
    warnMsgs.push(
      `時間預算提醒：依每週 ${daysCount} 天與科學上限（長跑 ≤${effectiveLrCapMin}分/${lrKmCap}k、品質 ≤${ip.qCapMin}分），安全週量上限約 ${Math.round(maxWeeklyKmByTime)} km（實際最高週量約 ${actualPeakKm} km），若想貼近 ${initKm} km 建議多排 1 天有氧跑。`
    );
  } else if (totalWeeks > 3 && actualPeakKm > 0 && actualPeakKm < initKm - 3) {
    warnMsgs.push(
      `週量上限提醒：起始週量設為 ${initKm} km，但受限於單次長跑占比、起始長跑（${initLr}k）保護或課表時間上限（長跑 ≤${effectiveLrCapMin}分、品質 ≤${ip.qCapMin}分），實際最高週量約 ${actualPeakKm} km。若想貼近設定值，可增加每週跑步天數或調整起始長跑與強度。`
    );
  }
  const firstWk = weeks[0];
  if (firstWk?.isResidualNew && firstWk.plannedKm < initKm - 3) {
    warnMsgs.push(
      `首週殘週說明：第 1 週從今天起僅排入本週剩餘 ${firstWk.workouts.length} 課（${firstWk.plannedKm} km，未含本週已過日期），${
        weeks.length > 1 ? '完整週跑量將於第 2 週起依設定展開。' : '故低於起始週量設定。'
      }`
    );
  }
  st.planCapacityWarning = warnMsgs.join(' ');

  weeks.forEach((w) => {
    if (w.phaseKey === 'race') {
      w.subtitle = '比賽週 · 準備起飛！';
      return;
    }
    if (w.hasBRace) {
      w.subtitle = `B 級賽事週 · ${st.bRace || '以賽代練'}`;
      return;
    }
    const baseName =
      w.phaseKey === 'taper' ? '減量調整週' : w.phaseKey === 'specific' ? '專項高峰週' : w.phaseKey === 'build' ? '門檻建構週' : '基礎打底週';
    const blkPrefix = w.blockLabel ? `${w.blockLabel} · ` : '';
    const suffix = w.hasBRaceRecovery
      ? ' · 賽後品質鎖定恢復'
      : w.isBlockBridge
        ? ' · 換期銜接週'
        : w.isPeak
          ? ' · 巔峰跑量'
          : w.isDeload
            ? ' · 波浪減量'
            : w.isPostDeloadRebound
              ? ' · 波浪回升推進'
              : w.latePhase && (w.phaseKey === 'base' || w.phaseKey === 'build')
                ? ' · 後期過渡'
                : '';
    const residualNote = w.isResidualNew ? ` · 殘週（剩餘 ${w.workouts.length} 課）` : '';
    w.subtitle = blkPrefix + baseName + suffix + residualNote;
  });

  return weeks;
}

export function rebuildFutureKeepingCompleted(
  st: AppState,
  opts: { isFreshCreate?: boolean; todayIso?: string } = {}
): AppState {
  const today = opts.todayIso || todayStr();
  const curMon = getMondayOfWeek(today);
  const restSet = new Set(Array.isArray(st.restOverrideDates) ? st.restOverrideDates : []);
  const fresh = buildTrainingPlan(st, { isFreshCreate: Boolean(opts.isFreshCreate), todayIso: today });

  if (restSet.size) {
    fresh.forEach((w) => {
      const before = w.workouts.length;
      w.workouts = w.workouts.filter((wo) => !restSet.has(wo.date));
      w.restOverrideCount = Math.max(0, before - w.workouts.length);
      if (w.workouts.length !== before) recomputeWeekLedgers(w, st.raceType);
    });
  }

  if (!st.weeks || !st.weeks.length) {
    st.weeks = fresh;
    st.currentWeekIdx = 0;
    st.selectedWeekIdx = 0;
    return st;
  }

  const pastWeeks = st.weeks.filter((w) => w.startDate && w.startDate < curMon);
  const lockedByDate: Record<string, WorkoutItem> = {};
  st.weeks.forEach((w) => {
    (w.workouts || []).forEach((wo) => {
      if (wo.date && (wo.date < today || wo.completed || wo.realActivity)) {
        lockedByDate[wo.date] = wo;
      }
    });
  });

  const mergedFuture = fresh.map((w) => {
    const wkEnd = addDays(w.startDate, 6);
    const byDate: Record<string, WorkoutItem> = {};
    let lockedCountInWk = 0;
    let lockedOffTemplate = false;
    Object.entries(lockedByDate).forEach(([dt, wo]) => {
      if (dt >= w.startDate && dt <= wkEnd) {
        byDate[dt] = wo;
        lockedCountInWk++;
        const dIdx = ((parseISODateSafe(dt)?.getDay() ?? 0) + 6) % 7;
        if (st.weekTemplate && st.weekTemplate[dIdx] === 'rest') lockedOffTemplate = true;
      }
    });
    let replacedFutureCount = 0;
    w.workouts.forEach((wo) => {
      if (!wo.date || byDate[wo.date] || wo.date < today) return;
      byDate[wo.date] = wo;
      replacedFutureCount++;
    });
    const combined = Object.values(byDate).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
    const isCurWk = today >= w.startDate && today <= wkEnd;
    const outWk: TrainingWeek = {
      ...w,
      hasMixedFreeze: Boolean(isCurWk && lockedCountInWk > 0 && (lockedOffTemplate || replacedFutureCount > 0)),
      workouts: combined,
    };
    recomputeWeekLedgers(outWk, st.raceType);
    return outWk;
  });

  const allWeeks = [...pastWeeks, ...mergedFuture].map((w, idx) => ({ ...w, weekNum: idx + 1 }));
  st.weeks = allWeeks;
  const curIdx = allWeeks.findIndex((w) => today >= w.startDate && today <= addDays(w.startDate, 6));
  if (curIdx >= 0) {
    st.currentWeekIdx = curIdx;
    st.selectedWeekIdx = Math.min(st.selectedWeekIdx, Math.max(0, allWeeks.length - 1));
  } else {
    st.currentWeekIdx = Math.min(st.currentWeekIdx, Math.max(0, allWeeks.length - 1));
    st.selectedWeekIdx = Math.min(st.selectedWeekIdx, Math.max(0, allWeeks.length - 1));
  }
  return st;
}

/**
 * Re-evaluates residual Week 1 metadata, peak-week badge placement, and
 * `planCapacityWarning` on an existing (localStorage / backup / cloud-restored)
 * plan without altering any workout items or completed records.
 */
export function refreshPlanMetadata(st: AppState, todayIso?: string): AppState {
  if (!st.weeks || !st.weeks.length) return st;
  const refToday = todayIso || todayStr();
  const raceType: RaceType = st.raceType || 'FM';
  const isHM = raceType === 'HM';
  const paces = getPlanPaceSet(st, refToday);
  const baseIp = getIntensityParams(st.intensity);
  const tpl = Array.isArray(st.weekTemplate) && st.weekTemplate.length === 7 ? st.weekTemplate : [];
  const monSlots = tpl.map((r, i) => (r !== 'rest' ? i : -1)).filter((i) => i >= 0);
  const daysCount = monSlots.length || Math.max(1, Number(st.daysPerWeek) || 4);

  const initKm = Math.max(Number(st.initMileage) || Math.round((st.totalDistKm || 180) / 6) || 30, daysCount * 4);
  const initLr = Number(st.initLongRun) || (isHM ? 12 : 16);
  const minSafeInitKm = isHM ? (daysCount <= 2 ? 12 : 18) : daysCount <= 2 ? 22 : 28;
  const minSafeInitLr = isHM ? 8 : 12;
  const lowBaseGap = initKm < minSafeInitKm || initLr < minSafeInitLr || (!isHM && daysCount <= 2);
  const ip: IntensityParams = lowBaseGap
    ? {
        ...baseIp,
        slope: Math.min(baseIp.slope, 1.05),
        lrStep: Math.min(baseIp.lrStep, 1.4),
        deloadCycle: Math.min(baseIp.deloadCycle, 3),
      }
    : baseIp;

  const capEval = evaluatePlanCapacity({
    raceType,
    intensity: st.intensity,
    weekTemplate: tpl.length === 7 ? tpl : [],
    initMileage: initKm,
    initLongRun: initLr,
    paces,
    hasRealPace: hasRealPaceData(st.paces),
  });
  const effectiveLrCapMin = capEval.effectiveLrCapMin;
  const lrKmCap = capEval.lrKmCap;
  const maxWeeklyKmByTime = capEval.maxWeeklyKmByTime;

  const weeks = st.weeks;
  const firstWk = weeks[0];
  if (firstWk) {
    const hasLateFirstWorkout = Boolean(
      firstWk.workouts?.length &&
        firstWk.workouts.length < daysCount &&
        !firstWk.restOverrideCount &&
        firstWk.startDate &&
        firstWk.workouts[0].date &&
        firstWk.workouts[0].date > firstWk.startDate &&
        !(firstWk.workouts[0].completed || firstWk.workouts[0].realActivity)
    );
    if (hasLateFirstWorkout && !firstWk.isResidualNew) {
      firstWk.isResidualNew = true;
    }
  }

  let actualPeakKm = 0;
  const totalWeeks = weeks.length;
  if (totalWeeks > 2) {
    let peakIdx = -1;
    let bestKm = -1;
    weeks.forEach((w, idx) => {
      w.isPeak = false;
      if (w.phaseKey !== 'taper' && w.phaseKey !== 'race' && !w.hasBRace && !w.isDeload && !w.isResidualNew && w.plannedKm >= bestKm) {
        bestKm = w.plannedKm;
        peakIdx = idx;
      }
    });
    if (peakIdx < 0) {
      weeks.forEach((w, idx) => {
        if (w.phaseKey !== 'taper' && w.phaseKey !== 'race' && !w.hasBRace && !w.isDeload && w.plannedKm >= bestKm) {
          bestKm = w.plannedKm;
          peakIdx = idx;
        }
      });
    }
    if (peakIdx >= 0) {
      weeks[peakIdx].isPeak = true;
      actualPeakKm = bestKm;
    }
  } else {
    const fullNonRace = weeks.filter((w) => w.phaseKey !== 'race' && !w.isResidualNew);
    actualPeakKm = fullNonRace.length
      ? Math.max(...fullNonRace.map((w) => w.plannedKm))
      : Math.max(...weeks.map((w) => w.plannedKm));
  }

  const warnMsgs: string[] = [];
  if (lowBaseGap) {
    warnMsgs.push(
      `保守銜接保護：目前進場跑量（週 ${initKm}k／長跑 ${initLr}k／每週 ${daysCount} 天）偏低，引擎已自動切換保守爬升斜率與 3 週波浪減量以降低受傷風險。`
    );
  }
  const hasTimeCapWarn = totalWeeks > 3 && actualPeakKm > 0 && maxWeeklyKmByTime < initKm - 2;
  if (hasTimeCapWarn) {
    warnMsgs.push(
      `時間預算提醒：依每週 ${daysCount} 天與科學上限（長跑 ≤${effectiveLrCapMin}分/${lrKmCap}k、品質 ≤${ip.qCapMin}分），安全週量上限約 ${Math.round(maxWeeklyKmByTime)} km（實際最高週量約 ${actualPeakKm} km），若想貼近 ${initKm} km 建議多排 1 天有氧跑。`
    );
  } else if (totalWeeks > 3 && actualPeakKm > 0 && actualPeakKm < initKm - 3) {
    warnMsgs.push(
      `週量上限提醒：起始週量設為 ${initKm} km，但受限於單次長跑占比、起始長跑（${initLr}k）保護或課表時間上限（長跑 ≤${effectiveLrCapMin}分、品質 ≤${ip.qCapMin}分），實際最高週量約 ${actualPeakKm} km。若想貼近設定值，可增加每週跑步天數或調整起始長跑與強度。`
    );
  }
  if (firstWk?.isResidualNew && firstWk.plannedKm < initKm - 3) {
    warnMsgs.push(
      `首週殘週說明：第 1 週從今天起僅排入本週剩餘 ${firstWk.workouts.length} 課（${firstWk.plannedKm} km，未含本週已過日期），${
        weeks.length > 1 ? '完整週跑量將於第 2 週起依設定展開。' : '故低於起始週量設定。'
      }`
    );
  } else if (firstWk?.hasMixedFreeze && firstWk.plannedKm < initKm - 3) {
    warnMsgs.push(
      `首週凍結說明：第 1 週目前為 ${firstWk.plannedKm} km（低於起始週量 ${initKm} km），因為本週部分已完成／已過日期課表已凍結保留不會覆寫，重整頁面亦不會改動既有課表。若想依最新設定重排完整週量，可至「計畫」調整天數或開啟新賽季。`
    );
  } else if (firstWk && firstWk.plannedKm < initKm - 5 && !warnMsgs.length) {
    warnMsgs.push(
      `首週跑量說明：第 1 週目前為 ${firstWk.plannedKm} km（低於起始週量 ${initKm} km），主因是受起始長跑（${initLr}k）保護、單次長跑占比與課表時間上限影響；完整週量將於後續週次依設定展開。`
    );
  }
  st.planCapacityWarning = warnMsgs.join(' ');

  weeks.forEach((w) => {
    if (w.phaseKey === 'race') {
      w.subtitle = '比賽週 · 準備起飛！';
      return;
    }
    if (w.hasBRace) {
      w.subtitle = `B 級賽事週 · ${st.bRace || '以賽代練'}`;
      return;
    }
    const baseName =
      w.phaseKey === 'taper' ? '減量調整週' : w.phaseKey === 'specific' ? '專項高峰週' : w.phaseKey === 'build' ? '門檻建構週' : '基礎打底週';
    const blkPrefix = w.blockLabel ? `${w.blockLabel} · ` : '';
    const suffix = w.hasBRaceRecovery
      ? ' · 賽後品質鎖定恢復'
      : w.isBlockBridge
        ? ' · 換期銜接週'
        : w.isPeak
          ? ' · 巔峰跑量'
          : w.isDeload
            ? ' · 波浪減量'
            : w.isPostDeloadRebound
              ? ' · 波浪回升推進'
              : w.latePhase && (w.phaseKey === 'base' || w.phaseKey === 'build')
                ? ' · 後期過渡'
                : '';
    const residualNote = w.isResidualNew ? ` · 殘週（剩餘 ${w.workouts.length} 課）` : '';
    w.subtitle = blkPrefix + baseName + suffix + residualNote;
  });

  return st;
}

