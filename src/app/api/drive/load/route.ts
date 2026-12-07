import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

const rootFolderCache = new Map<string, string>();
const projectFolderCache = new Map<string, string>();

function readEnv(req: NextRequest, keys: string[]): string | undefined {
  for (const key of keys) {
    if (typeof process !== 'undefined' && process.env && process.env[key]) {
      const val = String(process.env[key]).trim();
      if (val) return val;
    }

    const g = globalThis as any;
    for (const candidate of [
      g?.[key],
      g?.__env__?.[key],
      g?.process?.env?.[key],
    ]) {
      if (candidate !== undefined && candidate !== null && String(candidate).trim()) {
        return String(candidate).trim();
      }
    }

    const reqAny = req as any;
    for (const sym of Object.getOwnPropertySymbols(reqAny)) {
      const val = reqAny[sym];
      if (val && typeof val === 'object') {
        const bound = val.env?.[key] ?? val[key];
        if (bound !== undefined && bound !== null && String(bound).trim()) {
          return String(bound).trim();
        }
      }
    }
  }
  return undefined;
}

function getAccessToken(req: NextRequest): string | undefined {
  const authHeader = req.headers.get('authorization');
  if (authHeader?.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const cookieToken =
    req.cookies.get('nstudio_gdrive_access')?.value ||
    req.cookies.get('gdrive_access_token')?.value ||
    req.cookies.get('google_drive_token')?.value ||
    req.cookies.get('drive_access_token')?.value;
  if (cookieToken && cookieToken.trim()) {
    return cookieToken.trim();
  }

  return undefined;
}

async function refreshAccessTokenIfNeeded(
  req: NextRequest,
  currentToken?: string
): Promise<{ accessToken?: string; refreshedToken?: string }> {
  if (currentToken) {
    return { accessToken: currentToken };
  }

  const refreshToken =
    req.cookies.get('nstudio_gdrive_refresh')?.value ||
    req.cookies.get('gdrive_refresh_token')?.value ||
    req.cookies.get('google_drive_refresh_token')?.value ||
    req.cookies.get('drive_refresh_token')?.value;

  const clientId = readEnv(req, ['GOOGLE_CLIENT_ID', 'GDRIVE_CLIENT_ID']);
  const clientSecret = readEnv(req, [
    'GDRIVE_CLIENT_SECRET',
    'GOOGLE_CLIENT_SECRET',
  ]);

  if (!refreshToken || !clientId || !clientSecret) {
    return {};
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!res.ok) return {};
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) return {};
  return { accessToken: data.access_token, refreshedToken: data.access_token };
}

function sanitizeKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findExistingRootFolder(
  accessToken: string,
  cacheKey: string,
  knownId?: string
): Promise<string | undefined> {
  if (knownId && knownId.trim()) {
    const cleanId = knownId.trim();
    rootFolderCache.set(cacheKey, cleanId);
    return cleanId;
  }

  const cached = rootFolderCache.get(cacheKey);
  if (cached) return cached;

  const propQuery = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='app' and value='n-studio-root' } and trashed = false`
  );
  const propRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${propQuery}&fields=files(id,name)&spaces=drive`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (propRes.ok) {
    const propJson = (await propRes.json()) as { files?: Array<{ id: string }> };
    const foundId = propJson.files?.[0]?.id;
    if (foundId) {
      rootFolderCache.set(cacheKey, foundId);
      return foundId;
    }
  }

  const nameQuery = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.folder' and name = 'N_Studio' and 'root' in parents and trashed = false`
  );
  const nameRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${nameQuery}&fields=files(id,name)&spaces=drive`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (nameRes.ok) {
    const nameJson = (await nameRes.json()) as { files?: Array<{ id: string }> };
    const foundId = nameJson.files?.[0]?.id;
    if (foundId) {
      rootFolderCache.set(cacheKey, foundId);
      return foundId;
    }
  }

  return undefined;
}

async function findExistingProjectFolder(
  accessToken: string,
  projectKey: string,
  cacheKey: string,
  knownId?: string,
  rootFolderId?: string
): Promise<string | undefined> {
  if (knownId && knownId.trim()) {
    const cleanId = knownId.trim();
    projectFolderCache.set(cacheKey, cleanId);
    return cleanId;
  }

  const cached = projectFolderCache.get(cacheKey);
  if (cached) return cached;

  const propQuery = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.folder' and appProperties has { key='projectKey' and value='${escapeDriveQuery(projectKey)}' } and trashed = false`
  );
  const propRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${propQuery}&fields=files(id,name)&spaces=drive`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (propRes.ok) {
    const propJson = (await propRes.json()) as { files?: Array<{ id: string }> };
    const foundId = propJson.files?.[0]?.id;
    if (foundId) {
      projectFolderCache.set(cacheKey, foundId);
      return foundId;
    }
  }

  if (rootFolderId) {
    const prefixQuery = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and '${escapeDriveQuery(rootFolderId)}' in parents and name contains '${escapeDriveQuery(projectKey)}' and trashed = false`
    );
    const prefixRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${prefixQuery}&fields=files(id,name)&spaces=drive`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (prefixRes.ok) {
      const prefixJson = (await prefixRes.json()) as { files?: Array<{ id: string }> };
      const foundId = prefixJson.files?.[0]?.id;
      if (foundId) {
        projectFolderCache.set(cacheKey, foundId);
        return foundId;
      }
    }
  }

  return undefined;
}

export async function GET(req: NextRequest) {
  try {
    const rawProjectKey = String(
      req.nextUrl.searchParams.get('projectKey') || ''
    ).trim();

    if (!rawProjectKey) {
      return NextResponse.json(
        { success: false, error: 'projectKey가 필요합니다.' },
        { status: 400 }
      );
    }

    const safeKey = sanitizeKey(rawProjectKey);
    const fileName = `studio_v1_project_${safeKey}.json`;
    const knownRootId = req.nextUrl.searchParams.get('rootFolderId')?.trim();
    const knownProjectId = req.nextUrl.searchParams.get('projectFolderId')?.trim();

    const initialToken =
      req.nextUrl.searchParams.get('accessToken')?.trim() || getAccessToken(req);
    const { accessToken, refreshedToken } = await refreshAccessTokenIfNeeded(
      req,
      initialToken
    );

    if (!accessToken) {
      return NextResponse.json(
        {
          success: false,
          needAuth: true,
          error: '구글 드라이브 인증 토큰이 없습니다. 다시 연결해 주세요.',
        },
        { status: 401 }
      );
    }

    const tokenScope = accessToken.slice(0, 14);
    const rootFolderId = await findExistingRootFolder(
      accessToken,
      `root:${tokenScope}`,
      knownRootId
    );
    const projectFolderId = await findExistingProjectFolder(
      accessToken,
      rawProjectKey,
      `proj:${tokenScope}:${rawProjectKey}`,
      knownProjectId,
      rootFolderId
    );

    // 1. 프로젝트 폴더 내부 우선 조회, 없으면 전체 드라이브 내 동일 파일명 폴백 조회
    const folderClause = projectFolderId
      ? ` and '${escapeDriveQuery(projectFolderId)}' in parents`
      : '';
    const q = encodeURIComponent(
      `name = '${escapeDriveQuery(fileName)}'${folderClause} and trashed = false`
    );
    let searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime,parents)&orderBy=modifiedTime desc&spaces=drive`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!searchRes.ok) {
      const errText = await searchRes.text();
      return NextResponse.json(
        { success: false, error: `드라이브 조회 실패: ${errText}` },
        { status: searchRes.status }
      );
    }

    let searchJson = (await searchRes.json()) as {
      files?: Array<{ id: string; name: string; modifiedTime?: string; parents?: string[] }>;
    };
    let file = searchJson.files?.[0];

    if (!file?.id && projectFolderId) {
      const fallbackQ = encodeURIComponent(
        `name = '${escapeDriveQuery(fileName)}' and trashed = false`
      );
      searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${fallbackQ}&fields=files(id,name,modifiedTime,parents)&orderBy=modifiedTime desc&spaces=drive`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (searchRes.ok) {
        searchJson = (await searchRes.json()) as {
          files?: Array<{ id: string; name: string; modifiedTime?: string; parents?: string[] }>;
        };
        file = searchJson.files?.[0];
      }
    }

    if (!file?.id) {
      return NextResponse.json(
        {
          success: false,
          error: `해당 프로젝트키(${rawProjectKey})로 저장된 구글 드라이브 파일이 없습니다.`,
        },
        { status: 404 }
      );
    }

    const contentRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${file.id}?alt=media`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!contentRes.ok) {
      const errText = await contentRes.text();
      return NextResponse.json(
        { success: false, error: `파일 내용 읽기 실패: ${errText}` },
        { status: contentRes.status }
      );
    }

    const parsed = (await contentRes.json()) as {
      projectKey?: string;
      rootFolderId?: string;
      projectFolderId?: string;
      updatedAt?: string;
      bundle?: Record<string, unknown>;
    };

    const bundle =
      parsed.bundle && typeof parsed.bundle === 'object'
        ? parsed.bundle
        : (parsed as Record<string, unknown>);

    const resolvedRootId = rootFolderId || parsed.rootFolderId || null;
    const resolvedProjectId =
      projectFolderId || parsed.projectFolderId || file.parents?.[0] || null;

    const response = NextResponse.json({
      success: true,
      projectKey: rawProjectKey,
      rootFolderId: resolvedRootId,
      projectFolderId: resolvedProjectId,
      fileId: file.id,
      fileName: file.name,
      updatedAt: parsed.updatedAt || file.modifiedTime || null,
      bundle,
      data: bundle,
    });

    if (refreshedToken) {
      response.cookies.set('nstudio_gdrive_access', refreshedToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        path: '/',
      });
    }

    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : '알 수 없는 오류';
    return NextResponse.json(
      { success: false, error: `일괄 불러오기 중 오류: ${message}` },
      { status: 500 }
    );
  }
}
