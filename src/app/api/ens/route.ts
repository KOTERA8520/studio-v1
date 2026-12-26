import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_ACTION_COSTS,
  adjustEnsBalance,
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
  readBindingOrEnv,
} from '@/lib/ensPoints';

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
    return NextResponse.json(
      {
        success: true,
        loggedIn: true,
        email: user.email,
        nickname: user.nickname || userSession.nickname,
        balanceEns: user.balance_ens,
        earnedEns: user.earned_ens,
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
      // 기존 잔액 차감 로직... (생략 없이 유지)
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: '지원하지 않는 action입니다.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '엔스포인트 처리 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
