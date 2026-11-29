import { checkSlidingRateLimit, getClientIp, validateOrigin } from '../../../lib/cfProxyHelpers';

interface PagesContext {
  request: Request;
  env: Record<string, string>;
  params: {
    path?: string | string[];
  };
}

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 25000;
const PROXY_RATE_LIMITS = {
  shortWindowMs: 60 * 1000,
  shortMax: 120,
  longWindowMs: 15 * 60 * 1000,
  longMax: 600
};

export async function onRequest(context: PagesContext): Promise<Response> {
  const originCheck = validateOrigin(context.request);
  if (!originCheck.ok) return originCheck.response;

  const corsHeaders: Record<string, string> = originCheck.origin
    ? {
        'Access-Control-Allow-Origin': originCheck.origin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
        'Vary': 'Origin'
      }
    : {};

  if (context.request.method.toUpperCase() === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders,
        'Access-Control-Max-Age': '86400'
      }
    });
  }

  const rateCheck = checkSlidingRateLimit('intervals-proxy', getClientIp(context.request), PROXY_RATE_LIMITS);
  if (!rateCheck.allowed) {
    return new Response(
      JSON.stringify({ error: 'Intervals.icu proxy rate limit exceeded. Please wait a moment.' }),
      {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'Retry-After': String(rateCheck.retryAfterSec || 60),
          ...corsHeaders
        }
      }
    );
  }

  try {
    const url = new URL(context.request.url);
    let subPath = url.pathname.replace(/^\/api\/intervals-proxy/, '') || '/';
    if (!subPath.startsWith('/')) {
      subPath = `/${subPath}`;
    }
    const fullQuery = url.search;

    if (
      subPath.includes('..') ||
      subPath.includes('@') ||
      subPath.includes('\\') ||
      subPath.startsWith('//') ||
      subPath.startsWith('/http:') ||
      subPath.startsWith('/https:')
    ) {
      return new Response(JSON.stringify({ error: 'Invalid proxy path syntax.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json', ...corsHeaders }
      });
    }

    if (!subPath.startsWith('/api/')) {
      return new Response(JSON.stringify({ error: 'Proxy access restricted to Intervals.icu /api/* endpoints.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json', ...corsHeaders }
      });
    }

    const targetUrl = `https://intervals.icu${subPath}${fullQuery}`;

    const forwardHeaders = new Headers();
    const blockedHeaders = [
      'host',
      'origin',
      'referer',
      'cookie',
      'content-length',
      'connection',
      'cf-ray',
      'cf-connecting-ip',
      'cf-ipcountry',
      'cf-visitor',
      'x-forwarded-for',
      'x-forwarded-proto',
      'x-forwarded-host',
      'x-real-ip'
    ];

    context.request.headers.forEach((value, key) => {
      if (!blockedHeaders.includes(key.toLowerCase())) {
        forwardHeaders.set(key, value);
      }
    });

    const method = context.request.method.toUpperCase();
    let body: ArrayBuffer | undefined = undefined;
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const contentLength = Number(context.request.headers.get('content-length') || 0);
      if (contentLength > MAX_BODY_BYTES) {
        return new Response(JSON.stringify({ error: 'Request payload too large.' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json', ...corsHeaders }
        });
      }
      body = await context.request.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES) {
        return new Response(JSON.stringify({ error: 'Request payload too large.' }), {
          status: 413,
          headers: { 'Content-Type': 'application/json', ...corsHeaders }
        });
      }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

    let upstreamResponse: Response;
    try {
      upstreamResponse = await fetch(targetUrl, {
        method,
        headers: forwardHeaders,
        body: body && body.byteLength > 0 ? body : undefined,
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeoutId);
    }

    const responseHeaders = new Headers();
    upstreamResponse.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (!['set-cookie', 'access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers', 'content-encoding', 'transfer-encoding', 'content-length'].includes(lower)) {
        responseHeaders.set(key, value);
      }
    });
    Object.entries(corsHeaders).forEach(([k, v]) => responseHeaders.set(k, v));

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders
    });
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      return new Response(JSON.stringify({ error: 'Intervals.icu gateway timeout' }), {
        status: 504,
        headers: { 'Content-Type': 'application/json', ...corsHeaders }
      });
    }
    return new Response(JSON.stringify({ error: error?.message || 'Failed to proxy request to intervals.icu' }), {
      status: 502,
      headers: { 'Content-Type': 'application/json', ...corsHeaders }
    });
  }
}
