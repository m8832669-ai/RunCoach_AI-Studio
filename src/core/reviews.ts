import type {
  AppState,
  ReviewType,
  RunActivity,
  ShoeItem,
  WeekTemplateRole,
  WellnessSeriesPoint,
  WorkoutItem,
} from '../types';
import { LEGACY_SHOE_TAG_TO_CAT, WEEK_DAYS_MON } from './constants';
import { addDays, fmtPace, getISOWeekKey, todayStr } from './dates';
import { isIndoorRun } from './runnerProfile';

export interface PeriodStats {
  count: number;
  dist: number;
  durMin: number;
  load: number;
  elev: number;
  longest: RunActivity | null;
  hardest: RunActivity | null;
  avgEF: number | null;
  hrZones: number[] | null;
  rhr: number | null;
  hrv: number | null;
  sleepHrs: number | null;
  ctlStart: number | null;
  ctlEnd: number | null;
  atlEnd: number | null;
  vo2Start: number | null;
  vo2End: number | null;
}

export function computePeriodStats(
  acts: RunActivity[],
  wlList: WellnessSeriesPoint[]
): PeriodStats {
  const dist = +acts.reduce((s, a) => s + (a.distKm || 0), 0).toFixed(1);
  const durMin = acts.reduce((s, a) => s + (a.durationMin || 0), 0);
  const load = Math.round(acts.reduce((s, a) => s + (a.load || 0), 0));
  const elev = Math.round(acts.reduce((s, a) => s + (a.elevM || 0), 0));
  const longest = acts.length ? [...acts].sort((a, b) => (b.distKm || 0) - (a.distKm || 0))[0] : null;
  const hardest = acts.length ? [...acts].sort((a, b) => (b.load || 0) - (a.load || 0))[0] : null;

  const efRuns = acts.filter((a) => !isIndoorRun(a) && a.distKm >= 4 && a.durationMin >= 15 && a.avgHR && a.avgHR > 90);
  const avgEF = efRuns.length
    ? +(efRuns.reduce((s, a) => s + (a.distKm * 1000) / a.durationMin / (a.avgHR as number), 0) / efRuns.length).toFixed(2)
    : null;

  const hrZonesSum = [0, 0, 0, 0, 0];
  let hasHrZ = false;
  acts.forEach((a) => {
    if (Array.isArray(a.hrZones) && a.hrZones.length) {
      hasHrZ = true;
      a.hrZones.slice(0, 5).forEach((sec, i) => {
        hrZonesSum[i] += sec || 0;
      });
    }
  });

  const sortedWl = [...(wlList || [])].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const avgF = (f: 'rhr' | 'hrv' | 'sleepHrs') => {
    const v = sortedWl.map((x) => x[f]).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const firstF = (f: 'ctl' | 'vo2max') => {
    const x = sortedWl.find((d) => typeof d[f] === 'number' && Number.isFinite(d[f]));
    return x ? (x[f] as number) : null;
  };
  const lastF = (f: 'ctl' | 'atl' | 'vo2max') => {
    for (let i = sortedWl.length - 1; i >= 0; i--) {
      if (typeof sortedWl[i][f] === 'number' && Number.isFinite(sortedWl[i][f])) return sortedWl[i][f] as number;
    }
    return null;
  };

  return {
    count: acts.length,
    dist,
    durMin,
    load,
    elev,
    longest,
    hardest,
    avgEF,
    hrZones: hasHrZ ? hrZonesSum : null,
    rhr: avgF('rhr'),
    hrv: avgF('hrv'),
    sleepHrs: avgF('sleepHrs'),
    ctlStart: firstF('ctl'),
    ctlEnd: lastF('ctl'),
    atlEnd: lastF('atl'),
    vo2Start: firstF('vo2max'),
    vo2End: lastF('vo2max'),
  };
}

export function detectColdStartPeriod(
  periodStartDate: string,
  stNow: PeriodStats,
  type: ReviewType,
  activities: RunActivity[],
  wellnessSeries: WellnessSeriesPoint[]
): boolean {
  const hasEarlierAct = (activities || []).some((a) => a.date && a.date < periodStartDate);
  const preStart = addDays(periodStartDate, -21);
  const hasEarlierCtl = (wellnessSeries || []).some(
    (d) => d.date && d.date >= preStart && d.date < periodStartDate && typeof d.ctl === 'number' && d.ctl >= 5
  );
  if (!hasEarlierAct && !hasEarlierCtl && (stNow.count > 0 || (stNow.ctlEnd != null && stNow.ctlEnd > 0))) {
    return true;
  }
  if (stNow.ctlStart != null && stNow.ctlStart < 3) {
    if (type === 'monthly' && stNow.dist >= 35) return true;
    if (type === 'yearly' && stNow.dist >= 60) return true;
    if (type === 'weekly' && stNow.dist >= 15) return true;
  }
  return false;
}

export function getAvailableMonths(activities: RunActivity[], todayIso: string = todayStr()): string[] {
  const set = new Set<string>();
  const curY = Number(todayIso.slice(0, 4));
  const curM = Number(todayIso.slice(5, 7));
  for (let i = 0; i < 12; i++) {
    const d = new Date(curY, curM - 1 - i, 1);
    set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  (activities || []).forEach((a) => {
    if (a.date) set.add(a.date.slice(0, 7));
  });
  return Array.from(set).sort().reverse();
}

export function getAvailableYears(activities: RunActivity[], todayIso: string = todayStr()): string[] {
  const curY = Number(todayIso.slice(0, 4));
  const set = new Set([String(curY), String(curY - 1)]);
  (activities || []).forEach((a) => {
    if (a.date) set.add(a.date.slice(0, 4));
  });
  return Array.from(set).sort().reverse();
}

export function normalizeWeeklyPeriodId(weekKeyOrDate: string): string {
  const s = String(weekKeyOrDate || '').trim();
  if (!s) return '';
  if (/^\d{4}-W\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return getISOWeekKey(s);
  return s;
}

export function getAvailableWeeks(state: AppState, todayIso: string = todayStr()): string[] {
  const set = new Set<string>([getISOWeekKey(todayIso)]);
  (state.weeks || []).forEach((w) => {
    if (w.startDate) set.add(getISOWeekKey(w.startDate));
  });
  (state.pastPlans || []).forEach((pp) => {
    (pp.weeks || []).forEach((w) => {
      if (w.startDate) set.add(getISOWeekKey(w.startDate));
    });
  });
  (state.activities || []).forEach((a) => {
    if (a.date) set.add(getISOWeekKey(a.date));
  });
  return Array.from(set).filter(Boolean).sort().reverse();
}

export function getDailyPostNotesForWeek(state: AppState, weekKey: string) {
  const canonKey = normalizeWeeklyPeriodId(weekKey);
  const inWk = (dt: string | undefined) => Boolean(dt && getISOWeekKey(dt) === canonKey);
  const seenAct = new Set<string>();
  const seenWoFeedback = new Set<string>();
  const dailyNotes: string[] = [];

  Object.values(state.activityArchive || {}).forEach((rec) => {
    if (rec && inWk(rec.date) && rec.aiPostCache?.text) {
      seenAct.add(rec.id);
      dailyNotes.push(
        `- ${rec.date}「${rec.workoutTitle || rec.activity?.name || '跑步'}」每日講評摘要：${rec.aiPostCache.text.slice(0, 260)}`
      );
    }
  });

  const allWos: WorkoutItem[] = [];
  (state.weeks || []).forEach((w) => (w.workouts || []).forEach((wo) => allWos.push(wo)));
  (state.pastPlans || []).forEach((pp) => (pp.weeks || []).forEach((w) => (w.workouts || []).forEach((wo) => allWos.push(wo))));
  allWos.forEach((wo) => {
    if (!inWk(wo.date)) return;
    const aid = wo.realActivity?.id;
    const woKey = `${wo.date}_${wo.id}`;
    const noteParts: string[] = [];
    if (wo.aiPostCache?.text && !(aid && seenAct.has(aid))) {
      if (aid) seenAct.add(aid);
      noteParts.push(`每日講評摘要：${wo.aiPostCache.text.slice(0, 260)}`);
    }
    if (wo.postFeedback && !seenWoFeedback.has(woKey)) {
      seenWoFeedback.add(woKey);
      noteParts.push(`跑者主觀體感：${wo.postFeedback.slice(0, 140)}`);
    }
    if (noteParts.length) {
      dailyNotes.push(`- ${wo.date}「${wo.title}」${noteParts.join('｜')}`);
    }
  });

  const rawFallbacks = (state.activities || [])
    .filter((a) => inWk(a.date) && (!a.id || !seenAct.has(a.id)))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''))
    .map((a) => {
      const indoorTag = isIndoorRun(a) ? '（室內）' : '';
      const paceTag = a.avgPaceSec ? ` @ ${fmtPace(a.avgPaceSec)}/km` : '';
      const decoupleTag = a.decoupling != null ? ` / 心率漂移 ${a.decoupling.toFixed(1)}%` : '';
      return `- ${a.date}「${a.name || 'Run'}」${indoorTag}${a.distKm}km / ${a.durationMin}分${paceTag} / 負荷 ${a.load || 0}${
        a.avgHR ? ` / 均心率 ${Math.round(a.avgHR)}` : ''
      }${decoupleTag}${a.rpe != null ? ` / RPE ${a.rpe}` : ''}${a.feel != null ? ` / 體感 ${a.feel}` : ''}（以實跑數據補位）`;
    });

  return { noteCount: dailyNotes.length, lines: [...dailyNotes, ...rawFallbacks] };
}

export function getWorkoutShoeCategory(woOrTitle: Partial<WorkoutItem> | string): string {
  const isObj = woOrTitle && typeof woOrTitle === 'object';
  const title = isObj ? String(woOrTitle.title || '') : String(woOrTitle || '');
  const type = isObj ? String(woOrTitle.type || '') : '';
  if (type === 'race' || type === 'b-race' || /比賽日|B 級賽事|以賽代練/.test(title)) return '比賽日';
  if (
    type === 'long' ||
    /長跑|長距離/.test(title)
  ) {
    if (/馬配|次閾值|漸加速|核心長跑/.test(title)) return '品質長跑';
    return '純有氧長跑';
  }
  if (type === 'quality' || /Sub-T|門檻|間歇|漸進|Fartlek|乳酸|馬配適應|喚醒|啟動/.test(title)) {
    return '速度與門檻品質';
  }
  return '恢復與輕鬆跑';
}

export function findMatchingShoe(shoes: ShoeItem[], woOrTitle: Partial<WorkoutItem> | string): ShoeItem | null {
  if (!shoes || !shoes.length) return null;
  const cat = getWorkoutShoeCategory(woOrTitle);
  const direct = shoes.find((s) => (s.tags || []).includes(cat));
  if (direct) return direct;
  return shoes.find((s) => (s.tags || []).some((t) => LEGACY_SHOE_TAG_TO_CAT[t] === cat)) || null;
}

export function getCircularDayGap(a: number, b: number): number {
  const d = Math.abs(a - b) % 7;
  return Math.min(d, 7 - d);
}

export function buildTemplateFromRunDays(runDays: string[]): WeekTemplateRole[] {
  const tpl: WeekTemplateRole[] = ['rest', 'rest', 'rest', 'rest', 'rest', 'rest', 'rest'];
  const slots = Array.from(
    new Set(
      (runDays || [])
        .map((d) => (WEEK_DAYS_MON as readonly string[]).indexOf(d))
        .filter((i) => i >= 0)
    )
  ).sort((a, b) => a - b);

  if (!slots.length) {
    return ['rest', 'quality1', 'rest', 'easy', 'rest', 'quality2', 'long'];
  }

  const longSlot = slots.includes(6) ? 6 : slots.includes(5) ? 5 : slots[slots.length - 1];
  tpl[longSlot] = 'long';

  const others = slots.filter((s) => s !== longSlot);
  if (others.length) {
    const q1 = [...others].sort((a, b) => getCircularDayGap(b, longSlot) - getCircularDayGap(a, longSlot))[0];
    tpl[q1] = 'quality1';

    const rem = others.filter((s) => s !== q1);
    if (rem.length >= 2) {
      const nextAfterLr = (longSlot + 1) % 7;
      const q2Pool = rem.filter((s) => s !== nextAfterLr && getCircularDayGap(s, q1) >= 2 && getCircularDayGap(s, longSlot) >= 2);
      if (q2Pool.length) {
        const q2 = [...q2Pool].sort(
          (a, b) => Math.min(getCircularDayGap(b, q1), getCircularDayGap(b, longSlot)) - Math.min(getCircularDayGap(a, q1), getCircularDayGap(a, longSlot))
        )[0];
        tpl[q2] = 'quality2';
      }
    }
    rem.forEach((s) => {
      if (tpl[s] === 'rest') tpl[s] = 'easy';
    });
  }
  return tpl;
}

export function normalizeRunDaysState<T extends { runDays: string[]; weekTemplate?: WeekTemplateRole[]; daysPerWeek: number }>(
  st: T
): T {
  const validRoles = new Set<WeekTemplateRole>(['long', 'quality1', 'quality2', 'easy', 'rest']);
  if (
    !Array.isArray(st.weekTemplate) ||
    st.weekTemplate.length !== 7 ||
    !st.weekTemplate.every((r) => validRoles.has(r)) ||
    st.weekTemplate.filter((r) => r !== 'rest').length < 2
  ) {
    st.weekTemplate = buildTemplateFromRunDays(st.runDays);
  }
  if (!st.weekTemplate.includes('long')) {
    const firstActive = st.weekTemplate.findIndex((r) => r !== 'rest');
    if (firstActive >= 0) st.weekTemplate[firstActive] = 'long';
  }
  st.runDays = st.weekTemplate
    .map((r, i) => (r !== 'rest' ? WEEK_DAYS_MON[i] : null))
    .filter((d): d is (typeof WEEK_DAYS_MON)[number] => d !== null);
  st.daysPerWeek = st.runDays.length;
  return st;
}

export function checkTemplateBufferWarnings(tpl: WeekTemplateRole[]): string[] {
  const warnings: string[] = [];
  const active = tpl.map((r, i) => ({ r, i })).filter((x) => x.r !== 'rest');
  const heavy = active.filter((x) => x.r === 'long' || x.r === 'quality1' || x.r === 'quality2');

  for (let a = 0; a < heavy.length; a++) {
    for (let b = a + 1; b < heavy.length; b++) {
      if (getCircularDayGap(heavy[a].i, heavy[b].i) === 1) {
        const name = (r: WeekTemplateRole) =>
          r === 'long' ? '長跑' : r === 'quality1' ? '主品質' : '次品質';
        warnings.push(`${WEEK_DAYS_MON[heavy[a].i]}${name(heavy[a].r)}與${WEEK_DAYS_MON[heavy[b].i]}${name(heavy[b].r)}相鄰，建議間隔 48 小時`);
      }
    }
  }
  return warnings;
}

export function fmtTemplateShort(tpl: WeekTemplateRole[]): string {
  const label = (r: WeekTemplateRole) =>
    r === 'long' ? '長' : r === 'quality1' ? '主' : r === 'quality2' ? '次' : r === 'easy' ? '輕' : '';
  return (tpl || [])
    .map((r, i) => (r !== 'rest' ? `${WEEK_DAYS_MON[i].slice(1)}(${label(r)})` : ''))
    .filter(Boolean)
    .join(' · ');
}
