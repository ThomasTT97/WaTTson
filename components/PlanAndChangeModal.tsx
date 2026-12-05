import React, { useState, useEffect, useCallback } from 'react';
import { 
  X, 
  Plus, 
  Minus,
  Coffee
} from 'lucide-react';
import { Activity, DailySuggestion, TrainingMode, WeeklyBriefing } from '../types';
import { parsePlanDirectives } from '../services/directiveService';

export interface DayDurationItem {
  id: string;
  dayName: string;
  dayShort: string;
  dateStr: string;
  durationMins: number;
  isToday: boolean;
  statusText?: string;
  statusType?: 'completed' | 'scheduled' | 'rest' | 'default';
}

export interface SavedAvailabilityDay {
  dayShort: string;
  dayName: string;
  dateStr: string;
  durationMins: number;
  formattedDuration: string;
}

export interface SavedAvailabilityRecord {
  savedAt: string;
  formattedTime: string;
  totalMinutes: number;
  totalHours: string;
  trainingDaysCount: number;
  restDaysCount: number;
  directiveText: string;
  days: SavedAvailabilityDay[];
}

export const AVAILABILITY_STORAGE_KEY = 'wattson_last_saved_availability';

interface PlanAndChangeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyPlan: (directiveText: string, updatedDays?: DayDurationItem[]) => void;
  weeklyBriefing?: WeeklyBriefing | null;
  activities?: Activity[] | null;
  suggestion?: DailySuggestion | null;
  planContext?: string | null;
  onUpdatePlanContext?: (newContext: string) => void;
  userGoal?: string;
  hasRideToday?: boolean;
  trainingMode?: TrainingMode;
}

export const formatDurationDisplay = (mins: number): string => {
  if (mins <= 0) return 'Rest';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return `${h}h`;
  if (h === 0) return `${m}m`;
  return `${h}h${m < 10 ? `0${m}` : m}`;
};

export const parseDurationStrToMins = (str: string): number => {
  if (!str) return 60;
  const s = str.trim().toLowerCase();
  if (s === 'rest' || s === '0' || s === '0h' || s === '0m') return 0;
  
  const hMatch = s.match(/^([\d.]+)h$/);
  if (hMatch) {
    return Math.round(parseFloat(hMatch[1]) * 60);
  }
  
  const mMatch = s.match(/^(\d+)m$/);
  if (mMatch) {
    return parseInt(mMatch[1], 10);
  }

  const hmMatch = s.match(/^(\d+)h\s*(\d+)(?:m|min)?$/);
  if (hmMatch) {
    return parseInt(hmMatch[1], 10) * 60 + parseInt(hmMatch[2], 10);
  }

  const num = parseInt(s, 10);
  return isNaN(num) ? 60 : num;
};

export const formatFriendlyTimestamp = (dateStr: string): string => {
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    
    const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (isToday) {
      return `Today at ${timeStr}`;
    }
    
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) {
      return `Yesterday at ${timeStr}`;
    }
    
    const dateFormatted = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    return `${dateFormatted} at ${timeStr}`;
  } catch {
    return dateStr;
  }
};

export const parseScheduleDirective = (directiveText: string, savedAt?: string): SavedAvailabilityRecord | null => {
  if (!directiveText || !directiveText.toLowerCase().includes('weekly schedule')) return null;
  
  const scheduleMatch = directiveText.match(/Adjusted weekly schedule:\s*(.*?)(?:\s*\(Total:\s*([\d.]+)h?\))?$/i);
  if (!scheduleMatch) return null;
  
  const daySegments = scheduleMatch[1].split(',').map(s => s.trim()).filter(Boolean);
  const days: SavedAvailabilityDay[] = [];
  let totalMins = 0;
  
  const dayNames: Record<string, string> = {
    MON: 'Monday',
    TUE: 'Tuesday',
    WED: 'Wednesday',
    THU: 'Thursday',
    FRI: 'Friday',
    SAT: 'Saturday',
    SUN: 'Sunday'
  };

  for (const seg of daySegments) {
    const parts = seg.split(':').map(p => p.trim());
    if (parts.length >= 2) {
      const dayShort = parts[0].toUpperCase();
      const durStr = parts.slice(1).join(':').trim();
      const mins = parseDurationStrToMins(durStr);
      totalMins += mins;
      
      days.push({
        dayShort,
        dayName: dayNames[dayShort] || dayShort,
        dateStr: '',
        durationMins: mins,
        formattedDuration: formatDurationDisplay(mins)
      });
    }
  }
  
  if (days.length === 0) return null;
  
  const totalHours = scheduleMatch[2] || (totalMins / 60).toFixed(1).replace('.0', '');
  const trainingDaysCount = days.filter(d => d.durationMins > 0).length;
  const restDaysCount = days.length - trainingDaysCount;
  
  return {
    savedAt: savedAt || new Date().toISOString(),
    formattedTime: savedAt ? formatFriendlyTimestamp(savedAt) : 'Previously applied',
    totalMinutes: totalMins,
    totalHours,
    trainingDaysCount,
    restDaysCount,
    directiveText,
    days
  };
};

const WEEKDAY_ORDER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
type WeekdayCode = (typeof WEEKDAY_ORDER)[number];

const roundTo30Mins = (mins: number): number => Math.round(mins / 30) * 30;
const clampNum = (val: number, min: number, max: number): number => Math.max(min, Math.min(max, val));

/**
 * Computes a realistic, physiologically balanced 7-day availability schedule
 * tailored to support the athlete's goal and recent training baseline,
 * strictly avoiding unrealistic high-volume weeks (capped well under 20h).
 */
export const computeOptimalWeeklySchedule = (params: {
  days: DayDurationItem[];
  userGoal?: string;
  activities?: Activity[] | null;
  trainingMode?: TrainingMode;
  hasRideToday?: boolean;
}): { days: DayDurationItem[]; targetHoursLabel: string; rationale: string } => {
  const { days, userGoal = '', activities, trainingMode = 'cycling', hasRideToday } = params;
  const goalLower = userGoal.toLowerCase();

  // 1. Estimate recent weekly training baseline (hours/week) from up to the last 8 weeks
  let recentWeeklyMins = 0;
  let activeWeeksCount = 0;

  if (activities && activities.length > 0) {
    const now = new Date();
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
    const weekBuckets = new Array(8).fill(0);

    for (const act of activities) {
      if (!act.start_date_local || !act.moving_time) continue;
      const actTime = new Date(act.start_date_local).getTime();
      if (isNaN(actTime) || actTime > todayEnd) continue;
      const daysAgo = Math.floor((todayEnd - actTime) / (1000 * 60 * 60 * 24));
      if (daysAgo >= 0 && daysAgo < 56) {
        const weekIdx = Math.floor(daysAgo / 7); // 0 = most recent 7 days
        weekBuckets[weekIdx] += act.moving_time / 60;
      }
    }

    const recent4 = weekBuckets.slice(0, 4).filter(m => m > 20);
    const prior4 = weekBuckets.slice(4, 8).filter(m => m > 20);
    activeWeeksCount = recent4.length + prior4.length;

    const avgRecent4 = recent4.length > 0 ? recent4.reduce((a, b) => a + b, 0) / Math.max(recent4.length, 2) : 0;
    const avgPrior4 = prior4.length > 0 ? prior4.reduce((a, b) => a + b, 0) / Math.max(prior4.length, 2) : avgRecent4;

    if (activeWeeksCount > 0) {
      recentWeeklyMins = avgRecent4 * 0.65 + avgPrior4 * 0.35;
    }
  }

  // 2. Classify goal ambition tier with realistic amateur bounds (max <= 13.5h, never 20h)
  const isEnduranceGoal = /(gran fondo|fondo|schleck|marmotte|etape|sportive|ironman|70\.3|triathlon|marathon|ultra|century|150km|160km|200km|gravel|stage|alpine|endurance|long ride)/i.test(goalLower);
  const isPerformanceGoal = /(ftp|watt|w\/kg|race|crit|criterium|time trial|\btt\b|vo2|threshold|climb|faster|stronger|performance|podium|sprint|10k|half marathon|5k|peak|power)/i.test(goalLower);

  let minTargetMins = 390; // 6.5h
  let maxTargetMins = 540; // 9h
  let baseFloorMins = 420; // 7h
  let tierLabel = 'consistent fitness';

  if (trainingMode === 'running') {
    if (isEnduranceGoal) {
      minTargetMins = 360; // 6h
      maxTargetMins = 540; // 9h
      baseFloorMins = 420; // 7h
      tierLabel = 'endurance goal';
    } else if (isPerformanceGoal) {
      minTargetMins = 330; // 5.5h
      maxTargetMins = 480; // 8h
      baseFloorMins = 390; // 6.5h
      tierLabel = 'performance goal';
    } else {
      minTargetMins = 270; // 4.5h
      maxTargetMins = 420; // 7h
      baseFloorMins = 330; // 5.5h
      tierLabel = 'sustainable running';
    }
  } else if (trainingMode === 'triathlon') {
    if (isEnduranceGoal) {
      minTargetMins = 570; // 9.5h
      maxTargetMins = 810; // 13.5h hard realistic ceiling
      baseFloorMins = 630; // 10.5h
      tierLabel = 'long-course triathlon';
    } else {
      minTargetMins = 480; // 8h
      maxTargetMins = 720; // 12h
      baseFloorMins = 540; // 9h
      tierLabel = 'triathlon performance';
    }
  } else {
    // Cycling
    if (isEnduranceGoal) {
      minTargetMins = 540; // 9h
      maxTargetMins = 780; // 13h hard realistic ceiling
      baseFloorMins = 600; // 10h
      tierLabel = 'endurance event';
    } else if (isPerformanceGoal) {
      minTargetMins = 480; // 8h
      maxTargetMins = 690; // 11.5h
      baseFloorMins = 540; // 9h
      tierLabel = 'performance goal';
    } else {
      minTargetMins = 390; // 6.5h
      maxTargetMins = 540; // 9h
      baseFloorMins = 450; // 7.5h
      tierLabel = 'consistent fitness';
    }
  }

  // Blend athlete's recent baseline with safe progressive overload (+15% to +30% if returning/low volume)
  let rawTargetMins = baseFloorMins;
  if (recentWeeklyMins > 60) {
    const progressiveTarget =
      recentWeeklyMins < minTargetMins
        ? Math.max(recentWeeklyMins * 1.35, baseFloorMins)
        : recentWeeklyMins * 1.12;
    rawTargetMins = clampNum(progressiveTarget, minTargetMins, maxTargetMins);
  } else {
    rawTargetMins = baseFloorMins;
  }

  const targetTotalMins = roundTo30Mins(clampNum(rawTargetMins, minTargetMins, maxTargetMins));

  // 3. Allocate realistic daily durations by weekday (30-min multiples, weekdays capped realistic, 1-2 rest days)
  const useSingleRestDay = targetTotalMins >= 660 && trainingMode !== 'running'; // 11h+ uses 6 training days + Mon rest
  const scheduleByWeekday: Record<WeekdayCode, number> =
    trainingMode === 'running'
      ? {
          MON: 0,   // Post-long-run recovery
          TUE: 60,  // Quality intervals
          WED: 60,  // Mid-week aerobic
          THU: 60,  // Tempo / progression
          FRI: 0,   // Pre-weekend freshness
          SAT: 60,  // Easy / shakeout run
          SUN: 120, // Long run (capped at 2h)
        }
      : useSingleRestDay
        ? {
            MON: 0,   // Post-weekend recovery
            TUE: 90,  // Quality intervals
            WED: 90,  // Mid-week aerobic
            THU: 90,  // Quality / tempo
            FRI: 60,  // Easy aerobic / openers
            SAT: 150, // Medium-long ride
            SUN: 180, // Primary long ride
          }
        : {
            MON: 0,   // Post-weekend recovery
            TUE: 60,  // Quality intervals
            WED: 90,  // Mid-week aerobic
            THU: 60,  // Quality intervals
            FRI: 0,   // Pre-weekend freshness
            SAT: 120, // Weekend endurance
            SUN: 150, // Primary long ride
          };

  const weekdayMax: Record<WeekdayCode, number> =
    trainingMode === 'running'
      ? { MON: 60, TUE: 60, WED: 90, THU: 60, FRI: 60, SAT: 90, SUN: 120 }
      : { MON: 60, TUE: 90, WED: 90, THU: 90, FRI: 60, SAT: 180, SUN: 210 };

  const currentTotal = () => WEEKDAY_ORDER.reduce((sum, w) => sum + scheduleByWeekday[w], 0);

  // Adjust up or down in 30-min steps to match targetTotalMins cleanly
  const growPriority: WeekdayCode[] = trainingMode === 'running'
    ? ['SUN', 'SAT', 'TUE', 'THU', 'WED']
    : ['SUN', 'SAT', 'TUE', 'THU', 'WED', 'FRI'];
  const trimPriority: WeekdayCode[] = ['FRI', 'WED', 'SAT', 'THU', 'TUE', 'SUN'];

  let safety = 0;
  while (currentTotal() < targetTotalMins && safety < 30) {
    safety++;
    let changed = false;
    for (const dayCode of growPriority) {
      if (currentTotal() >= targetTotalMins) break;
      if (scheduleByWeekday[dayCode] === 0 && !useSingleRestDay && (dayCode === 'MON' || dayCode === 'FRI')) {
        continue; // Keep 2 rest days in 5-day structure
      }
      const nextVal = scheduleByWeekday[dayCode] + 30;
      if (nextVal <= weekdayMax[dayCode]) {
        scheduleByWeekday[dayCode] = nextVal;
        changed = true;
      }
    }
    if (!changed) break;
  }

  safety = 0;
  while (currentTotal() > targetTotalMins && safety < 30) {
    safety++;
    let changed = false;
    for (const dayCode of trimPriority) {
      if (currentTotal() <= targetTotalMins) break;
      const minActive = trainingMode === 'running' ? 30 : 60;
      if (scheduleByWeekday[dayCode] > minActive) {
        scheduleByWeekday[dayCode] -= 30;
        changed = true;
      }
    }
    if (!changed) break;
  }

  // 4. Honor already-completed ride today if today was scheduled as Rest
  const todayItem = days.find(d => d.isToday);
  let todayCompletedMins = 0;
  if (todayItem && activities && activities.length > 0) {
    const todayActs = activities.filter(
      a => (a.start_date_local || '').slice(0, 10) === todayItem.dateStr
    );
    const rawTodayMins = todayActs.reduce((sum, a) => sum + (a.moving_time || 0) / 60, 0);
    if (rawTodayMins >= 15) {
      todayCompletedMins = clampNum(roundTo30Mins(rawTodayMins) || 30, 30, 240);
    }
  } else if (hasRideToday) {
    todayCompletedMins = 60;
  }

  const updatedDays = days.map(day => {
    const code = day.dayShort as WeekdayCode;
    let mins = scheduleByWeekday[code] ?? 60;
    if (day.isToday && todayCompletedMins > 0) {
      mins = Math.max(mins, todayCompletedMins);
    }
    return {
      ...day,
      durationMins: mins
    };
  });

  // Guarantee at least 1 rest day even if today's completed ride overrode a planned rest day
  if (updatedDays.every(d => d.durationMins > 0)) {
    const fallbackRestIdx = updatedDays.findIndex(
      d => !d.isToday && (d.dayShort === 'FRI' || d.dayShort === 'MON' || d.dayShort === 'WED')
    );
    if (fallbackRestIdx >= 0) {
      updatedDays[fallbackRestIdx] = { ...updatedDays[fallbackRestIdx], durationMins: 0 };
    }
  }

  const finalTotalMins = updatedDays.reduce((sum, d) => sum + d.durationMins, 0);
  const targetHoursLabel = (finalTotalMins / 60).toFixed(1).replace('.0', '');

  return {
    days: updatedDays,
    targetHoursLabel,
    rationale: `Optimal ${targetHoursLabel}h/week balanced for your ${tierLabel}`
  };
};

export const PlanAndChangeModal: React.FC<PlanAndChangeModalProps> = ({
  isOpen,
  onClose,
  onApplyPlan,
  weeklyBriefing,
  activities,
  suggestion,
  planContext,
  userGoal,
  hasRideToday,
  trainingMode
}) => {
  const [days, setDays] = useState<DayDurationItem[]>([]);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [optimalNote, setOptimalNote] = useState<string | null>(null);

  const loadSavedAvailability = useCallback((): SavedAvailabilityRecord | null => {
    let record: SavedAvailabilityRecord | null = null;
    try {
      const stored = localStorage.getItem(AVAILABILITY_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && Array.isArray(parsed.days) && parsed.days.length > 0) {
          record = parsed;
        }
      }
    } catch (e) {
      console.warn('Failed to parse wattson_last_saved_availability from localStorage', e);
    }

    if (!record && planContext) {
      try {
        const directives = parsePlanDirectives(planContext);
        const schedDir = [...directives].reverse().find(d => 
          d.text.toLowerCase().includes('weekly schedule')
        );
        if (schedDir) {
          record = parseScheduleDirective(schedDir.text, schedDir.requestedAt);
        }
      } catch (e) {
        console.warn('Failed to parse availability from planContext', e);
      }
    }

    if (record) {
      // Sanitize: force any duration < 30m (but > 0) to 0 (Rest)
      record.days = record.days.map((d: any) => ({
        ...d,
        durationMins: (d.durationMins > 0 && d.durationMins < 30) ? 0 : d.durationMins
      }));
    }

    return record;
  }, [planContext]);

  // Initialize and prefill days: previously set availability is prioritized and preserved
  useEffect(() => {
    if (!isOpen) return;

    const saved = loadSavedAvailability();

    const today = new Date();
    const toLocalDateStr = (d: Date) => {
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    };

    const getDayShort = (d: Date) => {
      return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][d.getDay()];
    };

    const getDayName = (d: Date) => {
      return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()];
    };

    const initialDays: DayDurationItem[] = [];

    for (let i = 0; i < 7; i++) {
      const d = new Date();
      d.setDate(today.getDate() + i);
      const isToday = i === 0;
      const dateStr = toLocalDateStr(d);
      const dayShort = getDayShort(d);
      const dayName = getDayName(d);

      // Find matching day from previously set availability - prioritize exact calendar date, then day of week
      const savedMatch = saved?.days?.find(sd => sd.dateStr && sd.dateStr === dateStr) ||
                         saved?.days?.find(sd => sd.dayShort === dayShort);

      let prefilledMins = 60;
      if (savedMatch !== undefined) {
        // A set availability is strictly kept
        prefilledMins = savedMatch.durationMins;
      } else {
        // Fallback if no availability was ever set
        const plannedDay = weeklyBriefing?.days?.find(dayItem => {
          if (dayItem.day && dayShort) {
            return dayItem.day.toUpperCase().startsWith(dayShort) || dayShort.startsWith(dayItem.day.toUpperCase());
          }
          return false;
        });

        if (plannedDay) {
          const isRest = plannedDay.intensity === 'Rest' || 
                         (plannedDay.focus || '').toLowerCase().includes('rest') || 
                         (plannedDay.duration_target || 0) <= 0;
          prefilledMins = isRest ? 0 : (plannedDay.duration_target || 60);
        } else if (isToday && suggestion?.primary?.duration_minutes) {
          prefilledMins = suggestion.primary.duration_minutes;
        }
      }

      initialDays.push({
        id: `day_${i}_${dateStr}`,
        dayName,
        dayShort,
        dateStr,
        durationMins: prefilledMins,
        isToday
      });
    }

    setValidationError(null);
    setOptimalNote(null);
    setDays(initialDays);
  }, [isOpen, weeklyBriefing, activities, suggestion, loadSavedAvailability]);

  if (!isOpen) return null;

  const handleStep = (index: number, deltaMinutes: number) => {
    setValidationError(null);
    setOptimalNote(null);
    setDays(prev => {
      const next = [...prev];
      const current = next[index].durationMins;
      
      let updated = current;
      if (deltaMinutes > 0) {
        if (current === 0) {
          updated = 30;
        } else if (current % 30 !== 0) {
          updated = Math.ceil(current / 30) * 30;
        } else {
          updated = current + 30;
        }
      } else {
        if (current <= 30) {
          updated = 0;
        } else if (current % 30 !== 0) {
          updated = Math.floor(current / 30) * 30;
        } else {
          updated = current - 30;
        }
      }

      const clamped = Math.max(0, Math.min(360, updated));
      next[index] = {
        ...next[index],
        durationMins: clamped
      };
      return next;
    });
  };

  const totalMinutes = days.reduce((acc, d) => acc + d.durationMins, 0);
  const totalHours = (totalMinutes / 60).toFixed(1).replace('.0', '');
  const trainingDaysCount = days.filter(d => d.durationMins > 0).length;
  const restDaysCount = 7 - trainingDaysCount;

  const handleApply = () => {
    // Enforce minimum 30 min duration for any day that isn't a Rest day
    const invalidDays = days.filter(d => d.durationMins > 0 && d.durationMins < 30);
    if (invalidDays.length > 0) {
      setValidationError("Please set workout duration to at least 30 minutes, or set as 'Rest'.");
      return;
    }
    setValidationError(null);

    const parts = days.map(d => {
      const formatted = formatDurationDisplay(d.durationMins);
      return `${d.dayShort}: ${formatted}`;
    });
    const directiveText = `Adjusted weekly schedule: ${parts.join(', ')} (Total: ${totalHours}h)`;

    const now = new Date();
    const newRecord: SavedAvailabilityRecord = {
      savedAt: now.toISOString(),
      formattedTime: formatFriendlyTimestamp(now.toISOString()),
      totalMinutes,
      totalHours,
      trainingDaysCount,
      restDaysCount,
      directiveText,
      days: days.map(d => ({
        dayShort: d.dayShort,
        dayName: d.dayName,
        dateStr: d.dateStr,
        durationMins: d.durationMins,
        formattedDuration: formatDurationDisplay(d.durationMins)
      }))
    };

    try {
      localStorage.setItem(AVAILABILITY_STORAGE_KEY, JSON.stringify(newRecord));
    } catch (err) {
      console.warn('Could not save availability to localStorage:', err);
    }

    onApplyPlan(directiveText, days);
    onClose();
  };

  return (
    <div 
      className="fixed inset-0 z-[220] bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div 
        className="bg-[#0b0f19] w-full sm:max-w-md md:max-w-2xl h-auto max-h-[85vh] rounded-t-2xl sm:rounded-2xl p-4 sm:p-6 relative border border-white/10 shadow-2xl space-y-4 flex flex-col"
        onClick={e => e.stopPropagation()}
      >
        {/* Minimalist Header */}
        <div className="flex items-center justify-between pb-2.5 border-b border-white/5">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold text-white tracking-tight">
              Availability
            </h2>
            <span className="text-xs font-mono tabular-nums font-medium px-2 py-0.5 rounded-full bg-white/5 text-slate-400 border border-white/5">
              {totalHours}h / week
            </span>
          </div>

          <button 
            onClick={onClose}
            className="text-slate-400 hover:text-white transition-colors p-1.5 hover:bg-white/5 rounded-full cursor-pointer"
            aria-label="Close modal"
          >
            <X size={17} />
          </button>
        </div>

        {/* Minimalist Days List: Only days & hours available per day */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 overflow-y-auto flex-1">
          {days.map((day, idx) => {
            const isRest = day.durationMins <= 0;
            const displayStr = formatDurationDisplay(day.durationMins);

            return (
              <div
                key={day.id}
                className={`flex items-center justify-between px-3 py-2 rounded-2xl border transition-colors ${
                  day.isToday
                    ? 'bg-emerald-500/[0.04] border-emerald-500/25'
                    : 'bg-white/[0.02] border-white/5'
                }`}
              >
                {/* Day name */}
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-bold tracking-tight ${isRest ? 'text-slate-400' : 'text-slate-200'}`}>
                    {day.dayName}
                  </span>
                  {day.isToday && (
                    <span className="px-1.5 py-0.2 bg-emerald-500/20 text-emerald-300 text-[8px] font-black rounded uppercase tracking-wider">
                      Today
                    </span>
                  )}
                  {isRest && (
                    <span className="px-1.5 py-0.5 bg-emerald-500/10 text-emerald-400/90 border border-emerald-500/20 text-[8px] font-bold rounded uppercase tracking-wider flex items-center gap-1">
                      <Coffee size={9} /> Rest
                    </span>
                  )}
                </div>

                {/* Hours available stepper */}
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={() => handleStep(idx, -30)}
                    disabled={day.durationMins <= 0}
                    className="w-7 h-7 rounded-lg bg-slate-900 border border-white/10 hover:border-white/25 hover:bg-slate-800 active:scale-95 disabled:opacity-20 disabled:pointer-events-none transition-all flex items-center justify-center text-slate-300 cursor-pointer"
                    aria-label={`Decrease duration for ${day.dayName}`}
                  >
                    <Minus size={12} className="stroke-[2.5]" />
                  </button>

                  <div className={`w-14 h-7 rounded-lg border flex items-center justify-center font-mono text-xs font-bold transition-all ${
                    isRest 
                      ? 'bg-slate-950/60 border-white/5 text-slate-400' 
                      : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  }`}>
                    {displayStr}
                  </div>

                  <button
                    onClick={() => handleStep(idx, +30)}
                    disabled={day.durationMins >= 360}
                    className="w-7 h-7 rounded-lg bg-slate-900 border border-white/10 hover:border-emerald-500/40 hover:bg-slate-800 active:scale-95 disabled:opacity-20 disabled:pointer-events-none transition-all flex items-center justify-center text-slate-300 hover:text-emerald-400 cursor-pointer"
                    aria-label={`Increase duration for ${day.dayName}`}
                  >
                    <Plus size={12} className="stroke-[2.5]" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {restDaysCount > 0 && (
          <div className="px-3 py-2 rounded-xl bg-emerald-500/[0.04] border border-emerald-500/15 flex items-center justify-between text-[10.5px]">
            <span className="flex items-center gap-1.5 text-emerald-400 font-bold">
              <Coffee size={12} /> {restDaysCount} Rest Day{restDaysCount > 1 ? 's' : ''} Selected
            </span>
            <span className="text-slate-400 text-[10px]">
              Halts acute fatigue & restores muscle glycogen
            </span>
          </div>
        )}

        {optimalNote && !validationError && (
          <div className="px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-[11px] font-medium text-emerald-300">
            {optimalNote}
          </div>
        )}

        {validationError && (
          <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[11px] font-medium text-rose-300">
            {validationError}
          </div>
        )}

        {/* Minimalist Actions */}
        <div className="flex items-center gap-2 pt-1 border-t border-white/5">
          <button
            onClick={() => {
              const result = computeOptimalWeeklySchedule({
                days,
                userGoal,
                activities,
                trainingMode,
                hasRideToday
              });
              setValidationError(null);
              setDays(result.days);
              setOptimalNote(`${result.rationale}. Press Apply to update your plan.`);
            }}
            className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-xs font-bold text-slate-300 hover:text-white transition-all cursor-pointer text-center"
          >
            Reset to Optimal
          </button>
          
          <button
            onClick={onClose}
            className="flex-1 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-xs font-bold text-slate-300 hover:text-white transition-all cursor-pointer text-center"
          >
            Cancel
          </button>

          <button
            onClick={handleApply}
            className="flex-1 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs uppercase tracking-wider rounded-xl transition-all active:scale-[0.98] shadow-md shadow-emerald-500/20 text-center cursor-pointer"
          >
            Apply
          </button>
        </div>
      </div>
    </div>
  );
};
