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

export async function GET(req: NextRequest) {
  const clientId = readEnv(req, ['GOOGLE_CLIENT_ID', 'GDRIVE_CLIENT_ID']);
  const origin = req.nextUrl.origin;
  const redirectUri =
    readEnv(req, ['GOOGLE_REDIRECT_URI', 'GDRIVE_REDIRECT_URI']) ||
    `${origin}/api/drive/callback`;

  if (!clientId) {
    return NextResponse.json(
      { success: false, error: 'GOOGLE_CLIENT_ID 환경변수가 설정되지 않았습니다.' },
      { status: 500 }
    );
  }

  const state =
    req.nextUrl.searchParams.get('state') ||
    `ST-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set(
    'scope',
    'https://www.googleapis.com/auth/drive.file openid profile'
  );
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'select_account consent');
  authUrl.searchParams.set('state', state);

  return NextResponse.redirect(authUrl.toString());
}
