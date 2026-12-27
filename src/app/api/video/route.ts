import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_ULTRA_LOCK_MESSAGE,
  ENS_ULTRA_MIN_BALANCE,
  adjustEnsBalance,
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
  readBindingOrEnv,
  verifyChairmanRequest,
} from '@/lib/ensPoints';

export const runtime = 'edge';

const VIDEO_MODEL_ID = 'gemini-omni-1.2-flash';
const DEFAULT_OMNI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions';

type VideoTierKey = 'flash' | 'pro' | 'ultra';

interface VideoTierSpec {
  tier: VideoTierKey;
  resolution: '360p' | '720p';
  defaultDuration: 10 | 15;
  costEns: number;
}

export interface VideoAdapterRequest {
  model: string;
  prompt: string;
  referenceImageUrl?: string;
  previousInteractionId?: string;
  tier: VideoTierKey;
  resolution: '360p' | '720p';
  duration: number;
  receiptKey: string;
  rawBodyOverride?: Record<string, unknown>;
}

export interface VideoAdapterResult {
  httpStatus: number;
  jobId: string;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'UNKNOWN';
  videoUrl: string;
  videoTokens?: number;
  responseKeys: string[];
  raw: Record<string, unknown>;
}

const VIDEO_TIER_SPECS: Record<VideoTierKey, VideoTierSpec> = {
  flash: { tier: 'flash', resolution: '360p', defaultDuration: 10, costEns: 800 },
  pro: { tier: 'pro', resolution: '720p', defaultDuration: 10, costEns: 2000 },
  ultra: { tier: 'ultra', resolution: '720p', defaultDuration: 15, costEns: 3000 },
};

function getOmniAdapterConfig(req: NextRequest): {
  endpoint: string;
  apiKey: string;
  liveEnabled: boolean;
} {
  const customEndpoint = String(readBindingOrEnv(req, 'GEMINI_OMNI_API_URL') || '').trim();
  const endpoint = customEndpoint || DEFAULT_OMNI_ENDPOINT;
  const apiKey = String(
    readBindingOrEnv(req, 'GOOGLE_VIDEO_API_KEY') ||
      readBindingOrEnv(req, 'GEMINI_API_KEY') ||
      '',
  ).trim();
  const liveFlag = String(readBindingOrEnv(req, 'VIDEO_LIVE_ENABLED') || '')
    .trim()
    .toLowerCase();
  const liveEnabled = liveFlag === 'true' || liveFlag === '1';
  return { endpoint, apiKey, liveEnabled };
}

function collectNestedKeys(obj: unknown, prefix = '', depth = 0): string[] {
  if (!obj || typeof obj !== 'object' || depth > 3) return [];
  const out: string[] = [];
  if (Array.isArray(obj)) {
    if (obj.length > 0) {
      out.push(...collectNestedKeys(obj[0], `${prefix}[0]`, depth + 1));
    }
    return out;
  }
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${k}` : k;
    out.push(path);
    if (v && typeof v === 'object') {
      out.push(...collectNestedKeys(v, path, depth + 1));
    }
  }
  return Array.from(new Set(out)).slice(0, 80);
}

function looksLikeMp4Base64(b64: string): boolean {
  const s = b64.trim();
  if (s.length < 120) return false;
  return (
    s.startsWith('AAAA') ||
    s.startsWith('AAA') ||
    s.slice(0, 32).includes('Z3R5c') ||
    s.slice(0, 32).includes('ZnR5c')
  );
}

function extractVideoFromInteractionSteps(json: Record<string, unknown>): string {
  const steps = json.steps;
  if (!Array.isArray(steps)) return '';
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i] as Record<string, unknown> | null;
    if (!step || typeof step !== 'object') continue;
    if (step.type !== 'model_output' || !Array.isArray(step.content)) continue;
    for (const part of step.content) {
      const p = part as Record<string, unknown> | null;
      if (!p || typeof p !== 'object') continue;
      if (p.type === 'video' && typeof p.data === 'string' && p.data.trim()) {
        const mime = typeof p.mime_type === 'string' && p.mime_type.startsWith('video/')
          ? p.mime_type
          : 'video/mp4';
        return `data:${mime};base64,${p.data.trim()}`;
      }
    }
  }
  return '';
}

function extractVideoTokensFromUsage(json: Record<string, unknown>): number {
  const usage = json.usage as Record<string, unknown> | undefined;
  const modalities = usage?.output_tokens_by_modality;
  if (!Array.isArray(modalities)) return 0;
  const videoMod = modalities.find(
    (m) => m && typeof m === 'object' && (m as Record<string, unknown>).modality === 'video',
  ) as Record<string, unknown> | undefined;
  return Number(videoMod?.tokens ?? 0) || 0;
}

function extractVideoUrlDefensive(node: unknown, depth = 0): string {
  if (!node || typeof node !== 'object' || depth > 7) return '';
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = extractVideoUrlDefensive(item, depth + 1);
      if (found) return found;
    }
    return '';
  }

  const rec = node as Record<string, unknown>;
  const mime = String(rec.mime_type || rec.mimeType || rec.contentType || rec.media_type || '').toLowerCase();
  const directUrl = rec.videoUrl || rec.video_url || rec.file_uri || rec.uri || rec.url;
  if (typeof directUrl === 'string' && directUrl.trim()) {
    const trimmed = directUrl.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('data:video/')) {
      return trimmed;
    }
  }

  const inlineData = rec.data || rec.bytes || rec.base64 || rec.b64_data;
  if (typeof inlineData === 'string' && inlineData.trim()) {
    const b64 = inlineData.trim();
    if (b64.startsWith('data:video/')) return b64;
    if (mime.startsWith('video/') || looksLikeMp4Base64(b64)) {
      const safeMime = mime.startsWith('video/') ? mime : 'video/mp4';
      return `data:${safeMime};base64,${b64}`;
    }
  }

  const priorityKeys = ['outputs', 'steps', 'content', 'parts', 'inlineData', 'inline_data', 'video', 'media', 'result'];
  for (const k of priorityKeys) {
    if (k in rec) {
      const found = extractVideoUrlDefensive(rec[k], depth + 1);
      if (found) return found;
    }
  }
  for (const [k, v] of Object.entries(rec)) {
    if (priorityKeys.includes(k)) continue;
    if (v && typeof v === 'object') {
      const found = extractVideoUrlDefensive(v, depth + 1);
      if (found) return found;
    }
  }
  return '';
}

function summarizeRawForProbe(node: unknown, depth = 0): unknown {
  if (depth > 6) return '[MAX_DEPTH]';
  if (typeof node === 'string') {
    if (node.length > 320) {
      return `[STRING len=${node.length} head="${node.slice(0, 48)}..."]`;
    }
    return node;
  }
  if (Array.isArray(node)) {
    return node.slice(0, 8).map((item) => summarizeRawForProbe(item, depth + 1));
  }
  if (node && typeof node === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      out[k] = summarizeRawForProbe(v, depth + 1);
    }
    return out;
  }
  return node;
}

/**
 * gemini-omni-1.2-flash 호출 인터페이스 어댑터
 * - 기본 엔드포인트: POST https://generativelanguage.googleapis.com/v1beta/interactions
 * - audio 강제 비활성/무음 옵션 사용 금지 (기본 내장 오디오 유지)
 * - PROBE 응답 원문 키 구조 확인 후 본 함수 내부 요청/응답 매핑 최종 고정
 */
async function invokeGeminiOmniVideoAdapter(
  input: VideoAdapterRequest,
  config: { endpoint: string; apiKey: string },
): Promise<VideoAdapterResult> {
  const requestBody: Record<string, unknown> = input.rawBodyOverride
    ? input.rawBodyOverride
    : {
        model: input.model,
        input: input.referenceImageUrl
          ? [
              { type: 'text', text: input.prompt },
              { type: 'image', uri: input.referenceImageUrl },
            ]
          : input.prompt,
        ...(input.previousInteractionId
          ? { previous_interaction_id: input.previousInteractionId }
          : {}),
      };

  const upstreamRes = await fetch(config.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey,
    },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify(requestBody),
  });

  const rawText = await upstreamRes.text().catch(() => '');
  let parsedJson: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawText);
    parsedJson = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : { value: parsed };
  } catch {
    parsedJson = { rawText: rawText.slice(0, 4000) };
  }

  const responseKeys = collectNestedKeys(parsedJson);
  const videoUrl =
    extractVideoFromInteractionSteps(parsedJson) ||
    extractVideoUrlDefensive(parsedJson);
  const videoTokens = extractVideoTokensFromUsage(parsedJson);
  const jobId = String(
    parsedJson.id || parsedJson.interaction_id || parsedJson.jobId || input.receiptKey,
  );
  const rawStatus = String(parsedJson.status || parsedJson.state || '').toUpperCase();
  const status: VideoAdapterResult['status'] = videoUrl
    ? 'COMPLETED'
    : rawStatus === 'COMPLETED' || rawStatus === 'DONE' || rawStatus === 'SUCCEEDED'
      ? 'COMPLETED'
      : rawStatus === 'PROCESSING' || rawStatus === 'IN_PROGRESS' || rawStatus === 'RUNNING'
        ? 'PROCESSING'
        : rawStatus === 'QUEUED' || rawStatus === 'PENDING'
          ? 'QUEUED'
          : 'UNKNOWN';

  if (!upstreamRes.ok) {
    const err = new Error(
      `영상 API HTTP ${upstreamRes.status} (${rawText.slice(0, 260)})`,
    ) as Error & { httpStatus?: number; responseKeys?: string[]; raw?: Record<string, unknown> };
    err.httpStatus = upstreamRes.status;
    err.responseKeys = responseKeys;
    err.raw = parsedJson;
    throw err;
  }

  return {
    httpStatus: upstreamRes.status,
    jobId,
    status,
    videoUrl,
    videoTokens,
    responseKeys,
    raw: parsedJson,
  };
}

function resolveVideoDuration(
  spec: VideoTierSpec,
  rawDuration: unknown,
): { ok: true; duration: number } | { ok: false; error: string } {
  const num =
    rawDuration === undefined || rawDuration === null || rawDuration === ''
      ? spec.defaultDuration
      : Math.trunc(Number(rawDuration));
  if (!Number.isFinite(num)) {
    return { ok: false, error: '유효한 영상 길이(초)를 입력해 주세요.' };
  }
  if (spec.resolution === '360p' && (num < 3 || num > 10)) {
    return {
      ok: false,
      error: '360p 해상도는 3~10초만 생성할 수 있습니다. (15초 요청 차단)',
    };
  }
  if (spec.resolution === '720p' && (num < 3 || num > 15)) {
    return {
      ok: false,
      error: '720p 해상도는 3~15초만 생성할 수 있습니다.',
    };
  }
  return { ok: true, duration: num };
}

export async function GET(req: NextRequest) {
  try {
    const [userSession, isChairman] = await Promise.all([
      getVerifiedUserFromRequest(req),
      verifyChairmanRequest(req),
    ]);
    if (!userSession && !isChairman) {
      return NextResponse.json({ success: false, error: '로그인이 필요합니다.' }, { status: 401 });
    }

    const jobId = String(req.nextUrl.searchParams.get('jobId') || '').trim();
    if (!jobId) {
      return NextResponse.json({ success: false, error: 'jobId 파라미터가 필요합니다.' }, { status: 400 });
    }

    const config = getOmniAdapterConfig(req);
    if (!config.apiKey) {
      return NextResponse.json(
        { success: false, error: 'Google API 키가 설정되지 않았습니다.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const statusUrl = `${config.endpoint.replace(/\/+$/, '')}/${encodeURIComponent(jobId)}`;
    const upstreamRes = await fetch(statusUrl, {
      method: 'GET',
      headers: { 'x-goog-api-key': config.apiKey },
      signal: AbortSignal.timeout(15000),
    });
    const rawText = await upstreamRes.text().catch(() => '');
    let parsedJson: Record<string, unknown> = {};
    try {
      const p = JSON.parse(rawText);
      parsedJson = p && typeof p === 'object' ? (p as Record<string, unknown>) : { value: p };
    } catch {
      parsedJson = { rawText: rawText.slice(0, 4000) };
    }

    return NextResponse.json(
      {
        success: upstreamRes.ok,
        httpStatus: upstreamRes.status,
        statusUrl,
        jobId,
        videoUrl: extractVideoUrlDefensive(parsedJson),
        responseKeys: collectNestedKeys(parsedJson),
        raw: parsedJson,
      },
      { status: upstreamRes.ok ? 200 : upstreamRes.status, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '상태 조회 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const [userSession, isChairman] = await Promise.all([
      getVerifiedUserFromRequest(req),
      verifyChairmanRequest(req),
    ]);
    if (!userSession && !isChairman) {
      return NextResponse.json(
        {
          success: false,
          needAuth: true,
          authUrl: '/api/drive/auth',
          error: '이 작업은 작업실 입장하신 후 이용하실 수 있습니다',
        },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const mode = String(body.mode || '').trim().toUpperCase();
    const rawTier = String(body.tier || 'flash').trim().toLowerCase() as VideoTierKey;
    if (!Object.prototype.hasOwnProperty.call(VIDEO_TIER_SPECS, rawTier)) {
      return NextResponse.json(
        { success: false, error: '지원하지 않는 티어입니다. (flash / pro / ultra)' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const spec = VIDEO_TIER_SPECS[rawTier];
    const requestedResolution = body.resolution
      ? String(body.resolution).trim().toLowerCase()
      : spec.resolution;
    if (requestedResolution === '360p' && Number(body.duration) > 10) {
      return NextResponse.json(
        { success: false, error: '360p 해상도는 최대 10초까지만 지원됩니다. (15초 요청 차단)' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const durationCheck = resolveVideoDuration(spec, body.duration);
    if (!durationCheck.ok) {
      return NextResponse.json(
        { success: false, error: durationCheck.error },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const prompt = String(body.prompt || '').trim();
    const referenceImageUrl = String(body.referenceImageUrl || '').trim();
    const previousInteractionId = String(body.previousInteractionId || '').trim();
    if (!prompt && !referenceImageUrl) {
      return NextResponse.json(
        { success: false, error: '영상 생성 프롬프트 또는 참조 이미지가 필요합니다.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const adapterConfig = getOmniAdapterConfig(req);

    // 총감독 전용 무차감(0엔스) 실호출 스키마 프로브: 응답 JSON 원문 키 구조 확인용
    if (mode === 'PROBE') {
      if (!isChairman) {
        return NextResponse.json(
          { success: false, error: 'PROBE 모드는 총감독 권한이 필요합니다.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      if (!adapterConfig.apiKey) {
        return NextResponse.json(
          {
            success: false,
            chargedEns: 0,
            endpoint: adapterConfig.endpoint,
            error: 'GOOGLE_VIDEO_API_KEY 또는 GEMINI_API_KEY 환경변수가 없습니다.',
          },
          { status: 503, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      try {
        const probeRes = await invokeGeminiOmniVideoAdapter(
          {
            model: VIDEO_MODEL_ID,
            prompt,
            ...(referenceImageUrl ? { referenceImageUrl } : {}),
            ...(previousInteractionId ? { previousInteractionId } : {}),
            tier: spec.tier,
            resolution: spec.resolution,
            duration: durationCheck.duration,
            receiptKey: `PROBE_${Date.now()}`,
            ...(body.rawBody && typeof body.rawBody === 'object' && !Array.isArray(body.rawBody)
              ? { rawBodyOverride: body.rawBody as Record<string, unknown> }
              : {}),
          },
          adapterConfig,
        );
        return NextResponse.json(
          {
            success: true,
            mode: 'PROBE',
            chargedEns: 0,
            endpoint: adapterConfig.endpoint,
            model: VIDEO_MODEL_ID,
            httpStatus: probeRes.httpStatus,
            extractedJobId: probeRes.jobId,
            extractedStatus: probeRes.status,
            hasExtractedVideo: Boolean(probeRes.videoUrl),
            extractedVideoKind: probeRes.videoUrl.startsWith('data:')
              ? 'inline-data-url'
              : probeRes.videoUrl.startsWith('http')
                ? 'http-url'
                : 'none',
            extractedVideoLength: probeRes.videoUrl.length,
            extractedVideoHead: probeRes.videoUrl.slice(0, 80),
            responseKeys: probeRes.responseKeys,
            raw: summarizeRawForProbe(probeRes.raw),
          },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      } catch (probeErr) {
        const e = probeErr as Error & {
          httpStatus?: number;
          responseKeys?: string[];
          raw?: Record<string, unknown>;
        };
        return NextResponse.json(
          {
            success: false,
            mode: 'PROBE',
            chargedEns: 0,
            endpoint: adapterConfig.endpoint,
            model: VIDEO_MODEL_ID,
            httpStatus: e.httpStatus ?? 502,
            error: e.message,
            responseKeys: e.responseKeys || [],
            raw: summarizeRawForProbe(e.raw || {}),
          },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    // 실결제 차감 전 가드(503): VIDEO_LIVE_ENABLED=true 전환 및 키 확인 전에는 DB 쓰기·차감 0건
    if (!adapterConfig.liveEnabled || !adapterConfig.endpoint || !adapterConfig.apiKey) {
      return NextResponse.json(
        {
          success: false,
          code: 'VIDEO_ADAPTER_NOT_LIVE',
          chargedEns: 0,
          model: VIDEO_MODEL_ID,
          endpoint: adapterConfig.endpoint,
          liveEnabled: adapterConfig.liveEnabled,
          hasApiKey: Boolean(adapterConfig.apiKey),
          tier: spec.tier,
          resolution: spec.resolution,
          duration: durationCheck.duration,
          estimatedCostEns: spec.costEns,
          error:
            '3층 숏폼 영상 API(gemini-omni-1.2-flash) 실응답 검증 대기 중입니다. 엔스는 차감되지 않았습니다.',
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const chargeEmail = userSession?.email || '';
    if (chargeEmail) {
      const user = await ensureEnsUser(db, chargeEmail, userSession?.nickname);
      if (spec.tier === 'ultra' && !isChairman && user.balance_ens < ENS_ULTRA_MIN_BALANCE) {
        return NextResponse.json(
          { success: false, code: 'ULTRA_LOCKED', error: ENS_ULTRA_LOCK_MESSAGE },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    const receiptKey = `VID_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let deductedBalance: number | null = null;
    let earnedEns: number | null = null;

    if (chargeEmail) {
      const chargeReason = `숏폼영상 생성(${spec.tier}/${spec.resolution}/${durationCheck.duration}s) [KEY:${receiptKey}]`;
      const deductRes = await adjustEnsBalance(
        db,
        chargeEmail,
        -spec.costEns,
        chargeReason,
        chargeEmail,
        userSession?.nickname,
      );
      if (!deductRes.ok || !deductRes.user) {
        return NextResponse.json(
          {
            success: false,
            code: 'INSUFFICIENT_ENS',
            error: deductRes.error || `엔스포인트가 부족합니다. (필요: ${spec.costEns}엔스)`,
          },
          { status: 402, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      deductedBalance = deductRes.user.balance_ens;
      earnedEns = deductRes.user.earned_ens;
    }

    try {
      const result = await invokeGeminiOmniVideoAdapter(
        {
          model: VIDEO_MODEL_ID,
          prompt,
          ...(referenceImageUrl ? { referenceImageUrl } : {}),
          ...(previousInteractionId ? { previousInteractionId } : {}),
          tier: spec.tier,
          resolution: spec.resolution,
          duration: durationCheck.duration,
          receiptKey,
        },
        adapterConfig,
      );

      return NextResponse.json(
        {
          success: true,
          model: VIDEO_MODEL_ID,
          tier: spec.tier,
          resolution: spec.resolution,
          duration: durationCheck.duration,
          costEns: spec.costEns,
          balanceEns: deductedBalance,
          earnedEns,
          receiptKey,
          jobId: result.jobId,
          status: result.status,
          videoUrl: result.videoUrl,
          videoTokens: result.videoTokens ?? 0,
          responseKeys: result.responseKeys,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    } catch (upstreamErr) {
      if (chargeEmail) {
        const refund = await adjustEnsBalance(
          db,
          chargeEmail,
          spec.costEns,
          `자동 환불: 숏폼 생성 실패(${spec.tier}) [REFUND:${receiptKey}]`,
          'SYSTEM',
        );
        deductedBalance = refund.user?.balance_ens ?? deductedBalance;
      }
      return NextResponse.json(
        {
          success: false,
          refunded: Boolean(chargeEmail),
          balanceEns: deductedBalance,
          receiptKey,
          model: VIDEO_MODEL_ID,
          error:
            upstreamErr instanceof Error
              ? `${upstreamErr.message} (${spec.costEns}엔스 자동 환불 완료)`
              : `영상 생성 실패 (${spec.costEns}엔스 자동 환불 완료)`,
        },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '동영상 API 처리 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
