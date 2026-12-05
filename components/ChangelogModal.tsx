import React from 'react';
import { X, Sparkles, ArrowRight } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { ReleaseChangeItem, ReleaseChangeType } from '../services/changelog';

interface ChangelogModalProps {
  isOpen: boolean;
  onClose: () => void;
  version: string;
  date?: string;
  title?: string;
  summary?: string;
  changes: ReleaseChangeItem[];
  onViewAllVersions?: () => void;
}

const CHANGE_TYPE_COLOR: Record<ReleaseChangeType, string> = {
  New: 'text-emerald-400',
  Improved: 'text-sky-400',
  Fixed: 'text-amber-400'
};

export const ChangelogModal: React.FC<ChangelogModalProps> = ({
  isOpen,
  onClose,
  version,
  date,
  title,
  summary,
  changes,
  onViewAllVersions
}) => {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[230] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            onClick={onClose}
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 20 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="relative w-full sm:max-w-sm md:max-w-lg rounded-t-3xl sm:rounded-3xl border-t sm:border border-white/10 overflow-hidden shadow-2xl bg-[#0c0e15] max-h-[88vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 pt-5 pb-4 border-b border-white/[0.06] bg-gradient-to-b from-emerald-500/[0.09] to-transparent relative shrink-0">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center text-emerald-400 shrink-0">
                    <Sparkles size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-emerald-400 tabular-nums">
                      <span>What&apos;s New</span>
                      <span className="text-slate-600">·</span>
                      <span>v{version}</span>
                      {date && (
                        <>
                          <span className="text-slate-600">·</span>
                          <span className="text-slate-400">{date}</span>
                        </>
                      )}
                    </div>
                    <h2 className="text-base font-bold tracking-tight text-white mt-0.5 leading-snug">
                      {title || `Update v${version}`}
                    </h2>
                  </div>
                </div>

                <button
                  onClick={onClose}
                  aria-label="Close update notes"
                  className="w-11 h-11 -mr-2 -mt-2 rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-white/5 active:scale-95 transition-all cursor-pointer shrink-0"
                >
                  <X size={18} />
                </button>
              </div>

              {summary && (
                <p className="text-xs text-slate-400 leading-relaxed mt-3">
                  {summary}
                </p>
              )}
            </div>

            {/* Changes List */}
            <div className="px-5 py-4 overflow-y-auto flex-1">
              <ul className="divide-y divide-white/[0.05]">
                {changes.map((change, index) => (
                  <li key={index} className="py-3 first:pt-0 last:pb-0 flex items-start gap-2.5">
                    <span
                      className={`text-[10px] font-bold uppercase tracking-wider w-14 shrink-0 pt-0.5 ${CHANGE_TYPE_COLOR[change.type]}`}
                    >
                      {change.type}
                    </span>
                    <span className="text-xs text-slate-200 leading-relaxed flex-1">
                      {change.text}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Actions */}
            <div className="px-5 pb-5 pt-3 border-t border-white/[0.06] bg-white/[0.015] space-y-2 shrink-0">
              <button
                onClick={onClose}
                className="w-full min-h-[44px] py-3 px-4 bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold uppercase tracking-widest rounded-xl transition-all active:scale-[0.98] flex justify-center items-center cursor-pointer"
              >
                Got it
              </button>

              {onViewAllVersions && (
                <button
                  onClick={onViewAllVersions}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl text-[11px] font-semibold text-slate-400 hover:text-white hover:bg-white/[0.04] transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>View full version history</span>
                  <ArrowRight size={13} />
                </button>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
