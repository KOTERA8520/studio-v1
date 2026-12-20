import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

interface StoryboardStubBody {
  chapterNumber?: unknown;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as StoryboardStubBody | null;
  const chapterNumber =
    typeof body?.chapterNumber === 'number' ? body.chapterNumber : 1;
  return NextResponse.json(
    {
      success: false,
      stub: true,
      stage: 'STORYBOARD',
      message: '콘티·시나리오 라우터 스텁입니다. (1콘티=5시트/9:16/15컷 계약 대기)',
      receivedChapter: chapterNumber,
    },
    { status: 501 }
  );
}
