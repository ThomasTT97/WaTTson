import { ThinkingLevel } from '@google/genai';

export const EXPECTED_APP_ID = 'c1b22b2d-9717-465e-bcf5-f44e5221095e';
export const ALLOWED_GEMINI_MODELS = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-2.5-flash'] as const;

const MODEL_COOLDOWN_MS = 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

interface RateLimitBucket {
  hits: Map<string, number[]>;
}

const rateLimitBuckets = new Map<string, RateLimitBucket>();

export function isAllowedHostname(hostname: string, requestHostname: string): boolean {
  return (
    hostname === requestHostname ||
    hostname === 'wattson-coach.pages.dev' ||
    hostname.endsWith('.wattson-coach.pages.dev') ||
    hostname.endsWith('.run.app') ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1'
  );
}

export function validateOrigin(request: Request): { ok: true; origin: string | null } | { ok: false; response: Response } {
  const requestUrl = new URL(request.url);
  const originHeader = request.headers.get('origin');
  const refererHeader = request.headers.get('referer');
  const source = originHeader || refererHeader;

  if (!source) {
    if (requestUrl.hostname === 'localhost' || requestUrl.hostname === '127.0.0.1') {
      return { ok: true, origin: null };
    }
    return {
      ok: false,
      response: new Response(
        JSON.stringify({ error: 'Access denied: Missing request origin.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    };
  }

  try {
    const parsed = new URL(source);
    if (!isAllowedHostname(parsed.hostname, requestUrl.hostname)) {
      return {
        ok: false,
        response: new Response(
          JSON.stringify({ error: 'Access denied: Invalid request origin.' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      };
    }
    return { ok: true, origin: originHeader ? parsed.origin : null };
  } catch {
    return {
      ok: false,
      response: new Response(
        JSON.stringify({ error: 'Access denied: Malformed origin header.' }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    };
  }
}

export function validateWattsonClient(request: Request): Response | null {
  const clientHeader = request.headers.get('x-wattson-client');
  const appIdHeader = request.headers.get('x-wattson-app-id');
  if (!clientHeader || appIdHeader !== EXPECTED_APP_ID) {
    return new Response(
      JSON.stringify({ error: 'Direct access forbidden. Requests must originate from the waTTson client.' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }
  return null;
}

export function getClientIp(request: Request): string {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

export function checkSlidingRateLimit(
  bucketName: string,
  clientIp: string,
  limits: { shortWindowMs: number; shortMax: number; longWindowMs: number; longMax: number }
): { allowed: boolean; retryAfterSec?: number } {
  let bucket = rateLimitBuckets.get(bucketName);
  if (!bucket) {
    bucket = { hits: new Map<string, number[]>() };
    rateLimitBuckets.set(bucketName, bucket);
  }

  const now = Date.now();
  const timestamps = (bucket.hits.get(clientIp) || []).filter(ts => now - ts < limits.longWindowMs);
  const shortHits = timestamps.filter(ts => now - ts < limits.shortWindowMs);

  if (shortHits.length >= limits.shortMax) {
    const oldestShort = shortHits[0];
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((limits.shortWindowMs - (now - oldestShort)) / 1000))
    };
  }
  if (timestamps.length >= limits.longMax) {
    const oldestLong = timestamps[0];
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((limits.longWindowMs - (now - oldestLong)) / 1000))
    };
  }

  timestamps.push(now);
  bucket.hits.set(clientIp, timestamps);
  if (bucket.hits.size > 1000) {
    for (const [ip, list] of bucket.hits.entries()) {
      if (list.every(ts => now - ts >= limits.longWindowMs)) {
        bucket.hits.delete(ip);
      }
    }
  }
  return { allowed: true };
}

export function getOrderedModels(preferFlashLite?: boolean): string[] {
  const baseModels = preferFlashLite === false
    ? ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']
    : ['gemini-3.1-flash-lite', 'gemini-4-hydrogen', 'gemini-2.5-flash'];
  const now = Date.now();
  return [
    ...baseModels.filter(m => (modelCooldownUntil.get(m) || 0) <= now),
    ...baseModels.filter(m => (modelCooldownUntil.get(m) || 0) > now)
  ];
}

export function markModelRateLimited(model: string): void {
  modelCooldownUntil.set(model, Date.now() + MODEL_COOLDOWN_MS);
}

export function clearModelCooldown(model: string): void {
  modelCooldownUntil.delete(model);
}

export function buildSafeModelConfig(model: string, params: any, options: any): Record<string, any> {
  const safeConfig: Record<string, any> = {
    ...(params?.config || {})
  };
  const supportsThinkingLevel = model.startsWith('gemini-3') || model.startsWith('gemini-4');
  if (supportsThinkingLevel) {
    const userThinkingLevel = params?.config?.thinkingConfig?.thinkingLevel;
    const thinkingLevel = model === 'gemini-3.1-flash-lite'
      ? (userThinkingLevel || ThinkingLevel.MINIMAL)
      : ((userThinkingLevel && userThinkingLevel !== ThinkingLevel.MINIMAL) ? userThinkingLevel : (options?.thinkingLevel || ThinkingLevel.LOW));
    safeConfig.thinkingConfig = { thinkingLevel };
  } else {
    delete safeConfig.thinkingConfig;
  }

  if (model.startsWith('gemini-3.8') || model.startsWith('gemini-4')) {
    delete safeConfig.temperature;
    delete safeConfig.topP;
    delete safeConfig.topK;
    delete safeConfig.candidateCount;
  }

  return safeConfig;
}
