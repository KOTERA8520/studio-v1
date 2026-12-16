import { NextResponse } from 'next/server';

export async function GET() {
  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: 'OPENROUTER_API_KEY가 설정되지 않았습니다.' },
      { status: 500 }
    );
  }

  try {
    const res = await fetch('https://openrouter.ai/api/v1/credits', {
      headers: {
        'Authorization': `Bearer ${apiKey}`,
      },
      // 잔액 캐시 방지 (실시간 반영)
      cache: 'no-store',
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: `OpenRouter 통신 실패 (${res.status})` },
        { status: res.status }
      );
    }

    const json = await res.json();
    // OpenRouter 규격: total_credits - total_usage = 잔여 크레딧
    const { total_credits, total_usage } = json.data;
    const remaining = total_credits - total_usage;

    return NextResponse.json({ remaining });
  } catch (err: any) {
    return NextResponse.json(
      { error: err.message || '서버 내부 오류' },
      { status: 500 }
    );
  }
}
