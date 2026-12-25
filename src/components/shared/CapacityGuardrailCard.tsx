import React from 'react';
import { AlertCircle, CheckCircle2, Sparkles } from 'lucide-react';
import type { IntensityLevel, WeekTemplateRole } from '../../types';
import {
  EASY_PACE_PRESETS,
  type CapacityEvalResult,
  type EasyPacePresetKey,
} from '../../core/scheduler';
import { fmtPace } from '../../core/dates';

interface CapacityGuardrailCardProps {
  evalResult: CapacityEvalResult;
  easyPaceSec: number;
  hasRealPace: boolean;
  pacePresetKey: EasyPacePresetKey;
  onChangePacePreset: (key: EasyPacePresetKey) => void;
  intensity: IntensityLevel;
  onApplyMileage: (km: number) => void;
  onApplyLongRun: (km: number) => void;
  onApplyAddDay: (tpl: WeekTemplateRole[]) => void;
  onApplyIntensity?: (intensity: IntensityLevel) => void;
  selectId?: string;
}

export function CapacityGuardrailCard({
  evalResult,
  easyPaceSec,
  hasRealPace,
  pacePresetKey,
  onChangePacePreset,
  intensity,
  onApplyMileage,
  onApplyLongRun,
  onApplyAddDay,
  onApplyIntensity,
  selectId = 'pacePresetSelect',
}: CapacityGuardrailCardProps) {
  const hasOverCap = evalResult.blockers.some((b) => b.code === 'mileage_over_cap');
  const hasUnderMin = evalResult.blockers.some((b) => b.code === 'mileage_under_min');
  const hasLrIssue = evalResult.blockers.some(
    (b) => b.code === 'long_run_over_cap' || b.code === 'long_run_over_share' || b.code === 'long_run_under_min'
  );
  const canSuggestIntense = hasOverCap && intensity !== 'intense' && onApplyIntensity;

  return (
    <div className="space-y-2.5">
      {!hasRealPace ? (
        <div>
          <label htmlFor={selectId} className="block text-xs font-semibold text-slate-400 mb-1">
            平時輕鬆跑配速（選填，用來估算週量上限）
          </label>
          <select
            id={selectId}
            value={pacePresetKey}
            onChange={(e) => onChangePacePreset(e.target.value as EasyPacePresetKey)}
            className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-[13px] text-slate-100 focus:outline-none focus:border-emerald-500"
          >
            {EASY_PACE_PRESETS.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
          <div className="mt-1 text-[11px] text-slate-400 leading-relaxed">
            尚未同步 Intervals.icu，暫以 {fmtPace(easyPaceSec)}/km 估算上限；日後補填同步將自動依真實配速重算未來課表。
          </div>
        </div>
      ) : null}

      <div
        className={`rounded-xl border px-3 py-2.5 text-[12px] leading-relaxed ${
          evalResult.ok
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
            : 'border-rose-500/45 bg-rose-500/12 text-rose-100'
        }`}
      >
        <div className="flex items-start gap-2">
          {evalResult.ok ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="font-bold tabular-nums">
              {evalResult.ok ? '目前設定合理可排' : '超出目前安全排課上限（已暫停送出）'}
            </div>
            <div className={`text-[11.5px] tabular-nums ${evalResult.ok ? 'text-emerald-200/90' : 'text-rose-100/90'}`}>
              每週 {evalResult.daysCount} 天可排週量：{evalResult.minInitKm}–{evalResult.maxSafeInitKm} km · 最長單次建議 ≤{' '}
              {evalResult.maxSafeInitLr} km（恢復跑上限 {evalResult.recoveryCapMin} 分）
            </div>

            {!evalResult.ok ? (
              <ul className="space-y-1 text-[11.5px] text-rose-100">
                {evalResult.blockers.map((b) => (
                  <li key={b.code}>• {b.message}</li>
                ))}
              </ul>
            ) : evalResult.lowBaseGap ? (
              <div className="inline-flex items-center gap-1 text-[11px] text-amber-200">
                <Sparkles className="w-3 h-3 shrink-0" />
                進場跑量偏低，引擎將自動採用保守爬升斜率與 3 週減量保護。
              </div>
            ) : null}

            {!evalResult.ok ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {hasOverCap && evalResult.suggestedAddDayTemplate ? (
                  <button
                    type="button"
                    onClick={() => onApplyAddDay(evalResult.suggestedAddDayTemplate!)}
                    className="px-2.5 py-1.5 rounded-full bg-emerald-500 text-slate-950 text-[11px] font-extrabold active:scale-95 transition"
                  >
                    改為 {evalResult.daysCount + 1} 天有氧跑
                  </button>
                ) : null}
                {hasOverCap ? (
                  <button
                    type="button"
                    onClick={() => onApplyMileage(evalResult.maxSafeInitKm)}
                    className="px-2.5 py-1.5 rounded-full bg-white/12 border border-white/20 text-slate-100 text-[11px] font-bold active:scale-95 transition tabular-nums"
                  >
                    週量貼合 {evalResult.maxSafeInitKm} km
                  </button>
                ) : null}
                {hasUnderMin ? (
                  <button
                    type="button"
                    onClick={() => onApplyMileage(evalResult.minInitKm)}
                    className="px-2.5 py-1.5 rounded-full bg-white/12 border border-white/20 text-slate-100 text-[11px] font-bold active:scale-95 transition tabular-nums"
                  >
                    週量調至 {evalResult.minInitKm} km
                  </button>
                ) : null}
                {hasLrIssue ? (
                  <button
                    type="button"
                    onClick={() =>
                      onApplyLongRun(
                        evalResult.blockers.some((b) => b.code === 'long_run_under_min')
                          ? 6
                          : evalResult.maxSafeInitLr
                      )
                    }
                    className="px-2.5 py-1.5 rounded-full bg-white/12 border border-white/20 text-slate-100 text-[11px] font-bold active:scale-95 transition tabular-nums"
                  >
                    最長跑貼合{' '}
                    {evalResult.blockers.some((b) => b.code === 'long_run_under_min')
                      ? 6
                      : evalResult.maxSafeInitLr}{' '}
                    km
                  </button>
                ) : null}
                {canSuggestIntense ? (
                  <button
                    type="button"
                    onClick={() => onApplyIntensity('intense')}
                    className="px-2.5 py-1.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold active:scale-95 transition"
                  >
                    切至 Hard 強度
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
