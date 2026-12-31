import { executeLlmGenerate } from './llmFallback';
import firebaseConfig from '../firebase-applet-config.json';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const GOOGLE_JWK_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const PAIRING_TTL_SEC = 10 * 60;
const PAIRING_TTL_MS = PAIRING_TTL_SEC * 1000;
const UPDATE_DEDUP_TTL_SEC = 60 * 60;
const MAX_QUEUED_MESSAGES_PER_USER = 60;
const MAX_QUEUED_ACTIONS_PER_USER = 20;
const MAX_CONTEXT_MESSAGES = 14;
const MAX_CONVERSATION_BUFFER = MAX_CONTEXT_MESSAGES * 2;
const BOT_INFO_CACHE_MS = 5 * 60 * 1000;

export interface KVNamespaceLike {
  get(key: string, type?: 'text'): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface TelegramPagesEnv {
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_KV?: KVNamespaceLike;
  FIREBASE_PROJECT_ID?: string;
  [key: string]: any;
}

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
  mode: 'idle' | 'polling' | 'webhook';
  webhookUrl: string | null;
  webhookPendingUpdates?: number | null;
  webhookLastError?: string | null;
  webhookLastErrorAt?: number | null;
  pollingActive: boolean;
  pollingSupported: boolean;
  webhookSecretConfigured: boolean;
  kvConfigured: boolean;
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

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  name?: string;
}

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
}

interface JwkCache {
  keys: JwkKey[];
  expiresAt: number;
}

let jwkCache: JwkCache | null = null;
let botInfoCache: { info: TelegramBotInfo; fetchedAt: number } | null = null;

function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

function generatePairingCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return code;
}

function readEnvKey(env: TelegramPagesEnv, targetKey: string): string | null {
  const direct = env[targetKey];
  if (typeof direct === 'string' && direct.trim().length > 0) {
    return direct.trim();
  }
  const normalized = targetKey.toLowerCase();
  for (const key of Object.keys(env || {})) {
    if (key.trim().toLowerCase() === normalized) {
      const val = env[key];
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    }
  }
  return null;
}

function getBotToken(env: TelegramPagesEnv): string | null {
  return readEnvKey(env, 'TELEGRAM_BOT_TOKEN');
}

export function getConfiguredWebhookSecret(env: TelegramPagesEnv): string | null {
  return readEnvKey(env, 'TELEGRAM_WEBHOOK_SECRET');
}

export function verifyWebhookSecretConstantTime(
  headerValue: string | null,
  env: TelegramPagesEnv
): boolean {
  const expected = getConfiguredWebhookSecret(env);
  if (!expected || !headerValue) {
    return false;
  }
  const encoder = new TextEncoder();
  const actualBytes = encoder.encode(headerValue);
  const expectedBytes = encoder.encode(expected);
  if (actualBytes.length !== expectedBytes.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < actualBytes.length; i++) {
    diff |= actualBytes[i] ^ expectedBytes[i];
  }
  return diff === 0;
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + '='.repeat(padLen));
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

async function fetchGoogleJwks(forceRefresh = false): Promise<JwkKey[]> {
  const now = Date.now();
  if (!forceRefresh && jwkCache && jwkCache.expiresAt > now) {
    return jwkCache.keys;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(GOOGLE_JWK_URL, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Failed to fetch Firebase public keys (HTTP ${response.status})`);
    }
    const data = (await response.json()) as { keys?: JwkKey[] };
    const keys = Array.isArray(data?.keys) ? data.keys : [];
    const cacheControl = response.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.min(86400, Math.max(60, parseInt(maxAgeMatch[1], 10))) : 3600;
    jwkCache = {
      keys,
      expiresAt: now + maxAgeSec * 1000
    };
    return keys;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Web-Crypto Firebase ID token verifier for Cloudflare Workers / Pages Functions.
 * Requires no IAM permissions or service account keys.
 */
export async function verifyFirebaseIdTokenWeb(
  authHeader: string | null,
  env: TelegramPagesEnv
): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const projectId = (
    (typeof env.FIREBASE_PROJECT_ID === 'string' && env.FIREBASE_PROJECT_ID.trim()) ||
    firebaseConfig.projectId ||
    ''
  ).trim();
  if (!projectId) {
    throw new Error('Firebase projectId is not configured.');
  }

  let header: any;
  let payload: any;
  try {
    header = JSON.parse(bytesToUtf8(base64UrlToBytes(parts[0])));
    payload = JSON.parse(bytesToUtf8(base64UrlToBytes(parts[1])));
  } catch {
    return null;
  }

  if (header?.alg !== 'RS256' || typeof header?.kid !== 'string' || !header.kid) {
    return null;
  }

  let keys = await fetchGoogleJwks(false);
  let jwk = keys.find(k => k.kid === header.kid);
  if (!jwk) {
    keys = await fetchGoogleJwks(true);
    jwk = keys.find(k => k.kid === header.kid);
  }
  if (!jwk) {
    return null;
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedBytes = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const signatureBytes = base64UrlToBytes(parts[2]);

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes,
    signedBytes
  );
  if (!valid) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (
    payload?.aud !== projectId ||
    payload?.iss !== expectedIssuer ||
    typeof payload?.sub !== 'string' ||
    payload.sub.trim().length === 0 ||
    payload.sub.length > 128 ||
    typeof payload?.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload?.iat !== 'number' ||
    payload.iat > nowSec + 60
  ) {
    return null;
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined
  };
}

function getKv(env: TelegramPagesEnv): KVNamespaceLike | null {
  const kv = env.TELEGRAM_KV;
  if (kv && typeof kv.get === 'function' && typeof kv.put === 'function' && typeof kv.delete === 'function') {
    return kv;
  }
  return null;
}

async function kvGetJson<T>(kv: KVNamespaceLike, key: string): Promise<T | null> {
  const raw = await kv.get(key, 'text');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function kvPutJson(
  kv: KVNamespaceLike,
  key: string,
  value: unknown,
  expirationTtl?: number
): Promise<void> {
  await kv.put(key, JSON.stringify(value), expirationTtl ? { expirationTtl } : undefined);
}

function sanitizeString(value: unknown, maxLen: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function sanitizeFiniteNumber(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return value;
}

function sanitizeCoachingContext(raw: any): TelegramCoachingContext {
  const safe: TelegramCoachingContext = { updatedAt: Date.now() };
  if (!raw || typeof raw !== 'object') return safe;

  safe.goal = sanitizeString(raw.goal, 400);
  safe.ftp = sanitizeFiniteNumber(raw.ftp);
  safe.readiness = sanitizeFiniteNumber(raw.readiness);
  safe.recentLoad = sanitizeFiniteNumber(raw.recentLoad);
  safe.ctl = raw.ctl === null ? null : sanitizeFiniteNumber(raw.ctl);
  safe.atl = raw.atl === null ? null : sanitizeFiniteNumber(raw.atl);
  safe.form = raw.form === null ? null : sanitizeFiniteNumber(raw.form);

  if (raw.trainingMode === 'cycling' || raw.trainingMode === 'triathlon' || raw.trainingMode === 'running') {
    safe.trainingMode = raw.trainingMode;
  }
  if (raw.methodology === 'polarized' || raw.methodology === 'pyramidal' || raw.methodology === 'norwegian') {
    safe.methodology = raw.methodology;
  }
  if (Array.isArray(raw.supplementaryDisciplines)) {
    safe.supplementaryDisciplines = raw.supplementaryDisciplines
      .filter((d: unknown) => typeof d === 'string')
      .map((d: string) => d.trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 10);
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
  safe.yesterdaySummary = sanitizeString(raw.yesterdaySummary, 1600);
  safe.recentActivitiesSummary = sanitizeString(raw.recentActivitiesSummary, 4000);
  safe.powerCurveSummary = sanitizeString(raw.powerCurveSummary, 1200);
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
      .slice(-MAX_CONVERSATION_BUFFER)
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

function mergeConversationTurns(
  existing: TelegramChatTurn[],
  incoming: TelegramChatTurn[],
  lastClearedAt: number
): TelegramChatTurn[] {
  const combined: TelegramChatTurn[] = [];
  const seenIds = new Set<string>();

  const tryAdd = (turn: TelegramChatTurn) => {
    const text = (turn.text || '').trim();
    if (!text) return;
    if (lastClearedAt > 0 && typeof turn.timestamp === 'number' && turn.timestamp <= lastClearedAt) {
      return;
    }
    if (turn.id && seenIds.has(turn.id)) {
      return;
    }
    const ts = typeof turn.timestamp === 'number' ? turn.timestamp : 0;
    const dupIdx = combined.findIndex(item => {
      if (item.role !== turn.role || item.text !== text) return false;
      const itemTs = typeof item.timestamp === 'number' ? item.timestamp : 0;
      if (ts > 0 && itemTs > 0) {
        return Math.abs(itemTs - ts) <= 15000;
      }
      return true;
    });

    if (dupIdx !== -1) {
      if (!combined[dupIdx].id && turn.id) {
        combined[dupIdx].id = turn.id;
        seenIds.add(turn.id);
      }
      if (!combined[dupIdx].timestamp && ts > 0) {
        combined[dupIdx].timestamp = ts;
      }
      return;
    }

    if (turn.id) seenIds.add(turn.id);
    combined.push({
      id: turn.id,
      role: turn.role,
      text: text.slice(0, 1200),
      timestamp: ts > 0 ? ts : undefined,
      source: turn.source === 'telegram' ? 'telegram' : 'web'
    });
  };

  for (const t of existing) tryAdd(t);
  for (const t of incoming) tryAdd(t);

  combined.sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  return combined.slice(-MAX_CONVERSATION_BUFFER);
}

async function callTelegramApi<T = any>(
  token: string,
  method: string,
  body?: Record<string, unknown>,
  timeoutMs = 12000
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    const data: any = await response.json().catch(() => null);
    if (!response.ok || !data?.ok) {
      const desc = data?.description || `Telegram API ${method} failed (HTTP ${response.status})`;
      throw new Error(desc);
    }
    return data.result as T;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getTelegramBotInfoCf(
  env: TelegramPagesEnv
): Promise<{ info: TelegramBotInfo | null; error: string | null }> {
  const token = getBotToken(env);
  if (!token) return { info: null, error: null };

  const now = Date.now();
  if (botInfoCache && now - botInfoCache.fetchedAt < BOT_INFO_CACHE_MS) {
    return { info: botInfoCache.info, error: null };
  }

  try {
    const me = await callTelegramApi<any>(token, 'getMe', undefined, 8000);
    const info: TelegramBotInfo = {
      id: me.id,
      username: me.username || '',
      firstName: me.first_name || 'waTTson'
    };
    botInfoCache = { info, fetchedAt: now };
    return { info, error: null };
  } catch (err: any) {
    return { info: null, error: err?.message || 'Unable to verify Telegram bot token.' };
  }
}

function formatForTelegramPlain(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\[UPDATE_PLAN:[^\]]*\]/gi, '')
    .replace(/\[ADD_WORKOUT:[^\]]*\]/gi, '')
    .replace(/\[[^\]]*\]/g, match => (match.includes(':') && match.length < 180 ? '' : match))
    .replace(/```[\s\S]*?```/g, block => block.replace(/```[a-z]*\n?/gi, '').replace(/```/g, ''))
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[*-]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitTelegramMessage(text: string, maxChunk = 3900): string[] {
  if (text.length <= maxChunk) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxChunk) {
    let splitIdx = remaining.lastIndexOf('\n\n', maxChunk);
    if (splitIdx < maxChunk * 0.4) splitIdx = remaining.lastIndexOf('\n', maxChunk);
    if (splitIdx < maxChunk * 0.4) splitIdx = remaining.lastIndexOf(' ', maxChunk);
    if (splitIdx < maxChunk * 0.2) splitIdx = maxChunk;
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining.length > 0) chunks.push(remaining);
  return chunks;
}

export async function sendTelegramMessageCf(
  env: TelegramPagesEnv,
  chatId: string,
  text: string
): Promise<void> {
  const token = getBotToken(env);
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured.');
  const chunks = splitTelegramMessage(text.trim() || '...');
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
    await callTelegramApi(token, 'sendChatAction', { chat_id: chatId, action: 'typing' }, 5000);
  } catch {
    // Non-critical
  }
}

export async function getUserLinkCf(
  kv: KVNamespaceLike,
  uid: string
): Promise<TelegramLinkRecord | null> {
  return kvGetJson<TelegramLinkRecord>(kv, `link:uid:${uid}`);
}

export async function hydrateUserLinkCf(
  kv: KVNamespaceLike,
  uid: string,
  link: { chatId: string; username?: string; firstName?: string; linkedAt?: string },
  forceRelink = false
): Promise<boolean> {
  const chatId = sanitizeString(link.chatId, 32);
  if (!chatId || !/^[0-9-]+$/.test(chatId)) return false;

  const existingOwner = await kv.get(`link:chat:${chatId}`, 'text');
  if (existingOwner && existingOwner !== uid && !forceRelink) {
    return false;
  }

  const prev = await kvGetJson<TelegramLinkRecord>(kv, `link:uid:${uid}`);
  if (prev && prev.chatId !== chatId) {
    await kv.delete(`link:chat:${prev.chatId}`);
  }
  if (existingOwner && existingOwner !== uid && forceRelink) {
    await kv.delete(`link:uid:${existingOwner}`);
  }

  const record: TelegramLinkRecord = {
    uid,
    chatId,
    username: sanitizeString(link.username, 64),
    firstName: sanitizeString(link.firstName, 64),
    linkedAt: sanitizeString(link.linkedAt, 64) || new Date().toISOString()
  };

  await Promise.all([
    kvPutJson(kv, `link:uid:${uid}`, record),
    kv.put(`link:chat:${chatId}`, uid)
  ]);
  return true;
}

export async function unlinkUserCf(kv: KVNamespaceLike, uid: string): Promise<void> {
  const existing = await kvGetJson<TelegramLinkRecord>(kv, `link:uid:${uid}`);
  const tasks: Promise<unknown>[] = [
    kv.delete(`link:uid:${uid}`),
    kv.delete(`ctx:${uid}`),
    kv.delete(`qmsg:${uid}`),
    kv.delete(`qact:${uid}`),
    kv.delete(`buf:${uid}`),
    kv.delete(`clr:${uid}`)
  ];
  if (existing?.chatId) {
    tasks.push(kv.delete(`link:chat:${existing.chatId}`));
  }
  const prevCode = await kv.get(`pair:uid:${uid}`, 'text');
  if (prevCode) {
    tasks.push(kv.delete(`pair:code:${prevCode}`));
    tasks.push(kv.delete(`pair:uid:${uid}`));
  }
  await Promise.all(tasks);
}

export async function createPairingForUserCf(
  kv: KVNamespaceLike,
  uid: string
): Promise<{ code: string; expiresAt: number }> {
  const prevCode = await kv.get(`pair:uid:${uid}`, 'text');
  if (prevCode) {
    await kv.delete(`pair:code:${prevCode}`);
  }

  let code = generatePairingCode();
  for (let i = 0; i < 4; i++) {
    const existing = await kv.get(`pair:code:${code}`, 'text');
    if (!existing) break;
    code = generatePairingCode();
  }

  const expiresAt = Date.now() + PAIRING_TTL_MS;
  await Promise.all([
    kvPutJson(kv, `pair:code:${code}`, { uid, code, expiresAt }, PAIRING_TTL_SEC),
    kv.put(`pair:uid:${uid}`, code, { expirationTtl: PAIRING_TTL_SEC })
  ]);
  return { code, expiresAt };
}

export async function clearConversationForUserCf(kv: KVNamespaceLike, uid: string): Promise<void> {
  const nowTs = Date.now();
  await Promise.all([
    kv.put(`clr:${uid}`, String(nowTs)),
    kv.delete(`buf:${uid}`),
    kv.delete(`qmsg:${uid}`)
  ]);
}

function hasPlanContentChanged(
  prev: TelegramCoachingContext | null,
  next: TelegramCoachingContext
): boolean {
  const prevSig = `${prev?.todayPlannedSummary || ''}\n---\n${prev?.upcomingPlanSummary || ''}`.trim();
  const nextSig = `${next.todayPlannedSummary || ''}\n---\n${next.upcomingPlanSummary || ''}`.trim();
  if (!nextSig || nextSig === '---') return false;
  return prevSig !== nextSig;
}

export async function updateUserContextCf(
  kv: KVNamespaceLike,
  uid: string,
  rawContext: any
): Promise<{ context: TelegramCoachingContext; planChanged: boolean }> {
  const prev = await kvGetJson<TelegramCoachingContext>(kv, `ctx:${uid}`);
  const sanitized = sanitizeCoachingContext(rawContext);
  const planChanged = hasPlanContentChanged(prev, sanitized);
  await kvPutJson(kv, `ctx:${uid}`, sanitized);

  if (sanitized.recentMessages && sanitized.recentMessages.length > 0) {
    const [existingBufRaw, lastClearedRaw] = await Promise.all([
      kvGetJson<TelegramChatTurn[]>(kv, `buf:${uid}`),
      kv.get(`clr:${uid}`, 'text')
    ]);
    const existingBuf = Array.isArray(existingBufRaw) ? existingBufRaw : [];
    const lastClearedAt = lastClearedRaw ? Number(lastClearedRaw) || 0 : 0;
    const merged = mergeConversationTurns(existingBuf, sanitized.recentMessages, lastClearedAt);
    await kvPutJson(kv, `buf:${uid}`, merged);
  }

  return { context: sanitized, planChanged };
}

export async function notifyTelegramPlanUpdateCf(
  env: TelegramPagesEnv,
  kv: KVNamespaceLike,
  uid: string,
  ctx: TelegramCoachingContext,
  planChangeSummary?: string
): Promise<boolean> {
  const link = await getUserLinkCf(kv, uid);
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

  await sendTelegramMessageCf(env, link.chatId, messageText);

  const nowTs = Date.now();
  const modelMsgId = `tg_plan_${nowTs}_${randomHex(3)}`;
  const [existingBufRaw, lastClearedRaw] = await Promise.all([
    kvGetJson<TelegramChatTurn[]>(kv, `buf:${uid}`),
    kv.get(`clr:${uid}`, 'text')
  ]);
  const existingBuf = Array.isArray(existingBufRaw) ? existingBufRaw : [];
  const lastClearedAt = lastClearedRaw ? Number(lastClearedRaw) || 0 : 0;
  const nextBuf = mergeConversationTurns(
    existingBuf,
    [{ id: modelMsgId, role: 'model', text: messageText, timestamp: nowTs, source: 'telegram' }],
    lastClearedAt
  );
  await kvPutJson(kv, `buf:${uid}`, nextBuf);
  return true;
}

const RIDE_FEEDBACK_DEDUP_TTL_SEC = 7 * 24 * 60 * 60;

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
    distanceKm: sanitizeFiniteNumber(raw.distanceKm),
    avgWatts: sanitizeFiniteNumber(raw.avgWatts),
    npWatts: sanitizeFiniteNumber(raw.npWatts),
    avgHr: sanitizeFiniteNumber(raw.avgHr),
    tss: sanitizeFiniteNumber(raw.tss),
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

export async function notifyTelegramRideFeedbackCf(
  env: TelegramPagesEnv,
  kv: KVNamespaceLike,
  uid: string,
  rawFeedback: any
): Promise<boolean> {
  const feedback = sanitizeRideFeedback(rawFeedback);
  if (!feedback) return false;
  const link = await getUserLinkCf(kv, uid);
  if (!link || !getBotToken(env)) return false;

  const dedupKey = `ride:${uid}:${feedback.activityId}`;
  const alreadySent = await kv.get(dedupKey, 'text');
  if (alreadySent) return false;

  const messageText = formatRideFeedbackMessage(feedback);
  await sendTelegramMessageCf(env, link.chatId, messageText);
  await kv.put(dedupKey, '1', { expirationTtl: RIDE_FEEDBACK_DEDUP_TTL_SEC });

  const nowTs = Date.now();
  const modelMsgId = `tg_ride_${nowTs}_${randomHex(3)}`;
  const [existingBufRaw, lastClearedRaw] = await Promise.all([
    kvGetJson<TelegramChatTurn[]>(kv, `buf:${uid}`),
    kv.get(`clr:${uid}`, 'text')
  ]);
  const existingBuf = Array.isArray(existingBufRaw) ? existingBufRaw : [];
  const lastClearedAt = lastClearedRaw ? Number(lastClearedRaw) || 0 : 0;
  const nextBuf = mergeConversationTurns(
    existingBuf,
    [{ id: modelMsgId, role: 'model', text: messageText, timestamp: nowTs, source: 'telegram' }],
    lastClearedAt
  );
  await kvPutJson(kv, `buf:${uid}`, nextBuf);
  return true;
}

export async function drainQueuedUpdatesForUserCf(
  kv: KVNamespaceLike,
  uid: string,
  ackMessageIds?: string[],
  ackActionIds?: string[]
): Promise<{
  messages: TelegramSyncedMessage[];
  actions: TelegramPendingAction[];
}> {
  const [rawMsgs, rawActs] = await Promise.all([
    kvGetJson<TelegramSyncedMessage[]>(kv, `qmsg:${uid}`),
    kvGetJson<TelegramPendingAction[]>(kv, `qact:${uid}`)
  ]);
  let messages = Array.isArray(rawMsgs) ? rawMsgs : [];
  let actions = Array.isArray(rawActs) ? rawActs : [];

  let msgsChanged = false;
  let actsChanged = false;

  if (Array.isArray(ackMessageIds) && ackMessageIds.length > 0) {
    const ackSet = new Set(ackMessageIds);
    const next = messages.filter(m => !ackSet.has(m.id));
    if (next.length !== messages.length) {
      messages = next;
      msgsChanged = true;
    }
  }

  if (Array.isArray(ackActionIds) && ackActionIds.length > 0) {
    const ackSet = new Set(ackActionIds);
    const next = actions.filter(a => !ackSet.has(a.id));
    if (next.length !== actions.length) {
      actions = next;
      actsChanged = true;
    }
  }

  await Promise.all([
    msgsChanged ? kvPutJson(kv, `qmsg:${uid}`, messages) : Promise.resolve(),
    actsChanged ? kvPutJson(kv, `qact:${uid}`, actions) : Promise.resolve()
  ]);

  return { messages, actions };
}

async function enqueueTelegramMessageCf(
  kv: KVNamespaceLike,
  uid: string,
  msg: TelegramSyncedMessage
): Promise<void> {
  const existing = (await kvGetJson<TelegramSyncedMessage[]>(kv, `qmsg:${uid}`)) || [];
  existing.push(msg);
  if (existing.length > MAX_QUEUED_MESSAGES_PER_USER) {
    existing.splice(0, existing.length - MAX_QUEUED_MESSAGES_PER_USER);
  }
  await kvPutJson(kv, `qmsg:${uid}`, existing);
}

async function enqueuePendingActionCf(
  kv: KVNamespaceLike,
  uid: string,
  action: TelegramPendingAction
): Promise<void> {
  const existing = (await kvGetJson<TelegramPendingAction[]>(kv, `qact:${uid}`)) || [];
  existing.push(action);
  if (existing.length > MAX_QUEUED_ACTIONS_PER_USER) {
    existing.splice(0, existing.length - MAX_QUEUED_ACTIONS_PER_USER);
  }
  await kvPutJson(kv, `qact:${uid}`, existing);
}

export async function getTelegramStatusForUserCf(
  uid: string,
  env: TelegramPagesEnv
): Promise<TelegramStatusResponse> {
  const configured = Boolean(getBotToken(env));
  const webhookSecretConfigured = Boolean(getConfiguredWebhookSecret(env));
  const kv = getKv(env);
  const { info, error } = configured
    ? await getTelegramBotInfoCf(env)
    : { info: null, error: null };

  let webhookUrl: string | null = null;
  let webhookPendingUpdates: number | null = null;
  let webhookLastError: string | null = null;
  let webhookLastErrorAt: number | null = null;
  if (configured) {
    const token = getBotToken(env)!;
    try {
      const wh = await callTelegramApi<any>(token, 'getWebhookInfo', undefined, 6000);
      if (wh?.url && typeof wh.url === 'string' && wh.url.length > 0) {
        webhookUrl = wh.url;
        webhookPendingUpdates = typeof wh.pending_update_count === 'number' ? wh.pending_update_count : 0;
        webhookLastError = typeof wh.last_error_message === 'string' && wh.last_error_message.trim()
          ? wh.last_error_message.trim()
          : null;
        webhookLastErrorAt = typeof wh.last_error_date === 'number' ? wh.last_error_date * 1000 : null;
      } else if (typeof wh?.pending_update_count === 'number') {
        webhookPendingUpdates = wh.pending_update_count;
      }
    } catch {
      if (kv) {
        webhookUrl = await kv.get('wh:url', 'text');
      }
    }
  }

  let link: TelegramLinkRecord | null = null;
  let pendingPairing: TelegramStatusResponse['pendingPairing'] = null;
  let ctx: TelegramCoachingContext | null = null;
  let queuedCount = 0;
  let lastUpdateAt: number | null = null;
  let lastErr: string | null = null;

  if (kv) {
    const [rawLink, pairCode, rawCtx, rawQueued, lastUpdRaw, lastErrRaw] = await Promise.all([
      getUserLinkCf(kv, uid),
      kv.get(`pair:uid:${uid}`, 'text'),
      kvGetJson<TelegramCoachingContext>(kv, `ctx:${uid}`),
      kvGetJson<TelegramSyncedMessage[]>(kv, `qmsg:${uid}`),
      kv.get('last:upd', 'text'),
      kv.get('last:err', 'text')
    ]);
    link = rawLink;
    ctx = rawCtx;
    queuedCount = Array.isArray(rawQueued) ? rawQueued.length : 0;
    lastUpdateAt = lastUpdRaw ? Number(lastUpdRaw) || null : null;
    lastErr = lastErrRaw || null;

    if (pairCode) {
      const pairEntry = await kvGetJson<{ uid: string; code: string; expiresAt: number }>(
        kv,
        `pair:code:${pairCode}`
      );
      if (pairEntry && pairEntry.expiresAt > Date.now()) {
        pendingPairing = {
          code: pairEntry.code,
          expiresAt: pairEntry.expiresAt,
          deepLink: info?.username ? `https://t.me/${info.username}?start=${pairEntry.code}` : null
        };
      }
    }
  }

  return {
    configured,
    bot: info,
    botError: error,
    mode: webhookUrl ? 'webhook' : 'idle',
    webhookUrl,
    webhookPendingUpdates,
    webhookLastError,
    webhookLastErrorAt,
    pollingActive: false,
    pollingSupported: false,
    webhookSecretConfigured,
    kvConfigured: Boolean(kv),
    lastPollError: lastErr,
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
    pendingPairing,
    contextUpdatedAt: ctx?.updatedAt || null,
    contextPlanPreview: ctx?.upcomingPlanSummary ? ctx.upcomingPlanSummary.slice(0, 2000) : null,
    queuedMessageCount: queuedCount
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

function buildTodaySummary(ctx: TelegramCoachingContext | null): string {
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
  if (ctx.todayActivitiesSummary) lines.push(`\nCompleted:\n${ctx.todayActivitiesSummary}`);
  if (ctx.todayPlannedSummary) lines.push(`\nPlanned:\n${ctx.todayPlannedSummary}`);
  return lines.join('\n');
}

function buildWeekSummary(ctx: TelegramCoachingContext | null): string {
  if (!ctx || !ctx.upcomingPlanSummary) {
    return 'No upcoming weekly plan synced yet. Open waTTson in your browser to generate or sync your weekly plan.';
  }
  const syncLine = ctx.updatedAt ? ` (Synced ${formatContextSyncTime(ctx.updatedAt, ctx.timezone)})` : '';
  return `Upcoming Training Plan${syncLine}\n\n${ctx.upcomingPlanSummary}`;
}

function buildTelegramSystemPrompt(ctx: TelegramCoachingContext | null): string {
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
- FTP: ${ctx?.ftp ? `${ctx.ftp}W` : 'Unknown'} | Readiness: ${ctx?.readiness !== undefined ? `${ctx.readiness > 10 ? Math.round(ctx.readiness / 10) : Math.round(ctx.readiness)}/10` : 'N/A'} | 7d Load: ${ctx?.recentLoad !== undefined ? `${Math.round(ctx.recentLoad)} TSS` : 'N/A'}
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

export async function configureTelegramWebhookCf(
  env: TelegramPagesEnv,
  webhookUrl: string
): Promise<void> {
  const token = getBotToken(env);
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is not configured in Cloudflare Pages secrets.');
  }
  const secretToken = getConfiguredWebhookSecret(env);
  if (!secretToken) {
    throw new Error('TELEGRAM_WEBHOOK_SECRET must be set in Cloudflare Pages secrets before registering a webhook.');
  }
  if (!getKv(env)) {
    throw new Error('TELEGRAM_KV binding is not configured in Cloudflare Pages yet.');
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
    throw new Error('Telegram cannot reach localhost or private IP addresses.');
  }

  await callTelegramApi(token, 'setWebhook', {
    url: parsed.toString(),
    secret_token: secretToken,
    allowed_updates: ['message'],
    drop_pending_updates: false
  });
  const kv = getKv(env);
  if (kv) {
    await kv.put('wh:url', parsed.toString());
  }
}

export async function deleteTelegramWebhookCf(env: TelegramPagesEnv): Promise<void> {
  const token = getBotToken(env);
  if (!token) return;
  await callTelegramApi(token, 'deleteWebhook', { drop_pending_updates: false });
  const kv = getKv(env);
  if (kv) {
    await kv.delete('wh:url');
  }
}

export async function processTelegramUpdateCf(
  update: any,
  env: TelegramPagesEnv
): Promise<void> {
  const kv = getKv(env);
  const token = getBotToken(env);
  if (!kv || !token || !update || typeof update !== 'object') return;

  const updateId = typeof update.update_id === 'number' ? update.update_id : null;
  if (updateId !== null) {
    const alreadySeen = await kv.get(`upd:${updateId}`, 'text');
    if (alreadySeen) return;
    await kv.put(`upd:${updateId}`, '1', { expirationTtl: UPDATE_DEDUP_TTL_SEC });
  }

  const msg = update.message;
  if (!msg || typeof msg !== 'object') return;
  if (!msg.chat || msg.chat.type !== 'private') return;

  const chatId = String(msg.chat.id);
  const rawText = typeof msg.text === 'string' ? msg.text.trim() : '';
  if (!rawText) return;

  await kv.put('last:upd', String(Date.now()));
  const username = sanitizeString(msg.from?.username, 64);
  const firstName = sanitizeString(msg.from?.first_name, 64);

  // Handle /start [CODE]
  if (rawText.startsWith('/start')) {
    const parts = rawText.split(/\s+/);
    const code = parts[1]?.trim().toUpperCase();
    if (code) {
      const pairing = await kvGetJson<{ uid: string; code: string; expiresAt: number }>(
        kv,
        `pair:code:${code}`
      );
      if (!pairing || pairing.expiresAt <= Date.now()) {
        await sendTelegramMessageCf(
          env,
          chatId,
          'That pairing code is invalid or expired. Generate a fresh code in waTTson → Profile → Telegram Chat.'
        );
        return;
      }
      await Promise.all([
        kv.delete(`pair:code:${code}`),
        kv.delete(`pair:uid:${pairing.uid}`)
      ]);
      await hydrateUserLinkCf(
        kv,
        pairing.uid,
        {
          chatId,
          username,
          firstName,
          linkedAt: new Date().toISOString()
        },
        true
      );
      const ctx = await kvGetJson<TelegramCoachingContext>(kv, `ctx:${pairing.uid}`);
      const intro = [
        `Connected${firstName ? `, ${firstName}` : ''}! You can now chat directly with waTTson here.`,
        ctx?.goal ? `Goal: ${ctx.goal}` : '',
        ctx?.ftp ? `FTP: ${ctx.ftp}W` : '',
        '\nTry asking: "What should I do today?" or send /today, /week, /help.'
      ]
        .filter(Boolean)
        .join('\n');
      await sendTelegramMessageCf(env, chatId, intro);
      return;
    }

    const existingUid = await kv.get(`link:chat:${chatId}`, 'text');
    if (existingUid) {
      await sendTelegramMessageCf(
        env,
        chatId,
        'Your Telegram account is already linked to waTTson! Send any coaching question or use /today, /week, /clear, or /unlink.'
      );
      return;
    }
    await sendTelegramMessageCf(
      env,
      chatId,
      'Welcome to waTTson Coach!\n\nTo link your account:\n1. Open waTTson in your browser\n2. Go to Profile → Telegram Chat\n3. Tap "Generate Pairing Code" and open the link (or send /start CODE here).'
    );
    return;
  }

  const uid = await kv.get(`link:chat:${chatId}`, 'text');
  if (!uid) {
    await sendTelegramMessageCf(
      env,
      chatId,
      'This chat is not linked to a waTTson account yet.\nOpen waTTson → Profile → Telegram Chat, generate a pairing code, and send /start YOURCODE.'
    );
    return;
  }

  const lowerCmd = rawText.split(/\s+/)[0].toLowerCase();
  if (lowerCmd === '/help') {
    await sendTelegramMessageCf(
      env,
      chatId,
      'waTTson Telegram Commands:\n• /today — Today’s status & workout\n• /week — Upcoming weekly plan\n• /clear — Start a fresh conversation\n• /unlink — Disconnect Telegram from waTTson\n\nOr just message me normally in English or Dutch!'
    );
    return;
  }

  if (lowerCmd === '/today') {
    const ctx = await kvGetJson<TelegramCoachingContext>(kv, `ctx:${uid}`);
    await sendTelegramMessageCf(env, chatId, buildTodaySummary(ctx));
    return;
  }

  if (lowerCmd === '/week') {
    const ctx = await kvGetJson<TelegramCoachingContext>(kv, `ctx:${uid}`);
    await sendTelegramMessageCf(env, chatId, buildWeekSummary(ctx));
    return;
  }

  if (lowerCmd === '/clear') {
    const nowTs = Date.now();
    await clearConversationForUserCf(kv, uid);
    await enqueuePendingActionCf(kv, uid, {
      id: `tg_clr_${nowTs}_${randomHex(3)}`,
      type: 'clear_chat',
      payload: String(nowTs),
      timestamp: nowTs
    });
    await sendTelegramMessageCf(
      env,
      chatId,
      'Conversation cleared in both Telegram and the waTTson app. Ready for your next question!'
    );
    return;
  }

  if (lowerCmd === '/unlink') {
    await unlinkUserCf(kv, uid);
    await sendTelegramMessageCf(
      env,
      chatId,
      'Disconnected. Your Telegram account has been unlinked from waTTson.'
    );
    return;
  }

  // Standard coaching message -> route through waTTson's multi-provider LLM fallback chain
  await sendTypingAction(token, chatId);

  const [ctx, rawBuf, lastClearedRaw] = await Promise.all([
    kvGetJson<TelegramCoachingContext>(kv, `ctx:${uid}`),
    kvGetJson<TelegramChatTurn[]>(kv, `buf:${uid}`),
    kv.get(`clr:${uid}`, 'text')
  ]);
  const buffer = Array.isArray(rawBuf) ? rawBuf : [];
  const lastClearedAt = lastClearedRaw ? Number(lastClearedRaw) || 0 : 0;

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
    await kv.delete('last:err');
  } catch (err: any) {
    const msgErr = err?.message || 'LLM generation failed';
    await kv.put('last:err', msgErr.slice(0, 300), { expirationTtl: 3600 });
    console.error('[Telegram CF Webhook] LLM generation failed:', msgErr);
    await sendTelegramMessageCf(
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
      await enqueuePendingActionCf(kv, uid, {
        id: `tg_act_${nowTs}_${randomHex(3)}`,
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

  await sendTelegramMessageCf(env, chatId, outboundText);

  const userMsgId = `tg_u_${nowTs}_${randomHex(3)}`;
  const modelMsgId = `tg_m_${nowTs}_${randomHex(3)}`;
  const nextBuf = mergeConversationTurns(
    buffer,
    [
      { id: userMsgId, role: 'user', text: rawText, timestamp: nowTs, source: 'telegram' },
      { id: modelMsgId, role: 'model', text: replyRaw.trim(), timestamp: nowTs + 1, source: 'telegram' }
    ],
    lastClearedAt
  );

  await kvPutJson(kv, `buf:${uid}`, nextBuf);
  await enqueueTelegramMessageCf(kv, uid, {
    id: userMsgId,
    role: 'user',
    text: rawText,
    timestamp: nowTs,
    source: 'telegram'
  });
  await enqueueTelegramMessageCf(kv, uid, {
    id: modelMsgId,
    role: 'model',
    text: replyRaw.trim(),
    timestamp: nowTs + 1,
    source: 'telegram'
  });
}

export { getKv as getTelegramKv };
