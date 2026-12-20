export type Tier = 'FLASH' | 'PRO' | 'ULTRA';
export type ScenarioTierOverride = 'INHERIT' | Tier;
export type ImageResolution = '360p' | '720p';
export type CutStatus = 'IDLE' | 'GENERATING' | 'DONE' | 'ERROR';

export type ImageStyleCategoryId =
  | 'painting'
  | 'anime'
  | 'photo'
  | 'three_d'
  | 'aesthetics';

export interface ImageStyleOption {
  id: string;
  category: ImageStyleCategoryId;
  labelKo: string;
  labelEn: string;
  hint: string;
  promptSnippet: string;
}

export interface SubtitleStyle {
  position: 'top' | 'center' | 'bottom';
  yPercent: number; // 9:16 세로 기준 (예: 82)
  fontSize: number; // 기준 720x1280px 스케일
  color: string;
  strokeColor: string;
  strokeWidth: number;
  bgColor: string;
  bgOpacity: number; // 0 ~ 1
  align: 'left' | 'center' | 'right';
}

export interface StoryboardCut {
  index: number; // 1 ~ 5
  visualPrompt: string; // 무자막 연출 프롬프트
  subtitleText: string;
  subtitleStyle: SubtitleStyle;
  status: CutStatus;
  imageUrl?: string;
  errorMessage?: string;
  lastTier?: Tier;
  lastResolution?: ImageResolution;
}

export interface StoryboardScenario {
  id: string;
  title: string;
  summary: string;
  cuts: StoryboardCut[];
}

export interface ChapterInput {
  chapterNumber: number;
  title: string;
  content: string;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  position: 'bottom',
  yPercent: 84,
  fontSize: 38,
  color: '#FFFFFF',
  strokeColor: '#000000',
  strokeWidth: 2,
  bgColor: '#000000',
  bgOpacity: 0.72,
  align: 'center',
};

export const IMAGE_STYLE_CATEGORIES: { id: ImageStyleCategoryId; label: string }[] = [
  { id: 'painting', label: '1. 회화·아날로그' },
  { id: 'anime', label: '2. 애니·일러스트' },
  { id: 'photo', label: '3. 실사·사진' },
  { id: 'three_d', label: '4. 3D·그래픽' },
  { id: 'aesthetics', label: '5. 시대·장르 분위기' },
];

export const IMAGE_STYLE_OPTIONS: ImageStyleOption[] = [
  // 1. 회화 및 아날로그 미술
  { id: 'watercolor', category: 'painting', labelKo: '수채화', labelEn: 'Watercolor', hint: '맑고 투명하게 번지는 느낌', promptSnippet: 'transparent watercolor painting, soft pigment bleeds' },
  { id: 'oil_painting', category: 'painting', labelKo: '유화', labelEn: 'Oil painting', hint: '붓 터치가 살아있고 두터운 질감', promptSnippet: 'classical oil painting, rich impasto brushwork' },
  { id: 'acrylic', category: 'painting', labelKo: '아크릴화', labelEn: 'Acrylic painting', hint: '선명하고 매트한 색감', promptSnippet: 'matte acrylic painting, crisp color blocks' },
  { id: 'sketch_charcoal', category: 'painting', labelKo: '연필 스케치 / 목탄화', labelEn: 'Pencil sketch / Charcoal', hint: '흑백의 섬세한 선과 명암', promptSnippet: 'fine monochrome pencil and charcoal drawing, detailed shading' },
  { id: 'pastel', category: 'painting', labelKo: '파스텔화', labelEn: 'Pastel art', hint: '부드럽고 따뜻한 분필 질감', promptSnippet: 'soft chalk pastel artwork, warm powdery texture' },
  { id: 'sumi_e', category: 'painting', labelKo: '동양화 / 수묵화', labelEn: 'Sumi-e', hint: '먹의 농담과 여백의 미', promptSnippet: 'traditional East Asian ink wash sumi-e, negative space' },
  { id: 'ukiyo_e', category: 'painting', labelKo: '우키요에', labelEn: 'Ukiyo-e', hint: '일본 전통 목판화 스타일', promptSnippet: 'traditional ukiyo-e woodblock print aesthetic' },

  // 2. 애니메이션 및 일러스트
  { id: 'ghibli', category: 'anime', labelKo: '지브리 스타일', labelEn: 'Studio Ghibli style', hint: '따뜻하고 서정적인 배경과 색감', promptSnippet: 'lyrical hand-drawn anime background art, warm soft palette' },
  { id: 'pixar_3d', category: 'anime', labelKo: '디즈니 / 픽사 3D 스타일', labelEn: 'Disney Pixar 3D', hint: '입체적이고 사랑스러운 3D 캐릭터', promptSnippet: 'stylized 3D animated character render, expressive lighting' },
  { id: 'retro_90s_anime', category: 'anime', labelKo: '90년대 레트로 애니', labelEn: '90s retro anime', hint: '빛바랜 셀 색감과 거친 질감', promptSnippet: '1990s cel anime aesthetic, subtle film grain, muted tones' },
  { id: 'shinkai', category: 'anime', labelKo: '신카이 마코토 스타일', labelEn: 'Makoto Shinkai style', hint: '빛의 반사와 구름·하늘 작화', promptSnippet: 'vivid atmospheric sky, lens flares, luminous anime lighting' },
  { id: 'manhwa', category: 'anime', labelKo: '웹툰 / 한국 일러스트', labelEn: 'Manhwa style', hint: '세련되고 깔끔한 선과 채색', promptSnippet: 'modern Korean manhwa digital illustration, clean lineart' },
  { id: 'flat_vector', category: 'anime', labelKo: '플랫 디자인 / 벡터 아트', labelEn: 'Flat vector illustration', hint: '명암 없이 단순하고 깔끔한 면', promptSnippet: 'clean flat vector graphic illustration, minimal shading' },

  // 3. 실사 및 사진
  { id: 'cinematic_photo', category: 'photo', labelKo: '시네마틱 포토', labelEn: 'Cinematic photography', hint: '영화 한 장면 같은 조명과 구도', promptSnippet: 'cinematic film still, dramatic lighting, anamorphic framing' },
  { id: 'polaroid_film', category: 'photo', labelKo: '폴라로이드 / 필름 카메라', labelEn: 'Vintage film photography', hint: '필름 노이즈와 빈티지 색감', promptSnippet: 'analog 35mm film photograph, grain, nostalgic color cast' },
  { id: 'macro_photo', category: 'photo', labelKo: '매크로 접사', labelEn: 'Macro photography', hint: '극대화된 근접 디테일', promptSnippet: 'extreme macro photography, razor-sharp close-up detail' },
  { id: 'bokeh_photo', category: 'photo', labelKo: '보케 효과', labelEn: 'Bokeh photography', hint: '몽환적 배경 흐림과 피사체 강조', promptSnippet: 'shallow depth of field photography, creamy bokeh background' },

  // 4. 3D 및 디지털 그래픽
  { id: 'ue5', category: 'three_d', labelKo: '언리얼 엔진 5', labelEn: 'Unreal Engine 5 render', hint: '사실적 그래픽과 광원 효과', promptSnippet: 'real-time 3D engine render, global illumination, PBR materials' },
  { id: 'claymation', category: 'three_d', labelKo: '클레이메이션 / 점토 아트', labelEn: 'Claymation', hint: '찰흙으로 빚은 듯한 질감', promptSnippet: 'handcrafted claymation stop-motion look, fingerprint texture' },
  { id: 'isometric_3d', category: 'three_d', labelKo: '아이소메트릭 3D', labelEn: 'Isometric 3D', hint: '대각선 위에서 본 입체 그래픽', promptSnippet: 'isometric 3D diorama view, clean miniature geometry' },
  { id: 'pixel_art', category: 'three_d', labelKo: '픽셀 아트 / 도트 그래픽', labelEn: 'Pixel art', hint: '고전 오락실 도트 그림', promptSnippet: 'crisp pixel art sprite and scene, limited palette' },
  { id: 'low_poly', category: 'three_d', labelKo: '로우 폴리', labelEn: 'Low poly', hint: '다각형 면이 드러나는 미니멀 3D', promptSnippet: 'minimalist low-poly 3D rendering, faceted surfaces' },

  // 5. 시대 및 장르적 분위기
  { id: 'cyberpunk', category: 'aesthetics', labelKo: '사이버펑크', labelEn: 'Cyberpunk', hint: '네온사인·밤거리·미래 도시', promptSnippet: 'cyberpunk night street, neon signage, wet reflections' },
  { id: 'steampunk', category: 'aesthetics', labelKo: '스팀펑크', labelEn: 'Steampunk', hint: '톱니바퀴·증기기관·황동 미학', promptSnippet: 'Victorian steampunk aesthetic, brass gears, steam pipes' },
  { id: 'synthwave', category: 'aesthetics', labelKo: '신스웨이브 / 베이퍼웨이브', labelEn: 'Synthwave / Vaporwave', hint: '80년대 레트로 미래주의 색감', promptSnippet: 'retro synthwave palette, magenta and cyan twilight glow' },
  { id: 'dark_fantasy', category: 'aesthetics', labelKo: '다크 판타지', labelEn: 'Dark fantasy', hint: '어둡고 웅장한 중세 판타지', promptSnippet: 'dark medieval fantasy atmosphere, moody volumetric shadows' },
  { id: 'minimalism', category: 'aesthetics', labelKo: '미니멀리즘', labelEn: 'Minimalism', hint: '여백과 핵심 형태만 남긴 스타일', promptSnippet: 'minimalist composition, generous negative space, restrained forms' },
];
