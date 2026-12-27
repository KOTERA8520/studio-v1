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
  tier: VideoTierKey;
  resolution: '360p' | '720p';
  duration: number;
  includeAudio: true;
  receiptKey: string;
}

export interface VideoAdapterResult {
  jobId: string;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED';
  videoUrl: string;
  raw?: Record<string, unknown>;
}

const VIDEO_TIER_SPECS: Record<VideoTierKey, VideoTierSpec> = {
  flash: { tier: 'flash', resolution: '360p', defaultDuration: 10, costEns: 800 },
  pro: { tier: 'pro', resolution: '720p', defaultDuration: 10, costEns: 2000 },
  ultra: { tier: 'ultra', resolution: '720p', defaultDuration: 15, costEns: 3000 },
};

function getOmniAdapterConfig(req: NextRequest): { endpoint: string; apiKey: string } {
  const endpoint = String(readBindingOrEnv(req, 'GEMINI_OMNI_API_URL') || '').trim();
  const apiKey = String(
    readBindingOrEnv(req, 'GOOGLE_VIDEO_API_KEY') ||
      readBindingOrEnv(req, 'GEMINI_API_KEY') ||
      '',
  ).trim();
  return { endpoint, apiKey };
}

/**
 * gemini-omni-1.2-flash 호출 인터페이스 어댑터
 * - 공식 REST 엔드포인트·응답 스키마 확정 시 본 함수 내부 매핑만 교체하면 즉시 라이브 전환
 * - audio 강제 비활성/무음 옵션 금지 (기본 오디오 유지)
 */
async function invokeGeminiOmniVideoAdapter(
  input: VideoAdapterRequest,
  config: { endpoint: string; apiKey: string },
): Promise<VideoAdapterResult> {
  const upstreamRes = await fetch(config.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': config.apiKey,
    },
    signal: AbortSignal.timeout(60000),
    body: JSON.stringify({
      model: input.model,
      prompt: input.prompt,
      ...(input.referenceImageUrl ? { referenceImageUrl: input.referenceImageUrl } : {}),
      tier: input.tier,
      resolution: input.resolution,
      duration: input.duration,
      includeAudio: true,
    }),
  });

  const upstreamJson = (await upstreamRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!upstreamRes.ok || !upstreamJson) {
    throw new Error(`영상 API HTTP ${upstreamRes.status}`);
  }

  const videoUrl = String(upstreamJson.videoUrl || upstreamJson.url || '').trim();
  const jobId = String(upstreamJson.jobId || upstreamJson.id || input.receiptKey);
  const rawStatus = String(upstreamJson.status || '').toUpperCase();
  const status: VideoAdapterResult['status'] =
    rawStatus === 'COMPLETED' || videoUrl
      ? 'COMPLETED'
      : rawStatus === 'PROCESSING'
        ? 'PROCESSING'
        : 'QUEUED';

  return { jobId, status, videoUrl, raw: upstreamJson };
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
    if (!prompt && !referenceImageUrl) {
      return NextResponse.json(
        { success: false, error: '영상 생성 프롬프트 또는 참조 이미지가 필요합니다.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // 실결제 차감 전 가드(503): 실제 엔드포인트·응답 스키마 연동 전에는 0엔스 상태로 즉시 차단
    const adapterConfig = getOmniAdapterConfig(req);
    if (!adapterConfig.endpoint || !adapterConfig.apiKey) {
      return NextResponse.json(
        {
          success: false,
          code: 'VIDEO_ADAPTER_NOT_CONFIGURED',
          chargedEns: 0,
          model: VIDEO_MODEL_ID,
          tier: spec.tier,
          resolution: spec.resolution,
          duration: durationCheck.duration,
          estimatedCostEns: spec.costEns,
          error:
            '3층 숏폼 영상 API(gemini-omni-1.2-flash) 엔드포인트 연결 대기 중입니다. 엔스는 차감되지 않았습니다.',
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
          tier: spec.tier,
          resolution: spec.resolution,
          duration: durationCheck.duration,
          includeAudio: true,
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
