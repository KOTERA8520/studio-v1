import { NextRequest } from 'next/server';
import { POST as legacyGeneratePost } from '@/app/api/generate/route';

export const runtime = 'edge';

const NOVEL_ALLOWED_STEPS = new Set([
  'OUTLINE',
  'WORLD_CHAR_PACKAGES',
  'SERIES_TITLES',
  'NOVEL',
]);

interface NovelRequestBody {
  step?: unknown;
}

export async function POST(req: NextRequest) {
  const body = (await req
    .clone()
    .json()
    .catch(() => ({}))) as NovelRequestBody | null;
  const step = typeof body?.step === 'string' ? body.step : '';
  if (!NOVEL_ALLOWED_STEPS.has(step)) {
    return Response.json(
      { success: false, error: `웹소설 라우터에서 허용되지 않는 step: ${step}` },
      { status: 400 }
    );
  }
  return legacyGeneratePost(req);
}
