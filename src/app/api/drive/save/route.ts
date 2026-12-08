import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const ROOT_APP_FOLDER_NAME = '엔스튜디오';

interface GoogleRefreshResponse {
  access_token?: string;
}

interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  createdTime?: string;
}

interface DriveFileListResponse {
  files?: DriveFileMeta[];
}

class DriveApiError extends Error {
  status: number;
  detail: string;
  constructor(message: string, status = 500, detail = '') {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.detail = detail;
  }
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

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sanitizeDriveName(raw: unknown, fallback = '무제'): string {
  const cleaned = String(raw || '')
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '_')
    .trim();
  return cleaned || fallback;
}

async function refreshAccessToken(refreshToken: string): Promise<string | null> {
  const clientId = readServerEnv([
    'GOOGLE_CLIENT_ID',
    'GDRIVE_CLIENT_ID',
    'NEXT_PUBLIC_GOOGLE_CLIENT_ID',
  ]);
  const clientSecret = readServerEnv([
    'GOOGLE_CLIENT_SECRET',
    'GDRIVE_CLIENT_SECRET',
    'GOOGLE_OAUTH_SECRET',
  ]);

  if (!clientId || !clientSecret || !refreshToken) return null;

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

  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as GoogleRefreshResponse | null;
  return data?.access_token || null;
}

function parseRawCookieHeader(cookieHeader: string | null): Record<string, string> {
  const map: Record<string, string> = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      map[k] = decodeURIComponent(v);
    } catch {
      map[k] = v;
    }
  }
  return map;
}

async function getValidDriveTokens(req: NextRequest): Promise<{
  token: string | null;
  refreshToken: string | null;
  refreshedToken: string | null;
}> {
  const cookieStore = await cookies();
  const rawCookies = parseRawCookieHeader(req.headers.get('cookie'));

  const readVal = (name: string) =>
    cookieStore.get(name)?.value || rawCookies[name] || '';

  let token =
    readVal('nstudio_gdrive_access') ||
    readVal('nstudio_drive_token') ||
    readVal('google_drive_access_token') ||
    readVal('drive_access_token') ||
    req.headers.get('x-drive-access-token') ||
    null;

  const refreshToken =
    readVal('nstudio_gdrive_refresh') ||
    readVal('nstudio_drive_refresh_token') ||
    readVal('google_drive_refresh_token') ||
    readVal('drive_refresh_token') ||
    null;

  if (!token && refreshToken) {
    const fresh = await refreshAccessToken(refreshToken);
    if (fresh) {
      return { token: fresh, refreshToken, refreshedToken: fresh };
    }
  }

  return { token, refreshToken, refreshedToken: null };
}

function attachRefreshedCookie(
  res: NextResponse,
  req: NextRequest,
  refreshedToken?: string | null
) {
  if (!refreshedToken) return res;
  const isSecure = req.nextUrl.origin.startsWith('https://');
  res.cookies.set('nstudio_gdrive_access', refreshedToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    path: '/',
    maxAge: 3500,
  });
  res.cookies.set('nstudio_drive_token', refreshedToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    path: '/',
    maxAge: 3500,
  });
  return res;
}

async function driveFetchJson(
  url: string,
  token: string,
  init: RequestInit = {}
): Promise<any> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(url, { ...init, headers });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new DriveApiError(
      `Google Drive API 오류 (HTTP ${res.status})`,
      res.status,
      errText
    );
  }
  return (await res.json().catch(() => null)) as any;
}

async function findOrCreateFolder(
  token: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const safeName = escapeDriveQueryValue(folderName);
  const parentFilter = parentId
    ? ` and '${escapeDriveQueryValue(parentId)}' in parents`
    : ` and 'root' in parents`;
  const q = encodeURIComponent(
    `name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentFilter}`
  );

  const listJson = (await driveFetchJson(
    `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,createdTime)&orderBy=createdTime&pageSize=10`,
    token
  )) as DriveFileListResponse | null;

  const existingId = listJson?.files?.[0]?.id;
  if (existingId) return existingId;

  const created = (await driveFetchJson(
    `${DRIVE_FILES_API}?fields=id,name`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentId || 'root'],
      }),
    }
  )) as DriveFileMeta | null;

  if (!created?.id) {
    throw new DriveApiError(
      `구글 드라이브 폴더(${folderName}) 생성 응답이 비어 있습니다.`,
      500
    );
  }
  return created.id;
}

async function findExistingWorkspaceFileId(
  token: string,
  folderId: string
): Promise<string | null> {
  const q = encodeURIComponent(
    `'${escapeDriveQueryValue(folderId)}' in parents and mimeType = 'application/json' and trashed = false and name contains '_workspace.json'`
  );
  const listJson = (await driveFetchJson(
    `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=10`,
    token
  )) as DriveFileListResponse | null;

  return listJson?.files?.[0]?.id || null;
}

async function upsertWorkspaceJsonFile(params: {
  token: string;
  folderId: string;
  fileName: string;
  jsonContent: string;
}): Promise<DriveFileMeta> {
  const existingFileId = await findExistingWorkspaceFileId(
    params.token,
    params.folderId
  );

  const boundary = `nstudio_boundary_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;

  const metadata = existingFileId
    ? {
        name: params.fileName,
        mimeType: 'application/json',
      }
    : {
        name: params.fileName,
        mimeType: 'application/json',
        parents: [params.folderId],
      };

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${params.jsonContent}\r\n` +
    `--${boundary}--`;

  const uploadUrl = existingFileId
    ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(existingFileId)}?uploadType=multipart&fields=id,name,modifiedTime`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime`;

  const uploaded = (await driveFetchJson(uploadUrl, params.token, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body: multipartBody,
  })) as DriveFileMeta | null;

  if (!uploaded?.id) {
    throw new DriveApiError('프로젝트 JSON 파일 업로드 결과를 받지 못했습니다.', 500);
  }
  return uploaded;
}

async function executeSaveWithToken(token: string, body: any) {
  const rawTitle =
    body?.projectTitle ||
    body?.projectFolderName ||
    body?.targetFolderName ||
    body?.subFolderName ||
    body?.snapshot?.selectedSeriesTitle ||
    body?.snapshot?.title ||
    '무제';

  const projectFolderName = sanitizeDriveName(rawTitle, '무제');
  const workspaceFileName = `${projectFolderName}_workspace.json`;
  const savedAt = String(body?.savedAt || new Date().toISOString());

  const filePayload = {
    projectId: String(body?.projectId || body?.projectKey || body?.snapshot?.id || ''),
    projectTitle: projectFolderName,
    fileLabel: String(body?.fileLabel || ''),
    savedAt,
    snapshot: body?.snapshot && typeof body.snapshot === 'object' ? body.snapshot : body,
  };

  const rootFolderId = await findOrCreateFolder(token, ROOT_APP_FOLDER_NAME);
  const projectFolderId = await findOrCreateFolder(
    token,
    projectFolderName,
    rootFolderId
  );

  const uploaded = await upsertWorkspaceJsonFile({
    token,
    folderId: projectFolderId,
    fileName: workspaceFileName,
    jsonContent: JSON.stringify(filePayload, null, 2),
  });

  return {
    success: true,
    parentFolderName: ROOT_APP_FOLDER_NAME,
    folderName: projectFolderName,
    folderPath: `${ROOT_APP_FOLDER_NAME} / ${projectFolderName}`,
    fileId: uploaded.id,
    fileName: uploaded.name || workspaceFileName,
    savedAt,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body: any = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        {
          success: false,
          error: '저장할 프로젝트 데이터가 올바르지 않습니다.',
        },
        { status: 400 }
      );
    }

    const { token, refreshToken, refreshedToken } = await getValidDriveTokens(req);
    if (!token) {
      return NextResponse.json(
        {
          success: false,
          needAuth: true,
          authUrl: '/api/drive/auth',
          error: '구글 드라이브 로그인이 필요합니다.',
        },
        { status: 401 }
      );
    }

    let activeToken = token;
    let finalRefreshedToken = refreshedToken;

    try {
      const result = await executeSaveWithToken(activeToken, body);
      const res = NextResponse.json(result);
      return attachRefreshedCookie(res, req, finalRefreshedToken);
    } catch (err: any) {
      // 기존 액세스 토큰이 만료(401)되었고 리프레시 토큰이 있으면 1회 자동 갱신 후 재시도
      if (err instanceof DriveApiError && err.status === 401 && refreshToken) {
        const fresh = await refreshAccessToken(refreshToken);
        if (fresh) {
          activeToken = fresh;
          finalRefreshedToken = fresh;
          const retryResult = await executeSaveWithToken(activeToken, body);
          const res = NextResponse.json(retryResult);
          return attachRefreshedCookie(res, req, finalRefreshedToken);
        }
      }
      throw err;
    }
  } catch (err: any) {
    if (err instanceof DriveApiError && err.status === 401) {
      return NextResponse.json(
        {
          success: false,
          needAuth: true,
          authUrl: '/api/drive/auth',
          error: '구글 드라이브 인증이 만료되었습니다. 다시 연결해 주세요.',
          detail: err.detail || err.message,
        },
        { status: 401 }
      );
    }

    const status =
      err instanceof DriveApiError && err.status >= 400 && err.status < 600
        ? err.status
        : 500;

    return NextResponse.json(
      {
        success: false,
        error:
          err?.message || '구글 드라이브 프로젝트 저장 중 오류가 발생했습니다.',
        detail: err instanceof DriveApiError ? err.detail : String(err?.message || err),
      },
      { status }
    );
  }
}
