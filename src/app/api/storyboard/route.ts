import { NextRequest, NextResponse } from 'next/server';
import type {
  ImageResolution,
  StoryboardCut,
  StoryboardScenario,
  SubtitleStyle,
  Tier,
} from '@/types/storyboard';

export const runtime = 'edge';

function normalizeIndependentSubtitleLines(
  rawLines: string[],
  sfx: string,
  cutIndex: number,
): string[] {
  const cleaned = rawLines
    .map((t) => String(t || '').trim())
    .filter(Boolean);

  const deduped: string[] = [];
  for (const line of cleaned) {
    const isMergedOfPrev =
      deduped.length >= 2 &&
      deduped[0].length >= 4 &&
      deduped[1].length >= 4 &&
      line.includes(deduped[0].slice(0, 4)) &&
      line.includes(deduped[1].slice(0, 4));
    if (!isMergedOfPrev && !deduped.includes(line)) {
      deduped.push(line);
    }
  }

  const sfxHook = sfx
    ? `${sfx.split('/')[0].trim()} — 다음 기척.`
    : `컷 ${cutIndex} · 다음 국면 전환.`;
  const fallbackHooks = [
    `${cutIndex}장면의 숨결이 멈춘다.`,
    sfxHook,
    '시선이 어둠 끝을 향한다.',
  ];

  let hIdx = 0;
  while (deduped.length < 3) {
    const cand = fallbackHooks[hIdx++] || `컷 ${cutIndex} · 여운`;
    if (!deduped.includes(cand)) deduped.push(cand);
  }
  return deduped.slice(0, 3);
}

function buildCutSubtitles(
  rawSubtitles: unknown,
  dialogue: string,
  sfx: string,
  cutIndex: number,
): Array<{ id: string; cutIndex: number; text: string }> {
  const rawExtracted = Array.isArray(rawSubtitles)
    ? rawSubtitles.map((item: any) =>
        typeof item === 'string'
          ? item
          : String(item?.text ?? item?.subtitleText ?? ''),
      )
    : String(dialogue || '').split(/\n+|\s*\/\s*|(?<=[.!?…])\s+/);

  const lines = normalizeIndependentSubtitleLines(rawExtracted, sfx, cutIndex);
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
  FLASH: 'https://api.bfl.ai/v1/flux-dev',
  PRO: 'https://api.bfl.ai/v1/flux-pro-1.1',
  ULTRA: 'https://api.bfl.ai/v1/flux-pro-1.1-ultra',
};

const GROQ_MODELS: Record<Tier, string> = {
  FLASH: 'llama-3.1-8b-instant',
  PRO: 'openai/gpt-oss-120b',
  ULTRA: 'qwen/qwen3.8-27b',
};

interface StyleProfile {
  tokens: string;
  lighting: string;
  envCue: string;
}

const STYLE_PROFILES: Array<{ match: RegExp; profile: StyleProfile }> = [
  {
    match: /noir|hardboiled|shadow/i,
    profile: {
      tokens:
        'Korean noir webtoon art, heavy ink crosshatching, stark chiaroscuro shadows',
      lighting: 'wet asphalt reflections, single crimson or neon rim light',
      envCue: 'rain-slicked alleys, stairwells, silhouettes',
    },
  },
  {
    match: /35mm|cinema|film|movie/i,
    profile: {
      tokens:
        '35mm cinema film still, Kodak film grain, anamorphic lens, color graded',
      lighting: 'motivated practical lighting, natural contrast',
      envCue: 'architectural depth, atmospheric haze',
    },
  },
  {
    match: /manhwa|webtoon|comic/i,
    profile: {
      tokens: 'Korean webtoon illustration, clean linework, cel shading',
      lighting: 'directional key light, crisp rim highlights',
      envCue: 'structured backgrounds, dynamic perspective',
    },
  },
  {
    match: /anime|animation/i,
    profile: {
      tokens: 'theatrical anime key visual, refined line art',
      lighting: 'volumetric light shafts, rich color grading',
      envCue: 'expansive scenic framing',
    },
  },
  {
    match: /water.?color|ink|wash/i,
    profile: {
      tokens: 'watercolor and sumi ink wash, pigment bloom, textured paper',
      lighting: 'soft diffused daylight, tonal washes',
      envCue: 'painterly negative space',
    },
  },
];

function getStyleProfile(styleId: unknown): StyleProfile {
  const raw = String(styleId ?? '').trim();
  const normalized = raw.toLowerCase().replace(/[_-]+/g, ' ');
  const hit = STYLE_PROFILES.find((entry) => entry.match.test(normalized));
  if (hit) return hit.profile;

  const label = normalized || 'cinematic editorial';
  return {
    tokens: `${label} visual style, cohesive art direction, consistent palette`,
    lighting: 'balanced cinematic lighting, clear depth separation',
    envCue: 'environmental storytelling, spatial context',
  };
}

function resolveStylePrompt(styleId: unknown): string {
  const p = getStyleProfile(styleId);
  return `${p.tokens}, ${p.lighting}, ${p.envCue}`;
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

function buildFallbackScenarios(
  chapterTitle: string,
  chapterContent: string,
): StoryboardScenario[] {
  const snippet = (chapterContent || chapterTitle || '긴박한 현장')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90);

  const presets: Array<{
    id: string;
    title: string;
    summary: string;
    bgm: string;
    angles: string[];
    actions: string[];
    expressions: string[];
    sfxs: string[];
    slotLines: Array<[string, string, string]>;
  }> = [
    {
      id: 'tension',
      title: '시나리오 1 · 긴장형',
      summary: '위기 고조와 짧은 호흡의 대사로 초반 흡입력을 끌어올리는 구성',
      bgm: '낮은 첼로 드론 + 타이트한 심장박동 비트',
      angles: [
        '익스트림 로우 앵글',
        '오버더숄더 클로즈업',
        '핸드헬드 미디엄 샷',
        '더치 앵글 틸트',
        '하이앵글 부감 샷',
      ],
      actions: [
        '계단 난간을 꽉 쥐며 뒤를 돌아본다',
        '아이의 손을 당겨 벽 뒤 엄폐물로 몸을 숨긴다',
        '손전등을 비추며 어두운 통로 끝을 확인한다',
        '숨을 고르며 비상구의 붉은 램프를 주시한다',
        '문을 밀어젖히며 다음 공간으로 뛰어든다',
      ],
      expressions: [
        '동공이 흔들리며 숨을 삼키는 표정',
        '이를 악물고 결의를 다진 표정',
        '경계심이 극대화된 날카로운 눈빛',
        '공포를 억누른 채 침착함을 유지하는 표정',
        '희망을 붙잡은 긴장된 미소',
      ],
      sfxs: [
        '끼이이익! / 웅—',
        '쿵! 쿵! 숨소리',
        '치직— 플래시 점등',
        '삐— 경고음 울림',
        '쾅! 철문 개방',
      ],
      slotLines: [
        ['소리가 멈췄어.', '아직 끝난 게 아니야.', '발소리가 가까워진다.'],
        ['절대 떨어지면 안 돼.', '내 손만 꼭 잡아.', '난간 너머 그림자.'],
        ['저기 불빛 보여?', '끝까지 가보자.', '전등이 깜빡인다.'],
        ['딱 5초만 버텨.', '문이 곧 열린다.', '붉은 경고가 울린다.'],
        ['이제부터가 시작이야.', '뒤돌아보지 마.', '찬 바람이 스친다.'],
      ],
    },
    {
      id: 'emotion',
      title: '시나리오 2 · 감정형',
      summary: '인물의 표정 변화와 내면의 여운, 관계의 온도를 살리는 구성',
      bgm: '서정적 피아노 + 잔잔한 스트링 패드',
      angles: [
        '바스트 클로즈업',
        '투샷 미디엄 클로즈업',
        '사이드 프로파일 샷',
        '소프트 포커스 인서트',
        '슬로우 풀백 와이드 샷',
      ],
      actions: [
        '떨리는 손으로 아이의 머리카락을 감싸 안는다',
        '서로의 눈을 맞추며 짧은 약속을 나눈다',
        '먼지 낀 창밖을 바라보며 지난 시간을 떠올린다',
        '가슴에 손을 얹고 북받치는 감정을 삼킨다',
        '빛이 스며드는 복도를 향해 나란히 걷는다',
      ],
      expressions: [
        '눈가가 붉어지며 애틋함을 머금은 표정',
        '불안 속에서도 안심시키려는 부드러운 미소',
        '체념과 그리움이 겹친 아련한 시선',
        '작은 온기에 울컥하는 표정',
        '담담하지만 단단해진 표정',
      ],
      sfxs: [
        '스륵— 옷깃 스침',
        '톡, 작은 물방울',
        '후— 길게 내쉬는 한숨',
        '잔잔한 발걸음',
        '바람 소리 스침',
      ],
      slotLines: [
        ['무서웠지.', '아빠가 여기 있어.', '숨소리가 가라앉는다.'],
        ['다시 만날 수 있어.', '약속할게.', '손끝이 단단해진다.'],
        ['잊지 않으려고 해.', '창밖이 흐려진다.', '오래된 기억이 스친다.'],
        ['네가 웃어 줘서 다행이야.', '가슴이 뛴다.', '작은 온기가 번진다.'],
        ['가자, 끝이 아니야.', '빛을 향해 걸어.', '새벽이 열린다.'],
      ],
    },
    {
      id: 'progression',
      title: '시나리오 3 · 전개형',
      summary: '공간 이동과 사건 전환, 다음 장 복선 연결에 집중한 구성',
      bgm: '드라이브감 있는 신스 펄스 + 퍼커션',
      angles: [
        '와이드 롱 샷',
        '트래킹 미디엄 샷',
        '아이레벨 컷인',
        '리버스 앵글',
        '크레인 업 샷',
      ],
      actions: [
        '현장 단서를 빠르게 훑으며 이동 경로를 잡는다',
        '장비를 챙겨 출구 방향으로 보폭을 넓힌다',
        '바닥에 떨어진 흔적을 주워 구조를 파악한다',
        '동료와 수신호를 주고받으며 위치를 조율한다',
        '새 국면을 알리는 실루엣을 마주한다',
      ],
      expressions: [
        '상황을 빠르게 계산하는 냉철한 표정',
        '확신을 얻은 듯 턱을 살짝 치켜든 표정',
        '의문을 품은 집중된 시선',
        '신호에 반응하는 기민한 표정',
        '다음 전개를 예고하는 의미심장한 표정',
      ],
      sfxs: [
        '탁! 지도 펼침',
        '타타탁— 빠른 발소리',
        '철컥— 장전/잠금 해제',
        '윙— 전파 수신음',
        '둔탁한 진동',
      ],
      slotLines: [
        ['동선이 틀어졌어.', '우회 루트로 간다.', '지도가 펼쳐진다.'],
        ['단서는 이미 안에 있어.', '출구로 서둘러.', '발걸음이 빨라진다.'],
        ['계획을 수정해야 해.', '흔적이 남아 있어.', '시선이 멈춘다.'],
        ['신호 맞춰 움직여.', '위치 확인 완료.', '무전이 울린다.'],
        ['문 너머에 답이 있어.', '누가 서 있는 거지?', '실루엣이 드러난다.'],
      ],
    },
  ];

  return presets.map((preset) => ({
    id: preset.id,
    title: preset.title,
    summary: `${preset.summary} (${snippet})`,
    cuts: Array.from({ length: 5 }, (_, idx) => {
      const slotTuple = preset.slotLines[idx];
      const dialogue = slotTuple[0];
      const actionDesc = preset.actions[idx];
      const expressionDesc = preset.expressions[idx];
      const cameraAngle = preset.angles[idx];
      const sfx = preset.sfxs[idx];
      const subtitles = buildCutSubtitles(slotTuple, dialogue, sfx, idx + 1);
      return {
        index: idx + 1,
        visualPrompt: `${chapterTitle} scene cut ${idx + 1}, ${actionDesc}, ${expressionDesc}, ${cameraAngle}, dramatic lighting, no text, no speech bubbles`,
        dialogue,
        actionDesc,
        expressionDesc,
        cameraAngle,
        sfx,
        bgmMood: preset.bgm,
        subtitles,
        subtitleText: subtitles.map((s) => s.text).join('\n'),
        subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
        status: 'IDLE',
      } satisfies StoryboardCut;
    }),
  }));
}

async function generateScenariosWithGroq(
  tier: Tier,
  chapterTitle: string,
  chapterContent: string,
  projectTitle: string,
): Promise<StoryboardScenario[]> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return buildFallbackScenarios(chapterTitle, chapterContent);
  }

  const prompt = [
    `작품명: ${projectTitle}`,
    `장 제목: ${chapterTitle}`,
    `원문 요약: ${chapterContent.slice(0, 1800)}`,
    '위 장을 바탕으로 웹툰/숏폼 스토리보드 시나리오 3안(긴장형, 감정형, 전개형)을 JSON으로만 출력하세요.',
    '각 시나리오는 정확히 5컷(index 1~5)을 가지며, 각 컷에 visualPrompt, dialogue, actionDesc, expressionDesc, cameraAngle, sfx, bgmMood, subtitles(정확히 3개의 독립된 짧은 자막 배열: 1/3 도입, 2/3 대응, 3/3 반전·여운 훅. 1+2 합본이나 행동 지문 금지), subtitleText를 모두 채우세요.',
    'visualPrompt는 영어 이미지 생성용(자막/말풍선 금지), 나머지 한국어 연출 멘트와 subtitles는 자연스럽고 긴박하게 작성하세요.',
    '출력 형식: {"scenarios":[{"id":"tension","title":"시나리오 1 · 긴장형","summary":"...","cuts":[{"index":1,"visualPrompt":"...","dialogue":"...","actionDesc":"...","expressionDesc":"...","cameraAngle":"...","sfx":"...","bgmMood":"...","subtitles":[{"text":"도입"},{"text":"대응"},{"text":"훅"}],"subtitleText":"도입\\n대응\\n훅"}]}]}',
  ].join('\n');

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: GROQ_MODELS[tier],
      temperature: 0.7,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'You are a Korean webtoon director. Output valid JSON only.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!res.ok) {
    return buildFallbackScenarios(chapterTitle, chapterContent);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawContent = data.choices?.[0]?.message?.content;
  if (!rawContent) {
    return buildFallbackScenarios(chapterTitle, chapterContent);
  }

  try {
    const parsed = JSON.parse(rawContent) as {
      scenarios?: Array<{
        id?: string;
        title?: string;
        summary?: string;
        cuts?: Array<Partial<StoryboardCut>>;
      }>;
    };
    if (!Array.isArray(parsed.scenarios) || parsed.scenarios.length < 3) {
      return buildFallbackScenarios(chapterTitle, chapterContent);
    }

    const fallback = buildFallbackScenarios(chapterTitle, chapterContent);
    return parsed.scenarios.slice(0, 3).map((sc, sIdx) => {
      const fbSc = fallback[sIdx];
      const rawCuts = Array.isArray(sc.cuts) ? sc.cuts : [];
      const cuts: StoryboardCut[] = Array.from({ length: 5 }, (_, cIdx) => {
        const raw = rawCuts[cIdx] || {};
        const fb = fbSc.cuts[cIdx];
        const dialogue = String(raw.dialogue || fb.dialogue).trim();
        const sfx = String(raw.sfx || fb.sfx).trim();
        const subtitles = buildCutSubtitles(
          raw.subtitles,
          dialogue,
          sfx,
          cIdx + 1,
        );
        return {
          index: cIdx + 1,
          visualPrompt: String(raw.visualPrompt || fb.visualPrompt).trim(),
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
  } catch {
    return buildFallbackScenarios(chapterTitle, chapterContent);
  }
}

async function generateCutImageWithBfl(
  tier: Tier,
  resolution: ImageResolution,
  prompt: string,
  imageStyleId?: string,
): Promise<string> {
  const apiKey = getBflApiKey();
  if (!apiKey) {
    throw new Error('BFL_API_KEY 환경변수가 설정되지 않았습니다.');
  }

  const size =
    resolution === '720p'
      ? { width: 736, height: 1312 }
      : { width: 352, height: 640 };

  const profile = getStyleProfile(imageStyleId);
  const slotMatch = prompt.match(/panel\s+([1-3])\/3/i);
  const slotNum = slotMatch ? Number(slotMatch[1]) : 0;
  const shotDirective =
    slotNum === 1
      ? `establishing wide shot, ${profile.envCue}, full spatial depth, small distant figures, NO extreme close-up face`
      : slotNum === 2
        ? `single full-bleed medium shot, one unbroken camera frame, unified staging with two characters in the same room, ${profile.lighting}, NO gutter lines, NO horizontal divider, NO tight face crop`
        : `dramatic insert or silhouette shot, key prop or doorway cue, ${profile.lighting}, NO eyes-only or lips-only close-up`;

  const cleanPrompt = `${prompt}, ${shotDirective}, ${profile.tokens}, one continuous full-bleed illustration, edge-to-edge artwork without borders or gutters, zero text, zero speech bubbles, zero captions, zero watermarks`;

  const payload =
    tier === 'ULTRA'
      ? {
          prompt: cleanPrompt,
          aspect_ratio: '9:16',
          safety_tolerance: 2,
          output_format: 'jpeg',
        }
      : {
          prompt: cleanPrompt,
          width: size.width,
          height: size.height,
          safety_tolerance: 2,
          output_format: 'jpeg',
        };

  let submitRes: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    submitRes = await fetch(BFL_ENDPOINTS[tier], {
      method: 'POST',
      headers: {
        'x-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    if (submitRes.ok) break;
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
  if (tier === 'FLASH') {
    return generateCutImageWithBfl('PRO', resolution, prompt, imageStyleId);
  }
  throw new Error(
    `BFL 대기 시간 초과 (${tier}, ${elapsedSec}s, last=${lastStatus})`,
  );
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: 'SCENARIOS' | 'CUT_IMAGE';
      tier?: Tier;
      resolution?: ImageResolution;
      projectTitle?: string;
      chapterTitle?: string;
      chapterContent?: string;
      prompt?: string;
      visualPrompt?: string;
      imageStyleId?: string;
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
      const scenarios = await generateScenariosWithGroq(
        effectiveTier,
        chapterTitle,
        chapterContent,
        projectTitle,
      );
      return NextResponse.json({ scenarios });
    }

    if (normalizedAction === 'CUT_IMAGE') {
      const resolution: ImageResolution =
        body.resolution === '360p' ? '360p' : '720p';
      const prompt = String(body.prompt || body.visualPrompt || '').trim();
      if (!prompt) {
        return NextResponse.json(
          { error: '프롬프트가 비어 있습니다.' },
          { status: 400 },
        );
      }
      const imageUrl = await generateCutImageWithBfl(
        tier,
        resolution,
        prompt,
        body.imageStyleId,
      );
      return NextResponse.json({ imageUrl, tier, resolution });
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
