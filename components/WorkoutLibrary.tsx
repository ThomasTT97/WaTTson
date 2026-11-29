import React, { useState, useMemo } from 'react';
import { 
  Search, Clock, Zap, BookOpen, Calendar, Check, Loader2, ArrowRight, 
  ChevronDown, ChevronRight, X, Activity 
} from 'lucide-react';
import { LibraryWorkout, WORKOUT_LIBRARY } from '../services/workoutLibrary';
import { IntervalsCredentials, PlannedWorkout, formatDuration } from '../types';
import { uploadWorkout } from '../services/intervalsService';
import { 
  isEnduranceWorkout, 
  VisualProfileChart, 
  GroupedWorkoutStepsList, 
  calculateWorkoutAverageWatts 
} from './StepLabel';
import { formatPlannedRideTitle } from './SuggestedWorkoutCard';

interface WorkoutLibraryProps {
  ftp: number;
  creds: IntervalsCredentials;
  hasRideToday?: boolean;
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

export const WorkoutLibrary: React.FC<WorkoutLibraryProps> = ({
  ftp = 250,
  creds,
  hasRideToday = false,
  onApplyAsSuggestion,
  onClose,
  onWorkoutUploaded,
  onAddToWeeklyPlan
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  
  // Track expanded categories - all collapsed by default
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({
    'Recovery': false,
    'Endurance': false,
    'Tempo/Sweet Spot': false,
    'Threshold': false,
    'VO2 Max': false,
    'Anaerobic': false,
  });

  const [selectedWorkout, setSelectedWorkout] = useState<LibraryWorkout | null>(null);
  const [actionTab, setActionTab] = useState<'today' | 'schedule'>('today');

  const [uploadDate, setUploadDate] = useState<string>(() => {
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
    'Anaerobic'
  ];

  // Group workouts by category and apply search filter
  const groupedWorkouts = useMemo(() => {
    const groups: Record<string, LibraryWorkout[]> = {};
    categories.forEach(cat => {
      groups[cat] = [];
    });

    WORKOUT_LIBRARY.forEach(w => {
      const matchesSearch = !searchTerm || 
        w.title.toLowerCase().includes(searchTerm.toLowerCase()) || 
        w.category.toLowerCase().includes(searchTerm.toLowerCase());
      
      if (matchesSearch && groups[w.category]) {
        groups[w.category].push(w);
      }
    });

    return groups;
  }, [searchTerm]);

  // If search matches are found, auto-expand categories that have workouts
  React.useEffect(() => {
    if (searchTerm) {
      const newExpanded: Record<string, boolean> = {};
      categories.forEach(cat => {
        newExpanded[cat] = (groupedWorkouts[cat] || []).length > 0;
      });
      setExpandedCategories(newExpanded);
    }
  }, [searchTerm, groupedWorkouts]);

  const toggleCategory = (cat: string) => {
    setExpandedCategories(prev => ({
      ...prev,
      [cat]: !prev[cat]
    }));
  };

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
      default: return 'text-slate-400 bg-white/[0.03] border-white/10';
    }
  };

  const formatDisplayDuration = (mins: number) => {
    return formatDuration(mins);
  };

  return (
    <div className="space-y-3 animate-in fade-in duration-200">
      {/* Search Input */}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
        <input 
          type="text"
          placeholder="Search by category, name, intervals..."
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          className="w-full pl-9 pr-4 py-2 bg-white/[0.02] border border-white/[0.08] rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-white/20 transition-colors"
        />
        {searchTerm && (
          <button 
            onClick={() => setSearchTerm('')}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs cursor-pointer"
          >
            ✕
          </button>
        )}
      </div>

      {/* Expandable Categories List */}
      <div className="space-y-2">
        {categories.map(category => {
          const list = groupedWorkouts[category] || [];
          const isExpanded = !!expandedCategories[category];
          const hasWorkouts = list.length > 0;

          // Hide empty categories during search
          if (searchTerm && !hasWorkouts) return null;

          return (
            <div 
              key={category} 
              className={`rounded-xl border transition-all overflow-hidden ${
                isExpanded 
                  ? 'bg-white/[0.02] border-white/[0.1]' 
                  : 'bg-white/[0.01] border-white/[0.06] hover:border-white/10'
              }`}
            >
              {/* Category Bar */}
              <button
                onClick={() => toggleCategory(category)}
                className="w-full px-4 py-3 flex items-center justify-between transition-colors focus:outline-none cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded text-[8.5px] font-bold uppercase tracking-wider border ${getCategoryColor(category)}`}>
                    {category}
                  </span>
                  <span className="text-[9.5px] font-medium text-slate-400 font-mono">
                    ({list.length})
                  </span>
                </div>
                <div className="text-slate-400 hover:text-white transition-colors">
                  {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </div>
              </button>

              {/* Workout Titles Under Expanded Category */}
              {isExpanded && (
                <div className="border-t border-white/[0.06] bg-black/20 divide-y divide-white/[0.04]">
                  {hasWorkouts ? (
                    list.map(workout => (
                      <button
                        key={workout.id}
                        onClick={() => {
                          setSelectedWorkout(workout);
                          setActionTab('today');
                          setAddAsSecondSession(hasRideToday);
                          setUploadError(null);
                          setUploadSuccess(false);
                          setPlanAddedSuccess(false);
                          setAppliedSuccess(false);
                        }}
                        className="w-full px-4 py-2.5 text-left hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="text-xs text-white font-medium tracking-normal hover:text-slate-200 truncate">
                            {workout.title}
                          </span>
                          <span className="text-[7.5px] font-bold uppercase tracking-wider text-slate-500">
                            {workout.sport}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[9px] text-slate-400 uppercase tracking-wider bg-white/[0.03] px-2 py-0.5 rounded border border-white/5">
                            {formatDisplayDuration(workout.duration_minutes)}
                          </span>
                          <span className="text-[9px] text-amber-400 font-mono">
                            {workout.tss} TSS
                          </span>
                        </div>
                      </button>
                    ))
                  ) : (
                    <div className="px-4 py-2.5 text-center text-[10px] text-slate-400 font-medium">
                      No matches in this category
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Unified Workout Visualization Modal Card */}
      {selectedWorkout && (
        <div 
          className="fixed inset-0 z-[220] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in duration-200"
          onClick={() => {
            setSelectedWorkout(null);
            setUploadError(null);
          }}
        >
          <div 
            className="bg-[#0c0e15] border-t sm:border border-white/10 w-full sm:max-w-md h-[92dvh] sm:h-auto sm:max-h-[88dvh] rounded-none sm:rounded-2xl p-5 shadow-2xl flex flex-col overflow-hidden relative"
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

              {/* Description quote */}
              {selectedWorkout.description && (
                <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-2.5 text-center">
                  <p className="text-xs text-slate-300 leading-relaxed font-normal">
                    "{selectedWorkout.description}"
                  </p>
                </div>
              )}

              {/* Standardized Visual Profile and Intervals Cards */}
              {selectedWorkout.workout_steps && selectedWorkout.workout_steps.length > 0 && (
                <div className="space-y-2">
                  <VisualProfileChart 
                    steps={selectedWorkout.workout_steps}
                    currentFtp={ftp || undefined}
                  />
                  <div className="bg-white/[0.02] border border-white/[0.06] rounded-xl p-3 space-y-1.5">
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
              )}

              {/* Unified Action Tabs */}
              <div className="border-t border-white/[0.06] pt-3 space-y-2.5">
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
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
