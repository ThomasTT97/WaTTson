import crypto from 'crypto';
import { executeLlmGenerate } from './llmFallback';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const PAIRING_TTL_MS = 10 * 60 * 1000;
const MAX_PROCESSED_UPDATES = 500;
const MAX_QUEUED_MESSAGES_PER_USER = 60;
const MAX_CONTEXT_MESSAGES = 14;
const BOT_INFO_CACHE_MS = 5 * 60 * 1000;

export type TelegramTransportMode = 'idle' | 'polling' | 'webhook';

export interface TelegramLinkRecord {
  uid: string;
  chatId: string;
  username?: string;
  firstName?: string;
  linkedAt: string;
}

export interface TelegramChatTurn {
  id?: string;
  role: 'user' | 'model';
  text: string;
  timestamp?: number;
  source?: 'web' | 'telegram';
}

export interface TelegramCoachingContext {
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
  recentMessages?: TelegramChatTurn[];
  updatedAt: number;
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

export interface TelegramBotInfo {
  id: number;
  username: string;
  firstName: string;
}

export interface TelegramStatusResponse {
  configured: boolean;
  bot: TelegramBotInfo | null;
  botError: string | null;
  mode: TelegramTransportMode;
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
  link: Omit<TelegramLinkRecord, 'uid'> | null;
  pendingPairing: {
    code: string;
    expiresAt: number;
    deepLink: string | null;
  } | null;
  contextUpdatedAt: number | null;
  contextPlanPreview?: string | null;
  queuedMessageCount: number;
}

// Ephemeral in-memory webhook secret fallback when TELEGRAM_WEBHOOK_SECRET is not set
const runtimeWebhookSecret = crypto.randomBytes(32).toString('hex');

const linksByUid = new Map<string, TelegramLinkRecord>();
const uidByChatId = new Map<string, string>();
const pendingPairingsByCode = new Map<string, { uid: string; code: string; expiresAt: number }>();
const pendingCodeByUid = new Map<string, string>();
const contextsByUid = new Map<string, TelegramCoachingContext>();
const queuedMessagesByUid = new Map<string, TelegramSyncedMessage[]>();
const queuedActionsByUid = new Map<string, TelegramPendingAction[]>();
const conversationBuffersByUid = new Map<string, TelegramChatTurn[]>();
const lastClearedAtByUid = new Map<string, number>();
const notifiedRideIdsByUid = new Map<string, Set<string>>();
const processedUpdateIds = new Set<number>();

let botInfoCache: { info: TelegramBotInfo; fetchedAt: number } | null = null;
let transportMode: TelegramTransportMode = 'idle';
let pollingActive = false;
let pollingAbortController: AbortController | null = null;
let pollingOffset = 0;
let lastPollError: string | null = null;
let lastUpdateAt: number | null = null;
let registeredWebhookUrl: string | null = null;

function readEnvKey(env: Record<string, string | undefined>, targetKey: string): string | null {
  const direct = env[targetKey] ?? process.env[targetKey];
  if (typeof direct === 'string' && direct.trim().length > 0) {
    return direct.trim();
  }
  const normalized = targetKey.toLowerCase();
  for (const source of [env, process.env]) {
    if (!source || typeof source !== 'object') continue;
    for (const key of Object.keys(source)) {
      if (key.trim().toLowerCase() === normalized) {
        const val = source[key];
        if (typeof val === 'string' && val.trim().length > 0) {
          return val.trim();
        }
      }
    }
  }
  return null;
}

function getBotToken(env: Record<string, string | undefined>): string | null {
  return readEnvKey(env, 'TELEGRAM_BOT_TOKEN');
}

export function getWebhookSecret(env: Record<string, string | undefined>): string {
  return readEnvKey(env, 'TELEGRAM_WEBHOOK_SECRET') || runtimeWebhookSecret;
}

export function verifyWebhookSecretHeader(
  headerValue: string | string[] | undefined,
  env: Record<string, string | undefined>
): boolean {
  if (typeof headerValue !== 'string' || headerValue.length === 0) {
    return false;
  }
  const expected = getWebhookSecret(env);
  const actualBuf = Buffer.from(headerValue, 'utf-8');
  const expectedBuf = Buffer.from(expected, 'utf-8');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function generatePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

function pruneExpiredPairings(): void {
  const now = Date.now();
  for (const [code, entry] of pendingPairingsByCode.entries()) {
    if (entry.expiresAt <= now) {
      pendingPairingsByCode.delete(code);
      if (pendingCodeByUid.get(entry.uid) === code) {
        pendingCodeByUid.delete(entry.uid);
      }
    }
  }
}

function markUpdateProcessed(updateId: number): boolean {
  if (processedUpdateIds.has(updateId)) {
    return false;
  }
  processedUpdateIds.add(updateId);
  if (processedUpdateIds.size > MAX_PROCESSED_UPDATES) {
    const first = processedUpdateIds.values().next().value;
    if (typeof first === 'number') {
      processedUpdateIds.delete(first);
    }
  }
  return true;
}

async function callTelegramApi<T = any>(
  token: string,
  method: string,
  body?: Record<string, any>,
  timeoutMs = 15000,
  signal?: AbortSignal
): Promise<T> {
  const url = `${TELEGRAM_API_BASE}/bot${token}/${method}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new Error('Request aborted');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const data = (await response.json()) as any;
    if (!response.ok || !data?.ok) {
      const desc = data?.description || `Telegram API HTTP ${response.status}`;
      const err: any = new Error(desc);
      err.status = response.status;
      throw err;
    }
    return data.result as T;
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function getTelegramBotInfo(
  env: Record<string, string | undefined>,
  forceRefresh = false
): Promise<{ info: TelegramBotInfo | null; error: string | null }> {
  const token = getBotToken(env);
  if (!token) {
    return { info: null, error: null };
  }
  if (!forceRefresh && botInfoCache && Date.now() - botInfoCache.fetchedAt < BOT_INFO_CACHE_MS) {
    return { info: botInfoCache.info, error: null };
  }
  try {
    const me = await callTelegramApi<any>(token, 'getMe', undefined, 8000);
    const info: TelegramBotInfo = {
      id: me.id,
      username: me.username || '',
      firstName: me.first_name || 'waTTson'
    };
    botInfoCache = { info, fetchedAt: Date.now() };
    return { info, error: null };
  } catch (err: any) {
    return { info: null, error: err?.message || 'Could not reach Telegram Bot API.' };
  }
}

function splitTelegramText(text: string, maxLen = 3900): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxLen) {
    let splitAt = remaining.lastIndexOf('\n', maxLen);
    if (splitAt < maxLen * 0.5) {
      splitAt = remaining.lastIndexOf(' ', maxLen);
    }
    if (splitAt < maxLen * 0.4) {
      splitAt = maxLen;
    }
    chunks.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining.length > 0) chunks.push(remaining);
  return chunks;
}

function formatForTelegramPlain(markdown: string): string {
  return markdown
    .replace(/\[(?:UPDATE_PLAN|ADD_WORKOUT):[^\]]*\]/gi, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function sendTelegramChatMessage(
  env: Record<string, string | undefined>,
  chatId: string,
  text: string
): Promise<void> {
  const token = getBotToken(env);
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is not configured on the server.');
  }
  const cleanText = text.trim() || 'waTTson received your message.';
  const chunks = splitTelegramText(cleanText);
  for (const chunk of chunks) {
    await callTelegramApi(token, 'sendMessage', {
      chat_id: chatId,
      text: chunk,
      disable_web_page_preview: true
    });
  }
}

async function sendTypingAction(token: string, chatId: string): Promise<void> {
  try {
    await callTelegramApi(token, 'sendChatAction', {
      chat_id: chatId,
      action: 'typing'
    }, 5000);
  } catch {
    // Non-critical indicator
  }
}

function sanitizeString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function sanitizeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function sanitizeCoachingContext(raw: any): TelegramCoachingContext {
  const safe: TelegramCoachingContext = {
    updatedAt: Date.now()
  };
  if (!raw || typeof raw !== 'object') return safe;

  safe.goal = sanitizeString(raw.goal, 500);
  safe.ftp = sanitizeNumber(raw.ftp);
  safe.readiness = sanitizeNumber(raw.readiness);
  safe.recentLoad = sanitizeNumber(raw.recentLoad);
  safe.ctl = sanitizeNumber(raw.ctl) ?? null;
  safe.atl = sanitizeNumber(raw.atl) ?? null;
  safe.form = sanitizeNumber(raw.form) ?? null;

  if (raw.trainingMode === 'cycling' || raw.trainingMode === 'triathlon' || raw.trainingMode === 'running') {
    safe.trainingMode = raw.trainingMode;
  }
  if (raw.methodology === 'polarized' || raw.methodology === 'pyramidal' || raw.methodology === 'norwegian') {
    safe.methodology = raw.methodology;
  }
  if (Array.isArray(raw.supplementaryDisciplines)) {
    const allowed = new Set(['strength', 'running', 'swimming', 'cycling', 'mobility']);
    safe.supplementaryDisciplines = raw.supplementaryDisciplines
      .filter((d: any): d is string => typeof d === 'string' && allowed.has(d))
      .slice(0, 5);
  }

  safe.dayLabel = sanitizeString(raw.dayLabel, 80);
  safe.todayIso = sanitizeString(raw.todayIso, 20);
  safe.tomorrowDateStr = sanitizeString(raw.tomorrowDateStr, 20);
  safe.yesterdayDateStr = sanitizeString(raw.yesterdayDateStr, 20);
  safe.timezone = sanitizeString(raw.timezone, 64);
  safe.todayActivitiesSummary = sanitizeString(raw.todayActivitiesSummary, 1600);
  safe.todayPlannedSummary = sanitizeString(raw.todayPlannedSummary, 2400);
  safe.upcomingPlanSummary = sanitizeString(raw.upcomingPlanSummary, 6000);
  safe.activePlanDirectivesSummary = sanitizeString(raw.activePlanDirectivesSummary, 2500);
  safe.yesterdaySummary = sanitizeString(raw.yesterdaySummary, 1500);
  safe.recentActivitiesSummary = sanitizeString(raw.recentActivitiesSummary, 4000);
  safe.powerCurveSummary = sanitizeString(raw.powerCurveSummary, 2000);
  safe.preferredModel = sanitizeString(raw.preferredModel, 80);

  if (Array.isArray(raw.recentMessages)) {
    safe.recentMessages = raw.recentMessages
      .filter(
        (m: any) =>
          m &&
          (m.role === 'user' || m.role === 'model') &&
          typeof m.text === 'string' &&
          m.text.trim().length > 0
      )
      .slice(-MAX_CONTEXT_MESSAGES * 2)
      .map((m: any) => ({
        id: sanitizeString(m.id, 128),
        role: m.role as 'user' | 'model',
        text: m.text.trim().slice(0, 1200),
        timestamp: typeof m.timestamp === 'number' ? m.timestamp : undefined,
        source: m.source === 'telegram' ? 'telegram' : 'web'
      }));
  }

  return safe;
}

export function createPairingForUser(uid: string): { code: string; expiresAt: number } {
  pruneExpiredPairings();
  const prevCode = pendingCodeByUid.get(uid);
  if (prevCode) {
    pendingPairingsByCode.delete(prevCode);
  }
  let code = generatePairingCode();
  while (pendingPairingsByCode.has(code)) {
    code = generatePairingCode();
  }
  const expiresAt = Date.now() + PAIRING_TTL_MS;
  pendingPairingsByCode.set(code, { uid, code, expiresAt });
  pendingCodeByUid.set(uid, code);
  return { code, expiresAt };
}

export function hydrateUserLink(
  uid: string,
  link: { chatId: string; username?: string; firstName?: string; linkedAt?: string },
  forceRelink = false
): TelegramLinkRecord | null {
  if (!/^[0-9\-]{1,32}$/.test(link.chatId)) {
    return null;
  }
  const prevOwner = uidByChatId.get(link.chatId);
  if (prevOwner && prevOwner !== uid) {
    if (!forceRelink) {
      return null;
    }
    linksByUid.delete(prevOwner);
  }
  const existing = linksByUid.get(uid);
  if (existing && existing.chatId !== link.chatId) {
    uidByChatId.delete(existing.chatId);
  }
  const record: TelegramLinkRecord = {
    uid,
    chatId: link.chatId,
    username: sanitizeString(link.username, 64),
    firstName: sanitizeString(link.firstName, 64),
    linkedAt: sanitizeString(link.linkedAt, 64) || new Date().toISOString()
  };
  linksByUid.set(uid, record);
  uidByChatId.set(record.chatId, uid);
  return record;
}

export function unlinkUser(uid: string): boolean {
  const existing = linksByUid.get(uid);
  if (!existing) return false;
  linksByUid.delete(uid);
  uidByChatId.delete(existing.chatId);
  conversationBuffersByUid.delete(uid);
  queuedMessagesByUid.delete(uid);
  queuedActionsByUid.delete(uid);
  lastClearedAtByUid.delete(uid);
  notifiedRideIdsByUid.delete(uid);
  const code = pendingCodeByUid.get(uid);
  if (code) {
    pendingPairingsByCode.delete(code);
    pendingCodeByUid.delete(uid);
  }
  return true;
}

function mergeConversationTurns(
  existing: TelegramChatTurn[],
  incoming: TelegramChatTurn[],
  lastClearedAt: number
): TelegramChatTurn[] {
  const maxTurns = MAX_CONTEXT_MESSAGES * 2;
  const combined: TelegramChatTurn[] = [];
  const seenIds = new Set<string>();

  const tryAdd = (turn: TelegramChatTurn) => {
    const cleanText = turn.text.trim();
    if (!cleanText) return;
    if (lastClearedAt > 0 && typeof turn.timestamp === 'number' && turn.timestamp <= lastClearedAt) {
      return;
    }
    if (turn.id && seenIds.has(turn.id)) {
      return;
    }
    const duplicateByContent = combined.some(other => {
      if (other.role !== turn.role) return false;
      if (other.text.trim() !== cleanText) return false;
      if (typeof other.timestamp === 'number' && typeof turn.timestamp === 'number') {
        return Math.abs(other.timestamp - turn.timestamp) < 15000;
      }
      return true;
    });
    if (duplicateByContent) return;

    if (turn.id) seenIds.add(turn.id);
    combined.push({
      id: turn.id,
      role: turn.role,
      text: cleanText,
      timestamp: turn.timestamp,
      source: turn.source
    });
  };

  for (const t of existing) tryAdd(t);
  for (const t of incoming) tryAdd(t);

  combined.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  return combined.slice(-maxTurns);
}

export function clearConversationForUser(uid: string): void {
  const now = Date.now();
  lastClearedAtByUid.set(uid, now);
  conversationBuffersByUid.set(uid, []);
  queuedMessagesByUid.set(uid, []);
}

function hasPlanContentChanged(
  prev: TelegramCoachingContext | undefined,
  next: TelegramCoachingContext
): boolean {
  const prevSig = `${prev?.todayPlannedSummary || ''}\n---\n${prev?.upcomingPlanSummary || ''}`.trim();
  const nextSig = `${next.todayPlannedSummary || ''}\n---\n${next.upcomingPlanSummary || ''}`.trim();
  if (!nextSig || nextSig === '---') return false;
  return prevSig !== nextSig;
}

export function updateUserContext(
  uid: string,
  rawContext: any
): { context: TelegramCoachingContext; planChanged: boolean } {
  const prev = contextsByUid.get(uid);
  const sanitized = sanitizeCoachingContext(rawContext);
  const planChanged = hasPlanContentChanged(prev, sanitized);
  contextsByUid.set(uid, sanitized);
  if (sanitized.recentMessages && sanitized.recentMessages.length > 0) {
    const existingBuf = conversationBuffersByUid.get(uid) || [];
    const lastClearedAt = lastClearedAtByUid.get(uid) || 0;
    const merged = mergeConversationTurns(existingBuf, sanitized.recentMessages, lastClearedAt);
    conversationBuffersByUid.set(uid, merged);
  }
  return { context: sanitized, planChanged };
}

export async function notifyTelegramPlanUpdate(
  env: Record<string, string | undefined>,
  uid: string,
  ctx: TelegramCoachingContext,
  planChangeSummary?: string
): Promise<boolean> {
  const link = linksByUid.get(uid);
  if (!link || !ctx.upcomingPlanSummary) return false;
  if (!getBotToken(env)) return false;

  const syncTime = formatContextSyncTime(ctx.updatedAt, ctx.timezone);
  const safeSummary = sanitizeString(planChangeSummary, 220);
  const messageText = [
    `Training plan updated (${syncTime})`,
    safeSummary ? `Change: ${safeSummary}` : '',
    '',
    ctx.upcomingPlanSummary
  ]
    .filter((line, idx) => idx === 2 || Boolean(line))
    .join('\n')
    .trim();

  await sendTelegramChatMessage(env, link.chatId, messageText);

  const nowTs = Date.now();
  const modelMsgId = `tg_plan_${nowTs}_${crypto.randomBytes(3).toString('hex')}`;
  const existingBuf = conversationBuffersByUid.get(uid) || [];
  const nextBuf = mergeConversationTurns(
    existingBuf,
    [{ id: modelMsgId, role: 'model', text: messageText, timestamp: nowTs, source: 'telegram' }],
    lastClearedAtByUid.get(uid) || 0
  );
  conversationBuffersByUid.set(uid, nextBuf);
  return true;
}

function sanitizeRideFeedback(raw: any): TelegramRideFeedbackPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const activityId = sanitizeString(raw.activityId, 128);
  const name = sanitizeString(raw.name, 160);
  const dateStr = sanitizeString(raw.dateStr, 20);
  const summary = sanitizeString(raw.summary, 1800);
  if (!activityId || !/^[a-zA-Z0-9._:-]+$/.test(activityId) || !name || !dateStr || !summary) {
    return null;
  }
  return {
    activityId,
    name,
    dateStr,
    durationText: sanitizeString(raw.durationText, 32),
    distanceKm: sanitizeNumber(raw.distanceKm),
    avgWatts: sanitizeNumber(raw.avgWatts),
    npWatts: sanitizeNumber(raw.npWatts),
    avgHr: sanitizeNumber(raw.avgHr),
    tss: sanitizeNumber(raw.tss),
    summary,
    goalContribution: sanitizeString(raw.goalContribution, 800),
    oneThingToImprove: sanitizeString(raw.oneThingToImprove, 600)
  };
}

function formatRideFeedbackMessage(fb: TelegramRideFeedbackPayload): string {
  const statsParts = [
    fb.durationText || '',
    typeof fb.distanceKm === 'number' && fb.distanceKm > 0 ? `${fb.distanceKm.toFixed(1)} km` : '',
    typeof fb.avgWatts === 'number' && fb.avgWatts > 0 ? `${Math.round(fb.avgWatts)}W avg` : '',
    typeof fb.npWatts === 'number' && fb.npWatts > 0 ? `${Math.round(fb.npWatts)}W NP` : '',
    typeof fb.avgHr === 'number' && fb.avgHr > 0 ? `${Math.round(fb.avgHr)} bpm` : '',
    typeof fb.tss === 'number' && fb.tss > 0 ? `${Math.round(fb.tss)} TSS` : ''
  ].filter(Boolean);

  const lines: string[] = [
    `New ride analyzed: ${fb.name} (${fb.dateStr})`,
    statsParts.length > 0 ? statsParts.join(' · ') : '',
    '',
    formatForTelegramPlain(fb.summary)
  ];

  if (fb.goalContribution) {
    lines.push('', `Goal impact: ${formatForTelegramPlain(fb.goalContribution)}`);
  }
  if (fb.oneThingToImprove) {
    lines.push('', `Next focus: ${formatForTelegramPlain(fb.oneThingToImprove)}`);
  }

  return lines
    .filter((line, idx) => line !== '' || (idx > 0 && lines[idx - 1] !== ''))
    .join('\n')
    .trim();
}

export async function notifyTelegramRideFeedback(
  env: Record<string, string | undefined>,
  uid: string,
  rawFeedback: any
): Promise<boolean> {
  const feedback = sanitizeRideFeedback(rawFeedback);
  if (!feedback) return false;
  const link = linksByUid.get(uid);
  if (!link || !getBotToken(env)) return false;

  let seen = notifiedRideIdsByUid.get(uid);
  if (!seen) {
    seen = new Set<string>();
    notifiedRideIdsByUid.set(uid, seen);
  }
  if (seen.has(feedback.activityId)) return false;

  const messageText = formatRideFeedbackMessage(feedback);
  await sendTelegramChatMessage(env, link.chatId, messageText);

  seen.add(feedback.activityId);
  if (seen.size > 100) {
    const oldest = seen.values().next().value;
    if (oldest) seen.delete(oldest);
  }

  const nowTs = Date.now();
  const modelMsgId = `tg_ride_${nowTs}_${crypto.randomBytes(3).toString('hex')}`;
  const existingBuf = conversationBuffersByUid.get(uid) || [];
  const nextBuf = mergeConversationTurns(
    existingBuf,
    [{ id: modelMsgId, role: 'model', text: messageText, timestamp: nowTs, source: 'telegram' }],
    lastClearedAtByUid.get(uid) || 0
  );
  conversationBuffersByUid.set(uid, nextBuf);
  return true;
}

export function drainQueuedUpdatesForUser(
  uid: string,
  ackMessageIds?: string[],
  ackActionIds?: string[]
): {
  messages: TelegramSyncedMessage[];
  actions: TelegramPendingAction[];
} {
  let messages = queuedMessagesByUid.get(uid) || [];
  let actions = queuedActionsByUid.get(uid) || [];

  if (Array.isArray(ackMessageIds) && ackMessageIds.length > 0) {
    const ackSet = new Set(ackMessageIds);
    messages = messages.filter(m => !ackSet.has(m.id));
    queuedMessagesByUid.set(uid, messages);
  }
  if (Array.isArray(ackActionIds) && ackActionIds.length > 0) {
    const ackSet = new Set(ackActionIds);
    actions = actions.filter(a => !ackSet.has(a.id));
    queuedActionsByUid.set(uid, actions);
  }

  return {
    messages: [...messages],
    actions: [...actions]
  };
}

function enqueueTelegramMessage(uid: string, msg: TelegramSyncedMessage): void {
  const list = queuedMessagesByUid.get(uid) || [];
  list.push(msg);
  if (list.length > MAX_QUEUED_MESSAGES_PER_USER) {
    list.splice(0, list.length - MAX_QUEUED_MESSAGES_PER_USER);
  }
  queuedMessagesByUid.set(uid, list);
}

function enqueuePendingAction(uid: string, action: TelegramPendingAction): void {
  const list = queuedActionsByUid.get(uid) || [];
  list.push(action);
  if (list.length > 20) {
    list.splice(0, list.length - 20);
  }
  queuedActionsByUid.set(uid, list);
}

export function getUserLink(uid: string): TelegramLinkRecord | null {
  return linksByUid.get(uid) || null;
}

export async function getTelegramStatusForUser(
  uid: string,
  env: Record<string, string | undefined>
): Promise<TelegramStatusResponse> {
  pruneExpiredPairings();
  const configured = Boolean(getBotToken(env));
  const { info, error } = configured
    ? await getTelegramBotInfo(env)
    : { info: null, error: null };

  // Inspect webhook state if configured and not actively polling
  let webhookUrl = registeredWebhookUrl;
  let webhookPendingUpdates: number | null = null;
  let webhookLastError: string | null = null;
  let webhookLastErrorAt: number | null = null;
  if (configured && !pollingActive && transportMode !== 'polling') {
    const token = getBotToken(env)!;
    try {
      const wh = await callTelegramApi<any>(token, 'getWebhookInfo', undefined, 6000);
      if (wh?.url && typeof wh.url === 'string' && wh.url.length > 0) {
        webhookUrl = wh.url;
        registeredWebhookUrl = wh.url;
        transportMode = 'webhook';
        webhookPendingUpdates = typeof wh.pending_update_count === 'number' ? wh.pending_update_count : 0;
        webhookLastError = typeof wh.last_error_message === 'string' && wh.last_error_message.trim()
          ? wh.last_error_message.trim()
          : null;
        webhookLastErrorAt = typeof wh.last_error_date === 'number' ? wh.last_error_date * 1000 : null;
      } else if (transportMode === 'webhook') {
        webhookUrl = null;
        registeredWebhookUrl = null;
        transportMode = 'idle';
      } else if (typeof wh?.pending_update_count === 'number') {
        webhookPendingUpdates = wh.pending_update_count;
      }
    } catch {
      // Keep last known value
    }
  }

  const link = linksByUid.get(uid) || null;
  const code = pendingCodeByUid.get(uid);
  const pairing = code ? pendingPairingsByCode.get(code) || null : null;
  const ctx = contextsByUid.get(uid);
  const queued = queuedMessagesByUid.get(uid) || [];

  return {
    configured,
    bot: info,
    botError: error,
    mode: pollingActive ? 'polling' : webhookUrl ? 'webhook' : 'idle',
    webhookUrl: pollingActive ? null : webhookUrl,
    webhookPendingUpdates,
    webhookLastError,
    webhookLastErrorAt,
    pollingActive,
    pollingSupported: true,
    webhookSecretConfigured: Boolean(readEnvKey(env, 'TELEGRAM_WEBHOOK_SECRET')),
    kvConfigured: true,
    lastPollError,
    lastUpdateAt,
    linked: Boolean(link),
    link: link
      ? {
          chatId: link.chatId,
          username: link.username,
          firstName: link.firstName,
          linkedAt: link.linkedAt
        }
      : null,
    pendingPairing: pairing
      ? {
          code: pairing.code,
          expiresAt: pairing.expiresAt,
          deepLink: info?.username ? `https://t.me/${info.username}?start=${pairing.code}` : null
        }
      : null,
    contextUpdatedAt: ctx?.updatedAt || null,
    contextPlanPreview: ctx?.upcomingPlanSummary ? ctx.upcomingPlanSummary.slice(0, 2000) : null,
    queuedMessageCount: queued.length
  };
}

function formatContextSyncTime(updatedAt?: number, timezone?: string): string {
  if (!updatedAt || !Number.isFinite(updatedAt)) return 'Unknown';
  try {
    return new Date(updatedAt).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {})
    });
  } catch {
    return new Date(updatedAt).toISOString();
  }
}

function buildTodaySummary(ctx: TelegramCoachingContext | undefined): string {
  if (!ctx) {
    return 'I do not have your latest training snapshot yet. Open the waTTson web app once to sync your data, then ask again!';
  }
  const lines: string[] = [];
  lines.push(`Today (${ctx.dayLabel || ctx.todayIso || 'Current day'})`);
  if (ctx.updatedAt) {
    lines.push(`Synced: ${formatContextSyncTime(ctx.updatedAt, ctx.timezone)}`);
  }
  if (ctx.readiness !== undefined || ctx.recentLoad !== undefined || ctx.ftp !== undefined) {
    const metrics = [
      ctx.ftp ? `FTP ${ctx.ftp}W` : '',
      ctx.readiness !== undefined ? `Readiness ${ctx.readiness > 10 ? Math.round(ctx.readiness / 10) : Math.round(ctx.readiness)}/10` : '',
      ctx.recentLoad !== undefined ? `7d Load ${Math.round(ctx.recentLoad)} TSS` : '',
      ctx.form !== null && ctx.form !== undefined ? `Form ${ctx.form > 0 ? `+${Math.round(ctx.form)}` : Math.round(ctx.form)}` : ''
    ].filter(Boolean);
    if (metrics.length > 0) lines.push(metrics.join(' · '));
  }
  if (ctx.todayActivitiesSummary) {
    lines.push(`\nCompleted:\n${ctx.todayActivitiesSummary}`);
  }
  if (ctx.todayPlannedSummary) {
    lines.push(`\nPlanned:\n${ctx.todayPlannedSummary}`);
  }
  return lines.join('\n');
}

function buildWeekSummary(ctx: TelegramCoachingContext | undefined): string {
  if (!ctx || !ctx.upcomingPlanSummary) {
    return 'No upcoming weekly plan synced yet. Open waTTson in your browser to generate or sync your weekly plan.';
  }
  const syncLine = ctx.updatedAt ? ` (Synced ${formatContextSyncTime(ctx.updatedAt, ctx.timezone)})` : '';
  return `Upcoming Training Plan${syncLine}\n\n${ctx.upcomingPlanSummary}`;
}

function buildTelegramSystemPrompt(ctx: TelegramCoachingContext | undefined): string {
  const now = new Date();
  const todayIso = ctx?.todayIso || now.toISOString().split('T')[0];
  const dayLabel = ctx?.dayLabel || now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const mode = (ctx?.trainingMode || 'cycling').toUpperCase();
  const methodology = (ctx?.methodology || 'polarized').toUpperCase();
  const supp = ctx?.supplementaryDisciplines?.length ? ctx.supplementaryDisciplines.join(', ') : 'None';
  const syncStamp = formatContextSyncTime(ctx?.updatedAt, ctx?.timezone);

  return `You are waTTson, an elite, direct, scientifically grounded endurance & cycling coach chatting with the athlete via Telegram.

CURRENT DATE: ${dayLabel} (ISO: ${todayIso})${ctx?.tomorrowDateStr ? ` | Tomorrow: ${ctx.tomorrowDateStr}` : ''}${ctx?.yesterdayDateStr ? ` | Yesterday: ${ctx.yesterdayDateStr}` : ''}${ctx?.timezone ? ` | TZ: ${ctx.timezone}` : ''}.
LIVE APP SNAPSHOT SYNCED AT: ${syncStamp}.

ATHLETE PROFILE:
- Goal: "${ctx?.goal || 'Improve cycling performance'}"
- Primary Sport: ${mode} | Methodology: ${methodology} | Enabled Cross-Training: ${supp}
- FTP: ${ctx?.ftp ? `${ctx.ftp}W` : 'Unknown'} | Readiness: ${ctx?.readiness !== undefined ? `${ctx?.readiness > 10 ? Math.round(ctx.readiness / 10) : Math.round(ctx.readiness)}/10` : 'N/A'} | 7d Load: ${ctx?.recentLoad !== undefined ? `${Math.round(ctx.recentLoad)} TSS` : 'N/A'}
- CTL: ${ctx?.ctl ?? 'N/A'} | ATL: ${ctx?.atl ?? 'N/A'} | Form (TSB): ${ctx?.form ?? 'N/A'}

TODAY'S COMPLETED SESSIONS (LIVE AUTHORITATIVE DATA):
${ctx?.todayActivitiesSummary || '0 activities logged today.'}

TODAY'S PLANNED SESSION (LIVE AUTHORITATIVE DATA):
${ctx?.todayPlannedSummary || 'No specific workout scheduled today.'}

UPCOMING TRAINING PLAN (LIVE AUTHORITATIVE SCHEDULE FROM WATTson APP — ALWAYS TRUST THIS OVER CHAT HISTORY OR DIRECTIVES):
${ctx?.upcomingPlanSummary || 'No weekly plan synced yet.'}
${ctx?.activePlanDirectivesSummary ? `\nRECENT SCHEDULE REQUEST NOTES (for background only — UPCOMING TRAINING PLAN above already reflects all applied edits, replacements, and removals and ALWAYS wins if anything conflicts):\n${ctx.activePlanDirectivesSummary}` : ''}

YESTERDAY:
${ctx?.yesterdaySummary || 'No session logged yesterday.'}

RECENT TRAINING HISTORY:
${ctx?.recentActivitiesSummary || 'Open the waTTson web app to sync recent rides.'}

POWER CURVE / RECORDS:
${ctx?.powerCurveSummary || 'Not synced yet.'}

TELEGRAM CHAT RULES:
- AUTHORITATIVE PLAN RULE: When the athlete asks for their latest/current training plan, schedule, or upcoming workouts (e.g., "check laatste versie", "wat is mijn schema", "/week"), ALWAYS read strictly from TODAY'S COMPLETED SESSIONS, TODAY'S PLANNED SESSION, and UPCOMING TRAINING PLAN above. NEVER copy, repeat, or rely on older schedules mentioned in previous conversation messages if they differ from the live UPCOMING TRAINING PLAN above.
- Keep responses punchy, crisp, and Telegram-friendly (plain text or simple bullets with "•", NO markdown headings like ###, NO bold asterisks).
- Aim for 30-80 words unless the user asks for full detail (or when listing the full weekly schedule).
- Lead immediately with the exact numbers and coaching takeaway.
- Support Dutch (Nederlands) natively: reply in Dutch if the athlete writes in Dutch.
- If the athlete asks (in English OR Dutch) to change, cancel, skip, remove, reschedule, or turn a workout for today or an upcoming day into a rest day or another workout, confirm the change concisely AND ALWAYS append this exact hidden tag at the very end using the exact YYYY-MM-DD date from the schedule above:
  • For a rest day (rustdag): [UPDATE_PLAN: Make YYYY-MM-DD a Rest Day]
  • For a workout change: [UPDATE_PLAN: Schedule <duration> <workout type> on YYYY-MM-DD]
- If the athlete logs a completed gym session with both muscles trained and duration, append: [ADD_WORKOUT: date: YYYY-MM-DD, durationMins: N, name: "Gym Workout (Muscles)", muscles: "Muscles"]. If missing muscles or duration, ask before appending.
- Never fabricate ride data that is not present in the context above.`;
}

function extractHiddenTags(rawText: string): {
  cleanText: string;
  actions: Omit<TelegramPendingAction, 'id' | 'timestamp'>[];
} {
  const actions: Omit<TelegramPendingAction, 'id' | 'timestamp'>[] = [];
  let clean = rawText;

  const addMatch = clean.match(/\[ADD_WORKOUT:\s*([^\]]+)\]/i);
  if (addMatch?.[1]) {
    actions.push({ type: 'add_workout', payload: addMatch[1].trim() });
    clean = clean.replace(/\[ADD_WORKOUT:\s*[^\]]+\]/gi, '');
  }

  const updateMatch = clean.match(/\[UPDATE_PLAN:\s*([^\]]+)\]/i);
  if (updateMatch?.[1] && !addMatch) {
    actions.push({ type: 'update_plan', payload: updateMatch[1].trim() });
  }
  clean = clean.replace(/\[UPDATE_PLAN:\s*[^\]]+\]/gi, '');

  return {
    cleanText: formatForTelegramPlain(clean),
    actions
  };
}

export async function processTelegramUpdate(
  update: any,
  env: Record<string, string | undefined>
): Promise<void> {
  if (!update || typeof update !== 'object') return;
  const updateId = typeof update.update_id === 'number' ? update.update_id : null;
  if (updateId !== null && !markUpdateProcessed(updateId)) {
    return;
  }

  const msg = update.message;
  if (!msg || typeof msg !== 'object') return;
  if (!msg.chat || msg.chat.type !== 'private') return; // Private 1:1 chats only

  const token = getBotToken(env);
  if (!token) return;

  const chatId = String(msg.chat.id);
  const rawText = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (!rawText) return;

  lastUpdateAt = Date.now();
  const username = sanitizeString(msg.from?.username, 64);
  const firstName = sanitizeString(msg.from?.first_name, 64);

  // Handle /start [CODE]
  if (rawText.startsWith('/start')) {
    const parts = rawText.split(/\s+/);
    const code = parts[1]?.trim().toUpperCase();
    if (code) {
      pruneExpiredPairings();
      const pairing = pendingPairingsByCode.get(code);
      if (!pairing) {
        await sendTelegramChatMessage(
          env,
          chatId,
          'That pairing code is invalid or expired. Generate a fresh code in waTTson → Profile → Telegram Chat.'
        );
        return;
      }
      pendingPairingsByCode.delete(code);
      if (pendingCodeByUid.get(pairing.uid) === code) {
        pendingCodeByUid.delete(pairing.uid);
      }
      hydrateUserLink(
        pairing.uid,
        {
          chatId,
          username,
          firstName,
          linkedAt: new Date().toISOString()
        },
        true
      );
      const ctx = contextsByUid.get(pairing.uid);
      const intro = [
        `Connected${firstName ? `, ${firstName}` : ''}! You can now chat directly with waTTson here.`,
        ctx?.goal ? `Goal: ${ctx.goal}` : '',
        ctx?.ftp ? `FTP: ${ctx.ftp}W` : '',
        '\nTry asking: "What should I do today?" or send /today, /week, /help.'
      ]
        .filter(Boolean)
        .join('\n');
      await sendTelegramChatMessage(env, chatId, intro);
      return;
    }

    const existingUid = uidByChatId.get(chatId);
    if (existingUid) {
      await sendTelegramChatMessage(
        env,
        chatId,
        'Your Telegram account is already linked to waTTson! Send any coaching question or use /today, /week, /clear, or /unlink.'
      );
      return;
    }
    await sendTelegramChatMessage(
      env,
      chatId,
      'Welcome to waTTson Coach!\n\nTo link your account:\n1. Open waTTson in your browser\n2. Go to Profile → Telegram Chat\n3. Tap "Generate Pairing Code" and open the link (or send /start CODE here).'
    );
    return;
  }

  const uid = uidByChatId.get(chatId);
  if (!uid) {
    await sendTelegramChatMessage(
      env,
      chatId,
      'This chat is not linked to a waTTson account yet.\nOpen waTTson → Profile → Telegram Chat, generate a pairing code, and send /start YOURCODE.'
    );
    return;
  }

  const lowerCmd = rawText.split(/\s+/)[0].toLowerCase();
  if (lowerCmd === '/help') {
    await sendTelegramChatMessage(
      env,
      chatId,
      'waTTson Telegram Commands:\n• /today — Today’s status & workout\n• /week — Upcoming weekly plan\n• /clear — Start a fresh conversation\n• /unlink — Disconnect Telegram from waTTson\n\nOr just message me normally in English or Dutch!'
    );
    return;
  }

  if (lowerCmd === '/today') {
    await sendTelegramChatMessage(env, chatId, buildTodaySummary(contextsByUid.get(uid)));
    return;
  }

  if (lowerCmd === '/week') {
    await sendTelegramChatMessage(env, chatId, buildWeekSummary(contextsByUid.get(uid)));
    return;
  }

  if (lowerCmd === '/clear') {
    const nowTs = Date.now();
    clearConversationForUser(uid);
    enqueuePendingAction(uid, {
      id: `tg_clr_${nowTs}_${crypto.randomBytes(3).toString('hex')}`,
      type: 'clear_chat',
      payload: String(nowTs),
      timestamp: nowTs
    });
    await sendTelegramChatMessage(
      env,
      chatId,
      'Conversation cleared in both Telegram and the waTTson app. Ready for your next question!'
    );
    return;
  }

  if (lowerCmd === '/unlink') {
    unlinkUser(uid);
    await sendTelegramChatMessage(
      env,
      chatId,
      'Disconnected. Your Telegram account has been unlinked from waTTson.'
    );
    return;
  }

  // Standard coaching message -> route through waTTson's multi-provider LLM fallback chain
  await sendTypingAction(token, chatId);

  const ctx = contextsByUid.get(uid);
  const buffer = conversationBuffersByUid.get(uid) || [];
  const isPlanEditRequest = (text: string): boolean =>
    /\b(aanpass\w*|verander\w*|wijzig\w*|verplaats\w*|verwijder\w*|schrap\w*|skip|cancel|rustdag|rest\s*day|day\s*off|change|modify|update|move|remove|delete|replace|swap|reschedule|make\s+\w+|set\s+\w+|maak\s+\w+|zet\s+\w+|plan\s+(?:een|a|an|morgen|vandaag|today|tomorrow))/i.test(text);

  const isPlanCheckQuery = (text: string): boolean =>
    /\b(laatste\s*versie|check\s+(?:de\s+)?(?:laatste|huidige|nieuwe)|huidig(?:e)?\s+(?:plan|schema)|trainingsplan|weekschema|schema|planning|upcoming|schedule|latest\s+(?:plan|version)|current\s+plan|what(?:'s| is)\s+my\s+(?:plan|week|schedule)|wat\s+is\s+mijn\s+(?:plan|schema|week|planning))\b/i.test(text);

  const planEdit = isPlanEditRequest(rawText);
  const planLookup = !planEdit && isPlanCheckQuery(rawText);
  const historyTurns = planLookup
    ? []
    : buffer.slice(-MAX_CONTEXT_MESSAGES).map(turn => ({
        role: turn.role === 'model' ? 'model' : 'user',
        parts: [{ text: turn.text }]
      }));

  const syncStamp = formatContextSyncTime(ctx?.updatedAt, ctx?.timezone);
  const promptUserText = planEdit && ctx?.upcomingPlanSummary
    ? [
        `[LIVE SCHEDULE SNAPSHOT — synced ${syncStamp}. The athlete is requesting a PLAN CHANGE. Apply it by replying concisely and appending the exact hidden tag at the very end using the exact YYYY-MM-DD date from this snapshot: [UPDATE_PLAN: Make YYYY-MM-DD a Rest Day] or [UPDATE_PLAN: Schedule <duration> <type> on YYYY-MM-DD]]`,
        ctx.todayActivitiesSummary ? `Today completed: ${ctx.todayActivitiesSummary}` : '',
        ctx.todayPlannedSummary ? `Today planned: ${ctx.todayPlannedSummary}` : '',
        `Upcoming:\n${ctx.upcomingPlanSummary}`,
        `\nAthlete message: ${rawText}`
      ].filter(Boolean).join('\n')
    : planLookup && ctx?.upcomingPlanSummary
      ? [
          `[AUTHORITATIVE LIVE SCHEDULE SNAPSHOT — synced ${syncStamp}. Reply strictly from this exact schedule, do not alter or invent any workouts:]`,
          ctx.todayActivitiesSummary ? `Today completed: ${ctx.todayActivitiesSummary}` : '',
          ctx.todayPlannedSummary ? `Today planned: ${ctx.todayPlannedSummary}` : '',
          `Upcoming:\n${ctx.upcomingPlanSummary}`,
          `\nAthlete message: ${rawText}`
        ].filter(Boolean).join('\n')
      : historyTurns.length > 0 && ctx?.upcomingPlanSummary
        ? `[Live schedule reminder: answer any schedule/plan questions strictly using the live UPCOMING TRAINING PLAN in the system prompt (synced ${syncStamp}), NOT any older schedule from earlier chat turns.]\n\n${rawText}`
        : rawText;

  const contents = [
    ...historyTurns,
    { role: 'user', parts: [{ text: promptUserText }] }
  ];

  let replyRaw = '';
  try {
    const result = await executeLlmGenerate(
      {
        contents,
        config: {
          systemInstruction: buildTelegramSystemPrompt(ctx)
        }
      },
      {
        preferFlashLite: true,
        ...(ctx?.preferredModel && ctx.preferredModel !== 'auto'
          ? { preferredModel: ctx.preferredModel }
          : {})
      },
      env
    );
    replyRaw = result.text;
    lastPollError = null;
  } catch (err: any) {
    const msgErr = err?.message || 'LLM generation failed';
    lastPollError = msgErr;
    console.error('[Telegram Bridge] LLM generation failed:', msgErr);
    await sendTelegramChatMessage(
      env,
      chatId,
      'I hit a snag generating a reply right now. Please try again in a moment.'
    );
    return;
  }

  const { cleanText, actions } = extractHiddenTags(replyRaw);
  const nowTs = Date.now();

  let outboundText = cleanText || 'Got it!';
  if (actions.length > 0) {
    for (const action of actions) {
      enqueuePendingAction(uid, {
        id: `tg_act_${nowTs}_${crypto.randomBytes(3).toString('hex')}`,
        type: action.type,
        payload: action.payload,
        timestamp: nowTs
      });
    }
    const note = actions.some(a => a.type === 'update_plan')
      ? '\n\n(Plan update queued — it will apply automatically the next time waTTson is open.)'
      : '\n\n(Workout log queued — it will sync to your history the next time waTTson is open.)';
    outboundText = `${outboundText}${note}`;
  }

  await sendTelegramChatMessage(env, chatId, outboundText);

  // Update in-memory conversation buffer and queue both turns for web/Firestore sync
  const userMsgId = `tg_u_${nowTs}_${crypto.randomBytes(3).toString('hex')}`;
  const modelMsgId = `tg_m_${nowTs}_${crypto.randomBytes(3).toString('hex')}`;
  const nextBuf: TelegramChatTurn[] = mergeConversationTurns(
    buffer,
    [
      { id: userMsgId, role: 'user' as const, text: rawText, timestamp: nowTs, source: 'telegram' as const },
      { id: modelMsgId, role: 'model' as const, text: replyRaw.trim(), timestamp: nowTs + 1, source: 'telegram' as const }
    ],
    lastClearedAtByUid.get(uid) || 0
  );
  conversationBuffersByUid.set(uid, nextBuf);

  enqueueTelegramMessage(uid, {
    id: userMsgId,
    role: 'user',
    text: rawText,
    timestamp: nowTs,
    source: 'telegram'
  });
  enqueueTelegramMessage(uid, {
    id: modelMsgId,
    role: 'model',
    text: replyRaw.trim(),
    timestamp: nowTs + 1,
    source: 'telegram'
  });
}

async function runPollingLoop(env: Record<string, string | undefined>): Promise<void> {
  const token = getBotToken(env);
  if (!token) {
    pollingActive = false;
    transportMode = 'idle';
    lastPollError = 'TELEGRAM_BOT_TOKEN is not configured.';
    return;
  }

  const controller = new AbortController();
  pollingAbortController = controller;
  pollingActive = true;
  transportMode = 'polling';
  lastPollError = null;

  try {
    // Telegram forbids getUpdates while a webhook is active
    await callTelegramApi(token, 'deleteWebhook', { drop_pending_updates: false }, 10000, controller.signal);
    registeredWebhookUrl = null;
  } catch (err: any) {
    if (!controller.signal.aborted) {
      lastPollError = err?.message || 'Failed to clear webhook before polling.';
    }
  }

  while (!controller.signal.aborted) {
    try {
      const updates = await callTelegramApi<any[]>(
        token,
        'getUpdates',
        {
          offset: pollingOffset,
          timeout: 20,
          allowed_updates: ['message']
        },
        30000,
        controller.signal
      );
      lastPollError = null;
      if (Array.isArray(updates) && updates.length > 0) {
        for (const u of updates) {
          if (typeof u?.update_id === 'number') {
            pollingOffset = Math.max(pollingOffset, u.update_id + 1);
          }
          await processTelegramUpdate(u, env).catch(err => {
            console.error('[Telegram Polling] Update processing error:', err?.message || err);
          });
        }
      }
    } catch (err: any) {
      if (controller.signal.aborted) break;
      lastPollError = err?.message || 'Telegram polling error';
      await new Promise(resolve => setTimeout(resolve, 3500));
    }
  }

  if (pollingAbortController === controller) {
    pollingAbortController = null;
  }
  pollingActive = false;
  if (transportMode === 'polling') {
    transportMode = registeredWebhookUrl ? 'webhook' : 'idle';
  }
}

export function startTelegramPolling(env: Record<string, string | undefined>): void {
  if (pollingActive) return;
  void runPollingLoop(env);
}

export function stopTelegramPolling(): void {
  if (pollingAbortController) {
    pollingAbortController.abort();
    pollingAbortController = null;
  }
  pollingActive = false;
  if (transportMode === 'polling') {
    transportMode = registeredWebhookUrl ? 'webhook' : 'idle';
  }
}

export async function configureTelegramWebhook(
  env: Record<string, string | undefined>,
  webhookUrl: string
): Promise<void> {
  const token = getBotToken(env);
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is not configured on the server.');
  }

  let parsed: URL;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    throw new Error('Invalid webhook URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Telegram webhooks require an HTTPS URL.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '169.254.169.254' ||
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
  ) {
    throw new Error('Telegram cannot reach localhost or private IP addresses. Use Polling Mode for local previews.');
  }

  stopTelegramPolling();
  const secretToken = getWebhookSecret(env);
  await callTelegramApi(token, 'setWebhook', {
    url: parsed.toString(),
    secret_token: secretToken,
    allowed_updates: ['message'],
    drop_pending_updates: false
  });
  registeredWebhookUrl = parsed.toString();
  transportMode = 'webhook';
  lastPollError = null;
}
