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

/**
 * [긴급 과금 방어 하드 잠금]
 * 협회장님 전략 지시(실연동 차단 · 무료 제작 가이드 우회 · 0원 방어)에 따라
 * 환경변수(VIDEO_LIVE_ENABLED) 상태와 무관하게 외부 유료 API 실호출을 영구 차단합니다.
 */
const VIDEO_UPSTREAM_HARD_DISABLED = true;

const VIDEO_UPGRADING_MESSAGE =
  '현재 더 저렴하고 가성비 높은 동영상 연동 엔진을 준비 중입니다. 엔스는 차감되지 않았으니(0원), 무료 제작 가이드를 이용해 보시기 바랍니다.';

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
}

const VIDEO_TIER_SPECS: Record<VideoTierKey, VideoTierSpec> = {
  flash: { tier: 'flash', resolution: '360p', defaultDuration: 10, costEns: 1000 },
  pro: { tier: 'pro', resolution: '720p', defaultDuration: 10, costEns: 2000 },
  ultra: { tier: 'ultra', resolution: '720p', defaultDuration: 15, costEns: 3000 },
};

const IN_FLIGHT_LOCK_TTL_MS = 90_000;
const inFlightLocks = new Map<string, number>();

function acquireInFlightLock(lockKey: string): boolean {
  const now = Date.now();
  const prev = inFlightLocks.get(lockKey);
  if (prev && now - prev < IN_FLIGHT_LOCK_TTL_MS) {
    return false;
  }
  inFlightLocks.set(lockKey, now);
  return true;
}

function releaseInFlightLock(lockKey: string): void {
  inFlightLocks.delete(lockKey);
}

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
  const liveEnabled =
    !VIDEO_UPSTREAM_HARD_DISABLED && (liveFlag === 'true' || liveFlag === '1');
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
    if (k === 'signature' || k === 'data' || k === 'bytes' || k === 'base64') continue;
    const path = prefix ? `${prefix}.${k}` : k;
    out.push(path);
    if (v && typeof v === 'object') {
      out.push(...collectNestedKeys(v, path, depth + 1));
    }
  }
  return Array.from(new Set(out)).slice(0, 80);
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

function extractHttpVideoUrlOnly(node: unknown, depth = 0): string {
  if (!node || typeof node !== 'object' || depth > 7) return '';
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = extractHttpVideoUrlOnly(item, depth + 1);
      if (found) return found;
    }
    return '';
  }
  const rec = node as Record<string, unknown>;
  const directUrl = rec.videoUrl || rec.video_url || rec.file_uri || rec.uri || rec.url;
  if (typeof directUrl === 'string' && directUrl.trim()) {
    const trimmed = directUrl.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return trimmed;
    }
  }
  for (const v of Object.values(rec)) {
    if (v && typeof v === 'object') {
      const found = extractHttpVideoUrlOnly(v, depth + 1);
      if (found) return found;
    }
  }
  return '';
}

/**
 * gemini-omni-1.2-flash 단일 호출 어댑터 (자동 재시도 금지)
 * - VIDEO_UPSTREAM_HARD_DISABLED=true 상태에서는 절대 호출되지 않음
 */
async function invokeGeminiOmniVideoAdapter(
  input: VideoAdapterRequest,
  config: { endpoint: string; apiKey: string },
): Promise<VideoAdapterResult> {
  if (VIDEO_UPSTREAM_HARD_DISABLED) {
    throw new Error('실호출이 하드 잠금(0원 방어)으로 차단되어 있습니다.');
  }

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

  // 자동 재시도(Retry) 없음: 단 1회만 호출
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
    parsedJson = { rawText: rawText.slice(0, 1000) };
  }

  const responseKeys = collectNestedKeys(parsedJson);
  const videoUrl = extractHttpVideoUrlOnly(parsedJson);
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
      `영상 API HTTP ${upstreamRes.status} (${rawText.slice(0, 200)})`,
    ) as Error & { httpStatus?: number };
    err.httpStatus = upstreamRes.status;
    throw err;
  }

  return {
    httpStatus: upstreamRes.status,
    jobId,
    status,
    videoUrl,
    videoTokens,
    responseKeys,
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

    const config = getOmniAdapterConfig(req);
    if (VIDEO_UPSTREAM_HARD_DISABLED || !config.liveEnabled) {
      return NextResponse.json(
        {
          success: false,
          code: 'VIDEO_ENGINE_UPGRADING',
          chargedEns: 0,
          realUpstreamCalled: false,
          error: VIDEO_UPGRADING_MESSAGE,
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const jobId = String(req.nextUrl.searchParams.get('jobId') || '').trim();
    if (!jobId) {
      return NextResponse.json({ success: false, error: 'jobId 파라미터가 필요합니다.' }, { status: 400 });
    }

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
      parsedJson = { rawText: rawText.slice(0, 1000) };
    }

    return NextResponse.json(
      {
        success: upstreamRes.ok,
        httpStatus: upstreamRes.status,
        jobId,
        videoUrl: extractHttpVideoUrlOnly(parsedJson),
        responseKeys: collectNestedKeys(parsedJson),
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
  let lockKey = '';
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, chargedEns: 0, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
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
          chargedEns: 0,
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
        { success: false, chargedEns: 0, error: '지원하지 않는 티어입니다. (flash / pro / ultra)' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const spec = VIDEO_TIER_SPECS[rawTier];
    const requestedResolution = body.resolution
      ? String(body.resolution).trim().toLowerCase()
      : spec.resolution;
    if (requestedResolution === '360p' && Number(body.duration) > 10) {
      return NextResponse.json(
        { success: false, chargedEns: 0, error: '360p 해상도는 최대 10초까지만 지원됩니다. (15초 요청 차단)' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const durationCheck = resolveVideoDuration(spec, body.duration);
    if (!durationCheck.ok) {
      return NextResponse.json(
        { success: false, chargedEns: 0, error: durationCheck.error },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const adapterConfig = getOmniAdapterConfig(req);

    // [패치 2] PROBE 모드 실호출 영구 금지: 구글 API 호출 0회 · 과금 0원 · 로컬 헬스체크만 반환
    if (mode === 'PROBE') {
      if (!isChairman) {
        return NextResponse.json(
          { success: false, chargedEns: 0, error: 'PROBE 모드는 총감독 권한이 필요합니다.' },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      return NextResponse.json(
        {
          success: true,
          mode: 'PROBE_LOCAL_MOCK',
          chargedEns: 0,
          realUpstreamCalled: false,
          hardDisabled: VIDEO_UPSTREAM_HARD_DISABLED,
          liveEnabled: adapterConfig.liveEnabled,
          hasApiKey: Boolean(adapterConfig.apiKey),
          model: VIDEO_MODEL_ID,
          tierSpecs: VIDEO_TIER_SPECS,
          message: 'PROBE 실호출이 영구 차단되었습니다. (구글 API 호출 0회 · 과금 0원)',
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const prompt = String(body.prompt || '').trim();
    const referenceImageUrl = String(body.referenceImageUrl || '').trim();
    const previousInteractionId = String(body.previousInteractionId || '').trim();
    if (!prompt && !referenceImageUrl) {
      return NextResponse.json(
        { success: false, chargedEns: 0, error: '영상 생성 프롬프트 또는 참조 이미지가 필요합니다.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // [패치 3] 실결제 차감 전 하드 가드(503): DB 쓰기·엔스 차감 0건 · 외부 API 호출 0건
    if (VIDEO_UPSTREAM_HARD_DISABLED || !adapterConfig.liveEnabled || !adapterConfig.endpoint || !adapterConfig.apiKey) {
      return NextResponse.json(
        {
          success: false,
          code: 'VIDEO_ENGINE_UPGRADING',
          chargedEns: 0,
          realUpstreamCalled: false,
          model: VIDEO_MODEL_ID,
          liveEnabled: adapterConfig.liveEnabled,
          tier: spec.tier,
          resolution: spec.resolution,
          duration: durationCheck.duration,
          estimatedCostEns: spec.costEns,
          error: VIDEO_UPGRADING_MESSAGE,
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    // 중복 호출 방어 (In-flight Lock)
    const lockIdentity = userSession?.email || (isChairman ? 'chairman' : 'anon');
    lockKey = `${lockIdentity}:${String(body.projectId || 'default')}:${String(body.sceneNumber || 0)}:${String(body.clipIndex || 0)}`;
    if (!acquireInFlightLock(lockKey)) {
      lockKey = '';
      return NextResponse.json(
        {
          success: false,
          code: 'IN_FLIGHT_LOCKED',
          chargedEns: 0,
          error: '동일한 컷의 영상 생성 요청이 이미 처리 중입니다. 잠시만 기다려 주세요.',
        },
        { status: 409, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const chargeEmail = userSession?.email || '';
    if (chargeEmail) {
      const user = await ensureEnsUser(db, chargeEmail, userSession?.nickname);
      if (spec.tier === 'ultra' && !isChairman && user.balance_ens < ENS_ULTRA_MIN_BALANCE) {
        return NextResponse.json(
          { success: false, code: 'ULTRA_LOCKED', chargedEns: 0, error: ENS_ULTRA_LOCK_MESSAGE },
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
            chargedEns: 0,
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
      { success: false, chargedEns: 0, error: err instanceof Error ? err.message : '동영상 API 처리 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  } finally {
    if (lockKey) {
      releaseInFlightLock(lockKey);
    }
  }
}