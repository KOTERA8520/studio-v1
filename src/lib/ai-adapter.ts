import { ApiKeyConfig, ModelTier, PipelineStep } from '@/types/studio';

const ENGINE_ROUTING_MAP: Record<PipelineStep, Record<ModelTier, string>> = {
  NOVEL: {
    FLASH: 'google/gemini-2.5-flash',
    PRO: 'anthropic/claude-3.5-sonnet',
    ULTRA: 'openai/gpt-4o',
  },
  STORYBOARD: {
    FLASH: 'google/gemini-2.5-flash',
    PRO: 'anthropic/claude-3.5-sonnet',
    ULTRA: 'anthropic/claude-3.5-sonnet',
  },
  STORYBOARD_IMAGE: {
    FLASH: 'fal-ai/flux/schnell',
    PRO: 'fal-ai/flux/dev',
    ULTRA: 'fal-ai/flux-pro/v1.1-ultra',
  },
  VIDEO_SINGLE: {
    FLASH: 'fal-ai/luma-dream-machine',
    PRO: 'fal-ai/kling-video/v1.5/pro',
    ULTRA: 'fal-ai/runway-gen3/turbo',
  },
};

export function resolveApiEndpointAndKey(
  step: PipelineStep,
  tier: ModelTier,
  keyConfig: ApiKeyConfig
) {
  const targetModel = ENGINE_ROUTING_MAP[step][tier];

  const apiKey = keyConfig.mode === 'BYOK' && keyConfig.userProvidedKey
    ? keyConfig.userProvidedKey
    : process.env.SERVICE_MASTER_API_KEY || 'PHASE1_MOCK_KEY';

  return { targetModel, apiKey };
}
