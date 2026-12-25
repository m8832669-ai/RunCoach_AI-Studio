import type { AppState, EnvData, HRZones, ReviewType, RunActivity, TrainingWeek, WorkoutItem } from '../types';
import { addDays, fmtDur, fmtPace, fmtSleep, fmtTreadmillSpeed, getISOWeekKey, todayStr } from '../core/dates';
import { computePeriodStats, detectColdStartPeriod, getDailyPostNotesForWeek, normalizeWeeklyPeriodId, type PeriodStats } from '../core/reviews';
import { getDerivedMarathonPaceAndDur, getTodayFreshSleep, isIndoorRun } from '../core/runnerProfile';

const GROUNDING_RULES =
  '【教練紀律】嚴格依據以上提供的數據與課表作答；嚴禁編造未提供的感受、配速、傷病或天氣；勿與程式已排定課表（如休跑日、減量週、B 賽保護期）矛盾；無資料項目直接略過勿硬猜；切勿以未來狀態反推過去表現。';

const PHASE_LABEL_ZH: Record<string, string> = {
  base: '基礎打底',
  build: '門檻建構',
  specific: '專項高峰',
  taper: '減量調整',
  race: '比賽週',
};

export function getAIStylePromptDirective(st: Pick<AppState, 'aiStylePrefs'>): string {
  const tags = st.aiStylePrefs?.tags || [];
  const notes = st.aiStylePrefs?.notes || [];
  if (!tags.length && !notes.length) return '';
  const parts: string[] = [];
  if (tags.length) parts.push(`跑者偏好的表達修正：${tags.join('、')}`);
  if (notes.length) parts.push(`跑者最近反映：${notes.slice(-3).join('；')}`);
  return `【個人風格校正】${parts.join('｜')}。請直接照此調整語氣與重點，不要提及「已收到回饋」。`;
}

function formatHRZonesLine(hrz?: HRZones | null): string {
  if (!hrz || (!hrz.z2 && !hrz.z4)) return '';
  return `心率區間：Z1≤${hrz.z1 ?? '--'} / Z2≤${hrz.z2 ?? '--'} / Z3≤${hrz.z3 ?? '--'} / Z4≤${hrz.z4 ?? '--'} / Z5≤${hrz.z5 ?? '--'} bpm（${hrz.method || '預設'}）`;
}

function formatStepsLine(wo: WorkoutItem): string {
  return (wo.steps || [])
    .map((s) =>
      s.repeat
        ? `${s.repeat}×(${s.workDur} @ ${fmtPace(s.paceSec)} / 休 ${s.restDur})`
        : `${s.stepTitle || s.label || s.kind} ${s.duration || ''} ${s.paceSec ? `@ ${fmtPace(s.paceSec)}` : ''}`.trim()
    )
    .join(' → ');
}

function findScheduledWorkoutByDate(st: AppState, date: string): WorkoutItem | null {
  for (const w of st.weeks || []) {
    const hit = (w.workouts || []).find((wo) => wo.date === date);
    if (hit) return hit;
  }
  for (const pp of st.pastPlans || []) {
    for (const w of pp.weeks || []) {
      const hit = (w.workouts || []).find((wo) => wo.date === date);
      if (hit) return hit;
    }
  }
  return null;
}

function findWeekContainingDate(st: AppState, date: string): TrainingWeek | null {
  for (const w of st.weeks || []) {
    if (!w.startDate) continue;
    const end = addDays(w.startDate, 6);
    if (date >= w.startDate && date <= end) return w;
  }
  return null;
}

function findWeekForReview(st: AppState, periodId: string, pastPlanIdx?: number): TrainingWeek | null {
  const canonKey = normalizeWeeklyPeriodId(periodId);
  if (!canonKey) return null;
  if (pastPlanIdx != null && st.pastPlans?.[pastPlanIdx]?.weeks?.length) {
    const ppHit = st.pastPlans[pastPlanIdx].weeks.find((w) => w.startDate && getISOWeekKey(w.startDate) === canonKey);
    if (ppHit) return ppHit;
  }
  const activeHit = (st.weeks || []).find((w) => w.startDate && getISOWeekKey(w.startDate) === canonKey);
  if (activeHit) return activeHit;
  for (const pp of st.pastPlans || []) {
    const hit = (pp.weeks || []).find((w) => w.startDate && getISOWeekKey(w.startDate) === canonKey);
    if (hit) return hit;
  }
  return null;
}

function findRunsByDate(st: AppState, date: string, maxDate?: string): RunActivity[] {
  if (maxDate && date > maxDate) return [];
  return (st.activities || []).filter((a) => a.date === date);
}

function formatDaySnapshot(st: AppState, date: string, label: string, todayIso: string, revealCompletion: boolean): string {
  const wo = findScheduledWorkoutByDate(st, date);
  const runs = revealCompletion ? findRunsByDate(st, date, todayIso) : [];
  if (!wo && !runs.length) {
    return `${label}（${date}）：休跑日（無排定課表）`;
  }
  const parts: string[] = [];
  if (wo) {
    const doneTag =
      revealCompletion && (wo.completed || wo.realActivity) && wo.date <= todayIso
        ? wo.realActivity
          ? `｜已完成 ${wo.realActivity.distKm}km/${wo.realActivity.durationMin}分${wo.realActivity.avgHR ? ` 均HR ${Math.round(wo.realActivity.avgHR)}` : ''}`
          : '｜已手動勾選完成'
        : '';
    parts.push(`排定「${wo.title}」(${wo.type}) ${wo.distKm}km/${wo.durationMin}分 @ ${wo.pace}/km${doneTag}`);
  } else {
    parts.push('無排定課表');
  }
  if (revealCompletion && runs.length && !wo?.realActivity) {
    const r = runs[0];
    parts.push(`實跑 ${r.distKm}km/${r.durationMin}分${r.avgHR ? ` 均HR ${Math.round(r.avgHR)}` : ''}${r.rpe != null ? ` RPE ${r.rpe}` : ''}`);
  }
  return `${label}（${date}）：${parts.join('｜')}`;
}

function formatWeekLineSummary(w: TrainingWeek): string {
  const qList = (w.workouts || [])
    .filter((x) => x.type === 'quality' || x.type === 'b-race' || x.type === 'race')
    .map((x) => `${x.day}「${x.title}」${x.distKm}k`)
    .join('、');
  const lr = (w.workouts || []).find((x) => x.type === 'long');
  const lrTxt = lr ? `${lr.day}長跑 ${lr.distKm}k（${lr.title}）` : '';
  return `W${w.weekNum}（${w.startDate} 起｜${w.subtitle || PHASE_LABEL_ZH[w.phaseKey] || w.phaseKey}）：計畫 ${w.plannedKm} km｜${[qList, lrTxt].filter(Boolean).join('；') || '輕鬆有氧為主'}`;
}

function formatHRZoneDistribution(hrZones: number[] | null | undefined): string {
  if (!Array.isArray(hrZones) || hrZones.length === 0) return '';
  const total = hrZones.reduce((s, n) => s + (n || 0), 0);
  if (total <= 0) return '';
  return hrZones
    .slice(0, 5)
    .map((sec, idx) => `Z${idx + 1} ${Math.round(((sec || 0) / total) * 100)}%`)
    .join(' / ');
}

function formatPrevComparison(stNow: PeriodStats, stPrev: PeriodStats, prevLabel: string): string {
  if (!stPrev || (stPrev.count === 0 && stPrev.ctlEnd == null)) {
    return `前期比較（${prevLabel}）：無前期資料可對比`;
  }
  const diffs: string[] = [];
  const dDist = +(stNow.dist - stPrev.dist).toFixed(1);
  diffs.push(`跑量 ${stPrev.dist}→${stNow.dist} km（${dDist >= 0 ? '+' : ''}${dDist}）`);
  const dLoad = stNow.load - stPrev.load;
  diffs.push(`負荷 ${stPrev.load}→${stNow.load}（${dLoad >= 0 ? '+' : ''}${dLoad}）`);
  if (stNow.avgEF != null && stPrev.avgEF != null) {
    const dEf = +(stNow.avgEF - stPrev.avgEF).toFixed(2);
    diffs.push(`均 EF ${stPrev.avgEF}→${stNow.avgEF}（${dEf >= 0 ? '+' : ''}${dEf}）`);
  }
  if (stNow.ctlEnd != null && stPrev.ctlEnd != null) {
    const dCtl = +(stNow.ctlEnd - stPrev.ctlEnd).toFixed(1);
    diffs.push(`CTL 期末 ${stPrev.ctlEnd.toFixed(1)}→${stNow.ctlEnd.toFixed(1)}（${dCtl >= 0 ? '+' : ''}${dCtl}）`);
  }
  if (stNow.hrv != null && stPrev.hrv != null) {
    diffs.push(`均 HRV ${Math.round(stPrev.hrv)}→${Math.round(stNow.hrv)}`);
  }
  if (stNow.rhr != null && stPrev.rhr != null) {
    diffs.push(`均 RHR ${Math.round(stPrev.rhr)}→${Math.round(stNow.rhr)}`);
  }
  if (stNow.sleepHrs != null && stPrev.sleepHrs != null) {
    diffs.push(`均睡眠 ${fmtSleep(stPrev.sleepHrs)}→${fmtSleep(stNow.sleepHrs)}`);
  }
  return `前期對比（${prevLabel} → 本期）：${diffs.join('｜')}`;
}

function formatFuturePlanSummary(st: AppState, rangeStart: string, rangeEnd: string, label: string, maxWeeks = 5): string {
  const overlapping = (st.weeks || []).filter((w) => {
    if (!w.startDate) return false;
    const wkEnd = addDays(w.startDate, 6);
    return wkEnd >= rangeStart && w.startDate <= rangeEnd;
  });
  if (!overlapping.length) return '';
  return `${label}（程式實際排課）：\n${overlapping.slice(0, maxWeeks).map(formatWeekLineSummary).join('\n')}`;
}

function formatPastPlansInRange(st: AppState, startDate: string, endDate: string): string {
  const matches = (st.pastPlans || []).filter(
    (pp) => pp.raceDate && pp.raceDate >= startDate && pp.raceDate <= endDate
  );
  if (!matches.length) return '';
  return `本期歷史賽季紀錄：\n${matches
    .slice(-4)
    .map(
      (pp) =>
        `- ${pp.raceDate}「${pp.raceName || pp.raceType}」（${pp.status === 'completed' ? '已完成' : '已取消'}｜Tier ${pp.tier}｜完成 ${pp.doneCount}/${pp.totalCount} 堂）`
    )
    .join('\n')}`;
}

function formatFullStatsBlock(stNow: PeriodStats): string {
  const line1 = `本期數據：${stNow.count} 堂｜${stNow.dist} km｜${fmtDur(stNow.durMin)}｜負荷 ${stNow.load}｜爬升 ${stNow.elev} m｜均 EF ${stNow.avgEF ?? '--'}｜CTL ${stNow.ctlStart?.toFixed(1) ?? '--'}→${stNow.ctlEnd?.toFixed(1) ?? '--'}${stNow.atlEnd != null ? `（ATL ${stNow.atlEnd.toFixed(1)}）` : ''}`;
  const extras: string[] = [];
  if (stNow.longest) extras.push(`最長跑 ${stNow.longest.date} ${stNow.longest.distKm}km`);
  if (stNow.hardest) extras.push(`最高負荷 ${stNow.hardest.date} 負荷 ${Math.round(stNow.hardest.load || 0)}`);
  if (stNow.vo2Start != null || stNow.vo2End != null) {
    extras.push(`VO2max ${stNow.vo2Start?.toFixed(1) ?? '--'}→${stNow.vo2End?.toFixed(1) ?? '--'}`);
  }
  const hrzDist = formatHRZoneDistribution(stNow.hrZones);
  if (hrzDist) extras.push(`心率分布：${hrzDist}`);
  const wlLine = `生理均值：RHR ${stNow.rhr?.toFixed(0) ?? '--'}｜HRV ${stNow.hrv?.toFixed(0) ?? '--'}｜睡眠 ${stNow.sleepHrs != null ? fmtSleep(stNow.sleepHrs) : '--'}`;
  return [line1, extras.length ? extras.join('｜') : '', wlLine].filter(Boolean).join('\n');
}

function formatWeeklyBreakdownForMonth(st: AppState, startDate: string, endDate: string): string {
  const weeksMap = new Map<string, RunActivity[]>();
  for (const a of st.activities || []) {
    if (!a.date || a.date < startDate || a.date > endDate) continue;
    const wk = getISOWeekKey(a.date);
    if (!weeksMap.has(wk)) weeksMap.set(wk, []);
    weeksMap.get(wk)!.push(a);
  }
  const keys = Array.from(weeksMap.keys()).sort();
  if (!keys.length) return '';
  const lines = keys.map((wk) => {
    const acts = weeksMap.get(wk)!;
    const dist = +acts.reduce((s, a) => s + (a.distKm || 0), 0).toFixed(1);
    const load = Math.round(acts.reduce((s, a) => s + (a.load || 0), 0));
    const planWk = (st.weeks || []).find((w) => getISOWeekKey(w.startDate) === wk);
    const phaseNote = planWk ? `｜${planWk.subtitle}` : '';
    const revSnippet = st.reviews?.[`weekly_${wk}`]?.text
      ? `｜週評摘要：${st.reviews[`weekly_${wk}`].text.slice(0, 90).replace(/\n/g, ' ')}`
      : '';
    return `- ${wk}：${acts.length} 堂 / ${dist} km / 負荷 ${load}${phaseNote}${revSnippet}`;
  });
  return `本月各週趨勢：\n${lines.join('\n')}`;
}

function formatMonthlyBreakdownForYear(st: AppState, year: string, todayIso: string): string {
  const lines: string[] = [];
  for (let m = 1; m <= 12; m++) {
    const mm = `${year}-${String(m).padStart(2, '0')}`;
    if (mm > todayIso.slice(0, 7)) break;
    const acts = (st.activities || []).filter((a) => a.date && a.date.startsWith(mm));
    if (!acts.length) continue;
    const dist = +acts.reduce((s, a) => s + (a.distKm || 0), 0).toFixed(1);
    const load = Math.round(acts.reduce((s, a) => s + (a.load || 0), 0));
    const efRuns = acts.filter((a) => !isIndoorRun(a) && a.distKm >= 4 && a.durationMin >= 15 && a.avgHR && a.avgHR > 90);
    const avgEF = efRuns.length
      ? +(efRuns.reduce((s, a) => s + (a.distKm * 1000) / a.durationMin / (a.avgHR as number), 0) / efRuns.length).toFixed(2)
      : null;
    const revSnippet = st.reviews?.[`monthly_${mm}`]?.text
      ? `｜月評摘要：${st.reviews[`monthly_${mm}`].text.slice(0, 80).replace(/\n/g, ' ')}`
      : '';
    lines.push(`- ${mm}：${acts.length} 堂 / ${dist} km / 負荷 ${load}${avgEF != null ? ` / EF ${avgEF}` : ''}${revSnippet}`);
  }
  return lines.length ? `年度各月趨勢：\n${lines.join('\n')}` : '';
}

export function buildPreRunContextText(
  st: AppState,
  wo: WorkoutItem,
  envData: EnvData | null,
  todayIso: string = todayStr()
): string {
  const isTm = Boolean(wo.treadmillMode);
  const isFuture = wo.date > todayIso;
  const isPast = wo.date < todayIso;
  const fresh = getTodayFreshSleep(st.wellness, todayIso);
  const wl = st.wellness;
  const speedText = isTm ? `${fmtTreadmillSpeed(wo.paceSec)}（${wo.pace}/km，跑步機 1% 坡）` : `${wo.pace}/km`;
  const timeGuard = isFuture
    ? `時間軸提醒：今日為 ${todayIso}，本課表為未來日期（${wo.date}）；以下生理數據與天氣僅反映今日狀態，請勿假設未來當日疲勞或天氣，重點放在課表結構、配速與銜接。`
    : isPast
      ? `時間軸提醒：今日為 ${todayIso}，本課表為過去日期（${wo.date}）；以下今日生理數據不代表當時狀態。`
      : `時間軸：今日為 ${todayIso}（當日課表）`;
  const envLine = isTm
    ? '環境：室內跑步機模式（忽略室外溫濕度／空品）'
    : isFuture
      ? '環境：尚未到課表當日（暫不套用今日即時天氣）'
      : envData
        ? `環境：${envData.locLabel}｜氣溫 ${envData.temp ?? '--'}°C / 濕度 ${envData.hum ?? '--'}% / PM2.5 ${envData.pm25 ?? '--'}｜配速建議補正 +${envData.adjSec}s/km`
        : '環境：暫無即時天氣資料';
  const sleepLine = fresh.sleepHrs != null ? `${fmtSleep(fresh.sleepHrs)}${fresh.sleepScore ? `（分數 ${fresh.sleepScore}）` : ''}` : '今日尚無新鮮睡眠資料';
  const stepsTxt = formatStepsLine(wo);
  const wk = findWeekContainingDate(st, wo.date);
  const wkContext = wk
    ? `所屬週期：第 ${wk.weekNum} 週（${wk.subtitle || PHASE_LABEL_ZH[wk.phaseKey] || wk.phaseKey}｜計畫 ${wk.plannedKm} km / 目前已記實跑 ${wk.actualKm} km）`
    : '';
  const raceContext =
    st.raceDate && wo.date <= st.raceDate
      ? `目標賽事：${st.raceName || (st.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松')}（${st.raceDate}，Tier ${st.planTier}）`
      : '';
  const yestLine = formatDaySnapshot(st, addDays(wo.date, -1), '昨日', todayIso, true);
  const tmrLine = formatDaySnapshot(st, addDays(wo.date, 1), '明日', todayIso, false);
  const hrzLine = formatHRZonesLine(st.hrz);

  return [
    timeGuard,
    [raceContext, wkContext].filter(Boolean).join('\n'),
    `課表：${wo.date} ${wo.day}｜${wo.title}（${wo.distKm} km / ${wo.durationMin} 分 / 目標 ${speedText}）`,
    stepsTxt ? `結構：${stepsTxt}` : '',
    `前後課表銜接：\n- ${yestLine}\n- ${tmrLine}`,
    envLine,
    isFuture || isPast
      ? `今日生理參考（非 ${wo.date} 當日）：準備度 ${wl.readiness ?? '--'}｜HRV ${wl.hrv ?? '--'}｜RHR ${wl.rhr ?? '--'}｜ACWR ${wl.acwr?.toFixed(2) ?? '--'}｜CTL ${wl.ctl ?? '--'}`
      : `生理狀態：準備度 ${wl.readiness ?? '--'}｜今日睡眠 ${sleepLine}｜HRV ${wl.hrv ?? '--'}｜RHR ${wl.rhr ?? '--'}｜ACWR ${wl.acwr?.toFixed(2) ?? '--'}｜CTL ${wl.ctl ?? '--'}`,
    `跑者基準配速：Z2 ${st.paces.z2 || '--'} / T ${st.paces.t || '--'} / V ${st.paces.v || '--'}`,
    hrzLine,
    GROUNDING_RULES,
    getAIStylePromptDirective(st),
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildPostRunContextText(
  st: AppState,
  wo: WorkoutItem,
  todayIso: string = todayStr()
): string {
  const act = wo.realActivity;
  const tele = act?.telemetry;
  const isPastRun = wo.date < todayIso;
  const segLines = (tele?.segments || [])
    .slice(0, 12)
    .map((s) => `${s.label} ${s.durSec}s${s.avgPaceSec ? ` @ ${fmtPace(s.avgPaceSec)}` : ''}${s.avgHR ? ` HR ${s.avgHR}` : ''}${s.hrr60 != null ? ` HRR60 ${s.hrr60}` : ''}`)
    .join('；');
  const wk = findWeekContainingDate(st, wo.date);
  const stepsTxt = formatStepsLine(wo);
  const nextDate = addDays(wo.date, 1);
  const prevDate = addDays(wo.date, -1);
  const remainInWk = wk
    ? (wk.workouts || [])
        .filter((x) => x.date > wo.date)
        .map((x) => `- ${x.date} (${x.day})「${x.title}」${x.distKm}km / ${x.durationMin}分 @ ${x.pace}/km`)
        .join('\n')
    : '';
  const hrzLine = formatHRZonesLine(st.hrz);

  const lines = [
    `時間軸：今日為 ${todayIso}｜本次訓練日期 ${wo.date}${isPastRun ? `（過去紀錄，以下「隔天」指 ${nextDate}，非現實的明天）` : ''}`,
    wk ? `所屬週期：第 ${wk.weekNum} 週（${wk.subtitle || PHASE_LABEL_ZH[wk.phaseKey] || wk.phaseKey}｜計畫 ${wk.plannedKm} km）` : '',
    `計畫課表：${wo.date}「${wo.title}」計畫 ${wo.distKm}km / ${wo.durationMin}分 @ ${wo.pace}/km`,
    stepsTxt ? `原訂分段結構：${stepsTxt}` : '',
    act
      ? `實際完成：${act.distKm}km / ${act.durationMin}分 @ ${fmtPace(act.avgPaceSec)}/km｜均心率 ${act.avgHR ?? '--'}｜負荷 ${act.load ?? 0}｜RPE ${act.rpe ?? '--'}｜體感 ${act.feel ?? '--'}${act.decoupling != null ? `｜心率漂移 ${act.decoupling.toFixed(1)}%` : ''}`
      : '實際完成：手動勾選完成（無手錶串流）',
    tele ? `分段摘要（${tele.isIndoor ? '室內' : '戶外'}）：${segLines || '無分段'}｜工作段心率漂移 ${tele.workDriftBpm ?? '--'} bpm｜恢復段平均回落 ${tele.avgRecoveryDropBpm ?? '--'} bpm` : '',
    wo.postFeedback ? `跑者主觀體感：${wo.postFeedback}` : '',
    `跑者基準配速：Z2 ${st.paces.z2 || '--'} / T ${st.paces.t || '--'} / V ${st.paces.v || '--'}`,
    hrzLine,
    `前後課表脈絡：\n- ${formatDaySnapshot(st, prevDate, '前一天', todayIso, true)}\n- ${formatDaySnapshot(st, nextDate, '隔天排定', todayIso, false)}`,
    remainInWk ? `本週後續剩餘排定課表：\n${remainInWk}` : '',
    GROUNDING_RULES,
    getAIStylePromptDirective(st),
  ];
  return lines.filter(Boolean).join('\n');
}

export function buildReviewRaceContext(
  st: AppState,
  type: ReviewType,
  periodId: string,
  startDate?: string,
  endDate?: string,
  todayIso: string = todayStr(),
  pastPlanIdx?: number
): string {
  const isHistorical = Boolean(endDate && endDate < todayIso);
  if (type === 'weekly') {
    const wk = findWeekForReview(st, periodId, pastPlanIdx);
    const racePart =
      !isHistorical && st.raceDate
        ? `目標賽事：${st.raceName || (st.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松')}（${st.raceDate}），目前訓練分級 Tier ${st.planTier}。`
        : isHistorical && st.raceDate && startDate && st.raceDate >= startDate && st.raceDate <= (endDate || startDate)
          ? `本週含目標賽事：${st.raceName || st.raceType}（${st.raceDate}）。`
          : !isHistorical && st.raceDate
            ? ''
            : wk && pastPlanIdx != null && st.pastPlans?.[pastPlanIdx]
              ? `所屬歷史計畫：${st.pastPlans[pastPlanIdx].raceName || st.pastPlans[pastPlanIdx].raceType}（${st.pastPlans[pastPlanIdx].raceDate}，Tier ${st.pastPlans[pastPlanIdx].tier}）。`
              : st.raceDate && startDate && startDate <= st.raceDate
                ? `所屬備賽目標：${st.raceName || (st.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松')}（${st.raceDate}），訓練分級 Tier ${st.planTier}。`
                : '';
    if (!wk) return racePart;
    return [
      racePart,
      `本週在計畫內為第 ${wk.weekNum} 週（${wk.subtitle}），計畫 ${wk.plannedKm} km / 課表已匹配實跑 ${wk.actualKm} km。`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  // 歷史月／年回顧禁止塞入「今天的預測完賽時間與當下 Tier」，避免未來人視角
  if (isHistorical) {
    return formatPastPlansInRange(st, startDate || '', endDate || '') || '本回顧為歷史區間（僅依據當時實跑數據評估，不套用今日預測）。';
  }
  const raceNote = st.raceDate
    ? `目標賽事：${st.raceName || (st.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松')}（${st.raceDate}），目前訓練分級 Tier ${st.planTier}。`
    : '目前尚未設定目標賽事。';
  const mp = getDerivedMarathonPaceAndDur(st, todayIso);
  return `${raceNote}\n截至今日預測完賽約 ${fmtDur(mp.durMin)}（配速 ${mp.pace}/km）。`;
}

export function buildReviewPrompt(args: {
  st: AppState;
  type: ReviewType;
  periodId: string;
  stNow: PeriodStats;
  stPrev: PeriodStats;
  isMtd: boolean;
  startDate: string;
  endDate: string;
  todayIso?: string;
  pastPlanIdx?: number;
}): string {
  const { st, type, periodId, stNow, stPrev, isMtd, startDate, endDate, pastPlanIdx } = args;
  const todayIso = args.todayIso || todayStr();
  const canonicalPeriodId = type === 'weekly' ? normalizeWeeklyPeriodId(periodId) : periodId;
  const isPartial = Boolean(isMtd || (startDate <= todayIso && endDate > todayIso));
  const isHistorical = endDate < todayIso;
  const isCold = detectColdStartPeriod(startDate, stNow, type, st.activities, st.wellnessSeries);

  const label =
    type === 'weekly'
      ? `週回顧 ${canonicalPeriodId}${isPartial ? '（本週尚未結束，截至今日）' : ''}`
      : type === 'monthly'
        ? `月回顧 ${canonicalPeriodId}${isPartial ? '（截至今日 MTD）' : ''}`
        : `年度回顧 ${canonicalPeriodId}${isPartial ? '（截至今日 YTD）' : ''}`;

  const partialNote = isPartial
    ? `【時間進度護欄】今日為 ${todayIso}，本期區間（${startDate}～${endDate}）尚未結束；請勿以「整期未達標」責備跑者，僅就目前已發生數據評估。`
    : `時間軸：今日為 ${todayIso}，本期為完整區間（${startDate}～${endDate}）。`;

  const coldNote = isCold
    ? '【重要冷啟動護欄】本期初期無歷史活動紀錄，CTL 從近乎 0 拉升屬於系統資料冷啟動現象，切勿將其誤判為「負荷暴衝或受傷風險」，請專注分析實際距離、心率與恢復。'
    : '';

  const prevLabel = type === 'weekly' ? '上週' : type === 'monthly' ? '上月' : '去年';
  const hrzLine = formatHRZonesLine(st.hrz);
  const paceLine =
    st.paces?.z2 || st.paces?.t || st.paces?.v
      ? `跑者基準配速：Z2 ${st.paces.z2 || '--'} / T ${st.paces.t || '--'} / V ${st.paces.v || '--'}`
      : '';

  const blocks: string[] = [
    `你是 RunCoach 個人跑步教練，請以繁體中文撰寫精煉、專業、可執行的「${label}」（220–380 字，勿用 Markdown 表格）。`,
    partialNote,
    buildReviewRaceContext(st, type, canonicalPeriodId, startDate, endDate, todayIso, pastPlanIdx),
    coldNote,
    [paceLine, hrzLine].filter(Boolean).join('\n'),
    formatFullStatsBlock(stNow),
    formatPrevComparison(stNow, stPrev, prevLabel),
  ];

  let hasActiveUpcomingNextWeek = false;
  if (type === 'weekly') {
    const wkNotes = getDailyPostNotesForWeek(st, canonicalPeriodId);
    const wkObj = findWeekForReview(st, canonicalPeriodId, pastPlanIdx);
    if (wkObj && wkObj.workouts?.length) {
      const rateTxt =
        wkObj.plannedKm > 0
          ? `（計畫總量 ${wkObj.plannedKm} km / 本週實際總跑量 ${stNow.dist} km，達成率 ${Math.round((stNow.dist / wkObj.plannedKm) * 100)}%）`
          : '';
      const planRows = wkObj.workouts.map((wo) => {
        const indoorTag = wo.treadmillMode || (wo.realActivity && isIndoorRun(wo.realActivity)) ? '[室內] ' : '';
        const status =
          wo.date > todayIso
            ? '待執行'
            : wo.realActivity
              ? `已完成 ${wo.realActivity.distKm}km/${wo.realActivity.durationMin}分${wo.realActivity.avgPaceSec ? ` @ ${fmtPace(wo.realActivity.avgPaceSec)}/km` : ''}${wo.realActivity.avgHR ? ` 均HR ${Math.round(wo.realActivity.avgHR)}` : ''}${wo.realActivity.rpe != null ? ` RPE ${wo.realActivity.rpe}` : ''}`
              : wo.completed
                ? '手動完成'
                : '未完成';
        const fb = wo.postFeedback ? `｜體感：「${wo.postFeedback.slice(0, 60)}」` : '';
        return `- ${wo.date} (${wo.day}) ${indoorTag}「${wo.title}」計畫 ${wo.distKm}km @ ${wo.pace}/km｜${status}${fb}`;
      });
      blocks.push(`本週原訂排課與執行明細${rateTxt}：\n${planRows.join('\n')}`);
    }
    if (wkNotes && wkNotes.lines.length) {
      blocks.push(`本期各堂紀錄：\n${wkNotes.lines.slice(0, 12).join('\n')}`);
    }
    const nextStart = addDays(endDate, 1);
    const nextEnd = addDays(endDate, 7);
    const nextPlanTxt = formatFuturePlanSummary(st, nextStart, nextEnd, nextEnd >= todayIso && isHistorical ? '下一週（本週）課表' : '下一週課表', 2);
    if (nextPlanTxt) {
      blocks.push(nextPlanTxt);
      if (nextEnd >= todayIso) hasActiveUpcomingNextWeek = true;
    }
  } else if (type === 'monthly') {
    const wkTrend = formatWeeklyBreakdownForMonth(st, startDate, endDate);
    if (wkTrend) blocks.push(wkTrend);
    if (!isHistorical) {
      const nextStart = addDays(endDate, 1);
      const nextEnd = addDays(nextStart, 30);
      const nextPlanTxt = formatFuturePlanSummary(st, nextStart, nextEnd, '下個月訓練規劃', 5);
      if (nextPlanTxt) blocks.push(nextPlanTxt);
    }
  } else {
    const yearStr = periodId.slice(0, 4);
    const moTrend = formatMonthlyBreakdownForYear(st, yearStr, todayIso);
    if (moTrend) blocks.push(moTrend);
    const pastInYr = formatPastPlansInRange(st, startDate, endDate);
    if (pastInYr && !isHistorical) blocks.push(pastInYr);
    if (!isHistorical) {
      const nextPlanTxt = formatFuturePlanSummary(st, todayIso, addDays(todayIso, 35), '近期後續訓練規劃', 5);
      if (nextPlanTxt) blocks.push(nextPlanTxt);
    }
  }

  blocks.push(
    isHistorical && !hasActiveUpcomingNextWeek
      ? '請包含：1. 本期表現亮點（需引用實際配速、心率或跑量數字） 2. 疲勞／執行落差診斷（對應原訂課表與主觀體感） 3. 基於當時數據總結 2 個可帶走的訓練經驗。'
      : hasActiveUpcomingNextWeek && isHistorical
        ? '請包含：1. 上週表現亮點（需引用實際配速、心率或課表達成率） 2. 疲勞／執行落差診斷（對應原訂課表與各堂筆記） 3. 直接銜接下一週（本週）已排定課表，給出 2 個具體執行調整與注意重點。'
        : '請包含：1. 本期表現亮點（需引用實際配速、心率或跑量數字） 2. 疲勞／執行落差診斷 3. 配合後續課表排程的 2 個具體行動建議。',
    GROUNDING_RULES,
    getAIStylePromptDirective(st)
  );

  return blocks.filter(Boolean).join('\n\n');
}

export function buildChatContextPrompt(
  st: AppState,
  userMsg: string,
  todayIso: string = todayStr()
): string {
  const curWk = st.weeks?.[st.currentWeekIdx] || st.weeks?.[0];
  const prevWk = st.currentWeekIdx > 0 ? st.weeks?.[st.currentWeekIdx - 1] : null;
  const nextWk = st.weeks?.[st.currentWeekIdx + 1] || null;
  const wkLines = curWk
    ? curWk.workouts
        .map(
          (wo) =>
            `- ${wo.date} (${wo.day}) [${wo.id}] ${wo.title} | ${wo.type} | ${wo.distKm}km/${wo.durationMin}分 @ ${wo.pace}${
              wo.completed || wo.realActivity ? ' (已完成)' : wo.date < todayIso ? ' (已過期未勾選)' : ''
            }`
        )
        .join('\n')
    : '目前無排定課表';
  const restDates = curWk
    ? Array.from({ length: 7 }, (_, i) => addDays(curWk.startDate, i)).filter(
        (d) => d >= todayIso && !curWk.workouts.some((w) => w.date === d)
      )
    : [];
  const d7Ago = addDays(todayIso, -7);
  const recentRuns = (st.activities || [])
    .filter((a) => a.date && a.date >= d7Ago && a.date <= todayIso)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6)
    .map((a) => `- ${a.date}「${a.name || 'Run'}」${a.distKm}km/${a.durationMin}分${a.avgHR ? ` 均HR ${Math.round(a.avgHR)}` : ''}${a.rpe != null ? ` RPE ${a.rpe}` : ''}`)
    .join('\n');
  const recentChat = (st.chat || [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? '跑者' : '教練'}：${m.text.slice(0, 180).replace(/\n/g, ' ')}`)
    .join('\n');

  const metaLine = `今日：${todayIso}｜目標：${st.raceName || st.raceType}（${st.raceDate || '未設'}）｜強度：${st.intensity}｜準備度：${st.wellness.readiness ?? '--'}｜ACWR：${st.wellness.acwr?.toFixed(2) ?? '--'}｜HRV：${st.wellness.hrv ?? '--'}`;
  const hrzLine = formatHRZonesLine(st.hrz);

  return [
    `你是 RunCoach 個人跑步教練，使用繁體中文簡明回答（100–220 字）。`,
    metaLine,
    hrzLine,
    prevWk ? `上週摘要：${formatWeekLineSummary(prevWk)}` : '',
    `本週課表（${curWk?.startDate || todayIso} 起｜${curWk?.subtitle || ''}｜今日起可移入的休跑日：${restDates.join(', ') || '無'}）：\n${wkLines}`,
    nextWk ? `下週摘要：${formatWeekLineSummary(nextWk)}` : '',
    recentRuns ? `近 7 天實跑：\n${recentRuns}` : '',
    recentChat ? `近期對話紀錄：\n${recentChat}` : '',
    `跑者訊息：${userMsg}`,
    `若跑者表達疲勞、想調整或移動某堂未來課表，你只能在回覆最後附加一段 JSON 提案（禁止自行加快配速、禁止動已完成或過去日期課表），格式：`,
    '```json',
    '{"proposal":{"workoutId":"w0_q0","action":"relax_pace|reduce_volume|downgrade_to_easy|convert_to_rest|shift_to_rest_day","paceDeltaSec":8,"scaleDur":0.85,"targetDate":"YYYY-MM-DD","intro":"一句說明原因"}}',
    '```',
    '允許 action 僅限：relax_pace（放慢 0–20s/km）、reduce_volume（減量 0.70–0.95）、downgrade_to_easy（降階輕鬆跑）、convert_to_rest（改休跑）、shift_to_rest_day（移至本週休跑日）。一般問答勿輸出 JSON。',
    GROUNDING_RULES,
    getAIStylePromptDirective(st),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function extractChatStatsForPeriod(st: AppState, start: string, end: string) {
  const acts = (st.activities || []).filter((a) => a.date && a.date >= start && a.date <= end);
  const wls = (st.wellnessSeries || []).filter((d) => d.date && d.date >= start && d.date <= end);
  return computePeriodStats(acts, wls);
}
