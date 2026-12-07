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
  const clientId = getEnvVar('GOOGLE_CLIENT_ID');
  const redirectUri =
    getEnvVar('GOOGLE_REDIRECT_URI') ||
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
