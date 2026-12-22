import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

interface GoogleTokenResponse {
  access_token?: string;
  scope?: string;
  refresh_token?: string;
  id_token?: string;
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

function resolveSharedCookieDomain(req: NextRequest): string | undefined {
  const host = (req.nextUrl.hostname || '').toLowerCase();
  if (host === 'kotera.or.kr' || host.endsWith('.kotera.or.kr')) {
    return '.kotera.or.kr';
  }
  return undefined;
}

function isSafeRedirectTarget(target: string | undefined, origin: string): boolean {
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

async function signUserEmailToken(email: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`USER_EMAIL:${email}`) as BufferSource);
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchGoogleProfile(
  accessToken: string,
  idToken?: string
): Promise<{ nickname: string; email: string }> {
  let nickname = '';
  let email = '';
  try {
    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (userRes.ok) {
      const info: any = await userRes.json().catch(() => null);
      const rawName = String(info?.name || info?.given_name || '').trim();
      const rawEmail = String(info?.email || '').trim().toLowerCase();
      if (rawName) nickname = rawName.slice(0, 30);
      if (rawEmail && rawEmail.includes('@')) email = rawEmail;
    }
  } catch {
    // fallback below
  }

  if ((!nickname || !email) && idToken) {
    try {
      const payloadB64 = idToken.split('.')[1];
      if (payloadB64) {
        const normalized = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
        const pad = normalized.length % 4;
        const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
        const bin = atob(padded);
        const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const jsonStr = new TextDecoder('utf-8').decode(bytes);
        const parsed: any = JSON.parse(jsonStr);
        if (!nickname) {
          const rawName = String(parsed?.name || parsed?.given_name || '').trim();
          if (rawName) nickname = rawName.slice(0, 30);
        }
        if (!email) {
          const rawEmail = String(parsed?.email || '').trim().toLowerCase();
          if (rawEmail && rawEmail.includes('@')) email = rawEmail;
        }
      }
    } catch {
      // ignore
    }
  }

  return { nickname: nickname || '회원님', email };
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const error = req.nextUrl.searchParams.get('error');
  const stateParam = req.nextUrl.searchParams.get('state') || '';
  const origin = req.nextUrl.origin;
  const cookieStore = await cookies();
  const savedReturnTo = cookieStore.get('nstudio_drive_return_to')?.value;

  let redirectDest = `${origin}/?drive=connected`;
  if (stateParam) {
    try {
      const decoded = decodeURIComponent(stateParam);
      if (decoded.startsWith('http')) {
        if (isSafeRedirectTarget(decoded, origin)) {
          redirectDest = decoded;
        }
      } else if (decoded.startsWith('/')) {
        redirectDest = `${origin}${decoded}`;
      }
    } catch {
      // ignore
    }
  } else if (savedReturnTo && isSafeRedirectTarget(savedReturnTo, origin)) {
    redirectDest = savedReturnTo;
  }

  if (error) {
    return debugFail('oauth_query_error', { error });
  }

  if (!code) {
    const authRedirect = new URL(`${origin}/api/drive/auth`);
    if (redirectDest) {
      authRedirect.searchParams.set('returnTo', redirectDest);
    }
    return NextResponse.redirect(authRedirect.toString());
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

    const profile = await fetchGoogleProfile(
      tokens.access_token,
      tokens.id_token
    );
    const nickname = profile.nickname;

    const hasDriveScope = String(tokens.scope || '').includes('drive');
    const finalUrl = new URL(redirectDest);
    finalUrl.searchParams.set('drive', hasDriveScope ? 'connected' : 'partial_no_drive');

    const res = NextResponse.redirect(finalUrl.toString());
    const isSecure = finalUrl.protocol === 'https:' || origin.startsWith('https://');
    const cookieDomain = resolveSharedCookieDomain(req);
    const maxAge = Number(tokens.expires_in || 3500);
    const persistentMaxAge = 60 * 60 * 24 * 30;

    const cookieOptions: {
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
      maxAge,
    };

    if (cookieDomain) {
      cookieOptions.domain = cookieDomain;
    }

    if (hasDriveScope) {
      res.cookies.set('nstudio_gdrive_access', tokens.access_token, cookieOptions);
      res.cookies.set('nstudio_drive_token', tokens.access_token, cookieOptions);
    } else {
      res.cookies.set('nstudio_gdrive_access', '', { ...cookieOptions, maxAge: 0 });
      res.cookies.set('nstudio_drive_token', '', { ...cookieOptions, maxAge: 0 });
    }

    res.cookies.set('nstudio_user_name', encodeURIComponent(nickname), {
      ...cookieOptions,
      maxAge: persistentMaxAge,
    });

    if (profile.email) {
      const emailSignSecret =
        readEnv(req, ['CHAIRMAN_COOKIE_SECRET', 'GOOGLE_CLIENT_SECRET', 'GDRIVE_CLIENT_SECRET']) ||
        clientSecret;
      const emailSig = await signUserEmailToken(profile.email, emailSignSecret);
      res.cookies.set('nstudio_user_email', profile.email, {
        ...cookieOptions,
        maxAge: persistentMaxAge,
      });
      res.cookies.set('nstudio_user_email_sig', emailSig, {
        ...cookieOptions,
        maxAge: persistentMaxAge,
      });
    }

    if (hasDriveScope && tokens.refresh_token) {
      res.cookies.set('nstudio_gdrive_refresh', tokens.refresh_token, {
        ...cookieOptions,
        maxAge: persistentMaxAge,
      });

      res.cookies.set('nstudio_drive_refresh_token', tokens.refresh_token, {
        ...cookieOptions,
        maxAge: persistentMaxAge,
      });
    }

    return res;
  } catch (err: any) {
    return debugFail('token_fetch_exception', {
      message: err?.message || String(err),
    });
  }
}
