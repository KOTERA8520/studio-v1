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

/** 2.4 캐릭터 레지스트리 1컷 통합 시트 + 역추출 캡셔닝 엔스 비용 (정수) */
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

/** 2.5 항목별 한글 DNA 메타 정의 */
export const CHARACTER_DNA_FIELD_META: ReadonlyArray<{
  key: CharacterDnaFieldKey;
  label: string;
  placeholder: string;
}> = [
  { key: 'genderAge', label: '성별·나이', placeholder: '예: 20대 후반 한국인 남성' },
  { key: 'faceFeatures', label: '얼굴형·눈·코·입 특징', placeholder: '예: 날카로운 턱선, 짙은 눈썹, 차분한 입술' },
  { key: 'hairStyleColor', label: '헤어스타일·색상', placeholder: '예: 자연스럽게 흐트러진 흑발 웨이브' },
  { key: 'bodyBuild', label: '체형', placeholder: '예: 슬림하고 탄탄한 모델 체형, 넓은 어깨' },
  { key: 'signatureOutfit', label: '시그니처 의상·색상', placeholder: '예: 블랙 슬림 수트, 흰 셔츠, 검은 넥타이, 은색 타이핀' },
  { key: 'artStyle', label: '화풍(고정 시각 요소)', placeholder: '예: 수채화 질감이 살아있는 세밀한 한국형 웹툰 일러스트' },
];

export function makeEmptyDna(): CharacterDnaFields {
  return {
    genderAge: '',
    faceFeatures: '',
    hairStyleColor: '',
    bodyBuild: '',
    signatureOutfit: '',
    artStyle: '',
  };
}

export function normalizeDnaFields(
  raw?: Partial<CharacterDnaFields> | Partial<Record<string, unknown>> | null,
): CharacterDnaFields {
  const obj = (raw ?? {}) as Record<string, unknown>;
  return {
    genderAge: String(obj.genderAge ?? '').trim(),
    faceFeatures: String(obj.faceFeatures ?? '').trim(),
    hairStyleColor: String(obj.hairStyleColor ?? '').trim(),
    bodyBuild: String(obj.bodyBuild ?? '').trim(),
    signatureOutfit: String(obj.signatureOutfit ?? '').trim(),
    artStyle: String(obj.artStyle ?? '').trim(),
  };
}

export function hasAnyDnaValue(dna?: CharacterDnaFields | null): boolean {
  if (!dna) return false;
  return Boolean(
    dna.genderAge.trim() ||
      dna.faceFeatures.trim() ||
      dna.hairStyleColor.trim() ||
      dna.bodyBuild.trim() ||
      dna.signatureOutfit.trim() ||
      dna.artStyle.trim(),
  );
}

export function serializeDnaEnForPrompt(
  name: string,
  dnaEn?: CharacterDnaFields | null,
): string {
  if (!dnaEn) return name;
  const parts = [
    dnaEn.genderAge,
    dnaEn.faceFeatures,
    dnaEn.hairStyleColor,
    dnaEn.bodyBuild,
    dnaEn.signatureOutfit ? `wearing ${dnaEn.signatureOutfit}` : '',
    dnaEn.artStyle ? `art style: ${dnaEn.artStyle}` : '',
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  return parts.length > 0 ? `${name} (${parts.join(', ')})` : name;
}