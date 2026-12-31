import express from 'express';
import path from 'path';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import {
  executeLlmGenerate,
  executeLlmStream,
  getLlmStatusSnapshot,
  parseGeminiError
} from './lib/llmFallback';
import { verifyFirebaseIdToken, VerifiedFirebaseUser } from './lib/telegramAuth';
import {
  clearConversationForUser,
  configureTelegramWebhook,
  createPairingForUser,
  drainQueuedUpdatesForUser,
  getTelegramBotInfo,
  getTelegramStatusForUser,
  getUserLink,
  hydrateUserLink,
  notifyTelegramPlanUpdate,
  notifyTelegramRideFeedback,
  processTelegramUpdate,
  sendTelegramChatMessage,
  startTelegramPolling,
  stopTelegramPolling,
  unlinkUser,
  updateUserContext,
  verifyWebhookSecretHeader
} from './lib/telegramBridge';

const app = express();
app.set('trust proxy', 1); // Trust first proxy (Cloud Run / AI Studio)
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

// Security headers with Helmet (configured for iframe preview and popup OAuth compatibility)
app.use(
  helmet({
    contentSecurityPolicy: false,
    frameguard: false, // Critical: allows embedding in the AI Studio preview iframe
    crossOriginOpenerPolicy: false, // Allows Google Auth popups to communicate
    crossOriginResourcePolicy: false,
    crossOriginEmbedderPolicy: false
  })
);

// Reduced JSON body size limit from 15mb to 2mb to prevent memory exhaustion DoS
app.use(express.json({ limit: '2mb' }));

// Rate limiter for AI generations (prevents denial of wallet and LLM proxy abuse)
const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 50, // max 50 coaching generations per IP in 15 mins
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many coaching requests. Please take a breather and try again in a few minutes.' }
});

// Rate limiter for Intervals.icu outbound proxy
const proxyLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 120, // max 120 requests per minute
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Intervals.icu proxy rate limit exceeded. Please wait a moment.' }
});



// Security origin verification helper
const isAllowedOrigin = (req: express.Request): boolean => {
  const origin = req.headers.origin || req.headers.referer;
  const host = req.headers.host;
  
  // If an Origin or Referer header is present, strictly validate it
  if (origin) {
    try {
      const parsed = new URL(origin);
      const reqHost = (host || '').split(':')[0];
      const isAllowedHost = 
        (reqHost && parsed.hostname === reqHost) ||
        parsed.hostname === 'localhost' || 
        parsed.hostname === '127.0.0.1' || 
        parsed.hostname.endsWith('.run.app') || 
        parsed.hostname === 'wattson-coach.pages.dev' ||
        parsed.hostname.endsWith('.wattson-coach.pages.dev');
      return isAllowedHost;
    } catch {
      return false;
    }
  }

  // Only allow missing Origin/Referer for local development test requests, never for public hosts
  if (host && (host.startsWith('localhost') || host.startsWith('127.0.0.1'))) {
    return true;
  }

  return false;
};

const EXPECTED_APP_ID = 'c1b22b2d-9717-465e-bcf5-f44e5221095e';

// Server-side LLM availability & usage status endpoint
app.get('/api/llm/status', (req, res) => {
  const hasOriginOrReferer = Boolean(req.headers.origin || req.headers.referer);
  const secFetchSite = req.headers['sec-fetch-site'];
  if (hasOriginOrReferer && !isAllowedOrigin(req)) {
    return res.status(403).json({ error: 'Access denied: Invalid request origin.' });
  }
  if (!hasOriginOrReferer && secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return res.status(403).json({ error: 'Access denied: Cross-site request blocked.' });
  }
  const clientHeader = req.headers['x-wattson-client'];
  const appIdHeader = req.headers['x-wattson-app-id'];
  if (!clientHeader || appIdHeader !== EXPECTED_APP_ID) {
    return res.status(403).json({ error: 'Direct access forbidden. Requests must originate from the waTTson client.' });
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  const reqHost = typeof req.headers.host === 'string' ? req.headers.host.split(':')[0] : undefined;
  return res.json(getLlmStatusSnapshot(process.env, 'Node / Cloud Run', reqHost));
});

// Server-side multi-provider LLM endpoint (Google Gemini primary + external free-tier fallbacks)
app.post('/api/gemini/generate', aiLimiter, async (req, res) => {
  try {
    if (!isAllowedOrigin(req)) {
      return res.status(403).json({ error: 'Access denied: Invalid request origin.' });
    }

    const clientHeader = req.headers['x-wattson-client'];
    const appIdHeader = req.headers['x-wattson-app-id'];
    if (!clientHeader || appIdHeader !== EXPECTED_APP_ID) {
      return res.status(403).json({ error: 'Direct access forbidden. Requests must originate from the waTTson client.' });
    }

    const { params, options } = req.body || {};
    if (!params || typeof params !== 'object') {
      return res.status(400).json({ error: 'Invalid request: "params" object is required.' });
    }

    const payloadStr = JSON.stringify(params);
    if (payloadStr.length > 120000) {
      return res.status(413).json({ error: 'Payload too large. Prompt context exceeds allowable limit.' });
    }

    const result = await executeLlmGenerate(params, options, process.env);
    return res.json({ text: result.text, meta: result.meta });
  } catch (error: any) {
    const status = typeof error?.status === 'number' && error.status >= 400 && error.status < 600 ? error.status : 500;
    const message = error?.message || 'All configured LLM providers failed.';
    console.error('[LLM Generate] Error:', message);
    return res.status(status).json({ error: message });
  }
});

// Server-side multi-provider LLM Streaming API endpoint (SSE)
app.post('/api/gemini/stream', aiLimiter, async (req, res) => {
  try {
    if (!isAllowedOrigin(req)) {
      return res.status(403).json({ error: 'Access denied: Invalid request origin.' });
    }

    const clientHeader = req.headers['x-wattson-client'];
    const appIdHeader = req.headers['x-wattson-app-id'];
    if (!clientHeader || appIdHeader !== EXPECTED_APP_ID) {
      return res.status(403).json({ error: 'Direct access forbidden. Requests must originate from the waTTson client.' });
    }

    const { params, options } = req.body || {};
    if (!params || typeof params !== 'object') {
      return res.status(400).json({ error: 'Invalid request: "params" object is required.' });
    }

    const payloadStr = JSON.stringify(params);
    if (payloadStr.length > 120000) {
      return res.status(413).json({ error: 'Payload too large. Prompt context exceeds allowable limit.' });
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as any).flushHeaders === 'function') {
      (res as any).flushHeaders();
    }

    let isClientConnected = true;
    req.on('close', () => {
      isClientConnected = false;
    });

    try {
      await executeLlmStream(params, options, process.env, {
        isAborted: () => !isClientConnected,
        onText: (text) => {
          if (isClientConnected) {
            res.write(`data: ${JSON.stringify({ text })}\n\n`);
          }
        },
        onMeta: (meta) => {
          if (isClientConnected) {
            res.write(`data: ${JSON.stringify({ meta })}\n\n`);
          }
        }
      });

      if (isClientConnected) {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    } catch (streamErr: any) {
      if (isClientConnected) {
        const finalStatus = typeof streamErr?.status === 'number' ? streamErr.status : 500;
        const finalMessage = streamErr?.message || 'All configured LLM providers failed.';
        res.write(`data: ${JSON.stringify({ error: finalMessage, status: finalStatus })}\n\n`);
        res.end();
      }
    }
  } catch (error: any) {
    console.error('[LLM Stream] Unexpected error:', error);
    if (!res.headersSent) {
      const parsed = parseGeminiError(error);
      return res.status(parsed.status).json({ error: parsed.message });
    } else {
      res.write(`data: ${JSON.stringify({ error: error?.message || 'Internal server error' })}\n\n`);
      res.end();
    }
  }
});

// Rate limiters for Telegram bridge
const telegramWebhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook updates.' }
});

const telegramClientLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many Telegram sync requests.' }
});

// Reusable auth guard for waTTson browser client -> /api/telegram/*
const requireTelegramClientAuth = async (
  req: express.Request,
  res: express.Response
): Promise<VerifiedFirebaseUser | null> => {
  const hasOriginOrReferer = Boolean(req.headers.origin || req.headers.referer);
  const secFetchSite = req.headers['sec-fetch-site'];
  if (hasOriginOrReferer && !isAllowedOrigin(req)) {
    res.status(403).json({ error: 'Access denied: Invalid request origin.' });
    return null;
  }
  if (!hasOriginOrReferer && secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    res.status(403).json({ error: 'Access denied: Cross-site request blocked.' });
    return null;
  }
  const clientHeader = req.headers['x-wattson-client'];
  const appIdHeader = req.headers['x-wattson-app-id'];
  if (!clientHeader || appIdHeader !== EXPECTED_APP_ID) {
    res.status(403).json({ error: 'Direct access forbidden. Requests must originate from the waTTson client.' });
    return null;
  }

  try {
    const user = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user) {
      res.status(401).json({ error: 'Please sign in with Google to use Telegram chat linking.' });
      return null;
    }
    return user;
  } catch (err: any) {
    console.error('[Telegram Auth] Token verification error:', err?.message || err);
    res.status(500).json({ error: 'Authentication verification failed.' });
    return null;
  }
};

// Public Telegram Bot webhook receiver (strictly gated by X-Telegram-Bot-Api-Secret-Token)
app.post('/api/telegram/webhook', telegramWebhookLimiter, (req, res) => {
  if (!verifyWebhookSecretHeader(req.headers['x-telegram-bot-api-secret-token'], process.env)) {
    return res.status(401).json({ error: 'Invalid Telegram webhook secret token.' });
  }
  const update = req.body;
  res.status(200).json({ ok: true });
  void processTelegramUpdate(update, process.env).catch(err => {
    console.error('[Telegram Webhook] Update processing failed:', err?.message || err);
  });
});

// Authenticated Telegram status for signed-in rider
app.get('/api/telegram/status', telegramClientLimiter, async (req, res) => {
  const user = await requireTelegramClientAuth(req, res);
  if (!user) return;
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    const status = await getTelegramStatusForUser(user.uid, process.env);
    return res.json(status);
  } catch (err: any) {
    console.error('[Telegram Status] Error:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Failed to fetch Telegram status.' });
  }
});

// Generate single-use pairing code to link a Telegram private chat to this user
app.post('/api/telegram/pair', telegramClientLimiter, async (req, res) => {
  const user = await requireTelegramClientAuth(req, res);
  if (!user) return;
  try {
    if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) {
      return res.status(400).json({ error: 'TELEGRAM_BOT_TOKEN is not configured in server secrets yet.' });
    }
    const { code, expiresAt } = createPairingForUser(user.uid);
    const { info } = await getTelegramBotInfo(process.env);
    const deepLink = info?.username ? `https://t.me/${info.username}?start=${code}` : null;
    return res.json({ code, expiresAt, deepLink, bot: info });
  } catch (err: any) {
    console.error('[Telegram Pair] Error:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Failed to generate pairing code.' });
  }
});

// Restore saved link metadata & coaching context after page reload / server restart
app.post('/api/telegram/hydrate', telegramClientLimiter, async (req, res) => {
  const user = await requireTelegramClientAuth(req, res);
  if (!user) return;
  try {
    const { link, context } = req.body || {};
    if (link && typeof link === 'object' && typeof link.chatId === 'string') {
      hydrateUserLink(user.uid, {
        chatId: link.chatId,
        username: typeof link.username === 'string' ? link.username : undefined,
        firstName: typeof link.firstName === 'string' ? link.firstName : undefined,
        linkedAt: typeof link.linkedAt === 'string' ? link.linkedAt : undefined
      });
    }
    if (context && typeof context === 'object') {
      updateUserContext(user.uid, context);
    }
    const status = await getTelegramStatusForUser(user.uid, process.env);
    return res.json(status);
  } catch (err: any) {
    console.error('[Telegram Hydrate] Error:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Failed to hydrate Telegram link.' });
  }
});

// Bidirectional sync: push updated coaching context & pull queued Telegram messages/actions
app.post('/api/telegram/sync', telegramClientLimiter, async (req, res) => {
  const user = await requireTelegramClientAuth(req, res);
  if (!user) return;
  try {
    const { context, ackMessageIds, ackActionIds, clearChat, notifyPlanUpdate, planChangeSummary, rideFeedback } = req.body || {};
    if (clearChat === true) {
      clearConversationForUser(user.uid);
    }
    let planNotified = false;
    if (context && typeof context === 'object') {
      const { context: updatedCtx, planChanged } = updateUserContext(user.uid, context);
      if (notifyPlanUpdate === true && planChanged) {
        try {
          planNotified = await notifyTelegramPlanUpdate(
            process.env,
            user.uid,
            updatedCtx,
            typeof planChangeSummary === 'string' ? planChangeSummary : undefined
          );
        } catch (notifyErr: any) {
          console.error('[Telegram Sync] Plan update push failed:', notifyErr?.message || notifyErr);
        }
      }
    }
    let rideFeedbackNotified = false;
    if (rideFeedback && typeof rideFeedback === 'object') {
      try {
        rideFeedbackNotified = await notifyTelegramRideFeedback(process.env, user.uid, rideFeedback);
      } catch (rideErr: any) {
        console.error('[Telegram Sync] Ride feedback push failed:', rideErr?.message || rideErr);
      }
    }
    const drained = drainQueuedUpdatesForUser(user.uid, ackMessageIds, ackActionIds);
    const link = getUserLink(user.uid);
    return res.json({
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
    });
  } catch (err: any) {
    console.error('[Telegram Sync] Error:', err?.message || err);
    return res.status(500).json({ error: err?.message || 'Failed to sync with Telegram bridge.' });
  }
});

// Unlink the current user's Telegram chat
app.post('/api/telegram/unlink', telegramClientLimiter, async (req, res) => {
  const user = await requireTelegramClientAuth(req, res);
  if (!user) return;
  try {
    unlinkUser(user.uid);
    return res.json({ ok: true });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to unlink Telegram.' });
  }
});

// Send a real test message to the user's linked Telegram chat
app.post('/api/telegram/test', telegramClientLimiter, async (req, res) => {
  const user = await requireTelegramClientAuth(req, res);
  if (!user) return;
  try {
    const link = getUserLink(user.uid);
    if (!link) {
      return res.status(400).json({ error: 'No Telegram chat is currently linked to your account.' });
    }
    await sendTelegramChatMessage(
      process.env,
      link.chatId,
      'waTTson test message: You are connected! Reply here anytime to chat with your coach, or use /today and /week.'
    );
    return res.json({ ok: true });
  } catch (err: any) {
    console.error('[Telegram Test] Error:', err?.message || err);
    return res.status(502).json({ error: err?.message || 'Failed to send test message to Telegram.' });
  }
});

// Switch Telegram transport between polling (best for dev/preview), webhook (public HTTPS), or off
app.post('/api/telegram/mode', telegramClientLimiter, async (req, res) => {
  const user = await requireTelegramClientAuth(req, res);
  if (!user) return;
  try {
    const { mode, webhookUrl } = req.body || {};
    if (mode !== 'polling' && mode !== 'webhook' && mode !== 'off') {
      return res.status(400).json({ error: 'Invalid mode. Use "polling", "webhook", or "off".' });
    }
    if (mode === 'polling') {
      if (!process.env.TELEGRAM_BOT_TOKEN?.trim()) {
        return res.status(400).json({ error: 'TELEGRAM_BOT_TOKEN is not configured in server secrets yet.' });
      }
      startTelegramPolling(process.env);
    } else if (mode === 'off') {
      stopTelegramPolling();
    } else if (mode === 'webhook') {
      const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      const fallbackUrl = originHeader ? `${originHeader}/api/telegram/webhook` : '';
      const targetUrl = typeof webhookUrl === 'string' && webhookUrl.trim().length > 0
        ? webhookUrl.trim()
        : fallbackUrl;
      if (!targetUrl) {
        return res.status(400).json({ error: 'A public HTTPS webhook URL is required.' });
      }
      await configureTelegramWebhook(process.env, targetUrl);
    }
    const status = await getTelegramStatusForUser(user.uid, process.env);
    return res.json(status);
  } catch (err: any) {
    console.error('[Telegram Mode] Error:', err?.message || err);
    return res.status(400).json({ error: err?.message || 'Failed to update Telegram transport mode.' });
  }
});

// Strava Auth
app.get('/api/auth/strava/url', (req, res) => {
  const redirectUri = `${req.headers.referer || process.env.APP_URL}/auth/strava/callback`;
  const params = new URLSearchParams({
    client_id: process.env.STRAVA_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'activity:read,activity:write',
  });
  res.json({ url: `https://www.strava.com/oauth/authorize?${params}` });
});

// Intervals.icu Auth
app.get('/api/auth/intervals/url', (req, res) => {
  const redirectUri = `${req.headers.referer || process.env.APP_URL}/auth/intervals/callback`;
  const params = new URLSearchParams({
    client_id: process.env.INTERVALS_CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'read,write',
  });
  res.json({ url: `https://intervals.icu/oauth/authorize?${params}` });
});

// Callback handler
app.get(['/auth/strava/callback', '/auth/intervals/callback'], async (req, res) => {
  res.send(`
    <html>
      <body>
        <script>
          if (window.opener) {
            window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', code: ${JSON.stringify(String(req.query.code || ''))}, provider: ${JSON.stringify(req.path.includes('strava') ? 'strava' : 'intervals')} }, '*');
            window.close();
          } else {
            window.location.href = '/';
          }
        </script>
        <p>Authentication successful. This window should close automatically.</p>
      </body>
    </html>
  `);
});

// Proxy for intervals.icu requests (hardened against SSRF, path traversal & abuse)
app.use('/api/intervals-proxy', proxyLimiter, async (req, res) => {
  try {
    const rawSubPath = req.url.startsWith('/') ? req.url : `/${req.url}`;

    // Validate path against traversal, protocol injection, or non-API targets
    if (
      rawSubPath.includes('..') ||
      rawSubPath.includes('@') ||
      rawSubPath.includes('\\') ||
      rawSubPath.startsWith('//') ||
      rawSubPath.startsWith('/http:') ||
      rawSubPath.startsWith('/https:')
    ) {
      return res.status(400).json({ error: 'Invalid proxy path syntax.' });
    }

    // Only allow verified Intervals.icu API endpoints
    if (!rawSubPath.startsWith('/api/')) {
      return res.status(403).json({ error: 'Proxy access restricted to Intervals.icu /api/* endpoints.' });
    }

    const targetUrl = `https://intervals.icu${rawSubPath}`;

    // Filter headers to only forward safe request headers
    const safeForwardHeaders: Record<string, string> = {};
    const blockedHeaders = ['host', 'origin', 'referer', 'cookie', 'content-length', 'connection', 'x-forwarded-for'];
    for (const [key, value] of Object.entries(req.headers)) {
      if (!blockedHeaders.includes(key.toLowerCase()) && typeof value === 'string') {
        safeForwardHeaders[key] = value;
      }
    }

    const bodyMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
    let bodyData: any = undefined;
    if (bodyMethods.includes(req.method.toUpperCase()) && req.body && Object.keys(req.body).length > 0) {
      bodyData = JSON.stringify(req.body);
      safeForwardHeaders['content-type'] = 'application/json';
    }

    // Fetch with a 25s timeout to prevent thread hanging
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 25000);

    const response = await fetch(targetUrl, {
      method: req.method,
      headers: safeForwardHeaders,
      body: bodyData,
      signal: controller.signal
    }).finally(() => clearTimeout(timeoutId));

    res.status(response.status);
    response.headers.forEach((value, name) => {
      if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(name.toLowerCase())) {
        res.setHeader(name, value);
      }
    });

    const dataBuffer = await response.arrayBuffer();
    return res.send(Buffer.from(dataBuffer));
  } catch (error: any) {
    if (error.name === 'AbortError') {
      return res.status(504).json({ error: 'Intervals.icu gateway timeout' });
    }
    console.error('[Intervals Proxy] Error:', error);
    return res.status(502).json({ error: error?.message || 'Failed to proxy request to intervals.icu' });
  }
});

// Dev vs Production static handling
const startServer = async () => {
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
};

startServer().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
