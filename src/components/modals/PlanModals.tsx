import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, CloudDownload, Play, RefreshCw, Trash2 } from 'lucide-react';
import type { IntensityLevel, RaceType, WeekTemplateRole, WorkoutItem } from '../../types';
import { useApp } from '../../context/AppContext';
import { WEEK_DAYS_MON } from '../../core/constants';
import { addDays, fmtDur, fmtWeekDateRange, getISOWeekKey, getMondayOfWeek, todayStr } from '../../core/dates';
import {
  applyEasyPacePreset,
  buildTrainingPlan,
  evaluatePlanCapacity,
  hasRealPaceData,
  inferEasyPacePresetKey,
  recomputeWeekLedgers,
  type EasyPacePresetKey,
} from '../../core/scheduler';
import { getPlanPaceSet } from '../../core/runnerProfile';
import { archiveCurrentPlan } from '../../services/storage';
import { autoPushPlanToIntervals } from '../../services/intervals';
import { buildTemplateFromRunDays, normalizeRunDaysState } from '../../core/reviews';
import { getTempTodayGpsLocation } from '../../services/weather';
import { ModalShell, SecretInput, WorkoutBadge } from '../shared/Primitives';
import { WeekTemplateEditor } from '../shared/WeekTemplateEditor';
import { CapacityGuardrailCard } from '../shared/CapacityGuardrailCard';

export function OnboardingModal() {
  const {
    state,
    onboardingMode,
    setOpenModal,
    mutateAndSave,
    updateSecretField,
    clearSecretField,
    connectCloud,
    syncFromIcu,
    showToast,
  } = useApp();

  const isNewPlan = onboardingMode === 'newPlan';
  const [step, setStep] = useState<1 | 2>(isNewPlan ? 2 : 1);

  // Step 1 profile fields (NO client-side Gemini API key input — Gemini runs server-side)
  const [userName, setUserName] = useState(state.userName || '');
  const [sex, setSex] = useState<'' | 'M' | 'F'>(state.sex || '');
  const [birthdate, setBirthdate] = useState(state.birthdate || '');
  const [runHour, setRunHour] = useState(state.runHour || '06');
  const [locName, setLocName] = useState(state.locName || 'Taipei');
  const [lat, setLat] = useState(state.lat ?? 25.033);
  const [lon, setLon] = useState(state.lon ?? 121.5654);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [secretErrs, setSecretErrs] = useState<Record<string, string>>({});

  // Step 2 plan fields
  const [raceType, setRaceType] = useState<RaceType>(state.raceType || 'FM');
  const [raceName, setRaceName] = useState(state.raceName || '');
  const [raceDate, setRaceDate] = useState(state.raceDate || addDays(todayStr(), 112));
  const [intensity, setIntensity] = useState<IntensityLevel>(state.intensity || 'balanced');
  const [initMileage, setInitMileage] = useState(state.initMileage || '35');
  const [initLongRun, setInitLongRun] = useState(state.initLongRun || '12');
  const [showBRace, setShowBRace] = useState(Boolean(state.bRaceDate));
  const [bRace, setBRace] = useState(state.bRace || '');
  const [bRaceDate, setBRaceDate] = useState(state.bRaceDate || '');
  const [bRaceDist, setBRaceDist] = useState(state.bRaceDist || '21.1');
  const [template, setTemplate] = useState<WeekTemplateRole[]>(
    state.weekTemplate?.length === 7 ? [...state.weekTemplate] : buildTemplateFromRunDays(state.runDays)
  );
  const [pacePreset, setPacePreset] = useState<EasyPacePresetKey>(() => inferEasyPacePresetKey(state.paces));
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    setStep(isNewPlan ? 2 : 1);
  }, [isNewPlan]);

  // Keep synced defaults updated after Intervals.icu sync
  useEffect(() => {
    if (!userName && state.userName) setUserName(state.userName);
    if (!sex && state.sex) setSex(state.sex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.userName, state.sex]);

  const handleSecretChange = (field: 'icuId' | 'icuKey' | 'ghToken' | 'ghGistId', val: string) => {
    const res = updateSecretField(field, val);
    setSecretErrs((prev) => ({ ...prev, [field]: res.ok ? '' : res.msg || '格式不符' }));
  };

  const handleUseGps = async () => {
    setGpsBusy(true);
    try {
      const gps = await getTempTodayGpsLocation(true);
      if (!gps) {
        showToast('無法取得目前 GPS 定位');
        return;
      }
      setLocName(gps.name);
      setLat(gps.lat);
      setLon(gps.lon);
      showToast(`已定位：${gps.name}`);
    } finally {
      setGpsBusy(false);
    }
  };

  const handleSyncIcuInOnb = async () => {
    setSyncBusy(true);
    try {
      await syncFromIcu(false);
    } finally {
      setSyncBusy(false);
    }
  };

  const handleConnectCloudInOnb = async () => {
    setCloudBusy(true);
    try {
      await connectCloud();
    } finally {
      setCloudBusy(false);
    }
  };

  const hasRealPace = hasRealPaceData(state.paces);
  const previewPaces = useMemo(() => {
    const effPaces = hasRealPace ? state.paces : applyEasyPacePreset(pacePreset);
    return getPlanPaceSet({
      raceType,
      paces: effPaces,
      raceDate,
      bRaceDate: showBRace ? bRaceDate : '',
      intensity,
      wellness: state.wellness,
    });
  }, [hasRealPace, state.paces, pacePreset, raceType, raceDate, showBRace, bRaceDate, intensity, state.wellness]);

  const capacityEval = useMemo(
    () =>
      evaluatePlanCapacity({
        raceType,
        intensity,
        weekTemplate: template,
        initMileage: Math.max(0, Number(initMileage) || 0),
        initLongRun: Math.max(0, Number(initLongRun) || 0),
        paces: previewPaces,
        hasRealPace,
      }),
    [raceType, intensity, template, initMileage, initLongRun, previewPaces, hasRealPace]
  );

  const bRaceWeekHint = useMemo(() => {
    if (!showBRace || !bRaceDate) return '';
    const today = todayStr();
    if (bRaceDate <= today) return '⚠ B 級賽事日期需晚於今日';
    if (raceDate && bRaceDate >= raceDate) return '⚠ B 級賽事日期需早於主賽事';
    const m0 = getMondayOfWeek(today);
    const mB = getMondayOfWeek(bRaceDate);
    const wNum = Math.round((new Date(`${mB}T00:00:00`).getTime() - new Date(`${m0}T00:00:00`).getTime()) / (7 * 86400000)) + 1;
    return `將自動排入第 ${Math.max(1, wNum)} 週（該週自動減量保護）`;
  }, [showBRace, bRaceDate, raceDate]);

  const handleSkipOnboarding = () => {
    const next = JSON.parse(JSON.stringify(state)) as typeof state;
    next.userName = userName.trim() || next.userName;
    next.sex = sex;
    next.birthdate = birthdate;
    next.runHour = runHour;
    next.locName = locName.trim() || next.locName;
    next.lat = lat;
    next.lon = lon;
    next.onboardingDone = true;
    mutateAndSave(next);
    setOpenModal(null);
  };

  const handleFinish = () => {
    if (!raceDate || raceDate <= todayStr()) {
      setErrMsg('目標賽事日期需晚於今日');
      return;
    }
    if (!capacityEval.ok) {
      setErrMsg(capacityEval.blockers[0]?.message || '目前跑量設定超出安全範圍，請先調整');
      return;
    }
    setErrMsg('');
    const next = JSON.parse(JSON.stringify(state)) as typeof state;
    if (isNewPlan && next.weeks.length) {
      archiveCurrentPlan(next, 'cancelled');
    }
    if (!isNewPlan) {
      next.userName = userName.trim() || next.userName;
      next.sex = sex;
      next.birthdate = birthdate;
      next.runHour = runHour;
      next.locName = locName.trim() || next.locName;
      next.lat = lat;
      next.lon = lon;
    }
    next.raceType = raceType;
    next.raceName = raceName.trim() || (raceType === 'HM' ? '半程馬拉松' : '全程馬拉松');
    next.raceDate = raceDate;
    next.intensity = intensity;
    next.initMileage = String(Math.max(10, Number(initMileage) || 35));
    next.initLongRun = String(Math.max(6, Number(initLongRun) || 12));
    if (!hasRealPaceData(next.paces)) {
      next.paces = applyEasyPacePreset(pacePreset);
    }
    next.paceSyncNotice = '';
    if (showBRace && bRaceDate && bRaceDate > todayStr() && bRaceDate < raceDate) {
      next.bRace = bRace.trim() || 'B 級賽事';
      next.bRaceDate = bRaceDate;
      next.bRaceDist = bRaceDist;
    } else if (!showBRace) {
      next.bRace = '';
      next.bRaceDate = '';
    }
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
    if (next.icuId && next.icuKey) {
      void autoPushPlanToIntervals(next, []).catch(() => {});
    }
    setOpenModal(null);
    showToast(`已建立 ${next.weeks.length} 週訓練計畫`);
  };

  return (
    <ModalShell
      title={isNewPlan ? '開啟新賽事計畫' : '歡迎使用 RunCoach'}
      onClose={() => {
        if (state.weeks.length > 0 || isNewPlan) setOpenModal(null);
        else handleSkipOnboarding();
      }}
      maxWidthClass="max-w-[480px]"
    >
      <div className="space-y-4">
        {!isNewPlan ? (
          <div className="flex items-center gap-2 text-xs font-bold">
            <div className={`flex-1 h-1.5 rounded-full ${step >= 1 ? 'bg-emerald-500' : 'bg-white/10'}`} />
            <div className={`flex-1 h-1.5 rounded-full ${step >= 2 ? 'bg-emerald-500' : 'bg-white/10'}`} />
          </div>
        ) : null}

        {step === 1 && !isNewPlan ? (
          <div className="space-y-4">
            {/* GitHub Gist Cloud Restore */}
            <div className="rounded-2xl border border-sky-500/30 bg-[#11161e] p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-sky-300">☁ 已有雲端存檔？（GitHub Private Gist）</h3>
              <SecretInput
                id="obGhToken"
                label="GitHub Token (gist scope)"
                value={state.ghToken}
                error={secretErrs.ghToken}
                onChange={(v) => handleSecretChange('ghToken', v)}
                onClear={() => clearSecretField('ghToken')}
              />
              <button
                type="button"
                disabled={cloudBusy || !state.ghToken}
                onClick={() => void handleConnectCloudInOnb()}
                className="w-full h-10 rounded-full bg-sky-500/20 border border-sky-400/45 text-xs font-extrabold text-sky-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                {cloudBusy ? '檢查雲端中…' : '連線並檢查既有雲端計畫'}
              </button>
            </div>

            {/* Intervals.icu */}
            <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-slate-100 whitespace-nowrap">Intervals.icu 帳號（選填）</h3>
                <button
                  type="button"
                  disabled={syncBusy || !state.icuId || !state.icuKey}
                  onClick={() => void handleSyncIcuInOnb()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-[11px] whitespace-nowrap shrink-0 disabled:opacity-40"
                >
                  <RefreshCw className={`w-3 h-3 ${syncBusy ? 'animate-spin' : ''}`} />
                  {syncBusy ? '同步中…' : '同步資料與跑量'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <SecretInput
                  id="obIcuId"
                  label="Athlete ID（例如 i123456）"
                  value={state.icuId}
                  error={secretErrs.icuId}
                  onChange={(v) => handleSecretChange('icuId', v)}
                  onClear={() => clearSecretField('icuId')}
                />
                <SecretInput
                  id="obIcuKey"
                  label="API Key"
                  value={state.icuKey}
                  error={secretErrs.icuKey}
                  onChange={(v) => handleSecretChange('icuKey', v)}
                  onClear={() => clearSecretField('icuKey')}
                />
              </div>
            </div>

            {/* Basic Profile & GPS */}
            <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-100">個人基本資料</h3>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="obName" className="block text-xs font-semibold text-slate-400 mb-1">名稱</label>
                  <input
                    id="obName"
                    value={userName}
                    onChange={(e) => setUserName(e.target.value)}
                    placeholder="你的暱稱"
                    className="w-full h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="obSex" className="block text-xs font-semibold text-slate-400 mb-1">生理性別</label>
                  <select
                    id="obSex"
                    value={sex}
                    onChange={(e) => setSex(e.target.value as '' | 'M' | 'F')}
                    className="w-full h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
                  >
                    <option value="">未填</option>
                    <option value="M">男</option>
                    <option value="F">女</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="obBirth" className="block text-xs font-semibold text-slate-400 mb-1">出生日期</label>
                  <input
                    id="obBirth"
                    type="date"
                    value={birthdate}
                    onChange={(e) => setBirthdate(e.target.value)}
                    className="w-full h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-xs text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="obRunHour" className="block text-xs font-semibold text-slate-400 mb-1">預設開跑時段</label>
                  <select
                    id="obRunHour"
                    value={runHour}
                    onChange={(e) => setRunHour(e.target.value)}
                    className="w-full h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-xs text-slate-100"
                  >
                    {['05', '06', '07', '08', '17', '18', '19', '20'].map((h) => (
                      <option key={h} value={h}>{h}:00</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <label htmlFor="obLoc" className="block text-xs font-semibold text-slate-400 mb-1">常駐城市（天氣補正）</label>
                  <input
                    id="obLoc"
                    value={locName}
                    onChange={(e) => setLocName(e.target.value)}
                    className="w-full h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
                  />
                </div>
                <button
                  type="button"
                  disabled={gpsBusy}
                  onClick={() => void handleUseGps()}
                  className="h-10 px-3.5 rounded-xl bg-white/10 text-xs font-bold text-emerald-300 shrink-0"
                >
                  {gpsBusy ? '定位中…' : 'GPS'}
                </button>
              </div>
            </div>

            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={handleSkipOnboarding}
                className="flex-1 h-12 rounded-full bg-[#171e29] border border-white/15 text-slate-300 font-bold text-sm"
              >
                稍後再設
              </button>
              <button
                type="button"
                onClick={() => setStep(2)}
                className="flex-[2] h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-emerald-400"
              >
                下一步：目標賽事與排程 <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3.5">
              <h3 className="text-base font-extrabold text-slate-50">
                {isNewPlan ? '設定新賽事目標與排程' : '第二步：賽事目標與跑量底子'}
              </h3>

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
                    {rt === 'FM' ? '全馬 (42.2K)' : '半馬 (21.1K)'}
                  </button>
                ))}
              </div>

              <div>
                <label htmlFor="obRaceName" className="block text-xs font-semibold text-slate-400 mb-1">賽事名稱</label>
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
                  <label htmlFor="obRaceDate" className="block text-xs font-semibold text-slate-400 mb-1">賽事日期</label>
                  <input
                    id="obRaceDate"
                    type="date"
                    value={raceDate}
                    onChange={(e) => setRaceDate(e.target.value)}
                    className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="obIntensity" className="block text-xs font-semibold text-slate-400 mb-1">訓練強度</label>
                  <select
                    id="obIntensity"
                    value={intensity}
                    onChange={(e) => setIntensity(e.target.value as IntensityLevel)}
                    className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-2.5 pr-6 text-[13px] text-slate-100"
                  >
                    <option value="steady">Easy (穩健)</option>
                    <option value="balanced">Normal (均衡)</option>
                    <option value="intense">Hard (進階)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="obMileage" className="block text-xs font-semibold text-slate-400 mb-1">起始週跑量 (km)</label>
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
                  <label htmlFor="obLongRun" className="block text-xs font-semibold text-slate-400 mb-1">目前最長跑 (km)</label>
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

              <CapacityGuardrailCard
                evalResult={capacityEval}
                easyPaceSec={previewPaces.easySec}
                hasRealPace={hasRealPace}
                pacePresetKey={pacePreset}
                onChangePacePreset={setPacePreset}
                intensity={intensity}
                onApplyMileage={(km) => {
                  setInitMileage(String(km));
                  setErrMsg('');
                }}
                onApplyLongRun={(km) => {
                  setInitLongRun(String(km));
                  setErrMsg('');
                }}
                onApplyAddDay={(nextTpl) => {
                  setTemplate(nextTpl);
                  setErrMsg('');
                }}
                onApplyIntensity={(lvl) => {
                  setIntensity(lvl);
                  setErrMsg('');
                }}
                selectId="obPacePreset"
              />

              {/* Optional B-Race Toggle */}
              <div className="pt-2 border-t border-white/8 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowBRace((v) => !v)}
                  className="text-xs font-bold text-sky-300 hover:text-sky-200"
                >
                  {showBRace ? '▾ 收合 B 級賽事設定' : '＋ 新增 B 級賽事（選填）'}
                </button>
                {showBRace ? (
                  <div className="space-y-2.5 rounded-xl bg-[#171e29] border border-white/10 p-3">
                    <input
                      value={bRace}
                      onChange={(e) => setBRace(e.target.value)}
                      placeholder="B 級賽事名稱（例如：台南古都半馬）"
                      className="w-full h-10 rounded-lg bg-[#0d121a] border border-white/12 px-3 text-xs text-slate-100"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="date"
                        value={bRaceDate}
                        onChange={(e) => setBRaceDate(e.target.value)}
                        className="h-10 rounded-lg bg-[#0d121a] border border-white/12 px-2.5 text-xs text-slate-100 tabular-nums"
                      />
                      <select
                        value={bRaceDist}
                        onChange={(e) => setBRaceDist(e.target.value)}
                        className="h-10 rounded-lg bg-[#0d121a] border border-white/12 px-2.5 text-xs text-slate-100"
                      >
                        <option value="21.1">半馬 21.1 km</option>
                        <option value="42.2">全馬 42.2 km</option>
                        <option value="10">10 公里</option>
                      </select>
                    </div>
                    {bRaceWeekHint ? <div className="text-[11px] text-amber-300">{bRaceWeekHint}</div> : null}
                  </div>
                ) : null}
              </div>

              {errMsg ? <p className="text-xs font-bold text-rose-300">{errMsg}</p> : null}
            </div>

            <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-50">每週排課模板（拖曳「≡」調整日期）</h3>
              <WeekTemplateEditor
                template={template}
                onChange={setTemplate}
                raceType={raceType}
                intensity={intensity}
              />
            </div>

            <div className="flex gap-2.5">
              {!isNewPlan ? (
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="flex-1 h-12 rounded-full bg-[#171e29] border border-white/15 text-slate-200 font-bold text-sm"
                >
                  返回上一步
                </button>
              ) : null}
              <button
                type="button"
                disabled={!capacityEval.ok}
                onClick={handleFinish}
                className="flex-[2] h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-1.5 hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed"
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

interface ReorderSlot {
  idx: number;
  date: string;
  dayLabel: string;
  wo: WorkoutItem | null;
}

export function ReorderModal() {
  const { state, setOpenModal, saveReorderedWeek, showToast } = useApp();
  const wIdx = Math.min(state.currentWeekIdx ?? 0, Math.max(0, state.weeks.length - 1));
  const wk = state.weeks?.[wIdx];
  const today = todayStr();

  const origDatesRef = useRef<Set<string>>(new Set());
  const [slots, setSlots] = useState<ReorderSlot[]>(() => {
    if (!wk) return [];
    const startDt =
      wk.startDate || (wk.workouts[0]?.date ? getMondayOfWeek(wk.workouts[0].date) : getMondayOfWeek(today));
    const arr: ReorderSlot[] = WEEK_DAYS_MON.map((dayLabel, i) => {
      const dt = addDays(startDt, i);
      const wo = wk.workouts.find((x) => x.date === dt) || null;
      return { idx: i, date: dt, dayLabel, wo: wo ? { ...wo } : null };
    });
    // Fallback for legacy workouts missing date
    wk.workouts.forEach((wo) => {
      if (!wo.date) {
        const idx = (WEEK_DAYS_MON as readonly string[]).indexOf(wo.day);
        if (idx >= 0 && !arr[idx].wo) arr[idx].wo = { ...wo, date: arr[idx].date };
      }
    });
    origDatesRef.current = new Set(wk.workouts.map((x) => x.date).filter(Boolean));
    return arr;
  });

  const listRef = useRef<HTMLDivElement>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  if (!wk) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, fromIdx: number) => {
    const fromSlot = slotsRef.current[fromIdx];
    if (!fromSlot || !fromSlot.wo || fromSlot.wo.completed) return;
    e.preventDefault();
    e.stopPropagation();

    cleanupDragRef.current?.();

    const listEl = listRef.current;
    if (!listEl) return;
    const srcCard = listEl.querySelector(`[data-reorder-card="${fromIdx}"]`) as HTMLElement | null;
    if (!srcCard) return;

    const handle = e.currentTarget;
    const pointerId = e.pointerId;
    const rect = srcCard.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;

    const ghost = srcCard.cloneNode(true) as HTMLElement;
    ghost.classList.add('reorder-ghost');
    ghost.style.width = `${rect.width}px`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    document.body.appendChild(ghost);
    srcCard.classList.add('dragging-src');

    let hoverIdx: number | null = null;
    let finished = false;

    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore if capture fails
    }

    const clearHover = () => {
      listEl.querySelectorAll('[data-reorder-slot-box]').forEach((el) => {
        el.classList.remove('drag-over-slot', 'drag-over-empty-slot');
      });
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      try {
        handle.releasePointerCapture(pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      ghost.remove();
      srcCard.classList.remove('dragging-src');
      clearHover();
      if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
    };

    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      ghost.style.top = `${ev.clientY - offsetY}px`;
      clearHover();
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const row = el ? (el.closest('[data-reorder-row]') as HTMLElement | null) : null;
      if (row && listEl.contains(row)) {
        const targetIdx = Number(row.dataset.reorderRow);
        const targetSlot = slotsRef.current[targetIdx];
        if (
          Number.isInteger(targetIdx) &&
          targetIdx !== fromIdx &&
          targetSlot &&
          !(targetSlot.wo && targetSlot.wo.completed)
        ) {
          hoverIdx = targetIdx;
          const box = row.querySelector('[data-reorder-slot-box]');
          if (box) {
            box.classList.add(targetSlot.wo ? 'drag-over-slot' : 'drag-over-empty-slot');
          }
          return;
        }
      }
      hoverIdx = null;
    };

    const onUp = () => {
      const target = hoverIdx;
      cleanup();
      if (target !== null && target !== fromIdx) {
        setSlots((prev) => {
          const next = prev.map((s) => ({ ...s }));
          if (next[target]?.wo?.completed || next[fromIdx]?.wo?.completed) return prev;
          const tmp = next[target].wo;
          next[target].wo = next[fromIdx].wo;
          next[fromIdx].wo = tmp;
          return next;
        });
      }
    };

    const onCancel = () => {
      cleanup();
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
  };

  const handleSave = () => {
    const updated: WorkoutItem[] = [];
    const usedDates = new Set<string>();
    slots.forEach((slot) => {
      if (slot.wo) {
        updated.push({
          ...slot.wo,
          date: slot.date,
          day: slot.dayLabel,
        });
        usedDates.add(slot.date);
      }
    });
    if (!updated.length) {
      showToast('本週至少需保留一堂課表');
      return;
    }
    const vacatedDates = Array.from(origDatesRef.current).filter((d) => !usedDates.has(d));
    saveReorderedWeek(wIdx, updated, vacatedDates);
  };

  return (
    <ModalShell
      title={`調換第 ${wk.weekNum} 週課表`}
      onClose={() => {
        cleanupDragRef.current?.();
        setOpenModal(null);
      }}
      maxWidthClass="max-w-[480px]"
    >
      <div className="space-y-3 pb-2">
        <p className="text-[12px] text-[#8b96a8] leading-relaxed">
          按住右側「≡」上下拖曳即可對調日期或移入休息日；已完成課表已自動鎖定。
        </p>

        <div ref={listRef} className="space-y-2.5 select-none">
          {slots.map((slot) => {
            const isToday = slot.date === today;
            const dd = Number(slot.date.slice(8, 10));
            const wo = slot.wo;
            const locked = Boolean(wo?.completed);
            return (
              <div
                key={slot.date}
                data-reorder-row={slot.idx}
                data-locked={locked ? '1' : '0'}
                className="flex items-center gap-2.5"
              >
                <div
                  className={`w-[46px] shrink-0 text-center rounded-[12px] py-1.5 border ${
                    isToday
                      ? 'border-[rgba(244,63,94,0.65)] bg-[rgba(244,63,94,0.14)] text-[#fda4af]'
                      : 'border-white/8 bg-[#11161e] text-[#8b96a8]'
                  }`}
                >
                  <div className="text-[10.5px] font-bold leading-tight">{slot.dayLabel}</div>
                  <div className={`text-[16px] font-black leading-tight tabular-nums ${isToday ? 'text-white' : 'text-[#f3f6fb]'}`}>
                    {dd}
                  </div>
                </div>

                {!wo ? (
                  <div
                    data-reorder-slot-box="1"
                    className="flex-1 min-h-[60px] rounded-[16px] border border-dashed border-white/12 px-4 flex items-center text-[12.5px] text-[#5d6778] transition-colors"
                  >
                    休息日（可拖入課表）
                  </div>
                ) : (
                  <div
                    data-reorder-slot-box="1"
                    data-reorder-card={slot.idx}
                    className={`flex-1 min-h-[60px] rounded-[16px] border px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors ${
                      locked
                        ? 'border-white/8 bg-[#11161e]/80 opacity-80'
                        : 'border-white/12 bg-[#171e29]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <WorkoutBadge type={wo.type} completed={Boolean(wo.completed || wo.realActivity)} raceType={state.raceType} />
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-extrabold text-[#f3f6fb] truncate">{wo.title}</div>
                        <div className="text-[11.5px] text-[#8b96a8] tabular-nums">
                          {fmtDur(wo.durationMin)} – {wo.distKm} km{locked ? ' · 已完成鎖定' : ''}
                        </div>
                      </div>
                    </div>

                    {!locked ? (
                      <div
                        role="button"
                        tabIndex={0}
                        aria-label={`拖曳${slot.dayLabel}課表`}
                        onPointerDown={(e) => handlePointerDown(e, slot.idx)}
                        className="w-9 h-10 rounded-[10px] flex items-center justify-center text-[22px] leading-none text-[#8b96a8] hover:text-white active:text-[#22c55e] cursor-grab active:cursor-grabbing touch-none shrink-0"
                      >
                        ≡
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Sticky bottom red Save pill matching original .reorder-save-bar */}
        <div className="sticky bottom-0 pt-3 pb-1 bg-gradient-to-t from-[#07090d] via-[#07090d]/95 to-transparent">
          <button
            type="button"
            onClick={handleSave}
            className="w-full h-12 rounded-full bg-[#f43f5e] text-white font-extrabold text-[15px] shadow-[0_12px_28px_rgba(244,63,94,0.38)] active:scale-[0.98] transition"
          >
            儲存
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function PreviewModal() {
  const { state, setOpenModal, openWorkout } = useApp();
  const startIdx = Math.min((state.currentWeekIdx || 0) + 1, state.weeks.length);
  const futureWeeks = state.weeks.slice(startIdx);

  return (
    <ModalShell title={`完整未來課表藍圖（${futureWeeks.length} 週）`} onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        {state.planCapacityWarning ? (
          <div className="rounded-[14px] border border-[rgba(245,158,11,0.45)] bg-[rgba(245,158,11,0.14)] px-3 py-2.5 text-[12px] text-[#fcd34d] leading-[1.5]">
            {state.planCapacityWarning}
          </div>
        ) : null}

        <div className="rounded-[14px] border border-white/10 bg-[#11161e] px-3.5 py-3 text-[12.5px] text-[#8b96a8] leading-relaxed">
          這是依目前進度推算的未來課表藍圖（Tier {state.planTier || 2} 課表池跨週輪替）。
        </div>

        {futureWeeks.length === 0 ? (
          <div className="text-center text-sm text-[#8b96a8] py-8">目前已是最後一週（比賽週）</div>
        ) : (
          futureWeeks.map((w, offset) => {
            const wIdx = startIdx + offset;
            return (
              <div key={w.weekNum} className="space-y-2.5">
                <div className="px-0.5">
                  <div className="text-[16px] font-extrabold text-[#f3f6fb]">{w.subtitle}</div>
                  <div className="text-[12px] text-[#8b96a8] mt-0.5 flex items-center gap-1.5 tabular-nums">
                    <span className="w-[7px] h-[7px] rounded-full bg-[#38bdf8] inline-block" />
                    <span>
                      第 {w.weekNum} 週 · {fmtWeekDateRange(w.startDate)} · {fmtDur(w.plannedMin)} – {w.plannedKm} km
                    </span>
                  </div>
                </div>
                <div className="space-y-2">
                  {w.workouts.map((wo, woIdx) => {
                    const isDone = Boolean(wo.completed || wo.realActivity);
                    return (
                      <button
                        key={`${wo.id}_${wo.date}`}
                        type="button"
                        onClick={() => openWorkout(wIdx, woIdx)}
                        className="w-full text-left rounded-[16px] border border-white/10 bg-[#171e29] p-3.5 flex items-center gap-3 hover:border-white/25 transition"
                      >
                        <WorkoutBadge type={wo.type} completed={isDone} raceType={state.raceType} />
                        <div className="flex-1 min-w-0">
                          <div className="text-[14px] font-extrabold text-[#f3f6fb] truncate">{wo.title}</div>
                          <div className="text-[12px] text-[#8b96a8] tabular-nums mt-0.5">
                            {wo.date.slice(5)} {wo.day} · {fmtDur(wo.durationMin)} · {wo.distKm} km · {wo.pace}/km
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })
        )}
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
      maxWidthClass="max-w-[480px]"
    >
      <div className="space-y-3">
        <div className="rounded-[14px] border border-[rgba(34,197,94,0.45)] bg-[rgba(34,197,94,0.12)] px-3.5 py-2.5 text-[12px] text-[#86efac]">
          ✓ 正在檢視第 {wk.weekNum} 週（{fmtWeekDateRange(wk.startDate)}）排程明細
        </div>
        <div className="px-0.5">
          <div className="text-[17px] font-extrabold text-[#f3f6fb]">{wk.subtitle}</div>
          <div className="text-[12px] text-[#8b96a8] mt-0.5 tabular-nums">
            W{wk.weekNum}: {fmtDur(wk.plannedMin)} – 計畫 {wk.plannedKm} km
          </div>
        </div>
        <div className="space-y-2">
          {wk.workouts.map((wo, woIdx) => (
            <button
              key={`${wo.id}_${wo.date}`}
              type="button"
              onClick={() => openWorkout(singlePreviewWeekIdx, woIdx)}
              className="w-full text-left rounded-[16px] border border-white/10 bg-[#171e29] p-3.5 flex items-center gap-3 hover:border-white/25 transition"
            >
              <WorkoutBadge type={wo.type} completed={Boolean(wo.completed || wo.realActivity)} raceType={state.raceType} />
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-extrabold text-[#f3f6fb] truncate">{wo.title}</div>
                <div className="text-[12px] text-[#8b96a8] tabular-nums mt-0.5">
                  {wo.date.slice(5)} {wo.day} · {fmtDur(wo.durationMin)} · {wo.distKm} km · {wo.pace}/km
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
    <ModalShell title="取消 B 級賽事" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-rose-400/35 bg-rose-500/10 p-4 text-sm text-slate-200 leading-relaxed">
          即將取消 <strong>{state.bRace || 'B 級賽事'}</strong>（{state.bRaceDate || '--'}）。請選擇當天課表的處理方式：
        </div>
        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => void confirmCancelBRace('restore')}
            className="w-full py-3.5 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm hover:bg-emerald-400"
          >
            取消 B 級賽事，改回正常課表
          </button>
          <button
            type="button"
            onClick={() => void confirmCancelBRace('rest')}
            className="w-full py-3.5 rounded-full bg-[#171e29] border border-white/15 text-slate-100 font-bold text-sm hover:bg-[#1f2836] inline-flex items-center justify-center gap-1.5"
          >
            <Trash2 className="w-4 h-4 text-rose-300" /> 取消 B 級賽事，當天直接休跑
          </button>
          <button
            type="button"
            onClick={() => setOpenModal(null)}
            className="w-full py-3 rounded-full bg-white/6 text-slate-300 font-bold text-xs hover:bg-white/10"
          >
            返回保留
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function PastPlanModal() {
  const { state, selectedPastPlanIdx, setOpenModal, openWorkout, openReview } = useApp();
  const plan = state.pastPlans?.[selectedPastPlanIdx];
  if (!plan) return null;

  return (
    <ModalShell title={plan.raceName || '過去計畫'} onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 tabular-nums">
          <span>
            {plan.status === 'completed' ? '✓ 已完成計畫' : '✕ 已中止計畫'} · {plan.raceDate}（唯讀回顧）
          </span>
          <strong className="text-emerald-300">{plan.doneCount}/{plan.totalCount} 堂</strong>
        </div>

        {plan.weeks.length === 0 ? (
          <div className="text-center text-xs text-[#5d6778] py-8">此封存計畫無週次紀錄。</div>
        ) : (
          <div className="space-y-4">
            {plan.weeks.map((wk, wIdx) => {
              const wkCopy = { ...wk };
              recomputeWeekLedgers(wkCopy, plan.raceType);
              const wkKey = getISOWeekKey(wk.startDate || plan.archivedAt || todayStr());
              return (
                <div key={wk.weekNum} className="space-y-2">
                  <div className="flex items-center justify-between gap-2 px-0.5">
                    <div className="min-w-0">
                      <div className="text-[15px] font-extrabold text-[#f3f6fb] truncate">
                        {wk.subtitle || `第 ${wk.weekNum} 週`}
                      </div>
                      <div className="text-[11.5px] text-[#8b96a8] tabular-nums">
                        ✓ W{wk.weekNum}: {fmtDur(wkCopy.plannedMin)} – {wkCopy.plannedKm} km · {fmtWeekDateRange(wk.startDate)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openReview('weekly', wkKey, selectedPastPlanIdx, { autoGenerate: true })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-[#171e29] border border-white/16 text-[11.5px] font-bold text-[#f3f6fb] shrink-0"
                    >
                      <Play className="w-3 h-3 fill-current" /> 週回顧
                    </button>
                  </div>
                  <div className="space-y-2">
                    {wk.workouts.map((wo, woIdx) => (
                      <button
                        key={`${wo.id}_${woIdx}`}
                        type="button"
                        onClick={() => openWorkout(wIdx, woIdx, { planIdx: selectedPastPlanIdx, wIdx, woIdx })}
                        className="w-full text-left rounded-[16px] border border-white/10 bg-[#171e29] p-3 flex items-center gap-3 hover:border-white/25 transition"
                      >
                        <WorkoutBadge type={wo.type} completed={Boolean(wo.completed || wo.realActivity)} raceType={plan.raceType} />
                        <div className="flex-1 min-w-0">
                          <div className="text-[13.5px] font-bold text-[#f3f6fb] truncate">{wo.title}</div>
                          <div className="text-[11.5px] text-[#8b96a8] tabular-nums">
                            {wo.date.slice(5)} {wo.day} · {fmtDur(wo.durationMin)} · {wo.distKm} km
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </ModalShell>
  );
}
