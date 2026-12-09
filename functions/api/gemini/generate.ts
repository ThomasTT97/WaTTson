import {
  checkSlidingRateLimit,
  getClientIp,
  validateOrigin,
  validateWattsonClient
} from '../../../lib/cfProxyHelpers';
import { executeLlmGenerate } from '../../../lib/llmFallback';

interface PagesContext {
  request: Request;
  env: Record<string, string>;
  params: Record<string, string | string[]>;
}

const GEMINI_RATE_LIMITS = {
  shortWindowMs: 60 * 1000,
  shortMax: 25,
  longWindowMs: 15 * 60 * 1000,
  longMax: 60
};

export async function onRequestPost(context: PagesContext): Promise<Response> {
  try {
    const originCheck = validateOrigin(context.request);
    if (!originCheck.ok) return originCheck.response;

    const clientCheck = validateWattsonClient(context.request);
    if (clientCheck) return clientCheck;

    const rateCheck = checkSlidingRateLimit('gemini', getClientIp(context.request), GEMINI_RATE_LIMITS);
    if (!rateCheck.allowed) {
      return new Response(
        JSON.stringify({ error: 'Too many coaching requests. Please take a breather and try again shortly.' }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': String(rateCheck.retryAfterSec || 60)
          }
        }
      );
    }

    const body = (await context.request.json()) as any;
    const { params, options } = body || {};

    if (!params || typeof params !== 'object') {
      return new Response(
        JSON.stringify({ error: 'Invalid request: "params" object is required.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const payloadStr = JSON.stringify(params);
    if (payloadStr.length > 120000) {
      return new Response(
        JSON.stringify({ error: 'Payload too large. Prompt context exceeds allowable limit.' }),
        { status: 413, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const result = await executeLlmGenerate(params, options, context.env);
    return new Response(
      JSON.stringify({ text: result.text, meta: result.meta }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (error: any) {
    const statusCode = typeof error?.status === 'number' && error.status >= 400 && error.status < 600
      ? error.status
      : 500;
    return new Response(
      JSON.stringify({ error: error?.message || 'Internal server error' }),
      { status: statusCode, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
