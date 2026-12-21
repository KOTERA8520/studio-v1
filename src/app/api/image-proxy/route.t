import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

const ALLOWED_HOSTS = new Set([
  'delivery-us1.bfl.ai',
  'delivery-eu1.bfl.ai',
  'api.bfl.ai',
  'images.unsplash.com',
]);

export async function GET(req: NextRequest) {
  const rawUrl = req.nextUrl.searchParams.get('url') || '';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: '잘못된 URL입니다.' }, { status: 400 });
  }

  if (parsed.protocol !== 'https:') {
    return NextResponse.json({ error: 'HTTPS URL만 허용됩니다.' }, { status: 400 });
  }

  const isAllowed =
    ALLOWED_HOSTS.has(parsed.hostname) || parsed.hostname.endsWith('.bfl.ai');
  if (!isAllowed) {
    return NextResponse.json({ error: '허용되지 않은 호스트입니다.' }, { status: 403 });
  }

  const upstream = await fetch(parsed.toString());
  if (!upstream.ok) {
    return NextResponse.json(
      { error: `이미지 프록시 실패 (${upstream.status})` },
      { status: upstream.status },
    );
  }

  const contentType = upstream.headers.get('content-type') || 'image/jpeg';
  const buf = await upstream.arrayBuffer();

  return new NextResponse(buf, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
