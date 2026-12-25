import type { ActivityTelemetry, RunActivity, TelemetrySegment, TelemetrySeriesPoint, WorkoutItem } from '../types';
import { isIndoorRun } from './runnerProfile';

export interface ParsedStreamsCsv {
  headers: string[];
  time: number[];
  hr: Array<number | null>;
  vel: Array<number | null>;
  cad: Array<number | null>;
  dist: Array<number | null>;
  gct: Array<number | null>;
  vo: Array<number | null>;
  stride: Array<number | null>;
  watts: Array<number | null>;
}

export interface IcuIntervalLike {
  start_time?: number;
  end_time?: number;
  start_index?: number;
  end_index?: number;
  elapsed_time?: number;
  moving_time?: number;
  type?: string;
  label?: string;
  name?: string;
  distance?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  min_heartrate?: number;
  average_speed?: number;
  average_cadence?: number;
  average_stride?: number;
}

export function parseStreamsCsv(csvText: string): ParsedStreamsCsv | null {
  if (!csvText || typeof csvText !== 'string') return null;
  const rawLines = csvText.trim().split(/\r?\n/);
  if (rawLines.length < 3) return null;
  const headers = rawLines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, '').toLowerCase());
  const findCol = (patterns: RegExp[]) => headers.findIndex((h) => patterns.some((p) => p.test(h)));

  const idx = {
    time: findCol([/^time$/, /^secs?$/, /^elapsed/]),
    hr: findCol([/^heartrate$/, /^heart_rate$/, /^hr$/]),
    vel: findCol([/^velocity_smooth$/, /^velocity$/, /^speed$/]),
    cad: findCol([/^cadence$/, /^run_cadence$/, /^running_cadence$/]),
    dist: findCol([/^distance$/]),
    gct: findCol([/^stance_time/, /^ground_contact_time/, /^gct$/, /contact_time/]),
    vo: findCol([/^vertical_oscillation/, /^verticaloscillation/, /oscillation/]),
    stride: findCol([/^step_length/, /^stride_length/, /^stride$/]),
    watts: findCol([/^watts$/, /^power$/]),
  };
  if (idx.time < 0 && idx.hr < 0 && idx.vel < 0) return null;

  const out: ParsedStreamsCsv = {
    headers,
    time: [],
    hr: [],
    vel: [],
    cad: [],
    dist: [],
    gct: [],
    vo: [],
    stride: [],
    watts: [],
  };

  for (let i = 1; i < rawLines.length; i++) {
    const cols = rawLines[i].split(',');
    const num = (ci: number): number | null => {
      if (ci < 0 || ci >= cols.length) return null;
      const v = parseFloat(cols[ci]);
      return Number.isFinite(v) ? v : null;
    };
    const t = idx.time >= 0 ? num(idx.time) : i - 1;
    out.time.push(t != null ? t : i - 1);
    out.hr.push(num(idx.hr));
    out.vel.push(num(idx.vel));
    out.cad.push(num(idx.cad));
    out.dist.push(num(idx.dist));
    out.gct.push(num(idx.gct));
    out.vo.push(num(idx.vo));
    out.stride.push(num(idx.stride));
    out.watts.push(num(idx.watts));
  }

  // 步頻統一換算為雙腳 spm（部分裝置存單腳 ~80-95）
  const validCads = out.cad.filter((v): v is number => v != null && v > 30);
  if (validCads.length) {
    const medCad = [...validCads].sort((a, b) => a - b)[Math.floor(validCads.length / 2)];
    if (medCad > 45 && medCad < 115) {
      out.cad = out.cad.map((v) => (v != null ? +(v * 2).toFixed(1) : null));
    }
  }
  // 觸地時間自動統一為 ms
  const validGct = out.gct.filter((v): v is number => v != null && v > 0);
  if (validGct.length) {
    const medGct = [...validGct].sort((a, b) => a - b)[Math.floor(validGct.length / 2)];
    if (medGct > 0 && medGct < 2) {
      out.gct = out.gct.map((v) => (v != null ? +(v * 1000).toFixed(1) : null));
    }
  }
  // 垂直振幅自動統一為 cm
  const validVo = out.vo.filter((v): v is number => v != null && v > 0);
  if (validVo.length) {
    const medVo = [...validVo].sort((a, b) => a - b)[Math.floor(validVo.length / 2)];
    if (medVo > 25) out.vo = out.vo.map((v) => (v != null ? +(v / 10).toFixed(2) : null));
    else if (medVo > 0 && medVo < 0.35) out.vo = out.vo.map((v) => (v != null ? +(v * 100).toFixed(2) : null));
  }
  // 步幅自動統一為 m
  const validStr = out.stride.filter((v): v is number => v != null && v > 0);
  if (validStr.length) {
    const medStr = [...validStr].sort((a, b) => a - b)[Math.floor(validStr.length / 2)];
    if (medStr > 300) out.stride = out.stride.map((v) => (v != null ? +(v / 1000).toFixed(3) : null));
    else if (medStr > 25) out.stride = out.stride.map((v) => (v != null ? +(v / 100).toFixed(3) : null));
  }
  return out;
}

export function buildSegmentsFromTelemetry(
  actDetail: Partial<RunActivity>,
  icuIntervals: { icu_intervals?: IcuIntervalLike[] } | IcuIntervalLike[] | null,
  parsed: ParsedStreamsCsv | null,
  wo?: Partial<WorkoutItem> | null
): ActivityTelemetry {
  const isIndoor = isIndoorRun(actDetail);
  const totalSec = parsed?.time?.length
    ? Math.max(1, parsed.time[parsed.time.length - 1] - parsed.time[0])
    : Math.max(60, (actDetail.durationMin || 30) * 60);
  const t0 = parsed?.time?.length ? parsed.time[0] : 0;

  interface RawSeg {
    startSec: number;
    endSec: number;
    rawType: string;
    rawLabel?: string;
    distM?: number;
    fbAvgHR?: number | null;
    fbMaxHR?: number | null;
    fbMinHR?: number | null;
    fbSpeed?: number | null;
    fbCad?: number | null;
    fbStride?: number | null;
  }

  let rawSegs: RawSeg[] = [];
  const ivList: IcuIntervalLike[] = Array.isArray(icuIntervals)
    ? icuIntervals
    : Array.isArray(icuIntervals?.icu_intervals)
      ? icuIntervals!.icu_intervals!
      : [];

  if (ivList.length >= 2) {
    rawSegs = ivList
      .map((iv) => {
        const sSec = iv.start_time != null ? iv.start_time : (parsed?.time?.[iv.start_index ?? 0] ?? 0);
        const eSec =
          iv.end_time != null
            ? iv.end_time
            : (parsed?.time?.[Math.min((parsed?.time?.length || 1) - 1, iv.end_index ?? 0)] ??
                sSec + (iv.elapsed_time || iv.moving_time || 60));
        return {
          startSec: sSec,
          endSec: Math.max(sSec + 5, eSec),
          rawType: String(iv.type || '').toUpperCase(),
          rawLabel: String(iv.label || iv.name || '').trim(),
          distM: iv.distance || 0,
          fbAvgHR: iv.average_heartrate ?? null,
          fbMaxHR: iv.max_heartrate ?? null,
          fbMinHR: iv.min_heartrate ?? null,
          fbSpeed: iv.average_speed ?? null,
          fbCad: iv.average_cadence ?? null,
          fbStride: iv.average_stride ?? null,
        };
      })
      .filter((s) => s.endSec - s.startSec >= 10);
  }

  if (rawSegs.length < 2) {
    const hasWu = Boolean(wo?.steps?.some((s) => s.kind === 'warmup'));
    const hasCd = Boolean(wo?.steps?.some((s) => s.kind === 'cooldown'));
    if (hasWu || hasCd) {
      const wuSec = hasWu ? Math.min(900, Math.round(totalSec * 0.22)) : 0;
      const cdSec = hasCd ? Math.min(600, Math.round(totalSec * 0.16)) : 0;
      const mainStart = t0 + wuSec;
      const mainEnd = Math.max(mainStart + 60, t0 + totalSec - cdSec);
      if (wuSec > 0) rawSegs.push({ startSec: t0, endSec: mainStart, rawType: 'WARMUP' });
      const mid = Math.round((mainStart + mainEnd) / 2);
      if (mainEnd - mainStart >= 900) {
        rawSegs.push({ startSec: mainStart, endSec: mid, rawType: 'WORK' });
        rawSegs.push({ startSec: mid, endSec: mainEnd, rawType: 'WORK' });
      } else {
        rawSegs.push({ startSec: mainStart, endSec: mainEnd, rawType: 'WORK' });
      }
      if (cdSec > 0 && mainEnd < t0 + totalSec - 15) {
        rawSegs.push({ startSec: mainEnd, endSec: t0 + totalSec, rawType: 'COOLDOWN' });
      }
    } else {
      const q = totalSec / 4;
      rawSegs = [
        { startSec: t0, endSec: t0 + q, rawType: 'WARMUP' },
        { startSec: t0 + q, endSec: t0 + 2 * q, rawType: 'WORK' },
        { startSec: t0 + 2 * q, endSec: t0 + 3 * q, rawType: 'WORK' },
        { startSec: t0 + 3 * q, endSec: t0 + totalSec, rawType: 'COOLDOWN' },
      ];
    }
  }

  const avgNum = (arr: number[]): number | null =>
    arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

  const classifyByLabel = (lbl?: string): TelemetrySegment['kind'] | null => {
    const s = String(lbl || '').toLowerCase();
    if (!s) return null;
    if (/warm|wu|暖身|熱身/.test(s)) return 'warmup';
    if (/cool|cd|收操|緩和/.test(s)) return 'cooldown';
    if (/rec|rest|float|easy|jog|恢復|休息|浮動|慢跑/.test(s)) return 'recovery';
    if (/work|rep|int|tempo|sub-?t|mp|fast|工作|間歇|主段|快段/.test(s)) return 'work';
    return null;
  };

  let workIdx = 0;
  let recIdx = 0;

  const segments: TelemetrySegment[] = rawSegs.map((seg, idx) => {
    let kind: TelemetrySegment['kind'] | null = classifyByLabel(seg.rawLabel);
    if (!kind) {
      if (seg.rawType === 'WARMUP') kind = 'warmup';
      else if (seg.rawType === 'COOLDOWN') kind = 'cooldown';
      else if (seg.rawType === 'RECOVERY' || seg.rawType === 'REST') {
        kind = idx === 0 ? 'warmup' : idx === rawSegs.length - 1 ? 'cooldown' : 'recovery';
      } else if (seg.rawType === 'WORK') {
        kind = 'work';
      } else {
        kind = idx === 0 ? 'warmup' : idx === rawSegs.length - 1 ? 'cooldown' : 'work';
      }
    }

    const hrs: number[] = [];
    const vels: number[] = [];
    const cads: number[] = [];
    const gcts: number[] = [];
    const vos: number[] = [];
    const strides: number[] = [];
    const times: number[] = [];
    let dStart: number | null = null;
    let dEnd: number | null = null;

    if (parsed && parsed.time.length) {
      for (let i = 0; i < parsed.time.length; i++) {
        const t = parsed.time[i];
        if (t >= seg.startSec && t <= seg.endSec) {
          times.push(t);
          if (parsed.hr[i] != null && (parsed.hr[i] as number) > 40) hrs.push(parsed.hr[i] as number);
          if (parsed.vel[i] != null && (parsed.vel[i] as number) > 0.4) vels.push(parsed.vel[i] as number);
          if (parsed.cad[i] != null && (parsed.cad[i] as number) > 60) cads.push(parsed.cad[i] as number);
          if (!isIndoor && parsed.gct[i] != null && (parsed.gct[i] as number) > 100 && (parsed.gct[i] as number) < 500) {
            gcts.push(parsed.gct[i] as number);
          }
          if (!isIndoor && parsed.vo[i] != null && (parsed.vo[i] as number) > 2 && (parsed.vo[i] as number) < 22) {
            vos.push(parsed.vo[i] as number);
          }
          if (!isIndoor && parsed.stride[i] != null && (parsed.stride[i] as number) > 0.4 && (parsed.stride[i] as number) < 2.5) {
            strides.push(parsed.stride[i] as number);
          }
          if (parsed.dist[i] != null) {
            if (dStart == null) dStart = parsed.dist[i];
            dEnd = parsed.dist[i];
          }
        }
      }
    }

    const durSec = Math.max(1, Math.round(seg.endSec - seg.startSec));
    const distKm = seg.distM
      ? +(seg.distM / 1000).toFixed(2)
      : dStart != null && dEnd != null && dEnd > dStart
        ? +((dEnd - dStart) / 1000).toFixed(2)
        : null;
    const avgSpeed = avgNum(vels) ?? seg.fbSpeed ?? (distKm ? (distKm * 1000) / durSec : null);
    const avgPaceSec = avgSpeed && avgSpeed > 0.5 ? Math.round(1000 / avgSpeed) : null;

    const avgHRVal = avgNum(hrs);
    const avgHR = avgHRVal != null ? Math.round(avgHRVal) : seg.fbAvgHR ? Math.round(seg.fbAvgHR) : null;
    const startHR =
      hrs.length >= 4
        ? Math.round(avgNum(hrs.slice(0, Math.min(10, Math.ceil(hrs.length * 0.15))))!)
        : hrs[0]
          ? Math.round(hrs[0])
          : null;
    const endHR =
      hrs.length >= 4
        ? Math.round(avgNum(hrs.slice(-Math.min(10, Math.ceil(hrs.length * 0.15))))!)
        : hrs.length
          ? Math.round(hrs[hrs.length - 1])
          : null;
    const maxHR = hrs.length ? Math.round(Math.max(...hrs)) : seg.fbMaxHR ? Math.round(seg.fbMaxHR) : null;
    const minHR = hrs.length ? Math.round(Math.min(...hrs)) : seg.fbMinHR ? Math.round(seg.fbMinHR) : null;

    let hrr60: number | null = null;
    if (kind === 'recovery' && hrs.length >= 10 && times.length === hrs.length && durSec >= 55) {
      const targetT = times[0] + 60;
      const idx60 = times.findIndex((t) => t >= targetT);
      if (idx60 > 0 && hrs[0] != null && hrs[idx60] != null) hrr60 = Math.round(hrs[0] - hrs[idx60]);
    }

    let hrDelta: number | null = null;
    let hrDeltaText = '';
    if (kind === 'work' && startHR != null && maxHR != null) {
      hrDelta = maxHR - startHR;
      hrDeltaText = `${startHR}→${maxHR} (+${hrDelta} bpm)`;
    } else if (kind === 'recovery' && startHR != null && minHR != null) {
      hrDelta = minHR - startHR;
      hrDeltaText = `${startHR}→${minHR} (${hrDelta} bpm)${hrr60 != null ? ` · 60s回落 ${hrr60}` : ''}`;
    } else if (startHR != null && endHR != null) {
      hrDelta = endHR - startHR;
      hrDeltaText = `${startHR}→${endHR} (${hrDelta >= 0 ? '+' : ''}${hrDelta} bpm)`;
    }

    const rawCad = avgNum(cads) ?? (seg.fbCad ? (seg.fbCad < 115 ? seg.fbCad * 2 : seg.fbCad) : null);
    const avgCadence = rawCad ? Math.round(rawCad) : null;
    let avgStrideM = avgNum(strides) ?? seg.fbStride ?? null;
    if (!avgStrideM && !isIndoor && avgSpeed && avgCadence) {
      avgStrideM = +((avgSpeed * 60) / avgCadence).toFixed(2);
    } else if (avgStrideM) {
      avgStrideM = +avgStrideM.toFixed(2);
    }
    const avgGctMs = !isIndoor && gcts.length ? Math.round(avgNum(gcts)!) : null;
    const avgVoCm = !isIndoor && vos.length ? +avgNum(vos)!.toFixed(1) : null;

    return {
      kind,
      rawLabel: seg.rawLabel || '',
      label: '',
      shortLabel: '',
      startSec: seg.startSec,
      endSec: seg.endSec,
      durSec,
      distKm,
      avgPaceSec,
      avgHR,
      startHR,
      endHR,
      maxHR,
      minHR,
      hrDelta,
      hrDeltaText,
      hrr60,
      avgCadence,
      avgStrideM,
      avgGctMs,
      avgVoCm,
    };
  });

  if (segments.length >= 3) {
    const midSegs = segments.slice(1, -1);
    const midWorkPaces = midSegs.filter((s) => s.kind === 'work' && s.avgPaceSec).map((s) => s.avgPaceSec as number);
    const midWorkHRs = midSegs.filter((s) => s.kind === 'work' && s.avgHR).map((s) => s.avgHR as number);
    const refPace = avgNum(midWorkPaces.length ? midWorkPaces : midSegs.map((s) => s.avgPaceSec).filter((v): v is number => v != null));
    const refHR = avgNum(midWorkHRs.length ? midWorkHRs : midSegs.map((s) => s.avgHR).filter((v): v is number => v != null));
    const first = segments[0];
    const last = segments[segments.length - 1];
    if (!classifyByLabel(first.rawLabel) && first.kind !== 'warmup') {
      const paceDrop = refPace && first.avgPaceSec && (first.avgPaceSec >= refPace * 1.08 || first.avgPaceSec - refPace >= 20);
      const hrDrop = refHR && first.avgHR && refHR - first.avgHR >= 8;
      if (paceDrop || hrDrop) first.kind = 'warmup';
    }
    if (!classifyByLabel(last.rawLabel) && last.kind !== 'cooldown') {
      const paceDrop = refPace && last.avgPaceSec && (last.avgPaceSec >= refPace * 1.08 || last.avgPaceSec - refPace >= 20);
      const hrDrop = refHR && last.avgHR && refHR - last.avgHR >= 8;
      if (paceDrop || hrDrop) last.kind = 'cooldown';
    }
  }

  segments.forEach((s) => {
    if (s.kind === 'warmup') {
      s.label = '暖身';
      s.shortLabel = '暖身';
    } else if (s.kind === 'cooldown') {
      s.label = '收操';
      s.shortLabel = '收操';
    } else if (s.kind === 'work') {
      workIdx++;
      s.label = `工作 ${workIdx}`;
      s.shortLabel = `W${workIdx}`;
    } else {
      recIdx++;
      s.label = `恢復 ${recIdx}`;
      s.shortLabel = `R${recIdx}`;
    }
  });

  const works = segments.filter((s) => s.kind === 'work' && s.avgHR != null);
  const recs = segments.filter((s) => s.kind === 'recovery' && s.hrDelta != null);
  const workDriftBpm = works.length >= 2 ? (works[works.length - 1].avgHR as number) - (works[0].avgHR as number) : null;
  const avgRecoveryDropBpm = recs.length
    ? Math.round(recs.reduce((s, r) => s + Math.abs(r.hrDelta as number), 0) / recs.length)
    : null;

  const series: TelemetrySeriesPoint[] = [];
  if (parsed && parsed.time.length >= 6) {
    const nPts = Math.min(110, parsed.time.length);
    const step = (parsed.time.length - 1) / (nPts - 1);
    for (let k = 0; k < nPts; k++) {
      const i = Math.round(k * step);
      const v = parsed.vel[i];
      series.push({
        t: Math.round(parsed.time[i] - t0),
        hr: parsed.hr[i] != null ? Math.round(parsed.hr[i] as number) : null,
        p: v != null && v > 0.6 ? Math.min(720, Math.max(180, Math.round(1000 / v))) : null,
        c: parsed.cad[i] != null ? Math.round(parsed.cad[i] as number) : null,
      });
    }
  }

  return {
    isIndoor,
    totalSec,
    t0,
    segments,
    series,
    workDriftBpm,
    avgRecoveryDropBpm,
    hasGct: segments.some((s) => s.avgGctMs != null),
    hasVo: segments.some((s) => s.avgVoCm != null),
    hasStride: segments.some((s) => s.avgStrideM != null),
    hasCadence: segments.some((s) => s.avgCadence != null),
    csvHeaders: parsed?.headers?.slice(0, 20) || [],
  };
}

/** 匯入 HealthFit / Garmin / Strava 摘要 CSV 活動清單（修復舊版未接線的匯入框） */
export function parseHealthFitCsv(csvText: string, fileName = 'import.csv'): RunActivity[] {
  if (!csvText || typeof csvText !== 'string') return [];
  const rawLines = csvText.trim().split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (rawLines.length < 2) return [];

  const splitCsvLine = (line: string): string[] => {
    const res: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        res.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    res.push(cur.trim());
    return res;
  };

  const headers = splitCsvLine(rawLines[0]).map((h) => h.replace(/^"|"$/g, '').toLowerCase());
  const findCol = (patterns: RegExp[]) => headers.findIndex((h) => patterns.some((p) => p.test(h)));

  const idxDate = findCol([/date/, /start.?time/, /日期/]);
  const idxDist = findCol([/dist/, /距離/]);
  const idxDur = findCol([/moving.?time/, /duration/, /elapsed/, /time/, /時間/]);
  const idxHr = findCol([/avg.?hr/, /average.?heart/, /^heart.?rate/, /心率/]);
  const idxName = findCol([/^name$/, /title/, /workout/, /名稱/]);
  const idxType = findCol([/^type$/, /sport/, /activity.?type/, /類型/]);
  const idxElev = findCol([/elev/, /ascent/, /爬升/]);
  const idxLoad = findCol([/load/, /trimp/, /tss/, /負荷/]);

  if (idxDate < 0 && idxDist < 0) return [];

  const parseDurMin = (raw: string): number => {
    const s = String(raw || '').trim();
    if (!s) return 0;
    if (/^\d{1,2}:\d{2}:\d{2}$/.test(s)) {
      const [h, m, sec] = s.split(':').map(Number);
      return Math.round(h * 60 + m + sec / 60);
    }
    if (/^\d{1,2}:\d{2}$/.test(s)) {
      const [m, sec] = s.split(':').map(Number);
      return Math.round(m + sec / 60);
    }
    const n = parseFloat(s);
    if (!Number.isFinite(n)) return 0;
    return n > 300 ? Math.round(n / 60) : Math.round(n);
  };

  const out: RunActivity[] = [];
  for (let i = 1; i < rawLines.length; i++) {
    const cols = splitCsvLine(rawLines[i]);
    const rawDate = idxDate >= 0 ? cols[idxDate] || '' : '';
    const dateMatch = /(\d{4})[-/](\d{2})[-/](\d{2})/.exec(rawDate);
    if (!dateMatch) continue;
    const date = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
    const rawDist = idxDist >= 0 ? parseFloat(cols[idxDist] || '') : 0;
    if (!Number.isFinite(rawDist) || rawDist <= 0) continue;
    const distKm = rawDist > 200 ? +(rawDist / 1000).toFixed(2) : +rawDist.toFixed(2);
    const durationMin = idxDur >= 0 ? parseDurMin(cols[idxDur] || '') : 0;
    const avgHRVal = idxHr >= 0 ? parseFloat(cols[idxHr] || '') : NaN;
    const elevVal = idxElev >= 0 ? parseFloat(cols[idxElev] || '') : NaN;
    const loadVal = idxLoad >= 0 ? parseFloat(cols[idxLoad] || '') : NaN;
    const name = idxName >= 0 && cols[idxName] ? cols[idxName] : fileName.replace(/\.csv$/i, '');
    const type = idxType >= 0 && cols[idxType] ? cols[idxType] : 'Run';

    if (type && !/run|treadmill|jog|trail|跑/i.test(type)) continue;

    out.push({
      id: `csv_${date}_${distKm.toFixed(1)}_${i}`,
      name,
      type,
      isIndoor: /indoor|treadmill|室內|跑步機/i.test(`${type} ${name}`),
      date,
      distKm,
      durationMin,
      elevM: Number.isFinite(elevVal) ? Math.round(elevVal) : 0,
      load: Number.isFinite(loadVal) ? Math.round(loadVal) : 0,
      avgHR: Number.isFinite(avgHRVal) && avgHRVal > 40 ? Math.round(avgHRVal) : null,
      avgPaceSec: durationMin > 0 && distKm > 0 ? Math.round((durationMin * 60) / distKm) : undefined,
    });
  }

  return out;
}
