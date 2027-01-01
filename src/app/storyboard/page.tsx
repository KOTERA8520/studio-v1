'use client';

import React, { useMemo, useRef, useState } from 'react';
import { ImageStyleRadioSelector } from '@/components/ImageStyleRadioSelector';
import {
  type ChapterInput,
  type ImageResolution,
  type ScenarioTierOverride,
  type StoryboardCut,
  type StoryboardScenario,
  type SubtitleStyle,
  type Tier,
} from '@/types/storyboard';

const SAMPLE_CHAPTERS: ChapterInput[] = [
  {
    chapterNumber: 5,
    title: '제5장 · 문 너머의 기척',
    content: '폐허가 된 아파트 복도 끝에서 쇠사슬 끌리는 소리가 울렸다. 딸의 손을 꼭 잡은 채 숨을 죽였다.',
  },
  {
    chapterNumber: 6,
    title: '제6장 · 붉은 비상등',
    content: '정전된 계단실에 붉은 비상등만 깜빡였다. 첫 번째 방어선이 무너지고 있었다.',
  },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function getCutSubtitleLines(cut: StoryboardCut): string[] {
  if (Array.isArray(cut.subtitles) && cut.subtitles.length > 0) {
    return cut.subtitles.map((s) => s.text.trim()).filter(Boolean);
  }
  return String(cut.subtitleText || '')
    .split(/\n+|\s*\/\s*|(?<=[.!?…])\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

export default function StoryboardStudioPage() {
  const [globalTier, setGlobalTier] = useState<Tier>('PRO');
  const [scenarioTierOverride, setScenarioTierOverride] =
    useState<ScenarioTierOverride>('INHERIT');
  const [resolution, setResolution] = useState<ImageResolution>('360p');
  const [lock720p, setLock720p] = useState<boolean>(false);
  const [selectedStyleId, setSelectedStyleId] = useState<string>('manhwa');

  const handleClick360p = () => {
    setLock720p(false);
    setResolution('360p');
    setStatusNote('해상도 기본값 360p로 설정되었습니다.');
  };

  const handleClick720p = () => {
    if (resolution !== '720p') {
      setResolution('720p');
      setLock720p(false);
      setStatusNote('720p 선택됨 — 한 번 더 클릭하면 Caps Lock 고정됩니다.');
      return;
    }
    if (!lock720p) {
      setLock720p(true);
      setStatusNote('🔒 720p Caps Lock 고정 활성화됨');
      return;
    }
    setLock720p(false);
    setResolution('360p');
    setStatusNote('720p 고정 해제 — 기본값 360p로 복귀했습니다.');
  };

  const [chapters] = useState<ChapterInput[]>(SAMPLE_CHAPTERS);
  const [selectedChapterNum, setSelectedChapterNum] = useState<number>(5);

  const [scenarios, setScenarios] = useState<StoryboardScenario[]>([]);
  const [activeScenarioIdx, setActiveScenarioIdx] = useState<number>(0);
  const [activeCutIdx, setActiveCutIdx] = useState<number>(0);

  const [loadingScenarios, setLoadingScenarios] = useState<boolean>(false);
  const [statusNote, setStatusNote] = useState<string>('장을 선택하고 [시나리오 3안 생성]을 누르세요.');

  const activeQueueCount = useRef<number>(0);
  const pendingQueue = useRef<(() => Promise<void>)[]>([]);

  const currentChapter = useMemo(
    () => chapters.find((c) => c.chapterNumber === selectedChapterNum) ?? chapters[0],
    [chapters, selectedChapterNum],
  );

  const activeScenario = scenarios[activeScenarioIdx] ?? null;
  const activeCut: StoryboardCut | null = activeScenario?.cuts[activeCutIdx] ?? null;

  const effectiveScenarioTier: Tier =
    scenarioTierOverride === 'INHERIT' ? globalTier : scenarioTierOverride;

  const handleGenerateScenarios = async () => {
    setLoadingScenarios(true);
    setStatusNote(`제${currentChapter.chapterNumber}장 시나리오 3안 생성 중...`);
    try {
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'SCENARIOS',
          chapter: currentChapter,
          scenarioTier: effectiveScenarioTier,
        }),
      });
      const data = (await res.json()) as { scenarios?: StoryboardScenario[]; error?: string };
      if (!res.ok || !data.scenarios) {
        throw new Error(data.error || '시나리오 생성 실패');
      }
      setScenarios(data.scenarios);
      setActiveScenarioIdx(0);
      setActiveCutIdx(0);
      setStatusNote('시나리오 3안 준비 완료. 원하는 컷의 [컷생성]을 클릭하세요.');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : '오류 발생');
    } finally {
      setLoadingScenarios(false);
    }
  };

  const enqueueCutGeneration = (
    scenarioIdx: number,
    cutIdx: number,
    overrideTier?: Tier,
    overrideRes?: ImageResolution,
  ) => {
    const targetTier = overrideTier ?? globalTier;
    const targetRes = overrideRes ?? resolution;

    const runTask = async () => {
      activeQueueCount.current += 1;

      setScenarios((prev) =>
        prev.map((sc, sI) =>
          sI !== scenarioIdx
            ? sc
            : {
                ...sc,
                cuts: sc.cuts.map((c, cI) =>
                  cI !== cutIdx ? c : { ...c, status: 'GENERATING', errorMessage: undefined },
                ),
              },
        ),
      );

      const cutPrompt = scenarios[scenarioIdx]?.cuts[cutIdx]?.visualPrompt ?? '';

      try {
        const res = await fetch('/api/storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'CUT_IMAGE',
            visualPrompt: cutPrompt,
            imageStyleId: selectedStyleId,
            tier: targetTier,
            resolution: targetRes,
          }),
        });
        const data = (await res.json()) as { imageUrl?: string; error?: string };
        if (!res.ok || !data.imageUrl) {
          throw new Error(data.error || '이미지 생성 실패');
        }

        setScenarios((prev) =>
          prev.map((sc, sI) =>
            sI !== scenarioIdx
              ? sc
              : {
                  ...sc,
                  cuts: sc.cuts.map((c, cI) =>
                    cI !== cutIdx
                      ? c
                      : {
                          ...c,
                          status: 'DONE',
                          imageUrl: data.imageUrl,
                          lastTier: targetTier,
                          lastResolution: targetRes,
                        },
                  ),
                },
          ),
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '생성 실패';
        setScenarios((prev) =>
          prev.map((sc, sI) =>
            sI !== scenarioIdx
              ? sc
              : {
                  ...sc,
                  cuts: sc.cuts.map((c, cI) =>
                    cI !== cutIdx ? c : { ...c, status: 'ERROR', errorMessage: msg },
                  ),
                },
          ),
        );
      } finally {
        activeQueueCount.current -= 1;
        const next = pendingQueue.current.shift();
        if (next) void next();
      }
    };

    if (activeQueueCount.current < 2) {
      void runTask();
    } else {
      pendingQueue.current.push(runTask);
    }
  };

  const updateActiveCutSubtitle = (
    patch: Partial<{ subtitleText: string; style: Partial<SubtitleStyle> }>,
  ) => {
    setScenarios((prev) =>
      prev.map((sc, sI) =>
        sI !== activeScenarioIdx
          ? sc
          : {
              ...sc,
              cuts: sc.cuts.map((c, cI) =>
                cI !== activeCutIdx
                  ? c
                  : {
                      ...c,
                      subtitleText: patch.subtitleText ?? c.subtitleText,
                      subtitleStyle: { ...c.subtitleStyle, ...(patch.style ?? {}) },
                    },
              ),
            },
      ),
    );
  };

  const applyStyleToAllCuts = () => {
    if (!activeCut) return;
    const styleCopy = { ...activeCut.subtitleStyle };
    setScenarios((prev) =>
      prev.map((sc, sI) =>
        sI !== activeScenarioIdx
          ? sc
          : {
              ...sc,
              cuts: sc.cuts.map((c) => ({ ...c, subtitleStyle: { ...styleCopy } })),
            },
      ),
    );
    setStatusNote('현재 자막 스타일을 5컷 전체에 적용했습니다.');
  };

  const handleDownloadComposite = async (cut: StoryboardCut) => {
    if (!cut.imageUrl) return;
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = cut.imageUrl;
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('이미지 로드 실패'));
    });

    ctx.drawImage(img, 0, 0, 720, 1280);

    const lines = getCutSubtitleLines(cut);
    const compositeText = lines.length > 0 ? lines.join('\n') : cut.subtitleText.trim();

    if (compositeText) {
      const st = cut.subtitleStyle;
      const y = (st.yPercent / 100) * 1280;
      ctx.font = `700 ${st.fontSize}px "Pretendard", "Noto Sans KR", sans-serif`;
      ctx.textAlign = st.align;
      ctx.textBaseline = 'middle';

      const x = st.align === 'left' ? 48 : st.align === 'right' ? 672 : 360;
      const lineHeight = st.fontSize * 1.35;
      const startY = y - ((lines.length - 1) * lineHeight) / 2;

      lines.forEach((line, idx) => {
        const ly = startY + idx * lineHeight;
        const textWidth = Math.min(624, ctx.measureText(line).width + 36);
        const boxX =
          st.align === 'left' ? 48 : st.align === 'right' ? 672 - textWidth : 360 - textWidth / 2;

        ctx.fillStyle = hexToRgba(st.bgColor, st.bgOpacity);
        ctx.fillRect(boxX, ly - st.fontSize * 0.72, textWidth, st.fontSize * 1.44);

        if (st.strokeWidth > 0) {
          ctx.lineWidth = st.strokeWidth * 2;
          ctx.strokeStyle = st.strokeColor;
          ctx.strokeText(line, x, ly, 600);
        }
        ctx.fillStyle = st.color;
        ctx.fillText(line, x, ly, 600);
      });
    }

    const link = document.createElement('a');
    link.download = `ch${currentChapter.chapterNumber}_cut${cut.index}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div className="min-h-screen bg-[#0b101b] text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/80 px-5 py-3">
        <div className="flex items-center gap-3">
          <span className="rounded-md bg-emerald-500/20 px-2 py-1 text-xs font-bold text-emerald-300">
            N스튜디오 · 2단계 웹툰
          </span>
          <h1 className="text-sm font-semibold text-white">서바이벌 딸바보</h1>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
            {(['FLASH', 'PRO', 'ULTRA'] as Tier[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setGlobalTier(t)}
                className={`whitespace-nowrap rounded-md px-2.5 py-1 font-semibold ${
                  globalTier === t
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs">
            <button
              type="button"
              onClick={handleClick360p}
              className={`rounded-md px-2.5 py-1 font-bold transition ${
                resolution === '360p'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              360p (기본)
            </button>
            <button
              type="button"
              onClick={handleClick720p}
              title="1회 클릭: 720p 선택 / 재클릭: Caps Lock 고정 / 다시 클릭: 해제 후 360p 복귀"
              className={`rounded-md px-2.5 py-1 font-bold transition ${
                lock720p
                  ? 'bg-amber-400 text-slate-950 ring-2 ring-amber-200/80'
                  : resolution === '720p'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-300 hover:text-white'
              }`}
            >
              {lock720p ? '🔒 720p 고정됨' : '720p'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-[1520px] grid-cols-1 gap-4 p-4 lg:grid-cols-[1fr_320px]">
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedChapterNum}
                onChange={(e) => setSelectedChapterNum(Number(e.target.value))}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs"
              >
                {chapters.map((ch) => (
                  <option key={ch.chapterNumber} value={ch.chapterNumber}>
                    {ch.title}
                  </option>
                ))}
              </select>

              <select
                value={scenarioTierOverride}
                onChange={(e) => setScenarioTierOverride(e.target.value as ScenarioTierOverride)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300"
              >
                <option value="INHERIT">시나리오 엔진: 상단 따라감</option>
                <option value="FLASH">시나리오: FLASH</option>
                <option value="PRO">시나리오: PRO</option>
                <option value="ULTRA">시나리오: ULTRA</option>
              </select>
            </div>

            <button
              type="button"
              disabled={loadingScenarios}
              onClick={handleGenerateScenarios}
              className="whitespace-nowrap rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {loadingScenarios ? '생성 중...' : '시나리오 3안 생성'}
            </button>
          </div>

          <ImageStyleRadioSelector
            selectedStyleId={selectedStyleId}
            onChange={setSelectedStyleId}
          />

          {scenarios.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {scenarios.map((sc, idx) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => {
                    setActiveScenarioIdx(idx);
                    setActiveCutIdx(0);
                  }}
                  className={`whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    activeScenarioIdx === idx
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  {sc.title}
                </button>
              ))}
            </div>
          )}

          {activeScenario ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
              {activeScenario.cuts.map((cut, cIdx) => {
                const selected = activeCutIdx === cIdx;
                const subtitleLines = getCutSubtitleLines(cut);
                return (
                  <div
                    key={cut.index}
                    onClick={() => setActiveCutIdx(cIdx)}
                    className={`flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-slate-900 transition ${
                      selected ? 'border-emerald-400 ring-1 ring-emerald-400/50' : 'border-slate-800'
                    }`}
                  >
                    <div className="relative aspect-[9/16] w-full bg-slate-950">
                      {cut.imageUrl ? (
                        <img
                          src={cut.imageUrl}
                          alt={`컷 ${cut.index}`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-2 border border-dashed border-slate-700 p-3 text-center">
                          <span className="text-xs font-semibold text-slate-400">
                            컷 #{cut.index} · {cut.status}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              enqueueCutGeneration(activeScenarioIdx, cIdx);
                            }}
                            disabled={cut.status === 'GENERATING'}
                            className="whitespace-nowrap rounded-md bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                          >
                            {cut.status === 'GENERATING' ? '생성 중...' : '컷생성'}
                          </button>
                        </div>
                      )}

                      {subtitleLines.length > 0 && (
                        <div
                          style={{
                            top: `${cut.subtitleStyle.yPercent}%`,
                            transform: 'translateY(-50%)',
                            textAlign: cut.subtitleStyle.align,
                          }}
                          className="pointer-events-none absolute inset-x-2 space-y-1 px-1"
                        >
                          {subtitleLines.map((line, idx) => (
                            <div key={`${cut.index}-ov-${idx}`}>
                              <span
                                style={{
                                  color: cut.subtitleStyle.color,
                                  backgroundColor: hexToRgba(
                                    cut.subtitleStyle.bgColor,
                                    cut.subtitleStyle.bgOpacity,
                                  ),
                                  fontSize: `${Math.max(10, Math.round(cut.subtitleStyle.fontSize * 0.34))}px`,
                                  textShadow:
                                    cut.subtitleStyle.strokeWidth > 0
                                      ? `0 0 ${cut.subtitleStyle.strokeWidth * 2}px ${cut.subtitleStyle.strokeColor}`
                                      : 'none',
                                }}
                                className="inline-block rounded px-2 py-0.5 font-bold"
                              >
                                {line}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 border-t border-slate-800 bg-slate-950/80 p-2.5 text-[11px]">
                      <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-900/90 p-2 leading-snug text-slate-200">
                        <div><span className="font-semibold text-amber-300">대사:</span> {cut.dialogue || cut.subtitleText || '-'}</div>
                        <div><span className="font-semibold text-sky-300">행동:</span> {cut.actionDesc || '-'}</div>
                        <div><span className="font-semibold text-pink-300">감정:</span> {cut.expressionDesc || '-'}</div>
                        <div><span className="font-semibold text-emerald-300">카메라:</span> {cut.cameraAngle || '-'}</div>
                        <div><span className="font-semibold text-purple-300">SFX:</span> {cut.sfx || '-'}</div>
                        <div><span className="font-semibold text-indigo-300">BGM:</span> {cut.bgmMood || '-'}</div>
                      </div>

                      {subtitleLines.length > 0 && (
                        <div className="space-y-1">
                          {subtitleLines.map((line, i) => (
                            <div
                              key={`${cut.index}-sub-${i}`}
                              className="rounded border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-200"
                            >
                              자막 {i + 1}: {line}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-1.5 border-t border-slate-800 p-2 text-[11px]">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          enqueueCutGeneration(activeScenarioIdx, cIdx, 'ULTRA', '720p');
                        }}
                        className="whitespace-nowrap rounded bg-slate-800 px-2.5 py-1.5 text-slate-200 hover:bg-slate-700"
                      >
                        ULTRA 재생성
                      </button>
                      <button
                        type="button"
                        disabled={!cut.imageUrl}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadComposite(cut);
                        }}
                        className="whitespace-nowrap rounded bg-emerald-500/20 px-2.5 py-1.5 font-semibold text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-40"
                      >
                        다운로드
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
              {statusNote}
            </div>
          )}

          <p className="text-xs text-slate-400">{statusNote}</p>
        </section>

        <aside className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <h2 className="text-sm font-bold text-white">자막 설정 (컷 #{activeCut?.index ?? '-'})</h2>

          {activeCut ? (
            <>
              <textarea
                rows={4}
                value={activeCut.subtitleText}
                onChange={(e) => updateActiveCutSubtitle({ subtitleText: e.target.value })}
                placeholder="대사 또는 자막 입력 (줄바꿈 / 슬래시로 다중 자막)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-white"
              />

              <label className="block text-xs text-slate-300">
                세로 위치 Y%: {activeCut.subtitleStyle.yPercent}%
                <input
                  type="range"
                  min={12}
                  max={92}
                  value={activeCut.subtitleStyle.yPercent}
                  onChange={(e) =>
                    updateActiveCutSubtitle({ style: { yPercent: Number(e.target.value) } })
                  }
                  className="mt-1 w-full accent-emerald-400"
                />
              </label>

              <label className="block text-xs text-slate-300">
                글자 크기(720p 기준): {activeCut.subtitleStyle.fontSize}px
                <input
                  type="range"
                  min={22}
                  max={68}
                  value={activeCut.subtitleStyle.fontSize}
                  onChange={(e) =>
                    updateActiveCutSubtitle({ style: { fontSize: Number(e.target.value) } })
                  }
                  className="mt-1 w-full accent-emerald-400"
                />
              </label>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="text-slate-300">
                  글자색
                  <input
                    type="color"
                    value={activeCut.subtitleStyle.color}
                    onChange={(e) =>
                      updateActiveCutSubtitle({ style: { color: e.target.value } })
                    }
                    className="mt-1 h-8 w-full rounded border border-slate-700 bg-slate-950"
                  />
                </label>
                <label className="text-slate-300">
                  박스색
                  <input
                    type="color"
                    value={activeCut.subtitleStyle.bgColor}
                    onChange={(e) =>
                      updateActiveCutSubtitle({ style: { bgColor: e.target.value } })
                    }
                    className="mt-1 h-8 w-full rounded border border-slate-700 bg-slate-950"
                  />
                </label>
              </div>

              <label className="block text-xs text-slate-300">
                박스 투명도: {Math.round(activeCut.subtitleStyle.bgOpacity * 100)}%
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(activeCut.subtitleStyle.bgOpacity * 100)}
                  onChange={(e) =>
                    updateActiveCutSubtitle({
                      style: { bgOpacity: Number(e.target.value) / 100 },
                    })
                  }
                  className="mt-1 w-full accent-emerald-400"
                />
              </label>

              <button
                type="button"
                onClick={applyStyleToAllCuts}
                className="w-full rounded-lg border border-emerald-500/50 bg-emerald-500/15 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25"
              >
                5컷 전체에 스타일 적용
              </button>
            </>
          ) : (
            <p className="text-xs text-slate-500">편집할 컷을 선택하세요.</p>
          )}
        </aside>
      </main>
    </div>
  );
}
