import assert from 'node:assert/strict';
import test from 'node:test';
import { applyWeeklyCoachSettlement, clampCoachCalibration } from '../core/calibration';
import { addDays } from '../core/dates';
import { getPlanPaceSet } from '../core/runnerProfile';
import {
  buildTrainingPlan,
  getWorkoutHighIntensityMin,
  getWorkoutQualityWorkMin,
  rebuildFutureKeepingCompleted,
  recomputeWeekLedgers,
  refreshPlanMetadata,
} from '../core/scheduler';
import { emptyState } from '../services/storage';

function makeBaseState(raceType: 'FM' | 'HM', weeksAhead: number, days: string[], intensity: 'steady' | 'balanced' | 'intense' = 'balanced') {
  const st = emptyState();
  st.raceType = raceType;
  st.raceName = `${raceType} Test`;
  st.raceDate = addDays('2026-12-24', weeksAhead * 7);
  st.intensity = intensity;
  st.runDays = days;
  st.weekTemplate = undefined as unknown as typeof st.weekTemplate;
  st.initMileage = raceType === 'HM' ? '30' : '45';
  st.initLongRun = raceType === 'HM' ? '12' : '16';
  st.paces = { z2: '6:00', t: '4:55', v: '4:28', source: 'test' };
  return st;
}

test('buildTrainingPlan respects triple long run caps and 80/20 Z3+ <= 25%', () => {
  for (const raceType of ['FM', 'HM'] as const) {
    for (const days of [
      ['週二', '週六', '週日'],
      ['週二', '週四', '週六', '週日'],
      ['週二', '週三', '週五', '週六', '週日'],
    ]) {
      for (const weeksAhead of [8, 16, 30]) {
        const st = makeBaseState(raceType, weeksAhead, days, 'intense');
        const weeks = buildTrainingPlan(st, { isFreshCreate: true, todayIso: '2026-12-24' });
        assert.ok(weeks.length >= weeksAhead);
        for (const w of weeks) {
          if (w.phaseKey === 'race' || w.hasBRace) continue;
          const lr = w.workouts.find((x) => x.type === 'long');
          if (lr) {
            assert.ok(lr.durationMin <= 166, `LR too long: ${lr.durationMin}m`);
            assert.ok(lr.distKm <= (raceType === 'FM' ? 35.1 : 22.1), `LR too far: ${lr.distKm}km`);
          }
          const paces = getPlanPaceSet(st, '2026-12-24');
          const totMin = w.workouts.reduce((s, x) => s + x.durationMin, 0) || 1;
          const qMin = w.workouts.reduce((s, x) => s + getWorkoutQualityWorkMin(x), 0);
          const hiMin = w.workouts.reduce((s, x) => s + getWorkoutHighIntensityMin(x, paces), 0);
          const maxTotal = w.workouts.length <= 3 ? 0.325 : 0.255;
          assert.ok(hiMin / totMin <= 0.205, `T/VO2 too high (${((hiMin / totMin) * 100).toFixed(1)}%) in W${w.weekNum} ${raceType} ${days.length}d ${weeksAhead}w`);
          assert.ok(qMin / totMin <= maxTotal, `Total Q too high (${((qMin / totMin) * 100).toFixed(1)}%) in W${w.weekNum} ${raceType} ${days.length}d ${weeksAhead}w`);
        }
      }
    }
  }
});

test('B-race forces next-day rest and post-race quality lock', () => {
  const st = makeBaseState('FM', 14, ['週一', '週二', '週四', '週六', '週日']);
  st.bRace = 'Half Tuneup';
  st.bRaceDate = addDays('2026-12-24', 6 * 7 + 3); // Sunday
  st.bRaceDist = '21.1';
  const weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-24' });
  const nextDay = addDays(st.bRaceDate, 1);
  const allWos = weeks.flatMap((w) => w.workouts);
  assert.equal(allWos.some((wo) => wo.date === nextDay), false, 'B-race next day must be rest');
  const lockWindow = allWos.filter((wo) => wo.date > st.bRaceDate && wo.date <= addDays(st.bRaceDate, 6));
  assert.equal(lockWindow.some((wo) => wo.type === 'quality'), false, 'no quality inside B-race recovery lock');
});

test('rebuildFutureKeepingCompleted freezes completed cards and updates ledgers', () => {
  const st = makeBaseState('FM', 12, ['週二', '週四', '週六', '週日']);
  st.weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-24' });
  const firstWo = st.weeks[0].workouts[0];
  firstWo.completed = true;
  firstWo.title = 'FROZEN_CARD';
  firstWo.realActivity = { id: 'real1', date: firstWo.date, distKm: 9.2, durationMin: 52 };

  st.intensity = 'intense';
  rebuildFutureKeepingCompleted(st, { todayIso: '2026-12-24' });
  const kept = st.weeks[0].workouts.find((x) => x.date === firstWo.date);
  assert.equal(kept?.title, 'FROZEN_CARD');
  assert.equal(kept?.completed, true);
  recomputeWeekLedgers(st.weeks[0], st.raceType);
  assert.equal(st.weeks[0].actualKm, 9.2);
});

test('clampCoachCalibration never speeds up pace and weekly settlement adjusts on heavy miss', () => {
  const clamped = clampCoachCalibration({ volDeltaPct: 0.4, paceDeltaSec: -25, qMainDeltaPct: 0.5 }, 'balanced');
  assert.equal(clamped.paceDeltaSec, 0);
  assert.equal(clamped.volDeltaPct, 0.05);
  assert.equal(clamped.qMainDeltaPct, 0.1);

  const st = makeBaseState('FM', 12, ['週二', '週四', '週六', '週日']);
  st.weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-24' });
  st.currentWeekIdx = 1;
  st.weeks[0].isResidualNew = false;
  st.lastSettledWeekKey = '';
  const settled = applyWeeklyCoachSettlement(st, '2026-12-28');
  assert.equal(settled, true);
  assert.match(st.lastSettlementLog, /完成率 0%/);
  assert.equal(st.weeks[1].workouts.some((x) => x.type === 'quality'), false);
});

test('residual Week 1 is labeled clearly, excluded from isPeak, and explains mileage gap', () => {
  // 2026-12-24 is Thursday, so fresh create trims Mon-Wed from Week 1
  const st = makeBaseState('FM', 5, ['週一', '週二', '週四', '週六', '週日'], 'balanced');
  st.initMileage = '60';
  st.initLongRun = '16';
  const weeks = buildTrainingPlan(st, { isFreshCreate: true, todayIso: '2026-12-24' });
  assert.equal(weeks[0].isResidualNew, true);
  assert.equal(weeks[0].isPeak, false);
  assert.match(weeks[0].subtitle, /殘週（剩餘 \d+ 課）/);
  assert.match(st.planCapacityWarning, /首週殘週說明/);
});

test('planCapacityWarning surfaces actual peak below initMileage even under short/capped plans', () => {
  const st = makeBaseState('FM', 6, ['週二', '週四', '週六', '週日'], 'balanced');
  st.initMileage = '60';
  st.initLongRun = '12';
  const weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-21' }); // Monday (full week)
  const peakWk = weeks.find((w) => w.isPeak);
  assert.ok(peakWk);
  assert.ok(peakWk.plannedKm < 57, `expected capped peak below 57km, got ${peakWk.plannedKm}`);
  assert.match(st.planCapacityWarning, /(週量上限提醒|時間預算提醒)/);
  assert.match(st.planCapacityWarning, new RegExp(`${peakWk.plannedKm} km`));
});

test('refreshPlanMetadata repairs legacy/cloud-restored plans without touching workouts', () => {
  const st = makeBaseState('FM', 6, ['週二', '週四', '週六', '週日'], 'balanced');
  st.initMileage = '60';
  st.initLongRun = '12';
  st.weeks = buildTrainingPlan(st, { isFreshCreate: true, todayIso: '2026-12-24' });
  const origCount = st.weeks[0].workouts.length;
  // Simulate an older cloud-restored plan lacking metadata & warnings
  st.weeks[0].isResidualNew = false;
  st.weeks[0].isPeak = true;
  st.weeks[0].subtitle = '基礎打底週 · 巔峰跑量';
  st.planCapacityWarning = '';

  refreshPlanMetadata(st, '2026-12-24');
  assert.equal(st.weeks[0].workouts.length, origCount);
  assert.equal(st.weeks[0].isResidualNew, true);
  assert.equal(st.weeks[0].isPeak, false);
  assert.match(st.weeks[0].subtitle, /殘週（剩餘 \d+ 課）/);
  assert.match(st.planCapacityWarning, /首週殘週說明/);
  assert.match(st.planCapacityWarning, /(週量上限提醒|時間預算提醒)/);
});

test('2-day and 3-day intense plans enforce T/VO2 <= 20% and pyramidal total Q <= 32% with clean step km', () => {
  for (const days of [
    ['週二', '週六'],
    ['週二', '週四', '週六'],
  ]) {
    const st = makeBaseState('FM', 6, days, 'intense');
    const paces = getPlanPaceSet(st, '2026-12-21');
    const weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-21' });
    for (const w of weeks) {
      if (w.phaseKey === 'race' || w.hasBRace) continue;
      const totMin = w.workouts.reduce((s, x) => s + x.durationMin, 0) || 1;
      const qMin = w.workouts.reduce((s, x) => s + getWorkoutQualityWorkMin(x), 0);
      const hiMin = w.workouts.reduce((s, x) => s + getWorkoutHighIntensityMin(x, paces), 0);
      assert.ok(
        hiMin / totMin <= 0.205,
        `T/VO2 leak (${((hiMin / totMin) * 100).toFixed(1)}%) on ${days.length}d W${w.weekNum}`
      );
      assert.ok(
        qMin / totMin <= 0.325,
        `Total Q leak (${((qMin / totMin) * 100).toFixed(1)}%) on ${days.length}d W${w.weekNum}`
      );
      for (const wo of w.workouts) {
        for (const step of wo.steps || []) {
          if (step.duration) {
            assert.equal(
              /\d\.\d{3,}\s*km/i.test(step.duration),
              false,
              `unrounded float km in step duration: ${step.duration}`
            );
          }
        }
      }
    }
  }
});

test('rebuildFutureKeepingCompleted handles extending plan and moving B-race without duplicate dates or UIDs', () => {
  const st = makeBaseState('FM', 10, ['週二', '週四', '週六', '週日']);
  st.bRace = 'Tuneup';
  st.bRaceDate = '2027-01-31';
  st.bRaceDist = '21.1';
  st.weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-21' });
  st.weeks[0].workouts[0].completed = true;
  st.weeks[0].workouts[0].title = 'KEEP_DONE';

  st.raceDate = '2027-05-02';
  st.bRaceDate = '2027-03-14';
  rebuildFutureKeepingCompleted(st, { todayIso: '2026-12-22' });

  const allWos = st.weeks.flatMap((w) => w.workouts);
  assert.equal(allWos.length, new Set(allWos.map((x) => x.date)).size);
  assert.equal(allWos.some((x) => x.date === '2027-01-31' && x.type === 'b-race'), false);
  assert.equal(allWos.some((x) => x.date === '2027-03-14' && x.type === 'b-race'), true);
  assert.equal(allWos.some((x) => x.date === '2027-05-02' && x.type === 'race'), true);
  assert.equal(st.weeks[0].workouts.some((x) => x.title === 'KEEP_DONE'), true);
});


