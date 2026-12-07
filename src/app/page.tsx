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

function createInitialOutlines(): ChapterOutlineItem[] {
  return Array.from({ length: TOTAL_CHAPTERS }, (_, idx) => {
    const ch = idx + 1;
    return {
      chapter: ch,
      title: `제${ch}장`,
      summary: '',
    };
  });
}

function parseBulkOutlineText(
  rawText: string,
  existingList: ChapterOutlineItem[],
  totalChapters: number
): ChapterOutlineItem[] {
  const baseMap = new Map<number, ChapterOutlineItem>();
  for (let ch = 1; ch <= totalChapters; ch++) {
    const found = existingList.find((item) => item.chapter === ch);
    baseMap.set(
      ch,
      found
        ? { ...found }
        : {
            chapter: ch,
            title: `제${ch}장`,
            summary: '',
          }
    );
  }

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let sequentialIdx = 1;

  for (const line of lines) {
    const chapterMatch = line.match(/^(?:제\s*)?(\d{1,2})\s*(?:장|[.):\]\-–|])\s*(.*)$/);
    let targetCh = sequentialIdx;
    let rest = line;

    if (chapterMatch) {
      const parsedNum = Number(chapterMatch[1]);
      if (parsedNum >= 1 && parsedNum <= totalChapters) {
        targetCh = parsedNum;
        rest = (chapterMatch[2] || '').trim();
        sequentialIdx = Math.min(totalChapters, parsedNum + 1);
      } else {
        sequentialIdx = Math.min(totalChapters, sequentialIdx + 1);
      }
    } else {
      sequentialIdx = Math.min(totalChapters, sequentialIdx + 1);
    }

    if (targetCh < 1 || targetCh > totalChapters) continue;

    let title = `제${targetCh}장`;
    let summary = '';

    const delimiterMatch = rest.match(/^(.+?)\s*(?:\||::|—|–| - |:\s*)\s*(.+)$/);
    if (delimiterMatch) {
      title = delimiterMatch[1].trim() || `제${targetCh}장`;
      summary = delimiterMatch[2].trim();
    } else if (rest.length > 0) {
      title = rest;
      summary = baseMap.get(targetCh)?.summary || '';
    }

    baseMap.set(targetCh, {
      chapter: targetCh,
      title,
      summary,
    });
  }

  return Array.from({ length: totalChapters }, (_, idx) => baseMap.get(idx + 1)!);
}

function parseBulkWorldviewText(
  rawText: string,
  currentPkg: WorldCharacterPackage
): Partial<WorldCharacterPackage> {
  const patch: Partial<WorldCharacterPackage> = {};
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let hasLabeledLine = false;
  const unlabeledValues: string[] = [];

  for (const line of lines) {
    const labeled = line.match(
      /^(세트명|제목|세계관\s*제목|시대|배경\s*\/\s*환경|배경|환경|가치관|추구\s*\/\s*규칙|추구|규칙)\s*[:：\-]\s*(.+)$/i
    );
    if (labeled) {
      hasLabeledLine = true;
      const key = labeled[1].replace(/\s+/g, '').toLowerCase();
      const val = labeled[2].trim();

      if (key === '세트명' || key === '제목' || key === '세계관제목') {
        patch.title = val;
      } else if (key === '시대') {
        patch.era = val;
      } else if (key === '배경/환경' || key === '배경' || key === '환경') {
        patch.environment = val;
      } else if (key === '가치관') {
        patch.valuesAndEthos = val;
      } else if (key === '추구/규칙' || key === '추구' || key === '규칙') {
        patch.goalAndRule = val;
      }
    } else {
      unlabeledValues.push(line);
    }
  }

  if (!hasLabeledLine && unlabeledValues.length > 0) {
    if (unlabeledValues[0]) patch.era = unlabeledValues[0];
    if (unlabeledValues[1]) patch.environment = unlabeledValues[1];
    if (unlabeledValues[2]) patch.valuesAndEthos = unlabeledValues[2];
    if (unlabeledValues[3]) {
      patch.goalAndRule = unlabeledValues.slice(3).join(' / ');
    }
  } else if (hasLabeledLine && unlabeledValues.length > 0) {
    patch.goalAndRule = [currentPkg.goalAndRule, ...unlabeledValues]
      .filter(Boolean)
      .join(' / ');
  }

  return patch;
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
  const [outlineExportFormat, setOutlineExportFormat] = useState<ExportFormat>('TXT');

  const [showBulkOutlineBox, setShowBulkOutlineBox] = useState(false);
  const [bulkOutlineText, setBulkOutlineText] = useState('');
  const [showBulkWorldBox, setShowBulkWorldBox] = useState<Record<string, boolean>>({});
  const [bulkWorldText, setBulkWorldText] = useState<Record<string, string>>({});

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
  const [outlineList, setOutlineList] = useState<ChapterOutlineItem[]>(createInitialOutlines);
  const [outlineVersion, setOutlineVersion] = useState(0);
  const [showOutlineList, setShowOutlineList] = useState(true);
  const [isOutlineConfirmed, setIsOutlineConfirmed] = useState(false);

  const [worldCharPackages, setWorldCharPackages] = useState<WorldCharacterPackage[]>([
    {
      id: 'pkg-default-1',
      title: '기본 세계관 & 인물 세트 #1',
      era: '근현대 / 회귀 시점',
      environment: '권력·재계·무림의 이면이 교차하는 무대',
      valuesAndEthos: '약육강식과 생존 본능, 계산된 복수',
      goalAndRule: '약점을 쥐고 주도권을 빼앗을 것, 감정보다 판세를 앞세울 것',
      characters: [
        {
          name: '주인공',
          role: '주인공',
          ageGender: '20대 중반 / 남성',
          job: '판세를 뒤집는 전략가',
          appearanceAndExpression: '단정한 수트 또는 검은 도포, 흔들림 없는 눈빛',
          personality: '냉철하고 집요하며 결정적 순간에 과감함',
          tasteAndDesire: '진실 규명과 완전한 주도권 확보',
        },
      ],
    },
  ]);
  const [expandedPackageId, setExpandedPackageId] = useState<string | null>('pkg-default-1');
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>('pkg-default-1');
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
      if (Array.isArray(parsed.outlineList) && parsed.outlineList.length > 0) {
        setOutlineList(parsed.outlineList as ChapterOutlineItem[]);
      }
      if (typeof parsed.outlineVersion === 'number') setOutlineVersion(parsed.outlineVersion);
      if (typeof parsed.showOutlineList === 'boolean') setShowOutlineList(parsed.showOutlineList);
      if (typeof parsed.isOutlineConfirmed === 'boolean') {
        setIsOutlineConfirmed(parsed.isOutlineConfirmed);
      }
      if (Array.isArray(parsed.worldCharPackages) && parsed.worldCharPackages.length > 0) {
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

  // 구글 드라이브 프로젝트키 전체 일괄 불러오기 (현재 보고 있는 장 유지)
  const handleBatchLoadedFromDrive = useCallback(
    (loaded: ProjectBatchBundle, keepChapter: number) => {
      if (typeof loaded.genre === 'string') setGenre(loaded.genre);
      if (typeof loaded.protagonist === 'string') setProtagonist(loaded.protagonist);
      if (typeof loaded.ifVariable === 'string') setIfVariable(loaded.ifVariable);
      if (typeof loaded.outlineIntent === 'string') setOutlineIntent(loaded.outlineIntent);
      if (Array.isArray(loaded.outlineList) && loaded.outlineList.length > 0) {
        setOutlineList(loaded.outlineList as ChapterOutlineItem[]);
      }
      if (typeof loaded.outlineVersion === 'number') setOutlineVersion(loaded.outlineVersion);
      if (typeof loaded.isOutlineConfirmed === 'boolean') {
        setIsOutlineConfirmed(loaded.isOutlineConfirmed);
      }
      if (Array.isArray(loaded.worldCharPackages) && loaded.worldCharPackages.length > 0) {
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

  const openFriendlyPopup = (
    message: string,
    customTitle = '💬 안내해 드릴 말씀이 있어요',
    authUrl?: string | null
  ) => {
    setModalState({
      isOpen: true,
      title: customTitle,
      message,
      suggestedTiers: [],
      retryAction: null,
      authUrl: authUrl || null,
    });
  };

  const closeFriendlyPopup = () => {
    setModalState((prev) => ({ ...prev, isOpen: false, authUrl: null }));
  };

  const handleOpenStudioFromHeader = (targetStage: ActiveStage) => {
    setActiveStage(targetStage);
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

  const handleOutlineItemChange = (
    chNum: number,
    field: 'title' | 'summary',
    value: string
  ) => {
    setOutlineList((prev) =>
      prev.map((item) => (item.chapter === chNum ? { ...item, [field]: value } : item))
    );
    setIsOutlineConfirmed(false);
  };

  const handleApplyBulkOutline = () => {
    if (!bulkOutlineText.trim()) return;
    const merged = parseBulkOutlineText(bulkOutlineText, outlineList, TOTAL_CHAPTERS);
    setOutlineList(merged);
    setOutlineVersion((prev) => prev + 1);
    setShowOutlineList(true);
    setIsOutlineConfirmed(false);
    setShowBulkOutlineBox(false);
    setDriveNotice('1~30장 목차 일괄 붙여넣기가 반영되었습니다.');
  };

  const handleDownloadOutline = () => {
    const ext = outlineExportFormat === 'MD' ? 'md' : 'txt';
    const content = outlineList
      .map((item) =>
        outlineExportFormat === 'MD'
          ? `### 제${item.chapter}장 ${item.title}\n${item.summary || ''}`
          : `제${item.chapter}장 | ${item.title} | ${item.summary || ''}`
      )
      .join('\n\n');
    triggerFileDownload(`30장_인덱스_목차.${ext}`, content, outlineExportFormat);
  };

  const handleAddWorldPackage = () => {
    const nextNum = worldCharPackages.length + 1;
    const newId = `pkg-${Date.now()}`;
    const nextPkg: WorldCharacterPackage = {
      id: newId,
      title: `세계관 & 인물 세트 #${nextNum}`,
      era: '',
      environment: '',
      valuesAndEthos: '',
      goalAndRule: '',
      characters: [
        {
          name: `인물 ${nextNum}`,
          role: '주요 인물',
          ageGender: '',
          job: '',
          appearanceAndExpression: '',
          personality: '',
          tasteAndDesire: '',
        },
      ],
    };
    setWorldCharPackages((prev) => [...prev, nextPkg]);
    setExpandedPackageId(newId);
    setSelectedPackageId(newId);
    setIsWorldCharConfirmed(false);
  };

  const handleUpdateWorldPackage = (
    pkgId: string,
    field: keyof WorldCharacterPackage,
    value: string
  ) => {
    setWorldCharPackages((prev) =>
      prev.map((pkg) => (pkg.id === pkgId ? { ...pkg, [field]: value } : pkg))
    );
    setIsWorldCharConfirmed(false);
  };

  const handleApplyBulkWorldview = (pkgId: string) => {
    const raw = (bulkWorldText[pkgId] || '').trim();
    if (!raw) return;
    setWorldCharPackages((prev) =>
      prev.map((pkg) =>
        pkg.id === pkgId ? { ...pkg, ...parseBulkWorldviewText(raw, pkg) } : pkg
      )
    );
    setShowBulkWorldBox((prev) => ({ ...prev, [pkgId]: false }));
    setIsWorldCharConfirmed(false);
    setDriveNotice('세계관 일괄 붙여넣기가 반영되었습니다.');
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
        '🚫 서비스 이용 제한 안내'
      );
      return;
    }
    if (copyrightChoice !== 'YES') {
      openFriendlyPopup(
        '아직 직접 작성·변경·외부 원고 저작권 책임 확인을 체크하지 않으셨으니 체크 먼저 부탁드립니다',
        '🛡️ 저작권 책임 확인 필요'
      );
      return;
    }
    if (!novelContent.trim()) {
      openFriendlyPopup(
        `${currentChapter}장 본문이 비어 있습니다. 원고를 작성하거나 불러온 뒤 확정해 주세요.`,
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
    triggerFileDownload(`${titlePart}제${currentChapter}장.${ext}`, novelContent, novelExportFormat);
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
