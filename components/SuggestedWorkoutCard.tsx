import React, { memo, useState, useRef } from 'react';
import { Clock, Zap, Activity, Bike, ShieldAlert, Coffee, CheckCircle2, RefreshCw, CalendarPlus, Dumbbell, Sparkles, Trash2 } from 'lucide-react';
import { WeeklyBriefing, formatDuration } from '../types';
import { syncFocusTitleDuration } from '../services/directiveService';

export type PlannedWorkoutSyncStatus = 'pushed' | 'outdated' | 'not_pushed';

interface SuggestedWorkoutCardProps {
  day: WeeklyBriefing['days'][0];
  absoluteIndex?: number;
  onClick: (day: WeeklyBriefing['days'][0]) => void;
  onRemove?: (day: WeeklyBriefing['days'][0]) => void;
  onReplace?: (day: WeeklyBriefing['days'][0]) => void;
  isToday?: boolean;
  date?: Date;
  intervalsSyncStatus?: PlannedWorkoutSyncStatus | null;
}

export const formatPlannedRideTitle = (focusStr?: string): string => {
  if (!focusStr) return 'Ride';
  const cleanedFocus = focusStr
    .replace(/\s*\(\s*\d+(?:\.\d+)?\s*[hms]\s*\)/gi, '')
    .replace(/\s*\(\s*\d+\s*[x×]\s*\d+\s*[hms]\s*(?:.*)?\)/gi, '')
    .replace(/\s*\(\s*\d+\s*[x×]\s*intervals\s*(?:.*)?\)/gi, '');
    
  const trimmed = cleanedFocus.trim();
  const lower = trimmed.toLowerCase();

  if (
    lower.includes('ride') ||
    lower.includes('run') ||
    lower.includes('swim') ||
    lower.includes('spin') ||
    lower.includes('rest') ||
    lower.includes('commute') ||
    lower.includes('brick') ||
    lower.includes('race') ||
    lower.includes('workout') ||
    lower.includes('gym') ||
    lower.includes('strength') ||
    lower.includes('weight') ||
    lower.includes('mobility') ||
    lower.includes('core') ||
    lower.includes('yoga') ||
    lower.includes('pilates') ||
    lower.includes('stretch') ||
    lower.includes('session') ||
    lower.includes('training')
  ) {
    return trimmed;
  }

  return `${trimmed} Ride`;
};

export const SuggestedWorkoutCard: React.FC<SuggestedWorkoutCardProps> = memo(({ 
  day, 
  absoluteIndex, 
  onClick,
  onRemove,
  onReplace,
  isToday = false,
  date,
  intervalsSyncStatus = null
}) => {
  const [swipeOffset, setSwipeOffset] = useState(0);
  const [isSwiping, setIsSwiping] = useState(false);
  const touchStartX = useRef(0);
  const touchStartY = useRef(0);
  const baseOffsetRef = useRef(0);
  const latestOffsetRef = useRef(0);
  const didDragRef = useRef(false);
  const swipeAxisRef = useRef<'h' | 'v' | null>(null);

  const updateOffset = (val: number) => {
    latestOffsetRef.current = val;
    setSwipeOffset(val);
  };

  const canSwipe = Boolean(onRemove || onReplace);
  const REVEAL_OFFSET = 108;
  const PARTIAL_THRESHOLD = 36;
  const FULL_SWIPE_THRESHOLD = 128;

  const handleTouchStart = (e: React.TouchEvent | React.MouseEvent) => {
    if (!canSwipe) return;
    const isTouch = 'touches' in e;
    const clientX = isTouch ? e.touches[0].clientX : (e as React.MouseEvent).clientX;
    const clientY = isTouch ? e.touches[0].clientY : (e as React.MouseEvent).clientY;
    touchStartX.current = clientX;
    touchStartY.current = clientY;
    baseOffsetRef.current = latestOffsetRef.current;
    didDragRef.current = false;
    swipeAxisRef.current = null;
    setIsSwiping(true);
  };

  const handleTouchMove = (e: React.TouchEvent | React.MouseEvent) => {
    if (!isSwiping || !canSwipe) return;
    const isTouch = 'touches' in e;
    const clientX = isTouch ? e.touches[0].clientX : (e as React.MouseEvent).clientX;
    const clientY = isTouch ? e.touches[0].clientY : (e as React.MouseEvent).clientY;
    const dx = clientX - touchStartX.current;
    const dy = clientY - touchStartY.current;

    if (isTouch && swipeAxisRef.current === null) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        swipeAxisRef.current = 'v';
        setIsSwiping(false);
        return;
      }
      if (Math.abs(dx) > 8) {
        swipeAxisRef.current = 'h';
      }
    }
    if (swipeAxisRef.current === 'v') return;

    if (Math.abs(dx) > 6) {
      didDragRef.current = true;
    }

    const minOffset = onRemove ? -160 : 0;
    const maxOffset = onReplace ? 160 : 0;
    const rawNext = baseOffsetRef.current + dx;
    updateOffset(Math.max(minOffset, Math.min(maxOffset, rawNext)));
  };

  const handleTouchEnd = () => {
    if (!isSwiping) return;
    setIsSwiping(false);
    swipeAxisRef.current = null;
    const current = latestOffsetRef.current;

    if (current >= FULL_SWIPE_THRESHOLD && onReplace) {
      updateOffset(0);
      onReplace(day);
      return;
    }
    if (current <= -FULL_SWIPE_THRESHOLD && onRemove) {
      updateOffset(0);
      onRemove(day);
      return;
    }
    if (current >= PARTIAL_THRESHOLD && onReplace) {
      updateOffset(REVEAL_OFFSET);
      return;
    }
    if (current <= -PARTIAL_THRESHOLD && onRemove) {
      updateOffset(-REVEAL_OFFSET);
      return;
    }
    updateOffset(0);
  };

  if (!day) return null;
  const getDayAbbr = (dayStr: string) => {
    const lower = dayStr.toLowerCase();
    if (lower.includes('mon')) return 'MON';
    if (lower.includes('tue')) return 'TUE';
    if (lower.includes('wed')) return 'WED';
    if (lower.includes('thu')) return 'THU';
    if (lower.includes('fri')) return 'FRI';
    if (lower.includes('sat')) return 'SAT';
    if (lower.includes('sun')) return 'SUN';
    return dayStr.slice(0, 3).toUpperCase();
  };

  const getDayNumber = (dayStr: string) => {
    const match = dayStr.match(/\d+/);
    return match ? match[0] : '';
  };

  const formatWorkoutDuration = (mins: number) => {
    return formatDuration(mins);
  };

  const getSportInfo = (focusStr?: string) => {
    const lower = (focusStr || '').toLowerCase();
    if (lower.includes('gym') || lower.includes('strength') || lower.includes('weight') || lower.includes('kracht')) {
      return { name: 'Gym', color: 'text-purple-400/80' };
    } else if (lower.includes('mobility') || lower.includes('core') || lower.includes('yoga') || lower.includes('pilates') || lower.includes('stretch')) {
      return { name: 'Mobility', color: 'text-teal-400/80' };
    } else if (lower.includes('run') || lower.includes('running') || lower.includes('brick') || lower.includes('jog')) {
      return { name: 'Run', color: 'text-orange-400/60' };
    } else if (lower.includes('swim') || lower.includes('swimming') || lower.includes('pool')) {
      return { name: 'Swim', color: 'text-sky-400/60' };
    } else if (
      day.intensity === 'Rest' ||
      (day.duration_target !== undefined && day.duration_target <= 0) ||
      (lower.includes('rest') && !lower.includes('spin') && !lower.includes('ride'))
    ) {
      return { name: 'Rest', color: 'text-slate-500/60' };
    }
    return { name: 'Ride', color: 'text-yellow-400/60' };
  };

  const computedDate = (() => {
    if (date) return date;
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    if (typeof absoluteIndex === 'number') {
      d.setDate(d.getDate() + absoluteIndex);
    }
    return d;
  })();

  const weekday = (date || typeof absoluteIndex === 'number') 
    ? computedDate.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()
    : getDayAbbr(day.day || '');

  const dayNum = (date || typeof absoluteIndex === 'number')
    ? computedDate.getDate()
    : getDayNumber(day.day || '');

  const sport = getSportInfo(day.focus);

  const isRest = day.intensity === 'Rest' || 
                 (day.focus || '').toLowerCase().includes('rest') || 
                 (day.duration_target !== undefined && day.duration_target <= 0);

  const intensityColors: Record<string, string> = {
    'Hard': 'text-amber-400/90 bg-amber-500/10 border-amber-500/20',
    'Medium': 'text-blue-400/90 bg-blue-500/10 border-blue-500/20',
    'Easy': 'text-emerald-400/90 bg-emerald-500/10 border-emerald-500/20',
    'Rest': 'text-slate-400 bg-slate-500/10 border-slate-500/20'
  };

  const isPushed = intervalsSyncStatus === 'pushed';
  const isOutdated = intervalsSyncStatus === 'outdated';
  const isNotPushed = intervalsSyncStatus === 'not_pushed';

  const cardSurfaceClasses = isOutdated
    ? (isToday
        ? 'border-amber-400/50 bg-amber-500/[0.03] hover:border-amber-400/70 shadow-[0_0_12px_rgba(245,158,11,0.05)]'
        : 'border-amber-400/35 bg-amber-500/[0.02] hover:border-amber-400/55 hover:bg-amber-500/[0.04] shadow-[0_0_10px_rgba(245,158,11,0.04)]')
    : isNotPushed
    ? (isToday
        ? 'border-blue-400/45 bg-blue-500/[0.03] hover:border-blue-400/70 shadow-[0_0_10px_rgba(59,130,246,0.04)]'
        : 'border-blue-500/22 bg-white/[0.01] hover:border-blue-400/45 hover:bg-blue-500/[0.03] shadow-[0_0_10px_rgba(59,130,246,0.03)]')
    : (isToday
        ? 'border-blue-400/60 bg-blue-500/[0.05] hover:border-blue-400/80 shadow-[0_0_12px_rgba(59,130,246,0.06)]'
        : 'border-blue-500/40 bg-blue-500/[0.02] hover:border-blue-400/60 hover:bg-blue-500/[0.05] shadow-[0_0_12px_rgba(59,130,246,0.06)]');

  const dateTileClasses = isOutdated
    ? 'bg-amber-500/12 border-amber-500/30 text-amber-300 group-hover:border-amber-400/45'
    : (isToday
        ? 'bg-blue-500/15 border-blue-500/35 text-blue-400'
        : isNotPushed
          ? 'bg-blue-500/[0.06] border-blue-500/20 text-blue-300/80 group-hover:border-blue-500/35'
          : 'bg-blue-500/10 border-blue-500/25 text-blue-300 group-hover:border-blue-500/40');

  const dateWeekdayColor = isOutdated
    ? 'text-amber-400/90'
    : (isToday ? 'text-blue-400' : isNotPushed ? 'text-blue-400/70' : 'text-blue-400/90');

  const dateNumberColor = isOutdated
    ? 'text-amber-100'
    : (isToday ? 'text-blue-200' : isNotPushed ? 'text-slate-200' : 'text-slate-100');

  const titleClasses = isOutdated
    ? (isToday ? 'text-amber-200' : 'text-slate-200 group-hover:text-amber-300')
    : (isToday ? 'text-blue-300' : 'text-slate-200 group-hover:text-blue-400');

  const tssColor = isOutdated
    ? 'text-amber-400/90'
    : isNotPushed
      ? 'text-blue-400/75'
      : 'text-blue-400';

  const isFullReplace = swipeOffset >= FULL_SWIPE_THRESHOLD;
  const isFullRemove = swipeOffset <= -FULL_SWIPE_THRESHOLD;

  return (
    <div className="relative overflow-hidden rounded-2xl select-none my-1">
      {/* Background Selectable Action Layer */}
      {canSwipe && (
        <div className={`absolute inset-0 flex items-center justify-between z-0 rounded-2xl transition-colors ${
          swipeOffset > 15
            ? (isFullReplace ? 'bg-blue-600/45 border border-blue-400/60' : 'bg-blue-600/25 border border-blue-500/35')
            : swipeOffset < -15
            ? (isFullRemove ? 'bg-red-600/45 border border-red-400/60' : 'bg-red-600/25 border border-red-500/35')
            : 'bg-[#080b11]'
        }`}>
          {onReplace ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                updateOffset(0);
                onReplace(day);
              }}
              tabIndex={swipeOffset > 20 ? 0 : -1}
              className={`h-full w-[108px] flex flex-col items-center justify-center gap-1 text-blue-200 hover:text-white hover:bg-blue-500/20 text-[11px] font-bold transition-all cursor-pointer ${
                swipeOffset > 20 ? 'opacity-100 scale-100 pointer-events-auto' : 'opacity-0 scale-90 pointer-events-none'
              }`}
            >
              <RefreshCw size={15} className={isFullReplace ? 'animate-spin' : ''} />
              <span>{isFullReplace ? 'Release' : 'Replace'}</span>
            </button>
          ) : <div />}

          {onRemove ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                updateOffset(0);
                onRemove(day);
              }}
              tabIndex={swipeOffset < -20 ? 0 : -1}
              className={`h-full w-[108px] flex flex-col items-center justify-center gap-1 text-red-200 hover:text-white hover:bg-red-500/20 text-[11px] font-bold transition-all cursor-pointer ${
                swipeOffset < -20 ? 'opacity-100 scale-100 pointer-events-auto' : 'opacity-0 scale-90 pointer-events-none'
              }`}
            >
              <Trash2 size={15} />
              <span>{isFullRemove ? 'Release' : 'Remove'}</span>
            </button>
          ) : <div />}
        </div>
      )}

      {/* Foreground Card */}
      <div 
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onMouseDown={handleTouchStart}
        onMouseMove={handleTouchMove}
        onMouseUp={handleTouchEnd}
        onMouseLeave={() => { if (isSwiping) handleTouchEnd(); }}
        onClick={() => {
          if (didDragRef.current) {
            didDragRef.current = false;
            return;
          }
          if (Math.abs(swipeOffset) > 10) {
            updateOffset(0);
            return;
          }
          onClick(day);
        }}
        style={{ transform: `translateX(${swipeOffset}px)`, transition: isSwiping ? 'none' : 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1)' }}
        className={`p-3 rounded-2xl cursor-pointer active:scale-[0.99] group flex items-center gap-3 border relative z-10 bg-[#0d121c] ${
          isRest ? (isToday ? 'border-white/25 hover:border-white/35 bg-arcering' : 'border-white/10 hover:border-white/20 bg-arcering') : cardSurfaceClasses
        }`}
      >
        {/* Date block */}
        <div className={`w-9 h-9 rounded-xl flex flex-col items-center justify-center shrink-0 border transition-colors ${isRest ? 'bg-[#080b11]/90 backdrop-blur-sm border-white/[0.08] text-slate-400' : dateTileClasses}`}>
          <span className={`text-[7.5px] font-bold uppercase leading-none mb-0.5 tracking-wider ${isRest ? 'text-slate-400' : dateWeekdayColor}`}>{weekday}</span>
          <span className={`text-xs font-bold font-mono leading-none ${isRest ? 'text-slate-200' : dateNumberColor}`}>{dayNum || '–'}</span>
        </div>

        {/* Focus description */}
        <div className="flex-1 min-w-0 flex flex-col justify-center">
          <div className="flex items-center gap-2 mb-0.5">
            <h3 className={`font-semibold text-xs truncate leading-tight tracking-tight transition-colors ${isRest ? 'text-slate-300 group-hover:text-white' : titleClasses}`}>
              {isRest ? 'Rest Day' : (day.duration_target > 0 ? syncFocusTitleDuration(day.focus || 'Workout', day.duration_target) : (day.focus || 'Rest Day'))}
            </h3>
            {isRest ? (
              <span className="text-[7.5px] font-semibold px-1.5 py-0.5 rounded-md uppercase tracking-wider flex items-center gap-1 shrink-0 text-slate-400 bg-[#080b11]/90 backdrop-blur-sm border border-white/[0.08]">
                <Coffee size={9} /> Rest
              </span>
            ) : (
              <>
                <span className={`text-[7.5px] font-semibold px-1.5 py-0.5 rounded-md uppercase tracking-wider border shrink-0 ${
                  intensityColors[day.intensity] || intensityColors['Medium']
                }`}>
                  {day.intensity}
                </span>
                {(day.isAdditionalSession || day.sessionSlot === 'second') && (
                  <span className="text-[7.5px] font-semibold px-1.5 py-0.5 rounded-md uppercase tracking-wider border border-white/10 bg-white/[0.04] text-slate-300 shrink-0">
                    2nd
                  </span>
                )}
              </>
            )}
          </div>
          
          {!isRest && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <div className="flex items-center gap-1 text-[10.5px] font-medium text-slate-400">
                <Clock size={10} className="text-slate-500" />
                <span>{formatWorkoutDuration(day.duration_target)}</span>
              </div>

              <div className="flex items-center gap-1 text-[10.5px] font-medium text-slate-400">
                {sport.name === 'Gym' ? (
                  <Dumbbell size={10} className="text-purple-400" />
                ) : sport.name === 'Mobility' ? (
                  <Sparkles size={10} className="text-teal-400" />
                ) : sport.name === 'Run' ? (
                  <Activity size={10} className="text-orange-400" />
                ) : sport.name === 'Swim' ? (
                  <Activity size={10} className="text-sky-400" />
                ) : sport.name === 'Rest' ? (
                  <ShieldAlert size={10} className="text-slate-500" />
                ) : (
                  <Bike size={10} className={isToday ? 'text-blue-400' : 'text-slate-500'} />
                )}
                <span>{sport.name} Session</span>
              </div>

              {isPushed && (
                <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400/90">
                  <CheckCircle2 size={9.5} className="text-emerald-400/75 shrink-0" />
                  <span>On Intervals</span>
                </div>
              )}

              {isOutdated && (
                <div className="flex items-center gap-1 text-[10px] font-medium text-amber-300/85">
                  <RefreshCw size={9.5} className="text-amber-400/80 shrink-0" />
                  <span>Update needed</span>
                </div>
              )}

              {isNotPushed && (
                <div className="flex items-center gap-1 text-[10px] font-medium text-slate-500 group-hover:text-slate-300 transition-colors">
                  <CalendarPlus size={9.5} className="text-slate-500 shrink-0" />
                  <span>Not pushed</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* TSS or Rest icon */}
        <div className="flex flex-col items-end justify-center shrink-0">
          {isRest ? (
            <div className="p-1.5 rounded-xl border border-white/[0.08] bg-[#080b11]/90 backdrop-blur-sm text-slate-500 group-hover:text-slate-400 flex items-center justify-center transition-colors">
              <Coffee size={13} />
            </div>
          ) : day.load_target > 0 ? (
            <div className="flex flex-col items-end">
              <span className={`text-xs font-bold font-mono leading-none ${tssColor}`}>{day.load_target}</span>
              <span className="text-[7.5px] font-semibold uppercase tracking-wider text-slate-500 mt-0.5">TSS</span>
            </div>
          ) : (
            <div className="flex flex-col items-end">
              <span className="text-[10px] font-semibold text-slate-500 leading-none">REST</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
SuggestedWorkoutCard.displayName = 'SuggestedWorkoutCard';
