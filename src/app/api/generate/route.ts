import { NextResponse } from 'next/server';
import { deductPointsOrThrow } from '@/lib/point-ledger';
import { resolveApiEndpointAndKey } from '@/lib/ai-adapter';
import { PipelineStep, ModelTier, ApiKeyConfig } from '@/types/studio';

export const runtime = 'edge';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { step, tier, payload, keyConfig } = body as {
      step: PipelineStep;
      tier: ModelTier;
      payload: any;
      keyConfig: ApiKeyConfig;
    };

    const currentUserId = 'ADMIN_USER_01';
    const ledgerResult = await deductPointsOrThrow(currentUserId, step, tier, true);
    const { targetModel } = resolveApiEndpointAndKey(step, tier, keyConfig);

    let resultData = {};

    if (step === 'NOVEL') {
      resultData = {
        content: `[모델: ${targetModel}]\n[장르: ${payload.genre} | 주인공: ${payload.protagonistSetting}]\n[적용된 IF 변수: ${payload.ifEvent}]\n\n검은 도포 자락이 칼바람에 나부꼈다. 주인공은 오른쪽 눈 밑의 흉터를 쓸어내리며 눈앞의 적들을 응시했다. 이전 생과는 다른 선택, '${payload.ifEvent}'의 인과율이 지금 이 순간부터 무림의 역사를 새로 쓰고 있었다...`,
      };
    } else if (step === 'STORYBOARD') {
      resultData = {
        storyboards: Array.from({ length: 10 }, (_, idx) => ({
          id: `sb-${Date.now()}-${idx + 1}`,
          sceneNumber: idx + 1,
          cameraAngle: idx % 2 === 0 ? 'Low Angle, Medium Shot (9:16 Vertical)' : 'Extreme Close-up, Dynamic Tracking',
          narrationOrDialogue: `장면 #${idx + 1}: "${payload.ifEvent}" 변수에 따른 긴박한 대사 및 내레이션`,
          visualPrompt: `Vertical 9:16 aspect ratio, cinematic lighting, ${payload.protagonistSetting}, scene ${idx + 1} action pose, photorealistic, 8k`,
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
      const clipIdx = payload.clipIndex;
      resultData = {
        clipIndex: clipIdx,
        status: 'COMPLETED',
        videoUrl: `https://www.w3schools.com/html/mov_bbb.mp4#t=${clipIdx}`,
        usedModel: targetModel,
      };
    }

    return NextResponse.json({
      success: true,
      usedModel: targetModel,
      ledger: ledgerResult,
      data: resultData,
    });
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
