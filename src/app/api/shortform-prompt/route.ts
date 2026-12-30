import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_ACTION_COSTS,
  ENS_ULTRA_LOCK_MESSAGE,
  ENS_ULTRA_MIN_BALANCE,
  adjustEnsBalance,
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
  readBindingOrEnv,
  verifyChairmanRequest,
} from '@/lib/ensPoints';

export const runtime = 'edge';

type PromptTier = 'FLASH' | 'PRO' | 'ULTRA';

const TIER_TO_ACTION_KEY: Record<PromptTier, 'text_flash_meta' | 'text_pro_meta' | 'text_ultra_meta'> = {
  FLASH: 'text_flash_meta',
  PRO: 'text_pro_meta',
  ULTRA: 'text_ultra_meta',
};

const MIN_REQUIRED_WEBTOON_CUTS = 15;
const TARGET_CLIP_COUNT = 6;

const GROQ_MODEL_CHAIN = [
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-20b',
];

const GEMINI_RELAY_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini';
const GEMINI_MODELS: Record<'PRO' | 'ULTRA', string> = {
  PRO: 'gemini-3.8-flash',
  ULTRA: 'gemini-helium',
};

const IN_FLIGHT_TTL_MS = 90_000;
const inFlightLocks = new Map<string, number>();

function acquireLock(key: string): boolean {
  const now = Date.now();
  const prev = inFlightLocks.get(key);
  if (prev && now - prev < IN_FLIGHT_TTL_MS) return false;
  inFlightLocks.set(key, now);
  return true;
}

function releaseLock(key: string): void {
  inFlightLocks.delete(key);
}

interface ScenarioCutPayload {
  index?: number;
  visualPrompt?: string;
  dialogue?: string;
  actionDesc?: string;
  expressionDesc?: string;
  cameraAngle?: string;
  sfx?: string;
  bgmMood?: string;
  subtitleText?: string;
}

interface VideoStylePayload {
  id: string;
  label: string;
  descKo: string;
  promptEn: string;
  antiDriftEn: string;
}

export interface GeneratedClipPrompt {
  clipNumber: number;
  timeRange: string;
  title: string;
  flowPromptEn: string;
  flowPromptKo: string;
  dialogue: string;
  cameraGuide: string;
  audioNote: string;
  refCharacterNames: string[];
  videoStyleLabel: string;
}

function getGroqKey(req: NextRequest): string {
  return String(
    readBindingOrEnv(req, 'GROQ_API_KEY') ||
      readBindingOrEnv(req, 'GROQ_KEY') ||
      '',
  ).trim();
}

function getGeminiKeys(req: NextRequest): string[] {
  const names = [
    'GEMINI_API_KEY',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
    'GEMINI_API_KEY_3',
    'GEMINI_API_KEY_4',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'GOOGLE_API_KEY',
  ];
  const out: string[] = [];
  for (const name of names) {
    const val = String(readBindingOrEnv(req, name) || '').trim();
    if (val && !out.includes(val)) out.push(val);
  }
  return out;
}

function extractJsonObjectText(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/```(?:json)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    return cleaned.slice(start, end + 1);
  }
  return cleaned;
}

function buildPromptsInstruction(input: {
  projectTitle: string;
  chapterNumber: number;
  novelContent: string;
  worldviewText: string;
  characterText: string;
  scenarioCuts: ScenarioCutPayload[];
  refCharacterNames: string[];
  videoStyle: VideoStylePayload;
}): { system: string; user: string } {
  const cutsText = input.scenarioCuts
    .slice(0, 5)
    .map((c, idx) => {
      const cNum = typeof c.index === 'number' ? c.index : idx + 1;
      return [
        `[웹툰 시나리오 컷 #${cNum}]`,
        `카메라: ${String(c.cameraAngle || '-').trim()}`,
        `대사: ${String(c.dialogue || c.subtitleText || '-').trim()}`,
        `행동: ${String(c.actionDesc || '-').trim()}`,
        `감정: ${String(c.expressionDesc || '-').trim()}`,
        `SFX: ${String(c.sfx || '-').trim()}`,
        `BGM: ${String(c.bgmMood || '-').trim()}`,
        `영문비주얼: ${String(c.visualPrompt || '-').trim()}`,
      ].join(' | ');
    })
    .join('\n');

  const system = [
    'You are a top Korean short-form video director specializing in AI video generation (Google Flow / Dreamina / PixVerse, 10-second clips, 9:16 vertical, built-in native audio).',
    'Generate EXACTLY 6 sequential 10-second video clip prompts (total 60 seconds: 0s~10s, 10s~20s, 20s~30s, 30s~40s, 40s~50s, 50s~60s) faithfully adapting one chapter.',
    `HIGHEST PRIORITY — MANDATORY UNIFIED VIDEO VISUAL STYLE LOCK: "${input.videoStyle.label}" -> ${input.videoStyle.promptEn}. ${input.videoStyle.antiDriftEn}. Even if the source webtoon cuts used a completely different art style (e.g., oil painting vs live-action), IGNORE the webtoon medium and render ALL 6 video clips strictly and consistently in this selected video mode!`,
    'STRICT SOURCE PRIORITY FOR STORY/EVENTS: (1) Full Chapter Novel Text -> (2) Worldview & Character Sheet Text -> (3) 5 Webtoon Scenario Cuts.',
    'Every flowPromptEn MUST begin with the exact visual style lock description, followed by vivid, copy-paste-ready English (70 to 120 words) specifying subject motion, camera movement, lighting/weather, pacing over 10 seconds, explicit reference to registered character consistency (exact same face/hair/outfit from attached character sheet), and natural built-in audio/SFX mood (never request silent video).',
    'Every flowPromptKo MUST start with the chosen Korean video mode label and explain the scene direction in Korean.',
    'Output strict valid JSON only without markdown fences.',
  ].join(' ');

  const user = [
    `작품명: ${input.projectTitle} / 제${input.chapterNumber}장`,
    `=== [최우선 공통 동영상 모드 (6개 전 클립 통일 고정)] ===`,
    `모드명: ${input.videoStyle.label}`,
    `모드 설명: ${input.videoStyle.descKo}`,
    `필수 영문 스타일 지침: ${input.videoStyle.promptEn} (${input.videoStyle.antiDriftEn})`,
    `※ 2단계 웹툰 화풍과 다르더라도 반드시 위 동영상 모드로 6개 전 클립의 톤·질감·조명을 통일하세요.`,
    '',
    `등록 캐릭터 레지스트리(첨부 참조용 이름): ${input.refCharacterNames.length > 0 ? input.refCharacterNames.join(', ') : '(미등록)'}`,
    '',
    '=== [1순위 참조: 해당 장 웹소설 전문] ===',
    input.novelContent ? input.novelContent.slice(0, 12000) : '(웹소설 본문 없음 — 2·3순위 참조)',
    '',
    '=== [2순위 참조: 세계관 · 캐릭터 소개 텍스트] ===',
    `세계관: ${input.worldviewText || '(없음)'}`,
    `캐릭터: ${input.characterText || '(없음)'}`,
    '',
    '=== [3순위 참조: 해당 장 웹툰 시나리오 5컷] ===',
    cutsText || '(시나리오 정보 없음)',
    '',
    '반드시 아래 JSON 스키마로 클립 6개(clipNumber 1~6)를 정확히 출력하세요:',
    '{"clips":[{"clipNumber":1,"timeRange":"0s~10s","title":"클립 제목","flowPromptEn":"[VIDEO STYLE: ...] ...","flowPromptKo":"[동영상 모드: ...] 한국어 연출 설명","dialogue":"핵심 대사 또는 내레이션","cameraGuide":"카메라 워킹","audioNote":"내장 오디오·효과음·분위기","refCharacterNames":["인물명"]}]}',
  ].join('\n');

  return { system, user };
}

function normalizeGeneratedClips(
  rawJson: unknown,
  fallbackNames: string[],
  videoStyle: VideoStylePayload,
): GeneratedClipPrompt[] {
  const obj = rawJson && typeof rawJson === 'object' ? (rawJson as Record<string, unknown>) : {};
  const arr = Array.isArray(obj.clips) ? obj.clips : [];
  const out: GeneratedClipPrompt[] = [];

  const enStylePrefix = `[VIDEO STYLE LOCK: ${videoStyle.label} — ${videoStyle.promptEn}. ${videoStyle.antiDriftEn}.]`;
  const koStylePrefix = `[동영상 모드: ${videoStyle.label} — ${videoStyle.descKo}]`;

  for (let i = 0; i < TARGET_CLIP_COUNT; i += 1) {
    const item = (arr[i] && typeof arr[i] === 'object' ? arr[i] : {}) as Record<string, unknown>;
    const clipNumber = i + 1;
    const defaultTime = `${i * 10}s~${(i + 1) * 10}s`;
    let en = String(item.flowPromptEn || item.promptEn || item.prompt || '').trim();
    let ko = String(item.flowPromptKo || item.promptKo || item.description || '').trim();
    if (!en && !ko) {
      throw new Error(`클립 #${clipNumber} 프롬프트 응답이 비어 있습니다.`);
    }

    // 모든 클립 맨 앞 기본 문구로 선택된 동영상 모드 + 설명 강제 보장 (이중 통일 잠금)
    if (!en.toLowerCase().includes('video style lock') && !en.toLowerCase().includes(videoStyle.promptEn.slice(0, 22).toLowerCase())) {
      en = `${enStylePrefix} ${en}`;
    }
    if (!ko.includes('동영상 모드:')) {
      ko = `${koStylePrefix}\n${ko || en}`;
    }

    const rawRefs = Array.isArray(item.refCharacterNames)
      ? item.refCharacterNames.map((n) => String(n || '').trim()).filter(Boolean)
      : fallbackNames.slice(0, 2);

    out.push({
      clipNumber,
      timeRange: String(item.timeRange || defaultTime).trim(),
      title: String(item.title || `클립 #${clipNumber}`).trim(),
      flowPromptEn: en || ko,
      flowPromptKo: ko || en,
      dialogue: String(item.dialogue || '').trim(),
      cameraGuide: String(item.cameraGuide || '시네마틱 9:16 트래킹 샷').trim(),
      audioNote: String(item.audioNote || '기본 내장 오디오 · 현장 효과음 포함').trim(),
      refCharacterNames: rawRefs,
      videoStyleLabel: videoStyle.label,
    });
  }

  return out;
}

async function callGroqForPrompts(
  req: NextRequest,
  system: string,
  user: string,
): Promise<{ text: string; modelUsed: string }> {
  const apiKey = getGroqKey(req);
  if (!apiKey) throw new Error('GROQ_API_KEY 환경변수가 설정되지 않았습니다.');

  let lastErr = '';
  for (const model of GROQ_MODEL_CHAIN) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(45000),
        body: JSON.stringify({
          model,
          temperature: 0.55,
          max_tokens: 4500,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      });
      if (!res.ok) {
        const errBody = (await res.text().catch(() => '')).slice(0, 160);
        lastErr = `GROQ HTTP ${res.status} (${model}): ${errBody}`;
        if (res.status === 400 || res.status === 404 || res.status === 429 || res.status >= 500) {
          continue;
        }
        throw new Error(lastErr);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = String(data?.choices?.[0]?.message?.content || '').trim();
      if (content) return { text: content, modelUsed: model };
      lastErr = `GROQ 응답이 비어 있습니다. (${model})`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'GROQ 호출 오류';
    }
  }
  throw new Error(lastErr || 'Groq 프롬프트 생성에 실패했습니다.');
}

async function callGeminiRelayForPrompts(
  req: NextRequest,
  tier: 'PRO' | 'ULTRA',
  system: string,
  user: string,
): Promise<{ text: string; modelUsed: string }> {
  const keys = getGeminiKeys(req);
  const modelUsed = GEMINI_MODELS[tier];
  if (keys.length === 0) throw new Error('GEMINI_API_KEY 환경변수가 설정되지 않았습니다.');

  const path = `v1beta/models/${encodeURIComponent(modelUsed)}:streamGenerateContent`;
  const url = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(path)}&alt=sse`;
  let lastErr = '';

  for (const key of keys) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        signal: AbortSignal.timeout(55000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 6144,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) {
        const errText = (await res.text().catch(() => '')).slice(0, 140);
        lastErr = `GEMINI HTTP ${res.status} (${modelUsed}): ${errText}`;
        if (![403, 429, 500, 502, 503].includes(res.status)) break;
        continue;
      }
      const sseText = await res.text();
      let assembled = '';
      for (const line of sseText.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const chunk = JSON.parse(payload) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string; thought?: boolean }> };
            }>;
          };
          for (const part of chunk.candidates?.[0]?.content?.parts || []) {
            if (typeof part.text === 'string' && part.thought !== true) {
              assembled += part.text;
            }
          }
        } catch {
          // ignore partial SSE chunk
        }
      }
      if (assembled.trim()) return { text: assembled.trim(), modelUsed };
      lastErr = `GEMINI 응답이 비어 있습니다. (${modelUsed})`;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'GEMINI 호출 오류';
    }
  }
  throw new Error(lastErr || 'Gemini 프롬프트 생성에 실패했습니다.');
}

export async function POST(req: NextRequest) {
  let lockKey = '';
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, chargedEns: 0, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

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
          chargedEns: 0,
          error: '이 작업은 작업실 입장하신 후 이용하실 수 있습니다',
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawTier = String(body.tier || 'FLASH').trim().toUpperCase();
    const tier: PromptTier =
      rawTier === 'PRO' || rawTier === 'ULTRA' ? rawTier : 'FLASH';

    const projectTitle = String(body.projectTitle || '무제').trim() || '무제';
    const chapterNumber = Math.max(1, Math.trunc(Number(body.chapterNumber || 1)) || 1);
    const completedCutCount = Math.trunc(Number(body.completedCutCount || 0));

    if (!Number.isFinite(completedCutCount) || completedCutCount < MIN_REQUIRED_WEBTOON_CUTS) {
      return NextResponse.json(
        {
          success: false,
          code: 'WEBTOON_INCOMPLETE',
          chargedEns: 0,
          error: `제${chapterNumber}장 웹툰이 아직 완성되지 않았습니다. (현재 ${Math.max(0, completedCutCount)}/${MIN_REQUIRED_WEBTOON_CUTS}컷 — 15컷 완성 후 생성 가능)`,
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const videoStyle: VideoStylePayload = {
      id: String(body.videoStyleId || 'cinematic_film').trim(),
      label: String(body.videoStyleLabel || '시네마틱 / 영화 모드 (Cinematic / Film)').trim(),
      descKo: String(
        body.videoStyleDesc ||
          '영화 같은 조명, 색감, 피사계 심도(아웃포커싱)가 적용된 고품질 실사 스타일입니다.',
      ).trim(),
      promptEn: String(
        body.videoStylePromptEn ||
          'Cinematic live-action film mode, dramatic movie lighting, rich filmic color grading, shallow depth of field bokeh, 35mm cinema lens aesthetics',
      ).trim(),
      antiDriftEn: String(
        body.videoStyleAntiDriftEn ||
          'strictly live-action cinema footage, not 2D cartoon, not flat painting',
      ).trim(),
    };

    const novelContent = String(body.novelContent || '').trim();
    const worldviewText = String(body.worldviewText || '').trim();
    const characterText = String(body.characterText || '').trim();
    const scenarioCuts = Array.isArray(body.scenarioCuts)
      ? (body.scenarioCuts as ScenarioCutPayload[])
      : [];
    const refCharacterNames = Array.isArray(body.refCharacterNames)
      ? body.refCharacterNames.map((n) => String(n || '').trim()).filter(Boolean)
      : [];

    if (!novelContent && scenarioCuts.length === 0) {
      return NextResponse.json(
        {
          success: false,
          chargedEns: 0,
          error: '참조할 웹소설 본문 또는 웹툰 시나리오 데이터가 없습니다.',
        },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const actionKey = TIER_TO_ACTION_KEY[tier];
    const costEns = ENS_ACTION_COSTS[actionKey];

    const lockId = userSession?.email || (isChairman ? 'chairman' : 'anon');
    lockKey = `sfp:${lockId}:${projectTitle}:ch${chapterNumber}`;
    if (!acquireLock(lockKey)) {
      lockKey = '';
      return NextResponse.json(
        {
          success: false,
          code: 'IN_FLIGHT_LOCKED',
          chargedEns: 0,
          error: '이미 6클립 프롬프트를 생성 중입니다. 잠시만 기다려 주세요.',
        },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const chargeEmail = userSession?.email || '';
    if (chargeEmail) {
      const user = await ensureEnsUser(db, chargeEmail, userSession?.nickname);
      if (tier === 'ULTRA' && !isChairman && user.balance_ens < ENS_ULTRA_MIN_BALANCE) {
        return NextResponse.json(
          { success: false, code: 'ULTRA_LOCKED', chargedEns: 0, error: ENS_ULTRA_LOCK_MESSAGE },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    const receiptKey = `SFP_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let balanceEns: number | null = null;
    let earnedEns: number | null = null;

    if (chargeEmail) {
      const deductRes = await adjustEnsBalance(
        db,
        chargeEmail,
        -costEns,
        `숏폼 6클립 프롬프트 생성(${tier}/제${chapterNumber}장/${videoStyle.id}) [KEY:${receiptKey}]`,
        chargeEmail,
        userSession?.nickname,
      );
      if (!deductRes.ok || !deductRes.user) {
        return NextResponse.json(
          {
            success: false,
            code: 'INSUFFICIENT_ENS',
            chargedEns: 0,
            error: deductRes.error || `엔스포인트가 부족합니다. (필요: ${costEns}엔스)`,
          },
          { status: 402, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      balanceEns = deductRes.user.balance_ens;
      earnedEns = deductRes.user.earned_ens;
    }

    try {
      const { system, user } = buildPromptsInstruction({
        projectTitle,
        chapterNumber,
        novelContent,
        worldviewText,
        characterText,
        scenarioCuts,
        refCharacterNames,
        videoStyle,
      });

      const llmRes =
        tier === 'FLASH'
          ? await callGroqForPrompts(req, system, user)
          : await callGeminiRelayForPrompts(req, tier, system, user);

      const jsonText = extractJsonObjectText(llmRes.text);
      const parsed = JSON.parse(jsonText) as unknown;
      const clips = normalizeGeneratedClips(parsed, refCharacterNames, videoStyle);

      return NextResponse.json(
        {
          success: true,
          tier,
          costEns,
          chargedEns: chargeEmail ? costEns : 0,
          balanceEns,
          earnedEns,
          canUseUltra: balanceEns !== null ? balanceEns >= ENS_ULTRA_MIN_BALANCE : isChairman,
          modelUsed: llmRes.modelUsed,
          videoStyleLabel: videoStyle.label,
          videoApiCalled: false,
          receiptKey,
          clips,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    } catch (genErr) {
      if (chargeEmail) {
        const refund = await adjustEnsBalance(
          db,
          chargeEmail,
          costEns,
          `자동 환불: 숏폼 프롬프트 생성 실패(${tier}) [REFUND:${receiptKey}]`,
          'SYSTEM',
        );
        balanceEns = refund.user?.balance_ens ?? balanceEns;
        earnedEns = refund.user?.earned_ens ?? earnedEns;
      }
      const msg = genErr instanceof Error ? genErr.message : '프롬프트 생성 오류';
      return NextResponse.json(
        {
          success: false,
          refunded: Boolean(chargeEmail),
          balanceEns,
          earnedEns,
          canUseUltra: balanceEns !== null ? balanceEns >= ENS_ULTRA_MIN_BALANCE : isChairman,
          error: chargeEmail ? `${msg} (${costEns}엔스 자동 환불 완료)` : msg,
        },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        chargedEns: 0,
        error: err instanceof Error ? err.message : '숏폼 프롬프트 API 오류',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    if (lockKey) releaseLock(lockKey);
  }
}