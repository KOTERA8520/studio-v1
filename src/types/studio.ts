export type ModelTier = 'FLASH' | 'PRO' | 'ULTRA';
export type PipelineStep = 'NOVEL' | 'STORYBOARD' | 'STORYBOARD_IMAGE' | 'VIDEO_SINGLE';

export interface ApiKeyConfig {
  mode: 'BYOK' | 'SERVICE_API';
  userProvidedKey?: string;
}

export interface StoryboardItem {
  id: string;
  chapterId: string;
  sceneNumber: number;
  cameraAngle: string;
  narrationOrDialogue: string;
  visualPrompt: string;
  referenceImageUrl?: string;
  imageStatus?: 'IDLE' | 'GENERATING' | 'COMPLETED' | 'FAILED';
  usedTier: ModelTier;
}

export interface VideoClipUnit {
  clipIndex: number;
  durationSec: number;
  motionPrompt: string;
  videoUrl?: string;
  status: 'IDLE' | 'QUEUED' | 'GENERATING' | 'COMPLETED' | 'FAILED';
  usedTier: ModelTier;
}
