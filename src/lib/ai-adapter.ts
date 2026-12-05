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

function isRetryableError(status: number, bodyText: string): boolean {
  if (status === 429 || status === 500 || status === 502 || status === 503) {
    return true;
  }
  const lower = bodyText.toLowerCase();
  return (
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('temporarily unavailable') ||
    lower.includes('resource_exhausted') ||
    lower.includes('unavailable')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractResponseText(json: any): string {
  const candidates = json?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return '';
  }

  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts)) {
    return '';
  }

  const nonThoughtText = parts
    .filter((p: any) => p?.thought !== true && typeof p?.text === 'string')
    .map((p: any) => p.text)
    .join('')
    .trim();

  if (nonThoughtText) {
    return nonThoughtText;
  }

  return parts
    .map((p: any) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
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

  const requestBody: Record<string, any> = {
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
      thinkingConfig: {
        thinkingBudget: 512,
      },
    },
  };

  const maxRetries = 1;
  let lastResponse: Response | null = null;
  let lastRawText = '';

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
      });

      const rawText = await response.text();
      lastResponse = response;
      lastRawText = rawText;

      if (response.ok) {
        let json: any = null;
        try {
          json = rawText ? JSON.parse(rawText) : null;
        } catch {
          json = null;
        }

        const candidates = json?.candidates;
        if (!Array.isArray(candidates) || candidates.length === 0) {
          const blockReason = json?.promptFeedback?.blockReason;
          throw new Error(
            `[${modelName}] 응답 후보(candidates)가 비어 있습니다.${blockReason ? ` (차단 사유: ${blockReason})` : ''}`
          );
        }

        const outputText = extractResponseText(json);
        if (!outputText) {
          const finishReason = candidates[0]?.finishReason || 'unknown';
          throw new Error(
            `[${modelName}] 생성된 텍스트가 비어 있습니다. (finishReason: ${finishReason})`
          );
        }

        return outputText;
      }

      if (!isRetryableError(response.status, rawText) || attempt === maxRetries) {
        let json: any = null;
        try {
          json = rawText ? JSON.parse(rawText) : null;
        } catch {
          json = null;
        }
        const apiErrMsg =
          json?.error?.message ||
          rawText ||
          `Gemini API 요청 실패 (HTTP ${response.status})`;
        const retrySuffix = attempt > 0 ? ` (자동 재시도 ${attempt}회 후 실패)` : '';
        throw new Error(`[${modelName}] Gemini API 오류: ${apiErrMsg}${retrySuffix}`);
      }

      await sleep(1000);
    } catch (err: any) {
      const message = typeof err?.message === 'string' ? err.message : '';
      const isNetworkOrFetchErr =
        !lastResponse ||
        message.toLowerCase().includes('fetch') ||
        message.toLowerCase().includes('network') ||
        message.toLowerCase().includes('timeout');

      if (!isNetworkOrFetchErr || attempt === maxRetries) {
        if (message.includes(`[${modelName}]`)) {
          throw err;
        }
        throw new Error(
          `[${modelName}] 요청 처리 중 오류: ${message || lastRawText || '알 수 없는 오류'}`
        );
      }

      await sleep(1000);
    }
  }

  throw new Error(
    `[${modelName}] Gemini API 응답을 받지 못했습니다. (HTTP ${lastResponse?.status ?? 'unknown'})`
  );
}
