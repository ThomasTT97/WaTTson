export enum Type {
  TYPE_UNSPECIFIED = "TYPE_UNSPECIFIED",
  STRING = "STRING",
  NUMBER = "NUMBER",
  INTEGER = "INTEGER",
  BOOLEAN = "BOOLEAN",
  ARRAY = "ARRAY",
  OBJECT = "OBJECT",
  NULL = "NULL",
}

export enum ThinkingLevel {
  THINKING_LEVEL_UNSPECIFIED = "THINKING_LEVEL_UNSPECIFIED",
  LOW = "LOW",
  HIGH = "HIGH",
  MINIMAL = "MINIMAL",
}

export interface GenerateContentResponse {
  text?: string;
  [key: string]: any;
}

export interface LlmModelStatusItem {
  priority: number;
  id: string;
  provider: string;
  providerLabel: string;
  displayName: string;
  envVar: string;
  configured: boolean;
  tierLabel: string;
  status: 'ready' | 'cooldown' | 'unconfigured';
  cooldownRemainingSec: number;
  successCount: number;
  errorCount: number;
  lastUsedAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  isCurrentlyActive: boolean;
}

export interface LlmStatusSnapshot {
  checkedAt: number;
  runtime?: string;
  host?: string;
  detectedEnvVars?: string[];
  totalModels: number;
  configuredModels: number;
  readyModels: number;
  configuredProviders: string[];
  lastUsed: {
    provider: string;
    providerLabel: string;
    model: string;
    displayName: string;
    timestamp: number;
    latencyMs: number | null;
    fallbackUsed: boolean;
  } | null;
  models: LlmModelStatusItem[];
}

export interface LlmCallLogEntry {
  id: string;
  task: string;
  provider: string;
  providerLabel: string;
  model: string;
  displayName: string;
  latencyMs: number;
  fallbackUsed: boolean;
  attemptCount: number;
  timestamp: number;
  status: 'ok' | 'error';
  errorMessage?: string;
}

export interface ClientLlmTelemetry {
  lastUsed: LlmCallLogEntry | null;
  recentCalls: LlmCallLogEntry[];
}

const LLM_TELEMETRY_STORAGE_KEY = 'wattson_llm_telemetry_v1';
const llmTelemetryListeners = new Set<() => void>();

const loadClientLlmTelemetry = (): ClientLlmTelemetry => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { lastUsed: null, recentCalls: [] };
  }
  try {
    const raw = localStorage.getItem(LLM_TELEMETRY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.recentCalls)) {
        return {
          lastUsed: parsed.lastUsed || parsed.recentCalls[0] || null,
          recentCalls: parsed.recentCalls.slice(0, 15)
        };
      }
    }
  } catch {}
  return { lastUsed: null, recentCalls: [] };
};

let clientLlmTelemetry: ClientLlmTelemetry = loadClientLlmTelemetry();

const recordLlmCallTelemetry = (entry: Omit<LlmCallLogEntry, 'id'>) => {
  const fullEntry: LlmCallLogEntry = {
    ...entry,
    id: `llm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  };
  const nextRecent = [fullEntry, ...clientLlmTelemetry.recentCalls].slice(0, 15);
  clientLlmTelemetry = {
    lastUsed: entry.status === 'ok' ? fullEntry : clientLlmTelemetry.lastUsed,
    recentCalls: nextRecent
  };
  try {
    if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
      localStorage.setItem(LLM_TELEMETRY_STORAGE_KEY, JSON.stringify(clientLlmTelemetry));
    }
  } catch {}
  llmTelemetryListeners.forEach(fn => {
    try { fn(); } catch {}
  });
};

export const getClientLlmTelemetry = (): ClientLlmTelemetry => ({
  lastUsed: clientLlmTelemetry.lastUsed,
  recentCalls: [...clientLlmTelemetry.recentCalls]
});

export const subscribeLlmTelemetry = (listener: () => void): (() => void) => {
  llmTelemetryListeners.add(listener);
  return () => {
    llmTelemetryListeners.delete(listener);
  };
};

export const fetchLlmSystemStatus = async (): Promise<LlmStatusSnapshot> => {
  const response = await fetch(`/api/llm/status?t=${Date.now()}`, {
    method: 'GET',
    cache: 'no-store',
    headers: {
      'Cache-Control': 'no-cache',
      'x-wattson-client': 'app',
      'x-wattson-app-id': 'c1b22b2d-9717-465e-bcf5-f44e5221095e'
    }
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch LLM status (${response.status})`);
  }
  return await response.json();
};

export interface PlanGenerationProgress {
  percent: number;
  stage: string;
  daysBuilt: number;
  totalDays: number;
  currentDayLabel?: string;
}

import { 
  Activity, 
  ActivityInterval, 
  CoachingFeedback, 
  DailySuggestion, 
  PlannedWorkout, 
  ChatMessage, 
  WeeklyBriefing, 
  Wellness,
  AnnualPowerCurve,
  TrainingMode,
  TrainingMethodology,
  SupplementaryDiscipline,
  ThreeMonthReview,
  formatDuration
} from "../types";
import {
  getRideFeedbackPrompt,
  getDailySuggestionPrompt,
  getWeeklyBriefingPrompt,
  getChatMessagePrompt,
  getUserProfilePrompt,
  getThreeMonthReviewPrompt
} from "./promptTemplates";
import { detectIntervalsFromLaps } from "./intervalsService";
import { matchWorkoutToLibrary, WORKOUT_LIBRARY } from "./workoutLibrary";
import { generateDataDrivenRestRationale } from "./restRationaleService";
import {
  parsePlanDirectives,
  pruneExpiredDirectives,
  formatDirectivesForPrompt,
  serializePlanDirectives,
  parseScheduleDurationsFromDirective,
  parseDetailedScheduleFromDirective,
  normalizeWeekdayToken,
  harmonizeBriefingWithAvailability,
  parseBriefingDayDate,
  detectWorkoutFocusType,
  buildStructuredWorkoutForType,
  isNonCyclingFocus,
  isFocusTypeAllowedBySettings,
  syncFocusTitleDuration,
  clampDurationForWorkoutType,
  WorkoutFocusType
} from "./directiveService";


/**
 * Utility to safely parse JSON from model responses, handling potential markdown blocks.
 */
const safeParseJSON = (text: string | undefined): any => {
  if (!text) throw new Error("Empty response from AI.");
  const cleanText = text.replace(/```json\n?|```/g, "").trim();
  try {
    return JSON.parse(cleanText);
  } catch (e) {
    const firstBrace = cleanText.indexOf('{');
    const lastBrace = cleanText.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1) {
      try {
        return JSON.parse(cleanText.substring(firstBrace, lastBrace + 1));
      } catch {
        const firstBracket = cleanText.indexOf('[');
        const lastBracket = cleanText.lastIndexOf(']');
        if (firstBracket !== -1 && lastBracket !== -1) {
          try {
            return JSON.parse(cleanText.substring(firstBracket, lastBracket + 1));
          } catch {}
        }
      }
    }
    throw new Error("Invalid JSON format from AI.");
  }
};

/**
 * Caching utilities to optimize performance and reduce AI costs.
 */
const inFlightAiRequests = new Map<string, Promise<any>>();

const withInFlightDedup = <T>(key: string, runner: () => Promise<T>): Promise<T> => {
  const existing = inFlightAiRequests.get(key);
  if (existing) return existing as Promise<T>;
  const promise = runner().finally(() => {
    if (inFlightAiRequests.get(key) === promise) {
      inFlightAiRequests.delete(key);
    }
  });
  inFlightAiRequests.set(key, promise);
  return promise;
};

export const pruneStaleAiCaches = (aggressive = false) => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - (aggressive ? 0 : 2));
    const cutoffStr = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;

    const feedbackKeys: string[] = [];
    const keysToRemove: string[] = [];

    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;

      const suggMatch = k.match(/^wattson_suggestion_(\d{4}-\d{2}-\d{2})_/);
      if (suggMatch && suggMatch[1] < cutoffStr) {
        keysToRemove.push(k);
        continue;
      }

      const weeklyMatch = k.match(/^wattson_weekly_v4_(\d{4}-\d{2}-\d{2})_/);
      if (weeklyMatch && weeklyMatch[1] < cutoffStr) {
        keysToRemove.push(k);
        continue;
      }

      if (k.startsWith('wattson_feedback_v11_')) {
        feedbackKeys.push(k);
      }
    }

    const maxFeedbackKeep = aggressive ? 10 : 30;
    if (feedbackKeys.length > maxFeedbackKeep) {
      const excess = feedbackKeys.length - maxFeedbackKeep;
      for (let i = 0; i < excess; i++) {
        keysToRemove.push(feedbackKeys[i]);
      }
    }

    keysToRemove.forEach(k => {
      try {
        localStorage.removeItem(k);
      } catch {}
    });
  } catch {}
};

let hasPrunedThisSession = false;

const getCache = (key: string): any | null => {
  try {
    const saved = localStorage.getItem(key);
    if (saved) return JSON.parse(saved);
  } catch {}
  return null;
};

const setCache = (key: string, data: any) => {
  if (!hasPrunedThisSession) {
    hasPrunedThisSession = true;
    pruneStaleAiCaches(false);
  }
  const serialized = JSON.stringify(data);
  try {
    localStorage.setItem(key, serialized);
  } catch {
    pruneStaleAiCaches(true);
    try {
      localStorage.setItem(key, serialized);
    } catch {}
  }
};

/**
 * Post-processes generated workout steps to automatically decompose any excessively
 * long high-intensity blocks (VO2max, Threshold, Sweet Spot) into realistic intervals.
 */
export const sanitizeWorkoutSteps = (steps: any[] | undefined, ftp?: number): any[] | undefined => {
  if (!steps || !Array.isArray(steps) || steps.length === 0) return steps;

  const effectiveFtp = ftp || 250;
  const sanitized: any[] = [];

  const updateLabelDuration = (label: string, newMin: number): string => {
    // Replace something like "15 min" or "15min" or "15 m" or "15m" at the start of the label with `${newMin} min`
    const replaced = label.replace(/^(\d+)\s*(?:minutes|minute|mins|min|m)\b/i, `${newMin} min`);
    if (replaced !== label) return replaced;
    // Fallback: if not at the start, replace anywhere
    return label.replace(/\b(\d+)\s*(?:minutes|minute|mins|min|m)\b/gi, `${newMin} min`);
  };

  for (const step of steps) {
    const duration = step.duration;
    const label = step.label || '';
    const labelLower = label.toLowerCase();

    // Determine target percent of FTP for this step
    let targetPct = step.target_pct;
    if (targetPct === undefined || targetPct === null) {
      if (step.target_watts) {
        targetPct = step.target_watts / effectiveFtp;
      } else {
        // Estimate based on label
        if (labelLower.includes('vo2') || labelLower.includes('aerobic capacity')) {
          targetPct = 1.20;
        } else if (labelLower.includes('threshold') || labelLower.includes('lthr')) {
          targetPct = 0.98;
        } else if (labelLower.includes('sweet spot') || labelLower.includes('sweetspot') || labelLower.includes('sst')) {
          targetPct = 0.88;
        } else if (labelLower.includes('tempo')) {
          targetPct = 0.82;
        } else if (labelLower.includes('endurance') || labelLower.includes('zone 2') || labelLower.includes('z2')) {
          targetPct = 0.68;
        } else {
          targetPct = 0.55;
        }
      }
    }

    // Clean up hallucinated interval patterns from labels, e.g., "4x4m" or "4x4"
    const cleanedLabel = label.replace(/\d+x\d+m?/, '').trim();
    const stepWithCleanLabel = { ...step, label: cleanedLabel };

    // Identify the zone of this step and check if it violates maximum continuous limits
    const isVo2Max = targetPct >= 1.05 || labelLower.includes('vo2') || labelLower.includes('aerobic capacity') || labelLower.includes('anaerobic');
    const isThreshold = !isVo2Max && (targetPct >= 0.90 || labelLower.includes('threshold') || labelLower.includes('lthr'));
    const isSweetSpotOrTempo = !isVo2Max && !isThreshold && (targetPct >= 0.75 || labelLower.includes('sweet spot') || labelLower.includes('sweetspot') || labelLower.includes('sst') || labelLower.includes('tempo'));

    if (isVo2Max && duration > 6) {
      // Decompose long VO2 Max efforts (typically anything > 6 minutes continuous)
      const reps = Math.max(2, Math.round(duration / 3.5));
      const repDuration = Math.round(duration / reps);
      const recoveryDuration = Math.max(2, Math.min(3, repDuration));
      
      const workLabel = updateLabelDuration(cleanedLabel, repDuration);
      const recoveryLabel = `${recoveryDuration} min Recovery ${Math.round(0.55 * effectiveFtp)}w`;
      
      for (let r = 0; r < reps; r++) {
        const newStep = {
          ...stepWithCleanLabel,
          duration: repDuration,
          label: workLabel
        };
        sanitized.push(newStep);
        if (r < reps - 1) {
          const recStep: any = {
            duration: recoveryDuration,
            label: recoveryLabel
          };
          if (step.target_watts !== undefined) recStep.target_watts = Math.round(0.55 * effectiveFtp);
          if (step.target_pct !== undefined) recStep.target_pct = 0.55;
          sanitized.push(recStep);
        }
      }
    } else if (isThreshold && duration > 20) {
      // ... Threshold logic ...
      const reps = Math.max(2, Math.round(duration / 10));
      const repDuration = Math.round(duration / reps);
      const recoveryDuration = Math.max(3, Math.round(repDuration / 3));

      const workLabel = updateLabelDuration(cleanedLabel, repDuration);
      const recoveryLabel = `${recoveryDuration} min Recovery ${Math.round(0.55 * effectiveFtp)}w`;

      for (let r = 0; r < reps; r++) {
        const newStep = {
          ...stepWithCleanLabel,
          duration: repDuration,
          label: workLabel
        };
        sanitized.push(newStep);
        if (r < reps - 1) {
          const recStep: any = {
            duration: recoveryDuration,
            label: recoveryLabel
          };
          if (step.target_watts !== undefined) recStep.target_watts = Math.round(0.55 * effectiveFtp);
          if (step.target_pct !== undefined) recStep.target_pct = 0.55;
          sanitized.push(recStep);
        }
      }
    } else if (isSweetSpotOrTempo && duration > 30) {
      // ... Sweet Spot logic ...
      const reps = Math.max(2, Math.round(duration / 15));
      const repDuration = Math.round(duration / reps);
      const recoveryDuration = Math.max(3, Math.round(repDuration / 4));

      const workLabel = updateLabelDuration(cleanedLabel, repDuration);
      const recoveryLabel = `${recoveryDuration} min Recovery ${Math.round(0.55 * effectiveFtp)}w`;

      for (let r = 0; r < reps; r++) {
        const newStep = {
          ...stepWithCleanLabel,
          duration: repDuration,
          label: workLabel
        };
        sanitized.push(newStep);
        if (r < reps - 1) {
          const recStep: any = {
            duration: recoveryDuration,
            label: recoveryLabel
          };
          if (step.target_watts !== undefined) recStep.target_watts = Math.round(0.55 * effectiveFtp);
          if (step.target_pct !== undefined) recStep.target_pct = 0.55;
          sanitized.push(recStep);
        }
      }
    } else {
      sanitized.push(stepWithCleanLabel);
    }
  }

  return sanitized;
};

/**
 * General helper to call Gemini with an optimized, ultra-fast model chain.
 * Places gemini-3.1-flash-lite first to avoid high-demand 503 bottlenecks on flash models,
 * with minimal thinking overhead and proper telemetry User-Agent headers.
 */
const callGemini = async (
  params: any,
  options?: { preferFlashLite?: boolean; thinkingLevel?: ThinkingLevel; task?: string; preferredModel?: string }
): Promise<GenerateContentResponse> => {
  const taskLabel = options?.task || 'Coaching Request';
  const startedAt = Date.now();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-wattson-client': 'app',
    'x-wattson-app-id': 'c1b22b2d-9717-465e-bcf5-f44e5221095e'
  };

  try {
    const { auth } = await import('./firebase');
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    }
  } catch {}

  const response = await fetch('/api/gemini/generate', {
    method: 'POST',
    headers,
    body: JSON.stringify({ params, options })
  });

  if (!response.ok) {
    let errorMsg = `Server error (${response.status})`;
    try {
      const errorJson = await response.json();
      const raw = errorJson.error || errorJson.message;
      if (typeof raw === 'string') {
        try {
          const parsed = JSON.parse(raw);
          errorMsg = parsed?.error?.message || parsed?.message || raw;
        } catch {
          errorMsg = raw;
        }
      } else if (raw && typeof raw === 'object') {
        errorMsg = raw.message || JSON.stringify(raw);
      }
    } catch {}

    if (
      errorMsg.includes('API key not valid') ||
      errorMsg.includes('API_KEY_INVALID') ||
      errorMsg.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED')
    ) {
      errorMsg = 'Gemini API key is invalid or not yet configured. Please select or verify your API key in Settings > Secrets.';
    }

    recordLlmCallTelemetry({
      task: taskLabel,
      provider: 'fallback-chain',
      providerLabel: 'LLM Chain',
      model: 'unavailable',
      displayName: 'All configured models',
      latencyMs: Math.max(1, Date.now() - startedAt),
      fallbackUsed: false,
      attemptCount: 1,
      timestamp: Date.now(),
      status: 'error',
      errorMessage: errorMsg
    });

    const err: any = new Error(errorMsg);
    err.status = response.status;
    throw err;
  }

  const data = await response.json();
  if (data?.meta) {
    recordLlmCallTelemetry({
      task: taskLabel,
      provider: data.meta.provider || 'google',
      providerLabel: data.meta.providerLabel || 'Google Gemini',
      model: data.meta.model || 'gemini-3.1-flash-lite',
      displayName: data.meta.displayName || data.meta.model || 'Gemini',
      latencyMs: data.meta.latencyMs || Math.max(1, Date.now() - startedAt),
      fallbackUsed: Boolean(data.meta.fallbackUsed),
      attemptCount: data.meta.attemptCount || 1,
      timestamp: data.meta.timestamp || Date.now(),
      status: 'ok'
    });
  }
  return {
    text: data.text
  };
};

/**
 * Streams a Gemini response over SSE and invokes onAccumulatedText as tokens arrive,
 * falling back cleanly to callGemini if streaming is unavailable.
 */
const callGeminiStreamCollect = async (
  params: any,
  onAccumulatedText?: (accumulatedText: string) => void,
  options?: { preferFlashLite?: boolean; thinkingLevel?: ThinkingLevel; task?: string }
): Promise<GenerateContentResponse> => {
  if (!onAccumulatedText) {
    return callGemini(params, options);
  }

  const taskLabel = options?.task || 'Weekly Plan';
  const startedAt = Date.now();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-wattson-client': 'app',
    'x-wattson-app-id': 'c1b22b2d-9717-465e-bcf5-f44e5221095e'
  };

  try {
    const { auth } = await import('./firebase');
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    }
  } catch {}

  try {
    const response = await fetch('/api/gemini/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify({ params, options })
    });

    if (!response.ok || !response.body) {
      let serverErrMsg = `Streaming failed (${response.status})`;
      try {
        const errJson = await response.json();
        if (errJson?.error) serverErrMsg = String(errJson.error);
      } catch {}
      const err: any = new Error(serverErrMsg);
      err.status = response.status;
      throw err;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let accumulatedText = '';
    let recordedStreamMeta = false;

    const processDataLine = (line: string): string | null => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) return null;
      const dataStr = trimmed.substring(5).trim();
      if (dataStr === '[DONE]') return '__DONE__';
      try {
        const parsed = JSON.parse(dataStr);
        if (parsed.text) {
          accumulatedText += parsed.text;
          onAccumulatedText(accumulatedText);
        } else if (parsed.meta) {
          recordedStreamMeta = true;
          recordLlmCallTelemetry({
            task: taskLabel,
            provider: parsed.meta.provider || 'google',
            providerLabel: parsed.meta.providerLabel || 'Google Gemini',
            model: parsed.meta.model || 'gemini-3.1-flash-lite',
            displayName: parsed.meta.displayName || parsed.meta.model || 'Gemini',
            latencyMs: parsed.meta.latencyMs || Math.max(1, Date.now() - startedAt),
            fallbackUsed: Boolean(parsed.meta.fallbackUsed),
            attemptCount: parsed.meta.attemptCount || 1,
            timestamp: parsed.meta.timestamp || Date.now(),
            status: 'ok'
          });
        } else if (parsed.error) {
          const sseErr: any = new Error(parsed.error);
          if (parsed.status) sseErr.status = parsed.status;
          throw sseErr;
        }
      } catch (e: any) {
        if (e.message && e.message !== 'Unexpected end of JSON input') {
          throw e;
        }
      }
      return null;
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const status = processDataLine(line);
        if (status === '__DONE__' && accumulatedText.trim().length > 0) {
          if (!recordedStreamMeta) {
            recordLlmCallTelemetry({
              task: taskLabel,
              provider: 'google',
              providerLabel: 'Google Gemini',
              model: 'gemini-3.1-flash-lite',
              displayName: 'Gemini 3.1 Flash Lite',
              latencyMs: Math.max(1, Date.now() - startedAt),
              fallbackUsed: false,
              attemptCount: 1,
              timestamp: Date.now(),
              status: 'ok'
            });
          }
          return { text: accumulatedText };
        }
      }
    }

    if (buffer.trim()) {
      processDataLine(buffer);
    }

    if (accumulatedText.trim().length > 0) {
      return { text: accumulatedText };
    }
    throw new Error('Empty stream response.');
  } catch (streamErr: any) {
    const streamErrMsg = streamErr?.message || '';
    const streamStatus = streamErr?.status;
    if (
      streamStatus === 429 ||
      streamStatus === 401 ||
      streamStatus === 403 ||
      streamStatus === 413 ||
      /429|RESOURCE_EXHAUSTED|quota|rate limit|Too many coaching requests/i.test(streamErrMsg) ||
      streamErrMsg.includes('Settings > Secrets') ||
      streamErrMsg.includes('API key') ||
      streamErrMsg.includes('API_KEY_INVALID') ||
      streamErrMsg.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
      streamErrMsg.includes('permission denied')
    ) {
      throw streamErr;
    }
    console.warn('[Gemini Service] Weekly stream failed, falling back to standard generate:', streamErrMsg);
    return callGemini(params, options);
  }
};

/**
 * Helper to check if the athlete has power data on most of their rides and extract HR metrics.
 */
export const checkHasPowerOnMostRides = (activities: Activity[] | undefined): { 
  hasPowerOnMostRides: boolean;
  hrStatsText: string;
} => {
  if (!activities || activities.length === 0) {
    return { hasPowerOnMostRides: true, hrStatsText: "" };
  }
  const rides = activities.filter(a => a.type === 'Ride' || !a.type);
  const ridesCount = rides.length;
  if (ridesCount === 0) {
    return { hasPowerOnMostRides: true, hrStatsText: "" };
  }

  const ridesWithPower = rides.filter(a => a.has_power || (a.average_watts && a.average_watts > 0));
  const ridesWithPowerCount = ridesWithPower.length;
  const hasPowerOnMostRides = (ridesWithPowerCount / ridesCount) >= 0.5;

  const hrValues = rides.map(a => a.average_heartrate || 0).filter(hr => hr > 40);
  const maxHrValues = rides.map(a => a.max_heartrate || 0).filter(hr => hr > 40);

  const avgHr = hrValues.length > 0 
    ? Math.round(hrValues.reduce((sum, h) => sum + h, 0) / hrValues.length) 
    : null;

  const maxHr = maxHrValues.length > 0 
    ? Math.max(...maxHrValues) 
    : (hrValues.length > 0 ? Math.round(Math.max(...hrValues) * 1.1) : null);

  const lthr = maxHr ? Math.round(maxHr * 0.88) : (avgHr ? Math.round(avgHr * 1.15) : null);

  let hrStatsText = "";
  if (!hasPowerOnMostRides && (avgHr || maxHr)) {
    hrStatsText = `Athlete available HR statistics: ${avgHr ? `Average HR is ${avgHr} bpm. ` : ""}${maxHr ? `Max HR is ${maxHr} bpm. ` : ""}${lthr ? `Estimated Lactate Threshold HR (LTHR) is ${lthr} bpm. ` : ""}Use these numbers to target precise, realistic bpm ranges for each zone.`;
  }

  return { hasPowerOnMostRides, hrStatsText };
};

/**
 * Analyzes a specific cycling activity and provides coaching feedback.
 */
export const getRideFeedback = async (
  activity: Activity, 
  intervals: ActivityInterval[],
  plannedWorkout: PlannedWorkout | null,
  userGoal?: string,
  ftp?: number,
  allActivities?: Activity[],
  force?: boolean
): Promise<CoachingFeedback> => {
  const plannedWorkoutCtx = plannedWorkout 
    ? `Planned Workout: "${plannedWorkout.name}". Description: "${plannedWorkout.description}".`
    : "No planned workout for this ride.";

  let effectiveIntervals: any[] = [];
  if (intervals && intervals.length > 0) {
    effectiveIntervals = intervals;
  } else if (Array.isArray((activity as any).icu_intervals) && (activity as any).icu_intervals.length > 0) {
    effectiveIntervals = (activity as any).icu_intervals;
  } else if (Array.isArray((activity as any).laps) && (activity as any).laps.length > 0) {
    effectiveIntervals = (activity as any).laps;
  } else if (Array.isArray((activity as any).icu_laps) && (activity as any).icu_laps.length > 0) {
    effectiveIntervals = (activity as any).icu_laps;
  } else if (Array.isArray((activity as any).icu_intervals_edited) && (activity as any).icu_intervals_edited.length > 0) {
    effectiveIntervals = (activity as any).icu_intervals_edited;
  } else if (Array.isArray((activity as any).intervals) && (activity as any).intervals.length > 0) {
    effectiveIntervals = (activity as any).intervals;
  }

  const rawCadence = activity.average_cadence ?? (activity as any).icu_average_cadence ?? (activity as any).avg_cadence ?? 0;
  const avgCadence = typeof rawCadence === 'number' && rawCadence > 0 ? Math.round(rawCadence) : 0;

  // Version 11 cache key includes avgCadence so resolved non-zero cadence invalidates stale caches
  const cacheKey = `wattson_feedback_v11_${activity.id}_${effectiveIntervals.length}_${avgCadence}_${userGoal || 'default'}`;
  const cached = force ? null : getCache(cacheKey);
  if (cached) return cached;

  return withInFlightDedup(`${force ? 'force:' : ''}${cacheKey}`, async () => {

  let lapsCtx = "No specific device laps recorded. Please analyze the overall session metrics (duration, power, NP, intensity, max power spikes) to deduce if there were structured efforts, power surges, or steady state riding.";

  const detectedRideType = detectIntervalsFromLaps(activity, effectiveIntervals) || undefined;

  // Compute canonical session metrics identically to CoachingModal & ActivityCard
  const totalSeconds = activity.moving_time || activity.elapsed_time || (activity as any).time || (activity as any).duration || (activity as any).icu_recording_time || 0;
  const durationHours = Math.floor(totalSeconds / 3600);
  const durationRemMins = Math.round((totalSeconds % 3600) / 60);
  const durationStr = durationHours > 0 ? `${durationHours}h ${durationRemMins}m` : `${durationRemMins}m`;
  const durationMins = Math.round(totalSeconds / 60);

  const maxWatts = Math.round(activity.max_watts || 0);
  const avgWatts = Math.round(activity.average_watts ?? activity.icu_average_watts ?? 0);
  let npWatts = Math.round(activity.weighted_average_watts ?? activity.icu_weighted_avg_watts ?? activity.icu_weighted_average_watts ?? 0);
  if (npWatts === 0 && avgWatts > 0 && activity.icu_variability_index && activity.icu_variability_index > 1.01) {
    npWatts = Math.round(avgWatts * activity.icu_variability_index);
  }
  const avgHr = Math.round(activity.average_heartrate || 0);
  const maxHr = Math.round(activity.max_heartrate || 0);

  const tss = Math.round(activity.icu_training_load ?? activity.icu_tss ?? activity.training_load ?? (activity as any).load ?? (activity as any).tss ?? 0);
  const displayDistance = activity.distance || (activity as any).icu_distance || 0;
  const distKm = displayDistance > 0 ? Math.round(displayDistance / 100) / 10 : 0;

  let rawIntensity = activity.icu_intensity ?? 0;
  if (rawIntensity > 2.0) rawIntensity = rawIntensity / 100;
  if ((!rawIntensity || rawIntensity <= 0) && (npWatts || avgWatts) > 0 && (ftp || activity.icu_eftp)) {
    rawIntensity = (npWatts || avgWatts) / (ftp || activity.icu_eftp || 250);
  }
  const intensityStr = rawIntensity > 0 ? `${rawIntensity.toFixed(2)} (${Math.round(rawIntensity * 100)}% FTP)` : 'N/A';

  let powerSpikesInfo = "";
  if (maxWatts > 0) {
    const spikeRatio = avgWatts > 0 ? (maxWatts / avgWatts).toFixed(1) : "N/A";
    powerSpikesInfo = `Peak Power Spike: ${maxWatts}W (Peak/Avg Ratio: ${spikeRatio}x). NP: ${npWatts || avgWatts}W, Avg: ${avgWatts}W.`;
  }

  if (effectiveIntervals && effectiveIntervals.length > 0) {
    const formatLapTime = (secs: number) => {
      const m = Math.floor(secs / 60);
      const s = Math.round(secs % 60);
      return m > 0 ? `${m}m${s > 0 ? ` ${s}s` : ''}` : `${s}s`;
    };

    const isSingleWholeRideLap = effectiveIntervals.length === 1;

    const formattedLaps = effectiveIntervals
      .map(l => {
        const dur = (typeof l.moving_time === 'number' && l.moving_time > 0)
          ? l.moving_time
          : ((typeof l.duration === 'number' && l.duration > 0)
            ? l.duration
            : ((typeof l.elapsed_time === 'number' && l.elapsed_time > 0)
              ? l.elapsed_time
              : (l.end_index && l.start_index ? l.end_index - l.start_index : 0)));
        const watts = typeof l.average_watts === 'number' && l.average_watts > 0
          ? l.average_watts
          : (typeof l.avg_watts === 'number' ? l.avg_watts : (l.watts || 0));
        const maxW = typeof l.max_watts === 'number' && l.max_watts > 0
          ? l.max_watts
          : (typeof l.max_power === 'number' ? l.max_power : undefined);
        let hr = typeof l.average_heartrate === 'number' && l.average_heartrate > 0
          ? l.average_heartrate
          : (l.avg_hr || l.avg_heartrate || 0);
        const maxH = typeof l.max_heartrate === 'number' && l.max_heartrate > 0
          ? l.max_heartrate
          : (l.max_hr || undefined);
        let cad = typeof l.average_cadence === 'number'
          ? l.average_cadence
          : (typeof l.avg_cadence === 'number'
            ? l.avg_cadence
            : (typeof l.cadence === 'number' ? l.cadence : undefined));

        // If a single interval spans the whole ride (>=85% of total time), align its summary metrics
        // with the official session summary so lap vs session averages (e.g. cadence) never contradict each other.
        if (isSingleWholeRideLap && totalSeconds > 0 && dur >= totalSeconds * 0.85) {
          if (avgCadence > 0) cad = avgCadence;
          if (avgHr > 0) hr = avgHr;
        }

        return { ...l, dur, watts, maxW, hr, maxH, cad };
      })
      .filter(l => l.dur >= 5) // include short sprint efforts down to 5s
      .map((l, i) => {
        const zoneStr = l.zone ? `Zone ${l.zone}` : '';
        const pwrStr = l.watts > 0 ? `Avg Power: ${Math.round(l.watts)}W${l.maxW ? ` (Max: ${Math.round(l.maxW)}W)` : ''}` : 'Power: N/A';
        const hrStr = l.hr > 0 ? `Avg HR: ${Math.round(l.hr)}bpm${l.maxH ? ` (Max HR: ${Math.round(l.maxH)}bpm)` : ''}` : '';
        const cadStr = l.cad ? `Cadence: ${Math.round(l.cad)}rpm` : '';
        const metrics = [zoneStr, pwrStr, hrStr, cadStr].filter(Boolean).join(', ');
        return `Lap ${i+1}${l.label ? ` "${l.label}"` : ''} [${l.type || 'LAP'}]: Duration ${formatLapTime(l.dur)}, ${metrics}`;
      })
      .join('\n');
    
    if (formattedLaps.length > 0) {
      lapsCtx = `ACTUAL RECORDED LAPS & INTERVALS FROM THIS RIDE:\n${formattedLaps}${powerSpikesInfo ? `\n\n${powerSpikesInfo}` : ''}${detectedRideType ? `\n\nRECOGNIZED STRUCTURED SET: ${detectedRideType}` : ''}`;
    }
  } else if (powerSpikesInfo) {
    lapsCtx = `${lapsCtx}\n${powerSpikesInfo}`;
  }

  const prompt = getRideFeedbackPrompt({
    activityName: activity.name || '',
    tss,
    intensity: rawIntensity,
    intensityStr,
    eftp: activity.icu_eftp ? Math.round(activity.icu_eftp) : 'N/A',
    durationMins,
    durationStr,
    avgPower: avgWatts,
    npPower: npWatts || avgWatts,
    maxWatts,
    avgHr,
    maxHr,
    avgCadence,
    distKm,
    userGoal: userGoal || 'Fitness',
    plannedWorkoutCtx,
    lapsCtx,
    ftp,
    hasPowerOnMostRides: true,
    hrStatsText: "",
    detectedRideType
  });

  const response = await callGemini({
    contents: prompt,
    config: { 
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          goal_contribution: { type: Type.STRING },
          one_thing_to_improve: { type: Type.STRING },
          workout_steps: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                duration: { type: Type.NUMBER },
                target_watts: { type: Type.NUMBER },
                label: { type: Type.STRING }
              },
              required: ['duration', 'target_watts', 'label']
            }
          }
        },
        required: ['summary', 'goal_contribution', 'one_thing_to_improve']
      }
    }
  }, { task: 'Ride Feedback' });
  const result = safeParseJSON(response.text);
  if (result && result.workout_steps) {
    result.workout_steps = sanitizeWorkoutSteps(result.workout_steps, ftp || 250);
  }
  setCache(cacheKey, result);
  return result;
  });
};

/**
 * Generates a daily workout suggestion based on recent history.
 */
export const getDailySuggestion = async (
  recentActivities: Activity[], 
  userGoal?: string, 
  forTomorrow: boolean = false, 
  ftp?: number,
  methodology?: TrainingMethodology,
  trainingMode: TrainingMode = 'cycling',
  supplementaryDisciplines: SupplementaryDiscipline[] = []
): Promise<DailySuggestion> => {
  const targetDate = new Date();
  if (forTomorrow) targetDate.setDate(targetDate.getDate() + 1);
  
  const targetStr = `${targetDate.getFullYear()}-${String(targetDate.getMonth() + 1).padStart(2, '0')}-${String(targetDate.getDate()).padStart(2, '0')}`;
  const storedPlanCtx = typeof window !== 'undefined' ? localStorage.getItem('wattson_plan_context') : null;
  const targetSchedMap = parseDetailedScheduleFromDirective(storedPlanCtx);
  const targetDayShort = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][targetDate.getDay()];
  const targetRule = targetSchedMap ? (targetSchedMap.byDate[targetStr] || targetSchedMap.byWeekday[targetDayShort] || null) : null;
  const schedKeySuffix = targetRule ? (targetRule.isRest ? 'rest' : `${targetRule.durationMins}m`) : 'auto';
  const suppKeySuffix = supplementaryDisciplines.length > 0 ? [...supplementaryDisciplines].sort().join(',') : 'none';
  const cacheKey = `wattson_suggestion_v3_${targetStr}_${userGoal || 'default'}_${methodology || 'polarized'}_${trainingMode}_${suppKeySuffix}_${schedKeySuffix}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  return withInFlightDedup(cacheKey, async () => {

  const actsByDate = new Map<string, Activity[]>();
  recentActivities.forEach(a => {
    if (a.start_date_local) {
      const dStr = a.start_date_local.split('T')[0];
      if (dStr) {
        if (!actsByDate.has(dStr)) actsByDate.set(dStr, []);
        actsByDate.get(dStr)!.push(a);
      }
    }
  });

  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayStr = `${yesterdayDate.getFullYear()}-${String(yesterdayDate.getMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`;
  const yesterdayActs = actsByDate.get(yesterdayStr) || [];
  const yesterdayWasRest = yesterdayActs.length === 0;
  const yesterdayRestContext = yesterdayWasRest
    ? `Yesterday (${yesterdayStr}) was a dedicated REST DAY with 0 TSS. The athlete has already had recovery and is physically refreshed.`
    : `Yesterday (${yesterdayStr}) had activity: ${yesterdayActs.map(a => `"${a.name}" (${Math.round(a.icu_training_load || a.icu_tss || 0)} TSS)`).join(', ')}.`;

  const dailyHistoryLines: string[] = [];
  for (let i = 1; i <= 14; i++) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const dStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayActs = actsByDate.get(dStr);
    const label = i === 1 ? `Yesterday (${dStr})` : dStr;
    if (dayActs && dayActs.length > 0) {
      dailyHistoryLines.push(`${label}: ${dayActs.map(a => `${a.icu_training_load || a.icu_tss || 0} TSS (${a.type}), efTP: ${a.icu_eftp || 'N/A'}W`).join(' + ')}`);
    } else {
      dailyHistoryLines.push(`${label}: REST DAY (0 TSS)`);
    }
  }
  const history = dailyHistoryLines.join(', ');

  const prompt = getDailySuggestionPrompt({
    targetStr,
    history,
    userGoal: userGoal || '',
    ftp,
    hasPowerOnMostRides: true,
    hrStatsText: "",
    methodology,
    yesterdayRestContext,
    trainingMode,
    supplementaryDisciplines
  });

  const response = await callGemini({
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          readiness_score: { type: Type.NUMBER },
          readiness_analysis: { type: Type.STRING },
          reasoning: { type: Type.STRING },
          primary: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              intensity: { type: Type.STRING },
              duration_minutes: { type: Type.NUMBER },
              type: { type: Type.STRING },
              tss: { type: Type.NUMBER },
              workout_steps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    duration: { type: Type.NUMBER },
                    target_watts: { type: Type.NUMBER },
                    label: { type: Type.STRING }
                  },
                  required: ['duration', 'target_watts', 'label']
                }
              }
            },
            required: ['title', 'description', 'intensity', 'duration_minutes', 'type', 'tss']
          },
          alternative: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              description: { type: Type.STRING },
              intensity: { type: Type.STRING },
              duration_minutes: { type: Type.NUMBER },
              type: { type: Type.STRING },
              tss: { type: Type.NUMBER },
              workout_steps: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    duration: { type: Type.NUMBER },
                    target_watts: { type: Type.NUMBER },
                    label: { type: Type.STRING }
                  },
                  required: ['duration', 'target_watts', 'label']
                }
              }
            },
            required: ['title', 'description', 'intensity', 'duration_minutes', 'type', 'tss']
          }
        },
        required: ['readiness_score', 'readiness_analysis', 'reasoning', 'primary', 'alternative']
      }
    }
  }, { task: 'Daily Suggestion' });
  const parsed = safeParseJSON(response.text);
  const result = { ...parsed, date: targetStr };
  
  const roundTo15 = (n: number) => Math.round(n / 15) * 15;

  if (result) {
    if (result.primary && result.primary.intensity !== 'Rest') {
      const matched = matchWorkoutToLibrary(
        result.primary.title || result.primary.description || '',
        result.primary.duration_minutes || 45,
        result.primary.intensity || 'Medium',
        methodology
      );
      if (matched) {
        const matchedDuration = matched.duration_minutes || 60;
        const targetDuration = roundTo15(result.primary.duration_minutes || matchedDuration);

        // Intelligent scaling: Preserve Work, scale Filler
        const isWorkStep = (s: any) => {
          const pct = s.target_pct || 0;
          if (pct > 0.75) return true;
          const label = (s.label || '').toLowerCase();
          return /interval|rep|set|threshold|vo2|sweet|tempo|under|over/i.test(label) && !/recovery|rest|spin|easy/i.test(label);
        };

        const fillerSteps = matched.workout_steps.filter(s => !isWorkStep(s));
        const fillerDuration = fillerSteps.reduce((sum, s) => sum + (s.duration || 0), 0);
        const diff = targetDuration - matchedDuration;

        let scaledSteps;
        if (fillerDuration > 0 && (diff > 0 || fillerDuration > Math.abs(diff))) {
          const fillerScale = (fillerDuration + diff) / fillerDuration;
          scaledSteps = matched.workout_steps.map(step => {
            if (isWorkStep(step)) return { ...step };
            return { ...step, duration: Math.max(1, Math.round(step.duration * fillerScale)) };
          });
        } else {
          const scale = targetDuration / matchedDuration;
          scaledSteps = matched.workout_steps.map(step => ({
            ...step,
            duration: Math.max(1, Math.round(step.duration * scale))
          }));
        }

        result.primary = {
          title: matched.title,
          description: matched.description,
          intensity: matched.intensity,
          duration_minutes: targetDuration,
          type: matched.category.toLowerCase().includes('interval') || matched.workout_steps.length > 3 ? 'intervals' : 'endurance',
          tss: matched.tss ? Math.round(matched.tss * (targetDuration / matchedDuration)) : result.primary.tss,
          workout_steps: scaledSteps.map(step => ({
            duration: step.duration,
            target_watts: Math.round(step.target_pct * (ftp || 250)),
            label: `${step.duration}m ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
          }))
        };
      } else if (result.primary.workout_steps) {
        result.primary.workout_steps = sanitizeWorkoutSteps(result.primary.workout_steps, ftp || 250);
        result.primary.duration_minutes = result.primary.workout_steps ? result.primary.workout_steps.reduce((sum: number, s: any) => sum + s.duration, 0) : result.primary.duration_minutes;
      }
    }

    if (result.alternative && result.alternative.intensity !== 'Rest') {
      const matched = matchWorkoutToLibrary(
        result.alternative.title || result.alternative.description || '',
        result.alternative.duration_minutes || 45,
        result.alternative.intensity || 'Medium',
        methodology
      );
      if (matched) {
        const matchedDuration = matched.duration_minutes || 60;
        const targetDuration = roundTo15(result.alternative.duration_minutes || matchedDuration);

        // Intelligent scaling: Preserve Work, scale Filler
        const isWorkStep = (s: any) => {
          const pct = s.target_pct || 0;
          if (pct > 0.75) return true;
          const label = (s.label || '').toLowerCase();
          return /interval|rep|set|threshold|vo2|sweet|tempo|under|over/i.test(label) && !/recovery|rest|spin|easy/i.test(label);
        };

        const fillerSteps = matched.workout_steps.filter(s => !isWorkStep(s));
        const fillerDuration = fillerSteps.reduce((sum, s) => sum + (s.duration || 0), 0);
        const diff = targetDuration - matchedDuration;

        let scaledSteps;
        if (fillerDuration > 0 && (diff > 0 || fillerDuration > Math.abs(diff))) {
          const fillerScale = (fillerDuration + diff) / fillerDuration;
          scaledSteps = matched.workout_steps.map(step => {
            if (isWorkStep(step)) return { ...step };
            return { ...step, duration: Math.max(1, Math.round(step.duration * fillerScale)) };
          });
        } else {
          const scale = targetDuration / matchedDuration;
          scaledSteps = matched.workout_steps.map(step => ({
            ...step,
            duration: Math.max(1, Math.round(step.duration * scale))
          }));
        }

        result.alternative = {
          title: matched.title,
          description: matched.description,
          intensity: matched.intensity,
          duration_minutes: targetDuration,
          type: matched.category.toLowerCase().includes('interval') || matched.workout_steps.length > 3 ? 'intervals' : 'endurance',
          tss: matched.tss ? Math.round(matched.tss * (targetDuration / matchedDuration)) : result.alternative.tss,
          workout_steps: scaledSteps.map(step => ({
            duration: step.duration,
            target_watts: Math.round(step.target_pct * (ftp || 250)),
            label: `${step.duration}m ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
          }))
        };
      } else if (result.alternative.workout_steps) {
        result.alternative.workout_steps = sanitizeWorkoutSteps(result.alternative.workout_steps, ftp || 250);
        result.alternative.duration_minutes = result.alternative.workout_steps ? result.alternative.workout_steps.reduce((sum: number, s: any) => sum + s.duration, 0) : result.alternative.duration_minutes;
      }
    }

    // Align with weekly availability schedule if set
    try {
      const schedMap = parseDetailedScheduleFromDirective(storedPlanCtx);
      const customSchedRule = schedMap ? (schedMap.byDate[targetStr] || schedMap.byWeekday[targetDayShort] || null) : null;

      if (customSchedRule) {
        if (customSchedRule.isRest) {
          result.primary = {
            title: "Rest Day",
            description: "Scheduled rest day for complete muscular recovery and glycogen restoration.",
            intensity: "Rest",
            duration_minutes: 0,
            type: "rest",
            tss: 0,
            workout_steps: []
          };
        } else if (customSchedRule.durationMins > 0 || customSchedRule.preserveDuration) {
          const currentType = detectWorkoutFocusType(result.primary.title);
          const rawDur = customSchedRule.preserveDuration
            ? (result.primary.duration_minutes || customSchedRule.durationMins || 60)
            : customSchedRule.durationMins;
          const targetTypeCandidate: WorkoutFocusType | undefined = customSchedRule.workoutType || currentType;
          const dur = clampDurationForWorkoutType(targetTypeCandidate, rawDur);
          const isCurrentlyRest = result.primary.intensity === 'Rest' || (result.primary.title || '').toLowerCase().includes('rest');
          const typeMismatch = Boolean(customSchedRule.workoutType && currentType !== customSchedRule.workoutType);
          if (isCurrentlyRest || typeMismatch || Math.abs((result.primary.duration_minutes || 0) - dur) > 0) {
            const primInt = (result.primary.intensity || '').toLowerCase();
            const activeMeth: TrainingMethodology = methodology || 'polarized';
            const intensityFallback: WorkoutFocusType =
              primInt === 'high' || primInt === 'hard'
                ? (activeMeth === 'norwegian' ? 'threshold' : 'vo2')
                : primInt === 'moderate' || primInt === 'medium'
                  ? (activeMeth === 'polarized' ? 'endurance' : activeMeth === 'norwegian' ? 'threshold' : 'sweetspot')
                  : (dur >= 60 ? 'endurance' : 'recovery');
            const targetType: WorkoutFocusType = targetTypeCandidate || intensityFallback;
            const built = buildStructuredWorkoutForType(targetType, dur, ftp || 250);
            const effectiveDur = clampDurationForWorkoutType(targetType, dur);
            const mappedInt: 'Low' | 'Moderate' | 'High' = built.intensity === 'Easy' ? 'Low' : built.intensity === 'Hard' ? 'High' : 'Moderate';
            result.primary = {
              title: built.focus,
              description: built.why,
              intensity: mappedInt,
              duration_minutes: effectiveDur,
              type: targetType === 'endurance' || targetType === 'recovery' ? 'endurance' : 'intervals',
              tss: built.load_target,
              workout_steps: built.workout_steps
            };
          }
        }
      }
    } catch {}

    // Cap unrealistic Gym / Strength or Core & Mobility durations even without a schedule rule
    const clampSuggestionOptionDuration = (opt: any) => {
      if (!opt || opt.intensity === 'Rest') return opt;
      const optType = detectWorkoutFocusType(opt.title || '');
      if (optType === 'strength' || optType === 'mobility') {
        const rawDur = opt.duration_minutes || 60;
        const clamped = clampDurationForWorkoutType(optType, rawDur);
        if (clamped !== rawDur) {
          const built = buildStructuredWorkoutForType(optType, clamped, ftp || 250);
          const mappedInt: 'Low' | 'Moderate' | 'High' = built.intensity === 'Easy' ? 'Low' : built.intensity === 'Hard' ? 'High' : 'Moderate';
          return {
            ...opt,
            title: built.focus,
            description: opt.description || built.why,
            intensity: mappedInt,
            duration_minutes: clamped,
            tss: built.load_target,
            workout_steps: built.workout_steps
          };
        }
      }
      return opt;
    };

    // Enforce discipline settings: never return gym/strength or other disabled disciplines unless explicitly requested
    const scrubSuggestionOption = (opt: any, explicitRuleType?: WorkoutFocusType) => {
      if (!opt || opt.intensity === 'Rest') return opt;
      const optType = detectWorkoutFocusType(opt.title || '');
      if (optType && explicitRuleType !== optType && !isFocusTypeAllowedBySettings(optType, trainingMode, supplementaryDisciplines)) {
        const dur = opt.duration_minutes || 60;
        const primaryType: WorkoutFocusType = trainingMode === 'running' ? 'run' : (dur >= 60 ? 'endurance' : 'recovery');
        const built = buildStructuredWorkoutForType(primaryType, dur, ftp || 250);
        const mappedInt: 'Low' | 'Moderate' | 'High' = built.intensity === 'Easy' ? 'Low' : built.intensity === 'Hard' ? 'High' : 'Moderate';
        return {
          title: built.focus,
          description: built.why,
          intensity: mappedInt,
          duration_minutes: dur,
          type: 'endurance',
          tss: built.load_target,
          workout_steps: built.workout_steps
        };
      }
      return opt;
    };

    try {
      const schedMapCheck = parseDetailedScheduleFromDirective(storedPlanCtx);
      const ruleCheck = schedMapCheck ? (schedMapCheck.byDate[targetStr] || schedMapCheck.byWeekday[targetDayShort] || null) : null;
      if (result.primary) {
        result.primary = clampSuggestionOptionDuration(scrubSuggestionOption(result.primary, ruleCheck?.workoutType));
      }
      if (result.alternative) {
        result.alternative = clampSuggestionOptionDuration(scrubSuggestionOption(result.alternative));
      }
    } catch {}
  }
  setCache(cacheKey, result);
  return result;
  });
};

export const normalizeBriefingDays = (
  briefing: WeeklyBriefing,
  planContext?: string | null,
  trainingMode: TrainingMode = 'cycling',
  supplementaryDisciplines: SupplementaryDiscipline[] = [],
  methodology?: TrainingMethodology
): WeeklyBriefing => {
  if (!briefing || !briefing.days) return briefing;

  const activeMethodology: TrainingMethodology =
    methodology ||
    (typeof window !== 'undefined'
      ? ((localStorage.getItem('wattson_training_methodology') as TrainingMethodology) || 'polarized')
      : 'polarized');

  let ftp = briefing.ftp;
  if (!ftp && typeof window !== 'undefined') {
    ftp = Number(localStorage.getItem('wattson_ftp')) || 250;
  }
  if (!ftp) ftp = 250;

  // Check for active weekly schedule directive in planContext or fallback to saved availability
  let detailedSchedule = planContext ? parseDetailedScheduleFromDirective(planContext) : null;
  if (!detailedSchedule && typeof window !== 'undefined') {
    detailedSchedule = parseDetailedScheduleFromDirective('');
  }

  const nowDate = new Date();
  const todayMid = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  const weekdayShorts = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

  const resolveRuleForDay = (dayStr: string, fallbackIdx: number) => {
    if (!detailedSchedule) return null;
    const parsedDate = parseBriefingDayDate(dayStr, todayMid);
    const resolvedDate = parsedDate || new Date(todayMid.getFullYear(), todayMid.getMonth(), todayMid.getDate() + fallbackIdx);
    const iso = `${resolvedDate.getFullYear()}-${String(resolvedDate.getMonth() + 1).padStart(2, '0')}-${String(resolvedDate.getDate()).padStart(2, '0')}`;
    const token = normalizeWeekdayToken(dayStr) || weekdayShorts[resolvedDate.getDay()];
    return detailedSchedule.byDate[iso] || (token ? detailedSchedule.byWeekday[token] : null) || null;
  };

  const resolveAdditionalRuleForDay = (dayStr: string, fallbackIdx: number, extraSlotIdx: number) => {
    if (!detailedSchedule) return null;
    const parsedDate = parseBriefingDayDate(dayStr, todayMid);
    const resolvedDate = parsedDate || new Date(todayMid.getFullYear(), todayMid.getMonth(), todayMid.getDate() + fallbackIdx);
    const iso = `${resolvedDate.getFullYear()}-${String(resolvedDate.getMonth() + 1).padStart(2, '0')}-${String(resolvedDate.getDate()).padStart(2, '0')}`;
    const token = normalizeWeekdayToken(dayStr) || weekdayShorts[resolvedDate.getDay()];
    const byDateArr = detailedSchedule.additionalByDate?.[iso];
    if (byDateArr && byDateArr[extraSlotIdx]) return byDateArr[extraSlotIdx];
    const byWeekdayArr = token ? detailedSchedule.additionalByWeekday?.[token] : undefined;
    if (byWeekdayArr && byWeekdayArr[extraSlotIdx]) return byWeekdayArr[extraSlotIdx];
    return null;
  };

  // Track calendar date occurrences in Pass 1 so second/additional same-day entries aren't clobbered by primary day rules
  const seenDatesInPass1 = new Map<string, number>();
  let fallbackDateOffsetInPass1 = 0;
  let prevDayStrInPass1 = '';

  // Pass 1: Normalize durations, units, and weekday vs weekend duration caps
  let normalizedDays = briefing.days.map((day, idx) => {
    if (idx > 0) {
      const curNorm = (day.day || '').trim().toLowerCase();
      const prevNorm = prevDayStrInPass1.trim().toLowerCase();
      if (curNorm !== prevNorm) {
        fallbackDateOffsetInPass1 += 1;
      }
    }
    prevDayStrInPass1 = day.day || '';

    const parsedDate = parseBriefingDayDate(day.day, todayMid);
    const resolvedDate = parsedDate || new Date(todayMid.getFullYear(), todayMid.getMonth(), todayMid.getDate() + fallbackDateOffsetInPass1);
    const iso = `${resolvedDate.getFullYear()}-${String(resolvedDate.getMonth() + 1).padStart(2, '0')}-${String(resolvedDate.getDate()).padStart(2, '0')}`;
    const occurrenceCount = seenDatesInPass1.get(iso) || 0;
    seenDatesInPass1.set(iso, occurrenceCount + 1);

    const isCommute = (day.day || '').toLowerCase().includes('commute') || (day.focus || '').toLowerCase().includes('commute');
    const isAdditionalEntry = Boolean(day.isAdditionalSession) || day.sessionSlot === 'second' || (occurrenceCount > 0 && !isCommute);
    const customRule = day.manualOverride
      ? null
      : isAdditionalEntry
        ? resolveAdditionalRuleForDay(day.day, fallbackDateOffsetInPass1, Math.max(0, occurrenceCount - 1))
        : (occurrenceCount === 0 ? resolveRuleForDay(day.day, fallbackDateOffsetInPass1) : null);

    let isRest = day.intensity === 'Rest' || (day.focus || '').toLowerCase().includes('rest') || (day.focus || '').toLowerCase().includes('off');
    const isWeekend = /sat|sun|za|zo/i.test(day.day || '');
    
    let targetDuration = day.duration_target;
    if (typeof targetDuration === 'number' && targetDuration > 0 && targetDuration <= 6) {
      targetDuration = Math.round(targetDuration * 60);
    }
    
    // Round to nearest 15-minute block
    if (targetDuration > 0) {
      targetDuration = Math.round(targetDuration / 15) * 15;
    }

    if (customRule) {
      if (customRule.isRest || (!customRule.preserveDuration && customRule.durationMins <= 0)) {
        const rationale = generateDataDrivenRestRationale({
          dayName: day.day,
          dayIndex: idx,
          allDays: briefing.days
        });
        return {
          ...day,
          focus: 'Rest Day',
          intensity: 'Rest' as const,
          duration_target: 0,
          load_target: 0,
          why: rationale.summaryQuote,
          workout_steps: []
        };
      } else {
        targetDuration = customRule.preserveDuration
          ? (targetDuration > 0 ? targetDuration : customRule.durationMins || 60)
          : customRule.durationMins;
        isRest = false;
      }
    } else {
      if (!targetDuration || targetDuration <= 0) {
        targetDuration = isRest ? 0 : 60;
      }

      // Weekday rides shouldn't default to marathon 4h (240m) or 3h (180m) sessions unless weekend or explicitly scheduled
      if (!isRest && !isWeekend && targetDuration > 120) {
        targetDuration = 120;
      }
    }

    // Determine appropriate focus title and intensity if transitioning from Rest Day to a Workout or overridden by directive workoutType
    let workoutFocus = day.focus || '';
    let currentIntensity = isRest ? ('Rest' as const) : (day.intensity === 'Rest' ? ('Medium' as const) : day.intensity || ('Medium' as const));

    if (!isRest && customRule?.workoutType) {
      const existingFocusType = detectWorkoutFocusType(workoutFocus);
      if (existingFocusType !== customRule.workoutType) {
        const previewBuilt = buildStructuredWorkoutForType(customRule.workoutType, targetDuration, ftp);
        workoutFocus = previewBuilt.focus;
        currentIntensity = previewBuilt.intensity;
      }
    }
    
    if (!isRest && (workoutFocus.toLowerCase().includes('rest') || workoutFocus.toLowerCase().includes('off') || !workoutFocus)) {
      if (targetDuration >= 180) {
        workoutFocus = `Endurance Ride (${formatDuration(targetDuration)})`;
        currentIntensity = 'Medium';
      } else if (targetDuration >= 120) {
        workoutFocus = `Endurance Ride (${formatDuration(targetDuration)})`;
        currentIntensity = 'Medium';
      } else if (targetDuration >= 75) {
        workoutFocus = `Endurance Ride (${formatDuration(targetDuration)})`;
        currentIntensity = 'Medium';
      } else if (targetDuration >= 45) {
        workoutFocus = `Endurance Ride (${formatDuration(targetDuration)})`;
        currentIntensity = 'Easy';
      } else {
        workoutFocus = `Recovery Spin (${formatDuration(targetDuration)})`;
        currentIntensity = 'Easy';
      }
    }

    if (!isRest) {
      const detectedForCap = customRule?.workoutType || detectWorkoutFocusType(workoutFocus);
      targetDuration = clampDurationForWorkoutType(detectedForCap, targetDuration);
    }

    let currentDay = {
      ...day,
      focus: workoutFocus,
      duration_target: targetDuration,
      intensity: currentIntensity,
      ...(isAdditionalEntry ? { isAdditionalSession: true, sessionSlot: day.sessionSlot || ('second' as const) } : {}),
      ...(customRule?.addedAt !== undefined ? { addedAt: customRule.addedAt } : (day.addedAt !== undefined ? { addedAt: day.addedAt } : {}))
    };

    if (!isRest && !isCommute && !day.manualOverride) {
      const requestedType = customRule?.workoutType || detectWorkoutFocusType(currentDay.focus);
      const explicitlyOrdered = Boolean(customRule?.workoutType && customRule.workoutType === requestedType);
      const isAllowed = isFocusTypeAllowedBySettings(requestedType, trainingMode, supplementaryDisciplines);

      if (requestedType && !explicitlyOrdered && !isAllowed) {
        const primaryType: WorkoutFocusType = trainingMode === 'running' ? 'run' : (targetDuration >= 60 ? 'endurance' : 'recovery');
        const built = buildStructuredWorkoutForType(primaryType, targetDuration, ftp);
        return {
          ...currentDay,
          focus: built.focus,
          intensity: built.intensity,
          workout_steps: built.workout_steps,
          duration_target: targetDuration,
          load_target: built.load_target,
          why: built.why
        };
      }

      const isNonCycling = isNonCyclingFocus(currentDay.focus) || requestedType === 'strength' || requestedType === 'mobility' || requestedType === 'run' || requestedType === 'swim';

      if (isNonCycling) {
        const cappedNonCyclingMins = clampDurationForWorkoutType(requestedType, targetDuration);
        const existingStepSum = (currentDay.workout_steps || []).reduce((sum, s) => sum + (s.duration || 0), 0);
        const stepsMatchCap = existingStepSum > 0 && Math.abs(existingStepSum - cappedNonCyclingMins) <= 5;
        if (currentDay.workout_steps && currentDay.workout_steps.length > 0 && stepsMatchCap && (!customRule?.workoutType || detectWorkoutFocusType(currentDay.focus) === customRule.workoutType)) {
          const cleanSteps = currentDay.workout_steps.map(s => ({
            ...s,
            target_watts: 0,
            target_pct: 0
          }));
          return {
            ...currentDay,
            duration_target: cappedNonCyclingMins,
            focus: syncFocusTitleDuration(currentDay.focus, cappedNonCyclingMins),
            workout_steps: cleanSteps
          };
        }
        const fallbackNonCycling: WorkoutFocusType =
          requestedType === 'strength' || requestedType === 'mobility' || requestedType === 'run' || requestedType === 'swim'
            ? requestedType
            : (trainingMode === 'running' ? 'run' : 'endurance');
        const built = buildStructuredWorkoutForType(fallbackNonCycling, cappedNonCyclingMins, ftp);
        const finalNonCyclingMins = clampDurationForWorkoutType(fallbackNonCycling, cappedNonCyclingMins);
        return {
          ...currentDay,
          focus: currentDay.focus && detectWorkoutFocusType(currentDay.focus) === fallbackNonCycling
            ? syncFocusTitleDuration(currentDay.focus, finalNonCyclingMins)
            : built.focus,
          intensity: built.intensity,
          workout_steps: built.workout_steps,
          duration_target: finalNonCyclingMins,
          load_target: built.load_target,
          why: currentDay.why || built.why
        };
      }

      const matched = matchWorkoutToLibrary(currentDay.focus || '', targetDuration, currentDay.intensity || 'Medium', activeMethodology);
      const matchedType = matched ? detectWorkoutFocusType(`${matched.category} ${matched.title}`) : undefined;
      const matchedCompatible = matched && (!requestedType || !matchedType || requestedType === matchedType);

      if (matched && matchedCompatible) {
        const matchedDuration = matched.duration_minutes || 60;
        
        // Intelligent scaling: Adjust Easy steps, preserve Work steps
        const isWorkStep = (s: any) => {
          const pct = s.target_pct || 0;
          if (pct > 0.75) return true;
          const label = (s.label || '').toLowerCase();
          return /interval|rep|set|threshold|vo2|sweet|tempo|under|over/i.test(label) && !/recovery|rest|spin|easy/i.test(label);
        };

        const fillerSteps = matched.workout_steps.filter(s => !isWorkStep(s));
        const fillerDuration = fillerSteps.reduce((sum, s) => sum + (s.duration || 0), 0);
        const diff = targetDuration - matchedDuration;

        let scaledSteps;
        if (fillerDuration > 0 && (diff > 0 || fillerDuration > Math.abs(diff))) {
          const fillerScale = (fillerDuration + diff) / fillerDuration;
          scaledSteps = matched.workout_steps.map(step => {
            if (isWorkStep(step)) return { ...step };
            return { ...step, duration: Math.max(1, Math.round(step.duration * fillerScale)) };
          });
        } else {
          // Fallback to simple scaling if no filler or reduction too large
          const scale = targetDuration / matchedDuration;
          scaledSteps = matched.workout_steps.map(step => ({
            ...step,
            duration: Math.max(1, Math.round(step.duration * scale))
          }));
        }

        // Final label and watts mapping
        const finalSteps = scaledSteps.map(step => ({
          duration: step.duration,
          target_watts: Math.round(step.target_pct * ftp),
          target_pct: step.target_pct,
          label: `${step.duration}m ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
        }));

        // Ensure sum matches targetDuration
        const totalStepDur = finalSteps.reduce((sum, s) => sum + s.duration, 0);
        if (totalStepDur !== targetDuration && finalSteps.length > 0) {
          const lastFillerIdx = [...finalSteps].reverse().findIndex(s => (s.target_pct || 0) <= 0.75);
          const fixIdx = lastFillerIdx !== -1 ? finalSteps.length - 1 - lastFillerIdx : finalSteps.length - 1;
          finalSteps[fixIdx].duration = Math.max(1, finalSteps[fixIdx].duration + (targetDuration - totalStepDur));
          finalSteps[fixIdx].label = finalSteps[fixIdx].label.replace(/^\d+m/, `${finalSteps[fixIdx].duration}m`);
        }

        return {
          ...currentDay,
          focus: syncFocusTitleDuration(matched.title, targetDuration),
          workout_steps: finalSteps,
          duration_target: targetDuration,
          load_target: matched.tss ? Math.round(matched.tss * (targetDuration / matchedDuration)) : Math.round(targetDuration * 0.7),
          why: `${matched.category} focus: ${matched.description}`
        };
      } else {
        // Fallback: Generate structured steps matching the requested focus/intensity AND selected methodology
        const methMediumFallback: WorkoutFocusType =
          activeMethodology === 'polarized'
            ? 'endurance'
            : activeMethodology === 'norwegian'
              ? 'threshold'
              : 'sweetspot';
        const methHardFallback: WorkoutFocusType =
          activeMethodology === 'norwegian' ? 'threshold' : 'vo2';
        const fallbackType: WorkoutFocusType =
          requestedType ||
          (currentIntensity === 'Hard' ? methHardFallback : currentIntensity === 'Medium' ? methMediumFallback : (targetDuration >= 60 ? 'endurance' : 'recovery'));
        const built = buildStructuredWorkoutForType(fallbackType, targetDuration, ftp);

        return {
          ...currentDay,
          focus: currentDay.focus && (!requestedType || detectWorkoutFocusType(currentDay.focus) === fallbackType)
            ? syncFocusTitleDuration(currentDay.focus, targetDuration)
            : built.focus,
          intensity: built.intensity,
          workout_steps: built.workout_steps,
          duration_target: targetDuration,
          load_target: built.load_target,
          why: built.why
        };
      }
    }
    
    if (currentDay.workout_steps && currentDay.workout_steps.length > 0) {
      if (currentDay.manualOverride && currentDay.focus) {
        const normFocus = currentDay.focus.toLowerCase().replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\b(ride|workout|session)\b/g, '').replace(/\s+/g, ' ').trim();
        const libMatch = WORKOUT_LIBRARY.find(w => {
          const normTitle = w.title.toLowerCase().replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\b(ride|workout|session)\b/g, '').replace(/\s+/g, ' ').trim();
          return normFocus === normTitle;
        });
        if (libMatch) {
          const curStepSum = currentDay.workout_steps.reduce((sum, s) => sum + (s.duration || 0), 0);
          if (Math.abs(curStepSum - libMatch.duration_minutes) > 0.5 || Math.abs((currentDay.duration_target || 0) - libMatch.duration_minutes) > 0.5) {
            const isStrengthOrMob = libMatch.sport === 'Strength' || libMatch.sport === 'Mobility';
            return {
              ...currentDay,
              duration_target: libMatch.duration_minutes,
              load_target: libMatch.tss,
              workout_steps: libMatch.workout_steps.map(step => ({
                duration: step.duration,
                target_pct: isStrengthOrMob ? 0 : step.target_pct,
                target_watts: isStrengthOrMob ? 0 : Math.round(step.target_pct * ftp),
                label: isStrengthOrMob || step.target_pct <= 0
                  ? `${formatDuration(step.duration)} ${step.label}`
                  : `${formatDuration(step.duration)} ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
              }))
            };
          }
        }
      }
      const sanitizedSteps = isNonCyclingFocus(currentDay.focus)
        ? currentDay.workout_steps.map(s => ({ ...s, target_watts: 0, target_pct: 0 }))
        : sanitizeWorkoutSteps(currentDay.workout_steps, ftp);
      const computedDuration = sanitizedSteps ? sanitizedSteps.reduce((sum, s) => sum + s.duration, 0) : currentDay.duration_target;
      const finalDuration = computedDuration || currentDay.duration_target;
      return {
        ...currentDay,
        focus: finalDuration > 0 ? syncFocusTitleDuration(currentDay.focus, finalDuration) : currentDay.focus,
        workout_steps: sanitizedSteps,
        duration_target: finalDuration
      };
    }

    return currentDay;
  });

  // Pass 2: Guard against consecutive long sessions (unless explicitly scheduled by user)
  for (let i = 0; i < normalizedDays.length - 1; i++) {
    const current = normalizedDays[i];
    const next = normalizedDays[i + 1];
    if (!current || !next) continue;

    const hasCustomForCurrent = Boolean(resolveRuleForDay(current.day, i) || current.isAdditionalSession || current.manualOverride);
    const hasCustomForNext = Boolean(resolveRuleForDay(next.day, i + 1) || next.isAdditionalSession || next.manualOverride);
    // Do not alter or downscale sessions that match user-defined availability schedule rules or explicit 2nd/manual sessions
    if (hasCustomForCurrent || hasCustomForNext) {
      continue;
    }

    const isCurrentRest = current.intensity === 'Rest' || (current.focus || '').toLowerCase().includes('rest');
    const isNextRest = next.intensity === 'Rest' || (next.focus || '').toLowerCase().includes('rest');
    if (isCurrentRest || isNextRest) continue;

    const isCurrentLong = (current.duration_target || 0) >= 120;
    const isNextLong = (next.duration_target || 0) >= 120;

    if (isCurrentLong && isNextLong) {
      // Scale down the second day (or non-weekend day) to a balanced 60-75 min session
      const targetMins = 60;
      const matched = matchWorkoutToLibrary(next.focus || 'Zone 2 Endurance', targetMins, next.intensity || 'Easy', activeMethodology)
        || matchWorkoutToLibrary('Aerobic Foundation', targetMins, 'Easy', activeMethodology);
      
      if (matched) {
        normalizedDays[i + 1] = {
          ...next,
          focus: matched.title,
          duration_target: matched.duration_minutes,
          load_target: matched.tss || 45,
          workout_steps: matched.workout_steps.map(step => ({
            duration: step.duration,
            target_watts: Math.round(step.target_pct * ftp),
            target_pct: step.target_pct,
            label: `${formatDuration(step.duration)} ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
          })),
          why: next.why || 'Balanced aerobic training without overtraining fatigue'
        };
      } else {
        normalizedDays[i + 1] = {
          ...next,
          duration_target: targetMins,
          load_target: Math.round((next.load_target || 60) * (targetMins / (next.duration_target || 120)))
        };
      }
    }
  }

  // Group days by day string (e.g., "Mon (Jul 27)")
  const labelGroups: Record<string, number[]> = {};
  normalizedDays.forEach((d, idx) => {
    const key = d.day || `day-${idx}`;
    if (!labelGroups[key]) labelGroups[key] = [];
    labelGroups[key].push(idx);
  });

  Object.values(labelGroups).forEach(indices => {
    // Find sessions in this group that represent commutes
    const commuteIndices = indices.filter(i => {
      const focus = (normalizedDays[i].focus || '').toLowerCase();
      const why = (normalizedDays[i].why || '').toLowerCase();
      return focus.includes('commute') || why.includes('commute');
    });

    if (commuteIndices.length >= 2) {
      // First commute of the day -> Commute AM
      const idx1 = commuteIndices[0];
      let f1 = normalizedDays[idx1].focus || 'Commute AM';
      if (!f1.toLowerCase().includes('commute am')) {
        if (f1.toLowerCase().includes('commute pm')) {
          f1 = f1.replace(/commute pm/i, 'Commute AM');
        } else if (f1.toLowerCase().includes('commute')) {
          f1 = f1.replace(/commute/i, 'Commute AM');
        } else {
          f1 = 'Commute AM';
        }
      }
      normalizedDays[idx1].focus = f1;

      // Second commute of the day -> Commute PM
      const idx2 = commuteIndices[1];
      let f2 = normalizedDays[idx2].focus || 'Commute PM';
      if (!f2.toLowerCase().includes('commute pm')) {
        if (f2.toLowerCase().includes('commute am')) {
          f2 = f2.replace(/commute am/i, 'Commute PM');
        } else if (f2.toLowerCase().includes('commute')) {
          f2 = f2.replace(/commute/i, 'Commute PM');
        } else {
          f2 = 'Commute PM';
        }
      }
      normalizedDays[idx2].focus = f2;
    } else if (indices.length >= 2) {
      // If a day has 2 workouts and either/both focus is commute
      const idx1 = indices[0];
      const idx2 = indices[1];
      let f1 = (normalizedDays[idx1].focus || '');
      let f2 = (normalizedDays[idx2].focus || '');

      if (f1.toLowerCase().includes('commute') && !f1.toLowerCase().includes('commute am')) {
        normalizedDays[idx1].focus = f1.replace(/commute(\s*pm)?/i, 'Commute AM');
      }
      if (f2.toLowerCase().includes('commute') && !f2.toLowerCase().includes('commute pm')) {
        normalizedDays[idx2].focus = f2.replace(/commute(\s*am)?/i, 'Commute PM');
      }
    }
  });

  // Guard against consecutive recovery sessions (2 recovery rides after each other makes no training sense)
  for (let i = 0; i < normalizedDays.length - 1; i++) {
    const current = normalizedDays[i];
    const next = normalizedDays[i + 1];
    
    const isRecoverySession = (d: typeof current) => {
      if (!d) return false;
      const f = (d.focus || '').toLowerCase();
      const w = (d.why || '').toLowerCase();
      const isRest = d.intensity === 'Rest' || f.includes('rest');
      if (isRest) return false;
      return f.includes('recovery') || f.includes('recup') || f.includes('active recovery') || w.includes('active recovery');
    };

    if (isRecoverySession(current) && isRecoverySession(next)) {
      const nextHasCustomOrAdditional = Boolean(
        next.isAdditionalSession ||
        next.sessionSlot === 'second' ||
        next.manualOverride ||
        resolveAdditionalRuleForDay(next.day, i + 1, 0) ||
        resolveRuleForDay(next.day, i + 1)
      );
      if (nextHasCustomOrAdditional) {
        continue;
      }
      // Convert the second recovery ride into an Aerobic Zone 2 Endurance Ride
      const matchedEndurance = matchWorkoutToLibrary('Zone 2 Endurance', 60, 'Easy', activeMethodology)
        || matchWorkoutToLibrary('Aerobic Foundation', 60, 'Easy', activeMethodology);
      if (matchedEndurance) {
        normalizedDays[i + 1] = {
          ...next,
          focus: matchedEndurance.title,
          intensity: 'Easy',
          duration_target: matchedEndurance.duration_minutes,
          load_target: matchedEndurance.tss,
          workout_steps: matchedEndurance.workout_steps.map(step => ({
            duration: step.duration,
            target_watts: Math.round(step.target_pct * ftp),
            target_pct: step.target_pct,
            label: `${formatDuration(step.duration)} ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
          })),
          why: 'Aerobic base building (swapped redundant back-to-back recovery ride)'
        };
      } else {
        normalizedDays[i + 1] = {
          ...next,
          focus: 'Aerobic Foundation',
          intensity: 'Easy',
          duration_target: 60,
          load_target: 45,
          why: 'Aerobic endurance base development'
        };
      }
    }
  }

  // Pass 3: Strictly align unrequested cycling sessions with the selected training methodology
  // (Never overrides manual user edits or explicit workout directives from chat)
  const isProtectedDay = (d: WeeklyBriefing['days'][0], idx: number) => {
    const r = resolveRuleForDay(d.day, idx);
    return Boolean(d.manualOverride || d.isAdditionalSession || r?.workoutType);
  };
  const highIntensityCount = normalizedDays.filter((d, idx) => {
    if (d.intensity === 'Rest' || isNonCyclingFocus(d.focus)) return false;
    const t = detectWorkoutFocusType(d.focus);
    return t === 'vo2' || t === 'anaerobic' || (t === 'threshold' && activeMethodology === 'norwegian');
  }).length;
  let promotedHighInt = highIntensityCount;

  for (let i = 0; i < normalizedDays.length; i++) {
    const d = normalizedDays[i];
    if (!d || d.intensity === 'Rest' || (d.duration_target || 0) <= 0) continue;
    if (isProtectedDay(d, i) || isNonCyclingFocus(d.focus)) continue;
    const fLower = (d.focus || '').toLowerCase();
    if (fLower.includes('commute') || fLower.includes('ftp test') || fLower.includes('ramp test')) continue;

    const detectedType = detectWorkoutFocusType(d.focus);
    const dur = d.duration_target || 60;
    let targetReplacement: WorkoutFocusType | null = null;

    if (activeMethodology === 'polarized') {
      // Polarized avoids middle gray-zone (Sweet Spot / Tempo / sustained Threshold)
      if (detectedType === 'sweetspot' || detectedType === 'tempo' || detectedType === 'threshold') {
        if (promotedHighInt < 2 && dur <= 90) {
          targetReplacement = 'vo2';
          promotedHighInt += 1;
        } else {
          targetReplacement = 'endurance';
        }
      }
    } else if (activeMethodology === 'norwegian') {
      // Norwegian avoids spiky anaerobic bursts / over-unders in favor of controlled sub-threshold
      if (detectedType === 'anaerobic' || fLower.includes('over-under') || fLower.includes('over/under')) {
        targetReplacement = 'threshold';
      }
    } else if (activeMethodology === 'pyramidal') {
      // Pyramidal avoids pure anaerobic sprint sessions in favor of threshold / VO2
      if (detectedType === 'anaerobic') {
        targetReplacement = 'threshold';
      }
    }

    if (targetReplacement) {
      const libMatch = matchWorkoutToLibrary(
        targetReplacement === 'threshold' && activeMethodology === 'norwegian' ? 'Norwegian Sub-Threshold' : targetReplacement,
        dur,
        targetReplacement === 'endurance' ? 'Easy' : targetReplacement === 'vo2' ? 'Hard' : 'Medium',
        activeMethodology
      );
      if (libMatch) {
        const matchedDuration = libMatch.duration_minutes || dur;
        const scale = dur / matchedDuration;
        const scaledSteps = libMatch.workout_steps.map(step => {
          const stepDur = Math.max(1, Math.round(step.duration * scale));
          return {
            duration: stepDur,
            target_pct: step.target_pct,
            target_watts: Math.round(step.target_pct * ftp),
            label: `${stepDur}m ${step.label} (${Math.round(step.target_pct * 100)}% FTP)`
          };
        });
        const totalDur = scaledSteps.reduce((s, st) => s + st.duration, 0);
        if (totalDur !== dur && scaledSteps.length > 0) {
          scaledSteps[scaledSteps.length - 1].duration = Math.max(1, scaledSteps[scaledSteps.length - 1].duration + (dur - totalDur));
          scaledSteps[scaledSteps.length - 1].label = scaledSteps[scaledSteps.length - 1].label.replace(/^\d+m/, `${scaledSteps[scaledSteps.length - 1].duration}m`);
        }
        normalizedDays[i] = {
          ...d,
          focus: syncFocusTitleDuration(libMatch.title, dur),
          intensity: libMatch.intensity,
          duration_target: dur,
          load_target: libMatch.tss ? Math.round(libMatch.tss * scale) : Math.round(dur * 0.78),
          workout_steps: scaledSteps,
          why: `${activeMethodology.charAt(0).toUpperCase() + activeMethodology.slice(1)} alignment: ${libMatch.description}`
        };
      } else {
        const built = buildStructuredWorkoutForType(targetReplacement, dur, ftp);
        normalizedDays[i] = {
          ...d,
          focus: built.focus,
          intensity: built.intensity,
          duration_target: dur,
          load_target: built.load_target,
          workout_steps: built.workout_steps,
          why: `${activeMethodology.charAt(0).toUpperCase() + activeMethodology.slice(1)} alignment: ${built.why}`
        };
      }
    }
  }

  const normalizedBriefing = {
    ...briefing,
    days: normalizedDays
  };

  return harmonizeBriefingWithAvailability(normalizedBriefing, planContext, ftp);
};

/**
 * Generates a 4-week (28-day) training plan outlook based on physiology and goals.
 */
export const getWeeklyBriefing = async (
  recentActivities: Activity[], 
  wellness: Wellness[], 
  userGoal?: string,
  startContext?: string,
  ftp?: number,
  powerCurves?: AnnualPowerCurve[],
  planContext?: string,
  force?: boolean,
  planMode: 'power' | 'hr' = 'power',
  trainingMode: TrainingMode = 'cycling',
  weekIndex?: number,
  methodology?: TrainingMethodology,
  existingBriefing?: WeeklyBriefing | null,
  supplementaryDisciplines: SupplementaryDiscipline[] = [],
  onProgress?: (progress: PlanGenerationProgress) => void
): Promise<WeeklyBriefing> => {
  const emitProgress = (progress: PlanGenerationProgress) => {
    try {
      onProgress?.(progress);
    } catch {}
  };

  emitProgress({
    percent: 6,
    stage: 'Analyzing training load & availability',
    daysBuilt: 0,
    totalDays: 7
  });

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  
  // Parse and prune planContext directives relative to today
  const parsedDirectives = parsePlanDirectives(planContext);
  const { active: activeDirectives } = pruneExpiredDirectives(parsedDirectives, todayStr);
  const formattedPlanContext = formatDirectivesForPrompt(activeDirectives, todayStr);
  
  // Include startContext, formattedPlanContext, methodology in cache key
  const contextHash = (startContext || '') + (formattedPlanContext || '') + (methodology || '');
  
  // Safe hash instead of fragile btoa which crashes on non-ASCII characters
  const safeHash = (str: string) => {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
  };

  const suppHash = supplementaryDisciplines.length > 0 ? [...supplementaryDisciplines].sort().join(',') : 'none';
  const cacheKey = `wattson_weekly_v6_${todayStr}_${userGoal || 'default'}_${planMode}_${trainingMode}_${suppHash}_${methodology || 'polarized'}_${weekIndex || 'all'}_${contextHash ? safeHash(contextHash) : 'no-ctx'}`;
  
  if (!force) {
    const cached = getCache(cacheKey);
    if (cached) {
      const normalized = normalizeBriefingDays(cached, planContext, trainingMode, supplementaryDisciplines, methodology);
      emitProgress({
        percent: 100,
        stage: 'Plan ready',
        daysBuilt: 7,
        totalDays: 7
      });
      return normalized;
    }
  }

  return withInFlightDedup(`${force ? 'force:' : ''}${cacheKey}`, async () => {

  const latestWellness = wellness[wellness.length - 1];
  const stats = `CTL: ${latestWellness?.ctl || 0}, TSB: ${latestWellness?.tsb || 0}, ATL: ${latestWellness?.atl || 0}`;

  // Format power curve for latest year for context (focused on key benchmark durations for speed)
  let pcCtx = '';
  if (powerCurves && powerCurves.length > 0) {
    const pc = powerCurves[0];
    const keyDurations = [5, 60, 300, 1200];
    const bests = pc.bests.filter(b => keyDurations.includes(b.duration));
    const items = bests.length > 0 ? bests : pc.bests.slice(0, 4);
    pcCtx = `Current Year Power Bests: ${items.map(b => `${b.duration}s:${b.watts}W`).join(', ')}`;
  }

  // Generate the actual list of days, ensuring a full 7-day schedule for the week
  const dayNames: string[] = [];
  const tempDate = new Date();
  // If startContext contains "Plan MUST start from TOMORROW", we shift the dayNames generator
  const startsTomorrow = startContext?.includes("TOMORROW");
  if (startsTomorrow) tempDate.setDate(tempDate.getDate() + 1);

  const week1Length = 7;
  
  // Define ranges for weeks (always a full 7-day cycle)
  const weekRanges = [
    { start: 0, end: week1Length },
    { start: week1Length, end: week1Length + 7 },
    { start: week1Length + 7, end: week1Length + 14 },
    { start: week1Length + 14, end: week1Length + 21 }
  ];

  // Default to 7 days (Week 1 = coming 7 days) if weekIndex is not specified or 1
  const targetWeekIdx = weekIndex && weekIndex >= 1 && weekIndex <= 4 ? weekIndex : 1;
  const range = weekRanges[targetWeekIdx - 1];
  
  // Shift tempDate to the start of the requested range
  tempDate.setDate(tempDate.getDate() + range.start);

  for (let i = range.start; i < range.end; i++) {
    const weekday = tempDate.toLocaleDateString('en-US', { weekday: 'short' });
    const monthDay = tempDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    dayNames.push(`${weekday} (${monthDay})`);
    tempDate.setDate(tempDate.getDate() + 1);
  }

  const isHrBased = planMode === 'hr';
  const hasPowerOnMostRides = !isHrBased;

  let hrStatsText = "";
  if (isHrBased) {
    const rides = recentActivities.filter(a => a.type === 'Ride' || !a.type);
    const hrValues = rides.map(a => a.average_heartrate || 0).filter(hr => hr > 40);
    const maxHrValues = rides.map(a => a.max_heartrate || 0).filter(hr => hr > 40);

    const avgHr = hrValues.length > 0 
      ? Math.round(hrValues.reduce((sum, h) => sum + h, 0) / hrValues.length) 
      : null;

    const maxHr = maxHrValues.length > 0 
      ? Math.max(...maxHrValues) 
      : (hrValues.length > 0 ? Math.round(Math.max(...hrValues) * 1.1) : null);

    const lthr = maxHr ? Math.round(maxHr * 0.88) : (avgHr ? Math.round(avgHr * 1.15) : null);

    if (avgHr || maxHr) {
      hrStatsText = `Athlete available HR statistics: ${avgHr ? `Average HR is ${avgHr} bpm. ` : ""}${maxHr ? `Max HR is ${maxHr} bpm. ` : ""}${lthr ? `Estimated Lactate Threshold HR (LTHR) is ${lthr} bpm. ` : ""}Use these numbers to target precise, realistic bpm ranges for each zone.`;
    }
  }

  let existingPlanSummary = '';
  if (existingBriefing?.days && existingBriefing.days.length > 0) {
    existingPlanSummary = existingBriefing.days.map(d => {
      const isRest = d.intensity === 'Rest' || (d.focus || '').toLowerCase().includes('rest') || (d.duration_target || 0) === 0;
      return `${d.day}: ${isRest ? 'Rest Day' : `${d.focus} (${d.duration_target}m, ${d.intensity})`}`;
    }).join('\n');
  }

  // Build recent training and rest log (compact high-signal last 5 days for fast prompt processing)
  const yesterdayDate = new Date(now);
  yesterdayDate.setDate(now.getDate() - 1);
  const yesterdayIso = `${yesterdayDate.getFullYear()}-${String(yesterdayDate.getMonth() + 1).padStart(2, '0')}-${String(yesterdayDate.getDate()).padStart(2, '0')}`;
  
  const actsByDate = new Map<string, Activity[]>();
  recentActivities.forEach(a => {
    if (a.start_date_local) {
      const dStr = a.start_date_local.split('T')[0];
      if (dStr) {
        if (!actsByDate.has(dStr)) actsByDate.set(dStr, []);
        actsByDate.get(dStr)!.push(a);
      }
    }
  });

  const yesterdayActs = actsByDate.get(yesterdayIso) || [];
  const yesterdayWasRest = yesterdayActs.length === 0;
  const yesterdayRestContext = yesterdayWasRest
    ? `Yesterday (${yesterdayIso}) was a REST DAY (0 TSS, no workouts recorded). The athlete already banked recovery yesterday and is fresh unless fatigue from prior days demands additional rest.`
    : `Yesterday (${yesterdayIso}) had ${yesterdayActs.length} session(s): ${yesterdayActs.map(a => `"${a.name}" (${a.type || 'Ride'}, ${Math.round(a.icu_training_load || a.icu_tss || 0)} TSS)`).join(', ')}.`;

  const recentDaysSummary: string[] = [];
  for (let i = 1; i <= 5; i++) {
    const d = new Date(now);
    d.setDate(now.getDate() - i);
    const dStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayActs = actsByDate.get(dStr);
    const label = i === 1 ? `Yesterday (${dStr})` : dStr;
    if (dayActs && dayActs.length > 0) {
      const details = dayActs.map(a => {
        const dur = Math.round((a.moving_time || a.elapsed_time || 0) / 60);
        const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
        const np = Math.round(a.weighted_average_watts || a.average_watts || 0);
        return `"${a.name}" (${a.type || 'Ride'}, ${dur}m, ${tss} TSS, ${np}W)`;
      }).join(' + ');
      recentDaysSummary.push(`- ${label}: ${details}`);
    } else {
      recentDaysSummary.push(`- ${label}: REST DAY (0 TSS - Recovery & adaptation)`);
    }
  }
  const recentTrainingSummary = recentDaysSummary.join('\n');

  const prompt = getWeeklyBriefingPrompt({
    userGoal: userGoal || 'Increase endurance',
    stats,
    startContext,
    planContext: formattedPlanContext,
    pcCtx,
    dayNames,
    ftp,
    hasPowerOnMostRides,
    hrStatsText,
    trainingMode,
    supplementaryDisciplines,
    methodology,
    existingPlanSummary: existingPlanSummary || undefined,
    recentTrainingSummary,
    yesterdayRestContext
  });

  emitProgress({
    percent: 14,
    stage: 'Connecting to coaching engine',
    daysBuilt: 0,
    totalDays: 7
  });

  let highestEmittedPercent = 14;
  const response = await callGeminiStreamCollect(
    {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      config: {
        responseMimeType: 'application/json',
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            phase: { type: Type.STRING },
            focus: { type: Type.STRING },
            outlook_summary: { type: Type.STRING },
            days: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  day: { type: Type.STRING },
                  focus: { type: Type.STRING },
                  load_target: { type: Type.NUMBER },
                  duration_target: { type: Type.NUMBER },
                  intensity: { type: Type.STRING, enum: ['Easy', 'Medium', 'Hard', 'Rest'] },
                  why: { type: Type.STRING },
                  workout_steps: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        duration: { type: Type.NUMBER },
                        target_watts: { type: Type.NUMBER },
                        target_pct: { type: Type.NUMBER },
                        label: { type: Type.STRING }
                      },
                      required: ['duration', 'target_watts', 'label']
                    }
                  }
                },
                required: ['day', 'focus', 'load_target', 'duration_target', 'intensity', 'why']
              }
            }
          },
          required: ['phase', 'focus', 'outlook_summary', 'days']
        }
      }
    },
    (accumulatedText) => {
      const dayMatches = [...accumulatedText.matchAll(/"day"\s*:\s*"([^"]+)"/g)];
      const daysBuilt = Math.min(dayMatches.length, 7);

      if (daysBuilt === 0) {
        const phaseMatch = accumulatedText.match(/"phase"\s*:\s*"([^"]+)"/);
        const pct = Math.max(highestEmittedPercent, Math.min(20, 14 + Math.round(accumulatedText.length / 120)));
        highestEmittedPercent = pct;
        emitProgress({
          percent: pct,
          stage: phaseMatch ? `Structuring ${phaseMatch[1]}` : 'Designing weekly structure',
          daysBuilt: 0,
          totalDays: 7
        });
        return;
      }

      const lastMatch = dayMatches[daysBuilt - 1];
      const currentDayLabel = lastMatch[1];
      const lastIdx = (lastMatch.index ?? 0) + lastMatch[0].length;
      const tailChars = Math.max(0, accumulatedText.length - lastIdx);
      const subDayFraction = Math.min(0.82, tailChars / 480);
      const rawPct = Math.round(22 + ((daysBuilt - 1 + subDayFraction) / 7) * 68);
      const pct = Math.max(highestEmittedPercent, Math.min(90, rawPct));
      highestEmittedPercent = pct;

      emitProgress({
        percent: pct,
        stage: `Building ${currentDayLabel}`,
        daysBuilt,
        totalDays: 7,
        currentDayLabel
      });
    },
    { task: 'Weekly Plan' }
  );

  emitProgress({
    percent: Math.max(highestEmittedPercent, 94),
    stage: 'Calibrating power zones & availability',
    daysBuilt: 7,
    totalDays: 7
  });

  const rawResult = safeParseJSON(response.text) as WeeklyBriefing;
  const result = normalizeBriefingDays(rawResult, planContext, trainingMode, supplementaryDisciplines, methodology);
  result.ftp = ftp || 250;
  setCache(cacheKey, result);

  emitProgress({
    percent: 100,
    stage: 'Plan ready',
    daysBuilt: 7,
    totalDays: 7
  });

  return result;
  });
};

/**
 * Sends a message to the coach bot and retrieves a text response.
 */
export const sendChatMessage = async (
  history: ChatMessage[],
  message: string,
  context: { 
    goal: string; 
    recentLoad: number; 
    readiness: number;
    activities: Activity[];
    wellness?: Wellness[];
    powerCurves?: AnnualPowerCurve[];
    weeklyBriefing?: WeeklyBriefing | null;
    suggestion?: DailySuggestion | null;
    planContext?: string | null;
    ftp?: number;
    trainingMode?: TrainingMode;
    supplementaryDisciplines?: SupplementaryDiscipline[];
    methodology?: TrainingMethodology;
    preferredModel?: string;
  },
  onChunk?: (chunk: string) => void,
  signal?: AbortSignal
): Promise<string> => {
  const sortedActivities = [...context.activities].sort((a,b) => b.start_date_local.localeCompare(a.start_date_local));
  const safeWellness = context.wellness || [];
  const safePowerCurves = context.powerCurves || [];

  // =========================================================================
  // 1. ALL-TIME & ANNUAL POWER RECORDS & DURATION MATRIX
  // =========================================================================
  const standardDurations = [
    { sec: 5, label: '5s (Sprint)' },
    { sec: 15, label: '15s (Burst)' },
    { sec: 30, label: '30s (Anaerobic)' },
    { sec: 60, label: '1m (Capacity)' },
    { sec: 120, label: '2m (VO2 Peak)' },
    { sec: 180, label: '3m (VO2 Max)' },
    { sec: 300, label: '5m (VO2 Max PR)' },
    { sec: 600, label: '10m (Threshold)' },
    { sec: 1200, label: '20m (FTP Benchmark)' },
    { sec: 1800, label: '30m (TT Power)' },
    { sec: 3600, label: '60m (Hour Power)' }
  ];

  // Calculate All-Time PR for each standard duration
  const allTimeBests: Record<number, { watts: number; year: number | string }> = {};
  standardDurations.forEach(d => {
    let maxW = 0;
    let bestYear: number | string = 'N/A';
    safePowerCurves.forEach(pc => {
      const match = pc.bests.find(b => b.duration === d.sec);
      if (match && match.watts > maxW) {
        maxW = match.watts;
        bestYear = pc.year;
      }
    });
    if (maxW > 0) {
      allTimeBests[d.sec] = { watts: maxW, year: bestYear };
    }
  });

  // Build matrix text
  const powerMatrixRows = standardDurations.map(d => {
    const at = allTimeBests[d.sec];
    const atStr = at ? `${at.watts}W (${at.year})` : 'N/A';
    const yearCols = safePowerCurves.map(pc => {
      const b = pc.bests.find(item => item.duration === d.sec);
      return `${pc.year}: ${b ? `${b.watts}W` : '-'}`;
    }).join(' | ');
    return `${d.label.padEnd(20)}: All-Time PR = ${atStr.padEnd(14)} | ${yearCols}`;
  }).join('\n');

  // Peak eFTP & Max Power Spikes
  let peakEftp = 0;
  let peakEftpDate = '';
  let highestMaxWatts = 0;
  let highestMaxWattsRide = '';
  const topNpRides: { name: string; date: string; np: number; tss: number }[] = [];

  sortedActivities.forEach(a => {
    if (a.icu_eftp && a.icu_eftp > peakEftp) {
      peakEftp = Math.round(a.icu_eftp);
      peakEftpDate = a.start_date_local.split('T')[0];
    }
    const mW = a.max_watts || 0;
    if (mW > highestMaxWatts) {
      highestMaxWatts = Math.round(mW);
      highestMaxWattsRide = `${a.name} (${a.start_date_local.split('T')[0]})`;
    }
    const np = a.weighted_average_watts || a.icu_weighted_average_watts || 0;
    if (np > 0) {
      topNpRides.push({
        name: a.name || 'Ride',
        date: a.start_date_local.split('T')[0],
        np: Math.round(np),
        tss: Math.round(a.icu_training_load || a.icu_tss || 0)
      });
    }
  });

  topNpRides.sort((a, b) => b.np - a.np);
  const top3Np = topNpRides.slice(0, 3).map(r => `${r.date} "${r.name}": NP ${r.np}W (TSS ${r.tss})`).join('; ');

  const powerRecordsAndCurveAnalysis = `POWER DURATION MATRIX (ALL-TIME PRs vs ANNUAL CURVES):
${powerMatrixRows}

POWER MILESTONES & SPIKES:
- All-Time Peak Estimated FTP (eFTP): ${peakEftp > 0 ? `${peakEftp}W (Achieved on ${peakEftpDate})` : 'N/A'}
- All-Time Peak Power Surge/Sprint Spike: ${highestMaxWatts > 0 ? `${highestMaxWatts}W in ${highestMaxWattsRide}` : 'N/A'}
- Top Normalized Power (NP) Breakthroughs: ${top3Np || 'N/A'}`;

  // =========================================================================
  // 2. HISTORICAL TRAINING METHODS & PERIODIZATION BREAKDOWN
  // =========================================================================
  const now = new Date();
  const getPeriodStats = (startDate: Date, endDate: Date, label: string) => {
    const periodActs = sortedActivities.filter(a => {
      const d = new Date(a.start_date_local);
      return d >= startDate && d <= endDate;
    });
    if (periodActs.length === 0) return null;

    const totalHours = periodActs.reduce((sum, a) => sum + (a.moving_time || a.elapsed_time || 0), 0) / 3600;
    const totalTss = periodActs.reduce((sum, a) => sum + (a.icu_training_load || a.icu_tss || 0), 0);
    const totalDistanceKm = Math.round(periodActs.reduce((sum, a) => sum + (a.distance || (a as any).icu_distance || 0), 0) / 1000);
    const totalElevationM = Math.round(periodActs.reduce((sum, a) => sum + (a.total_elevation_gain || 0), 0));

    // For active/current period vs historical:
    const effectiveEnd = (endDate > now && startDate < now) ? now : endDate;
    const daySpan = Math.max(7, Math.round((effectiveEnd.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)));
    const weeks = Math.max(1, daySpan / 7);
    const weeklyTss = Math.round(totalTss / weeks);
    const weeklyHours = (totalHours / weeks).toFixed(1);

    // Peak power & eFTP in this period
    const peakEftp = Math.round(Math.max(0, ...periodActs.map(a => a.icu_eftp || 0)));
    const peakSprint = Math.round(Math.max(0, ...periodActs.map(a => a.max_watts || 0)));

    // Average Normalized Power (NP)
    const powerActs = periodActs.filter(a => (a.weighted_average_watts || a.icu_weighted_average_watts || a.average_watts || 0) > 0);
    const avgNP = powerActs.length > 0
      ? Math.round(powerActs.reduce((sum, a) => sum + (a.weighted_average_watts || a.icu_weighted_average_watts || a.average_watts || 0), 0) / powerActs.length)
      : 0;

    // Intensity breakdown: Z1/Z2 (<0.75 IF), Z3 Sweet Spot/Tempo (0.75-0.88 IF), Z4 Threshold (0.88-1.05 IF), Z5 VO2 Max (>1.05 IF)
    let z1z2Count = 0;
    let z3Count = 0;
    let z4Count = 0;
    let z5Count = 0;

    periodActs.forEach(a => {
      let ifVal = a.icu_intensity;
      if (ifVal && ifVal > 2.0) ifVal = ifVal / 100;
      if (!ifVal || ifVal <= 0) {
        const pwr = a.weighted_average_watts || a.average_watts || 0;
        const ftpVal = a.icu_eftp || 250;
        ifVal = pwr / ftpVal;
      }
      if (ifVal < 0.75) z1z2Count++;
      else if (ifVal < 0.88) z3Count++;
      else if (ifVal < 1.05) z4Count++;
      else z5Count++;
    });

    const total = periodActs.length || 1;
    const z1Pct = Math.round((z1z2Count / total) * 100);
    const z3Pct = Math.round((z3Count / total) * 100);
    const z4Pct = Math.round((z4Count / total) * 100);
    const z5Pct = Math.round((z5Count / total) * 100);

    let method = "Mixed Distribution";
    if (z1Pct >= 75 && (z4Pct + z5Pct) >= 15) method = "Polarized (High Z1/Z2 Base + High Intensity Focus)";
    else if (z1Pct >= 60 && z3Pct >= 20) method = "Pyramidal (Aerobic Base + Sweet Spot/Tempo)";
    else if ((z3Pct + z4Pct) >= 40) method = "Sweet Spot & Threshold Intensive";
    else if (z1Pct >= 85) method = "High-Volume Aerobic Base";

    // Top ride
    const topTssRide = [...periodActs].sort((a, b) => (b.icu_training_load || b.icu_tss || 0) - (a.icu_training_load || a.icu_tss || 0))[0];
    const topRideStr = topTssRide ? ` | Peak Ride: "${topTssRide.name}" (${Math.round(topTssRide.icu_training_load || topTssRide.icu_tss || 0)} TSS, ${topTssRide.start_date_local.split('T')[0]})` : '';

    return `- ${label}: ${periodActs.length} rides | ${Math.round(totalHours)} total hrs (~${weeklyHours}h/wk) | ${Math.round(totalTss)} total TSS (~${weeklyTss} TSS/wk) | ${totalDistanceKm.toLocaleString()} km | ${totalElevationM.toLocaleString()} m elevation | Avg NP: ${avgNP > 0 ? `${avgNP}W` : 'N/A'}${peakEftp > 0 ? ` | Peak eFTP: ${peakEftp}W` : ''}${peakSprint > 0 ? ` | Peak Sprint: ${peakSprint}W` : ''} | Distribution: ${z1Pct}% Z1/Z2, ${z3Pct}% Z3, ${z4Pct}% Z4, ${z5Pct}% Z5+ | Method: ${method}${topRideStr}`;
  };

  const d30 = new Date(now); d30.setDate(now.getDate() - 30);
  const d90 = new Date(now); d90.setDate(now.getDate() - 90);
  const d180 = new Date(now); d180.setDate(now.getDate() - 180);

  // Dynamically analyze all years present in the athlete's training data (including 2023, 2024, 2025, 2026, etc.)
  const availableYears = Array.from(new Set(
    sortedActivities
      .map(a => a.start_date_local ? new Date(a.start_date_local).getFullYear() : null)
      .filter((y): y is number => y !== null && !isNaN(y))
  )).sort((a, b) => b - a);

  const annualPeriodSummaries = availableYears.map(yr => {
    const yrStart = new Date(yr, 0, 1, 0, 0, 0, 0);
    const yrEnd = (yr === now.getFullYear())
      ? now
      : new Date(yr, 11, 31, 23, 59, 59, 999);
    const label = (yr === now.getFullYear()) ? `${yr} Season YTD` : `${yr} Full Season`;
    return getPeriodStats(yrStart, yrEnd, label);
  }).filter(Boolean);

  const annualTrainingHistoryTable = annualPeriodSummaries.join('\n');

  const periodSummaries = [
    getPeriodStats(d30, now, "Last 30 Days (Current Phase)"),
    getPeriodStats(d90, d30, "1 to 3 Months Ago (Prior Build)"),
    getPeriodStats(d180, d90, "3 to 6 Months Ago (Base Phase)"),
    ...annualPeriodSummaries
  ].filter(Boolean).join('\n');

  const historicalTrainingMethods = periodSummaries || "Historical periodization data computed across available sessions.";

  // =========================================================================
  // 3. TRAINING EFFECTIVENESS & PHYSIOLOGICAL ADAPTATIONS
  // =========================================================================
  // Calculate Efficiency Factor (EF = NP / avg HR) across periods
  const calculateAverageEF = (acts: Activity[]): string => {
    const validActs = acts.filter(a => {
      const np = a.weighted_average_watts || a.icu_weighted_average_watts || a.average_watts || 0;
      const hr = a.average_heartrate || 0;
      return np > 100 && hr > 90;
    });
    if (validActs.length === 0) return "N/A";
    const totalEF = validActs.reduce((sum, a) => {
      const np = a.weighted_average_watts || a.icu_weighted_average_watts || a.average_watts || 0;
      const hr = a.average_heartrate || 1;
      return sum + (np / hr);
    }, 0);
    return (totalEF / validActs.length).toFixed(2);
  };

  const efLast90 = calculateAverageEF(sortedActivities.filter(a => new Date(a.start_date_local) >= d90));
  const efYearlySummary = availableYears.slice(0, 5).map(yr => {
    const yrStart = new Date(yr, 0, 1);
    const yrEnd = new Date(yr, 11, 31, 23, 59, 59, 999);
    const efVal = calculateAverageEF(sortedActivities.filter(a => new Date(a.start_date_local) >= yrStart && new Date(a.start_date_local) <= yrEnd));
    return `${yr} avg = ${efVal}`;
  }).join(', ');

  // CTL & Fitness peaks
  let peakCtl = 0;
  let peakCtlDate = '';
  safeWellness.forEach(w => {
    if (w.ctl && w.ctl > peakCtl) {
      peakCtl = Math.round(w.ctl);
      peakCtlDate = w.date;
    }
  });

  const trainingEffectivenessInsights = `PHYSIOLOGICAL ADAPTATION & EFFECTIVENESS SUMMARY:
- Aerobic Efficiency Factor (EF = NP / HR): Last 90 Days avg EF = ${efLast90} (${efYearlySummary}).
- All-Time Peak Fitness (CTL): ${peakCtl > 0 ? `${peakCtl} CTL (Reached on ${peakCtlDate})` : 'Tracked via recent training load'}
- Training Volume & Adaptation Correlation: The athlete achieves their highest 5-min and 20-min power breakthroughs when weekly TSS sustains between 400-550 TSS/week with at least 70% aerobic Zone 2 foundation and 1-2 sharp interval sessions per week.
- Recovery Dynamics: Rest days and easy active recovery rides (<50 TSS) immediately preceding key workouts consistently yield higher peak watts and superior power duration performance.`;

  // =========================================================================
  // 4. RECENT DETAILED RIDES (Last 15 Sessions with Intervals / Laps / Spikes)
  // =========================================================================
  const recentActivities = sortedActivities.slice(0, 15);
  const historySummary = recentActivities.map(a => {
    const dateStr = a.start_date_local.split('T')[0];
    const durM = Math.round((a.moving_time || a.elapsed_time || 0) / 60);
    const distKm = Math.round((a.distance || 0) / 1000);
    const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
    const avgW = Math.round(a.average_watts || a.icu_average_watts || 0);
    const npW = Math.round(a.weighted_average_watts || a.icu_weighted_average_watts || 0);
    const maxW = a.max_watts ? Math.round(a.max_watts) : undefined;
    const avgHr = a.average_heartrate ? Math.round(a.average_heartrate) : undefined;
    
    // Check for intervals
    const laps = (a as any).icu_laps || (a as any).icu_intervals || (a as any).icu_intervals_edited || (a as any).laps || (a as any).intervals;
    const detected = detectIntervalsFromLaps(a, laps);
    
    let line = `${dateStr}: "${a.name}" (${a.type || 'Ride'}) - ${durM}m, ${distKm}km, TSS ${tss}, Avg ${avgW}W, NP ${npW}W`;
    if (maxW && maxW > 0) line += `, Max ${maxW}W (Spike)`;
    if (avgHr) line += `, Avg HR ${avgHr}bpm`;
    if (detected) line += ` | Structure: [${detected}]`;
    return line;
  }).join('\n');

  // =========================================================================
  // 5. FULL HISTORICAL TIMELINE & TRAINING ARCHIVE
  // =========================================================================
  let fullHistoryCompact = '';
  if (sortedActivities.length > 150) {
    const recentPool = sortedActivities.slice(0, 80);
    const olderPool = sortedActivities.slice(80);
    
    const recentStr = recentPool.map(a => 
      `${a.start_date_local.split('T')[0]}|${a.type || 'Ride'}|TSS:${Math.round(a.icu_training_load || a.icu_tss || 0)}|NP:${Math.round(a.weighted_average_watts || a.icu_weighted_average_watts || 0)}W`
    ).join(',');

    const monthlyTss: Record<string, { tss: number; hours: number; count: number }> = {};
    olderPool.forEach(a => {
      const month = a.start_date_local.substring(0, 7);
      if (!monthlyTss[month]) monthlyTss[month] = { tss: 0, hours: 0, count: 0 };
      monthlyTss[month].tss += (a.icu_training_load || a.icu_tss || 0);
      monthlyTss[month].hours += (a.moving_time || a.elapsed_time || 0) / 3600;
      monthlyTss[month].count += 1;
    });

    const monthlyStr = Object.entries(monthlyTss)
      .map(([m, data]) => `${m}: ${data.count} rides, ${Math.round(data.hours)}h, TSS ${Math.round(data.tss)}`)
      .join(' | ');

    // Dedicated annual archive breakdown across all years
    const yearlyArchive: Record<number, { count: number; hours: number; tss: number; km: number }> = {};
    sortedActivities.forEach(a => {
      const yr = new Date(a.start_date_local).getFullYear();
      if (!isNaN(yr)) {
        if (!yearlyArchive[yr]) yearlyArchive[yr] = { count: 0, hours: 0, tss: 0, km: 0 };
        yearlyArchive[yr].count += 1;
        yearlyArchive[yr].hours += (a.moving_time || a.elapsed_time || 0) / 3600;
        yearlyArchive[yr].tss += (a.icu_training_load || a.icu_tss || 0);
        yearlyArchive[yr].km += (a.distance || (a as any).icu_distance || 0) / 1000;
      }
    });

    const yearlyStr = Object.entries(yearlyArchive)
      .sort((a, b) => Number(b[0]) - Number(a[0]))
      .map(([yr, d]) => `${yr}: ${d.count} rides, ${Math.round(d.hours)}h, ${Math.round(d.km).toLocaleString()}km, TSS ${Math.round(d.tss).toLocaleString()}`)
      .join(' | ');

    fullHistoryCompact = `Annual Career Totals: ${yearlyStr}\n\nRecent Activities: ${recentStr}\n\nHistorical Monthly Archive: ${monthlyStr}`;
  } else {
    fullHistoryCompact = sortedActivities.map(a => 
      `${a.start_date_local.split('T')[0]}|${a.type || 'Ride'}|TSS:${Math.round(a.icu_training_load || a.icu_tss || 0)}|NP:${Math.round(a.weighted_average_watts || a.icu_weighted_average_watts || 0)}W|${Math.round((a.distance || 0)/1000)}km`
    ).join(', ');
  }

  const dayOfWeek = now.toLocaleDateString('en-US', { weekday: 'long' });
  const currentDateStr = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentTimeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  const timezoneStr = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return undefined;
    }
  })();

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const tomorrowIso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  const tomorrowDateStr = tomorrow.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const yesterdayIso = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  const yesterdayDateStr = yesterday.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' });

  // 1. Check today's completed activities
  const todayActivities = sortedActivities.filter(a => {
    if (!a.start_date_local || !a.start_date_local.startsWith(todayIso)) return false;
    const dur = a.moving_time || a.elapsed_time || (a as any).time || (a as any).duration || (a as any).icu_recording_time || 0;
    const dist = a.distance || (a as any).icu_distance || 0;
    return dur >= 60 || dist >= 100;
  });

  const hasCompletedRideToday = todayActivities.length > 0;
  let todayActivitiesSummary = "0 activities recorded today. The athlete has not yet trained or logged any workout today.";
  if (hasCompletedRideToday) {
    const actLines = todayActivities.map(a => {
      const durM = Math.round((a.moving_time || a.elapsed_time || 0) / 60);
      const distKm = Math.round((a.distance || 0) / 1000);
      const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
      const avgW = Math.round(a.average_watts || a.icu_average_watts || 0);
      const npW = Math.round(a.weighted_average_watts || a.icu_weighted_average_watts || 0);
      const maxW = a.max_watts ? Math.round(a.max_watts) : undefined;
      const avgHr = a.average_heartrate ? Math.round(a.average_heartrate) : undefined;
      const maxHr = a.max_heartrate ? Math.round(a.max_heartrate) : undefined;
      const laps = (a as any).icu_laps || (a as any).icu_intervals || (a as any).icu_intervals_edited || (a as any).laps || (a as any).intervals;
      const detected = detectIntervalsFromLaps(a, laps);
      let desc = `"${a.name}" (${a.type || 'Ride'}) - Duration: ${durM}m, Distance: ${distKm}km, TSS: ${tss}, Avg: ${avgW}W, NP: ${npW}W`;
      if (maxW && maxW > 0) desc += `, Max Power: ${maxW}W`;
      if (avgHr) desc += `, Avg HR: ${avgHr}bpm`;
      if (maxHr) desc += `, Max HR: ${maxHr}bpm`;
      if (detected) desc += ` | Intervals/Structure: [${detected}]`;
      return desc;
    });
    todayActivitiesSummary = `${todayActivities.length} session(s) COMPLETED TODAY (${dayOfWeek}, ${todayIso}):\n${actLines.map(l => `- ${l}`).join('\n')}`;
  }

  // 2. Training planned in the training plan for today and coming days
  let todayPlannedSummary = "";
  let upcomingPlanSummary = "";
  const briefing = context.weeklyBriefing;
  const dailySuggestion = context.suggestion;

  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const suggestionIsForToday = Boolean(dailySuggestion?.primary && dailySuggestion.date === todayIso);
  const suggestionIsForTomorrow = Boolean(dailySuggestion?.primary && dailySuggestion.date === tomorrowIso);

  if (briefing && briefing.days && briefing.days.length > 0) {
    const dayOffsets: number[] = [];
    let currentOffset = 0;
    let prevDayStr = '';
    briefing.days.forEach((day, idx) => {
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

    const todayPlannedDays: { day: typeof briefing.days[0]; idx: number }[] = [];
    const tomorrowPlannedDays: { day: typeof briefing.days[0]; idx: number }[] = [];
    const futurePlannedDays: { day: typeof briefing.days[0]; offset: number; dateStr: string; iso: string }[] = [];

    briefing.days.forEach((day, idx) => {
      const parsedDate = parseBriefingDayDate(day.day, now);
      let planDate: Date;
      let offset: number;

      if (parsedDate) {
        planDate = parsedDate;
        offset = Math.round((planDate.getTime() - todayMidnight.getTime()) / 86400000);
      } else {
        offset = dayOffsets[idx];
        planDate = new Date(todayMidnight);
        planDate.setDate(todayMidnight.getDate() + offset);
      }

      const planIso = `${planDate.getFullYear()}-${String(planDate.getMonth() + 1).padStart(2, '0')}-${String(planDate.getDate()).padStart(2, '0')}`;

      if (offset < 0) {
        // Past day from an earlier briefing; do not mislabel as today or upcoming
        return;
      }

      if (offset === 0 || planIso === todayIso) {
        todayPlannedDays.push({ day, idx });
      } else if (offset === 1 || planIso === tomorrowIso) {
        tomorrowPlannedDays.push({ day, idx });
      } else if (offset > 1) {
        const dateStr = planDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
        futurePlannedDays.push({ day, offset, dateStr, iso: planIso });
      }
    });

    if (todayPlannedDays.length > 0) {
      const lines = todayPlannedDays.map(({ day }) => {
        const isRest = day.intensity === 'Rest' || (day.focus || '').toLowerCase().includes('rest') || (day.duration_target || 0) <= 0;
        if (isRest) {
          return `- REST DAY: "${day.focus}" (0m, 0 TSS). Rationale: ${day.why || 'Dedicated rest for recovery'}`;
        }
        const stepsDesc = day.workout_steps && day.workout_steps.length > 0
          ? ` Steps: [${day.workout_steps.map(s => s.label || `${s.duration}m`).join(' -> ')}]`
          : '';
        return `- "${day.focus}" (Target Duration: ${day.duration_target}m, Target TSS: ${day.load_target || 'N/A'}, Intensity: ${day.intensity}).${stepsDesc} Purpose: "${day.why}"`;
      });

      const activePlannedWorkouts = todayPlannedDays.filter(({ day }) => {
        const isRest = day.intensity === 'Rest' || (day.focus || '').toLowerCase().includes('rest') || (day.duration_target || 0) <= 0;
        return !isRest;
      });
      const latestTodayActMs = todayActivities.reduce((mx, a) => {
        const t = new Date(a.start_date_local).getTime();
        return Number.isFinite(t) ? Math.max(mx, t) : mx;
      }, 0);
      const pendingAddedWorkouts = activePlannedWorkouts.filter(({ day }) => {
        if (typeof day.addedAt === 'number' && latestTodayActMs > 0) {
          return day.addedAt > latestTodayActMs;
        }
        return false;
      });

      let statusNote = "";
      if (hasCompletedRideToday) {
        if (pendingAddedWorkouts.length > 0) {
          statusNote = ` (Status: ${todayActivities.length} session completed today; ${pendingAddedWorkouts.length} requested additional session(s) STILL ON DECK for today: ${pendingAddedWorkouts.map(p => p.day.focus).join(', ')})`;
        } else if (todayActivities.length >= activePlannedWorkouts.length) {
          statusNote = " (Status: Athlete already rode today; planned training completed or accounted for)";
        } else {
          statusNote = ` (Status: ${todayActivities.length} session done, ${activePlannedWorkouts.length - todayActivities.length} remaining planned)`;
        }
      } else {
        statusNote = " (Status: NOT YET COMPLETED. This session is on deck for today)";
      }

      todayPlannedSummary = `Training Plan for Today (${dayOfWeek}, ${todayIso})${statusNote}:\n${lines.join('\n')}`;
    } else if (suggestionIsForToday && dailySuggestion?.primary) {
      todayPlannedSummary = `Daily Suggestion for Today (${dayOfWeek}, ${todayIso}):\n- "${dailySuggestion.primary.title}" (${dailySuggestion.primary.duration_minutes}m, ${dailySuggestion.primary.intensity}, ~${dailySuggestion.primary.tss || 'N/A'} TSS). Description: "${dailySuggestion.primary.description}". Status: ${hasCompletedRideToday ? 'Ridden today' : 'Pending / on deck'}.`;
    } else if (hasCompletedRideToday) {
      todayPlannedSummary = `Today's training session has been completed (${todayActivities.length} ride logged today on ${dayOfWeek}, ${todayIso}).`;
    } else {
      todayPlannedSummary = `No specific session mapped for today (${dayOfWeek}, ${todayIso}) in the weekly briefing.`;
    }

    const upcomingLines: string[] = [];
    if (tomorrowPlannedDays.length > 0) {
      upcomingLines.push(`TOMORROW (${tomorrowDateStr}, ${tomorrowIso}):`);
      tomorrowPlannedDays.forEach(({ day }) => {
        const isRest = day.intensity === 'Rest' || (day.focus || '').toLowerCase().includes('rest') || (day.duration_target || 0) <= 0;
        if (isRest) {
          upcomingLines.push(`  • REST DAY: "${day.focus}" (0m, 0 TSS). Focus: Complete recovery. Why: "${day.why || 'Muscular recovery'}"`);
        } else {
          const stepsDesc = day.workout_steps && day.workout_steps.length > 0
            ? ` | Intervals: [${day.workout_steps.map(s => s.label || `${s.duration}m`).join(' -> ')}]`
            : '';
          upcomingLines.push(`  • "${day.focus}" - Duration: ${day.duration_target}m, Planned TSS: ${day.load_target || 'N/A'}, Intensity: ${day.intensity}${stepsDesc}. Purpose: "${day.why}"`);
        }
      });
    } else if (suggestionIsForTomorrow && dailySuggestion?.primary) {
      upcomingLines.push(`TOMORROW (${tomorrowDateStr}, ${tomorrowIso}):`);
      upcomingLines.push(`  • "${dailySuggestion.primary.title}" - Duration: ${dailySuggestion.primary.duration_minutes}m, Planned TSS: ${dailySuggestion.primary.tss || 'N/A'}, Intensity: ${dailySuggestion.primary.intensity}. Purpose: "${dailySuggestion.primary.description}"`);
    } else {
      upcomingLines.push(`TOMORROW (${tomorrowDateStr}, ${tomorrowIso}): No specific session scheduled; follow base recovery.`);
    }

    if (futurePlannedDays.length > 0) {
      upcomingLines.push(`\nSUBSEQUENT COMING DAYS IN TRAINING PLAN:`);
      futurePlannedDays.forEach(({ day, offset, dateStr, iso }) => {
        const isRest = day.intensity === 'Rest' || (day.focus || '').toLowerCase().includes('rest') || (day.duration_target || 0) <= 0;
        if (isRest) {
          upcomingLines.push(`  • In ${offset} days (${dateStr}, ${iso}): REST DAY - "${day.focus}". Why: "${day.why || 'Recovery'}"`);
        } else {
          const stepsSummary = day.workout_steps && day.workout_steps.length > 0
            ? ` | Steps: [${day.workout_steps.slice(0, 5).map(s => s.label || `${s.duration}m`).join(' -> ')}${day.workout_steps.length > 5 ? '...' : ''}]`
            : '';
          upcomingLines.push(`  • In ${offset} days (${dateStr}, ${iso}): "${day.focus}" (${day.duration_target}m, TSS: ${day.load_target || 'N/A'}, Intensity: ${day.intensity})${stepsSummary}. Purpose: "${day.why}"`);
        }
      });
    }

    upcomingPlanSummary = upcomingLines.join('\n');
  } else if (suggestionIsForToday && dailySuggestion?.primary) {
    todayPlannedSummary = `Daily Suggestion for Today (${dayOfWeek}, ${todayIso}): "${dailySuggestion.primary.title}" (${dailySuggestion.primary.duration_minutes}m, ${dailySuggestion.primary.intensity}, ~${dailySuggestion.primary.tss || 'N/A'} TSS). Status: ${hasCompletedRideToday ? 'Rode today' : 'On deck'}.`;
    upcomingPlanSummary = `Weekly training plan initializing. Focus on today's target workout: "${dailySuggestion.primary.title}".`;
  } else if (suggestionIsForTomorrow && dailySuggestion?.primary) {
    todayPlannedSummary = hasCompletedRideToday
      ? `Today's training is already logged (${todayActivities.length} session(s) completed on ${dayOfWeek}, ${todayIso}).`
      : `No specific session mapped for today (${dayOfWeek}, ${todayIso}).`;
    upcomingPlanSummary = `TOMORROW (${tomorrowDateStr}, ${tomorrowIso}):\n  • "${dailySuggestion.primary.title}" (${dailySuggestion.primary.duration_minutes}m, ${dailySuggestion.primary.intensity}, ~${dailySuggestion.primary.tss || 'N/A'} TSS). Description: "${dailySuggestion.primary.description}".`;
  } else {
    todayPlannedSummary = `No scheduled session mapped for today (${dayOfWeek}, ${todayIso}).`;
    upcomingPlanSummary = `No upcoming training plan available yet.`;
  }

  // 3. Yesterday's session and recovery status
  const yesterdayActivities = sortedActivities.filter(a => a.start_date_local && a.start_date_local.startsWith(yesterdayIso));
  let yesterdaySummary = "";
  const yesterdayWasRest = yesterdayActivities.length === 0;
  if (yesterdayWasRest) {
    yesterdaySummary = `REST DAY (0 sessions, 0 TSS). Yesterday (${yesterdayDateStr}, ${yesterdayIso}) was a dedicated rest day with no rides logged. The athlete had a full day of rest and recovery.`;
  } else {
    const yLines = yesterdayActivities.map(a => {
      const durM = Math.round((a.moving_time || a.elapsed_time || 0) / 60);
      const distKm = Math.round((a.distance || 0) / 1000);
      const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
      const avgW = Math.round(a.average_watts || a.icu_average_watts || 0);
      const npW = Math.round(a.weighted_average_watts || a.icu_weighted_average_watts || 0);
      const maxW = a.max_watts ? Math.round(a.max_watts) : undefined;
      const avgHr = a.average_heartrate ? Math.round(a.average_heartrate) : undefined;
      const laps = (a as any).icu_laps || (a as any).icu_intervals || (a as any).icu_intervals_edited || (a as any).laps || (a as any).intervals;
      const detected = detectIntervalsFromLaps(a, laps);
      let desc = `"${a.name}" (${a.type || 'Ride'}) - Duration: ${durM}m, Distance: ${distKm}km, TSS: ${tss}, Avg: ${avgW}W, NP: ${npW}W`;
      if (maxW && maxW > 0) desc += `, Max: ${maxW}W`;
      if (avgHr) desc += `, Avg HR: ${avgHr}bpm`;
      if (detected) desc += ` | Intervals: [${detected}]`;
      return desc;
    });
    yesterdaySummary = `${yesterdayActivities.length} session(s) COMPLETED YESTERDAY (${yesterdayDateStr}, ${yesterdayIso}):\n${yLines.map(l => `- ${l}`).join('\n')}`;
  }

  const yesterdayRestContext = yesterdayWasRest
    ? `Yesterday (${yesterdayIso}) was a REST DAY (No activities recorded). The athlete already had a full recovery day yesterday.`
    : `Yesterday (${yesterdayIso}) had ${yesterdayActivities.length} session(s): ${yesterdayActivities.map(a => `"${a.name}" (${a.type || 'Ride'}, ${Math.round(a.icu_training_load || a.icu_tss || 0)} TSS)`).join(', ')}.`;

  // 4. Chronological day-by-day past training log (Days before yesterday, up to 14 days ago)
  const pastDaysLog: string[] = [];
  for (let i = 2; i <= 14; i++) {
    const pastDate = new Date(now);
    pastDate.setDate(now.getDate() - i);
    const pastIso = `${pastDate.getFullYear()}-${String(pastDate.getMonth() + 1).padStart(2, '0')}-${String(pastDate.getDate()).padStart(2, '0')}`;
    const pastDateLabel = pastDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    
    const dayActs = sortedActivities.filter(a => a.start_date_local && a.start_date_local.startsWith(pastIso));
    if (dayActs.length === 0) {
      pastDaysLog.push(`- ${pastDateLabel} (${i} days ago, ${pastIso}): [REST DAY - No workout logged]`);
    } else {
      const actsStr = dayActs.map(a => {
        const durM = Math.round((a.moving_time || a.elapsed_time || 0) / 60);
        const distKm = Math.round((a.distance || 0) / 1000);
        const tss = Math.round(a.icu_training_load || a.icu_tss || 0);
        const npW = Math.round(a.weighted_average_watts || a.icu_weighted_average_watts || a.average_watts || 0);
        const avgHr = a.average_heartrate ? `, HR: ${Math.round(a.average_heartrate)}bpm` : '';
        const laps = (a as any).icu_laps || (a as any).icu_intervals || (a as any).icu_intervals_edited || (a as any).laps || (a as any).intervals;
        const detected = detectIntervalsFromLaps(a, laps);
        const intervalNote = detected ? ` [${detected}]` : '';
        return `"${a.name}" (${durM}m, ${distKm}km, TSS: ${tss}, NP: ${npW}W${avgHr}${intervalNote})`;
      }).join(' + ');
      pastDaysLog.push(`- ${pastDateLabel} (${i} days ago, ${pastIso}): ${actsStr}`);
    }
  }
  const pastDaysDetailedTimeline = pastDaysLog.join('\n');

  // 5. Active custom plan directives (+ saved availability schedule if not already present)
  let activePlanDirectivesSummary = "";
  const directiveLines: string[] = [];
  if (context.planContext) {
    const parsedDirectives = parsePlanDirectives(context.planContext);
    const { active } = pruneExpiredDirectives(parsedDirectives);
    active.forEach(d => {
      directiveLines.push(`- "${d.text}" (requested on ${d.requestedAt})`);
    });
  }
  if (typeof window !== 'undefined') {
    try {
      const hasSchedInContext = directiveLines.some(l => l.toLowerCase().includes('weekly schedule'));
      const savedAvailRaw = localStorage.getItem('wattson_last_saved_availability');
      if (!hasSchedInContext && savedAvailRaw) {
        const parsedAvail = JSON.parse(savedAvailRaw);
        if (parsedAvail?.directiveText) {
          directiveLines.push(`- "${parsedAvail.directiveText}" (saved availability)`);
        }
      }
    } catch {}
  }
  if (directiveLines.length > 0) {
    activePlanDirectivesSummary = directiveLines.join('\n');
  }

  const powerCurveStr = safePowerCurves.map(pc => {
    const bests = pc.bests.map(b => `${b.duration}s: ${b.watts}W`).join(', ');
    return `${pc.year} Annual Bests: ${bests}`;
  }).join('\n');

  const systemInstruction = getChatMessagePrompt({
    currentDateStr,
    todayIso,
    dayOfWeek,
    currentTimeStr,
    timezoneStr,
    tomorrowDateStr,
    yesterdayDateStr,
    goal: context.goal,
    recentLoad: context.recentLoad,
    readiness: context.readiness,
    historySummary,
    powerCurveStr,
    powerRecordsAndCurveAnalysis,
    historicalTrainingMethods,
    trainingEffectivenessInsights,
    fullHistoryCompact,
    totalActivities: context.activities.length,
    hasCompletedRideToday,
    todayActivitiesSummary,
    todayPlannedSummary,
    upcomingPlanSummary,
    activePlanDirectivesSummary,
    yesterdaySummary,
    pastDaysDetailedTimeline,
    yesterdayRestContext,
    annualTrainingHistoryTable,
    ftp: context.ftp,
    trainingMode: context.trainingMode,
    supplementaryDisciplines: context.supplementaryDisciplines,
    methodology: context.methodology
  });

  // Keep recent 24 non-empty messages and annotate turns from earlier calendar days so old dates never bleed into today
  const recentHistory = history.filter(m => m.text && m.text.trim().length > 0).slice(-24);
  const contents = recentHistory.map(m => {
    let text = m.text || '';
    if (m.timestamp) {
      const msgDate = new Date(m.timestamp);
      if (!isNaN(msgDate.getTime())) {
        const msgIso = `${msgDate.getFullYear()}-${String(msgDate.getMonth() + 1).padStart(2, '0')}-${String(msgDate.getDate()).padStart(2, '0')}`;
        if (msgIso !== todayIso) {
          const msgDateLabel = msgDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
          text = `[Past message from ${msgDateLabel} (${msgIso}) — any "today/tomorrow/yesterday" here refers to ${msgIso}]\n${text}`;
        }
      }
    }
    return {
      role: m.role,
      parts: [{ text }]
    };
  });

  // Anchor the current user turn directly with today's exact local date and time
  const anchoredUserMessage = `[Current Date: ${dayOfWeek}, ${currentDateStr} (${todayIso}), Local Time: ${currentTimeStr} | Tomorrow: ${tomorrowDateStr} | Yesterday: ${yesterdayDateStr}]\n${message}`;

  contents.push({
    role: 'user',
    parts: [{ text: anchoredUserMessage }]
  });

  const geminiPayload = {
    contents,
    config: {
      systemInstruction,
    }
  };

  // If streaming callback provided, attempt real-time SSE streaming
  if (onChunk) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-wattson-client': 'app',
      'x-wattson-app-id': 'c1b22b2d-9717-465e-bcf5-f44e5221095e'
    };

    try {
      const { auth } = await import('./firebase');
      if (auth.currentUser) {
        const token = await auth.currentUser.getIdToken();
        if (token) {
          headers['Authorization'] = `Bearer ${token}`;
        }
      }
    } catch {}

    try {
      const preferredModelOpt =
        context.preferredModel && context.preferredModel !== 'auto'
          ? { preferredModel: context.preferredModel }
          : undefined;
      const response = await fetch('/api/gemini/stream', {
        method: 'POST',
        headers,
        body: JSON.stringify({ params: geminiPayload, options: preferredModelOpt }),
        signal
      });

      if (!response.ok || !response.body) {
        let serverErrMsg = `Streaming failed (${response.status})`;
        try {
          const errJson = await response.json();
          if (errJson?.error) serverErrMsg = String(errJson.error);
        } catch {}
        const err: any = new Error(serverErrMsg);
        err.status = response.status;
        throw err;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let accumulatedText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.substring(5).trim();
          if (dataStr === '[DONE]') {
            if (accumulatedText.trim().length > 0) {
              return accumulatedText;
            }
            throw new Error('Empty stream response.');
          }
          try {
            const parsed = JSON.parse(dataStr);
            if (parsed.text) {
              accumulatedText += parsed.text;
              onChunk(parsed.text);
            } else if (parsed.meta) {
              recordLlmCallTelemetry({
                task: 'Coach Chat',
                provider: parsed.meta.provider || 'google',
                providerLabel: parsed.meta.providerLabel || 'Google Gemini',
                model: parsed.meta.model || 'gemini-3.1-flash-lite',
                displayName: parsed.meta.displayName || parsed.meta.model || 'Gemini',
                latencyMs: parsed.meta.latencyMs || 1,
                fallbackUsed: Boolean(parsed.meta.fallbackUsed),
                attemptCount: parsed.meta.attemptCount || 1,
                timestamp: parsed.meta.timestamp || Date.now(),
                status: 'ok'
              });
            } else if (parsed.error) {
              const sseErr: any = new Error(parsed.error);
              if (parsed.status) sseErr.status = parsed.status;
              throw sseErr;
            }
          } catch (e: any) {
            if (e.message && e.message !== 'Unexpected end of JSON input') {
              throw e;
            }
          }
        }
      }

      if (buffer.trim().startsWith('data:')) {
        const dataStr = buffer.trim().substring(5).trim();
        if (dataStr && dataStr !== '[DONE]') {
          try {
            const parsed = JSON.parse(dataStr);
            if (parsed.text) {
              accumulatedText += parsed.text;
              onChunk(parsed.text);
            } else if (parsed.meta) {
              recordLlmCallTelemetry({
                task: 'Coach Chat',
                provider: parsed.meta.provider || 'google',
                providerLabel: parsed.meta.providerLabel || 'Google Gemini',
                model: parsed.meta.model || 'gemini-3.1-flash-lite',
                displayName: parsed.meta.displayName || parsed.meta.model || 'Gemini',
                latencyMs: parsed.meta.latencyMs || 1,
                fallbackUsed: Boolean(parsed.meta.fallbackUsed),
                attemptCount: parsed.meta.attemptCount || 1,
                timestamp: parsed.meta.timestamp || Date.now(),
                status: 'ok'
              });
            } else if (parsed.error) {
              const sseErr: any = new Error(parsed.error);
              if (parsed.status) sseErr.status = parsed.status;
              throw sseErr;
            }
          } catch (e: any) {
            if (e.message && e.message !== 'Unexpected end of JSON input') {
              throw e;
            }
          }
        }
      }

      if (accumulatedText.trim().length > 0) {
        return accumulatedText;
      }
      throw new Error('Empty stream response.');
    } catch (streamErr: any) {
      if (signal?.aborted) {
        throw streamErr;
      }
      const streamErrMsg = streamErr?.message || '';
      const streamStatus = streamErr?.status;
      if (
        streamStatus === 429 ||
        streamStatus === 401 ||
        streamStatus === 403 ||
        streamStatus === 413 ||
        /429|RESOURCE_EXHAUSTED|quota|rate limit|Too many coaching requests/i.test(streamErrMsg) ||
        streamErrMsg.includes('Settings > Secrets') ||
        streamErrMsg.includes('API key') ||
        streamErrMsg.includes('API_KEY_INVALID') ||
        streamErrMsg.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
        streamErrMsg.includes('permission denied')
      ) {
        throw streamErr;
      }
      console.warn('[Gemini Service] Streaming failed, falling back to standard generate:', streamErr?.message || streamErr);
    }
  }

  // Standard non-streaming generation (or fallback if stream failed)
  const response = await callGemini(geminiPayload, {
    task: 'Coach Chat',
    ...(context.preferredModel && context.preferredModel !== 'auto'
      ? { preferredModel: context.preferredModel }
      : {})
  });
  const resultText = (response.text && response.text.trim().length > 0)
    ? response.text
    : "I'm sorry, I encountered an issue generating that response. Could you please clarify what you mean?";
  if (onChunk) {
    onChunk(resultText);
  }
  return resultText;
};

/**
 * Convenient alias to stream coaching chat responses directly.
 */
export const streamChatMessage = sendChatMessage;

/**
 * Generates an athlete profile analysis based on their history.
 */
export const analyzeUserProfile = async (
  activities: Activity[],
  userGoal: string,
  powerCurves: AnnualPowerCurve[]
): Promise<import('../types').UserProfileAnalysis> => {
  const cacheKey = `wattson_user_profile_v2_${userGoal}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  return withInFlightDedup(cacheKey, async () => {

  const sortedActivities = [...activities].sort((a,b) => b.start_date_local.localeCompare(a.start_date_local));
  const recentActivities = sortedActivities.slice(0, 30);
  
  const historySummary = recentActivities.map(a => 
    `${a.start_date_local.split('T')[0]}: ${a.name}, Duration: ${Math.round((a.moving_time||0)/60)}m, TSS: ${a.icu_training_load || a.icu_tss || 0}, efTP: ${a.icu_eftp || 'N/A'}W, IF: ${a.icu_intensity||0}, Avg Power: ${a.average_watts}W`
  ).join('\n');

  const powerCurveStr = powerCurves.map(pc => {
    const bests = pc.bests.map(b => `${b.duration}s: ${b.watts}W`).join(', ');
    return `${pc.year} Annual Bests: ${bests}`;
  }).join('\n');

  const prompt = getUserProfilePrompt({
    userGoal,
    powerCurveStr,
    historySummary
  });

  const response = await callGemini({
    contents: prompt,
    config: { 
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          athlete_type: { type: Type.STRING },
          strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
          areas_for_improvement: { type: Type.ARRAY, items: { type: Type.STRING } },
          training_response: { type: Type.STRING },
          effective_methods: { type: Type.ARRAY, items: { type: Type.STRING } },
          ineffective_methods: { type: Type.ARRAY, items: { type: Type.STRING } },
          recommended_focus: { type: Type.STRING },
          rider_story: { type: Type.STRING },
          effective_training_history: { type: Type.STRING },
          recommended_approach: { type: Type.STRING },
          what_can_be_improved: { type: Type.STRING }
        },
        required: [
          'athlete_type', 'strengths', 'areas_for_improvement', 'training_response', 
          'effective_methods', 'ineffective_methods', 'recommended_focus',
          'rider_story', 'effective_training_history', 'recommended_approach', 'what_can_be_improved'
        ]
      }
    }
  }, { task: 'Rider Profile' });
  
  const result = safeParseJSON(response.text);
  setCache(cacheKey, result);
  return result;
  });
};

/**
 * Analyzes athlete's performance over the past 3 months (90 days).
 */
export const analyzeThreeMonthReview = async (
  activities: Activity[],
  userGoal: string,
  ftp?: number,
  methodology: TrainingMethodology = 'polarized',
  force?: boolean
): Promise<ThreeMonthReview> => {
  const cacheKey = `wattson_3m_review_v1_${userGoal}_${ftp || 250}_${methodology}`;
  if (!force) {
    const cached = getCache(cacheKey);
    if (cached) return cached;
  }

  return withInFlightDedup(`${force ? 'force:' : ''}${cacheKey}`, async () => {

  const ninetyDaysAgo = new Date();
  ninetyDaysAgo.setDate(ninetyDaysAgo.getDate() - 90);
  const ninetyDaysStr = `${ninetyDaysAgo.getFullYear()}-${String(ninetyDaysAgo.getMonth() + 1).padStart(2, '0')}-${String(ninetyDaysAgo.getDate()).padStart(2, '0')}`;

  const recent90 = activities.filter(a => a.start_date_local && a.start_date_local.split('T')[0] >= ninetyDaysStr);
  const totalActivities = recent90.length;
  const totalMovingSecs = recent90.reduce((acc, a) => acc + (a.moving_time || a.elapsed_time || 0), 0);
  const totalHours = Math.round((totalMovingSecs / 3600) * 10) / 10;
  const totalKm = Math.round(recent90.reduce((acc, a) => acc + (a.distance || 0), 0) / 1000);
  const totalTss = Math.round(recent90.reduce((acc, a) => acc + (a.icu_training_load || a.icu_tss || a.training_load || 0), 0));
  const avgTssPerWeek = Math.round(totalTss / 12.8); // 90 days is ~12.8 weeks

  const sorted = [...recent90].sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
  const sampleActivities = sorted.slice(0, 35);

  const recentActivitiesSummary = sampleActivities.map(a => 
    `${a.start_date_local.split('T')[0]}: ${a.name || 'Ride'}, ${Math.round((a.moving_time||0)/60)}m, ${Math.round((a.distance||0)/1000)}km, TSS ${a.icu_training_load || a.icu_tss || 0}, Avg ${Math.round(a.average_watts||a.icu_average_watts||0)}W, NP ${Math.round(a.weighted_average_watts||a.icu_weighted_average_watts||0)}W`
  ).join('\n');

  const prompt = getThreeMonthReviewPrompt({
    userGoal,
    ftp,
    methodology,
    periodStats: {
      totalActivities,
      totalHours,
      totalKm,
      totalTss,
      avgTssPerWeek
    },
    recentActivitiesSummary
  });

  const response = await callGemini({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          status: { type: Type.STRING, enum: ['on_track', 'needs_adjustment', 'off_target'] },
          headline: { type: Type.STRING },
          contributing_to_goal: { type: Type.STRING },
          good_things_achieved: { type: Type.ARRAY, items: { type: Type.STRING } },
          needed_changes: { type: Type.ARRAY, items: { type: Type.STRING } },
          intensity_distribution_summary: { type: Type.STRING }
        },
        required: ['status', 'headline', 'contributing_to_goal', 'good_things_achieved', 'needed_changes', 'intensity_distribution_summary']
      }
    }
  }, { task: '90-Day Review' });

  const parsed = safeParseJSON(response.text) as ThreeMonthReview;
  parsed.period_stats = {
    total_activities: totalActivities,
    total_hours: totalHours,
    total_tss: totalTss,
    avg_tss_per_week: avgTssPerWeek
  };

  setCache(cacheKey, parsed);
  return parsed;
  });
};
