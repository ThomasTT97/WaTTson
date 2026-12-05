import React, { useState, useMemo, useRef, useEffect } from 'react';
import { 
  Search, Clock, Zap, Calendar, Check, Loader2, ArrowRight, 
  ChevronRight, X, Activity, Coffee, Bike, Gauge, Flame, TrendingUp, Dumbbell, Timer 
} from 'lucide-react';
import { LibraryWorkout, WORKOUT_LIBRARY } from '../services/workoutLibrary';
import { IntervalsCredentials, PlannedWorkout, TrainingMethodology, formatDuration } from '../types';
import { uploadWorkout } from '../services/intervalsService';
import { 
  VisualProfileChart, 
  GroupedWorkoutStepsList, 
  calculateWorkoutAverageWatts 
} from './StepLabel';
import { formatPlannedRideTitle } from './SuggestedWorkoutCard';

interface WorkoutLibraryProps {
  ftp: number;
  creds: IntervalsCredentials;
  hasRideToday?: boolean;
  allowedSports?: LibraryWorkout['sport'][];
  trainingMethodology?: TrainingMethodology;
  replaceContext?: {
    dateStr: string;
    dateLabel: string;
    currentFocus: string;
    isAdditionalSession?: boolean;
  };
  onSelectForReplace?: (workout: LibraryWorkout) => void;
  onApplyAsSuggestion: (workout: LibraryWorkout, appendAsSecondSession?: boolean) => void;
  onClose: () => void;
  onWorkoutUploaded?: (event: PlannedWorkout) => void;
  onAddToWeeklyPlan?: (
    workout: LibraryWorkout,
    dateStr: string,
    skipSuggestionSync?: boolean,
    appendAsSecondSession?: boolean
  ) => void;
}

const CATEGORY_META: Record<
  LibraryWorkout['category'],
  {
    subtitle: string;
    icon: React.ComponentType<{ size?: number; className?: string }>;
    accentText: string;
    iconBox: string;
    activeBorder: string;
  }
> = {
  'Recovery': {
    subtitle: 'Active flush',
    icon: Coffee,
    accentText: 'text-emerald-400',
    iconBox: 'bg-emerald-500/12 border-emerald-500/25 text-emerald-400',
    activeBorder: 'bg-emerald-500/10 border-emerald-400/45'
  },
  'Endurance': {
    subtitle: 'Zone 2 base',
    icon: Bike,
    accentText: 'text-blue-400',
    iconBox: 'bg-blue-500/12 border-blue-500/25 text-blue-400',
    activeBorder: 'bg-blue-500/10 border-blue-400/45'
  },
  'Tempo/Sweet Spot': {
    subtitle: '88–94% FTP',
    icon: Gauge,
    accentText: 'text-amber-400',
    iconBox: 'bg-amber-500/12 border-amber-500/25 text-amber-400',
    activeBorder: 'bg-amber-500/10 border-amber-400/45'
  },
  'Threshold': {
    subtitle: 'Sustained FTP',
    icon: TrendingUp,
    accentText: 'text-orange-400',
    iconBox: 'bg-orange-500/12 border-orange-500/25 text-orange-400',
    activeBorder: 'bg-orange-500/10 border-orange-400/45'
  },
  'VO2 Max': {
    subtitle: 'Aerobic cap',
    icon: Zap,
    accentText: 'text-rose-400',
    iconBox: 'bg-rose-500/12 border-rose-500/25 text-rose-400',
    activeBorder: 'bg-rose-500/10 border-rose-400/45'
  },
  'Anaerobic': {
    subtitle: 'Peak sprints',
    icon: Flame,
    accentText: 'text-purple-400',
    iconBox: 'bg-purple-500/12 border-purple-500/25 text-purple-400',
    activeBorder: 'bg-purple-500/10 border-purple-400/45'
  },
  'Strength & Mobility': {
    subtitle: 'Force & core',
    icon: Dumbbell,
    accentText: 'text-teal-400',
    iconBox: 'bg-teal-500/12 border-teal-500/25 text-teal-400',
    activeBorder: 'bg-teal-500/10 border-teal-400/45'
  },
  'Tests': {
    subtitle: 'FTP & benchmarks',
    icon: Timer,
    accentText: 'text-cyan-400',
    iconBox: 'bg-cyan-500/12 border-cyan-500/25 text-cyan-400',
    activeBorder: 'bg-cyan-500/10 border-cyan-400/45'
  }
};

export const WorkoutLibrary: React.FC<WorkoutLibraryProps> = ({
  ftp = 250,
  creds,
  hasRideToday = false,
  allowedSports,
  trainingMethodology,
  replaceContext,
  onSelectForReplace,
  onApplyAsSuggestion,
  onClose,
  onWorkoutUploaded,
  onAddToWeeklyPlan
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeCategory, setActiveCategory] = useState<LibraryWorkout['category'] | null>(null);
  const [showAllMethodologies, setShowAllMethodologies] = useState(false);
  const workoutsPanelRef = useRef<HTMLDivElement | null>(null);

  const [selectedWorkout, setSelectedWorkout] = useState<LibraryWorkout | null>(null);
  const [actionTab, setActionTab] = useState<'today' | 'schedule'>('today');

  const [uploadDate, setUploadDate] = useState<string>(() => {
    if (replaceContext?.dateStr) return replaceContext.dateStr;
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  });
  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState(false);
  const [planAddedSuccess, setPlanAddedSuccess] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [appliedSuccess, setAppliedSuccess] = useState(false);
  const [addAsSecondSession, setAddAsSecondSession] = useState<boolean>(hasRideToday);

  // List of categories in order
  const categories: LibraryWorkout['category'][] = [
    'Recovery',
    'Endurance',
    'Tempo/Sweet Spot',
    'Threshold',
    'VO2 Max',
    'Anaerobic',
    'Strength & Mobility',
    'Tests'
  ];

  // When user switches methodology, re-enable methodology-tailored filtering
  useEffect(() => {
    setShowAllMethodologies(false);
  }, [trainingMethodology]);

  const activeMethodologyFilter =
    trainingMethodology && !showAllMethodologies ? trainingMethodology : null;

  // Group workouts by category respecting allowedSports and trainingMethodology
  const workoutsByCategory = useMemo(() => {
    const groups: Record<string, LibraryWorkout[]> = {};
    categories.forEach(cat => {
      groups[cat] = [];
    });

    WORKOUT_LIBRARY.forEach(w => {
      if (allowedSports && allowedSports.length > 0 && !allowedSports.includes(w.sport)) {
        return;
      }
      if (activeMethodologyFilter && w.methodologies && !w.methodologies.includes(activeMethodologyFilter)) {
        return;
      }
      if (groups[w.category]) {
        groups[w.category].push(w);
      }
    });

    return groups;
  }, [allowedSports, activeMethodologyFilter]);

  // Clear open category drawer if new sport/methodology filter leaves it empty
  useEffect(() => {
    if (activeCategory && (workoutsByCategory[activeCategory] || []).length === 0) {
      setActiveCategory(null);
    }
  }, [activeCategory, workoutsByCategory]);

  // Search results across all allowed workouts
  const searchResults = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return [];
    return WORKOUT_LIBRARY.filter(w => {
      if (allowedSports && allowedSports.length > 0 && !allowedSports.includes(w.sport)) {
        return false;
      }
      if (activeMethodologyFilter && w.methodologies && !w.methodologies.includes(activeMethodologyFilter)) {
        return false;
      }
      return (
        w.title.toLowerCase().includes(q) ||
        w.category.toLowerCase().includes(q) ||
        w.sport.toLowerCase().includes(q) ||
        w.description.toLowerCase().includes(q)
      );
    });
  }, [searchTerm, allowedSports, activeMethodologyFilter]);

  useEffect(() => {
    if (activeCategory && workoutsPanelRef.current) {
      workoutsPanelRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [activeCategory]);

  const visibleCategories = categories.filter(cat => (workoutsByCategory[cat] || []).length > 0);
  const totalVisibleWorkouts = visibleCategories.reduce(
    (sum, cat) => sum + (workoutsByCategory[cat]?.length || 0),
    0
  );
  const methodologyLabel = trainingMethodology
    ? trainingMethodology.charAt(0).toUpperCase() + trainingMethodology.slice(1)
    : 'All';
  const sportsSummary = allowedSports && allowedSports.length > 0 ? allowedSports.join(', ') : 'All sports';

  // Format Intervals.icu plain-text format
  const getIntervalsText = (workout: LibraryWorkout) => {
    return workout.workout_steps.map(step => {
      const durStr = step.duration < 1 
        ? `${Math.round(step.duration * 60)}s` 
        : `${Math.round(step.duration)}m`;
      const pctStr = `${Math.round(step.target_pct * 100)}%`;
      return `- ${step.label} ${durStr} ${pctStr}`;
    }).join('\n');
  };

  const handleUploadToIntervals = async () => {
    if (!selectedWorkout) return;
    setIsUploading(true);
    setUploadError(null);
    setUploadSuccess(false);
    setPlanAddedSuccess(false);

    try {
      const workoutText = getIntervalsText(selectedWorkout);
      const workoutName = formatPlannedRideTitle(selectedWorkout.title);
      const workoutType = selectedWorkout.sport === 'Running' ? 'Run' : 'Ride';
      const uploaded = await uploadWorkout(creds, {
        name: workoutName,
        description: selectedWorkout.description,
        date: uploadDate,
        start_time: addAsSecondSession ? '17:00:00' : '09:00:00',
        type: workoutType,
        moving_time: selectedWorkout.duration_minutes * 60,
        icu_training_load: selectedWorkout.tss,
        workout_text: workoutText,
        isSecondSession: addAsSecondSession,
        sessionSlot: addAsSecondSession ? 'second' : undefined
      });
      if (onWorkoutUploaded) {
        onWorkoutUploaded(uploaded && uploaded.start_date_local ? uploaded : {
          id: uploaded?.id ? String(uploaded.id) : `local-${Date.now()}`,
          name: workoutName,
          description: workoutText || selectedWorkout.description,
          category: 'WORKOUT',
          start_date_local: `${uploadDate}T${addAsSecondSession ? '17:00:00' : '09:00:00'}`,
          type: workoutType,
          moving_time: selectedWorkout.duration_minutes * 60,
          icu_training_load: selectedWorkout.tss
        });
      }
      if (onAddToWeeklyPlan) {
        onAddToWeeklyPlan(selectedWorkout, uploadDate, false, addAsSecondSession);
      }
      setUploadSuccess(true);
      setTimeout(() => {
        setUploadSuccess(false);
      }, 3000);
    } catch (err: any) {
      setUploadError(err.message || "Failed to upload workout to Intervals.icu");
    } finally {
      setIsUploading(false);
    }
  };

  const handleAddToPlanOnly = () => {
    if (!selectedWorkout || !onAddToWeeklyPlan) return;
    setUploadError(null);
    setUploadSuccess(false);
    onAddToWeeklyPlan(selectedWorkout, uploadDate, false, addAsSecondSession);
    setPlanAddedSuccess(true);
    setTimeout(() => {
      setPlanAddedSuccess(false);
    }, 3000);
  };

  const handleApplySuggestion = () => {
    if (!selectedWorkout) return;
    onApplyAsSuggestion(selectedWorkout, addAsSecondSession);
    setAppliedSuccess(true);
    setTimeout(() => {
      setAppliedSuccess(false);
      setSelectedWorkout(null);
      onClose(); // Go back to main menu
    }, 1200);
  };

  const getCategoryColor = (category: string) => {
    switch (category) {
      case 'Recovery': return 'text-emerald-400 bg-white/[0.03] border-white/10';
      case 'Endurance': return 'text-blue-400 bg-white/[0.03] border-white/10';
      case 'Tempo/Sweet Spot': return 'text-amber-400 bg-white/[0.03] border-white/10';
      case 'Threshold': return 'text-orange-400 bg-white/[0.03] border-white/10';
      case 'VO2 Max': return 'text-rose-400 bg-white/[0.03] border-white/10';
      case 'Anaerobic': return 'text-purple-400 bg-white/[0.03] border-white/10';
      case 'Strength & Mobility': return 'text-teal-400 bg-white/[0.03] border-white/10';
      case 'Tests': return 'text-cyan-400 bg-white/[0.03] border-white/10';
      default: return 'text-slate-400 bg-white/[0.03] border-white/10';
    }
  };

  const openWorkoutDetail = (workout: LibraryWorkout) => {
    setSelectedWorkout(workout);
    setActionTab('today');
    setAddAsSecondSession(hasRideToday);
    setUploadError(null);
    setUploadSuccess(false);
    setPlanAddedSuccess(false);
    setAppliedSuccess(false);
  };

  const formatDisplayDuration = (mins: number) => {
    return formatDuration(mins);
  };

  const activeWorkouts = activeCategory ? (workoutsByCategory[activeCategory] || []) : [];

  return (
    <div className="space-y-3.5 animate-in fade-in duration-200">
      {/* Active Sport & Methodology Filter Summary */}
      {(trainingMethodology || (allowedSports && allowedSports.length > 0)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
          <div className="min-w-0 flex items-center gap-2 flex-wrap text-[11px]">
            <span className="text-slate-400 font-medium">Showing</span>
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/25 text-emerald-300 font-semibold whitespace-nowrap">
              {activeMethodologyFilter ? `${methodologyLabel} library` : 'All methodologies'}
            </span>
            <span className="text-slate-500" aria-hidden="true">·</span>
            <span className="text-slate-300 font-medium truncate">
              {sportsSummary}
            </span>
            <span className="text-slate-500" aria-hidden="true">·</span>
            <span className="text-slate-400 font-mono tabular-nums whitespace-nowrap">
              {totalVisibleWorkouts} {totalVisibleWorkouts === 1 ? 'workout' : 'workouts'}
            </span>
          </div>
          {trainingMethodology && (
            <button
              type="button"
              onClick={() => setShowAllMethodologies(prev => !prev)}
              className="text-[11px] font-semibold text-slate-300 hover:text-white px-2.5 py-1 rounded-lg bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {showAllMethodologies ? `Only ${methodologyLabel}` : 'Show all methods'}
            </button>
          )}
        </div>
      )}

      {/* Search Input */}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
        <input 
          type="text"
          placeholder="Search by category, name, intervals..."
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          className="w-full pl-9 pr-9 py-2.5 bg-white/[0.02] border border-white/[0.08] rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-white/25 transition-colors"
        />
        {searchTerm && (
          <button 
            type="button"
            onClick={() => setSearchTerm('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center text-slate-400 hover:text-white rounded-lg cursor-pointer"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {searchTerm.trim() ? (
        /* Search Results View */
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.015] overflow-hidden">
          <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between">
            <span className="text-[11px] font-semibold text-slate-300">
              Search Results
            </span>
            <span className="text-[11px] text-slate-400 tabular-nums font-mono">
              {searchResults.length} {searchResults.length === 1 ? 'workout' : 'workouts'}
            </span>
          </div>
          {searchResults.length > 0 ? (
            <div className="divide-y divide-white/[0.05]">
              {searchResults.map(workout => (
                <button
                  key={workout.id}
                  type="button"
                  onClick={() => openWorkoutDetail(workout)}
                  className="w-full px-4 py-3 text-left hover:bg-white/[0.03] active:bg-white/[0.05] transition-colors flex items-center justify-between gap-3 min-h-[56px] cursor-pointer"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-semibold text-white truncate">
                      {workout.title}
                    </p>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                      <span>{workout.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{workout.sport}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDisplayDuration(workout.duration_minutes)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-400/90 font-mono">{workout.tss} TSS</span>
                    </div>
                  </div>
                  <ChevronRight size={15} className="text-slate-500 shrink-0" />
                </button>
              ))}
            </div>
          ) : (
            <div className="px-4 py-8 text-center text-xs text-slate-400">
              No workouts match "{searchTerm.trim()}"
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Category Tiles Grid (2 cols mobile, 3 cols tablet/desktop) */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-2.5">
            {visibleCategories.map(category => {
              const list = workoutsByCategory[category] || [];
              const meta = CATEGORY_META[category];
              const Icon = meta.icon;
              const isSelected = activeCategory === category;

              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => setActiveCategory(isSelected ? null : category)}
                  aria-expanded={isSelected}
                  className={`p-3.5 rounded-2xl border text-left transition-all duration-150 active:scale-[0.98] min-h-[86px] flex flex-col justify-between gap-2.5 cursor-pointer ${
                    isSelected
                      ? meta.activeBorder
                      : 'bg-white/[0.02] border-white/[0.07] hover:bg-white/[0.04] hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <div className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${meta.iconBox}`}>
                      <Icon size={15} />
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400 pt-0.5">
                      {list.length} {list.length === 1 ? 'session' : 'sessions'}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {category}
                    </p>
                    <p className={`text-[11px] truncate mt-0.5 ${isSelected ? meta.accentText : 'text-slate-400'}`}>
                      {meta.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Revealed Workouts Under Selected Category Tile */}
          {activeCategory && (
            <div
              ref={workoutsPanelRef}
              className="rounded-2xl border border-white/[0.08] bg-white/[0.02] overflow-hidden animate-in fade-in duration-150"
            >
              <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-xs font-semibold text-white truncate">
                    {activeCategory}
                  </h4>
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    {activeWorkouts.length} available {activeWorkouts.length === 1 ? 'workout' : 'workouts'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveCategory(null)}
                  className="text-[11px] font-medium text-slate-400 hover:text-white px-2.5 py-1.5 rounded-lg hover:bg-white/[0.05] transition-colors cursor-pointer shrink-0"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 p-2.5">
                {activeWorkouts.map(workout => (
                  <button
                    key={workout.id}
                    type="button"
                    onClick={() => openWorkoutDetail(workout)}
                    className="w-full px-3.5 py-3 rounded-xl bg-white/[0.015] border border-white/[0.05] text-left hover:bg-white/[0.04] hover:border-white/[0.12] active:bg-white/[0.06] transition-colors flex items-center justify-between gap-3 min-h-[56px] cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-white truncate">
                        {workout.title}
                      </p>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                        <span>{workout.sport}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDisplayDuration(workout.duration_minutes)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="text-amber-400/90 font-mono">{workout.tss} TSS</span>
                      </div>
                    </div>
                    <ChevronRight size={15} className="text-slate-500 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Unified Workout Visualization Modal Card */}
      {selectedWorkout && (
        <div 
          className="fixed inset-0 z-[240] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
          onClick={() => {
            setSelectedWorkout(null);
            setUploadError(null);
          }}
        >
          <div 
            className="bg-[#0c0e15] border-t sm:border border-white/10 w-full sm:max-w-md md:max-w-2xl h-[92dvh] sm:h-auto sm:max-h-[88dvh] rounded-none sm:rounded-2xl p-5 md:p-6 shadow-2xl flex flex-col overflow-hidden relative"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between shrink-0 mb-3 pb-2.5 border-b border-white/[0.06]">
              <div className="flex items-center gap-2 min-w-0 pr-2">
                <span className={`px-2 py-0.5 rounded-md border font-bold text-[9px] tracking-wider uppercase shrink-0 ${getCategoryColor(selectedWorkout.category)}`}>
                  {selectedWorkout.category}
                </span>
                <h3 className="text-sm font-bold text-white uppercase truncate">
                  {selectedWorkout.title}
                </h3>
              </div>
              <button 
                onClick={() => {
                  setSelectedWorkout(null);
                  setUploadError(null);
                }} 
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/5 transition-colors shrink-0 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Scrollable body content */}
            <div className="flex-1 overflow-y-auto custom-scrollbar pr-1 min-h-0 space-y-3">
              {/* Compact Metrics Strip */}
              {(() => {
                const avgWatts = calculateWorkoutAverageWatts(
                  selectedWorkout.workout_steps,
                  ftp || 250,
                  ftp || 250,
                  {
                    duration: selectedWorkout.duration_minutes,
                    focus: selectedWorkout.title,
                    intensity: selectedWorkout.intensity,
                    tss: selectedWorkout.tss
                  }
                );

                return (
                  <div className="grid grid-cols-3 gap-2 p-2.5 bg-white/[0.02] border border-white/[0.06] rounded-xl text-center">
                    <div className="flex flex-col items-center justify-center">
                      <span className="text-[8.5px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <Clock size={10} className="text-slate-400" /> Duration
                      </span>
                      <span className="text-xs font-bold text-white mt-0.5 font-mono">
                        {formatDuration(selectedWorkout.duration_minutes)}
                      </span>
                    </div>
                    <div className="flex flex-col items-center justify-center border-x border-white/[0.06]">
                      <span className="text-[8.5px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <Zap size={10} fill="currentColor" className="text-amber-400" /> Load
                      </span>
                      <span className="text-xs font-bold text-amber-400 mt-0.5 font-mono">
                        {selectedWorkout.tss} TSS
                      </span>
                    </div>
                    <div className="flex flex-col items-center justify-center">
                      <span className="text-[8.5px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <Activity size={10} className="text-emerald-400" /> Target
                      </span>
                      <span className="text-xs font-bold text-emerald-400 mt-0.5 font-mono">
                        {avgWatts ? `${avgWatts}W` : '—'}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {/* Standardized Visual Profile and Intervals Cards */}
              {selectedWorkout.workout_steps && selectedWorkout.workout_steps.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start">
                  <div className="md:col-span-7 space-y-2.5">
                    {selectedWorkout.description && (
                      <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-2.5 text-center md:text-left">
                        <p className="text-xs text-slate-300 leading-relaxed font-normal">
                          "{selectedWorkout.description}"
                        </p>
                      </div>
                    )}
                    {selectedWorkout.sport !== 'Strength' && selectedWorkout.sport !== 'Mobility' && (
                      <VisualProfileChart 
                        steps={selectedWorkout.workout_steps}
                        currentFtp={ftp || undefined}
                        isNonCycling={selectedWorkout.sport !== 'Cycling'}
                      />
                    )}
                  </div>
                  <div className="md:col-span-5 bg-white/[0.02] border border-white/[0.06] rounded-xl p-3 space-y-1.5">
                    <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 block border-b border-white/[0.06] pb-1">
                      main interval(s)
                    </span>
                    <GroupedWorkoutStepsList 
                      steps={selectedWorkout.workout_steps}
                      currentFtp={ftp || undefined}
                      fontSize="sm"
                    />
                  </div>
                </div>
              ) : (
                selectedWorkout.description && (
                  <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-2.5 text-center">
                    <p className="text-xs text-slate-300 leading-relaxed font-normal">
                      "{selectedWorkout.description}"
                    </p>
                  </div>
                )
              )}

              {/* Unified Action Section */}
              <div className="border-t border-white/[0.06] pt-3 space-y-2.5">
                {replaceContext && onSelectForReplace ? (
                  <div className="space-y-2 animate-in fade-in duration-150">
                    <button
                      type="button"
                      onClick={() => {
                        const chosen = selectedWorkout;
                        setSelectedWorkout(null);
                        onSelectForReplace(chosen);
                      }}
                      className="w-full py-2.5 bg-blue-500 hover:bg-blue-400 text-slate-950 rounded-xl text-[10.5px] font-bold uppercase tracking-wider transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>Replace {replaceContext.dateLabel} Workout</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                ) : (
                <>
                <div className="flex p-0.5 rounded-xl bg-white/[0.02] border border-white/[0.06]">
                  <button
                    onClick={() => setActionTab('today')}
                    className={`flex-1 py-1.5 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer ${
                      actionTab === 'today'
                        ? 'bg-white/10 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Apply To Today
                  </button>
                  <button
                    onClick={() => setActionTab('schedule')}
                    className={`flex-1 py-1.5 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer ${
                      actionTab === 'schedule'
                        ? 'bg-white/10 text-white shadow-sm'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Schedule Calendar
                  </button>
                </div>

                {/* Tab Contents */}
                {actionTab === 'today' ? (
                  <div className="space-y-2 animate-in fade-in duration-150">
                    <label className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-white/[0.02] border border-white/[0.06] cursor-pointer hover:border-white/15 transition-colors">
                      <input
                        type="checkbox"
                        checked={addAsSecondSession}
                        onChange={(e) => setAddAsSecondSession(e.target.checked)}
                        className="rounded border-white/20 bg-black/40 text-emerald-500 focus:ring-0"
                      />
                      <span className="text-[10px] font-medium text-slate-300">
                        Add as 2nd training today (keep existing/completed ride)
                      </span>
                    </label>
                    <button
                      onClick={handleApplySuggestion}
                      className="w-full py-2.5 bg-white hover:bg-slate-200 text-slate-950 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {appliedSuccess ? (
                        <>
                          <Check size={12} /> {addAsSecondSession ? 'Added as 2nd Session Today!' : "Added to Today's Plan!"}
                        </>
                      ) : (
                        <>
                          {addAsSecondSession ? 'Add as 2nd Workout Today' : "Set as Today's Workout"} <ArrowRight size={11} />
                        </>
                      )}
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2 animate-in fade-in duration-150">
                    <div className="flex gap-2 items-center">
                      <input
                        type="date"
                        value={uploadDate}
                        onChange={e => {
                          setUploadDate(e.target.value);
                          setUploadSuccess(false);
                          setPlanAddedSuccess(false);
                          setUploadError(null);
                        }}
                        className="bg-white/[0.02] border border-white/[0.08] rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-white/20 font-medium max-w-[130px]"
                      />
                      
                      <button
                        onClick={handleUploadToIntervals}
                        disabled={isUploading}
                        className="flex-1 py-2.5 bg-white hover:bg-slate-200 disabled:opacity-30 text-slate-950 rounded-xl text-[10px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1 cursor-pointer"
                      >
                        {isUploading ? (
                          <>
                            <Loader2 className="animate-spin" size={10} /> Syncing...
                          </>
                        ) : uploadSuccess ? (
                          <>
                            <Check size={10} /> Added &amp; Synced!
                          </>
                        ) : (
                          <>
                            Add to Plan &amp; Intervals
                          </>
                        )}
                      </button>
                    </div>

                    <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/[0.02] border border-white/[0.06] cursor-pointer hover:border-white/15 transition-colors">
                      <input
                        type="checkbox"
                        checked={addAsSecondSession}
                        onChange={(e) => {
                          setAddAsSecondSession(e.target.checked);
                          setUploadSuccess(false);
                          setPlanAddedSuccess(false);
                        }}
                        className="rounded border-white/20 bg-black/40 text-emerald-500 focus:ring-0"
                      />
                      <span className="text-[10px] font-medium text-slate-300">
                        Add as 2nd session on this date (keep existing workout)
                      </span>
                    </label>

                    {onAddToWeeklyPlan && (
                      <button
                        type="button"
                        onClick={handleAddToPlanOnly}
                        disabled={isUploading}
                        className="w-full py-2 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/20 text-blue-300 rounded-xl text-[10px] font-semibold tracking-wide transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
                      >
                        {planAddedSuccess ? (
                          <>
                            <Check size={11} className="text-emerald-400" /> Added to Weekly Plan!
                          </>
                        ) : (
                          <>
                            <Calendar size={11} /> {addAsSecondSession ? 'Add as 2nd Session to Plan Only' : 'Add to Weekly Plan Only'}
                          </>
                        )}
                      </button>
                    )}

                    {uploadError && (
                      <div className="p-2.5 bg-rose-500/10 border border-rose-500/20 rounded-xl text-[10px] text-rose-400 font-medium leading-tight text-center">
                        {uploadError}
                      </div>
                    )}
                    {uploadSuccess && (
                      <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl text-[10px] text-emerald-400 font-medium leading-tight text-center">
                        ✓ Added to your weekly plan &amp; synced to Intervals.icu!
                      </div>
                    )}
                    {planAddedSuccess && (
                      <div className="p-2.5 bg-blue-500/10 border border-blue-500/20 rounded-xl text-[10px] text-blue-300 font-medium leading-tight text-center">
                        ✓ Added to your weekly plan for {uploadDate}.
                      </div>
                    )}
                  </div>
                )}
                </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
