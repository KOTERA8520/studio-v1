import type { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';

export type StudioStage = 'NOVEL' | 'STORYBOARD' | 'VIDEO';

export interface ScenarioPart {
  partIndex: 1 | 2 | 3; // 1장 -> 3파트(각 60초)
  title: string;
  durationSec: 60;
  bgmMood: string;
  sfxCues: string[];
  actionBeat: string;
  emotionArc: string;
  dialogueLines: {
    speaker: string;
    line: string;
    bubbleType: 'speech' | 'shout' | 'thought' | 'caption';
    posHint: 'top' | 'mid-left' | 'mid-right' | 'bottom';
  }[];
}

export interface WebtoonCutSheet {
  sheetIndex: 1 | 2 | 3 | 4 | 5; // 1콘티 = 5시트 (9:16)
  aspectRatio: '9:16';
  panelsPerSheet: 3; // 총 15컷
  cleanImageUrl?: string;
  publishedImageUrl?: string;
  narrationBox?: string;
  sfxOverlay?: string;
}

export interface StoryboardStubPayload {
  projectId: string;
  chapterNumber: number;
  scenarioParts: ScenarioPart[];
  units: {
    unitIndex: 1 | 2 | 3;
    summary: string;
    sheets: WebtoonCutSheet[];
    status: 'STUB' | 'READY' | 'GENERATING';
  }[];
  legacyItems?: StoryboardItem[];
}

export interface ShortformStubPayload {
  projectId: string;
  chapterNumber: number;
  unitIndex: 1 | 2 | 3;
  targetDurationSec: 60;
  clips: VideoClipUnit[];
  tier: ModelTier;
  status: 'STUB' | 'QUEUED' | 'READY';
}
