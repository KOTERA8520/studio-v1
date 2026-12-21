import { NextRequest, NextResponse } from 'next/server';
import type {
  ImageResolution,
  StoryboardCut,
  StoryboardScenario,
  SubtitleStyle,
  Tier,
} from '@/types/storyboard';

export const runtime = 'edge';

function stripStageDirections(text: string): string {
  return String(text || '')
    .replace(/^\s*(대사|행동|감정|카메라|SFX|BGM|자막\s*\d*)\s*[:：]\s*/i, '')
    .replace(/\([^)]*(속삭임|한숨|울먹|미소|정적|침묵|경고음|효과음)[^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitChapterIntoSegments(chapterContent: string, cutCount = 5): string[][] {
  const rawSentences = String(chapterContent || '')
    .replace(/[\r\n]+/g, ' ')
    .split(/(?<=[.!?…"”])\s+/)
    .map((s) => stripStageDirections(s))
    .filter((s) => s.length >= 10);

  if (rawSentences.length === 0) {
    return Array.from({ length: cutCount }, () => []);
  }
  const buckets: string[][] = Array.from({ length: cutCount }, () => []);
  rawSentences.forEach((sentence, idx) => {
    const bucketIdx = Math.min(cutCount - 1, Math.floor((idx * cutCount) / rawSentences.length));
    const clipped = sentence.length > 44 ? `${sentence.slice(0, 42).trim()}…` : sentence;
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
    if (cleanSeg && !isMergedLine(cleanSeg, deduped) && !deduped.includes(cleanSeg)) {
      deduped.push(cleanSeg);
    }
  }

  const sfxHook = sfx
    ? `${sfx.split('/')[0].trim()} — 다음 국면으로 시선이 옮겨간다.`
    : `컷 ${cutIndex}의 긴장이 다음 국면으로 이어진다.`;
  const fallbackHooks = [
    `컷 ${cutIndex}에서 감춰졌던 위협이 수면 위로 드러난다.`,
    sfxHook,
    `다음 선택이 남은 이들의 생존 방향을 결정짓는다.`,
  ];

  let hIdx = 0;
  while (deduped.length < 3) {
    const cand = fallbackHooks[hIdx++] || `컷 ${cutIndex} · 다음 전환이 시작된다.`;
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

const GROQ_MODEL_FALLBACK_CHAIN: Record<Tier, string[]> = {
  FLASH: [
    'llama-3.1-8b-instant',
    'qwen/qwen3-32b',
    'openai/gpt-oss-120b',
  ],
  PRO: [
    'openai/gpt-oss-120b',
    'qwen/qwen3-32b',
    'llama-3.1-8b-instant',
  ],
  ULTRA: [
    'qwen/qwen3.8-27b',
    'qwen/qwen3-32b',
    'openai/gpt-oss-120b',
    'llama-3.1-8b-instant',
  ],
};

interface StyleProfile {
  tokens: string;
  lighting: string;
}

const STYLE_PROFILES: Array<{ match: RegExp; profile: StyleProfile }> = [
  {
    match: /graphic.?novel|ink|noir|hardboiled|shadow/i,
    profile: {
      tokens: 'graphic novel illustration style, crisp black ink outlines, subtle halftone shading, hand-inked texture',
      lighting: 'dramatic directional lighting with high contrast',
    },
  },
  {
    match: /35mm|cinema|film|movie|real|photo|thriller/i,
    profile: {
      tokens: '35mm cinematic film still, natural film grain, realistic textures, authentic camera optics',
      lighting: 'motivated practical lighting, natural shadow depth',
    },
  },
  {
    match: /manhwa|webtoon|comic/i,
    profile: {
      tokens: 'Korean webtoon illustration style, clean sharp linework, vibrant cel shading',
      lighting: 'clear directional key light, crisp rim highlight',
    },
  },
  {
    match: /anime|animation/i,
    profile: {
      tokens: 'modern anime illustration style, expressive clean line art, painted cel color',
      lighting: 'balanced cinematic lighting, subtle bloom',
    },
  },
  {
    match: /water.?color|wash/i,
    profile: {
      tokens: 'watercolor painting medium, translucent pigment texture on cold-press paper, soft hand-painted brushwork',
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

function deriveSceneAnchor(chapterTitle: string, chapterContent: string): string {
  const text = `${chapterTitle} ${chapterContent}`.toLowerCase();
  const cues: string[] = [];
  if (/후라이팬|프라이팬|햄|통조림|요리|가스레인지|주방|기름|skillet|pan|kitchen/.test(text)) {
    cues.push('sizzling canned ham in a frying pan on a gas stove, oil splatter, kitchen counter');
  }
  if (/지하철|역|승강장|subway|metro/.test(text)) {
    cues.push('underground transit passage');
  }
  if (/계단|복도|난간|stair|corridor/.test(text)) {
    cues.push('concrete stairwell and metal doors');
  }
  if (/경보|사이렌|비상등|siren|alarm/.test(text)) {
    cues.push('emergency beacon glow');
  }
  if (/비|빗물|우산|rain/.test(text)) {
    cues.push('wet tiles and rain mist');
  }
  if (cues.length === 0) {
    cues.push('narrative scene matching the current action');
  }
  return cues.join(', ');
}

function deriveVisualPromptFromLines(
  cutIndex: number,
  palette: string,
  lines: string[],
  actionDesc: string,
  expressionDesc: string,
  cameraAngle: string,
  sceneAnchor: string,
): string {
  const joined = lines.join(' ').toLowerCase();
  const sceneCues: string[] = [];
  if (/후라이팬|프라이팬|햄|통조림|기름|지글|러닝셔츠/.test(joined)) {
    sceneCues.push('close-up frying pan with sizzling canned ham and oil droplets, worn tank top');
  }
  if (/계단|난간|복도|문틈|비상등/.test(joined)) {
    sceneCues.push('stairwell handrail and emergency light');
  }
  if (/손|잡|포옹|어깨/.test(joined)) {
    sceneCues.push('characters gripping hands');
  }
  const subject = sceneCues.length > 0 ? sceneCues.join(', ') : sceneAnchor;
  return `cut ${cutIndex}, ${palette}, ${subject}, ${actionDesc}, ${expressionDesc}, ${cameraAngle}, no text, no speech bubbles`;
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
  const sceneAnchor = deriveSceneAnchor(chapterTitle, chapterContent);
  const snippet = (chapterContent || chapterTitle || '긴박한 현장')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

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
      summary: '컷별 구도·색온도 로테이션과 2/3 접촉 액션을 반영한 긴장형 5컷',
      bgm: '낮은 첼로 드론 + 타이트한 심장박동 비트',
      angles: [
        '광각 부감 샷',
        '근접 손·어깨 접촉 샷',
        '철문 틈새 시선 샷',
        '측면 실루엣 샷',
        '문 너머 역광 풀샷',
      ],
      actions: [
        '계단 난간을 꽉 쥐며 위층 기척을 확인한다',
        '아이의 손을 맞잡고 벽 뒤 엄폐물로 몸을 밀착한다',
        '손전등을 비추며 잠긴 통로 끝을 살핀다',
        '숨을 고르며 비상구의 붉은 램프를 주시한다',
        '철문을 밀어젖히며 다음 구역으로 뛰어든다',
      ],
      expressions: [
        '동공이 흔들리며 상황을 파악하는 표정',
        '이를 악물고 판단을 내리는 표정',
        '경계심이 극대화된 날카로운 눈빛',
        '공포를 억누른 채 출구를 계산하는 표정',
        '다음 국면을 돌파하려는 결연한 표정',
      ],
      sfxs: [
        '끼이이익! / 웅—',
        '쿵! 쿵! 숨소리',
        '치직— 플래시 점등',
        '삐— 경고음 울림',
        '쾅! 철문 개방',
      ],
      slotLines: [
        [
          '공습경보가 울린 직후 계단의 정적이 깨졌다.',
          '방금 기척은 단순한 잔향이 아니야.',
          '위층 난간에서 금속 긁히는 소리가 번진다.',
        ],
        [
          '여기서 멈추면 포위망에 걸린다.',
          '딸 손을 놓지 말고 비상계단 안쪽으로 붙어.',
          '엄폐물 너머로 그림자 한 점이 꺾인다.',
        ],
        [
          '정문은 잠겼고 남은 건 환기구뿐이야.',
          '불빛을 끄고 3초만 숨을 죽여 봐.',
          '복도 끝 형광등이 붉게 일그러진다.',
        ],
        [
          '산소 잔량도, 시간도 얼마 남지 않았어.',
          '내가 먼저 시선을 끌 테니 틈이 나면 달려.',
          '잠금장치 타이머가 붉은 숫자를 찍는다.',
        ],
        [
          '첫 번째 방어선은 넘겼지만 안심하긴 일러.',
          '방금 들린 발소리는 왜 우리 뒤에서 울렸을까.',
          '열린 문 너머로 전혀 다른 공간이 펼쳐진다.',
        ],
      ],
    },
    {
      id: 'emotion',
      title: '시나리오 2 · 감정형',
      summary: '현장 맥락 속에서 인물의 책임과 온도를 살리는 구성',
      bgm: '서정적 피아노 + 잔잔한 스트링 패드',
      angles: [
        '와이드 롱 샷',
        '투샷 미디엄 샷',
        '사이드 프로파일 샷',
        '소프트 포커스 인서트',
        '슬로우 풀백 와이드 샷',
      ],
      actions: [
        '떨리는 손으로 아이의 어깨를 감싸 안는다',
        '서로의 눈을 맞추며 짧은 약속을 나눈다',
        '먼지 낀 창밖을 바라보며 지난 선택을 되짚는다',
        '가슴에 손을 얹고 북받치는 감정을 삼킨다',
        '빛이 스며드는 복도를 향해 나란히 걷는다',
      ],
      expressions: [
        '눈가가 붉어지며 애틋함을 머금은 표정',
        '불안 속에서도 안심시키려는 부드러운 미소',
        '체념과 책임감이 겹친 아련한 시선',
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
        [
          '경보음이 멈춘 뒤에도 지켜야 할 약속이 있다.',
          '무서웠지, 그래도 아빠가 네 옆에 있어.',
          '어두운 계단에 두 사람의 숨결만 남는다.',
        ],
        [
          '버티는 이유가 분명해질수록 발걸음도 무거워져.',
          '끝까지 같이 가자고 했잖아, 손 놓지 마.',
          '맞잡은 손끝에 미세한 온기가 전해진다.',
        ],
        [
          '그날 우리가 놓쳤던 경고의 의미를 이제야 알아.',
          '후회할 시간은 없으니 지금 할 수 있는 것만 하자.',
          '벽면 틈새로 오래된 흔적이 스쳐 지난다.',
        ],
        [
          '네가 웃어 주니까 이 밤도 견뎌져.',
          '약속을 지키기 위해서라도 여기서 쓰러질 수 없어.',
          '작은 불씨 하나가 시야를 밝힌다.',
        ],
        [
          '상처는 남았지만 우리가 살아남은 이유는 분명해.',
          '이제 과거가 아니라 다음 아침을 향해 걸어가자.',
          '닫혔던 문틈으로 낯선 새벽빛이 스민다.',
        ],
      ],
    },
    {
      id: 'progression',
      title: '시나리오 3 · 전개형',
      summary: '단서 추적과 동선 전환, 복선 연결에 집중한 구성',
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
        [
          '예상했던 탈출 동선이 통째로 틀어졌어.',
          '지하 배관 라인으로 우회해야만 돌파할 수 있다.',
          '손에 쥔 도면 위에 낯선 표시가 드러난다.',
        ],
        [
          '단서는 이미 이 구역 안에 남겨져 있었어.',
          '추격대가 도착하기 전에 기록부터 확보해.',
          '발걸음이 빨라지며 복도의 공기가 갈린다.',
        ],
        [
          '상황이 바뀐 이상 처음 세운 계획은 폐기야.',
          '바닥의 흔적을 보니 누군가 먼저 지나갔어.',
          '시선이 멈춘 자리에서 균열이 발견된다.',
        ],
        [
          '무전 신호가 살아났어, 좌표만 맞추면 돼.',
          '각자 맡은 위치에서 동시에 움직이자.',
          '수신기 너머로 짧은 응답음이 울린다.',
        ],
        [
          '이 문 너머에 이번 장의 진짜 목적이 있어.',
          '그런데 왜 경비 시스템이 우리를 기다린 걸까.',
          '어둠 속에서 또 다른 실루엣이 고개를 든다.',
        ],
      ],
    },
  ];

  const chapterSegments = splitChapterIntoSegments(chapterContent, 5);
  return presets.map((preset) => ({
    id: preset.id,
    title: preset.title,
    summary: `${preset.summary} (${snippet})`,
    cuts: Array.from({ length: 5 }, (_, idx) => {
      const segLines = chapterSegments[idx] || [];
      const presetTuple = preset.slotLines[idx];
      const mergedSource =
        segLines.length >= 2
          ? [segLines[0], segLines[1], segLines[2] || presetTuple[2]]
          : segLines.length === 1
            ? [segLines[0], presetTuple[1], presetTuple[2]]
            : presetTuple;
      const actionDesc = preset.actions[idx];
      const expressionDesc = preset.expressions[idx];
      const cameraAngle = preset.angles[idx];
      const sfx = preset.sfxs[idx];
      const subtitles = buildCutSubtitles(mergedSource, mergedSource[0], sfx, idx + 1, segLines);
      const dialogue = subtitles[1]?.text || subtitles[0]?.text || presetTuple[0];
      const palette = CUT_PALETTE_ROTATION[idx % CUT_PALETTE_ROTATION.length];
      return {
        index: idx + 1,
        visualPrompt: deriveVisualPromptFromLines(
          idx + 1,
          palette,
          subtitles.map((s) => s.text),
          actionDesc,
          expressionDesc,
          cameraAngle,
          sceneAnchor,
        ),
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

  const sceneAnchor = deriveSceneAnchor(chapterTitle, chapterContent);
  const prompt = [
    `작품명: ${projectTitle}`,
    `장 제목: ${chapterTitle}`,
    `약한 배경 힌트(영어): ${sceneAnchor}`,
    `장 원문(최대 3,600자): ${chapterContent.slice(0, 3600)}`,
    '위 장 원문을 시간순 5등분(컷1=기/0~20%, 컷2=승/20~40%, 컷3=전/40~60%, 컷4=위기/60~80%, 컷5=반전/80~100%)하여 웹툰 시나리오 3안(긴장형, 감정형, 전개형)을 JSON으로만 출력하세요.',
    '원문의 실제 인물명·고유명사·사건 인과·위협·선택지를 반드시 반영하고, 14자 미만 초단문 감탄사("멈춰!", "소리가 멈췄어.") 단독 출력을 금지합니다.',
    '각 컷의 subtitles는 반드시 서로 다른 3개의 완결 문장으로 작성하세요: [1/3 상황·위협 제시(20~36자)], [2/3 갈등·판단·관계 대사(22~40자)], [3/3 전환·복선·다음 컷 훅(20~36자)].',
    '1/3+2/3 합본 문장, (속삭임) 같은 행동 지문, "대사:"·"SFX:" 접두어를 subtitles 안에 절대 넣지 마세요.',
    'visualPrompt는 연속 컷이 같은 배경으로 복붙되지 않도록 컷마다 다른 피사체·구도·색온도를 지정하세요(자막/말풍선/분할컷 금지).',
    '출력 형식: {"scenarios":[{"id":"tension","title":"시나리오 1 · 긴장형","summary":"...","cuts":[{"index":1,"visualPrompt":"...","dialogue":"...","actionDesc":"...","expressionDesc":"...","cameraAngle":"...","sfx":"...","bgmMood":"...","subtitles":[{"text":"1/3 완결 서사"},{"text":"2/3 완결 갈등 대사"},{"text":"3/3 완결 반전 훅"}],"subtitleText":"1/3 완결 서사\\n2/3 완결 갈등 대사\\n3/3 완결 반전 훅"}]}]}',
  ].join('\n');

  const candidates = Array.from(
    new Set([GROQ_MODELS[tier], ...(GROQ_MODEL_FALLBACK_CHAIN[tier] || [])]),
  );
  let modelUsed = candidates[0];
  let res: Response | null = null;
  let lastStatus = 0;

  for (const candidateModel of candidates) {
    modelUsed = candidateModel;
    const attemptRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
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
            content: 'You are a senior Korean webtoon director. Output strict valid JSON only without markdown fences.',
          },
          { role: 'user', content: prompt },
        ],
      }),
    });
    res = attemptRes;
    if (attemptRes.ok) break;
    lastStatus = attemptRes.status;
    if (attemptRes.status !== 404 && attemptRes.status !== 400) break;
  }

  if (!res || !res.ok) {
    const errBody = res ? (await res.text().catch(() => '')).slice(0, 120) : '';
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
        const dialogue = stripStageDirections(String(raw.dialogue || fb.dialogue));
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
        const anchoredPrompt = rawPrompt
          ? `${palette}, ${rawPrompt}`
          : fb.visualPrompt;

        return {
          index: cIdx + 1,
          visualPrompt: anchoredPrompt,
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

async function compileEnglishVisualPromptWithGroq(input: {
  rawPrompt: string;
  beatText: string;
  actionDesc: string;
  expressionDesc: string;
  cameraAngle: string;
  sceneContext: string;
  cutIndex: number;
  slotIndex: number;
}): Promise<string> {
  const groqKey = getGroqApiKey();
  const hasKorean = /[가-힣]/.test(`${input.beatText} ${input.actionDesc} ${input.expressionDesc} ${input.cameraAngle} ${input.rawPrompt}`);
  if (!groqKey || !hasKorean) {
    return input.rawPrompt.replace(/[가-힣]+/g, ' ').replace(/\s+/g, ' ').trim() || 'dramatic narrative webtoon panel';
  }

  const sys = [
    'You are an image-prompt director for BFL FLUX.',
    'Convert the Korean story beat into ONE literal, concrete English visual prompt (35 to 65 words).',
    'Prioritize exact setting, props, characters, physical action, facial expression, and camera framing stated in the beat (e.g. if the beat mentions a kitchen and sizzling canned ham in a frying pan, depict a kitchen stove with canned ham frying in a pan; if it mentions shattering windows, heavy rain, hugging, and running down stairs, depict those exact elements).',
    'STRICT RULES:',
    '1. Output ONLY English descriptive phrases. Zero Korean characters, zero quotes, zero markdown.',
    '2. Describe ONLY what IS visible. Never write negative phrasing like "NO stairs", "avoid", "without".',
    '3. Do NOT invent mountains, canyons, valleys, landscapes, or empty staircases unless explicitly mentioned in the beat.',
    '4. Do NOT add art-style words (like watercolor, ink wash, anime, 35mm) — style is appended separately.',
  ].join(' ');

  const usr = [
    `Context/Chapter: ${input.sceneContext || 'Korean drama webtoon'}`,
    `Cut #${input.cutIndex} Panel ${input.slotIndex + 1}/3`,
    `EXACT BEAT TO ILLUSTRATE (HIGHEST PRIORITY): ${input.beatText || input.rawPrompt}`,
    `Action: ${input.actionDesc || '-'}`,
    `Expression: ${input.expressionDesc || '-'}`,
    `Camera: ${input.cameraAngle || '-'}`,
  ].join('\n');

  const models = ['llama-3.1-8b-instant', 'qwen/qwen3-32b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b'];
  for (const model of models) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(6000),
        body: JSON.stringify({
          model,
          temperature: 0.2,
          max_tokens: 220,
          messages: [
            { role: 'system', content: sys },
            { role: 'user', content: usr },
          ],
        }),
      });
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

  return input.rawPrompt.replace(/[가-힣]+/g, ' ').replace(/\s+/g, ' ').trim() || 'dramatic Korean story scene';
}

async function generateCutImageWithBfl(
  tier: Tier,
  resolution: ImageResolution,
  prompt: string,
  imageStyleId?: string,
  referenceImageBase64?: string,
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
  const strippedCore = prompt
    .replace(/[가-힣]+/g, ' ')
    .replace(/\|\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanPrompt = `${strippedCore}. Lighting: ${profile.lighting}. Rendering medium: ${profile.tokens}. Single full-bleed vertical frame, edge-to-edge composition, completely free of text, letters, speech bubbles, captions, borders, or panels.`;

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
    return generateCutImageWithBfl('PRO', resolution, prompt, imageStyleId, referenceImageBase64);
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
      const result = await generateScenariosWithGroq(
        effectiveTier,
        chapterTitle,
        chapterContent,
        projectTitle,
      );
      return NextResponse.json(result);
    }

    if (normalizedAction === 'CUT_IMAGE') {
      const resolution: ImageResolution =
        body.resolution === '360p' ? '360p' : '720p';
      const rawPrompt = String(body.prompt || body.visualPrompt || '').trim();
      const beatText = String(bodyObj.beatText ?? '').trim();
      const actionDesc = String(bodyObj.actionDesc ?? '').trim();
      const expressionDesc = String(bodyObj.expressionDesc ?? '').trim();
      const cameraAngle = String(bodyObj.cameraAngle ?? '').trim();
      const sceneContext = String(bodyObj.sceneContext ?? bodyObj.chapterTitle ?? '').trim();
      const cutIndex = Number(bodyObj.cutIndex ?? 1) || 1;
      const slotIndex = Number(bodyObj.slotIndex ?? 0) || 0;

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
      });

      const referenceImageBase64 = typeof bodyObj.referenceImageBase64 === 'string' ? bodyObj.referenceImageBase64 : '';
      const imageUrl = await generateCutImageWithBfl(
        tier,
        resolution,
        compiledPrompt,
        body.imageStyleId,
        referenceImageBase64,
      );
      return NextResponse.json({ imageUrl, usedPrompt: compiledPrompt, tier, resolution });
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
