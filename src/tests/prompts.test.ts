import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChatContextPrompt,
  buildPostRunContextText,
  buildPreRunContextText,
  buildReviewPrompt,
} from '../ai/prompts';
import { computePeriodStats } from '../core/reviews';
import { buildTrainingPlan } from '../core/scheduler';
import { emptyState } from '../services/storage';

function makePromptState() {
  const st = emptyState();
  st.raceType = 'FM';
  st.raceName = 'Taipei FM';
  st.raceDate = '2027-03-21';
  st.intensity = 'balanced';
  st.runDays = ['週二', '週四', '週六', '週日'];
  st.weekTemplate = undefined as unknown as typeof st.weekTemplate;
  st.initMileage = '45';
  st.initLongRun = '16';
  st.paces = { z2: '6:15', t: '5:05', v: '4:35', source: 'test' };
  st.hrz = { z1: 128, z2: 144, z3: 156, z4: 165, z5: 176, method: 'LTHR (167 bpm)' };
  st.aiStylePrefs = { tags: ['太囉嗦，再精簡'], notes: [] };
  st.wellness = {
    ...st.wellness,
    readiness: 82,
    hrv: 58,
    rhr: 51,
    sleepHrs: 7.4,
    acwr: 1.05,
    ctl: 44,
    updatedDates: { sleep: '2026-12-24' },
  };
  st.weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-21' });
  return st;
}

test('buildPreRunContextText guards future dates, includes neighbors, HR zones, and style directive', () => {
  const st = makePromptState();
  const futureWo = st.weeks[1].workouts[0];
  const txt = buildPreRunContextText(
    st,
    futureWo,
    {
      temp: 28,
      hum: 80,
      pm25: 15,
      sleepScore: 80,
      sleepHrs: 7.4,
      treadmillMode: false,
      sourceTime: 'now',
      locLabel: 'Taipei',
      locSource: 'home',
      isToday: true,
      adjSec: 12,
      advice: [],
    },
    '2026-12-24'
  );
  assert.match(txt, /本課表為未來日期/);
  assert.match(txt, /暫不套用今日即時天氣/);
  assert.match(txt, /昨日（/);
  assert.match(txt, /明日（/);
  assert.match(txt, /心率區間：Z1≤128/);
  assert.match(txt, /個人風格校正/);
  assert.match(txt, /教練紀律/);
});

test('buildPostRunContextText includes original steps, next-day schedule, remaining week, and style directive', () => {
  const st = makePromptState();
  const wo = st.weeks[0].workouts[1];
  const txt = buildPostRunContextText(st, wo, '2026-12-24');
  assert.match(txt, /原訂分段結構/);
  assert.match(txt, /前一天（/);
  assert.match(txt, /隔天排定（/);
  assert.match(txt, /本週後續剩餘排定課表/);
  assert.match(txt, /心率區間：Z1≤128/);
  assert.match(txt, /個人風格校正/);
  assert.match(txt, /教練紀律/);
});

test('buildReviewPrompt blocks future prediction on historical reviews and marks ongoing week/year', () => {
  const st = makePromptState();
  st.activities = [
    { id: 'a1', name: 'Easy', date: '2025-11-10', distKm: 10, durationMin: 60, load: 55, avgHR: 140, hrZones: [600, 2400, 600, 0, 0] },
    { id: 'a2', name: 'Tempo', date: '2026-12-22', distKm: 8, durationMin: 44, load: 62, avgHR: 158, hrZones: [300, 900, 900, 540, 0] },
  ];
  st.reviews = {
    'weekly_2026-W52': { text: '上週狀態穩定，輕鬆跑心率平穩。', createdAt: '2026-12-24' },
    'monthly_2026-12': { text: '12 月穩步建立有氧基礎。', createdAt: '2026-12-24' },
  };
  const stNow = computePeriodStats([st.activities[0]], []);
  const stPrev = computePeriodStats([], []);

  // Historical month must NOT leak today's derived finish prediction
  const histMonth = buildReviewPrompt({
    st,
    type: 'monthly',
    periodId: '2025-11',
    stNow,
    stPrev,
    isMtd: false,
    startDate: '2025-11-01',
    endDate: '2025-11-30',
    todayIso: '2026-12-24',
  });
  assert.doesNotMatch(histMonth, /截至今日預測完賽/);
  assert.match(histMonth, /歷史區間/);
  assert.match(histMonth, /心率分布：Z1 17% \/ Z2 67% \/ Z3 17%/);

  // Ongoing weekly review must mark unfinished week and include next week's scheduled plan
  const wkNow = computePeriodStats([st.activities[1]], []);
  const curWeek = buildReviewPrompt({
    st,
    type: 'weekly',
    periodId: '2026-W52',
    stNow: wkNow,
    stPrev: stNow,
    isMtd: true,
    startDate: '2026-12-21',
    endDate: '2026-12-27',
    todayIso: '2026-12-24',
  });
  assert.match(curWeek, /本週尚未結束，截至今日/);
  assert.match(curWeek, /本週原訂排課與執行明細/);
  assert.match(curWeek, /下一週課表（程式實際排課）/);
  assert.match(curWeek, /前期對比/);

  // Ongoing yearly review must mark YTD and include monthly breakdown + cached monthly review
  const curYear = buildReviewPrompt({
    st,
    type: 'yearly',
    periodId: '2026',
    stNow: wkNow,
    stPrev: stNow,
    isMtd: true,
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    todayIso: '2026-12-24',
  });
  assert.match(curYear, /截至今日 YTD/);
  assert.match(curYear, /年度各月趨勢/);
  assert.match(curYear, /12 月穩步建立有氧基礎/);
});

test('buildChatContextPrompt includes recent chat history, neighbor weeks, and recent runs', () => {
  const st = makePromptState();
  st.activities = [{ id: 'r1', name: 'EZ', date: '2026-12-23', distKm: 7.5, durationMin: 46, load: 45, avgHR: 138 }];
  st.chat = [
    { role: 'user', text: '這週長跑會太硬嗎？' },
    { role: 'ai', text: '這週是基礎打底純有氧長跑，負擔適中。' },
  ];
  const txt = buildChatContextPrompt(st, '那明天要怎麼調整？', '2026-12-24');
  assert.match(txt, /近期對話紀錄/);
  assert.match(txt, /這週長跑會太硬嗎？/);
  assert.match(txt, /下週摘要/);
  assert.match(txt, /近 7 天實跑/);
  assert.match(txt, /心率區間：Z1≤128/);
  assert.match(txt, /教練紀律/);
});
