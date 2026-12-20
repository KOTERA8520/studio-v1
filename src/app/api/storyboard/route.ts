import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  return NextResponse.json(
    {
      success: false,
      stub: true,
      stage: 'STORYBOARD',
      message: '콘티·시나리오 라우터 스텁입니다. (1콘티=5시트/9:16/15컷 계약 대기)',
      receivedChapter: body?.chapterNumber ?? 1,
    },
    { status: 501 }
  );
}
