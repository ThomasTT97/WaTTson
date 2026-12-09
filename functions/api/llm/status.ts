import { validateOrigin, validateWattsonClient } from '../../../lib/cfProxyHelpers';
import { getLlmStatusSnapshot } from '../../../lib/llmFallback';

interface PagesContext {
  request: Request;
  env: Record<string, string>;
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const hasOriginOrReferer = Boolean(context.request.headers.get('origin') || context.request.headers.get('referer'));
  const secFetchSite = context.request.headers.get('sec-fetch-site');
  if (hasOriginOrReferer) {
    const originCheck = validateOrigin(context.request);
    if (!originCheck.ok) return originCheck.response;
  } else if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return new Response(
      JSON.stringify({ error: 'Access denied: Cross-site request blocked.' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const clientCheck = validateWattsonClient(context.request);
  if (clientCheck) return clientCheck;

  const requestHost = (() => {
    try {
      return new URL(context.request.url).hostname;
    } catch {
      return undefined;
    }
  })();

  const snapshot = getLlmStatusSnapshot(context.env, 'Cloudflare Pages', requestHost);
  return new Response(JSON.stringify(snapshot), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      'Pragma': 'no-cache'
    }
  });
}
