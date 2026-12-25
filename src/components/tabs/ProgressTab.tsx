import React, { useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { MatrixMetric } from '../../types';
import { fmtDur, todayStr } from '../../core/dates';
import { SparklineSVG } from '../shared/Primitives';

const METRIC_LABELS: Record<MatrixMetric, string> = {
  distance: '距離 (km)',
  duration: '時間 (分)',
  load: '負荷',
  elevation: '爬升 (m)',
};

export function ProgressTab() {
  const { state, openReview } = useApp();
  const [metric, setMetric] = useState<MatrixMetric>('distance');
  const [expandedPhase, setExpandedPhase] = useState<string | null>('base');

  const today = todayStr();
  const recentWeeks = state.weeks.slice(0, 8);
  const maxKm = Math.max(20, ...recentWeeks.map((w) => Math.max(w.plannedKm, w.actualKm || 0)));

  const ctlValues = state.wellnessSeries.slice(-28).map((d) => d.ctl);
  const hrvValues = state.wellnessSeries.slice(-28).map((d) => d.hrv);
  const rhrValues = state.wellnessSeries.slice(-28).map((d) => d.rhr);
  const efValues = state.efSeries.slice(-20).map((d) => d.ef);

  const phases = ['base', 'build', 'specific', 'taper', 'race'] as const;
  const phaseNames: Record<string, string> = {
    base: '基礎打底期 (Base)',
    build: '門檻建構期 (Build)',
    specific: '專項高峰期 (Specific)',
    taper: '賽前減量期 (Taper)',
    race: '比賽週 (Race)',
  };

  // Activity matrix last 4 weeks
  const matrixRows = Array.from({ length: 4 }, (_, rIdx) => {
    const start = new Date(`${today}T00:00:00`);
    const day = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - day - (3 - rIdx) * 7);
    const cells = Array.from({ length: 7 }, (_, cIdx) => {
      const dt = new Date(start);
      dt.setDate(start.getDate() + cIdx);
      const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const hits = state.activities.filter((a) => a.date === iso);
      const val =
        metric === 'distance'
          ? hits.reduce((s, a) => s + (a.distKm || 0), 0)
          : metric === 'duration'
            ? hits.reduce((s, a) => s + (a.durationMin || 0), 0)
            : metric === 'load'
              ? hits.reduce((s, a) => s + (a.load || 0), 0)
              : hits.reduce((s, a) => s + (a.elevM || 0), 0);
      return { iso, val: +val.toFixed(metric === 'distance' ? 1 : 0) };
    });
    const sum = +cells.reduce((s, c) => s + c.val, 0).toFixed(metric === 'distance' ? 1 : 0);
    return { label: `W-${3 - rIdx}`, cells, sum };
  });

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Review entry cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => openReview('weekly')}
          className="text-left rounded-2xl border border-emerald-500/45 bg-gradient-to-br from-emerald-500/14 to-[#11161e] p-4 hover:border-emerald-400 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-emerald-400">週回顧</span>
            <Sparkles className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-base font-extrabold text-slate-50 mt-1">檢視本週訓練品質</div>
        </button>
        <button
          type="button"
          onClick={() => openReview('monthly')}
          className="text-left rounded-2xl border border-sky-500/35 bg-gradient-to-br from-sky-500/12 to-[#11161e] p-4 hover:border-sky-400 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-sky-400">月回顧</span>
            <BarChart3 className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-base font-extrabold text-slate-50 mt-1">月度跑量與 EF 趨勢</div>
        </button>
        <button
          type="button"
          onClick={() => openReview('yearly')}
          className="text-left rounded-2xl border border-white/12 bg-[#11161e] p-4 hover:border-white/25 transition"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-300">年度回顧</span>
            <Sparkles className="w-4 h-4 text-amber-300" />
          </div>
          <div className="text-base font-extrabold text-slate-50 mt-1">年度累積與突破</div>
        </button>
      </div>

      {/* Biomarker Sparklines */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">CTL 體能負荷</div>
          <div className="text-2xl font-black text-slate-50 tabular-nums mt-0.5">{state.wellness.ctl?.toFixed(1) ?? '--'}</div>
          <SparklineSVG values={ctlValues} color="#38bdf8" />
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">效率因子 EF</div>
          <div className="text-2xl font-black text-slate-50 tabular-nums mt-0.5">
            {state.wellness.ef ?? '--'}
            {state.wellness.efDeltaPct != null ? (
              <span className={`text-xs font-bold ml-1.5 ${state.wellness.efDeltaPct >= 0 ? 'text-emerald-400' : 'text-amber-400'}`}>
                {state.wellness.efDeltaPct >= 0 ? '+' : ''}{state.wellness.efDeltaPct}%
              </span>
            ) : null}
          </div>
          <SparklineSVG values={efValues} color="#22c55e" />
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">HRV 變異度</div>
          <div className="text-2xl font-black text-slate-50 tabular-nums mt-0.5">{state.wellness.hrv ?? '--'}</div>
          <SparklineSVG values={hrvValues} color="#a78bfa" />
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-3.5">
          <div className="text-[11px] font-semibold text-slate-400">靜息心率 RHR</div>
          <div className="text-2xl font-black text-slate-50 tabular-nums mt-0.5">{state.wellness.rhr ?? '--'}</div>
          <SparklineSVG values={rhrValues} color="#f43f5e" />
        </div>
      </div>

      {/* Activity Matrix */}
      <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-100">近 4 週訓練矩陣</h3>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {(Object.keys(METRIC_LABELS) as MatrixMetric[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMetric(m)}
                className={`px-3 py-1 rounded-full text-xs font-bold transition ${
                  metric === m ? 'bg-white text-[#07090d]' : 'bg-[#171e29] border border-white/10 text-slate-400'
                }`}
              >
                {METRIC_LABELS[m]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[44px_repeat(7,1fr)_52px] gap-1.5 items-center text-[11px] text-center">
          <div />
          {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
            <div key={d} className="text-slate-400 font-bold">{d}</div>
          ))}
          <div className="text-slate-400 font-bold">合計</div>

          {matrixRows.map((row) => (
            <React.Fragment key={row.label}>
              <div className="text-slate-400 font-bold text-left">{row.label}</div>
              {row.cells.map((c) => (
                <div
                  key={c.iso}
                  className={`h-8 rounded-lg flex items-center justify-center font-bold tabular-nums ${
                    c.val > 0 ? 'bg-emerald-500/20 border border-emerald-400/35 text-emerald-200' : 'bg-white/4 text-slate-600'
                  }`}
                >
                  {c.val > 0 ? c.val : '·'}
                </div>
              ))}
              <div className="font-extrabold text-slate-200 tabular-nums">{row.sum}</div>
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Planned vs Actual bars */}
      {recentWeeks.length > 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-100">週跑量（計畫 vs 實跑）</h3>
          <div className="space-y-2.5">
            {recentWeeks.map((w) => (
              <div key={w.weekNum} className="space-y-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="font-bold text-slate-200">
                    W{w.weekNum} <span className="text-slate-500 font-normal ml-1">{w.subtitle}</span>
                  </span>
                  <span className="text-slate-400">
                    <strong className="text-emerald-400">{w.actualKm}</strong> / {w.plannedKm} km · {fmtDur(w.plannedMin)}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/8 overflow-hidden relative">
                  <div
                    className="h-full bg-white/20 rounded-full"
                    style={{ width: `${Math.min(100, (w.plannedKm / maxKm) * 100)}%` }}
                  />
                  <div
                    className="h-full bg-emerald-500 rounded-full absolute inset-y-0 left-0"
                    style={{ width: `${Math.min(100, ((w.actualKm || 0) / maxKm) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Phase Roadmap */}
      <div className="space-y-2">
        <h3 className="text-xs font-extrabold text-slate-400 tracking-wider uppercase px-1">週期階段藍圖</h3>
        {phases.map((p) => {
          const wks = state.weeks.filter((w) => w.phaseKey === p);
          if (!wks.length) return null;
          const isExp = expandedPhase === p;
          return (
            <div key={p} className="rounded-2xl border border-white/10 bg-[#11161e] p-4">
              <button
                type="button"
                onClick={() => setExpandedPhase(isExp ? null : p)}
                className="w-full flex items-center justify-between text-left"
              >
                <div>
                  <div className="text-sm font-extrabold text-slate-100">{phaseNames[p]}</div>
                  <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                    共 {wks.length} 週 · W{wks[0].weekNum}–W{wks[wks.length - 1].weekNum}
                  </div>
                </div>
                {isExp ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
              </button>
              {isExp ? (
                <div className="mt-3 pt-3 border-t border-white/8 text-xs text-slate-300 leading-relaxed">
                  {p === 'base'
                    ? '穩定累積 Zone 2 有氧底盤與跑姿經濟性，以漸進加速與輕量 Fartlek 銜接建構期。'
                    : p === 'build'
                      ? '提升乳酸清除與門檻出力（Sub-T / Cruise-T / VO2max），為專項長跑儲備配速餘裕。'
                      : p === 'specific'
                        ? '鎖定比賽目標配速經濟性與補給節奏，禁止短間歇干擾，拉開核心馬配長跑。'
                        : p === 'taper'
                          ? '降低總量但保留神經喚醒強度，讓肌肝醣與恢復度在賽前達到峰值。'
                          : '輕快啟動與賽前補碳，準備享受比賽！'}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
