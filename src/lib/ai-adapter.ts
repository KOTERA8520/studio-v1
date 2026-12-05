import { ApiKeyConfig, ModelTier, PipelineStep } from '@/types/studio';

const ENGINE_ROUTING_MAP: Record<PipelineStep, Record<ModelTier, string>> = {
  NOVEL: {
    FLASH: 'gemini-3.5-flash-lite',
    PRO: 'gemini-3.8-flash',
    ULTRA: 'gemini-4-hydrogen',
  },
  STORYBOARD: {
    FLASH: 'gemini-3.5-flash-lite',
    PRO: 'gemini-3.8-flash',
    ULTRA: 'gemini-4-hydrogen',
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

  const apiKey =
    keyConfig.mode === 'BYOK' && keyConfig.userProvidedKey
      ? keyConfig.userProvidedKey
      : process.env.SERVICE_MASTER_API_KEY || '';

  return { targetModel, apiKey };
}

export async function generateWithGemini(
  model: string,
  apiKey: string,
  systemInstruction: string,
  userPrompt: string
): Promise<string> {
  if (!apiKey || apiKey === 'PHASE1_MOCK_KEY') {
    throw new Error('Google AI Studio API 키가 설정되지 않았습니다. 환경변수 또는 사용자 키를 확인하세요.');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: userPrompt }],
        },
      ],
      generationConfig: {
        temperature: 0.85,
        maxOutputTokens: 8192,
      },
    }),
  });

  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const errMsg = data?.error?.message || `Gemini API 호출 실패 (HTTP ${res.status})`;
    throw new Error(errMsg);
  }

  const text =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: { text?: string }) => p.text || '')
      .join('')
      .trim() || '';

  if (!text) {
    throw new Error('Gemini 모델에서 빈 응답이 반환되었습니다.');
  }

  return text;
}
