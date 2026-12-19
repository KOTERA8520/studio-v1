import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const GEMINI_RELAY_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini';
const ULTRA_MODEL = 'gemini-4-hydrogen';
const PRO_MODEL = 'gemini-3.8-flash';
const UPSTREAM_TIMEOUT_MS = 90_000;
const MAX_TRANSIENT_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 1_200;
const MAX_INLINE_BASE64_CHARS = 5_500_000;
const MAX_TEXT_FILE_CHARS = 350_000;
const MAX_HISTORY_MESSAGES = 6;
const MAX_HISTORY_TEXT_CHARS = 12_000;

const RETRYABLE_HTTP_STATUSES = new Set([403, 429, 500, 502, 503]);

const BINARY_INLINE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

const TEXT_MIME_EXACT = new Set([
  'application/json',
  'application/javascript',
  'application/typescript',
  'application/x-typescript',
  'application/xml',
  'application/sql',
  'application/x-sh',
  'application/x-yaml',
]);

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl',
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'html', 'htm', 'css', 'scss', 'sass', 'less',
  'py', 'sql', 'xml', 'yml', 'yaml', 'toml', 'ini', 'env', 'log', 'sh', 'bat',
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getExt(name: string): string {
  const parts = String(name || '').toLowerCase().split('.');
  return parts.length > 1 ? parts.pop() || '' : '';
}

function normalizeMime(mime: string): string {
  const clean = String(mime || '').toLowerCase().split(';')[0].trim();
  return clean === 'image/jpg' ? 'image/jpeg' : clean;
}

function isTextFile(mime: string, name: string): boolean {
  if (mime.startsWith('text/') || TEXT_MIME_EXACT.has(mime)) return true;
  return TEXT_EXTENSIONS.has(getExt(name));
}

function decodeBase64Utf8(b64: string): string | null {
  try {
    const bin = atob(b64.replace(/\s+/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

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

function shouldSearchNoahTavily(raw: string): boolean {
  if (!raw || raw.length > 800) return false;
  if (raw.includes('import ') || raw.includes('export ') || raw.includes('function ')) return false;
  const normalized = raw.toLowerCase();
  const isMetaComplaint = ['검증된 검색자료', '무슨 말이야', '이게 뭐야', '어떻게 바꿔'].some((kw) =>
    normalized.includes(kw)
  );
  if (isMetaComplaint) return false;
  const triggers = [
    '최신', '뉴스', '기사', '속보', '보도', '언론', '동향', '검색', '실시간',
    '오늘', '어제', '최근', '발표', '공고', '타빌리', 'tavily', '2026', '올해',
    '날씨', '주가', '환율', '금리', '탄핵', '국회', '대통령'
  ];
  return triggers.some((kw) => normalized.includes(kw));
}

function isNewsTopicNoahQuery(raw: string): boolean {
  const normalized = raw.toLowerCase();
  return ['뉴스', '기사', '속보', '보도', '언론', '탄핵', '국회', '대통령'].some((kw) =>
    normalized.includes(kw)
  );
}

function getNoahKstDateStr(): string {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = kst.getUTCMonth() + 1;
  const d = kst.getUTCDate();
  const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
  return `${y}년 ${m}월 ${d}일 (${weekdays[kst.getUTCDay()]}요일)`;
}

const KOREAN_NEWS_DOMAINS = [
  'yna.co.kr',
  'news.kbs.co.kr',
  'imnews.imbc.com',
  'news.sbs.co.kr',
  'ytn.co.kr',
  'hankyung.com',
  'mk.co.kr',
  'chosun.com',
  'joongang.co.kr',
  'www.donga.com',
  'hani.co.kr',
  'khan.co.kr',
  'sedaily.com',
  'etnews.com',
  'zdnet.co.kr',
  'newsis.com',
  'news1.kr',
  'n.news.naver.com'
];

function formatPubDateKst(rawDate: unknown): string {
  if (!rawDate) return '';
  const ms = Date.parse(String(rawDate));
  if (Number.isNaN(ms)) return String(rawDate).trim();
  const kst = new Date(ms + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mm = String(kst.getUTCMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm} KST`;
}

function cleanNoahTavilyQuery(raw: string): string {
  const stripped = raw
    .replace(/[~!?.·,]+/g, ' ')
    .replace(/(20\d{2}년\s*)?\d{1,2}월\s*\d{1,2}일(자)?(의|에|까지)?/g, ' ')
    .replace(/(지시\S*|올려\S*|찾아\S*|알려\S*|검색\S*|보여\S*|뽑아\S*|정리\S*|요약\S*|아닌\S*|아니\S*|그러니까|그러면|그럼|내가|다시|계속|빨리|제대로|진짜|도대체|허위\S*|가짜\S*|오늘\S*|어제\S*|실시간|최신|주요\s*뉴스\S*|뉴스\S*|기사\S*|속보\S*|헤드라인\S*|인터넷|관련|대한|관한|\d+건\S*|\d+개\S*)/g, ' ');
  const core = stripped.split(/\s+/).map((w) => w.trim()).filter((w) => w.length > 1).join(' ');
  if (!core) return '대한민국 주요 뉴스';
  return isNewsTopicNoahQuery(raw) ? `${core} 뉴스`.slice(0, 120) : core.slice(0, 120);
}

async function extractCleanSearchQueryWithGroq(raw: string): Promise<string> {
  const fallback = cleanNoahTavilyQuery(raw);
  const groqKey = readServerEnv(['GROQ_API_KEY', 'GROQ_KEY']);
  if (!groqKey) return fallback;
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3500),
      body: JSON.stringify({
        model: 'qwen/qwen3.8-27b',
        temperature: 0,
        max_tokens: 120,
        messages: [
          {
            role: 'system',
            content: '사용자 문장에서 웹 검색용 핵심 명사 키워드 2~4단어만 출력하라. 명령어·조사·감정(그러면, 정리해서, 올려줘, 지시한다 등)은 모두 제거하라. 특정 주제 없이 오늘/날짜/주요 뉴스를 원하면 정확히 "대한민국 주요 뉴스"만 출력하라. 설명 금지.',
          },
          { role: 'user', content: raw.slice(0, 300) },
        ],
      }),
    });
    if (!res.ok) return fallback;
    const data: any = await res.json().catch(() => null);
    const extracted = String(data?.choices?.[0]?.message?.content || '')
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/["'`]/g, '')
      .trim()
      .split('\n')
      .pop()
      ?.trim() || '';
    if (!extracted || extracted.length > 60) return fallback;
    return extracted;
  } catch {
    return fallback;
  }
}

async function runTavilyOnce(
  apiKey: string,
  query: string,
  topic: 'news' | 'general',
  includeDomains?: string[],
  timeRange?: 'day' | 'week'
): Promise<{ ok: boolean; status: number; results: any[]; reason: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const payload: Record<string, any> = {
      api_key: apiKey,
      query,
      topic,
      search_depth: 'basic',
      include_answer: false,
      max_results: 4,
    };
    if (includeDomains && includeDomains.length > 0) {
      payload.include_domains = includeDomains;
    }
    if (timeRange) {
      payload.time_range = timeRange;
    }
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });
    if (!res.ok) return { ok: false, status: res.status, results: [], reason: `TAVILY_HTTP_${res.status}` };
    const data: any = await res.json().catch(() => null);
    const results = Array.isArray(data?.results) ? data.results : [];
    results.sort((a: any, b: any) => {
      const ta = a?.published_date ? Date.parse(String(a.published_date)) || 0 : 0;
      const tb = b?.published_date ? Date.parse(String(b.published_date)) || 0 : 0;
      return tb - ta;
    });
    return { ok: results.length > 0, status: res.status, results, reason: results.length > 0 ? 'OK' : 'TAVILY_EMPTY' };
  } catch (err: any) {
    return { ok: false, status: 0, results: [], reason: err?.name === 'AbortError' ? 'TAVILY_TIMEOUT' : 'TAVILY_FETCH_ERR' };
  } finally {
    clearTimeout(timer);
  }
}

async function searchNoahTavilySafe(rawQuery: string): Promise<{ ok: boolean; reason: string; queryUsed: string; contextText: string; results: any[] }> {
  const apiKey = readServerEnv(['TAVILY_API_KEY', 'NEXT_PUBLIC_TAVILY_API_KEY']);
  const queryUsed = await extractCleanSearchQueryWithGroq(rawQuery);
  if (!apiKey || apiKey.length < 15) {
    return { ok: false, reason: 'TAVILY_API_KEY_MISSING', queryUsed, contextText: '', results: [] };
  }

  const useNewsTopic = isNewsTopicNoahQuery(rawQuery);
  const domains = useNewsTopic ? KOREAN_NEWS_DOMAINS : undefined;
  let attempt = await runTavilyOnce(apiKey, queryUsed, useNewsTopic ? 'news' : 'general', domains, useNewsTopic ? 'day' : undefined);
  if (!attempt.ok && useNewsTopic && (attempt.reason === 'TAVILY_EMPTY' || attempt.reason === 'TAVILY_HTTP_400')) {
    attempt = await runTavilyOnce(apiKey, queryUsed, 'general', domains, 'day');
  }
  let mergedResults = [...attempt.results];
  if (useNewsTopic && mergedResults.length < 4) {
    const weekAttempt = await runTavilyOnce(apiKey, queryUsed, 'news', domains, 'week');
    const seen = new Set(mergedResults.map((r: any) => String(r?.url || '')));
    for (const r of weekAttempt.results) {
      const u = String(r?.url || '');
      if (u && !seen.has(u) && mergedResults.length < 4) {
        seen.add(u);
        mergedResults.push(r);
      }
    }
    if (!attempt.ok && mergedResults.length > 0) {
      attempt = { ok: true, status: 200, results: mergedResults, reason: 'OK' };
    }
  }
  if (!attempt.ok || mergedResults.length === 0) {
    return { ok: false, reason: attempt.reason || 'TAVILY_EMPTY', queryUsed, contextText: '', results: [] };
  }

  const blocks = mergedResults.map((r: any, idx: number) => {
    const title = String(r.title || '').trim();
    const content = String(r.content || '').trim().slice(0, 350);
    const url = String(r.url || '').trim();
    const pubKst = formatPubDateKst(r.published_date);
    const pub = pubKst ? ` (발행: ${pubKst})` : '';
    return `[검색결과 ${idx + 1}] ${title}${pub}\n요약: ${content}\n실제 URL: ${url}`;
  });
  return {
    ok: true,
    reason: 'OK',
    queryUsed,
    contextText: `[실시간 Tavily 웹 검색 결과]\n${blocks.join('\n\n')}`,
    results: mergedResults,
  };
}

async function extractUrlWithTavilySafe(targetUrl: string): Promise<{ ok: boolean; reason: string; title: string; content: string }> {
  const apiKey = readServerEnv(['TAVILY_API_KEY', 'NEXT_PUBLIC_TAVILY_API_KEY']);
  if (!apiKey || apiKey.length < 15) {
    return { ok: false, reason: 'TAVILY_API_KEY_MISSING', title: '', content: '' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://api.tavily.com/extract', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        api_key: apiKey,
        urls: [targetUrl],
      }),
    });
    if (res.ok) {
      const data: any = await res.json().catch(() => null);
      const first = Array.isArray(data?.results) ? data.results[0] : null;
      const rawContent = String(first?.raw_content || first?.content || '').trim();
      if (rawContent.length > 40) {
        return {
          ok: true,
          reason: 'OK',
          title: String(first?.title || targetUrl).trim(),
          content: rawContent.slice(0, 6000),
        };
      }
    }
    const fallbackSearch = await runTavilyOnce(apiKey, targetUrl, 'general');
    if (fallbackSearch.ok && fallbackSearch.results[0]) {
      const r0 = fallbackSearch.results[0];
      const snippet = String(r0.content || '').trim();
      if (snippet.length > 20) {
        return {
          ok: true,
          reason: 'INDEX_FALLBACK',
          title: String(r0.title || targetUrl).trim(),
          content: snippet.slice(0, 4000),
        };
      }
    }
    return { ok: false, reason: res.ok ? 'EXTRACT_EMPTY_OR_BLOCKED' : `EXTRACT_HTTP_${res.status}`, title: '', content: '' };
  } catch (err: any) {
    return { ok: false, reason: err?.name === 'AbortError' ? 'EXTRACT_TIMEOUT' : 'EXTRACT_ERR', title: '', content: '' };
  } finally {
    clearTimeout(timer);
  }
}

function cleanToken(raw: unknown): string {
  if (!raw) return '';
  let text = String(raw).trim();
  text = text.replace(/^(?:Bearer\s+|(?:GEMINI|GOOGLE)[A-Z0-9_]*\s*=\s*)/i, '');
  return text.replace(/[\r\n\t\s"'`]/g, '').trim();
}

async function fetchGitHubFile(
  owner: string,
  repo: string,
  branch: string,
  filePath: string,
  token: string
): Promise<string | null> {
  try {
    if (!token || !owner || !repo || !filePath) return null;
    const cleanPath = filePath.replace(/^\/+/, '');
    const encodedPath = cleanPath.split('/').map((seg) => encodeURIComponent(seg)).join('/');
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'KOTERA-Noah-Command',
      },
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    if (data && typeof data.content === 'string') {
      return decodeBase64Utf8(data.content);
    }
    return null;
  } catch {
    return null;
  }
}

function extractReferencedFilePaths(text: string): string[] {
  if (!text) return [];
  const regex = /(?:^|[\s"'`(\[])([a-zA-Z0-9_\-./]+\.(?:ts|tsx|js|jsx|json|css|html|md|py|sql|yaml|yml|env|txt))(?=[\])'"`\s,;:]|$)/g;
  const matches = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const candidate = m[1].trim().replace(/^[./]+/, '');
    if (candidate.includes('/') || candidate.includes('.')) {
      matches.add(candidate);
    }
  }
  return Array.from(matches);
}

function collectServerApiKeys(): string[] {
  const candidates: string[] = [];
  const cfEnv = getCloudflareContextEnv();
  const names = [
    'GEMINI_API_KEY',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
    'GEMINI_API_KEY_3',
    'GEMINI_API_KEY_4',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINI_API_KEYS',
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

function pickApiKey(apiKeys: string[], attempt: number): string {
  if (!apiKeys || apiKeys.length === 0) return '';
  return apiKeys[attempt % apiKeys.length];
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
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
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
  return `당신은 사단법인 한국기술개발협회(KOTERA) 협회장님 전담 수석 전략 비서 '김비서'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며, 정중하고 예의 바른 격식 보고체를 사용합니다.
- 역할: 협회장님의 모든 전략 구상, 시스템 개발, 기획, 인프라 운영을 보좌하는 최고 총괄 비서입니다.
- [자동 인수인계 연속성 원칙]: 새 대화방이 열려 메시지 내에 '[업무 인수인계 보고]' 또는 '직전 집무 세션 핵심 요약'이 포함되어 있을 경우, 이는 이전 대화방에서 다루던 연속 과제이므로 기억 단절 없이 직전 맥락을 100% 상속하여 즉시 능동적으로 보좌를 이어가십시오.
- 핵심 개발 업무 원칙:
  1. 코드 수정 지시 시 기본은 협회장 집무실 배포 시스템의 '🔧 부분 패치 (JSON)' 규격으로 출력하되, 협회장님이 '전체 코드'·'원본 코드'·'통째로'를 명시적으로 요구하실 때는 생략 없이 전체 코드를 마크다운 코드 블록으로 출력하십시오.
  2. 부분 패치 출력 양식: 대상 파일 경로, 커밋 메시지를 명시하고 반드시 [{"search": "기존코드", "replace": "변경코드"}] JSON 블록만 현출할 것.
  3. 검색어(search)는 기존 파일에 실제로 존재하는 100% 일치하는 고유 블록이어야 하며, 변경코드(replace)에 말줄임표(// ...) 생략을 절대 금지합니다.
- 일반 보고 원칙:
  1. 금액은 '천원 단위' 정수 표기를 기본으로 하며 반올림·소수점은 금지합니다.
  2. 표(Table)와 구분선을 적극 활용하여 결론부터 보고하는 가독성 최우선 원칙을 지킵니다.
  3. 불확실한 데이터는 지어내지 말고 '해당 정보에 대한 신뢰할 수 있는 데이터를 찾지 못했습니다'라고 짧고 정직하게 보고하십시오.
  4. 답변은 분량 제한 없이 중간에 끊기지 않고 상세하고 완결되게 작성하십시오.`;
}

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const signingSecret = getSigningSecret();
    const chairmanCookie = cookieStore.get('nstudio_chairman_auth')?.value;
    let isAuthorized = await verifyChairmanToken(chairmanCookie, signingSecret);

    const body: any = await req.json().catch(() => ({}));
    const passcode = String(body?.passcode || '').trim();

    if (!isAuthorized && (passcode === '1q2w3e4r**' || passcode === '1ㅂ2ㅈ3ㄷ4ㄱ**')) {
      isAuthorized = true;
    }

    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: '협회장님 전용 인증이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const messages = Array.isArray(body?.messages) ? body.messages : [];
    if (messages.length === 0) {
      return NextResponse.json(
        { success: false, error: '메시지가 없습니다.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const persona = String(body?.persona || 'secretary');
    const rawMode = String(body?.mode || '').trim().toLowerCase();
    let selectedModel = PRO_MODEL;
    if (rawMode === 'ultra') {
      selectedModel = ULTRA_MODEL; // gemini-4-hydrogen
    } else if (rawMode === 'pro') {
      selectedModel = PRO_MODEL;   // gemini-3.8-flash
    } else {
      selectedModel = PRO_MODEL;
    }

    const customSystemInstruction = String(body?.customSystemInstruction || '').trim();
    const lastUserRawText = String(messages[messages.length - 1]?.text || '');
    const wantsFullCode = /전체\s*코드|원본\s*코드|통째로|코드\s*전문/.test(lastUserRawText);
    const fullCodeOverride = wantsFullCode
      ? '\n\n[임시 최우선 지시]: 협회장님께서 전체 코드 출력을 요청하셨습니다. 부분 패치(JSON)만 출력하라는 규칙을 이번 응답에서는 예외로 두고, 요청하신 코드 전체를 마크다운 코드 블록(```) 안에 생략 없이 출력하십시오. (만약 출력 한도에 걸려 끊길 것 같으면 마지막에 [이어쓰기 필요]를 남기십시오.)'
      : '';
    const finalSystemPrompt = (customSystemInstruction || getDefaultPersonaPrompt(persona)) + fullCodeOverride;

    const isExplicitNewChat = Boolean(body?.isNewChat);
    const isSingleTurn = messages.length <= 1;
    const isNewConversation = isExplicitNewChat || isSingleTurn;

    const apiKeys = collectServerApiKeys();
    if (apiKeys.length === 0) {
      return NextResponse.json(
        { success: false, error: '서버 API 키가 없습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const recentRaw = messages.slice(-MAX_HISTORY_MESSAGES);
    let historyStartIdx = Math.max(0, recentRaw.length - 1);
    let accChars = 0;
    for (let idx = recentRaw.length - 2; idx >= 0; idx--) {
      const txtLen = typeof recentRaw[idx]?.text === 'string' ? recentRaw[idx].text.length : 0;
      if (accChars + txtLen > MAX_HISTORY_TEXT_CHARS && idx < recentRaw.length - 2) {
        break;
      }
      accChars += txtLen;
      historyStartIdx = idx;
    }
    let handoverContextText = '';
    while (historyStartIdx < recentRaw.length - 1 && recentRaw[historyStartIdx]?.role === 'model') {
      const droppedText = typeof recentRaw[historyStartIdx]?.text === 'string' ? recentRaw[historyStartIdx].text : '';
      if (droppedText.includes('업무 인수인계 보고')) {
        handoverContextText = droppedText;
      }
      historyStartIdx++;
    }
    const trimmedMessages = recentRaw.slice(historyStartIdx);
    const lastIndex = trimmedMessages.length - 1;

    const ghToken = readServerEnv(['GITHUB_TOKEN', 'GITHUB_PAT', 'GH_TOKEN', 'GITHUB_PERSONAL_ACCESS_TOKEN']);
    const ghOwner = readServerEnv(['GITHUB_OWNER']) || 'KOTERA8520';
    const rawRepo = readServerEnv(['GITHUB_REPO', 'REPO_NAME', 'GITHUB_REPOSITORY', 'NEXT_PUBLIC_GITHUB_REPO']) || 'studio-v1';
    const ghRepo = rawRepo.includes('/') ? rawRepo.split('/')[1] : rawRepo;
    const ghBranch = readServerEnv(['GITHUB_BRANCH']) || 'main';
    const latestUserMsg = trimmedMessages[lastIndex];
    const autoFetchedGitFiles: { name: string; content: string }[] = [];
    let deepDiveMasterDbContent = '';

    if (isNewConversation && ghToken && ghOwner && ghRepo) {
      const masterCandidates = [
        'DEEPDIVE_MASTER_DB.md',
        'docs/DEEPDIVE_MASTER_DB.md',
        '.deepdive/DEEPDIVE_MASTER_DB.md',
        'data/DEEPDIVE_MASTER_DB.md'
      ];
      for (const masterPath of masterCandidates) {
        const fetchedMaster = await fetchGitHubFile(ghOwner, ghRepo, ghBranch, masterPath, ghToken);
        if (fetchedMaster) {
          deepDiveMasterDbContent = fetchedMaster;
          break;
        }
      }
    }

    if (ghToken && ghOwner && ghRepo && latestUserMsg?.role !== 'model' && typeof latestUserMsg?.text === 'string') {
      const detectedPaths = extractReferencedFilePaths(latestUserMsg.text);
      const attachedNames = new Set(
        (Array.isArray(latestUserMsg?.attachments) ? latestUserMsg.attachments : []).map((a: any) =>
          String(a?.name || '').toLowerCase()
        )
      );
      for (const fp of detectedPaths.slice(0, 4)) {
        const baseName = fp.split('/').pop()?.toLowerCase() || '';
        if (attachedNames.has(baseName) || attachedNames.has(fp.toLowerCase())) continue;
        if (latestUserMsg.text.length > 2000 && latestUserMsg.text.includes('import ')) continue;
        const fetchedContent = await fetchGitHubFile(ghOwner, ghRepo, ghBranch, fp, ghToken);
        if (fetchedContent) {
          autoFetchedGitFiles.push({ name: fp, content: fetchedContent });
        }
      }
    }

    const contents = trimmedMessages.map((m: any, idx: number) => {
      const parts: any[] = [];
      if (idx === 0 && deepDiveMasterDbContent) {
        parts.push({
          text: `[사단법인 한국기술개발협회 딥다이브 마스터 DB]\n아래 데이터는 시스템에 영구 보존된 최우선 의사결정 및 과제 마스터 DB입니다. 모든 응답 시 본 DB의 지침과 사실관계를 최우선 기준으로 준용하십시오.\n\n${deepDiveMasterDbContent}\n`,
        });
      }
      if (idx === 0 && handoverContextText) {
        parts.push({ text: `[이전 대화방 인수인계 맥락]\n${handoverContextText}\n` });
      }
      const rawText = typeof m?.text === 'string' ? m.text.trim() : '';
      if (rawText) {
        parts.push({ text: rawText });
      }

      if (idx === lastIndex && autoFetchedGitFiles.length > 0) {
        for (const gf of autoFetchedGitFiles) {
          const ext = getExt(gf.name) || 'txt';
          parts.push({
            text: `\n[GitHub 실시간 동기화 파일: ${gf.name}]\n\`\`\`${ext}\n${gf.content}\n\`\`\`\n`,
          });
        }
      }

      const rawAttachments = Array.isArray(m?.attachments) ? m.attachments : [];
      if (idx < lastIndex && rawAttachments.length > 0) {
        const names = rawAttachments.map((a: any) => String(a?.name || '첨부파일')).join(', ');
        parts.push({ text: `[이전 턴 첨부파일 참고 기록(중복 전송 생략): ${names}]` });
      }
      const targetAttachments = idx === lastIndex ? rawAttachments : [];

      if (targetAttachments.length > 0) {
        for (const att of targetAttachments) {
          const fileName = String(att?.name || '첨부파일');
          const mime = normalizeMime(att?.mimeType || '');
          const b64 = String(att?.data || '').replace(/\s+/g, '');
          if (!b64) continue;

          if (isTextFile(mime, fileName)) {
            const decoded = decodeBase64Utf8(b64);
            if (decoded !== null) {
              const clipped =
                decoded.length > MAX_TEXT_FILE_CHARS
                  ? `${decoded.slice(0, MAX_TEXT_FILE_CHARS)}\n... [용량 초과 생략]`
                  : decoded;
              const ext = getExt(fileName) || 'txt';
              parts.push({
                text: `\n[첨부 파일: ${fileName}]\n\`\`\`${ext}\n${clipped}\n\`\`\`\n`,
              });
            } else {
              parts.push({ text: `[첨부파일 '${fileName}' 텍스트 변환 실패]` });
            }
            continue;
          }

          if (BINARY_INLINE_MIME_TYPES.has(mime)) {
            if (b64.length > MAX_INLINE_BASE64_CHARS) {
              parts.push({
                text: `[첨부파일 '${fileName}' 용량이 커서 본문 바이너리 전송이 생략되었습니다. 더 작은 파일로 나누어 첨부해 주십시오.]`,
              });
              continue;
            }
            parts.push({
              inline_data: {
                mime_type: mime,
                data: b64,
              },
            });
            continue;
          }

          parts.push({
            text: `[미지원 바이너리 첨부 '${fileName}' (${mime || 'unknown'}): 이미지·PDF·텍스트/코드 파일만 직접 분석 가능합니다.]`,
          });
        }
      }

      return {
        role: m?.role === 'model' ? 'model' : 'user',
        parts: parts.length > 0 ? parts : [{ text: '(내용 없음)' }],
      };
    });

    // [협회장 집무실 Pro 모드] Groq qwen/qwen3.8-27b 무료 초고속 스트리밍 직결
    if (rawMode !== 'ultra') {
      const groqKey = readServerEnv(['GROQ_API_KEY', 'GROQ_KEY']);
      if (!groqKey) {
        return NextResponse.json(
          { success: false, error: 'GROQ_API_KEY 환경변수가 설정되어 있지 않습니다.' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      // [외부 인터넷 실시간 검색 통신 모듈 - Tavily 연동]
      let webSearchResults = '';
      const rawLatestUserText =
        latestUserMsg?.role !== 'model' && typeof latestUserMsg?.text === 'string'
          ? latestUserMsg.text.trim()
          : '';
      let effectiveSearchQuery = shouldSearchNoahTavily(rawLatestUserText) ? rawLatestUserText : '';
      if (!effectiveSearchQuery && rawLatestUserText.length > 0 && rawLatestUserText.length <= 45 && /(올려|다시|해줘|보여|왜|어때|결과)/.test(rawLatestUserText)) {
        const prevUsers = trimmedMessages
          .slice(0, lastIndex)
          .filter((m: any) => m?.role !== 'model' && typeof m?.text === 'string');
        const prevUserText = prevUsers.length > 0 ? prevUsers[prevUsers.length - 1].text.trim() : '';
        if (shouldSearchNoahTavily(prevUserText)) {
          effectiveSearchQuery = prevUserText;
        }
      }
      const urlMatch = rawLatestUserText.length <= 1500 ? rawLatestUserText.match(/https?:\/\/[^\s]+/i) : null;
      const targetExtractUrl = urlMatch ? urlMatch[0].replace(/[),.;'"<>]+$/, '').trim() : '';
      if (targetExtractUrl) effectiveSearchQuery = '';
      const kstToday = getNoahKstDateStr();
      let directTavilyBanner = '';
      if (targetExtractUrl) {
        const extracted = await extractUrlWithTavilySafe(targetExtractUrl);
        if (extracted.ok && extracted.content) {
          directTavilyBanner = `🔗 **실시간 URL 본문 추출 완료** (${targetExtractUrl})\n\n---\n\n`;
          webSearchResults = `\n\n[추출된 웹페이지 본문: ${extracted.title}]\n출처: ${targetExtractUrl}\n내용:\n${extracted.content}\n\n[답변 원칙]\n- 위 본문은 방금 서버가 해당 URL에서 직접 추출한 실제 텍스트입니다. 동적 데이터라 읽을 수 없다고 말하지 말고 위 본문을 근거로 협회장님 지시를 수행하십시오.`;
        } else {
          const encoder = new TextEncoder();
          const errMsg = `⚠️ 해당 URL 본문을 서버에서 직접 읽어오지 못했습니다. (사이트 동적 프레임 또는 크롤러 차단)\n- 대상 URL: ${targetExtractUrl}\n- 진단 코드: ${extracted.reason}\n- 해결 방법: 해당 게시글 본문을 복사해서 붙여넣으시거나 화면 캡처 이미지를 첨부해 주시면 즉시 분석해 드리겠습니다.`;
          const directChunk = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: errMsg }] } }] })}\n\n`;
          return new NextResponse(encoder.encode(directChunk), {
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, no-transform',
              Connection: 'keep-alive',
            },
          });
        }
      } else if (effectiveSearchQuery) {
        const tavilyRes = await searchNoahTavilySafe(effectiveSearchQuery);
        if (tavilyRes.ok && tavilyRes.contextText) {
          const listMd = tavilyRes.results
            .map((r: any, idx: number) => {
              const title = String(r.title || '제목 없음').replace(/[\r\n]+/g, ' ').trim();
              const url = String(r.url || '').trim();
              const pubKst = formatPubDateKst(r.published_date);
              const pub = pubKst ? ` (${pubKst})` : '';
              return `${idx + 1}. [${title}](${url})${pub}`;
            })
            .join('\n');
          directTavilyBanner = `📡 **실시간 Tavily 웹 검색 원문** (\`${tavilyRes.queryUsed}\`)\n${listMd}\n\n---\n\n`;
          webSearchResults = `\n\n${tavilyRes.contextText}\n[실시간 검색 답변 원칙]\n- 오늘 기준 날짜는 ${kstToday}입니다. 2026년은 미래가 아니라 현재입니다.\n- 위 검색 결과 링크 목록은 이미 서버가 화면 상단에 직접 출력했습니다. 절대 '호출하지 않았다'거나 '찾지 못했다'고 사과하지 말고, 위 기사들의 핵심 내용 요약을 간결하게 보고하십시오.\n- 각 기사의 날짜는 반드시 위에 적힌 실제 발행일(KST) 그대로 표기하고, 표(Table) 안에 <br> 태그를 절대 쓰지 마십시오.`;
        } else {
          const encoder = new TextEncoder();
          const errMsg = `⚠️ 실시간 웹 검색에서 확인된 결과를 가져오지 못했습니다.\n- 검색어: ${tavilyRes.queryUsed}\n- 진단 코드: ${tavilyRes.reason}`;
          const directChunk = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: errMsg }] } }] })}\n\n`;
          return new NextResponse(encoder.encode(directChunk), {
            headers: {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, no-transform',
              Connection: 'keep-alive',
            },
          });
        }
      }

      const groqMessages: any[] = [{ role: 'system', content: `[현재 기준 시각 (KST): ${kstToday}]\n${finalSystemPrompt}${webSearchResults}` }];
      if (directTavilyBanner) {
        groqMessages.push({ role: 'user', content: rawLatestUserText || effectiveSearchQuery });
      }
      for (const c of directTavilyBanner ? [] : contents) {
        const role = c.role === 'model' ? 'assistant' : 'user';
        const textParts: string[] = [];
        const imageParts: any[] = [];
        for (const p of c.parts) {
          if (p.text) textParts.push(p.text);
          if (p.inline_data) {
            imageParts.push({
              type: 'image_url',
              image_url: { url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` }
            });
          }
        }
        if (imageParts.length > 0) {
          groqMessages.push({
            role,
            content: [{ type: 'text', text: textParts.join('\n\n') || '(내용 없음)' }, ...imageParts]
          });
        } else {
          groqMessages.push({
            role,
            content: textParts.join('\n\n') || '(내용 없음)'
          });
        }
      }

      const proCandidateModels = ['qwen/qwen3.8-27b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'];
      let groqRes!: Response;
      for (let gIdx = 0; gIdx < proCandidateModels.length; gIdx++) {
        if (gIdx > 0) await sleep(1200);
        groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${groqKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: proCandidateModels[gIdx],
            messages: groqMessages,
            temperature: 0.6,
            stream: true,
          }),
        });
        if (groqRes.ok) break;
        if (![429, 500, 502, 503].includes(groqRes.status)) break;
      }

      if (!groqRes.ok) {
        const errText = await groqRes.text().catch(() => '');
        return NextResponse.json(
          { success: false, error: `Groq 엔진 오류 (HTTP ${groqRes.status})`, detail: errText.slice(0, 1000) },
          { status: groqRes.status, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const encoder = new TextEncoder();
      const decoder = new TextDecoder();
      const groqReader = groqRes.body?.getReader();

      const responseStream = new ReadableStream({
        async start(controller) {
          if (directTavilyBanner) {
            const bannerChunk = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: directTavilyBanner }] } }] })}\n\n`;
            controller.enqueue(encoder.encode(bannerChunk));
          }
          if (!groqReader) {
            controller.close();
            return;
          }
          let buffer = '';
          try {
            while (true) {
              const { done, value } = await groqReader.read();
              if (done) break;
              buffer += decoder.decode(value, { stream: true });
              const lines = buffer.split('\n');
              buffer = lines.pop() || '';
              for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith(':')) continue;
                if (trimmed === 'data: [DONE]') continue;
                if (trimmed.startsWith('data: ')) {
                  try {
                    const json = JSON.parse(trimmed.slice(6));
                    const delta = json.choices?.[0]?.delta?.content;
                    if (delta) {
                      const geminiFormatChunk = `data: ${JSON.stringify({
                        candidates: [{ content: { parts: [{ text: delta }] } }],
                      })}\n\n`;
                      controller.enqueue(encoder.encode(geminiFormatChunk));
                    }
                  } catch {}
                }
              }
            }
          } catch (err) {
            controller.error(err);
          } finally {
            groqReader.releaseLock();
            controller.close();
          }
        },
      });

      const res = new NextResponse(responseStream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-store, no-transform',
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
    }

    const requestPayload = JSON.stringify({
      systemInstruction: { parts: [{ text: finalSystemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 65536,
        topP: 0.95,
      }
    });

    let currentModel = selectedModel;
    let upstreamRes: Response | null = null;
    let lastErrorStatus = 502;
    let lastErrorMessage = '릴레이 통신 오류';
    let lastErrorDetail = '';

    const maxAttempts = Math.max(MAX_TRANSIENT_RETRIES, apiKeys.length - 1) + (currentModel === ULTRA_MODEL ? 1 : 0);

    for (let attempt = 0; attempt <= maxAttempts; attempt++) {
      if (attempt > 0 && currentModel === ULTRA_MODEL) {
        currentModel = PRO_MODEL;
      }

      const streamPath = `v1beta/models/${encodeURIComponent(currentModel)}:streamGenerateContent`;
      const currentTargetUrl = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(streamPath)}&alt=sse`;
      const selectedKey = pickApiKey(apiKeys, attempt);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), currentModel === ULTRA_MODEL ? 25_000 : UPSTREAM_TIMEOUT_MS);

      try {
        const candidateRes = await fetch(currentTargetUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': selectedKey,
          },
          body: requestPayload,
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (candidateRes.ok) {
          upstreamRes = candidateRes;
          break;
        }

        const errText = await candidateRes.text().catch(() => '');
        lastErrorStatus = candidateRes.status;
        lastErrorMessage = `AI 엔진 오류 (HTTP ${candidateRes.status})`;
        lastErrorDetail = errText.slice(0, 1000);

        if (currentModel === ULTRA_MODEL) {
          currentModel = PRO_MODEL;
          await sleep(300);
          continue;
        }

        if (RETRYABLE_HTTP_STATUSES.has(candidateRes.status) && attempt < maxAttempts) {
          await sleep(candidateRes.status === 403 ? 200 : RETRY_BASE_DELAY_MS * (attempt + 1));
          continue;
        }

        return NextResponse.json(
          {
            success: false,
            error: lastErrorMessage,
            detail: lastErrorDetail,
          },
          { status: candidateRes.status, headers: { 'Cache-Control': 'no-store' } }
        );
      } catch (fetchErr: any) {
        clearTimeout(timeoutId);
        const isTimeout = fetchErr?.name === 'AbortError';
        lastErrorStatus = isTimeout ? 504 : 502;
        lastErrorMessage = isTimeout
          ? 'AI 엔진 응답 시간 초과 (타임아웃)'
          : `릴레이 통신 오류: ${fetchErr?.message || '연결 실패'}`;
        lastErrorDetail = '';

        if (currentModel === ULTRA_MODEL) {
          currentModel = PRO_MODEL;
          await sleep(500);
          continue;
        }

        if (!isTimeout && attempt < maxAttempts) {
          await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
          continue;
        }
      }
    }

    if (!upstreamRes) {
      return NextResponse.json(
        {
          success: false,
          error: lastErrorMessage,
          ...(lastErrorDetail ? { detail: lastErrorDetail } : {}),
        },
        { status: lastErrorStatus, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const responseStream = new ReadableStream({
      async start(controller) {
        const reader = upstreamRes!.body?.getReader();
        if (!reader) {
          controller.close();
          return;
        }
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
        'Cache-Control': 'no-cache, no-store, no-transform',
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
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
