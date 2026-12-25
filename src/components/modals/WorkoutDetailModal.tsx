import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CloudSun,
  Compass,
  Link2,
  MapPin,
  MoreVertical,
  RefreshCw,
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
  fetchRecentRunsForLinkingDetailed,
  silentSyncDayFromIntervals,
} from '../../services/intervals';
import {
  fetchEnvAndSleep,
  getTempTodayGpsLocation,
  resolveWorkoutLocation,
  searchCitiesOpenMeteo,
  type CityCandidate,
} from '../../services/weather';
import { resolveWorkoutWithArchive, saveToActivityArchive } from '../../services/storage';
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
  const [linkFromCache, setLinkFromCache] = useState(false);
  const [linkCacheReason, setLinkCacheReason] = useState('');

  const [teleLoading, setTeleLoading] = useState(false);
  const [aiPreLoading, setAiPreLoading] = useState(false);
  const [aiPostLoading, setAiPostLoading] = useState(false);
  const [sleepRefreshing, setSleepRefreshing] = useState(false);
  const [manualSleepInput, setManualSleepInput] = useState('');
  const [postNoteDraft, setPostNoteDraft] = useState('');
  const [showStyleBox, setShowStyleBox] = useState<'pre' | 'post' | null>(null);
  const [calibTags, setCalibTags] = useState<string[]>([]);
  const [calibNote, setCalibNote] = useState('');

  const isReadOnly = Boolean(activeWorkoutRef?.readOnlyPast);
  const targetObj = useMemo(() => {
    if (!activeWorkoutRef) return null;
    const raw = activeWorkoutRef.readOnlyPast
      ? state.pastPlans?.[activeWorkoutRef.readOnlyPast.planIdx]?.weeks?.[activeWorkoutRef.readOnlyPast.wIdx]?.workouts?.[activeWorkoutRef.readOnlyPast.woIdx] || null
      : state.weeks?.[activeWorkoutRef.wIdx]?.workouts?.[activeWorkoutRef.woIdx] || null;
    return raw ? resolveWorkoutWithArchive(state, raw) : null;
  }, [activeWorkoutRef, state]);

  const wIdx = activeWorkoutRef?.wIdx ?? 0;
  const woIdx = activeWorkoutRef?.woIdx ?? 0;
  const workoutKey = targetObj ? `${isReadOnly ? 'p' : 'c'}_${wIdx}_${woIdx}_${targetObj.id}_${targetObj.date}` : '';
  const isToday = targetObj?.date === todayStr();
  const isFutureDate = Boolean(targetObj?.date && targetObj.date > todayStr());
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

  const loadLinkCandidates = async () => {
    setLinkLoading(true);
    try {
      const res = await fetchRecentRunsForLinkingDetailed(state, 14, targetObj.realActivity?.id);
      setLinkCandidates(res.list);
      setLinkFromCache(res.fromCache);
      setLinkCacheReason(res.reason);
    } finally {
      setLinkLoading(false);
    }
  };

  const handleOpenLinkActivity = async () => {
    setMenuOpen(false);
    setLinkOpen(true);
    await loadLinkCandidates();
  };

  const handleLinkRun = async (run: RunActivity) => {
    const seq = openSeqRef.current;
    updateState(
      (d) => {
        const wk = d.weeks?.[wIdx];
        const wo = wk?.workouts?.[woIdx];
        if (!wk || !wo) return;
        const wasCompleted = Boolean(wo.completed);
        wo.realActivity = { ...run };
        wo.completed = true;
        delete wo.aiPostCache;
        if (!wasCompleted) {
          const sh = findMatchingShoe(d.shoes || [], wo);
          if (sh && run.distKm) sh.km = +((Number(sh.km) || 0) + run.distKm).toFixed(1);
        }
        saveToActivityArchive(d, wo);
        recomputeWeekLedgers(wk, d.raceType);
      },
      { markCloudDirty: true }
    );
    setLinkOpen(false);
    showToast('已連結活動！解析分段後可輸入體感並產生分析');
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
        const prevDist = wo.realActivity?.distKm || wo.distKm;
        if (wo.completed) {
          const sh = findMatchingShoe(d.shoes || [], wo);
          if (sh && prevDist) sh.km = Math.max(0, +((Number(sh.km) || 0) - prevDist).toFixed(1));
        }
        delete wo.realActivity;
        delete wo.aiPostCache;
        wo.completed = false;
        recomputeWeekLedgers(wk, d.raceType);
      },
      { markCloudDirty: true }
    );
    setLinkOpen(false);
    showToast('已解除活動連結');
  };

  const handleForceRefreshSleep = async () => {
    if (!state.icuId || !state.icuKey) {
      showToast('請先連線 Intervals.icu 帳號');
      return;
    }
    setSleepRefreshing(true);
    try {
      const today = todayStr();
      const res = await silentSyncDayFromIntervals(state, today);
      if (res.wellness && (res.wellness.sleepHrs != null || res.wellness.sleepScore != null)) {
        updateState((d) => {
          if (res.wellness?.sleepHrs != null) {
            d.wellness.sleepHrs = res.wellness.sleepHrs;
            d.wellness.updatedDates.sleep = today;
          }
          if (res.wellness?.sleepScore != null) {
            d.wellness.sleepScore = res.wellness.sleepScore;
            d.wellness.updatedDates.sleepScoreDate = today;
          }
          const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
          if (wo) delete wo.aiPreCache;
        });
        showToast('已抓取到今日最新睡眠數據！');
      } else {
        showToast('Intervals.icu 今日尚無睡眠紀錄（請先開啟 HealthFit 同步）');
      }
    } finally {
      setSleepRefreshing(false);
    }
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
        const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
        if (wo) delete wo.aiPreCache;
      },
      { markCloudDirty: true }
    );
    showToast(`已更新今日睡眠 ${num.toFixed(1)} 小時`);
  };

  const handleRunPreAI = async () => {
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

  const handleToggleCalibTag = (tag: string) => {
    setCalibTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const handleApplyCalibration = async (which: 'pre' | 'post') => {
    const note = calibNote.trim();
    if (!calibTags.length && !note) {
      showToast('請至少選一個標籤或輸入一句調整建議');
      return;
    }
    updateState(
      (d) => {
        const nextTags = [...d.aiStylePrefs.tags];
        calibTags.forEach((t) => {
          if (!nextTags.includes(t)) nextTags.push(t);
        });
        d.aiStylePrefs.tags = nextTags.slice(-8);
        if (note) {
          d.aiStylePrefs.notes = [...d.aiStylePrefs.notes, note].slice(-5);
        }
        const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
        if (wo) {
          wo.fb = 'calibrated';
          if (which === 'post') delete wo.aiPostCache;
          else delete wo.aiPreCache;
        }
      },
      { markCloudDirty: true }
    );
    setCalibTags([]);
    setCalibNote('');
    setShowStyleBox(null);
    showToast('已記憶教練風格偏好，正在重新撰寫...');
    if (which === 'post') await handleRunPostAI();
    else await handleRunPreAI();
  };

  const handleFeedbackThumb = (which: 'pre' | 'post', dir: 'up' | 'down') => {
    if (dir === 'up') {
      updateState((d) => {
        const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
        if (wo) wo.fb = 'up';
      });
      showToast('👍 已記錄，AI 教練會維持這個講評風格');
    } else {
      setCalibTags([]);
      setCalibNote('');
      setShowStyleBox(which);
    }
  };

  return (
    <ModalShell
      title={`${targetObj.date.slice(5)} · ${targetObj.day}`}
      onClose={closeWorkout}
      maxWidthClass="max-w-[480px]"
      rightSlot={
        !isReadOnly ? (
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="課表選單"
              className="w-[46px] h-[46px] rounded-full bg-[#171e29] border border-white/16 flex items-center justify-center text-[#f3f6fb] hover:bg-[#1f2836] active:scale-95 transition"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
            {menuOpen ? (
              <div className="absolute right-0 top-[54px] z-40 min-w-[218px] rounded-[16px] border border-white/16 bg-[rgba(24,31,43,0.98)] backdrop-blur-[18px] p-[6px] shadow-[0_18px_44px_rgba(0,0,0,0.72)]">
                <button
                  type="button"
                  onClick={handleToggleTreadmill}
                  className="w-full px-3 py-[11px] rounded-[11px] text-left text-[13.5px] font-bold text-[#f3f6fb] hover:bg-white/8 flex items-center justify-between gap-2.5"
                >
                  <span className="inline-flex items-center gap-2">
                    <Compass className="w-4 h-4 text-[#38bdf8]" />
                    {isTm ? '切回戶外路跑' : '跑步機模式 (1%)'}
                  </span>
                  <span className={`text-[10.5px] font-extrabold px-2 py-[2px] rounded-full ${isTm ? 'bg-[rgba(34,197,94,0.14)] text-[#22c55e]' : 'bg-white/10 text-[#8b96a8]'}`}>
                    {isTm ? 'ON' : 'OFF'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenLinkActivity}
                  className="w-full px-3 py-[11px] rounded-[11px] text-left text-[13.5px] font-bold text-[#f3f6fb] hover:bg-white/8 flex items-center gap-2"
                >
                  <Link2 className="w-4 h-4 text-[#22c55e]" />
                  {targetObj.realActivity ? '更換／解除連結活動' : '連結 Intervals.icu 活動'}
                </button>
                <button
                  type="button"
                  disabled={isFutureDate}
                  onClick={() => {
                    setMenuOpen(false);
                    toggleCompleteWorkout(wIdx, woIdx);
                  }}
                  className="w-full px-3 py-[11px] rounded-[11px] text-left text-[13.5px] font-bold text-[#f3f6fb] hover:bg-white/8 disabled:opacity-40 flex items-center gap-2"
                >
                  <Check className="w-4 h-4 text-[#f59e0b]" />
                  {targetObj.completed ? '取消手動完成' : '手動標記完成'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    void deleteWorkout(wIdx, woIdx);
                  }}
                  className="w-full px-3 py-3 mt-1 border-t border-white/8 text-left text-[13.5px] font-bold text-[#fda4af] hover:bg-rose-500/15 rounded-b-[11px] flex items-center gap-2"
                >
                  <Trash2 className="w-4 h-4" />
                  {targetObj.type === 'b-race' ? '取消 B 級賽事' : '刪除這堂課表'}
                </button>
              </div>
            ) : null}
          </div>
        ) : null
      }
    >
      <div className="space-y-4">
        {/* Kotcha-style Hero Header */}
        <div className="px-0.5 pt-1 pb-1">
          <div className="flex items-start justify-between gap-3 mb-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-extrabold tracking-[0.5px]">
                {targetObj.priorityLabel ? (
                  <span className={targetObj.type === 'b-race' ? 'text-[#38bdf8]' : targetObj.type === 'race' ? 'text-[#eab308]' : 'text-[#22c55e]'}>
                    {targetObj.priorityLabel}
                  </span>
                ) : null}
                {isTm ? (
                  <span className="inline-flex items-center px-2 py-[2px] rounded-full bg-[rgba(56,189,248,0.14)] border border-[rgba(56,189,248,0.38)] text-[#7dd3fc] text-[10.5px]">
                    跑步機 1% 坡
                  </span>
                ) : null}
                {isReadOnly ? <span className="text-[#f59e0b]">歷史存檔（唯讀）</span> : null}
              </div>
              <h3 className="text-[24px] font-black text-[#f3f6fb] leading-[1.2] mt-1">{targetObj.title}</h3>
            </div>
            <WorkoutBadge type={targetObj.type} completed={isDone} raceType={state.raceType} />
          </div>

          <div className="flex items-center gap-[18px] my-[10px] tabular-nums">
            <div>
              <small className="block text-[11px] text-[#8b96a8]">時長</small>
              <strong className="text-[18px] font-extrabold text-[#f3f6fb]">{fmtDur(targetObj.durationMin)}</strong>
            </div>
            <div className="border-l border-white/16 pl-[14px]">
              <small className="block text-[11px] text-[#8b96a8]">距離</small>
              <strong className="text-[18px] font-extrabold text-[#f3f6fb]">{targetObj.distKm} km</strong>
            </div>
            <div className="border-l border-white/16 pl-[14px]">
              <small className="block text-[11px] text-[#8b96a8]">{isTm ? '跑步機時速' : '目標配速'}</small>
              <strong className="text-[18px] font-extrabold text-[#22c55e]">{displayPace(targetObj.paceSec)}</strong>
              {!isTm && effectiveAdjSec > 0 ? (
                <div className="text-[10px] font-bold text-[#f59e0b]">含環境 +{effectiveAdjSec}s/km</div>
              ) : null}
            </div>
          </div>

          <div className="text-[12px] text-[#8b96a8] flex items-center gap-1.5 pt-1">
            <span>⌚</span>
            <span className="truncate">
              {targetObj.realActivity
                ? `已連結：${targetObj.realActivity.name || targetObj.realActivity.date}`
                : state.icuId
                  ? '已連結 Intervals.icu（點右上角 ⋯ 可手動連結活動）'
                  : '尚未連結 Intervals.icu'}
            </span>
          </div>

          {matchedShoe ? (
            <div className="text-[12px] text-[#8b96a8] flex items-center justify-between gap-2 pt-1">
              <span>
                建議跑鞋：<strong className="text-[#f3f6fb]">{matchedShoe.name}</strong>
              </span>
              <span className="tabular-nums">{matchedShoe.km.toFixed(1)} km · {matchedShoe.tags[0] || SHOE_CATEGORIES[0]}</span>
            </div>
          ) : null}
        </div>

        {/* Link Activity Drawer (matching original modalLinkActivity) */}
        {linkOpen && !isReadOnly ? (
          <div className="rounded-2xl border border-emerald-500/40 bg-[#11161e] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-slate-100">連結 Intervals.icu 活動（近 14 天）</h4>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadLinkCandidates()}
                  disabled={linkLoading}
                  title="重新抓取近 14 天紀錄"
                  aria-label="重新抓取"
                  className="w-8 h-8 rounded-full bg-white/8 flex items-center justify-center text-slate-200 hover:bg-white/15 disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${linkLoading ? 'animate-spin' : ''}`} />
                </button>
                <button type="button" onClick={() => setLinkOpen(false)} className="text-xs font-bold text-slate-400">
                  關閉
                </button>
              </div>
            </div>

            {linkFromCache && linkCacheReason ? (
              <div className="rounded-xl border border-amber-400/40 bg-amber-500/12 px-3 py-2 text-[11.5px] text-amber-200 leading-relaxed">
                ⚠ {linkCacheReason}。請至「我 → ⚙ 設定 → 連線與同步」確認編號與金鑰後再點右上角 ↻ 重抓。
              </div>
            ) : null}

            <div className="text-[12px] text-slate-400 leading-relaxed">
              選擇要配對至「<strong className="text-slate-100">{targetObj.title}</strong>（{targetObj.date || targetObj.day}）」的真實跑步紀錄：
            </div>

            {targetObj.realActivity?.id ? (
              <button
                type="button"
                onClick={handleUnlinkRun}
                className="w-full py-2.5 rounded-full bg-rose-500/15 border border-rose-400/40 text-xs font-bold text-rose-200 hover:bg-rose-500/25"
              >
                解除目前已連結的活動
              </button>
            ) : null}

            {linkLoading ? (
              <div className="text-xs text-slate-400 py-3 text-center">正在抓取近 14 天 Intervals.icu 跑步紀錄…</div>
            ) : linkCandidates.length === 0 ? (
              <div className="text-xs text-slate-400 py-3 text-center">近 14 天找不到跑步活動，請確認 Intervals.icu 已同步或匯入 CSV。</div>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {linkCandidates.map((run) => {
                  const isCurrent = Boolean(targetObj.realActivity?.id && run.id === targetObj.realActivity.id);
                  const sameDay = run.date === targetObj.date;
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
                        <strong className="text-[13px] text-slate-100 truncate">{run.name || '跑步'}</strong>
                        <span className={`text-[11px] font-bold shrink-0 ${isCurrent ? 'text-emerald-400' : 'text-slate-400'}`}>
                          {isCurrent ? '✓ 目前連結' : run.date}
                        </span>
                      </div>
                      <div className="text-[12px] text-slate-200 mt-1 tabular-nums">
                        {run.distKm} km · {fmtDur(run.durationMin)} · 均配 {fmtPace(run.avgPaceSec) || '--'}/km
                        {run.avgHR ? ` · 均心率 ${run.avgHR} bpm` : ''}
                      </div>
                      <div className="flex flex-wrap gap-1.5 mt-1.5 text-[10.5px] font-bold">
                        <span className={`px-2 py-0.5 rounded-full ${run.isIndoor ? 'bg-sky-500/15 text-sky-300' : 'bg-emerald-500/15 text-emerald-300'}`}>
                          {run.isIndoor ? '室內跑步機' : '戶外跑步'}
                        </span>
                        {sameDay ? <span className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">同日紀錄</span> : null}
                        {run.load ? <span className="px-2 py-0.5 rounded-full bg-white/8 text-slate-300">負荷 {run.load}</span> : null}
                        {run.rpe != null ? <span className="px-2 py-0.5 rounded-full bg-white/8 text-slate-300">RPE {run.rpe}</span> : null}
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

        {/* Kotcha-style Vertical Color-Bar INSTRUCTIONS Card */}
        <div className="rounded-[18px] border border-white/8 bg-[#11161e] p-4 space-y-3">
          <div className="text-[11px] font-extrabold text-[#8b96a8] tracking-[0.9px]">INSTRUCTIONS</div>
          {targetObj.lead ? (
            <div className="text-[13px] text-[#8b96a8] leading-[1.5] pb-1">{targetObj.lead}</div>
          ) : null}

          <div className="space-y-3">
            {(targetObj.steps || []).map((st, idx) => {
              const barColor =
                st.kind === 'prog'
                  ? (['bg-[#38bdf8]', 'bg-[#22c55e]', 'bg-[#f59e0b]', 'bg-[#f43f5e]'][(st.progIdx || 0) % 4])
                  : st.kind === 'interval'
                    ? 'bg-[#22c55e]'
                    : st.kind === 'float' || st.kind === 'strides'
                      ? 'bg-[#f59e0b]'
                      : st.kind === 'main'
                        ? 'bg-[#a855f7]'
                        : 'bg-white/85';
              const isTall = Boolean(st.repeat || st.kind === 'main' || st.kind === 'prog');
              return (
                <div key={`${st.kind}_${idx}`} className="flex items-stretch gap-3">
                  <div className={`w-1 rounded-full shrink-0 ${barColor} ${isTall ? 'min-h-[44px]' : 'min-h-[20px]'}`} />
                  <div className="flex-1 min-w-0">
                    {st.repeat ? (
                      <>
                        <span className="inline-block text-[11px] font-extrabold text-[#22c55e] bg-[rgba(34,197,94,0.14)] px-2 py-[2px] rounded-[6px] mb-1.5">
                          {st.repeat}× 重複
                        </span>
                        <div className="flex gap-[22px] items-center flex-wrap tabular-nums">
                          <div>
                            <small className="block text-[11px] text-[#8b96a8]">快跑 {st.workDur}</small>
                            <strong className="text-[19px] font-black text-[#f3f6fb]">{displayPace(st.paceSec)}</strong>
                          </div>
                          <div>
                            <small className="block text-[11px] text-[#8b96a8]">恢復 {st.restDur}</small>
                            <strong className="text-[16px] font-bold text-[#8b96a8]">
                              {st.restPaceSec ? displayPace(st.restPaceSec) : '慢跑／步行'}
                            </strong>
                          </div>
                        </div>
                      </>
                    ) : st.kind === 'prog' ? (
                      <>
                        <span className="inline-block text-[10.5px] font-extrabold text-[#7dd3fc] bg-[rgba(56,189,248,0.14)] px-2 py-[2px] rounded-[6px] mb-1">
                          {st.stepTitle || st.label || '漸進配速'}
                        </span>
                        <div className="flex items-baseline gap-3 tabular-nums">
                          {st.duration ? <strong className="text-[16px] font-extrabold text-[#f3f6fb]">{st.duration}</strong> : null}
                          {st.paceSec ? <strong className="text-[18px] font-black text-[#22c55e]">{displayPace(st.paceSec)}</strong> : null}
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-2 tabular-nums">
                        <span className="text-[13.5px] font-semibold text-[#f3f6fb]">
                          {st.stepTitle || st.label || st.duration || st.kind}
                          {st.duration && (st.stepTitle || st.label) ? (
                            <span className="text-[#8b96a8] font-semibold ml-1.5">{st.duration}</span>
                          ) : null}
                        </span>
                        {st.paceSec ? (
                          <strong className="text-[14px] font-extrabold text-[#22c55e] shrink-0">{displayPace(st.paceSec)}</strong>
                        ) : null}
                      </div>
                    )}
                    {st.note ? <div className="text-[11.5px] text-[#8b96a8] mt-1 leading-[1.45]">{st.note}</div> : null}
                  </div>
                </div>
              );
            })}
          </div>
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
            <div className="pt-2 border-t border-white/8 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-400">
                  今日睡眠：
                  <strong className="text-slate-100 ml-1">
                    {freshSleep.sleepHrs != null ? fmtSleep(freshSleep.sleepHrs) : '尚無資料'}
                  </strong>
                </div>
                <button
                  type="button"
                  disabled={sleepRefreshing}
                  onClick={() => void handleForceRefreshSleep()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/8 text-[11px] font-bold text-sky-300 hover:bg-white/14 disabled:opacity-40"
                >
                  <RefreshCw className={`w-3 h-3 ${sleepRefreshing ? 'animate-spin' : ''}`} />
                  {sleepRefreshing ? '抓取中…' : '重新抓取睡眠'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  step="0.1"
                  min="1"
                  max="16"
                  value={manualSleepInput}
                  onChange={(e) => setManualSleepInput(e.target.value)}
                  placeholder="手動輸入小時"
                  aria-label="今日睡眠時數"
                  className="flex-1 h-9 rounded-lg bg-[#171e29] border border-white/15 px-2.5 text-xs text-slate-100 tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleSaveManualSleep}
                  className="h-9 px-3.5 rounded-lg bg-white/10 text-xs font-bold text-slate-100 hover:bg-white/16"
                >
                  更新睡眠
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Kotcha-style Blue-Bordered NUTRITION Card */}
        {nutrition ? (
          <div className="rounded-[18px] border border-[rgba(56,189,248,0.28)] bg-[#11161e] p-[15px] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[12px] font-extrabold text-[#38bdf8] tracking-[0.8px] flex items-center gap-1.5">
                <Utensils className="w-3.5 h-3.5" /> NUTRITION 補給時間軸
              </h4>
              <span className="text-[11px] font-bold text-[#8b96a8]">{nutrition.heat.label}</span>
            </div>

            <div className="grid grid-cols-2 gap-[10px] tabular-nums">
              <div className="rounded-[12px] border border-white/8 bg-[#171e29] px-3 py-[10px]">
                <small className="block text-[11px] text-[#8b96a8]">建議能量膠</small>
                <strong className="block text-[20px] font-black text-[#f3f6fb] mt-0.5">{nutrition.gelCount} 包（{nutrition.totalCarbsG}g）</strong>
              </div>
              <div className="rounded-[12px] border border-white/8 bg-[#171e29] px-3 py-[10px]">
                <small className="block text-[11px] text-[#8b96a8]">補碳速率 / 消耗</small>
                <strong className="block text-[20px] font-black text-[#38bdf8] mt-0.5">{nutrition.actualRate} g/h</strong>
              </div>
            </div>

            <div className="flex h-[9px] rounded-full overflow-hidden gap-[2px]">
              <div className="bg-[#eab308]" style={{ flexGrow: 25 }} />
              <div className="bg-[#22c55e]" style={{ flexGrow: 45 }} />
              <div className="bg-[#38bdf8]" style={{ flexGrow: Math.max(10, Math.min(60, nutrition.actualRate)) }} />
            </div>

            <div className="rounded-[13px] border border-white/8 bg-white/[0.035] px-3 py-[10px]">
              <div className="flex items-center justify-between text-[12px] text-[#8b96a8]">
                <label htmlFor="gelCarbSlider">單包能量膠碳水</label>
                <strong className="text-[#22c55e] tabular-nums">{nutrition.gelCarbG} g / 包</strong>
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
                className="w-full accent-[#22c55e] mt-2"
              />
              <div className="flex gap-1.5 mt-2">
                {[20, 25, 30, 40].map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => updateState((d) => { d.prefGelCarbG = g; })}
                    className={`flex-1 py-[5px] rounded-full text-[11.5px] font-bold border transition ${
                      (state.prefGelCarbG || 25) === g
                        ? 'bg-[rgba(34,197,94,0.14)] border-[rgba(34,197,94,0.55)] text-[#22c55e]'
                        : 'bg-[#171e29] border-white/8 text-[#8b96a8]'
                    }`}
                  >
                    {g}g
                  </button>
                ))}
              </div>
            </div>

            {nutrition.needDualCarb ? (
              <div className="rounded-[10px] border border-[rgba(245,158,11,0.34)] bg-[rgba(245,158,11,0.11)] px-[10px] py-2 text-[11.5px] text-[#fcd34d] leading-[1.45]">
                提醒：此補給密度建議選用「葡萄糖＋果糖」雙源碳水膠，降低腸胃不適風險。
              </div>
            ) : null}

            <div className="relative pl-[22px] space-y-2 before:content-[''] before:absolute before:left-[7px] before:top-2 before:bottom-2 before:w-[2px] before:bg-[linear-gradient(180deg,#38bdf8,#22c55e)] before:opacity-55">
              {nutrition.nodes.map((n) => (
                <div key={n.idx} className="relative pt-0.5 tabular-nums">
                  <span className="absolute -left-[19px] top-[7px] w-[10px] h-[10px] rounded-full bg-[#07090d] border-[2.5px] border-white" />
                  <div className="flex items-baseline justify-between gap-2">
                    <strong className="text-[14px] font-black text-[#f3f6fb]">#{n.idx} · {n.min} 分</strong>
                    <span className="text-[12.5px] font-bold text-[#38bdf8]">{n.km} km</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-white/8 text-[12px] text-[#8b96a8] leading-relaxed">
              補水：<strong className="text-[#f3f6fb]">{nutrition.heat.water}</strong> · 電解質：{nutrition.heat.electro}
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

        {/* Dual-state COACHING Panels (v15.3.2 blue pre / amber manual / green post) */}
        {!isReadOnly ? (
          <div className="grid grid-cols-1 gap-3">
            <div className="rounded-[18px] border border-[rgba(56,189,248,0.32)] bg-[linear-gradient(135deg,rgba(56,189,248,0.09),#11161e)] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-[13px] font-extrabold text-[#f3f6fb] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#38bdf8]" /> AI 跑前戰術
                </h4>
                <button
                  type="button"
                  onClick={() => void handleRunPreAI()}
                  disabled={aiPreLoading}
                  className="px-3 py-1 rounded-full bg-white/8 border border-white/10 text-[11px] font-bold text-[#f3f6fb] disabled:opacity-50"
                >
                  {aiPreLoading ? '分析中…' : targetObj.aiPreCache ? '重新產生' : '產生戰術'}
                </button>
              </div>
              {targetObj.aiPreCache?.text ? (
                <>
                  <p className="text-[13px] text-[#f3f6fb] leading-[1.6] whitespace-pre-wrap">{targetObj.aiPreCache.text}</p>
                  <div className="flex items-center justify-between text-[11px] text-[#8b96a8] pt-1">
                    <span>{targetObj.aiPreCache.model} · {targetObj.aiPreCache.ts}</span>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => handleFeedbackThumb('pre', 'up')} aria-label="喜歡戰術" className="w-8 h-8 rounded-full bg-white/6 border border-white/8 flex items-center justify-center text-[#8b96a8] hover:text-[#22c55e]">
                        <ThumbsUp className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => handleFeedbackThumb('pre', 'down')} aria-label="調整風格" className="w-8 h-8 rounded-full bg-white/6 border border-white/8 flex items-center justify-center text-[#8b96a8] hover:text-[#f43f5e]">
                        <ThumbsDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <p className="text-[12px] text-[#8b96a8]">結合天氣、睡眠與目標配速，為本堂課生成精簡的執行重點。</p>
              )}
              {showStyleBox === 'pre' ? (
                <div className="space-y-2 pt-2 border-t border-white/8">
                  <div className="text-[11px] font-bold text-slate-300">調整 AI 教練風格（可複選）</div>
                  <div className="flex flex-wrap gap-1.5">
                    {AI_STYLE_QUICK_TAGS.map((tag) => {
                      const active = calibTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => handleToggleCalibTag(tag)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                            active
                              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                              : 'bg-white/8 border-transparent text-[#f3f6fb] hover:bg-white/14'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    value={calibNote}
                    onChange={(e) => setCalibNote(e.target.value)}
                    placeholder="選填：輸入一句調整建議（例如：多講配速執行）"
                    className="w-full h-9 rounded-lg bg-black/30 border border-white/15 px-2.5 text-xs text-slate-100"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setShowStyleBox(null)}
                      className="px-3 py-1.5 rounded-full bg-white/8 text-[11px] font-bold text-slate-300"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleApplyCalibration('pre')}
                      className="flex-1 py-1.5 rounded-full bg-emerald-500 text-slate-950 text-[11px] font-extrabold"
                    >
                      ✓ 套用偏好並重寫這篇
                    </button>
                  </div>
                </div>
              ) : null}
            </div>

            {isDone ? (
              <div
                className={`rounded-[18px] border p-4 space-y-2.5 ${
                  targetObj.realActivity
                    ? 'border-[rgba(34,197,94,0.55)] bg-[linear-gradient(135deg,rgba(34,197,94,0.14),#11161e)]'
                    : 'border-[rgba(245,158,11,0.36)] bg-[linear-gradient(135deg,rgba(245,158,11,0.09),#11161e)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[13px] font-extrabold text-[#f3f6fb] flex items-center gap-1.5">
                    <Sparkles className={`w-4 h-4 ${targetObj.realActivity ? 'text-[#22c55e]' : 'text-[#f59e0b]'}`} />
                    {targetObj.realActivity ? 'AI 跑後講評' : '體感筆記（待連結實跑活動）'}
                  </h4>
                  <button
                    type="button"
                    onClick={() => void handleRunPostAI()}
                    disabled={aiPostLoading}
                    className="px-3 py-1 rounded-full bg-white/8 border border-white/10 text-[11px] font-bold text-[#f3f6fb] disabled:opacity-50"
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
                  className="w-full rounded-[12px] bg-black/30 border border-white/16 px-3 py-2.5 text-[13px] text-[#f3f6fb] placeholder:text-[#5d6778] focus:outline-none focus:border-[#22c55e]"
                />
                {targetObj.aiPostCache?.text ? (
                  <>
                    <p className="text-[13px] text-[#f3f6fb] leading-[1.6] whitespace-pre-wrap">{targetObj.aiPostCache.text}</p>
                    <div className="flex items-center justify-between text-[11px] text-[#8b96a8] pt-1">
                      <span>{targetObj.aiPostCache.model} · {targetObj.aiPostCache.ts}</span>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => handleFeedbackThumb('post', 'up')} aria-label="喜歡講評" className="w-8 h-8 rounded-full bg-white/6 border border-white/8 flex items-center justify-center text-[#8b96a8] hover:text-[#22c55e]">
                          <ThumbsUp className="w-3.5 h-3.5" />
                        </button>
                        <button type="button" onClick={() => handleFeedbackThumb('post', 'down')} aria-label="調整講評風格" className="w-8 h-8 rounded-full bg-white/6 border border-white/8 flex items-center justify-center text-[#8b96a8] hover:text-[#f43f5e]">
                          <ThumbsDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                ) : null}
                {showStyleBox === 'post' ? (
                  <div className="space-y-2 pt-2 border-t border-white/8">
                    <div className="text-[11px] font-bold text-slate-300">調整 AI 教練風格（可複選）</div>
                    <div className="flex flex-wrap gap-1.5">
                      {AI_STYLE_QUICK_TAGS.map((tag) => {
                        const active = calibTags.includes(tag);
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => handleToggleCalibTag(tag)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition ${
                              active
                                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                                : 'bg-white/8 border-transparent text-[#f3f6fb] hover:bg-white/14'
                            }`}
                          >
                            {tag}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={calibNote}
                      onChange={(e) => setCalibNote(e.target.value)}
                      placeholder="選填：輸入一句調整建議（例如：多分析心率飄移）"
                      className="w-full h-9 rounded-lg bg-black/30 border border-white/15 px-2.5 text-xs text-slate-100"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setShowStyleBox(null)}
                        className="px-3 py-1.5 rounded-full bg-white/8 text-[11px] font-bold text-slate-300"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleApplyCalibration('post')}
                        className="flex-1 py-1.5 rounded-full bg-emerald-500 text-slate-950 text-[11px] font-extrabold"
                      >
                        ✓ 套用偏好並重寫這篇
                      </button>
                    </div>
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
            disabled={isFutureDate}
            onClick={() => toggleCompleteWorkout(wIdx, woIdx)}
            className={`w-full h-12 rounded-full font-extrabold text-[14px] inline-flex items-center justify-center gap-2 transition active:scale-[0.98] disabled:opacity-40 ${
              targetObj.completed
                ? 'bg-[#171e29] border border-white/16 text-[#f3f6fb]'
                : 'bg-[#22c55e] text-[#052e16]'
            }`}
          >
            <Check className="w-4 h-4" />
            {isFutureDate
              ? '未來課表（尚不可提前標記完成）'
              : targetObj.completed
                ? '已完成（點擊改回未完成）'
                : '標記本堂已完成'}
          </button>
        ) : null}
      </div>
    </ModalShell>
  );
}
