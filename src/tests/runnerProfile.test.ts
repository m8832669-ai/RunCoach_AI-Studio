import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chooseBestPaceResult,
  computeEFStats,
  computeHRZones,
  computePacesFromActivities,
  computePacesFromStreams,
  computeReadiness,
  computeStreakFromActivities,
  determineTier,
  findBestWindowInStreams,
  getDerivedMarathonPaceAndDur,
  getPlanPaceSet,
  pickStreamTargetRuns,
  verifyPaceLadderMonotonic,
} from '../core/runnerProfile';
import type { RunActivity, WellnessState } from '../types';

const baseWellness: WellnessState = {
  readiness: null,
  rhr: 50,
  hrv: 58,
  sleepHrs: 7.8,
  sleepScore: 86,
  acwr: 1.05,
  ctl: 45,
  ctlTrend: '上升',
  vo2max: 52,
  ef: null,
  efDeltaPct: null,
  pm25: null,
  updatedDates: { sleep: '2026-12-24', sleepScoreDate: '2026-12-24' },
};

test('computeHRZones uses LTHR when available and falls back to HRR', () => {
  const lthrZ = computeHRZones(170, 190, 50);
  assert.ok(lthrZ);
  assert.equal(lthrZ.z4, Math.round(170 * 0.99));
  assert.match(lthrZ.method, /LTHR/);

  const hrrZ = computeHRZones(null, 190, 50);
  assert.ok(hrrZ);
  assert.equal(hrrZ.z5, 190);
  assert.match(hrrZ.method, /HRR/);

  assert.equal(computeHRZones(null, null, 50, ''), null);
});

test('computePacesFromActivities distinguishes T1, T2, indoor fallback, and T4', () => {
  const t1 = computePacesFromActivities([], 3.7, 170);
  assert.equal(t1.trace.chosenTier, 'T1_ICU_THRESHOLD');
  assert.equal(t1.paces?.confidence, 'high');

  const outdoorRuns: RunActivity[] = [
    { id: '1', date: '2026-12-20', distKm: 10, durationMin: 55, avgHR: 145, isIndoor: false },
    { id: '2', date: '2026-12-22', distKm: 8, durationMin: 42, avgHR: 150, isIndoor: false },
  ];
  const t2 = computePacesFromActivities(outdoorRuns, null, 170);
  assert.equal(t2.trace.chosenTier, 'T2_EF_LTHR');
  assert.equal(t2.paces?.confidence, 'medium');

  const indoorRuns: RunActivity[] = [
    { id: '3', date: '2026-12-20', distKm: 10, durationMin: 55, avgHR: 145, type: 'Treadmill' },
    { id: '4', date: '2026-12-22', distKm: 8, durationMin: 42, avgHR: 150, trainer: true },
  ];
  const t2Indoor = computePacesFromActivities(indoorRuns, null, 170);
  assert.equal(t2Indoor.trace.usedIndoorFallback, true);
  assert.equal(t2Indoor.paces?.confidence, 'low');

  const t4 = computePacesFromActivities([], null, null);
  assert.equal(t4.trace.chosenTier, 'T4_NONE');
  assert.equal(t4.paces, null);
});

test('findBestWindowInStreams & computePacesFromStreams find steady 20m block', () => {
  const n = 1500;
  const time = Array.from({ length: n }, (_, i) => i);
  const vel = Array.from({ length: n }, (_, i) => (i >= 100 && i < 1350 ? 3.8 : 2.5));
  const hr = Array.from({ length: n }, (_, i) => (i >= 100 && i < 1350 ? 168 : 130));
  const win = findBestWindowInStreams({ time, velocity_smooth: vel, heartrate: hr }, 1200, 155, 180);
  assert.ok(win);
  assert.ok(win.speedMs > 3.7);
  const paces = computePacesFromStreams([{ date: '2026-12-20', streams: { time, velocity_smooth: vel, heartrate: hr } }], 170);
  assert.ok(paces);
  assert.equal(paces.confidence, 'high');
});

test('computeReadiness ignores stale sleep and clamps score to [15, 99]', () => {
  const freshScore = computeReadiness(baseWellness, '2026-12-24');
  assert.ok(freshScore != null && freshScore >= 85);

  const staleWl: WellnessState = {
    ...baseWellness,
    sleepHrs: 4.0,
    updatedDates: { sleep: '2026-12-20' },
  };
  const scoreWithStaleSleep = computeReadiness(staleWl, '2026-12-24');
  assert.ok(scoreWithStaleSleep != null && scoreWithStaleSleep > 70);
});

test('computeEFStats and streak compute accurate metrics', () => {
  const runs: RunActivity[] = [
    { id: 'a', date: '2026-12-22', distKm: 10, durationMin: 55, avgHR: 145 },
    { id: 'b', date: '2026-12-23', distKm: 8, durationMin: 44, avgHR: 142 },
    { id: 'c', date: '2026-12-24', distKm: 12, durationMin: 64, avgHR: 146 },
    { id: 'd', date: '2026-12-24', distKm: 10, durationMin: 35, avgHR: 140, isIndoor: true, name: 'Treadmill Run' },
  ];
  assert.equal(computeStreakFromActivities(runs, '2026-12-24'), 3);
  const ef = computeEFStats(runs, new Date('2026-12-24T12:00:00').getTime());
  assert.ok(ef.ef != null && ef.ef > 1.1 && ef.ef < 1.5);
  assert.equal(ef.series.length, 3);
});

test('elite speed compression and monotonic pace ladder hold under tight inputs', () => {
  const elite = getDerivedMarathonPaceAndDur(
    {
      raceType: 'FM',
      paces: { z2: '4:35', t: '3:45', v: '3:28', source: 'test' },
      raceDate: '2027-06-01',
      bRaceDate: '',
      intensity: 'intense',
      wellness: baseWellness,
    },
    '2026-12-24'
  );
  const mid = getDerivedMarathonPaceAndDur(
    {
      raceType: 'FM',
      paces: { z2: '6:10', t: '5:00', v: '4:30', source: 'test' },
      raceDate: '2027-06-01',
      bRaceDate: '',
      intensity: 'intense',
      wellness: baseWellness,
    },
    '2026-12-24'
  );
  assert.ok(elite.gainPct < mid.gainPct, `expected elite gainPct (${elite.gainPct}) < mid (${mid.gainPct})`);
  assert.equal(determineTier('FM', 210), 3);
  assert.equal(determineTier('FM', 250), 2);
  assert.equal(determineTier('FM', 300), 1);
  assert.equal(determineTier('HM', 100), 3);

  const narrowLadder = getPlanPaceSet(
    {
      raceType: 'FM',
      paces: { z2: '4:30', t: '4:20', v: '4:18', source: 'narrow' },
      raceDate: '2027-12-20',
      bRaceDate: '',
      intensity: 'intense',
      wellness: baseWellness,
    },
    '2026-12-24'
  );
  assert.equal(verifyPaceLadderMonotonic(narrowLadder), true);
});

test('pickStreamTargetRuns includes older fast outdoor runs and skips indoor/short runs', () => {
  const runs: RunActivity[] = [
    { id: 'fast-old', date: '2026-10-10', distKm: 10, durationMin: 45, isIndoor: false },
    { id: 'indoor-fast', date: '2026-12-20', distKm: 10, durationMin: 40, isIndoor: true },
    { id: 'short-fast', date: '2026-12-21', distKm: 3, durationMin: 12, isIndoor: false },
    { id: 'r1', date: '2026-12-10', distKm: 8, durationMin: 52, isIndoor: false },
    { id: 'r2', date: '2026-12-12', distKm: 8, durationMin: 53, isIndoor: false },
    { id: 'r3', date: '2026-12-15', distKm: 8, durationMin: 51, isIndoor: false },
    { id: 'r4', date: '2026-12-18', distKm: 8, durationMin: 50, isIndoor: false },
    { id: 'r5', date: '2026-12-22', distKm: 8, durationMin: 49, isIndoor: false },
    { id: 'r6', date: '2026-12-23', distKm: 8, durationMin: 48, isIndoor: false },
  ];
  const picked = pickStreamTargetRuns(runs, 6);
  const ids = picked.map((r) => r.id);
  assert.equal(picked.length, 6);
  assert.equal(new Set(ids).size, 6);
  assert.ok(ids.includes('fast-old'));
  assert.ok(ids.includes('r6'));
  assert.ok(!ids.includes('indoor-fast'));
  assert.ok(!ids.includes('short-fast'));
});

test('chooseBestPaceResult prefers high-conf stream, keeps direct EF x LTHR over low-conf stream, and prefers stream over T3', () => {
  const efRes = computePacesFromActivities(
    [
      { id: '1', date: '2026-12-20', distKm: 10, durationMin: 55, avgHR: 145, isIndoor: false },
      { id: '2', date: '2026-12-22', distKm: 8, durationMin: 42, avgHR: 150, isIndoor: false },
    ],
    null,
    170
  );
  const highStream = { z2: '5:30', t: '4:30', v: '4:05', source: 'stream high', confidence: 'high' as const };
  const lowStream = { z2: '6:10', t: '5:00', v: '4:32', source: 'stream low', confidence: 'low' as const };

  const pickedHigh = chooseBestPaceResult(efRes, highStream);
  assert.equal(pickedHigh.paces?.source, 'stream high');
  assert.equal(pickedHigh.trace.chosenTier, 'STREAM_WINDOW');

  const keptEf = chooseBestPaceResult(efRes, lowStream);
  assert.equal(keptEf.trace.chosenTier, 'T2_EF_LTHR');

  const t3Res = computePacesFromActivities(
    [{ id: '1', date: '2026-12-20', distKm: 10, durationMin: 55, isIndoor: false }],
    null,
    null
  );
  const pickedLowOverT3 = chooseBestPaceResult(t3Res, lowStream);
  assert.equal(pickedLowOverT3.paces?.source, 'stream low');
  assert.equal(pickedLowOverT3.trace.chosenTier, 'STREAM_WINDOW');
});
