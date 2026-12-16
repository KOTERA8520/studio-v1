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
const MAX_HISTORY_MESSAGES = 16;
const MAX_HISTORY_TEXT_CHARS = 45_000;

const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 502, 503]);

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

function cleanToken(raw: unknown): string {
  if (!raw) return '';
  let text = String(raw).trim();
  text = text.replace(/^(?:Bearer\s+|(?:GEMINI|GOOGLE)[A-Z0-9_]*\s*=\s*)/i, '');
  return text.replace(/[\r\n\t\s"'`]/g, '').trim();
}

async function fetchGitHubFile(filePath: string, token: string, repo: string): Promise<string | null> {
  try {
    if (!token || !repo || !filePath) return null;
    const cleanPath = filePath.replace(/^\/+/, '');
    const url = `https://api.github.com/repos/${repo}/contents/${cleanPath}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github.v3+json',
        'User-Agent': 'KOTERA-Chairman-Assistant',
      },
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    if (data && data.encoding === 'base64' && typeof data.content === 'string') {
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
  // kotera8520 중심 Tier 1 선불 계정 우선 호출 및 연동 계정 순차 백업
  const names = [
    'GEMINI_API_KEY',
    'GEMINI_API_KEY_1',
    'GEMINI_API_KEY_2',
    'GEMINI_API_KEY_3',
    'GEMINI_API_KEY',
    'GEMINI_API_KEY_2',
    'GEMINI_API_KEY_3',
    'GEMINI_API_KEY_4',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINI_API_KEYS',
    'GEMINI_API_KEY_1',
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
  // kotera8520(1순위) 우선 확정 호출 후 순차 백업
  return apiKeys[attempt % apiKeys.length];
}

function oldPickApiKey(apiKeys: string[], attempt: number): string {
  if (apiKeys.length === 0) return '';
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
- 핵심 개발 업무 원칙:
  1. 코드 수정 지시 시 전체 코드를 길게 나열하지 말고, 사령부 배포 시스템의 '🔧 부분 패치 (JSON)' 규격으로만 출력하십시오.
  2. 패치 출력 양식: 대상 파일 경로, 커밋 메시지를 명시하고 반드시 [{"search": "기존코드", "replace": "변경코드"}] JSON 블록만 현출할 것.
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
    const mode = String(body?.mode || 'pro').trim().toLowerCase() === 'ultra' ? 'ultra' : 'pro';
    const selectedModel = mode === 'pro' ? PRO_MODEL : ULTRA_MODEL;
    const customSystemInstruction = String(body?.customSystemInstruction || '').trim();
    const finalSystemPrompt = customSystemInstruction || getDefaultPersonaPrompt(persona);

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
    while (historyStartIdx < recentRaw.length - 1 && recentRaw[historyStartIdx]?.role === 'model') {
      historyStartIdx++;
    }
    const trimmedMessages = recentRaw.slice(historyStartIdx);
    const lastIndex = trimmedMessages.length - 1;

    const ghToken = readServerEnv(['GITHUB_TOKEN', 'GITHUB_PAT', 'GH_TOKEN', 'GITHUB_PERSONAL_ACCESS_TOKEN']);
    const ghRepo = readServerEnv(['GITHUB_REPO', 'REPO_NAME', 'GITHUB_REPOSITORY', 'NEXT_PUBLIC_GITHUB_REPO']) || 'KOTERA8520/studio-v1';
    const latestUserMsg = trimmedMessages[lastIndex];
    const autoFetchedGitFiles: { name: string; content: string }[] = [];

    if (ghToken && ghRepo && latestUserMsg?.role !== 'model' && typeof latestUserMsg?.text === 'string') {
      const detectedPaths = extractReferencedFilePaths(latestUserMsg.text);
      for (const fp of detectedPaths.slice(0, 3)) {
        const fetchedContent = await fetchGitHubFile(fp, ghToken, ghRepo);
        if (fetchedContent) {
          autoFetchedGitFiles.push({ name: fp, content: fetchedContent });
        }
      }
    }

    // 전체 대화에서 업로드된 최신 첨부파일들을 수집 (모드 전환이나 추가 질문 시에도 파일 기억 보장)
    const latestSessionAttachments: any[] = [];
    const seenAttNames = new Set<string>();
    for (let i = trimmedMessages.length - 1; i >= 0; i--) {
      const atts = trimmedMessages[i]?.attachments;
      if (Array.isArray(atts)) {
        for (const a of atts) {
          const name = String(a?.name || '첨부파일');
          if (!seenAttNames.has(name) && a?.data) {
            seenAttNames.add(name);
            latestSessionAttachments.push(a);
          }
        }
      }
    }

    const contents = trimmedMessages.map((m: any, idx: number) => {
      const parts: any[] = [];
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

      // 메시지 자체 첨부파일이 있거나, 마지막 질문인데 첨부파일이 없더라도 직전 업로드된 파일들을 최신 턴에 연결
      const targetAttachments =
        Array.isArray(m?.attachments) && m.attachments.length > 0
          ? m.attachments
          : (idx === lastIndex && latestSessionAttachments.length > 0 ? latestSessionAttachments : []);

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

    const streamPath = `v1beta/models/${encodeURIComponent(selectedModel)}:streamGenerateContent`;
    const targetUrl = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(streamPath)}&alt=sse`;
    const requestPayload = JSON.stringify({
      systemInstruction: { parts: [{ text: finalSystemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 8192,
        topP: 0.95,
      },
    });

    let currentModel = selectedModel;
    let upstreamRes: Response | null = null;
    let lastErrorStatus = 502;
    let lastErrorMessage = '릴레이 통신 오류';
    let lastErrorDetail = '';

    const maxAttempts = MAX_TRANSIENT_RETRIES + (selectedModel === ULTRA_MODEL ? 1 : 0);

    for (let attempt = 0; attempt <= maxAttempts; attempt++) {
      if (attempt > 0 && currentModel === ULTRA_MODEL) {
        currentModel = PRO_MODEL;
      }

      const streamPath = `v1beta/models/${encodeURIComponent(currentModel)}:streamGenerateContent`;
      const currentTargetUrl = `${GEMINI_RELAY_ENDPOINT}?path=${encodeURIComponent(streamPath)}&alt=sse`;
      const selectedKey = pickApiKey(apiKeys, attempt);
      const controller = new AbortController();
      // 울트라는 엣지 타임아웃(25초)에 걸려 죽기 전 18초 내에 응답 없으면 즉시 Pro로 우회
      const timeoutId = setTimeout(() => controller.abort(), currentModel === ULTRA_MODEL ? 18_000 : // 18_000 : UPSTREAM_TIMEOUT_MS);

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
          await sleep(RETRY_BASE_DELAY_MS * (attempt + 1));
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
