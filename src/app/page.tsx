'use client';

import React, { useState, useEffect } from 'react';
import { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';

const STORAGE_KEY = 'ONE_STOP_STUDIO_V1_STATE';
const TOTAL_CHAPTERS = 30;

type ActiveStage = 'NOVEL' | 'STORYBOARD' | 'VIDEO';
type ViewLayoutMode = 'SINGLE' | 'SPLIT_2' | 'SPLIT_3';
type Split2PairMode = 'NOVEL_STORYBOARD' | 'NOVEL_VIDEO' | 'STORYBOARD_VIDEO';
type ExportFormat = 'TXT' | 'MD';
type CoverStyleOption =
  | '실사'
  | '영화포스터'
  | '2D만화'
  | '3D만화'
  | '피규어캐릭터'
  | '수채화'
  | '유화';

const COVER_STYLES: CoverStyleOption[] = [
  '실사',
  '영화포스터',
  '2D만화',
  '3D만화',
  '피규어캐릭터',
  '수채화',
  '유화',
];

const HOOK_FALLBACK_TITLES = [
  '피 묻은 수트의 회귀자',
  '금단의 비급을 삼킨 밤',
  '배신당한 검선의 복수',
  '심연의 지배자',
];

interface ChapterOutlineItem {
  chapter: number;
  title: string;
  summary: string;
}

interface ChapterArchiveEntry {
  content: string;
  version: number;
  updatedAt: string;
}

interface WorldviewCandidate {
  id: string;
  title: string;
  era: string;
  environment: string;
  valuesAndEthos: string;
  goalAndRule: string;
}

interface CharacterProfile {
  name: string;
  role: string;
  ageGender: string;
  job: string;
  appearanceAndExpression: string;
  personality: string;
  tasteAndDesire: string;
}

interface CharacterSheetCandidate {
  id: string;
  title: string;
  characters: CharacterProfile[];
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
    lower.includes('quota') ||
    lower.includes('rate limit') ||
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
    return '지금은 AI 요청 한도(429) 또는 접속이 몰려 잠시 대기 중이에요. 잠시 뒤 다시 시도하거나 PRO·FLASH 모드로 전환해 보세요.';
  }
  if (tier === 'PRO') {
    return '지금은 AI 요청 한도(429) 또는 접속이 몰려 잠시 대기 중이에요. 잠시 뒤 다시 시도하거나 FLASH 모드로 전환해 보세요.';
  }
  return '지금은 AI 요청 한도(429) 또는 사용자가 많아 잠시 후 다시 시도해 주세요.';
}

function triggerFileDownload(filename: string, textContent: string, format: ExportFormat) {
  const mimeType =
    format === 'MD' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
  const blob = new Blob([textContent], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function OneStopStudioPage() {
  const [isHydrated, setIsHydrated] = useState(false);

  const [selectedTier, setSelectedTier] = useState<ModelTier>('FLASH');
  const [activeStage, setActiveStage] = useState<ActiveStage>('NOVEL');
  const [viewLayout, setViewLayout] = useState<ViewLayoutMode>('SINGLE');
  const [split2Pair, setSplit2Pair] = useState<Split2PairMode>('NOVEL_STORYBOARD');

  const [apiMode, setApiMode] = useState<'SERVICE_API' | 'BYOK'>('SERVICE_API');
  const [byokKey, setByokKey] = useState('');

  const [isOutlineLoading, setIsOutlineLoading] = useState(false);
  const [isTitleSuggestLoading, setIsTitleSuggestLoading] = useState(false);
  const [isWorldCharLoading, setIsWorldCharLoading] = useState(false);
  const [isCoverLoading, setIsCoverLoading] = useState(false);
  const [isNovelLoading, setIsNovelLoading] = useState(false);
  const [isSbLoading, setIsSbLoading] = useState(false);
  const [isVideoBatchRunning, setIsVideoBatchRunning] = useState(false);

  const [copiedNovel, setCopiedNovel] = useState(false);
  const [novelExportFormat, setNovelExportFormat] = useState<ExportFormat>('TXT');
  const [outlineExportFormat, setOutlineExportFormat] = useState<ExportFormat>('TXT');

  const [modalState, setModalState] = useState<FriendlyModalState>({
    isOpen: false,
    title: '',
    message: '',
    suggestedTiers: [],
    retryAction: null,
  });

  const [genre, setGenre] = useState('회귀/판타지 무협');
  const [protagonist, setProtagonist] = useState(
    '검은 도포를 입은 20대 초반의 냉철한 검사, 오른쪽 눈 밑에 흉터'
  );
  const [ifVariable, setIfVariable] = useState('기본 전개: 사부님의 비급을 무사히 전수받음');

  // 1관문: 1~30장 뼈대
  const [outlineIntent, setOutlineIntent] = useState('');
  const [outlineList, setOutlineList] = useState<ChapterOutlineItem[]>([]);
  const [outlineVersion, setOutlineVersion] = useState(0);
  const [showOutlineList, setShowOutlineList] = useState(true);
  const [isOutlineConfirmed, setIsOutlineConfirmed] = useState(false);

  // 후킹 타이틀 후보 및 확정
  const [seriesTitleCandidates, setSeriesTitleCandidates] = useState<string[]>([]);
  const [selectedSeriesTitle, setSelectedSeriesTitle] = useState('');
  const [customTitleInput, setCustomTitleInput] = useState('');
  const [isCustomTitleMode, setIsCustomTitleMode] = useState(false);
  const [isSeriesTitleConfirmed, setIsSeriesTitleConfirmed] = useState(false);

  // 2관문: 세계관 & 캐릭터 시트 (제목 아코디언 + 확정)
  const [worldviewCandidates, setWorldviewCandidates] = useState<WorldviewCandidate[]>([]);
  const [expandedWorldId, setExpandedWorldId] = useState<string | null>(null);
  const [selectedWorldId, setSelectedWorldId] = useState<string | null>(null);

  const [characterCandidates, setCharacterCandidates] = useState<CharacterSheetCandidate[]>([]);
  const [expandedCharId, setExpandedCharId] = useState<string | null>(null);
  const [selectedCharId, setSelectedCharId] = useState<string | null>(null);

  const [isWorldCharConfirmed, setIsWorldCharConfirmed] = useState(false);

  // 3관문: 책표지 (세계관&캐릭터 확정 후 이미지 생성 및 확정)
  const [coverStyle, setCoverStyle] = useState<CoverStyleOption>('영화포스터');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [coverStatusNote, setCoverStatusNote] = useState('');
  const [isCoverConfirmed, setIsCoverConfirmed] = useState(false);

  // 본문 및 회차 아카이브
  const [currentChapter, setCurrentChapter] = useState(1);
  const [chapterVersion, setChapterVersion] = useState(1);
  const [novelContent, setNovelContent] = useState('');
  const [chapterArchive, setChapterArchive] = useState<Record<number, ChapterArchiveEntry>>({});

  // 콘티 & 숏폼 클립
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
        if (parsed.viewLayout) setViewLayout(parsed.viewLayout);
        if (parsed.split2Pair) setSplit2Pair(parsed.split2Pair);
        if (parsed.genre) setGenre(parsed.genre);
        if (parsed.protagonist) setProtagonist(parsed.protagonist);
        if (parsed.ifVariable) setIfVariable(parsed.ifVariable);
        if (typeof parsed.outlineIntent === 'string') setOutlineIntent(parsed.outlineIntent);
        if (Array.isArray(parsed.outlineList)) setOutlineList(parsed.outlineList);
        if (typeof parsed.outlineVersion === 'number') setOutlineVersion(parsed.outlineVersion);
        if (typeof parsed.showOutlineList === 'boolean') setShowOutlineList(parsed.showOutlineList);
        if (typeof parsed.isOutlineConfirmed === 'boolean')
          setIsOutlineConfirmed(parsed.isOutlineConfirmed);
        if (Array.isArray(parsed.seriesTitleCandidates))
          setSeriesTitleCandidates(parsed.seriesTitleCandidates);
        if (typeof parsed.selectedSeriesTitle === 'string')
          setSelectedSeriesTitle(parsed.selectedSeriesTitle);
        if (typeof parsed.customTitleInput === 'string')
          setCustomTitleInput(parsed.customTitleInput);
        if (typeof parsed.isCustomTitleMode === 'boolean')
          setIsCustomTitleMode(parsed.isCustomTitleMode);
        if (typeof parsed.isSeriesTitleConfirmed === 'boolean')
          setIsSeriesTitleConfirmed(parsed.isSeriesTitleConfirmed);
        if (Array.isArray(parsed.worldviewCandidates))
          setWorldviewCandidates(parsed.worldviewCandidates);
        if (typeof parsed.expandedWorldId === 'string' || parsed.expandedWorldId === null)
          setExpandedWorldId(parsed.expandedWorldId);
        if (typeof parsed.selectedWorldId === 'string' || parsed.selectedWorldId === null)
          setSelectedWorldId(parsed.selectedWorldId);
        if (Array.isArray(parsed.characterCandidates))
          setCharacterCandidates(parsed.characterCandidates);
        if (typeof parsed.expandedCharId === 'string' || parsed.expandedCharId === null)
          setExpandedCharId(parsed.expandedCharId);
        if (typeof parsed.selectedCharId === 'string' || parsed.selectedCharId === null)
          setSelectedCharId(parsed.selectedCharId);
        if (typeof parsed.isWorldCharConfirmed === 'boolean')
          setIsWorldCharConfirmed(parsed.isWorldCharConfirmed);
        if (parsed.coverStyle && COVER_STYLES.includes(parsed.coverStyle))
          setCoverStyle(parsed.coverStyle);
        if (typeof parsed.coverImageUrl === 'string') setCoverImageUrl(parsed.coverImageUrl);
        if (typeof parsed.coverStatusNote === 'string') setCoverStatusNote(parsed.coverStatusNote);
        if (typeof parsed.isCoverConfirmed === 'boolean')
          setIsCoverConfirmed(parsed.isCoverConfirmed);
        if (typeof parsed.currentChapter === 'number') setCurrentChapter(parsed.currentChapter);
        if (parsed.chapterVersion) setChapterVersion(parsed.chapterVersion);
        if (typeof parsed.novelContent === 'string') setNovelContent(parsed.novelContent);
        if (parsed.chapterArchive && typeof parsed.chapterArchive === 'object') {
          setChapterArchive(parsed.chapterArchive);
        }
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
      viewLayout,
      split2Pair,
      genre,
      protagonist,
      ifVariable,
      outlineIntent,
      outlineList,
      outlineVersion,
      showOutlineList,
      isOutlineConfirmed,
      seriesTitleCandidates,
      selectedSeriesTitle,
      customTitleInput,
      isCustomTitleMode,
      isSeriesTitleConfirmed,
      worldviewCandidates,
      expandedWorldId,
      selectedWorldId,
      characterCandidates,
      expandedCharId,
      selectedCharId,
      isWorldCharConfirmed,
      coverStyle,
      coverImageUrl,
      coverStatusNote,
      isCoverConfirmed,
      currentChapter,
      chapterVersion,
      novelContent,
      chapterArchive,
      storyboards,
      selectedSceneIdx,
      videoClipsByScene,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stateToSave));
  }, [
    isHydrated,
    selectedTier,
    activeStage,
    viewLayout,
    split2Pair,
    genre,
    protagonist,
    ifVariable,
    outlineIntent,
    outlineList,
    outlineVersion,
    showOutlineList,
    isOutlineConfirmed,
    seriesTitleCandidates,
    selectedSeriesTitle,
    customTitleInput,
    isCustomTitleMode,
    isSeriesTitleConfirmed,
    worldviewCandidates,
    expandedWorldId,
    selectedWorldId,
    characterCandidates,
    expandedCharId,
    selectedCharId,
    isWorldCharConfirmed,
    coverStyle,
    coverImageUrl,
    coverStatusNote,
    isCoverConfirmed,
    currentChapter,
    chapterVersion,
    novelContent,
    chapterArchive,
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
      title: customTitle || (busy ? '✨ 창작 엔진이 요청 한도·속도를 조절 중이에요' : '💬 안내해 드릴 말씀이 있어요'),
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

  const handleSelectStageTab = (stage: ActiveStage) => {
    setActiveStage(stage);
    if (viewLayout === 'SPLIT_2') {
      if (stage === 'NOVEL' && split2Pair === 'STORYBOARD_VIDEO') {
        setSplit2Pair('NOVEL_STORYBOARD');
      } else if (stage === 'VIDEO' && split2Pair === 'NOVEL_STORYBOARD') {
        setSplit2Pair('NOVEL_VIDEO');
      }
    }
  };

  const handleSelectViewLayout = (mode: ViewLayoutMode) => {
    setViewLayout(mode);
    if (mode === 'SPLIT_2') {
      if (activeStage === 'NOVEL' && split2Pair === 'STORYBOARD_VIDEO') {
        setSplit2Pair('NOVEL_STORYBOARD');
      } else if (activeStage === 'STORYBOARD' && split2Pair === 'NOVEL_VIDEO') {
        setSplit2Pair('NOVEL_STORYBOARD');
      } else if (activeStage === 'VIDEO' && split2Pair === 'NOVEL_STORYBOARD') {
        setSplit2Pair('NOVEL_VIDEO');
      }
    }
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

  const saveChapterToArchive = (
    chapterNum: number,
    contentText: string,
    versionNum: number
  ) => {
    if (!contentText.trim()) return;
    setChapterArchive((prev) => ({
      ...prev,
      [chapterNum]: {
        content: contentText,
        version: versionNum,
        updatedAt: new Date().toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      },
    }));
  };

  const handleSwitchChapter = (targetChapterNum: number) => {
    const clamped = Math.max(1, Math.min(TOTAL_CHAPTERS, targetChapterNum));

    let nextArchive = { ...chapterArchive };
    if (novelContent.trim()) {
      nextArchive[currentChapter] = {
        content: novelContent,
        version: chapterVersion,
        updatedAt: new Date().toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      setChapterArchive(nextArchive);
    }

    const archived = nextArchive[clamped];
    const outlineItem = outlineList.find((o) => o.chapter === clamped);

    setCurrentChapter(clamped);
    if (archived && archived.content.trim()) {
      setNovelContent(archived.content);
      setChapterVersion(archived.version);
    } else {
      const titlePart = outlineItem?.title ? ` - ${outlineItem.title}` : '';
      setNovelContent(
        outlineItem ? `[제${clamped}장${titlePart}]\n\n(${outlineItem.summary})` : ''
      );
      setChapterVersion(1);
    }
  };

  const handleRecommendSeriesTitles = async (
    outlinesSnapshot: ChapterOutlineItem[] = outlineList,
    overrideTier?: ModelTier
  ) => {
    const tierToUse = overrideTier || selectedTier;
    setIsTitleSuggestLoading(true);
    try {
      const data = await requestApi(
        'SERIES_TITLES',
        {
          genre,
          protagonistSetting: protagonist,
          ifEvent: ifVariable,
          outlineSummary: outlinesSnapshot
            .slice(0, 10)
            .map((o) => `${o.chapter}장 ${o.title}: ${o.summary}`)
            .join('\n'),
        },
        tierToUse
      );

      const candidates: string[] = Array.isArray(data?.titles)
        ? data.titles.map((t: any) => String(t || '').trim()).filter(Boolean).slice(0, 4)
        : [];

      if (candidates.length > 0) {
        setSeriesTitleCandidates(candidates);
        if (!selectedSeriesTitle || HOOK_FALLBACK_TITLES.includes(selectedSeriesTitle)) {
          setSelectedSeriesTitle(candidates[0]);
        }
        setIsCustomTitleMode(false);
      }
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleRecommendSeriesTitles(outlinesSnapshot, nextTier)
      );
    } finally {
      setIsTitleSuggestLoading(false);
    }
  };

  const handleGenerateWorldAndCharacters = async (
    outlinesSnapshot: ChapterOutlineItem[] = outlineList,
    overrideTier?: ModelTier
  ) => {
    if (!isOutlineConfirmed) {
      openFriendlyPopup(
        '먼저 1~30장 스토리 뼈대를 생성하신 뒤 [이 뼈대로 확정]을 눌러 주세요. 뼈대가 확정되어야 세계관과 캐릭터 시트를 구성할 수 있습니다.',
        selectedTier,
        undefined,
        '🗺️ 뼈대 먼저 확정해 주세요'
      );
      return;
    }

    const tierToUse = overrideTier || selectedTier;
    setIsWorldCharLoading(true);
    try {
      const data = await requestApi(
        'WORLD_AND_CHARACTERS',
        {
          genre,
          seriesTitle: selectedSeriesTitle,
          protagonistSetting: protagonist,
          ifEvent: ifVariable,
          outlineSummary: outlinesSnapshot
            .slice(0, 12)
            .map((o) => `${o.chapter}장 ${o.title}: ${o.summary}`)
            .join('\n'),
        },
        tierToUse
      );

      const worlds: WorldviewCandidate[] = Array.isArray(data?.worldviews)
        ? data.worldviews.slice(0, 4)
        : [];
      const chars: CharacterSheetCandidate[] = Array.isArray(data?.characterSheets)
        ? data.characterSheets.slice(0, 4)
        : [];

      if (worlds.length > 0) {
        setWorldviewCandidates(worlds);
        setSelectedWorldId((prev) => prev || worlds[0].id);
        setExpandedWorldId(worlds[0].id);
      }
      if (chars.length > 0) {
        setCharacterCandidates(chars);
        setSelectedCharId((prev) => prev || chars[0].id);
        setExpandedCharId(chars[0].id);
      }
      setIsWorldCharConfirmed(false);
      setIsCoverConfirmed(false);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateWorldAndCharacters(outlinesSnapshot, nextTier)
      );
    } finally {
      setIsWorldCharLoading(false);
    }
  };

  const handleConfirmWorldAndCharacters = () => {
    if (!isOutlineConfirmed) {
      openFriendlyPopup(
        '먼저 1~30장 스토리 뼈대부터 확정해 주세요.',
        selectedTier,
        undefined,
        '🗺️ 뼈대 확정 안내'
      );
      return;
    }
    if (!selectedWorldId || !selectedCharId) {
      openFriendlyPopup(
        '세계관 후보와 캐릭터 시트 후보를 각각 하나씩 선택한 뒤 확정해 주세요.',
        selectedTier,
        undefined,
        '🎭 세계관·캐릭터 선택 안내'
      );
      return;
    }
    setIsWorldCharConfirmed(true);
  };

  const handleGenerateCoverImage = async (
    styleToUse: CoverStyleOption,
    outlinesSnapshot: ChapterOutlineItem[],
    titleToRender: string,
    overrideTier?: ModelTier
  ) => {
    if (!isWorldCharConfirmed) {
      openFriendlyPopup(
        '책표지 이미지는 세계관과 캐릭터 시트가 확정된 뒤에 생성됩니다. 먼저 세계관 & 캐릭터 시트를 확정해 주세요.',
        selectedTier,
        undefined,
        '🎭 세계관·캐릭터 시트부터 확정해 주세요'
      );
      return;
    }

    const tierToUse = overrideTier || selectedTier;
    setIsCoverLoading(true);
    try {
      const leadOutline = outlinesSnapshot[0];
      const activeWorld =
        worldviewCandidates.find((w) => w.id === selectedWorldId) || worldviewCandidates[0];
      const activeCharSheet =
        characterCandidates.find((c) => c.id === selectedCharId) || characterCandidates[0];
      const effectiveSeriesTitle = (
        titleToRender ||
        selectedSeriesTitle ||
        HOOK_FALLBACK_TITLES[0]
      ).trim();

      const data = await requestApi(
        'COVER_IMAGE',
        {
          genre,
          protagonistSetting: protagonist,
          ifEvent: ifVariable,
          coverStyle: styleToUse,
          seriesTitle: effectiveSeriesTitle,
          leadSummary: leadOutline?.summary || '',
          worldviewSummary: activeWorld
            ? `${activeWorld.title} (${activeWorld.era}, ${activeWorld.environment}, ${activeWorld.valuesAndEthos})`
            : '',
          characterSummary: activeCharSheet
            ? activeCharSheet.characters
                .map((ch) => `${ch.name}[${ch.role}]: ${ch.appearanceAndExpression}`)
                .join(' / ')
            : '',
        },
        tierToUse
      );

      if (data?.isAiGenerated && data?.imageUrl) {
        setCoverImageUrl(data.imageUrl);
        setCoverStatusNote(`AI 이미지 생성 완료 (${data?.usedModel || styleToUse})`);
      } else {
        setCoverImageUrl('');
        setCoverStatusNote(
          data?.diagnosticReason ||
            '현재 이미지 생성 모델 호출 한도(429)로 대기 중입니다. 잠시 후 다시 시도해 주세요.'
        );
      }
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateCoverImage(styleToUse, outlinesSnapshot, titleToRender, nextTier)
      );
    } finally {
      setIsCoverLoading(false);
    }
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
      const hasAnyNovel =
        novelContent.trim().length > 0 || Object.keys(chapterArchive).length > 0;
      const writtenChaptersCount = hasAnyNovel ? currentChapter : 0;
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
      setIsOutlineConfirmed(false);
      setIsWorldCharConfirmed(false);
      setIsCoverConfirmed(false);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateOutline(isRegenerate, nextTier)
      );
    } finally {
      setIsOutlineLoading(false);
    }
  };

  const handleConfirmOutline = async () => {
    if (outlineList.length === 0) return;
    setIsOutlineConfirmed(true);
    setShowOutlineList(true);

    if (seriesTitleCandidates.length === 0) {
      await handleRecommendSeriesTitles(outlineList);
    }
    if (!selectedSeriesTitle) {
      setSelectedSeriesTitle(HOOK_FALLBACK_TITLES[0]);
    }
    if (worldviewCandidates.length === 0 || characterCandidates.length === 0) {
      await handleGenerateWorldAndCharacters(outlineList);
    }
  };

  const handleConfirmSeriesTitle = () => {
    const finalTitle = (
      isCustomTitleMode ? customTitleInput : selectedSeriesTitle
    ).trim();
    if (!finalTitle) return;

    setSelectedSeriesTitle(finalTitle);
    setIsSeriesTitleConfirmed(true);
    setIsCustomTitleMode(false);
  };

  const handleSelectCoverStyle = (nextStyle: CoverStyleOption) => {
    setCoverStyle(nextStyle);
    if (isCoverConfirmed) {
      setIsCoverConfirmed(false);
    }
  };

  const handleConfirmCover = () => {
    if (!isWorldCharConfirmed) {
      openFriendlyPopup(
        '먼저 세계관과 캐릭터 시트를 확정한 뒤 표지를 생성·확정해 주세요.',
        selectedTier,
        undefined,
        '🎭 세계관·캐릭터 확정 안내'
      );
      return;
    }
    if (!coverImageUrl) return;
    setIsCoverConfirmed(true);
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
        previousContent =
          novelContent.trim() || chapterArchive[currentChapter]?.content || '';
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

      const activeWorld =
        worldviewCandidates.find((w) => w.id === selectedWorldId) || null;
      const activeCharSheet =
        characterCandidates.find((c) => c.id === selectedCharId) || null;

      const data = await requestApi(
        'NOVEL',
        {
          genre,
          seriesTitle: selectedSeriesTitle,
          protagonistSetting: protagonist,
          ifEvent: ifVariable,
          chapterNumber: targetChapter,
          totalChapters: TOTAL_CHAPTERS,
          previousContent,
          chapterOutline,
          fullOutlineSummary,
          worldviewContext: activeWorld
            ? `${activeWorld.title} | 시대: ${activeWorld.era} | 배경: ${activeWorld.environment} | 가치관: ${activeWorld.valuesAndEthos} | 추구·규칙: ${activeWorld.goalAndRule}`
            : '',
          characterContext: activeCharSheet
            ? activeCharSheet.characters
                .map(
                  (ch) =>
                    `${ch.name}(${ch.role}, ${ch.ageGender}, ${ch.job}) - 외형/표정: ${ch.appearanceAndExpression}, 성격: ${ch.personality}, 취향/욕망: ${ch.tasteAndDesire}`
                )
                .join('\n')
            : '',
        },
        tierToUse
      );

      const cleanedTitle = chapterOutline?.title
        ? chapterOutline.title.replace(/^제?\d+장\s*[-·:.]?\s*/g, '').trim()
        : '';
      const chapterHeader = cleanedTitle
        ? `[제${targetChapter}장 - ${cleanedTitle}]`
        : `[제${targetChapter}장]`;

      const cleanedBody = String(data.content || '')
        .replace(/^\[?제?\d+장[^\n]*\]?\s*\n?/i, '')
        .trim();

      const fullText = `${chapterHeader}\n\n${cleanedBody}`;

      setCurrentChapter(targetChapter);
      setChapterVersion(nextVer);
      setNovelContent(fullText);
      saveChapterToArchive(targetChapter, fullText, nextVer);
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

    if (!novelContent.trim()) {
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
          genre,
          protagonistSetting: protagonist,
        },
        tierToUse
      );

      if (data?.isAiGenerated && data?.imageUrl) {
        setStoryboards((prev) =>
          prev.map((item, i) =>
            i === idx
              ? { ...item, referenceImageUrl: data.imageUrl, imageStatus: 'COMPLETED' }
              : item
          )
        );
      } else {
        setStoryboards((prev) =>
          prev.map((item, i) => (i === idx ? { ...item, imageStatus: 'FAILED' } : item))
        );
        openFriendlyPopup(
          data?.diagnosticReason || '이미지 생성 모델 호출 한도(429)로 잠시 대기 중이에요.',
          tierToUse,
          (nextTier) => handleGenerateStoryboardImage(idx, nextTier)
        );
      }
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

  const handleDownloadNovelFile = () => {
    if (!novelContent.trim()) return;
    const ext = novelExportFormat === 'MD' ? 'md' : 'txt';
    const fileBody =
      novelExportFormat === 'MD'
        ? `# ${selectedSeriesTitle || 'N스튜디오'} · 제${currentChapter}장\n\n- 장르: ${genre}\n- IF 변수: ${ifVariable}\n\n---\n\n${novelContent}`
        : novelContent;
    triggerFileDownload(
      `nstudio_제${currentChapter}장.${ext}`,
      fileBody,
      novelExportFormat
    );
  };

  const handleDownloadOutlineFile = () => {
    if (outlineList.length === 0) return;
    const ext = outlineExportFormat === 'MD' ? 'md' : 'txt';
    const titlePrefix = selectedSeriesTitle ? ` (${selectedSeriesTitle})` : '';
    const lines = outlineList.map((item) =>
      outlineExportFormat === 'MD'
        ? `### ${item.chapter}장 · ${item.title}\n${item.summary}`
        : `[${item.chapter}장] ${item.title} - ${item.summary}`
    );
    const header =
      outlineExportFormat === 'MD'
        ? `# N스튜디오 30장 스토리 목차${titlePrefix}\n\n- 장르: ${genre}\n- 주인공: ${protagonist}\n- IF 변수: ${ifVariable}\n\n`
        : `N스튜디오 30장 스토리 목차${titlePrefix}\n장르: ${genre}\n주인공: ${protagonist}\nIF 변수: ${ifVariable}\n\n`;
    triggerFileDownload(
      `nstudio_30장_목차.${ext}`,
      header + lines.join('\n\n'),
      outlineExportFormat
    );
  };

  const currentOutline =
    outlineList.find((item) => item.chapter === currentChapter) || null;
  const currentSceneNumber = storyboards[selectedSceneIdx]?.sceneNumber || 1;
  const currentClips = videoClipsByScene[currentSceneNumber] || [];

  const isStageVisible = (stage: ActiveStage): boolean => {
    if (viewLayout === 'SINGLE') {
      return activeStage === stage;
    }
    if (viewLayout === 'SPLIT_2') {
      if (split2Pair === 'NOVEL_STORYBOARD') {
        return stage === 'NOVEL' || stage === 'STORYBOARD';
      }
      if (split2Pair === 'NOVEL_VIDEO') {
        return stage === 'NOVEL' || stage === 'VIDEO';
      }
      return stage === 'STORYBOARD' || stage === 'VIDEO';
    }
    return true;
  };

  const gridColsClass =
    viewLayout === 'SINGLE'
      ? 'grid-cols-1 max-w-5xl mx-auto w-full'
      : viewLayout === 'SPLIT_2'
      ? 'grid-cols-1 lg:grid-cols-2'
      : 'grid-cols-1 lg:grid-cols-12';

  const getSectionSpanClass = (stage: ActiveStage): string => {
    if (viewLayout === 'SINGLE' || viewLayout === 'SPLIT_2') return 'col-span-1';
    if (stage === 'NOVEL') return 'lg:col-span-5';
    if (stage === 'STORYBOARD') return 'lg:col-span-4';
    return 'lg:col-span-3';
  };

  if (!isHydrated) {
    return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">스튜디오 상태 복원 중...</div>;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-[#121824] px-4 sm:px-6 py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center space-x-3">
            <img
              src="/nstudio_logo2.jpg"
              alt="N스튜디오"
              className="h-11 w-auto max-w-[320px] object-contain rounded-lg"
            />
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3 text-xs flex-wrap gap-y-2">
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

        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                { id: 'NOVEL', label: '1단계 · 웹소설' },
                { id: 'STORYBOARD', label: '2단계 · 콘티·이미지' },
                { id: 'VIDEO', label: '3단계 · 숏폼 영상' },
              ] as { id: ActiveStage; label: string }[]
            ).map((tab) => {
              const active = activeStage === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => handleSelectStageTab(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold border transition ${
                    active
                      ? 'bg-emerald-600/20 text-emerald-300 border-emerald-500/70'
                      : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {viewLayout === 'SPLIT_2' && (
              <select
                value={split2Pair}
                onChange={(e) => setSplit2Pair(e.target.value as Split2PairMode)}
                className="bg-slate-900 border border-cyan-800/70 text-cyan-200 rounded-md px-2 py-1 text-[11px] font-medium"
              >
                <option value="NOVEL_STORYBOARD">웹소설 + 콘티</option>
                <option value="NOVEL_VIDEO">웹소설 + 영상</option>
                <option value="STORYBOARD_VIDEO">콘티 + 영상</option>
              </select>
            )}

            <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 p-1 rounded-md text-[11px]">
              {(
                [
                  { id: 'SINGLE', label: '단일 화면' },
                  { id: 'SPLIT_2', label: '2분할' },
                  { id: 'SPLIT_3', label: '3분할' },
                ] as { id: ViewLayoutMode; label: string }[]
              ).map((mode) => (
                <button
                  key={mode.id}
                  onClick={() => handleSelectViewLayout(mode.id)}
                  className={`px-2.5 py-1 rounded font-medium transition ${
                    viewLayout === mode.id
                      ? 'bg-cyan-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="bg-slate-950/90 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-300 flex items-center justify-between gap-2">
          <span>{STAGE_MODE_GUIDES[activeStage][selectedTier]}</span>
          <span className="text-[11px] text-slate-500 shrink-0">
            {viewLayout === 'SINGLE'
              ? '집중·모바일 보기'
              : viewLayout === 'SPLIT_2'
              ? '2분할 보기'
              : '3분할 보기'}
          </span>
        </div>
      </header>

      <main className={`flex-1 grid ${gridColsClass} gap-4 p-3 sm:p-4`}>
        {isStageVisible('NOVEL') && (
          <section
            onClick={() => setActiveStage('NOVEL')}
            className={`${getSectionSpanClass('NOVEL')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            <div className="flex justify-between items-center border-b border-slate-800 pb-2 gap-2 flex-wrap">
              <h2 className="font-bold text-emerald-400 text-sm sm:text-base">
                1단계: 웹소설 집필 ({currentChapter}장 / 총 {TOTAL_CHAPTERS}장)
                {selectedSeriesTitle ? ` · 《${selectedSeriesTitle}》` : ''}
              </h2>
              <span className="text-xs text-slate-400">버전: v1.{chapterVersion}</span>
            </div>

            <div className="bg-slate-950/90 border border-slate-800 rounded px-3 py-2 text-[11px] text-slate-300 flex items-center justify-between gap-2 flex-wrap">
              <span>
                1장 분량: <span className="text-emerald-400 font-semibold">약 3분 영상 분량</span> · 총 {TOTAL_CHAPTERS}장 구성(약 {TOTAL_CHAPTERS * 3}분 분량)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSwitchChapter(currentChapter - 1);
                  }}
                  disabled={currentChapter <= 1}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                >
                  ◀ 이전 장
                </button>
                <select
                  value={currentChapter}
                  onChange={(e) => {
                    e.stopPropagation();
                    handleSwitchChapter(Number(e.target.value));
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-slate-100"
                >
                  {Array.from({ length: TOTAL_CHAPTERS }, (_, i) => i + 1).map((num) => (
                    <option key={num} value={num}>
                      {num}장 {chapterArchive[num]?.content?.trim() ? '(작성됨)' : ''}
                    </option>
                  ))}
                </select>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSwitchChapter(currentChapter + 1);
                  }}
                  disabled={currentChapter >= TOTAL_CHAPTERS}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40"
                >
                  다음 장 ▶
                </button>
              </div>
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

            {/* 1관문: 1~30장 뼈대 설계 & 확정 */}
            <div className="bg-slate-950 border border-cyan-900/60 rounded p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-cyan-300">
                  🗺️ 1~30장 스토리 뼈대 설계 {outlineVersion > 0 ? `(안 #${outlineVersion})` : ''}
                  {isOutlineConfirmed && (
                    <span className="ml-2 text-[11px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                      ✓ 뼈대 확정됨
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2">
                  {outlineList.length > 0 && (
                    <>
                      <select
                        value={outlineExportFormat}
                        onChange={(e) => setOutlineExportFormat(e.target.value as ExportFormat)}
                        onClick={(e) => e.stopPropagation()}
                        className="bg-slate-900 border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200"
                      >
                        <option value="TXT">TXT</option>
                        <option value="MD">MD</option>
                      </select>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDownloadOutlineFile();
                        }}
                        className="text-[11px] bg-slate-800 hover:bg-slate-700 text-cyan-300 px-2 py-0.5 rounded"
                      >
                        목차 내려받기
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowOutlineList((prev) => !prev);
                        }}
                        className="text-[11px] text-slate-400 hover:text-cyan-300"
                      >
                        {showOutlineList ? '접기' : '목록 펼치기'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <input
                value={outlineIntent}
                onChange={(e) => setOutlineIntent(e.target.value)}
                placeholder="원하는 전개/반전/분위기 의도 입력 (예: 중반 배신 반전 강화, 사이다 전개 위주)"
                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-slate-200 placeholder:text-slate-500"
              />

              {outlineList.length === 0 && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGenerateOutline(false);
                  }}
                  disabled={isOutlineLoading || isNovelLoading}
                  className="w-full bg-cyan-700 hover:bg-cyan-600 text-white font-semibold py-2 px-3 rounded transition disabled:opacity-40"
                >
                  {isOutlineLoading ? '30장 뼈대 설계 중...' : '1~30장 제목·소개 생성'}
                </button>
              )}

              {isOutlineLoading && (
                <div className="bg-slate-900/90 border border-cyan-900/50 rounded p-3 text-center space-y-1">
                  <div className="text-lg animate-bounce">🧭</div>
                  <div className="text-cyan-300 font-medium">
                    전체 30장의 극적인 스토리 뼈대를 짜는 중입니다...
                  </div>
                </div>
              )}

              {/* 목차 바로 위에 밀착된 가로바 ('다른 흐름으로 변경생성' + '뼈대 확정 / 확정 완료') */}
              {outlineList.length > 0 && (
                <div className="flex gap-2 pt-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleGenerateOutline(true);
                    }}
                    disabled={isOutlineLoading || isNovelLoading}
                    className="flex-1 bg-indigo-700 hover:bg-indigo-600 text-white font-semibold py-2 px-3 rounded transition disabled:opacity-40"
                  >
                    {isOutlineLoading ? '30장 뼈대 설계 중...' : '다른 흐름으로 변경생성'}
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleConfirmOutline();
                    }}
                    disabled={isOutlineLoading || isWorldCharLoading}
                    className={`flex-1 py-2 px-3 rounded font-semibold transition disabled:opacity-40 ${
                      isOutlineConfirmed
                        ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    {isOutlineConfirmed ? '✓ 뼈대 확정 완료' : '이 뼈대로 확정'}
                  </button>
                </div>
              )}

              {/* 뼈대 목차 리스트 (뼈대 미확정 상태에서도 목차 자체는 바로 확인 가능) */}
              {outlineList.length > 0 && showOutlineList && (
                <div className="bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-cyan-300 font-semibold pb-1 border-b border-slate-800">
                    <span>1~30장 뼈대 목차</span>
                    <span className="text-[10px] text-slate-400 font-normal">클릭 시 해당 회차 열람</span>
                  </div>
                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                    {outlineList.map((item) => {
                      const isCurrent = item.chapter === currentChapter;
                      const hasSaved = Boolean(chapterArchive[item.chapter]?.content?.trim());
                      return (
                        <div
                          key={item.chapter}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSwitchChapter(item.chapter);
                          }}
                          className={`p-2 rounded border text-[11px] leading-snug cursor-pointer transition ${
                            isCurrent
                              ? 'bg-cyan-950/60 border-cyan-500 text-slate-100'
                              : 'bg-slate-950/80 border-slate-800 hover:border-slate-700 text-slate-300'
                          }`}
                        >
                          <div className="font-semibold text-cyan-300 flex items-center justify-between gap-2">
                            <span>
                              {item.chapter}장 · {item.title}
                            </span>
                            {hasSaved && (
                              <span className="text-[10px] text-emerald-400 font-normal">
                                본문 저장됨
                              </span>
                            )}
                          </div>
                          <div className="text-slate-400 mt-0.5">{item.summary}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2관문: 세계관 & 캐릭터 시트 (뼈대 확정 전에는 클릭 시 뼈대부터 확정하라는 정중한 안내) */}
              <div
                onClick={(e) => {
                  e.stopPropagation();
                  if (!isOutlineConfirmed) {
                    openFriendlyPopup(
                      '아직 1~30장 뼈대가 확정되지 않았어요. 먼저 뼈대를 고르신 뒤 [이 뼈대로 확정]을 눌러 주세요!',
                      selectedTier,
                      undefined,
                      '🗺️ 뼈대부터 확정해 주세요'
                    );
                  }
                }}
                className={`border rounded-lg p-3 space-y-3 transition ${
                  isOutlineConfirmed
                    ? 'bg-slate-900/75 border-indigo-800/60'
                    : 'bg-slate-900/40 border-dashed border-slate-700 cursor-pointer'
                }`}
              >
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-indigo-300 text-xs">
                      🎭 세계관 & 캐릭터 시트
                    </span>
                    {!isOutlineConfirmed ? (
                      <span className="text-[10px] bg-slate-800 text-amber-300 border border-amber-700/50 px-2 py-0.5 rounded">
                        뼈대 확정 후 열림
                      </span>
                    ) : isWorldCharConfirmed ? (
                      <span className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                        ✓ 세계관·캐릭터 확정됨
                      </span>
                    ) : (
                      <span className="text-[10px] bg-indigo-950 text-indigo-300 border border-indigo-700 px-2 py-0.5 rounded">
                        후보 선택 후 확정 필요
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleGenerateWorldAndCharacters(outlineList);
                      }}
                      disabled={isWorldCharLoading}
                      className="px-2.5 py-1 rounded bg-indigo-700 hover:bg-indigo-600 text-white text-[11px] font-semibold transition disabled:opacity-40"
                    >
                      {isWorldCharLoading ? '생성 중...' : '세계관·캐릭터 후보 생성'}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfirmWorldAndCharacters();
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                        isWorldCharConfirmed
                          ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {isWorldCharConfirmed ? '✓ 확정 완료' : '세계관·캐릭터 확정'}
                    </button>
                  </div>
                </div>

                {!isOutlineConfirmed ? (
                  <div className="py-4 text-center text-[11px] text-slate-400 leading-relaxed">
                    먼저 1~30장 뼈대를 생성하고 <strong className="text-emerald-300">[이 뼈대로 확정]</strong>을 눌러 주세요.
                    <br />
                    뼈대가 확정된 뒤에 세계관과 캐릭터 시트 후보를 열고 확정할 수 있습니다.
                  </div>
                ) : isWorldCharLoading ? (
                  <div className="py-6 text-center space-y-1.5">
                    <div className="text-xl animate-bounce">🎭</div>
                    <div className="text-[11px] text-indigo-300">
                      뼈대에 맞는 세계관과 캐릭터 시트 3~4개 후보를 구성 중입니다...
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {/* 좌: 세계관 후보 아코디언 (제목만 노출 → 클릭 시 접었다 폈다) */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-lg p-2.5 space-y-2">
                      <div className="text-[11px] font-bold text-cyan-300 border-b border-slate-800 pb-1">
                        🌍 세계관 후보 (제목 클릭 시 펼치기/접기)
                      </div>
                      {worldviewCandidates.length === 0 ? (
                        <div className="py-4 text-center text-[11px] text-slate-500">
                          [세계관·캐릭터 후보 생성]을 눌러 3~4개 후보를 불러오세요.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {worldviewCandidates.slice(0, 4).map((w, idx) => {
                            const isOpen = expandedWorldId === w.id;
                            const isSelected = selectedWorldId === w.id;
                            return (
                              <div
                                key={w.id || idx}
                                className={`rounded border transition ${
                                  isSelected
                                    ? 'border-cyan-500 bg-cyan-950/25'
                                    : 'border-slate-800 bg-slate-900/70'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 px-2.5 py-1.5">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedWorldId(isOpen ? null : w.id);
                                      setSelectedWorldId(w.id);
                                      setIsWorldCharConfirmed(false);
                                    }}
                                    className="flex-1 text-left text-[11px] font-semibold text-slate-100 hover:text-cyan-300 flex items-center justify-between gap-2"
                                  >
                                    <span>
                                      {idx + 1}. {w.title}
                                    </span>
                                    <span className="text-[10px] text-slate-400">
                                      {isOpen ? '▲ 접기' : '▼ 보기'}
                                    </span>
                                  </button>
                                </div>
                                {isOpen && (
                                  <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-800/80 text-[11px] text-slate-300 space-y-1 leading-relaxed">
                                    <div>
                                      <span className="text-cyan-300 font-semibold">시대:</span> {w.era}
                                    </div>
                                    <div>
                                      <span className="text-cyan-300 font-semibold">배경/환경:</span>{' '}
                                      {w.environment}
                                    </div>
                                    <div>
                                      <span className="text-cyan-300 font-semibold">가치관:</span>{' '}
                                      {w.valuesAndEthos}
                                    </div>
                                    <div>
                                      <span className="text-cyan-300 font-semibold">추구·규칙:</span>{' '}
                                      {w.goalAndRule}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 우: 캐릭터 시트 후보 아코디언 (제목만 노출 → 클릭 시 접었다 폈다) */}
                    <div className="bg-slate-950/90 border border-slate-800 rounded-lg p-2.5 space-y-2">
                      <div className="text-[11px] font-bold text-amber-300 border-b border-slate-800 pb-1">
                        👤 캐릭터 시트 후보 (제목 클릭 시 펼치기/접기)
                      </div>
                      {characterCandidates.length === 0 ? (
                        <div className="py-4 text-center text-[11px] text-slate-500">
                          [세계관·캐릭터 후보 생성]을 눌러 3~4개 후보를 불러오세요.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {characterCandidates.slice(0, 4).map((cSheet, idx) => {
                            const isOpen = expandedCharId === cSheet.id;
                            const isSelected = selectedCharId === cSheet.id;
                            return (
                              <div
                                key={cSheet.id || idx}
                                className={`rounded border transition ${
                                  isSelected
                                    ? 'border-amber-500 bg-amber-950/25'
                                    : 'border-slate-800 bg-slate-900/70'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 px-2.5 py-1.5">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedCharId(isOpen ? null : cSheet.id);
                                      setSelectedCharId(cSheet.id);
                                      setIsWorldCharConfirmed(false);
                                    }}
                                    className="flex-1 text-left text-[11px] font-semibold text-slate-100 hover:text-amber-300 flex items-center justify-between gap-2"
                                  >
                                    <span>
                                      {idx + 1}. {cSheet.title}
                                    </span>
                                    <span className="text-[10px] text-slate-400">
                                      {isOpen ? '▲ 접기' : '▼ 보기'}
                                    </span>
                                  </button>
                                </div>
                                {isOpen && (
                                  <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-800/80 text-[11px] text-slate-300 space-y-2 leading-relaxed">
                                    {(cSheet.characters || []).map((ch, cIdx) => (
                                      <div
                                        key={`${ch.name}-${cIdx}`}
                                        className="bg-slate-900/90 border border-slate-800 rounded p-2 space-y-0.5"
                                      >
                                        <div className="font-bold text-amber-200">
                                          {ch.name} · {ch.role} ({ch.ageGender}, {ch.job})
                                        </div>
                                        <div>
                                          <span className="text-slate-400">외형/표정:</span>{' '}
                                          {ch.appearanceAndExpression}
                                        </div>
                                        <div>
                                          <span className="text-slate-400">성격:</span> {ch.personality}
                                        </div>
                                        <div>
                                          <span className="text-slate-400">취향/욕망:</span>{' '}
                                          {ch.tasteAndDesire}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 3관문: 책표지 액자 + 후킹 타이틀 선택 (세계관&캐릭터 확정 전까지는 표지 이미지 생성 잠금 안내) */}
              {isOutlineConfirmed && (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-start pt-1">
                  {/* 좌측: 책표지 액자 */}
                  <div className="md:col-span-5 bg-slate-900/90 border border-slate-800 rounded-lg p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-amber-300 text-[11px]">
                        🖼️ 시리즈 책표지 액자
                      </span>
                      {isCoverConfirmed && (
                        <span className="text-[10px] bg-amber-950 text-amber-300 border border-amber-700/70 px-1.5 py-0.5 rounded">
                          ✓ 확정 고정
                        </span>
                      )}
                    </div>

                    {!isWorldCharConfirmed ? (
                      <div className="w-full aspect-[3/4] max-h-[230px] bg-slate-950 border border-dashed border-slate-700 rounded-lg flex flex-col items-center justify-center text-center p-3 space-y-1.5">
                        <span className="text-xl">🔒</span>
                        <span className="text-[11px] font-semibold text-amber-300">
                          세계관 & 캐릭터 시트 확정 대기 중
                        </span>
                        <span className="text-[10px] text-slate-400 leading-relaxed">
                          세계관과 캐릭터 시트를 먼저 확정하셔야 책표지 이미지를 생성할 수 있습니다.
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center">
                        {isCoverLoading ? (
                          <div className="w-full max-w-[175px] aspect-[3/4] bg-slate-950 border border-slate-700 rounded-lg flex flex-col items-center justify-center text-center p-3 space-y-2">
                            <span className="text-2xl animate-spin">🎨</span>
                            <span className="text-[11px] text-cyan-300">
                              {coverStyle} AI 표지 생성 중...
                            </span>
                          </div>
                        ) : coverImageUrl ? (
                          <div className="p-1.5 bg-gradient-to-b from-slate-700 to-slate-900 rounded-xl border border-amber-500/40 shadow-lg w-full max-w-[175px]">
                            <img
                              src={coverImageUrl}
                              alt="웹소설 전체 표지"
                              className="w-full aspect-[3/4] object-cover rounded-lg"
                            />
                          </div>
                        ) : (
                          <div className="w-full max-w-[175px] aspect-[3/4] bg-slate-950 border border-slate-800 rounded-lg flex flex-col items-center justify-center text-center p-3 space-y-1.5">
                            <span className="text-[11px] text-slate-300 font-medium">
                              세계관·캐릭터 확정 완료
                            </span>
                            <span className="text-[10px] text-slate-400">
                              [표지 생성/변경] 버튼을 눌러 AI 표지를 생성해 보세요.
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {coverStatusNote && (
                      <div className="text-[10px] text-slate-400 text-center leading-tight">
                        {coverStatusNote}
                      </div>
                    )}

                    <div className="space-y-1">
                      <div className="text-[10px] text-slate-400">화풍 선택</div>
                      <div className="flex flex-wrap gap-1">
                        {COVER_STYLES.map((styleOpt) => (
                          <button
                            key={styleOpt}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectCoverStyle(styleOpt);
                            }}
                            disabled={isCoverLoading}
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition ${
                              coverStyle === styleOpt
                                ? 'bg-amber-600 text-white'
                                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                            }`}
                          >
                            {styleOpt}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex gap-1.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGenerateCoverImage(
                            coverStyle,
                            outlineList,
                            selectedSeriesTitle || HOOK_FALLBACK_TITLES[0]
                          );
                        }}
                        disabled={isCoverLoading}
                        className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-semibold py-1.5 rounded text-[10px] transition disabled:opacity-40"
                      >
                        {coverImageUrl ? '표지 변경' : '표지 생성'}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleConfirmCover();
                        }}
                        disabled={isCoverLoading}
                        className={`flex-1 font-semibold py-1.5 rounded text-[10px] transition disabled:opacity-40 ${
                          isCoverConfirmed
                            ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                            : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                        }`}
                      >
                        {isCoverConfirmed ? '✓ 표지 확정됨' : '표지 확정'}
                      </button>
                    </div>
                  </div>

                  {/* 우측: 후킹 타이틀 선택 (소설·웹툰·숏폼) */}
                  <div className="md:col-span-7 bg-slate-900/85 border border-slate-800 rounded-lg p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-1.5">
                      <span className="font-semibold text-emerald-300 text-[11px]">
                        🔥 후킹 타이틀 선택 (소설·웹툰·숏폼)
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRecommendSeriesTitles(outlineList);
                          }}
                          disabled={isTitleSuggestLoading}
                          className="px-2 py-0.5 rounded bg-cyan-800/80 hover:bg-cyan-700 text-cyan-100 text-[10px] font-semibold transition disabled:opacity-40"
                        >
                          {isTitleSuggestLoading ? '추천 중...' : '추천'}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setIsCustomTitleMode((prev) => !prev);
                            if (!customTitleInput && selectedSeriesTitle) {
                              setCustomTitleInput(selectedSeriesTitle);
                            }
                          }}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold transition ${
                            isCustomTitleMode
                              ? 'bg-amber-600 text-white'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                          }`}
                        >
                          직접입력하기
                        </button>
                      </div>
                    </div>

                    {selectedSeriesTitle && (
                      <div className="bg-slate-950 border border-slate-800 rounded px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                        <span className="text-slate-400">선택 타이틀:</span>
                        <span className="font-bold text-white truncate">
                          《{selectedSeriesTitle}》
                        </span>
                        {isSeriesTitleConfirmed && (
                          <span className="text-[10px] text-emerald-400 shrink-0">✓ 확정</span>
                        )}
                      </div>
                    )}

                    {isCustomTitleMode ? (
                      <div className="space-y-1.5">
                        <input
                          value={customTitleInput}
                          onChange={(e) => {
                            setCustomTitleInput(e.target.value);
                            setSelectedSeriesTitle(e.target.value);
                            setIsSeriesTitleConfirmed(false);
                          }}
                          onClick={(e) => e.stopPropagation()}
                          placeholder="작품 전체 제목을 직접 입력하세요"
                          className="w-full bg-slate-950 border border-amber-500/70 rounded px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
                        />
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {(seriesTitleCandidates.length > 0
                          ? seriesTitleCandidates.slice(0, 4)
                          : HOOK_FALLBACK_TITLES
                        ).map((titleCand, idx) => {
                          const isPicked = selectedSeriesTitle === titleCand;
                          return (
                            <button
                              key={`${titleCand}-${idx}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedSeriesTitle(titleCand);
                                setIsSeriesTitleConfirmed(false);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded border text-[11px] font-semibold transition ${
                                isPicked
                                  ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200'
                                  : 'bg-slate-950/80 border-slate-800 hover:border-slate-700 text-slate-200'
                              }`}
                            >
                              {idx + 1}. {titleCand}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfirmSeriesTitle();
                      }}
                      disabled={
                        !(isCustomTitleMode ? customTitleInput.trim() : selectedSeriesTitle.trim())
                      }
                      className={`w-full py-1.5 rounded text-xs font-semibold transition disabled:opacity-40 ${
                        isSeriesTitleConfirmed
                          ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {isSeriesTitleConfirmed ? '✓ 전체 제목 확정됨' : '확정'}
                    </button>
                  </div>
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

            <div className="flex justify-between items-center gap-2 flex-wrap">
              <span className="text-xs text-slate-400">생성된 본문 ({currentChapter}장)</span>
              <div className="flex items-center gap-1.5">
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
                <select
                  value={novelExportFormat}
                  onChange={(e) => setNovelExportFormat(e.target.value as ExportFormat)}
                  onClick={(e) => e.stopPropagation()}
                  className="text-xs bg-slate-800 border border-slate-700 text-slate-200 rounded px-1.5 py-1"
                >
                  <option value="TXT">TXT</option>
                  <option value="MD">MD</option>
                </select>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDownloadNovelFile();
                  }}
                  disabled={!novelContent.trim()}
                  className="text-xs bg-emerald-800/70 hover:bg-emerald-700 text-emerald-100 border border-emerald-700 px-2.5 py-1 rounded transition disabled:opacity-40"
                >
                  파일로 내려받기
                </button>
              </div>
            </div>

            {isNovelLoading ? (
              <div className="flex-1 w-full bg-slate-950 border border-emerald-900/50 rounded p-4 flex flex-col items-center justify-center text-center space-y-2 min-h-[240px]">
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
                onChange={(e) => {
                  const nextText = e.target.value;
                  setNovelContent(nextText);
                  saveChapterToArchive(currentChapter, nextText, chapterVersion);
                }}
                placeholder="생성된 웹소설 본문이 회차별로 자동 저장됩니다."
                className="flex-1 w-full bg-slate-950 border border-slate-800 rounded p-3 text-sm leading-relaxed text-slate-200 resize-none min-h-[260px]"
              />
            )}
          </section>
        )}

        {isStageVisible('STORYBOARD') && (
          <section
            onClick={() => setActiveStage('STORYBOARD')}
            className={`${getSectionSpanClass('STORYBOARD')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            <div className="flex justify-between items-center border-b border-slate-800 pb-2 gap-2 flex-wrap">
              <h2 className="font-bold text-blue-400 text-sm sm:text-base">
                2단계: 콘티 (10개) & 이미지 프리뷰
              </h2>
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
                    <div className="flex justify-between items-center mb-1.5 gap-2 flex-wrap">
                      <span className="font-bold text-blue-300">
                        콘티 #{sb.sceneNumber} (영상 클립 시드)
                      </span>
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
                          <div className="text-emerald-400 font-semibold">
                            ✓ 스토리보드 이미지 생성 완료
                          </div>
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
        )}

        {isStageVisible('VIDEO') && (
          <section
            onClick={() => setActiveStage('VIDEO')}
            className={`${getSectionSpanClass('VIDEO')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            <div className="flex justify-between items-center border-b border-slate-800 pb-2 gap-2 flex-wrap">
              <div>
                <h2 className="font-bold text-purple-400 text-sm sm:text-base">
                  3단계: 콘티 #{currentSceneNumber} ➔ 10초×6클립
                </h2>
                <p className="text-[11px] text-slate-400">
                  Cloudflare 타임아웃 방지용 순차 큐(Sequential Queue)
                </p>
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
                  콘티 선택 후 [1~6번 순차 생성 시작]을 클릭하십시오.
                </div>
              ) : (
                currentClips.map((clip) => (
                  <div
                    key={clip.clipIndex}
                    className="bg-slate-950 border border-slate-800 rounded p-3 text-xs space-y-2"
                  >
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
        )}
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
