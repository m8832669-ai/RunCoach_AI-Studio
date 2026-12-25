import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChatProposalToState, buildChatWorkoutProposal } from '../ai/chatProposals';
import { addDays } from '../core/dates';
import { computeWorkoutNutrition } from '../core/nutrition';
import { computePeriodStats, detectColdStartPeriod } from '../core/reviews';
import { buildTrainingPlan } from '../core/scheduler';
import { scanPayloadForSecrets, stripSecretsForExport, validateKeyPlacement } from '../core/security';
import { buildSegmentsFromTelemetry, parseHealthFitCsv, parseStreamsCsv } from '../core/telemetry';
import { emptyState } from '../services/storage';

test('parseStreamsCsv normalizes cadence, GCT, VO, and stride units', () => {
  const csv = [
    'time,heartrate,velocity_smooth,cadence,distance,stance_time,vertical_oscillation,step_length',
    '0,130,3.0,88,0,0.24,90,1150',
    '1,132,3.1,89,3,0.23,88,1180',
    '2,135,3.2,90,6,0.22,85,1200',
  ].join('\n');
  const p = parseStreamsCsv(csv);
  assert.ok(p);
  assert.equal(p.cad[0], 176);
  assert.equal(p.gct[0], 240);
  assert.equal(p.vo[0], 9);
  assert.equal(p.stride[0], 1.15);
});

test('buildSegmentsFromTelemetry hides GCT/VO for indoor runs and calculates HRR60', () => {
  const time = Array.from({ length: 180 }, (_, i) => i);
  const hr = Array.from({ length: 180 }, (_, i) => (i < 60 ? 150 : i < 120 ? 175 : Math.max(125, 175 - (i - 120) * 0.5)));
  const vel = Array.from({ length: 180 }, () => 3.5);
  const parsed = {
    headers: ['time', 'heartrate', 'velocity_smooth'],
    time,
    hr,
    vel,
    cad: time.map(() => 180),
    dist: time.map((t) => t * 3.5),
    gct: time.map(() => 235),
    vo: time.map(() => 8.5),
    stride: time.map(() => 1.16),
    watts: time.map(() => null),
  };
  const ivs = {
    icu_intervals: [
      { start_time: 0, end_time: 59, type: 'WARMUP', label: 'Warmup' },
      { start_time: 60, end_time: 119, type: 'WORK', label: 'Work' },
      { start_time: 120, end_time: 179, type: 'RECOVERY', label: 'Recovery' },
    ],
  };
  const indoor = buildSegmentsFromTelemetry({ trainer: true, type: 'Treadmill', durationMin: 3 }, ivs, parsed);
  assert.equal(indoor.isIndoor, true);
  assert.equal(indoor.hasGct, false);
  assert.equal(indoor.hasVo, false);

  const outdoor = buildSegmentsFromTelemetry({ trainer: false, type: 'Run', durationMin: 3 }, ivs, parsed);
  assert.equal(outdoor.hasGct, true);
  assert.equal(outdoor.hasVo, true);
});

test('computeWorkoutNutrition respects heat levels and flags dual-carb at >= 40g gel', () => {
  const wo = {
    type: 'long' as const,
    title: '核心長跑：混合馬配',
    durationMin: 150,
    distKm: 26,
    paceSec: 345,
    steps: [{ kind: 'main' as const, duration: '26 km', paceSec: 345 }],
  };
  const hot = computeWorkoutNutrition(wo, { temp: 31, hum: 82, adjSec: 12 }, { gelCarbG: 40, weightKg: 68 });
  assert.ok(hot);
  assert.equal(hot.heat.lv, 3);
  assert.equal(hot.needDualCarb, true);
  assert.ok(hot.nodes.length >= 2);
});

test('parseHealthFitCsv imports run entries and filters non-runs', () => {
  const csv = [
    'Date,Type,Name,Distance,Duration,Avg HR,Elevation Gain',
    '2026-12-20,Run,Morning Easy,10.5,58:30,142,45',
    '2026-12-21,Cycling,Indoor Bike,25.0,60:00,130,0',
    '2026-12-22,Treadmill,Interval Session,8.0,42:00,162,0',
  ].join('\n');
  const runs = parseHealthFitCsv(csv);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].distKm, 10.5);
  assert.equal(runs[1].isIndoor, true);
});

test('secret firewall blocks misplaced keys and strips secrets on backup export', () => {
  const fakeGhp = 'ghp_1234567890abcdefghijklmnop';
  const fakeAi = 'AIzaSyFakeKey1234567890abcdefg';
  assert.equal(validateKeyPlacement('icuId', fakeAi).ok, false);
  assert.equal(validateKeyPlacement('geminiKey', fakeGhp).ok, false);
  assert.equal(validateKeyPlacement('ghToken', fakeAi).ok, false);
  assert.equal(validateKeyPlacement('icuId', 'i12345').ok, true);

  const st = emptyState();
  st.ghToken = fakeGhp;
  st.geminiKey = fakeAi;
  st.icuKey = 'icu_secret_value_123456';
  assert.equal(scanPayloadForSecrets({ note: fakeGhp }).blocked, true);

  const exported = stripSecretsForExport(st);
  assert.equal(exported.ghToken, '');
  assert.equal(exported.geminiKey, '');
  assert.equal(exported.icuKey, '');
});

test('detectColdStartPeriod identifies fresh history without earlier CTL', () => {
  const stats = computePeriodStats([{ id: '1', date: '2026-12-10', distKm: 12, durationMin: 65, avgHR: 145 }], []);
  assert.equal(detectColdStartPeriod('2026-12-01', stats, 'monthly', [{ id: '1', date: '2026-12-10', distKm: 12, durationMin: 65 }], []), true);
});

test('buildChatWorkoutProposal enforces allowed actions and recomputes ledgers on accept', () => {
  const st = emptyState();
  st.raceDate = addDays('2026-12-24', 70);
  st.paces = { z2: '6:00', t: '4:55', v: '4:28', source: 'test' };
  st.weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-24' });
  const target = st.weeks[0].workouts.find((w) => w.date >= '2026-12-24' && w.type !== 'easy');
  assert.ok(target);

  assert.equal(buildChatWorkoutProposal(st, { workoutId: target.id, action: 'speed_up' }, '2026-12-24'), null);
  const prop = buildChatWorkoutProposal(st, { workoutId: target.id, action: 'convert_to_rest', intro: '疲勞保護' }, '2026-12-24');
  assert.ok(prop);
  const prevKm = st.weeks[0].plannedKm;
  assert.equal(applyChatProposalToState(st, prop), true);
  assert.ok(st.weeks[0].plannedKm < prevKm);
});
