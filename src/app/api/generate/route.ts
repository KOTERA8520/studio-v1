import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

type TierKey = 'FLASH' | 'PRO' | 'ULTRA';

type ProviderKind = 'groq' | 'gemini_relay';

interface ModelRouteSpec {
  provider: ProviderKind;
  model: string;
}

const TIER_MODEL_MAP: Record<TierKey, string> = {
  FLASH: 'qwen/qwen3.8-27b',
  PRO: 'gemini-3.8-flash',
  ULTRA: 'gemini-4-helium',
};

const GROQ_CHAT_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';

const TIER_TOKEN_LIMITS: Record<TierKey, number> = {
  FLASH: 4096,
  PRO: 8192,
  ULTRA: 8192,
};

const NOVEL_TOKEN_LIMITS: Record<TierKey, number> = {
  FLASH: 8192,
  PRO: 6144,
  ULTRA: 6144,
};

const GEMINI_RELAY_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini';
const MAX_TOTAL_BUDGET_MS = 85000;

let roundRobinCursor = 0;

class GeminiApiError extends Error {
  httpStatus: number;
  constructor(message: string, httpStatus = 500) {
    super(message);
    this.name = 'GeminiApiError';
    this.httpStatus = httpStatus;
  }
}

function cleanToken(raw: unknown): string {
  if (!raw) return '';
  let text = String(raw).trim();
  text = text.replace(/^(?:Bearer\s+|(?:GEMINI|GOOGLE)[A-Z0-9_]*\s*=\s*)/i, '');
  return text.replace(/[\r\n\t\s"'`]/g, '').trim();
}

function cleanModelName(raw: unknown, fallback: string): string {
  const cleaned = String(raw || '')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .trim();
  return cleaned || fallback;
}

function parseKeyList(raw: unknown): string[] {
  if (!raw) return [];
  return String(raw)
    .split(/[,;\n\r]+/)
    .map((s) => cleanToken(s))
    .filter(Boolean);
}

function getCloudflareContextEnv(): Record<string, unknown> {
  try {
    const ctx = (globalThis as any)[
      Symbol.for('__cloudflare-request-context__')
    ];
    if (ctx && ctx.env && typeof ctx.env === 'object') {
      return ctx.env as Record<string, unknown>;
    }
  } catch {
    // ignore
  }
  return {};
}

function collectServerApiKeys(): { keys: string[]; detectedEnvNames: string[] } {
  const candidates: string[] = [];
  const detectedEnvNames: string[] = [];
  const cfEnv = getCloudflareContextEnv();

  const keyVarNames = [
    'GEMINI_API_KEY',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'GOOGLE_API_KEY',
    'NEXT_PUBLIC_GEMINI_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
    'GEMINI_API_KEY_3',
    'GEMINI_API_KEY_4',
    'GEMINI_API_KEY_5',
    'GEMINI_API_KEY_6',
    'GEMINI_API_KEY_7',
    'GEMINI_API_KEY_8',
    'GEMINI_API_KEY_9',
    'GEMINI_API_KEY_10',
  ];

  for (const envName of keyVarNames) {
    const rawValues = [cfEnv[envName], process.env[envName]];
    for (const rawValue of rawValues) {
      const parts = parseKeyList(rawValue);
      if (parts.length > 0 && !detectedEnvNames.includes(envName)) {
        detectedEnvNames.push(envName);
      }
      for (const p of parts) {
        if (!candidates.includes(p)) {
          candidates.push(p);
        }
      }
    }
  }

  return { keys: candidates, detectedEnvNames };
}

function getOrderedApiKeys(apiKeys: string[]): string[] {
  if (apiKeys.length <= 1) return apiKeys;
  const randomOffset = Math.floor(Math.random() * apiKeys.length);
  const start = (roundRobinCursor + randomOffset) % apiKeys.length;
  roundRobinCursor = (roundRobinCursor + 1) % apiKeys.length;
  return [...apiKeys.slice(start), ...apiKeys.slice(0, start)];
}

function isAuthKeyError(status: number, message: string): boolean {
  const lower = (message || '').toLowerCase();
  return (
    status === 401 ||
    status === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied')
  );
}

function isDailyQuotaExhausted(status: number, message: string): boolean {
  const lower = (message || '').toLowerCase();
  return (
    status === 429 &&
    (lower.includes('per day') || lower.includes('free_tier_requests'))
  );
}

function isRetryableKeyError(status: number, message: string): boolean {
  const lower = (message || '').toLowerCase();
  return (
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    status === 529 ||
    lower.includes('high demand') ||
    lower.includes('spikes in demand') ||
    lower.includes('try again') ||
    lower.includes('temporary') ||
    lower.includes('temporarily') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('timeout')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryDelayMs(
  retryAfterHeader: string | null,
  roundIndex: number,
  isSameKeyNext: boolean
): number {
  const parsedSec = Number(retryAfterHeader);
  if (Number.isFinite(parsedSec) && parsedSec > 0) {
    return Math.min(5000, Math.max(400, Math.floor(parsedSec * 1000)));
  }

  if (!isSameKeyNext) {
    return 200 + Math.floor(Math.random() * 150);
  }

  const base = Math.min(4000, 800 * Math.pow(2, roundIndex));
  return base + Math.floor(Math.random() * 350);
}

function extractTextFromGeminiResponse(json: any): string {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p: any) =>
      typeof p?.text === 'string' && p?.thought !== true ? p.text : ''
    )
    .join('')
    .trim();
}

async function readGeminiSseText(
  res: Response,
  onChunkActivity: () => void
): Promise<{ text: string; finishReason: string }> {
  if (!res.body) {
    throw new Error('모델 응답 스트림 본문이 비어 있습니다.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  let finishReason = '';
  let streamErrorMsg = '';
  let streamErrorCode = 500;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const jsonStr = line.slice(5).trim();
    if (!jsonStr || jsonStr === '[DONE]') return;

    try {
      const parsed: any = JSON.parse(jsonStr);
      if (parsed?.error?.message) {
        streamErrorMsg = String(parsed.error.message);
        streamErrorCode = Number(parsed.error.code || 500);
        return;
      }
      const candidate = parsed?.candidates?.[0];
      if (candidate?.finishReason) {
        finishReason = String(candidate.finishReason);
      }
      const parts = candidate?.content?.parts;
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (typeof p?.text === 'string' && p?.thought !== true) {
            fullText += p.text;
          }
        }
      }
    } catch {
      // ignore partial chunk
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      onChunkActivity();
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        processLine(line);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        processLine(line);
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (streamErrorMsg) {
    throw new GeminiApiError(sanitizeErrorText(streamErrorMsg), streamErrorCode);
  }

  return { text: fullText.trim(), finishReason };
}

function parseJsonSafe(raw: string): any {
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('모델 응답을 JSON으로 파싱할 수 없습니다.');
  }
}

function sanitizeErrorText(raw: unknown): string {
  return String(raw || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function readEnvScalar(names: string[]): string {
  const cfEnv = getCloudflareContextEnv();
  for (const name of names) {
    const v = String(cfEnv[name] ?? process.env[name] ?? '').trim();
    if (v) return v;
  }
  return '';
}

function collectGroqApiKeys(): { keys: string[]; detectedEnvNames: string[] } {
  const keys: string[] = [];
  const detectedEnvNames: string[] = [];
  const cfEnv = getCloudflareContextEnv();
  for (const envName of ['GROQ_API_KEY', 'GROQ_API_KEYS', 'GROQ_API_KEY_1']) {
    for (const rawValue of [cfEnv[envName], process.env[envName]]) {
      const parts = parseKeyList(rawValue);
      if (parts.length > 0 && !detectedEnvNames.includes(envName)) detectedEnvNames.push(envName);
      for (const p of parts) if (!keys.includes(p)) keys.push(p);
    }
  }
  return { keys, detectedEnvNames };
}

function getTierChain(tier: TierKey): ModelRouteSpec[] {
  if (tier === 'ULTRA') {
    return [
      { provider: 'gemini_relay', model: cleanModelName(readEnvScalar(['ULTRA_PRIMARY_MODEL']), 'gemini-4-helium') },
      { provider: 'gemini_relay', model: cleanModelName(readEnvScalar(['ULTRA_FALLBACK_MODEL', 'HYDROGEN_MODEL']), 'hydrogen') },
    ];
  }
  if (tier === 'PRO') {
    return [
      { provider: 'gemini_relay', model: cleanModelName(readEnvScalar(['PRO_PRIMARY_MODEL']), 'gemini-3.8-flash') },
      { provider: 'gemini_relay', model: cleanModelName(readEnvScalar(['PRO_FALLBACK_MODEL']), 'gemini-3.1-flash-lite') },
    ];
  }
  return [
    { provider: 'groq', model: cleanModelName(readEnvScalar(['FLASH_PRIMARY_MODEL']), 'qwen/qwen3.8-27b') },
    { provider: 'groq', model: cleanModelName(readEnvScalar(['FLASH_FALLBACK_MODEL']), 'openai/gpt-oss-120b') },
  ];
}

async function callGroqTextWithPool(params: {
  apiKeys: string[];
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  jsonMode?: boolean;
  deadlineMs: number;
}): Promise<string> {
  const orderedKeys = getOrderedApiKeys(params.apiKeys).filter(Boolean);
  if (!orderedKeys.length) throw new GeminiApiError('GROQ_API_KEY가 설정되지 않았습니다.', 400);
  let lastError: Error | null = null;
  for (const key of orderedKeys) {
    const leftMs = params.deadlineMs - Date.now();
    if (leftMs < 3500) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(45000, leftMs - 300));
    try {
      const res = await fetch(GROQ_CHAT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        signal: controller.signal,
        body: JSON.stringify({
          model: params.model,
          temperature: 0.85,
          max_tokens: params.maxOutputTokens,
          ...(params.jsonMode ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: params.systemPrompt },
            { role: 'user', content: params.userPrompt },
          ],
        }),
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok) {
        lastError = new GeminiApiError(sanitizeErrorText(data?.error?.message || `Groq HTTP ${res.status}`), res.status);
        continue;
      }
      const text = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!text) {
        lastError = new GeminiApiError(`Groq(${params.model}) 빈 응답`, 502);
        continue;
      }
      return text;
    } catch (err: any) {
      const isAbort = err?.name === 'AbortError';
      lastError = new GeminiApiError(isAbort ? `Groq(${params.model}) 타임아웃` : sanitizeErrorText(err?.message || err), isAbort ? 504 : 500);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError || new GeminiApiError('Groq 호출 실패', 500);
}

async function runTierChain(params: {
  tier: TierKey;
  geminiKeys: string[];
  groqKeys: string[];
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  jsonMode?: boolean;
}) {
  const chain = getTierChain(params.tier);
  const deadlineMs = Date.now() + MAX_TOTAL_BUDGET_MS;
  const attempts: Array<{ provider: ProviderKind; model: string; ok: boolean; error?: string }> = [];
  let lastError: Error | null = null;
  for (let i = 0; i < chain.length; i += 1) {
    const spec = chain[i];
    try {
      const text =
        spec.provider === 'groq'
          ? await callGroqTextWithPool({
              apiKeys: params.groqKeys,
              model: spec.model,
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              maxOutputTokens: params.maxOutputTokens,
              jsonMode: params.jsonMode,
              deadlineMs,
            })
          : await callGeminiTextWithPool({
              apiKeys: params.geminiKeys,
              tier: params.tier,
              model: spec.model,
              systemPrompt: params.systemPrompt,
              userPrompt: params.userPrompt,
              maxOutputTokens: params.maxOutputTokens,
              jsonMode: params.jsonMode,
            });
      attempts.push({ provider: spec.provider, model: spec.model, ok: true });
      return { text, modelUsed: spec.model, providerUsed: spec.provider, fallbackUsed: i > 0, attempts };
    } catch (err: any) {
      const msg = sanitizeErrorText(err?.message || err);
      attempts.push({ provider: spec.provider, model: spec.model, ok: false, error: msg });
      lastError = err instanceof Error ? err : new Error(msg);
    }
  }
  throw lastError || new GeminiApiError('폴백 체인 실패', 500);
}

async function callGeminiTextWithPool(params: {
  apiKeys: string[];
  tier: TierKey;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  jsonMode?: boolean;
}) {
  const orderedKeys = getOrderedApiKeys(params.apiKeys).filter(Boolean);
  if (orderedKeys.length === 0) {
    throw new GeminiApiError('사용 가능한 Gemini API 키가 없습니다.', 400);
  }

  const safeModel = cleanModelName(params.model, TIER_MODEL_MAP.FLASH);
  const encodedModel = encodeURIComponent(safeModel);
  const streamPath = `v1beta/models/${encodedModel}:streamGenerateContent`;
  const unaryPath = `v1beta/models/${encodedModel}:generateContent`;
  const streamEndpoint = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(streamPath)}&alt=sse`;
  const unaryEndpoint = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(unaryPath)}`;
  new URL(streamEndpoint);

  const startTime = Date.now();
  const maxRounds = orderedKeys.length === 1 ? 3 : 2;
  const maxAttempts = orderedKeys.length === 1 ? 3 : Math.min(orderedKeys.length * 2, 8);
  const skipKeyIndexes = new Set<number>();

  let attemptCount = 0;
  let lastError: GeminiApiError | null = null;
  let useUnaryFallback = false;

  for (let round = 0; round < maxRounds; round++) {
    for (let idx = 0; idx < orderedKeys.length; idx++) {
      if (skipKeyIndexes.has(idx)) continue;
      if (attemptCount >= maxAttempts) break;

      const elapsed = Date.now() - startTime;
      const remainingMs = MAX_TOTAL_BUDGET_MS - elapsed;
      if (remainingMs < 4000) break;

      const key = orderedKeys[idx];
      attemptCount += 1;

      const activeKeyCount = orderedKeys.length - skipKeyIndexes.size;
      const isSingleActiveKey = activeKeyCount <= 1;

      const headerWaitMs = isSingleActiveKey
        ? remainingMs - 500
        : Math.min(params.tier === 'FLASH' ? 28000 : 45000, remainingMs - 500);

      const firstChunkAfterHeaderMs = isSingleActiveKey ? remainingMs - 500 : 45000;
      const chunkStallLimitMs = isSingleActiveKey ? remainingMs - 500 : 35000;
      const endpoint = useUnaryFallback ? unaryEndpoint : streamEndpoint;

      const controller = new AbortController();
      const timeoutState: {
        reason: 'TTFB_TIMEOUT' | 'STALL_TIMEOUT' | 'BUDGET_TIMEOUT';
      } = { reason: 'TTFB_TIMEOUT' };

      const hardCapTimer: ReturnType<typeof setTimeout> = setTimeout(() => {
        timeoutState.reason = 'BUDGET_TIMEOUT';
        controller.abort();
      }, Math.max(1000, remainingMs - 400));

      let activityTimer: ReturnType<typeof setTimeout> = setTimeout(() => {
        timeoutState.reason = 'TTFB_TIMEOUT';
        controller.abort();
      }, Math.max(1000, headerWaitMs));

      const setStreamWaitTimer = (limitMs: number) => {
        clearTimeout(activityTimer);
        if (isSingleActiveKey) return;
        const left = MAX_TOTAL_BUDGET_MS - (Date.now() - startTime) - 400;
        if (left <= 0) return;
        activityTimer = setTimeout(() => {
          timeoutState.reason = 'STALL_TIMEOUT';
          controller.abort();
        }, Math.min(limitMs, left));
      };

      const refreshOnChunk = () => {
        setStreamWaitTimer(chunkStallLimitMs);
      };

      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': key,
          },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: params.systemPrompt }],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: params.userPrompt }],
              },
            ],
            generationConfig: {
              temperature: 0.85,
              maxOutputTokens: params.maxOutputTokens,
              ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
            },
          }),
        });

        if (!res.ok) {
          const data: any = await res.json().catch(() => null);
          const apiErrMsg = sanitizeErrorText(
            data?.error?.message ||
              'Gemini API 오류 (HTTP ' + res.status + ', 모델: ' + safeModel + ')'
          );

          if (
            !useUnaryFallback &&
            (res.status === 400 || res.status === 404) &&
            apiErrMsg.toLowerCase().includes('stream')
          ) {
            useUnaryFallback = true;
            attemptCount -= 1;
            continue;
          }

          const err = new GeminiApiError(
            `${apiErrMsg} [status=${res.status}, attempts=${attemptCount}/${maxAttempts}, keyLen=${key.length}]`,
            res.status
          );
          lastError = err;

          if (
            isAuthKeyError(res.status, apiErrMsg) ||
            isDailyQuotaExhausted(res.status, apiErrMsg)
          ) {
            skipKeyIndexes.add(idx);
            const hasRemainingValidKey = orderedKeys.some(
              (_, i) => !skipKeyIndexes.has(i)
            );
            if (!hasRemainingValidKey) {
              throw err;
            }
            continue;
          }

          if (isRetryableKeyError(res.status, apiErrMsg) && attemptCount < maxAttempts) {
            const delayMs = getRetryDelayMs(
              res.headers.get('retry-after'),
              round,
              isSingleActiveKey
            );
            if (MAX_TOTAL_BUDGET_MS - (Date.now() - startTime) - delayMs >= 5000) {
              await sleep(delayMs);
              continue;
            }
          }

          throw err;
        }

        let text = '';
        let finishReason = '';

        if (useUnaryFallback) {
          const data: any = await res.json().catch(() => null);
          text = extractTextFromGeminiResponse(data);
          finishReason = String(data?.candidates?.[0]?.finishReason || '');
        } else {
          setStreamWaitTimer(firstChunkAfterHeaderMs);
          const streamResult = await readGeminiSseText(res, refreshOnChunk);
          text = streamResult.text;
          finishReason = streamResult.finishReason;
        }

        if (!text) {
          const reasonTag = finishReason ? `, finishReason=${finishReason}` : '';
          const emptyErr = new GeminiApiError(
            `모델(${safeModel})에서 반환된 본문이 비어 있습니다.${reasonTag} [attempts=${attemptCount}/${maxAttempts}]`,
            502
          );
          lastError = emptyErr;
          if (attemptCount < maxAttempts) {
            const delayMs = getRetryDelayMs(null, round, isSingleActiveKey);
            if (MAX_TOTAL_BUDGET_MS - (Date.now() - startTime) - delayMs >= 5000) {
              await sleep(delayMs);
              continue;
            }
          }
          throw emptyErr;
        }

        return text;
      } catch (err: any) {
        if (err instanceof GeminiApiError) {
          lastError = err;
          if (
            err.httpStatus === 400 ||
            err.httpStatus === 404 ||
            skipKeyIndexes.size >= orderedKeys.length
          ) {
            throw err;
          }
          if (
            isRetryableKeyError(err.httpStatus, err.message) &&
            attemptCount < maxAttempts
          ) {
            const delayMs = getRetryDelayMs(null, round, isSingleActiveKey);
            if (MAX_TOTAL_BUDGET_MS - (Date.now() - startTime) - delayMs >= 5000) {
              await sleep(delayMs);
              continue;
            }
          }
          throw err;
        }

        const isAbort = err?.name === 'AbortError';
        const abortDesc =
          timeoutState.reason === 'BUDGET_TIMEOUT'
            ? '전체 응답 제한 시간(85초)을 초과했습니다.'
            : timeoutState.reason === 'STALL_TIMEOUT'
            ? '스트림 수신 중 응답이 정체되어 중단되었습니다.'
            : '첫 응답 대기 시간이 초과되었습니다.';

        const baseMsg = sanitizeErrorText(
          isAbort
            ? `${params.tier}(${safeModel}) ${abortDesc} (HTTP 504 timeout)`
            : err?.message || err
        );

        const wrapped = new GeminiApiError(
          `${baseMsg} [attempts=${attemptCount}/${maxAttempts}, keyLen=${key.length}]`,
          isAbort ? 504 : 500
        );
        if (isAbort) wrapped.name = 'AbortError';
        lastError = wrapped;

        const timeRemaining = MAX_TOTAL_BUDGET_MS - (Date.now() - startTime);
        if (
          attemptCount < maxAttempts &&
          timeRemaining >= 12000 &&
          (!isSingleActiveKey || !isAbort)
        ) {
          await sleep(isAbort ? 300 : 800);
          continue;
        }
        throw wrapped;
      } finally {
        clearTimeout(activityTimer);
        clearTimeout(hardCapTimer);
      }
    }

    if (attemptCount >= maxAttempts || skipKeyIndexes.size >= orderedKeys.length) {
      break;
    }
  }

  throw lastError || new GeminiApiError('사용 가능한 Gemini API 키가 없습니다.', 500);
}

export async function POST(req: NextRequest) {
  let tier: TierKey = 'FLASH';
  let modelUsed = TIER_MODEL_MAP.FLASH;

  try {
    const body: any = await req.json().catch(() => ({}));
    const step = String(body?.step || '');
    const rawTier = String(body?.tier || 'FLASH').toUpperCase();
    tier = rawTier === 'PRO' || rawTier === 'ULTRA' ? rawTier : 'FLASH';
    modelUsed = cleanModelName(TIER_MODEL_MAP[tier], TIER_MODEL_MAP.FLASH);
    const maxTokens = TIER_TOKEN_LIMITS[tier];
    const payload = body?.payload || {};
    const { keys: apiKeys, detectedEnvNames } = collectServerApiKeys();

    const { keys: groqKeys, detectedEnvNames: groqEnvNames } = collectGroqApiKeys();
    const tierChain = getTierChain(tier);
    modelUsed = tierChain[0].model;

    if (tierChain[0].provider === 'groq' && groqKeys.length === 0) {
      return NextResponse.json(
        {
          success: false,
          tier,
          modelUsed,
          detectedEnvNames: groqEnvNames,
          error: 'FLASH 티어용 GROQ_API_KEY가 서버 환경 변수에 설정되지 않았습니다.',
        },
        { status: 400 }
      );
    }

    if (tierChain[0].provider === 'gemini_relay' && apiKeys.length === 0) {
      return NextResponse.json(
        {
          success: false,
          tier,
          modelUsed,
          detectedEnvNames,
          error:
            '서버 환경 변수에 Gemini API 키가 설정되지 않았습니다. (감지된 키 변수: ' +
            (detectedEnvNames.length > 0 ? detectedEnvNames.join(', ') : '없음') +
            ') (' +
            modelUsed +
            ')',
        },
        { status: 400 }
      );
    }

    if (step === 'OUTLINE') {
      const totalChapters = Number(payload.totalChapters || 30);
      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: maxTokens,
        jsonMode: true,
        systemPrompt:
          '당신은 웹소설·웹툰·숏폼 스토리 아키텍트입니다. 반드시 JSON 객체 {"outlines":[{"chapter":1,"title":"...","summary":"..."}]} 형태로만 답하세요.',
        userPrompt: [
          '총 ' + totalChapters + '장의 목차(인덱스)를 작성하세요.',
          '장르: ' + (payload.genre || '미지정'),
          '주인공 설정: ' + (payload.protagonistSetting || '미지정'),
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
          payload.changeIntent ? '전개/반전/분위기 의도: ' + payload.changeIntent : '',
          payload.existingNovelContext
            ? '기존 작성 맥락:\n' + payload.existingNovelContext
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
      });
      modelUsed = chainResult.modelUsed;

      const parsed = parseJsonSafe(chainResult.text);
      return NextResponse.json({
        success: true,
        tier,
        modelUsed: chainResult.modelUsed,
        providerUsed: chainResult.providerUsed,
        fallbackUsed: chainResult.fallbackUsed,
        attempts: chainResult.attempts,
        data: { outlines: Array.isArray(parsed?.outlines) ? parsed.outlines : [] },
      });
    }

    if (step === 'WORLD_CHAR_PACKAGES') {
      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: maxTokens,
        jsonMode: true,
        systemPrompt:
          '당신은 세계관 및 캐릭터 설계 전문가입니다. 반드시 {"packages":[{"id":"pkg-1","title":"...","era":"...","environment":"...","valuesAndEthos":"...","goalAndRule":"...","characters":[{"name":"...","role":"...","ageGender":"...","job":"...","appearanceAndExpression":"...","personality":"...","tasteAndDesire":"..."}]}]} JSON 형태로만 답하세요.',
        userPrompt: [
          '장르: ' + (payload.genre || '미지정'),
          payload.seriesTitle ? '작품명: ' + payload.seriesTitle : '',
          '주인공 설정: ' + (payload.protagonistSetting || '미지정'),
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
          payload.outlineSummary ? '목차 요약:\n' + payload.outlineSummary : '',
          '통합 세트 후보 3개를 제안하고, 각 세트에 주요 등장인물 3~4명을 포함하세요.',
        ]
          .filter(Boolean)
          .join('\n'),
      });
      modelUsed = chainResult.modelUsed;

      const parsed = parseJsonSafe(chainResult.text);
      return NextResponse.json({
        success: true,
        tier,
        modelUsed: chainResult.modelUsed,
        providerUsed: chainResult.providerUsed,
        fallbackUsed: chainResult.fallbackUsed,
        attempts: chainResult.attempts,
        data: { packages: Array.isArray(parsed?.packages) ? parsed.packages : [] },
      });
    }

    if (step === 'SERIES_TITLES') {
      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: 1024,
        jsonMode: true,
        systemPrompt:
          '당신은 웹소설·웹툰·숏폼 타이틀 카피라이터입니다. 반드시 {"titles":["제목1","제목2","제목3","제목4"]} JSON 형태로만 답하세요.',
        userPrompt: [
          '장르: ' + (payload.genre || '미지정'),
          '주인공 설정: ' + (payload.protagonistSetting || '미지정'),
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
          payload.outlineSummary ? '목차 요약:\n' + payload.outlineSummary : '',
          '클릭을 부르는 매력적인 제목 후보 4개를 추천하세요.',
        ]
          .filter(Boolean)
          .join('\n'),
      });
      modelUsed = chainResult.modelUsed;

      const parsed = parseJsonSafe(chainResult.text);
      return NextResponse.json({
        success: true,
        tier,
        modelUsed: chainResult.modelUsed,
        providerUsed: chainResult.providerUsed,
        fallbackUsed: chainResult.fallbackUsed,
        attempts: chainResult.attempts,
        data: { titles: Array.isArray(parsed?.titles) ? parsed.titles : [] },
      });
    }

    if (step === 'NOVEL') {
      const chNum = Number(payload.chapterNumber || 1);
      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: NOVEL_TOKEN_LIMITS[tier],
        jsonMode: false,
        systemPrompt:
          '당신은 몰입감 높은 한국어 웹소설 작가입니다. 대사, 행동, 감정선, 장면 전환을 생생하게 묘사하며 해당 회차 본문을 작성하세요. 분량은 공백 포함 3,000~3,200자 목표(최대 3,300자 이하)로 기승전결이 완결되게 작성하세요.',
        userPrompt: [
          '작품명: ' + (payload.seriesTitle || '무제'),
          '장르: ' + (payload.genre || '미지정'),
          '현재 회차: 제' + chNum + '장 / 총 ' + (payload.totalChapters || 30) + '장',
          payload.worldviewContext ? '세계관 설정: ' + payload.worldviewContext : '',
          payload.characterContext ? '등장인물 설정:\n' + payload.characterContext : '',
          payload.protagonistSetting ? '주인공 마스터 설정: ' + payload.protagonistSetting : '',
          payload.chapterOutline
            ? '이번 장 인덱스: ' + payload.chapterOutline.title + ' - ' + payload.chapterOutline.summary
            : '',
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
          payload.previousContent
            ? '직전 장 요약/맥락:\n' + String(payload.previousContent).slice(-1200)
            : '',
          '공백 포함 3,000~3,200자 목표(최대 3,300자 이하) 분량으로 제' +
            chNum +
            '장 본문의 사건과 여운이 깔끔히 완결되도록 작성해 주세요.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      });
      modelUsed = chainResult.modelUsed;

      return NextResponse.json({
        success: true,
        tier,
        modelUsed: chainResult.modelUsed,
        providerUsed: chainResult.providerUsed,
        fallbackUsed: chainResult.fallbackUsed,
        attempts: chainResult.attempts,
        data: { content: chainResult.text },
      });
    }

    if (step === 'STORYBOARD') {
      const chNum = Number(payload.chapterNumber || 1);
      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: maxTokens,
        jsonMode: true,
        systemPrompt:
          '당신은 웹툰 콘티 연출가입니다. 반드시 {"storyboards":[{"id":"sb-1","sceneNumber":1,"cameraAngle":"...","narrationOrDialogue":"...","visualPrompt":"...","imageStatus":"IDLE"}]} JSON 형태로 10컷을 구성하세요.',
        userPrompt: [
          '제' + chNum + '장 본문:\n' + String(payload.novelContent || '').slice(0, 3500),
          payload.protagonistSetting ? '주인공 외형: ' + payload.protagonistSetting : '',
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      });
      modelUsed = chainResult.modelUsed;

      const parsed = parseJsonSafe(chainResult.text);
      const rawList = Array.isArray(parsed?.storyboards) ? parsed.storyboards : [];
      const storyboards = rawList.map((item: any, idx: number) => ({
        id: String(item?.id || `sb-${idx + 1}`),
        chapterId: String(item?.chapterId || `ch-${chNum}`),
        sceneNumber: Number(item?.sceneNumber || idx + 1),
        cameraAngle: String(item?.cameraAngle || '미디엄 샷'),
        narrationOrDialogue: String(
          item?.narrationOrDialogue ?? item?.narration ?? ''
        ).trim(),
        visualPrompt: String(item?.visualPrompt || '').trim(),
        referenceImageUrl:
          typeof item?.referenceImageUrl === 'string'
            ? item.referenceImageUrl
            : undefined,
        imageStatus: 'IDLE' as const,
        usedTier: tier,
      }));

      return NextResponse.json({
        success: true,
        tier,
        modelUsed: chainResult.modelUsed,
        providerUsed: chainResult.providerUsed,
        fallbackUsed: chainResult.fallbackUsed,
        attempts: chainResult.attempts,
        data: { storyboards },
      });
    }

    return NextResponse.json(
      {
        success: false,
        tier,
        modelUsed,
        error: '지원하지 않는 단계(' + step + ')입니다.',
      },
      { status: 400 }
    );
  } catch (err: any) {
    const isAbort = err?.name === 'AbortError';
    const httpStatus =
      err instanceof GeminiApiError ? err.httpStatus : isAbort ? 504 : 500;
    const rawMsg = isAbort
      ? err?.message ||
        `${tier}(${modelUsed}) 응답 대기 시간이 초과되었습니다. (HTTP 504 timeout)`
      : err?.message || `${tier}(${modelUsed}) 생성 처리 중 오류가 발생했습니다.`;
    const message = sanitizeErrorText(rawMsg);

    return NextResponse.json(
      {
        success: false,
        tier,
        modelUsed,
        error: message,
        detail: `tier=${tier}, model=${modelUsed}, status=${httpStatus}${isAbort ? ', timeout=true' : ''}`,
      },
      { status: httpStatus }
    );
  }
}
