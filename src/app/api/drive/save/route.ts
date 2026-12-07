import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const ROOT_APP_FOLDER_NAME = 'N스튜디오';

function sanitizeFolderName(raw?: string): string {
  const cleaned = (raw || '')
    .replace(/[\\/:*?"<>|#%]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || '무제';
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function refreshAccessToken(refreshToken: string): Promise<string | null> {
  const clientId =
    process.env.GOOGLE_CLIENT_ID ||
    process.env.GDRIVE_CLIENT_ID ||
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  const clientSecret =
    process.env.GOOGLE_CLIENT_SECRET ||
    process.env.GDRIVE_CLIENT_SECRET ||
    process.env.GOOGLE_OAUTH_SECRET;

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
  const data = await res.json().catch(() => null);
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

async function getValidDriveToken(req: NextRequest): Promise<{
  token: string | null;
  refreshedToken?: string | null;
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
    token = await refreshAccessToken(refreshToken);
    if (token) {
      return { token, refreshedToken: token };
    }
  }

  return { token, refreshedToken: null };
}

async function findOrCreateFolder(
  token: string,
  folderName: string,
  parentId?: string
): Promise<{ id: string; created: boolean }> {
  const safeName = escapeDriveQueryValue(folderName);
  const clauses = [
    `name = '${safeName}'`,
    `mimeType = 'application/vnd.google-apps.folder'`,
    `trashed = false`,
  ];
  if (parentId) {
    clauses.push(`'${escapeDriveQueryValue(parentId)}' in parents`);
  } else {
    clauses.push(`'root' in parents`);
  }

  const query = encodeURIComponent(clauses.join(' and '));
  const searchRes = await fetch(
    `${DRIVE_FILES_API}?q=${query}&fields=files(id,name,parents)&pageSize=10`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (searchRes.ok) {
    const searchJson = await searchRes.json().catch(() => null);
    const existing = searchJson?.files?.[0];
    if (existing?.id) {
      return { id: existing.id, created: false };
    }
  }

  const metadata: Record<string, any> = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
    parents: [parentId || 'root'],
  };

  const createRes = await fetch(`${DRIVE_FILES_API}?fields=id,name,parents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });

  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`구글 드라이브 폴더(${folderName}) 생성 실패: ${errText || createRes.status}`);
  }

  const created = await createRes.json();
  if (!created?.id) {
    throw new Error(`구글 드라이브 폴더(${folderName}) ID가 반환되지 않았습니다.`);
  }
  return { id: created.id, created: true };
}

async function upsertJsonFileInFolder(
  token: string,
  parentFolderId: string,
  fileName: string,
  contentStr: string
) {
  if (!parentFolderId) {
    throw new Error('대상 프로젝트 폴더 ID가 없어 파일을 저장할 수 없습니다.');
  }

  const safeFile = escapeDriveQueryValue(fileName);
  const q = encodeURIComponent(
    `name = '${safeFile}' and '${escapeDriveQueryValue(parentFolderId)}' in parents and trashed = false`
  );

  const findRes = await fetch(`${DRIVE_FILES_API}?q=${q}&fields=id,name,parents`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const findJson = findRes.ok ? await findRes.json().catch(() => null) : null;
  const existingFileId = findJson?.files?.[0]?.id;

  const boundary = '-------nstudio_drive_boundary_987654321';
  const metaPart = JSON.stringify({
    name: fileName,
    mimeType: 'application/json',
    ...(existingFileId ? {} : { parents: [parentFolderId] }),
  });

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metaPart}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${contentStr}\r\n` +
    `--${boundary}--`;

  const uploadUrl = existingFileId
    ? `${DRIVE_UPLOAD_API}/${existingFileId}?uploadType=multipart&fields=id,name,parents`
    : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,parents`;

  const uploadRes = await fetch(uploadUrl, {
    method: existingFileId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`드라이브 파일 업로드 실패: ${errText || uploadRes.status}`);
  }

  return uploadRes.json().catch(() => ({}));
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const projectFolderName = sanitizeFolderName(
      body?.projectTitle ||
        body?.projectFolderName ||
        body?.targetFolderName ||
        body?.snapshot?.title ||
        body?.projectId ||
        '무제'
    );

    const { token, refreshedToken } = await getValidDriveToken(req);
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

    const rootFolder = await findOrCreateFolder(token, ROOT_APP_FOLDER_NAME);
    const projectSubFolder = await findOrCreateFolder(
      token,
      projectFolderName,
      rootFolder.id
    );

    const fileName = `${projectFolderName}_workspace.json`;
    const serialized = JSON.stringify(
      {
        projectTitle: projectFolderName,
        projectId: body?.projectId || body?.projectKey || null,
        folderPath: `${ROOT_APP_FOLDER_NAME} / ${projectFolderName}`,
        rootFolderId: rootFolder.id,
        projectFolderId: projectSubFolder.id,
        fileLabel: body?.fileLabel || '저장',
        savedAt: body?.savedAt || new Date().toISOString(),
        snapshot: body?.snapshot || body,
      },
      null,
      2
    );

    const uploaded = await upsertJsonFileInFolder(
      token,
      projectSubFolder.id,
      fileName,
      serialized
    );

    const folderPath = `${ROOT_APP_FOLDER_NAME} / ${projectFolderName}`;
    const isSecure = req.nextUrl.origin.startsWith('https://');
    const response = NextResponse.json({
      success: true,
      parentFolderName: ROOT_APP_FOLDER_NAME,
      folderName: projectFolderName,
      folderPath,
      rootFolderId: rootFolder.id,
      folderId: projectSubFolder.id,
      fileName,
      fileId: uploaded?.id || null,
      fileParents: uploaded?.parents || [projectSubFolder.id],
    });

    if (refreshedToken) {
      response.cookies.set('nstudio_gdrive_access', refreshedToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecure,
        path: '/',
        maxAge: 3500,
      });
      response.cookies.set('nstudio_drive_token', refreshedToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecure,
        path: '/',
        maxAge: 3500,
      });
    }

    return response;
  } catch (err: any) {
    console.error('[api/drive/save] 오류:', err);
    return NextResponse.json(
      {
        success: false,
        error: '구글 드라이브 하위 폴더 저장 중 오류가 발생했습니다.',
        detail: err?.message || String(err),
      },
      { status: 500 }
    );
  }
}
