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

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      projectKey?: string;
      bundle?: Record<string, unknown>;
      data?: Record<string, unknown>;
      accessToken?: string;
    };

    const rawProjectKey = String(body.projectKey || '').trim();
    if (!rawProjectKey) {
      return NextResponse.json(
        { success: false, error: 'projectKey가 필요합니다.' },
        { status: 400 }
      );
    }

    const safeKey = sanitizeKey(rawProjectKey);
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
          error: '구글 드라이브 인증 토큰이 없습니다. 다시 연결해 주세요.',
        },
        { status: 401 }
      );
    }

    const payload = {
      projectKey: rawProjectKey,
      updatedAt: new Date().toISOString(),
      bundle: body.bundle ?? body.data ?? {},
    };

    const jsonString = JSON.stringify(payload, null, 2);

    // 1. 기존 동일 파일 검색
    const q = encodeURIComponent(
      `name = '${fileName}' and trashed = false`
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
      // 2. 기존 파일 내용 일괄 업데이트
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
      // 3. 새 통합 프로젝트 파일 생성(multipart)
      const boundary = `batch_${Date.now().toString(36)}`;
      const metadata = JSON.stringify({
        name: fileName,
        mimeType: 'application/json',
        appProperties: {
          projectKey: rawProjectKey,
          app: 'studio-v1',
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
