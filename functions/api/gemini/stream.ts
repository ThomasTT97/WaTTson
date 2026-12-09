import {
  checkSlidingRateLimit,
  getClientIp,
  validateOrigin,
  validateWattsonClient
} from '../../../lib/cfProxyHelpers';
import { executeLlmStream } from '../../../lib/llmFallback';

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

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          await executeLlmStream(params, options, context.env, {
            onText: (text) => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`));
            },
            onMeta: (meta) => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ meta })}\n\n`));
            }
          });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        } catch (err: any) {
          const finalMsg = err?.message || 'All configured LLM providers failed.';
          const finalStatus = typeof err?.status === 'number' ? err.status : 500;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: finalMsg, status: finalStatus })}\n\n`));
          controller.close();
        }
      }
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      }
    });
  } catch (error: any) {
    return new Response(
      JSON.stringify({ error: error?.message || 'Internal server error' }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
}
