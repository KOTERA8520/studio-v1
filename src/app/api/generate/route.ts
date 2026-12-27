import { NextRequest, NextResponse } from 'next/server';
import {
  getVerifiedUserFromRequest,
  verifyChairmanRequest,
} from '@/lib/ensPoints';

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

function buildGenrePromptBlock(genre: string, genreDetail?: string): string {
  const rawGenre = String(genre || '').trim();
  const rawDetail = String(genreDetail || '').trim();
  if (!rawGenre && !rawDetail) return '선택 장르: 미지정';
  const genreItems = rawGenre
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const isMulti = genreItems.length >= 2;
  const lines = [
    '선택 장르: ' + (rawGenre || '미지정'),
  ];
  if (rawDetail) {
    lines.push('장르별 핵심 정의(반드시 모두 구현):\n' + rawDetail);
  }
  if (isMulti) {
    lines.push(
      `복수 장르 균형 규칙(${genreItems.length}개 결합): 첫 번째 장르만 강조하지 말고, 선택한 ${genreItems.length}개 장르 각각의 핵심 분위기·갈등 구조·연출 클리셰가 모든 구간에 고르게 교차 반영되도록 작성하세요.`
    );
  } else {
    lines.push(
      '단일 장르 몰입 규칙: 위 장르의 고유한 분위기·문체·갈등 구조·전개 리듬을 처음부터 끝까지 일관되고 선명하게 유지하세요.'
    );
  }
  return lines.join('\n');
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

    // NOVEL 직접 우회 호출 시 서버 측 세션 검증 (구글 드라이브 연동 계정 OR 총감독 계정 통과)
    if (step === 'NOVEL') {
      const [userSession, isChairman] = await Promise.all([
        getVerifiedUserFromRequest(req),
        verifyChairmanRequest(req),
      ]);
      if (!userSession && !isChairman) {
        return NextResponse.json(
          {
            success: false,
            needAuth: true,
            authUrl: '/api/drive/auth',
            error: '이 작업은 작업실 입장하신 후 이용하실 수 있습니다',
          },
          { status: 401 }
        );
      }
    }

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
      const outlineMaxTokens = Math.max(maxTokens, 6144);
      const prevOutlineSummary = Array.isArray(payload.previousOutline)
        ? payload.previousOutline
            .slice(0, 15)
            .map((o: any) => `${o.chapter}장 ${o.title}: ${o.summary}`)
            .join('\n')
        : '';

      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: outlineMaxTokens,
        jsonMode: true,
        systemPrompt: [
          '당신은 웹소설·웹툰·숏폼 스토리 아키텍트입니다.',
          '반드시 아래 참조 우선순위를 엄격히 지켜 총 ' + totalChapters + '장의 목차(인덱스)를 설계하세요.',
          '1순위(최우선): [세계관 & 캐릭터 시트] — 확정된 세계관의 시대·배경·가치관·규칙과 실제 등장인물 이름·역할·욕망을 전 회차에 일관되게 반영하세요. 임의로 새 주인공을 지어내거나 이름을 변경하지 마세요.',
          '2순위: [장르] — 선택된 장르(복수 장르일 경우 결합 톤앤매너)의 핵심 재미·갈등 구조·전개 호흡을 강하게 반영하세요.',
          '3순위: [목차 수정·재생성 요청 의도] — 1·2순위와 충돌하지 않는 범위에서 작가의 의도를 전개·반전·분위기에 반영하세요.',
          '반드시 JSON 객체 {"outlines":[{"chapter":1,"title":"...","summary":"..."}]} 형태로만 답하세요. 1장부터 ' + totalChapters + '장까지 빠짐없이 작성하세요.',
        ].join('\n'),
        userPrompt: [
          '[1순위 · 최우선 참조: 세계관 & 캐릭터 시트]',
          payload.worldviewContext
            ? '세계관: ' + payload.worldviewContext
            : '세계관: (미입력 - 주인공 설정 기반 보완)',
          payload.characterContext
            ? '등장인물:\n' + payload.characterContext
            : '등장인물: ' + (payload.protagonistSetting || '미지정'),
          payload.protagonistSetting
            ? '주인공 마스터 설정: ' + payload.protagonistSetting
            : '',
          '',
          '[2순위 · 참조: 장르 (핵심 정의 및 복수 결합 규칙 필수 준수)]',
          buildGenrePromptBlock(payload.genre, payload.genreDetail),
          '',
          '[3순위 · 참조: 목차 수정·재생성 요청 의도]',
          payload.changeIntent
            ? '작가 요청 의도: ' + payload.changeIntent
            : '작가 요청 의도: 별도 지정 없음 (기승전결 밀도 극대화)',
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
          payload.existingNovelContext
            ? '\n[기존 작성 맥락]\n' + payload.existingNovelContext
            : '',
          prevOutlineSummary
            ? '\n[기존 목차 참고]\n' + prevOutlineSummary
            : '',
          '',
          '위 1순위 → 2순위 → 3순위 규칙을 지켜 1장~' +
            totalChapters +
            '장 전체 인덱스를 JSON으로 생성하세요.',
        ]
          .filter((line) => line !== undefined)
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
          '[필수 기준 · 장르 (핵심 정의 및 복수 결합 규칙)]',
          buildGenrePromptBlock(payload.genre, payload.genreDetail),
          payload.seriesTitle ? '작품명: ' + payload.seriesTitle : '',
          '주인공 설정: ' + (payload.protagonistSetting || '미지정'),
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
          payload.outlineSummary ? '목차 요약:\n' + payload.outlineSummary : '',
          '위 장르의 시대감·갈등 축·분위기와 완벽히 맞물리는 통합 세트 후보 3개를 제안하고, 각 세트에 주요 등장인물 3~4명을 포함하세요.',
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

    if (step === 'ADD_CHARACTER') {
      const existingList = Array.isArray(payload.existingCharacters)
        ? payload.existingCharacters
        : [];
      const existingSummary = existingList
        .map(
          (ch: any, idx: number) =>
            `${idx + 1}. ${ch?.name || '무명'} (${ch?.role || '역할 미상'}, ${ch?.ageGender || '미상'}, ${ch?.job || '직업 미상'})`
        )
        .join('\n');

      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: 1024,
        jsonMode: true,
        systemPrompt: [
          '당신은 웹소설·웹툰 캐릭터 디렉터입니다.',
          '기존 장르, 세계관, 기존 등장인물들과 긴장감·케미·갈등을 극대화할 수 있는 **새로운 인물 1명**을 설계하세요.',
          '기존 인물과 이름·역할·직업이 겹치지 않도록 만들고, 모든 항목을 빈칸 없이 구체적이고 생동감 있는 한국어로 채우세요.',
          '반드시 JSON 객체 {"character":{"name":"...","role":"...","ageGender":"...","job":"...","appearanceAndExpression":"...","personality":"...","tasteAndDesire":"..."}} 형태로만 답하세요.',
        ].join('\n'),
        userPrompt: [
          buildGenrePromptBlock(payload.genre, payload.genreDetail),
          payload.seriesTitle ? '작품명: ' + payload.seriesTitle : '',
          payload.worldviewContext ? '세계관 설정: ' + payload.worldviewContext : '',
          payload.protagonistSetting ? '주인공 설정: ' + payload.protagonistSetting : '',
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
          existingSummary ? '기존 등장인물 목록(중복 금지):\n' + existingSummary : '기존 등장인물 없음',
          '위 설정과 자연스럽게 맞물리며 서사에 강한 추진력을 더하는 신규 등장인물 1명을 JSON으로 생성하세요.',
        ]
          .filter(Boolean)
          .join('\n'),
      });
      modelUsed = chainResult.modelUsed;

      const parsed = parseJsonSafe(chainResult.text);
      const rawChar = parsed?.character || parsed || {};
      return NextResponse.json({
        success: true,
        tier,
        modelUsed: chainResult.modelUsed,
        providerUsed: chainResult.providerUsed,
        fallbackUsed: chainResult.fallbackUsed,
        attempts: chainResult.attempts,
        data: { character: rawChar },
      });
    }

    if (step === 'SYNC_OUTLINE_CHAR') {
      const outlineMaxTokens = Math.max(maxTokens, 6144);
      const lockedOutlines = Array.isArray(payload.lockedOutlines) ? payload.lockedOutlines : [];
      const editableOutlines = Array.isArray(payload.editableOutlines) ? payload.editableOutlines : [];
      const lockedSummary = lockedOutlines
        .map((o: any) => `제${o.chapter}장 [확정·수정금지] ${o.title}: ${o.summary}`)
        .join('\n');
      const editableSummary = editableOutlines
        .map((o: any) => `제${o.chapter}장 [수정대상] ${o.title}: ${o.summary}`)
        .join('\n');
      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: outlineMaxTokens,
        jsonMode: true,
        systemPrompt: [
          '당신은 웹소설·웹툰 스토리 아키텍트입니다.',
          '기존 확정된 장([확정·수정금지])의 사건과 서사 흐름은 절대 변경하지 말고, 오직 [수정대상] 미확정 장의 목차만 업데이트하세요.',
          '새로 추가되거나 변경된 인물 설정을 세계관·장르와 자연스럽게 어우러지도록 [수정대상] 장들의 제목과 줄거리에 반영하세요.',
          '반드시 JSON 객체 {"outlines":[{"chapter":4,"title":"...","summary":"..."}]} 형태로 [수정대상] 장들만 빠짐없이 반환하세요.',
        ].join('\n'),
        userPrompt: [
          '[1순위 · 최신 세계관 & 캐릭터 시트]',
          payload.worldviewContext ? '세계관: ' + payload.worldviewContext : '세계관: 미지정',
          payload.characterContext ? '등장인물:\n' + payload.characterContext : '등장인물: 미지정',
          payload.targetCharacterName ? '중점 반영 인물: ' + payload.targetCharacterName : '',
          '',
          '[2순위 · 선택 장르 (핵심 정의 및 복수 결합 규칙)]',
          buildGenrePromptBlock(payload.genre, payload.genreDetail),
          '',
          '[확정된 장 — 맥락 유지용, 출력에서 제외]',
          lockedSummary || '없음',
          '',
          '[수정대상 미확정 장 — 이 장들만 JSON으로 반환]',
          editableSummary || '없음',
        ]
          .filter((line) => line !== undefined)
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

    if (step === 'SERIES_TITLES') {
      const chainResult = await runTierChain({
        tier,
        geminiKeys: apiKeys,
        groqKeys,
        maxOutputTokens: 1024,
        jsonMode: true,
        systemPrompt: [
          '당신은 카카오페이지·네이버시리즈·문피아 최상위권 웹소설·웹툰 킬러 타이틀 카피라이터입니다.',
          '제공된 3대 요소([장르], [목차(인덱스)], [세계관 & 캐릭터 시트])를 모두 동시에 결합해, 독자가 스크롤을 멈추고 무조건 클릭하게 만드는 **후킹 극대화 제목 후보 4개**를 작성하세요.',
          '작성 원칙:',
          '1) 평범하고 추상적인 문학적 제목(예: "붉은 달의 비밀", "운명의 길")은 절대 금지합니다.',
          '2) 대중에게 반응이 폭발하는 인기 키워드·갈등·반전·대비·직업/신분·강렬한 욕망·카타르시스 요소를 적극 활용하세요.',
          '3) 4개의 후보는 서로 다른 후킹 문법(예: ① 직관적 사이다/반전형 ② 자극적 대사/상황훅형 ③ 신분·관계 도발형 ④ 미스터리/금기 자극형)으로 다양하게 뽑으세요.',
          '4) 반드시 JSON 객체 {"titles":["제목1","제목2","제목3","제목4"]} 형태로만 답하세요.',
        ].join('\n'),
        userPrompt: [
          '[필수 요소 1 · 확정된 장르 (핵심 정의 및 복수 결합 규칙)]',
          buildGenrePromptBlock(payload.genre, payload.genreDetail),
          '',
          '[필수 요소 2 · 확정된 세계관 & 캐릭터 시트]',
          payload.worldviewContext ? '세계관: ' + payload.worldviewContext : '세계관: 미지정',
          payload.characterContext ? '등장인물:\n' + payload.characterContext : '등장인물: ' + (payload.protagonistSetting || '미지정'),
          '',
          '[필수 요소 3 · 확정된 30장 목차(인덱스) 요약]',
          payload.outlineSummary || '목차 요약 없음',
          payload.ifEvent ? '\n[원포인트 변수]\n' + payload.ifEvent : '',
          payload.hookDirective ? '\n[추가 후킹 지침]\n' + payload.hookDirective : '',
          '',
          '위 3대 요소를 모두 녹여 클릭률(CTR)과 몰입 기대감을 극대화한 제목 4개를 JSON으로 추천하세요.',
        ]
          .filter((line) => line !== undefined)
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
          '당신은 몰입감 높은 한국어 웹소설 작가입니다. 지정된 장르의 톤앤매너와 갈등 구조를 강하게 살리고, 대사, 행동, 감정선, 장면 전환을 생생하게 묘사하며 해당 회차 본문을 작성하세요. 분량은 공백 포함 3,000~3,200자 목표(최대 3,300자 이하)로 기승전결이 완결되게 작성하세요.',
        userPrompt: [
          '작품명: ' + (payload.seriesTitle || '무제'),
          '[장르 문체·분위기·갈등 구조 필수 반영]\n' + buildGenrePromptBlock(payload.genre, payload.genreDetail),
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
