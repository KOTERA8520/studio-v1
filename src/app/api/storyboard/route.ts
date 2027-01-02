import { NextRequest, NextResponse } from 'next/server';
import { readBindingOrEnv } from '@/lib/ensPoints';
import {
  CHAR_SHEET_ENS_COST,
  FLASH_VISION_CAPTION_MODEL,
  IMAGE_MODEL_ROUTES,
  makeEmptyDna,
  normalizeDnaFields,
  type CharacterDnaFields,
} from '@/lib/storyboardConfig';
import {
  IMAGE_STYLE_OPTIONS,
  type ImageResolution,
  type StoryboardCut,
  type SlotSceneType,
  type SlotShotSize,
  type SlotVisualSpec,
  type StoryboardScenario,
  type SubtitleStyle,
  type Tier,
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

  const originRules: Array<{ keys: string[]; en: string }> = [
    { keys: ['프랑스', 'french', '파리'], en: 'French European' },
    { keys: ['영국', 'british', 'english', '런던'], en: 'British European' },
    { keys: ['독일', 'german'], en: 'German European' },
    { keys: ['이탈리아', 'italian'], en: 'Italian European' },
    { keys: ['스페인', 'spanish'], en: 'Spanish European' },
    { keys: ['러시아', 'russian'], en: 'Russian European' },
    { keys: ['유럽', 'european', '서양', '백인', 'caucasian', 'western'], en: 'European Caucasian' },
    { keys: ['미국', 'american'], en: 'American' },
    { keys: ['일본', 'japanese'], en: 'Japanese' },
    { keys: ['중국', 'chinese'], en: 'Chinese' },
    { keys: ['흑인', 'african'], en: 'Black African-descent' },
    { keys: ['한국', '조선', 'korean'], en: 'Korean' },
  ];
  const matchedOrigin = originRules.find((r) => r.keys.some((k) => compact.includes(k)));
  const traitHints = [
    ['금발', 'blonde', 'blond'].some((k) => compact.includes(k)) ? 'blonde hair' : '',
    ['파란눈', '벽안', 'blueeye', 'blueeyes'].some((k) => compact.includes(k)) ? 'blue eyes' : '',
    ['녹색눈', 'greeneye', 'greeneyes'].some((k) => compact.includes(k)) ? 'green eyes' : '',
    ['갈색머리', 'brownhair'].some((k) => compact.includes(k)) ? 'brown hair' : '',
    ['적갈색', '붉은갈색', '와인색머리', 'auburn', 'reddishbrown', 'redhair'].some((k) => compact.includes(k)) ? 'auburn reddish-brown hair' : '',
    ['갈색눈', 'browneye', 'browneyes'].some((k) => compact.includes(k)) ? 'brown eyes' : '',
    ['헤이즐', 'hazel'].some((k) => compact.includes(k)) ? 'hazel eyes' : '',
  ].filter(Boolean);
  const originEn = [matchedOrigin?.en || '', ...traitHints].filter(Boolean).join(', ');
  const genderNoun = gender === 'FEMALE' ? 'woman' : gender === 'MALE' ? 'man' : 'person';
  const isHeavyBuild = ['비만', '뚱뚱', '배가', '튀어나온배', '나온배', '거구', '덩치', '통통', '살집', '풍채', 'overweight', 'fat', 'heavy', 'belly'].some((k) => compact.includes(k));
  const buildCue = isHeavyBuild
    ? 'heavily overweight stocky build, large prominent round protruding belly, thick waist, broad thick shoulders, fleshy round cheeks'
    : '';
  const hasBeardCue = ['수염', '턱수염', '콧수염', 'beard', 'mustache', 'stubble'].some((k) => compact.includes(k));
  const groomingCue = hasBeardCue ? '' : 'clean-shaven smooth jaw and chin';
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
    buildCue,
    groomingCue,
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
    identityEn: identityParts.join(', ') || `${originEn ? `${originEn} ` : ''}${genderNoun}, consistent proportions`,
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
                'Translate character sheet inputs into precise English visual descriptors for FLUX image models. Output strict JSON only with keys: gender (FEMALE, MALE, or UNKNOWN), identityEn, wardrobeEn, isDressLike (boolean). CRITICAL ETHNICITY/NATIONALITY RULE: NEVER assume a character is Korean or East Asian just because the text is written in Korean! Faithfully preserve French/European/British/American/Caucasian/Japanese/Chinese/Korean/etc. ethnicity, eye color, hair color, and facial structure. Preserve gender, age range, build, hair, and exact garment color/fabric/silhouette. Never output Korean characters.',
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
  styleProfile?: StyleProfile,
): string {
  const safeName = stripKoreanAndClean(name) || 'the character';
  const isPhoto = styleProfile ? styleProfile.isPhoto : true;
  const mediumSheetLabel = isPhoto
    ? 'studio turnaround photograph'
    : `${styleProfile!.anchor}, studio character sheet illustration`;
  const portraitLabel = isPhoto
    ? 'studio portrait photograph'
    : `${styleProfile!.anchor}, studio character portrait illustration`;
  const mediumLock = styleProfile && !isPhoto ? ` STYLE LOCK: ${styleProfile.tokens}.` : '';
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
    return `${genderAnchor}. ${outfitAnchor}. Single continuous ${mediumSheetLabel} of ${safeName}, strict neck-down framing cropped cleanly below the collarbone and shoulders down to the dress hem and shoes (headless neck-down reference, no face visible), torso arms hands legs and footwear centered in neutral standing front pose. Body build and identity: ${idText}.${mediumLock} Plain solid light gray studio background, flat even lighting, clean silhouette.`;
  }
  if (sheetType === 'bodyBack') {
    return `${genderAnchor}. ${outfitAnchor}. ${refCue} Single continuous ${mediumSheetLabel}, full body rear back view of ${safeName}, standing straight facing completely away from the camera, clear back of natural head and hairstyle, shoulders, back tailoring of the exact same outfit down to hemline and shoes. Body build and identity: ${idText}.${mediumLock} Plain solid light gray studio background, even flat studio lighting, completely clean background.`;
  }
  if (sheetType === 'faceFront') {
    return `${genderAnchor}. ${outfitAnchor}. Single continuous ${portraitLabel}, strict front view head and shoulders close-up of ${safeName}, neutral calm expression looking directly at camera, clear eyes, eyebrows, nose, lips, jawline, skin tone, and exact hairstyle. Identity: ${idText}, neckline collar matching ${spec.wardrobeEn}.${mediumLock} Plain solid light gray studio background, even flat studio lighting, symmetrical composition.`;
  }
  return `${genderAnchor}. ${outfitAnchor}. ${refCue} Single continuous ${portraitLabel}, strict 90-degree side profile head and shoulders close-up of ${safeName}, facing right, exact same facial structure, forehead, nose bridge, lips, chin, jawline, ear, and side hairstyle silhouette as the front portrait. Identity: ${idText}, neckline collar matching ${spec.wardrobeEn}.${mediumLock} Plain solid light gray studio background, even flat studio lighting.`;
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
  FLASH: IMAGE_MODEL_ROUTES.FLASH.endpoint,
  PRO: IMAGE_MODEL_ROUTES.PRO.endpoint,
  ULTRA: IMAGE_MODEL_ROUTES.ULTRA.endpoint,
};

const TIER_FALLBACK_CHAIN: Record<Tier, Tier[]> = {
  FLASH: ['FLASH'],
  PRO: ['PRO'],
  ULTRA: ['ULTRA'],
};

interface CloudflareAiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

function getCloudflareAiBinding(req?: NextRequest): CloudflareAiBinding | null {
  if (req) {
    const bound = readBindingOrEnv(req, 'AI');
    if (bound && typeof bound === 'object' && typeof (bound as CloudflareAiBinding).run === 'function') {
      return bound as CloudflareAiBinding;
    }
  }
  try {
    const ctx = (globalThis as Record<PropertyKey, unknown>)[
      Symbol.for('__cloudflare-request-context__')
    ] as { env?: Record<string, unknown> } | undefined;
    const ai = ctx?.env?.AI;
    if (ai && typeof ai === 'object' && typeof (ai as CloudflareAiBinding).run === 'function') {
      return ai as CloudflareAiBinding;
    }
  } catch {
    // ignore
  }
  return null;
}

const CF_NEURON_DAILY_SAFE_LIMIT = 8500;
const CF_NEURON_COST_IMAGE = 200;
const CF_NEURON_COST_TEXT = 250;

interface CfKvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

interface CfD1StatementLike {
  bind(...values: unknown[]): CfD1StatementLike;
  run(): Promise<{ meta?: { changes?: number }; changes?: number }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
}

interface CfD1Like {
  prepare(query: string): CfD1StatementLike;
}

type CfNeuronStore =
  | { mode: 'd1'; db: CfD1Like }
  | { mode: 'kv'; kv: CfKvLike }
  | { mode: 'memory' };

const cfNeuronMemoryMap = new Map<string, number>();
let cfNeuronD1TableReady = false;

function getCfEnvBinding(req: NextRequest | undefined, name: string): unknown {
  if (req) {
    const bound = readBindingOrEnv(req, name);
    if (bound && typeof bound === 'object') return bound;
  }
  try {
    const ctx = (globalThis as Record<PropertyKey, unknown>)[
      Symbol.for('__cloudflare-request-context__')
    ] as { env?: Record<string, unknown> } | undefined;
    const val = ctx?.env?.[name];
    if (val && typeof val === 'object') return val;
  } catch {
    // ignore
  }
  return null;
}

function resolveCfNeuronStore(req?: NextRequest): CfNeuronStore {
  const d1Names = ['DB', 'D1', 'D1_DB', 'ENS_DB', 'STUDIO_DB', 'NSTUDIO_DB', 'CF_DB'];
  for (const name of d1Names) {
    const cand = getCfEnvBinding(req, name);
    if (cand && typeof (cand as CfD1Like).prepare === 'function') {
      return { mode: 'd1', db: cand as CfD1Like };
    }
  }
  const kvNames = ['CF_AI_KV', 'AI_QUOTA_KV', 'QUOTA_KV', 'ENS_KV', 'STUDIO_KV', 'NSTUDIO_KV', 'KV'];
  for (const name of kvNames) {
    const cand = getCfEnvBinding(req, name);
    if (cand && typeof (cand as CfKvLike).get === 'function' && typeof (cand as CfKvLike).put === 'function') {
      return { mode: 'kv', kv: cand as CfKvLike };
    }
  }
  return { mode: 'memory' };
}

function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function isCf4006QuotaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('4006') || msg.includes('daily free allocation') || msg.includes('used up your daily');
}

async function ensureCfNeuronD1Table(db: CfD1Like): Promise<void> {
  if (cfNeuronD1TableReady) return;
  await db
    .prepare(
      'CREATE TABLE IF NOT EXISTS cf_neuron_usage (utc_date TEXT PRIMARY KEY, used_neurons INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL)',
    )
    .run();
  cfNeuronD1TableReady = true;
}

async function getCurrentCfNeurons(store: CfNeuronStore, utcDate: string): Promise<number> {
  if (store.mode === 'd1') {
    await ensureCfNeuronD1Table(store.db);
    const row = await store.db
      .prepare('SELECT used_neurons FROM cf_neuron_usage WHERE utc_date = ?')
      .bind(utcDate)
      .first<{ used_neurons?: number }>();
    return Math.max(0, Math.trunc(Number(row?.used_neurons ?? 0)));
  }
  if (store.mode === 'kv') {
    const raw = await store.kv.get(`cf_ai_neurons:${utcDate}`);
    return Math.max(0, Math.trunc(Number(raw ?? 0) || 0));
  }
  return cfNeuronMemoryMap.get(utcDate) ?? 0;
}

async function reserveCfNeurons(
  req: NextRequest | undefined,
  cost: number,
  label: string,
  utcKeyOverride?: string,
): Promise<{ utcDate: string; cost: number; store: CfNeuronStore }> {
  const store = resolveCfNeuronStore(req);
  const utcDate = utcKeyOverride || getUtcDateKey();
  const nowIso = new Date().toISOString();
  const intCost = Math.max(0, Math.trunc(cost));
  const initialSeed = utcDate === '2027-01-02:acct2_v2' ? 2100 : 0;
  const blockMsg = (cur: number) =>
    `CF_NEURON_LIMIT_REACHED: 오늘(${utcDate} UTC) Cloudflare AI 안전 상한(${CF_NEURON_DAILY_SAFE_LIMIT} Neurons) 초과로 사전 차단했습니다. (현재 ${cur} + 요청 ${label} ${intCost} > ${CF_NEURON_DAILY_SAFE_LIMIT}) 한국시간 오전 9시 초기화 전에는 PRO/ULTRA를 이용해 주세요.`;
  try {
    if (store.mode === 'd1') {
      await ensureCfNeuronD1Table(store.db);
      await store.db
        .prepare(
          'INSERT INTO cf_neuron_usage (utc_date, used_neurons, updated_at) VALUES (?, ?, ?) ON CONFLICT(utc_date) DO NOTHING',
        )
        .bind(utcDate, initialSeed, nowIso)
        .run();
      const upd = await store.db
        .prepare(
          'UPDATE cf_neuron_usage SET used_neurons = used_neurons + ?, updated_at = ? WHERE utc_date = ? AND used_neurons + ? <= ?',
        )
        .bind(intCost, nowIso, utcDate, intCost, CF_NEURON_DAILY_SAFE_LIMIT)
        .run();
      const changed = Number(upd?.meta?.changes ?? upd?.changes ?? 0);
      if (changed <= 0) {
        const cur = await getCurrentCfNeurons(store, utcDate);
        throw new Error(blockMsg(cur));
      }
      return { utcDate, cost: intCost, store };
    }
    if (store.mode === 'kv') {
      const rawKv = await store.kv.get(`cf_ai_neurons:${utcDate}`);
      const cur = rawKv === null ? initialSeed : Math.max(0, Math.trunc(Number(rawKv) || 0));
      if (cur + intCost > CF_NEURON_DAILY_SAFE_LIMIT) {
        throw new Error(blockMsg(cur));
      }
      await store.kv.put(`cf_ai_neurons:${utcDate}`, String(cur + intCost), { expirationTtl: 172800 });
      return { utcDate, cost: intCost, store };
    }
    const cur = cfNeuronMemoryMap.get(utcDate) ?? initialSeed;
    if (cur + intCost > CF_NEURON_DAILY_SAFE_LIMIT) {
      throw new Error(blockMsg(cur));
    }
    cfNeuronMemoryMap.set(utcDate, cur + intCost);
    return { utcDate, cost: intCost, store };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('CF_NEURON_LIMIT_REACHED:')) throw err;
    const cur = cfNeuronMemoryMap.get(utcDate) ?? 0;
    if (cur + intCost > CF_NEURON_DAILY_SAFE_LIMIT) {
      throw new Error(blockMsg(cur));
    }
    cfNeuronMemoryMap.set(utcDate, cur + intCost);
    return { utcDate, cost: intCost, store: { mode: 'memory' } };
  }
}

async function refundCfNeurons(reservation: { utcDate: string; cost: number; store: CfNeuronStore }): Promise<void> {
  const { utcDate, cost, store } = reservation;
  if (cost <= 0) return;
  const nowIso = new Date().toISOString();
  try {
    if (store.mode === 'd1') {
      await ensureCfNeuronD1Table(store.db);
      await store.db
        .prepare(
          'UPDATE cf_neuron_usage SET used_neurons = MAX(0, used_neurons - ?), updated_at = ? WHERE utc_date = ?',
        )
        .bind(cost, nowIso, utcDate)
        .run();
      return;
    }
    if (store.mode === 'kv') {
      const cur = await getCurrentCfNeurons(store, utcDate);
      await store.kv.put(`cf_ai_neurons:${utcDate}`, String(Math.max(0, cur - cost)), { expirationTtl: 172800 });
      return;
    }
  } catch {
    // fall through to memory refund
  }
  const cur = cfNeuronMemoryMap.get(utcDate) ?? 0;
  cfNeuronMemoryMap.set(utcDate, Math.max(0, cur - cost));
}

async function lockCfNeuronsAtDailyLimit(store: CfNeuronStore, utcDate: string): Promise<void> {
  const nowIso = new Date().toISOString();
  cfNeuronMemoryMap.set(utcDate, Math.max(cfNeuronMemoryMap.get(utcDate) ?? 0, CF_NEURON_DAILY_SAFE_LIMIT));
  try {
    if (store.mode === 'd1') {
      await ensureCfNeuronD1Table(store.db);
      await store.db
        .prepare(
          'INSERT INTO cf_neuron_usage (utc_date, used_neurons, updated_at) VALUES (?, ?, ?) ON CONFLICT(utc_date) DO UPDATE SET used_neurons = MAX(used_neurons, excluded.used_neurons), updated_at = excluded.updated_at',
        )
        .bind(utcDate, CF_NEURON_DAILY_SAFE_LIMIT, nowIso)
        .run();
      return;
    }
    if (store.mode === 'kv') {
      const cur = await getCurrentCfNeurons(store, utcDate);
      await store.kv.put(
        `cf_ai_neurons:${utcDate}`,
        String(Math.max(cur, CF_NEURON_DAILY_SAFE_LIMIT)),
        { expirationTtl: 172800 },
      );
    }
  } catch {
    // memory lock already set
  }
}

function getCfFallbackSecret(req: NextRequest | undefined, name: string): string {
  if (req) {
    const bound = readBindingOrEnv(req, name);
    if (typeof bound === 'string' && bound.trim()) return bound.trim();
  }
  try {
    const ctx = (globalThis as Record<PropertyKey, unknown>)[
      Symbol.for('__cloudflare-request-context__')
    ] as { env?: Record<string, unknown> } | undefined;
    const cfVal = ctx?.env?.[name];
    if (typeof cfVal === 'string' && cfVal.trim()) return cfVal.trim();
  } catch {
    // ignore
  }
  const envVal = process.env[name];
  return typeof envVal === 'string' ? envVal.trim() : '';
}

async function runWorkersAiAccount2Rest(
  accountId2: string,
  apiToken2: string,
  model: string,
  inputs: Record<string, unknown>,
  budget: SubrequestBudget,
): Promise<
  | { ok: true; data: { image?: string; response?: string } | Uint8Array }
  | { ok: false; reason: string; is4006: boolean }
> {
  if (!budget.canConsume(1)) {
    return { ok: false, reason: 'SUBREQUEST_BUDGET_EXHAUSTED', is4006: false };
  }
  budget.consume('cf_ai_fallback_account_2');
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId2)}/ai/run/${model}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken2}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify(inputs),
  });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (res.ok && contentType.startsWith('image/')) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { ok: true, data: bytes };
  }
  const text = await res.text().catch(() => '');
  type CfRestEnvelope = {
    success?: boolean;
    result?: { image?: string; response?: string };
    errors?: Array<{ code?: number; message?: string }>;
  };
  let parsed: CfRestEnvelope | null = null;
  try {
    parsed = JSON.parse(text) as CfRestEnvelope;
  } catch {
    parsed = null;
  }
  if (res.ok && parsed && parsed.success !== false && parsed.result) {
    return { ok: true, data: parsed.result };
  }
  const errDetail =
    parsed?.errors?.map((e) => `${e.code ?? ''}:${e.message ?? ''}`).join(', ') ||
    text.slice(0, 180) ||
    `HTTP_${res.status}`;
  return {
    ok: false,
    reason: errDetail,
    is4006: isCf4006QuotaError(errDetail),
  };
}

async function runCfAiWithAccount2Fallback(
  req: NextRequest | undefined,
  ai: CloudflareAiBinding,
  model: string,
  inputs: Record<string, unknown>,
  budget: SubrequestBudget,
  cost: number,
  label: string,
): Promise<unknown> {
  const utcDate = getUtcDateKey();
  let primaryErr: unknown = null;
  let primaryRes: { utcDate: string; cost: number; store: CfNeuronStore } | null = null;

  try {
    primaryRes = await reserveCfNeurons(req, cost, label, utcDate);
    budget.consume(label);
    return await ai.run(model, inputs);
  } catch (err) {
    primaryErr = err;
    const errMsg = err instanceof Error ? err.message : String(err);
    const isCapReached = errMsg.startsWith('CF_NEURON_LIMIT_REACHED:');
    if (!isCapReached && primaryRes) {
      if (isCf4006QuotaError(err)) {
        await lockCfNeuronsAtDailyLimit(primaryRes.store, primaryRes.utcDate);
      } else {
        await refundCfNeurons(primaryRes);
        throw err;
      }
    } else if (!isCapReached) {
      throw err;
    }
    console.warn('[CF_AI_FALLBACK] primary unavailable (4006/cap) -> checking account_2', { model, label });
  }

  const accountId2 = getCfFallbackSecret(req, 'CF_ACCOUNT_ID_2');
  const apiToken2 = getCfFallbackSecret(req, 'CF_API_TOKEN_2');
  if (!accountId2 || !apiToken2) {
    console.warn('[CF_AI_FALLBACK] account_2 secrets missing', { model, label, hasId: Boolean(accountId2), hasToken: Boolean(apiToken2) });
    throw new Error(`[2번계정 시크릿 누락: ID=${accountId2 ? 'OK' : 'MISSING'}, TOKEN=${apiToken2 ? 'OK' : 'MISSING'}]`);
  }

  let fbRes: { utcDate: string; cost: number; store: CfNeuronStore } | null = null;
  try {
    fbRes = await reserveCfNeurons(req, cost, `${label}_acct2`, `${utcDate}:acct2_v2`);
  } catch {
    throw new Error(
      `CF_NEURON_LIMIT_REACHED: 오늘(${utcDate} UTC) Cloudflare AI 1번·2번 계정 안전 상한(각 ${CF_NEURON_DAILY_SAFE_LIMIT}, 합산 ${CF_NEURON_DAILY_SAFE_LIMIT * 2} Neurons)에 모두 도달했습니다. 한국시간 오전 9시 초기화 전에는 PRO/ULTRA를 이용해 주세요.`,
    );
  }

  try {
    const fb = await runWorkersAiAccount2Rest(accountId2, apiToken2, model, inputs, budget);
    if (fb.ok) {
      console.warn('[CF_AI_FALLBACK] switched to account_2 succeeded', { model, label });
      return fb.data;
    }
    console.warn('[CF_AI_FALLBACK] account_2 failed', { model, label, is4006: fb.is4006 });
    if (fb.is4006) {
      await lockCfNeuronsAtDailyLimit(fbRes.store, fbRes.utcDate);
      throw new Error(
        `CF_NEURON_4006_LOCKED: 오늘(${utcDate} UTC) Cloudflare AI 1번·2번 계정 일일 무료 한도(각 10,000 Neurons)가 모두 소진되었습니다. 한국시간 오전 9시 초기화 전에는 PRO/ULTRA를 이용해 주세요.`,
      );
    }
    await refundCfNeurons(fbRes);
    throw new Error(`[2번계정 REST 실패: ${fb.reason.slice(0, 160)}]`);
  } catch (fbErr) {
    const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
    if (
      fbMsg.startsWith('CF_NEURON_4006_LOCKED:') ||
      fbMsg.startsWith('CF_NEURON_LIMIT_REACHED:') ||
      fbMsg.startsWith('[2번계정 REST 실패:')
    ) {
      throw fbErr;
    }
    if (isCf4006QuotaError(fbErr)) {
      await lockCfNeuronsAtDailyLimit(fbRes.store, fbRes.utcDate);
      throw new Error(
        `CF_NEURON_4006_LOCKED: 오늘(${utcDate} UTC) Cloudflare AI 1번·2번 계정 일일 무료 한도(각 10,000 Neurons)가 모두 소진되었습니다. 한국시간 오전 9시 초기화 전에는 PRO/ULTRA를 이용해 주세요.`,
      );
    }
    await refundCfNeurons(fbRes);
    throw new Error(`[2번계정 예외: ${fbMsg.slice(0, 160)}]`);
  }
}

function bytesToBase64Chunked(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

function dataUrlToByteArray(dataUrl: string): number[] {
  const base64 = dataUrl.replace(/^data:image\/[^;]+;base64,/, '').trim();
  const bin = atob(base64);
  const bytes = new Array<number>(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

const GEMINI_RELAY_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini';
const GEMINI_STORYBOARD_MODELS: Record<'PRO' | 'ULTRA', string> = {
  PRO: 'gemini-3.8-flash',
  ULTRA: 'gemini-4-helium',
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
  id: string;
  isPhoto: boolean;
  anchor: string;
  tokens: string;
  lighting: string;
  antiDrift: string;
}

const STYLE_PROFILES_BY_ID: Record<string, StyleProfile> = {
  // 1. 웹툰·만화 (6종)
  webtoon_kr: {
    id: 'webtoon_kr', isPhoto: false,
    anchor: 'Polished modern Korean webtoon digital illustration (manhwa)',
    tokens: 'korean webtoon manhwa style, razor-clean tapered black lineart, smooth crisp cel shading, glossy eye and hair highlights, vivid modern digital colors, refined stylized Korean webtoon anatomy, drawn 2D illustration',
    lighting: 'bright crisp webtoon key lighting with clean gradient color accents and soft rim highlights',
    antiDrift: 'strictly 2D hand-drawn Korean webtoon art, flat graphic color rendering, not photography, not 3D CGI',
  },
  webtoon_noir: {
    id: 'webtoon_noir', isPhoto: false,
    anchor: 'Stark Korean noir ink webtoon illustration',
    tokens: 'noir webtoon style, heavy solid black ink shadow blocks, razor-sharp crosshatching, gritty angular ink contours, stark monochromatic contrast accented with one muted color tone, drawn 2D graphic art',
    lighting: 'extreme high-contrast chiaroscuro comic shadows, hard slicing rim light against pitch-black ink fills',
    antiDrift: 'strictly 2D inked noir manhwa art, not photography, not soft pastel',
  },
  manga_shonen: {
    id: 'manga_shonen', isPhoto: false,
    anchor: 'Dynamic Japanese shonen action manga illustration',
    tokens: 'shonen manga style, bold expressive G-pen ink linework, dramatic speed lines and radiating action focus lines, screentone halftone shading texture, exaggerated kinetic anatomy, high-energy graphic impact',
    lighting: 'sharp high-impact black-and-white manga contrast with stark highlight cutouts and electric accent color',
    antiDrift: 'strictly 2D kinetic shonen manga line art, not photography, not realistic skin textures',
  },
  manga_shojo: {
    id: 'manga_shojo', isPhoto: false,
    anchor: 'Delicate lyrical shojo romance manga illustration',
    tokens: 'shojo manga aesthetic, ultra-fine delicate brown-black ink lines, shimmering starry luminous eyes, airy translucent pastel shading, floating petals and soft bokeh sparkles, graceful slender proportions, dreamy emotional beauty',
    lighting: 'warm glowing dreamy soft diffused backlight, pearlescent highlights, airy rose and cream palette',
    antiDrift: 'strictly 2D delicate shojo romance illustration, light bright emotional tone, not dark noir, not gritty photography',
  },
  comic_graphic: {
    id: 'comic_graphic', isPhoto: false,
    anchor: 'Heavy-inked Western graphic novel comic art',
    tokens: 'graphic novel style, thick brush-ink outlines, rich printed halftone dots, weathered textured paper color plates, bold chiaroscuro silhouettes, matte vintage comic book inks, dense tactile brushwork',
    lighting: 'bold stylized graphic novel palette with dramatic block shadows and muted warm-cool print tones',
    antiDrift: 'strictly 2D printed graphic novel artwork, bold ink strokes, not slick glossy photo',
  },
  chibi_sd: {
    id: 'chibi_sd', isPhoto: false,
    anchor: 'Cute exaggerated super-deformed chibi comic illustration',
    tokens: 'chibi SD comic style, 2-to-3 head-tall cute proportions, oversized round expressive head and sparkling big eyes, exaggerated comedic facial reactions, thick clean rounded outlines, bright playful candy flat colors, bouncy cartoon charm',
    lighting: 'bright cheerful flat cartoon lighting, lively saturated playful colors, crisp clean shadows',
    antiDrift: 'strictly super-deformed cute 2D chibi cartoon proportions, NOT realistic adult proportions, NOT dark noir, NOT photography',
  },
  // 2. 애니메이션 (6종)
  anime_cinema: {
    id: 'anime_cinema', isPhoto: false,
    anchor: 'Big-budget Japanese theatrical anime feature film frame',
    tokens: 'anime movie key visual, Makoto Shinkai inspired ultra-detailed painted sky and background art, crisp cel-shaded characters, lush atmospheric depth, floating dust motes, glowing lens bloom, vibrant theatrical anime colors',
    lighting: 'breathtaking volumetric golden-hour or dramatic theatrical backlighting, luminous painted atmosphere',
    antiDrift: 'strictly high-end 2D theatrical anime painting, cel-shaded characters, not live-action photo',
  },
  anime_retro: {
    id: 'anime_retro', isPhoto: false,
    anchor: 'Authentic 1990s hand-painted cel animation anime frame',
    tokens: '1990s retro anime style, hand-inked vintage acetate cel shading, classic 90s character design with sharp chin and large expressive eyes, warm analog NTSC color palette, soft subtle analog halation, painted gouache backgrounds',
    lighting: 'warm nostalgic 90s broadcast cel lighting, rich muted shadows, soft glowing vintage highlights',
    antiDrift: 'strictly 1990s hand-painted 2D cel anime, not modern 3D CGI, not live-action photo',
  },
  anime_dark: {
    id: 'anime_dark', isPhoto: false,
    anchor: 'Sharp gothic dark fantasy anime illustration',
    tokens: 'dark fantasy anime style, razor-sharp angular linework, deep obsidian ink shadows, glowing crimson or ember magical accents, moody gothic fantasy texture, intense dramatic silhouettes, polished 2D anime painting',
    lighting: 'ominous low-key backlit anime lighting with fiery amber/crimson ember rim highlights',
    antiDrift: 'strictly stylized 2D dark fantasy anime art, not photography, not cute pastel',
  },
  anime_slice: {
    id: 'anime_slice', isPhoto: false,
    anchor: 'Bright healing slice-of-life 2D anime illustration',
    tokens: 'slice of life anime style, gentle clean warm lineart, translucent sunlit watercolor-inspired pastel tones, crisp breezy outdoor colors, friendly approachable anime expressions, clean airy everyday atmosphere',
    lighting: 'soft radiant morning sunlight, dappled leaf shadows, uplifting bright airy pastel palette',
    antiDrift: 'strictly bright uplifting 2D slice-of-life anime art, NO dark noir gloom, NOT photography',
  },
  anime_scifi: {
    id: 'anime_scifi', isPhoto: false,
    anchor: 'Sleek futuristic sci-fi mecha anime illustration',
    tokens: 'sci-fi mecha anime style, hyper-detailed mechanical panel lines and metallic rivets, sharp industrial anime architecture, crisp electric cyan and orange visor reflections, dynamic futuristic cel shading, polished 2D anime art',
    lighting: 'razor-crisp cool neon rim lighting reflecting off brushed steel and glossy anime surfaces',
    antiDrift: 'strictly stylized 2D sci-fi anime artwork, not live-action photo',
  },
  anime_ghibli_like: {
    id: 'anime_ghibli_like', isPhoto: false,
    anchor: 'Warm hand-painted pastoral watercolor anime film frame',
    tokens: 'hand-painted anime background style, lush tactile gouache greenery and billowing cumulus clouds, soft nostalgic organic linework, charming expressive round-faced anime characters, poetic storybook brushwork, rich natural pigments',
    lighting: 'soft dappled natural afternoon sunlight, gentle warm sky glow, poetic painterly serenity',
    antiDrift: 'strictly traditional hand-painted gouache 2D anime, not 3D CGI, not photography',
  },
  // 3. 실사·시네마 (6종)
  cinema_35mm: {
    id: 'cinema_35mm', isPhoto: true,
    anchor: 'Authentic 35mm live-action feature film still photograph',
    tokens: '35mm film still, natural organic Kodak film grain, authentic cinema lens optics, shallow depth of field bokeh, photorealistic skin pores and fabric weave, real-world film set production design',
    lighting: 'motivated natural cinema lighting, rich subtle filmic color grading, realistic shadow rolloff',
    antiDrift: 'strictly photorealistic live-action 35mm cinema still, NOT cartoon, NOT illustration, NOT anime',
  },
  cinema_thriller: {
    id: 'cinema_thriller', isPhoto: true,
    anchor: 'Cold high-tension live-action psychological thriller film still',
    tokens: 'live-action thriller film frame, gritty desaturated cold teal-slate shadows, razor-sharp realistic facial tension and sweat pores, claustrophobic movie cinematography, subtle anamorphic grain',
    lighting: 'stark overhead cold fluorescent and deep slate shadow tones, oppressive thriller tension',
    antiDrift: 'strictly photorealistic live-action movie photography, NOT illustration, NOT anime',
  },
  cinema_documentary: {
    id: 'cinema_documentary', isPhoto: true,
    anchor: 'Unstaged raw photojournalistic documentary photograph',
    tokens: 'documentary photography style, candid natural handheld framing, authentic imperfect real-world textures, natural skin without retouching, raw street photojournalism authenticity',
    lighting: 'pure unpolished available ambient daylight or raw indoor light, realistic contrast',
    antiDrift: 'strictly candid documentary photograph, NOT staged glossy studio art, NOT illustration',
  },
  cinema_neon: {
    id: 'cinema_neon', isPhoto: true,
    anchor: 'Atmospheric night-time live-action neon cinema photograph',
    tokens: 'night live-action cinema still, wet rain-slick asphalt mirroring vibrant neon signage, shimmering cyan and magenta rim highlights on realistic clothing and skin, creamy night bokeh, cinematic anamorphic lens flare',
    lighting: 'vivid electric neon practical lighting cutting across deep midnight wet street shadows',
    antiDrift: 'strictly photorealistic live-action night photograph, NOT cartoon, NOT 2D illustration',
  },
  cinema_period: {
    id: 'cinema_period', isPhoto: true,
    anchor: 'Lavish live-action historical period drama film still',
    tokens: 'period drama film still, museum-grade woven historical costumes, authentic weathered wood and silk textures, painterly live-action cinematography, photorealistic human expression',
    lighting: 'warm flickering golden candlelight chiaroscuro against deep velvet shadows',
    antiDrift: 'strictly photorealistic live-action historical cinema, NOT illustration, NOT anime',
  },
  cinema_hdr: {
    id: 'cinema_hdr', isPhoto: true,
    anchor: 'Ultra-crisp big-budget live-action IMAX blockbuster VFX film still',
    tokens: 'high-budget VFX film frame, ultra-sharp IMAX clarity, sweeping epic scale, razor-crisp micro-textures, Hollywood blockbuster photorealism, balanced HDR dynamic range',
    lighting: 'dramatic epic golden-and-steel blockbuster lighting with crystal-clear highlight and shadow detail',
    antiDrift: 'strictly photorealistic blockbuster VFX cinema still, NOT cartoon, NOT flat 2D art',
  },
  // 4. 회화·아트 (5종)
  art_watercolor: {
    id: 'art_watercolor', isPhoto: false,
    anchor: 'Expressive traditional hand-painted watercolor artwork on cold-press cotton paper',
    tokens: 'watercolor illustration, luminous translucent pigment washes, visible wet-on-wet pigment bleeds and soft water blooms, delicate raw paper grain showing through, subtle pencil underdrawing, airy white paper highlights',
    lighting: 'soft luminous natural watercolor luminosity, delicate transparent color layering',
    antiDrift: 'strictly traditional wet watercolor painting on textured paper, NOT photography, NOT heavy digital cel shading',
  },
  art_oil: {
    id: 'art_oil', isPhoto: false,
    anchor: 'Museum-grade classical oil painting on stretched linen canvas',
    tokens: 'oil painting style, thick sculpted visible impasto brushstrokes, palette knife paint ridges, rich layered oil pigments, woven canvas texture gleaming beneath glaze, classical fine-art painterly mastery',
    lighting: 'dramatic Rembrandt chiaroscuro oil lighting, glowing warm ochre highlights, deep rich umber shadows',
    antiDrift: 'strictly thick textured classical oil painting on canvas, NOT smooth digital art, NOT photography',
  },
  art_ink: {
    id: 'art_ink', isPhoto: false,
    anchor: 'Minimalist East Asian traditional sumi-e ink wash painting on hanji rice paper',
    tokens: 'ink wash painting style, expressive calligraphy brush sumi-e brushwork, organic black India ink bleeding into fibrous ivory rice paper, vast poetic negative space (yeobaek), sparse delicate vermilion seal-style accent, monochrome tones',
    lighting: 'minimalist high-contrast wet ink density fading gracefully into blank warm ivory paper',
    antiDrift: 'strictly minimalist monochrome sumi-e ink painting on rice paper, NOT full-color digital art, NOT photography',
  },
  art_concept: {
    id: 'art_concept', isPhoto: false,
    anchor: 'AAA video game and film matte-painting digital concept art',
    tokens: 'concept art matte painting, sweeping atmospheric perspective, painterly textured digital brushes, grand architectural and environmental scale, rich storytelling detail, evocative moody color keys',
    lighting: 'epic layered volumetric atmospheric lighting with sweeping god rays and crisp focal highlights',
    antiDrift: 'strictly painterly digital concept art matte painting, visible brushwork, NOT raw photograph',
  },
  art_pastel: {
    id: 'art_pastel', isPhoto: false,
    anchor: 'Warm cozy hand-drawn chalk soft pastel illustration',
    tokens: 'soft pastel illustration, powdery chalky dry-brush grain on toothy toned paper, gentle rounded simplified color blocks, heartwarming cozy picture-book aesthetic, soft blended dusty pinks creams and sage blues',
    lighting: 'gentle diffused cozy warm daylight, soft velvety highlights, low-contrast soothing mood',
    antiDrift: 'strictly soft powdery chalk pastel picture-book art, NO dark noir gloom, NOT photography',
  },
  // 5. 특수·장르 (5종)
  genre_cyberpunk: {
    id: 'genre_cyberpunk', isPhoto: false,
    anchor: 'Hyper-detailed futuristic cyberpunk digital illustration',
    tokens: 'cyberpunk aesthetic, towering megacity skyscrapers dripping with glowing holographic signage, intricate cybernetic implants and techwear cables, vivid electric magenta cyan and acid neon palette, rain-soaked high-tech low-life grit',
    lighting: 'intense saturated dual-tone magenta and cyan neon illumination with gleaming wet metallic reflections',
    antiDrift: 'strictly stylized futuristic cyberpunk neon digital painting, unmistakable sci-fi techwear and holograms',
  },
  genre_postapoc: {
    id: 'genre_postapoc', isPhoto: false,
    anchor: 'Gritty ruined post-apocalyptic survival concept illustration',
    tokens: 'post-apocalyptic ruins, crumbling overgrown concrete towers reclaimed by wild vines and rust, thick choking amber dust haze, scavenged weathered survival gear, desolate stark realism in painterly brushwork',
    lighting: 'bleak hazy bleached sun piercing through drifting dust and ash clouds, muted rust and olive palette',
    antiDrift: 'strictly desolate post-apocalyptic wasteland ruin illustration, dusty weathered atmosphere',
  },
  genre_occult: {
    id: 'genre_occult', isPhoto: false,
    anchor: 'Eerie supernatural occult mystery dark illustration',
    tokens: 'occult mystery aesthetic, swirling ghostly mist and creeping fog, uncanny pale supernatural glow, arcane ritual textures, unsettling asymmetrical shadows, haunting gothic ink-and-paint atmosphere',
    lighting: 'chilling eerie ghostly green-violet or pale moonlight glow radiating out of impenetrable fog',
    antiDrift: 'strictly haunting occult supernatural mystery illustration, unsettling eerie fog and glow',
  },
  genre_wuxia: {
    id: 'genre_wuxia', isPhoto: false,
    anchor: 'Epic Eastern wuxia martial fantasy painting illustration',
    tokens: 'wuxia fantasy art, dramatic flowing silk martial robes and long hair whipping in wind, sweeping energy sword qi trails, misty towering karst ink-style mountains, graceful dynamic aerial martial pose, rich Eastern fantasy brushwork',
    lighting: 'sweeping ethereal silver moonlight and jade mist cutting through dramatic glowing sword qi arcs',
    antiDrift: 'strictly flowing Eastern wuxia martial fantasy painting, NOT modern urban clothing, NOT photography',
  },
  genre_3d_clay: {
    id: 'genre_3d_clay', isPhoto: false,
    anchor: 'Polished stylized 3D animated CGI render (Pixar/stop-motion clay aesthetic)',
    tokens: 'stylized 3D render, charming sculpted clay-like rounded geometry, soft tactile subsurface scattering skin, matte miniature studio materials, crisp clean silhouettes, global illumination bounce lighting, Cinema4D Octane render aesthetic',
    lighting: 'clean soft three-point studio miniature lighting with warm rim glow and silky ambient occlusion',
    antiDrift: 'strictly stylized sculpted 3D CGI animated render, NOT flat 2D drawing, NOT raw live-action photograph',
  },
};

function getStyleProfile(styleId: unknown): StyleProfile {
  const raw = String(styleId ?? '').trim();
  const normalizedId = raw === 'cinematic_35mm' ? 'cinema_35mm' : raw;
  if (normalizedId && STYLE_PROFILES_BY_ID[normalizedId]) {
    return STYLE_PROFILES_BY_ID[normalizedId];
  }
  const matchedOpt = IMAGE_STYLE_OPTIONS.find(
    (opt) => opt.id === normalizedId || opt.name === raw,
  );
  if (matchedOpt && STYLE_PROFILES_BY_ID[matchedOpt.id]) {
    return STYLE_PROFILES_BY_ID[matchedOpt.id];
  }
  if (matchedOpt) {
    const isPhoto = matchedOpt.category === '실사·시네마';
    return {
      id: matchedOpt.id,
      isPhoto,
      anchor: `${matchedOpt.name} (${matchedOpt.promptSuffix})`,
      tokens: matchedOpt.promptSuffix,
      lighting: isPhoto ? 'natural cinema lighting' : 'cohesive stylized art lighting matching the medium',
      antiDrift: isPhoto ? 'photorealistic live-action film still' : 'strictly stylized non-photographic artwork',
    };
  }
  return STYLE_PROFILES_BY_ID.webtoon_kr;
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

const ILLUSTRATION_FRAMING_MATRIX: string[][] = [
  [
    'Wide sweeping establishing panel composition from an off-center diagonal vantage point, deep layered background',
    'Dynamic three-quarter medium-wide artwork framing using asymmetric rule-of-thirds layout',
    'Low-horizon grand perspective emphasizing scale, weather, and atmospheric backdrop',
    'High-corner observational composition showing full environment layout and staging',
  ],
  [
    'Focused medium composition centering clearly on the exact subject or action described in the beat',
    'Expressive tilted close-up panel composition spotlighting key facial emotion, gesture, or story prop',
    'Dramatic low-angle medium composition isolating the focal character against stylized background depth',
    'Tight graphic detail framing capturing immediate motion and story tension',
  ],
  [
    'Striking low-angle reverse perspective composition with bold foreground silhouette and atmospheric depth',
    'Dynamic tilted Dutch-angle climax composition amplifying movement and emotional payoff',
    'Three-quarter storytelling payoff framing revealing surrounding world mood and visual contrast',
    'High-angle downward viewpoint framing full staging and narrative atmosphere',
  ],
];

const SCENERY_ONLY_CAMERA_POOL: string[] = [
  'Extreme low-angle macro ground-level close-up looking straight down at key environmental surface textures, atmospheric lighting, and story details',
  'Tight close-up detail shot angled downward at the main setting surface and ambient reflections',
  'Still-life macro object close-up focusing exclusively on surface textures, atmosphere, and dramatic lighting',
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
  const matrix = isPhotoStyle ? CAMERA_FRAMING_MATRIX : ILLUSTRATION_FRAMING_MATRIX;
  const pool = hasCharacters ? matrix[safeSlot] : SCENERY_ONLY_CAMERA_POOL;
  const idx =
    Math.abs(cutIndex * 3 + safeSlot * 5 + variationIndex * 7) % pool.length;
  const maskedBeat = maskNonWeaponKoreanWords(beatText);
  const mentionsObjectOnly =
    /(단검|식칼|칼날|촛불|불꽃|부적|금고|문|자물쇠|잔|샴페인|시계|손|핏자국|구멍|궤짝|권총|비비탄|구두|빗물|하수구|파편)/.test(
      maskedBeat,
    );

  const singleFrameCue = isPhotoStyle
    ? 'Single continuous full-bleed 16:9 widescreen cinema frame filling the entire canvas edge-to-edge.'
    : 'Single continuous full-bleed 16:9 widescreen artwork filling the entire canvas edge-to-edge.';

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

const VALID_SLOT_SCENE_TYPES: ReadonlyArray<SlotSceneType> = ['SOLO', 'TWO_SHOT', 'GROUP', 'OBJECT', 'ENVIRONMENT'];
const VALID_SLOT_SHOT_SIZES: ReadonlyArray<SlotShotSize> = ['EXTREME_WIDE', 'WIDE', 'MEDIUM', 'CLOSE_UP', 'MACRO'];

function normalizeSlotVisualSpec(raw: unknown): SlotVisualSpec | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const settingEn = sanitizeVisualPromptTokens(String(obj.settingEn ?? ''));
  const actionEn = sanitizeVisualPromptTokens(String(obj.actionEn ?? ''));
  if (!settingEn && !actionEn) return null;
  const rawScene = String(obj.sceneType ?? '').trim().toUpperCase() as SlotSceneType;
  const rawShot = String(obj.shotSize ?? '').trim().toUpperCase() as SlotShotSize;
  const namesRaw = Array.isArray(obj.activeCharacterNames) ? obj.activeCharacterNames : [];
  const activeCharacterNames = namesRaw
    .map((n) => String(n ?? '').trim())
    .filter((n) => n.length > 0)
    .slice(0, 4);
  const sceneType: SlotSceneType = VALID_SLOT_SCENE_TYPES.includes(rawScene)
    ? rawScene
    : activeCharacterNames.length === 0
      ? 'OBJECT'
      : activeCharacterNames.length === 1
        ? 'SOLO'
        : activeCharacterNames.length === 2
          ? 'TWO_SHOT'
          : 'GROUP';
  const shotSize: SlotShotSize = VALID_SLOT_SHOT_SIZES.includes(rawShot)
    ? rawShot
    : sceneType === 'OBJECT'
      ? 'MACRO'
      : 'WIDE';
  const cameraAngleEn = sanitizeVisualPromptTokens(String(obj.cameraAngleEn ?? 'three-quarter dynamic angle')) || 'three-quarter dynamic angle';
  const fxEn = sanitizeVisualPromptTokens(String(obj.fxEn ?? ''));
  const propOwnerEn = sanitizeVisualPromptTokens(String(obj.propOwnerEn ?? ''));
  return {
    sceneType,
    shotSize,
    cameraAngleEn,
    activeCharacterNames: sceneType === 'OBJECT' || sceneType === 'ENVIRONMENT' ? [] : activeCharacterNames,
    settingEn: settingEn || 'rich atmospheric interior environment',
    actionEn: actionEn || 'tense narrative moment',
    ...(fxEn ? { fxEn } : {}),
    ...(propOwnerEn ? { propOwnerEn } : {}),
  };
}

function hydrateScenarioSlotSpecs(
  parsedScenarios: Array<{ cuts?: Array<{ slotSpecs?: unknown }> }>,
  scenarios: StoryboardScenario[],
): StoryboardScenario[] {
  return scenarios.map((sc, sIdx) => {
    const rawCuts = Array.isArray(parsedScenarios[sIdx]?.cuts) ? parsedScenarios[sIdx].cuts! : [];
    return {
      ...sc,
      cuts: sc.cuts.map((cut, cIdx) => {
        const rawSpecs = Array.isArray(rawCuts[cIdx]?.slotSpecs) ? (rawCuts[cIdx].slotSpecs as unknown[]) : [];
        const normalizedSpecs = [0, 1, 2].map((idx) => normalizeSlotVisualSpec(rawSpecs[idx]));
        return normalizedSpecs.some(Boolean) ? { ...cut, slotSpecs: normalizedSpecs } : cut;
      }),
    };
  });
}

function buildPromptFromSlotSpec(
  spec: SlotVisualSpec,
  compactIdentityRaw: string,
  variationIndex: number,
  isPhotoStyle: boolean,
): string {
  const isUninhabited = spec.sceneType === 'OBJECT' || spec.sceneType === 'ENVIRONMENT';
  const shotCue =
    spec.shotSize === 'EXTREME_WIDE'
      ? 'EXTREME WIDE ESTABLISHING SHOT showing vast full environment, tiny full-body figures if present, rich depth and atmosphere.'
      : spec.shotSize === 'WIDE'
        ? 'WIDE FULL-SCENE SHOT showing complete environment background, full bodies or waist-up posture, hands, action/magic effects, and spatial distance — NOT a portrait headshot, NOT a bust.'
        : spec.shotSize === 'MEDIUM'
          ? 'MEDIUM WAIST-UP ACTION SHOT showing body language, hands, active props/effects, and full surrounding setting — NOT a face portrait.'
          : spec.shotSize === 'MACRO'
            ? 'STILL-LIFE MACRO DETAIL SHOT focusing strictly on physical objects, surface textures, lighting, and atmosphere.'
            : 'DRAMATIC CLOSE-UP SHOT capturing intense gesture or emotion framed cleanly inside rich atmospheric surroundings.';
  const castCue = isUninhabited
    ? 'UNINHABITED SCENE: zero people, zero faces, zero human silhouettes.'
    : spec.sceneType === 'SOLO'
      ? 'SUBJECT COUNT: exactly 1 single character in frame.'
      : spec.sceneType === 'TWO_SHOT'
        ? 'SUBJECT COUNT: exactly 2 distinct contrasting characters interacting clearly inside the scene.'
        : 'SUBJECT COUNT: group scene with distinct characters staged clearly across the environment.';
  const regenCue =
    variationIndex > 0
      ? REGEN_VARIATION_DIRECTIVES[(variationIndex - 1) % REGEN_VARIATION_DIRECTIVES.length]
      : '';
  const cleanId = isUninhabited
    ? ''
    : stripKoreanAndClean(compactIdentityRaw.replace(/,?\s*art\s*style\s*:\s*[^,;)\]]+/gi, '')).slice(0, 260);
  const mediaSuffix = isPhotoStyle ? 'Natural cinema staging.' : 'Dynamic storytelling composition filling the full 16:9 frame edge-to-edge.';
  return [
    shotCue,
    castCue,
    regenCue,
    `CAMERA ANGLE: ${spec.cameraAngleEn}.`,
    `SETTING: ${spec.settingEn}.`,
    `ACTION: ${spec.actionEn}.`,
    spec.fxEn ? `ATMOSPHERE & FX: ${spec.fxEn}.` : '',
    spec.propOwnerEn ? `PROP OWNERSHIP: ${spec.propOwnerEn}.` : '',
    cleanId ? `CHARACTER APPEARANCE: ${cleanId}.` : '',
    mediaSuffix,
  ]
    .filter(Boolean)
    .join(' ');
}

async function compileSlotSpecFromKoreanBeatWithGroq(
  input: {
    beatText: string;
    styleProfile: StyleProfile;
    availableCharacters: Array<{ name: string; role: string; genderAge: string }>;
    cutIndex: number;
    slotIndex: number;
    variationIndex: number;
  },
  budget: SubrequestBudget,
): Promise<SlotVisualSpec | null> {
  const groqKey = getGroqApiKey();
  if (!groqKey || !input.beatText.trim() || !budget.canConsume(1)) return null;
  const charHint =
    input.availableCharacters.length > 0
      ? input.availableCharacters.map((c) => `${c.name}(${c.role || '-'}, ${c.genderAge || '-'})`).join(', ')
      : 'none';
  const preferredShot =
    input.slotIndex === 0 ? 'WIDE' : input.slotIndex === 1 ? 'MEDIUM' : 'WIDE';
  const sys = [
    'You convert ONE Korean webtoon subtitle beat into a strict English visual scene graph JSON.',
    'Output ONLY a valid JSON object with keys: sceneType (SOLO|TWO_SHOT|GROUP|OBJECT|ENVIRONMENT), shotSize (EXTREME_WIDE|WIDE|MEDIUM|CLOSE_UP|MACRO), cameraAngleEn, activeCharacterNames (array of exact names from the roster, empty [] if OBJECT/ENVIRONMENT), settingEn, actionEn, fxEn, propOwnerEn.',
    'CRITICAL RULES:',
    '1. Depict ONLY what is explicitly written in the Korean beat. Zero invented fights or extra characters.',
    '2. If the beat describes an object, alarm, sensor, machine, door, weather, or empty place with no people acting, set sceneType to OBJECT or ENVIRONMENT and activeCharacterNames to [].',
    '3. If the beat mentions two people, a rival, a villain, standoff, or interaction (e.g. 두 사람, 서로, 대치, 반격, 마주), set sceneType to TWO_SHOT.',
    '4. NEVER default to a face close-up or portrait bust! Use WIDE or MEDIUM showing full environment, posture, hands, and effects (use MACRO only for OBJECT).',
    '5. Zero Korean characters in settingEn, actionEn, cameraAngleEn, fxEn, propOwnerEn. PG-13 safe wording only (no gore/blood/stabbing).',
  ].join(' ');
  const usr = [
    `Beat (Korean): ${input.beatText}`,
    `Cut #${input.cutIndex}, Slot ${input.slotIndex + 1}/3 (preferred shotSize: ${preferredShot}), Variation: ${input.variationIndex}`,
    `Registered Characters: ${charHint}`,
    `Style Medium: ${input.styleProfile.isPhoto ? 'live-action cinema' : input.styleProfile.anchor}`,
  ].join(' | ');
  const models = ['llama-3.1-8b-instant', 'openai/gpt-oss-120b'];
  for (const model of models) {
    if (!budget.canConsume(1)) break;
    try {
      budget.consume(`groq_slotspec_${model}`);
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          model,
          temperature: input.variationIndex > 0 ? 0.55 : 0.15,
          max_tokens: 340,
          response_format: { type: 'json_object' },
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
      const contentRaw = String(data?.choices?.[0]?.message?.content || '');
      const thinkEnd = contentRaw.indexOf('</think>');
      const cleaned = (thinkEnd >= 0 ? contentRaw.slice(thinkEnd + 8) : contentRaw)
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .trim();
      const spec = normalizeSlotVisualSpec(JSON.parse(cleaned));
      if (spec) return spec;
    } catch {
      // try next model
    }
  }
  return null;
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
      return {
        index: idx + 1,
        visualPrompt: `cut ${idx + 1}, ${subtitles[0]?.text || ''}`,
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
    '- 각 컷마다 반드시 slotSpecs 배열(정확히 3개, subtitles 3줄과 1:1 대응)을 함께 출력하세요. 유저에게 보이는 모든 한국어 필드는 한국어로 유지하고, slotSpecs 내부만 영문 그림 설계표로 작성하세요: {"sceneType":"SOLO|TWO_SHOT|GROUP|OBJECT|ENVIRONMENT","shotSize":"EXTREME_WIDE|WIDE|MEDIUM|CLOSE_UP|MACRO","cameraAngleEn":"...","activeCharacterNames":["정확한한글이름"],"settingEn":"배경공간영문","actionEn":"인물행동포즈영문","fxEn":"효과빛분위기영문","propOwnerEn":"소품소유자영문"}. 기본은 WIDE/MEDIUM으로 배경·몸·손·마법을 모두 보여주고(얼굴 증명사진 금지), 사물/환경 단독 컷은 OBJECT/ENVIRONMENT + activeCharacterNames: []로 지정하세요.',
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
        const rawPrompt = String(raw.visualPrompt || '').trim();
        return {
          index: cIdx + 1,
          visualPrompt: rawPrompt || fb.visualPrompt,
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
    return { scenarios: hydrateScenarioSlotSpecs(parsed.scenarios, scenarios), source: 'gemini', modelUsed };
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
    '- 각 컷마다 반드시 slotSpecs 배열(정확히 3개, subtitles 3줄과 1:1 대응)을 함께 출력하세요. 유저에게 보이는 모든 한국어 필드는 한국어로 유지하고, slotSpecs 내부만 영문 그림 설계표로 작성하세요: {"sceneType":"SOLO|TWO_SHOT|GROUP|OBJECT|ENVIRONMENT","shotSize":"EXTREME_WIDE|WIDE|MEDIUM|CLOSE_UP|MACRO","cameraAngleEn":"...","activeCharacterNames":["정확한한글이름"],"settingEn":"배경공간영문","actionEn":"인물행동포즈영문","fxEn":"효과빛분위기영문","propOwnerEn":"소품소유자영문"}. 기본은 WIDE/MEDIUM으로 배경·몸·손·마법을 모두 보여주고(얼굴 증명사진 금지), 사물/환경 단독 컷은 OBJECT/ENVIRONMENT + activeCharacterNames: []로 지정하세요.',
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
        const rawPrompt = String(raw.visualPrompt || '').trim();
        return {
          index: cIdx + 1,
          visualPrompt: rawPrompt || fb.visualPrompt,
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

    return { scenarios: hydrateScenarioSlotSpecs(parsed.scenarios, scenarios), source: 'groq', modelUsed };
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
  { keys: ['센서', '경고등', '적외선'], en: 'glowing red electronic security sensor device mounted on a dark metallic wall' },
  { keys: ['경보장치', '경보기', '경보', '알람', '사이렌'], en: 'security alarm indicator light flashing crimson on a metal panel' },
  { keys: ['시스템', '제어판', '패널', '버튼'], en: 'high-tech metallic control panel console with illuminated buttons and indicator LEDs' },
  { keys: ['모니터', '화면', '디스플레이'], en: 'glowing surveillance monitor screen displaying alert graphics in a dark room' },
  { keys: ['해독기', '자물쇠', '잠금장치', '도어락'], en: 'precision electronic door lock and keypad hardware close-up' },
  { keys: ['회로', '배선', '전선'], en: 'exposed dark electronic circuit wires and metallic housing close-up' },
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
    styleProfile?: StyleProfile;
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
  const sp = input.styleProfile;
  const isPhotoStyle = sp ? sp.isPhoto : /35mm|cinema|film|movie|real|photo/i.test(String(input.styleAnchor || ''));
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
  const beatOnlyEnFallback = translateKoreanSceneFallback(input.beatText || '');
  const sceneEnFallback = beatOnlyEnFallback || (hasCharacters ? translateKoreanSceneFallback(safeAction) : '');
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
    `VISUAL STYLE MODE (HIGHEST PRIORITY - MANDATORY): ${sp ? `${sp.anchor} | REQUIRED TEXTURE/LINE/COLOR: ${sp.tokens} | LIGHTING: ${sp.lighting} | ${sp.antiDrift}` : (input.styleAnchor || 'Polished modern Korean webtoon digital illustration')}`,
    hasCharacters && input.sceneContext ? `Scene Setting Hint: ${String(input.sceneContext).slice(0, 320)}` : '',
    `Cut #${input.cutIndex}, Beat ${input.slotIndex + 1}/3, Regeneration Variation #${input.variationIndex}`,
    slotCameraRule,
    hasCharacters
      ? `Secondary Mood Hints (NEVER override EXACT KOREAN BEAT): Expression: ${input.expressionDesc || '-'} | Camera: ${input.cameraAngle || '-'} | SFX: ${input.sfx || '-'} | BGM Mood: ${input.bgmMood || '-'}`
      : `Object/Setting Mood -> Camera: ${input.cameraAngle || '-'} | SFX: ${input.sfx || '-'} | BGM Mood: ${input.bgmMood || '-'}`,
    sceneEnFallback ? `MANDATORY SCENE ELEMENTS (DO NOT IGNORE): ${sceneEnFallback}` : '',
    input.actorPropBinding.bindingDirective
      ? `MANDATORY ACTOR-PROP BINDING: ${input.actorPropBinding.bindingDirective}`
      : '',
    `EXACT KOREAN BEAT TO DEPICT: ${input.beatText || input.rawPrompt}`,
    input.characterRoster
      ? `ACTIVE CHARACTERS FOR THIS BEAT ONLY (strictly preserve exact ethnicity, nationality, hair color, eye color, age, and wardrobe from these descriptors — NEVER default to Korean unless explicitly specified): ${input.characterRoster}`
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
              { role: 'system', content: sp ? ['You are a visual storyboard director writing ONE vivid English scene description for FLUX.', 'HIGHEST PRIORITY 1 - EXACT BEAT MATCH: Depict ONLY the specific event, subject, and emotion written in EXACT KOREAN BEAT TO DEPICT. Never reuse a fight/confrontation pose from neighboring cuts or general Action if the Korean beat itself describes a solo character reaction, a glowing red security sensor, a door, or an object.', 'HIGHEST PRIORITY 2 - EXACT GENDER & CAST COUNT: Strictly obey female vs male character genders mentioned in the Korean beat (if a woman like Sophia/her is alone, depict 1 woman ONLY; if a man and woman interact, depict 1 man and 1 woman clearly distinguishable, NEVER two men).', !sp.isPhoto ? `HIGHEST PRIORITY 3 - ART MEDIUM: Strictly describe ${sp.anchor} (${sp.tokens}). NEVER mention camera lenses, mm focal lengths, DSLR, film grain, or photography.` : `HIGHEST PRIORITY 3 - CINEMA MEDIUM: Strictly describe ${sp.anchor}.`, 'SAFETY RULE: Keep all action PG-13 cinematic (no blood, gore, artery, piercing, stabbing, wounds).', 'Convert the beat into ONE literal English visual scene description (45 to 80 words) with full-bleed rich environment background matching the scene mood.', 'CRITICAL NO-HALLUCATED-WEAPON RULE: Never draw weapons unless explicitly named in the Korean beat itself.', 'CRITICAL REGEN RULE: When Variation is greater than 0, invent a noticeably different viewpoint, distance, and staging while keeping the beat accurate.', 'Output ONLY plain English descriptive sentences. Zero Korean, zero quotes, zero markdown.'].join(' ') : sys },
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

  if (tier === 'ULTRA' || endpoint.includes('kontext')) {
    return {
      prompt,
      aspect_ratio: aspectRatio,
      safety_tolerance: 2,
      output_format: 'jpeg',
      ...(safeSeed ? { seed: safeSeed } : {}),
      ...(useRef ? { input_image: rawRefB64 } : {}),
    };
  }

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

async function generateImageWithCloudflareSchnell(
  prompt: string,
  budget: SubrequestBudget,
  options: { seed?: number; numSteps?: number; req?: NextRequest } = {},
): Promise<BflGenerationResult> {
  const ai = getCloudflareAiBinding(options.req);
  if (!ai) {
    throw new Error('Cloudflare Workers AI 바인딩(env.AI)이 연결되지 않았습니다. wrangler.jsonc의 ai 바인딩을 확인해 주세요.');
  }
  const route = IMAGE_MODEL_ROUTES.FLASH;
  const safeSteps = Math.max(4, Math.min(8, Math.floor(options.numSteps ?? 4)));
  const safeSeed =
    typeof options.seed === 'number' && Number.isFinite(options.seed) && options.seed > 0
      ? Math.floor(options.seed)
      : undefined;
  const clippedPrompt = prompt.slice(0, 1400);
  const inputs: Record<string, unknown> = {
    prompt: clippedPrompt,
    steps: safeSteps,
    ...(safeSeed ? { seed: safeSeed } : {}),
  };
  let raw: { image?: string } | Uint8Array | ArrayBuffer;
  try {
    raw = (await runCfAiWithAccount2Fallback(
      options.req,
      ai,
      route.model,
      inputs,
      budget,
      CF_NEURON_COST_IMAGE,
      'cf_ai_flux_1_schnell',
    )) as { image?: string } | Uint8Array | ArrayBuffer;
  } catch (firstErr) {
    const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    if (
      isCf4006QuotaError(firstErr) ||
      firstMsg.startsWith('CF_NEURON_LIMIT_REACHED:') ||
      firstMsg.startsWith('CF_NEURON_4006_LOCKED:') ||
      !safeSeed ||
      !budget.canConsume(1)
    ) {
      throw firstErr;
    }
    raw = (await runCfAiWithAccount2Fallback(
      options.req,
      ai,
      route.model,
      { prompt: clippedPrompt, steps: safeSteps },
      budget,
      CF_NEURON_COST_IMAGE,
      'cf_ai_flux_1_schnell_retry_noseed',
    )) as { image?: string } | Uint8Array | ArrayBuffer;
  }

  let b64 = '';
  if (raw && typeof raw === 'object' && 'image' in raw && typeof raw.image === 'string') {
    b64 = raw.image;
  } else if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) {
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    b64 = bytesToBase64Chunked(bytes);
  }
  if (!b64) {
    throw new Error('Cloudflare flux-1-schnell 응답에 이미지 데이터가 없습니다.');
  }
  const imageUrl = b64.startsWith('data:') ? b64 : `data:image/jpeg;base64,${b64}`;
  return {
    imageUrl,
    requestedTier: 'FLASH',
    effectiveTier: 'FLASH',
    endpointUsed: route.model,
    fallbackApplied: false,
    pollCount: 0,
  };
}

function buildMasterCharacterSheetPrompt(
  name: string,
  spec: CompiledCharacterSheetSpec,
  styleProfile: StyleProfile,
): string {
  const safeName = stripKoreanAndClean(name) || 'the character';
  const mediumLabel = styleProfile.isPhoto
    ? 'clean studio character turnaround reference sheet photograph'
    : `${styleProfile.anchor}, clean character turnaround reference sheet illustration`;
  const genderLock =
    spec.gender === 'FEMALE'
      ? 'adult woman, unmistakably feminine anatomy and face, zero facial hair, not male'
      : spec.gender === 'MALE'
        ? 'adult man, unmistakably masculine anatomy and face, not female'
        : 'consistent adult character proportions';
  return [
    `MANDATORY ART STYLE: ${styleProfile.anchor}. ${styleProfile.tokens}.`,
    `ONE SINGLE ${mediumLabel} for ${safeName} (${genderLock}) on plain solid off-white textured studio background with thin clean divider lines.`,
    'STRICT 2-COLUMN INTEGRATED LAYOUT:',
    `- LEFT HALF: two side-by-side full-body standing figures head-to-toe in neutral pose wearing exclusively ${spec.wardrobeEn}; far-left figure is FULL-BODY FRONT VIEW with INTENTIONALLY BLANK FEATURELESS SKIN-TONED FACE (no eyes, no nose, no mouth, mannequin proportion guide only); inner-left figure is FULL-BODY REAR BACK VIEW showing back of hairstyle and outfit tailoring down to shoes.`,
    '- RIGHT HALF stacked vertically: UPPER-RIGHT is LARGE CLOSE-UP FACE FRONT PORTRAIT looking straight at camera with crisp eyes, eyebrows, nose, lips, jawline, and hair; LOWER-RIGHT is LARGE CLOSE-UP 90-DEGREE SIDE PROFILE PORTRAIT with exact matching bone structure, nose bridge, chin, ear, and hairstyle.',
    `Character identity: ${spec.identityEn}. Wearing exclusively ${spec.wardrobeEn}.`,
    `STRICT MEDIUM LOCK: ${styleProfile.antiDrift}. Zero text, zero letters, zero labels, zero watermarks.`,
  ].join(' ');
}

const MASTER_SHEET_CAPTION_GUARDRAIL = [
  '당신은 캐릭터 4분할 레퍼런스 시트 역추출 캡셔닝 전문가입니다.',
  '[필수 가드레일] 3번(전신 앞)의 비어 있는(무안면) 얼굴은 비율/실루엣 가이드이므로 결함으로 해석하지 말고, 얼굴·표정·헤어·수염은 1번(정면)과 2번(측면) 기준으로 추출하세요.',
  '체형·상의/아우터·하의/신발은 3번(전신 앞)과 4번(전신 뒤) 기준으로 정확히 나누어 한국어로만 적으세요. 마크다운 기호(**)는 절대 쓰지 마세요.',
  '반드시 아래 9개 키만 가진 순수 JSON 객체로 답하세요:',
  '{"genderAge":"성별·나이","ethnicityTone":"국적·인종·피부톤","faceFeatures":"얼굴형·눈·코·입","hairStyleColor":"헤어스타일·색상","groomingProps":"수염·안경·소품유무","bodyBuild":"체형","topOuterOutfit":"상의·아우터(색상·소재)","bottomShoesOutfit":"하의·신발(색상·소재)","artStyle":"화풍"}',
].join('\n');

function stripMarkdownArtifacts(val: string): string {
  return String(val || '').replace(/\*\*/g, '').replace(/^\s*[-*•]+\s*/, '').trim();
}

function parseDnaJsonWithFallback(rawText: string): CharacterDnaFields {
  const cleaned = String(rawText || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .replace(/\*\*/g, '')
    .trim();
  try {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    const target = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
    return normalizeDnaFields(JSON.parse(target) as Record<string, unknown>);
  } catch {
    const pick = (patterns: RegExp[]): string => {
      for (const re of patterns) {
        const m = cleaned.match(re);
        if (m?.[1]?.trim()) return stripMarkdownArtifacts(m[1]);
      }
      return '';
    };
    const top = pick([/상의[^:：-]*[:：-]\s*(.+)/, /(?:시그니처\s*)?의상[^:：-]*[:：-]\s*(.+)/]);
    return {
      genderAge: pick([/성별[·/\s]*나이\s*[:：-]\s*(.+)/]),
      ethnicityTone: pick([/(?:국적|인종|피부톤)[^:：-]*[:：-]\s*(.+)/]),
      faceFeatures: pick([/얼굴형[^:：-]*[:：-]\s*(.+)/, /얼굴\s*[:：-]\s*(.+)/]),
      hairStyleColor: pick([/헤어[^:：-]*[:：-]\s*(.+)/, /머리\s*[:：-]\s*(.+)/]),
      groomingProps: pick([/(?:수염|안경|소품)[^:：-]*[:：-]\s*(.+)/]),
      bodyBuild: pick([/체형\s*[:：-]\s*(.+)/]),
      topOuterOutfit: top,
      bottomShoesOutfit: pick([/(?:하의|바지|신발)[^:：-]*[:：-]\s*(.+)/]),
      artStyle: pick([/화풍[^:：-]*[:：-]\s*(.+)/]),
    };
  }
}

async function structureDnaWithGroq(
  rawVisionText: string,
  budget: SubrequestBudget,
): Promise<CharacterDnaFields> {
  const fb = parseDnaJsonWithFallback(rawVisionText);
  const groqKey = getGroqApiKey();
  if (!groqKey || !budget.canConsume(1)) return fb;
  try {
    budget.consume('groq_normalize_dna_9');
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: 'llama-3.1-8b-instant',
        temperature: 0.1,
        max_tokens: 600,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              '아래 비전 캡셔닝 원문을 9개 한국어 키 JSON으로 정확히 정리하세요. 절대 같은 문장을 두 칸에 중복 복붙하지 말고, ** 마크다운을 제거하고, 사실만 깔끔한 자연어 한국어로 분리해 담으세요. 키: genderAge, ethnicityTone, faceFeatures, hairStyleColor, groomingProps, bodyBuild, topOuterOutfit, bottomShoesOutfit, artStyle.',
          },
          { role: 'user', content: rawVisionText.slice(0, 2200) },
        ],
      }),
    });
    if (!res.ok) return fb;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = String(data.choices?.[0]?.message?.content || '').replace(/```json|```/gi, '').trim();
    return normalizeDnaFields(JSON.parse(raw) as Record<string, unknown>);
  } catch {
    return fb;
  }
}

async function captionMasterSheetWithFlashLlamaVision(
  imageDataUrl: string,
  budget: SubrequestBudget,
  req?: NextRequest,
): Promise<{ dnaKo: CharacterDnaFields; engine: string }> {
  const ai = getCloudflareAiBinding(req);
  if (!ai) {
    throw new Error('Cloudflare Workers AI 바인딩(env.AI)이 없어 FLASH 역추출 캡셔닝을 실행할 수 없습니다.');
  }
  const imageBytes = dataUrlToByteArray(imageDataUrl);
  const runVision = async () => {
    return await runCfAiWithAccount2Fallback(
      req,
      ai,
      FLASH_VISION_CAPTION_MODEL,
      {
        prompt: MASTER_SHEET_CAPTION_GUARDRAIL,
        image: imageBytes,
        max_tokens: 700,
      },
      budget,
      CF_NEURON_COST_TEXT,
      'cf_ai_llama_vision_caption',
    );
  };
  let rawResult: unknown;
  try {
    rawResult = await runVision();
  } catch (err) {
    const lower = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (lower.includes('agree') || lower.includes('license') || lower.includes('accept') || lower.includes('5016')) {
      budget.consume('cf_ai_llama_vision_agree');
      try {
        await ai.run(FLASH_VISION_CAPTION_MODEL, { prompt: 'agree' });
      } catch (agreeErr) {
        const agreeMsg = (agreeErr instanceof Error ? agreeErr.message : String(agreeErr)).toLowerCase();
        if (!agreeMsg.includes('5016') && !agreeMsg.includes('thank you for agreeing')) {
          throw agreeErr;
        }
      }
      rawResult = await runVision();
    } else {
      throw err;
    }
  }
  const text =
    typeof rawResult === 'string'
      ? rawResult
      : String((rawResult as { response?: unknown })?.response ?? JSON.stringify(rawResult ?? ''));
  return { dnaKo: await structureDnaWithGroq(text, budget), engine: FLASH_VISION_CAPTION_MODEL };
}

async function captionMasterSheetWithGemini(
  tier: 'PRO' | 'ULTRA',
  imageDataUrl: string,
  budget: SubrequestBudget,
): Promise<{ dnaKo: CharacterDnaFields; engine: string }> {
  const apiKeys = getGeminiApiKeysForStoryboard();
  const model = GEMINI_STORYBOARD_MODELS[tier];
  if (apiKeys.length === 0) {
    return { dnaKo: makeEmptyDna(), engine: `${model}_no_key` };
  }
  const mimeMatch = imageDataUrl.match(/^data:(image\/[^;]+);base64,/);
  const mimeType = mimeMatch?.[1] || 'image/jpeg';
  const base64Data = imageDataUrl.replace(/^data:image\/[^;]+;base64,/, '').trim();
  const path = `v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const url = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(path)}`;
  budget.consume(`gemini_vision_caption_${tier}`);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKeys[0] },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: MASTER_SHEET_CAPTION_GUARDRAIL },
            { inline_data: { mime_type: mimeType, data: base64Data } },
          ],
        },
      ],
      generationConfig: { temperature: 0.1, maxOutputTokens: 800, responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) {
    throw new Error(`Gemini 비전 캡셔닝 실패 (${model}, HTTP ${res.status})`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
  return { dnaKo: await structureDnaWithGroq(text, budget), engine: model };
}

async function extractCharacterDnaByMode(
  mode: Tier,
  imageDataUrl: string,
  budget: SubrequestBudget,
  req?: NextRequest,
): Promise<{ dnaKo: CharacterDnaFields; engine: string }> {
  if (mode === 'FLASH') {
    return await captionMasterSheetWithFlashLlamaVision(imageDataUrl, budget, req);
  }
  return await captionMasterSheetWithGemini(mode, imageDataUrl, budget);
}

async function translateDnaKoToEn(
  dnaKo: CharacterDnaFields,
  budget: SubrequestBudget,
): Promise<CharacterDnaFields> {
  const groqKey = getGroqApiKey();
  const hasKo = Object.values(dnaKo).some((v) => /[가-힣]/.test(String(v || '')));
  if (!hasKo || !groqKey || !budget.canConsume(1)) {
    return normalizeDnaFields({
      genderAge: stripKoreanAndClean(dnaKo.genderAge),
      ethnicityTone: stripKoreanAndClean(dnaKo.ethnicityTone),
      faceFeatures: stripKoreanAndClean(dnaKo.faceFeatures),
      hairStyleColor: stripKoreanAndClean(dnaKo.hairStyleColor),
      groomingProps: stripKoreanAndClean(dnaKo.groomingProps),
      bodyBuild: stripKoreanAndClean(dnaKo.bodyBuild),
      topOuterOutfit: stripKoreanAndClean(dnaKo.topOuterOutfit),
      bottomShoesOutfit: stripKoreanAndClean(dnaKo.bottomShoesOutfit),
      artStyle: stripKoreanAndClean(dnaKo.artStyle),
    });
  }
  try {
    budget.consume('groq_translate_dna_ko_to_en');
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(9000),
      body: JSON.stringify({
        model: 'llama-3.1-8b-instant',
        temperature: 0.1,
        max_tokens: 450,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'Translate each Korean character DNA field into concise literal English descriptors for FLUX image models. CRITICAL: Never assume Korean ethnicity unless explicitly stated; preserve French/European/American/Asian ethnicity accurately. Never output negative prop words like spatula or weapon; translate empty hands as bare empty hands at sides. Output strict JSON with keys: genderAge, ethnicityTone, faceFeatures, hairStyleColor, groomingProps, bodyBuild, topOuterOutfit, bottomShoesOutfit, artStyle. Zero Korean characters.',
          },
          { role: 'user', content: JSON.stringify(dnaKo) },
        ],
      }),
    });
    if (!res.ok) return dnaKo;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const raw = String(data.choices?.[0]?.message?.content || '').replace(/```json|```/gi, '').trim();
    const parsed = JSON.parse(raw) as Partial<Record<keyof CharacterDnaFields, unknown>>;
    return {
      genderAge: stripKoreanAndClean(String(parsed.genderAge ?? dnaKo.genderAge)),
      ethnicityTone: stripKoreanAndClean(String(parsed.ethnicityTone ?? dnaKo.ethnicityTone)),
      faceFeatures: stripKoreanAndClean(String(parsed.faceFeatures ?? dnaKo.faceFeatures)),
      hairStyleColor: stripKoreanAndClean(String(parsed.hairStyleColor ?? dnaKo.hairStyleColor)),
      groomingProps: stripKoreanAndClean(String(parsed.groomingProps ?? dnaKo.groomingProps)),
      bodyBuild: stripKoreanAndClean(String(parsed.bodyBuild ?? dnaKo.bodyBuild)),
      topOuterOutfit: stripKoreanAndClean(String(parsed.topOuterOutfit ?? dnaKo.topOuterOutfit)),
      bottomShoesOutfit: stripKoreanAndClean(String(parsed.bottomShoesOutfit ?? dnaKo.bottomShoesOutfit)),
      artStyle: stripKoreanAndClean(String(parsed.artStyle ?? dnaKo.artStyle)),
    };
  } catch {
    return dnaKo;
  }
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
    req?: NextRequest;
  } = {},
): Promise<BflGenerationResult> {
  const isCfFlash = IMAGE_MODEL_ROUTES[tier].provider === 'cloudflare_ai';
  const apiKey = getBflApiKey();
  if (!isCfFlash && !apiKey) {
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
  const isPhotoStyle = profile.isPhoto;
  const mediumWord = isPhotoStyle ? 'film frame' : 'illustration artwork';
  const verticalWord = isPhotoStyle ? 'photograph' : 'illustration artwork';
  const frameCue = isLandscapeSlot
    ? `Single continuous horizontal 16:9 widescreen ${mediumWord} filling the canvas edge-to-edge, clean composition framed inside safe margins`
    : `Single continuous vertical full-bleed ${verticalWord} filling the canvas edge-to-edge`;

  const stagingCue = options.forceFreshStaging
    ? 'Preserve only character facial identity and wardrobe from the reference; compose a completely new camera angle, fresh posture, and distinct spatial staging.'
    : '';

  // 28종 화풍 이중 샌드위치 잠금 (최상단 + 하단에 전용 매체·조명·안티드리프트 강제 고정)
  const cleanPrompt = [
    `MANDATORY ART STYLE: ${profile.anchor}. ${profile.tokens}.`,
    stagingCue,
    `${strippedCore}.`,
    `Lighting & Color Mood: ${profile.lighting}.`,
    `STRICT MEDIUM LOCK: ${profile.antiDrift}. ${profile.tokens}.`,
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

  if (isCfFlash) {
    const CF_HIGH_WEIGHT_STYLE_MAP: Record<string, { lead: string; tail: string }> = {
      webtoon_kr: { lead: 'Modern Korean 2D webtoon manhwa digital illustration, crisp tapered black ink lineart, clean cel shading, glossy highlights.', tail: 'Strictly 2D Korean webtoon drawing, flat cel colors, not photo, not 3D.' },
      webtoon_noir: { lead: 'Stark 2D Korean noir ink webtoon illustration, heavy solid black shadow blocks, sharp crosshatching, high-contrast ink art.', tail: 'Strictly 2D inked noir manhwa art, not photo.' },
      manga_shonen: { lead: 'Dynamic 2D Japanese shonen manga illustration, bold G-pen ink lines, screentone halftones, kinetic speed lines.', tail: 'Strictly 2D shonen manga ink art, not photo.' },
      manga_shojo: { lead: 'Delicate 2D shojo romance manga illustration, ultra-fine ink lineart, shimmering pastel highlights, luminous dreamy eyes.', tail: 'Strictly 2D shojo manga drawing, airy pastel tones, not photo.' },
      comic_graphic: { lead: 'Heavy-inked Western graphic novel comic art, thick brush-ink outlines, vintage halftone dots, matte printed color plates.', tail: 'Strictly 2D printed graphic novel artwork, not photo.' },
      chibi_sd: { lead: 'Cute super-deformed 2D chibi cartoon illustration, 2-head-tall proportions, oversized sparkling eyes, bright candy flat colors.', tail: 'Strictly cute 2D chibi proportions, not realistic, not photo.' },
      anime_cinema: { lead: 'Theatrical Japanese 2D anime feature film keyframe, cel-shaded characters, lush painted sky and glowing atmospheric bloom.', tail: 'Strictly 2D theatrical anime art, not live-action photo.' },
      anime_retro: { lead: '1990s hand-painted vintage cel animation anime frame, sharp classic lineart, muted analog NTSC palette, painted gouache backdrop.', tail: 'Strictly 1990s 2D cel anime, not 3D, not photo.' },
      anime_dark: { lead: 'Gothic dark fantasy 2D anime illustration, razor-sharp angular linework, deep obsidian shadows, glowing ember accents.', tail: 'Strictly 2D dark fantasy anime art, not photo.' },
      anime_slice: { lead: 'Bright healing 2D slice-of-life anime illustration, gentle clean lineart, translucent sunlit pastel colors, breezy atmosphere.', tail: 'Strictly bright 2D anime illustration, not dark noir, not photo.' },
      anime_scifi: { lead: 'Futuristic 2D sci-fi mecha anime illustration, sharp panel line detail, electric cyan rim reflections, sleek cel shading.', tail: 'Strictly 2D sci-fi anime artwork, not photo.' },
      anime_ghibli_like: { lead: 'Hand-painted pastoral 2D anime film frame, lush gouache brushwork, soft organic lines, warm nostalgic daylight.', tail: 'Strictly hand-painted gouache 2D anime, not 3D, not photo.' },
      cinema_35mm: { lead: 'Authentic 35mm live-action feature film still photograph, organic Kodak film grain, natural skin texture, shallow cinema bokeh.', tail: 'Strictly photorealistic live-action 35mm movie still, not drawing.' },
      cinema_thriller: { lead: 'Cold live-action psychological thriller film still photograph, desaturated teal-slate shadows, gritty realistic facial tension.', tail: 'Strictly photorealistic live-action thriller cinema, not illustration.' },
      cinema_documentary: { lead: 'Raw unstaged photojournalistic documentary photograph, candid handheld framing, natural available ambient light, unretouched realism.', tail: 'Strictly candid real-world photograph, not illustration.' },
      cinema_neon: { lead: 'Atmospheric night live-action cinema photograph, wet rain-slick asphalt mirroring vibrant cyan and magenta neon signs.', tail: 'Strictly photorealistic night photograph, not illustration.' },
      cinema_period: { lead: 'Lavish live-action historical period drama film still photograph, woven authentic costumes, warm flickering candlelight chiaroscuro.', tail: 'Strictly photorealistic live-action historical film still, not drawing.' },
      cinema_hdr: { lead: 'Ultra-crisp IMAX live-action blockbuster VFX film still photograph, sweeping epic scale, sharp micro-textures, balanced HDR light.', tail: 'Strictly photorealistic blockbuster cinema still, not cartoon.' },
      art_watercolor: { lead: 'Traditional hand-painted WATERCOLOR painting on textured cold-press cotton paper, translucent wet-on-wet pigment washes, soft bleeding blooms, visible paper grain.', tail: 'Strictly wet watercolor painting on textured paper, NOT photography, NOT digital cel shading, NOT 3D.' },
      art_oil: { lead: 'Dynamic narrative OIL PAINTING scene on canvas, bold visible impasto brushstrokes, rich oil paint texture, vivid storytelling composition.', tail: 'Hand-painted canvas oil painting with thick visible brushstrokes, wide scene framing showing full environment and bodies, NOT a portrait headshot, NOT a bust, NOT photography, NOT 3D.' },
      art_ink: { lead: 'Traditional East Asian monochrome sumi-e ink wash painting on fibrous hanji rice paper, expressive calligraphy brush strokes, organic ink bleed, vast poetic negative space.', tail: 'Strictly monochrome sumi-e ink painting on rice paper, NOT full-color digital art, NOT photography.' },
      art_concept: { lead: 'AAA film matte-painting digital concept art, sweeping atmospheric perspective, painterly textured brushwork, grand environmental scale.', tail: 'Strictly painterly concept art matte painting, visible brushstrokes, not raw photograph.' },
      art_pastel: { lead: 'Cozy hand-drawn CHALK SOFT PASTEL illustration on toothy toned paper, powdery dry-brush grain, gentle rounded matte color blocks.', tail: 'Strictly powdery chalk soft pastel artwork, NOT photography, NOT glossy digital art.' },
      genre_cyberpunk: { lead: 'Stylized futuristic cyberpunk neon digital illustration, towering holographic megacity, cybernetic techwear, vivid magenta and cyan glow.', tail: 'Strictly stylized cyberpunk neon digital painting.' },
      genre_postapoc: { lead: 'Gritty ruined post-apocalyptic survival concept painting, crumbling overgrown concrete towers, thick amber dust haze, weathered gear.', tail: 'Strictly desolate painterly post-apocalyptic illustration.' },
      genre_occult: { lead: 'Eerie supernatural occult mystery dark illustration, swirling ghostly fog, uncanny pale glow, haunting gothic shadows.', tail: 'Strictly haunting supernatural dark illustration.' },
      genre_wuxia: { lead: 'Epic Eastern wuxia martial fantasy painting, flowing silk robes, sweeping sword qi trails, misty karst ink mountains.', tail: 'Strictly flowing Eastern wuxia fantasy painting, not photo.' },
      genre_3d_clay: { lead: 'Stylized 3D animated CGI clay render, charming sculpted rounded miniature geometry, matte subsurface scattering materials, studio global illumination.', tail: 'Strictly stylized sculpted 3D CGI render, NOT flat 2D drawing, NOT raw photo.' },
    };
    const isTraditionalArt = ['art_oil', 'art_watercolor', 'art_ink', 'art_pastel'].includes(profile.id);
    const conflictRegex = isPhotoStyle
      ? /\b(cartoon|anime|webtoon|manhwa|cel[\s-]?shading|oil\s+painting|watercolor|sumi-e|impasto|2D\s+illustration)\b/gi
      : isTraditionalArt
        ? /\b(photorealistic|photojournalistic|photograph(?:y)?|live[\s-]?action|35mm(?:\s+film)?|DSLR|kodak|film\s+grain|camera\s+lens(?:es)?|digital\s+artwork|digital\s+illustration|illustrated\s+digital|webtoon|manhwa|anime|cel[\s-]?shading|comic\s+panel|3D\s+CGI)\b/gi
        : /\b(photorealistic|photojournalistic|photograph(?:y)?|live[\s-]?action|35mm(?:\s+film)?|DSLR|kodak|film\s+grain|camera\s+lens(?:es)?)\b/gi;
    const cleanCore = strippedCore
      .replace(/art\s*style\s*:\s*[^,;)\]]+/gi, ' ')
      .replace(conflictRegex, ' ')
      .replace(/,\s*,+/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
    const stylePack = CF_HIGH_WEIGHT_STYLE_MAP[profile.id] || { lead: `${profile.anchor}. ${profile.tokens}.`, tail: `${profile.antiDrift}.` };
    const cfRegenCue = options.forceFreshStaging
      ? 'FRESH NEW COMPOSITION: completely different camera angle, framing distance, and spatial staging.'
      : '';
    const maxCoreLen = Math.max(240, 1340 - stylePack.lead.length - stylePack.tail.length - cfRegenCue.length - 12);
    const cfPriorityPrompt = [stylePack.lead, cfRegenCue, cleanCore.slice(0, maxCoreLen), stylePack.tail]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    return await generateImageWithCloudflareSchnell(cfPriorityPrompt, budget, {
      seed: safeSeed,
      numSteps: options.isCharacterSheet ? 6 : 4,
      req: options.req,
    });
  }

  const fallbackTiers = TIER_FALLBACK_CHAIN[tier] || [tier];
  let submitJson: {
    id?: string;
    polling_url?: string;
    result?: { sample?: string };
  } | null = null;
  let effectiveTier: Tier = tier;
  let endpointUsed = resolveEndpointForTier(tier);
  let lastErrMsg = '';

  tierLoop: for (const candidateTier of fallbackTiers) {
    if (!budget.canConsume(2)) break;

    const endpointsToTry = [resolveEndpointForTier(candidateTier)];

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
  if (imageUrl.startsWith('data:')) {
    return await sha256Hex(imageUrl.slice(0, 65536));
  }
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
          : rawAction === 'AUTO_FILL_CHAR_DNA'
            ? 'AUTO_FILL_CHAR_DNA'
            : rawAction === 'VISION_LOCK_BODY'
              ? 'VISION_LOCK_BODY'
              : rawAction === 'COMPILE_CHAR_SPEC'
                ? 'COMPILE_CHAR_SPEC'
                : rawAction === 'VISION_LOCK_FACE'
                  ? 'VISION_LOCK_FACE'
                  : rawAction === 'CHARACTER_MASTER_SHEET' ||
                  rawAction === 'GENERATE_MASTER_SHEET'
                ? 'CHARACTER_MASTER_SHEET'
            : rawAction === 'RECAPTION_CHARACTER'
              ? 'RECAPTION_CHARACTER'
              : rawAction === 'TRANSLATE_CHARACTER_DNA'
                ? 'TRANSLATE_CHARACTER_DNA'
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
      const resolution: ImageResolution = '360p';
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
      const incomingSpec = bodyObj.precompiledSpec && typeof bodyObj.precompiledSpec === 'object'
        ? (bodyObj.precompiledSpec as Partial<CompiledCharacterSheetSpec>)
        : null;
      const compiledSpec: CompiledCharacterSheetSpec =
        incomingSpec && typeof incomingSpec.identityEn === 'string' && incomingSpec.identityEn.trim()
          ? {
              gender:
                incomingSpec.gender === 'FEMALE' || incomingSpec.gender === 'MALE'
                  ? incomingSpec.gender
                  : 'UNKNOWN',
              identityEn: stripKoreanAndClean(incomingSpec.identityEn),
              wardrobeEn: stripKoreanAndClean(String(incomingSpec.wardrobeEn || 'practical everyday clothing')),
              isDressLike: Boolean(incomingSpec.isDressLike),
            }
          : await compileCharacterSheetSpecWithGroq(
              {
                name: charName,
                role: charRole,
                identityPrompt,
                wardrobePrompt,
                backendPromptLock,
              },
              budget,
            );
      const sheetStyleProfile = getStyleProfile(body.imageStyleId);
      const baseSheetPrompt = buildCharacterSheetPrompt(
        sheetType,
        charName,
        compiledSpec,
        Boolean(refB64),
        sheetStyleProfile,
      );
      const variationNonce = Math.max(0, Math.trunc(Number(bodyObj.variationNonce ?? 0)));
      const sheetVariationPool = [
        'POSE TAKE A: upright composed posture, calm steady expression.',
        'POSE TAKE B: relaxed shoulders, slightly tilted head angle, steady neutral gaze.',
        'POSE TAKE C: balanced symmetrical stance, natural relaxed jaw and shoulders.',
        'POSE TAKE D: poised grounded posture, crisp clean silhouette against neutral gray studio wall.',
      ];
      const handsLock =
        sheetType === 'bodyFront' || sheetType === 'bodyBack'
          ? ' POSE AND HANDS: bare open hands hanging relaxed and straight down along the outer thighs. UNIFORM STUDIO LIGHTING: flat neutral daylight studio lighting across every shot.'
          : ' UNIFORM STUDIO LIGHTING: flat neutral daylight studio lighting across every shot.';
      const variationTag =
        variationNonce > 0
          ? `${sheetVariationPool[variationNonce % sheetVariationPool.length]} `
          : '';
      const sheetPrompt = `${variationTag}${baseSheetPrompt}${handsLock}`;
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
          req,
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

    if (normalizedAction === 'AUTO_FILL_CHAR_DNA') {
      const budget = new SubrequestBudget(8);
      const charName = String(bodyObj.characterName ?? '인물').trim();
      const charRole = String(bodyObj.role ?? '').trim();
      const identityPrompt = String(bodyObj.identityPrompt ?? '').trim();
      const wardrobePrompt = String(bodyObj.wardrobePrompt ?? '').trim();
      const styleName = String(bodyObj.styleName ?? '웹툰').trim();
      const existingKo = normalizeDnaFields((bodyObj.existingDnaKo ?? {}) as Record<string, unknown>);
      const groqKey = getGroqApiKey();
      let filledKo = existingKo;
      if (groqKey && budget.canConsume(1)) {
        try {
          budget.consume('groq_auto_fill_dna_9');
          const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(9000),
            body: JSON.stringify({
              model: 'llama-3.1-8b-instant',
              temperature: 0.2,
              max_tokens: 750,
              response_format: { type: 'json_object' },
              messages: [
                {
                  role: 'system',
                  content:
                    '당신은 웹툰 캐릭터 시트 디자이너입니다. 이미 채워져 있는 existingDnaKo 항목은 절대 수정하거나 덮어쓰지 말고 그대로 유지하고, 비어 있는 항목만 캐릭터 설정과 화풍에 맞춰 구체적이고 시각적인 한국어로 자연스럽게 채우세요. 비시각적인 성격/버릇 묘사는 제외하고, 국적을 임의로 한국인으로 단정하지 마세요. 수염·안경·소품 언급이 없으면 groomingProps에 [수염 없는 깔끔한 턱, 안경 없음, 양손 빈손]을 채우고, 40~50대는 백발 언급이 없으면 [짧은 검은 머리(새치 약간)]를 우선하세요. 상의·아우터(topOuterOutfit)와 하의·신발(bottomShoesOutfit)은 색상과 품목을 정확히 분리해 적으세요. 순수 JSON 9개 키만 출력: genderAge, ethnicityTone, faceFeatures, hairStyleColor, groomingProps, bodyBuild, topOuterOutfit, bottomShoesOutfit, artStyle.',
                },
                {
                  role: 'user',
                  content: JSON.stringify({
                    characterName: charName,
                    role: charRole,
                    stage1Setting: identityPrompt,
                    wardrobeSetting: wardrobePrompt,
                    selectedStyle: styleName,
                    existingDnaKo: existingKo,
                  }),
                },
              ],
            }),
          });
          if (res.ok) {
            const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
            const raw = String(data.choices?.[0]?.message?.content || '').replace(/```json|```/gi, '').trim();
            const candidate = normalizeDnaFields(JSON.parse(raw) as Record<string, unknown>);
            filledKo = {
              genderAge: existingKo.genderAge || candidate.genderAge,
              ethnicityTone: existingKo.ethnicityTone || candidate.ethnicityTone,
              faceFeatures: existingKo.faceFeatures || candidate.faceFeatures,
              hairStyleColor: existingKo.hairStyleColor || candidate.hairStyleColor,
              groomingProps: existingKo.groomingProps || candidate.groomingProps,
              bodyBuild: existingKo.bodyBuild || candidate.bodyBuild,
              topOuterOutfit: existingKo.topOuterOutfit || candidate.topOuterOutfit,
              bottomShoesOutfit: existingKo.bottomShoesOutfit || candidate.bottomShoesOutfit,
              artStyle: existingKo.artStyle || styleName || candidate.artStyle,
            };
          }
        } catch {
          // keep existingKo
        }
      }
      if (!filledKo.artStyle) filledKo.artStyle = styleName;
      const dnaEn = await translateDnaKoToEn(filledKo, budget);
      return NextResponse.json({ dnaKo: filledKo, dnaEn });
    }

    if (normalizedAction === 'COMPILE_CHAR_SPEC') {
      const budget = new SubrequestBudget(6);
      const charName = String(bodyObj.characterName ?? 'Character').trim() || 'Character';
      const charRole = String(bodyObj.role ?? '').trim();
      const identityPrompt = String(bodyObj.identityPrompt ?? '').trim();
      const wardrobePrompt = String(bodyObj.wardrobePrompt ?? '').trim();
      const backendPromptLock = String(bodyObj.backendPromptLock ?? '').trim();
      const rawDnaKo = bodyObj.dnaKo ? normalizeDnaFields(bodyObj.dnaKo as Record<string, unknown>) : null;
      if (rawDnaKo && Object.values(rawDnaKo).some((v) => String(v || '').trim().length > 0)) {
        const dnaEn = await translateDnaKoToEn(rawDnaKo, budget);
        const genderDetected = detectCharGender(`${rawDnaKo.genderAge} ${charRole} ${identityPrompt}`);
        const idParts = [
          dnaEn.ethnicityTone,
          dnaEn.genderAge,
          dnaEn.bodyBuild,
          dnaEn.hairStyleColor,
          dnaEn.faceFeatures,
          dnaEn.groomingProps,
        ].filter(Boolean);
        const wardParts = [dnaEn.topOuterOutfit, dnaEn.bottomShoesOutfit].filter(Boolean);
        const lowerW = wardParts.join(' ').toLowerCase();
        return NextResponse.json({
          spec: {
            gender: genderDetected,
            identityEn: idParts.join(', ') || 'consistent adult character',
            wardrobeEn: wardParts.join(', ') || 'practical everyday outfit',
            isDressLike: ['dress', 'gown', 'skirt', 'hanbok'].some((w) => lowerW.includes(w)),
          },
        });
      }
      const spec = await compileCharacterSheetSpecWithGroq(
        {
          name: charName,
          role: charRole,
          identityPrompt,
          wardrobePrompt,
          backendPromptLock,
        },
        budget,
      );
      const ageMatch = `${identityPrompt} ${charRole}`.match(/(\d{2})\s*세|(\d{1})0대/);
      const ageNum = ageMatch?.[1] ? Number(ageMatch[1]) : ageMatch?.[2] ? Number(ageMatch[2]) * 10 + 5 : 0;
      const hasWhiteHairCue = /(백발|흰머리|은발|white hair|gray hair|grey hair|노인|할아버지|할머니)/i.test(`${identityPrompt} ${wardrobePrompt}`);
      const ageGuard =
        ageNum >= 40 && ageNum <= 59 && !hasWhiteHairCue
          ? `, natural age ${ageNum} adult, mostly dark black hair`
          : '';
      return NextResponse.json({
        spec: {
          ...spec,
          identityEn: `${spec.identityEn}${ageGuard}, bare relaxed empty hands`.trim(),
        },
      });
    }

    if (normalizedAction === 'VISION_LOCK_BODY') {
      const budget = new SubrequestBudget(8);
      const imageDataUrl = String(bodyObj.imageDataUrl ?? '').trim();
      if (!imageDataUrl) return NextResponse.json({ outfitLockEn: '', engine: 'none' });
      const ai = getCloudflareAiBinding(req);
      if (!ai) return NextResponse.json({ outfitLockEn: '', engine: 'no_ai_binding' });
      const bodyLockPrompt = 'Describe ONLY the exact visible clothing and footwear in this full-body image in ONE concise English phrase (max 28 words): exact outer vest/jacket color and fabric, exact inner shirt color/sleeves, exact trousers/skirt color and style, exact shoes color. Ignore hands and background.';
      const imageBytes = dataUrlToByteArray(imageDataUrl);
      try {
        const rawResult = await runCfAiWithAccount2Fallback(
          req,
          ai,
          FLASH_VISION_CAPTION_MODEL,
          {
            prompt: bodyLockPrompt,
            image: imageBytes,
            max_tokens: 100,
          },
          budget,
          CF_NEURON_COST_TEXT,
          'cf_ai_vision_lock_body',
        );
        const rawText = typeof rawResult === 'string' ? rawResult : String((rawResult as { response?: unknown })?.response ?? '');
        const cleaned = stripKoreanAndClean(rawText.replace(/\*\*/g, '').replace(/\n+/g, ' ')).slice(0, 220);
        return NextResponse.json({ outfitLockEn: cleaned, engine: FLASH_VISION_CAPTION_MODEL });
      } catch {
        return NextResponse.json({ outfitLockEn: '', engine: `${FLASH_VISION_CAPTION_MODEL}_error` });
      }
    }

    if (normalizedAction === 'VISION_LOCK_FACE') {
      const budget = new SubrequestBudget(8);
      const imageDataUrl = String(bodyObj.imageDataUrl ?? '').trim();
      if (!imageDataUrl) {
        return NextResponse.json({ visualLockEn: '', engine: 'none' });
      }
      const ai = getCloudflareAiBinding(req);
      if (!ai) {
        return NextResponse.json({ visualLockEn: '', engine: 'no_ai_binding' });
      }
      const lockPrompt = 'Describe ONLY the visible face, hair, and shirt collar in ONE concise English phrase (max 28 words): hair color and hairstyle, face shape, facial hair or clean-shaven, and exact upper shirt color. Do not mention hands, objects, or background.';
      const imageBytes = dataUrlToByteArray(imageDataUrl);
      const runLock = async () => {
        return await runCfAiWithAccount2Fallback(
          req,
          ai,
          FLASH_VISION_CAPTION_MODEL,
          {
            prompt: lockPrompt,
            image: imageBytes,
            max_tokens: 120,
          },
          budget,
          CF_NEURON_COST_TEXT,
          'cf_ai_vision_lock_face',
        );
      };
      try {
        let rawResult: unknown;
        try {
          rawResult = await runLock();
        } catch (err) {
          const lower = (err instanceof Error ? err.message : String(err)).toLowerCase();
          if (lower.includes('agree') || lower.includes('license') || lower.includes('accept') || lower.includes('5016')) {
            budget.consume('cf_ai_vision_lock_agree');
            try {
              await ai.run(FLASH_VISION_CAPTION_MODEL, { prompt: 'agree' });
            } catch (agreeErr) {
              const agreeMsg = (agreeErr instanceof Error ? agreeErr.message : String(agreeErr)).toLowerCase();
              if (!agreeMsg.includes('5016') && !agreeMsg.includes('thank you for agreeing')) {
                throw agreeErr;
              }
            }
            rawResult = await runLock();
          } else {
            throw err;
          }
        }
        const rawText = typeof rawResult === 'string' ? rawResult : String((rawResult as { response?: unknown })?.response ?? '');
        const cleaned = stripKoreanAndClean(rawText.replace(/\*\*/g, '').replace(/\n+/g, ' ')).slice(0, 260);
        return NextResponse.json({ visualLockEn: cleaned, engine: FLASH_VISION_CAPTION_MODEL });
      } catch {
        return NextResponse.json({ visualLockEn: '', engine: `${FLASH_VISION_CAPTION_MODEL}_error` });
      }
    }

    if (normalizedAction === 'CHARACTER_MASTER_SHEET') {
      const budget = new SubrequestBudget(30);
      const resolution: ImageResolution = '360p';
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
      const sheetStyleProfile = getStyleProfile(body.imageStyleId);
      const sheetPrompt = buildMasterCharacterSheetPrompt(
        charName,
        compiledSpec,
        sheetStyleProfile,
      );

      const generated = await generateCutImageWithBfl(
        tier,
        resolution,
        `[LANDSCAPE_16_9] ${sheetPrompt}`,
        budget,
        {
          imageStyleId: body.imageStyleId,
          seed: sheetSeed,
          isCharacterSheet: true,
          req,
        },
      );

      let imageDataUrl = generated.imageUrl;
      if (!imageDataUrl.startsWith('data:') && budget.canConsume(1)) {
        budget.consume('fetch_master_sheet_for_caption');
        const imgRes = await fetch(imageDataUrl);
        if (imgRes.ok) {
          const bytes = new Uint8Array(await imgRes.arrayBuffer());
          const mime = imgRes.headers.get('content-type') || 'image/jpeg';
          imageDataUrl = `data:${mime};base64,${bytesToBase64Chunked(bytes)}`;
        }
      }

      const { dnaKo, engine: captionEngine } = await extractCharacterDnaByMode(
        tier,
        imageDataUrl,
        budget,
        req,
      );
      const dnaEn = await translateDnaKoToEn(dnaKo, budget);

      return NextResponse.json({
        imageUrl: generated.imageUrl,
        imageDataUrl,
        dnaKo,
        dnaEn,
        captionEngine,
        ensCost: CHAR_SHEET_ENS_COST[tier],
        tier: generated.effectiveTier,
        requestedTier: generated.requestedTier,
        endpointUsed: generated.endpointUsed,
        resolution,
        usedPrompt: sheetPrompt,
        subrequestsUsed: budget.getUsed(),
      });
    }

    if (normalizedAction === 'RECAPTION_CHARACTER') {
      const budget = new SubrequestBudget(10);
      const imageDataUrl = String(bodyObj.imageDataUrl ?? '').trim();
      if (!imageDataUrl) {
        return NextResponse.json(
          { error: '재묘사할 캐릭터 시트 이미지가 없습니다.' },
          { status: 400 },
        );
      }
      const { dnaKo, engine: captionEngine } = await extractCharacterDnaByMode(
        tier,
        imageDataUrl,
        budget,
        req,
      );
      const dnaEn = await translateDnaKoToEn(dnaKo, budget);
      return NextResponse.json({ dnaKo, dnaEn, captionEngine });
    }

    if (normalizedAction === 'TRANSLATE_CHARACTER_DNA') {
      const budget = new SubrequestBudget(5);
      const dnaKo = normalizeDnaFields(
        (bodyObj.dnaKo ?? {}) as Record<string, unknown>,
      );
      const dnaEn = await translateDnaKoToEn(dnaKo, budget);
      return NextResponse.json({ dnaKo, dnaEn });
    }

    if (normalizedAction === 'CUT_IMAGE') {
      const budget = new SubrequestBudget(42);
      const resolution: ImageResolution =
        body.resolution === '720p' ? '720p' : '360p';
      const rawPrompt = String(body.prompt || body.visualPrompt || '').trim();
      const beatText = String(bodyObj.beatText ?? '').trim();
      const incomingSlotSpec = normalizeSlotVisualSpec(bodyObj.slotSpec);
      const slotSpecStale = Boolean(bodyObj.slotSpecStale);
      const availableCharacters = Array.isArray(bodyObj.availableCharacterNames)
        ? bodyObj.availableCharacterNames
            .map((item) => {
              const o: Record<string, unknown> = item && typeof item === 'object' ? (item as Record<string, unknown>) : { name: item };
              return {
                name: String(o.name ?? '').trim(),
                role: String(o.role ?? '').trim(),
                genderAge: String(o.genderAge ?? '').trim(),
              };
            })
            .filter((c) => Boolean(c.name))
        : [];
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

      const referenceImageBase64 =
        typeof bodyObj.referenceImageBase64 === 'string'
          ? bodyObj.referenceImageBase64
          : '';
      const explicitDnaEn = String(bodyObj.characterDnaEn ?? '').trim();

      if (!rawPrompt && !beatText) {
        return NextResponse.json(
          { error: '프롬프트가 비어 있습니다.' },
          { status: 400 },
        );
      }

      const styleProfile = getStyleProfile(body.imageStyleId);

      let activeSlotSpec: SlotVisualSpec | null = null;
      let slotSpecSource: 'cached_slot_spec' | 'groq_slot_spec' | 'legacy_fallback' = 'legacy_fallback';
      if (incomingSlotSpec && !slotSpecStale) {
        activeSlotSpec = incomingSlotSpec;
        slotSpecSource = 'cached_slot_spec';
      } else if (beatText) {
        activeSlotSpec = await compileSlotSpecFromKoreanBeatWithGroq(
          {
            beatText,
            styleProfile,
            availableCharacters,
            cutIndex,
            slotIndex,
            variationIndex,
          },
          budget,
        );
        if (activeSlotSpec) slotSpecSource = 'groq_slot_spec';
      }

      const beatLower = beatText.toLowerCase();
      const femaleCueWords = ['소피아', '그녀', '여인', '여자', '여성', '아내', '딸', '어머니', '엄마', '소녀', '숙녀', '미녀', '누나', '언니', '여동생'];
      const maleCueWords = ['줄리앙', '그가', '그는', '그의', '남자', '남성', '남편', '아버지', '아빠', '아들', '소년', '형사', '회장', '실장', '팀장', '부장', '마동식', '동식'];
      const pluralSpyWords = ['두 스파이', '둘이', '함께', '서로', '마주'];
      const objectOnlyWords = ['시스템', '센서', '경보장치', '경보기', '경보', '알람', '사이렌', '붉은 빛', '불빛', '경고등', '모니터', '화면', '해독기', '자물쇠', '잠금장치', '잠금', '버튼', '패널', '제어판', '음성 암호', '회로', '배선', '도어락', '구두', '신발', '하수구', '빗물', '물웅덩이', '보도블록'];
      const hasFemaleInBeat = femaleCueWords.some((k) => beatLower.includes(k)) || /\b(sophia|sofia|woman|female|lady|she|her)\b/i.test(beatLower);
      const hasMaleInBeat = maleCueWords.some((k) => beatLower.includes(k)) || /\b(julian|julien|man|male|he|his)\b/i.test(beatLower);
      const hasPluralInBeat = pluralSpyWords.some((k) => beatLower.includes(k));
      const isObjectBeat = !hasFemaleInBeat && !hasMaleInBeat && !hasPluralInBeat && objectOnlyWords.some((k) => beatLower.includes(k));
      const effectiveDnaEnForBeat = isObjectBeat ? '' : explicitDnaEn.replace(/,?\s*art\s*style\s*:\s*[^,;)\]]+/gi, '').trim();
      const effectiveRosterForBeat = isObjectBeat ? '' : characterRoster;
      const effectiveActionForBeat = isObjectBeat ? '' : actionDesc;
      const effectiveDialogueForBeat = isObjectBeat ? '' : dialogueText;
      const effectiveSceneContext = isObjectBeat ? '' : sceneContext;
      const finalIsObjectBeat = activeSlotSpec
        ? activeSlotSpec.sceneType === 'OBJECT' || activeSlotSpec.sceneType === 'ENVIRONMENT'
        : isObjectBeat;
      const finalRefB64 = finalIsObjectBeat ? '' : referenceImageBase64;

      // 1) 화자/행위자-소품 주체 바인딩 구조화 (slotSpec 활성 시 정규식 추측 우회)
      const actorPropBinding = activeSlotSpec
        ? { bindingDirective: activeSlotSpec.propOwnerEn ? `STRICT PROP OWNERSHIP: ${activeSlotSpec.propOwnerEn}` : '' }
        : extractActorPropBindings(
        beatText,
        effectiveActionForBeat,
        effectiveRosterForBeat,
      );

      // 2) 영문 연출 프롬프트 컴파일 (slotSpec 있으면 0회 추가호출로 즉시 조립, 미존재 시에만 레거시 폴백)
      const compiled = activeSlotSpec
        ? {
            prompt: buildPromptFromSlotSpec(
              activeSlotSpec,
              finalIsObjectBeat ? '' : effectiveDnaEnForBeat || effectiveRosterForBeat,
              variationIndex,
              styleProfile.isPhoto,
            ),
            compiler: 'groq' as const,
          }
        : await compileEnglishVisualPromptWithGroq(
        {
          rawPrompt,
          beatText,
          dialogue: effectiveDialogueForBeat,
          actionDesc: effectiveActionForBeat,
          expressionDesc,
          cameraAngle,
          sfx: sfxText,
          bgmMood: bgmMoodText,
          styleAnchor: styleProfile.anchor,
          styleProfile,
          sceneContext: effectiveSceneContext,
          cutIndex,
          slotIndex,
          variationIndex,
          characterRoster: effectiveRosterForBeat,
          actorPropBinding,
        },
        budget,
      );

      const englishRoster = effectiveDnaEnForBeat
        ? stripKoreanAndClean(effectiveDnaEnForBeat)
        : !/[가-힣]/.test(effectiveRosterForBeat) && effectiveRosterForBeat.trim()
          ? stripKoreanAndClean(effectiveRosterForBeat)
          : translateCharacterRosterToEnglish(effectiveRosterForBeat);
      // (성별 및 오브젝트 단독 비트 판별은 Groq 컴파일 이전 단계에서 단어 경계 정규식으로 사전 처리 완료)
      const beatCastLock = isObjectBeat
        ? 'STILL-LIFE OBJECT ONLY: extreme macro close-up of the mechanical device, glowing crimson sensor light, screen, or control panel with zero people.'
        : hasFemaleInBeat && !hasMaleInBeat && !hasPluralInBeat
          ? 'SUBJECT: exactly 1 woman alone, solo female focus.'
          : hasMaleInBeat && !hasFemaleInBeat && !hasPluralInBeat
            ? 'SUBJECT: exactly 1 man alone, solo male focus.'
            : hasFemaleInBeat && (hasMaleInBeat || hasPluralInBeat)
              ? 'SUBJECT: exactly two people, 1 man and 1 woman together, completely contrasting genders and clothing.'
              : hasPluralInBeat
                ? 'SUBJECT: exactly two people, 1 man and 1 woman spies together.'
                : '';
      const actionLeadPrompt = compiled.prompt;
      const rosterAnchor = englishRoster
        ? `DISTINCT CHARACTERS (never clone faces, preserve exact contrasting ages and outfits): ${englishRoster}. `
        : 'STILL-LIFE MACRO OBJECT DETAIL SHOT (close-up surface texture, raindrops, puddles, reflections, and physical objects only). ';
      const propAnchor = actorPropBinding.bindingDirective
        ? `${actorPropBinding.bindingDirective} `
        : '';
      const candidCue = englishRoster ? 'Candid mid-action narrative moment, natural off-guard body language, never posing for a portrait. ' : '';
      const deterministicActorTokens = isObjectBeat
        ? 'STILL-LIFE MACRO OBJECT DETAIL: uninhabited scene focusing strictly on the exact physical object, environment surface, texture, and lighting described in the beat, zero human presence.'
        : effectiveDnaEnForBeat
          ? `[IDENTITY CORE: ${stripKoreanAndClean(effectiveDnaEnForBeat)}]`
          : rosterAnchor;
      const lockedPrompt = activeSlotSpec
        ? compiled.prompt
        : `${beatCastLock} ${deterministicActorTokens} ${actionLeadPrompt}`;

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
          referenceImageBase64: finalRefB64,
          seed: activeSeed,
          forceFreshStaging,
          isCharacterSheet: false,
          req,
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
            referenceImageBase64: finalRefB64,
            seed: activeSeed,
            forceFreshStaging: true,
            req,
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
        promptCompiler: activeSlotSpec ? slotSpecSource : compiled.compiler,
        slotSpec: activeSlotSpec,
        slotSpecSource,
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
    if (message.startsWith('CF_NEURON_LIMIT_REACHED:') || message.startsWith('CF_NEURON_4006_LOCKED:')) {
      return NextResponse.json(
        { error: message.replace(/^CF_NEURON_(LIMIT_REACHED|4006_LOCKED):\s*/, ''), code: 'CF_NEURON_DAILY_LIMIT' },
        { status: 429 },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
