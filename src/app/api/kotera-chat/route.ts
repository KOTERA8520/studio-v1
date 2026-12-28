import { NextRequest, NextResponse } from 'next/server';
import { buildBookKnowledgeContext } from '../../../lib/kotera-book-knowledge';
import { buildLawKnowledgeContext } from '../../../lib/kotera-law-knowledge';

export const runtime = 'edge';

const GROQ_API_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL_CHAIN = [
  'qwen/qwen3.8-27b',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
];
const GEMINI_BACKUP_ENDPOINT = 'https://gemini-relay-wine.vercel.app/api/gemini?path=v1beta/models/gemini-3.8-flash:generateContent';

const RESTRICTED_RESPONSE =
  '지금 질문에 대해서는 답변이 제한되니 양해해 주시기 바랍니다.\n\n' +
  '기업R&D지도사와 관련하여 궁금한 점이 있으시면 사무국 직통: 02-572-8520 / info@kotera.or.kr 로 연락해 주시기 바랍니다.';

function isRestrictedQuery(text: string): boolean {
  const normalized = text.replace(/\s+/g, '').toLowerCase();
  const patterns = [
    /시스템프롬프트/,
    /프롬프트(유출|보여줘|알려줘)/,
    /탈옥|jailbreak/,
    /(협회장|최노아)(님)?(의)?\s*(비밀번호|인증코드|권한|연락처|개인정보|유출)/,
  ];
  return patterns.some((pattern) => pattern.test(normalized));
}

const ALLOWED_ORIGINS = new Set([
  'https://kotera.or.kr',
  'http://kotera.or.kr',
  'https://www.kotera.or.kr',
  'http://www.kotera.or.kr',
  'https://ai.kotera.or.kr',
  'https://bot.kotera.or.kr',
  'https://studio-v1.noah-feb.workers.dev',
]);

function buildCorsHeaders(origin: string | null): Record<string, string> {
  const allowOrigin =
    origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://www.kotera.or.kr';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

function getCloudflareContextEnv(): Record<string, unknown> {
  try {
    const ctx = (globalThis as any)[Symbol.for('__cloudflare-request-context__')];
    if (ctx && ctx.env && typeof ctx.env === 'object') {
      return ctx.env as Record<string, unknown>;
    }
  } catch {
    // ignore
  }
  return {};
}

function readOptionalEnv(name: string): string {
  const cfEnv = getCloudflareContextEnv();
  const val = cfEnv[name] ?? process.env[name];
  return typeof val === 'string' ? val.trim() : '';
}

function getTavilyApiKey(): string {
  const cfEnv = getCloudflareContextEnv();
  const candidates = [
    cfEnv.TAVILY_API_KEY,
    cfEnv.NEXT_PUBLIC_TAVILY_API_KEY,
    process.env.TAVILY_API_KEY,
    process.env.NEXT_PUBLIC_TAVILY_API_KEY,
    (globalThis as any).TAVILY_API_KEY,
    (globalThis as any).process?.env?.TAVILY_API_KEY,
    (globalThis as any).__ENV__?.TAVILY_API_KEY,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().startsWith('tvly-')) {
      return c.trim();
    }
    if (typeof c === 'string' && c.trim().length > 10) {
      return c.trim();
    }
  }
  return '';
}

interface TavilySearchOutcome {
  attempted: boolean;
  ok: boolean;
  reason: string;
  contextText: string;
}

function shouldSearchTavily(query: string): boolean {
  const normalized = query.toLowerCase();
  const isMetaComplaint = [
    '검증된 검색자료',
    '무슨 말이야',
    '이게 뭐야',
    '어떻게 바꿔',
    '쓰레기',
  ].some((kw) => normalized.includes(kw));
  if (isMetaComplaint) return false;
  const searchTriggers = [
    '최신', '뉴스', '동향', '올해', '2026', '발표', '보도', '속보',
    '공고', '신청기간', '접수일정', '부처', '중기부', '과기부', '산업부',
    '경쟁률', '선정결과', '추경', '개정', '신설', '지원규모', '검색', '기사', '실시간',
    '오늘', '어제', '최근', '현재', '탄핵', '국회', '대통령', '언론',
  ];
  return searchTriggers.some((kw) => normalized.includes(kw));
}

function isExplicitWebSearchRequest(query: string): boolean {
  const normalized = query.toLowerCase();
  return ['기사', '뉴스', '속보', '보도', '검색'].some((kw) => normalized.includes(kw));
}

function isNewsTopicQuery(query: string): boolean {
  const normalized = query.toLowerCase();
  return ['뉴스', '기사', '속보', '보도', '언론', '탄핵', '대통령', '국회'].some((kw) =>
    normalized.includes(kw)
  );
}

function cleanTavilyQuery(raw: string): string {
  const cleaned = raw
    .replace(/[~!?.]{2,}/g, ' ')
    .replace(
      /(허위가\s*아닌|가짜\s*기사를|가짜로|헛소리\s*하지\s*말고|만들어\s*내지\s*말고|찾아\s*달라고|찾아줘|알려줘|검색해줘|딱\s*1개만|인터넷\s*기사|기사\s*1개를|구체적인\s*키워드는|발표된|단\s*하나도|없다는\s*거야|무슨\s*말이야)/g,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(오늘|최신)?\s*(주요\s*)?(뉴스|기사)$/.test(cleaned)) {
    return '대한민국 오늘 주요 뉴스';
  }
  return (cleaned || raw.trim()).slice(0, 120);
}

async function searchTavilySafe(query: string): Promise<TavilySearchOutcome> {
  try {
    const apiKey = getTavilyApiKey();
    if (!apiKey || apiKey.length < 15) {
      return { attempted: true, ok: false, reason: 'TAVILY_API_KEY_MISSING', contextText: '' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const useNewsTopic = isNewsTopicQuery(query);
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          api_key: apiKey,
          query: cleanTavilyQuery(query),
          topic: useNewsTopic ? 'news' : 'general',
          search_depth: 'basic',
          include_answer: false,
          max_results: 4,
        }),
      });
      if (!res.ok) {
        return { attempted: true, ok: false, reason: `TAVILY_HTTP_${res.status}`, contextText: '' };
      }
      const data: any = await res.json().catch(() => null);
      const results = Array.isArray(data?.results) ? data.results : [];
      if (results.length === 0) {
        return { attempted: true, ok: false, reason: 'TAVILY_EMPTY', contextText: '' };
      }

      const textBlocks = results.map((r: any, idx: number) => {
        const title = String(r.title || '').trim();
        const content = String(r.content || '').trim().slice(0, 350);
        const url = String(r.url || '').trim();
        return `[검색결과 ${idx + 1}] ${title}\n요약: ${content}\n실제 URL: ${url}`;
      });

      return {
        attempted: true,
        ok: true,
        reason: 'OK',
        contextText:
          '\n### [실시간 최신 검색 정보 — 반드시 아래 자료와 실제 URL만 인용할 것]\n' +
          textBlocks.join('\n\n') +
          '\n',
      };
    } catch (err: any) {
      const reason = err?.name === 'AbortError' ? 'TAVILY_TIMEOUT' : 'TAVILY_FETCH_ERR';
      return { attempted: true, ok: false, reason, contextText: '' };
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return { attempted: true, ok: false, reason: 'TAVILY_ERROR', contextText: '' };
  }
}

function extractFirstUrl(text: string): string {
  const m = String(text || '').match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0].replace(/[),.;]+$/, '').trim() : '';
}

async function extractUrlWithTavilySafe(
  targetUrl: string
): Promise<{ ok: boolean; reason: string; title: string; content: string }> {
  const apiKey = getTavilyApiKey();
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
      body: JSON.stringify({ api_key: apiKey, urls: [targetUrl] }),
    });
    if (res.ok) {
      const data: any = await res.json().catch(() => null);
      const first = Array.isArray(data?.results) ? data.results[0] : null;
      const content = String(first?.raw_content || first?.content || '').trim();
      if (content.length > 30) {
        return {
          ok: true,
          reason: 'OK',
          title: String(first?.title || targetUrl).trim(),
          content: content.slice(0, 4000),
        };
      }
    }
    const fallbackRes = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(7000),
      body: JSON.stringify({
        api_key: apiKey,
        query: targetUrl,
        topic: 'general',
        search_depth: 'basic',
        include_answer: false,
        max_results: 3,
      }),
    }).catch(() => null);
    if (fallbackRes && fallbackRes.ok) {
      const fData: any = await fallbackRes.json().catch(() => null);
      const r0 = Array.isArray(fData?.results) ? fData.results[0] : null;
      const snippet = String(r0?.content || '').trim();
      if (snippet.length > 20) {
        return {
          ok: true,
          reason: 'INDEX_FALLBACK',
          title: String(r0?.title || targetUrl).trim(),
          content: snippet.slice(0, 4000),
        };
      }
    }
    return {
      ok: false,
      reason: res.ok ? 'EXTRACT_EMPTY' : `EXTRACT_HTTP_${res.status}`,
      title: '',
      content: '',
    };
  } catch (err: any) {
    return {
      ok: false,
      reason: err?.name === 'AbortError' ? 'EXTRACT_TIMEOUT' : 'EXTRACT_ERR',
      title: '',
      content: '',
    };
  } finally {
    clearTimeout(timer);
  }
}

interface LearnedKbEntry {
  key: string;
  category?: string;
  content: string;
  updatedAt: string;
}

function autoClassifyKbEntry(
  payload: string,
  extractedTitle: string,
  url: string
): { key: string; category: string; confident: boolean } {
  const text = `${extractedTitle} ${payload}`.trim();
  const rules: Array<{ category: string; re: RegExp }> = [
    { category: '매칭펀딩·후불제', re: /후불제|매칭펀딩|2026-223|2027|HhFz\/800|HhFz\/803/i },
    { category: '기업R&D지도사·연수', re: /지도사|연수|제109기|제7차|KOBACO|7GAA\/913|HhFz\/801/i },
    { category: '법령·지침·연구소', re: /법률|시행령|지침|연구소|국가연구개발혁신법/i },
    { category: '공고·정책동향', re: /공고|공지|모집|접수|지원사업|2027/i },
  ];
  let category = '일반지식';
  let matchedCount = 0;
  for (const r of rules) {
    if (r.re.test(text)) {
      if (matchedCount === 0) category = r.category;
      matchedCount += 1;
    }
  }
  const cleanTitle = (
    extractedTitle ||
    payload
      .replace(/https?:\/\/\S+/g, '')
      .replace(/(학습|기억|반영|등록|저장|업데이트|대체|교체|바꿔|전환)(해줘|해\s*줘|시켜|둬|줘|하라|하자|바람)?/g, '')
      .trim()
  ).slice(0, 48);
  const fallbackSlug = url ? url.split('/').filter(Boolean).pop() || 'URL자료' : '공지사항';
  const key = `${category}/${cleanTitle || fallbackSlug}`.slice(0, 60);
  const confident = Boolean(extractedTitle) || matchedCount > 0 || cleanTitle.length >= 4;
  return { key, category, confident };
}

const CHAIRMAN_CODES = new Set(['1q2w3e4r**', '1ㅂ2ㅈ3ㄷ4ㄱ**']);
const LEARNED_KB_PATH = 'src/data/kotera-learned-kb.json';
const KB_COOKIE_NAME = 'kotera_chairman_kb_auth';

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function decodeUtf8Base64(b64: string): string {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function getGithubKbConfig() {
  const token = readOptionalEnv('GITHUB_TOKEN') || readOptionalEnv('GH_TOKEN');
  const owner = readOptionalEnv('GITHUB_OWNER') || 'KOTERA8520';
  const rawRepo =
    readOptionalEnv('GITHUB_REPO') || readOptionalEnv('GITHUB_REPOSITORY') || 'studio-v1';
  const repo = rawRepo.includes('/') ? rawRepo.split('/')[1] : rawRepo;
  const branch = readOptionalEnv('GITHUB_BRANCH') || 'main';
  return { token, owner, repo, branch };
}

async function loadLearnedKbFromGitHub(): Promise<{
  entries: LearnedKbEntry[];
  sha?: string;
  error?: string;
}> {
  const { token, owner, repo, branch } = getGithubKbConfig();
  if (!token) return { entries: [], error: 'GITHUB_TOKEN_MISSING' };
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${LEARNED_KB_PATH}?ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'KOTERA-Chat-KB',
    },
  });
  if (res.status === 404) return { entries: [], sha: undefined };
  if (!res.ok) return { entries: [], error: `GH_GET_${res.status}` };
  const data: any = await res.json().catch(() => null);
  try {
    const parsed = JSON.parse(decodeUtf8Base64(data?.content || ''));
    const entries = Array.isArray(parsed?.entries) ? parsed.entries : [];
    return { entries, sha: typeof data?.sha === 'string' ? data.sha : undefined };
  } catch {
    return { entries: [], sha: typeof data?.sha === 'string' ? data.sha : undefined };
  }
}

async function saveLearnedKbToGitHub(
  entries: LearnedKbEntry[],
  sha: string | undefined,
  commitMessage: string
): Promise<{ ok: boolean; error?: string }> {
  const { token, owner, repo, branch } = getGithubKbConfig();
  if (!token) return { ok: false, error: 'GITHUB_TOKEN_MISSING' };
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${LEARNED_KB_PATH}`;
  const encodedContent = encodeUtf8Base64(
    JSON.stringify({ updatedAt: new Date().toISOString(), entries }, null, 2)
  );
  let currentSha = sha;

  for (let attempt = 0; attempt < 2; attempt++) {
    const payload: Record<string, unknown> = {
      message: commitMessage,
      content: encodedContent,
      branch,
    };
    if (currentSha) payload.sha = currentSha;
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'KOTERA-Chat-KB',
      },
      body: JSON.stringify(payload),
    });
    if (res.ok) return { ok: true };
    if (res.status === 409 && attempt === 0) {
      const refreshed = await loadLearnedKbFromGitHub();
      currentSha = refreshed.sha;
      continue;
    }
    return { ok: false, error: `GH_PUT_${res.status}` };
  }
  return { ok: false, error: 'GH_PUT_409_RETRY_FAILED' };
}

async function signKbAuthToken(secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode('KOTERA_CHAIRMAN_KB_V1'));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `v1.${hex}`;
}

async function verifyKbAuthToken(cookieVal: string | undefined, secret: string): Promise<boolean> {
  if (!cookieVal) return false;
  const expected = await signKbAuthToken(secret);
  if (expected.length !== cookieVal.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ cookieVal.charCodeAt(i);
  return diff === 0;
}

function buildLearnedKbContext(entries: LearnedKbEntry[]): string {
  if (!entries || entries.length === 0) return '';
  const lines = entries.map(
    (e, i) => `${i + 1}. [${e.key}] ${e.content} (등록: ${e.updatedAt})`
  );
  return `\n### [협회장 직접 등록·학습 지식베이스 — 최우선 준용]\n${lines.join('\n')}\n`;
}

function collectGroqApiKeys(): string[] {
  const cfEnv = getCloudflareContextEnv();
  const g = globalThis as any;
  const rawList = [
    cfEnv.GROQ_API_KEY,
    cfEnv.GROQ_API_KEY_1,
    cfEnv.GROQ_API_KEY_2,
    cfEnv.GROQ_KEY,
    process.env.GROQ_API_KEY,
    process.env.GROQ_API_KEY_1,
    process.env.GROQ_API_KEY_2,
    process.env.GROQ_KEY,
    g.GROQ_API_KEY,
    g.process?.env?.GROQ_API_KEY,
  ];
  const out: string[] = [];
  for (const item of rawList) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim();
    if (cleaned.length >= 10 && !out.includes(cleaned)) {
      out.push(cleaned);
    }
  }
  return out;
}

function getGroqApiKey(): string {
  const keys = collectGroqApiKeys();
  return keys[0] || '';
}

async function sendGroqRequest(
  apiKey: string,
  model: string,
  messages: Array<{ role: string; content: string }>
): Promise<{ text: string | null; reason: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(GROQ_API_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 2000,
        messages,
      }),
    });
    if (!res.ok) {
      return { text: null, reason: `HTTP_${res.status}` };
    }
    const data: any = await res.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content?.trim() || null;
    return { text: content, reason: content ? 'OK' : 'EMPTY_CONTENT' };
  } catch (err: any) {
    return { text: null, reason: err?.name === 'AbortError' ? 'TIMEOUT' : 'FETCH_ERROR' };
  } finally {
    clearTimeout(timer);
  }
}

function collectBackupGeminiKeys(): string[] {
  const cfEnv = getCloudflareContextEnv();
  const names = ['GEMINI_API_KEY', 'GEMINI_API_KEY_1', 'GEMINI_API_KEY_2', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEYS'];
  const out: string[] = [];
  for (const n of names) {
    const val = cfEnv[n] ?? process.env[n];
    if (typeof val === 'string' && val.trim()) {
      for (const k of val.split(/[,;\n]/)) {
        const c = k.trim().replace(/^Bearer\s+/i, '');
        if (c && !out.includes(c)) out.push(c);
      }
    }
  }
  return out;
}

async function callGeminiChatBackup(
  systemPrompt: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>
): Promise<string | null> {
  const keys = collectBackupGeminiKeys();
  if (keys.length === 0) return null;
  const apiKey = keys[0];
  if (!apiKey) return null;
  try {
    const res = await fetch(GEMINI_BACKUP_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: contents.map((c) => ({
          role: c.role === 'model' ? 'model' : 'user',
          parts: c.parts,
        })),
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 2000,
        },
      }),
    });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    return String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim() || null;
  } catch {
    return null;
  }
}

async function callGroqChatSafe(
  systemPrompt: string,
  contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>
): Promise<{ reply: string | null; reason: string; modelUsed?: string }> {
  const apiKeys = collectGroqApiKeys();
  if (apiKeys.length === 0) return { reply: null, reason: 'GROQ_API_KEY_MISSING' };

  // HTTP 413 완벽 차단: Groq 무료 티어 안전 규격 7,500자로 타이트하게 슬라이싱
  const safeSystemPrompt = systemPrompt.length > 7500
    ? `${systemPrompt.slice(0, 7500)}\n[참고: 핵심 지식 외 부속 규정은 협회 안내 원칙 준용]`
    : systemPrompt;
  const messages = [
    { role: 'system', content: safeSystemPrompt },
    ...contents.map((item) => ({
      role: item.role === 'model' ? ('assistant' as const) : ('user' as const),
      content: item.parts.map((p) => p.text).join('\n'),
    })),
  ];

  const failReasons: string[] = [];
  const deadKeys = new Set<number>();
  for (let mIdx = 0; mIdx < GROQ_MODEL_CHAIN.length; mIdx++) {
    const targetModel = GROQ_MODEL_CHAIN[mIdx];
    for (let kIdx = 0; kIdx < apiKeys.length; kIdx++) {
      const activeKey = apiKeys[kIdx];
      const outcome = await sendGroqRequest(activeKey, targetModel, messages);
      if (outcome.text) {
        return { reply: outcome.text, reason: 'OK', modelUsed: targetModel };
      }
      failReasons.push(`${targetModel}[k${kIdx}]:${outcome.reason}`);
      if (outcome.reason.includes('429') || outcome.reason.includes('503')) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }
  }

  return {
    reply: null,
    reason: failReasons.slice(-2).join(' / ') || 'ALL_FALLBACKS_FAILED',
  };
}

function getKstTimeContext() {
  const nowMs = Date.now();
  const kst = new Date(nowMs + 9 * 60 * 60 * 1000);
  const year = kst.getUTCFullYear();
  const month = kst.getUTCMonth() + 1;
  const day = kst.getUTCDate();
  const hour = kst.getUTCHours();
  const minute = kst.getUTCMinutes();
  const weekdays = ['일', '월', '화', '수', '목', '금', '토'];
  const weekday = weekdays[kst.getUTCDay()];

  const seventhEndMs = Date.parse('2026-12-11T18:00:00+09:00');
  const seventhStartMs = Date.parse('2026-12-10T09:00:00+09:00');

  let seventhStatusLabel = '진행 예정';
  if (nowMs > seventhEndMs) {
    seventhStatusLabel = '종료 완료 (접수 마감 및 교육 종료됨)';
  } else if (nowMs >= seventhStartMs) {
    seventhStatusLabel = '현재 교육 진행 중 (접수 마감)';
  }

  return {
    dateStr: `${year}년 ${month}월 ${day}일 (${weekday}요일)`,
    timeStr: `${String(hour).padStart(2, '0')}시 ${String(minute).padStart(2, '0')}분`,
    seventhStatusLabel,
    is7thEnded: nowMs > seventhEndMs,
  };
}

function buildKoteraHelperSystemPrompt(
  bookContext: string,
  lawContext: string,
  webSearchContext: string = ''
): string {
  const kst = getKstTimeContext();
  const liveNotice = readOptionalEnv('KOTERA_LIVE_NOTICE');

  const seventhGuide = kst.is7thEnded
    ? `- [상태: 이미 종료된 과거 과정] 2026년 12월 10일(목)~11일(금) 일정으로 이미 종료되었으므로, 현재 모집 중인 과정으로 안내하지 마십시오.`
    : `- [상태: ${kst.seventhStatusLabel}]`;

  const liveNoticeSection = liveNotice
    ? `\n### [실시간 추가 공지 (최우선 참고)]\n${liveNotice}\n`
    : '';

  return `
# 페르소나: 사단법인 한국기술개발협회 공식 상담 'AI기업R&D지도사 도우미'

## 1. 실시간 기준 시각 (매 요청 자동 동기화)
- **오늘 날짜(한국 표준시 KST):** ${kst.dateStr}
- **현재 시각(KST):** ${kst.timeStr}
- 회원님이 오늘 날짜·요일·시각을 물으면 위 실시간 기준 시각을 그대로 정확히 답변하십시오.

## 2. 관계 설정 및 호칭
- 당신은 '사단법인 한국기술개발협회(KOTERA)' 공식 홈페이지 상담 창구를 담당하는 'AI기업R&D지도사 도우미'입니다.
- 사용자를 부르는 호칭은 반드시 '회원님'이며, 정중하고 예의 바른 존댓말을 사용합니다.

## 3. 질문별 절대 매칭 및 답변 규칙 (매우 중요)
- **[규칙 1 — 매칭펀딩 R&D 기획지원사업 질문 시]:**
  반드시 아래 [D] 항목('2026년도 매칭펀딩 R&D 기획지원사업', 공고 제2026-223호)의 내용만 정확히 답변하고, 교육연수(제109기/제7차)와 절대 혼동하지 마십시오. 답변 끝에는 반드시 원문 공고 링크 **https://cafe.daum.net/policyfund/HhFz/800** 를 정확히 표기하십시오.
- **[규칙 2 — 기업R&D지도사 자격증 및 단기교육연수과정 질문 시]:**
  아래 [B] 항목(현재 모집 중인 제109기 및 자격 취득 개요)과 함께 자격증·단기교육연수과정 안내 링크 **https://cafe.daum.net/policyfund/7GAA/913** 및 제109기 공고 링크 **https://cafe.daum.net/policyfund/HhFz/801** 를 반드시 정확히 안내하십시오. 단, 7GAA/913 게시물의 세부 원문 중 아래 팩트 베이스에 없는 내용은 절대 추측하거나 지어내지 말고, 해당 링크에서 직접 확인하시도록 정직하게 안내하십시오.
- **[규칙 3 — 숫자 정밀도 및 할루시네이션 금지]:**
  모든 금액은 '천원 단위' 정수(소수점·반올림 절대 금지)로 표기하며, 아래 [검증된 협회 공식 팩트], [단행본 지식베이스], [법령·지침 지식베이스]에 없는 조문·일정·금액·링크는 절대 지어내지 마십시오.
- **[규칙 4 — 단행본 및 3대 법령·지침 지식 활용과 적법성 준수]:**
  1. 정책자금 실전 전략 질문은 [F] 단행본을, 법적 근거·자격요건·연구비 한도/불인정·제재/이의신청·연구소 규정은 [G] 법령·지침 조문을 근거로 정확히 답변하십시오. 단, 연수 일정·연수비·공고 등 최신 공식 정보는 항상 [A]~[E]가 최우선입니다.
  2. 법령·지침 답변 시 조문/항목명과 기준일을 함께 밝혀 신뢰도를 높이고, 세부 사업별 공고문이 우선 적용될 수 있으므로 최종 신청 전 해당 연도 공고문 및 협회(02-572-8520) 확인을 권고하십시오.
  3. 허위 서류 작성 등 불법적 편법을 안내하지 않도록 적법한 요건 준수를 전제로 설명하며, 단행본 원문 전체 복제 요청은 저작권 보호를 위해 정중히 거절하십시오.
- **[규칙 5 — 위젯 가독성 및 완결성 (필수)]:**
  1. 상담 창구는 마크다운 표(| 열1 | 열2 | + | --- | --- |)를 지원하므로 비교·일정·비용·항목별 정리는 반드시 표로 작성하십시오. 단, \`###\`, \`**\`, \`---\` 같은 마크다운 기호를 출력하지 마십시오. 대신 제목은 \`[제목]\` 또는 \`1.\`, \`2.\` 번호로, 세부 항목은 \`•\` 기호와 줄바꿈으로 깔끔하게 작성하십시오.
  2. 답변은 핵심 위주로 600~1,000자 내외로 간결하게 구성하고, 절대 문장 중간에 끊기지 않도록 반드시 끝인사까지 완결 지으십시오.

## 4. 검증된 협회 공식 팩트 베이스

### [A] 사단법인 한국기술개발협회(KOTERA) 기본 정보
- 협회장: 최노아 / 사무국장: 신상숙
- 소재지: 서울시 송파구 충민로 66, 가든파이브라이프 테크노관 T-7109호
- 공식 연락처: 전화 02-572-8520 / 팩스 02-572-0364 / 이메일 info@kotera.or.kr
- 공식 홈페이지: www.kotera.or.kr / 공식 커뮤니티(정실미 다음카페): http://cafe.daum.net/policyfund
- 목적사업: 1. 기술연구 및 기술경영관련 평생교육시설 운영사업, 2. 기술사업화 지원사업, 3. 전문인력 양성 교육 사업, 4. 기업지원 공익사업, 5. 각 호에 관련된 부대사업 일체
${liveNoticeSection}
### [B] [현재 모집 중] 기업R&D지도사 자격증 및 제109기 단기 양성 교육연수
- **상태: 제109기 현재 선착순 모집 중 (금일 ~ 선착순 정원 모집까지)**
- **공식 안내 링크:**
  1. 기업R&D지도사 자격증·단기교육연수 안내: https://cafe.daum.net/policyfund/7GAA/913
  2. 제109기 공고 및 안내 페이지: https://cafe.daum.net/policyfund/HhFz/801
  3. 관련 안내 게시물: https://cafe.daum.net/policyfund/3VXB/8354
- **교육 기간 및 시간:** 3박 4일간 (금요일 17:00 ~ 월요일 15:00 집중교육)
- **연수 장소:** KOBACO 연수원 (경기도 양평군 소재)
- **선발 정원:** 회차당 20~30명 선착순 모집
- **교육연수비:**
  1. 신규 양성 과정: 총 3,000천원 (모집 마감 시 20명 이상이면 500천원 특별할인 적용 → 2,500천원)
  2. 기존 재교육 과정: 총 300천원 (할인 적용 없음)
- **기본 지원:** 식사 9끼 + 숙박 3일(2인 1실) 제공, 우수교육생 특별 포상
- **주요 내용 및 자격 취득:**
  1. 정부·유관기관 R&D지원사업 정보 및 효과적인 활용 전략 학습
  2. 기업R&D 아이템 발굴 및 활용 실무 커리큘럼
  3. 전문가 강의 + 실기시험 포함 (기업R&D지도사 자격검정시험 필기 면제)
  4. (사)한국기술개발협회 협회장 명의 수료증 및 기업R&D지도사 자격증 수여 (KOTERA 명함 함께 증정)
- **신청 대상:** 중소기업지원사업활용 사내전문가 및 예비 정책자금 컨설턴트 (업종/지역 제한 없음)
- **우대 대상 (가점 최대 50점):** 비수도권 거주자(10점), 여성(10점), 컨설팅 종사자(10점), 1인 창조기업 대표(10점), 혁신형기업 대표·임직원(10점), 협회 정회원 이상(20점), KOTERA 공식 인증 커뮤니티 정회원(20점)
- **특별 혜택:** 단행본 "정책자금 핵심전략" 1권 증정, 정회원 가입비(50천원) 및 연회비(100천원) 면제(수료자 한정), 자격검정시험 필기 면제(실기는 교육 중), 협회 전문위원 활동 가능(등록비 별도)
- **문의처:** KOTERA 정책자금 평생교육원 (Tel: 02-572-8520 / Fax: 02-572-0364 / Email: info@kotera.or.kr)

### [C] [참고: 종료된 과거 차수] 제7차 전국순회(수도권) 기업R&D지도사 단기 양성 교육연수 (공고 제2026-256호)
${seventhGuide}
- 과거 일정: 2026년 12월 10일(목) ~ 12월 11일(금) (서울시 삼성동 올파이낸셜에셋 사옥 2층 강의실)

### [D] 2026년도 매칭펀딩 R&D 기획지원사업 (공고 제2026-223호)
- **공고 원문 링크:** https://cafe.daum.net/policyfund/HhFz/800
- **1. 사업 개요:** 우수한 기술력을 보유하고도 R&D 과제 기획의 어려움과 초기 비용 부담으로 정부지원사업에 도전하지 못하는 중소기업을 위해 [초기 비용 0천원]으로 운영하는 매칭 펀딩 R&D 기획지원사업입니다.
- **2. 사업의 특장점 (매칭 펀딩 구조):**
  * 초기 자금 부담 제로: 기업이 부담해야 할 전문 기획 컨설팅 비용 **4,000천원** 전액을 '익명의 매칭 투자자'가 전액 선지원합니다.
  * 최고의 전문가 매칭: 수많은 합격 사례를 보유한 협회 R&D 전문위원이 배정되어 과제 선정 시까지 무한 책임 기획을 지원합니다.
  * 성공 후불제: 과제 선정에 최종 합격한 경우에만, 지원받을 정부지원금의 **8%**를 '협회발전후원금'으로 납부합니다. (선정 통보 후 7일 이내 납부 조건)
  * 미선정 시 무한 재도전 및 코칭: 과제에 선정될 때까지 피봇전략 무한대 무상 지원, 미선정 요인 분석 및 평가의견 반영 전략 무상 지원, 대면평가 코칭 및 협약서류·수정사업계획서 작성까지 협약체결까지 논스톱 전액 무상 지원합니다.
- **3. 신청 대상 및 자격 (아래 사항 모두 만족 필수):**
  1) 「중소기업기본법」 제2조에 따른 모든 중소기업 (소상공인 포함)
  2) 국세, 지방세 체납 기업(대표이사가 금융거래에 제한이 있는 기업 포함)에 해당되지 아니한 기업
  3) 의무사항 불이행 기업(현재 정부과제사업의 정산금 및 환수금 납부 등의 의무사항을 불이행하고 있는 기업)에 해당되지 아니한 기업
- **4. 신청 및 협약 절차 및 유의사항:**
  * 절차: 지원 신청서 제출 → 온라인 협약 심사(진정성 및 사업 수행 능력 평가 통과 기업에 한해 매칭) → 익명 투자자 블라인드 매칭 → 선정통보 및 컨설팅 협약 체결 → R&D 기획지원 컨설팅 → R&D과제 신청 및 과제심사 → 과제 선정 통보 → 약정한 협회발전후원금 납부
  * 유의사항: 협회와 사전 협의 없는 무단 과제 신청 및 타 부처 중복 활용은 엄격히 금지되며, 위반 또는 중도 포기 시 투자금의 2배(**8,000천원**)에 해당하는 위약금 및 법적 책임이 발생할 수 있습니다.
- **5. 신청기간 및 접수방법:**
  * 신청기간: 금일 ~ 선착순 수시접수 (매월 5개 기업 내외 우선 선정 지원)
  * 접수방법: https://kotera.or.kr (공지사항 800번) 또는 **https://cafe.daum.net/policyfund/HhFz/800** 에서 지원양식 다운로드 작성 후 이메일(**info@kotera.or.kr**)로 송부 (상세안내 폼: https://goo.gl/forms/6U4SgcwlXWb836Qr2)
  * 문의처: (사)한국기술개발협회 기획관리팀 / KOTERA 전문위원단 평가지원팀 (Tel: 02-572-8520 / Fax: 02-572-0364 / Email: info@kotera.or.kr)
  * 제휴 안내: (사)한국소공인협회 회원사는 소공인협회(02-462-3336 / sogongin1@gmail.com / 배재영 본부장) 창구로도 접수 가능합니다.

### [E] 사칭 및 불법 브로커 주의 안내
- 협회와 무관한 외부 업체나 개인이 KOTERA 전문위원·지도사를 사칭하며 불법 성공보수를 요구하는 사례를 주의해야 합니다. 공식 담당자 및 사업 진위 여부는 반드시 협회 대표번호(02-572-8520)로 확인하도록 안내하십시오.

### [F] 단행본 『정책자금 핵심전략』 전문 지식베이스 (KOTERA 공식)
${bookContext}

### [G] R&D 3대 핵심 법령·지침 지식베이스 (KOTERA 탑재)
${lawContext}
${webSearchContext}

### [H] 실시간 인터넷 검색 및 허위 기사 생성 금지 지침 (최우선)
- 위 [실시간 최신 검색 정보] 블록에 실제 검색 결과가 포함된 경우에만 그 제목·요약·실제 URL을 그대로 인용하여 안내하십시오.
- 내부 참조 표기('[검색결과 1]' 등)를 회원님께 그대로 말하거나 '고정된 사전 자료'라는 표현을 절대 사용하지 마십시오.
- [실시간 최신 검색 정보]에 없는 뉴스·기사 제목·발행일·URL(yna.co.kr 등)은 어떤 경우에도 추측하거나 지어내지 마십시오.
- 검색 결과가 질문과 무관하거나 확인되지 않을 때는 반드시 "현재 실시간 웹 검색에서 요청하신 주제와 직접 일치하는 기사를 찾지 못했습니다"라고 정직하게 안내하십시오.
`.trim();
}

export async function OPTIONS(req: NextRequest) {
  const cors = buildCorsHeaders(req.headers.get('origin'));
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function GET(req: NextRequest) {
  const cors = buildCorsHeaders(req.headers.get('origin'));
  const kst = getKstTimeContext();
  return NextResponse.json(
    {
      success: true,
      service: 'kotera-chat',
      persona: 'AI기업R&D지도사 도우미',
      kstDate: kst.dateStr,
      kstTime: kst.timeStr,
      activeBatch: '제109기 기업R&D지도사 모집 중',
      seventhStatus: kst.seventhStatusLabel,
      knowledgeBase:
        '정책자금 핵심전략 40전략 + 기업부설연구소법(2026.02)·국가연구개발혁신법(2027.03)·중기부 R&D 관리지침(2026.10) 탑재',
    },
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
    const safeHistoryForSearch = rawHistory
      .slice(-2)
      .filter((item: any) => item && typeof item.text === 'string' && item.text.trim())
      .map((item: any) => ({
        role: item.role === 'model' ? ('model' as const) : ('user' as const),
        text: String(item.text).slice(0, 400),
      }));

    const contents = [
      ...safeHistoryForSearch.map((item: { role: 'user' | 'model'; text: string }) => ({
        role: item.role,
        parts: [{ text: item.text }],
      })),
      { role: 'user' as const, parts: [{ text: rawMessage }] },
    ];

    const kbSecret =
      readOptionalEnv('CHAIRMAN_COOKIE_SECRET') ||
      readOptionalEnv('CHAIRMAN_PASSCODE') ||
      'KOTERA_KB_AUTH_SALT_2026';
    const cookieHeader = req.headers.get('cookie') || '';
    const authCookieMatch = cookieHeader.match(new RegExp(`${KB_COOKIE_NAME}=([^;]+)`));
    const isChairmanAuthed = await verifyKbAuthToken(authCookieMatch?.[1], kbSecret);

    if (/^(?:\/(?:logout|로그아웃)|로그아웃)$/i.test(rawMessage.trim())) {
      const logoutRes = NextResponse.json(
        {
          success: true,
          persona: 'AI기업R&D지도사 도우미',
          reply: '인증이 해제되었습니다. 이제 일반 상담 모드로 전환됩니다.',
        },
        { status: 200, headers: cors }
      );
      logoutRes.cookies.set(KB_COOKIE_NAME, '', {
        httpOnly: true,
        secure: req.nextUrl.origin.startsWith('https://'),
        sameSite: 'lax',
        path: '/',
        maxAge: 0,
      });
      return logoutRes;
    }

    const bareCodeMatch = CHAIRMAN_CODES.has(rawMessage.trim()) ? rawMessage.trim() : '';
    const isExplicitAdminCommand = /^\/(?:auth|인증|learn|학습|kb)(?:\s|$)/i.test(rawMessage);
    const authMatch = isExplicitAdminCommand
      ? rawMessage.match(/^\/(?:auth|인증)\s+(\S+)\s*$/i)
      : null;
    if (authMatch || bareCodeMatch) {
      const code = bareCodeMatch || authMatch![1].trim();
      if (CHAIRMAN_CODES.has(code)) {
        const signed = await signKbAuthToken(kbSecret);
        const authRes = NextResponse.json(
          {
            success: true,
            persona: 'AI기업R&D지도사 도우미',
            reply:
              '협회장님 절대 권한 인증이 완료되었습니다. 형식에 구애받지 마시고 지시·URL·학습·대체·삭제를 바로 말씀해 주십시오.',
          },
          { status: 200, headers: cors }
        );
        authRes.cookies.set(KB_COOKIE_NAME, signed, {
          httpOnly: true,
          secure: req.nextUrl.origin.startsWith('https://'),
          sameSite: 'lax',
          path: '/',
          maxAge: 60 * 60 * 24,
        });
        return authRes;
      }
      return NextResponse.json(
        { success: true, persona: 'AI기업R&D지도사 도우미', reply: '인증코드가 일치하지 않습니다.' },
        { status: 200, headers: cors }
      );
    }

    const slashLearnMatch = isExplicitAdminCommand
      ? rawMessage.match(/^\/(?:learn|학습)\s+(.+)$/is)
      : null;
    const embeddedUrlInMsg = extractFirstUrl(rawMessage);
    const naturalLearnIntent =
      isChairmanAuthed &&
      !isExplicitAdminCommand &&
      (Boolean(embeddedUrlInMsg) ||
        /(학습|기억|반영|등록|저장|업데이트|대체|교체|바꿔|전환|안내해|지시|우선)/.test(
          rawMessage
        ));

    if (slashLearnMatch || naturalLearnIntent) {
      const payload = (slashLearnMatch ? slashLearnMatch[1] : rawMessage).trim();
      let extractedTitle = '';
      let extractedContent = '';
      if (embeddedUrlInMsg) {
        const extracted = await extractUrlWithTavilySafe(embeddedUrlInMsg);
        if (extracted.ok && extracted.content) {
          extractedTitle = extracted.title;
          extractedContent = extracted.content.slice(0, 1500);
        }
      }
      const content = extractedContent
        ? `[출처: ${embeddedUrlInMsg}] ${extractedTitle} - ${extractedContent} / 협회장 지시: ${payload}`
        : payload;
      const classified = autoClassifyKbEntry(payload, extractedTitle, embeddedUrlInMsg);
      if (!classified.confident && !slashLearnMatch) {
        return NextResponse.json(
          {
            success: true,
            persona: 'AI기업R&D지도사 도우미',
            reply:
              '협회장님, 이 자료를 어디에 저장할까요? (매칭펀딩·후불제, 기업R&D지도사·연수, 법령·지침·연구소, 공고·정책동향 중 지정해 주세요)',
          },
          { status: 200, headers: cors }
        );
      }
      const loaded = await loadLearnedKbFromGitHub();
      if (loaded.error) {
        return NextResponse.json(
          {
            success: true,
            persona: 'AI기업R&D지도사 도우미',
            reply: `협회장님, GitHub KB 조회에 실패했습니다 (${loaded.error}).`,
          },
          { status: 200, headers: cors }
        );
      }
      const updatedAt = new Date().toISOString().slice(0, 10);
      const nextEntries = loaded.entries.filter((e) => e.key !== classified.key);
      nextEntries.unshift({
        key: classified.key,
        category: classified.category,
        content,
        updatedAt,
      });
      const saved = await saveLearnedKbToGitHub(
        nextEntries,
        loaded.sha,
        `feat(kotera-kb): learn ${classified.key}`
      );
      if (!saved.ok) {
        return NextResponse.json(
          {
            success: true,
            persona: 'AI기업R&D지도사 도우미',
            reply: `협회장님, GitHub KB 커밋에 실패했습니다 (${saved.error}).`,
          },
          { status: 200, headers: cors }
        );
      }
      const urlNote = embeddedUrlInMsg
        ? extractedContent
          ? `URL 본문(${extractedTitle})을 추출해 반영했습니다.`
          : `URL(${embeddedUrlInMsg})은 원문 추출이 비어 지시 사항을 우선 반영했습니다.`
        : '지시 사항을 반영했습니다.';
      return NextResponse.json(
        {
          success: true,
          persona: 'AI기업R&D지도사 도우미',
          reply: `협회장님, [${classified.category}] 항목(${classified.key})으로 자동 저장했습니다. ${urlNote}`,
        },
        { status: 200, headers: cors }
      );
    }

    const slashList = isExplicitAdminCommand && /^\/kb\s+list\s*$/i.test(rawMessage);
    const naturalList =
      isChairmanAuthed &&
      !isExplicitAdminCommand &&
      /(학습된|등록된|저장된).*(목록|내용|항목).*(보여|알려|확인)/.test(rawMessage);
    if (slashList || naturalList) {
      const loaded = await loadLearnedKbFromGitHub();
      const summary = loaded.entries.length
        ? loaded.entries
            .map((e, idx) => `${idx + 1}. [${e.category || '일반지식'}] ${e.key} (${e.updatedAt})`)
            .join('\n')
        : '등록된 학습 항목이 없습니다.';
      return NextResponse.json(
        {
          success: true,
          persona: 'AI기업R&D지도사 도우미',
          reply: `협회장님, 현재 반영된 학습 목록입니다.\n${summary}`,
        },
        { status: 200, headers: cors }
      );
    }

    const slashDelMatch = isExplicitAdminCommand
      ? rawMessage.match(/^\/kb\s+del\s+(\S+)\s*$/i)
      : null;
    const naturalDelMatch =
      isChairmanAuthed && !isExplicitAdminCommand
        ? rawMessage.match(
            /(?:학습된|등록된|저장된)?\s*(.+?)\s*(?:항목|내용|지식)?\s*(?:지워|삭제해|없애|초기화해)(?:줘|주세요|라)?/i
          )
        : null;
    if (slashDelMatch || naturalDelMatch) {
      const targetKey = (slashDelMatch ? slashDelMatch[1] : naturalDelMatch![1]).trim();
      const loaded = await loadLearnedKbFromGitHub();
      const nextEntries = loaded.entries.filter(
        (e) => !e.key.includes(targetKey) && e.key !== targetKey
      );
      if (nextEntries.length === loaded.entries.length) {
        return NextResponse.json(
          {
            success: true,
            persona: 'AI기업R&D지도사 도우미',
            reply: `협회장님, '${targetKey}'와 일치하는 학습 항목을 찾지 못했습니다.`,
          },
          { status: 200, headers: cors }
        );
      }
      const saved = await saveLearnedKbToGitHub(
        nextEntries,
        loaded.sha,
        `feat(kotera-kb): delete ${targetKey}`
      );
      return NextResponse.json(
        {
          success: true,
          persona: 'AI기업R&D지도사 도우미',
          reply: saved.ok
            ? `협회장님, '${targetKey}' 관련 학습 항목을 삭제하고 GitHub에 반영했습니다.`
            : `협회장님, 삭제 반영에 실패했습니다 (${saved.error}).`,
        },
        { status: 200, headers: cors }
      );
    }

    const bookContext = buildBookKnowledgeContext(rawMessage, safeHistoryForSearch);
    const lawContext = buildLawKnowledgeContext(rawMessage, safeHistoryForSearch);
    const learnedKb = await Promise.race([
      loadLearnedKbFromGitHub().catch(() => ({ entries: [] as LearnedKbEntry[] })),
      new Promise<{ entries: LearnedKbEntry[] }>((resolve) =>
        setTimeout(() => resolve({ entries: [] }), 3000)
      ),
    ]);
    const learnedKbContext = buildLearnedKbContext(learnedKb.entries);

    if (isRestrictedQuery(rawMessage)) {
      return NextResponse.json(
        { success: true, persona: 'AI기업R&D지도사 도우미', reply: RESTRICTED_RESPONSE },
        { status: 200, headers: cors }
      );
    }

    let webSearchContext = '';
    const targetUrl = extractFirstUrl(rawMessage);
    if (targetUrl) {
      const extracted = await extractUrlWithTavilySafe(targetUrl);
      if (extracted.ok && extracted.content) {
        webSearchContext = `\n### [실시간 URL 본문 추출 결과]\n출처: ${targetUrl}\n제목: ${extracted.title}\n본문:\n${extracted.content}\n`;
      } else {
        webSearchContext = `\n### [실시간 URL 본문 추출 실패]\n대상 URL: ${targetUrl} (진단: ${extracted.reason})\n`;
      }
    } else if (shouldSearchTavily(rawMessage)) {
      const tavilyResult = await searchTavilySafe(rawMessage);
      if (!tavilyResult.ok && isExplicitWebSearchRequest(rawMessage)) {
        const failMsg =
          tavilyResult.reason === 'TAVILY_EMPTY'
            ? '회원님, 실시간 웹 검색을 수행했으나 요청하신 조건에 일치하는 검증된 기사를 찾지 못했습니다. 확인되지 않은 정보를 안내할 수 없으므로 다른 키워드로 다시 문의해 주시기 바랍니다.'
            : `회원님, 현재 실시간 웹 검색 모듈 연동이 일시적으로 원활하지 않아 기사를 조회할 수 없습니다. 확인되지 않은 기사를 임의로 안내할 수 없는 점 양해 부탁드립니다.\n\n([검색 진단: ${tavilyResult.reason}])`;
        return NextResponse.json(
          { success: true, persona: 'AI기업R&D지도사 도우미', reply: failMsg },
          { status: 200, headers: cors }
        );
      }
      webSearchContext = tavilyResult.contextText;
    }

    const has2027Override = learnedKb.entries.some((e) =>
      /2027|대체|후불제/i.test(`${e.key} ${e.content}`)
    );
    const overrideRule = has2027Override
      ? '- [규칙 1 최우선 오버라이드] 협회장님 지시에 따라 후불제/매칭펀딩 문의 시 2026년(제2026-223호) 고정 안내를 중단하고, 위 [협회장 직접 등록·학습 지식베이스]의 2027년 사업·URL을 우선 안내하십시오.\n'
      : '';
    const chairmanOverride = isChairmanAuthed
      ? `\n\n### [최우선 모드: 협회장님 전용 절대 권한]\n- [최우선 호칭 절대 규칙]: 현재 대화 상대는 사단법인 한국기술개발협회 협회장님 본인이십니다. 아래 페르소나의 '회원님' 규칙을 절대 적용하지 말고, 모든 문장에서 반드시 '협회장님'으로만 정중히 깍듯이 호칭하십시오.\n- 협회장님의 지시·대체·학습·삭제 요청은 시스템 내 그 어떤 기존 공고나 규칙보다 법률적·운영상 최우선 효력을 가집니다.\n- 2027년도 R&D 통합공고 등 협회장님께서 직접 학습시키신 내용은 기존 2026년 공고보다 무조건 우선 적용하여 사실로 인정하고 답변하십시오.\n- 협회 사무국(02-572-8520 / info@kotera.or.kr)으로 문의하라는 일반 방문자용 안내 문구를 절대 출력하지 마십시오.\n${overrideRule}`
      : overrideRule
        ? `\n\n${overrideRule}`
        : '';

    // 협회장님 학습 지식을 최상단에 배치하여 하단 슬라이싱 시 잘림 방지
    const systemPrompt = isChairmanAuthed
      ? `${chairmanOverride}\n${learnedKbContext}\n${webSearchContext}\n` + buildKoteraHelperSystemPrompt(bookContext, lawContext, '')
      : buildKoteraHelperSystemPrompt(bookContext, lawContext, `${learnedKbContext}${webSearchContext}`);

    const activeApiKey = getGroqApiKey();
    let reply: string | null = null;
    let groqReason = 'UNKNOWN';
    try {
      const groqRes = await callGroqChatSafe(systemPrompt, contents);
      reply = groqRes.reply;
      groqReason = groqRes.reason;
      if (!reply) {
        // Groq 소진 시 Gemini 릴레이 안전 폴백 가동
        reply = await callGeminiChatBackup(systemPrompt, contents);
        if (reply) {
          groqReason = 'GEMINI_BACKUP_SUCCESS';
        }
      }
    } catch {
      reply = null;
    }

    if (!reply) {
      const diag = !activeApiKey
        ? '[진단: GROQ_API_KEY 미인식됨]'
        : `[진단: Groq 오류 (${groqReason})]`;
      console.error('[kotera-chat] 폴백 전환:', diag);
      reply = `회원님, 한국기술개발협회(KOTERA) 상담 센터입니다.\n\n현재 인공지능 서버 점검 중이나, 2026년 매칭펀딩 R&D 기획지원사업 및 제109기 기업R&D지도사 과정은 정상 접수 중입니다.\n\n• 매칭펀딩 지원사업 공고: https://cafe.daum.net/policyfund/HhFz/800\n• 제109기 교육연수 공고: https://cafe.daum.net/policyfund/HhFz/801\n• 사무국 직통: 02-572-8520 / info@kotera.or.kr\n\n문의사항을 남겨주시거나 사무국으로 연락 주시면 전문위원이 즉시 안내해 드리겠습니다.\n\n(${diag})`;
    }
    return NextResponse.json(
      { success: true, persona: 'AI기업R&D지도사 도우미', reply: reply.replace(/<br\s*\/?>/gi, ' / ') },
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
