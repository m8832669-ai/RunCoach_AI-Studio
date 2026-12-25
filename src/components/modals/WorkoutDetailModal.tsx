import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudSun,
  Compass,
  Link2,
  MapPin,
  MoreVertical,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Undo2,
  Utensils,
} from 'lucide-react';
import type { EnvData, RunActivity, WorkoutItem } from '../../types';
import { useApp } from '../../context/AppContext';
import { AI_STYLE_QUICK_TAGS, SHOE_CATEGORIES } from '../../core/constants';
import { fmtDur, fmtPace, fmtSleep, fmtTreadmillSpeed, todayStr } from '../../core/dates';
import { buildWorkoutProposal } from '../../core/calibration';
import { computeWorkoutNutrition } from '../../core/nutrition';
import { findMatchingShoe } from '../../core/reviews';
import { getTodayFreshSleep } from '../../core/runnerProfile';
import { buildPreRunContextText, buildPostRunContextText } from '../../ai/prompts';
import { callGemini } from '../../services/gemini';
import {
  fetchDeepActivityTelemetry,
  fetchRecentRunsForLinking,
  silentSyncDayFromIntervals,
} from '../../services/intervals';
import {
  fetchEnvAndSleep,
  getTempTodayGpsLocation,
  resolveWorkoutLocation,
  searchCitiesOpenMeteo,
  type CityCandidate,
} from '../../services/weather';
import { saveToActivityArchive } from '../../services/storage';
import { recomputeWeekLedgers } from '../../core/scheduler';
import { ModalShell, WorkoutBadge } from '../shared/Primitives';
import { TelemetryChart } from '../shared/TelemetryChart';

export function WorkoutDetailModal() {
  const {
    state,
    activeWorkoutRef,
    closeWorkout,
    updateState,
    toggleCompleteWorkout,
    acceptProposal,
    dismissProposal,
    undoProposal,
    deleteWorkout,
    showToast,
  } = useApp();

  const openSeqRef = useRef(0);

  const [envData, setEnvData] = useState<EnvData | null>(null);
  const [envLoading, setEnvLoading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [locPickerOpen, setLocPickerOpen] = useState(false);
  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<CityCandidate[]>([]);
  const [cityBusy, setCityBusy] = useState(false);

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkCandidates, setLinkCandidates] = useState<RunActivity[]>([]);

  const [teleLoading, setTeleLoading] = useState(false);
  const [aiPreLoading, setAiPreLoading] = useState(false);
  const [aiPostLoading, setAiPostLoading] = useState(false);
  const [manualSleepInput, setManualSleepInput] = useState('');
  const [postNoteDraft, setPostNoteDraft] = useState('');
  const [showStyleBox, setShowStyleBox] = useState<'pre' | 'post' | null>(null);

  const isReadOnly = Boolean(activeWorkoutRef?.readOnlyPast);
  const targetObj = useMemo(() => {
    if (!activeWorkoutRef) return null;
    if (activeWorkoutRef.readOnlyPast) {
      const { planIdx, wIdx, woIdx } = activeWorkoutRef.readOnlyPast;
      return state.pastPlans?.[planIdx]?.weeks?.[wIdx]?.workouts?.[woIdx] || null;
    }
    return state.weeks?.[activeWorkoutRef.wIdx]?.workouts?.[activeWorkoutRef.woIdx] || null;
  }, [activeWorkoutRef, state.pastPlans, state.weeks]);

  const wIdx = activeWorkoutRef?.wIdx ?? 0;
  const woIdx = activeWorkoutRef?.woIdx ?? 0;
  const workoutKey = targetObj ? `${isReadOnly ? 'p' : 'c'}_${wIdx}_${woIdx}_${targetObj.id}_${targetObj.date}` : '';
  const isToday = targetObj?.date === todayStr();
  const isTm = Boolean(targetObj?.treadmillMode);
  const isDone = Boolean(targetObj?.completed || targetObj?.realActivity);
  const freshSleep = getTodayFreshSleep(state.wellness);

  useEffect(() => {
    if (!targetObj) return;
    setPostNoteDraft(targetObj.postFeedback || '');
    setMenuOpen(false);
    setLocPickerOpen(false);
    setLinkOpen(false);
    setShowStyleBox(null);
    setManualSleepInput(freshSleep.sleepHrs != null ? String(freshSleep.sleepHrs) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workoutKey]);

  // Race-condition guarded async loader for weather + silent day sync + deep telemetry
  useEffect(() => {
    if (!targetObj) return;
    const seq = ++openSeqRef.current;
    const woSnapshot: WorkoutItem = targetObj;

    setEnvLoading(true);
    setEnvData(null);

    void (async () => {
      try {
        const locObj = await resolveWorkoutLocation(state, woSnapshot);
        if (seq !== openSeqRef.current) return;
        const env = await fetchEnvAndSleep({
          dateStr: woSnapshot.date,
          runHour: state.runHour || '06',
          sleepScore: freshSleep.sleepScore,
          sleepHrs: freshSleep.sleepHrs,
          treadmillMode: Boolean(woSnapshot.treadmillMode),
          locObj,
        });
        if (seq !== openSeqRef.current) return;
        setEnvData(env);
      } finally {
        if (seq === openSeqRef.current) setEnvLoading(false);
      }
    })();

    if (!isReadOnly && state.icuId && state.icuKey && woSnapshot.date && woSnapshot.date <= todayStr()) {
      void silentSyncDayFromIntervals(state, woSnapshot.date).then((res) => {
        if (seq !== openSeqRef.current) return;
        if (res.run && !woSnapshot.realActivity) {
          updateState(
            (d) => {
              const wk = d.weeks?.[wIdx];
              const wo = wk?.workouts?.[woIdx];
              if (!wk || !wo || wo.realActivity) return;
              wo.realActivity = res.run!;
              wo.completed = true;
              saveToActivityArchive(d, wo);
              recomputeWeekLedgers(wk, d.raceType);
            },
            { markCloudDirty: true }
          );
        }
      });
    }

    if (
      !isReadOnly &&
      woSnapshot.realActivity?.id &&
      !woSnapshot.realActivity.telemetry &&
      state.icuId &&
      state.icuKey
    ) {
      setTeleLoading(true);
      void fetchDeepActivityTelemetry(state, woSnapshot.realActivity.id, woSnapshot.realActivity, woSnapshot)
        .then((tele) => {
          if (seq !== openSeqRef.current) return;
          if (tele) {
            updateState(
              (d) => {
                const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
                if (!wo?.realActivity) return;
                wo.realActivity.telemetry = tele;
                saveToActivityArchive(d, wo);
              },
              { markCloudDirty: true }
            );
          }
        })
        .finally(() => {
          if (seq === openSeqRef.current) setTeleLoading(false);
        });
    } else {
      setTeleLoading(false);
    }

    return () => {
      openSeqRef.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workoutKey, isTm, targetObj?.customLoc?.name, targetObj?.realActivity?.id]);

  if (!activeWorkoutRef || !targetObj) return null;

  const proposal = !isReadOnly && !isDone ? buildWorkoutProposal(targetObj, envData, state) : null;
  const nutrition = computeWorkoutNutrition(targetObj, envData, {
    gelCarbG: state.prefGelCarbG || 25,
    weightKg: state.weightKg || 70,
  });
  const matchedShoe = findMatchingShoe(state.shoes || [], targetObj);
  const effectiveAdjSec = isTm ? 0 : envData?.adjSec || 0;
  const displayPace = (pSec?: number) => {
    if (!pSec) return '--';
    const adj = pSec + effectiveAdjSec;
    return isTm ? `${fmtTreadmillSpeed(pSec)}` : `${fmtPace(adj)}/km`;
  };

  const handleToggleTreadmill = () => {
    if (isReadOnly) return;
    updateState(
      (d) => {
        const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
        if (!wo) return;
        wo.treadmillMode = !wo.treadmillMode;
      },
      { markCloudDirty: true }
    );
    setMenuOpen(false);
    showToast(isTm ? '已切換回戶外路跑模式' : '已切換為室內跑步機模式（1% 坡）');
  };

  const handleSearchCity = async () => {
    if (!cityQuery.trim()) return;
    setCityBusy(true);
    try {
      const list = await searchCitiesOpenMeteo(cityQuery);
      setCityResults(list);
      if (!list.length) showToast('找不到相符城市');
    } finally {
      setCityBusy(false);
    }
  };

  const handleSetCustomLoc = (loc: { name: string; lat: number; lon: number } | null) => {
    if (isReadOnly) return;
    updateState((d) => {
      const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
      if (!wo) return;
      if (loc) wo.customLoc = loc;
      else delete wo.customLoc;
    });
    setLocPickerOpen(false);
    setCityQuery('');
    setCityResults([]);
    showToast(loc ? `已設定本堂地點為 ${loc.name}` : '已還原為預設地點');
  };

  const handleUseGpsToday = async () => {
    setCityBusy(true);
    try {
      const gps = await getTempTodayGpsLocation(true);
      if (!gps) {
        showToast('無法取得 GPS 定位');
        return;
      }
      handleSetCustomLoc(gps);
    } finally {
      setCityBusy(false);
    }
  };

  const handleOpenLinkActivity = async () => {
    setMenuOpen(false);
    setLinkOpen(true);
    setLinkLoading(true);
    try {
      const list = await fetchRecentRunsForLinking(state, 21, targetObj.realActivity?.id);
      setLinkCandidates(list);
    } finally {
      setLinkLoading(false);
    }
  };

  const handleLinkRun = async (run: RunActivity) => {
    const seq = openSeqRef.current;
    updateState(
      (d) => {
        const wk = d.weeks?.[wIdx];
        const wo = wk?.workouts?.[woIdx];
        if (!wk || !wo) return;
        wo.realActivity = run;
        wo.completed = true;
        saveToActivityArchive(d, wo);
        recomputeWeekLedgers(wk, d.raceType);
      },
      { markCloudDirty: true }
    );
    setLinkOpen(false);
    showToast(`已關聯 ${run.date} · ${run.distKm} km`);
    if (run.id && state.icuId && state.icuKey) {
      setTeleLoading(true);
      const tele = await fetchDeepActivityTelemetry(state, run.id, run, targetObj);
      if (seq !== openSeqRef.current) return;
      if (tele) {
        updateState(
          (d) => {
            const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
            if (!wo?.realActivity) return;
            wo.realActivity.telemetry = tele;
            saveToActivityArchive(d, wo);
          },
          { markCloudDirty: true }
        );
      }
      setTeleLoading(false);
    }
  };

  const handleUnlinkRun = () => {
    if (isReadOnly) return;
    updateState(
      (d) => {
        const wk = d.weeks?.[wIdx];
        const wo = wk?.workouts?.[woIdx];
        if (!wk || !wo) return;
        delete wo.realActivity;
        recomputeWeekLedgers(wk, d.raceType);
      },
      { markCloudDirty: true }
    );
    setLinkOpen(false);
    showToast('已解除實跑紀錄關聯');
  };

  const handleSaveManualSleep = () => {
    const num = parseFloat(manualSleepInput);
    if (!Number.isFinite(num) || num <= 0 || num > 16) {
      showToast('請輸入有效的睡眠時數（0–16 小時）');
      return;
    }
    updateState(
      (d) => {
        d.wellness.sleepHrs = +num.toFixed(1);
        d.wellness.updatedDates.sleepManualDate = todayStr();
        d.wellness.updatedDates.sleep = todayStr();
      },
      { markCloudDirty: true }
    );
    showToast(`已更新今日睡眠 ${num.toFixed(1)} 小時`);
  };

  const handleRunPreAI = async () => {
    if (!state.geminiKey) {
      showToast('請先於「我 → 設定」填入 Gemini API 金鑰');
      return;
    }
    const seq = openSeqRef.current;
    setAiPreLoading(true);
    try {
      const ctx = buildPreRunContextText(state, targetObj, envData);
      const prompt = `你是 RunCoach 個人跑步教練，請以繁體中文提供簡潔有力的「跑前戰術提醒」（120–180 字，直接給建議，勿重複完整課表文字）：\n\n${ctx}`;
      const res = await callGemini(state, prompt);
      if (seq !== openSeqRef.current) return;
      updateState(
        (d) => {
          const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
          if (!wo) return;
          wo.aiPreCache = {
            text: res.text,
            model: res.model,
            ts: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }),
            mode: isTm ? 'tm' : 'out',
            date: wo.date,
          };
          d.geminiModel = res.model;
          d.lastModelAttempts = res.attempts;
        },
        { markCloudDirty: true }
      );
    } catch (e) {
      if (seq === openSeqRef.current) {
        showToast(e instanceof Error ? e.message : 'AI 戰術產生失敗');
      }
    } finally {
      if (seq === openSeqRef.current) setAiPreLoading(false);
    }
  };

  const handleRunPostAI = async () => {
    if (!state.geminiKey) {
      showToast('請先於「我 → 設定」填入 Gemini API 金鑰');
      return;
    }
    const seq = openSeqRef.current;
    setAiPostLoading(true);
    try {
      const woForCtx = { ...targetObj, postFeedback: postNoteDraft };
      const ctx = buildPostRunContextText(state, woForCtx);
      const prompt = `你是 RunCoach 個人跑步教練，請以繁體中文針對本次訓練撰寫「跑後講評與恢復建議」（150–230 字，直指心率/配速/體感重點與明天調整）：\n\n${ctx}`;
      const res = await callGemini(state, prompt);
      if (seq !== openSeqRef.current) return;
      updateState(
        (d) => {
          const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
          if (!wo) return;
          wo.postFeedback = postNoteDraft;
          wo.aiPostCache = {
            text: res.text,
            model: res.model,
            ts: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }),
            actId: wo.realActivity?.id || null,
          };
          d.geminiModel = res.model;
          d.lastModelAttempts = res.attempts;
          saveToActivityArchive(d, wo);
        },
        { markCloudDirty: true }
      );
    } catch (e) {
      if (seq === openSeqRef.current) {
        showToast(e instanceof Error ? e.message : 'AI 講評產生失敗');
      }
    } finally {
      if (seq === openSeqRef.current) setAiPostLoading(false);
    }
  };

  const handleStyleTag = (tag: string) => {
    updateState(
      (d) => {
        if (!d.aiStylePrefs.tags.includes(tag)) {
          d.aiStylePrefs.tags = [...d.aiStylePrefs.tags, tag].slice(-6);
        }
      },
      { markCloudDirty: true }
    );
    showToast(`已記住教練風格偏好：${tag}`);
    setShowStyleBox(null);
  };

  const handleFeedbackThumb = (which: 'pre' | 'post', dir: 'up' | 'down') => {
    if (dir === 'up') {
      updateState((d) => {
        const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
        if (wo) wo.fb = 'up';
      });
      showToast('感謝回饋，會繼續維持此講評風格');
    } else {
      setShowStyleBox(which);
    }
  };

  return (
    <ModalShell
      title={`${targetObj.date.slice(5)} · ${targetObj.day}`}
      onClose={closeWorkout}
      maxWidthClass="max-w-2xl"
      rightSlot={
        !isReadOnly ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="課表選單"
              className="w-11 h-11 rounded-full bg-[#171e29] border border-white/12 flex items-center justify-center text-slate-200 hover:bg-[#1f2836]"
            >
              <MoreVertical className="w-4 h-4" />
            </button>
            {menuOpen ? (
              <div className="absolute right-0 top-12 z-30 w-52 rounded-2xl border border-white/15 bg-[#171e29] shadow-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={handleToggleTreadmill}
                  className="w-full px-4 py-3 text-left text-sm font-bold text-slate-100 hover:bg-white/8 flex items-center gap-2.5"
                >
                  <Compass className="w-4 h-4 text-sky-400" />
                  {isTm ? '切回戶外路跑' : '改為跑步機 (1%)'}
                </button>
                <button
                  type="button"
                  onClick={handleOpenLinkActivity}
                  className="w-full px-4 py-3 text-left text-sm font-bold text-slate-100 hover:bg-white/8 flex items-center gap-2.5 border-t border-white/8"
                >
                  <Link2 className="w-4 h-4 text-emerald-400" /> 關聯實跑紀錄
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void deleteWorkout(wIdx, woIdx);
                  }}
                  className="w-full px-4 py-3 text-left text-sm font-bold text-rose-300 hover:bg-rose-500/15 flex items-center gap-2.5 border-t border-white/8"
                >
                  <Trash2 className="w-4 h-4" />
                  {targetObj.type === 'b-race' ? '取消 B 級賽事' : '改為休跑日'}
                </button>
              </div>
            ) : null}
          </div>
        ) : null
      }
    >
      <div className="space-y-4">
        {/* Hero Card */}
        <div
          className={`rounded-2xl border p-5 ${
            targetObj.type === 'race'
              ? 'border-amber-400/60 bg-gradient-to-br from-amber-500/16 via-[#11161e] to-[#11161e]'
              : targetObj.type === 'b-race'
                ? 'border-sky-400/60 bg-gradient-to-br from-sky-500/15 via-[#11161e] to-[#11161e]'
                : targetObj.featured
                  ? 'border-emerald-500/60 bg-gradient-to-br from-emerald-500/16 via-[#11161e] to-[#11161e]'
                  : 'border-white/12 bg-[#11161e]'
          }`}
        >
          <div className="flex items-start justify-between gap-3 mb-3">
            <div className="flex items-center gap-3">
              <WorkoutBadge type={targetObj.type} completed={isDone} />
              <div>
                <h3 className="text-xl font-black text-slate-50 leading-snug">{targetObj.title}</h3>
                <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-slate-400">
                  {targetObj.priorityLabel ? (
                    <span className="font-bold text-emerald-400">{targetObj.priorityLabel}</span>
                  ) : null}
                  {isTm ? <span className="font-bold text-sky-300">跑步機模式 · 1% 坡</span> : null}
                  {isReadOnly ? <span className="font-bold text-amber-300">歷史存檔（唯讀）</span> : null}
                </div>
              </div>
            </div>
          </div>

          {targetObj.lead ? <p className="text-sm text-slate-300 leading-relaxed mb-4">{targetObj.lead}</p> : null}

          <div className="grid grid-cols-3 gap-3 rounded-xl bg-black/25 border border-white/8 p-3 tabular-nums">
            <div>
              <div className="text-[11px] text-slate-400">目標距離</div>
              <div className="text-lg font-black text-slate-50">{targetObj.distKm} km</div>
            </div>
            <div className="border-l border-white/10 pl-3">
              <div className="text-[11px] text-slate-400">預估時間</div>
              <div className="text-lg font-black text-slate-50">{fmtDur(targetObj.durationMin)}</div>
            </div>
            <div className="border-l border-white/10 pl-3">
              <div className="text-[11px] text-slate-400">{isTm ? '跑步機時速' : '目標配速'}</div>
              <div className="text-lg font-black text-emerald-300">{displayPace(targetObj.paceSec)}</div>
              {!isTm && effectiveAdjSec > 0 ? (
                <div className="text-[10px] font-semibold text-amber-300/90 mt-0.5">含環境 +{effectiveAdjSec}s/km</div>
              ) : null}
            </div>
          </div>

          {matchedShoe ? (
            <div className="mt-3 text-xs text-slate-400 flex items-center justify-between gap-2">
              <span>
                建議跑鞋：<strong className="text-slate-100">{matchedShoe.name}</strong>
              </span>
              <span className="tabular-nums">{matchedShoe.km.toFixed(0)} km · {matchedShoe.tags[0] || SHOE_CATEGORIES[0]}</span>
            </div>
          ) : null}
        </div>

        {/* Link Activity Drawer */}
        {linkOpen && !isReadOnly ? (
          <div className="rounded-2xl border border-emerald-500/40 bg-[#11161e] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-slate-100">手動關聯實跑紀錄</h4>
              <div className="flex items-center gap-2">
                {targetObj.realActivity ? (
                  <button type="button" onClick={handleUnlinkRun} className="text-xs font-bold text-rose-300 hover:text-rose-200">
                    解除關聯
                  </button>
                ) : null}
                <button type="button" onClick={() => setLinkOpen(false)} className="text-xs font-bold text-slate-400">
                  關閉
                </button>
              </div>
            </div>
            {linkLoading ? (
              <div className="text-xs text-slate-400 py-3">載入近期跑步紀錄中…</div>
            ) : linkCandidates.length === 0 ? (
              <div className="text-xs text-slate-400 py-3">尚無可關聯的跑步紀錄，請先同步 Intervals.icu 或匯入 CSV。</div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {linkCandidates.map((run) => {
                  const isCurrent = Boolean(targetObj.realActivity?.id && run.id === targetObj.realActivity.id);
                  return (
                    <button
                      key={`${run.id || run.date}_${run.distKm}_${run.durationMin}`}
                      type="button"
                      onClick={() => void handleLinkRun(run)}
                      className={`w-full text-left rounded-xl border px-3 py-2.5 transition ${
                        isCurrent ? 'border-emerald-500 bg-emerald-500/12' : 'border-white/10 bg-[#171e29] hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-100 truncate">
                          {run.date} · {run.name || '跑步'}
                        </span>
                        <span className="text-xs font-extrabold text-emerald-300 tabular-nums shrink-0">{run.distKm} km</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                        {run.durationMin} 分 · {fmtPace(run.avgPaceSec)}/km{run.avgHR ? ` · HR ${run.avgHR}` : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {/* Daily Adjustment Proposal Card */}
        {proposal && !targetObj.proposalDismissed && !targetObj.proposalAccepted ? (
          <div className="rounded-2xl border border-amber-400/50 bg-amber-500/10 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-amber-200">今日動態調整建議 · {proposal.changeType}</span>
            </div>
            <p className="text-xs text-slate-200 leading-relaxed">{proposal.intro}</p>
            <div className="flex flex-wrap gap-3 text-xs tabular-nums text-slate-300">
              {proposal.changed.dur ? (
                <span>
                  時間 {proposal.orig.durationMin} → <strong className="text-amber-300">{proposal.next.durationMin} 分</strong>
                </span>
              ) : null}
              {proposal.changed.dist ? (
                <span>
                  距離 {proposal.orig.distKm} → <strong className="text-amber-300">{proposal.next.distKm} km</strong>
                </span>
              ) : null}
              {proposal.changed.pace ? (
                <span>
                  配速 {fmtPace(proposal.orig.paceSec)} → <strong className="text-amber-300">{fmtPace(proposal.next.paceSec)}/km</strong>
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => acceptProposal(wIdx, woIdx, envData)}
                className="px-4 py-2 rounded-full bg-amber-400 text-slate-950 font-extrabold text-xs hover:bg-amber-300"
              >
                套用今日調整
              </button>
              <button
                type="button"
                onClick={() => dismissProposal(wIdx, woIdx)}
                className="px-4 py-2 rounded-full bg-white/10 text-slate-200 font-bold text-xs hover:bg-white/16"
              >
                保留原課表
              </button>
            </div>
          </div>
        ) : null}

        {targetObj.proposalAccepted && targetObj.originalSnapshot && !isReadOnly ? (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-emerald-200">{targetObj.autoCoachNote || '已套用今日動態調整'}</span>
            <button
              type="button"
              onClick={() => undoProposal(wIdx, woIdx)}
              className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 text-xs font-bold text-slate-100 hover:bg-white/16"
            >
              <Undo2 className="w-3.5 h-3.5" /> 還原
            </button>
          </div>
        ) : null}

        {/* Steps Breakdown */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-2.5">
          <h4 className="text-sm font-extrabold text-slate-100">課表結構</h4>
          {(targetObj.steps || []).map((st, idx) => (
            <div
              key={`${st.kind}_${idx}`}
              className="rounded-xl border border-white/8 bg-[#171e29] px-3.5 py-2.5 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-100">
                  {st.repeat
                    ? `${st.repeat} × ${st.workDur}（休 ${st.restDur}）`
                    : st.stepTitle || st.label || st.duration || st.kind}
                </div>
                {st.note ? <div className="text-xs text-slate-400 mt-0.5">{st.note}</div> : null}
              </div>
              <div className="text-right shrink-0 tabular-nums">
                {!st.repeat && st.duration ? <div className="text-xs font-bold text-slate-300">{st.duration}</div> : null}
                {st.paceSec ? <div className="text-xs font-extrabold text-emerald-300">{displayPace(st.paceSec)}</div> : null}
              </div>
            </div>
          ))}
        </div>

        {/* Weather / Location / Manual Today Sleep */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-extrabold text-slate-100 flex items-center gap-1.5">
              <CloudSun className="w-4 h-4 text-sky-400" /> 環境與狀態
            </h4>
            {!isReadOnly && !isTm ? (
              <button
                type="button"
                onClick={() => setLocPickerOpen((o) => !o)}
                className="inline-flex items-center gap-1 text-xs font-bold text-sky-300 hover:text-sky-200"
              >
                <MapPin className="w-3.5 h-3.5" /> {envData?.locLabel || state.locName || '切換地點'}
              </button>
            ) : null}
          </div>

          {locPickerOpen && !isReadOnly ? (
            <div className="rounded-xl border border-white/12 bg-[#171e29] p-3 space-y-2.5">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={cityQuery}
                  onChange={(e) => setCityQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSearchCity();
                  }}
                  placeholder="搜尋城市（例如：東京、台中、倫敦）"
                  className="flex-1 h-10 rounded-lg bg-[#0d121a] border border-white/15 px-3 text-xs text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => void handleSearchCity()}
                  disabled={cityBusy}
                  className="px-3 rounded-lg bg-sky-500 text-slate-950 font-bold text-xs inline-flex items-center gap-1"
                >
                  <Search className="w-3.5 h-3.5" /> 搜尋
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleUseGpsToday()}
                  disabled={cityBusy}
                  className="px-2.5 py-1.5 rounded-lg bg-white/8 text-[11px] font-bold text-emerald-300"
                >
                  使用目前 GPS
                </button>
                {targetObj.customLoc ? (
                  <button
                    type="button"
                    onClick={() => handleSetCustomLoc(null)}
                    className="px-2.5 py-1.5 rounded-lg bg-white/8 text-[11px] font-bold text-slate-300"
                  >
                    重設為預設城市
                  </button>
                ) : null}
              </div>
              {cityResults.length > 0 ? (
                <div className="space-y-1">
                  {cityResults.map((c) => (
                    <button
                      key={`${c.name}_${c.lat}_${c.lon}`}
                      type="button"
                      onClick={() => handleSetCustomLoc({ name: c.name, lat: c.lat, lon: c.lon })}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-white/8 text-xs text-slate-100"
                    >
                      <strong>{c.name}</strong>
                      <span className="text-slate-400 ml-1.5">{[c.admin1, c.country].filter(Boolean).join(', ')}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {envLoading ? (
            <div className="text-xs text-slate-400">正在載入環境氣象…</div>
          ) : envData ? (
            <div className="space-y-2 text-xs text-slate-300">
              {!isTm ? (
                <div className="flex flex-wrap gap-4 tabular-nums">
                  <span>氣溫 <strong className="text-slate-100">{envData.temp ?? '--'}°C</strong></span>
                  <span>濕度 <strong className="text-slate-100">{envData.hum ?? '--'}%</strong></span>
                  <span>PM2.5 <strong className="text-slate-100">{envData.pm25 ?? '--'}</strong></span>
                  {envData.adjSec > 0 ? (
                    <span className="text-amber-300 font-bold">熱負荷補正 +{envData.adjSec}s/km</span>
                  ) : null}
                </div>
              ) : null}
              {envData.advice.map((a) => (
                <div key={a} className="text-slate-400 leading-relaxed">• {a}</div>
              ))}
            </div>
          ) : null}

          {isToday && !isReadOnly ? (
            <div className="pt-2 border-t border-white/8 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-400">
                今日睡眠：
                <strong className="text-slate-100 ml-1">
                  {freshSleep.sleepHrs != null ? fmtSleep(freshSleep.sleepHrs) : '尚無資料'}
                </strong>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  max="16"
                  value={manualSleepInput}
                  onChange={(e) => setManualSleepInput(e.target.value)}
                  placeholder="小時"
                  aria-label="今日睡眠時數"
                  className="w-20 h-9 rounded-lg bg-[#171e29] border border-white/15 px-2 text-xs text-slate-100 tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleSaveManualSleep}
                  className="h-9 px-3 rounded-lg bg-white/10 text-xs font-bold text-slate-100 hover:bg-white/16"
                >
                  更新睡眠
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Nutrition Timeline */}
        {nutrition ? (
          <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-100 flex items-center gap-1.5">
                <Utensils className="w-4 h-4 text-amber-400" /> 補給時間軸
              </h4>
              <span className="text-[11px] font-bold text-slate-400">{nutrition.heat.label}</span>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div className="rounded-xl bg-[#171e29] p-2.5">
                <div className="text-[10px] text-slate-400">能量膠</div>
                <strong className="text-sm text-amber-300">{nutrition.gelCount} 包（{nutrition.totalCarbsG}g）</strong>
              </div>
              <div className="rounded-xl bg-[#171e29] p-2.5">
                <div className="text-[10px] text-slate-400">補碳速率</div>
                <strong className="text-sm text-slate-100">{nutrition.actualRate} g/h</strong>
              </div>
              <div className="rounded-xl bg-[#171e29] p-2.5">
                <div className="text-[10px] text-slate-400">預估消耗</div>
                <strong className="text-sm text-slate-100">{nutrition.kCal} kcal</strong>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <label htmlFor="gelCarbSlider">單包能量膠碳水</label>
                <strong className="text-amber-300 tabular-nums">{nutrition.gelCarbG} g / 包</strong>
              </div>
              <input
                id="gelCarbSlider"
                type="range"
                min={20}
                max={50}
                step={5}
                value={state.prefGelCarbG || 25}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  updateState((d) => {
                    d.prefGelCarbG = val;
                  });
                }}
                className="w-full accent-amber-400"
              />
            </div>

            {nutrition.needDualCarb ? (
              <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                提醒：此補給密度建議選用「葡萄糖＋果糖」雙源碳水膠，降低腸胃不適風險。
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2">
              {nutrition.nodes.map((n) => (
                <div
                  key={n.idx}
                  className="rounded-lg border border-white/10 bg-[#171e29] px-2.5 py-1.5 text-xs tabular-nums"
                >
                  <span className="text-amber-300 font-bold">#{n.idx}</span> {n.min} 分（{n.km} km）
                </div>
              ))}
            </div>
            <div className="text-xs text-slate-400 leading-relaxed">
              補水：<strong className="text-slate-200">{nutrition.heat.water}</strong> · 電解質：{nutrition.heat.electro}
            </div>
          </div>
        ) : null}

        {/* Linked Activity Telemetry */}
        {targetObj.realActivity ? (
          <div className="rounded-2xl border border-emerald-500/35 bg-[#11161e] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-emerald-300">實跑紀錄與分段遙測</h4>
              <span className="text-xs text-slate-400 tabular-nums">
                {targetObj.realActivity.distKm} km · {targetObj.realActivity.durationMin} 分
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div className="rounded-xl bg-[#171e29] p-2.5">
                <div className="text-[10px] text-slate-400">平均配速</div>
                <strong className="text-slate-100">{fmtPace(targetObj.realActivity.avgPaceSec)}/km</strong>
              </div>
              <div className="rounded-xl bg-[#171e29] p-2.5">
                <div className="text-[10px] text-slate-400">平均心率</div>
                <strong className="text-slate-100">{targetObj.realActivity.avgHR ?? '--'} bpm</strong>
              </div>
              <div className="rounded-xl bg-[#171e29] p-2.5">
                <div className="text-[10px] text-slate-400">訓練負荷</div>
                <strong className="text-slate-100">{targetObj.realActivity.load ?? '--'}</strong>
              </div>
            </div>
            {teleLoading ? (
              <div className="text-xs text-slate-400">正在分析分段串流資料…</div>
            ) : targetObj.realActivity.telemetry ? (
              <TelemetryChart tele={targetObj.realActivity.telemetry} isTm={Boolean(targetObj.realActivity.isIndoor || isTm)} />
            ) : (
              <div className="text-xs text-slate-500">尚無秒級分段串流（可確認 Intervals.icu 連線或透過 CSV 匯入）。</div>
            )}
          </div>
        ) : null}

        {/* AI Coach Pre-run & Post-run Panels */}
        {!isReadOnly ? (
          <div className="grid grid-cols-1 gap-3">
            <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-extrabold text-slate-100 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-emerald-400" /> AI 跑前戰術
                </h4>
                <button
                  type="button"
                  onClick={() => void handleRunPreAI()}
                  disabled={aiPreLoading}
                  className="px-3 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-xs font-bold text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-50"
                >
                  {aiPreLoading ? '分析中…' : targetObj.aiPreCache ? '重新產生' : '產生戰術'}
                </button>
              </div>
              {targetObj.aiPreCache?.text ? (
                <>
                  <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">{targetObj.aiPreCache.text}</p>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                    <span>{targetObj.aiPreCache.model} · {targetObj.aiPreCache.ts}</span>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => handleFeedbackThumb('pre', 'up')} aria-label="喜歡戰術" className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-emerald-400">
                        <ThumbsUp className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => handleFeedbackThumb('pre', 'down')} aria-label="調整風格" className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-rose-300">
                        <ThumbsDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-xs text-slate-500">結合天氣、睡眠與目標配速，為本堂課生成精簡的執行重點。</p>
              )}
              {showStyleBox === 'pre' ? (
                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-white/8">
                  {AI_STYLE_QUICK_TAGS.map((tag) => (
                    <button key={tag} type="button" onClick={() => handleStyleTag(tag)} className="px-2.5 py-1 rounded-full bg-white/8 text-[11px] text-slate-200 hover:bg-white/16">
                      {tag}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {isDone ? (
              <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-extrabold text-slate-100 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-sky-400" /> AI 跑後講評
                  </h4>
                  <button
                    type="button"
                    onClick={() => void handleRunPostAI()}
                    disabled={aiPostLoading}
                    className="px-3 py-1.5 rounded-full bg-sky-500/20 border border-sky-500/40 text-xs font-bold text-sky-300 hover:bg-sky-500/30 disabled:opacity-50"
                  >
                    {aiPostLoading ? '講評中…' : targetObj.aiPostCache ? '更新講評' : '產生講評'}
                  </button>
                </div>
                <textarea
                  value={postNoteDraft}
                  onChange={(e) => setPostNoteDraft(e.target.value)}
                  onBlur={() => {
                    if (postNoteDraft !== (targetObj.postFeedback || '')) {
                      updateState((d) => {
                        const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
                        if (wo) wo.postFeedback = postNoteDraft;
                      });
                    }
                  }}
                  placeholder="輸入主觀體感（選填，例如：第 4 趟小腿緊繃、後段順暢）"
                  rows={2}
                  className="w-full rounded-xl bg-[#171e29] border border-white/12 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                />
                {targetObj.aiPostCache?.text ? (
                  <>
                    <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">{targetObj.aiPostCache.text}</p>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                      <span>{targetObj.aiPostCache.model} · {targetObj.aiPostCache.ts}</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => handleFeedbackThumb('post', 'up')} aria-label="喜歡講評" className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-emerald-400">
                          <ThumbsUp className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => handleFeedbackThumb('post', 'down')} aria-label="調整講評風格" className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-rose-300">
                          <ThumbsDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                ) : null}
                {showStyleBox === 'post' ? (
                  <div className="flex flex-wrap gap-1.5 pt-2 border-t border-white/8">
                    {AI_STYLE_QUICK_TAGS.map((tag) => (
                      <button key={tag} type="button" onClick={() => handleStyleTag(tag)} className="px-2.5 py-1 rounded-full bg-white/8 text-[11px] text-slate-200 hover:bg-white/16">
                        {tag}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Complete Button */}
        {!isReadOnly ? (
          <button
            type="button"
            onClick={() => toggleCompleteWorkout(wIdx, woIdx)}
            className={`w-full h-12 rounded-full font-extrabold text-sm inline-flex items-center justify-center gap-2 transition active:scale-[0.98] ${
              targetObj.completed
                ? 'bg-[#171e29] border border-white/20 text-slate-100 hover:bg-[#1f2836]'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            <Check className="w-4 h-4" />
            {targetObj.completed ? '已完成（點擊改回未完成）' : '標記本堂已完成'}
          </button>
        ) : null}
      </div>
    </ModalShell>
  );
}
