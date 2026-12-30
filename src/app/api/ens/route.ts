import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_ACTION_COSTS,
  ENS_CHARGE_FORM_URL,
  ENS_ULTRA_MIN_BALANCE,
  type EnsPointLogRow,
  adjustEnsBalance,
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
  readBindingOrEnv,
} from '@/lib/ensPoints';
import { ensureWithdrawalSchema } from '@/lib/withdrawals';

export const runtime = 'edge';

const TTS_ENDPOINT = 'https://texttospeech.googleapis.com/v1/text:synthesize';
const TTS_COST_ENS = (ENS_ACTION_COSTS as Record<string, number>).VOICE_CHAPTER_3000 ?? 200;

const VOICE_PRESETS: Record<string, string> = {
  female: 'ko-KR-Neural2-A',
  calm: 'ko-KR-Neural2-B',
  male: 'ko-KR-Neural2-C',
  standard: 'ko-KR-Standard-A',
};

type MoodKey = 'calm' | 'tense' | 'deep' | 'bright';

const MOOD_PRESETS: Record<MoodKey, { speakingRate: number; pitch: number }> = {
  calm: { speakingRate: 0.92, pitch: -0.5 },
  tense: { speakingRate: 1.12, pitch: -1.5 },
  deep: { speakingRate: 0.88, pitch: -3.5 },
  bright: { speakingRate: 1.06, pitch: 2.0 },
};

function isPitchRestrictedVoice(name: string): boolean {
  return /Chirp/i.test(name);
}

function isSafeKoKrVoiceName(name: string): boolean {
  return /^ko-KR-[A-Za-z0-9-]+$/.test(name);
}

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

function splitTextByUtf8Bytes(rawText: string, maxBytes = 4200): string[] {
  const cleaned = rawText
    .replace(/<br\s*\/?>/gi, ',\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[제?\d+장[^\n]*\]/g, '')
    .replace(/[#*`]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  if (!cleaned) return [];
  const sentences = cleaned.split(/(?<=[.!?…\n])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const seg of sentences) {
    const piece = seg.trim();
    if (!piece) continue;
    if (utf8ByteLength(piece) > maxBytes) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      let sub = '';
      for (const ch of piece) {
        if (utf8ByteLength(sub + ch) > maxBytes) {
          chunks.push(sub);
          sub = ch;
        } else {
          sub += ch;
        }
      }
      if (sub) current = sub;
      continue;
    }
    const candidate = current ? `${current} ${piece}` : piece;
    if (utf8ByteLength(candidate) > maxBytes) {
      chunks.push(current.trim());
      current = piece;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    bin += String.fromCharCode(...slice);
  }
  return btoa(bin);
}

function concatBytes(arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    merged.set(arr, offset);
    offset += arr.length;
  }
  return merged;
}

async function synthesizeChunk(
  apiKey: string,
  text: string,
  voiceName: string,
  speakingRate: number,
  pitch: number,
): Promise<{
  ok: boolean;
  bytes?: Uint8Array;
  error?: string;
  usedVoiceName?: string;
  appliedSpeakingRate?: number;
  appliedPitch?: number;
  filteredParams?: string[];
  fallbackApplied?: boolean;
}> {
  const callApi = async (targetVoice: string, includeRate: boolean, includePitch: boolean) => {
    const audioConfig: Record<string, unknown> = { audioEncoding: 'MP3' };
    if (includeRate) audioConfig.speakingRate = speakingRate;
    if (includePitch) audioConfig.pitch = pitch;
    return fetch(`${TTS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        input: { text },
        voice: {
          languageCode: 'ko-KR',
          name: targetVoice,
        },
        audioConfig,
      }),
    });
  };

  const filteredParams: string[] = [];
  const addFiltered = (key: string) => {
    if (!filteredParams.includes(key)) filteredParams.push(key);
  };

  let usedVoiceName = voiceName;
  let fallbackApplied = false;
  let sendRate = true;
  let sendPitch = pitch !== 0 && !isPitchRestrictedVoice(voiceName);
  if (pitch !== 0 && isPitchRestrictedVoice(voiceName)) {
    addFiltered('pitch');
  }

  let res: Response | null = null;
  let lastErrMsg = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      res = await callApi(usedVoiceName, sendRate, sendPitch);
      if (res.status === 400 && sendPitch) {
        sendPitch = false;
        addFiltered('pitch');
        res = await callApi(usedVoiceName, sendRate, sendPitch);
      }
      if (res.status === 400 && sendRate) {
        sendRate = false;
        addFiltered('speakingRate');
        res = await callApi(usedVoiceName, sendRate, sendPitch);
      }
      if ((res.status === 400 || res.status === 404) && usedVoiceName !== 'ko-KR-Standard-A') {
        usedVoiceName = 'ko-KR-Standard-A';
        fallbackApplied = true;
        sendRate = true;
        sendPitch = pitch !== 0;
        res = await callApi(usedVoiceName, sendRate, sendPitch);
        if (res.status === 400 && sendPitch) {
          sendPitch = false;
          addFiltered('pitch');
          res = await callApi(usedVoiceName, sendRate, sendPitch);
        }
        if (res.status === 400 && sendRate) {
          sendRate = false;
          addFiltered('speakingRate');
          res = await callApi(usedVoiceName, sendRate, sendPitch);
        }
      }
      if (res.ok) break;
      lastErrMsg = `Google TTS HTTP ${res.status}: ${(await res.text().catch(() => '')).slice(0, 180)}`;
      if (![429, 500, 502, 503, 504].includes(res.status)) break;
    } catch (e) {
      lastErrMsg = e instanceof Error ? e.message : 'Google TTS 네트워크 오류';
    }
  }
  if (!res || !res.ok) {
    return { ok: false, error: lastErrMsg || 'Google TTS 호출 실패' };
  }
  const data = (await res.json().catch(() => null)) as { audioContent?: string } | null;
  if (!data?.audioContent) {
    return { ok: false, error: 'Google TTS 응답에 오디오 데이터가 없습니다.' };
  }
  return {
    ok: true,
    bytes: decodeBase64ToBytes(data.audioContent),
    usedVoiceName,
    appliedSpeakingRate: sendRate ? speakingRate : 1,
    appliedPitch: sendPitch ? pitch : 0,
    filteredParams,
    fallbackApplied,
  };
}

const FREE_CHARGE_AMOUNT_ENS = 200;
const FREE_CHARGE_COOLDOWN_DAYS = 30;
const FREE_CHARGE_MONTHLY_CAP_ENS = 30_000;
const FREE_CHARGE_MIN_REASON_LEN = 10;

function getKstYearMonth(date = new Date()): string {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}`;
}

function formatKstDateOnly(ms: number): string {
  const kst = new Date(ms + 9 * 60 * 60 * 1000);
  return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}-${String(kst.getUTCDate()).padStart(2, '0')}`;
}

let freeChargeSchemaReady = false;
let userNoticesSchemaReady = false;

async function ensureFreeChargeRequestsTable(db: NonNullable<ReturnType<typeof getD1Database>>) {
  if (freeChargeSchemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS free_charge_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        amount_ens INTEGER NOT NULL,
        reason TEXT NOT NULL,
        year_month TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_free_charge_email_created ON free_charge_requests(email, created_at DESC)`,
    )
    .run();
  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_free_charge_ym ON free_charge_requests(year_month)`,
    )
    .run();
  freeChargeSchemaReady = true;
}

async function getFreeChargeStatus(
  db: NonNullable<ReturnType<typeof getD1Database>>,
  email: string,
): Promise<{
  amountEns: number;
  cooldownDays: number;
  eligible: boolean;
  daysLeft: number;
  nextAvailableDate: string | null;
  lastRequestedAt: string | null;
  monthlyCapReached: boolean;
}> {
  await ensureFreeChargeRequestsTable(db);
  const ym = getKstYearMonth();
  const [lastRow, capRow] = await Promise.all([
    db
      .prepare(
        `SELECT created_at FROM free_charge_requests WHERE email = ? ORDER BY id DESC LIMIT 1`,
      )
      .bind(email)
      .first<{ created_at: string }>(),
    db
      .prepare(
        `SELECT COALESCE(SUM(amount_ens), 0) AS used_ens FROM free_charge_requests WHERE year_month = ?`,
      )
      .bind(ym)
      .first<{ used_ens: number | null }>(),
  ]);

  const usedThisMonth = Math.max(0, Math.trunc(Number(capRow?.used_ens || 0)));
  const monthlyCapReached = usedThisMonth + FREE_CHARGE_AMOUNT_ENS > FREE_CHARGE_MONTHLY_CAP_ENS;

  if (!lastRow?.created_at) {
    return {
      amountEns: FREE_CHARGE_AMOUNT_ENS,
      cooldownDays: FREE_CHARGE_COOLDOWN_DAYS,
      eligible: !monthlyCapReached,
      daysLeft: 0,
      nextAvailableDate: null,
      lastRequestedAt: null,
      monthlyCapReached,
    };
  }

  const isoUtc = `${String(lastRow.created_at).replace(' ', 'T')}Z`;
  const lastMs = Date.parse(isoUtc);
  const cooldownMs = FREE_CHARGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
  const nextMs = Number.isFinite(lastMs) ? lastMs + cooldownMs : 0;
  const nowMs = Date.now();
  const inCooldown = Number.isFinite(lastMs) && nowMs < nextMs;
  const daysLeft = inCooldown ? Math.ceil((nextMs - nowMs) / 86_400_000) : 0;

  return {
    amountEns: FREE_CHARGE_AMOUNT_ENS,
    cooldownDays: FREE_CHARGE_COOLDOWN_DAYS,
    eligible: !inCooldown && !monthlyCapReached,
    daysLeft,
    nextAvailableDate: inCooldown ? formatKstDateOnly(nextMs) : null,
    lastRequestedAt: lastRow.created_at,
    monthlyCapReached,
  };
}

async function ensureUserNoticesTable(db: NonNullable<ReturnType<typeof getD1Database>>) {
  if (userNoticesSchemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS user_notices (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        ens_delta INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        actor_email TEXT NOT NULL DEFAULT 'CHAIRMAN',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();
  userNoticesSchemaReady = true;
}

export async function GET(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const userSession = await getVerifiedUserFromRequest(req);
    if (!userSession) {
      return NextResponse.json(
        {
          success: true,
          loggedIn: false,
          balanceEns: 0,
          earnedEns: 0,
          canUseUltra: false,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const user = await ensureEnsUser(db, userSession.email, userSession.nickname);
    const mode = String(req.nextUrl.searchParams.get('mode') || '').trim().toLowerCase();

    if (mode === 'logs') {
      const rows = await db
        .prepare(
          `SELECT id, email, delta_ens, balance_after, reason, actor_email, created_at
           FROM ens_point_logs
           WHERE email = ?
           ORDER BY id DESC
           LIMIT 100`,
        )
        .bind(user.email)
        .all<EnsPointLogRow>();
      const logs = rows.results || [];
      const totalSpent = logs
        .filter((l) => l.delta_ens < 0)
        .reduce((acc, l) => acc + Math.abs(l.delta_ens), 0);
      const totalAdded = logs
        .filter((l) => l.delta_ens > 0 && !String(l.reason || '').includes('환불'))
        .reduce((acc, l) => acc + l.delta_ens, 0);
      const totalRefunded = logs
        .filter((l) => l.delta_ens > 0 && String(l.reason || '').includes('환불'))
        .reduce((acc, l) => acc + l.delta_ens, 0);
      return NextResponse.json(
        {
          success: true,
          email: user.email,
          balanceEns: user.balance_ens,
          totalSpent,
          totalAdded,
          totalRefunded,
          logs,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (mode === 'notices') {
      await ensureUserNoticesTable(db);
      const rows = await db
        .prepare(
          `SELECT id, email, ens_delta, message, is_read, actor_email, created_at
           FROM user_notices
           WHERE email = ?
           ORDER BY id DESC
           LIMIT 50`,
        )
        .bind(user.email)
        .all<{
          id: number;
          email: string;
          ens_delta: number;
          message: string;
          is_read: number;
          actor_email: string;
          created_at: string;
        }>();
      const notices = rows.results || [];
      const unreadCount = notices.filter((n) => n.is_read === 0).length;
      return NextResponse.json(
        {
          success: true,
          unreadCount,
          notices,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    let lockedEarnedEns = 0;
    try {
      const lockedRow = await db
        .prepare(
          `SELECT COALESCE(SUM(amount_ens), 0) AS locked_ens
           FROM withdrawal_requests
           WHERE email = ? AND status = 'REQUESTED'`,
        )
        .bind(user.email)
        .first<{ locked_ens: number | null }>();
      lockedEarnedEns = Math.max(0, Math.trunc(Number(lockedRow?.locked_ens || 0)));
    } catch {
      // withdrawal_requests 테이블 생성 전 환경 호환
      lockedEarnedEns = 0;
    }
    const availableEarnedEns = Math.max(0, user.earned_ens - lockedEarnedEns);

    let freeCharge = {
      amountEns: FREE_CHARGE_AMOUNT_ENS,
      cooldownDays: FREE_CHARGE_COOLDOWN_DAYS,
      eligible: true,
      daysLeft: 0,
      nextAvailableDate: null as string | null,
      lastRequestedAt: null as string | null,
      monthlyCapReached: false,
    };
    try {
      freeCharge = await getFreeChargeStatus(db, user.email);
    } catch {
      // ignore
    }

    return NextResponse.json(
      {
        success: true,
        loggedIn: true,
        email: user.email,
        nickname: user.nickname || userSession.nickname,
        balanceEns: user.balance_ens,
        earnedEns: user.earned_ens,
        lockedEarnedEns,
        availableEarnedEns,
        freeCharge,
        canUseUltra: user.balance_ens >= ENS_ULTRA_MIN_BALANCE,
        ultraMinBalance: ENS_ULTRA_MIN_BALANCE,
        chargeFormUrl: ENS_CHARGE_FORM_URL,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '엔스포인트 조회 오류' },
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

    const userSession = await getVerifiedUserFromRequest(req);
    if (!userSession) {
      return NextResponse.json(
        { success: false, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || '').trim().toUpperCase();

    if (action === 'TTS') {
      const rawKey = readBindingOrEnv(req, 'GOOGLE_TTS_API_KEY');
      const ttsApiKey = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (!ttsApiKey) {
        return NextResponse.json(
          { success: false, error: '서버에 GOOGLE_TTS_API_KEY 환경변수가 설정되지 않았습니다.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const rawText = String(body.text || '').trim();
      const chapterNo = Math.max(1, Math.trunc(Number(body.chapterNo ?? 1)) || 1);
      const voiceKey = String(body.voiceType || 'male').trim();
      const requestedVoiceRaw = String(body.voiceName || '').trim();
      const voiceName = isSafeKoKrVoiceName(requestedVoiceRaw)
        ? requestedVoiceRaw
        : VOICE_PRESETS[voiceKey] || VOICE_PRESETS.male;
      const rawMood = String(body.mood || '').trim();
      const moodKey: MoodKey | null = Object.prototype.hasOwnProperty.call(MOOD_PRESETS, rawMood)
        ? (rawMood as MoodKey)
        : voiceKey === 'calm'
          ? 'calm'
          : null;
      const moodPreset = moodKey ? MOOD_PRESETS[moodKey] : null;
      const hasExplicitRate =
        body.speakingRate !== undefined && body.speakingRate !== null && body.speakingRate !== '';
      const rawRate = hasExplicitRate ? Number(body.speakingRate) : moodPreset?.speakingRate ?? 1;
      const speakingRate = Number.isFinite(rawRate) ? Math.max(0.8, Math.min(1.5, rawRate)) : 1;
      const hasExplicitPitch = body.pitch !== undefined && body.pitch !== null && body.pitch !== '';
      const rawPitch = hasExplicitPitch ? Number(body.pitch) : moodPreset?.pitch ?? 0;
      const pitch = Number.isFinite(rawPitch) ? Math.max(-6, Math.min(6, rawPitch)) : 0;
      const idempotencyKey = String(body.idempotencyKey || '').trim().slice(0, 40);

      if (rawText.length < 30) {
        return NextResponse.json(
          { success: false, error: '보이스북으로 제작할 본문(30자 이상)이 필요합니다.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const chunks = splitTextByUtf8Bytes(rawText.slice(0, 8000), 4200);
      if (chunks.length === 0) {
        return NextResponse.json(
          { success: false, error: '변환할 유효 텍스트가 없습니다.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      await ensureEnsUser(db, userSession.email, userSession.nickname);

      if (idempotencyKey) {
        const dup = await db
          .prepare(`SELECT id FROM ens_point_logs WHERE email = ? AND reason LIKE ? LIMIT 1`)
          .bind(userSession.email, `%[KEY:${idempotencyKey}]%`)
          .first<{ id: number }>();
        if (dup) {
          return NextResponse.json(
            { success: false, error: '이미 처리 중인 보이스북 요청입니다. 잠시만 기다려 주세요.' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } },
          );
        }
      }

      const chargeReason = idempotencyKey
        ? `보이스북 제작(제${chapterNo}장) [KEY:${idempotencyKey}]`
        : `보이스북 제작(제${chapterNo}장)`;

      const deductRes = await adjustEnsBalance(
        db,
        userSession.email,
        -TTS_COST_ENS,
        chargeReason,
        userSession.email,
        userSession.nickname,
      );

      if (!deductRes.ok || !deductRes.user) {
        return NextResponse.json(
          {
            success: false,
            code: 'INSUFFICIENT_ENS',
            error: deductRes.error || `엔스포인트가 부족합니다. (필요: ${TTS_COST_ENS}엔스)`,
          },
          { status: 402, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const audioChunks: Uint8Array[] = [];
      let effectiveVoiceName = voiceName;
      let appliedSpeakingRate = speakingRate;
      let appliedPitch = pitch;
      let fallbackApplied = false;
      const filteredParamSet = new Set<string>();

      for (const chunkText of chunks) {
        const synth = await synthesizeChunk(ttsApiKey, chunkText, voiceName, speakingRate, pitch);
        if (!synth.ok || !synth.bytes) {
          const refund = await adjustEnsBalance(
            db,
            userSession.email,
            TTS_COST_ENS,
            `자동 환불: 보이스북 합성 실패(제${chapterNo}장)`,
            'SYSTEM',
          );
          return NextResponse.json(
            {
              success: false,
              refunded: true,
              balanceEns: refund.user?.balance_ens ?? deductRes.user.balance_ens + TTS_COST_ENS,
              error: synth.error || '음성 합성 중 오류가 발생하여 200엔스를 자동 환불했습니다.',
            },
            { status: 502, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        if (synth.usedVoiceName) effectiveVoiceName = synth.usedVoiceName;
        if (typeof synth.appliedSpeakingRate === 'number') appliedSpeakingRate = synth.appliedSpeakingRate;
        if (typeof synth.appliedPitch === 'number') appliedPitch = synth.appliedPitch;
        if (synth.fallbackApplied) fallbackApplied = true;
        if (Array.isArray(synth.filteredParams)) {
          for (const p of synth.filteredParams) filteredParamSet.add(p);
        }
        audioChunks.push(synth.bytes);
      }

      const mergedMp3 = concatBytes(audioChunks);
      const mp3Base64 = encodeBytesToBase64(mergedMp3);
      const audioDataUrl = `data:audio/mpeg;base64,${mp3Base64}`;

      return NextResponse.json(
        {
          success: true,
          deductedEns: TTS_COST_ENS,
          balanceEns: deductRes.user.balance_ens,
          earnedEns: deductRes.user.earned_ens,
          chunkCount: chunks.length,
          charCount: rawText.length,
          requestedVoiceName: voiceName,
          voiceName: effectiveVoiceName,
          mood: moodKey,
          speakingRate: appliedSpeakingRate,
          pitch: appliedPitch,
          filteredParams: Array.from(filteredParamSet),
          fallbackApplied,
          audioDataUrl,
          audioBase64: mp3Base64,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'CONSUME') {
      const actionKey = String(body.actionKey || '').trim();
      const costMap = ENS_ACTION_COSTS as Record<string, number>;
      if (!Object.prototype.hasOwnProperty.call(costMap, actionKey)) {
        return NextResponse.json(
          { success: false, error: `허용되지 않는 과금 항목입니다. (${actionKey || 'EMPTY'})` },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      const costEns = Math.trunc(Number(costMap[actionKey]));
      const memo = String(body.memo || actionKey).trim().slice(0, 60);
      const receiptKey = (
        String(body.receiptKey || '').replace(/[^a-zA-Z0-9_-]/g, '') ||
        `CNS_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      ).slice(0, 40);

      await ensureEnsUser(db, userSession.email, userSession.nickname);

      const dup = await db
        .prepare(`SELECT id FROM ens_point_logs WHERE email = ? AND reason LIKE ? LIMIT 1`)
        .bind(userSession.email, `%[KEY:${receiptKey}]%`)
        .first<{ id: number }>();
      if (dup) {
        return NextResponse.json(
          { success: false, error: '중복 차감 요청이 감지되었습니다.' },
          { status: 409, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const deductRes = await adjustEnsBalance(
        db,
        userSession.email,
        -costEns,
        `${memo} [KEY:${receiptKey}]`,
        userSession.email,
        userSession.nickname,
      );
      if (!deductRes.ok || !deductRes.user) {
        return NextResponse.json(
          {
            success: false,
            code: 'INSUFFICIENT_ENS',
            error: deductRes.error || `엔스포인트가 부족합니다. (필요: ${costEns}엔스)`,
          },
          { status: 402, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      return NextResponse.json(
        {
          success: true,
          receiptKey,
          actionKey,
          deductedEns: costEns,
          balanceEns: deductRes.user.balance_ens,
          earnedEns: deductRes.user.earned_ens,
          canUseUltra: deductRes.user.balance_ens >= ENS_ULTRA_MIN_BALANCE,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'REFUND') {
      const receiptKey = String(body.receiptKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
      if (!receiptKey) {
        return NextResponse.json(
          { success: false, error: '환불할 영수증 키(receiptKey)가 필요합니다.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      const reasonMemo = String(body.reason || '생성 실패 자동 환불').trim().slice(0, 50);

      // 실제 차감 기록이 본인 이메일로 존재하는지 서버에서 직접 검증 (금액 조작 방지)
      const orig = await db
        .prepare(
          `SELECT id, delta_ens FROM ens_point_logs
           WHERE email = ? AND delta_ens < 0 AND reason LIKE ?
           ORDER BY id DESC LIMIT 1`,
        )
        .bind(userSession.email, `%[KEY:${receiptKey}]%`)
        .first<{ id: number; delta_ens: number }>();
      if (!orig) {
        return NextResponse.json(
          { success: false, error: '일치하는 차감 영수증을 찾지 못했습니다.' },
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      // 중복 환불 원천 차단
      const alreadyRefunded = await db
        .prepare(
          `SELECT id FROM ens_point_logs WHERE email = ? AND delta_ens > 0 AND reason LIKE ? LIMIT 1`,
        )
        .bind(userSession.email, `%[REFUND:${receiptKey}]%`)
        .first<{ id: number }>();
      if (alreadyRefunded) {
        return NextResponse.json(
          { success: false, error: '이미 환불 처리된 영수증입니다.' },
          { status: 409, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const refundAmount = Math.abs(Math.trunc(orig.delta_ens));
      const refundRes = await adjustEnsBalance(
        db,
        userSession.email,
        refundAmount,
        `자동 환불: ${reasonMemo} [REFUND:${receiptKey}]`,
        'SYSTEM',
        userSession.nickname,
      );
      if (!refundRes.ok || !refundRes.user) {
        return NextResponse.json(
          { success: false, error: refundRes.error || '환불 처리 실패' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      return NextResponse.json(
        {
          success: true,
          refundedEns: refundAmount,
          receiptKey,
          balanceEns: refundRes.user.balance_ens,
          earnedEns: refundRes.user.earned_ens,
          canUseUltra: refundRes.user.balance_ens >= ENS_ULTRA_MIN_BALANCE,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'CONVERT_EARNED') {
      const amount = Math.trunc(Number(body.amount));
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json(
          { success: false, error: '전환할 수익 엔스 정수를 입력해 주세요.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      await ensureWithdrawalSchema(db);
      const user = await ensureEnsUser(db, userSession.email, userSession.nickname);
      const lockedRow = await db
        .prepare(
          `SELECT COALESCE(SUM(amount_ens), 0) AS locked_ens
           FROM withdrawal_requests
           WHERE email = ? AND status = 'REQUESTED'`,
        )
        .bind(user.email)
        .first<{ locked_ens: number | null }>();
      const lockedEarnedEns = Math.max(0, Math.trunc(Number(lockedRow?.locked_ens || 0)));
      const availableEarnedEns = Math.max(0, user.earned_ens - lockedEarnedEns);

      if (amount > availableEarnedEns) {
        return NextResponse.json(
          {
            success: false,
            code: 'INSUFFICIENT_AVAILABLE_EARNED',
            error:
              lockedEarnedEns > 0
                ? `출금 대기(${lockedEarnedEns.toLocaleString()}엔스)를 제외한 최대 ${availableEarnedEns.toLocaleString()}엔스까지만 전환할 수 있습니다.`
                : `전환 가능한 저자 수익 엔스(${availableEarnedEns.toLocaleString()}엔스)가 부족합니다.`,
          },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const convertRef = `CONV_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const convertIdempKey = `CONVERT_EARNED:${user.email}:${convertRef}`;
      const reasonText = `저자 수익 → 충전 엔스 전환 (${amount.toLocaleString()}엔스)`;

      if (typeof db.batch === 'function') {
        const batchRes = await db.batch([
          db
            .prepare(
              `UPDATE ens_users
               SET earned_ens = earned_ens - ?,
                   balance_ens = balance_ens + ?,
                   updated_at = datetime('now')
               WHERE email = ?
                 AND (earned_ens - COALESCE((
                   SELECT SUM(amount_ens) FROM withdrawal_requests
                   WHERE email = ? AND status = 'REQUESTED'
                 ), 0)) >= ?`,
            )
            .bind(amount, amount, user.email, user.email, amount),
          db
            .prepare(
              `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email)
               SELECT email, ?, balance_ens, ?, ?
               FROM ens_users
               WHERE email = ?
                 AND NOT EXISTS (SELECT 1 FROM earned_ens_logs WHERE idempotency_key = ?)`,
            )
            .bind(amount, reasonText, user.email, user.email, convertIdempKey),
          db
            .prepare(
              `INSERT OR IGNORE INTO earned_ens_logs
                (email, delta_ens, earned_after, reason, ref_type, ref_id, actor_email, idempotency_key)
               SELECT email, ?, earned_ens, ?, 'CONVERT_TO_BALANCE', ?, ?, ?
               FROM ens_users
               WHERE email = ?`,
            )
            .bind(-amount, reasonText, convertRef, user.email, convertIdempKey, user.email),
        ]);

        if ((batchRes[0]?.meta?.changes ?? 0) === 0) {
          return NextResponse.json(
            { success: false, error: '전환 가능한 저자 수익 엔스가 부족하거나 동시 요청과 충돌했습니다.' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } },
          );
        }
      } else {
        const upd = await db
          .prepare(
            `UPDATE ens_users
             SET earned_ens = earned_ens - ?, balance_ens = balance_ens + ?, updated_at = datetime('now')
             WHERE email = ? AND (earned_ens - ?) >= ?`,
          )
          .bind(amount, amount, user.email, lockedEarnedEns, amount)
          .run();
        if ((upd.meta?.changes ?? 0) === 0) {
          return NextResponse.json(
            { success: false, error: '전환 가능한 저자 수익 엔스가 부족합니다.' },
            { status: 409, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        const afterRow = await ensureEnsUser(db, user.email, user.nickname);
        await db
          .prepare(`INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`)
          .bind(user.email, amount, afterRow.balance_ens, reasonText, user.email)
          .run();
        await db
          .prepare(`INSERT OR IGNORE INTO earned_ens_logs (email, delta_ens, earned_after, reason, ref_type, ref_id, actor_email, idempotency_key) VALUES (?, ?, ?, ?, 'CONVERT_TO_BALANCE', ?, ?, ?)`)
          .bind(user.email, -amount, afterRow.earned_ens, reasonText, convertRef, user.email, convertIdempKey)
          .run();
      }

      const updatedUser = await ensureEnsUser(db, user.email, user.nickname);
      return NextResponse.json(
        {
          success: true,
          convertedEns: amount,
          balanceEns: updatedUser.balance_ens,
          earnedEns: updatedUser.earned_ens,
          lockedEarnedEns,
          availableEarnedEns: Math.max(0, updatedUser.earned_ens - lockedEarnedEns),
          canUseUltra: updatedUser.balance_ens >= ENS_ULTRA_MIN_BALANCE,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'FREE_CHARGE_REQUEST') {
      const reason = String(body.reason || '').trim().replace(/\s+/g, ' ').slice(0, 300);
      if (reason.length < FREE_CHARGE_MIN_REASON_LEN) {
        return NextResponse.json(
          {
            success: false,
            error: `무료충전 사유를 ${FREE_CHARGE_MIN_REASON_LEN}자 이상 간단히 입력해 주세요.`,
          },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      await ensureEnsUser(db, userSession.email, userSession.nickname);
      const status = await getFreeChargeStatus(db, userSession.email);
      if (status.monthlyCapReached) {
        return NextResponse.json(
          {
            success: false,
            code: 'MONTHLY_CAP_REACHED',
            error: '이번 달 무료충전 자동 지원 한도가 모두 소진되었습니다. 다음 달에 다시 이용해 주세요.',
            freeCharge: status,
          },
          { status: 429, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      if (status.daysLeft > 0) {
        return NextResponse.json(
          {
            success: false,
            code: 'FREE_CHARGE_COOLDOWN',
            error: `최근 30일 이내에 이미 무료충전을 받으셨습니다. (다음 가능일: ${status.nextAvailableDate} / ${status.daysLeft}일 남음)`,
            freeCharge: status,
          },
          { status: 409, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const ym = getKstYearMonth();
      // 동시 광클·중복 요청을 DB 단일 문장으로 원자적 차단 (30일 롤링)
      const insRes = await db
        .prepare(
          `INSERT INTO free_charge_requests (email, amount_ens, reason, year_month)
           SELECT ?, ?, ?, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM free_charge_requests
             WHERE email = ? AND created_at > datetime('now', '-30 days')
           )`,
        )
        .bind(userSession.email, FREE_CHARGE_AMOUNT_ENS, reason, ym, userSession.email)
        .run();

      if ((insRes.meta?.changes ?? 0) === 0) {
        const freshStatus = await getFreeChargeStatus(db, userSession.email);
        return NextResponse.json(
          {
            success: false,
            code: 'FREE_CHARGE_COOLDOWN',
            error: `최근 30일 이내에 이미 무료충전을 받으셨습니다.${freshStatus.nextAvailableDate ? ` (다음 가능일: ${freshStatus.nextAvailableDate})` : ''}`,
            freeCharge: freshStatus,
          },
          { status: 409, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const chargeRes = await adjustEnsBalance(
        db,
        userSession.email,
        FREE_CHARGE_AMOUNT_ENS,
        `월간 무료충전(${FREE_CHARGE_AMOUNT_ENS}엔스): ${reason.slice(0, 60)}`,
        'SYSTEM',
        userSession.nickname,
      );

      if (!chargeRes.ok || !chargeRes.user) {
        // 충전 실패 시 방금 삽입한 신청 기록 롤백
        await db
          .prepare(
            `DELETE FROM free_charge_requests WHERE id = (SELECT MAX(id) FROM free_charge_requests WHERE email = ? AND year_month = ?)`,
          )
          .bind(userSession.email, ym)
          .run();
        return NextResponse.json(
          { success: false, error: chargeRes.error || '무료충전 반영에 실패했습니다.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      await ensureUserNoticesTable(db);
      await db
        .prepare(
          `INSERT INTO user_notices (email, ens_delta, message, is_read, actor_email) VALUES (?, ?, ?, 0, 'SYSTEM')`,
        )
        .bind(
          userSession.email,
          FREE_CHARGE_AMOUNT_ENS,
          `[무료충전 완료] 요청하신 ${FREE_CHARGE_AMOUNT_ENS.toLocaleString()}엔스가 즉시 충전되었습니다. 다음 무료충전은 30일 뒤부터 다시 신청하실 수 있습니다.`,
        )
        .run();

      const nextStatus = await getFreeChargeStatus(db, userSession.email);
      return NextResponse.json(
        {
          success: true,
          chargedEns: FREE_CHARGE_AMOUNT_ENS,
          balanceEns: chargeRes.user.balance_ens,
          earnedEns: chargeRes.user.earned_ens,
          freeCharge: nextStatus,
          message: `${FREE_CHARGE_AMOUNT_ENS.toLocaleString()}엔스가 즉시 무료 충전되었습니다.`,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'READ_NOTICE') {
      await ensureUserNoticesTable(db);
      const noticeId = String(body.noticeId || '').trim();
      if (noticeId.toUpperCase() === 'ALL') {
        await db
          .prepare(`UPDATE user_notices SET is_read = 1 WHERE email = ?`)
          .bind(userSession.email)
          .run();
      } else {
        const idNum = Math.trunc(Number(noticeId));
        if (!Number.isFinite(idNum) || idNum <= 0) {
          return NextResponse.json({ success: false, error: '유효한 쪽지 ID가 필요합니다.' }, { status: 400 });
        }
        await db
          .prepare(`UPDATE user_notices SET is_read = 1 WHERE id = ? AND email = ?`)
          .bind(idNum, userSession.email)
          .run();
      }
      return NextResponse.json({ success: true }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }

    return NextResponse.json({ success: false, error: '지원하지 않는 action입니다.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '엔스포인트 처리 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
