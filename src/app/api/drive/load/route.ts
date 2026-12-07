import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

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
          error: '구글 드라이브 인증 토큰이 없습니다. 다시 연결해 주세요.',
        },
        { status: 401 }
      );
    }

    const q = encodeURIComponent(
      `name = '${fileName}' and trashed = false`
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&spaces=drive`,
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

    const searchJson = (await searchRes.json()) as {
      files?: Array<{ id: string; name: string; modifiedTime?: string }>;
    };
    const file = searchJson.files?.[0];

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
      updatedAt?: string;
      bundle?: Record<string, unknown>;
    };

    const bundle =
      parsed.bundle && typeof parsed.bundle === 'object'
        ? parsed.bundle
        : (parsed as Record<string, unknown>);

    const response = NextResponse.json({
      success: true,
      projectKey: rawProjectKey,
      fileId: file.id,
      fileName: file.name,
      updatedAt: parsed.updatedAt || file.modifiedTime || null,
      bundle,
      data: bundle,
    });

    if (refreshedToken) {
      response.cookies.set('gdrive_access_token', refreshedToken, {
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
