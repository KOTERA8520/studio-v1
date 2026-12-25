'use client';

import React, { useCallback, useState } from 'react';

export const dynamic = 'force-dynamic';

type VariantSpec = {
  slotIdx: number;
  suffix: string;
  seedOffset: number;
};

const VARIANT_SPECS: readonly VariantSpec[] = [
  {
    slotIdx: 0,
    suffix: 'wide establishing shot, full body framing, environmental depth',
    seedOffset: 17,
  },
  {
    slotIdx: 1,
    suffix: 'medium over-the-shoulder shot, dynamic tilt, dramatic rim light',
    seedOffset: 154,
  },
  {
    slotIdx: 2,
    suffix: 'tight close-up reaction shot, contrasting angle, shallow depth of field',
    seedOffset: 291,
  },
];

function buildVariantPayload(basePrompt: string, cutIdx: number, slotIdx: number) {
  const spec = VARIANT_SPECS[slotIdx % VARIANT_SPECS.length];
  const seed = (cutIdx + 1) * 1000 + spec.seedOffset;
  return {
    cutIdx,
    slotIdx,
    seed,
    prompt: `${basePrompt}. [Variant ${slotIdx + 1}/3: ${spec.suffix}]`,
  };
}

export default function WebtoonStudioPage() {
  const [statusMessage, setStatusMessage] = useState<string>('대기 중');

  const requestVariantCut = useCallback(
    async (params: {
      projectTitle: string;
      chapterNo: number;
      slotKey: string;
      cutIdx: number;
      slotIdx: number;
      basePrompt: string;
      prevImageHash?: string;
    }) => {
      const payload = buildVariantPayload(params.basePrompt, params.cutIdx, params.slotIdx);
      setStatusMessage(`${params.slotKey} (${params.slotIdx + 1}/3) 생성 요청 중...`);

      const res = await fetch('/api/webtoon/generate-cut', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectTitle: params.projectTitle,
          chapterNo: params.chapterNo,
          slotKey: params.slotKey,
          cutIdx: payload.cutIdx,
          slotIdx: payload.slotIdx,
          prompt: payload.prompt,
          seed: payload.seed,
          prevImageHash: params.prevImageHash ?? '',
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(`컷 생성 실패 (${res.status}): ${text}`);
      }

      const data = await res.json();
      setStatusMessage(`${params.slotKey} (${params.slotIdx + 1}/3) 완료`);
      return data;
    },
    []
  );

  return (
    <main className="min-h-screen bg-slate-950 p-6 text-slate-100">
      <div className="mx-auto max-w-5xl space-y-4">
        <h1 className="text-xl font-bold">웹툰 스튜디오 · 3단 구도 분리 패치 적용됨</h1>
        <p className="text-sm text-slate-300">상태: {statusMessage}</p>
        <p className="text-xs text-slate-400">
          requestVariantCut({'{'} projectTitle, chapterNo, slotKey, cutIdx, slotIdx, basePrompt, prevImageHash {'}'})
        </p>
      </div>
    </main>
  );
}
