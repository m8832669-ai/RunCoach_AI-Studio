import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Check, ChevronRight, CloudDownload, Trash2 } from 'lucide-react';
import type { IntensityLevel, RaceType, WeekTemplateRole, WorkoutItem } from '../../types';
import { useApp } from '../../context/AppContext';
import { WEEK_DAYS_MON } from '../../core/constants';
import { addDays, fmtDur, fmtWeekDateRange, todayStr } from '../../core/dates';
import { buildTrainingPlan, recomputeWeekLedgers } from '../../core/scheduler';
import { archiveCurrentPlan } from '../../services/storage';
import { buildTemplateFromRunDays, normalizeRunDaysState } from '../../core/reviews';
import { ModalShell, SecretInput, WorkoutBadge } from '../shared/Primitives';
import { WeekTemplateEditor } from '../shared/WeekTemplateEditor';

export function OnboardingModal() {
  const {
    state,
    onboardingMode,
    setOpenModal,
    mutateAndSave,
    updateSecretField,
    clearSecretField,
    pullFromCloud,
    showToast,
  } = useApp();

  const [step, setStep] = useState<1 | 2>(1);
  const [raceType, setRaceType] = useState<RaceType>(state.raceType || 'FM');
  const [raceName, setRaceName] = useState(state.raceName || '');
  const [raceDate, setRaceDate] = useState(state.raceDate || addDays(todayStr(), 112));
  const [intensity, setIntensity] = useState<IntensityLevel>(state.intensity || 'balanced');
  const [initMileage, setInitMileage] = useState(state.initMileage || '35');
  const [initLongRun, setInitLongRun] = useState(state.initLongRun || '12');
  const [template, setTemplate] = useState<WeekTemplateRole[]>(
    state.weekTemplate?.length === 7 ? [...state.weekTemplate] : buildTemplateFromRunDays(state.runDays)
  );
  const [errMsg, setErrMsg] = useState('');
  const [secretErrs, setSecretErrs] = useState<Record<string, string>>({});

  const isNewPlan = onboardingMode === 'newPlan';

  const handleSecretChange = (field: 'icuId' | 'icuKey' | 'geminiKey' | 'ghToken' | 'ghGistId', val: string) => {
    const res = updateSecretField(field, val);
    setSecretErrs((prev) => ({ ...prev, [field]: res.ok ? '' : res.msg || '格式不符' }));
  };

  const handleFinish = () => {
    if (!raceDate || raceDate <= todayStr()) {
      setErrMsg('目標賽事日期需晚於今日');
      setStep(1);
      return;
    }
    const next = JSON.parse(JSON.stringify(state)) as typeof state;
    if (isNewPlan && next.weeks.length) {
      archiveCurrentPlan(next, 'cancelled');
    }
    next.raceType = raceType;
    next.raceName = raceName.trim() || (raceType === 'HM' ? '半程馬拉松' : '全程馬拉松');
    next.raceDate = raceDate;
    next.intensity = intensity;
    next.initMileage = String(Math.max(10, Number(initMileage) || 35));
    next.initLongRun = String(Math.max(6, Number(initLongRun) || 12));
    next.weekTemplate = [...template];
    normalizeRunDaysState(next);
    next.restOverrideDates = [];
    next.lastSettledWeekKey = '';
    next.planCreatedAt = todayStr();
    next.weeks = buildTrainingPlan(next, { isFreshCreate: true });
    next.currentWeekIdx = 0;
    next.selectedWeekIdx = 0;
    next.onboardingDone = true;
    next.planDirty = false;
    mutateAndSave(next, { markCloudDirty: true });
    setOpenModal(null);
    showToast(`已建立 ${next.weeks.length} 週訓練計畫`);
  };

  return (
    <ModalShell
      title={isNewPlan ? '建立新賽事計畫' : '歡迎使用 RunCoach'}
      onClose={() => {
        if (state.weeks.length > 0 || isNewPlan) setOpenModal(null);
        else {
          mutateAndSave({ ...state, onboardingDone: true });
          setOpenModal(null);
        }
      }}
      maxWidthClass="max-w-xl"
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-xs font-bold">
          <div className={`flex-1 h-1.5 rounded-full ${step >= 1 ? 'bg-emerald-500' : 'bg-white/10'}`} />
          <div className={`flex-1 h-1.5 rounded-full ${step >= 2 ? 'bg-emerald-500' : 'bg-white/10'}`} />
        </div>

        {step === 1 ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3.5">
              <h3 className="text-base font-extrabold text-slate-50">第一步：賽事與跑量底子</h3>

              <div className="grid grid-cols-2 gap-2">
                {(['FM', 'HM'] as RaceType[]).map((rt) => (
                  <button
                    key={rt}
                    type="button"
                    onClick={() => setRaceType(rt)}
                    className={`h-11 rounded-xl border text-sm font-extrabold transition ${
                      raceType === rt
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-white/12 bg-[#171e29] text-slate-300'
                    }`}
                  >
                    {rt === 'FM' ? '全程馬拉松 (42.2K)' : '半程馬拉松 (21.1K)'}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="obRaceName" className="block text-xs font-semibold text-slate-400 mb-1">
                  賽事名稱
                </label>
                <input
                  id="obRaceName"
                  type="text"
                  value={raceName}
                  onChange={(e) => setRaceName(e.target.value)}
                  placeholder="例如：台北馬拉松"
                  className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="obRaceDate" className="block text-xs font-semibold text-slate-400 mb-1">
                    賽事日期
                  </label>
                  <input
                    id="obRaceDate"
                    type="date"
                    value={raceDate}
                    onChange={(e) => setRaceDate(e.target.value)}
                    className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="obIntensity" className="block text-xs font-semibold text-slate-400 mb-1">
                    訓練強度
                  </label>
                  <select
                    id="obIntensity"
                    value={intensity}
                    onChange={(e) => setIntensity(e.target.value as IntensityLevel)}
                    className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
                  >
                    <option value="steady">穩健 (Steady)</option>
                    <option value="balanced">均衡 (Balanced)</option>
                    <option value="intense">進階 (Intense)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="obMileage" className="block text-xs font-semibold text-slate-400 mb-1">
                    目前週跑量 (km)
                  </label>
                  <input
                    id="obMileage"
                    type="number"
                    min={10}
                    max={180}
                    value={initMileage}
                    onChange={(e) => setInitMileage(e.target.value)}
                    className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="obLongRun" className="block text-xs font-semibold text-slate-400 mb-1">
                    目前最長跑 (km)
                  </label>
                  <input
                    id="obLongRun"
                    type="number"
                    min={5}
                    max={40}
                    value={initLongRun}
                    onChange={(e) => setInitLongRun(e.target.value)}
                    className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
                  />
                </div>
              </div>

              {errMsg ? <p className="text-xs font-bold text-rose-300">{errMsg}</p> : null}
            </div>

            {!isNewPlan ? (
              <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
                <div className="text-sm font-extrabold text-slate-100">選填：連結外部金鑰（僅存於本機）</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <SecretInput
                    id="obIcuId"
                    label="Intervals.icu 帳號 ID"
                    value={state.icuId}
                    placeholder="例如 i123456"
                    error={secretErrs.icuId}
                    onChange={(v) => handleSecretChange('icuId', v)}
                    onClear={() => clearSecretField('icuId')}
                  />
                  <SecretInput
                    id="obIcuKey"
                    label="Intervals.icu API Key"
                    value={state.icuKey}
                    error={secretErrs.icuKey}
                    onChange={(v) => handleSecretChange('icuKey', v)}
                    onClear={() => clearSecretField('icuKey')}
                  />
                </div>
                <SecretInput
                  id="obGeminiKey"
                  label="Gemini API Key"
                  value={state.geminiKey}
                  error={secretErrs.geminiKey}
                  onChange={(v) => handleSecretChange('geminiKey', v)}
                  onClear={() => clearSecretField('geminiKey')}
                />
                <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-400">已有 Private Gist 雲端備份？</span>
                  <button
                    type="button"
                    onClick={() => void pullFromCloud(false)}
                    disabled={!state.ghToken || !state.ghGistId}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#171e29] border border-white/15 text-xs font-bold text-slate-200 disabled:opacity-40"
                  >
                    <CloudDownload className="w-3.5 h-3.5" /> 雲端還原
                  </button>
                </div>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => {
                if (!raceDate || raceDate <= todayStr()) {
                  setErrMsg('目標賽事日期需晚於今日');
                  return;
                }
                setErrMsg('');
                setStep(2);
              }}
              className="w-full h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-emerald-400"
            >
              下一步：設定每週排課模板 <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
              <h3 className="text-base font-extrabold text-slate-50">第二步：每週排課模板</h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                指定你的長跑日、主品質日與休跑日，排課引擎會自動守護 80/20 原則與恢復間隔。
              </p>
              <WeekTemplateEditor template={template} onChange={setTemplate} />
            </div>

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="flex-1 h-12 rounded-full bg-[#171e29] border border-white/15 text-slate-200 font-bold text-sm"
              >
                返回上一步
              </button>
              <button
                type="button"
                onClick={handleFinish}
                className="flex-[2] h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-emerald-400"
              >
                <Check className="w-4 h-4" /> 產生專屬訓練計畫
              </button>
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

export function ReorderModal() {
  const { state, setOpenModal, saveReorderedWeek, showToast } = useApp();
  const wIdx = Math.min(state.selectedWeekIdx, Math.max(0, state.weeks.length - 1));
  const wk = state.weeks?.[wIdx];

  const [slotMap, setSlotMap] = useState<Array<WorkoutItem | null>>(() => {
    const arr: Array<WorkoutItem | null> = [null, null, null, null, null, null, null];
    if (!wk) return arr;
    wk.workouts.forEach((wo) => {
      const idx = (WEEK_DAYS_MON as readonly string[]).indexOf(wo.day);
      const target = idx >= 0 ? idx : Math.max(0, arr.findIndex((x) => x === null));
      arr[target] = { ...wo };
    });
    return arr;
  });

  if (!wk) return null;

  const swap = (a: number, b: number) => {
    if (b < 0 || b > 6) return;
    setSlotMap((prev) => {
      const next = [...prev];
      const tmp = next[a];
      next[a] = next[b];
      next[b] = tmp;
      return next;
    });
  };

  const handleSave = () => {
    const reordered: WorkoutItem[] = [];
    slotMap.forEach((wo, dayIdx) => {
      if (!wo) return;
      reordered.push({
        ...wo,
        date: addDays(wk.startDate, dayIdx),
        day: WEEK_DAYS_MON[dayIdx],
      });
    });
    if (!reordered.length) {
      showToast('本週至少需保留一堂課表');
      return;
    }
    saveReorderedWeek(wIdx, reordered);
  };

  return (
    <ModalShell title={`調整第 ${wk.weekNum} 週順序`} onClose={() => setOpenModal(null)} maxWidthClass="max-w-lg">
      <div className="space-y-3">
        <p className="text-xs text-slate-400">使用上下按鈕將本週課表調換至適合的日子，儲存後會同步重算雙帳本。</p>
        <div className="space-y-2">
          {WEEK_DAYS_MON.map((dayLabel, idx) => {
            const wo = slotMap[idx];
            const dateStr = addDays(wk.startDate, idx).slice(5);
            return (
              <div key={dayLabel} className="flex items-center gap-2.5">
                <div className="w-14 shrink-0 text-center">
                  <div className="text-xs font-extrabold text-slate-200">{dayLabel}</div>
                  <div className="text-[10px] text-slate-500 tabular-nums">{dateStr}</div>
                </div>
                <div className="flex-1 rounded-xl border border-white/10 bg-[#171e29] px-3 py-2.5 flex items-center justify-between gap-2 min-h-[54px]">
                  {wo ? (
                    <div className="flex items-center gap-2.5 min-w-0">
                      <WorkoutBadge type={wo.type} completed={Boolean(wo.completed || wo.realActivity)} />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-100 truncate">{wo.title}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums">{wo.distKm} km · {fmtDur(wo.durationMin)}</div>
                      </div>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-500">休跑日</span>
                  )}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => swap(idx, idx - 1)}
                      aria-label={`${dayLabel}上移`}
                      className="w-8 h-8 rounded-lg bg-white/8 flex items-center justify-center text-slate-200 disabled:opacity-30"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === 6}
                      onClick={() => swap(idx, idx + 1)}
                      aria-label={`${dayLabel}下移`}
                      className="w-8 h-8 rounded-lg bg-white/8 flex items-center justify-center text-slate-200 disabled:opacity-30"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={handleSave}
          className="w-full h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm hover:bg-emerald-400 mt-2"
        >
          儲存本週順序
        </button>
      </div>
    </ModalShell>
  );
}

export function PreviewModal() {
  const { state, setOpenModal, selectWeek } = useApp();
  const maxKm = useMemo(() => Math.max(20, ...state.weeks.map((w) => w.plannedKm || 0)), [state.weeks]);

  return (
    <ModalShell title={`完整 ${state.weeks.length} 週總覽`} onClose={() => setOpenModal(null)} maxWidthClass="max-w-2xl">
      <div className="space-y-2.5">
        {state.weeks.map((w, idx) => {
          const pct = Math.min(100, Math.round((w.plannedKm / maxKm) * 100));
          return (
            <button
              key={w.weekNum}
              type="button"
              onClick={() => {
                selectWeek(idx);
                setOpenModal(null);
              }}
              className="w-full text-left rounded-xl border border-white/10 bg-[#11161e] hover:border-white/25 p-3 transition"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="text-xs font-extrabold text-slate-100">
                  W{w.weekNum} · {fmtWeekDateRange(w.startDate)}
                  <span className="ml-2 text-slate-400 font-semibold">{w.subtitle}</span>
                </div>
                <span className="text-xs font-bold text-emerald-300 tabular-nums shrink-0">{w.plannedKm} km</span>
              </div>
              <div className="h-2 rounded-full bg-white/8 overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    w.phaseKey === 'race'
                      ? 'bg-amber-400'
                      : w.isDeload
                        ? 'bg-sky-400'
                        : w.hasBRace
                          ? 'bg-violet-400'
                          : 'bg-emerald-500'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </button>
          );
        })}
      </div>
    </ModalShell>
  );
}

export function SingleWeekPreviewModal() {
  const { state, singlePreviewWeekIdx, setOpenModal, openWorkout } = useApp();
  const wk = state.weeks?.[singlePreviewWeekIdx];
  if (!wk) return null;

  return (
    <ModalShell
      title={`第 ${wk.weekNum} 週課表預覽`}
      onClose={() => setOpenModal(null)}
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-3">
        <div className="rounded-xl border border-white/10 bg-[#11161e] px-4 py-3 text-xs text-slate-300 flex flex-wrap justify-between gap-2 tabular-nums">
          <span>{fmtWeekDateRange(wk.startDate)} · {wk.subtitle}</span>
          <span>計畫 <strong className="text-emerald-300">{wk.plannedKm} km</strong> · {fmtDur(wk.plannedMin)}</span>
        </div>
        <div className="space-y-2">
          {wk.workouts.map((wo, woIdx) => (
            <button
              key={`${wo.id}_${wo.date}`}
              type="button"
              onClick={() => openWorkout(singlePreviewWeekIdx, woIdx)}
              className="w-full text-left rounded-xl border border-white/10 bg-[#171e29] p-3 flex items-center gap-3 hover:border-white/25"
            >
              <WorkoutBadge type={wo.type} completed={Boolean(wo.completed || wo.realActivity)} />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-bold text-slate-100 truncate">{wo.title}</div>
                <div className="text-xs text-slate-400 tabular-nums mt-0.5">
                  {wo.date.slice(5)} {wo.day} · {wo.distKm} km · {wo.pace}/km
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>
    </ModalShell>
  );
}

export function DeleteBRaceModal() {
  const { state, confirmCancelBRace, setOpenModal } = useApp();
  return (
    <ModalShell title="取消 B 級賽事" onClose={() => setOpenModal(null)} maxWidthClass="max-w-md">
      <div className="space-y-4">
        <div className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-4 text-sm text-slate-200 leading-relaxed">
          即將取消 <strong>{state.bRace || 'B 級賽事'}</strong>（{state.bRaceDate || '--'}）。請選擇如何處理後續週期課表：
        </div>
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => void confirmCancelBRace('rebuild')}
            className="w-full py-3.5 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm hover:bg-emerald-400"
          >
            取消並重算未來週期課表（推薦）
          </button>
          <button
            type="button"
            onClick={() => void confirmCancelBRace('keep')}
            className="w-full py-3.5 rounded-full bg-[#171e29] border border-white/15 text-slate-100 font-bold text-sm hover:bg-[#1f2836] inline-flex items-center justify-center gap-1.5"
          >
            <Trash2 className="w-4 h-4 text-rose-300" /> 僅移除賽事卡片，保留其他課表
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function PastPlanModal() {
  const { state, selectedPastPlanIdx, setOpenModal, openWorkout } = useApp();
  const plan = state.pastPlans?.[selectedPastPlanIdx];
  if (!plan) return null;

  return (
    <ModalShell title={plan.raceName || '歷史計畫'} onClose={() => setOpenModal(null)} maxWidthClass="max-w-2xl">
      <div className="space-y-3">
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 flex flex-wrap justify-between gap-2 text-xs text-slate-300 tabular-nums">
          <span>{plan.raceType} · {plan.raceDate} · Tier {plan.tier}</span>
          <span>完成 <strong className="text-emerald-300">{plan.doneCount}/{plan.totalCount}</strong> 堂</span>
        </div>
        <div className="space-y-2.5">
          {plan.weeks.map((wk, wIdx) => {
            recomputeWeekLedgers({ ...wk }, plan.raceType);
            return (
              <div key={wk.weekNum} className="rounded-xl border border-white/10 bg-[#11161e] p-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-200">
                  <span>W{wk.weekNum} · {fmtWeekDateRange(wk.startDate)}</span>
                  <span className="text-slate-400 tabular-nums">{wk.plannedKm} km</span>
                </div>
                <div className="space-y-1.5">
                  {wk.workouts.map((wo, woIdx) => (
                    <button
                      key={`${wo.id}_${woIdx}`}
                      type="button"
                      onClick={() => openWorkout(wIdx, woIdx, { planIdx: selectedPastPlanIdx, wIdx, woIdx })}
                      className="w-full text-left rounded-lg bg-[#171e29] px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-[#1f2836]"
                    >
                      <span className="text-slate-100 truncate">{wo.date.slice(5)} · {wo.title}</span>
                      <span className="text-slate-400 tabular-nums shrink-0">{wo.distKm} km</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </ModalShell>
  );
}
