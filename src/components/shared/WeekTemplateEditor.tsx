import React from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { WeekTemplateRole } from '../../types';
import { WEEK_DAYS_MON, WT_ROLE_META } from '../../core/constants';
import { checkTemplateBufferWarnings, fmtTemplateShort } from '../../core/reviews';

export function WeekTemplateEditor({
  template,
  onChange,
}: {
  template: WeekTemplateRole[];
  onChange: (next: WeekTemplateRole[]) => void;
}) {
  const warnings = checkTemplateBufferWarnings(template);
  const runCount = template.filter((r) => r !== 'rest').length;

  const swapDays = (a: number, b: number) => {
    if (b < 0 || b > 6) return;
    const next = [...template];
    const tmp = next[a];
    next[a] = next[b];
    next[b] = tmp;
    onChange(next);
  };

  const setRole = (idx: number, newRole: WeekTemplateRole) => {
    if (newRole === 'rest') {
      if (template[idx] === 'long') return; // protect mandatory long run
      if (runCount <= 2) return;
      const next = [...template];
      next[idx] = 'rest';
      onChange(next);
      return;
    }
    const next = [...template];
    // 1-in-1-out protection for singleton roles
    if (newRole === 'long' || newRole === 'quality1' || newRole === 'quality2') {
      const prevIdx = next.indexOf(newRole);
      if (prevIdx >= 0 && prevIdx !== idx) {
        next[prevIdx] = next[idx] === 'rest' ? 'easy' : next[idx];
      }
    }
    next[idx] = newRole;
    onChange(next);
  };

  const roleColor = (r: WeekTemplateRole) =>
    r === 'long'
      ? 'border-sky-400/50 bg-sky-500/10'
      : r === 'quality1'
        ? 'border-rose-400/50 bg-rose-500/10'
        : r === 'quality2'
          ? 'border-amber-400/50 bg-amber-500/10'
          : 'border-emerald-400/35 bg-[#171e29]';

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          每週 <strong className="text-slate-100 tabular-nums">{runCount}</strong> 天 · {fmtTemplateShort(template)}
        </span>
      </div>

      {warnings.length > 0 ? (
        <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 leading-relaxed">
          {warnings.join('；')}
        </div>
      ) : null}

      <div className="space-y-2">
        {WEEK_DAYS_MON.map((dayLabel, idx) => {
          const role = template[idx] || 'rest';
          const isRest = role === 'rest';
          return (
            <div key={dayLabel} className="flex items-center gap-2.5">
              <div className="w-10 text-center text-xs font-bold text-slate-400 shrink-0">{dayLabel}</div>
              {isRest ? (
                <div className="flex-1 flex items-center justify-between rounded-xl border border-dashed border-white/15 px-3 py-2.5 text-xs text-slate-500">
                  <span>休跑日</span>
                  <button
                    type="button"
                    onClick={() => setRole(idx, 'easy')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/8 text-slate-200 font-bold hover:bg-white/14"
                  >
                    <Plus className="w-3.5 h-3.5" /> 加入
                  </button>
                </div>
              ) : (
                <div className={`flex-1 flex items-center gap-2 rounded-xl border px-3 py-2 ${roleColor(role)}`}>
                  <div className="flex-1 min-w-0">
                    <select
                      aria-label={`${dayLabel}課表角色`}
                      value={role}
                      onChange={(e) => setRole(idx, e.target.value as WeekTemplateRole)}
                      className="bg-[#0d121a] border border-white/15 rounded-lg px-2.5 py-1 text-sm font-bold text-slate-100 focus:outline-none focus:border-emerald-500"
                    >
                      <option value="long">長跑日</option>
                      <option value="quality1">主品質日</option>
                      <option value="quality2">次品質日（彈性）</option>
                      <option value="easy">輕鬆／恢復日</option>
                    </select>
                    {WT_ROLE_META[role]?.sub ? (
                      <div className="mt-1 text-[11px] text-slate-400 leading-snug">{WT_ROLE_META[role].sub}</div>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => swapDays(idx, idx - 1)}
                      aria-label={`${dayLabel}往上移動`}
                      className="w-8 h-8 rounded-lg bg-white/8 flex items-center justify-center text-slate-300 disabled:opacity-30 hover:bg-white/15"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === 6}
                      onClick={() => swapDays(idx, idx + 1)}
                      aria-label={`${dayLabel}往下移動`}
                      className="w-8 h-8 rounded-lg bg-white/8 flex items-center justify-center text-slate-300 disabled:opacity-30 hover:bg-white/15"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={role === 'long' || runCount <= 2}
                      onClick={() => setRole(idx, 'rest')}
                      aria-label={`移除${dayLabel}`}
                      className="w-8 h-8 rounded-lg bg-white/8 flex items-center justify-center text-rose-300 disabled:opacity-30 hover:bg-rose-500/20"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
