import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

type TierKey = 'FLASH' | 'PRO' | 'ULTRA';

const TIER_MODEL_MAP: Record<TierKey, string> = {
  FLASH: 'gemini-3.5-flash',
  PRO: 'gemini-3.8-flash',
  ULTRA: 'gemini-4-hydrogen',
};

const TIER_TOKEN_LIMITS: Record<TierKey, number> = {
  FLASH: 4096,
  PRO: 8192,
  ULTRA: 8192,
};

let roundRobinCursor = 0;

function parseKeyList(raw: unknown): string[] {
  if (!raw) return [];
  return String(raw)
    .split(/[\s,;\n]+/)
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

function collectServerApiKeys(): { keys: string[]; detectedEnvNames: string[] } {
  const candidates: string[] = [];
  const detectedEnvNames: string[] = [];

  const staticEntries: Array<[string, string | undefined]> = [
    ['GEMINI_API_KEY', process.env.GEMINI_API_KEY],
    ['GOOGLE_GENERATIVE_AI_API_KEY', process.env.GOOGLE_GENERATIVE_AI_API_KEY],
    ['GOOGLE_API_KEY', process.env.GOOGLE_API_KEY],
    ['NEXT_PUBLIC_GEMINI_API_KEY', process.env.NEXT_PUBLIC_GEMINI_API_KEY],
    ['GEMINI_API_KEYS', process.env.GEMINI_API_KEYS],
    ['GEMINI_API_KEY_1', process.env.GEMINI_API_KEY_1],
    ['GEMINI_API_KEY_2', process.env.GEMINI_API_KEY_2],
    ['GEMINI_API_KEY_3', process.env.GEMINI_API_KEY_3],
    ['GEMINI_API_KEY_4', process.env.GEMINI_API_KEY_4],
    ['GEMINI_API_KEY_5', process.env.GEMINI_API_KEY_5],
    ['GEMINI_API_KEY_6', process.env.GEMINI_API_KEY_6],
    ['GEMINI_API_KEY_7', process.env.GEMINI_API_KEY_7],
    ['GEMINI_API_KEY_8', process.env.GEMINI_API_KEY_8],
    ['GEMINI_API_KEY_9', process.env.GEMINI_API_KEY_9],
    ['GEMINI_API_KEY_10', process.env.GEMINI_API_KEY_10],
  ];

  for (const [envName, rawValue] of staticEntries) {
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

  return { keys: candidates, detectedEnvNames };
}

function getOrderedApiKeys(apiKeys: string[]): string[] {
  if (apiKeys.length <= 1) return apiKeys;
  const start = roundRobinCursor % apiKeys.length;
  roundRobinCursor = (roundRobinCursor + 1) % apiKeys.length;
  return [...apiKeys.slice(start), ...apiKeys.slice(0, start)];
}

function isRetryableKeyError(status: number, message: string): boolean {
  const lower = (message || '').toLowerCase();
  return (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('api_key_invalid') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable')
  );
}

function extractTextFromGeminiResponse(json: any): string {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

function parseJsonSafe(raw: string): any {
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiTextWithPool(params: {
  apiKeys: string[];
  model: string;
  systemPrompt: string;
  userPrompt: string;
  maxOutputTokens: number;
  jsonMode?: boolean;
}) {
  const orderedKeys = getOrderedApiKeys(params.apiKeys);
  let lastError: Error | null = null;

  for (let idx = 0; idx < orderedKeys.length; idx++) {
    const key = orderedKeys[idx];
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 55000);

    try {
      const modelPath = encodeURIComponent(String(params.model || 'gemini-3.5-flash').trim());
      const keyParam = encodeURIComponent(String(key || '').trim());
      const endpoint =
        '[https://generativelanguage.googleapis.com/v1beta/models/](https://generativelanguage.googleapis.com/v1beta/models/)' +
        modelPath +
        ':generateContent?key=' +
        keyParam;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const apiErrMsg =
          data?.error?.message ||
          'Gemini API 오류 (HTTP ' + res.status + ', 모델: ' + params.model + ')';
        const err = new Error(apiErrMsg);
        lastError = err;

        if (idx < orderedKeys.length - 1 && isRetryableKeyError(res.status, apiErrMsg)) {
          continue;
        }
        throw err;
      }

      const text = extractTextFromGeminiResponse(data);
      if (!text) {
        const emptyErr = new Error(
          '모델(' + params.model + ')에서 빈 응답이 반환되었습니다.'
        );
        lastError = emptyErr;
        if (idx < orderedKeys.length - 1) {
          continue;
        }
        throw emptyErr;
      }

      return text;
    } catch (err: any) {
      lastError = err;
      const isLast = idx === orderedKeys.length - 1;
      if (isLast) {
        throw err;
      }
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError || new Error('사용 가능한 Gemini API 키가 없습니다.');
}

export async function POST(req: NextRequest) {
  let tier: TierKey = 'FLASH';
  let modelUsed = TIER_MODEL_MAP.FLASH;

  try {
    const body = await req.json().catch(() => ({}));
    const step = String(body?.step || '');
    const rawTier = String(body?.tier || 'FLASH').toUpperCase();
    tier = rawTier === 'PRO' || rawTier === 'ULTRA' ? rawTier : 'FLASH';
    modelUsed = TIER_MODEL_MAP[tier];
    const maxTokens = TIER_TOKEN_LIMITS[tier];
    const payload = body?.payload || {};
    const { keys: apiKeys, detectedEnvNames } = collectServerApiKeys();

    if (apiKeys.length === 0) {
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
      const raw = await callGeminiTextWithPool({
        apiKeys,
        model: modelUsed,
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

      const parsed = parseJsonSafe(raw);
      return NextResponse.json({
        success: true,
        tier,
        modelUsed,
        data: { outlines: Array.isArray(parsed?.outlines) ? parsed.outlines : [] },
      });
    }

    if (step === 'WORLD_CHAR_PACKAGES') {
      const raw = await callGeminiTextWithPool({
        apiKeys,
        model: modelUsed,
        maxOutput
