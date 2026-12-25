import type { EnvData, WorkoutItem } from '../types';
import { parsePaceToSec } from './dates';

export interface HeatLoadLevel {
  lv: 0 | 1 | 2 | 3;
  label: string;
  carbCap: number;
  carbMult: number;
  water: string;
  electro: string;
  glyShift: number;
}

export interface NutritionNode {
  idx: number;
  min: number;
  km: number;
  carbsG: number;
}

export interface WorkoutNutritionPlan {
  effDurMin: number;
  effDistKm: number;
  isTm: boolean;
  isRace: boolean;
  heat: HeatLoadLevel;
  gelCarbG: number;
  gelCount: number;
  totalCarbsG: number;
  actualRate: number;
  kCal: number;
  fatG: number;
  glycogenG: number;
  pctFat: number;
  pctGly: number;
  pctExt: number;
  needDualCarb: boolean;
  needHeatWater: boolean;
  nodes: NutritionNode[];
}

export function getHeatLoadLevel(
  envData: Partial<EnvData> | null | undefined,
  isTm: boolean,
  effDurMin = 90
): HeatLoadLevel {
  if (isTm) {
    return {
      lv: 2,
      label: '室內跑步機',
      carbCap: 60,
      carbMult: 1.0,
      water: '700–800 ml/h',
      electro: '每 30–40 分補 1 份（約 400–500 mg 鈉）',
      glyShift: 0.05,
    };
  }
  const t = envData?.temp ?? null;
  const h = envData?.hum ?? 60;
  const coolElectro =
    effDurMin >= 90
      ? '每 45–60 分補 1 份（約 200–300 mg 鈉）'
      : '一般不需額外補鹽錠（運動飲料即可）';
  if (t == null) {
    return {
      lv: 0,
      label: '標準氣候',
      carbCap: 75,
      carbMult: 1.0,
      water: '450–550 ml/h',
      electro: coolElectro,
      glyShift: 0,
    };
  }
  if (t >= 29 || (t >= 26 && h >= 80)) {
    return {
      lv: 3,
      label: `酷熱 (${t}°C / ${h}%)`,
      carbCap: 55,
      carbMult: 0.9,
      water: '800–950 ml/h',
      electro: '每 25–30 分補 1 份（約 500–600 mg 鈉）',
      glyShift: 0.08,
    };
  }
  if (t >= 25 || h >= 75) {
    return {
      lv: 2,
      label: `悶熱 (${t}°C / ${h}%)`,
      carbCap: 60,
      carbMult: 1.0,
      water: '700–800 ml/h',
      electro: '每 30–40 分補 1 份（約 400–500 mg 鈉）',
      glyShift: 0.05,
    };
  }
  if (t >= 20) {
    return {
      lv: 1,
      label: `偏暖 (${t}°C / ${h}%)`,
      carbCap: 70,
      carbMult: 1.0,
      water: '550–650 ml/h',
      electro: '每 40–50 分補 1 份（約 300–400 mg 鈉）',
      glyShift: 0.02,
    };
  }
  return {
    lv: 0,
    label: `涼爽 (${t}°C / ${h}%)`,
    carbCap: 75,
    carbMult: 1.0,
    water: '400–500 ml/h',
    electro: coolElectro,
    glyShift: 0,
  };
}

export function buildStepDistanceCurve(wo: Partial<WorkoutItem>, adjSec = 0) {
  const basePace = (wo.paceSec || parsePaceToSec(wo.pace) || 390) + adjSec;
  const pts: Array<{ min: number; km: number }> = [{ min: 0, km: 0 }];
  let cumMin = 0;
  let cumKm = 0;
  const steps = Array.isArray(wo.steps) ? wo.steps : [];

  const parseDurOrKm = (txt: string | undefined, pSec: number) => {
    const s = String(txt || '');
    const mKm = /([\d.]+)\s*km/i.exec(s);
    if (mKm) {
      const k = parseFloat(mKm[1]);
      return { km: k, min: (k * pSec) / 60 };
    }
    const mMin = /([\d.]+)\s*分鐘/.exec(s);
    if (mMin) {
      const mn = parseFloat(mMin[1]);
      return { min: mn, km: (mn * 60) / pSec };
    }
    const mM = /(\d+)\s*m\b/i.exec(s);
    if (mM) {
      const k = parseFloat(mM[1]) / 1000;
      return { km: k, min: (k * pSec) / 60 };
    }
    return null;
  };

  steps.forEach((st) => {
    const pSec = (st.paceSec || basePace) + adjSec;
    if (st.repeat) {
      const wObj = parseDurOrKm(st.workDur, pSec);
      const rObj = parseDurOrKm(st.restDur, basePace + 60) || { min: 1.5, km: 0.18 };
      if (wObj) {
        cumMin += st.repeat * (wObj.min + rObj.min);
        cumKm += st.repeat * (wObj.km + rObj.km);
        pts.push({ min: cumMin, km: cumKm });
      }
    } else {
      const obj = parseDurOrKm(st.duration || st.label, pSec);
      if (obj) {
        cumMin += obj.min;
        cumKm += obj.km;
        pts.push({ min: cumMin, km: cumKm });
      }
    }
  });

  if (cumMin < 10 || cumKm < 1) {
    const dKm = wo.distKm || 15;
    const dMin = (dKm * basePace) / 60;
    return {
      effDurMin: Math.round(dMin),
      effDistKm: dKm,
      kmAtMin: (m: number) => +((m / Math.max(1, dMin)) * dKm).toFixed(1),
    };
  }

  const targetKm = wo.distKm || cumKm;
  const kmScale = targetKm / cumKm;
  const scaledPts = pts.map((p) => ({ min: p.min, km: p.km * kmScale }));
  const totalMin = scaledPts[scaledPts.length - 1].min;

  const kmAtMin = (m: number) => {
    if (m <= 0) return 0;
    if (m >= totalMin) return +targetKm.toFixed(1);
    for (let i = 1; i < scaledPts.length; i++) {
      if (m <= scaledPts[i].min) {
        const prev = scaledPts[i - 1];
        const cur = scaledPts[i];
        const frac = (m - prev.min) / Math.max(0.01, cur.min - prev.min);
        return +(prev.km + frac * (cur.km - prev.km)).toFixed(1);
      }
    }
    return +targetKm.toFixed(1);
  };

  return { effDurMin: Math.round(totalMin), effDistKm: +targetKm.toFixed(1), kmAtMin };
}

export function calcRecommendedGels(wo: Partial<WorkoutItem> | null | undefined): number {
  if (!wo || !wo.durationMin) return 0;
  if (wo.type === 'race') return Math.max(1, Math.floor((wo.durationMin - 10) / 40));
  if (wo.type === 'easy') return wo.durationMin >= 100 ? Math.max(1, Math.floor((wo.durationMin - 15) / 45)) : 0;
  if (wo.durationMin >= 90) return Math.max(1, Math.floor((wo.durationMin - 10) / 45));
  return 0;
}

export function computeWorkoutNutrition(
  wo: Partial<WorkoutItem> | null | undefined,
  envData: Partial<EnvData> | null | undefined,
  opts: { gelCarbG?: number; weightKg?: number | string } = {}
): WorkoutNutritionPlan | null {
  if (!wo) return null;
  const isTm = Boolean(wo.treadmillMode);
  const adjSec = isTm ? 0 : envData?.adjSec || 0;
  const curve = buildStepDistanceCurve(wo, adjSec);
  const effDurMin = Math.max(wo.durationMin || 0, curve.effDurMin || 0);

  const heat = getHeatLoadLevel(envData, isTm, effDurMin);
  const isRace = wo.type === 'race' || wo.type === 'b-race';
  if (isRace) {
    if ((wo.distKm || 0) < 21.1 && effDurMin < 60) return null;
  } else if (wo.type === 'easy') {
    if (effDurMin < 100) return null;
  } else {
    const qualMinGate = heat.lv >= 3 ? 80 : 90;
    if (effDurMin < qualMinGate) return null;
  }

  const gelCarbG = Math.max(20, Math.min(50, Math.round(opts.gelCarbG || 25)));
  const isMpLong = wo.type === 'long' && /馬配|次閾值|漸加速/.test(wo.title || '');
  let baseRate = 40;
  if (isRace) baseRate = effDurMin >= 120 ? 65 : 45;
  else if (isMpLong && effDurMin >= 90) baseRate = 60;
  else if (effDurMin > 150) baseRate = 55;
  else if (effDurMin > 105) baseRate = 45;
  else baseRate = 35;

  const targetRate = Math.min(heat.carbCap, Math.round(baseRate * heat.carbMult));
  const targetTotalG = targetRate * (effDurMin / 60);

  const t1 = targetRate >= 60 || (isRace && effDurMin >= 120) ? 25 : 30;
  const tLast = Math.max(t1, effDurMin - 20);
  const minGap = gelCarbG >= 35 ? 30 : isRace || isMpLong ? 20 : 25;

  let gelCount = Math.max(1, Math.round(targetTotalG / gelCarbG));
  if (tLast <= t1 + 5) {
    gelCount = 1;
  } else {
    while (gelCount > 1 && (tLast - t1) / (gelCount - 1) < minGap) {
      gelCount--;
    }
  }

  const nodes: NutritionNode[] = [];
  if (gelCount === 1) {
    const tm = Math.min(tLast, Math.max(30, Math.round(effDurMin * 0.45)));
    nodes.push({ idx: 1, min: tm, km: curve.kmAtMin(tm), carbsG: gelCarbG });
  } else {
    const gap = (tLast - t1) / (gelCount - 1);
    for (let i = 0; i < gelCount; i++) {
      const tm = Math.round(t1 + i * gap);
      nodes.push({ idx: i + 1, min: tm, km: curve.kmAtMin(tm), carbsG: gelCarbG });
    }
  }

  const totalCarbsG = gelCount * gelCarbG;
  const actualRate = Math.round(totalCarbsG / Math.max(0.5, effDurMin / 60));

  const weightKg = Number(opts.weightKg) || 70;
  const kCal = Math.round(weightKg * curve.effDistKm * 1.036);
  const baseCarbShare = isRace || wo.type === 'quality' ? 0.72 : isMpLong ? 0.64 : 0.5;
  const carbShare = Math.min(0.85, baseCarbShare + heat.glyShift);
  const totalCarbNeedG = (kCal * carbShare) / 4;
  const glycogenG = Math.max(0, Math.round(totalCarbNeedG - totalCarbsG));
  const fatG = Math.max(1, Math.round((kCal * (1 - carbShare)) / 9));

  const fatKcal = fatG * 9;
  const glyKcal = glycogenG * 4;
  const extKcal = totalCarbsG * 4;
  const sumKcal = Math.max(1, fatKcal + glyKcal + extKcal);
  const pctFat = Math.round((fatKcal / sumKcal) * 100);
  const pctGly = Math.round((glyKcal / sumKcal) * 100);

  return {
    effDurMin,
    effDistKm: curve.effDistKm,
    isTm,
    isRace,
    heat,
    gelCarbG,
    gelCount,
    totalCarbsG,
    actualRate,
    kCal,
    fatG,
    glycogenG,
    pctFat,
    pctGly,
    pctExt: Math.max(5, 100 - pctFat - pctGly),
    needDualCarb: actualRate >= 60 || gelCarbG >= 40,
    needHeatWater: heat.lv >= 2,
    nodes,
  };
}
