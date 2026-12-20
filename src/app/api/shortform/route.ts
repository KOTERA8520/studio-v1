import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

interface ShortformStubBody {
  unitIndex?: unknown;
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as ShortformStubBody | null;
  const unitIndex = typeof body?.unitIndex === 'number' ? body.unitIndex : 1;
  return NextResponse.json(
    {
      success: false,
      stub: true,
      stage: 'VIDEO',
      message: '숏폼영상 라우터 스텁입니다. (60초×3 큐 계약 대기)',
      receivedUnitIndex: unitIndex,
    },
    { status: 501 }
  );
}
