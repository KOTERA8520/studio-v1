import { NextRequest } from 'next/server';
import { POST as legacyGeneratePost } from '@/app/api/generate/route';
import {
  getVerifiedUserFromRequest,
  verifyChairmanRequest,
} from '@/lib/ensPoints';

export const runtime = 'edge';

const NOVEL_ALLOWED_STEPS = new Set([
  'OUTLINE',
  'WORLD_CHAR_PACKAGES',
  'SERIES_TITLES',
  'NOVEL',
  'ADD_CHARACTER',
  'SYNC_OUTLINE_CHAR',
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

  // 소설 본문 생성(NOVEL)만 서버 측 로그인/총감독 세션 필수 검증
  if (step === 'NOVEL') {
    const [userSession, isChairman] = await Promise.all([
      getVerifiedUserFromRequest(req),
      verifyChairmanRequest(req),
    ]);

    if (!userSession && !isChairman) {
      return Response.json(
        {
          success: false,
          needAuth: true,
          authUrl: '/api/drive/auth',
          error: '이 작업은 작업실 입장하신 후 이용하실 수 있습니다',
        },
        { status: 401 }
      );
    }
  }

  return legacyGeneratePost(req);
}
