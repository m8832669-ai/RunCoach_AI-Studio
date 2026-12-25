import React, { useEffect, useMemo, useRef } from 'react';
import { Minus, Plus } from 'lucide-react';

interface GelCarbWheelPickerProps {
  value: number;
  onChange: (nextVal: number) => void;
  min?: number;
  max?: number;
}

const ITEM_HEIGHT = 36;
const MARKET_PRESETS: Array<{ g: number; hint: string }> = [
  { g: 22, hint: 'GU / SiS' },
  { g: 25, hint: 'Maurten 100' },
  { g: 30, hint: 'PF30 / C30' },
  { g: 40, hint: 'Beta Fuel' },
  { g: 45, hint: '高碳膠' },
];

export const GelCarbWheelPicker: React.FC<GelCarbWheelPickerProps> = ({
  value,
  onChange,
  min = 20,
  max = 50,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const suppressUntilRef = useRef<number>(0);

  const clampedVal = Math.max(min, Math.min(max, Math.round(value || 25)));
  const items = useMemo(
    () => Array.from({ length: max - min + 1 }, (_, i) => min + i),
    [min, max]
  );

  const scrollToValue = (targetVal: number, behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(items.length - 1, targetVal - min));
    suppressUntilRef.current = Date.now() + (behavior === 'smooth' ? 320 : 80);
    el.scrollTo({ top: idx * ITEM_HEIGHT, behavior });
  };

  useEffect(() => {
    scrollToValue(clampedVal, 'auto');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [min, max]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const currentIdx = Math.round(el.scrollTop / ITEM_HEIGHT);
    const targetIdx = clampedVal - min;
    if (currentIdx !== targetIdx && Date.now() > suppressUntilRef.current) {
      scrollToValue(clampedVal, 'smooth');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clampedVal]);

  useEffect(() => {
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleScroll = () => {
    if (Date.now() < suppressUntilRef.current) return;
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el) return;
      const idx = Math.max(0, Math.min(items.length - 1, Math.round(el.scrollTop / ITEM_HEIGHT)));
      const nextVal = min + idx;
      if (nextVal !== clampedVal) onChange(nextVal);
    }, 90);
  };

  const commitValue = (next: number) => {
    const safe = Math.max(min, Math.min(max, next));
    scrollToValue(safe, 'smooth');
    if (safe !== clampedVal) onChange(safe);
  };

  return (
    <div className="rounded-[13px] border border-white/8 bg-white/[0.035] px-3 py-[10px]">
      <div className="flex items-center justify-between gap-2 text-[12px] text-[#8b96a8] mb-2">
        <span>單包能量膠碳水（市售 {min}–{max}g）</span>
        <strong className="text-[#22c55e] tabular-nums">{clampedVal} g / 包</strong>
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          aria-label="減少 1 克"
          disabled={clampedVal <= min}
          onClick={() => commitValue(clampedVal - 1)}
          className="w-9 h-9 rounded-full bg-[#171e29] border border-white/10 text-[#f3f6fb] flex items-center justify-center disabled:opacity-35 active:scale-95 transition shrink-0"
        >
          <Minus className="w-4 h-4" />
        </button>

        <div className="relative flex-1 h-[108px] rounded-[12px] bg-[#0f141c] border border-white/8 overflow-hidden select-none">
          {/* Center highlight band */}
          <div className="pointer-events-none absolute inset-x-2 top-1/2 -translate-y-1/2 h-[36px] rounded-[8px] border border-[rgba(34,197,94,0.45)] bg-[rgba(34,197,94,0.1)]" />
          {/* Top / bottom fade masks */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-8 bg-gradient-to-b from-[#0f141c] to-transparent z-10" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[#0f141c] to-transparent z-10" />

          <div
            ref={scrollRef}
            onScroll={handleScroll}
            role="listbox"
            aria-label="單包能量膠碳水克數滾輪"
            className="h-full overflow-y-auto snap-y snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden py-[36px]"
          >
            {items.map((g) => {
              const active = g === clampedVal;
              return (
                <button
                  key={g}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => commitValue(g)}
                  className={`w-full h-[36px] snap-center flex items-center justify-center tabular-nums transition ${
                    active
                      ? 'text-[17px] font-black text-[#22c55e]'
                      : 'text-[13px] font-semibold text-[#8b96a8]/75 hover:text-[#cbd5e1]'
                  }`}
                >
                  {g} g
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          aria-label="增加 1 克"
          disabled={clampedVal >= max}
          onClick={() => commitValue(clampedVal + 1)}
          className="w-9 h-9 rounded-full bg-[#171e29] border border-white/10 text-[#f3f6fb] flex items-center justify-center disabled:opacity-35 active:scale-95 transition shrink-0"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      <div className="flex gap-1.5 mt-2.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {MARKET_PRESETS.map((p) => (
          <button
            key={p.g}
            type="button"
            onClick={() => commitValue(p.g)}
            className={`flex-1 min-w-[54px] py-[5px] px-1 rounded-full text-[11px] font-bold border transition whitespace-nowrap ${
              clampedVal === p.g
                ? 'bg-[rgba(34,197,94,0.14)] border-[rgba(34,197,94,0.55)] text-[#22c55e]'
                : 'bg-[#171e29] border-white/8 text-[#8b96a8]'
            }`}
            title={p.hint}
          >
            {p.g}g
          </button>
        ))}
      </div>
      <div className="text-[10.5px] text-[#64748b] mt-1.5 text-center">
        上下滑動或點 ± 調整（常見：GU/SiS 22g · Maurten 25g · PF30 30g · Beta Fuel 40g）
      </div>
    </div>
  );
};
