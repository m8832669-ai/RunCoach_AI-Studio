import React from 'react';
import {
  Activity,
  BarChart3,
  CalendarRange,
  MessageCircle,
  User,
} from 'lucide-react';
import type { TabId } from './types';
import { ICON_PATH } from './core/constants';
import { AppProvider, useApp } from './context/AppContext';
import { RunTab } from './components/tabs/RunTab';
import { ProgressTab } from './components/tabs/ProgressTab';
import { MeTab } from './components/tabs/MeTab';
import { SettingsTab } from './components/tabs/SettingsTab';
import { WorkoutDetailModal } from './components/modals/WorkoutDetailModal';
import {
  DeleteBRaceModal,
  OnboardingModal,
  PastPlanModal,
  PreviewModal,
  ReorderModal,
  SingleWeekPreviewModal,
} from './components/modals/PlanModals';
import {
  AccountModal,
  CloudConflictModal,
  HRZModal,
  MeSettingsModal,
  PacesModal,
  ReviewModal,
  ShoesModal,
} from './components/modals/ProfileModals';
import { ChatModal } from './components/modals/ChatModal';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'run', label: '課表', icon: Activity },
  { id: 'progress', label: '進度', icon: BarChart3 },
  { id: 'me', label: '我', icon: User },
  { id: 'settings', label: '計畫', icon: CalendarRange },
];

function AppShell() {
  const {
    state,
    activeTab,
    setActiveTab,
    toastMsg,
    syncStatus,
    syncLabel,
    syncFromIcu,
    openModal,
    setOpenModal,
  } = useApp();

  const statusDot =
    syncStatus === 'ok'
      ? 'bg-[#22c55e] shadow-[0_0_6px_#22c55e]'
      : syncStatus === 'busy'
        ? 'bg-[#f59e0b]'
        : syncStatus === 'err'
          ? 'bg-[#f43f5e]'
          : 'bg-[#5d6778]';

  return (
    <div className="min-h-screen bg-[#07090d] text-[#f3f6fb] safe-top pb-[calc(116px+env(safe-area-inset-bottom,0px))]">
      {/* Centered 480px mobile-first app shell matching v15.3.2 */}
      <div className="max-w-[480px] mx-auto px-[14px] relative">
        {/* Topbar shown on Run tab just like v15.3.2 */}
        {activeTab === 'run' ? (
          <header className="flex items-center justify-between pt-[14px] px-[2px] pb-[10px] sticky top-0 z-40 bg-gradient-to-b from-[#07090d]/[0.96] via-[#07090d]/[0.90] to-transparent backdrop-blur-[12px]">
            <div className="flex items-center gap-[9px] min-w-0">
              <img
                src={ICON_PATH}
                alt="RunCoach"
                className="w-7 h-7 rounded-[8px] object-cover border border-white/16 bg-[#1a2230] shrink-0"
              />
              <span className="text-[18px] font-extrabold tracking-[0.4px] text-[#f3f6fb] whitespace-nowrap">
                RunCoach
              </span>
              <span className="text-[10px] font-bold text-[#22c55e] bg-[rgba(34,197,94,0.14)] px-[6px] py-[2px] rounded-[6px] border border-[rgba(34,197,94,0.55)] whitespace-nowrap shrink-0">
                v15.3.2
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => (state.icuId && state.icuKey ? void syncFromIcu(false) : setOpenModal('meSettings'))}
                className="inline-flex items-center gap-[5px] px-[10px] py-[5px] rounded-full bg-[#171e29] border border-white/8 text-[11px] text-[#8b96a8] font-semibold max-w-[126px] active:scale-95 transition"
                aria-label="同步狀態與連線設定"
              >
                <span className={`w-[7px] h-[7px] rounded-full shrink-0 ${statusDot}`} />
                <span className="truncate">{syncLabel}</span>
              </button>
              <div
                className="inline-flex items-center gap-[5px] px-[10px] py-[5px] rounded-full bg-[#171e29] border border-white/8 text-[13px] font-bold text-[#f3f6fb] tabular-nums shrink-0"
                title="連續訓練天數"
              >
                <span aria-hidden="true">🔥</span>
                <span>{state.streak || 0}</span>
              </div>
            </div>
          </header>
        ) : (
          <div className="h-[10px]" />
        )}

        <main className="animate-fade-in">
          {activeTab === 'run' ? <RunTab /> : null}
          {activeTab === 'progress' ? <ProgressTab /> : null}
          {activeTab === 'me' ? <MeTab /> : null}
          {activeTab === 'settings' ? <SettingsTab /> : null}
        </main>
      </div>

      {/* Floating bottom pill nav + frosted round AI chat FAB (v15.3.2) */}
      <div className="fixed inset-x-0 bottom-[calc(12px+env(safe-area-inset-bottom,0px))] flex items-center justify-center gap-[10px] px-[14px] z-[60] pointer-events-none">
        <nav
          aria-label="主導覽"
          className="pointer-events-auto flex items-center bg-[rgba(20,25,34,0.92)] backdrop-blur-[18px] border border-white/12 rounded-full p-[5px] shadow-[0_10px_30px_rgba(0,0,0,0.55)]"
        >
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex flex-col items-center justify-center min-w-[66px] py-[7px] px-[10px] rounded-full text-[10px] font-bold gap-[2px] transition whitespace-nowrap ${
                  active ? 'bg-white/[0.13] text-white' : 'text-[#8b96a8] hover:text-white/85'
                }`}
              >
                <Icon className="w-[17px] h-[17px]" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => setOpenModal('chat')}
          aria-label="開啟 AI 跑步教練"
          className="pointer-events-auto w-[56px] h-[56px] rounded-full bg-[rgba(20,25,34,0.92)] backdrop-blur-[18px] border border-white/18 text-white flex items-center justify-center shadow-[0_10px_28px_rgba(0,0,0,0.6)] active:scale-95 transition shrink-0"
        >
          <MessageCircle className="w-[22px] h-[22px]" />
        </button>
      </div>

      {/* Modals */}
      {openModal === 'workout' ? <WorkoutDetailModal /> : null}
      {openModal === 'onboarding' ? <OnboardingModal /> : null}
      {openModal === 'reorder' ? <ReorderModal /> : null}
      {openModal === 'preview' ? <PreviewModal /> : null}
      {openModal === 'singleWeekPreview' ? <SingleWeekPreviewModal /> : null}
      {openModal === 'deleteBRace' ? <DeleteBRaceModal /> : null}
      {openModal === 'pastPlan' ? <PastPlanModal /> : null}
      {openModal === 'paces' ? <PacesModal /> : null}
      {openModal === 'hrz' ? <HRZModal /> : null}
      {openModal === 'account' ? <AccountModal /> : null}
      {openModal === 'shoes' ? <ShoesModal /> : null}
      {openModal === 'meSettings' ? <MeSettingsModal /> : null}
      {openModal === 'cloudConflict' ? <CloudConflictModal /> : null}
      {openModal === 'review' ? <ReviewModal /> : null}
      {openModal === 'chat' ? <ChatModal /> : null}

      {/* Top-centered white pill toast matching v15.3.2 */}
      {toastMsg ? (
        <div
          role="status"
          className="fixed top-[calc(16px+env(safe-area-inset-top,0px))] left-1/2 -translate-x-1/2 z-[130] px-[18px] py-[10px] rounded-full bg-white text-[#07090d] text-[13px] font-extrabold shadow-[0_12px_30px_rgba(0,0,0,0.45)] whitespace-nowrap max-w-[90vw] truncate"
        >
          {toastMsg}
        </div>
      ) : null}
    </div>
  );
}

export default function App() {
  return (
    <AppProvider>
      <AppShell />
    </AppProvider>
  );
}
