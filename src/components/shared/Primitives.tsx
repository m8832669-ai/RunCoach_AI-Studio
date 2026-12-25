import React, { useState } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';

export function ModalShell({
  title,
  onClose,
  rightSlot,
  zClass = 'z-50',
  maxWidthClass = 'max-w-xl',
  children,
}: {
  title: string;
  onClose: () => void;
  rightSlot?: React.ReactNode;
  zClass?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`fixed inset-0 ${zClass} bg-[#07090d]/95 backdrop-blur-md overflow-y-auto px-4 pt-3 pb-10 safe-top safe-bottom animate-fade-in`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`${maxWidthClass} mx-auto`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 py-2.5 mb-3 bg-[#07090d]/90 backdrop-blur-md border-b border-white/8">
          <button
            type="button"
            onClick={onClose}
            aria-label="關閉"
            className="w-11 h-11 rounded-full bg-[#171e29] border border-white/12 flex items-center justify-center text-slate-100 hover:bg-[#1f2836] active:scale-95 transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
          <h2 className="text-[17px] font-extrabold text-slate-50 truncate">{title}</h2>
          <div className="min-w-[44px] flex items-center justify-end">{rightSlot}</div>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SecretInput({
  id,
  label,
  value,
  placeholder,
  error,
  onChange,
  onClear,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  error?: string;
  onChange: (val: string) => void;
  onClear?: () => void;
}) {
  const [masked, setMasked] = useState(true);
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="text-xs font-semibold text-slate-400">
          {label}
        </label>
        {onClear && value ? (
          <button type="button" onClick={onClear} className="text-[11px] font-bold text-rose-300 hover:text-rose-200">
            清除
          </button>
        ) : null}
      </div>
      <div className="relative flex items-center">
        <input
          id={id}
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full h-11 rounded-xl bg-[#171e29] border border-white/15 px-3 pr-11 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition ${
            masked && value ? 'secret-masked' : ''
          }`}
        />
        <button
          type="button"
          onClick={() => setMasked((m) => !m)}
          aria-label={masked ? '顯示內容' : '隱藏內容'}
          className="absolute right-1.5 w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-100"
        >
          {masked ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
        </button>
      </div>
      {error ? <p className="text-xs font-bold text-rose-300">{error}</p> : null}
    </div>
  );
}

export function ProgressRing({
  value,
  max,
  color,
  size = 30,
}: {
  value: number | null;
  max: number;
  color: string;
  size?: number;
}) {
  const r = (size - 5) / 2;
  const c = 2 * Math.PI * r;
  const pct = value == null ? 0 : Math.max(0.06, Math.min(1, value / max));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth="3.2" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={value == null ? 'rgba(255,255,255,0.16)' : color}
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - pct)}
      />
    </svg>
  );
}

export function SparklineSVG({
  values,
  color = '#22c55e',
  width = 160,
  height = 42,
}: {
  values: Array<number | null>;
  color?: string;
  width?: number;
  height?: number;
}) {
  const clean = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (clean.length < 2) {
    return <div className="h-[42px] flex items-center text-[11px] text-slate-500">資料不足</div>;
  }
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = Math.max(0.01, max - min);
  const pts = clean
    .map((v, i) => {
      const x = (i / (clean.length - 1)) * (width - 6) + 3;
      const y = height - 4 - ((v - min) / span) * (height - 8);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[42px] overflow-visible">
      <polyline fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

export function WorkoutBadge({
  type,
  completed,
  label,
}: {
  type: string;
  completed?: boolean;
  label?: string;
}) {
  const cls =
    type === 'race'
      ? 'border-amber-400 text-amber-300'
      : type === 'b-race'
        ? 'border-sky-400 text-sky-300'
        : type === 'quality'
          ? 'border-rose-400/90 text-rose-300'
          : type === 'long'
            ? 'border-sky-400/90 text-sky-300'
            : 'border-white/25 text-emerald-300';
  const short = label || (type === 'race' ? 'A' : type === 'b-race' ? 'B' : type === 'quality' ? 'Q' : type === 'long' ? 'L' : 'E');
  return (
    <div className={`relative w-10 h-10 rounded-xl bg-[#0d121a] border-[1.5px] ${cls} flex items-center justify-center text-sm font-black shrink-0`}>
      {short}
      {completed ? (
        <span className="absolute -right-1.5 -bottom-1.5 w-[18px] h-[18px] rounded-full bg-white text-[#07090d] flex items-center justify-center text-[10px] font-black">
          ✓
        </span>
      ) : null}
    </div>
  );
}
