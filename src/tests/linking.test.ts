import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, todayStr } from '../core/dates';
import { emptyState } from '../services/storage';
import { autoLinkRunCoachActivities, dedupeRunCandidates } from '../services/intervals';

describe('autoLinkRunCoachActivities (v15.3 parity)', () => {
  it('links only [RunCoach]-tagged runs within past 14 days, updates shoe km, and avoids duplicate ids', () => {
    const today = todayStr();
    const twoDaysAgo = addDays(today, -2);
    const twentyDaysAgo = addDays(today, -20);

    const st = emptyState();
    st.shoes = [{ name: 'Easy Shoe', km: 100, tags: ['恢復與輕鬆跑'] }];
    st.weeks = [
      {
        weekNum: 1,
        startDate: addDays(today, -6),
        subtitle: 'W1',
        phaseKey: 'base',
        plannedKm: 20,
        plannedMin: 120,
        totalKm: 20,
        totalMin: 120,
        actualKm: 0,
        workouts: [
          {
            id: 'wo1',
            date: twoDaysAgo,
            day: '週一',
            title: '輕鬆跑',
            type: 'easy',
            durationMin: 40,
            distKm: 7,
            pace: '5:40',
            paceSec: 340,
            qualityWorkMin: 0,
            steps: [],
            completed: false,
          },
          {
            id: 'wo2',
            date: today,
            day: '週三',
            title: '節奏跑',
            type: 'easy',
            durationMin: 45,
            distKm: 8,
            pace: '5:30',
            paceSec: 330,
            qualityWorkMin: 0,
            steps: [],
            completed: false,
          },
          {
            id: 'wo3',
            date: twentyDaysAgo,
            day: '週五',
            title: '舊課表',
            type: 'easy',
            durationMin: 30,
            distKm: 5,
            pace: '6:00',
            paceSec: 360,
            qualityWorkMin: 0,
            steps: [],
            completed: false,
          },
        ],
      },
    ];

    st.activities = [
      { id: 'a1', name: '[RunCoach] 輕鬆跑', date: twoDaysAgo, distKm: 7.2, durationMin: 41, load: 45, avgHR: 140 },
      { id: 'a2', name: '晨間慢跑', date: today, distKm: 8.1, durationMin: 44, load: 50, avgHR: 145 }, // untagged -> must NOT auto-link
      { id: 'a3', name: '[RunCoach] 舊課表', date: twentyDaysAgo, distKm: 5.1, durationMin: 31, load: 30, avgHR: 138 }, // older than 14d -> skip
    ];

    const linked = autoLinkRunCoachActivities(st);
    assert.equal(linked, 1);
    assert.equal(st.weeks[0].workouts[0].realActivity?.id, 'a1');
    assert.equal(st.weeks[0].workouts[0].completed, true);
    assert.equal(st.weeks[0].workouts[1].realActivity, undefined);
    assert.equal(st.weeks[0].workouts[2].realActivity, undefined);
    assert.equal(st.shoes[0].km, 107.2);
    assert.ok(st.activityArchive['a1']);

    // Re-running must be idempotent
    const linkedAgain = autoLinkRunCoachActivities(st);
    assert.equal(linkedAgain, 0);
    assert.equal(st.shoes[0].km, 107.2);
  });

  it('dedupeRunCandidates removes duplicates and pins currently linked id first', () => {
    const out = dedupeRunCandidates(
      [
        { id: 'x1', name: 'Run 1', date: '2026-12-20', distKm: 5, durationMin: 30, load: 30, avgHR: 140 },
        { id: 'x2', name: 'Run 2', date: '2026-12-22', distKm: 10, durationMin: 55, load: 60, avgHR: 150 },
        { id: 'x1', name: 'Run 1 dup', date: '2026-12-20', distKm: 5, durationMin: 30, load: 30, avgHR: 140 },
      ],
      'x1'
    );
    assert.equal(out.length, 2);
    assert.equal(out[0].id, 'x1');
    assert.equal(out[1].id, 'x2');
  });
});
