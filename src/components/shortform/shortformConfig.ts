import type { ModelTier } from '@/types/studio';

export const MIN_REQUIRED_WEBTOON_CUTS = 15;
export const SHORTFORM_CLIP_COUNT = 6;
export const GOOGLE_FLOW_URL = 'https://flow.google.com';

export interface PromptTierSpec {
  tier: ModelTier;
  costEns: number;
  engineLabel: string;
  badgeClass: string;
}

export const PROMPT_TIER_SPECS: Record<ModelTier, PromptTierSpec> = {
  FLASH: {
    tier: 'FLASH',
    costEns: 10,
    engineLabel: 'Groq 고속',
    badgeClass: 'border-emerald-500/70 bg-emerald-950/60 text-emerald-200',
  },
  PRO: {
    tier: 'PRO',
    costEns: 50,
    engineLabel: 'Gemini Flash',
    badgeClass: 'border-blue-500/70 bg-blue-950/60 text-blue-200',
  },
  ULTRA: {
    tier: 'ULTRA',
    costEns: 150,
    engineLabel: 'Gemini Helium',
    badgeClass: 'border-amber-500/70 bg-amber-950/60 text-amber-200',
  },
};

// ===== 동영상 시각 모드 (4대 계열 · 15종) =====
export interface VideoStyleOption {
  id: string;
  category: string;
  label: string;
  descKo: string;
  promptEn: string;
  antiDriftEn: string;
}

export interface VideoStyleGroup {
  category: string;
  items: VideoStyleOption[];
}

export const VIDEO_STYLE_GROUPS: VideoStyleGroup[] = [
  {
    category: '1. 실사 & 영화 계열 (Realistic & Cinematic)',
    items: [
      {
        id: 'cinematic_film',
        category: '1. 실사 & 영화 계열',
        label: '시네마틱 / 영화 모드 (Cinematic / Film)',
        descKo: '영화 같은 조명, 색감, 피사계 심도(아웃포커싱)가 적용된 고품질 실사 스타일입니다.',
        promptEn:
          'Cinematic live-action film mode, dramatic movie lighting, rich filmic color grading, shallow depth of field bokeh, 35mm cinema lens aesthetics, smooth theatrical camera movement',
        antiDriftEn: 'strictly live-action cinema footage, not 2D cartoon, not flat painting',
      },
      {
        id: 'photorealistic',
        category: '1. 실사 & 영화 계열',
        label: '포토리얼리스틱 (Photorealistic)',
        descKo: '꾸밈없는 실제 카메라 촬영본처럼 자연스러운 질감과 빛을 구현합니다.',
        promptEn:
          'Photorealistic raw real-world camera footage, natural unpolished ambient lighting, authentic skin and fabric micro-textures, lifelike physics, documentary realism',
        antiDriftEn: 'strictly photorealistic live-action video, not stylized illustration or CGI',
      },
      {
        id: 'vintage_film',
        category: '1. 실사 & 영화 계열',
        label: '빈티지 / 레트로 필름 (Vintage / VHS / Analog Film)',
        descKo: '80~90년대 캠코더, 필름 카메라 특유의 노이즈와 바랜 색감을 재현합니다.',
        promptEn:
          'Vintage 1980s-1990s analog VHS and retro film camcorder style, faded warm nostalgic color palette, subtle analog film grain and scanline texture, soft halation glow',
        antiDriftEn: 'strictly retro analog film video look, not crisp sterile modern digital',
      },
      {
        id: 'film_noir',
        category: '1. 실사 & 영화 계열',
        label: '필름 누아르 (Film Noir)',
        descKo: '강한 명암 대비와 흑백 톤을 강조한 고전 스릴러 영화 스타일입니다.',
        promptEn:
          'Classic Film Noir thriller cinematography, stark high-contrast black and white monochrome tone, dramatic chiaroscuro shadows, Venetian blind rim light, moody rain-slick tension',
        antiDriftEn: 'strictly monochrome high-contrast film noir, not bright saturated color',
      },
    ],
  },
  {
    category: '2. 애니메이션 & 그래픽 계열 (Animation & Graphic)',
    items: [
      {
        id: 'anime_2d',
        category: '2. 애니메이션 & 그래픽 계열',
        label: '2D 애니메이션 / 재패니메이션 (2D Anime)',
        descKo: '일본 애니메이션 스타일의 선명한 외곽선과 셀 셰이딩(명암 구분)이 특징입니다.',
        promptEn:
          'High-end Japanese 2D anime style, crisp clean ink lineart, sharp cel shading, luminous anime eyes and hair highlights, painted theatrical background, fluid 2D animation motion',
        antiDriftEn: 'strictly 2D hand-drawn Japanese anime, not live-action photo or 3D CGI',
      },
      {
        id: 'animation_3d',
        category: '2. 애니메이션 & 그래픽 계열',
        label: '3D 애니메이션 (3D Cartoon / Pixar Style)',
        descKo: '디즈니나 픽사 영화처럼 입체적이고 부드러운 질감의 3D 캐릭터/배경 스타일입니다.',
        promptEn:
          'Polished 3D animated feature film style (Pixar and Disney inspired), expressive stylized 3D characters, soft subsurface skin shading, lush volumetric global illumination, smooth cinematic 3D motion',
        antiDriftEn: 'strictly stylized 3D CGI animated movie look, not flat 2D drawing or live-action',
      },
      {
        id: 'comic_webtoon',
        category: '2. 애니메이션 & 그래픽 계열',
        label: '코믹북 / 웹툰 (Comic Book / Graphic Novel)',
        descKo: '만화책 특유의 잉크 선, 말풍선 느낌, 하프톤(망점) 효과가 들어간 스타일입니다.',
        promptEn:
          'Dynamic comic book and Korean webtoon graphic novel style, bold tapered ink outlines, subtle halftone dot shading texture, high-impact graphic action lines, vivid stylized motion panels',
        antiDriftEn: 'strictly stylized 2D comic/webtoon art motion, not live-action photography',
      },
      {
        id: 'pixel_art',
        category: '2. 애니메이션 & 그래픽 계열',
        label: '픽셀 아트 (Pixel Art)',
        descKo: '고전 8비트·16비트 게임처럼 도트 그래픽으로 표현되는 모드입니다.',
        promptEn:
          'Retro 8-bit and 16-bit pixel art video game style, crisp chunky sprite dots, limited nostalgic arcade color palette, parallax pixel backgrounds, frame-stepped pixel animation motion',
        antiDriftEn: 'strictly low-resolution crisp pixel art dots, not smooth HD painting or photo',
      },
    ],
  },
  {
    category: '3. 회화 & 순수 미술 계열 (Painting & Fine Art)',
    items: [
      {
        id: 'oil_painting',
        category: '3. 회화 & 순수 미술 계열',
        label: '유화 (Oil Painting)',
        descKo: '캔버스 위에 두꺼운 붓터치와 풍부한 유화 물감 질감이 살아있는 클래식한 스타일입니다.',
        promptEn:
          'Living classical oil painting animation style on woven canvas, thick sculpted impasto brushstrokes, rich layered oil pigment textures, painterly chiaroscuro lighting, brush-strokes subtly rippling in motion',
        antiDriftEn: 'strictly thick textured canvas oil painting motion, not flat digital or photography',
      },
      {
        id: 'watercolor',
        category: '3. 회화 & 순수 미술 계열',
        label: '수채화 (Watercolor)',
        descKo: '종이에 물감이 번지는 듯한 투명하고 부드러운 색감의 스타일입니다.',
        promptEn:
          'Animated hand-painted watercolor style on textured cotton paper, luminous translucent pigment washes, soft wet-on-wet bleeding edges, delicate storybook ink linework, flowing dreamy color motion',
        antiDriftEn: 'strictly soft translucent watercolor painting, not harsh neon or live-action',
      },
      {
        id: 'pencil_charcoal',
        category: '3. 회화 & 순수 미술 계열',
        label: '스케치 / 목탄화 (Pencil Sketch / Charcoal)',
        descKo: '연필이나 목탄으로 그린 듯한 흑백의 거친 선화 스타일입니다.',
        promptEn:
          'Animated monochrome pencil sketch and rough charcoal drawing on textured paper, raw expressive hatching lines, smudged charcoal shadows, flickering hand-drawn line boiling animation motion',
        antiDriftEn: 'strictly black-and-white hand-drawn charcoal/pencil sketch, not colored photo',
      },
      {
        id: 'impressionism_concept',
        category: '3. 회화 & 순수 미술 계열',
        label: '인상주의 / 판타지 아트 (Impressionism / Concept Art)',
        descKo: '모네, 반 고흐풍의 붓터치나 게임 원화 같은 몽환적 일러스트 스타일입니다.',
        promptEn:
          'Impressionist fine-art and fantasy game concept art animation style, swirling expressive Monet and Van Gogh inspired brushwork, luminous dreamlike color atmosphere, painterly depth and ethereal motion',
        antiDriftEn: 'strictly dreamy impressionist/fantasy concept illustration, not raw documentary photo',
      },
    ],
  },
  {
    category: '4. 조형 & 특수 질감 계열 (Sculpture & Special FX)',
    items: [
      {
        id: 'claymation',
        category: '4. 조형 & 특수 질감 계열',
        label: '클레이메이션 / 스톱모션 (Claymation / Stop-motion)',
        descKo: '점토 인형을 한 프레임씩 찍어 이어 붙인 듯한 아날로그 입체 스타일입니다.',
        promptEn:
          'Handcrafted claymation stop-motion animation style, sculpted plasticine clay figures with subtle thumbprint textures, tactile miniature physical sets, studio macro lighting, charming frame-by-frame stop-motion cadence',
        antiDriftEn: 'strictly physical stop-motion clay miniature look, not smooth 2D or live-action',
      },
      {
        id: 'origami_paper',
        category: '4. 조형 & 특수 질감 계열',
        label: '종이 공예 (Origami / Paper Cutout)',
        descKo: '여러 겹의 종이를 오려 붙인 입체 북아트 같은 질감입니다.',
        promptEn:
          'Layered paper cutout and origami stop-motion animation style, stacked matte craft paper textures, crisp die-cut edges with delicate drop shadows, miniature pop-up book stage depth, charming paper-craft movement',
        antiDriftEn: 'strictly tactile layered paper cutout/origami art, not glossy 3D plastic or photo',
      },
      {
        id: 'cyberpunk_neon',
        category: '4. 조형 & 특수 질감 계열',
        label: '사이버펑크 / 네온 (Cyberpunk / Neon)',
        descKo: '어두운 배경에 형광빛 네온사인과 미래지향적 SF 분위기가 강조된 모드입니다.',
        promptEn:
          'Cyberpunk neon sci-fi video style, dark rain-soaked futuristic cityscape, glowing fluorescent magenta cyan and electric neon signage, holographic reflections, high-tech atmospheric fog and sleek dynamic lighting',
        antiDriftEn: 'strictly futuristic dark neon cyberpunk atmosphere, not bright pastoral daylight',
      },
    ],
  },
];

export const ALL_VIDEO_STYLES: VideoStyleOption[] = VIDEO_STYLE_GROUPS.flatMap((g) => g.items);
export const DEFAULT_VIDEO_STYLE_ID = 'cinematic_film';

export function getVideoStyleById(styleId?: string): VideoStyleOption {
  if (styleId) {
    const found = ALL_VIDEO_STYLES.find((s) => s.id === styleId);
    if (found) return found;
  }
  return ALL_VIDEO_STYLES[0];
}

function getVideoStyleStorageKey(projectTitle: string, chapterNumber: number): string {
  return `nstudio_shortform_style_v1_${encodeURIComponent(projectTitle)}_ch${chapterNumber}`;
}

export function loadSavedVideoStyleId(projectTitle: string, chapterNumber: number): string {
  if (typeof window === 'undefined') return DEFAULT_VIDEO_STYLE_ID;
  try {
    const saved = window.localStorage.getItem(getVideoStyleStorageKey(projectTitle, chapterNumber));
    if (saved && ALL_VIDEO_STYLES.some((s) => s.id === saved)) return saved;
  } catch {
    // ignore
  }
  return DEFAULT_VIDEO_STYLE_ID;
}

export function saveVideoStyleId(
  projectTitle: string,
  chapterNumber: number,
  styleId: string,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getVideoStyleStorageKey(projectTitle, chapterNumber), styleId);
  } catch {
    // ignore
  }
}

export interface FreePlatformTableRow {
  model: string;
  spec: string;
  cost: string;
  dailyLimit: string;
  note: string;
}

export const FREE_GUIDE_ROWS: FreePlatformTableRow[] = [
  {
    model: 'Omni 1.2 Flash',
    spec: '360p · 10초',
    cost: '10크레딧 (초당 1)',
    dailyLimit: '하루 최대 5개 (총 50초)',
    note: '가성비 최강',
  },
  {
    model: 'Omni 1.2 Flash',
    spec: '720p · 8초',
    cost: '24크레딧 (초당 3)',
    dailyLimit: '하루 최대 2개 (총 16초)',
    note: '2크레딧 잔여',
  },
  {
    model: 'Omni 1.2 Flash',
    spec: '720p · 10초',
    cost: '30크레딧 (초당 3)',
    dailyLimit: '하루 1개',
    note: '20크레딧 잔여',
  },
  {
    model: 'Veo 3.1 - Lite',
    spec: '720p · 8초',
    cost: '10크레딧',
    dailyLimit: '하루 최대 5개 (총 40초)',
    note: '고화질 대안',
  },
  {
    model: '이미지 생성 (Nano Banana)',
    spec: '2K 업샘플링 포함',
    cost: '0크레딧 (무료)',
    dailyLimit: '무료 활용 가능',
    note: '소스 컷 보정용',
  },
];

export const FREE_PLATFORM_DISCLAIMER =
  '엔스튜디오는 프롬프트·캐릭터 등록·큐레이션·배분 이용료 체계이며, 외부 크레딧 단가·프로모션·워터마크·상용화 정책은 지역·계정·시점에 따라 수시 변동될 수 있습니다.';

export interface FreeVideoPlatformSpec {
  id: string;
  name: string;
  badge: string;
  variableBadge?: string;
  url: string;
  dailyLimit: string;
  models: string;
  tableRows: FreePlatformTableRow[];
  steps: string[];
  caution: string;
}

export const FREE_VIDEO_PLATFORMS: FreeVideoPlatformSpec[] = [
  {
    id: 'google_flow',
    name: 'Google Flow',
    badge: '기본 추천 · 일 50크레딧',
    url: GOOGLE_FLOW_URL,
    dailyLimit: '매일 50크레딧 (첫 생성 시점 기준 24시간 뒤 재충전 · 이월 불가)',
    models: 'Omni 1.2 Flash(360p/720p), Veo 3.1 Lite(720p 8초), 이미지 Nano Banana(0크레딧)',
    tableRows: FREE_GUIDE_ROWS,
    steps: [
      '캐릭터 레지스트리 4종 통합 시트(얼굴 정면 우선)를 참조 이미지로 등록합니다.',
      '클립 #1~#5를 순차 생성(총 50크레딧 소진)하고, #6은 익일 갱신분으로 제작합니다.',
      '피크타임(한국 시간 23:00~02:00)을 피해 생성하면 무료 제한을 줄일 수 있습니다.',
      '생성된 클립을 CapCut 등 무료 편집기에서 전환 효과와 함께 병합 완성합니다.',
    ],
    caution: '한국 계정 무료 생성 시 가시 워터마크 및 비가시 SynthID가 적용될 수 있습니다.',
  },
  {
    id: 'dreamina',
    name: 'Dreamina',
    badge: 'Seedance · CapCut 연계',
    variableBadge: '계정·지역별 변동',
    url: 'https://dreamina.capcut.com/ai-tool/home',
    dailyLimit: '일일 무료 크레딧 제공 (미국 기준 일 120크레딧 · 지역/계정별 상이)',
    models: 'Seedance 2.0 (Mini / Fast / 기본), Seedance 2.5 / 2.6, Seedream (이미지)',
    tableRows: [
      {
        model: 'Seedance 2.0 Mini',
        spec: '720p · 5초',
        cost: '25크레딧 (초당 5)',
        dailyLimit: '무료 120크레딧/일 (미국 기준)',
        note: '저비용 테스트용',
      },
      {
        model: 'Seedance 2.0 Fast',
        spec: '720p · 5초',
        cost: '40크레딧 (초당 8)',
        dailyLimit: '무료 120크레딧/일 (미국 기준)',
        note: '빠른 모션 확인용',
      },
      {
        model: 'Seedance 2.0',
        spec: '720p · 5초',
        cost: '85크레딧 (초당 17)',
        dailyLimit: '무료 120크레딧/일 (미국 기준)',
        note: '기본 품질 기준',
      },
      {
        model: 'Seedance 2.5 / 2.6',
        spec: '720p · 5초 / 10초',
        cost: '185 / 370크레딧',
        dailyLimit: '유료 플랜 중심 (Basic 1,575/월~)',
        note: '480p·1080p 별도 과금',
      },
      {
        model: 'Seedream (이미지)',
        spec: 'UI 표기 기준',
        cost: 'UI 표기 기준',
        dailyLimit: '소스 컷 보정용',
        note: 'CapCut 연계 편집 적합',
      },
    ],
    steps: [
      '캐릭터 레지스트리 4종 시트(얼굴 정면 우선) 중 기준 컷을 Image-to-Video 참조로 첨부합니다.',
      'Mini / Fast 위주로 1~2컷 모션·구도를 먼저 확인해 불량 컷 소모를 최소화합니다.',
      'Seedance 2.0 / 2.5·2.6 또는 Seedream으로 부족한 본 컷을 생성·보완합니다.',
      '무료 다운로드 클립(워터마크 포함 가능)을 CapCut에서 컷 연결·자막·오디오로 마감합니다.',
    ],
    caution:
      '무료 크레딧은 당일 소멸(이월 불가)되며, 지역·계정에 따라 Seedance 상위 모델 제한 및 워터마크·상용 이용 제한이 적용될 수 있습니다.',
  },
  {
    id: 'pixverse',
    name: 'PixVerse',
    badge: '스토리보드·전환 대안',
    variableBadge: '계정·지역별 변동',
    url: 'https://app.pixverse.ai/',
    dailyLimit: '무료 티어 제공 (일 리셋 UI 표기 기준 · 유료 플랜 일 60 + 월 6,000~30,000)',
    models: 'PixVerse V6 / C1, 외부 연동 (Seedance 2.5 등), 이미지 생성 (플랜별)',
    tableRows: [
      {
        model: 'PixVerse V6 / C1',
        spec: '360p~540p(무료) · 최대 15초',
        cost: 'UI 표기 기준',
        dailyLimit: '무료 티어 제공 (일 리셋 UI 표기 기준)',
        note: '스토리보드·전환 강점',
      },
      {
        model: '외부 연동 (Seedance 2.5 등)',
        spec: '480p / 720p / 1080p · 5초',
        cost: '54 / 122 / 299크레딧',
        dailyLimit: '유료 플랜 / 크레딧 팩 기준',
        note: '구독 티어별 할인 상이',
      },
      {
        model: 'Pro / Premium / Ultra',
        spec: '최대 4K (상위 플랜)',
        cost: 'UI 표기 기준',
        dailyLimit: '일 60 + 월 6,000~30,000',
        note: 'Off-Peak 할인·워터마크 해제',
      },
      {
        model: '이미지 생성 (플랜별)',
        spec: 'UI 표기 기준',
        cost: 'UI 표기 기준',
        dailyLimit: 'Relax / 무제한 항목 존재',
        note: '컷 시트·배경 보조용',
      },
    ],
    steps: [
      '캐릭터 레지스트리 통합 시트를 업로드하고 V6 / C1 또는 전환 모드를 선택합니다.',
      '시작-끝 프레임 연결성 위주로 숏폼 1~3컷 전환 장면을 먼저 검증합니다.',
      '테스트는 저해상도·오프피크를 활용하고, 최종 공개 전 상용 라이선스·워터마크를 확인합니다.',
      '완성 클립을 외부 편집기에서 오디오·자막 싱크 후 6컷 숏폼으로 마감합니다.',
    ],
    caution:
      '무료 출력은 해상도 상한 및 워터마크가 붙을 수 있으며, UI에 노출되는 실시간 크레딧 견적을 최우선으로 확인하세요.',
  },
];

export const VIDEO_DIRECT_PAUSED_NOTICE =
  '동영상 직접 API 생성 기능은 원가 절감을 위해 현재 보류 중입니다. 엔스는 차감되지 않았으니(0원), 생성된 6클립 프롬프트와 캐릭터 시트를 활용해 외부 무료 제작 사이트에서 무료로 제작해 보시기 바랍니다.';

export interface WebtoonCutFrame {
  cutIndex: number;
  slotIndex: number;
  label: string;
  imageUrl: string;
  caption: string;
}

export interface WebtoonScenarioCut {
  index: number;
  visualPrompt: string;
  dialogue: string;
  actionDesc: string;
  expressionDesc: string;
  cameraAngle: string;
  sfx: string;
  bgmMood: string;
  subtitleText: string;
}

export type CharSheetKey = 'faceFront' | 'faceSide' | 'bodyFront' | 'bodyBack';

export interface RegistryCharacterRef {
  id: string;
  name: string;
  role: string;
  sheets: Array<{
    key: CharSheetKey;
    label: string;
    imageUrl: string;
    confirmed: boolean;
  }>;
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
  videoStyleLabel?: string;
}

export interface Stage2Bundle {
  scenarioTitle: string;
  frames: WebtoonCutFrame[];
  completedCutCount: number;
  scenarioCuts: WebtoonScenarioCut[];
  characters: RegistryCharacterRef[];
  source: 'local' | 'cloud' | 'empty';
}

const SB_IDB_NAME = 'nstudio_storyboard_snapshots_v1';
const SB_IDB_STORE = 'snapshots';

function openSnapshotDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined' || !window.indexedDB) {
        resolve(null);
        return;
      }
      const req = window.indexedDB.open(SB_IDB_NAME, 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openSnapshotDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(SB_IDB_STORE)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(SB_IDB_STORE, 'readonly');
      const req = tx.objectStore(SB_IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const SHEET_LABEL_MAP: Record<CharSheetKey, string> = {
  faceFront: '얼굴 정면',
  faceSide: '얼굴 측면',
  bodyFront: '전신 앞',
  bodyBack: '전신 뒤',
};

const SHEET_ORDER: CharSheetKey[] = ['faceFront', 'faceSide', 'bodyFront', 'bodyBack'];

interface StoredCutLike {
  index?: number;
  visualPrompt?: string;
  dialogue?: string;
  actionDesc?: string;
  expressionDesc?: string;
  cameraAngle?: string;
  sfx?: string;
  bgmMood?: string;
  subtitleText?: string;
  subtitles?: Array<{ text?: string } | string>;
  imageUrl?: string;
}

interface StoredWorkspaceLike {
  scenarios?: Array<{ id?: string; title?: string; cuts?: StoredCutLike[] }>;
  activeScenarioIdx?: number;
  slotImagesMap?: Record<string, [string, string, string]>;
  confirmedCutsMap?: Record<
    string,
    { imageUrl?: string; slotSnapshots?: [string, string, string]; compositeDataUrl?: string }
  >;
}

interface StoredCharLike {
  id?: string;
  name?: string;
  role?: string;
  sheets?: Partial<Record<CharSheetKey, { imageUrl?: string; confirmed?: boolean }>>;
}

function getPromptStorageKey(projectTitle: string, chapterNumber: number): string {
  return `nstudio_shortform_prompts_v1_${encodeURIComponent(projectTitle)}_ch${chapterNumber}`;
}

export function loadSavedShortformPrompts(
  projectTitle: string,
  chapterNumber: number,
): GeneratedClipPrompt[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getPromptStorageKey(projectTitle, chapterNumber));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as GeneratedClipPrompt[]) : [];
  } catch {
    return [];
  }
}

export function saveShortformPrompts(
  projectTitle: string,
  chapterNumber: number,
  clips: GeneratedClipPrompt[],
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getPromptStorageKey(projectTitle, chapterNumber),
      JSON.stringify(clips),
    );
  } catch {
    // ignore storage error
  }
}

export async function loadStage2Bundle(
  projectTitle: string,
  chapterNumber: number,
): Promise<Stage2Bundle> {
  const empty: Stage2Bundle = {
    scenarioTitle: '',
    frames: [],
    completedCutCount: 0,
    scenarioCuts: [],
    characters: [],
    source: 'empty',
  };
  if (typeof window === 'undefined') return empty;

  const enc = encodeURIComponent(projectTitle);
  const wsKey = `nstudio_storyboard_v1_${enc}_ch${chapterNumber}`;
  const snapKey = `nstudio_snapshots_v1_${enc}_ch${chapterNumber}`;
  const charKey = `nstudio_characters_v1_${enc}`;
  const charSnapKey = `nstudio_char_snapshots_v1_${enc}`;

  let ws: StoredWorkspaceLike | null = null;
  let slotSnaps: Record<string, [string, string, string]> = {};
  let source: Stage2Bundle['source'] = 'empty';

  try {
    const rawWs = window.localStorage.getItem(wsKey);
    if (rawWs) {
      ws = JSON.parse(rawWs) as StoredWorkspaceLike;
      slotSnaps = (await idbGet<Record<string, [string, string, string]>>(snapKey)) || {};
      if (ws?.scenarios?.length) source = 'local';
    }
  } catch {
    // ignore
  }

  if (!ws || !Array.isArray(ws.scenarios) || ws.scenarios.length === 0) {
    try {
      const res = await fetch(
        `/api/storyboard/vault?mode=CHAPTER&projectTitle=${enc}&chapterNo=${chapterNumber}`,
        { cache: 'no-store', credentials: 'include' },
      );
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          workspace?: StoredWorkspaceLike;
          slotSnapshotsMap?: Record<string, [string, string, string]>;
        } | null;
        if (json?.success && json.workspace?.scenarios?.length) {
          ws = json.workspace;
          slotSnaps = json.slotSnapshotsMap || {};
          source = 'cloud';
        }
      }
    } catch {
      // ignore
    }
  }

  const frames: WebtoonCutFrame[] = [];
  const scenarioCuts: WebtoonScenarioCut[] = [];
  let scenarioTitle = '';
  let completedCutCount = 0;

  if (ws && Array.isArray(ws.scenarios) && ws.scenarios.length > 0) {
    const scIdx = typeof ws.activeScenarioIdx === 'number' ? ws.activeScenarioIdx : 0;
    const sc = ws.scenarios[scIdx] || ws.scenarios[0];
    scenarioTitle = String(sc?.title || '');
    const cuts = Array.isArray(sc?.cuts) ? sc.cuts : [];

    cuts.forEach((cut, idx) => {
      const cNum = typeof cut.index === 'number' ? cut.index : idx + 1;
      const slotKey = `${scIdx}-${cNum}`;
      const confKey = `${projectTitle}::ch${chapterNumber}::${sc?.id || ''}::cut${cNum}`;
      const confRec = ws?.confirmedCutsMap?.[confKey];
      const subLines = Array.isArray(cut.subtitles)
        ? cut.subtitles.map((s) => (typeof s === 'string' ? s : String(s?.text || '')).trim())
        : String(cut.subtitleText || '').split('\n').map((s) => s.trim());

      scenarioCuts.push({
        index: cNum,
        visualPrompt: String(cut.visualPrompt || '').trim(),
        dialogue: String(cut.dialogue || cut.subtitleText || '').trim(),
        actionDesc: String(cut.actionDesc || '').trim(),
        expressionDesc: String(cut.expressionDesc || '').trim(),
        cameraAngle: String(cut.cameraAngle || '').trim(),
        sfx: String(cut.sfx || '').trim(),
        bgmMood: String(cut.bgmMood || '').trim(),
        subtitleText: String(cut.subtitleText || '').trim(),
      });

      for (let sIdx = 0; sIdx < 3; sIdx += 1) {
        const img =
          slotSnaps[slotKey]?.[sIdx] ||
          confRec?.slotSnapshots?.[sIdx] ||
          ws?.slotImagesMap?.[slotKey]?.[sIdx] ||
          (sIdx === 0 ? cut.imageUrl || confRec?.imageUrl || '' : '') ||
          '';
        if (img) completedCutCount += 1;
        frames.push({
          cutIndex: cNum,
          slotIndex: sIdx,
          label: `컷 ${cNum}-${sIdx + 1}`,
          imageUrl: img,
          caption: subLines[sIdx] || '',
        });
      }
    });
  }

  let rawChars: StoredCharLike[] = [];
  let charSnaps: Record<string, Record<string, string>> = {};
  try {
    const raw = window.localStorage.getItem(charKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { characters?: StoredCharLike[] };
      if (Array.isArray(parsed.characters)) rawChars = parsed.characters;
    }
    charSnaps = (await idbGet<Record<string, Record<string, string>>>(charSnapKey)) || {};
  } catch {
    // ignore
  }

  if (rawChars.length === 0) {
    try {
      const res = await fetch(
        `/api/storyboard/vault?mode=CHAR&projectTitle=${enc}`,
        { cache: 'no-store', credentials: 'include' },
      );
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          characters?: StoredCharLike[];
          charSnapshotsMap?: Record<string, Record<string, string>>;
        } | null;
        if (json?.success && Array.isArray(json.characters)) {
          rawChars = json.characters;
          charSnaps = json.charSnapshotsMap || {};
        }
      }
    } catch {
      // ignore
    }
  }

  const characters: RegistryCharacterRef[] = rawChars
    .filter((ch) => Boolean(ch && ch.id))
    .map((ch) => {
      const cid = String(ch.id || '');
      const sheets = SHEET_ORDER.map((k) => ({
        key: k,
        label: SHEET_LABEL_MAP[k],
        imageUrl: charSnaps[cid]?.[k] || ch.sheets?.[k]?.imageUrl || '',
        confirmed: Boolean(ch.sheets?.[k]?.confirmed),
      })).filter((s) => Boolean(s.imageUrl));
      return {
        id: cid,
        name: String(ch.name || '인물').trim(),
        role: String(ch.role || '').trim(),
        sheets,
      };
    });

  return {
    scenarioTitle,
    frames,
    completedCutCount,
    scenarioCuts,
    characters,
    source,
  };
}