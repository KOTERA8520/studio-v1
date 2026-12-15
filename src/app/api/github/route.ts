import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

interface PatchItem {
  search: string;
  replace: string;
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

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

function sanitizeRepoPath(rawPath: unknown): string {
  const clean = String(rawPath || '').trim().replace(/^\/+/, '');
  if (!clean) throw new Error('대상 파일 경로를 입력해 주세요.');
  if (
    clean.includes('..') ||
    clean.includes('\\') ||
    clean.includes('//') ||
    clean.startsWith('.git') ||
    clean.includes('.env') ||
    !/^[a-zA-Z0-9._\-/]+$/.test(clean)
  ) {
    throw new Error('허용되지 않는 파일 경로 형식입니다.');
  }
  return clean;
}

function encodeRepoPath(path: string): string {
  return path.split('/').map((seg) => encodeURIComponent(seg)).join('/');
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function applyJsonPatches(original: string, patches: PatchItem[]): { updated: string; details: string[] } {
  if (!Array.isArray(patches) || patches.length === 0) {
    throw new Error('적용할 패치 항목이 비어 있습니다.');
  }

  let current = original;
  const details: string[] = [];

  for (let i = 0; i < patches.length; i++) {
    const rawSearch = String(patches[i]?.search || '');
    const rawReplace = String(patches[i]?.replace ?? '');
    if (!rawSearch) {
      throw new Error(`패치 #${i + 1}: search(찾을 원본 코드)가 비어 있습니다.`);
    }

    let targetContent = current;
    let searchStr = rawSearch;
    let replaceStr = rawReplace;
    let firstIdx = targetContent.indexOf(searchStr);

    if (firstIdx === -1) {
      const normalizedContent = current.replace(/\r\n/g, '\n');
      const normalizedSearch = rawSearch.replace(/\r\n/g, '\n');
      const normIdx = normalizedContent.indexOf(normalizedSearch);
      if (normIdx !== -1) {
        targetContent = normalizedContent;
        searchStr = normalizedSearch;
        replaceStr = rawReplace.replace(/\r\n/g, '\n');
        firstIdx = normIdx;
      }
    }

    if (firstIdx === -1) {
      throw new Error(`패치 #${i + 1}: 파일에서 대상 코드(search)를 찾을 수 없습니다.`);
    }

    const lastIdx = targetContent.lastIndexOf(searchStr);
    if (firstIdx !== lastIdx) {
      throw new Error(
        `패치 #${i + 1}: 동일한 코드가 파일 내 여러 곳에 존재합니다. 앞뒤 줄을 포함해 더 구체적으로 지정해 주세요.`
      );
    }

    current =
      targetContent.slice(0, firstIdx) +
      replaceStr +
      targetContent.slice(firstIdx + searchStr.length);

    details.push(
      `패치 #${i + 1} 매칭 완료 (${countLines(searchStr)}줄 → ${countLines(replaceStr)}줄)`
    );
  }

  return { updated: current, details };
}

async function fetchGithubFile(
  owner: string,
  repo: string,
  branch: string,
  path: string,
  token: string
): Promise<{ exists: boolean; content: string; sha: string }> {
  const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/contents/${encodeRepoPath(path)}?ref=${encodeURIComponent(branch)}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'KOTERA-Noah-Command',
    },
  });

  if (res.status === 404) {
    return { exists: false, content: '', sha: '' };
  }

  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      `GitHub 파일 조회 오류 (HTTP ${res.status}): ${json?.message || '권한 또는 저장소 설정을 확인해 주세요.'}`
    );
  }

  if (Array.isArray(json) || json?.type !== 'file' || typeof json?.content !== 'string') {
    throw new Error('대상 경로가 단일 파일이 아닙니다.');
  }

  return {
    exists: true,
    content: decodeBase64Utf8(json.content),
    sha: String(json.sha || ''),
  };
}

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    const signingSecret = getSigningSecret();
    const chairmanCookie = cookieStore.get('nstudio_chairman_auth')?.value;
    let isAuthorized = await verifyChairmanToken(chairmanCookie, signingSecret);

    const body: any = await req.json().catch(() => ({}));
    const passcode = String(body?.passcode || '').trim();
    const envPasscode = readServerEnv(['CHAIRMAN_PASSCODE']);

    if (
      !isAuthorized &&
      (passcode === '1q2w3e4r**' ||
        passcode === '1ㅂ2ㅈ3ㄷ4ㄱ**' ||
        (envPasscode && passcode === envPasscode))
    ) {
      isAuthorized = true;
    }

    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: '협회장님 전용 인증이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const token = readServerEnv(['GITHUB_TOKEN']);
    if (!token) {
      return NextResponse.json(
        { success: false, error: '서버에 GITHUB_TOKEN 환경변수가 설정되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const owner = readServerEnv(['GITHUB_OWNER']) || 'KOTERA8520';
    const repo = readServerEnv(['GITHUB_REPO']) || 'studio-v1';
    const branch = readServerEnv(['GITHUB_BRANCH']) || 'main';

    const action = String(body?.action || '').trim().toUpperCase();
    const cleanPath = sanitizeRepoPath(body?.path);

    if (action === 'READ') {
      const file = await fetchGithubFile(owner, repo, branch, cleanPath, token);
      if (!file.exists) {
        return NextResponse.json(
          { success: false, error: `GitHub(${branch})에서 '${cleanPath}' 파일을 찾을 수 없습니다.` },
          { status: 404, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return NextResponse.json(
        {
          success: true,
          path: cleanPath,
          lineCount: countLines(file.content),
          content: file.content,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (action === 'PREVIEW_PATCH' || action === 'COMMIT_PATCH') {
      const mode = String(body?.mode || 'PATCH').toUpperCase() === 'FULL' ? 'FULL' : 'PATCH';
      const file = await fetchGithubFile(owner, repo, branch, cleanPath, token);

      if (mode === 'PATCH' && !file.exists) {
        return NextResponse.json(
          { success: false, error: `부분 패치 대상 파일('${cleanPath}')이 존재하지 않습니다.` },
          { status: 404, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      let nextContent = '';
      let patchDetails: string[] = [];

      if (mode === 'PATCH') {
        const result = applyJsonPatches(file.content, body?.patches || []);
        nextContent = result.updated;
        patchDetails = result.details;
      } else {
        nextContent = String(body?.fullContent ?? '');
        if (!nextContent.trim()) {
          throw new Error('덮어쓸 전체 코드가 비어 있습니다.');
        }
        patchDetails = [
          file.exists
            ? `전체 파일 덮어쓰기 (${countLines(file.content)}줄 → ${countLines(nextContent)}줄)`
            : `신규 파일 생성 (${countLines(nextContent)}줄)`,
        ];
      }

      const changed = !file.exists || file.content !== nextContent;
      const oldLineCount = file.exists ? countLines(file.content) : 0;
      const newLineCount = countLines(nextContent);

      if (action === 'PREVIEW_PATCH') {
        return NextResponse.json(
          {
            success: true,
            oldLineCount,
            newLineCount,
            patchDetails,
            changed,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }

      if (!changed) {
        return NextResponse.json(
          { success: false, error: '기존 파일과 변경된 내용이 없어 커밋할 수 없습니다.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const commitMessage =
        String(body?.commitMessage || '').trim() || `[Noah] Patch ${cleanPath}`;

      const putUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
        repo
      )}/contents/${encodeRepoPath(cleanPath)}`;

      const putRes = await fetch(putUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'KOTERA-Noah-Command',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: commitMessage,
          content: encodeBase64Utf8(nextContent),
          branch,
          ...(file.exists && file.sha ? { sha: file.sha } : {}),
        }),
      });

      const putJson: any = await putRes.json().catch(() => ({}));
      if (!putRes.ok) {
        throw new Error(
          `GitHub 커밋 실패 (HTTP ${putRes.status}): ${putJson?.message || '토큰 쓰기 권한(Contents: Read and write)을 확인해 주세요.'}`
        );
      }

      return NextResponse.json(
        {
          success: true,
          path: cleanPath,
          commitSha: String(putJson?.commit?.sha || ''),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      { success: false, error: `지원하지 않는 action입니다: ${action}` },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'GitHub 자동 패치 처리 중 오류' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
