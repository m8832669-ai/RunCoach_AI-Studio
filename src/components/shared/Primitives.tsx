import React, { useState } from 'react';
import { ChevronLeft, Eye, EyeOff } from 'lucide-react';

export function ModalShell({
  title,
  onClose,
  rightSlot,
  zClass = 'z-[95]',
  maxWidthClass = 'max-w-[480px]',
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
      className={`fixed inset-0 ${zClass} bg-[#07090d]/[0.97] backdrop-blur-md overflow-y-auto px-[14px] pt-3 pb-10 safe-top safe-bottom animate-fade-in`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className={`${maxWidthClass} mx-auto`}>
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 py-2 pb-3.5 bg-[#07090d]/[0.92] backdrop-blur-[10px]">
          <button
            type="button"
            onClick={onClose}
            aria-label="返回"
            className="w-[46px] h-[46px] rounded-full bg-[#171e29] border border-white/16 flex items-center justify-center text-[#f3f6fb] hover:bg-[#1f2836] active:scale-95 transition shrink-0"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
          <h2 className="text-[17px] font-extrabold text-[#f3f6fb] truncate">{title}</h2>
          <div className="min-w-[46px] flex items-center justify-end">{rightSlot}</div>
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
        <label htmlFor={id} className="text-[12px] font-semibold text-[#8b96a8]">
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
          className={`w-full h-11 rounded-[12px] bg-[#171e29] border border-white/16 px-3 pr-11 text-[14px] text-[#f3f6fb] placeholder:text-[#5d6778] focus:outline-none focus:border-[#22c55e] transition ${
            masked && value ? 'secret-masked' : ''
          }`}
        />
        <button
          type="button"
          onClick={() => setMasked((m) => !m)}
          aria-label={masked ? '顯示內容' : '隱藏內容'}
          className="absolute right-1.5 w-[34px] h-[34px] rounded-full flex items-center justify-center text-[#8b96a8] hover:text-[#f3f6fb] active:bg-white/10"
        >
          {masked ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
        </button>
      </div>
      {error ? <p className="text-[12px] font-bold text-rose-300">{error}</p> : null}
    </div>
  );
}

export function ProgressRing({
  value,
  max,
  color,
  size = 28,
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
  height = 48,
  showEndDot = true,
}: {
  values: Array<number | null>;
  color?: string;
  width?: number;
  height?: number;
  showEndDot?: boolean;
}) {
  const clean = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (clean.length < 2) {
    return (
      <div className="flex items-center justify-center text-[11px] text-[#5d6778]" style={{ height }}>
        資料不足
      </div>
    );
  }
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = Math.max(0.01, max - min);
  const coords = clean.map((v, i) => ({
    x: (i / (clean.length - 1)) * (width - 10) + 5,
    y: height - 6 - ((v - min) / span) * (height - 12),
  }));
  const pts = coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const last = coords[coords.length - 1];
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible" style={{ height }}>
      <polyline fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
      {showEndDot && last ? <circle cx={last.x} cy={last.y} r="3.4" fill={color} /> : null}
    </svg>
  );
}

export function WorkoutBadge({
  type,
  completed,
  label,
  raceType,
  size = 'md',
}: {
  type: string;
  completed?: boolean;
  label?: string;
  raceType?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const isRace = type === 'race';
  const isBRace = type === 'b-race';
  const cls = isRace
    ? 'border-[#eab308] text-[#eab308]'
    : isBRace
      ? 'border-[#38bdf8] text-[#38bdf8]'
      : type === 'quality'
        ? 'border-[rgba(244,63,94,0.8)] text-[#f3f6fb]'
        : type === 'long'
          ? 'border-[rgba(56,189,248,0.8)] text-[#f3f6fb]'
          : 'border-white/28 text-[#f3f6fb]';

  const dimCls =
    size === 'lg'
      ? 'w-12 h-12 rounded-[14px] text-[14px]'
      : size === 'sm'
        ? 'w-[34px] h-[34px] rounded-[10px] text-[12px]'
        : 'w-10 h-10 rounded-[12px] text-[14px]';

  const defaultShort = isRace
    ? raceType === 'HM'
      ? '21'
      : '42'
    : isBRace
      ? 'B'
      : type === 'quality'
        ? 'Q'
        : type === 'long'
          ? 'L'
          : 'E';

  return (
    <div
      className={`relative ${dimCls} bg-[#0d121a] border-[1.5px] ${cls} flex flex-col items-center justify-center font-extrabold leading-none shrink-0`}
    >
      {label ? (
        <span>{label}</span>
      ) : isRace ? (
        <>
          <span>{defaultShort}</span>
          <span className="text-[8px] tracking-tight opacity-90 mt-0.5">KM</span>
        </>
      ) : isBRace ? (
        <>
          <span className="text-[12px]">B</span>
          <span className="text-[8px] opacity-85 mt-0.5">RACE</span>
        </>
      ) : (
        <span>{defaultShort}</span>
      )}
      {completed ? (
        <span className="absolute -right-[5px] -bottom-[5px] w-[17px] h-[17px] rounded-full bg-white text-[#07090d] flex items-center justify-center text-[10px] font-black shadow">
          ✓
        </span>
      ) : null}
    </div>
  );
}
