import React, { useEffect, useRef } from 'react';
import { Plus } from 'lucide-react';
import type { IntensityLevel, RaceType, WeekTemplateRole } from '../../types';
import { WEEK_DAYS_MON, WT_ROLE_META } from '../../core/constants';
import { checkTemplateBufferWarnings, fmtTemplateShort } from '../../core/reviews';

const ROLE_ICON: Record<WeekTemplateRole, string> = {
  long: '🏁',
  quality1: '⚡',
  quality2: '⚡',
  easy: '🏃',
  rest: '💤',
};

export function WeekTemplateEditor({
  template,
  onChange,
  raceType = 'FM',
  intensity = 'balanced',
}: {
  template: WeekTemplateRole[];
  onChange: (next: WeekTemplateRole[]) => void;
  raceType?: RaceType;
  intensity?: IntensityLevel;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const tplRef = useRef(template);
  const onChangeRef = useRef(onChange);
  tplRef.current = template;
  onChangeRef.current = onChange;

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  const warnings = checkTemplateBufferWarnings(template);
  const runCount = template.filter((r) => r !== 'rest').length;
  const minD = raceType === 'FM' ? 3 : 2;
  const maxQBudget = intensity === 'steady' || runCount <= 3 ? 1 : 2;

  const setRole = (idx: number, newRole: WeekTemplateRole) => {
    const cur = tplRef.current;
    if (newRole === 'rest') {
      if (cur[idx] === 'long') return;
      if (runCount <= minD) return;
      const next = [...cur];
      next[idx] = 'rest';
      onChange(next);
      return;
    }
    const next = [...cur];
    if (newRole === 'long' || newRole === 'quality1' || newRole === 'quality2') {
      const prevIdx = next.indexOf(newRole);
      if (prevIdx >= 0 && prevIdx !== idx) {
        next[prevIdx] = next[idx] === 'rest' ? 'easy' : next[idx];
      }
    }
    next[idx] = newRole;
    onChange(next);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, fromIdx: number) => {
    const curTpl = tplRef.current;
    if (!curTpl[fromIdx] || curTpl[fromIdx] === 'rest') return;
    e.preventDefault();
    e.stopPropagation();

    // Ensure any stale drag is cleaned up first
    cleanupDragRef.current?.();

    const board = boardRef.current;
    if (!board) return;
    const srcCard = board.querySelector(`[data-wt-card="${fromIdx}"]`) as HTMLElement | null;
    if (!srcCard) return;

    const handle = e.currentTarget;
    const pointerId = e.pointerId;
    const rect = srcCard.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;

    const ghost = srcCard.cloneNode(true) as HTMLElement;
    ghost.classList.add('reorder-ghost');
    ghost.style.width = `${rect.width}px`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    document.body.appendChild(ghost);
    srcCard.classList.add('dragging-src');

    let hoverIdx: number | null = null;
    let finished = false;

    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // ignore if capture unavailable
    }

    const clearHover = () => {
      board.querySelectorAll('[data-wt-slot-box]').forEach((el) => {
        el.classList.remove('drag-over-slot', 'drag-over-empty-slot');
      });
    };

    const cleanup = () => {
      if (finished) return;
      finished = true;
      try {
        handle.releasePointerCapture(pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      ghost.remove();
      srcCard.classList.remove('dragging-src');
      clearHover();
      if (cleanupDragRef.current === cleanup) cleanupDragRef.current = null;
    };

    const onMove = (ev: PointerEvent) => {
      ev.preventDefault();
      ghost.style.top = `${ev.clientY - offsetY}px`;
      clearHover();
      const el = document.elementFromPoint(ev.clientX, ev.clientY);
      const row = el ? (el.closest('[data-wt-row]') as HTMLElement | null) : null;
      if (row && board.contains(row)) {
        const tIdx = Number(row.dataset.wtRow);
        if (Number.isInteger(tIdx) && tIdx >= 0 && tIdx <= 6 && tIdx !== fromIdx) {
          hoverIdx = tIdx;
          const box = row.querySelector('[data-wt-slot-box]');
          if (box) {
            box.classList.add(tplRef.current[tIdx] === 'rest' ? 'drag-over-empty-slot' : 'drag-over-slot');
          }
          return;
        }
      }
      hoverIdx = null;
    };

    const onUp = () => {
      const target = hoverIdx;
      cleanup();
      if (target !== null && target !== fromIdx) {
        const next = [...tplRef.current];
        const tmp = next[target];
        next[target] = next[fromIdx];
        next[fromIdx] = tmp;
        onChangeRef.current(next);
      }
    };

    const onCancel = () => {
      cleanup();
    };

    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
  };

  const roleColor = (r: WeekTemplateRole) =>
    r === 'long'
      ? 'border-white/16 border-l-4 border-l-[#38bdf8] bg-[linear-gradient(135deg,rgba(56,189,248,0.10),#171e29)]'
      : r === 'quality1'
        ? 'border-white/16 border-l-4 border-l-[#f43f5e] bg-[linear-gradient(135deg,rgba(244,63,94,0.11),#171e29)]'
        : r === 'quality2'
          ? 'border-white/16 border-l-4 border-l-[#f59e0b] bg-[linear-gradient(135deg,rgba(245,158,11,0.10),#171e29)]'
          : 'border-white/16 border-l-4 border-l-[#22c55e] bg-[#171e29]';

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[#8b96a8]">
        <span>
          每週 <strong className="text-[#f3f6fb] tabular-nums">{runCount}</strong> 天 · {fmtTemplateShort(template)}
        </span>
        <span className="tabular-nums text-[11px] font-bold text-[#22c55e]">
          單週品質上限 {maxQBudget} 堂
        </span>
      </div>

      {warnings.length > 0 ? (
        <div className="rounded-[12px] border border-[rgba(245,158,11,0.42)] bg-[rgba(245,158,11,0.14)] px-3 py-2 text-[11.5px] text-[#fcd34d] leading-[1.45]">
          {warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </div>
      ) : null}

      <div ref={boardRef} className="space-y-[6px] select-none">
        {WEEK_DAYS_MON.map((dayLabel, idx) => {
          const role = template[idx] || 'rest';
          const isRest = role === 'rest';
          const canDel = (role === 'easy' || role === 'quality2') && runCount > minD;
          const meta = WT_ROLE_META[role] || WT_ROLE_META.easy;
          const q2Demoted = role === 'quality2' && maxQBudget < 2;
          const roleOpts: Array<{ v: WeekTemplateRole; lbl: string }> = [
            { v: 'long', lbl: '🏁 長跑日' },
            { v: 'quality1', lbl: '⚡ 主品質' },
            ...(maxQBudget >= 2 || role === 'quality2'
              ? [{ v: 'quality2' as WeekTemplateRole, lbl: q2Demoted ? '⚡ 次品質(降階)' : '⚡ 次品質' }]
              : []),
            { v: 'easy', lbl: '🏃 輕鬆跑' },
          ];

          return (
            <div key={dayLabel} data-wt-row={idx} className="flex items-center gap-2 min-h-[54px] min-w-0">
              <div className="w-[30px] text-center text-[12px] font-extrabold text-[#8b96a8] shrink-0">
                {dayLabel}
              </div>

              {isRest ? (
                <div
                  data-wt-slot-box="1"
                  className="flex-1 min-w-0 flex items-center justify-between rounded-[13px] border border-dashed border-white/10 px-3 py-[10px] text-[12px] text-[#5d6778] transition-colors"
                >
                  <span>💤 休息日</span>
                  {runCount < 6 ? (
                    <button
                      type="button"
                      onClick={() => setRole(idx, 'easy')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] bg-white/8 border border-white/10 text-[#f3f6fb] text-[11px] font-bold hover:bg-white/14 shrink-0"
                    >
                      <Plus className="w-3 h-3" /> 輕鬆跑
                    </button>
                  ) : (
                    <span className="text-[10.5px]">已達 6 天上限</span>
                  )}
                </div>
              ) : (
                <div
                  data-wt-slot-box="1"
                  data-wt-card={idx}
                  className={`flex-1 min-w-0 flex items-center gap-1.5 rounded-[13px] border px-2 py-2 transition-colors ${roleColor(role)}`}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-[12px] font-extrabold text-[#f3f6fb] truncate">
                      {ROLE_ICON[role]} {meta.title}
                    </div>
                    {meta.sub ? (
                      <div className="text-[10px] text-[#8b96a8] leading-[1.3] truncate">{meta.sub}</div>
                    ) : null}
                    {q2Demoted ? (
                      <div className="mt-1 text-[10px] text-[#f59e0b] leading-[1.3]">
                        上限 1 堂（{intensity === 'steady' ? 'Easy' : '3 天跑'}），自動降為輕鬆跑
                      </div>
                    ) : null}
                  </div>

                  <select
                    aria-label={`${dayLabel}切換角色`}
                    value={role}
                    onChange={(e) => setRole(idx, e.target.value as WeekTemplateRole)}
                    className="bg-white/[0.09] border border-white/16 rounded-[8px] px-1 h-[28px] text-[11px] font-bold text-[#f3f6fb] focus:outline-none focus:border-[#22c55e] shrink-0 w-[78px]"
                  >
                    {roleOpts.map((o) => (
                      <option key={o.v} value={o.v} className="bg-[#171e29]">
                        {o.lbl}
                      </option>
                    ))}
                  </select>

                  {canDel ? (
                    <button
                      type="button"
                      onClick={() => setRole(idx, 'rest')}
                      title="改為休息日"
                      aria-label={`移除${dayLabel}`}
                      className="w-6 h-6 rounded-[7px] bg-white/8 border border-white/10 flex items-center justify-center text-[#fda4af] hover:bg-rose-500/20 text-[11px] font-black shrink-0"
                    >
                      ✕
                    </button>
                  ) : null}

                  <div
                    role="button"
                    tabIndex={0}
                    aria-label={`拖曳調整${dayLabel}`}
                    onPointerDown={(e) => handlePointerDown(e, idx)}
                    className="w-6 h-8 rounded-[7px] flex items-center justify-center text-[19px] leading-none text-[#8b96a8] hover:text-white active:text-[#22c55e] cursor-grab active:cursor-grabbing touch-none shrink-0"
                  >
                    ≡
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="text-[11px] text-[#5d6778]">拖曳右側「≡」即可直接對調日期；切換角色採一進一出保護。</div>
    </div>
  );
}
