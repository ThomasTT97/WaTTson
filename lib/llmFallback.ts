import { GoogleGenAI, ThinkingLevel } from '@google/genai';

export type LlmProviderId = 'google' | 'groq' | 'cerebras' | 'mistral' | 'openrouter' | 'github';

export interface LlmModelSpec {
  id: string;
  provider: LlmProviderId;
  providerLabel: string;
  displayName: string;
  envKeys: string[];
  primaryEnvVar: string;
  endpoint?: string;
  tierLabel: string;
  supportsJsonObject: boolean;
  notes: string;
}

export interface LlmModelTelemetry {
  cooldownUntil: number;
  successCount: number;
  errorCount: number;
  lastUsedAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
}

export interface LlmExecutionMeta {
  provider: LlmProviderId;
  providerLabel: string;
  model: string;
  displayName: string;
  fallbackUsed: boolean;
  attemptCount: number;
  latencyMs: number;
  timestamp: number;
}

export interface LlmModelStatusItem {
  priority: number;
  id: string;
  provider: LlmProviderId;
  providerLabel: string;
  displayName: string;
  envVar: string;
  configured: boolean;
  tierLabel: string;
  status: 'ready' | 'cooldown' | 'unconfigured';
  cooldownRemainingSec: number;
  successCount: number;
  errorCount: number;
  lastUsedAt: number | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  isCurrentlyActive: boolean;
}

export interface LlmStatusSnapshot {
  checkedAt: number;
  runtime?: string;
  totalModels: number;
  configuredModels: number;
  readyModels: number;
  configuredProviders: LlmProviderId[];
  lastUsed: {
    provider: LlmProviderId;
    providerLabel: string;
    model: string;
    displayName: string;
    timestamp: number;
    latencyMs: number | null;
    fallbackUsed: boolean;
  } | null;
  models: LlmModelStatusItem[];
}

export const LLM_FALLBACK_CHAIN: LlmModelSpec[] = [
  {
    id: 'gemini-3.1-flash-lite',
    provider: 'google',
    providerLabel: 'Google Gemini',
    displayName: 'Gemini 3.1 Flash Lite',
    envKeys: ['GEMINI_API_KEY', 'API_KEY'],
    primaryEnvVar: 'GEMINI_API_KEY',
    tierLabel: 'Free Tier',
    supportsJsonObject: true,
    notes: 'Primary ultra-fast coaching model'
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'google',
    providerLabel: 'Google Gemini',
    displayName: 'Gemini 4 Hydrogen',
    envKeys: ['GEMINI_API_KEY', 'API_KEY'],
    primaryEnvVar: 'GEMINI_API_KEY',
    tierLabel: 'Free Tier',
    supportsJsonObject: true,
    notes: 'Primary reasoning fallback'
  },
  {
    id: 'llama-3.3-70b-versatile',
    provider: 'groq',
    providerLabel: 'Groq',
    displayName: 'Llama 3.3 70B Versatile',
    envKeys: ['GROQ_API_KEY', 'API_Groq', 'API_GROQ', 'GROQ_KEY'],
    primaryEnvVar: 'GROQ_API_KEY',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    tierLabel: 'Free Tier',
    supportsJsonObject: true,
    notes: 'High-speed LPU inference'
  },
  {
    id: 'llama-3.1-8b-instant',
    provider: 'groq',
    providerLabel: 'Groq',
    displayName: 'Llama 3.1 8B Instant',
    envKeys: ['GROQ_API_KEY', 'API_Groq', 'API_GROQ', 'GROQ_KEY'],
    primaryEnvVar: 'GROQ_API_KEY',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    tierLabel: 'Free Tier',
    supportsJsonObject: true,
    notes: 'Low-latency Groq fallback'
  },
  {
    id: 'llama-3.3-70b',
    provider: 'cerebras',
    providerLabel: 'Cerebras',
    displayName: 'Llama 3.3 70B',
    envKeys: ['CEREBRAS_API_KEY'],
    primaryEnvVar: 'CEREBRAS_API_KEY',
    endpoint: 'https://api.cerebras.ai/v1/chat/completions',
    tierLabel: 'Free Tier',
    supportsJsonObject: true,
    notes: 'Wafer-scale fast inference'
  },
  {
    id: 'mistral-small-latest',
    provider: 'mistral',
    providerLabel: 'Mistral AI',
    displayName: 'Mistral Small',
    envKeys: ['MISTRAL_API_KEY'],
    primaryEnvVar: 'MISTRAL_API_KEY',
    endpoint: 'https://api.mistral.ai/v1/chat/completions',
    tierLabel: 'Free Tier',
    supportsJsonObject: true,
    notes: 'Mistral Experiment free tier'
  },
  {
    id: 'meta-llama/llama-3.3-70b-instruct:free',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    displayName: 'Llama 3.3 70B Instruct (:free)',
    envKeys: ['OPENROUTER_API_KEY'],
    primaryEnvVar: 'OPENROUTER_API_KEY',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    tierLabel: 'Free Tier',
    supportsJsonObject: false,
    notes: 'OpenRouter free community route'
  },
  {
    id: 'qwen/qwen-2.5-72b-instruct:free',
    provider: 'openrouter',
    providerLabel: 'OpenRouter',
    displayName: 'Qwen 2.5 72B Instruct (:free)',
    envKeys: ['OPENROUTER_API_KEY'],
    primaryEnvVar: 'OPENROUTER_API_KEY',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    tierLabel: 'Free Tier',
    supportsJsonObject: false,
    notes: 'OpenRouter secondary free route'
  },
  {
    id: 'gpt-4o-mini',
    provider: 'github',
    providerLabel: 'GitHub Models',
    displayName: 'GPT-4o mini',
    envKeys: ['GITHUB_MODELS_TOKEN', 'GITHUB_TOKEN'],
    primaryEnvVar: 'GITHUB_MODELS_TOKEN',
    endpoint: 'https://models.inference.ai.azure.com/chat/completions',
    tierLabel: 'Free Tier',
    supportsJsonObject: true,
    notes: 'GitHub Models free rate-limited tier'
  }
];

const MODEL_COOLDOWN_MS = 60 * 1000;
const AUTH_COOLDOWN_MS = 5 * 60 * 1000;
const modelTelemetry = new Map<string, LlmModelTelemetry>();

let lastExecutionMeta: LlmExecutionMeta | null = null;

const getTelemetryKey = (spec: LlmModelSpec) => `${spec.provider}:${spec.id}`;

const getOrCreateTelemetry = (spec: LlmModelSpec): LlmModelTelemetry => {
  const key = getTelemetryKey(spec);
  let entry = modelTelemetry.get(key);
  if (!entry) {
    entry = {
      cooldownUntil: 0,
      successCount: 0,
      errorCount: 0,
      lastUsedAt: null,
      lastLatencyMs: null,
      lastError: null
    };
    modelTelemetry.set(key, entry);
  }
  return entry;
};

export const resolveProviderApiKey = (
  spec: LlmModelSpec,
  env: Record<string, string | undefined>
): string | undefined => {
  const sources: Array<Record<string, string | undefined>> = [];
  if (env && typeof env === 'object') {
    sources.push(env);
  }
  if (typeof process !== 'undefined' && process?.env && process.env !== env) {
    sources.push(process.env);
  }

  for (const source of sources) {
    for (const keyName of spec.envKeys) {
      const val = source[keyName];
      if (typeof val === 'string' && val.trim().length > 0) {
        return val.trim();
      }
    }
  }

  const normalizedTargets = new Set(spec.envKeys.map(k => k.trim().toLowerCase()));
  for (const source of sources) {
    try {
      for (const actualKey of Object.keys(source)) {
        if (normalizedTargets.has(actualKey.trim().toLowerCase())) {
          const val = source[actualKey];
          if (typeof val === 'string' && val.trim().length > 0) {
            return val.trim();
          }
        }
      }
    } catch {}
  }

  return undefined;
};

const getOrderedChain = (
  env: Record<string, string | undefined>,
  options?: { preferFlashLite?: boolean; preferredModel?: string }
): Array<{ spec: LlmModelSpec; apiKey: string }> => {
  const ordered = [...LLM_FALLBACK_CHAIN];
  if (options?.preferFlashLite === false) {
    const idxFlash = ordered.findIndex(m => m.id === 'gemini-3.1-flash-lite');
    const idxHydro = ordered.findIndex(m => m.id === 'gemini-4-hydrogen');
    if (idxFlash !== -1 && idxHydro !== -1 && idxFlash < idxHydro) {
      const tmp = ordered[idxFlash];
      ordered[idxFlash] = ordered[idxHydro];
      ordered[idxHydro] = tmp;
    }
  }

  const configured: Array<{ spec: LlmModelSpec; apiKey: string }> = [];
  for (const spec of ordered) {
    const apiKey = resolveProviderApiKey(spec, env);
    if (apiKey) {
      configured.push({ spec, apiKey });
    }
  }

  const now = Date.now();
  const baseChain = [
    ...configured.filter(({ spec }) => getOrCreateTelemetry(spec).cooldownUntil <= now),
    ...configured.filter(({ spec }) => getOrCreateTelemetry(spec).cooldownUntil > now)
  ];

  const preferredId = options?.preferredModel?.trim();
  if (preferredId && preferredId !== 'auto') {
    const preferredIdx = baseChain.findIndex(({ spec }) => spec.id === preferredId);
    if (preferredIdx > 0) {
      const [chosen] = baseChain.splice(preferredIdx, 1);
      baseChain.unshift(chosen);
    }
  }

  return baseChain;
};

const recordModelSuccess = (
  spec: LlmModelSpec,
  latencyMs: number,
  fallbackUsed: boolean,
  attemptCount: number
): LlmExecutionMeta => {
  const t = getOrCreateTelemetry(spec);
  const now = Date.now();
  t.cooldownUntil = 0;
  t.successCount += 1;
  t.lastUsedAt = now;
  t.lastLatencyMs = latencyMs;
  t.lastError = null;

  const meta: LlmExecutionMeta = {
    provider: spec.provider,
    providerLabel: spec.providerLabel,
    model: spec.id,
    displayName: spec.displayName,
    fallbackUsed,
    attemptCount,
    latencyMs,
    timestamp: now
  };
  lastExecutionMeta = meta;
  return meta;
};

const recordModelFailure = (
  spec: LlmModelSpec,
  message: string,
  cooldownMs: number
) => {
  const t = getOrCreateTelemetry(spec);
  t.errorCount += 1;
  t.lastError = message.slice(0, 220);
  if (cooldownMs > 0) {
    t.cooldownUntil = Date.now() + cooldownMs;
  }
};

export const getLlmStatusSnapshot = (
  env: Record<string, string | undefined>,
  runtime?: string
): LlmStatusSnapshot => {
  const now = Date.now();
  const configuredProviderSet = new Set<LlmProviderId>();

  const models: LlmModelStatusItem[] = LLM_FALLBACK_CHAIN.map((spec, idx) => {
    const configured = Boolean(resolveProviderApiKey(spec, env));
    if (configured) configuredProviderSet.add(spec.provider);

    const t = getOrCreateTelemetry(spec);
    const cooldownRemainingSec = configured && t.cooldownUntil > now
      ? Math.max(1, Math.ceil((t.cooldownUntil - now) / 1000))
      : 0;

    let status: 'ready' | 'cooldown' | 'unconfigured' = 'unconfigured';
    if (configured) {
      status = cooldownRemainingSec > 0 ? 'cooldown' : 'ready';
    }

    const isCurrentlyActive = Boolean(
      lastExecutionMeta &&
      lastExecutionMeta.provider === spec.provider &&
      lastExecutionMeta.model === spec.id
    );

    return {
      priority: idx + 1,
      id: spec.id,
      provider: spec.provider,
      providerLabel: spec.providerLabel,
      displayName: spec.displayName,
      envVar: spec.primaryEnvVar,
      configured,
      tierLabel: spec.tierLabel,
      status,
      cooldownRemainingSec,
      successCount: t.successCount,
      errorCount: t.errorCount,
      lastUsedAt: t.lastUsedAt,
      lastLatencyMs: t.lastLatencyMs,
      lastError: t.lastError,
      isCurrentlyActive
    };
  });

  return {
    checkedAt: now,
    ...(runtime ? { runtime } : {}),
    totalModels: models.length,
    configuredModels: models.filter(m => m.configured).length,
    readyModels: models.filter(m => m.status === 'ready').length,
    configuredProviders: Array.from(configuredProviderSet),
    lastUsed: lastExecutionMeta
      ? {
          provider: lastExecutionMeta.provider,
          providerLabel: lastExecutionMeta.providerLabel,
          model: lastExecutionMeta.model,
          displayName: lastExecutionMeta.displayName,
          timestamp: lastExecutionMeta.timestamp,
          latencyMs: lastExecutionMeta.latencyMs,
          fallbackUsed: lastExecutionMeta.fallbackUsed
        }
      : null,
    models
  };
};

export const parseGeminiError = (err: any): { status: number; message: string; isAuthError: boolean } => {
  let status = typeof err?.status === 'number' ? err.status : (typeof err?.code === 'number' ? err.code : 500);
  const rawMessage = err?.message || 'Gemini model request failed.';
  let cleanMessage = rawMessage;
  let isAuthError = false;

  if (typeof rawMessage === 'string') {
    try {
      const parsed = JSON.parse(rawMessage);
      const apiErr = parsed?.error || parsed;
      const apiMessage = apiErr?.message || '';
      const apiStatus = apiErr?.status;
      const details = Array.isArray(apiErr?.details) ? apiErr.details : [];
      const reason = details.find((d: any) => d?.reason)?.reason || '';

      if (
        reason === 'API_KEY_INVALID' ||
        reason === 'ACCESS_TOKEN_TYPE_UNSUPPORTED' ||
        apiStatus === 'UNAUTHENTICATED' ||
        status === 401 ||
        apiMessage.includes('API key not valid') ||
        apiMessage.includes('API_KEY_INVALID')
      ) {
        status = status === 401 ? 401 : 400;
        cleanMessage = 'The Gemini API key is invalid or unsupported. Please select or verify a valid Gemini API key in Settings > Secrets.';
        isAuthError = true;
      } else if (apiStatus === 'PERMISSION_DENIED' || status === 403) {
        status = 403;
        cleanMessage = 'Gemini API permission denied. Please verify your API key in Settings > Secrets.';
        isAuthError = true;
      } else if (apiStatus === 'RESOURCE_EXHAUSTED' || status === 429) {
        status = 429;
        cleanMessage = 'Gemini API quota exceeded. Please try again shortly or check your billing tier in Settings > Secrets.';
      } else if (apiMessage) {
        cleanMessage = apiMessage;
      }
    } catch {
      if (
        rawMessage.includes('API key not valid') ||
        rawMessage.includes('API_KEY_INVALID') ||
        rawMessage.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
        rawMessage.includes('UNAUTHENTICATED') ||
        status === 401
      ) {
        status = status === 401 ? 401 : 400;
        cleanMessage = 'The Gemini API key is invalid or unsupported. Please select or verify a valid Gemini API key in Settings > Secrets.';
        isAuthError = true;
      } else if (rawMessage.includes('PERMISSION_DENIED') || status === 403) {
        status = 403;
        cleanMessage = 'Gemini API permission denied. Please verify your API key in Settings > Secrets.';
        isAuthError = true;
      } else if (rawMessage.includes('RESOURCE_EXHAUSTED') || status === 429) {
        status = 429;
        cleanMessage = 'Gemini API quota exceeded. Please try again shortly or check your billing tier in Settings > Secrets.';
      }
    }
  }

  return { status, message: cleanMessage, isAuthError };
};

const buildSafeGeminiConfig = (model: string, params: any, options: any): Record<string, any> => {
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

  if (model.startsWith('gemini-4')) {
    delete safeConfig.temperature;
    delete safeConfig.topP;
    delete safeConfig.topK;
    delete safeConfig.candidateCount;
  }

  return safeConfig;
};

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

const extractPartsText = (parts: any): string => {
  if (!Array.isArray(parts)) return typeof parts === 'string' ? parts : '';
  return parts
    .map(p => (typeof p === 'string' ? p : (p?.text || '')))
    .filter(Boolean)
    .join('\n');
};

const describeResponseSchema = (schema: any, depth = 0): string => {
  if (!schema || typeof schema !== 'object' || depth > 5) return 'any';
  const rawType = String(schema.type || 'OBJECT').toUpperCase();
  if (rawType === 'ARRAY') {
    return `[${describeResponseSchema(schema.items || {}, depth + 1)}]`;
  }
  if (rawType === 'OBJECT' && schema.properties && typeof schema.properties === 'object') {
    const requiredSet = new Set<string>(Array.isArray(schema.required) ? schema.required : []);
    const entries = Object.entries(schema.properties).map(([key, prop]: [string, any]) => {
      const optMark = requiredSet.size === 0 || requiredSet.has(key) ? '' : '?';
      return `${JSON.stringify(key)}${optMark}: ${describeResponseSchema(prop, depth + 1)}`;
    });
    return `{ ${entries.join(', ')} }`;
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return schema.enum.map((v: any) => JSON.stringify(v)).join(' | ');
  }
  return rawType.toLowerCase();
};

const convertParamsToOpenAiPayload = (
  spec: LlmModelSpec,
  params: any,
  stream: boolean
): Record<string, any> => {
  const messages: OpenAiChatMessage[] = [];
  const config = params?.config || {};
  const wantsJson = config?.responseMimeType === 'application/json';

  let systemText = typeof config?.systemInstruction === 'string' ? config.systemInstruction.trim() : '';
  if (wantsJson) {
    const schemaSummary = config?.responseSchema
      ? `\nRequired JSON schema shape: ${describeResponseSchema(config.responseSchema)}`
      : '';
    const jsonInstruction = `Respond strictly with valid JSON only (no markdown fences, no commentary outside the JSON object).${schemaSummary}`;
    systemText = systemText ? `${systemText}\n\n${jsonInstruction}` : jsonInstruction;
  }

  if (systemText) {
    messages.push({ role: 'system', content: systemText });
  }

  const contents = params?.contents;
  if (typeof contents === 'string') {
    messages.push({ role: 'user', content: contents });
  } else if (Array.isArray(contents)) {
    for (const item of contents) {
      if (typeof item === 'string') {
        messages.push({ role: 'user', content: item });
      } else if (item && typeof item === 'object') {
        const role: 'user' | 'assistant' = item.role === 'model' || item.role === 'assistant' ? 'assistant' : 'user';
        const text = extractPartsText(item.parts) || (typeof item.text === 'string' ? item.text : '');
        if (text.trim().length > 0) {
          messages.push({ role, content: text });
        }
      }
    }
  } else if (contents && typeof contents === 'object') {
    const text = extractPartsText(contents.parts) || (typeof contents.text === 'string' ? contents.text : '');
    if (text.trim().length > 0) {
      messages.push({ role: 'user', content: text });
    }
  }

  if (messages.length === 0) {
    messages.push({ role: 'user', content: 'Hello' });
  }

  const payload: Record<string, any> = {
    model: spec.id,
    messages,
    stream
  };

  if (typeof config?.temperature === 'number') {
    payload.temperature = config.temperature;
  }
  if (typeof config?.maxOutputTokens === 'number') {
    payload.max_tokens = config.maxOutputTokens;
  }
  if (wantsJson && spec.supportsJsonObject && !stream) {
    payload.response_format = { type: 'json_object' };
  }

  return payload;
};

const callOpenAiCompatibleGenerate = async (
  spec: LlmModelSpec,
  apiKey: string,
  params: any
): Promise<string> => {
  if (!spec.endpoint) {
    throw new Error(`No endpoint configured for provider ${spec.provider}`);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey}`
  };
  if (spec.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://wattson-coach.pages.dev';
    headers['X-Title'] = 'waTTson Coach';
  }

  const payload = convertParamsToOpenAiPayload(spec, params, false);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 45000);

  const response = await fetch(spec.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: controller.signal
  }).finally(() => clearTimeout(timeoutId));

  if (!response.ok) {
    let errDetail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json() as any;
      errDetail = errJson?.error?.message || errJson?.message || errDetail;
    } catch {}
    const err: any = new Error(`${spec.providerLabel} (${spec.id}): ${errDetail}`);
    err.status = response.status;
    throw err;
  }

  const data = await response.json() as any;
  const content = data?.choices?.[0]?.message?.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c: any) => c?.text || '').join('')
      : '';

  if (!text || !text.trim()) {
    throw new Error(`${spec.providerLabel} (${spec.id}) returned an empty response.`);
  }
  return text;
};

const callOpenAiCompatibleStream = async (
  spec: LlmModelSpec,
  apiKey: string,
  params: any,
  onChunk: (text: string) => void
): Promise<void> => {
  if (!spec.endpoint) {
    throw new Error(`No endpoint configured for provider ${spec.provider}`);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${apiKey}`
  };
  if (spec.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://wattson-coach.pages.dev';
    headers['X-Title'] = 'waTTson Coach';
  }

  const payload = convertParamsToOpenAiPayload(spec, params, true);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 55000);

  const response = await fetch(spec.endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: controller.signal
  }).finally(() => clearTimeout(timeoutId));

  if (!response.ok || !response.body) {
    let errDetail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json() as any;
      errDetail = errJson?.error?.message || errJson?.message || errDetail;
    } catch {}
    const err: any = new Error(`${spec.providerLabel} (${spec.id}): ${errDetail}`);
    err.status = response.status;
    throw err;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let emitted = false;

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || !trimmed.startsWith('data:')) return;
    const raw = trimmed.slice(5).trim();
    if (!raw || raw === '[DONE]') return;
    try {
      const parsed = JSON.parse(raw);
      const delta = parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content;
      if (typeof delta === 'string' && delta.length > 0) {
        emitted = true;
        onChunk(delta);
      }
    } catch {}
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      handleLine(line);
    }
  }
  if (buffer.trim()) {
    handleLine(buffer);
  }

  if (!emitted) {
    throw new Error(`${spec.providerLabel} (${spec.id}) completed stream without emitting text.`);
  }
};

export async function executeLlmGenerate(
  params: any,
  options: { preferFlashLite?: boolean; thinkingLevel?: ThinkingLevel; preferredModel?: string } | undefined,
  env: Record<string, string | undefined>
): Promise<{ text: string; meta: LlmExecutionMeta }> {
  const candidates = getOrderedChain(env, options);
  if (candidates.length === 0) {
    const err: any = new Error('Server configuration error: GEMINI_API_KEY is not set.');
    err.status = 500;
    throw err;
  }

  let googleClient: GoogleGenAI | null = null;
  let lastError: any = null;
  let lastParsedError: { status: number; message: string; isAuthError: boolean } | null = null;
  let attemptCount = 0;

  for (const { spec, apiKey } of candidates) {
    attemptCount += 1;
    const startedAt = Date.now();
    try {
      let text = '';
      if (spec.provider === 'google') {
        if (!googleClient) {
          googleClient = new GoogleGenAI({
            apiKey,
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build'
              }
            }
          });
        }
        const safeConfig = buildSafeGeminiConfig(spec.id, params, options);
        const response = await googleClient.models.generateContent({
          ...(params || {}),
          model: spec.id,
          config: safeConfig
        });
        text = response.text || '';
        if (!text.trim()) {
          throw new Error(`Model ${spec.id} returned an empty response.`);
        }
      } else {
        text = await callOpenAiCompatibleGenerate(spec, apiKey, params);
      }

      const latencyMs = Math.max(1, Date.now() - startedAt);
      const meta = recordModelSuccess(spec, latencyMs, attemptCount > 1, attemptCount);
      return { text, meta };
    } catch (err: any) {
      lastError = err;
      if (spec.provider === 'google') {
        lastParsedError = parseGeminiError(err);
        const cooldown = lastParsedError.isAuthError
          ? AUTH_COOLDOWN_MS
          : (lastParsedError.status === 429 ? MODEL_COOLDOWN_MS : 0);
        recordModelFailure(spec, lastParsedError.message, cooldown);
        console.warn(`[LLM Fallback] Google ${spec.id} failed (${lastParsedError.status}): ${lastParsedError.message}`);
      } else {
        const status = typeof err?.status === 'number' ? err.status : 500;
        const msg = err?.message || `${spec.providerLabel} (${spec.id}) failed.`;
        lastParsedError = {
          status,
          message: msg,
          isAuthError: status === 401 || status === 403
        };
        const cooldown = lastParsedError.isAuthError
          ? AUTH_COOLDOWN_MS
          : (status === 429 ? MODEL_COOLDOWN_MS : 0);
        recordModelFailure(spec, msg, cooldown);
        console.warn(`[LLM Fallback] ${spec.providerLabel} ${spec.id} failed (${status}): ${msg}`);
      }
      continue;
    }
  }

  const finalStatus = lastParsedError?.status || (typeof lastError?.status === 'number' && lastError.status >= 400 && lastError.status < 600 ? lastError.status : 500);
  const finalMessage = lastParsedError?.message || lastError?.message || 'All configured LLM providers failed.';
  const finalErr: any = new Error(finalMessage);
  finalErr.status = finalStatus;
  throw finalErr;
}

export async function executeLlmStream(
  params: any,
  options: { preferFlashLite?: boolean; thinkingLevel?: ThinkingLevel; preferredModel?: string } | undefined,
  env: Record<string, string | undefined>,
  callbacks: {
    onText: (chunk: string) => void;
    onMeta: (meta: LlmExecutionMeta) => void;
    isAborted?: () => boolean;
  }
): Promise<void> {
  const candidates = getOrderedChain(env, options);
  if (candidates.length === 0) {
    const err: any = new Error('Server configuration error: GEMINI_API_KEY is not set.');
    err.status = 500;
    throw err;
  }

  let googleClient: GoogleGenAI | null = null;
  let lastError: any = null;
  let lastParsedError: { status: number; message: string; isAuthError: boolean } | null = null;
  let attemptCount = 0;

  for (const { spec, apiKey } of candidates) {
    if (callbacks.isAborted?.()) return;
    attemptCount += 1;
    const startedAt = Date.now();
    let modelEmittedText = false;

    try {
      if (spec.provider === 'google') {
        if (!googleClient) {
          googleClient = new GoogleGenAI({
            apiKey,
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build'
              }
            }
          });
        }
        const safeConfig = buildSafeGeminiConfig(spec.id, params, options);
        const responseStream = await googleClient.models.generateContentStream({
          ...(params || {}),
          model: spec.id,
          config: safeConfig
        });

        for await (const chunk of responseStream) {
          if (callbacks.isAborted?.()) return;
          const text = chunk.text;
          if (text && text.length > 0) {
            modelEmittedText = true;
            callbacks.onText(text);
          }
        }
        if (!modelEmittedText) {
          throw new Error(`Model ${spec.id} completed without emitting text.`);
        }
      } else {
        await callOpenAiCompatibleStream(spec, apiKey, params, (text) => {
          if (callbacks.isAborted?.()) return;
          modelEmittedText = true;
          callbacks.onText(text);
        });
      }

      const latencyMs = Math.max(1, Date.now() - startedAt);
      const meta = recordModelSuccess(spec, latencyMs, attemptCount > 1, attemptCount);
      callbacks.onMeta(meta);
      return;
    } catch (err: any) {
      lastError = err;
      if (spec.provider === 'google') {
        lastParsedError = parseGeminiError(err);
        const cooldown = lastParsedError.isAuthError
          ? AUTH_COOLDOWN_MS
          : (lastParsedError.status === 429 ? MODEL_COOLDOWN_MS : 0);
        recordModelFailure(spec, lastParsedError.message, cooldown);
        console.warn(`[LLM Stream Fallback] Google ${spec.id} failed (${lastParsedError.status}): ${lastParsedError.message}`);
      } else {
        const status = typeof err?.status === 'number' ? err.status : 500;
        const msg = err?.message || `${spec.providerLabel} (${spec.id}) failed.`;
        lastParsedError = {
          status,
          message: msg,
          isAuthError: status === 401 || status === 403
        };
        const cooldown = lastParsedError.isAuthError
          ? AUTH_COOLDOWN_MS
          : (status === 429 ? MODEL_COOLDOWN_MS : 0);
        recordModelFailure(spec, msg, cooldown);
        console.warn(`[LLM Stream Fallback] ${spec.providerLabel} ${spec.id} failed (${status}): ${msg}`);
      }

      if (modelEmittedText) {
        const interrupted: any = new Error(lastParsedError.message);
        interrupted.status = lastParsedError.status;
        throw interrupted;
      }
      continue;
    }
  }

  const finalStatus = lastParsedError?.status || (typeof lastError?.status === 'number' && lastError.status >= 400 && lastError.status < 600 ? lastError.status : 500);
  const finalMessage = lastParsedError?.message || lastError?.message || 'All configured LLM providers failed.';
  const finalErr: any = new Error(finalMessage);
  finalErr.status = finalStatus;
  throw finalErr;
}
