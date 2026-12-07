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

  return accessToken;
}

export async function GET(req: NextRequest) {
  try {
    const rawKey = String(req.nextUrl.searchParams.get('key') || '')
      .trim()
      .toUpperCase();
    const safeKey = rawKey.replace(/[^A-Z0-9-]/g, '');

    if (!safeKey) {
      return NextResponse.json(
        { success: false, error: '조회할 프로젝트 키를 입력해 주세요.' },
        { status: 400 }
      );
    }

    const accessToken = await getValidAccessToken(req);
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
    const searchQuery = encodeURIComponent(
      `name = '${fileName}' and trashed = false`
    );

    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${searchQuery}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (searchRes.status === 401) {
      return NextResponse.json(
        {
          success: false,
          needAuth: true,
          authUrl: `/api/drive/auth?state=${encodeURIComponent(safeKey)}`,
          error: '구글 드라이브 인증이 만료되었습니다.',
        },
        { status: 401 }
      );
    }

    const searchJson = await searchRes.json().catch(() => null);
    const targetFile = searchJson?.files?.[0];

    if (!targetFile?.id) {
      return NextResponse.json({
        success: false,
        notFound: true,
        message: `구글 드라이브에서 [${fileName}] 파일을 찾지 못했습니다. 먼저 [내 구글 드라이브에 저장]으로 저장해 주세요.`,
      });
    }

    const contentRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${targetFile.id}?alt=media`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!contentRes.ok) {
      return NextResponse.json(
        { success: false, error: '구글 드라이브 파일 내용을 읽는 데 실패했습니다.' },
        { status: 500 }
      );
    }

    const parsedData = await contentRes.json().catch(() => null);

    return NextResponse.json({
      success: true,
      projectKey12: safeKey,
      fileId: targetFile.id,
      fileName: targetFile.name,
      savedAt: parsedData?.savedAt || targetFile.modifiedTime,
      snapshot: parsedData?.snapshot || parsedData || {},
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || '불러오기 처리 중 오류가 발생했습니다.' },
      { status: 500 }
    );
  }
}
