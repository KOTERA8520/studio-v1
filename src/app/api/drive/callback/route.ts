import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

function readEnv(req: NextRequest, key: string): string | undefined {
  if (process.env?.[key]) return String(process.env[key]).trim();

  const g = globalThis as any;
  if (g?.[key]) return String(g[key]).trim();
  if (g?.__env__?.[key]) return String(g.__env__[key]).trim();
  if (g?.process?.env?.[key]) return String(g.process.env[key]).trim();

  const reqAny = req as any;
  for (const sym of Object.getOwnPropertySymbols(reqAny)) {
    const val = reqAny[sym];
    if (val && typeof val === 'object') {
      if (val.env?.[key]) return String(val.env[key]).trim();
      if (val[key]) return String(val[key]).trim();
    }
  }

  return undefined;
}

function errorRedirect(origin: string, reason: string) {
  return NextResponse.redirect(
    `${origin}/?drive=error&reason=${encodeURIComponent(reason)}`
  );
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const error = req.nextUrl.searchParams.get('error');
  const origin = req.nextUrl.origin;

  if (error) {
    console.error('[drive/callback] oauth query error:', error);
    return errorRedirect(origin, `oauth_${error}`);
  }

  if (!code) {
    console.error('[drive/callback] missing authorization code');
    return errorRedirect(origin, 'missing_code');
  }

  const clientId = readEnv(req, 'GOOGLE_CLIENT_ID');
  const clientSecret = readEnv(req, 'GOOGLE_CLIENT_SECRET');
  const redirectUri =
    readEnv(req, 'GOOGLE_REDIRECT_URI') || `${origin}/api/drive/callback`;

  if (!clientId && !clientSecret) {
    console.error('[drive/callback] missing both clientId and clientSecret');
    return errorRedirect(origin, 'missing_id_and_secret');
  }
  if (!clientId) {
    console.error('[drive/callback] missing GOOGLE_CLIENT_ID');
    return errorRedirect(origin, 'missing_client_id');
  }
  if (!clientSecret) {
    console.error('[drive/callback] missing GOOGLE_CLIENT_SECRET');
    return errorRedirect(origin, 'missing_client_secret');
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    const tokens = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokens.access_token) {
      const googleErr = tokens?.error || `http_${tokenRes.status}`;
      console.error('[drive/callback] token exchange failed:', {
        status: tokenRes.status,
        redirectUri,
        tokens,
      });
      return errorRedirect(origin, `token_${googleErr}`);
    }

    const res = NextResponse.redirect(`${origin}/?drive=connected`);
    const isSecure = origin.startsWith('https://');

    res.cookies.set('nstudio_gdrive_access', tokens.access_token, {
      httpOnly: true,
      secure: isSecure,
      sameSite: 'lax',
      path: '/',
      maxAge: Number(tokens.expires_in || 3500),
    });

    if (tokens.refresh_token) {
      res.cookies.set('nstudio_gdrive_refresh', tokens.refresh_token, {
        httpOnly: true,
        secure: isSecure,
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
    }

    return res;
  } catch (err: any) {
    console.error('[drive/callback] exception:', err);
    return errorRedirect(origin, `exception_${err?.message || 'unknown'}`);
  }
}
