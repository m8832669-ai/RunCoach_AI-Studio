import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type {
  AppState,
  CloudBundle,
  EnvData,
  ReviewType,
  TabId,
  WeekTemplateRole,
  WorkoutItem,
} from '../types';
import { addDays, fmtPace, getISOWeekKey, todayStr } from '../core/dates';
import { applyWeeklyCoachSettlement, buildWorkoutProposal } from '../core/calibration';
import { buildTemplateFromRunDays, findMatchingShoe, normalizeRunDaysState, normalizeWeeklyPeriodId } from '../core/reviews';
import { computeReadiness, determineTier, getDerivedMarathonPaceAndDur, getPlanPaceSet, verifyPaceLadderMonotonic } from '../core/runnerProfile';
import {
  buildTrainingPlan,
  evaluatePlanCapacity,
  hasRealPaceData,
  rebuildFutureKeepingCompleted,
  recomputeWeekLedgers,
  refreshPlanMetadata,
} from '../core/scheduler';
import { applyChatProposalToState } from '../ai/chatProposals';
import {
  archiveCurrentPlan,
  exportSafeBackupJson,
  loadState,
  parseBackupJsonText,
  saveState,
  saveToActivityArchive,
} from '../services/storage';
import {
  autoLinkRunCoachActivities,
  autoPushPlanToIntervals,
  deleteSingleIcuWorkout,
  syncIntervalsICU,
} from '../services/intervals';
import {
  applyCloudBundleToLocal,
  connectGitHubGist,
  pullFromGitHubGist,
  pushToGitHubGist,
} from '../services/gistSync';
import { parseHealthFitCsv } from '../core/telemetry';
import { validateKeyPlacement } from '../core/security';

export interface ActiveWorkoutRef {
  wIdx: number;
  woIdx: number;
  readOnlyPast?: { planIdx: number; wIdx: number; woIdx: number };
}

export interface ActiveReviewRef {
  type: ReviewType;
  periodId: string;
  pastPlanIdx?: number;
  autoGenerate?: boolean;
  openToken?: number;
}

export type ModalId =
  | null
  | 'workout'
  | 'linkActivity'
  | 'reorder'
  | 'preview'
  | 'singleWeekPreview'
  | 'paces'
  | 'hrz'
  | 'meSettings'
  | 'account'
  | 'shoes'
  | 'pastPlan'
  | 'review'
  | 'onboarding'
  | 'deleteBRace'
  | 'cloudConflict'
  | 'chat';

interface AppContextValue {
  state: AppState;
  activeTab: TabId;
  setActiveTab: (t: TabId) => void;
  toastMsg: string;
  showToast: (msg: string) => void;
  syncStatus: 'idle' | 'ok' | 'busy' | 'err';
  syncLabel: string;
  updateState: (updater: (draft: AppState) => void, opts?: { clearSecrets?: string[]; markCloudDirty?: boolean; rebuild?: boolean }) => void;
  mutateAndSave: (next: AppState, opts?: { clearSecrets?: string[]; markCloudDirty?: boolean }) => void;
  // Modals
  activeWorkoutRef: ActiveWorkoutRef | null;
  openWorkout: (wIdx: number, woIdx: number, pastRef?: { planIdx: number; wIdx: number; woIdx: number }) => void;
  closeWorkout: () => void;
  activeReviewRef: ActiveReviewRef | null;
  openReview: (type: ReviewType, periodId?: string, pastPlanIdx?: number, opts?: { autoGenerate?: boolean }) => void;
  closeReview: () => void;
  openModal: ModalId;
  setOpenModal: (m: ModalId) => void;
  singlePreviewWeekIdx: number;
  openSingleWeekPreview: (wIdx: number) => void;
  selectedPastPlanIdx: number;
  openPastPlan: (idx: number) => void;
  onboardingMode: 'onboarding' | 'newPlan';
  openNewPlanWizard: () => void;
  openOnboardingModal: () => void;
  pendingConflictBundle: CloudBundle | null;
  resolveConflict: (choice: 'cloud' | 'local') => Promise<void>;
  // Actions
  selectWeek: (idx: number) => void;
  toggleCompleteWorkout: (wIdx: number, woIdx: number) => void;
  acceptProposal: (wIdx: number, woIdx: number, envData: EnvData | null) => void;
  dismissProposal: (wIdx: number, woIdx: number) => void;
  undoProposal: (wIdx: number, woIdx: number) => void;
  deleteWorkout: (wIdx: number, woIdx: number) => Promise<void>;
  confirmCancelBRace: (mode: 'restore' | 'rest') => Promise<void>;
  clearBRaceFromPlan: () => void;
  acceptChatProposal: (propId: string) => void;
  dismissChatProposal: (propId: string) => void;
  saveReorderedWeek: (wIdx: number, reordered: WorkoutItem[], vacatedDates?: string[]) => void;
  rebuildPlanFromSettings: (isFresh?: boolean) => void;
  syncFromIcu: (silent?: boolean) => Promise<void>;
  pushToCloud: (silent?: boolean) => Promise<void>;
  pullFromCloud: (silent?: boolean) => Promise<void>;
  connectCloud: () => Promise<void>;
  downloadSafeBackup: () => void;
  importBackupFile: (file: File) => Promise<void>;
  importHealthFitCsvFiles: (files: FileList | File[]) => Promise<void>;
  updateSecretField: (field: 'icuId' | 'icuKey' | 'geminiKey' | 'ghToken' | 'ghGistId', value: string) => { ok: boolean; msg?: string };
  clearSecretField: (field: 'icuId' | 'icuKey' | 'geminiKey' | 'ghToken' | 'ghGistId') => void;
  updateWeekTemplate: (nextTpl: WeekTemplateRole[]) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function cloneState(st: AppState): AppState {
  return JSON.parse(JSON.stringify(st)) as AppState;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppState>(() => {
    const loaded = refreshPlanMetadata(loadState());
    autoLinkRunCoachActivities(loaded);
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    if (params?.get('autostart') === '1') {
      loaded.onboardingDone = true;
    }
    return loaded;
  });
  const stateRef = useRef(state);
  stateRef.current = state;

  const [activeTab, setActiveTab] = useState<TabId>('run');
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef<number | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'ok' | 'busy' | 'err'>(() =>
    state.lastSync ? 'ok' : state.lastSyncError ? 'err' : 'idle'
  );
  const [syncLabel, setSyncLabel] = useState(() => (state.lastSync ? `已同步 ${state.lastSync}` : '本機模式'));

  const [openModal, setOpenModal] = useState<ModalId>(() => {
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    if (params?.get('autostart') === '1') return null;
    if (state.ghToken && state.ghGistId) return null;
    return !state.onboardingDone && (!state.weeks || !state.weeks.length) ? 'onboarding' : null;
  });
  const [onboardingMode, setOnboardingMode] = useState<'onboarding' | 'newPlan'>('onboarding');
  const [activeWorkoutRef, setActiveWorkoutRef] = useState<ActiveWorkoutRef | null>(null);
  const [activeReviewRef, setActiveReviewRef] = useState<ActiveReviewRef | null>(null);
  const [singlePreviewWeekIdx, setSinglePreviewWeekIdx] = useState(0);
  const [selectedPastPlanIdx, setSelectedPastPlanIdx] = useState(0);
  const [pendingConflictBundle, setPendingConflictBundle] = useState<CloudBundle | null>(null);
  const pushTimerRef = useRef<number | null>(null);
  const lastCloudCheckMsRef = useRef<number>(0);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(''), 2600);
  }, []);

  const commitState = useCallback(
    (next: AppState, opts: { clearSecrets?: string[]; markCloudDirty?: boolean } = {}) => {
      if (opts.markCloudDirty) {
        next.cloudDirty = true;
        next.localUpdatedAt = new Date().toISOString();
      }
      stateRef.current = next;
      setState(next);
      saveState(next, opts.clearSecrets || []);
      if (opts.markCloudDirty && next.ghToken && next.ghGistId) {
        if (pushTimerRef.current) window.clearTimeout(pushTimerRef.current);
        pushTimerRef.current = window.setTimeout(() => {
          void pushToGitHubGist(stateRef.current)
            .then((res) => {
              if (res.conflict) {
                setPendingConflictBundle(res.conflict);
                setOpenModal('cloudConflict');
              } else {
                const updated = cloneState(stateRef.current);
                updated.cloudBaseRev = res.rev;
                updated.cloudDirty = false;
                updated.cloudLastSync = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
                updated.cloudLastError = '';
                stateRef.current = updated;
                setState(updated);
                saveState(updated);
              }
            })
            .catch(() => {
              // stay silent on background debounced push
            });
        }, 4500);
      }
    },
    []
  );

  const updateState = useCallback(
    (updater: (draft: AppState) => void, opts: { clearSecrets?: string[]; markCloudDirty?: boolean; rebuild?: boolean } = {}) => {
      const draft = cloneState(stateRef.current);
      updater(draft);
      if (opts.rebuild) {
        rebuildFutureKeepingCompleted(draft);
        applyWeeklyCoachSettlement(draft);
        draft.planDirty = false;
      }
      commitState(draft, opts);
    },
    [commitState]
  );

  const mutateAndSave = useCallback(
    (next: AppState, opts: { clearSecrets?: string[]; markCloudDirty?: boolean } = {}) => {
      commitState(next, opts);
    },
    [commitState]
  );

  // Register lightweight window.runCoachSelfCheck for power users
  useEffect(() => {
    const win = window as unknown as { runCoachSelfCheck?: () => unknown };
    win.runCoachSelfCheck = () => {
      const st = stateRef.current;
      const paces = getPlanPaceSet(st);
      const mp = getDerivedMarathonPaceAndDur(st);
      const tier = determineTier(st.raceType, mp.durMin);
      return {
        tier,
        paceLadderMonotonic: verifyPaceLadderMonotonic(paces),
        weeks: st.weeks?.length || 0,
        readiness: computeReadiness(st.wellness),
        mp: mp.pace,
        predMin: mp.durMin,
      };
    };
    return () => {
      delete win.runCoachSelfCheck;
    };
  }, []);

  const selectWeek = useCallback(
    (idx: number) => {
      updateState((d) => {
        const max = Math.max(0, (d.weeks?.length || 1) - 1);
        d.selectedWeekIdx = Math.max(0, Math.min(max, idx));
      });
    },
    [updateState]
  );

  const openWorkout = useCallback((wIdx: number, woIdx: number, pastRef?: { planIdx: number; wIdx: number; woIdx: number }) => {
    setActiveWorkoutRef({ wIdx, woIdx, readOnlyPast: pastRef });
    setOpenModal('workout');
  }, []);

  const closeWorkout = useCallback(() => {
    setOpenModal(null);
    setActiveWorkoutRef(null);
  }, []);

  const openReview = useCallback(
    (type: ReviewType, periodId?: string, pastPlanIdx?: number, opts?: { autoGenerate?: boolean }) => {
      const today = todayStr();
      let pid = periodId ? String(periodId).trim() : '';
      if (!pid) {
        if (type === 'weekly') pid = getISOWeekKey(today);
        else if (type === 'monthly') {
          const dd = Number(today.slice(8, 10));
          const dt = new Date(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 - (dd <= 5 ? 1 : 0), 1);
          pid = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
        } else {
          pid = today.slice(0, 4);
        }
      } else if (type === 'weekly') {
        pid = normalizeWeeklyPeriodId(pid);
      }
      setActiveReviewRef({
        type,
        periodId: pid,
        pastPlanIdx,
        autoGenerate: opts?.autoGenerate,
        openToken: Date.now(),
      });
      setOpenModal('review');
    },
    []
  );

  const closeReview = useCallback(() => {
    setOpenModal(null);
    setActiveReviewRef(null);
  }, []);

  const openSingleWeekPreview = useCallback((wIdx: number) => {
    setSinglePreviewWeekIdx(wIdx);
    setOpenModal('singleWeekPreview');
  }, []);

  const openPastPlan = useCallback((idx: number) => {
    setSelectedPastPlanIdx(idx);
    setOpenModal('pastPlan');
  }, []);

  const openNewPlanWizard = useCallback(() => {
    setOnboardingMode('newPlan');
    setOpenModal('onboarding');
  }, []);

  const openOnboardingModal = useCallback(() => {
    setOnboardingMode('onboarding');
    setOpenModal('onboarding');
  }, []);

  const toggleCompleteWorkout = useCallback(
    (wIdx: number, woIdx: number) => {
      const target = stateRef.current.weeks?.[wIdx]?.workouts?.[woIdx];
      if (!target) return;
      if (target.date && target.date > todayStr()) {
        showToast('未來日期課表不可提前標記完成');
        return;
      }
      let toastText = '已取消完成';
      updateState(
        (d) => {
          const w = d.weeks?.[wIdx];
          const wo = w?.workouts?.[woIdx];
          if (!w || !wo) return;
          wo.completed = !wo.completed;
          const sh = findMatchingShoe(d.shoes || [], wo);
          if (sh && wo.distKm) {
            sh.km = Math.max(0, +((Number(sh.km) || 0) + (wo.completed ? wo.distKm : -wo.distKm)).toFixed(1));
          }
          if (wo.realActivity) saveToActivityArchive(d, wo);
          recomputeWeekLedgers(w, d.raceType);
          toastText = wo.completed
            ? sh
              ? `已手動標記完成，${sh.name} 里程 +${wo.distKm} km`
              : '已手動標記完成（等待裝置同步）'
            : '已取消完成';
        },
        { markCloudDirty: true }
      );
      showToast(toastText);
    },
    [updateState, showToast]
  );

  const acceptProposal = useCallback(
    (wIdx: number, woIdx: number, envData: EnvData | null) => {
      updateState(
        (d) => {
          const w = d.weeks?.[wIdx];
          const wo = w?.workouts?.[woIdx];
          if (!w || !wo) return;
          const prop = buildWorkoutProposal(wo, envData, d);
          if (!prop) return;
          wo.originalSnapshot = {
            date: wo.date,
            day: wo.day,
            title: wo.title,
            type: wo.type,
            durationMin: wo.durationMin,
            distKm: wo.distKm,
            paceSec: wo.paceSec,
            pace: wo.pace,
            steps: JSON.parse(JSON.stringify(wo.steps || [])),
          };
          wo.durationMin = prop.next.durationMin;
          wo.distKm = prop.next.distKm;
          wo.paceSec = prop.next.paceSec;
          wo.pace = fmtPace(prop.next.paceSec);
          wo.steps = JSON.parse(JSON.stringify(prop.next.steps));
          wo.proposalAccepted = true;
          wo.proposalDismissed = false;
          wo.autoCoachNote = prop.intro;
          recomputeWeekLedgers(w, d.raceType);
        },
        { markCloudDirty: true }
      );
      showToast('已套用今日建議調整');
    },
    [updateState, showToast]
  );

  const dismissProposal = useCallback(
    (wIdx: number, woIdx: number) => {
      updateState((d) => {
        const wo = d.weeks?.[wIdx]?.workouts?.[woIdx];
        if (!wo) return;
        wo.proposalDismissed = true;
      });
      showToast('已保留原定課表');
    },
    [updateState, showToast]
  );

  const undoProposal = useCallback(
    (wIdx: number, woIdx: number) => {
      updateState(
        (d) => {
          const w = d.weeks?.[wIdx];
          const wo = w?.workouts?.[woIdx];
          if (!w || !wo || !wo.originalSnapshot) return;
          const snap = wo.originalSnapshot;
          wo.durationMin = snap.durationMin;
          wo.distKm = snap.distKm;
          if (snap.paceSec) wo.paceSec = snap.paceSec;
          if (snap.pace) wo.pace = snap.pace;
          wo.steps = JSON.parse(JSON.stringify(snap.steps || []));
          wo.proposalAccepted = false;
          delete wo.originalSnapshot;
          delete wo.autoCoachNote;
          recomputeWeekLedgers(w, d.raceType);
        },
        { markCloudDirty: true }
      );
      showToast('已還原原課表');
    },
    [updateState, showToast]
  );

  const deleteWorkout = useCallback(
    async (wIdx: number, woIdx: number) => {
      const target = stateRef.current.weeks?.[wIdx]?.workouts?.[woIdx];
      if (!target) return;
      if (target.type === 'b-race') {
        setOpenModal('deleteBRace');
        return;
      }
      if (stateRef.current.icuId && stateRef.current.icuKey) {
        void deleteSingleIcuWorkout(stateRef.current, target);
      }
      updateState(
        (d) => {
          const w = d.weeks?.[wIdx];
          if (!w) return;
          w.workouts.splice(woIdx, 1);
          if (target.date && !d.restOverrideDates.includes(target.date)) {
            d.restOverrideDates.push(target.date);
          }
          recomputeWeekLedgers(w, d.raceType);
        },
        { markCloudDirty: true }
      );
      closeWorkout();
      showToast('已將當天改為休跑日');
    },
    [updateState, closeWorkout, showToast]
  );

  const confirmCancelBRace = useCallback(
    async (mode: 'restore' | 'rest') => {
      const ref = activeWorkoutRef;
      const curState = stateRef.current;
      const targetWo = ref && !ref.readOnlyPast ? curState.weeks?.[ref.wIdx]?.workouts?.[ref.woIdx] : null;
      const bDate = targetWo?.date || curState.bRaceDate || '';

      if (mode === 'rest' && targetWo && curState.icuId && curState.icuKey) {
        void deleteSingleIcuWorkout(curState, targetWo);
      }

      updateState(
        (d) => {
          d.bRace = '';
          d.bRaceDate = '';
          if (mode === 'restore') {
            if (bDate && Array.isArray(d.restOverrideDates)) {
              d.restOverrideDates = d.restOverrideDates.filter((dt) => dt !== bDate);
            }
            rebuildFutureKeepingCompleted(d);
            applyWeeklyCoachSettlement(d);
            d.planDirty = false;
          } else {
            if (bDate) {
              d.restOverrideDates = Array.isArray(d.restOverrideDates) ? d.restOverrideDates : [];
              if (!d.restOverrideDates.includes(bDate)) d.restOverrideDates.push(bDate);
            }
            d.weeks.forEach((w) => {
              const before = w.workouts.length;
              w.workouts = w.workouts.filter((x) => x.type !== 'b-race' && (!bDate || x.date !== bDate));
              if (w.workouts.length !== before) {
                w.hasBRace = false;
                const baseName =
                  w.phaseKey === 'taper'
                    ? '減量調整週'
                    : w.phaseKey === 'specific'
                      ? '專項高峰週'
                      : w.phaseKey === 'build'
                        ? '門檻建構週'
                        : '基礎打底週';
                w.subtitle = (w.blockLabel ? `${w.blockLabel} · ` : '') + baseName;
                recomputeWeekLedgers(w, d.raceType);
              }
            });
          }
        },
        { markCloudDirty: true }
      );
      if (mode === 'restore' && stateRef.current.icuId && stateRef.current.icuKey) {
        void autoPushPlanToIntervals(stateRef.current, bDate ? [bDate] : []).catch(() => {});
      }
      setOpenModal(null);
      setActiveWorkoutRef(null);
      showToast(mode === 'restore' ? '已取消 B 級賽事，該週已還原正常課表' : '已取消 B 級賽事，當天改為休跑');
    },
    [activeWorkoutRef, updateState, showToast]
  );

  const clearBRaceFromPlan = useCallback(() => {
    const prevDate = stateRef.current.bRaceDate;
    updateState(
      (d) => {
        d.bRace = '';
        d.bRaceDate = '';
        if (prevDate && Array.isArray(d.restOverrideDates)) {
          d.restOverrideDates = d.restOverrideDates.filter((dt) => dt !== prevDate);
        }
        if (d.weeks?.length) {
          rebuildFutureKeepingCompleted(d);
          applyWeeklyCoachSettlement(d);
          d.planDirty = false;
        }
      },
      { markCloudDirty: true }
    );
    if (stateRef.current.icuId && stateRef.current.icuKey) {
      void autoPushPlanToIntervals(stateRef.current, prevDate ? [prevDate] : []).catch(() => {});
    }
    showToast('已清除 B 級賽事並還原該週課表');
  }, [updateState, showToast]);

  const acceptChatProposal = useCallback(
    (propId: string) => {
      updateState(
        (d) => {
          const msg = d.chat.find((m) => m.proposal?.id === propId);
          if (msg?.proposal && msg.proposal.status === 'pending') {
            applyChatProposalToState(d, msg.proposal);
          }
        },
        { markCloudDirty: true }
      );
      showToast('已套用教練調整提案');
    },
    [updateState, showToast]
  );

  const dismissChatProposal = useCallback(
    (propId: string) => {
      updateState((d) => {
        const msg = d.chat.find((m) => m.proposal?.id === propId);
        if (msg?.proposal) msg.proposal.status = 'dismissed';
      });
      showToast('已略過提案');
    },
    [updateState, showToast]
  );

  const saveReorderedWeek = useCallback(
    (wIdx: number, reordered: WorkoutItem[], vacatedDates: string[] = []) => {
      updateState(
        (d) => {
          const w = d.weeks?.[wIdx];
          if (!w) return;
          w.workouts = reordered.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
          recomputeWeekLedgers(w, d.raceType);
        },
        { markCloudDirty: true }
      );
      if (stateRef.current.icuId && stateRef.current.icuKey) {
        void autoPushPlanToIntervals(stateRef.current, vacatedDates).catch(() => {});
      }
      setOpenModal(null);
      showToast(
        stateRef.current.icuId && stateRef.current.icuKey
          ? '已儲存課表日期調換並同步手錶'
          : '已儲存本週排課順序'
      );
    },
    [updateState, showToast]
  );

  const rebuildPlanFromSettings = useCallback(
    (isFresh = false) => {
      const cur = cloneState(stateRef.current);
      normalizeRunDaysState(cur);
      const previewPaces = getPlanPaceSet(cur);
      const capCheck = evaluatePlanCapacity({
        raceType: cur.raceType,
        intensity: cur.intensity,
        weekTemplate: cur.weekTemplate,
        initMileage: Math.max(0, Number(cur.initMileage) || 0),
        initLongRun: Math.max(0, Number(cur.initLongRun) || 0),
        paces: previewPaces,
        hasRealPace: hasRealPaceData(cur.paces),
      });
      if (!capCheck.ok && (cur.initMileage || cur.initLongRun)) {
        showToast(capCheck.blockers[0]?.message || '目前跑量設定超出安全上限，請先調整');
        return;
      }
      updateState(
        (d) => {
          if (isFresh && d.weeks.length) {
            archiveCurrentPlan(d, 'cancelled');
            d.weeks = [];
            d.restOverrideDates = [];
            d.lastSettledWeekKey = '';
            d.planCreatedAt = todayStr();
          }
          normalizeRunDaysState(d);
          if (isFresh) {
            d.weeks = buildTrainingPlan(d, { isFreshCreate: true });
            d.currentWeekIdx = 0;
            d.selectedWeekIdx = 0;
          } else {
            rebuildFutureKeepingCompleted(d);
            applyWeeklyCoachSettlement(d);
          }
          d.planDirty = false;
          d.paceSyncNotice = '';
        },
        { markCloudDirty: true }
      );
      showToast(isFresh ? '已建立新訓練計畫' : '已依最新設定重算未來課表');
    },
    [updateState, showToast]
  );

  const syncFromIcu = useCallback(
    async (silent = false) => {
      if (!stateRef.current.icuId || !stateRef.current.icuKey) {
        if (!silent) showToast('請先填入 Intervals.icu 帳號與 API 金鑰');
        return;
      }
      setSyncStatus('busy');
      setSyncLabel('同步中…');
      try {
        const prevPaces = { ...(stateRef.current.paces || { z2: '', t: '', v: '', source: '尚未同步' }) };
        const wasEstimatedOrEmpty = !hasRealPaceData(prevPaces);
        const next = await syncIntervalsICU(cloneState(stateRef.current));
        const nowHasReal = hasRealPaceData(next.paces);
        const pacesChanged =
          prevPaces.z2 !== next.paces.z2 || prevPaces.t !== next.paces.t || prevPaces.v !== next.paces.v;
        let autoRebuilt = false;

        if (next.weeks?.length && wasEstimatedOrEmpty && nowHasReal && pacesChanged) {
          rebuildFutureKeepingCompleted(next);
          autoLinkRunCoachActivities(next);
          next.weeks.forEach((w) => recomputeWeekLedgers(w, next.raceType));
          applyWeeklyCoachSettlement(next);
          next.planDirty = false;
          const paceTag = [
            next.paces.z2 ? `Z2 ${next.paces.z2}` : '',
            next.paces.t ? `T ${next.paces.t}` : '',
          ]
            .filter(Boolean)
            .join('／');
          next.paceSyncNotice = `已依 Intervals.icu 真實配速（${paceTag || '最新同步值'}）自動重算未來課表，過去日期與已完成紀錄均已完整保留。`;
          autoRebuilt = true;
        } else if (next.weeks?.length) {
          next.weeks.forEach((w) => recomputeWeekLedgers(w, next.raceType));
          applyWeeklyCoachSettlement(next);
        }
        commitState(next, { markCloudDirty: true });
        setSyncStatus('ok');
        setSyncLabel(`已同步 ${next.lastSync}`);
        if (autoRebuilt) {
          showToast('已取得真實配速並自動重算未來課表');
        } else if (!silent) {
          showToast(`同步完成：${next.activities.length} 筆紀錄`);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : '同步失敗';
        updateState((d) => {
          d.lastSyncError = msg;
        });
        setSyncStatus('err');
        setSyncLabel('同步失敗');
        if (!silent) showToast(msg);
      }
    },
    [commitState, updateState, showToast]
  );

  const pushToCloud = useCallback(
    async (silent = false) => {
      try {
        setSyncStatus('busy');
        const res = await pushToGitHubGist(stateRef.current);
        if (res.conflict) {
          setPendingConflictBundle(res.conflict);
          setOpenModal('cloudConflict');
          setSyncStatus('err');
          setSyncLabel('雲端衝突');
          return;
        }
        updateState((d) => {
          d.ghGistId = res.gistId;
          d.cloudBaseRev = res.rev;
          d.cloudDirty = false;
          d.cloudLastSync = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
          d.cloudLastError = '';
        });
        setSyncStatus('ok');
        setSyncLabel(`雲端 v${res.rev}`);
        if (!silent) showToast(`已上傳至 Private Gist (v${res.rev})`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : '雲端上傳失敗';
        updateState((d) => {
          d.cloudLastError = msg;
        });
        setSyncStatus('err');
        if (!silent) showToast(msg);
      }
    },
    [updateState, showToast]
  );

  const pullFromCloud = useCallback(
    async (silent = false) => {
      try {
        setSyncStatus('busy');
        const bundle = await pullFromGitHubGist(stateRef.current);
        if (!bundle) {
          if (!silent) showToast('雲端尚無 RunCoach 存檔');
          return;
        }
        const merged = applyCloudBundleToLocal(cloneState(stateRef.current), bundle);
        autoLinkRunCoachActivities(merged);
        commitState(merged);
        setSyncStatus('ok');
        setSyncLabel(`雲端 v${merged.cloudBaseRev}`);
        if (!silent) showToast(`已從雲端還原 (v${merged.cloudBaseRev})`);
      } catch (e) {
        const msg = e instanceof Error ? e.message : '雲端下載失敗';
        setSyncStatus('err');
        if (!silent) showToast(msg);
      }
    },
    [commitState, showToast]
  );

  // Foreground & startup auto-sync (matching original index_bb3c773e.html)
  useEffect(() => {
    const checkCloud = () => {
      const st = stateRef.current;
      if (!st.ghToken || !st.ghGistId) return;
      const now = Date.now();
      if (now - lastCloudCheckMsRef.current < 25000) return;
      lastCloudCheckMsRef.current = now;
      void pullFromGitHubGist(st)
        .then((bundle) => {
          if (!bundle) return;
          const cur = stateRef.current;
          const cloudRev = bundle.core.rev || 0;
          if (!cur.weeks?.length) {
            const merged = applyCloudBundleToLocal(cloneState(cur), bundle);
            autoLinkRunCoachActivities(merged);
            commitState(merged);
            setSyncStatus('ok');
            setSyncLabel(`雲端 v${merged.cloudBaseRev}`);
          } else if (cloudRev > (cur.cloudBaseRev || 0) && cur.cloudDirty) {
            setPendingConflictBundle(bundle);
            setOpenModal('cloudConflict');
          } else if (cloudRev > (cur.cloudBaseRev || 0)) {
            const merged = applyCloudBundleToLocal(cloneState(cur), bundle);
            autoLinkRunCoachActivities(merged);
            commitState(merged);
          }
        })
        .catch(() => {});
    };

    const checkIcu = () => {
      const st = stateRef.current;
      if (!st.icuId || !st.icuKey) return;
      const elapsed = Date.now() - (st.lastIcuSyncMs || 0);
      if (elapsed > 30 * 60 * 1000) {
        void syncFromIcu(true);
      }
    };

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        checkCloud();
        checkIcu();
      }
    };

    checkCloud();
    checkIcu();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [commitState, syncFromIcu]);

  const connectCloud = useCallback(async () => {
    try {
      setSyncStatus('busy');
      const res = await connectGitHubGist(stateRef.current);
      if (res.foundExisting && res.bundle) {
        updateState((d) => {
          d.ghGistId = res.gistId;
        });
        setPendingConflictBundle(res.bundle);
        setOpenModal('cloudConflict');
        showToast('已找到雲端既有存檔，請選擇同步方向');
      } else {
        updateState((d) => {
          d.ghGistId = res.gistId;
          d.cloudBaseRev = 1;
          d.cloudDirty = false;
          d.cloudLastSync = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
        });
        showToast('已建立 Private Gist 並完成首次上傳');
      }
      setSyncStatus('ok');
    } catch (e) {
      const msg = e instanceof Error ? e.message : '連結失敗';
      setSyncStatus('err');
      showToast(msg);
    }
  }, [updateState, showToast]);

  const resolveConflict = useCallback(
    async (choice: 'cloud' | 'local') => {
      if (choice === 'cloud' && pendingConflictBundle) {
        const merged = applyCloudBundleToLocal(cloneState(stateRef.current), pendingConflictBundle);
        commitState(merged);
        showToast('已採用雲端版本');
      } else if (choice === 'local' && pendingConflictBundle) {
        const next = cloneState(stateRef.current);
        next.cloudBaseRev = pendingConflictBundle.core.rev || next.cloudBaseRev;
        commitState(next);
        await pushToCloud(false);
      }
      setPendingConflictBundle(null);
      setOpenModal(null);
    },
    [pendingConflictBundle, commitState, pushToCloud, showToast]
  );

  const downloadSafeBackup = useCallback(() => {
    const json = exportSafeBackupJson(stateRef.current);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `runcoach-safe-backup-${addDays(todayStr(), 0)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已匯出不含金鑰的安全備份');
  }, [showToast]);

  const importBackupFile = useCallback(
    async (file: File) => {
      const txt = await file.text();
      const payload = parseBackupJsonText(txt);
      if (!payload) {
        showToast('備份檔格式無效');
        return;
      }
      updateState((d) => {
        Object.assign(d, payload);
        normalizeRunDaysState(d);
        refreshPlanMetadata(d);
      });
      showToast('已匯入備份（本機金鑰未受覆蓋）');
    },
    [updateState, showToast]
  );

  const importHealthFitCsvFiles = useCallback(
    async (files: FileList | File[]) => {
      const arr = Array.from(files);
      if (!arr.length) return;
      let added = 0;
      const importedAll = [] as AppState['activities'];
      for (const f of arr) {
        const txt = await f.text();
        importedAll.push(...parseHealthFitCsv(txt, f.name));
      }
      if (!importedAll.length) {
        showToast('未偵測到有效的跑步 CSV 紀錄');
        return;
      }
      updateState(
        (d) => {
          const existingKeys = new Set(d.activities.map((a) => `${a.date}_${a.distKm.toFixed(1)}_${a.durationMin}`));
          for (const run of importedAll) {
            const key = `${run.date}_${run.distKm.toFixed(1)}_${run.durationMin}`;
            if (!existingKeys.has(key)) {
              existingKeys.add(key);
              d.activities.push(run);
              added++;
            }
          }
          d.activities.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
          d.totalDistKm = +d.activities.reduce((s, r) => s + (r.distKm || 0), 0).toFixed(1);
        },
        { markCloudDirty: true }
      );
      showToast(`CSV 匯入完成：新增 ${added} 筆跑步紀錄`);
    },
    [updateState, showToast]
  );

  const updateSecretField = useCallback(
    (field: 'icuId' | 'icuKey' | 'geminiKey' | 'ghToken' | 'ghGistId', value: string) => {
      if (field !== 'ghGistId') {
        const v = validateKeyPlacement(field, value);
        if (!v.ok) return v;
      }
      updateState((d) => {
        d[field] = value.trim();
      });
      return { ok: true };
    },
    [updateState]
  );

  const clearSecretField = useCallback(
    (field: 'icuId' | 'icuKey' | 'geminiKey' | 'ghToken' | 'ghGistId') => {
      updateState(
        (d) => {
          d[field] = '';
        },
        { clearSecrets: [field] }
      );
      showToast('已清除本機欄位');
    },
    [updateState, showToast]
  );

  const updateWeekTemplate = useCallback(
    (nextTpl: WeekTemplateRole[]) => {
      updateState(
        (d) => {
          d.weekTemplate = [...nextTpl];
          normalizeRunDaysState(d);
          if (!d.weekTemplate.includes('long')) {
            d.weekTemplate = buildTemplateFromRunDays(d.runDays);
          }
          d.planDirty = true;
        },
        { markCloudDirty: true }
      );
    },
    [updateState]
  );

  return (
    <AppContext.Provider
      value={{
        state,
        activeTab,
        setActiveTab,
        toastMsg,
        showToast,
        syncStatus,
        syncLabel,
        updateState,
        mutateAndSave,
        activeWorkoutRef,
        openWorkout,
        closeWorkout,
        activeReviewRef,
        openReview,
        closeReview,
        openModal,
        setOpenModal,
        singlePreviewWeekIdx,
        openSingleWeekPreview,
        selectedPastPlanIdx,
        openPastPlan,
        onboardingMode,
        openNewPlanWizard,
        openOnboardingModal,
        pendingConflictBundle,
        resolveConflict,
        selectWeek,
        toggleCompleteWorkout,
        acceptProposal,
        dismissProposal,
        undoProposal,
        deleteWorkout,
        confirmCancelBRace,
        clearBRaceFromPlan,
        acceptChatProposal,
        dismissChatProposal,
        saveReorderedWeek,
        rebuildPlanFromSettings,
        syncFromIcu,
        pushToCloud,
        pullFromCloud,
        connectCloud,
        downloadSafeBackup,
        importBackupFile,
        importHealthFitCsvFiles,
        updateSecretField,
        clearSecretField,
        updateWeekTemplate,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
