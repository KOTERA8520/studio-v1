import type { ModelTier } from '@/types/studio';

export const MIN_REQUIRED_WEBTOON_CUTS = 15;
export const SHORTFORM_CLIP_COUNT = 6;
export const GOOGLE_FLOW_URL = 'https://flow.google.com';

export interface PromptTierSpec {
  tier: ModelTier;
  costEns: number;
  engineLabel: string;
  badgeClass: string;
}

export const PROMPT_TIER_SPECS: Record<ModelTier, PromptTierSpec> = {
  FLASH: {
    tier: 'FLASH',
    costEns: 10,
    engineLabel: 'Groq 고속',
    badgeClass: 'border-emerald-500/70 bg-emerald-950/60 text-emerald-200',
  },
  PRO: {
    tier: 'PRO',
    costEns: 50,
    engineLabel: 'Gemini Flash',
    badgeClass: 'border-blue-500/70 bg-blue-950/60 text-blue-200',
  },
  ULTRA: {
    tier: 'ULTRA',
    costEns: 150,
    engineLabel: 'Gemini Helium',
    badgeClass: 'border-amber-500/70 bg-amber-950/60 text-amber-200',
  },
};

export const FREE_GUIDE_ROWS = [
  {
    model: 'Omni 1.2 Flash',
    spec: '360p · 10초',
    cost: '10크레딧 (초당 1)',
    dailyLimit: '하루 최대 5개 (총 50초)',
    note: '가성비 최강',
  },
  {
    model: 'Omni 1.2 Flash',
    spec: '720p · 8초',
    cost: '24크레딧 (초당 3)',
    dailyLimit: '하루 최대 2개 (총 16초)',
    note: '2크레딧 잔여',
  },
  {
    model: 'Omni 1.2 Flash',
    spec: '720p · 10초',
    cost: '30크레딧 (초당 3)',
    dailyLimit: '하루 1개',
    note: '20크레딧 잔여',
  },
  {
    model: 'Veo 3.1 - Lite',
    spec: '720p · 8초',
    cost: '10크레딧',
    dailyLimit: '하루 최대 5개 (총 40초)',
    note: '고화질 대안',
  },
  {
    model: '이미지 생성 (Nano Banana)',
    spec: '2K 업샘플링 포함',
    cost: '0크레딧 (무료)',
    dailyLimit: '무료 활용 가능',
    note: '소스 컷 보정용',
  },
] as const;

export const FREE_PLATFORM_DISCLAIMER =
  '엔스튜디오는 프롬프트·캐릭터 등록·큐레이션·배분 이용료 체계이며, 아래 외부 플랫폼의 무료 한도·워터마크·상용화 정책은 각 사 사정에 따라 수시 변경될 수 있습니다.';

export interface FreeVideoPlatformSpec {
  id: string;
  name: string;
  badge: string;
  url: string;
  dailyLimit: string;
  models: string;
  steps: string[];
  caution: string;
  showGoogleFlowTable?: boolean;
}

/**
 * 무료 숏폼 제작 외부 플랫폼 목록 (위에서 아래 순서대로 드롭다운·탭 자동 노출)
 * 향후 신규 서비스 추가 시 이 배열에 1개 항목만 추가하면 전 화면에 자동 반영됩니다.
 */
export const FREE_VIDEO_PLATFORMS: FreeVideoPlatformSpec[] = [
  {
    id: 'google_flow',
    name: 'Google Flow',
    badge: '기본 추천 · 일 50크레딧',
    url: GOOGLE_FLOW_URL,
    dailyLimit: '매일 50크레딧 (첫 생성 시점 기준 24시간 뒤 재충전 · 이월 불가)',
    models: 'Omni 1.2 Flash(360p/720p), Veo 3.1 Lite(720p 8초), 이미지 Nano Banana(0크레딧)',
    steps: [
      '캐릭터 레지스트리 4종 통합 시트(얼굴 정면 우선)를 참조 이미지로 등록합니다.',
      '클립 #1~#5를 순차 생성(총 50크레딧 소진)하고, #6은 익일 갱신분으로 제작합니다.',
      '피크타임(한국 시간 23:00~02:00)을 피해 생성하면 무료 제한을 줄일 수 있습니다.',
      '생성된 클립을 CapCut 등 무료 편집기에서 전환 효과와 함께 병합 완성합니다.',
    ],
    caution: '한국 계정 무료 생성 시 가시 워터마크 및 비가시 SynthID가 적용될 수 있습니다.',
    showGoogleFlowTable: true,
  },
  {
    id: 'dreamina',
    name: 'Dreamina',
    badge: 'Seedance · CapCut 연계',
    url: 'https://dreamina.capcut.com/ai-tool/home',
    dailyLimit: '일일 무료 크레딧 제공 (미국 기준 일 120크레딧, 지역·계정별 상이 — 로그인 후 잔액 확인)',
    models: 'Seedance 2.0 (영상: Mini / Fast / Pro) · Seedream 5.0 Lite (이미지)',
    steps: [
      '캐릭터 레지스트리 이미지를 시작 프레임(Image-to-Video)으로 업로드합니다.',
      '엔스튜디오 프롬프트를 1컷씩 입력해 짧은 모션 클립을 테스트합니다. (Mini/Fast 위주로 크레딧 절약)',
      'Seedream 5.0 Lite로 부족한 소스 컷을 보정합니다.',
      '생성 클립을 다운로드해 CapCut에서 컷 연결·자막·음악으로 마감합니다.',
    ],
    caution: '무료 다운로드는 워터마크 포함 및 상용 이용 제한이 있을 수 있으므로, 최종 공개·수익화 전 약관을 확인하세요.',
  },
  {
    id: 'pixverse',
    name: 'PixVerse',
    badge: '스토리보드·전환 대안',
    url: 'https://app.pixverse.ai/',
    dailyLimit: '가입 60크레딧 + 매일 30크레딧 (UTC 00:00 리셋)',
    models: 'PixVerse V6 (기본 T2V/I2V·전환) · C1 (스토리보드·액션·애니풍)',
    steps: [
      '캐릭터 참조 이미지를 업로드한 뒤 V6 또는 C1 모드를 선택합니다.',
      '시작-끝 프레임 전환(Transition) 기능으로 컷 간 연결감을 확보합니다.',
      '무료 한도 내 540p 기준으로 모션·구도를 먼저 검증합니다.',
      '완성 클립을 무료 편집기에서 병합·후보정합니다.',
    ],
    caution: '무료 출력은 540p 상한·워터마크가 포함되며, 상용 이용 제한 조건 확인이 필요합니다.',
  },
];

export const VIDEO_DIRECT_PAUSED_NOTICE =
  '동영상 직접 API 생성 기능은 원가 절감을 위해 현재 보류 중입니다. 엔스는 차감되지 않았으니(0원), 생성된 6클립 프롬프트와 캐릭터 시트를 활용해 외부 무료 제작 사이트에서 무료로 제작해 보시기 바랍니다.';

export interface WebtoonCutFrame {
  cutIndex: number;
  slotIndex: number;
  label: string;
  imageUrl: string;
  caption: string;
}

export interface WebtoonScenarioCut {
  index: number;
  visualPrompt: string;
  dialogue: string;
  actionDesc: string;
  expressionDesc: string;
  cameraAngle: string;
  sfx: string;
  bgmMood: string;
  subtitleText: string;
}

export type CharSheetKey = 'faceFront' | 'faceSide' | 'bodyFront' | 'bodyBack';

export interface RegistryCharacterRef {
  id: string;
  name: string;
  role: string;
  sheets: Array<{
    key: CharSheetKey;
    label: string;
    imageUrl: string;
    confirmed: boolean;
  }>;
}

export interface GeneratedClipPrompt {
  clipNumber: number;
  timeRange: string;
  title: string;
  flowPromptEn: string;
  flowPromptKo: string;
  dialogue: string;
  cameraGuide: string;
  audioNote: string;
  refCharacterNames: string[];
}

export interface Stage2Bundle {
  scenarioTitle: string;
  frames: WebtoonCutFrame[];
  completedCutCount: number;
  scenarioCuts: WebtoonScenarioCut[];
  characters: RegistryCharacterRef[];
  source: 'local' | 'cloud' | 'empty';
}

const SB_IDB_NAME = 'nstudio_storyboard_snapshots_v1';
const SB_IDB_STORE = 'snapshots';

function openSnapshotDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined' || !window.indexedDB) {
        resolve(null);
        return;
      }
      const req = window.indexedDB.open(SB_IDB_NAME, 1);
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
      if (!db.objectStoreNames.contains(SB_IDB_STORE)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(SB_IDB_STORE, 'readonly');
      const req = tx.objectStore(SB_IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const SHEET_LABEL_MAP: Record<CharSheetKey, string> = {
  faceFront: '얼굴 정면',
  faceSide: '얼굴 측면',
  bodyFront: '전신 앞',
  bodyBack: '전신 뒤',
};

const SHEET_ORDER: CharSheetKey[] = ['faceFront', 'faceSide', 'bodyFront', 'bodyBack'];

interface StoredCutLike {
  index?: number;
  visualPrompt?: string;
  dialogue?: string;
  actionDesc?: string;
  expressionDesc?: string;
  cameraAngle?: string;
  sfx?: string;
  bgmMood?: string;
  subtitleText?: string;
  subtitles?: Array<{ text?: string } | string>;
  imageUrl?: string;
}

interface StoredWorkspaceLike {
  scenarios?: Array<{ id?: string; title?: string; cuts?: StoredCutLike[] }>;
  activeScenarioIdx?: number;
  slotImagesMap?: Record<string, [string, string, string]>;
  confirmedCutsMap?: Record<
    string,
    { imageUrl?: string; slotSnapshots?: [string, string, string]; compositeDataUrl?: string }
  >;
}

interface StoredCharLike {
  id?: string;
  name?: string;
  role?: string;
  sheets?: Partial<Record<CharSheetKey, { imageUrl?: string; confirmed?: boolean }>>;
}

function getPromptStorageKey(projectTitle: string, chapterNumber: number): string {
  return `nstudio_shortform_prompts_v1_${encodeURIComponent(projectTitle)}_ch${chapterNumber}`;
}

export function loadSavedShortformPrompts(
  projectTitle: string,
  chapterNumber: number,
): GeneratedClipPrompt[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getPromptStorageKey(projectTitle, chapterNumber));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as GeneratedClipPrompt[]) : [];
  } catch {
    return [];
  }
}

export function saveShortformPrompts(
  projectTitle: string,
  chapterNumber: number,
  clips: GeneratedClipPrompt[],
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      getPromptStorageKey(projectTitle, chapterNumber),
      JSON.stringify(clips),
    );
  } catch {
    // ignore storage error
  }
}

export async function loadStage2Bundle(
  projectTitle: string,
  chapterNumber: number,
): Promise<Stage2Bundle> {
  const empty: Stage2Bundle = {
    scenarioTitle: '',
    frames: [],
    completedCutCount: 0,
    scenarioCuts: [],
    characters: [],
    source: 'empty',
  };
  if (typeof window === 'undefined') return empty;

  const enc = encodeURIComponent(projectTitle);
  const wsKey = `nstudio_storyboard_v1_${enc}_ch${chapterNumber}`;
  const snapKey = `nstudio_snapshots_v1_${enc}_ch${chapterNumber}`;
  const charKey = `nstudio_characters_v1_${enc}`;
  const charSnapKey = `nstudio_char_snapshots_v1_${enc}`;

  let ws: StoredWorkspaceLike | null = null;
  let slotSnaps: Record<string, [string, string, string]> = {};
  let source: Stage2Bundle['source'] = 'empty';

  try {
    const rawWs = window.localStorage.getItem(wsKey);
    if (rawWs) {
      ws = JSON.parse(rawWs) as StoredWorkspaceLike;
      slotSnaps = (await idbGet<Record<string, [string, string, string]>>(snapKey)) || {};
      if (ws?.scenarios?.length) source = 'local';
    }
  } catch {
    // ignore
  }

  if (!ws || !Array.isArray(ws.scenarios) || ws.scenarios.length === 0) {
    try {
      const res = await fetch(
        `/api/storyboard/vault?mode=CHAPTER&projectTitle=${enc}&chapterNo=${chapterNumber}`,
        { cache: 'no-store', credentials: 'include' },
      );
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          workspace?: StoredWorkspaceLike;
          slotSnapshotsMap?: Record<string, [string, string, string]>;
        } | null;
        if (json?.success && json.workspace?.scenarios?.length) {
          ws = json.workspace;
          slotSnaps = json.slotSnapshotsMap || {};
          source = 'cloud';
        }
      }
    } catch {
      // ignore
    }
  }

  const frames: WebtoonCutFrame[] = [];
  const scenarioCuts: WebtoonScenarioCut[] = [];
  let scenarioTitle = '';
  let completedCutCount = 0;

  if (ws && Array.isArray(ws.scenarios) && ws.scenarios.length > 0) {
    const scIdx = typeof ws.activeScenarioIdx === 'number' ? ws.activeScenarioIdx : 0;
    const sc = ws.scenarios[scIdx] || ws.scenarios[0];
    scenarioTitle = String(sc?.title || '');
    const cuts = Array.isArray(sc?.cuts) ? sc.cuts : [];

    cuts.forEach((cut, idx) => {
      const cNum = typeof cut.index === 'number' ? cut.index : idx + 1;
      const slotKey = `${scIdx}-${cNum}`;
      const confKey = `${projectTitle}::ch${chapterNumber}::${sc?.id || ''}::cut${cNum}`;
      const confRec = ws?.confirmedCutsMap?.[confKey];
      const subLines = Array.isArray(cut.subtitles)
        ? cut.subtitles.map((s) => (typeof s === 'string' ? s : String(s?.text || '')).trim())
        : String(cut.subtitleText || '').split('\n').map((s) => s.trim());

      scenarioCuts.push({
        index: cNum,
        visualPrompt: String(cut.visualPrompt || '').trim(),
        dialogue: String(cut.dialogue || cut.subtitleText || '').trim(),
        actionDesc: String(cut.actionDesc || '').trim(),
        expressionDesc: String(cut.expressionDesc || '').trim(),
        cameraAngle: String(cut.cameraAngle || '').trim(),
        sfx: String(cut.sfx || '').trim(),
        bgmMood: String(cut.bgmMood || '').trim(),
        subtitleText: String(cut.subtitleText || '').trim(),
      });

      for (let sIdx = 0; sIdx < 3; sIdx += 1) {
        const img =
          slotSnaps[slotKey]?.[sIdx] ||
          confRec?.slotSnapshots?.[sIdx] ||
          ws?.slotImagesMap?.[slotKey]?.[sIdx] ||
          (sIdx === 0 ? cut.imageUrl || confRec?.imageUrl || '' : '') ||
          '';
        if (img) completedCutCount += 1;
        frames.push({
          cutIndex: cNum,
          slotIndex: sIdx,
          label: `컷 ${cNum}-${sIdx + 1}`,
          imageUrl: img,
          caption: subLines[sIdx] || '',
        });
      }
    });
  }

  let rawChars: StoredCharLike[] = [];
  let charSnaps: Record<string, Record<string, string>> = {};
  try {
    const raw = window.localStorage.getItem(charKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { characters?: StoredCharLike[] };
      if (Array.isArray(parsed.characters)) rawChars = parsed.characters;
    }
    charSnaps = (await idbGet<Record<string, Record<string, string>>>(charSnapKey)) || {};
  } catch {
    // ignore
  }

  if (rawChars.length === 0) {
    try {
      const res = await fetch(
        `/api/storyboard/vault?mode=CHAR&projectTitle=${enc}`,
        { cache: 'no-store', credentials: 'include' },
      );
      if (res.ok) {
        const json = (await res.json().catch(() => null)) as {
          success?: boolean;
          characters?: StoredCharLike[];
          charSnapshotsMap?: Record<string, Record<string, string>>;
        } | null;
        if (json?.success && Array.isArray(json.characters)) {
          rawChars = json.characters;
          charSnaps = json.charSnapshotsMap || {};
        }
      }
    } catch {
      // ignore
    }
  }

  const characters: RegistryCharacterRef[] = rawChars
    .filter((ch) => Boolean(ch && ch.id))
    .map((ch) => {
      const cid = String(ch.id || '');
      const sheets = SHEET_ORDER.map((k) => ({
        key: k,
        label: SHEET_LABEL_MAP[k],
        imageUrl: charSnaps[cid]?.[k] || ch.sheets?.[k]?.imageUrl || '',
        confirmed: Boolean(ch.sheets?.[k]?.confirmed),
      })).filter((s) => Boolean(s.imageUrl));
      return {
        id: cid,
        name: String(ch.name || '인물').trim(),
        role: String(ch.role || '').trim(),
        sheets,
      };
    });

  return {
    scenarioTitle,
    frames,
    completedCutCount,
    scenarioCuts,
    characters,
    source,
  };
}