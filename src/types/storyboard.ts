export type Tier = 'FLASH' | 'PRO' | 'ULTRA';
export type ImageStyleCategory = '웹툰·만화' | '애니메이션' | '실사·시네마' | '회화·아트' | '특수·장르';

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontSize: 38,
  color: '#ffffff',
  bgColor: '#090d16',
  bgOpacity: 0.72,
  strokeColor: '#000000',
  strokeWidth: 3,
  yPercent: 84,
  align: 'center',
};

export const IMAGE_STYLE_CATEGORIES: ImageStyleCategory[] = [
  '웹툰·만화',
  '애니메이션',
  '실사·시네마',
  '회화·아트',
  '특수·장르',
];

export const IMAGE_STYLE_OPTIONS: ImageStylePreset[] = [
  { id: 'webtoon_kr', category: '웹툰·만화', name: '웹툰 / 한국 일러스트', description: '세련되고 깔끔한 선과 채색', promptSuffix: 'korean webtoon manhwa style, clean lineart, vibrant cel shading, crisp lighting' },
  { id: 'webtoon_noir', category: '웹툰·만화', name: '느와르 웹툰', description: '강한 명암과 묵직한 그림자', promptSuffix: 'noir webtoon style, heavy ink shadows, high contrast dramatic lighting' },
  { id: 'manga_shonen', category: '웹툰·만화', name: '소년 만화', description: '역동적인 펜선과 집중선 연출', promptSuffix: 'shonen manga style, dynamic ink linework, action framing, dramatic contrast' },
  { id: 'manga_shojo', category: '웹툰·만화', name: '감성 만화', description: '섬세한 하이라이트와 부드러운 톤', promptSuffix: 'shojo manga aesthetic, delicate lineart, soft lighting, luminous highlights' },
  { id: 'comic_graphic', category: '웹툰·만화', name: '그래픽 노블', description: '두꺼운 먹선과 밀도 높은 질감', promptSuffix: 'graphic novel style, bold ink strokes, textured halftone shading' },
  { id: 'chibi_sd', category: '웹툰·만화', name: 'SD / 코믹 컷', description: '과장된 표정과 유쾌한 비율', promptSuffix: 'chibi comic panel style, expressive proportions, playful colors' },
  { id: 'anime_cinema', category: '애니메이션', name: '극장판 애니메이션', description: '깊이 있는 배경과 시네마틱 조명', promptSuffix: 'anime movie key visual, rich background art, volumetric lighting, detailed shading' },
  { id: 'anime_retro', category: '애니메이션', name: '90년대 레트로 애니', description: '필름 그레인과 따뜻한 색감', promptSuffix: '1990s retro anime style, cel animation, subtle film grain, nostalgic palette' },
  { id: 'anime_dark', category: '애니메이션', name: '다크 판타지 애니', description: '어두운 톤과 날카로운 분위기', promptSuffix: 'dark fantasy anime style, moody shadows, ember accents, sharp composition' },
  { id: 'anime_slice', category: '애니메이션', name: '일상 힐링 애니', description: '맑은 햇살과 투명한 수채 톤', promptSuffix: 'slice of life anime style, soft sunlight, pastel atmosphere, clean details' },
  { id: 'anime_scifi', category: '애니메이션', name: 'SF 메카 애니', description: '정밀한 기계 디테일과 네온 반사', promptSuffix: 'sci-fi anime style, mechanical detail, rim lighting, sleek industrial design' },
  { id: 'anime_ghibli_like', category: '애니메이션', name: '수채 배경 애니', description: '손그림 구름과 서정적 구도', promptSuffix: 'hand-painted anime background style, lush environment, poetic lighting' },
  { id: 'cinema_35mm', category: '실사·시네마', name: '35mm 시네마틱', description: '영화 스틸컷 같은 피사계 심도', promptSuffix: '35mm film still, shallow depth of field, cinematic color grading, realistic textures' },
  { id: 'cinema_thriller', category: '실사·시네마', name: '스릴러 실사', description: '차가운 색감과 긴장된 그림자', promptSuffix: 'live-action thriller film frame, cold teal and shadow tones, tense atmosphere' },
  { id: 'cinema_documentary', category: '실사·시네마', name: '현장 다큐멘터리', description: '거친 질감과 자연광 중심', promptSuffix: 'documentary photography style, natural lighting, candid framing, raw realism' },
  { id: 'cinema_neon', category: '실사·시네마', name: '야간 네온 실사', description: '젖은 아스팔트와 가로등 반사', promptSuffix: 'night live-action cinema, wet asphalt reflections, neon rim light, moody bokeh' },
  { id: 'cinema_period', category: '실사·시네마', name: '시대극 실사', description: '고풍스러운 의상과 촛불 조명', promptSuffix: 'period drama film still, warm candlelight, authentic fabrics, dramatic chiaroscuro' },
  { id: 'cinema_hdr', category: '실사·시네마', name: '하이엔드 VFX 스틸', description: '선명한 디테일과 블록버스터 구도', promptSuffix: 'high-budget VFX film frame, crisp detail, epic scale, balanced HDR lighting' },
  { id: 'art_watercolor', category: '회화·아트', name: '수채화', description: '맑고 투명하게 번지는 느낌', promptSuffix: 'watercolor illustration, translucent washes, soft pigment bleeds, paper texture' },
  { id: 'art_oil', category: '회화·아트', name: '유화', description: '두터운 붓터치와 고전적 깊이', promptSuffix: 'oil painting style, visible brushstrokes, rich impasto, classical depth' },
  { id: 'art_ink', category: '회화·아트', name: '수묵·잉크화', description: '여백의 미와 먹 번짐 강조', promptSuffix: 'ink wash painting style, sumi-e brushwork, minimalist composition, dramatic contrast' },
  { id: 'art_concept', category: '회화·아트', name: '컨셉 아트', description: '게임·영화 원화 수준의 매트페인팅', promptSuffix: 'concept art matte painting, atmospheric perspective, intricate environment design' },
  { id: 'art_pastel', category: '회화·아트', name: '파스텔 일러스트', description: '포근하고 부드러운 색면 구성', promptSuffix: 'soft pastel illustration, gentle color blocks, warm tactile grain' },
  { id: 'genre_cyberpunk', category: '특수·장르', name: '사이버펑크', description: '사이버네틱 디테일과 홀로그램', promptSuffix: 'cyberpunk aesthetic, holographic signage, high-tech low-life, vivid magenta and cyan' },
  { id: 'genre_postapoc', category: '특수·장르', name: '아포칼립스 폐허', description: '먼지·붕괴된 도시·생존 분위기', promptSuffix: 'post-apocalyptic ruins, dust haze, overgrown concrete, survival atmosphere' },
  { id: 'genre_occult', category: '특수·장르', name: '오컬트·미스터리', description: '안개, 기이한 빛, 초자연적 긴장감', promptSuffix: 'occult mystery aesthetic, eerie fog, supernatural glow, unsettling framing' },
  { id: 'genre_wuxia', category: '특수·장르', name: '무협·동양 판타지', description: '검기, 산수 배경, 유려한 동선', promptSuffix: 'wuxia fantasy art, flowing robes, mist mountains, dynamic martial composition' },
  { id: 'genre_3d_clay', category: '특수·장르', name: '3D 스타일라이즈드', description: '입체적인 조명과 깔끔한 렌더', promptSuffix: 'stylized 3D render, subsurface scattering, clean studio lighting, crisp silhouettes' }
];
export type ScenarioTierOverride = 'INHERIT' | Tier;
export type ImageResolution = '360p' | '720p';

export type ImageStyleCategoryId = ImageStyleCategory;

export type ImageStyleCategory =
  | '웹툰·만화'
  | '애니메이션'
  | '실사·시네마'
  | '회화·아트'
  | '특수·장르';

export interface ChapterInput {
  chapterNumber: number;
  title: string;
  content: string;
}

export interface SubtitleStyle {
  fontSize: number;
  color: string;
  bgColor: string;
  bgOpacity: number;
  strokeColor: string;
  strokeWidth: number;
  yPercent: number;
  align: 'left' | 'center' | 'right';
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  fontSize: 38,
  color: '#ffffff',
  bgColor: '#090d16',
  bgOpacity: 0.72,
  strokeColor: '#000000',
  strokeWidth: 3,
  yPercent: 84,
  align: 'center',
};

export type CutGenerationStatus = 'IDLE' | 'GENERATING' | 'DONE' | 'ERROR';

export interface StoryboardCut {
  index: number;
  visualPrompt: string;
  dialogue: string;
  actionDesc: string;
  expressionDesc: string;
  cameraAngle: string;
  sfx: string;
  bgmMood: string;
  subtitleText: string;
  subtitleStyle: SubtitleStyle;
  status: CutGenerationStatus;
  imageUrl?: string;
  lastTier?: Tier;
  lastResolution?: ImageResolution;
  errorMessage?: string;
}

export interface StoryboardScenario {
  id: string;
  title: string;
  summary: string;
  cuts: StoryboardCut[];
}

export interface ImageStylePreset {
  id: string;
  category: ImageStyleCategory;
  name: string;
  description: string;
  promptSuffix: string;
}

export const IMAGE_STYLE_CATEGORIES: ImageStyleCategory[] = [
  '웹툰·만화',
  '애니메이션',
  '실사·시네마',
  '회화·아트',
  '특수·장르',
];

export const IMAGE_STYLE_OPTIONS: ImageStylePreset[] = [
  // 웹툰·만화 (6)
  {
    id: 'webtoon_kr',
    category: '웹툰·만화',
    name: '웹툰 / 한국 일러스트',
    description: '세련되고 깔끔한 선과 채색',
    promptSuffix: 'korean webtoon manhwa style, clean lineart, vibrant cel shading, crisp lighting',
  },
  {
    id: 'webtoon_noir',
    category: '웹툰·만화',
    name: '느와르 웹툰',
    description: '강한 명암과 묵직한 그림자',
    promptSuffix: 'noir webtoon style, heavy ink shadows, high contrast dramatic lighting',
  },
  {
    id: 'manga_shonen',
    category: '웹툰·만화',
    name: '소년 만화',
    description: '역동적인 펜선과 집중선 연출',
    promptSuffix: 'shonen manga style, dynamic ink linework, action framing, dramatic contrast',
  },
  {
    id: 'manga_shojo',
    category: '웹툰·만화',
    name: '감성 만화',
    description: '섬세한 하이라이트와 부드러운 톤',
    promptSuffix: 'shojo manga aesthetic, delicate lineart, soft lighting, luminous highlights',
  },
  {
    id: 'comic_graphic',
    category: '웹툰·만화',
    name: '그래픽 노블',
    description: '두꺼운 먹선과 밀도 높은 질감',
    promptSuffix: 'graphic novel style, bold ink strokes, textured halftone shading',
  },
  {
    id: 'chibi_sd',
    category: '웹툰·만화',
    name: 'SD / 코믹 컷',
    description: '과장된 표정과 유쾌한 비율',
    promptSuffix: 'chibi comic panel style, expressive proportions, playful colors',
  },

  // 애니메이션 (6)
  {
    id: 'anime_cinema',
    category: '애니메이션',
    name: '극장판 애니메이션',
    description: '깊이 있는 배경과 시네마틱 조명',
    promptSuffix: 'anime movie key visual, rich background art, volumetric lighting, detailed shading',
  },
  {
    id: 'anime_retro',
    category: '애니메이션',
    name: '90년대 레트로 애니',
    description: '필름 그레인과 따뜻한 색감',
    promptSuffix: '1990s retro anime style, cel animation, subtle film grain, nostalgic palette',
  },
  {
    id: 'anime_dark',
    category: '애니메이션',
    name: '다크 판타지 애니',
    description: '어두운 톤과 날카로운 분위기',
    promptSuffix: 'dark fantasy anime style, moody shadows, ember accents, sharp composition',
  },
  {
    id: 'anime_slice',
    category: '애니메이션',
    name: '일상 힐링 애니',
    description: '맑은 햇살과 투명한 수채 톤',
    promptSuffix: 'slice of life anime style, soft sunlight, pastel atmosphere, clean details',
  },
  {
    id: 'anime_scifi',
    category: '애니메이션',
    name: 'SF 메카 애니',
    description: '정밀한 기계 디테일과 네온 반사',
    promptSuffix: 'sci-fi anime style, mechanical detail, rim lighting, sleek industrial design',
  },
  {
    id: 'anime_ghibli_like',
    category: '애니메이션',
    name: '수채 배경 애니',
    description: '손그림 구름과 서정적 구도',
    promptSuffix: 'hand-painted anime background style, lush environment, poetic lighting',
  },

  // 실사·시네마 (6)
  {
    id: 'cinema_35mm',
    category: '실사·시네마',
    name: '35mm 시네마틱',
    description: '영화 스틸컷 같은 피사계 심도',
    promptSuffix: '35mm film still, shallow depth of field, cinematic color grading, realistic textures',
  },
  {
    id: 'cinema_thriller',
    category: '실사·시네마',
    name: '스릴러 실사',
    description: '차가운 색감과 긴장된 그림자',
    promptSuffix: 'live-action thriller film frame, cold teal and shadow tones, tense atmosphere',
  },
  {
    id: 'cinema_documentary',
    category: '실사·시네마',
    name: '현장 다큐멘터리',
    description: '거친 질감과 자연광 중심',
    promptSuffix: 'documentary photography style, natural lighting, candid framing, raw realism',
  },
  {
    id: 'cinema_neon',
    category: '실사·시네마',
    name: '야간 네온 실사',
    description: '젖은 아스팔트와 가로등 반사',
    promptSuffix: 'night live-action cinema, wet asphalt reflections, neon rim light, moody bokeh',
  },
  {
    id: 'cinema_period',
    category: '실사·시네마',
    name: '시대극 실사',
    description: '고풍스러운 의상과 촛불 조명',
    promptSuffix: 'period drama film still, warm candlelight, authentic fabrics, dramatic chiaroscuro',
  },
  {
    id: 'cinema_hdr',
    category: '실사·시네마',
    name: '하이엔드 VFX 스틸',
    description: '선명한 디테일과 블록버스터 구도',
    promptSuffix: 'high-budget VFX film frame, crisp detail, epic scale, balanced HDR lighting',
  },

  // 회화·아트 (5)
  {
    id: 'art_watercolor',
    category: '회화·아트',
    name: '수채화',
    description: '맑고 투명하게 번지는 느낌',
    promptSuffix: 'watercolor illustration, translucent washes, soft pigment bleeds, paper texture',
  },
  {
    id: 'art_oil',
    category: '회화·아트',
    name: '유화',
    description: '두터운 붓터치와 고전적 깊이',
    promptSuffix: 'oil painting style, visible brushstrokes, rich impasto, classical depth',
  },
  {
    id: 'art_ink',
    category: '회화·아트',
    name: '수묵·잉크화',
    description: '여백의 미와 먹 번짐 강조',
    promptSuffix: 'ink wash painting style, sumi-e brushwork, minimalist composition, dramatic contrast',
  },
  {
    id: 'art_concept',
    category: '회화·아트',
    name: '컨셉 아트',
    description: '게임·영화 원화 수준의 매트페인팅',
    promptSuffix: 'concept art matte painting, atmospheric perspective, intricate environment design',
  },
  {
    id: 'art_pastel',
    category: '회화·아트',
    name: '파스텔 일러스트',
    description: '포근하고 부드러운 색면 구성',
    promptSuffix: 'soft pastel illustration, gentle color blocks, warm tactile grain',
  },

  // 특수·장르 (5)
  {
    id: 'genre_cyberpunk',
    category: '특수·장르',
    name: '사이버펑크',
    description: '사이버네틱 디테일과 홀로그램',
    promptSuffix: 'cyberpunk aesthetic, holographic signage, high-tech low-life, vivid magenta and cyan',
  },
  {
    id: 'genre_postapoc',
    category: '특수·장르',
    name: '아포칼립스 폐허',
    description: '먼지·붕괴된 도시·생존 분위기',
    promptSuffix: 'post-apocalyptic ruins, dust haze, overgrown concrete, survival atmosphere',
  },
  {
    id: 'genre_occult',
    category: '특수·장르',
    name: '오컬트·미스터리',
    description: '안개, 기이한 빛, 초자연적 긴장감',
    promptSuffix: 'occult mystery aesthetic, eerie fog, supernatural glow, unsettling framing',
  },
  {
    id: 'genre_wuxia',
    category: '특수·장르',
    name: '무협·동양 판타지',
    description: '검기, 산수 배경, 유려한 동선',
    promptSuffix: 'wuxia fantasy art, flowing robes, mist mountains, dynamic martial composition',
  },
  {
    id: 'genre_3d_clay',
    category: '특수·장르',
    name: '3D 스타일라이즈드',
    description: '입체적인 조명과 깔끔한 렌더',
    promptSuffix: 'stylized 3D render, subsurface scattering, clean studio lighting, crisp silhouettes',
  },
];
