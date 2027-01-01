import type {
  CharacterDnaFieldKey,
  CharacterDnaFields,
  ImageResolution,
  Tier,
} from '@/types/storyboard';

export type { CharacterDnaFieldKey, CharacterDnaFields };

/** 2.1 이미지 생성 모델 라인업 고정 (단일 라우팅 테이블) */
export const IMAGE_MODEL_ROUTES: Record<
  Tier,
  {
    provider: 'cloudflare_ai' | 'bfl';
    model: string;
    endpoint: string;
    label: string;
  }
> = {
  FLASH: {
    provider: 'cloudflare_ai',
    model: '@cf/black-forest-labs/flux-1-schnell',
    endpoint: 'CF_AI_BINDING',
    label: 'FLASH · flux-1-schnell',
  },
  PRO: {
    provider: 'bfl',
    model: 'flux-2-klein-4b',
    endpoint: 'https://api.bfl.ai/v1/flux-2-klein-4b',
    label: 'PRO · flux-2-klein-4b',
  },
  ULTRA: {
    provider: 'bfl',
    model: 'flux-kontext-pro',
    endpoint: 'https://api.bfl.ai/v1/flux-kontext-pro',
    label: 'ULTRA · flux-kontext-pro',
  },
};

/** 2.2 FLASH 모드 전용 역추출 캡셔닝 비전 모델 (텍스트 전용 Qwen 제외) */
export const FLASH_VISION_CAPTION_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';

/** 2.4 캐릭터 레지스트리 4컷 통합 시트 + 역추출 캡셔닝 엔스 비용 (정수) */
export const CHAR_SHEET_ENS_COST: Record<Tier, number> = {
  FLASH: 100,
  PRO: 200,
  ULTRA: 300,
};

export const CHAR_SHEET_ENS_ACTION_KEY: Record<
  Tier,
  'char_sheet_flash' | 'char_sheet_pro' | 'char_sheet_ultra'
> = {
  FLASH: 'char_sheet_flash',
  PRO: 'char_sheet_pro',
  ULTRA: 'char_sheet_ultra',
};

/** 2.6 2영역(웹툰) 기본 해상도 */
export const DEFAULT_STORYBOARD_RESOLUTION: ImageResolution = '360p';

/** 2.5 확장 9항목 한글 DNA 메타 정의 */
export const CHARACTER_DNA_FIELD_META: ReadonlyArray<{
  key: CharacterDnaFieldKey;
  label: string;
  placeholder: string;
}> = [
  { key: 'genderAge', label: '1. 성별·나이', placeholder: '예: 55세 중년 남성 (노인 아닌 50대 중반)' },
  { key: 'ethnicityTone', label: '2. 국적·인종·피부톤', placeholder: '예: 한국인, 약간 붉은기 도는 거친 피부톤' },
  { key: 'faceFeatures', label: '3. 얼굴형·눈·코·입', placeholder: '예: 둥글고 투박한 얼굴, 짙은 눈썹, 굵은 목' },
  { key: 'hairStyleColor', label: '4. 헤어스타일·색상', placeholder: '예: 짧은 검은색 머리 (백발 아님)' },
  { key: 'groomingProps', label: '5. 수염·안경·소품(특징)', placeholder: '예: 수염 없는 깔끔한 턱, 안경 없음, 양손 빈손' },
  { key: 'bodyBuild', label: '6. 체형', placeholder: '예: 어깨 넓고 배가 크게 나온 비만 체형' },
  { key: 'topOuterOutfit', label: '7. 상의·아우터(색·소재)', placeholder: '예: 낡은 짙은 회색 방탄조끼 + 회색 반팔 셔츠' },
  { key: 'bottomShoesOutfit', label: '8. 하의·신발(색·소재)', placeholder: '예: 진회색 카고 작업 바지 + 검은 안전화' },
  { key: 'artStyle', label: '9. 화풍(고정 시각 요소)', placeholder: '예: 한국형 웹툰 일러스트 또는 35mm 시네마틱' },
];

function cleanFieldText(val: unknown): string {
  return String(val ?? '')
    .replace(/\*\*/g, '')
    .replace(/^\s*[-*•]+\s*/, '')
    .trim();
}

export function makeEmptyDna(): CharacterDnaFields {
  return {
    genderAge: '',
    ethnicityTone: '',
    faceFeatures: '',
    hairStyleColor: '',
    groomingProps: '',
    bodyBuild: '',
    topOuterOutfit: '',
    bottomShoesOutfit: '',
    artStyle: '',
  };
}

export function normalizeDnaFields(
  raw?: Partial<CharacterDnaFields> | Partial<Record<string, unknown>> | null,
): CharacterDnaFields {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const legacyOutfit = cleanFieldText(obj.signatureOutfit);
  const topOuter = cleanFieldText(obj.topOuterOutfit) || legacyOutfit;
  return {
    genderAge: cleanFieldText(obj.genderAge),
    ethnicityTone: cleanFieldText(obj.ethnicityTone),
    faceFeatures: cleanFieldText(obj.faceFeatures),
    hairStyleColor: cleanFieldText(obj.hairStyleColor),
    groomingProps: cleanFieldText(obj.groomingProps),
    bodyBuild: cleanFieldText(obj.bodyBuild),
    topOuterOutfit: topOuter,
    bottomShoesOutfit: cleanFieldText(obj.bottomShoesOutfit),
    artStyle: cleanFieldText(obj.artStyle),
  };
}

export function hasAnyDnaValue(dna?: CharacterDnaFields | null): boolean {
  if (!dna) return false;
  return CHARACTER_DNA_FIELD_META.some((m) => String(dna[m.key] ?? '').trim().length > 0);
}

export function hasMissingDnaFields(dna?: CharacterDnaFields | null): boolean {
  if (!dna) return true;
  return CHARACTER_DNA_FIELD_META.some((m) => String(dna[m.key] ?? '').trim().length === 0);
}

export function serializeDnaKoForSpec(dnaKo?: CharacterDnaFields | null): string {
  if (!dnaKo) return '';
  return CHARACTER_DNA_FIELD_META.map((m) => {
    const val = String(dnaKo[m.key] ?? '').trim();
    return val ? `${m.label}: ${val}` : '';
  })
    .filter(Boolean)
    .join(' | ');
}

export function serializeDnaEnForPrompt(
  name: string,
  dnaEn?: CharacterDnaFields | null,
): string {
  if (!dnaEn) return name;
  const outfit = [dnaEn.topOuterOutfit, dnaEn.bottomShoesOutfit]
    .map((v) => String(v || '').trim())
    .filter(Boolean)
    .join(', ');
  const parts = [
    dnaEn.ethnicityTone,
    dnaEn.genderAge,
    dnaEn.bodyBuild,
    dnaEn.hairStyleColor,
    dnaEn.faceFeatures,
    dnaEn.groomingProps,
    outfit ? `wearing ${outfit}` : '',
    dnaEn.artStyle ? `art style: ${dnaEn.artStyle}` : '',
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  return parts.length > 0 ? `${name} (${parts.join(', ')})` : name;
}