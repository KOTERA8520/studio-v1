import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
}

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

function debugFail(step: string, detail: Record<string, unknown>) {
  return NextResponse.json(
    {
      ok: false,
      step,
      ...detail,
    },
    { status: 500 }
  );
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const error = req.nextUrl.searchParams.get('error');
  const origin = req.nextUrl.origin;

  if (error) {
    return debugFail('oauth_query_error', { error });
  }

  if (!code) {
    return NextResponse.redirect(`${origin}/api/drive/auth`);
  }

  const clientId = readEnv(req, ['GOOGLE_CLIENT_ID', 'GDRIVE_CLIENT_ID']);
  const clientSecret = readEnv(req, [
    'GOOGLE_CLIENT_SECRET',
    'GDRIVE_CLIENT_SECRET',
    'GOOGLE_OAUTH_SECRET',
  ]);
  const redirectUri =
    readEnv(req, ['GOOGLE_REDIRECT_URI', 'GDRIVE_REDIRECT_URI']) ||
    `${origin}/api/drive/callback`;

  if (!clientId || !clientSecret) {
    return debugFail('missing_google_env', {
      hasClientId: Boolean(clientId),
      hasClientSecret: Boolean(clientSecret),
      redirectUri,
    });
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

    const tokens = (await tokenRes.json().catch(() => ({}))) as GoogleTokenResponse;
    if (!tokenRes.ok || !tokens.access_token) {
      return debugFail('google_token_exchange_failed', {
        status: tokenRes.status,
        redirectUri,
        googleError: tokens.error || null,
        googleErrorDescription: tokens.error_description || null,
      });
    }

    const res = NextResponse.redirect(`${origin}/?drive=connected`);
    const isSecure = origin.startsWith('https://');
    const maxAge = Number(tokens.expires_in || 3500);

    res.cookies.set('nstudio_gdrive_access', tokens.access_token, {
      httpOnly: true,
      secure: isSecure,
      sameSite: 'lax',
      path: '/',
      maxAge,
    });

    res.cookies.set('nstudio_drive_token', tokens.access_token, {
      httpOnly: true,
      secure: isSecure,
      sameSite: 'lax',
      path: '/',
      maxAge,
    });

    if (tokens.refresh_token) {
      const refreshMaxAge = 60 * 60 * 24 * 30;
      res.cookies.set('nstudio_gdrive_refresh', tokens.refresh_token, {
        httpOnly: true,
        secure: isSecure,
        sameSite: 'lax',
        path: '/',
        maxAge: refreshMaxAge,
      });

      res.cookies.set('nstudio_drive_refresh_token', tokens.refresh_token, {
        httpOnly: true,
        secure: isSecure,
        sameSite: 'lax',
        path: '/',
        maxAge: refreshMaxAge,
      });
    }

    return res;
  } catch (err: any) {
    return debugFail('token_fetch_exception', {
      message: err?.message || String(err),
    });
  }
}
