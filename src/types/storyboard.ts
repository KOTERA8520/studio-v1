export type Tier = 'FLASH' | 'PRO' | 'ULTRA';
export type ScenarioTierOverride = 'INHERIT' | Tier;
export type ImageResolution = '360p' | '720p';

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
  category:
    | '웹툰·만화'
    | '애니메이션'
    | '실사·시네마'
    | '회화·아트'
    | '특수·장르';
  name: string;
  description: string;
  promptSuffix: string;
}
