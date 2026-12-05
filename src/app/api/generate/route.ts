import { NextResponse } from 'next/server';
import { deductPointsOrThrow } from '@/lib/point-ledger';
import { generateWithGemini, resolveApiEndpointAndKey } from '@/lib/ai-adapter';
import { ApiKeyConfig, ModelTier, PipelineStep } from '@/types/studio';

export const runtime = 'edge';

const HOOK_DEFAULT_TITLES = [
  '피 묻은 수트의 회귀자',
  '금단의 비급을 삼킨 밤',
  '배신당한 검선의 복수',
  '심연의 지배자',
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

function parseWorldAndCharacters(rawText: string, genre: string, protagonist: string) {
  const cleaned = (rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const objStart = cleaned.indexOf('{');
  const objEnd = cleaned.lastIndexOf('}');
  if (objStart !== -1 && objEnd !== -1 && objEnd > objStart) {
    try {
      const parsed = JSON.parse(cleaned.slice(objStart, objEnd + 1));
      const worldviews = Array.isArray(parsed?.worldviews)
        ? parsed.worldviews.slice(0, 4).map((w: any, i: number) => ({
            id: String(w?.id || `world-${i + 1}`),
            title: String(w?.title || `세계관 후보 ${i + 1}`).trim(),
            era: String(w?.era || '미지정 시대').trim(),
            environment: String(w?.environment || '미지정 배경/환경').trim(),
            valuesAndEthos: String(w?.valuesAndEthos || '미지정 가치관').trim(),
            goalAndRule: String(w?.goalAndRule || '미지정 추구·규칙').trim(),
          }))
        : [];

      const characterSheets = Array.isArray(parsed?.characterSheets)
        ? parsed.characterSheets.slice(0, 4).map((cs: any, i: number) => ({
            id: String(cs?.id || `char-sheet-${i + 1}`),
            title: String(cs?.title || `캐릭터 조합 ${i + 1}`).trim(),
            characters: Array.isArray(cs?.characters)
              ? cs.characters.map((ch: any, cIdx: number) => ({
                  name: String(ch?.name || `인물 ${cIdx + 1}`).trim(),
                  role: String(ch?.role || '등장인물').trim(),
                  ageGender: String(ch?.ageGender || '미상').trim(),
                  job: String(ch?.job || '미상').trim(),
                  appearanceAndExpression: String(
                    ch?.appearanceAndExpression || protagonist
                  ).trim(),
                  personality: String(ch?.personality || '냉철하고 결단력 있음').trim(),
                  tasteAndDesire: String(ch?.tasteAndDesire || '진실과 생존').trim(),
                }))
              : [],
          }))
        : [];

      if (worldviews.length > 0 && characterSheets.length > 0) {
        return { worldviews, characterSheets };
      }
    } catch {
      // fallback below
    }
  }

  return {
    worldviews: [
      {
        id: 'world-1',
        title: `${genre} · 비밀과 금기의 질서`,
        era: '혼돈과 각성이 교차하는 전환기',
        environment: '폐쇄된 문파와 도심의 어두운 이면이 공존하는 공간',
        valuesAndEthos: '힘과 정보의 독점이 계급을 가르는 세계',
        goalAndRule: '약속된 금기를 깨는 순간 되돌릴 수 없는 대가를 치름',
      },
      {
        id: 'world-2',
        title: '그림자 권력이 지배하는 이중 세계',
        era: '겉으로는 평온하나 이면에서 세력 다툼이 치열한 시기',
        environment: '고층 빌딩과 지하 밀실, 고대 유적이 얽힌 무대',
        valuesAndEthos: '배신과 거래가 일상화된 생존 논리',
        goalAndRule: '진실을 쥔 자가 판을 뒤집는다',
      },
      {
        id: 'world-3',
        title: '운명 회귀의 궤도',
        era: '과거의 실패가 반복되기 직전의 분기점',
        environment: '익숙하지만 위험이 도사린 익숙한 거점들',
        valuesAndEthos: '미래의 기억을 무기로 삼는 냉혹한 계산',
        goalAndRule: '핵심 인물의 선택 하나가 전체 결말을 바꿈',
      },
    ],
    characterSheets: [
      {
        id: 'char-1',
        title: '냉철한 검객과 비밀을 쥔 조력자',
        characters: [
          {
            name: '주인공',
            role: '주연 · 회귀자',
            ageGender: '20대 초반 · 남성',
            job: '검사',
            appearanceAndExpression: protagonist,
            personality: '말수가 적고 위기에서도 흔들리지 않는 침착함',
            tasteAndDesire: '차갑게 식은 차, 빼앗긴 진실과 복수의 완성',
          },
          {
            name: '서연화',
            role: '핵심 조력자/변수',
            ageGender: '20대 중반 · 여성',
            job: '정보상 겸 의술사',
            appearanceAndExpression: '날카로운 눈매와 여운을 남기는 미소',
            personality: '계산적이지만 신념이 확고함',
            tasteAndDesire: '희귀한 약초와 판을 흔드는 비밀',
          },
        ],
      },
      {
        id: 'char-2',
        title: '오만한 권력자와 배신자 구도',
        characters: [
          {
            name: '주인공',
            role: '주연 · 반격자',
            ageGender: '20대 초반 · 남성',
            job: '검사',
            appearanceAndExpression: protagonist,
            personality: '겉은 절제되어 있으나 내면에 뜨거운 칼날을 품음',
            tasteAndDesire: '조용한 밤, 가면을 벗기는 순간의 카타르시스',
          },
          {
            name: '진무혁',
            role: '적대 세력 핵심',
            ageGender: '30대 초반 · 남성',
            job: '문파 후계자',
            appearanceAndExpression: '화려한 차림과 오만하고 여유로운 표정',
            personality: '자존심이 강하고 약점을 감추려 함',
            tasteAndDesire: '절대 권력과 굴복',
          },
        ],
      },
      {
        id: 'char-3',
        title: '사부의 유산과 엇갈린 제자들',
        characters: [
          {
            name: '주인공',
            role: '주연 · 계승자',
            ageGender: '20대 초반 · 남성',
            job: '검사',
            appearanceAndExpression: protagonist,
            personality: '원칙을 지키면서도 필요한 순간엔 비정해짐',
            tasteAndDesire: '낡은 검집과 스승이 남긴 마지막 진실',
          },
          {
            name: '강도진',
            role: '라이벌',
            ageGender: '20대 중반 · 남성',
            job: '수석 제자',
            appearanceAndExpression: '단정한 외모와 조급함이 스친 눈빛',
            personality: '인정받고 싶은 욕망이 큼',
            tasteAndDesire: '최고의 자리와 정통성',
          },
        ],
      },
    ],
  };
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
      reason: 'API 키가 설정되지 않아 이미지 생성을 호출할 수 없습니다.',
    };
  }

  const candidateModels =
    params.tier === 'FLASH'
      ? ['gemini-2.5-flash-image', 'gemini-3-pro-image-preview']
      : ['gemini-3-pro-image-preview', 'gemini-2.5-flash-image'];

  let hitRateLimit = false;
  let lastReason = '이미지 모델 응답을 가져오지 못했습니다.';

  for (const modelName of candidateModels) {
    for (let attempt = 1; attempt <= 2; attempt++) {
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
        if (res.status === 429) {
          hitRateLimit = true;
          lastReason = `${modelName} 호출 한도 초과(429) · 잠시 후 다시 시도해 주세요.`;
          if (attempt < 2) {
            await sleep(900);
            continue;
          }
          break;
        }

        if (!res.ok) {
          lastReason = `${modelName} 응답 오류 (${res.status})`;
          break;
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
        lastReason = `${modelName} 이미지 데이터가 비어 있습니다.`;
        break;
      } catch {
        lastReason = `${modelName} 네트워크 호출 오류`;
        break;
      }
    }
  }

  return {
    dataUrl: null,
    modelUsed: null,
    reason: hitRateLimit
      ? '이미지 생성 모델 호출 한도(429)에 도달했습니다. 잠시 후 다시 시도해 주세요.'
      : lastReason,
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

    const step:
      | PipelineStep
      | 'OUTLINE'
      | 'SERIES_TITLES'
      | 'WORLD_AND_CHARACTERS'
      | 'COVER_IMAGE' = body.step || 'NOVEL';
    const tier: ModelTier = body.tier || 'FLASH';
    const payload: Record<string, any> =
      body.payload && typeof body.payload === 'object' ? body.payload : {};
    const keyConfig: ApiKeyConfig =
      body.keyConfig && typeof body.keyConfig === 'object'
        ? body.keyConfig
        : { mode: 'SERVICE', userProvidedKey: '' };

    const currentUserId = 'ADMIN_USER_01';
    const billingStep: PipelineStep =
      step === 'OUTLINE' || step === 'SERIES_TITLES' || step === 'WORLD_AND_CHARACTERS'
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
    } else if (step === 'WORLD_AND_CHARACTERS') {
      const genre = payload.genre ?? '미지정';
      const seriesTitle = payload.seriesTitle ?? '';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';
      const ifEvent = payload.ifEvent ?? '미지정';
      const outlineSummary = payload.outlineSummary ?? '';

      const systemInstruction = `당신은 한국 웹소설·웹툰·숏폼 드라마의 세계관 및 캐릭터 시트 설계자입니다.
확정된 30장 뼈대에 어울리는 세계관 후보 3~4개와 캐릭터 시트 후보 3~4개를 생성하세요.
- 세계관 후보 각 항목에는 title(후보 제목), era(시대), environment(배경/환경), valuesAndEthos(가치관), goalAndRule(추구하는 바와 세계관 규칙)을 포함하세요.
- 캐릭터 시트 후보 각 항목에는 title(조합 제목)과 characters 배열(각 인물마다 name, role, ageGender, job, appearanceAndExpression, personality, tasteAndDesire)을 포함하세요.
반드시 순수 JSON 객체만 출력하세요. 마크다운 코드블록은 쓰지 마세요.`;

      const userPrompt = `[장르]: ${genre}
[작품 제목]: ${seriesTitle}
[주인공 기본 설정]: ${protagonistSetting}
[IF 변수]: ${ifEvent}
[1~30장 뼈대 요약]:
${outlineSummary}

위 뼈대와 설정에 맞는 세계관 후보 3~4개와 캐릭터 시트 후보 3~4개를 JSON으로 생성해 주세요.`;

      const generatedText = await generateWithGemini(
        targetModel,
        resolved.apiKey,
        systemInstruction,
        userPrompt
      );

      resultData = parseWorldAndCharacters(
        generatedText,
        genre,
        protagonistSetting
      );
    } else if (step === 'COVER_IMAGE') {
      const genre = payload.genre ?? '미지정';
      const protagonistSetting = payload.protagonistSetting ?? '미지정';
      const coverStyle = payload.coverStyle ?? '영화포스터';
      const seriesTitle = payload.seriesTitle ?? HOOK_DEFAULT_TITLES[0];
      const leadSummary = payload.leadSummary ?? '';
      const worldviewSummary = payload.worldviewSummary ?? '';
      const characterSummary = payload.characterSummary ?? '';

      const coverPrompt = `High-impact Korean web novel, webtoon, and short-form drama key visual cover in "${coverStyle}" style. Title concept: ${seriesTitle}. Genre: ${genre}. Worldview: ${worldviewSummary}. Characters: ${characterSummary}. Lead protagonist: ${protagonistSetting}. Premise: ${leadSummary}. Vertical 3:4 portrait, dramatic lighting, intense atmosphere, clean artwork without text clutter.`;

      const aiResult = await tryGenerateGeminiImageDataUrl({
        apiKey: resolved?.apiKey,
        tier,
        promptText: coverPrompt,
        aspectRatio: '3:4',
      });

      resultData = {
        coverStyle,
        imageUrl: aiResult.dataUrl || '',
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
      const worldviewContext =
        typeof payload.worldviewContext === 'string' ? payload.worldviewContext.trim() : '';
      const characterContext =
        typeof payload.characterContext === 'string' ? payload.characterContext.trim() : '';

      const isContinuation = chapterNumber > 1 && previousContent.length > 0;

      const seriesTitleBlock = seriesTitle
        ? `[작품 전체 제목]: 《${seriesTitle}》`
        : '';
      const worldviewBlock = worldviewContext
        ? `[확정 세계관]: ${worldviewContext}`
        : '';
      const characterBlock = characterContext
        ? `[확정 캐릭터 시트]:\n${characterContext}`
        : '';
      const outlineBlock = chapterOutline
        ? `[이번 장 설계 가이드]: ${chapterOutline.chapter}장 "${chapterOutline.title}" — ${chapterOutline.summary}`
        : '';
      const seriesContextBlock = fullOutlineSummary
        ? `[전체 30장 스토리 뼈대]:\n${fullOutlineSummary}`
        : '';

      const systemInstruction = `당신은 한국 상업 웹소설 작가이자 3분 숏폼/미드폼 영상 스토리텔러입니다.
각 장은 영상 변환 기준으로 약 3분 분량(총 ${totalChapters}장 · 약 ${totalChapters * 3}분 구성 중 제${chapterNumber}장)에 맞춰 장면 전환, 대사, 긴장감, 다음 장으로 이어지는 훅을 속도감 있고 밀도 있게 집필하세요.
확정된 세계관과 캐릭터 시트, 직전 장 맥락, 전체 30장 스토리 뼈대를 일관되게 유지하세요.
절대 지켜야 할 출력 규칙:
- 오직 소설 본문만 출력하세요.
- 머리말, 장 제목, 요약, 작가의 말, 글자 수 계산, 설정 점검 메모, 구분선(---) 등 본문 외의 모든 텍스트는 절대 출력하지 마세요.`;

      const userPrompt = isContinuation
        ? `${seriesTitleBlock}
[장르]: ${genre}
${worldviewBlock}
${characterBlock}
[주인공 설정]: ${protagonistSetting}
[적용된 IF 변수]: ${ifEvent}
[현재 진행]: 제${chapterNumber}장 / 총 ${totalChapters}장 (1장 = 약 3분 영상 분량)
${outlineBlock}
${seriesContextBlock}

[직전 장 내용]:
${previousContent}

위 직전 장의 마지막 상황과 세계관·캐릭터 시트·IF 변수·이번 장 설계 가이드를 반영하여 제${chapterNumber}장 분량(약 3분 영상 분량)을 생생하게 집필해 주세요. 사족 없이 소설 본문만 바로 출력하세요.`
        : `${seriesTitleBlock}
[장르]: ${genre}
${worldviewBlock}
${characterBlock}
[주인공 설정]: ${protagonistSetting}
[적용된 IF 변수]: ${ifEvent}
[현재 진행]: 제${chapterNumber}장 / 총 ${totalChapters}장 (1장 = 약 3분 영상 분량)
${outlineBlock}
${seriesContextBlock}

위 설정과 세계관·캐릭터 시트·IF 변수·이번 장 설계 가이드·전체 30장 스토리 뼈대를 반영하여 제${chapterNumber}장 분량(약 3분 영상 분량)의 본문을 생생하게 집필해 주세요. 사족 없이 소설 본문만 바로 출력하세요.`;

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

      const aiResult = await tryGenerateGeminiImageDataUrl({
        apiKey: resolved?.apiKey,
        tier,
        promptText: `${visualPrompt}. Vertical 9:16 storyboard keyframe.`,
        aspectRatio: '9:16',
      });

      resultData = {
        sceneNumber: sceneNum,
        imageUrl: aiResult.dataUrl || '',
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
