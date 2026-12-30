
export const formatDuration = (mins: number) => {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h > 0) return m > 0 ? `${h}h${m}min` : `${h}h`;
  return `${m}min`;
};

export type TrainingMode = 'cycling' | 'triathlon' | 'running';
export type TrainingMethodology = 'polarized' | 'pyramidal' | 'norwegian';
export type SupplementaryDiscipline = 'strength' | 'running' | 'swimming' | 'cycling' | 'mobility';

export interface ThreeMonthReview {
  status: 'on_track' | 'needs_adjustment' | 'off_target';
  headline: string;
  contributing_to_goal: string;
  good_things_achieved?: string[];
  needed_changes: string[];
  intensity_distribution_summary: string;
  period_stats?: {
    total_activities: number;
    total_hours: number;
    total_tss: number;
    avg_tss_per_week: number;
  };
}

export interface Activity {
  id: string;
  name: string;
  type: string;
  start_date_local: string;
  distance: number;
  moving_time: number;
  elapsed_time: number;
  total_elevation_gain: number;
  average_watts?: number;
  weighted_average_watts?: number;
  icu_average_watts?: number;
  icu_weighted_average_watts?: number;
  icu_weighted_avg_watts?: number;
  average_heartrate?: number;
  max_heartrate?: number;
  average_cadence?: number;
  max_watts?: number;
  training_load?: number;
  icu_tss?: number;
  icu_variability_index?: number;
  icu_intensity?: number;
  icu_efficiency_factor?: number;
  icu_training_load?: number;
  icu_joules?: number;
  calories?: number;
  source?: string;
  icu_hr_variability?: number;
  icu_hrr?: number;
  has_heartrate?: boolean;
  has_power?: boolean;
  average_temp?: number;
  device_name?: string;
  external_id?: string;
  icu_pm_actual_load?: number;
  icu_atl?: number;
  icu_ctl?: number;
  icu_tsb?: number;
  analyzed?: boolean;
  icu_eftp?: number;
  icu_zone_times?: number[];
  icu_hr_zone_times?: number[];
  icu_intervals?: any[];
  icu_laps?: any[];
  icu_groups?: any[];
  icu_intervals_edited?: any[];
  laps?: any[];
}

export interface ActivityInterval {
  id: string;
  start_index: number;
  end_index: number;
  average_watts: number;
  average_heartrate: number;
  moving_time: number;
  type: 'WORK' | 'RECOVERY' | 'WARMUP' | 'COOLDOWN';
  label?: string;
  max_watts?: number;
  max_heartrate?: number;
  average_cadence?: number;
  distance?: number;
  zone?: number;
  intensity?: number;
}

export interface PlannedWorkout {
  id: string;
  name: string;
  description: string;
  category: string;
  start_date_local: string;
  moving_time: number;
  icu_training_load: number;
  type?: string;
  paired_activity_id?: string | null;
}

export interface Wellness {
  id: string;
  date: string;
  ctl?: number;
  atl?: number;
  tsb?: number;
  trainingLoad?: number;
  restHR?: number;
  hrv?: number;
  weight?: number;
}

export interface CoachingFeedback {
  summary: string;
  goal_contribution: string;
  one_thing_to_improve?: string;
  workout_steps?: {
    duration: number;
    target_watts?: number;
    label: string;
  }[];
}

export interface WorkoutOption {
  title: string;
  description: string;
  intensity: 'Low' | 'Moderate' | 'High' | 'Rest';
  duration_minutes: number;
  type: 'intervals' | 'endurance';
  tss?: number;
  workout_steps?: {
    duration: number; // minutes
    target_watts?: number;
    label: string;
  }[];
}

export interface DailySuggestion {
  date: string;
  readiness_score: number;
  readiness_analysis: string;
  reasoning: string;
  primary: WorkoutOption;
  alternative: WorkoutOption;
}

export interface WeeklyBriefing {
  phase: string;
  focus: string;
  outlook_summary: string;
  ftp?: number; // Store the FTP at generation time for dynamic calculations
  days: {
    day: string;
    focus: string;
    load_target: number;
    duration_target: number;
    intensity: 'Easy' | 'Medium' | 'Hard' | 'Rest';
    why: string;
    workout_steps?: {
      duration: number; // minutes
      target_watts?: number;
      target_pct?: number; // percentage of FTP as decimal, e.g. 0.75
      label: string;
    }[];
    manualOverride?: boolean;
    isAdditionalSession?: boolean;
    sessionSlot?: 'am' | 'pm' | 'second';
    addedAt?: number;
  }[];
}

export interface IntervalsCredentials {
  apiKey: string;
  athleteId: string;
  provider?: 'intervals' | 'strava';
  accessToken?: string;
  refreshToken?: string;
  athleteName?: string;
  avatarUrl?: string;
  expiresAt?: number;
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  id?: string;
  timestamp?: number;
  isStreaming?: boolean;
  intervalsSyncStatus?: 'syncing' | 'synced' | 'error' | 'local_only';
  intervalsSyncError?: string;
  source?: 'web' | 'telegram';
}

export interface UserProfileAnalysis {
  athlete_type: string;
  strengths: string[];
  areas_for_improvement: string[];
  training_response: string;
  effective_methods: string[];
  ineffective_methods: string[];
  recommended_focus: string;
  rider_story?: string;
  effective_training_history?: string;
  recommended_approach?: string;
  what_can_be_improved?: string;
}

export interface PowerBest {
  duration: number; // in seconds
  watts: number;
}

export interface AnnualPowerCurve {
  year: number;
  bests: PowerBest[];
}
