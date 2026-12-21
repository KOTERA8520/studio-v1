'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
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

interface StoryboardPanelProps {
  projectTitle?: string;
  globalTier: Tier;
  chapters?: ChapterInput[];
  initialChapterNumber?: number;
}

interface CutSubtitleEntry {
  id?: string;
  cutIndex?: number;
  text: string;
}

interface ExtendedCutFields {
  dialogue?: string;
  actionDesc?: string;
  expressionDesc?: string;
  cameraAngle?: string;
  sfx?: string;
  bgmMood?: string;
  subtitles?: CutSubtitleEntry[];
}

type SlotStatus = 'IDLE' | 'GENERATING' | 'DONE' | 'ERROR';

interface ConfirmedCutRecord {
  confirmedAt: string;
  imageUrl?: string;
  slotImages: [string, string, string];
  subtitleText?: string;
  subtitles?: CutSubtitleEntry[];
  subtitleStyle: SubtitleStyle;
  compositeDataUrl?: string;
}

interface PersistedWorkspaceState {
  version: 1;
  selectedChapterNum: number;
  scenarioTierOverride: ScenarioTierOverride;
  imageTierOverride: ScenarioTierOverride;
  resolution: ImageResolution;
  selectedStyleId: string;
  scenarios: StoryboardScenario[];
  activeScenarioIdx: number;
  activeCutIdx: number;
  activeSubtitleSlotIdx: number;
  slotImagesMap: Record<string, [string, string, string]>;
  confirmedCutsMap: Record<string, ConfirmedCutRecord>;
}

const FALLBACK_CHAPTERS: ChapterInput[] = [
  {
    chapterNumber: 5,
    title: '제5장 · 문 너머의 기척',
    content:
      '폐허가 된 아파트 복도 끝에서 쇠사슬 끌리는 소리가 울렸다. 딸의 손을 꼭 잡은 채 숨을 죽였다.',
  },
  {
    chapterNumber: 6,
    title: '제6장 · 붉은 비상등',
    content:
      '정전된 계단실에 붉은 비상등만 깜빡였다. 첫 번째 방어선이 무너지고 있었다.',
  },
];

function loadCanvasImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function getCutDirection(
  cut: StoryboardCut,
): Required<Omit<ExtendedCutFields, 'subtitles'>> {
  const raw = cut as StoryboardCut & ExtendedCutFields;
  return {
    dialogue: String(raw.dialogue ?? cut.subtitleText ?? '').trim(),
    actionDesc: String(raw.actionDesc ?? '').trim(),
    expressionDesc: String(raw.expressionDesc ?? '').trim(),
    cameraAngle: String(raw.cameraAngle ?? '').trim(),
    sfx: String(raw.sfx ?? '').trim(),
    bgmMood: String(raw.bgmMood ?? '').trim(),
  };
}

function getCutSubtitleLines(cut: StoryboardCut): string[] {
  const raw = cut as StoryboardCut & ExtendedCutFields;
  const lines: string[] = [];
  if (Array.isArray(raw.subtitles) && raw.subtitles.length > 0) {
    for (const s of raw.subtitles) {
      const t = (typeof s === 'string' ? s : String(s?.text ?? '')).trim();
      if (t) lines.push(t);
    }
  }
  if (lines.length === 0) {
    const split = String(cut.subtitleText || '')
      .split(/\n+|\s*\/\s*|(?<=[.!?…])\s+/)
      .map((t) => t.trim())
      .filter(Boolean);
    lines.push(...split);
  }
  const dir = getCutDirection(cut);
  const fallbackPool = [dir.dialogue, dir.actionDesc, dir.sfx].filter(Boolean);
  let fIdx = 0;
  while (lines.length < 3 && fIdx < fallbackPool.length) {
    const cand = fallbackPool[fIdx++];
    if (!lines.includes(cand)) lines.push(cand);
  }
  while (lines.length < 3) {
    lines.push(`컷 ${cut.index} · ${lines.length + 1}구간 자막`);
  }
  return lines.slice(0, 3);
}

function makeCutKey(
  projectTitle: string,
  chapterNum: number,
  scenarioId: string,
  cutIndex: number,
): string {
  return `${projectTitle}::ch${chapterNum}::${scenarioId}::cut${cutIndex}`;
}

export function StoryboardPanel({
  projectTitle = '서바이벌 딸바보',
  globalTier,
  chapters,
  initialChapterNumber = 5,
}: StoryboardPanelProps) {
  const chapterList =
    chapters && chapters.length > 0 ? chapters : FALLBACK_CHAPTERS;

  const storageKey = useMemo(
    () => `nstudio_storyboard_v1_${encodeURIComponent(projectTitle)}`,
    [projectTitle],
  );

  const [selectedChapterNum, setSelectedChapterNum] = useState<number>(() =>
    chapterList.some((c) => c.chapterNumber === initialChapterNumber)
      ? initialChapterNumber
      : chapterList[0].chapterNumber,
  );
  const [scenarioTierOverride, setScenarioTierOverride] =
    useState<ScenarioTierOverride>('INHERIT');
  const [imageTierOverride, setImageTierOverride] =
    useState<ScenarioTierOverride>('INHERIT');
  const [resolution, setResolution] = useState<ImageResolution>('720p');
  const [selectedStyleId, setSelectedStyleId] = useState<string>('manhwa');

  const [scenarios, setScenarios] = useState<StoryboardScenario[]>([]);
  const [activeScenarioIdx, setActiveScenarioIdx] = useState<number>(0);
  const [activeCutIdx, setActiveCutIdx] = useState<number>(0);
  const [activeSubtitleSlotIdx, setActiveSubtitleSlotIdx] = useState<number>(0);
  const [slotImagesMap, setSlotImagesMap] = useState<
    Record<string, [string, string, string]>
  >({});
  const [slotStatusMap, setSlotStatusMap] = useState<
    Record<string, [SlotStatus, SlotStatus, SlotStatus]>
  >({});
  const [slotErrorMap, setSlotErrorMap] = useState<
    Record<string, [string, string, string]>
  >({});
  const [confirmedCutsMap, setConfirmedCutsMap] = useState<
    Record<string, ConfirmedCutRecord>
  >({});

  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewTitle, setPreviewTitle] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState<boolean>(false);
  const [loadingScenarios, setLoadingScenarios] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [statusNote, setStatusNote] = useState<string>(
    '장을 선택하고 [시나리오 3안 생성]을 누르세요.',
  );

  const activeQueueCount = useRef<number>(0);
  const pendingQueue = useRef<(() => Promise<void>)[]>([]);
  const scenariosRef = useRef<StoryboardScenario[]>([]);
  scenariosRef.current = scenarios;

  // 1) 새로고침 시 작업 세션 및 확정 컷 자동 복구
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as PersistedWorkspaceState;
        if (parsed?.version === 1) {
          if (typeof parsed.selectedChapterNum === 'number') {
            setSelectedChapterNum(parsed.selectedChapterNum);
          }
          if (parsed.scenarioTierOverride) {
            setScenarioTierOverride(parsed.scenarioTierOverride);
          }
          if (parsed.imageTierOverride) {
            setImageTierOverride(parsed.imageTierOverride);
          }
          if (parsed.resolution) {
            setResolution(parsed.resolution);
          }
          if (parsed.selectedStyleId) {
            setSelectedStyleId(parsed.selectedStyleId);
          }
          if (Array.isArray(parsed.scenarios) && parsed.scenarios.length > 0) {
            const restoredConfirmed = parsed.confirmedCutsMap ?? {};
            const mergedScenarios = parsed.scenarios.map((sc) => ({
              ...sc,
              cuts: sc.cuts.map((cut) => {
                const key = makeCutKey(
                  projectTitle,
                  parsed.selectedChapterNum ?? initialChapterNumber,
                  sc.id,
                  cut.index,
                );
                const conf = restoredConfirmed[key];
                if (!conf) {
                  return {
                    ...cut,
                    status: cut.status === 'GENERATING' ? 'IDLE' : cut.status,
                  };
                }
                const restoredStatus: StoryboardCut['status'] = 'DONE';
                return {
                  ...cut,
                  imageUrl: conf.imageUrl || cut.imageUrl,
                  subtitleText: conf.subtitleText ?? cut.subtitleText,
                  subtitles: (conf.subtitles as any) ?? cut.subtitles,
                  subtitleStyle: conf.subtitleStyle ?? cut.subtitleStyle,
                  status: restoredStatus,
                };
              }),
            }));
            setScenarios(mergedScenarios);
          }
          if (typeof parsed.activeScenarioIdx === 'number') {
            setActiveScenarioIdx(parsed.activeScenarioIdx);
          }
          if (typeof parsed.activeCutIdx === 'number') {
            setActiveCutIdx(parsed.activeCutIdx);
          }
          if (typeof parsed.activeSubtitleSlotIdx === 'number') {
            setActiveSubtitleSlotIdx(parsed.activeSubtitleSlotIdx);
          }
          if (parsed.slotImagesMap) {
            setSlotImagesMap(parsed.slotImagesMap);
          }
          if (parsed.confirmedCutsMap) {
            setConfirmedCutsMap(parsed.confirmedCutsMap);
          }
          setStatusNote(
            '이전 작업 상태와 확정된 컷을 복구했습니다. (미확정 임시 이미지는 만료/초기화될 수 있습니다.)',
          );
        }
      }
    } catch {
      // ignore storage parse error
    } finally {
      setHydrated(true);
    }
  }, [storageKey, projectTitle, initialChapterNumber]);

  // 2) 작업 중 상태 자동 저장 (초기화 방지)
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      try {
        const sanitizedScenarios = scenarios.map((sc) => ({
          ...sc,
          cuts: sc.cuts.map((cut) => ({
            ...cut,
            status: cut.status === 'GENERATING' ? 'IDLE' : cut.status,
          })),
        }));

        const payload: PersistedWorkspaceState = {
          version: 1,
          selectedChapterNum,
          scenarioTierOverride,
          imageTierOverride,
          resolution,
          selectedStyleId,
          scenarios: sanitizedScenarios,
          activeScenarioIdx,
          activeCutIdx,
          activeSubtitleSlotIdx,
          slotImagesMap,
          confirmedCutsMap,
        };
        window.localStorage.setItem(storageKey, JSON.stringify(payload));
      } catch {
        // localStorage 용량 초과 시 확정 스냅샷(compositeDataUrl) 제외하고 재시도
        try {
          const compactConfirmed: Record<string, ConfirmedCutRecord> = {};
          for (const [k, v] of Object.entries(confirmedCutsMap)) {
            compactConfirmed[k] = { ...v, compositeDataUrl: undefined };
          }
          const fallbackPayload: PersistedWorkspaceState = {
            version: 1,
            selectedChapterNum,
            scenarioTierOverride,
            imageTierOverride,
            resolution,
            selectedStyleId,
            scenarios: scenarios.map((sc) => ({
              ...sc,
              cuts: sc.cuts.map((c) => ({
                ...c,
                status: c.status === 'GENERATING' ? 'IDLE' : c.status,
              })),
            })),
            activeScenarioIdx,
            activeCutIdx,
            activeSubtitleSlotIdx,
            slotImagesMap,
            confirmedCutsMap: compactConfirmed,
          };
          window.localStorage.setItem(storageKey, JSON.stringify(fallbackPayload));
        } catch {
          // ignore
        }
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [
    hydrated,
    storageKey,
    selectedChapterNum,
    scenarioTierOverride,
    imageTierOverride,
    resolution,
    selectedStyleId,
    scenarios,
    activeScenarioIdx,
    activeCutIdx,
    activeSubtitleSlotIdx,
    slotImagesMap,
    confirmedCutsMap,
  ]);

  const currentChapter = useMemo(
    () =>
      chapterList.find((c) => c.chapterNumber === selectedChapterNum) ??
      chapterList[0],
    [chapterList, selectedChapterNum],
  );

  const activeScenario = scenarios[activeScenarioIdx] ?? null;
  const activeCut: StoryboardCut | null =
    activeScenario?.cuts[activeCutIdx] ?? null;
  const effectiveScenarioTier: Tier =
    scenarioTierOverride === 'INHERIT' ? globalTier : scenarioTierOverride;
  const effectiveImageTier: Tier =
    imageTierOverride === 'INHERIT' ? globalTier : imageTierOverride;

  const handleGenerateScenarios = async () => {
    setLoadingScenarios(true);
    setStatusNote(`제${currentChapter.chapterNumber}장 시나리오 3안 생성 중...`);
    try {
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'SCENARIOS',
          projectTitle,
          chapter: currentChapter,
          chapterTitle: currentChapter.title,
          chapterContent: currentChapter.content,
          scenarioTier: effectiveScenarioTier,
          tier: effectiveScenarioTier,
        }),
      });
      const data = (await res.json()) as {
        scenarios?: StoryboardScenario[];
        error?: string;
      };
      if (!res.ok || !data.scenarios) {
        throw new Error(data.error || '시나리오 생성 실패');
      }
      setScenarios(data.scenarios);
      setActiveScenarioIdx(0);
      setActiveCutIdx(0);
      setStatusNote(
        '시나리오 3안 준비 완료. 원하는 박스의 [컷생성]을 누르고 마음에 들면 [확정]하세요.',
      );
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
    const targetTier = overrideTier ?? effectiveImageTier;
    const targetRes = overrideRes ?? resolution;

    const runTask = async () => {
      activeQueueCount.current += 1;
      const cutObj = scenariosRef.current[scenarioIdx]?.cuts[cutIdx];
      const cutPrompt = cutObj?.visualPrompt ?? '';

      setScenarios((prev) =>
        prev.map((sc, sI) =>
          sI !== scenarioIdx
            ? sc
            : {
                ...sc,
                cuts: sc.cuts.map((c, cI) =>
                  cI !== cutIdx
                    ? c
                    : { ...c, status: 'GENERATING', errorMessage: undefined },
                ),
              },
        ),
      );

      try {
        const res = await fetch('/api/storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'CUT_IMAGE',
            prompt: cutPrompt,
            visualPrompt: cutPrompt,
            imageStyleId: selectedStyleId,
            tier: targetTier,
            resolution: targetRes,
          }),
        });
        const data = (await res.json()) as {
          imageUrl?: string;
          error?: string;
        };
        if (!res.ok || !data.imageUrl) {
          throw new Error(data.error || `이미지 생성 실패 (${res.status})`);
        }

        if (cutObj) {
          const slotKey = `${scenarioIdx}-${cutObj.index}`;
          setSlotImagesMap((prev) => ({
            ...prev,
            [slotKey]: [data.imageUrl!, data.imageUrl!, data.imageUrl!],
          }));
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
        setStatusNote(`컷 #${cutObj?.index ?? cutIdx + 1} 재생성 오류: ${msg}`);
        setScenarios((prev) =>
          prev.map((sc, sI) =>
            sI !== scenarioIdx
              ? sc
              : {
                  ...sc,
                  cuts: sc.cuts.map((c, cI) =>
                    cI !== cutIdx
                      ? c
                      : { ...c, status: 'ERROR', errorMessage: msg },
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

    if (activeQueueCount.current < 1) {
      void runTask();
    } else {
      pendingQueue.current.push(runTask);
    }
  };

  const updateActiveCutSubtitle = (
    patch: Partial<{
      subtitleText: string;
      slotText: string;
      slotIdx: number;
      style: Partial<SubtitleStyle>;
    }>,
  ) => {
    setScenarios((prev) =>
      prev.map((sc, sI) =>
        sI !== activeScenarioIdx
          ? sc
          : {
              ...sc,
              cuts: sc.cuts.map((c, cI) => {
                if (cI !== activeCutIdx) return c;
                const currentLines = getCutSubtitleLines(c);
                const targetSlot = patch.slotIdx ?? activeSubtitleSlotIdx;
                let nextLines = currentLines;
                let nextSubtitleText = c.subtitleText;

                if (patch.slotText !== undefined) {
                  nextLines = [...currentLines];
                  nextLines[targetSlot] = patch.slotText;
                  nextSubtitleText = nextLines.join('\n');
                } else if (patch.subtitleText !== undefined) {
                  nextSubtitleText = patch.subtitleText;
                  const parsed = nextSubtitleText
                    .split(/\n+|\s*\/\s*/)
                    .map((t) => t.trim())
                    .filter(Boolean);
                  nextLines =
                    parsed.length > 0 ? parsed.slice(0, 3) : currentLines;
                }

                const nextSubtitles = nextLines.map((text, idx) => ({
                  id: `cut-${c.index}-sub-${idx + 1}`,
                  cutIndex: c.index,
                  text,
                }));

                return {
                  ...c,
                  subtitleText: nextSubtitleText,
                  subtitles: nextSubtitles,
                  subtitleStyle: { ...c.subtitleStyle, ...(patch.style ?? {}) },
                } as StoryboardCut;
              }),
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
              cuts: sc.cuts.map((c) => ({
                ...c,
                subtitleStyle: { ...styleCopy },
              })),
            },
      ),
    );
    setStatusNote('현재 자막 스타일을 5컷 전체에 적용했습니다.');
  };

  const drawCutWithSubtitle = async (
    ctx: CanvasRenderingContext2D,
    cut: StoryboardCut,
    offsetY: number,
    width = 720,
    height = 1280,
  ) => {
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const slotImgs = slotImagesMap[slotKey] ?? ['', '', ''];
    const lines = getCutSubtitleLines(cut).slice(0, 3);
    const st = cut.subtitleStyle;
    const slotHeight = height / 3;
    const captionBarHeight = Math.max(92, Math.round(st.fontSize * 2.1));

    ctx.fillStyle = '#020617';
    ctx.fillRect(0, offsetY, width, height);

    for (let sIdx = 0; sIdx < 3; sIdx += 1) {
      const slotTop = offsetY + sIdx * slotHeight;
      const mediaHeight = Math.max(60, slotHeight - captionBarHeight);
      const slotSrc =
        slotImgs[sIdx] ||
        cut.imageUrl ||
        slotImgs.find((u) => Boolean(u)) ||
        '';

      if (slotSrc) {
        try {
          const slotImg = await loadCanvasImage(slotSrc);
          const scale = Math.max(
            width / slotImg.width,
            mediaHeight / slotImg.height,
          );
          const dw = slotImg.width * scale;
          const dh = slotImg.height * scale;
          const dx = (width - dw) / 2;
          const dy = slotTop + (mediaHeight - dh) / 2;
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, slotTop, width, mediaHeight);
          ctx.clip();
          ctx.drawImage(slotImg, dx, dy, dw, dh);
          ctx.restore();
        } catch {
          ctx.fillStyle = '#090d16';
          ctx.fillRect(0, slotTop, width, mediaHeight);
        }
      }

      const yRatio = Math.max(0.1, Math.min(0.95, st.yPercent / 100));
      const barTop = Math.max(
        slotTop,
        Math.min(
          slotTop + slotHeight - captionBarHeight,
          slotTop + (slotHeight - captionBarHeight) * yRatio,
        ),
      );

      ctx.fillStyle = hexToRgba(st.bgColor, Math.max(0.55, st.bgOpacity));
      ctx.fillRect(0, barTop, width, captionBarHeight);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 2;
      ctx.strokeRect(0, slotTop, width, slotHeight);

      const line = lines[sIdx] || '';
      if (line) {
        ctx.save();
        ctx.font = `700 ${st.fontSize}px "Pretendard", "Noto Sans KR", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const ly = barTop + captionBarHeight / 2;
        if (st.strokeWidth > 0) {
          ctx.lineWidth = st.strokeWidth * 2;
          ctx.strokeStyle = st.strokeColor;
          ctx.strokeText(line, width / 2, ly, width - 72);
        }
        ctx.fillStyle = st.color;
        ctx.fillText(line, width / 2, ly, width - 72);
        ctx.restore();
      }
    }
  };

  const renderCompositeCanvas = async (
    cut: StoryboardCut,
    width = 720,
    height = 1280,
  ): Promise<HTMLCanvasElement> => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D 컨텍스트를 생성할 수 없습니다.');
    await drawCutWithSubtitle(ctx, cut, 0, width, height);
    return canvas;
  };

  const handleOpenLargeCompositePreview = async (
    cut: StoryboardCut,
    slotIdx?: number,
  ) => {
    if (typeof slotIdx === 'number') {
      setActiveSubtitleSlotIdx(slotIdx);
    }
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const confKey = activeScenario
      ? makeCutKey(
          projectTitle,
          currentChapter.chapterNumber,
          activeScenario.id,
          cut.index,
        )
      : '';
    const savedRecord = confKey ? confirmedCutsMap[confKey] : undefined;

    try {
      const canvas = await renderCompositeCanvas(cut, 720, 1280);
      const url = canvas.toDataURL('image/png');
      setPreviewUrl(url);
      setPreviewTitle(
        `제${currentChapter.chapterNumber}장 · 컷 #${cut.index}${
          typeof slotIdx === 'number' ? ` (${slotIdx + 1}/3)` : ''
        } 자막 합성 미리보기`,
      );
      setPreviewOpen(true);
    } catch {
      const fallback =
        savedRecord?.compositeDataUrl ||
        slotImagesMap[slotKey]?.[slotIdx ?? 0] ||
        cut.imageUrl ||
        '';
      if (fallback) {
        setPreviewUrl(fallback);
        setPreviewTitle(`컷 #${cut.index} 원본 보기`);
        setPreviewOpen(true);
      } else {
        setStatusNote(`컷 #${cut.index}에 표시할 이미지가 없습니다.`);
      }
    }
  };

  const handleConfirmCut = async (cut: StoryboardCut) => {
    if (!activeScenario) return;
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const slotImgs: [string, string, string] = slotImagesMap[slotKey] ?? [
      cut.imageUrl || '',
      cut.imageUrl || '',
      cut.imageUrl || '',
    ];
    const hasAnyImg = Boolean(cut.imageUrl) || slotImgs.some(Boolean);
    if (!hasAnyImg) {
      setStatusNote(`컷 #${cut.index}는 생성된 이미지가 없어 확정할 수 없습니다.`);
      return;
    }

    let compositeDataUrl: string | undefined;
    try {
      const canvas = await renderCompositeCanvas(cut, 540, 960);
      compositeDataUrl = canvas.toDataURL('image/jpeg', 0.82);
    } catch {
      compositeDataUrl = undefined;
    }

    const key = makeCutKey(
      projectTitle,
      currentChapter.chapterNumber,
      activeScenario.id,
      cut.index,
    );

    const record: ConfirmedCutRecord = {
      confirmedAt: new Date().toISOString(),
      imageUrl: cut.imageUrl || slotImgs.find(Boolean) || '',
      slotImages: slotImgs,
      subtitleText: cut.subtitleText,
      subtitles: (cut as StoryboardCut & ExtendedCutFields).subtitles,
      subtitleStyle: { ...cut.subtitleStyle },
      compositeDataUrl,
    };

    setConfirmedCutsMap((prev) => ({ ...prev, [key]: record }));
    setStatusNote(
      `컷 #${cut.index} 확정 완료! 새로고침해도 유지됩니다.`,
    );
  };

  const handleDownloadComposite = async (cut: StoryboardCut) => {
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const hasAnyImage =
      Boolean(cut.imageUrl) ||
      Boolean(slotImagesMap[slotKey]?.some((u) => Boolean(u)));
    if (!hasAnyImage) {
      setStatusNote(`컷 #${cut.index}에 생성된 이미지가 없습니다.`);
      return;
    }

    try {
      const canvas = await renderCompositeCanvas(cut, 720, 1280);
      const dataUrl = canvas.toDataURL('image/png');
      setPreviewUrl(dataUrl);

      const link = document.createElement('a');
      link.download = `${projectTitle}_ch${currentChapter.chapterNumber}_cut${cut.index}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setStatusNote(`컷 #${cut.index} PNG 다운로드 완료.`);
    } catch (err) {
      setStatusNote(
        err instanceof Error
          ? `다운로드 실패: ${err.message}`
          : '다운로드 실패',
      );
    }
  };

  const handleDownloadVerticalStrip = async (cuts: StoryboardCut[]) => {
    if (!cuts.length) return;
    const width = 720;
    const cutHeight = 1280;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = cutHeight * cuts.length;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    for (let i = 0; i < cuts.length; i += 1) {
      await drawCutWithSubtitle(ctx, cuts[i], i * cutHeight, width, cutHeight);
    }

    const link = document.createElement('a');
    link.download = `${projectTitle}_ch${currentChapter.chapterNumber}_webtoon_strip.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-[#0b101b] p-2.5 text-slate-100 sm:p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-base font-bold text-white">
            2단계: 웹툰 스튜디오 (제{currentChapter.chapterNumber}장)
          </h2>
          <p className="text-xs text-slate-400">
            {projectTitle} · 컷 클릭 시 자막 합성 대형 보기 · 컷별 [확정] 자동 보존
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={resolution}
            onChange={(e) => setResolution(e.target.value as ImageResolution)}
            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="720p">720p (9:16 출판용)</option>
            <option value="360p">360p (9:16 초안)</option>
          </select>
          <button
            type="button"
            disabled={
              !activeScenario ||
              activeScenario.cuts.every(
                (c, i) =>
                  !c.imageUrl &&
                  !slotImagesMap[`${activeScenarioIdx}-${i + 1}`]?.some(Boolean),
              )
            }
            onClick={() =>
              activeScenario &&
              void handleDownloadVerticalStrip(activeScenario.cuts)
            }
            className="shrink-0 whitespace-nowrap rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
          >
            세로 통이미지 PNG 다운로드
          </button>
          <span className="shrink-0 whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1 text-xs font-semibold text-emerald-300">
            확정 {Object.keys(confirmedCutsMap).length}컷
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedChapterNum}
            onChange={(e) => setSelectedChapterNum(Number(e.target.value))}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs"
          >
            {chapterList.map((ch) => (
              <option key={ch.chapterNumber} value={ch.chapterNumber}>
                {ch.title}
              </option>
            ))}
          </select>

          <select
            value={scenarioTierOverride}
            onChange={(e) =>
              setScenarioTierOverride(e.target.value as ScenarioTierOverride)
            }
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300"
          >
            <option value="INHERIT">
              시나리오 엔진: 상단({globalTier}) 따라감
            </option>
            <option value="FLASH">시나리오: FLASH</option>
            <option value="PRO">시나리오: PRO</option>
            <option value="ULTRA">시나리오: ULTRA</option>
          </select>

          <select
            value={imageTierOverride}
            onChange={(e) =>
              setImageTierOverride(e.target.value as ScenarioTierOverride)
            }
            className="rounded-lg border border-emerald-700/70 bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-emerald-300"
          >
            <option value="INHERIT">
              이미지 품질: 상단({globalTier}) 따라감
            </option>
            <option value="FLASH">이미지: FLASH</option>
            <option value="PRO">이미지: PRO</option>
            <option value="ULTRA">이미지: ULTRA</option>
          </select>
        </div>

        <button
          type="button"
          disabled={loadingScenarios}
          onClick={handleGenerateScenarios}
          className="shrink-0 whitespace-nowrap rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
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
              className={`shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium ${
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-2">
          {activeScenario ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
              {activeScenario.cuts.map((cut, cIdx) => {
                const selected = activeCutIdx === cIdx;
                const direction = getCutDirection(cut);
                const subtitleLines = getCutSubtitleLines(cut);
                const slotKey = `${activeScenarioIdx}-${cut.index}`;
                const slotImgs = slotImagesMap[slotKey] ?? ['', '', ''];
                const slotStatuses = slotStatusMap[slotKey] ?? [
                  'IDLE',
                  'IDLE',
                  'IDLE',
                ];
                const slotErrors = slotErrorMap[slotKey] ?? ['', '', ''];
                const confKey = makeCutKey(
                  projectTitle,
                  currentChapter.chapterNumber,
                  activeScenario.id,
                  cut.index,
                );
                const confirmedRecord = confirmedCutsMap[confKey];
                const isConfirmed = Boolean(confirmedRecord);
                const hasAnyImg =
                  Boolean(cut.imageUrl) ||
                  slotImgs.some(Boolean) ||
                  Boolean(confirmedRecord?.compositeDataUrl);

                return (
                  <div
                    key={cut.index}
                    onClick={() => {
                      setActiveCutIdx(cIdx);
                      if (hasAnyImg) {
                        void handleOpenLargeCompositePreview(cut);
                      }
                    }}
                    className={`flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-slate-900 transition ${
                      selected
                        ? 'border-emerald-400 ring-1 ring-emerald-400/50'
                        : 'border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/90 px-2.5 py-1.5 text-[11px]">
                      <span className="font-bold text-slate-200">
                        컷 #{cut.index}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          isConfirmed
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {isConfirmed ? '확정됨' : '미확정'}
                      </span>
                    </div>

                    <div className="flex flex-col divide-y divide-slate-700 bg-slate-950">
                      {[0, 1, 2].map((slotIdx) => {
                        const slotLine = subtitleLines[slotIdx] || '';
                        const slotImgSrc =
                          slotImgs[slotIdx] ||
                          (slotIdx === 0 ? cut.imageUrl : '') ||
                          confirmedRecord?.compositeDataUrl ||
                          '';
                        const slotStatus = slotStatuses[slotIdx] || cut.status;
                        const slotErr = slotErrors[slotIdx] || '';
                        const slotPrompt = `${cut.visualPrompt} | panel ${slotIdx + 1}/3 | beat: ${slotLine} | camera: ${cut.cameraAngle} | action: ${cut.actionDesc} | no text, no speech bubbles, no captions, clean 9:16 vertical frame`;

                        return (
                          <div
                            key={`${cut.index}-slot-${slotIdx}`}
                            className="flex flex-col"
                          >
                            <div
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveCutIdx(cIdx);
                                setActiveSubtitleSlotIdx(slotIdx);
                                if (slotImgSrc) {
                                  void handleOpenLargeCompositePreview(
                                    cut,
                                    slotIdx,
                                  );
                                }
                              }}
                              className="relative aspect-[9/5.3] w-full overflow-hidden bg-slate-950"
                            >
                              {slotImgSrc ? (
                                <img
                                  src={slotImgSrc}
                                  alt={`컷 ${cut.index} - ${slotIdx + 1}/3 장면`}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full flex-col items-center justify-center gap-1 border border-dashed border-slate-800 p-2 text-center">
                                  <span className="text-[10px] font-semibold text-slate-400">
                                    컷 #{cut.index} · {slotIdx + 1}/3컷 ·{' '}
                                    {slotStatus}
                                  </span>
                                  {slotErr && (
                                    <span className="line-clamp-2 text-[9px] text-rose-400">
                                      {slotErr}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setActiveCutIdx(cIdx);
                                      setActiveSubtitleSlotIdx(slotIdx);
                                      setSlotStatusMap((prev) => {
                                        const cur = prev[slotKey] ?? [
                                          'IDLE',
                                          'IDLE',
                                          'IDLE',
                                        ];
                                        const next: [
                                          SlotStatus,
                                          SlotStatus,
                                          SlotStatus,
                                        ] = [...cur] as [
                                          SlotStatus,
                                          SlotStatus,
                                          SlotStatus,
                                        ];
                                        next[slotIdx] = 'GENERATING';
                                        return { ...prev, [slotKey]: next };
                                      });
                                      setSlotErrorMap((prev) => {
                                        const cur = prev[slotKey] ?? [
                                          '',
                                          '',
                                          '',
                                        ];
                                        const next: [string, string, string] =
                                          [...cur] as [string, string, string];
                                        next[slotIdx] = '';
                                        return { ...prev, [slotKey]: next };
                                      });

                                      void (async () => {
                                        try {
                                          const res = await fetch(
                                            '/api/storyboard',
                                            {
                                              method: 'POST',
                                              headers: {
                                                'Content-Type':
                                                  'application/json',
                                              },
                                              body: JSON.stringify({
                                                mode: 'CUT_IMAGE',
                                                prompt: slotPrompt,
                                                visualPrompt: slotPrompt,
                                                imageStyleId: selectedStyleId,
                                                tier: effectiveImageTier,
                                                resolution,
                                              }),
                                            },
                                          );
                                          const data = (await res.json()) as {
                                            imageUrl?: string;
                                            error?: string;
                                          };
                                          const url = String(
                                            data?.imageUrl ?? '',
                                          );
                                          if (!res.ok || !url) {
                                            throw new Error(
                                              data?.error ||
                                                `HTTP ${res.status}`,
                                            );
                                          }
                                          setSlotImagesMap((prev) => {
                                            const cur = prev[slotKey] ?? [
                                              '',
                                              '',
                                              '',
                                            ];
                                            const next: [
                                              string,
                                              string,
                                              string,
                                            ] = [...cur] as [
                                              string,
                                              string,
                                              string,
                                            ];
                                            next[slotIdx] = url;
                                            return { ...prev, [slotKey]: next };
                                          });
                                          setSlotStatusMap((prev) => {
                                            const cur = prev[slotKey] ?? [
                                              'IDLE',
                                              'IDLE',
                                              'IDLE',
                                            ];
                                            const next: [
                                              SlotStatus,
                                              SlotStatus,
                                              SlotStatus,
                                            ] = [...cur] as [
                                              SlotStatus,
                                              SlotStatus,
                                              SlotStatus,
                                            ];
                                            next[slotIdx] = 'DONE';
                                            return { ...prev, [slotKey]: next };
                                          });
                                          if (slotIdx === 0) {
                                            setScenarios((prev) =>
                                              prev.map((sc, sI) =>
                                                sI !== activeScenarioIdx
                                                  ? sc
                                                  : {
                                                      ...sc,
                                                      cuts: sc.cuts.map((c, i) =>
                                                        i !== cIdx
                                                          ? c
                                                          : {
                                                              ...c,
                                                              imageUrl: url,
                                                              status: 'DONE',
                                                            },
                                                      ),
                                                    },
                                              ),
                                            );
                                          }
                                        } catch (err) {
                                          const msg =
                                            err instanceof Error
                                              ? err.message
                                              : '생성 실패';
                                          setSlotErrorMap((prev) => {
                                            const cur = prev[slotKey] ?? [
                                              '',
                                              '',
                                              '',
                                            ];
                                            const next: [string, string, string] =
                                              [...cur] as [
                                                string,
                                                string,
                                                string,
                                              ];
                                            next[slotIdx] = msg;
                                            return { ...prev, [slotKey]: next };
                                          });
                                          setSlotStatusMap((prev) => {
                                            const cur = prev[slotKey] ?? [
                                              'IDLE',
                                              'IDLE',
                                              'IDLE',
                                            ];
                                            const next: [
                                              SlotStatus,
                                              SlotStatus,
                                              SlotStatus,
                                            ] = [...cur] as [
                                              SlotStatus,
                                              SlotStatus,
                                              SlotStatus,
                                            ];
                                            next[slotIdx] = 'ERROR';
                                            return { ...prev, [slotKey]: next };
                                          });
                                        }
                                      })();
                                    }}
                                    disabled={slotStatus === 'GENERATING'}
                                    className="shrink-0 whitespace-nowrap rounded-md bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                                  >
                                    {slotStatus === 'GENERATING'
                                      ? '생성 중...'
                                      : `${slotIdx + 1}/3 컷생성`}
                                  </button>
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveCutIdx(cIdx);
                                setActiveSubtitleSlotIdx(slotIdx);
                              }}
                              className={`w-full border-t px-2 py-1.5 text-center transition ${
                                selected && activeSubtitleSlotIdx === slotIdx
                                  ? 'border-emerald-400 bg-emerald-950/60 ring-1 ring-inset ring-emerald-400/70'
                                  : 'border-slate-800 bg-slate-900/95 hover:bg-slate-800/90'
                              }`}
                            >
                              <div className="text-[9px] font-bold text-emerald-300">
                                {slotIdx + 1}/3 자막{' '}
                                {selected && activeSubtitleSlotIdx === slotIdx
                                  ? '· 선택됨'
                                  : ''}
                              </div>
                              <div
                                style={{
                                  color: cut.subtitleStyle.color,
                                  backgroundColor: hexToRgba(
                                    cut.subtitleStyle.bgColor,
                                    Math.max(0.45, cut.subtitleStyle.bgOpacity),
                                  ),
                                  fontSize: `${Math.max(10, Math.round(cut.subtitleStyle.fontSize * 0.34))}px`,
                                }}
                                className="mt-0.5 break-words rounded px-1.5 py-1 font-bold leading-snug"
                              >
                                {slotLine || '-'}
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    <div className="space-y-2 border-t border-slate-800 bg-slate-950/80 p-2.5 text-[11px]">
                      <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-900/90 p-2 leading-snug text-slate-200">
                        <div>
                          <span className="font-semibold text-amber-300">
                            대사:
                          </span>{' '}
                          {direction.dialogue || '-'}
                        </div>
                        <div>
                          <span className="font-semibold text-sky-300">
                            행동:
                          </span>{' '}
                          {direction.actionDesc || '-'}
                        </div>
                        <div>
                          <span className="font-semibold text-pink-300">
                            감정:
                          </span>{' '}
                          {direction.expressionDesc || '-'}
                        </div>
                        <div>
                          <span className="font-semibold text-emerald-300">
                            카메라:
                          </span>{' '}
                          {direction.cameraAngle || '-'}
                        </div>
                        <div>
                          <span className="font-semibold text-purple-300">
                            SFX:
                          </span>{' '}
                          {direction.sfx || '-'}
                        </div>
                        <div>
                          <span className="font-semibold text-indigo-300">
                            BGM:
                          </span>{' '}
                          {direction.bgmMood || '-'}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-1 border-t border-slate-800 p-2 text-[11px]">
                      <button
                        type="button"
                        disabled={!hasAnyImg}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleConfirmCut(cut);
                        }}
                        className={`whitespace-nowrap rounded border px-1.5 py-1.5 font-bold disabled:opacity-40 ${
                          isConfirmed
                            ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                            : 'border-amber-400/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                        }`}
                      >
                        {isConfirmed ? '확정됨' : '확정'}
                      </button>
                      <button
                        type="button"
                        disabled={cut.status === 'GENERATING'}
                        onClick={(e) => {
                          e.stopPropagation();
                          enqueueCutGeneration(activeScenarioIdx, cIdx);
                        }}
                        className="whitespace-nowrap rounded border border-slate-600 bg-slate-800 px-1.5 py-1.5 font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
                      >
                        재생성
                      </button>
                      <button
                        type="button"
                        disabled={!hasAnyImg}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleOpenLargeCompositePreview(cut);
                        }}
                        className="whitespace-nowrap rounded border border-sky-500/50 bg-sky-500/15 px-1.5 py-1.5 font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-40"
                      >
                        큰 미리보기
                      </button>
                      <button
                        type="button"
                        disabled={!hasAnyImg}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadComposite(cut);
                        }}
                        className="whitespace-nowrap rounded border border-emerald-500/50 bg-emerald-500/20 px-1.5 py-1.5 font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-40"
                      >
                        저장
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
        </div>

        {/* 우측 자막 설정 + 실시간 9:16 미리보기 */}
        <aside className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <h3 className="text-sm font-bold text-white">
            자막 설정 (컷 #{activeCut?.index ?? '-'} ·{' '}
            {activeSubtitleSlotIdx + 1}/3)
          </h3>

          {activeCut ? (
            <>
              <div
                onClick={() => void handleOpenLargeCompositePreview(activeCut)}
                className="relative mx-auto aspect-[9/16] w-44 cursor-pointer overflow-hidden rounded-lg border border-slate-700 bg-slate-950"
                title="클릭하면 자막 합성 대형 화면으로 열립니다"
              >
                {[0, 1, 2].map((sIdx) => {
                  const slotKey = `${activeScenarioIdx}-${activeCut.index}`;
                  const slotImgs = slotImagesMap[slotKey] ?? ['', '', ''];
                  const src =
                    slotImgs[sIdx] ||
                    activeCut.imageUrl ||
                    slotImgs.find(Boolean) ||
                    '';
                  const line = getCutSubtitleLines(activeCut)[sIdx] || '';
                  const st = activeCut.subtitleStyle;
                  const topPct = Math.max(
                    5,
                    Math.min(75, (st.yPercent / 100) * 70),
                  );
                  return (
                    <div
                      key={`mini-${sIdx}`}
                      className="relative h-1/3 w-full overflow-hidden border-b border-slate-800 last:border-b-0"
                    >
                      {src && (
                        <img
                          src={src}
                          alt={`미리보기 ${sIdx + 1}`}
                          className="h-full w-full object-cover"
                        />
                      )}
                      <div
                        style={{
                          top: `${topPct}%`,
                          color: st.color,
                          backgroundColor: hexToRgba(
                            st.bgColor,
                            Math.max(0.55, st.bgOpacity),
                          ),
                          fontSize: `${Math.max(8, Math.round(st.fontSize * 0.24))}px`,
                        }}
                        className="absolute inset-x-1 rounded px-1 py-0.5 text-center font-bold leading-tight"
                      >
                        {line}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-1">
                {[0, 1, 2].map((slotIdx) => (
                  <button
                    key={`slot-tab-${slotIdx}`}
                    type="button"
                    onClick={() => setActiveSubtitleSlotIdx(slotIdx)}
                    className={`rounded border py-1 text-[11px] font-semibold ${
                      activeSubtitleSlotIdx === slotIdx
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    {slotIdx + 1}/3 자막
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                value={
                  getCutSubtitleLines(activeCut)[activeSubtitleSlotIdx] ?? ''
                }
                onChange={(e) =>
                  updateActiveCutSubtitle({
                    slotIdx: activeSubtitleSlotIdx,
                    slotText: e.target.value,
                  })
                }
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
                    updateActiveCutSubtitle({
                      style: { yPercent: Number(e.target.value) },
                    })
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
                    updateActiveCutSubtitle({
                      style: { fontSize: Number(e.target.value) },
                    })
                  }
                  className="mt-1 w-full accent-emerald-400"
                />
              </label>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="text-slate-200">
                  글자색
                  <input
                    type="color"
                    value={activeCut.subtitleStyle.color}
                    onChange={(e) =>
                      updateActiveCutSubtitle({
                        style: { color: e.target.value },
                      })
                    }
                    className="mt-1 h-8 w-full cursor-pointer rounded border border-slate-500 bg-slate-900 p-0.5"
                  />
                </label>
                <label className="text-slate-200">
                  박스색
                  <input
                    type="color"
                    value={activeCut.subtitleStyle.bgColor}
                    onChange={(e) =>
                      updateActiveCutSubtitle({
                        style: { bgColor: e.target.value },
                      })
                    }
                    className="mt-1 h-8 w-full cursor-pointer rounded border border-slate-500 bg-slate-900 p-0.5"
                  />
                </label>
              </div>

              <label className="block text-xs text-slate-300">
                박스 투명도:{' '}
                {Math.round(activeCut.subtitleStyle.bgOpacity * 100)}%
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
      </div>

      {previewOpen && previewUrl && (
        <div
          onClick={() => setPreviewOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92vh] max-w-xl flex-col items-center gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4"
          >
            <div className="w-full text-center text-sm font-bold text-white">
              {previewTitle || '자막 합성 미리보기'}
            </div>
            <img
              src={previewUrl}
              alt="자막 합성 대형 미리보기"
              className="max-h-[76vh] w-auto rounded-lg border border-slate-700"
            />
            <div className="flex items-center gap-2">
              {activeCut && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleConfirmCut(activeCut)}
                    className="rounded-lg bg-amber-400 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
                  >
                    이 컷 확정
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadComposite(activeCut)}
                    className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                  >
                    PNG 저장
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="rounded-lg border border-slate-600 bg-slate-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
