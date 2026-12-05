import { getRequestContext } from '@cloudflare/next-on-pages';
import { ApiKeyConfig, ModelTier, PipelineStep } from '@/types/studio';

export const ENGINE_ROUTING_MAP: Record<ModelTier, string> = {
  ULTRA: 'gemini-4-hydrogen',
  PRO: 'gemini-3.8-flash',
  FLASH: 'gemini-3.5-flash-lite',
};

export interface ResolvedApiConfig {
  targetModel: string;
  apiKey: string;
  endpoint: string;
  keySource: 'USER_BYOK' | 'CF_ENV' | 'PROCESS_ENV' | 'NONE';
}

function getCfEnvObject(): Record<string, unknown> | undefined {
  try {
    const ctx = getRequestContext();
    return ctx?.env as Record<string, unknown> | undefined;
  } catch {
    return undefined;
  }
}

function getServiceMasterKey(): {
  key: string;
  source: 'CF_ENV' | 'PROCESS_ENV' | 'NONE';
  debugInfo: string;
} {
  const cfEnv = getCfEnvObject();
  const cfMaster =
    typeof cfEnv?.SERVICE_MASTER_API_KEY === 'string'
      ? cfEnv.SERVICE_MASTER_API_KEY.trim()
      : '';
  if (cfMaster) {
    return { key: cfMaster, source: 'CF_ENV', debugInfo: 'cf:SERVICE_MASTER_API_KEY' };
  }

  const cfGemini =
    typeof cfEnv?.GEMINI_API_KEY === 'string' ? cfEnv.GEMINI_API_KEY.trim() : '';
  if (cfGemini) {
    return { key: cfGemini, source: 'CF_ENV', debugInfo: 'cf:GEMINI_API_KEY' };
  }

  const procMaster = (process.env?.SERVICE_MASTER_API_KEY || '').trim();
  if (procMaster) {
    return {
      key: procMaster,
      source: 'PROCESS_ENV',
      debugInfo: 'proc:SERVICE_MASTER_API_KEY',
    };
  }

  const procGemini = (process.env?.GEMINI_API_KEY || '').trim();
  if (procGemini) {
    return { key: procGemini, source: 'PROCESS_ENV', debugInfo: 'proc:GEMINI_API_KEY' };
  }

  const cfKeys = cfEnv ? Object.keys(cfEnv).join(',') || 'empty' : 'no-ctx';
  return {
    key: '',
    source: 'NONE',
    debugInfo: `cfEnvKeys=[${cfKeys}], hasProcMaster=${Boolean(process.env?.SERVICE_MASTER_API_KEY)}`,
  };
}

export function resolveApiEndpointAndKey(
  _step: PipelineStep,
  tier: ModelTier,
  keyConfig?: ApiKeyConfig
): ResolvedApiConfig {
  const targetModel = ENGINE_ROUTING_MAP[tier] || ENGINE_ROUTING_MAP.FLASH;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`;

  if (
    keyConfig?.mode === 'BYOK' &&
    typeof keyConfig.userProvidedKey === 'string' &&
    keyConfig.userProvidedKey.trim().length > 0
  ) {
    return {
      targetModel,
      apiKey: keyConfig.userProvidedKey.trim(),
      endpoint,
      keySource: 'USER_BYOK',
    };
  }

  const serviceKey = getServiceMasterKey();
  if (!serviceKey.key) {
    throw new Error(
      `Google AI Studio API 키가 설정되지 않았습니다. 환경변수 또는 사용자 키를 확인하세요. (mode=${keyConfig?.mode ?? 'undefined'}, ${serviceKey.debugInfo})`
    );
  }

  return {
    targetModel,
    apiKey: serviceKey.key,
    endpoint,
    keySource: serviceKey.source,
  };
}

export async function generateWithGemini(
  modelName: string,
  apiKey: string,
  systemInstruction: string,
  userPrompt: string
): Promise<string> {
  const trimmedKey = (apiKey || '').trim();
  if (!trimmedKey) {
    throw new Error(
      'Google AI Studio API 키가 설정되지 않았습니다. 환경변수 또는 사용자 키를 확인하세요.'
    );
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(trimmedKey)}`;

  const requestBody = {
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
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  const rawText = await response.text();
  let json: any = null;
  try {
    json = rawText ? JSON.parse(rawText) : null;
  } catch {
    json = null;
  }

  if (!response.ok) {
    const apiErrMsg =
      json?.error?.message ||
      rawText ||
      `Gemini API 요청 실패 (HTTP ${response.status})`;
    throw new Error(`[${modelName}] Gemini API 오류: ${apiErrMsg}`);
  }

  const candidates = json?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    const blockReason = json?.promptFeedback?.blockReason;
    throw new Error(
      `[${modelName}] 응답 후보(candidates)가 비어 있습니다.${blockReason ? ` (차단 사유: ${blockReason})` : ''}`
    );
  }

  const parts = candidates[0]?.content?.parts;
  const outputText = Array.isArray(parts)
    ? parts
        .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim()
    : '';

  if (!outputText) {
    throw new Error(`[${modelName}] 생성된 텍스트가 비어 있습니다.`);
  }

  return outputText;
}
