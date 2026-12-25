import React, { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type { MatrixMetric } from '../../types';
import { daysUntil, fmtDur, fmtSleep, todayStr } from '../../core/dates';
import { determineTier, getDerivedMarathonPaceAndDur, getTodayFreshSleep } from '../../core/runnerProfile';
import { ProgressRing, SparklineSVG } from '../shared/Primitives';

const METRIC_LABELS: Record<MatrixMetric, string> = {
  load: '訓練負荷',
  duration: '時長',
  distance: '距離',
  elevation: '爬升',
};

const PHASE_NAMES: Record<string, string> = {
  base: '基礎打底期 (Base)',
  build: '門檻建構期 (Build)',
  specific: '專項高峰期 (Specific)',
  taper: '賽前減量期 (Taper)',
  race: '比賽週 (Race)',
};

const PHASE_DESC: Record<string, string> = {
  base: '穩定累積 Zone 2 有氧底盤與跑姿經濟性，以漸進加速與輕量 Fartlek 銜接建構期。',
  build: '提升乳酸清除與門檻出力（Sub-T / Cruise-T / VO2max），為專項長跑儲備配速餘裕。',
  specific: '鎖定比賽目標配速經濟性與補給節奏，拉開核心馬配長跑並控制疲勞。',
  taper: '降低總量但保留神經喚醒強度，讓肌肝醣與恢復度在賽前達到峰值。',
  race: '輕快啟動與賽前補碳，保持雙腿彈性，準備享受比賽！',
};

export function ProgressTab() {
  const { state, openReview } = useApp();
  const [metric, setMetric] = useState<MatrixMetric>('load');
  const [expandedPhase, setExpandedPhase] = useState<string | null>('base');

  const today = todayStr();
  const mp = getDerivedMarathonPaceAndDur(state);
  const tier = determineTier(state.raceType, mp.durMin);
  const freshSleep = getTodayFreshSleep(state.wellness);
  const daysToRace = state.raceDate ? daysUntil(state.raceDate, today) : null;

  const ctlValues = state.wellnessSeries.slice(-28).map((d) => d.ctl);
  const vo2Values = state.wellnessSeries.slice(-28).map((d) => d.vo2max);
  const efValues = state.efSeries.slice(-20).map((d) => d.ef);

  const readinessLow = state.wellness.readiness != null && state.wellness.readiness < 55;
  const completedCount = state.weeks.reduce((s, w) => s + w.workouts.filter((wo) => wo.completed || wo.realActivity).length, 0);
  const totalCount = state.weeks.reduce((s, w) => s + w.workouts.length, 0);
  const planPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  // Last 4 weeks dot-size matrix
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
  const maxCell = Math.max(1, ...matrixRows.flatMap((r) => r.cells.map((c) => c.val)));

  // Weekly volume & elevation bars (up to 10 weeks)
  const barWeeks = state.weeks.slice(0, 10);
  const maxBarKm = Math.max(20, ...barWeeks.map((w) => Math.max(w.plannedKm || 0, w.actualKm || 0)));
  const weekElevs = barWeeks.map((w) =>
    Math.round(w.workouts.reduce((s, wo) => s + (wo.realActivity?.elevM ?? wo.elevM ?? 0), 0))
  );
  const maxElev = Math.max(100, ...weekElevs);

  const phases = ['base', 'build', 'specific', 'taper', 'race'] as const;

  return (
    <div className="animate-fade-in">
      <h1 className="text-[26px] font-black mx-[2px] mt-1 mb-[2px]">進度</h1>
      <div className="text-[13px] text-[#8b96a8] mx-[2px] mb-3">數據趨勢、身體準備度、月回顧與階段達成狀況</div>

      {/* Top Monthly Review Entry Card (v15.3.2 green border gradient) */}
      <button
        type="button"
        onClick={() => openReview('monthly')}
        className="w-full text-left bg-[linear-gradient(135deg,rgba(34,197,94,0.14),#11161e)] border border-[rgba(34,197,94,0.55)] rounded-[16px] px-[14px] py-3 mb-[14px] flex items-center justify-between gap-[10px] active:scale-[0.99] transition"
      >
        <div>
          <div className="text-[14px] font-extrabold text-[#f3f6fb] flex items-center gap-1.5">
            AI 月回顧
            <span className="text-[10px] font-bold text-[#22c55e] bg-[rgba(34,197,94,0.14)] px-1.5 py-0.5 rounded">推薦</span>
          </div>
          <div className="text-[12px] text-[#8b96a8] mt-0.5">檢視月度跑量、心率分布與 EF 有氧效率趨勢</div>
        </div>
        <ChevronRight className="w-5 h-5 text-[#22c55e] shrink-0" />
      </button>

      {/* Current Plan */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">目前計畫</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3">
        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0">
            <div className="text-[16px] font-extrabold text-[#f3f6fb] truncate">
              {state.raceName || (state.raceType === 'HM' ? '半程馬拉松計畫' : '全程馬拉松計畫')}
            </div>
            <div className="text-[12px] text-[#8b96a8] mt-0.5 tabular-nums">
              {daysToRace != null ? `剩餘 ${daysToRace} 天` : '尚未設定日期'} · Tier {tier} · 預測 {fmtDur(mp.durMin)}
            </div>
          </div>
          <span className="text-[16px] font-black text-[#22c55e] tabular-nums shrink-0">{planPct}%</span>
        </div>
        <div className="h-[6px] rounded-full bg-white/10 overflow-hidden mt-2.5">
          <div className="h-full rounded-full bg-[#22c55e]" style={{ width: `${planPct}%` }} />
        </div>
        <div className="flex justify-between text-[11px] text-[#8b96a8] mt-2 tabular-nums">
          <span>已完成 {completedCount} / {totalCount} 堂</span>
          <span>共 {state.weeks.length} 週</span>
        </div>
      </div>

      {/* Training Readiness */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">訓練準備度</div>
      <div
        className={`rounded-[18px] p-[15px] mb-3 border ${
          readinessLow
            ? 'bg-[linear-gradient(180deg,rgba(245,158,11,0.16)_0%,#11161e_44%)] border-[rgba(245,158,11,0.28)]'
            : 'bg-[#11161e] border-white/8'
        }`}
      >
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <div className="text-[11px] text-[#8b96a8]">今日綜合分數</div>
            <div
              className={`text-[34px] font-black leading-tight tabular-nums ${
                state.wellness.readiness == null
                  ? 'text-[#8b96a8]'
                  : state.wellness.readiness >= 75
                    ? 'text-[#22c55e]'
                    : state.wellness.readiness >= 55
                      ? 'text-[#38bdf8]'
                      : 'text-[#f59e0b]'
              }`}
            >
              {state.wellness.readiness ?? '--'}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 tabular-nums">
            <div className="flex items-center gap-1.5">
              <ProgressRing value={state.wellness.rhr ? 100 - state.wellness.rhr : null} max={60} color="#f43f5e" size={26} />
              <div className="leading-tight">
                <small className="block text-[10px] text-[#8b96a8]">RHR</small>
                <strong className="text-[12px]">{state.wellness.rhr ?? '--'}</strong>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <ProgressRing value={state.wellness.hrv} max={90} color="#22c55e" size={26} />
              <div className="leading-tight">
                <small className="block text-[10px] text-[#8b96a8]">HRV</small>
                <strong className="text-[12px]">{state.wellness.hrv ?? '--'}</strong>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <ProgressRing value={freshSleep.sleepHrs} max={9} color="#38bdf8" size={26} />
              <div className="leading-tight">
                <small className="block text-[10px] text-[#8b96a8]">睡眠</small>
                <strong className="text-[12px]">{freshSleep.sleepHrs != null ? fmtSleep(freshSleep.sleepHrs) : '--'}</strong>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <ProgressRing value={state.wellness.acwr} max={1.8} color="#f59e0b" size={26} />
              <div className="leading-tight">
                <small className="block text-[10px] text-[#8b96a8]">ACWR</small>
                <strong className="text-[12px]">{state.wellness.acwr != null ? state.wellness.acwr.toFixed(2) : '--'}</strong>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Fitness Metrics (3 stacked cards with right-side sparklines) */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">體能指標</div>
      <div className="space-y-3">
        <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#8b96a8]">長期負荷 (CTL)</div>
            <div className="text-[24px] font-black tabular-nums mt-0.5">{state.wellness.ctl?.toFixed(1) ?? '--'}</div>
            <div className="text-[11px] text-[#22c55e] font-bold">{state.wellness.ctlTrend || '28 日趨勢'}</div>
          </div>
          <div className="w-[156px] shrink-0">
            <SparklineSVG values={ctlValues} color="#38bdf8" width={156} height={46} />
          </div>
        </div>

        <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#8b96a8]">VO2 max</div>
            <div className="text-[24px] font-black tabular-nums mt-0.5">{state.wellness.vo2max ?? '--'}</div>
            <div className="text-[11px] text-[#8b96a8]">最大攝氧量估值</div>
          </div>
          <div className="w-[156px] shrink-0">
            <SparklineSVG values={vo2Values} color="#eab308" width={156} height={46} />
          </div>
        </div>

        <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-[#8b96a8]">效率比 (EF)</div>
            <div className="text-[24px] font-black tabular-nums mt-0.5">
              {state.wellness.ef ?? '--'}
              {state.wellness.efDeltaPct != null ? (
                <span className={`text-[12px] font-bold ml-1.5 ${state.wellness.efDeltaPct >= 0 ? 'text-[#22c55e]' : 'text-[#f59e0b]'}`}>
                  {state.wellness.efDeltaPct >= 0 ? '+' : ''}{state.wellness.efDeltaPct}%
                </span>
              ) : null}
            </div>
            <div className="text-[11px] text-[#8b96a8]">有氧配速／心率效率</div>
          </div>
          <div className="w-[156px] shrink-0">
            <SparklineSVG values={efValues} color="#22c55e" width={156} height={46} />
          </div>
        </div>
      </div>

      {/* Training Overview Dot Matrix */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">訓練總覽</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3">
        <div className="flex gap-[6px] overflow-x-auto no-scrollbar pb-2">
          {(Object.keys(METRIC_LABELS) as MatrixMetric[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMetric(m)}
              className={`px-3 py-[6px] rounded-full text-[12px] font-bold whitespace-nowrap border transition ${
                metric === m
                  ? 'bg-white text-[#07090d] border-white'
                  : 'bg-[#171e29] border-white/8 text-[#8b96a8]'
              }`}
            >
              {METRIC_LABELS[m]}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-[44px_repeat(7,1fr)_48px] gap-x-1 gap-y-2 items-center text-[11px] text-center mt-2 tabular-nums">
          <div />
          {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
            <div key={d} className="text-[#8b96a8] font-bold">{d}</div>
          ))}
          <div className="text-[#8b96a8] font-bold">合計</div>

          {matrixRows.map((row) => (
            <React.Fragment key={row.label}>
              <div className="text-[#8b96a8] font-bold text-left">{row.label}</div>
              {row.cells.map((c) => {
                const sz = c.val > 0 ? Math.max(8, Math.min(22, Math.round((c.val / maxCell) * 22))) : 5;
                const dotBg =
                  metric === 'load'
                    ? 'bg-[#f43f5e]'
                    : metric === 'elevation'
                      ? 'bg-[#f59e0b]'
                      : metric === 'duration'
                        ? 'bg-[#38bdf8]'
                        : 'bg-[#22c55e]';
                return (
                  <div key={c.iso} className="flex items-center justify-center h-6" title={`${c.iso}: ${c.val}`}>
                    <span
                      className={`rounded-full inline-block ${c.val > 0 ? dotBg : 'bg-white/14'}`}
                      style={{ width: sz, height: sz }}
                    />
                  </div>
                );
              })}
              <div className="font-bold text-[#f3f6fb]">{row.sum}</div>
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Consistency */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">執行穩定度</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[22px] font-black tabular-nums">
              {state.streak || 0} 天 <span className="text-[13px] font-semibold text-[#8b96a8]">連續紀錄</span>
            </div>
            <div className="text-[12px] text-[#8b96a8] mt-0.5 tabular-nums">累積總距離 {state.totalDistKm} km</div>
          </div>
          <button
            type="button"
            onClick={() => openReview('weekly')}
            className="px-3 py-[6px] rounded-full bg-[#171e29] border border-white/16 text-[12px] font-bold text-[#f3f6fb]"
          >
            週回顧
          </button>
        </div>
      </div>

      {/* Weekly Volume Bars */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">每週跑量 (km)</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3">
        {barWeeks.length === 0 ? (
          <div className="text-[12px] text-[#5d6778] text-center py-4">建立計畫後顯示每週跑量長條圖</div>
        ) : (
          <div className="flex items-end justify-between gap-1.5 h-[116px] pt-3">
            {barWeeks.map((w, idx) => {
              const pH = Math.max(8, Math.round(((w.plannedKm || 0) / maxBarKm) * 84));
              const aH = w.actualKm > 0 ? Math.max(6, Math.round((w.actualKm / maxBarKm) * 84)) : 0;
              const isCur = idx === state.currentWeekIdx;
              const barColor =
                w.phaseKey === 'race'
                  ? 'bg-[#eab308]'
                  : w.isDeload
                    ? 'bg-[#38bdf8]'
                    : isCur
                      ? 'bg-[#f43f5e]'
                      : w.actualKm > 0
                        ? 'bg-[#22c55e]'
                        : 'bg-[#f59e0b]/75';
              return (
                <div key={w.weekNum} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                  <div className="w-full flex items-end justify-center gap-[2px] h-[88px]">
                    <div
                      className="w-[45%] max-w-[12px] rounded-t-[4px] bg-white/15"
                      style={{ height: pH }}
                      title={`W${w.weekNum} 計畫 ${w.plannedKm}km`}
                    />
                    {aH > 0 ? (
                      <div
                        className={`w-[45%] max-w-[12px] rounded-t-[4px] ${barColor}`}
                        style={{ height: aH }}
                        title={`W${w.weekNum} 實跑 ${w.actualKm}km`}
                      />
                    ) : null}
                  </div>
                  <span className={`text-[10px] tabular-nums ${isCur ? 'text-white font-bold' : 'text-[#8b96a8]'}`}>
                    W{w.weekNum}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Weekly Elevation Bars */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">每週爬升 (m)</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3">
        {barWeeks.length === 0 ? (
          <div className="text-[12px] text-[#5d6778] text-center py-4">尚無爬升資料</div>
        ) : (
          <div className="flex items-end justify-between gap-1.5 h-[84px] pt-2">
            {barWeeks.map((w, i) => {
              const ev = weekElevs[i] || 0;
              const hPx = ev > 0 ? Math.max(6, Math.round((ev / maxElev) * 56)) : 4;
              return (
                <div key={w.weekNum} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                  <div className="h-[58px] flex items-end w-full justify-center">
                    <div
                      className={`w-full max-w-[18px] rounded-t-[4px] ${ev > 0 ? 'bg-[#38bdf8]' : 'bg-white/10'}`}
                      style={{ height: hPx }}
                      title={`W${w.weekNum}: ${ev}m`}
                    />
                  </div>
                  <span className="text-[10px] text-[#8b96a8] tabular-nums">W{w.weekNum}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Expandable Training Phases */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">訓練階段</div>
      <div className="space-y-[10px]">
        {phases.map((p) => {
          const wks = state.weeks.filter((w) => w.phaseKey === p);
          if (!wks.length) return null;
          const isExp = expandedPhase === p;
          const doneWks = wks.filter((w) => state.weeks.indexOf(w) < state.currentWeekIdx).length;
          const pct = Math.round((doneWks / wks.length) * 100);
          return (
            <div
              key={p}
              className={`bg-[#11161e] rounded-[16px] p-[14px] border transition ${
                isExp ? 'border-[rgba(34,197,94,0.55)]' : 'border-white/8'
              }`}
            >
              <button
                type="button"
                onClick={() => setExpandedPhase(isExp ? null : p)}
                className="w-full text-left"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[14px] font-extrabold text-[#f3f6fb]">{PHASE_NAMES[p]}</div>
                    <div className="text-[11px] text-[#8b96a8] mt-0.5 tabular-nums">
                      共 {wks.length} 週 · W{wks[0].weekNum}–W{wks[wks.length - 1].weekNum}
                    </div>
                  </div>
                  <span className="text-[12px] font-bold text-[#8b96a8] tabular-nums">{pct}%</span>
                </div>

                <div className="flex gap-[5px] mt-2">
                  {wks.map((w) => {
                    const gi = state.weeks.indexOf(w);
                    const cls =
                      gi < state.currentWeekIdx
                        ? 'bg-[#22c55e]'
                        : gi === state.currentWeekIdx
                          ? 'bg-[#f59e0b]'
                          : 'bg-white/18';
                    return <span key={w.weekNum} className={`w-2 h-2 rounded-full ${cls}`} />;
                  })}
                </div>

                <div className="bg-white/[0.04] border border-white/8 rounded-[12px] px-3 py-2 mt-3">
                  <div className="h-[6px] rounded-full bg-white/10 overflow-hidden">
                    <div className="h-full rounded-full bg-[#f43f5e]" style={{ width: `${Math.max(pct, 4)}%` }} />
                  </div>
                </div>
              </button>

              {isExp ? (
                <div className="mt-[10px] pt-[10px] border-t border-white/8 text-[13px] text-[#8b96a8] leading-[1.6]">
                  {PHASE_DESC[p]}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
