import {
  checkSlidingRateLimit,
  getClientIp,
  validateOrigin,
  validateWattsonClient
} from '../../../lib/cfProxyHelpers';
import {
  TelegramPagesEnv,
  VerifiedFirebaseUser,
  clearConversationForUserCf,
  configureTelegramWebhookCf,
  createPairingForUserCf,
  deleteTelegramWebhookCf,
  drainQueuedUpdatesForUserCf,
  getTelegramBotInfoCf,
  getTelegramKv,
  getTelegramStatusForUserCf,
  getUserLinkCf,
  hydrateUserLinkCf,
  notifyTelegramPlanUpdateCf,
  notifyTelegramRideFeedbackCf,
  processTelegramUpdateCf,
  sendTelegramMessageCf,
  unlinkUserCf,
  updateUserContextCf,
  verifyFirebaseIdTokenWeb,
  verifyWebhookSecretConstantTime
} from '../../../lib/telegramCloudflare';

interface PagesContext {
  request: Request;
  env: TelegramPagesEnv;
  params: { path?: string | string[] };
  waitUntil?: (promise: Promise<unknown>) => void;
}

const jsonResponse = (body: unknown, status = 200, extraHeaders?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Pragma': 'no-cache',
      ...(extraHeaders || {})
    }
  });

function getSubPath(params: PagesContext['params']): string {
  const raw = params?.path;
  if (Array.isArray(raw)) {
    return raw.filter(Boolean).join('/').toLowerCase();
  }
  if (typeof raw === 'string') {
    return raw.replace(/^\/+|\/+$/g, '').toLowerCase();
  }
  return '';
}

async function readJsonBody<T = any>(request: Request): Promise<T | null> {
  const contentLength = request.headers.get('content-length');
  if (contentLength && Number(contentLength) > 2 * 1024 * 1024) {
    throw new Error('Request payload too large.');
  }
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

async function requireClientAuth(
  request: Request,
  env: TelegramPagesEnv
): Promise<{ ok: true; user: VerifiedFirebaseUser } | { ok: false; response: Response }> {
  const hasOriginOrReferer = Boolean(request.headers.get('origin') || request.headers.get('referer'));
  const secFetchSite = request.headers.get('sec-fetch-site');
  if (hasOriginOrReferer) {
    const originCheck = validateOrigin(request);
    if (!originCheck.ok) return { ok: false, response: originCheck.response };
  } else if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return {
      ok: false,
      response: jsonResponse({ error: 'Access denied: Cross-site request blocked.' }, 403)
    };
  }

  const clientCheck = validateWattsonClient(request);
  if (clientCheck) return { ok: false, response: clientCheck };

  const clientIp = getClientIp(request);
  const rate = checkSlidingRateLimit('telegram-client', clientIp, {
    shortWindowMs: 10 * 1000,
    shortMax: 20,
    longWindowMs: 60 * 1000,
    longMax: 90
  });
  if (!rate.allowed) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Too many Telegram sync requests. Please wait a moment.' },
        429,
        rate.retryAfterSec ? { 'Retry-After': String(rate.retryAfterSec) } : undefined
      )
    };
  }

  try {
    const user = await verifyFirebaseIdTokenWeb(request.headers.get('authorization'), env);
    if (!user) {
      return {
        ok: false,
        response: jsonResponse({ error: 'Please sign in with Google to use Telegram chat linking.' }, 401)
      };
    }
    return { ok: true, user };
  } catch (err: any) {
    return {
      ok: false,
      response: jsonResponse({ error: err?.message || 'Authentication verification failed.' }, 500)
    };
  }
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const method = request.method.toUpperCase();
  const subPath = getSubPath(context.params);

  // Public Telegram Bot webhook receiver (strictly gated by X-Telegram-Bot-Api-Secret-Token)
  if (subPath === 'webhook') {
    if (method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.' }, 405);
    }

    const clientIp = getClientIp(request);
    const rate = checkSlidingRateLimit('telegram-webhook', clientIp, {
      shortWindowMs: 10 * 1000,
      shortMax: 40,
      longWindowMs: 60 * 1000,
      longMax: 150
    });
    if (!rate.allowed) {
      return jsonResponse({ error: 'Too many webhook updates.' }, 429);
    }

    const secretHeader = request.headers.get('x-telegram-bot-api-secret-token');
    if (!verifyWebhookSecretConstantTime(secretHeader, env)) {
      return jsonResponse({ error: 'Invalid Telegram webhook secret token.' }, 401);
    }

    let update: any = null;
    try {
      update = await readJsonBody(request);
    } catch {
      return jsonResponse({ error: 'Invalid webhook payload.' }, 400);
    }

    const processingPromise = processTelegramUpdateCf(update, env).catch(err => {
      console.error('[Telegram CF Webhook] Update processing failed:', err?.message || err);
    });

    if (typeof context.waitUntil === 'function') {
      context.waitUntil(processingPromise);
    } else {
      await processingPromise;
    }
    return jsonResponse({ ok: true }, 200);
  }

  // All other routes require authenticated waTTson browser client
  const authResult = await requireClientAuth(request, env);
  if (!authResult.ok) return authResult.response;
  const { user } = authResult;
  const kv = getTelegramKv(env);

  if (subPath === 'status' && method === 'GET') {
    try {
      const status = await getTelegramStatusForUserCf(user.uid, env);
      return jsonResponse(status, 200);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to fetch Telegram status.' }, 500);
    }
  }

  if (subPath === 'pair' && method === 'POST') {
    if (!env.TELEGRAM_BOT_TOKEN?.trim()) {
      return jsonResponse({ error: 'TELEGRAM_BOT_TOKEN is not configured in Cloudflare Pages secrets.' }, 400);
    }
    if (!kv) {
      return jsonResponse(
        { error: 'TELEGRAM_KV namespace binding is missing in Cloudflare Pages (Settings → Bindings).' },
        503
      );
    }
    try {
      const { code, expiresAt } = await createPairingForUserCf(kv, user.uid);
      const { info } = await getTelegramBotInfoCf(env);
      const deepLink = info?.username ? `https://t.me/${info.username}?start=${code}` : null;
      return jsonResponse({ code, expiresAt, deepLink, bot: info }, 200);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to generate pairing code.' }, 500);
    }
  }

  if (subPath === 'hydrate' && method === 'POST') {
    try {
      const body = (await readJsonBody(request)) || {};
      if (kv) {
        const { link, context: coachCtx } = body;
        if (link && typeof link === 'object' && typeof link.chatId === 'string') {
          await hydrateUserLinkCf(kv, user.uid, {
            chatId: link.chatId,
            username: typeof link.username === 'string' ? link.username : undefined,
            firstName: typeof link.firstName === 'string' ? link.firstName : undefined,
            linkedAt: typeof link.linkedAt === 'string' ? link.linkedAt : undefined
          });
        }
        if (coachCtx && typeof coachCtx === 'object') {
          await updateUserContextCf(kv, user.uid, coachCtx);
        }
      }
      const status = await getTelegramStatusForUserCf(user.uid, env);
      return jsonResponse(status, 200);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to hydrate Telegram link.' }, 500);
    }
  }

  if (subPath === 'sync' && method === 'POST') {
    if (!kv) {
      return jsonResponse(
        { linked: false, link: null, messages: [], actions: [] },
        200
      );
    }
    try {
      const body = (await readJsonBody(request)) || {};
      const { context: coachCtx, ackMessageIds, ackActionIds, clearChat, notifyPlanUpdate, planChangeSummary, rideFeedback } = body;
      if (clearChat === true) {
        await clearConversationForUserCf(kv, user.uid);
      }
      let planNotified = false;
      if (coachCtx && typeof coachCtx === 'object') {
        const { context: updatedCtx, planChanged } = await updateUserContextCf(kv, user.uid, coachCtx);
        if (notifyPlanUpdate === true && planChanged) {
          try {
            planNotified = await notifyTelegramPlanUpdateCf(
              env,
              kv,
              user.uid,
              updatedCtx,
              typeof planChangeSummary === 'string' ? planChangeSummary : undefined
            );
          } catch (notifyErr: any) {
            console.error('[Telegram CF Sync] Plan update push failed:', notifyErr?.message || notifyErr);
          }
        }
      }
      let rideFeedbackNotified = false;
      if (rideFeedback && typeof rideFeedback === 'object') {
        try {
          rideFeedbackNotified = await notifyTelegramRideFeedbackCf(env, kv, user.uid, rideFeedback);
        } catch (rideErr: any) {
          console.error('[Telegram CF Sync] Ride feedback push failed:', rideErr?.message || rideErr);
        }
      }
      const drained = await drainQueuedUpdatesForUserCf(kv, user.uid, ackMessageIds, ackActionIds);
      const link = await getUserLinkCf(kv, user.uid);
      return jsonResponse({
        linked: Boolean(link),
        link: link
          ? {
              chatId: link.chatId,
              username: link.username,
              firstName: link.firstName,
              linkedAt: link.linkedAt
            }
          : null,
        messages: drained.messages,
        actions: drained.actions,
        planNotified,
        rideFeedbackNotified
      }, 200);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to sync with Telegram bridge.' }, 500);
    }
  }

  if (subPath === 'unlink' && method === 'POST') {
    try {
      if (kv) {
        await unlinkUserCf(kv, user.uid);
      }
      return jsonResponse({ ok: true }, 200);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to unlink Telegram.' }, 500);
    }
  }

  if (subPath === 'test' && method === 'POST') {
    if (!kv) {
      return jsonResponse(
        { error: 'TELEGRAM_KV namespace binding is missing in Cloudflare Pages.' },
        503
      );
    }
    try {
      const link = await getUserLinkCf(kv, user.uid);
      if (!link) {
        return jsonResponse({ error: 'No Telegram chat is currently linked to your account.' }, 400);
      }
      await sendTelegramMessageCf(
        env,
        link.chatId,
        'waTTson test message: You are connected via Webhook Mode! Reply here anytime to chat with your coach, or use /today and /week.'
      );
      return jsonResponse({ ok: true }, 200);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to send test message to Telegram.' }, 502);
    }
  }

  if (subPath === 'mode' && method === 'POST') {
    try {
      const body = (await readJsonBody(request)) || {};
      const { mode, webhookUrl } = body;
      if (mode !== 'polling' && mode !== 'webhook' && mode !== 'off') {
        return jsonResponse({ error: 'Invalid mode. Use "webhook" or "off".' }, 400);
      }
      if (mode === 'polling') {
        return jsonResponse(
          { error: 'Live Polling Mode is unavailable on serverless Cloudflare Pages. Use Webhook Mode instead.' },
          400
        );
      }
      if (mode === 'off') {
        await deleteTelegramWebhookCf(env);
      } else if (mode === 'webhook') {
        const originHeader = request.headers.get('origin') || new URL(request.url).origin;
        const targetUrl = typeof webhookUrl === 'string' && webhookUrl.trim().length > 0
          ? webhookUrl.trim()
          : `${originHeader}/api/telegram/webhook`;
        await configureTelegramWebhookCf(env, targetUrl);
      }
      const status = await getTelegramStatusForUserCf(user.uid, env);
      return jsonResponse(status, 200);
    } catch (err: any) {
      return jsonResponse({ error: err?.message || 'Failed to update Telegram transport mode.' }, 400);
    }
  }

  return jsonResponse({ error: `Unknown Telegram endpoint: /api/telegram/${subPath}` }, 404);
}
