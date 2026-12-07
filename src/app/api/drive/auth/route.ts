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

export async function GET(req: NextRequest) {
  const clientId = readEnv(req, 'GOOGLE_CLIENT_ID');
  const redirectUri =
    readEnv(req, 'GOOGLE_REDIRECT_URI') ||
    `${req.nextUrl.origin}/api/drive/callback`;

  if (!clientId) {
    return NextResponse.json(
      { success: false, error: 'GOOGLE_CLIENT_ID 환경변수가 설정되지 않았습니다.' },
      { status: 500 }
    );
  }

  const projectState = req.nextUrl.searchParams.get('state') || 'NSTUDIO';

  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/drive.file');
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');
  authUrl.searchParams.set('state', projectState);

  return NextResponse.redirect(authUrl.toString());
}
