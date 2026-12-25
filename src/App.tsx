import React from 'react';
import {
  Activity,
  BarChart3,
  Flame,
  MessageCircle,
  RefreshCw,
  Settings,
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
  { id: 'settings', label: '設定', icon: Settings },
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
      ? 'bg-emerald-400'
      : syncStatus === 'busy'
        ? 'bg-amber-400 animate-pulse'
        : syncStatus === 'err'
          ? 'bg-rose-400'
          : 'bg-slate-500';

  return (
    <div className="min-h-screen bg-[#07090d] text-slate-100 flex">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-white/8 bg-[#0b0f16] sticky top-0 h-screen px-4 py-5 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2">
            <img
              src={ICON_PATH}
              alt="RunCoach"
              className="w-10 h-10 rounded-xl border border-white/15 object-cover shrink-0"
            />
            <div className="min-w-0">
              <div className="text-base font-black text-slate-50 tracking-tight truncate">RunCoach</div>
              <div className="text-[11px] font-semibold text-emerald-400">個人跑步訓練系統</div>
            </div>
          </div>

          <nav className="space-y-1.5" aria-label="主導覽">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`w-full h-11 px-3.5 rounded-xl flex items-center gap-3 text-sm font-bold transition ${
                    active
                      ? 'bg-[#171e29] text-white border border-white/12'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${active ? 'text-emerald-400' : ''}`} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setOpenModal('chat')}
            className="w-full h-11 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm inline-flex items-center justify-center gap-2 hover:bg-emerald-400 active:scale-[0.98] transition"
          >
            <MessageCircle className="w-4 h-4" /> AI 跑步教練
          </button>
        </div>

        <div className="space-y-2.5 pt-4 border-t border-white/8">
          <div className="flex items-center justify-between px-2 text-xs text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-amber-400" /> 連續跑
            </span>
            <strong className="text-slate-100">{state.streak || 0} 天</strong>
          </div>
          <button
            type="button"
            onClick={() => (state.icuId && state.icuKey ? void syncFromIcu(false) : setOpenModal('meSettings'))}
            className="w-full h-10 px-3 rounded-xl bg-[#11161e] border border-white/10 flex items-center justify-between text-xs font-semibold text-slate-300 hover:border-white/25 transition"
          >
            <span className="inline-flex items-center gap-2 truncate">
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} />
              <span className="truncate">{syncLabel}</span>
            </span>
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncStatus === 'busy' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile Sticky Topbar */}
        <header className="lg:hidden sticky top-0 z-30 h-14 px-4 bg-[#07090d]/92 backdrop-blur-md border-b border-white/8 flex items-center justify-between gap-2 safe-top">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src={ICON_PATH}
              alt="RunCoach"
              className="w-8 h-8 rounded-lg border border-white/15 object-cover shrink-0"
            />
            <span className="text-[15px] font-black text-slate-50 truncate">RunCoach</span>
            {state.streak > 0 ? (
              <span className="inline-flex items-center gap-0.5 text-[11px] font-bold text-amber-300 tabular-nums shrink-0">
                <Flame className="w-3.5 h-3.5" /> {state.streak}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => (state.icuId && state.icuKey ? void syncFromIcu(false) : setOpenModal('meSettings'))}
              className="h-9 px-2.5 rounded-full bg-[#171e29] border border-white/12 inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-200 max-w-[138px]"
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDot}`} />
              <span className="truncate">{syncLabel}</span>
            </button>
            <button
              type="button"
              onClick={() => setOpenModal('meSettings')}
              aria-label="金鑰與備份"
              className="w-9 h-9 rounded-full bg-[#171e29] border border-white/12 flex items-center justify-center text-slate-200"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-5xl mx-auto px-4 py-4 pb-32 lg:py-5 lg:pb-10 lg:px-8">
          {activeTab === 'run' ? <RunTab /> : null}
          {activeTab === 'progress' ? <ProgressTab /> : null}
          {activeTab === 'me' ? <MeTab /> : null}
          {activeTab === 'settings' ? <SettingsTab /> : null}
        </main>
      </div>

      {/* Mobile Floating Bottom Pill Nav + AI FAB */}
      <div className="lg:hidden fixed bottom-4 inset-x-4 z-40 flex items-center justify-between gap-2.5 pointer-events-none safe-bottom">
        <nav
          aria-label="底部導覽"
          className="pointer-events-auto flex-1 h-14 rounded-full bg-[#11161e]/95 backdrop-blur-lg border border-white/15 px-1.5 flex items-center justify-around shadow-2xl"
        >
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex-1 h-11 rounded-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition ${
                  active ? 'bg-white/10 text-emerald-400' : 'text-slate-400'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
        <button
          type="button"
          onClick={() => setOpenModal('chat')}
          aria-label="開啟 AI 跑步教練"
          className="pointer-events-auto w-14 h-14 rounded-full bg-emerald-500 text-slate-950 shadow-2xl flex items-center justify-center shrink-0 active:scale-95 transition"
        >
          <MessageCircle className="w-6 h-6" />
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

      {/* Toast */}
      {toastMsg ? (
        <div
          role="status"
          className="fixed left-1/2 -translate-x-1/2 bottom-24 lg:bottom-8 z-[70] px-4 py-2.5 rounded-full bg-[#171e29] border border-emerald-500/40 text-xs font-bold text-slate-50 shadow-2xl whitespace-nowrap max-w-[90vw] truncate"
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
