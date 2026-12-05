import { NextResponse } from 'next/server';
import { deductPointsOrThrow } from '@/lib/point-ledger';
import { generateWithGemini, resolveApiEndpointAndKey } from '@/lib/ai-adapter';
import { ApiKeyConfig, ModelTier, PipelineStep } from '@/types/studio';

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
    const payload: Record<string, any> =
      body.payload && typeof body.payload === 'object' ? body.payload : {};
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

      const systemInstruction = `당신은 한국 상업 웹소설 작가입니다.
독자가 몰입할 수 있도록 각 장 분량을 약 3분 내외 분량(공백 포함 약 900~1,200자 내외, 총 30장·90분 구성 중 한 장)으로 속도감 있고 밀도 있게 집필하세요.
장황한 늘어짐이나 중복 묘사는 줄이되, 핵심 사건, 대사, 긴장감, 다음 장으로 이어지는 마무리까지 완결감 있게 작성하세요.
불필요한 메타 설명이나 머리말은 생략하고 본문에 집중하세요.`;

      const userPrompt = `[장르]: ${genre}
[주인공 설정]: ${protagonistSetting}
[적용된 IF 변수]: ${ifEvent}

위 설정과 IF 변수가 실제 사건과 갈등, 인물 행동에 뚜렷하게 반영되도록 약 3분 분량(약 900~1,200자)의 본문을 생생하게 작성해 주세요.`;

      const generatedText = await generateWithGemini(
        targetModel,
        resolved.apiKey,
        systemInstruction,
        userPrompt
      );

      resultData = {
        content: `[제1장 - 버전 v1.1]\n[모델: ${targetModel}]\n[장르: ${genre} | 주인공: ${protagonistSetting}]\n[적용된 IF 변수: ${ifEvent}]\n\n${generatedText}`,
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
