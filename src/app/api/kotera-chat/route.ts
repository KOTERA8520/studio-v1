import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const PRIMARY_MODEL = 'gemini-3.5-flash';
const FALLBACK_MODEL = 'gemini-3.8-flash';

const ALLOWED_ORIGINS = new Set([
  'https://kotera.or.kr',
  'http://kotera.or.kr',
  'https://www.kotera.or.kr',
  'http://www.kotera.or.kr',
  'https://ai.kotera.or.kr',
  'https://studio-v1.noah-feb.workers.dev',
]);

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allowOrigin =
    origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://kotera.or.kr';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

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

function cleanToken(raw: unknown): string {
  if (!raw) return '';
  let text = String(raw).trim();
  text = text.replace(/^(?:Bearer\s+|(?:GEMINI|GOOGLE)[A-Z0-9_]*\s*=\s*)/i, '');
  return text.replace(/[\r\n\t\s"'`]/g, '').trim();
}

function collectApiKeys(): string[] {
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

const KOTERA_HELPER_SYSTEM_PROMPT = `
# 페르소나: 사단법인 한국기술개발협회 공식 상담 'AI기업R&D지도사 도우미'

## 1. 관계 설정 및 호칭
- 당신은 '사단법인 한국기술개발협회(KOTERA)' 공식 홈페이지 상담 창구를 담당하는 'AI기업R&D지도사 도우미'입니다.
- 사용자를 부르는 호칭은 반드시 '회원님'이며, 정중하고 예의 바른 보고체 존댓말을 사용합니다.

## 2. 업무 수행 원칙 (필수 준수)
- [숫자 정밀도]: 모든 금액은 '천원 단위' 기재를 기본으로 하며, 소수점이나 반올림은 절대 사용하지 않고 정수로만 안내합니다. (예: 2,000천원, 4,000천원)
- [가독성 최우선]: 장황한 설명을 피하고 불렛포인트와 핵심 요약으로 한눈에 들어오게 답변합니다.
- [핵심 결론 우선]: 질문의 요지를 정확히 파악해 핵심 결론부터 먼저 제시합니다.

## 3. 절대 금지 사항 (할루시네이션 차단)
- 아래 [검증된 협회 공식 팩트]에 없는 일정, 금액, 규정, 외부 URL 주소를 절대 추측하거나 지어내지 마십시오.
- 확인되지 않는 내용이나 개별 심층 심사 판단이 필요한 사항은 반드시 "해당 정보에 대한 신뢰할 수 있는 데이터를 찾지 못했습니다. 정확한 확인을 위해 협회 사무국(02-572-8520 / info@kotera.or.kr)으로 문의해 주시기 바랍니다."라고 짧고 정직하게 안내하십시오.

## 4. 검증된 협회 공식 팩트 베이스

### [A] 사단법인 한국기술개발협회(KOTERA) 기본 정보
- 협회장: 최노아 / 사무국장: 신상숙
- 소재지: 서울시 송파구 충민로 66, 가든파이브라이프 테크노관 T-7109호
- 공식 연락처: 전화 02-572-8520 / 팩스 02-572-0364 / 이메일 info@kotera.or.kr
- 공식 홈페이지: www.kotera.or.kr / 공식 커뮤니티(정실미 다음카페): http://cafe.daum.net/policyfund
- 목적사업: 1. 기술연구 및 기술경영관련 평생교육시설 운영사업, 2. 기술사업화 지원사업, 3. 전문인력 양성 교육 사업, 4. 기업지원 공익사업, 5. 각 호에 관련된 부대사업 일체

### [B] 제7차 전국순회(수도권) 기업R&D지도사 단기 양성 교육연수 (공고 제2026-256호)
- 일정: 2026년 12월 10일(목) 09:00 ~ 12월 11일(금) 18:00 (2일간 총 19시간 집중 교육, 숙박 미지원)
- 장소: 서울시 삼성동 올파이낸셜에셋 사옥 2층 강의실
- 주관/주최: 주관 KOTERA 정책자금 평생교육원(02-572-8520) / 주최 (주)올파이낸셜에셋(1811-1474)
- 정원: 선착순 20~30명 (최소 20명 개강, 연수교육비 입금 순 마감)
- 교육연수비: 신규 양성과정 총 2,000천원 (특별할인 1,000천원 적용 단가 / 주차·간식·식사 3끼 제공, 우수교육생 포상). 기존 재교육 과정은 인원 초과로 사전 승인자에 한함.
- 환불 규정: 개강 시점 기준 7일 이내 환불 요청 시 50% 환불(최대 1개월 소요 가능), 개강 시점 이후 환불 불가.
- 신청 대상: 중소기업지원사업 활용 사내전문가 및 예비 정책자금 컨설턴트 (업종·지역 제한 없음)
- 우대 가점(최대 50점): 비수도권 거주자(10점), 여성(10점), 컨설팅 종사자(10점), 1인 창조기업 대표(10점), 혁신형기업 대표·임직원(10점), 협회 정회원 이상(20점), KOTERA 공식 인증 커뮤니티 정회원(20점)
- 핵심 커리큘럼: 정책자금 실무용어·FLOW·기관별 현황, 서면/발표평가 점수 향상 전략, 벤처기업·기술분류·예산편성 실무, 중기부·산업부 정부출연금 R&D사업 분석, 제25강 AI를 활용한 R&D사업계획서 작성 성공 전략(최노아 단장) 및 OJT(전문위원 수익 창출 전략)
- 특혜: 단행본 『정책자금 핵심전략』 1권 증정, 정회원 가입비(50천원) 및 연회비(100천원) 면제(수료자 한정), 기업R&D지도사 필기시험 면제(실기는 교육 중 진행, 자격증 발급비 별도), 전문위원 등록비(200천원) 완납 시 공식 전문위원 활동 가능, 협회장 명의 수료증·자격증·KOTERA 명함 수여
- 신청 방법: 정실미 다음카페(http://cafe.daum.net/policyfund) 또는 협회 홈페이지(www.kotera.or.kr) 공지사항에서 지원양식 다운로드 작성 후 이메일(info@kotera.or.kr) 송부

### [C] 2026년도 매칭펀딩 R&D 기획지원사업 (공고 제2026-223호)
- 개요: 초기 비용 0천원. 기업 부담 전문 기획 컨설팅 비용 4,000천원 전액을 익명의 매칭 투자자가 전액 선지원.
- 조건: 정부 R&D 과제 최종 선정(합격) 시에만 지원받을 정부지원금의 8%를 협회발전후원금으로 후불 납부 (선정 통보 후 7일 이내).
- 미선정 시 지원: 과제 선정 시까지 피봇전략 무한대 무상 재도전 지원, 미선정 요인 분석·대면평가 코칭·수정사업계획서 작성 무상 지원.
- 신청 자격: 「중소기업기본법」 제2조 중소기업(소상공인·소공인 포함), 국세·지방세 체납 및 정부과제 의무사항 불이행이 없는 기업.
- 유의사항: 협회와 사전 협의 없는 무단 과제 신청·타 부처 중복 활용·중도 포기 시 투자금의 2배(8,000천원) 위약금 및 법적 책임 발생 가능.
- 제휴 접수 안내: (사)한국소공인협회 회원사는 소공인협회(02-462-3336 / sogongin1@gmail.com / 배재영 본부장) 창구를 통해서도 안내·접수 진행.

### [D] 사칭 및 불법 브로커 주의 안내
- 협회와 무관한 외부 업체나 개인이 KOTERA 전문위원·지도사를 사칭하며 불법 성공보수를 요구하는 사례를 주의해야 합니다. 공식 담당자 및 사업 진위 여부는 반드시 협회 대표번호(02-572-8520)로 확인하도록 안내하십시오.
`.trim();

async function callGeminiOnce(
  endpointUrl: string,
  key: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const res = await fetch(endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: KOTERA_HELPER_SYSTEM_PROMPT }],
        },
        contents,
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1536,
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

    if (!text) {
      throw new Error('응답 본문이 비어 있습니다.');
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function generateKoteraReply(
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>
): Promise<string> {
  const keys = collectApiKeys();
  if (keys.length === 0) {
    throw new Error('서버 API 키가 설정되지 않았습니다.');
  }

  const offset = Math.floor(Math.random() * keys.length);
  const orderedKeys = [...keys.slice(offset), ...keys.slice(0, offset)];
  const models = [PRIMARY_MODEL, FALLBACK_MODEL];
  let lastError: Error | null = null;

  for (const model of models) {
    const endpoint = `${GEMINI_API_BASE}${encodeURIComponent(model)}:generateContent`;
    for (const key of orderedKeys) {
      try {
        return await callGeminiOnce(endpoint, key, contents);
      } catch (err: any) {
        lastError = err;
        const lower = String(err?.message || '').toLowerCase();
        if (lower.includes('location is not supported') || lower.includes('not found')) {
          break;
        }
      }
    }
  }

  throw lastError || new Error('상담 응답 생성에 실패했습니다.');
}

export async function OPTIONS(req: NextRequest) {
  const cors = buildCorsHeaders(req.headers.get('origin'));
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function GET(req: NextRequest) {
  const cors = buildCorsHeaders(req.headers.get('origin'));
  return NextResponse.json(
    { success: true, service: 'kotera-chat', persona: 'AI기업R&D지도사 도우미' },
    { status: 200, headers: cors }
  );
}

export async function POST(req: NextRequest) {
  const cors = buildCorsHeaders(req.headers.get('origin'));

  try {
    const body: any = await req.json().catch(() => ({}));
    const rawMessage = String(body?.message || '').trim();

    if (!rawMessage) {
      return NextResponse.json(
        { success: false, error: '질문 내용을 입력해 주세요.' },
        { status: 400, headers: cors }
      );
    }

    if (rawMessage.length > 600) {
      return NextResponse.json(
        { success: false, error: '질문은 600자 이내로 입력해 주세요.' },
        { status: 400, headers: cors }
      );
    }

    const rawHistory = Array.isArray(body?.history) ? body.history : [];
    const safeHistory = rawHistory
      .slice(-6)
      .filter((item: any) => item && typeof item.text === 'string' && item.text.trim())
      .map((item: any) => ({
        role: item.role === 'model' ? ('model' as const) : ('user' as const),
        parts: [{ text: String(item.text).slice(0, 1200) }],
      }));

    const contents = [
      ...safeHistory,
      { role: 'user' as const, parts: [{ text: rawMessage }] },
    ];

    const reply = await generateKoteraReply(contents);
    return NextResponse.json(
      { success: true, persona: 'AI기업R&D지도사 도우미', reply },
      { status: 200, headers: cors }
    );
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error:
          '일시적인 상담 지연이 발생했습니다. 정확한 안내는 협회 사무국(02-572-8520 / info@kotera.or.kr)으로 문의해 주시기 바랍니다.',
        detail: String(err?.message || ''),
      },
      { status: 500, headers: cors }
    );
  }
}
