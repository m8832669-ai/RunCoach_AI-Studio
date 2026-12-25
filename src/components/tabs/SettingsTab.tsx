import React, { useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { fmtDur } from '../../core/dates';
import { determineTier, getDerivedMarathonPaceAndDur, getPlanPaceSet } from '../../core/runnerProfile';
import {
  applyEasyPacePreset,
  evaluatePlanCapacity,
  hasRealPaceData,
  inferEasyPacePresetKey,
} from '../../core/scheduler';
import { WeekTemplateEditor } from '../shared/WeekTemplateEditor';
import { WorkoutBadge } from '../shared/Primitives';
import { CapacityGuardrailCard } from '../shared/CapacityGuardrailCard';
import type { IntensityLevel, RaceType } from '../../types';

export function SettingsTab() {
  const {
    state,
    updateState,
    updateWeekTemplate,
    rebuildPlanFromSettings,
    clearBRaceFromPlan,
    openNewPlanWizard,
    setOpenModal,
    showToast,
  } = useApp();

  const mp = getDerivedMarathonPaceAndDur(state);
  const tier = determineTier(state.raceType, mp.durMin);
  const hasPlan = Boolean(state.weeks && state.weeks.length > 0);
  const hasRealPace = hasRealPaceData(state.paces);
  const previewPaces = useMemo(() => getPlanPaceSet(state), [state]);
  const pacePresetKey = inferEasyPacePresetKey(state.paces);
  const capacityEval = useMemo(
    () =>
      evaluatePlanCapacity({
        raceType: state.raceType,
        intensity: state.intensity,
        weekTemplate: state.weekTemplate,
        initMileage: Math.max(0, Number(state.initMileage) || 0),
        initLongRun: Math.max(0, Number(state.initLongRun) || 0),
        paces: previewPaces,
        hasRealPace,
      }),
    [state.raceType, state.intensity, state.weekTemplate, state.initMileage, state.initLongRun, previewPaces, hasRealPace]
  );

  return (
    <div className="animate-fade-in">
      <h1 className="text-[26px] font-black mx-[2px] mt-1 mb-[2px]">計畫</h1>
      <div className="text-[13px] text-[#8b96a8] mx-[2px] mb-3">
        調整目標賽事、難度與每週排程，系統將即時重算未來課表
      </div>

      {/* Auto-rebuild explanation banner after late Intervals.icu sync */}
      {state.paceSyncNotice ? (
        <div className="bg-[rgba(56,189,248,0.14)] border border-[rgba(56,189,248,0.45)] rounded-[14px] px-3 py-[10px] text-[12px] text-[#bae6fd] mb-3 leading-[1.5] flex items-start justify-between gap-2">
          <span>{state.paceSyncNotice}</span>
          <button
            type="button"
            onClick={() => updateState((d) => { d.paceSyncNotice = ''; })}
            className="text-[11px] font-extrabold text-[#7dd3fc] shrink-0 whitespace-nowrap"
          >
            知道了
          </button>
        </div>
      ) : null}

      {/* Plan Capacity Warning Banner (60km cap / residual W1 explanation) */}
      {state.planCapacityWarning ? (
        <div className="bg-[rgba(245,158,11,0.14)] border border-[rgba(245,158,11,0.45)] rounded-[14px] px-3 py-[10px] text-[12px] text-[#fcd34d] mb-3 leading-[1.5]">
          {state.planCapacityWarning}
        </div>
      ) : null}

      {/* Prediction Card */}
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3">
        <div className="flex items-center justify-between gap-2.5 mb-3">
          <div className="min-w-0">
            <div className="text-[22px] font-black text-[#f3f6fb] tabular-nums">
              {hasPlan ? `預測 ${fmtDur(mp.durMin)}` : '尚未設定目標'}
            </div>
            <div className="text-[12px] text-[#8b96a8] font-bold mt-[2px]">
              {hasPlan
                ? `配速 ${mp.pace}/km · 預估進步 +${mp.gainPct}%`
                : '設定比賽日期後即可推算完賽時間'}
            </div>
          </div>
          <WorkoutBadge type="race" raceType={state.raceType} size="lg" />
        </div>
        <button
          type="button"
          onClick={() => setOpenModal('preview')}
          disabled={!hasPlan}
          className="w-full py-[11px] px-[14px] rounded-full bg-[#171e29] border border-white/16 text-[#f3f6fb] text-[14px] font-bold disabled:opacity-40 active:scale-[0.98] transition"
        >
          查看完整計畫
        </button>
      </div>

      {/* Target Race */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">目標賽事</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3 space-y-3">
        <div className="grid grid-cols-2 gap-[10px]">
          <div>
            <label htmlFor="set-raceType" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">主賽事距離</label>
            <select
              id="set-raceType"
              value={state.raceType}
              onChange={(e) => updateState((d) => { d.raceType = e.target.value as RaceType; d.planDirty = true; })}
              className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-2.5 pr-6 text-[13px] text-[#f3f6fb] focus:outline-none focus:border-[#22c55e]"
            >
              <option value="FM">全馬 (42.2 km)</option>
              <option value="HM">半馬 (21.1 km)</option>
            </select>
          </div>
          <div>
            <label htmlFor="set-raceDate" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">比賽日期</label>
            <input
              id="set-raceDate"
              type="date"
              value={state.raceDate}
              onChange={(e) => updateState((d) => { d.raceDate = e.target.value; d.planDirty = true; })}
              className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] tabular-nums focus:outline-none focus:border-[#22c55e]"
            />
          </div>
        </div>
        <div>
          <label htmlFor="set-raceName" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">主要賽事名稱</label>
          <input
            id="set-raceName"
            value={state.raceName}
            placeholder="例如：2027 高雄富邦馬拉松"
            onChange={(e) => updateState((d) => { d.raceName = e.target.value; d.planDirty = true; })}
            className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] focus:outline-none focus:border-[#22c55e]"
          />
        </div>
      </div>

      {/* Volume & Intensity */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">訓練量與難度</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3 space-y-3">
        <div>
          <label htmlFor="set-intensity" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">訓練難度</label>
          <select
            id="set-intensity"
            value={state.intensity}
            onChange={(e) => updateState((d) => { d.intensity = e.target.value as IntensityLevel; d.planDirty = true; })}
            className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] focus:outline-none focus:border-[#22c55e]"
          >
            <option value="steady">Easy</option>
            <option value="balanced">Normal</option>
            <option value="intense">Hard</option>
          </select>
        </div>
        <div className="grid grid-cols-2 gap-[10px]">
          <div>
            <label htmlFor="set-initKm" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">起始週跑量 (km)</label>
            <input
              id="set-initKm"
              type="number"
              inputMode="decimal"
              value={state.initMileage}
              placeholder="可自動抓近週均量"
              onChange={(e) => updateState((d) => { d.initMileage = e.target.value; d.planDirty = true; })}
              className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] tabular-nums focus:outline-none focus:border-[#22c55e]"
            />
          </div>
          <div>
            <label htmlFor="set-initLr" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">目前單次最長跑量 (km)</label>
            <input
              id="set-initLr"
              type="number"
              inputMode="decimal"
              value={state.initLongRun}
              placeholder="例如：18"
              onChange={(e) => updateState((d) => { d.initLongRun = e.target.value; d.planDirty = true; })}
              className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] tabular-nums focus:outline-none focus:border-[#22c55e]"
            />
          </div>
        </div>
        {hasPlan || state.initMileage ? (
          <CapacityGuardrailCard
            evalResult={capacityEval}
            easyPaceSec={previewPaces.easySec}
            hasRealPace={hasRealPace}
            pacePresetKey={pacePresetKey}
            onChangePacePreset={(key) =>
              updateState((d) => {
                d.paces = applyEasyPacePreset(key);
                d.planDirty = true;
              })
            }
            intensity={state.intensity}
            onApplyMileage={(km) => updateState((d) => { d.initMileage = String(km); d.planDirty = true; })}
            onApplyLongRun={(km) => updateState((d) => { d.initLongRun = String(km); d.planDirty = true; })}
            onApplyAddDay={(tpl) => updateWeekTemplate(tpl)}
            onApplyIntensity={(lvl) => updateState((d) => { d.intensity = lvl; d.planDirty = true; })}
            selectId="set-pacePreset"
          />
        ) : null}
        <div className="inline-flex items-center gap-[6px] px-[11px] py-[5px] rounded-full bg-[rgba(34,197,94,0.14)] border border-[rgba(34,197,94,0.35)] text-[#22c55e] text-[11.5px] font-extrabold">
          自動選課引擎 · Tier {tier}
        </div>
      </div>

      {/* Weekly Schedule Template */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">每週排程</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3">
        <WeekTemplateEditor
          template={state.weekTemplate}
          onChange={updateWeekTemplate}
          raceType={state.raceType}
          intensity={state.intensity}
        />
      </div>

      {/* B-Race Optional */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">B 級賽事（選填）</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3 space-y-3">
        <div>
          <label htmlFor="set-bRace" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">B 級賽事名稱</label>
          <input
            id="set-bRace"
            value={state.bRace}
            placeholder="例如：2027 台南古都半馬"
            onChange={(e) => updateState((d) => { d.bRace = e.target.value; d.planDirty = true; })}
            className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] focus:outline-none focus:border-[#22c55e]"
          />
        </div>
        <div className="grid grid-cols-2 gap-[10px]">
          <div>
            <label htmlFor="set-bRaceDate" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">B 級賽事日期</label>
            <input
              id="set-bRaceDate"
              type="date"
              value={state.bRaceDate}
              onChange={(e) => updateState((d) => { d.bRaceDate = e.target.value; d.planDirty = true; })}
              className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] tabular-nums focus:outline-none focus:border-[#22c55e]"
            />
          </div>
          <div>
            <label htmlFor="set-bRaceDist" className="block text-[12px] text-[#8b96a8] mb-[5px] font-semibold">距離</label>
            <select
              id="set-bRaceDist"
              value={state.bRaceDist}
              onChange={(e) => updateState((d) => { d.bRaceDist = e.target.value; d.planDirty = true; })}
              className="w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 text-[14px] text-[#f3f6fb] focus:outline-none focus:border-[#22c55e]"
            >
              <option value="21.1">半程馬拉松 (21.1 km)</option>
              <option value="42.2">全程馬拉松 (42.2 km)</option>
              <option value="10">10 公里 (10 km)</option>
            </select>
          </div>
        </div>
        {state.bRaceDate ? (
          <button
            type="button"
            onClick={clearBRaceFromPlan}
            className="w-full py-2 px-3 rounded-full bg-[rgba(244,63,94,0.14)] border border-[rgba(244,63,94,0.35)] text-[#fda4af] text-[12px] font-bold"
          >
            清除 B 級賽事並還原該週課表
          </button>
        ) : null}
      </div>

      {/* Start New Season */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">開啟新賽季</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3 space-y-2.5">
        <button
          type="button"
          onClick={openNewPlanWizard}
          className="w-full py-[11px] px-[14px] rounded-full bg-[#f43f5e] text-white text-[14px] font-bold active:scale-[0.98] transition"
        >
          開啟新計畫
        </button>
        {(state.aiStylePrefs.tags.length > 0 || state.aiStylePrefs.notes.length > 0) ? (
          <button
            type="button"
            onClick={() => {
              updateState((d) => { d.aiStylePrefs = { tags: [], notes: [] }; });
              showToast('已重置 AI 風格偏好');
            }}
            className="w-full py-[9px] px-[14px] rounded-full bg-[#171e29] border border-white/16 text-[#8b96a8] text-[12px] font-bold"
          >
            重置 AI 語氣偏好
          </button>
        ) : null}
      </div>

      {/* Sticky Dirty Float Bar (v15.3.2) */}
      {state.planDirty ? (
        <div
          className={`sticky bottom-[calc(82px+env(safe-area-inset-bottom,0px))] z-[55] bg-[rgba(20,25,34,0.96)] backdrop-blur-[14px] border rounded-[16px] px-3 py-[10px] mt-3 flex items-center justify-between gap-[10px] shadow-[0_12px_30px_rgba(0,0,0,0.6)] ${
            capacityEval.ok ? 'border-[rgba(245,158,11,0.6)]' : 'border-[rgba(244,63,94,0.6)]'
          }`}
        >
          <span className={`text-[12px] font-bold ${capacityEval.ok ? 'text-[#fde68a]' : 'text-[#fda4af]'}`}>
            {capacityEval.ok ? '排課設定已變更，請套用重算' : '設定超出安全上限，請先修正再套用'}
          </span>
          <button
            type="button"
            disabled={!capacityEval.ok}
            onClick={() => rebuildPlanFromSettings(false)}
            className="px-4 py-2 rounded-full bg-[#22c55e] text-[#052e16] text-[12px] font-extrabold whitespace-nowrap shrink-0 active:scale-95 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            套用並重算
          </button>
        </div>
      ) : null}
    </div>
  );
}
