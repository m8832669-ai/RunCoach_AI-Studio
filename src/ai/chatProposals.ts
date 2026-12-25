import type { AppState, ChatWorkoutProposal, WorkoutItem, WorkoutStep } from '../types';
import { AI_CHAT_ALLOWED_ACTIONS, WEEK_DAYS_MON } from '../core/constants';
import { addDays, fmtPace, parseISODateSafe, todayStr } from '../core/dates';
import { getPlanPaceSet } from '../core/runnerProfile';
import { calcStepsExactKm, calcStepsExactMin, recomputeWeekLedgers } from '../core/scheduler';

export interface RawChatProposal {
  workoutId?: string;
  action?: string;
  paceDeltaSec?: number;
  scaleDur?: number;
  targetDate?: string;
  intro?: string;
}

export function parseChatProposalFromText(text: string): { cleanText: string; rawProposal: RawChatProposal | null } {
  const match = /```json\s*([\s\S]*?)```/i.exec(text);
  if (!match) return { cleanText: text.trim(), rawProposal: null };
  try {
    const parsed = JSON.parse(match[1]) as { proposal?: RawChatProposal };
    const cleanText = text.replace(match[0], '').trim();
    return { cleanText, rawProposal: parsed?.proposal || null };
  } catch {
    return { cleanText: text.replace(match[0], '').trim(), rawProposal: null };
  }
}

export function buildChatWorkoutProposal(
  st: AppState,
  rawProp: RawChatProposal | null | undefined,
  todayIso: string = todayStr()
): ChatWorkoutProposal | null {
  if (!rawProp || !rawProp.workoutId || !rawProp.action) return null;
  if (!AI_CHAT_ALLOWED_ACTIONS.has(rawProp.action)) return null;

  let wIdx = -1;
  let wo: WorkoutItem | null = null;
  for (let i = 0; i < (st.weeks || []).length; i++) {
    const found = (st.weeks[i].workouts || []).find((x) => x.id === rawProp.workoutId || x.uid === rawProp.workoutId);
    if (found) {
      wIdx = i;
      wo = found;
      break;
    }
  }
  if (!wo || wIdx < 0) return null;
  if (wo.completed || wo.realActivity || wo.type === 'race' || wo.type === 'b-race') return null;
  if (wo.date && wo.date < todayIso) return null;

  const wk = st.weeks[wIdx];
  const paces = getPlanPaceSet(st, todayIso);
  const origSteps: WorkoutStep[] = JSON.parse(JSON.stringify(wo.steps || []));
  const orig = {
    date: wo.date,
    day: wo.day,
    title: wo.title,
    type: wo.type,
    durationMin: wo.durationMin,
    distKm: wo.distKm,
    paceSec: wo.paceSec,
    steps: origSteps,
  };

  let next = {
    ...orig,
    steps: JSON.parse(JSON.stringify(origSteps)) as WorkoutStep[],
    removeWorkout: false,
  };

  if (rawProp.action === 'relax_pace') {
    const delta = Math.max(0, Math.min(20, Math.round(Number(rawProp.paceDeltaSec) || 8)));
    if (delta === 0) return null;
    next.paceSec = (wo.paceSec || paces.easySec) + delta;
    next.steps.forEach((s) => {
      if (s.paceSec) s.paceSec += delta;
    });
    next.durationMin = calcStepsExactMin(next.steps, next.paceSec) || Math.round(wo.durationMin * 1.04);
    next.distKm = calcStepsExactKm(next.steps, next.paceSec) || wo.distKm;
  } else if (rawProp.action === 'reduce_volume') {
    const scale = Math.max(0.7, Math.min(0.95, Number(rawProp.scaleDur) || 0.85));
    next.steps.forEach((s) => {
      if (s.repeat && s.repeat >= 3) s.repeat = Math.max(2, Math.round(s.repeat * scale));
      else if (s.kind === 'main' && s.duration) {
        const mMin = /([\d.]+)\s*分鐘/.exec(s.duration);
        const mKm = /([\d.]+)\s*km/i.exec(s.duration);
        if (mMin) s.duration = `${Math.max(15, Math.round(parseFloat(mMin[1]) * scale))} 分鐘`;
        else if (mKm) s.duration = `${Math.max(4, +(parseFloat(mKm[1]) * scale).toFixed(1))} km`;
      }
    });
    next.durationMin = calcStepsExactMin(next.steps, next.paceSec) || Math.max(20, Math.round(wo.durationMin * scale));
    next.distKm = calcStepsExactKm(next.steps, next.paceSec) || +((wo.distKm * scale).toFixed(1));
  } else if (rawProp.action === 'downgrade_to_easy') {
    const dur = Math.max(25, Math.min(55, Math.round((wo.durationMin || 45) * 0.78)));
    next.title = '調整：輕鬆恢復跑 (Z2)';
    next.type = 'easy';
    next.paceSec = paces.easySec;
    next.durationMin = dur;
    next.distKm = +((dur * 60) / paces.easySec).toFixed(1);
    next.steps = [{ kind: 'main', duration: `${dur} 分鐘`, paceSec: paces.easySec, note: '純有氧 Zone 2 輕鬆跑' }];
  } else if (rawProp.action === 'convert_to_rest') {
    next.title = '改為休跑日';
    next.durationMin = 0;
    next.distKm = 0;
    next.steps = [];
    next.removeWorkout = true;
  } else if (rawProp.action === 'shift_to_rest_day') {
    const targetDate = rawProp.targetDate || '';
    const dt = parseISODateSafe(targetDate);
    if (!dt || targetDate < todayIso) return null;
    const wkEnd = addDays(wk.startDate, 6);
    if (targetDate < wk.startDate || targetDate > wkEnd) return null;
    if (wk.workouts.some((x) => x.date === targetDate)) return null;
    const monIdx = (dt.getDay() + 6) % 7;
    next.date = targetDate;
    next.day = WEEK_DAYS_MON[monIdx];
  }

  return {
    id: `cp_${wo.id}_${Date.now()}`,
    status: 'pending',
    wIdx,
    workoutId: wo.id,
    origDate: wo.date,
    changeType:
      rawProp.action === 'relax_pace'
        ? '放慢配速'
        : rawProp.action === 'reduce_volume'
          ? '減量保護'
          : rawProp.action === 'downgrade_to_easy'
            ? '降階輕鬆跑'
            : rawProp.action === 'convert_to_rest'
              ? '改為休跑'
              : '調整日期',
    intro: rawProp.intro || '教練建議微調本堂課表以平衡恢復。',
    orig,
    next,
  };
}

/** 套用聊天提案後一律呼叫 recomputeWeekLedgers，確保雙帳本一致 */
export function applyChatProposalToState(st: AppState, prop: ChatWorkoutProposal): boolean {
  const wk = st.weeks?.[prop.wIdx];
  if (!wk) return false;
  const idx = wk.workouts.findIndex((x) => x.id === prop.workoutId);
  if (idx < 0) return false;
  if (prop.next.removeWorkout) {
    wk.workouts.splice(idx, 1);
    if (!st.restOverrideDates.includes(prop.origDate)) st.restOverrideDates.push(prop.origDate);
  } else {
    const wo = wk.workouts[idx];
    wo.date = prop.next.date;
    wo.day = prop.next.day;
    wo.title = prop.next.title;
    wo.type = prop.next.type;
    wo.durationMin = prop.next.durationMin;
    wo.distKm = prop.next.distKm;
    wo.paceSec = prop.next.paceSec;
    wo.pace = fmtPace(prop.next.paceSec);
    wo.steps = JSON.parse(JSON.stringify(prop.next.steps));
    if (wo.type === 'easy') {
      wo.qualityWorkMin = 0;
      wo.priority = false;
      wo.priorityLabel = '';
    }
    delete wo.pendingChatProposal;
    wk.workouts.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  }
  recomputeWeekLedgers(wk, st.raceType);
  prop.status = 'accepted';
  return true;
}
