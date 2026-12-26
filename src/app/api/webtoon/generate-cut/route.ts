import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'edge';

type GenerateCutBody = {
  projectTitle?: string;
  chapterNo?: number;
  slotKey?: string;
  cutIdx?: number;
  slotIdx?: number;
  prompt?: string;
  seed?: number;
  prevImageHash?: string;
};

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function callImageGenerator(params: {
  prompt: string;
  seed: number;
  slotIdx: number;
  cutIdx: number;
}): Promise<{ ok: boolean; imageData: string; seed: number; provider: string }> {
  const endpoint = process.env.WEBTOON_IMAGE_API_URL?.trim();
  const apiKey = process.env.WEBTOON_IMAGE_API_KEY?.trim();

  if (endpoint) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        prompt: params.prompt,
        seed: params.seed,
        slotIdx: params.slotIdx,
        cutIdx: params.cutIdx,
      }),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const imageData =
      typeof json.imageData === 'string'
        ? json.imageData
        : typeof json.image_url === 'string'
          ? json.image_url
          : '';

    return {
      ok: res.ok,
      imageData,
      seed: params.seed,
      provider: 'external',
    };
  }

  const fallbackSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#111827"/><text x="32" y="180" fill="#e5e7eb" font-size="20">cut=${params.cutIdx} slot=${params.slotIdx} seed=${params.seed}</text></svg>`;
  const base64 = btoa(unescape(encodeURIComponent(fallbackSvg)));

  return {
    ok: true,
    imageData: `data:image/svg+xml;base64,${base64}`,
    seed: params.seed,
    provider: 'fallback-svg',
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as GenerateCutBody;
    const cutIdx = Number(body.cutIdx ?? 0);
    const slotIdx = Number(body.slotIdx ?? 0);
    const basePrompt = String(body.prompt ?? '').trim();

    if (!basePrompt) {
      return NextResponse.json({ success: false, error: 'prompt is required' }, { status: 400 });
    }

    const effectiveSeed =
      typeof body.seed === 'number' && Number.isFinite(body.seed)
        ? body.seed
        : (cutIdx + 1) * 1000 + slotIdx * 137 + 17;

    let result = await callImageGenerator({
      prompt: basePrompt,
      seed: effectiveSeed,
      slotIdx,
      cutIdx,
    });

    let imageHash = await sha256Hex(result.imageData);

    if (body.prevImageHash && imageHash === body.prevImageHash) {
      const retrySeed = effectiveSeed + 7919;
      result = await callImageGenerator({
        prompt: `${basePrompt} [retry-dedupe seed=${retrySeed}]`,
        seed: retrySeed,
        slotIdx,
        cutIdx,
      });
      imageHash = await sha256Hex(result.imageData);
    }

    return NextResponse.json({
      success: result.ok,
      projectTitle: body.projectTitle ?? '',
      chapterNo: Number(body.chapterNo ?? 1),
      slotKey: body.slotKey ?? `0-${cutIdx + 1}`,
      cutIdx,
      slotIdx,
      seed: result.seed,
      imageHash,
      imageData: result.imageData,
      provider: result.provider,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
