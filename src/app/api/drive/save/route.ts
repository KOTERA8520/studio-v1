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
    'GOOGLE_CLIENT_SECRET',
    'GDRIVE_CLIENT_SECRET',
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

function sanitizeFolderName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function buildProjectFolderName(projectKey: string, bundle: Record<string, unknown>): string {
  const candidates = [
    bundle?.selectedSeriesTitle,
    bundle?.seriesTitle,
    bundle?.title,
    bundle?.projectTitle,
    bundle?.novelTitle,
    bundle?.workTitle,
  ];
  const rawTitle = candidates.find(
    (v) => typeof v === 'string' && v.trim().length > 0
  ) as string | undefined;

  if (!rawTitle) return projectKey;
  const cleanTitle = sanitizeFolderName(rawTitle);
  return cleanTitle ? `${projectKey}_${cleanTitle}` : projectKey;
}

async function ensureFolder(
  accessToken: string,
  opts: {
    name: string;
    parentId?: string;
    appPropFilter?: string;
    appProperties?: Record<string, string>;
    knownId?: string;
    cacheMap: Map<string, string>;
    cacheKey: string;
    renameIfMatchedByAppProp?: boolean;
  }
): Promise<string> {
  if (opts.knownId && opts.knownId.trim()) {
    const cleanId = opts.knownId.trim();
    opts.cacheMap.set(opts.cacheKey, cleanId);
    return cleanId;
  }

  const cached = opts.cacheMap.get(opts.cacheKey);
  if (cached) return cached;

  const parentClause = opts.parentId
    ? `'${escapeDriveQuery(opts.parentId)}' in parents`
    : `'root' in parents`;

  if (opts.appPropFilter) {
    const propQuery = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and ${parentClause} and ${opts.appPropFilter} and trashed = false`
    );
    const propRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${propQuery}&fields=files(id,name)&spaces=drive`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (propRes.ok) {
      const propJson = (await propRes.json()) as {
        files?: Array<{ id: string; name: string }>;
      };
      const existing = propJson.files?.[0];
      if (existing?.id) {
        if (opts.renameIfMatchedByAppProp && existing.name !== opts.name) {
          await fetch(
            `https://www.googleapis.com/drive/v3/files/${existing.id}`,
            {
              method: 'PATCH',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json; charset=UTF-8',
              },
              body: JSON.stringify({ name: opts.name }),
            }
          ).catch(() => {});
        }
        opts.cacheMap.set(opts.cacheKey, existing.id);
        return existing.id;
      }
    }
  }

  const nameQuery = encodeURIComponent(
    `mimeType = 'application/vnd.google-apps.folder' and name = '${escapeDriveQuery(opts.name)}' and ${parentClause} and trashed = false`
  );
  const nameRes = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${nameQuery}&fields=files(id,name)&spaces=drive`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (nameRes.ok) {
    const nameJson = (await nameRes.json()) as {
      files?: Array<{ id: string; name: string }>;
    };
    const existing = nameJson.files?.[0];
    if (existing?.id) {
      if (opts.appProperties) {
        await fetch(
          `https://www.googleapis.com/drive/v3/files/${existing.id}`,
          {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json; charset=UTF-8',
            },
            body: JSON.stringify({ appProperties: opts.appProperties }),
          }
        ).catch(() => {});
      }
      opts.cacheMap.set(opts.cacheKey, existing.id);
      return existing.id;
    }
  }

  const createRes = await fetch(
    'https://www.googleapis.com/drive/v3/files?fields=id,name',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        name: opts.name,
        mimeType: 'application/vnd.google-apps.folder',
        ...(opts.parentId ? { parents: [opts.parentId] } : {}),
        ...(opts.appProperties ? { appProperties: opts.appProperties } : {}),
      }),
    }
  );

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`폴더 생성 실패(${opts.name}): ${errText}`);
  }

  const created = (await createRes.json()) as { id: string };
  opts.cacheMap.set(opts.cacheKey, created.id);
  return created.id;
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      projectKey?: string;
      bundle?: Record<string, unknown>;
      data?: Record<string, unknown>;
      snapshot?: Record<string, unknown>;
      accessToken?: string;
      rootFolderId?: string;
      projectFolderId?: string;
    };

    const rawProjectKey = String(body.projectKey || '').trim();
    if (!rawProjectKey) {
      return NextResponse.json(
        { success: false, error: 'projectKey가 필요합니다.' },
        { status: 400 }
      );
    }

    const safeKey = sanitizeKey(rawProjectKey);
    const bundleData = (body.bundle ?? body.data ?? body.snapshot ?? {}) as Record<
      string,
      unknown
    >;
    const fileName = `studio_v1_project_${safeKey}.json`;

    const initialToken = body.accessToken?.trim() || getAccessToken(req);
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
    const rootFolderName = 'N_Studio';
    const projectFolderName = buildProjectFolderName(rawProjectKey, bundleData);

    // 1. 루트 'N_Studio' 폴더 확보 및 재사용
    const rootFolderId = await ensureFolder(accessToken, {
      name: rootFolderName,
      knownId: body.rootFolderId,
      appPropFilter: `appProperties has { key='app' and value='n-studio-root' }`,
      appProperties: { app: 'n-studio-root' },
      cacheMap: rootFolderCache,
      cacheKey: `root:${tokenScope}`,
    });

    // 2. 'N_Studio' 하위의 '프로젝트키_작품명' 폴더 확보 및 재사용
    const projectFolderId = await ensureFolder(accessToken, {
      name: projectFolderName,
      parentId: rootFolderId,
      knownId: body.projectFolderId,
      appPropFilter: `appProperties has { key='projectKey' and value='${escapeDriveQuery(rawProjectKey)}' }`,
      appProperties: {
        projectKey: rawProjectKey,
        app: 'n-studio',
      },
      renameIfMatchedByAppProp: true,
      cacheMap: projectFolderCache,
      cacheKey: `proj:${tokenScope}:${rawProjectKey}`,
    });

    const payload = {
      projectKey: rawProjectKey,
      rootFolderName,
      rootFolderId,
      projectFolderName,
      projectFolderId,
      updatedAt: new Date().toISOString(),
      bundle: bundleData,
    };

    const jsonString = JSON.stringify(payload, null, 2);

    // 3. 프로젝트 폴더 내에서 기존 동일 파일 검색
    const q = encodeURIComponent(
      `name = '${escapeDriveQuery(fileName)}' and '${escapeDriveQuery(projectFolderId)}' in parents and trashed = false`
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&spaces=drive`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!searchRes.ok) {
      const errText = await searchRes.text();
      return NextResponse.json(
        { success: false, error: `드라이브 검색 실패: ${errText}` },
        { status: searchRes.status }
      );
    }

    const searchJson = (await searchRes.json()) as {
      files?: Array<{ id: string; name: string }>;
    };
    const existingFile = searchJson.files?.[0];

    let fileId: string;

    if (existingFile?.id) {
      const updateRes = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${existingFile.id}?uploadType=media`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
          },
          body: jsonString,
        }
      );

      if (!updateRes.ok) {
        const errText = await updateRes.text();
        return NextResponse.json(
          { success: false, error: `드라이브 저장 실패: ${errText}` },
          { status: updateRes.status }
        );
      }
      fileId = existingFile.id;
    } else {
      const boundary = `batch_${Date.now().toString(36)}`;
      const metadata = JSON.stringify({
        name: fileName,
        parents: [projectFolderId],
        mimeType: 'application/json',
        appProperties: {
          projectKey: rawProjectKey,
          app: 'n-studio',
        },
      });

      const multipartBody =
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${metadata}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${jsonString}\r\n` +
        `--${boundary}--`;

      const createRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
        }
      );

      if (!createRes.ok) {
        const errText = await createRes.text();
        return NextResponse.json(
          { success: false, error: `드라이브 파일 생성 실패: ${errText}` },
          { status: createRes.status }
        );
      }

      const created = (await createRes.json()) as { id: string };
      fileId = created.id;
    }

    const response = NextResponse.json({
      success: true,
      projectKey: rawProjectKey,
      rootFolderName,
      rootFolderId,
      projectFolderName,
      projectFolderId,
      fileId,
      fileName,
      savedAt: payload.updatedAt,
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
      { success: false, error: `일괄 저장 중 오류: ${message}` },
      { status: 500 }
    );
  }
}
