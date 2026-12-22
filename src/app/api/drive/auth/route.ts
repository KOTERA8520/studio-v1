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

function resolveSharedCookieDomain(req: NextRequest): string | undefined {
  const host = (req.nextUrl.hostname || '').toLowerCase();
  if (host === 'kotera.or.kr' || host.endsWith('.kotera.or.kr')) {
    return '.kotera.or.kr';
  }
  return undefined;
}

function isSafeReturnTo(target: string | null, origin: string): boolean {
  if (!target) return false;
  try {
    const u = new URL(target);
    const host = u.hostname.toLowerCase();
    return (
      u.origin === origin ||
      host === 'kotera.or.kr' ||
      host.endsWith('.kotera.or.kr') ||
      host === 'localhost'
    );
  } catch {
    return false;
  }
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

  const rawReturnTo = req.nextUrl.searchParams.get('returnTo');
  const loginHint =
    req.nextUrl.searchParams.get('login_hint')?.trim() || '';

  let returnTo = `${origin}/`;
  if (rawReturnTo && isSafeReturnTo(rawReturnTo, origin)) {
    returnTo = rawReturnTo;
  } else if (rawReturnTo && rawReturnTo.startsWith('/')) {
    returnTo = `${origin}${rawReturnTo}`;
  }

  const state =
    req.nextUrl.searchParams.get('state') ||
    encodeURIComponent(returnTo) ||
    `ST-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set(
    'scope',
    'https://www.googleapis.com/auth/drive.file openid profile email'
  );
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'select_account consent');
  if (loginHint) {
    authUrl.searchParams.set('login_hint', loginHint);
  }
  authUrl.searchParams.set('state', state);

  const res = NextResponse.redirect(authUrl.toString());
  const isSecure = origin.startsWith('https://');
  const cookieDomain = resolveSharedCookieDomain(req);

  const returnCookieOpts: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'lax';
    path: string;
    maxAge: number;
    domain?: string;
  } = {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'lax',
    path: '/',
    maxAge: 60 * 10,
  };
  if (cookieDomain) {
    returnCookieOpts.domain = cookieDomain;
  }

  res.cookies.set('nstudio_drive_return_to', returnTo, returnCookieOpts);
  return res;
}
