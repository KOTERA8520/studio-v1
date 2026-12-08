import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

type TierKey = 'FLASH' | 'PRO' | 'ULTRA';

interface GeminiErrorPayload {
  message?: string;
}

interface GeminiPart {
  text?: string;
}

interface GeminiCandidate {
  content?: {
    parts?: GeminiPart[];
  };
}

interface GeminiGenerateResponse {
  error?: GeminiErrorPayload;
  candidates?: GeminiCandidate[];
}

interface GenerateRequestBody {
  step?: string;
  tier?: string;
  payload?: Record<string, any>;
}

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

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

let roundRobinCursor = 0;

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
    const ctx = (globalThis as Record<symbol, any>)[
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

function extractTextFromGeminiResponse(json: GeminiGenerateResponse | null): string {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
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
  const safeModel = cleanModelName(params.model, TIER_MODEL_MAP.FLASH);
  const endpoint = `${GEMINI_API_BASE}${encodeURIComponent(safeModel)}:generateContent`;

  new URL(endpoint);

  for (let idx = 0; idx < orderedKeys.length; idx++) {
    const key = cleanToken(orderedKeys[idx]);
    if (!key) continue;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 55000);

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

      const data = (await res.json().catch(() => null)) as GeminiGenerateResponse | null;
      if (!res.ok) {
        const apiErrMsg =
          data?.error?.message ||
          'Gemini API 오류 (HTTP ' + res.status + ', 모델: ' + safeModel + ')';
        const err = new Error(sanitizeErrorText(apiErrMsg));
        lastError = err;

        if (idx < orderedKeys.length - 1 && isRetryableKeyError(res.status, apiErrMsg)) {
          continue;
        }
        throw err;
      }

      const text = extractTextFromGeminiResponse(data);
      if (!text) {
        const emptyErr = new Error(
          '모델(' + safeModel + ')에서 빈 응답이 반환되었습니다.'
        );
        lastError = emptyErr;
        if (idx < orderedKeys.length - 1) {
          continue;
        }
        throw emptyErr;
      }

      return text;
    } catch (err: any) {
      const baseMsg = sanitizeErrorText(err?.message || err);
      const detailedMsg =
        baseMsg +
        ' [url=' +
        endpoint +
        ', keyLen=' +
        key.length +
        ', startsWithAIza=' +
        key.startsWith('AIza') +
        ']';
      const cleanedErr = new Error(detailedMsg);
      cleanedErr.name = err?.name || 'Error';
      lastError = cleanedErr;
      const isLast = idx === orderedKeys.length - 1;
      if (isLast) {
        throw cleanedErr;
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
    const body = (await req.json().catch(() => ({}))) as GenerateRequestBody;
    const step = String(body?.step || '');
    const rawTier = String(body?.tier || 'FLASH').toUpperCase();
    tier = rawTier === 'PRO' || rawTier === 'ULTRA' ? rawTier : 'FLASH';
    modelUsed = cleanModelName(TIER_MODEL_MAP[tier], TIER_MODEL_MAP.FLASH);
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

      const parsed = parseJsonSafe(raw);
      return NextResponse.json({
        success: true,
        tier,
        modelUsed,
        data: { packages: Array.isArray(parsed?.packages) ? parsed.packages : [] },
      });
    }

    if (step === 'SERIES_TITLES') {
      const raw = await callGeminiTextWithPool({
        apiKeys,
        model: modelUsed,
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

      const parsed = parseJsonSafe(raw);
      return NextResponse.json({
        success: true,
        tier,
        modelUsed,
        data: { titles: Array.isArray(parsed?.titles) ? parsed.titles : [] },
      });
    }

    if (step === 'NOVEL') {
      const chNum = Number(payload.chapterNumber || 1);
      const text = await callGeminiTextWithPool({
        apiKeys,
        model: modelUsed,
        maxOutputTokens: maxTokens,
        jsonMode: false,
        systemPrompt:
          '당신은 몰입감 높은 한국어 웹소설 작가입니다. 대사, 행동, 감정선, 장면 전환을 생생하게 묘사하며 해당 회차 본문을 작성하세요.',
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
          '자연스럽고 흡입력 있는 제' + chNum + '장 본문을 작성해 주세요.',
        ]
          .filter(Boolean)
          .join('\n\n'),
      });

      return NextResponse.json({
        success: true,
        tier,
        modelUsed,
        data: { content: text },
      });
    }

    if (step === 'STORYBOARD') {
      const raw = await callGeminiTextWithPool({
        apiKeys,
        model: modelUsed,
        maxOutputTokens: maxTokens,
        jsonMode: true,
        systemPrompt:
          '당신은 웹툰 콘티 연출가입니다. 반드시 {"storyboards":[{"id":"sb-1","sceneNumber":1,"cameraAngle":"...","narrationOrDialogue":"...","visualPrompt":"...","imageStatus":"IDLE"}]} JSON 형태로 10컷을 구성하세요.',
        userPrompt: [
          '제' + (payload.chapterNumber || 1) + '장 본문:\n' + String(payload.novelContent || '').slice(0, 3500),
          payload.protagonistSetting ? '주인공 외형: ' + payload.protagonistSetting : '',
          payload.ifEvent ? '원포인트 시나리오 변경: ' + payload.ifEvent : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
      });

      const parsed = parseJsonSafe(raw);
      return NextResponse.json({
        success: true,
        tier,
        modelUsed,
        data: { storyboards: Array.isArray(parsed?.storyboards) ? parsed.storyboards : [] },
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
    const rawMsg = isAbort
      ? tier + '(' + modelUsed + ') 응답 대기 시간이 초과되었습니다.'
      : err?.message || tier + '(' + modelUsed + ') 생성 처리 중 오류가 발생했습니다.';
    const message = sanitizeErrorText(rawMsg);

    return NextResponse.json(
      {
        success: false,
        tier,
        modelUsed,
        error: message,
        detail: 'tier=' + tier + ', model=' + modelUsed,
      },
      { status: isAbort ? 504 : 500 }
    );
  }
}
