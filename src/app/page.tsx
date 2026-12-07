'use client';

import React, { useState, useEffect, useRef } from 'react';
import { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';

const STORAGE_KEY = 'ONE_STOP_STUDIO_V1_STATE';
const TOTAL_CHAPTERS = 30;

type ActiveStage = 'NOVEL' | 'STORYBOARD' | 'VIDEO';
type ViewLayoutMode = 'SINGLE' | 'SPLIT_2' | 'SPLIT_3';
type Split2PairMode = 'NOVEL_STORYBOARD' | 'NOVEL_VIDEO' | 'STORYBOARD_VIDEO';
type ExportFormat = 'TXT' | 'MD';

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

const STAGE_MODE_GUIDES: Record<ActiveStage, Record<ModelTier, string>> = {
  NOVEL: {
    FLASH: '⚡ 빠른 템포와 사건 전개 · 3분 분량 초안을 속도감 있게 뽑을 때 추천',
    PRO: '🎯 자연스러운 맥락과 감정선 · 인물 반응과 장면 연결을 매끄럽게 다듬을 때 추천',
    ULTRA: '🎬 묵직한 긴장감과 서사 깊이 · 복선, 숨은 감정, 여운을 살릴 때 추천',
  },
  STORYBOARD: {
    FLASH: '⚡ 빠른 웹툰 컷 구성 · 컷 분할과 화면 흐름을 신속하게 잡을 때 추천',
    PRO: '🎯 장면 연결과 연출 균형 · 앵글 변화와 대사 호흡을 자연스럽게 맞출 때 추천',
    ULTRA: '🎬 극적인 구도와 분위기 연출 · 시선 끌림과 웹툰 컷의 밀도를 깊게 살릴 때 추천',
  },
  VIDEO: {
    FLASH: '⚡ 빠른 클립 생성 · 10초 단위 움직임을 신속하게 뽑아볼 때 추천',
    PRO: '🎯 매끄러운 동작 흐름 · 컷 간 연결감과 카메라 움직임을 안정적으로 맞출 때 추천',
    ULTRA: '🎬 몰입감 있는 모션 연출 · 긴장감과 시네마틱한 분위기를 강조할 때 추천',
  },
};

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
  const [isDriveSyncing, setIsDriveSyncing] = useState(false);
  const [driveNotice, setDriveNotice] = useState('');
  const [lastDriveSavedLabel, setLastDriveSavedLabel] = useState('');

  const [selectedTier, setSelectedTier] = useState<ModelTier>('FLASH');
  const [activeStage, setActiveStage] = useState<ActiveStage>('NOVEL');
  const [viewLayout, setViewLayout] = useState<ViewLayoutMode>('SINGLE');
  const [split2Pair, setSplit2Pair] = useState<Split2PairMode>('NOVEL_STORYBOARD');

  const [apiMode, setApiMode] = useState<'SERVICE_API' | 'BYOK'>('SERVICE_API');
  const [byokKey, setByokKey] = useState('');

  const [isOutlineLoading, setIsOutlineLoading] = useState(false);
  const [isTitleSuggestLoading, setIsTitleSuggestLoading] = useState(false);
  const [isPackageLoading, setIsPackageLoading] = useState(false);
  const [isNovelLoading, setIsNovelLoading] = useState(false);
  const [isSbLoading, setIsSbLoading] = useState(false);
  const [isVideoBatchRunning, setIsVideoBatchRunning] = useState(false);

  const [copiedNovel, setCopiedNovel] = useState(false);
  const [novelExportFormat, setNovelExportFormat] = useState<ExportFormat>('TXT');
  const [outlineExportFormat, setOutlineExportFormat] = useState<ExportFormat>('TXT');

  const [showBulkOutlineBox, setShowBulkOutlineBox] = useState(false);
  const [bulkOutlineText, setBulkOutlineText] = useState('');
  const [showBulkWorldBox, setShowBulkWorldBox] = useState<Record<string, boolean>>({});
  const [bulkWorldText, setBulkWorldText] = useState<Record<string, string>>({});

  const [copyrightChoice, setCopyrightChoice] = useState<'UNSELECTED' | 'YES' | 'NO'>('UNSELECTED');
  const [copyrightLogs, setCopyrightLogs] = useState<CopyrightConsentLog[]>([]);
  const [pendingExternalText, setPendingExternalText] = useState<string | null>(null);
  const [showCopyrightModal, setShowCopyrightModal] = useState(false);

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

  const skipNextAutoSaveRef = useRef(false);
  const lastAutoSaveFingerprintRef = useRef('');

  const applyProjectSnapshot = (
    parsed: any,
    overrideKey?: string,
    options?: { preserveCurrentChapter?: boolean }
  ) => {
    const src = parsed?.snapshot || parsed || {};
    const resolvedKey = overrideKey || src.projectKey12 || src.projectKey || projectKey12;
    if (resolvedKey) {
      setProjectKey12(resolvedKey);
      setProjectKeyInput(resolvedKey);
    }
    if (typeof src.driveConnected === 'boolean') setDriveConnected(src.driveConnected);
    if (src.selectedTier) setSelectedTier(src.selectedTier);
    if (src.activeStage) setActiveStage(src.activeStage);
    if (src.viewLayout) setViewLayout(src.viewLayout);
    if (src.split2Pair) setSplit2Pair(src.split2Pair);
    if (src.genre) setGenre(src.genre);
    if (src.protagonist) setProtagonist(src.protagonist);
    if (typeof src.ifVariable === 'string') setIfVariable(src.ifVariable);
    if (typeof src.outlineIntent === 'string') setOutlineIntent(src.outlineIntent);
    if (Array.isArray(src.outlineList)) setOutlineList(src.outlineList);
    if (typeof src.outlineVersion === 'number') setOutlineVersion(src.outlineVersion);
    if (typeof src.showOutlineList === 'boolean') setShowOutlineList(src.showOutlineList);
    if (typeof src.isOutlineConfirmed === 'boolean')
      setIsOutlineConfirmed(src.isOutlineConfirmed);
    if (Array.isArray(src.worldCharPackages)) setWorldCharPackages(src.worldCharPackages);
    if (typeof src.expandedPackageId === 'string' || src.expandedPackageId === null)
      setExpandedPackageId(src.expandedPackageId);
    if (typeof src.selectedPackageId === 'string' || src.selectedPackageId === null)
      setSelectedPackageId(src.selectedPackageId);
    if (typeof src.isWorldCharConfirmed === 'boolean')
      setIsWorldCharConfirmed(src.isWorldCharConfirmed);
    if (Array.isArray(src.seriesTitleCandidates))
      setSeriesTitleCandidates(src.seriesTitleCandidates);
    if (typeof src.selectedSeriesTitle === 'string')
      setSelectedSeriesTitle(src.selectedSeriesTitle);
    if (typeof src.customTitleInput === 'string') setCustomTitleInput(src.customTitleInput);
    if (typeof src.isCustomTitleMode === 'boolean')
      setIsCustomTitleMode(src.isCustomTitleMode);
    if (typeof src.isSeriesTitleConfirmed === 'boolean')
      setIsSeriesTitleConfirmed(src.isSeriesTitleConfirmed);

    const nextArchive =
      src.chapterArchive && typeof src.chapterArchive === 'object'
        ? src.chapterArchive
        : null;
    if (nextArchive) {
      setChapterArchive(nextArchive);
    }

    if (options?.preserveCurrentChapter) {
      const keptChapter = Math.max(1, Math.min(TOTAL_CHAPTERS, currentChapter || 1));
      setCurrentChapter(keptChapter);
      const archivedForKept = nextArchive?.[keptChapter];
      if (archivedForKept && typeof archivedForKept.content === 'string' && archivedForKept.content.trim()) {
        setNovelContent(archivedForKept.content);
        setChapterVersion(archivedForKept.version || 1);
      } else if (typeof src.novelContent === 'string' && src.currentChapter === keptChapter) {
        setNovelContent(src.novelContent);
        if (src.chapterVersion) setChapterVersion(src.chapterVersion);
      }
    } else {
      if (typeof src.currentChapter === 'number') setCurrentChapter(src.currentChapter);
      if (src.chapterVersion) setChapterVersion(src.chapterVersion);
      if (typeof src.novelContent === 'string') setNovelContent(src.novelContent);
    }

    if (src.copyrightChoice === 'YES' || src.copyrightChoice === 'NO') {
      setCopyrightChoice(src.copyrightChoice);
    }
    if (Array.isArray(src.copyrightLogs)) setCopyrightLogs(src.copyrightLogs);
    if (src.storyboards) setStoryboards(src.storyboards);
    if (typeof src.selectedSceneIdx === 'number') setSelectedSceneIdx(src.selectedSceneIdx);
    if (src.videoClipsByScene) setVideoClipsByScene(src.videoClipsByScene);
  };

 useEffect(() => {
    let isDriveConnectedFromUrl = false;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      isDriveConnectedFromUrl = params.get('drive') === 'connected';
    }

    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.projectKey12) {
          setProjectKey12(parsed.projectKey12);
          setProjectKeyInput(parsed.projectKey12);
        } else {
          const initialKey = generateProjectKey12();
          setProjectKey12(initialKey);
          setProjectKeyInput(initialKey);
        }
        applyProjectSnapshot(parsed);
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
      if (isDriveConnectedFromUrl) {
        setDriveConnected(true);
        try {
          const raw = localStorage.getItem(STORAGE_KEY);
          const current = raw ? JSON.parse(raw) : {};
          localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({ ...current, driveConnected: true })
          );
        } catch {}
        setDriveNotice(
          '구글 드라이브 계정이 연결되었습니다. 프로젝트 키 기준 전체 일괄 저장·오토세이브와 [불러오기]가 활성화됩니다.'
        );
        window.history.replaceState({}, '', window.location.pathname);
      }
      setIsHydrated(true);
    }
  }, []);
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

  const handleResetWorkspace = () => {
    if (!confirm('저장된 모든 작업 데이터를 초기화하시겠습니까?')) return;
    localStorage.removeItem(STORAGE_KEY);
    window.location.reload();
  };

  const handleOpenStudioFromHeader = (targetStage: ActiveStage) => {
    setActiveStage(targetStage);
    if (viewLayout === 'SINGLE') {
      setViewLayout('SINGLE');
    } else if (viewLayout === 'SPLIT_2') {
      if (targetStage === 'STORYBOARD' && split2Pair === 'NOVEL_VIDEO') {
        setSplit2Pair('NOVEL_STORYBOARD');
      } else if (targetStage === 'VIDEO' && split2Pair === 'NOVEL_STORYBOARD') {
        setSplit2Pair('NOVEL_VIDEO');
      } else if (targetStage === 'NOVEL' && split2Pair === 'STORYBOARD_VIDEO') {
        setSplit2Pair('NOVEL_STORYBOARD');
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

  const buildCurrentProjectPayload = (fileLabel: string, overrideKey?: string) => {
    const resolvedKey = (overrideKey || projectKey12 || projectKeyInput || '').trim().toUpperCase();
    return {
      projectKey: resolvedKey,
      projectKey12: resolvedKey,
      fileLabel,
      batchSave: true,
      savedAt: new Date().toISOString(),
      snapshot: {
        projectKey12: resolvedKey,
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
      },
    };
  };

  const handleLoadProjectKey = async () => {
    const cleaned = (projectKeyInput || projectKey12).trim().toUpperCase();
    if (!cleaned) return;
    setProjectKey12(cleaned);
    setProjectKeyInput(cleaned);
    setIsDriveSyncing(true);

    try {
      const res = await fetch(
        `/api/drive/load?key=${encodeURIComponent(cleaned)}&projectKey=${encodeURIComponent(cleaned)}`,
        {
          method: 'GET',
        }
      );
      const json = await res.json().catch(() => null);

      if (res.status === 401 || json?.needAuth) {
        setDriveConnected(false);
        openFriendlyPopup(
          `프로젝트 키 [${cleaned}]의 구글 드라이브 데이터를 불러오려면 먼저 구글 드라이브 인증이 필요합니다.`,
          selectedTier,
          undefined,
          '🔐 구글 드라이브 인증 필요',
          json?.authUrl || `/api/drive/auth?state=${encodeURIComponent(cleaned)}`
        );
        return;
      }

      const loadedSnapshot =
        json?.snapshot || json?.bundle?.snapshot || json?.data?.snapshot || json?.data;
      if (res.ok && json?.success && loadedSnapshot) {
        setDriveConnected(true);
        skipNextAutoSaveRef.current = true;
        applyProjectSnapshot(loadedSnapshot, cleaned, { preserveCurrentChapter: true });
        lastAutoSaveFingerprintRef.current = JSON.stringify(loadedSnapshot);
        const nowTime = new Date().toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastDriveSavedLabel(`일괄 불러옴 (${cleaned} · 현재 ${currentChapter}장 유지 · ${nowTime})`);
        setDriveNotice(
          `구글 드라이브에서 프로젝트 키 [${cleaned}] 전체 데이터를 일괄 불러왔습니다. (현재 제${currentChapter}장 유지)`
        );
        return;
      }

      setDriveNotice(
        json?.message ||
          `프로젝트 키 [${cleaned}]가 활성화되었습니다. 구글 드라이브에 저장된 항목이 있으면 연동 후 불러옵니다.`
      );
    } catch {
      setDriveNotice(
        `프로젝트 키 [${cleaned}]가 활성화되었습니다. 드라이브 API 라우트(/api/drive/load) 연결 시 자동 조회됩니다.`
      );
    } finally {
      setIsDriveSyncing(false);
    }
  };

  const handleSaveToGoogleDrive = async (
    fileLabel: string,
    options?: { silentAutoSave?: boolean }
  ) => {
    const keyToUse = (projectKey12 || projectKeyInput.trim() || generateProjectKey12()).toUpperCase();
    if (!projectKey12) {
      setProjectKey12(keyToUse);
      setProjectKeyInput(keyToUse);
    }

    const payload = buildCurrentProjectPayload(fileLabel, keyToUse);
    setIsDriveSyncing(true);
    try {
      const res = await fetch('/api/drive/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      const nowTime = new Date().toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      if (res.status === 401 || json?.needAuth) {
        setDriveConnected(false);
        if (!options?.silentAutoSave) {
          openFriendlyPopup(
            `[${fileLabel}]을(를) 내 구글 드라이브에 일괄 저장하려면 구글 계정 연동이 필요합니다. 지금 구글 드라이브 인증을 진행하시겠습니까?`,
            selectedTier,
            undefined,
            '☁️ 구글 드라이브 연결 안내',
            json?.authUrl || `/api/drive/auth?state=${encodeURIComponent(keyToUse)}`
          );
        }
        return;
      }

      if (res.ok && json?.success) {
        setDriveConnected(true);
        lastAutoSaveFingerprintRef.current = JSON.stringify(payload.snapshot);
        setLastDriveSavedLabel(`${fileLabel} · ${keyToUse} (${nowTime})`);
        if (!options?.silentAutoSave) {
          setDriveNotice(
            `[${fileLabel}] 포함 프로젝트 전체 데이터가 키 [${keyToUse}]로 내 구글 드라이브에 일괄 저장되었습니다. (${nowTime})`
          );
        }
        return;
      }

      setLastDriveSavedLabel(`${fileLabel} (대기 기록 ${nowTime})`);
      if (!options?.silentAutoSave) {
        setDriveNotice(
          json?.error ||
            `[${fileLabel}] 저장 요청이 아직 드라이브 서버에 완료되지 않았습니다. 프로젝트 키 [${keyToUse}] 기록만 남겼으며 [다운로드]로도 보관할 수 있습니다. (${nowTime})`
        );
      }
    } catch {
      const nowTime = new Date().toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLastDriveSavedLabel(`${fileLabel} (미연동 기록 ${nowTime})`);
      if (!options?.silentAutoSave) {
        setDriveNotice(
          `[${fileLabel}] 항목은 아직 실제 구글 드라이브 파일로 업로드되지 않았습니다(/api/drive/save 연결 전). 프로젝트 키 [${keyToUse}]에 기록만 남겼으며, 실제 파일 보관은 [다운로드] 버튼을 이용해 주세요. (${nowTime})`
        );
      }
    } finally {
      setIsDriveSyncing(false);
    }
  };

  useEffect(() => {
    if (!isHydrated || !driveConnected || !projectKey12) return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }

    const currentSnapshot = buildCurrentProjectPayload('구글 드라이브 자동 일괄 저장').snapshot;
    const fingerprint = JSON.stringify(currentSnapshot);
    if (fingerprint === lastAutoSaveFingerprintRef.current) return;

    const timer = setTimeout(() => {
      handleSaveToGoogleDrive('구글 드라이브 자동 일괄 저장', { silentAutoSave: true });
    }, 1200);

    return () => clearTimeout(timer);
  }, [
    isHydrated,
    driveConnected,
    projectKey12,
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

  const handleApplyBulkOutline = () => {
    if (!bulkOutlineText.trim()) return;
    const merged = parseBulkOutlineText(bulkOutlineText, outlineList, TOTAL_CHAPTERS);
    setOutlineList(merged);
    setOutlineVersion((prev) => prev + 1);
    setShowOutlineList(true);
    setIsOutlineConfirmed(false);
    setIsWorldCharConfirmed(false);
    setShowBulkOutlineBox(false);
    setDriveNotice('30장 인덱스(목차) 일괄 붙여넣기 내용이 1~30장에 반영되었습니다.');
  };

  const handleApplyBulkWorldview = (pkgId: string) => {
    const raw = (bulkWorldText[pkgId] || '').trim();
    if (!raw) return;

    setWorldCharPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.id !== pkgId) return pkg;
        const patch = parseBulkWorldviewText(raw, pkg);
        return { ...pkg, ...patch };
      })
    );
    setIsWorldCharConfirmed(false);
    setShowBulkWorldBox((prev) => ({ ...prev, [pkgId]: false }));
    setDriveNotice('세계관 일괄 붙여넣기 내용이 해당 세트 필드에 반영되었습니다.');
  };

  const recordCopyrightAgreement = (sourceLabel: string, textSample: string) => {
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const entry: CopyrightConsentLog = {
      agreed: true,
      agreedAt: nowStr,
      sourceLabel,
      charCount: textSample.length,
    };
    setCopyrightLogs((prev) => [entry, ...prev].slice(0, 20));
    setCopyrightChoice('YES');
  };

  const handleSelectNoCopyright = () => {
    setCopyrightChoice('NO');
    setPendingExternalText(null);
    setShowCopyrightModal(false);
    openFriendlyPopup(
      "직접 작성·변경·외부 원고 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다",
      selectedTier,
      undefined,
      '🚫 서비스 이용 제한 안내'
    );
  };

  const handleExternalTextFileClickOrChange = (
    e: React.MouseEvent<HTMLElement> | React.ChangeEvent<HTMLInputElement>
  ) => {
    if (copyrightChoice === 'NO') {
      e.preventDefault();
      e.stopPropagation();
      openFriendlyPopup(
        "직접 작성·변경·외부 원고 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다",
        selectedTier,
        undefined,
        '🚫 서비스 이용 제한 안내'
      );
      return;
    }

    if (copyrightChoice !== 'YES') {
      e.preventDefault();
      e.stopPropagation();
      openFriendlyPopup(
        '아직 직접 작성·변경·외부 원고 저작권 책임 확인을 체크하지 않으셨으니 체크 먼저 부탁드립니다',
        selectedTier,
        undefined,
        '🛡️ 저작권 책임 확인 필요'
      );
      return;
    }

    if ('target' in e && e.target instanceof HTMLInputElement && e.target.files?.[0]) {
      const file = e.target.files[0];
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        setNovelContent(text);
        saveChapterToArchive(currentChapter, text, chapterVersion, false);
        recordCopyrightAgreement('외부 TXT 파일 불러오기', text);
      };
      reader.readAsText(file, 'utf-8');
      e.target.value = '';
    }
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
        `${currentChapter}장 본문이 비어 있습니다. 내용을 작성하거나 붙여넣은 뒤 확정해 주세요.`,
        selectedTier,
        undefined,
        '✍️ 본문 확인 안내'
      );
      return;
    }

    saveChapterToArchive(currentChapter, novelContent, chapterVersion, true);
    setDriveNotice(
      `[제${currentChapter}장] 원고가 확정되었습니다. 다음 장 생성 시 제${currentChapter}장 확정 본문이 이어쓰기 기준으로 반영됩니다.`
    );
  };

  const handleConfirmCopyrightModal = (answer: 'YES' | 'NO') => {
    if (answer === 'NO') {
      handleSelectNoCopyright();
      return;
    }

    const appliedText = pendingExternalText ?? novelContent;
    recordCopyrightAgreement(
      pendingExternalText ? '외부 텍스트 파일 불러오기' : '직접 작성·수정 원고 확인',
      appliedText
    );
    if (pendingExternalText !== null) {
      setNovelContent(pendingExternalText);
      saveChapterToArchive(currentChapter, pendingExternalText, chapterVersion, false);
    }
    setPendingExternalText(null);
    setShowCopyrightModal(false);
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
    versionNum: number,
    markConfirmed?: boolean
  ) => {
    if (!contentText.trim() && markConfirmed !== false) return;
    setChapterArchive((prev) => {
      const existing = prev[chapterNum];
      const nextConfirmed =
        typeof markConfirmed === 'boolean' ? markConfirmed : Boolean(existing?.confirmed);
      return {
        ...prev,
        [chapterNum]: {
          content: contentText,
          version: versionNum,
          updatedAt: new Date().toLocaleTimeString('ko-KR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          confirmed: nextConfirmed,
          confirmedAt: markConfirmed
            ? new Date().toLocaleTimeString('ko-KR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })
            : existing?.confirmedAt,
        },
      };
    });
  };

  const handleSwitchChapter = (targetChapterNum: number) => {
    const clamped = Math.max(1, Math.min(TOTAL_CHAPTERS, targetChapterNum));

    let nextArchive = { ...chapterArchive };
    if (novelContent.trim()) {
      const prevEntry = nextArchive[currentChapter];
      nextArchive[currentChapter] = {
        content: novelContent,
        version: chapterVersion,
        updatedAt: new Date().toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        confirmed: Boolean(prevEntry?.confirmed),
        confirmedAt: prevEntry?.confirmedAt,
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

  const handleUpdateOutlineItem = (
    chapterNum: number,
    field: 'title' | 'summary',
    value: string
  ) => {
    setOutlineList((prev) =>
      prev.map((item) =>
        item.chapter === chapterNum ? { ...item, [field]: value } : item
      )
    );
    setIsOutlineConfirmed(false);
  };

  const handleUpdatePackageField = (
    pkgId: string,
    field: 'title' | 'era' | 'environment' | 'valuesAndEthos' | 'goalAndRule',
    value: string
  ) => {
    setWorldCharPackages((prev) =>
      prev.map((pkg) => (pkg.id === pkgId ? { ...pkg, [field]: value } : pkg))
    );
    setIsWorldCharConfirmed(false);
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

  const handleGenerateWorldCharPackages = async (
    outlinesSnapshot: ChapterOutlineItem[] = outlineList,
    overrideTier?: ModelTier
  ) => {
    const fallbackChars = extractCharactersFromContext({
      protagonistSetting: protagonist,
      genre,
      outlines: outlinesSnapshot,
      archive: chapterArchive,
      currentNovel: novelContent,
    });

    const tierToUse = overrideTier || selectedTier;
    setIsPackageLoading(true);
    try {
      const data = await requestApi(
        'WORLD_CHAR_PACKAGES',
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

      const pkgs: WorldCharacterPackage[] = Array.isArray(data?.packages)
        ? data.packages.slice(0, 4).map((pkg: any, idx: number) => ({
            id: String(pkg?.id || `pkg-${idx + 1}`),
            title: String(pkg?.title || `통합 세트 #${idx + 1}`),
            era: String(pkg?.era || '현대·전환기'),
            environment: String(pkg?.environment || '핵심 사건 무대'),
            valuesAndEthos: String(pkg?.valuesAndEthos || '힘과 이해관계의 대립'),
            goalAndRule: String(pkg?.goalAndRule || '서사 일관성 유지'),
            characters:
              Array.isArray(pkg?.characters) && pkg.characters.length > 0
                ? pkg.characters
                : fallbackChars,
          }))
        : [];

      if (pkgs.length > 0) {
        setWorldCharPackages(pkgs);
        const firstId = pkgs[0].id;
        setSelectedPackageId((prev) => prev || firstId);
        setExpandedPackageId(firstId);
      }
      setIsWorldCharConfirmed(false);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateWorldCharPackages(outlinesSnapshot, nextTier)
      );
    } finally {
      setIsPackageLoading(false);
    }
  };

  const handleConfirmWorldCharPackage = () => {
    if (!selectedPackageId) {
      openFriendlyPopup(
        '세계관 & 캐릭터 시트 통합 후보 중 하나를 선택한 뒤 확정해 주세요.',
        selectedTier,
        undefined,
        '🎭 세계관·캐릭터 선택 안내'
      );
      return;
    }
    setIsWorldCharConfirmed(true);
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
        throw new Error('30장 인덱스 데이터가 비어 있습니다.');
      }

      setOutlineList(normalized);
      setOutlineVersion((prev) => prev + 1);
      setShowOutlineList(true);
      setIsOutlineConfirmed(false);
      setIsWorldCharConfirmed(false);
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
    if (worldCharPackages.length === 0) {
      await handleGenerateWorldCharPackages(outlineList);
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

  const handleGenerateNovel = async (
    mode: 'NEW_FIRST' | 'BRANCH' | 'NEXT_CHAPTER' = 'BRANCH',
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
      let nextVer = chapterVersion + 1;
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
          chapterArchive[currentChapter]?.content?.trim() || novelContent.trim() || '';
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

      const activePkg =
        worldCharPackages.find((p) => p.id === selectedPackageId) || null;

      const worldviewContext = activePkg
        ? `${activePkg.title} | 시대: ${activePkg.era} | 배경: ${activePkg.environment} | 가치관: ${activePkg.valuesAndEthos} | 추구·규칙: ${activePkg.goalAndRule}`
        : '';

      const characterContext = activePkg
        ? activePkg.characters
            .map(
              (ch) =>
                `${ch.name}(${ch.role}, ${ch.ageGender}, ${ch.job}) - 외형/표정: ${ch.appearanceAndExpression}, 성격: ${ch.personality}, 취향/욕망: ${ch.tasteAndDesire}`
            )
            .join('\n')
        : '';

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
          worldviewContext,
          characterContext,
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
      saveChapterToArchive(targetChapter, fullText, nextVer, false);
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
        '🎨 웹툰 스튜디오 안내'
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
          data?.diagnosticReason || '웹툰 컷 생성 모델 호출 한도로 잠시 대기 중이에요.',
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
        '먼저 2단계 웹툰 스튜디오에서 컷을 생성해 주세요.',
        selectedTier,
        undefined,
        '🎞️ 숏폼영상 스튜디오 안내'
      );
      return;
    }

    const currentScene = storyboards[selectedSceneIdx];
    const sceneNum = currentScene.sceneNumber;

    setIsVideoBatchRunning(true);

    const initialQueue: VideoClipUnit[] = Array.from({ length: 6 }, (_, i) => ({
      clipIndex: i + 1,
      durationSec: 10,
      motionPrompt: `[웹툰 컷 #${sceneNum} - 클립 #${i + 1}] (${i * 10}s~${(i + 1) * 10}s) ${currentScene.cameraAngle} | ${currentScene.visualPrompt}`,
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
        ? `# ${selectedSeriesTitle || 'N스튜디오'} · 제${currentChapter}장\n\n- 장르: ${genre}\n- 원포인트 시나리오 변경: ${ifVariable}\n\n---\n\n${novelContent}`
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
        ? `### 제${item.chapter}장 · ${item.title}\n${item.summary}`
        : `[제${item.chapter}장] ${item.title} - ${item.summary}`
    );
    const header =
      outlineExportFormat === 'MD'
        ? `# N스튜디오 30장 인덱스(목차)${titlePrefix}\n\n- 장르: ${genre}\n- 주인공: ${protagonist}\n- 원포인트 시나리오 변경: ${ifVariable}\n\n`
        : `N스튜디오 30장 인덱스(목차)${titlePrefix}\n장르: ${genre}\n주인공: ${protagonist}\n원포인트 시나리오 변경: ${ifVariable}\n\n`;
    triggerFileDownload(
      `nstudio_30장_인덱스.${ext}`,
      header + lines.join('\n\n'),
      outlineExportFormat
    );
  };

  const currentOutline =
    outlineList.find((item) => item.chapter === currentChapter) || null;
  const activePackage =
    worldCharPackages.find((p) => p.id === selectedPackageId) || null;
  const currentSceneNumber = storyboards[selectedSceneIdx]?.sceneNumber || 1;
  const currentClips = videoClipsByScene[currentSceneNumber] || [];
  const displayBookTitle = (selectedSeriesTitle || HOOK_FALLBACK_TITLES[0]).trim();
  const isCurrentChapterConfirmed = Boolean(chapterArchive[currentChapter]?.confirmed);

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
      ? 'grid-cols-1 max-w-6xl mx-auto w-full'
      : viewLayout === 'SPLIT_2'
      ? 'grid-cols-1 lg:grid-cols-2'
      : 'grid-cols-1 lg:grid-cols-12';

  const getSectionSpanClass = (stage: ActiveStage): string => {
    if (viewLayout === 'SINGLE' || viewLayout === 'SPLIT_2') return 'col-span-1';
    if (stage === 'NOVEL') return 'lg:col-span-6';
    if (stage === 'STORYBOARD') return 'lg:col-span-3';
    return 'lg:col-span-3';
  };

  if (!isHydrated) {
    return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">스튜디오 상태 복원 중...</div>;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-[#121824] px-4 sm:px-6 py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center space-x-3 flex-wrap gap-y-2">
            <img
              src="/nstudio_logo2.jpg"
              alt="N스튜디오"
              className="h-11 w-auto max-w-[320px] object-contain rounded-lg"
            />
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3 text-xs flex-wrap gap-y-2">
            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded px-2 py-1">
              <span className="text-[11px] text-amber-300 font-semibold">프로젝트 키:</span>
              <input
                value={projectKeyInput}
                onChange={(e) => setProjectKeyInput(e.target.value)}
                className="bg-transparent text-xs text-white w-28 font-mono focus:outline-none"
                placeholder="프로젝트 키 입력"
              />
              <button
                onClick={handleLoadProjectKey}
                disabled={isDriveSyncing}
                className="text-[11px] bg-amber-700 hover:bg-amber-600 text-white px-2 py-0.5 rounded font-semibold disabled:opacity-40"
              >
                {isDriveSyncing ? '조회 중...' : '불러오기'}
              </button>
              <button
                onClick={() => copyToClipboard(projectKey12)}
                className="text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded"
              >
                복사
              </button>
            </div>

            <a
              href={`/api/drive/auth?state=${encodeURIComponent(projectKey12)}`}
              className={`text-xs px-2.5 py-1.5 rounded border font-semibold transition ${
                driveConnected
                  ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700'
                  : 'bg-indigo-950/70 hover:bg-indigo-900 text-indigo-200 border-indigo-700'
              }`}
            >
              {driveConnected ? '✓ 구글 드라이브 연결됨' : '구글 드라이브 연결'}
            </a>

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
                { id: 'NOVEL', label: '1단계 · 웹소설(텍스트)' },
                { id: 'STORYBOARD', label: '2단계 · 웹툰' },
                { id: 'VIDEO', label: '3단계 · 숏폼영상' },
              ] as { id: ActiveStage; label: string }[]
            ).map((tab) => {
              const active = activeStage === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => handleOpenStudioFromHeader(tab.id)}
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
                <option value="NOVEL_STORYBOARD">웹소설 + 웹툰</option>
                <option value="NOVEL_VIDEO">웹소설 + 숏폼영상</option>
                <option value="STORYBOARD_VIDEO">웹툰 + 숏폼영상</option>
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

        <div className="bg-slate-950/90 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-300 flex items-center justify-between gap-2 flex-wrap">
          <span>{STAGE_MODE_GUIDES[activeStage][selectedTier]}</span>
          <div className="flex items-center gap-3 text-[11px] text-slate-400">
            {lastDriveSavedLabel && (
              <span className="text-indigo-300">드라이브 상태: {lastDriveSavedLabel}</span>
            )}
            <span>
              {viewLayout === 'SINGLE'
                ? '집중·모바일 보기'
                : viewLayout === 'SPLIT_2'
                ? '2분할 보기'
                : '3분할 보기'}
            </span>
          </div>
        </div>
      </header>

      <main className={`flex-1 grid ${gridColsClass} gap-4 p-3 sm:p-4`}>
        {isStageVisible('NOVEL') && (
          <section
            onClick={() => setActiveStage('NOVEL')}
            className={`${getSectionSpanClass('NOVEL')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3 flex-wrap">
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                <div className="relative shrink-0 w-24 h-32 rounded-r-lg rounded-l-[4px] bg-gradient-to-br from-[#2b1d14] via-[#1b120d] to-[#0f0a07] border border-amber-500/50 shadow-[4px_6px_14px_rgba(0,0,0,0.75)] p-2.5 flex flex-col justify-between overflow-hidden">
                  <div className="absolute inset-y-0 left-0 w-2.5 bg-gradient-to-r from-amber-300/35 via-amber-500/20 to-black/60 border-r border-amber-400/30" />
                  <div className="ml-2 h-full border border-amber-400/45 rounded-[3px] p-1.5 flex flex-col justify-between">
                    <div className="text-[8px] tracking-widest uppercase text-amber-300/80 font-semibold truncate">
                      {genre}
                    </div>
                    <div className="text-[11px] font-serif font-extrabold text-amber-100 leading-tight line-clamp-3 drop-shadow">
                      {displayBookTitle}
                    </div>
                    <div className="flex items-center justify-between text-[8px] text-amber-300/75 border-t border-amber-400/25 pt-1">
                      <span>HARDCOVER</span>
                      <span>{TOTAL_CHAPTERS}장</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-bold text-emerald-400 text-sm sm:text-base">
                      1단계: 웹소설 텍스트 스튜디오 ({currentChapter}장 / 총 {TOTAL_CHAPTERS}장)
                    </h2>
                    {isSeriesTitleConfirmed && (
                      <span className="text-[10px] bg-amber-950/80 text-amber-300 border border-amber-600/60 px-2 py-0.5 rounded">
                        ✓ 제목 확정: 《{displayBookTitle}》
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    ① 30장 인덱스(목차) 확정 → ② 세계관·캐릭터 통합 세트 확정 → ③ 제목 확정 및 회차별 본문 완성
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenStudioFromHeader('STORYBOARD');
                  }}
                  className={`h-32 w-28 sm:w-32 px-3 rounded-xl text-xs font-bold border flex flex-col items-center justify-center text-center gap-1.5 shadow-lg transition ${
                    activeStage === 'STORYBOARD'
                      ? 'bg-blue-600 text-white border-blue-300'
                      : 'bg-slate-950 hover:bg-slate-900 text-blue-300 border-blue-700/70'
                  }`}
                >
                  <span className="text-[11px] opacity-80">2단계</span>
                  <span className="text-sm font-extrabold leading-snug">웹툰<br />스튜디오</span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenStudioFromHeader('VIDEO');
                  }}
                  className={`h-32 w-28 sm:w-32 px-3 rounded-xl text-xs font-bold border flex flex-col items-center justify-center text-center gap-1.5 shadow-lg transition ${
                    activeStage === 'VIDEO'
                      ? 'bg-purple-600 text-white border-purple-300'
                      : 'bg-slate-950 hover:bg-slate-900 text-purple-300 border-purple-700/70'
                  }`}
                >
                  <span className="text-[11px] opacity-80">3단계</span>
                  <span className="text-sm font-extrabold leading-snug">숏폼영상<br />스튜디오</span>
                </button>
              </div>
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
                      제{num}장 {chapterArchive[num]?.confirmed ? '(확정)' : chapterArchive[num]?.content?.trim() ? '(작성됨)' : ''}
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

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="block text-slate-400">장르 설정</label>
                <input
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-slate-400">주인공 마스터 외형/설정</label>
                <input
                  value={protagonist}
                  onChange={(e) => setProtagonist(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
              <div
                onClick={(e) => e.stopPropagation()}
                className="lg:col-span-6 border rounded-lg p-3 space-y-2.5 text-xs bg-slate-950 border-indigo-800/70"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-indigo-300">
                      🎭 세계관 & 캐릭터 시트 (통합 세트)
                    </span>
                    {isWorldCharConfirmed && (
                      <span className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                        ✓ 세트 확정됨
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleGenerateWorldCharPackages(outlineList);
                      }}
                      disabled={isPackageLoading}
                      className="px-2.5 py-1 rounded bg-indigo-700 hover:bg-indigo-600 text-white text-[11px] font-semibold transition disabled:opacity-40"
                    >
                      {isPackageLoading ? '추천 중...' : '세트 추천'}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfirmWorldCharPackage();
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                        isWorldCharConfirmed
                          ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {isWorldCharConfirmed ? '✓ 확정 완료' : '세트 확정'}
                    </button>
                  </div>
                </div>

                {isPackageLoading ? (
                  <div className="py-8 text-center space-y-1.5">
                    <div className="text-xl animate-bounce">🎭</div>
                    <div className="text-[11px] text-indigo-300">
                      인덱스와 회차 인물 기준 세계관·캐릭터 통합 후보를 구성하는 중입니다...
                    </div>
                  </div>
                ) : worldCharPackages.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-slate-400">
                    [세트 추천] 버튼을 누르거나 목차·회차 원고를 입력하면 주인공 및 등장인물 시트가 구성됩니다.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="text-[11px] text-slate-400">
                      후보 제목을 클릭해 펼치거나 직접 수정·일괄 붙여넣기한 뒤 [세트 확정]을 눌러 주세요.
                    </div>
                    {worldCharPackages.slice(0, 4).map((pkg, idx) => {
                      const isExpanded = expandedPackageId === pkg.id;
                      const isSelected = selectedPackageId === pkg.id;
                      const isBulkOpen = Boolean(showBulkWorldBox[pkg.id]);
                      const charsToShow =
                        pkg.characters && pkg.characters.length > 0
                          ? pkg.characters
                          : extractCharactersFromContext({
                              protagonistSetting: protagonist,
                              genre,
                              outlines: outlineList,
                              archive: chapterArchive,
                              currentNovel: novelContent,
                            });

                      return (
                        <div
                          key={pkg.id || idx}
                          className={`rounded-lg border transition ${
                            isSelected
                              ? 'border-indigo-400 bg-indigo-950/25'
                              : 'border-slate-800 bg-slate-900/70'
                          }`}
                        >
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedPackageId(isExpanded ? null : pkg.id);
                              setSelectedPackageId(pkg.id);
                              setIsWorldCharConfirmed(false);
                            }}
                            className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs font-bold text-slate-100 hover:text-indigo-300"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="text-indigo-300 shrink-0">{idx + 1}.</span>
                              <span className="truncate">{pkg.title}</span>
                              {isSelected && (
                                <span className="text-[10px] bg-indigo-800/80 text-indigo-200 px-1.5 py-0.5 rounded shrink-0">
                                  선택됨
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {isExpanded ? '▲ 접기' : '▼ 보기'}
                            </span>
                          </button>

                          {isExpanded && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="px-3 pb-3 pt-2 border-t border-slate-800/80 space-y-2.5 text-[11px] text-slate-300 leading-relaxed"
                            >
                              <div className="bg-slate-950/90 border border-slate-800 rounded p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-bold text-cyan-300 text-[11px]">
                                    🌍 세계관 설정 (직접 수정 · 일괄 붙여넣기 가능)
                                  </span>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShowBulkWorldBox((prev) => ({
                                        ...prev,
                                        [pkg.id]: !prev[pkg.id],
                                      }));
                                    }}
                                    className="px-2 py-0.5 rounded bg-cyan-900/70 hover:bg-cyan-800 text-cyan-200 text-[10px] font-semibold"
                                  >
                                    {isBulkOpen ? '일괄 입력 닫기' : '세계관 일괄 붙여넣기'}
                                  </button>
                                </div>

                                {isBulkOpen && (
                                  <div className="bg-slate-900 border border-cyan-800/60 rounded p-2 space-y-1.5">
                                    <textarea
                                      value={bulkWorldText[pkg.id] || ''}
                                      onChange={(e) =>
                                        setBulkWorldText((prev) => ({
                                          ...prev,
                                          [pkg.id]: e.target.value,
                                        }))
                                      }
                                      rows={4}
                                      placeholder={`시대: 혼돈과 각성이 교차하는 전환기\n배경/환경: 폐쇄된 문파와 도심의 어두운 이면\n가치관: 힘과 정보의 독점이 계급을 가르는 세계\n추구/규칙: 금기를 깨는 순간 대가를 치름`}
                                      className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                                    />
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleApplyBulkWorldview(pkg.id);
                                      }}
                                      className="w-full py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold"
                                    >
                                      세계관 한 번에 반영
                                    </button>
                                  </div>
                                )}

                                <input
                                  value={pkg.title}
                                  onChange={(e) =>
                                    handleUpdatePackageField(pkg.id, 'title', e.target.value)
                                  }
                                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-100 font-semibold"
                                />
                                <div>
                                  <span className="text-slate-400 font-semibold">시대:</span>{' '}
                                  <input
                                    value={pkg.era}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'era', e.target.value)
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">배경/환경:</span>{' '}
                                  <input
                                    value={pkg.environment}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'environment', e.target.value)
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">가치관:</span>{' '}
                                  <input
                                    value={pkg.valuesAndEthos}
                                    onChange={(e) =>
                                      handleUpdatePackageField(
                                        pkg.id,
                                        'valuesAndEthos',
                                        e.target.value
                                      )
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">추구/규칙:</span>{' '}
                                  <input
                                    value={pkg.goalAndRule}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'goalAndRule', e.target.value)
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="font-bold text-amber-300 text-[11px]">
                                  👤 등장인물 캐릭터 시트
                                </div>
                                {charsToShow.map((ch, cIdx) => (
                                  <div
                                    key={`${ch.name}-${cIdx}`}
                                    className="bg-slate-950/90 border border-slate-800 rounded p-2 space-y-0.5"
                                  >
                                    <div className="font-bold text-amber-200">
                                      {ch.name} · {ch.role}{' '}
                                      <span className="font-normal text-slate-400">
                                        ({ch.ageGender} · {ch.job})
                                      </span>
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
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {activePackage && isWorldCharConfirmed && (
                  <div className="bg-emerald-950/25 border border-emerald-700/50 rounded px-2.5 py-1.5 text-[11px] text-emerald-200">
                    확정 세트: <strong>{activePackage.title}</strong> ({activePackage.characters.length}명 인물 반영)
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 bg-slate-950 border border-cyan-900/60 rounded-lg p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-semibold text-cyan-300">
                    🗺️ 1~30장 인덱스(목차) {outlineVersion > 0 ? `(안 #${outlineVersion})` : ''}
                    {isOutlineConfirmed && (
                      <span className="ml-2 text-[11px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                        ✓ 인덱스 확정됨
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowBulkOutlineBox((prev) => !prev);
                      }}
                      className="text-[11px] bg-cyan-900/70 hover:bg-cyan-800 text-cyan-200 px-2 py-0.5 rounded font-semibold"
                    >
                      {showBulkOutlineBox ? '일괄 입력 닫기' : '30장 일괄 붙여넣기'}
                    </button>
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
                          인덱스 다운로드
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

                {showBulkOutlineBox && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="bg-slate-900 border border-cyan-700/70 rounded p-2.5 space-y-2"
                  >
                    <div className="text-[11px] text-cyan-200 font-semibold">
                      30개 목차 제목·설명 멘트 일괄 붙여넣기 (줄바꿈 또는 `1장 | 제목 | 설명` 형식)
                    </div>
                    <textarea
                      value={bulkOutlineText}
                      onChange={(e) => setBulkOutlineText(e.target.value)}
                      rows={5}
                      placeholder={`1장 | 회귀의 밤 | 죽음 직전 과거로 돌아온 주인공의 첫 결단\n2장 | 금단의 비급 | 사부의 방에서 숨겨진 비급을 발견하다\n3장 | 배신자의 그림자 | 믿었던 동료의 칼끝이 향한다`}
                      className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                    />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleApplyBulkOutline();
                      }}
                      className="w-full py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold"
                    >
                      1~30장 인덱스에 한 번에 반영
                    </button>
                  </div>
                )}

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
                    {isOutlineLoading ? '30장 인덱스 생성 중...' : '1~30장 인덱스(목차) 생성'}
                  </button>
                )}

                {isOutlineLoading && (
                  <div className="bg-slate-900/90 border border-cyan-900/50 rounded p-3 text-center space-y-1">
                    <div className="text-lg animate-bounce">🧭</div>
                    <div className="text-cyan-300 font-medium">
                      전체 30장의 극적인 스토리 인덱스(목차)를 생성하는 중입니다...
                    </div>
                  </div>
                )}

                {outlineList.length > 0 && (
                  <div className="flex gap-2">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleGenerateOutline(true);
                      }}
                      disabled={isOutlineLoading || isNovelLoading}
                      className="flex-1 bg-indigo-700 hover:bg-indigo-600 text-white font-semibold py-2 px-3 rounded transition disabled:opacity-40"
                    >
                      {isOutlineLoading ? '30장 인덱스 생성 중...' : '다른 흐름으로 변경생성'}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfirmOutline();
                      }}
                      disabled={isOutlineLoading || isPackageLoading}
                      className={`flex-1 py-2 px-3 rounded font-semibold transition disabled:opacity-40 ${
                        isOutlineConfirmed
                          ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {isOutlineConfirmed ? '✓ 인덱스 확정 완료' : '이 인덱스로 확정'}
                    </button>
                  </div>
                )}

                {outlineList.length > 0 && showOutlineList && (
                  <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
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
                          className={`p-2 rounded border text-[11px] leading-snug cursor-pointer transition space-y-1 ${
                            isCurrent
                              ? 'bg-cyan-950/60 border-cyan-500 text-slate-100'
                              : 'bg-slate-900/80 border-slate-800 hover:border-slate-700 text-slate-300'
                          }`}
                        >
                          <div className="font-semibold text-cyan-300 flex items-center justify-between gap-2">
                            <span>제{item.chapter}장</span>
                            {hasSaved && (
                              <span className="text-[10px] text-emerald-400 font-normal">
                                본문 저장됨
                              </span>
                            )}
                          </div>
                          <input
                            value={item.title}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              handleUpdateOutlineItem(item.chapter, 'title', e.target.value)
                            }
                            className="w-full bg-slate-950/90 border border-slate-700/80 rounded px-2 py-1 text-[11px] text-slate-100 font-semibold"
                          />
                          <input
                            value={item.summary}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              handleUpdateOutlineItem(item.chapter, 'summary', e.target.value)
                            }
                            className="w-full bg-slate-950/70 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-300"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                <span className="font-semibold text-emerald-300">
                  🔥 타이틀명(제목) 추천 (소설·웹툰·숏폼)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRecommendSeriesTitles(outlineList);
                    }}
                    disabled={isTitleSuggestLoading}
                    className="px-2.5 py-1 rounded bg-cyan-800/80 hover:bg-cyan-700 text-cyan-100 text-[11px] font-semibold transition disabled:opacity-40"
                  >
                    {isTitleSuggestLoading ? '추천명단 작성중' : '추천받기'}
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsCustomTitleMode((prev) => !prev);
                      if (!customTitleInput && selectedSeriesTitle) {
                        setCustomTitleInput(selectedSeriesTitle);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                      isCustomTitleMode
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                    }`}
                  >
                    직접입력하기
                  </button>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded px-3 py-2 text-xs flex items-center justify-between gap-2">
                <span className="text-slate-400">선택 타이틀명:</span>
                <span className="font-bold text-white truncate">《{displayBookTitle}》</span>
                {isSeriesTitleConfirmed && (
                  <span className="text-[11px] text-emerald-400 shrink-0">✓ 확정</span>
                )}
              </div>

              {isCustomTitleMode ? (
                <input
                  value={customTitleInput}
                  onChange={(e) => {
                    setCustomTitleInput(e.target.value);
                    setSelectedSeriesTitle(e.target.value);
                    setIsSeriesTitleConfirmed(false);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  placeholder="작품 전체 타이틀명을 직접 입력하세요"
                  className="w-full bg-slate-900 border border-amber-500/70 rounded px-3 py-2 text-xs text-white placeholder:text-slate-500"
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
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
                        className={`w-full text-left px-3 py-2 rounded border text-xs font-semibold transition ${
                          isPicked
                            ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200'
                            : 'bg-slate-900/80 border-slate-800 hover:border-slate-700 text-slate-200'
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
                className={`w-full py-2 rounded text-xs font-semibold transition disabled:opacity-40 ${
                  isSeriesTitleConfirmed
                    ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {isSeriesTitleConfirmed ? '✓ 타이틀명 확정 완료' : '타이틀명 확정'}
              </button>
            </div>

            <div className="bg-slate-950 border border-amber-900/60 rounded p-3 space-y-2 text-xs">
              <div className="font-semibold text-amber-400">⚡ 원포인트 시나리오 변경</div>
              <input
                value={ifVariable}
                onChange={(e) => setIfVariable(e.target.value)}
                placeholder="원포인트 변경 요소를 입력하세요"
                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-slate-200 placeholder:text-slate-500"
              />
              {currentOutline && (
                <div className="bg-slate-900/90 border border-slate-800 rounded px-2.5 py-1.5 text-[11px] text-slate-300">
                  <span className="text-cyan-300 font-semibold">제{currentChapter}장:</span>{' '}
                  {currentOutline.title} — {currentOutline.summary}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGenerateNovel('BRANCH');
                  }}
                  disabled={isNovelLoading}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
                >
                  {isNovelLoading ? '생성 중...' : `${currentChapter}장 다시 생성하기`}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGenerateNovel('NEXT_CHAPTER');
                  }}
                  disabled={isNovelLoading || !novelContent || currentChapter >= TOTAL_CHAPTERS}
                  className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
                >
                  {currentChapter >= TOTAL_CHAPTERS
                    ? `총 ${TOTAL_CHAPTERS}장 완료`
                    : `다음 장(${currentChapter + 1}장) 이어 쓰기 ➔`}
                </button>
              </div>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-950 border border-slate-800 rounded p-3 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-slate-200">
                  🛡️ 직접 작성·변경·외부 원고 저작권 책임 확인
                </span>
                <label
                  onClick={(e) => {
                    if (copyrightChoice !== 'YES') {
                      handleExternalTextFileClickOrChange(e);
                    }
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                    copyrightChoice === 'NO'
                      ? 'bg-slate-900 text-slate-500 cursor-not-allowed border border-slate-800'
                      : 'cursor-pointer bg-slate-800 hover:bg-slate-700 text-cyan-300'
                  }`}
                >
                  외부 TXT 파일 불러오기
                  <input
                    type="file"
                    accept=".txt,.md"
                    disabled={copyrightChoice === 'NO'}
                    onClick={(e) => {
                      if (copyrightChoice !== 'YES') {
                        handleExternalTextFileClickOrChange(e);
                      }
                    }}
                    onChange={handleExternalTextFileClickOrChange}
                    className="hidden"
                  />
                </label>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                엔스튜디오의 이용자가 생성한 원고는 얼마든지 수정, 보완이 가능하지만 이용자 본인이 직접 작성 또는 변경한 부분이 저작권 법적 분쟁이 발생하면 이에 대한 전적인 책임은 본인(이용자)에게 있음에 동의하십니까?
              </p>
              <div className="flex items-center gap-4 text-[11px]">
                <label className="flex items-center gap-1.5 cursor-pointer text-emerald-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={copyrightChoice === 'YES'}
                    onChange={(e) => {
                      if (e.target.checked) {
                        recordCopyrightAgreement('화면 내 동의 체크', novelContent);
                      } else {
                        setCopyrightChoice('UNSELECTED');
                      }
                    }}
                  />
                  [ ] 예
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-rose-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={copyrightChoice === 'NO'}
                    onChange={(e) => {
                      if (e.target.checked) {
                        handleSelectNoCopyright();
                      } else {
                        setCopyrightChoice('UNSELECTED');
                      }
                    }}
                  />
                  [ ] 아니오
                </label>
                {copyrightLogs[0] && (
                  <span className="text-slate-500">
                    최근 동의 기록: {copyrightLogs[0].agreedAt} ({copyrightLogs[0].sourceLabel})
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-between items-center gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">
                  생성된 본문 ({currentChapter}장 · 직접 편집 가능)
                </span>
                {isCurrentChapterConfirmed && (
                  <span className="text-[11px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                    ✓ {currentChapter}장 확정됨
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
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
                  다운로드
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSaveToGoogleDrive(`제${currentChapter}장 원고 (전체 일괄 저장)`);
                  }}
                  disabled={!novelContent.trim() || isDriveSyncing}
                  className="text-xs bg-indigo-800/70 hover:bg-indigo-700 text-indigo-100 border border-indigo-700 px-2.5 py-1 rounded transition disabled:opacity-40"
                >
                  {isDriveSyncing ? '저장 중...' : '내 구글 드라이브에 저장'}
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
                  saveChapterToArchive(currentChapter, nextText, chapterVersion, false);
                }}
                placeholder="생성된 웹소설 본문이 회차별로 자동 저장되며 직접 수정할 수 있습니다."
                className="flex-1 w-full bg-slate-950 border border-slate-800 rounded p-3 text-sm leading-relaxed text-slate-200 resize-none min-h-[260px]"
              />
            )}

            <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-slate-400">
                {chapterArchive[currentChapter]?.confirmedAt
                  ? `${currentChapter}장 최종 확정 시각: ${chapterArchive[currentChapter]?.confirmedAt}`
                  : `${currentChapter}장 내용을 다듬은 뒤 [확정]을 누르면 다음 장 생성 기준에 반영됩니다.`}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleConfirmChapter();
                }}
                disabled={copyrightChoice === 'NO'}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                  copyrightChoice === 'NO'
                    ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                    : isCurrentChapterConfirmed
                    ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {isCurrentChapterConfirmed
                  ? `✓ ${currentChapter}장 확정 완료`
                  : `${currentChapter}장 확정`}
              </button>
            </div>
          </section>
        )}

        {isStageVisible('STORYBOARD') && (
          <section
            onClick={() => setActiveStage('STORYBOARD')}
            className={`${getSectionSpanClass('STORYBOARD')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            <div className="flex justify-between items-center border-b border-slate-800 pb-2 gap-2 flex-wrap">
              <h2 className="font-bold text-blue-400 text-sm sm:text-base">
                2단계: 웹툰 (10컷) 스튜디오
              </h2>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleGenerateStoryboards();
                }}
                disabled={isSbLoading || !novelContent}
                className="bg-blue-600 hover:bg-blue-500 text-xs text-white font-semibold px-3 py-1.5 rounded transition disabled:opacity-40"
              >
                {isSbLoading ? '웹툰 컷 생성 중...' : '웹툰 10컷 구성 ➔'}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1 max-h-[75vh]">
              {storyboards.length === 0 ? (
                <div className="text-center text-slate-500 text-xs py-20">
                  1단계 웹소설 생성 후 [웹툰 10컷 구성]을 클릭해 주세요.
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
                        웹툰 컷 #{sb.sceneNumber}
                      </span>
                      <div className="flex space-x-1.5 flex-wrap gap-y-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleGenerateStoryboardImage(idx);
                          }}
                          disabled={sb.imageStatus === 'GENERATING'}
                          className="bg-indigo-600 hover:bg-indigo-500 px-2 py-0.5 rounded text-[11px] text-white font-medium disabled:opacity-40"
                        >
                          {sb.imageStatus === 'GENERATING' ? '렌더링...' : '🎨 웹툰 컷 생성'}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSaveToGoogleDrive(`웹툰 컷 #${sb.sceneNumber}`);
                          }}
                          disabled={isDriveSyncing}
                          className="bg-slate-800 hover:bg-slate-700 px-2 py-0.5 rounded text-[11px] text-indigo-200 disabled:opacity-40"
                        >
                          내 구글 드라이브에 저장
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
                          alt={`Webtoon Cut ${sb.sceneNumber}`}
                          className="w-16 h-28 object-cover rounded border border-slate-700"
                        />
                        <div className="text-[11px] text-slate-400 space-y-1">
                          <div className="text-emerald-400 font-semibold">
                            ✓ 웹툰 컷 이미지 생성 완료
                          </div>
                          <div>3단계 숏폼영상 스튜디오 참조 컷으로 연결됨</div>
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
                  3단계: 숏폼영상 스튜디오 (컷 #{currentSceneNumber} ➔ 10초×6클립)
                </h2>
                <p className="text-[11px] text-slate-400">
                  순차 큐(Sequential Queue)로 클립 생성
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
                  웹툰 컷 선택 후 [1~6번 순차 생성 시작]을 클릭해 주세요.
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

                    <div className="flex justify-between items-center pt-1 gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            copyToClipboard(clip.motionPrompt);
                          }}
                          className="text-[11px] bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded text-slate-300"
                        >
                          모션 프롬프트 복사
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSaveToGoogleDrive(`숏폼 클립 #${clip.clipIndex}`);
                          }}
                          disabled={isDriveSyncing}
                          className="text-[11px] bg-indigo-900/70 hover:bg-indigo-800 px-2.5 py-1 rounded text-indigo-100 disabled:opacity-40"
                        >
                          내 구글 드라이브에 저장
                        </button>
                      </div>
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

      {driveNotice && (
        <div className="fixed bottom-4 right-4 z-40 max-w-md bg-indigo-950 border border-indigo-500/80 rounded-lg px-4 py-3 text-xs text-indigo-100 shadow-2xl flex items-start justify-between gap-3">
          <span className="leading-relaxed">{driveNotice}</span>
          <button
            onClick={() => setDriveNotice('')}
            className="text-indigo-300 hover:text-white font-semibold shrink-0"
          >
            닫기
          </button>
        </div>
      )}

      {showCopyrightModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-amber-600/70 rounded-xl p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-amber-300">
              🛡️ 직접 작성·변경·외부 원고 저작권 법적 책임 확인
            </h3>
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
              엔스튜디오의 이용자가 생성한 원고는 얼마든지 수정, 보완이 가능하지만 이용자 본인이 직접 작성 또는 변경한 부분이 저작권 법적 분쟁이 발생하면 이에 대한 전적인 책임은 본인(이용자)에게 있음에 동의하십니까?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => handleConfirmCopyrightModal('NO')}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-rose-300 border border-rose-800/60 text-xs font-semibold"
              >
                [ ] 아니오
              </button>
              <button
                onClick={() => handleConfirmCopyrightModal('YES')}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                [ ] 예
              </button>
            </div>
          </div>
        </div>
      )}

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
              {modalState.authUrl && (
                <a
                  href={modalState.authUrl}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition"
                >
                  ☁️ 구글 드라이브 연결하기
                </a>
              )}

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
const handleApplyBulkOutline = () => {
    if (!bulkOutlineText.trim()) return;
    const merged = parseBulkOutlineText(bulkOutlineText, outlineList, TOTAL_CHAPTERS);
    setOutlineList(merged);
    setOutlineVersion((prev) => prev + 1);
    setShowOutlineList(true);
    setIsOutlineConfirmed(false);
    setIsWorldCharConfirmed(false);
    setShowBulkOutlineBox(false);
    setDriveNotice('30장 인덱스(목차) 일괄 붙여넣기 내용이 1~30장에 반영되었습니다.');
  };

  const handleApplyBulkWorldview = (pkgId: string) => {
    const raw = (bulkWorldText[pkgId] || '').trim();
    if (!raw) return;

    setWorldCharPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.id !== pkgId) return pkg;
        const patch = parseBulkWorldviewText(raw, pkg);
        return { ...pkg, ...patch };
      })
    );
    setIsWorldCharConfirmed(false);
    setShowBulkWorldBox((prev) => ({ ...prev, [pkgId]: false }));
    setDriveNotice('세계관 일괄 붙여넣기 내용이 해당 세트 필드에 반영되었습니다.');
  };

  const recordCopyrightAgreement = (sourceLabel: string, textSample: string) => {
    const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const entry: CopyrightConsentLog = {
      agreed: true,
      agreedAt: nowStr,
      sourceLabel,
      charCount: textSample.length,
    };
    setCopyrightLogs((prev) => [entry, ...prev].slice(0, 20));
    setCopyrightChoice('YES');
  };

  const handleSelectNoCopyright = () => {
    setCopyrightChoice('NO');
    setPendingExternalText(null);
    setShowCopyrightModal(false);
    openFriendlyPopup(
      "직접 작성·변경·외부 원고 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다",
      selectedTier,
      undefined,
      '🚫 서비스 이용 제한 안내'
    );
  };

  const handleExternalTextFileClickOrChange = (
    e: React.MouseEvent<HTMLElement> | React.ChangeEvent<HTMLInputElement>
  ) => {
    if (copyrightChoice === 'NO') {
      e.preventDefault();
      e.stopPropagation();
      openFriendlyPopup(
        "직접 작성·변경·외부 원고 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다",
        selectedTier,
        undefined,
        '🚫 서비스 이용 제한 안내'
      );
      return;
    }

    if (copyrightChoice !== 'YES') {
      e.preventDefault();
      e.stopPropagation();
      openFriendlyPopup(
        '아직 직접 작성·변경·외부 원고 저작권 책임 확인을 체크하지 않으셨으니 체크 먼저 부탁드립니다',
        selectedTier,
        undefined,
        '🛡️ 저작권 책임 확인 필요'
      );
      return;
    }

    if ('target' in e && e.target instanceof HTMLInputElement && e.target.files?.[0]) {
      const file = e.target.files[0];
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        setNovelContent(text);
        saveChapterToArchive(currentChapter, text, chapterVersion, false);
        recordCopyrightAgreement('외부 TXT 파일 불러오기', text);
      };
      reader.readAsText(file, 'utf-8');
      e.target.value = '';
    }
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
        `${currentChapter}장 본문이 비어 있습니다. 내용을 작성하거나 붙여넣은 뒤 확정해 주세요.`,
        selectedTier,
        undefined,
        '✍️ 본문 확인 안내'
      );
      return;
    }

    saveChapterToArchive(currentChapter, novelContent, chapterVersion, true);
    setDriveNotice(
      `[제${currentChapter}장] 원고가 확정되었습니다. 다음 장 생성 시 제${currentChapter}장 확정 본문이 이어쓰기 기준으로 반영됩니다.`
    );
  };

  const handleConfirmCopyrightModal = (answer: 'YES' | 'NO') => {
    if (answer === 'NO') {
      handleSelectNoCopyright();
      return;
    }

    const appliedText = pendingExternalText ?? novelContent;
    recordCopyrightAgreement(
      pendingExternalText ? '외부 텍스트 파일 불러오기' : '직접 작성·수정 원고 확인',
      appliedText
    );
    if (pendingExternalText !== null) {
      setNovelContent(pendingExternalText);
      saveChapterToArchive(currentChapter, pendingExternalText, chapterVersion, false);
    }
    setPendingExternalText(null);
    setShowCopyrightModal(false);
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
    versionNum: number,
    markConfirmed?: boolean
  ) => {
    if (!contentText.trim() && markConfirmed !== false) return;
    setChapterArchive((prev) => {
      const existing = prev[chapterNum];
      const nextConfirmed =
        typeof markConfirmed === 'boolean' ? markConfirmed : Boolean(existing?.confirmed);
      return {
        ...prev,
        [chapterNum]: {
          content: contentText,
          version: versionNum,
          updatedAt: new Date().toLocaleTimeString('ko-KR', {
            hour: '2-digit',
            minute: '2-digit',
          }),
          confirmed: nextConfirmed,
          confirmedAt: markConfirmed
            ? new Date().toLocaleTimeString('ko-KR', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })
            : existing?.confirmedAt,
        },
      };
    });
  };

  const handleSwitchChapter = (targetChapterNum: number) => {
    const clamped = Math.max(1, Math.min(TOTAL_CHAPTERS, targetChapterNum));

    let nextArchive = { ...chapterArchive };
    if (novelContent.trim()) {
      const prevEntry = nextArchive[currentChapter];
      nextArchive[currentChapter] = {
        content: novelContent,
        version: chapterVersion,
        updatedAt: new Date().toLocaleTimeString('ko-KR', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        confirmed: Boolean(prevEntry?.confirmed),
        confirmedAt: prevEntry?.confirmedAt,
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

  const handleUpdateOutlineItem = (
    chapterNum: number,
    field: 'title' | 'summary',
    value: string
  ) => {
    setOutlineList((prev) =>
      prev.map((item) =>
        item.chapter === chapterNum ? { ...item, [field]: value } : item
      )
    );
    setIsOutlineConfirmed(false);
  };

  const handleUpdatePackageField = (
    pkgId: string,
    field: 'title' | 'era' | 'environment' | 'valuesAndEthos' | 'goalAndRule',
    value: string
  ) => {
    setWorldCharPackages((prev) =>
      prev.map((pkg) => (pkg.id === pkgId ? { ...pkg, [field]: value } : pkg))
    );
    setIsWorldCharConfirmed(false);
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

  const handleGenerateWorldCharPackages = async (
    outlinesSnapshot: ChapterOutlineItem[] = outlineList,
    overrideTier?: ModelTier
  ) => {
    const fallbackChars = extractCharactersFromContext({
      protagonistSetting: protagonist,
      genre,
      outlines: outlinesSnapshot,
      archive: chapterArchive,
      currentNovel: novelContent,
    });

    const tierToUse = overrideTier || selectedTier;
    setIsPackageLoading(true);
    try {
      const data = await requestApi(
        'WORLD_CHAR_PACKAGES',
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

      const pkgs: WorldCharacterPackage[] = Array.isArray(data?.packages)
        ? data.packages.slice(0, 4).map((pkg: any, idx: number) => ({
            id: String(pkg?.id || `pkg-${idx + 1}`),
            title: String(pkg?.title || `통합 세트 #${idx + 1}`),
            era: String(pkg?.era || '현대·전환기'),
            environment: String(pkg?.environment || '핵심 사건 무대'),
            valuesAndEthos: String(pkg?.valuesAndEthos || '힘과 이해관계의 대립'),
            goalAndRule: String(pkg?.goalAndRule || '서사 일관성 유지'),
            characters:
              Array.isArray(pkg?.characters) && pkg.characters.length > 0
                ? pkg.characters
                : fallbackChars,
          }))
        : [];

      if (pkgs.length > 0) {
        setWorldCharPackages(pkgs);
        const firstId = pkgs[0].id;
        setSelectedPackageId((prev) => prev || firstId);
        setExpandedPackageId(firstId);
      }
      setIsWorldCharConfirmed(false);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleGenerateWorldCharPackages(outlinesSnapshot, nextTier)
      );
    } finally {
      setIsPackageLoading(false);
    }
  };

  const handleConfirmWorldCharPackage = () => {
    if (!selectedPackageId) {
      openFriendlyPopup(
        '세계관 & 캐릭터 시트 통합 후보 중 하나를 선택한 뒤 확정해 주세요.',
        selectedTier,
        undefined,
        '🎭 세계관·캐릭터 선택 안내'
      );
      return;
    }
    setIsWorldCharConfirmed(true);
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
        throw new Error('30장 인덱스 데이터가 비어 있습니다.');
      }

      setOutlineList(normalized);
      setOutlineVersion((prev) => prev + 1);
      setShowOutlineList(true);
      setIsOutlineConfirmed(false);
      setIsWorldCharConfirmed(false);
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
    if (worldCharPackages.length === 0) {
      await handleGenerateWorldCharPackages(outlineList);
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

  const handleGenerateNovel = async (
    mode: 'NEW_FIRST' | 'BRANCH' | 'NEXT_CHAPTER' = 'BRANCH',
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
      let nextVer = chapterVersion + 1;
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
          chapterArchive[currentChapter]?.content?.trim() || novelContent.trim() || '';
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

      const activePkg =
        worldCharPackages.find((p) => p.id === selectedPackageId) || null;

      const worldviewContext = activePkg
        ? `${activePkg.title} | 시대: ${activePkg.era} | 배경: ${activePkg.environment} | 가치관: ${activePkg.valuesAndEthos} | 추구·규칙: ${activePkg.goalAndRule}`
        : '';

      const characterContext = activePkg
        ? activePkg.characters
            .map(
              (ch) =>
                `${ch.name}(${ch.role}, ${ch.ageGender}, ${ch.job}) - 외형/표정: ${ch.appearanceAndExpression}, 성격: ${ch.personality}, 취향/욕망: ${ch.tasteAndDesire}`
            )
            .join('\n')
        : '';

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
          worldviewContext,
          characterContext,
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
      saveChapterToArchive(targetChapter, fullText, nextVer, false);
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
        '🎨 웹툰 스튜디오 안내'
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
          data?.diagnosticReason || '웹툰 컷 생성 모델 호출 한도로 잠시 대기 중이에요.',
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
        '먼저 2단계 웹툰 스튜디오에서 컷을 생성해 주세요.',
        selectedTier,
        undefined,
        '🎞️ 숏폼영상 스튜디오 안내'
      );
      return;
    }

    const currentScene = storyboards[selectedSceneIdx];
    const sceneNum = currentScene.sceneNumber;

    setIsVideoBatchRunning(true);

    const initialQueue: VideoClipUnit[] = Array.from({ length: 6 }, (_, i) => ({
      clipIndex: i + 1,
      durationSec: 10,
      motionPrompt: `[웹툰 컷 #${sceneNum} - 클립 #${i + 1}] (${i * 10}s~${(i + 1) * 10}s) ${currentScene.cameraAngle} | ${currentScene.visualPrompt}`,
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
        ? `# ${selectedSeriesTitle || 'N스튜디오'} · 제${currentChapter}장\n\n- 장르: ${genre}\n- 원포인트 시나리오 변경: ${ifVariable}\n\n---\n\n${novelContent}`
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
        ? `### 제${item.chapter}장 · ${item.title}\n${item.summary}`
        : `[제${item.chapter}장] ${item.title} - ${item.summary}`
    );
    const header =
      outlineExportFormat === 'MD'
        ? `# N스튜디오 30장 인덱스(목차)${titlePrefix}\n\n- 장르: ${genre}\n- 주인공: ${protagonist}\n- 원포인트 시나리오 변경: ${ifVariable}\n\n`
        : `N스튜디오 30장 인덱스(목차)${titlePrefix}\n장르: ${genre}\n주인공: ${protagonist}\n원포인트 시나리오 변경: ${ifVariable}\n\n`;
    triggerFileDownload(
      `nstudio_30장_인덱스.${ext}`,
      header + lines.join('\n\n'),
      outlineExportFormat
    );
  };

  const currentOutline =
    outlineList.find((item) => item.chapter === currentChapter) || null;
  const activePackage =
    worldCharPackages.find((p) => p.id === selectedPackageId) || null;
  const currentSceneNumber = storyboards[selectedSceneIdx]?.sceneNumber || 1;
  const currentClips = videoClipsByScene[currentSceneNumber] || [];
  const displayBookTitle = (selectedSeriesTitle || HOOK_FALLBACK_TITLES[0]).trim();
  const isCurrentChapterConfirmed = Boolean(chapterArchive[currentChapter]?.confirmed);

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
      ? 'grid-cols-1 max-w-6xl mx-auto w-full'
      : viewLayout === 'SPLIT_2'
      ? 'grid-cols-1 lg:grid-cols-2'
      : 'grid-cols-1 lg:grid-cols-12';

  const getSectionSpanClass = (stage: ActiveStage): string => {
    if (viewLayout === 'SINGLE' || viewLayout === 'SPLIT_2') return 'col-span-1';
    if (stage === 'NOVEL') return 'lg:col-span-6';
    if (stage === 'STORYBOARD') return 'lg:col-span-3';
    return 'lg:col-span-3';
  };

  if (!isHydrated) {
    return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">스튜디오 상태 복원 중...</div>;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-[#121824] px-4 sm:px-6 py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center space-x-3 flex-wrap gap-y-2">
            <img
              src="/nstudio_logo2.jpg"
              alt="N스튜디오"
              className="h-11 w-auto max-w-[320px] object-contain rounded-lg"
            />
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3 text-xs flex-wrap gap-y-2">
            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded px-2 py-1">
              <span className="text-[11px] text-amber-300 font-semibold">프로젝트 키:</span>
              <input
                value={projectKeyInput}
                onChange={(e) => setProjectKeyInput(e.target.value)}
                className="bg-transparent text-xs text-white w-28 font-mono focus:outline-none"
                placeholder="프로젝트 키 입력"
              />
              <button
                onClick={handleLoadProjectKey}
                disabled={isDriveSyncing}
                className="text-[11px] bg-amber-700 hover:bg-amber-600 text-white px-2 py-0.5 rounded font-semibold disabled:opacity-40"
              >
                {isDriveSyncing ? '조회 중...' : '불러오기'}
              </button>
              <button
                onClick={() => copyToClipboard(projectKey12)}
                className="text-[11px] bg-slate-800 hover:bg-slate-700 text-slate-200 px-1.5 py-0.5 rounded"
              >
                복사
              </button>
            </div>

            <a
              href={`/api/drive/auth?state=${encodeURIComponent(projectKey12)}`}
              className={`text-xs px-2.5 py-1.5 rounded border font-semibold transition ${
                driveConnected
                  ? 'bg-emerald-950/70 text-emerald-300 border-emerald-700'
                  : 'bg-indigo-950/70 hover:bg-indigo-900 text-indigo-200 border-indigo-700'
              }`}
            >
              {driveConnected ? '✓ 구글 드라이브 연결됨' : '구글 드라이브 연결'}
            </a>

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
                { id: 'NOVEL', label: '1단계 · 웹소설(텍스트)' },
                { id: 'STORYBOARD', label: '2단계 · 웹툰' },
                { id: 'VIDEO', label: '3단계 · 숏폼영상' },
              ] as { id: ActiveStage; label: string }[]
            ).map((tab) => {
              const active = activeStage === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => handleOpenStudioFromHeader(tab.id)}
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
                <option value="NOVEL_STORYBOARD">웹소설 + 웹툰</option>
                <option value="NOVEL_VIDEO">웹소설 + 숏폼영상</option>
                <option value="STORYBOARD_VIDEO">웹툰 + 숏폼영상</option>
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

        <div className="bg-slate-950/90 border border-slate-800 rounded px-3 py-1.5 text-xs text-slate-300 flex items-center justify-between gap-2 flex-wrap">
          <span>{STAGE_MODE_GUIDES[activeStage][selectedTier]}</span>
          <div className="flex items-center gap-3 text-[11px] text-slate-400">
            {lastDriveSavedLabel && (
              <span className="text-indigo-300">드라이브 상태: {lastDriveSavedLabel}</span>
            )}
            <span>
              {viewLayout === 'SINGLE'
                ? '집중·모바일 보기'
                : viewLayout === 'SPLIT_2'
                ? '2분할 보기'
                : '3분할 보기'}
            </span>
          </div>
        </div>
      </header>

      <main className={`flex-1 grid ${gridColsClass} gap-4 p-3 sm:p-4`}>
        {isStageVisible('NOVEL') && (
          <section
            onClick={() => setActiveStage('NOVEL')}
            className={`${getSectionSpanClass('NOVEL')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-3 flex-wrap">
              <div className="flex items-center gap-3.5 min-w-0 flex-1">
                <div className="relative shrink-0 w-24 h-32 rounded-r-lg rounded-l-[4px] bg-gradient-to-br from-[#2b1d14] via-[#1b120d] to-[#0f0a07] border border-amber-500/50 shadow-[4px_6px_14px_rgba(0,0,0,0.75)] p-2.5 flex flex-col justify-between overflow-hidden">
                  <div className="absolute inset-y-0 left-0 w-2.5 bg-gradient-to-r from-amber-300/35 via-amber-500/20 to-black/60 border-r border-amber-400/30" />
                  <div className="ml-2 h-full border border-amber-400/45 rounded-[3px] p-1.5 flex flex-col justify-between">
                    <div className="text-[8px] tracking-widest uppercase text-amber-300/80 font-semibold truncate">
                      {genre}
                    </div>
                    <div className="text-[11px] font-serif font-extrabold text-amber-100 leading-tight line-clamp-3 drop-shadow">
                      {displayBookTitle}
                    </div>
                    <div className="flex items-center justify-between text-[8px] text-amber-300/75 border-t border-amber-400/25 pt-1">
                      <span>HARDCOVER</span>
                      <span>{TOTAL_CHAPTERS}장</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-bold text-emerald-400 text-sm sm:text-base">
                      1단계: 웹소설 텍스트 스튜디오 ({currentChapter}장 / 총 {TOTAL_CHAPTERS}장)
                    </h2>
                    {isSeriesTitleConfirmed && (
                      <span className="text-[10px] bg-amber-950/80 text-amber-300 border border-amber-600/60 px-2 py-0.5 rounded">
                        ✓ 제목 확정: 《{displayBookTitle}》
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    ① 30장 인덱스(목차) 확정 → ② 세계관·캐릭터 통합 세트 확정 → ③ 제목 확정 및 회차별 본문 완성
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenStudioFromHeader('STORYBOARD');
                  }}
                  className={`h-32 w-28 sm:w-32 px-3 rounded-xl text-xs font-bold border flex flex-col items-center justify-center text-center gap-1.5 shadow-lg transition ${
                    activeStage === 'STORYBOARD'
                      ? 'bg-blue-600 text-white border-blue-300'
                      : 'bg-slate-950 hover:bg-slate-900 text-blue-300 border-blue-700/70'
                  }`}
                >
                  <span className="text-[11px] opacity-80">2단계</span>
                  <span className="text-sm font-extrabold leading-snug">웹툰<br />스튜디오</span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenStudioFromHeader('VIDEO');
                  }}
                  className={`h-32 w-28 sm:w-32 px-3 rounded-xl text-xs font-bold border flex flex-col items-center justify-center text-center gap-1.5 shadow-lg transition ${
                    activeStage === 'VIDEO'
                      ? 'bg-purple-600 text-white border-purple-300'
                      : 'bg-slate-950 hover:bg-slate-900 text-purple-300 border-purple-700/70'
                  }`}
                >
                  <span className="text-[11px] opacity-80">3단계</span>
                  <span className="text-sm font-extrabold leading-snug">숏폼영상<br />스튜디오</span>
                </button>
              </div>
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
                      제{num}장 {chapterArchive[num]?.confirmed ? '(확정)' : chapterArchive[num]?.content?.trim() ? '(작성됨)' : ''}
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

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              <div className="space-y-1">
                <label className="block text-slate-400">장르 설정</label>
                <input
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-slate-400">주인공 마스터 외형/설정</label>
                <input
                  value={protagonist}
                  onChange={(e) => setProtagonist(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
              <div
                onClick={(e) => e.stopPropagation()}
                className="lg:col-span-6 border rounded-lg p-3 space-y-2.5 text-xs bg-slate-950 border-indigo-800/70"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-bold text-indigo-300">
                      🎭 세계관 & 캐릭터 시트 (통합 세트)
                    </span>
                    {isWorldCharConfirmed && (
                      <span className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                        ✓ 세트 확정됨
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleGenerateWorldCharPackages(outlineList);
                      }}
                      disabled={isPackageLoading}
                      className="px-2.5 py-1 rounded bg-indigo-700 hover:bg-indigo-600 text-white text-[11px] font-semibold transition disabled:opacity-40"
                    >
                      {isPackageLoading ? '추천 중...' : '세트 추천'}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfirmWorldCharPackage();
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                        isWorldCharConfirmed
                          ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {isWorldCharConfirmed ? '✓ 확정 완료' : '세트 확정'}
                    </button>
                  </div>
                </div>

                {isPackageLoading ? (
                  <div className="py-8 text-center space-y-1.5">
                    <div className="text-xl animate-bounce">🎭</div>
                    <div className="text-[11px] text-indigo-300">
                      인덱스와 회차 인물 기준 세계관·캐릭터 통합 후보를 구성하는 중입니다...
                    </div>
                  </div>
                ) : worldCharPackages.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-slate-400">
                    [세트 추천] 버튼을 누르거나 목차·회차 원고를 입력하면 주인공 및 등장인물 시트가 구성됩니다.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="text-[11px] text-slate-400">
                      후보 제목을 클릭해 펼치거나 직접 수정·일괄 붙여넣기한 뒤 [세트 확정]을 눌러 주세요.
                    </div>
                    {worldCharPackages.slice(0, 4).map((pkg, idx) => {
                      const isExpanded = expandedPackageId === pkg.id;
                      const isSelected = selectedPackageId === pkg.id;
                      const isBulkOpen = Boolean(showBulkWorldBox[pkg.id]);
                      const charsToShow =
                        pkg.characters && pkg.characters.length > 0
                          ? pkg.characters
                          : extractCharactersFromContext({
                              protagonistSetting: protagonist,
                              genre,
                              outlines: outlineList,
                              archive: chapterArchive,
                              currentNovel: novelContent,
                            });

                      return (
                        <div
                          key={pkg.id || idx}
                          className={`rounded-lg border transition ${
                            isSelected
                              ? 'border-indigo-400 bg-indigo-950/25'
                              : 'border-slate-800 bg-slate-900/70'
                          }`}
                        >
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedPackageId(isExpanded ? null : pkg.id);
                              setSelectedPackageId(pkg.id);
                              setIsWorldCharConfirmed(false);
                            }}
                            className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-xs font-bold text-slate-100 hover:text-indigo-300"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span className="text-indigo-300 shrink-0">{idx + 1}.</span>
                              <span className="truncate">{pkg.title}</span>
                              {isSelected && (
                                <span className="text-[10px] bg-indigo-800/80 text-indigo-200 px-1.5 py-0.5 rounded shrink-0">
                                  선택됨
                                </span>
                              )}
                            </span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              {isExpanded ? '▲ 접기' : '▼ 보기'}
                            </span>
                          </button>

                          {isExpanded && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="px-3 pb-3 pt-2 border-t border-slate-800/80 space-y-2.5 text-[11px] text-slate-300 leading-relaxed"
                            >
                              <div className="bg-slate-950/90 border border-slate-800 rounded p-2.5 space-y-1.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-bold text-cyan-300 text-[11px]">
                                    🌍 세계관 설정 (직접 수정 · 일괄 붙여넣기 가능)
                                  </span>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setShowBulkWorldBox((prev) => ({
                                        ...prev,
                                        [pkg.id]: !prev[pkg.id],
                                      }));
                                    }}
                                    className="px-2 py-0.5 rounded bg-cyan-900/70 hover:bg-cyan-800 text-cyan-200 text-[10px] font-semibold"
                                  >
                                    {isBulkOpen ? '일괄 입력 닫기' : '세계관 일괄 붙여넣기'}
                                  </button>
                                </div>

                                {isBulkOpen && (
                                  <div className="bg-slate-900 border border-cyan-800/60 rounded p-2 space-y-1.5">
                                    <textarea
                                      value={bulkWorldText[pkg.id] || ''}
                                      onChange={(e) =>
                                        setBulkWorldText((prev) => ({
                                          ...prev,
                                          [pkg.id]: e.target.value,
                                        }))
                                      }
                                      rows={4}
                                      placeholder={`시대: 혼돈과 각성이 교차하는 전환기\n배경/환경: 폐쇄된 문파와 도심의 어두운 이면\n가치관: 힘과 정보의 독점이 계급을 가르는 세계\n추구/규칙: 금기를 깨는 순간 대가를 치름`}
                                      className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                                    />
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleApplyBulkWorldview(pkg.id);
                                      }}
                                      className="w-full py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold"
                                    >
                                      세계관 한 번에 반영
                                    </button>
                                  </div>
                                )}

                                <input
                                  value={pkg.title}
                                  onChange={(e) =>
                                    handleUpdatePackageField(pkg.id, 'title', e.target.value)
                                  }
                                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-100 font-semibold"
                                />
                                <div>
                                  <span className="text-slate-400 font-semibold">시대:</span>{' '}
                                  <input
                                    value={pkg.era}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'era', e.target.value)
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">배경/환경:</span>{' '}
                                  <input
                                    value={pkg.environment}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'environment', e.target.value)
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">가치관:</span>{' '}
                                  <input
                                    value={pkg.valuesAndEthos}
                                    onChange={(e) =>
                                      handleUpdatePackageField(
                                        pkg.id,
                                        'valuesAndEthos',
                                        e.target.value
                                      )
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">추구/규칙:</span>{' '}
                                  <input
                                    value={pkg.goalAndRule}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'goalAndRule', e.target.value)
                                    }
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                              </div>

                              <div className="space-y-1.5">
                                <div className="font-bold text-amber-300 text-[11px]">
                                  👤 등장인물 캐릭터 시트
                                </div>
                                {charsToShow.map((ch, cIdx) => (
                                  <div
                                    key={`${ch.name}-${cIdx}`}
                                    className="bg-slate-950/90 border border-slate-800 rounded p-2 space-y-0.5"
                                  >
                                    <div className="font-bold text-amber-200">
                                      {ch.name} · {ch.role}{' '}
                                      <span className="font-normal text-slate-400">
                                        ({ch.ageGender} · {ch.job})
                                      </span>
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
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {activePackage && isWorldCharConfirmed && (
                  <div className="bg-emerald-950/25 border border-emerald-700/50 rounded px-2.5 py-1.5 text-[11px] text-emerald-200">
                    확정 세트: <strong>{activePackage.title}</strong> ({activePackage.characters.length}명 인물 반영)
                  </div>
                )}
              </div>

              <div className="lg:col-span-6 bg-slate-950 border border-cyan-900/60 rounded-lg p-3 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-semibold text-cyan-300">
                    🗺️ 1~30장 인덱스(목차) {outlineVersion > 0 ? `(안 #${outlineVersion})` : ''}
                    {isOutlineConfirmed && (
                      <span className="ml-2 text-[11px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                        ✓ 인덱스 확정됨
                      </span>
                    )}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowBulkOutlineBox((prev) => !prev);
                      }}
                      className="text-[11px] bg-cyan-900/70 hover:bg-cyan-800 text-cyan-200 px-2 py-0.5 rounded font-semibold"
                    >
                      {showBulkOutlineBox ? '일괄 입력 닫기' : '30장 일괄 붙여넣기'}
                    </button>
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
                          인덱스 다운로드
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

                {showBulkOutlineBox && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="bg-slate-900 border border-cyan-700/70 rounded p-2.5 space-y-2"
                  >
                    <div className="text-[11px] text-cyan-200 font-semibold">
                      30개 목차 제목·설명 멘트 일괄 붙여넣기 (줄바꿈 또는 `1장 | 제목 | 설명` 형식)
                    </div>
                    <textarea
                      value={bulkOutlineText}
                      onChange={(e) => setBulkOutlineText(e.target.value)}
                      rows={5}
                      placeholder={`1장 | 회귀의 밤 | 죽음 직전 과거로 돌아온 주인공의 첫 결단\n2장 | 금단의 비급 | 사부의 방에서 숨겨진 비급을 발견하다\n3장 | 배신자의 그림자 | 믿었던 동료의 칼끝이 향한다`}
                      className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                    />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleApplyBulkOutline();
                      }}
                      className="w-full py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold"
                    >
                      1~30장 인덱스에 한 번에 반영
                    </button>
                  </div>
                )}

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
                    {isOutlineLoading ? '30장 인덱스 생성 중...' : '1~30장 인덱스(목차) 생성'}
                  </button>
                )}

                {isOutlineLoading && (
                  <div className="bg-slate-900/90 border border-cyan-900/50 rounded p-3 text-center space-y-1">
                    <div className="text-lg animate-bounce">🧭</div>
                    <div className="text-cyan-300 font-medium">
                      전체 30장의 극적인 스토리 인덱스(목차)를 생성하는 중입니다...
                    </div>
                  </div>
                )}

                {outlineList.length > 0 && (
                  <div className="flex gap-2">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleGenerateOutline(true);
                      }}
                      disabled={isOutlineLoading || isNovelLoading}
                      className="flex-1 bg-indigo-700 hover:bg-indigo-600 text-white font-semibold py-2 px-3 rounded transition disabled:opacity-40"
                    >
                      {isOutlineLoading ? '30장 인덱스 생성 중...' : '다른 흐름으로 변경생성'}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfirmOutline();
                      }}
                      disabled={isOutlineLoading || isPackageLoading}
                      className={`flex-1 py-2 px-3 rounded font-semibold transition disabled:opacity-40 ${
                        isOutlineConfirmed
                          ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {isOutlineConfirmed ? '✓ 인덱스 확정 완료' : '이 인덱스로 확정'}
                    </button>
                  </div>
                )}

                {outlineList.length > 0 && showOutlineList && (
                  <div className="max-h-64 overflow-y-auto space-y-1.5 pr-1">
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
                          className={`p-2 rounded border text-[11px] leading-snug cursor-pointer transition space-y-1 ${
                            isCurrent
                              ? 'bg-cyan-950/60 border-cyan-500 text-slate-100'
                              : 'bg-slate-900/80 border-slate-800 hover:border-slate-700 text-slate-300'
                          }`}
                        >
                          <div className="font-semibold text-cyan-300 flex items-center justify-between gap-2">
                            <span>제{item.chapter}장</span>
                            {hasSaved && (
                              <span className="text-[10px] text-emerald-400 font-normal">
                                본문 저장됨
                              </span>
                            )}
                          </div>
                          <input
                            value={item.title}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              handleUpdateOutlineItem(item.chapter, 'title', e.target.value)
                            }
                            className="w-full bg-slate-950/90 border border-slate-700/80 rounded px-2 py-1 text-[11px] text-slate-100 font-semibold"
                          />
                          <input
                            value={item.summary}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              handleUpdateOutlineItem(item.chapter, 'summary', e.target.value)
                            }
                            className="w-full bg-slate-950/70 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-300"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                <span className="font-semibold text-emerald-300">
                  🔥 타이틀명(제목) 추천 (소설·웹툰·숏폼)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRecommendSeriesTitles(outlineList);
                    }}
                    disabled={isTitleSuggestLoading}
                    className="px-2.5 py-1 rounded bg-cyan-800/80 hover:bg-cyan-700 text-cyan-100 text-[11px] font-semibold transition disabled:opacity-40"
                  >
                    {isTitleSuggestLoading ? '추천명단 작성중' : '추천받기'}
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsCustomTitleMode((prev) => !prev);
                      if (!customTitleInput && selectedSeriesTitle) {
                        setCustomTitleInput(selectedSeriesTitle);
                      }
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                      isCustomTitleMode
                        ? 'bg-amber-600 text-white'
                        : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                    }`}
                  >
                    직접입력하기
                  </button>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded px-3 py-2 text-xs flex items-center justify-between gap-2">
                <span className="text-slate-400">선택 타이틀명:</span>
                <span className="font-bold text-white truncate">《{displayBookTitle}》</span>
                {isSeriesTitleConfirmed && (
                  <span className="text-[11px] text-emerald-400 shrink-0">✓ 확정</span>
                )}
              </div>

              {isCustomTitleMode ? (
                <input
                  value={customTitleInput}
                  onChange={(e) => {
                    setCustomTitleInput(e.target.value);
                    setSelectedSeriesTitle(e.target.value);
                    setIsSeriesTitleConfirmed(false);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  placeholder="작품 전체 타이틀명을 직접 입력하세요"
                  className="w-full bg-slate-900 border border-amber-500/70 rounded px-3 py-2 text-xs text-white placeholder:text-slate-500"
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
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
                        className={`w-full text-left px-3 py-2 rounded border text-xs font-semibold transition ${
                          isPicked
                            ? 'bg-emerald-950/60 border-emerald-500 text-emerald-200'
                            : 'bg-slate-900/80 border-slate-800 hover:border-slate-700 text-slate-200'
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
                className={`w-full py-2 rounded text-xs font-semibold transition disabled:opacity-40 ${
                  isSeriesTitleConfirmed
                    ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {isSeriesTitleConfirmed ? '✓ 타이틀명 확정 완료' : '타이틀명 확정'}
              </button>
            </div>

            <div className="bg-slate-950 border border-amber-900/60 rounded p-3 space-y-2 text-xs">
              <div className="font-semibold text-amber-400">⚡ 원포인트 시나리오 변경</div>
              <input
                value={ifVariable}
                onChange={(e) => setIfVariable(e.target.value)}
                placeholder="원포인트 변경 요소를 입력하세요"
                className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-slate-200 placeholder:text-slate-500"
              />
              {currentOutline && (
                <div className="bg-slate-900/90 border border-slate-800 rounded px-2.5 py-1.5 text-[11px] text-slate-300">
                  <span className="text-cyan-300 font-semibold">제{currentChapter}장:</span>{' '}
                  {currentOutline.title} — {currentOutline.summary}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGenerateNovel('BRANCH');
                  }}
                  disabled={isNovelLoading}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
                >
                  {isNovelLoading ? '생성 중...' : `${currentChapter}장 다시 생성하기`}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGenerateNovel('NEXT_CHAPTER');
                  }}
                  disabled={isNovelLoading || !novelContent || currentChapter >= TOTAL_CHAPTERS}
                  className="w-full bg-amber-600 hover:bg-amber-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
                >
                  {currentChapter >= TOTAL_CHAPTERS
                    ? `총 ${TOTAL_CHAPTERS}장 완료`
                    : `다음 장(${currentChapter + 1}장) 이어 쓰기 ➔`}
                </button>
              </div>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-950 border border-slate-800 rounded p-3 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold text-slate-200">
                  🛡️ 직접 작성·변경·외부 원고 저작권 책임 확인
                </span>
                <label
                  onClick={(e) => {
                    if (copyrightChoice !== 'YES') {
                      handleExternalTextFileClickOrChange(e);
                    }
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold ${
                    copyrightChoice === 'NO'
                      ? 'bg-slate-900 text-slate-500 cursor-not-allowed border border-slate-800'
                      : 'cursor-pointer bg-slate-800 hover:bg-slate-700 text-cyan-300'
                  }`}
                >
                  외부 TXT 파일 불러오기
                  <input
                    type="file"
                    accept=".txt,.md"
                    disabled={copyrightChoice === 'NO'}
                    onClick={(e) => {
                      if (copyrightChoice !== 'YES') {
                        handleExternalTextFileClickOrChange(e);
                      }
                    }}
                    onChange={handleExternalTextFileClickOrChange}
                    className="hidden"
                  />
                </label>
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                엔스튜디오의 이용자가 생성한 원고는 얼마든지 수정, 보완이 가능하지만 이용자 본인이 직접 작성 또는 변경한 부분이 저작권 법적 분쟁이 발생하면 이에 대한 전적인 책임은 본인(이용자)에게 있음에 동의하십니까?
              </p>
              <div className="flex items-center gap-4 text-[11px]">
                <label className="flex items-center gap-1.5 cursor-pointer text-emerald-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={copyrightChoice === 'YES'}
                    onChange={(e) => {
                      if (e.target.checked) {
                        recordCopyrightAgreement('화면 내 동의 체크', novelContent);
                      } else {
                        setCopyrightChoice('UNSELECTED');
                      }
                    }}
                  />
                  [ ] 예
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-rose-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={copyrightChoice === 'NO'}
                    onChange={(e) => {
                      if (e.target.checked) {
                        handleSelectNoCopyright();
                      } else {
                        setCopyrightChoice('UNSELECTED');
                      }
                    }}
                  />
                  [ ] 아니오
                </label>
                {copyrightLogs[0] && (
                  <span className="text-slate-500">
                    최근 동의 기록: {copyrightLogs[0].agreedAt} ({copyrightLogs[0].sourceLabel})
                  </span>
                )}
              </div>
            </div>

            <div className="flex justify-between items-center gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">
                  생성된 본문 ({currentChapter}장 · 직접 편집 가능)
                </span>
                {isCurrentChapterConfirmed && (
                  <span className="text-[11px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                    ✓ {currentChapter}장 확정됨
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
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
                  다운로드
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSaveToGoogleDrive(`제${currentChapter}장 원고 (전체 일괄 저장)`);
                  }}
                  disabled={!novelContent.trim() || isDriveSyncing}
                  className="text-xs bg-indigo-800/70 hover:bg-indigo-700 text-indigo-100 border border-indigo-700 px-2.5 py-1 rounded transition disabled:opacity-40"
                >
                  {isDriveSyncing ? '저장 중...' : '내 구글 드라이브에 저장'}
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
                  saveChapterToArchive(currentChapter, nextText, chapterVersion, false);
                }}
                placeholder="생성된 웹소설 본문이 회차별로 자동 저장되며 직접 수정할 수 있습니다."
                className="flex-1 w-full bg-slate-950 border border-slate-800 rounded p-3 text-sm leading-relaxed text-slate-200 resize-none min-h-[260px]"
              />
            )}

            <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] text-slate-400">
                {chapterArchive[currentChapter]?.confirmedAt
                  ? `${currentChapter}장 최종 확정 시각: ${chapterArchive[currentChapter]?.confirmedAt}`
                  : `${currentChapter}장 내용을 다듬은 뒤 [확정]을 누르면 다음 장 생성 기준에 반영됩니다.`}
              </span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleConfirmChapter();
                }}
                disabled={copyrightChoice === 'NO'}
                className={`px-4 py-2 rounded-lg text-xs font-bold transition ${
                  copyrightChoice === 'NO'
                    ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                    : isCurrentChapterConfirmed
                    ? 'bg-emerald-700 text-emerald-100 border border-emerald-500'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {isCurrentChapterConfirmed
                  ? `✓ ${currentChapter}장 확정 완료`
                  : `${currentChapter}장 확정`}
              </button>
            </div>
          </section>
        )}

        {isStageVisible('STORYBOARD') && (
          <section
            onClick={() => setActiveStage('STORYBOARD')}
            className={`${getSectionSpanClass('STORYBOARD')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            <div className="flex justify-between items-center border-b border-slate-800 pb-2 gap-2 flex-wrap">
              <h2 className="font-bold text-blue-400 text-sm sm:text-base">
                2단계: 웹툰 (10컷) 스튜디오
              </h2>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleGenerateStoryboards();
                }}
                disabled={isSbLoading || !novelContent}
                className="bg-blue-600 hover:bg-blue-500 text-xs text-white font-semibold px-3 py-1.5 rounded transition disabled:opacity-40"
              >
                {isSbLoading ? '웹툰 컷 생성 중...' : '웹툰 10컷 구성 ➔'}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1 max-h-[75vh]">
              {storyboards.length === 0 ? (
                <div className="text-center text-slate-500 text-xs py-20">
                  1단계 웹소설 생성 후 [웹툰 10컷 구성]을 클릭해 주세요.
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
                        웹툰 컷 #{sb.sceneNumber}
                      </span>
                      <div className="flex space-x-1.5 flex-wrap gap-y-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleGenerateStoryboardImage(idx);
                          }}
                          disabled={sb.imageStatus === 'GENERATING'}
                          className="bg-indigo-600 hover:bg-indigo-500 px-2 py-0.5 rounded text-[11px] text-white font-medium disabled:opacity-40"
                        >
                          {sb.imageStatus === 'GENERATING' ? '렌더링...' : '🎨 웹툰 컷 생성'}
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSaveToGoogleDrive(`웹툰 컷 #${sb.sceneNumber}`);
                          }}
                          disabled={isDriveSyncing}
                          className="bg-slate-800 hover:bg-slate-700 px-2 py-0.5 rounded text-[11px] text-indigo-200 disabled:opacity-40"
                        >
                          내 구글 드라이브에 저장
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
                          alt={`Webtoon Cut ${sb.sceneNumber}`}
                          className="w-16 h-28 object-cover rounded border border-slate-700"
                        />
                        <div className="text-[11px] text-slate-400 space-y-1">
                          <div className="text-emerald-400 font-semibold">
                            ✓ 웹툰 컷 이미지 생성 완료
                          </div>
                          <div>3단계 숏폼영상 스튜디오 참조 컷으로 연결됨</div>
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
                  3단계: 숏폼영상 스튜디오 (컷 #{currentSceneNumber} ➔ 10초×6클립)
                </h2>
                <p className="text-[11px] text-slate-400">
                  순차 큐(Sequential Queue)로 클립 생성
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
                  웹툰 컷 선택 후 [1~6번 순차 생성 시작]을 클릭해 주세요.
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

                    <div className="flex justify-between items-center pt-1 gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            copyToClipboard(clip.motionPrompt);
                          }}
                          className="text-[11px] bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded text-slate-300"
                        >
                          모션 프롬프트 복사
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSaveToGoogleDrive(`숏폼 클립 #${clip.clipIndex}`);
                          }}
                          disabled={isDriveSyncing}
                          className="text-[11px] bg-indigo-900/70 hover:bg-indigo-800 px-2.5 py-1 rounded text-indigo-100 disabled:opacity-40"
                        >
                          내 구글 드라이브에 저장
                        </button>
                      </div>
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

      {driveNotice && (
        <div className="fixed bottom-4 right-4 z-40 max-w-md bg-indigo-950 border border-indigo-500/80 rounded-lg px-4 py-3 text-xs text-indigo-100 shadow-2xl flex items-start justify-between gap-3">
          <span className="leading-relaxed">{driveNotice}</span>
          <button
            onClick={() => setDriveNotice('')}
            className="text-indigo-300 hover:text-white font-semibold shrink-0"
          >
            닫기
          </button>
        </div>
      )}

      {loadCompleteModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-emerald-600/80 rounded-xl p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-bold text-emerald-300">
                ✅ 불러오기가 완료되었습니다
              </h3>
              <button
                onClick={() => setLoadCompleteModal((prev) => ({ ...prev, isOpen: false }))}
                className="text-xs text-slate-400 hover:text-white px-2 py-0.5 rounded"
              >
                닫기
              </button>
            </div>

            <div className="space-y-2 text-sm text-slate-200 leading-relaxed">
              <p className="font-semibold text-white">
                불러오기가 완료되었습니다.
              </p>
              <p className="text-xs text-slate-300">
                {loadCompleteModal.detailMessage}
              </p>
              <div className="bg-slate-950 border border-slate-800 rounded p-2.5 text-[11px] text-slate-300 space-y-1">
                <div>
                  <span className="text-slate-400">프로젝트 키:</span>{' '}
                  <span className="font-mono text-amber-300">{loadCompleteModal.projectKey}</span>
                </div>
                <div>
                  <span className="text-slate-400">현재 회차:</span> 제{loadCompleteModal.chapterNum}장
                </div>
                <div>
                  <span className="text-slate-400">폴더 캐시 상태:</span> {loadCompleteModal.folderInfo}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                onClick={() => setLoadCompleteModal((prev) => ({ ...prev, isOpen: false }))}
                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold px-4 py-2 rounded-lg transition"
              >
                확인
              </button>
            </div>
          </div>
        </div>
      )}

      {showCopyrightModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-amber-600/70 rounded-xl p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-amber-300">
              🛡️ 직접 작성·변경·외부 원고 저작권 법적 책임 확인
            </h3>
            <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
              엔스튜디오의 이용자가 생성한 원고는 얼마든지 수정, 보완이 가능하지만 이용자 본인이 직접 작성 또는 변경한 부분이 저작권 법적 분쟁이 발생하면 이에 대한 전적인 책임은 본인(이용자)에게 있음에 동의하십니까?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => handleConfirmCopyrightModal('NO')}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-rose-300 border border-rose-800/60 text-xs font-semibold"
              >
                [ ] 아니오
              </button>
              <button
                onClick={() => handleConfirmCopyrightModal('YES')}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                [ ] 예
              </button>
            </div>
          </div>
        </div>
      )}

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
              {modalState.authUrl && (
                <a
                  href={modalState.authUrl}
                  className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold px-3.5 py-2 rounded-lg transition"
                >
                  ☁️ 구글 드라이브 연결하기
                </a>
              )}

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
