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
      <div className="mx-auto max-w-6xl space-y-5">
        {/* 상단 헤더 */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div>
            <h1 className="text-xl font-bold text-white">엔스튜디오 (STUDIO-V1)</h1>
            <p className="text-xs text-slate-400">
              30장 목차 · 세계관/인물 · 1단계 원고 · 2단계 웹툰 · 3단계 숏폼 · 구글 드라이브 일괄 저장/오토세이브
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

        {/* 프로젝트키 바 */}
        <section className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/90 p-3">
          <span className="text-xs font-semibold text-slate-300">프로젝트키</span>
          <input
            type="text"
            value={projectKeyInput}
            onChange={(e) => setProjectKeyInput(e.target.value)}
            placeholder="예: DHA6-2C5D-GDT5"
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

        {/* 구글 드라이브 일괄 저장 / 일괄 불러오기 / 오토세이브 */}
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

        {/* 저작권 책임 확인 */}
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
                    '🚫 서비스 이용 제한 안내'
                  );
                }}
              />
              <span>아니오</span>
            </label>
          </div>
        </section>

        {/* 기본 작품 설정 + 30장 인덱스(목차) */}
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">작품 기본 설정 & 1~30장 인덱스(목차)</h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBulkOutlineBox((prev) => !prev)}
                className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                목차 일괄 붙여넣기
              </button>
              <select
                value={outlineExportFormat}
                onChange={(e) => setOutlineExportFormat(e.target.value as ExportFormat)}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
              >
                <option value="TXT">TXT</option>
                <option value="MD">MD</option>
              </select>
              <button
                type="button"
                onClick={handleDownloadOutline}
                className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                목차 다운로드
              </button>
              <button
                type="button"
                onClick={() => setShowOutlineList((prev) => !prev)}
                className="rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                {showOutlineList ? '목차 접기' : '목차 펼치기'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsOutlineConfirmed(true);
                  setDriveNotice('30장 인덱스(목차)가 확정되었습니다.');
                }}
                className={`rounded px-3 py-1 text-xs font-medium ${
                  isOutlineConfirmed
                    ? 'bg-emerald-700 text-white'
                    : 'bg-blue-600 text-white hover:bg-blue-500'
                }`}
              >
                {isOutlineConfirmed ? '✓ 인덱스 확정됨' : '인덱스 확정'}
              </button>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-slate-400">장르</label>
              <input
                type="text"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">주인공 설정</label>
              <input
                type="text"
                value={protagonist}
                onChange={(e) => setProtagonist(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-400">IF 변수 / 전개 의도</label>
              <input
                type="text"
                value={outlineIntent}
                onChange={(e) => setOutlineIntent(e.target.value)}
                placeholder="예: 중반 배신 반전 강화, 사이다 전개 위주"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          {showBulkOutlineBox && (
            <div className="space-y-2 rounded-lg border border-slate-700 bg-slate-950 p-3">
              <p className="text-xs text-slate-300">
                1~30장 목차를 한 줄에 한 장씩 붙여넣으세요 (예: `1장 | 부러진 넥타이핀 | 장례식장에서 시작되는 반격`).
              </p>
              <textarea
                value={bulkOutlineText}
                onChange={(e) => setBulkOutlineText(e.target.value)}
                rows={6}
                className="w-full rounded border border-slate-700 bg-slate-900 p-2 text-xs text-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowBulkOutlineBox(false)}
                  className="rounded bg-slate-800 px-3 py-1 text-xs text-slate-300"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={handleApplyBulkOutline}
                  className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white"
                >
                  목차 반영
                </button>
              </div>
            </div>
          )}

          {showOutlineList && (
            <div className="grid max-h-80 gap-2 overflow-y-auto pr-1 md:grid-cols-2">
              {outlineList.map((item) => (
                <div
                  key={item.chapter}
                  className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/80 p-2"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectChapter(item.chapter)}
                    className="shrink-0 rounded bg-slate-800 px-2 py-1 text-xs font-semibold text-blue-300 hover:bg-slate-700"
                  >
                    {item.chapter}장
                  </button>
                  <input
                    type="text"
                    value={item.title}
                    onChange={(e) =>
                      handleOutlineItemChange(item.chapter, 'title', e.target.value)
                    }
                    placeholder={`제${item.chapter}장 제목`}
                    className="w-36 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={item.summary}
                    onChange={(e) =>
                      handleOutlineItemChange(item.chapter, 'summary', e.target.value)
                    }
                    placeholder="핵심 줄거리 요약"
                    className="min-w-0 flex-1 rounded border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 세계관 & 캐릭터 설정 */}
        <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white">세계관 & 인물 설정</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleAddWorldPackage}
                className="rounded bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                + 세트 추가
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsWorldCharConfirmed(true);
                  setDriveNotice('세계관 & 인물 설정이 확정되었습니다.');
                }}
                className={`rounded px-3 py-1 text-xs font-medium ${
                  isWorldCharConfirmed
                    ? 'bg-emerald-700 text-white'
                    : 'bg-blue-600 text-white hover:bg-blue-500'
                }`}
              >
                {isWorldCharConfirmed ? '✓ 세계관 확정됨' : '세계관 확정'}
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {worldCharPackages.map((pkg) => {
              const isExpanded = expandedPackageId === pkg.id;
              const isSelected = selectedPackageId === pkg.id;
              return (
                <div
                  key={pkg.id}
                  className={`rounded-lg border p-3 ${
                    isSelected
                      ? 'border-blue-600/70 bg-slate-950'
                      : 'border-slate-800 bg-slate-950/60'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="selectedWorldPkg"
                        checked={isSelected}
                        onChange={() => setSelectedPackageId(pkg.id)}
                      />
                      <span className="text-xs font-bold text-white">{pkg.title}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setShowBulkWorldBox((prev) => ({
                            ...prev,
                            [pkg.id]: !prev[pkg.id],
                          }))
                        }
                        className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300"
                      >
                        일괄 입력
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedPackageId(isExpanded ? null : pkg.id)
                        }
                        className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300"
                      >
                        {isExpanded ? '접기' : '펼치기'}
                      </button>
                    </div>
                  </div>

                  {showBulkWorldBox[pkg.id] && (
                    <div className="mt-2 space-y-2 rounded border border-slate-700 bg-slate-900 p-2">
                      <textarea
                        value={bulkWorldText[pkg.id] || ''}
                        onChange={(e) =>
                          setBulkWorldText((prev) => ({
                            ...prev,
                            [pkg.id]: e.target.value,
                          }))
                        }
                        rows={4}
                        placeholder="시대: ... / 배경: ... / 가치관: ... / 규칙: ..."
                        className="w-full rounded border border-slate-700 bg-slate-950 p-2 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={() => handleApplyBulkWorldview(pkg.id)}
                        className="rounded bg-blue-600 px-2.5 py-1 text-xs text-white"
                      >
                        세계관 적용
                      </button>
                    </div>
                  )}

                  {isExpanded && (
                    <div className="mt-3 grid gap-2 md:grid-cols-2">
                      <input
                        type="text"
                        value={pkg.era}
                        onChange={(e) =>
                          handleUpdateWorldPackage(pkg.id, 'era', e.target.value)
                        }
                        placeholder="시대"
                        className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                      <input
                        type="text"
                        value={pkg.environment}
                        onChange={(e) =>
                          handleUpdateWorldPackage(pkg.id, 'environment', e.target.value)
                        }
                        placeholder="배경 / 환경"
                        className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                      <input
                        type="text"
                        value={pkg.valuesAndEthos}
                        onChange={(e) =>
                          handleUpdateWorldPackage(pkg.id, 'valuesAndEthos', e.target.value)
                        }
                        placeholder="가치관"
                        className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                      <input
                        type="text"
                        value={pkg.goalAndRule}
                        onChange={(e) =>
                          handleUpdateWorldPackage(pkg.id, 'goalAndRule', e.target.value)
                        }
                        placeholder="추구 / 규칙"
                        className="rounded border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* 단계별 스튜디오 (1단계 원고 / 2단계 웹툰 / 3단계 숏폼) */}
        {activeStage === 'NOVEL' && (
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
        )}

        {activeStage === 'STORYBOARD' && (
          <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white">
                2단계: 웹툰 스튜디오 (제{currentChapter}장 기준 · {storyboards.length}컷)
              </h2>
              <button
                type="button"
                onClick={() => {
                  const nextItems: StoryboardItem[] = Array.from({ length: 10 }, (_, idx) => ({
                    id: `cut-${currentChapter}-${idx + 1}`,
                    cutNumber: idx + 1,
                    sceneTitle: `제${currentChapter}장 ${idx + 1}컷`,
                    visualPrompt: novelContent.slice(idx * 80, idx * 80 + 80) || '',
                    dialogue: '',
                    cameraAngle: '미디엄 샷',
                  })) as unknown as StoryboardItem[];
                  setStoryboards(nextItems);
                  setDriveNotice(`제${currentChapter}장 기준 10컷 콘티 틀이 준비되었습니다.`);
                }}
                className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-500"
              >
                10컷 슬롯 생성
              </button>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              {storyboards.map((sb, i) => (
                <div
                  key={(sb as any).id || i}
                  className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs space-y-1.5"
                >
                  <div className="font-bold text-blue-300">
                    {(sb as any).sceneTitle || `컷 #${i + 1}`}
                  </div>
                  <p className="text-slate-300">{(sb as any).visualPrompt || '장면 설명 없음'}</p>
                </div>
              ))}
            </div>
          </section>
        )}

        {activeStage === 'VIDEO' && (
          <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
            <h2 className="text-sm font-bold text-white">
              3단계: 숏폼 스튜디오 (제{currentChapter}장 기준)
            </h2>
            <p className="text-xs text-slate-400">
              현재 선택된 씬 #{selectedSceneIdx + 1}의 숏폼 클립 데이터도 프로젝트키 일괄 저장 및 오토세이브에 함께 포함됩니다.
            </p>
          </section>
        )}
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
