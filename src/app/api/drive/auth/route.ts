import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

export async function GET(req: NextRequest) {
  const fromProcess = process.env.GOOGLE_CLIENT_ID;
  const fromGlobal = (globalThis as any)?.GOOGLE_CLIENT_ID;
  const fromGlobalEnv = (globalThis as any)?.__env__?.GOOGLE_CLIENT_ID;

  return NextResponse.json({
    hasProcessEnv: Boolean(fromProcess),
    processEnvPrefix: fromProcess ? fromProcess.slice(0, 12) : null,
    hasGlobal: Boolean(fromGlobal),
    hasGlobalEnv: Boolean(fromGlobalEnv),
    processEnvKeysSample: Object.keys(process.env || {}).slice(0, 30),
  });
}
