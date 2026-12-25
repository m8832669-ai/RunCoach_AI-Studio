import React, { useState } from 'react';
import { ArrowUpDown, Calendar, Check, ChevronRight, RefreshCw, Sparkles, TrendingUp } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { fmtDur, fmtSleep, fmtWeekDateRange } from '../../core/dates';
import { determineTier, getDerivedMarathonPaceAndDur, getTodayFreshSleep } from '../../core/runnerProfile';
import { ProgressRing, WorkoutBadge } from '../shared/Primitives';

export function RunTab() {
  const {
    state,
    selectWeek,
    openWorkout,
    openReview,
    openNewPlanWizard,
    openOnboardingModal,
    setOpenModal,
    openSingleWeekPreview,
  } = useApp();
  const [heroSlide, setHeroSlide] = useState<0 | 1>(0);

  const hasPlan = Boolean(state.weeks && state.weeks.length > 0);
  const mp = getDerivedMarathonPaceAndDur(state);
  const tier = determineTier(state.raceType, mp.durMin);
  const freshSleep = getTodayFreshSleep(state.wellness);
  const selIdx = Math.min(state.selectedWeekIdx, Math.max(0, state.weeks.length - 1));
  const curWk = hasPlan ? state.weeks[selIdx] : null;
  const maxLocked = Math.max(0, (state.currentWeekIdx || 0) + 1);

  if (!hasPlan) {
    return (
      <div className="space-y-4 animate-fade-in">
        <div className="rounded-2xl border border-dashed border-white/18 bg-[#11161e] p-8 text-center">
          <img
            src="./assets/aistudio/Icon_60a4b231.JPEG"
            alt="RunCoach"
            className="w-16 h-16 rounded-2xl mx-auto mb-4 border border-white/15 object-cover"
          />
          <h2 className="text-xl font-extrabold text-slate-50 mb-2">建立你的個人化訓練計畫</h2>
          <p className="text-sm text-slate-400 max-w-md mx-auto leading-relaxed mb-6">
            先完成兩步設定（比賽目標、跑量底子與每週排課模板），系統就會依照你的心率與配速區間（<code className="text-emerald-300">runnerProfile</code>）產生科學週期課表。
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={openOnboardingModal}
              className="px-6 py-3 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm hover:bg-emerald-400 active:scale-95 transition"
            >
              開始設定課表
            </button>
            <button
              type="button"
              onClick={() => setOpenModal('meSettings')}
              className="px-5 py-3 rounded-full bg-[#171e29] border border-white/15 text-slate-100 font-bold text-sm hover:bg-[#1f2836] transition"
            >
              連接 Intervals.icu
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Hero overview: side-by-side on desktop, switchable carousel on mobile */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Slide 0: Prediction & week timeline */}
        <div
          className={`rounded-2xl border border-white/10 bg-gradient-to-br from-amber-500/15 via-[#11161e] to-[#11161e] p-4 flex flex-col justify-between min-h-[144px] ${
            heroSlide === 0 ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-slate-400 tracking-wide">
                {state.raceName || (state.raceType === 'HM' ? '半程馬拉松目標' : '全程馬拉松目標')} · Tier {tier}
              </div>
              <div className="text-2xl font-black text-slate-50 tabular-nums mt-0.5">
                {fmtDur(mp.durMin)} <span className="text-sm font-bold text-amber-300 ml-1">{mp.pace}/km</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-emerald-400 tabular-nums">
                進步預估 +{mp.gainPct}%
              </span>
              <button
                type="button"
                onClick={() => setHeroSlide(1)}
                className="lg:hidden w-8 h-8 rounded-full bg-white/8 flex items-center justify-center text-slate-300"
                aria-label="切換至準備度"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            className="grid gap-1 items-end h-10 pt-2"
            style={{ gridTemplateColumns: `repeat(${Math.min(state.weeks.length, 24)}, minmax(0, 1fr))` }}
          >
            {state.weeks.slice(0, 24).map((w, idx) => {
              const isCur = idx === state.currentWeekIdx;
              const isSel = idx === selIdx;
              const isDone = idx < state.currentWeekIdx;
              const hPct = Math.max(28, Math.min(100, Math.round((w.plannedKm / Math.max(20, ...state.weeks.map((x) => x.plannedKm))) * 100)));
              return (
                <button
                  key={w.weekNum}
                  type="button"
                  onClick={() => selectWeek(idx)}
                  aria-label={`跳至第 ${w.weekNum} 週`}
                  style={{ height: `${hPct}%` }}
                  className={`rounded-sm border transition ${
                    isCur
                      ? 'bg-emerald-500 border-emerald-300'
                      : isDone
                        ? 'bg-slate-200/80 border-white/30'
                        : w.phaseKey === 'race'
                          ? 'bg-amber-400/50 border-amber-300'
                          : w.hasBRace
                            ? 'bg-sky-400/40 border-sky-300'
                            : 'bg-white/15 border-white/10'
                  } ${isSel ? 'ring-1 ring-white' : ''}`}
                />
              );
            })}
          </div>
        </div>

        {/* Slide 1: Readiness & rings */}
        <div
          className={`rounded-2xl border border-white/10 bg-[#11161e] p-4 flex items-center gap-4 min-h-[144px] ${
            heroSlide === 1 ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="w-[92px] shrink-0 text-center border-r border-white/10 pr-3">
            <div className="text-[11px] font-semibold text-slate-400">今日準備度</div>
            <div
              className={`text-4xl font-black tabular-nums leading-tight mt-1 ${
                state.wellness.readiness == null
                  ? 'text-slate-500'
                  : state.wellness.readiness >= 75
                    ? 'text-emerald-400'
                    : state.wellness.readiness >= 55
                      ? 'text-sky-400'
                      : 'text-amber-400'
              }`}
            >
              {state.wellness.readiness ?? '--'}
            </div>
            <button
              type="button"
              onClick={() => setHeroSlide(0)}
              className="lg:hidden mt-1 text-[10px] font-bold text-slate-400 underline"
            >
              看完賽預測
            </button>
          </div>
          <div className="flex-1 grid grid-cols-2 gap-x-3 gap-y-2.5">
            <div className="flex items-center gap-2">
              <ProgressRing value={freshSleep.sleepHrs} max={9} color="#38bdf8" />
              <div className="min-w-0">
                <div className="text-[10px] text-slate-400">今日睡眠</div>
                <div className="text-xs font-bold text-slate-100 tabular-nums">{freshSleep.sleepHrs != null ? fmtSleep(freshSleep.sleepHrs) : '--'}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ProgressRing value={state.wellness.hrv} max={90} color="#22c55e" />
              <div className="min-w-0">
                <div className="text-[10px] text-slate-400">HRV</div>
                <div className="text-xs font-bold text-slate-100 tabular-nums">{state.wellness.hrv ?? '--'}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ProgressRing value={state.wellness.acwr} max={1.8} color="#f59e0b" />
              <div className="min-w-0">
                <div className="text-[10px] text-slate-400">ACWR</div>
                <div className="text-xs font-bold text-slate-100 tabular-nums">{state.wellness.acwr?.toFixed(2) ?? '--'}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <ProgressRing value={state.wellness.rhr ? 100 - state.wellness.rhr : null} max={60} color="#f43f5e" />
              <div className="min-w-0">
                <div className="text-[10px] text-slate-400">靜息心率</div>
                <div className="text-xs font-bold text-slate-100 tabular-nums">{state.wellness.rhr ?? '--'}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Notices */}
      {state.lastSettlementLog ? (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-slate-100 leading-relaxed">
          <strong className="text-emerald-400 mr-1.5">週結算校準</strong>
          {state.lastSettlementLog}
        </div>
      ) : null}

      {state.planCapacityWarning ? (
        <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200 leading-relaxed">
          {state.planCapacityWarning}
        </div>
      ) : null}

      {/* Week selector strip */}
      <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
        {state.weeks.map((w, idx) => {
          const isSel = idx === selIdx;
          const isDone = idx < state.currentWeekIdx;
          const isLocked = idx > maxLocked && state.weeks.length > 2;
          return (
            <button
              key={w.weekNum}
              type="button"
              disabled={isLocked}
              onClick={() => selectWeek(idx)}
              className={`shrink-0 px-3.5 py-2 rounded-xl border text-xs font-bold transition flex items-center gap-1.5 ${
                isSel
                  ? w.phaseKey === 'race'
                    ? 'bg-[#171e29] border-amber-400/70 text-amber-200'
                    : 'bg-[#171e29] border-white/25 text-white'
                  : 'bg-[#11161e] border-white/8 text-slate-400 hover:text-slate-200'
              } disabled:opacity-35 disabled:cursor-not-allowed`}
            >
              {isDone ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : null}
              <span>W{w.weekNum}</span>
              <span className="text-[10px] opacity-70 tabular-nums">{w.plannedKm}k</span>
            </button>
          );
        })}
      </div>

      {/* Week header & actions */}
      {curWk ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div>
              <h2 className="text-xl font-black text-slate-50 flex items-center gap-2">
                第 {curWk.weekNum} 週
                <span className="text-sm font-bold text-slate-400 tabular-nums">{fmtWeekDateRange(curWk.startDate)}</span>
              </h2>
              <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                <span>{curWk.subtitle}</span>
                <span>·</span>
                <span className="tabular-nums">計畫 <strong className="text-slate-200">{curWk.plannedKm} km</strong></span>
                {curWk.actualKm > 0 ? (
                  <>
                    <span>·</span>
                    <span className="tabular-nums text-emerald-400">實跑 <strong>{curWk.actualKm} km</strong></span>
                  </>
                ) : null}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openReview('weekly')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#171e29] border border-white/12 text-xs font-bold text-slate-200 hover:bg-[#1f2836]"
              >
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" /> 週回顧
              </button>
              <button
                type="button"
                onClick={() => openSingleWeekPreview(selIdx)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#171e29] border border-white/12 text-xs font-bold text-slate-200 hover:bg-[#1f2836]"
              >
                <Calendar className="w-3.5 h-3.5 text-sky-400" /> 預覽
              </button>
              <button
                type="button"
                onClick={() => setOpenModal('reorder')}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#171e29] border border-white/12 text-xs font-bold text-slate-200 hover:bg-[#1f2836]"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-amber-400" /> 調整順序
              </button>
            </div>
          </div>

          {/* Workouts grid: 1 col mobile, 2 cols desktop */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {curWk.workouts.map((wo, woIdx) => {
              const isDone = Boolean(wo.completed || wo.realActivity);
              const cardBorder = wo.featured
                ? 'border-emerald-500/60 bg-gradient-to-br from-emerald-500/18 via-[#11161e] to-[#11161e]'
                : wo.type === 'race'
                  ? 'border-amber-400/65 bg-gradient-to-br from-amber-500/16 via-[#11161e] to-[#11161e]'
                  : wo.type === 'b-race'
                    ? 'border-sky-400/60 bg-gradient-to-br from-sky-500/14 via-[#11161e] to-[#11161e]'
                    : 'border-white/10 bg-[#11161e]';
              return (
                <button
                  key={`${wo.id}_${wo.date}`}
                  type="button"
                  onClick={() => openWorkout(selIdx, woIdx)}
                  className={`text-left w-full rounded-2xl border p-4 hover:border-white/25 active:scale-[0.99] transition ${cardBorder} ${
                    isDone ? 'opacity-85' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <WorkoutBadge type={wo.type} completed={isDone} />
                    <div className="text-[11px] font-bold text-slate-400 text-right tabular-nums">
                      <div>{wo.date.slice(5)} · {wo.day}</div>
                      {wo.priorityLabel ? (
                        <div className={wo.type === 'b-race' ? 'text-sky-300' : wo.type === 'race' ? 'text-amber-300' : 'text-emerald-400'}>
                          {wo.priorityLabel}
                        </div>
                      ) : null}
                    </div>
                  </div>
                  <div className="text-lg font-extrabold text-slate-50 leading-snug mb-3">
                    {wo.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-400">距離</div>
                      <strong className="text-slate-100">{wo.distKm} km</strong>
                    </div>
                    <div className="border-l border-white/10 pl-4">
                      <div className="text-[11px] text-slate-400">時間</div>
                      <strong className="text-slate-100">{fmtDur(wo.durationMin)}</strong>
                    </div>
                    <div className="border-l border-white/10 pl-4">
                      <div className="text-[11px] text-slate-400">目標配速</div>
                      <strong className="text-slate-100">{wo.pace || '--'}/km</strong>
                    </div>
                    {wo.realActivity ? (
                      <div className="border-l border-emerald-500/30 pl-4">
                        <div className="text-[11px] text-emerald-400">實跑紀錄</div>
                        <strong className="text-emerald-300">{wo.realActivity.distKm} km</strong>
                      </div>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-500">
            <button
              type="button"
              onClick={() => setOpenModal('preview')}
              className="inline-flex items-center gap-1.5 text-slate-400 hover:text-slate-200 font-semibold"
            >
              <TrendingUp className="w-3.5 h-3.5" /> 檢視完整 {state.weeks.length} 週課表總覽
            </button>
            <button
              type="button"
              onClick={openNewPlanWizard}
              className="inline-flex items-center gap-1.5 text-slate-400 hover:text-slate-200 font-semibold"
            >
              <RefreshCw className="w-3.5 h-3.5" /> 建立新賽事計畫
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
