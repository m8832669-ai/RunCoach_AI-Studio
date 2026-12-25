import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Play, RefreshCw } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  daysUntil,
  fmtDur,
  fmtSleep,
  fmtWeekDateRange,
  getNextSunday1800Countdown,
  todayStr,
} from '../../core/dates';
import { determineTier, getDerivedMarathonPaceAndDur, getTodayFreshSleep } from '../../core/runnerProfile';
import { ProgressRing, SparklineSVG, WorkoutBadge } from '../shared/Primitives';

function FlipUnit({ value, label }: { value: number; label: string }) {
  const digits = String(Math.max(0, Math.min(99, value))).padStart(2, '0').split('');
  return (
    <div className="flex flex-col items-center gap-[5px]">
      <div className="flex gap-[3px]">
        {digits.map((d, i) => (
          <div
            key={i}
            className="relative w-[30px] h-[42px] rounded-[7px] bg-[#222933] border border-white/10 flex items-center justify-center text-[22px] font-extrabold text-[#f3f6fb] tabular-nums shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_6px_rgba(0,0,0,0.35)] overflow-hidden before:content-[''] before:absolute before:inset-x-0 before:top-1/2 before:h-[1px] before:bg-black/45"
          >
            <span className="relative z-[1] leading-none">{d}</span>
          </div>
        ))}
      </div>
      <span className="text-[11px] font-semibold text-[#8b96a8] tracking-[0.2px]">{label}</span>
    </div>
  );
}

function NextWeekLockCard({ onPreview }: { onPreview: () => void }) {
  const [cd, setCd] = useState(() => getNextSunday1800Countdown());

  useEffect(() => {
    setCd(getNextSunday1800Countdown());
    const id = window.setInterval(() => {
      setCd(getNextSunday1800Countdown());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div
      data-testid="next-week-lock-card"
      className="bg-[linear-gradient(180deg,#151e24_0%,#11161e_100%)] border border-white/10 rounded-[22px] px-[18px] py-[28px] text-center mt-1.5"
    >
      <h3 className="text-[22px] font-black tracking-[0.3px] text-[#f3f6fb] mb-2">
        下週課表準備中
      </h3>
      <p className="text-[13px] text-[#8b96a8] leading-[1.55] max-w-[280px] mx-auto mb-5">
        每週日 18:00 依本週完成度與狀態更新目標完賽時間，並釋出下一週課表。
      </p>

      <div
        aria-label={`距離釋出剩餘 ${cd.days} 天 ${cd.hours} 時 ${cd.minutes} 分 ${cd.seconds} 秒`}
        className="flex items-start justify-center gap-[12px] mb-6"
      >
        <FlipUnit value={cd.days} label="天" />
        <FlipUnit value={cd.hours} label="時" />
        <FlipUnit value={cd.minutes} label="分" />
        <FlipUnit value={cd.seconds} label="秒" />
      </div>

      <button
        type="button"
        onClick={onPreview}
        className="w-full max-w-[280px] px-6 py-[13px] rounded-full bg-[#f43f5e] hover:bg-[#fb7185] text-white text-[15px] font-bold active:scale-[0.97] transition"
      >
        預覽未來週次
      </button>
    </div>
  );
}

export function RunTab() {
  const {
    state,
    selectWeek,
    openWorkout,
    openReview,
    openOnboardingModal,
    setOpenModal,
    openSingleWeekPreview,
    openNewPlanWizard,
  } = useApp();

  const [heroSlide, setHeroSlide] = useState<0 | 1 | 2>(0);
  const touchStartY = useRef<number | null>(null);
  const touchStartX = useRef<number | null>(null);
  const bodyTouchStartX = useRef<number | null>(null);
  const bodyTouchStartY = useRef<number | null>(null);
  const isScrubbingBlocks = useRef(false);
  const weekStripRef = useRef<HTMLDivElement | null>(null);
  const heroBlocksRef = useRef<HTMLDivElement | null>(null);

  const hasPlan = Boolean(state.weeks && state.weeks.length > 0);
  const mp = getDerivedMarathonPaceAndDur(state);
  const tier = determineTier(state.raceType, mp.durMin);
  const freshSleep = getTodayFreshSleep(state.wellness);
  const selIdx = Math.min(state.selectedWeekIdx, Math.max(0, state.weeks.length - 1));
  const curWk = hasPlan ? state.weeks[selIdx] : null;
  const isPastWeek = hasPlan && selIdx < state.currentWeekIdx;
  const isCurrentWeek = hasPlan && selIdx === state.currentWeekIdx;
  // Match Kotcha screenshot & original index_bb3c773e.html: lock next week and all future weeks behind countdown card
  const isFutureLocked = hasPlan && selIdx > (state.currentWeekIdx || 0);

  const daysToRace = state.raceDate ? daysUntil(state.raceDate, todayStr()) : null;
  const ctlSeries = (state.wellnessSeries || [])
    .slice(-28)
    .map((d) => d.ctl)
    .filter((v): v is number => v != null);

  // Sync active week chip horizontally without ever scrolling vertical ancestors or overflow-hidden carousel
  useEffect(() => {
    if (!hasPlan) return;
    const strip = weekStripRef.current;
    const chip = strip?.children?.[selIdx] as HTMLElement | undefined;
    if (strip && chip) {
      const targetLeft = chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2;
      strip.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
    }
    const blocks = heroBlocksRef.current;
    const block = blocks?.children?.[selIdx] as HTMLElement | undefined;
    if (blocks && block && blocks.scrollWidth > blocks.clientWidth) {
      const bLeft = block.offsetLeft - (blocks.clientWidth - block.offsetWidth) / 2;
      blocks.scrollTo({ left: Math.max(0, bLeft), behavior: 'smooth' });
    }
  }, [selIdx, hasPlan]);

  // Auto-advance hero carousel every 4.5s on active/past weeks (pauses on future week lock or reduced motion)
  useEffect(() => {
    if (typeof window === 'undefined' || isFutureLocked) return;
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq?.matches) return;
    const t = window.setInterval(() => {
      setHeroSlide((prev) => ((prev + 1) % 3) as 0 | 1 | 2);
    }, 4500);
    return () => window.clearInterval(t);
  }, [isFutureLocked]);

  const pickWeek = useCallback(
    (idx: number) => {
      setHeroSlide(0);
      selectWeek(idx);
    },
    [selectWeek]
  );

  const stepWeek = useCallback(
    (delta: number) => {
      if (!hasPlan) return;
      const next = Math.max(0, Math.min(state.weeks.length - 1, selIdx + delta));
      if (next !== selIdx) pickWeek(next);
    },
    [hasPlan, selIdx, pickWeek, state.weeks.length]
  );

  const handleHeroTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0]?.clientY ?? null;
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };
  const handleHeroTouchEnd = (e: React.TouchEvent) => {
    if (isScrubbingBlocks.current) return;
    if (touchStartY.current == null || touchStartX.current == null) return;
    const dy = (e.changedTouches[0]?.clientY ?? 0) - touchStartY.current;
    const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
    touchStartY.current = null;
    touchStartX.current = null;
    if (Math.abs(dy) >= Math.abs(dx) && Math.abs(dy) > 32) {
      setHeroSlide((prev) => {
        if (dy < 0) return Math.min(2, prev + 1) as 0 | 1 | 2;
        return Math.max(0, prev - 1) as 0 | 1 | 2;
      });
    } else if (heroSlide === 0 && Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 36) {
      stepWeek(dx < 0 ? 1 : -1);
    }
  };

  const selectBlockAtPoint = (clientX: number, clientY: number) => {
    const el = document.elementFromPoint(clientX, clientY)?.closest('[data-week-idx]') as HTMLElement | null;
    if (!el) return;
    const idx = Number(el.dataset.weekIdx);
    if (Number.isInteger(idx) && idx >= 0 && idx < state.weeks.length && idx !== selIdx) {
      pickWeek(idx);
    }
  };

  const handleBlocksPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    isScrubbingBlocks.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    selectBlockAtPoint(e.clientX, e.clientY);
  };
  const handleBlocksPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbingBlocks.current) return;
    selectBlockAtPoint(e.clientX, e.clientY);
  };
  const handleBlocksPointerEnd = () => {
    isScrubbingBlocks.current = false;
  };

  const handleBodyTouchStart = (e: React.TouchEvent) => {
    bodyTouchStartX.current = e.touches[0]?.clientX ?? null;
    bodyTouchStartY.current = e.touches[0]?.clientY ?? null;
  };
  const handleBodyTouchEnd = (e: React.TouchEvent) => {
    if (bodyTouchStartX.current == null || bodyTouchStartY.current == null) return;
    const dx = (e.changedTouches[0]?.clientX ?? 0) - bodyTouchStartX.current;
    const dy = (e.changedTouches[0]?.clientY ?? 0) - bodyTouchStartY.current;
    bodyTouchStartX.current = null;
    bodyTouchStartY.current = null;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      stepWeek(dx < 0 ? 1 : -1);
    }
  };

  const readinessLow = state.wellness.readiness != null && state.wellness.readiness < 55;
  const readinessCls =
    state.wellness.readiness == null
      ? 'text-[#8b96a8]'
      : state.wellness.readiness >= 75
        ? 'text-[#22c55e]'
        : state.wellness.readiness >= 55
          ? 'text-[#38bdf8]'
          : 'text-[#f59e0b]';
  const readinessLabel =
    state.wellness.readiness == null
      ? '等待同步數據'
      : state.wellness.readiness >= 75
        ? '狀態絕佳 · 適合品質課'
        : state.wellness.readiness >= 55
          ? '狀態良好 · 依計畫執行'
          : '建議減量 · 優先恢復';

  const maxWeekKm = hasPlan ? Math.max(20, ...state.weeks.map((x) => x.plannedKm || 0)) : 40;
  const denseBlocks = state.weeks.length > 16;

  return (
    <div className="animate-fade-in">
      {/* Vertical 3-Slide Hero Carousel (v15.3.2) */}
      <div
        className="relative bg-[#11161e] border border-white/8 rounded-[20px] overflow-hidden h-[132px] mb-[14px] select-none"
        onTouchStart={handleHeroTouchStart}
        onTouchEnd={handleHeroTouchEnd}
      >
        <div
          className="h-full transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ transform: `translateY(-${heroSlide * 132}px)` }}
        >
          {/* Slide 0: Race Countdown + Predicted Time + Week Blocks */}
          <div className="h-[132px] pt-[14px] pr-[34px] pb-[12px] pl-[16px] flex flex-col justify-between">
            <div className="flex justify-between items-start gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-[#8b96a8] tracking-[0.4px] truncate">
                  {hasPlan
                    ? state.raceName || (state.raceType === 'HM' ? '半程馬拉松目標' : '全程馬拉松目標')
                    : '尚未設定目標賽事'}
                </div>
                <div className="text-[24px] font-extrabold leading-[1.15] mt-[2px] text-[#f3f6fb] tabular-nums">
                  {daysToRace != null ? `D-${daysToRace}` : '--'}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-[11px] text-[#22c55e] font-semibold">
                  {hasPlan ? `預期完賽 · Tier ${tier}` : '尚未生成計畫'}
                </div>
                <div className="text-[24px] font-extrabold leading-[1.15] mt-[2px] text-[#f3f6fb] tabular-nums">
                  {hasPlan ? fmtDur(mp.durMin) : '--'}
                </div>
              </div>
            </div>

            {hasPlan ? (
              <div
                ref={heroBlocksRef}
                onPointerDown={handleBlocksPointerDown}
                onPointerMove={handleBlocksPointerMove}
                onPointerUp={handleBlocksPointerEnd}
                onPointerCancel={handleBlocksPointerEnd}
                onLostPointerCapture={handleBlocksPointerEnd}
                className={`grid items-end h-[38px] pt-1 touch-pan-y cursor-pointer ${denseBlocks ? 'gap-[2px]' : 'gap-[6px]'}`}
                style={{ gridTemplateColumns: `repeat(${Math.min(state.weeks.length, 28)}, minmax(0, 1fr))` }}
              >
                {state.weeks.slice(0, 28).map((w, idx) => {
                  const isSel = idx === selIdx;
                  const isCur = idx === state.currentWeekIdx;
                  const isBeforeSel = idx < selIdx;
                  const hPct = Math.max(28, Math.min(100, Math.round(((w.plannedKm || 0) / maxWeekKm) * 100)));
                  const blockCls = isSel
                    ? 'bg-[#22c55e] border-[#86efac] shadow-[0_0_14px_rgba(34,197,94,0.65)] scale-y-105'
                    : isBeforeSel
                      ? 'bg-[#e2e8f0] border-white/40'
                      : w.phaseKey === 'race'
                        ? 'bg-white/16 border-[rgba(234,179,8,0.85)]'
                        : w.hasBRace
                          ? 'bg-white/16 border-[rgba(56,189,248,0.85)]'
                          : 'bg-white/16 border-white/10';
                  return (
                    <button
                      key={w.weekNum}
                      type="button"
                      data-week-idx={idx}
                      aria-current={isSel ? 'true' : undefined}
                      onClick={() => pickWeek(idx)}
                      aria-label={`跳至第 ${w.weekNum} 週`}
                      style={{ height: `${hPct}%` }}
                      className={`relative rounded-[5px] border origin-bottom transition-all duration-150 ${blockCls}`}
                    >
                      {isCur && !isSel ? (
                        <span className="absolute -bottom-[4px] left-1/2 -translate-x-1/2 w-[5px] h-[5px] rounded-full bg-[#22c55e]" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="text-[11px] text-[#5d6778]">建立目標賽事後將顯示訓練週期進度條</div>
            )}
          </div>

          {/* Slide 1: Readiness Score + 4 Rings */}
          <div
            className={`h-[132px] pt-[14px] pr-[34px] pb-[12px] pl-[16px] flex items-center ${
              readinessLow
                ? 'bg-[linear-gradient(135deg,rgba(245,158,11,0.18)_0%,rgba(17,22,30,0.95)_68%)]'
                : ''
            }`}
          >
            <div className="grid grid-cols-[92px_1fr] gap-[10px] items-center w-full">
              <div>
                <div className="text-[11px] text-[#8b96a8] tracking-[0.4px]">訓練準備度</div>
                <div className={`text-[36px] font-extrabold leading-none mt-1 tabular-nums ${readinessCls}`}>
                  {state.wellness.readiness ?? '--'}
                </div>
                <div className="text-[11px] font-bold text-[#8b96a8] mt-1 truncate">{readinessLabel}</div>
              </div>
              <div className="grid grid-cols-2 gap-x-[10px] gap-y-[8px]">
                <div className="flex items-center gap-[7px]">
                  <ProgressRing value={state.wellness.rhr ? 100 - state.wellness.rhr : null} max={60} color="#f43f5e" size={28} />
                  <div className="leading-[1.15] min-w-0">
                    <small className="block text-[10px] text-[#8b96a8]">RHR</small>
                    <strong className="text-[12px] font-bold tabular-nums">{state.wellness.rhr ?? '--'}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-[7px]">
                  <ProgressRing value={state.wellness.hrv} max={90} color="#22c55e" size={28} />
                  <div className="leading-[1.15] min-w-0">
                    <small className="block text-[10px] text-[#8b96a8]">HRV</small>
                    <strong className="text-[12px] font-bold tabular-nums">{state.wellness.hrv ?? '--'}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-[7px]">
                  <ProgressRing value={freshSleep.sleepHrs} max={9} color="#38bdf8" size={28} />
                  <div className="leading-[1.15] min-w-0">
                    <small className="block text-[10px] text-[#8b96a8]">睡眠</small>
                    <strong className="text-[12px] font-bold tabular-nums">
                      {freshSleep.sleepHrs != null ? fmtSleep(freshSleep.sleepHrs) : '--'}
                    </strong>
                  </div>
                </div>
                <div className="flex items-center gap-[7px]">
                  <ProgressRing value={state.wellness.acwr} max={1.8} color="#f59e0b" size={28} />
                  <div className="leading-[1.15] min-w-0">
                    <small className="block text-[10px] text-[#8b96a8]">ACWR</small>
                    <strong className="text-[12px] font-bold tabular-nums">
                      {state.wellness.acwr != null ? state.wellness.acwr.toFixed(2) : '--'}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Slide 2: Long-term Load (CTL) + Sparkline */}
          <div className="h-[132px] pt-[14px] pr-[34px] pb-[12px] pl-[16px] flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] text-[#8b96a8] tracking-[0.4px]">長期負荷</div>
              <div className="text-[28px] font-extrabold leading-[1.15] mt-[2px] text-[#f3f6fb] tabular-nums">
                {state.wellness.ctl != null ? state.wellness.ctl.toFixed(1) : '--'}
              </div>
              <div className="text-[12px] font-bold text-[#8b96a8] mt-1 truncate">
                {state.wellness.ctlTrend || (ctlSeries.length ? '近 28 日體能趨勢' : '尚未匯入資料')}
              </div>
            </div>
            <div className="w-[172px] shrink-0">
              <SparklineSVG values={ctlSeries} color="#22c55e" width={172} height={74} />
            </div>
          </div>
        </div>

        {/* Right-side vertical dots */}
        <div className="absolute right-[11px] top-1/2 -translate-y-1/2 flex flex-col gap-[7px] z-[5]">
          {([0, 1, 2] as const).map((i) => (
            <button
              key={i}
              type="button"
              onClick={() => setHeroSlide(i)}
              aria-label={`切換輪播第 ${i + 1} 頁`}
              className={`w-[8px] rounded-full transition-all duration-200 ${
                heroSlide === i ? 'h-[18px] bg-white' : 'h-[8px] bg-white/28 hover:bg-white/50'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Empty state if no plan yet */}
      {!hasPlan ? (
        <div className="bg-[#11161e] border border-dashed border-white/16 rounded-[20px] px-[18px] py-[28px] text-center text-[#8b96a8] my-3">
          <img
            src="./assets/aistudio/Icon_60a4b231.JPEG"
            alt="RunCoach"
            className="w-14 h-14 rounded-2xl mx-auto mb-3 border border-white/16 object-cover"
          />
          <h3 className="text-[18px] font-extrabold text-[#f3f6fb] mb-2">建立你的個人化訓練計畫</h3>
          <p className="text-[13px] leading-[1.55] mb-4">
            先完成兩步設定（比賽目標、跑量底子與每週排程），系統將依你的心率與配速區間產生專屬週期課表。
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={openOnboardingModal}
              className="px-5 py-[11px] rounded-full bg-[#22c55e] text-[#052e16] font-bold text-[14px] active:scale-[0.97] transition"
            >
              開始設定課表
            </button>
            <button
              type="button"
              onClick={() => setOpenModal('meSettings')}
              className="px-4 py-[11px] rounded-full bg-[#171e29] border border-white/16 text-[#f3f6fb] font-bold text-[14px] active:scale-[0.97] transition"
            >
              連接 Intervals.icu
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Week Chip Strip (My week / date range) */}
          <div
            ref={weekStripRef}
            className="flex gap-2 overflow-x-auto no-scrollbar px-[2px] pt-1 pb-3"
          >
            {state.weeks.map((w, idx) => {
              const isSel = idx === selIdx;
              const isCur = idx === state.currentWeekIdx;
              const isDone = idx < state.currentWeekIdx;
              const isFutureChip = idx > state.currentWeekIdx;
              const shortRange = fmtWeekDateRange(w.startDate);
              return (
                <button
                  key={w.weekNum}
                  type="button"
                  onClick={() => pickWeek(idx)}
                  aria-current={isSel ? 'true' : undefined}
                  className={`flex-none px-[14px] py-[9px] rounded-[14px] inline-flex items-center gap-[6px] border text-[13px] font-bold whitespace-nowrap transition ${
                    isSel
                      ? w.phaseKey === 'race'
                        ? 'bg-[#171e29] border-[rgba(234,179,8,0.7)] text-white shadow-[0_0_0_1px_rgba(234,179,8,0.2)]'
                        : 'bg-[#171e29] border-white/25 text-white shadow-[0_0_0_1px_rgba(255,255,255,0.08)]'
                      : isFutureChip
                        ? 'bg-[#11161e] border-white/8 text-[#8b96a8]/80 hover:text-white/90'
                        : 'bg-[#11161e] border-white/8 text-[#8b96a8] hover:text-white/90'
                  }`}
                >
                  {isDone ? (
                    <span className="text-[12px] leading-none text-[#22c55e]">✓</span>
                  ) : isCur ? (
                    <span className="w-[12px] h-[12px] rounded-full border-[2px] border-[#22c55e] border-r-transparent inline-block shrink-0" />
                  ) : (
                    <span className="w-[11px] h-[11px] rounded-full border border-white/25 inline-block shrink-0" />
                  )}
                  <span>{isCur ? 'My week' : shortRange}</span>
                </button>
              );
            })}
          </div>

          {/* Settlement Banner */}
          {state.lastSettlementLog ? (
            <div className="bg-[rgba(34,197,94,0.14)] border border-[rgba(34,197,94,0.55)] rounded-[12px] px-3 py-[9px] text-[12px] text-[#f3f6fb] mb-3 leading-[1.5]">
              <strong className="text-[#22c55e] mr-1.5">週結算校準</strong>
              {state.lastSettlementLog}
            </div>
          ) : null}

          {/* Plan Capacity Warning Banner (60km cap / residual W1 explanation) */}
          {state.planCapacityWarning ? (
            <div className="bg-[rgba(245,158,11,0.14)] border border-[rgba(245,158,11,0.45)] rounded-[14px] px-3 py-[10px] text-[12px] text-[#fcd34d] mb-3 leading-[1.5]">
              {state.planCapacityWarning}
            </div>
          ) : null}

          {curWk ? (
            <div onTouchStart={handleBodyTouchStart} onTouchEnd={handleBodyTouchEnd}>
              {/* Week Header */}
              <div className="flex items-center justify-between mx-[2px] mt-1 mb-3 gap-2">
                <div className="min-w-0">
                  <h2 className="text-[18px] font-extrabold leading-[1.28] text-[#f3f6fb]">
                    {(() => {
                      const raw = curWk.subtitle || `第 ${curWk.weekNum} 週`;
                      const sepIdx = raw.indexOf(' · ');
                      if (sepIdx === -1) return raw;
                      return (
                        <>
                          <span>{raw.slice(0, sepIdx)}</span>
                          <span className="text-[#8b96a8] font-bold text-[15px] whitespace-nowrap">
                            {' · '}
                            {raw.slice(sepIdx + 3)}
                          </span>
                        </>
                      );
                    })()}
                  </h2>
                  <div className="text-[12px] text-[#8b96a8] mt-[3px] flex flex-wrap items-center gap-[6px] tabular-nums">
                    {isPastWeek ? (
                      <span className="w-[13px] h-[13px] rounded-full bg-white/16 inline-flex items-center justify-center text-[9px] text-white">
                        ✓
                      </span>
                    ) : (
                      <span className="w-[7px] h-[7px] rounded-full bg-[#38bdf8] inline-block" />
                    )}
                    <span>
                      W{curWk.weekNum}: {fmtDur(curWk.plannedMin)} – 計畫 {curWk.plannedKm} km
                    </span>
                    {curWk.actualKm > 0 ? (
                      <span className="text-[#22c55e] font-bold">· 實跑 {curWk.actualKm} km</span>
                    ) : null}
                  </div>
                </div>

                {isPastWeek ? (
                  <button
                    type="button"
                    onClick={() => openReview('weekly', curWk.startDate)}
                    className="inline-flex items-center gap-1 px-3 py-[7px] rounded-full bg-[#171e29] border border-white/16 text-[12px] font-bold text-[#f3f6fb] whitespace-nowrap shrink-0 active:scale-95 transition"
                  >
                    <Play className="w-3 h-3 fill-current" /> 週回顧
                  </button>
                ) : isCurrentWeek ? (
                  <button
                    type="button"
                    onClick={() => setOpenModal('reorder')}
                    className="inline-flex items-center gap-1 px-3 py-[7px] rounded-full bg-[#171e29] border border-white/16 text-[12px] font-bold text-[#f3f6fb] whitespace-nowrap shrink-0 active:scale-95 transition"
                  >
                    <ArrowUpDown className="w-3 h-3" /> 調換課表
                  </button>
                ) : null}
              </div>

              {/* Mixed Freeze Banner */}
              {curWk.hasMixedFreeze && !isFutureLocked ? (
                <div className="bg-[rgba(56,189,248,0.10)] border border-[rgba(56,189,248,0.32)] rounded-[12px] px-3 py-2 text-[11.5px] text-[#7dd3fc] -mt-1 mb-3 leading-[1.45]">
                  本週部分課表已凍結（已完成／實跑紀錄不會覆寫），其餘未來課表已依最新設定重算。
                </div>
              ) : null}

              {/* Future Week Lock Card or Workout List */}
              {isFutureLocked ? (
                <NextWeekLockCard onPreview={() => setOpenModal('preview')} />
              ) : (
                <div className="space-y-3">
                  {curWk.workouts.map((wo, woIdx) => {
                    const isDone = Boolean(wo.completed || wo.realActivity);
                    const isFeatured = Boolean(wo.featured && !isDone);
                    const cardCls = isFeatured
                      ? 'border-[1.5px] border-[rgba(34,197,94,0.55)] bg-[linear-gradient(135deg,rgba(16,185,129,0.22)_0%,rgba(17,22,30,0.96)_72%)]'
                      : wo.type === 'race'
                        ? 'border-[1.5px] border-[rgba(234,179,8,0.65)] bg-[linear-gradient(135deg,rgba(234,179,8,0.16)_0%,rgba(17,22,30,0.96)_70%)]'
                        : wo.type === 'b-race'
                          ? 'border-[1.5px] border-[rgba(56,189,248,0.65)] bg-[linear-gradient(135deg,rgba(56,189,248,0.14)_0%,rgba(17,22,30,0.96)_70%)]'
                          : isDone
                            ? 'border border-white/8 bg-[linear-gradient(135deg,rgba(30,41,59,0.55)_0%,rgba(17,22,30,0.96)_75%)]'
                            : 'border border-white/8 bg-[#11161e]';

                    return (
                      <button
                        key={`${wo.id}_${wo.date}`}
                        type="button"
                        onClick={() => openWorkout(selIdx, woIdx)}
                        className={`relative block text-left w-full rounded-[20px] p-4 overflow-hidden active:scale-[0.985] transition ${cardCls}`}
                      >
                        <div className="mb-3">
                          <WorkoutBadge type={wo.type} completed={isDone} raceType={state.raceType} />
                        </div>

                        <div className="flex items-center gap-[7px] text-[11px] font-bold tabular-nums">
                          <span className="text-[#8b96a8]">
                            {wo.date.slice(5)} · {wo.day}
                          </span>
                          {wo.priorityLabel ? (
                            <span className={wo.type === 'b-race' ? 'text-[#38bdf8]' : wo.type === 'race' ? 'text-[#eab308]' : 'text-[#22c55e]'}>
                              {wo.priorityLabel}
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-[5px] mb-3">
                          <span
                            className={`text-[19px] font-extrabold leading-[1.25] inline-block ${
                              isFeatured ? 'bg-white/95 text-[#07090d] px-2 py-[2px] rounded-[6px]' : 'text-[#f3f6fb]'
                            }`}
                          >
                            {wo.title}
                          </span>
                        </div>

                        <div className="flex gap-[18px] tabular-nums">
                          <div>
                            <small className="block text-[11px] text-[#8b96a8]">時長</small>
                            <strong className="text-[15px] font-bold text-[#f3f6fb]">{fmtDur(wo.durationMin)}</strong>
                          </div>
                          <div className="border-l border-white/16 pl-[10px]">
                            <small className="block text-[11px] text-[#8b96a8]">距離</small>
                            <strong className="text-[15px] font-bold text-[#f3f6fb]">{wo.distKm} km</strong>
                          </div>
                          <div className="border-l border-white/16 pl-[10px]">
                            <small className="block text-[11px] text-[#8b96a8]">目標配速</small>
                            <strong className="text-[15px] font-bold text-[#f3f6fb]">{wo.pace || '--'}/km</strong>
                          </div>
                        </div>

                        {wo.realActivity ? (
                          <div className="inline-flex items-center gap-1 mt-[10px] px-[10px] py-1 rounded-full bg-[rgba(34,197,94,0.14)] text-[#86efac] text-[11px] font-bold tabular-nums">
                            ✓ 已連結實跑 {wo.realActivity.distKm} km
                          </div>
                        ) : wo.completed ? (
                          <div className="inline-flex items-center gap-1 mt-[10px] px-[10px] py-1 rounded-full bg-[rgba(245,158,11,0.16)] text-[#fcd34d] text-[11px] font-bold">
                            手動完成（待連結活動）
                          </div>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Bottom subtle utility row */}
              <div className="flex items-center justify-between gap-2 pt-4 px-1 text-[12px] text-[#8b96a8]">
                {!isFutureLocked ? (
                  <button
                    type="button"
                    onClick={() => openSingleWeekPreview(selIdx)}
                    className="hover:text-white transition font-semibold"
                  >
                    預覽本週明細
                  </button>
                ) : (
                  <span className="text-[11px] text-[#5d6778]">週日 18:00 自動結算釋出</span>
                )}
                <div className="flex items-center gap-3">
                  {isCurrentWeek ? (
                    <button
                      type="button"
                      onClick={() => openReview('weekly', curWk.startDate)}
                      className="hover:text-white transition font-semibold"
                    >
                      週回顧
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setOpenModal('preview')}
                    className="hover:text-white transition font-semibold"
                  >
                    完整 {state.weeks.length} 週總覽
                  </button>
                  <button
                    type="button"
                    onClick={openNewPlanWizard}
                    className="inline-flex items-center gap-1 hover:text-white transition font-semibold"
                  >
                    <RefreshCw className="w-3 h-3" /> 新計畫
                  </button>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
