import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Activity, 
  IntervalsCredentials, 
  DailySuggestion,
  ChatMessage,
  Wellness,
  UserProfileAnalysis,
  AnnualPowerCurve,
  WeeklyBriefing,
  TrainingMode,
  TrainingMethodology,
  SupplementaryDiscipline,
  ThreeMonthReview,
  PlannedWorkout,
  formatDuration
} from './types';
import { fetchActivities, fetchWellness, fetchAthleteId, fetchAthleteProfile, getAnnualPowerCurves, uploadWorkout, createManualActivity, fetchPlannedWorkoutsRange, getSportGroup, deletePlannedWorkout, fetchActivityDetails, fetchPlannedWorkout, getIntervalsApiTelemetry, subscribeIntervalsTelemetry, IntervalsApiTelemetry } from './services/intervalsService';
import { getDailySuggestion, sendChatMessage, getWeeklyBriefing, analyzeUserProfile, analyzeThreeMonthReview, getRideFeedback, normalizeBriefingDays, pruneStaleAiCaches, PlanGenerationProgress, fetchLlmSystemStatus, getClientLlmTelemetry, subscribeLlmTelemetry, LlmStatusSnapshot, ClientLlmTelemetry } from './services/geminiService';
import { buildAthleteCacheKey, loadCachedAthleteHistory, saveCachedAthleteHistory, clearCachedAthleteHistory } from './services/cacheDb';
import { 
  getNotificationSettings, 
  saveNotificationSettings, 
  requestNotificationPermission, 
  sendWorkoutNotification, 
  initNotificationScheduler 
} from './services/notificationService';
import { 
  PlanDirective, 
  parsePlanDirectives, 
  serializePlanDirectives, 
  getDirectivesTextList, 
  pruneExpiredDirectives, 
  getTodayDateString,
  normalizeWeekdayToken,
  harmonizeBriefingWithAvailability,
  parseBriefingDayDate,
  parseDetailedScheduleFromDirective,
  isSecondSessionDirective,
  isNonCyclingFocus,
  stripDirectivesForDisabledDiscipline,
  detectWorkoutFocusType,
  isFocusTypeAllowedBySettings,
  syncFocusTitleDuration,
  extractExplicitDate,
  clampDurationForWorkoutType,
  buildStructuredWorkoutForType
} from './services/directiveService';
import { ActivityCard } from './components/ActivityCard';
import { SuggestedWorkoutCard, formatPlannedRideTitle, PlannedWorkoutSyncStatus } from './components/SuggestedWorkoutCard';
import { ChatWindow } from './components/ChatWindow';
import { 
  PlanAndChangeModal,
  DayDurationItem, 
  formatDurationDisplay, 
  parseScheduleDirective, 
  AVAILABILITY_STORAGE_KEY 
} from './components/PlanAndChangeModal';

import { WorkoutLibrary } from './components/WorkoutLibrary';
import { ChangelogModal } from './components/ChangelogModal';
import { PlanUpdateProgressCard } from './components/PlanUpdateProgressCard';
import { APP_VERSION, APP_RELEASES, LATEST_RELEASE, LAST_SEEN_VERSION_KEY } from './services/changelog';
import { RiderPowerCurve } from './components/RiderPowerCurve';
import { AerobicEfficiencyDecouplingChart } from './components/AerobicEfficiencyDecouplingChart';
import { CoachingModal } from './components/CoachingModal';
import { MethodologyInfo } from './components/MethodologyInfo';
import { SystemStatusPanel } from './components/SystemStatusPanel';
import { TelegramSettingsPanel } from './components/TelegramSettingsPanel';
import {
  TelegramStatusSnapshot,
  TelegramLinkMetadata,
  TelegramCoachingContextPayload,
  TelegramRideFeedbackPayload,
  fetchTelegramStatus,
  hydrateTelegramBridge,
  syncTelegramBridge
} from './services/telegramService';
import { LibraryWorkout } from './services/workoutLibrary';
import { generateDataDrivenRestRationale } from './services/restRationaleService';
import { StepLabel, getStepPhaseLabel, GroupedWorkoutStepsList, scaleLabelWatts, isEnduranceWorkout, VisualProfileChart, calculateWorkoutAverageWatts } from './components/StepLabel';
import { User as FirebaseUser } from 'firebase/auth';
import { 
  subscribeAuth, 
  fetchUserCloudProfile, 
  saveUserCloudProfile, 
  subscribeUserCloudProfile,
  logoutUser, 
  UserCloudProfile 
} from './services/firebase';
import { FirebaseAuthCard } from './components/FirebaseAuthCard';
import { CheckCircle, Cloud, CheckCircle2, ShieldCheck } from 'lucide-react';
import { 
  LayoutDashboard, 
  Bike,
  Sparkles,
  RefreshCw,
  Target,
  MessageSquare,
  Send,
  Bot,
  Zap,
  User,
  Clock,
  ChevronDown,
  TrendingUp,
  LogOut,
  RotateCcw,
  Calendar,
  Settings,
  Shield,
  Database,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Activity as ActivityIcon,
  History,
  MoreVertical,
  MoreHorizontal,
  Check,
  Menu,
  X,
  Info,
  Trophy,
  Loader2,
  Edit,
  Trash2,
  Sliders,
  Coffee,
  CalendarPlus,
  Dumbbell,
  Footprints,
  Waves,
  Server,
  Cpu,
  Bell
} from 'lucide-react';

const CyclistIcon = ({ size = 24, className = "" }: { size?: number, className?: string }) => (
  <svg 
    width={size} 
    height={size} 
    viewBox="0 0 24 24" 
    fill="none" 
    stroke="currentColor" 
    strokeWidth="2.2" 
    strokeLinecap="round" 
    strokeLinejoin="round" 
    className={className}
  >
    <circle cx="5.5" cy="17.5" r="3.5" />
    <circle cx="18.5" cy="17.5" r="3.5" />
    <path d="M15 6a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm-3 11.5V14l-2-3 3-3h3l2 2" />
  </svg>
);

const toLocalDateStr = (d: Date) => {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const isCompletedWorkoutActivity = (a?: Activity | null): boolean => {
  if (!a || !a.start_date_local) return false;
  const dur = a.moving_time || a.elapsed_time || (a as any).time || (a as any).duration || (a as any).icu_recording_time || 0;
  const dist = a.distance || (a as any).icu_distance || 0;
  const load = a.icu_training_load || a.icu_tss || a.training_load || 0;
  if (dur < 60 && dist < 100 && load <= 0) return false;
  const typeLower = (a.type || '').trim().toLowerCase();
  if (typeLower === 'rest' || typeLower === 'note' || typeLower === 'holiday' || typeLower === 'sick' || typeLower === 'injured') {
    return false;
  }
  return true;
};

const getFriendlyNextRideDay = (targetDate: Date) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  
  const target = new Date(targetDate);
  target.setHours(0, 0, 0, 0);
  
  if (target.getTime() === today.getTime()) {
    return 'Today';
  } else if (target.getTime() === tomorrow.getTime()) {
    return 'Tomorrow';
  } else {
    return target.toLocaleDateString('en-US', { weekday: 'long' });
  }
};

export const getISOWeekNumber = (date: Date): { week: number; year: number } => {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return { week: weekNo, year: d.getUTCFullYear() };
};

export const getWeekRange = (calendarOffset: number) => {
  const now = new Date();
  const currentDay = now.getDay();
  const daysSinceMonday = (currentDay + 6) % 7;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysSinceMonday + (calendarOffset * 7), 0, 0, 0, 0);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 23, 59, 59, 999);
  return { start: monday, end: sunday };
};

export const getMonthRange = (calendarOffset: number) => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + calendarOffset, 1, 0, 0, 0, 0);
  const end = new Date(now.getFullYear(), now.getMonth() + calendarOffset + 1, 0, 23, 59, 59, 999);
  return { start, end };
};

const CHAT_SUGGESTIONS: string[] = [
  "What's planned for coming days?",
  "What should I do today?",
  "Review yesterday & past days",
  "Current readiness & load",
  "Efficiency trend"
];

export const getChatStorageKey = (uid?: string | null): string => {
  if (uid) return `wattson_chat_history_${uid}`;
  return 'wattson_chat_history_guest';
};

export const getChatClearedKey = (uid?: string | null): string => {
  if (uid) return `wattson_chat_cleared_${uid}`;
  return 'wattson_chat_cleared_guest';
};

const ALL_SUPPLEMENTARY_DISCIPLINES: SupplementaryDiscipline[] = ['strength', 'running', 'swimming', 'mobility', 'cycling'];

const isSupplementaryDisciplineAllowed = (
  disc: SupplementaryDiscipline,
  mode: TrainingMode,
  supp: SupplementaryDiscipline[]
): boolean => {
  if (disc === 'strength') return supp.includes('strength');
  if (disc === 'mobility') return supp.includes('mobility');
  if (disc === 'running') return mode === 'running' || mode === 'triathlon' || supp.includes('running');
  if (disc === 'swimming') return mode === 'triathlon' || supp.includes('swimming');
  if (disc === 'cycling') return mode === 'cycling' || mode === 'triathlon' || supp.includes('cycling');
  return false;
};

const scrubDisallowedDirectives = (
  ctx: string | null | undefined,
  mode: TrainingMode,
  supp: SupplementaryDiscipline[]
): string | null => {
  if (!ctx) return null;
  let updated: string | null = ctx;
  for (const disc of ALL_SUPPLEMENTARY_DISCIPLINES) {
    if (!isSupplementaryDisciplineAllowed(disc, mode, supp)) {
      updated = stripDirectivesForDisabledDiscipline(updated, disc);
    }
  }
  return updated;
};

const App: React.FC = () => {
  const [creds, setCreds] = useState<IntervalsCredentials | null>(() => {
    try {
      const saved = localStorage.getItem('wattson_creds');
      if (saved) return JSON.parse(saved);
    } catch {}
    return null;
  });

  const [activities, setActivities] = useState<Activity[] | null>(() => {
    try {
      const saved = localStorage.getItem('wattson_activities_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(isCompletedWorkoutActivity);
        }
      }
    } catch {}
    return null;
  });
  
  const [currentDateKey, setCurrentDateKey] = useState<string>(() => toLocalDateStr(new Date()));

  useEffect(() => {
    const syncDateKey = () => {
      const latestKey = toLocalDateStr(new Date());
      setCurrentDateKey(prev => (prev !== latestKey ? latestKey : prev));
    };

    // Schedule update just after local midnight so open tabs/PWAs stay synced across days
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1, 0);
    const msUntilMidnight = Math.max(1000, nextMidnight.getTime() - now.getTime());
    const midnightTimer = setTimeout(syncDateKey, msUntilMidnight);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        syncDateKey();
      }
    };

    window.addEventListener('focus', syncDateKey);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      clearTimeout(midnightTimer);
      window.removeEventListener('focus', syncDateKey);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [currentDateKey]);

  const hasRideToday = useMemo(() => {
    if (!activities) return false;
    const todayStr = currentDateKey;
    return activities.some(a => isCompletedWorkoutActivity(a) && a.start_date_local.startsWith(todayStr));
  }, [activities, currentDateKey]);

  const [wellnessData, setWellnessData] = useState<Wellness[]>(() => {
    try {
      const saved = localStorage.getItem('wattson_wellness_cache');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });
  const [ftp, setFtp] = useState<number | null>(() => {
    const saved = localStorage.getItem('wattson_ftp');
    return saved ? parseInt(saved, 10) : null;
  });
  const [powerCurves, setPowerCurves] = useState<AnnualPowerCurve[]>(() => {
    try {
      const saved = localStorage.getItem('wattson_power_curves');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });
  const [loading, setLoading] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [intervalsPlannedWorkouts, setIntervalsPlannedWorkouts] = useState<PlannedWorkout[] | null>(() => {
    try {
      const saved = localStorage.getItem('wattson_planned_events_cache');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return null;
  });
  const [isRefreshingCalendarStatus, setIsRefreshingCalendarStatus] = useState(false);
  const lastPlannedEventsFetchRef = useRef<number>(0);
  const [selectedActivity, setSelectedActivity] = useState<Activity | null>(null);
  const [selectedSuggestedDay, setSelectedSuggestedDay] = useState<WeeklyBriefing['days'][0] | null>(null);
  const [selectedSuggestedDate, setSelectedSuggestedDate] = useState<Date | null>(null);
  const [weeklyBriefing, setWeeklyBriefing] = useState<WeeklyBriefing | null>(() => {
    try {
      const saved = localStorage.getItem('wattson_saved_weekly_briefing');
      const savedCtx = localStorage.getItem('wattson_plan_context');
      const userFtp = Number(localStorage.getItem('wattson_ftp')) || 250;
      const savedMode = (localStorage.getItem('wattson_training_mode') as TrainingMode) || 'cycling';
      let savedSupp: SupplementaryDiscipline[] = [];
      try {
        const rawSupp = localStorage.getItem('wattson_supplementary_disciplines');
        if (rawSupp) {
          const parsedSupp = JSON.parse(rawSupp);
          if (Array.isArray(parsedSupp)) savedSupp = parsedSupp;
        }
      } catch {}
      const cleanedCtx = scrubDisallowedDirectives(savedCtx, savedMode, savedSupp);
      if (cleanedCtx !== savedCtx) {
        if (cleanedCtx) safeSetItem('wattson_plan_context', cleanedCtx);
        else localStorage.removeItem('wattson_plan_context');
      }
      if (saved) {
        const parsed = JSON.parse(saved);
        const savedMeth = (localStorage.getItem('wattson_training_methodology') as TrainingMethodology) || 'polarized';
        return harmonizeBriefingWithAvailability(
          normalizeBriefingDays(parsed, cleanedCtx, savedMode, savedSupp, savedMeth),
          cleanedCtx,
          userFtp
        );
      } else {
        const storedAvail = localStorage.getItem(AVAILABILITY_STORAGE_KEY);
        if (storedAvail) {
          return harmonizeBriefingWithAvailability(null, cleanedCtx, userFtp);
        }
      }
    } catch {}
    return null;
  });
  const [weeklyBriefingError, setWeeklyBriefingError] = useState<string | null>(null);
  const [loadingWeeklyBriefing, setLoadingWeeklyBriefing] = useState(false);
  const [planUpdateProgress, setPlanUpdateProgress] = useState<PlanGenerationProgress | null>(null);
  const [generatedWeeks, setGeneratedWeeks] = useState<number[]>(() => {
    try {
      const saved = localStorage.getItem('wattson_saved_generated_weeks');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });
  const [loadingWeeks, setLoadingWeeks] = useState<{ [week: number]: boolean }>({});
  const [reworkingWeeks, setReworkingWeeks] = useState<number[]>([]);
  const [overallTweakInput, setOverallTweakInput] = useState('');
  const [isPlanTweakExpanded, setIsPlanTweakExpanded] = useState(false);
  const [specificRideTweakInput, setSpecificRideTweakInput] = useState('');
  const [visiblePastCount, setVisiblePastCount] = useState<number>(25);

  const [showRequestChangeModal, setShowRequestChangeModal] = useState(false);
  const [replaceTarget, setReplaceTarget] = useState<{ day: WeeklyBriefing['days'][0]; date: Date } | null>(null);
  const [showDirectivesSubModal, setShowDirectivesSubModal] = useState(false);
  const [requestChangeInput, setRequestChangeInput] = useState('');
  const [lastAppliedTweak, setLastAppliedTweak] = useState<string | null>(null);
  const [showTweakSuccessNotice, setShowTweakSuccessNotice] = useState(false);
  const [editingDirectiveIdx, setEditingDirectiveIdx] = useState<number | null>(null);
  const [editingDirectiveText, setEditingDirectiveText] = useState('');

  const [planMode, setPlanMode] = useState<'power' | 'hr'>(() => {
    return (localStorage.getItem('wattson_plan_mode') as 'power' | 'hr') || 'power';
  });
  const [trainingMode, setTrainingMode] = useState<TrainingMode>(() => {
    return (localStorage.getItem('wattson_training_mode') as TrainingMode) || 'cycling';
  });
  const [supplementaryDisciplines, setSupplementaryDisciplines] = useState<SupplementaryDiscipline[]>(() => {
    try {
      const saved = localStorage.getItem('wattson_supplementary_disciplines');
      const mode = (localStorage.getItem('wattson_training_mode') as TrainingMode) || 'cycling';
      const allowed: SupplementaryDiscipline[] =
        mode === 'triathlon'
          ? ['strength', 'mobility']
          : mode === 'running'
            ? ['strength', 'cycling', 'swimming', 'mobility']
            : ['strength', 'running', 'swimming', 'mobility'];
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return Array.from(new Set(parsed.filter((d): d is SupplementaryDiscipline => allowed.includes(d))));
        }
      }
    } catch {}
    return [];
  });
  const [trainingMethodology, setTrainingMethodology] = useState<TrainingMethodology>(() => {
    return (localStorage.getItem('wattson_training_methodology') as TrainingMethodology) || 'polarized';
  });
  const [insightsPeriod, setInsightsPeriod] = useState<'week' | 'month' | '6months' | 'year' | 'season'>('month');
  const [selectedSeasonYear, setSelectedSeasonYear] = useState(new Date().getFullYear());
  const [selectedWeekOffset, setSelectedWeekOffset] = useState<number>(0);
  const [selectedMonthOffset, setSelectedMonthOffset] = useState<number>(0);

  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const lastWheelTimeRef = useRef<number>(0);

  const navigatePeriod = useCallback((dir: -1 | 1) => {
    if (insightsPeriod === 'week') {
      setSelectedWeekOffset(prev => (dir > 0 ? Math.min(0, prev + 1) : prev - 1));
    } else if (insightsPeriod === 'month') {
      setSelectedMonthOffset(prev => (dir > 0 ? Math.min(0, prev + 1) : prev - 1));
    } else if (insightsPeriod === 'season') {
      const currentYear = new Date().getFullYear();
      setSelectedSeasonYear(prev => (dir > 0 ? Math.min(currentYear, prev + 1) : prev - 1));
    }
  }, [insightsPeriod]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null || touchStartYRef.current === null) return;
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
      if (deltaX > 0) {
        navigatePeriod(-1);
      } else {
        navigatePeriod(1);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent) => {
    const now = Date.now();
    if (now - lastWheelTimeRef.current < 220) return;
    if (Math.abs(e.deltaX) > 20 || Math.abs(e.deltaY) > 25) {
      const isHorizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const val = isHorizontal ? e.deltaX : e.deltaY;
      const dir: -1 | 1 = val > 0 ? 1 : -1;
      navigatePeriod(dir);
      lastWheelTimeRef.current = now;
    }
  };
  
  const [suggestion, setSuggestion] = useState<DailySuggestion | null>(() => {
    try {
      const saved = localStorage.getItem('wattson_daily_cache');
      if (saved) {
        const parsed = JSON.parse(saved) as DailySuggestion;
        if (parsed.date === toLocalDateStr(new Date())) {
          const savedMode = (localStorage.getItem('wattson_training_mode') as TrainingMode) || 'cycling';
          let savedSupp: SupplementaryDiscipline[] = [];
          try {
            const rawSupp = localStorage.getItem('wattson_supplementary_disciplines');
            if (rawSupp) {
              const p = JSON.parse(rawSupp);
              if (Array.isArray(p)) savedSupp = p;
            }
          } catch {}
          const focusType = detectWorkoutFocusType(parsed.primary?.title);
          if (focusType && !isFocusTypeAllowedBySettings(focusType, savedMode, savedSupp)) {
            return null;
          }
          return parsed;
        }
      }
    } catch {}
    return null;
  });
  const [loadingSuggestion, setLoadingSuggestion] = useState(false);
  const [showAlternative, setShowAlternative] = useState(false);

  const [isOtherFutureExpanded, setIsOtherFutureExpanded] = useState(false);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'rides' | 'chat' | 'settings'>('dashboard');
  const [showInsights, setShowInsights] = useState(false);

  useEffect(() => {
    if (showInsights) {
      const origOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = origOverflow;
      };
    }
  }, [showInsights]);

  useEffect(() => {
    if (!showInsights) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowInsights(false);
      } else if (e.key === 'ArrowLeft') {
        navigatePeriod(-1);
      } else if (e.key === 'ArrowRight') {
        navigatePeriod(1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showInsights, navigatePeriod]);
  const [showAdditionalStats, setShowAdditionalStats] = useState(false);
  const [showOptionsMenu, setShowOptionsMenu] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<'main' | 'goal' | 'data' | 'rider_profile' | 'training_method' | 'ftp' | 'workout_library' | 'versions' | 'system_status' | 'notifications' | 'telegram'>('main');
  const [notifSettings, setNotifSettings] = useState(() => getNotificationSettings());
  const [telegramStatus, setTelegramStatus] = useState<TelegramStatusSnapshot | null>(null);
  const [telegramStatusLoading, setTelegramStatusLoading] = useState(false);
  const [telegramStatusError, setTelegramStatusError] = useState<string | null>(null);
  const [telegramLinkMeta, setTelegramLinkMeta] = useState<TelegramLinkMetadata | null>(null);
  const telegramLinkMetaRef = useRef<TelegramLinkMetadata | null>(null);
  telegramLinkMetaRef.current = telegramLinkMeta;
  const telegramHydratedRef = useRef<string | null>(null);
  const telegramSyncInFlightRef = useRef(false);
  const telegramPendingContextSyncRef = useRef(false);
  const telegramPendingPlanNotifyRef = useRef<{ summary?: string; requestedAt: number } | null>(null);
  const [telegramPlanChangeTick, setTelegramPlanChangeTick] = useState(0);
  const telegramNotifiedRidesInFlightRef = useRef<Set<string>>(new Set());
  const buildTelegramContextPayloadRef = useRef<(() => TelegramCoachingContextPayload) | null>(null);
  const markPlanChangedForTelegram = useCallback((summary?: string) => {
    telegramPendingPlanNotifyRef.current = {
      summary: summary ? summary.trim().slice(0, 220) : undefined,
      requestedAt: Date.now()
    };
    setTelegramPlanChangeTick(t => t + 1);
  }, []);
  const [llmStatus, setLlmStatus] = useState<LlmStatusSnapshot | null>(null);
  const [llmStatusLoading, setLlmStatusLoading] = useState(false);
  const [llmStatusError, setLlmStatusError] = useState<string | null>(null);
  const [clientLlmTelemetry, setClientLlmTelemetry] = useState<ClientLlmTelemetry>(() => getClientLlmTelemetry());
  const [intervalsTelemetry, setIntervalsTelemetry] = useState<IntervalsApiTelemetry>(() => getIntervalsApiTelemetry());
  const [preferredChatModel, setPreferredChatModel] = useState<string>(() => {
    try {
      return localStorage.getItem('wattson_chat_preferred_model') || 'auto';
    } catch {
      return 'auto';
    }
  });
  const [showChatModelMenu, setShowChatModelMenu] = useState(false);
  const chatModelMenuRef = useRef<HTMLDivElement>(null);

  const refreshLlmStatus = useCallback(async () => {
    setLlmStatusLoading(true);
    setLlmStatusError(null);
    try {
      const snapshot = await fetchLlmSystemStatus();
      setLlmStatus(snapshot);
    } catch (err: any) {
      setLlmStatusError(err?.message || 'Unable to load LLM status');
    } finally {
      setLlmStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubLlm = subscribeLlmTelemetry(() => {
      setClientLlmTelemetry(getClientLlmTelemetry());
    });
    const unsubIntervals = subscribeIntervalsTelemetry(() => {
      setIntervalsTelemetry(getIntervalsApiTelemetry());
    });
    return () => {
      unsubLlm();
      unsubIntervals();
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'settings' || activeTab === 'chat') {
      refreshLlmStatus();
    }
    if (activeTab !== 'chat') {
      setShowChatModelMenu(false);
    }
  }, [activeTab, settingsView, refreshLlmStatus]);

  const configuredChatModels = useMemo(
    () => (llmStatus?.models || []).filter(m => m.configured),
    [llmStatus]
  );

  useEffect(() => {
    try {
      localStorage.setItem('wattson_chat_preferred_model', preferredChatModel);
    } catch {}
  }, [preferredChatModel]);

  useEffect(() => {
    if (
      llmStatus &&
      preferredChatModel !== 'auto' &&
      !llmStatus.models.some(m => m.configured && m.id === preferredChatModel)
    ) {
      setPreferredChatModel('auto');
    }
  }, [llmStatus, preferredChatModel]);

  useEffect(() => {
    if (!showChatModelMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (chatModelMenuRef.current && !chatModelMenuRef.current.contains(event.target as Node)) {
        setShowChatModelMenu(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowChatModelMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showChatModelMenu]);

  const selectedChatModelObj = useMemo(
    () => configuredChatModels.find(m => m.id === preferredChatModel) || null,
    [configuredChatModels, preferredChatModel]
  );

  const [riderProfileTab, setRiderProfileTab] = useState<'dna' | 'power' | 'aerobic'>('dna');
  const [userProfile, setUserProfile] = useState<UserProfileAnalysis | null>(null);
  const [isLoadingProfile, setIsLoadingProfile] = useState(false);

  // Text condensing helpers to prevent text walls and keep UI clean & minimalistic
  const condenseText = (text: string | undefined | null, maxSentences: number = 2): string => {
    if (!text) return '';
    const clean = text.trim().replace(/^["']+|["']+$/g, '');
    const sentences = clean.match(/[^.!?]+[.!?]+/g);
    if (sentences && sentences.length > maxSentences) {
      return sentences.slice(0, maxSentences).join(' ').trim();
    }
    return clean;
  };

  const condenseBullet = (text: string | undefined | null, maxWords: number = 16): string => {
    if (!text) return '';
    const clean = text.trim().replace(/^["'•\-*✓\d.]+\s*/g, '');
    const words = clean.split(/\s+/);
    if (words.length <= maxWords) return clean;
    return words.slice(0, maxWords).join(' ') + '...';
  };

  const [showWorkoutDetail, setShowWorkoutDetail] = useState(false);
  const [syncingWorkout, setSyncingWorkout] = useState(false);
  const [syncSuccess, setSyncSuccess] = useState(false);
  const [reasoningPopup, setReasoningPopup] = useState<{title: string, content: string} | null>(null);

  const isPlanUpdating = loadingWeeklyBriefing || loadingWeeks[1] || false;


  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const lastUid = typeof window !== 'undefined' ? localStorage.getItem('wattson_auth_user_id') : null;
      const targetKey = getChatStorageKey(lastUid);
      const saved = localStorage.getItem(targetKey) || localStorage.getItem('wattson_chat_history');
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });
  const [confirmClear, setConfirmClear] = useState(false);
  const hasGreetedRef = useRef(false);

  const safeSetItem = (key: string, value: string) => {
    try {
      localStorage.setItem(key, value);
    } catch (e) {
      if (e instanceof Error && (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
        pruneStaleAiCaches(true);
        try {
          localStorage.setItem(key, value);
          return;
        } catch {}
      }
      console.warn(`Storage limit reached for ${key}. Data not cached.`);
    }
  };

  useEffect(() => {
    if (weeklyBriefing) {
      safeSetItem('wattson_saved_weekly_briefing', JSON.stringify(weeklyBriefing));
    } else {
      localStorage.removeItem('wattson_saved_weekly_briefing');
    }
  }, [weeklyBriefing]);

  useEffect(() => {
    if (generatedWeeks && generatedWeeks.length > 0) {
      safeSetItem('wattson_saved_generated_weeks', JSON.stringify(generatedWeeks));
    } else {
      localStorage.removeItem('wattson_saved_generated_weeks');
    }
  }, [generatedWeeks]);

  const [isChatLoading, setIsChatLoading] = useState(false);
  const isChatLoadingRef = useRef(false);
  useEffect(() => {
    isChatLoadingRef.current = isChatLoading;
  }, [isChatLoading]);
  const [planContext, setPlanContext] = useState<string | null>(() => {
    const raw = localStorage.getItem('wattson_plan_context');
    if (!raw) return null;
    const parsed = parsePlanDirectives(raw);
    const { active, expired } = pruneExpiredDirectives(parsed);
    const serialized = serializePlanDirectives(active);
    const savedMode = (localStorage.getItem('wattson_training_mode') as TrainingMode) || 'cycling';
    let savedSupp: SupplementaryDiscipline[] = [];
    try {
      const rawSupp = localStorage.getItem('wattson_supplementary_disciplines');
      if (rawSupp) {
        const p = JSON.parse(rawSupp);
        if (Array.isArray(p)) savedSupp = p;
      }
    } catch {}
    const cleaned = scrubDisallowedDirectives(serialized, savedMode, savedSupp);
    if (expired.length > 0 || cleaned !== serialized) {
      if (cleaned) safeSetItem('wattson_plan_context', cleaned);
      else localStorage.removeItem('wattson_plan_context');
    }
    return cleaned || null;
  });
  const [syncingDayInApp, setSyncingDayInApp] = useState<string | null>(null);
  const [removingDayInApp, setRemovingDayInApp] = useState<string | null>(null);
  const [syncSuccessInApp, setSyncSuccessInApp] = useState<string | null>(null);
  const [syncErrorInApp, setSyncErrorInApp] = useState<string | null>(null);
  const [removingWorkout, setRemovingWorkout] = useState(false);
  const [syncErrorWorkout, setSyncErrorWorkout] = useState<string | null>(null);

  const getWeekForDayInApp = (dayObj: any) => {
    if (!weeklyBriefing) return 1;
    const idx = weeklyBriefing.days.indexOf(dayObj);
    if (idx === -1) return 1;
    
    if (weeklyBriefing.days.length === 0) return 1;
    const firstDay = weeklyBriefing.days[0].day;
    const getDayOfWeekFromAbbr = (abbr: string): number => {
      const clean = abbr.trim().substring(0, 3).toLowerCase();
      switch (clean) {
        case 'mon': return 1;
        case 'tue': return 2;
        case 'wed': return 3;
        case 'thu': return 4;
        case 'fri': return 5;
        case 'sat': return 6;
        case 'sun': return 7;
        default: return 1;
      }
    };
    const firstDayOfWeek = getDayOfWeekFromAbbr(firstDay);
    const week1Len = 8 - firstDayOfWeek;
    
    if (idx < week1Len) return 1;
    if (idx < week1Len + 7) return 2;
    if (idx < week1Len + 14) return 3;
    return 4;
  };

  const adaptBriefingWithSchedule = (
    currentBriefing: WeeklyBriefing | null | undefined,
    updatedDays: DayDurationItem[],
    userFtp: number = 250,
    currentStats?: any,
    recentActs?: Activity[] | null,
    wellnessList?: Wellness[] | null
  ): WeeklyBriefing => {
    const base: WeeklyBriefing = currentBriefing ? { ...currentBriefing } : {
      phase: 'Build / Aerobic Base',
      focus: 'Custom Training Schedule',
      outlook_summary: 'Personalized training week aligned with your custom availability schedule.',
      ftp: userFtp,
      days: []
    };

    const existingDays = base.days || [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const week2Start = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
    const anyExistingHasDate = existingDays.some(d => parseBriefingDayDate(d.day, today) !== null);

    // Compute day offsets for existing days (fallback when dates aren't parseable)
    const dayOffsets: number[] = [];
    let currentOffset = 0;
    let prevDayStr = '';
    existingDays.forEach((day, idx) => {
      if (idx > 0) {
        const curDayNormalized = (day.day || '').trim().toLowerCase();
        const prevDayNormalized = prevDayStr.trim().toLowerCase();
        if (curDayNormalized !== prevDayNormalized) {
          currentOffset += 1;
        }
      }
      dayOffsets.push(currentOffset);
      prevDayStr = day.day || '';
    });

    const adaptedDays: WeeklyBriefing['days'] = [];

    // For week 1 (offsets 0 to 6), map directly from updatedDays
    updatedDays.forEach((dayItem, i) => {
      // Force 1-29 min to 0 min (Rest)
      const requestedMins = (dayItem.durationMins > 0 && dayItem.durationMins < 30) ? 0 : dayItem.durationMins;
      const isRest = requestedMins <= 0;

      // Deterministic calendar day label from today + i e.g. "Wed (Nov 11)"
      const targetDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      const weekday = targetDate.toLocaleDateString('en-US', { weekday: 'short' });
      const monthDay = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const dayName = `${weekday} (${monthDay})`;

      // Find any existing day matching exact calendar date first, then Today/Week-1 weekday, then offset i
      const token = dayItem.dayShort.toLowerCase();
      const existingByDate = existingDays.find(d => {
        const parsed = parseBriefingDayDate(d.day, today);
        return parsed &&
          parsed.getFullYear() === targetDate.getFullYear() &&
          parsed.getMonth() === targetDate.getMonth() &&
          parsed.getDate() === targetDate.getDate();
      });
      const existingByTodayLabel = i === 0
        ? existingDays.find(d => /\btoday\b/i.test(d.day || ''))
        : undefined;
      const existingByWeekday = existingDays.find(d => {
        if (normalizeWeekdayToken(d.day) !== token) return false;
        const parsed = parseBriefingDayDate(d.day, today);
        return !parsed || (parsed >= today && parsed < week2Start);
      });
      const offsetIdx = dayOffsets.findIndex(offset => offset === i);
      const existingDay = existingByDate ||
                          existingByTodayLabel ||
                          existingByWeekday ||
                          (!anyExistingHasDate && offsetIdx !== -1 ? existingDays[offsetIdx] : undefined);

      if (isRest) {
        const restRationale = generateDataDrivenRestRationale({
          dayName,
          dayIndex: i,
          stats: currentStats,
          allDays: updatedDays.map(u => ({
            day: u.dayName || u.dayShort,
            focus: u.durationMins <= 0 ? 'Rest Day' : 'Workout',
            duration_target: u.durationMins,
            load_target: Math.round(u.durationMins * 0.7),
            intensity: u.durationMins <= 0 ? 'Rest' : 'Medium'
          })),
          recentActivities: recentActs,
          wellness: wellnessList
        });

        adaptedDays.push({
          day: dayName,
          focus: 'Rest Day',
          intensity: 'Rest',
          duration_target: 0,
          load_target: 0,
          why: restRationale.summaryQuote,
          workout_steps: []
        });
      } else {
        // If we have an existing workout on this day that wasn't Rest, preserve its focus and theme
        const hadExistingWorkout = existingDay && 
          existingDay.intensity !== 'Rest' && 
          !existingDay.focus.toLowerCase().includes('rest') &&
          (existingDay.duration_target || 0) > 0;

        if (hadExistingWorkout && existingDay) {
          const oldDur = existingDay.duration_target || 60;
          const existingType = detectWorkoutFocusType(existingDay.focus);
          const effectiveMins = clampDurationForWorkoutType(existingType, requestedMins);
          const isNonCyclingDay =
            existingType === 'strength' ||
            existingType === 'mobility' ||
            existingType === 'run' ||
            existingType === 'swim' ||
            isNonCyclingFocus(existingDay.focus);

          if (existingType && (existingType === 'strength' || existingType === 'mobility') && effectiveMins !== requestedMins) {
            const built = buildStructuredWorkoutForType(existingType, effectiveMins, userFtp);
            adaptedDays.push({
              ...existingDay,
              day: dayName,
              focus: built.focus,
              intensity: built.intensity,
              duration_target: effectiveMins,
              load_target: built.load_target,
              workout_steps: built.workout_steps,
              why: existingDay.why || built.why,
              manualOverride: undefined
            });
            return;
          }
          
          // Intelligent scaling: Adjust Easy steps, preserve Work steps
          const isWorkStep = (s: any) => {
            if (isNonCyclingDay) return false;
            const pct = s.target_pct || (s.target_watts && userFtp ? s.target_watts / userFtp : 0);
            if (pct > 0.75) return true;
            const label = (s.label || '').toLowerCase();
            return /interval|rep|set|threshold|vo2|sweet|tempo|under|over/i.test(label) && !/recovery|rest|spin|easy/i.test(label);
          };

          const fillerSteps = (existingDay.workout_steps || []).filter(s => !isWorkStep(s));
          const fillerDuration = fillerSteps.reduce((sum, s) => sum + (s.duration || 0), 0);
          const diff = effectiveMins - oldDur;

          let scaledSteps;
          if (existingDay.workout_steps && existingDay.workout_steps.length > 0) {
            if (fillerDuration > 0 && (diff > 0 || fillerDuration > Math.abs(diff))) {
              const fillerScale = (fillerDuration + diff) / fillerDuration;
              scaledSteps = existingDay.workout_steps.map(step => {
                if (isWorkStep(step)) return { ...step };
                const newDur = Math.max(1, Math.round(step.duration * fillerScale));
                return {
                  ...step,
                  ...(isNonCyclingDay ? { target_pct: 0, target_watts: 0 } : {}),
                  duration: newDur,
                  label: step.label ? step.label.replace(/^\d+m\s*/, `${newDur}m `) : `${newDur}m Step`
                };
              });
            } else {
              const scale = effectiveMins / oldDur;
              scaledSteps = existingDay.workout_steps.map(step => {
                const newDur = Math.max(1, Math.round(step.duration * scale));
                return {
                  ...step,
                  ...(isNonCyclingDay ? { target_pct: 0, target_watts: 0 } : {}),
                  duration: newDur,
                  label: step.label ? step.label.replace(/^\d+m\s*/, `${newDur}m `) : `${newDur}m Step`
                };
              });
            }
          } else {
            scaledSteps = [
                { duration: Math.max(5, Math.round(effectiveMins * 0.15)), target_pct: 0.55, target_watts: Math.round(userFtp * 0.55), label: `${Math.max(5, Math.round(effectiveMins * 0.15))}m Warm-up (55% FTP)` },
                { duration: Math.max(10, Math.round(effectiveMins * 0.7)), target_pct: 0.68, target_watts: Math.round(userFtp * 0.68), label: `${Math.max(10, Math.round(effectiveMins * 0.7))}m Aerobic Pace (68% FTP)` },
                { duration: Math.max(5, Math.round(effectiveMins * 0.15)), target_pct: 0.55, target_watts: Math.round(userFtp * 0.55), label: `${Math.max(5, Math.round(effectiveMins * 0.15))}m Cool-down (55% FTP)` }
            ];
          }

          const sumStepDur = scaledSteps.reduce((sum, s) => sum + s.duration, 0);
          if (sumStepDur !== effectiveMins && scaledSteps.length > 0) {
            const lastFillerIdx = [...scaledSteps].reverse().findIndex(s => !isWorkStep(s));
            const idx = lastFillerIdx !== -1 ? scaledSteps.length - 1 - lastFillerIdx : scaledSteps.length - 1;
            scaledSteps[idx].duration += (effectiveMins - sumStepDur);
            scaledSteps[idx].label = scaledSteps[idx].label.replace(/^\d+m/, `${scaledSteps[idx].duration}m`);
          }

          adaptedDays.push({
            ...existingDay,
            day: dayName,
            focus: syncFocusTitleDuration(existingDay.focus, effectiveMins),
            duration_target: effectiveMins,
            load_target: Math.round((existingDay.load_target || Math.round(oldDur * 0.7)) * (effectiveMins / oldDur)),
            workout_steps: scaledSteps,
            why: existingDay.why || 'Targeted aerobic development and progression.',
            manualOverride: undefined
          });
        } else {
          let defaultFocus = `Endurance Ride (${formatDuration(requestedMins)})`;
          if (requestedMins >= 180) defaultFocus = `Endurance Ride (${formatDuration(requestedMins)})`;
          else if (requestedMins >= 120) defaultFocus = `Endurance Ride (${formatDuration(requestedMins)})`;
          else if (requestedMins >= 90) defaultFocus = `Endurance Ride (${formatDuration(requestedMins)})`;
          else if (requestedMins >= 60) defaultFocus = `Endurance Ride (${formatDuration(requestedMins)})`;
          else defaultFocus = `Recovery Spin (${formatDuration(requestedMins)})`;

          const defaultIntensity = requestedMins >= 75 ? 'Medium' : 'Easy';
          const warmMins = Math.max(5, Math.round(requestedMins * 0.15));
          const coolMins = Math.max(5, Math.round(requestedMins * 0.12));
          const mainMins = requestedMins - warmMins - coolMins;

          adaptedDays.push({
            day: dayName,
            focus: defaultFocus,
            intensity: defaultIntensity as any,
            duration_target: requestedMins,
            load_target: Math.round(requestedMins * (defaultIntensity === 'Medium' ? 0.72 : 0.62)),
            why: 'Aerobic base development and cardiovascular adaptation.',
            workout_steps: [
              { duration: warmMins, target_pct: 0.55, target_watts: Math.round(userFtp * 0.55), label: `${warmMins}m Progressive Warm-up (55% FTP)` },
              { duration: mainMins, target_pct: 0.68, target_watts: Math.round(userFtp * 0.68), label: `${mainMins}m Steady Zone 2 (${Math.round(userFtp * 0.68)}W)` },
              { duration: coolMins, target_pct: 0.50, target_watts: Math.round(userFtp * 0.50), label: `${coolMins}m Easy Spin Cool-down (${Math.round(userFtp * 0.50)}W)` }
            ]
          });
        }
      }
    });

    const remainingDays = anyExistingHasDate
      ? existingDays.filter(d => {
          const parsed = parseBriefingDayDate(d.day, today);
          return parsed ? parsed >= week2Start : false;
        })
      : existingDays.filter((_, idx) => dayOffsets[idx] >= 7);

    return {
      ...base,
      ftp: userFtp,
      days: [...adaptedDays, ...remainingDays]
    };
  };

  const handleOAuthConnect = async (provider: 'strava' | 'intervals') => {
    try {
      const response = await fetch(`/api/auth/${provider}/url`);
      if (!response.ok) throw new Error(`Failed to initiate ${provider} auth`);
      const { url } = await response.json();
      const authWindow = window.open(url, 'oauth_popup', 'width=600,height=700');
      if (!authWindow) alert('Please allow popups to connect your account.');
    } catch (error) {
      console.error('OAuth error:', error);
      setSyncError(`Failed to connect ${provider}`);
    }
  };

  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        // Exchange code for tokens (would require a server endpoint)
        // For now, simulate success with demo credentials
        console.log('OAuth Success:', event.data);
        const { code, provider } = event.data;
        // In a real app, send code to server to exchange for tokens
        // For this task, we treat successful connection as triggering a reload or data fetch
        setSyncError(`Connected to ${provider}. Tokens would be exchanged here.`);
        // loadData(...) // Would need server-side token exchange implementation
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const handleRemoveWorkout = (date: Date, day?: WeeklyBriefing['days'][0]) => {
    const dateStr = toLocalDateStr(date);
    if (day?.isAdditionalSession) {
      const targetToken = normalizeWeekdayToken(date.toLocaleDateString('en-US', { weekday: 'short' }));
      const parsedDirs = parsePlanDirectives(planContextRef.current);
      const remaining = parsedDirs.filter(d => {
        if (!isSecondSessionDirective(d.text)) return true;
        const secMap = parseDetailedScheduleFromDirective(JSON.stringify([d]));
        const matchesDate = Boolean(secMap?.additionalByDate?.[dateStr]?.length);
        const matchesToken = Boolean(targetToken && secMap?.additionalByWeekday?.[targetToken]?.length);
        return !(matchesDate || matchesToken);
      });
      const nextCtx = serializePlanDirectives(remaining) || null;
      planContextRef.current = nextCtx;
      setPlanContext(nextCtx);
      if (nextCtx) safeSetItem('wattson_plan_context', nextCtx);
      else localStorage.removeItem('wattson_plan_context');

      if (weeklyBriefingRef.current) {
        const strippedDays = (weeklyBriefingRef.current.days || []).filter(entry => entry !== day);
        const nextBriefing = harmonizeBriefingWithAvailability(
          normalizeBriefingDays({ ...weeklyBriefingRef.current, days: strippedDays }, nextCtx, trainingModeRef.current, supplementaryDisciplinesRef.current, trainingMethodologyRef.current),
          nextCtx,
          ftp || 250
        );
        weeklyBriefingRef.current = nextBriefing;
        setWeeklyBriefing(nextBriefing);
        const nextStr = JSON.stringify(nextBriefing);
        safeSetItem('wattson_saved_weekly_briefing', nextStr);
        if (currentUserRef.current) {
          syncToCloud({
            planContext: nextCtx || '',
            weeklyBriefingJson: nextStr
          });
        }
      }
      markPlanChangedForTelegram(`Removed second workout on ${dateStr}`);
      return;
    }
    handleApplyScheduleChange(`Make ${dateStr} a Rest Day`, undefined, 1, false);
  };

  const handleReplaceWorkout = (day: WeeklyBriefing['days'][0], date: Date) => {
    setReplaceTarget({ day, date });
  };

  const handleApplyScheduleChange = (
    newTweakDirective: string,
    updatedDays?: DayDurationItem[],
    weekIndex?: number,
    switchTab = true
  ) => {
    const today = getTodayDateString();
    const trimmedDirective = newTweakDirective.trim();

    // Never allow past-dated or completed-workout-logging directives to adapt today's or upcoming plan
    if (!updatedDays) {
      const isRecurringDirective = /\b(every|always|each|recurring)\b/i.test(trimmedDirective);
      const explicitDirIso = extractExplicitDate(trimmedDirective.toLowerCase(), today);
      if (!isRecurringDirective && explicitDirIso && explicitDirIso < today) {
        return;
      }
      const isPastWorkoutLogDirective =
        /\b(went to the gym|did a gym|completed a gym|logged|already went|earlier this week|last week|eerder deze week|vorige week|ging naar de sportschool|naar de sportschool geweest)\b/i.test(trimmedDirective) &&
        !/\b(today|tomorrow|tonight|this afternoon|this evening|vandaag|morgen|adapt|adjust|reschedule|change\s+today|update\s+today)\b/i.test(trimmedDirective);
      const isPastRelativeWithoutToday =
        /\b(yesterday|gisteren)\b/i.test(trimmedDirective) &&
        !/\b(today|tomorrow|vandaag|morgen|adapt|adjust|reschedule)\b/i.test(trimmedDirective);
      if (!isRecurringDirective && (isPastWorkoutLogDirective || isPastRelativeWithoutToday)) {
        return;
      }
    }

    const parsed = parsePlanDirectives(planContextRef.current);

    const newDir: PlanDirective = {
      id: `dir_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      text: trimmedDirective,
      requestedAt: today,
      createdAt: Date.now()
    };

    const isFullWeeklySchedule =
      newTweakDirective.toLowerCase().includes('weekly schedule') ||
      (updatedDays && updatedDays.length >= 7);
    const isSecondSessionReq = !isFullWeeklySchedule && isSecondSessionDirective(newTweakDirective);
    const newDirScheduleMap = isSecondSessionReq ? parseDetailedScheduleFromDirective(JSON.stringify([newDir])) : null;

    // Filter out previous weekly schedule directives (and older single-day availability overrides when replacing the full 7-day schedule)
    const filteredParsed = parsed.filter(d => {
      if (d.text.toLowerCase().includes('weekly schedule')) return false;
      if (isSecondSessionReq && isSecondSessionDirective(d.text)) {
        // Replace an earlier second-session directive only if it targets the exact same date
        if (newDirScheduleMap?.additionalByDate) {
          const oldMap = parseDetailedScheduleFromDirective(JSON.stringify([d]));
          const overlapsSameDate = Object.keys(newDirScheduleMap.additionalByDate).some(
            dt => Boolean(oldMap?.additionalByDate?.[dt])
          );
          if (overlapsSameDate) return false;
        }
        return true;
      }
      if (isFullWeeklySchedule && parseDetailedScheduleFromDirective(JSON.stringify([d]))) {
        // Keep directives that don't purely clash, or drop older single-day rest/duration tweaks superseded by full 7-day matrix
        return !/\b(today|tomorrow|mon|monday|tue|tuesday|wed|wednesday|thu|thursday|fri|friday|sat|saturday|sun|sunday|vandaag|morgen)\b/i.test(d.text);
      }
      return true;
    });
    const updatedDirectives = [...filteredParsed, newDir];
    const { active } = pruneExpiredDirectives(updatedDirectives, today);
    const newContext = serializePlanDirectives(active);

    setLastAppliedTweak(newTweakDirective.trim());
    setShowTweakSuccessNotice(false);
    planContextRef.current = newContext;
    setPlanContext(newContext);
    safeSetItem('wattson_plan_context', newContext);

    if (switchTab) {
      setActiveTab('rides');
    }

    // 1. Immediately adapt and harmonize weeklyBriefing & local saved availability (for both Modal AND Chat updates!)
    let harmonizedResult: WeeklyBriefing | null = null;
    if (updatedDays && updatedDays.length > 0) {
      const adapted = adaptBriefingWithSchedule(weeklyBriefingRef.current, updatedDays, ftp || 250, stats, activities, wellnessData);
      harmonizedResult = harmonizeBriefingWithAvailability(adapted, newContext, ftp || 250);

      // Persist last saved availability so when the screen is opened again, previous settings are remembered
      try {
        const totalMinutes = updatedDays.reduce((acc, d) => acc + d.durationMins, 0);
        const totalHours = (totalMinutes / 60).toFixed(1).replace('.0', '');
        const trainingDaysCount = updatedDays.filter(d => d.durationMins > 0).length;
        const restDaysCount = updatedDays.length - trainingDaysCount;
        const now = new Date();
        const record = {
          savedAt: now.toISOString(),
          formattedTime: now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
          totalMinutes,
          totalHours,
          trainingDaysCount,
          restDaysCount,
          directiveText: newTweakDirective.trim(),
          days: updatedDays.map(d => ({
            dayShort: d.dayShort,
            dayName: d.dayName,
            dateStr: d.dateStr,
            durationMins: d.durationMins,
            formattedDuration: formatDurationDisplay(d.durationMins)
          }))
        };
        safeSetItem(AVAILABILITY_STORAGE_KEY, JSON.stringify(record));
      } catch (err) {
        console.warn('Failed to save availability record in App.tsx', err);
      }
    } else {
      // Chat / text directive update: also immediately apply any day/availability rules & sync AVAILABILITY_STORAGE_KEY
      const detailed = parseDetailedScheduleFromDirective(newContext);
      const hasAdditionalRules = Boolean(
        detailed &&
        ((detailed.additionalByWeekday && Object.keys(detailed.additionalByWeekday).length > 0) ||
         (detailed.additionalByDate && Object.keys(detailed.additionalByDate).length > 0))
      );
      if (detailed && (Object.keys(detailed.byWeekday).length > 0 || Object.keys(detailed.byDate).length > 0 || hasAdditionalRules)) {
        if (!isSecondSessionReq && (Object.keys(detailed.byWeekday).length > 0 || Object.keys(detailed.byDate).length > 0)) {
          try {
            const now = new Date();
            const dayShortNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
            const dayFullNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
            const mergedDays: { dayShort: string; dayName: string; dateStr: string; durationMins: number; formattedDuration: string }[] = [];

            let existingSaved: any = null;
            try {
              const rawSaved = localStorage.getItem(AVAILABILITY_STORAGE_KEY);
              if (rawSaved) existingSaved = JSON.parse(rawSaved);
            } catch {}

            for (let i = 0; i < 7; i++) {
              const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
              const dateStr = toLocalDateStr(d);
              const dayShort = dayShortNames[d.getDay()];
              const dayName = dayFullNames[d.getDay()];
              const token = dayShort.toLowerCase();
              const rule = detailed.byDate[dateStr] || detailed.byWeekday[token];

              let mins = 60;
              if (rule) {
                const savedMatch = existingSaved?.days?.find((sd: any) => (sd.dayShort || '').toUpperCase() === dayShort);
                mins = rule.isRest
                  ? 0
                  : rule.preserveDuration
                  ? (savedMatch !== undefined ? savedMatch.durationMins : (rule.durationMins || 60))
                  : rule.durationMins;
              } else {
                const savedMatch = existingSaved?.days?.find((sd: any) => (sd.dayShort || '').toUpperCase() === dayShort);
                if (savedMatch !== undefined) {
                  mins = savedMatch.durationMins;
                }
              }
              mergedDays.push({
                dayShort,
                dayName,
                dateStr,
                durationMins: mins,
                formattedDuration: formatDurationDisplay(mins)
              });
            }

            const totalMinutes = mergedDays.reduce((acc, d) => acc + d.durationMins, 0);
            const totalHours = (totalMinutes / 60).toFixed(1).replace('.0', '');
            const trainingDaysCount = mergedDays.filter(d => d.durationMins > 0).length;
            const restDaysCount = mergedDays.length - trainingDaysCount;
            const parts = mergedDays.map(d => `${d.dayShort}: ${d.formattedDuration}`);
            const record = {
              savedAt: now.toISOString(),
              formattedTime: now.toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
              totalMinutes,
              totalHours,
              trainingDaysCount,
              restDaysCount,
              directiveText: newTweakDirective.toLowerCase().includes('weekly schedule')
                ? newTweakDirective.trim()
                : `Adjusted weekly schedule: ${parts.join(', ')} (Total: ${totalHours}h)`,
              days: mergedDays
            };
            safeSetItem(AVAILABILITY_STORAGE_KEY, JSON.stringify(record));
          } catch (err) {
            console.warn('Failed to update availability record from chat directive:', err);
          }
        }

        // Clear manualOverride on any day slot explicitly targeted by the newly issued directive so chat edits always take effect
        const newDirMap = parseDetailedScheduleFromDirective(JSON.stringify([newDir]));
        const briefingForHarmonize = weeklyBriefingRef.current && newDirMap
          ? {
              ...weeklyBriefingRef.current,
              days: (weeklyBriefingRef.current.days || []).map((d, idx) => {
                if (!d.manualOverride) return d;
                const parsedDate = parseBriefingDayDate(d.day, new Date());
                const dayIso = parsedDate ? toLocalDateStr(parsedDate) : '';
                const dayToken = normalizeWeekdayToken(d.day);
                if (isSecondSessionReq) {
                  if (!d.isAdditionalSession) return d;
                  const isTargetedSecond =
                    (dayIso && Boolean(newDirMap.additionalByDate?.[dayIso]?.length)) ||
                    (idx < 7 && dayToken && Boolean(newDirMap.additionalByWeekday?.[dayToken]?.length));
                  return isTargetedSecond ? { ...d, manualOverride: undefined } : d;
                }
                const targetedRule =
                  (dayIso ? newDirMap.byDate[dayIso] : undefined) ||
                  (idx < 7 && dayToken ? newDirMap.byWeekday[dayToken] : undefined);
                if (d.isAdditionalSession && !targetedRule?.isRest) return d;
                return targetedRule ? { ...d, manualOverride: undefined } : d;
              })
            }
          : weeklyBriefingRef.current;

        harmonizedResult = harmonizeBriefingWithAvailability(briefingForHarmonize, newContext, ftp || 250);
      }
    }

    if (harmonizedResult) {
      weeklyBriefingRef.current = harmonizedResult;
      setWeeklyBriefing(harmonizedResult);
      safeSetItem('wattson_saved_weekly_briefing', JSON.stringify(harmonizedResult));
    }

    // Compute directive schedule map once so we only invalidate/update Today's suggestion when today is actually targeted
    const newDirSchedule = parseDetailedScheduleFromDirective(JSON.stringify([newDir]));
    const todayToken = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date().getDay()];
    const hasExplicitOtherDateOnly = Boolean(
      newDirSchedule &&
      Object.keys(newDirSchedule.byDate).length > 0 &&
      !newDirSchedule.byDate[today] &&
      Object.keys(newDirSchedule.byWeekday).length === 0
    );
    const hasAdditionalOtherDateOnly = Boolean(
      isSecondSessionReq &&
      newDirSchedule?.additionalByDate &&
      Object.keys(newDirSchedule.additionalByDate).length > 0 &&
      !newDirSchedule.additionalByDate[today]
    );
    const targetsToday = Boolean(
      isFullWeeklySchedule ||
      (newDirSchedule && (
        Boolean(newDirSchedule.byDate[today]) ||
        (!hasExplicitOtherDateOnly && Boolean(newDirSchedule.byWeekday[todayToken])) ||
        Boolean(newDirSchedule.additionalByDate?.[today]?.length) ||
        (!hasAdditionalOtherDateOnly && Boolean(newDirSchedule.additionalByWeekday?.[todayToken]?.length))
      )) ||
      (!newDirSchedule && !hasExplicitOtherDateOnly)
    );

    // Only invalidate daily suggestion cache / update suggestion when Today is actually targeted
    if (targetsToday) {
      try {
        localStorage.removeItem('wattson_daily_cache');
        if (harmonizedResult && harmonizedResult.days.length > 0 && suggestion && suggestion.date === today) {
          const nowToday = new Date();
          const todayItems = harmonizedResult.days.filter(d => {
            const pd = parseBriefingDayDate(d.day, nowToday);
            return pd ? toLocalDateStr(pd) === today : false;
          });
          const todayAdapted =
            todayItems.find(d => d.isAdditionalSession) ||
            todayItems[0];
          if (todayAdapted) {
            const isRestToday = todayAdapted.intensity === 'Rest' || (todayAdapted.duration_target || 0) <= 0;
            const mappedIntensity: 'Low' | 'Moderate' | 'High' | 'Rest' = isRestToday
              ? 'Rest'
              : todayAdapted.intensity === 'Easy'
              ? 'Low'
              : todayAdapted.intensity === 'Hard'
              ? 'High'
              : 'Moderate';
            const updatedSuggestion: DailySuggestion = {
              ...suggestion,
              primary: {
                ...suggestion.primary,
                title: todayAdapted.focus,
                description: todayAdapted.why || suggestion.primary.description,
                intensity: mappedIntensity,
                duration_minutes: todayAdapted.duration_target || 0,
                type: isRestToday ? 'endurance' : (todayAdapted.workout_steps && todayAdapted.workout_steps.length > 3 ? 'intervals' : 'endurance'),
                tss: todayAdapted.load_target || 0,
                workout_steps: todayAdapted.workout_steps || []
              }
            };
            setSuggestion(updatedSuggestion);
            safeSetItem('wattson_daily_cache', JSON.stringify(updatedSuggestion));
          }
        }
      } catch {}
    }

    // Always sync planContext AND weeklyBriefingJson together atomically to avoid Firestore snapshot reverting planContext!
    if (currentUserRef.current) {
      syncToCloud({
        planContext: newContext,
        ...(harmonizedResult ? { weeklyBriefingJson: JSON.stringify(harmonizedResult) } : {})
      });
    }

    // 2. Skip redundant AI weekly rebuild when a single-day chat update was already resolved deterministically client-side
    const hasDeterministicDayRule = Boolean(
      newDirSchedule &&
      (Object.keys(newDirSchedule.byDate).length > 0 ||
       Object.keys(newDirSchedule.byWeekday).length > 0 ||
       (newDirSchedule.additionalByDate && Object.keys(newDirSchedule.additionalByDate).length > 0) ||
       (newDirSchedule.additionalByWeekday && Object.keys(newDirSchedule.additionalByWeekday).length > 0))
    );
    const isMultiWeekOrBroadChange = /\b(entire|whole|4\s*weeks?|all\s*weeks?|month|phase|base|build|peak|taper|polarized|pyramidal|norwegian|triathlon|methodology)\b/i.test(newTweakDirective);
    const hasExistingBriefing = Boolean(weeklyBriefingRef.current && Array.isArray(weeklyBriefingRef.current.days) && weeklyBriefingRef.current.days.length > 0);
    const resolvedDeterministicallyClientSide =
      !updatedDays &&
      hasExistingBriefing &&
      Boolean(harmonizedResult) &&
      (!weekIndex || weekIndex === 1) &&
      hasDeterministicDayRule &&
      !isMultiWeekOrBroadChange;

    if (resolvedDeterministicallyClientSide) {
      setShowTweakSuccessNotice(true);
      markPlanChangedForTelegram(trimmedDirective);
      return;
    }

    // Recalibrate in background when broader multi-day/methodology changes require AI recomposition
    fetchWeeklyBriefingData(
      newContext,
      true,
      undefined,
      undefined,
      weekIndex || 1,
      harmonizedResult || weeklyBriefingRef.current
    );
  };

  const handleAddTweakFromApp = (newTweakDirective: string, weekIndex?: number, switchTab = true) => {
    handleApplyScheduleChange(newTweakDirective, undefined, weekIndex, switchTab);
  };





  const formatWorkoutStepsForIntervals = useCallback((steps: any[] | undefined, fallbackText?: string) => {
    if (!steps || steps.length === 0) return fallbackText || '';
    const effOriginalFtp = weeklyBriefing?.ftp || 250;
    const effCurrentFtp = ftp || effOriginalFtp;
    const scalingRatio = effCurrentFtp / effOriginalFtp;

    return steps.map((s: any) => {
      const durMins = Number(s.duration || 0);
      const durStr = durMins < 1
        ? `${Math.max(1, Math.round(durMins * 60))}s`
        : `${Math.round(durMins)}m`;

      const scaledWatts = (typeof s.target_pct === 'number' && s.target_pct > 0)
        ? Math.round(s.target_pct * effCurrentFtp)
        : (typeof s.target_watts === 'number' && s.target_watts > 0 ? Math.round(s.target_watts * scalingRatio) : 0);

      // Strip embedded durations, wattages, and (% FTP) tokens so Intervals.icu parses clean single step lines
      let cleanTitle = (s.label || 'Step')
        .replace(/^\s*\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|min|m|seconds?|secs?|s)\b\s*/gi, '')
        .replace(/\(\s*\d+(?:\.\d+)?%\s*(?:FTP)?\s*\)/gi, '')
        .replace(/@?\s*\d+\s*(?:watts?|w)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!cleanTitle) cleanTitle = 'Step';

      const targetToken = scaledWatts > 0
        ? `${scaledWatts}w`
        : (typeof s.target_pct === 'number' && s.target_pct > 0 ? `${Math.round(s.target_pct * 100)}%` : '');

      return `- ${cleanTitle} ${durStr}${targetToken ? ` ${targetToken}` : ''}`;
    }).join('\n');
  }, [ftp, weeklyBriefing?.ftp]);

  const detectIntervalsWorkoutType = (titleOrFocus?: string): string => {
    const lower = (titleOrFocus || '').toLowerCase();
    if (/(?:\bgym\b|strength|weights?|weight\s*training|resistance|kettlebell|squat|krachttraining|kracht)/.test(lower)) return 'WeightTraining';
    if (/(?:mobility|core\s*(?:&|and)?\s*mobility|\bcore\b|yoga|pilates|stretch(?:ing)?|flexibility|stabiliteit|romp)/.test(lower)) return 'Yoga';
    if (lower.includes('run') || lower.includes('brick') || /\bjog\b/.test(lower)) return 'Run';
    if (lower.includes('swim') || lower.includes('pool')) return 'Swim';
    return 'Ride';
  };

  const hasIntervalsCalendarAccess = useCallback((targetCreds?: IntervalsCredentials | null): boolean => {
    const c = targetCreds ?? creds;
    if (!c || !c.apiKey) return false;
    if (c.provider === 'strava' && (!c.apiKey || c.apiKey === 'strava')) return false;
    return true;
  }, [creds]);

  const refreshIntervalsPlannedWorkouts = useCallback(async (overrideCreds?: IntervalsCredentials | null) => {
    const activeCreds = overrideCreds ?? creds;
    if (!hasIntervalsCalendarAccess(activeCreds) || !activeCreds) {
      setIntervalsPlannedWorkouts(null);
      return;
    }
    setIsRefreshingCalendarStatus(true);
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const end = new Date(today);
      end.setDate(today.getDate() + 28);
      const events = await fetchPlannedWorkoutsRange(toLocalDateStr(today), toLocalDateStr(end), activeCreds);
      lastPlannedEventsFetchRef.current = Date.now();
      setIntervalsPlannedWorkouts(events);
      safeSetItem('wattson_planned_events_cache', JSON.stringify(events));
    } catch (err) {
      console.warn('Could not refresh Intervals.icu planned workouts:', err);
    } finally {
      setIsRefreshingCalendarStatus(false);
    }
  }, [creds, hasIntervalsCalendarAccess]);

  const upsertIntervalsPlannedEvent = useCallback((uploadedEvent: PlannedWorkout) => {
    const dateStr = String(uploadedEvent.start_date_local || '').slice(0, 10);
    if (!dateStr) return;
    const targetSportGroup = getSportGroup(uploadedEvent.type);
    const pushingLower = (uploadedEvent.name || '').toLowerCase();
    const isPushingCommuteAm = pushingLower.includes('commute am') || pushingLower.includes('morning commute');
    const isPushingCommutePm = pushingLower.includes('commute pm') || pushingLower.includes('afternoon commute') || pushingLower.includes('evening commute');
    const pushingTimeMatch = String(uploadedEvent.start_date_local || '').match(/T(\d{2}):/);
    const pushingHour = pushingTimeMatch ? parseInt(pushingTimeMatch[1], 10) : 9;
    const isPushingSecond = isPushingCommutePm || pushingLower.includes('afternoon') || pushingLower.includes('evening') || pushingHour >= 14;

    setIntervalsPlannedWorkouts(prev => {
      const base = Array.isArray(prev) ? prev : [];
      const filtered = base.filter(e => {
        if (!e || e.category !== 'WORKOUT') return true;
        if (!String(e.start_date_local || '').startsWith(dateStr)) return true;
        if (e.paired_activity_id) return true;
        const eSportGroup = e.type ? getSportGroup(e.type) : targetSportGroup;
        if (eSportGroup !== targetSportGroup) return true;
        const eLower = (e.name || '').toLowerCase();
        if (isPushingCommuteAm && (eLower.includes('commute pm') || eLower.includes('afternoon') || eLower.includes('evening'))) return true;
        if (isPushingCommutePm && (eLower.includes('commute am') || eLower.includes('morning'))) return true;
        const eTimeMatch = String(e.start_date_local || '').match(/T(\d{2}):/);
        const eHour = eTimeMatch ? parseInt(eTimeMatch[1], 10) : 9;
        const isExistingSecond = eLower.includes('commute pm') || eLower.includes('afternoon') || eLower.includes('evening') || eHour >= 14;
        if (isPushingSecond !== isExistingSecond) return true;
        return false;
      });
      const next = [...filtered, uploadedEvent];
      safeSetItem('wattson_planned_events_cache', JSON.stringify(next));
      return next;
    });
  }, []);

  const removeIntervalsPlannedEvent = useCallback((eventId: string | number) => {
    const idStr = String(eventId);
    setIntervalsPlannedWorkouts(prev => {
      if (!Array.isArray(prev)) return prev;
      const next = prev.filter(e => String(e.id) !== idStr);
      safeSetItem('wattson_planned_events_cache', JSON.stringify(next));
      return next;
    });
  }, []);

  const getPlannedWorkoutSyncInfo = useCallback((
    workoutInput: {
      name?: string;
      focus?: string;
      durationMinutes?: number;
      intensity?: string;
      workoutSteps?: { duration?: number }[];
      isAdditionalSession?: boolean;
      sessionSlot?: 'am' | 'pm' | 'second';
    },
    date?: Date | string | null
  ): { status: PlannedWorkoutSyncStatus | null; matchedEvent?: PlannedWorkout } => {
    const intensityLower = (workoutInput.intensity || '').toLowerCase();
    const focusOrName = workoutInput.name || formatPlannedRideTitle(workoutInput.focus);
    const focusLower = (workoutInput.focus || focusOrName || '').toLowerCase();
    const isRest = intensityLower === 'rest' ||
                   (focusLower.includes('rest') && !focusLower.includes('spin') && !focusLower.includes('ride')) ||
                   (workoutInput.durationMinutes !== undefined && workoutInput.durationMinutes <= 0);
    if (isRest) return { status: null };
    if (!hasIntervalsCalendarAccess() || intervalsPlannedWorkouts === null || !date) {
      return { status: null };
    }

    const dateStr = typeof date === 'string' ? date.slice(0, 10) : toLocalDateStr(date);
    const plannedSportGroup = getSportGroup(detectIntervalsWorkoutType(workoutInput.focus || focusOrName));
    const pLower = focusOrName.toLowerCase();
    const isPlannedCommuteAm = pLower.includes('commute am') || pLower.includes('morning commute');
    const isPlannedCommutePm = pLower.includes('commute pm') || pLower.includes('afternoon commute') || pLower.includes('evening commute');
    const isPlannedSecond = Boolean(
      workoutInput.isAdditionalSession ||
      workoutInput.sessionSlot === 'second' ||
      workoutInput.sessionSlot === 'pm' ||
      isPlannedCommutePm
    );

    const sameSlotEvents = intervalsPlannedWorkouts.filter(e => {
      if (!e || e.category !== 'WORKOUT') return false;
      if (!e.start_date_local || !String(e.start_date_local).startsWith(dateStr)) return false;
      // Exclude events already paired to a completed activity (they belong to Session 1 / completed rides, never pending/2nd planned slots)
      if (e.paired_activity_id) return false;
      const eSportGroup = e.type ? getSportGroup(e.type) : plannedSportGroup;
      if (eSportGroup !== plannedSportGroup) return false;
      const eLower = (e.name || '').toLowerCase();
      if (isPlannedCommuteAm && (eLower.includes('commute pm') || eLower.includes('afternoon') || eLower.includes('evening'))) return false;
      if (isPlannedCommutePm && (eLower.includes('commute am') || eLower.includes('morning'))) return false;
      const eTimeMatch = String(e.start_date_local || '').match(/T(\d{2}):/);
      const eHour = eTimeMatch ? parseInt(eTimeMatch[1], 10) : 9;
      const isExistingSecond = eLower.includes('commute pm') || eLower.includes('afternoon') || eLower.includes('evening') || eHour >= 14;
      if (isPlannedSecond !== isExistingSecond) return false;
      return true;
    });

    if (sameSlotEvents.length === 0) {
      return { status: 'not_pushed' };
    }

    const norm = (s?: string) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const targetNormName = norm(focusOrName);
    const plannedSecs = Math.max(60, Math.round((workoutInput.durationMinutes || 60) * 60));
    const stepsTotalMins = Array.isArray(workoutInput.workoutSteps)
      ? workoutInput.workoutSteps.reduce((sum, st) => sum + (Number(st?.duration) || 0), 0)
      : 0;
    const expectedStepsSecs = stepsTotalMins > 0 ? Math.round(stepsTotalMins * 60) : 0;

    const exactMatch = sameSlotEvents.find(e => {
      if (norm(e.name) !== targetNormName) return false;
      const eventSecs = Number(e.moving_time) || 0;
      if (eventSecs <= 0) return true;
      if (Math.abs(eventSecs - plannedSecs) <= 300) return true;
      if (expectedStepsSecs > 0 && Math.abs(eventSecs - expectedStepsSecs) <= 300) return true;
      return false;
    });

    if (exactMatch) {
      return { status: 'pushed', matchedEvent: exactMatch };
    }

    return { status: 'outdated', matchedEvent: sameSlotEvents[0] };
  }, [hasIntervalsCalendarAccess, intervalsPlannedWorkouts]);

  const handleSyncToIntervalsFromApp = async (day: any, absoluteIndex: number, explicitDate?: Date | null) => {
    if (!creds) {
      setSyncErrorInApp('Connect your Intervals.icu account first to push workouts.');
      return;
    }
    if (creds.provider === 'strava' && (!creds.apiKey || creds.apiKey === 'strava')) {
      setSyncErrorInApp('Connect an Intervals.icu account in Profile settings to push workouts to your Intervals.icu calendar.');
      return;
    }

    const dayKey = `${day.day || 'day'}_${day.focus || ''}`;
    setSyncingDayInApp(dayKey);
    setSyncErrorInApp(null);
    setSyncSuccessInApp(null);

    try {
      const now = new Date();
      now.setHours(0, 0, 0, 0);
      const parsedDayDate = explicitDate || parseBriefingDayDate(day.day, now);
      let targetDate: Date;
      if (parsedDayDate) {
        targetDate = new Date(parsedDayDate);
      } else {
        targetDate = new Date(now);
        if (absoluteIndex >= 0) {
          targetDate.setDate(targetDate.getDate() + absoluteIndex);
        }
      }
      const dateStr = toLocalDateStr(targetDate);
      const focusLower = (day.focus || '').toLowerCase();
      const isSecondSlot = Boolean(day.isAdditionalSession || day.sessionSlot === 'second' || day.sessionSlot === 'pm');
      const startTime = isSecondSlot || focusLower.includes('commute pm') || focusLower.includes('evening')
        ? '17:00:00'
        : (focusLower.includes('commute am') || focusLower.includes('morning') ? '08:00:00' : '09:00:00');

      const workoutText = formatWorkoutStepsForIntervals(day.workout_steps, day.why);
      const workoutName = formatPlannedRideTitle(day.focus);
      const workoutType = detectIntervalsWorkoutType(day.focus);
      const movingTimeSecs = Math.max(60, Math.round((day.duration_target || 60) * 60));

      const uploaded = await uploadWorkout(creds, {
        name: workoutName,
        description: day.why || '',
        date: dateStr,
        start_time: startTime,
        type: workoutType,
        moving_time: movingTimeSecs,
        icu_training_load: day.load_target || 50,
        workout_text: workoutText,
        isSecondSession: Boolean(day.isAdditionalSession),
        sessionSlot: day.sessionSlot
      });

      upsertIntervalsPlannedEvent(
        uploaded && uploaded.start_date_local
          ? uploaded
          : {
              id: uploaded?.id ? String(uploaded.id) : `local-${Date.now()}`,
              name: workoutName,
              description: workoutText || day.why || '',
              category: 'WORKOUT',
              start_date_local: `${dateStr}T${startTime}`,
              type: workoutType,
              moving_time: movingTimeSecs,
              icu_training_load: day.load_target || 50
            }
      );
      if (creds.apiKey !== 'demo') {
        setTimeout(() => { refreshIntervalsPlannedWorkouts(creds); }, 400);
      }
      
      setSyncSuccessInApp(dayKey);
      setTimeout(() => setSyncSuccessInApp(null), 3500);
    } catch (err: any) {
      console.error("Sync failed:", err);
      setSyncErrorInApp(err?.message || "Failed to push workout to Intervals.icu calendar.");
    } finally {
      setSyncingDayInApp(null);
    }
  };

  const handleSyncCurrentWorkoutToIntervals = async () => {
    if (!currentWorkout) return;
    if (!creds) {
      setSyncErrorWorkout('Connect your Intervals.icu account first to push workouts.');
      return;
    }
    if (creds.provider === 'strava' && (!creds.apiKey || creds.apiKey === 'strava')) {
      setSyncErrorWorkout('Connect an Intervals.icu account in Profile settings to push workouts to your Intervals.icu calendar.');
      return;
    }

    setSyncingWorkout(true);
    setSyncErrorWorkout(null);
    setSyncSuccess(false);

    try {
      const targetDate = new Date();
      if (hasRideToday) {
        targetDate.setDate(targetDate.getDate() + 1);
      }
      const dateStr = suggestion?.date || toLocalDateStr(targetDate);
      const workoutText = formatWorkoutStepsForIntervals(currentWorkout.workout_steps, currentWorkout.description);
      const workoutType = detectIntervalsWorkoutType(currentWorkout.title);
      const movingTimeSecs = Math.max(60, Math.round((currentWorkout.duration_minutes || 60) * 60));

      const uploaded = await uploadWorkout(creds, {
        name: currentWorkout.title,
        description: currentWorkout.description || '',
        date: dateStr,
        type: workoutType,
        moving_time: movingTimeSecs,
        icu_training_load: currentWorkout.tss || 50,
        workout_text: workoutText
      });

      upsertIntervalsPlannedEvent(
        uploaded && uploaded.start_date_local
          ? uploaded
          : {
              id: uploaded?.id ? String(uploaded.id) : `local-${Date.now()}`,
              name: currentWorkout.title,
              description: workoutText || currentWorkout.description || '',
              category: 'WORKOUT',
              start_date_local: `${dateStr}T09:00:00`,
              type: workoutType,
              moving_time: movingTimeSecs,
              icu_training_load: currentWorkout.tss || 50
            }
      );
      if (creds.apiKey !== 'demo') {
        setTimeout(() => { refreshIntervalsPlannedWorkouts(creds); }, 400);
      }

      setSyncSuccess(true);
      setTimeout(() => setSyncSuccess(false), 3500);
    } catch (err: any) {
      console.error("Sync failed:", err);
      setSyncErrorWorkout(err?.message || "Failed to push workout to Intervals.icu calendar.");
    } finally {
      setSyncingWorkout(false);
    }
  };

  const handleRemoveFromIntervalsFromApp = async (day: any, eventId: string | number) => {
    if (!creds) {
      setSyncErrorInApp('Connect your Intervals.icu account first.');
      return;
    }
    if (creds.provider === 'strava' && (!creds.apiKey || creds.apiKey === 'strava')) {
      setSyncErrorInApp('Connect an Intervals.icu account in Profile settings to manage calendar workouts.');
      return;
    }

    const dayKey = `${day.day || 'day'}_${day.focus || ''}`;
    setRemovingDayInApp(dayKey);
    setSyncErrorInApp(null);
    setSyncSuccessInApp(null);

    try {
      await deletePlannedWorkout(creds, eventId);
      removeIntervalsPlannedEvent(eventId);
      if (creds.apiKey !== 'demo') {
        setTimeout(() => { refreshIntervalsPlannedWorkouts(creds); }, 400);
      }
    } catch (err: any) {
      console.error("Remove from Intervals failed:", err);
      setSyncErrorInApp(err?.message || "Failed to remove workout from Intervals.icu calendar.");
    } finally {
      setRemovingDayInApp(null);
    }
  };

  const handleRemoveCurrentWorkoutFromIntervals = async (eventId: string | number) => {
    if (!creds) {
      setSyncErrorWorkout('Connect your Intervals.icu account first.');
      return;
    }
    if (creds.provider === 'strava' && (!creds.apiKey || creds.apiKey === 'strava')) {
      setSyncErrorWorkout('Connect an Intervals.icu account in Profile settings to manage calendar workouts.');
      return;
    }

    setRemovingWorkout(true);
    setSyncErrorWorkout(null);
    setSyncSuccess(false);

    try {
      await deletePlannedWorkout(creds, eventId);
      removeIntervalsPlannedEvent(eventId);
      if (creds.apiKey !== 'demo') {
        setTimeout(() => { refreshIntervalsPlannedWorkouts(creds); }, 400);
      }
    } catch (err: any) {
      console.error("Remove from Intervals failed:", err);
      setSyncErrorWorkout(err?.message || "Failed to remove workout from Intervals.icu calendar.");
    } finally {
      setRemovingWorkout(false);
    }
  };

  const [showSuggestionDetail, setShowSuggestionDetail] = useState(false);
  const todayElementRef = useRef<HTMLDivElement>(null);
  const todayAndPastContainerRef = useRef<HTMLDivElement>(null);
  const [hidePlanHeader, setHidePlanHeader] = useState(false);
  
  const [userGoal, setUserGoal] = useState<string>(() => localStorage.getItem('wattson_goal') || 'Improve cycling performance');
  const [showGoalEditor, setShowGoalEditor] = useState(false);
  const [methodologyInfo, setMethodologyInfo] = useState<TrainingMethodology | null>(null);
  const [showChangelog, setShowChangelog] = useState(false);
  const hasCheckedUpdateRef = useRef(false);

  const dismissChangelog = () => {
    safeSetItem(LAST_SEEN_VERSION_KEY, APP_VERSION);
    setShowChangelog(false);
  };

  useEffect(() => {
    if (!creds || hasCheckedUpdateRef.current) return;
    if (loading && (!activities || activities.length === 0)) return;
    hasCheckedUpdateRef.current = true;
    try {
      const lastSeenVersion = localStorage.getItem(LAST_SEEN_VERSION_KEY);
      if (lastSeenVersion !== APP_VERSION) {
        setShowChangelog(true);
      }
    } catch {
      // Ignore storage access errors
    }
  }, [creds, loading, activities]);
  const [formKey, setFormKey] = useState(creds?.apiKey || '');
  const [formId, setFormId] = useState(creds?.athleteId || '');
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [expandedWeeks, setExpandedWeeks] = useState<Record<number, boolean>>({ 1: true });

  // Firebase Auth & Cloud Sync State
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);

  // Guards against race conditions and echoing between devices
  const isCloudProfileLoadedRef = useRef(false);
  const isApplyingRemoteSyncRef = useRef(false);

  // Live state refs for avoiding stale closures during cloud operations
  const currentUserRef = useRef<FirebaseUser | null>(null);
  currentUserRef.current = currentUser;
  const userGoalRef = useRef(userGoal);
  userGoalRef.current = userGoal;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  useEffect(() => {
    const key = getChatStorageKey(currentUser?.uid);
    safeSetItem(key, JSON.stringify(messages));
    if (!currentUser) {
      safeSetItem('wattson_chat_history', JSON.stringify(messages));
    }
    if (messages.length > 0) {
      hasGreetedRef.current = true;
    }
  }, [messages, currentUser]);
  const planContextRef = useRef(planContext);
  planContextRef.current = planContext;
  const trainingMethodologyRef = useRef(trainingMethodology);
  trainingMethodologyRef.current = trainingMethodology;
  const trainingModeRef = useRef(trainingMode);
  trainingModeRef.current = trainingMode;
  const supplementaryDisciplinesRef = useRef(supplementaryDisciplines);
  supplementaryDisciplinesRef.current = supplementaryDisciplines;
  const planModeRef = useRef(planMode);
  planModeRef.current = planMode;
  const ftpRef = useRef(ftp);
  ftpRef.current = ftp;
  const weeklyBriefingRef = useRef(weeklyBriefing);
  weeklyBriefingRef.current = weeklyBriefing;
  const generatedWeeksRef = useRef(generatedWeeks);
  generatedWeeksRef.current = generatedWeeks;
  const credsRef = useRef(creds);
  credsRef.current = creds;
  const activitiesRef = useRef(activities);
  activitiesRef.current = activities;

  const getNotifiedRidesStorageKey = (uid: string) => `wattson_tg_notified_rides_${uid}`;

  const readSeenRideIds = (uid: string): Set<string> | null => {
    try {
      const raw = localStorage.getItem(getNotifiedRidesStorageKey(uid));
      if (raw === null) return null;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return null;
      return new Set(parsed.filter((id): id is string => typeof id === 'string' && id.length > 0));
    } catch {
      return null;
    }
  };

  const writeSeenRideIds = (uid: string, ids: Set<string>) => {
    try {
      const trimmed = Array.from(ids).slice(-100);
      safeSetItem(getNotifiedRidesStorageKey(uid), JSON.stringify(trimmed));
    } catch {}
  };

  const pushRideFeedbackToTelegram = useCallback(async (
    activity: Activity,
    activeCreds: IntervalsCredentials,
    allActivities: Activity[]
  ) => {
    const uid = currentUserRef.current?.uid;
    if (!uid || !telegramLinkMetaRef.current?.chatId) return;
    if (!activity?.id) return;
    const actId = String(activity.id);
    if (telegramNotifiedRidesInFlightRef.current.has(actId)) return;
    telegramNotifiedRidesInFlightRef.current.add(actId);

    try {
      const dateStr = (activity.start_date_local || '').split('T')[0] || getTodayDateString();
      const isStravaActivity = activity.source === 'strava' || activeCreds.provider === 'strava';
      const initialIntervals = Array.isArray(activity.icu_intervals) ? activity.icu_intervals : [];

      let resolvedIntervals = initialIntervals;
      let nextCadence = activity.average_cadence;
      let nextMaxWatts = activity.max_watts;
      let nextAvgHr = activity.average_heartrate;
      let plannedWorkout: PlannedWorkout | null = null;

      if (!isStravaActivity && activeCreds.apiKey && activeCreds.apiKey !== 'demo') {
        const [detailsRes, plannedRes] = await Promise.allSettled([
          fetchActivityDetails(actId, activeCreds),
          fetchPlannedWorkout(dateStr, activeCreds)
        ]);
        if (detailsRes.status === 'fulfilled' && detailsRes.value) {
          const details = detailsRes.value;
          if (details.intervals && details.intervals.length > 0) {
            resolvedIntervals = details.intervals;
          }
          nextCadence = details.averageCadence ?? nextCadence;
          nextMaxWatts = details.maxWatts ?? nextMaxWatts;
          nextAvgHr = details.averageHeartrate ?? nextAvgHr;
        }
        if (plannedRes.status === 'fulfilled') {
          plannedWorkout = plannedRes.value;
        }
      }

      const effectiveActivity: Activity = {
        ...activity,
        average_cadence: nextCadence,
        max_watts: nextMaxWatts,
        average_heartrate: nextAvgHr,
        ...(resolvedIntervals.length > 0 ? { icu_intervals: resolvedIntervals } : {})
      };

      const feedback = await getRideFeedback(
        effectiveActivity,
        resolvedIntervals,
        plannedWorkout,
        userGoalRef.current,
        ftpRef.current || 250,
        allActivities,
        false
      );
      if (!feedback?.summary) return;

      const totalSeconds =
        effectiveActivity.moving_time ||
        effectiveActivity.elapsed_time ||
        (effectiveActivity as any).time ||
        (effectiveActivity as any).duration ||
        (effectiveActivity as any).icu_recording_time ||
        0;
      const hours = Math.floor(totalSeconds / 3600);
      const mins = Math.round((totalSeconds % 3600) / 60);
      const durationText = totalSeconds > 0 ? (hours > 0 ? `${hours}h ${mins}m` : `${mins}m`) : undefined;
      const displayDistance = effectiveActivity.distance || (effectiveActivity as any).icu_distance || 0;
      const distanceKm = displayDistance > 0 ? Math.round(displayDistance / 100) / 10 : undefined;
      const avgWatts = Math.round(effectiveActivity.average_watts ?? effectiveActivity.icu_average_watts ?? 0) || undefined;
      const npWatts = Math.round(
        effectiveActivity.weighted_average_watts ??
        effectiveActivity.icu_weighted_avg_watts ??
        effectiveActivity.icu_weighted_average_watts ??
        0
      ) || undefined;
      const avgHr = Math.round(effectiveActivity.average_heartrate ?? 0) || undefined;
      const tss = Math.round(
        effectiveActivity.icu_training_load ??
        effectiveActivity.icu_tss ??
        effectiveActivity.training_load ??
        (effectiveActivity as any).load ??
        (effectiveActivity as any).tss ??
        0
      ) || undefined;

      const rideFeedback: TelegramRideFeedbackPayload = {
        activityId: actId,
        name: effectiveActivity.name || effectiveActivity.type || 'Ride',
        dateStr,
        durationText,
        distanceKm,
        avgWatts,
        npWatts,
        avgHr,
        tss,
        summary: feedback.summary,
        goalContribution: feedback.goal_contribution,
        oneThingToImprove: feedback.one_thing_to_improve
      };

      await syncTelegramBridge({
        context: buildTelegramContextPayloadRef.current?.(),
        rideFeedback
      });
    } catch (err) {
      console.warn('[Telegram] Automatic ride feedback push failed:', err);
    } finally {
      telegramNotifiedRidesInFlightRef.current.delete(actId);
    }
  }, []);

  const syncToCloud = useCallback((updates: Partial<UserCloudProfile>) => {
    if (!currentUser) return;
    setCloudSyncStatus('syncing');
    saveUserCloudProfile(currentUser.uid, updates)
      .then(() => {
        setCloudSyncStatus('synced');
        setLastSyncedAt(new Date());
      })
      .catch((err) => {
        console.error("Failed to sync to Firestore:", err);
        setCloudSyncStatus('error');
      });
  }, [currentUser]);

  const handleAddWorkoutFromChat = useCallback(async (
    tagText: string
  ): Promise<{ syncedToIntervals: boolean; error?: string; activity?: Activity }> => {
    try {
      const dateMatch = tagText.match(/date:\s*["']?(\d{4}-\d{2}-\d{2})["']?/i);
      const durMatch = tagText.match(/duration(?:Mins)?:\s*(\d+)/i);
      const nameMatch = tagText.match(/name:\s*"([^"]+)"|name:\s*([^,]+)/i);
      const musclesMatch = tagText.match(/muscles?:\s*"([^"]+)"|muscles?:\s*([^,]+)/i);

      if (!dateMatch?.[1]) {
        console.warn('Skipping ADD_WORKOUT tag without a valid YYYY-MM-DD date:', tagText);
        return { syncedToIntervals: false, error: 'Missing valid YYYY-MM-DD date.' };
      }

      const dateStr = dateMatch[1].trim();
      const durationMins = durMatch ? Math.max(1, parseInt(durMatch[1], 10)) : 60;
      const muscles = musclesMatch ? (musclesMatch[1] || musclesMatch[2]).trim().replace(/^["']|["']$/g, '') : 'General';
      const name = nameMatch ? (nameMatch[1] || nameMatch[2]).trim().replace(/^["']|["']$/g, '') : `Gym Workout (${muscles})`;
      const estimatedLoad = Math.round(durationMins * 0.6);
      const tempId = `gym_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      const muscleSlug = muscles.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'general';
      const externalId = `wattson_gym_${dateStr}_${durationMins}_${muscleSlug}`;

      const newActivity: Activity = {
        id: tempId,
        name,
        type: 'WeightTraining',
        start_date_local: `${dateStr}T10:00:00`,
        distance: 0,
        moving_time: durationMins * 60,
        elapsed_time: durationMins * 60,
        total_elevation_gain: 0,
        training_load: estimatedLoad,
        icu_training_load: estimatedLoad,
        external_id: externalId
      };

      setActivities(prev => {
        const updated = [newActivity, ...(prev || [])].sort((a, b) =>
          (b.start_date_local || '').localeCompare(a.start_date_local || '')
        );
        try {
          safeSetItem('wattson_activities_cache', JSON.stringify(updated.slice(0, 100)));
        } catch {}
        return updated;
      });

      const activeCreds = credsRef.current;
      if (!activeCreds || !hasIntervalsCalendarAccess(activeCreds)) {
        return { syncedToIntervals: false, activity: newActivity };
      }

      try {
        const created = await createManualActivity(activeCreds, {
          name,
          type: 'WeightTraining',
          date: dateStr,
          start_time: '10:00:00',
          moving_time: durationMins * 60,
          elapsed_time: durationMins * 60,
          description: `Muscles trained: ${muscles}\nLogged via waTTson`,
          icu_training_load: estimatedLoad,
          external_id: externalId
        });

        const mergedActivity: Activity = {
          ...newActivity,
          ...created,
          id: created.id || tempId,
          name: created.name || name,
          type: created.type || 'WeightTraining',
          start_date_local: created.start_date_local || newActivity.start_date_local,
          moving_time: created.moving_time || newActivity.moving_time,
          elapsed_time: created.elapsed_time || newActivity.elapsed_time,
          training_load: created.training_load ?? created.icu_training_load ?? estimatedLoad,
          icu_training_load: created.icu_training_load ?? created.training_load ?? estimatedLoad
        };

        setActivities(prev => {
          const withoutTemp = (prev || []).filter(a => a.id !== tempId && a.id !== mergedActivity.id);
          const updated = [mergedActivity, ...withoutTemp].sort((a, b) =>
            (b.start_date_local || '').localeCompare(a.start_date_local || '')
          );
          try {
            safeSetItem('wattson_activities_cache', JSON.stringify(updated.slice(0, 100)));
          } catch {}
          return updated;
        });

        if (currentUserRef.current && telegramLinkMetaRef.current?.chatId && mergedActivity.id) {
          const uid = currentUserRef.current.uid;
          const seen = readSeenRideIds(uid) || new Set<string>();
          seen.add(String(mergedActivity.id));
          writeSeenRideIds(uid, seen);
          void pushRideFeedbackToTelegram(
            mergedActivity,
            activeCreds,
            [mergedActivity, ...(activitiesRef.current || []).filter(a => a.id !== mergedActivity.id)]
          );
        }

        return { syncedToIntervals: activeCreds.apiKey !== 'demo', activity: mergedActivity };
      } catch (pushErr: any) {
        console.error('Failed to push completed gym workout to Intervals.icu:', pushErr);
        return {
          syncedToIntervals: false,
          error: pushErr?.message || 'Could not reach Intervals.icu.',
          activity: newActivity
        };
      }
    } catch (e: any) {
      console.error('Failed to add workout from chat:', e);
      return { syncedToIntervals: false, error: e?.message || 'Unexpected error logging workout.' };
    }
  }, [hasIntervalsCalendarAccess, pushRideFeedbackToTelegram]);

  // Extract all existing local preferences to push to centrally stored user data
  const extractLocalPreferencesToPush = useCallback((targetUserId?: string): { updates: Partial<UserCloudProfile>; hasPreferences: boolean } => {
    const updates: Partial<UserCloudProfile> = {};

    // 1. Goal
    const storedGoal = localStorage.getItem('wattson_goal');
    if (storedGoal && storedGoal.trim()) {
      updates.userGoal = storedGoal.trim();
    } else if (userGoalRef.current && userGoalRef.current.trim() && userGoalRef.current !== 'Improve cycling performance') {
      updates.userGoal = userGoalRef.current.trim();
    }

    // 2. Training Methodology
    const storedMethodology = localStorage.getItem('wattson_training_methodology');
    if (storedMethodology && ['polarized', 'pyramidal', 'norwegian'].includes(storedMethodology)) {
      updates.trainingMethodology = storedMethodology as TrainingMethodology;
    } else if (trainingMethodologyRef.current && trainingMethodologyRef.current !== 'polarized') {
      updates.trainingMethodology = trainingMethodologyRef.current;
    }

    // 3. Training Mode & Supplementary Disciplines
    const storedMode = localStorage.getItem('wattson_training_mode');
    if (storedMode && ['cycling', 'triathlon', 'running'].includes(storedMode)) {
      updates.trainingMode = storedMode as TrainingMode;
    } else if (trainingModeRef.current && trainingModeRef.current !== 'cycling') {
      updates.trainingMode = trainingModeRef.current;
    }

    const storedSupp = localStorage.getItem('wattson_supplementary_disciplines');
    if (storedSupp) {
      try {
        const parsed = JSON.parse(storedSupp);
        if (Array.isArray(parsed)) {
          updates.supplementaryDisciplines = parsed as SupplementaryDiscipline[];
        }
      } catch {}
    } else if (supplementaryDisciplinesRef.current.length > 0) {
      updates.supplementaryDisciplines = supplementaryDisciplinesRef.current;
    }

    // 4. Plan Mode
    const storedPlanMode = localStorage.getItem('wattson_plan_mode');
    if (storedPlanMode && ['power', 'hr'].includes(storedPlanMode)) {
      updates.planMode = storedPlanMode as ('power' | 'hr');
    } else if (planModeRef.current && planModeRef.current !== 'power') {
      updates.planMode = planModeRef.current;
    }

    // 5. FTP
    const storedFtp = localStorage.getItem('wattson_ftp');
    if (storedFtp) {
      const f = parseInt(storedFtp, 10);
      if (!isNaN(f) && f > 0 && f <= 1000) {
        updates.ftp = f;
      }
    } else if (ftpRef.current && ftpRef.current > 0 && ftpRef.current <= 1000) {
      updates.ftp = ftpRef.current;
    }

    // 6. Plan Context / Directives
    const storedPlanContext = localStorage.getItem('wattson_plan_context');
    if (storedPlanContext !== null) {
      updates.planContext = storedPlanContext;
    } else if (planContextRef.current) {
      updates.planContext = planContextRef.current;
    }

    // 7. Chat History - scoped per user
    const userChatKey = getChatStorageKey(targetUserId);
    const storedChat = localStorage.getItem(userChatKey) || (targetUserId ? null : localStorage.getItem('wattson_chat_history'));
    if (storedChat) {
      try {
        const parsed = JSON.parse(storedChat);
        if (Array.isArray(parsed) && parsed.length > 0) {
          updates.chatHistoryJson = JSON.stringify(parsed.slice(-50));
        }
      } catch {}
    } else if (messagesRef.current.length > 0) {
      updates.chatHistoryJson = JSON.stringify(messagesRef.current.slice(-50));
    }

    // 8. Intervals.icu Credentials
    const activeCreds = credsRef.current;
    if (activeCreds?.apiKey && activeCreds.apiKey !== 'demo') {
      updates.intervalsApiKey = activeCreds.apiKey;
      updates.intervalsAthleteId = activeCreds.athleteId || '0';
    } else {
      const storedCreds = localStorage.getItem('wattson_creds');
      if (storedCreds) {
        try {
          const parsed = JSON.parse(storedCreds);
          if (parsed.apiKey && parsed.apiKey !== 'demo') {
            updates.intervalsApiKey = parsed.apiKey;
            updates.intervalsAthleteId = parsed.athleteId || '0';
          }
        } catch {}
      }
    }

    // 9. Weekly Briefing
    const storedBriefing = localStorage.getItem('wattson_saved_weekly_briefing');
    if (storedBriefing) {
      updates.weeklyBriefingJson = storedBriefing;
    } else if (weeklyBriefingRef.current) {
      updates.weeklyBriefingJson = JSON.stringify(weeklyBriefingRef.current);
    }

    // 10. Generated Weeks
    const storedWeeks = localStorage.getItem('wattson_saved_generated_weeks');
    if (storedWeeks) {
      try {
        const parsedWeeks = JSON.parse(storedWeeks);
        if (Array.isArray(parsedWeeks) && parsedWeeks.length > 0) {
          updates.generatedWeeksJson = storedWeeks;
        }
      } catch {}
    } else if (generatedWeeksRef.current.length > 0) {
      updates.generatedWeeksJson = JSON.stringify(generatedWeeksRef.current);
    }

    const hasPreferences = Object.keys(updates).length > 0;
    return { updates, hasPreferences };
  }, []);

  // Apply cloud data to local state with conflict/loop avoidance
  const applyCloudProfile = useCallback((profile: UserCloudProfile) => {
    isApplyingRemoteSyncRef.current = true;
    try {
      // 1. Goal sync across devices
      if (profile.userGoal && profile.userGoal !== userGoalRef.current) {
        setUserGoal(profile.userGoal);
        safeSetItem('wattson_goal', profile.userGoal);
      }

      // 2. Chat history sync across devices (skip while actively streaming a reply)
      if (!isChatLoadingRef.current && profile.chatHistoryJson !== undefined) {
        try {
          const parsedMessages = JSON.parse(profile.chatHistoryJson);
          if (Array.isArray(parsedMessages)) {
            const currentStr = JSON.stringify(messagesRef.current);
            if (currentStr !== profile.chatHistoryJson) {
              setMessages(parsedMessages);
              const activeUid = currentUserRef.current?.uid || profile.id;
              safeSetItem(getChatStorageKey(activeUid), profile.chatHistoryJson);
            }
          }
        } catch (e) {
          console.warn("Error parsing cloud chat history:", e);
        }
      }

      // 3. Training preferences & directives sync across devices
      if (profile.trainingMethodology && profile.trainingMethodology !== trainingMethodologyRef.current) {
        setTrainingMethodology(profile.trainingMethodology);
        safeSetItem('wattson_training_methodology', profile.trainingMethodology);
      }
      if (profile.trainingMode && profile.trainingMode !== trainingModeRef.current) {
        setTrainingMode(profile.trainingMode);
        safeSetItem('wattson_training_mode', profile.trainingMode);
      }
      if (Array.isArray(profile.supplementaryDisciplines)) {
        const nextStr = JSON.stringify(profile.supplementaryDisciplines);
        const curStr = JSON.stringify(supplementaryDisciplinesRef.current);
        if (nextStr !== curStr) {
          setSupplementaryDisciplines(profile.supplementaryDisciplines);
          safeSetItem('wattson_supplementary_disciplines', nextStr);
        }
      }
      if (profile.planMode && profile.planMode !== planModeRef.current) {
        setPlanMode(profile.planMode);
        safeSetItem('wattson_plan_mode', profile.planMode);
      }
      if (profile.ftp && profile.ftp !== ftpRef.current) {
        setFtp(profile.ftp);
        safeSetItem('wattson_ftp', profile.ftp.toString());
      }
      if (profile.planContext !== undefined && profile.planContext !== planContextRef.current) {
        planContextRef.current = profile.planContext || null;
        setPlanContext(profile.planContext || null);
        if (profile.planContext) {
          safeSetItem('wattson_plan_context', profile.planContext);
          try {
            const dirs = parsePlanDirectives(profile.planContext);
            const schedDir = [...dirs].reverse().find(d => d.text.toLowerCase().includes('weekly schedule'));
            if (schedDir) {
              const parsedRecord = parseScheduleDirective(schedDir.text, schedDir.requestedAt);
              if (parsedRecord) {
                safeSetItem(AVAILABILITY_STORAGE_KEY, JSON.stringify(parsedRecord));
              }
            }
          } catch {}
        } else {
          localStorage.removeItem('wattson_plan_context');
        }
      }

      // 4. Training plan & briefing sync
      if (profile.weeklyBriefingJson) {
        try {
          const parsed = JSON.parse(profile.weeklyBriefingJson);
          const effectiveMode = profile.trainingMode || trainingModeRef.current || 'cycling';
          const effectiveSupp = Array.isArray(profile.supplementaryDisciplines)
            ? profile.supplementaryDisciplines
            : supplementaryDisciplinesRef.current;
          const rawPlanContext = profile.planContext !== undefined ? profile.planContext : planContextRef.current;
          const effectivePlanContext = scrubDisallowedDirectives(rawPlanContext, effectiveMode, effectiveSupp);
          if (effectivePlanContext !== rawPlanContext) {
            planContextRef.current = effectivePlanContext;
            setPlanContext(effectivePlanContext);
            if (effectivePlanContext) safeSetItem('wattson_plan_context', effectivePlanContext);
            else localStorage.removeItem('wattson_plan_context');
          }
          const harmonized = harmonizeBriefingWithAvailability(
            normalizeBriefingDays(parsed, effectivePlanContext, effectiveMode, effectiveSupp, profile.trainingMethodology || trainingMethodologyRef.current),
            effectivePlanContext,
            profile.ftp || ftpRef.current || 250
          );
          const currentBriefingStr = weeklyBriefingRef.current ? JSON.stringify(weeklyBriefingRef.current) : '';
          const harmonizedStr = JSON.stringify(harmonized);
          if (currentBriefingStr !== harmonizedStr) {
            weeklyBriefingRef.current = harmonized;
            setWeeklyBriefing(harmonized);
            safeSetItem('wattson_saved_weekly_briefing', harmonizedStr);
          }
        } catch (e) {
          console.error("Error parsing cloud weekly briefing:", e);
        }
      }
      if (profile.generatedWeeksJson) {
        try {
          const parsedWeeks = JSON.parse(profile.generatedWeeksJson);
          const currentWeeksStr = JSON.stringify(generatedWeeksRef.current);
          if (currentWeeksStr !== profile.generatedWeeksJson) {
            setGeneratedWeeks(parsedWeeks);
            safeSetItem('wattson_saved_generated_weeks', profile.generatedWeeksJson);
          }
        } catch (e) {
          console.error("Error parsing cloud generated weeks:", e);
        }
      }

      // 5. Intervals credentials
      const currentLocalCreds = credsRef.current;
      if (profile.intervalsApiKey && (!currentLocalCreds || !currentLocalCreds.apiKey || currentLocalCreds.apiKey === 'demo')) {
        const restoredCreds = {
          apiKey: profile.intervalsApiKey,
          athleteId: profile.intervalsAthleteId || '0'
        };
        setCreds(restoredCreds);
        safeSetItem('wattson_creds', JSON.stringify(restoredCreds));
      }

      // 6. Telegram link metadata (non-secret)
      if (profile.telegramChatId) {
        setTelegramLinkMeta({
          chatId: profile.telegramChatId,
          username: profile.telegramUsername || undefined,
          firstName: profile.telegramFirstName || undefined,
          linkedAt: profile.telegramLinkedAt || new Date().toISOString()
        });
      } else {
        setTelegramLinkMeta(null);
      }
    } finally {
      setTimeout(() => {
        isApplyingRemoteSyncRef.current = false;
      }, 300);
    }
  }, []);

  // Subscribe to Firebase Auth and attach real-time multi-device cloud listener
  useEffect(() => {
    let unsubscribeSnapshot: (() => void) | null = null;

    const unsubscribeAuthHandler = subscribeAuth(async (user) => {
      setCurrentUser(user);
      currentUserRef.current = user;
      setIsAuthLoading(false);

      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
        unsubscribeSnapshot = null;
      }

      if (user) {
        try {
          setCloudSyncStatus('syncing');

          // Detect whether user is logging in (explicit button click, account change, or from logged-out)
          const isExplicitLogin = typeof window !== 'undefined' && sessionStorage.getItem('wattson_explicit_login') === 'true';
          if (isExplicitLogin && typeof window !== 'undefined') {
            sessionStorage.removeItem('wattson_explicit_login');
          }
          const lastAuthUserId = typeof window !== 'undefined' ? localStorage.getItem('wattson_auth_user_id') : null;
          const isUserLoggingIn = isExplicitLogin || !lastAuthUserId || lastAuthUserId !== user.uid;

          const { updates: localUpdates, hasPreferences } = extractLocalPreferencesToPush(user.uid);
          const profile = await fetchUserCloudProfile(user.uid);

          if (profile) {
            // If the user already has a saved chat history in Firestore (even '[]' if cleared!),
            // preserve the cloud chat history so guest or another user's chat does not overwrite it!
            if (profile.chatHistoryJson !== undefined) {
              delete localUpdates.chatHistoryJson;
            }

            if (isUserLoggingIn && Object.keys(localUpdates).length > 0) {
              // When local preferences exist and a user logs in, push local preferences towards centrally stored user data in Firebase
              console.log("[Firebase] User logged in with local preferences. Pushing to centrally stored cloud profile:", Object.keys(localUpdates));
              await saveUserCloudProfile(user.uid, localUpdates);

              // Merge: Local preferences overwrite cloud values, while preserving any cloud fields not defined locally
              const mergedProfile: UserCloudProfile = {
                ...profile,
                ...localUpdates,
                displayName: user.displayName || profile.displayName || '',
                photoURL: user.photoURL || profile.photoURL || ''
              };
              applyCloudProfile(mergedProfile);
            } else {
              // Standard session resumption or device without local preferences: apply central cloud data
              applyCloudProfile(profile);
            }
            safeSetItem('wattson_auth_user_id', user.uid);
            isCloudProfileLoadedRef.current = true;
            setCloudSyncStatus('synced');
            setLastSyncedAt(new Date());
          } else {
            // First time user: initialize cloud profile with local preferences
            isCloudProfileLoadedRef.current = true;
            const initialProfile: Partial<UserCloudProfile> = {
              displayName: user.displayName || '',
              photoURL: user.photoURL || '',
              userGoal: localUpdates.userGoal || userGoalRef.current,
              chatHistoryJson: localUpdates.chatHistoryJson ?? (messagesRef.current.length > 0 ? JSON.stringify(messagesRef.current.slice(-50)) : undefined),
              trainingMethodology: localUpdates.trainingMethodology || trainingMethodologyRef.current,
              trainingMode: localUpdates.trainingMode || trainingModeRef.current,
              supplementaryDisciplines: localUpdates.supplementaryDisciplines ?? supplementaryDisciplinesRef.current,
              planMode: localUpdates.planMode || planModeRef.current,
              ftp: localUpdates.ftp ?? (ftpRef.current || undefined),
              planContext: localUpdates.planContext ?? (planContextRef.current || undefined),
              intervalsApiKey: localUpdates.intervalsApiKey ?? (credsRef.current?.apiKey && credsRef.current.apiKey !== 'demo' ? credsRef.current.apiKey : undefined),
              intervalsAthleteId: localUpdates.intervalsAthleteId ?? credsRef.current?.athleteId,
              weeklyBriefingJson: localUpdates.weeklyBriefingJson ?? (weeklyBriefingRef.current ? JSON.stringify(weeklyBriefingRef.current) : undefined),
              generatedWeeksJson: localUpdates.generatedWeeksJson ?? (generatedWeeksRef.current.length > 0 ? JSON.stringify(generatedWeeksRef.current) : undefined),
              createdAt: new Date().toISOString()
            };
            await saveUserCloudProfile(user.uid, initialProfile);
            safeSetItem('wattson_auth_user_id', user.uid);
            setCloudSyncStatus('synced');
            setLastSyncedAt(new Date());
          }

          // Real-time listener: sync changes across open devices instantly
          unsubscribeSnapshot = subscribeUserCloudProfile(user.uid, (remoteProfile) => {
            if (remoteProfile && isCloudProfileLoadedRef.current) {
              applyCloudProfile(remoteProfile);
              setCloudSyncStatus('synced');
              setLastSyncedAt(new Date());
            }
          });
        } catch (err) {
          console.error("Error syncing profile with cloud:", err);
          setCloudSyncStatus('error');
        }
      } else {
        isCloudProfileLoadedRef.current = false;
        if (typeof window !== 'undefined') {
          localStorage.removeItem('wattson_auth_user_id');
        }
        setCloudSyncStatus('idle');
        // When logged out, load the guest chat history (preserving the user's history in user storage & cloud!)
        try {
          const guestChat = localStorage.getItem('wattson_chat_history_guest') || localStorage.getItem('wattson_chat_history');
          if (guestChat) {
            const parsed = JSON.parse(guestChat);
            if (Array.isArray(parsed)) {
              setMessages(parsed);
            } else {
              setMessages([]);
            }
          } else {
            setMessages([]);
          }
        } catch {
          setMessages([]);
        }
      }
    });

    return () => {
      unsubscribeAuthHandler();
      if (unsubscribeSnapshot) {
        unsubscribeSnapshot();
      }
    };
  }, [applyCloudProfile, extractLocalPreferencesToPush]);

  // Sync Goal & Training Preferences to Firestore (debounced)
  useEffect(() => {
    if (!currentUser || !isCloudProfileLoadedRef.current || isApplyingRemoteSyncRef.current) return;
    const timeout = setTimeout(() => {
      syncToCloud({
        userGoal,
        trainingMethodology,
        trainingMode,
        supplementaryDisciplines,
        planMode,
        ftp: ftp || undefined,
        planContext: planContext || ''
      });
    }, 1200);
    return () => clearTimeout(timeout);
  }, [userGoal, trainingMethodology, trainingMode, supplementaryDisciplines, planMode, ftp, planContext, currentUser, syncToCloud]);

  // Sync Chat History to Firestore (debounced)
  useEffect(() => {
    if (!currentUser || !isCloudProfileLoadedRef.current || isApplyingRemoteSyncRef.current) return;
    const timeout = setTimeout(() => {
      syncToCloud({
        chatHistoryJson: JSON.stringify(messages.slice(-50))
      });
    }, 1200);
    return () => clearTimeout(timeout);
  }, [messages, currentUser, syncToCloud]);

  // Initialize Notification Scheduler
  useEffect(() => {
    initNotificationScheduler(() => {
      const cur = suggestion ? (showAlternative ? suggestion.alternative : suggestion.primary) : null;
      if (!cur) return null;
      return {
        title: cur.title,
        description: cur.description,
        duration: cur.duration_minutes,
        intensity: cur.intensity
      };
    });
  }, [suggestion, showAlternative]);

  const handleToggleNotifications = async (enabled: boolean) => {
    if (enabled) {
      const granted = await requestNotificationPermission();
      if (!granted) {
        alert('Notification permission was denied or not supported in this browser.');
        return;
      }
    }
    const updated = { ...notifSettings, enabled };
    setNotifSettings(updated);
    saveNotificationSettings(updated);
  };

  const handleTimeChange = (scheduledTime: string) => {
    const updated = { ...notifSettings, scheduledTime };
    setNotifSettings(updated);
    saveNotificationSettings(updated);
  };

  // Sync training plan changes to Firestore (include planContext so remote snapshots never revert directives)
  useEffect(() => {
    if (!currentUser || !isCloudProfileLoadedRef.current || isApplyingRemoteSyncRef.current) return;
    if (weeklyBriefing) {
      syncToCloud({
        planContext: planContextRef.current || '',
        weeklyBriefingJson: JSON.stringify(weeklyBriefing),
        generatedWeeksJson: JSON.stringify(generatedWeeks)
      });
    }
  }, [weeklyBriefing, generatedWeeks, currentUser, syncToCloud]);

  // Startup changelog popup removed per user preference


  useEffect(() => {
    const nonKeyboardInputTypes = new Set([
      'button', 'checkbox', 'color', 'file', 'hidden',
      'image', 'radio', 'range', 'reset', 'submit'
    ]);

    const isKeyboardInput = (el: EventTarget | Element | null): boolean => {
      if (!el || !(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      if (el.tagName === 'TEXTAREA') {
        const textarea = el as HTMLTextAreaElement;
        return !textarea.readOnly && !textarea.disabled;
      }
      if (el.tagName === 'INPUT') {
        const input = el as HTMLInputElement;
        if (input.readOnly || input.disabled) return false;
        return !nonKeyboardInputTypes.has((input.type || 'text').toLowerCase());
      }
      return false;
    };

    const vv = window.visualViewport;
    let baselineWidth = window.innerWidth;
    let baselineHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
    let didShrinkWhileFocused = false;
    let focusOutTimer: ReturnType<typeof setTimeout> | null = null;

    const clearFocusOutTimer = () => {
      if (focusOutTimer !== null) {
        clearTimeout(focusOutTimer);
        focusOutTimer = null;
      }
    };

    const isViewportShrunk = () => {
      if (!vv) return false;
      const diffFromInner = window.innerHeight - vv.height;
      const diffFromBaseline = baselineHeight - vv.height;
      return diffFromInner > 120 || diffFromBaseline > 140;
    };

    const syncBaseline = () => {
      const currentHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
      if (Math.abs(window.innerWidth - baselineWidth) > 50) {
        baselineWidth = window.innerWidth;
        baselineHeight = currentHeight;
        didShrinkWhileFocused = false;
      } else if (currentHeight > baselineHeight) {
        baselineHeight = currentHeight;
      }
    };

    const handleFocusIn = (e: FocusEvent) => {
      if (isKeyboardInput(e.target)) {
        clearFocusOutTimer();
        didShrinkWhileFocused = isViewportShrunk();
        setIsKeyboardOpen(true);
      }
    };

    const handleFocusOut = () => {
      clearFocusOutTimer();
      focusOutTimer = setTimeout(() => {
        focusOutTimer = null;
        if (!isKeyboardInput(document.activeElement) && !isViewportShrunk()) {
          didShrinkWhileFocused = false;
          setIsKeyboardOpen(false);
        }
      }, 150);
    };

    const handleViewportResize = () => {
      syncBaseline();
      const shrunk = isViewportShrunk();
      const focused = isKeyboardInput(document.activeElement);

      if (shrunk) {
        if (focused) {
          didShrinkWhileFocused = true;
        }
        setIsKeyboardOpen(true);
      } else if (!focused) {
        didShrinkWhileFocused = false;
        setIsKeyboardOpen(false);
      } else if (didShrinkWhileFocused && vv && baselineHeight - vv.height < 80) {
        // Keyboard was explicitly dismissed (e.g. Android back button) while input remained focused
        didShrinkWhileFocused = false;
        setIsKeyboardOpen(false);
      }
    };

    const handleOrientationChange = () => {
      setTimeout(() => {
        baselineWidth = window.innerWidth;
        baselineHeight = Math.max(window.innerHeight, vv ? vv.height : 0);
        if (!isKeyboardInput(document.activeElement) && !isViewportShrunk()) {
          didShrinkWhileFocused = false;
          setIsKeyboardOpen(false);
        }
      }, 250);
    };

    if (isKeyboardInput(document.activeElement) || isViewportShrunk()) {
      setIsKeyboardOpen(true);
    }

    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);
    window.addEventListener('orientationchange', handleOrientationChange);

    if (vv) {
      vv.addEventListener('resize', handleViewportResize);
    }

    return () => {
      clearFocusOutTimer();
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('orientationchange', handleOrientationChange);
      if (vv) {
        vv.removeEventListener('resize', handleViewportResize);
      }
    };
  }, []);

  // Ensure the navigation bar reappears reliably when leaving settings sub-views (e.g. Telegram settings)
  useEffect(() => {
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
      active.blur();
    }
    setIsKeyboardOpen(false);
    const resetTimer = setTimeout(() => {
      const stillFocused = document.activeElement;
      if (!stillFocused || (stillFocused.tagName !== 'INPUT' && stillFocused.tagName !== 'TEXTAREA')) {
        setIsKeyboardOpen(false);
      }
    }, 150);
    return () => clearTimeout(resetTimer);
  }, [activeTab, settingsView]);

  const loadData = async (credentials: IntervalsCredentials, isInitial = false, forceFull = false) => {
    if (loading || isSyncing) return;
    if (isInitial) setLoading(true);
    else setIsSyncing(true);
    setSyncError(null);
    
    // Retain weekly briefing across syncs so plans stay consistent

    try {
      let activeCreds = { ...credentials };
      
      // If athleteId is '0' or missing, resolve it first before launching parallel fetches
      if (activeCreds.apiKey !== 'demo' && (!activeCreds.athleteId || activeCreds.athleteId === '0')) {
        const realId = await fetchAthleteId(activeCreds.apiKey);
        activeCreds.athleteId = realId;
      }

      const athleteCacheKey = buildAthleteCacheKey(activeCreds.athleteId, activeCreds.apiKey);
      const cachedHistory = activeCreds.apiKey !== 'demo'
        ? await loadCachedAthleteHistory(athleteCacheKey)
        : null;

      // Hydrate full multi-year history from IndexedDB immediately if localStorage only had 100 recent rides
      if (cachedHistory && cachedHistory.activities.length > (activities?.length || 0)) {
        setActivities(cachedHistory.activities);
        if (cachedHistory.wellness.length > wellnessData.length) {
          setWellnessData(cachedHistory.wellness);
        }
      }

      const FULL_RESYNC_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
      const needsFullSync = forceFull ||
        !cachedHistory ||
        cachedHistory.activities.length === 0 ||
        (Date.now() - cachedHistory.lastFullSyncAt > FULL_RESYNC_INTERVAL_MS);

      const profilePromise = activeCreds.apiKey === 'demo'
        ? Promise.resolve({ id: '0', icu_ftp: 250 })
        : fetchAthleteProfile(activeCreds);

      const activitiesPromise = fetchActivities(activeCreds, 3650, {
        cachedActivities: cachedHistory?.activities,
        forceFull: needsFullSync
      });

      const wellnessPromise = fetchWellness(activeCreds, 3650, {
        cachedWellness: cachedHistory?.wellness,
        forceFull: needsFullSync
      });

      const curvesPromise = getAnnualPowerCurves(activeCreds, 6);

      const [profileRes, activitiesRes, wellnessRes, curvesRes] = await Promise.allSettled([
        profilePromise,
        activitiesPromise,
        wellnessPromise,
        curvesPromise
      ]);

      const profile: any = profileRes.status === 'fulfilled' ? profileRes.value : null;
      if (profileRes.status === 'rejected') {
        console.warn("Could not fetch athlete profile:", profileRes.reason);
      }

      if (profile?.icu_ftp) {
        setFtp(profile.icu_ftp);
        safeSetItem('wattson_ftp', profile.icu_ftp.toString());
      }

      let fetchedActivities: Activity[] = [];
      if (activitiesRes.status === 'fulfilled') {
        fetchedActivities = activitiesRes.value;
      } else {
        console.warn("Activities sync incomplete or failed, checking cache:", activitiesRes.reason);
        if (cachedHistory?.activities && cachedHistory.activities.length > 0) {
          fetchedActivities = cachedHistory.activities;
        } else if (activities && activities.length > 0) {
          fetchedActivities = activities;
        } else {
          throw activitiesRes.reason;
        }
      }

      let fetchedWellness: Wellness[] = [];
      if (wellnessRes.status === 'fulfilled') {
        fetchedWellness = wellnessRes.value;
      } else {
        console.warn("Wellness fetch failed, using cache:", wellnessRes.reason);
        fetchedWellness = cachedHistory?.wellness || wellnessData || [];
      }

      let curves: any[] = [];
      if (curvesRes.status === 'fulfilled') {
        curves = curvesRes.value;
      } else {
        console.warn("Power curve fetch failed, using cache:", curvesRes.reason);
        curves = powerCurves || [];
      }
      
      console.log("Fetched activities sample:", fetchedActivities?.length > 0 ? fetchedActivities[0] : "empty");
      setActivities(fetchedActivities || []);
      setWellnessData(fetchedWellness || []);
      setPowerCurves(curves || []);

      // Detect newly uploaded rides (seeded quietly on first load so historical rides never spam Telegram)
      if (activeCreds.apiKey !== 'demo' && fetchedActivities && fetchedActivities.length > 0 && currentUserRef.current) {
        const uid = currentUserRef.current.uid;
        const existingSeen = readSeenRideIds(uid);
        if (existingSeen === null) {
          const baseline = new Set<string>(
            fetchedActivities
              .map(a => (a?.id ? String(a.id) : ''))
              .filter(Boolean)
              .slice(0, 100)
          );
          writeSeenRideIds(uid, baseline);
        } else {
          const nowMs = Date.now();
          const maxAgeMs = 48 * 60 * 60 * 1000;
          const newlyUploaded = fetchedActivities
            .filter(a => {
              if (!a?.id) return false;
              const idStr = String(a.id);
              if (existingSeen.has(idStr)) return false;
              if (!a.start_date_local) return false;
              const actMs = new Date(a.start_date_local).getTime();
              if (!Number.isFinite(actMs)) return false;
              return nowMs - actMs <= maxAgeMs && actMs <= nowMs + 6 * 60 * 60 * 1000;
            })
            .sort((a, b) => (b.start_date_local || '').localeCompare(a.start_date_local || ''));

          if (newlyUploaded.length > 0) {
            for (const act of newlyUploaded) {
              existingSeen.add(String(act.id));
            }
            writeSeenRideIds(uid, existingSeen);

            if (telegramLinkMetaRef.current?.chatId) {
              for (const act of newlyUploaded.slice(0, 2)) {
                void pushRideFeedbackToTelegram(act, activeCreds, fetchedActivities);
              }
            }
          }
        }
      }

      if (activeCreds.apiKey !== 'demo' && fetchedActivities.length > 0) {
        saveCachedAthleteHistory({
          athleteKey: athleteCacheKey,
          activities: fetchedActivities,
          wellness: fetchedWellness,
          lastFullSyncAt: needsFullSync ? Date.now() : (cachedHistory?.lastFullSyncAt || Date.now()),
          updatedAt: Date.now()
        });
      }

      // 5. Fetch upcoming planned calendar events from Intervals.icu (non-blocking)
      if (hasIntervalsCalendarAccess(activeCreds)) {
        refreshIntervalsPlannedWorkouts(activeCreds);
      } else {
        setIntervalsPlannedWorkouts(null);
      }
      
      // Limit cache to avoid QuotaExceededError (5MB limit)
      // Save compact representation of recent activities to disk while keeping full history in memory
      const activitiesToCache = (fetchedActivities || []).slice(0, 100).map(a => ({
        id: a.id,
        name: a.name,
        type: a.type,
        start_date_local: a.start_date_local,
        distance: a.distance,
        moving_time: a.moving_time,
        elapsed_time: a.elapsed_time,
        total_elevation_gain: a.total_elevation_gain,
        icu_training_load: a.icu_training_load,
        icu_tss: a.icu_tss,
        average_watts: a.average_watts,
        icu_average_watts: a.icu_average_watts,
        weighted_average_watts: a.weighted_average_watts ?? a.icu_weighted_avg_watts ?? a.icu_weighted_average_watts,
        icu_weighted_average_watts: a.icu_weighted_average_watts ?? a.icu_weighted_avg_watts ?? a.weighted_average_watts,
        icu_weighted_avg_watts: a.icu_weighted_avg_watts ?? a.icu_weighted_average_watts ?? a.weighted_average_watts,
        average_heartrate: a.average_heartrate,
        max_heartrate: a.max_heartrate,
        average_cadence: a.average_cadence,
        max_watts: a.max_watts,
        training_load: a.training_load,
        source: a.source,
        has_power: a.has_power,
        has_heartrate: a.has_heartrate,
        icu_intensity: a.icu_intensity,
        icu_variability_index: a.icu_variability_index,
        icu_efficiency_factor: a.icu_efficiency_factor,
        icu_eftp: a.icu_eftp,
        icu_zone_times: a.icu_zone_times,
        icu_hr_zone_times: a.icu_hr_zone_times,
        icu_intervals: a.icu_intervals,
        icu_groups: a.icu_groups,
        average_speed: (a as any).average_speed,
        icu_distance: (a as any).icu_distance,
        icu_recording_time: (a as any).icu_recording_time
      }));
      const wellnessToCache = (fetchedWellness || []).slice(-365);

      safeSetItem('wattson_activities_cache', JSON.stringify(activitiesToCache));
      safeSetItem('wattson_wellness_cache', JSON.stringify(wellnessToCache));
      safeSetItem('wattson_power_curves', JSON.stringify(curves || []));
      
      const credsChanged = !creds || 
                           activeCreds.apiKey !== creds.apiKey || 
                           activeCreds.athleteId !== creds.athleteId;
      
      if (credsChanged) {
        setCreds(activeCreds);
        safeSetItem('wattson_creds', JSON.stringify(activeCreds));
      }

      if (currentUser && activeCreds.apiKey && activeCreds.apiKey !== 'demo') {
        syncToCloud({
          intervalsApiKey: activeCreds.apiKey,
          intervalsAthleteId: activeCreds.athleteId
        });
      }

      // If initial load and we have history, greet the user ONLY if not previously cleared
      const activeUid = currentUserRef.current?.uid;
      const wasCleared = typeof window !== 'undefined' && localStorage.getItem(getChatClearedKey(activeUid));

      if (!isAuthLoading && !hasGreetedRef.current && !wasCleared && isInitial && fetchedActivities && fetchedActivities.length > 0 && messages.length === 0) {
        hasGreetedRef.current = true;
        const sorted = [...fetchedActivities].sort((a,b) => a.start_date_local.localeCompare(b.start_date_local));
        const oldestRide = sorted[0];
        const oldestDateStr = new Date(oldestRide.start_date_local).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
        
        let introMsg = `Connection established. I've analyzed your full history of **${fetchedActivities.length} activities** extending back to **${oldestDateStr}**.\n\nI'm ready to provide coaching based on your long-term evolution. What's on your mind today?`;
        
        if (planContext) {
          const textList = getDirectivesTextList(parsePlanDirectives(planContext));
          if (textList.length > 0) {
            introMsg += `\n\n*Applied context: ${textList.join(' ; ')}*`;
          }
        }
        
        const initialMsgs: ChatMessage[] = [{ role: 'model', text: introMsg, timestamp: Date.now() }];
        setMessages(initialMsgs);
        safeSetItem(getChatStorageKey(activeUid), JSON.stringify(initialMsgs));
      }
    } catch (err: any) {
      console.error("Sync error:", err);
      setSyncError(err.message || "Failed to connect to Intervals.icu");
      // Ensure we don't stay in a null state if it fails, so we don't loop
      if (activities === null) setActivities([]);
    } finally {
      setLoading(false);
      setIsSyncing(false);
    }
  };

  const hasInitiallySynced = useRef(false);
  useEffect(() => {
    if (creds && !hasInitiallySynced.current && !syncError && !loading) {
      hasInitiallySynced.current = true;
      loadData(creds, activities === null);
    }
  }, [creds, activities, syncError, loading]);

  useEffect(() => {
    if (!creds || !hasIntervalsCalendarAccess(creds)) return;
    if (activeTab !== 'dashboard' && activeTab !== 'rides') return;
    const now = Date.now();
    if (intervalsPlannedWorkouts === null || now - lastPlannedEventsFetchRef.current > 60000) {
      refreshIntervalsPlannedWorkouts(creds);
    }
  }, [activeTab, creds, hasIntervalsCalendarAccess, intervalsPlannedWorkouts, refreshIntervalsPlannedWorkouts]);

  useEffect(() => {
    if (!activities || activities.length === 0) return;
    
    const today = new Date();
    const todayStr = toLocalDateStr(today);
    const tomorrow = new Date();
    tomorrow.setDate(today.getDate() + 1);
    const tomorrowStr = toLocalDateStr(tomorrow);
    
    const targetStr = hasRideToday ? tomorrowStr : todayStr;
    const shouldFetch = !loadingSuggestion && 
                        (!suggestion || suggestion.date !== targetStr || (suggestion.primary?.intensity !== 'Rest' && !suggestion.primary?.workout_steps));

    if (shouldFetch) {
      const fetchNewSuggestion = async () => {
        setLoadingSuggestion(true);
        try {
          const data = await getDailySuggestion(activities!, userGoal, hasRideToday, ftp || undefined, trainingMethodology, trainingMode, supplementaryDisciplines);
          setSuggestion(data);
          safeSetItem('wattson_daily_cache', JSON.stringify(data));
        } catch (err) {
          console.error("Suggestion failed:", err);
        } finally {
          setLoadingSuggestion(false);
        }
      };
      fetchNewSuggestion();
    }
  }, [activities, userGoal, hasRideToday, trainingMethodology, trainingMode, supplementaryDisciplines, currentDateKey]);

  const fetchWeeklyBriefingData = useCallback(async (
    customPlanContext?: string,
    force = false,
    mode?: 'power' | 'hr',
    trainingModeArg?: TrainingMode,
    weekIndex?: number,
    overrideExistingBriefing?: WeeklyBriefing | null,
    overrideMethodology?: TrainingMethodology
  ) => {
    if (!activities || activities.length === 0) return;
    
    if (weekIndex) {
      setLoadingWeeks(prev => ({ ...prev, [weekIndex]: true }));
      setReworkingWeeks(prev => [...prev, weekIndex]);
    } else {
      setLoadingWeeklyBriefing(true);
    }
    setPlanUpdateProgress({
      percent: 5,
      stage: 'Preparing training schedule',
      daysBuilt: 0,
      totalDays: 7
    });
    setWeeklyBriefingError(null);
    let succeeded = false;
    try {
      const now = new Date();
      const todayStr = toLocalDateStr(now);
      const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const hasActivityToday = activities.some(a => a.start_date_local.startsWith(todayStr));
      
      const todayName = now.toLocaleDateString('en-US', { weekday: 'long' });
      const tomorrow = new Date();
      tomorrow.setDate(now.getDate() + 1);
      const tomorrowName = tomorrow.toLocaleDateString('en-US', { weekday: 'long' });

      const todaySuggestionText = suggestion 
        ? `The primary suggested workout is: "${suggestion.primary?.title}" (${suggestion.primary?.duration_minutes} min, ${suggestion.primary?.intensity} intensity). `
        : "";
        
      let startContext = `CURRENT DATE: ${now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}. `;
      startContext += `Plan MUST start from TODAY, which is ${todayName} (Day 1 = Today). Note: The athlete may have completed a workout today (${hasActivityToday ? '1 or more activities completed today' : 'no activities completed yet today'}). ALWAYS output ALL workouts for Today (both the ones already completed and any remaining or second session) so the UI can match them properly. CRITICAL FOR TODAY (DAY 1): Strictly obey any availability, duration, or Rest constraint for TODAY in CUSTOM DIRECTIVES — if Today is set to Rest / 0h, Day 1 MUST be a Rest Day (duration_target: 0, intensity: "Rest"); if Today has a specific workout, commute, or duration requested, you MUST generate and include that exact duration/workout in Day 1 regardless of whether any workouts were already completed today. When a [SECOND / ADDITIONAL SESSION ON SAME DAY] is present for a date, emit TWO day entries for that date (existing/completed workout first, requested 2nd workout second). When scheduling 2 commutes for a day, the first commute MUST be named "Commute AM" and the second commute MUST be named "Commute PM". `;

      const ctxToUse = customPlanContext !== undefined ? customPlanContext : (planContextRef.current || undefined);
      const activeMode = mode || planMode;
      const activeTrainingMode = trainingModeArg || trainingMode;
      const activeMethodology = overrideMethodology || trainingMethodologyRef.current || trainingMethodology;
      const existingBriefingForPrompt = overrideExistingBriefing !== undefined ? overrideExistingBriefing : weeklyBriefingRef.current;

      const data = await getWeeklyBriefing(
        activities,
        wellnessData,
        userGoal,
        startContext,
        ftp || undefined,
        powerCurves,
        ctxToUse || undefined,
        force,
        activeMode,
        activeTrainingMode,
        weekIndex,
        activeMethodology,
        existingBriefingForPrompt,
        supplementaryDisciplines,
        (prog) => {
          setPlanUpdateProgress(prev => prev ? { ...prog, percent: Math.max(prev.percent, prog.percent) } : prog);
        }
      );
      const harmonizedData = harmonizeBriefingWithAvailability(data, ctxToUse, ftp || 250);
      let finalTodayAdapted: WeeklyBriefing['days'][0] | undefined = harmonizedData.days?.[0];
      const hadExistingBriefing = Boolean(weeklyBriefingRef.current?.days && weeklyBriefingRef.current.days.length > 0);

      setWeeklyBriefing(prev => {
        if (!prev) return harmonizedData;
        
        if (weekIndex) {
          const week1Length = 7;

          const weekRanges = [
            { start: 0, end: week1Length },
            { start: week1Length, end: week1Length + 7 },
            { start: week1Length + 7, end: week1Length + 14 },
            { start: week1Length + 14, end: week1Length + 21 }
          ];

          const range = weekRanges[weekIndex - 1];
          
          // Compute precise calendar offsets relative to Today when dates parse, falling back to sequential index
          const fallbackOffsets: number[] = [];
          let currentOffset = 0;
          let prevDayStr = '';
          prev.days.forEach((day, i) => {
            if (i > 0) {
              const curDayNormalized = (day.day || '').trim().toLowerCase();
              const prevDayNormalized = prevDayStr.trim().toLowerCase();
              if (curDayNormalized !== prevDayNormalized) {
                currentOffset += 1;
              }
            }
            fallbackOffsets.push(currentOffset);
            prevDayStr = day.day || '';
          });

          const prevDayOffsets = prev.days.map((day, i) => {
            const parsed = parseBriefingDayDate(day.day, todayMidnight);
            if (parsed) {
              return Math.round((parsed.getTime() - todayMidnight.getTime()) / 86400000);
            }
            return fallbackOffsets[i];
          });

          // Partition the previous days array by whether they fall before (excluding past days < 0) or after the target week range
          const daysBefore = prev.days.filter((_, i) => prevDayOffsets[i] >= 0 && prevDayOffsets[i] < range.start);
          const daysAfter = prev.days.filter((_, i) => prevDayOffsets[i] >= range.end);
          
          const newDays = [...daysBefore, ...harmonizedData.days, ...daysAfter];
          const finalHarmonized = harmonizeBriefingWithAvailability({ ...prev, days: newDays }, ctxToUse, ftp || 250);
          finalTodayAdapted = finalHarmonized.days?.[0];
          return finalHarmonized;
        }
        return harmonizedData;
      });

      if ((!weekIndex || weekIndex === 1) && finalTodayAdapted && suggestion && suggestion.date === todayStr) {
        const isRestToday = finalTodayAdapted.intensity === 'Rest' || (finalTodayAdapted.duration_target || 0) <= 0;
        const mappedInt: 'Low' | 'Moderate' | 'High' | 'Rest' = isRestToday
          ? 'Rest'
          : finalTodayAdapted.intensity === 'Easy'
          ? 'Low'
          : finalTodayAdapted.intensity === 'Hard'
          ? 'High'
          : 'Moderate';
        const syncedSuggestion: DailySuggestion = {
          ...suggestion,
          primary: {
            ...suggestion.primary,
            title: finalTodayAdapted.focus,
            description: finalTodayAdapted.why || suggestion.primary.description,
            intensity: mappedInt,
            duration_minutes: finalTodayAdapted.duration_target || 0,
            type: isRestToday ? 'endurance' : (finalTodayAdapted.workout_steps && finalTodayAdapted.workout_steps.length > 3 ? 'intervals' : 'endurance'),
            tss: finalTodayAdapted.load_target || 0,
            workout_steps: finalTodayAdapted.workout_steps || []
          }
        };
        setSuggestion(syncedSuggestion);
        safeSetItem('wattson_daily_cache', JSON.stringify(syncedSuggestion));
      }
      if (weekIndex) {
        setGeneratedWeeks(prev => [...new Set([...prev, weekIndex])]);
      } else {
        setGeneratedWeeks([1, 2, 3, 4]);
      }
      succeeded = true;
      if (force || hadExistingBriefing) {
        markPlanChangedForTelegram(weekIndex ? `Updated Week ${weekIndex} schedule` : 'Training plan recalculated');
      }
      setPlanUpdateProgress({
        percent: 100,
        stage: 'Plan synchronized',
        daysBuilt: 7,
        totalDays: 7
      });
      await new Promise(resolve => setTimeout(resolve, 320));
    } catch (err: any) {
      console.error("Failed to load weekly briefing:", err);
      setWeeklyBriefingError(err.message || String(err));
    } finally {
      if (weekIndex) {
        setLoadingWeeks(prev => ({ ...prev, [weekIndex]: false }));
        setReworkingWeeks(prev => prev.filter(w => w !== weekIndex));
      } else {
        setLoadingWeeklyBriefing(false);
      }
      setPlanUpdateProgress(null);
      if (succeeded && lastAppliedTweak) {
        setShowTweakSuccessNotice(true);
      }
    }
  }, [activities, wellnessData, userGoal, suggestion, ftp, powerCurves, planContext, planMode, trainingMode, supplementaryDisciplines, trainingMethodology, lastAppliedTweak]);

  // Immediate consistency check on startup: harmonize weeklyBriefing with saved availability & training discipline settings
  useEffect(() => {
    const storedAvail = localStorage.getItem(AVAILABILITY_STORAGE_KEY);
    const savedCtx = localStorage.getItem('wattson_plan_context');
    const modeNow = trainingModeRef.current || 'cycling';
    const suppNow = supplementaryDisciplinesRef.current || [];
    const cleanedCtx = scrubDisallowedDirectives(savedCtx || planContext, modeNow, suppNow);
    if (cleanedCtx !== (savedCtx || planContext)) {
      planContextRef.current = cleanedCtx;
      setPlanContext(cleanedCtx);
      if (cleanedCtx) safeSetItem('wattson_plan_context', cleanedCtx);
      else localStorage.removeItem('wattson_plan_context');
    }
    if (storedAvail || cleanedCtx || weeklyBriefingRef.current) {
      setWeeklyBriefing(prev => {
        const normalizedPrev = prev
          ? normalizeBriefingDays(prev, cleanedCtx, modeNow, suppNow, trainingMethodologyRef.current)
          : null;
        const harmonized = harmonizeBriefingWithAvailability(normalizedPrev, cleanedCtx, ftp || 250);
        const prevStr = prev ? JSON.stringify(prev) : '';
        const harmonizedStr = JSON.stringify(harmonized);
        if (prevStr !== harmonizedStr) {
          safeSetItem('wattson_saved_weekly_briefing', harmonizedStr);
          if (currentUserRef.current) {
            syncToCloud({
              ...(cleanedCtx !== (savedCtx || planContext) ? { planContext: cleanedCtx || '' } : cleanedCtx ? { planContext: cleanedCtx } : {}),
              weeklyBriefingJson: harmonizedStr
            });
          }
          return harmonized;
        }
        return prev;
      });
    }
  }, []);

  const hasInitiallyCheckedPlan = useRef(false);
  useEffect(() => {
    if (activities && activities.length > 0 && !hasInitiallyCheckedPlan.current) {
      hasInitiallyCheckedPlan.current = true;
      // Do not regenerate if a saved briefing already exists from cache/storage
      if (!weeklyBriefing) {
        fetchWeeklyBriefingData(undefined, false, undefined, undefined, 1);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activities]);

  useEffect(() => {
    // Methodology view: Athlete DNA
    if (activeTab === 'settings' && settingsView === 'rider_profile') {
      const fetchProfile = async () => {
        setIsLoadingProfile(true);
        try {
          const profile = await analyzeUserProfile(activities || [], userGoal, powerCurves);
          setUserProfile(profile);
        } catch (err) {
          console.error("Failed to fetch user profile", err);
        } finally {
          setIsLoadingProfile(false);
        }
      };
      fetchProfile();
    }
  }, [settingsView, activities, userGoal]);

  const handleLogout = async () => {
    const keys = [
      'wattson_creds', 
      'wattson_activities_cache', 
      'wattson_wellness_cache', 
      'wattson_ftp', 
      'wattson_daily_cache', 
      // Do NOT remove chat history keys here; chat history is saved per user until the clear button is clicked!
      'wattson_goal',
      'wattson_seen_version',
      'wattson_plan_context',
      'wattson_saved_weekly_briefing',
      'wattson_saved_generated_weeks',
      'wattson_planned_events_cache',
      'wattson_strava_restricted_count'
    ];
    keys.forEach(k => localStorage.removeItem(k));
    try {
      await clearCachedAthleteHistory();
    } catch {}
    try {
      await logoutUser();
    } catch {}
    window.location.reload();
  };

  const applyLibrarySuggestionForToday = (workout: LibraryWorkout) => {
    const todayStr = toLocalDateStr(new Date());
    const activeFtp = ftp || 250;
    const newSuggestion: DailySuggestion = {
      date: todayStr,
      readiness_score: stats.readiness || 8,
      readiness_analysis: "Custom workout applied from the Workout Library.",
      reasoning: `You hand-selected the curated "${workout.title}" workout from your Workout Library.`,
      primary: {
        title: formatPlannedRideTitle(workout.title),
        description: workout.description,
        intensity: workout.intensity === 'Rest' ? 'Rest' : (workout.intensity === 'Easy' ? 'Low' : workout.intensity === 'Medium' ? 'Moderate' : 'High'),
        duration_minutes: workout.duration_minutes,
        type: workout.category.toLowerCase().includes('interval') || workout.workout_steps.length > 3 ? 'intervals' : 'endurance',
        tss: workout.tss,
        workout_steps: workout.workout_steps.map(step => ({
          duration: step.duration,
          target_watts: Math.round(step.target_pct * activeFtp),
          label: `${formatDuration(step.duration)} ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
        }))
      },
      alternative: {
        title: "Active Recovery Spin",
        description: "An easy, steady recovery spin to facilitate blood flow and recovery.",
        intensity: "Low",
        duration_minutes: 30,
        type: "endurance",
        tss: 15,
        workout_steps: [
          { duration: 5, target_watts: Math.round(0.45 * activeFtp), label: "5m Spin up warmup" },
          { duration: 20, target_watts: Math.round(0.52 * activeFtp), label: "20m Steady recovery spin" },
          { duration: 5, target_watts: Math.round(0.40 * activeFtp), label: "5m Easy cooldown" }
        ]
      }
    };
    setSuggestion(newSuggestion);
    safeSetItem('wattson_daily_cache', JSON.stringify(newSuggestion));
  };

  const allowedLibrarySports = useMemo<LibraryWorkout['sport'][]>(() => {
    const list: LibraryWorkout['sport'][] = [];
    if (trainingMode !== 'running' || supplementaryDisciplines.includes('cycling')) list.push('Cycling');
    if (trainingMode !== 'cycling' || supplementaryDisciplines.includes('running')) list.push('Running');
    if (trainingMode === 'triathlon' || supplementaryDisciplines.includes('swimming')) list.push('Swimming');
    if (supplementaryDisciplines.includes('strength')) list.push('Strength');
    if (supplementaryDisciplines.includes('mobility')) list.push('Mobility');
    return list;
  }, [trainingMode, supplementaryDisciplines]);

  const addLibraryWorkoutToWeeklyPlan = (
    workout: LibraryWorkout,
    targetDateStr: string,
    skipSuggestionSync = false,
    appendAsSecondSession = false
  ) => {
    const cleanDateStr = (targetDateStr || '').slice(0, 10);
    const match = cleanDateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const targetDate = match
      ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      : new Date(today);
    targetDate.setHours(0, 0, 0, 0);

    const normalizedTargetDateStr = toLocalDateStr(targetDate);
    const weekday = targetDate.toLocaleDateString('en-US', { weekday: 'short' });
    const monthDay = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const dayName = `${weekday} (${monthDay})`;
    const activeFtp = ftp || 250;
    const isStrengthOrMobility = workout.sport === 'Strength' || workout.sport === 'Mobility';

    const newDayEntry: WeeklyBriefing['days'][0] = {
      day: dayName,
      focus: formatPlannedRideTitle(workout.title),
      load_target: workout.tss,
      duration_target: workout.duration_minutes,
      intensity: workout.intensity,
      why: workout.description,
      manualOverride: true,
      ...(appendAsSecondSession
        ? { isAdditionalSession: true, sessionSlot: 'second' as const, addedAt: Date.now() }
        : {}),
      workout_steps: workout.workout_steps.map(step => ({
        duration: step.duration,
        target_pct: isStrengthOrMobility ? 0 : step.target_pct,
        target_watts: isStrengthOrMobility ? 0 : Math.round(step.target_pct * activeFtp),
        label: isStrengthOrMobility || step.target_pct <= 0
          ? `${formatDuration(step.duration)} ${step.label}`
          : `${formatDuration(step.duration)} ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
      }))
    };

    const prev = weeklyBriefingRef.current;
    let updated: WeeklyBriefing;

    if (prev && Array.isArray(prev.days) && prev.days.length > 0) {
      const dayOffsets: number[] = [];
      let currentOffset = 0;
      let prevDayStr = '';

      prev.days.forEach((d, idx) => {
        if (idx > 0) {
          const curDayNormalized = (d.day || '').trim().toLowerCase();
          const prevDayNormalized = prevDayStr.trim().toLowerCase();
          if (curDayNormalized !== prevDayNormalized) {
            currentOffset += 1;
          }
        }
        dayOffsets.push(currentOffset);
        prevDayStr = d.day || '';
      });

      const mapped = prev.days.map((d, idx) => {
        const parsed = parseBriefingDayDate(d.day, today);
        let resolvedDate: Date;
        if (parsed) {
          resolvedDate = parsed;
        } else {
          resolvedDate = new Date(today);
          resolvedDate.setDate(today.getDate() + dayOffsets[idx]);
        }
        resolvedDate.setHours(0, 0, 0, 0);
        return {
          dayObj: d,
          dateMs: resolvedDate.getTime(),
          dateStr: toLocalDateStr(resolvedDate),
          order: idx
        };
      });

      const filtered = appendAsSecondSession
        ? mapped.filter(item => item.dateStr !== normalizedTargetDateStr || !item.dayObj.isAdditionalSession)
        : mapped.filter(item => item.dateStr !== normalizedTargetDateStr || Boolean(item.dayObj.isAdditionalSession));
      filtered.push({
        dayObj: newDayEntry,
        dateMs: targetDate.getTime(),
        dateStr: normalizedTargetDateStr,
        order: prev.days.length
      });

      filtered.sort((a, b) => a.dateMs - b.dateMs || a.order - b.order);

      updated = {
        ...prev,
        days: filtered.map(item => item.dayObj)
      };
    } else {
      updated = {
        phase: 'Custom Selection',
        focus: formatPlannedRideTitle(workout.title),
        outlook_summary: 'Custom workout added from the Workout Library.',
        ftp: activeFtp,
        days: [newDayEntry]
      };
    }

    const updatedJson = JSON.stringify(updated);
    weeklyBriefingRef.current = updated;
    setWeeklyBriefing(updated);
    safeSetItem('wattson_saved_weekly_briefing', updatedJson);
    if (currentUserRef.current) {
      syncToCloud({ weeklyBriefingJson: updatedJson });
    }

    if (!skipSuggestionSync && normalizedTargetDateStr === toLocalDateStr(today)) {
      applyLibrarySuggestionForToday(workout);
    }
    markPlanChangedForTelegram(
      `${appendAsSecondSession ? 'Added' : 'Scheduled'} "${formatPlannedRideTitle(workout.title)}" on ${normalizedTargetDateStr}`
    );
  };

  const handleApplyLibraryWorkout = (workout: LibraryWorkout, appendAsSecondSession = false) => {
    applyLibrarySuggestionForToday(workout);
    addLibraryWorkoutToWeeklyPlan(workout, toLocalDateStr(new Date()), true, appendAsSecondSession);
  };

  const stats = useMemo(() => {
    const loadByDate = new Map<string, number>();
    const last7Days: { day: string; load: number }[] = [];
    const now = new Date();
    
    const safeActivities = activities || [];
    
    safeActivities.forEach(a => {
      if (!a?.start_date_local) return;
      const d = a.start_date_local.split('T')[0];
      loadByDate.set(d, (loadByDate.get(d) || 0) + (a.icu_training_load ?? a.icu_tss ?? 0));
    });

    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(now.getDate() - i);
      const ds = toLocalDateStr(d);
      last7Days.push({
        day: d.toLocaleDateString(undefined, { weekday: 'narrow' }),
        load: Math.round(loadByDate.get(ds) || 0)
      });
    }

    const total7DayLoad = last7Days.reduce((acc, d) => acc + d.load, 0);
    const total7DayTimeSeconds = safeActivities
        .filter(a => {
            const d = new Date(a.start_date_local);
            const now = new Date();
            const sevenDaysAgo = new Date(now);
            sevenDaysAgo.setDate(now.getDate() - 7);
            return d >= sevenDaysAgo;
        })
        .reduce((acc, a) => acc + (a.moving_time ?? 0), 0);
    const total7DayTime = Math.round(total7DayTimeSeconds / 3600 * 10) / 10;

    let ctl = 0, atl = 0;
    if (safeActivities.length > 0) {
      const start = new Date(safeActivities[safeActivities.length-1].start_date_local);
      for (let d = new Date(start); d <= now; d.setDate(d.getDate() + 1)) {
        const ds = toLocalDateStr(d);
        const dailyLoad = loadByDate.get(ds) || 0;
        ctl = ctl + (dailyLoad - ctl) * (1 / 42);
        atl = atl + (dailyLoad - atl) * (1 / 7);
      }
    }

    const form = ctl - atl;
    const readiness = Math.min(10, Math.max(1, Math.round(5 + (form / 10) + (ctl / 50))));
    
    let statusLabel = 'Optimal', statusColor = 'text-emerald-400', statusBg = 'bg-emerald-500/10';
    if (form > 5) { statusLabel = 'Fresh'; statusColor = 'text-emerald-400'; statusBg = 'bg-emerald-500/10'; }
    else if (form < -25) { statusLabel = 'Fatigued'; statusColor = 'text-rose-400'; statusBg = 'bg-rose-500/10'; }
    else if (form < -10) { statusLabel = 'Productive'; statusColor = 'text-amber-400'; statusBg = 'bg-amber-500/10'; }

    const recoveryProgress = form < 0 ? Math.max(10, 100 - (Math.abs(form) * 2)) : 100;
    const recoveryLabel = form < 0 ? `${Math.round(Math.abs(form) * 2.5)}h Recovery` : "Fully Primed";

    return { last7Days, total7DayLoad, total7DayTime, statusLabel, statusColor, statusBg, readiness, recoveryProgress, recoveryLabel, form: Math.round(form), ctl: Math.round(ctl), atl: Math.round(atl) };
  }, [activities, currentDateKey]);

  const mainScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scrollToTop = () => {
      if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
    };
    scrollToTop();
    const timer = setTimeout(scrollToTop, 50);
    return () => clearTimeout(timer);
  }, [activeTab]);

  const groupedActivities = useMemo(() => {
    const safeActivities = activities || [];
    const filtered = safeActivities.filter(isCompletedWorkoutActivity);
    const sorted = [...filtered].sort((a, b) => (b.start_date_local || '').localeCompare(a.start_date_local || ''));
    const groups: Record<string, Activity[]> = {};
    sorted.forEach(a => {
      const d = new Date(a.start_date_local);
      const monthYear = d.toLocaleString('default', { month: 'long', year: 'numeric' });
      if (!groups[monthYear]) groups[monthYear] = [];
      groups[monthYear].push(a);
    });
    return groups;
  }, [activities]);

  const timelineItems = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStr = toLocalDateStr(today);

    const items: {
      type: 'past' | 'today_actual' | 'today_suggested' | 'future_suggested';
      key: string;
      date: Date;
      label: string;
      dayData?: WeeklyBriefing['days'][0];
      activityData?: Activity;
      absoluteIndex?: number;
      sessionIdx?: number;
      isRestDay?: boolean;
    }[] = [];

    const todaySuggestedList: typeof items = [];
    const futureSuggestedList: typeof items = [];

    // 1. Process suggested workouts from weekly briefing
    if (weeklyBriefing && weeklyBriefing.days) {
      // Calculate consecutive day offsets to prevent multi-week collision
      const dayOffsets: number[] = [];
      let currentOffset = 0;
      let prevDayStr = '';
      
      weeklyBriefing.days.forEach((day, idx) => {
        if (idx > 0) {
          const curDayNormalized = (day.day || '').trim().toLowerCase();
          const prevDayNormalized = prevDayStr.trim().toLowerCase();
          if (curDayNormalized !== prevDayNormalized) {
            currentOffset += 1;
          }
        }
        dayOffsets.push(currentOffset);
        prevDayStr = day.day || '';
      });

      weeklyBriefing.days.forEach((day, idx) => {
        const parsedDate = parseBriefingDayDate(day.day, today);
        let dayOffset: number;
        let targetDate: Date;

        if (parsedDate) {
          targetDate = parsedDate;
          dayOffset = Math.round((targetDate.getTime() - today.getTime()) / 86400000);
        } else {
          dayOffset = dayOffsets[idx];
          targetDate = new Date(today);
          targetDate.setDate(today.getDate() + dayOffset);
        }
        
        const dateStr = toLocalDateStr(targetDate);
        const isTodayDay = dateStr === todayStr;

        if (isTodayDay) {
          if (day) {
            todaySuggestedList.push({
              type: 'today_suggested',
              key: `suggested-today-${idx}`,
              date: targetDate,
              label: "Today's Target Workout",
              dayData: day,
              absoluteIndex: dayOffset,
              sessionIdx: idx
            });
          }
        } else if (targetDate > today) {
          futureSuggestedList.push({
            type: 'future_suggested',
            key: `suggested-future-${idx}`,
            date: targetDate,
            label: "Suggested Workout",
            dayData: day,
            absoluteIndex: dayOffset,
            sessionIdx: idx
          });
        }
      });
    }

    // 2. Process actual activities
    const safeActivities = activities || [];
    const filtered = safeActivities.filter(isCompletedWorkoutActivity);

    const todayActualList: typeof items = [];
    const pastList: typeof items = [];

    filtered.forEach(a => {
      const dateOnlyStr = a.start_date_local.split('T')[0];
      const activityDate = a.start_date_local.includes('T')
        ? new Date(a.start_date_local)
        : new Date(`${dateOnlyStr}T12:00:00`);
      if (isNaN(activityDate.getTime())) return;
      
      if (dateOnlyStr === todayStr) {
        todayActualList.push({
          type: 'today_actual',
          key: `actual-today-${a.id}`,
          date: activityDate,
          label: "Today's Activity",
          activityData: a
        });
      } else if (dateOnlyStr < todayStr || activityDate < today) {
        pastList.push({
          type: 'past',
          key: `actual-past-${a.id}`,
          date: activityDate,
          label: "Completed Session",
          activityData: a
        });
      }
    });

    // Populate Rest Days in past training history (for the last 90 days)
    const activityDatesSet = new Set<string>();
    filtered.forEach(a => {
      if (a.start_date_local) {
        const dStr = a.start_date_local.split('T')[0];
        if (dStr) activityDatesSet.add(dStr);
      }
    });

    // Scan backwards from yesterday for 90 days to identify days without registered workouts
    for (let i = 1; i <= 90; i++) {
      const pastDate = new Date(today);
      pastDate.setDate(today.getDate() - i);
      pastDate.setHours(12, 0, 0, 0);
      const pastDateStr = toLocalDateStr(pastDate);

      if (!activityDatesSet.has(pastDateStr)) {
        pastList.push({
          type: 'past',
          key: `rest-day-${pastDateStr}`,
          date: pastDate,
          label: 'Rest Day',
          isRestDay: true,
          dayData: {
            day: pastDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
            focus: 'Rest Day',
            load_target: 0,
            duration_target: 0,
            intensity: 'Rest',
            why: 'Dedicated rest day for muscular recovery, glycogen replenishment, and cardiovascular adaptation.',
            workout_steps: []
          }
        });
      }
    }

    // Match actual activities today against suggested workouts today so completed rides replace corresponding suggested sessions (e.g. morning commute)
    let remainingTodaySuggested = [...todaySuggestedList];
    const sortedTodayActual = [...todayActualList].sort((a, b) => a.date.getTime() - b.date.getTime());

    if (sortedTodayActual.length > 0) {
      // 1. Any planned "Rest" day for today is discarded because the user already rode today
      remainingTodaySuggested = remainingTodaySuggested.filter(s => {
        const isRest = s.dayData?.intensity === 'Rest' || 
                       (s.dayData?.focus || '').toLowerCase().includes('rest') || 
                       (s.dayData?.duration_target || 0) <= 0;
        return !isRest;
      });

      // 2. Match each completed ride against suggested sessions
      sortedTodayActual.forEach(actual => {
        const actStartMs = actual.date.getTime();
        const nameLower = (actual.activityData?.name || '').toLowerCase();

        // A newly added 2nd session (addedAt > completed ride start time) must NOT be consumed by an earlier completed ride
        const isEligibleForActual = (s: typeof remainingTodaySuggested[number]) => {
          const addedAt = s.dayData?.addedAt;
          if (typeof addedAt === 'number' && addedAt > actStartMs) {
            return false;
          }
          return true;
        };

        let matchIdx = -1;
        if (nameLower.includes('commute am') || nameLower.includes('morning')) {
          matchIdx = remainingTodaySuggested.findIndex(s => isEligibleForActual(s) && (s.dayData?.focus || '').toLowerCase().includes('commute am'));
        } else if (nameLower.includes('commute pm') || nameLower.includes('afternoon') || nameLower.includes('evening')) {
          matchIdx = remainingTodaySuggested.findIndex(s => isEligibleForActual(s) && (s.dayData?.focus || '').toLowerCase().includes('commute pm'));
        } else if (nameLower.includes('commute')) {
          matchIdx = remainingTodaySuggested.findIndex(s => isEligibleForActual(s) && (s.dayData?.focus || '').toLowerCase().includes('commute'));
        }

        // Prefer consuming primary/non-additional sessions before explicit 2nd sessions
        if (matchIdx === -1) {
          matchIdx = remainingTodaySuggested.findIndex(s => isEligibleForActual(s) && !s.dayData?.isAdditionalSession);
        }

        // Fallback: match remaining eligible session (e.g. a 2nd session completed after it was added)
        if (matchIdx === -1) {
          matchIdx = remainingTodaySuggested.findIndex(s => isEligibleForActual(s));
        }

        if (matchIdx !== -1) {
          remainingTodaySuggested.splice(matchIdx, 1);
        }
      });
    }

    return [
      ...futureSuggestedList,
      ...remainingTodaySuggested,
      ...todayActualList,
      ...pastList
    ];
  }, [activities, weeklyBriefing, currentDateKey]);

  const sortedTimelineItems = useMemo(() => {
    return [...timelineItems].sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [timelineItems]);

  const ridesSections = useMemo(() => {
    const now = new Date();
    const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const tomorrowDate = new Date(todayDate);
    tomorrowDate.setDate(todayDate.getDate() + 1);
    const sevenDaysFromNow = new Date(todayDate);
    sevenDaysFromNow.setDate(todayDate.getDate() + 7);
    
    const todayDateStr = toLocalDateStr(todayDate);
    const tomorrowDateStr = toLocalDateStr(tomorrowDate);

    // Filters
    const isToday = (i: any) => (i.type === 'today_suggested' || i.type === 'today_actual') || (i.type === 'future_suggested' && toLocalDateStr(i.date) === todayDateStr);
    const isTomorrow = (i: any) => i.type === 'future_suggested' && toLocalDateStr(i.date) === tomorrowDateStr;
    const isFuture = (i: any) => i.type === 'future_suggested' && i.date > tomorrowDate && i.date <= sevenDaysFromNow;

    const todayItems = sortedTimelineItems.filter(isToday);
    const tomorrowItems = sortedTimelineItems.filter(isTomorrow);
    const futureItems = sortedTimelineItems.filter(isFuture);

    const compareSameDayForTimeline = (a: any, b: any) => {
      const fA = (a.dayData?.focus || '').toLowerCase();
      const fB = (b.dayData?.focus || '').toLowerCase();
      const isAPM = Boolean(a.dayData?.isAdditionalSession || a.dayData?.sessionSlot === 'second') || fA.includes('pm') || fA.includes('afternoon') || fA.includes('evening');
      const isAAM = !a.dayData?.isAdditionalSession && (fA.includes('am') || fA.includes('morning'));
      const isBPM = Boolean(b.dayData?.isAdditionalSession || b.dayData?.sessionSlot === 'second') || fB.includes('pm') || fB.includes('afternoon') || fB.includes('evening');
      const isBAM = !b.dayData?.isAdditionalSession && (fB.includes('am') || fB.includes('morning'));
      if (isAPM && !isBPM) return -1;
      if (isBPM && !isAPM) return 1;
      if (isAPM && isBAM) return -1;
      if (isBPM && isAAM) return 1;
      return (b.sessionIdx ?? b.absoluteIndex ?? 0) - (a.sessionIdx ?? a.absoluteIndex ?? 0);
    };

    const sortedTodayItems = [...todayItems].sort((a, b) => {
      if (a.type === 'today_suggested' && b.type === 'today_actual') return -1;
      if (a.type === 'today_actual' && b.type === 'today_suggested') return 1;
      if (a.type === 'today_suggested' && b.type === 'today_suggested') return compareSameDayForTimeline(a, b);
      if (a.type === 'today_actual' && b.type === 'today_actual') return b.date.getTime() - a.date.getTime();
      return 0;
    });
    const sortedTomorrowItems = [...tomorrowItems].sort((a, b) => compareSameDayForTimeline(a, b));
    const sortedFutureItems = [...futureItems].sort((a, b) => b.date.getTime() - a.date.getTime());
    const sortedPastItems = sortedTimelineItems.filter(i => i.type === 'past').sort((a, b) => b.date.getTime() - a.date.getTime());

    return {
      sortedTodayItems,
      sortedTomorrowItems,
      sortedFutureItems,
      sortedPastItems
    };
  }, [sortedTimelineItems]);

  const lastActivity = useMemo(() => {
    if (!activities || activities.length === 0) return null;
    const valid = activities.filter(isCompletedWorkoutActivity);
    if (valid.length === 0) return null;
    return [...valid].sort((a, b) => (b.start_date_local || '').localeCompare(a.start_date_local || ''))[0];
  }, [activities]);

  useEffect(() => {
    if (activeTab !== 'rides') {
      setHidePlanHeader(false);
      return;
    }
    
    if (typeof window === 'undefined' || !('IntersectionObserver' in window)) return;

    const element = document.getElementById('timeline-top-sentinel');
    if (!element) return;

    const observer = new IntersectionObserver(([entry]) => {
      setHidePlanHeader(!entry.isIntersecting);
    });

    observer.observe(element);
    return () => {
      observer.unobserve(element);
    };
  }, [activeTab, sortedTimelineItems]);

  const nextRideFromPlan = useMemo(() => {
    const upcoming = timelineItems.filter(i => {
      if (!i.dayData) return false;
      if (i.type === 'future_suggested') return true;
      if (i.type === 'today_suggested') {
        const isRest = i.dayData.intensity === 'Rest' || 
                       (i.dayData.focus || '').toLowerCase().includes('rest') || 
                       (i.dayData.duration_target || 0) <= 0;
        if (hasRideToday && isRest) {
          return false;
        }
        return true;
      }
      return false;
    });

    const sortedUpcoming = [...upcoming].sort((a, b) => {
      // First by date
      const dateDiff = a.date.getTime() - b.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      // If same date, preserve relative index in day
      return (a.absoluteIndex ?? 0) - (b.absoluteIndex ?? 0);
    });
    
    if (sortedUpcoming.length === 0) return null;
    
    return {
      day: sortedUpcoming[0].dayData!,
      date: sortedUpcoming[0].date,
      isRest: sortedUpcoming[0].dayData!.intensity === 'Rest' || (sortedUpcoming[0].dayData!.focus || '').toLowerCase().includes('rest'),
      absoluteIndex: sortedUpcoming[0].absoluteIndex ?? 0
    };
  }, [timelineItems, hasRideToday]);

  const chatContextSummary = useMemo(() => {
    const now = new Date();
    const todayStr = toLocalDateStr(now);
    const dayLabel = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });

    const todayActuals = (activities || []).filter(a =>
      isCompletedWorkoutActivity(a) && a.start_date_local.startsWith(todayStr)
    );

    const todayPlannedItem = ridesSections.sortedTodayItems.find(i => i.type === 'today_suggested')?.dayData;
    const tomorrowItem = ridesSections.sortedTomorrowItems[0]?.dayData;

    let todayText = "0 rides logged today";
    if (todayActuals.length > 0) {
      const totTss = Math.round(todayActuals.reduce((sum, a) => sum + (a.icu_training_load || a.icu_tss || 0), 0));
      const donePart = `✓ ${todayActuals.length} done (${totTss > 0 ? `${totTss} TSS` : `${Math.round(todayActuals.reduce((s, a) => s + (a.moving_time || 0), 0)/60)}m`})`;
      const hasPendingTodayWorkout = todayPlannedItem && !(todayPlannedItem.intensity === 'Rest' || (todayPlannedItem.duration_target || 0) <= 0);
      todayText = hasPendingTodayWorkout
        ? `${donePart} · 2nd: ${formatDurationDisplay(todayPlannedItem.duration_target)} ${todayPlannedItem.focus}`
        : donePart;
    } else if (todayPlannedItem) {
      const isRest = todayPlannedItem.intensity === 'Rest' || (todayPlannedItem.focus || '').toLowerCase().includes('rest') || (todayPlannedItem.duration_target || 0) <= 0;
      todayText = isRest ? 'Planned: Rest Day' : `Planned: ${formatDurationDisplay(todayPlannedItem.duration_target)} ${todayPlannedItem.focus}`;
    }

    let tomorrowText = "";
    if (tomorrowItem) {
      const isRest = tomorrowItem.intensity === 'Rest' || (tomorrowItem.focus || '').toLowerCase().includes('rest') || (tomorrowItem.duration_target || 0) <= 0;
      tomorrowText = isRest ? 'Rest' : `${formatDurationDisplay(tomorrowItem.duration_target)} ${tomorrowItem.focus}`;
    }

    return {
      dayLabel,
      todayText,
      tomorrowText
    };
  }, [activities, ridesSections, currentDateKey]);


  const currentWorkout = suggestion ? (showAlternative ? suggestion.alternative : suggestion.primary) : null;
  const effectiveDesktopSettingsView = settingsView === 'main' ? 'rider_profile' : settingsView;

  const buildTelegramContextPayload = useCallback((): TelegramCoachingContextPayload => {
    const now = new Date();
    const todayIso = toLocalDateStr(now);
    const tomorrowDate = new Date(now);
    tomorrowDate.setDate(tomorrowDate.getDate() + 1);
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const tomorrowIso = toLocalDateStr(tomorrowDate);
    const yesterdayIso = toLocalDateStr(yesterdayDate);

    const todayActuals = (activities || []).filter(a =>
      isCompletedWorkoutActivity(a) && a.start_date_local.startsWith(todayIso)
    );
    const yesterdayActuals = (activities || []).filter(a =>
      isCompletedWorkoutActivity(a) && a.start_date_local.startsWith(yesterdayIso)
    );

    const todayActivitiesSummary = todayActuals.length > 0
      ? todayActuals.map(a => {
          const mins = Math.round((a.moving_time || 0) / 60);
          const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
          const avgW = Math.round(a.average_watts || a.icu_average_watts || 0);
          return `${a.name} (${mins}m, ${tss} TSS${avgW > 0 ? `, ${avgW}W avg` : ''})`;
        }).join('; ')
      : '0 activities recorded today.';

    const yesterdaySummary = yesterdayActuals.length > 0
      ? yesterdayActuals.map(a => {
          const mins = Math.round((a.moving_time || 0) / 60);
          const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
          return `${a.name} (${mins}m, ${tss} TSS)`;
        }).join('; ')
      : 'REST DAY (0 TSS)';

    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayPlannedItems = ridesSections.sortedTodayItems
      .filter(i => i.type === 'today_suggested' && i.dayData)
      .map(i => i.dayData!);

    const formatBriefingDayDetail = (d: WeeklyBriefing['days'][number]) => {
      const isRest =
        d.intensity === 'Rest' ||
        (d.focus || '').toLowerCase().includes('rest') ||
        (d.duration_target || 0) <= 0;
      if (isRest) {
        return `Rest Day${d.why ? ` — ${d.why}` : ''}`;
      }
      return `${formatDurationDisplay(d.duration_target)} ${d.focus} (${d.intensity}, ~${d.load_target} TSS)${d.why ? ` — ${d.why}` : ''}`;
    };

    const todayPlannedSummary = todayPlannedItems.length > 0
      ? todayPlannedItems.map(item => {
          const isRest =
            item.intensity === 'Rest' ||
            (item.focus || '').toLowerCase().includes('rest') ||
            (item.duration_target || 0) <= 0;
          return isRest
            ? `Rest Day — ${item.why || 'Dedicated rest for recovery'}`
            : `${item.focus} (${formatDurationDisplay(item.duration_target)}, ${item.intensity}, ~${item.load_target} TSS)${item.why ? ` — ${item.why}` : ''}`;
        }).join('\n')
      : todayActuals.length > 0
        ? `Today's training completed (${todayActivitiesSummary}). No further workouts planned today.`
        : currentWorkout
          ? `${currentWorkout.title} (${currentWorkout.duration_minutes}m, ${currentWorkout.intensity}, ~${currentWorkout.tss || 0} TSS) — ${currentWorkout.description}`
          : 'No specific planned workout for today.';

    // Build Days 0..+7 directly from ridesSections so Telegram matches the Upcoming Plan UI 1:1
    const upcomingLines: string[] = [];
    const coveredDates = new Set<string>([todayIso, tomorrowIso]);

    if (todayActuals.length > 0) {
      upcomingLines.push(`• ${chatContextSummary.dayLabel} (TODAY) [${todayIso}]: COMPLETED — ${todayActivitiesSummary}`);
    }
    todayPlannedItems.forEach(item => {
      upcomingLines.push(`• ${chatContextSummary.dayLabel} (TODAY, Planned) [${todayIso}]: ${formatBriefingDayDetail(item)}`);
    });

    const tomorrowChronological = [...ridesSections.sortedTomorrowItems].sort((a, b) => {
      const aAdd = a.dayData?.isAdditionalSession ? 1 : 0;
      const bAdd = b.dayData?.isAdditionalSession ? 1 : 0;
      if (aAdd !== bAdd) return aAdd - bAdd;
      return (a.sessionIdx ?? 0) - (b.sessionIdx ?? 0);
    });
    tomorrowChronological.forEach(item => {
      if (!item.dayData) return;
      const label = item.date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      upcomingLines.push(`• ${label} (TOMORROW) [${tomorrowIso}]: ${formatBriefingDayDetail(item.dayData)}`);
    });

    // ridesSections.sortedFutureItems is sorted descending for UI display; sort ascending chronologically for Telegram
    const futureChronological = [...ridesSections.sortedFutureItems].sort((a, b) => {
      const dateDiff = a.date.getTime() - b.date.getTime();
      if (dateDiff !== 0) return dateDiff;
      const aAdd = a.dayData?.isAdditionalSession ? 1 : 0;
      const bAdd = b.dayData?.isAdditionalSession ? 1 : 0;
      if (aAdd !== bAdd) return aAdd - bAdd;
      return (a.sessionIdx ?? 0) - (b.sessionIdx ?? 0);
    });
    futureChronological.forEach(item => {
      if (!item.dayData) return;
      const dateIso = toLocalDateStr(item.date);
      coveredDates.add(dateIso);
      const label = item.date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      upcomingLines.push(`• ${label} [${dateIso}]: ${formatBriefingDayDetail(item.dayData)}`);
    });

    // Include any further days (offset +8..+21) from weeklyBriefing beyond the 7-day Upcoming Plan card window
    const rawDays = weeklyBriefing?.days || [];
    const dayOffsets: number[] = [];
    let currentOffset = 0;
    let prevDayStr = '';
    rawDays.forEach((d, idx) => {
      if (idx > 0) {
        const curNorm = (d.day || '').trim().toLowerCase();
        const prevNorm = prevDayStr.trim().toLowerCase();
        if (curNorm !== prevNorm) {
          currentOffset += 1;
        }
      }
      dayOffsets.push(currentOffset);
      prevDayStr = d.day || '';
    });

    const extraUpcomingEntries: { offset: number; idx: number; line: string }[] = [];
    rawDays.forEach((d, idx) => {
      const parsedDate = parseBriefingDayDate(d.day, todayMidnight);
      let targetDate: Date;
      let offset: number;
      if (parsedDate) {
        targetDate = parsedDate;
        offset = Math.round((targetDate.getTime() - todayMidnight.getTime()) / 86400000);
      } else {
        offset = dayOffsets[idx];
        targetDate = new Date(todayMidnight);
        targetDate.setDate(todayMidnight.getDate() + offset);
      }
      if (offset <= 7 || offset > 21) return;
      const dateIso = toLocalDateStr(targetDate);
      if (coveredDates.has(dateIso)) return;
      const label = targetDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      extraUpcomingEntries.push({
        offset,
        idx,
        line: `• ${label} [${dateIso}]: ${formatBriefingDayDetail(d)}`
      });
    });

    extraUpcomingEntries.sort((a, b) => (a.offset - b.offset) || (a.idx - b.idx));
    extraUpcomingEntries.forEach(e => upcomingLines.push(e.line));

    const upcomingPlanSummary = upcomingLines.slice(0, 26).join('\n');

    // Format active directives as clean human-readable bullets rather than raw JSON (which can confuse or get truncated)
    let activePlanDirectivesSummary: string | undefined;
    if (planContext) {
      const parsedDirs = parsePlanDirectives(planContext);
      const { active } = pruneExpiredDirectives(parsedDirs, todayIso);
      if (active.length > 0) {
        activePlanDirectivesSummary = active
          .slice(-10)
          .map(d => `• "${d.text}" (requested ${d.requestedAt})`)
          .join('\n');
      }
    }

    const recentActivitiesSummary = [...(activities || [])]
      .filter(isCompletedWorkoutActivity)
      .sort((a, b) => b.start_date_local.localeCompare(a.start_date_local))
      .slice(0, 12)
      .map(a => {
        const dateStr = a.start_date_local.split('T')[0];
        const mins = Math.round((a.moving_time || 0) / 60);
        const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
        const avgW = Math.round(a.average_watts || a.icu_average_watts || 0);
        return `${dateStr}: ${a.name} (${mins}m, ${tss} TSS${avgW > 0 ? `, ${avgW}W` : ''})`;
      })
      .join('\n');

    const latestCurve = powerCurves?.[0];
    const powerCurveSummary = latestCurve
      ? `${latestCurve.year} Bests: ${latestCurve.bests.filter(b => [5, 60, 300, 1200, 3600].includes(b.duration)).map(b => `${b.duration >= 60 ? `${b.duration / 60}m` : `${b.duration}s`}: ${b.watts}W`).join(', ')}`
      : undefined;

    return {
      goal: userGoal || undefined,
      ftp: ftp || undefined,
      readiness: suggestion?.readiness_score ?? stats.readiness,
      recentLoad: stats.total7DayLoad,
      ctl: typeof stats.ctl === 'number' ? Math.round(stats.ctl) : null,
      atl: typeof stats.atl === 'number' ? Math.round(stats.atl) : null,
      form: typeof stats.form === 'number' ? Math.round(stats.form) : null,
      trainingMode,
      methodology: trainingMethodology,
      supplementaryDisciplines,
      dayLabel: chatContextSummary.dayLabel,
      todayIso,
      tomorrowDateStr: tomorrowIso,
      yesterdayDateStr: yesterdayIso,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      todayActivitiesSummary,
      todayPlannedSummary,
      upcomingPlanSummary: upcomingPlanSummary || undefined,
      activePlanDirectivesSummary,
      yesterdaySummary,
      recentActivitiesSummary: recentActivitiesSummary || undefined,
      powerCurveSummary,
      preferredModel: preferredChatModel,
      recentMessages: isChatLoadingRef.current
        ? undefined
        : messages
            .filter(m => m.text && m.text.trim().length > 0 && !m.isStreaming)
            .slice(-24)
            .map(m => ({
              id: m.id,
              role: m.role,
              text: m.text.trim(),
              timestamp: m.timestamp,
              source: m.source === 'telegram' ? 'telegram' as const : 'web' as const
            }))
    };
  }, [
    activities,
    ridesSections,
    currentWorkout,
    weeklyBriefing,
    powerCurves,
    userGoal,
    ftp,
    suggestion,
    stats,
    trainingMode,
    trainingMethodology,
    supplementaryDisciplines,
    chatContextSummary,
    planContext,
    preferredChatModel,
    messages
  ]);
  buildTelegramContextPayloadRef.current = buildTelegramContextPayload;

  const refreshTelegramStatus = useCallback(async () => {
    if (!currentUser) {
      setTelegramStatus(null);
      setTelegramStatusError(null);
      return;
    }
    setTelegramStatusLoading(true);
    setTelegramStatusError(null);
    try {
      const snap = await fetchTelegramStatus();
      setTelegramStatus(snap);
    } catch (err: any) {
      setTelegramStatusError(err?.message || 'Unable to load Telegram status.');
    } finally {
      setTelegramStatusLoading(false);
    }
  }, [currentUser]);

  const handleTelegramLinkConfirmed = useCallback(async (link: TelegramLinkMetadata) => {
    if (!currentUser) return;
    const isSame = telegramLinkMeta?.chatId === link.chatId && telegramLinkMeta?.username === link.username;
    setTelegramLinkMeta(link);
    if (!isSame) {
      await saveUserCloudProfile(currentUser.uid, {
        telegramChatId: link.chatId,
        telegramUsername: link.username || null,
        telegramFirstName: link.firstName || null,
        telegramLinkedAt: link.linkedAt
      });
    }
  }, [currentUser, telegramLinkMeta]);

  const handleTelegramUnlinked = useCallback(async () => {
    setTelegramLinkMeta(null);
    telegramHydratedRef.current = null;
    if (currentUser) {
      await saveUserCloudProfile(currentUser.uid, {
        telegramChatId: null,
        telegramUsername: null,
        telegramFirstName: null,
        telegramLinkedAt: null
      });
    }
  }, [currentUser]);

  const runTelegramSync = useCallback(async (
    includeContext = true,
    throwOnError = false,
    options?: { notifyPlanUpdate?: boolean; planChangeSummary?: string }
  ) => {
    if (!currentUser) return;
    if (telegramSyncInFlightRef.current) {
      if (includeContext) {
        telegramPendingContextSyncRef.current = true;
      }
      if (options?.notifyPlanUpdate) {
        telegramPendingPlanNotifyRef.current = {
          summary: options.planChangeSummary,
          requestedAt: Date.now()
        };
      }
      if (throwOnError) {
        throw new Error('A Telegram sync is already in progress. Please try again in a second.');
      }
      return;
    }
    telegramSyncInFlightRef.current = true;
    try {
      const payload = includeContext ? buildTelegramContextPayload() : undefined;
      const result = await syncTelegramBridge({
        context: payload,
        ...(options?.notifyPlanUpdate
          ? { notifyPlanUpdate: true, planChangeSummary: options.planChangeSummary }
          : {})
      });

      if (result.linked && result.link && !telegramLinkMeta?.chatId) {
        setTelegramLinkMeta(result.link);
      }

      const ackMessageIds: string[] = [];
      const ackActionIds: string[] = [];
      const activeUid = currentUser.uid;

      const clearAction = (result.actions || []).find(a => a.type === 'clear_chat');
      const clearTs = clearAction
        ? (Number(clearAction.payload) || clearAction.timestamp || Date.now())
        : 0;

      if (clearAction) {
        safeSetItem(getChatClearedKey(activeUid), String(clearTs));
      }

      const incomingMessages = result.messages || [];
      if (incomingMessages.length > 0) {
        ackMessageIds.push(...incomingMessages.map(m => m.id));
      }

      if (clearAction || incomingMessages.length > 0) {
        setMessages(prev => {
          const base = clearAction
            ? prev.filter(m => (m.timestamp || 0) > clearTs)
            : prev;

          const existingIds = new Set(base.map(m => m.id).filter(Boolean));
          const hasMatchingTurn = (target: { id?: string; role: 'user' | 'model'; text: string; timestamp?: number }) => {
            if (target.id && existingIds.has(target.id)) return true;
            const normText = target.text.trim();
            const targetTs = target.timestamp || 0;
            return base.some(existing =>
              existing.role === target.role &&
              existing.text.trim() === normText &&
              (!targetTs || !existing.timestamp || Math.abs(existing.timestamp - targetTs) <= 15000)
            );
          };

          const fresh = incomingMessages
            .filter(m => (!clearAction || (m.timestamp || 0) > clearTs) && !hasMatchingTurn(m))
            .map(m => ({
              id: m.id,
              role: m.role,
              text: m.text,
              timestamp: m.timestamp,
              source: 'telegram' as const
            }));

          const didClearChange = Boolean(clearAction && base.length !== prev.length);
          if (!didClearChange && fresh.length === 0 && !clearAction) {
            return prev;
          }

          const merged = [...base, ...fresh]
            .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
            .slice(-50);

          const serialized = JSON.stringify(merged);
          safeSetItem(getChatStorageKey(activeUid), serialized);
          saveUserCloudProfile(activeUid, { chatHistoryJson: serialized }).catch(() => {});
          return merged;
        });
      }

      if (result.actions && result.actions.length > 0) {
        for (const action of result.actions) {
          ackActionIds.push(action.id);
          if (action.type === 'add_workout' && action.payload) {
            await Promise.resolve(handleAddWorkoutFromChat(action.payload)).catch(console.error);
          } else if (action.type === 'update_plan' && action.payload) {
            handleAddTweakFromApp(action.payload, undefined, false);
          }
        }
      }

      if (ackMessageIds.length > 0 || ackActionIds.length > 0) {
        await syncTelegramBridge({ ackMessageIds, ackActionIds }).catch(() => {});
      }
    } catch (err) {
      if (throwOnError) {
        throw err;
      }
      // Quietly ignore transient background sync failures
    } finally {
      telegramSyncInFlightRef.current = false;
      if (telegramPendingPlanNotifyRef.current || telegramPendingContextSyncRef.current) {
        const pendingNotify = telegramPendingPlanNotifyRef.current;
        telegramPendingPlanNotifyRef.current = null;
        telegramPendingContextSyncRef.current = false;
        setTimeout(() => {
          void runTelegramSync(
            true,
            false,
            pendingNotify ? { notifyPlanUpdate: true, planChangeSummary: pendingNotify.summary } : undefined
          );
        }, 50);
      }
    }
  }, [currentUser, telegramLinkMeta?.chatId, buildTelegramContextPayload, handleAddWorkoutFromChat, handleAddTweakFromApp]);

  // Hydrate server Telegram bridge when signed in and link metadata is available
  useEffect(() => {
    if (!currentUser) {
      telegramHydratedRef.current = null;
      return;
    }
    const hydrateKey = `${currentUser.uid}:${telegramLinkMeta?.chatId || 'none'}`;
    if (telegramHydratedRef.current === hydrateKey) return;
    telegramHydratedRef.current = hydrateKey;
    hydrateTelegramBridge(telegramLinkMeta, buildTelegramContextPayload())
      .then(snap => {
        setTelegramStatus(snap);
        if (snap?.linked && snap.link && !telegramLinkMeta?.chatId) {
          setTelegramLinkMeta(snap.link);
        }
      })
      .catch(() => {});
  }, [currentUser, telegramLinkMeta, buildTelegramContextPayload]);

  // Refresh Telegram status when opening the Telegram settings panel
  useEffect(() => {
    if (activeTab === 'settings' && settingsView === 'telegram') {
      refreshTelegramStatus();
    }
  }, [activeTab, settingsView, refreshTelegramStatus]);

  // Keep Telegram training plan & coaching context fresh immediately after any plan/activity/profile update
  // Explicit plan mutations flush with 0ms debounce and trigger a real-time Telegram push message.
  useEffect(() => {
    if (!currentUser || !telegramLinkMeta?.chatId) return;
    if (telegramPendingPlanNotifyRef.current) {
      const pending = telegramPendingPlanNotifyRef.current;
      telegramPendingPlanNotifyRef.current = null;
      void runTelegramSync(true, false, {
        notifyPlanUpdate: true,
        planChangeSummary: pending.summary
      });
      return;
    }
    const debounce = setTimeout(() => {
      void runTelegramSync(true);
    }, 250);
    return () => clearTimeout(debounce);
  }, [
    currentUser,
    telegramLinkMeta?.chatId,
    userGoal,
    ftp,
    weeklyBriefing,
    ridesSections,
    currentDateKey,
    generatedWeeks,
    planContext,
    suggestion,
    activities,
    trainingMode,
    trainingMethodology,
    supplementaryDisciplines,
    telegramPlanChangeTick,
    runTelegramSync
  ]);

  // Push finalized web chat turns to Telegram memory quickly after sending/receiving finishes
  useEffect(() => {
    if (!currentUser || !telegramLinkMeta?.chatId || isChatLoading) return;
    const debounce = setTimeout(() => {
      void runTelegramSync(true);
    }, 400);
    return () => clearTimeout(debounce);
  }, [currentUser, telegramLinkMeta?.chatId, messages, isChatLoading, runTelegramSync]);

  // Sync immediately when opening the Chat tab, returning to the window, or unhiding the tab
  useEffect(() => {
    if (!currentUser || !telegramLinkMeta?.chatId) return;
    if (activeTab === 'chat' && document.visibilityState === 'visible') {
      void runTelegramSync(!isChatLoadingRef.current);
    }
  }, [currentUser, telegramLinkMeta?.chatId, activeTab, runTelegramSync]);

  useEffect(() => {
    if (!currentUser || !telegramLinkMeta?.chatId) return;
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void runTelegramSync(!isChatLoadingRef.current);
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [currentUser, telegramLinkMeta?.chatId, runTelegramSync]);

  useEffect(() => {
    if (!currentUser || !telegramLinkMeta?.chatId) return;
    const pollMs = activeTab === 'chat' ? 3000 : 8000;
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void runTelegramSync(false);
      }
    }, pollMs);
    return () => clearInterval(interval);
  }, [currentUser, telegramLinkMeta?.chatId, activeTab, runTelegramSync]);

  const renderInsightsContent = (variant: 'modal' | 'inline' = 'modal') => {
    const now = new Date();
    const currentYear = now.getFullYear();

    let stepperNode: React.ReactNode = null;
    if (insightsPeriod === 'week') {
      const canGoForward = selectedWeekOffset < 0;
      let title: string;
      let subtitle: string;
      if (selectedWeekOffset === 0) {
        const currIso = getISOWeekNumber(now);
        title = 'Last 7 Days';
        subtitle = `Week ${currIso.week} · Rolling 7d`;
      } else {
        const calendarOffset = selectedWeekOffset + 1;
        const { start: weekStart, end: weekEnd } = getWeekRange(calendarOffset);
        const iso = getISOWeekNumber(weekStart);
        title = iso.year !== currentYear ? `Week ${iso.week} (${iso.year})` : `Week ${iso.week}`;
        const startDay = weekStart.getDate();
        const endDay = weekEnd.getDate();
        const startMonth = weekStart.toLocaleDateString('en-US', { month: 'short' });
        const endMonth = weekEnd.toLocaleDateString('en-US', { month: 'short' });
        const year = weekEnd.getFullYear();
        subtitle = startMonth === endMonth
          ? `${startMonth} ${startDay} – ${endDay}, ${year}`
          : `${startMonth} ${startDay} – ${endMonth} ${endDay}, ${year}`;
      }
      stepperNode = (
        <div className="flex items-center justify-between px-2 py-1.5 bg-white/[0.02] border border-white/[0.06] rounded-xl">
          <button
            type="button"
            onClick={() => setSelectedWeekOffset(w => w - 1)}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Previous Week"
          >
            <ChevronLeft size={14} />
          </button>
          <div className="flex flex-col items-center justify-center min-w-0 px-2 text-center">
            <span className="text-xs font-bold text-white font-mono tabular-nums leading-tight">{title}</span>
            <span className="text-[10px] text-slate-400 font-medium leading-tight">{subtitle}</span>
          </div>
          <div className="flex items-center gap-1">
            {selectedWeekOffset !== 0 && (
              <button
                type="button"
                onClick={() => setSelectedWeekOffset(0)}
                className="px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 rounded transition-all cursor-pointer whitespace-nowrap"
                title="Back to rolling 7 days"
              >
                Now
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedWeekOffset(w => Math.min(0, w + 1))}
              disabled={!canGoForward}
              className={`p-1.5 rounded-lg transition-colors ${
                canGoForward
                  ? 'text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer'
                  : 'text-slate-600 opacity-25 cursor-not-allowed'
              }`}
              title="Next Week"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      );
    } else if (insightsPeriod === 'month') {
      const canGoForward = selectedMonthOffset < 0;
      let title: string;
      let subtitle: string;
      if (selectedMonthOffset === 0) {
        title = 'Last 30 Days';
        subtitle = 'Rolling 30 days';
      } else {
        const calendarOffset = selectedMonthOffset + 1;
        const { start: monthStart, end: monthEnd } = getMonthRange(calendarOffset);
        title = monthStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
        subtitle = `${monthStart.toLocaleDateString('en-US', { month: 'short' })} 1 – ${monthEnd.getDate()}, ${monthStart.getFullYear()}`;
      }
      stepperNode = (
        <div className="flex items-center justify-between px-2 py-1.5 bg-white/[0.02] border border-white/[0.06] rounded-xl">
          <button
            type="button"
            onClick={() => setSelectedMonthOffset(m => m - 1)}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Previous Month"
          >
            <ChevronLeft size={14} />
          </button>
          <div className="flex flex-col items-center justify-center min-w-0 px-2 text-center">
            <span className="text-xs font-bold text-white font-mono tabular-nums leading-tight">{title}</span>
            <span className="text-[10px] text-slate-400 font-medium leading-tight">{subtitle}</span>
          </div>
          <div className="flex items-center gap-1">
            {selectedMonthOffset !== 0 && (
              <button
                type="button"
                onClick={() => setSelectedMonthOffset(0)}
                className="px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 rounded transition-all cursor-pointer whitespace-nowrap"
                title="Back to rolling 30 days"
              >
                Now
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedMonthOffset(m => Math.min(0, m + 1))}
              disabled={!canGoForward}
              className={`p-1.5 rounded-lg transition-colors ${
                canGoForward
                  ? 'text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer'
                  : 'text-slate-600 opacity-25 cursor-not-allowed'
              }`}
              title="Next Month"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      );
    } else if (insightsPeriod === 'season') {
      const canGoForward = selectedSeasonYear < currentYear;
      stepperNode = (
        <div className="flex items-center justify-between px-2 py-1.5 bg-white/[0.02] border border-white/[0.06] rounded-xl">
          <button
            type="button"
            onClick={() => setSelectedSeasonYear(y => y - 1)}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/[0.06] transition-colors cursor-pointer"
            title="Previous Season"
          >
            <ChevronLeft size={14} />
          </button>
          <div className="flex flex-col items-center justify-center min-w-0 px-2 text-center">
            <span className="text-xs font-bold text-white font-mono tabular-nums leading-tight">Season {selectedSeasonYear}</span>
            <span className="text-[10px] text-slate-400 font-medium leading-tight">
              {selectedSeasonYear === currentYear ? 'Current season' : 'Complete year'}
            </span>
          </div>
          <div className="flex items-center gap-1">
            {selectedSeasonYear !== currentYear && (
              <button
                type="button"
                onClick={() => setSelectedSeasonYear(currentYear)}
                className="px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-emerald-400 hover:text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 rounded transition-all cursor-pointer whitespace-nowrap"
                title="Back to current season"
              >
                Now
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedSeasonYear(y => Math.min(currentYear, y + 1))}
              disabled={!canGoForward}
              className={`p-1.5 rounded-lg transition-colors ${
                canGoForward
                  ? 'text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer'
                  : 'text-slate-600 opacity-25 cursor-not-allowed'
              }`}
              title="Next Season"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      );
    } else {
      stepperNode = (
        <div className="flex items-center justify-center px-2 py-2 bg-white/[0.02] border border-white/[0.06] rounded-xl">
          <span className="text-[11px] font-medium text-slate-400">
            {insightsPeriod === '6months' ? 'Rolling past 180 days of activity' : 'Rolling past 365 days of activity'}
          </span>
        </div>
      );
    }

    let cutoff: Date, endCutoff: Date, weeks: number;
    if (insightsPeriod === 'week') {
      if (selectedWeekOffset === 0) {
        cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        endCutoff = now;
        weeks = 1;
      } else {
        const calendarOffset = selectedWeekOffset + 1;
        const { start: weekStart, end: weekEnd } = getWeekRange(calendarOffset);
        cutoff = weekStart;
        endCutoff = weekEnd;
        weeks = 1;
      }
    } else if (insightsPeriod === 'month') {
      if (selectedMonthOffset === 0) {
        cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        endCutoff = now;
        weeks = 30 / 7;
      } else {
        const calendarOffset = selectedMonthOffset + 1;
        const { start: monthStart, end: monthEnd } = getMonthRange(calendarOffset);
        cutoff = monthStart;
        endCutoff = monthEnd;
        const effectiveEnd = endCutoff.getTime() > now.getTime() ? now : endCutoff;
        const activeDays = Math.max(1, (effectiveEnd.getTime() - cutoff.getTime()) / (24 * 60 * 60 * 1000));
        weeks = Math.max(1, activeDays / 7);
      }
    } else if (insightsPeriod === 'season') {
      cutoff = new Date(selectedSeasonYear, 0, 1, 0, 0, 0, 0);
      endCutoff = new Date(selectedSeasonYear, 11, 31, 23, 59, 59, 999);
      const effectiveEnd = endCutoff.getTime() > now.getTime() ? now : endCutoff;
      const activeDays = Math.max(1, (effectiveEnd.getTime() - cutoff.getTime()) / (24 * 60 * 60 * 1000));
      weeks = Math.max(1, activeDays / 7);
    } else {
      const daysMap = { '6months': 180, year: 365 };
      const days = daysMap[insightsPeriod];
      cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      endCutoff = now;
      weeks = days / 7;
    }

    const filtered = (activities || []).filter(a => {
      const d = new Date(a.start_date_local);
      return d >= cutoff && d <= endCutoff;
    });

    const formatThousand = (val: number | string, decimals: number = 0) => {
      const num = typeof val === 'number' ? val : parseFloat(val as string);
      if (isNaN(num)) return val;
      const fixed = num.toFixed(decimals);
      const parts = fixed.split('.');
      parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
      return parts.join(',');
    };

    const totalHoursNum = filtered.reduce((acc, a) => acc + (a.moving_time || 0), 0) / 3600;
    const totalHours = formatThousand(totalHoursNum, 1);
    const rawTotalTss = Math.round(filtered.reduce((acc, a) => acc + (a.icu_training_load || a.icu_tss || 0), 0));
    const totalTss = formatThousand(rawTotalTss);
    const avgTssPerWeek = formatThousand(Math.round(rawTotalTss / Math.max(1, weeks)));
    const totalDistKmNum = filtered.reduce((acc, a) => acc + (a.distance || 0), 0) / 1000;
    const totalDistKm = formatThousand(totalDistKmNum, 0);

    const getNormalizedPower = (a: any): number => {
      if (!a) return 0;
      if (typeof a.icu_weighted_avg_watts === 'number' && a.icu_weighted_avg_watts > 0) return Math.round(a.icu_weighted_avg_watts);
      if (typeof a.weighted_average_watts === 'number' && a.weighted_average_watts > 0) return Math.round(a.weighted_average_watts);
      if (typeof a.icu_weighted_average_watts === 'number' && a.icu_weighted_average_watts > 0) return Math.round(a.icu_weighted_average_watts);
      if (typeof a.normalized_power === 'number' && a.normalized_power > 0) return Math.round(a.normalized_power);
      if (typeof a.np === 'number' && a.np > 0) return Math.round(a.np);
      const avgP = a.average_watts || a.icu_average_watts || 0;
      if (avgP > 0 && typeof a.icu_variability_index === 'number' && a.icu_variability_index > 0) {
        return Math.round(avgP * a.icu_variability_index);
      }
      return 0;
    };

    const powerActivities = filtered.filter(a => (a.average_watts && a.average_watts > 0) || (a.icu_average_watts && a.icu_average_watts > 0));
    const avgWattsVal = powerActivities.length > 0
      ? Math.round(powerActivities.reduce((acc, a) => acc + (a.average_watts || a.icu_average_watts || 0), 0) / powerActivities.length)
      : 0;

    const npActivities = filtered.filter(a => getNormalizedPower(a) > 0);
    const avgNpVal = npActivities.length > 0
      ? Math.round(npActivities.reduce((acc, a) => acc + getNormalizedPower(a), 0) / npActivities.length)
      : 0;

    const hrActivities = filtered.filter(a => a.average_heartrate && a.average_heartrate > 0);
    const avgHrVal = hrActivities.length > 0
      ? Math.round(hrActivities.reduce((acc, a) => acc + (a.average_heartrate || 0), 0) / hrActivities.length)
      : 0;

    const efActivities = filtered.filter(a => {
      if (typeof a.icu_efficiency_factor === 'number' && a.icu_efficiency_factor > 0) return true;
      const np = getNormalizedPower(a) || (a.average_watts || a.icu_average_watts || 0);
      const hr = a.average_heartrate || 0;
      return np > 0 && hr > 0;
    });

    const avgEfVal = efActivities.length > 0
      ? efActivities.reduce((acc, a) => {
          if (typeof a.icu_efficiency_factor === 'number' && a.icu_efficiency_factor > 0) {
            return acc + a.icu_efficiency_factor;
          }
          const np = getNormalizedPower(a) || (a.average_watts || a.icu_average_watts || 0);
          const hr = a.average_heartrate || 1;
          return acc + (np / hr);
        }, 0) / efActivities.length
      : 0;

    const avgEf = avgEfVal > 0 ? formatThousand(avgEfVal, 2) : '—';

    return (
      <div className="space-y-3">
        <div className="flex flex-col gap-2">
          <div className="flex p-0.5 bg-white/[0.02] border border-white/[0.06] rounded-xl">
            {(['week', 'month', '6months', 'year', 'season'] as const).map((period) => (
              <button
                key={period}
                type="button"
                onClick={() => setInsightsPeriod(period)}
                className={`flex-1 py-1.5 rounded-lg text-[9.5px] font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                  insightsPeriod === period
                    ? 'bg-white/10 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {period === 'week' ? 'Week' : period === 'month' ? 'Month' : period === '6months' ? '6M' : period === 'season' ? 'Season' : '1Y'}
              </button>
            ))}
          </div>
          {stepperNode}
        </div>

        <div className={`grid gap-2.5 ${variant === 'modal' ? 'grid-cols-2 md:grid-cols-3' : 'grid-cols-2'}`}>
          <div className="p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-0.5">
            <span className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider block">Total Volume</span>
            <p className="text-base sm:text-lg font-bold text-white font-mono tabular-nums leading-tight">{totalHours}h</p>
            <span className="text-[10px] text-slate-500 block truncate tabular-nums">{filtered.length} activities logged</span>
          </div>
          <div className="p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-0.5">
            <span className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider block">Training Load</span>
            <p className="text-base sm:text-lg font-bold text-amber-400 font-mono tabular-nums leading-tight">{totalTss} TSS</p>
            <span className="text-[10px] text-slate-500 block truncate tabular-nums">
              {insightsPeriod === 'week'
                ? (selectedWeekOffset === 0 ? 'Last 7 days load' : 'Weekly total load')
                : (insightsPeriod === 'month' && selectedMonthOffset === 0 ? 'Rolling 30 days load' : `${avgTssPerWeek} TSS / wk`)}
            </span>
          </div>
          <div className="p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-0.5">
            <span className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider block">Distance</span>
            <p className="text-base sm:text-lg font-bold text-cyan-400 font-mono tabular-nums leading-tight">{totalDistKm} km</p>
            <span className="text-[10px] text-slate-500 block truncate">Distance covered</span>
          </div>
          <div className="p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-0.5">
            <span className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider block">Power (Avg / NP)</span>
            <p className="text-base sm:text-lg font-bold text-emerald-400 font-mono tabular-nums truncate leading-tight">
              {avgWattsVal ? `${formatThousand(avgWattsVal)}W` : '—'}
              <span className="text-slate-500 font-normal text-xs mx-1">/</span>
              <span className="text-emerald-300">{avgNpVal ? `${formatThousand(avgNpVal)}W` : '—'}</span>
            </p>
            <span className="text-[10px] text-slate-500 block truncate">Average / Normalized</span>
          </div>
          <div className="p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-0.5">
            <span className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider block">Avg Heart Rate</span>
            <p className="text-base sm:text-lg font-bold text-rose-400 font-mono tabular-nums leading-tight">
              {avgHrVal ? `${formatThousand(avgHrVal)} bpm` : '—'}
            </p>
            <span className="text-[10px] text-slate-500 block truncate tabular-nums">{hrActivities.length} sessions with HR</span>
          </div>
          <div className="p-3 bg-white/[0.02] border border-white/[0.06] rounded-xl space-y-0.5">
            <span className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider block">Efficiency Factor</span>
            <p className="text-base sm:text-lg font-bold text-violet-400 font-mono tabular-nums leading-tight">{avgEf}</p>
            <span className="text-[10px] text-slate-500 block truncate">NP / HR ratio</span>
          </div>
        </div>
      </div>
    );
  };

  const renderRiderProfileSection = () => (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-300">
      {isLoadingProfile ? (
        <div className="glass-card p-12 rounded-[2rem] flex flex-col items-center justify-center text-center">
          <div className="w-10 h-10 rounded-full border-t-2 border-emerald-500 animate-spin mb-4" />
          <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest">Generating Profile...</p>
          <p className="text-[9px] text-slate-500 font-medium mt-1">Analyzing performance trends</p>
        </div>
      ) : userProfile ? (
        <div className="space-y-4">
          {/* Navigation Tabs: DNA / Power Curve / Aerobic Decoupling */}
          <div className="flex bg-white/[0.02] p-1 rounded-xl border border-white/[0.06] gap-1">
            <button
              type="button"
              onClick={() => setRiderProfileTab("dna")}
              className={`flex-1 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                riderProfileTab === "dna"
                  ? "bg-white/10 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              DNA Profile
            </button>
            <button
              type="button"
              onClick={() => setRiderProfileTab("power")}
              className={`flex-1 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                riderProfileTab === "power"
                  ? "bg-white/10 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Power Curve
            </button>
            <button
              type="button"
              onClick={() => setRiderProfileTab("aerobic")}
              className={`flex-1 py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                riderProfileTab === "aerobic"
                  ? "bg-white/10 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Aerobic
            </button>
          </div>

          {riderProfileTab === "dna" && (
            <div className="space-y-3 animate-in fade-in duration-200">
              <div className="bg-white/[0.02] p-4 rounded-xl border border-white/[0.06] space-y-1.5">
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                  Cyclist Archetype
                </span>
                <h3 className="text-base font-bold text-white uppercase tracking-tight">
                  {userProfile.athlete_type}
                </h3>
                <p className="text-xs sm:text-[13px] text-slate-300 leading-relaxed font-normal">
                  {condenseText(userProfile.rider_story, 2) ||
                    `You possess a strong physiological footprint with high aerobic endurance potential.`}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-2">
                  <span className="text-[9.5px] font-bold text-slate-300 uppercase tracking-wider block">
                    Core Strengths
                  </span>
                  <div className="space-y-1.5">
                    {(userProfile.strengths || ["High aerobic volume capacity", "Steady sub-threshold endurance", "Consistent weekly training"]).slice(0, 3).map((s, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-[11px] text-slate-300">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                        <span className="truncate">{condenseBullet(s, 8)}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-2">
                  <span className="text-[9.5px] font-bold text-slate-300 uppercase tracking-wider block">
                    Focus Areas
                  </span>
                  <div className="space-y-1.5">
                    {(userProfile.areas_for_improvement || ["VO2 max peak power", "Anaerobic repeatability", "High-intensity bursts"]).slice(0, 3).map((a, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-[11px] text-slate-300">
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
                        <span className="truncate">{condenseBullet(a, 8)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {userProfile.recommended_focus && (
                <div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-1">
                  <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                    Training Focus
                  </span>
                  <p className="text-xs text-slate-200 font-medium leading-relaxed">
                    {condenseText(userProfile.recommended_focus, 1)}
                  </p>
                </div>
              )}

              {(userProfile.effective_methods || userProfile.ineffective_methods) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {userProfile.effective_methods && userProfile.effective_methods.length > 0 && (
                    <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-1.5">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                        What Works
                      </span>
                      <ul className="space-y-1 text-[11px] text-slate-300">
                        {userProfile.effective_methods.slice(0, 2).map((m, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="text-emerald-400 shrink-0">•</span>
                            <span>{condenseBullet(m, 10)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {userProfile.ineffective_methods && userProfile.ineffective_methods.length > 0 && (
                    <div className="p-3 rounded-xl bg-white/[0.02] border border-white/[0.06] space-y-1.5">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                        To Avoid
                      </span>
                      <ul className="space-y-1 text-[11px] text-slate-300">
                        {userProfile.ineffective_methods.slice(0, 2).map((m, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="text-rose-400 shrink-0">•</span>
                            <span>{condenseBullet(m, 10)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {riderProfileTab === "power" && (
            <div className="animate-in fade-in duration-200">
              <RiderPowerCurve
                powerCurves={powerCurves || []}
                athleteType={userProfile.athlete_type}
                ftp={ftp || undefined}
              />
            </div>
          )}

          {riderProfileTab === "aerobic" && (
            <div className="animate-in fade-in duration-200">
              <AerobicEfficiencyDecouplingChart
                activities={activities || []}
                ftp={ftp || undefined}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="glass-card p-10 rounded-[2rem] text-center border border-white/5">
          <p className="text-xs text-slate-400 font-medium">Not enough data to form an assessment yet.</p>
        </div>
      )}
    </div>
  );

  if (loading && (!activities || activities.length === 0)) return (
    <div className="fixed inset-0 flex flex-col items-center justify-center p-8 bg-transparent">
      <div className="premium-bg"></div>
      <div className="w-8 h-8 border-2 border-emerald-500/10 border-t-emerald-500 rounded-full animate-spin mb-4"></div>
      <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">Syncing Engine...</p>
    </div>
  );

  const hasData = Boolean(activities && activities.length > 0);

  if (!creds || (!hasData && syncError)) return (
    <div className="fixed inset-0 flex flex-col p-6 justify-center items-center overflow-y-auto">
      <div className="premium-bg"></div>
      <div className="glass-card w-full max-w-sm md:max-w-3xl lg:max-w-4xl p-6 md:p-8 lg:p-10 rounded-[2rem] my-auto">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-10 items-center">
          <div className="md:col-span-6 text-center md:text-left space-y-4">
            <div className="w-12 h-12 bg-emerald-500/10 rounded-2xl flex items-center justify-center mx-auto md:mx-0 border border-emerald-500/20">
              <CyclistIcon size={24} className="text-emerald-400" />
            </div>
            <div>
              <h1 className="text-3xl md:text-4xl font-black text-white italic mb-1.5 tracking-tight">
                wa<span className="text-emerald-400">TT</span>son
              </h1>
              <p className="text-[11px] text-emerald-400/90 uppercase tracking-widest font-bold">
                Intelligent Cycling & Endurance Coaching
              </p>
            </div>
            <p className="hidden md:block text-sm text-slate-300 leading-relaxed max-w-md">
              Sync your Intervals.icu or Strava training log to calibrate weekly volume, inspect ride power intervals, and adapt workouts to your daily readiness.
            </p>
            <div className="hidden md:flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400 pt-1">
              <span>Adaptive 7-day schedules</span>
              <span aria-hidden="true">·</span>
              <span>Power & decoupling analytics</span>
              <span aria-hidden="true">·</span>
              <span>Calendar push sync</span>
            </div>
          </div>

          <div className="md:col-span-6 space-y-3.5 text-center">
            <FirebaseAuthCard
              currentUser={currentUser}
              cloudSyncStatus={cloudSyncStatus}
              lastSyncedAt={lastSyncedAt}
              compact={true}
            />

            <div className="flex items-center gap-2 pt-1 pb-0.5">
              <div className="flex-1 h-px bg-white/10" />
              <span className="text-[9px] uppercase tracking-widest text-slate-500 font-bold">
                Training Account Connection
              </span>
              <div className="flex-1 h-px bg-white/10" />
            </div>

            {syncError && (
              <div className="p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-[10px] text-rose-400 font-bold leading-tight">
                {syncError}
              </div>
            )}
            <div className="space-y-2">
              <button
                onClick={() => handleOAuthConnect('strava')}
                className="w-full bg-orange-600 hover:bg-orange-500 text-white font-bold py-3.5 rounded-xl text-xs uppercase tracking-widest active:scale-95 transition-all shadow-xl cursor-pointer"
              >
                Connect Strava
              </button>
              <button
                onClick={() => handleOAuthConnect('intervals')}
                className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-3.5 rounded-xl text-xs uppercase tracking-widest active:scale-95 transition-all shadow-xl cursor-pointer"
              >
                Connect Intervals.icu
              </button>
            </div>
            <button
              onClick={() => loadData({ apiKey: 'demo', athleteId: '0', provider: 'intervals' }, true)}
              className="w-full bg-white/5 hover:bg-white/10 text-slate-400 hover:text-slate-200 font-bold py-3 rounded-xl text-[10px] uppercase tracking-widest active:scale-95 transition-all border border-white/5 cursor-pointer"
            >
              Explore Demo Mode
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  const navItems: { id: 'dashboard' | 'rides' | 'chat' | 'settings'; icon: React.ComponentType<{ size?: number; className?: string }>; label: string }[] = [
    { id: 'dashboard', icon: LayoutDashboard, label: 'Overview' },
    { id: 'rides', icon: trainingMode === 'cycling' ? Bike : ActivityIcon, label: trainingMode === 'cycling' ? 'Rides' : 'Training' },
    { id: 'chat', icon: MessageSquare, label: 'waTTson' },
    { id: 'settings', icon: User, label: 'Profile' }
  ];

  const desktopHeaderTitle = activeTab === 'dashboard'
    ? 'Overview'
    : activeTab === 'rides'
      ? (trainingMode === 'cycling' ? 'Rides & Training Plan' : 'Training & Schedule')
      : activeTab === 'chat'
        ? 'waTTson Coach'
        : effectiveDesktopSettingsView === 'rider_profile'
          ? 'Profile · Rider Assessment'
          : effectiveDesktopSettingsView === 'ftp'
            ? 'Profile · Engine Benchmark'
            : effectiveDesktopSettingsView === 'goal'
              ? 'Profile · Goal & Ambition'
              : effectiveDesktopSettingsView === 'training_method'
                ? 'Profile · Training Setup'
                : effectiveDesktopSettingsView === 'workout_library'
                  ? 'Profile · Workout Library'
                  : 'Profile · App Versions';

  return (
    <div
      className="fixed inset-0 flex flex-col md:flex-row overflow-hidden bg-transparent w-full"
    >
      <div className="premium-bg"></div>

      {/* Desktop & Tablet Sidebar Navigation Rail */}
      <aside className="hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col border-r border-white/[0.06] bg-[#06090f]/85 backdrop-blur-xl z-30">
        {/* Brand Header */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.06] shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="flex items-center gap-2.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 rounded-lg"
          >
            <div className="w-9 h-9 rounded-xl bg-white/[0.04] border border-white/[0.08] flex shrink-0 items-center justify-center relative overflow-hidden">
              <CyclistIcon size={19} className="text-emerald-400" />
            </div>
            <span className="text-lg font-bold text-white tracking-tight leading-none whitespace-nowrap">
              wa<span className="text-emerald-400">TT</span>son
            </span>
          </button>
          {isSyncing && <RotateCcw size={13} className="animate-spin text-emerald-400 shrink-0" />}
        </div>

        {/* Navigation Links */}
        <nav aria-label="Primary navigation" className="p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 ${
                  isActive
                    ? 'bg-emerald-500/12 border border-emerald-500/25 text-emerald-300 font-semibold'
                    : 'border border-transparent text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] font-medium'
                }`}
              >
                <Icon size={17} className={isActive ? 'text-emerald-400 shrink-0' : 'text-slate-400 shrink-0'} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Live Telemetry Snapshot */}
        <div className="mx-3 mt-2 p-3.5 rounded-2xl bg-white/[0.02] border border-white/[0.06] space-y-3">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
            <span>Athlete Snapshot</span>
            <button
              type="button"
              onClick={() => { setActiveTab('settings'); setSettingsView('training_method'); }}
              className="text-emerald-400 hover:text-emerald-300 capitalize cursor-pointer whitespace-nowrap"
            >
              {trainingMode}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5 pt-1 border-t border-white/[0.05]">
            <button
              type="button"
              onClick={() => { setActiveTab('settings'); setSettingsView('ftp'); }}
              className="text-left group cursor-pointer"
            >
              <span className="text-[10px] text-slate-500 block">FTP</span>
              <span className="text-sm font-bold text-white font-mono tabular-nums group-hover:text-emerald-400 transition-colors">
                {ftp ? `${ftp}W` : '—'}
              </span>
            </button>
            <div className="text-left">
              <span className="text-[10px] text-slate-500 block">Form (TSB)</span>
              <span className={`text-sm font-bold font-mono tabular-nums ${stats.form >= 5 ? 'text-emerald-400' : stats.form < -25 ? 'text-rose-400' : stats.form < -10 ? 'text-amber-400' : 'text-slate-200'}`}>
                {stats.form > 0 ? `+${stats.form}` : stats.form}
              </span>
            </div>
            <div className="text-left">
              <span className="text-[10px] text-slate-500 block">7D Volume</span>
              <span className="text-sm font-bold text-slate-200 font-mono tabular-nums">
                {stats.total7DayTime}h
              </span>
            </div>
            <div className="text-left">
              <span className="text-[10px] text-slate-500 block">7D Load</span>
              <span className="text-sm font-bold text-emerald-400 font-mono tabular-nums">
                {stats.total7DayLoad}
              </span>
            </div>
          </div>
        </div>

        {/* Sidebar Quick Tools */}
        <div className="px-3 mt-3 space-y-1">
          <button
            type="button"
            onClick={() => {
              setActiveTab('settings');
              setSettingsView('workout_library');
            }}
            className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.04] flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <BookOpen size={15} className="text-slate-400 shrink-0" />
            <span>Workout Library</span>
          </button>
          <button
            type="button"
            onClick={() => setShowRequestChangeModal(true)}
            className="w-full min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.04] flex items-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sliders size={15} className="text-slate-400 shrink-0" />
            <span>Plan &amp; Change</span>
          </button>
        </div>

        {/* Sidebar Footer Account */}
        <div className="mt-auto p-3 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              setActiveTab('settings');
              setSettingsView('main');
            }}
            className="w-full p-2.5 rounded-xl bg-white/[0.02] hover:bg-white/[0.05] border border-white/[0.06] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          >
            {currentUser?.photoURL ? (
              <img
                src={currentUser.photoURL}
                alt={currentUser.displayName || 'User'}
                className="w-8 h-8 rounded-lg object-cover border border-emerald-400/40 shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-8 h-8 rounded-lg bg-white/[0.04] border border-white/[0.08] flex items-center justify-center shrink-0">
                <Cloud size={15} className={currentUser ? 'text-emerald-400' : 'text-slate-400'} />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">
                {currentUser ? (currentUser.displayName || 'Cloud Synced') : 'Cloud Sync'}
              </p>
              <p className="text-[10.5px] text-slate-400 truncate">
                {currentUser ? 'Signed in · Intervals.icu' : 'Sign in to sync'}
              </p>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col relative overflow-hidden">

      {/* Global Top Bar (Compact Brand on Mobile, Contextual Header on Tablet/Desktop) */}
      <header className="relative flex-none flex items-center justify-between gap-2 pt-[calc(env(safe-area-inset-top)+14px)] md:pt-0 pb-3 md:pb-0 md:h-16 px-4 sm:px-5 md:px-6 lg:px-8 bg-transparent border-b border-white/[0.05] z-30">
        {/* Mobile Brand Zone */}
        <div className="flex md:hidden items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-white/[0.03] border border-white/[0.08] flex flex-shrink-0 items-center justify-center relative overflow-hidden">
             {isSyncing && <div className="absolute inset-0 bg-emerald-500/20 animate-pulse" />}
             {activeTab === 'chat' ? <Bot size={20} className="text-emerald-400" /> : <CyclistIcon size={21} className="text-emerald-400" />}
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-lg font-bold text-white tracking-tight leading-none whitespace-nowrap">
              wa<span className="text-emerald-400">TT</span>son
            </h2>
            {isSyncing && (
              <RotateCcw size={12} className="animate-spin text-emerald-400 shrink-0" />
            )}
          </div>
        </div>

        {/* Tablet/Desktop Contextual Header Title */}
        <div className="hidden md:flex items-center gap-3 min-w-0">
          <h1 className="text-base lg:text-lg font-bold text-white tracking-tight whitespace-nowrap truncate">
            {desktopHeaderTitle}
          </h1>
        </div>
        
        <div className="flex justify-end gap-2 items-center shrink-0">
          {activeTab === 'chat' && (
            <>
              {/* Configured LLM Switcher */}
              <div ref={chatModelMenuRef} className="sm:relative">
                <button
                  type="button"
                  onClick={() => {
                    if (!showChatModelMenu && !llmStatus) {
                      refreshLlmStatus();
                    }
                    setShowChatModelMenu(prev => !prev);
                  }}
                  aria-haspopup="listbox"
                  aria-expanded={showChatModelMenu}
                  title="Switch configured LLM for chat"
                  className="min-h-[40px] max-w-[136px] sm:max-w-[230px] px-2.5 sm:px-3 py-1.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] text-[11px] font-semibold text-slate-200 flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Cpu
                    size={13}
                    className={preferredChatModel === 'auto' ? 'text-emerald-400 shrink-0' : 'text-sky-400 shrink-0'}
                  />
                  <span className="truncate">
                    {selectedChatModelObj ? selectedChatModelObj.displayName : 'Auto'}
                  </span>
                  <ChevronDown
                    size={13}
                    className={`text-slate-400 shrink-0 transition-transform duration-150 ${showChatModelMenu ? 'rotate-180 text-white' : ''}`}
                  />
                </button>

                {showChatModelMenu && (
                  <div
                    role="listbox"
                    aria-label="Select configured LLM"
                    className="absolute left-3 right-3 top-full mt-1.5 sm:left-auto sm:right-0 sm:mt-2 sm:w-80 rounded-2xl bg-[#0c1018] border border-white/[0.12] shadow-[0_16px_48px_rgba(0,0,0,0.65)] z-50 overflow-hidden"
                  >
                    <div className="px-3.5 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-white tracking-tight">
                        Configured Chat LLMs
                      </span>
                      <button
                        type="button"
                        onClick={() => refreshLlmStatus()}
                        disabled={llmStatusLoading}
                        aria-label="Refresh configured models"
                        className="w-8 h-8 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw size={12} className={llmStatusLoading ? 'animate-spin text-sky-400' : ''} />
                      </button>
                    </div>

                    <div className="max-h-[300px] overflow-y-auto divide-y divide-white/[0.05]">
                      <button
                        type="button"
                        role="option"
                        aria-selected={preferredChatModel === 'auto'}
                        onClick={() => {
                          setPreferredChatModel('auto');
                          setShowChatModelMenu(false);
                        }}
                        className={`w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                          preferredChatModel === 'auto'
                            ? 'bg-emerald-500/[0.08]'
                            : 'hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">
                            Auto (Fallback Chain)
                          </p>
                          <p className="text-[10.5px] text-slate-400 font-mono tabular-nums truncate mt-0.5">
                            {configuredChatModels.length > 0
                              ? `${configuredChatModels.length} configured · priority failover`
                              : 'Automatic provider routing'}
                          </p>
                        </div>
                        {preferredChatModel === 'auto' && (
                          <Check size={14} className="text-emerald-400 shrink-0" />
                        )}
                      </button>

                      {configuredChatModels.map((item) => {
                        const isSelected = preferredChatModel === item.id;
                        const statusNote =
                          item.status === 'cooldown'
                            ? `Cooldown ${item.cooldownRemainingSec}s`
                            : item.isCurrentlyActive
                              ? 'Last used'
                              : 'Ready';

                        return (
                          <button
                            key={`${item.provider}-${item.id}`}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              setPreferredChatModel(item.id);
                              setShowChatModelMenu(false);
                            }}
                            className={`w-full min-h-[44px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-sky-500/[0.08]'
                                : 'hover:bg-white/[0.04]'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">
                                {item.displayName}
                              </p>
                              <p className="text-[10.5px] text-slate-400 font-mono tabular-nums truncate mt-0.5">
                                {item.providerLabel} · {statusNote}
                              </p>
                            </div>
                            {isSelected && (
                              <Check size={14} className="text-sky-400 shrink-0" />
                            )}
                          </button>
                        );
                      })}

                      {!llmStatus && llmStatusLoading && (
                        <div className="px-3.5 py-4 text-center text-[11px] text-slate-400">
                          Checking configured models...
                        </div>
                      )}

                      {llmStatus && configuredChatModels.length === 0 && (
                        <div className="px-3.5 py-4 text-center text-[11px] text-slate-400">
                          No LLM API keys detected on this server.
                        </div>
                      )}
                    </div>

                    <div className="px-3.5 py-2.5 border-t border-white/[0.06] bg-white/[0.015] space-y-1.5">
                      {llmStatus && (
                        <>
                          <p className="text-[10px] font-mono text-slate-400 truncate">
                            {llmStatus.runtime || 'Server'}
                            {llmStatus.host ? ` · ${llmStatus.host}` : ''}
                            {llmStatus.detectedEnvVars && llmStatus.detectedEnvVars.length > 0
                              ? ` · Keys: ${llmStatus.detectedEnvVars.join(', ')}`
                              : ''}
                          </p>
                          {llmStatus.configuredProviders.length <= 1 && (
                            <p className="text-[10.5px] leading-snug text-amber-300/90 bg-amber-500/[0.07] border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                              {llmStatus.runtime?.includes('Cloud Run')
                                ? 'Cloudflare secrets (e.g. GROQ_API_KEY) do not apply on AI Studio Run URLs. Open your Cloudflare Pages URL or add secrets in this runtime.'
                                : 'No external keys (e.g. GROQ_API_KEY) found in this deployment env. Ensure it is set in Production and trigger a new Cloudflare deploy.'}
                            </p>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setShowChatModelMenu(false);
                          setActiveTab('settings');
                          setSettingsView('system_status');
                        }}
                        className="w-full min-h-[34px] text-[11px] font-medium text-slate-400 hover:text-white flex items-center justify-between transition-colors cursor-pointer"
                      >
                        <span>View full chain in System Status</span>
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button 
                onClick={() => { 
                  if (confirmClear) {
                    const uid = currentUser?.uid;
                    const key = getChatStorageKey(uid);
                    const clearedKey = getChatClearedKey(uid);

                    setMessages([]);
                    safeSetItem(key, '[]');
                    safeSetItem(clearedKey, Date.now().toString());

                    if (!uid) {
                      safeSetItem('wattson_chat_history', '[]');
                    }

                    if (currentUser) {
                      syncToCloud({ chatHistoryJson: '[]' });
                      saveUserCloudProfile(currentUser.uid, { chatHistoryJson: '[]' }).catch(console.error);
                      if (telegramLinkMeta?.chatId) {
                        syncTelegramBridge({ clearChat: true }).catch(() => {});
                      }
                    }
                    setConfirmClear(false);
                  } else {
                    setConfirmClear(true);
                    setTimeout(() => setConfirmClear(false), 3000);
                  }
                }}
                className={`min-h-[40px] px-3 sm:px-3.5 py-2 rounded-xl border text-[11px] font-semibold uppercase tracking-wider transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                  confirmClear 
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-300' 
                  : 'bg-white/[0.02] border-white/[0.08] text-slate-400 hover:text-rose-300 hover:border-rose-500/30'
                }`}
                title="Clear chat conversation"
              >
                {confirmClear ? (
                  <>
                    <span className="sm:hidden">Confirm</span>
                    <span className="hidden sm:inline">Confirm Clear</span>
                  </>
                ) : (
                  'Clear'
                )}
              </button>
            </>
          )}

          {activeTab !== 'chat' && (
            <>
              <button 
                onClick={() => {
                  setActiveTab('settings');
                  setSettingsView('workout_library');
                }}
                className="min-w-[44px] h-10 md:h-10 md:px-3.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] flex items-center justify-center gap-2 text-slate-300 hover:text-white active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0"
                title="Workout Library"
                aria-label="Workout Library"
              >
                <BookOpen size={16} />
                <span className="hidden lg:inline text-xs font-medium">Library</span>
              </button>
              <button 
                onClick={() => { setSuggestion(null); loadData(creds!); }}
                disabled={isSyncing}
                className="min-w-[44px] h-10 md:h-10 md:px-3.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] flex items-center justify-center gap-2 text-slate-300 hover:text-emerald-400 active:scale-95 transition-all cursor-pointer whitespace-nowrap shrink-0"
                title="Refresh Intervals Data"
                aria-label="Refresh Intervals Data"
              >
                <RefreshCw size={16} className={isSyncing ? 'animate-spin text-emerald-400' : ''} />
                <span className="hidden lg:inline text-xs font-medium">{isSyncing ? 'Syncing' : 'Sync'}</span>
              </button>
              <button 
                onClick={() => {
                  setActiveTab('settings');
                  setSettingsView('main');
                }}
                className="md:hidden h-10 min-w-[44px] px-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] flex items-center justify-center gap-2 text-slate-300 hover:text-white active:scale-95 transition-all cursor-pointer shrink-0"
                title={currentUser ? `Cloud Sync: ${currentUser.displayName || currentUser.email}` : "Cloud Profile (Sign In)"}
                aria-label="Profile & Cloud Sync"
              >
                {currentUser?.photoURL ? (
                  <img 
                    src={currentUser.photoURL} 
                    alt="User" 
                    className="w-5 h-5 rounded-full object-cover border border-emerald-400/40"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Cloud size={17} className={currentUser ? "text-emerald-400" : "text-slate-300"} />
                )}
              </button>
            </>
          )}
        </div>
      </header>

      {syncError && hasData && (
        <div className="mx-4 md:mx-6 lg:mx-8 mt-2 p-2.5 bg-rose-500/10 border border-rose-500/20 rounded-xl flex items-center justify-between text-xs text-rose-300">
          <div className="flex items-center gap-2 overflow-hidden">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" />
            <span className="text-[11px] truncate">{syncError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0 ml-2">
            <button
              onClick={() => { setSyncError(null); if (creds) loadData(creds); }}
              className="px-2 py-0.5 bg-rose-500/20 hover:bg-rose-500/30 text-[9px] font-semibold rounded-md uppercase tracking-wider text-rose-200 active:scale-95 transition-all"
            >
              Retry
            </button>
            <button
              onClick={() => setSyncError(null)}
              className="text-rose-400 hover:text-rose-200 p-1 text-xs"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* View Container with persistent mounting & instantaneous tab switching */}
      <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">

        {/* Dashboard Tab */}
        <div 
          className={`flex-1 custom-scrollbar scroll-smooth overflow-y-auto px-4 md:px-6 lg:px-8 pt-3.5 md:pt-6 pb-28 md:pb-8 ${activeTab === 'dashboard' ? 'flex flex-col' : 'hidden'}`}
        >
          <div className="max-w-6xl mx-auto w-full space-y-4 md:space-y-6">
            {/* Top Row: Target Goal & Performance Metrics */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 md:gap-5 items-stretch">
              {/* Target Goal */}
              <div className="lg:col-span-5 flex flex-col space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Target Goal
                  </span>
                </div>
                <div 
                  onClick={() => { setActiveTab('settings'); setSettingsView('goal'); }}
                  className="flex-1 px-4 py-3 rounded-2xl border border-white/[0.06] flex items-center justify-between gap-3 bg-white/[0.02] hover:border-white/15 hover:bg-white/[0.04] cursor-pointer transition-all active:scale-[0.99]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-center text-emerald-400 shrink-0">
                      <Target size={15} />
                    </div>
                    <h2 className="text-xs md:text-sm font-medium text-slate-200 tracking-tight truncate">
                      "{userGoal || 'Define your primary training goal'}"
                    </h2>
                  </div>
                  <ChevronRight size={14} className="text-slate-500 shrink-0" />
                </div>
              </div>

              {/* Performance Metrics Strip */}
              <div className="lg:col-span-7 flex flex-col space-y-1.5">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Performance Metrics
                  </span>
                </div>
                <div className="flex-1 p-3 md:px-4 md:py-3.5 rounded-2xl border border-white/[0.06] bg-white/[0.02] flex items-center">
                  <div className="grid grid-cols-5 gap-1 md:gap-2 divide-x divide-white/[0.06] w-full">
                    <div className="flex flex-col items-center justify-center text-center px-1">
                      <span className="text-[8.5px] md:text-[10px] font-medium uppercase text-slate-400 tracking-wider">Fitness</span>
                      <span className="text-sm md:text-lg font-semibold text-cyan-400 font-mono tabular-nums mt-0.5">{stats.ctl}</span>
                    </div>
                    <div className="flex flex-col items-center justify-center text-center px-1">
                      <span className="text-[8.5px] md:text-[10px] font-medium uppercase text-slate-400 tracking-wider">Fatigue</span>
                      <span className="text-sm md:text-lg font-semibold text-amber-400 font-mono tabular-nums mt-0.5">{stats.atl}</span>
                    </div>
                    <div className="flex flex-col items-center justify-center text-center px-1">
                      <span className="text-[8.5px] md:text-[10px] font-medium uppercase text-slate-400 tracking-wider">Form</span>
                      <span className={`text-sm md:text-lg font-semibold font-mono tabular-nums mt-0.5 ${stats.form >= 5 ? 'text-emerald-400' : stats.form < -25 ? 'text-rose-400' : stats.form < -10 ? 'text-amber-400' : 'text-slate-200'}`}>
                        {stats.form > 0 ? `+${stats.form}` : stats.form}
                      </span>
                    </div>
                    <div className="flex flex-col items-center justify-center text-center px-1">
                      <span className="text-[8.5px] md:text-[10px] font-medium uppercase text-slate-400 tracking-wider">7D Time</span>
                      <span className="text-sm md:text-lg font-semibold text-slate-100 font-mono tabular-nums mt-0.5">{stats.total7DayTime}h</span>
                    </div>
                    <div className="flex flex-col items-center justify-center text-center px-1">
                      <span className="text-[8.5px] md:text-[10px] font-medium uppercase text-slate-400 tracking-wider">7D Load</span>
                      <span className="text-sm md:text-lg font-semibold text-emerald-400 font-mono tabular-nums mt-0.5">{stats.total7DayLoad}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Mobile-only Compact Insights Trigger */}
            <div className="md:hidden space-y-1.5">
              <div 
                onClick={() => setShowInsights(true)}
                className="px-3.5 py-2.5 rounded-2xl border border-white/[0.06] flex items-center justify-between gap-3 bg-white/[0.02] hover:border-white/10 hover:bg-white/[0.05] cursor-pointer transition-all active:scale-[0.99]"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-6 h-6 rounded-lg bg-white/[0.03] border border-white/[0.08] flex items-center justify-center text-slate-300 shrink-0">
                    <TrendingUp size={12} />
                  </div>
                  <h2 className="text-xs font-semibold text-slate-200 tracking-tight">
                    Insights
                  </h2>
                </div>
                <ChevronRight size={13} className="text-slate-600 shrink-0" />
              </div>
            </div>

            {/* Main 2-Column Workspace: Workouts & Latest Activity on Left, Inline Insights on Right */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left Primary Column */}
              <div className="lg:col-span-7 space-y-5">
                {/* Next Workout */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Next Workout
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('rides')}
                      className="hidden md:inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer"
                    >
                      <span>View schedule</span>
                      <ChevronRight size={13} />
                    </button>
                  </div>

                  <div className="space-y-2">
                    {isPlanUpdating && (
                      <PlanUpdateProgressCard
                        progress={planUpdateProgress}
                        lastAppliedTweak={lastAppliedTweak}
                      />
                    )}

                    {!isPlanUpdating && showTweakSuccessNotice && lastAppliedTweak && (
                      <div className="p-2.5 px-3 rounded-2xl border border-emerald-500/20 bg-[#0b0e14]/90 flex items-center justify-between gap-2 animate-in fade-in duration-300">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-5 h-5 rounded-md bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
                            <Check size={11} className="stroke-[3]" />
                          </div>
                          <div className="min-w-0">
                            <span className="text-[8px] font-semibold uppercase tracking-wider text-emerald-400 block leading-none">Plan Updated</span>
                            <p className="text-[10px] font-medium text-slate-200 truncate mt-0.5">
                              "{lastAppliedTweak}"
                            </p>
                          </div>
                        </div>
                        <button
                          onClick={() => setShowTweakSuccessNotice(false)}
                          className="p-1 text-slate-500 hover:text-white shrink-0"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    )}

                    {nextRideFromPlan ? (() => {
                      const isTodayRide = nextRideFromPlan.date.toDateString() === new Date().toDateString();
                      const nextSyncInfo = getPlannedWorkoutSyncInfo({
                        focus: nextRideFromPlan.day.focus,
                        durationMinutes: nextRideFromPlan.day.duration_target,
                        intensity: nextRideFromPlan.day.intensity,
                        workoutSteps: nextRideFromPlan.day.workout_steps,
                        isAdditionalSession: nextRideFromPlan.day.isAdditionalSession,
                        sessionSlot: nextRideFromPlan.day.sessionSlot
                      }, nextRideFromPlan.date);
                      return (
                        <SuggestedWorkoutCard 
                          day={nextRideFromPlan.day}
                          date={nextRideFromPlan.date}
                          absoluteIndex={nextRideFromPlan.absoluteIndex ?? 0}
                          intervalsSyncStatus={nextSyncInfo.status}
                          onClick={(day) => {
                            setSyncErrorInApp(null);
                            setSyncSuccessInApp(null);
                            setSelectedSuggestedDay(day);
                            setSelectedSuggestedDate(nextRideFromPlan.date);
                          }}
                          onRemove={(day) => handleRemoveWorkout(nextRideFromPlan.date, day)}
                          onReplace={(day) => handleReplaceWorkout(day, nextRideFromPlan.date)}
                          isToday={isTodayRide}
                        />
                      );
                    })() : null}
                  </div>
                </div>

                {/* Latest Activity */}
                {lastActivity && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Latest Activity
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedActivity(lastActivity)}
                        className="hidden md:inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-white transition-colors cursor-pointer"
                      >
                        <span>Analyze session</span>
                        <ChevronRight size={13} />
                      </button>
                    </div>

                    <ActivityCard 
                      activity={lastActivity}
                      onClick={(act) => setSelectedActivity(act)}
                      isToday={new Date(lastActivity.start_date_local).toDateString() === new Date().toDateString()}
                      highlightGreen={true}
                    />
                  </div>
                )}
              </div>

              {/* Right Secondary Column: Inline Training Insights on Tablet & Desktop */}
              <div
                className="hidden md:block lg:col-span-5 bg-white/[0.02] border border-white/[0.07] rounded-2xl p-4 lg:p-5 space-y-3"
                onWheel={handleWheel}
              >
                <div className="flex items-center justify-between pb-2.5 border-b border-white/[0.06]">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                      <TrendingUp size={14} />
                    </div>
                    <h2 className="text-sm font-bold text-white tracking-tight">Training Insights</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('chat')}
                    className="text-xs font-medium text-slate-400 hover:text-emerald-400 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Ask coach
                  </button>
                </div>
                {renderInsightsContent('inline')}
              </div>
            </div>
          </div>
        </div>

        {/* Rides Tab */}
        <div 
          className={`flex-1 custom-scrollbar scroll-smooth overflow-y-auto px-4 md:px-6 lg:px-8 pt-3.5 md:pt-6 pb-28 md:pb-8 ${activeTab === 'rides' ? 'flex flex-col' : 'hidden'}`}
        >
          <div className="max-w-6xl mx-auto w-full flex flex-col lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start pt-1 pb-2 space-y-4 lg:space-y-0">
            {/* Integrated Training Plan Section (Sticky Left Column on Desktop) */}
            <div className="lg:col-span-5 lg:sticky lg:top-0 flex flex-col space-y-3 relative">
              {(ridesSections.sortedFutureItems.length > 0 || ridesSections.sortedTomorrowItems.length > 0 || ridesSections.sortedTodayItems.length > 0 || isPlanUpdating) ? (
                <div className="flex flex-col space-y-2.5 pt-0.5 md:bg-white/[0.02] md:border md:border-white/[0.06] md:rounded-2xl md:p-4">
                  {/* Header & Request Change */}
                  <div className="flex flex-wrap items-center justify-center md:justify-between gap-2 px-1 md:px-0">
                    <button
                      onClick={() => setIsOtherFutureExpanded(!isOtherFutureExpanded)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white/[0.02] hover:bg-white/[0.05] border border-white/[0.08] text-slate-300 hover:text-white text-[10px] font-semibold uppercase tracking-wider rounded-lg shrink-0 whitespace-nowrap transition-all cursor-pointer active:scale-95"
                    >
                      <span>Upcoming Plan</span>
                      {ridesSections.sortedFutureItems.length > 0 && (
                        <span className="px-1.5 py-0.2 bg-blue-500/15 text-blue-300 rounded text-[9px] font-mono tabular-nums">
                          +{ridesSections.sortedFutureItems.length}
                        </span>
                      )}
                      {ridesSections.sortedFutureItems.length > 0 && (
                        isOtherFutureExpanded ? <ChevronDown size={11} className="text-slate-400" /> : <ChevronRight size={11} className="text-slate-400" />
                      )}
                    </button>

                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setShowRequestChangeModal(true);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/20 text-emerald-300 text-[10px] font-semibold uppercase tracking-wider transition-all flex items-center gap-1.5 active:scale-95 shrink-0 whitespace-nowrap cursor-pointer"
                      >
                        <Sparkles size={11} className="text-emerald-400" />
                        <span>Plan &amp; Change</span>
                      </button>
                    </div>
                  </div>

                  {hasIntervalsCalendarAccess() && intervalsPlannedWorkouts !== null && (() => {
                    const upcomingPlannedWorkouts = [
                      ...ridesSections.sortedTodayItems.filter(i => i.type === 'today_suggested' && i.dayData),
                      ...ridesSections.sortedTomorrowItems.filter(i => i.dayData),
                      ...ridesSections.sortedFutureItems.filter(i => i.dayData)
                    ].filter(item => {
                      const d = item.dayData!;
                      return !(d.intensity === 'Rest' || (d.focus || '').toLowerCase().includes('rest') || (d.duration_target !== undefined && d.duration_target <= 0));
                    });
                    if (upcomingPlannedWorkouts.length === 0) return null;
                    let pushedCount = 0;
                    let outdatedCount = 0;
                    upcomingPlannedWorkouts.forEach(item => {
                      const st = getPlannedWorkoutSyncInfo({
                        focus: item.dayData!.focus,
                        durationMinutes: item.dayData!.duration_target,
                        intensity: item.dayData!.intensity,
                        workoutSteps: item.dayData!.workout_steps,
                        isAdditionalSession: item.dayData!.isAdditionalSession,
                        sessionSlot: item.dayData!.sessionSlot
                      }, item.date).status;
                      if (st === 'pushed') pushedCount += 1;
                      else if (st === 'outdated') outdatedCount += 1;
                    });
                    const total = upcomingPlannedWorkouts.length;
                    return (
                      <div className="flex items-center justify-between px-1.5 md:px-0.5 text-[10.5px] text-slate-400">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex items-center gap-1 font-medium text-slate-400">
                            <CheckCircle2 size={11} className={pushedCount === total ? 'text-emerald-400/75' : 'text-slate-500'} />
                            <span>
                              <span className="text-slate-300 font-semibold font-mono tabular-nums">{pushedCount}/{total}</span> on Intervals
                            </span>
                          </span>
                          {outdatedCount > 0 && (
                            <span className="text-amber-300/80 font-medium">
                              · {outdatedCount} modified
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => refreshIntervalsPlannedWorkouts()}
                          disabled={isRefreshingCalendarStatus}
                          className="inline-flex items-center gap-1 text-[10.5px] text-slate-500 hover:text-slate-300 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          title="Re-check Intervals.icu calendar"
                        >
                          <RefreshCw size={10} className={isRefreshingCalendarStatus ? 'animate-spin' : ''} />
                          <span>Check calendar</span>
                        </button>
                      </div>
                    );
                  })()}

                  <div className="space-y-2 pt-0.5">
                    {isPlanUpdating && (
                      <PlanUpdateProgressCard
                        progress={planUpdateProgress}
                        lastAppliedTweak={lastAppliedTweak}
                      />
                    )}
                    
                    {isOtherFutureExpanded && ridesSections.sortedFutureItems.length > 0 && (
                      <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="space-y-2 overflow-hidden">
                        {ridesSections.sortedFutureItems.map((item) => {
                          const syncStatus = getPlannedWorkoutSyncInfo({
                            focus: item.dayData!.focus,
                            durationMinutes: item.dayData!.duration_target,
                            intensity: item.dayData!.intensity,
                            workoutSteps: item.dayData!.workout_steps,
                            isAdditionalSession: item.dayData!.isAdditionalSession,
                            sessionSlot: item.dayData!.sessionSlot
                          }, item.date).status;
                          return (
                            <SuggestedWorkoutCard 
                              key={item.key} 
                              day={item.dayData!} 
                              absoluteIndex={item.absoluteIndex ?? 0} 
                              date={item.date} 
                              intervalsSyncStatus={syncStatus} 
                              onClick={(day) => { setSyncErrorInApp(null); setSyncSuccessInApp(null); setSelectedSuggestedDay(day); setSelectedSuggestedDate(item.date); }} 
                              onRemove={(day) => handleRemoveWorkout(item.date, day)}
                              onReplace={(day) => handleReplaceWorkout(day, item.date)}
                              isToday={false} 
                            />
                          );
                        })}
                      </motion.div>
                    )}

                    {ridesSections.sortedTomorrowItems.length > 0 && (
                      <div className="space-y-2 pt-0.5">
                        {ridesSections.sortedTomorrowItems.map((item) => {
                          const syncStatus = getPlannedWorkoutSyncInfo({
                            focus: item.dayData!.focus,
                            durationMinutes: item.dayData!.duration_target,
                            intensity: item.dayData!.intensity,
                            workoutSteps: item.dayData!.workout_steps,
                            isAdditionalSession: item.dayData!.isAdditionalSession,
                            sessionSlot: item.dayData!.sessionSlot
                          }, item.date).status;
                          return (
                            <SuggestedWorkoutCard 
                              key={item.key} 
                              day={item.dayData!} 
                              absoluteIndex={item.absoluteIndex ?? 0} 
                              date={item.date} 
                              intervalsSyncStatus={syncStatus} 
                              onClick={(day) => { setSyncErrorInApp(null); setSyncSuccessInApp(null); setSelectedSuggestedDay(day); setSelectedSuggestedDate(item.date); }} 
                              onRemove={(day) => handleRemoveWorkout(item.date, day)}
                              onReplace={(day) => handleReplaceWorkout(day, item.date)}
                              isToday={false} 
                            />
                          );
                        })}
                      </div>
                    )}

                    {ridesSections.sortedTodayItems.length > 0 && (
                      <div className="flex flex-col space-y-1.5">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                            Today
                          </span>
                        </div>
                        {ridesSections.sortedTodayItems.map((item) => {
                          if (item.type === 'today_actual' && item.activityData) {
                            return (
                              <ActivityCard 
                                key={item.key}
                                activity={item.activityData} 
                                onClick={setSelectedActivity} 
                                isToday={true}
                              />
                            );
                          }
                          const syncStatus = getPlannedWorkoutSyncInfo({
                            focus: item.dayData!.focus,
                            durationMinutes: item.dayData!.duration_target,
                            intensity: item.dayData!.intensity,
                            workoutSteps: item.dayData!.workout_steps,
                            isAdditionalSession: item.dayData!.isAdditionalSession,
                            sessionSlot: item.dayData!.sessionSlot
                          }, item.date).status;
                          return (
                            <SuggestedWorkoutCard 
                              key={item.key} 
                              day={item.dayData!} 
                              absoluteIndex={item.absoluteIndex ?? 0} 
                              date={item.date}
                              intervalsSyncStatus={syncStatus}
                              onClick={(day) => { setSyncErrorInApp(null); setSyncSuccessInApp(null); setSelectedSuggestedDay(day); setSelectedSuggestedDate(item.date); }} 
                              onRemove={(day) => handleRemoveWorkout(item.date, day)}
                              onReplace={(day) => handleReplaceWorkout(day, item.date)}
                              isToday={true} 
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-2xl border border-white/[0.08] bg-white/[0.02] flex flex-col items-center text-center space-y-2.5 my-1">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                    <Sparkles size={16} />
                  </div>
                  <div>
                    <h3 className="text-xs font-semibold text-white">No 7-Day Plan Active</h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">Generate a fast personalized training plan for the coming 7 days.</p>
                  </div>
                </div>
              )}
            </div>
            
            {/* Past Section / Training History (Right Column on Desktop) */}
            <div ref={todayAndPastContainerRef} className="lg:col-span-7 flex flex-col space-y-2.5 pt-2 lg:pt-0">
              {ridesSections.sortedPastItems.length > 0 && (
                <div className="flex flex-col space-y-2.5">
                  <div className="flex items-center justify-between px-1 pb-0.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Training History
                    </span>
                    <span className="text-[10px] font-medium text-slate-500 uppercase tracking-wider tabular-nums">
                      {visiblePastCount < ridesSections.sortedPastItems.filter(i => !i.isRestDay).length 
                        ? `Showing ${Math.min(visiblePastCount, ridesSections.sortedPastItems.filter(i => !i.isRestDay).length)} of ${ridesSections.sortedPastItems.filter(i => !i.isRestDay).length} Sessions`
                        : `${ridesSections.sortedPastItems.filter(i => !i.isRestDay).length} Sessions`}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-1 2xl:grid-cols-2 gap-2.5">
                    {ridesSections.sortedPastItems.slice(0, visiblePastCount).map((item, idx, arr) => {
                      const prevItem = idx > 0 ? arr[idx - 1] : null;
                      let showMonthHeader = false;
                      let monthLabel = '';
                      const itemMonth = item.date.toLocaleString('default', { month: 'long', year: 'numeric' });
                      const prevMonth = prevItem ? prevItem.date.toLocaleString('default', { month: 'long', year: 'numeric' }) : '';
                      if (itemMonth !== prevMonth && idx > 0) { 
                        showMonthHeader = true;
                        monthLabel = itemMonth.toUpperCase();
                      }
                      
                      return (
                        <React.Fragment key={item.key}>
                          {showMonthHeader && (
                            <div className="col-span-full flex items-center gap-3 px-1 pt-3 pb-0.5">
                              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                {monthLabel}
                              </span>
                              <div className="flex-1 h-px bg-white/[0.05]" />
                            </div>
                          )}
                          {item.activityData && (
                            <ActivityCard 
                              activity={item.activityData} 
                              onClick={setSelectedActivity} 
                            />
                          )}
                          {item.isRestDay && item.dayData && (
                            <SuggestedWorkoutCard 
                              key={item.key}
                              day={item.dayData}
                              date={item.date}
                              onClick={(day) => { setSyncErrorInApp(null); setSyncSuccessInApp(null); setSelectedSuggestedDay(day); setSelectedSuggestedDate(item.date); }}
                              isToday={false}
                            />
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>

                  {ridesSections.sortedPastItems.length > visiblePastCount && (
                    <div className="pt-2 pb-6 flex flex-col items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setVisiblePastCount(prev => prev + 25)}
                        className="w-full py-2.5 px-4 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] active:scale-[0.99] border border-white/[0.08] hover:border-emerald-500/40 text-xs font-semibold text-slate-200 hover:text-white transition-all flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                      >
                        <ChevronDown size={14} className="text-emerald-400 transition-transform" />
                        <span>{trainingMode === 'cycling' ? 'Load More Rides (+25)' : 'Load More Training (+25)'}</span>
                        <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                          (Showing {Math.min(visiblePastCount, ridesSections.sortedPastItems.length)} of {ridesSections.sortedPastItems.length})
                        </span>
                      </button>
                      {ridesSections.sortedPastItems.length - visiblePastCount > 50 && (
                        <button
                          type="button"
                          onClick={() => setVisiblePastCount(ridesSections.sortedPastItems.length)}
                          className="text-[11px] text-slate-500 hover:text-emerald-400 transition-colors py-0.5 cursor-pointer"
                        >
                          Load all {ridesSections.sortedPastItems.length} {trainingMode === 'cycling' ? 'rides' : 'sessions'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Chat Tab */}
        <div 
          className={`flex-1 min-h-0 bg-transparent overflow-x-hidden max-w-full relative ${activeTab === 'chat' ? 'flex flex-col' : 'hidden'}`}
        >
          <ChatWindow
            messages={messages}
            setMessages={setMessages}
            isChatLoading={isChatLoading}
            setIsChatLoading={setIsChatLoading}
            chatContextSummary={chatContextSummary}
            userGoal={userGoal}
            stats={stats}
            suggestion={suggestion}
            activities={activities}
            wellnessData={wellnessData}
            powerCurves={powerCurves}
            weeklyBriefing={weeklyBriefing}
            planContext={planContext}
            ftp={ftp}
            trainingMode={trainingMode}
            trainingMethodology={trainingMethodology}
            supplementaryDisciplines={supplementaryDisciplines}
            currentUser={currentUser}
            handleAddTweakFromApp={handleAddTweakFromApp}
            handleAddWorkoutFromChat={handleAddWorkoutFromChat}
            safeSetItem={safeSetItem}
            syncToCloud={syncToCloud}
            saveUserCloudProfile={saveUserCloudProfile}
            getChatStorageKey={getChatStorageKey}
            getChatClearedKey={getChatClearedKey}
            isActive={activeTab === 'chat'}
            isKeyboardOpen={isKeyboardOpen}
            preferredModel={preferredChatModel}
          />
        </div>

        {/* Settings / Profile Tab (Mobile drill-down, Tablet/Desktop Master-Detail) */}
        <div 
          className={`flex-1 custom-scrollbar scroll-smooth overflow-y-auto px-4 md:px-6 lg:px-8 pt-4 md:pt-6 pb-28 md:pb-8 ${activeTab === 'settings' ? 'flex flex-col' : 'hidden'}`}
        >
          <div className="max-w-6xl mx-auto w-full md:grid md:grid-cols-12 md:gap-6 md:items-start">
            {/* Left Settings Rail (Always shown on md+, shown only on 'main' on mobile) */}
            <div className={`md:col-span-5 lg:col-span-4 ${settingsView === 'main' ? 'flex flex-col gap-3.5' : 'hidden md:flex md:flex-col md:gap-3.5'}`}>
              <FirebaseAuthCard 
                currentUser={currentUser} 
                cloudSyncStatus={cloudSyncStatus} 
                lastSyncedAt={lastSyncedAt}
                compact={true}
              />

              {/* Section 1: Performance Benchmarks */}
              <div className="space-y-1.5">
                <div className="px-1 flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Performance Benchmarks
                  </span>
                </div>

                <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl overflow-hidden divide-y divide-white/[0.04] shadow-sm">
                  <button 
                    onClick={() => setSettingsView("rider_profile")}
                    className={`w-full p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'rider_profile'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center text-violet-400 shrink-0">
                        <User size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Rider Profile</p>
                        <p className="text-[10.5px] text-slate-400 font-medium truncate">Assessment &amp; Phenotype</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className="text-[10px] font-semibold text-violet-300/90">Assessment</span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>

                  <button 
                    onClick={() => setSettingsView("goal")}
                    className={`w-full p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'goal'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
                        <Target size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Primary Ambition</p>
                        <p className="text-[10.5px] text-slate-400 font-medium italic truncate max-w-[190px]">
                          "{userGoal.replace(/^[\s"'|\\]+|[\s"'|\\]+$/g, '').replace(/\\"/g, '"').trim() || 'Improve cycling performance'}"
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className="text-[10px] font-semibold text-slate-400">Edit</span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>

                  <button 
                    onClick={() => setSettingsView("ftp")}
                    className={`w-full p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'ftp'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
                        <Zap size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Engine Benchmark</p>
                        <p className="text-[10.5px] text-slate-400 font-medium">Functional Threshold Power</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className="font-mono font-bold text-xs text-emerald-400 tabular-nums">
                        {ftp ? `${ftp}W` : "Set FTP"}
                      </span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>
                </div>
              </div>

              {/* Section 2: Training Engine & Catalog */}
              <div className="space-y-1.5">
                <div className="px-1 flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    Training Engine &amp; Library
                  </span>
                </div>

                <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl overflow-hidden divide-y divide-white/[0.04] shadow-sm">
                  <button 
                    onClick={() => setSettingsView("training_method")}
                    className={`w-full p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'training_method'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400 shrink-0">
                        <Settings size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Training Setup</p>
                        <p className="text-[10.5px] text-slate-400 font-medium capitalize truncate max-w-[190px]">
                          {trainingMethodology.replace("_", " ")} · {trainingMode}{supplementaryDisciplines.length > 0 ? ` · +${supplementaryDisciplines.length} extra` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className="text-[10px] font-semibold text-slate-300">Configure</span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>

                  <button 
                    onClick={() => setSettingsView("workout_library")}
                    className={`w-full p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'workout_library'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 shrink-0">
                        <BookOpen size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Workout Library</p>
                        <p className="text-[10.5px] text-slate-400 font-medium">Curated Intervals &amp; Catalog</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className="text-[10px] font-semibold text-slate-400">Browse</span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>
                </div>
              </div>

              {/* Section 3: App & Release History */}
              <div className="space-y-1.5">
                <div className="px-1 flex items-center justify-between">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                    App &amp; Updates
                  </span>
                </div>

                <div className="bg-white/[0.02] border border-white/[0.07] rounded-2xl overflow-hidden divide-y divide-white/[0.04] shadow-sm">
                  <button
                    onClick={() => setSettingsView("notifications")}
                    className={`w-full min-h-[56px] p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'notifications'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
                        <Bell size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Notifications</p>
                        <p className="text-[10.5px] text-slate-400 font-medium truncate">Daily morning workout push reminders</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className="text-[10px] font-semibold text-slate-300">{notifSettings.enabled ? 'Active' : 'Manage'}</span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>

                  <button
                    onClick={() => setSettingsView("telegram")}
                    className={`w-full min-h-[56px] p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'telegram'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400 shrink-0">
                        <Send size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Telegram Chat</p>
                        <p className="text-[10.5px] text-slate-400 font-medium truncate">Chat with waTTson in Telegram</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className={`text-[10px] font-semibold ${telegramLinkMeta ? 'text-emerald-400' : 'text-slate-300'}`}>
                        {telegramLinkMeta ? 'Linked' : 'Setup'}
                      </span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>

                  <button
                    onClick={() => setSettingsView("versions")}
                    className={`w-full min-h-[56px] p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                      effectiveDesktopSettingsView === 'versions'
                        ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                        : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 shrink-0">
                        <History size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white tracking-tight">Versions</p>
                        <p className="text-[10.5px] text-slate-400 font-medium truncate">Changelog &amp; release history</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 ml-3">
                      <span className="font-mono font-bold text-xs text-emerald-400 tabular-nums">
                        v{APP_VERSION}
                      </span>
                      <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                    </div>
                  </button>
                </div>
              </div>

              {/* Connection & System Status Card */}
              <div className="mt-1 rounded-2xl bg-white/[0.02] border border-white/[0.07] overflow-hidden divide-y divide-white/[0.05] shadow-sm">
                <button
                  type="button"
                  onClick={() => setSettingsView("system_status")}
                  className={`w-full p-3.5 flex items-center justify-between group transition-colors text-left cursor-pointer ${
                    effectiveDesktopSettingsView === 'system_status'
                      ? 'md:bg-emerald-500/[0.08] hover:bg-white/[0.03]'
                      : 'hover:bg-white/[0.03] active:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400 shrink-0">
                      <Server size={16} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white tracking-tight">System Status</p>
                      <p className="text-[10.5px] text-slate-400 font-mono tabular-nums truncate">
                        {llmStatus
                          ? `${llmStatus.readyModels}/${llmStatus.totalModels} LLM models · ${clientLlmTelemetry.lastUsed?.model || llmStatus.lastUsed?.model || 'Standby'}`
                          : 'Intervals.icu & LLM API overview'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 ml-3">
                    <span className="text-[10px] font-semibold text-slate-300 whitespace-nowrap">Overview</span>
                    <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 group-hover:translate-x-0.5 transition-all" />
                  </div>
                </button>

                <div className="p-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white leading-tight truncate">
                        {creds?.apiKey === 'demo' ? 'Demo Telemetry Active' : 'Intervals.icu Connected'}
                      </p>
                      <p className="text-[10px] text-slate-500 font-mono truncate">
                        {intervalsTelemetry.lastTransport === 'proxy'
                          ? 'Proxy telemetry link'
                          : creds?.apiKey === 'demo'
                            ? 'Local sample dataset'
                            : 'Real-time telemetry link'}
                      </p>
                    </div>
                  </div>
                  <button 
                    onClick={handleLogout}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-400 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                    title="Disconnect Intervals.icu account"
                  >
                    <LogOut size={12} />
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between px-2 pt-0.5 text-[10px] text-slate-500 font-mono">
                <span>waTTson Coach</span>
                <span className="tabular-nums">v{APP_VERSION}</span>
              </div>
            </div>

            {/* Right Detail Pane (Sub-view on Mobile with Back Header, Always Active Master-Detail Pane on Tablet/Desktop) */}
            <div className={`md:col-span-7 lg:col-span-8 ${settingsView === 'main' ? 'hidden md:block' : 'block'}`}>
              {settingsView !== "main" && (
                <div className="flex md:hidden items-center gap-2.5 pb-3 px-1 border-b border-white/[0.06] mb-3">
                  <button 
                    onClick={() => {
                      const active = document.activeElement as HTMLElement | null;
                      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
                        active.blur();
                      }
                      setIsKeyboardOpen(false);
                      setSettingsView("main");
                    }}
                    className="w-8 h-8 rounded-lg bg-white/[0.03] hover:bg-white/[0.06] flex items-center justify-center text-slate-300 border border-white/[0.08] active:scale-95 transition-all cursor-pointer"
                    aria-label="Back to settings"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <h2 className="text-xs font-bold text-white uppercase tracking-wider">
                    {settingsView === "rider_profile" ? "Rider Assessment" : 
                     settingsView === "ftp" ? "Engine Benchmark" : 
                     settingsView === "goal" ? "Goal & Ambition" : 
                     settingsView === "training_method" ? "Training Setup" : 
                     settingsView === "workout_library" ? "Workout Library" :
                     settingsView === "notifications" ? "Notifications" :
                     settingsView === "telegram" ? "Telegram Chat" :
                     settingsView === "system_status" ? "System Status" :
                     settingsView === "versions" ? "App Versions" : ""}
                  </h2>
                </div>
              )}

              {/* Desktop Detail Section Header */}
              <div className="hidden md:flex items-center justify-between pb-3 mb-4 border-b border-white/[0.06]">
                <div>
                  <h2 className="text-base font-bold text-white tracking-tight">
                    {effectiveDesktopSettingsView === "rider_profile" ? "Rider Assessment" : 
                     effectiveDesktopSettingsView === "ftp" ? "Engine Benchmark" : 
                     effectiveDesktopSettingsView === "goal" ? "Goal & Ambition" : 
                     effectiveDesktopSettingsView === "training_method" ? "Training Setup" : 
                     effectiveDesktopSettingsView === "workout_library" ? "Workout Library" :
                     effectiveDesktopSettingsView === "notifications" ? "Notifications" :
                     effectiveDesktopSettingsView === "telegram" ? "Telegram Chat" :
                     effectiveDesktopSettingsView === "system_status" ? "System Status" :
                     "App Versions"}
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {effectiveDesktopSettingsView === "rider_profile" ? "Physiological phenotype, peak power curve, and aerobic decoupling." : 
                     effectiveDesktopSettingsView === "ftp" ? "Calibrate your Functional Threshold Power for zone targets." : 
                     effectiveDesktopSettingsView === "goal" ? "Set your primary event or performance focus." : 
                     effectiveDesktopSettingsView === "training_method" ? "Choose your primary sport, cross-training disciplines, and distribution model." : 
                     effectiveDesktopSettingsView === "workout_library" ? "Browse structured sessions to apply today or schedule on Intervals.icu." :
                     effectiveDesktopSettingsView === "notifications" ? "Manage daily morning workout reminder alerts." :
                     effectiveDesktopSettingsView === "telegram" ? "Link your private Telegram chat to message waTTson directly from anywhere." :
                     effectiveDesktopSettingsView === "system_status" ? "Intervals.icu API telemetry, LLM fallback availability, and active model insights." :
                     "Release history and recent improvements."}
                  </p>
                </div>
              </div>

              <div className="flex flex-col pb-1">
                {settingsView === "main" && (
                  <div className="hidden md:block">
                    {renderRiderProfileSection()}
                  </div>
                )}

                {settingsView === "goal" && (
                  <div className="space-y-4 animate-in fade-in duration-200 max-w-2xl">
                    <div className="space-y-2">
                      <label className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider px-1">Primary Ambition</label>
                      <textarea 
                        value={userGoal} 
                        onChange={(e) => setUserGoal(e.target.value)} 
                        className="w-full bg-white/[0.02] border border-white/[0.08] rounded-xl p-3.5 text-xs sm:text-sm text-slate-100 outline-none focus:border-white/20 min-h-[110px] resize-none font-medium placeholder:text-slate-600 transition-colors"
                        placeholder="Ex: Improve hill climb efficiency..."
                      />
                    </div>
                    <button 
                      onClick={() => { 
                        safeSetItem("wattson_goal", userGoal); 
                        if (currentUser) syncToCloud({ userGoal });
                        setSuggestion(null); 
                        setGeneratedWeeks([]);
                        setWeeklyBriefing(null);
                        fetchWeeklyBriefingData(undefined, true, undefined, undefined, 1);
                        setSettingsView("main");
                      }}
                      className="w-full md:w-auto md:px-6 py-2.5 bg-white hover:bg-slate-200 text-slate-950 font-semibold text-xs uppercase tracking-wider rounded-xl transition-all active:scale-[0.99] cursor-pointer"
                    >
                      Save Ambition
                    </button>
                  </div>
                )}

                {settingsView === "ftp" && (
                  <div className="space-y-4 animate-in fade-in duration-200 max-w-xl">
                    <div className="bg-white/[0.02] p-6 md:p-8 rounded-2xl border border-white/[0.06] flex flex-col items-center">
                      <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider mb-4">Functional Threshold Power</span>
                      <div className="flex items-center gap-6">
                        <button 
                          onClick={() => {
                            const newVal = Math.max(0, (ftp || 200) - 5);
                            setFtp(newVal);
                            safeSetItem("wattson_ftp", newVal.toString());
                          }}
                          className="w-11 h-11 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-center text-slate-300 active:scale-95 transition-all hover:bg-white/[0.06] cursor-pointer"
                          aria-label="Decrease FTP"
                        >
                          <ChevronLeft size={18} />
                        </button>
                        <div className="flex flex-col items-center min-w-[100px]">
                          <span className="text-4xl font-bold text-white tracking-tight font-mono tabular-nums">{ftp || "---"}</span>
                          <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-widest mt-1">Watts</span>
                        </div>
                        <button 
                          onClick={() => {
                            const newVal = (ftp || 200) + 5;
                            setFtp(newVal);
                            safeSetItem("wattson_ftp", newVal.toString());
                          }}
                          className="w-11 h-11 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-center text-slate-300 active:scale-95 transition-all hover:bg-white/[0.06] cursor-pointer"
                          aria-label="Increase FTP"
                        >
                          <ChevronRight size={18} />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {settingsView === "rider_profile" && renderRiderProfileSection()}

                {settingsView === "training_method" && (() => {
                  const primaryOptions: {
                    id: TrainingMode;
                    label: string;
                    subtitle: string;
                    icon: React.ComponentType<{ size?: number; className?: string }>;
                  }[] = [
                    { id: 'cycling', label: 'Cycling', subtitle: 'Road, gravel & MTB', icon: Bike },
                    { id: 'triathlon', label: 'Triathlon', subtitle: 'Swim, bike & run', icon: ActivityIcon },
                    { id: 'running', label: 'Running', subtitle: 'Road & trail', icon: Footprints }
                  ];

                  const supplementaryCatalog: {
                    id: SupplementaryDiscipline;
                    label: string;
                    hint: string;
                    icon: React.ComponentType<{ size?: number; className?: string }>;
                  }[] = [
                    { id: 'strength', label: 'Gym / Strength', hint: 'Weights & force', icon: Dumbbell },
                    { id: 'running', label: 'Running', hint: 'Cross-training runs', icon: Footprints },
                    { id: 'cycling', label: 'Cycling', hint: 'Cross-training rides', icon: Bike },
                    { id: 'swimming', label: 'Swimming', hint: 'Pool & low-impact', icon: Waves },
                    { id: 'mobility', label: 'Core & Mobility', hint: 'Core, yoga & stretch', icon: Sparkles }
                  ];

                  const allowedSuppIds: SupplementaryDiscipline[] =
                    trainingMode === 'triathlon'
                      ? ['strength', 'mobility']
                      : trainingMode === 'running'
                        ? ['strength', 'cycling', 'swimming', 'mobility']
                        : ['strength', 'running', 'swimming', 'mobility'];

                  const visibleSuppOptions = supplementaryCatalog.filter(item => allowedSuppIds.includes(item.id));

                  const handleSelectPrimaryDiscipline = (mode: TrainingMode) => {
                    if (mode === trainingMode) return;
                    const nextAllowed: SupplementaryDiscipline[] =
                      mode === 'triathlon'
                        ? ['strength', 'mobility']
                        : mode === 'running'
                          ? ['strength', 'cycling', 'swimming', 'mobility']
                          : ['strength', 'running', 'swimming', 'mobility'];
                    const prunedSupp = supplementaryDisciplines.filter(d => nextAllowed.includes(d));
                    setTrainingMode(mode);
                    trainingModeRef.current = mode;
                    localStorage.setItem("wattson_training_mode", mode);
                    setSupplementaryDisciplines(prunedSupp);
                    supplementaryDisciplinesRef.current = prunedSupp;
                    safeSetItem("wattson_supplementary_disciplines", JSON.stringify(prunedSupp));

                    const cleanedCtx = scrubDisallowedDirectives(planContextRef.current, mode, prunedSupp);
                    if (cleanedCtx !== planContextRef.current) {
                      planContextRef.current = cleanedCtx;
                      setPlanContext(cleanedCtx);
                      if (cleanedCtx) safeSetItem('wattson_plan_context', cleanedCtx);
                      else localStorage.removeItem('wattson_plan_context');
                    }
                    localStorage.removeItem('wattson_daily_cache');
                    setSuggestion(null);
                    setGeneratedWeeks([]);
                    setWeeklyBriefing(null);
                    fetchWeeklyBriefingData(cleanedCtx || undefined, true, undefined, mode, 1);
                  };

                  const handleToggleSupplementary = (disc: SupplementaryDiscipline) => {
                    const exists = supplementaryDisciplines.includes(disc);
                    const next = exists
                      ? supplementaryDisciplines.filter(d => d !== disc)
                      : [...supplementaryDisciplines, disc];
                    setSupplementaryDisciplines(next);
                    supplementaryDisciplinesRef.current = next;
                    safeSetItem("wattson_supplementary_disciplines", JSON.stringify(next));

                    localStorage.removeItem('wattson_daily_cache');
                    pruneStaleAiCaches();

                    let nextCtx = planContextRef.current;
                    let nextBriefingStr: string | undefined;

                    if (exists) {
                      nextCtx = stripDirectivesForDisabledDiscipline(planContextRef.current, disc);
                      if (nextCtx !== planContextRef.current) {
                        planContextRef.current = nextCtx;
                        setPlanContext(nextCtx);
                        if (nextCtx) safeSetItem('wattson_plan_context', nextCtx);
                        else localStorage.removeItem('wattson_plan_context');
                      }

                      if (weeklyBriefingRef.current) {
                        const scrubbed = harmonizeBriefingWithAvailability(
                          normalizeBriefingDays(weeklyBriefingRef.current, nextCtx, trainingMode, next, trainingMethodologyRef.current),
                          nextCtx,
                          ftp || 250
                        );
                        weeklyBriefingRef.current = scrubbed;
                        setWeeklyBriefing(scrubbed);
                        nextBriefingStr = JSON.stringify(scrubbed);
                        safeSetItem('wattson_saved_weekly_briefing', nextBriefingStr);
                      }

                      if (suggestion) {
                        const primaryFocusType = detectWorkoutFocusType(suggestion.primary?.title);
                        if (primaryFocusType && !isFocusTypeAllowedBySettings(primaryFocusType, trainingMode, next)) {
                          setSuggestion(null);
                        }
                      }
                    }

                    if (currentUserRef.current) {
                      syncToCloud({
                        supplementaryDisciplines: next,
                        ...(exists ? { planContext: nextCtx || '' } : {}),
                        ...(nextBriefingStr ? { weeklyBriefingJson: nextBriefingStr } : {})
                      });
                    }
                  };

                  return (
                  <div className="space-y-4 animate-in fade-in duration-200 px-1 md:px-0">
                    <div className="space-y-3 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-4 lg:items-start">
                      {/* Primary Discipline + Supplementary Cross-Training Submenu */}
                      <div className="lg:col-span-7 bg-white/[0.02] p-4 rounded-xl border border-white/[0.06] space-y-3.5">
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between px-0.5">
                            <span className="text-[10px] font-bold text-white uppercase tracking-wider">Primary Discipline</span>
                            <span className="text-[9px] text-slate-400 font-medium">Main sport focus</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            {primaryOptions.map((opt) => {
                              const isSelected = trainingMode === opt.id;
                              const Icon = opt.icon;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => handleSelectPrimaryDiscipline(opt.id)}
                                  className={`flex flex-col items-center justify-center gap-1 py-2.5 px-2 rounded-xl border transition-all active:scale-95 cursor-pointer ${
                                    isSelected
                                      ? "bg-emerald-500/12 border-emerald-500/40 text-white font-bold shadow-[0_0_20px_rgba(16,185,129,0.08)]"
                                      : "bg-white/[0.015] border-white/[0.06] text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]"
                                  }`}
                                >
                                  <Icon size={15} className={isSelected ? "text-emerald-400" : "text-slate-500"} />
                                  <span className="text-[10px] uppercase tracking-wider">{opt.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Contextual Supplementary Training Submenu */}
                        <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
                          <div className="flex items-center justify-between px-0.5">
                            <span className="text-[9.5px] font-bold text-slate-200 uppercase tracking-wider">Include Other Training</span>
                            <span className="text-[9px] font-mono text-emerald-400/90 font-semibold">
                              {supplementaryDisciplines.length > 0 ? `${supplementaryDisciplines.length} active` : 'Optional'}
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-400 leading-relaxed px-0.5">
                            {trainingMode === 'triathlon'
                              ? 'Swim, bike & run are already included. Enable strength or mobility so you can add them anytime via chat.'
                              : `Allow waTTson to schedule supplementary sessions in your ${trainingMode} plan when requested via chat.`}
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            {visibleSuppOptions.map((item) => {
                              const active = supplementaryDisciplines.includes(item.id);
                              const Icon = item.icon;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => handleToggleSupplementary(item.id)}
                                  aria-pressed={active}
                                  className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-left transition-all active:scale-[0.98] cursor-pointer ${
                                    active
                                      ? "bg-emerald-500/10 border-emerald-500/30 text-white"
                                      : "bg-white/[0.01] border-white/[0.06] text-slate-400 hover:text-slate-200 hover:bg-white/[0.03]"
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                                      active
                                        ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                                        : "bg-white/[0.03] border-white/[0.06] text-slate-500"
                                    }`}>
                                      <Icon size={13} />
                                    </div>
                                    <div className="min-w-0">
                                      <p className={`text-[10.5px] font-semibold truncate ${active ? "text-white" : "text-slate-300"}`}>
                                        {item.label}
                                      </p>
                                      <p className="text-[8.5px] text-slate-500 truncate">{item.hint}</p>
                                    </div>
                                  </div>
                                  <div className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                                    active
                                      ? "bg-emerald-500 border-emerald-400 text-slate-950"
                                      : "border-white/15 bg-transparent"
                                  }`}>
                                    {active && <Check size={10} strokeWidth={3} />}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="lg:col-span-5 space-y-3">
                      <div className="bg-white/[0.02] p-4 rounded-xl border border-white/[0.06] space-y-2.5">
                        <div className="flex items-center justify-between px-0.5">
                          <span className="text-[10px] font-bold text-white uppercase tracking-wider">Methodology</span>
                          <span className="text-[9px] text-slate-400 font-medium">Distribution model</span>
                        </div>
                        <div className="space-y-1.5">
                          {["polarized", "pyramidal", "norwegian"].map((m) => {
                            const isSelected = trainingMethodology === m;
                            return (
                              <button
                                key={m}
                                onClick={() => {
                                  const nextMethod = m as TrainingMethodology;
                                  trainingMethodologyRef.current = nextMethod;
                                  setTrainingMethodology(nextMethod);
                                  localStorage.setItem("wattson_training_methodology", nextMethod);
                                  localStorage.removeItem("wattson_daily_cache");
                                  localStorage.removeItem("wattson_saved_weekly_briefing");
                                  setSuggestion(null);
                                  setGeneratedWeeks([]);
                                  setWeeklyBriefing(null);
                                  weeklyBriefingRef.current = null;
                                  fetchWeeklyBriefingData(undefined, true, undefined, undefined, 1, null, nextMethod);
                                }}
                                className={`w-full py-2.5 px-3.5 rounded-xl border text-left transition-all active:scale-[0.99] flex items-center justify-between cursor-pointer ${
                                  isSelected
                                    ? "bg-white/10 border-white/20 text-white font-semibold"
                                    : "bg-white/[0.01] border-white/5 text-slate-400 hover:text-slate-200"
                                }`}
                              >
                                <span className="text-[11px] uppercase tracking-wider">{m.replace("_", " ")}</span>
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setMethodologyInfo(m as TrainingMethodology);
                                    }}
                                    className="p-1 rounded-md text-slate-500 hover:text-slate-300 hover:bg-white/5 transition-colors"
                                  >
                                    <Info size={12} />
                                  </button>
                                  {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <MethodologyInfo />
                      </div>
                    </div>
                  </div>
                  );
                })()}

                {settingsView === "workout_library" && (
                  <WorkoutLibrary
                    ftp={ftp || 250}
                    creds={creds!}
                    hasRideToday={hasRideToday}
                    allowedSports={allowedLibrarySports}
                    onApplyAsSuggestion={handleApplyLibraryWorkout}
                    onClose={() => setSettingsView("main")}
                    onWorkoutUploaded={upsertIntervalsPlannedEvent}
                    onAddToWeeklyPlan={addLibraryWorkoutToWeeklyPlan}
                  />
                )}

                {settingsView === "notifications" && (
                  <div className="space-y-4 animate-in fade-in duration-200 pb-4 max-w-xl">
                    <div className="bg-white/[0.02] border border-white/[0.08] rounded-2xl p-5 space-y-4">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
                          <Bell size={20} />
                        </div>
                        <div>
                          <h2 className="text-sm font-bold text-white tracking-tight">Daily Morning Workout Reminders</h2>
                          <p className="text-xs text-slate-400 mt-0.5">Push today&apos;s tailored coaching summary to your phone or desktop.</p>
                        </div>
                      </div>

                      <div className="border-t border-white/[0.06] pt-4 space-y-4">
                        <div className="flex items-center justify-between gap-4">
                          <div>
                            <p className="text-xs font-bold text-white">Enable Notifications</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">Supports iPhone/Android PWA and desktop browsers.</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleToggleNotifications(!notifSettings.enabled)}
                            className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer ${
                              notifSettings.enabled ? 'bg-emerald-500' : 'bg-white/10'
                            }`}
                          >
                            <div className={`w-5 h-5 rounded-full bg-white absolute top-1 transition-transform ${
                              notifSettings.enabled ? 'translate-x-6' : 'translate-x-1'
                            }`} />
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-4 border-t border-white/[0.06] pt-4">
                          <div>
                            <p className="text-xs font-bold text-white">Reminder Time</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">Select your preferred morning check-in time.</p>
                          </div>
                          <input
                            type="time"
                            value={notifSettings.scheduledTime}
                            onChange={(e) => handleTimeChange(e.target.value)}
                            className="bg-white/[0.05] border border-white/10 rounded-xl px-3 py-2 text-xs font-mono font-bold text-white outline-none focus:border-emerald-500/50 cursor-pointer"
                          />
                        </div>

                        <div className="border-t border-white/[0.06] pt-4 flex items-center justify-between">
                          <div>
                            <p className="text-xs font-bold text-white">Test Notification</p>
                            <p className="text-[11px] text-slate-400 mt-0.5">Trigger an instant test notification right now.</p>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              const granted = await requestNotificationPermission();
                              if (!granted) {
                                alert('Please allow notifications in your browser settings first.');
                                return;
                              }
                              const cur = suggestion ? (showAlternative ? suggestion.alternative : suggestion.primary) : null;
                              const title = cur ? `🚴 Today: ${cur.title}` : `🚴 waTTson Daily Coaching`;
                              const body = cur ? `${cur.duration_minutes}m · ${cur.intensity} Intensity. ${cur.description}` : `Your daily training summary is ready!`;
                              sendWorkoutNotification(title, body);
                            }}
                            className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 text-xs font-bold text-white transition-all active:scale-95 cursor-pointer"
                          >
                            Send Test Notification
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {settingsView === "telegram" && (
                  <TelegramSettingsPanel
                    currentUser={currentUser}
                    status={telegramStatus}
                    loading={telegramStatusLoading}
                    error={telegramStatusError}
                    onRefresh={refreshTelegramStatus}
                    onLinkConfirmed={handleTelegramLinkConfirmed}
                    onUnlinked={handleTelegramUnlinked}
                    onSyncNow={() => runTelegramSync(true, true)}
                  />
                )}

                {settingsView === "versions" && (
                  <div className="space-y-4 animate-in fade-in duration-200 pb-4">
                    {/* Installed Version Header */}
                    <div className="bg-white/[0.02] border border-white/[0.08] rounded-2xl p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-emerald-400 tabular-nums">
                          <span>Current Version</span>
                          <span className="text-slate-600">·</span>
                          <span className="text-slate-400">{LATEST_RELEASE.date}</span>
                        </div>
                        <p className="text-lg font-extrabold text-white tracking-tight font-mono tabular-nums mt-0.5">
                          v{APP_VERSION}
                        </p>
                      </div>
                      <button
                        onClick={() => setShowChangelog(true)}
                        className="min-h-[44px] px-3.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-bold text-slate-200 flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer shrink-0"
                      >
                        <Sparkles size={13} className="text-emerald-400" />
                        <span>What&apos;s New</span>
                      </button>
                    </div>

                    {/* Full Release Timeline */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      {APP_RELEASES.map((release, idx) => {
                        const isLatest = idx === 0;
                        return (
                          <div
                            key={release.version}
                            className={`rounded-2xl border p-4 space-y-3 ${
                              isLatest
                                ? 'bg-emerald-500/[0.03] border-emerald-500/20'
                                : 'bg-white/[0.02] border-white/[0.07]'
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2 border-b border-white/[0.06] pb-2.5">
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="text-sm font-extrabold text-white font-mono tabular-nums">
                                    v{release.version}
                                  </span>
                                  {isLatest && (
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                                      Latest
                                    </span>
                                  )}
                                </div>
                                <h3 className="text-xs font-bold text-slate-200 mt-0.5">
                                  {release.title}
                                </h3>
                              </div>
                              <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider shrink-0 tabular-nums">
                                {release.date}
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-400 leading-relaxed">
                              {release.summary}
                            </p>

                            <ul className="divide-y divide-white/[0.05]">
                              {release.changes.map((item, cIdx) => (
                                <li key={cIdx} className="py-2 first:pt-0 last:pb-0 flex items-start gap-2.5">
                                  <span
                                    className={`text-[10px] font-bold uppercase tracking-wider w-14 shrink-0 pt-0.5 ${
                                      item.type === 'New'
                                        ? 'text-emerald-400'
                                        : item.type === 'Improved'
                                        ? 'text-sky-400'
                                        : 'text-amber-400'
                                    }`}
                                  >
                                    {item.type}
                                  </span>
                                  <span className="text-[11px] text-slate-300 leading-relaxed flex-1">
                                    {item.text}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {settingsView === "system_status" && (
                  <SystemStatusPanel
                    creds={creds}
                    activities={activities}
                    wellnessData={wellnessData}
                    powerCurves={powerCurves}
                    intervalsPlannedWorkouts={intervalsPlannedWorkouts}
                    hasCalendarAccess={hasIntervalsCalendarAccess()}
                    isSyncingIntervals={isSyncing}
                    syncError={syncError}
                    onResyncIntervals={() => { if (creds) loadData(creds, false, false); }}
                    intervalsTelemetry={intervalsTelemetry}
                    llmStatus={llmStatus}
                    llmStatusLoading={llmStatusLoading}
                    llmStatusError={llmStatusError}
                    onRefreshLlmStatus={refreshLlmStatus}
                    clientLlmTelemetry={clientLlmTelemetry}
                    isCloudSignedIn={Boolean(currentUser)}
                    cloudSyncStatus={cloudSyncStatus}
                    lastSyncedAt={lastSyncedAt}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

    {showGoalEditor && (
      <div 
        className="fixed inset-0 z-[220] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200" 
        onClick={() => setShowGoalEditor(false)}
      >
        <div 
          className="bg-[#0c0e15] border-t sm:border border-white/10 w-full sm:max-w-md md:max-w-lg rounded-t-2xl sm:rounded-2xl p-5 md:p-6 shadow-2xl flex flex-col gap-3.5" 
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
            <h2 className="text-xs font-bold text-white uppercase tracking-wider">Target Goal</h2>
            <button 
              onClick={() => setShowGoalEditor(false)} 
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
              aria-label="Close"
            >
              <X size={16} />
            </button>
          </div>
          
          <div className="space-y-1.5">
            <label className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider">Primary Ambition</label>
            <textarea 
              value={userGoal} 
              onChange={(e) => setUserGoal(e.target.value)} 
              className="w-full bg-white/[0.02] border border-white/[0.08] rounded-xl p-3 text-xs text-slate-100 outline-none focus:border-white/20 min-h-[90px] resize-none font-medium placeholder:text-slate-600 transition-colors"
              placeholder="Ex: Improve hill climb efficiency..."
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={() => setShowGoalEditor(false)}
              className="flex-1 py-2.5 bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.08] text-slate-300 hover:text-white font-semibold text-xs uppercase tracking-wider rounded-xl transition-all cursor-pointer text-center"
            >
              Cancel
            </button>
            <button 
              onClick={() => { 
                safeSetItem('wattson_goal', userGoal); 
                if (currentUser) syncToCloud({ userGoal });
                setSuggestion(null); 
                setShowGoalEditor(false); 
                setGeneratedWeeks([]);
                setWeeklyBriefing(null);
                fetchWeeklyBriefingData(undefined, true, undefined, undefined, 1);
              }}
              className="flex-1 py-2.5 bg-white hover:bg-slate-200 text-slate-950 font-semibold text-xs uppercase tracking-wider rounded-xl transition-all active:scale-[0.98] cursor-pointer text-center"
            >
              Save Goal
            </button>
          </div>
        </div>
      </div>
    )}
    
    <AnimatePresence>
      {methodologyInfo && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[230] bg-black/80 backdrop-blur-md flex items-center justify-center p-4" 
          onClick={() => setMethodologyInfo(null)}
        >
          <motion.div 
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            className="bg-[#0c0e15] border border-white/10 w-full max-w-sm md:max-w-md rounded-2xl p-6 shadow-2xl flex flex-col gap-4" 
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20">
                  <Info size={16} className="text-emerald-400" />
                </div>
                <h2 className="text-sm font-bold text-white uppercase tracking-wider">{methodologyInfo}</h2>
              </div>
              <button 
                onClick={() => setMethodologyInfo(null)} 
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            
            <div className="space-y-3">
              <p className="text-xs text-slate-300 leading-relaxed font-medium">
                {methodologyInfo === 'polarized' && "The 80/20 rule. Focuses on 80% low-intensity (Zone 1/2) volume and 20% high-intensity intervals (Zone 5+). It strictly avoids the middle 'gray zone' (Zones 3/4) to maximize physiological adaptations while minimizing metabolic fatigue."}
                {methodologyInfo === 'pyramidal' && "A distribution where most time is spent in Zone 1/2, a significant amount in Zone 3/4 (Threshold), and the least amount in Zone 5+. This is ideal for base building and preparing for steady-state endurance events like time trials or long climbs."}
                {methodologyInfo === 'norwegian' && "Characterized by massive volume at low intensity combined with controlled, high-frequency threshold training (often 4x4 or double-threshold sessions). It emphasizes strict intensity control to accumulate maximum threshold volume without crossing the anaerobic limit."}
              </p>
              
              <div className="bg-white/[0.03] rounded-xl p-3 border border-white/[0.06]">
                <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-2">Key Characteristic</h4>
                <div className="flex items-center gap-2">
                  <Check size={14} className="text-emerald-400 shrink-0" />
                  <span className="text-[11px] text-slate-200 font-medium">
                    {methodologyInfo === 'polarized' && "Strict intensity discipline"}
                    {methodologyInfo === 'pyramidal' && "Balanced threshold progression"}
                    {methodologyInfo === 'norwegian' && "High-volume threshold accumulation"}
                  </span>
                </div>
              </div>
            </div>

            <button
              onClick={() => setMethodologyInfo(null)}
              className="w-full py-3 bg-white text-slate-950 font-bold text-xs uppercase tracking-widest rounded-xl transition-all active:scale-[0.98] cursor-pointer"
            >
              Close
            </button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
      {showWorkoutDetail && currentWorkout && (
        <div className="fixed inset-0 z-[220] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200" onClick={() => setShowWorkoutDetail(false)}>
          <div className="bg-[#0c0e15] border-t sm:border border-white/10 w-full sm:max-w-md md:max-w-2xl h-full sm:h-auto sm:max-h-[88dvh] rounded-none sm:rounded-[2.2rem] p-5 sm:p-6 shadow-[0_-10px_40px_rgba(0,0,0,0.8)] sm:shadow-2xl flex flex-col overflow-hidden relative" onClick={e => e.stopPropagation()}>
            
            {/* Mobile drag handle */}
            <div className="w-10 h-1 bg-white/20 rounded-full mx-auto mb-3 shrink-0 sm:hidden" />

            {/* Header */}
            <div className="flex items-center justify-between shrink-0 mb-3 pb-3 border-b border-white/5">
              <div className="flex items-center gap-2.5 min-w-0 pr-2">
                <div className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-extrabold text-[10px] tracking-wider uppercase shrink-0">
                  WORKOUT
                </div>
                <h3 className="text-sm sm:text-base font-black text-white italic tracking-tight uppercase truncate">
                  {currentWorkout.title}
                </h3>
              </div>
              <button onClick={() => setShowWorkoutDetail(false)} className="text-slate-400 hover:text-white p-1.5 rounded-full hover:bg-white/10 transition-colors shrink-0">
                <X size={18} />
              </button>
            </div>

            {/* Scrollable body content */}
            <div className="flex-1 overflow-y-auto custom-scrollbar pr-1 min-h-0 space-y-3.5">
              {/* Compact Metrics Strip */}
              {(() => {
                const workoutAvgWatts = calculateWorkoutAverageWatts(
                  currentWorkout.workout_steps,
                  ftp || 250,
                  weeklyBriefing?.ftp,
                  {
                    duration: currentWorkout.duration_minutes,
                    focus: currentWorkout.title,
                    intensity: currentWorkout.intensity,
                    tss: currentWorkout.tss
                  }
                );

                return (
                  <div className="grid grid-cols-3 gap-2 p-3 bg-white/[0.03] border border-white/5 rounded-2xl">
                    <div className="flex flex-col items-center justify-center text-center">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <Clock size={11} className="text-blue-400" /> Duration
                      </span>
                      <span className="text-xs sm:text-sm font-black text-white mt-0.5">
                        {currentWorkout.type === 'endurance' || currentWorkout.title.toLowerCase().includes('endurance')
                          ? (currentWorkout.duration_minutes % 60 === 0
                              ? `${currentWorkout.duration_minutes / 60}H`
                              : `${Math.floor(currentWorkout.duration_minutes / 60)}H${currentWorkout.duration_minutes % 60 > 0 ? (currentWorkout.duration_minutes % 60 < 10 ? `0${currentWorkout.duration_minutes % 60}` : currentWorkout.duration_minutes % 60) : ''}`)
                          : `${currentWorkout.duration_minutes} MIN`}
                      </span>
                    </div>
                    <div className="flex flex-col items-center justify-center text-center border-x border-white/5">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <Zap size={11} fill="currentColor" className="text-amber-400" /> Load
                      </span>
                      <span className="text-xs sm:text-sm font-black text-amber-400 mt-0.5">
                        {currentWorkout.tss || '--'} TSS
                      </span>
                    </div>
                    <div className="flex flex-col items-center justify-center text-center">
                      <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <ActivityIcon size={11} className="text-emerald-400" /> Target
                      </span>
                      <span className="text-xs sm:text-sm font-black text-emerald-400 mt-0.5 uppercase">
                        {workoutAvgWatts ? `${workoutAvgWatts}W` : '—'}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {currentWorkout.workout_steps && currentWorkout.workout_steps.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                  <div className="md:col-span-7 space-y-2.5">
                    {currentWorkout.description && (
                      <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-3 text-center md:text-left">
                        <p className="text-xs text-slate-300 leading-relaxed font-medium italic">
                          "{currentWorkout.description}"
                        </p>
                      </div>
                    )}
                    <VisualProfileChart 
                      steps={currentWorkout.workout_steps} 
                      currentFtp={ftp || undefined}
                      originalFtp={weeklyBriefing?.ftp}
                    />
                  </div>
                  <div className="md:col-span-5 bg-white/[0.02] border border-white/5 rounded-2xl p-3.5 space-y-2">
                    <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block border-b border-white/5 pb-1.5">
                      main interval(s)
                    </span>
                    <GroupedWorkoutStepsList 
                      steps={currentWorkout.workout_steps}
                      currentFtp={ftp || undefined}
                      originalFtp={weeklyBriefing?.ftp}
                      fontSize="sm"
                    />
                  </div>
                </div>
              ) : (
                currentWorkout.description && (
                  <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-3 text-center">
                    <p className="text-xs text-slate-300 leading-relaxed font-medium italic">
                      "{currentWorkout.description}"
                    </p>
                  </div>
                )
              )}
            </div>

            {/* Footer actions */}
            {(() => {
              const fallbackTargetDate = new Date();
              if (hasRideToday) fallbackTargetDate.setDate(fallbackTargetDate.getDate() + 1);
              const workoutDateStr = suggestion?.date || toLocalDateStr(fallbackTargetDate);
              const workoutSyncInfo = currentWorkout
                ? getPlannedWorkoutSyncInfo({
                    name: currentWorkout.title,
                    durationMinutes: currentWorkout.duration_minutes,
                    intensity: currentWorkout.intensity,
                    workoutSteps: currentWorkout.workout_steps
                  }, workoutDateStr)
                : { status: null };
              const isWorkoutOnCalendar = workoutSyncInfo.status === 'pushed';
              const isWorkoutOutdated = workoutSyncInfo.status === 'outdated';

              return (
                <div className="pt-3 shrink-0 border-t border-white/5 mt-auto space-y-2">
                  {syncErrorWorkout && (
                    <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300 font-medium text-center">
                      {syncErrorWorkout}
                    </div>
                  )}
                  {currentWorkout && currentWorkout.intensity !== 'Rest' && workoutSyncInfo.status && !syncSuccess && (
                    <div className={`px-3 py-1.5 rounded-xl border text-[10.5px] font-medium flex items-center justify-center gap-1.5 ${
                      isWorkoutOnCalendar
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                        : isWorkoutOutdated
                          ? 'bg-amber-500/10 border-amber-500/20 text-amber-300'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400'
                    }`}>
                      {isWorkoutOnCalendar ? (
                        <>
                          <CheckCircle2 size={12} className="shrink-0 text-emerald-400" />
                          <span>On your Intervals.icu calendar</span>
                        </>
                      ) : isWorkoutOutdated ? (
                        <>
                          <RefreshCw size={12} className="shrink-0 text-amber-400" />
                          <span className="truncate">Intervals.icu has "{workoutSyncInfo.matchedEvent?.name}"</span>
                        </>
                      ) : (
                        <>
                          <CalendarPlus size={12} className="shrink-0 text-blue-400" />
                          <span>Not pushed to Intervals.icu yet</span>
                        </>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {currentWorkout.intensity !== 'Rest' && (
                      <button
                        onClick={handleSyncCurrentWorkoutToIntervals}
                        disabled={syncingWorkout || removingWorkout}
                        className={`flex-1 py-3 px-3 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed ${
                          syncSuccess || isWorkoutOnCalendar
                            ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/25'
                            : isWorkoutOutdated
                              ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/25'
                              : 'bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 hover:text-blue-200 border border-blue-500/30'
                        }`}
                      >
                        {syncingWorkout ? (
                          <>
                            <Loader2 size={13} className="animate-spin shrink-0" />
                            <span>Pushing...</span>
                          </>
                        ) : syncSuccess ? (
                          <>
                            <Check size={13} className="shrink-0" />
                            <span>Pushed to Calendar</span>
                          </>
                        ) : isWorkoutOnCalendar || isWorkoutOutdated ? (
                          <>
                            <RefreshCw size={13} className="shrink-0" />
                            <span>Update on Intervals.icu</span>
                          </>
                        ) : (
                          <>
                            <Calendar size={13} className="shrink-0" />
                            <span>Push to Intervals.icu</span>
                          </>
                        )}
                      </button>
                    )}
                    <button 
                      onClick={() => { setShowWorkoutDetail(false); setSyncErrorWorkout(null); }}
                      className={`${currentWorkout.intensity !== 'Rest' ? 'px-4' : 'w-full'} py-3 bg-white/5 hover:bg-white/10 active:scale-[0.98] text-slate-300 hover:text-white rounded-xl text-xs font-black uppercase tracking-[0.15em] transition-all cursor-pointer`}
                    >
                      Close
                    </button>
                  </div>
                  {currentWorkout.intensity !== 'Rest' && (isWorkoutOnCalendar || isWorkoutOutdated) && workoutSyncInfo.matchedEvent?.id != null && (
                    <button
                      onClick={() => handleRemoveCurrentWorkoutFromIntervals(workoutSyncInfo.matchedEvent!.id)}
                      disabled={removingWorkout || syncingWorkout}
                      className="w-full py-2 px-3 rounded-xl text-[10px] font-semibold tracking-wide transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed bg-rose-500/[0.03] hover:bg-rose-500/10 text-rose-400/75 hover:text-rose-300 border border-rose-500/15 hover:border-rose-500/25"
                    >
                      {removingWorkout ? (
                        <>
                          <Loader2 size={12} className="animate-spin shrink-0" />
                          <span>Removing from Calendar...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 size={12} className="shrink-0" />
                          <span>Remove from Intervals.icu</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {selectedSuggestedDay && (() => {
          const index = weeklyBriefing ? weeklyBriefing.days.indexOf(selectedSuggestedDay) : -1;
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          const parsedSelectedDate = selectedSuggestedDate || parseBriefingDayDate(selectedSuggestedDay.day, today);
          const targetDate = parsedSelectedDate ? new Date(parsedSelectedDate) : new Date(today);
          if (!parsedSelectedDate && index !== -1) {
            targetDate.setDate(today.getDate() + index);
          }
          const weekday = targetDate.toLocaleDateString(undefined, { weekday: 'short' }).toUpperCase();
          const dayNum = targetDate.getDate();
          const daySyncKey = `${selectedSuggestedDay.day || 'day'}_${selectedSuggestedDay.focus || ''}`;
          const isSyncingThisDay = syncingDayInApp === daySyncKey;
          const isRemovingThisDay = removingDayInApp === daySyncKey;
          const isSyncedThisDay = syncSuccessInApp === daySyncKey;

          const weekIdx = getWeekForDayInApp(selectedSuggestedDay);
          const isReworking = reworkingWeeks.includes(weekIdx) || loadingWeeks[weekIdx];

          const currentFtp = ftp || 250;
          const isRest = (() => {
            const f = (selectedSuggestedDay.focus || '').toLowerCase();
            const i = (selectedSuggestedDay.intensity || '').toLowerCase();
            return f.includes('rest') || i === 'rest' || selectedSuggestedDay.load_target === 0;
          })();

          const isNonCyclingSession = isNonCyclingFocus(selectedSuggestedDay.focus);

          const targetWattsDisplay = (() => {
            if (isRest) return 'Rest';
            if (isNonCyclingSession) {
              const f = (selectedSuggestedDay.focus || '').toLowerCase();
              return /\b(?:run|running|jog|swim|swimming|pool)\b/.test(f) ? 'Pace / HR' : 'RPE / Effort';
            }
            
            const avgWatts = calculateWorkoutAverageWatts(
              selectedSuggestedDay.workout_steps,
              currentFtp,
              weeklyBriefing?.ftp,
              {
                duration: selectedSuggestedDay.duration_target,
                focus: selectedSuggestedDay.focus,
                intensity: selectedSuggestedDay.intensity,
                load_target: selectedSuggestedDay.load_target
              }
            );

            return avgWatts ? `${avgWatts}W` : '—';
          })();

          // Calibrated load target for display
          const displayLoadTarget = (() => {
            if (isRest) return 0;
            if (selectedSuggestedDay.load_target && selectedSuggestedDay.load_target > 0) {
              return selectedSuggestedDay.load_target;
            }
            const dur = selectedSuggestedDay.duration_target || 60;
            const f = (selectedSuggestedDay.focus || '').toLowerCase();
            if (f.includes('endurance') || f.includes('base') || f.includes('aerobic')) {
              return Math.round(dur * (60 / 90)); // ~60 TSS for 90m
            }
            if (f.includes('recovery')) return Math.round(dur * 0.35);
            return Math.round(dur * 0.75);
          })();

          const restRationale = isRest ? generateDataDrivenRestRationale({
            dayName: selectedSuggestedDay.day,
            stats,
            allDays: weeklyBriefing?.days,
            recentActivities: activities,
            wellness: wellnessData
          }) : null;

          const closeSelectedModal = () => {
            setSelectedSuggestedDay(null);
            setSelectedSuggestedDate(null);
            setSyncErrorInApp(null);
            setSyncSuccessInApp(null);
          };

          const daySyncInfo = getPlannedWorkoutSyncInfo({
            focus: selectedSuggestedDay.focus,
            durationMinutes: selectedSuggestedDay.duration_target,
            intensity: selectedSuggestedDay.intensity,
            workoutSteps: selectedSuggestedDay.workout_steps,
            isAdditionalSession: selectedSuggestedDay.isAdditionalSession,
            sessionSlot: selectedSuggestedDay.sessionSlot
          }, targetDate);
          const isAlreadyPushed = daySyncInfo.status === 'pushed';
          const isDayOutdated = daySyncInfo.status === 'outdated';

          return (
            <div className="fixed inset-0 z-[220] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200" onClick={closeSelectedModal}>
              <div className="bg-[#0c0e15] border-t sm:border border-white/10 w-full sm:max-w-md md:max-w-2xl h-auto max-h-[92dvh] sm:max-h-[88dvh] rounded-t-[2rem] sm:rounded-[2.2rem] p-4 sm:p-6 shadow-[0_-10px_40px_rgba(0,0,0,0.8)] sm:shadow-2xl flex flex-col overflow-hidden relative" onClick={e => e.stopPropagation()}>
                
                {/* Mobile drag handle */}
                <div className="w-10 h-1 bg-white/20 rounded-full mx-auto mb-2.5 shrink-0 sm:hidden" />

                {/* Header */}
                <div className="flex items-center justify-between shrink-0 mb-2.5 pb-2.5 border-b border-white/5">
                  <div className="flex items-center gap-2.5 min-w-0 pr-2">
                    <div className="px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 font-extrabold text-[10px] tracking-wider uppercase shrink-0">
                      {weekday} {dayNum}
                    </div>
                    <h3 className="text-sm sm:text-base font-black text-white italic tracking-tight uppercase truncate">
                      {formatPlannedRideTitle(selectedSuggestedDay.focus)}
                    </h3>
                  </div>
                  <button onClick={closeSelectedModal} className="text-slate-400 hover:text-white p-1 rounded-full hover:bg-white/10 transition-colors shrink-0">
                    <X size={18} />
                  </button>
                </div>

                {/* Scrollable body content */}
                <div className="flex-1 overflow-y-auto custom-scrollbar pr-0.5 min-h-0 space-y-2.5">
                  {isReworking ? (
                    <div className="w-full py-8 flex flex-col items-center justify-center bg-white/[0.02] rounded-2xl border border-white/5 text-center px-4">
                      <Loader2 size={22} className="animate-spin text-emerald-400 mb-2.5" />
                      <span className="text-[11px] font-black text-white uppercase tracking-wider mb-1">Calibrating Workout...</span>
                      <span className="text-[9px] font-medium text-slate-400">Applying custom adjustments</span>
                    </div>
                  ) : (
                    <>
                      {/* Compact Metrics Strip (For Active Workouts) */}
                      {!isRest && (
                        <div className="grid grid-cols-3 gap-2 p-2.5 bg-white/[0.03] border border-white/5 rounded-2xl">
                          <div className="flex flex-col items-center justify-center text-center">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                              <Clock size={11} className="text-blue-400" /> Duration
                            </span>
                            <span className="text-xs sm:text-sm font-black text-white mt-0.5">
                              {selectedSuggestedDay.duration_target <= 0 
                                ? '—' 
                                : ((selectedSuggestedDay.focus || '').toLowerCase().includes('endurance')
                                    ? (selectedSuggestedDay.duration_target % 60 === 0 
                                        ? `${selectedSuggestedDay.duration_target / 60}H` 
                                        : `${Math.floor(selectedSuggestedDay.duration_target / 60)}H${selectedSuggestedDay.duration_target % 60 > 0 ? (selectedSuggestedDay.duration_target % 60 < 10 ? `0${selectedSuggestedDay.duration_target % 60}` : selectedSuggestedDay.duration_target % 60) : ''}`)
                                    : `${selectedSuggestedDay.duration_target} MIN`)}
                            </span>
                          </div>
                          <div className="flex flex-col items-center justify-center text-center border-x border-white/5">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                              <Zap size={11} fill="currentColor" className="text-amber-400" /> Load
                            </span>
                            <span className="text-xs sm:text-sm font-black text-amber-400 mt-0.5">
                              {displayLoadTarget <= 0 ? '—' : `${displayLoadTarget} TSS`}
                            </span>
                          </div>
                          <div className="flex flex-col items-center justify-center text-center">
                            <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                              <ActivityIcon size={11} className="text-emerald-400" /> Target
                            </span>
                            <span className="text-xs sm:text-sm font-black text-emerald-400 mt-0.5 uppercase">
                              {targetWattsDisplay}
                            </span>
                          </div>
                        </div>
                      )}

                      {isRest ? (
                        <div className="space-y-2.5">
                          {/* 3 Metric Badges */}
                          {restRationale && (
                            <div className="grid grid-cols-3 gap-1.5">
                              {restRationale.metrics.map((m, mIdx) => {
                                const toneClass = m.tone === 'rose' ? 'text-rose-400' :
                                                  m.tone === 'amber' ? 'text-amber-400' :
                                                  m.tone === 'blue' ? 'text-blue-400' :
                                                  'text-emerald-400';
                                return (
                                  <div key={mIdx} className="bg-white/[0.03] border border-white/5 rounded-xl p-2 flex flex-col items-center text-center">
                                    <span className="text-[7.5px] font-bold text-slate-400 uppercase tracking-wider truncate max-w-full">{m.label}</span>
                                    <span className={`text-xs font-black font-mono mt-0.5 ${toneClass}`}>{m.value}</span>
                                    <span className="text-[7.5px] text-slate-400 truncate max-w-full mt-0.5 font-medium">{m.subtext}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {/* Data-Driven Physiological Rationale */}
                          {restRationale && (
                            <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-3 space-y-1.5">
                              <div className="flex items-center justify-between border-b border-white/5 pb-1">
                                <span className="text-[9px] font-black uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                                  <ActivityIcon size={11} className="text-emerald-400" /> Why Rest Today (Data-Driven)
                                </span>
                                <span className="text-[7.5px] font-mono text-slate-400 font-semibold uppercase tracking-wider">
                                  waTTson Biometrics
                                </span>
                              </div>

                              <p className="text-[11px] text-slate-200 leading-relaxed font-normal">
                                {restRationale.explanation}
                              </p>
                            </div>
                          )}

                          {/* Dynamic Physiological Recovery Focus */}
                          <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-3 space-y-1.5">
                            <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block border-b border-white/5 pb-1">
                              Recovery Focus
                            </span>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
                              {(restRationale?.physiologicalFocus?.slice(0, 2) || [
                                { icon: '⚡', title: 'Glycogen Resynthesis', description: 'Consume complex carbohydrates and clean hydration.' },
                                { icon: '🧬', title: 'Cellular Remodeling', description: 'Rest allows satellite cell activation and tissue repair.' }
                              ]).map((item, fIdx) => (
                                <div key={fIdx} className="flex items-start gap-1.5 bg-black/20 rounded-xl p-2 border border-white/[0.03]">
                                  <span className="text-xs shrink-0 mt-0.5">{item.icon}</span>
                                  <div className="flex flex-col min-w-0">
                                    <span className="text-[10px] font-bold text-slate-200 truncate">{item.title}</span>
                                    <span className="text-[9.5px] text-slate-400 leading-snug line-clamp-2">{item.description}</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {selectedSuggestedDay.workout_steps && selectedSuggestedDay.workout_steps.length > 0 ? (
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                              <div className="md:col-span-7 space-y-2.5">
                                {selectedSuggestedDay.why && (
                                  <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-3 text-center md:text-left">
                                    <p className="text-xs text-slate-300 leading-relaxed font-medium italic">
                                      "{selectedSuggestedDay.why}"
                                    </p>
                                  </div>
                                )}
                                <VisualProfileChart 
                                  steps={selectedSuggestedDay.workout_steps}
                                  currentFtp={ftp || undefined}
                                  originalFtp={weeklyBriefing?.ftp}
                                  isNonCycling={isNonCyclingSession}
                                />
                              </div>
                              <div className="md:col-span-5 bg-white/[0.02] border border-white/5 rounded-2xl p-3.5 space-y-2">
                                <span className="text-[9px] font-black uppercase tracking-wider text-slate-400 block border-b border-white/5 pb-1.5">
                                  main interval(s)
                                </span>
                                <GroupedWorkoutStepsList 
                                  steps={selectedSuggestedDay.workout_steps}
                                  currentFtp={ftp || undefined}
                                  originalFtp={weeklyBriefing?.ftp}
                                  fontSize="sm"
                                />
                              </div>
                            </div>
                          ) : (
                            selectedSuggestedDay.why && (
                              <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-3 text-center">
                                <p className="text-xs text-slate-300 leading-relaxed font-medium italic">
                                  "{selectedSuggestedDay.why}"
                                </p>
                              </div>
                            )
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Footer actions */}
                <div className="pt-3 shrink-0 border-t border-white/5 mt-auto space-y-2">
                  {syncErrorInApp && (
                    <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300 font-medium text-center">
                      {syncErrorInApp}
                    </div>
                  )}
                  {!isRest && !isReworking && daySyncInfo.status && !isSyncedThisDay && (
                    <div className={`px-3 py-1.5 rounded-xl border text-[10.5px] font-medium flex items-center justify-center gap-1.5 ${
                      isAlreadyPushed
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                        : isDayOutdated
                          ? 'bg-amber-500/10 border-amber-500/20 text-amber-300'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400'
                    }`}>
                      {isAlreadyPushed ? (
                        <>
                          <CheckCircle2 size={12} className="shrink-0 text-emerald-400" />
                          <span>Synced on your Intervals.icu calendar</span>
                        </>
                      ) : isDayOutdated ? (
                        <>
                          <RefreshCw size={12} className="shrink-0 text-amber-400" />
                          <span className="truncate">
                            Intervals.icu currently has "{daySyncInfo.matchedEvent?.name}"
                            {daySyncInfo.matchedEvent?.moving_time ? ` (${formatDuration(Math.round(daySyncInfo.matchedEvent.moving_time / 60))})` : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <CalendarPlus size={12} className="shrink-0 text-blue-400" />
                          <span>Not pushed to Intervals.icu yet</span>
                        </>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {!isRest && !isReworking && (
                      <button
                        onClick={() => handleSyncToIntervalsFromApp(selectedSuggestedDay, index, targetDate)}
                        disabled={isSyncingThisDay || isRemovingThisDay}
                        className={`flex-1 py-3 px-3 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed ${
                          isSyncedThisDay || isAlreadyPushed
                            ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/25'
                            : isDayOutdated
                              ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/25'
                              : 'bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 hover:text-blue-200 border border-blue-500/30'
                        }`}
                      >
                        {isSyncingThisDay ? (
                          <>
                            <Loader2 size={13} className="animate-spin shrink-0" />
                            <span>Pushing...</span>
                          </>
                        ) : isSyncedThisDay ? (
                          <>
                            <Check size={13} className="shrink-0" />
                            <span>Pushed to Calendar</span>
                          </>
                        ) : isAlreadyPushed || isDayOutdated ? (
                          <>
                            <RefreshCw size={13} className="shrink-0" />
                            <span>Update on Intervals.icu</span>
                          </>
                        ) : (
                          <>
                            <Calendar size={13} className="shrink-0" />
                            <span>Push to Intervals.icu</span>
                          </>
                        )}
                      </button>
                    )}
                    <button 
                      onClick={closeSelectedModal}
                      className={`${!isRest && !isReworking ? 'px-4' : 'w-full'} py-3 bg-white/5 hover:bg-white/10 active:scale-[0.98] text-slate-300 hover:text-white rounded-xl text-xs font-black uppercase tracking-[0.15em] transition-all cursor-pointer`}
                    >
                      Close
                    </button>
                  </div>
                  {!isRest && !isReworking && (isAlreadyPushed || isDayOutdated) && daySyncInfo.matchedEvent?.id != null && (
                    <button
                      onClick={() => handleRemoveFromIntervalsFromApp(selectedSuggestedDay, daySyncInfo.matchedEvent!.id)}
                      disabled={isRemovingThisDay || isSyncingThisDay}
                      className="w-full py-2 px-3 rounded-xl text-[10px] font-semibold tracking-wide transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed bg-rose-500/[0.03] hover:bg-rose-500/10 text-rose-400/75 hover:text-rose-300 border border-rose-500/15 hover:border-rose-500/25"
                    >
                      {isRemovingThisDay ? (
                        <>
                          <Loader2 size={12} className="animate-spin shrink-0" />
                          <span>Removing from Calendar...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 size={12} className="shrink-0" />
                          <span>Remove from Intervals.icu</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
      })()}

      {/* Past Ride Detail Modal */}
      {selectedActivity && creds && (
        <CoachingModal 
          activity={selectedActivity} 
          creds={creds} 
          onClose={() => setSelectedActivity(null)} 
          userGoal={userGoal} 
          ftp={ftp || undefined}
          allActivities={activities || undefined}
        />
      )}

      {/* Plan & Change Modal */}
      {showRequestChangeModal && (
        <PlanAndChangeModal
          isOpen={showRequestChangeModal}
          onClose={() => setShowRequestChangeModal(false)}
          weeklyBriefing={weeklyBriefing}
          activities={activities}
          suggestion={suggestion}
          onApplyPlan={(directiveText, updatedDays) => {
            handleApplyScheduleChange(directiveText, updatedDays);
          }}
          planContext={planContext}
          onUpdatePlanContext={(newContext) => {
            setPlanContext(newContext);
            if (newContext) {
              safeSetItem('wattson_plan_context', newContext);
            } else {
              localStorage.removeItem('wattson_plan_context');
            }
          }}
          userGoal={userGoal}
          hasRideToday={hasRideToday}
          trainingMode={trainingMode}
        />
      )}

      {/* Workout Library Popup Modal for Replacing a Planned Workout */}
      {replaceTarget && (() => {
        const dateStr = toLocalDateStr(replaceTarget.date);
        const dateLabel = replaceTarget.date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
        const isSecond = Boolean(replaceTarget.day.isAdditionalSession);

        return (
          <div className="fixed inset-0 z-[220] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200" onClick={() => setReplaceTarget(null)}>
            <div className="bg-[#0c0e15] border-t sm:border border-white/10 w-full sm:max-w-md md:max-w-2xl lg:max-w-3xl h-[88dvh] sm:h-auto sm:max-h-[85dvh] rounded-t-2xl sm:rounded-2xl p-5 md:p-6 shadow-2xl flex flex-col overflow-hidden space-y-3.5" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-3 shrink-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <BookOpen size={14} className="text-blue-400 shrink-0" />
                    <h3 className="text-xs font-bold text-white uppercase tracking-wider">Workout Library</h3>
                    <span className="px-2 py-0.5 rounded-md text-[9px] font-mono font-semibold bg-white/[0.06] text-slate-300 border border-white/[0.08]">
                      {dateLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 truncate mt-1">
                    Replacing: {replaceTarget.day.focus || 'Rest Day'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplaceTarget(null)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto custom-scrollbar pr-0.5 min-h-0">
                <WorkoutLibrary
                  ftp={ftp || 250}
                  creds={creds!}
                  hasRideToday={hasRideToday}
                  allowedSports={allowedLibrarySports}
                  replaceContext={{
                    dateStr,
                    dateLabel,
                    currentFocus: replaceTarget.day.focus || 'Rest Day',
                    isAdditionalSession: isSecond
                  }}
                  onSelectForReplace={(workout) => {
                    addLibraryWorkoutToWeeklyPlan(workout, dateStr, false, isSecond);
                    setReplaceTarget(null);
                  }}
                  onApplyAsSuggestion={handleApplyLibraryWorkout}
                  onClose={() => setReplaceTarget(null)}
                  onWorkoutUploaded={upsertIntervalsPlannedEvent}
                  onAddToWeeklyPlan={addLibraryWorkoutToWeeklyPlan}
                />
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06] shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    handleRemoveWorkout(replaceTarget.date, replaceTarget.day);
                    setReplaceTarget(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-white/[0.03] hover:bg-red-500/10 border border-white/[0.08] hover:border-red-500/30 text-[10.5px] font-bold uppercase tracking-wider text-slate-300 hover:text-red-300 flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                >
                  <Coffee size={13} />
                  <span>{isSecond ? 'Remove 2nd Session' : 'Make Rest Day'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setReplaceTarget(null)}
                  className="px-4 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[10.5px] font-bold uppercase tracking-wider text-slate-300 hover:text-white transition-all cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {reasoningPopup && (
        <div className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm" onClick={() => setReasoningPopup(null)}>
          <div className="bg-[#0c0e15] border border-white/10 w-full max-w-sm md:max-w-md rounded-2xl p-5 md:p-6 shadow-2xl animate-in zoom-in-95 duration-200 space-y-3" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-2">
              <h3 className="text-xs font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles size={13} className="text-emerald-400" /> {reasoningPopup.title}
              </h3>
              <button onClick={() => setReasoningPopup(null)} className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer">
                <X size={14} />
              </button>
            </div>
            <p className="text-slate-300 text-xs leading-relaxed font-normal">"{reasoningPopup.content}"</p>
            <button 
              onClick={() => setReasoningPopup(null)} 
              className="w-full py-2 bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] rounded-xl text-[10px] font-bold uppercase tracking-wider text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Suggestion Detail Modal */}
      {showSuggestionDetail && suggestion && (
        <div className="fixed inset-0 z-[220] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200" onClick={() => setShowSuggestionDetail(false)}>
          <div className="bg-[#0c0e15] border-t sm:border border-white/10 w-full sm:max-w-md md:max-w-2xl rounded-t-2xl sm:rounded-2xl p-5 md:p-6 shadow-2xl overflow-y-auto max-h-[90vh] space-y-3.5" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-2.5">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-wider bg-white/10 text-slate-300 border border-white/10">
                  {hasRideToday ? "Tomorrow" : "Today"}
                </span>
                <h3 className="text-xs font-bold text-white uppercase tracking-wider truncate">
                  {currentWorkout?.title}
                </h3>
              </div>
              <button onClick={() => setShowSuggestionDetail(false)} className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer">
                <X size={16} />
              </button>
            </div>
            
            <div className="grid grid-cols-2 gap-2 bg-white/[0.02] p-2.5 rounded-xl border border-white/[0.06] text-center">
              <div className="flex items-center justify-center gap-1.5 text-xs text-slate-200 font-mono">
                <Clock size={13} className="text-slate-400" />
                <span>{formatDuration(currentWorkout?.duration_minutes || 0)}</span>
              </div>
              <div className="flex items-center justify-center gap-1.5 text-xs text-slate-200 font-mono border-l border-white/[0.06]">
                <Zap size={13} className="text-amber-400" />
                <span>{currentWorkout?.tss || 45} TSS</span>
              </div>
            </div>

            <div className="bg-white/[0.02] p-3 md:p-4 rounded-xl border border-white/[0.06] space-y-2">
              <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">Session Structure</span>
              <div className="max-h-[260px] md:max-h-[320px] overflow-y-auto custom-scrollbar">
                {currentWorkout?.workout_steps && currentWorkout.workout_steps.length > 0 ? (
                  isEnduranceWorkout(currentWorkout) ? (
                    <VisualProfileChart 
                      steps={currentWorkout.workout_steps} 
                      currentFtp={ftp || undefined}
                      originalFtp={weeklyBriefing?.ftp}
                      isNonCycling={isNonCyclingFocus(currentWorkout.title)}
                    />
                  ) : (
                    <GroupedWorkoutStepsList 
                      steps={currentWorkout.workout_steps}
                      currentFtp={ftp || undefined}
                      originalFtp={weeklyBriefing?.ftp}
                      fontSize="sm"
                    />
                  )
                ) : (
                  <p className="text-xs text-slate-300 leading-relaxed font-medium">
                    {suggestion.reasoning}
                  </p>
                )}
              </div>
            </div>

            {(() => {
              const fallbackTargetDate = new Date();
              if (hasRideToday) fallbackTargetDate.setDate(fallbackTargetDate.getDate() + 1);
              const workoutDateStr = suggestion?.date || toLocalDateStr(fallbackTargetDate);
              const workoutSyncInfo = currentWorkout
                ? getPlannedWorkoutSyncInfo({
                    name: currentWorkout.title,
                    durationMinutes: currentWorkout.duration_minutes,
                    intensity: currentWorkout.intensity,
                    workoutSteps: currentWorkout.workout_steps
                  }, workoutDateStr)
                : { status: null };
              const isWorkoutOnCalendar = workoutSyncInfo.status === 'pushed';
              const isWorkoutOutdated = workoutSyncInfo.status === 'outdated';

              return (
                <>
                  {syncErrorWorkout && (
                    <div className="px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/20 text-[11px] text-rose-300 font-medium text-center">
                      {syncErrorWorkout}
                    </div>
                  )}
                  {currentWorkout && currentWorkout.intensity !== 'Rest' && workoutSyncInfo.status && !syncSuccess && (
                    <div className={`px-3 py-1.5 rounded-xl border text-[10.5px] font-medium flex items-center justify-center gap-1.5 ${
                      isWorkoutOnCalendar
                        ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                        : isWorkoutOutdated
                          ? 'bg-amber-500/10 border-amber-500/20 text-amber-300'
                          : 'bg-white/[0.02] border-white/[0.06] text-slate-400'
                    }`}>
                      {isWorkoutOnCalendar ? (
                        <>
                          <CheckCircle2 size={12} className="shrink-0 text-emerald-400" />
                          <span>Synced on your Intervals.icu calendar</span>
                        </>
                      ) : isWorkoutOutdated ? (
                        <>
                          <RefreshCw size={12} className="shrink-0 text-amber-400" />
                          <span className="truncate">Intervals.icu has "{workoutSyncInfo.matchedEvent?.name}"</span>
                        </>
                      ) : (
                        <>
                          <CalendarPlus size={12} className="shrink-0 text-blue-400" />
                          <span>Not pushed to Intervals.icu yet</span>
                        </>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {currentWorkout && currentWorkout.intensity !== 'Rest' && (
                      <button
                        onClick={handleSyncCurrentWorkoutToIntervals}
                        disabled={syncingWorkout || removingWorkout}
                        className={`flex-1 py-2.5 px-3 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed ${
                          syncSuccess || isWorkoutOnCalendar
                            ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/25'
                            : isWorkoutOutdated
                              ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/25'
                              : 'bg-blue-500/15 hover:bg-blue-500/25 text-blue-300 hover:text-blue-200 border border-blue-500/30'
                        }`}
                      >
                        {syncingWorkout ? (
                          <>
                            <Loader2 size={12} className="animate-spin shrink-0" />
                            <span>Pushing...</span>
                          </>
                        ) : syncSuccess ? (
                          <>
                            <Check size={12} className="shrink-0" />
                            <span>Pushed to Calendar</span>
                          </>
                        ) : isWorkoutOnCalendar || isWorkoutOutdated ? (
                          <>
                            <RefreshCw size={12} className="shrink-0" />
                            <span>Update on Intervals.icu</span>
                          </>
                        ) : (
                          <>
                            <Calendar size={12} className="shrink-0" />
                            <span>Push to Intervals.icu</span>
                          </>
                        )}
                      </button>
                    )}
                    <button 
                      onClick={() => { setShowSuggestionDetail(false); setSyncErrorWorkout(null); }}
                      className={`${currentWorkout && currentWorkout.intensity !== 'Rest' ? 'px-4' : 'w-full'} py-2.5 bg-white hover:bg-slate-200 text-slate-950 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all cursor-pointer`}
                    >
                      Close
                    </button>
                  </div>
                  {currentWorkout && currentWorkout.intensity !== 'Rest' && (isWorkoutOnCalendar || isWorkoutOutdated) && workoutSyncInfo.matchedEvent?.id != null && (
                    <button
                      onClick={() => handleRemoveCurrentWorkoutFromIntervals(workoutSyncInfo.matchedEvent!.id)}
                      disabled={removingWorkout || syncingWorkout}
                      className="w-full py-2 px-3 rounded-xl text-[10px] font-semibold tracking-wide transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed bg-rose-500/[0.03] hover:bg-rose-500/10 text-rose-400/75 hover:text-rose-300 border border-rose-500/15 hover:border-rose-500/25"
                    >
                      {removingWorkout ? (
                        <>
                          <Loader2 size={12} className="animate-spin shrink-0" />
                          <span>Removing from Calendar...</span>
                        </>
                      ) : (
                        <>
                          <Trash2 size={12} className="shrink-0" />
                          <span>Remove from Intervals.icu</span>
                        </>
                      )}
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      )}

      {showInsights && (
        <div 
          className="fixed inset-0 z-[220] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200" 
          onClick={() => setShowInsights(false)}
        >
          <div 
            className="bg-[#0a0c14] border border-white/[0.08] w-full max-w-[420px] md:max-w-2xl rounded-2xl sm:rounded-3xl p-4 sm:p-6 shadow-2xl flex flex-col relative select-none overflow-hidden" 
            onClick={e => e.stopPropagation()}
            onWheel={handleWheel}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            {/* Header */}
            <div className="flex items-center justify-between shrink-0 mb-3 pb-2.5 border-b border-white/[0.06]">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                  <TrendingUp size={13} />
                </div>
                <h2 className="text-sm sm:text-base font-bold text-white tracking-tight">Training Insights</h2>
              </div>
              <button 
                onClick={() => setShowInsights(false)} 
                className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-white/[0.04] transition-colors shrink-0 cursor-pointer"
                title="Close"
              >
                <X size={16} />
              </button>
            </div>

            {renderInsightsContent('modal')}
          </div>
        </div>
      )}

      <ChangelogModal
        isOpen={showChangelog}
        onClose={dismissChangelog}
        version={LATEST_RELEASE.version}
        date={LATEST_RELEASE.date}
        title={LATEST_RELEASE.title}
        summary={LATEST_RELEASE.summary}
        changes={LATEST_RELEASE.changes}
        onViewAllVersions={() => {
          dismissChangelog();
          setActiveTab('settings');
          setSettingsView('versions');
        }}
      />
      {/* Floating Modern Navigation Dock (Mobile only) */}
      {!isKeyboardOpen && (
        <div
          className="md:hidden fixed left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-[340px] bg-[#080b11]/90 backdrop-blur-xl border border-white/[0.08] rounded-2xl p-1 shadow-[0_8px_30px_rgba(0,0,0,0.6)] flex items-center justify-between gap-1"
          style={{ bottom: 'max(0.5rem, calc(env(safe-area-inset-bottom, 0px) * 0.45 + 6px))' }}
        >
          {[
            { id: 'dashboard', icon: LayoutDashboard, label: 'Overview' },
            { id: 'rides', icon: trainingMode === 'cycling' ? Bike : ActivityIcon, label: trainingMode === 'cycling' ? 'Rides' : 'Training' },
            { id: 'chat', icon: MessageSquare, label: 'waTTson' },
            { id: 'settings', icon: User, label: 'Profile' }
          ].map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className="relative flex-1 py-1.5 flex flex-col items-center justify-center gap-0.5 rounded-xl transition-all duration-200 active:scale-95 group overflow-hidden"
              >
                {isActive && (
                  <motion.div
                    layoutId="activeTabPill"
                    className="absolute inset-0 bg-emerald-500/10 border border-emerald-500/20 rounded-xl"
                    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                  />
                )}
                <Icon 
                  size={15} 
                  className={`transition-colors duration-200 ${
                    isActive ? 'text-emerald-400' : 'text-slate-400 group-hover:text-slate-200'
                  }`} 
                />
                <span 
                  className={`text-[8.5px] uppercase tracking-wider transition-all duration-200 ${
                    isActive ? 'text-emerald-400 font-semibold' : 'text-slate-500 group-hover:text-slate-400 font-normal'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      )}
      </div>
    </div>
  );
};

export default App;
