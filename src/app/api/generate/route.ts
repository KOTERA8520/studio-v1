import { NextResponse } from 'next/server';
import { deductPointsOrThrow } from '@/lib/point-ledger';
import { resolveApiEndpointAndKey } from '@/lib/ai-adapter';
import { PipelineStep, ModelTier, ApiKeyConfig } from '@/types/studio';

export const runtime = 'edge';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: '요청 본문(JSON)이 비어 있거나 올바르지 않습니다.' },
        { status: 400 }
      );
    }

    const step: PipelineStep = body.step || 'NOVEL';
    const tier: ModelTier = body.tier || 'FLASH';
    const payload: Record<string, any> = body.payload && typeof body.payload === 'object' ? body.payload : {};
    const keyConfig: ApiKeyConfig =
      body.keyConfig && typeof body.keyConfig === 'object'
        ? body.keyConfig
        : { mode: 'SERVICE', userProvidedKey: '' };

    const currentUserId = 'ADMIN_USER_01';
    const ledgerResult = await deductPointsOrThrow(currentUserId, step, tier, true);
    const resolved = resolveApiEndpointAndKey(step, tier, keyConfig);
    const targetModel = resolved?.targetModel || 'unknown-model';

    let resultData: Record<string, unknown> = {};

    if (step === 'NOVEL') {
      const genre = payload.genre ?? '미지정';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';
      const ifEvent = payload.ifEvent ?? '미지정';

      resultData = {
        content: `[모델: ${targetModel}]\n[장르: ${genre} | 주인공: ${protagonistSetting}]\n[적용된 IF 변수: ${ifEvent}]\n\n검은 도포 자락이 칼바람에 나부꼈다. 주인공은 오른쪽 눈 밑의 흉터를 쓸어내리며 눈앞의 적들을 응시했다. 이전 생과는 다른 선택, '${ifEvent}'의 인과율이 지금 이 순간부터 무림의 역사를 새로 쓰고 있었다...`,
      };
    } else if (step === 'STORYBOARD') {
      const ifEvent = payload.ifEvent ?? '미지정';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';

      resultData = {
        storyboards: Array.from({ length: 10 }, (_, idx) => ({
          id: `sb-${Date.now()}-${idx + 1}`,
          sceneNumber: idx + 1,
          cameraAngle:
            idx % 2 === 0 ? 'Low Angle, Medium Shot (9:16 Vertical)' : 'Extreme Close-up, Dynamic Tracking',
          narrationOrDialogue: `장면 #${idx + 1}: "${ifEvent}" 변수에 따른 긴박한 대사 및 내레이션`,
          visualPrompt: `Vertical 9:16 aspect ratio, cinematic lighting, ${protagonistSetting}, scene ${idx + 1} action pose, photorealistic, 8k`,
          referenceImageUrl: '',
          imageStatus: 'IDLE',
          usedTier: tier,
        })),
      };
    } else if (step === 'STORYBOARD_IMAGE') {
      const sceneNum = payload.sceneNumber || 1;
      const encodedText = encodeURIComponent(`Scene #${sceneNum} (${tier})`);
      resultData = {
        sceneNumber: sceneNum,
        imageUrl: `https://placehold.co/540x960/0f172a/38bdf8.png?text=${encodedText}`,
        usedModel: targetModel,
      };
    } else if (step === 'VIDEO_SINGLE') {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const clipIdx = payload.clipIndex ?? 0;
      resultData = {
        clipIndex: clipIdx,
        status: 'COMPLETED',
        videoUrl: `https://www.w3schools.com/html/mov_bbb.mp4#t=${clipIdx}`,
        usedModel: targetModel,
      };
    } else {
      return NextResponse.json(
        { success: false, error: `지원하지 않는 단계(step)입니다: ${String(step)}` },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      usedModel: targetModel,
      ledger: ledgerResult,
      data: resultData,
    });
  } catch (error: any) {
    const message = error?.message || '알 수 없는 서버 오류가 발생했습니다.';
    return NextResponse.json(
      {
        success: false,
        error: message,
        stack: error?.stack || null,
      },
      { status: 500 }
    );
  }
}
