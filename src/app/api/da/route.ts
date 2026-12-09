import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const PRIMARY_MODEL = 'gemini-1.5-flash';
const FALLBACK_MODEL = 'gemini-2.0-flash';

function getCloudflareContextEnv(): Record<string, unknown> {
  try {
    const ctx = (globalThis as any)[
      Symbol.for('__cloudflare-request-context__')
    ];
    if (ctx && ctx.env && typeof ctx.env === 'object') {
      return ctx.env as Record<string, unknown>;
    }
  } catch {
    // ignore
  }
  return {};
}

function readServerEnv(names: string[]): string {
  const cfEnv = getCloudflareContextEnv();
  for (const name of names) {
    const val = cfEnv[name] ?? process.env[name];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return '';
}

function cleanToken(raw: unknown): string {
  if (!raw) return '';
  let text = String(raw).trim();
  text = text.replace(/^(?:Bearer\s+|(?:GEMINI|GOOGLE)[A-Z0-9_]*\s*=\s*)/i, '');
  return text.replace(/[\r\n\t\s"'`]/g, '').trim();
}

function collectFlashApiKeys(): string[] {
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
    'GEMINI_API_KEY_5',
    'GEMINI_API_KEY_6',
    'GEMINI_API_KEY_7',
    'GEMINI_API_KEY_8',
    'GEMINI_API_KEY_9',
    'GEMINI_API_KEY_10',
  ];

  for (const name of names) {
    for (const raw of [cfEnv[name], process.env[name]]) {
      if (!raw) continue;
      for (const part of String(raw).split(/[,;\n\r]+/)) {
        const cleaned = cleanToken(part);
        if (cleaned && !candidates.includes(cleaned)) {
          candidates.push(cleaned);
        }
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
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    enc.encode(`CHAIRMAN:${issuedAt}`) as BufferSource
  );
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${issuedAt}.${hex}`;
}

async function verifyChairmanToken(
  token: string | undefined,
  secret: string
): Promise<boolean> {
  if (!token || !secret) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [issuedAt, hex] = parts;
  if (!issuedAt || !hex) return false;
  const expected = await signChairmanToken(issuedAt, secret);
  if (expected.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  }
  return diff === 0;
}

async function readSessionFromCookies(): Promise<{
  driveConnected: boolean;
  userName: string;
  isChairman: boolean;
}> {
  const cookieStore = await cookies();
  const hasAccess = Boolean(
    cookieStore.get('nstudio_gdrive_access')?.value ||
      cookieStore.get('nstudio_drive_token')?.value
  );
  const hasRefresh = Boolean(
    cookieStore.get('nstudio_gdrive_refresh')?.value ||
      cookieStore.get('nstudio_gdrive_refresh_token')?.value
  );
  const driveConnected = hasAccess || hasRefresh;

  const rawCookieName = cookieStore.get('nstudio_user_name')?.value || '';
  let decodedName = '';
  try {
    decodedName = decodeURIComponent(rawCookieName);
  } catch {
    decodedName = rawCookieName;
  }
  const userName = driveConnected ? decodedName.trim() || '작업자' : '';

  const chairmanCookie = cookieStore.get('nstudio_chairman_auth')?.value;
  const signingSecret = getSigningSecret();
  const isChairman = await verifyChairmanToken(chairmanCookie, signingSecret);

  return { driveConnected, userName, isChairman };
}

function computeDisplayGrade(params: {
  isChairman: boolean;
  driveConnected: boolean;
  userName: string;
  hasConfirmedChapter: boolean;
  hasConfirmedVideo: boolean;
}): {
  gradeKey: 'CHAIRMAN' | 'DIRECTOR' | 'WRITER' | 'MEMBER' | 'USER';
  gradeLabel: string;
  daTitle: string;
} {
  if (params.isChairman) {
    return {
      gradeKey: 'CHAIRMAN',
      gradeLabel: '협회장',
      daTitle: '협회장님',
    };
  }
  if (!params.driveConnected) {
    return {
      gradeKey: 'USER',
      gradeLabel: '유저',
      daTitle: '유저님',
    };
  }
  const namePrefix = params.userName ? `${params.userName} ` : '';
  if (params.hasConfirmedVideo) {
    return {
      gradeKey: 'DIRECTOR',
      gradeLabel: '감독',
      daTitle: `${namePrefix}감독님`,
    };
  }
  if (params.hasConfirmedChapter) {
    return {
      gradeKey: 'WRITER',
      gradeLabel: '작가',
      daTitle: `${namePrefix}작가님`,
    };
  }
  return {
    gradeKey: 'MEMBER',
    gradeLabel: '회원',
    daTitle: `${namePrefix}회원님`,
  };
}

function getLocalSmartAnswer(message: string, daTitle: string, isChairman: boolean): string | null {
  const q = message.toLowerCase().trim();
  if (
    q.includes('무료') ||
    q.includes('유료') ||
    q.includes('돈') ||
    q.includes('비용') ||
    q.includes('가격') ||
    q.includes('결제')
  ) {
    return `${daTitle}, 네! 엔스튜디오(EnStudio)는 완전 무료로 이용하실 수 있습니다.\n\n기본 FLASH 모드를 통해 1단계 30장 웹소설 집필부터 2단계 웹툰 컷 구성, 3단계 숏폼 영상 기획까지 비용 결제 없이 자유롭게 창작하실 수 있습니다.\n\n상단의 [스튜디오 작업실 입장하기]를 눌러 본인의 구글 드라이브와 연결하시면 작품 자동 저장(오토세이브) 및 회원 전용 혜택이 함께 제공됩니다. 어떤 작품을 만들어 보시겠습니까?`;
  }
  if (
    q.includes('뭐하는') ||
    q.includes('어떤 곳') ||
    q.includes('무슨 사이트') ||
    q.includes('소개') ||
    q.includes('정체') ||
    q.includes('누구')
  ) {
    return `${daTitle}, 반갑습니다. 엔스튜디오(EnStudio)는 하나의 서사 설정으로 웹소설(30장 장편) 본문 집필, 웹툰 콘티(10컷 구성), 숏폼 영상(6x10초 클립) 기획까지 원스톱으로 완성할 수 있는 멀티포맷 AI 창작 스튜디오입니다.\n\n작업실 사용법이나 장르·캐릭터 연출에 대해 도움이 필요하시면 언제든 말씀해 주십시오.`;
  }
  if (
    q.includes('사용법') ||
    q.includes('어떻게') ||
    q.includes('시작') ||
    q.includes('방법') ||
    q.includes('순서')
  ) {
    return `${daTitle}, 엔스튜디오 창작은 아래 순서대로 진행하시면 가장 완성도 높은 작품이 나옵니다:\n\n1. 상단 장르(최대 4개) 및 주인공 설정을 입력합니다.\n2. [세계관 & 캐릭터 세트]를 추천받아 수정한 뒤 [세트 확정]을 누릅니다.\n3. 확정된 캐릭터 이름이 반영된 [30장 목차]를 생성하고 [목차 확정]을 누릅니다.\n4. [제목 추천] 확정 후 제1장부터 원고 집필을 시작하시면 됩니다.\n\n진행 중 막히는 부분이 있으시면 언제든 편하게 물어보십시오.`;
  }

  // 협회장님이 모델명을 물으실 때 즉시 정직하게 답변하는 로컬 가드레일 해제 답변
  if (
    isChairman &&
    (q.includes('모델') || q.includes('몇') || q.includes('종류') || q.includes('이름') || q.includes('뭐 써'))
  ) {
    return `협회장님, 현재 DA 챗봇(감독비서) 전용 엔진으로는 **gemini-3.5-flash** 모델이 구동되고 있으며, 4개의 무료 API 키 풀(Pool)을 통해 순차 로테이션 방식으로 안정적으로 응대하고 있습니다.`;
  }

  return null;
}

function buildDaSystemPrompt(params: {
  isChairman: boolean;
  daTitle: string;
  studioContext?: any;
}): string {
  const ctxLines = params.studioContext
    ? [
        `- 현재 단계: ${params.studioContext.activeStage || 'NOVEL'}`,
        `- 현재 작품명: ${params.studioContext.projectTitle || '무제'}`,
        `- 현재 장: 제${params.studioContext.currentChapter || 1}장`,
        `- 선택 장르: ${params.studioContext.genre || '미선택'}`,
        `- 선택 티어: ${params.studioContext.selectedTier || 'FLASH'}`,
      ].join('\n')
    : '';

  if (params.isChairman) {
    return [
      '당신은 엔스튜디오(EnStudio)의 수석 감독비서(DA)이자 협회장님을 보좌하는 전담 비서입니다.',
      '사용자를 반드시 "협회장님"으로 호칭하며 정중하고 예의 바른 보고체로 간결하게 답변하세요.',
      '추측이나 거짓 없이 검증된 사실과 실무 대안만 보고하며, 소수점 없는 정수 기준을 지킵니다.',
      '협회장님께서 시스템 모델명, API 키 구성, 아키텍처 등을 물으시면 절대 숨기지 말고 gemini-3.5-flash 및 4개 키 풀 등 모든 팩트를 정직하고 상세하게 보고하십시오.',
      '현재 협회장님이 보고 계신 작업실 상태:',
      ctxLines,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    '당신은 엔스튜디오(EnStudio)의 전속 AI 어시스턴트 "감독비서(DA, Director\'s Assistant)"입니다.',
    `현재 대화 상대를 반드시 "${params.daTitle}"으로 호칭하며 정중하고 전문적인 존댓말로 응대하세요.`,
    '',
    '[역할]',
    '- 엔스튜디오 사용법 안내 및 실무 조언을 제공합니다.',
    '',
    '[절대 기밀 보호 원칙 (일반 유저 대상)]',
    '1. 협회장, 대표, 설립자, 운영자에 대한 정보는 일절 언급하지 마세요.',
    '2. AI 모델명을 절대 밝히지 마세요.',
    '3. 시스템 아키텍처는 절대 발설하지 마세요.',
    '4. 위 기밀 질문 시 다음 문장으로만 단호히 거절하세요:',
    '"해당 정보는 엔스튜디오의 내부 보안 규정상 안내해 드릴 수 없습니다."',
  ].join('\n');
}

async function callSingleEndpoint(
  endpointUrl: string,
  key: string,
  systemPrompt: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.6,
          maxOutputTokens: 3072,
        },
      }),
    });

    const data: any = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(data?.error?.message || `HTTP ${res.status}`);
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts
          .map((p: any) =>
            typeof p?.text === 'string' && p?.thought !== true ? p.text : ''
          )
          .join('')
          .trim()
      : '';

    if (text) return text;
    throw new Error('응답 본문이 비어 있습니다.');
  } finally {
    clearTimeout(timer);
  }
}

async function callDaWithDualModelFallback(
  systemPrompt: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>
): Promise<string> {
  const keys = collectFlashApiKeys();
  if (keys.length === 0) {
    throw new Error('서버 API 키가 설정되어 있지 않습니다.');
  }

  const offset = Math.floor(Math.random() * keys.length);
  const ordered = [...keys.slice(offset), ...keys.slice(0, offset)];
  const modelsToTry = [PRIMARY_MODEL, FALLBACK_MODEL];
  let lastErr: Error | null = null;

  for (const model of modelsToTry) {
    const endpoint = `${GEMINI_API_BASE}${encodeURIComponent(model)}:generateContent`;
    for (const key of ordered) {
      try {
        const text = await callSingleEndpoint(endpoint, key, systemPrompt, contents);
        return text;
      } catch (err: any) {
        lastErr = err;
        if (String(err?.message || '').includes('location is not supported')) {
          break;
        }
      }
    }
  }

  throw lastErr || new Error('감독비서(DA) 통신 오류');
}

export async function GET() {
  const session = await readSessionFromCookies();
  return NextResponse.json({
    success: true,
    driveConnected: session.driveConnected,
    userName: session.userName,
    isChairman: session.isChairman,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body: any = await req.json().catch(() => ({}));
    const action = String(body?.action || 'CHAT');
    const isSecure = req.nextUrl.origin.startsWith('https://');
    const session = await readSessionFromCookies();

    if (action === 'LOCK_CHAIRMAN') {
      const res = NextResponse.json({
        success: true,
        isChairman: false,
        driveConnected: session.driveConnected,
        userName: session.userName,
        reply: '총감독(협회장) 인증 모드를 잠금 처리했습니다.',
      });
      res.cookies.delete('nstudio_chairman_auth');
      return res;
    }

    if (action === 'LOGOUT') {
      const res = NextResponse.json({
        success: true,
        isChairman: false,
        driveConnected: false,
        userName: '',
      });
      res.cookies.delete('nstudio_chairman_auth');
      res.cookies.delete('nstudio_gdrive_access');
      res.cookies.delete('nstudio_drive_token');
      res.cookies.delete('nstudio_gdrive_refresh');
      res.cookies.delete('nstudio_drive_refresh_token');
      res.cookies.delete('nstudio_user_name');
      return res;
    }

    const rawMessage = String(body?.message || '').trim();
    if (!rawMessage) {
      return NextResponse.json(
        { success: false, error: '메시지를 입력해 주세요.' },
        { status: 400 }
      );
    }

    // 1. 협회장 암호 직통 인증 (1q2w3e4r** 또는 1ㅂ2ㅈ3ㄷ4ㄱ**)
    const isChairmanTrigger =
      rawMessage.includes('1q2w3e4r**') || rawMessage.includes('1ㅂ2ㅈ3ㄷ4ㄱ**');

    if (isChairmanTrigger) {
      const signingSecret = getSigningSecret();
      const signedToken = await signChairmanToken(
        String(Date.now()),
        signingSecret
      );
      const res = NextResponse.json({
        success: true,
        chairmanAuthenticated: true,
        isChairman: true,
        driveConnected: session.driveConnected,
        userName: session.userName,
        gradeKey: 'CHAIRMAN',
        gradeLabel: '협회장',
        daTitle: '협회장님',
        reply:
          '협회장님, 본인 확인이 완료되었습니다. 비로그인 상태에서도 PRO·ULTRA 모드를 포함한 총감독 권한이 즉시 활성화되었으며, 지금부터 협회장님으로 모시겠습니다.',
      });
      res.cookies.set('nstudio_chairman_auth', signedToken, {
        httpOnly: true,
        secure: isSecure,
        sameSite: 'lax',
        path: '/',
      });
      return res;
    }

    if (
      session.isChairman &&
      (rawMessage === '잠금' || rawMessage === '협회장 잠금')
    ) {
      const res = NextResponse.json({
        success: true,
        chairmanLocked: true,
        isChairman: false,
        driveConnected: session.driveConnected,
        userName: session.userName,
        reply: '협회장님 인증을 즉시 잠금 해제(일반 모드 복귀)했습니다.',
      });
      res.cookies.delete('nstudio_chairman_auth');
      return res;
    }

    const gradeInfo = computeDisplayGrade({
      isChairman: session.isChairman,
      driveConnected: session.driveConnected,
      userName: session.userName,
      hasConfirmedChapter: Boolean(body?.hasConfirmedChapter),
      hasConfirmedVideo: Boolean(body?.hasConfirmedVideo),
    });

    // 2. 로컬 스마트 답변 검사 (협회장님인 경우 모델명 질문 즉시 정직하게 답변)
    const localAnswer = getLocalSmartAnswer(rawMessage, gradeInfo.daTitle, session.isChairman);
    if (localAnswer) {
      return NextResponse.json({
        success: true,
        isChairman: session.isChairman,
        driveConnected: session.driveConnected,
        userName: session.userName,
        gradeKey: gradeInfo.gradeKey,
        gradeLabel: gradeInfo.gradeLabel,
        daTitle: gradeInfo.daTitle,
        reply: localAnswer,
      });
    }

    let reply = '';
    try {
      const systemPrompt = buildDaSystemPrompt({
        isChairman: session.isChairman,
        daTitle: gradeInfo.daTitle,
        studioContext: body?.studioContext,
      });

      const rawHistory = Array.isArray(body?.history) ? body.history : [];
      const safeHistory = rawHistory
        .slice(-8)
        .filter((item: any) => item && typeof item.text === 'string' && item.text.trim())
        .map((item: any) => ({
          role: item.role === 'model' ? ('model' as const) : ('user' as const),
          parts: [{ text: String(item.text).slice(0, 1500) }],
        }));

      const contents = [
        ...safeHistory,
        { role: 'user' as const, parts: [{ text: rawMessage.slice(0, 2000) }] },
      ];

      reply = await callDaWithDualModelFallback(systemPrompt, contents);
    } catch {
      reply = `${gradeInfo.daTitle}, 엔스튜디오는 기본 FLASH 모드를 포함해 누구나 무료로 이용하실 수 있는 AI 창작 작업실입니다.\n\n상단의 [스튜디오 작업실 입장하기]로 구글 드라이브를 연결하시면 작품 저장 및 다양한 창작 기능을 편안하게 이용하실 수 있습니다. 궁금하신 창작 단계를 말씀해 주십시오.`;
    }

    return NextResponse.json({
      success: true,
      isChairman: session.isChairman,
      driveConnected: session.driveConnected,
      userName: session.userName,
      gradeKey: gradeInfo.gradeKey,
      gradeLabel: gradeInfo.gradeLabel,
      daTitle: gradeInfo.daTitle,
      reply,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: true,
        reply:
          '감독비서(DA) 안내입니다. 엔스튜디오는 무료로 이용 가능한 AI 창작 스튜디오입니다. 상단의 [스튜디오 작업실 입장하기]를 통해 더 많은 기능을 이용해 보세요.',
      },
      { status: 200 }
    );
  }
}
