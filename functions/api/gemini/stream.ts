import { GoogleGenAI } from '@google/genai';
import {
  ALLOWED_GEMINI_MODELS,
  buildSafeModelConfig,
  checkSlidingRateLimit,
  clearModelCooldown,
  getClientIp,
  getOrderedModels,
  markModelRateLimited,
  validateOrigin,
  validateWattsonClient
} from '../../../lib/cfProxyHelpers';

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

    const apiKey = (context.env.GEMINI_API_KEY || context.env.API_KEY || '').trim();
    if (!apiKey) {
      return new Response(
        JSON.stringify({
          error: 'Server configuration error: GEMINI_API_KEY is not set in Cloudflare Pages environment variables.'
        }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build'
        }
      }
    });

    const models = getOrderedModels(options?.preferFlashLite);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let streamStarted = false;
        let lastError: any = null;
        let authErrorMessage: string | null = null;

        for (const model of models) {
          if (!(ALLOWED_GEMINI_MODELS as readonly string[]).includes(model)) continue;
          try {
            const safeConfig = buildSafeModelConfig(model, params, options);

            const responseStream = await ai.models.generateContentStream({
              ...(params || {}),
              model,
              config: safeConfig
            });

            let modelEmittedText = false;
            for await (const chunk of responseStream) {
              const text = chunk.text;
              if (text && text.length > 0) {
                streamStarted = true;
                modelEmittedText = true;
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ text })}\n\n`));
              }
            }

            if (!modelEmittedText) {
              throw new Error(`Model ${model} completed without emitting text.`);
            }

            clearModelCooldown(model);
            controller.enqueue(encoder.encode('data: [DONE]\n\n'));
            controller.close();
            return;
          } catch (err: any) {
            lastError = err;
            const raw = err?.message || '';
            if (
              err?.status === 401 ||
              raw.includes('API key not valid') ||
              raw.includes('API_KEY_INVALID') ||
              raw.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
              raw.includes('UNAUTHENTICATED')
            ) {
              authErrorMessage = 'The Gemini API key is invalid or unsupported. Please select or verify a valid Gemini API key in Settings > Secrets.';
              break;
            }
            if (err?.status === 403 || raw.includes('PERMISSION_DENIED')) {
              authErrorMessage = 'Gemini API permission denied. Please verify your API key in Settings > Secrets.';
              break;
            }
            if (err?.status === 429 || err?.code === 429 || /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(raw)) {
              markModelRateLimited(model);
            }
            if (streamStarted) {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: err?.message || 'Stream interrupted.' })}\n\n`));
              controller.close();
              return;
            }
          }
        }

        if (!streamStarted) {
          const finalMsg = authErrorMessage || lastError?.message || 'All Gemini models failed.';
          const finalStatus = authErrorMessage
            ? 403
            : (lastError?.status === 429 || /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(finalMsg) ? 429 : (lastError?.status || 500));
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
