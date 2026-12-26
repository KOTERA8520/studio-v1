import { NextRequest, NextResponse } from 'next/server';
import type {
  ImageResolution,
  StoryboardCut,
  StoryboardScenario,
  SubtitleStyle,
  Tier,
} from '@/types/storyboard';

export const runtime = 'edge';

type CharacterSheetType = 'bodyFront' | 'bodyBack' | 'faceFront' | 'faceSide';

function buildCharacterSheetPrompt(
  sheetType: CharacterSheetType,
  name: string,
  identityPrompt: string,
  wardrobePrompt: string,
): string {
  const idText =
    identityPrompt.trim() ||
    'Korean adult character, consistent build and proportions';
  const outfitText = wardrobePrompt.trim() || 'practical everyday clothing';

  if (sheetType === 'bodyFront') {
    return `Outfit and body proportion turnaround sheet of ${name}, STRICT NECK-DOWN FRAMING cropped cleanly below the collarbone and shoulders down to the shoes, top edge of canvas cuts across the base of the neck, torso arms hands legs and footwear centered in neutral standing front pose. Body build and outfit: ${idText}, wearing ${outfitText}. Plain solid light gray background, flat even lighting, clean silhouette.`;
  }
  if (sheetType === 'bodyBack') {
    return `Character turnaround reference sheet, FULL BODY REAR BACK VIEW of ${name}, neutral A-pose standing straight facing away from camera, clear back of hairstyle, shoulders, jacket and footwear details. Character and outfit: ${idText}, wearing ${outfitText}. Plain solid light gray studio background, even flat studio lighting, zero text, zero labels.`;
  }
  if (sheetType === 'faceFront') {
    return `Character turnaround reference portrait, STRICT FRONT VIEW head and shoulders close-up of ${name}, neutral calm expression looking directly at camera, clear eyes, eyebrows, nose, lips, jawline, skin tone, and exact hairstyle. Identity: ${idText}, collar hint: ${outfitText}. Plain solid light gray studio background, even flat studio lighting, symmetrical composition, zero text, zero labels.`;
  }
  return `Character turnaround reference portrait, STRICT 90-DEGREE SIDE PROFILE head and shoulders close-up of ${name}, facing right, clear forehead, nose bridge, lips, chin, jawline, ear, and side hairstyle silhouette. Identity: ${idText}, collar hint: ${outfitText}. Plain solid light gray studio background, even flat studio lighting, zero text, zero labels.`;
}

function stripStageDirections(text: string): string {
  return String(text || '')
    .replace(
      /^\s*(대사|행동|감정|카메라|SFX|BGM|자막\s*\d*)\s*[:：]\s*/i,
      '',
    )
    .replace(
      /\([^)]*(속삭임|한숨|울먹|미소|정적|침묵|경고음|효과음)[^)]*\)/g,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function splitChapterIntoSegments(
  chapterContent: string,
  cutCount = 5,
): string[][] {
  const cleanBody = String(chapterContent || '')
    .replace(/\[제?\d+장[^\]]*\]/g, ' ')
    .replace(/\*\*[^*\n]{1,60}\*\*/g, ' ')
    .replace(/[#*`]/g, ' ');
  const rawSentences = cleanBody
    .replace(/[\r\n]+/g, ' ')
    .split(/(?<=[.!?…"?])\s+/)
    .map((s) => stripStageDirections(s))
    .filter((s) => s.length >= 10);

  if (rawSentences.length === 0) {
    return Array.from({ length: cutCount }, () => []);
  }
  const buckets: string[][] = Array.from({ length: cutCount }, () => []);
  rawSentences.forEach((sentence, idx) => {
    const bucketIdx = Math.min(
      cutCount - 1,
      Math.floor((idx * cutCount) / rawSentences.length),
    );
    const clipped =
      sentence.length > 92 ? `${sentence.slice(0, 88).trim()}…` : sentence;
    buckets[bucketIdx].push(clipped);
  });
  return buckets;
}

function isMergedLine(candidate: string, existing: string[]): boolean {
  if (existing.length < 2) return false;
  const a = existing[0].replace(/\s+/g, '');
  const b = existing[1].replace(/\s+/g, '');
  const c = candidate.replace(/\s+/g, '');
  if (a.length < 5 || b.length < 5) return false;
  const hitA = c.includes(a.slice(0, 5)) || c.includes(a.slice(-5));
  const hitB = c.includes(b.slice(0, 5)) || c.includes(b.slice(-5));
  return hitA && hitB;
}

function normalizeIndependentSubtitleLines(
  rawLines: string[],
  sfx: string,
  cutIndex: number,
  chapterSegmentLines: string[] = [],
): string[] {
  const cleaned = rawLines
    .map((t) => stripStageDirections(t))
    .filter((t) => t.length >= 6);

  const deduped: string[] = [];
  for (const line of cleaned) {
    if (!isMergedLine(line, deduped) && !deduped.includes(line)) {
      deduped.push(line);
    }
  }

  for (const seg of chapterSegmentLines) {
    if (deduped.length >= 3) break;
    const cleanSeg = stripStageDirections(seg);
    if (
      cleanSeg &&
      !isMergedLine(cleanSeg, deduped) &&
      !deduped.includes(cleanSeg)
    ) {
      deduped.push(cleanSeg);
    }
  }

  const sfxHook = sfx
    ? `${sfx.split('/')[0].trim()} — 다음 국면으로 시선이 옮겨간다.`
    : `컷 ${cutIndex}의 긴장이 다음 국면으로 이어진다.`;
  const fallbackHooks = [
    `컷 ${cutIndex}에서 감춰졌던 위협이 수면 위로 드러난다.`,
    sfxHook,
    '다음 선택이 남은 이들의 생존 방향을 결정짓는다.',
  ];

  let hIdx = 0;
  while (deduped.length < 3) {
    const cand =
      fallbackHooks[hIdx++] || `컷 ${cutIndex} · 다음 전환이 시작된다.`;
    if (!deduped.includes(cand)) deduped.push(cand);
  }
  return deduped.slice(0, 3);
}

function buildCutSubtitles(
  rawSubtitles: unknown,
  dialogue: string,
  sfx: string,
  cutIndex: number,
  chapterSegmentLines: string[] = [],
): Array<{ id: string; cutIndex: number; text: string }> {
  const rawExtracted = Array.isArray(rawSubtitles)
    ? rawSubtitles.map((item: any) =>
        typeof item === 'string'
          ? item
          : String(item?.text ?? item?.subtitleText ?? ''),
      )
    : String(dialogue || '').split(/\n+|\s*\/\s*|(?<=[.!?…])\s+/);

  const lines = normalizeIndependentSubtitleLines(
    rawExtracted,
    sfx,
    cutIndex,
    chapterSegmentLines,
  );
  return lines.map((text, sIdx) => ({
    id: `cut-${cutIndex}-sub-${sIdx + 1}`,
    cutIndex,
    text,
  }));
}

const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontSize: 38,
  color: '#ffffff',
  bgColor: '#090d16',
  bgOpacity: 0.72,
  strokeColor: '#000000',
  strokeWidth: 3,
  yPercent: 84,
  align: 'center',
};

const BFL_ENDPOINTS: Record<Tier, string> = {
  FLASH: 'https://api.bfl.ai/v1/flux-2-klein-4b',
  PRO: 'https://api.bfl.ai/v1/flux-kontext-pro',
  ULTRA: 'https://api.bfl.ai/v1/flux-pro-1.1-ultra',
};

function getBflFlashEndpoint(): string {
  try {
    const ctx = (globalThis as any)[Symbol.for('__cloudflare-request-context__')];
    const cfVal = ctx?.env?.BFL_FLASH_ENDPOINT;
    if (typeof cfVal === 'string' && cfVal.trim().startsWith('https://')) return cfVal.trim();
  } catch {
    // ignore
  }
  const envVal = process.env.BFL_FLASH_ENDPOINT;
  if (typeof envVal === 'string' && envVal.trim().startsWith('https://')) return envVal.trim();
  return BFL_ENDPOINTS.FLASH;
}

const GEMINI_RELAY_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini';
const GEMINI_STORYBOARD_MODELS: Record<'PRO' | 'ULTRA', string> = {
  PRO: 'gemini-3.8-flash',
  ULTRA: 'gemini-helium',
};

const GROQ_MODELS: Record<Tier, string> = {
  FLASH: 'openai/gpt-oss-120b',
  PRO: 'openai/gpt-oss-120b',
  ULTRA: 'openai/gpt-oss-120b',
};

const GROQ_MODEL_FALLBACK_CHAIN: Record<Tier, string[]> = {
  FLASH: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
  PRO: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
  ULTRA: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'],
};

function getGeminiApiKeysForStoryboard(): string[] {
  const out: string[] = [];
  const names = [
    'GEMINI_API_KEY',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
    'GEMINI_API_KEY_3',
    'GEMINI_API_KEY_4',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'GOOGLE_API_KEY',
  ];
  let cfEnv: Record<string, unknown> = {};
  try {
    const ctx = (globalThis as any)[Symbol.for('__cloudflare-request-context__')];
    if (ctx?.env && typeof ctx.env === 'object') cfEnv = ctx.env as Record<string, unknown>;
  } catch {
    // ignore
  }
  for (const name of names) {
    for (const raw of [cfEnv[name], process.env[name]]) {
      if (typeof raw !== 'string') continue;
      const cleaned = raw.trim();
      if (cleaned && !out.includes(cleaned)) out.push(cleaned);
    }
  }
  return out;
}

interface StyleProfile {
  tokens: string;
  lighting: string;
}

const STYLE_PROFILES: Array<{ match: RegExp; profile: StyleProfile }> = [
  {
    match: /oil|유화|impasto|canvas|classical/i,
    profile: {
      tokens:
        'authentic classical oil painting on stretched linen canvas, thick visible impasto brushstrokes, palette knife texture, rich layered pigments, no digital cel shading, no comic ink outlines, no flat webtoon coloring',
      lighting: 'chiaroscuro oil-painting lighting, warm candle and practical highlights, deep umber shadows',
    },
  },
  {
    match: /graphic.?novel|ink|noir|hardboiled|shadow/i,
    profile: {
      tokens:
        'graphic novel illustration style, crisp black ink outlines, subtle halftone shading, hand-inked texture',
      lighting: 'dramatic directional lighting with high contrast',
    },
  },
  {
    match: /35mm|cinema|film|movie|real|photo|thriller/i,
    profile: {
      tokens:
        '35mm cinematic film still, natural film grain, realistic textures, authentic camera optics',
      lighting: 'motivated practical lighting, natural shadow depth',
    },
  },
  {
    match: /manhwa|webtoon|comic/i,
    profile: {
      tokens:
        'Korean webtoon illustration style, clean sharp linework, vibrant cel shading',
      lighting: 'clear directional key light, crisp rim highlight',
    },
  },
  {
    match: /anime|animation/i,
    profile: {
      tokens:
        'modern anime illustration style, expressive clean line art, painted cel color',
      lighting: 'balanced cinematic lighting, subtle bloom',
    },
  },
  {
    match: /water.?color|wash/i,
    profile: {
      tokens:
        'watercolor painting medium, translucent pigment texture on cold-press paper, soft hand-painted brushwork',
      lighting: 'soft natural lighting faithful to the exact scene',
    },
  },
];

function getStyleProfile(styleId: unknown): StyleProfile {
  const raw = String(styleId ?? '').trim();
  const normalized = raw.toLowerCase().replace(/[_-]+/g, ' ');
  const hit = STYLE_PROFILES.find((entry) => entry.match.test(normalized));
  if (hit) return hit.profile;

  const label = normalized || 'Korean webtoon illustration';
  return {
    tokens: `${label} visual rendering style, cohesive palette and texture`,
    lighting: 'natural scene-appropriate lighting',
  };
}

function getGroqApiKey(): string {
  try {
    const ctx = (globalThis as any)[
      Symbol.for('__cloudflare-request-context__')
    ];
    const cfKey = ctx?.env?.GROQ_API_KEY ?? ctx?.env?.GROQ_KEY;
    if (typeof cfKey === 'string' && cfKey.trim()) return cfKey.trim();
  } catch {
    // ignore
  }
  const envKey = process.env.GROQ_API_KEY ?? process.env.GROQ_KEY;
  return typeof envKey === 'string' ? envKey.trim() : '';
}

function getBflApiKey(): string {
  try {
    const ctx = (globalThis as any)[
      Symbol.for('__cloudflare-request-context__')
    ];
    const cfKey = ctx?.env?.BFL_API_KEY;
    if (typeof cfKey === 'string' && cfKey.trim()) return cfKey.trim();
  } catch {
    // ignore
  }
  const envKey = process.env.BFL_API_KEY;
  return typeof envKey === 'string' ? envKey.trim() : '';
}

const CUT_PALETTE_ROTATION = [
  'cool teal and slate shadows with faint amber rim',
  'warm tungsten amber and deep charcoal contrast',
  'muted crimson emergency glow with dark indigo voids',
  'cold steel blue overcast rim with stark black ink',
  'pale sodium vapor haze with high-contrast silhouettes',
];

function buildFallbackScenarios(
  chapterTitle: string,
  chapterContent: string,
): StoryboardScenario[] {
  const chapterSegments = splitChapterIntoSegments(chapterContent, 5);
  const snippet = (chapterContent || chapterTitle || '긴박한 현장')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  const presets = [
    {
      id: 'tension',
      title: '시나리오 1 · 긴장형',
      bgm: '낮은 첼로 드론 + 타이트한 심장박동 비트',
    },
    {
      id: 'emotion',
      title: '시나리오 2 · 감정형',
      bgm: '서정적 피아노 + 잔잔한 스트링 패드',
    },
    {
      id: 'progression',
      title: '시나리오 3 · 전개형',
      bgm: '드라이브감 있는 신스 펄스 + 퍼커션',
    },
  ];

  return presets.map((preset, pIdx) => ({
    id: preset.id,
    title: preset.title,
    summary: `${chapterTitle} 원문 5구간 기반 ${preset.title} (${snippet})`,
    cuts: Array.from({ length: 5 }, (_, idx) => {
      const segLines = chapterSegments[idx] || [];
      const fallbackTuple: [string, string, string] = [
        segLines[0] || `${chapterTitle} ${idx + 1}구간 사건이 시작된다.`,
        segLines[1] || `${chapterTitle} ${idx + 1}구간 인물의 선택이 갈린다.`,
        segLines[2] || `${chapterTitle} ${idx + 1}구간 다음 위협이 드러난다.`,
      ];
      const subtitles = buildCutSubtitles(
        fallbackTuple,
        fallbackTuple[0],
        '긴장음',
        idx + 1,
        segLines,
      );
      const palette = CUT_PALETTE_ROTATION[idx % CUT_PALETTE_ROTATION.length];
      return {
        index: idx + 1,
        visualPrompt: `cut ${idx + 1}, ${palette}, ${subtitles[0]?.text || ''}`,
        dialogue: subtitles[1]?.text || fallbackTuple[1],
        actionDesc: `${pIdx + 1}안 ${idx + 1}컷 현장 행동`,
        expressionDesc: '긴박한 시선과 판단',
        cameraAngle: idx % 2 === 0 ? '미디엄 샷' : '오버더숄더 샷',
        sfx: '긴장음',
        bgmMood: preset.bgm,
        subtitles,
        subtitleText: subtitles.map((s) => s.text).join('\n'),
        subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
        status: 'IDLE',
      } satisfies StoryboardCut;
    }),
  }));
}

async function generateScenariosWithGemini(
  tier: 'PRO' | 'ULTRA',
  chapterTitle: string,
  chapterContent: string,
  projectTitle: string,
): Promise<{
  scenarios: StoryboardScenario[];
  source: 'gemini' | 'fallback';
  reason?: string;
  modelUsed?: string;
}> {
  const apiKeys = getGeminiApiKeysForStoryboard();
  const modelUsed = GEMINI_STORYBOARD_MODELS[tier];
  if (apiKeys.length === 0) {
    return {
      scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
      source: 'fallback',
      reason: 'GEMINI_API_KEY_MISSING',
      modelUsed,
    };
  }

  const prompt = [
    `작품명: ${projectTitle}`,
    `장 제목: ${chapterTitle}`,
    `장 원문(최대 3,600자): ${chapterContent.slice(0, 3600)}`,
    '[영화급 서사 자막 & 카메라 다변화 규칙]',
    '- 각 컷의 subtitles 3줄을 앞뒤 사건과 감정이 자연스럽게 이어지는 구체적 대사·상황 문장(각 줄 32~65자)으로 작성하세요.',
    '- 1/3 슬롯: 공간·긴장·인물 행동을 짚는 도입 또는 대사 (32~60자).',
    '- 2/3 슬롯: 인물 충돌 대사·심리·사물 단서 포착 (35~65자).',
    '- 3/3 슬롯: 반전·위협·다음 컷으로 이끄는 여운 (32~60자). "...갑자기/그때" 상투어 금지.',
    '- visualPrompt는 영문으로, 해당 컷에 실제 등장하는 인물 수(1명 단독, 2명 대면, 또는 사물 클로즈업)와 배경·행동·소품을 구체적으로 적으세요.',
    '- 연속 컷의 cameraAngle은 순수 한국어(와이드 샷, 익스트림 클로즈업, 오버더숄더 샷, 로우앵글 샷, 사물 인서트 샷, 백샷)로 매 컷 다르게 교차하세요.',
    '위 장 원문을 시간순 5등분하여 웹툰 시나리오 3안(긴장형, 감정형, 전개형)을 순수 JSON으로만 출력하세요.',
    '출력 형식: {"scenarios":[{"id":"tension","title":"시나리오 1 · 긴장형","summary":"...","cuts":[{"index":1,"visualPrompt":"...","dialogue":"...","actionDesc":"...","expressionDesc":"...","cameraAngle":"...","sfx":"...","bgmMood":"...","subtitles":[{"text":"..."},{"text":"..."},{"text":"..."}],"subtitleText":"..."}]}]}',
  ].join('\n');

  const path = `v1beta/models/${encodeURIComponent(modelUsed)}:streamGenerateContent`;
  const url = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(path)}&alt=sse`;
  let res: Response | null = null;
  let lastStatus = 0;
  let lastErr = '';

  for (const key of apiKeys) {
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': key,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'You are a senior Korean webtoon director. Output strict valid JSON only without markdown fences.' }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 6144,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (res.ok) break;
      lastStatus = res.status;
      lastErr = (await res.text().catch(() => '')).slice(0, 120);
      if (![403, 429, 500, 502, 503].includes(res.status)) break;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : 'FETCH_ERR';
    }
  }

  if (!res || !res.ok) {
    return {
      scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
      source: 'fallback',
      reason: `GEMINI_HTTP_${lastStatus}:${modelUsed}${lastErr ? `:${lastErr}` : ''}`,
      modelUsed,
    };
  }

  try {
    const sseText = await res.text();
    let assembled = '';
    for (const line of sseText.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const payloadStr = trimmed.slice(5).trim();
      if (!payloadStr || payloadStr === '[DONE]') continue;
      try {
        const chunk = JSON.parse(payloadStr) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        };
        for (const p of chunk.candidates?.[0]?.content?.parts || []) {
          if (typeof p.text === 'string' && p.thought !== true) assembled += p.text;
        }
      } catch {
        // ignore partial chunk
      }
    }
    const rawContent = assembled
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(rawContent) as {
      scenarios?: Array<{ id?: string; title?: string; summary?: string; cuts?: Array<Partial<StoryboardCut>> }>;
    };
    if (!Array.isArray(parsed.scenarios) || parsed.scenarios.length < 3) {
      return {
        scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
        source: 'fallback',
        reason: 'GEMINI_INVALID_SCENARIO_COUNT',
        modelUsed,
      };
    }
    const chapterSegments = splitChapterIntoSegments(chapterContent, 5);
    const fallback = buildFallbackScenarios(chapterTitle, chapterContent);
    const scenarios = parsed.scenarios.slice(0, 3).map((sc, sIdx) => {
      const fbSc = fallback[sIdx];
      const rawCuts = Array.isArray(sc.cuts) ? sc.cuts : [];
      const cuts: StoryboardCut[] = Array.from({ length: 5 }, (_, cIdx) => {
        const raw = rawCuts[cIdx] || {};
        const fb = fbSc.cuts[cIdx];
        const dialogue = stripStageDirections(String(raw.dialogue || fb.dialogue));
        const sfx = String(raw.sfx || fb.sfx).trim();
        const subtitles = buildCutSubtitles(raw.subtitles, dialogue, sfx, cIdx + 1, chapterSegments[cIdx] || []);
        const palette = CUT_PALETTE_ROTATION[cIdx % CUT_PALETTE_ROTATION.length];
        const rawPrompt = String(raw.visualPrompt || '').trim();
        return {
          index: cIdx + 1,
          visualPrompt: rawPrompt ? `${palette}, ${rawPrompt}` : fb.visualPrompt,
          dialogue,
          actionDesc: String(raw.actionDesc || fb.actionDesc).trim(),
          expressionDesc: String(raw.expressionDesc || fb.expressionDesc).trim(),
          cameraAngle: String(raw.cameraAngle || fb.cameraAngle).trim(),
          sfx,
          bgmMood: String(raw.bgmMood || fb.bgmMood).trim(),
          subtitles,
          subtitleText: subtitles.map((s) => s.text).join('\n'),
          subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
          status: 'IDLE',
        };
      });
      return {
        id: String(sc.id || fbSc.id),
        title: String(sc.title || fbSc.title),
        summary: String(sc.summary || fbSc.summary),
        cuts,
      };
    });
    return { scenarios, source: 'gemini', modelUsed };
  } catch {
    return {
      scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
      source: 'fallback',
      reason: 'GEMINI_JSON_PARSE_ERROR',
      modelUsed,
    };
  }
}

async function generateScenariosWithGroq(
  tier: Tier,
  chapterTitle: string,
  chapterContent: string,
  projectTitle: string,
): Promise<{
  scenarios: StoryboardScenario[];
  source: 'groq' | 'fallback';
  reason?: string;
  modelUsed?: string;
}> {
  const apiKey = getGroqApiKey();
  if (!apiKey) {
    return {
      scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
      source: 'fallback',
      reason: 'GROQ_API_KEY_MISSING',
    };
  }

  const prompt = [
    `작품명: ${projectTitle}`,
    `장 제목: ${chapterTitle}`,
    `장 원문(최대 3,600자): ${chapterContent.slice(0, 3600)}`,
    '[영화급 서사 자막 & 카메라 다변화 규칙]',
    '- 각 컷의 subtitles 3줄을 사건 흐름과 인물의 감정이 명확히 읽히는 구체적 대사 및 현장 서사(각 줄 32~65자)로 작성하세요.',
    '- 1/3 슬롯: 공간·긴장·인물 행동을 짚는 도입 또는 대사 (32~60자).',
    '- 2/3 슬롯: 인물 충돌 대사·심리·사물 단서 포착 (35~65자).',
    '- 3/3 슬롯: 반전·새 위협·다음 컷 훅 (32~60자). "...갑자기/그때" 상투어 금지.',
    '- visualPrompt는 영문으로, 해당 컷에 필요한 인물 수(단독 샷, 2인 대치, 또는 사물 인서트)와 배경·행동·소품을 적으세요.',
    '- 연속 컷의 cameraAngle은 순수 한국어(와이드 샷, 익스트림 클로즈업, 오버더숄더 샷, 로우앵글 샷, 사물 인서트 샷, 백샷)로 매 컷 다르게 교차하세요. 영문 금지.',
    '위 장 원문을 시간순 5등분하여 웹툰 시나리오 3안(긴장형, 감정형, 전개형)을 JSON으로만 출력하세요.',
    '출력 형식: {"scenarios":[{"id":"tension","title":"시나리오 1 · 긴장형","summary":"...","cuts":[{"index":1,"visualPrompt":"...","dialogue":"...","actionDesc":"...","expressionDesc":"...","cameraAngle":"...","sfx":"...","bgmMood":"...","subtitles":[{"text":"..."},{"text":"..."},{"text":"..."}],"subtitleText":"..."}]}]}',
  ].join('\n');

  const candidates = Array.from(
    new Set([GROQ_MODELS[tier], ...(GROQ_MODEL_FALLBACK_CHAIN[tier] || [])]),
  );
  let modelUsed = candidates[0];
  let res: Response | null = null;
  let lastStatus = 0;

  for (const candidateModel of candidates) {
    modelUsed = candidateModel;
    const attemptRes = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: candidateModel,
          max_tokens: 8192,
          temperature: 0.7,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'You are a senior Korean webtoon director. Output strict valid JSON only without markdown fences.',
            },
            { role: 'user', content: prompt },
          ],
        }),
      },
    );
    res = attemptRes;
    if (attemptRes.ok) break;
    lastStatus = attemptRes.status;
    if (attemptRes.status === 400) {
      const retryPlain = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: candidateModel,
            max_tokens: 8192,
            temperature: 0.6,
            messages: [
              {
                role: 'system',
                content: 'You are a senior Korean webtoon director. Output strict valid JSON only without markdown fences.',
              },
              { role: 'user', content: prompt },
            ],
          }),
        },
      );
      if (retryPlain.ok) {
        res = retryPlain;
        break;
      }
      res = retryPlain;
      lastStatus = retryPlain.status;
    }
    if (lastStatus !== 404 && lastStatus !== 400 && lastStatus !== 429 && lastStatus < 500) break;
  }

  if (!res || !res.ok) {
    const errBody = res
      ? (await res.text().catch(() => '')).slice(0, 120)
      : '';
    return {
      scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
      source: 'fallback',
      reason: `GROQ_HTTP_${lastStatus || res?.status || 500}:${modelUsed}${errBody ? `:${errBody}` : ''}`,
    };
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawContent = data.choices?.[0]?.message?.content;
  if (!rawContent) {
    return {
      scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
      source: 'fallback',
      reason: 'GROQ_EMPTY_CONTENT',
    };
  }

  try {
    const cleanedJsonText = rawContent
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleanedJsonText) as {
      scenarios?: Array<{
        id?: string;
        title?: string;
        summary?: string;
        cuts?: Array<Partial<StoryboardCut>>;
      }>;
    };
    if (!Array.isArray(parsed.scenarios) || parsed.scenarios.length < 3) {
      return {
        scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
        source: 'fallback',
        reason: 'GROQ_INVALID_SCENARIO_COUNT',
      };
    }

    const chapterSegments = splitChapterIntoSegments(chapterContent, 5);
    const fallback = buildFallbackScenarios(chapterTitle, chapterContent);
    const scenarios = parsed.scenarios.slice(0, 3).map((sc, sIdx) => {
      const fbSc = fallback[sIdx];
      const rawCuts = Array.isArray(sc.cuts) ? sc.cuts : [];
      const cuts: StoryboardCut[] = Array.from({ length: 5 }, (_, cIdx) => {
        const raw = rawCuts[cIdx] || {};
        const fb = fbSc.cuts[cIdx];
        const dialogue = stripStageDirections(
          String(raw.dialogue || fb.dialogue),
        );
        const sfx = String(raw.sfx || fb.sfx).trim();
        const subtitles = buildCutSubtitles(
          raw.subtitles,
          dialogue,
          sfx,
          cIdx + 1,
          chapterSegments[cIdx] || [],
        );
        const palette = CUT_PALETTE_ROTATION[cIdx % CUT_PALETTE_ROTATION.length];
        const rawPrompt = String(raw.visualPrompt || '').trim();
        return {
          index: cIdx + 1,
          visualPrompt: rawPrompt ? `${palette}, ${rawPrompt}` : fb.visualPrompt,
          dialogue,
          actionDesc: String(raw.actionDesc || fb.actionDesc).trim(),
          expressionDesc: String(
            raw.expressionDesc || fb.expressionDesc,
          ).trim(),
          cameraAngle: String(raw.cameraAngle || fb.cameraAngle).trim(),
          sfx,
          bgmMood: String(raw.bgmMood || fb.bgmMood).trim(),
          subtitles,
          subtitleText: subtitles.map((s) => s.text).join('\n'),
          subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
          status: 'IDLE',
        };
      });

      return {
        id: String(sc.id || fbSc.id),
        title: String(sc.title || fbSc.title),
        summary: String(sc.summary || fbSc.summary),
        cuts,
      };
    });

    return { scenarios, source: 'groq', modelUsed };
  } catch {
    return {
      scenarios: buildFallbackScenarios(chapterTitle, chapterContent),
      source: 'fallback',
      reason: 'GROQ_JSON_PARSE_ERROR',
    };
  }
}

async function extractCharactersFromChapterWithGroq(
  chapterTitle: string,
  chapterContent: string,
  projectTitle: string,
): Promise<{
  characters: Array<{
    name: string;
    role: string;
    identityPrompt: string;
    chapterWardrobe: string;
  }>;
  source: 'groq' | 'empty';
  reason?: string;
}> {
  const apiKey = getGroqApiKey();
  if (!apiKey) return { characters: [], source: 'empty', reason: 'GROQ_API_KEY_MISSING' };
  if (!chapterContent.trim()) return { characters: [], source: 'empty', reason: 'EMPTY_CONTENT' };

  const prompt = [
    `작품명: ${projectTitle}`,
    `장 제목: ${chapterTitle}`,
    `장 원문: ${chapterContent.slice(0, 4200)}`,
    '위 원문에 실제로 등장하는 주요 인물을 최대 4명까지 추출해 JSON으로만 출력하세요.',
    'identityPrompt에는 최소 12단어 이상의 구체적 불변 외형(성별·국적·나이대·체형·머리색과 헤어스타일·눈매·얼굴 특징)을 반드시 영문으로 적고("male" 한 단어 금지), chapterWardrobe에는 의상만 적되 1회성 소품(은쟁반 등)은 넣지 마세요.',
    '출력 형식: {"characters":[{"name":"동식","role":"주인공(아버지)","identityPrompt":"...","chapterWardrobe":"..."}]}',
  ].join('\n');

  const models = ['openai/gpt-oss-120b', 'qwen/qwen3-32b', 'llama-3.1-8b-instant', 'qwen/qwen3.8-27b'];
  for (const model of models) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 1800,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: 'You are a Korean webtoon character bible extractor. Output valid JSON only.' },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (!res.ok) continue;
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const raw = String(data?.choices?.[0]?.message?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/g, '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw) as { characters?: Array<Record<string, unknown>> };
      if (!Array.isArray(parsed.characters) || parsed.characters.length === 0) continue;
      const characters = parsed.characters
        .slice(0, 4)
        .map((c) => ({
          name: String(c.name || '').trim(),
          role: String(c.role || '등장인물').trim(),
          identityPrompt: String(c.identityPrompt || '').trim(),
          chapterWardrobe: String(c.chapterWardrobe || '').trim(),
        }))
        .filter((c) => c.name && c.identityPrompt);
      if (characters.length > 0) return { characters, source: 'groq' };
    } catch {
      // try next model
    }
  }
  return { characters: [], source: 'empty', reason: 'EXTRACTION_FAILED' };
}

function getSlotCameraDirective(cutIndex: number, slotIndex: number, beatText: string): string {
  const text = `${beatText}`;
  const mentionsObjectOnly = /(단검|칼|촛불|불꽃|부적|금고|문|자물쇠|잔|샴페인|시계|손|핏자국|구멍|궤짝)/.test(text);
  const singleFrameLock = 'SINGLE FULL-BLEED FRAME ONLY, strictly 1 unified canvas, NO split screen, NO side-by-side diptych, NO collage, NO grid, NO inset boxes, NO borders.';
  if (slotIndex === 1 && mentionsObjectOnly) {
    return `${singleFrameLock} FRAMING: extreme tight close-up insert on the single key object or hands only, shallow depth of field, no split panels.`;
  }
  if (slotIndex === 1) {
    return `${singleFrameLock} FRAMING: intimate tight close-up or over-the-shoulder reaction shot of ONE focal character, shifted camera angle from panel 1, no split panels.`;
  }
  if (slotIndex === 2) {
    const altShots = [
      'FRAMING: dramatic low-angle shot looking up at the action, strong rim light, single unified frame.',
      'FRAMING: rear over-the-shoulder perspective looking past the subject toward the focal threat, single unified frame.',
      'FRAMING: high-angle birds-eye or Dutch-tilt payoff shot capturing the aftermath, single unified frame.',
    ];
    return `${singleFrameLock} ${altShots[(cutIndex + slotIndex) % altShots.length]}`;
  }
  return cutIndex % 2 === 0
    ? `${singleFrameLock} FRAMING: wide environmental establishing shot with clear spatial depth and architectural context.`
    : `${singleFrameLock} FRAMING: full-body medium-wide action shot showing blocking and distance between subjects.`;
}

async function compileEnglishVisualPromptWithGroq(input: {
  rawPrompt: string;
  beatText: string;
  actionDesc: string;
  expressionDesc: string;
  cameraAngle: string;
  sceneContext: string;
  cutIndex: number;
  slotIndex: number;
  characterRoster?: string;
}): Promise<string> {
  const groqKey = getGroqApiKey();
  const slotCameraRule = getSlotCameraDirective(input.cutIndex, input.slotIndex, `${input.beatText} ${input.actionDesc}`);
  const combined = `${input.beatText} ${input.actionDesc} ${input.expressionDesc} ${input.cameraAngle} ${input.rawPrompt}`;
  if (!groqKey || !/[가-힣]/.test(combined)) {
    const cleanRaw = input.rawPrompt.replace(/[가-힣]+/g, ' ').replace(/\s+/g, ' ').trim();
    return `${slotCameraRule.replace('FRAMING: ', '')}, ${cleanRaw || 'dramatic narrative webtoon panel'}`;
  }

  const sys = [
    'You are a world-class film & webtoon cinematographer writing an image prompt for BFL FLUX.',
    'Convert the Korean story beat into ONE vivid, literal English visual prompt (45 to 75 words).',
    'Always anchor the exact era, location, and room setting from Chapter Context (e.g. 1960s Vienna mansion, chandelier ballroom, underground study) so the scene never drifts to unrelated eras.',
    'Put the exact physical action, focal object, setting, and camera framing FIRST.',
    'Include ONLY the 1 or 2 characters actually needed for this beat (or object close-up with hands only). Avoid abstract surreal distortions or torn textures.',
    'Output ONLY English descriptive phrases. Zero Korean, zero quotes, zero markdown, zero negative phrasing.',
  ].join(' ');

  const usr = [
    `Chapter: ${input.sceneContext || 'Korean drama webtoon'}`,
    `Cut #${input.cutIndex} Panel ${input.slotIndex + 1}/3`,
    slotCameraRule,
    `Requested Camera Angle: ${input.cameraAngle || '-'}`,
    `BEAT (DEPICT THIS LITERALLY FIRST): ${input.beatText || input.rawPrompt}`,
    `Action: ${input.actionDesc || '-'}`,
    `Expression: ${input.expressionDesc || '-'}`,
    input.characterRoster ? `MANDATORY CHARACTER REGISTRY (keep exact names, Korean ethnicity, ages, hair, wardrobe; NEVER invent extra or foreign characters): ${input.characterRoster}` : 'MANDATORY: Korean cast only, strictly consistent with the chapter story, NEVER invent unrelated or foreign characters.',
  ].join('\n');

  const models = ['llama-3.1-8b-instant', 'openai/gpt-oss-120b'];
  for (const model of models) {
    try {
      const res = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${groqKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(9000),
          body: JSON.stringify({
            model,
            temperature: 0.25,
            max_tokens: 280,
            messages: [
              { role: 'system', content: sys },
              { role: 'user', content: usr },
            ],
          }),
        },
      );
      if (!res.ok) continue;
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const out = String(data?.choices?.[0]?.message?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/g, '')
        .replace(/["'`]/g, '')
        .replace(/[가-힣]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (out.length >= 20) return out;
    } catch {
      // try next model
    }
  }

  return (
    input.rawPrompt
      .replace(/[가-힣]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'dramatic Korean story scene'
  );
}

async function generateCutImageWithBfl(
  tier: Tier,
  resolution: ImageResolution,
  prompt: string,
  imageStyleId?: string,
  referenceImageBase64?: string,
  seed?: number,
): Promise<string> {
  const apiKey = getBflApiKey();
  if (!apiKey) {
    throw new Error('BFL_API_KEY 환경변수가 설정되지 않았습니다.');
  }

  const isLandscapeSlot = prompt.includes('[LANDSCAPE_16_9]');
  const size = isLandscapeSlot
    ? resolution === '720p'
      ? { width: 768, height: 448 }
      : { width: 512, height: 320 }
    : resolution === '720p'
      ? { width: 736, height: 1312 }
      : { width: 352, height: 640 };

  const profile = getStyleProfile(imageStyleId);
  const strippedCore = prompt
    .replace(/\[LANDSCAPE_16_9\]/g, ' ')
    .replace(/[가-힣]+/g, ' ')
    .replace(/\|\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  const frameCue = isLandscapeSlot
    ? 'Single full-bleed horizontal 16:9 cinematic panel, one unbroken image edge-to-edge, no split screen, no diptych, no collage, no multi-panel layout, full heads faces and hands clearly framed inside safe area'
    : 'Single full-bleed vertical frame, one unbroken image edge-to-edge, no split screen, no collage';
  const cleanPrompt = `SINGLE UNBROKEN FRAME, NO SPLIT SCREEN, NO INSET BOX, NO COMIC SYMBOLS, NO EXCLAMATION MARKS, NO PANEL NUMBERS. ${strippedCore}. Lighting: ${profile.lighting}. Rendering medium: ${profile.tokens}. ${frameCue}, completely free of text, letters, quotation marks, speech bubbles, captions, borders, or panels.`;

  const rawRefB64 = String(referenceImageBase64 || '')
    .replace(/^data:image\/[^;]+;base64,/, '')
    .trim();

  const safeSeed =
    typeof seed === 'number' && Number.isFinite(seed) && seed > 0
      ? Math.floor(seed)
      : undefined;

  let activeEndpoint = tier === 'FLASH' ? getBflFlashEndpoint() : BFL_ENDPOINTS[tier];
  const isCustomFlashWithAspect =
    tier === 'FLASH' && activeEndpoint !== BFL_ENDPOINTS.FLASH;

  const payload: Record<string, unknown> =
    tier === 'ULTRA'
      ? {
          prompt: cleanPrompt,
          aspect_ratio: isLandscapeSlot ? '16:9' : '9:16',
          safety_tolerance: 2,
          output_format: 'jpeg',
          ...(safeSeed ? { seed: safeSeed } : {}),
          ...(rawRefB64
            ? { image_prompt: rawRefB64, image_prompt_strength: 0.18 }
            : {}),
        }
      : tier === 'PRO' || isCustomFlashWithAspect
        ? {
            prompt: cleanPrompt,
            aspect_ratio: isLandscapeSlot ? '16:9' : '9:16',
            safety_tolerance: 2,
            output_format: 'jpeg',
            ...(safeSeed ? { seed: safeSeed } : {}),
            ...(rawRefB64 ? { input_image: rawRefB64 } : {}),
          }
        : {
            prompt: cleanPrompt,
            width: size.width,
            height: size.height,
            safety_tolerance: 2,
            output_format: 'jpeg',
            ...(safeSeed ? { seed: safeSeed } : {}),
            ...(rawRefB64 ? { input_image: rawRefB64 } : {}),
          };

  let submitRes: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    submitRes = await fetch(activeEndpoint, {
      method: 'POST',
      headers: {
        'x-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (submitRes.ok) break;
    if (
      (submitRes.status === 400 || submitRes.status === 422) &&
      ('image_prompt' in payload || 'input_image' in payload)
    ) {
      delete payload.image_prompt;
      delete payload.image_prompt_strength;
      delete payload.input_image;
      continue;
    }
    if (submitRes.status === 404 && tier === 'PRO' && activeEndpoint !== 'https://api.bfl.ai/v1/flux-pro-1.1') {
      activeEndpoint = 'https://api.bfl.ai/v1/flux-pro-1.1';
      delete payload.input_image;
      delete payload.aspect_ratio;
      payload.width = size.width;
      payload.height = size.height;
      continue;
    }
    if (submitRes.status === 404 && tier === 'FLASH' && activeEndpoint !== BFL_ENDPOINTS.FLASH) {
      activeEndpoint = BFL_ENDPOINTS.FLASH;
      delete payload.input_image;
      delete payload.aspect_ratio;
      payload.width = size.width;
      payload.height = size.height;
      continue;
    }
    if (
      attempt < 2 &&
      (submitRes.status === 429 || submitRes.status >= 500)
    ) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    const errText = await submitRes.text();
    throw new Error(
      `BFL 이미지 요청 실패 (${submitRes.status}): ${errText.slice(0, 200)}`,
    );
  }

  if (!submitRes || !submitRes.ok) {
    throw new Error('BFL 이미지 요청에 실패했습니다.');
  }

  const submitJson = (await submitRes.json()) as {
    id?: string;
    polling_url?: string;
    result?: { sample?: string };
  };

  if (submitJson.result?.sample) {
    return submitJson.result.sample;
  }

  const pollingUrl = submitJson.polling_url;
  if (!pollingUrl) {
    throw new Error('BFL 응답에 polling_url이 없습니다.');
  }

  const startedAt = Date.now();
  const deadline = startedAt + 52000;
  let transientRetries = 0;
  let lastStatus = 'Pending';

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 950));
    const pollRes = await fetch(pollingUrl, {
      headers: { 'x-key': apiKey },
    });
    if (!pollRes.ok) {
      transientRetries += 1;
      lastStatus = `HTTP_${pollRes.status}`;
      if (pollRes.status === 429 && transientRetries <= 4) {
        await new Promise((r) => setTimeout(r, 1800));
      }
      continue;
    }

    const pollJson = (await pollRes.json()) as {
      status?: string;
      result?: { sample?: string };
      error?: string;
    };

    if (pollJson.status) lastStatus = pollJson.status;
    if (pollJson.status === 'Ready' && pollJson.result?.sample) {
      return pollJson.result.sample;
    }
    if (
      pollJson.status === 'Error' ||
      pollJson.status === 'Failed' ||
      pollJson.error
    ) {
      throw new Error(
        `BFL 생성 실패 (${pollJson.status || 'ERROR'}): ${pollJson.error || '알 수 없는 오류'}`,
      );
    }
  }

  const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
  throw new Error(
    `BFL 대기 시간 초과 (${tier}, ${elapsedSec}s, last=${lastStatus})`,
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: 'SCENARIOS' | 'CUT_IMAGE' | 'CHARACTER_SHEET';
      tier?: Tier;
      resolution?: ImageResolution;
      projectTitle?: string;
      chapterTitle?: string;
      chapterContent?: string;
      prompt?: string;
      visualPrompt?: string;
      imageStyleId?: string;
      referenceImageBase64?: string;
    };

    const tier: Tier =
      body.tier === 'FLASH' || body.tier === 'PRO' || body.tier === 'ULTRA'
        ? body.tier
        : 'PRO';

    const bodyObj = (body && typeof body === 'object' ? body : {}) as Record<
      string,
      unknown
    >;
    const rawCandidate =
      bodyObj.action ?? bodyObj.type ?? bodyObj.mode ?? bodyObj.step ?? '';
    const rawAction = String(rawCandidate).trim().toUpperCase();
    const normalizedAction =
      rawAction === 'SCENARIOS' ||
      rawAction === 'SCENARIO' ||
      rawAction === 'GENERATE_SCENARIOS' ||
      rawAction === 'GENERATE_SCENARIO' ||
      rawAction === 'STORYBOARD' ||
      rawAction === 'CREATE_SCENARIOS'
        ? 'SCENARIOS'
        : rawAction === 'CUT_IMAGE' ||
            rawAction === 'GENERATE_CUT' ||
            rawAction === 'GENERATE_IMAGE' ||
            rawAction === 'IMAGE' ||
            rawAction === 'CUT'
          ? 'CUT_IMAGE'
          : rawAction === 'CHARACTER_SHEET' ||
              rawAction === 'GENERATE_CHARACTER_SHEET'
            ? 'CHARACTER_SHEET'
            : rawAction === 'EXTRACT_CHARACTERS'
              ? 'EXTRACT_CHARACTERS'
              : rawAction;

    if (normalizedAction === 'SCENARIOS') {
      const chapterObj = (
        bodyObj.chapter && typeof bodyObj.chapter === 'object'
          ? bodyObj.chapter
          : {}
      ) as Record<string, unknown>;
      const rawScenarioTier = String(
        bodyObj.scenarioTier ?? bodyObj.tier ?? tier,
      ).toUpperCase();
      const effectiveTier: Tier =
        rawScenarioTier === 'FLASH' ||
        rawScenarioTier === 'PRO' ||
        rawScenarioTier === 'ULTRA'
          ? rawScenarioTier
          : tier;
      const chapterTitle =
        String(chapterObj.title ?? bodyObj.chapterTitle ?? '제1장').trim() ||
        '제1장';
      const chapterContent = String(
        chapterObj.content ?? bodyObj.chapterContent ?? '',
      ).trim();
      const projectTitle =
        String(bodyObj.projectTitle ?? 'N스튜디오').trim() || 'N스튜디오';
      const result =
        effectiveTier === 'ULTRA' || effectiveTier === 'PRO'
          ? await generateScenariosWithGemini(
              effectiveTier,
              chapterTitle,
              chapterContent,
              projectTitle,
            )
          : await generateScenariosWithGroq(
              'FLASH',
              chapterTitle,
              chapterContent,
              projectTitle,
            );
      return NextResponse.json(result);
    }

    if (normalizedAction === 'EXTRACT_CHARACTERS') {
      const chapterObj = (
        bodyObj.chapter && typeof bodyObj.chapter === 'object'
          ? bodyObj.chapter
          : {}
      ) as Record<string, unknown>;
      const chapterTitle =
        String(chapterObj.title ?? bodyObj.chapterTitle ?? '제1장').trim() || '제1장';
      const chapterContent = String(
        chapterObj.content ?? bodyObj.chapterContent ?? '',
      ).trim();
      const projectTitle =
        String(bodyObj.projectTitle ?? 'N스튜디오').trim() || 'N스튜디오';
      const extracted = await extractCharactersFromChapterWithGroq(
        chapterTitle,
        chapterContent,
        projectTitle,
      );
      return NextResponse.json(extracted);
    }

    if (normalizedAction === 'CHARACTER_SHEET') {
      const resolution: ImageResolution =
        body.resolution === '360p' ? '360p' : '720p';
      const rawSheetType = String(bodyObj.sheetType ?? 'faceFront');
      const sheetType: CharacterSheetType =
        rawSheetType === 'bodyFront' ||
        rawSheetType === 'bodyBack' ||
        rawSheetType === 'faceFront' ||
        rawSheetType === 'faceSide'
          ? rawSheetType
          : 'faceFront';
      const charName =
        String(bodyObj.characterName ?? 'Character').trim() || 'Character';
      const identityPrompt = String(bodyObj.identityPrompt ?? '').trim();
      const wardrobePrompt = String(bodyObj.wardrobePrompt ?? '').trim();
      const seedNum = Number(bodyObj.seed);
      const sheetSeed = Number.isFinite(seedNum) && seedNum > 0 ? Math.floor(seedNum) : undefined;
      const allowFaceRef = sheetType === 'faceSide' || sheetType === 'bodyBack';
      const refB64 =
        allowFaceRef && typeof bodyObj.referenceImageBase64 === 'string'
          ? bodyObj.referenceImageBase64
          : '';
      const sheetPrompt = buildCharacterSheetPrompt(
        sheetType,
        charName,
        identityPrompt,
        wardrobePrompt,
      );
      const imageUrl = await generateCutImageWithBfl(
        tier,
        resolution,
        sheetPrompt,
        body.imageStyleId,
        refB64,
        sheetSeed,
      );
      return NextResponse.json({
        imageUrl,
        sheetType,
        usedPrompt: sheetPrompt,
        seed: sheetSeed,
        tier,
        resolution,
      });
    }

    if (normalizedAction === 'CUT_IMAGE') {
      const resolution: ImageResolution =
        body.resolution === '360p' ? '360p' : '720p';
      const rawPrompt = String(body.prompt || body.visualPrompt || '').trim();
      const beatText = String(bodyObj.beatText ?? '').trim();
      const actionDesc = String(bodyObj.actionDesc ?? '').trim();
      const expressionDesc = String(bodyObj.expressionDesc ?? '').trim();
      const cameraAngle = String(bodyObj.cameraAngle ?? '').trim();
      const sceneContext = String(
        bodyObj.sceneContext ?? bodyObj.chapterTitle ?? '',
      ).trim();
      const cutIndex = Number(bodyObj.cutIndex ?? 1) || 1;
      const slotIndex = Number(bodyObj.slotIndex ?? 0) || 0;
      const characterRoster = String(bodyObj.characterRoster ?? '').trim();
      const cutSeedRaw = Number(bodyObj.seed);
      const cutSeed = Number.isFinite(cutSeedRaw) && cutSeedRaw > 0 ? Math.floor(cutSeedRaw) : undefined;
      const referenceImageBase64 =
        typeof bodyObj.referenceImageBase64 === 'string'
          ? bodyObj.referenceImageBase64
          : '';

      if (!rawPrompt && !beatText) {
        return NextResponse.json(
          { error: '프롬프트가 비어 있습니다.' },
          { status: 400 },
        );
      }

      const compiledPrompt = await compileEnglishVisualPromptWithGroq({
        rawPrompt,
        beatText,
        actionDesc,
        expressionDesc,
        cameraAngle,
        sceneContext,
        cutIndex,
        slotIndex,
        characterRoster,
      });

      const rosterAnchor = characterRoster
        ? `STRICT CHARACTER REGISTRY LOCK (Korean cast only, keep exact genders, ages, hair, outfits, NO foreign replacements): ${characterRoster}. `
        : 'STRICT CAST LOCK (Korean cast only, NO foreign or unscripted characters). ';
      const beatAnchor = beatText
        ? `SCENE BEAT: ${beatText.replace(/[가-힣]+/g, ' ').replace(/\s+/g, ' ').trim()}. `
        : '';
      const lockedPrompt = `${rosterAnchor}${beatAnchor}${compiledPrompt}`;
      const prevImageHash = String(bodyObj.prevImageHash ?? '').trim();
      const tierOffset = tier === 'PRO' ? 31337 : tier === 'ULTRA' ? 91999 : 0;
      const baseSeed = (cutSeed ?? (cutIndex * 1000 + slotIndex * 137 + 17)) + tierOffset;
      const slotRef = tier === 'FLASH' ? (slotIndex === 0 ? referenceImageBase64 : '') : referenceImageBase64;
      const slotSeed = baseSeed + slotIndex * 104729;
      const hashText = async (val: string) => {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(val));
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      };
      let activeSeed = slotSeed;
      let imageUrl = await generateCutImageWithBfl(
        tier,
        resolution,
        `[LANDSCAPE_16_9] ${lockedPrompt}`,
        body.imageStyleId,
        slotRef,
        activeSeed,
      );
      let imageHash = await hashText(imageUrl);
      if (prevImageHash && imageHash === prevImageHash) {
        activeSeed = slotSeed + 7919;
        imageUrl = await generateCutImageWithBfl(
          tier,
          resolution,
          `[LANDSCAPE_16_9] ${lockedPrompt}, distinct camera angle and pose`,
          body.imageStyleId,
          slotRef,
          activeSeed,
        );
        imageHash = await hashText(imageUrl);
      }
      return NextResponse.json({
        imageUrl,
        seed: activeSeed,
        imageHash,
        usedPrompt: compiledPrompt,
        tier,
        resolution,
      });
    }

    return NextResponse.json(
      {
        error: `지원하지 않는 action입니다. (${rawAction || 'EMPTY'})`,
        receivedAction: rawAction,
      },
      { status: 400 },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : '스토리보드 API 오류';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}