import { auth } from './firebase';

export interface TelegramBotInfo {
  id: number;
  username: string;
  firstName: string;
}

export interface TelegramLinkMetadata {
  chatId: string;
  username?: string;
  firstName?: string;
  linkedAt: string;
}

export interface TelegramStatusSnapshot {
  configured: boolean;
  bot: TelegramBotInfo | null;
  botError: string | null;
  mode: 'idle' | 'polling' | 'webhook';
  webhookUrl: string | null;
  webhookPendingUpdates?: number | null;
  webhookLastError?: string | null;
  webhookLastErrorAt?: number | null;
  pollingActive: boolean;
  pollingSupported?: boolean;
  webhookSecretConfigured?: boolean;
  kvConfigured?: boolean;
  lastPollError: string | null;
  lastUpdateAt: number | null;
  linked: boolean;
  link: TelegramLinkMetadata | null;
  pendingPairing: {
    code: string;
    expiresAt: number;
    deepLink: string | null;
  } | null;
  contextUpdatedAt: number | null;
  contextPlanPreview?: string | null;
  queuedMessageCount: number;
}

export interface TelegramCoachingContextPayload {
  goal?: string;
  ftp?: number;
  readiness?: number;
  recentLoad?: number;
  ctl?: number | null;
  atl?: number | null;
  form?: number | null;
  trainingMode?: 'cycling' | 'triathlon' | 'running';
  methodology?: 'polarized' | 'pyramidal' | 'norwegian';
  supplementaryDisciplines?: string[];
  dayLabel?: string;
  todayIso?: string;
  tomorrowDateStr?: string;
  yesterdayDateStr?: string;
  timezone?: string;
  todayActivitiesSummary?: string;
  todayPlannedSummary?: string;
  upcomingPlanSummary?: string;
  activePlanDirectivesSummary?: string;
  yesterdaySummary?: string;
  recentActivitiesSummary?: string;
  powerCurveSummary?: string;
  preferredModel?: string;
  recentMessages?: {
    id?: string;
    role: 'user' | 'model';
    text: string;
    timestamp?: number;
    source?: 'web' | 'telegram';
  }[];
}

export interface TelegramSyncedMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: number;
  source: 'telegram';
}

export interface TelegramPendingAction {
  id: string;
  type: 'update_plan' | 'add_workout' | 'clear_chat';
  payload: string;
  timestamp: number;
}

export interface TelegramRideFeedbackPayload {
  activityId: string;
  name: string;
  dateStr: string;
  durationText?: string;
  distanceKm?: number;
  avgWatts?: number;
  npWatts?: number;
  avgHr?: number;
  tss?: number;
  summary: string;
  goalContribution?: string;
  oneThingToImprove?: string;
}

export interface TelegramSyncResponse {
  linked: boolean;
  link: TelegramLinkMetadata | null;
  messages: TelegramSyncedMessage[];
  actions: TelegramPendingAction[];
  planNotified?: boolean;
  rideFeedbackNotified?: boolean;
}

const APP_ID = 'c1b22b2d-9717-465e-bcf5-f44e5221095e';

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-wattson-client': 'app',
    'x-wattson-app-id': APP_ID
  };
  const user = auth.currentUser;
  if (user) {
    const token = await user.getIdToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }
  return headers;
}

async function telegramRequest<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const headers = await buildAuthHeaders();
  const response = await fetch(path, {
    method,
    headers,
    cache: 'no-store',
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  });
  let data: any = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    throw new Error(data?.error || `Telegram API request failed (${response.status})`);
  }
  return data as T;
}

export async function fetchTelegramStatus(): Promise<TelegramStatusSnapshot> {
  return telegramRequest<TelegramStatusSnapshot>(`/api/telegram/status?t=${Date.now()}`, 'GET');
}

export async function requestTelegramPairingCode(): Promise<{
  code: string;
  expiresAt: number;
  deepLink: string | null;
  bot: TelegramBotInfo | null;
}> {
  return telegramRequest('/api/telegram/pair', 'POST', {});
}

export async function hydrateTelegramBridge(
  link: TelegramLinkMetadata | null,
  context: TelegramCoachingContextPayload
): Promise<TelegramStatusSnapshot> {
  return telegramRequest('/api/telegram/hydrate', 'POST', { link, context });
}

export async function syncTelegramBridge(params: {
  context?: TelegramCoachingContextPayload;
  ackMessageIds?: string[];
  ackActionIds?: string[];
  clearChat?: boolean;
  notifyPlanUpdate?: boolean;
  planChangeSummary?: string;
  rideFeedback?: TelegramRideFeedbackPayload;
}): Promise<TelegramSyncResponse> {
  return telegramRequest('/api/telegram/sync', 'POST', params);
}

export async function unlinkTelegramAccount(): Promise<void> {
  await telegramRequest('/api/telegram/unlink', 'POST', {});
}

export async function sendTelegramTestMessage(): Promise<void> {
  await telegramRequest('/api/telegram/test', 'POST', {});
}

export async function setTelegramTransportMode(
  mode: 'polling' | 'webhook' | 'off',
  webhookUrl?: string
): Promise<TelegramStatusSnapshot> {
  return telegramRequest('/api/telegram/mode', 'POST', { mode, webhookUrl });
}
