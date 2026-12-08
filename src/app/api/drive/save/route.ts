import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const ROOT_APP_FOLDER_NAME = '엔스튜디오';

interface GoogleRefreshResponse {
  access_token?: string;
}

interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  createdTime?: string;
  parents?: string[];
}

interface DriveFileListResponse {
  files?: DriveFileMeta[];
}

interface DriveProjectPayload {
  projectTitle?: string;
  savedAt?: string;
  fileLabel?: string;
  snapshot?: Record<string, any>;
  selectedSeriesTitle?: string;
  title?: string;
  currentChapter?: number;
  outlineList?: unknown[];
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

async function findRootAppFolderId(token: string): Promise<string | null> {
  const safeName = escapeDriveQueryValue(ROOT_APP_FOLDER_NAME);
  const q = encodeURIComponent(
    `name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const res = await fetch(
    `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,createdTime)&orderBy=createdTime&pageSize=20`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) return null;
  const json = (await res.json().catch(() => null)) as DriveFileListResponse | null;
  const files = Array.isArray(json?.files) ? json.files : [];
  return files[0]?.id || null;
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

export async function GET(req: NextRequest) {
  try {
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

    const fileId = req.nextUrl.searchParams.get('fileId')?.trim();

    if (fileId) {
      const metaRes = await fetch(
        `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?fields=id,name,modifiedTime,parents`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!metaRes.ok) {
        const errText = await metaRes.text().catch(() => '');
        return NextResponse.json(
          {
            success: false,
            error: '선택한 프로젝트 파일을 조회하지 못했습니다.',
            detail: errText || String(metaRes.status),
          },
          { status: metaRes.status }
        );
      }
      const meta = (await metaRes.json()) as DriveFileMeta;

      const mediaRes = await fetch(
        `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!mediaRes.ok) {
        const errText = await mediaRes.text().catch(() => '');
        return NextResponse.json(
          {
            success: false,
            error: '선택한 프로젝트 내용을 내려받지 못했습니다.',
            detail: errText || String(mediaRes.status),
          },
          { status: mediaRes.status }
        );
      }

      const rawText = await mediaRes.text();
      let parsed: DriveProjectPayload | null = null;
      try {
        parsed = JSON.parse(rawText) as DriveProjectPayload;
      } catch {
        return NextResponse.json(
          {
            success: false,
            error: '저장된 프로젝트 JSON 형식이 올바르지 않습니다.',
          },
          { status: 422 }
        );
      }

      const snapshot =
        parsed?.snapshot && typeof parsed.snapshot === 'object'
          ? parsed.snapshot
          : parsed || {};

      const res = NextResponse.json({
        success: true,
        fileId: meta.id,
        fileName: meta.name,
        modifiedTime: meta.modifiedTime,
        projectTitle:
          parsed?.projectTitle ||
          snapshot?.selectedSeriesTitle ||
          snapshot?.title ||
          meta.name?.replace(/_workspace\.json$/i, '') ||
          '무제',
        savedAt: parsed?.savedAt || meta.modifiedTime || '',
        snapshot,
      });
      return attachRefreshedCookie(res, req, refreshedToken);
    }

    const rootId = await findRootAppFolderId(token);
    if (!rootId) {
      const res = NextResponse.json({
        success: true,
        projects: [],
      });
      return attachRefreshedCookie(res, req, refreshedToken);
    }

    const subQ = encodeURIComponent(
      `'${escapeDriveQueryValue(rootId)}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
    );
    const subRes = await fetch(
      `${DRIVE_FILES_API}?q=${subQ}&fields=files(id,name,modifiedTime,createdTime)&orderBy=modifiedTime desc&pageSize=100`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const subJson = subRes.ok
      ? ((await subRes.json().catch(() => null)) as DriveFileListResponse | null)
      : null;
    const folders: Array<{ id: string; name: string; modifiedTime?: string }> =
      Array.isArray(subJson?.files) ? subJson.files : [];

    const jsonQ = encodeURIComponent(
      `mimeType = 'application/json' and trashed = false and name contains '_workspace.json'`
    );
    const allFilesRes = await fetch(
      `${DRIVE_FILES_API}?q=${jsonQ}&fields=files(id,name,modifiedTime,parents)&orderBy=modifiedTime desc&pageSize=100`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const allFilesJson = allFilesRes.ok
      ? ((await allFilesRes.json().catch(() => null)) as DriveFileListResponse | null)
      : null;
    const allWorkspaceFiles: Array<{
      id: string;
      name: string;
      modifiedTime?: string;
      parents?: string[];
    }> = Array.isArray(allFilesJson?.files) ? allFilesJson.files : [];

    const folderIdSet = new Set(folders.map((f) => f.id));
    const folderNameById = new Map(folders.map((f) => [f.id, f.name]));

    const candidateFiles = allWorkspaceFiles.filter(
      (f) =>
        Array.isArray(f.parents) && f.parents.some((pid) => folderIdSet.has(pid))
    );

    const projectItems = await Promise.all(
      candidateFiles.map(async (file) => {
        const matchedFolderId =
          file.parents?.find((pid) => folderIdSet.has(pid)) || '';
        const folderName =
          folderNameById.get(matchedFolderId) ||
          file.name.replace(/_workspace\.json$/i, '') ||
          '무제';

        let projectTitle = folderName;
        let savedAt = file.modifiedTime || '';
        let currentChapter = 1;
        let outlineCount = 0;
        let fileLabel = '';

        try {
          const contentRes = await fetch(
            `${DRIVE_FILES_API}/${encodeURIComponent(file.id)}?alt=media`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (contentRes.ok) {
            const parsed = (await contentRes
              .json()
              .catch(() => null)) as DriveProjectPayload | null;
            const snap = parsed?.snapshot || parsed || {};
            projectTitle =
              parsed?.projectTitle ||
              snap?.selectedSeriesTitle ||
              snap?.title ||
              folderName;
            savedAt = parsed?.savedAt || file.modifiedTime || '';
            currentChapter =
              typeof snap?.currentChapter === 'number' ? snap.currentChapter : 1;
            outlineCount = Array.isArray(snap?.outlineList)
              ? snap.outlineList.length
              : 0;
            fileLabel = parsed?.fileLabel || '';
          }
        } catch {
          // 요약 메타 읽기 실패 시 기본 폴더/파일 정보 사용
        }

        return {
          fileId: file.id,
          fileName: file.name,
          folderId: matchedFolderId,
          folderName,
          folderPath: `${ROOT_APP_FOLDER_NAME} / ${folderName}`,
          projectTitle,
          savedAt,
          modifiedTime: file.modifiedTime || '',
          currentChapter,
          outlineCount,
          fileLabel,
        };
      })
    );

    projectItems.sort((a, b) =>
      String(b.savedAt || b.modifiedTime).localeCompare(
        String(a.savedAt || a.modifiedTime)
      )
    );

    const res = NextResponse.json({
      success: true,
      parentFolderName: ROOT_APP_FOLDER_NAME,
      projects: projectItems,
    });
    return attachRefreshedCookie(res, req, refreshedToken);
  } catch (err: any) {
    console.error('[api/drive/load] 오류:', err);
    return NextResponse.json(
      {
        success: false,
        error: '구글 드라이브 프로젝트 목록을 불러오는 중 오류가 발생했습니다.',
        detail: err?.message || String(err),
      },
      { status: 500 }
    );
  }
}
