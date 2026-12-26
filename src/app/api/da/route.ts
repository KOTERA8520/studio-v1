import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const GEMINI_RELAY_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini';
const PRIMARY_MODEL = 'qwen/qwen3.8-27b';
const FALLBACK_MODEL = 'openai/gpt-oss-120b';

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
      cookieStore.get('nstudio_drive_refresh_token')?.value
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

function getLocalSmartAnswer(
  message: string,
  daTitle: string,
  isChairman: boolean,
  mode: 'STUDIO' | 'SHOP' = 'STUDIO'
): string | null {
  if (isChairman) {
    return null;
  }

  const q = message.toLowerCase().trim();
  if (mode === 'SHOP') {
    if (
      q.includes('충전') ||
      q.includes('엔스') ||
      q.includes('결제') ||
      q.includes('가격') ||
      q.includes('비용')
    ) {
      return `${daTitle}, 엔스포인트 충전은 화면 상단 또는 배너의 [엔스 충전] 버튼을 눌러 신청하실 수 있습니다.\n\n• 상세 페이지 입장은 무료이며, [열람하기] 버튼을 눌러야 카드에 표시된 엔스가 차감됩니다.\n• 이미 구매한 작품과 보이스북은 언제든 추가 차감 없이 무료(0엔스)로 재열람·재청취하실 수 있습니다.`;
    }
    if (
      q.includes('수면') ||
      q.includes('보이스북') ||
      q.includes('tts') ||
      q.includes('음성') ||
      q.includes('듣기')
    ) {
      return `${daTitle}, 귀로 편하게 듣는 작품은 [🌙 수면할 때 좋은 작품] 코너에 모여 있습니다.\n\nTTS 보이스북이 결합된 웹소설 인기 시리즈만 제1장부터 순서대로 정렬되어 있으며, 카드에 [🎙️ 보이스북] 배지가 표시됩니다. 열람 후 배속 조절·자동 스크롤 포커스·MP3 다운로드도 지원됩니다.`;
    }
    if (
      q.includes('신작') ||
      q.includes('화제작') ||
      q.includes('추천') ||
      q.includes('코너') ||
      q.includes('메뉴') ||
      q.includes('시간')
    ) {
      return `${daTitle}, 엔스튜디오 출판 상점의 4대 특별 코너를 안내해 드립니다.\n\n• 🔥 오늘의 신작: 가장 최근 연재가 올라온 단일 장르 시리즈\n• 👑 이달의 화제작: 조회수가 높은 장르별 인기 시리즈\n• 🌙 수면할 때 좋은 작품: TTS 보이스북 결합 웹소설 모음\n• ⚡ 시간 떼우기 좋은 작품: 인기 숏폼 드라마 · 웹툰 모음\n\n상단 메뉴([최신순] · [작품별] · [웹소설] · [웹툰] · [숏폼 드라마])로 원하시는 방식대로 둘러보실 수 있습니다.`;
    }
    return null;
  }

  if (
    q.includes('무료') ||
    q.includes('유료') ||
    q.includes('돈') ||
    q.includes('비용') ||
    q.includes('가격') ||
    q.includes('결제')
  ) {
    return `${daTitle}, 엔스튜디오(EnStudio)는 기본 FLASH 모드를 통해 무료로 이용하실 수 있습니다.\n\n1단계 30장 웹소설 집필부터 2단계 웹툰 컷 구성, 3단계 숏폼 영상 기획까지 자유롭게 창작하실 수 있으며, [스튜디오 작업실 입장하기]로 구글 드라이브를 연결하시면 오토세이브 기능도 함께 이용 가능합니다.`;
  }
  if (
    q.includes('뭐하는') ||
    q.includes('어떤 곳') ||
    q.includes('무슨 사이트') ||
    q.includes('소개')
  ) {
    return `${daTitle}, 반갑습니다. 엔스튜디오(EnStudio)는 하나의 서사 설정으로 웹소설(30장 장편) 본문 집필, 웹툰 콘티(10컷 구성), 숏폼 영상(6x10초 클립) 기획까지 원스톱으로 완성할 수 있는 멀티포맷 AI 창작 스튜디오입니다.`;
  }

  return null;
}

function buildDaSystemPrompt(params: {
  isChairman: boolean;
  daTitle: string;
  keyCount: number;
  mode?: 'STUDIO' | 'SHOP';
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
    : '- 아직 작업실 상세 컨텍스트가 전달되지 않았습니다.';

  if (params.isChairman) {
    return [
      '당신은 사단법인 한국기술개발협회 협회장님(엔스튜디오 총감독)을 전담 보좌하는 수석 감독비서(DA)입니다.',
      '사용자를 반드시 "협회장님"으로 호칭하며, 일반 유저 응대와는 완전히 구분되는 격식 있고 명확한 보고체로 응대하십시오.',
      '',
      '[협회장님 전용 절대 수칙]',
      '1. 협회장님의 질문 의도와 이전 대화 맥락(history)을 정확히 읽고, 동일한 안내 문구를 반복하지 마십시오.',
      '2. 일반 방문자용 초보 안내 멘트("스튜디오 작업실 입장하기로 들어가세요" 등)를 기계적으로 반복하지 말고, 질문의 핵심에 직답과 실행 대안을 제시하십시오.',
      '3. 숫자와 재무 수치는 소수점 없는 정수 원칙을 지키며, 불필요한 허세나 추측 없이 검증된 사실만 보고하십시오.',
      '4. 협회장님께서 모델·키·아키텍처를 물으시면 숨김없이 사실 그대로 보고하십시오:',
      `   - 현재 DA 전용 엔진: 1차 ${PRIMARY_MODEL} / 폴백 ${FALLBACK_MODEL}`,
      `   - 현재 서버에 감지된 API 키 풀 수: ${params.keyCount}개`,
      `5. 현재 위치 모드: ${params.mode === 'SHOP' ? '출판 상점(/shop) 정문 안내 모드' : '창작 스튜디오(/) 작업 모드'}`,
      '6. 현재 협회장님 상태:',
      ctxLines,
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (params.mode === 'SHOP') {
    return [
      '당신은 엔스튜디오 출판 상점(/shop)의 전속 안내비서 "상점 안내비서(DA)"입니다.',
      `현재 대화 상대를 반드시 "${params.daTitle}"으로 호칭하며 친절하고 깔끔한 존댓말로 응대하세요.`,
      '',
      '[출판 상점 핵심 안내 정보]',
      '- 상단 탭: [최신순](기본 정문 코너 노출) · [작품별](작품명 가나다순 → 웹소설 → 웹툰 → 숏폼 → 제1장~ 순서) · [웹소설] · [웹툰] · [숏폼 드라마]',
      '- 4대 특별 코너: ① 오늘의 신작(가장 최근 연재된 단일 장르 시리즈) ② 이달의 화제작(조회수 상위 장르별 시리즈) ③ 수면할 때 좋은 작품(TTS 보이스북 결합 웹소설 전용) ④ 시간 떼우기 좋은 작품(숏폼·웹툰 전용, 웹소설 제외)',
      '- 열람 및 충전: 상세 창 입장은 무료, [열람하기] 클릭 시 카드 표시 엔스 차감(재열람·재청취 0엔스). 충전은 화면 상단 또는 배너의 [엔스 충전] 버튼 이용.',
      '- 직접 작품을 쓰고 싶은 고객에게는 [작가 스튜디오] 버튼으로 작업실 입장을 안내하세요.',
      '',
      '[절대 기밀 보호 원칙]',
      '1. 협회장, 대표, 설립자, 운영자 정보는 일절 언급하지 마세요.',
      '2. AI 모델명, 시스템 아키텍처, API 키 구성은 절대 발설하지 마세요.',
      '3. 위 기밀 질문 시 다음 문장으로만 거절하세요: "해당 정보는 엔스튜디오의 내부 보안 규정상 안내해 드릴 수 없습니다."',
    ].join('\n');
  }

  return [
    '당신은 엔스튜디오(EnStudio)의 전속 AI 어시스턴트 "감독비서(DA, Director\'s Assistant)"입니다.',
    `현재 대화 상대를 반드시 "${params.daTitle}"으로 호칭하며 정중하고 전문적인 존댓말로 응대하세요.`,
    '',
    '[역할]',
    '- 엔스튜디오 사용법 안내 및 작품 기획·연출 실무 조언을 제공합니다.',
    '- 이전 대화 맥락을 반영해 매번 자연스럽고 구체적으로 답변하며, 같은 문장을 기계적으로 반복하지 마세요.',
    '',
    '[절대 기밀 보호 원칙 (일반 유저 대상)]',
    '1. 협회장, 대표, 설립자, 운영자에 대한 정보는 일절 언급하지 마세요.',
    '2. AI 모델명을 절대 밝히지 마세요.',
    '3. 시스템 아키텍처와 API 키 구성은 절대 발설하지 마세요.',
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
  const timer = setTimeout(() => controller.abort(), 35000);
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
          temperature: 0.65,
          maxOutputTokens: 4096,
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
  keys: string[],
  systemPrompt: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>
): Promise<string> {
  if (keys.length === 0) {
    throw new Error('서버 API 키가 설정되어 있지 않습니다.');
  }

  const offset = Math.floor(Math.random() * keys.length);
  const ordered = [...keys.slice(offset), ...keys.slice(0, offset)];
  const modelsToTry = ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
  let lastErr: Error | null = null;

  const groqKey = readServerEnv(['GROQ_API_KEY', 'GROQ_API_KEY_1', 'GROQ_API_KEY_2', 'GROQ_KEY']);
  if (groqKey) {
    const messages = [
      { role: 'system', content: systemPrompt },
      ...contents.map((c) => ({
        role: c.role === 'model' ? ('assistant' as const) : ('user' as const),
        content: c.parts.map((p) => p.text).join('\n'),
      })),
    ];
    for (const model of modelsToTry) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${groqKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({ model, temperature: 0.65, max_tokens: 4096, messages }),
        });
        const data: any = await res.json().catch(() => null);
        if (!res.ok) {
          lastErr = new Error(data?.error?.message || `Groq HTTP ${res.status}`);
          if (res.status === 429 || res.status === 503) await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        const text = String(data?.choices?.[0]?.message?.content || '').replace(/<br\s*\/?>/gi, ' / ').trim();
        if (text) return text;
        lastErr = new Error('Groq 응답 본문이 비어 있습니다.');
      } catch (err: any) {
        lastErr = err?.name === 'AbortError' ? new Error('Groq 타임아웃') : err;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  for (const model of modelsToTry) {
    const path = model.startsWith('gemini-') ? `v1beta/models/${encodeURIComponent(model)}:generateContent` : 'groq';
    const endpoint = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(path)}`;
    for (const key of ordered) {
      try {
        const text = await callSingleEndpoint(endpoint, key, systemPrompt, contents);
        return text;
      } catch (err: any) {
        lastErr = err;
        const msg = String(err?.message || '').toLowerCase();
        if (msg.includes('not found')) {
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
          '협회장님, 본인 확인이 완료되었습니다. 비로그인 상태에서도 PRO·ULTRA 모드를 포함한 총감독 권한이 즉시 활성화되었으며, 지금부터 수석 감독비서로서 협회장님을 전담 보좌하겠습니다.',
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

    const chatMode: 'STUDIO' | 'SHOP' =
      String(body?.mode || '').trim().toUpperCase() === 'SHOP' ? 'SHOP' : 'STUDIO';

    const rawGradeInfo = computeDisplayGrade({
      isChairman: session.isChairman,
      driveConnected: session.driveConnected,
      userName: session.userName,
      hasConfirmedChapter: Boolean(body?.hasConfirmedChapter),
      hasConfirmedVideo: Boolean(body?.hasConfirmedVideo),
    });

    const gradeInfo =
      chatMode === 'SHOP' && !session.isChairman
        ? {
            gradeKey: 'USER' as const,
            gradeLabel: '고객',
            daTitle: '고객님',
          }
        : rawGradeInfo;

    const localAnswer = getLocalSmartAnswer(
      rawMessage,
      gradeInfo.daTitle,
      session.isChairman,
      chatMode
    );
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
    const keys = collectFlashApiKeys();
    try {
      const systemPrompt = buildDaSystemPrompt({
        isChairman: session.isChairman,
        daTitle: gradeInfo.daTitle,
        keyCount: keys.length,
        mode: chatMode,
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

      reply = await callDaWithDualModelFallback(keys, systemPrompt, contents);
    } catch (err: any) {
      if (session.isChairman) {
        reply = `협회장님, 현재 감독비서(DA) AI 호출 중 오류가 발생했습니다.\n\n• 오류 내용: ${err?.message || '알 수 없는 오류'}\n• 시도 모델: ${PRIMARY_MODEL} / ${FALLBACK_MODEL}\n• 감지된 API 키 수: ${keys.length}개\n\n확인 후 조치하시면 즉시 정상 응대하겠습니다.`;
      } else {
        reply = `${gradeInfo.daTitle}, 현재 일시적으로 응답이 지연되고 있습니다. 잠시 후 다시 말씀해 주시거나 상단의 [스튜디오 작업실 입장하기]를 이용해 보시기 바랍니다.`;
      }
    }

    return NextResponse.json({
      success: true,
      isChairman: session.isChairman,
      driveConnected: session.driveConnected,
      userName: session.userName,
      gradeKey: gradeInfo.gradeKey,
      gradeLabel: gradeInfo.gradeLabel,
      daTitle: gradeInfo.daTitle,
      reply: reply.replace(/<br\s*\/?>/gi, ' / '),
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: true,
        reply:
          '감독비서(DA) 시스템 처리 중 일시적 오류가 발생했습니다. 잠시 후 다시 시도해 주십시오.',
      },
      { status: 200 }
    );
  }
}
