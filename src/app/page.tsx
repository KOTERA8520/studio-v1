'use client';

import React, { useState, useEffect, useRef } from 'react';
import { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';

const STORAGE_KEY = 'N_STUDIO_PROJECT_HUB_V1';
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
const ONE_POINT_PLACEHOLDER =
  '이번 장에서 특별히 바꾸고 싶은 전개, 사건, 상황이 있으면 입력해 주세요';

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
  };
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

  merged.title = resolveProjectDisplayTitle(merged);
  return merged;
}

export default function OneStopStudioPage() {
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
  const [showBulkCharBox, setShowBulkCharBox] = useState<Record<string, boolean>>({});
  const [bulkCharText, setBulkCharText] = useState<Record<string, string>>({});
  const [showTopBulkWorldBox, setShowTopBulkWorldBox] = useState(false);
  const [topBulkWorldText, setTopBulkWorldText] = useState('');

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
  const [chapterVersion, setChapterVersion] = useState(1);
  const [novelContent, setNovelContent] = useState('');
  const [chapterArchive, setChapterArchive] = useState<Record<number, ChapterArchiveEntry>>({});

  const [storyboards, setStoryboards] = useState<StoryboardItem[]>([]);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);
  const [videoClipsByScene, setVideoClipsByScene] = useState<Record<number, VideoClipUnit[]>>({});

  const activeProjectIdRef = useRef<string | null>(null);
  const driveConnectedRef = useRef(false);
  const lastAutoSaveFingerprintRef = useRef('');

  useEffect(() => {
    activeProjectIdRef.current = activeProjectId;
  }, [activeProjectId]);

  useEffect(() => {
    driveConnectedRef.current = driveConnected;
  }, [driveConnected]);

  const hasConfirmedChapter1OrMore = Object.entries(chapterArchive).some(
    ([chNum, entry]) => Number(chNum) >= 1 && Boolean(entry?.confirmed)
  );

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
    setChapterVersion(norm.chapterVersion);
    setNovelContent(norm.novelContent);
    setChapterArchive(norm.chapterArchive);
    setCopyrightChoice(norm.copyrightChoice);
    setCopyrightLogs(norm.copyrightLogs);
    setStoryboards(norm.storyboards);
    setSelectedSceneIdx(norm.selectedSceneIdx);
    setVideoClipsByScene(norm.videoClipsByScene);

    setShowBulkOutlineBox(false);
    setBulkOutlineText('');
    setShowBulkWorldBox({});
    setBulkWorldText({});
    setShowBulkCharBox({});
    setBulkCharText({});
    setShowTopBulkWorldBox(false);
    setTopBulkWorldText('');
    setCopiedNovel(false);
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
      chapterVersion,
      novelContent,
      chapterArchive,
      copyrightChoice,
      copyrightLogs,
      storyboards,
      selectedSceneIdx,
      videoClipsByScene,
    };
    candidate.title = resolveProjectDisplayTitle(candidate);
    return candidate;
  };

  useEffect(() => {
    let isDriveConnectedFromUrl = false;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const statusParam = params.get('drive');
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
      const finalDrive = isDriveConnectedFromUrl ? true : restoredDrive;
      setDriveConnected(finalDrive);
      driveConnectedRef.current = finalDrive;

      if (isDriveConnectedFromUrl && typeof window !== 'undefined') {
        setDriveNotice(
          '구글 드라이브 계정이 연결되었습니다. 프로젝트 하위 폴더 자동 저장 및 저장 기능이 활성화되었습니다.'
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
  ]);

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
    detailMessage?: string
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
    });
  };

  const closeFriendlyPopup = () => {
    setModalState((prev) => ({ ...prev, isOpen: false, authUrl: null, detailMessage: '' }));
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
      const json = await res.json().catch(() => null);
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
      }
      setIsWorldCharConfirmed(false);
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

      const data = await requestApi(
        'OUTLINE',
        {
          genre,
          protagonistSetting: protagonist,
          ifEvent: ifVariable.trim(),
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

  const handleAddCharacterSlot = (pkgId?: string, insertAfterIdx?: number) => {
    const targetPkgId = pkgId || ensureTargetPackageForCharacterAdd();
    let added = false;

    setWorldCharPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.id !== targetPkgId) return pkg;
        if (pkg.characters.length >= MAX_CHARACTERS) return pkg;
        added = true;
        const nextSlot = createManualCharacterSlot(pkg.characters.length + 1);
        const nextChars = [...pkg.characters];
        if (typeof insertAfterIdx === 'number' && insertAfterIdx >= 0) {
          nextChars.splice(insertAfterIdx + 1, 0, nextSlot);
        } else {
          nextChars.push(nextSlot);
        }
        return { ...pkg, characters: nextChars };
      })
    );

    setExpandedPackageId(targetPkgId);
    setSelectedPackageId(targetPkgId);

    if (added) {
      setIsWorldCharConfirmed(false);
      setDriveNotice(
        '새 등장인물이 추가되었습니다. 확정된 이야기(장)에는 소급 적용되지 않습니다.'
      );
    } else {
      openFriendlyPopup(
        `등장인물은 최대 ${MAX_CHARACTERS}명까지 등록할 수 있습니다.`,
        selectedTier,
        undefined,
        '👤 등장인물 인원 안내'
      );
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
    setIsWorldCharConfirmed(false);
    setDriveNotice(`[${charName}] 인물이 시트에서 삭제되었습니다.`);
  };

  const handleUpdateCharacterField = (
    pkgId: string,
    charIdx: number,
    field: keyof CharacterProfile,
    value: string
  ) => {
    setWorldCharPackages((prev) =>
      prev.map((pkg) => {
        if (pkg.id !== pkgId) return pkg;
        const nextChars = pkg.characters.map((ch, i) =>
          i === charIdx ? { ...ch, [field]: value } : ch
        );
        return { ...pkg, characters: nextChars };
      })
    );
    setIsWorldCharConfirmed(false);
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
      credentials: 'include',
      body: JSON.stringify({
        step,
        tier: tierToUse,
        payload,
        keyConfig: { mode: apiMode, userProvidedKey: byokKey },
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      const errMsg = json?.error || `HTTP ${res.status} API 호출 오류`;
      const detail = json?.detail || json?.modelUsed || '';
      const combined = detail ? `${errMsg} (${detail})` : errMsg;
      throw new Error(combined);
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
          ifEvent: ifVariable.trim(),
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

  const handleGenerateNovel = async (
    mode: 'NEW_FIRST' | 'BRANCH' | 'NEXT_CHAPTER' = 'BRANCH',
    overrideTier?: ModelTier
  ) => {
    setActiveStage('NOVEL');
    const tierToUse = overrideTier || selectedTier;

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

      const cleanedIfEvent = ifVariable.trim();

      const data = await requestApi(
        'NOVEL',
        {
          genre,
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
          ifEvent: ifVariable.trim(),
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
  const activePackage =
    worldCharPackages.find((p) => p.id === selectedPackageId) || null;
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
    return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">프로젝트 상태 복원 중...</div>;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-[#121824] px-4 sm:px-6 py-3 flex flex-col gap-2.5">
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
                <a
                  href="/api/drive/auth"
                  className="text-[11px] px-2 py-1.5 rounded border bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700"
                  title="계정 다시 연결"
                >
                  재연결
                </a>
              </div>
            ) : (
              <a
                href="/api/drive/auth"
                className="text-xs px-2.5 py-1.5 rounded border font-semibold transition bg-indigo-950/70 hover:bg-indigo-900 text-indigo-200 border-indigo-700"
              >
                구글 드라이브 연결
              </a>
            )}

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
                      {genre || '미선택'}
                    </div>
                    <div className="text-[11px] font-serif font-extrabold text-amber-100 leading-tight line-clamp-3 drop-shadow">
                      {currentProjectTitle}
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
                        ✓ 제목 확정: 《{currentProjectTitle}》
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

            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-slate-950 border border-slate-800 rounded-lg p-3 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap border-b border-slate-800 pb-2">
                <div className="space-y-0.5">
                  <div className="font-semibold text-emerald-300">
                    🎭 장르 선택 (최대 4개까지 중복선택 가능)
                  </div>
                  <div className="text-[11px] text-amber-300 font-medium">
                    최대 4개까지 중복선택 가능 (현재 {selectedGenres.length}/{MAX_GENRE_SELECTION}개 선택됨)
                  </div>
                </div>
                <div className="text-[11px] text-slate-400">
                  선택 장르:{' '}
                  <span className="text-emerald-200 font-semibold">
                    {genre || '선택된 장르 없음'}
                  </span>
                </div>
              </div>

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
                      onClick={(e) => {
                        e.stopPropagation();
                        handleAddCharacterSlot(selectedPackageId || worldCharPackages[0]?.id);
                      }}
                      className="px-2.5 py-1 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-bold transition"
                    >
                      인물추가하기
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
                                  className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-100 font-semibold"
                                />
                                <div>
                                  <span className="text-slate-400 font-semibold">시대:</span>
                                  <input
                                    value={pkg.era}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'era', e.target.value)
                                    }
                                    placeholder="시대 배경을 직접 입력하세요"
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">배경/환경:</span>
                                  <input
                                    value={pkg.environment}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'environment', e.target.value)
                                    }
                                    placeholder="주요 공간 및 환경 설정을 입력하세요"
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">가치관:</span>
                                  <input
                                    value={pkg.valuesAndEthos}
                                    onChange={(e) =>
                                      handleUpdatePackageField(
                                        pkg.id,
                                        'valuesAndEthos',
                                        e.target.value
                                      )
                                    }
                                    placeholder="세계관 핵심 가치관 및 갈등 축을 입력하세요"
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                                <div>
                                  <span className="text-slate-400 font-semibold">추구/규칙:</span>
                                  <input
                                    value={pkg.goalAndRule}
                                    onChange={(e) =>
                                      handleUpdatePackageField(pkg.id, 'goalAndRule', e.target.value)
                                    }
                                    placeholder="세계관 규칙 및 핵심 목표를 입력하세요"
                                    className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                  />
                                </div>
                              </div>

                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <span className="font-bold text-amber-300 text-[11px]">
                                    👤 등장인물 캐릭터 시트 ({charsToShow.length}/{MAX_CHARACTERS}명 · {CHARACTER_EDIT_NOTICE})
                                  </span>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setShowBulkCharBox((prev) => ({
                                          ...prev,
                                          [pkg.id]: !prev[pkg.id],
                                        }));
                                      }}
                                      className="px-2 py-0.5 rounded bg-amber-900/60 hover:bg-amber-800 text-amber-200 text-[10px] font-semibold"
                                    >
                                      {isBulkCharOpen ? '캐릭터 일괄 닫기' : '캐릭터 일괄 붙여넣기'}
                                    </button>
                                    {charsToShow.length < MAX_CHARACTERS && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleAddCharacterSlot(pkg.id);
                                        }}
                                        className="px-2 py-0.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-[11px] font-bold"
                                      >
                                        인물추가하기
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {isBulkCharOpen && (
                                  <div className="bg-slate-900 border border-amber-800/60 rounded p-2 space-y-1.5">
                                    <div className="text-[10px] text-amber-200">
                                      인물별 블록(`이름:`, `역할:`, `나이/성별:`, `직업:`, `외형/표정:`, `성격:`, `취향/욕망:`) 또는 `이름 | 역할 | 나이/성별 | 직업 | 외형 | 성격 | 욕망` 형식으로 붙여넣으세요.
                                    </div>
                                    <textarea
                                      value={bulkCharText[pkg.id] || ''}
                                      onChange={(e) =>
                                        setBulkCharText((prev) => ({
                                          ...prev,
                                          [pkg.id]: e.target.value,
                                        }))
                                      }
                                      rows={5}
                                      placeholder={`이름: 서진우 | 역할: 주인공 | 나이/성별: 24세/남 | 직업: 검사\n외형/표정: 날카로운 눈매와 차분한 표정\n성격: 침착하고 결단력이 빠름\n취향/욕망: 진실 규명과 판도 역전`}
                                      className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] text-slate-200"
                                    />
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleApplyBulkCharacters(pkg.id);
                                      }}
                                      className="w-full py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold"
                                    >
                                      캐릭터 시트에 한 번에 반영
                                    </button>
                                  </div>
                                )}

                                {charsToShow.map((ch, cIdx) => (
                                  <div
                                    key={`char-${pkg.id}-${cIdx}`}
                                    className="bg-slate-950/90 border border-slate-800 rounded p-2 space-y-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[10px] font-bold text-amber-300">
                                        인물 #{cIdx + 1} · {ch.name || `인물 ${cIdx + 1}`}
                                      </span>
                                      <div className="flex items-center gap-1">
                                        {charsToShow.length < MAX_CHARACTERS && (
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleAddCharacterSlot(pkg.id, cIdx);
                                            }}
                                            className="text-[10px] text-emerald-200 hover:text-white px-1.5 py-0.5 rounded bg-emerald-800/80 hover:bg-emerald-700 font-semibold"
                                          >
                                            인물추가하기
                                          </button>
                                        )}
                                        {charsToShow.length > 1 && (
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              requestRemoveCharacterSlot(pkg.id, cIdx, ch.name);
                                            }}
                                            className="text-[10px] text-rose-300 hover:text-rose-200 px-1.5 py-0.5 rounded bg-rose-950/60 hover:bg-rose-900 font-semibold"
                                          >
                                            삭제
                                          </button>
                                        )}
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                      <div>
                                        <span className="text-[10px] text-slate-400">이름</span>
                                        <input
                                          value={ch.name}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(
                                              pkg.id,
                                              cIdx,
                                              'name',
                                              e.target.value
                                            )
                                          }
                                          placeholder="인물 이름 입력"
                                          className="w-full mt-0.5 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-amber-200 font-bold"
                                        />
                                      </div>
                                      <div>
                                        <span className="text-[10px] text-slate-400">역할</span>
                                        <input
                                          value={ch.role}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(
                                              pkg.id,
                                              cIdx,
                                              'role',
                                              e.target.value
                                            )
                                          }
                                          placeholder="역할 (예: 주인공, 조력자, 대립자)"
                                          className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                        />
                                      </div>
                                      <div>
                                        <span className="text-[10px] text-slate-400">나이/성별</span>
                                        <input
                                          value={ch.ageGender}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(
                                              pkg.id,
                                              cIdx,
                                              'ageGender',
                                              e.target.value
                                            )
                                          }
                                          placeholder="나이/성별"
                                          className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                        />
                                      </div>
                                      <div>
                                        <span className="text-[10px] text-slate-400">직업</span>
                                        <input
                                          value={ch.job}
                                          onChange={(e) =>
                                            handleUpdateCharacterField(
                                              pkg.id,
                                              cIdx,
                                              'job',
                                              e.target.value
                                            )
                                          }
                                          placeholder="직업/신분"
                                          className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                        />
                                      </div>
                                    </div>

                                    <div>
                                      <span className="text-[10px] text-slate-400">외형/표정</span>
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
                                        placeholder="외형 및 표정 특징 입력"
                                        className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                      />
                                    </div>

                                    <div>
                                      <span className="text-[10px] text-slate-400">성격</span>
                                      <input
                                        value={ch.personality}
                                        onChange={(e) =>
                                          handleUpdateCharacterField(
                                            pkg.id,
                                            cIdx,
                                            'personality',
                                            e.target.value
                                          )
                                        }
                                        placeholder="성격 및 행동 성향 입력"
                                        className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                      />
                                    </div>

                                    <div>
                                      <span className="text-[10px] text-slate-400">취향/욕망</span>
                                      <input
                                        value={ch.tasteAndDesire}
                                        onChange={(e) =>
                                          handleUpdateCharacterField(
                                            pkg.id,
                                            cIdx,
                                            'tasteAndDesire',
                                            e.target.value
                                          )
                                        }
                                        placeholder="취향, 욕망, 목표 입력"
                                        className="w-full mt-0.5 bg-slate-900 border border-slate-800 rounded px-2 py-1 text-slate-200"
                                      />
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
                  <div className="space-y-0.5">
                    <span className="font-semibold text-cyan-300">
                      🗺️ 1~30장 인덱스(목차) {outlineVersion > 0 ? `(안 #${outlineVersion})` : ''}
                      {isOutlineConfirmed && (
                        <span className="ml-2 text-[11px] bg-emerald-950 text-emerald-300 border border-emerald-700 px-2 py-0.5 rounded">
                          ✓ 인덱스 확정됨
                        </span>
                      )}
                    </span>
                    <div className="text-[11px] text-amber-300 font-medium">
                      {EDIT_GUIDE_NOTICE}
                    </div>
                  </div>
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
                      placeholder={`1장 | 첫 번째 사건 | 시작과 갈등의 발단\n2장 | 전환점 | 예기치 못한 위기\n3장 | 반격 | 판도를 뒤집는 결정`}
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
                  placeholder="원하는 전개/반전/분위기 의도를 입력하세요"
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
                      const isLockedByConfirm = confirmedOutlineSnapshot.some(
                        (s) => s.chapter === item.chapter
                      );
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
                            <span>
                              제{item.chapter}장{' '}
                              {isLockedByConfirm && (
                                <span className="text-[10px] text-amber-300 font-normal">
                                  (확정 이력 있음)
                                </span>
                              )}
                            </span>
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
                <div className="space-y-0.5">
                  <span className="font-semibold text-emerald-300">
                    🔥 타이틀명(제목) 추천 (소설·웹툰·숏폼)
                  </span>
                  <div className="text-[11px] text-amber-300 font-medium">
                    {EDIT_GUIDE_NOTICE}
                  </div>
                </div>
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

              <div className="space-y-1">
                <label className="block text-[11px] text-slate-400">
                  타이틀명 직접 편집 입력창
                </label>
                <input
                  value={customTitleInput || selectedSeriesTitle}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCustomTitleInput(nextVal);
                    setSelectedSeriesTitle(nextVal);
                    setIsSeriesTitleConfirmed(false);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  placeholder="추천된 제목을 클릭해 불러오거나 직접 수정·입력하세요"
                  className="w-full bg-slate-900 border border-slate-700 focus:border-emerald-500 rounded px-3 py-2 text-xs font-bold text-white placeholder:text-slate-500"
                />
              </div>

              {seriesTitleCandidates.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {seriesTitleCandidates.slice(0, 4).map((titleCand, idx) => {
                    const isPicked = selectedSeriesTitle === titleCand;
                    return (
                      <button
                        key={`${titleCand}-${idx}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedSeriesTitle(titleCand);
                          setCustomTitleInput(titleCand);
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
                disabled={!(customTitleInput || selectedSeriesTitle).trim()}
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
                placeholder={ONE_POINT_PLACEHOLDER}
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
                    handleSaveToGoogleDriveProjectFolder(
                      `${currentProjectTitle} · 제${currentChapter}장 원고`
                    );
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
                            handleSaveToGoogleDriveProjectFolder(
                              `${currentProjectTitle} · 웹툰 컷 #${sb.sceneNumber}`
                            );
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
                            handleSaveToGoogleDriveProjectFolder(
                              `${currentProjectTitle} · 숏폼 클립 #${clip.clipIndex}`
                            );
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

      {charDeleteModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-rose-500/80 rounded-xl p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-rose-300">
              👤 등장인물 삭제 확인
            </h3>
            <p className="text-sm font-semibold text-white leading-relaxed">
              정말 {charDeleteModal.charName} 인물을 삭제하겠습니까?
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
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
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
              >
                삭제 확인
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirmModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-rose-500/80 rounded-xl p-5 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-rose-300">
              🗑️ 프로젝트 삭제 확인
            </h3>
            <p className="text-sm font-semibold text-white leading-relaxed">
              정말 {deleteConfirmModal.projectTitle} 를 삭제하겠습니까?
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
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
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold"
              >
                삭제 확인
              </button>
            </div>
          </div>
        </div>
      )}

      {changeScopeModal.isOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-amber-500/80 rounded-xl p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-bold text-amber-300">
                ⚠️ 변경 범위 선택 안내
              </h3>
              <button
                onClick={() =>
                  setChangeScopeModal({ isOpen: false, target: null, heading: '' })
                }
                className="text-xs text-slate-400 hover:text-white px-2 py-0.5 rounded"
              >
                닫기
              </button>
            </div>
            <p className="text-sm font-semibold text-white leading-relaxed">
              {changeScopeModal.heading}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                onClick={() => handleApplyChangeScopeChoice('RESTART_FROM_1')}
                className="bg-rose-700 hover:bg-rose-600 text-white text-xs font-bold px-3.5 py-2.5 rounded-lg transition"
              >
                1장부터 새로 시작하기
              </button>
              <button
                onClick={() => handleApplyChangeScopeChoice('CONTINUE_FROM_NOW')}
                className="bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold px-3.5 py-2.5 rounded-lg transition"
              >
                이후부터 바뀐 선택으로 진행하기
              </button>
            </div>
          </div>
        </div>
      )}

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

            {modalState.detailMessage && (
              <div className="bg-slate-950 border border-slate-800 rounded p-2.5 text-[11px] text-amber-200/90 break-all">
                {modalState.detailMessage}
              </div>
            )}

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
