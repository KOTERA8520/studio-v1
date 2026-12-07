'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';
import DriveBatchAutoSave, { ProjectBatchBundle } from '@/components/DriveBatchAutoSave';

const STORAGE_KEY = 'ONE_STOP_STUDIO_V1_STATE';
const TOTAL_CHAPTERS = 30;

type ActiveStage = 'NOVEL' | 'STORYBOARD' | 'VIDEO';
type ViewLayoutMode = 'SINGLE' | 'SPLIT_2' | 'SPLIT_3';
type Split2PairMode = 'NOVEL_STORYBOARD' | 'NOVEL_VIDEO' | 'STORYBOARD_VIDEO';
type ExportFormat = 'TXT' | 'MD';

interface ChapterOutlineItem {
  chapter: number;
  title: string;
  summary: string;
}

interface ChapterArchiveEntry {
  content: string;
  version: number;
  updatedAt: string;
  confirmed?: boolean;
  confirmedAt?: string;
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

interface WorldCharacterPackage {
  id: string;
  title: string;
  era: string;
  environment: string;
  valuesAndEthos: string;
  goalAndRule: string;
  characters: CharacterProfile[];
}

interface CopyrightConsentLog {
  agreed: boolean;
  agreedAt: string;
  sourceLabel: string;
  charCount: number;
}

interface FriendlyModalState {
  isOpen: boolean;
  title: string;
  message: string;
  suggestedTiers: ModelTier[];
  retryAction: ((overrideTier?: ModelTier) => Promise<void> | void) | null;
  authUrl?: string | null;
}

function generateProjectKey12(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 12; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8, 12)}`;
}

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
    return '지금은 AI 요청 한도 또는 접속이 몰려 잠시 대기 중이에요. 잠시 뒤 다시 시도하거나 PRO·FLASH 모드로 전환해 보세요.';
  }
  if (tier === 'PRO') {
    return '지금은 AI 요청 한도 또는 접속이 몰려 잠시 대기 중이에요. 잠시 뒤 다시 시도하거나 FLASH 모드로 전환해 보세요.';
  }
  return '지금은 AI 요청 한도 또는 사용자가 많아 잠시 후 다시 시도해 주세요.';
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

function extractCharactersFromContext(params: {
  protagonistSetting: string;
  genre: string;
  outlines: ChapterOutlineItem[];
  archive: Record<number, ChapterArchiveEntry>;
  currentNovel: string;
}): CharacterProfile[] {
  const { protagonistSetting, genre, outlines, archive, currentNovel } = params;

  const combinedText = [
    currentNovel,
    ...Object.values(archive).map((e) => e?.content || ''),
    ...outlines.map((o) => `${o.title} ${o.summary}`),
  ]
    .filter(Boolean)
    .join('\n');

  const stopWords = new Set([
    '주인공',
    '등장인물',
    '시나리오',
    '인덱스',
    '목차',
    '장면',
    '사건',
    '전개',
    '결과',
    '장례식',
    '지분',
    '분할',
    '이방인',
    '기본',
    '회귀',
    '복수',
    '비밀',
    '가족',
    '여동생',
    '형제',
    '어머니',
    '아버지',
    '회장',
    '대표',
    '검사',
    '무협',
    '판타지',
    '느와르',
    '로맨스',
  ]);

  const foundNames: string[] = [];
  const nameMatches =
    combinedText.match(
      /[가-힣]{2,4}(?=(?:은|는|이|가|을|를|의|와|과|에게|한테|께|씨|님|형|누나|오빠|언니|동생|회장|검사|사부|제자)?(?:\s|[.,!?"'”’)\]]|$))/g
    ) || [];

  for (const rawName of nameMatches) {
    const cleaned = rawName.trim();
    if (
      cleaned.length >= 2 &&
      cleaned.length <= 4 &&
      !stopWords.has(cleaned) &&
      !foundNames.includes(cleaned)
    ) {
      foundNames.push(cleaned);
    }
    if (foundNames.length >= 5) break;
  }

  const protagMatch = protagonistSetting.match(/[가-힣]{2,4}/);
  const mainName =
    (protagMatch && !stopWords.has(protagMatch[0]) ? protagMatch[0] : '') ||
    foundNames[0] ||
    '주인공';

  const profiles: CharacterProfile[] = [
    {
      name: mainName,
      role: '주인공',
      ageGender: '주요 인물',
      job: genre || '핵심 서사 인물',
      appearanceAndExpression:
        protagonistSetting.trim() || '상황에 따라 냉철함과 결단력이 교차하는 표정',
      personality: '목표를 향해 밀어붙이는 집념과 위기 돌파력',
      tasteAndDesire: '진실 규명과 판도를 뒤집는 주도권 확보',
    },
  ];

  for (const name of foundNames) {
    if (name === mainName) continue;
    profiles.push({
      name,
      role: '주요 등장인물',
      ageGender: '서사 연관 인물',
      job: '회차·목차 연계 인물',
      appearanceAndExpression: `${name}만의 개성과 긴장감이 드러나는 표정`,
      personality: '주인공의 선택과 갈등에 직접적인 영향을 미치는 성격',
      tasteAndDesire: '이해관계와 숨겨진 목적 관철',
    });
    if (profiles.length >= 4) break;
  }

  return profiles;
}

export default function OneStopStudioPage() {
  const [isHydrated, setIsHydrated] = useState(false);

  const [projectKey12, setProjectKey12] = useState('');
  const [projectKeyInput, setProjectKeyInput] = useState('');
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveNotice, setDriveNotice] = useState('');

  const [selectedTier, setSelectedTier] = useState<ModelTier>('FLASH');
  const [activeStage, setActiveStage] = useState<ActiveStage>('NOVEL');
  const [viewLayout, setViewLayout] = useState<ViewLayoutMode>('SINGLE');
  const [split2Pair, setSplit2Pair] = useState<Split2PairMode>('NOVEL_STORYBOARD');

  const [copiedNovel, setCopiedNovel] = useState(false);
  const [novelExportFormat, setNovelExportFormat] = useState<ExportFormat>('TXT');

  const [copyrightChoice, setCopyrightChoice] = useState<'UNSELECTED' | 'YES' | 'NO'>('UNSELECTED');
  const [copyrightLogs, setCopyrightLogs] = useState<CopyrightConsentLog[]>([]);

  const [modalState, setModalState] = useState<FriendlyModalState>({
    isOpen: false,
    title: '',
    message: '',
    suggestedTiers: [],
    retryAction: null,
    authUrl: null,
  });

  const [genre, setGenre] = useState('회귀/판타지 무협');
  const [protagonist, setProtagonist] = useState(
    '검은 도포를 입은 20대 초반의 냉철한 검사, 오른쪽 눈 밑에 흉터'
  );
  const [ifVariable, setIfVariable] = useState('');

  const [outlineIntent, setOutlineIntent] = useState('');
  const [outlineList, setOutlineList] = useState<ChapterOutlineItem[]>([]);
  const [outlineVersion, setOutlineVersion] = useState(0);
  const [showOutlineList, setShowOutlineList] = useState(true);
  const [isOutlineConfirmed, setIsOutlineConfirmed] = useState(false);

  const [worldCharPackages, setWorldCharPackages] = useState<WorldCharacterPackage[]>([]);
  const [expandedPackageId, setExpandedPackageId] = useState<string | null>(null);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [isWorldCharConfirmed, setIsWorldCharConfirmed] = useState(false);

  const [seriesTitleCandidates, setSeriesTitleCandidates] = useState<string[]>([]);
  const [selectedSeriesTitle, setSelectedSeriesTitle] = useState('');
  const [customTitleInput, setCustomTitleInput] = useState('');
  const [isCustomTitleMode, setIsCustomTitleMode] = useState(false);
  const [isSeriesTitleConfirmed, setIsSeriesTitleConfirmed] = useState(false);

  const [currentChapter, setCurrentChapter] = useState(1);
  const [chapterVersion, setChapterVersion] = useState(1);
  const [novelContent, setNovelContent] = useState('');
  const [chapterArchive, setChapterArchive] = useState<Record<number, ChapterArchiveEntry>>({});

  const [storyboards, setStoryboards] = useState<StoryboardItem[]>([]);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);
  const [videoClipsByScene, setVideoClipsByScene] = useState<Record<number, VideoClipUnit[]>>({});

  const saveChapterToArchive = useCallback(
    (chNum: number, content: string, ver: number, confirmed = false) => {
      const nowIso = new Date().toISOString();
      setChapterArchive((prev) => {
        const existing = prev[chNum];
        return {
          ...prev,
          [chNum]: {
            content,
            version: ver,
            updatedAt: nowIso,
            confirmed: confirmed || existing?.confirmed || false,
            confirmedAt: confirmed ? nowIso : existing?.confirmedAt,
          },
        };
      });
    },
    []
  );

  const applyLocalSnapshot = useCallback(
    (parsed: Record<string, unknown>, keepCurrentChapter = false) => {
      if (typeof parsed.driveConnected === 'boolean') {
        setDriveConnected(parsed.driveConnected);
      }
      if (parsed.selectedTier) {
        setSelectedTier(parsed.selectedTier as ModelTier);
      }
      if (parsed.activeStage) {
        setActiveStage(parsed.activeStage as ActiveStage);
      }
      if (parsed.viewLayout) {
        setViewLayout(parsed.viewLayout as ViewLayoutMode);
      }
      if (parsed.split2Pair) {
        setSplit2Pair(parsed.split2Pair as Split2PairMode);
      }
      if (typeof parsed.genre === 'string') setGenre(parsed.genre);
      if (typeof parsed.protagonist === 'string') setProtagonist(parsed.protagonist);
      if (typeof parsed.ifVariable === 'string') setIfVariable(parsed.ifVariable);
      if (typeof parsed.outlineIntent === 'string') setOutlineIntent(parsed.outlineIntent);
      if (Array.isArray(parsed.outlineList)) {
        setOutlineList(parsed.outlineList as ChapterOutlineItem[]);
      }
      if (typeof parsed.outlineVersion === 'number') setOutlineVersion(parsed.outlineVersion);
      if (typeof parsed.showOutlineList === 'boolean') setShowOutlineList(parsed.showOutlineList);
      if (typeof parsed.isOutlineConfirmed === 'boolean') {
        setIsOutlineConfirmed(parsed.isOutlineConfirmed);
      }
      if (Array.isArray(parsed.worldCharPackages)) {
        setWorldCharPackages(parsed.worldCharPackages as WorldCharacterPackage[]);
      }
      if (typeof parsed.expandedPackageId === 'string' || parsed.expandedPackageId === null) {
        setExpandedPackageId(parsed.expandedPackageId as string | null);
      }
      if (typeof parsed.selectedPackageId === 'string' || parsed.selectedPackageId === null) {
        setSelectedPackageId(parsed.selectedPackageId as string | null);
      }
      if (typeof parsed.isWorldCharConfirmed === 'boolean') {
        setIsWorldCharConfirmed(parsed.isWorldCharConfirmed);
      }
      if (Array.isArray(parsed.seriesTitleCandidates)) {
        setSeriesTitleCandidates(parsed.seriesTitleCandidates as string[]);
      }
      if (typeof parsed.selectedSeriesTitle === 'string') {
        setSelectedSeriesTitle(parsed.selectedSeriesTitle);
      }
      if (typeof parsed.customTitleInput === 'string') setCustomTitleInput(parsed.customTitleInput);
      if (typeof parsed.isCustomTitleMode === 'boolean') {
        setIsCustomTitleMode(parsed.isCustomTitleMode);
      }
      if (typeof parsed.isSeriesTitleConfirmed === 'boolean') {
        setIsSeriesTitleConfirmed(parsed.isSeriesTitleConfirmed);
      }
      if (!keepCurrentChapter && typeof parsed.currentChapter === 'number') {
        setCurrentChapter(parsed.currentChapter);
      }
      if (typeof parsed.chapterVersion === 'number') setChapterVersion(parsed.chapterVersion);
      if (typeof parsed.novelContent === 'string') setNovelContent(parsed.novelContent);
      if (parsed.chapterArchive && typeof parsed.chapterArchive === 'object') {
        setChapterArchive(parsed.chapterArchive as Record<number, ChapterArchiveEntry>);
      }
      if (parsed.copyrightChoice === 'YES' || parsed.copyrightChoice === 'NO') {
        setCopyrightChoice(parsed.copyrightChoice);
      }
      if (Array.isArray(parsed.copyrightLogs)) {
        setCopyrightLogs(parsed.copyrightLogs as CopyrightConsentLog[]);
      }
      if (Array.isArray(parsed.storyboards)) {
        setStoryboards(parsed.storyboards as StoryboardItem[]);
      }
      if (typeof parsed.selectedSceneIdx === 'number') {
        setSelectedSceneIdx(parsed.selectedSceneIdx);
      }
      if (parsed.videoClipsByScene && typeof parsed.videoClipsByScene === 'object') {
        setVideoClipsByScene(parsed.videoClipsByScene as Record<number, VideoClipUnit[]>);
      }
    },
    []
  );

  const handleBatchLoadedFromDrive = useCallback(
    (loaded: ProjectBatchBundle, keepChapter: number) => {
      if (typeof loaded.genre === 'string') setGenre(loaded.genre);
      if (typeof loaded.protagonist === 'string') setProtagonist(loaded.protagonist);
      if (typeof loaded.ifVariable === 'string') setIfVariable(loaded.ifVariable);
      if (typeof loaded.outlineIntent === 'string') setOutlineIntent(loaded.outlineIntent);
      if (Array.isArray(loaded.outlineList)) {
        setOutlineList(loaded.outlineList as ChapterOutlineItem[]);
      }
      if (typeof loaded.outlineVersion === 'number') setOutlineVersion(loaded.outlineVersion);
      if (typeof loaded.isOutlineConfirmed === 'boolean') {
        setIsOutlineConfirmed(loaded.isOutlineConfirmed);
      }
      if (Array.isArray(loaded.worldCharPackages)) {
        setWorldCharPackages(loaded.worldCharPackages as WorldCharacterPackage[]);
      }
      if (typeof loaded.selectedPackageId === 'string' || loaded.selectedPackageId === null) {
        setSelectedPackageId(loaded.selectedPackageId as string | null);
      }
      if (typeof loaded.isWorldCharConfirmed === 'boolean') {
        setIsWorldCharConfirmed(loaded.isWorldCharConfirmed);
      }
      if (Array.isArray(loaded.seriesTitleCandidates)) {
        setSeriesTitleCandidates(loaded.seriesTitleCandidates as string[]);
      }
      if (typeof loaded.selectedSeriesTitle === 'string') {
        setSelectedSeriesTitle(loaded.selectedSeriesTitle);
      }
      if (typeof loaded.isSeriesTitleConfirmed === 'boolean') {
        setIsSeriesTitleConfirmed(loaded.isSeriesTitleConfirmed);
      }

      const nextArchive =
        loaded.chapterArchive && typeof loaded.chapterArchive === 'object'
          ? (loaded.chapterArchive as Record<number, ChapterArchiveEntry>)
          : undefined;

      if (nextArchive) {
        setChapterArchive(nextArchive);
        if (nextArchive[keepChapter]?.content !== undefined) {
          setNovelContent(nextArchive[keepChapter].content);
          setChapterVersion(nextArchive[keepChapter].version || 1);
        } else if (typeof loaded.novelContent === 'string') {
          setNovelContent(loaded.novelContent);
        }
      } else if (typeof loaded.novelContent === 'string') {
        setNovelContent(loaded.novelContent);
      }

      if (Array.isArray(loaded.storyboards)) {
        setStoryboards(loaded.storyboards as StoryboardItem[]);
      }
      if (typeof loaded.selectedSceneIdx === 'number') {
        setSelectedSceneIdx(loaded.selectedSceneIdx);
      }
      if (loaded.videoClipsByScene && typeof loaded.videoClipsByScene === 'object') {
        setVideoClipsByScene(loaded.videoClipsByScene as Record<number, VideoClipUnit[]>);
      }

      setCurrentChapter(keepChapter);
      setDriveConnected(true);
      setDriveNotice(
        `프로젝트키 [${projectKey12}] 전체 작업 일괄 불러오기 완료 (현재 제${keepChapter}장 유지)`
      );
    },
    [projectKey12]
  );

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string, unknown>;
        const resolvedKey =
          typeof parsed.projectKey12 === 'string' && parsed.projectKey12.trim()
            ? parsed.projectKey12.trim()
            : generateProjectKey12();
        setProjectKey12(resolvedKey);
        setProjectKeyInput(resolvedKey);
        applyLocalSnapshot(parsed, false);
      } else {
        const initialKey = generateProjectKey12();
        setProjectKey12(initialKey);
        setProjectKeyInput(initialKey);
      }
    } catch (e) {
      console.error('localStorage 복원 실패:', e);
      const fallbackKey = generateProjectKey12();
      setProjectKey12(fallbackKey);
      setProjectKeyInput(fallbackKey);
    } finally {
      setIsHydrated(true);
    }

    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const driveStatus = params.get('drive');
      if (driveStatus === 'connected') {
        setDriveConnected(true);
        setDriveNotice(
          '구글 드라이브 계정이 연결되었습니다. 프로젝트키 기준 일괄 저장·일괄 불러오기·오토세이브를 사용할 수 있습니다.'
        );
        window.history.replaceState({}, '', window.location.pathname);
      } else if (driveStatus === 'error') {
        setDriveNotice('구글 드라이브 인증 중 문제가 발생했습니다. 다시 시도해 주세요.');
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }, [applyLocalSnapshot]);

  useEffect(() => {
    if (!isHydrated) return;
    const stateToSave = {
      projectKey12,
      driveConnected,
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
      worldCharPackages,
      expandedPackageId,
      selectedPackageId,
      isWorldCharConfirmed,
      seriesTitleCandidates,
      selectedSeriesTitle,
      customTitleInput,
      isCustomTitleMode,
      isSeriesTitleConfirmed,
      currentChapter,
      chapterVersion,
      novelContent,
      chapterArchive,
      copyrightChoice,
      copyrightLogs,
      storyboards,
      selectedSceneIdx,
      videoClipsByScene,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stateToSave));
  }, [
    isHydrated,
    projectKey12,
    driveConnected,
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
    worldCharPackages,
    expandedPackageId,
    selectedPackageId,
    isWorldCharConfirmed,
    seriesTitleCandidates,
    selectedSeriesTitle,
    customTitleInput,
    isCustomTitleMode,
    isSeriesTitleConfirmed,
    currentChapter,
    chapterVersion,
    novelContent,
    chapterArchive,
    copyrightChoice,
    copyrightLogs,
    storyboards,
    selectedSceneIdx,
    videoClipsByScene,
  ]);

  useEffect(() => {
    if (!isHydrated) return;
    const hasStoryContext =
      outlineList.length > 0 ||
      Object.keys(chapterArchive).length > 0 ||
      novelContent.trim().length > 0;
    if (!hasStoryContext) return;

    const derivedChars = extractCharactersFromContext({
      protagonistSetting: protagonist,
      genre,
      outlines: outlineList,
      archive: chapterArchive,
      currentNovel: novelContent,
    });

    setWorldCharPackages((prev) => {
      if (prev.length === 0) {
        const autoPkg: WorldCharacterPackage = {
          id: 'auto-derived-pkg',
          title: `${selectedSeriesTitle || genre} · 주요 인물 시트`,
          era: '현재 서사 시대',
          environment: '전체 목차 및 회차 무대',
          valuesAndEthos: '갈등과 반전이 교차하는 서사 규칙',
          goalAndRule: '확정된 목차와 회차 전개 기준 준수',
          characters: derivedChars,
        };
        setSelectedPackageId((curr) => curr || autoPkg.id);
        setExpandedPackageId((curr) => curr || autoPkg.id);
        return [autoPkg];
      }

      return prev.map((pkg) => {
        if (Array.isArray(pkg.characters) && pkg.characters.length > 0) {
          return pkg;
        }
        return {
          ...pkg,
          characters: derivedChars,
        };
      });
    });
  }, [isHydrated, outlineList, chapterArchive, novelContent, protagonist, genre, selectedSeriesTitle]);

  const openFriendlyPopup = (
    rawMessage: string,
    tierAtError: ModelTier,
    retryAction?: (overrideTier?: ModelTier) => Promise<void> | void,
    customTitle?: string,
    authUrl?: string | null
  ) => {
    const busy = isBusyOrTimeoutError(rawMessage);
    setModalState({
      isOpen: true,
      title:
        customTitle ||
        (busy ? '✨ 창작 엔진이 요청 한도·속도를 조절 중이에요' : '💬 안내해 드릴 말씀이 있어요'),
      message: formatFriendlyErrorMessage(rawMessage, tierAtError),
      suggestedTiers: busy ? getSuggestedTiersForError(tierAtError) : [],
      retryAction: retryAction || null,
      authUrl: authUrl || null,
    });
  };

  const closeFriendlyPopup = () => {
    setModalState((prev) => ({ ...prev, isOpen: false, authUrl: null }));
  };

  const handleOpenStudioFromHeader = (targetStage: ActiveStage) => {
    setActiveStage(targetStage);
    if (viewLayout === 'SPLIT_2') {
      if (targetStage === 'STORYBOARD' && split2Pair === 'NOVEL_VIDEO') {
        setSplit2Pair('NOVEL_STORYBOARD');
      } else if (targetStage === 'VIDEO' && split2Pair === 'NOVEL_STORYBOARD') {
        setSplit2Pair('NOVEL_VIDEO');
      } else if (targetStage === 'NOVEL' && split2Pair === 'STORYBOARD_VIDEO') {
        setSplit2Pair('NOVEL_STORYBOARD');
      }
    }
  };

  const handleApplyProjectKey = () => {
    const cleaned = projectKeyInput.trim().toUpperCase();
    if (!cleaned) return;
    setProjectKey12(cleaned);
    setProjectKeyInput(cleaned);
    setDriveNotice(`프로젝트키 [${cleaned}]가 적용되었습니다.`);
  };

  const handleCreateNewProjectKey = () => {
    const freshKey = generateProjectKey12();
    setProjectKey12(freshKey);
    setProjectKeyInput(freshKey);
    setDriveNotice(`새 프로젝트키 [${freshKey}]가 생성되었습니다.`);
  };

  const handleConnectGoogleDrive = () => {
    const keyState = encodeURIComponent(projectKey12 || 'STUDIO');
    window.location.href = `/api/drive/auth?state=${keyState}`;
  };

  const handleSelectChapter = (targetCh: number) => {
    if (targetCh < 1 || targetCh > TOTAL_CHAPTERS) return;
    if (novelContent.trim().length > 0) {
      saveChapterToArchive(currentChapter, novelContent, chapterVersion, false);
    }
    setCurrentChapter(targetCh);
    const savedEntry = chapterArchive[targetCh];
    if (savedEntry) {
      setNovelContent(savedEntry.content);
      setChapterVersion(savedEntry.version || 1);
    } else {
      setNovelContent('');
      setChapterVersion(1);
    }
  };

  const handleCurrentChapterTextChange = (val: string) => {
    setNovelContent(val);
    saveChapterToArchive(currentChapter, val, chapterVersion, false);
  };

  const handleConfirmChapter = () => {
    if (copyrightChoice === 'NO') {
      openFriendlyPopup(
        "직접 작성·변경·외부 원고 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다",
        selectedTier,
        undefined,
        '🚫 서비스 이용 제한 안내'
      );
      return;
    }

    if (copyrightChoice !== 'YES') {
      openFriendlyPopup(
        '아직 직접 작성·변경·외부 원고 저작권 책임 확인을 체크하지 않으셨으니 체크 먼저 부탁드립니다',
        selectedTier,
        undefined,
        '🛡️ 저작권 책임 확인 필요'
      );
      return;
    }

    if (!novelContent.trim()) {
      openFriendlyPopup(
        `${currentChapter}장 본문이 비어 있습니다. 원고를 작성하거나 불러온 뒤 확정해 주세요.`,
        selectedTier,
        undefined,
        '📝 본문 확인 필요'
      );
      return;
    }

    saveChapterToArchive(currentChapter, novelContent, chapterVersion, true);
    setDriveNotice(`제${currentChapter}장 원고가 확정되었습니다.`);
  };

  const handleDownloadChapter = () => {
    const titlePart = selectedSeriesTitle ? `${selectedSeriesTitle}_` : '';
    const ext = novelExportFormat === 'MD' ? 'md' : 'txt';
    const fileName = `${titlePart}제${currentChapter}장.${ext}`;
    triggerFileDownload(fileName, novelContent, novelExportFormat);
  };

  const handleCopyChapter = async () => {
    try {
      await navigator.clipboard.writeText(novelContent);
      setCopiedNovel(true);
      setTimeout(() => setCopiedNovel(false), 1500);
    } catch {
      setDriveNotice('클립보드 복사에 실패했습니다.');
    }
  };

  const batchBundle: ProjectBatchBundle = {
    genre,
    protagonist,
    ifVariable,
    outlineIntent,
    outlineList,
    outlineVersion,
    showOutlineList,
    isOutlineConfirmed,
    worldCharPackages,
    expandedPackageId,
    selectedPackageId,
    isWorldCharConfirmed,
    seriesTitleCandidates,
    selectedSeriesTitle,
    customTitleInput,
    isCustomTitleMode,
    isSeriesTitleConfirmed,
    novelContent,
    chapterArchive,
    storyboards,
    selectedSceneIdx,
    videoClipsByScene,
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-4">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div>
            <h1 className="text-xl font-bold text-white">엔스튜디오 (STUDIO-V1)</h1>
            <p className="text-xs text-slate-400">
              프로젝트키 기준 전체 일괄 저장 · 일괄 불러오기 · 구글 드라이브 오토세이브
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleOpenStudioFromHeader('NOVEL')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                activeStage === 'NOVEL'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              1단계: 원고 스튜디오
            </button>
            <button
              type="button"
              onClick={() => handleOpenStudioFromHeader('STORYBOARD')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                activeStage === 'STORYBOARD'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              2단계: 웹툰 스튜디오
            </button>
            <button
              type="button"
              onClick={() => handleOpenStudioFromHeader('VIDEO')}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                activeStage === 'VIDEO'
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              3단계: 숏폼 스튜디오
            </button>
            <button
              type="button"
              onClick={handleConnectGoogleDrive}
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
            >
              {driveConnected ? '구글 드라이브 연결됨' : '구글 드라이브 연결'}
            </button>
          </div>
        </header>

        <section className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/90 p-3">
          <span className="text-xs font-semibold text-slate-300">프로젝트키</span>
          <input
            type="text"
            value={projectKeyInput}
            onChange={(e) => setProjectKeyInput(e.target.value)}
            placeholder="예: ABCD-1234-EFGH"
            className="w-48 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleApplyProjectKey}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            키 적용
          </button>
          <button
            type="button"
            onClick={handleCreateNewProjectKey}
            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            새 키 발급
          </button>
          <span className="ml-auto text-xs text-slate-400">
            활성 키: <strong className="text-slate-200">{projectKey12 || '-'}</strong>
          </span>
        </section>

        <DriveBatchAutoSave
          projectKey={projectKey12}
          activeChapter={currentChapter}
          enabled={driveConnected}
          bundle={batchBundle}
          onBatchLoaded={handleBatchLoadedFromDrive}
          onStatusChange={(msg) => setDriveNotice(msg)}
        />

        {driveNotice && (
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-amber-300">
            {driveNotice}
          </div>
        )}

        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-xs">
          <span className="text-slate-300">
            직접 작성·변경·외부 원고 저작권 책임 확인:
          </span>
          <div className="flex items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="copyrightChoice"
                checked={copyrightChoice === 'YES'}
                onChange={() => {
                  setCopyrightChoice('YES');
                  setCopyrightLogs((prev) => [
                    {
                      agreed: true,
                      agreedAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
                      sourceLabel: '직접 체크 동의',
                      charCount: novelContent.length,
                    },
                    ...prev,
                  ]);
                }}
              />
              <span>예 (책임 확인)</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-1.5">
              <input
                type="radio"
                name="copyrightChoice"
                checked={copyrightChoice === 'NO'}
                onChange={() => {
                  setCopyrightChoice('NO');
                  openFriendlyPopup(
                    "직접 작성·변경·외부 원고 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다",
                    selectedTier,
                    undefined,
                    '🚫 서비스 이용 제한 안내'
                  );
                }}
              />
              <span>아니오</span>
            </label>
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-white">제{currentChapter}장 원고</span>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                저장된 장 수: {Object.keys(chapterArchive).length}개
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyChapter}
                className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                {copiedNovel ? '복사됨' : '복사'}
              </button>
              <select
                value={novelExportFormat}
                onChange={(e) => setNovelExportFormat(e.target.value as ExportFormat)}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
              >
                <option value="TXT">TXT</option>
                <option value="MD">MD</option>
              </select>
              <button
                type="button"
                onClick={handleDownloadChapter}
                className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                다운로드
              </button>
              <button
                type="button"
                onClick={handleConfirmChapter}
                className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-500"
              >
                제{currentChapter}장 확정
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1">
            {Array.from({ length: TOTAL_CHAPTERS }, (_, idx) => idx + 1).map((ch) => {
              const isSelected = ch === currentChapter;
              const hasSavedText = Boolean(chapterArchive[ch]?.content?.trim());
              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => handleSelectChapter(ch)}
                  className={`h-7 min-w-[2.25rem] rounded px-1.5 text-xs font-medium transition ${
                    isSelected
                      ? 'bg-blue-600 text-white'
                      : hasSavedText
                      ? 'border border-emerald-700/60 bg-emerald-950/50 text-emerald-200 hover:bg-emerald-900/60'
                      : 'bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200'
                  }`}
                >
                  {ch}장
                </button>
              );
            })}
          </div>

          <textarea
            value={novelContent}
            onChange={(e) => handleCurrentChapterTextChange(e.target.value)}
            placeholder={`제${currentChapter}장 본문을 입력하거나 불러오세요.`}
            rows={14}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm leading-relaxed text-slate-100 focus:border-blue-500 focus:outline-none"
          />
        </section>
      </div>

      {modalState.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md space-y-4 rounded-xl border border-slate-700 bg-slate-900 p-5 text-slate-100">
            <h2 className="text-base font-bold text-white">{modalState.title}</h2>
            <p className="text-sm leading-relaxed text-slate-300">{modalState.message}</p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {modalState.authUrl && (
                <a
                  href={modalState.authUrl}
                  className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
                >
                  구글 인증 진행
                </a>
              )}
              <button
                type="button"
                onClick={closeFriendlyPopup}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
