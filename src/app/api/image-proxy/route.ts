import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

function isAllowedImageHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === 'bfl.ai' ||
    h.endsWith('.bfl.ai') ||
    h.endsWith('.replicate.delivery') ||
    h.endsWith('.fal.media') ||
    h === 'images.unsplash.com'
  );
}

export async function GET(req: NextRequest) {
  const rawUrl = req.nextUrl.searchParams.get('url') || '';
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: '잘못된 URL입니다.' }, { status: 400 });
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return NextResponse.json({ error: 'HTTP/HTTPS URL만 허용됩니다.' }, { status: 400 });
  }

  if (!isAllowedImageHost(parsed.hostname)) {
    return NextResponse.json(
      { error: `허용되지 않은 호스트입니다: ${parsed.hostname}` },
      { status: 403 },
    );
  }

  try {
    const upstream = await fetch(parsed.toString(), {
      headers: {
        Accept: 'image/*,*/*;q=0.8',
      },
    });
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
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'CDN-Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '프록시 요청 오류';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
