import React from 'react';
import { CloudUpload, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { RUN_HOURS } from '../../core/constants';
import { WeekTemplateEditor } from '../shared/WeekTemplateEditor';
import type { IntensityLevel, RaceType } from '../../types';

export function SettingsTab() {
  const {
    state,
    updateState,
    updateWeekTemplate,
    rebuildPlanFromSettings,
    openNewPlanWizard,
    setOpenModal,
    showToast,
  } = useApp();

  return (
    <div className="space-y-4 animate-fade-in">
      {state.planDirty ? (
        <div className="rounded-xl border border-amber-400/45 bg-amber-500/12 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-bold text-amber-200">排課設定已變更，點擊重算以更新未來課表（已完成卡片會凍結保留）。</span>
          <button
            type="button"
            onClick={() => rebuildPlanFromSettings(false)}
            className="px-4 py-1.5 rounded-full bg-amber-400 text-slate-950 text-xs font-extrabold hover:bg-amber-300"
          >
            套用並重算
          </button>
        </div>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Race target & intensity */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-100">目標賽事與訓練強度</h3>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="set-raceType" className="block text-xs text-slate-400 mb-1 font-semibold">賽事距離</label>
              <select
                id="set-raceType"
                value={state.raceType}
                onChange={(e) => updateState((d) => { d.raceType = e.target.value as RaceType; d.planDirty = true; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
              >
                <option value="FM">全程馬拉松 (42.2k)</option>
                <option value="HM">半程馬拉松 (21.1k)</option>
              </select>
            </div>
            <div>
              <label htmlFor="set-intensity" className="block text-xs text-slate-400 mb-1 font-semibold">訓練強度</label>
              <select
                id="set-intensity"
                value={state.intensity}
                onChange={(e) => updateState((d) => { d.intensity = e.target.value as IntensityLevel; d.planDirty = true; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
              >
                <option value="steady">Easy（穩健保守）</option>
                <option value="balanced">Normal（標準均衡）</option>
                <option value="intense">Hard（積極進階）</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="set-raceName" className="block text-xs text-slate-400 mb-1 font-semibold">賽事名稱</label>
              <input
                id="set-raceName"
                value={state.raceName}
                placeholder="例如：台北馬拉松"
                onChange={(e) => updateState((d) => { d.raceName = e.target.value; d.planDirty = true; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="set-raceDate" className="block text-xs text-slate-400 mb-1 font-semibold">比賽日期</label>
              <input
                id="set-raceDate"
                type="date"
                value={state.raceDate}
                onChange={(e) => updateState((d) => { d.raceDate = e.target.value; d.planDirty = true; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="set-initKm" className="block text-xs text-slate-400 mb-1 font-semibold">起始週跑量 (km)</label>
              <input
                id="set-initKm"
                type="number"
                value={state.initMileage}
                placeholder="35"
                onChange={(e) => updateState((d) => { d.initMileage = e.target.value; d.planDirty = true; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="set-initLr" className="block text-xs text-slate-400 mb-1 font-semibold">起始長跑 (km)</label>
              <input
                id="set-initLr"
                type="number"
                value={state.initLongRun}
                placeholder="14"
                onChange={(e) => updateState((d) => { d.initLongRun = e.target.value; d.planDirty = true; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
              />
            </div>
          </div>

          <div className="pt-2 border-t border-white/8 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-300">B 級賽事（以賽代練）</span>
              {state.bRaceDate ? (
                <button
                  type="button"
                  onClick={() => setOpenModal('deleteBRace')}
                  className="text-xs font-bold text-rose-300 flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" /> 移除 B 賽
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                aria-label="B 級賽事名稱"
                value={state.bRace}
                placeholder="名稱"
                onChange={(e) => updateState((d) => { d.bRace = e.target.value; d.planDirty = true; })}
                className="h-10 rounded-xl bg-[#171e29] border border-white/15 px-2.5 text-xs text-slate-100"
              />
              <input
                aria-label="B 級賽事日期"
                type="date"
                value={state.bRaceDate}
                onChange={(e) => updateState((d) => { d.bRaceDate = e.target.value; d.planDirty = true; })}
                className="h-10 rounded-xl bg-[#171e29] border border-white/15 px-2.5 text-xs text-slate-100"
              />
              <select
                aria-label="B 級賽事距離"
                value={state.bRaceDist}
                onChange={(e) => updateState((d) => { d.bRaceDist = e.target.value; d.planDirty = true; })}
                className="h-10 rounded-xl bg-[#171e29] border border-white/15 px-2 text-xs text-slate-100"
              >
                <option value="10">10K</option>
                <option value="21.1">半馬</option>
                <option value="42.2">全馬</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/8">
            <div>
              <label htmlFor="set-loc" className="block text-xs text-slate-400 mb-1 font-semibold">預設訓練城市</label>
              <input
                id="set-loc"
                value={state.locName}
                onChange={(e) => updateState((d) => { d.locName = e.target.value; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
              />
            </div>
            <div>
              <label htmlFor="set-hr" className="block text-xs text-slate-400 mb-1 font-semibold">固定起跑時段</label>
              <select
                id="set-hr"
                value={state.runHour}
                onChange={(e) => updateState((d) => { d.runHour = e.target.value; })}
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
              >
                {RUN_HOURS.map((h) => (
                  <option key={h} value={h}>{h}:00</option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => rebuildPlanFromSettings(false)}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-xs hover:bg-emerald-400"
            >
              <RefreshCw className="w-3.5 h-3.5" /> 重算未來課表
            </button>
            <button
              type="button"
              onClick={openNewPlanWizard}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-full bg-[#171e29] border border-white/15 text-slate-100 font-bold text-xs hover:bg-[#1f2836]"
            >
              建立新計畫
            </button>
          </div>
        </div>

        {/* 7-day template editor */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-100">每週排課模板（7 天役割分配）</h3>
          <WeekTemplateEditor template={state.weekTemplate} onChange={updateWeekTemplate} />
        </div>
      </div>

      {/* Connections & AI Style quick panel */}
      <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-extrabold text-slate-100 flex items-center gap-1.5">
            <CloudUpload className="w-4 h-4 text-sky-400" /> 金鑰連線、Private Gist 同步與 CSV 匯入
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            Intervals.icu、Gemini API Key、GitHub Gist Token 僅存本機 <code>rc_local_secrets</code>，絕不上傳。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(state.aiStylePrefs.tags.length > 0 || state.aiStylePrefs.notes.length > 0) ? (
            <button
              type="button"
              onClick={() => {
                updateState((d) => { d.aiStylePrefs = { tags: [], notes: [] }; });
                showToast('已重置 AI 風格偏好');
              }}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-full bg-[#171e29] border border-white/12 text-xs font-bold text-slate-300"
            >
              <Sparkles className="w-3.5 h-3.5" /> 重置 AI 語氣
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => setOpenModal('meSettings')}
            className="px-4 py-2 rounded-full bg-white text-[#07090d] text-xs font-extrabold hover:bg-slate-200"
          >
            開啟連線與匯入設定
          </button>
        </div>
      </div>
    </div>
  );
}
