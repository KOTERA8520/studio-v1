export const runtime = 'edge';
import { NextResponse } from 'next/server';
import {
  DEFAULT_SUBTITLE_STYLE,
  IMAGE_STYLE_OPTIONS,
  type ImageResolution,
  type StoryboardScenario,
  type Tier,
} from '@/types/storyboard';

const RESOLUTION_SIZE: Record<ImageResolution, { width: number; height: number }> = {
  '360p': { width: 360, height: 640 },
  '720p': { width: 720, height: 1280 },
};

const FAL_MODEL_BY_TIER: Record<Tier, string> = {
  FLASH: 'fal-ai/flux/schnell',
  PRO: 'fal-ai/flux-2/turbo',
  ULTRA: 'fal-ai/flux-2-pro',
};

function buildFallbackScenarios(chapterNumber: number, title: string): StoryboardScenario[] {
  const templates = [
    { id: 's1', name: '시나리오 1 · 긴장형', tone: '어두운 역광과 클로즈업 중심' },
    { id: 's2', name: '시나리오 2 · 감정형', tone: '인물 표정과 여백 중심' },
    { id: 's3', name: '시나리오 3 · 전개형', tone: '동선과 배경 스케일 중심' },
  ];

  return templates.map((t, sIdx) => ({
    id: `${chapterNumber}-${t.id}`,
    title: t.name,
    summary: `${title} (${t.tone})`,
    cuts: Array.from({ length: 5 }, (_, i) => ({
      index: i + 1,
      visualPrompt: `Chapter ${chapterNumber} scene ${i + 1}, ${t.tone}, vertical 9:16 composition, no text, no speech bubbles`,
      subtitleText: `${chapterNumber}장 ${sIdx + 1}안 · ${i + 1}컷 대사를 입력하세요.`,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
      status: 'IDLE' as const,
    })),
  }));
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      mode: 'SCENARIOS' | 'CUT_IMAGE';
      chapter?: { chapterNumber: number; title: string; content: string };
      scenarioTier?: Tier;
      visualPrompt?: string;
      imageStyleId?: string;
      tier?: Tier;
      resolution?: ImageResolution;
    };

    if (body.mode === 'SCENARIOS') {
      const ch = body.chapter ?? { chapterNumber: 1, title: '제1장', content: '' };
      const groqKey = process.env.GROQ_API_KEY;

      if (!groqKey) {
        return NextResponse.json({
          scenarios: buildFallbackScenarios(ch.chapterNumber, ch.title),
          source: 'fallback',
        });
      }

      const modelByTier: Record<Tier, string> = {
        FLASH: 'llama-3.1-8b-instant',
        PRO: 'qwen/qwen3-32b',
        ULTRA: 'openai/gpt-oss-120b',
      };
      const llmModel = modelByTier[body.scenarioTier ?? 'PRO'];

      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${groqKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: llmModel,
          temperature: 0.7,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                '당신은 웹툰 콘티 감독입니다. 입력된 1개 장을 바탕으로 시나리오 3개를 JSON으로 만드세요. 각 시나리오는 id, title, summary, cuts(정확히 5개: index 1~5, visualPrompt 영문 무자막 묘사, subtitleText 한국어 짧은 자막)를 포함해야 합니다.',
            },
            {
              role: 'user',
              content: `제목: ${ch.title}\n본문:\n${ch.content.slice(0, 4000)}`,
            },
          ],
        }),
      });

      if (!res.ok) {
        return NextResponse.json({
          scenarios: buildFallbackScenarios(ch.chapterNumber, ch.title),
          source: 'fallback',
        });
      }

      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const raw = data.choices?.[0]?.message?.content ?? '{}';
      const parsed = JSON.parse(raw) as { scenarios?: StoryboardScenario[] };
      const normalized = (parsed.scenarios ?? []).slice(0, 3).map((s, idx) => ({
        id: s.id || `${ch.chapterNumber}-s${idx + 1}`,
        title: s.title || `시나리오 ${idx + 1}`,
        summary: s.summary || ch.title,
        cuts: Array.from({ length: 5 }, (_, cIdx) => {
          const c = s.cuts?.[cIdx];
          return {
            index: cIdx + 1,
            visualPrompt: c?.visualPrompt || `Scene ${cIdx + 1}, vertical 9:16, no text`,
            subtitleText: c?.subtitleText || '',
            subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
            status: 'IDLE' as const,
          };
        }),
      }));

      return NextResponse.json({
        scenarios:
          normalized.length === 3
            ? normalized
            : buildFallbackScenarios(ch.chapterNumber, ch.title),
        source: 'groq',
      });
    }

    if (body.mode === 'CUT_IMAGE') {
      const tier: Tier = body.tier ?? 'FLASH';
      const resolution: ImageResolution = body.resolution ?? '720p';
      const styleObj =
        IMAGE_STYLE_OPTIONS.find((s) => s.id === body.imageStyleId) ??
        IMAGE_STYLE_OPTIONS[11];

      const finalPrompt = [
        body.visualPrompt?.trim() || 'Vertical 9:16 webtoon scene',
        styleObj.promptSnippet,
        'strictly no text, no captions, no speech bubbles, no watermarks',
      ].join(', ');

      const falKey = process.env.FAL_KEY;
      const size = RESOLUTION_SIZE[resolution];

      if (!falKey) {
        return NextResponse.json(
          { error: 'FAL_KEY 환경변수가 설정되지 않았습니다.' },
          { status: 400 },
        );
      }

      const endpoint = FAL_MODEL_BY_TIER[tier];
      const falRes = await fetch(`https://fal.run/${endpoint}`, {
        method: 'POST',
        headers: {
          Authorization: `Key ${falKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: finalPrompt,
          image_size: size,
          num_images: 1,
        }),
      });

      if (!falRes.ok) {
        const errText = await falRes.text();
        return NextResponse.json(
          { error: `이미지 생성 실패 (${falRes.status}): ${errText.slice(0, 200)}` },
          { status: 502 },
        );
      }

      const falData = (await falRes.json()) as {
        images?: { url?: string }[];
      };
      const imageUrl = falData.images?.[0]?.url;

      if (!imageUrl) {
        return NextResponse.json(
          { error: '응답에 이미지 URL이 없습니다.' },
          { status: 502 },
        );
      }

      return NextResponse.json({ imageUrl, tier, resolution });
    }

    return NextResponse.json({ error: '지원하지 않는 mode입니다.' }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '알 수 없는 오류';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
