'use client';

import React, { useState, useEffect } from 'react';
import { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';

const STORAGE_KEY = 'ONE_STOP_STUDIO_V1_STATE';
const TOTAL_CHAPTERS = 30;

type ActiveStage = 'NOVEL' | 'STORYBOARD' | 'VIDEO';

interface ChapterOutlineItem {
  chapter: number;
  title: string;
  summary: string;
}

interface FriendlyModalState {
  isOpen: boolean;
  title: string;
  message: string;
  suggestedTiers: ModelTier[];
  retryAction: ((overrideTier?: ModelTier) => Promise<void> | void) | null;
}

const STAGE_MODE_GUIDES: Record<ActiveStage, Record<ModelTier, string>> = {
  NOVEL: {
    FLASH: '⚡ 빠른 템포와 사건 전개 · 3분 분량 초안을 속도감 있게 뽑을 때 추천',
    PRO: '🎯 자연스러운 맥락과 감정선 · 인물 반응과 장면 연결을 매끄럽게 다듬을 때 추천',
    ULTRA: '🎬 묵직한 긴장감과 서사 깊이 · 복선, 숨은 감정, 여운을 살릴 때 추천',
  },
  STORYBOARD: {
    FLASH: '⚡ 빠른 콘티 구성 · 컷 분할과 화면 흐름을 신속하게 잡을 때 추천',
    PRO: '🎯 장면 연결과 연출 균형 · 앵글 변화와 대사 호흡을 자연스럽게 맞출 때 추천',
    ULTRA: '🎬 극적인 구도와 분위기 연출 · 시선 끌림과 장면의 밀도를 깊게 살릴 때 추천',
  },
  VIDEO: {
    FLASH: '⚡ 빠른 클립 생성 · 10초 단위 움직임을 신속하게 뽑아볼 때 추천',
    PRO: '🎯 매끄러운 동작 흐름 · 컷 간 연결감과 카메라 움직임을 안정적으로 맞출 때 추천',
    ULTRA: '🎬 몰입감 있는 모션 연출 · 긴장감과 시네마틱한 분위기를 강조할 때 추천',
  },
};

function isBusyOrTimeoutError(rawMessage: string): boolean {
  const lower = (rawMessage || '').toLowerCase();
  return (
    lower.includes('524') ||
    lower.includes('504') ||
    lower.includes('503') ||
    lower.includes('502') ||
    lower.includes('429') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('overloaded') ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('resource_exhausted') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('비어 있습니다') ||
    lower.includes('max_tokens')
  );
}

function getSuggestedTiersForError(tier: ModelTier): ModelTier[] {
  if (tier === 'ULTRA') return ['PRO', 'FLASH'];
  if (tier === 'PRO') return ['FLASH'];
  return [];
}

function formatFriendlyErrorMessage(rawMessage: string, tier: ModelTier): string {
  if (!isBusyOrTimeoutError(rawMessage)) {
    return rawMessage || '요청 처리 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }

  if (tier === 'ULTRA') {
    return '지금은 AI 사용자가 많아 잠시 후 다시 명령하시거나 PRO 또는 FLASH 모드를 사용하여 다시 시도해 보세요.';
  }
  if (tier === 'PRO') {
    return '지금은 AI 사용자가 많아 잠시 후 다시 명령하시거나 FLASH 모드를 사용하여 다시 시도해 보세요.';
  }
  return '지금은 AI 사용자가 많아 잠시 후 다시 명령해 주세요.';
}

export default function OneStopStudioPage() {
  const [isHydrated, setIsHydrated] = useState(false);

  const [selectedTier, setSelectedTier] = useState<ModelTier>('FLASH');
  const [activeStage, setActiveStage] = useState<ActiveStage>('NOVEL');
  const [apiMode, setApiMode] = useState<'SERVICE_API' | 'BYOK'>('SERVICE_API');
  const [byokKey, setByokKey] = useState('');
  const [isOutlineLoading, setIsOutlineLoading] = useState(false);
  const [isNovelLoading, setIsNovelLoading] = useState(false);
  const [isSbLoading, setIsSbLoading] = useState(false);
  const [isVideoBatchRunning, setIsVideoBatchRunning] = useState(false);
  const [copiedNovel, setCopiedNovel] = useState(false);

  const [modalState, setModalState] = useState<FriendlyModalState>({
    isOpen: false,
    title: '',
    message: '',
    suggestedTiers: [],
    retryAction: null,
  });

  const [genre, setGenre] = useState('회귀/판타지 무협');
  const [protagonist, setProtagonist] = useState('검은 도포를 입은 20대 초반의 냉철한 검사, 오른쪽 눈 밑에 흉터');
  const [ifVariable, setIfVariable] = useState('기본 전개: 사부님의 비급을 무사히 전수받음');

  const [outlineIntent, setOutlineIntent] = useState('');
  const [outlineList, setOutlineList] = useState<ChapterOutlineItem[]>([]);
  const [outlineVersion, setOutlineVersion] = useState(0);
  const [showOutlineList, setShowOutlineList] = useState(true);

  const [currentChapter, setCurrentChapter] = useState(1);
  const [chapterVersion, setChapterVersion] = useState(1);
  const [novelContent, setNovelContent] = useState('');

  const [storyboards, setStoryboards] = useState<StoryboardItem[]>([]);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);

  const [videoClipsByScene, setVideoClipsByScene] = useState<Record<number, VideoClipUnit[]>>({});

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.selectedTier) setSelectedTier(parsed.selectedTier);
        if (parsed.activeStage) setActiveStage(parsed.activeStage);
        if (parsed.genre) setGenre(parsed.genre);
        if (parsed.protagonist) setProtagonist(parsed.protagonist);
        if (parsed.ifVariable) setIfVariable(parsed.ifVariable);
        if (typeof parsed.outlineIntent === 'string') setOutlineIntent(parsed.outlineIntent);
        if (Array.isArray(parsed.outlineList)) setOutlineList(parsed.outlineList);
        if (typeof parsed.outlineVersion === 'number') setOutlineVersion(parsed.outlineVersion);
        if (typeof parsed.showOutlineList === 'boolean') setShowOutlineList(parsed.showOutlineList);
        if (typeof parsed.currentChapter === 'number') setCurrentChapter(parsed.currentChapter);
        if (parsed.chapterVersion) setChapterVersion(parsed.chapterVersion);
        if (parsed.novelContent) setNovelContent(parsed.novelContent);
        if (parsed.storyboards) setStoryboards(parsed.storyboards);
        if (typeof parsed.selectedSceneIdx === 'number') setSelectedSceneIdx(parsed.selectedSceneIdx);
        if (parsed.videoClipsByScene) setVideoClipsByScene(parsed.videoClipsByScene);
      }
    } catch (e) {
      console.error('localStorage 복원 실패:', e);
    } finally {
      setIsHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    const stateToSave = {
      selectedTier,
      activeStage,
      genre,
      protagonist,
      ifVariable,
      outlineIntent,
      outlineList,
      outlineVersion,
      showOutlineList,
      currentChapter,
      chapterVersion,
      novelContent,
      storyboards,
      selectedSceneIdx,
      videoClipsByScene,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stateToSave));
  }, [
    isHydrated,
    selectedTier,
    activeStage,
    genre,
    protagonist,
    ifVariable,
    outlineIntent,
    outlineList,
    outlineVersion,
    showOutlineList,
    currentChapter,
    chapterVersion,
    novelContent,
    storyboards,
    selectedSceneIdx,
    videoClipsByScene,
  ]);

  const openFriendlyPopup = (
    rawMessage: string,
    tierAtError: ModelTier,
    retryAction?: (overrideTier?: ModelTier) => Promise<void> | void,
    customTitle?: string
  ) => {
    const busy = isBusyOrTimeoutError(rawMessage);
    setModalState({
      isOpen: true,
      title: customTitle || (busy ? '✨ 창작 엔진이 살짝 숨을 고르는 중이에요' : '💬 안내해 드릴 말씀이 있어요'),
      message: formatFriendlyErrorMessage(rawMessage, tierAtError),
      suggestedTiers: busy ? getSuggestedTiersForError(tierAtError) : [],
      retryAction: retryAction || null,
    });
  };

  const closeFriendlyPopup = () => {
    setModalState((prev) => ({ ...prev, isOpen: false }));
  };

  const handleResetWorkspace = () => {
    if (!confirm('저장된 모든 작업 데이터를 초기화하시겠습니까?')) return;
    localStorage.removeItem(STORAGE_KEY);
    window.location.reload();
  };

  const requestApi = async (step: string, payload: any, overrideTier?: ModelTier) => {
    const tierToUse = overrideTier || selectedTier;
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        step,
        tier: tierToUse,
        payload,
        keyConfig: { mode: apiMode, userProvidedKey: byokKey },
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || `HTTP ${res.status} API 호출 오류`);
    }
    return json.data;
  };

  const handleGenerateOutline = async (
    isRegenerate = false,
    overrideTier?: ModelTier
  ) => {
    setActiveStage('NOVEL');
    const tierToUse = overrideTier || selectedTier;
    if (overrideTier && overrideTier !== selectedTier) {
      setSelectedTier(overrideTier);
    }

    setIsOutlineLoading(true);
    try {
      const writtenChaptersCount = novelContent.trim().length > 0 ? currentChapter : 0;
      const existingNovelContext =
        novelContent.trim().length > 0 ? novelContent.trim().slice(-1800) : '';

      const data = await requestApi(
        'OUTLINE',
        {
          genre,
          protagonistSetting: protagonist,
          ifEvent: ifVariable,
          totalChapters: TOTAL_CHAPTERS,
          writtenChaptersCount,
          existingNovelContext,
          previousOutline: isRegenerate ? outlineList : [],
          changeIntent: outlineIntent.trim(),
        },
        tierToUse
      );

      const normalized: ChapterOutlineItem[] = Array.isArray(data?.outlines)
        ? data.outlines.map((item: any, idx: number) => ({
            chapter: typeof item?.chapter === 'number' ? item.chapter : idx + 1,
            title: String(item?.title || `제${idx + 1}장`).trim(),
            summary: String(item?.summary || '').trim(),
          }))
        : [];

      if (normalized.length === 0) {
        throw new Error('30장 스토리 설계도 데이터가 비어 있습니다.');
      }

      setOutlineList(normalized);
      setOutlineVersion((prev) => prev + 1);
      setShowOutlineList(true);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateOutline(isRegenerate, nextTier)
      );
    } finally {
      setIsOutlineLoading(false);
    }
  };

  const handleGenerateNovel = async (
    mode: 'NEW_FIRST' | 'BRANCH' | 'NEXT_CHAPTER' = 'NEW_FIRST',
    overrideTier?: ModelTier
  ) => {
    setActiveStage('NOVEL');
    const tierToUse = overrideTier || selectedTier;
    if (overrideTier && overrideTier !== selectedTier) {
      setSelectedTier(overrideTier);
    }

    setIsNovelLoading(true);
    try {
      let targetChapter = currentChapter;
      let nextVer = 1;
      let previousContent = '';

      if (mode === 'NEW_FIRST') {
        targetChapter = 1;
        nextVer = 1;
      } else if (mode === 'BRANCH') {
        targetChapter = currentChapter;
        nextVer = chapterVersion + 1;
      } else if (mode === 'NEXT_CHAPTER') {
        if (currentChapter >= TOTAL_CHAPTERS) {
          openFriendlyPopup(
            `이미 마지막 제${TOTAL_CHAPTERS}장까지 완성되었어요.`,
            tierToUse,
            undefined,
            '📖 전체 분량 안내'
          );
          return;
        }
        targetChapter = currentChapter + 1;
        nextVer = 1;
        previousContent = novelContent;
      }

      const chapterOutline =
        outlineList.find((item) => item.chapter === targetChapter) || null;

      const fullOutlineSummary =
        outlineList.length > 0
          ? outlineList
              .map((o) => {
                const marker = o.chapter === targetChapter ? ' [★현재 집필 장]' : '';
                return `${o.chapter}장${marker} "${o.title}": ${o.summary}`;
              })
              .join('\n')
          : '';

      const data = await requestApi(
        'NOVEL',
        {
          genre,
          protagonistSetting: protagonist,
          ifEvent: ifVariable,
          chapterNumber: targetChapter,
          totalChapters: TOTAL_CHAPTERS,
          previousContent,
          chapterOutline,
          fullOutlineSummary,
        },
        tierToUse
      );

      setCurrentChapter(targetChapter);
      setChapterVersion(nextVer);

      const cleanedTitle = chapterOutline?.title
        ? chapterOutline.title.replace(/^제?\d+장\s*[-·:.]?\s*/g, '').trim()
        : '';
      const chapterHeader = cleanedTitle
        ? `[제${targetChapter}장 - ${cleanedTitle}]`
        : `[제${targetChapter}장]`;

      const cleanedBody = String(data.content || '')
        .replace(/^\[?제?\d+장[^\n]*\]?\s*\n?/i, '')
        .trim();

      setNovelContent(`${chapterHeader}\n\n${cleanedBody}`);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateNovel(mode, nextTier)
      );
    } finally {
      setIsNovelLoading(false);
    }
  };

  const handleGenerateStoryboards = async (overrideTier?: ModelTier) => {
    setActiveStage('STORYBOARD');
    const tierToUse = overrideTier || selectedTier;
    if (overrideTier && overrideTier !== selectedTier) {
      setSelectedTier(overrideTier);
    }

    if (!novelContent) {
      openFriendlyPopup(
        '먼저 1단계 웹소설을 생성해 주세요.',
        tierToUse,
        undefined,
        '🎬 콘티 준비 안내'
      );
      return;
    }

    setIsSbLoading(true);
    try {
      const data = await requestApi(
        'STORYBOARD',
        {
          novelContent,
          protagonistSetting: protagonist,
          ifEvent: ifVariable,
          chapterNumber: currentChapter,
        },
        tierToUse
      );
      setStoryboards(data.storyboards);
      setSelectedSceneIdx(0);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateStoryboards(nextTier)
      );
    } finally {
      setIsSbLoading(false);
    }
  };

  const handleGenerateStoryboardImage = async (idx: number, overrideTier?: ModelTier) => {
    setActiveStage('STORYBOARD');
    const tierToUse = overrideTier || selectedTier;
    if (overrideTier && overrideTier !== selectedTier) {
      setSelectedTier(overrideTier);
    }

    const targetSb = storyboards[idx];
    if (!targetSb) return;

    setStoryboards((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, imageStatus: 'GENERATING' } : item))
    );

    try {
      const data = await requestApi(
        'STORYBOARD_IMAGE',
        {
          sceneNumber: targetSb.sceneNumber,
          visualPrompt: targetSb.visualPrompt,
        },
        tierToUse
      );

      setStoryboards((prev) =>
        prev.map((item, i) =>
          i === idx
            ? { ...item, referenceImageUrl: data.imageUrl, imageStatus: 'COMPLETED' }
            : item
        )
      );
    } catch (e: any) {
      setStoryboards((prev) =>
        prev.map((item, i) => (i === idx ? { ...item, imageStatus: 'FAILED' } : item))
      );
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateStoryboardImage(idx, nextTier)
      );
    }
  };

  const handleGenerateVideoQueue = async () => {
    setActiveStage('VIDEO');
    if (storyboards.length === 0) {
      openFriendlyPopup(
        '먼저 2단계 콘티를 생성해 주세요.',
        selectedTier,
        undefined,
        '🎞️ 영상 클립 안내'
      );
      return;
    }

    const currentScene = storyboards[selectedSceneIdx];
    const sceneNum = currentScene.sceneNumber;

    setIsVideoBatchRunning(true);

    const initialQueue: VideoClipUnit[] = Array.from({ length: 6 }, (_, i) => ({
      clipIndex: i + 1,
      durationSec: 10,
      motionPrompt: `[콘티 #${sceneNum} - 클립 #${i + 1}] (${i * 10}s~${(i + 1) * 10}s) ${currentScene.cameraAngle} | ${currentScene.visualPrompt}`,
      status: 'QUEUED',
      usedTier: selectedTier,
    }));

    setVideoClipsByScene((prev) => ({ ...prev, [sceneNum]: initialQueue }));

    for (let i = 0; i < 6; i++) {
      const clipIdx = i + 1;

      setVideoClipsByScene((prev) => ({
        ...prev,
        [sceneNum]: prev[sceneNum].map((c) =>
          c.clipIndex === clipIdx ? { ...c, status: 'GENERATING' } : c
        ),
      }));

      try {
        const data = await requestApi('VIDEO_SINGLE', {
          sceneNumber: sceneNum,
          clipIndex: clipIdx,
          motionPrompt: initialQueue[i].motionPrompt,
          referenceImageUrl: currentScene.referenceImageUrl,
        });

        setVideoClipsByScene((prev) => ({
          ...prev,
          [sceneNum]: prev[sceneNum].map((c) =>
            c.clipIndex === clipIdx
              ? { ...c, status: 'COMPLETED', videoUrl: data.videoUrl }
              : c
          ),
        }));
      } catch (err) {
        setVideoClipsByScene((prev) => ({
          ...prev,
          [sceneNum]: prev[sceneNum].map((c) =>
            c.clipIndex === clipIdx ? { ...c, status: 'FAILED' } : c
          ),
        }));
      }
    }

    setIsVideoBatchRunning(false);
  };

  const copyToClipboard = (text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    openFriendlyPopup(
      '클립보드에 깔끔하게 복사되었어요.',
      selectedTier,
      undefined,
      '📋 복사 완료'
    );
  };

  const handleCopyNovel = () => {
    if (!novelContent) return;
    navigator.clipboard.writeText(novelContent);
    setCopiedNovel(true);
    setTimeout(() => setCopiedNovel(false), 1500);
  };

  const currentOutline =
    outlineList.find((item) => item.chapter === currentChapter) || null;
  const currentSceneNumber = storyboards[selectedSceneIdx]?.sceneNumber || 1;
  const currentClips = videoClipsByScene[currentSceneNumber] || [];

  if (!isHydrated) {
    return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">스튜디오 상태 복원 중...</div>;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-[#121824] px-6 py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center space-x-3">
            <img
              src="/nstudio_logo2.jpg"
              alt="N스튜디오"
              className="h-11 w-auto max-w-[320px] object-contain rounded-lg"
            />
          </div>

          <div className="flex items-center space-x-3 text-xs flex-wrap gap-y-2">
            <button
              onClick={handleResetWorkspace}
              className="text-xs bg-rose-950 hover:bg-rose-900 text-rose-300 border border-rose-800 px-2.5 py-1.5 rounded transition"
            >
              작업 초기화
            </button>

            <div className="flex items-center space-x-1 bg-slate-800 p-1 rounded">
              {(['FLASH', 'PRO', 'ULTRA'] as ModelTier[]).map((tier) => (
                <button
                  key={tier}
                  onClick={() => setSelectedTier(tier)}
                  className={`px-3 py-1 rounded font-semibold transition ${
                    selectedTier === tier ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tier}
                </button>
              ))}
            </div>

            <select
              value={apiMode}
              onChange={(e) => setApiMode(e.target.value as any)}
              className="bg-slate-800 border border-slate-700 rounded px-2 py-1.5"
            >
              <option value="SERVICE_API">서버 API 모드</option>
              <option value="BYOK">BYOK (개인 키 입력)</option>
            </select>

            {apiMode === 'BYOK' && (
              <input
                type="password"
                placeholder="API Key 입력..."
                value={byokKey}
                onChange={(e) => setByokKey(e.target.value)}
                className="bg-slate-950 border border-slate-700 rounded px-2 py-1 w-36"
              />
            )}
          </div>
        </div>

        <div className="bg-slate-950/90 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-300 flex items-center justify-between gap-2">
          <span>{STAGE_MODE_GUIDES[activeStage][selectedTier]}</span>
          <span className="text-[11px] text-slate-500 shrink-0">
            {activeStage === 'NOVEL'
              ? '1단계 · 스토리 집필'
              : activeStage === 'STORYBOARD'
              ? '2단계 · 콘티 & 이미지'
              : '3단계 · 숏폼 영상'}
          </span>
        </div>
      </header>

      <main className="flex-1 grid grid-cols-12 gap-4 p-4 overflow-hidden">
        <section
          onClick={() => setActiveStage('NOVEL')}
          className="col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3 overflow-y-auto max-h-[85vh]"
        >
          <div className="flex justify-between items-center border-b border-slate-800 pb-2">
            <h2 className="font-bold text-emerald-400">
              1단계: 웹소설 집필 ({currentChapter}장 / 총 {TOTAL_CHAPTERS}장)
            </h2>
            <span className="text-xs text-slate-400">버전: v1.{chapterVersion}</span>
          </div>

          <div className="bg-slate-950/90 border border-slate-800 rounded px-3 py-2 text-[11px] text-slate-300">
            1장 분량: <span className="text-emerald-400 font-semibold">약 3분 영상 분량</span> · 총 {TOTAL_CHAPTERS}장 구성(약 {TOTAL_CHAPTERS * 3}분 분량)
          </div>

          <div className="space-y-2 text-xs">
            <label className="block text-slate-400">장르 설정</label>
            <input
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
            />
            <label className="block text-slate-400">주인공 마스터 외형/설정 (전 단계 일관성 시드)</label>
            <textarea
              rows={2}
              value={protagonist}
              onChange={(e) => setProtagonist(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
            />
          </div>

          <div className="bg-slate-950 border border-cyan-900/60 rounded p-3 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-cyan-300">
                🗺️ 1~30장 스토리 뼈대 설계 {outlineVersion > 0 ? `(안 #${outlineVersion})` : ''}
              </span>
              {outlineList.length > 0 && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowOutlineList((prev) => !prev);
                  }}
                  className="text-[11px] text-slate-400 hover:text-cyan-300"
                >
                  {showOutlineList ? '접기' : '목록 펼치기'}
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              전체 30장의 제목과 한 줄 소개를 미리 세워 이야기 흐름을 단단하게 잡습니다. 이미 진행한 장이 있으면 앞 흐름과 이어지게 설계합니다.
            </p>

            <input
              value={outlineIntent}
              onChange={(e) => setOutlineIntent(e.target.value)}
              placeholder="원하는 전개/반전/분위기 의도 입력 (예: 중반 배신 반전 강화, 사이다 전개 위주)"
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-slate-200 placeholder:text-slate-500"
            />

            <button
              onClick={(e) => {
                e.stopPropagation();
                handleGenerateOutline(outlineList.length > 0);
              }}
              disabled={isOutlineLoading || isNovelLoading}
              className={`w-full ${
                outlineList.length > 0
                  ? 'bg-indigo-700 hover:bg-indigo-600'
                  : 'bg-cyan-700 hover:bg-cyan-600'
              } text-white font-semibold py-2 rounded transition disabled:opacity-40`}
            >
              {isOutlineLoading
                ? '30장 뼈대 설계 중...'
                : outlineList.length > 0
                ? '다른 흐름으로 변경생성'
                : '1~30장 제목·소개 생성'}
            </button>

            {isOutlineLoading && (
              <div className="bg-slate-900/90 border border-cyan-900/50 rounded p-3 text-center space-y-1">
                <div className="text-lg animate-bounce">🧭</div>
                <div className="text-cyan-300 font-medium">
                  전체 30장의 극적인 스토리 뼈대를 짜는 중입니다...
                </div>
              </div>
            )}

            {outlineList.length > 0 && showOutlineList && (
              <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 pt-1 border-t border-slate-800/80">
                {outlineList.map((item) => {
                  const isCurrent = item.chapter === currentChapter;
                  return (
                    <div
                      key={item.chapter}
                      className={`p-2 rounded border text-[11px] leading-snug ${
                        isCurrent
                          ? 'bg-cyan-950/50 border-cyan-600/80 text-slate-100'
                          : 'bg-slate-900/80 border-slate-800 text-slate-300'
                      }`}
                    >
                      <div className="font-semibold text-cyan-300">
                        {item.chapter}장 · {item.title}
                      </div>
                      <div className="text-slate-400 mt-0.5">{item.summary}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-slate-950 border border-amber-900/60 rounded p-3 space-y-2 text-xs">
            <div className="font-semibold text-amber-400">⚡ IF 시나리오 분기 변수</div>
            <input
              value={ifVariable}
              onChange={(e) => setIfVariable(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-slate-200"
            />
            {currentOutline && (
              <div className="bg-slate-900/90 border border-slate-800 rounded px-2.5 py-1.5 text-[11px] text-slate-300">
                <span className="text-cyan-300 font-semibold">현재 {currentChapter}장 가이드:</span>{' '}
                {currentOutline.title} — {currentOutline.summary}
              </div>
            )}
            <div className="flex space-x-2">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleGenerateNovel('NEW_FIRST');
                }}
                disabled={isNovelLoading}
                className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
              >
                {isNovelLoading ? '생성 중...' : '1장 초안 생성'}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleGenerateNovel('BRANCH');
                }}
                disabled={isNovelLoading || !novelContent}
                className="flex-1 bg-amber-600 hover:bg-amber-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
              >
                IF 변수 반영 재생성
              </button>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleGenerateNovel('NEXT_CHAPTER');
              }}
              disabled={isNovelLoading || !novelContent || currentChapter >= TOTAL_CHAPTERS}
              className="w-full bg-teal-700 hover:bg-teal-600 text-white font-semibold py-2 rounded transition disabled:opacity-40"
            >
              {currentChapter >= TOTAL_CHAPTERS
                ? `총 ${TOTAL_CHAPTERS}장 완료`
                : `다음 장(${currentChapter + 1}장) 이어 쓰기 ➔`}
            </button>
          </div>

          <div className="flex justify-between items-center">
            <span className="text-xs text-slate-400">생성된 본문</span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleCopyNovel();
              }}
              disabled={!novelContent}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 px-2.5 py-1 rounded transition disabled:opacity-40"
            >
              {copiedNovel ? '✓ 복사됨' : '본문 전체 복사'}
            </button>
          </div>

          {isNovelLoading ? (
            <div className="flex-1 w-full bg-slate-950 border border-emerald-900/50 rounded p-4 flex flex-col items-center justify-center text-center space-y-2 min-h-[220px]">
              <span className="text-3xl animate-bounce">✍️</span>
              <p className="text-sm font-medium text-emerald-300">
                조금만 기다리시면 이야기가 시작됩니다.
              </p>
              <p className="text-xs text-slate-400">
                제{currentChapter}장 분량(약 3분 영상 스토리)을 엮어내는 중입니다...
              </p>
            </div>
          ) : (
            <textarea
              value={novelContent}
              onChange={(e) => setNovelContent(e.target.value)}
              placeholder="생성된 웹소설 본문이 자동 저장됩니다."
              className="flex-1 w-full bg-slate-950 border border-slate-800 rounded p-3 text-sm leading-relaxed text-slate-200 resize-none min-h-[220px]"
            />
          )}
        </section>

        <section
          onClick={() => setActiveStage('STORYBOARD')}
          className="col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3"
        >
          <div className="flex justify-between items-center border-b border-slate-800 pb-2">
            <h2 className="font-bold text-blue-400">2단계: 콘티 (10개) & 이미지 프리뷰</h2>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleGenerateStoryboards();
              }}
              disabled={isSbLoading || !novelContent}
              className="bg-blue-600 hover:bg-blue-500 text-xs text-white font-semibold px-3 py-1.5 rounded transition disabled:opacity-40"
            >
              {isSbLoading ? '추출 중...' : '10개 콘티 추출 ➔'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 pr-1 max-h-[75vh]">
            {storyboards.length === 0 ? (
              <div className="text-center text-slate-500 text-xs py-20">
                1단계 웹소설 생성 후 [10개 콘티 추출]을 클릭하십시오.
              </div>
            ) : (
              storyboards.map((sb, idx) => (
                <div
                  key={sb.id || sb.sceneNumber}
                  onClick={(e) => {
                    e.stopPropagation();
                    setActiveStage('STORYBOARD');
                    setSelectedSceneIdx(idx);
                  }}
                  className={`p-3 rounded border text-xs cursor-pointer transition ${
                    selectedSceneIdx === idx
                      ? 'bg-slate-800/90 border-blue-500'
                      : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="font-bold text-blue-300">콘티 #{sb.sceneNumber} (영상 클립 시드)</span>
                    <div className="flex space-x-1.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGenerateStoryboardImage(idx);
                        }}
                        disabled={sb.imageStatus === 'GENERATING'}
                        className="bg-indigo-600 hover:bg-indigo-500 px-2 py-0.5 rounded text-[11px] text-white font-medium disabled:opacity-40"
                      >
                        {sb.imageStatus === 'GENERATING' ? '렌더링...' : '🎨 콘티 이미지 생성'}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          copyToClipboard(sb.visualPrompt);
                        }}
                        className="bg-slate-700 hover:bg-slate-600 px-2 py-0.5 rounded text-[11px] text-slate-200"
                      >
                        프롬프트 복사
                      </button>
                    </div>
                  </div>

                  <div className="text-slate-400 mb-1">🎥 {sb.cameraAngle}</div>
                  <div className="text-slate-200 mb-2">💬 {sb.narrationOrDialogue}</div>

                  {sb.referenceImageUrl && (
                    <div className="mb-2 bg-slate-950 p-2 rounded border border-slate-800 flex items-center space-x-3">
                      <img
                        src={sb.referenceImageUrl}
                        alt={`Scene ${sb.sceneNumber}`}
                        className="w-16 h-28 object-cover rounded border border-slate-700"
                      />
                      <div className="text-[11px] text-slate-400 space-y-1">
                        <div className="text-emerald-400 font-semibold">✓ 스토리보드 이미지 생성 완료</div>
                        <div>3단계 영상 생성 시 참조 키프레임으로 자동 연결됨</div>
                      </div>
                    </div>
                  )}

                  <div className="bg-slate-900 p-1.5 rounded text-[11px] text-slate-400 font-mono truncate">
                    {sb.visualPrompt}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section
          onClick={() => setActiveStage('VIDEO')}
          className="col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3"
        >
          <div className="flex justify-between items-center border-b border-slate-800 pb-2">
            <div>
              <h2 className="font-bold text-purple-400">
                3단계: 콘티 #{currentSceneNumber} ➔ 10초×6클립
              </h2>
              <p className="text-[11px] text-slate-400">Cloudflare 타임아웃 방지용 순차 큐(Sequential Queue)</p>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleGenerateVideoQueue();
              }}
              disabled={isVideoBatchRunning || storyboards.length === 0}
              className="bg-purple-600 hover:bg-purple-500 text-xs text-white font-semibold px-3 py-1.5 rounded transition disabled:opacity-40"
            >
              {isVideoBatchRunning ? '순차 생성 진행 중...' : '1~6번 순차 생성 시작'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 max-h-[75vh]">
            {currentClips.length === 0 ? (
              <div className="text-center text-slate-500 text-xs py-20">
                중앙에서 콘티 선택 후 [1~6번 순차 생성 시작]을 클릭하십시오.
              </div>
            ) : (
              currentClips.map((clip) => (
                <div key={clip.clipIndex} className="bg-slate-950 border border-slate-800 rounded p-3 text-xs space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-purple-300">
                      클립 #{clip.clipIndex} ({(clip.clipIndex - 1) * 10}s ~ {clip.clipIndex * 10}s)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        clip.status === 'COMPLETED'
                          ? 'bg-emerald-950 text-emerald-400 border-emerald-800'
                          : clip.status === 'GENERATING'
                          ? 'bg-amber-950 text-amber-300 border-amber-700 animate-pulse'
                          : clip.status === 'QUEUED'
                          ? 'bg-slate-800 text-slate-400 border-slate-700'
                          : 'bg-rose-950 text-rose-400 border-rose-800'
                      }`}
                    >
                      {clip.status}
                    </span>
                  </div>

                  <p className="text-slate-300 text-[11px] line-clamp-2">{clip.motionPrompt}</p>

                  {clip.status === 'COMPLETED' && clip.videoUrl && (
                    <video
                      src={clip.videoUrl}
                      controls
                      className="w-full h-28 bg-black rounded border border-slate-800 object-cover"
                    />
                  )}

                  <div className="flex justify-between items-center pt-1">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        copyToClipboard(clip.motionPrompt);
                      }}
                      className="text-[11px] bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded text-slate-300"
                    >
                      모션 프롬프트 복사
                    </button>
                    {clip.videoUrl && (
                      <a
                        href={clip.videoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-purple-400 hover:underline font-medium"
                      >
                        MP4 새 창 열기 ➔
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </main>

      {modalState.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-xl p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-bold text-emerald-300">{modalState.title}</h3>
              <button
                onClick={closeFriendlyPopup}
                className="text-xs text-slate-400 hover:text-white px-2 py-0.5 rounded"
              >
                닫기
              </button>
            </div>

            <p className="text-sm text-slate-200 leading-relaxed">{modalState.message}</p>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              {modalState.suggestedTiers.map((tierOption) => (
                <button
                  key={tierOption}
                  onClick={async () => {
                    const action = modalState.retryAction;
                    closeFriendlyPopup();
                    if (action) {
                      await action(tierOption);
                    }
                  }}
                  className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition"
                >
                  ⚡ {tierOption} 모드로 바로 재시도
                </button>
              ))}

              {modalState.retryAction && (
                <button
                  onClick={async () => {
                    const action = modalState.retryAction;
                    closeFriendlyPopup();
                    if (action) {
                      await action();
                    }
                  }}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 text-xs font-semibold px-3.5 py-2 rounded-lg transition"
                >
                  다시 시도
                </button>
              )}

              <button
                onClick={closeFriendlyPopup}
                className="bg-slate-950 hover:bg-slate-800 text-slate-400 border border-slate-800 text-xs font-medium px-3 py-2 rounded-lg transition"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
