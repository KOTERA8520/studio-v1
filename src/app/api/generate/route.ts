import { NextResponse } from 'next/server';
import { deductPointsOrThrow } from '@/lib/point-ledger';
import { generateWithGemini, resolveApiEndpointAndKey } from '@/lib/ai-adapter';
import { ApiKeyConfig, ModelTier, PipelineStep } from '@/types/studio';

export const runtime = 'edge';

const HOOK_DEFAULT_TITLES = [
  '피 묻은 수트의 회귀자',
  '금단의 비급을 삼킨 밤',
  '배신당한 검선의 복수',
  '심연의 지배자 30부작',
];

function parseOutlineJson(rawText: string, totalChapters: number) {
  const cleaned = (rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const jsonStart = cleaned.indexOf('[');
  const jsonEnd = cleaned.lastIndexOf(']');

  if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
    const sliced = cleaned.slice(jsonStart, jsonEnd + 1);
    const parsed = JSON.parse(sliced);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return Array.from({ length: totalChapters }, (_, idx) => {
        const ch = idx + 1;
        const found =
          parsed.find((row: any) => Number(row?.chapter) === ch) || parsed[idx] || {};
        return {
          chapter: ch,
          title: String(found?.title || `제${ch}장`).trim(),
          summary: String(
            found?.summary || `제${ch}장 전개 및 핵심 갈등 사건`
          ).trim(),
        };
      });
    }
  }

  const lines = cleaned
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return Array.from({ length: totalChapters }, (_, idx) => {
    const ch = idx + 1;
    const matchedLine =
      lines.find((l) => l.startsWith(`${ch}장`) || l.startsWith(`제${ch}장`)) || '';
    const parts = matchedLine.split(/[:\-–|]/).map((p) => p.trim());
    return {
      chapter: ch,
      title: parts[1] || `제${ch}장`,
      summary: parts.slice(2).join(' ') || `제${ch}장 핵심 사건과 전환점`,
    };
  });
}

function parseTitleCandidates(rawText: string): string[] {
  const cleaned = (rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const jsonStart = cleaned.indexOf('[');
  const jsonEnd = cleaned.lastIndexOf(']');
  if (jsonStart !== -1 && jsonEnd !== -1 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1));
      if (Array.isArray(parsed)) {
        const list = parsed
          .map((item: any) =>
            typeof item === 'string'
              ? item.trim()
              : String(item?.title || '').trim()
          )
          .filter(Boolean)
          .slice(0, 4);
        if (list.length > 0) return list;
      }
    } catch {
      // fallback below
    }
  }

  const lines = cleaned
    .split('\n')
    .map((l) => l.replace(/^[\d.\-*•"'《》【】\[\]]+\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 4);

  if (lines.length > 0) return lines;
  return HOOK_DEFAULT_TITLES;
}

function escapeXmlText(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function getStylePalette(styleName: string): {
  bgStart: string;
  bgEnd: string;
  accent: string;
  badgeBg: string;
} {
  switch (styleName) {
    case '영화포스터':
      return { bgStart: '#0f172a', bgEnd: '#1e1b4b', accent: '#38bdf8', badgeBg: '#1d4ed8' };
    case '2D만화':
      return { bgStart: '#172554', bgEnd: '#0f172a', accent: '#facc15', badgeBg: '#ca8a04' };
    case '3D만화':
      return { bgStart: '#042f2e', bgEnd: '#0f172a', accent: '#2dd4bf', badgeBg: '#0d9488' };
    case '피규어캐릭터':
      return { bgStart: '#2e1065', bgEnd: '#0f172a', accent: '#e879f9', badgeBg: '#9333ea' };
    case '수채화':
      return { bgStart: '#1e3a5f', bgEnd: '#134e4a', accent: '#7dd3fc', badgeBg: '#0284c7' };
    case '유화':
      return { bgStart: '#451a03', bgEnd: '#1c1917', accent: '#fbbf24', badgeBg: '#b45309' };
    case '실사':
    default:
      return { bgStart: '#111827', bgEnd: '#090d16', accent: '#34d399', badgeBg: '#059669' };
  }
}

function createArtworkDataUrl(opts: {
  width: number;
  height: number;
  badgeText: string;
  titleText: string;
  subtitleText: string;
  styleName: string;
}): string {
  const palette = getStylePalette(opts.styleName);
  const badge = escapeXmlText(opts.badgeText.slice(0, 24));
  const title = escapeXmlText(opts.titleText.slice(0, 24));
  const sub1 = escapeXmlText(opts.subtitleText.slice(0, 28));
  const sub2 = escapeXmlText(opts.subtitleText.slice(28, 56));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${opts.width}" height="${opts.height}" viewBox="0 0 ${opts.width} ${opts.height}">
    <defs>
      <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="${palette.bgStart}"/>
        <stop offset="100%" stop-color="${palette.bgEnd}"/>
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#bgGrad)"/>
    <rect x="24" y="24" width="${opts.width - 48}" height="${opts.height - 48}" rx="18" fill="none" stroke="${palette.accent}" stroke-opacity="0.45" stroke-width="2"/>
    <circle cx="${opts.width * 0.5}" cy="${opts.height * 0.34}" r="${Math.min(opts.width, opts.height) * 0.16}" fill="${palette.accent}" fill-opacity="0.14" stroke="${palette.accent}" stroke-opacity="0.5" stroke-width="2"/>
    <rect x="44" y="48" width="${Math.min(opts.width - 88, 260)}" height="32" rx="8" fill="${palette.badgeBg}" fill-opacity="0.85"/>
    <text x="58" y="69" fill="#ffffff" font-family="sans-serif" font-size="14" font-weight="bold">${badge}</text>
    <text x="50%" y="${opts.height * 0.58}" dominant-baseline="middle" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="${opts.width < 400 ? 22 : 30}" font-weight="bold">${title}</text>
    <text x="50%" y="${opts.height * 0.68}" dominant-baseline="middle" text-anchor="middle" fill="${palette.accent}" font-family="sans-serif" font-size="15">${sub1}</text>
    <text x="50%" y="${opts.height * 0.74}" dominant-baseline="middle" text-anchor="middle" fill="#cbd5e1" font-family="sans-serif" font-size="13">${sub2}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function tryGenerateGeminiImageDataUrl(params: {
  apiKey?: string;
  tier: ModelTier;
  promptText: string;
  aspectRatio?: string;
}): Promise<{ dataUrl: string | null; modelUsed: string | null; reason: string }> {
  const apiKey =
    params.apiKey ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.NEXT_PUBLIC_GEMINI_API_KEY;

  if (!apiKey) {
    return {
      dataUrl: null,
      modelUsed: null,
      reason: 'API 키 미감지 · 시안 자동 표시 중',
    };
  }

  const candidateModels =
    params.tier === 'FLASH'
      ? ['gemini-2.5-flash-image', 'gemini-3-pro-image-preview']
      : ['gemini-3-pro-image-preview', 'gemini-2.5-flash-image'];

  let lastErrorNote = '이미지 모델 응답 없음';

  for (const modelName of candidateModels) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(
        apiKey
      )}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: params.promptText }],
            },
          ],
          generationConfig: {
            responseModalities: ['IMAGE'],
            ...(params.aspectRatio
              ? { imageConfig: { aspectRatio: params.aspectRatio } }
              : {}),
          },
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok) {
        lastErrorNote = `${modelName} (${res.status}) · 시안 표시 중`;
        continue;
      }

      const parts = json?.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        const inlineData = part?.inlineData || part?.inline_data;
        if (inlineData?.data) {
          const mimeType = inlineData?.mimeType || inlineData?.mime_type || 'image/png';
          return {
            dataUrl: `data:${mimeType};base64,${inlineData.data}`,
            modelUsed: modelName,
            reason: `${modelName} 생성 완료`,
          };
        }
      }
      lastErrorNote = `${modelName} 이미지 파트 미포함 · 시안 표시 중`;
    } catch {
      lastErrorNote = `${modelName} 호출 오류 · 시안 표시 중`;
      continue;
    }
  }

  return {
    dataUrl: null,
    modelUsed: null,
    reason: lastErrorNote,
  };
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: '요청 본문(JSON)이 비어 있거나 올바르지 않습니다.' },
        { status: 400 }
      );
    }

    const step: PipelineStep | 'OUTLINE' | 'SERIES_TITLES' | 'COVER_IMAGE' =
      body.step || 'NOVEL';
    const tier: ModelTier = body.tier || 'FLASH';
    const payload: Record<string, any> =
      body.payload && typeof body.payload === 'object' ? body.payload : {};
    const keyConfig: ApiKeyConfig =
      body.keyConfig && typeof body.keyConfig === 'object'
        ? body.keyConfig
        : { mode: 'SERVICE', userProvidedKey: '' };

    const currentUserId = 'ADMIN_USER_01';
    const billingStep: PipelineStep =
      step === 'OUTLINE' || step === 'SERIES_TITLES'
        ? 'NOVEL'
        : step === 'COVER_IMAGE'
        ? 'STORYBOARD_IMAGE'
        : step;

    const ledgerResult = await deductPointsOrThrow(
      currentUserId,
      billingStep,
      tier,
      true
    );
    const resolved = resolveApiEndpointAndKey(billingStep, tier, keyConfig);
    const targetModel = resolved?.targetModel || 'unknown-model';

    let resultData: Record<string, unknown> = {};

    if (step === 'OUTLINE') {
      const genre = payload.genre ?? '미지정';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';
      const ifEvent = payload.ifEvent ?? '미지정';
      const totalChapters =
        typeof payload.totalChapters === 'number' && payload.totalChapters >= 1
          ? payload.totalChapters
          : 30;
      const writtenChaptersCount =
        typeof payload.writtenChaptersCount === 'number' && payload.writtenChaptersCount >= 0
          ? payload.writtenChaptersCount
          : 0;
      const existingNovelContext =
        typeof payload.existingNovelContext === 'string'
          ? payload.existingNovelContext.trim()
          : '';
      const previousOutline = Array.isArray(payload.previousOutline)
        ? payload.previousOutline
        : [];
      const changeIntent =
        typeof payload.changeIntent === 'string' ? payload.changeIntent.trim() : '';

      const systemInstruction = `당신은 한국 상업 웹소설 시리즈 총괄 스토리 아키텍트입니다.
장면 나열이 아니라 기승전결, 위기 고조, 반전, 카타르시스, 복선 회수가 살아 있는 1장~${totalChapters}장(각 장 약 3분 영상 분량) 전체 스토리 설계도를 만드세요.
각 장마다 시청자/독자의 흥미를 끄는 제목(장 번호 없이 순수 제목만)과 1~2문장의 간결한 소개 멘트를 작성하세요.
이미 집필된 장이 있다면 해당 장까지의 흐름을 기정사실로 존중하고, 그 뒷장부터 ${totalChapters}장까지 앞 사건과 자연스럽게 이어지게 구성하세요.
반드시 순수 JSON 배열만 출력하세요. 마크다운 코드블록이나 설명 문장은 절대 포함하지 마세요.
출력 형식 예시:
[{"chapter":1,"title":"장 제목","summary":"핵심 사건과 갈등 한 줄 소개"}]`;

      const writtenNote =
        writtenChaptersCount > 0
          ? `\n[이미 진행 완료된 구간]: 제1장~제${writtenChaptersCount}장까지 집필됨. 이 구간의 맥락을 훼손하지 말고 제${writtenChaptersCount + 1}장 이후 전개를 자연스럽게 이어가세요.${
              existingNovelContext
                ? `\n[최근 집필 본문 발췌]:\n${existingNovelContext}`
                : ''
            }`
          : '';

      const intentNote = changeIntent
        ? `\n[이용자 지정 전개·변경 의도(최우선 반영)]: ${changeIntent}`
        : '';

      const regenerateNote =
        previousOutline.length > 0
          ? `\n[이전 설계도 참고(기존 흐름을 답습하지 말고 새로운 사건·전개·반전 방향으로 구성할 것)]:\n${previousOutline
              .slice(0, 15)
              .map((o: any) => `${o.chapter}장 ${o.title}: ${o.summary}`)
              .join('\n')}`
          : '';

      const userPrompt = `[장르]: ${genre}
[주인공 설정]: ${protagonistSetting}
[IF 시나리오 변수]: ${ifEvent}
[총 분량]: 1장~${totalChapters}장 (1장 = 약 3분 영상 분량)${writtenNote}${intentNote}${regenerateNote}

위 설정과 IF 변수, 그리고 지정된 전개 의도를 중심으로 1장부터 ${totalChapters}장까지 이야기 흐름이 드라마틱하게 이어지는 제목과 소개 멘트를 JSON 배열로 생성해 주세요.`;

      const generatedText = await generateWithGemini(
        targetModel,
        resolved.apiKey,
        systemInstruction,
        userPrompt
      );

      const outlines = parseOutlineJson(generatedText, totalChapters);
      resultData = { outlines };
    } else if (step === 'SERIES_TITLES') {
      const genre = payload.genre ?? '미지정';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';
      const ifEvent = payload.ifEvent ?? '미지정';
      const outlineSummary = payload.outlineSummary ?? '';

      const systemInstruction = `당신은 한국 탑티어 웹소설·웹툰·숏폼 드라마 제목 기획자입니다.
스크롤을 멈추게 만드는 강력한 후킹 타이틀 4개를 뽑아주세요.
작성 규칙:
- 4~12자 내외의 짧고 강렬한 명사구/서사형 타이틀 위주로 작성하세요.
- 밋밋한 설명문이나 "~연대기", "~이야기", "~30부작" 같은 상투적 표현은 피하세요.
- 금기, 반전, 몰락, 회귀, 각성, 배신, 비밀, 계급 전복 등 숏폼 썸네일·웹툰 표지·웹소설 첫인상에 꽂히는 단어를 살리세요.
- 반드시 순수 JSON 문자열 배열만 출력하세요. 예: ["제목1","제목2","제목3","제목4"]`;

      const userPrompt = `[장르]: ${genre}
[주인공 설정]: ${protagonistSetting}
[IF 시나리오 변수]: ${ifEvent}
[스토리 흐름]:
${outlineSummary}

위 설정과 서사를 바탕으로 웹소설·웹툰·숏폼 드라마에서 클릭을 부르는 초강력 후킹 타이틀 4개를 JSON 배열로만 출력해 주세요.`;

      const generatedText = await generateWithGemini(
        targetModel,
        resolved.apiKey,
        systemInstruction,
        userPrompt
      );

      resultData = {
        titles: parseTitleCandidates(generatedText),
      };
    } else if (step === 'COVER_IMAGE') {
      const genre = payload.genre ?? '미지정';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';
      const coverStyle = payload.coverStyle ?? '영화포스터';
      const seriesTitle = payload.seriesTitle ?? HOOK_DEFAULT_TITLES[0];
      const leadSummary = payload.leadSummary ?? '';

      const coverPrompt = `High-impact Korean web novel, webtoon, and short-form drama key visual cover in "${coverStyle}" style. Title mood: ${seriesTitle}. Genre: ${genre}. Protagonist: ${protagonistSetting}. Premise: ${leadSummary}. Vertical 3:4 portrait, dramatic rim lighting, intense atmosphere, clean artwork.`;

      const aiResult = await tryGenerateGeminiImageDataUrl({
        apiKey: resolved?.apiKey,
        tier,
        promptText: coverPrompt,
        aspectRatio: '3:4',
      });

      const imageUrl =
        aiResult.dataUrl ||
        createArtworkDataUrl({
          width: 450,
          height: 600,
          badgeText: `${coverStyle} · 후킹 표지`,
          titleText: seriesTitle,
          subtitleText: `${genre} | ${protagonistSetting}`,
          styleName: coverStyle,
        });

      resultData = {
        coverStyle,
        imageUrl,
        isAiGenerated: Boolean(aiResult.dataUrl),
        diagnosticReason: aiResult.reason,
        usedModel: aiResult.modelUsed || targetModel,
      };
    } else if (step === 'NOVEL') {
      const genre = payload.genre ?? '미지정';
      const seriesTitle = payload.seriesTitle ?? '';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';
      const ifEvent = payload.ifEvent ?? '미지정';
      const chapterNumber =
        typeof payload.chapterNumber === 'number' && payload.chapterNumber >= 1
          ? payload.chapterNumber
          : 1;
      const totalChapters =
        typeof payload.totalChapters === 'number' && payload.totalChapters >= 1
          ? payload.totalChapters
          : 30;
      const previousContent =
        typeof payload.previousContent === 'string' ? payload.previousContent.trim() : '';
      const chapterOutline =
        payload.chapterOutline && typeof payload.chapterOutline === 'object'
          ? payload.chapterOutline
          : null;
      const fullOutlineSummary =
        typeof payload.fullOutlineSummary === 'string' ? payload.fullOutlineSummary.trim() : '';

      const isContinuation = chapterNumber > 1 && previousContent.length > 0;

      const seriesTitleBlock = seriesTitle
        ? `[작품 전체 제목]: 《${seriesTitle}》`
        : '';

      const outlineBlock = chapterOutline
        ? `[이번 장 설계 가이드]: ${chapterOutline.chapter}장 "${chapterOutline.title}" — ${chapterOutline.summary}`
        : '';

      const seriesContextBlock = fullOutlineSummary
        ? `[전체 30장 스토리 뼈대(항상 전체 서사 방향을 의식하며 집필할 것)]:\n${fullOutlineSummary}`
        : '';

      const systemInstruction = `당신은 한국 상업 웹소설 작가이자 3분 숏폼/미드폼 영상 스토리텔러입니다.
각 장은 영상 변환 기준으로 약 3분 분량(총 ${totalChapters}장 · 약 ${totalChapters * 3}분 구성 중 제${chapterNumber}장)에 맞춰 장면 전환, 대사, 긴장감, 다음 장으로 이어지는 훅을 속도감 있고 밀도 있게 집필하세요.
반드시 직전 장의 사건·인물 상태(제공된 경우)와 전체 30장 스토리 뼈대의 흐름·복선·방향성을 함께 인식하면서 이야기가 어긋나지 않게 쓰세요.
절대 지켜야 할 출력 규칙:
- 오직 소설 본문만 출력하세요.
- 머리말, 장 제목, 요약, 작가의 말, 글자 수 계산, 설정 점검 메모, 구분선(---) 등 본문 외의 모든 텍스트는 절대 출력하지 마세요.`;

      const userPrompt = isContinuation
        ? `${seriesTitleBlock}
[장르]: ${genre}
[주인공 설정]: ${protagonistSetting}
[적용된 IF 변수]: ${ifEvent}
[현재 진행]: 제${chapterNumber}장 / 총 ${totalChapters}장 (1장 = 약 3분 영상 분량)
${outlineBlock}
${seriesContextBlock}

[직전 장 내용]:
${previousContent}

위 직전 장의 마지막 상황, 사건 흐름, 인물 감정과 설정·IF 변수·이번 장 설계 가이드·전체 30장 뼈대를 함께 반영하여 제${chapterNumber}장 분량(약 3분 영상 분량)을 생생하게 집필해 주세요. 사족 없이 소설 본문만 바로 출력하세요.`
        : `${seriesTitleBlock}
[장르]: ${genre}
[주인공 설정]: ${protagonistSetting}
[적용된 IF 변수]: ${ifEvent}
[현재 진행]: 제${chapterNumber}장 / 총 ${totalChapters}장 (1장 = 약 3분 영상 분량)
${outlineBlock}
${seriesContextBlock}

위 설정과 IF 변수, 이번 장 설계 가이드, 그리고 전체 30장 스토리 뼈대의 큰 방향이 실제 사건과 갈등, 인물 행동에 뚜렷하게 반영되도록 제${chapterNumber}장 분량(약 3분 영상 분량)의 본문을 생생하게 집필해 주세요. 사족 없이 소설 본문만 바로 출력하세요.`;

      const generatedText = await generateWithGemini(
        targetModel,
        resolved.apiKey,
        systemInstruction,
        userPrompt
      );

      resultData = {
        content: generatedText,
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
      const visualPrompt = payload.visualPrompt || '';
      const genre = payload.genre || '스토리';
      const protagonistSetting = payload.protagonistSetting || '';

      const aiResult = await tryGenerateGeminiImageDataUrl({
        apiKey: resolved?.apiKey,
        tier,
        promptText: `${visualPrompt}. Vertical 9:16 storyboard keyframe.`,
        aspectRatio: '9:16',
      });

      const imageUrl =
        aiResult.dataUrl ||
        createArtworkDataUrl({
          width: 360,
          height: 640,
          badgeText: `콘티 #${sceneNum} · ${tier}`,
          titleText: `장면 #${sceneNum}`,
          subtitleText: protagonistSetting || genre,
          styleName: '영화포스터',
        });

      resultData = {
        sceneNumber: sceneNum,
        imageUrl,
        isAiGenerated: Boolean(aiResult.dataUrl),
        diagnosticReason: aiResult.reason,
        usedModel: aiResult.modelUsed || targetModel,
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
