import type { AppState, EnvData, ReviewType, WorkoutItem } from '../types';
import { addDays, fmtDur, fmtPace, fmtSleep, fmtTreadmillSpeed, getISOWeekKey, todayStr } from '../core/dates';
import { computePeriodStats, detectColdStartPeriod, getDailyPostNotesForWeek, type PeriodStats } from '../core/reviews';
import { getDerivedMarathonPaceAndDur, getTodayFreshSleep } from '../core/runnerProfile';

export function getAIStylePromptDirective(st: Pick<AppState, 'aiStylePrefs'>): string {
  const tags = st.aiStylePrefs?.tags || [];
  const notes = st.aiStylePrefs?.notes || [];
  if (!tags.length && !notes.length) return '';
  const parts: string[] = [];
  if (tags.length) parts.push(`跑者偏好的表達修正：${tags.join('、')}`);
  if (notes.length) parts.push(`跑者最近反映：${notes.slice(-3).join('；')}`);
  return `\n【個人風格校正】${parts.join('｜')}。請直接照此調整語氣與重點，不要提及「已收到回饋」。`;
}

export function buildPreRunContextText(st: AppState, wo: WorkoutItem, envData: EnvData | null): string {
  const isTm = Boolean(wo.treadmillMode);
  const fresh = getTodayFreshSleep(st.wellness);
  const wl = st.wellness;
  const speedText = isTm ? `${fmtTreadmillSpeed(wo.paceSec)}（${wo.pace}/km，跑步機 1% 坡）` : `${wo.pace}/km`;
  const envLine = isTm
    ? '環境：室內跑步機模式（忽略室外溫濕度／空品）'
    : envData
      ? `環境：${envData.locLabel}｜氣溫 ${envData.temp ?? '--'}°C / 濕度 ${envData.hum ?? '--'}% / PM2.5 ${envData.pm25 ?? '--'}｜配速建議補正 +${envData.adjSec}s/km`
      : '環境：暫無即時天氣資料';
  const sleepLine = fresh.sleepHrs != null ? `${fmtSleep(fresh.sleepHrs)}${fresh.sleepScore ? `（分數 ${fresh.sleepScore}）` : ''}` : '今日尚無新鮮睡眠資料';
  const stepsTxt = (wo.steps || [])
    .map((s) =>
      s.repeat
        ? `${s.repeat}×(${s.workDur} @ ${fmtPace(s.paceSec)} / 休 ${s.restDur})`
        : `${s.stepTitle || s.label || s.kind} ${s.duration || ''} ${s.paceSec ? `@ ${fmtPace(s.paceSec)}` : ''}`.trim()
    )
    .join(' → ');
  return [
    `課表：${wo.date} ${wo.day}｜${wo.title}（${wo.distKm} km / ${wo.durationMin} 分 / 目標 ${speedText}）`,
    `結構：${stepsTxt}`,
    envLine,
    `生理狀態：準備度 ${wl.readiness ?? '--'}｜今日睡眠 ${sleepLine}｜HRV ${wl.hrv ?? '--'}｜RHR ${wl.rhr ?? '--'}｜ACWR ${wl.acwr?.toFixed(2) ?? '--'}｜CTL ${wl.ctl ?? '--'}`,
    `跑者基準配速：Z2 ${st.paces.z2 || '--'} / T ${st.paces.t || '--'} / V ${st.paces.v || '--'}`,
  ].join('\n');
}

export function buildPostRunContextText(st: AppState, wo: WorkoutItem): string {
  const act = wo.realActivity;
  const tele = act?.telemetry;
  const segLines = (tele?.segments || [])
    .slice(0, 12)
    .map((s) => `${s.label} ${s.durSec}s${s.avgPaceSec ? ` @ ${fmtPace(s.avgPaceSec)}` : ''}${s.avgHR ? ` HR ${s.avgHR}` : ''}${s.hrr60 != null ? ` HRR60 ${s.hrr60}` : ''}`)
    .join('；');
  const lines = [
    `計畫課表：${wo.date}「${wo.title}」計畫 ${wo.distKm}km / ${wo.durationMin}分 @ ${wo.pace}/km`,
    act
      ? `實際完成：${act.distKm}km / ${act.durationMin}分 @ ${fmtPace(act.avgPaceSec)}/km｜均心率 ${act.avgHR ?? '--'}｜負荷 ${act.load ?? 0}｜RPE ${act.rpe ?? '--'}｜體感 ${act.feel ?? '--'}${act.decoupling != null ? `｜心率漂移 ${act.decoupling.toFixed(1)}%` : ''}`
      : '實際完成：手動勾選完成（無手錶串流）',
  ];
  if (tele) {
    lines.push(`分段摘要（${tele.isIndoor ? '室內' : '戶外'}）：${segLines || '無分段'}｜工作段心率漂移 ${tele.workDriftBpm ?? '--'} bpm｜恢復段平均回落 ${tele.avgRecoveryDropBpm ?? '--'} bpm`);
  }
  if (wo.postFeedback) lines.push(`跑者主觀體感：${wo.postFeedback}`);
  return lines.join('\n');
}

export function buildReviewRaceContext(st: AppState, type: ReviewType, periodId: string): string {
  const raceNote = st.raceDate
    ? `目標賽事：${st.raceName || (st.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松')}（${st.raceDate}），目前訓練分級 Tier ${st.planTier}。`
    : '目前尚未設定目標賽事。';
  if (type === 'weekly') {
    const wk = (st.weeks || []).find((w) => getISOWeekKey(w.startDate) === periodId);
    if (!wk) return raceNote;
    return `${raceNote}\n本週在計畫內為第 ${wk.weekNum} 週（${wk.subtitle}），計畫 ${wk.plannedKm} km / 實跑 ${wk.actualKm} km。`;
  }
  const mp = getDerivedMarathonPaceAndDur(st);
  return `${raceNote}\n預測完賽約 ${fmtDur(mp.durMin)}（配速 ${mp.pace}/km）。`;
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
}): string {
  const { st, type, periodId, stNow, stPrev, isMtd, startDate } = args;
  const isCold = detectColdStartPeriod(startDate, stNow, type, st.activities, st.wellnessSeries);
  const label = type === 'weekly' ? `週回顧 ${periodId}` : type === 'monthly' ? `月回顧 ${periodId}${isMtd ? '（截至今日 MTD）' : ''}` : `年度回顧 ${periodId}`;
  const wkNotes = type === 'weekly' ? getDailyPostNotesForWeek(st, periodId) : null;
  const coldNote = isCold
    ? '【重要冷啟動護欄】本期初期無歷史活動紀錄，CTL 從近乎 0 拉升屬於系統資料冷啟動現象，切勿將其誤判為「負荷暴衝或受傷風險」，請專注分析實際距離、心率與恢復。'
    : '';
  const deltaDist = +(stNow.dist - stPrev.dist).toFixed(1);
  return [
    `你是 RunCoach 個人跑步教練，請以繁體中文撰寫精煉、專業、可執行的「${label}」（220–360 字，勿用 Markdown 表格）。`,
    buildReviewRaceContext(st, type, periodId),
    coldNote,
    `本期數據：${stNow.count} 堂｜${stNow.dist} km（較前期 ${deltaDist >= 0 ? '+' : ''}${deltaDist} km）｜${fmtDur(stNow.durMin)}｜負荷 ${stNow.load}｜均 EF ${stNow.avgEF ?? '--'}｜CTL ${stNow.ctlStart?.toFixed(1) ?? '--'}→${stNow.ctlEnd?.toFixed(1) ?? '--'}`,
    `生理均值：RHR ${stNow.rhr?.toFixed(0) ?? '--'}｜HRV ${stNow.hrv?.toFixed(0) ?? '--'}｜睡眠 ${stNow.sleepHrs != null ? fmtSleep(stNow.sleepHrs) : '--'}`,
    wkNotes && wkNotes.lines.length ? `本期各堂紀錄：\n${wkNotes.lines.slice(0, 10).join('\n')}` : '',
    '請包含：1. 本期表現亮點 2. 疲勞／執行落差診斷 3. 下一週期 2 個具體行動建議。',
    getAIStylePromptDirective(st),
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function buildChatContextPrompt(st: AppState, userMsg: string): string {
  const today = todayStr();
  const curWk = st.weeks?.[st.currentWeekIdx] || st.weeks?.[0];
  const wkLines = curWk
    ? curWk.workouts
        .map((wo) => `- ${wo.date} (${wo.day}) [${wo.id}] ${wo.title} | ${wo.type} | ${wo.distKm}km/${wo.durationMin}分 @ ${wo.pace}${wo.completed || wo.realActivity ? ' (已完成)' : ''}`)
        .join('\n')
    : '目前無排定課表';
  const restDates = curWk
    ? Array.from({ length: 7 }, (_, i) => addDays(curWk.startDate, i)).filter((d) => !curWk.workouts.some((w) => w.date === d))
    : [];
  const nextWeekNote = `今日：${today}｜目標：${st.raceName || st.raceType}（${st.raceDate || '未設'}）｜強度：${st.intensity}｜準備度：${st.wellness.readiness ?? '--'}｜ACWR：${st.wellness.acwr?.toFixed(2) ?? '--'}｜HRV：${st.wellness.hrv ?? '--'}`;

  return [
    `你是 RunCoach 個人跑步教練，使用繁體中文簡明回答（100–220 字）。`,
    nextWeekNote,
    `本週課表（${curWk?.startDate || today} 起，休跑日：${restDates.join(', ') || '無'}）：\n${wkLines}`,
    `跑者訊息：${userMsg}`,
    `若跑者表達疲勞、想調整或移動某堂未來課表，你只能在回覆最後附加一段 JSON 提案（禁止自行加快配速、禁止動已完成課表），格式：`,
    '```json',
    '{"proposal":{"workoutId":"w0_q0","action":"relax_pace|reduce_volume|downgrade_to_easy|convert_to_rest|shift_to_rest_day","paceDeltaSec":8,"scaleDur":0.85,"targetDate":"YYYY-MM-DD","intro":"一句說明原因"}}',
    '```',
    '允許 action 僅限：relax_pace（放慢 0–20s/km）、reduce_volume（減量 0.70–0.95）、downgrade_to_easy（降階輕鬆跑）、convert_to_rest（改休跑）、shift_to_rest_day（移至本週休跑日）。一般問答勿輸出 JSON。',
    getAIStylePromptDirective(st),
  ].join('\n\n');
}

export function extractChatStatsForPeriod(st: AppState, start: string, end: string) {
  const acts = (st.activities || []).filter((a) => a.date && a.date >= start && a.date <= end);
  const wls = (st.wellnessSeries || []).filter((d) => d.date && d.date >= start && d.date <= end);
  return computePeriodStats(acts, wls);
}
