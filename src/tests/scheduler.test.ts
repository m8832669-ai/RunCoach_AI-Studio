import assert from 'node:assert/strict';
import test from 'node:test';
import { applyWeeklyCoachSettlement, clampCoachCalibration } from '../core/calibration';
import { addDays } from '../core/dates';
import { getPlanPaceSet } from '../core/runnerProfile';
import {
  applyEasyPacePreset,
  buildProgressionStepPaces,
  buildTrainingPlan,
  calcStepsExactKm,
  calcStepsExactMin,
  evaluatePlanCapacity,
  getRecoveryDurCapMin,
  getWorkoutHighIntensityMin,
  getWorkoutQualityWorkMin,
  hasRealPaceData,
  inferEasyPacePresetKey,
  rebuildFutureKeepingCompleted,
  recomputeWeekLedgers,
  refreshPlanMetadata,
  suggestAddOneDayTemplate,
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
          const isLow = w.workouts.length <= 3;
          const maxTotal = isLow ? 0.325 : w.phaseKey === 'specific' ? 0.285 : 0.255;
          const maxHi = isLow ? 0.155 : 0.105;
          assert.ok(hiMin / totMin <= maxHi, `T/VO2 too high (${((hiMin / totMin) * 100).toFixed(1)}%) in W${w.weekNum} ${raceType} ${days.length}d ${weeksAhead}w`);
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

test('easy_strides matches step km/min, recovery follows tiered cap, and 7-day LR share stays capped', () => {
  const st = makeBaseState('FM', 16, ['週一', '週二', '週三', '週四', '週五', '週六', '週日'], 'intense');
  st.initMileage = '70';
  st.initLongRun = '22';
  st.paces = { z2: '7:05', t: '5:45', v: '5:12', source: 'test' };
  const paces = getPlanPaceSet(st, '2026-12-21');
  const weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-21' });
  for (const w of weeks) {
    for (const wo of w.workouts) {
      if (wo.role === 'easy_strides' && wo.steps?.length) {
        const sKm = calcStepsExactKm(wo.steps, paces.easySec);
        const sMin = calcStepsExactMin(wo.steps, paces.easySec);
        assert.ok(Math.abs(sKm - wo.distKm) <= 0.2, `easy_strides km mismatch: ${wo.distKm} vs ${sKm}`);
        assert.ok(Math.abs(sMin - wo.durationMin) <= 1, `easy_strides min mismatch: ${wo.durationMin} vs ${sMin}`);
      }
      if (wo.role === 'recovery') {
        const cap = getRecoveryDurCapMin(w.plannedKm, { isDeload: w.isDeload, isTaper: w.phaseKey === 'taper' });
        assert.ok(wo.durationMin <= cap, `recovery bloated: ${wo.durationMin}m > cap ${cap}m (wk ${w.plannedKm}k)`);
      }
      if (w.phaseKey !== 'race' && w.phaseKey !== 'taper' && wo.type === 'long') {
        assert.ok(wo.distKm / w.plannedKm <= 0.28, `7-day LR share too high: ${((wo.distKm / w.plannedKm) * 100).toFixed(1)}%`);
      }
    }
  }
});

test('dynamic taper uses 2 weeks for <70k FM peak and 3 monotonic weeks for >=70k FM peak', () => {
  const lowSt = makeBaseState('FM', 16, ['週一', '週二', '週四', '週五', '週日'], 'intense');
  lowSt.initMileage = '45';
  lowSt.initLongRun = '16';
  lowSt.paces = { z2: '7:05', t: '5:45', v: '5:12', source: 'test' };
  const lowWeeks = buildTrainingPlan(lowSt, { isFreshCreate: false, todayIso: '2026-12-21' });
  assert.equal(lowWeeks.filter((w) => w.phaseKey === 'taper').length, 1);

  const highSt = makeBaseState('FM', 16, ['週一', '週二', '週四', '週五', '週日'], 'intense');
  highSt.initMileage = '72';
  highSt.initLongRun = '24';
  highSt.paces = { z2: '5:30', t: '4:35', v: '4:08', source: 'test' };
  const highWeeks = buildTrainingPlan(highSt, { isFreshCreate: false, todayIso: '2026-12-21' });
  const highTapers = highWeeks.filter((w) => w.phaseKey === 'taper');
  assert.equal(highTapers.length, 2);
  assert.ok(highTapers[1].plannedKm <= highTapers[0].plannedKm, '3-week taper must be monotonic');
});

test('42.2km B-race taper stays monotonic and rebuild preserves selected future week index', () => {
  const st = makeBaseState('FM', 12, ['週一', '週二', '週四', '週五', '週日'], 'balanced');
  st.initMileage = '55';
  st.initLongRun = '20';
  st.bRace = '42k B';
  st.bRaceDate = addDays('2026-12-21', 8 * 7 + 6);
  st.bRaceDist = '42.2';
  st.weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-21' });
  const tapers = st.weeks.filter((w) => w.phaseKey === 'taper');
  for (let i = 1; i < tapers.length; i++) {
    assert.ok(tapers[i].plannedKm <= tapers[i - 1].plannedKm, `taper rebounded: ${tapers[i - 1].plannedKm} -> ${tapers[i].plannedKm}`);
  }

  st.selectedWeekIdx = 6;
  rebuildFutureKeepingCompleted(st, { todayIso: '2026-12-22' });
  assert.equal(st.selectedWeekIdx, 6);
});

test('base phase diversifies aerobic pool, keeps paces between easySec and mpSec, alternates lr_steady/lr_progression, and places easy_strides before long run', () => {
  const st = makeBaseState('FM', 24, ['週一', '週二', '週四', '週六', '週日'], 'balanced');
  st.initMileage = '45';
  st.initLongRun = '14';
  const paces = getPlanPaceSet(st);
  const weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-21' });
  const baseWeeks = weeks.filter((w) => w.phaseKey === 'base');
  assert.ok(baseWeeks.length >= 6);

  const roles = new Set<string>();
  let lrSteady = 0;
  let lrProg = 0;
  let stridesOnSat = 0;
  let stridesTotal = 0;

  for (const w of baseWeeks) {
    for (const wo of w.workouts) {
      if (wo.role) roles.add(wo.role);
      if (wo.role === 'lr_steady') lrSteady++;
      if (wo.role === 'lr_progression') lrProg++;
      if (wo.role === 'fartlek_light') {
        assert.ok(!wo.title?.includes('後期過渡'), `fartlek_light title should not claim late transition: ${wo.title}`);
      }
      if (wo.role === 'easy_strides') {
        stridesTotal++;
        if (wo.day === '週六') stridesOnSat++;
      }
      if (wo.role === 'steady_state' || wo.role === 'steady_state_light' || wo.role === 'lr_steady') {
        const main = wo.steps?.find((x) => x.kind === 'main');
        assert.ok(main?.paceSec && main.paceSec > paces.mpSec && main.paceSec < paces.easySec, `steady pace out of range: ${main?.paceSec}`);
      }
      if (wo.role === 'progression' || wo.role === 'progression_light' || wo.role === 'lr_progression') {
        for (const s of wo.steps || []) {
          if (s.kind === 'prog' && s.paceSec) {
            assert.ok(s.paceSec > paces.mpSec && s.paceSec < paces.easySec, `base prog pace out of range: ${wo.role} ${s.paceSec}`);
          }
        }
      }
    }
  }

  assert.ok(roles.has('steady_state') || roles.has('steady_state_light'), 'should include steady_state');
  assert.ok(roles.has('fartlek_medium') || roles.has('fartlek_light'), 'should include fartlek variety');
  assert.ok(lrSteady >= 1 && lrProg >= 1, `should alternate lr_steady (${lrSteady}) and lr_progression (${lrProg})`);
  assert.ok(stridesTotal > 0 && stridesOnSat === stridesTotal, `easy_strides should sit on Saturday before Sunday LR (${stridesOnSat}/${stridesTotal})`);
});

test('continuity fixes prevent lead mismatch, steady_state collapse, alternations gear leap, and hard post-B-race spike', () => {
  const st = makeBaseState('FM', 20, ['週二', '週四', '週六', '週日'], 'balanced');
  st.initMileage = '50';
  st.initLongRun = '15';
  const weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2027-01-04' });

  let prevSteadyQ: number | null = null;
  for (const w of weeks) {
    for (const wo of w.workouts) {
      const wuStep = wo.steps?.find((x) => x.kind === 'warmup');
      const wuM = wuStep?.label ? /^(\d+)\s*分鐘/.exec(wuStep.label) : null;
      const leadM = wo.lead ? /^(\d+)\s*分鐘暖身後/.exec(wo.lead) : null;
      if (wuM && leadM) {
        assert.equal(wuM[1], leadM[1], `lead warmup mismatch on ${wo.date} ${wo.role}`);
      }
      if (!w.isDeload && w.phaseKey !== 'taper' && w.phaseKey !== 'race' && wo.role === 'steady_state') {
        const q = getWorkoutQualityWorkMin(wo);
        if (prevSteadyQ !== null) {
          assert.ok(q >= prevSteadyQ * 0.72, `steady_state dropped sharply: ${prevSteadyQ} -> ${q}`);
        }
        prevSteadyQ = q;
      }
    }
  }

  // B-race return week softens quality and keeps long run aerobic
  const bSt = makeBaseState('FM', 20, ['週一', '週二', '週四', '週六', '週日'], 'balanced');
  bSt.initMileage = '50';
  bSt.initLongRun = '15';
  bSt.raceDate = addDays('2027-01-04', 20 * 7 - 1);
  bSt.bRace = '21.1k B';
  bSt.bRaceDate = addDays('2027-01-04', 12 * 7 + 6);
  bSt.bRaceDist = '21.1';
  const bWeeks = buildTrainingPlan(bSt, { isFreshCreate: false, todayIso: '2027-01-04' });
  const w12 = bWeeks[11];
  const w15 = bWeeks[14];
  assert.ok(w15.workouts.some((x) => x.role === 'lr_pure'), 'post-B-race return week should keep long run aerobic');
  const q12 = w12.workouts.reduce((s, x) => s + getWorkoutQualityWorkMin(x), 0);
  const q15 = w15.workouts.reduce((s, x) => s + getWorkoutQualityWorkMin(x), 0);
  assert.ok(q15 <= q12 * 1.15, `post-B-race return quality spiked too high: W12=${q12}m -> W15=${q15}m`);

  // Check alternations_float across build -> specific never leaps >35%
  let prevAltQ: number | null = null;
  for (const w of bWeeks) {
    if (w.isDeload || w.phaseKey === 'taper' || w.phaseKey === 'race') continue;
    for (const wo of w.workouts) {
      if (wo.role === 'alternations_float') {
        const q = getWorkoutQualityWorkMin(wo);
        if (prevAltQ !== null) {
          assert.ok(q <= prevAltQ * 1.35, `alternations_float leaped: ${prevAltQ} -> ${q}`);
        }
        prevAltQ = q;
      }
    }
  }
});

test('progression runs space paces evenly inside runner easy-to-MP span and wave deloads drop >= 15% from prior week', () => {
  const paceProfiles = [
    { mpSec: 373, easySec: 410 }, // slow
    { mpSec: 338, easySec: 375 }, // mid
    { mpSec: 283, easySec: 310 }, // fast
    { mpSec: 338, easySec: 405 }, // wide gap
    { mpSec: 344, easySec: 374 }, // tight gap
  ];
  for (const p of paceProfiles) {
    for (const segs of [3, 4]) {
      for (const isBase of [true, false]) {
        const { stepPaces } = buildProgressionStepPaces(p, segs, isBase);
        const diffs = stepPaces.slice(0, -1).map((s, i) => s - stepPaces[i + 1]);
        assert.ok(Math.max(...diffs) - Math.min(...diffs) <= 1, `uneven progression diffs: ${diffs}`);
        assert.ok(Math.min(...diffs) >= 4 && Math.max(...diffs) <= 15, `out-of-range progression diff: ${diffs}`);
        assert.ok(stepPaces[0] < p.easySec, 'first progression segment must be faster than easySec');
        if (isBase) {
          assert.ok(stepPaces[stepPaces.length - 1] > p.mpSec, 'base progression must stay slower than MP');
        } else {
          assert.equal(stepPaces[stepPaces.length - 1], p.mpSec, 'non-base progression must finish at MP');
        }
      }
    }
  }

  const st = makeBaseState('FM', 16, ['週二', '週四', '週六', '週日'], 'balanced');
  st.initMileage = '45';
  st.initLongRun = '16';
  const weeks = buildTrainingPlan(st, { isFreshCreate: false, todayIso: '2026-12-25' });
  let deloadCount = 0;
  for (let i = 1; i < weeks.length; i++) {
    if (weeks[i].isDeload) {
      deloadCount++;
      const prevKm = weeks[i - 1].plannedKm;
      const curKm = weeks[i].plannedKm;
      assert.ok(curKm <= prevKm * 0.85, `deload W${weeks[i].weekNum} too shallow: prev=${prevKm} -> ${curKm}`);
    }
  }
  assert.ok(deloadCount >= 2, `expected at least 2 deload weeks, got ${deloadCount}`);
});

test('pre-LR aerobic WU/CD padding unlocks 4-day 55km FM progression while 3-day keeps capacity warning', () => {
  const mk55 = (days: string[]) => {
    const st = makeBaseState('FM', 16, days, 'balanced');
    st.initMileage = '55';
    st.initLongRun = '20';
    st.paces = { z2: '6:50', t: '5:35', v: '5:05', source: 'test' };
    return st;
  };

  const st4 = mk55(['週二', '週四', '週六', '週日']);
  const wks4 = buildTrainingPlan(st4, { isFreshCreate: false, todayIso: '2026-12-25' });
  const peak4 = Math.max(...wks4.filter((w) => w.phaseKey !== 'taper' && w.phaseKey !== 'race' && !w.isDeload).map((w) => w.plannedKm));
  assert.ok(peak4 >= 55, `4-day slow FM 55k peak should reach >= 55km after aerobic WU/CD padding, got ${peak4}`);
  for (const w of wks4) {
    for (const wo of w.workouts) {
      if (wo.type === 'quality' && wo.steps?.length) {
        assert.ok(wo.durationMin <= 92, `padded quality workout exceeded qCapMin: ${wo.durationMin}m`);
        const wuM = wo.steps.find((s) => s.kind === 'warmup')?.label?.match(/^(\d+)\s*分鐘/);
        const leadM = wo.lead?.match(/^(\d+)\s*分鐘暖身後/);
        if (wuM && leadM) assert.equal(wuM[1], leadM[1], `lead warmup mismatch on ${wo.date}`);
      }
    }
  }

  const st3 = mk55(['週二', '週四', '週日']);
  buildTrainingPlan(st3, { isFreshCreate: false, todayIso: '2026-12-25' });
  assert.ok(st3.planCapacityWarning && st3.planCapacityWarning.length > 0, '3-day 55k FM must still emit capacity warning');
});

test('tiered recovery cap scales with weekly volume while keeping deload, taper, and B-race lock strict', () => {
  assert.equal(getRecoveryDurCapMin(40), 45);
  assert.equal(getRecoveryDurCapMin(59.9), 45);
  assert.equal(getRecoveryDurCapMin(60), 60);
  assert.equal(getRecoveryDurCapMin(84.9), 60);
  assert.equal(getRecoveryDurCapMin(85), 75);
  assert.equal(getRecoveryDurCapMin(95, { isDeload: true }), 35);
  assert.equal(getRecoveryDurCapMin(95, { isTaper: true }), 35);
  assert.equal(getRecoveryDurCapMin(95, { isPostRaceLock: true }), 45);

  const high = makeBaseState('FM', 16, ['週一', '週二', '週三', '週四', '週六', '週日'], 'intense');
  high.weekTemplate = ['easy', 'quality1', 'easy', 'quality2', 'rest', 'easy', 'long'];
  high.initMileage = '72';
  high.initLongRun = '20';
  high.paces = { z2: '5:40', t: '4:35', v: '4:10', source: 'test' };
  const wks = buildTrainingPlan(high, { isFreshCreate: false, todayIso: '2026-12-25' });
  let maxNormalRecMin = 0;
  for (const w of wks) {
    for (const wo of w.workouts) {
      if (wo.role === 'recovery') {
        const cap = getRecoveryDurCapMin(w.plannedKm, { isDeload: w.isDeload, isTaper: w.phaseKey === 'taper' });
        assert.ok(wo.durationMin <= cap, `W${w.weekNum} recovery ${wo.durationMin}m exceeded cap ${cap}m (wk ${w.plannedKm}k)`);
        if (!w.isDeload && w.phaseKey !== 'taper' && w.phaseKey !== 'race' && wo.durationMin > maxNormalRecMin) {
          maxNormalRecMin = wo.durationMin;
        }
      }
    }
  }
  assert.ok(maxNormalRecMin > 45, `high-volume recovery run should scale above 45m, got ${maxNormalRecMin}m`);
});

test('easy pace presets and evaluatePlanCapacity enforce hard caps and monotonic day/pace scaling', () => {
  assert.equal(hasRealPaceData({ z2: '', t: '', v: '', source: '尚未同步' }), false);
  const mod = applyEasyPacePreset('moderate');
  assert.equal(mod.source, '初始估算');
  assert.equal(hasRealPaceData(mod), false);
  assert.equal(inferEasyPacePresetKey(mod), 'moderate');
  assert.equal(hasRealPaceData({ z2: '6:00', t: '5:00', v: '4:30', source: 'Intervals.icu' }), true);

  const tpl3 = ['rest', 'quality1', 'rest', 'easy', 'rest', 'rest', 'long'] as const;
  const tpl4 = ['rest', 'quality1', 'rest', 'easy', 'rest', 'easy', 'long'] as const;
  const tpl4Rec = ['easy', 'quality1', 'rest', 'easy', 'rest', 'rest', 'long'] as const;
  const tpl5 = ['easy', 'quality1', 'rest', 'easy', 'rest', 'quality2', 'long'] as const;

  const evalFor = (tpl: readonly string[], key: 'unknown' | 'relaxed' | 'moderate' | 'fast', initKm: number, initLr: number) => {
    const p = applyEasyPacePreset(key);
    const paces = getPlanPaceSet({ raceType: 'FM', paces: p, raceDate: '2027-04-18', bRaceDate: '', intensity: 'balanced', wellness: emptyState().wellness });
    return evaluatePlanCapacity({
      raceType: 'FM',
      intensity: 'balanced',
      weekTemplate: [...tpl] as any,
      initMileage: initKm,
      initLongRun: initLr,
      paces,
      hasRealPace: hasRealPaceData(p),
    });
  };

  const c3 = evalFor(tpl3, 'unknown', 55, 16);
  const c4 = evalFor(tpl4Rec, 'unknown', 55, 16);
  const c5 = evalFor(tpl5, 'unknown', 55, 16);
  assert.equal(c3.ok, false);
  assert.equal(c4.ok, false);
  assert.ok(c4.hasRecoverySlot);
  assert.ok(c3.maxSafeInitKm < c4.maxSafeInitKm && c4.maxSafeInitKm < c5.maxSafeInitKm, `caps not monotonic: ${c3.maxSafeInitKm}, ${c4.maxSafeInitKm}, ${c5.maxSafeInitKm}`);
  assert.equal(c5.ok, true);

  // Fast pace preset raises 4-day cap cleanly above conservative unknown baseline
  const c4Fast = evalFor(tpl4, 'fast', 55, 18);
  assert.ok(c4Fast.maxSafeInitKm > c4.maxSafeInitKm);
  assert.equal(c4Fast.ok, true);

  // Share cap blocks absurd long run relative to weekly volume
  const badLr = evalFor(tpl4, 'unknown', 30, 22);
  assert.equal(badLr.ok, false);
  assert.ok(badLr.blockers.some((b) => b.code === 'long_run_over_share'));

  // Suggested +1 day adds a running day avoiding the day after long run
  const bumped = suggestAddOneDayTemplate([...tpl4] as any);
  assert.ok(bumped);
  assert.equal(bumped!.filter((r) => r !== 'rest').length, 5);
  assert.equal(bumped![0], 'rest');
});

test('late pace upgrade rebuilds future workouts while keeping completed and past workouts intact', () => {
  const st = makeBaseState('FM', 12, ['週二', '週四', '週六', '週日'], 'balanced');
  st.initMileage = '44';
  st.initLongRun = '14';
  st.paces = applyEasyPacePreset('unknown');
  st.weeks = buildTrainingPlan(st, { isFreshCreate: true, todayIso: '2026-12-21' });

  // Complete the first workout on 2026-12-22
  const firstWo = st.weeks[0].workouts[0];
  firstWo.completed = true;
  const origCompletedTitle = firstWo.title;
  const origCompletedPace = firstWo.paceSec;

  // Simulate late Intervals.icu sync replacing unknown pace with real faster pace
  st.paces = { z2: '5:45', t: '4:45', v: '4:20', source: 'Intervals.icu 門檻配速' };
  rebuildFutureKeepingCompleted(st, { todayIso: '2026-12-23' });

  const afterFirst = st.weeks[0].workouts.find((x) => x.date === firstWo.date);
  assert.ok(afterFirst);
  assert.equal(afterFirst!.completed, true);
  assert.equal(afterFirst!.title, origCompletedTitle);
  assert.equal(afterFirst!.paceSec, origCompletedPace);

  const futureEasy = st.weeks[2].workouts.find((x) => x.role === 'easy_pure' || x.role === 'easy_strides');
  assert.ok(futureEasy);
  assert.equal(futureEasy!.paceSec, 345, `future easy workout should use newly synced 5:45/km pace, got ${futureEasy!.paceSec}`);
});


