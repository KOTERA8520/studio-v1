'use client';

import React, { useState, useEffect, useRef } from 'react';
import { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';
import DaChatWidget from '@/components/DaChatWidget';
import { StoryboardPanel } from '@/components/StoryboardPanel';
import { EnsChargeModal } from '@/components/EnsChargeModal';
import { ShortformStudioPanel } from '@/components/shortform/ShortformStudioPanel';
import {
  collectProjectConfirmedWebtoonImages,
  type ProjectWebtoonCoverItem,
} from '@/lib/projectWebtoonCovers';
const STORAGE_KEY = 'N_STUDIO_PROJECT_HUB_V1';
const LAST_EMAIL_KEY = 'N_STUDIO_LAST_EMAIL_V1';

function wipeAllStudioBrowserData(nextEmailToKeep?: string) {
  if (typeof window === 'undefined') return;
  try {
    for (let i = window.localStorage.length - 1; i >= 0; i -= 1) {
      const k = window.localStorage.key(i);
      if (!k) continue;
      if (k.startsWith('N_STUDIO_') || k.startsWith('nstudio_')) {
        window.localStorage.removeItem(k);
      }
    }
    if (nextEmailToKeep) {
      window.localStorage.setItem(LAST_EMAIL_KEY, nextEmailToKeep);
    }
  } catch {
    // ignore storage error
  }
  try {
    if (window.indexedDB) {
      window.indexedDB.deleteDatabase('nstudio_storyboard_snapshots_v1');
    }
  } catch {
    // ignore idb error
  }
}
const TOTAL_CHAPTERS = 30;
const HOME_URL = 'https://ai.kotera.or.kr';
const MAX_GENRE_SELECTION = 4;
const MAX_PROJECTS = 20;
const PROJECTS_PER_ROW = 5;
const MAX_CHARACTERS = 10;
const EDIT_GUIDE_NOTICE =
  "추천된 내용은 직접 수정/편집 후 '확정'할 수 있습니다";
const CHARACTER_EDIT_NOTICE =
  '이름·항목 직접 수정 가능. 단, 확정된 이야기(장)은 변경사항이 적용 불가';
const VARS_LOCAL_KEY = 'N_STUDIO_AUTHOR_VARS_LOCAL_V1';
const VARS_SEL_PREFIX = 'N_STUDIO_VARS_SEL_';

interface VariableNoteItem {
  id: string;
  authorId: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

function getVarSelStorageKey(projectId: string | null, chapter: number): string {
  return `${VARS_SEL_PREFIX}${projectId || 'default'}_CH${chapter}`;
}

type ActiveStage = 'NOVEL' | 'STORYBOARD' | 'VIDEO';
type ViewLayoutMode = 'SINGLE' | 'SPLIT_2' | 'SPLIT_3';
type Split2PairMode = 'NOVEL_STORYBOARD' | 'NOVEL_VIDEO' | 'STORYBOARD_VIDEO';
type ExportFormat = 'TXT' | 'MD';
type ChangeTargetType = 'GENRE' | 'WORLD_CHAR' | 'OUTLINE';
type PendingScopeAction =
  | { type: 'GENRE_TOGGLE'; nextGenres: string[] }
  | { type: 'WORLD_SELECT'; packageId: string; expandId: string | null }
  | { type: 'WORLD_REGENERATE' }
  | { type: 'OUTLINE_REGENERATE'; isRegenerate: boolean };

interface DriveApiJsonResponse {
  success?: boolean;
  needAuth?: boolean;
  authUrl?: string;
  error?: string;
  detail?: string;
  projects?: DriveProjectListItem[];
  snapshot?: Record<string, any>;
  projectTitle?: string;
  folderPath?: string;
  parentFolderName?: string;
  folderName?: string;
  fileName?: string;
}

interface GenerateApiJsonResponse {
  success?: boolean;
  error?: string;
  detail?: string;
  modelUsed?: string;
  data?: any;
}

interface GenreOptionItem {
  id: string;
  label: string;
  description: string;
}

interface GenreGroupItem {
  category: string;
  items: GenreOptionItem[];
}

const GENRE_GROUPS: GenreGroupItem[] = [
  {
    category: '액션 · 범죄 · 스릴러 계열',
    items: [
      {
        id: 'noir',
        label: '느와르 (Noir)',
        description:
          '어둡고 비관적인 분위기 속에서 범죄, 배신, 폭력, 도덕적 모호함을 다룹니다. (예: 첩보 느와르, 범죄 느와르)',
      },
      {
        id: 'espionage',
        label: '첩보 / 스파이 (Espionage / Spy)',
        description: '국가 간의 정보전, 요원들의 비밀 임무와 배신을 그립니다.',
      },
      {
        id: 'superhero',
        label: '히어로 / 슈퍼히어로 (Superhero)',
        description:
          '초인적인 능력을 가진 영웅이 악당과 싸우며 세상을 구하는 이야기입니다.',
      },
      {
        id: 'wuxia',
        label: '무협 / 마셜아츠 (Martial Arts / Wuxia)',
        description:
          '동양의 무술, 강호의 의리와 복수, 화려한 검술 액션을 다룹니다.',
      },
      {
        id: 'disaster',
        label: '재난 (Disaster)',
        description:
          '지진, 쓰나미, 바이러스, 테러 등 거대한 재앙 속에서의 생존을 그립니다.',
      },
      {
        id: 'survival',
        label: '서바이벌 / 데스게임 (Survival / Death Game)',
        description:
          '극한의 환경이나 목숨을 건 게임 속에서 살아남기 위해 사투를 벌입니다.',
      },
      {
        id: 'psychological_thriller',
        label: '심리 스릴러 (Psychological Thriller)',
        description:
          '물리적 폭력보다 인물의 불안정한 심리, 정신적 압박, 두뇌 싸움에 집중합니다.',
      },
      {
        id: 'legal',
        label: '법정 (Legal / Courtroom)',
        description:
          '변호사, 검사, 판사를 중심으로 재판 과정과 진실 공방을 다룹니다.',
      },
      {
        id: 'occult',
        label: '오컬트 / 초자연 (Occult / Supernatural)',
        description:
          '악마, 퇴마(엑소시즘), 주술, 심령 현상 등 초자연적 공포를 다룹니다.',
      },
      {
        id: 'slasher',
        label: '슬래셔 (Slasher)',
        description:
          '연쇄 살인마가 흉기 등을 이용해 다수의 인물을 잔혹하게 살해하는 공포 하위 장르입니다.',
      },
      {
        id: 'zombie_apocalypse',
        label: '좀비 / 아포칼립스 (Zombie / Post-Apocalypse)',
        description:
          '감염병으로 인한 좀비 창궐이나 문명 멸망 이후의 세계를 그립니다.',
      },
    ],
  },
  {
    category: '드라마 · 로맨스 · 코미디 계열',
    items: [
      {
        id: 'romcom',
        label: '로맨틱 코미디 (Rom-Com)',
        description:
          '로맨스와 코미디가 결합하여 유쾌하고 설레는 연애 과정을 그립니다.',
      },
      {
        id: 'human_drama',
        label: '휴먼 드라마 (Human Drama)',
        description:
          '평범한 사람들의 따뜻한 일상, 가족애, 우정, 성장을 잔잔하게 담아냅니다.',
      },
      {
        id: 'coming_of_age',
        label: '성장 / 청춘 (Coming-of-Age / Youth)',
        description:
          '청소년기나 청년기의 방황, 첫사랑, 꿈과 성장통을 그립니다.',
      },
      {
        id: 'family',
        label: '가족 (Family)',
        description:
          '세대 간의 갈등, 화해, 가족 구성원 간의 유대감을 중심으로 합니다.',
      },
      {
        id: 'black_comedy',
        label: '블랙 코미디 (Black Comedy)',
        description:
          '죽음, 전쟁, 사회 부조리 등 무겁고 어두운 주제를 냉소적이고 비꼬는 유머로 풀어냅니다.',
      },
      {
        id: 'slapstick',
        label: '슬랩스틱 (Slapstick)',
        description:
          '과장된 몸짓, 넘어짐, 물리적 해프닝 등 시각적인 웃음을 유발합니다.',
      },
      {
        id: 'sitcom',
        label: '시트콤 (Sitcom)',
        description:
          '시추에이션 코미디의 줄임말로, 고정된 배경과 인물들이 매회 새로운 에피소드로 웃음을 줍니다.',
      },
      {
        id: 'melodrama',
        label: '막장 / 치정 (Soap Opera / Melodrama)',
        description:
          '출생의 비밀, 불륜, 복수 등 극단적이고 자극적인 갈등 구조를 특징으로 합니다.',
      },
    ],
  },
  {
    category: '시대 · 전문직 · 특수 배경 계열',
    items: [
      {
        id: 'historical',
        label: '사극 / 역사 (Historical / Period Drama)',
        description:
          '실제 역사적 사건이나 과거 시대를 배경으로 합니다. (정통 사극, 퓨전 사극, 대체 역사 등)',
      },
      {
        id: 'biography',
        label: '전기 / 실화 (Biography / Biopic)',
        description:
          '실존 인물의 일대기나 실제 일어났던 사건을 바탕으로 제작됩니다.',
      },
      {
        id: 'war',
        label: '전쟁 (War)',
        description:
          '실제 전쟁이나 가상의 전투를 배경으로 군인들의 사투와 전쟁의 참상을 그립니다.',
      },
      {
        id: 'western',
        label: '서부극 (Western)',
        description:
          '19세기 미국 서부 개척 시대를 배경으로 총잡이, 보안관, 무법자의 이야기를 다룹니다.',
      },
      {
        id: 'medical',
        label: '의학 / 메디컬 (Medical)',
        description:
          '병원을 배경으로 의사들의 수술, 환자 치료, 병원 내 권력 다툼을 다룹니다.',
      },
      {
        id: 'workplace',
        label: '오피스 / 직장 (Workplace / Office)',
        description:
          '회사나 특정 조직 내 직장인들의 애환, 프로젝트 성공기, 사내 정치를 다룹니다.',
      },
      {
        id: 'sports',
        label: '스포츠 (Sports)',
        description:
          '특정 스포츠 종목의 선수나 팀이 겪는 훈련, 경기, 승리와 좌절을 다룹니다.',
      },
      {
        id: 'musical',
        label: '음악 / 뮤지컬 (Music / Musical)',
        description:
          '노래와 춤이 서사의 핵심을 이루거나, 음악가의 삶을 다룹니다.',
      },
      {
        id: 'culinary',
        label: '요리 / 미식 (Culinary / Food)',
        description:
          '음식, 셰프, 식당을 중심으로 요리의 과정과 맛을 통한 감동을 전달합니다.',
      },
      {
        id: 'road_movie',
        label: '로드무비 (Road Movie)',
        description:
          '주인공이 길 위를 여행하며 겪는 사건과 내면의 변화를 따라가는 형식입니다.',
      },
    ],
  },
  {
    category: 'SF · 판타지 세부 계열',
    items: [
      {
        id: 'cyberpunk',
        label: '사이버펑크 (Cyberpunk)',
        description:
          '첨단 과학 기술이 발달했지만 사회적으로는 피폐하고 억압적인 근미래를 그립니다.',
      },
      {
        id: 'steampunk',
        label: '스팀펑크 (Steampunk)',
        description:
          '증기기관 등 19세기 산업혁명 시대의 기술이 극도로 발달한 가상의 세계관입니다.',
      },
      {
        id: 'space_opera',
        label: '스페이스 오페라 (Space Opera)',
        description:
          '광활한 우주를 무대로 행성 간의 전쟁, 모험, 대서사시를 펼칩니다.',
      },
      {
        id: 'urban_fantasy',
        label: '어반 판타지 (Urban Fantasy)',
        description:
          '현대의 평범한 도시를 배경으로 마법, 뱀파이어, 도깨비 등 초자연적 존재가 공존하는 이야기입니다.',
      },
      {
        id: 'dark_fantasy',
        label: '다크 판타지 (Dark Fantasy)',
        description:
          '판타지 세계관에 공포, 잔혹함, 비극적이고 어두운 분위기를 결합한 장르입니다.',
      },
      {
        id: 'time_loop',
        label: '타임슬립 / 루프물 (Time Slip / Time Loop)',
        description:
          '과거·미래로의 시간 이동이나 특정 시간이 무한 반복되는 설정을 활용합니다.',
      },
      {
        id: 'isekai',
        label: '이세계 / 환생물 (Isekai / Reincarnation)',
        description:
          '주인공이 전혀 다른 차원의 세계로 넘어가거나 다른 인물로 다시 태어나는 설정입니다.',
      },
    ],
  },
];

const ALL_GENRE_ITEMS: GenreOptionItem[] = GENRE_GROUPS.flatMap((g) => g.items);

const NON_NAME_WORDS = new Set([
  '붉은',
  '푸른',
  '검은',
  '하얀',
  '달이',
  '해가',
  '뜨는',
  '지는',
  '시간',
  '순간',
  '바람',
  '그림자',
  '세상',
  '운명',
  '비밀',
  '복수',
  '회귀',
  '주인공',
  '등장인물',
  '주요',
  '인물',
  '시트',
  '목차',
  '장면',
  '사건',
  '전개',
  '결과',
  '현실',
  '미래',
  '과거',
]);

interface ChapterOutlineItem {
  chapter: number;
  title: string;
  summary: string;
}

interface AppliedVariableLog {
  id: string;
  title: string;
  directive: string;
  appliedAt: string;
  version: number;
}

interface ChapterArchiveEntry {
  content: string;
  version: number;
  updatedAt: string;
  confirmed?: boolean;
  confirmedAt?: string;
  appliedVariables?: AppliedVariableLog[];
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

interface DriveProjectListItem {
  fileId: string;
  fileName: string;
  folderId: string;
  folderName: string;
  folderPath: string;
  projectTitle: string;
  savedAt: string;
  modifiedTime: string;
  currentChapter: number;
  outlineCount: number;
  fileLabel: string;
}

interface ProjectWorkspaceData {
  id: string;
  title: string;
  lastUsedAt: number;
  selectedTier: ModelTier;
  activeStage: ActiveStage;
  viewLayout: ViewLayoutMode;
  split2Pair: Split2PairMode;
  selectedGenres: string[];
  genre: string;
  protagonist: string;
  ifVariable: string;
  outlineIntent: string;
  outlineList: ChapterOutlineItem[];
  confirmedOutlineSnapshot: ChapterOutlineItem[];
  outlineVersion: number;
  showOutlineList: boolean;
  isOutlineConfirmed: boolean;
  worldCharPackages: WorldCharacterPackage[];
  expandedPackageId: string | null;
  selectedPackageId: string | null;
  isWorldCharConfirmed: boolean;
  seriesTitleCandidates: string[];
  selectedSeriesTitle: string;
  customTitleInput: string;
  isCustomTitleMode: boolean;
  isSeriesTitleConfirmed: boolean;
  currentChapter: number;
  chapterVersion: number;
  novelContent: string;
  chapterArchive: Record<number, ChapterArchiveEntry>;
  copyrightChoice: 'UNSELECTED' | 'YES' | 'NO';
  copyrightLogs: CopyrightConsentLog[];
  storyboards: StoryboardItem[];
  selectedSceneIdx: number;
  videoClipsByScene: Record<number, VideoClipUnit[]>;
  storyboardChapter?: number;
  shortformChapter?: number;
  shortformPromptsByChapter?: Record<number, { clips: any[]; confirmed?: boolean; confirmedAt?: string; updatedAt?: string }>;
}

interface DeleteConfirmModalState {
  isOpen: boolean;
  projectId: string;
  projectTitle: string;
}

interface CharacterDeleteConfirmModalState {
  isOpen: boolean;
  pkgId: string;
  charIdx: number;
  charName: string;
}

interface ChangeScopeModalState {
  isOpen: boolean;
  target: ChangeTargetType | null;
  heading: string;
  pendingAction?: PendingScopeAction;
}

interface FriendlyModalState {
  isOpen: boolean;
  title: string;
  message: string;
  detailMessage?: string;
  suggestedTiers: ModelTier[];
  retryAction: ((overrideTier?: ModelTier) => Promise<void> | void) | null;
  authUrl?: string | null;
  authButtonLabel?: string | null;
  actionButtonLabel?: string | null;
  onActionButtonClick?: (() => void) | null;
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

function createBlankProject(id?: string): ProjectWorkspaceData {
  return {
    id: id || `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: '무제',
    lastUsedAt: Date.now(),
    selectedTier: 'FLASH',
    activeStage: 'NOVEL',
    viewLayout: 'SINGLE',
    split2Pair: 'NOVEL_STORYBOARD',
    selectedGenres: [],
    genre: '',
    protagonist: '',
    ifVariable: '',
    outlineIntent: '',
    outlineList: [],
    confirmedOutlineSnapshot: [],
    outlineVersion: 0,
    showOutlineList: true,
    isOutlineConfirmed: false,
    worldCharPackages: [],
    expandedPackageId: null,
    selectedPackageId: null,
    isWorldCharConfirmed: false,
    seriesTitleCandidates: [],
    selectedSeriesTitle: '',
    customTitleInput: '',
    isCustomTitleMode: false,
    isSeriesTitleConfirmed: false,
    currentChapter: 1,
    chapterVersion: 1,
    novelContent: '',
    chapterArchive: {},
    copyrightChoice: 'UNSELECTED',
    copyrightLogs: [],
    storyboards: [],
    selectedSceneIdx: 0,
    videoClipsByScene: {},
    shortformPromptsByChapter: {},
  };
}

function hasKoreanBatchim(word: string): boolean {
  const cleaned = (word || '').trim();
  if (!cleaned) return false;
  const code = cleaned.charCodeAt(cleaned.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 !== 0;
}

function hasKoreanRieulBatchim(word: string): boolean {
  const cleaned = (word || '').trim();
  if (!cleaned) return false;
  const code = cleaned.charCodeAt(cleaned.length - 1);
  if (code < 0xac00 || code > 0xd7a3) return false;
  return (code - 0xac00) % 28 === 8;
}

function replaceNameWithKoreanParticles(
  text: string,
  oldName: string,
  newName: string
): { text: string; count: number } {
  const cleanOld = (oldName || '').trim();
  const cleanNew = (newName || '').trim();
  if (!text || cleanOld.length < 2 || !cleanNew || cleanOld === cleanNew) {
    return { text, count: 0 };
  }
  const batchim = hasKoreanBatchim(cleanNew);
  const rieul = hasKoreanRieulBatchim(cleanNew);
  const particlePairs: Array<[string, string, string]> = [
    ['이에요', '예요', batchim ? '이에요' : '예요'],
    ['으로서', '로서', batchim && !rieul ? '으로서' : '로서'],
    ['이랑', '랑', batchim ? '이랑' : '랑'],
    ['으로', '로', batchim && !rieul ? '으로' : '로'],
    ['이', '가', batchim ? '이' : '가'],
    ['은', '는', batchim ? '은' : '는'],
    ['을', '를', batchim ? '을' : '를'],
    ['과', '와', batchim ? '과' : '와'],
    ['아', '야', batchim ? '아' : '야'],
  ];

  let result = '';
  let cursor = 0;
  let count = 0;
  while (cursor < text.length) {
    const idx = text.indexOf(cleanOld, cursor);
    if (idx === -1) {
      result += text.slice(cursor);
      break;
    }
    result += text.slice(cursor, idx) + cleanNew;
    let nextPos = idx + cleanOld.length;
    const tail = text.slice(nextPos);
    for (const [withB, withoutB, replacement] of particlePairs) {
      const matched = tail.startsWith(withB)
        ? withB
        : tail.startsWith(withoutB)
        ? withoutB
        : '';
      if (matched) {
        const afterChar = tail[matched.length] || '';
        if (!afterChar || !/[가-힣]/.test(afterChar)) {
          result += replacement;
          nextPos += matched.length;
          break;
        }
      }
    }
    cursor = nextPos;
    count += 1;
  }
  return { text: result, count };
}

function snapshotCharNames(pkgs: WorldCharacterPackage[]): Record<string, string> {
  const map: Record<string, string> = {};
  pkgs.forEach((p) => {
    (p.characters || []).forEach((c, idx) => {
      map[`${p.id}::${idx}`] = (c.name || '').trim();
    });
  });
  return map;
}

function createManualCharacterSlot(indexNumber: number): CharacterProfile {
  return {
    name: `인물 ${indexNumber}`,
    role: '조연/주요 인물',
    ageGender: '미상',
    job: '서사 역할',
    appearanceAndExpression: '',
    personality: '',
    tasteAndDesire: '',
  };
}

function resolveProjectDisplayTitle(proj: Partial<ProjectWorkspaceData>): string {
  const explicitTitle = (proj.selectedSeriesTitle || '').trim();
  if (explicitTitle) return explicitTitle;
  const customTitle = (proj.customTitleInput || '').trim();
  if (customTitle) return customTitle;
  const rawTitle = (proj.title || '').trim();
  if (rawTitle && rawTitle !== '무제') return rawTitle;
  return '무제';
}

function buildCopiedTitle(baseTitle: string): string {
  const cleaned = (baseTitle || '무제').trim() || '무제';
  if (cleaned.endsWith(' 복사')) {
    return `${cleaned} 2`;
  }
  return `${cleaned} 복사`;
}

function cloneProjectForCopy(source: ProjectWorkspaceData): ProjectWorkspaceData {
  const nextTitle = buildCopiedTitle(resolveProjectDisplayTitle(source));
  return {
    ...JSON.parse(JSON.stringify(source)),
    id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: nextTitle,
    selectedSeriesTitle: nextTitle,
    customTitleInput: nextTitle,
    lastUsedAt: Date.now(),
  };
}

function buildGenreDetailContext(labels: string[]): string {
  const list = Array.isArray(labels) ? labels.filter(Boolean) : [];
  if (list.length === 0) return '';
  return list
    .map((label) => {
      const matched = ALL_GENRE_ITEMS.find((item) => item.label === label);
      return matched ? `- ${matched.label}: ${matched.description}` : `- ${label}`;
    })
    .join('\n');
}

function parseGenresFromString(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  const tokens = raw
    .split(/[,/·|]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const matched: string[] = [];
  for (const tok of tokens) {
    const exact = ALL_GENRE_ITEMS.find((g) => g.label === tok);
    if (exact && !matched.includes(exact.label)) {
      matched.push(exact.label);
      if (matched.length >= MAX_GENRE_SELECTION) break;
      continue;
    }
    const partial = ALL_GENRE_ITEMS.find(
      (g) =>
        g.label.toLowerCase().includes(tok.toLowerCase()) ||
        tok.toLowerCase().includes(g.label.split(' (')[0].toLowerCase())
    );
    if (partial && !matched.includes(partial.label)) {
      matched.push(partial.label);
      if (matched.length >= MAX_GENRE_SELECTION) break;
    }
  }

  return matched.length > 0 ? matched : [tokens.slice(0, MAX_GENRE_SELECTION).join(', ')];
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
    return 'ULTRA 호출 중 지연 또는 한도 응답이 발생했습니다. 다시 시도하거나 PRO·FLASH 전환을 선택할 수 있습니다.';
  }
  if (tier === 'PRO') {
    return 'PRO 호출 중 지연 또는 한도 응답이 발생했습니다. 다시 시도하거나 FLASH 전환을 선택할 수 있습니다.';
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

function parseCharactersFromBulkText(
  rawText: string,
  existingChars: CharacterProfile[]
): CharacterProfile[] {
  const parsedChars: CharacterProfile[] = [];
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let current: CharacterProfile | null = null;

  const commitCurrent = () => {
    if (!current) return;
    const trimmedName = current.name.trim();
    if (!trimmedName || NON_NAME_WORDS.has(trimmedName)) {
      current = null;
      return;
    }
    parsedChars.push({
      name: trimmedName,
      role: current.role.trim() || '등장인물',
      ageGender: current.ageGender.trim() || '미상',
      job: current.job.trim() || '서사 인물',
      appearanceAndExpression: current.appearanceAndExpression.trim(),
      personality: current.personality.trim(),
      tasteAndDesire: current.tasteAndDesire.trim(),
    });
    current = null;
  };

  for (const line of lines) {
    const charHeaderMatch = line.match(
      /^(?:인물\s*\d+|캐릭터\s*\d+|등장인물\s*\d+|이름)\s*[:：\-|]?\s*(.*)$/i
    );
    const roleMatch = line.match(/^(?:역할|포지션)\s*[:：\-]\s*(.+)$/i);
    const ageGenderMatch = line.match(/^(?:나이\s*\/\s*성별|나이|성별)\s*[:：\-]\s*(.+)$/i);
    const jobMatch = line.match(/^(?:직업|신분)\s*[:：\-]\s*(.+)$/i);
    const appearanceMatch = line.match(
      /^(?:외형\s*\/\s*표정|외형|표정)\s*[:：\-]\s*(.+)$/i
    );
    const personalityMatch = line.match(/^(?:성격)\s*[:：\-]\s*(.+)$/i);
    const desireMatch = line.match(
      /^(?:취향\s*\/\s*욕망|취향|욕망|목표)\s*[:：\-]\s*(.+)$/i
    );

    if (charHeaderMatch && charHeaderMatch[1].trim()) {
      commitCurrent();
      const firstSegment = charHeaderMatch[1].trim();
      const parts = firstSegment.split(/\s*\|\s*|\s*\/\s*/);
      current = {
        name: parts[0]?.trim() || `인물 ${parsedChars.length + 1}`,
        role: parts[1]?.trim() || '등장인물',
        ageGender: parts[2]?.trim() || '미상',
        job: parts[3]?.trim() || '서사 인물',
        appearanceAndExpression: '',
        personality: '',
        tasteAndDesire: '',
      };
    } else if (roleMatch && current) {
      current.role = roleMatch[1].trim();
    } else if (ageGenderMatch && current) {
      current.ageGender = ageGenderMatch[1].trim();
    } else if (jobMatch && current) {
      current.job = jobMatch[1].trim();
    } else if (appearanceMatch && current) {
      current.appearanceAndExpression = appearanceMatch[1].trim();
    } else if (personalityMatch && current) {
      current.personality = personalityMatch[1].trim();
    } else if (desireMatch && current) {
      current.tasteAndDesire = desireMatch[1].trim();
    } else if (line.includes('|')) {
      commitCurrent();
      const cols = line.split('|').map((c) => c.trim());
      if (cols[0] && !NON_NAME_WORDS.has(cols[0])) {
        parsedChars.push({
          name: cols[0],
          role: cols[1] || '등장인물',
          ageGender: cols[2] || '미상',
          job: cols[3] || '서사 인물',
          appearanceAndExpression: cols[4] || '',
          personality: cols[5] || '',
          tasteAndDesire: cols[6] || '',
        });
      }
    } else if (current) {
      current.personality = [current.personality, line].filter(Boolean).join(' ');
    } else {
      const nameOnly = line.split(/[,/]/)[0].trim();
      if (nameOnly && !NON_NAME_WORDS.has(nameOnly)) {
        parsedChars.push({
          name: nameOnly,
          role: '등장인물',
          ageGender: '미상',
          job: '서사 인물',
          appearanceAndExpression: '',
          personality: line,
          tasteAndDesire: '',
        });
      }
    }
  }

  commitCurrent();

  if (parsedChars.length === 0) return existingChars;
  return parsedChars.slice(0, MAX_CHARACTERS);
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
  const characterLines: string[] = [];
  let inCharacterSection = false;

  for (const line of lines) {
    if (/^(등장인물|캐릭터\s*목록|인물\s*시트|캐릭터\s*시트)\s*[:：]?$/i.test(line)) {
      inCharacterSection = true;
      continue;
    }

    const labeled = line.match(
      /^(세트명|제목|세계관\s*제목|시대|배경\s*\/\s*환경|배경|환경|가치관|추구\s*\/\s*규칙|추구|규칙)\s*[:：\-]\s*(.+)$/i
    );

    if (labeled && !inCharacterSection) {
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
    } else if (
      inCharacterSection ||
      /^(이름|인물\s*\d+|캐릭터\s*\d+|역할|나이\s*\/\s*성별|직업|외형\s*\/\s*표정|성격|취향\s*\/\s*욕망)\s*[:：\-]/i.test(
        line
      )
    ) {
      inCharacterSection = true;
      characterLines.push(line);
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

  if (characterLines.length > 0) {
    patch.characters = parseCharactersFromBulkText(
      characterLines.join('\n'),
      currentPkg.characters
    );
  }

  return patch;
}

function buildFallbackCharacterFromSetting(
  protagonistSetting: string,
  genre: string
): CharacterProfile {
  const cleanedSetting = (protagonistSetting || '').trim();
  const explicitMatch = cleanedSetting.match(
    /(?:이름은|주인공은|인물은)\s*([가-힣]{2,4})/
  );
  const candidate = explicitMatch?.[1] || '';
  const name =
    candidate && !NON_NAME_WORDS.has(candidate) ? candidate : '주인공';

  return {
    name,
    role: '주인공',
    ageGender: '서사 중심 인물',
    job: genre || '핵심 서사 인물',
    appearanceAndExpression: cleanedSetting,
    personality: '',
    tasteAndDesire: '',
  };
}

function sanitizeCharacterProfiles(
  rawList: any[],
  fallbackMain: CharacterProfile
): CharacterProfile[] {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return [fallbackMain];
  }

  const cleaned: CharacterProfile[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const rawName = String(item.name || '').trim();
    if (!rawName || NON_NAME_WORDS.has(rawName)) continue;

    cleaned.push({
      name: rawName,
      role: String(item.role || '등장인물').trim(),
      ageGender: String(item.ageGender || '미상').trim(),
      job: String(item.job || '서사 인물').trim(),
      appearanceAndExpression: String(item.appearanceAndExpression || '').trim(),
      personality: String(item.personality || '').trim(),
      tasteAndDesire: String(item.tasteAndDesire || '').trim(),
    });
  }

  return cleaned.length > 0 ? cleaned.slice(0, MAX_CHARACTERS) : [fallbackMain];
}

function normalizeProjectData(raw: any): ProjectWorkspaceData {
  const base = createBlankProject(raw?.id);
  if (!raw || typeof raw !== 'object') return base;

  const selectedGenres = Array.isArray(raw.selectedGenres)
    ? raw.selectedGenres.slice(0, MAX_GENRE_SELECTION)
    : typeof raw.genre === 'string' && raw.genre.trim()
    ? parseGenresFromString(raw.genre)
    : [];

  const genreText =
    typeof raw.genre === 'string' && raw.genre.trim()
      ? raw.genre
      : selectedGenres.join(', ');

  const protagonistText =
    typeof raw.protagonist === 'string' ? raw.protagonist : '';

  const fallbackMain = buildFallbackCharacterFromSetting(protagonistText, genreText);
  const packages: WorldCharacterPackage[] = Array.isArray(raw.worldCharPackages)
    ? raw.worldCharPackages.map((pkg: any, idx: number) => ({
        id: String(pkg?.id || `pkg-${idx + 1}`),
        title: String(pkg?.title || `통합 세트 #${idx + 1}`),
        era: String(pkg?.era || ''),
        environment: String(pkg?.environment || ''),
        valuesAndEthos: String(pkg?.valuesAndEthos || ''),
        goalAndRule: String(pkg?.goalAndRule || ''),
        characters: sanitizeCharacterProfiles(pkg?.characters, fallbackMain),
      }))
    : [];

  const merged: ProjectWorkspaceData = {
    ...base,
    ...raw,
    id: String(raw.id || base.id),
    lastUsedAt: typeof raw.lastUsedAt === 'number' ? raw.lastUsedAt : Date.now(),
    selectedTier: raw.selectedTier || 'FLASH',
    activeStage: raw.activeStage || 'NOVEL',
    viewLayout: raw.viewLayout || 'SINGLE',
    split2Pair: raw.split2Pair || 'NOVEL_STORYBOARD',
    selectedGenres,
    genre: genreText,
    protagonist: protagonistText,
    ifVariable: typeof raw.ifVariable === 'string' ? raw.ifVariable : '',
    outlineIntent: typeof raw.outlineIntent === 'string' ? raw.outlineIntent : '',
    outlineList: Array.isArray(raw.outlineList) ? raw.outlineList : [],
    confirmedOutlineSnapshot: Array.isArray(raw.confirmedOutlineSnapshot)
      ? raw.confirmedOutlineSnapshot
      : [],
    outlineVersion: typeof raw.outlineVersion === 'number' ? raw.outlineVersion : 0,
    showOutlineList:
      typeof raw.showOutlineList === 'boolean' ? raw.showOutlineList : true,
    isOutlineConfirmed: Boolean(raw.isOutlineConfirmed),
    worldCharPackages: packages,
    expandedPackageId:
      typeof raw.expandedPackageId === 'string' || raw.expandedPackageId === null
        ? raw.expandedPackageId
        : null,
    selectedPackageId:
      typeof raw.selectedPackageId === 'string' || raw.selectedPackageId === null
        ? raw.selectedPackageId
        : null,
    isWorldCharConfirmed: Boolean(raw.isWorldCharConfirmed),
    seriesTitleCandidates: Array.isArray(raw.seriesTitleCandidates)
      ? raw.seriesTitleCandidates
      : [],
    selectedSeriesTitle:
      typeof raw.selectedSeriesTitle === 'string' ? raw.selectedSeriesTitle : '',
    customTitleInput:
      typeof raw.customTitleInput === 'string' ? raw.customTitleInput : '',
    isCustomTitleMode: Boolean(raw.isCustomTitleMode),
    isSeriesTitleConfirmed: Boolean(raw.isSeriesTitleConfirmed),
    currentChapter:
      typeof raw.currentChapter === 'number' ? raw.currentChapter : 1,
    chapterVersion:
      typeof raw.chapterVersion === 'number' ? raw.chapterVersion : 1,
    novelContent: typeof raw.novelContent === 'string' ? raw.novelContent : '',
    chapterArchive:
      raw.chapterArchive && typeof raw.chapterArchive === 'object'
        ? raw.chapterArchive
        : {},
    copyrightChoice:
      raw.copyrightChoice === 'YES' || raw.copyrightChoice === 'NO'
        ? raw.copyrightChoice
        : 'UNSELECTED',
    copyrightLogs: Array.isArray(raw.copyrightLogs) ? raw.copyrightLogs : [],
    storyboards: Array.isArray(raw.storyboards) ? raw.storyboards : [],
    selectedSceneIdx:
      typeof raw.selectedSceneIdx === 'number' ? raw.selectedSceneIdx : 0,
    videoClipsByScene:
      raw.videoClipsByScene && typeof raw.videoClipsByScene === 'object'
        ? raw.videoClipsByScene
        : {},
  };

  merged.shortformPromptsByChapter = raw.shortformPromptsByChapter && typeof raw.shortformPromptsByChapter === 'object' ? raw.shortformPromptsByChapter : {};
  merged.title = resolveProjectDisplayTitle(merged);
  return merged;
}

export default function OneStopStudioPage() {
  const [subdomainRoute, setSubdomainRoute] = useState<'BOT' | 'NOAH' | 'MAIN' | null>(null);

  useEffect(() => {
    const hostname = window.location.hostname.toLowerCase();
    if (hostname === 'noah.kotera.or.kr') {
      setSubdomainRoute('NOAH');
      document.title = 'KOTERA 최고 전략 사령부 | (사)한국기술개발협회';
    } else if (hostname === 'bot.kotera.or.kr') {
      setSubdomainRoute('BOT');
      document.title = 'AI기업R&D지도사 도우미 | (사)한국기술개발협회';
    } else {
      setSubdomainRoute('MAIN');
    }
  }, []);

  if (subdomainRoute === null) {
    return <div className="min-h-screen bg-slate-950" />;
  }

  if (subdomainRoute === 'NOAH') {
    return (
      <main className="fixed inset-0 w-full h-full bg-slate-950 z-50">
        <iframe src="/noah" className="w-full h-full border-0" title="KOTERA 최고 전략 사령부" />
      </main>
    );
  }

  if (subdomainRoute === 'BOT') {
    return (
      <main className="fixed inset-0 w-full h-full bg-slate-900 z-50">
        <iframe src="/kotera-widget" className="w-full h-full border-0" title="AI기업R&D지도사 도우미" />
      </main>
    );
  }

  return <StudioMainContent />;
}

type TtsMoodKey = 'default' | 'calm' | 'tense' | 'deep' | 'bright';
type TtsVoiceTier = 'chirp3-hd' | 'neural2' | 'wavenet' | 'standard' | 'other';

interface TtsVoiceOption {
  name: string;
  tier: TtsVoiceTier;
  gender: string;
  label: string;
  supportsPitch: boolean;
}

const TTS_LEGACY_VOICE_MAP: Record<'male' | 'female' | 'calm', string> = {
  male: 'ko-KR-Neural2-C',
  female: 'ko-KR-Neural2-A',
  calm: 'ko-KR-Neural2-B',
};

const TTS_MOOD_OPTIONS: Array<{
  key: TtsMoodKey;
  label: string;
  speakingRate: number;
  pitch: number;
}> = [
  { key: 'default', label: '기본', speakingRate: 1.0, pitch: 0 },
  { key: 'calm', label: '차분(내레이션)', speakingRate: 0.92, pitch: -0.5 },
  { key: 'tense', label: '긴박/스릴러', speakingRate: 1.12, pitch: -1.5 },
  { key: 'deep', label: '중후한 저음', speakingRate: 0.88, pitch: -3.5 },
  { key: 'bright', label: '밝은/경쾌함', speakingRate: 1.06, pitch: 2.0 },
];

const TTS_TIER_GROUP_LABELS: Record<Exclude<TtsVoiceTier, 'other'>, string> = {
  'chirp3-hd': 'Chirp 3: HD (초고품질 · 음높이 자동 제외)',
  neural2: 'Neural2 (고품질)',
  wavenet: 'WaveNet (자연스러움)',
  standard: 'Standard (표준)',
};

const TTS_FALLBACK_VOICES: TtsVoiceOption[] = [
  { name: 'ko-KR-Neural2-A', tier: 'neural2', gender: 'FEMALE', label: '[Neural2] A (여)', supportsPitch: true },
  { name: 'ko-KR-Neural2-B', tier: 'neural2', gender: 'FEMALE', label: '[Neural2] B (여)', supportsPitch: true },
  { name: 'ko-KR-Neural2-C', tier: 'neural2', gender: 'MALE', label: '[Neural2] C (남)', supportsPitch: true },
  { name: 'ko-KR-Wavenet-A', tier: 'wavenet', gender: 'FEMALE', label: '[WaveNet] A (여)', supportsPitch: true },
  { name: 'ko-KR-Wavenet-B', tier: 'wavenet', gender: 'FEMALE', label: '[WaveNet] B (여)', supportsPitch: true },
  { name: 'ko-KR-Wavenet-C', tier: 'wavenet', gender: 'MALE', label: '[WaveNet] C (남)', supportsPitch: true },
  { name: 'ko-KR-Wavenet-D', tier: 'wavenet', gender: 'MALE', label: '[WaveNet] D (남)', supportsPitch: true },
  { name: 'ko-KR-Standard-A', tier: 'standard', gender: 'FEMALE', label: '[Standard] A (여)', supportsPitch: true },
  { name: 'ko-KR-Standard-B', tier: 'standard', gender: 'FEMALE', label: '[Standard] B (여)', supportsPitch: true },
  { name: 'ko-KR-Standard-C', tier: 'standard', gender: 'MALE', label: '[Standard] C (남)', supportsPitch: true },
  { name: 'ko-KR-Standard-D', tier: 'standard', gender: 'MALE', label: '[Standard] D (남)', supportsPitch: true },
];

function StudioMainContent() {
  const [isHydrated, setIsHydrated] = useState(false);

  const [projects, setProjects] = useState<ProjectWorkspaceData[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [deleteConfirmModal, setDeleteConfirmModal] = useState<DeleteConfirmModalState>({
    isOpen: false,
    projectId: '',
    projectTitle: '',
  });
  const [charDeleteModal, setCharDeleteModal] =
    useState<CharacterDeleteConfirmModalState>({
      isOpen: false,
      pkgId: '',
      charIdx: -1,
      charName: '',
    });

const [driveConnected, setDriveConnected] = useState(false);
  const [driveUserName, setDriveUserName] = useState('');
  const [isChairman, setIsChairman] = useState(false);
  const [isDriveSyncing, setIsDriveSyncing] = useState(false);
  const [ensEmail, setEnsEmail] = useState('');
  const [ensBalance, setEnsBalance] = useState(0);
  const [ensEarned, setEnsEarned] = useState(0);
  const [ensCanUseUltra, setEnsCanUseUltra] = useState(false);
  const [ensUltraMin, setEnsUltraMin] = useState(10_000);
  const [ensChargeUrl, setEnsChargeUrl] = useState('https://goo.gl/forms/EtrQ7tyV5bN0BHnh1');
  const [isEnsChargeOpen, setIsEnsChargeOpen] = useState(false);
  const [isPublishModalOpen, setIsPublishModalOpen] = useState(false);
  const [voiceType, setVoiceType] = useState<'male' | 'female' | 'calm'>('male');
  const [selectedVoiceName, setSelectedVoiceName] = useState<string>(TTS_LEGACY_VOICE_MAP.male);
  const [ttsMood, setTtsMood] = useState<TtsMoodKey>('default');
  const [ttsPitch, setTtsPitch] = useState<number>(0);
  const [ttsVoiceOptions, setTtsVoiceOptions] = useState<TtsVoiceOption[]>(TTS_FALLBACK_VOICES);
  const [ttsVoiceSource, setTtsVoiceSource] = useState<'loading' | 'live' | 'cache' | 'fallback'>('loading');
  const [ttsSpeed, setTtsSpeed] = useState<number>(1.0);
  const [isTtsLoading, setIsTtsLoading] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState('');
  const [ttsNotice, setTtsNotice] = useState('');
  const [chapterTtsMap, setChapterTtsMap] = useState<
    Record<
      number,
      {
        audioDataUrl: string;
        voiceType: 'male' | 'female' | 'calm';
        voiceName?: string;
        mood?: TtsMoodKey;
        pitch?: number;
        speed: number;
        combined?: boolean;
      }
    >
  >({});
  const [isTtsResultModalOpen, setIsTtsResultModalOpen] = useState(false);
  const [isTtsPlayerOpen, setIsTtsPlayerOpen] = useState(true);
  const [includeTtsInPublish, setIncludeTtsInPublish] = useState(true);
  const [duplicatePublishItem, setDuplicatePublishItem] = useState<{
    id: string;
    title: string;
    chapterNo: number;
    revision: number;
    hasAudio: boolean;
  } | null>(null);
  const [publishCompleted, setPublishCompleted] = useState(false);
  const [publishCustomPrice, setPublishCustomPrice] = useState('1000');
  const [publishSubmitting, setPublishSubmitting] = useState(false);
  const [publishNotice, setPublishNotice] = useState('');
  const [driveNotice, setDriveNotice] = useState('');
  const [lastDriveSavedLabel, setLastDriveSavedLabel] = useState('');
  const [generatingNovelChapter, setGeneratingNovelChapter] = useState<number | null>(null);
  const [generatingNovelTier, setGeneratingNovelTier] = useState<ModelTier | null>(null);

  const [isDriveListModalOpen, setIsDriveListModalOpen] = useState(false);
  const [isDriveListLoading, setIsDriveListLoading] = useState(false);
  const [isLoadingDriveProjectId, setIsLoadingDriveProjectId] = useState<string | null>(null);
  const [driveProjectList, setDriveProjectList] = useState<DriveProjectListItem[]>([]);

  const [selectedTier, setSelectedTier] = useState<ModelTier>('FLASH');
  const [activeStage, setActiveStage] = useState<ActiveStage>('NOVEL');
  const [viewLayout, setViewLayout] = useState<ViewLayoutMode>('SINGLE');
  const [split2Pair, setSplit2Pair] = useState<Split2PairMode>('NOVEL_STORYBOARD');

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
  const [showBulkCharBox, setShowBulkCharBox] = useState<Record<string, boolean>>({});
  const [bulkCharText, setBulkCharText] = useState<Record<string, string>>({});
  const [showTopBulkWorldBox, setShowTopBulkWorldBox] = useState(false);
  const [topBulkWorldText, setTopBulkWorldText] = useState('');
  const [isGenreExpanded, setIsGenreExpanded] = useState(false);
  const [isAddingCharacter, setIsAddingCharacter] = useState(false);
  const [dirtyCharKeys, setDirtyCharKeys] = useState<Record<string, boolean>>({});
  const [showRestartConfirmModal, setShowRestartConfirmModal] = useState(false);
  const genreSectionRef = useRef<HTMLDivElement | null>(null);
  const [highlightGenreSection, setHighlightGenreSection] = useState(false);
  const [charBaselineNames, setCharBaselineNames] = useState<Record<string, string>>({});
  const [isSyncingOutlineChar, setIsSyncingOutlineChar] = useState(false);
  const [showManualRenameBox, setShowManualRenameBox] = useState(false);
  const [unreadGiftCount, setUnreadGiftCount] = useState(0);
  const [giftPopupNotice, setGiftPopupNotice] = useState<{
    id: number;
    ens_delta: number;
    message: string;
    created_at: string;
  } | null>(null);
  const [manualOldName, setManualOldName] = useState('');
  const [manualNewName, setManualNewName] = useState('');
  const [outlineCharSyncModal, setOutlineCharSyncModal] = useState<{
    isOpen: boolean;
    mode: 'RENAME' | 'ADD';
    pkgId: string;
    charIdx: number;
    oldName: string;
    newName: string;
    affectedChapters: number[];
  } | null>(null);

  const [copyrightChoice, setCopyrightChoice] = useState<'UNSELECTED' | 'YES' | 'NO'>('UNSELECTED');
  const [copyrightLogs, setCopyrightLogs] = useState<CopyrightConsentLog[]>([]);
  const [pendingExternalText, setPendingExternalText] = useState<string | null>(null);
  const [showCopyrightModal, setShowCopyrightModal] = useState(false);

  const [changeScopeModal, setChangeScopeModal] = useState<ChangeScopeModalState>({
    isOpen: false,
    target: null,
    heading: '',
  });

  const [modalState, setModalState] = useState<FriendlyModalState>({
    isOpen: false,
    title: '',
    message: '',
    detailMessage: '',
    suggestedTiers: [],
    retryAction: null,
    authUrl: null,
  });

  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [genre, setGenre] = useState('');
  const [protagonist, setProtagonist] = useState('');
  const [ifVariable, setIfVariable] = useState('');
  const [variableNotes, setVariableNotes] = useState<VariableNoteItem[]>([]);
  const [isVarsLoading, setIsVarsLoading] = useState(false);
  const [varsNotice, setVarsNotice] = useState('');
  const [selectedVarIds, setSelectedVarIds] = useState<string[]>([]);
  const [selectedVarTitles, setSelectedVarTitles] = useState<string[]>([]);
  const [selectedVarDirectives, setSelectedVarDirectives] = useState<Record<string, string>>({});
  const [isVarRepoModalOpen, setIsVarRepoModalOpen] = useState(false);
  const [isVarApplyModalOpen, setIsVarApplyModalOpen] = useState(false);
  const [varRepoTab, setVarRepoTab] = useState<'LIST' | 'HISTORY'>('LIST');
  const [expandedVarNoteId, setExpandedVarNoteId] = useState<string | null>(null);
  const [editingVarId, setEditingVarId] = useState<string | null>(null);
  const [varTitleInput, setVarTitleInput] = useState('');
  const [varContentInput, setVarContentInput] = useState('');
  const [isVarSaving, setIsVarSaving] = useState(false);

  const [outlineIntent, setOutlineIntent] = useState('');
  const [outlineList, setOutlineList] = useState<ChapterOutlineItem[]>([]);
  const [confirmedOutlineSnapshot, setConfirmedOutlineSnapshot] = useState<ChapterOutlineItem[]>([]);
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
  const [storyboardChapter, setStoryboardChapter] = useState(1);
  const [shortformChapter, setShortformChapter] = useState(1);
  const [chapterVersion, setChapterVersion] = useState(1);
  const [novelContent, setNovelContent] = useState('');
  const [chapterArchive, setChapterArchive] = useState<Record<number, ChapterArchiveEntry>>({});

  const [storyboards, setStoryboards] = useState<StoryboardItem[]>([]);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);
  const [videoClipsByScene, setVideoClipsByScene] = useState<Record<number, VideoClipUnit[]>>({});
  const [shortformPromptsByChapter, setShortformPromptsByChapter] = useState<Record<number, { clips: any[]; confirmed?: boolean; confirmedAt?: string; updatedAt?: string }>>({});
  const [webtoonCoverPool, setWebtoonCoverPool] = useState<ProjectWebtoonCoverItem[]>([]);
  const [webtoonCoverIdx, setWebtoonCoverIdx] = useState<number>(0);
  const [shortformCoverPool, setShortformCoverPool] = useState<ProjectWebtoonCoverItem[]>([]);
  const [shortformCoverIdx, setShortformCoverIdx] = useState<number>(0);
  const [coverPickerStage, setCoverPickerStage] = useState<'STORYBOARD' | 'VIDEO' | null>(null);

  const activeProjectIdRef = useRef<string | null>(null);
  const driveConnectedRef = useRef(false);
  const lastAutoSaveFingerprintRef = useRef('');
  const ttsAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/tts', { cache: 'no-store', credentials: 'include' });
        if (!res.ok || cancelled) {
          if (!cancelled) setTtsVoiceSource('fallback');
          return;
        }
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          voiceSource?: 'live' | 'cache' | 'fallback';
          voices?: TtsVoiceOption[];
        } | null;
        if (cancelled) return;
        if (Array.isArray(json?.voices) && json.voices.length > 0) {
          setTtsVoiceOptions(json.voices);
          setTtsVoiceSource(json.voiceSource || 'live');
        } else {
          setTtsVoiceSource('fallback');
        }
      } catch {
        if (!cancelled) setTtsVoiceSource('fallback');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setChapterTtsMap({});
    setTtsAudioUrl('');
    setTtsNotice('');
    setIsTtsResultModalOpen(false);
    setDuplicatePublishItem(null);
  }, [activeProjectId]);

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);

  const mergeAndSetCoverPool = (
    scanned: ProjectWebtoonCoverItem[],
    liveImgs: string[] = [],
    liveChapterNo = currentChapter,
  ) => {
    const seen = new Set(scanned.map((it) => it.src));
    const merged = [...scanned];
    liveImgs.forEach((src, i) => {
      const clean = String(src || '').trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      merged.push({
        chapterNo: liveChapterNo,
        label: `제${liveChapterNo}장 확정 #${i + 1}`,
        src: clean,
      });
    });
    setWebtoonCoverPool((prev) => {
      if (prev.length === merged.length && prev.every((v, i) => v.src === merged[i].src)) return prev;
      if (merged.length > 0 && (prev.length === 0 || webtoonCoverIdx >= merged.length)) {
        setWebtoonCoverIdx(Math.floor(Math.random() * merged.length));
      } else if (merged.length === 0) {
        setWebtoonCoverIdx(0);
      }
      return merged;
    });
    if (merged.length > 0) {
      setShortformCoverPool((prev) => {
        if (prev.length === merged.length && prev.every((v, i) => v.src === merged[i].src)) return prev;
        if (prev.length === 0 || shortformCoverIdx >= merged.length) {
          setShortformCoverIdx(Math.floor(Math.random() * merged.length));
        }
        return merged;
      });
    }
  };

  const refreshProjectWebtoonCoverPool = async (liveImgs: string[] = [], liveChapterNo?: number) => {
    const projTitle = resolveProjectDisplayTitle({
      title: '무제',
      selectedSeriesTitle,
      customTitleInput,
    });
    const scanned = await collectProjectConfirmedWebtoonImages(projTitle, TOTAL_CHAPTERS);
    mergeAndSetCoverPool(scanned, liveImgs, liveChapterNo ?? storyboardChapter);
  };

  useEffect(() => {
    if (!isHydrated) return;
    void refreshProjectWebtoonCoverPool();
  }, [isHydrated, activeProjectId, selectedSeriesTitle, customTitleInput, activeStage, currentChapter]);

  const handleWebtoonCoverImages = (imgs: string[]) => {
    void refreshProjectWebtoonCoverPool(imgs, storyboardChapter);
  };

  const handleShortformCoverImages = (imgs: string[]) => {
    void refreshProjectWebtoonCoverPool(imgs, shortformChapter);
  };

  useEffect(() => {
    driveConnectedRef.current = driveConnected;
  }, [driveConnected]);

const hasConfirmedChapter1OrMore = Object.entries(chapterArchive).some(
    ([chNum, entry]) => Number(chNum) >= 1 && Boolean(entry?.confirmed)
  );

  const hasConfirmedVideo = Object.values(videoClipsByScene).some(
    (clips) =>
      Array.isArray(clips) && clips.some((c) => c.status === 'COMPLETED')
  );

  const canUseHighTiers = driveConnected || isChairman;

  const userGradeInfo = (() => {
    if (isChairman) {
      return {
        badgeText: '협회장님 (총감독)',
        daTitle: '협회장님',
      };
    }
    if (!driveConnected) {
      return {
        badgeText: '',
        daTitle: '유저님',
      };
    }
    const nameStr = (driveUserName || '작업자').trim();
    if (hasConfirmedVideo) {
      return {
        badgeText: `${nameStr} 감독님`,
        daTitle: `${nameStr} 감독님`,
      };
    }
    if (hasConfirmedChapter1OrMore) {
      return {
        badgeText: `${nameStr} 작가님`,
        daTitle: `${nameStr} 작가님`,
      };
    }
    return {
      badgeText: `${nameStr} 회원님`,
      daTitle: `${nameStr} 회원님`,
    };
  })();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/da', {
          method: 'GET',
          credentials: 'include',
        });
        if (!res.ok || cancelled) return;
        const json: any = await res.json().catch(() => null);
        if (!json?.success || cancelled) return;
        const srvDrive = Boolean(json.driveConnected);
        const srvName = String(json.userName || '');
        const srvChair = Boolean(json.isChairman);
        setDriveConnected(srvDrive);
        driveConnectedRef.current = srvDrive;
        setDriveUserName(srvName);
        setIsChairman(srvChair);
        if (!srvDrive && !srvChair) {
          setSelectedTier('FLASH');
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const persistVarSelection = (
    projId: string | null,
    ch: number,
    ids: string[],
    titles: string[],
    directives: Record<string, string> = selectedVarDirectives,
  ) => {
    try {
      localStorage.setItem(
        getVarSelStorageKey(projId, ch),
        JSON.stringify({ ids, titles, directives }),
      );
    } catch {
      // ignore storage error
    }
  };

  const loadVarSelectionForChapter = (projId: string | null, ch: number) => {
    try {
      const raw = localStorage.getItem(getVarSelStorageKey(projId, ch));
      if (raw) {
        const parsed = JSON.parse(raw) as {
          ids?: string[];
          titles?: string[];
          directives?: Record<string, string>;
        };
        setSelectedVarIds(Array.isArray(parsed.ids) ? parsed.ids.filter((x) => typeof x === 'string') : []);
        setSelectedVarTitles(Array.isArray(parsed.titles) ? parsed.titles.filter((x) => typeof x === 'string') : []);
        setSelectedVarDirectives(parsed.directives && typeof parsed.directives === 'object' ? parsed.directives : {});
        return;
      }
    } catch {
      // ignore storage error
    }
    setSelectedVarIds([]);
    setSelectedVarTitles([]);
    setSelectedVarDirectives({});
  };

  const clearVarSelectionForChapter = (projId: string | null, ch: number) => {
    setSelectedVarIds([]);
    setSelectedVarTitles([]);
    setSelectedVarDirectives({});
    setIfVariable('');
    try {
      localStorage.setItem(
        getVarSelStorageKey(projId, ch),
        JSON.stringify({ ids: [], titles: [], directives: {} }),
      );
    } catch {
      // ignore storage error
    }
  };

  const readLocalVariableNotes = (): VariableNoteItem[] => {
    try {
      const raw = localStorage.getItem(VARS_LOCAL_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const writeLocalVariableNotes = (list: VariableNoteItem[]) => {
    try {
      localStorage.setItem(VARS_LOCAL_KEY, JSON.stringify(list));
    } catch {
      // ignore storage error
    }
  };

  const loadVariableNotes = async (): Promise<VariableNoteItem[]> => {
    setIsVarsLoading(true);
    try {
      if (driveConnectedRef.current || driveConnected) {
        const res = await fetch('/api/variables', { cache: 'no-store', credentials: 'include' });
        if (res.ok) {
          const json = (await res.json().catch(() => null)) as { success?: boolean; items?: VariableNoteItem[] } | null;
          if (json?.success && Array.isArray(json.items)) {
            setVariableNotes(json.items);
            return json.items;
          }
        }
      }
      const localList = readLocalVariableNotes();
      setVariableNotes(localList);
      return localList;
    } catch {
      const localList = readLocalVariableNotes();
      setVariableNotes(localList);
      return localList;
    } finally {
      setIsVarsLoading(false);
    }
  };

  useEffect(() => {
    if (!isHydrated) return;
    void loadVariableNotes();
  }, [isHydrated, driveConnected]);

  const handleOpenVarRepo = async (initialTab: 'LIST' | 'HISTORY' = 'LIST') => {
    setVarsNotice('');
    setVarRepoTab(initialTab);
    setIsVarRepoModalOpen(true);
    await loadVariableNotes();
  };

  const handleOpenVarApply = async () => {
    setVarsNotice('');
    const list = await loadVariableNotes();
    if (list.length === 0) {
      setVarsNotice('저장된 가변요소가 없습니다. 먼저 제목과 내용을 작성해 저장해 주세요.');
      setIsVarRepoModalOpen(true);
      return;
    }
    setIsVarApplyModalOpen(true);
  };

  const handleSaveVariableNote = async () => {
    const title = varTitleInput.trim();
    const content = varContentInput.trim();
    if (!title || !content) {
      setVarsNotice('제목과 내용을 모두 입력해 주세요.');
      return;
    }
    setIsVarSaving(true);
    setVarsNotice('');
    try {
      if (driveConnectedRef.current || driveConnected) {
        const method = editingVarId ? 'PUT' : 'POST';
        const res = await fetch('/api/variables', {
          method,
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(editingVarId ? { id: editingVarId, title, content } : { title, content }),
        });
        const json = (await res.json().catch(() => null)) as { success?: boolean; item?: VariableNoteItem; error?: string } | null;
        if (!res.ok || !json?.success || !json.item) {
          setVarsNotice(json?.error || '저장에 실패했습니다.');
          return;
        }
        const savedItem = json.item;
        const nextList = editingVarId
          ? variableNotes.map((n) => (n.id === savedItem.id ? savedItem : n))
          : [savedItem, ...variableNotes];
        setVariableNotes(nextList);
        if (editingVarId && selectedVarIds.includes(editingVarId)) {
          const nextTitles = selectedVarIds.map((sid) =>
            sid === editingVarId ? savedItem.title : nextList.find((x) => x.id === sid)?.title || '',
          ).filter(Boolean);
          setSelectedVarTitles(nextTitles);
          persistVarSelection(activeProjectId, currentChapter, selectedVarIds, nextTitles);
        }
      } else {
        const nowIso = new Date().toISOString();
        let nextList: VariableNoteItem[];
        if (editingVarId) {
          nextList = variableNotes.map((n) =>
            n.id === editingVarId ? { ...n, title, content, updatedAt: nowIso } : n,
          );
          if (selectedVarIds.includes(editingVarId)) {
            const nextTitles = selectedVarIds.map((sid) =>
              sid === editingVarId ? title : nextList.find((x) => x.id === sid)?.title || '',
            ).filter(Boolean);
            setSelectedVarTitles(nextTitles);
            persistVarSelection(activeProjectId, currentChapter, selectedVarIds, nextTitles);
          }
        } else {
          const localItem: VariableNoteItem = {
            id: `local_var_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            authorId: 'local',
            title,
            content,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          nextList = [localItem, ...variableNotes];
        }
        writeLocalVariableNotes(nextList);
        setVariableNotes(nextList);
      }
      setVarsNotice(editingVarId ? '✓ 가변요소가 수정되었습니다.' : '✓ 새 가변요소가 저장되었습니다.');
      setEditingVarId(null);
      setVarTitleInput('');
      setVarContentInput('');
    } finally {
      setIsVarSaving(false);
    }
  };

  const handleDeleteVariableNote = async (targetId: string, targetTitle: string) => {
    if (typeof window !== 'undefined' && !window.confirm(`[${targetTitle}] 가변요소를 삭제하시겠습니까?`)) {
      return;
    }
    setVarsNotice('');
    if (driveConnectedRef.current || driveConnected) {
      const res = await fetch(`/api/variables?id=${encodeURIComponent(targetId)}`, {
        method: 'DELETE',
        credentials: 'include',
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !json?.success) {
        setVarsNotice(json?.error || '삭제에 실패했습니다.');
        return;
      }
    }
    const nextList = variableNotes.filter((n) => n.id !== targetId);
    setVariableNotes(nextList);
    if (!(driveConnectedRef.current || driveConnected)) {
      writeLocalVariableNotes(nextList);
    }
    if (selectedVarIds.includes(targetId)) {
      const nextIds = selectedVarIds.filter((id) => id !== targetId);
      const nextTitles = nextIds.map((id) => nextList.find((n) => n.id === id)?.title || '').filter(Boolean);
      setSelectedVarIds(nextIds);
      setSelectedVarTitles(nextTitles);
      persistVarSelection(activeProjectId, currentChapter, nextIds, nextTitles);
    }
    if (editingVarId === targetId) {
      setEditingVarId(null);
      setVarTitleInput('');
      setVarContentInput('');
    }
    setVarsNotice('✓ 삭제되었습니다.');
  };

  const handleToggleSelectVar = (item: VariableNoteItem) => {
    const exists = selectedVarIds.includes(item.id);
    const nextIds = exists
      ? selectedVarIds.filter((id) => id !== item.id)
      : [...selectedVarIds, item.id];
    const nextTitles = nextIds
      .map((id) => (id === item.id ? item.title : variableNotes.find((n) => n.id === id)?.title || ''))
      .filter(Boolean);
    const nextDirectives = { ...selectedVarDirectives };
    if (exists) {
      delete nextDirectives[item.id];
    }
    setSelectedVarIds(nextIds);
    setSelectedVarTitles(nextTitles);
    setSelectedVarDirectives(nextDirectives);
    persistVarSelection(activeProjectId, currentChapter, nextIds, nextTitles, nextDirectives);
  };

  const handleUpdateVarDirective = (varId: string, directive: string) => {
    const nextDirectives = { ...selectedVarDirectives, [varId]: directive };
    setSelectedVarDirectives(nextDirectives);
    persistVarSelection(activeProjectId, currentChapter, selectedVarIds, selectedVarTitles, nextDirectives);
  };

  const buildSelectedVariablesPrompt = (): string => {
    if (selectedVarIds.length === 0) return '';
    const blocks: string[] = [];
    let idx = 1;
    for (const id of selectedVarIds) {
      const found = variableNotes.find((n) => n.id === id);
      if (!found) continue;
      const dir = (selectedVarDirectives[id] || '').trim();
      const dirLine = dir ? `\n- 작가 활용 지침(최우선 준수): ${dir}` : '';
      blocks.push(`[가변요소 #${idx}: ${found.title}]\n- 원석 내용: ${found.content}${dirLine}`);
      idx += 1;
    }
    return blocks.join('\n\n');
  };

  const buildAppliedVariableLogs = (ver: number): AppliedVariableLog[] => {
    if (selectedVarIds.length === 0) return [];
    const appliedAt = new Date().toLocaleString('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
    const logs: AppliedVariableLog[] = [];
    selectedVarIds.forEach((id, idx) => {
      const title = variableNotes.find((n) => n.id === id)?.title || selectedVarTitles[idx] || '가변요소';
      logs.push({
        id,
        title,
        directive: (selectedVarDirectives[id] || '').trim(),
        appliedAt,
        version: ver,
      });
    });
    return logs;
  };

  const hydrateEditorFromProject = (proj: ProjectWorkspaceData) => {
    const norm = normalizeProjectData(proj);
    setSelectedTier(norm.selectedTier);
    setActiveStage(norm.activeStage);
    setViewLayout(norm.viewLayout);
    setSplit2Pair(norm.split2Pair);
    setSelectedGenres(norm.selectedGenres);
    setGenre(norm.genre);
    setProtagonist(norm.protagonist);
    setIfVariable(norm.ifVariable);
    setOutlineIntent(norm.outlineIntent);
    setOutlineList(norm.outlineList);
    setConfirmedOutlineSnapshot(norm.confirmedOutlineSnapshot);
    setOutlineVersion(norm.outlineVersion);
    setShowOutlineList(norm.showOutlineList);
    setIsOutlineConfirmed(norm.isOutlineConfirmed);
    setWorldCharPackages(norm.worldCharPackages);
    setExpandedPackageId(norm.expandedPackageId);
    setSelectedPackageId(norm.selectedPackageId);
    setIsWorldCharConfirmed(norm.isWorldCharConfirmed);
    setSeriesTitleCandidates(norm.seriesTitleCandidates);
    setSelectedSeriesTitle(norm.selectedSeriesTitle);
    setCustomTitleInput(norm.customTitleInput);
    setIsCustomTitleMode(norm.isCustomTitleMode);
    setIsSeriesTitleConfirmed(norm.isSeriesTitleConfirmed);
    setCurrentChapter(norm.currentChapter);
    setStoryboardChapter(
      typeof norm.storyboardChapter === 'number' && norm.storyboardChapter >= 1
        ? norm.storyboardChapter
        : norm.currentChapter
    );
    setShortformChapter(
      typeof norm.shortformChapter === 'number' && norm.shortformChapter >= 1
        ? norm.shortformChapter
        : norm.currentChapter
    );
    setChapterVersion(norm.chapterVersion);
    setNovelContent(norm.novelContent);
    setChapterArchive(norm.chapterArchive);
    setCopyrightChoice(norm.copyrightChoice);
    setCopyrightLogs(norm.copyrightLogs);
    setStoryboards(norm.storyboards);
    setSelectedSceneIdx(norm.selectedSceneIdx);
    setVideoClipsByScene(norm.videoClipsByScene);
    setShortformPromptsByChapter(norm.shortformPromptsByChapter || {});

    setShowBulkOutlineBox(false);
    setBulkOutlineText('');
    setShowBulkWorldBox({});
    setBulkWorldText({});
    setShowBulkCharBox({});
    setBulkCharText({});
    setShowTopBulkWorldBox(false);
    setTopBulkWorldText('');
    setDirtyCharKeys({});
    setCharBaselineNames(snapshotCharNames(norm.worldCharPackages));
    setOutlineCharSyncModal(null);
    loadVarSelectionForChapter(norm.id, norm.currentChapter);
    setCopiedNovel(false);
    lastAutoSaveFingerprintRef.current = JSON.stringify(norm);
  };

  const buildEditorProjectSnapshot = (
    projectId: string,
    lastUsedAt = Date.now()
  ): ProjectWorkspaceData => {
    const candidate: ProjectWorkspaceData = {
      id: projectId,
      title: '무제',
      lastUsedAt,
      selectedTier,
      activeStage,
      viewLayout,
      split2Pair,
      selectedGenres,
      genre,
      protagonist,
      ifVariable,
      outlineIntent,
      outlineList,
      confirmedOutlineSnapshot,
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
      storyboardChapter,
      shortformChapter,
      chapterVersion,
      novelContent,
      chapterArchive,
      copyrightChoice,
      copyrightLogs,
      storyboards,
      selectedSceneIdx,
      videoClipsByScene,
      shortformPromptsByChapter,
    };
    candidate.title = resolveProjectDisplayTitle(candidate);
    return candidate;
  };

  useEffect(() => {
    let isDriveConnectedFromUrl = false;
    let isMissingDriveScopeFromUrl = false;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const statusParam = params.get('drive');
      isMissingDriveScopeFromUrl = statusParam === 'partial_no_drive';
      isDriveConnectedFromUrl =
        statusParam === 'connected' ||
        statusParam === 'success' ||
        statusParam === 'ok' ||
        statusParam === 'true' ||
        params.get('drive_connected') === '1';
    }

    let restoredDrive = false;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.driveConnected === 'boolean') {
          restoredDrive = parsed.driveConnected;
        }
        const loadedList: ProjectWorkspaceData[] = Array.isArray(parsed.projects)
          ? parsed.projects
              .slice(0, MAX_PROJECTS)
              .map((item: any) => normalizeProjectData(item))
          : [];

        setProjects(loadedList);

        if (loadedList.length > 0) {
          const target =
            loadedList.find((p) => p.id === parsed.activeProjectId) || loadedList[0];
          setActiveProjectId(target.id);
          activeProjectIdRef.current = target.id;
          hydrateEditorFromProject(target);
        } else {
          const blank = createBlankProject();
          setProjects([blank]);
          setActiveProjectId(blank.id);
          activeProjectIdRef.current = blank.id;
          hydrateEditorFromProject(blank);
        }
      } else {
        const blank = createBlankProject();
        setProjects([blank]);
        setActiveProjectId(blank.id);
        activeProjectIdRef.current = blank.id;
        hydrateEditorFromProject(blank);
      }
    } catch (e) {
      console.error('스튜디오 복원 실패:', e);
      const blank = createBlankProject();
      setProjects([blank]);
      setActiveProjectId(blank.id);
      activeProjectIdRef.current = blank.id;
      hydrateEditorFromProject(blank);
    } finally {
      const finalDrive = isMissingDriveScopeFromUrl
        ? false
        : isDriveConnectedFromUrl
        ? true
        : restoredDrive;
      setDriveConnected(finalDrive);
      driveConnectedRef.current = finalDrive;

      if (isMissingDriveScopeFromUrl && typeof window !== 'undefined') {
        window.history.replaceState({}, '', window.location.pathname);
        openFriendlyPopup(
          '구글 동의 화면에서 [Google Drive 파일 확인·수정·생성·삭제] 체크박스를 선택하지 않으셔서 작품 저장·불러오기가 제한됩니다. 아래 버튼을 눌러 다시 이전 화면으로 돌아가신 뒤 체크박스를 꼭 선택해 주세요!',
          'FLASH',
          undefined,
          '☑️ Google Drive 권한 체크 필요',
          '/api/drive/auth',
          '',
          '🔄 다시 이전 화면으로 돌아가기 (체크박스 선택) →'
        );
      } else if (isDriveConnectedFromUrl && typeof window !== 'undefined') {
        setDriveNotice(
          '구글 드라이브 계정이 연결되었습니다. [구글드라이브에서 불러오기]로 저장된 프로젝트를 선택해 이어가세요.'
        );
        window.history.replaceState({}, '', window.location.pathname);
      }
      setIsHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    const currentId = activeProjectIdRef.current || activeProjectId;
    if (!currentId) return;

    const existingObj = projects.find((p) => p.id === currentId);
    const updatedCurrent = buildEditorProjectSnapshot(
      currentId,
      existingObj?.lastUsedAt || Date.now()
    );

    const nextProjects = projects.some((p) => p.id === currentId)
      ? projects.map((p) => (p.id === currentId ? updatedCurrent : p)).slice(0, MAX_PROJECTS)
      : [...projects, updatedCurrent].slice(0, MAX_PROJECTS);

    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          driveConnected: driveConnectedRef.current || driveConnected,
          activeProjectId: currentId,
          projects: nextProjects,
        })
      );
    } catch {}

    setProjects((prev) => {
      const prevSerialized = JSON.stringify(prev);
      const nextSerialized = JSON.stringify(nextProjects);
      return prevSerialized === nextSerialized ? prev : nextProjects;
    });
  }, [
    isHydrated,
    activeProjectId,
    driveConnected,
    selectedTier,
    activeStage,
    viewLayout,
    split2Pair,
    selectedGenres,
    genre,
    protagonist,
    ifVariable,
    outlineIntent,
    outlineList,
    confirmedOutlineSnapshot,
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
    shortformPromptsByChapter,
  ]);

  const handleOpenDriveLoadModal = async () => {
    setIsDriveListModalOpen(true);
    setIsDriveListLoading(true);
    setDriveProjectList([]);

    try {
      const res = await fetch('/api/drive/load', {
        method: 'GET',
        credentials: 'include',
      });
      const json = (await res.json().catch(() => null)) as DriveApiJsonResponse | null;

      if (res.status === 401 || json?.needAuth) {
        setIsDriveListModalOpen(false);
        openFriendlyPopup(
          '구글 드라이브에 저장된 프로젝트 목록을 불러오려면 구글 드라이브 계정 연결이 필요합니다.',
          selectedTier,
          undefined,
          '☁️ 구글 드라이브 연결 안내',
          json?.authUrl || '/api/drive/auth',
          json?.error || ''
        );
        return;
      }

      if (!res.ok || !json?.success) {
        throw new Error(json?.error || '프로젝트 목록을 가져오지 못했습니다.');
      }

      setDriveConnected(true);
      driveConnectedRef.current = true;
      setDriveProjectList(Array.isArray(json.projects) ? json.projects : []);
    } catch (err: any) {
      setIsDriveListModalOpen(false);
      openFriendlyPopup(
        err?.message || '구글 드라이브 프로젝트 목록 조회 중 오류가 발생했습니다.',
        selectedTier,
        handleOpenDriveLoadModal,
        '☁️ 프로젝트 목록 조회 안내'
      );
    } finally {
      setIsDriveListLoading(false);
    }
  };

  const handleSelectDriveProjectToLoad = async (item: DriveProjectListItem) => {
    setIsLoadingDriveProjectId(item.fileId);
    try {
      const res = await fetch(
        `/api/drive/load?fileId=${encodeURIComponent(item.fileId)}`,
        {
          method: 'GET',
          credentials: 'include',
        }
      );
      const json = (await res.json().catch(() => null)) as DriveApiJsonResponse | null;

      if (res.status === 401 || json?.needAuth) {
        setIsDriveListModalOpen(false);
        openFriendlyPopup(
          '구글 드라이브 인증이 만료되었습니다. 다시 연결해 주세요.',
          selectedTier,
          undefined,
          '☁️ 구글 드라이브 연결 안내',
          json?.authUrl || '/api/drive/auth'
        );
        return;
      }

      if (!res.ok || !json?.success || !json?.snapshot) {
        throw new Error(json?.error || '프로젝트 데이터를 불러오지 못했습니다.');
      }

      const loadedProject = normalizeProjectData({
        ...json.snapshot,
        id:
          json.snapshot?.id && String(json.snapshot.id).trim()
            ? String(json.snapshot.id)
            : `drive-${item.fileId}`,
        title:
          json.projectTitle ||
          json.snapshot?.selectedSeriesTitle ||
          json.snapshot?.title ||
          item.projectTitle,
        lastUsedAt: Date.now(),
      });

      const nextProjects = (() => {
        const existingIdx = projects.findIndex(
          (p) =>
            p.id === loadedProject.id ||
            resolveProjectDisplayTitle(p) === resolveProjectDisplayTitle(loadedProject)
        );
        if (existingIdx >= 0) {
          const copy = [...projects];
          const keptId = copy[existingIdx].id;
          loadedProject.id = keptId;
          copy[existingIdx] = loadedProject;
          return copy.slice(0, MAX_PROJECTS);
        }
        return [loadedProject, ...projects].slice(0, MAX_PROJECTS);
      })();

      setProjects(nextProjects);
      setActiveProjectId(loadedProject.id);
      activeProjectIdRef.current = loadedProject.id;
      hydrateEditorFromProject(loadedProject);
      setIsDriveListModalOpen(false);
      setLastDriveSavedLabel(
        `${item.folderPath} · 제${loadedProject.currentChapter}장 불러옴`
      );
      setDriveNotice(
        `구글 드라이브 [${item.folderPath}]에서 [${loadedProject.title}] (제${loadedProject.currentChapter}장) 프로젝트를 불러왔습니다.`
      );
    } catch (err: any) {
      openFriendlyPopup(
        err?.message || '선택한 프로젝트를 불러오는 중 오류가 발생했습니다.',
        selectedTier,
        () => handleSelectDriveProjectToLoad(item),
        '☁️ 프로젝트 불러오기 안내'
      );
    } finally {
      setIsLoadingDriveProjectId(null);
    }
  };

  const handleCreateNewProject = () => {
    const fresh = createBlankProject();
    const nextList = [...projects, fresh].slice(0, MAX_PROJECTS);
    setProjects(nextList);
    setActiveProjectId(fresh.id);
    activeProjectIdRef.current = fresh.id;
    hydrateEditorFromProject(fresh);
    setDriveNotice(
      '새프로젝트(무제)가 백지 상태로 시작되었습니다. 장르와 주인공 설정을 자유롭게 입력해 주세요.'
    );
  };

  const handleSwitchProject = (targetId: string) => {
    const found = projects.find((p) => p.id === targetId);
    if (!found) return;
    const touched: ProjectWorkspaceData = {
      ...found,
      lastUsedAt: Date.now(),
      title: resolveProjectDisplayTitle(found),
    };
    const fixedOrderList = projects.map((p) => (p.id === targetId ? touched : p));

    setProjects(fixedOrderList);
    setActiveProjectId(touched.id);
    activeProjectIdRef.current = touched.id;
    hydrateEditorFromProject(touched);
    setDriveNotice(`[${touched.title}] 프로젝트로 전환되었습니다.`);
  };

  const handleCopyProject = (sourceId: string) => {
    const sourceIdx = projects.findIndex((p) => p.id === sourceId);
    const target =
      sourceIdx >= 0
        ? projects[sourceIdx]
        : activeProjectId
        ? buildEditorProjectSnapshot(activeProjectId, Date.now())
        : null;
    if (!target) return;

    const duplicated = cloneProjectForCopy(target);
    const nextList = [...projects];
    if (sourceIdx >= 0) {
      nextList.splice(sourceIdx + 1, 0, duplicated);
    } else {
      nextList.push(duplicated);
    }
    const capped = nextList.slice(0, MAX_PROJECTS);

    setProjects(capped);
    setActiveProjectId(duplicated.id);
    activeProjectIdRef.current = duplicated.id;
    hydrateEditorFromProject(duplicated);
    setDriveNotice(
      `[${resolveProjectDisplayTitle(target)}] 프로젝트를 복사하여 [${duplicated.title}] 프로젝트를 생성했습니다.`
    );
  };

  const requestDeleteProject = (proj: ProjectWorkspaceData) => {
    const displayName = resolveProjectDisplayTitle(proj);
    setDeleteConfirmModal({
      isOpen: true,
      projectId: proj.id,
      projectTitle: displayName,
    });
  };

  const executeDeleteProject = () => {
    const targetId = deleteConfirmModal.projectId;
    const targetTitle = deleteConfirmModal.projectTitle;
    setDeleteConfirmModal({ isOpen: false, projectId: '', projectTitle: '' });
    if (!targetId) return;

    const remaining = projects.filter((p) => p.id !== targetId);
    setProjects(remaining);

    if (activeProjectId === targetId) {
      if (remaining.length > 0) {
        const nextActive = remaining[0];
        setActiveProjectId(nextActive.id);
        activeProjectIdRef.current = nextActive.id;
        hydrateEditorFromProject(nextActive);
      } else {
        const blank = createBlankProject();
        setProjects([blank]);
        setActiveProjectId(blank.id);
        activeProjectIdRef.current = blank.id;
        hydrateEditorFromProject(blank);
      }
    }

    setDriveNotice(`[${targetTitle}] 프로젝트가 삭제되었습니다.`);
  };

  const openFriendlyPopup = (
    rawMessage: string,
    tierAtError: ModelTier,
    retryAction?: (overrideTier?: ModelTier) => Promise<void> | void,
    customTitle?: string,
    authUrl?: string | null,
    detailMessage?: string,
    authButtonLabel?: string | null
  ) => {
    const busy = isBusyOrTimeoutError(rawMessage);
    setModalState({
      isOpen: true,
      title:
        customTitle ||
        (busy ? '✨ 창작 엔진이 요청 한도·속도를 조절 중이에요' : '💬 안내해 드릴 말씀이 있어요'),
      message: formatFriendlyErrorMessage(rawMessage, tierAtError),
      detailMessage: detailMessage || (busy ? rawMessage : ''),
      suggestedTiers: busy ? getSuggestedTiersForError(tierAtError) : [],
      retryAction: retryAction || null,
      authUrl: authUrl || null,
      authButtonLabel: authButtonLabel || null,
    });
  };

  const closeFriendlyPopup = () => {
    setModalState((prev) => ({
      ...prev,
      isOpen: false,
      authUrl: null,
      detailMessage: '',
      actionButtonLabel: null,
      onActionButtonClick: null,
    }));
  };

  const scrollToGenreSection = () => {
    setIsGenreExpanded(true);
    setHighlightGenreSection(true);
    setTimeout(() => {
      genreSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    setTimeout(() => {
      setHighlightGenreSection(false);
    }, 2200);
  };

  const requireGenreSelectedOrPopup = (tierForMsg: ModelTier = selectedTier): boolean => {
    if (selectedGenres.length > 0 || genre.trim()) return true;
    setModalState({
      isOpen: true,
      title: '🎭 장르 선택 필요',
      message: '장르부터 선택후 이용해 주시기 바랍니다.',
      detailMessage: '',
      suggestedTiers: [],
      retryAction: null,
      authUrl: null,
      authButtonLabel: null,
      actionButtonLabel: '장르선택하기',
      onActionButtonClick: scrollToGenreSection,
    });
    return false;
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

  const refreshEnsWallet = async () => {
    try {
      const res = await fetch('/api/ens', { cache: 'no-store', credentials: 'include' });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        loggedIn?: boolean;
        email?: string;
        balanceEns?: number;
        earnedEns?: number;
        canUseUltra?: boolean;
        ultraMinBalance?: number;
        chargeFormUrl?: string;
      } | null;
      if (!res.ok || !json?.success) return;
      if (json.loggedIn) {
        const nextEmail = String(json.email || '').trim().toLowerCase();
        if (nextEmail && typeof window !== 'undefined') {
          const prevEmail = String(window.localStorage.getItem(LAST_EMAIL_KEY) || '').trim().toLowerCase();
          if (prevEmail && prevEmail !== nextEmail) {
            wipeAllStudioBrowserData(nextEmail);
            window.location.replace(window.location.pathname);
            return;
          }
          window.localStorage.setItem(LAST_EMAIL_KEY, nextEmail);
        }
        setEnsEmail(nextEmail);
        setEnsBalance(json.balanceEns ?? 0);
        setEnsEarned(json.earnedEns ?? 0);
        setEnsCanUseUltra(Boolean(json.canUseUltra));
      }
      if (json.ultraMinBalance) setEnsUltraMin(json.ultraMinBalance);
      if (json.chargeFormUrl) setEnsChargeUrl(json.chargeFormUrl);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!isHydrated) return;
    void refreshEnsWallet();
  }, [isHydrated, driveConnected]);

  useEffect(() => {
    if (!isHydrated || typeof window === 'undefined') return;
    let sid = '';
    try {
      sid = window.localStorage.getItem('N_STUDIO_PRESENCE_SID_V1') || '';
      if (!sid) {
        sid = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        window.localStorage.setItem('N_STUDIO_PRESENCE_SID_V1', sid);
      }
    } catch {
      sid = `s_${Date.now().toString(36)}`;
    }
    const sendPing = () => {
      void fetch('/api/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sessionId: sid,
          activeStage,
          projectTitle: resolveProjectDisplayTitle({
            title: '무제',
            selectedSeriesTitle,
            customTitleInput,
          }),
        }),
      }).catch(() => {});
    };
    sendPing();
    const timer = window.setInterval(sendPing, 60_000);
    return () => window.clearInterval(timer);
  }, [isHydrated, activeStage, selectedSeriesTitle, customTitleInput, driveConnected]);

  useEffect(() => {
    if (!isHydrated || !driveConnected || !ensEmail) {
      setUnreadGiftCount(0);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ens?mode=notices', {
          cache: 'no-store',
          credentials: 'include',
        });
        if (!res.ok || cancelled) return;
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          unreadCount?: number;
          notices?: Array<{
            id: number;
            ens_delta: number;
            message: string;
            is_read: number;
            created_at: string;
          }>;
        } | null;
        if (!json?.success || cancelled) return;
        const count = Number(json.unreadCount ?? 0);
        setUnreadGiftCount(count);
        const firstUnread = (json.notices || []).find((n) => n.is_read === 0);
        if (firstUnread && !cancelled) {
          setGiftPopupNotice({
            id: firstUnread.id,
            ens_delta: firstUnread.ens_delta,
            message: firstUnread.message,
            created_at: firstUnread.created_at,
          });
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isHydrated, driveConnected, ensEmail]);

  const handleSelectTier = (tier: ModelTier) => {
    if ((tier === 'PRO' || tier === 'ULTRA') && !canUseHighTiers) {
      openFriendlyPopup(
        `${tier} 모드는 상단 [스튜디오 작업실 입장하기]를 통해 입장하신 후 이용하실 수 있습니다. 비로그인 상태에서는 FLASH 모드를 이용해 주세요.`,
        selectedTier,
        undefined,
        '🔒 스튜디오 작업실 입장 안내',
        '/api/drive/auth'
      );
      return;
    }
    if (tier === 'ULTRA' && !isChairman && !ensCanUseUltra && ensBalance < ensUltraMin) {
      setIsEnsChargeOpen(true);
      openFriendlyPopup(
        '보유한 엔스 포인트가 10,000엔스(1만원) 미만이라 울트라를 이용할 수 없으니 프로 또는 플래시 모드를 이용해 주시기 바랍니다.',
        selectedTier,
        undefined,
        '💎 울트라 모드 이용 조건 안내'
      );
      return;
    }
    setSelectedTier(tier);
  };

  const handleLeaveStudio = async () => {
    try {
      await fetch('/api/da', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'LOGOUT' }),
      });
    } catch {
      // ignore
    }
    wipeAllStudioBrowserData();
    const freshBlank = createBlankProject();
    setProjects([freshBlank]);
    setActiveProjectId(freshBlank.id);
    activeProjectIdRef.current = freshBlank.id;
    hydrateEditorFromProject(freshBlank);
    setChapterTtsMap({});
    setTtsAudioUrl('');
    setTtsNotice('');
    setIsTtsResultModalOpen(false);
    setDuplicatePublishItem(null);
    setVariableNotes([]);
    setSelectedVarIds([]);
    setSelectedVarTitles([]);
    setSelectedVarDirectives({});
    setEnsEmail('');
    setEnsBalance(0);
    setEnsEarned(0);
    setEnsCanUseUltra(false);
    setLastDriveSavedLabel('');
    setDriveConnected(false);
    driveConnectedRef.current = false;
    setDriveUserName('');
    setIsChairman(false);
    setSelectedTier('FLASH');
    setDriveNotice('스튜디오 작업실에서 퇴장했으며, 공용 PC 보호를 위해 브라우저 임시 데이터가 모두 초기화되었습니다.');
    if (typeof window !== 'undefined') {
      setTimeout(() => window.location.replace(window.location.pathname), 300);
    }
  };

  const currentProjectTitle = resolveProjectDisplayTitle({
    title: '무제',
    selectedSeriesTitle,
    customTitleInput,
  });

  const buildCurrentProjectPayload = (fileLabel: string) => {
    const currentId = activeProjectId || createBlankProject().id;
    const snap = buildEditorProjectSnapshot(currentId, Date.now());
    return {
      projectKey: currentId,
      projectId: currentId,
      projectTitle: snap.title,
      projectFolderName: snap.title,
      targetFolderName: snap.title,
      subFolderName: snap.title,
      fileLabel,
      batchSave: true,
      savedAt: new Date().toISOString(),
      snapshot: snap,
    };
  };

  const handleSaveToGoogleDriveProjectFolder = async (
    fileLabel: string,
    options?: { silentAutoSave?: boolean }
  ) => {
    const payload = buildCurrentProjectPayload(fileLabel);
    const projectLabel = payload.projectTitle;
    setIsDriveSyncing(true);
    try {
      const res = await fetch('/api/drive/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as DriveApiJsonResponse | null;
      const nowTime = new Date().toLocaleTimeString('ko-KR', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      if (res.status === 401 || json?.needAuth) {
        if (!options?.silentAutoSave) {
          openFriendlyPopup(
            `[${fileLabel}]을(를) 구글 드라이브 [${projectLabel}] 하위 폴더에 저장하려면 구글 드라이브 계정 연결이 필요합니다.`,
            selectedTier,
            undefined,
            '☁️ 구글 드라이브 연결 안내',
            json?.authUrl || '/api/drive/auth',
            json?.error || '세션 쿠키 또는 OAuth 토큰을 다시 확인해 주세요.'
          );
        }
        return;
      }

      if (res.ok && json?.success) {
        const folderPath =
          json?.folderPath ||
          (json?.parentFolderName && json?.folderName
            ? `${json.parentFolderName} / ${json.folderName}`
            : json?.folderName || projectLabel);
        const savedFileName = json?.fileName ? ` (${json.fileName})` : '';
        setDriveConnected(true);
        driveConnectedRef.current = true;
        lastAutoSaveFingerprintRef.current = JSON.stringify(payload.snapshot);
        setLastDriveSavedLabel(`${folderPath} · ${nowTime}`);
        if (!options?.silentAutoSave) {
          setDriveNotice(
            `구글 드라이브 하위 폴더 [${folderPath}]${savedFileName}에 [${fileLabel}] 저장이 완료되었습니다. (${nowTime})`
          );
        }
        return;
      }

      if (!options?.silentAutoSave) {
        openFriendlyPopup(
          json?.error ||
            `구글 드라이브 [${projectLabel}] 하위 폴더 저장이 완료되지 않았습니다. 연결 상태와 /api/drive/save 설정을 확인해 주세요.`,
          selectedTier,
          () => handleSaveToGoogleDriveProjectFolder(fileLabel, options),
          '☁️ 구글 드라이브 저장 안내',
          undefined,
          json?.detail || ''
        );
      }
    } catch (err: any) {
      if (!options?.silentAutoSave) {
        openFriendlyPopup(
          `네트워크 또는 드라이브 저장 서버 연결 문제로 [${projectLabel}] 하위 폴더에 저장하지 못했습니다. 다시 시도해 주세요.`,
          selectedTier,
          () => handleSaveToGoogleDriveProjectFolder(fileLabel, options),
          '☁️ 구글 드라이브 저장 재시도 안내',
          undefined,
          err?.message || ''
        );
      }
    } finally {
      setIsDriveSyncing(false);
    }
  };

  useEffect(() => {
    if (!isHydrated || !driveConnected || !activeProjectId) return;
    const currentSnapshot = buildCurrentProjectPayload('오토세이브').snapshot;
    const fingerprint = JSON.stringify(currentSnapshot);
    if (fingerprint === lastAutoSaveFingerprintRef.current) return;

    const timer = setTimeout(() => {
      handleSaveToGoogleDriveProjectFolder('오토세이브', {
        silentAutoSave: true,
      });
    }, 1500);

    return () => clearTimeout(timer);
  }, [
    isHydrated,
    driveConnected,
    activeProjectId,
    selectedTier,
    activeStage,
    viewLayout,
    split2Pair,
    selectedGenres,
    genre,
    protagonist,
    ifVariable,
    outlineIntent,
    outlineList,
    confirmedOutlineSnapshot,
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
    shortformPromptsByChapter,
  ]);

  const applyGenreSelectionState = (nextGenres: string[]) => {
    setSelectedGenres(nextGenres);
    setGenre(nextGenres.join(', '));
    setIsSeriesTitleConfirmed(false);
  };

  const handleToggleGenreCheckbox = (genreLabel: string) => {
    const exists = selectedGenres.includes(genreLabel);
    let nextGenres: string[];

    if (exists) {
      nextGenres = selectedGenres.filter((g) => g !== genreLabel);
    } else {
      if (selectedGenres.length >= MAX_GENRE_SELECTION) {
        openFriendlyPopup(
          '최대 선택은 4개까지 입니다',
          selectedTier,
          undefined,
          '🎭 장르 선택 제한 안내'
        );
        return;
      }
      nextGenres = [...selectedGenres, genreLabel];
    }

    if (hasConfirmedChapter1OrMore) {
      setChangeScopeModal({
        isOpen: true,
        target: 'GENRE',
        heading: '장르 변경을 선택하셨습니다. 다음중 하나를 선택해 주시기 바랍니다',
        pendingAction: { type: 'GENRE_TOGGLE', nextGenres },
      });
      return;
    }

    applyGenreSelectionState(nextGenres);
  };

  const applyWorldCharSelection = (packageId: string, expandId: string | null) => {
    setSelectedPackageId(packageId);
    setExpandedPackageId(expandId);
    setIsWorldCharConfirmed(false);
  };

  const handleSelectWorldCharPackage = (pkgId: string) => {
    const isSame = selectedPackageId === pkgId;
    const nextExpand = expandedPackageId === pkgId ? null : pkgId;

    if (hasConfirmedChapter1OrMore && !isSame) {
      setChangeScopeModal({
        isOpen: true,
        target: 'WORLD_CHAR',
        heading: '세계관&케릭터 변경을 선택하셨습니다. 다음중 하나를 선택해 주시기 바랍니다',
        pendingAction: { type: 'WORLD_SELECT', packageId: pkgId, expandId: nextExpand },
      });
      return;
    }

    applyWorldCharSelection(pkgId, nextExpand);
  };

  const restoreConfirmedOutlineIntoList = (
    candidateList: ChapterOutlineItem[],
    snapshotToPreserve: ChapterOutlineItem[]
  ): ChapterOutlineItem[] => {
    if (!snapshotToPreserve || snapshotToPreserve.length === 0) return candidateList;
    const snapMap = new Map<number, ChapterOutlineItem>();
    for (const item of snapshotToPreserve) {
      snapMap.set(item.chapter, { ...item });
    }
    return candidateList.map((item) => {
      const locked = snapMap.get(item.chapter);
      return locked ? { ...locked } : item;
    });
  };

  const performGenerateWorldCharPackages = async (
    outlinesSnapshot: ChapterOutlineItem[] = outlineList,
    overrideTier?: ModelTier
  ) => {
    const fallbackMain = buildFallbackCharacterFromSetting(protagonist, genre);
    const tierToUse = overrideTier || selectedTier;
    setIsPackageLoading(true);
    try {
      const data = await requestApi(
        'WORLD_CHAR_PACKAGES',
        {
          genre,
          genreDetail: buildGenreDetailContext(selectedGenres),
          seriesTitle: currentProjectTitle === '무제' ? '' : currentProjectTitle,
          protagonistSetting: protagonist,
          ifEvent: ifVariable.trim(),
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
            era: String(pkg?.era || ''),
            environment: String(pkg?.environment || ''),
            valuesAndEthos: String(pkg?.valuesAndEthos || ''),
            goalAndRule: String(pkg?.goalAndRule || ''),
            characters: sanitizeCharacterProfiles(pkg?.characters, fallbackMain),
          }))
        : [];

      if (pkgs.length > 0) {
        const nextSelectedId = selectedPackageId || pkgs[0].id;
        const nextExpandedId = pkgs[0].id;
        setWorldCharPackages(pkgs);
        setSelectedPackageId(nextSelectedId);
        setExpandedPackageId(nextExpandedId);
        setDirtyCharKeys({});
        setCharBaselineNames(snapshotCharNames(pkgs));
      }
      setIsWorldCharConfirmed(true);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        performGenerateWorldCharPackages(outlinesSnapshot, nextTier)
      );
    } finally {
      setIsPackageLoading(false);
    }
  };

  const handleGenerateWorldCharPackages = async (
    outlinesSnapshot: ChapterOutlineItem[] = outlineList,
    overrideTier?: ModelTier
  ) => {
    if (!requireGenreSelectedOrPopup(overrideTier || selectedTier)) return;
    if (hasConfirmedChapter1OrMore) {
      setChangeScopeModal({
        isOpen: true,
        target: 'WORLD_CHAR',
        heading: '세계관&케릭터 변경을 선택하셨습니다. 다음중 하나를 선택해 주시기 바랍니다',
        pendingAction: { type: 'WORLD_REGENERATE' },
      });
      return;
    }

    await performGenerateWorldCharPackages(outlinesSnapshot, overrideTier);
  };

const getActiveWorldAndCharContext = () => {
    const activePkg =
      worldCharPackages.find((p) => p.id === selectedPackageId) ||
      (worldCharPackages.length > 0 ? worldCharPackages[0] : null);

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

    return { activePkg, worldviewContext, characterContext };
  };

  const performGenerateOutline = async (
    isRegenerate = false,
    overrideTier?: ModelTier,
    preserveConfirmedSnapshot = true
  ) => {
    setActiveStage('NOVEL');
    const tierToUse = overrideTier || selectedTier;

    setIsOutlineLoading(true);
    try {
      const hasAnyNovel =
        novelContent.trim().length > 0 || Object.keys(chapterArchive).length > 0;
      const writtenChaptersCount = hasAnyNovel ? currentChapter : 0;
      const existingNovelContext =
        novelContent.trim().length > 0 ? novelContent.trim().slice(-1800) : '';
      const { worldviewContext, characterContext } = getActiveWorldAndCharContext();

      const data = await requestApi(
        'OUTLINE',
        {
          genre,
          genreDetail: buildGenreDetailContext(selectedGenres),
          protagonistSetting: protagonist,
          worldviewContext,
          characterContext,
          ifEvent: ifVariable.trim(),
          totalChapters: TOTAL_CHAPTERS,
          writtenChaptersCount,
          existingNovelContext,
          previousOutline: isRegenerate ? outlineList : [],
          changeIntent: outlineIntent.trim(),
          priorityOrder: ['WORLD_CHAR', 'GENRE', 'CHANGE_INTENT'],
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

      const finalList =
        preserveConfirmedSnapshot &&
        hasConfirmedChapter1OrMore &&
        confirmedOutlineSnapshot.length > 0
          ? restoreConfirmedOutlineIntoList(normalized, confirmedOutlineSnapshot)
          : normalized;

      setOutlineList(finalList);
      setOutlineVersion((prev) => prev + 1);
      setShowOutlineList(true);
      setIsOutlineConfirmed(false);
      setIsWorldCharConfirmed(false);
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        performGenerateOutline(isRegenerate, nextTier, preserveConfirmedSnapshot)
      );
    } finally {
      setIsOutlineLoading(false);
    }
  };

const handleGenerateOutline = async (
    isRegenerate = false,
    overrideTier?: ModelTier
  ) => {
    if (!isWorldCharConfirmed) {
      openFriendlyPopup(
        '30장 인덱스(목차)를 생성하려면 먼저 [세계관 & 캐릭터 시트]를 선택·수정한 뒤 [세트 확정]을 눌러 주세요. 확정된 세계관과 등장인물 이름을 기준으로 30장 목차가 생성됩니다.',
        overrideTier || selectedTier,
        undefined,
        '🎭 세계관·캐릭터 확정 필요'
      );
      return;
    }

    if (isRegenerate && hasConfirmedChapter1OrMore) {
      setChangeScopeModal({
        isOpen: true,
        target: 'OUTLINE',
        heading: '인덱스(목차) 변경을 선택하셨습니다. 다음중 하나를 선택해 주시기 바랍니다',
        pendingAction: { type: 'OUTLINE_REGENERATE', isRegenerate },
      });
      return;
    }

    await performGenerateOutline(isRegenerate, overrideTier, true);
  };

  const handleApplyChangeScopeChoice = async (mode: 'RESTART_FROM_1' | 'CONTINUE_FROM_NOW') => {
    const modal = changeScopeModal;
    setChangeScopeModal({ isOpen: false, target: null, heading: '' });
    if (!modal.pendingAction) return;

    const action = modal.pendingAction;

    if (mode === 'RESTART_FROM_1') {
      setCurrentChapter(1);
      setStoryboardChapter(1);
      setShortformChapter(1);
      setChapterVersion(1);
      setNovelContent('');
      setChapterArchive({});
      setStoryboards([]);
      setSelectedSceneIdx(0);
      setVideoClipsByScene({});
      setConfirmedOutlineSnapshot([]);

      if (action.type === 'GENRE_TOGGLE') {
        applyGenreSelectionState(action.nextGenres);
      } else if (action.type === 'WORLD_SELECT') {
        applyWorldCharSelection(action.packageId, action.expandId);
        setIsWorldCharConfirmed(true);
      } else if (action.type === 'WORLD_REGENERATE') {
        await performGenerateWorldCharPackages(outlineList);
      } else if (action.type === 'OUTLINE_REGENERATE') {
        await performGenerateOutline(action.isRegenerate, undefined, false);
      }

      setDriveNotice(
        '1장부터 새로 시작하도록 설정되었습니다. 기존 회차·컷·영상 진행 내역이 초기화되었습니다.'
      );
      return;
    }

    if (action.type === 'GENRE_TOGGLE') {
      applyGenreSelectionState(action.nextGenres);
      setDriveNotice(
        `이후 진행부터 변경된 장르(${action.nextGenres.join(', ')}) 기준으로 이어서 진행합니다.`
      );
    } else if (action.type === 'WORLD_SELECT') {
      applyWorldCharSelection(action.packageId, action.expandId);
      setIsWorldCharConfirmed(true);
      setDriveNotice(
        '이후 진행부터 변경된 세계관 & 캐릭터 시트 기준으로 이어서 진행합니다.'
      );
    } else if (action.type === 'WORLD_REGENERATE') {
      await performGenerateWorldCharPackages(outlineList);
      setDriveNotice(
        '이후 진행부터 새로 추천된 세계관 & 캐릭터 시트 기준으로 이어서 진행합니다.'
      );
    } else if (action.type === 'OUTLINE_REGENERATE') {
      await performGenerateOutline(action.isRegenerate, undefined, true);
      setDriveNotice(
        '기존 확정 인덱스 이력은 유지되며, 이후 진행부터 변경된 인덱스 흐름으로 이어집니다.'
      );
    }
  };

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
    setDriveNotice('세계관 및 캐릭터 일괄 붙여넣기 내용이 해당 세트에 반영되었습니다.');
  };

  const handleApplyTopBulkWorldview = () => {
    const raw = topBulkWorldText.trim();
    if (!raw) return;

    const fallbackMain = buildFallbackCharacterFromSetting(protagonist, genre);
    const targetId = selectedPackageId || worldCharPackages[0]?.id || 'bulk-world-pkg';

    setWorldCharPackages((prev) => {
      if (prev.length === 0) {
        const basePkg: WorldCharacterPackage = {
          id: targetId,
          title: `${currentProjectTitle} · 통합 세트`,
          era: '',
          environment: '',
          valuesAndEthos: '',
          goalAndRule: '',
          characters: [fallbackMain],
        };
        const patch = parseBulkWorldviewText(raw, basePkg);
        return [{ ...basePkg, ...patch }];
      }

      return prev.map((pkg) => {
        if (pkg.id !== targetId) return pkg;
        const patch = parseBulkWorldviewText(raw, pkg);
        return { ...pkg, ...patch };
      });
    });

    setSelectedPackageId(targetId);
    setExpandedPackageId(targetId);
    setIsWorldCharConfirmed(false);
    setShowTopBulkWorldBox(false);
    setDriveNotice('세계관 & 캐릭터 시트에 일괄 붙여넣기 내용이 반영되었습니다.');
  };

  const handleApplyBulkCharacters = (pkgId: string) => {
    const raw = (bulkCharText[pkgId] || '').trim();
    if (!raw) return;

    setWorldCharPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.id !== pkgId) return pkg;
        const nextChars = parseCharactersFromBulkText(raw, pkg.characters);
        return { ...pkg, characters: nextChars };
      })
    );
    setIsWorldCharConfirmed(false);
    setShowBulkCharBox((prev) => ({ ...prev, [pkgId]: false }));
    setDriveNotice('캐릭터 일괄 붙여넣기 내용이 등장인물 시트에 반영되었습니다.');
  };

  const ensureTargetPackageForCharacterAdd = (): string => {
    if (selectedPackageId && worldCharPackages.some((p) => p.id === selectedPackageId)) {
      setExpandedPackageId(selectedPackageId);
      return selectedPackageId;
    }
    if (worldCharPackages.length > 0) {
      const firstId = worldCharPackages[0].id;
      setSelectedPackageId(firstId);
      setExpandedPackageId(firstId);
      return firstId;
    }
    const fallbackMain = buildFallbackCharacterFromSetting(protagonist, genre);
    const newPkgId = 'manual-world-pkg';
    const newPkg: WorldCharacterPackage = {
      id: newPkgId,
      title: `${currentProjectTitle} · 캐릭터 시트`,
      era: '',
      environment: '',
      valuesAndEthos: '',
      goalAndRule: '',
      characters: [fallbackMain],
    };
    setWorldCharPackages([newPkg]);
    setSelectedPackageId(newPkgId);
    setExpandedPackageId(newPkgId);
    return newPkgId;
  };

  const handleAddCharacterSlot = async (pkgId?: string, overrideTier?: ModelTier) => {
    if (!requireGenreSelectedOrPopup(overrideTier || selectedTier)) return;
    const targetPkgId = pkgId || ensureTargetPackageForCharacterAdd();
    const existingPkg = worldCharPackages.find((p) => p.id === targetPkgId) || null;
    if (existingPkg && existingPkg.characters.length >= MAX_CHARACTERS) {
      openFriendlyPopup(
        `등장인물은 최대 ${MAX_CHARACTERS}명까지 등록할 수 있습니다.`,
        overrideTier || selectedTier,
        undefined,
        '👤 등장인물 인원 안내'
      );
      return;
    }

    const tierToUse = overrideTier || selectedTier;
    const fallbackMain = buildFallbackCharacterFromSetting(protagonist, genre);
    const worldviewContext = existingPkg
      ? `${existingPkg.title} | 시대: ${existingPkg.era} | 배경: ${existingPkg.environment} | 가치관: ${existingPkg.valuesAndEthos} | 추구·규칙: ${existingPkg.goalAndRule}`
      : '';
    const existingCharacters = existingPkg ? existingPkg.characters : [];

    setIsAddingCharacter(true);
    try {
      const data = await requestApi(
        'ADD_CHARACTER',
        {
          genre,
          genreDetail: buildGenreDetailContext(selectedGenres),
          seriesTitle: currentProjectTitle === '무제' ? '' : currentProjectTitle,
          protagonistSetting: protagonist,
          ifEvent: ifVariable.trim(),
          worldviewContext,
          existingCharacters,
        },
        tierToUse
      );

      const fallbackSlot = createManualCharacterSlot(existingCharacters.length + 1);
      const generatedChar = sanitizeCharacterProfiles(
        data?.character ? [data.character] : [],
        fallbackSlot
      )[0];

      setWorldCharPackages((prev) => {
        const hasTarget = prev.some((p) => p.id === targetPkgId);
        if (!hasTarget) {
          return [
            {
              id: targetPkgId,
              title: `${currentProjectTitle} · 통합 세트`,
              era: '',
              environment: '',
              valuesAndEthos: '',
              goalAndRule: '',
              characters: [fallbackMain, generatedChar].slice(0, MAX_CHARACTERS),
            },
          ];
        }
        return prev.map((pkg) => {
          if (pkg.id !== targetPkgId) return pkg;
          if (pkg.characters.length >= MAX_CHARACTERS) return pkg;
          return { ...pkg, characters: [...pkg.characters, generatedChar] };
        });
      });

      const insertedIdx = existingPkg ? existingCharacters.length : 1;
      setCharBaselineNames((prev) => ({
        ...prev,
        [`${targetPkgId}::${insertedIdx}`]: generatedChar.name.trim(),
      }));
      setExpandedPackageId(targetPkgId);
      setSelectedPackageId(targetPkgId);
      setDriveNotice(
        `[${generatedChar.name}] 인물이 세계관과 설정에 맞춰 자동 생성·확정되었습니다. 확정된 이야기(장)에는 소급 적용되지 않습니다.`
      );
      const editableChapters = outlineList
        .filter((o) => !chapterArchive[o.chapter]?.confirmed)
        .map((o) => o.chapter);
      if (editableChapters.length > 0) {
        setOutlineCharSyncModal({
          isOpen: true,
          mode: 'ADD',
          pkgId: targetPkgId,
          charIdx: insertedIdx,
          oldName: '',
          newName: generatedChar.name.trim(),
          affectedChapters: editableChapters,
        });
      }
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleAddCharacterSlot(targetPkgId, nextTier)
      );
    } finally {
      setIsAddingCharacter(false);
    }
  };

  const requestRemoveCharacterSlot = (pkgId: string, charIdx: number, charName: string) => {
    setCharDeleteModal({
      isOpen: true,
      pkgId,
      charIdx,
      charName: charName.trim() || `인물 #${charIdx + 1}`,
    });
  };

  const executeRemoveCharacterSlot = () => {
    const { pkgId, charIdx, charName } = charDeleteModal;
    setCharDeleteModal({ isOpen: false, pkgId: '', charIdx: -1, charName: '' });
    if (!pkgId || charIdx < 0) return;

    setWorldCharPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.id !== pkgId) return pkg;
        if (pkg.characters.length <= 1) return pkg;
        const nextChars = pkg.characters.filter((_, i) => i !== charIdx);
        return { ...pkg, characters: nextChars };
      })
    );
    setDirtyCharKeys((prev) => {
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith(`${pkgId}::`)) {
          next[k] = v;
          continue;
        }
        const idxNum = Number(k.split('::')[1]);
        if (idxNum === charIdx) continue;
        const shifted = idxNum > charIdx ? idxNum - 1 : idxNum;
        next[`${pkgId}::${shifted}`] = v;
      }
      return next;
    });
    setIsWorldCharConfirmed(false);
    setDriveNotice(`[${charName}] 인물이 시트에서 삭제되었습니다.`);
  };

  const handleUpdateCharacterField = (
    pkgId: string,
    charIdx: number,
    field: keyof CharacterProfile,
    value: string
  ) => {
    if (field === 'name') {
      const key = `${pkgId}::${charIdx}`;
      const curPkg = worldCharPackages.find((p) => p.id === pkgId);
      const oldVal = (curPkg?.characters?.[charIdx]?.name || '').trim();
      if (oldVal && !charBaselineNames[key]) {
        setCharBaselineNames((prev) =>
          prev[key] ? prev : { ...prev, [key]: oldVal }
        );
      }
    }
    setWorldCharPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.id !== pkgId) return pkg;
        const nextChars = pkg.characters.map((ch, i) =>
          i === charIdx ? { ...ch, [field]: value } : ch
        );
        return { ...pkg, characters: nextChars };
      })
    );
    setDirtyCharKeys((prev) => ({ ...prev, [`${pkgId}::${charIdx}`]: true }));
    setIsWorldCharConfirmed(false);
  };

  const handleExecuteOutlineRename = (oldName: string, newName: string) => {
    setOutlineCharSyncModal(null);
    let updatedChapterCount = 0;
    let totalReplaceCount = 0;
    const nextOutlines = outlineList.map((item) => {
      if (chapterArchive[item.chapter]?.confirmed) return item;
      const tRes = replaceNameWithKoreanParticles(item.title, oldName, newName);
      const sRes = replaceNameWithKoreanParticles(item.summary, oldName, newName);
      const hit = tRes.count + sRes.count;
      if (hit > 0) {
        updatedChapterCount += 1;
        totalReplaceCount += hit;
        return { ...item, title: tRes.text, summary: sRes.text };
      }
      return item;
    });
    if (updatedChapterCount > 0) {
      setOutlineList(nextOutlines);
      setOutlineVersion((prev) => prev + 1);
      setShowManualRenameBox(false);
      setDriveNotice(
        `✓ 미확정 목차 ${updatedChapterCount}개 장에서 [${oldName}] → [${newName}] (${totalReplaceCount}곳, 조사 자동 보정) 일괄 변경되었습니다.`
      );
    } else {
      setDriveNotice(
        `미확정 장 목차에서 [${oldName}] 이름과 일치하는 항목을 찾지 못했습니다. (확정된 장은 변경되지 않습니다)`
      );
    }
  };

  const handleSyncOutlineWithCharacters = async (
    targetCharacterName?: string,
    overrideTier?: ModelTier
  ) => {
    const tierToUse = overrideTier || selectedTier;
    if (!requireGenreSelectedOrPopup(tierToUse)) return;
    if (outlineList.length === 0) {
      openFriendlyPopup(
        '먼저 30장 인덱스(목차)를 생성해 주세요.',
        tierToUse,
        undefined,
        '📑 목차 확인 안내'
      );
      return;
    }
    const lockedOutlines = outlineList.filter((o) =>
      Boolean(chapterArchive[o.chapter]?.confirmed)
    );
    const editableOutlines = outlineList.filter(
      (o) => !chapterArchive[o.chapter]?.confirmed
    );
    if (editableOutlines.length === 0) {
      openFriendlyPopup(
        '모든 장이 이미 확정되어 변경할 수 있는 미확정 장 목차가 없습니다.',
        tierToUse,
        undefined,
        '📑 목차 잠금 안내'
      );
      return;
    }

    setOutlineCharSyncModal(null);
    setIsSyncingOutlineChar(true);
    try {
      const { worldviewContext, characterContext } = getActiveWorldAndCharContext();
      const data = await requestApi(
        'SYNC_OUTLINE_CHAR',
        {
          genre,
          genreDetail: buildGenreDetailContext(selectedGenres),
          worldviewContext,
          characterContext,
          targetCharacterName: targetCharacterName || '',
          lockedOutlines,
          editableOutlines,
        },
        tierToUse
      );
      const returned: ChapterOutlineItem[] = Array.isArray(data?.outlines)
        ? data.outlines.map((item: any) => ({
            chapter: Number(item?.chapter),
            title: String(item?.title || '').trim(),
            summary: String(item?.summary || '').trim(),
          }))
        : [];
      if (returned.length === 0) {
        throw new Error('반영된 미확정 목차 응답이 비어 있습니다.');
      }
      const updateMap = new Map<number, ChapterOutlineItem>();
      for (const r of returned) {
        if (r.chapter >= 1 && r.chapter <= TOTAL_CHAPTERS && r.title) {
          updateMap.set(r.chapter, r);
        }
      }
      // 이중 잠금: 확정된 장은 절대 덮어쓰지 않음
      const merged = outlineList.map((orig) => {
        if (chapterArchive[orig.chapter]?.confirmed) return orig;
        const updated = updateMap.get(orig.chapter);
        return updated ? { ...orig, title: updated.title, summary: updated.summary } : orig;
      });
      setOutlineList(merged);
      setOutlineVersion((prev) => prev + 1);
      setShowOutlineList(true);
      setDriveNotice(
        `✓ 확정 장(${lockedOutlines.length}개)은 보호하고 미확정 장 목차(${editableOutlines.length}개)에 ${targetCharacterName ? `[${targetCharacterName}] ` : ''}캐릭터 설정을 반영했습니다.`
      );
    } catch (e: any) {
      openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
        handleSyncOutlineWithCharacters(targetCharacterName, nextTier)
      );
    } finally {
      setIsSyncingOutlineChar(false);
    }
  };

  const handleConfirmSingleCharacter = (
    pkgId: string,
    charIdx: number,
    charName: string
  ) => {
    const key = `${pkgId}::${charIdx}`;
    const prevName = (charBaselineNames[key] || '').trim();
    const nextName = (charName || '').trim();
    const nextDirty = { ...dirtyCharKeys };
    delete nextDirty[key];
    setDirtyCharKeys(nextDirty);
    setCharBaselineNames((prev) => ({ ...prev, [key]: nextName }));

    const hasRemainingDirtyInPkg = Object.keys(nextDirty).some((k) =>
      k.startsWith(`${pkgId}::`)
    );
    if (!hasRemainingDirtyInPkg && selectedPackageId === pkgId) {
      setIsWorldCharConfirmed(true);
    }
    setDriveNotice(
      `✓ [${nextName || `인물 #${charIdx + 1}`}] 수정 내용이 확정·저장되었습니다.`
    );

    if (
      prevName.length >= 2 &&
      nextName.length >= 2 &&
      prevName !== nextName &&
      outlineList.length > 0
    ) {
      const affectedChapters = outlineList
        .filter(
          (item) =>
            !chapterArchive[item.chapter]?.confirmed &&
            (item.title.includes(prevName) || item.summary.includes(prevName))
        )
        .map((item) => item.chapter);
      if (affectedChapters.length > 0) {
        setOutlineCharSyncModal({
          isOpen: true,
          mode: 'RENAME',
          pkgId,
          charIdx,
          oldName: prevName,
          newName: nextName,
          affectedChapters,
        });
      }
    }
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
    const tierLower = tierToUse.toLowerCase();
    if (driveConnected && ensEmail) {
      const ensActionKey =
        step === 'NOVEL' ? `text_${tierLower}_chapter` : `text_${tierLower}_meta`;
      const ensRes = await fetch('/api/ens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'CONSUME', actionKey: ensActionKey, memo: `${step}(${tierToUse})` }),
      });
      const ensJson = (await ensRes.json().catch(() => null)) as {
        success?: boolean;
        code?: string;
        error?: string;
        balanceEns?: number;
        earnedEns?: number;
        canUseUltra?: boolean;
      } | null;
      if (!ensRes.ok || !ensJson?.success) {
        setIsEnsChargeOpen(true);
        throw new Error(ensJson?.error || '엔스포인트가 부족합니다.');
      }
      setEnsBalance(ensJson.balanceEns ?? ensBalance);
      setEnsEarned(ensJson.earnedEns ?? ensEarned);
      setEnsCanUseUltra(Boolean(ensJson.canUseUltra));
    }
    const novelSteps = new Set([
      'OUTLINE',
      'WORLD_CHAR_PACKAGES',
      'SERIES_TITLES',
      'NOVEL',
      'ADD_CHARACTER',
      'SYNC_OUTLINE_CHAR',
    ]);
    const endpoint = novelSteps.has(step) ? '/api/novel' : '/api/generate';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        step,
        tier: tierToUse,
        payload,
      }),
    });
    const json = (await res.json().catch(() => null)) as (GenerateApiJsonResponse & {
      needAuth?: boolean;
      authUrl?: string;
    }) | null;
    if (!res.ok || !json?.success) {
      const errMsg = json?.error || `HTTP ${res.status} API 호출 오류`;
      const detail = json?.detail || json?.modelUsed || '';
      const combined = detail ? `${errMsg} (${detail})` : errMsg;
      const errObj = new Error(combined) as Error & { needAuth?: boolean; authUrl?: string };
      if (res.status === 401 || json?.needAuth) {
        errObj.needAuth = true;
        errObj.authUrl = json?.authUrl || '/api/drive/auth';
      }
      throw errObj;
    }
    return json.data;
  };

  const saveChapterToArchive = (
    chapterNum: number,
    contentText: string,
    versionNum: number,
    markConfirmed?: boolean,
    appliedVarsOverride?: AppliedVariableLog[]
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
          appliedVariables:
            appliedVarsOverride !== undefined ? appliedVarsOverride : existing?.appliedVariables,
        },
      };
    });
  };

  const handleSwitchChapter = (targetChapterNum: number) => {
    const clamped = Math.max(1, Math.min(TOTAL_CHAPTERS, targetChapterNum));

    const nextArchive = { ...chapterArchive };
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

    if (clamped !== currentChapter) {
      loadVarSelectionForChapter(activeProjectId, clamped);
    }
    setCurrentChapter(clamped);
    setTtsAudioUrl(chapterTtsMap[clamped]?.audioDataUrl || '');
    setTtsNotice('');
    setIsTtsResultModalOpen(false);
    setDuplicatePublishItem(null);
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
    const missingItems: string[] = [];

    if (selectedGenres.length === 0 && !genre.trim()) {
      missingItems.push('장르 선택');
    }
    if (!isOutlineConfirmed || outlinesSnapshot.length === 0) {
      missingItems.push('목차(인덱스)');
    }
    if (!isWorldCharConfirmed || !selectedPackageId) {
      missingItems.push('세계관 & 캐릭터 시트');
    }

    if (missingItems.length > 0) {
      const missingText = missingItems.join(', ');
      openFriendlyPopup(
        `${missingText}이(가) 아직 확정되지 않았으니 ${missingText}을(를) 먼저 확정 후 다시 요청해 주세요.`,
        tierToUse,
        undefined,
        '🏷️ 제목 추천 사전 확정 안내'
      );
      return;
    }

    setIsTitleSuggestLoading(true);
    try {
      const { worldviewContext, characterContext } = getActiveWorldAndCharContext();
      const data = await requestApi(
        'SERIES_TITLES',
        {
          genre,
          genreDetail: buildGenreDetailContext(selectedGenres),
          protagonistSetting: protagonist,
          worldviewContext,
          characterContext,
          ifEvent: ifVariable.trim(),
          outlineSummary: outlinesSnapshot
            .map((o) => `${o.chapter}장 ${o.title}: ${o.summary}`)
            .join('\n'),
          hookDirective:
            '평범한 문학적 제목을 배제하고, 대중 인기 키워드·갈등·반전·욕망·카타르시스를 살려 클릭을 유도하는 후킹 극대화 제목 4개를 뽑아주세요.',
        },
        tierToUse
      );

      const candidates: string[] = Array.isArray(data?.titles)
        ? data.titles.map((t: any) => String(t || '').trim()).filter(Boolean).slice(0, 4)
        : [];

      if (candidates.length > 0) {
        setSeriesTitleCandidates(candidates);
        if (!selectedSeriesTitle.trim()) {
          setSelectedSeriesTitle(candidates[0]);
          setCustomTitleInput(candidates[0]);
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

  const handleConfirmWorldCharPackage = () => {
    if (!requireGenreSelectedOrPopup(selectedTier)) return;
    if (!selectedPackageId) {
      openFriendlyPopup(
        '세계관 & 캐릭터 시트 통합 후보 중 하나를 선택한 뒤 확정해 주세요.',
        selectedTier,
        undefined,
        '🎭 세계관·캐릭터 선택 안내'
      );
      return;
    }

    const activePkg = worldCharPackages.find((p) => p.id === selectedPackageId);
    let detectedRename: {
      pkgId: string;
      charIdx: number;
      oldName: string;
      newName: string;
      affectedChapters: number[];
    } | null = null;

    if (activePkg && outlineList.length > 0) {
      for (let i = 0; i < activePkg.characters.length; i += 1) {
        const key = `${activePkg.id}::${i}`;
        const prevName = (charBaselineNames[key] || '').trim();
        const nextName = (activePkg.characters[i]?.name || '').trim();
        if (prevName.length >= 2 && nextName.length >= 2 && prevName !== nextName) {
          const affected = outlineList
            .filter(
              (item) =>
                !chapterArchive[item.chapter]?.confirmed &&
                (item.title.includes(prevName) || item.summary.includes(prevName))
            )
            .map((item) => item.chapter);
          if (affected.length > 0) {
            detectedRename = {
              pkgId: activePkg.id,
              charIdx: i,
              oldName: prevName,
              newName: nextName,
              affectedChapters: affected,
            };
            break;
          }
        }
      }
    }

    setDirtyCharKeys({});
    setCharBaselineNames(snapshotCharNames(worldCharPackages));
    setIsWorldCharConfirmed(true);

    if (detectedRename) {
      setOutlineCharSyncModal({
        isOpen: true,
        mode: 'RENAME',
        pkgId: detectedRename.pkgId,
        charIdx: detectedRename.charIdx,
        oldName: detectedRename.oldName,
        newName: detectedRename.newName,
        affectedChapters: detectedRename.affectedChapters,
      });
    }
  };

  const handleConfirmOutline = async () => {
    if (outlineList.length === 0) return;

    const snap = outlineList.map((o) => ({ ...o }));
    setConfirmedOutlineSnapshot(snap);
    setIsOutlineConfirmed(true);
    setShowOutlineList(true);

    if (seriesTitleCandidates.length === 0) {
      await handleRecommendSeriesTitles(snap);
    }
    if (worldCharPackages.length === 0) {
      await performGenerateWorldCharPackages(snap);
    }
  };

  const handleConfirmSeriesTitle = () => {
    const finalTitle = (
      isCustomTitleMode ? customTitleInput : selectedSeriesTitle || customTitleInput
    ).trim();
    if (!finalTitle) return;

    setSelectedSeriesTitle(finalTitle);
    setCustomTitleInput(finalTitle);
    setIsSeriesTitleConfirmed(true);
    setIsCustomTitleMode(false);
  };

const handleConfirmRestartNovelFromChapter1 = async () => {
    setShowRestartConfirmModal(false);
    setChapterArchive({});
    setNovelContent('');
    setCurrentChapter(1);
    setChapterVersion(1);
    clearVarSelectionForChapter(activeProjectId, 1);
    setChapterTtsMap({});
    setTtsAudioUrl('');
    setTtsNotice('');
    setIsTtsResultModalOpen(false);
    setDuplicatePublishItem(null);
    await handleGenerateNovel('NEW_FIRST');
  };

const handleGenerateNovel = async (
    mode: 'NEW_FIRST' | 'BRANCH' | 'NEXT_CHAPTER' = 'BRANCH',
    overrideTier?: ModelTier
  ) => {
    setActiveStage('NOVEL');
    const tierToUse = overrideTier || selectedTier;

    if (!driveConnected && !isChairman) {
      openFriendlyPopup(
        '이 작업은 작업실 입장하신 후 이용하실 수 있습니다',
        tierToUse,
        undefined,
        '🔒 스튜디오 작업실 입장 안내',
        '/api/drive/auth',
        '',
        '스튜디오 작업실 입장하기'
      );
      return;
    }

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

    setGeneratingNovelChapter(targetChapter);
    setGeneratingNovelTier(tierToUse);
    setIsNovelLoading(true);
    try {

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

      const cleanedIfEvent = buildSelectedVariablesPrompt() || ifVariable.trim();

      const data = await requestApi(
        'NOVEL',
        {
          genre,
          genreDetail: buildGenreDetailContext(selectedGenres),
          seriesTitle: currentProjectTitle === '무제' ? '' : currentProjectTitle,
          protagonistSetting: protagonist,
          ifEvent: cleanedIfEvent,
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

      const appliedLogs = buildAppliedVariableLogs(nextVer);
      if (targetChapter !== currentChapter) {
        loadVarSelectionForChapter(activeProjectId, targetChapter);
      }
      setCurrentChapter(targetChapter);
      setChapterVersion(nextVer);
      setNovelContent(fullText);
      saveChapterToArchive(targetChapter, fullText, nextVer, false, appliedLogs);
    } catch (e: any) {
      if (e?.needAuth) {
        openFriendlyPopup(
          '이 작업은 작업실 입장하신 후 이용하실 수 있습니다',
          tierToUse,
          undefined,
          '🔒 스튜디오 작업실 입장 안내',
          e?.authUrl || '/api/drive/auth',
          '',
          '스튜디오 작업실 입장하기'
        );
      } else {
        openFriendlyPopup(e?.message || '', tierToUse, (nextTier) =>
          handleGenerateNovel(mode, nextTier)
        );
      }
} finally {
      setIsNovelLoading(false);
      setGeneratingNovelChapter(null);
      setGeneratingNovelTier(null);
    }
  };

  const handleGenerateStoryboards = async (overrideTier?: ModelTier) => {
    setActiveStage('STORYBOARD');
    const tierToUse = overrideTier || selectedTier;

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
          ifEvent: buildSelectedVariablesPrompt() || ifVariable.trim(),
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
        ? `# ${currentProjectTitle} · 제${currentChapter}장\n\n- 장르: ${genre}\n- 원포인트 시나리오 변경: ${ifVariable}\n\n---\n\n${novelContent}`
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
    const titlePrefix = ` (${currentProjectTitle})`;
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
  const currentSceneNumber = storyboards[selectedSceneIdx]?.sceneNumber || 1;
  const currentClips = videoClipsByScene[currentSceneNumber] || [];
  const isCurrentChapterConfirmed = Boolean(chapterArchive[currentChapter]?.confirmed);

  const visibleProjects = projects.slice(0, MAX_PROJECTS);

  const projectRows: ProjectWorkspaceData[][] = [];
  for (let i = 0; i < visibleProjects.length; i += PROJECTS_PER_ROW) {
    projectRows.push(visibleProjects.slice(i, i + PROJECTS_PER_ROW));
  }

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
      ? 'grid-cols-1 w-full max-w-none'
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
    return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">프로젝트 상태 복원 중...</div>;
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-[#121824]/95 backdrop-blur px-4 sm:px-6 py-3 flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center space-x-3 flex-wrap gap-y-2">
            <a
              href={HOME_URL}
              title="홈페이지 초기화면으로 이동"
              className="inline-flex items-center rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              <img
                src="/nstudio_logo2.jpg"
                alt="N스튜디오 홈"
                className="h-11 w-auto max-w-[320px] object-contain rounded-lg"
              />
            </a>
            <div className="px-2.5 py-1 rounded bg-slate-900 border border-emerald-700/60 text-xs">
              <span className="text-slate-400 mr-1.5">현재 프로젝트:</span>
              <span className="font-bold text-emerald-300">{currentProjectTitle}</span>
            </div>
          </div>

          <div className="flex items-center space-x-2 sm:space-x-3 text-xs flex-wrap gap-y-2">
{driveConnected ? (
              <div className="flex items-center gap-1.5">
                <a
                  href="https://drive.google.com"
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs px-2.5 py-1.5 rounded border font-semibold transition bg-emerald-950/70 hover:bg-emerald-900 text-emerald-300 border-emerald-700"
                  title="구글 드라이브 열기"
                >
                  ✓ 구글 드라이브 연결됨
                </a>
                <button
                  onClick={handleLeaveStudio}
                  className="text-[11px] px-2 py-1.5 rounded border bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700 transition"
                  title="작업실 나가기 (연결 해제)"
                >
                  나가기
                </button>
              </div>
            ) : (
              <a
                href="/api/drive/auth"
                title="구글 동의 화면에서 Google Drive 체크박스를 선택해야 작품 저장이 가능합니다"
                className="text-xs px-3 py-1.5 rounded border font-bold transition bg-indigo-600 hover:bg-indigo-500 text-white border-indigo-400 shadow"
              >
                스튜디오 작업실 입장하기
              </a>
            )}

            <button
              type="button"
              onClick={() => setIsEnsChargeOpen(true)}
              className="flex items-center gap-1.5 rounded-lg border border-amber-500/70 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-amber-200 shadow transition hover:bg-amber-950/50"
              title="클릭하여 엔스포인트 잔액 상세 및 충전 신청"
            >
              <span>💎</span>
              <span className="font-mono text-emerald-300">
                {driveConnected ? `${ensBalance.toLocaleString()}엔스` : '로그인 연동'}
              </span>
              <span className="rounded bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950">
                충전
              </span>
              {unreadGiftCount > 0 && (
                <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white animate-pulse">
                  🎁{unreadGiftCount}
                </span>
              )}
            </button>
            {userGradeInfo.badgeText && (
              <div className="px-2.5 py-1.5 rounded bg-amber-950/60 border border-amber-600/60 text-amber-200 font-bold text-xs">
                {userGradeInfo.badgeText}
              </div>
            )}

            <a
              href="/shop"
              className="text-xs bg-amber-600 hover:bg-amber-500 text-slate-950 border border-amber-400/70 px-3 py-1.5 rounded font-extrabold transition"
            >
              🏪 출판 상점
            </a>
            <button
              type="button"
              onClick={() => void handleOpenVarRepo('LIST')}
              className="text-xs bg-cyan-900 hover:bg-cyan-800 text-cyan-100 border border-cyan-500/70 px-3 py-1.5 rounded font-extrabold transition"
              title="소설·웹툰·숏폼 전 영역에서 활용하는 저자 가변요소 저장소"
            >
              🗂️ 가변요소함 ({variableNotes.length})
            </button>
            <button
              onClick={handleOpenDriveLoadModal}
              className="text-xs bg-cyan-700 hover:bg-cyan-600 text-white border border-cyan-400/50 px-3 py-1.5 rounded font-semibold transition"
            >
              구글드라이브에서 불러오기
            </button>

            <button
              onClick={() =>
                handleSaveToGoogleDriveProjectFolder(
                  `${currentProjectTitle} · 제${currentChapter}장 프로젝트 저장`
                )
              }
              disabled={isDriveSyncing}
              className="text-xs bg-indigo-700 hover:bg-indigo-600 text-white border border-indigo-400/50 px-3 py-1.5 rounded font-semibold transition disabled:opacity-40"
            >
              {isDriveSyncing ? '구글드라이브 저장 중...' : '구글드라이브에저장하기'}
            </button>

            <div className="flex items-center space-x-1 bg-slate-800 p-1 rounded">
              {(['FLASH', 'PRO', 'ULTRA'] as ModelTier[]).map((tier) => {
                const locked =
                  (tier === 'PRO' || tier === 'ULTRA') && !canUseHighTiers;
                return (
                  <button
                    key={tier}
                    onClick={() => handleSelectTier(tier)}
                    title={
                      locked
                        ? '스튜디오 작업실 입장 후 이용 가능'
                        : `${tier} 모드 선택`
                    }
                    className={`px-3 py-1 rounded font-semibold transition flex items-center gap-1 ${
                      selectedTier === tier
                        ? 'bg-emerald-600 text-white'
                        : locked
                        ? 'text-slate-500 hover:text-slate-300'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>{tier}</span>
                    {locked && <span className="text-[10px]">🔒</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="bg-slate-950/95 border border-slate-800 rounded-lg p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-400">
            <span>
              프로젝트 상자 ({visibleProjects.length}/{MAX_PROJECTS}개 · 고정 순서 · 5개 단위 행 구성)
            </span>
            <span>오토세이브 활성화됨 (제목 미지정 시 &apos;무제&apos; 하위 폴더로 자동 반영)</span>
          </div>

          <div className="flex items-start gap-2">
            <button
              onClick={handleCreateNewProject}
              className="shrink-0 h-14 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs border border-emerald-300/60 shadow transition flex items-center justify-center"
            >
              + 새프로젝트
            </button>

            {projectRows.length > 0 && (
              <div className="flex-1 max-h-40 overflow-y-auto space-y-2 pr-1">
                {projectRows.map((row, rowIdx) => (
                  <div
                    key={`proj-row-${rowIdx}`}
                    className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2"
                  >
                    {row.map((proj, colIdx) => {
                      const slotNumber = rowIdx * PROJECTS_PER_ROW + colIdx + 1;
                      const titleText = resolveProjectDisplayTitle(proj);
                      const isCurrent = proj.id === activeProjectId;
                      return (
                        <div
                          key={proj.id}
                          className={`rounded-lg border p-1.5 flex flex-col gap-1 transition ${
                            isCurrent
                              ? 'bg-emerald-950/50 border-emerald-400 ring-1 ring-emerald-400/60'
                              : 'bg-slate-900 border-slate-800 hover:border-slate-700'
                          }`}
                        >
                          <button
                            onClick={() => handleSwitchProject(proj.id)}
                            title={`${slotNumber}번 상자 · ${titleText} 프로젝트로 전환`}
                            className={`w-full px-2 py-1.5 rounded text-left text-xs font-bold truncate transition flex items-center gap-1.5 ${
                              isCurrent
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-800/80 hover:bg-slate-800 text-slate-200'
                            }`}
                          >
                            <span className="text-[10px] opacity-80 shrink-0">#{slotNumber}</span>
                            <span className="truncate">{titleText}</span>
                          </button>
                          <div className="grid grid-cols-2 gap-1">
                            <button
                              onClick={() => handleCopyProject(proj.id)}
                              className="py-1 rounded bg-indigo-950/90 hover:bg-indigo-800 text-indigo-200 border border-indigo-800/70 text-[10px] font-semibold transition"
                            >
                              복사
                            </button>
                            <button
                              onClick={() => requestDeleteProject(proj)}
                              className="py-1 rounded bg-rose-950/90 hover:bg-rose-800 text-rose-200 border border-rose-800/70 text-[10px] font-semibold transition"
                            >
                              삭제
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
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
              <span className="text-indigo-300">드라이브 저장: {lastDriveSavedLabel}</span>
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

      {viewLayout !== 'SINGLE' && (
        <div
          className={`mx-3 sm:mx-4 mt-3 sm:mt-4 bg-slate-900 rounded-lg p-3 sm:p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3 border ${
            activeStage === 'STORYBOARD'
              ? 'border-blue-500/80 ring-1 ring-blue-400/40 shadow-[0_0_20px_rgba(59,130,246,0.2)]'
              : activeStage === 'VIDEO'
                ? 'border-amber-500/90 ring-1 ring-amber-400/50 shadow-[0_0_20px_rgba(217,119,6,0.25)]'
                : 'border-slate-800'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {activeStage === 'NOVEL' ? (
              <div className="relative shrink-0 w-14 h-20 rounded-r-lg rounded-l-[4px] bg-gradient-to-br from-[#2b1d14] via-[#1b120d] to-[#0f0a07] border border-amber-500/50 shadow-[4px_6px_14px_rgba(0,0,0,0.75)] p-1.5 flex flex-col justify-between overflow-hidden">
                <div className="absolute inset-y-0 left-0 w-1.5 bg-gradient-to-r from-amber-300/35 via-amber-500/20 to-black/60 border-r border-amber-400/30" />
                <div className="ml-1 h-full border border-amber-400/45 rounded-[3px] p-1 flex flex-col justify-between min-w-0">
                  <div className="text-[7px] tracking-wider uppercase text-amber-300/80 font-semibold truncate">
                    {genre || '미선택'}
                  </div>
                  <div className="text-[9px] font-serif font-extrabold text-amber-100 leading-tight line-clamp-3 break-words">
                    {currentProjectTitle}
                  </div>
                  <div className="text-[7px] text-amber-300/75 border-t border-amber-400/25 pt-0.5 truncate">
                    {currentChapter}/{TOTAL_CHAPTERS}장
                  </div>
                </div>
              </div>
            ) : (() => {
              const isBlue = activeStage === 'STORYBOARD';
              const pool = isBlue ? webtoonCoverPool : (shortformCoverPool.length > 0 ? shortformCoverPool : webtoonCoverPool);
              const idx = isBlue ? webtoonCoverIdx : shortformCoverIdx;
              const coverSrc = pool[idx]?.src || pool[0]?.src || '';
              return (
                <button
                  type="button"
                  onClick={() => pool.length > 0 && setCoverPickerStage(activeStage)}
                  title={pool.length > 0 ? '클릭하여 표지 이미지 선택' : '확정된 이미지 생성 시 표지 표시'}
                  className={`relative shrink-0 w-14 h-20 rounded-lg overflow-hidden bg-slate-950 border-2 shadow-lg flex items-center justify-center transition ${
                    isBlue ? 'border-blue-400 hover:border-blue-300' : 'border-amber-500 hover:border-amber-400'
                  }`}
                >
                  {coverSrc ? (
                    <img src={coverSrc} alt={currentProjectTitle} className="h-full w-full object-cover" />
                  ) : (
                    <span className={`px-1 text-center text-[8px] font-bold leading-tight ${isBlue ? 'text-blue-300' : 'text-amber-300'}`}>
                      {isBlue ? '웹툰 표지 대기' : '숏폼 표지 대기'}
                    </span>
                  )}
                </button>
              );
            })()}
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="font-bold text-emerald-300 text-sm truncate">
                  현재 프로젝트: 《{currentProjectTitle}》
                </span>
                <span className="text-[11px] bg-slate-800 text-slate-200 px-2 py-0.5 rounded font-semibold">
                  제{activeStage === 'STORYBOARD' ? storyboardChapter : activeStage === 'VIDEO' ? shortformChapter : currentChapter}장 / 총 {TOTAL_CHAPTERS}장
                </span>
                {isSeriesTitleConfirmed && (
                  <span className="text-[10px] bg-amber-950/80 text-amber-300 border border-amber-600/60 px-2 py-0.5 rounded">
                    ✓ 제목 확정됨
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                장르: {genre || '미선택'} · 분할 작업 모드 ({viewLayout === 'SPLIT_2' ? '2분할' : '3분할'})
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => handleOpenStudioFromHeader('NOVEL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                activeStage === 'NOVEL'
                  ? 'bg-emerald-600 text-white border-emerald-300'
                  : 'bg-slate-950 hover:bg-slate-800 text-emerald-300 border-emerald-700/70'
              }`}
            >
              1단계 · 웹소설
            </button>
            <button
              type="button"
              onClick={() => handleOpenStudioFromHeader('STORYBOARD')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                activeStage === 'STORYBOARD'
                  ? 'bg-blue-600 text-white border-blue-300'
                  : 'bg-slate-950 hover:bg-slate-800 text-blue-300 border-blue-700/70'
              }`}
            >
              2단계 · 웹툰
            </button>
            <button
              type="button"
              onClick={() => handleOpenStudioFromHeader('VIDEO')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                activeStage === 'VIDEO'
                  ? 'bg-purple-600 text-white border-purple-300'
                  : 'bg-slate-950 hover:bg-slate-800 text-purple-300 border-purple-700/70'
              }`}
            >
              3단계 · 숏폼영상
            </button>
          </div>
        </div>
      )}

      <main className={`flex-1 grid ${gridColsClass} gap-4 p-3 sm:p-4`}>
        {isStageVisible('NOVEL') && (
          <section
            onClick={() => setActiveStage('NOVEL')}
            className={`${getSectionSpanClass('NOVEL')} bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3`}
          >
            {viewLayout === 'SINGLE' ? (
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-800 pb-3">
                <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                  <div className="relative shrink-0 w-16 h-24 sm:w-24 sm:h-32 rounded-r-lg rounded-l-[4px] bg-gradient-to-br from-[#2b1d14] via-[#1b120d] to-[#0f0a07] border border-amber-500/50 shadow-[4px_6px_14px_rgba(0,0,0,0.75)] p-2 sm:p-2.5 flex flex-col justify-between overflow-hidden">
                    <div className="absolute inset-y-0 left-0 w-2 bg-gradient-to-r from-amber-300/35 via-amber-500/20 to-black/60 border-r border-amber-400/30" />
                    <div className="ml-1.5 sm:ml-2 h-full border border-amber-400/45 rounded-[3px] p-1 sm:p-1.5 flex flex-col justify-between min-w-0">
                      <div className="text-[7px] sm:text-[8px] tracking-wider uppercase text-amber-300/80 font-semibold truncate">
                        {genre || '미선택'}
                      </div>
                      <div className="text-[10px] sm:text-[11px] font-serif font-extrabold text-amber-100 leading-tight line-clamp-3 break-words drop-shadow">
                        {currentProjectTitle}
                      </div>
                      <div className="flex items-center justify-between text-[7px] sm:text-[8px] text-amber-300/75 border-t border-amber-400/25 pt-0.5">
                        <span className="truncate">HARDCOVER</span>
                        <span className="shrink-0">{TOTAL_CHAPTERS}장</span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h2 className="font-bold text-emerald-400 text-xs sm:text-base break-keep">
                        1단계: 웹소설 텍스트 스튜디오 ({currentChapter}장 / 총 {TOTAL_CHAPTERS}장)
                      </h2>
                      {isSeriesTitleConfirmed && (
                        <span className="text-[10px] bg-amber-950/80 text-amber-300 border border-amber-600/60 px-2 py-0.5 rounded max-w-full truncate">
                          ✓ 제목 확정: 《{currentProjectTitle}》
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed break-keep">
                      ① 세계관·캐릭터 통합 세트 확정 → ② 30장 인덱스(목차) 확정 → ③ 제목 확정 및 회차별 본문 완성
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:flex items-center gap-2 shrink-0 w-full md:w-auto">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenStudioFromHeader('STORYBOARD');
                    }}
                    className="h-14 md:h-28 w-full md:w-28 px-2.5 rounded-xl text-xs font-bold border flex flex-row md:flex-col items-center justify-center text-center gap-1.5 shadow-lg transition bg-slate-950 hover:bg-slate-900 text-blue-300 border-blue-700/70"
                  >
                    <span className="text-[10px] opacity-80">2단계</span>
                    <span className="text-xs md:text-sm font-extrabold leading-snug">
                      웹툰 스튜디오
                    </span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenStudioFromHeader('VIDEO');
                    }}
                    className="h-14 md:h-28 w-full md:w-28 px-2.5 rounded-xl text-xs font-bold border flex flex-row md:flex-col items-center justify-center text-center gap-1.5 shadow-lg transition bg-slate-950 hover:bg-slate-900 text-purple-300 border-purple-700/70"
                  >
                    <span className="text-[10px] opacity-80">3단계</span>
                    <span className="text-xs md:text-sm font-extrabold leading-snug">
                      숏폼영상 스튜디오
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h2 className="font-bold text-emerald-400 text-sm">
                  1단계: 웹소설 텍스트 스튜디오 ({currentChapter}장 / 총 {TOTAL_CHAPTERS}장)
                </h2>
              </div>
            )}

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

            <div
              ref={genreSectionRef}
              onClick={(e) => e.stopPropagation()}
              className={`bg-slate-950 border rounded-lg p-3 space-y-2.5 text-xs transition-all duration-300 ${
                highlightGenreSection
                  ? 'border-amber-400 ring-2 ring-amber-400/80 shadow-[0_0_24px_rgba(251,191,36,0.35)]'
                  : 'border-slate-800'
              }`}
            >
              <button
                type="button"
                onClick={() => setIsGenreExpanded((prev) => !prev)}
                className={`w-full flex items-center justify-between gap-2 flex-wrap text-left ${
                  isGenreExpanded ? 'border-b border-slate-800 pb-2' : ''
                }`}
              >
                <div className="space-y-0.5 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-emerald-300">
                      🎭 장르 선택 (최대 4개까지 중복선택 가능)
                    </span>
                    <span className="text-[11px] text-amber-300 font-medium">
                      (현재 {selectedGenres.length}/{MAX_GENRE_SELECTION}개 선택됨)
                    </span>
                  </div>
                  {!isGenreExpanded && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      {selectedGenres.length > 0 ? (
                        selectedGenres.map((g) => (
                          <span
                            key={g}
                            className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-500/70 text-[11px] font-semibold text-emerald-200"
                          >
                            {g}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-500">
                          선택된 장르 없음 — 클릭하여 장르를 펼쳐 선택하세요
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <span className="shrink-0 px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold">
                  {isGenreExpanded ? '▲ 접기' : '▼ 펼치기'}
                </span>
              </button>

              {isGenreExpanded && (
              <div className="max-h-60 overflow-y-auto pr-1 space-y-3">
                {GENRE_GROUPS.map((group) => (
                  <div key={group.category} className="space-y-1.5">
                    <div className="text-[11px] font-bold text-cyan-300 sticky top-0 bg-slate-950 py-1 border-b border-slate-800/80">
                      {group.category}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                      {group.items.map((item) => {
                        const checked = selectedGenres.includes(item.label);
                        return (
                          <label
                            key={item.id}
                            className={`flex items-start gap-2 p-2 rounded border cursor-pointer transition ${
                              checked
                                ? 'bg-emerald-950/35 border-emerald-500/80 text-emerald-100'
                                : 'bg-slate-900/70 border-slate-800 hover:border-slate-700 text-slate-300'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleGenreCheckbox(item.label)}
                              className="mt-0.5 w-3.5 h-3.5 accent-emerald-500 rounded-none shrink-0 cursor-pointer"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[11px] text-white">
                                {item.label}
                              </div>
                              <div className="text-[10px] text-slate-400 leading-snug mt-0.5">
                                {item.description}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
              )}
            </div>

            <div className="space-y-1 text-xs">
              <label className="block text-slate-400">주인공 마스터 외형/설정</label>
              <input
                value={protagonist}
                onChange={(e) => setProtagonist(e.target.value)}
                placeholder="주인공의 외형, 성격, 역할, 특징을 입력하세요"
                className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200 placeholder:text-slate-600"
              />
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
              <div
                onClick={(e) => e.stopPropagation()}
                className="lg:col-span-6 border rounded-lg p-3 space-y-2.5 text-xs bg-slate-950 border-indigo-800/70"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                  <div className="space-y-0.5">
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
                    <div className="text-[11px] text-amber-300 font-medium">
                      {EDIT_GUIDE_NOTICE}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      disabled={isAddingCharacter}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleAddCharacterSlot(selectedPackageId || worldCharPackages[0]?.id);
                      }}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-[11px] font-bold transition"
                    >
                      {isAddingCharacter ? '인물 생성 중...' : '인물추가하기'}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowTopBulkWorldBox((prev) => !prev);
                      }}
                      className="px-2.5 py-1 rounded bg-cyan-900/70 hover:bg-cyan-800 text-cyan-200 text-[11px] font-semibold transition"
                    >
                      {showTopBulkWorldBox ? '일괄 입력 닫기' : '일괄 붙여넣기'}
                    </button>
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
                    {outlineList.length > 0 && (
                      <button
                        type="button"
                        disabled={isSyncingOutlineChar}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleSyncOutlineWithCharacters();
                        }}
                        className="px-2.5 py-1 rounded bg-amber-700 hover:bg-amber-600 disabled:opacity-50 text-white text-[11px] font-semibold transition"
                      >
                        {isSyncingOutlineChar ? '목차 반영 중...' : '목차에 인물 반영'}
                      </button>
                    )}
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

                {showTopBulkWorldBox && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="bg-slate-900 border border-cyan-700/70 rounded p-2.5 space-y-2"
                  >
                    <div className="text-[11px] text-cyan-200 font-semibold">
                      세계관 · 캐릭터 일괄 붙여넣기 (`세트명:`, `시대:`, `배경/환경:`, `가치관:`, `추구/규칙:` 및 `이름:`, `역할:`, `나이/성별:`, `직업:`, `외형/표정:`, `성격:`, `취향/욕망:`)
                    </div>
                    <textarea
                      value={topBulkWorldText}
                      onChange={(e) => setTopBulkWorldText(e.target.value)}
                      rows={6}
                      placeholder={`세트명: 통합 세계관 세트\n시대: 시대 설정\n배경/환경: 배경 및 공간 설정\n가치관: 핵심 가치관 및 갈등 축\n추구/규칙: 세계관 규칙 및 핵심 목표\n이름: 인물명 | 역할 | 나이/성별 | 직업\n외형/표정: 외형 및 표정 특징\n성격: 성격 특징\n취향/욕망: 취향 및 욕망`}
                      className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                    />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleApplyTopBulkWorldview();
                      }}
                      className="w-full py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold"
                    >
                      세계관 & 캐릭터 시트에 한 번에 반영
                    </button>
                  </div>
                )}

                {isPackageLoading ? (
                  <div className="py-8 text-center space-y-1.5">
                    <div className="text-xl animate-bounce">🎭</div>
                    <div className="text-[11px] text-indigo-300">
                      인덱스와 설정 기준 세계관·캐릭터 통합 후보를 구성하는 중입니다...
                    </div>
                  </div>
                ) : worldCharPackages.length === 0 ? (
                  <div className="py-6 text-center text-[11px] text-slate-400">
                    [인물추가하기], [일괄 붙여넣기], [세트 추천] 버튼을 누르거나 목차를 확정한 뒤 세계관 및 캐릭터 세트를 구성해 주세요.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="text-[11px] text-slate-400">
                      후보 제목을 클릭해 펼치거나 각 항목을 직접 수정·추가·일괄 붙여넣기한 뒤 [세트 확정]을 눌러 주세요.
                    </div>
                    {worldCharPackages.slice(0, 4).map((pkg, idx) => {
                      const isExpanded = expandedPackageId === pkg.id;
                      const isSelected = selectedPackageId === pkg.id;
                      const isBulkWorldOpen = Boolean(showBulkWorldBox[pkg.id]);
                      const isBulkCharOpen = Boolean(showBulkCharBox[pkg.id]);
                      const charsToShow = sanitizeCharacterProfiles(
                        pkg.characters,
                        buildFallbackCharacterFromSetting(protagonist, genre)
                      );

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
                              handleSelectWorldCharPackage(pkg.id);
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
                              className="px-3 pb-3 pt-2 border-t border-slate-800/80 space-y-3 text-[11px] text-slate-300 leading-relaxed"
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
                                    {isBulkWorldOpen ? '일괄 입력 닫기' : '세계관 일괄 붙여넣기'}
                                  </button>
                                </div>

                                {isBulkWorldOpen && (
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
                                      placeholder={`시대: 시대 설정\n배경/환경: 배경 및 공간 설정\n가치관: 핵심 가치관\n추구/규칙: 세계관 규칙`}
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
                                  placeholder="세계관 세트명"
                                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-bold text-slate-100"
                                />
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                                  <div>
                                    <div className="text-[10px] text-slate-400 mb-0.5">시대</div>
                                    <input
                                      value={pkg.era}
                                      onChange={(e) =>
                                        handleUpdatePackageField(pkg.id, 'era', e.target.value)
                                      }
                                      className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                    />
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-slate-400 mb-0.5">배경/환경</div>
                                    <input
                                      value={pkg.environment}
                                      onChange={(e) =>
                                        handleUpdatePackageField(pkg.id, 'environment', e.target.value)
                                      }
                                      className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                    />
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-slate-400 mb-0.5">가치관</div>
                                    <input
                                      value={pkg.valuesAndEthos}
                                      onChange={(e) =>
                                        handleUpdatePackageField(pkg.id, 'valuesAndEthos', e.target.value)
                                      }
                                      className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                    />
                                  </div>
                                  <div>
                                    <div className="text-[10px] text-slate-400 mb-0.5">추구/규칙</div>
                                    <input
                                      value={pkg.goalAndRule}
                                      onChange={(e) =>
                                        handleUpdatePackageField(pkg.id, 'goalAndRule', e.target.value)
                                      }
                                      className="w-full bg-slate-900 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                    />
                                  </div>
                                </div>
                              </div>

                              <div className="bg-slate-950/90 border border-slate-800 rounded p-2.5 space-y-2">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <div>
                                    <div className="font-bold text-amber-300 text-[11px]">
                                      👤 등장인물 시트 ({charsToShow.length}/{MAX_CHARACTERS}명)
                                    </div>
                                    <div className="text-[10px] text-amber-200/90 mt-0.5">
                                      {CHARACTER_EDIT_NOTICE}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setShowBulkCharBox((prev) => ({
                                          ...prev,
                                          [pkg.id]: !prev[pkg.id],
                                        }));
                                      }}
                                      className="px-2 py-0.5 rounded bg-amber-900/70 hover:bg-amber-800 text-amber-200 text-[10px] font-semibold"
                                    >
                                      {isBulkCharOpen ? '캐릭터 일괄 닫기' : '캐릭터 일괄 붙여넣기'}
                                    </button>
                                  </div>
                                </div>

                                {isBulkCharOpen && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    className="bg-slate-900 border border-amber-800/60 rounded p-2 space-y-1.5"
                                  >
                                    <textarea
                                      value={bulkCharText[pkg.id] || ''}
                                      onChange={(e) =>
                                        setBulkCharText((prev) => ({
                                          ...prev,
                                          [pkg.id]: e.target.value,
                                        }))
                                      }
                                      rows={4}
                                      placeholder={`이름: 인물명 | 역할 | 나이/성별 | 직업\n외형/표정: 외형 및 표정\n성격: 성격\n취향/욕망: 취향 및 욕망`}
                                      className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                                    />
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleApplyBulkCharacters(pkg.id);
                                      }}
                                      className="w-full py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold"
                                    >
                                      캐릭터 시트에 반영
                                    </button>
                                  </div>
                                )}

                                <div className="space-y-2">
                                  {charsToShow.map((ch, cIdx) => (
                                    <div
                                      key={`${pkg.id}-char-${cIdx}`}
                                      className="bg-slate-900 border border-slate-800 rounded p-2 space-y-1.5"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[10px] font-bold text-slate-400">
                                          인물 #{cIdx + 1}
                                        </span>
                                        <div className="flex items-center gap-1">
                                          {(() => {
                                            const charDirty = Boolean(
                                              dirtyCharKeys[`${pkg.id}::${cIdx}`]
                                            );
                                            return (
                                              <button
                                                type="button"
                                                disabled={!charDirty}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  handleConfirmSingleCharacter(
                                                    pkg.id,
                                                    cIdx,
                                                    ch.name
                                                  );
                                                }}
                                                className={`px-2 py-0.5 rounded text-[10px] font-bold transition ${
                                                  charDirty
                                                    ? 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-300 shadow cursor-pointer'
                                                    : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed'
                                                }`}
                                              >
                                                {charDirty ? '확정하기' : '확정됨'}
                                              </button>
                                            );
                                          })()}
                                          {charsToShow.length > 1 && (
                                            <button
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                requestRemoveCharacterSlot(pkg.id, cIdx, ch.name);
                                              }}
                                              className="px-1.5 py-0.5 rounded bg-rose-950/90 hover:bg-rose-800 text-rose-200 text-[10px] font-semibold"
                                            >
                                              삭제
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                        <input
                                          value={ch.name}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(pkg.id, cIdx, 'name', e.target.value)
                                          }
                                          placeholder="이름"
                                          className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-white font-semibold"
                                        />
                                        <input
                                          value={ch.role}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(pkg.id, cIdx, 'role', e.target.value)
                                          }
                                          placeholder="역할"
                                          className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                        />
                                        <input
                                          value={ch.ageGender}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(pkg.id, cIdx, 'ageGender', e.target.value)
                                          }
                                          placeholder="나이/성별"
                                          className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                        />
                                        <input
                                          value={ch.job}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(pkg.id, cIdx, 'job', e.target.value)
                                          }
                                          placeholder="직업"
                                          className="bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                        />
                                      </div>
                                      <input
                                        value={ch.appearanceAndExpression}
                                        onChange={(e) =>
                                          handleUpdateCharacterField(
                                            pkg.id,
                                            cIdx,
                                            'appearanceAndExpression',
                                            e.target.value
                                          )
                                        }
                                        placeholder="외형/표정"
                                        className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                      />
                                      <input
                                        value={ch.personality}
                                        onChange={(e) =>
                                          handleUpdateCharacterField(pkg.id, cIdx, 'personality', e.target.value)
                                        }
                                        placeholder="성격"
                                        className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                      />
                                      <input
                                        value={ch.tasteAndDesire}
                                        onChange={(e) =>
                                          handleUpdateCharacterField(pkg.id, cIdx, 'tasteAndDesire', e.target.value)
                                        }
                                        placeholder="취향/욕망"
                                        className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-200"
                                      />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div
                onClick={(e) => e.stopPropagation()}
                className="lg:col-span-6 border rounded-lg p-3 space-y-2.5 text-xs bg-slate-950 border-amber-700/70"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-bold text-amber-300">
                        🏷️ 시리즈 제목 추천 및 확정
                      </span>
                      {isSeriesTitleConfirmed && (
                        <span className="text-[10px] bg-amber-950 text-amber-300 border border-amber-600/70 px-2 py-0.5 rounded">
                          ✓ 《{currentProjectTitle}》 확정됨
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-amber-300 font-medium">
                      {EDIT_GUIDE_NOTICE}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRecommendSeriesTitles(outlineList);
                      }}
                      disabled={isTitleSuggestLoading}
                      className="px-2.5 py-1 rounded bg-amber-700 hover:bg-amber-600 text-white text-[11px] font-semibold transition disabled:opacity-40"
                    >
                      {isTitleSuggestLoading ? '추천 중...' : '제목 추천'}
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsCustomTitleMode(true);
                        setIsSeriesTitleConfirmed(false);
                      }}
                      className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold transition"
                    >
                      직접 입력
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleConfirmSeriesTitle();
                      }}
                      className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition"
                    >
                      제목 확정
                    </button>
                  </div>
                </div>

                {isTitleSuggestLoading ? (
                  <div className="py-5 text-center space-y-1">
                    <div className="text-lg animate-bounce">🏷️</div>
                    <div className="text-[11px] text-amber-300">
                      장르·세계관·30장 목차에 어울리는 제목 후보를 고르는 중입니다...
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {seriesTitleCandidates.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {seriesTitleCandidates.map((titleCand, idx) => {
                          const active = !isCustomTitleMode && selectedSeriesTitle === titleCand;
                          return (
                            <button
                              key={`${titleCand}-${idx}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setIsCustomTitleMode(false);
                                setSelectedSeriesTitle(titleCand);
                                setCustomTitleInput(titleCand);
                                setIsSeriesTitleConfirmed(false);
                              }}
                              className={`p-2 rounded border text-left text-xs font-semibold transition ${
                                active
                                  ? 'bg-amber-950/50 border-amber-400 text-amber-200'
                                  : 'bg-slate-900 border-slate-800 hover:border-slate-700 text-slate-300'
                              }`}
                            >
                              {idx + 1}. {titleCand}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-400">
                        제목 직접 입력 또는 선택 제목 수정 (상단 프로젝트명 및 표지·드라이브 하위 폴더명과 동기화)
                      </label>
                      <input
                        value={isCustomTitleMode ? customTitleInput : selectedSeriesTitle}
                        onChange={(e) => {
                          const val = e.target.value;
                          setIsCustomTitleMode(true);
                          setCustomTitleInput(val);
                          setSelectedSeriesTitle(val);
                          setIsSeriesTitleConfirmed(false);
                        }}
                        placeholder="원하는 작품 제목을 입력하세요 (예: 무제 또는 정식 제목)"
                        className="w-full bg-slate-900 border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white font-semibold"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-950 border border-cyan-900/70 rounded-lg p-3 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-cyan-300">
                    📑 30장 인덱스(목차) {outlineVersion > 0 ? `(v${outlineVersion})` : ''}
                  </span>
                  {isOutlineConfirmed && (
                    <span className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                      ✓ 확정 완료
                    </span>
                  )}
                  <span className="text-[11px] text-amber-300 font-medium">
                    {EDIT_GUIDE_NOTICE}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <select
                    value={outlineExportFormat}
                    onChange={(e) => setOutlineExportFormat(e.target.value as ExportFormat)}
                    className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200"
                  >
                    <option value="TXT">TXT</option>
                    <option value="MD">MD</option>
                  </select>
                  <button
                    onClick={handleDownloadOutlineFile}
                    disabled={outlineList.length === 0}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-200 text-[11px] font-semibold disabled:opacity-40"
                  >
                    목차 저장
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowManualRenameBox((prev) => !prev)}
                    disabled={outlineList.length === 0}
                    className="px-2.5 py-1 rounded bg-amber-800/80 hover:bg-amber-700 disabled:opacity-40 text-amber-100 text-[11px] font-semibold"
                  >
                    {showManualRenameBox ? '이름 변경 닫기' : '인물명 일괄 변경'}
                  </button>
                  <button
                    onClick={() => setShowBulkOutlineBox((prev) => !prev)}
                    className="px-2.5 py-1 rounded bg-cyan-900/70 hover:bg-cyan-800 text-cyan-200 text-[11px] font-semibold"
                  >
                    {showBulkOutlineBox ? '일괄 입력 닫기' : '목차 일괄 붙여넣기'}
                  </button>
                  <button
                    onClick={() => handleGenerateOutline(outlineList.length > 0)}
                    disabled={isOutlineLoading}
                    className="px-2.5 py-1 rounded bg-cyan-700 hover:bg-cyan-600 text-white text-[11px] font-semibold disabled:opacity-40"
                  >
                    {isOutlineLoading
                      ? '생성 중...'
                      : outlineList.length > 0
                      ? '목차 재생성'
                      : '30장 목차 생성'}
                  </button>
                  <button
                    onClick={handleConfirmOutline}
                    disabled={outlineList.length === 0}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold disabled:opacity-40"
                  >
                    목차 확정
                  </button>
                  {outlineList.length > 0 && (
                    <button
                      onClick={() => setShowOutlineList((prev) => !prev)}
                      className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px]"
                    >
                      {showOutlineList ? '접기' : '펼치기'}
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  목차 수정·재생성 요청 의도 (선택 입력 — 예: 중반 갈등 강화, 결말 반전 추가 등)
                </label>
                <input
                  value={outlineIntent}
                  onChange={(e) => setOutlineIntent(e.target.value)}
                  placeholder="목차 재생성이나 수정 시 반영할 방향·의도를 입력하세요"
                  className="w-full bg-slate-900 border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-600"
                />
              </div>

              {showManualRenameBox && (
                <div className="bg-slate-900 border border-amber-700/70 rounded p-2.5 space-y-2">
                  <div className="text-[11px] text-amber-200 font-semibold">
                    🔁 미확정 장 목차 인물명 일괄 변경 (0엔스 · 한글 조사 자동 보정 · 확정된 장 보호)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      value={manualOldName}
                      onChange={(e) => setManualOldName(e.target.value)}
                      placeholder="이전 이름 (예: 엘라)"
                      className="bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-[11px] text-white"
                    />
                    <input
                      value={manualNewName}
                      onChange={(e) => setManualNewName(e.target.value)}
                      placeholder="새 이름 (예: 엘란트라)"
                      className="bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-[11px] text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const oldN = manualOldName.trim();
                        const newN = manualNewName.trim();
                        if (oldN.length < 2 || !newN) {
                          setDriveNotice('이전 이름(2글자 이상)과 새 이름을 모두 입력해 주세요.');
                          return;
                        }
                        handleExecuteOutlineRename(oldN, newN);
                      }}
                      className="rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold py-1.5 px-3"
                    >
                      미확정 장 일괄 변경 (0엔스)
                    </button>
                  </div>
                </div>
              )}

              {showBulkOutlineBox && (
                <div className="bg-slate-900 border border-cyan-800/70 rounded p-2.5 space-y-2">
                  <div className="text-[11px] text-cyan-200 font-semibold">
                    30장 목차 일괄 붙여넣기 (`1장 제목 | 줄거리` 또는 줄 단위 입력 시 1~30장에 자동 매핑)
                  </div>
                  <textarea
                    value={bulkOutlineText}
                    onChange={(e) => setBulkOutlineText(e.target.value)}
                    rows={6}
                    placeholder={`1장 첫 번째 에피소드 제목 | 1장 줄거리 요약\n2장 두 번째 에피소드 제목 | 2장 줄거리 요약\n3장 세 번째 에피소드 제목 | 3장 줄거리 요약`}
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                  />
                  <button
                    onClick={handleApplyBulkOutline}
                    className="w-full py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold"
                  >
                    1~30장 목차에 한 번에 반영
                  </button>
                </div>
              )}

              {isOutlineLoading ? (
                <div className="py-8 text-center space-y-1.5">
                  <div className="text-xl animate-bounce">📑</div>
                  <div className="text-[11px] text-cyan-300">
                    {selectedTier} 모델로 1장~30장 전체 서사 인덱스를 구성하고 있습니다...
                  </div>
                </div>
              ) : outlineList.length === 0 ? (
                <div className="py-5 text-center text-[11px] text-slate-400">
                  [30장 목차 생성]을 누르거나 [목차 일괄 붙여넣기]로 30장 인덱스를 먼저 준비해 주세요.
                </div>
              ) : (
                showOutlineList && (
                  <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
                    {outlineList.map((item) => {
                      const isCur = item.chapter === currentChapter;
                      return (
                        <div
                          key={item.chapter}
                          className={`p-2 rounded border space-y-1 ${
                            isCur
                              ? 'bg-emerald-950/30 border-emerald-500/70'
                              : 'bg-slate-900/70 border-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              onClick={() => handleSwitchChapter(item.chapter)}
                              className="text-left font-bold text-[11px] text-cyan-300 hover:underline"
                            >
                              제{item.chapter}장 이동
                            </button>
                            {isCur && (
                              <span className="text-[10px] text-emerald-300 font-semibold">
                                현재 선택 장
                              </span>
                            )}
                          </div>
                          <input
                            value={item.title}
                            onChange={(e) =>
                              handleUpdateOutlineItem(item.chapter, 'title', e.target.value)
                            }
                            placeholder={`제${item.chapter}장 제목`}
                            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] font-semibold text-white"
                          />
                          <textarea
                            value={item.summary}
                            onChange={(e) =>
                              handleUpdateOutlineItem(item.chapter, 'summary', e.target.value)
                            }
                            rows={2}
                            placeholder={`제${item.chapter}장 핵심 사건 및 전개 요약`}
                            className="w-full bg-slate-950 border border-slate-800 rounded px-2 py-1 text-[11px] text-slate-300"
                          />
                        </div>
                      );
                    })}
                  </div>
                )
              )}
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-950 border border-cyan-900/60 rounded-lg p-3 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-cyan-300">
                    🧩 가변요소 (제{currentChapter}장 반영)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleOpenVarRepo('LIST')}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-[11px] font-bold transition"
                  >
                    가변요소 저장소
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenVarApply()}
                    className="px-2.5 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-bold transition"
                  >
                    가변요소 적용
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenVarRepo('HISTORY')}
                    className="px-2 py-1 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-200 text-[11px] font-semibold transition"
                  >
                    적용 이력
                  </button>
                </div>
                {currentOutline && (
                  <span className="text-[11px] text-slate-400 truncate max-w-md">
                    목차: {currentOutline.title} — {currentOutline.summary}
                  </span>
                )}
              </div>
              {selectedVarIds.length === 0 ? (
                <div className="text-[11px] text-slate-500">
                  선택된 가변요소가 없습니다. [가변요소 적용]에서 원석 메모와 활용 지침을 지정해 이번 장에 반영할 수 있습니다.
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {selectedVarIds.map((vid, idx) => {
                    const labelTitle =
                      variableNotes.find((n) => n.id === vid)?.title ||
                      selectedVarTitles[idx] ||
                      '가변요소';
                    const dirText = (selectedVarDirectives[vid] || '').trim();
                    const appliedMatch = (chapterArchive[currentChapter]?.appliedVariables || []).find(
                      (a) => a.id === vid && (a.directive || '').trim() === dirText,
                    );
                    return (
                      <span
                        key={vid}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                          appliedMatch
                            ? 'border-emerald-500/70 bg-emerald-950/60 text-emerald-200'
                            : 'border-amber-500/70 border-dashed bg-amber-950/40 text-amber-100'
                        }`}
                      >
                        <span className="text-[10px]">{appliedMatch ? '🟢반영됨' : '🟡대기'}</span>
                        <span>{labelTitle}</span>
                        {dirText && (
                          <span className="max-w-[140px] truncate rounded bg-black/35 px-1.5 py-0.5 text-[10px] text-cyan-200">
                            지침: {dirText}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            const nextIds = selectedVarIds.filter((id) => id !== vid);
                            const nextTitles = nextIds
                              .map((id) => variableNotes.find((n) => n.id === id)?.title || '')
                              .filter(Boolean);
                            const nextDirectives = { ...selectedVarDirectives };
                            delete nextDirectives[vid];
                            setSelectedVarIds(nextIds);
                            setSelectedVarTitles(nextTitles);
                            setSelectedVarDirectives(nextDirectives);
                            persistVarSelection(activeProjectId, currentChapter, nextIds, nextTitles, nextDirectives);
                          }}
                          className="text-slate-300 hover:text-white font-bold"
                        >
                          ✕
                        </button>
                      </span>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => clearVarSelectionForChapter(activeProjectId, currentChapter)}
                    className="px-2 py-0.5 text-[10px] text-slate-400 hover:text-rose-300 underline"
                  >
                    전체 해제
                  </button>
                </div>
              )}
              {(chapterArchive[currentChapter]?.appliedVariables || []).length > 0 && (
                <div className="rounded border border-emerald-900/60 bg-emerald-950/20 px-2.5 py-1.5 text-[10px] text-emerald-200/90">
                  ✓ 제{currentChapter}장 최근 생성 반영 이력:{' '}
                  {(chapterArchive[currentChapter]?.appliedVariables || [])
                    .map((a) => (a.directive ? `${a.title}(${a.directive})` : a.title))
                    .join(' · ')}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const isCh1Confirmed = Boolean(chapterArchive[1]?.confirmed);
                  if (!driveConnected && !isChairman) {
                    openFriendlyPopup(
                      '이 작업은 작업실 입장하신 후 이용하실 수 있습니다',
                      selectedTier,
                      undefined,
                      '🔒 스튜디오 작업실 입장 안내',
                      '/api/drive/auth',
                      '',
                      '스튜디오 작업실 입장하기'
                    );
                    return;
                  }
                  if (isCh1Confirmed) {
                    setShowRestartConfirmModal(true);
                  } else {
                    void handleGenerateNovel('NEW_FIRST');
                  }
                }}
                disabled={isNovelLoading}
                className="bg-emerald-700 hover:bg-emerald-600 disabled:opacity-40 text-white font-semibold py-2 px-3 rounded text-xs transition"
              >
                {isNovelLoading
                  ? '집필 중...'
                  : chapterArchive[1]?.confirmed
                  ? '1장부터 새로쓰기'
                  : '1장 지금 생성하기'}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleGenerateNovel('BRANCH');
                }}
                disabled={isNovelLoading}
                className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-semibold py-2 px-3 rounded text-xs transition"
              >
                {isNovelLoading
                  ? '집필 중...'
                  : `제${currentChapter}장 다른 전개로 쓰기 (v${chapterVersion + 1})`}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleGenerateNovel('NEXT_CHAPTER');
                }}
                disabled={isNovelLoading || currentChapter >= TOTAL_CHAPTERS}
                className="bg-teal-600 hover:bg-teal-500 disabled:opacity-40 text-white font-semibold py-2 px-3 rounded text-xs transition"
              >
                {currentChapter >= TOTAL_CHAPTERS
                  ? '30장 완료'
                  : `다음 제${currentChapter + 1}장 이어쓰기`}
              </button>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-950 border border-amber-800/60 rounded-lg p-3 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-bold text-amber-300">
                  🛡️ 직접 작성·변경·외부 원고 저작권 책임 확인
                </div>
                {isCurrentChapterConfirmed && (
                  <span className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                    ✓ 제{currentChapter}장 원고 확정됨
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                직접 작성·수정하거나 외부에서 불러온 원고(텍스트·파일)의 저작권 및 법적 책임은 이용자 본인에게 있음을 확인합니다.
              </p>

              <div className="flex items-center gap-4 flex-wrap pt-1">
                <label className="inline-flex items-center gap-2 cursor-pointer text-emerald-200 font-semibold">
                  <input
                    type="checkbox"
                    checked={copyrightChoice === 'YES'}
                    onChange={(e) => {
                      if (e.target.checked) {
                        recordCopyrightAgreement('저작권 책임 확인 체크(예)', novelContent);
                      } else {
                        setCopyrightChoice('UNSELECTED');
                      }
                    }}
                    className="w-4 h-4 accent-emerald-500 rounded-none cursor-pointer"
                  />
                  <span>예 (책임 확인 및 동의)</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer text-rose-200 font-semibold">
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
                    className="w-4 h-4 accent-rose-500 rounded-none cursor-pointer"
                  />
                  <span>아니오</span>
                </label>

                <label
                  onClick={handleExternalTextFileClickOrChange}
                  className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-cyan-200 text-[11px] font-semibold cursor-pointer"
                >
                  외부 TXT 파일 불러오기
                  <input
                    type="file"
                    accept=".txt,.md,text/plain,text/markdown"
                    onChange={handleExternalTextFileClickOrChange}
                    className="hidden"
                  />
                </label>

                <button
                  onClick={handleConfirmChapter}
                  className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold transition"
                >
                  {isCurrentChapterConfirmed
                    ? `✓ 제${currentChapter}장 확정 완료`
                    : `제${currentChapter}장 확정`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!isCurrentChapterConfirmed) {
                      openFriendlyPopup(
                        '지금 장을 확정하셔야 이용하실 수 있습니다',
                        selectedTier,
                        undefined,
                        '📤 출판하기 안내'
                      );
                      return;
                    }
                    setPublishNotice('');
                    setIsPublishModalOpen(true);
                  }}
                  className={`px-3 py-1 rounded text-[11px] font-bold transition border ${
                    isCurrentChapterConfirmed
                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950 border-amber-300'
                      : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                  }`}
                >
                  📤 출판하기
                </button>
              </div>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-950 border border-indigo-800/60 rounded-lg p-3 space-y-2 text-xs"
            >
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-indigo-300">
                      🎙️ 보이스북 MP3 제작 (제{currentChapter}장 · 200엔스)
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                        ttsVoiceSource === 'live' || ttsVoiceSource === 'cache'
                          ? 'border-emerald-700/70 bg-emerald-950/70 text-emerald-300'
                          : 'border-amber-700/70 bg-amber-950/60 text-amber-200'
                      }`}
                    >
                      화자 풀: {ttsVoiceSource === 'live' ? `실시간 ${ttsVoiceOptions.length}종` : ttsVoiceSource === 'cache' ? `캐시 ${ttsVoiceOptions.length}종` : ttsVoiceSource === 'loading' ? '조회 중' : `폴백 ${ttsVoiceOptions.length}종`}
                    </span>
                    {chapterTtsMap[currentChapter]?.combined && (
                      <span className="rounded border border-emerald-600/70 bg-emerald-950 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        ✓ 소설 결합됨
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[10px] text-slate-400 mr-0.5">빠른 선택:</span>
                    {([
                      { key: 'male', label: '남성' },
                      { key: 'female', label: '여성' },
                      { key: 'calm', label: '차분' },
                    ] as const).map((preset) => {
                      const active = voiceType === preset.key && selectedVoiceName === TTS_LEGACY_VOICE_MAP[preset.key];
                      return (
                        <button
                          key={preset.key}
                          type="button"
                          disabled={isTtsLoading}
                          onClick={() => {
                            setVoiceType(preset.key);
                            setSelectedVoiceName(TTS_LEGACY_VOICE_MAP[preset.key]);
                            if (preset.key === 'calm') {
                              const calmMood = TTS_MOOD_OPTIONS.find((m) => m.key === 'calm');
                              setTtsMood('calm');
                              if (calmMood) {
                                setTtsSpeed(calmMood.speakingRate);
                                setTtsPitch(calmMood.pitch);
                              }
                            }
                          }}
                          className={`rounded border px-2 py-0.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                            active
                              ? 'border-indigo-400 bg-indigo-600/40 text-indigo-100'
                              : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    value={selectedVoiceName}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setSelectedVoiceName(nextName);
                      const found = ttsVoiceOptions.find((v) => v.name === nextName);
                      if (found?.gender === 'FEMALE') setVoiceType('female');
                      else if (found?.gender === 'MALE') setVoiceType('male');
                    }}
                    disabled={isTtsLoading}
                    title="Google Cloud TTS ko-KR 화자(Voice) 선택"
                    className="max-w-[260px] rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 disabled:opacity-50"
                  >
                    {(['neural2', 'wavenet', 'standard'] as const).map((tierKey) => {
                      const groupVoices = ttsVoiceOptions.filter((v) => v.tier === tierKey);
                      if (groupVoices.length === 0) return null;
                      return (
                        <optgroup key={tierKey} label={TTS_TIER_GROUP_LABELS[tierKey]}>
                          {groupVoices.map((v) => (
                            <option key={v.name} value={v.name}>
                              {v.label}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                  </select>

                  <select
                    value={ttsSpeed}
                    onChange={(e) => {
                      const rate = Number(e.target.value);
                      setTtsSpeed(rate);
                      if (ttsAudioRef.current) ttsAudioRef.current.playbackRate = rate;
                    }}
                    disabled={isTtsLoading}
                    title="말하기 속도 (서버 합성 범위 0.75x ~ 1.25x)"
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 disabled:opacity-50"
                  >
                    <option value={0.8}>0.8x</option>
                    <option value={0.88}>0.88x</option>
                    <option value={0.9}>0.9x</option>
                    <option value={0.92}>0.92x</option>
                    <option value={1.0}>1.0x</option>
                    <option value={1.06}>1.06x</option>
                    <option value={1.1}>1.1x</option>
                    <option value={1.12}>1.12x</option>
                    <option value={1.2}>1.2x</option>
                    <option value={1.25}>1.25x</option>
                    <option value={1.3}>1.3x</option>
                    <option value={1.5}>1.5x</option>
                  </select>

                  {(() => {
                    const activeVoice = ttsVoiceOptions.find((v) => v.name === selectedVoiceName);
                    const pitchSupported = activeVoice ? activeVoice.supportsPitch : !/Chirp/i.test(selectedVoiceName);
                    return (
                      <>
                        <select
                          value={ttsPitch}
                          onChange={(e) => setTtsPitch(Number(e.target.value))}
                          disabled={isTtsLoading || !pitchSupported}
                          title={pitchSupported ? '음높이(pitch)' : '선택한 모델은 음높이(pitch) 파라미터를 지원하지 않아 자동 제외됩니다.'}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 disabled:opacity-40"
                        >
                          <option value={-4}>음높이 -4</option>
                          <option value={-3.5}>음높이 -3.5</option>
                          <option value={-2}>음높이 -2</option>
                          <option value={-1.5}>음높이 -1.5</option>
                          <option value={-0.5}>음높이 -0.5</option>
                          <option value={0}>음높이 0</option>
                          <option value={1}>음높이 +1</option>
                          <option value={2}>음높이 +2</option>
                          <option value={4}>음높이 +4</option>
                        </select>
                        {!pitchSupported && (
                          <span className="rounded border border-amber-600/60 bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                            음높이 자동 제외
                          </span>
                        )}
                      </>
                    );
                  })()}

                  <button
                    type="button"
                    disabled={isTtsLoading}
                    onClick={async () => {
                      if (!novelContent.trim() || novelContent.trim().length < 30) {
                        openFriendlyPopup(
                          '제' + currentChapter + '장 본문이 비어 있거나 너무 짧습니다(30자 이상 필요). 먼저 본문을 작성해 주세요.',
                          selectedTier,
                          undefined,
                          '🎙️ 본문 확인 안내'
                        );
                        return;
                      }
                      if (!isCurrentChapterConfirmed) {
                        openFriendlyPopup(
                          '지금 장을 확정하셔야 보이스북을 제작하실 수 있습니다.',
                          selectedTier,
                          undefined,
                          '🎙️ 보이스북 제작 안내'
                        );
                        return;
                      }
                      setIsTtsLoading(true);
                      setTtsNotice(`제${currentChapter}장 구간별 음성 생성 중... (${selectedVoiceName})`);
                      try {
                        const idempKey = `${currentChapter}_${Date.now()}`;
                        const res = await fetch('/api/ens', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({
                            action: 'TTS',
                            title: currentProjectTitle,
                            text: novelContent,
                            chapterNo: currentChapter,
                            voiceType,
                            voiceName: selectedVoiceName,
                            mood: ttsMood === 'default' ? undefined : ttsMood,
                            speakingRate: ttsSpeed,
                            pitch: ttsPitch,
                            idempotencyKey: idempKey,
                          }),
                        });
                        const rawText = await res.text();
                        let json: {
                          success?: boolean;
                          audioDataUrl?: string;
                          balanceEns?: number;
                          earnedEns?: number;
                          chunkCount?: number;
                          voiceName?: string;
                          mood?: string | null;
                          filteredParams?: string[];
                          fallbackApplied?: boolean;
                          error?: string;
                        } = {};
                        try {
                          json = JSON.parse(rawText);
                        } catch {
                          // non-JSON response
                        }
                        if (typeof json.balanceEns === 'number') setEnsBalance(json.balanceEns);
                        if (typeof json.earnedEns === 'number') setEnsEarned(json.earnedEns);
                        if (!res.ok || !json.success || !json.audioDataUrl) {
                          setTtsNotice(json.error || `보이스북 생성 실패 (HTTP ${res.status}: ${rawText.slice(0, 120)})`);
                          return;
                        }
                        const usedVoice = json.voiceName || selectedVoiceName;
                        const filteredNote =
                          Array.isArray(json.filteredParams) && json.filteredParams.length > 0
                            ? ` · 자동제외:${json.filteredParams.join(',')}`
                            : '';
                        const fallbackNote = json.fallbackApplied ? ' · 폴백적용' : '';
                        const moodLabel = TTS_MOOD_OPTIONS.find((m) => m.key === ttsMood)?.label || '기본';
                        setChapterTtsMap((prev) => ({
                          ...prev,
                          [currentChapter]: {
                            audioDataUrl: json.audioDataUrl!,
                            voiceType,
                            voiceName: usedVoice,
                            mood: ttsMood,
                            pitch: ttsPitch,
                            speed: ttsSpeed,
                            combined: prev[currentChapter]?.combined,
                          },
                        }));
                        setTtsAudioUrl(json.audioDataUrl);
                        setIsTtsPlayerOpen(true);
                        setIncludeTtsInPublish(true);
                        setTtsNotice(`✓ 제${currentChapter}장 보이스북 MP3 완성! (${usedVoice} · ${moodLabel} · ${json.chunkCount || 1}구간 병합${filteredNote}${fallbackNote} · 200엔스 차감)`);
                        setIsTtsResultModalOpen(true);
                      } finally {
                        setIsTtsLoading(false);
                      }
                    }}
                    className="ml-auto rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3 py-1 text-[11px] font-bold text-white transition"
                  >
                    {isTtsLoading ? '음성 생성 중...' : '🎙️ 보이스북 제작 (200엔스)'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-400 mr-0.5">톤/모드:</span>
                  {TTS_MOOD_OPTIONS.map((m) => {
                    const active = ttsMood === m.key;
                    return (
                      <button
                        key={m.key}
                        type="button"
                        disabled={isTtsLoading}
                        onClick={() => {
                          setTtsMood(m.key);
                          setTtsSpeed(m.speakingRate);
                          setTtsPitch(m.pitch);
                          if (ttsAudioRef.current) ttsAudioRef.current.playbackRate = m.speakingRate;
                        }}
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                          active
                            ? 'border-cyan-400 bg-cyan-600/30 text-cyan-100'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {ttsNotice && <div className="text-[11px] font-semibold text-emerald-300">{ttsNotice}</div>}
              {ttsAudioUrl && (
                isTtsPlayerOpen ? (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <audio
                      ref={ttsAudioRef}
                      controls
                      src={ttsAudioUrl}
                      onLoadedMetadata={() => {
                        if (ttsAudioRef.current) ttsAudioRef.current.playbackRate = ttsSpeed;
                      }}
                      className="h-9 flex-1 min-w-[200px]"
                    />
                    <button
                      type="button"
                      onClick={() => setIsTtsResultModalOpen(true)}
                      className="rounded bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-[11px] font-bold text-white"
                    >
                      🔗 소설에 결합/출판
                    </button>
                    <a
                      href={ttsAudioUrl}
                      download={`${currentProjectTitle}_제${currentChapter}장_보이스북.mp3`}
                      className="rounded bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-white"
                    >
                      🎧 MP3 다운로드
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        if (ttsAudioRef.current) {
                          ttsAudioRef.current.pause();
                          ttsAudioRef.current.currentTime = 0;
                        }
                        setIsTtsPlayerOpen(false);
                      }}
                      className="rounded bg-slate-700 hover:bg-slate-600 px-3 py-1.5 text-[11px] font-bold text-slate-100"
                    >
                      ✕ 닫기
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setIsTtsPlayerOpen(true)}
                      className="rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 px-3 py-1.5 text-[11px] font-bold text-indigo-200"
                    >
                      ▶️ 플레이어 다시 열기
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsTtsResultModalOpen(true)}
                      className="rounded bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-[11px] font-bold text-white"
                    >
                      🔗 소설에 결합/출판
                    </button>
                    <a
                      href={ttsAudioUrl}
                      download={`${currentProjectTitle}_제${currentChapter}장_보이스북.mp3`}
                      className="rounded bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-white"
                    >
                      🎧 MP3 다운로드
                    </a>
                  </div>
                )
              )}
            </div>
            <div className="flex-1 bg-slate-950 border border-slate-800 rounded p-3 flex flex-col space-y-2 min-h-[340px]">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2 flex-wrap">
                <span className="text-xs text-slate-400 font-medium">
                  제{currentChapter}장 본문 (v{chapterVersion}) · {novelContent.length.toLocaleString()}자
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCopyNovel();
                    }}
                    disabled={!novelContent}
                    className="text-[11px] bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 px-2.5 py-1 rounded transition"
                  >
                    {copiedNovel ? '✓ 복사됨' : '본문 복사'}
                  </button>
                  <select
                    value={novelExportFormat}
                    onChange={(e) => setNovelExportFormat(e.target.value as ExportFormat)}
                    onClick={(e) => e.stopPropagation()}
                    className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200"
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
                    className="text-[11px] bg-cyan-800 hover:bg-cyan-700 disabled:opacity-40 text-white px-2.5 py-1 rounded font-semibold transition"
                  >
                    원고 저장
                  </button>
                </div>
              </div>

              {isNovelLoading ? (
                <div className="flex-1 flex flex-col items-center justify-center space-y-2 py-12">
                  <div className="text-2xl animate-bounce">✍️</div>
<div className="text-xs text-emerald-400 font-medium">
                    {generatingNovelTier || selectedTier} 엔진이 제
                    {generatingNovelChapter ?? currentChapter}장 웹소설 원고를 집필 중입니다...
                  </div>
                </div>
              ) : (
                <textarea
                  value={novelContent}
                  onChange={(e) => {
                    const nextText = e.target.value;
                    setNovelContent(nextText);
                    saveChapterToArchive(currentChapter, nextText, chapterVersion);
                  }}
                  placeholder={`제${currentChapter}장 웹소설 본문이 여기에 표시됩니다. 생성된 내용을 직접 수정하거나 새 원고를 입력할 수 있습니다.`}
                  className="flex-1 w-full bg-transparent text-sm text-slate-200 leading-relaxed resize-none focus:outline-none min-h-[260px]"
                />
              )}
            </div>

            {Object.keys(chapterArchive).length > 0 && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="bg-slate-950/80 border border-slate-800 rounded p-2.5 space-y-1.5"
              >
                <div className="text-[11px] text-slate-400 font-semibold">
                  저장된 회차 아카이브 (클릭 시 해당 장으로 이동)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(chapterArchive)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([chNum, entry]) => {
                      const num = Number(chNum);
                      const isSelected = num === currentChapter;
                      return (
                        <button
                          key={num}
                          onClick={() => handleSwitchChapter(num)}
                          className={`px-2.5 py-1 rounded text-[11px] border transition ${
                            isSelected
                              ? 'bg-emerald-600 text-white border-emerald-400 font-semibold'
                              : entry?.confirmed
                              ? 'bg-emerald-950/60 text-emerald-200 border-emerald-700/80'
                              : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500'
                          }`}
                        >
                          제{num}장 {entry?.confirmed ? '✓확정' : `(v${entry.version})`}
                        </button>
                      );
                    })}
                </div>
              </div>
            )}


          </section>
        )}

        {isStageVisible('STORYBOARD') && (
          <section
            onClick={() => setActiveStage('STORYBOARD')}
            className={`${getSectionSpanClass('STORYBOARD')} bg-slate-900 border-2 border-blue-500/80 ring-1 ring-blue-400/40 shadow-[0_0_24px_rgba(59,130,246,0.22)] rounded-xl p-4 flex flex-col space-y-3`}
          >
            {viewLayout === 'SINGLE' ? (
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-blue-800/70 pb-3">
                <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                  <div className="flex flex-col items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (webtoonCoverPool.length > 0) setCoverPickerStage('STORYBOARD');
                      }}
                      title={webtoonCoverPool.length > 0 ? '클릭하여 다른 확정 웹툰 컷으로 표지 변경' : '웹툰 컷을 확정하면 랜덤 표지가 표시됩니다'}
                      className="group relative w-16 h-24 sm:w-24 sm:h-32 rounded-lg overflow-hidden bg-slate-950 border-2 border-blue-400 shadow-[0_4px_16px_rgba(59,130,246,0.35)] flex flex-col items-center justify-center transition hover:border-blue-300"
                    >
                      {webtoonCoverPool[webtoonCoverIdx]?.src ? (
                        <>
                          <img
                            src={webtoonCoverPool[webtoonCoverIdx].src}
                            alt={`${currentProjectTitle} 웹툰 표지`}
                            className="h-full w-full object-cover"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-blue-950/85 px-1 py-0.5 text-[9px] font-bold text-blue-200 border-t border-blue-500/50">
                            표지 선택 ({webtoonCoverPool.length}컷)
                          </div>
                        </>
                      ) : (
                        <div className="p-1.5 text-center space-y-1">
                          <div className="text-lg">🖼️</div>
                          <div className="text-[9px] font-bold text-blue-300 leading-tight">
                            컷 확정 시
                            <br />
                            랜덤 표지 표시
                          </div>
                        </div>
                      )}
                    </button>
                  </div>

                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h2 className="font-bold text-blue-400 text-xs sm:text-base break-keep">
                        2단계: 웹툰 스튜디오 (제{storyboardChapter}장 / 총 {TOTAL_CHAPTERS}장)
                      </h2>
                      {isSeriesTitleConfirmed && (
                        <span className="text-[10px] bg-amber-950/80 text-amber-300 border border-amber-600/60 px-2 py-0.5 rounded max-w-full truncate">
                          ✓ 제목 확정: 《{currentProjectTitle}》
                        </span>
                      )}
                      <span className="text-[10px] bg-blue-950 border border-blue-700/70 px-2 py-0.5 rounded text-blue-200 font-semibold">
                        확정 {webtoonCoverPool.length}컷
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed break-keep">
                      장면 컷 분할 · 일관된 캐릭터 구도 연출 · 웹툰 이미지 생성 및 상점 출판
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:flex items-center gap-2 shrink-0 w-full md:w-auto">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenStudioFromHeader('NOVEL');
                    }}
                    className="h-14 md:h-28 w-full md:w-28 px-2.5 rounded-xl text-xs font-bold border flex flex-row md:flex-col items-center justify-center text-center gap-1.5 shadow-lg transition bg-slate-950 hover:bg-slate-900 text-emerald-300 border-emerald-700/70"
                  >
                    <span className="text-[10px] opacity-80">1단계</span>
                    <span className="text-xs md:text-sm font-extrabold leading-snug">
                      웹소설 스튜디오
                    </span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenStudioFromHeader('VIDEO');
                    }}
                    className="h-14 md:h-28 w-full md:w-28 px-2.5 rounded-xl text-xs font-bold border flex flex-row md:flex-col items-center justify-center text-center gap-1.5 shadow-lg transition bg-slate-950 hover:bg-slate-900 text-purple-300 border-purple-700/70"
                  >
                    <span className="text-[10px] opacity-80">3단계</span>
                    <span className="text-xs md:text-sm font-extrabold leading-snug">
                      숏폼영상 스튜디오
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h2 className="font-bold text-blue-400 text-sm">
                  2단계: 웹툰 스튜디오 (제{storyboardChapter}장)
                </h2>
                <span className="text-[11px] bg-slate-800 px-2 py-0.5 rounded text-slate-400">
                  {storyboards.length}컷
                </span>
              </div>
            )}

            <StoryboardPanel
              projectTitle={currentProjectTitle}
              globalTier={selectedTier}
              initialChapterNumber={storyboardChapter}
              onChapterChange={(ch) => setStoryboardChapter(Math.max(1, Math.min(TOTAL_CHAPTERS, ch)))}
              protagonistSetting={protagonist}
              stage1Characters={getActiveWorldAndCharContext().activePkg?.characters || []}
              onConfirmedImagesChange={handleWebtoonCoverImages}
              onEnsChange={(nextBal, nextEarn, canUltra) => {
                setEnsBalance(nextBal);
                setEnsEarned(nextEarn);
                setEnsCanUseUltra(canUltra);
              }}
              onNeedEnsCharge={(msg) => {
                setIsEnsChargeOpen(true);
                if (msg) {
                  openFriendlyPopup(msg, selectedTier, undefined, '💎 엔스포인트 안내');
                }
              }}
              chapters={outlineList.map((o) => ({
                chapterNumber: o.chapter,
                title: `제${o.chapter}장 · ${o.title}`,
                content: chapterArchive[o.chapter]?.content || o.summary || '',
              }))}
            />

            <button
              onClick={(e) => {
                e.stopPropagation();
                handleOpenStudioFromHeader('VIDEO');
              }}
              className="w-full bg-purple-600 hover:bg-purple-500 text-white font-semibold py-2.5 px-4 rounded text-xs transition"
            >
              3단계: 숏폼 프롬프트·영상 스튜디오 열기 →
            </button>
          </section>
        )}

        {isStageVisible('VIDEO') && (
          <section
            onClick={() => setActiveStage('VIDEO')}
            className={`${getSectionSpanClass('VIDEO')} bg-slate-900/60 border-2 border-amber-500/90 ring-1 ring-amber-400/50 shadow-[0_0_24px_rgba(217,119,6,0.28)] rounded-xl p-2 sm:p-3 flex flex-col space-y-3`}
          >
            {viewLayout === 'SINGLE' && (
              <div className="bg-slate-900 border border-amber-600/60 rounded-lg p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                  <div className="flex flex-col items-center gap-1 shrink-0">
                    {(() => {
                      const activePool = shortformCoverPool.length > 0 ? shortformCoverPool : webtoonCoverPool;
                      const activeSrc = activePool[shortformCoverIdx]?.src || activePool[0]?.src || '';
                      return (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (activePool.length > 0) setCoverPickerStage('VIDEO');
                          }}
                          title={activePool.length > 0 ? '클릭하여 다른 컷 이미지로 숏폼 표지 변경' : '2단계 웹툰 컷 완성 시 랜덤 표지가 표시됩니다'}
                          className="group relative w-16 h-24 sm:w-24 sm:h-32 rounded-lg overflow-hidden bg-slate-950 border-2 border-amber-500 shadow-[0_4px_18px_rgba(217,119,6,0.4)] flex flex-col items-center justify-center transition hover:border-amber-400"
                        >
                          {activeSrc ? (
                            <>
                              <img
                                src={activeSrc}
                                alt={`${currentProjectTitle} 숏폼 표지`}
                                className="h-full w-full object-cover"
                              />
                              <div className="absolute inset-x-0 bottom-0 bg-amber-950/90 px-1 py-0.5 text-[9px] font-bold text-amber-200 border-t border-amber-500/60">
                                표지 선택 ({activePool.length}컷)
                              </div>
                            </>
                          ) : (
                            <div className="p-1.5 text-center space-y-1">
                              <div className="text-lg">🎬</div>
                              <div className="text-[9px] font-bold text-amber-300 leading-tight">
                                컷 완성 시
                                <br />
                                랜덤 표지 표시
                              </div>
                            </div>
                          )}
                        </button>
                      );
                    })()}
                  </div>

                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h2 className="font-bold text-amber-300 text-xs sm:text-base break-keep">
                        3단계: 숏폼영상 스튜디오 ({shortformChapter}장 / 총 {TOTAL_CHAPTERS}장)
                      </h2>
                      {isSeriesTitleConfirmed && (
                        <span className="text-[10px] bg-amber-950/80 text-amber-300 border border-amber-600/60 px-2 py-0.5 rounded max-w-full truncate">
                          ✓ 제목 확정: 《{currentProjectTitle}》
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed break-keep">
                      10초 단위 영상 프롬프트 구성 · 장면별 모션 연출 및 숏폼 제작
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 md:flex items-center gap-2 shrink-0 w-full md:w-auto">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenStudioFromHeader('NOVEL');
                    }}
                    className="h-14 md:h-28 w-full md:w-28 px-2.5 rounded-xl text-xs font-bold border flex flex-row md:flex-col items-center justify-center text-center gap-1.5 shadow-lg transition bg-slate-950 hover:bg-slate-900 text-emerald-300 border-emerald-700/70"
                  >
                    <span className="text-[10px] opacity-80">1단계</span>
                    <span className="text-xs md:text-sm font-extrabold leading-snug">
                      웹소설 스튜디오
                    </span>
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleOpenStudioFromHeader('STORYBOARD');
                    }}
                    className="h-14 md:h-28 w-full md:w-28 px-2.5 rounded-xl text-xs font-bold border flex flex-row md:flex-col items-center justify-center text-center gap-1.5 shadow-lg transition bg-slate-950 hover:bg-slate-900 text-blue-300 border-blue-700/70"
                  >
                    <span className="text-[10px] opacity-80">2단계</span>
                    <span className="text-xs md:text-sm font-extrabold leading-snug">
                      웹툰 스튜디오
                    </span>
                  </button>
                </div>
              </div>
            )}
            <ShortformStudioPanel
              projectTitle={currentProjectTitle}
              chapterNumber={shortformChapter}
              onCoverImagesChange={handleShortformCoverImages}
              globalTier={selectedTier}
              balanceEns={ensBalance}
              driveConnected={driveConnected}
              layoutMode={viewLayout}
              isChairman={isChairman}
              novelContent={chapterArchive[shortformChapter]?.content?.trim() || (shortformChapter === currentChapter ? novelContent.trim() : '') || ''}
              shortformPromptsEntry={shortformPromptsByChapter[shortformChapter] || null}
              allChaptersPromptsMap={shortformPromptsByChapter}
              onChangeChapter={(ch) => setShortformChapter(Math.max(1, Math.min(TOTAL_CHAPTERS, ch)))}
              onSaveChapterPrompts={(ch, nextClips, confirmed) => {
                setShortformPromptsByChapter((prev) => ({
                  ...prev,
                  [ch]: {
                    clips: nextClips,
                    confirmed,
                    confirmedAt: confirmed ? new Date().toISOString() : prev[ch]?.confirmedAt,
                    updatedAt: new Date().toISOString(),
                  },
                }));
              }}
              worldviewText={getActiveWorldAndCharContext().worldviewContext}
              characterText={getActiveWorldAndCharContext().characterContext}
              onEnsChange={(nextBal, nextEarn, canUltra) => { setEnsBalance(nextBal); setEnsEarned(nextEarn); setEnsCanUseUltra(canUltra); }}
              onNeedEnsCharge={(msg) => { setIsEnsChargeOpen(true); if (msg) { openFriendlyPopup(msg, selectedTier, undefined, '💎 엔스포인트 안내'); } }}
              onSaveToDrive={() =>
                void handleSaveToGoogleDriveProjectFolder(
                  `${currentProjectTitle} · 제${shortformChapter}장 숏폼 프롬프트 저장`
                )
              }
              onNotice={(msg) => setDriveNotice(msg)}
            />
          </section>
        )}
      </main>

      {driveNotice && (
        <div className="fixed bottom-4 right-4 z-40 max-w-md bg-slate-900 border border-emerald-500/70 text-slate-100 rounded-lg shadow-2xl p-3.5 text-xs flex items-start gap-2.5">
          <span className="text-emerald-400 font-bold shrink-0">✓</span>
          <div className="flex-1 leading-relaxed">{driveNotice}</div>
          <button
            onClick={() => setDriveNotice('')}
            className="text-slate-400 hover:text-white text-xs font-bold shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {isDriveListModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-cyan-500/60 rounded-xl max-w-2xl w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-base font-bold text-cyan-300">
                ☁️ 구글 드라이브 저장 프로젝트 목록
              </h3>
              <button
                onClick={() => setIsDriveListModalOpen(false)}
                className="text-slate-400 hover:text-white text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {isDriveListLoading ? (
              <div className="py-10 text-center text-xs text-cyan-300">
                구글 드라이브 폴더와 저장된 프로젝트를 조회하는 중입니다...
              </div>
            ) : driveProjectList.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                구글 드라이브에 불러올 수 있는 저장 프로젝트가 없습니다.
              </div>
            ) : (
              <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
                {driveProjectList.map((item) => {
                  const isLoadingThis = isLoadingDriveProjectId === item.fileId;
                  return (
                    <div
                      key={item.fileId}
                      className="p-3 rounded-lg bg-slate-950 border border-slate-800 hover:border-cyan-600/70 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-xs font-bold text-white truncate">
                          {item.projectTitle}
                        </div>
                        <div className="text-[11px] text-cyan-300 truncate">
                          경로: {item.folderPath} · 파일: {item.fileName}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          진행: 제{item.currentChapter}장 · 목차 {item.outlineCount}장 · 수정:{' '}
                          {item.modifiedTime || item.savedAt}
                        </div>
                      </div>
                      <button
                        onClick={() => handleSelectDriveProjectToLoad(item)}
                        disabled={Boolean(isLoadingDriveProjectId)}
                        className="shrink-0 px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-semibold transition"
                      >
                        {isLoadingThis ? '불러오는 중...' : '불러오기'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-slate-800">
              <button
                onClick={() => setIsDriveListModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirmModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-rose-500/60 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-rose-300">🗑️ 프로젝트 삭제 확인</h3>
            <p className="text-xs text-slate-200 leading-relaxed">
              [{deleteConfirmModal.projectTitle}] 프로젝트를 삭제하시겠습니까?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() =>
                  setDeleteConfirmModal({ isOpen: false, projectId: '', projectTitle: '' })
                }
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                취소
              </button>
              <button
                onClick={executeDeleteProject}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {charDeleteModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-rose-500/60 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-rose-300">👤 등장인물 삭제 확인</h3>
            <p className="text-xs text-slate-200 leading-relaxed">
              [{charDeleteModal.charName}] 인물을 캐릭터 시트에서 삭제하시겠습니까?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() =>
                  setCharDeleteModal({ isOpen: false, pkgId: '', charIdx: -1, charName: '' })
                }
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                취소
              </button>
              <button
                onClick={executeRemoveCharacterSlot}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                삭제하기
              </button>
            </div>
          </div>
        </div>
      )}

      {changeScopeModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-500/60 rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-amber-300">⚙️ 변경 적용 범위 선택</h3>
            <p className="text-xs text-slate-200 leading-relaxed font-semibold">
              {changeScopeModal.heading}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                onClick={() => handleApplyChangeScopeChoice('RESTART_FROM_1')}
                className="p-3 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-600/70 text-left space-y-1 transition"
              >
                <div className="text-xs font-bold text-rose-200">1. 1장부터 새로 시작</div>
                <div className="text-[11px] text-rose-100/80 leading-snug">
                  기존 진행 내역을 초기화하고 1장부터 처음부터 다시 구성합니다.
                </div>
              </button>
              <button
                onClick={() => handleApplyChangeScopeChoice('CONTINUE_FROM_NOW')}
                className="p-3 rounded-lg bg-emerald-950/70 hover:bg-emerald-900 border border-emerald-600/70 text-left space-y-1 transition"
              >
                <div className="text-xs font-bold text-emerald-200">2. 지금부터 이어서 진행</div>
                <div className="text-[11px] text-emerald-100/80 leading-snug">
                  기존 확정 이력을 유지한 채 변경 사항을 이후 진행부터 반영합니다.
                </div>
              </button>
            </div>
            <div className="flex justify-end pt-2 border-t border-slate-800">
              <button
                onClick={() =>
                  setChangeScopeModal({ isOpen: false, target: null, heading: '' })
                }
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                취소
              </button>
            </div>
          </div>
        </div>
      )}

      {outlineCharSyncModal?.isOpen && (
        <div
          onClick={() => setOutlineCharSyncModal(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-amber-500/70 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-amber-300">
              {outlineCharSyncModal.mode === 'RENAME'
                ? '🔁 목차 인물명 일괄 변경 (0엔스)'
                : '✨ 미확정 장 목차에 새 인물 반영'}
            </h3>
            {outlineCharSyncModal.mode === 'RENAME' ? (
              <p className="text-xs text-slate-200 leading-relaxed">
                미확정 목차 <span className="font-bold text-amber-200">{outlineCharSyncModal.affectedChapters.length}개 장</span>
                (제{outlineCharSyncModal.affectedChapters.slice(0, 6).join(', ')}장
                {outlineCharSyncModal.affectedChapters.length > 6 ? ' 등' : ''})에 이전 이름{' '}
                <span className="font-bold text-rose-300">[{outlineCharSyncModal.oldName}]</span>이(가) 포함되어 있습니다.{' '}
                새 이름 <span className="font-bold text-emerald-300">[{outlineCharSyncModal.newName}]</span>(으)로
                한글 조사까지 자동 보정해 일괄 변경할까요?
              </p>
            ) : (
              <p className="text-xs text-slate-200 leading-relaxed">
                새로 추가된 <span className="font-bold text-emerald-300">[{outlineCharSyncModal.newName}]</span> 인물을
                미확정 목차 <span className="font-bold text-amber-200">{outlineCharSyncModal.affectedChapters.length}개 장</span>에
                AI로 자연스럽게 반영할까요? (확정된 장의 목차·본문은 절대 변경되지 않습니다.)
              </p>
            )}
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setOutlineCharSyncModal(null)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                {outlineCharSyncModal.mode === 'RENAME' ? '이름만 변경' : '나중에'}
              </button>
              <button
                type="button"
                disabled={isSyncingOutlineChar}
                onClick={() => {
                  if (outlineCharSyncModal.mode === 'RENAME') {
                    handleExecuteOutlineRename(
                      outlineCharSyncModal.oldName,
                      outlineCharSyncModal.newName
                    );
                  } else {
                    void handleSyncOutlineWithCharacters(outlineCharSyncModal.newName);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold"
              >
                {outlineCharSyncModal.mode === 'RENAME'
                  ? '미확정 장 일괄 변경 (0엔스)'
                  : '미확정 장 목차에 반영'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRestartConfirmModal && (
        <div
          onClick={() => setShowRestartConfirmModal(false)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border border-rose-500/70 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-rose-300">
              ⚠️ 1장부터 새로쓰기 경고
            </h3>
            <p className="text-xs text-slate-200 leading-relaxed font-semibold">
              1장부터 새로 쓰면 이전에 작성된 모든 내용이 삭제되고 초기화됩니다. 이것에 동의하시나요?
            </p>
            <p className="text-[11px] text-slate-400">
              * 웹소설 본문 및 회차 아카이브만 초기화되며, 2단계 웹툰·3단계 숏폼영상 데이터는 유지됩니다.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRestartConfirmModal(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRestartNovelFromChapter1()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
              >
                동의
              </button>
            </div>
          </div>
        </div>
      )}

      {showCopyrightModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-amber-500/60 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-amber-300">
              🛡️ 원고 저작권 책임 확인
            </h3>
            <p className="text-xs text-slate-200 leading-relaxed">
              직접 작성·변경하거나 외부에서 불러온 원고의 저작권 책임이 본인에게 있음을 확인하십니까?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                onClick={() => handleConfirmCopyrightModal('NO')}
                className="px-4 py-2 rounded-lg bg-rose-900 hover:bg-rose-800 text-rose-100 text-xs font-semibold"
              >
                아니오
              </button>
              <button
                onClick={() => handleConfirmCopyrightModal('YES')}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
              >
                예 (동의 및 적용)
              </button>
            </div>
          </div>
        </div>
      )}

      {modalState.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-emerald-500/50 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-bold text-emerald-300">{modalState.title}</h3>
              <button
                onClick={closeFriendlyPopup}
                className="text-slate-400 hover:text-white text-sm font-bold"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-200 leading-relaxed">{modalState.message}</p>

            {modalState.detailMessage && (
              <div className="text-[11px] text-slate-400 bg-slate-950 border border-slate-800 rounded p-2 break-all">
                {modalState.detailMessage}
              </div>
            )}

{modalState.authUrl && (
              <div className="pt-1 space-y-1.5">
                <div className="rounded border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
                  ☑️ 구글 동의 화면에서 [Google Drive 파일] 체크박스를 반드시 체크해 주세요.
                </div>
                <a
                  href={modalState.authUrl}
                  className="inline-flex items-center justify-center w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition"
                >
                  {modalState.authButtonLabel || '스튜디오 작업실 입장하기 →'}
                </a>
              </div>
            )}

            {modalState.suggestedTiers.length > 0 && modalState.retryAction && (
              <div className="space-y-2 pt-1">
                <div className="text-[11px] text-amber-300 font-semibold">
                  다른 엔진으로 바로 전환해 다시 시도할 수 있어요:
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {modalState.suggestedTiers.map((altTier) => (
                    <button
                      key={altTier}
                      onClick={async () => {
                        const action = modalState.retryAction;
                        closeFriendlyPopup();
                        setSelectedTier(altTier);
                        if (action) await action(altTier);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition"
                    >
                      {altTier}로 전환해 다시 시도
                    </button>
                  ))}
                </div>
              </div>
            )}

            {modalState.actionButtonLabel && modalState.onActionButtonClick && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const act = modalState.onActionButtonClick;
                    closeFriendlyPopup();
                    if (act) act();
                  }}
                  className="inline-flex items-center justify-center w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition shadow"
                >
                  {modalState.actionButtonLabel}
                </button>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              {modalState.retryAction && (
                <button
                  onClick={async () => {
                    const action = modalState.retryAction;
                    closeFriendlyPopup();
                    if (action) await action();
                  }}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition"
                >
                  다시 시도
                </button>
              )}
              <button
                onClick={closeFriendlyPopup}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
              >
                확인
              </button>
            </div>
          </div>
        </div>
)}

      {isTtsResultModalOpen && (
        <div
          onClick={() => setIsTtsResultModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-indigo-500/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-base font-bold text-indigo-300">
                🎙️ 제{currentChapter}장 보이스북 MP3 생성 완료
              </h3>
              <button
                type="button"
                onClick={() => setIsTtsResultModalOpen(false)}
                className="text-sm font-bold text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              음성 합성이 완료되었습니다. 바로 들어보시거나, 현재 소설 출판물에 보이스북을 일체화하여 결합할 수 있습니다.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setIsTtsResultModalOpen(false);
                  setIsTtsPlayerOpen(true);
                  setTimeout(() => {
                    if (ttsAudioRef.current) {
                      ttsAudioRef.current.currentTime = 0;
                      ttsAudioRef.current.playbackRate = ttsSpeed;
                      void ttsAudioRef.current.play().catch(() => {});
                    }
                  }, 80);
                }}
                className="rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-emerald-500"
              >
                🎧 듣기
              </button>
              <button
                type="button"
                onClick={async () => {
                  setIsTtsResultModalOpen(false);
                  setChapterTtsMap((prev) => ({
                    ...prev,
                    [currentChapter]: {
                      audioDataUrl: ttsAudioUrl,
                      voiceType,
                      voiceName: selectedVoiceName,
                      mood: ttsMood,
                      pitch: ttsPitch,
                      speed: ttsSpeed,
                      combined: true,
                    },
                  }));
                  setIncludeTtsInPublish(true);
                  setDuplicatePublishItem(null);
                  setPublishNotice('✓ 제' + currentChapter + '장 보이스북(TTS)이 소설에 결합되었습니다. 출판 등록을 완료해 주세요!');
                  try {
                    const chkRes = await fetch('/api/shop', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      credentials: 'include',
                      body: JSON.stringify({
                        action: 'CHECK_DUPLICATE',
                        category: 'novel',
                        title: currentProjectTitle,
                        chapterNo: currentChapter,
                      }),
                    });
                    const chkJson = (await chkRes.json().catch(() => ({}))) as {
                      exists?: boolean;
                      existingItem?: {
                        id: string;
                        title: string;
                        chapterNo: number;
                        revision: number;
                        hasAudio: boolean;
                      } | null;
                    };
                    if (chkJson.exists && chkJson.existingItem) {
                      setDuplicatePublishItem(chkJson.existingItem);
                      setPublishNotice('이미 출판된 동일 소설이 있습니다. 기존 상품에 결합(교체)할지 새로 등록할지 선택해 주세요.');
                    }
                  } catch {
                    // ignore pre-check error
                  }
                  setIsPublishModalOpen(true);
                }}
                className="rounded-lg bg-indigo-600 px-3 py-2.5 text-xs font-bold text-white hover:bg-indigo-500"
              >
                🔗 소설에 결합하기
              </button>
              <button
                type="button"
                onClick={() => setIsTtsResultModalOpen(false)}
                className="rounded-lg bg-slate-800 px-3 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                취소
              </button>
            </div>
          </div>
        </div>
      )}

      {isPublishModalOpen && (
        <div
          onClick={() => {
            setIsPublishModalOpen(false);
            setDuplicatePublishItem(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-amber-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <h3 className="text-base font-bold text-amber-300">📤 출판 상점 등록 ({currentProjectTitle})</h3>
            <p className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs font-semibold leading-relaxed text-amber-100">
              수익배분은 50:50이며, 안정적인 유료 열람 서비스를 위해 출판된 작품 파일은 엔스튜디오 운영진 보안 저장소에 보관·관리됩니다. 동의하시나요?
            </p>
            {ttsAudioUrl && (
              <label className="flex items-center gap-2 rounded-lg border border-indigo-500/50 bg-indigo-950/40 p-2.5 text-xs font-semibold text-indigo-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeTtsInPublish}
                  onChange={(e) => setIncludeTtsInPublish(e.target.checked)}
                  className="h-4 w-4 accent-indigo-500 cursor-pointer"
                />
                <span>🎙️ 제{currentChapter}장 보이스북(TTS) 함께 일체화하여 출판</span>
              </label>
            )}
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setPublishCompleted(false)}
                className={`flex-1 rounded-lg border py-2 font-bold ${!publishCompleted ? 'border-emerald-400 bg-emerald-600/20 text-emerald-200' : 'border-slate-700 bg-slate-950 text-slate-400'}`}
              >
                연재 등록 (80엔스 고정)
              </button>
              <button
                type="button"
                onClick={() => setPublishCompleted(true)}
                className={`flex-1 rounded-lg border py-2 font-bold ${publishCompleted ? 'border-amber-400 bg-amber-500/20 text-amber-200' : 'border-slate-700 bg-slate-950 text-slate-400'}`}
              >
                완결본 (가격 직접 설정)
              </button>
            </div>
            {publishCompleted && (
              <div className="space-y-1 text-xs">
                <label className="text-slate-300">완결본 판매가 (100엔스 단위 짝수)</label>
                <input
                  type="number"
                  step={100}
                  min={200}
                  value={publishCustomPrice}
                  onChange={(e) => setPublishCustomPrice(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-3 py-1.5 font-bold text-amber-200"
                />
              </div>
            )}
            {duplicatePublishItem && (
              <div className="space-y-2 rounded-lg border border-amber-400/70 bg-amber-950/50 p-3 text-xs">
                <div className="font-bold text-amber-200">
                  ⚠️ 동일한 출판 상품이 이미 존재합니다: 《{duplicatePublishItem.title}》 제{duplicatePublishItem.chapterNo}장 (현재 v{duplicatePublishItem.revision})
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={publishSubmitting}
                    onClick={async () => {
                      setPublishSubmitting(true);
                      setPublishNotice('');
                      try {
                        const res = await fetch('/api/shop', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({
                            action: 'PUBLISH',
                            category: 'novel',
                            title: currentProjectTitle,
                            chapterNo: currentChapter,
                            isCompleted: publishCompleted,
                            customPriceEns: Number(publishCustomPrice),
                            contentText: novelContent,
                            audioBase64: includeTtsInPublish && ttsAudioUrl ? ttsAudioUrl : '',
                            agreedRevenueSplit: true,
                            publishMode: 'REPLACE',
                            targetItemId: duplicatePublishItem.id,
                          }),
                        });
                        const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; error?: string };
                        if (!res.ok || !json.success) {
                          setPublishNotice(json.error || '기존 상품 교체 실패');
                          return;
                        }
                        setDuplicatePublishItem(null);
                        setPublishNotice(`✓ ${json.message || '기존 상품 교체 완료!'}`);
                        setTimeout(() => {
                          setIsPublishModalOpen(false);
                          setPublishNotice('');
                        }, 1200);
                      } finally {
                        setPublishSubmitting(false);
                      }
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    🔄 기존 상품 교체하기
                  </button>
                  <button
                    type="button"
                    disabled={publishSubmitting}
                    onClick={async () => {
                      setPublishSubmitting(true);
                      setPublishNotice('');
                      try {
                        const res = await fetch('/api/shop', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({
                            action: 'PUBLISH',
                            category: 'novel',
                            title: currentProjectTitle,
                            chapterNo: currentChapter,
                            isCompleted: publishCompleted,
                            customPriceEns: Number(publishCustomPrice),
                            contentText: novelContent,
                            audioBase64: includeTtsInPublish && ttsAudioUrl ? ttsAudioUrl : '',
                            agreedRevenueSplit: true,
                            publishMode: 'NEW',
                          }),
                        });
                        const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; error?: string };
                        if (!res.ok || !json.success) {
                          setPublishNotice(json.error || '새 상품 등록 실패');
                          return;
                        }
                        setDuplicatePublishItem(null);
                        setPublishNotice(`✓ ${json.message || '새 상품 출판 완료!'}`);
                        setTimeout(() => {
                          setIsPublishModalOpen(false);
                          setPublishNotice('');
                        }, 1200);
                      } finally {
                        setPublishSubmitting(false);
                      }
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-2 font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    ✨ 새 상품으로 등록하기
                  </button>
                </div>
              </div>
            )}
            {publishNotice && <div className="text-xs font-semibold text-emerald-300">{publishNotice}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setIsPublishModalOpen(false);
                  setDuplicatePublishItem(null);
                }}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200"
              >
                취소
              </button>
              {!duplicatePublishItem && (
                <button
                  type="button"
                  disabled={publishSubmitting}
                  onClick={async () => {
                    setPublishSubmitting(true);
                    setPublishNotice('');
                    try {
                      const res = await fetch('/api/shop', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'include',
                        body: JSON.stringify({
                          action: 'PUBLISH',
                          category: 'novel',
                          title: currentProjectTitle,
                          chapterNo: currentChapter,
                          isCompleted: publishCompleted,
                          customPriceEns: Number(publishCustomPrice),
                          contentText: novelContent,
                          audioBase64: includeTtsInPublish && ttsAudioUrl ? ttsAudioUrl : '',
                          agreedRevenueSplit: true,
                        }),
                      });
                      const json = (await res.json().catch(() => ({}))) as {
                        success?: boolean;
                        duplicateFound?: boolean;
                        existingItem?: {
                          id: string;
                          title: string;
                          chapterNo: number;
                          revision: number;
                          hasAudio: boolean;
                        };
                        message?: string;
                        error?: string;
                      };
                      if (res.status === 409 && json.duplicateFound && json.existingItem) {
                        setDuplicatePublishItem(json.existingItem);
                        setPublishNotice(json.error || '동일한 상품이 이미 존재합니다.');
                        return;
                      }
                      if (!res.ok || !json.success) {
                        setPublishNotice(json.error || '출판 등록 실패');
                        return;
                      }
                      setPublishNotice(`✓ ${json.message || '출판 완료!'}`);
                      setTimeout(() => {
                        setIsPublishModalOpen(false);
                        setPublishNotice('');
                      }, 1200);
                    } finally {
                      setPublishSubmitting(false);
                    }
                  }}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {publishSubmitting ? '등록 중...' : '동의 및 출판 등록'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {isVarRepoModalOpen && (
        <div
          onClick={() => setIsVarRepoModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-3 rounded-xl border border-cyan-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div>
                <h3 className="text-base font-bold text-cyan-300">🗂️ 가변요소 저장소 (순수 원석 메모)</h3>
                <p className="text-[11px] text-slate-400">
                  {driveConnected
                    ? '저자 본인 계정의 보안 DB(D1)에 작성·수정 시각과 함께 격리 저장됩니다.'
                    : '현재 비로그인 상태라 브라우저 로컬에 임시 저장됩니다. 로그인 시 계정에 영구 보관됩니다.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsVarRepoModalOpen(false)}
                className="text-sm font-bold text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setVarRepoTab('LIST')}
                className={`rounded-lg border px-3 py-1.5 font-bold transition ${
                  varRepoTab === 'LIST'
                    ? 'border-cyan-400 bg-cyan-600/25 text-cyan-200'
                    : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                내 원석 목록 ({variableNotes.length})
              </button>
              <button
                type="button"
                onClick={() => setVarRepoTab('HISTORY')}
                className={`rounded-lg border px-3 py-1.5 font-bold transition ${
                  varRepoTab === 'HISTORY'
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                장별 적용 이력
              </button>
            </div>

            {varRepoTab === 'LIST' ? (
              <>
                <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
                  <input
                    type="text"
                    value={varTitleInput}
                    onChange={(e) => setVarTitleInput(e.target.value)}
                    placeholder="제목 (예: 비 오는 골목의 배신 장면)"
                    className="w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-white placeholder:text-slate-500"
                  />
                  <textarea
                    rows={3}
                    value={varContentInput}
                    onChange={(e) => setVarContentInput(e.target.value)}
                    placeholder="내용 (장면, 반전, 대사, 설정 메모 등 자유롭게 입력)"
                    className="w-full rounded border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 placeholder:text-slate-500"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-emerald-300">{varsNotice}</span>
                    <div className="flex items-center gap-1.5">
                      {editingVarId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingVarId(null);
                            setVarTitleInput('');
                            setVarContentInput('');
                          }}
                          className="rounded bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-200"
                        >
                          수정 취소
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isVarSaving}
                        onClick={() => void handleSaveVariableNote()}
                        className="rounded bg-cyan-600 px-3.5 py-1.5 text-[11px] font-bold text-white hover:bg-cyan-500 disabled:opacity-50"
                      >
                        {isVarSaving ? '저장 중...' : editingVarId ? '수정 저장' : '신규 저장'}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
                  {isVarsLoading ? (
                    <div className="py-6 text-center text-slate-400">불러오는 중...</div>
                  ) : variableNotes.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-800 py-8 text-center text-slate-400">
                      저장된 가변요소가 없습니다. 위에서 첫 원석 메모를 작성해 보세요.
                    </div>
                  ) : (
                    variableNotes.map((item) => {
                      const isExpanded = expandedVarNoteId === item.id;
                      return (
                        <div
                          key={item.id}
                          className="rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => setExpandedVarNoteId(isExpanded ? null : item.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="truncate font-bold text-slate-100 hover:text-cyan-300">
                                {isExpanded ? '▼ ' : '▶ '}{item.title}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                수정: {String(item.updatedAt || item.createdAt || '').slice(0, 16)}
                              </div>
                            </button>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingVarId(item.id);
                                  setVarTitleInput(item.title);
                                  setVarContentInput(item.content);
                                  setVarsNotice('');
                                }}
                                className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-slate-700"
                              >
                                수정
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteVariableNote(item.id, item.title)}
                                className="rounded bg-rose-950 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-900"
                              >
                                삭제
                              </button>
                            </div>
                          </div>
                          {isExpanded && (
                            <div className="whitespace-pre-wrap rounded border border-slate-800 bg-slate-900/80 p-2.5 text-[11px] leading-relaxed text-slate-300">
                              {item.content}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
                {Object.entries(chapterArchive)
                  .filter(([, entry]) => (entry?.appliedVariables || []).length > 0)
                  .sort(([a], [b]) => Number(a) - Number(b)).length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-800 py-8 text-center text-slate-400">
                    아직 소설 생성에 실제 반영된 가변요소 이력이 없습니다.
                  </div>
                ) : (
                  Object.entries(chapterArchive)
                    .filter(([, entry]) => (entry?.appliedVariables || []).length > 0)
                    .sort(([a], [b]) => Number(a) - Number(b))
                    .map(([chStr, entry]) => {
                      const chNum = Number(chStr);
                      return (
                        <div
                          key={`hist-${chNum}`}
                          className="rounded-lg border border-emerald-800/60 bg-slate-950 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-emerald-300">
                              제{chNum}장 (v{entry.version}) 반영 내역
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                handleSwitchChapter(chNum);
                                setIsVarRepoModalOpen(false);
                              }}
                              className="rounded bg-slate-800 px-2 py-1 text-[10px] font-semibold text-cyan-200 hover:bg-slate-700"
                            >
                              제{chNum}장 이동
                            </button>
                          </div>
                          <div className="space-y-1.5">
                            {(entry.appliedVariables || []).map((log, lIdx) => (
                              <div
                                key={`${chNum}-${log.id}-${lIdx}`}
                                className="rounded border border-slate-800 bg-slate-900/80 p-2 text-[11px]"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-white">{log.title}</span>
                                  <span className="text-[10px] text-slate-500">{log.appliedAt}</span>
                                </div>
                                {log.directive && (
                                  <div className="mt-1 text-amber-200">
                                    활용 지침: {log.directive}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-800 pt-2">
              {variableNotes.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsVarRepoModalOpen(false);
                    setIsVarApplyModalOpen(true);
                  }}
                  className="rounded-lg bg-cyan-600 px-4 py-2 text-xs font-bold text-white hover:bg-cyan-500"
                >
                  가변요소 적용하러 가기
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsVarRepoModalOpen(false)}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {isVarApplyModalOpen && (
        <div
          onClick={() => setIsVarApplyModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-lg flex-col gap-3 rounded-xl border border-cyan-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div>
                <h3 className="text-base font-bold text-cyan-300">🧩 제{currentChapter}장 가변요소 적용 (중복 선택 가능)</h3>
                <p className="text-[11px] text-slate-400">
                  선택한 가변요소의 제목과 내용이 이번 장 소설 생성 프롬프트에 그대로 반영됩니다.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsVarApplyModalOpen(false)}
                className="text-sm font-bold text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
              {variableNotes.map((item) => {
                const checked = selectedVarIds.includes(item.id);
                const dirVal = selectedVarDirectives[item.id] || '';
                return (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-3 transition space-y-2 ${
                      checked
                        ? 'border-cyan-400 bg-cyan-950/40'
                        : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                    }`}
                  >
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleSelectVar(item)}
                        className="mt-0.5 h-4 w-4 accent-cyan-500 shrink-0 cursor-pointer"
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-bold text-white">{item.title}</div>
                        <div className="line-clamp-2 text-[11px] text-slate-400">{item.content}</div>
                      </div>
                    </label>
                    {checked && (
                      <div className="pl-6 space-y-1.5">
                        <div className="flex flex-wrap gap-1">
                          {['대사로만 언급', '복선·암시로만 활용', '직접 사건으로 연출', '주인공 심리·독백에 반영'].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => handleUpdateVarDirective(item.id, preset)}
                              className={`rounded border px-2 py-0.5 text-[10px] font-semibold transition ${
                                dirVal === preset
                                  ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                        <input
                          type="text"
                          value={dirVal}
                          onChange={(e) => handleUpdateVarDirective(item.id, e.target.value)}
                          placeholder="활용 지침 메모 (예: 실제 상황으로 연출하지 말고 대사 중에만 넌지시 표현)"
                          className="w-full rounded border border-cyan-700/70 bg-slate-950 px-2.5 py-1.5 text-[11px] text-amber-100 placeholder:text-slate-500"
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2 text-xs">
              <span className="font-semibold text-cyan-200">선택됨: {selectedVarIds.length}개</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsVarApplyModalOpen(false);
                    setIsVarRepoModalOpen(true);
                  }}
                  className="rounded-lg bg-slate-800 px-3 py-2 font-semibold text-slate-200"
                >
                  저장소 관리
                </button>
                <button
                  type="button"
                  onClick={() => setIsVarApplyModalOpen(false)}
                  className="rounded-lg bg-cyan-600 px-4 py-2 font-bold text-white hover:bg-cyan-500"
                >
                  적용 완료
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {giftPopupNotice && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-amber-400/80 bg-slate-900 p-6 text-slate-100 shadow-2xl">
            <div className="text-center space-y-1">
              <div className="text-3xl">{giftPopupNotice.ens_delta > 0 ? '🎁' : '📩'}</div>
              <h3 className="text-base font-extrabold text-amber-300">
                {giftPopupNotice.ens_delta > 0
                  ? `협회장님께서 ${giftPopupNotice.ens_delta.toLocaleString()}엔스를 선물하셨습니다!`
                  : '협회장님께서 쪽지를 보내셨습니다!'}
              </h3>
              <div className="text-[10px] text-slate-400">
                {String(giftPopupNotice.created_at || '').slice(0, 16)}
              </div>
            </div>
            <div className="whitespace-pre-wrap rounded-xl border border-amber-500/40 bg-slate-950 p-4 text-xs leading-relaxed text-amber-100">
              {giftPopupNotice.message}
            </div>
            <button
              type="button"
              onClick={async () => {
                const targetId = giftPopupNotice.id;
                setGiftPopupNotice(null);
                setUnreadGiftCount((prev) => Math.max(0, prev - 1));
                try {
                  await fetch('/api/ens', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({ action: 'READ_NOTICE', noticeId: targetId }),
                  });
                } catch {
                  // ignore
                }
              }}
              className="w-full rounded-lg bg-amber-500 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition"
            >
              {giftPopupNotice.ens_delta > 0 ? '감사히 받기 (확인)' : '확인'}
            </button>
          </div>
        </div>
      )}

      {coverPickerStage && (
        <div
          onClick={() => setCoverPickerStage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-2xl space-y-4 rounded-xl bg-slate-900 p-5 text-slate-100 shadow-2xl border-2 ${
              coverPickerStage === 'STORYBOARD' ? 'border-blue-500' : 'border-amber-500'
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h3 className={`text-base font-bold ${coverPickerStage === 'STORYBOARD' ? 'text-blue-300' : 'text-amber-300'}`}>
                  {coverPickerStage === 'STORYBOARD' ? '🖼️ 2단계 웹툰 표지 이미지 선택' : '🎬 3단계 숏폼영상 표지 이미지 선택'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  확정·완성된 컷 중에서 대표 표지로 표시할 이미지를 선택하세요.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const pool = coverPickerStage === 'STORYBOARD'
                      ? webtoonCoverPool
                      : (shortformCoverPool.length > 0 ? shortformCoverPool : webtoonCoverPool);
                    if (pool.length === 0) return;
                    const rand = Math.floor(Math.random() * pool.length);
                    if (coverPickerStage === 'STORYBOARD') setWebtoonCoverIdx(rand);
                    else setShortformCoverIdx(rand);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-extrabold transition ${
                    coverPickerStage === 'STORYBOARD'
                      ? 'bg-blue-600 text-white hover:bg-blue-500'
                      : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                  }`}
                >
                  🎲 랜덤 선택
                </button>
                <button
                  type="button"
                  onClick={() => setCoverPickerStage(null)}
                  className="text-sm font-bold text-slate-400 hover:text-white"
                >
                  ✕
                </button>
              </div>
            </div>

            {(() => {
              const isBlue = coverPickerStage === 'STORYBOARD';
              const pool = isBlue
                ? webtoonCoverPool
                : (shortformCoverPool.length > 0 ? shortformCoverPool : webtoonCoverPool);
              const currentIdx = isBlue ? webtoonCoverIdx : shortformCoverIdx;
              return pool.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  표지로 선택할 수 있는 확정 이미지가 아직 없습니다.
                </div>
              ) : (
                <div className="grid max-h-[60vh] grid-cols-3 sm:grid-cols-5 gap-2.5 overflow-y-auto pr-1">
                  {pool.map((item, idx) => {
                    const selected = idx === currentIdx;
                    return (
                      <button
                        key={`${idx}-${item.src.slice(0, 24)}`}
                        type="button"
                        onClick={() => {
                          if (isBlue) setWebtoonCoverIdx(idx);
                          else setShortformCoverIdx(idx);
                          setCoverPickerStage(null);
                        }}
                        className={`relative aspect-[9/14] overflow-hidden rounded-lg border-2 transition ${
                          selected
                            ? isBlue
                              ? 'border-blue-400 ring-2 ring-blue-400/70'
                              : 'border-amber-400 ring-2 ring-amber-400/70'
                            : 'border-slate-700 hover:border-slate-500'
                        }`}
                      >
                        <img src={item.src} alt={item.label} className="h-full w-full object-cover" />
                        <span className="absolute top-1 left-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-semibold text-slate-100">
                          {item.label}
                        </span>
                        <span className="absolute bottom-1 right-1 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          #{idx + 1}{selected ? ' ✓' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      <EnsChargeModal
        isOpen={isEnsChargeOpen}
        onClose={() => setIsEnsChargeOpen(false)}
        email={ensEmail}
        balanceEns={ensBalance}
        earnedEns={ensEarned}
        ultraMinBalance={ensUltraMin}
        chargeFormUrl={ensChargeUrl}
        onConverted={(nextBal, nextEarn) => {
          setEnsBalance(nextBal);
          setEnsEarned(nextEarn);
          setEnsCanUseUltra(nextBal >= ensUltraMin);
        }}
      />
      <DaChatWidget
        daTitle={userGradeInfo.daTitle}
        isChairman={isChairman}
        driveConnected={driveConnected}
        hasConfirmedChapter={hasConfirmedChapter1OrMore}
        hasConfirmedVideo={hasConfirmedVideo}
        studioContext={{
          activeStage,
          projectTitle: currentProjectTitle,
          currentChapter: activeStage === 'STORYBOARD' ? storyboardChapter : activeStage === 'VIDEO' ? shortformChapter : currentChapter,
          genre,
          selectedTier,
        }}
        onSessionUpdate={(next) => {
          setDriveConnected(next.driveConnected);
          driveConnectedRef.current = next.driveConnected;
          setDriveUserName(next.userName);
          setIsChairman(next.isChairman);
          if (!next.driveConnected && !next.isChairman) {
            setSelectedTier('FLASH');
          }
        }}
      />
      <footer className="w-full border-t border-slate-800/80 py-6 mt-12 text-center text-xs text-slate-400">
  <div className="flex items-center justify-center gap-4 mb-2">
    <a href="/terms" className="hover:text-slate-200 underline underline-offset-4">
      서비스 이용약관
    </a>
    <span>|</span>
    <a href="/privacy" className="font-semibold text-slate-300 hover:text-white underline underline-offset-4">
      개인정보처리방침
    </a>
  </div>
  <p>플랫폼 운영: 사단법인 한국기술개발협회 | 문의: info@kotera.or.kr</p>
</footer>

    </div>
  );
}
