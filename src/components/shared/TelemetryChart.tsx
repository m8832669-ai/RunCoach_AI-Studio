import React, { useState } from 'react';
import type { ActivityTelemetry } from '../../types';
import { fmtPace, fmtSecMMSS, fmtTreadmillSpeed } from '../../core/dates';

export function TelemetryChart({ tele, isTm }: { tele: ActivityTelemetry; isTm: boolean }) {
  const [showCad, setShowCad] = useState(false);
  const series = tele.series || [];
  const w = 360;
  const h = 132;
  const pad = { l: 28, r: 8, t: 10, b: 18 };
  const iw = w - pad.l - pad.r;
  const ih = h - pad.t - pad.b;

  const hrs = series.map((p) => p.hr).filter((v): v is number => v != null);
  const paces = series.map((p) => p.p).filter((v): v is number => v != null);
  const cads = series.map((p) => p.c).filter((v): v is number => v != null);

  const buildPath = (vals: Array<number | null>, minV: number, maxV: number, invert = false) => {
    const span = Math.max(1, maxV - minV);
    let d = '';
    vals.forEach((v, i) => {
      if (v == null) return;
      const x = pad.l + (i / Math.max(1, vals.length - 1)) * iw;
      const frac = (v - minV) / span;
      const y = pad.t + (invert ? frac : 1 - frac) * ih;
      d += `${d ? ' L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return d;
  };

  const hrMin = hrs.length ? Math.min(...hrs) - 5 : 100;
  const hrMax = hrs.length ? Math.max(...hrs) + 5 : 190;
  const pMin = paces.length ? Math.min(...paces) - 10 : 220;
  const pMax = paces.length ? Math.max(...paces) + 10 : 480;
  const cMin = cads.length ? Math.min(...cads) - 6 : 150;
  const cMax = cads.length ? Math.max(...cads) + 6 : 200;

  return (
    <div className="space-y-3">
      {/* Segment ribbon */}
      <div className="flex gap-1 h-7 rounded-lg overflow-hidden">
        {tele.segments.map((s, idx) => {
          const bg =
            s.kind === 'warmup'
              ? 'bg-slate-600'
              : s.kind === 'work'
                ? 'bg-gradient-to-r from-rose-500 to-amber-500'
                : s.kind === 'recovery'
                  ? 'bg-teal-600'
                  : 'bg-blue-600';
          return (
            <div
              key={`${s.shortLabel}_${idx}`}
              style={{ flexGrow: Math.max(1, s.durSec) }}
              className={`${bg} flex items-center justify-center text-[10px] font-extrabold text-white px-1 truncate`}
              title={`${s.label} ${fmtSecMMSS(s.durSec)}`}
            >
              {s.shortLabel}
            </div>
          );
        })}
      </div>

      {/* Dual track chart */}
      {series.length >= 6 ? (
        <div className="rounded-xl border border-white/10 bg-black/30 p-3">
          <div className="flex items-center justify-between gap-2 mb-2 text-[11px] text-slate-400">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <i className="w-2.5 h-0.5 bg-rose-400 inline-block" /> 心率
              </span>
              <span className="inline-flex items-center gap-1">
                <i className="w-2.5 h-0.5 bg-sky-400 inline-block" /> 配速
              </span>
              {showCad && cads.length > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <i className="w-2.5 h-0.5 bg-amber-400 inline-block" /> 步頻
                </span>
              ) : null}
            </div>
            {tele.hasCadence ? (
              <button
                type="button"
                onClick={() => setShowCad((c) => !c)}
                className="px-2 py-0.5 rounded-md bg-white/8 text-slate-200 font-semibold"
              >
                {showCad ? '隱藏步頻' : '疊加步頻'}
              </button>
            ) : null}
          </div>
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[132px]">
            {[0, 0.5, 1].map((g) => (
              <line key={g} x1={pad.l} x2={w - pad.r} y1={pad.t + g * ih} y2={pad.t + g * ih} stroke="rgba(255,255,255,0.06)" />
            ))}
            <text x={2} y={pad.t + 6} fill="#94a3b8" fontSize="9">{Math.round(hrMax)}</text>
            <text x={2} y={pad.t + ih} fill="#94a3b8" fontSize="9">{Math.round(hrMin)}</text>
            <path d={buildPath(series.map((p) => p.p), pMin, pMax, true)} fill="none" stroke="#38bdf8" strokeWidth="1.6" />
            <path d={buildPath(series.map((p) => p.hr), hrMin, hrMax, false)} fill="none" stroke="#f43f5e" strokeWidth="1.8" />
            {showCad && cads.length > 0 ? (
              <path d={buildPath(series.map((p) => p.c), cMin, cMax, false)} fill="none" stroke="#f59e0b" strokeWidth="1.2" strokeDasharray="3 2" />
            ) : null}
          </svg>
        </div>
      ) : null}

      {/* Summary metrics */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-400 tabular-nums">
        {tele.workDriftBpm != null ? (
          <span>
            工作段心率漂移 <strong className="text-slate-100">{tele.workDriftBpm >= 0 ? '+' : ''}{tele.workDriftBpm} bpm</strong>
          </span>
        ) : null}
        {tele.avgRecoveryDropBpm != null ? (
          <span>
            恢復段平均回落 <strong className="text-teal-300">-{tele.avgRecoveryDropBpm} bpm</strong>
          </span>
        ) : null}
        {tele.isIndoor ? <span className="text-sky-300">室內模式（已隱藏 GCT / VO）</span> : null}
      </div>

      {/* Segment breakdown */}
      <div className="space-y-2">
        {tele.segments.map((s, idx) => {
          const leftCls =
            s.kind === 'work'
              ? 'border-l-[#f43f5e]'
              : s.kind === 'recovery'
                ? 'border-l-[#14b8a6]'
                : s.kind === 'cooldown'
                  ? 'border-l-[#3b82f6]'
                  : 'border-l-[#64748b]';
          return (
          <div key={`${s.label}_${idx}`} className={`rounded-[12px] border border-white/8 border-l-4 ${leftCls} bg-[#171e29] px-3 py-2.5`}>
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <strong className="text-[13px] font-extrabold text-[#f3f6fb]">{s.label}</strong>
              {s.hrDeltaText ? (
                <span className="text-[11px] font-extrabold px-2 py-0.5 rounded-full bg-white/8 text-[#f3f6fb] tabular-nums">{s.hrDeltaText}</span>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400 tabular-nums">
              <span>時間 <strong className="text-slate-100">{fmtSecMMSS(s.durSec)}</strong></span>
              {s.distKm != null ? <span>距離 <strong className="text-slate-100">{s.distKm} km</strong></span> : null}
              {s.avgPaceSec != null ? (
                <span>均速 <strong className="text-slate-100">{isTm ? fmtTreadmillSpeed(s.avgPaceSec) : `${fmtPace(s.avgPaceSec)}/km`}</strong></span>
              ) : null}
              {s.avgHR != null ? <span>均心率 <strong className="text-slate-100">{s.avgHR}</strong></span> : null}
              {s.avgCadence != null ? <span>步頻 <strong className="text-slate-100">{s.avgCadence} spm</strong></span> : null}
              {!tele.isIndoor && s.avgStrideM != null ? <span>步幅 <strong className="text-slate-100">{s.avgStrideM} m</strong></span> : null}
              {!tele.isIndoor && s.avgGctMs != null ? <span>GCT <strong className="text-slate-100">{s.avgGctMs} ms</strong></span> : null}
              {!tele.isIndoor && s.avgVoCm != null ? <span>VO <strong className="text-slate-100">{s.avgVoCm} cm</strong></span> : null}
            </div>
          </div>
          );
        })}
      </div>
    </div>
  );
}
