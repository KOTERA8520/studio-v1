'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ImageStyleRadioSelector } from '@/components/ImageStyleRadioSelector';
import { copyCharacterMasterSheetToClipboard, downloadCharacterMasterSheet } from '@/components/shortform/characterSheetExport';
import {
  CHARACTER_DNA_FIELD_META,
  CHAR_SHEET_ENS_ACTION_KEY,
  CHAR_SHEET_ENS_COST,
  DEFAULT_STORYBOARD_RESOLUTION,
  IMAGE_MODEL_ROUTES,
  hasAnyDnaValue,
  hasMissingDnaFields,
  makeEmptyDna,
  normalizeDnaFields,
  serializeDnaEnForPrompt,
  serializeDnaKoForSpec,
  type CharacterDnaFieldKey,
  type CharacterDnaFields,
} from '@/lib/storyboardConfig';
import {
  type ChapterInput,
  type ImageResolution,
  type ScenarioTierOverride,
  type StoryboardCut,
  type StoryboardScenario,
  type SubtitleStyle,
  type Tier,
} from '@/types/storyboard';

interface Stage1CharacterInput {
  name: string;
  role: string;
  ageGender: string;
  job: string;
  appearanceAndExpression: string;
  personality: string;
  tasteAndDesire: string;
}

interface StoryboardPanelProps {
  projectTitle?: string;
  globalTier: Tier;
  chapters?: ChapterInput[];
  initialChapterNumber?: number;
  protagonistSetting?: string;
  stage1Characters?: Stage1CharacterInput[];
  onEnsChange?: (nextBalance: number, nextEarned: number, canUseUltra: boolean) => void;
  onNeedEnsCharge?: (msg?: string) => void;
  onConfirmedImagesChange?: (images: string[]) => void;
  onChapterChange?: (chapterNumber: number) => void;
}

interface CutSubtitleEntry {
  id?: string;
  cutIndex?: number;
  text: string;
}

type CharSheetType = 'bodyFront' | 'bodyBack' | 'faceFront' | 'faceSide';

interface CharSheetMeta {
  imageUrl?: string;
  confirmed: boolean;
  confirmedAt?: string;
}

interface CharacterSetBackup {
  masterSheetTier?: Tier;
  captionEngine?: string;
  character_dna_ko?: CharacterDnaFields;
  character_dna_en?: CharacterDnaFields;
  savedAt: string;
}

interface CharacterBibleItem {
  id: string;
  name: string;
  role: string;
  identityPrompt: string;
  defaultWardrobe: string;
  seed?: number;
  sheets: Record<CharSheetType, CharSheetMeta>;
  masterSheetUrl?: string;
  masterSheetTier?: Tier;
  captionEngine?: string;
  character_dna_ko?: CharacterDnaFields;
  character_dna_en?: CharacterDnaFields;
  previousBackup?: CharacterSetBackup;
  isDirty?: boolean;
  confirmed?: boolean;
  confirmedAt?: string;
}

function makeStableCharSeed(seedKey: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedKey.length; i += 1) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (Math.abs(h) % 900000000) + 100000;
}

const CHAR_SHEET_LABELS: Array<{ key: CharSheetType; label: string; hint: string }> = [
  { key: 'bodyFront', label: '1. 전신 앞면(무안면)', hint: '체형·비율·의상 전용' },
  { key: 'bodyBack', label: '2. 전신 뒷모습', hint: '뒤태·헤어·의상 전용' },
  { key: 'faceFront', label: '3. 얼굴 정면', hint: '본편 얼굴 고정 참조' },
  { key: 'faceSide', label: '4. 얼굴 측면', hint: '옆선·코·턱선 고정' },
];

function makeEmptySheets(): Record<CharSheetType, CharSheetMeta> {
  return {
    bodyFront: { confirmed: false },
    bodyBack: { confirmed: false },
    faceFront: { confirmed: false },
    faceSide: { confirmed: false },
  };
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
  slotSnapshots?: [string, string, string];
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
  lock720p?: boolean;
  selectedStyleId: string;
  scenarios: StoryboardScenario[];
  activeScenarioIdx: number;
  activeCutIdx: number;
  activeSubtitleSlotIdx: number;
  slotImagesMap: Record<string, [string, string, string]>;
  confirmedCutsMap: Record<string, ConfirmedCutRecord>;
  confirmedSlotsMap: Record<string, [boolean, boolean, boolean]>;
}

const FALLBACK_CHAPTERS: ChapterInput[] = [];

const IDB_NAME = 'nstudio_storyboard_snapshots_v1';
const IDB_STORE = 'snapshots';

function openSnapshotDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined' || !window.indexedDB) {
        resolve(null);
        return;
      }
      const req = window.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openSnapshotDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openSnapshotDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function fetchUrlToDataUrl(src: string): Promise<string> {
  if (!src) return '';
  if (src.startsWith('data:')) return src;

  const tryFetch = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('FileReader error'));
      reader.readAsDataURL(blob);
    });
  };

  try {
    const proxyUrl = `/api/image-proxy?url=${encodeURIComponent(src)}`;
    return await tryFetch(proxyUrl);
  } catch {
    return tryFetch(src);
  }
}

async function loadCanvasImage(src: string): Promise<HTMLImageElement> {
  const tryLoad = (url: string, withCors: boolean) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      if (withCors) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = (err) => reject(err);
      img.src = url;
    });

  if (src.startsWith('data:') || src.startsWith('blob:')) {
    return tryLoad(src, false);
  }

  try {
    const dataUrl = await fetchUrlToDataUrl(src);
    if (dataUrl) return await tryLoad(dataUrl, false);
  } catch {
    // fallback below
  }

  return tryLoad(src, true);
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
  const normalized: string[] = [];
  for (const line of lines) {
    const isMerged =
      normalized.length >= 2 &&
      line.includes(normalized[0].slice(0, 4)) &&
      line.includes(normalized[1].slice(0, 4));
    if (!isMerged && !normalized.includes(line)) {
      normalized.push(line);
    }
  }
  const sfxHook = dir.sfx ? `${dir.sfx.split('/')[0].trim()} — 다음 기척.` : '';
  const independentHooks = [
    dir.dialogue,
    sfxHook,
    `컷 ${cut.index} · 시선이 멈춘다.`,
    `컷 ${cut.index} · 문 너머의 반전.`,
  ].filter(Boolean);
  let hIdx = 0;
  while (normalized.length < 3 && hIdx < independentHooks.length) {
    const cand = independentHooks[hIdx++];
    if (!normalized.includes(cand)) normalized.push(cand);
  }
  while (normalized.length < 3) {
    normalized.push(`컷 ${cut.index} · ${normalized.length + 1}구간 훅`);
  }
  return normalized.slice(0, 3);
}

async function compressImageForCloudVault(
  src: string,
  maxW = 720,
  quality = 0.78,
): Promise<string> {
  if (!src) return '';
  try {
    const img = await loadCanvasImage(src);
    const scale = img.width > maxW ? maxW / img.width : 1;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return '';
  }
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
  protagonistSetting = '',
  stage1Characters = [],
  onEnsChange,
  onNeedEnsCharge,
  onConfirmedImagesChange,
  onChapterChange,
}: StoryboardPanelProps) {
  const masterRegenCountRef = useRef<Record<string, number>>({});

  const IMG_COST_BY_KEY: Record<string, number> = {
    img_flash_360p: 100,
    img_flash_720p: 100,
    img_pro_360p: 200,
    img_pro_720p: 200,
    img_ultra_360p: 300,
    img_ultra_720p: 300,
    text_flash_meta: 10,
    text_pro_meta: 50,
    text_ultra_meta: 150,
    char_sheet_flash: CHAR_SHEET_ENS_COST.FLASH,
    char_sheet_pro: CHAR_SHEET_ENS_COST.PRO,
    char_sheet_ultra: CHAR_SHEET_ENS_COST.ULTRA,
  };

  const [ensConfirmModal, setEnsConfirmModal] = useState<{
    label: string;
    costEns: number;
    currentBalance: number | null;
    forceConfirm?: boolean;
    resolve: (ok: boolean) => void;
  } | null>(null);
  const skipEnsConfirmRef = useRef<boolean>(false);
  const [skipEnsConfirmChecked, setSkipEnsConfirmChecked] = useState<boolean>(false);

  const refundEnsReceipt = async (receiptKey: string | undefined, reason: string) => {
    if (!receiptKey) return;
    try {
      const res = await fetch('/api/ens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'REFUND', receiptKey, reason }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        refundedEns?: number;
        balanceEns?: number;
        earnedEns?: number;
        canUseUltra?: boolean;
      } | null;
      if (res.ok && json?.success) {
        onEnsChange?.(json.balanceEns ?? 0, json.earnedEns ?? 0, Boolean(json.canUseUltra));
        setStatusNote(`↩ 실패로 인해 ${json.refundedEns ?? 0}엔스가 자동 환불되었습니다.`);
      }
    } catch {
      // ignore refund network error
    }
  };

  const askEnsSpendConfirm = (
    label: string,
    costEns: number,
    currentBalance: number | null,
    forceConfirm = false,
  ): Promise<boolean> => {
    if (!forceConfirm && skipEnsConfirmRef.current) return Promise.resolve(true);
    return new Promise((resolve) => {
      setSkipEnsConfirmChecked(false);
      setEnsConfirmModal({ label, costEns, currentBalance, forceConfirm, resolve });
    });
  };

  const checkLoginAndEnsBeforeImage = async (
    actionKey: string,
    memo: string,
    forceConfirm = false,
    skipConfirm = false,
  ): Promise<{ ok: boolean; receiptKey?: string; costEns?: number }> => {
    try {
      const userRes = await fetch('/api/da', { method: 'GET', credentials: 'include' });
      const userJson = (await userRes.json().catch(() => null)) as { success?: boolean; driveConnected?: boolean; isChairman?: boolean } | null;
      if (!userRes.ok || (!userJson?.driveConnected && !userJson?.isChairman)) {
        setAuthPopupMsg('아직 작업실에 입장하지 않으셨습니다. 작업실에 먼저 입장해 주시기 바랍니다.');
        setAuthPopupOpen(true);
        return { ok: false };
      }
    } catch {
      setAuthPopupMsg('아직 작업실에 입장하지 않으셨습니다. 작업실에 먼저 입장해 주시기 바랍니다.');
      setAuthPopupOpen(true);
      return { ok: false };
    }

    const expectedCost = IMG_COST_BY_KEY[actionKey] ?? 0;
    let currentBalance: number | null = null;
    try {
      const balRes = await fetch('/api/ens', { cache: 'no-store', credentials: 'include' });
      const balJson = (await balRes.json().catch(() => null)) as { loggedIn?: boolean; balanceEns?: number } | null;
      if (balRes.ok && balJson?.loggedIn && typeof balJson.balanceEns === 'number') {
        currentBalance = balJson.balanceEns;
      }
    } catch {
      // ignore balance preview failure
    }

    if (expectedCost > 0 && !skipConfirm) {
      const agreed = await askEnsSpendConfirm(memo, expectedCost, currentBalance, forceConfirm);
      if (!agreed) {
        setStatusNote('사용자가 취소하여 엔스가 차감되지 않았습니다.');
        return { ok: false };
      }
    }

    try {
      const ensRes = await fetch('/api/ens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'CONSUME', actionKey, memo }),
      });
      if (ensRes.status === 401) {
        setAuthPopupMsg('아직 작업실에 입장하지 않으셨습니다. 작업실에 먼저 입장해 주시기 바랍니다.');
        setAuthPopupOpen(true);
        return { ok: false };
      }
      const ensJson = (await ensRes.json().catch(() => null)) as {
        success?: boolean;
        receiptKey?: string;
        deductedEns?: number;
        error?: string;
        balanceEns?: number;
        earnedEns?: number;
        canUseUltra?: boolean;
      } | null;
      if (!ensRes.ok || !ensJson?.success) {
        const errMsg = ensJson?.error || '엔스포인트가 부족하거나 차감 확인에 실패했습니다.';
        setStatusNote(errMsg);
        onNeedEnsCharge?.(errMsg);
        return { ok: false };
      }
      onEnsChange?.(ensJson.balanceEns ?? 0, ensJson.earnedEns ?? 0, Boolean(ensJson.canUseUltra));
      return { ok: true, receiptKey: ensJson.receiptKey, costEns: ensJson.deductedEns ?? expectedCost };
    } catch {
      setStatusNote('엔스 차감 서버와 통신하지 못해 안전을 위해 생성을 중단했습니다.');
      return { ok: false };
    }
  };
  const hasSourceChapters = Boolean(chapters && chapters.length > 0);
  const chapterList: ChapterInput[] = hasSourceChapters
    ? chapters!
    : [
        {
          chapterNumber: initialChapterNumber || 1,
          title: `제${initialChapterNumber || 1}장 (1단계 원고 대기)`,
          content: '',
        },
      ];

  const [selectedChapterNum, setSelectedChapterNum] = useState<number>(() =>
    chapterList.some((c) => c.chapterNumber === initialChapterNumber)
      ? initialChapterNumber
      : chapterList[0].chapterNumber,
  );
  const legacyStorageKey = useMemo(
    () => `nstudio_storyboard_v1_${encodeURIComponent(projectTitle)}`,
    [projectTitle],
  );
  const legacySnapshotKey = useMemo(
    () => `nstudio_snapshots_v1_${encodeURIComponent(projectTitle)}`,
    [projectTitle],
  );
  const storageKey = useMemo(
    () => `nstudio_storyboard_v1_${encodeURIComponent(projectTitle)}_ch${selectedChapterNum}`,
    [projectTitle, selectedChapterNum],
  );
  const snapshotKey = useMemo(
    () => `nstudio_snapshots_v1_${encodeURIComponent(projectTitle)}_ch${selectedChapterNum}`,
    [projectTitle, selectedChapterNum],
  );
  const [scenarioTierOverride, setScenarioTierOverride] =
    useState<ScenarioTierOverride>('INHERIT');
  const [imageTierOverride, setImageTierOverride] =
    useState<ScenarioTierOverride>('INHERIT');
  const [resolution, setResolution] = useState<ImageResolution>(DEFAULT_STORYBOARD_RESOLUTION);
  const [lock720p, setLock720p] = useState<boolean>(false);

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
      setStatusNote('🔒 720p Caps Lock 고정 활성화 — 컷/세션 전환 시에도 유지됩니다.');
      return;
    }
    setLock720p(false);
    setResolution(DEFAULT_STORYBOARD_RESOLUTION);
    setStatusNote('720p 고정 해제 — 기본값 360p로 복귀했습니다.');
  };
  const [selectedStyleId, setSelectedStyleId] =
    useState<string>('webtoon_kr');

  const [scenarios, setScenarios] = useState<StoryboardScenario[]>([]);
  const [activeScenarioIdx, setActiveScenarioIdx] = useState<number>(0);
  const [activeCutIdx, setActiveCutIdx] = useState<number>(0);
  const [activeSubtitleSlotIdx, setActiveSubtitleSlotIdx] = useState<number>(0);
  const [slotImagesMap, setSlotImagesMap] = useState<
    Record<string, [string, string, string]>
  >({});
  const [slotSnapshotsMap, setSlotSnapshotsMap] = useState<
    Record<string, [string, string, string]>
  >({});
  const [brokenSlotMap, setBrokenSlotMap] = useState<
    Record<string, [boolean, boolean, boolean]>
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
  const [confirmedSlotsMap, setConfirmedSlotsMap] = useState<
    Record<string, [boolean, boolean, boolean]>
  >({});

  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [previewTitle, setPreviewTitle] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState<boolean>(false);
  const [loadingScenarios, setLoadingScenarios] = useState<boolean>(false);
  const charStorageKey = useMemo(
    () => `nstudio_characters_v1_${encodeURIComponent(projectTitle)}`,
    [projectTitle],
  );
  const charSnapshotKey = useMemo(
    () => `nstudio_char_snapshots_v1_${encodeURIComponent(projectTitle)}`,
    [projectTitle],
  );
  const [charPanelOpen, setCharPanelOpen] = useState<boolean>(false);
  const [characters, setCharacters] = useState<CharacterBibleItem[]>([]);
  const [chapterWardrobeMap, setChapterWardrobeMap] = useState<Record<number, Record<string, string>>>({});
  const [charSnapshotsMap, setCharSnapshotsMap] = useState<Record<string, Record<string, string>>>({});
  const [charGeneratingKey, setCharGeneratingKey] = useState<string>('');
  const [charErrorMap, setCharErrorMap] = useState<Record<string, string>>({});
  const [charHydrated, setCharHydrated] = useState<boolean>(false);
  const [cloudVaultNotice, setCloudVaultNotice] = useState<string>('');
  const charServerSyncedRef = useRef<string>('');
  const wsServerSyncedRef = useRef<string>('');
  const [scenarioSource, setScenarioSource] = useState<'groq' | 'gemini' | 'fallback' | ''>('');
  const [scenarioSourceDetail, setScenarioSourceDetail] = useState<string>('');
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [loadedStorageKey, setLoadedStorageKey] = useState<string>('');
  const [statusNote, setStatusNote] = useState<string>(
    '장을 선택하고 [시나리오 3안 생성]을 누르세요.',
  );
  const [isWebtoonPublishModalOpen, setIsWebtoonPublishModalOpen] = useState(false);
  const [webtoonPublishNotice, setWebtoonPublishNotice] = useState('');
  const [webtoonPublishing, setWebtoonPublishing] = useState(false);
  const [authPopupOpen, setAuthPopupOpen] = useState(false);
  const [authPopupMsg, setAuthPopupMsg] = useState('');
  const [coverSyncing, setCoverSyncing] = useState(false);
  const [webtoonDupItem, setWebtoonDupItem] = useState<{ id: string; title: string; revision: number } | null>(null);
  const [shopImporting, setShopImporting] = useState(false);
  const [shopImportableItem, setShopImportableItem] = useState<{ id: string; cutCount: number } | null>(null);
  const [previousScenarioBackup, setPreviousScenarioBackup] = useState<{
    scenarios: StoryboardScenario[];
    slotImagesMap: Record<string, [string, string, string]>;
    slotSnapshotsMap: Record<string, [string, string, string]>;
    confirmedCutsMap: Record<string, ConfirmedCutRecord>;
    confirmedSlotsMap: Record<string, [boolean, boolean, boolean]>;
  } | null>(null);
  const lastAutoSyncedCoverKeyRef = useRef('');
  const [moderationModal, setModerationModal] = useState<{
    scenarioIdx: number;
    cutIdx: number;
    slotIdx: number;
    error: string;
    tier: string;
    options: Array<{
      id: string;
      label: string;
      targetTier?: Tier;
      sanitizePrompt?: boolean;
      requiresConsent?: boolean;
      action?: string;
    }>;
  } | null>(null);
  const sanitizedRetryRef = useRef<Record<string, boolean>>({});
  const slotRegenCountRef = useRef<Record<string, number>>({});
  const slotHashRef = useRef<Record<string, string>>({});

  const sanitizeModerationText = (text: string) =>
    text
      .replace(/\b(gun|pistol|handgun|revolver|rifle|shotgun|knife|blade|blood|bleeding|pierce|stab|artery|wound|kill|murder|points?\s+at|aims?\s+at|draws?|pulls?\s+a)\b/gi, 'dramatic confrontation')
      .replace(/(권총|총기|피스톨|리볼버|소총|단검|칼|겨누(?:고|는|다)?|위협(?:하|하는|한다)?)/g, '어두운 금속 소품')
      .replace(/(관통(?:하고|하며|한)?|경동맥|목덜미|선혈|피빛|거품|신음|꽂아|사정없이|죽어)/g, '긴박한 대치'); 

  useEffect(() => {
    let cancelled = false;
    setCharHydrated(false);
    charServerSyncedRef.current = '';
    const restoreChars = async () => {
      let localChars: CharacterBibleItem[] = [];
      let localWardrobe: Record<number, Record<string, string>> = {};
      let localSnaps: Record<string, Record<string, string>> = {};
      try {
        const snaps = await idbGet<Record<string, Record<string, string>>>(charSnapshotKey);
        if (snaps) localSnaps = snaps;
        const raw = window.localStorage.getItem(charStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            characters?: CharacterBibleItem[];
            chapterWardrobeMap?: Record<number, Record<string, string>>;
          };
          if (Array.isArray(parsed.characters)) localChars = parsed.characters;
          if (parsed.chapterWardrobeMap && typeof parsed.chapterWardrobeMap === 'object') {
            localWardrobe = parsed.chapterWardrobeMap;
          }
        }
      } catch {
        // ignore
      }
      if (cancelled) return;
      if (localChars.length > 0) setCharacters(localChars);
      if (Object.keys(localWardrobe).length > 0) setChapterWardrobeMap(localWardrobe);
      if (Object.keys(localSnaps).length > 0) setCharSnapshotsMap(localSnaps);

      try {
        const res = await fetch(
          `/api/storyboard/vault?mode=CHAR&projectTitle=${encodeURIComponent(projectTitle)}`,
          { cache: 'no-store', credentials: 'include' },
        );
        if (res.ok && !cancelled) {
          const json = (await res.json().catch(() => null)) as {
            success?: boolean;
            characters?: CharacterBibleItem[];
            chapterWardrobeMap?: Record<number, Record<string, string>>;
            charSnapshotsMap?: Record<string, Record<string, string>>;
          } | null;
          if (json?.success) {
            const srvChars = Array.isArray(json.characters) ? json.characters : [];
            const srvWard = json.chapterWardrobeMap || {};
            const srvSnaps = json.charSnapshotsMap || {};
            if (localChars.length === 0 && srvChars.length > 0) {
              setCharacters(srvChars);
              setChapterWardrobeMap(srvWard);
              setCharSnapshotsMap(srvSnaps);
              setCloudVaultNotice(`☁️ 클라우드에서 캐릭터 ${srvChars.length}명 복원됨`);
            } else if (Object.keys(srvSnaps).length > 0) {
              setCharSnapshotsMap((prev) => {
                const merged = { ...srvSnaps, ...prev };
                for (const [cid, sObj] of Object.entries(srvSnaps)) {
                  merged[cid] = { ...sObj, ...(prev[cid] || {}) };
                }
                return merged;
              });
            }
          }
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) {
          charServerSyncedRef.current = charStorageKey;
          setCharHydrated(true);
        }
      }
    };
    void restoreChars();
    return () => {
      cancelled = true;
    };
  }, [charStorageKey, charSnapshotKey, projectTitle]);

  useEffect(() => {
    if (!charHydrated || charServerSyncedRef.current !== charStorageKey) return;
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(
          charStorageKey,
          JSON.stringify({ characters, chapterWardrobeMap }),
        );
      } catch {
        // ignore
      }
      void idbSet(charSnapshotKey, charSnapshotsMap);
      if (characters.length === 0 && Object.keys(chapterWardrobeMap).length === 0) return;
      void (async () => {
        try {
          const compactSnaps: Record<string, Record<string, string>> = {};
          for (const [cid, sObj] of Object.entries(charSnapshotsMap)) {
            compactSnaps[cid] = {};
            for (const [sType, img] of Object.entries(sObj || {})) {
              if (!img) continue;
              compactSnaps[cid][sType] =
                img.length <= 280_000 && img.startsWith('data:image/')
                  ? img
                  : await compressImageForCloudVault(img, 480, 0.78);
            }
          }
          const res = await fetch('/api/storyboard/vault', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
              mode: 'SAVE_CHAR',
              projectTitle,
              characters,
              chapterWardrobeMap,
              charSnapshotsMap: compactSnaps,
            }),
          });
          if (res.ok) {
            setCloudVaultNotice(`☁️ 클라우드 보관됨 (${characters.length}명)`);
          }
        } catch {
          // ignore
        }
      })();
    }, 550);
    return () => window.clearTimeout(timer);
  }, [charHydrated, charStorageKey, charSnapshotKey, projectTitle, characters, chapterWardrobeMap, charSnapshotsMap]);

  const handleAddCharacter = () => {
    const id = `char_${Date.now()}`;
    setCharacters((prev) => [
      ...prev,
      {
        id,
        name: `인물 ${prev.length + 1}`,
        role: '조연/상대역',
        identityPrompt: '',
        defaultWardrobe: '',
        sheets: makeEmptySheets(),
        character_dna_ko: makeEmptyDna(),
        character_dna_en: makeEmptyDna(),
        isDirty: false,
        confirmed: true,
      },
    ]);
  };

  const buildStage1IdentityAndWardrobe = (char: CharacterBibleItem) => {
    const cleanTarget = char.name.trim();
    const givenTarget = cleanTarget.length >= 3 ? cleanTarget.slice(1) : cleanTarget;
    const matchedStage1 = stage1Characters.find((sc) => {
      const scName = String(sc.name || '').trim();
      const scGiven = scName.length >= 3 ? scName.slice(1) : scName;
      return (
        (scName && (scName === cleanTarget || scName.includes(cleanTarget) || cleanTarget.includes(scName))) ||
        (givenTarget.length >= 2 && scGiven.length >= 2 && givenTarget === scGiven)
      );
    });
    const isProtagonist =
      char.role.includes('주인공') || Boolean(matchedStage1?.role?.includes('주인공'));
    const parts = [
      matchedStage1?.ageGender ? `나이/성별: ${matchedStage1.ageGender}` : '',
      matchedStage1?.job ? `직업/역할: ${matchedStage1.job}` : '',
      matchedStage1?.appearanceAndExpression ? `외형/표정: ${matchedStage1.appearanceAndExpression}` : '',
      matchedStage1?.personality ? `성격/분위기: ${matchedStage1.personality}` : '',
      isProtagonist && protagonistSetting.trim() ? `주인공 마스터 설정: ${protagonistSetting.trim()}` : '',
      char.identityPrompt.trim(),
    ].filter(Boolean);
    const outfit = chapterWardrobeMap[selectedChapterNum]?.[char.id] || char.defaultWardrobe || '';
    const wardrobeParts = [
      outfit.trim(),
      matchedStage1?.appearanceAndExpression ? matchedStage1.appearanceAndExpression : '',
    ].filter(Boolean);
    return {
      mergedIdentity: parts.join(' | '),
      mergedWardrobe: wardrobeParts.join(' | '),
      matchedName: matchedStage1?.name || '',
      usedProtagonistMaster: isProtagonist && Boolean(protagonistSetting.trim()),
    };
  };

  const composeFourPanelDataUrl = async (
    charName: string,
    panels: Array<{ title: string; src: string }>,
  ): Promise<string> => {
    const W = 1280;
    const H = 1720;
    const headerH = 88;
    const pad = 28;
    const gap = 22;
    const cellW = Math.floor((W - pad * 2 - gap) / 2);
    const cellH = Math.floor((H - headerH - pad * 2 - gap) / 2);
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#0b1120';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, headerH);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 34px sans-serif';
    ctx.fillText(`CHARACTER MASTER SHEET : ${charName}`, pad, 56);
    for (let i = 0; i < 4; i += 1) {
      const panel = panels[i];
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = pad + col * (cellW + gap);
      const y = headerH + pad + row * (cellH + gap);
      ctx.fillStyle = '#111827';
      ctx.fillRect(x, y, cellW, cellH);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, cellW, cellH);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x, y, cellW, 42);
      ctx.fillStyle = '#34d399';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(panel?.title || '', x + 14, y + 28);
      if (panel?.src) {
        try {
          const img = await loadCanvasImage(panel.src);
          const boxY = y + 48;
          const boxH = cellH - 58;
          const boxW = cellW - 20;
          const scale = Math.min(boxW / img.width, boxH / img.height);
          const dw = img.width * scale;
          const dh = img.height * scale;
          ctx.drawImage(img, x + 10 + (boxW - dw) / 2, boxY + (boxH - dh) / 2, dw, dh);
        } catch {
          // ignore single panel draw error
        }
      }
    }
    return canvas.toDataURL('image/jpeg', 0.9);
  };

  const handleGenerateMasterSheet = async (char: CharacterBibleItem) => {
    const targetTier = effectiveImageTier;
    const cost = CHAR_SHEET_ENS_COST[targetTier];
    const actionKey = CHAR_SHEET_ENS_ACTION_KEY[targetTier];
    const s1 = buildStage1IdentityAndWardrobe(char);
    const refSummary = [
      s1.matchedName ? `1영역 시트(${s1.matchedName})` : '2영역 입력정보',
      s1.usedProtagonistMaster ? '주인공 마스터 설정' : '',
    ].filter(Boolean).join(' + ');
    const modalLabel = `캐릭터 4컷 완성 + 4분할 통합 시트 + 한글 DNA 추출 (${IMAGE_MODEL_ROUTES[targetTier].label} · ${cost}엔스 · 참조: ${refSummary})`;

    const charge = await checkLoginAndEnsBeforeImage(actionKey, modalLabel, true);
    if (!charge.ok) return;

    const regenNo = (masterRegenCountRef.current[char.id] || 0) + 1;
    masterRegenCountRef.current[char.id] = regenNo;
    const variationNonce = (Date.now() % 900000) + regenNo * 13;
    const charSeed = ((char.seed || makeStableCharSeed(`${projectTitle}:${char.name}`)) + variationNonce) % 2147483000;
    const dnaContext = serializeDnaKoForSpec(char.character_dna_ko);
    const finalIdentity = [dnaContext, s1.mergedIdentity].filter(Boolean).join(' | ');
    const finalWardrobe = [char.character_dna_ko?.topOuterOutfit, char.character_dna_ko?.bottomShoesOutfit, s1.mergedWardrobe].filter(Boolean).join(' | ');

    setCharGeneratingKey(`${char.id}:MASTER`);
    setCharErrorMap((prev) => ({ ...prev, [`${char.id}:MASTER`]: '', [`${char.id}:RECAPTION`]: '' }));
    setStatusNote(`[${char.name}] 1/5 9항목 DNA 기반 영문 스펙 1회 잠금 중... (참조: ${refSummary})`);

    const plan: Array<{ type: CharSheetType; title: string }> = [
      { type: 'faceFront', title: '1. FRONT FACE' },
      { type: 'faceSide', title: '2. SIDE PROFILE' },
      { type: 'bodyFront', title: '3. FULL BODY FRONT' },
      { type: 'bodyBack', title: '4. FULL BODY BACK' },
    ];
    const generatedPanels: Array<{ title: string; src: string }> = [];
    const nextPanelSnaps: Record<CharSheetType, string> = {
      faceFront: '',
      faceSide: '',
      bodyFront: '',
      bodyBack: '',
    };
    const nowIso = new Date().toISOString();
    let faceFrontRefB64 = '';
    let bodyFrontRefB64 = '';

    try {
      type CompiledCharSpec = { gender: 'FEMALE' | 'MALE' | 'UNKNOWN'; identityEn: string; wardrobeEn: string; isDressLike: boolean };
      let lockedSpec: CompiledCharSpec | null = null;
      try {
        const specRes = await fetch('/api/storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'COMPILE_CHAR_SPEC',
            characterName: char.name,
            role: char.role,
            identityPrompt: finalIdentity,
            wardrobePrompt: finalWardrobe,
            dnaKo: hasAnyDnaValue(char.character_dna_ko) ? char.character_dna_ko : undefined,
          }),
        });
        const specJson = (await specRes.json().catch(() => ({}))) as { spec?: CompiledCharSpec | null };
        if (specRes.ok && specJson.spec) lockedSpec = specJson.spec;
      } catch {
        lockedSpec = null;
      }

      for (let idx = 0; idx < plan.length; idx += 1) {
        const step = plan[idx];
        setStatusNote(`[${char.name}] ${idx + 1}/4 생성 중 (${step.title} · 360p 고정)...`);
        const useRef =
          targetTier !== 'FLASH'
            ? step.type === 'faceSide'
              ? faceFrontRefB64
              : step.type === 'bodyBack'
                ? bodyFrontRefB64 || faceFrontRefB64
                : ''
            : '';
        const res = await fetch('/api/storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'CHARACTER_SHEET',
            sheetType: step.type,
            characterName: char.name,
            role: char.role,
            identityPrompt: finalIdentity,
            wardrobePrompt: finalWardrobe,
            precompiledSpec: lockedSpec || undefined,
            imageStyleId: selectedStyleId,
            tier: targetTier,
            resolution: '360p',
            seed: charSeed + idx * 131,
            variationNonce,
            referenceImageBase64: useRef || undefined,
          }),
        });
        const data = (await res.json()) as { imageUrl?: string; error?: string };
        if (!res.ok || !data.imageUrl) throw new Error(data.error || `${step.title} 생성 실패 (HTTP ${res.status})`);
        const snap = await fetchUrlToDataUrl(data.imageUrl);
        let finalSrc = snap || data.imageUrl;
        if (step.type === 'faceFront') {
          faceFrontRefB64 = snap;
          if (targetTier === 'FLASH' && snap) {
            setStatusNote(`[${char.name}] 정면 특징 실측 브릿지 중 (llama-vision)...`);
            try {
              const lockRes = await fetch('/api/storyboard', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode: 'VISION_LOCK_FACE', imageDataUrl: snap }),
              });
              const lockJson = (await lockRes.json().catch(() => ({}))) as { visualLockEn?: string };
              if (lockRes.ok && lockJson.visualLockEn && lockedSpec) {
                const prevSpec: CompiledCharSpec = lockedSpec;
                lockedSpec = {
                  gender: prevSpec.gender,
                  identityEn: `${prevSpec.identityEn}. Portrait match: ${lockJson.visualLockEn}`,
                  wardrobeEn: prevSpec.wardrobeEn,
                  isDressLike: prevSpec.isDressLike,
                };
              }
            } catch {
              // keep compiled spec
            }
          }
        }
        if (step.type === 'bodyFront') {
          bodyFrontRefB64 = snap;
          if (targetTier === 'FLASH' && snap) {
            setStatusNote(`[${char.name}] 전신 앞→뒤 복장 2단 실측 브릿지 중...`);
            try {
              const bLockRes = await fetch('/api/storyboard', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode: 'VISION_LOCK_BODY', imageDataUrl: snap }),
              });
              const bLockJson = (await bLockRes.json().catch(() => ({}))) as { outfitLockEn?: string };
              if (bLockRes.ok && bLockJson.outfitLockEn && lockedSpec) {
                const prevSpec: CompiledCharSpec = lockedSpec;
                lockedSpec = {
                  gender: prevSpec.gender,
                  identityEn: prevSpec.identityEn,
                  wardrobeEn: `${bLockJson.outfitLockEn}. ${prevSpec.wardrobeEn}`,
                  isDressLike: prevSpec.isDressLike,
                };
              }
            } catch {
              // keep compiled wardrobe
            }
          }
          if (targetTier === 'FLASH' && finalSrc) {
            try {
              const img = await loadCanvasImage(finalSrc);
              const c = document.createElement('canvas');
              c.width = img.width;
              c.height = img.height;
              const ctx = c.getContext('2d');
              if (ctx) {
                ctx.drawImage(img, 0, 0);
                ctx.fillStyle = '#d6d3ce';
                ctx.beginPath();
                ctx.ellipse(img.width * 0.5, img.height * 0.142, img.width * 0.095, img.height * 0.088, 0, 0, Math.PI * 2);
                ctx.fill();
                finalSrc = c.toDataURL('image/jpeg', 0.9);
              }
            } catch {
              // ignore mask error
            }
          }
        }
        nextPanelSnaps[step.type] = finalSrc;
        generatedPanels.push({ title: step.title, src: finalSrc });
      }

      const composedMaster = await composeFourPanelDataUrl(char.name, generatedPanels);
      if (!composedMaster) throw new Error('4분할 마스터 시트 조립에 실패했습니다.');

      setStatusNote(`[${char.name}] 4분할 마스터 시트 역추출 캡셔닝 중...`);
      let dnaKo = makeEmptyDna();
      let dnaEn = makeEmptyDna();
      let captionEngine = '';
      try {
        const capRes = await fetch('/api/storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'RECAPTION_CHARACTER',
            tier: targetTier,
            imageDataUrl: composedMaster,
          }),
        });
        const capJson = (await capRes.json().catch(() => ({}))) as {
          dnaKo?: CharacterDnaFields;
          dnaEn?: CharacterDnaFields;
          captionEngine?: string;
          error?: string;
        };
        if (capRes.ok && capJson.dnaKo) {
          dnaKo = normalizeDnaFields(capJson.dnaKo);
          dnaEn = normalizeDnaFields(capJson.dnaEn);
          captionEngine = capJson.captionEngine || '';
          if (!hasAnyDnaValue(dnaKo)) {
            setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: '역추출 응답이 비어 있습니다. [한글DNA 다시묘사]를 눌러 주세요.' }));
          }
        } else {
          setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: capJson.error || `역추출 실패 (HTTP ${capRes.status})` }));
        }
      } catch (capErr) {
        setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: capErr instanceof Error ? capErr.message : '역추출 요청 오류' }));
      }

      const prevSnaps = charSnapshotsMap[char.id] ?? {};
      const prevHasAny = Boolean(
        prevSnaps.masterSheet ||
          char.masterSheetUrl ||
          prevSnaps.faceFront ||
          char.sheets.faceFront?.imageUrl,
      );
      const nextBackup: CharacterSetBackup | undefined = prevHasAny
        ? {
            masterSheetTier: char.masterSheetTier,
            captionEngine: char.captionEngine,
            character_dna_ko: char.character_dna_ko,
            character_dna_en: char.character_dna_en,
            savedAt: nowIso,
          }
        : char.previousBackup;

      setCharSnapshotsMap((prev) => {
        const cur = prev[char.id] ?? {};
        const nextMap: Record<string, string> = {
          ...cur,
          ...(prevHasAny
            ? {
                prev_masterSheet: cur.masterSheet || char.masterSheetUrl || '',
                prev_faceFront: cur.faceFront || char.sheets.faceFront?.imageUrl || '',
                prev_faceSide: cur.faceSide || char.sheets.faceSide?.imageUrl || '',
                prev_bodyFront: cur.bodyFront || char.sheets.bodyFront?.imageUrl || '',
                prev_bodyBack: cur.bodyBack || char.sheets.bodyBack?.imageUrl || '',
              }
            : {}),
          masterSheet: composedMaster,
          faceFront: nextPanelSnaps.faceFront,
          faceSide: nextPanelSnaps.faceSide,
          bodyFront: nextPanelSnaps.bodyFront,
          bodyBack: nextPanelSnaps.bodyBack,
        };
        return { ...prev, [char.id]: nextMap };
      });

      const nextSheets: Record<CharSheetType, CharSheetMeta> = {
        faceFront: { imageUrl: nextPanelSnaps.faceFront, confirmed: true, confirmedAt: nowIso },
        faceSide: { imageUrl: nextPanelSnaps.faceSide, confirmed: true, confirmedAt: nowIso },
        bodyFront: { imageUrl: nextPanelSnaps.bodyFront, confirmed: true, confirmedAt: nowIso },
        bodyBack: { imageUrl: nextPanelSnaps.bodyBack, confirmed: true, confirmedAt: nowIso },
      };

      setCharacters((prev) =>
        prev.map((item) =>
          item.id !== char.id
            ? item
            : {
                ...item,
                seed: charSeed,
                sheets: nextSheets,
                masterSheetUrl: composedMaster,
                masterSheetTier: targetTier,
                captionEngine,
                character_dna_ko: dnaKo,
                character_dna_en: dnaEn,
                previousBackup: nextBackup,
                isDirty: false,
                confirmed: true,
                confirmedAt: nowIso,
              },
        ),
      );
      setStatusNote(`[${char.name}] 새 4컷 통합 세트 교체 및 자동 확정 완료! 마음에 안 들면 [↩ 이전 세트로 되돌리기]를 누르세요.`);
    } catch (err) {
      await refundEnsReceipt(charge.receiptKey, `캐릭터 4컷 시트 실패(${char.name})`);
      const msg = err instanceof Error ? err.message : '4컷 시트 생성 실패';
      setCharErrorMap((prev) => ({ ...prev, [`${char.id}:MASTER`]: msg }));
      setStatusNote(`캐릭터 시트 오류: ${msg}`);
    } finally {
      setCharGeneratingKey('');
    }
  };

  const handleRestorePreviousCharacterSet = (char: CharacterBibleItem) => {
    const backup = char.previousBackup;
    const curSnaps = charSnapshotsMap[char.id] ?? {};
    if (!backup || (!curSnaps.prev_masterSheet && !curSnaps.prev_faceFront)) {
      setStatusNote('복원할 이전 4컷 세트가 없습니다.');
      return;
    }
    const nowIso = new Date().toISOString();
    const restoredMaster = curSnaps.prev_masterSheet || '';
    const restoredSheets: Record<CharSheetType, CharSheetMeta> = {
      faceFront: { imageUrl: curSnaps.prev_faceFront || '', confirmed: Boolean(curSnaps.prev_faceFront), confirmedAt: nowIso },
      faceSide: { imageUrl: curSnaps.prev_faceSide || '', confirmed: Boolean(curSnaps.prev_faceSide), confirmedAt: nowIso },
      bodyFront: { imageUrl: curSnaps.prev_bodyFront || '', confirmed: Boolean(curSnaps.prev_bodyFront), confirmedAt: nowIso },
      bodyBack: { imageUrl: curSnaps.prev_bodyBack || '', confirmed: Boolean(curSnaps.prev_bodyBack), confirmedAt: nowIso },
    };
    setCharSnapshotsMap((prev) => {
      const cur = { ...(prev[char.id] ?? {}) };
      cur.masterSheet = restoredMaster;
      cur.faceFront = cur.prev_faceFront || '';
      cur.faceSide = cur.prev_faceSide || '';
      cur.bodyFront = cur.prev_bodyFront || '';
      cur.bodyBack = cur.prev_bodyBack || '';
      delete cur.prev_masterSheet;
      delete cur.prev_faceFront;
      delete cur.prev_faceSide;
      delete cur.prev_bodyFront;
      delete cur.prev_bodyBack;
      return { ...prev, [char.id]: cur };
    });
    setCharacters((prev) =>
      prev.map((item) =>
        item.id !== char.id
          ? item
          : {
              ...item,
              sheets: restoredSheets,
              masterSheetUrl: restoredMaster || undefined,
              masterSheetTier: backup.masterSheetTier,
              captionEngine: backup.captionEngine,
              character_dna_ko: backup.character_dna_ko ?? item.character_dna_ko,
              character_dna_en: backup.character_dna_en ?? item.character_dna_en,
              previousBackup: undefined,
              isDirty: false,
              confirmed: true,
              confirmedAt: nowIso,
            },
      ),
    );
    setStatusNote(`✓ [${char.name}] 이전 4컷 세트로 되돌리기 및 자동 확정 완료!`);
  };

  const handleReplaceMasterWithCurrentFourCuts = async (char: CharacterBibleItem) => {
    const snaps = charSnapshotsMap[char.id] ?? {};
    const panels = [
      { title: '1. FRONT FACE', src: snaps.faceFront || char.sheets.faceFront?.imageUrl || '' },
      { title: '2. SIDE PROFILE', src: snaps.faceSide || char.sheets.faceSide?.imageUrl || '' },
      { title: '3. FULL BODY FRONT', src: snaps.bodyFront || char.sheets.bodyFront?.imageUrl || '' },
      { title: '4. FULL BODY BACK', src: snaps.bodyBack || char.sheets.bodyBack?.imageUrl || '' },
    ];
    if (!panels.some((p) => Boolean(p.src))) {
      setStatusNote('교체할 아래 4컷 이미지가 없습니다.');
      return;
    }
    const composed = await composeFourPanelDataUrl(char.name, panels);
    if (!composed) {
      setStatusNote('4컷 통합 시트 재조립에 실패했습니다.');
      return;
    }
    setCharSnapshotsMap((prev) => ({
      ...prev,
      [char.id]: { ...(prev[char.id] ?? {}), masterSheet: composed },
    }));
    setCharacters((prev) =>
      prev.map((item) =>
        item.id !== char.id ? item : { ...item, masterSheetUrl: composed, confirmed: true, isDirty: false },
      ),
    );
    setStatusNote(`✓ [${char.name}] 아래 4컷 기준으로 왼쪽 통합 시트를 교체 완료했습니다! (0엔스 · 필요 시 [한글DNA 다시묘사] 클릭)`);
  };

  const handleDownloadMasterImage = (charName: string, src: string) => {
    if (!src) return;
    const link = document.createElement('a');
    link.href = src;
    link.download = `${projectTitle}_${charName}_마스터시트.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setStatusNote(`[${charName}] 4분할 통합 마스터 시트 다운로드 완료!`);
  };

  const handleCopyMasterImage = async (charName: string, src: string) => {
    if (!src) return;
    try {
      const res = await fetch(src);
      const rawBlob = await res.blob();
      const pngBlob = rawBlob.type === 'image/png' ? rawBlob : await new Promise<Blob>((resolve, reject) => {
        loadCanvasImage(src)
          .then((img) => {
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            const ctx = c.getContext('2d');
            if (!ctx) return reject(new Error('canvas'));
            ctx.drawImage(img, 0, 0);
            c.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/png');
          })
          .catch(reject);
      });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      setStatusNote(`[${charName}] 통합 마스터 시트 클립보드 복사 완료! Ctrl+V로 붙여넣으세요.`);
    } catch {
      handleDownloadMasterImage(charName, src);
      setStatusNote(`[${charName}] 브라우저 보안 정책으로 파일 다운로드로 대체 저장했습니다.`);
    }
  };

  const autoComposedIdsRef = useRef<Record<string, boolean>>({});

  useEffect(() => {
    if (!charHydrated || characters.length === 0) return;
    const targets = characters.filter((ch) => {
      if (autoComposedIdsRef.current[ch.id]) return false;
      const snaps = charSnapshotsMap[ch.id] ?? {};
      const hasMaster = Boolean(snaps.masterSheet || ch.masterSheetUrl);
      const hasAnyPanel = CHAR_SHEET_LABELS.some((s) => Boolean(snaps[s.key] || ch.sheets[s.key]?.imageUrl));
      return !hasMaster && hasAnyPanel;
    });
    if (targets.length === 0) return;
    void (async () => {
      for (const ch of targets) {
        autoComposedIdsRef.current[ch.id] = true;
        const snaps = charSnapshotsMap[ch.id] ?? {};
        const panels = [
          { title: '1. FRONT FACE', src: snaps.faceFront || ch.sheets.faceFront?.imageUrl || '' },
          { title: '2. SIDE PROFILE', src: snaps.faceSide || ch.sheets.faceSide?.imageUrl || '' },
          { title: '3. FULL BODY FRONT', src: snaps.bodyFront || ch.sheets.bodyFront?.imageUrl || '' },
          { title: '4. FULL BODY BACK', src: snaps.bodyBack || ch.sheets.bodyBack?.imageUrl || '' },
        ];
        const composed = await composeFourPanelDataUrl(ch.name, panels);
        if (!composed) continue;
        setCharSnapshotsMap((prev) => ({ ...prev, [ch.id]: { ...(prev[ch.id] ?? {}), masterSheet: composed } }));
        setCharacters((prev) => prev.map((it) => (it.id === ch.id ? { ...it, masterSheetUrl: composed } : it)));
      }
    })();
  }, [charHydrated, characters, charSnapshotsMap]);

  const handleFillMissingCharacterSlots = async (char: CharacterBibleItem) => {
    const snaps = charSnapshotsMap[char.id] ?? {};
    const plan: Array<{ type: CharSheetType; title: string }> = [
      { type: 'faceFront', title: '1. FRONT FACE' },
      { type: 'faceSide', title: '2. SIDE PROFILE' },
      { type: 'bodyFront', title: '3. FULL BODY FRONT' },
      { type: 'bodyBack', title: '4. FULL BODY BACK' },
    ];
    const missingSteps = plan.filter((st) => !(snaps[st.type] || char.sheets[st.type]?.imageUrl));
    const needsDna = hasMissingDnaFields(char.character_dna_ko);
    const targetTier = effectiveImageTier;
    let chargeReceipt: string | undefined;

    if (missingSteps.length > 0) {
      const cost = CHAR_SHEET_ENS_COST[targetTier];
      const actionKey = CHAR_SHEET_ENS_ACTION_KEY[targetTier];
      const modalLabel = `[${char.name}] 빈 컷 ${missingSteps.length}개만 채우기 (${missingSteps.map((m) => m.title).join(', ')}) · 360p 고정 · ${cost}엔스${targetTier === 'FLASH' ? ' (주의: FLASH는 얼굴 참조 불가)' : ''}`;
      const charge = await checkLoginAndEnsBeforeImage(actionKey, modalLabel, true);
      if (!charge.ok) return;
      chargeReceipt = charge.receiptKey;
    }

    setCharGeneratingKey(`${char.id}:MASTER`);
    setCharErrorMap((prev) => ({ ...prev, [`${char.id}:MASTER`]: '', [`${char.id}:RECAPTION`]: '' }));
    try {
      const s1 = buildStage1IdentityAndWardrobe(char);
      const nowIso = new Date().toISOString();
      const mergedSnaps: Record<CharSheetType, string> = {
        faceFront: snaps.faceFront || char.sheets.faceFront?.imageUrl || '',
        faceSide: snaps.faceSide || char.sheets.faceSide?.imageUrl || '',
        bodyFront: snaps.bodyFront || char.sheets.bodyFront?.imageUrl || '',
        bodyBack: snaps.bodyBack || char.sheets.bodyBack?.imageUrl || '',
      };
      const charSeed = char.seed || makeStableCharSeed(`${projectTitle}:${char.name}`);

      for (let i = 0; i < missingSteps.length; i += 1) {
        const st = missingSteps[i];
        setStatusNote(`[${char.name}] 빈 컷 ${i + 1}/${missingSteps.length} 채우는 중 (${st.title}, 360p 고정)...`);
        const useRef =
          targetTier !== 'FLASH'
            ? st.type === 'faceSide'
              ? mergedSnaps.faceFront
              : st.type === 'bodyBack'
                ? mergedSnaps.bodyFront || mergedSnaps.faceFront
                : ''
            : '';
        const res = await fetch('/api/storyboard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'CHARACTER_SHEET',
            sheetType: st.type,
            characterName: char.name,
            role: char.role,
            identityPrompt: s1.mergedIdentity,
            wardrobePrompt: s1.mergedWardrobe,
            imageStyleId: selectedStyleId,
            tier: targetTier,
            resolution: '360p',
            seed: charSeed + i * 131,
            referenceImageBase64: useRef || undefined,
          }),
        });
        const data = (await res.json()) as { imageUrl?: string; error?: string };
        if (!res.ok || !data.imageUrl) throw new Error(data.error || `${st.title} 생성 실패`);
        const fetched = await fetchUrlToDataUrl(data.imageUrl);
        mergedSnaps[st.type] = fetched || data.imageUrl;
      }

      const composedMaster = await composeFourPanelDataUrl(
        char.name,
        plan.map((st) => ({ title: st.title, src: mergedSnaps[st.type] })),
      );

      let dnaKo = normalizeDnaFields(char.character_dna_ko);
      let dnaEn = normalizeDnaFields(char.character_dna_en);
      let captionEngine = char.captionEngine || '';

      if (needsDna && composedMaster) {
        setStatusNote(`[${char.name}] 빈 한글 DNA 자동 역추출 중...`);
        try {
          const capRes = await fetch('/api/storyboard', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'RECAPTION_CHARACTER',
              tier: targetTier,
              imageDataUrl: composedMaster,
            }),
          });
          const capJson = (await capRes.json().catch(() => ({}))) as {
            dnaKo?: CharacterDnaFields;
            dnaEn?: CharacterDnaFields;
            captionEngine?: string;
            error?: string;
          };
          if (capRes.ok && capJson.dnaKo) {
            dnaKo = normalizeDnaFields(capJson.dnaKo);
            dnaEn = normalizeDnaFields(capJson.dnaEn);
            captionEngine = capJson.captionEngine || captionEngine;
            if (!hasAnyDnaValue(dnaKo)) {
              setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: '역추출 응답이 비어 있습니다. [한글DNA 다시묘사]를 눌러 주세요.' }));
            }
          } else {
            setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: capJson.error || `역추출 실패 (HTTP ${capRes.status})` }));
          }
        } catch (capErr) {
          setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: capErr instanceof Error ? capErr.message : '역추출 요청 오류' }));
        }
      }

      setCharSnapshotsMap((prev) => ({
        ...prev,
        [char.id]: {
          ...(prev[char.id] ?? {}),
          masterSheet: composedMaster || (prev[char.id]?.masterSheet ?? ''),
          faceFront: mergedSnaps.faceFront,
          faceSide: mergedSnaps.faceSide,
          bodyFront: mergedSnaps.bodyFront,
          bodyBack: mergedSnaps.bodyBack,
        },
      }));
      setCharacters((prev) =>
        prev.map((item) =>
          item.id !== char.id
            ? item
            : {
                ...item,
                sheets: {
                  faceFront: { imageUrl: mergedSnaps.faceFront, confirmed: Boolean(mergedSnaps.faceFront), confirmedAt: nowIso },
                  faceSide: { imageUrl: mergedSnaps.faceSide, confirmed: Boolean(mergedSnaps.faceSide), confirmedAt: nowIso },
                  bodyFront: { imageUrl: mergedSnaps.bodyFront, confirmed: Boolean(mergedSnaps.bodyFront), confirmedAt: nowIso },
                  bodyBack: { imageUrl: mergedSnaps.bodyBack, confirmed: Boolean(mergedSnaps.bodyBack), confirmedAt: nowIso },
                },
                masterSheetUrl: composedMaster || item.masterSheetUrl,
                captionEngine,
                character_dna_ko: dnaKo,
                character_dna_en: dnaEn,
                isDirty: false,
                confirmed: true,
                confirmedAt: nowIso,
              },
        ),
      );
      setStatusNote(`✓ [${char.name}] 빈 항목 자동 채우기 완료!${missingSteps.length === 0 ? ' (이미지 추가 차감 0엔스)' : ''}`);
    } catch (err) {
      await refundEnsReceipt(chargeReceipt, `빈 컷 채우기 실패(${char.name})`);
      const msg = err instanceof Error ? err.message : '빈 항목 채우기 실패';
      setCharErrorMap((prev) => ({ ...prev, [`${char.id}:MASTER`]: msg }));
      setStatusNote(`빈 항목 채우기 오류: ${msg}`);
    } finally {
      setCharGeneratingKey('');
    }
  };

  const handleRecaptionCharacter = async (char: CharacterBibleItem) => {
    const src = charSnapshotsMap[char.id]?.masterSheet || char.masterSheetUrl || '';
    if (!src) return;
    setCharGeneratingKey(`${char.id}:RECAPTION`);
    setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: '' }));
    setStatusNote(`[${char.name}] 현재 시트 한글 DNA 다시묘사 중...`);
    try {
      const imageDataUrl = src.startsWith('data:') ? src : await fetchUrlToDataUrl(src);
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'RECAPTION_CHARACTER',
          tier: effectiveImageTier,
          imageDataUrl,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        dnaKo?: CharacterDnaFields;
        dnaEn?: CharacterDnaFields;
        captionEngine?: string;
        error?: string;
      };
      if (!res.ok || !data.dnaKo) throw new Error(data.error || `다시묘사 실패 (HTTP ${res.status})`);
      const normalizedKo = normalizeDnaFields(data.dnaKo);
      if (!hasAnyDnaValue(normalizedKo)) {
        setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: '역추출 응답에서 6항목이 모두 비어 반환됐습니다. 모델 응답을 확인해 주세요.' }));
      }
      setCharacters((prev) =>
        prev.map((item) =>
          item.id !== char.id
            ? item
            : {
                ...item,
                character_dna_ko: normalizedKo,
                character_dna_en: normalizeDnaFields(data.dnaEn ?? item.character_dna_en),
                captionEngine: data.captionEngine,
                isDirty: false,
                confirmed: true,
                confirmedAt: new Date().toISOString(),
              },
        ),
      );
      setStatusNote(`[${char.name}] 한글 DNA 다시묘사 완료 (${data.captionEngine || effectiveImageTier}).`);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : '다시묘사 실패';
      setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: errMsg }));
      setStatusNote(`다시묘사 오류: ${errMsg}`);
    } finally {
      setCharGeneratingKey('');
    }
  };

  const markCharacterDnaDirty = (charId: string, field?: CharacterDnaFieldKey, value?: string) => {
    setCharacters((prev) =>
      prev.map((item) => {
        if (item.id !== charId) return item;
        const curKo = normalizeDnaFields(item.character_dna_ko);
        const nextKo = field !== undefined && value !== undefined ? { ...curKo, [field]: value } : curKo;
        return {
          ...item,
          character_dna_ko: nextKo,
          isDirty: true,
          confirmed: false,
        };
      }),
    );
  };

  const handleConfirmCharacterDna = async (char: CharacterBibleItem) => {
    setCharGeneratingKey(`${char.id}:CONFIRM`);
    setStatusNote(`[${char.name}] 수정된 한글 DNA 영문 번역 및 확정 중...`);
    try {
      const dnaKo = normalizeDnaFields(char.character_dna_ko);
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'TRANSLATE_CHARACTER_DNA',
          dnaKo,
        }),
      });
      const data = (await res.json()) as {
        dnaKo?: CharacterDnaFields;
        dnaEn?: CharacterDnaFields;
        error?: string;
      };
      if (!res.ok || !data.dnaEn) throw new Error(data.error || '영문 DNA 번역 실패');
      setCharacters((prev) =>
        prev.map((item) =>
          item.id !== char.id
            ? item
            : {
                ...item,
                character_dna_ko: normalizeDnaFields(data.dnaKo ?? dnaKo),
                character_dna_en: normalizeDnaFields(data.dnaEn),
                isDirty: false,
                confirmed: true,
                confirmedAt: new Date().toISOString(),
              },
        ),
      );
      setStatusNote(`[${char.name}] 한글 DNA 확정 및 내부 영문 캐시 저장 완료.`);
    } catch (err) {
      setStatusNote(err instanceof Error ? `확정 오류: ${err.message}` : 'DNA 확정 실패');
    } finally {
      setCharGeneratingKey('');
    }
  };

  const handleAutoFillCharacterDna = async (char: CharacterBibleItem) => {
    setCharGeneratingKey(`${char.id}:AUTOFILL`);
    setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: '' }));
    setStatusNote(`[${char.name}] 비어 있는 한글 DNA 항목을 AI가 자동 채우는 중 (0엔스)...`);
    try {
      const s1 = buildStage1IdentityAndWardrobe(char);
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'AUTO_FILL_CHAR_DNA',
          characterName: char.name,
          role: char.role,
          identityPrompt: s1.mergedIdentity,
          wardrobePrompt: s1.mergedWardrobe,
          styleName: selectedStyleId,
          existingDnaKo: normalizeDnaFields(char.character_dna_ko),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        dnaKo?: CharacterDnaFields;
        dnaEn?: CharacterDnaFields;
        error?: string;
      };
      if (!res.ok || !data.dnaKo) throw new Error(data.error || `빈칸 채우기 실패 (HTTP ${res.status})`);
      setCharacters((prev) =>
        prev.map((item) =>
          item.id !== char.id
            ? item
            : {
                ...item,
                character_dna_ko: normalizeDnaFields(data.dnaKo),
                character_dna_en: normalizeDnaFields(data.dnaEn),
                isDirty: false,
                confirmed: true,
                confirmedAt: new Date().toISOString(),
              },
        ),
      );
      setStatusNote(`✓ [${char.name}] 9항목 한글 DNA 빈칸 채움 및 영문 번역 저장 완료! (0엔스)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI 빈칸 채움 실패';
      setCharErrorMap((prev) => ({ ...prev, [`${char.id}:RECAPTION`]: msg }));
      setStatusNote(`AI 빈칸 채움 오류: ${msg}`);
    } finally {
      setCharGeneratingKey('');
    }
  };

  const handleExtractCharactersFromChapter = async () => {
    setCharGeneratingKey('EXTRACT');
    setStatusNote(`제${currentChapter.chapterNumber}장 원문에서 등장인물 특징 자동 추출 중...`);
    try {
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'EXTRACT_CHARACTERS',
          projectTitle,
          chapter: currentChapter,
          chapterTitle: currentChapter.title,
          chapterContent: currentChapter.content,
        }),
      });
      const data = (await res.json()) as {
        characters?: Array<{ name: string; role: string; identityPrompt: string; chapterWardrobe: string }>;
        reason?: string;
      };
      if (!res.ok || !Array.isArray(data.characters) || data.characters.length === 0) {
        throw new Error(data.reason || '인물 묘사를 찾지 못했습니다.');
      }
      setCharacters((prev) => {
        const next = [...prev];
        for (const ext of data.characters!) {
          const existIdx = next.findIndex((c) => c.name === ext.name);
          if (existIdx >= 0) {
            next[existIdx] = {
              ...next[existIdx],
              role: ext.role || next[existIdx].role,
              identityPrompt: ext.identityPrompt || next[existIdx].identityPrompt,
              seed: next[existIdx].seed || makeStableCharSeed(`${projectTitle}:${ext.name}`),
            };
          } else {
            next.push({
              id: `char_${Date.now()}_${next.length}`,
              name: ext.name,
              role: ext.role || '등장인물',
              identityPrompt: ext.identityPrompt,
              defaultWardrobe: ext.chapterWardrobe || '',
              seed: makeStableCharSeed(`${projectTitle}:${ext.name}`),
              sheets: makeEmptySheets(),
            });
          }
        }
        return next;
      });
      setChapterWardrobeMap((prev) => {
        const cur = { ...(prev[selectedChapterNum] ?? {}) };
        for (const ext of data.characters!) {
          if (ext.chapterWardrobe) {
            const target = characters.find((c) => c.name === ext.name);
            if (target) cur[target.id] = ext.chapterWardrobe;
          }
        }
        return { ...prev, [selectedChapterNum]: cur };
      });
      setCharPanelOpen(true);
      setStatusNote(`원문에서 ${data.characters.length}명 인물 특징 추출 완료 (${data.characters.map((c) => c.name).join(', ')}).`);
    } catch (err) {
      setStatusNote(err instanceof Error ? `인물 추출 오류: ${err.message}` : '인물 추출 실패');
    } finally {
      setCharGeneratingKey('');
    }
  };

  const handleGenerateCharacterSheet = async (
    char: CharacterBibleItem,
    sheetType: CharSheetType,
    overrideRefB64?: string,
  ): Promise<string> => {
    const busyKey = `${char.id}:${sheetType}`;
    const sheetLabel = CHAR_SHEET_LABELS.find((s) => s.key === sheetType)?.label || '캐릭터 시트';
    setCharGeneratingKey(busyKey);
    setCharErrorMap((prev) => ({ ...prev, [busyKey]: '' }));
    const chapterOutfit = chapterWardrobeMap[selectedChapterNum]?.[char.id] || char.defaultWardrobe;
    const charSeed = char.seed || makeStableCharSeed(`${projectTitle}:${char.name}`);
    const refB64 =
      sheetType === 'faceSide'
        ? overrideRefB64 || charSnapshotsMap[char.id]?.faceFront || ''
        : sheetType === 'bodyBack'
          ? overrideRefB64 || charSnapshotsMap[char.id]?.bodyFront || charSnapshotsMap[char.id]?.faceFront || ''
          : '';
    setStatusNote(`[${char.name}] ${sheetLabel} 생성 중... (시드 ${charSeed})`);
    let sheetReceiptKey: string | undefined;
    try {
      const charge = await checkLoginAndEnsBeforeImage(
        `img_${effectiveImageTier.toLowerCase()}_${resolution}`,
        `캐릭터시트(${effectiveImageTier}/${resolution})`,
      );
      if (!charge.ok) return '';
      sheetReceiptKey = charge.receiptKey;
      const rawKo = `${char.identityPrompt} ${char.role} ${chapterOutfit || char.defaultWardrobe}`;
      const isFemale = /(여성|여자|여배우|미녀|여인|그녀|아내|어머니|딸|드레스|원피스|치마|스커트|블라우스|하이힐|소녀|모녀|female|woman|lady|dress)/i.test(rawKo);
      const isMale = !isFemale && /(남성|남자|남배우|미남|남편|아버지|아들|정장|수트|male|man)/i.test(rawKo);
      const hasForeignCue = /(프랑스|유럽|서양|백인|영국|독일|이탈리아|스페인|러시아|미국|금발|파란눈|녹색눈|french|european|british|american|caucasian|western|blonde|japanese|일본|chinese|중국|흑인)/i.test(rawKo);
      const hasKoreanCue = /(한국|조선|korean)/i.test(rawKo);
      const originLock = hasKoreanCue && !hasForeignCue ? 'Korean ' : '';
      const backendGender = isFemale
        ? `adult ${originLock}woman, feminine face, no facial hair, not male`
        : isMale
          ? `adult ${originLock}man, masculine face, not female`
          : `adult ${originLock}character`;
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'CHARACTER_SHEET',
          sheetType,
          characterName: char.name,
          role: char.role,
          identityPrompt: char.identityPrompt,
          wardrobePrompt: chapterOutfit || char.defaultWardrobe,
          backendPromptLock: backendGender,
          imageStyleId: selectedStyleId,
          tier: effectiveImageTier,
          resolution: '360p',
          seed: charSeed,
          referenceImageBase64: refB64 || undefined,
        }),
      });
      const data = (await res.json()) as { imageUrl?: string; error?: string; refUsed?: boolean };
      if (!res.ok || !data.imageUrl) throw new Error(data.error || `HTTP ${res.status}`);
      const url = data.imageUrl;
      setCharacters((prev) =>
        prev.map((item) =>
          item.id !== char.id
            ? item
            : {
                ...item,
                seed: charSeed,
                sheets: {
                  ...item.sheets,
                  [sheetType]: { ...item.sheets[sheetType], imageUrl: url, confirmed: false },
                },
              },
        ),
      );
      let savedSnap = '';
      try {
        savedSnap = await fetchUrlToDataUrl(url);
        if (savedSnap) {
          setCharSnapshotsMap((prev) => ({
            ...prev,
            [char.id]: { ...(prev[char.id] ?? {}), [sheetType]: savedSnap },
          }));
        }
      } catch {
        // ignore
      }
      setStatusNote(`[${char.name}] ${sheetLabel} 생성 완료. 검수 후 [확정]을 누르세요.`);
      return savedSnap;
    } catch (err) {
      await refundEnsReceipt(sheetReceiptKey, `캐릭터시트 생성 실패(${char.name})`);
      const msg = err instanceof Error ? err.message : '시트 생성 실패';
      setCharErrorMap((prev) => ({ ...prev, [busyKey]: msg }));
      setStatusNote(`시트 오류: ${msg}`);
      return '';
    } finally {
      setCharGeneratingKey('');
    }
  };

  const handleGenerateFourPanelSheet = async (targetChar?: CharacterBibleItem) => {
    const list = targetChar ? [targetChar] : characters;
    if (list.length === 0) {
      setStatusNote('먼저 [+ 인물 추가] 또는 [✨ 원문에서 인물 추출]로 등장인물을 등록해 주세요.');
      return;
    }
    setCharPanelOpen(true);
    let generatedCount = 0;
    for (const ch of list) {
      let faceSnap = charSnapshotsMap[ch.id]?.faceFront || '';
      if (!ch.sheets.faceFront?.confirmed && !faceSnap && !ch.sheets.faceFront?.imageUrl) {
        faceSnap = await handleGenerateCharacterSheet(ch, 'faceFront');
        if (faceSnap) generatedCount += 1;
      }
      if (!ch.sheets.faceSide?.confirmed && !charSnapshotsMap[ch.id]?.faceSide && !ch.sheets.faceSide?.imageUrl) {
        const res = await handleGenerateCharacterSheet(ch, 'faceSide', faceSnap);
        if (res) generatedCount += 1;
      }
      let bodyFrontSnap = charSnapshotsMap[ch.id]?.bodyFront || '';
      if (!ch.sheets.bodyFront?.confirmed && !bodyFrontSnap && !ch.sheets.bodyFront?.imageUrl) {
        bodyFrontSnap = await handleGenerateCharacterSheet(ch, 'bodyFront');
        if (bodyFrontSnap) generatedCount += 1;
      }
      if (!ch.sheets.bodyBack?.confirmed && !charSnapshotsMap[ch.id]?.bodyBack && !ch.sheets.bodyBack?.imageUrl) {
        const backRef = bodyFrontSnap || faceSnap;
        const res = await handleGenerateCharacterSheet(ch, 'bodyBack', backRef);
        if (res) generatedCount += 1;
      }
    }
    setStatusNote(
      generatedCount > 0
        ? `전체 ${list.length}명 미생성 4종 시트(${generatedCount}장) 일괄 생성 완료! 검수 후 [확정]을 누르세요.`
        : `모든 등장인물(${list.length}명)의 4종 시트가 이미 생성되어 있습니다.`,
    );
  };

  const handleMaskBodyFrontFace = async (char: CharacterBibleItem) => {
    const src = charSnapshotsMap[char.id]?.bodyFront || char.sheets.bodyFront?.imageUrl || '';
    if (!src) return;
    try {
      const img = await loadCanvasImage(src);
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const maskH = Math.round(img.height * 0.22);
      ctx.fillStyle = '#d1d5db';
      ctx.fillRect(0, 0, img.width, maskH);
      const masked = canvas.toDataURL('image/png');
      setCharSnapshotsMap((prev) => ({
        ...prev,
        [char.id]: { ...(prev[char.id] ?? {}), bodyFront: masked },
      }));
      setCharacters((prev) =>
        prev.map((item) =>
          item.id !== char.id
            ? item
            : {
                ...item,
                sheets: {
                  ...item.sheets,
                  bodyFront: { ...item.sheets.bodyFront, imageUrl: masked, confirmed: false },
                },
              },
        ),
      );
      setStatusNote(`[${char.name}] 전신 앞면 상단 얼굴 영역 가림(무안면) 처리 완료.`);
    } catch {
      setStatusNote('무안면 가림 처리 실패 (스냅샷 로드 오류)');
    }
  };

  const handleConfirmCharacterSheet = async (char: CharacterBibleItem, sheetType: CharSheetType) => {
    const url = char.sheets[sheetType]?.imageUrl || '';
    let snap = charSnapshotsMap[char.id]?.[sheetType] || '';
    if (!snap && url) {
      try {
        snap = await fetchUrlToDataUrl(url);
        if (snap) {
          setCharSnapshotsMap((prev) => ({
            ...prev,
            [char.id]: { ...(prev[char.id] ?? {}), [sheetType]: snap },
          }));
        }
      } catch {
        // ignore
      }
    }
    if (!url && !snap) return;
    setCharacters((prev) =>
      prev.map((item) =>
        item.id !== char.id
          ? item
          : {
              ...item,
              sheets: {
                ...item.sheets,
                [sheetType]: {
                  ...item.sheets[sheetType],
                  confirmed: true,
                  confirmedAt: new Date().toISOString(),
                },
              },
            },
      ),
    );
    const sheetLabel = CHAR_SHEET_LABELS.find((s) => s.key === sheetType)?.label || '캐릭터 시트';
    setStatusNote(`[${char.name}] ${sheetLabel} 확정 잠금 완료 (1~30장 공통 유지).`);
  };

  useEffect(() => {
    if (typeof initialChapterNumber === 'number' && initialChapterNumber > 0) {
      setSelectedChapterNum(initialChapterNumber);
    }
  }, [initialChapterNumber]);

  const activeQueueCount = useRef<number>(0);
  const pendingQueue = useRef<(() => Promise<void>)[]>([]);
  const scenariosRef = useRef<StoryboardScenario[]>([]);
  scenariosRef.current = scenarios;

  useEffect(() => {
    let cancelled = false;
    setHydrated(false);
    wsServerSyncedRef.current = '';
    const restore = async () => {
      try {
        let raw = window.localStorage.getItem(storageKey);
        let savedSnapshots =
          await idbGet<Record<string, [string, string, string]>>(snapshotKey);
        let usedLegacy = false;

        if (!raw) {
          const legacyRaw = window.localStorage.getItem(legacyStorageKey);
          if (legacyRaw) {
            const legacyParsed = JSON.parse(legacyRaw) as PersistedWorkspaceState;
            if (legacyParsed?.version === 1 && legacyParsed.selectedChapterNum === selectedChapterNum) {
              raw = legacyRaw;
              savedSnapshots = await idbGet<Record<string, [string, string, string]>>(legacySnapshotKey);
              usedLegacy = true;
            }
          }
        }

        if (cancelled) return;

        if (raw) {
          const parsed = JSON.parse(raw) as PersistedWorkspaceState;
          if (parsed?.version === 1) {
            if (parsed.scenarioTierOverride) setScenarioTierOverride(parsed.scenarioTierOverride);
            if (parsed.imageTierOverride) setImageTierOverride(parsed.imageTierOverride);
            if (parsed.lock720p) {
              setLock720p(true);
              setResolution('720p');
            } else {
              setLock720p(false);
              setResolution(DEFAULT_STORYBOARD_RESOLUTION);
            }
            if (parsed.selectedStyleId) setSelectedStyleId(parsed.selectedStyleId === 'cinematic_35mm' ? 'cinema_35mm' : parsed.selectedStyleId);

            const restoredConfirmed = parsed.confirmedCutsMap ?? {};
            const mergedSnapshots: Record<string, [string, string, string]> = {
              ...(savedSnapshots ?? {}),
            };
            const restoredList = Array.isArray(parsed.scenarios) ? parsed.scenarios : [];
            for (const [k, rec] of Object.entries(restoredConfirmed)) {
              if (rec.slotSnapshots) {
                const parts = k.split('::');
                const scId = parts[2] || '';
                const cutToken = (parts[3] || '').replace('cut', '');
                const scIdx = restoredList.findIndex((s) => s.id === scId);
                const mappedKey = scIdx >= 0 && cutToken ? `${scIdx}-${cutToken}` : '';
                if (mappedKey && !mergedSnapshots[mappedKey]) {
                  mergedSnapshots[mappedKey] = rec.slotSnapshots;
                }
              }
            }
            setSlotSnapshotsMap(mergedSnapshots);

            if (restoredList.length > 0) {
              const mergedScenarios: StoryboardScenario[] = restoredList.map((sc) => ({
                ...sc,
                cuts: sc.cuts.map((cut): StoryboardCut => {
                  const key = makeCutKey(projectTitle, selectedChapterNum, sc.id, cut.index);
                  const conf = restoredConfirmed[key];
                  const nextStatus: StoryboardCut['status'] = conf
                    ? 'DONE'
                    : cut.status === 'GENERATING'
                      ? 'IDLE'
                      : cut.status;
                  return {
                    ...cut,
                    imageUrl: conf?.imageUrl || cut.imageUrl,
                    subtitleText: conf?.subtitleText ?? cut.subtitleText,
                    subtitles: (conf?.subtitles as any) ?? cut.subtitles,
                    subtitleStyle: conf?.subtitleStyle ?? cut.subtitleStyle,
                    status: nextStatus,
                  };
                }),
              }));
              setScenarios(mergedScenarios);
            } else {
              setScenarios([]);
            }
            setActiveScenarioIdx(typeof parsed.activeScenarioIdx === 'number' ? parsed.activeScenarioIdx : 0);
            setActiveCutIdx(typeof parsed.activeCutIdx === 'number' ? parsed.activeCutIdx : 0);
            setActiveSubtitleSlotIdx(typeof parsed.activeSubtitleSlotIdx === 'number' ? parsed.activeSubtitleSlotIdx : 0);
            setSlotImagesMap(parsed.slotImagesMap ?? {});
            setConfirmedCutsMap(restoredConfirmed);
            setConfirmedSlotsMap(parsed.confirmedSlotsMap ?? {});
            setBrokenSlotMap({});
            setSlotStatusMap({});
            setSlotErrorMap({});
            setStatusNote(
              usedLegacy
                ? `제${selectedChapterNum}장 기존 작업을 독립 금고(_ch${selectedChapterNum})로 안전 이관했습니다.`
                : `제${selectedChapterNum}장 저장된 작업과 확정 스냅샷을 복구했습니다.`,
            );
          }
        } else {
          let restoredFromServer = false;
          try {
            const vRes = await fetch(
              `/api/storyboard/vault?mode=CHAPTER&projectTitle=${encodeURIComponent(projectTitle)}&chapterNo=${selectedChapterNum}`,
              { cache: 'no-store', credentials: 'include' },
            );
            if (vRes.ok && !cancelled) {
              const vJson = (await vRes.json().catch(() => null)) as {
                success?: boolean;
                workspace?: PersistedWorkspaceState | null;
                slotSnapshotsMap?: Record<string, [string, string, string]>;
              } | null;
              const srvWs = vJson?.workspace;
              if (vJson?.success && srvWs && Array.isArray(srvWs.scenarios) && srvWs.scenarios.length > 0) {
                restoredFromServer = true;
                if (srvWs.scenarioTierOverride) setScenarioTierOverride(srvWs.scenarioTierOverride);
                if (srvWs.imageTierOverride) setImageTierOverride(srvWs.imageTierOverride);
                if (srvWs.lock720p) {
                  setLock720p(true);
                  setResolution('720p');
                } else {
                  setLock720p(false);
                  setResolution(DEFAULT_STORYBOARD_RESOLUTION);
                }
                if (srvWs.selectedStyleId) setSelectedStyleId(srvWs.selectedStyleId === 'cinematic_35mm' ? 'cinema_35mm' : srvWs.selectedStyleId);
                setScenarios(srvWs.scenarios);
                setActiveScenarioIdx(typeof srvWs.activeScenarioIdx === 'number' ? srvWs.activeScenarioIdx : 0);
                setActiveCutIdx(typeof srvWs.activeCutIdx === 'number' ? srvWs.activeCutIdx : 0);
                setActiveSubtitleSlotIdx(typeof srvWs.activeSubtitleSlotIdx === 'number' ? srvWs.activeSubtitleSlotIdx : 0);
                setSlotImagesMap(srvWs.slotImagesMap ?? {});
                setConfirmedCutsMap(srvWs.confirmedCutsMap ?? {});
                setConfirmedSlotsMap(srvWs.confirmedSlotsMap ?? {});
                setSlotSnapshotsMap(vJson.slotSnapshotsMap ?? {});
                setBrokenSlotMap({});
                setSlotStatusMap({});
                setSlotErrorMap({});
                setStatusNote(`☁️ 제${selectedChapterNum}장 웹툰·스냅샷을 계정 클라우드 금고에서 복원했습니다.`);
              }
            }
          } catch {
            // ignore
          }
          if (!restoredFromServer && !cancelled) {
            setScenarios([]);
            setActiveScenarioIdx(0);
            setActiveCutIdx(0);
            setActiveSubtitleSlotIdx(0);
            setSlotImagesMap({});
            setSlotSnapshotsMap({});
            setBrokenSlotMap({});
            setSlotStatusMap({});
            setSlotErrorMap({});
            setConfirmedCutsMap({});
            setConfirmedSlotsMap({});
            setScenarioSource('');
            setScenarioSourceDetail('');
            setStatusNote(`제${selectedChapterNum}장은 아직 저장된 컷이 없습니다. [시나리오 3안 생성]을 누르세요.`);
          }
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) {
          wsServerSyncedRef.current = storageKey;
          setLoadedStorageKey(storageKey);
          setHydrated(true);
        }
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [storageKey, snapshotKey, legacyStorageKey, legacySnapshotKey, projectTitle, selectedChapterNum]);

  useEffect(() => {
    if (!hydrated || loadedStorageKey !== storageKey) return;
    const timer = window.setTimeout(() => {
      const sanitizedScenarios: StoryboardScenario[] = scenarios.map((sc) => ({
        ...sc,
        cuts: sc.cuts.map((cut): StoryboardCut => ({
          ...cut,
          status: cut.status === 'GENERATING' ? 'IDLE' : cut.status,
        })),
      }));
      const basePayload: PersistedWorkspaceState = {
        version: 1,
        selectedChapterNum,
        scenarioTierOverride,
        imageTierOverride,
        resolution,
        lock720p,
        selectedStyleId,
        scenarios: sanitizedScenarios,
        activeScenarioIdx,
        activeCutIdx,
        activeSubtitleSlotIdx,
        slotImagesMap,
        confirmedCutsMap,
        confirmedSlotsMap,
      };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(basePayload));
      } catch {
        const compactConfirmed: Record<string, ConfirmedCutRecord> = {};
        for (const [k, v] of Object.entries(confirmedCutsMap)) {
          compactConfirmed[k] = {
            ...v,
            compositeDataUrl: undefined,
            slotSnapshots: undefined,
          };
        }
        try {
          window.localStorage.setItem(
            storageKey,
            JSON.stringify({
              ...basePayload,
              confirmedCutsMap: compactConfirmed,
            }),
          );
        } catch {
          // ignore
        }
      }
      void idbSet(snapshotKey, slotSnapshotsMap);
      if (wsServerSyncedRef.current === storageKey && sanitizedScenarios.length > 0) {
        void (async () => {
          try {
            const compactConfirmed: Record<string, ConfirmedCutRecord> = {};
            for (const [k, v] of Object.entries(confirmedCutsMap)) {
              compactConfirmed[k] = {
                ...v,
                compositeDataUrl: undefined,
                slotSnapshots: undefined,
              };
            }
            const compactWs: PersistedWorkspaceState = {
              ...basePayload,
              confirmedCutsMap: compactConfirmed,
            };
            const compactSlotSnaps: Record<string, [string, string, string]> = {};
            for (const [sKey, arr] of Object.entries(slotSnapshotsMap)) {
              const tuple: [string, string, string] = ['', '', ''];
              for (let idx = 0; idx < 3; idx += 1) {
                const val = arr?.[idx] || '';
                if (!val) continue;
                tuple[idx] =
                  val.length <= 320_000 && val.startsWith('data:image/')
                    ? val
                    : await compressImageForCloudVault(val, 720, 0.78);
              }
              compactSlotSnaps[sKey] = tuple;
            }
            await fetch('/api/storyboard/vault', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({
                mode: 'SAVE_CHAPTER',
                projectTitle,
                chapterNo: selectedChapterNum,
                workspace: compactWs,
                slotSnapshotsMap: compactSlotSnaps,
              }),
            });
          } catch {
            // ignore
          }
        })();
      }
    }, 650);
    return () => window.clearTimeout(timer);
  }, [
    hydrated,
    loadedStorageKey,
    storageKey,
    snapshotKey,
    selectedChapterNum,
    scenarioTierOverride,
    imageTierOverride,
    resolution,
    lock720p,
    selectedStyleId,
    scenarios,
    activeScenarioIdx,
    activeCutIdx,
    activeSubtitleSlotIdx,
    slotImagesMap,
    slotSnapshotsMap,
    confirmedCutsMap,
    confirmedSlotsMap,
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
  const currentUnitImgCost =
    IMG_COST_BY_KEY[`img_${effectiveImageTier.toLowerCase()}_${resolution}`] ?? 100;
  const currentScenarioCost =
    IMG_COST_BY_KEY[`text_${effectiveScenarioTier.toLowerCase()}_meta`] ?? 10;

  const handleGenerateScenarios = async () => {
    setLoadingScenarios(true);
    setStatusNote(`제${currentChapter.chapterNumber}장 시나리오 3안 생성 중...`);
    let scenarioReceiptKey: string | undefined;
    try {
      const charge = await checkLoginAndEnsBeforeImage(
        `text_${effectiveScenarioTier.toLowerCase()}_meta`,
        `시나리오3안(${effectiveScenarioTier})`,
      );
      if (!charge.ok) return;
      scenarioReceiptKey = charge.receiptKey;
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
        source?: 'groq' | 'gemini' | 'fallback';
        reason?: string;
        modelUsed?: string;
        error?: string;
      };
      if (!res.ok || !data.scenarios) {
        throw new Error(data.error || '시나리오 생성 실패');
      }
      setPreviousScenarioBackup({
        scenarios,
        slotImagesMap,
        slotSnapshotsMap,
        confirmedCutsMap,
        confirmedSlotsMap,
      });
      setScenarios(data.scenarios);
      setActiveScenarioIdx(0);
      setActiveCutIdx(0);
      setSlotImagesMap({});
      setSlotSnapshotsMap({});
      setBrokenSlotMap({});
      setSlotStatusMap({});
      setSlotErrorMap({});
      setConfirmedCutsMap({});
      setConfirmedSlotsMap({});
      fetch('/api/storyboard/vault', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          mode: 'RESET_CHAPTER_CUTS',
          projectTitle,
          chapterNo: currentChapter.chapterNumber,
        }),
      }).catch(() => {});
      const isLive = data.source === 'groq' || data.source === 'gemini';
      setScenarioSource(isLive ? data.source! : 'fallback');
      setScenarioSourceDetail(
        isLive
          ? data.modelUsed || effectiveScenarioTier
          : data.reason || 'fallback',
      );
      setStatusNote(
        data.source === 'gemini'
          ? `Gemini 실생성 완료 (${data.modelUsed || effectiveScenarioTier})`
          : data.source === 'groq'
            ? `Groq 실생성 완료 (${data.modelUsed || effectiveScenarioTier})`
            : `폴백 시나리오 사용됨 (${data.reason || 'fallback'})`,
      );
    } catch (err) {
      await refundEnsReceipt(scenarioReceiptKey, '시나리오 3안 생성 실패');
      setStatusNote(err instanceof Error ? err.message : '오류 발생');
    } finally {
      setLoadingScenarios(false);
    }
  };

  const runSlotGeneration = async (
    scenarioIdx: number,
    cutIdx: number,
    slotIdx: number,
    overrideTier?: Tier,
    overrideRes?: ImageResolution,
    isRegen = false,
    skipConfirm = false,
  ) => {
    const dirtyChars = characters.filter((c) => c.isDirty);
    if (dirtyChars.length > 0) {
      setCharPanelOpen(true);
      setStatusNote(`[${dirtyChars.map((c) => c.name).join(', ')}] DNA 수정이 미확정 상태입니다. [확정] 버튼을 눌러야 컷 생성을 진행할 수 있습니다.`);
      return;
    }

    const targetTier = overrideTier ?? effectiveImageTier;
    const targetRes = overrideRes ?? resolution;
    const sc = scenariosRef.current[scenarioIdx];
    const cut = sc?.cuts[cutIdx];
    if (!sc || !cut) return;

    const slotKey = `${scenarioIdx}-${cut.index}`;
    const slotUniqueKey = `${selectedChapterNum}-${scenarioIdx}-${cut.index}-${slotIdx}`;
    const nextRegenNonce = isRegen ? (slotRegenCountRef.current[slotUniqueKey] || 0) + 1 + (Date.now() % 7) : 0;
    if (isRegen) slotRegenCountRef.current[slotUniqueKey] = nextRegenNonce;
    const prevImageHash = isRegen ? slotHashRef.current[slotUniqueKey] || '' : '';

    const allCutLines = getCutSubtitleLines(cut);
    const slotLine = allCutLines[slotIdx] || '';
    const slotSpecForSend = ((cut as StoryboardCut & { slotSpecs?: Array<Record<string, unknown> | null> }).slotSpecs?.[slotIdx]) ?? null;
    const beatOnly = slotLine.toLowerCase();
    const cutFullContext = `${allCutLines.join(' ')} ${cut.dialogue || ''} ${cut.actionDesc || ''} ${cut.visualPrompt || ''}`.toLowerCase();
    const romanizeKo = (src: string) => {
      const CHO = ['g','kk','n','d','tt','r','m','b','pp','s','ss','','j','jj','ch','k','t','p','h'];
      const JUNG = ['a','ae','ya','yae','eo','e','yeo','ye','o','wa','wae','oe','yo','u','wo','we','wi','yu','eu','ui','i'];
      const JONG = ['','g','kk','gs','n','nj','nh','d','l','lg','lm','lb','ls','lt','lp','lh','m','b','bs','s','ss','ng','j','ch','k','t','p','h'];
      let out = '';
      for (const ch of src) {
        const code = ch.charCodeAt(0);
        if (code >= 0xac00 && code <= 0xd7a3) {
          const idx = code - 0xac00;
          out += CHO[Math.floor(idx / 588)] + JUNG[Math.floor((idx % 588) / 28)] + JONG[idx % 28];
        } else {
          out += ch;
        }
      }
      return out.toLowerCase().split('ph').join('p').split('f').join('p').split('v').join('b').split('z').join('j').split('c').join('k').split('l').join('r');
    };
    const EN_KO_ALIASES: Array<[string, string]> = [
      ['sofia', '소피아'], ['sophia', '소피아'], ['julian', '줄리앙'], ['julien', '줄리앙'],
      ['berkova', '베르코바'], ['lucas', '루카스'], ['elena', '엘레나'], ['marcus', '마르쿠스'],
      ['arthur', '아서'], ['victor', '빅터'], ['claire', '클레어'], ['emma', '엠마'],
      ['olivia', '올리비아'], ['daniel', '다니엘'], ['michael', '마이클'], ['david', '데이비드'],
      ['thomas', '토마스'], ['louis', '루이'], ['pierre', '피에르'], ['marie', '마리'],
      ['chloe', '클로에'], ['isabelle', '이자벨'], ['anna', '안나'], ['ivan', '이반'],
      ['alex', '알렉스'], ['leo', '레오'],
    ];
    const matchesCharInText = (ch: CharacterBibleItem, rawTargetText: string) => {
      const latinText = romanizeKo(rawTargetText);
      const normRaw = Array.from(ch.name.trim().toLowerCase().normalize('NFD')).filter((c) => c.charCodeAt(0) < 0x0300 || c.charCodeAt(0) > 0x036f).join('');
      const full = normRaw;
      const givenName = full.length >= 3 ? full.slice(1) : full;
      if ((Boolean(full) && rawTargetText.includes(full)) || (givenName.length >= 2 && rawTargetText.includes(givenName))) {
        return true;
      }
      const tokens = full.split(' ').map((t) => t.trim()).filter((t) => t.length >= 2);
      for (const tok of tokens) {
        if (rawTargetText.includes(tok)) return true;
        for (const [enKey, koKey] of EN_KO_ALIASES) {
          if (tok.includes(enKey) && rawTargetText.includes(koKey)) return true;
        }
        const normTok = romanizeKo(tok);
        if (normTok.length >= 3 && latinText.includes(normTok)) return true;
      }
      return false;
    };
    const hasPersonCueInBeat = ['남자', '여자', '여성', '남성', '사내', '여인', '회장', '실장', '팀장', '부장', '과장', '형사', '노인', '청년', '소녀', '아내', '딸', '아들', '그는', '그의', '그녀', '그가', '인물', '고개', '얼굴', '미소', '마주', '시선', '눈빛', '손끝', '가슴', '흉골', '숨결', '숨을', '걸음', '목소리', '거물', '수트', '정장'].some((k) => beatOnly.includes(k)) || /\b(woman|female|man|male|she|her|he|his)\b/i.test(beatOnly);
    const isMacroObjectOnlyBeat = ['센서', '경보장치', '경보기', '경보', '알람', '사이렌', '시스템', '모니터', '화면', '해독기', '자물쇠', '잠금장치', '잠금', '버튼', '패널', '제어판', '붉은 빛', '불빛', '경고등', '회로', '배선', '도어락', '보안장치', '음성 암호', '구두', '신발', '하수구', '고인 빗물', '물웅덩이', '시계', '전화기', '보도블록'].some((k) => beatOnly.includes(k)) && !hasPersonCueInBeat && !characters.some((ch) => matchesCharInText(ch, beatOnly));
    const prevCut = cutIdx > 0 ? sc.cuts[cutIdx - 1] : null;
    const prevCutContext = prevCut
      ? `${getCutSubtitleLines(prevCut).join(' ')} ${prevCut.dialogue || ''} ${prevCut.actionDesc || ''}`.toLowerCase()
      : '';
    const directBeatMatches = characters.filter((ch) => matchesCharInText(ch, beatOnly));
    const contextCutMatches = characters.filter((ch) => matchesCharInText(ch, cutFullContext));
    const prevCutMatches = prevCutContext ? characters.filter((ch) => matchesCharInText(ch, prevCutContext)) : [];
    const hasTwoPersonInteraction = ['마주', '찔러', '짓눌', '건네', '밀쳐', '잡아', '내려다', '노려', '대화', '맞서', '가로막', '손끝', '서로'].some((k) => beatOnly.includes(k));
    let matchedChars =
      directBeatMatches.length > 0
        ? directBeatMatches
        : isMacroObjectOnlyBeat
          ? []
          : contextCutMatches.length > 0
            ? contextCutMatches.slice(0, 2)
            : prevCutMatches.length > 0
              ? prevCutMatches.slice(0, 1)
              : characters.slice(0, 1);
    if (hasTwoPersonInteraction && matchedChars.length === 1 && characters.length >= 2) {
      const counterpart = characters.find((ch) => ch.id !== matchedChars[0].id);
      if (counterpart) matchedChars = [matchedChars[0], counterpart];
    }
    const femalePronounInBeat = ['그녀', '여인', '여자', '여성', '숙녀', '미녀', '아내', '딸'].some((k) => beatOnly.includes(k)) || /\b(she|her|woman|female)\b/i.test(beatOnly);
    const malePronounInBeat = ['그는', '그가', '그의', '남자', '남성', '사내', '남편', '아들'].some((k) => beatOnly.includes(k)) || /\b(he|his|man|male)\b/i.test(beatOnly);
    const isCharFemale = (ch: CharacterBibleItem) => /(여|여성|여자|woman|female|lady)/i.test(`${ch.character_dna_ko?.genderAge || ''} ${ch.character_dna_en?.genderAge || ''} ${ch.role} ${ch.identityPrompt}`);
    const isCharMale = (ch: CharacterBibleItem) => !isCharFemale(ch) && /(남|남성|남자|man|male)/i.test(`${ch.character_dna_ko?.genderAge || ''} ${ch.character_dna_en?.genderAge || ''} ${ch.role} ${ch.identityPrompt}`);
    if (isMacroObjectOnlyBeat) {
      matchedChars = [];
    } else if (directBeatMatches.length === 0 && !hasTwoPersonInteraction) {
      if (femalePronounInBeat && !malePronounInBeat) {
        const females = characters.filter(isCharFemale);
        if (females.length > 0) matchedChars = females.slice(0, 1);
      } else if (malePronounInBeat && !femalePronounInBeat) {
        const males = characters.filter(isCharMale);
        if (males.length > 0) matchedChars = males.slice(0, 1);
      }
    }
    const activeCharsForBeat = isMacroObjectOnlyBeat ? [] : matchedChars.slice(0, 2);
    const characterDnaEn = activeCharsForBeat
      .filter((ch) => hasAnyDnaValue(ch.character_dna_en))
      .map((ch) => {
        const outfitOverride = chapterWardrobeMap[selectedChapterNum]?.[ch.id] || '';
        const hasKoOverride = /[가-힣]/.test(outfitOverride);
        const baseEn = normalizeDnaFields(ch.character_dna_en);
        const mergedEn: CharacterDnaFields = {
          ...baseEn,
          topOuterOutfit: outfitOverride && !hasKoOverride ? outfitOverride : baseEn.topOuterOutfit,
          artStyle: '',
        };
        return serializeDnaEnForPrompt(ch.name, mergedEn);
      })
      .join('; ');
    const characterRoster =
      characterDnaEn ||
      activeCharsForBeat
        .map((ch) => {
          const outfit = chapterWardrobeMap[selectedChapterNum]?.[ch.id] || ch.defaultWardrobe || '';
          const koDnaFallback = serializeDnaKoForSpec({ ...normalizeDnaFields(ch.character_dna_ko), artStyle: '' });
          const idDesc = koDnaFallback || ch.identityPrompt.trim() || 'distinct character, consistent facial structure';
          return `${ch.name} (${idDesc})${outfit ? ` wearing ${outfit.trim()}` : ''}`;
        })
        .join('; ');
    const allowRefForTier = !(targetTier === 'FLASH' && isRegen);
    const faceRefCandidate = allowRefForTier && activeCharsForBeat.length > 0
      ? activeCharsForBeat.find((ch) => ch.sheets.faceFront?.confirmed && Boolean(charSnapshotsMap[ch.id]?.faceFront)) ||
        activeCharsForBeat.find((ch) => Boolean(charSnapshotsMap[ch.id]?.faceFront)) ||
        activeCharsForBeat.find((ch) => Boolean(charSnapshotsMap[ch.id]?.masterSheet))
      : undefined;
    const faceFrontRefB64 = faceRefCandidate
      ? charSnapshotsMap[faceRefCandidate.id]?.faceFront || charSnapshotsMap[faceRefCandidate.id]?.masterSheet || ''
      : '';
    const primaryCharSeed = faceRefCandidate?.seed || activeCharsForBeat[0]?.seed;
    const slotFramingPlan = [
      'beat 1/3: wide cinematic establishing shot showing full environment mood and atmosphere, distinct off-center composition',
      'beat 2/3: medium close-up reaction or key story detail insert shot, shifted camera angle and deep lighting contrast',
      'beat 3/3: dramatic low-angle or reverse-axis tension shot, atmospheric depth and strong storytelling framing',
    ];
    const direction = getCutDirection(cut);
    const slotPrompt = `${slotFramingPlan[slotIdx % 3]} | beat: ${slotLine} | dialogue: ${direction.dialogue} | camera: ${direction.cameraAngle} | action: ${direction.actionDesc} | expression: ${direction.expressionDesc} | scene: ${cut.visualPrompt}`;

    setSlotStatusMap((prev) => {
      const cur = prev[slotKey] ?? ['IDLE', 'IDLE', 'IDLE'];
      const next: [SlotStatus, SlotStatus, SlotStatus] = [...cur] as [
        SlotStatus,
        SlotStatus,
        SlotStatus,
      ];
      next[slotIdx] = 'GENERATING';
      return { ...prev, [slotKey]: next };
    });
    setSlotErrorMap((prev) => {
      const cur = prev[slotKey] ?? ['', '', ''];
      const next: [string, string, string] = [...cur] as [string, string, string];
      next[slotIdx] = '';
      return { ...prev, [slotKey]: next };
    });
    setBrokenSlotMap((prev) => {
      const cur = prev[slotKey] ?? [false, false, false];
      const next: [boolean, boolean, boolean] = [...cur] as [
        boolean,
        boolean,
        boolean,
      ];
      next[slotIdx] = false;
      return { ...prev, [slotKey]: next };
    });

    let cutReceiptKey: string | undefined;
    try {
      const charge = await checkLoginAndEnsBeforeImage(
        `img_${targetTier.toLowerCase()}_${targetRes}`,
        `웹툰컷(${targetTier}/${targetRes})`,
        false,
        skipConfirm,
      );
      if (!charge.ok) {
        setSlotStatusMap((prev) => {
          const cur = prev[slotKey] ?? ['IDLE', 'IDLE', 'IDLE'];
          const next: [SlotStatus, SlotStatus, SlotStatus] = [...cur] as [SlotStatus, SlotStatus, SlotStatus];
          next[slotIdx] = 'IDLE';
          return { ...prev, [slotKey]: next };
        });
        return;
      }
      cutReceiptKey = charge.receiptKey;
      const specSceneType = String(slotSpecForSend?.sceneType ?? '').toUpperCase();
      const specIsUninhabited = specSceneType === 'OBJECT' || specSceneType === 'ENVIRONMENT';
      const specCharNames = Array.isArray(slotSpecForSend?.activeCharacterNames)
        ? (slotSpecForSend!.activeCharacterNames as unknown[]).map((n) => String(n || '').trim()).filter(Boolean)
        : [];
      const specChars = specCharNames.length > 0
        ? characters.filter((ch) => specCharNames.some((nm) => matchesCharInText(ch, nm.toLowerCase()))).slice(0, 2)
        : [];
      const finalCharsForSend = specIsUninhabited
        ? []
        : specChars.length > 0
          ? specChars
          : activeCharsForBeat;
      const sendDnaEn = finalCharsForSend
        .filter((ch) => hasAnyDnaValue(ch.character_dna_en))
        .map((ch) => {
          const outfitOverride = chapterWardrobeMap[selectedChapterNum]?.[ch.id] || '';
          const hasKoOverride = /[가-힣]/.test(outfitOverride);
          const baseEn = normalizeDnaFields(ch.character_dna_en);
          return serializeDnaEnForPrompt(ch.name, {
            ...baseEn,
            topOuterOutfit: outfitOverride && !hasKoOverride ? outfitOverride : baseEn.topOuterOutfit,
            artStyle: '',
          });
        })
        .join('; ');
      const sendRoster = specIsUninhabited
        ? ''
        : sendDnaEn ||
          finalCharsForSend
            .map((ch) => {
              const outfit = chapterWardrobeMap[selectedChapterNum]?.[ch.id] || ch.defaultWardrobe || '';
              const koDnaFallback = serializeDnaKoForSpec({ ...normalizeDnaFields(ch.character_dna_ko), artStyle: '' });
              return `${ch.name} (${koDnaFallback || ch.identityPrompt.trim() || 'distinct character'})${outfit ? ` wearing ${outfit.trim()}` : ''}`;
            })
            .join('; ');
      const sendRefCandidate = !specIsUninhabited && allowRefForTier && finalCharsForSend.length > 0
        ? finalCharsForSend.find((ch) => ch.sheets.faceFront?.confirmed && Boolean(charSnapshotsMap[ch.id]?.faceFront)) ||
          finalCharsForSend.find((ch) => Boolean(charSnapshotsMap[ch.id]?.faceFront)) ||
          finalCharsForSend.find((ch) => Boolean(charSnapshotsMap[ch.id]?.masterSheet))
        : undefined;
      const sendRefB64 = sendRefCandidate
        ? charSnapshotsMap[sendRefCandidate.id]?.faceFront || charSnapshotsMap[sendRefCandidate.id]?.masterSheet || ''
        : '';
      const res = await fetch('/api/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'CUT_IMAGE',
          slotSpec: slotSpecForSend || undefined,
          slotSpecStale: !slotSpecForSend,
          availableCharacterNames: characters.map((ch) => ({
            name: ch.name,
            role: ch.role,
            genderAge: ch.character_dna_ko?.genderAge || '',
          })),
          prompt: slotPrompt,
          visualPrompt: slotPrompt,
          beatText: slotLine,
          dialogue: isMacroObjectOnlyBeat ? '' : direction.dialogue,
          actionDesc: isMacroObjectOnlyBeat ? '' : direction.actionDesc,
          expressionDesc: direction.expressionDesc,
          cameraAngle: direction.cameraAngle,
          sfx: direction.sfx,
          bgmMood: direction.bgmMood,
          sceneContext: `${currentChapter.title} | ${String(currentChapter.content || '').replace(/\s+/g, ' ').slice(0, 1800)}`,
          cutIndex: cut.index,
          slotIndex: slotIdx,
          regenNonce: nextRegenNonce,
          prevImageHash: prevImageHash || undefined,
          characterRoster: sendRoster,
          characterDnaEn: sendDnaEn || undefined,
          seed: ((primaryCharSeed ?? makeStableCharSeed(`${projectTitle}:${currentChapter.chapterNumber}:${cut.index}`)) + (slotIdx + 1) * 104729 + nextRegenNonce * 15485863 + (Date.now() % 99991)) % 2147483647,
          imageStyleId: selectedStyleId,
          tier: targetTier,
          resolution: targetRes,
          referenceImageBase64: sendRefB64 || undefined,
        }),
      });
      const data = (await res.json()) as {
        imageUrl?: string;
        imageHash?: string;
        slotSpec?: Record<string, unknown> | null;
        usedPrompt?: string;
        error?: string;
        code?: string;
        tier?: string;
        options?: Array<{
          id: string;
          label: string;
          targetTier?: Tier;
          sanitizePrompt?: boolean;
          requiresConsent?: boolean;
          action?: string;
        }>;
      };
      if (res.status === 422 && data?.code === 'MODERATION_BLOCKED') {
        await refundEnsReceipt(cutReceiptKey, `웹툰컷 모더레이션 차단(컷 #${cut.index})`);
        cutReceiptKey = undefined;
        const retryKey = `${scenarioIdx}-${cut.index}-${slotIdx}`;
        if (!sanitizedRetryRef.current[retryKey]) {
          sanitizedRetryRef.current[retryKey] = true;
          setScenarios((prev) =>
            prev.map((s, sI) =>
              sI !== scenarioIdx
                ? s
                : {
                    ...s,
                    cuts: s.cuts.map((c, cI) =>
                      cI !== cutIdx
                        ? c
                        : ({
                            ...c,
                            visualPrompt: sanitizeModerationText(c.visualPrompt || ''),
                            actionDesc: sanitizeModerationText((c as StoryboardCut & ExtendedCutFields).actionDesc || ''),
                            expressionDesc: sanitizeModerationText((c as StoryboardCut & ExtendedCutFields).expressionDesc || ''),
                          } as StoryboardCut),
                    ),
                  },
            ),
          );
          setSlotStatusMap((prev) => {
            const cur = prev[slotKey] ?? ['IDLE', 'IDLE', 'IDLE'];
            const next: [SlotStatus, SlotStatus, SlotStatus] = [...cur] as [SlotStatus, SlotStatus, SlotStatus];
            next[slotIdx] = 'IDLE';
            return { ...prev, [slotKey]: next };
          });
          setStatusNote(`컷 #${cut.index} · ${slotIdx + 1}/3 모더레이션 차단 → 문구 완화 후 FLASH 자동 1회 재시도 중...`);
          void runSlotGeneration(scenarioIdx, cutIdx, slotIdx, 'FLASH', targetRes);
          return;
        }
        setModerationModal({
          scenarioIdx,
          cutIdx,
          slotIdx,
          error: data.error || '모더레이션 차단',
          tier: data.tier || String(targetTier),
          options: Array.isArray(data.options) && data.options.length > 0
            ? data.options
            : [
                { id: 'RETRY_FLASH_SANITIZED', label: '문구 완화 후 FLASH 재시도 (무료)', targetTier: 'FLASH', sanitizePrompt: true },
                { id: 'PROMOTE_PRO', label: 'PRO 티어로 재시도 (엔스 소모 동의)', targetTier: 'PRO', requiresConsent: true },
                { id: 'CANCEL', label: '취소', action: 'CANCEL' },
              ],
        });
        setSlotStatusMap((prev) => {
          const cur = prev[slotKey] ?? ['IDLE', 'IDLE', 'IDLE'];
          const next: [SlotStatus, SlotStatus, SlotStatus] = [...cur] as [SlotStatus, SlotStatus, SlotStatus];
          next[slotIdx] = 'ERROR';
          return { ...prev, [slotKey]: next };
        });
        setSlotErrorMap((prev) => {
          const cur = prev[slotKey] ?? ['', '', ''];
          const next: [string, string, string] = [...cur] as [string, string, string];
          next[slotIdx] = data.error || '모더레이션 차단';
          return { ...prev, [slotKey]: next };
        });
        setStatusNote(`컷 #${cut.index} · ${slotIdx + 1}/3 모더레이션 차단 — 선택 팝업 대기 중`);
        return;
      }
      const url = String(data?.imageUrl ?? '');
      if (!res.ok || !url) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      if (typeof data?.imageHash === 'string' && data.imageHash) {
        slotHashRef.current[slotUniqueKey] = data.imageHash;
      }
      if (data?.slotSpec && typeof data.slotSpec === 'object') {
        const nextSpec = data.slotSpec as unknown as NonNullable<StoryboardCut['slotSpecs']>[number];
        setScenarios((prev) =>
          prev.map((s, sI) =>
            sI !== scenarioIdx
              ? s
              : {
                  ...s,
                  cuts: s.cuts.map((c, cI) => {
                    if (cI !== cutIdx) return c;
                    const curSpecs: Array<NonNullable<StoryboardCut['slotSpecs']>[number]> = Array.isArray(c.slotSpecs)
                      ? [...c.slotSpecs]
                      : [null, null, null];
                    curSpecs[slotIdx] = nextSpec;
                    return { ...c, slotSpecs: curSpecs } as StoryboardCut;
                  }),
                },
          ),
        );
      }

      setSlotImagesMap((prev) => {
        const cur = prev[slotKey] ?? ['', '', ''];
        const next: [string, string, string] = [...cur] as [string, string, string];
        next[slotIdx] = url;
        return { ...prev, [slotKey]: next };
      });
      setBrokenSlotMap((prev) => {
        const cur = prev[slotKey] ?? [false, false, false];
        const next: [boolean, boolean, boolean] = [...cur] as [boolean, boolean, boolean];
        next[slotIdx] = false;
        return { ...prev, [slotKey]: next };
      });
      setSlotSnapshotsMap((prev) => {
        const cur = prev[slotKey] ?? ['', '', ''];
        const next: [string, string, string] = [...cur] as [string, string, string];
        next[slotIdx] = url.startsWith('data:') ? url : '';
        return { ...prev, [slotKey]: next };
      });
      if (isRegen) {
        const regenConfKey = makeCutKey(projectTitle, currentChapter.chapterNumber, sc.id, cut.index);
        setConfirmedSlotsMap((prev) => {
          if (!prev[regenConfKey]) return prev;
          const next: [boolean, boolean, boolean] = [...prev[regenConfKey]] as [boolean, boolean, boolean];
          next[slotIdx] = false;
          return { ...prev, [regenConfKey]: next };
        });
      }
      if (!url.startsWith('data:')) {
        void (async () => {
          try {
            const snap = await fetchUrlToDataUrl(url);
            if (!snap) return;
            setSlotSnapshotsMap((prev) => {
              const cur = prev[slotKey] ?? ['', '', ''];
              const next: [string, string, string] = [...cur] as [string, string, string];
              next[slotIdx] = snap;
              return { ...prev, [slotKey]: next };
            });
          } catch {
            // ignore snapshot cache error
          }
        })();
      }

      setSlotStatusMap((prev) => {
        const cur = prev[slotKey] ?? ['IDLE', 'IDLE', 'IDLE'];
        const next: [SlotStatus, SlotStatus, SlotStatus] = [...cur] as [
          SlotStatus,
          SlotStatus,
          SlotStatus,
        ];
        next[slotIdx] = 'DONE';
        return { ...prev, [slotKey]: next };
      });
      if (slotIdx === 0) {
        setScenarios((prev) =>
          prev.map((s, sI) =>
            sI !== scenarioIdx
              ? s
              : {
                  ...s,
                  cuts: s.cuts.map((c, cI) =>
                    cI !== cutIdx ? c : { ...c, imageUrl: url, status: 'DONE' },
                  ),
                },
          ),
        );
      }
      setStatusNote(
        data.usedPrompt
          ? `컷 #${cut.index} · ${slotIdx + 1}/3 완료 | 프롬프트: ${data.usedPrompt.slice(0, 90)}…`
          : `컷 #${cut.index} · ${slotIdx + 1}/3 슬롯 생성 완료.`,
      );
    } catch (err) {
      await refundEnsReceipt(cutReceiptKey, `웹툰컷 생성 실패(컷 #${cut.index})`);
      const msg = err instanceof Error ? err.message : '생성 실패';
      if (msg.includes('4006') || msg.includes('안전 상한') || msg.includes('일일 무료 한도')) {
        pendingQueue.current = [];
      }
      setSlotErrorMap((prev) => {
        const cur = prev[slotKey] ?? ['', '', ''];
        const next: [string, string, string] = [...cur] as [string, string, string];
        next[slotIdx] = msg;
        return { ...prev, [slotKey]: next };
      });
      setSlotStatusMap((prev) => {
        const cur = prev[slotKey] ?? ['IDLE', 'IDLE', 'IDLE'];
        const next: [SlotStatus, SlotStatus, SlotStatus] = [...cur] as [
          SlotStatus,
          SlotStatus,
          SlotStatus,
        ];
        next[slotIdx] = 'ERROR';
        return { ...prev, [slotKey]: next };
      });
      setStatusNote(`컷 #${cut.index} · ${slotIdx + 1}/3 오류: ${msg}`);
    }
  };

  const enqueueSlotGeneration = (
    scenarioIdx: number,
    cutIdx: number,
    slotIdx: number,
    isRegen = false,
    skipConfirm = false,
  ) => {
    const task = async () => {
      activeQueueCount.current += 1;
      try {
        await runSlotGeneration(scenarioIdx, cutIdx, slotIdx, undefined, undefined, isRegen, skipConfirm);
      } finally {
        activeQueueCount.current -= 1;
        const next = pendingQueue.current.shift();
        if (next) void next();
      }
    };
    if (activeQueueCount.current < 1) {
      void task();
    } else {
      pendingQueue.current.push(task);
    }
  };

  const enqueueCutRegeneration = async (scenarioIdx: number, cutIdx: number) => {
    const sc = scenariosRef.current[scenarioIdx];
    const cut = sc?.cuts[cutIdx];
    if (!sc || !cut) return;
    const totalCost = currentUnitImgCost * 3;
    try {
      const userRes = await fetch('/api/da', { method: 'GET', credentials: 'include' });
      const userJson = (await userRes.json().catch(() => null)) as { driveConnected?: boolean; isChairman?: boolean } | null;
      if (!userRes.ok || (!userJson?.driveConnected && !userJson?.isChairman)) {
        setAuthPopupMsg('아직 작업실에 입장하지 않으셨습니다. 작업실에 먼저 입장해 주시기 바랍니다.');
        setAuthPopupOpen(true);
        return;
      }
    } catch {
      setAuthPopupMsg('아직 작업실에 입장하지 않으셨습니다. 작업실에 먼저 입장해 주시기 바랍니다.');
      setAuthPopupOpen(true);
      return;
    }
    let currentBalance: number | null = null;
    try {
      const balRes = await fetch('/api/ens', { cache: 'no-store', credentials: 'include' });
      const balJson = (await balRes.json().catch(() => null)) as { loggedIn?: boolean; balanceEns?: number } | null;
      if (balRes.ok && balJson?.loggedIn && typeof balJson.balanceEns === 'number') {
        currentBalance = balJson.balanceEns;
      }
    } catch {
      // ignore balance preview failure
    }
    if (currentBalance !== null && currentBalance < totalCost) {
      const lackMsg = `엔스포인트가 부족합니다. (필요 ${totalCost.toLocaleString()}엔스 / 보유 ${currentBalance.toLocaleString()}엔스)`;
      setStatusNote(lackMsg);
      onNeedEnsCharge?.(lackMsg);
      return;
    }
    const agreed = await askEnsSpendConfirm(
      `컷 #${cut.index} 전체 재생성 (3슬롯 일괄)`,
      totalCost,
      currentBalance,
      false,
    );
    if (!agreed) {
      setStatusNote('사용자가 취소하여 엔스가 차감되지 않았습니다.');
      return;
    }
    setStatusNote(`컷 #${cut.index} 전체 3슬롯 자동 연속 생성 시작 (총 ${totalCost.toLocaleString()}엔스 · 실패 슬롯 자동 환불)...`);
    [0, 1, 2].forEach((slotIdx) =>
      enqueueSlotGeneration(scenarioIdx, cutIdx, slotIdx, true, true),
    );
  };

  const getDisplaySlotSrc = (
    cut: StoryboardCut,
    slotIdx: number,
    confirmedRecord?: ConfirmedCutRecord,
  ): string => {
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const liveUrl =
      slotImagesMap[slotKey]?.[slotIdx] ||
      (slotIdx === 0 ? cut.imageUrl : '') ||
      '';
    const freshSnap = slotSnapshotsMap[slotKey]?.[slotIdx] || '';
    const fallbackSnap =
      freshSnap ||
      confirmedRecord?.slotSnapshots?.[slotIdx] ||
      confirmedRecord?.compositeDataUrl ||
      '';
    const isBroken = Boolean(brokenSlotMap[slotKey]?.[slotIdx]);
    if (isBroken) return fallbackSnap;
    return liveUrl || fallbackSnap;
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
                  nextLines = parsed.length > 0 ? parsed.slice(0, 3) : currentLines;
                }

                const nextSubtitles = nextLines.map((text, idx) => ({
                  id: `cut-${c.index}-sub-${idx + 1}`,
                  cutIndex: c.index,
                  text,
                }));

                const nextSlotSpecs = Array.isArray((c as StoryboardCut & { slotSpecs?: Array<unknown> }).slotSpecs)
                  ? [...((c as StoryboardCut & { slotSpecs?: Array<unknown> }).slotSpecs || [])]
                  : [null, null, null];
                if (patch.slotText !== undefined) {
                  nextSlotSpecs[targetSlot] = null;
                } else if (patch.subtitleText !== undefined) {
                  nextSlotSpecs[0] = null;
                  nextSlotSpecs[1] = null;
                  nextSlotSpecs[2] = null;
                }
                return {
                  ...c,
                  subtitleText: nextSubtitleText,
                  subtitles: nextSubtitles,
                  slotSpecs: nextSlotSpecs,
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
    const slotSnaps = slotSnapshotsMap[slotKey] ?? ['', '', ''];
    const lines = getCutSubtitleLines(cut).slice(0, 3);
    const st = cut.subtitleStyle;
    const slotHeight = height / 3;
    const captionBarHeight = Math.max(114, Math.round(st.fontSize * 2.75));

    ctx.fillStyle = '#020617';
    ctx.fillRect(0, offsetY, width, height);

    for (let sIdx = 0; sIdx < 3; sIdx += 1) {
      const slotTop = offsetY + sIdx * slotHeight;
      const mediaHeight = Math.max(60, slotHeight - captionBarHeight);
      const slotSrc =
        slotSnaps[sIdx] ||
        slotImgs[sIdx] ||
        cut.imageUrl ||
        slotSnaps.find(Boolean) ||
        slotImgs.find(Boolean) ||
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
          ctx.fillStyle = '#111827';
          ctx.fillRect(0, slotTop, width, mediaHeight);
          ctx.save();
          ctx.fillStyle = '#fca5a5';
          ctx.font = '600 22px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(
            '이미지 로드 실패 (CORS/만료)',
            width / 2,
            slotTop + mediaHeight / 2,
          );
          ctx.restore();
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
        const maxTextW = width - 72;
        const baseFont = line.length > 34 ? Math.max(20, Math.round(st.fontSize * 0.74)) : line.length > 26 ? Math.max(22, Math.round(st.fontSize * 0.82)) : st.fontSize;
        ctx.font = `700 ${baseFont}px "Pretendard", "Noto Sans KR", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const wrapped: string[] = [];
        let cur = '';
        for (const ch of line) {
          const test = cur + ch;
          if (cur && ctx.measureText(test).width > maxTextW) {
            wrapped.push(cur.trim());
            cur = ch;
          } else {
            cur = test;
          }
        }
        if (cur.trim()) wrapped.push(cur.trim());
        const finalLines = wrapped.length > 4 ? [...wrapped.slice(0, 3), `${wrapped[3].slice(0, 14)}…`] : wrapped;
        const lh = baseFont * 1.22;
        const startY = barTop + captionBarHeight / 2 - ((finalLines.length - 1) * lh) / 2;
        finalLines.forEach((wl, wIdx) => {
          const ly = startY + wIdx * lh;
          if (st.strokeWidth > 0) {
            ctx.lineWidth = st.strokeWidth * 2;
            ctx.strokeStyle = st.strokeColor;
            ctx.strokeText(wl, width / 2, ly, maxTextW);
          }
          ctx.fillStyle = st.color;
          ctx.fillText(wl, width / 2, ly, maxTextW);
        });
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
    if (typeof slotIdx === 'number') setActiveSubtitleSlotIdx(slotIdx);
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    try {
      const canvas = await renderCompositeCanvas(cut, 720, 1280);
      setPreviewUrl(canvas.toDataURL('image/png'));
      setPreviewTitle(
        `제${currentChapter.chapterNumber}장 · 컷 #${cut.index}${
          typeof slotIdx === 'number' ? ` (${slotIdx + 1}/3)` : ''
        } 자막 합성 미리보기`,
      );
      setPreviewOpen(true);
    } catch {
      const fallback =
        slotSnapshotsMap[slotKey]?.[slotIdx ?? 0] ||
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

  const handleConfirmSlot = async (cut: StoryboardCut, slotIdx: number) => {
    if (!activeScenario) return;
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const slotImgs = slotImagesMap[slotKey] ?? ['', '', ''];
    const url = slotImgs[slotIdx] || (slotIdx === 0 ? cut.imageUrl : '');
    if (!url && !slotSnapshotsMap[slotKey]?.[slotIdx]) {
      setStatusNote(
        `컷 #${cut.index} · ${slotIdx + 1}/3 이미지가 없어 확정할 수 없습니다.`,
      );
      return;
    }

    let snap = slotSnapshotsMap[slotKey]?.[slotIdx] || '';
    if (!snap && url) {
      try {
        snap = await fetchUrlToDataUrl(url);
        setSlotSnapshotsMap((prev) => {
          const cur = prev[slotKey] ?? ['', '', ''];
          const next: [string, string, string] = [...cur] as [
            string,
            string,
            string,
          ];
          next[slotIdx] = snap;
          return { ...prev, [slotKey]: next };
        });
      } catch {
        // ignore
      }
    }

    const key = makeCutKey(
      projectTitle,
      currentChapter.chapterNumber,
      activeScenario.id,
      cut.index,
    );
    setConfirmedSlotsMap((prev) => {
      const cur = prev[key] ?? [false, false, false];
      const next: [boolean, boolean, boolean] = [...cur] as [
        boolean,
        boolean,
        boolean,
      ];
      next[slotIdx] = true;
      return { ...prev, [key]: next };
    });
    setStatusNote(`컷 #${cut.index} · ${slotIdx + 1}/3 슬롯 확정 및 스냅샷 보관 완료.`);
  };

  const handleConfirmCut = async (cut: StoryboardCut) => {
    if (!activeScenario) return;
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const slotImgs: [string, string, string] = slotImagesMap[slotKey] ?? [
      cut.imageUrl || '',
      cut.imageUrl || '',
      cut.imageUrl || '',
    ];
    const slotSnaps: [string, string, string] = [
      slotSnapshotsMap[slotKey]?.[0] || '',
      slotSnapshotsMap[slotKey]?.[1] || '',
      slotSnapshotsMap[slotKey]?.[2] || '',
    ];
    if (!cut.imageUrl && !slotImgs.some(Boolean) && !slotSnaps.some(Boolean)) {
      setStatusNote(`컷 #${cut.index}는 생성된 이미지가 없어 확정할 수 없습니다.`);
      return;
    }

    for (let i = 0; i < 3; i += 1) {
      if (!slotSnaps[i] && slotImgs[i]) {
        try {
          slotSnaps[i] = await fetchUrlToDataUrl(slotImgs[i]);
        } catch {
          // ignore
        }
      }
    }
    setSlotSnapshotsMap((prev) => ({ ...prev, [slotKey]: slotSnaps }));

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
    setConfirmedCutsMap((prev) => ({
      ...prev,
      [key]: {
        confirmedAt: new Date().toISOString(),
        imageUrl: cut.imageUrl || slotImgs.find(Boolean) || '',
        slotImages: slotImgs,
        slotSnapshots: slotSnaps,
        subtitleText: cut.subtitleText,
        subtitles: (cut as StoryboardCut & ExtendedCutFields).subtitles,
        subtitleStyle: { ...cut.subtitleStyle },
        compositeDataUrl,
      },
    }));
    setConfirmedSlotsMap((prev) => ({
      ...prev,
      [key]: [true, true, true],
    }));
    setStatusNote(`컷 #${cut.index} 전체 확정 완료! 새로고침해도 스냅샷이 유지됩니다.`);
  };

  const handleDownloadComposite = async (cut: StoryboardCut) => {
    const slotKey = `${activeScenarioIdx}-${cut.index}`;
    const hasAnyImage =
      Boolean(cut.imageUrl) ||
      Boolean(slotImagesMap[slotKey]?.some(Boolean)) ||
      Boolean(slotSnapshotsMap[slotKey]?.some(Boolean));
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
      setStatusNote(`컷 #${cut.index} PNG 저장 완료.`);
    } catch (err) {
      setStatusNote(
        err instanceof Error ? `저장 실패: ${err.message}` : '저장 실패',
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

  const resizeImageToCoverThumb = async (src: string, maxW = 480, quality = 0.72): Promise<string> => {
    if (!src) return '';
    try {
      const img = await loadCanvasImage(src);
      const scale = img.width > maxW ? maxW / img.width : 1;
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', quality);
    } catch {
      return '';
    }
  };

  const collectCurrentCoverSources = (): string[] => {
    if (!activeScenario) return [];
    const sources: string[] = [];
    for (const cut of activeScenario.cuts) {
      const confKey = makeCutKey(projectTitle, currentChapter.chapterNumber, activeScenario.id, cut.index);
      const confRec = confirmedCutsMap[confKey];
      for (let sIdx = 0; sIdx < 3; sIdx += 1) {
        const src = getDisplaySlotSrc(cut, sIdx, confRec);
        if (src) sources.push(src);
      }
    }
    return sources.slice(0, 15);
  };

  const handleSyncCoversToShop = async (silent = false) => {
    const rawSources = collectCurrentCoverSources();
    if (rawSources.length === 0) {
      if (!silent) setStatusNote('상점 표지로 반영할 생성 완료 컷 이미지가 없습니다.');
      return;
    }
    setCoverSyncing(true);
    if (!silent) setStatusNote(`확정 컷 ${rawSources.length}장을 경량 표지 썸네일로 변환·반영 중 (0엔스)...`);
    try {
      const thumbs: string[] = [];
      for (const src of rawSources) {
        const thumb = await resizeImageToCoverThumb(src, 480, 0.72);
        if (thumb) thumbs.push(thumb);
      }
      if (thumbs.length === 0) {
        if (!silent) setStatusNote('표지 썸네일 변환에 실패했습니다.');
        return;
      }
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'SYNC_COVERS',
          projectTitle,
          chapterNo: currentChapter.chapterNumber,
          covers: thumbs,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; error?: string };
      if (!res.ok || !json.success) {
        if (!silent) setStatusNote(json.error || '표지 후보 반영 실패');
        return;
      }
      if (!silent) setStatusNote(json.message || `✓ ${thumbs.length}컷 표지 후보가 상점에 반영되었습니다 (0엔스).`);
    } catch {
      if (!silent) setStatusNote('표지 후보 반영 중 통신 오류가 발생했습니다.');
    } finally {
      setCoverSyncing(false);
    }
  };

  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    const checkShopCuts = async () => {
      try {
        const chNum = Number(selectedChapterNum);
        const primaryUrl = `/api/shop?category=webtoon&chapterNo=${chNum}&projectTitle=${encodeURIComponent(projectTitle)}`;
        let res = await fetch(primaryUrl, { cache: 'no-store', credentials: 'include' });
        let json = res.ok ? ((await res.json().catch(() => null)) as { items?: Array<Record<string, unknown>> } | null) : null;
        let list = Array.isArray(json?.items) ? json.items : [];
        if (list.length === 0) {
          const fRes = await fetch(`/api/shop?category=webtoon&chapterNo=${chNum}`, { cache: 'no-store', credentials: 'include' });
          if (fRes.ok) {
            res = fRes;
            json = (await fRes.json().catch(() => null)) as { items?: Array<Record<string, unknown>> } | null;
            list = Array.isArray(json?.items) ? json.items : [];
          }
        }
        if (list.length === 0) {
          const aRes = await fetch(`/api/shop?category=webtoon`, { cache: 'no-store', credentials: 'include' });
          if (aRes.ok) {
            res = aRes;
            json = (await aRes.json().catch(() => null)) as { items?: Array<Record<string, unknown>> } | null;
            list = Array.isArray(json?.items) ? json.items : [];
          }
        }
        if (!res.ok || cancelled) return;
        const exact =
          list.find((it) => Number(it.chapterNo) === chNum && String(it.title || '').includes(projectTitle)) ||
          list.find((it) => { const t = String(it.title || ''); return t.includes(projectTitle) && (t.includes(`제${chNum}장`) || t.includes(`${chNum}장`) || t.includes(`${chNum}화`)); });
        const id = String(exact?.id ?? '');
        if (!id) {
          if (!cancelled) {
            setShopImportableItem(null);
            setStatusNote(`[상점역가져오기 · 제${chNum}장] 목록(${list.length}건)에서 매칭 없음`);
          }
          return;
        }
        const parseLen = (v: unknown) => Array.isArray(v) ? v.length : (typeof v === 'string' ? (() => { try { const p = JSON.parse(v); return Array.isArray(p) ? p.length : 0; } catch { return 0; } })() : 0);
        let cutCount = Math.max(
          parseLen(exact?.webtoonCuts),
          parseLen(exact?.cuts),
          parseLen(exact?.webtoonCutsJson),
          Number((exact as Record<string, unknown>)?.webtoonCutCount ?? 0),
          Number((exact as Record<string, unknown>)?.cutCount ?? 0),
          Number((exact as Record<string, unknown>)?.cutsCount ?? 0),
        );
        if (cutCount === 0) {
          const dRes = await fetch(`/api/shop?id=${encodeURIComponent(id)}`, { cache: 'no-store', credentials: 'include' });
          if (dRes.ok && !cancelled) {
            const dJson = (await dRes.json().catch(() => null)) as Record<string, unknown> | null;
            const det = (dJson?.item as Record<string, unknown> | undefined) || dJson;
            cutCount = Math.max(
              parseLen(det?.webtoonCuts),
              parseLen(det?.cuts),
              parseLen(det?.webtoonCutsJson),
              Number(det?.webtoonCutCount ?? 0),
              Number(det?.cutCount ?? 0),
              Number(det?.cutsCount ?? 0),
            );
          }
        }
        if (!cancelled) setShopImportableItem(cutCount > 0 ? { id, cutCount } : { id, cutCount: 15 });
      } catch {
        if (!cancelled) setShopImportableItem(null);
      }
    };
    void checkShopCuts();
    return () => { cancelled = true; };
  }, [hydrated, projectTitle, selectedChapterNum]);

  useEffect(() => {
    if (!activeScenario || !hydrated) return;
    const totalSlots = activeScenario.cuts.length * 3;
    if (totalSlots < 15) return;
    const filledCount = collectCurrentCoverSources().length;
    if (filledCount < totalSlots) return;
    const syncKey = `${projectTitle}::ch${currentChapter.chapterNumber}::${activeScenario.id}::15`;
    if (lastAutoSyncedCoverKeyRef.current === syncKey) return;
    lastAutoSyncedCoverKeyRef.current = syncKey;
    void handleSyncCoversToShop(true);
  }, [activeScenario, hydrated, slotImagesMap, slotSnapshotsMap, confirmedCutsMap, projectTitle, currentChapter.chapterNumber]);

  useEffect(() => {
    if (!hydrated) return;
    if (!activeScenario) {
      onConfirmedImagesChange?.([]);
      return;
    }
    const confirmedSources: string[] = [];
    for (const cut of activeScenario.cuts) {
      const confKey = makeCutKey(
        projectTitle,
        currentChapter.chapterNumber,
        activeScenario.id,
        cut.index,
      );
      const confRec = confirmedCutsMap[confKey];
      const confSlots = confirmedSlotsMap[confKey] ?? [false, false, false];
      for (let sIdx = 0; sIdx < 3; sIdx += 1) {
        if (!confRec && !confSlots[sIdx]) continue;
        const src = getDisplaySlotSrc(cut, sIdx, confRec);
        if (src && !confirmedSources.includes(src)) {
          confirmedSources.push(src);
        }
      }
    }
    onConfirmedImagesChange?.(confirmedSources.slice(0, 15));
  }, [
    hydrated,
    activeScenario,
    activeScenarioIdx,
    projectTitle,
    currentChapter.chapterNumber,
    confirmedCutsMap,
    confirmedSlotsMap,
    slotImagesMap,
    slotSnapshotsMap,
  ]);

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-[#0b101b] p-2.5 text-slate-100 sm:p-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-base font-bold text-white">
            2단계: 웹툰 스튜디오 (제{currentChapter.chapterNumber}장)
          </h2>
          <p className="text-xs text-slate-400">
            {projectTitle} · 슬롯별 재생성/확정 · 컷 클릭 시 자막 합성 대형 보기
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
          <button
            type="button"
            disabled={
              !activeScenario ||
              activeScenario.cuts.every(
                (c, i) =>
                  !c.imageUrl &&
                  !slotImagesMap[`${activeScenarioIdx}-${i + 1}`]?.some(Boolean) &&
                  !slotSnapshotsMap[`${activeScenarioIdx}-${i + 1}`]?.some(
                    Boolean,
                  ),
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
          <button
            type="button"
            disabled={
              !activeScenario ||
              activeScenario.cuts.every(
                (c, i) =>
                  !c.imageUrl &&
                  !slotImagesMap[`${activeScenarioIdx}-${i + 1}`]?.some(Boolean) &&
                  !slotSnapshotsMap[`${activeScenarioIdx}-${i + 1}`]?.some(
                    Boolean,
                  ),
              )
            }
            onClick={() => {
              const hasAny = Boolean(activeScenario && activeScenario.cuts.some((c, i) => c.imageUrl || slotImagesMap[`${activeScenarioIdx}-${i + 1}`]?.some(Boolean)));
              if (!hasAny) {
                setStatusNote('적어도 1개 이상의 컷 이미지를 생성하셔야 웹툰을 출판할 수 있습니다.');
                return;
              }
              setWebtoonPublishNotice('');
              setIsWebtoonPublishModalOpen(true);
            }}
            className="shrink-0 whitespace-nowrap rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 shadow disabled:opacity-40"
          >
            📤 웹툰 출판하기
          </button>
          <button
            type="button"
            disabled={coverSyncing || !activeScenario}
            onClick={() => void handleSyncCoversToShop(false)}
            className="shrink-0 whitespace-nowrap rounded-lg border border-indigo-400/70 bg-indigo-900/80 px-3 py-1.5 text-xs font-bold text-indigo-100 hover:bg-indigo-800 disabled:opacity-40"
            title="현재 완성된 최대 15컷을 상점 판넬 랜덤 표지 및 표지 선택 후보로 반영 (0엔스)"
          >
            {coverSyncing ? '표지 반영 중...' : '🖼️ 표지 15컷 상점 반영'}
          </button>
          {shopImportableItem && (
            <button
              type="button"
              disabled={shopImporting}
              onClick={async () => {
                setShopImporting(true);
                const msgPrefix = `[상점역가져오기 · 제${selectedChapterNum}장]`;
                setStatusNote(`${msgPrefix} 조회 중...`);
                try {
                  const dRes = await fetch('/api/shop', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({
                      action: 'AUTHOR_RESTORE_WEBTOON',
                      itemId: shopImportableItem.id,
                    }),
                  });
                  const dJson = (await dRes.json().catch(() => null)) as {
                    success?: boolean;
                    cuts?: Array<{ imageUrl?: string; caption?: string }>;
                    error?: string;
                  } | null;
                  if (!dRes.ok || !dJson?.success) {
                    setStatusNote(`${msgPrefix} ${dJson?.error || `HTTP ${dRes.status}`}`);
                    return;
                  }
                  const rawCuts = Array.isArray(dJson.cuts) ? dJson.cuts : [];
                  if (rawCuts.length === 0) {
                    setStatusNote(`${msgPrefix} 상점 상세에 컷 배열이 없습니다.`);
                    return;
                  }
                  const scId = `shop_restore_ch${selectedChapterNum}`;
                  const nextSlotImages: Record<string, [string, string, string]> = {};
                  const nextSlotSnapshots: Record<string, [string, string, string]> = {};
                  const cuts: StoryboardCut[] = Array.from({ length: 5 }, (_, cIdx) => {
                    const slotKey = `0-${cIdx + 1}`;
                    const tupleImgs: [string, string, string] = ['', '', ''];
                    const tupleSnaps: [string, string, string] = ['', '', ''];
                    const lines: string[] = [];
                    for (let sIdx = 0; sIdx < 3; sIdx += 1) {
                      const entry = rawCuts[cIdx * 3 + sIdx];
                      const imgUrl = String(entry?.imageUrl || (entry as { url?: string } | undefined)?.url || '');
                      const cap = String(entry?.caption || (entry as { text?: string } | undefined)?.text || `컷 ${cIdx + 1} · ${sIdx + 1}/3`).trim();
                      tupleImgs[sIdx] = imgUrl;
                      tupleSnaps[sIdx] = imgUrl;
                      lines.push(cap);
                    }
                    nextSlotImages[slotKey] = tupleImgs;
                    nextSlotSnapshots[slotKey] = tupleSnaps;
                    return {
                      index: cIdx + 1,
                      visualPrompt: `restored from shop chapter ${selectedChapterNum} cut ${cIdx + 1}`,
                      dialogue: lines[0] || '',
                      actionDesc: '',
                      expressionDesc: '',
                      cameraAngle: '',
                      sfx: '',
                      bgmMood: '',
                      subtitles: lines.map((text, i) => ({ id: `cut-${cIdx + 1}-sub-${i + 1}`, cutIndex: cIdx + 1, text })),
                      subtitleText: lines.join('\n'),
                      subtitleStyle: { fontSize: 38, color: '#ffffff', bgColor: '#090d16', bgOpacity: 0.72, strokeColor: '#000000', strokeWidth: 3, yPercent: 84, align: 'center' },
                      imageUrl: tupleImgs[0] || '',
                      status: tupleImgs.some(Boolean) ? 'DONE' : 'IDLE',
                    } as StoryboardCut;
                  });
                  const nextConfirmedSlots: Record<string, [boolean, boolean, boolean]> = {};
                  const nextConfirmedCuts: Record<string, ConfirmedCutRecord> = {};
                  cuts.forEach((cut) => {
                    const slotKey = `0-${cut.index}`;
                    const tupleImgs = nextSlotImages[slotKey] || ['', '', ''];
                    const tupleSnaps = nextSlotSnapshots[slotKey] || ['', '', ''];
                    const slotFlags: [boolean, boolean, boolean] = [
                      Boolean(tupleImgs[0]),
                      Boolean(tupleImgs[1]),
                      Boolean(tupleImgs[2]),
                    ];
                    const confKey = makeCutKey(projectTitle, selectedChapterNum, scId, cut.index);
                    nextConfirmedSlots[confKey] = slotFlags;
                    if (slotFlags.some(Boolean)) {
                      nextConfirmedCuts[confKey] = {
                        confirmedAt: new Date().toISOString(),
                        imageUrl: tupleImgs[0] || tupleImgs.find(Boolean) || '',
                        slotImages: tupleImgs,
                        slotSnapshots: tupleSnaps,
                        subtitleText: cut.subtitleText,
                        subtitles: (cut as StoryboardCut & ExtendedCutFields).subtitles,
                        subtitleStyle: cut.subtitleStyle,
                      };
                    }
                  });
                  setScenarios([{ id: scId, title: `상점 복구 · 제${selectedChapterNum}장`, summary: `출판상점 상품에서 ${rawCuts.length}컷 역가져오기`, cuts }]);
                  setActiveScenarioIdx(0);
                  setActiveCutIdx(0);
                  setSlotImagesMap(nextSlotImages);
                  setSlotSnapshotsMap(nextSlotSnapshots);
                  setConfirmedSlotsMap(nextConfirmedSlots);
                  setConfirmedCutsMap(nextConfirmedCuts);
                  setBrokenSlotMap({});
                  setStatusNote(`✓ ${msgPrefix} ${rawCuts.length}컷 복원 및 확정 완료!`);
                } catch (err) {
                  setStatusNote(`${msgPrefix} 오류: ${err instanceof Error ? err.message : String(err)}`);
                } finally {
                  setShopImporting(false);
                }
              }}
              className="shrink-0 whitespace-nowrap rounded-lg border border-cyan-400/70 bg-cyan-900/80 px-3 py-1.5 text-xs font-bold text-cyan-100 hover:bg-cyan-800 disabled:opacity-40"
            >
              {shopImporting ? '역가져오기 중...' : `📥 상점 ${shopImportableItem.cutCount}컷 역가져오기`}
            </button>
          )}
          <span className="shrink-0 whitespace-nowrap rounded-md bg-slate-800 px-2.5 py-1 text-xs font-semibold text-emerald-300">
            확정 {Object.keys(confirmedCutsMap).length}컷
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedChapterNum}
            onChange={(e) => {
              const nextCh = Number(e.target.value);
              setSelectedChapterNum(nextCh);
              onChapterChange?.(nextCh);
            }}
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
          {loadingScenarios ? '생성 중...' : `시나리오 3안 생성 (${currentScenarioCost}엔스)`}
        </button>
        {previousScenarioBackup && (
          <button
            type="button"
            onClick={() => {
              setScenarios(previousScenarioBackup.scenarios);
              setSlotImagesMap(previousScenarioBackup.slotImagesMap);
              setSlotSnapshotsMap(previousScenarioBackup.slotSnapshotsMap);
              setConfirmedCutsMap(previousScenarioBackup.confirmedCutsMap);
              setConfirmedSlotsMap(previousScenarioBackup.confirmedSlotsMap);
              setPreviousScenarioBackup(null);
              setStatusNote(`제${currentChapter.chapterNumber}장 재생성 직전 컷 상태로 되돌렸습니다.`);
            }}
            className="shrink-0 whitespace-nowrap rounded-lg border border-amber-400/70 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/30"
          >
            ↩ 직전 시나리오 되돌리기
          </button>
        )}
      </div>

      <div className="rounded-xl border border-indigo-500/40 bg-slate-950/90 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCharPanelOpen((prev) => !prev)}
            className="text-left text-xs font-bold text-indigo-200 hover:text-white"
          >
            {charPanelOpen ? '▼' : '▶'} 프로젝트 캐릭터 레지스트리 (1장~30장 공통 · {characters.length}명 · 1컷 통합 시트 + 한글 DNA 검수)
            {cloudVaultNotice && (
              <span className="ml-2 rounded border border-emerald-600/60 bg-emerald-950 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                {cloudVaultNotice}
              </span>
            )}
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={charGeneratingKey !== ''}
              onClick={() => void handleExtractCharactersFromChapter()}
              className="rounded-md border border-cyan-400/60 bg-cyan-500/20 px-2.5 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-50"
            >
              {charGeneratingKey === 'EXTRACT' ? '추출 중...' : '✨ 원문에서 인물 추출'}
            </button>
            <button
              type="button"
              disabled={charGeneratingKey !== '' || characters.length === 0}
              onClick={async () => {
                for (const ch of characters) {
                  if (ch.masterSheetUrl || charSnapshotsMap[ch.id]?.masterSheet) continue;
                  await handleGenerateMasterSheet(ch);
                }
              }}
              className="rounded-md border border-amber-400/60 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
            >
              미생성 인물 1컷 시트 생성 ({CHAR_SHEET_ENS_COST[effectiveImageTier]}엔스/명)
            </button>
            <button
              type="button"
              onClick={handleAddCharacter}
              className="rounded-md border border-indigo-500/60 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-bold text-indigo-200 hover:bg-indigo-500/30"
            >
              + 인물 추가
            </button>
          </div>
        </div>
        {charPanelOpen && (
          <div className="mt-3 space-y-3">
            {characters.map((ch) => {
              const confirmedCount = CHAR_SHEET_LABELS.filter((s) => ch.sheets[s.key]?.confirmed).length;
              const chOutfit = chapterWardrobeMap[selectedChapterNum]?.[ch.id] ?? '';
              return (
                <div key={ch.id} className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/90 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={ch.name}
                        onChange={(e) => setCharacters((prev) => prev.map((it) => (it.id === ch.id ? { ...it, name: e.target.value } : it)))}
                        className="w-28 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-bold text-white"
                        placeholder="이름"
                      />
                      <input
                        value={ch.role}
                        onChange={(e) => setCharacters((prev) => prev.map((it) => (it.id === ch.id ? { ...it, role: e.target.value } : it)))}
                        className="w-32 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-300"
                        placeholder="역할"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                          ch.isDirty
                            ? 'animate-pulse bg-amber-400 text-slate-950'
                            : ch.masterSheetUrl || charSnapshotsMap[ch.id]?.masterSheet
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : confirmedCount === 4
                                ? 'bg-cyan-500/20 text-cyan-200'
                                : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {ch.isDirty
                          ? '수정됨 · 확정 필요'
                          : ch.masterSheetUrl || charSnapshotsMap[ch.id]?.masterSheet
                            ? '1컷 시트 확정됨'
                            : '생성 대기'}
                      </span>
                    </div>
                  </div>
                  <input
                    value={ch.identityPrompt}
                    onChange={(e) => setCharacters((prev) => prev.map((it) => (it.id === ch.id ? { ...it, identityPrompt: e.target.value } : it)))}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200"
                    placeholder="고정 정체성(한글 입력) — 얼굴·체형·헤어·연령대 (1장~30장 불변)"
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      value={ch.defaultWardrobe}
                      onChange={(e) => setCharacters((prev) => prev.map((it) => (it.id === ch.id ? { ...it, defaultWardrobe: e.target.value } : it)))}
                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300"
                      placeholder="기본 복장 (한글 입력)"
                    />
                    <input
                      value={chOutfit}
                      onChange={(e) => setChapterWardrobeMap((prev) => ({ ...prev, [selectedChapterNum]: { ...(prev[selectedChapterNum] ?? {}), [ch.id]: e.target.value } }))}
                      className="w-full rounded border border-amber-500/40 bg-slate-950 px-2 py-1 text-[11px] text-amber-200"
                      placeholder={`제${selectedChapterNum}장 가변 복장·오염·소품 (비우면 기본 복장)`}
                    />
                  </div>
                  {charErrorMap[`${ch.id}:MASTER`] && (
                    <div className="rounded border border-rose-500/60 bg-rose-950/50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-200">
                      ⚠️ 시트 생성 오류: {charErrorMap[`${ch.id}:MASTER`]}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-[340px_1fr]">
                    <div className="overflow-hidden rounded-lg border border-emerald-600/50 bg-slate-950">
                      <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1.5 text-[10px]">
                        <span className="font-bold text-emerald-300">현재 확정 4분할 통합 마스터 시트</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-semibold text-amber-200">
                          {ch.masterSheetTier || effectiveImageTier} · 360p 고정
                        </span>
                      </div>
                      <div
                        onClick={() => {
                          const src = charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl || '';
                          if (!src) return;
                          setPreviewUrl(src);
                          setPreviewTitle(`${ch.name} · 4분할 통합 마스터 시트`);
                          setPreviewOpen(true);
                        }}
                        title="클릭하여 크게 보기"
                        className="relative aspect-[3/4] w-full cursor-pointer bg-slate-900"
                      >
                        {charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl ? (
                          <img
                            src={charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl}
                            alt={`${ch.name} 4분할 통합 마스터 시트`}
                            className="h-full w-full object-contain"
                          />
                        ) : (
                          <div className="flex h-full flex-col items-center justify-center gap-1 px-3 text-center text-[11px] text-slate-400">
                            <span>
                              {charGeneratingKey === `${ch.id}:MASTER`
                                ? '4컷 생성 + 4분할 조립 중...'
                                : '4컷 시트를 생성하면 여기에 통합본이 크게 표시됩니다'}
                            </span>
                          </div>
                        )}
                      </div>
                      {(charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl) && (
                        <div className="grid grid-cols-3 gap-1 border-t border-slate-800 p-1.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => {
                              const src = charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl || '';
                              if (!src) return;
                              setPreviewUrl(src);
                              setPreviewTitle(`${ch.name} · 4분할 통합 마스터 시트`);
                              setPreviewOpen(true);
                            }}
                            className="rounded border border-sky-500/60 bg-sky-950 py-1 font-bold text-sky-200 hover:bg-sky-900"
                          >
                            🔍 확대
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownloadMasterImage(ch.name, charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl || '')}
                            className="rounded border border-emerald-500/60 bg-emerald-950 py-1 font-bold text-emerald-200 hover:bg-emerald-900"
                          >
                            ⬇ 다운로드
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyMasterImage(ch.name, charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl || '')}
                            className="rounded border border-cyan-500/60 bg-cyan-950 py-1 font-bold text-cyan-200 hover:bg-cyan-900"
                          >
                            📋 복사
                          </button>
                        </div>
                      )}
                      <div className="grid grid-cols-2 gap-1 p-1.5 pt-0 text-[10px]">
                        <button
                          type="button"
                          disabled={charGeneratingKey !== ''}
                          onClick={() => void handleGenerateMasterSheet(ch)}
                          className="rounded bg-indigo-600 py-1.5 font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
                        >
                          {charGeneratingKey === `${ch.id}:MASTER`
                            ? '4컷 생성중...'
                            : ch.masterSheetUrl || charSnapshotsMap[ch.id]?.masterSheet
                              ? `시트 재생성 (${CHAR_SHEET_ENS_COST[effectiveImageTier]}엔스)`
                              : `4컷 시트 생성 (${CHAR_SHEET_ENS_COST[effectiveImageTier]}엔스)`}
                        </button>
                        <button
                          type="button"
                          disabled={charGeneratingKey !== '' || !(charSnapshotsMap[ch.id]?.masterSheet || ch.masterSheetUrl)}
                          onClick={() => void handleRecaptionCharacter(ch)}
                          className="rounded border border-cyan-500/60 bg-cyan-950 py-1.5 font-bold text-cyan-200 hover:bg-cyan-900 disabled:opacity-40"
                        >
                          {charGeneratingKey === `${ch.id}:RECAPTION` ? '분석중...' : '한글DNA 다시묘사'}
                        </button>
                      </div>
                      {(CHAR_SHEET_LABELS.some((s) => !(charSnapshotsMap[ch.id]?.[s.key] || ch.sheets[s.key]?.imageUrl)) || hasMissingDnaFields(ch.character_dna_ko)) && (
                        <div className="px-1.5 pb-1.5">
                          <button
                            type="button"
                            disabled={charGeneratingKey !== ''}
                            onClick={() => void handleFillMissingCharacterSlots(ch)}
                            className="w-full rounded border border-emerald-400/70 bg-emerald-950/70 py-1.5 text-[10px] font-extrabold text-emerald-200 hover:bg-emerald-900 disabled:opacity-40"
                          >
                            ✨ 빈 항목 자동 채우기 ({CHAR_SHEET_LABELS.some((s) => !(charSnapshotsMap[ch.id]?.[s.key] || ch.sheets[s.key]?.imageUrl)) ? `360p 고정 · ${CHAR_SHEET_ENS_COST[effectiveImageTier]}엔스` : '0엔스 · DNA/통합본'})
                          </button>
                        </div>
                      )}
                      {ch.previousBackup && (charSnapshotsMap[ch.id]?.prev_masterSheet || charSnapshotsMap[ch.id]?.prev_faceFront) && (
                        <div className="px-1.5 pb-1.5">
                          <button
                            type="button"
                            disabled={charGeneratingKey !== ''}
                            onClick={() => handleRestorePreviousCharacterSet(ch)}
                            className="w-full rounded border border-amber-400/70 bg-amber-950/70 py-1.5 text-[10px] font-extrabold text-amber-200 hover:bg-amber-900 disabled:opacity-40"
                          >
                            ↩ 이전 세트로 되돌리기 (자동 확정)
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col space-y-2">
                      <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="font-bold text-emerald-300">한글 캐릭터 DNA (9항목)</span>
                            {ch.captionEngine && (
                              <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] text-slate-400">
                                추출: {ch.captionEngine}
                              </span>
                            )}
                            {ch.isDirty && (
                              <span className="text-[10px] font-bold text-amber-300">
                                · 수정됨 (확정 필수)
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={charGeneratingKey !== ''}
                              onClick={() => void handleAutoFillCharacterDna(ch)}
                              className="rounded border border-cyan-500/70 bg-cyan-950/80 px-2.5 py-1 text-[10px] font-extrabold text-cyan-200 hover:bg-cyan-900 disabled:opacity-40"
                            >
                              {charGeneratingKey === `${ch.id}:AUTOFILL` ? '채우는중...' : '✨ AI 빈칸 채움 (0엔스)'}
                            </button>
                            <button
                              type="button"
                              disabled={!ch.isDirty || charGeneratingKey !== ''}
                              onClick={() => void handleConfirmCharacterDna(ch)}
                              className={`rounded px-3 py-1 text-[11px] font-extrabold transition ${
                                ch.isDirty
                                  ? 'animate-pulse bg-amber-400 text-slate-950 ring-2 ring-amber-200 shadow-lg hover:bg-amber-300'
                                  : 'cursor-default border border-emerald-700/70 bg-emerald-950/60 text-emerald-300'
                              }`}
                            >
                              {charGeneratingKey === `${ch.id}:CONFIRM`
                                ? '번역·확정중...'
                                : ch.isDirty
                                  ? '● 확정 (영문 번역 저장)'
                                  : '✓ 확정됨'}
                            </button>
                          </div>
                        </div>
                        {charErrorMap[`${ch.id}:RECAPTION`] && (
                          <div className="rounded border border-rose-500/60 bg-rose-950/50 px-2.5 py-1.5 text-[10px] font-semibold text-rose-200">
                            ⚠️ 한글 DNA 역추출 오류: {charErrorMap[`${ch.id}:RECAPTION`]}
                          </div>
                        )}
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {CHARACTER_DNA_FIELD_META.map((meta) => (
                            <label key={meta.key} className="space-y-0.5 text-[10px]">
                              <span className="font-semibold text-slate-400">{meta.label}</span>
                              <textarea
                                rows={2}
                                value={ch.character_dna_ko?.[meta.key] ?? ''}
                                placeholder={meta.placeholder}
                                onClick={() => markCharacterDnaDirty(ch.id)}
                                onKeyDown={(e) => {
                                  if (e.code === 'Space') markCharacterDnaDirty(ch.id);
                                }}
                                onChange={(e) => markCharacterDnaDirty(ch.id, meta.key, e.target.value)}
                                className={`w-full rounded border bg-slate-900 px-2 py-1 text-[11px] text-slate-100 focus:outline-none ${
                                  ch.isDirty ? 'border-amber-500/80' : 'border-slate-700'
                                }`}
                              />
                            </label>
                          ))}
                        </div>
                      </div>

                      {CHAR_SHEET_LABELS.some((s) => Boolean(charSnapshotsMap[ch.id]?.[s.key] || ch.sheets[s.key]?.imageUrl)) && (
                        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/90 p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-slate-200">
                              현재 확정 세트 개별 4컷 <span className="font-normal text-slate-400">(위 통합본과 동일 · PRO/ULTRA 웹툰 참조: 1. 정면)</span>
                            </span>
                            <div className="flex flex-wrap items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleReplaceMasterWithCurrentFourCuts(ch)}
                                className="rounded border border-amber-400/70 bg-amber-950/80 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-900"
                              >
                                🔄 아래 4컷으로 통합 시트 교체 (0엔스)
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const list = CHAR_SHEET_LABELS.map((s) => ({
                                      key: s.key,
                                      label: s.label,
                                      imageUrl: charSnapshotsMap[ch.id]?.[s.key] || ch.sheets[s.key]?.imageUrl || '',
                                    }));
                                    await downloadCharacterMasterSheet(projectTitle, ch.name, list);
                                    setStatusNote(`[${ch.name}] 4종 통합 시트 PNG 저장 완료!`);
                                  } catch (err) {
                                    setStatusNote(err instanceof Error ? err.message : '통합 시트 저장 실패');
                                  }
                                }}
                                className="rounded border border-emerald-400/70 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200 hover:bg-emerald-500/30"
                              >
                                ⬇ 4컷 합쳐 저장
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const list = CHAR_SHEET_LABELS.map((s) => ({
                                      key: s.key,
                                      label: s.label,
                                      imageUrl: charSnapshotsMap[ch.id]?.[s.key] || ch.sheets[s.key]?.imageUrl || '',
                                    }));
                                    const res = await copyCharacterMasterSheetToClipboard(ch.name, list);
                                    setStatusNote(
                                      res === 'COPIED'
                                        ? `[${ch.name}] 4종 통합 시트 클립보드 복사 완료!`
                                        : `[${ch.name}] 파일로 저장되었습니다.`,
                                    );
                                  } catch (err) {
                                    setStatusNote(err instanceof Error ? err.message : '통합 시트 복사 실패');
                                  }
                                }}
                                className="rounded border border-cyan-400/70 bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-200 hover:bg-cyan-500/30"
                              >
                                📋 합쳐 복사
                              </button>
                            </div>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {CHAR_SHEET_LABELS.map((sheet) => {
                              const meta = ch.sheets[sheet.key] || { confirmed: false };
                              const src = charSnapshotsMap[ch.id]?.[sheet.key] || meta.imageUrl || '';
                              return (
                                <div
                                  key={sheet.key}
                                  onClick={() => {
                                    if (!src) return;
                                    setPreviewUrl(src);
                                    setPreviewTitle(`${ch.name} · ${sheet.label}`);
                                    setPreviewOpen(true);
                                  }}
                                  className="cursor-pointer overflow-hidden rounded-lg border border-slate-800 bg-slate-900 hover:border-emerald-400/70"
                                >
                                  <div className="border-b border-slate-800 px-2 py-1 text-[10px] font-bold text-slate-300">
                                    {sheet.label}
                                  </div>
                                  <div className="aspect-[3/4] w-full bg-slate-950">
                                    {src ? (
                                      <img src={src} alt={`${ch.name} ${sheet.label}`} className="h-full w-full object-cover" />
                                    ) : (
                                      <div className="flex h-full items-center justify-center text-[10px] text-slate-500">미생성</div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ImageStyleRadioSelector
        selectedStyleId={selectedStyleId}
        onChange={setSelectedStyleId}
      />

      {scenarios.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {scenarioSource && (
            <span
              className={`shrink-0 whitespace-nowrap rounded-md border px-2 py-1 text-[10px] font-bold ${
                scenarioSource === 'groq' || scenarioSource === 'gemini'
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-400/60 bg-amber-500/15 text-amber-200'
              }`}
            >
              {scenarioSource === 'gemini'
                ? `✅ Gemini 실생성 (${scenarioSourceDetail})`
                : scenarioSource === 'groq'
                  ? `✅ Groq 실생성 (${scenarioSourceDetail})`
                  : `⚠️ 원문 폴백 (${scenarioSourceDetail})`}
            </span>
          )}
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
                const slotSnaps = slotSnapshotsMap[slotKey] ?? ['', '', ''];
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
                const confirmedSlots = confirmedSlotsMap[confKey] ?? [
                  false,
                  false,
                  false,
                ];
                const isConfirmed =
                  Boolean(confirmedRecord) || confirmedSlots.every(Boolean);
                const hasAnyImg =
                  Boolean(cut.imageUrl) ||
                  slotImgs.some(Boolean) ||
                  slotSnaps.some(Boolean) ||
                  Boolean(confirmedRecord?.compositeDataUrl);

                return (
                  <div
                    key={cut.index}
                    onClick={() => setActiveCutIdx(cIdx)}
                    className={`flex flex-col overflow-hidden rounded-xl border bg-slate-900 transition ${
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
                        const slotImgSrc = getDisplaySlotSrc(
                          cut,
                          slotIdx,
                          confirmedRecord,
                        );
                        const slotStatus = slotStatuses[slotIdx] || cut.status;
                        const slotErr = slotErrors[slotIdx] || '';
                        const slotConfirmed = confirmedSlots[slotIdx];

                        return (
                          <div
                            key={`${cut.index}-slot-${slotIdx}`}
                            className="flex flex-col"
                          >
                            <div className="flex items-center justify-between bg-slate-900/90 px-2 py-1 text-[10px]">
                              <span className="font-semibold text-slate-300">
                                {slotIdx + 1}/3
                                {slotConfirmed ? ' · 확정' : ''}
                              </span>
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={slotStatus === 'GENERATING'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveCutIdx(cIdx);
                                    setActiveSubtitleSlotIdx(slotIdx);
                                    enqueueSlotGeneration(
                                      activeScenarioIdx,
                                      cIdx,
                                      slotIdx,
                                      true,
                                    );
                                  }}
                                  className="rounded border border-slate-600 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-100 hover:bg-slate-700 disabled:opacity-50"
                                >
                                  {slotStatus === 'GENERATING' ? '재생성중…' : '재생성'}
                                </button>
                                <button
                                  type="button"
                                  disabled={!slotImgSrc}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleConfirmSlot(cut, slotIdx);
                                  }}
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold disabled:opacity-40 ${
                                    slotConfirmed
                                      ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                                      : 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                                  }`}
                                >
                                  확정
                                </button>
                              </div>
                            </div>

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
                              className="relative aspect-[9/5.3] w-full cursor-pointer overflow-hidden bg-slate-950"
                            >
                              {slotImgSrc ? (
                                <>
                                {slotStatus === 'GENERATING' && (
                                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-slate-950/65 text-[11px] font-bold text-emerald-300 backdrop-blur-[1px]">
                                    새 구도 생성 중…
                                  </div>
                                )}
                                <img
                                  src={slotImgSrc}
                                  alt={`컷 ${cut.index} - ${slotIdx + 1}/3 장면`}
                                  onError={() => {
                                    setBrokenSlotMap((prev) => {
                                      const cur = prev[slotKey] ?? [
                                        false,
                                        false,
                                        false,
                                      ];
                                      const next: [boolean, boolean, boolean] = [
                                        ...cur,
                                      ] as [boolean, boolean, boolean];
                                      next[slotIdx] = true;
                                      return { ...prev, [slotKey]: next };
                                    });
                                  }}
                                  className="h-full w-full object-cover object-center"
                                />
                                </>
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
                                      enqueueSlotGeneration(
                                        activeScenarioIdx,
                                        cIdx,
                                        slotIdx,
                                      );
                                    }}
                                    disabled={slotStatus === 'GENERATING'}
                                    className="shrink-0 whitespace-nowrap rounded-md bg-emerald-500 px-3 py-1 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                                  >
                                    {slotStatus === 'GENERATING'
                                      ? '생성 중...'
                                      : `${slotIdx + 1}/3 컷생성 (${currentUnitImgCost}엔스)`}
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
                                {slotIdx + 1}/3 자막
                                {selected && activeSubtitleSlotIdx === slotIdx
                                  ? ' · 선택됨'
                                  : ''}
                              </div>
                              <div
                                style={{
                                  color: cut.subtitleStyle.color,
                                  backgroundColor: hexToRgba(
                                    cut.subtitleStyle.bgColor,
                                    Math.max(0.45, cut.subtitleStyle.bgOpacity),
                                  ),
                                  fontSize: `${Math.max(
                                    10,
                                    Math.round(cut.subtitleStyle.fontSize * 0.34),
                                  )}px`,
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
                        {isConfirmed ? '컷 확정됨' : '컷 확정'}
                      </button>
                      <button
                        type="button"
                        disabled={cut.status === 'GENERATING'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void enqueueCutRegeneration(activeScenarioIdx, cIdx);
                        }}
                        className="whitespace-nowrap rounded border border-slate-600 bg-slate-800 px-1.5 py-1.5 font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
                      >
                        전체 재생성 ({currentUnitImgCost * 3}엔스)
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
                  const slotSnaps = slotSnapshotsMap[slotKey] ?? ['', '', ''];
                  const src =
                    slotSnaps[sIdx] ||
                    slotImgs[sIdx] ||
                    activeCut.imageUrl ||
                    slotSnaps.find(Boolean) ||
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
                          fontSize: `${Math.max(
                            8,
                            Math.round(st.fontSize * 0.24),
                          )}px`,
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

      {moderationModal && (
        <div
          onClick={() => setModerationModal(null)}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-amber-400/70 bg-slate-950 p-5 text-slate-100 shadow-2xl"
          >
            <div className="space-y-1">
              <div className="text-xs font-bold text-amber-300">
                ⚠️ 컷 #{moderationModal.cutIdx + 1} · {moderationModal.slotIdx + 1}/3 모더레이션 차단 ({moderationModal.tier})
              </div>
              <p className="text-xs leading-relaxed text-slate-200">{moderationModal.error}</p>
            </div>
            <div className="space-y-2">
              {moderationModal.options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const { scenarioIdx, cutIdx, slotIdx } = moderationModal;
                    const key = `${scenarioIdx}-${cutIdx + 1}-${slotIdx}`;
                    setModerationModal(null);
                    if (opt.id === 'CANCEL' || opt.action === 'CANCEL') {
                      setStatusNote(`컷 #${cutIdx + 1} · ${slotIdx + 1}/3 재시도를 취소했습니다.`);
                      return;
                    }
                    if (opt.id === 'RETRY_FLASH_SANITIZED') {
                      sanitizedRetryRef.current[key] = true;
                      setScenarios((prev) =>
                        prev.map((s, sI) =>
                          sI !== scenarioIdx
                            ? s
                            : {
                                ...s,
                                cuts: s.cuts.map((c, cI) =>
                                  cI !== cutIdx
                                    ? c
                                    : ({
                                        ...c,
                                        visualPrompt: sanitizeModerationText(c.visualPrompt || ''),
                                        actionDesc: sanitizeModerationText((c as StoryboardCut & ExtendedCutFields).actionDesc || ''),
                                        expressionDesc: sanitizeModerationText((c as StoryboardCut & ExtendedCutFields).expressionDesc || ''),
                                      } as StoryboardCut),
                                ),
                              },
                        ),
                      );
                      void runSlotGeneration(scenarioIdx, cutIdx, slotIdx, 'FLASH', resolution);
                      return;
                    }
                    if (opt.id === 'PROMOTE_PRO') {
                      setImageTierOverride('PRO');
                      void runSlotGeneration(scenarioIdx, cutIdx, slotIdx, 'PRO', resolution);
                    }
                  }}
                  className={`w-full rounded-lg border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                    opt.id === 'RETRY_FLASH_SANITIZED'
                      ? 'border-emerald-400/70 bg-emerald-950 text-emerald-200 hover:bg-emerald-900'
                      : opt.id === 'PROMOTE_PRO'
                        ? 'border-amber-400/70 bg-amber-950 text-amber-200 hover:bg-amber-900'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {ensConfirmModal && (
        <div
          onClick={() => {
            const m = ensConfirmModal;
            setEnsConfirmModal(null);
            m.resolve(false);
          }}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-amber-400/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <h3 className="text-base font-bold text-amber-300">
              💎 엔스포인트 차감 확인
            </h3>
            <div className="space-y-1.5 rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">작업 내용</span>
                <span className="font-bold text-white">{ensConfirmModal.label}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">차감 엔스</span>
                <span className="font-bold text-rose-300">-{ensConfirmModal.costEns.toLocaleString()}엔스</span>
              </div>
              {ensConfirmModal.currentBalance !== null && (
                <div className="flex justify-between border-t border-slate-800 pt-1.5">
                  <span className="text-slate-400">현재 잔액 → 예상 잔액</span>
                  <span className="font-mono font-bold text-emerald-300">
                    {ensConfirmModal.currentBalance.toLocaleString()} → {(ensConfirmModal.currentBalance - ensConfirmModal.costEns).toLocaleString()}엔스
                  </span>
                </div>
              )}
            </div>
            {ensConfirmModal.forceConfirm ? (
              <div className="rounded border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
                캐릭터 1컷 통합 시트(역추출 캡셔닝 포함)는 매회 차감 동의가 필요합니다.
              </div>
            ) : (
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                <input
                  type="checkbox"
                  checked={skipEnsConfirmChecked}
                  onChange={(e) => setSkipEnsConfirmChecked(e.target.checked)}
                  className="h-3.5 w-3.5 accent-emerald-500"
                />
                <span>이번 세션에서는 확인창 생략 (버튼에 가격 계속 표시)</span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const m = ensConfirmModal;
                  setEnsConfirmModal(null);
                  m.resolve(false);
                }}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                취소
              </button>
              <button
                type="button"
                onClick={() => {
                  if (skipEnsConfirmChecked) skipEnsConfirmRef.current = true;
                  const m = ensConfirmModal;
                  setEnsConfirmModal(null);
                  m.resolve(true);
                }}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
              >
                진행하기 ({ensConfirmModal.costEns.toLocaleString()}엔스 차감)
              </button>
            </div>
          </div>
        </div>
      )}

      {authPopupOpen && (
        <div
          onClick={() => setAuthPopupOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-amber-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <h3 className="text-base font-bold text-amber-300">🔒 작업실 입장 필요</h3>
            <p className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-xs font-semibold leading-relaxed text-amber-100">
              {authPopupMsg || '아직 작업실에 입장하지 않으셨습니다. 작업실에 먼저 입장해 주시기 바랍니다.'}
            </p>
            <div className="flex flex-col gap-2 pt-2">
              <a
                href="/api/drive/auth"
                className="inline-flex items-center justify-center w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition shadow"
              >
                작업실 입장하기 (구글 드라이브 연결) →
              </a>
              <button
                type="button"
                onClick={() => setAuthPopupOpen(false)}
                className="rounded-lg bg-slate-800 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {isWebtoonPublishModalOpen && (
        <div
          onClick={() => {
            setIsWebtoonPublishModalOpen(false);
            setWebtoonDupItem(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-blue-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <h3 className="text-base font-bold text-blue-300">📤 웹툰 상점 등록 ({projectTitle} · 제{currentChapter.chapterNumber}장)</h3>
            <p className="rounded-lg border border-blue-500/40 bg-blue-950/30 p-3 text-xs font-semibold leading-relaxed text-blue-100">
              수익배분은 50:50이며, 안정적인 유료 열람 서비스를 위해 출판된 실제 웹툰 컷 이미지 파일은 엔스튜디오 운영진 보안 저장소에 보관·관리됩니다. 동의하시나요?
            </p>
            {webtoonDupItem && (
              <div className="space-y-2 rounded-lg border border-amber-400/70 bg-amber-950/50 p-3 text-xs">
                <div className="font-bold text-amber-200">
                  ⚠️ 동일 웹툰 상품 존재: {webtoonDupItem.title} (현재 v{webtoonDupItem.revision})
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={webtoonPublishing}
                    onClick={async () => {
                      if (!activeScenario) return;
                      setWebtoonPublishing(true);
                      setWebtoonPublishNotice('실제 웹툰 컷 최적화 및 교체 중...');
                      try {
                        const packedCuts: Array<{ imageUrl: string; caption: string }> = [];
                        for (const cut of activeScenario.cuts) {
                          const confKey = makeCutKey(projectTitle, currentChapter.chapterNumber, activeScenario.id, cut.index);
                          const confRec = confirmedCutsMap[confKey];
                          const lines = getCutSubtitleLines(cut);
                          for (let sIdx = 0; sIdx < 3; sIdx += 1) {
                            const rawSrc = getDisplaySlotSrc(cut, sIdx, confRec);
                            if (!rawSrc) continue;
                            const optimized = await resizeImageToCoverThumb(rawSrc, 720, 0.78);
                            if (optimized) packedCuts.push({ imageUrl: optimized, caption: lines[sIdx] || '' });
                          }
                        }
                        const res = await fetch('/api/shop', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({
                            action: 'PUBLISH',
                            category: 'webtoon',
                            title: `${projectTitle} (제${currentChapter.chapterNumber}장)`,
                            chapterNo: currentChapter.chapterNumber,
                            isCompleted: 0,
                            webtoonCuts: packedCuts,
                            agreedRevenueSplit: true,
                            publishMode: 'REPLACE',
                            targetItemId: webtoonDupItem.id,
                          }),
                        });
                        const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; error?: string };
                        if (!res.ok || !json.success) {
                          setWebtoonPublishNotice(json.error || '웹툰 교체 실패');
                          return;
                        }
                        void handleSyncCoversToShop(true);
                        setWebtoonDupItem(null);
                        setWebtoonPublishNotice(`✓ 기존 상품이 실제 ${packedCuts.length}컷 웹툰으로 교체되었습니다!`);
                        setTimeout(() => {
                          setIsWebtoonPublishModalOpen(false);
                          setWebtoonPublishNotice('');
                        }, 1200);
                      } finally {
                        setWebtoonPublishing(false);
                      }
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    🔄 기존 상품 교체
                  </button>
                  <button
                    type="button"
                    disabled={webtoonPublishing}
                    onClick={async () => {
                      if (!activeScenario) return;
                      setWebtoonPublishing(true);
                      setWebtoonPublishNotice('실제 웹툰 컷 최적화 및 신규 등록 중...');
                      try {
                        const packedCuts: Array<{ imageUrl: string; caption: string }> = [];
                        for (const cut of activeScenario.cuts) {
                          const confKey = makeCutKey(projectTitle, currentChapter.chapterNumber, activeScenario.id, cut.index);
                          const confRec = confirmedCutsMap[confKey];
                          const lines = getCutSubtitleLines(cut);
                          for (let sIdx = 0; sIdx < 3; sIdx += 1) {
                            const rawSrc = getDisplaySlotSrc(cut, sIdx, confRec);
                            if (!rawSrc) continue;
                            const optimized = await resizeImageToCoverThumb(rawSrc, 720, 0.78);
                            if (optimized) packedCuts.push({ imageUrl: optimized, caption: lines[sIdx] || '' });
                          }
                        }
                        const res = await fetch('/api/shop', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          credentials: 'include',
                          body: JSON.stringify({
                            action: 'PUBLISH',
                            category: 'webtoon',
                            title: `${projectTitle} (제${currentChapter.chapterNumber}장)`,
                            chapterNo: currentChapter.chapterNumber,
                            isCompleted: 0,
                            webtoonCuts: packedCuts,
                            agreedRevenueSplit: true,
                            publishMode: 'NEW',
                          }),
                        });
                        const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; error?: string };
                        if (!res.ok || !json.success) {
                          setWebtoonPublishNotice(json.error || '웹툰 등록 실패');
                          return;
                        }
                        void handleSyncCoversToShop(true);
                        setWebtoonDupItem(null);
                        setWebtoonPublishNotice(`✓ 실제 ${packedCuts.length}컷 웹툰이 신규 등록되었습니다!`);
                        setTimeout(() => {
                          setIsWebtoonPublishModalOpen(false);
                          setWebtoonPublishNotice('');
                        }, 1200);
                      } finally {
                        setWebtoonPublishing(false);
                      }
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-2 font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
                  >
                    ✨ 새 상품 등록
                  </button>
                </div>
              </div>
            )}
            {webtoonPublishNotice && <div className="text-xs font-semibold text-emerald-300">{webtoonPublishNotice}</div>}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setIsWebtoonPublishModalOpen(false);
                  setWebtoonDupItem(null);
                }}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200"
              >
                취소
              </button>
              {!webtoonDupItem && (
                <button
                  type="button"
                  disabled={webtoonPublishing}
                  onClick={async () => {
                    if (!activeScenario) return;
                    setWebtoonPublishing(true);
                    setWebtoonPublishNotice('실제 웹툰 컷 이미지 최적화 중...');
                    try {
                      const packedCuts: Array<{ imageUrl: string; caption: string }> = [];
                      for (const cut of activeScenario.cuts) {
                        const confKey = makeCutKey(projectTitle, currentChapter.chapterNumber, activeScenario.id, cut.index);
                        const confRec = confirmedCutsMap[confKey];
                        const lines = getCutSubtitleLines(cut);
                        for (let sIdx = 0; sIdx < 3; sIdx += 1) {
                          const rawSrc = getDisplaySlotSrc(cut, sIdx, confRec);
                          if (!rawSrc) continue;
                          const optimized = await resizeImageToCoverThumb(rawSrc, 720, 0.78);
                          if (optimized) packedCuts.push({ imageUrl: optimized, caption: lines[sIdx] || '' });
                        }
                      }
                      if (packedCuts.length === 0) {
                        setWebtoonPublishNotice('출판할 실제 웹툰 컷 이미지가 없습니다.');
                        return;
                      }
                      setWebtoonPublishNotice(`${packedCuts.length}컷 웹툰 출판 등록 중...`);
                      const res = await fetch('/api/shop', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'include',
                        body: JSON.stringify({
                          action: 'PUBLISH',
                          category: 'webtoon',
                          title: `${projectTitle} (제${currentChapter.chapterNumber}장)`,
                          chapterNo: currentChapter.chapterNumber,
                          isCompleted: 0,
                          webtoonCuts: packedCuts,
                          agreedRevenueSplit: true,
                        }),
                      });
                      const json = (await res.json().catch(() => ({}))) as {
                        success?: boolean;
                        duplicateFound?: boolean;
                        existingItem?: { id: string; title: string; revision: number };
                        message?: string;
                        error?: string;
                      };
                      if (res.status === 409 && json.duplicateFound && json.existingItem) {
                        setWebtoonDupItem(json.existingItem);
                        setWebtoonPublishNotice('동일한 웹툰 상품이 이미 있습니다. 기존 상품 교체 또는 새 등록을 선택해 주세요.');
                        return;
                      }
                      if (!res.ok || !json.success) {
                        setWebtoonPublishNotice(json.error || '웹툰 출판 등록 실패');
                        return;
                      }
                      void handleSyncCoversToShop(true);
                      setWebtoonPublishNotice(`✓ 실제 ${packedCuts.length}컷 웹툰 출판 완료!`);
                      setTimeout(() => {
                        setIsWebtoonPublishModalOpen(false);
                        setWebtoonPublishNotice('');
                      }, 1200);
                    } finally {
                      setWebtoonPublishing(false);
                    }
                  }}
                  className="rounded-lg bg-blue-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-blue-400 disabled:opacity-50"
                >
                  {webtoonPublishing ? '등록 중...' : '동의 및 웹툰 출판 등록'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
