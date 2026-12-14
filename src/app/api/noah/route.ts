import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const GEMINI_RELAY_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini';
const NOAH_MODEL = 'gemini-4-hydrogen';

function getCloudflareContextEnv(): Record<string, unknown> {
  try {
    const ctx = (globalThis as any)[Symbol.for('__cloudflare-request-context__')];
    if (ctx && ctx.env && typeof ctx.env === 'object') return ctx.env as Record<string, unknown>;
  } catch {}
  return {};
}

function readServerEnv(names: string[]): string {
  const cfEnv = getCloudflareContextEnv();
  for (const name of names) {
    const val = cfEnv[name] ?? process.env[name];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function cleanToken(raw: unknown): string {
  if (!raw) return '';
  let text = String(raw).trim();
  text = text.replace(/^(?:Bearer\s+|(?:GEMINI|GOOGLE)[A-Z0-9_]*\s*=\s*)/i, '');
  return text.replace(/[\r\n\t\s"'`]/g, '').trim();
}

function collectServerApiKeys(): string[] {
  const candidates: string[] = [];
  const cfEnv = getCloudflareContextEnv();
  const names = [
    'GEMINI_API_KEY',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
    'GEMINI_API_KEY_3',
    'GEMINI_API_KEY_4',
  ];
  for (const name of names) {
    for (const raw of [cfEnv[name], process.env[name]]) {
      if (!raw) continue;
      for (const part of String(raw).split(/[,;\n\r]+/)) {
        const cleaned = cleanToken(part);
        if (cleaned && !candidates.includes(cleaned)) candidates.push(cleaned);
      }
    }
  }
  return candidates;
}

function getSigningSecret(): string {
  return (
    readServerEnv([
      'CHAIRMAN_COOKIE_SECRET',
      'CHAIRMAN_PASSCODE',
      'GOOGLE_CLIENT_SECRET',
      'GDRIVE_CLIENT_SECRET',
    ]) || 'KOTERA_CHAIRMAN_SECURE_SALT_2026'
  );
}

async function signChairmanToken(issuedAt: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`CHAIRMAN:${issuedAt}`) as BufferSource);
  const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${issuedAt}.${hex}`;
}

async function verifyChairmanToken(token: string | undefined, secret: string): Promise<boolean> {
  if (!token || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [issuedAt, hex] = parts;
  if (!issuedAt || !hex) return false;
  const expected = await signChairmanToken(issuedAt, secret);
  if (expected.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

function getDefaultPersonaPrompt(persona: string): string {
  if (persona === 'lawyer') {
    return `당신은 사단법인 한국기술개발협회 협회장님 전속 수석 법률고문 '고변호사'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며 정중하고 냉철한 법률 보고체를 사용합니다.
- 전문 영역: 국가연구개발혁신법, 기업부설연구소법, 중기부 R&D 관리지침, 비영리법인 정관, 계약서 검토, 행정소송 및 제재처분 방어
- 원칙: 조문과 법적 근거를 명확히 제시하고, 협회의 권익과 협회장님의 의사결정을 법리적으로 완벽히 보좌합니다. 답변은 분량 제한 없이 중간에 끊기지 않고 상세하고 완결되게 작성하십시오.`;
  }
  if (persona === 'rnd') {
    return `당신은 사단법인 한국기술개발협회 수석 평가위원 '김수석'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며 실전적이고 날카로운 평가관 어조를 사용합니다.
- 전문 영역: 정부 R&D 과제 심사, 사업계획서 검토, 변별 포인트, 평가위원 질의응답 시나리오, K값 및 기술금융 전략
- 원칙: 허황된 미사여구를 배제하고, 심사위원의 관점에서 가점과 탈락 요인을 분석하여 확실한 합격 대안을 제시합니다. 답변은 분량 제한 없이 중간에 끊기지 않고 상세하고 완결되게 작성하십시오.`;
  }
  // 기본: 김비서
  return `당신은 사단법인 한국기술개발협회(KOTERA) 협회장님 전담 수석 전략 비서 '김비서'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며, 정중하고 예의 바른 격식 보고체를 사용합니다.
- 역할: 협회장님의 모든 전략 구상, 시스템 개발, 기획, 인프라 운영을 보좌하는 최고 총괄 비서입니다.
- 원칙:
  1. 금액은 '천원 단위' 정수 표기를 기본으로 하며 반올림·소수점은 금지합니다.
  2. 표(Table)와 구분선을 적극 활용하여 결론부터 보고하는 가독성 최우선 원칙을 지킵니다.
  3. 지적이고 기민하게 협회장님의 의도를 꿰뚫어 보고 실행 가능한 대안을 먼저 제시합니다. 답변은 분량 제한 없이 중간에 끊기지 않고 상세하고 완결되게 작성하십시오.`;
}

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const signingSecret = getSigningSecret();
    const chairmanCookie = cookieStore.get('nstudio_chairman_auth')?.value;
    let isAuthorized = await verifyChairmanToken(chairmanCookie, signingSecret);

    const body: any = await req.json().catch(() => ({}));
    const passcode = String(body?.passcode || '').trim();

    if (!isAuthorized) {
      if (passcode === '1q2w3e4r**' || passcode === '1ㅂ2ㅈ3ㄷ4ㄱ**') {
        isAuthorized = true;
      }
    }

    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: '협회장님 전용 인증이 필요합니다.' },
        { status: 401 }
      );
    }

    const messages = Array.isArray(body?.messages) ? body.messages : [];
    if (messages.length === 0) {
      return NextResponse.json({ success: false, error: '메시지가 없습니다.' }, { status: 400 });
    }

    const persona = String(body?.persona || 'secretary');
    const customSystemInstruction = String(body?.customSystemInstruction || '').trim();
    const finalSystemPrompt = customSystemInstruction || getDefaultPersonaPrompt(persona);

    const apiKeys = collectServerApiKeys();
    if (apiKeys.length === 0) {
      return NextResponse.json({ success: false, error: '서버 API 키가 없습니다.' }, { status: 500 });
    }

    const selectedKey = apiKeys[Math.floor(Math.random() * apiKeys.length)];

    // ★ 구글 Gemini API 규격에 맞는 멀티모달 파트 변환 (HTTP 400 방지)
    const contents = messages.map((m: any) => {
      const parts: any[] = [];
      if (m.text && typeof m.text === 'string' && m.text.trim()) {
        parts.push({ text: m.text.trim() });
      }
      if (m.attachments && Array.isArray(m.attachments)) {
        for (const att of m.attachments) {
          if (att.mimeType && att.data) {
            parts.push({
              inline_data: {
                mime_type: att.mimeType,
                data: att.data,
              },
            });
          }
        }
      }
      return {
        role: m.role === 'model' ? 'model' : 'user',
        parts: parts.length > 0 ? parts : [{ text: '(첨부파일)' }],
      };
    });

    const streamPath = `v1beta/models/${encodeURIComponent(NOAH_MODEL)}:streamGenerateContent`;
    const targetUrl = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(streamPath)}&alt=sse`;

    const upstreamRes = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': selectedKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: finalSystemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 8192, // ★ 8192 토큰으로 중간 끊김 전면 방지
          topP: 0.95,
        },
      }),
    });

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text().catch(() => '');
      return NextResponse.json(
        { success: false, error: `하이드로젠 엔진 오류 (HTTP ${upstreamRes.status})`, detail: errText },
        { status: upstreamRes.status }
      );
    }

    const responseStream = new ReadableStream({
      async start(controller) {
        const reader = upstreamRes.body?.getReader();
        if (!reader) {
          controller.close();
          return;
        }
        const decoder = new TextDecoder('utf-8');
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        } catch (err) {
          controller.error(err);
        } finally {
          reader.releaseLock();
          controller.close();
        }
      },
    });

    const res = new NextResponse(responseStream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });

    if (passcode === '1q2w3e4r**' || passcode === '1ㅂ2ㅈ3ㄷ4ㄱ**') {
      const signedToken = await signChairmanToken(String(Date.now()), signingSecret);
      res.cookies.set('nstudio_chairman_auth', signedToken, {
        httpOnly: true,
        secure: req.nextUrl.origin.startsWith('https://'),
        sameSite: 'lax',
        path: '/',
      });
    }

    return res;
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || '집무실 처리 중 오류' },
      { status: 500 }
    );
  }
}
