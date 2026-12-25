import React from 'react';
import { ChevronRight, Footprints, HeartPulse, History, Settings, Timer, User } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { fmtDur } from '../../core/dates';
import { determineTier, getDerivedMarathonPaceAndDur, getPlanPaceSet } from '../../core/runnerProfile';

export function MeTab() {
  const { state, setOpenModal, openPastPlan } = useApp();
  const mp = getDerivedMarathonPaceAndDur(state);
  const tier = determineTier(state.raceType, mp.durMin);
  const ladder = getPlanPaceSet(state);

  return (
    <div className="space-y-4 animate-fade-in">
      {/* Profile card */}
      <div className="rounded-2xl border border-white/10 bg-[#11161e] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-full bg-[#1f2836] border-2 border-white/15 flex items-center justify-center text-2xl font-black text-emerald-400">
            {(state.userName || 'R').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-50">{state.userName || '跑者檔案'}</h2>
            <p className="text-xs text-slate-400 mt-1 tabular-nums">
              Tier {tier} · 累積 {state.totalDistKm} km · 連跑 {state.streak} 天
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpenModal('account')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#171e29] border border-white/12 text-xs font-bold text-slate-200 hover:bg-[#1f2836]"
          >
            <User className="w-3.5 h-3.5" /> 個人資料
          </button>
          <button
            type="button"
            onClick={() => setOpenModal('meSettings')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#171e29] border border-white/12 text-xs font-bold text-slate-200 hover:bg-[#1f2836]"
          >
            <Settings className="w-3.5 h-3.5" /> 金鑰與備份
          </button>
        </div>
      </div>

      {/* Runner profiling cards (click to edit) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setOpenModal('paces')}
          className="text-left rounded-2xl border border-white/10 bg-[#11161e] p-4 hover:border-emerald-500/45 transition space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Timer className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-extrabold text-slate-100">配速區間判斷 (runnerProfile)</h3>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-500" />
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl bg-[#171e29] border border-white/8 p-2.5 text-center">
              <div className="text-[10px] text-slate-400">有氧 Z2</div>
              <div className="text-base font-black text-emerald-400 tabular-nums mt-0.5">{state.paces.z2 || '--'}</div>
            </div>
            <div className="rounded-xl bg-[#171e29] border border-white/8 p-2.5 text-center">
              <div className="text-[10px] text-slate-400">門檻 T</div>
              <div className="text-base font-black text-amber-300 tabular-nums mt-0.5">{state.paces.t || '--'}</div>
            </div>
            <div className="rounded-xl bg-[#171e29] border border-white/8 p-2.5 text-center">
              <div className="text-[10px] text-slate-400">間歇 V</div>
              <div className="text-base font-black text-rose-400 tabular-nums mt-0.5">{state.paces.v || '--'}</div>
            </div>
          </div>
          <div className="text-[11px] text-slate-400 flex items-center justify-between">
            <span>來源：{state.paces.source || '尚未設定'}</span>
            {state.paces.confidence ? (
              <span className="font-bold text-slate-300">
                信心度：{state.paces.confidence === 'high' ? '高' : state.paces.confidence === 'medium' ? '中' : '低'}
              </span>
            ) : null}
          </div>
          <div className="pt-2 border-t border-white/8 text-[11px] text-slate-400 tabular-nums">
            單調階梯：{fmtSecPair(ladder.vo2Sec)} (V) &lt; {fmtSecPair(ladder.tSec)} (T) &lt; {fmtSecPair(ladder.subTSec)} (Sub-T) &lt; {fmtSecPair(ladder.mpSec)} (MP) &lt; {fmtSecPair(ladder.easySec)} (Easy)
          </div>
        </button>

        <button
          type="button"
          onClick={() => setOpenModal('hrz')}
          className="text-left rounded-2xl border border-white/10 bg-[#11161e] p-4 hover:border-rose-400/45 transition space-y-3"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HeartPulse className="w-4 h-4 text-rose-400" />
              <h3 className="text-sm font-extrabold text-slate-100">心率區間判斷 (LTHR / HRR)</h3>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-500" />
          </div>
          <div className="grid grid-cols-5 gap-1.5 text-center tabular-nums">
            {([
              ['Z1', state.hrz.z1, 'text-slate-300'],
              ['Z2', state.hrz.z2, 'text-emerald-400'],
              ['Z3', state.hrz.z3, 'text-sky-400'],
              ['Z4', state.hrz.z4, 'text-amber-300'],
              ['Z5', state.hrz.z5, 'text-rose-400'],
            ] as const).map(([lbl, val, cls]) => (
              <div key={lbl} className="rounded-xl bg-[#171e29] border border-white/8 py-2">
                <div className="text-[10px] text-slate-400">{lbl}</div>
                <div className={`text-sm font-black mt-0.5 ${cls}`}>{val ?? '--'}</div>
              </div>
            ))}
          </div>
          <div className="text-[11px] text-slate-400">
            方法：{state.hrz.method || '尚未設定'} · 預測完賽 {fmtDur(mp.durMin)}
          </div>
        </button>
      </div>

      {/* Shoes entry */}
      <button
        type="button"
        onClick={() => setOpenModal('shoes')}
        className="w-full text-left rounded-2xl border border-white/10 bg-[#11161e] p-4 flex items-center justify-between hover:border-white/25 transition"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-sky-500/12 border border-sky-400/30 flex items-center justify-center text-sky-400">
            <Footprints className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-extrabold text-slate-100">跑鞋輪替管理</div>
            <div className="text-xs text-slate-400 mt-0.5">已登錄 {state.shoes.length} 雙 · 依課表類型自動建議</div>
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-slate-500" />
      </button>

      {/* Past plans */}
      <div className="space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-400 px-1">
          <History className="w-3.5 h-3.5" /> 歷史賽事計畫
        </div>
        {state.pastPlans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/12 bg-[#11161e] p-6 text-center text-xs text-slate-500">
            尚無封存的過往計畫。建立新計畫時會自動保留舊紀錄。
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {state.pastPlans.map((pp, idx) => (
              <button
                key={pp.id}
                type="button"
                onClick={() => openPastPlan(idx)}
                className="text-left rounded-2xl border border-white/10 bg-[#11161e] p-4 flex items-center justify-between hover:border-white/25 transition"
              >
                <div>
                  <div className="text-sm font-extrabold text-slate-100">{pp.raceName}</div>
                  <div className="text-xs text-slate-400 mt-0.5 tabular-nums">
                    {pp.raceDate} · Tier {pp.tier} · 完成 {pp.doneCount}/{pp.totalCount}
                  </div>
                </div>
                <span className={`text-xs font-extrabold ${pp.status === 'completed' ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {pp.status === 'completed' ? '已完成' : '已結束'}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function fmtSecPair(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s === 60 ? 0 : s).padStart(2, '0')}`;
}
