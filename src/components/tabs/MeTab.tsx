import React from 'react';
import { Settings, Trophy } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { daysUntil, fmtDur, todayStr } from '../../core/dates';
import { determineTier, getDerivedMarathonPaceAndDur, getPlanPaceSet } from '../../core/runnerProfile';
import { WorkoutBadge } from '../shared/Primitives';

function fmtSecPair(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s === 60 ? 0 : s).padStart(2, '0')}`;
}

export function MeTab() {
  const { state, setOpenModal, openPastPlan, openReview } = useApp();
  const mp = getDerivedMarathonPaceAndDur(state);
  const tier = determineTier(state.raceType, mp.durMin);
  const ladder = getPlanPaceSet(state);
  const daysToRace = state.raceDate ? daysUntil(state.raceDate, todayStr()) : null;

  const hrzRows = [
    { label: 'Z1 恢復區間', val: state.hrz.z1, color: 'text-[#8b96a8]' },
    { label: 'Z2 有氧基礎', val: state.hrz.z2, color: 'text-[#22c55e]' },
    { label: 'Z3 節奏有氧', val: state.hrz.z3, color: 'text-[#38bdf8]' },
    { label: 'Z4 乳酸門檻', val: state.hrz.z4, color: 'text-[#f59e0b]' },
    { label: 'Z5 最大攝氧', val: state.hrz.z5, color: 'text-[#f43f5e]' },
  ];

  return (
    <div className="animate-fade-in">
      {/* Profile Top Row with Trophy & Gear icon buttons (v15.3.2) */}
      <div className="flex items-center justify-between mx-[2px] mt-1 mb-2">
        <div className="text-[13px] font-extrabold text-[#8b96a8]">個人檔案</div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => openReview('yearly')}
            title="年度回顧"
            aria-label="開啟年度回顧"
            className="w-10 h-10 rounded-full bg-[#171e29] border border-white/8 flex items-center justify-center text-[#f3f6fb] active:scale-95 transition"
          >
            <Trophy className="w-[18px] h-[18px] text-[#eab308]" />
          </button>
          <button
            type="button"
            onClick={() => setOpenModal('meSettings')}
            title="個人設定與跑鞋管理"
            aria-label="開啟同步與設定"
            className="w-10 h-10 rounded-full bg-[#171e29] border border-white/8 flex items-center justify-center text-[#f3f6fb] active:scale-95 transition"
          >
            <Settings className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>

      {/* Avatar + Name + Bio */}
      <button
        type="button"
        onClick={() => setOpenModal('account')}
        className="w-full text-left flex items-center gap-[14px] mt-2 mb-[14px] active:scale-[0.99] transition"
      >
        <div className="w-[62px] h-[62px] rounded-full bg-[#334155] border-2 border-white/16 flex items-center justify-center text-[24px] font-extrabold text-[#f3f6fb] shrink-0">
          {(state.userName || '跑').slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[21px] font-black text-[#f3f6fb] truncate">
            {state.userName || '未設定名稱'}
          </div>
          <div className="text-[12px] text-[#8b96a8] mt-[2px]">
            個人馬拉松訓練檔案 · Tier {tier}
          </div>
        </div>
        <span className="text-[13px] text-[#8b96a8]">編輯 ›</span>
      </button>

      {/* 2-col KPI cards */}
      <div className="grid grid-cols-2 gap-[10px] mb-[14px]">
        <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px]">
          <div className="text-[11px] text-[#8b96a8]">連續訓練天數</div>
          <div className="text-[24px] font-black mt-[2px] tabular-nums">
            <span aria-hidden="true">🔥</span> {state.streak || 0}
          </div>
        </div>
        <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px]">
          <div className="text-[11px] text-[#8b96a8]">近 6 週總距離</div>
          <div className="text-[24px] font-black mt-[2px] tabular-nums">{state.totalDistKm} km</div>
        </div>
      </div>

      {/* Current Plan */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">目前計畫</div>
      <div className="bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[16px] font-extrabold text-[#f3f6fb] truncate">
            {state.raceName || (state.raceType === 'HM' ? '半程馬拉松' : '全程馬拉松')}
          </div>
          <div className="text-[12px] text-[#8b96a8] mt-0.5 tabular-nums">
            {daysToRace != null ? `D-${daysToRace}` : '--'} · 預測完賽 {fmtDur(mp.durMin)} · Tier {tier}
          </div>
        </div>
        <WorkoutBadge type="race" raceType={state.raceType} size="lg" />
      </div>

      {/* My Paces (clickable) */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">我的配速</div>
      <button
        type="button"
        onClick={() => setOpenModal('paces')}
        className="w-full text-left bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3 hover:border-white/16 active:scale-[0.99] transition"
      >
        <div className="flex items-center justify-between mb-[10px]">
          <strong className="text-[14px] text-[#f3f6fb]">配速區間</strong>
          <span className="text-[13px] text-[#8b96a8]">{state.paces.source || '點擊編輯'} ›</span>
        </div>
        <div className="grid grid-cols-3 gap-2 tabular-nums">
          <div className="bg-[#171e29] border border-white/8 rounded-[12px] py-[10px] px-2 text-center">
            <small className="block text-[11px] text-[#8b96a8]">Z2 有氧</small>
            <strong className="block text-[16px] font-extrabold text-[#22c55e] mt-1">{state.paces.z2 || '--'}</strong>
          </div>
          <div className="bg-[#171e29] border border-white/8 rounded-[12px] py-[10px] px-2 text-center">
            <small className="block text-[11px] text-[#8b96a8]">T 門檻</small>
            <strong className="block text-[16px] font-extrabold text-[#f59e0b] mt-1">{state.paces.t || '--'}</strong>
          </div>
          <div className="bg-[#171e29] border border-white/8 rounded-[12px] py-[10px] px-2 text-center">
            <small className="block text-[11px] text-[#8b96a8]">V 間歇</small>
            <strong className="block text-[16px] font-extrabold text-[#f43f5e] mt-1">{state.paces.v || '--'}</strong>
          </div>
        </div>
        <div className="mt-2.5 pt-2.5 border-t border-white/8 space-y-1 text-[11px] text-[#8b96a8] tabular-nums">
          <div className="leading-[1.45]">
            階梯（快→慢）：V {fmtSecPair(ladder.vo2Sec)} &lt; T {fmtSecPair(ladder.tSec)} &lt; Sub-T {fmtSecPair(ladder.subTSec)} &lt; MP {fmtSecPair(ladder.mpSec)} &lt; Float {fmtSecPair(ladder.floatStdSec)} &lt; E {fmtSecPair(ladder.easySec)} &lt; R {fmtSecPair(ladder.recSec)}
          </div>
          <div className="text-[10.5px] text-emerald-400/90 font-semibold">點擊查看／編輯完整 9 階配速說明 ›</div>
        </div>
      </button>

      {/* Heart Rate Zones (Z1-Z5 clickable rows) */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">心率區間 (Z1–Z5)</div>
      <button
        type="button"
        onClick={() => setOpenModal('hrz')}
        className="w-full text-left bg-[#11161e] border border-white/8 rounded-[18px] p-[15px] mb-3 hover:border-white/16 active:scale-[0.99] transition"
      >
        <div className="flex items-center justify-between mb-1.5">
          <strong className="text-[14px] text-[#f3f6fb]">心率區間</strong>
          <span className="text-[12px] text-[#8b96a8]">{state.hrz.method || '點擊編輯'} ›</span>
        </div>
        <div>
          {hrzRows.map((row, idx) => (
            <div
              key={row.label}
              className={`flex items-center justify-between py-[7px] text-[13px] tabular-nums ${
                idx < hrzRows.length - 1 ? 'border-b border-white/8' : 'pb-0'
              }`}
            >
              <span className={`font-semibold ${row.color}`}>{row.label}</span>
              <strong className="text-[#f3f6fb]">{row.val ? `≤ ${row.val} bpm` : '--'}</strong>
            </div>
          ))}
        </div>
      </button>

      {/* Shoes shortcut */}
      <button
        type="button"
        onClick={() => setOpenModal('shoes')}
        className="w-full text-left bg-[#11161e] border border-white/8 rounded-[18px] px-[15px] py-3 mb-3 flex items-center justify-between hover:border-white/16 active:scale-[0.99] transition"
      >
        <span className="text-[14px] font-bold text-[#f3f6fb]">跑鞋輪替管理</span>
        <span className="text-[13px] text-[#8b96a8]">已登錄 {state.shoes.length} 雙 ›</span>
      </button>

      {/* Past Plans */}
      <div className="text-[12px] font-extrabold text-[#8b96a8] tracking-[0.9px] mt-5 mb-[10px] mx-[2px]">
        過去計畫 (PAST PLANS)
      </div>
      {state.pastPlans.length === 0 ? (
        <div className="bg-[#11161e] border border-dashed border-white/16 rounded-[18px] p-5 text-center text-[12px] text-[#5d6778]">
          尚無封存的過往計畫。開啟新計畫時會自動保留舊紀錄。
        </div>
      ) : (
        <div className="space-y-[10px]">
          {state.pastPlans.map((pp, idx) => (
            <button
              key={pp.id}
              type="button"
              onClick={() => openPastPlan(idx)}
              className="w-full text-left bg-[#11161e] border border-white/8 rounded-[18px] px-[15px] py-[14px] flex items-center justify-between gap-3 active:scale-[0.99] transition"
            >
              <div className="min-w-0">
                <div className="text-[14px] font-extrabold text-[#f3f6fb] truncate">{pp.raceName}</div>
                <div className="text-[12px] text-[#8b96a8] mt-0.5 tabular-nums">
                  {pp.raceDate} · Tier {pp.tier} · 完成 {pp.doneCount}/{pp.totalCount}
                </div>
              </div>
              {pp.status === 'completed' ? (
                <span className="text-[20px] font-black text-[#22c55e] shrink-0">✓</span>
              ) : (
                <span className="text-[18px] font-black text-[#f43f5e] shrink-0">✕</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
