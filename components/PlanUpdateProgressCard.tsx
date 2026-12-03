import React, { useEffect, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { PlanGenerationProgress } from '../services/geminiService';

interface PlanUpdateProgressCardProps {
  progress: PlanGenerationProgress | null;
  lastAppliedTweak?: string | null;
}

export const PlanUpdateProgressCard: React.FC<PlanUpdateProgressCardProps> = ({
  progress
}) => {
  const realPercent = Math.max(0, Math.min(100, progress?.percent ?? 6));
  const stage = progress?.stage || 'Recalibrating workouts';
  const daysBuilt = Math.max(0, Math.min(progress?.totalDays ?? 7, progress?.daysBuilt ?? 0));
  const totalDays = progress?.totalDays ?? 7;

  const [displayPercent, setDisplayPercent] = useState(realPercent);

  useEffect(() => {
    if (realPercent >= 100) {
      setDisplayPercent(100);
      return;
    }

    setDisplayPercent(prev => Math.max(prev, realPercent));

    // Gently advance within the current milestone band so movement stays fluid between streamed chunks
    const softCeiling = daysBuilt === 0 ? Math.max(realPercent, 21) : Math.min(96, realPercent + 6);
    const interval = setInterval(() => {
      setDisplayPercent(prev => {
        if (prev < realPercent) {
          return Math.min(realPercent, prev + Math.max(1, Math.ceil((realPercent - prev) * 0.35)));
        }
        if (prev < softCeiling) {
          return prev + 1;
        }
        return prev;
      });
    }, 220);

    return () => clearInterval(interval);
  }, [realPercent, daysBuilt]);

  const isComplete = displayPercent >= 100;

  return (
    <div
      className="px-3 py-2.5 rounded-2xl border border-emerald-500/20 bg-[#0d141c] space-y-2 my-1"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {isComplete ? (
            <Check size={13} className="text-emerald-400 stroke-[2.75] shrink-0" />
          ) : (
            <Loader2 size={13} className="text-emerald-400 animate-spin shrink-0" />
          )}
          <div className="flex items-center gap-1.5 min-w-0 text-[11px] truncate">
            <span className="font-semibold text-white whitespace-nowrap shrink-0">
              {isComplete ? 'Plan ready' : 'Updating plan'}
            </span>
            <span className="text-slate-600 shrink-0" aria-hidden="true">·</span>
            <span className="text-slate-400 truncate">
              {stage}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
          {daysBuilt > 0 && (
            <span className="text-[10px] text-slate-400">
              {daysBuilt}/{totalDays}
            </span>
          )}
          <span className="text-[11px] font-bold text-emerald-400 w-8 text-right">
            {displayPercent}%
          </span>
        </div>
      </div>

      {/* Compact fluent progress bar */}
      <div className="w-full h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
        <div
          className="relative h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-[width] duration-300 ease-out overflow-hidden"
          style={{ width: `${displayPercent}%` }}
        >
          {!isComplete && (
            <div className="absolute inset-0 w-1/2 bg-gradient-to-r from-transparent via-white/35 to-transparent progress-bar-shimmer" />
          )}
        </div>
      </div>
    </div>
  );
};
