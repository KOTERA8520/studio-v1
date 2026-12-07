import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

function getEnvVar(key: string): string | undefined {
  const fromProcess = process.env?.[key];
  if (fromProcess) return fromProcess;
  try {
    const g = globalThis as any;
    return g?.__env__?.[key] || g?.process?.env?.[key];
  } catch {
    return undefined;
  }
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const error = req.nextUrl.searchParams.get('error');
  const origin = req.nextUrl.origin;

  if (error || !code) {
    return NextResponse.redirect(`${origin}/?drive=error`);
  }

  const clientId = getEnvVar('GOOGLE_CLIENT_ID');
  const clientSecret = getEnvVar('GOOGLE_CLIENT_SECRET');
  const redirectUri =
    getEnvVar('GOOGLE_REDIRECT_URI') || `${origin}/api/drive/callback`;

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(`${origin}/?drive=error`);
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

    const tokens = await tokenRes.json();
    if (!tokenRes.ok || !tokens.access_token) {
      return NextResponse.redirect(`${origin}/?drive=error`);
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
  } catch {
    return NextResponse.redirect(`${origin}/?drive=error`);
  }
}
