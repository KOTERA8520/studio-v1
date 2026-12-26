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

/**
 * Cloudflare Edge 서브요청 한도(기본 50회) 방어용 예산 트래커
 */
class SubrequestBudget {
  private used = 0;
  constructor(private readonly maxSubrequests = 42) {}

  canConsume(count = 1): boolean {
    return this.used + count <= this.maxSubrequests;
  }

  consume(label: string): void {
    if (this.used >= this.maxSubrequests) {
      throw new Error(
        `Edge 서브요청 안전 한도 도달 (${this.used}/${this.maxSubrequests}, step=${label})`,
      );
    }
    this.used += 1;
  }

  getUsed(): number {
    return this.used;
  }

  getRemaining(): number {
    return Math.max(0, this.maxSubrequests - this.used);
  }
}

type CharGenderLock = 'FEMALE' | 'MALE' | 'UNKNOWN';

interface CompiledCharacterSheetSpec {
  gender: CharGenderLock;
  identityEn: string;
  wardrobeEn: string;
  isDressLike: boolean;
}

const KO_TO_EN_COLOR_MAP: Array<{ keys: string[]; en: string }> = [
  { keys: ['검정색', '검정', '검은색', '검은', '블랙', '흑색'], en: 'black' },
  { keys: ['흰색', '하얀색', '하얀', '화이트', '백색'], en: 'white' },
  { keys: ['빨간색', '빨강', '붉은색', '붉은', '레드', '진홍', '버건디', '와인색', '와인'], en: 'crimson red' },
  { keys: ['파란색', '파랑', '푸른색', '푸른', '블루'], en: 'blue' },
  { keys: ['남색', '네이비'], en: 'navy blue' },
  { keys: ['초록색', '초록', '녹색', '그린', '에메랄드'], en: 'emerald green' },
  { keys: ['노란색', '노랑', '옐로우'], en: 'yellow' },
  { keys: ['베이지', '아이보리', '크림색', '크림'], en: 'ivory beige' },
  { keys: ['회색', '그레이', '은회색', '차콜'], en: 'charcoal gray' },
  { keys: ['갈색', '브라운', '밤색', '카멜'], en: 'brown' },
  { keys: ['보라색', '보라', '퍼플', '바이올렛'], en: 'purple' },
  { keys: ['분홍색', '분홍', '핑크', '로즈'], en: 'pink' },
  { keys: ['금색', '골드'], en: 'gold' },
  { keys: ['은색', '실버'], en: 'silver' },
];

const KO_TO_EN_FABRIC_MAP: Array<{ keys: string[]; en: string }> = [
  { keys: ['벨벳', '비로드'], en: 'velvet' },
  { keys: ['실크', '비단'], en: 'silk' },
  { keys: ['새틴', '공단'], en: 'satin' },
  { keys: ['레이스'], en: 'lace' },
  { keys: ['가죽', '레더'], en: 'leather' },
  { keys: ['데님', '청재킷', '청바지'], en: 'denim' },
  { keys: ['니트', '스웨터'], en: 'knit' },
  { keys: ['울', '모직', '트위드'], en: 'wool' },
  { keys: ['린넨'], en: 'linen' },
  { keys: ['시폰', '쉬폰'], en: 'chiffon' },
];

const KO_TO_EN_GARMENT_MAP: Array<{ keys: string[]; en: string; dressLike?: boolean }> = [
  { keys: ['이브닝드레스', '이브닝 드레스', '칵테일드레스', '파티드레스', '롱드레스', '드레스'], en: 'fitted evening dress', dressLike: true },
  { keys: ['원피스'], en: 'tailored one-piece dress', dressLike: true },
  { keys: ['스커트', '치마'], en: 'skirt', dressLike: true },
  { keys: ['한복'], en: 'traditional Korean hanbok', dressLike: true },
  { keys: ['블라우스'], en: 'blouse' },
  { keys: ['트렌치코트', '트렌치 코트', '코트'], en: 'tailored coat' },
  { keys: ['재킷', '자켓', '블레이저'], en: 'tailored jacket' },
  { keys: ['정장', '수트', '슈트'], en: 'tailored suit' },
  { keys: ['셔츠'], en: 'button-up shirt' },
  { keys: ['티셔츠', '반팔'], en: 't-shirt' },
  { keys: ['청바지', '슬랙스', '바지', '팬츠'], en: 'trousers' },
  { keys: ['하이힐', '펌프스'], en: 'high heels' },
  { keys: ['부츠'], en: 'boots' },
  { keys: ['구두'], en: 'dress shoes' },
];

function detectCharGender(rawText: string): CharGenderLock {
  const text = String(rawText || '');
  const lower = text.toLowerCase();
  const femaleKeys = ['여성', '여자', '여배우', '미녀', '여인', '그녀', '아내', '엄마', '어머니', '딸', '소녀', '숙녀', '모녀', '드레스', '원피스', '치마', '스커트', '블라우스', '하이힐', 'adult woman', 'female', 'woman', 'lady', 'feminine'];
  const maleKeys = ['남성', '남자', '남배우', '미남', '남편', '아빠', '아버지', '아들', '소년', '신사', '형님', 'adult man', 'masculine'];
  const maleStrongFemaleOverride = ['드레스', '원피스', '치마', '스커트', '블라우스', '미녀', '여성', '여자', 'adult woman', 'female', 'woman'];
  const hasFemaleCue = femaleKeys.some((k) => lower.includes(k));
  const tokens = lower.replace(/[^a-z가-힣]+/g, ' ').split(' ');
  const hasMaleCue = maleKeys.some((k) => lower.includes(k)) || tokens.includes('male') || tokens.includes('man');
  if (hasFemaleCue && !lower.includes('not female') && !lower.includes('남성전용') && !lower.includes('남성 전용')) {
    if (!hasMaleCue || maleStrongFemaleOverride.some((k) => lower.includes(k))) {
      return 'FEMALE';
    }
  }
  if (hasMaleCue) return 'MALE';
  return 'UNKNOWN';
}

function stripKoreanAndClean(text: string): string {
  return String(text || '')
    .replace(/[가-힣ㄱ-ㅎㅏ-ㅣ]+/g, ' ')
    .split('"').join(' ')
    .split("'").join(' ')
    .split('`').join(' ')
    .split(',').map((p) => p.trim()).filter(Boolean).join(', ')
    .split(';').map((p) => p.trim()).filter(Boolean).join('; ')
    .split(' ').filter(Boolean).join(' ')
    .trim();
}

function buildDeterministicCharSpec(
  name: string,
  role: string,
  identityPrompt: string,
  wardrobePrompt: string,
  backendPromptLock: string,
): CompiledCharacterSheetSpec {
  const combined = `${identityPrompt} ${role} ${wardrobePrompt} ${backendPromptLock}`;
  const compact = combined.replace(/ /g, '').toLowerCase();
  const gender = detectCharGender(combined);

  let ageEn = 'adult';
  if (['10대', '십대', '청소년', '학생'].some((k) => compact.includes(k))) ageEn = 'late teens';
  else if (compact.includes('20대초반')) ageEn = 'early 20s';
  else if (compact.includes('20대후반')) ageEn = 'late 20s';
  else if (compact.includes('20대') || compact.includes('이십대')) ageEn = 'mid 20s';
  else if (compact.includes('30대초반')) ageEn = 'early 30s';
  else if (compact.includes('30대후반')) ageEn = 'late 30s';
  else if (compact.includes('30대') || compact.includes('삼십대')) ageEn = 'mid 30s';
  else if (compact.includes('40대초반')) ageEn = 'early 40s';
  else if (compact.includes('40대후반')) ageEn = 'late 40s';
  else if (compact.includes('40대') || compact.includes('사십대')) ageEn = 'mid 40s';
  else if (compact.includes('50대') || compact.includes('오십대')) ageEn = '50s';
  else if (compact.includes('60대') || compact.includes('육십대') || compact.includes('노인')) ageEn = '60s';

  const isKorean = compact.includes('한국') || compact.includes('조선') || compact.includes('korean') || /[가-힣]/.test(combined);
  const originEn = isKorean ? 'Korean' : '';
  const genderNoun = gender === 'FEMALE' ? 'woman' : gender === 'MALE' ? 'man' : 'person';
  const beautyCue =
    gender === 'FEMALE' && ['미녀', '예쁜', '아름다운', '미모', '화려한', '세련된', '도회적', '우아한', '매혹적', '섹시', '청순'].some((k) => compact.includes(k))
      ? 'strikingly beautiful, refined graceful feminine features, poised posture'
      : gender === 'MALE' && ['미남', '잘생긴', '준수한', '샤프한'].some((k) => compact.includes(k))
        ? 'handsome, sharp masculine features'
        : '';
  const hairCue = ['긴생머리', '긴머리', '장발'].some((k) => compact.includes(k))
    ? 'long dark hair'
    : ['단발', '보브'].some((k) => compact.includes(k))
      ? 'shoulder-length dark bob hair'
      : ['웨이브', '파마', '컬'].some((k) => compact.includes(k))
        ? 'soft wavy dark hair'
        : ['올림머리', '업스타일'].some((k) => compact.includes(k))
          ? 'elegant dark updo hairstyle'
          : '';
  const residualId = stripKoreanAndClean(identityPrompt);

  const wardrobeCompact = wardrobePrompt.replace(/ /g, '');
  const colors = KO_TO_EN_COLOR_MAP.filter((c) => c.keys.some((k) => wardrobeCompact.includes(k.replace(/ /g, '')))).map((c) => c.en);
  const fabrics = KO_TO_EN_FABRIC_MAP.filter((f) => f.keys.some((k) => wardrobeCompact.includes(k.replace(/ /g, '')))).map((f) => f.en);
  const matchedGarments = KO_TO_EN_GARMENT_MAP.filter((g) => g.keys.some((k) => wardrobeCompact.includes(k.replace(/ /g, ''))));
  const garments = matchedGarments.map((g) => g.en);
  const isDressLike = matchedGarments.some((g) => g.dressLike);
  const residualWardrobe = stripKoreanAndClean(wardrobePrompt);

  const identityParts = [
    [originEn, genderNoun, ageEn !== 'adult' ? `in ${gender === 'FEMALE' ? 'her' : 'his'} ${ageEn}` : ''].filter(Boolean).join(' '),
    beautyCue,
    hairCue,
    residualId,
  ].filter(Boolean);

  const wardrobeParts = [
    colors.join(' '),
    fabrics.join(' '),
    garments.join(', '),
    residualWardrobe,
  ].filter(Boolean);

  return {
    gender,
    identityEn: identityParts.join(', ') || `${originEn || 'Korean'} ${genderNoun}, consistent proportions`,
    wardrobeEn: wardrobeParts.join(' ').trim() || (isDressLike ? 'fitted evening dress' : 'practical everyday clothing'),
    isDressLike,
  };
}

async function compileCharacterSheetSpecWithGroq(
  input: {
    name: string;
    role: string;
    identityPrompt: string;
    wardrobePrompt: string;
    backendPromptLock: string;
  },
  budget: SubrequestBudget,
): Promise<CompiledCharacterSheetSpec> {
  const fallback = buildDeterministicCharSpec(
    input.name,
    input.role,
    input.identityPrompt,
    input.wardrobePrompt,
    input.backendPromptLock,
  );
  const groqKey = getGroqApiKey();
  const combinedKo = `${input.role} ${input.identityPrompt} ${input.wardrobePrompt}`;
  if (!groqKey || !/[가-힣]/.test(combinedKo) || !budget.canConsume(1)) {
    return fallback;
  }

  const models = ['llama-3.1-8b-instant', 'openai/gpt-oss-120b'];
  for (const model of models) {
    if (!budget.canConsume(1)) break;
    try {
      budget.consume(`groq_charsheet_${model}`);
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 320,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'Translate Korean character sheet inputs into precise English visual descriptors for BFL FLUX. Output strict JSON only with keys: gender (FEMALE, MALE, or UNKNOWN), identityEn, wardrobeEn, isDressLike (boolean). Preserve gender, nationality, age range, beauty/build, hair, and exact garment color/fabric/silhouette. Never output Korean characters.',
            },
            {
              role: 'user',
              content: [
                `Role: ${input.role}`,
                `Identity (Korean): ${input.identityPrompt}`,
                `Wardrobe (Korean): ${input.wardrobePrompt}`,
                input.backendPromptLock ? `Extra Lock Hint: ${input.backendPromptLock}` : '',
              ]
                .filter(Boolean)
                .join(' | '),
            },
          ],
        }),
      });
      if (!res.ok) continue;
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const contentRaw = String(data?.choices?.[0]?.message?.content || '');
      const thinkEnd = contentRaw.indexOf('</think>');
      const afterThink = thinkEnd >= 0 ? contentRaw.slice(thinkEnd + 8) : contentRaw;
      const raw = afterThink.replace(/```json/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(raw) as {
        gender?: string;
        identityEn?: string;
        wardrobeEn?: string;
        isDressLike?: boolean;
      };
      const parsedGender = String(parsed.gender || '').toUpperCase();
      const gender: CharGenderLock =
        parsedGender === 'FEMALE' || parsedGender === 'MALE'
          ? parsedGender
          : fallback.gender;
      const identityEn = stripKoreanAndClean(parsed.identityEn || '') || fallback.identityEn;
      const wardrobeEn = stripKoreanAndClean(parsed.wardrobeEn || '') || fallback.wardrobeEn;
      const lowerWardrobe = wardrobeEn.toLowerCase();
      const isDressLike = Boolean(parsed.isDressLike) || fallback.isDressLike || ['dress', 'gown', 'skirt', 'hanbok'].some((w) => lowerWardrobe.includes(w));
      return { gender, identityEn, wardrobeEn, isDressLike };
    } catch {
      // try next model
    }
  }
  return fallback;
}

function buildCharacterSheetPrompt(
  sheetType: CharacterSheetType,
  name: string,
  spec: CompiledCharacterSheetSpec,
  hasReference: boolean,
): string {
  const safeName = stripKoreanAndClean(name) || 'the character';
  const genderAnchor =
    spec.gender === 'FEMALE'
      ? 'STRICT SUBJECT GENDER LOCK: adult woman, unmistakably feminine anatomy, graceful feminine proportions, delicate feminine face, zero facial hair, not male, not masculine'
      : spec.gender === 'MALE'
        ? 'STRICT SUBJECT GENDER LOCK: adult man, unmistakably masculine anatomy and face, not female, not feminine'
        : 'Consistent adult character proportions';
  const outfitAnchor = spec.isDressLike
    ? `STRICT WARDROBE LOCK: wearing exclusively ${spec.wardrobeEn}, continuous dress or skirt silhouette clearly visible down to hemline and matching footwear, NOT wearing trousers, NOT wearing pants, NOT wearing a t-shirt, NOT wearing a mens jacket`
    : `STRICT WARDROBE LOCK: wearing exclusively ${spec.wardrobeEn}`;
  const idText = spec.identityEn;
  const refCue = hasReference
    ? 'Strictly preserve the exact same person identity, skin tone, hair texture, body proportions, and garment fabric/color from the reference image.'
    : '';

  if (sheetType === 'bodyFront') {
    return `${genderAnchor}. ${outfitAnchor}. Single continuous studio turnaround photograph of ${safeName}, strict neck-down framing cropped cleanly below the collarbone and shoulders down to the dress hem and shoes (headless neck-down reference, no face visible), torso arms hands legs and footwear centered in neutral standing front pose. Body build and identity: ${idText}. Plain solid light gray studio background, flat even lighting, clean silhouette.`;
  }
  if (sheetType === 'bodyBack') {
    return `${genderAnchor}. ${outfitAnchor}. ${refCue} Single continuous studio reference photograph, full body rear back view of ${safeName}, standing straight facing completely away from the camera, clear back of natural head and hairstyle, shoulders, back tailoring of the exact same outfit down to hemline and shoes. Body build and identity: ${idText}. Plain solid light gray studio background, even flat studio lighting, completely clean background.`;
  }
  if (sheetType === 'faceFront') {
    return `${genderAnchor}. ${outfitAnchor}. Single continuous studio portrait photograph, strict front view head and shoulders close-up of ${safeName}, neutral calm expression looking directly at camera, clear eyes, eyebrows, nose, lips, jawline, skin tone, and exact hairstyle. Identity: ${idText}, neckline collar matching ${spec.wardrobeEn}. Plain solid light gray studio background, even flat studio lighting, symmetrical composition.`;
  }
  return `${genderAnchor}. ${outfitAnchor}. ${refCue} Single continuous studio portrait photograph, strict 90-degree side profile head and shoulders close-up of ${safeName}, facing right, exact same facial structure, forehead, nose bridge, lips, chin, jawline, ear, and side hairstyle silhouette as the front portrait. Identity: ${idText}, neckline collar matching ${spec.wardrobeEn}. Plain solid light gray studio background, even flat studio lighting.`;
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

const BFL_PRO_LEGACY_ENDPOINT = 'https://api.bfl.ai/v1/flux-pro-1.1';

const TIER_FALLBACK_CHAIN: Record<Tier, Tier[]> = {
  FLASH: ['FLASH'],
  PRO: ['PRO'],
  ULTRA: ['ULTRA'],
};

function getBflFlashEndpoint(): string {
  try {
    const ctx = (globalThis as any)[Symbol.for('__cloudflare-request-context__')];
    const cfVal = ctx?.env?.BFL_FLASH_ENDPOINT;
    if (typeof cfVal === 'string' && cfVal.trim().startsWith('https://')) {
      return cfVal.trim();
    }
  } catch {
    // ignore
  }
  const envVal = process.env.BFL_FLASH_ENDPOINT;
  if (typeof envVal === 'string' && envVal.trim().startsWith('https://')) {
    return envVal.trim();
  }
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
    if (ctx?.env && typeof ctx.env === 'object') {
      cfEnv = ctx.env as Record<string, unknown>;
    }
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
  anchor: string;
  tokens: string;
  lighting: string;
}

const STYLE_PROFILES: Array<{ match: RegExp; profile: StyleProfile }> = [
  {
    match: /oil|유화|impasto|canvas|classical/i,
    profile: {
      anchor: 'Classical oil painting on stretched linen canvas',
      tokens:
        'authentic classical oil painting on stretched linen canvas, thick visible impasto brushstrokes, palette knife texture, rich layered pigments',
      lighting:
        'chiaroscuro oil-painting lighting, warm candle and practical highlights, deep umber shadows',
    },
  },
  {
    match: /graphic.?novel|ink|noir|hardboiled|shadow|느와르|웹툰|만화|webtoon|manhwa/i,
    profile: {
      anchor: 'Stylized Korean noir digital ink painting, one seamless full-bleed widescreen illustration',
      tokens:
        'stylized Korean noir digital ink illustration, crisp bold black ink lineart, dramatic cel-shaded black shadow blocks, gritty dark rainy city atmosphere, painted cyan and crimson rim highlights, single uninterrupted edge-to-edge canvas painting',
      lighting: 'dramatic high-contrast inked chiaroscuro cel-shading with deep solid black shadow shapes',
    },
  },
  {
    match: /35mm|cinema|film|movie|real|photo|thriller|시네마틱/i,
    profile: {
      anchor: '35mm live-action cinematic film still photograph',
      tokens:
        '35mm live-action cinematic film still photograph, natural organic film grain, authentic camera optics, shallow depth of field, photorealistic skin pores and fabric weave, real-world set lighting',
      lighting: 'motivated practical cinema lighting, natural shadow depth, realistic dynamic range',
    },
  },
  {
    match: /manhwa|webtoon|comic/i,
    profile: {
      anchor: 'Korean webtoon illustration',
      tokens:
        'Korean webtoon illustration style, clean sharp linework, vibrant cel shading',
      lighting: 'clear directional key light, crisp rim highlight',
    },
  },
  {
    match: /anime|animation/i,
    profile: {
      anchor: 'Modern anime feature film cel frame',
      tokens:
        'modern anime illustration style, expressive clean line art, painted cel color',
      lighting: 'balanced cinematic lighting, subtle bloom',
    },
  },
  {
    match: /water.?color|wash/i,
    profile: {
      anchor: 'Traditional watercolor painting on cold-press paper',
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

  const label = normalized || '35mm live-action cinematic film still';
  return {
    anchor: `${label} visual medium`,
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
  'cold steel blue overcast rim with stark deep shadows',
  'pale sodium vapor haze with high-contrast silhouettes',
];

/**
 * FLUX 모델에서 분할 화면·클리셰 포즈·화풍 이탈을 유발하는 토큰 정규화/제거
 */
function sanitizeVisualPromptTokens(raw: string): string {
  return String(raw || '')
    .replace(/\[LANDSCAPE_16_9\]/gi, ' ')
    .replace(
      /\b(no\s+)?(split[\s-]?screen|diptych|triptych|collage|grid|inset\s+box(?:es)?|multi[\s-]?panel|comic\s+panel|panel\s+numbers?|speech\s+bubbles?|borders?|side[\s-]?by[\s-]?side\s+frames?)\b/gi,
      ' ',
    )
    .replace(
      /\b(arms\s+raised\s+high\s+in\s+victory|raising\s+both\s+arms\s+in\s+the\s+air|symmetrical\s+t-pose|exaggerated\s+cartoonish)\b/gi,
      'natural grounded posture',
    )
    .replace(/[가-힣]+/g, ' ')
    .replace(/\|\s*/g, ', ')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 한국어 지문에서 화자/행위자(Subject), 대상(Target), 소품(총기/무기 등) 소유권 구조화
 * - 예: "박 실장이 총을 들어 동식을 위협한다" -> 좌측 박 실장(총기 파지), 우측 동식(비무장 빈손)
 */
interface ActorPropBinding {
  actorKo?: string;
  targetKo?: string;
  propEn?: string;
  propKo?: string;
  bindingDirective: string;
}

const PROP_LEXICON: Array<{ ko: RegExp; en: string; koLabel: string }> = [
  { ko: /(권총|총기|피스톨|리볼버)/, en: 'a dark metallic object', koLabel: '총기' },
  { ko: /(단검|식칼|과도|회칼|부엌칼|나이프|칼날|칼끝|칼자루|칼집|칼을|칼이|칼로)/, en: 'a metal blade knife', koLabel: '칼' },
  { ko: /(소총|샷건|장총)/, en: 'a tactical rifle', koLabel: '소총' },
  { ko: /(쇠파이프|몽둥이|배트)/, en: 'a heavy iron pipe', koLabel: '둔기' },
  { ko: /(서류봉투|봉투|문서)/, en: 'a paper document envelope', koLabel: '서류' },
  { ko: /(손전등|랜턴)/, en: 'a tactical flashlight', koLabel: '손전등' },
];

function sanitizeModerationForBfl(enText: string): string {
  const pairs: Array<[string, string]> = [
    ['bleeding', 'dramatic'],
    ['blood', 'crimson shadow'],
    ['gore', 'dark shadow'],
    ['artery', 'collar'],
    ['carotid', 'neck'],
    ['piercing', 'gripping'],
    ['pierce', 'grip'],
    ['stabbing', 'confronting'],
    ['stab', 'grab'],
    ['wound', 'bruise'],
    ['laceration', 'shadow'],
    ['slash', 'sweep'],
    ['kill', 'defeat'],
    ['murder', 'confrontation'],
    ['corpse', 'fallen silhouette'],
    ['groin', 'waist'],
    ['abdomen', 'torso'],
    ['ramming', 'pressing'],
    ['shoving', 'facing'],
    ['forcefully', 'tensely'],
    ['violent', 'intense'],
    ['violence', 'tension'],
    ['gun', 'dark prop'],
    ['knife', 'metallic prop'],
    ['blade', 'metallic edge'],
    ['foam', 'sweat'],
    ['bloody', 'gritty'],
  ];
  let out = String(enText || '');
  for (const [bad, safe] of pairs) {
    out = out.split(bad).join(safe).split(bad.toUpperCase()).join(safe).split(bad[0].toUpperCase() + bad.slice(1)).join(safe);
  }
  return out;
}

function maskNonWeaponKoreanWords(text: string): string {
  const nonWeaponWords = ['머리칼', '칼라', '칼럼', '칼로리', '칼바람', '칼국수', '칼퇴', '칼슘', '칼같', '총액', '총량', '총수', '총합', '총리', '총회', '총괄'];
  let out = text;
  for (const w of nonWeaponWords) {
    out = out.split(w).join(' ');
  }
  return out;
}

function extractActorPropBindings(
  beatText: string,
  actionDesc: string,
  characterRoster: string,
): ActorPropBinding {
  const combinedKo = maskNonWeaponKoreanWords(`${beatText} ${actionDesc}`.trim());
  const matchedProp = PROP_LEXICON.find((p) => p.ko.test(combinedKo));

  // 한국어 주격 조사(이/가/은/는) 앞 행위자 추출
  const actorMatch = combinedKo.match(
    /([가-힣]{1,5}(?:\s?(?:실장|팀장|부장|과장|형사|박사|사장|여사|아내|막내))?)(?:이|가|은|는)\s+[^.,!?]{0,24}(?:총|권총|칼|단검|소총|파이프|들|겨누|향하|위협|쏘|휘두르|쥐)/,
  );
  // 목적격 조사(을/를/에게/한테) 앞 대상 추출 (소품 명사 제외)
  const targetMatches = Array.from(
    combinedKo.matchAll(
      /([가-힣]{1,5}(?:\s?(?:실장|팀장|부장|과장|형사|박사|사장|여사|아내|막내))?)(?:을|를|에게|한테|쪽으로)/g,
    ),
  )
    .map((m) => m[1]?.trim() || '')
    .filter(
      (name) =>
        name.length >= 2 &&
        !/^(총|권총|총기|칼|단검|손|머리|몸|바닥|문|짐|식량|눈|입|목|가슴|어깨|비명|고개|발걸음)$/.test(
          name,
        ),
    );

  const actorKo = actorMatch?.[1]?.trim();
  const targetKo = targetMatches.find((t) => t !== actorKo);

  if (matchedProp && actorKo && targetKo) {
    return {
      actorKo,
      targetKo,
      propEn: matchedProp.en,
      propKo: matchedProp.koLabel,
      bindingDirective: [
        `STRICT ACTOR-PROP OWNERSHIP LOCK:`,
        `ON THE LEFT SIDE OF THE FRAME: ${actorKo} (from Character Registry) is the ONLY person holding ${matchedProp.en} firmly in hand, aiming it directly toward the right side of the frame.`,
        `ON THE RIGHT SIDE OF THE FRAME: ${targetKo} (from Character Registry) is COMPLETELY UNARMED with BOTH HANDS VISIBLE AND EMPTY (holding nothing), facing left toward ${actorKo}.`,
        `Never swap the weapon holder; ${targetKo} holds zero weapons.`,
      ].join(' '),
    };
  }

  if (matchedProp && actorKo) {
    return {
      actorKo,
      propEn: matchedProp.en,
      propKo: matchedProp.koLabel,
      bindingDirective: [
        `STRICT ACTOR-PROP OWNERSHIP LOCK:`,
        `${actorKo} (from Character Registry) is the SOLE holder of ${matchedProp.en}.`,
        `Every other character in the frame has completely empty, unarmed hands.`,
      ].join(' '),
    };
  }

  if (matchedProp && characterRoster) {
    return {
      propEn: matchedProp.en,
      propKo: matchedProp.koLabel,
      bindingDirective: `STRICT PROP LOCK: Exactly ONE character holds ${matchedProp.en} strictly matching the Korean scene beat; all other characters remain visibly unarmed with empty hands.`,
    };
  }

  return { bindingDirective: '' };
}

/**
 * 컷 인덱스, 슬롯 인덱스, 재생성 논스 기반 카메라·구도 완전 디커플링 매트릭스
 * (특히 5열 구도 고착 및 재생성 유사도 과다 원천 차단)
 */
const CAMERA_FRAMING_MATRIX: string[][] = [
  [
    'Wide 24mm establishing shot from an off-center diagonal angle, deep environmental perspective and rich atmosphere',
    'Medium-wide 35mm angle from a three-quarter perspective, asymmetric rule-of-thirds framing',
    'Low-horizon 28mm wide shot emphasizing scale, weather, lighting, and location atmosphere',
    'High-corner 28mm wide observational angle capturing full scene geography and depth',
  ],
  [
    'Medium 50mm shot focused cleanly on the exact subject or detail described in the beat, shallow depth of field',
    'Close-up 75mm angle tilted 45 degrees off-axis, sharp focus on key texture, light reflection, or expression',
    'Low-angle 50mm shot isolating the primary focal subject with dramatic environmental depth',
    'Tight 85mm detail framing capturing immediate tension and motion from the beat',
  ],
  [
    'Dramatic low-angle 35mm reverse perspective with strong contrast and atmospheric rim lighting',
    'Tight 65mm dynamic Dutch-angle shot emphasizing the climax or transition of the scene',
    'Three-quarter 40mm establishing payoff shot revealing the wider surroundings and mood',
    'High-angle 35mm downward angle framing the full scene layout and atmosphere',
  ],
];

const SCENERY_ONLY_CAMERA_POOL: string[] = [
  'Extreme low-angle macro ground-level close-up looking straight down at wet black asphalt pavement, neon-lit rain puddles, and dark iron storm drain grate',
  'Tight close-up detail shot angled downward at rain-soaked street surface, swirling rainwater into a storm drain, and colorful neon reflections',
  'Still-life macro object close-up focusing exclusively on surface textures, raindrops, and dramatic lighting reflections',
];

const REGEN_VARIATION_DIRECTIVES: string[] = [
  'COMPLETELY REDESIGN COMPOSITION: shoot from the OPPOSITE 180-degree reverse camera angle with dramatic low-angle worm-eye perspective, totally new pose, background depth, and silhouette blocking',
  'COMPLETELY REDESIGN COMPOSITION: shoot from a high overhead 45-degree bird-eye crane angle showing surrounding environment geometry, far different framing distance and actor placement',
  'COMPLETELY REDESIGN COMPOSITION: shoot an intimate tight close-up or over-the-shoulder side profile shifted 90 degrees off-axis, strong foreground depth framing and fresh lighting angle',
  'COMPLETELY REDESIGN COMPOSITION: shoot a dynamic wide diagonal establishing angle with tilted horizon tension, dramatic foreground prop/architecture framing and completely different focal point',
];

function getSlotCameraDirective(
  cutIndex: number,
  slotIndex: number,
  beatText: string,
  variationIndex: number,
  isPhotoStyle = false,
  hasCharacters = true,
): string {
  const safeSlot = Math.max(0, Math.min(2, slotIndex));
  const pool = hasCharacters ? CAMERA_FRAMING_MATRIX[safeSlot] : SCENERY_ONLY_CAMERA_POOL;
  const idx =
    Math.abs(cutIndex * 3 + safeSlot * 5 + variationIndex * 7) % pool.length;
  const maskedBeat = maskNonWeaponKoreanWords(beatText);
  const mentionsObjectOnly =
    /(단검|식칼|칼날|촛불|불꽃|부적|금고|문|자물쇠|잔|샴페인|시계|손|핏자국|구멍|궤짝|권총|비비탄|구두|빗물|하수구|파편)/.test(
      maskedBeat,
    );

  const singleFrameCue = isPhotoStyle
    ? 'Single continuous full-bleed 16:9 widescreen cinema frame filling the entire canvas edge-to-edge.'
    : 'Single continuous full-bleed 16:9 widescreen illustrated digital artwork filling the entire canvas edge-to-edge.';

  if (mentionsObjectOnly && (safeSlot === 1 || !hasCharacters)) {
    return `${singleFrameCue} CAMERA: Tight close-up detail shot focusing directly on the physical object, texture, and atmosphere described.`;
  }

  const extraVar =
    variationIndex > 0
      ? ` ${REGEN_VARIATION_DIRECTIVES[(variationIndex - 1 + cutIndex) % REGEN_VARIATION_DIRECTIVES.length]}.`
      : '';

  return `${singleFrameCue} CAMERA: ${pool[idx]}.${extraVar}`;
}

function computeDecoupledSeed(input: {
  cutIndex: number;
  slotIndex: number;
  tier: Tier;
  explicitSeed?: number;
  regenNonce: number;
  hasPrevHash: boolean;
}): number {
  const tierPrime =
    input.tier === 'PRO' ? 31337 : input.tier === 'ULTRA' ? 91999 : 7919;
  const cutMix = (input.cutIndex * 2654435761) >>> 0;
  const slotMix = ((input.slotIndex + 1) * 104729) >>> 0;
  const nonceEntropy =
    input.regenNonce > 0
      ? ((input.regenNonce * 15485863) ^ (Date.now() & 0xffff)) >>> 0
      : input.hasPrevHash
        ? (Date.now() ^ (Math.floor(Math.random() * 1_000_000) * 997)) >>> 0
        : 0;

  const base =
    input.explicitSeed && input.regenNonce === 0 && !input.hasPrevHash
      ? input.explicitSeed
      : (cutMix ^ slotMix ^ tierPrime) >>> 0;

  const mixed = ((base + nonceEntropy + tierPrime * (input.slotIndex + 1)) % 2147483000) + 1;
  return Math.max(1, Math.floor(mixed));
}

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
    '- visualPrompt는 영문으로, 해당 컷에 실제 등장하는 인물 수(1명 단독, 2명 대면, 또는 사물 클로즈업)와 행위자·소품 소유권(누가 무엇을 들고 있는지), 배경·행동을 구체적으로 적으세요.',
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
          systemInstruction: {
            parts: [
              {
                text: 'You are a senior Korean webtoon director. Output strict valid JSON only without markdown fences.',
              },
            ],
          },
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
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
        };
        for (const p of chunk.candidates?.[0]?.content?.parts || []) {
          if (typeof p.text === 'string' && p.thought !== true) {
            assembled += p.text;
          }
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
    '- visualPrompt는 영문으로, 해당 컷에 필요한 인물 수(단독 샷, 2인 대치, 또는 사물 인서트)와 행위자·소품 소유권(누가 무엇을 들고 있는지), 배경·행동을 적으세요.',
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
                content:
                  'You are a senior Korean webtoon director. Output strict valid JSON only without markdown fences.',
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
    if (
      lastStatus !== 404 &&
      lastStatus !== 400 &&
      lastStatus !== 429 &&
      lastStatus < 500
    ) {
      break;
    }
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
  if (!apiKey) {
    return { characters: [], source: 'empty', reason: 'GROQ_API_KEY_MISSING' };
  }
  if (!chapterContent.trim()) {
    return { characters: [], source: 'empty', reason: 'EMPTY_CONTENT' };
  }

  const prompt = [
    `작품명: ${projectTitle}`,
    `장 제목: ${chapterTitle}`,
    `장 원문: ${chapterContent.slice(0, 4200)}`,
    '위 원문에 실제로 등장하는 주요 인물을 최대 4명까지 추출해 JSON으로만 출력하세요.',
    'identityPrompt에는 최소 12단어 이상의 구체적 불변 외형(성별·국적·나이대·체형·머리색과 헤어스타일·눈매·얼굴 특징)을 반드시 영문으로 적고("male" 한 단어 금지), chapterWardrobe에는 의상만 적되 1회성 소품(은쟁반 등)은 넣지 마세요.',
    '출력 형식: {"characters":[{"name":"동식","role":"주인공(아버지)","identityPrompt":"...","chapterWardrobe":"..."}]}',
  ].join('\n');

  const models = [
    'openai/gpt-oss-120b',
    'qwen/qwen3-32b',
    'llama-3.1-8b-instant',
    'qwen/qwen3.8-27b',
  ];
  for (const model of models) {
    try {
      const res = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(12000),
          body: JSON.stringify({
            model,
            temperature: 0.1,
            max_tokens: 1800,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content:
                  'You are a Korean webtoon character bible extractor. Output valid JSON only.',
              },
              { role: 'user', content: prompt },
            ],
          }),
        },
      );
      if (!res.ok) continue;
      const data = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const raw = String(data?.choices?.[0]?.message?.content || '')
        .replace(/<think>[\s\S]*?<\/think>/g, '')
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw) as {
        characters?: Array<Record<string, unknown>>;
      };
      if (!Array.isArray(parsed.characters) || parsed.characters.length === 0) {
        continue;
      }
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

const BEAT_SCENE_LEXICON: Array<{ keys: string[]; en: string }> = [
  { keys: ['장대비', '폭우', '비 내리는', '비가 쏟아', '빗속'], en: 'heavy pouring rainstorm' },
  { keys: ['빗물', '물웅덩이', '고인 빗물', '젖은'], en: 'rain-drenched wet asphalt puddles reflecting city lights' },
  { keys: ['하수구', '배수구'], en: 'dark street storm drain gutter with rushing rainwater' },
  { keys: ['도심의 밤', '한밤', '밤거리', '밤바다', '밤'], en: 'dark midnight urban night atmosphere' },
  { keys: ['검붉은', '붉고 푸른', '네온사인', '네온', '간판'], en: 'glowing crimson red and electric blue neon signs reflected on wet surfaces' },
  { keys: ['도심 한복판', '도로 위', '거리', '골목'], en: 'dense Seoul downtown city street' },
  { keys: ['회원제 클럽', '나이트클럽', '클럽'], en: 'exclusive luxury VIP private club exterior with dark marble entrance and subtle gold signage' },
  { keys: ['고급 레스토랑', '레스토랑'], en: 'upscale luxury fine-dining restaurant entrance' },
  { keys: ['문지기', '경비원', '가드', '보디가드'], en: 'formal bouncer guard standing by the entrance in a sharp black tuxedo suit and earpiece' },
  { keys: ['구두', '신발', '보도블록'], en: 'close-up of wet polished leather dress shoes stepping onto rain-soaked sidewalk pavement' },
  { keys: ['유리 파편', '파편', '깨진 유리'], en: 'flying shattered glass shards bursting through the air' },
  { keys: ['붉은 실선', '피가', '피빛', '상처', '뺨', '선혈'], en: 'dramatic crimson neon shadow and tense grimace across the face' },
  { keys: ['관통', '경동맥', '목덜미', '넥타이핀', '부러졌'], en: 'tense close-quarters collar grab confrontation in dramatic shadow, gripping a silver tie pin' },
  { keys: ['복부', '무릎', '꽂아', '신음'], en: 'dynamic cinematic martial arts grapple confrontation between two suited men in moody lighting' },
  { keys: ['떠밀', '사정없이', '물러서'], en: 'dramatic push-back confrontation stance in dark hallway lighting' },
  { keys: ['정장', '수트', '양복'], en: 'tailored dark business suit and tie' },
  { keys: ['드레스', '원피스'], en: 'fitted elegant dress' },
  { keys: ['계단'], en: 'grand dimly lit luxury marble staircase with people ascending and descending' },
  { keys: ['찔러', '파고들', '종이 모서리', '봉투'], en: 'one man forcefully shoving a stiff paper envelope against the other mans suit chest' },
  { keys: ['짓눌', '손끝', '흉골'], en: 'tight dramatic shot of a hand pressing hard into a suited chest in confrontation' },
  { keys: ['마주한', '마주'], en: 'two distinct people standing face to face in tense close proximity, eye-to-eye confrontation' },
  { keys: ['고개를 드는', '미소'], en: 'sudden tense facial reaction as a forced polite smile cracks under pressure' },
  { keys: ['복도'], en: 'long dimly lit corridor' },
  { keys: ['차 안', '자동차', '리무진', '차량'], en: 'interior of a dark luxury sedan' },
];

function translateKoreanSceneFallback(koText: string): string {
  const compact = String(koText || '').replace(/ /g, '');
  const hits = BEAT_SCENE_LEXICON.filter((e) => e.keys.some((k) => compact.includes(k.replace(/ /g, '')))).map((e) => e.en);
  return Array.from(new Set(hits)).join(', ');
}

function translateCharacterRosterToEnglish(roster: string): string {
  if (!roster.trim()) return '';
  const entries = roster.split(';').map((s) => s.trim()).filter(Boolean);
  const translated = entries.map((entry) => {
    const spec = buildDeterministicCharSpec('character', entry, entry, entry, '');
    const cleanAscii = stripKoreanAndClean(entry);
    return [spec.identityEn, spec.wardrobeEn !== 'practical everyday clothing' ? `wearing ${spec.wardrobeEn}` : '', cleanAscii].filter(Boolean).join(', ');
  });
  return translated.filter(Boolean).join(' ; ');
}

async function compileEnglishVisualPromptWithGroq(
  input: {
    rawPrompt: string;
    beatText: string;
    dialogue?: string;
    actionDesc: string;
    expressionDesc: string;
    cameraAngle: string;
    sfx?: string;
    bgmMood?: string;
    styleAnchor?: string;
    sceneContext: string;
    cutIndex: number;
    slotIndex: number;
    variationIndex: number;
    characterRoster?: string;
    actorPropBinding: ActorPropBinding;
  },
  budget: SubrequestBudget,
): Promise<{ prompt: string; compiler: 'groq' | 'offline_fallback' }> {
  const groqKey = getGroqApiKey();
  const isPhotoStyle = /35mm|cinema|film|movie|real|photo/i.test(String(input.styleAnchor || ''));
  const hasCharacters = Boolean(input.characterRoster && input.characterRoster.trim());
  const slotCameraRule = getSlotCameraDirective(
    input.cutIndex,
    input.slotIndex,
    `${input.beatText} ${input.actionDesc}`,
    input.variationIndex,
    isPhotoStyle,
    hasCharacters,
  );
  const safeAction = input.actionDesc.includes('현장 행동') ? '' : input.actionDesc;
  const sceneEnFallback = translateKoreanSceneFallback(`${input.beatText} ${safeAction}`);
  const rosterEnFallback = translateCharacterRosterToEnglish(input.characterRoster || '');
  const combined = `${input.beatText} ${input.dialogue || ''} ${safeAction} ${input.expressionDesc} ${input.cameraAngle} ${input.rawPrompt}`;
  if (!groqKey || !/[가-힣]/.test(combined) || !budget.canConsume(1)) {
    const cleanRaw = sanitizeVisualPromptTokens(input.rawPrompt);
    return {
      prompt: sanitizeVisualPromptTokens(
        `${slotCameraRule} ${sceneEnFallback || cleanRaw || 'dramatic Korean narrative scene'} ${rosterEnFallback ? `Characters: ${rosterEnFallback}.` : ''} ${input.actorPropBinding.bindingDirective}`,
      ),
      compiler: 'offline_fallback',
    };
  }

  const sys = [
    'You are a senior film/webtoon storyboard director writing ONE dynamic mid-action visual prompt for BFL FLUX.',
    'Put the EXACT PHYSICAL ACTION, HAND GESTURE, INTERACTION, AND EMOTIONAL STORY MOMENT IN THE VERY FIRST SENTENCE (never generate a static standing pose looking at the camera lens).',
    'When two characters interact, explicitly assign contrasting ages/roles from ACTIVE CHARACTERS so they NEVER look like clones or twins.',
    'SAFETY RULE: Keep all action strictly PG-13 cinematic choreography (use grappling, collar grabbing, tense standoff, and crimson shadow lighting; never write blood, gore, artery, piercing, stabbing, wounds, or graphic harm).',
    'Faithfully follow the requested visual STYLE MODE (when it is webtoon, manhwa, oil painting, watercolor, or anime, describe stylized drawn/painted art and never mention camera lenses, film grain, or photography). Follow the KOREAN BEAT caption and ALL 6 direction fields.',
    'Convert the beat into ONE vivid literal English scene description (55 to 95 words).',
    'CRITICAL CHARACTER COUNT RULE: Only include characters explicitly mentioned in the beat. If the beat describes scenery, weather, city streets, buildings, neon lights, rain, puddles, drains, or objects, describe a completely uninhabited empty setting focusing 100 percent on environment, weather, lighting, and objects without describing any people.',
    'CRITICAL NO-HALLUCINATED-WEAPON RULE: Never draw knives, guns, or weapons unless explicitly present in the Korean beat caption itself. Do not invent weapons for dramatic tension.',
    'CRITICAL BACKGROUND RULE: Always describe a rich, full-bleed environmental background matching the exact time of day, weather, and mood (never white or empty studio paper background). Never write split screen, collage, diptych, grid, panel, or comic borders.',
    'CRITICAL REGEN RULE: When Variation is greater than 0, invent a dramatically DIFFERENT camera viewpoint, distance, elevation, and staging from the previous angle while keeping the story beat accurate.',
    'Output ONLY plain English descriptive sentences. Zero Korean, zero quotes, zero markdown.',
  ].join(' ');

  const usr = [
    `VISUAL STYLE MODE (MANDATORY): ${input.styleAnchor || 'Korean noir webtoon illustration'}`,
    `Chapter Context: ${input.sceneContext || 'Korean dramatic scene'}`,
    `Cut #${input.cutIndex}, Beat ${input.slotIndex + 1}/3, Regeneration Variation #${input.variationIndex}`,
    slotCameraRule,
    `6-Axis Direction -> Dialogue: ${input.dialogue || '-'} | Action: ${safeAction || '-'} | Expression: ${input.expressionDesc || '-'} | Camera: ${input.cameraAngle || '-'} | SFX: ${input.sfx || '-'} | BGM Mood: ${input.bgmMood || '-'}`,
    sceneEnFallback ? `MANDATORY SCENE ELEMENTS (DO NOT IGNORE): ${sceneEnFallback}` : '',
    input.actorPropBinding.bindingDirective
      ? `MANDATORY ACTOR-PROP BINDING: ${input.actorPropBinding.bindingDirective}`
      : '',
    `EXACT KOREAN BEAT TO DEPICT: ${input.beatText || input.rawPrompt}`,
    input.characterRoster
      ? `ACTIVE CHARACTERS FOR THIS BEAT ONLY (Korean cast, exact ages, hair, outfits): ${input.characterRoster}`
      : 'SCENE TYPE: UNINHABITED EMPTY ENVIRONMENT OR OBJECT DETAIL (focus exclusively on scenery, weather, architecture, lighting, and physical objects).',
  ]
    .filter(Boolean)
    .join(' | ');

  const models = ['llama-3.1-8b-instant', 'openai/gpt-oss-120b'];
  for (const model of models) {
    if (!budget.canConsume(1)) break;
    try {
      budget.consume(`groq_compile_${model}`);
      const res = await fetch(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${groqKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8500),
          body: JSON.stringify({
            model,
            temperature: input.variationIndex > 0 ? 0.65 : 0.25,
            max_tokens: 340,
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
      const contentRaw = String(data?.choices?.[0]?.message?.content || '');
      const thinkEnd = contentRaw.indexOf('</think>');
      const afterThink = thinkEnd >= 0 ? contentRaw.slice(thinkEnd + 8) : contentRaw;
      const out = sanitizeVisualPromptTokens(
        afterThink.split('"').join(' ').split("'").join(' ').split('`').join(' '),
      );
      if (out.length >= 25) {
        return { prompt: sanitizeModerationForBfl(`${slotCameraRule} ${out}`), compiler: 'groq' };
      }
    } catch {
      // try next model
    }
  }

  return {
    prompt: sanitizeModerationForBfl(
      sanitizeVisualPromptTokens(
        `${slotCameraRule} ${sceneEnFallback || input.rawPrompt || 'dramatic Korean narrative scene'} ${rosterEnFallback ? `Characters: ${rosterEnFallback}.` : ''} ${input.actorPropBinding.bindingDirective}`,
      ),
    ),
    compiler: 'offline_fallback',
  };
}

interface BflGenerationResult {
  imageUrl: string;
  requestedTier: Tier;
  effectiveTier: Tier;
  endpointUsed: string;
  fallbackApplied: boolean;
  pollCount: number;
}

function resolveEndpointForTier(tier: Tier): string {
  if (tier === 'FLASH') return getBflFlashEndpoint();
  return BFL_ENDPOINTS[tier];
}

function buildBflPayload(input: {
  tier: Tier;
  endpoint: string;
  prompt: string;
  isLandscapeSlot: boolean;
  size: { width: number; height: number };
  rawRefB64: string;
  safeSeed?: number;
  refStrengthMode: 'normal' | 'relaxed' | 'none';
}): Record<string, unknown> {
  const {
    tier,
    endpoint,
    prompt,
    isLandscapeSlot,
    size,
    rawRefB64,
    safeSeed,
    refStrengthMode,
  } = input;
  const aspectRatio = isLandscapeSlot ? '16:9' : '9:16';
  const useRef = Boolean(rawRefB64) && refStrengthMode !== 'none';

  // ULTRA (flux-pro-1.1-ultra): image_prompt + image_prompt_strength로 화풍/캐릭터 잠금 유지
  if (tier === 'ULTRA' || endpoint.includes('ultra')) {
    return {
      prompt,
      aspect_ratio: aspectRatio,
      safety_tolerance: 2,
      output_format: 'jpeg',
      ...(safeSeed ? { seed: safeSeed } : {}),
      ...(useRef
        ? {
            image_prompt: rawRefB64,
            image_prompt_strength: refStrengthMode === 'relaxed' ? 0.24 : 0.34,
          }
        : {}),
    };
  }

  // PRO (flux-kontext-pro) 또는 aspect_ratio 지원 커스텀 FLASH
  if (endpoint.includes('kontext') || (tier === 'FLASH' && endpoint !== BFL_ENDPOINTS.FLASH)) {
    return {
      prompt,
      aspect_ratio: aspectRatio,
      safety_tolerance: 2,
      output_format: 'jpeg',
      ...(safeSeed ? { seed: safeSeed } : {}),
      ...(useRef ? { input_image: rawRefB64 } : {}),
    };
  }

  // Legacy flux-pro-1.1 (width/height + image_prompt)
  if (endpoint === BFL_PRO_LEGACY_ENDPOINT) {
    return {
      prompt,
      width: size.width,
      height: size.height,
      safety_tolerance: 2,
      output_format: 'jpeg',
      ...(safeSeed ? { seed: safeSeed } : {}),
      ...(useRef ? { image_prompt: rawRefB64 } : {}),
    };
  }

  // 기본 FLASH (flux-2-klein-4b)
  return {
    prompt,
    width: size.width,
    height: size.height,
    safety_tolerance: 2,
    output_format: 'jpeg',
    ...(safeSeed ? { seed: safeSeed } : {}),
    ...(useRef ? { input_image: rawRefB64 } : {}),
  };
}

async function generateCutImageWithBfl(
  tier: Tier,
  resolution: ImageResolution,
  prompt: string,
  budget: SubrequestBudget,
  options: {
    imageStyleId?: string;
    referenceImageBase64?: string;
    seed?: number;
    forceFreshStaging?: boolean;
    isCharacterSheet?: boolean;
    moderationRetried?: boolean;
  } = {},
): Promise<BflGenerationResult> {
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

  const profile = getStyleProfile(options.imageStyleId);
  const strippedCore = sanitizeVisualPromptTokens(prompt);
  const isPhotoStyle = /35mm|cinema|film|movie|real|photo/i.test(String(options.imageStyleId ?? ''));
  const mediumWord = isPhotoStyle ? 'film frame' : 'illustration artwork';
  const verticalWord = isPhotoStyle ? 'photograph' : 'illustration artwork';
  const frameCue = isLandscapeSlot
    ? `Single continuous horizontal 16:9 widescreen ${mediumWord} filling the canvas edge-to-edge, clean composition framed inside safe margins`
    : `Single continuous vertical full-bleed ${verticalWord} filling the canvas edge-to-edge`;

  const stagingCue = options.forceFreshStaging
    ? 'Preserve only character facial identity and wardrobe from the reference; compose a completely new camera angle, fresh posture, and distinct spatial staging.'
    : '';

  // 스타일 앵커를 최상단과 하단에 이중 잠금하여 FLASH→PRO→ULTRA 전환 시 화풍 드리프트 차단
  const cleanPrompt = [
    `${profile.anchor}.`,
    stagingCue,
    `${strippedCore}.`,
    `Lighting: ${profile.lighting}.`,
    `Visual medium lock: ${profile.tokens}.`,
    `${frameCue}, clean pure image surface completely devoid of written text or captions.`,
  ]
    .filter(Boolean)
    .join(' ');

  const rawRefB64 = String(options.referenceImageBase64 || '')
    .replace(/^data:image\/[^;]+;base64,/, '')
    .trim();

  const safeSeed =
    typeof options.seed === 'number' && Number.isFinite(options.seed) && options.seed > 0
      ? Math.floor(options.seed)
      : undefined;

  const fallbackTiers = TIER_FALLBACK_CHAIN[tier] || [tier];
  let submitJson: {
    id?: string;
    polling_url?: string;
    result?: { sample?: string };
  } | null = null;
  let effectiveTier: Tier = tier;
  let endpointUsed = resolveEndpointForTier(tier);
  let lastErrMsg = '';

  // 티어 폴백 체인 순회 (FLASH 실패 시 PRO → ULTRA로 스타일·레퍼런스 유지하며 자동 전환)
  tierLoop: for (const candidateTier of fallbackTiers) {
    if (!budget.canConsume(2)) break;

    const endpointsToTry =
      candidateTier === 'PRO'
        ? options.isCharacterSheet && rawRefB64
          ? [resolveEndpointForTier('PRO'), BFL_PRO_LEGACY_ENDPOINT]
          : [BFL_PRO_LEGACY_ENDPOINT, resolveEndpointForTier('PRO')]
        : [resolveEndpointForTier(candidateTier)];

    for (const endpoint of endpointsToTry) {
      // 400/422 시 레퍼런스를 즉시 삭제하지 않고, 먼저 'normal' → 'relaxed'(호환 키/강도 완화) 시도 후에만 폴백
      const refModes: Array<'normal' | 'relaxed' | 'none'> = rawRefB64
        ? ['normal', 'relaxed']
        : ['none'];

      for (const refMode of refModes) {
        if (!budget.canConsume(2)) break tierLoop;

        const payload = buildBflPayload({
          tier: candidateTier,
          endpoint,
          prompt: cleanPrompt,
          isLandscapeSlot,
          size,
          rawRefB64,
          safeSeed,
          refStrengthMode: refMode,
        });

        try {
          budget.consume(`bfl_submit_${candidateTier}`);
          const submitRes = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'x-key': apiKey,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(15000),
            body: JSON.stringify(payload),
          });

          if (submitRes.ok) {
            submitJson = (await submitRes.json()) as {
              id?: string;
              polling_url?: string;
              result?: { sample?: string };
            };
            effectiveTier = candidateTier;
            endpointUsed = endpoint;
            break tierLoop;
          }

          const errText = (await submitRes.text().catch(() => '')).slice(0, 180);
          lastErrMsg = `${candidateTier}(${submitRes.status}): ${errText}`;

          // 400/422: relaxed 모드로 1회 완화 후에도 실패하면 다음 엔드포인트/티어로 이동 (스타일 토큰은 항상 유지)
          if (submitRes.status === 400 || submitRes.status === 422) {
            continue;
          }
          // 402/404/429/5xx: 현재 엔드포인트 중단하고 다음 폴백 엔드포인트/티어로 즉시 전환
          break;
        } catch (err) {
          lastErrMsg = `${candidateTier}(FETCH_ERR): ${err instanceof Error ? err.message : 'unknown'}`;
          break;
        }
      }
    }
  }

  if (!submitJson) {
    throw new Error(
      `BFL 이미지 요청 실패 (${tier} 폴백 체인 소진): ${lastErrMsg || '알 수 없는 오류'}`,
    );
  }

  if (submitJson.result?.sample) {
    return {
      imageUrl: submitJson.result.sample,
      requestedTier: tier,
      effectiveTier,
      endpointUsed,
      fallbackApplied: effectiveTier !== tier,
      pollCount: 0,
    };
  }

  const pollingUrl = submitJson.polling_url;
  if (!pollingUrl) {
    throw new Error('BFL 응답에 polling_url이 없습니다.');
  }

  // Edge 서브요청 한도 방어: 점진적 백오프 + 최대 폴링 횟수 상한 명시
  const MAX_POLL_ATTEMPTS = Math.min(14, Math.max(1, budget.getRemaining() - 1));
  const startedAt = Date.now();
  const deadline = startedAt + 42000;
  let lastStatus = 'Pending';
  let pollCount = 0;

  while (pollCount < MAX_POLL_ATTEMPTS && Date.now() < deadline) {
    if (!budget.canConsume(1)) break;

    const waitMs =
      pollCount < 3 ? 2000 : pollCount < 8 ? 2600 : 3200;
    await new Promise((r) => setTimeout(r, waitMs));

    pollCount += 1;
    budget.consume(`bfl_poll_${pollCount}`);

    const pollRes = await fetch(pollingUrl, {
      headers: { 'x-key': apiKey },
      signal: AbortSignal.timeout(10000),
    });

    if (!pollRes.ok) {
      lastStatus = `HTTP_${pollRes.status}`;
      if (pollRes.status === 429) {
        await new Promise((r) => setTimeout(r, 1500));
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
      return {
        imageUrl: pollJson.result.sample,
        requestedTier: tier,
        effectiveTier,
        endpointUsed,
        fallbackApplied: effectiveTier !== tier,
        pollCount,
      };
    }
    if (
      pollJson.status === 'Error' ||
      pollJson.status === 'Failed' ||
      pollJson.status === 'Moderated' ||
      pollJson.status === 'Request Moderated' ||
      pollJson.error
    ) {
      const isModerated =
        pollJson.status === 'Moderated' ||
        pollJson.status === 'Request Moderated';
      if (isModerated && !options.moderationRetried && budget.canConsume(8)) {
        const saferBase = sanitizeModerationForBfl(strippedCore);
        const saferPrompt = isLandscapeSlot ? `[LANDSCAPE_16_9] ${saferBase}` : saferBase;
        return await generateCutImageWithBfl(tier, resolution, saferPrompt, budget, {
          ...options,
          moderationRetried: true,
          forceFreshStaging: true,
        });
      }
      throw new Error(
        isModerated
          ? `MODERATED_BLOCKED:${effectiveTier}:${pollJson.error || '모더레이션 차단'}`
          : `BFL 생성 실패 (${effectiveTier}/${pollJson.status || 'ERROR'}): ${pollJson.error || '알 수 없는 오류'}`,
      );
    }
  }

  const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
  throw new Error(
    `BFL 대기 시간/폴링 상한 초과 (${effectiveTier}, ${elapsedSec}s, polls=${pollCount}/${MAX_POLL_ATTEMPTS}, last=${lastStatus})`,
  );
}

async function sha256Hex(data: ArrayBuffer | Uint8Array | string): Promise<string> {
  const bytes =
    typeof data === 'string'
      ? new TextEncoder().encode(data)
      : data instanceof Uint8Array
        ? data
        : new Uint8Array(data);
  const buf = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * URL 문자열이 아닌 실제 이미지 콘텐츠 바이트(최대 64KB 샘플) 기반 해시 계산
 * (Edge 버짓이 1회 이상 남았을 때만 수행, 실패 시 안전 폴백)
 */
async function computeImageContentHash(
  imageUrl: string,
  budget: SubrequestBudget,
): Promise<string> {
  if (budget.canConsume(1)) {
    try {
      budget.consume('image_content_hash');
      const res = await fetch(imageUrl, {
        headers: { Range: 'bytes=0-65535' },
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok || res.status === 206) {
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 0) {
          return await sha256Hex(buf);
        }
      }
    } catch {
      // fallback below
    }
  }
  return await sha256Hex(imageUrl);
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
        String(chapterObj.title ?? bodyObj.chapterTitle ?? '제1장').trim() ||
        '제1장';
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
      const budget = new SubrequestBudget(24);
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
      const charRole = String(bodyObj.role ?? '').trim();
      const identityPrompt = String(bodyObj.identityPrompt ?? '').trim();
      const wardrobePrompt = String(bodyObj.wardrobePrompt ?? '').trim();
      const backendPromptLock = String(bodyObj.backendPromptLock ?? '').trim();
      const seedNum = Number(bodyObj.seed);
      const sheetSeed =
        Number.isFinite(seedNum) && seedNum > 0
          ? Math.floor(seedNum)
          : undefined;
      const allowRef = sheetType === 'faceSide' || sheetType === 'bodyBack';
      const refB64 =
        allowRef && typeof bodyObj.referenceImageBase64 === 'string'
          ? bodyObj.referenceImageBase64
          : '';
      const compiledSpec = await compileCharacterSheetSpecWithGroq(
        {
          name: charName,
          role: charRole,
          identityPrompt,
          wardrobePrompt,
          backendPromptLock,
        },
        budget,
      );
      const sheetPrompt = buildCharacterSheetPrompt(
        sheetType,
        charName,
        compiledSpec,
        Boolean(refB64),
      );
      const generated = await generateCutImageWithBfl(
        tier,
        resolution,
        sheetPrompt,
        budget,
        {
          imageStyleId: body.imageStyleId,
          referenceImageBase64: refB64,
          seed: sheetSeed,
          forceFreshStaging: sheetType === 'bodyBack' && Boolean(refB64),
          isCharacterSheet: true,
        },
      );
      return NextResponse.json({
        imageUrl: generated.imageUrl,
        sheetType,
        genderLock: compiledSpec.gender,
        compiledIdentity: compiledSpec.identityEn,
        compiledWardrobe: compiledSpec.wardrobeEn,
        refUsed: Boolean(refB64),
        usedPrompt: sheetPrompt,
        seed: sheetSeed,
        tier: generated.effectiveTier,
        requestedTier: generated.requestedTier,
        fallbackApplied: generated.fallbackApplied,
        endpointUsed: generated.endpointUsed,
        resolution,
        subrequestsUsed: budget.getUsed(),
      });
    }

    if (normalizedAction === 'CUT_IMAGE') {
      const budget = new SubrequestBudget(42);
      const resolution: ImageResolution =
        body.resolution === '360p' ? '360p' : '720p';
      const rawPrompt = String(body.prompt || body.visualPrompt || '').trim();
      const beatText = String(bodyObj.beatText ?? '').trim();
      const dialogueText = String(bodyObj.dialogue ?? '').trim();
      const actionDesc = String(bodyObj.actionDesc ?? '').trim();
      const expressionDesc = String(bodyObj.expressionDesc ?? '').trim();
      const cameraAngle = String(bodyObj.cameraAngle ?? '').trim();
      const sfxText = String(bodyObj.sfx ?? '').trim();
      const bgmMoodText = String(bodyObj.bgmMood ?? '').trim();
      const sceneContext = String(
        bodyObj.sceneContext ?? bodyObj.chapterTitle ?? '',
      ).trim();
      const cutIndex = Math.max(1, Number(bodyObj.cutIndex ?? 1) || 1);
      const slotIndex = Math.max(0, Math.min(2, Number(bodyObj.slotIndex ?? 0) || 0));
      const characterRoster = String(bodyObj.characterRoster ?? '').trim();
      const cutSeedRaw = Number(bodyObj.seed);
      const cutSeed =
        Number.isFinite(cutSeedRaw) && cutSeedRaw > 0
          ? Math.floor(cutSeedRaw)
          : undefined;
      const prevImageHash = String(bodyObj.prevImageHash ?? '').trim();
      const regenNonceRaw = Number(
        bodyObj.regenNonce ?? bodyObj.regenCount ?? bodyObj.attempt ?? 0,
      );
      const regenNonce =
        Number.isFinite(regenNonceRaw) && regenNonceRaw > 0
          ? Math.floor(regenNonceRaw)
          : prevImageHash
            ? (Date.now() % 997) + 1
            : 0;
      const variationIndex = regenNonce > 0 ? (regenNonce % 4) + 1 : 0;

      const referenceImageBase64 = '';

      if (!rawPrompt && !beatText) {
        return NextResponse.json(
          { error: '프롬프트가 비어 있습니다.' },
          { status: 400 },
        );
      }

      const styleProfile = getStyleProfile(body.imageStyleId);

      // 1) 화자/행위자-소품 주체 바인딩 구조화
      const actorPropBinding = extractActorPropBindings(
        beatText,
        actionDesc,
        characterRoster,
      );

      // 2) 영문 연출 프롬프트 컴파일 (화풍·6대연출안·오프라인 한영 백업 포함)
      const compiled = await compileEnglishVisualPromptWithGroq(
        {
          rawPrompt,
          beatText,
          dialogue: dialogueText,
          actionDesc,
          expressionDesc,
          cameraAngle,
          sfx: sfxText,
          bgmMood: bgmMoodText,
          styleAnchor: styleProfile.anchor,
          sceneContext,
          cutIndex,
          slotIndex,
          variationIndex,
          characterRoster,
          actorPropBinding,
        },
        budget,
      );

      const englishRoster = translateCharacterRosterToEnglish(characterRoster);
      const actionLeadPrompt = compiled.prompt;
      const rosterAnchor = englishRoster
        ? `DISTINCT CHARACTERS (never clone faces, preserve exact contrasting ages and outfits): ${englishRoster}. `
        : 'STILL-LIFE MACRO OBJECT DETAIL SHOT (close-up surface texture, raindrops, puddles, reflections, and physical objects only). ';
      const propAnchor = actorPropBinding.bindingDirective
        ? `${actorPropBinding.bindingDirective} `
        : '';
      const candidCue = englishRoster ? 'Candid mid-action narrative moment, natural off-guard body language, never posing for a portrait. ' : '';
      const lockedPrompt = `${propAnchor}${candidCue}${actionLeadPrompt} ${rosterAnchor}`;

      // 3) 컷·슬롯·재생성 논스 기반 시드 디커플링
      let activeSeed = computeDecoupledSeed({
        cutIndex,
        slotIndex,
        tier,
        explicitSeed: cutSeed,
        regenNonce,
        hasPrevHash: Boolean(prevImageHash),
      });

      const forceFreshStaging = slotIndex > 0 || regenNonce > 0 || Boolean(prevImageHash);

      let generated = await generateCutImageWithBfl(
        tier,
        resolution,
        `[LANDSCAPE_16_9] ${lockedPrompt}`,
        budget,
        {
          imageStyleId: body.imageStyleId,
          referenceImageBase64,
          seed: activeSeed,
          forceFreshStaging,
          isCharacterSheet: false,
        },
      );

      let imageHash = prevImageHash ? await computeImageContentHash(generated.imageUrl, budget) : await sha256Hex(generated.imageUrl);

      // 4) 이전 이미지와 해시 충돌 시: 시드 + 프롬프트 구도를 동시 변형해 재시도 (버짓 여유 확인)
      if (prevImageHash && imageHash === prevImageHash && budget.canConsume(6)) {
        const retryVariation = variationIndex + 1;
        const retryDirective =
          REGEN_VARIATION_DIRECTIVES[
            (retryVariation + cutIndex + slotIndex) %
              REGEN_VARIATION_DIRECTIVES.length
          ];
        activeSeed = computeDecoupledSeed({
          cutIndex,
          slotIndex,
          tier: generated.effectiveTier,
          regenNonce: regenNonce + 17,
          hasPrevHash: true,
        });
        generated = await generateCutImageWithBfl(
          generated.effectiveTier,
          resolution,
          `[LANDSCAPE_16_9] ${lockedPrompt}. ${retryDirective}.`,
          budget,
          {
            imageStyleId: body.imageStyleId,
            referenceImageBase64,
            seed: activeSeed,
            forceFreshStaging: true,
          },
        );
        imageHash = await computeImageContentHash(generated.imageUrl, budget);
      }

      return NextResponse.json({
        imageUrl: generated.imageUrl,
        seed: activeSeed,
        imageHash,
        regenNonce,
        usedPrompt: lockedPrompt,
        promptCompiler: compiled.compiler,
        actorPropLock: actorPropBinding.bindingDirective || null,
        tier: generated.effectiveTier,
        requestedTier: generated.requestedTier,
        fallbackApplied: generated.fallbackApplied,
        endpointUsed: generated.endpointUsed,
        resolution,
        subrequestsUsed: budget.getUsed(),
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
    if (message.startsWith('MODERATED_BLOCKED:')) {
      const [, blockedTier, reason] = message.split(':');
      return NextResponse.json(
        {
          error: `BFL 생성 실패 (${blockedTier}/Request Moderated): ${reason || '모더레이션 차단'}`,
          code: 'MODERATION_BLOCKED',
          tier: blockedTier,
          requiresUserConfirmation: true,
          options: [
            { id: 'RETRY_FLASH_SANITIZED', label: '문구 완화 후 FLASH 재시도 (무료)', targetTier: 'FLASH', sanitizePrompt: true },
            { id: 'PROMOTE_PRO', label: 'PRO 티어로 재시도 (엔스 소모 동의)', targetTier: 'PRO', requiresConsent: true },
            { id: 'CANCEL', label: '취소', action: 'CANCEL' },
          ],
        },
        { status: 422 },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
