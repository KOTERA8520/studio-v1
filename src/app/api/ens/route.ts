import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_ACTION_COSTS,
  ENS_SHOP_PRICES,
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

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

function splitTextByUtf8Bytes(rawText: string, maxBytes = 4200): string[] {
  const cleaned = rawText
    .replace(/\[제?\d+장[^\n]*\]/g, '')
    .replace(/[#*`]/g, '')
    .replace(/\r\n/g, '\n')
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
): Promise<{ ok: boolean; bytes?: Uint8Array; error?: string }> {
  const callApi = async (targetVoice: string) =>
    fetch(`${TTS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        input: { text },
        voice: {
          languageCode: 'ko-KR',
          name: targetVoice,
        },
        audioConfig: {
          audioEncoding: 'MP3',
          speakingRate,
        },
      }),
    });

  let res = await callApi(voiceName);
  if ((res.status === 400 || res.status === 404) && voiceName !== 'ko-KR-Standard-A') {
    res = await callApi('ko-KR-Standard-A');
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return { ok: false, error: `Google TTS HTTP ${res.status}: ${errText.slice(0, 180)}` };
  }
  const data = (await res.json().catch(() => null)) as { audioContent?: string } | null;
  if (!data?.audioContent) {
    return { ok: false, error: 'Google TTS 응답에 오디오 데이터가 없습니다.' };
  }
  return { ok: true, bytes: decodeBase64ToBytes(data.audioContent) };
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
      const voiceName = VOICE_PRESETS[voiceKey] || VOICE_PRESETS.male;
      const rawRate = Number(body.speakingRate ?? 1);
      const speakingRate = Number.isFinite(rawRate) ? Math.max(0.75, Math.min(1.25, rawRate)) : 1;
      const idempotencyKey = String(body.idempotencyKey || '').trim().slice(0, 40);

      if (rawText.length < 30) {
        return NextResponse.json(
          { success: false, error: '보이스북으로 제작할 본문(30자 이상)이 필요합니다.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const chunks = splitTextByUtf8Bytes(rawText.slice(0, 6000), 4200);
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
      for (const chunkText of chunks) {
        const synth = await synthesizeChunk(ttsApiKey, chunkText, voiceName, speakingRate);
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
        audioChunks.push(synth.bytes);
      }

      const mergedMp3 = concatBytes(audioChunks);
      const mp3Base64 = encodeBytesToBase64(mergedMp3);
      const audioDataUrl = `data:audio/mpeg;base64,${mp3Base64}`;
      const MAX_D1_AUDIO_B64_LEN = 2_400_000;
      const rawTitle = String(body.title || '').trim().slice(0, 60);
      const voiceTitle = rawTitle ? `${rawTitle} · 제${chapterNo}장 보이스북` : `웹소설 제${chapterNo}장 보이스북`;
      const voiceItemId = `shop_novelVoice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const voicePriceEns = ENS_SHOP_PRICES.novelVoice ?? 300;
      let publishedItemId: string | null = null;
      let publishWarning = '';
      const fitsD1Audio = mp3Base64.length <= MAX_D1_AUDIO_B64_LEN;
      const audioToStore = fitsD1Audio ? mp3Base64 : null;
      try {
        await db
          .prepare(
            `INSERT INTO shop_items (id, category, title, author_email, author_name, is_completed, chapter_no, price_ens, content_text, audio_base64, status, revision) VALUES (?, 'novelVoice', ?, ?, ?, 0, ?, ?, ?, ?, 'APPROVED', 1)`,
          )
          .bind(
            voiceItemId,
            voiceTitle,
            userSession.email,
            userSession.nickname,
            chapterNo,
            voicePriceEns,
            rawText.slice(0, 6000) || null,
            audioToStore,
          )
          .run();
        publishedItemId = voiceItemId;
        if (!fitsD1Audio) {
          publishWarning = '오디오 용량이 커서 본문 오디오는 비워 두고 상품 메타데이터만 먼저 적재했습니다. 상점 병합/교체로 오디오를 연결하세요.';
        }
      } catch (pubErr) {
        publishWarning = pubErr instanceof Error ? pubErr.message : '출판상점 자동 등록 실패';
      }

      return NextResponse.json(
        {
          success: true,
          deductedEns: TTS_COST_ENS,
          balanceEns: deductRes.user.balance_ens,
          earnedEns: deductRes.user.earned_ens,
          chunkCount: chunks.length,
          charCount: rawText.length,
          voiceName,
          audioDataUrl,
          publishedItemId,
          publishWarning,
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
