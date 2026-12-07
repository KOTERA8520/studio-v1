import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

function readEnv(req: NextRequest, key: string): string | undefined {
  if (process.env?.[key]) return process.env[key];
  const g = globalThis as any;
  if (g?.[key]) return g[key];
  if (g?.__env__?.[key]) return g.__env__[key];
  if (g?.process?.env?.[key]) return g.process.env[key];
  const reqAny = req as any;
  for (const sym of Object.getOwnPropertySymbols(reqAny)) {
    const val = reqAny[sym];
    if (val && typeof val === 'object') {
      if (val.env?.[key]) return val.env[key];
      if (val[key]) return val[key];
    }
  }
  return undefined;
}

async function getValidAccessToken(req: NextRequest) {
  let accessToken = req.cookies.get('nstudio_gdrive_access')?.value;
  const refreshToken = req.cookies.get('nstudio_gdrive_refresh')?.value;
  const clientId = readEnv(req, 'GOOGLE_CLIENT_ID');
  const clientSecret = readEnv(req, 'GOOGLE_CLIENT_SECRET');

  if (!accessToken && refreshToken && clientId && clientSecret) {
    const refreshRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const refreshJson = await refreshRes.json().catch(() => null);
    if (refreshRes.ok && refreshJson?.access_token) {
      accessToken = refreshJson.access_token;
    }
  }

  return { accessToken, refreshed: Boolean(accessToken) };
}

export async function POST(req: NextRequest) {
  try {
    const { accessToken } = await getValidAccessToken(req);
    const body = await req.json().catch(() => null);
    const rawKey = String(body?.projectKey12 || '').trim().toUpperCase();
    const safeKey = rawKey.replace(/[^A-Z0-9-]/g, '');

    if (!safeKey) {
      return NextResponse.json(
        { success: false, error: '유효한 프로젝트 키가 없습니다.' },
        { status: 400 }
      );
    }

    if (!accessToken) {
      return NextResponse.json(
        {
          success: false,
          needAuth: true,
          authUrl: `/api/drive/auth?state=${encodeURIComponent(safeKey)}`,
          error: '구글 드라이브 인증이 필요합니다.',
        },
        { status: 401 }
      );
    }

    const fileName = `nstudio_${safeKey}.json`;
    const fileContent = JSON.stringify(
      {
        projectKey12: safeKey,
        fileLabel: body?.fileLabel || '엔스튜디오 프로젝트',
        savedAt: body?.savedAt || new Date().toISOString(),
        snapshot: body?.snapshot || {},
      },
      null,
      2
    );

    const searchQuery = encodeURIComponent(
      `name = '${fileName}' and trashed = false`
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${searchQuery}&fields=files(id,name)`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    const searchJson = await searchRes.json().catch(() => null);

    if (!searchRes.ok) {
      if (searchRes.status === 401) {
        return NextResponse.json(
          {
            success: false,
            needAuth: true,
            authUrl: `/api/drive/auth?state=${encodeURIComponent(safeKey)}`,
            error: '구글 드라이브 인증이 만료되었습니다. 다시 연결해 주세요.',
          },
          { status: 401 }
        );
      }
      return NextResponse.json(
        { success: false, error: '구글 드라이브 파일 조회 중 오류가 발생했습니다.' },
        { status: 500 }
      );
    }

    const existingFileId = searchJson?.files?.[0]?.id;
    const boundary = 'nstudio_boundary_12345';

    const multipartBody =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({
        name: fileName,
        mimeType: 'application/json',
      }) +
      `\r\n--${boundary}\r\n` +
      `Content-Type: application/json\r\n\r\n` +
      `${fileContent}\r\n` +
      `--${boundary}--`;

    const uploadUrl = existingFileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingFileId}?uploadType=multipart`
      : `https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart`;

    const uploadMethod = existingFileId ? 'PATCH' : 'POST';

    const uploadRes = await fetch(uploadUrl, {
      method: uploadMethod,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });

    const uploadJson = await uploadRes.json().catch(() => null);
    if (!uploadRes.ok) {
      return NextResponse.json(
        {
          success: false,
          error: uploadJson?.error?.message || '구글 드라이브 파일 저장에 실패했습니다.',
        },
        { status: 500 }
      );
    }

    const res = NextResponse.json({
      success: true,
      fileId: uploadJson.id,
      fileName,
      projectKey12: safeKey,
    });

    const isSecure = req.nextUrl.origin.startsWith('https://');
    res.cookies.set('nstudio_gdrive_access', accessToken, {
      httpOnly: true,
      secure: isSecure,
      sameSite: 'lax',
      path: '/',
      maxAge: 3500,
    });

    return res;
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || '저장 처리 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
