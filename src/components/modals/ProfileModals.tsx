import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CloudDownload,
  CloudUpload,
  Download,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { SHOE_CATEGORIES } from '../../core/constants';
import {
  addDays,
  fmtDur,
  fmtPace,
  fmtSleep,
  fmtWeekDateRange,
  getISOWeekBounds,
  parsePaceToSec,
  todayStr,
} from '../../core/dates';
import {
  computePeriodStats,
  detectColdStartPeriod,
  fmtTemplateShort,
  getAvailableMonths,
  getAvailableWeeks,
  getAvailableYears,
  normalizeWeeklyPeriodId,
} from '../../core/reviews';
import { computeHRZones, getPlanPaceSet, verifyPaceLadderMonotonic } from '../../core/runnerProfile';
import { buildReviewPrompt } from '../../ai/prompts';
import { callGemini, discoverGeminiModels } from '../../services/gemini';
import { ModalShell, SecretInput } from '../shared/Primitives';

export function PacesModal() {
  const { state, updateState, setOpenModal, showToast } = useApp();
  const [z2, setZ2] = useState(state.paces.z2 || '');
  const [t, setT] = useState(state.paces.t || '');
  const [v, setV] = useState(state.paces.v || '');

  const previewLadder = useMemo(() => {
    const draft = {
      ...state,
      paces: { ...state.paces, z2, t, v, source: '手動微調' },
    };
    const set = getPlanPaceSet(draft);
    return { set, ok: verifyPaceLadderMonotonic(set) };
  }, [state, z2, t, v]);

  const handleSave = () => {
    if (!parsePaceToSec(z2) || !parsePaceToSec(t) || !parsePaceToSec(v)) {
      showToast('請輸入有效的配速格式（例如 5:40）');
      return;
    }
    updateState(
      (d) => {
        d.paces = {
          ...d.paces,
          z2: z2.trim(),
          t: t.trim(),
          v: v.trim(),
          source: '手動設定',
          confidence: 'high',
        };
        d.planDirty = true;
      },
      { markCloudDirty: true }
    );
    setOpenModal(null);
    showToast('已更新個人配速區間');
  };

  return (
    <ModalShell title="配速區間設定" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          {[
            { id: 'pZ2', label: 'Z2 有氧輕鬆配速 (mm:ss)', val: z2, set: setZ2 },
            { id: 'pT', label: 'T 乳酸門檻配速 (mm:ss)', val: t, set: setT },
            { id: 'pV', label: 'V 最大攝氧配速 (mm:ss)', val: v, set: setV },
          ].map((f) => (
            <div key={f.id}>
              <label htmlFor={f.id} className="block text-xs font-semibold text-slate-400 mb-1">
                {f.label}
              </label>
              <input
                id={f.id}
                type="text"
                value={f.val}
                onChange={(e) => f.set(e.target.value)}
                placeholder="例如 5:30"
                className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
              />
            </div>
          ))}
        </div>

        <div className={`rounded-2xl border p-4 space-y-2.5 ${previewLadder.ok ? 'border-emerald-500/35 bg-emerald-500/8' : 'border-amber-400/40 bg-amber-500/10'}`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold text-slate-100">
              配速階梯（由快到慢，共 9 階）
            </span>
            <span className={`text-[11px] font-bold ${previewLadder.ok ? 'text-emerald-300' : 'text-amber-300'}`}>
              {previewLadder.ok ? '正常遞增 ✓' : '順序異常（請檢查快慢）'}
            </span>
          </div>
          <div className="space-y-1.5 text-xs tabular-nums">
            {[
              { name: 'VO2max（V）', pace: previewLadder.set.vo2Sec, cls: 'text-rose-300', desc: '400／800m 最大攝氧間歇' },
              { name: '門檻（T）', pace: previewLadder.set.tSec, cls: 'text-amber-300', desc: '巡航間歇／乳酸門檻跑' },
              { name: '次閾值（Sub-T）', pace: previewLadder.set.subTSec, cls: 'text-sky-300', desc: `次門檻短休間歇（專項 ${fmtPace(previewLadder.set.subTSpecSec)}）` },
              { name: '馬配（MP）', pace: previewLadder.set.mpSec, cls: 'text-emerald-300', desc: '目標比賽配速／馬配段' },
              { name: '緊浮動（Float 緊）', pace: previewLadder.set.floatTightSec, cls: 'text-teal-300', desc: '專項變速動態恢復段' },
              { name: '標準浮動（Float 標）', pace: previewLadder.set.floatStdSec, cls: 'text-teal-200', desc: '建構期變速跑恢復段' },
              { name: '鬆浮動（Float 鬆）', pace: previewLadder.set.floatLooseSec, cls: 'text-slate-200', desc: '基礎變速／漸進起跑銜接' },
              { name: '輕鬆跑（E / Z2）', pace: previewLadder.set.easySec, cls: 'text-slate-100', desc: '日常有氧打底與巡航' },
              { name: '恢復跑（R）', pace: previewLadder.set.recSec, cls: 'text-slate-400', desc: '隔日排酸與低負荷恢復' },
            ].map((row) => (
              <div key={row.name} className="flex items-center justify-between gap-2 py-0.5 border-b border-white/6 last:border-b-0">
                <div className="min-w-0">
                  <span className="font-bold text-slate-200">{row.name}</span>
                  <span className="block text-[10.5px] text-slate-400 truncate">{row.desc}</span>
                </div>
                <strong className={`text-[13px] shrink-0 ${row.cls}`}>{fmtPace(row.pace)}/km</strong>
              </div>
            ))}
          </div>
          <p className="text-[10.5px] text-slate-400 leading-relaxed pt-1">
            階梯錨定你目前的 Z2 / T / V 與推估當下馬配（MP），系統會強制維持「快 → 慢」嚴格單調遞增，避免配速反轉或擠壓。漸進跑會直接依你自己的「輕鬆跑～馬配」區間做等距分檔。
          </p>
        </div>

        <button
          type="button"
          onClick={handleSave}
          className="w-full h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm hover:bg-emerald-400"
        >
          儲存配速區間
        </button>
      </div>
    </ModalShell>
  );
}

export function HRZModal() {
  const { state, updateState, setOpenModal, showToast } = useApp();
  const [z1, setZ1] = useState(state.hrz.z1?.toString() || '');
  const [z2, setZ2] = useState(state.hrz.z2?.toString() || '');
  const [z3, setZ3] = useState(state.hrz.z3?.toString() || '');
  const [z4, setZ4] = useState(state.hrz.z4?.toString() || '');
  const [z5, setZ5] = useState(state.hrz.z5?.toString() || '');
  const [lthrInput, setLthrInput] = useState('');
  const [method, setMethod] = useState(state.hrz.method || '手動設定');

  const handleAutoCalc = () => {
    const lthr = Number(lthrInput) || null;
    const maxHR = Number(state.maxHR) || null;
    const calc = computeHRZones(lthr, maxHR, state.wellness.rhr, state.age);
    if (!calc) {
      showToast('請輸入 LTHR 或於個人資料填入最大心率／年齡');
      return;
    }
    setZ1(String(calc.z1 ?? ''));
    setZ2(String(calc.z2 ?? ''));
    setZ3(String(calc.z3 ?? ''));
    setZ4(String(calc.z4 ?? ''));
    setZ5(String(calc.z5 ?? ''));
    setMethod(calc.method);
    showToast(`已依 ${calc.method} 試算`);
  };

  const handleSave = () => {
    updateState(
      (d) => {
        d.hrz = {
          z1: Number(z1) || null,
          z2: Number(z2) || null,
          z3: Number(z3) || null,
          z4: Number(z4) || null,
          z5: Number(z5) || null,
          method,
        };
      },
      { markCloudDirty: true }
    );
    setOpenModal(null);
    showToast('已更新心率區間');
  };

  return (
    <ModalShell title="心率區間設定" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-2.5">
          <div className="text-xs font-bold text-slate-300">自動計算（LTHR / 儲備心率 HRR）</div>
          <div className="flex gap-2">
            <input
              type="number"
              value={lthrInput}
              onChange={(e) => setLthrInput(e.target.value)}
              placeholder="輸入 LTHR（選填，例 168）"
              className="flex-1 h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-xs text-slate-100 tabular-nums"
            />
            <button
              type="button"
              onClick={handleAutoCalc}
              className="px-3.5 rounded-xl bg-sky-500 text-slate-950 font-extrabold text-xs"
            >
              自動計算
            </button>
          </div>
          <div className="text-[11px] text-slate-500">目前來源：{method}</div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-2.5">
          {[
            { id: 'hr1', label: 'Z1 上限 (bpm)', val: z1, set: setZ1 },
            { id: 'hr2', label: 'Z2 有氧上限 (bpm)', val: z2, set: setZ2 },
            { id: 'hr3', label: 'Z3 節奏上限 (bpm)', val: z3, set: setZ3 },
            { id: 'hr4', label: 'Z4 門檻上限 (bpm)', val: z4, set: setZ4 },
            { id: 'hr5', label: 'Z5 最大心率 (bpm)', val: z5, set: setZ5 },
          ].map((f) => (
            <div key={f.id} className="flex items-center justify-between gap-3">
              <label htmlFor={f.id} className="text-xs font-semibold text-slate-300">
                {f.label}
              </label>
              <input
                id={f.id}
                type="number"
                value={f.val}
                onChange={(e) => {
                  f.set(e.target.value);
                  setMethod('手動設定');
                }}
                className="w-28 h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 text-right tabular-nums"
              />
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={handleSave}
          className="w-full h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm hover:bg-emerald-400"
        >
          儲存心率區間
        </button>
      </div>
    </ModalShell>
  );
}

export function AccountModal() {
  const { state, updateState, setOpenModal, showToast } = useApp();
  const [form, setForm] = useState({
    userName: state.userName || '',
    age: state.age || '',
    sex: state.sex || '',
    birthdate: state.birthdate || '',
    heightCm: state.heightCm || '',
    weightKg: state.weightKg || '',
    maxHR: state.maxHR || '',
  });

  const handleSave = () => {
    updateState(
      (d) => {
        d.userName = form.userName.trim();
        d.age = form.age.trim();
        d.sex = form.sex as '' | 'M' | 'F';
        d.birthdate = form.birthdate;
        d.heightCm = form.heightCm.trim();
        d.weightKg = form.weightKg.trim();
        d.maxHR = form.maxHR.trim();
      },
      { markCloudDirty: true }
    );
    setOpenModal(null);
    showToast('已更新個人基本資料');
  };

  return (
    <ModalShell title="個人資料" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <div>
            <label htmlFor="accName" className="block text-xs font-semibold text-slate-400 mb-1">名稱</label>
            <input id="accName" value={form.userName} onChange={(e) => setForm({ ...form, userName: e.target.value })} className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="accSex" className="block text-xs font-semibold text-slate-400 mb-1">生理性別</label>
              <select id="accSex" value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })} className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100">
                <option value="">未填</option>
                <option value="M">男</option>
                <option value="F">女</option>
              </select>
            </div>
            <div>
              <label htmlFor="accAge" className="block text-xs font-semibold text-slate-400 mb-1">年齡</label>
              <input id="accAge" type="number" value={form.age} onChange={(e) => setForm({ ...form, age: e.target.value })} className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums" />
            </div>
          </div>
          <div>
            <label htmlFor="accBirth" className="block text-xs font-semibold text-slate-400 mb-1">出生日期</label>
            <input id="accBirth" type="date" value={form.birthdate} onChange={(e) => setForm({ ...form, birthdate: e.target.value })} className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums" />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="accH" className="block text-xs font-semibold text-slate-400 mb-1">身高 (cm)</label>
              <input id="accH" type="number" value={form.heightCm} onChange={(e) => setForm({ ...form, heightCm: e.target.value })} className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums" />
            </div>
            <div>
              <label htmlFor="accW" className="block text-xs font-semibold text-slate-400 mb-1">體重 (kg)</label>
              <input id="accW" type="number" value={form.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })} className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums" />
            </div>
            <div>
              <label htmlFor="accMaxHr" className="block text-xs font-semibold text-slate-400 mb-1">最大心率</label>
              <input id="accMaxHr" type="number" value={form.maxHR} onChange={(e) => setForm({ ...form, maxHR: e.target.value })} className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums" />
            </div>
          </div>
        </div>
        <button type="button" onClick={handleSave} className="w-full h-12 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm hover:bg-emerald-400">
          儲存個人資料
        </button>
      </div>
    </ModalShell>
  );
}

export function ShoesModal() {
  const { state, updateState, setOpenModal, showToast } = useApp();
  const [name, setName] = useState('');
  const [km, setKm] = useState('0');
  const [cat, setCat] = useState<string>(SHOE_CATEGORIES[0]);

  const handleAdd = () => {
    if (!name.trim()) {
      showToast('請輸入跑鞋名稱');
      return;
    }
    updateState(
      (d) => {
        d.shoes.push({ name: name.trim(), km: Math.max(0, Number(km) || 0), tags: [cat] });
      },
      { markCloudDirty: true }
    );
    setName('');
    setKm('0');
    showToast('已新增跑鞋');
  };

  const handleRemove = (idx: number) => {
    updateState(
      (d) => {
        d.shoes.splice(idx, 1);
      },
      { markCloudDirty: true }
    );
  };

  return (
    <ModalShell title="我的跑鞋" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <div className="text-xs font-extrabold text-slate-200">新增跑鞋</div>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：ASICS Superblast 2"
            className="w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100"
          />
          <div className="grid grid-cols-2 gap-2.5">
            <select
              value={cat}
              onChange={(e) => setCat(e.target.value)}
              className="h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-xs text-slate-100"
            >
              {SHOE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              value={km}
              onChange={(e) => setKm(e.target.value)}
              placeholder="累積 km"
              className="h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 text-sm text-slate-100 tabular-nums"
            />
          </div>
          <button
            type="button"
            onClick={handleAdd}
            className="w-full h-11 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" /> 新增至鞋櫃
          </button>
        </div>

        <div className="space-y-2">
          {state.shoes.length === 0 ? (
            <div className="text-center text-xs text-slate-500 py-6">尚未新增跑鞋</div>
          ) : (
            state.shoes.map((s, idx) => (
              <div key={`${s.name}_${idx}`} className="rounded-xl border border-white/10 bg-[#171e29] px-3.5 py-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-100 truncate">{s.name}</div>
                  <div className="text-xs text-slate-400 tabular-nums">{s.tags.join('、')} · 已累積 {s.km.toFixed(0)} km</div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemove(idx)}
                  aria-label={`移除 ${s.name}`}
                  className="w-9 h-9 rounded-lg bg-white/8 flex items-center justify-center text-rose-300 hover:bg-rose-500/20 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </ModalShell>
  );
}

export function MeSettingsModal() {
  const {
    state,
    updateState,
    setOpenModal,
    syncFromIcu,
    pushToCloud,
    pullFromCloud,
    connectCloud,
    downloadSafeBackup,
    importBackupFile,
    importHealthFitCsvFiles,
    updateSecretField,
    clearSecretField,
    showToast,
  } = useApp();

  const [secretErrs, setSecretErrs] = useState<Record<string, string>>({});
  const [testingAi, setTestingAi] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const handleSecret = (field: 'icuId' | 'icuKey' | 'geminiKey' | 'ghToken' | 'ghGistId', val: string) => {
    const res = updateSecretField(field, val);
    setSecretErrs((prev) => ({ ...prev, [field]: res.ok ? '' : res.msg || '格式錯誤' }));
  };

  const handleTestGemini = async () => {
    setTestingAi(true);
    try {
      const list = await discoverGeminiModels();
      setModels(list);
      const res = await callGemini(state, '請僅回覆「RunCoach 連線正常」七個字。');
      updateState((d) => {
        d.geminiModel = res.model;
        d.lastModelAttempts = res.attempts;
      });
      showToast(`連線成功：${res.model}`);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '測試失敗');
    } finally {
      setTestingAi(false);
    }
  };

  return (
    <ModalShell title="金鑰、同步與備份" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-4">
        {/* Intervals.icu */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-100">Intervals.icu 連線</h3>
            <button
              type="button"
              onClick={() => void syncFromIcu(false)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-xs"
            >
              <RefreshCw className="w-3.5 h-3.5" /> 立即同步
            </button>
          </div>
          <SecretInput
            id="msIcuId"
            label="Athlete ID（例如 i123456）"
            value={state.icuId}
            error={secretErrs.icuId}
            onChange={(v) => handleSecret('icuId', v)}
            onClear={() => clearSecretField('icuId')}
          />
          <SecretInput
            id="msIcuKey"
            label="API Key"
            value={state.icuKey}
            error={secretErrs.icuKey}
            onChange={(v) => handleSecret('icuKey', v)}
            onClear={() => clearSecretField('icuKey')}
          />
          {state.lastSync ? (
            <div className="text-[11px] text-emerald-400">上次同步：{state.lastSync}</div>
          ) : state.lastSyncError ? (
            <div className="text-[11px] text-rose-300">{state.lastSyncError}</div>
          ) : null}
        </div>

        {/* Gemini */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-100">AI 教練服務</h3>
            <button
              type="button"
              disabled={testingAi}
              onClick={() => void handleTestGemini()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-sky-500 text-slate-950 font-extrabold text-xs disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" /> {testingAi ? '測試中…' : '測試連線'}
            </button>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            AI 教練已改由伺服器統一連線，開啟程式即可直接使用跑前戰術、跑後講評、週期回顧與教練對話。
          </p>
          <div>
            <label htmlFor="msGeminiModel" className="block text-xs font-semibold text-slate-400 mb-1">
              偏好模型（選填）
            </label>
            <select
              id="msGeminiModel"
              value={state.geminiPreferredModel || ''}
              onChange={(e) =>
                updateState((d) => {
                  d.geminiPreferredModel = e.target.value;
                })
              }
              className="w-full h-10 rounded-xl bg-[#171e29] border border-white/15 px-3 text-xs text-slate-100"
            >
              <option value="">自動選擇預設模型（gemini-helium）</option>
              {(models.length ? models : ['gemini-helium', 'gemini-3.5-flash-lite']).map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
        </div>

        {/* GitHub Private Gist Sync */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-100">GitHub Private Gist 雲端同步</h3>
          <SecretInput
            id="msGhToken"
            label="GitHub Personal Access Token (gist scope)"
            value={state.ghToken}
            error={secretErrs.ghToken}
            onChange={(v) => handleSecret('ghToken', v)}
            onClear={() => clearSecretField('ghToken')}
          />
          <SecretInput
            id="msGhGistId"
            label="Gist ID（首次可留空自動建立）"
            value={state.ghGistId}
            onChange={(v) => handleSecret('ghGistId', v)}
            onClear={() => clearSecretField('ghGistId')}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void connectCloud()}
              className="px-3.5 py-2 rounded-full bg-white/10 text-xs font-bold text-slate-100 hover:bg-white/16"
            >
              連線／建立 Gist
            </button>
            <button
              type="button"
              onClick={() => void pushToCloud(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-xs font-bold text-emerald-300"
            >
              <CloudUpload className="w-3.5 h-3.5" /> 上傳雲端
            </button>
            <button
              type="button"
              onClick={() => void pullFromCloud(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-sky-500/20 border border-sky-500/40 text-xs font-bold text-sky-300"
            >
              <CloudDownload className="w-3.5 h-3.5" /> 下載還原
            </button>
          </div>
          <div className="text-[11px] text-slate-500">
            版本 v{state.cloudBaseRev || 0}{state.cloudLastSync ? ` · 上次雲端同步 ${state.cloudLastSync}` : ''}
          </div>
        </div>

        {/* HealthFit CSV Import & Safe JSON Backup */}
        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-100">資料匯入與安全備份</h3>
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) void importHealthFitCsvFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={backupInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importBackupFile(f);
              e.target.value = '';
            }}
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              className="h-11 px-3 rounded-xl bg-[#171e29] border border-white/15 text-xs font-bold text-sky-300 inline-flex items-center justify-center gap-1.5 hover:bg-[#1f2836]"
            >
              <FileSpreadsheet className="w-4 h-4" /> 匯入 HealthFit CSV
            </button>
            <button
              type="button"
              onClick={downloadSafeBackup}
              className="h-11 px-3 rounded-xl bg-[#171e29] border border-white/15 text-xs font-bold text-emerald-300 inline-flex items-center justify-center gap-1.5 hover:bg-[#1f2836]"
            >
              <Download className="w-4 h-4" /> 匯出安全備份
            </button>
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="h-11 px-3 rounded-xl bg-[#171e29] border border-white/15 text-xs font-bold text-slate-200 inline-flex items-center justify-center gap-1.5 hover:bg-[#1f2836]"
            >
              <Upload className="w-4 h-4" /> 匯入 JSON 備份
            </button>
          </div>
          <p className="text-[11px] text-slate-500 leading-relaxed">
            個人外部帳號 Token（Intervals.icu、GitHub Gist）僅存於本機 <code className="text-slate-400">rc_local_secrets</code>，匯出 JSON 與推送 Private Gist 時會自動過濾剝除。
          </p>
        </div>
      </div>
    </ModalShell>
  );
}

export function CloudConflictModal() {
  const { state, pendingConflictBundle, resolveConflict, downloadSafeBackup, setOpenModal } = useApp();
  if (!pendingConflictBundle) return null;

  const c = pendingConflictBundle.core;
  const prof = (c.profile || {}) as { userName?: string };
  const pl = (c.plan || {}) as {
    intensity?: string;
    raceName?: string;
    raceDate?: string;
    bRace?: string;
    bRaceDate?: string;
    weekTemplate?: import('../../types').WeekTemplateRole[];
  };
  const intLbl = (v?: string) => (v === 'intense' ? 'Hard' : v === 'steady' ? 'Easy' : 'Normal');
  const fmtIsoShort = (iso?: string) => (iso ? iso.slice(0, 16).replace('T', ' ') : '--');
  const idMismatch = Boolean(c.icuId && state.icuId && c.icuId !== state.icuId);

  return (
    <ModalShell title="偵測到雲端版本衝突" onClose={() => setOpenModal(null)} maxWidthClass="max-w-[480px]">
      <div className="space-y-3.5">
        {idMismatch ? (
          <div className="rounded-xl border border-rose-400/50 bg-rose-500/12 px-3 py-2 text-xs text-rose-200 leading-relaxed">
            ⚠ 帳號不一致警告：雲端存檔運動員 ID 為 <strong>{c.icuId}</strong>，本機為 <strong>{state.icuId}</strong>，請確認是否為同一跑者帳號！
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2.5 text-[11.5px]">
          <div className="rounded-2xl border border-sky-400/40 bg-[#11161e] p-3 space-y-1.5">
            <h4 className="text-xs font-extrabold text-sky-300">☁ 雲端版本</h4>
            <div className="text-slate-400">來源裝置<strong className="block text-slate-100">{c.deviceName || '未知'} · rev {c.rev || 1}</strong></div>
            <div className="text-slate-400">更新時間<strong className="block text-slate-100 tabular-nums">{fmtIsoShort(c.updatedAt)}</strong></div>
            <div className="text-slate-400">姓名／難度<strong className="block text-slate-100">{prof.userName || '未設'} · {intLbl(pl.intensity)}</strong></div>
            <div className="text-slate-400">主賽事<strong className="block text-slate-100">{pl.raceName || '未設'} ({pl.raceDate || '--'})</strong></div>
            <div className="text-slate-400">B 級賽事<strong className="block text-slate-100">{pl.bRaceDate ? `${pl.bRace || 'B 賽'} (${pl.bRaceDate})` : '無'}</strong></div>
            <div className="text-slate-400">每週排程<strong className="block text-slate-100">{fmtTemplateShort(Array.isArray(pl.weekTemplate) ? pl.weekTemplate : [])}</strong></div>
            <div className="text-slate-400">配速基準<strong className="block text-slate-100">{c.paces?.t || '--'} ({c.paces?.source || '未設'})</strong></div>
          </div>

          <div className="rounded-2xl border border-emerald-400/40 bg-[#11161e] p-3 space-y-1.5">
            <h4 className="text-xs font-extrabold text-emerald-300">📱 本機版本</h4>
            <div className="text-slate-400">目前裝置<strong className="block text-slate-100">本機 · base {state.cloudBaseRev || 0}</strong></div>
            <div className="text-slate-400">修改時間<strong className="block text-slate-100 tabular-nums">{fmtIsoShort(state.localUpdatedAt)}</strong></div>
            <div className="text-slate-400">姓名／難度<strong className="block text-slate-100">{state.userName || '未設'} · {intLbl(state.intensity)}</strong></div>
            <div className="text-slate-400">主賽事<strong className="block text-slate-100">{state.raceName || '未設'} ({state.raceDate || '--'})</strong></div>
            <div className="text-slate-400">B 級賽事<strong className="block text-slate-100">{state.bRaceDate ? `${state.bRace || 'B 賽'} (${state.bRaceDate})` : '無'}</strong></div>
            <div className="text-slate-400">每週排程<strong className="block text-slate-100">{fmtTemplateShort(state.weekTemplate || [])}</strong></div>
            <div className="text-slate-400">配速基準<strong className="block text-slate-100">{state.paces?.t || '--'} ({state.paces?.source || '未設'})</strong></div>
          </div>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          註：雲端版本僅同步訓練資料與舊課表紀錄，不會覆蓋介面版本；採用後會自動重新校準首週殘週與週跑量提醒。
        </p>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => void resolveConflict('cloud')}
            className="w-full py-3.5 rounded-full bg-white text-slate-950 font-extrabold text-sm"
          >
            ☁ 採用雲端並覆蓋本機（不重推手錶）
          </button>
          <button
            type="button"
            onClick={() => void resolveConflict('local')}
            className="w-full py-3.5 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-sm"
          >
            📱 以此裝置覆蓋雲端（並同步手錶）
          </button>
          <button
            type="button"
            onClick={downloadSafeBackup}
            className="w-full py-3 rounded-full bg-[#171e29] border border-white/15 text-slate-200 font-bold text-xs"
          >
            💾 先匯出本機備份 JSON
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

export function ReviewModal() {
  const { state, activeReviewRef, closeReview, openReview, updateState, showToast } = useApp();
  const [aiBusy, setAiBusy] = useState(false);
  const autoGenFiredRef = useRef<string | null>(null);
  const activeReqRef = useRef(0);

  const type = activeReviewRef?.type || 'weekly';
  const rawPeriodId = activeReviewRef?.periodId || '';
  const periodId = type === 'weekly' ? normalizeWeeklyPeriodId(rawPeriodId) : rawPeriodId;
  const pastPlanIdx = activeReviewRef?.pastPlanIdx;

  const { startDate, endDate, prevStart, prevEnd, isMtd, options } = useMemo(() => {
    const today = todayStr();
    if (type === 'weekly') {
      const bounds = getISOWeekBounds(periodId || today);
      const opts = getAvailableWeeks(state, today);
      return {
        startDate: bounds.start,
        endDate: bounds.end,
        prevStart: addDays(bounds.start, -7),
        prevEnd: addDays(bounds.start, -1),
        isMtd: bounds.end > today,
        options: Array.from(new Set([periodId, ...opts].filter(Boolean))).sort().reverse(),
      };
    }
    if (type === 'monthly') {
      const opts = getAvailableMonths(state.activities, today);
      const m = periodId || opts[0];
      const y = Number(m.slice(0, 4));
      const mo = Number(m.slice(5, 7));
      const start = `${m}-01`;
      const lastDay = new Date(y, mo, 0).getDate();
      const end = `${m}-${String(lastDay).padStart(2, '0')}`;
      const pDt = new Date(y, mo - 2, 1);
      const pStart = `${pDt.getFullYear()}-${String(pDt.getMonth() + 1).padStart(2, '0')}-01`;
      const pLast = new Date(pDt.getFullYear(), pDt.getMonth() + 1, 0).getDate();
      const pEnd = `${pDt.getFullYear()}-${String(pDt.getMonth() + 1).padStart(2, '0')}-${String(pLast).padStart(2, '0')}`;
      return { startDate: start, endDate: end, prevStart: pStart, prevEnd: pEnd, isMtd: end > today, options: opts };
    }
    const opts = getAvailableYears(state.activities, today);
    const y = periodId || opts[0];
    const start = `${y}-01-01`;
    const end = `${y}-12-31`;
    const py = String(Number(y) - 1);
    return { startDate: start, endDate: end, prevStart: `${py}-01-01`, prevEnd: `${py}-12-31`, isMtd: end > today, options: opts };
  }, [type, periodId, state]);

  const actsNow = useMemo(() => state.activities.filter((a) => a.date >= startDate && a.date <= endDate), [state.activities, startDate, endDate]);
  const actsPrev = useMemo(() => state.activities.filter((a) => a.date >= prevStart && a.date <= prevEnd), [state.activities, prevStart, prevEnd]);
  const wlNow = useMemo(() => state.wellnessSeries.filter((w) => w.date >= startDate && w.date <= endDate), [state.wellnessSeries, startDate, endDate]);
  const wlPrev = useMemo(() => state.wellnessSeries.filter((w) => w.date >= prevStart && w.date <= prevEnd), [state.wellnessSeries, prevStart, prevEnd]);

  const stNow = useMemo(() => computePeriodStats(actsNow, wlNow), [actsNow, wlNow]);
  const stPrev = useMemo(() => computePeriodStats(actsPrev, wlPrev), [actsPrev, wlPrev]);
  const isCold = useMemo(
    () => detectColdStartPeriod(startDate, stNow, type, state.activities, state.wellnessSeries),
    [startDate, stNow, type, state.activities, state.wellnessSeries]
  );

  const cacheKey = `${type}_${periodId}`;
  const cached = state.reviews?.[cacheKey] || (type === 'weekly' && startDate ? state.reviews?.[`weekly_${startDate}`] : undefined);
  const hrTotal = stNow.hrZones ? stNow.hrZones.reduce((s, n) => s + n, 0) : 0;

  const handleGenReview = useCallback(async () => {
    if (!periodId) return;
    const reqId = ++activeReqRef.current;
    const targetKey = cacheKey;
    setAiBusy(true);
    try {
      const prompt = buildReviewPrompt({ st: state, type, periodId, stNow, stPrev, isMtd, startDate, endDate, pastPlanIdx });
      const res = await callGemini(state, prompt);
      updateState(
        (d) => {
          d.reviews[targetKey] = {
            text: res.text,
            createdAt: new Date().toLocaleString('zh-TW', { hour12: false }),
            model: res.model,
          };
          d.geminiModel = res.model;
        },
        { markCloudDirty: true }
      );
    } catch (e) {
      if (activeReqRef.current === reqId) {
        showToast(e instanceof Error ? e.message : '回顧產生失敗');
      }
    } finally {
      if (activeReqRef.current === reqId) {
        setAiBusy(false);
      }
    }
  }, [cacheKey, endDate, isMtd, pastPlanIdx, periodId, showToast, stNow, stPrev, startDate, state, type, updateState]);

  useEffect(() => {
    if (!activeReviewRef?.autoGenerate || !periodId || cached?.text) return;
    const tokenKey = `${cacheKey}_${activeReviewRef.openToken ?? ''}`;
    if (autoGenFiredRef.current === tokenKey) return;
    autoGenFiredRef.current = tokenKey;
    void handleGenReview();
  }, [activeReviewRef?.autoGenerate, activeReviewRef?.openToken, cacheKey, cached?.text, handleGenReview, periodId]);

  if (!activeReviewRef) return null;

  return (
    <ModalShell
      title={type === 'weekly' ? '週訓練回顧' : type === 'monthly' ? '月訓練回顧' : '年度訓練回顧'}
      onClose={closeReview}
      maxWidthClass="max-w-[480px]"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            {(['weekly', 'monthly', 'yearly'] as const).map((rt) => (
              <button
                key={rt}
                type="button"
                onClick={() => openReview(rt)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold ${
                  type === rt ? 'bg-white text-slate-950' : 'bg-[#171e29] text-slate-300'
                }`}
              >
                {rt === 'weekly' ? '週' : rt === 'monthly' ? '月' : '年'}
              </button>
            ))}
          </div>
          <select
            aria-label="選擇回顧期間"
            value={periodId}
            onChange={(e) => openReview(type, e.target.value)}
            className="h-9 rounded-xl bg-[#171e29] border border-white/15 px-3 text-xs text-slate-100 tabular-nums"
          >
            {options.map((o) => {
              const label = type === 'weekly' ? `${o} (${fmtWeekDateRange(getISOWeekBounds(o).start)})` : o;
              return (
                <option key={o} value={o}>{label}</option>
              );
            })}
          </select>
        </div>

        {isCold ? (
          <div className="rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-200">
            冷啟動保護：本期之前缺少足夠歷史負荷，CTL 上升屬系統初始建檔現象。
          </div>
        ) : null}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 tabular-nums">
          <div className="rounded-xl border border-white/10 bg-[#11161e] p-3">
            <div className="text-[10px] text-slate-400">總距離</div>
            <div className="text-lg font-black text-slate-50">{stNow.dist} km</div>
            <div className="text-[10px] text-slate-500">前期 {stPrev.dist} km</div>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#11161e] p-3">
            <div className="text-[10px] text-slate-400">總時間</div>
            <div className="text-lg font-black text-slate-50">{fmtDur(stNow.durMin)}</div>
            <div className="text-[10px] text-slate-500">{stNow.count} 堂</div>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#11161e] p-3">
            <div className="text-[10px] text-slate-400">訓練負荷</div>
            <div className="text-lg font-black text-slate-50">{stNow.load}</div>
            <div className="text-[10px] text-slate-500">均 EF {stNow.avgEF ?? '--'}</div>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#11161e] p-3">
            <div className="text-[10px] text-slate-400">生理均值</div>
            <div className="text-sm font-black text-slate-50 mt-0.5">HRV {stNow.hrv?.toFixed(0) ?? '--'}</div>
            <div className="text-[10px] text-slate-500">
              RHR {stNow.rhr?.toFixed(0) ?? '--'} · 睡 {stNow.sleepHrs != null ? fmtSleep(stNow.sleepHrs) : '--'}
            </div>
          </div>
        </div>

        {stNow.hrZones && hrTotal > 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-2">
            <div className="text-xs font-extrabold text-slate-200">心率區間分布</div>
            {['Z1', 'Z2', 'Z3', 'Z4', 'Z5'].map((lbl, i) => {
              const sec = stNow.hrZones![i] || 0;
              const pct = Math.round((sec / hrTotal) * 100);
              const color = ['bg-slate-400', 'bg-emerald-500', 'bg-sky-400', 'bg-amber-400', 'bg-rose-500'][i];
              return (
                <div key={lbl} className="flex items-center gap-2 text-xs tabular-nums">
                  <span className="w-7 text-slate-400 font-bold">{lbl}</span>
                  <div className="flex-1 h-2.5 rounded-full bg-white/8 overflow-hidden">
                    <div className={`h-full ${color}`} style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-10 text-right text-slate-200 font-bold">{pct}%</span>
                </div>
              );
            })}
          </div>
        ) : null}

        <div className="rounded-2xl border border-white/10 bg-[#11161e] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-extrabold text-slate-100 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-emerald-400" /> AI 教練講評
            </h4>
            <button
              type="button"
              disabled={aiBusy}
              onClick={() => void handleGenReview()}
              className="px-3.5 py-1.5 rounded-full bg-emerald-500 text-slate-950 font-extrabold text-xs disabled:opacity-50"
            >
              {aiBusy ? '撰寫中…' : cached ? '重新產生' : '產生 AI 回顧'}
            </button>
          </div>
          {cached?.text ? (
            <>
              <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap">{cached.text}</p>
              <div className="text-[11px] text-slate-500">{cached.model} · {cached.createdAt}</div>
            </>
          ) : (
            <p className="text-xs text-slate-500">結合距離、負荷、心率分布與各堂筆記，產生本期重點與下週建議。</p>
          )}
        </div>
      </div>
    </ModalShell>
  );
}
