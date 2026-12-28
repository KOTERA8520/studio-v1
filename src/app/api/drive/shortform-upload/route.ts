import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const ROOT_APP_FOLDER_NAME = '엔스튜디오';
const MAX_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024;

function getCloudflareContextEnv(): Record<string, unknown> {
  try {
    const ctx = (globalThis as Record<PropertyKey, unknown>)[
      Symbol.for('__cloudflare-request-context__')
    ] as { env?: Record<string, unknown> } | undefined;
    if (ctx?.env && typeof ctx.env === 'object') return ctx.env;
  } catch {
    // ignore
  }
  return {};
}

function readServerEnv(names: string[]): string {
  const cfEnv = getCloudflareContextEnv();
  for (const name of names) {
    const val = cfEnv[name] ?? (typeof process !== 'undefined' ? process.env[name] : undefined);
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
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
  const data = (await res.json().catch(() => null)) as { access_token?: string } | null;
  return data?.access_token || null;
}

async function getValidDriveTokens(req: NextRequest) {
  const cookieStore = await cookies();
  const rawCookies = parseRawCookieHeader(req.headers.get('cookie'));
  const readVal = (name: string) => cookieStore.get(name)?.value || rawCookies[name] || '';

  const token =
    readVal('nstudio_gdrive_access') ||
    readVal('nstudio_drive_token') ||
    readVal('google_drive_access_token') ||
    readVal('drive_access_token') ||
    null;

  const refreshToken =
    readVal('nstudio_gdrive_refresh') ||
    readVal('nstudio_drive_refresh_token') ||
    readVal('google_drive_refresh_token') ||
    readVal('drive_refresh_token') ||
    null;

  if (!token && refreshToken) {
    const fresh = await refreshAccessToken(refreshToken);
    if (fresh) return { token: fresh, refreshToken, refreshedToken: fresh };
  }
  return { token, refreshToken, refreshedToken: null };
}

function attachRefreshedCookie(
  res: NextResponse,
  req: NextRequest,
  refreshedToken?: string | null,
) {
  if (!refreshedToken) return res;
  const isSecure = req.nextUrl.origin.startsWith('https://');
  for (const name of ['nstudio_gdrive_access', 'nstudio_drive_token']) {
    res.cookies.set(name, refreshedToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecure,
      path: '/',
      maxAge: 3500,
    });
  }
  return res;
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

async function findOrCreateFolder(
  token: string,
  folderName: string,
  parentId?: string,
): Promise<string> {
  const safeName = escapeDriveQueryValue(folderName);
  const parentFilter = parentId
    ? ` and '${escapeDriveQueryValue(parentId)}' in parents`
    : ` and 'root' in parents`;
  const q = encodeURIComponent(
    `name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentFilter}`,
  );
  const listRes = await fetch(
    `${DRIVE_FILES_API}?q=${q}&fields=files(id,name)&orderBy=createdTime&pageSize=5`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (listRes.status === 401) throw new Error('DRIVE_401');
  if (!listRes.ok) throw new Error(`폴더 조회 실패 (HTTP ${listRes.status})`);
  const listJson = (await listRes.json().catch(() => null)) as {
    files?: Array<{ id: string }>;
  } | null;
  if (listJson?.files?.[0]?.id) return listJson.files[0].id;

  const createRes = await fetch(`${DRIVE_FILES_API}?fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId || 'root'],
    }),
  });
  if (createRes.status === 401) throw new Error('DRIVE_401');
  if (!createRes.ok) throw new Error(`폴더 생성 실패 (HTTP ${createRes.status})`);
  const created = (await createRes.json().catch(() => null)) as { id?: string } | null;
  if (!created?.id) throw new Error('폴더 생성 응답이 비어 있습니다.');
  return created.id;
}

async function uploadMp4AndMakePublic(params: {
  token: string;
  projectTitle: string;
  chapterNumber: number;
  fileName: string;
  mimeType: string;
  fileBuffer: ArrayBuffer;
}) {
  const folderName = sanitizeDriveName(params.projectTitle, '무제');
  const rootId = await findOrCreateFolder(params.token, ROOT_APP_FOLDER_NAME);
  const projFolderId = await findOrCreateFolder(params.token, folderName, rootId);

  const safeFileName = sanitizeDriveName(
    params.fileName,
    `${folderName}_제${params.chapterNumber}장_숏폼.mp4`,
  );

  const initRes = await fetch(
    `${DRIVE_UPLOAD_API}?uploadType=resumable&fields=id,name`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.mimeType,
        'X-Upload-Content-Length': String(params.fileBuffer.byteLength),
      },
      body: JSON.stringify({
        name: safeFileName,
        mimeType: params.mimeType,
        parents: [projFolderId],
      }),
    },
  );
  if (initRes.status === 401) throw new Error('DRIVE_401');
  if (!initRes.ok) {
    const errTxt = (await initRes.text().catch(() => '')).slice(0, 180);
    throw new Error(`드라이브 업로드 초기화 실패 (HTTP ${initRes.status}: ${errTxt})`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('구글 드라이브 업로드 세션 URL을 받지 못했습니다.');
  }

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': params.mimeType },
    body: params.fileBuffer,
  });
  if (!putRes.ok) {
    const errTxt = (await putRes.text().catch(() => '')).slice(0, 180);
    throw new Error(`영상 파일 업로드 실패 (HTTP ${putRes.status}: ${errTxt})`);
  }
  const uploaded = (await putRes.json().catch(() => null)) as {
    id?: string;
    name?: string;
  } | null;
  const fileId = String(uploaded?.id || '').trim();
  if (!fileId) throw new Error('업로드된 파일 ID를 받지 못했습니다.');

  const permRes = await fetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}/permissions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    },
  );
  if (!permRes.ok) {
    const errTxt = (await permRes.text().catch(() => '')).slice(0, 180);
    throw new Error(
      `파일은 업로드되었으나 공개 권한 설정에 실패했습니다 (HTTP ${permRes.status}: ${errTxt})`,
    );
  }

  return {
    success: true,
    mediaType: 'GDRIVE',
    fileId,
    fileName: uploaded?.name || safeFileName,
    folderPath: `${ROOT_APP_FOLDER_NAME} / ${folderName}`,
    previewUrl: `https://drive.google.com/file/d/${fileId}/preview`,
    downloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
  };
}

function extractYouTubeVideoId(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^YT:[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed.slice(3);
  const m = trimmed.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/,
  );
  return m?.[1] || '';
}

function extractDriveFileId(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const m1 = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (m1?.[1]) return m1[1];
  const m2 = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (m2?.[1]) return m2[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;
  return '';
}

async function verifyYouTubeVideoLink(rawLink: string) {
  const ytId = extractYouTubeVideoId(rawLink);
  if (!ytId) {
    return {
      ok: false,
      status: 400,
      error:
        '유튜브 영상 주소 형식이 올바르지 않습니다. (예: https://youtu.be/... 또는 https://youtube.com/shorts/...)',
    };
  }

  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${ytId}`,
  )}&format=json`;
  const res = await fetch(oembedUrl, { signal: AbortSignal.timeout(10000) });

  if (!res.ok) {
    return {
      ok: false,
      status: res.status === 401 || res.status === 403 ? 403 : 404,
      error:
        '유튜브 영상이 [비공개(Private)]이거나 퍼가기(임베드)가 차단되어 있습니다. 유튜브 스튜디오에서 공개 상태를 [일부 공개(Unlisted)] 또는 [공개]로 설정한 뒤 다시 테스트해 주세요.',
    };
  }

  const data = (await res.json().catch(() => null)) as {
    title?: string;
    thumbnail_url?: string;
  } | null;
  const thumbnailUrl =
    (typeof data?.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://')
      ? data.thumbnail_url
      : '') || `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;

  return {
    ok: true,
    status: 200,
    mediaType: 'YOUTUBE',
    fileId: `YT:${ytId}`,
    videoId: ytId,
    title: data?.title || '',
    thumbnailUrl,
    previewUrl: `https://www.youtube.com/embed/${ytId}?rel=0`,
  };
}

async function verifyPublicDriveVideoLink(rawLink: string) {
  const fileId = extractDriveFileId(rawLink);
  if (!fileId) {
    return {
      ok: false,
      status: 400,
      error:
        '구글 드라이브 공유 링크 형식이 올바르지 않습니다. (예: https://drive.google.com/file/d/.../view)',
    };
  }

  const previewCheck = await fetch(
    `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`,
    { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10000) },
  );

  const previewLoc = String(previewCheck.headers.get('location') || '').toLowerCase();
  if (
    previewCheck.status === 401 ||
    previewCheck.status === 403 ||
    previewLoc.includes('accounts.google.com')
  ) {
    return {
      ok: false,
      status: 403,
      fileId,
      error:
        '이 파일은 현재 [제한됨] 상태입니다. 구글 드라이브에서 해당 파일 우클릭 → [공유] → 일반 액세스를 [링크가 있는 모든 사용자 (뷰어)]로 변경한 뒤 다시 연결 테스트를 눌러 주세요.',
    };
  }
  if (previewCheck.status === 404) {
    return {
      ok: false,
      status: 404,
      fileId,
      error: '구글 드라이브에서 해당 파일을 찾을 수 없습니다. 링크를 다시 확인해 주세요.',
    };
  }

  return {
    ok: true,
    status: 200,
    mediaType: 'GDRIVE',
    fileId,
    previewUrl: `https://drive.google.com/file/d/${fileId}/preview`,
    downloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
  };
}

export async function POST(req: NextRequest) {
  try {
    const contentType = String(req.headers.get('content-type') || '').toLowerCase();

    if (contentType.includes('application/json')) {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const linkType = String(body.linkType || '').trim().toUpperCase();
      const linkOrId = String(body.linkOrId || body.url || body.fileId || '').trim();

      if (linkType === 'YOUTUBE' || extractYouTubeVideoId(linkOrId)) {
        const ytVerified = await verifyYouTubeVideoLink(linkOrId);
        if (!ytVerified.ok) {
          return NextResponse.json(
            { success: false, error: ytVerified.error },
            { status: ytVerified.status, headers: { 'Cache-Control': 'no-store' } },
          );
        }
        return NextResponse.json(
          {
            success: true,
            mediaType: 'YOUTUBE',
            fileId: ytVerified.fileId,
            videoId: ytVerified.videoId,
            title: ytVerified.title,
            thumbnailUrl: ytVerified.thumbnailUrl,
            previewUrl: ytVerified.previewUrl,
            message:
              '✓ 유튜브(일부 공개/공개) 연결 테스트 성공! 제목과 대표 썸네일이 자동으로 불러와졌습니다.',
          },
          { status: 200, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const verified = await verifyPublicDriveVideoLink(linkOrId);
      if (!verified.ok) {
        return NextResponse.json(
          { success: false, fileId: verified.fileId || '', error: verified.error },
          { status: verified.status, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      return NextResponse.json(
        {
          success: true,
          mediaType: 'GDRIVE',
          fileId: verified.fileId,
          previewUrl: verified.previewUrl,
          downloadUrl: verified.downloadUrl,
          message:
            '✓ 연결 테스트 성공! 웹 스트리밍 및 다운로드가 모두 정상 확인되었습니다.',
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const formData = await req.formData();
    const fileEntry = formData.get('file');
    if (
      !fileEntry ||
      typeof fileEntry === 'string' ||
      typeof fileEntry.arrayBuffer !== 'function'
    ) {
      return NextResponse.json(
        { success: false, error: '업로드할 동영상 파일(MP4)을 선택해 주세요.' },
        { status: 400 },
      );
    }

    if (fileEntry.size <= 0) {
      return NextResponse.json(
        { success: false, error: '빈 파일은 업로드할 수 없습니다.' },
        { status: 400 },
      );
    }

    if (fileEntry.size > MAX_VIDEO_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error:
            '원클릭 업로드는 최대 50MB까지 지원됩니다. 50MB를 초과하는 영상은 본인 구글 드라이브에 직접 올리신 뒤 [드라이브 링크] 또는 [유튜브 링크] 탭을 이용해 주세요.',
        },
        { status: 400 },
      );
    }

    const projectTitle = String(formData.get('projectTitle') || '무제').trim();
    const chapterNumber = Math.max(
      1,
      Math.trunc(Number(formData.get('chapterNumber') || 1)) || 1,
    );
    const mimeType =
      fileEntry.type && fileEntry.type.startsWith('video/')
        ? fileEntry.type
        : 'video/mp4';
    const fileName =
      ('name' in fileEntry && typeof fileEntry.name === 'string' && fileEntry.name) ||
      `${projectTitle}_제${chapterNumber}장_숏폼.mp4`;

    const { token, refreshToken, refreshedToken } = await getValidDriveTokens(req);
    if (!token) {
      return NextResponse.json(
        {
          success: false,
          needAuth: true,
          authUrl: '/api/drive/auth',
          error: '구글 드라이브 로그인이 필요합니다. 상단 [스튜디오 작업실 입장하기]로 먼저 연결해 주세요.',
        },
        { status: 401 },
      );
    }

    const fileBuffer = await fileEntry.arrayBuffer();
    let activeToken = token;
    let finalRefreshed = refreshedToken;

    try {
      const result = await uploadMp4AndMakePublic({
        token: activeToken,
        projectTitle,
        chapterNumber,
        fileName,
        mimeType,
        fileBuffer,
      });
      return attachRefreshedCookie(NextResponse.json(result), req, finalRefreshed);
    } catch (err) {
      if (err instanceof Error && err.message === 'DRIVE_401' && refreshToken) {
        const fresh = await refreshAccessToken(refreshToken);
        if (fresh) {
          activeToken = fresh;
          finalRefreshed = fresh;
          const retry = await uploadMp4AndMakePublic({
            token: activeToken,
            projectTitle,
            chapterNumber,
            fileName,
            mimeType,
            fileBuffer,
          });
          return attachRefreshedCookie(NextResponse.json(retry), req, finalRefreshed);
        }
      }
      if (err instanceof Error && err.message === 'DRIVE_401') {
        return NextResponse.json(
          {
            success: false,
            needAuth: true,
            authUrl: '/api/drive/auth',
            error: '구글 드라이브 인증이 만료되었습니다. 다시 연결해 주세요.',
          },
          { status: 401 },
        );
      }
      throw err;
    }
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : '숏폼 영상 구글 드라이브 업로드 중 오류가 발생했습니다.',
      },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}