import type { ModelTier, StoryboardItem } from '@/types/studio';

export type VideoResolution = '360p' | '720p';

export interface ShortformTierSpec {
  tier: ModelTier;
  apiTier: 'flash' | 'pro' | 'ultra';
  label: string;
  resolution: VideoResolution;
  defaultDuration: 10 | 15;
  costEns: number;
  maxDurationSec: 10 | 15;
  badgeColor: string;
  desc: string;
}

export const SHORTFORM_TIER_SPECS: Record<ModelTier, ShortformTierSpec> = {
  FLASH: {
    tier: 'FLASH',
    apiTier: 'flash',
    label: 'FLASH',
    resolution: '360p',
    defaultDuration: 10,
    costEns: 1000,
    maxDurationSec: 10,
    badgeColor: 'border-emerald-500/70 bg-emerald-950/60 text-emerald-200',
    desc: '360p · 3~10초 제한 (15초 차단) · 건당 1,000엔스',
  },
  PRO: {
    tier: 'PRO',
    apiTier: 'pro',
    label: 'PRO',
    resolution: '720p',
    defaultDuration: 10,
    costEns: 2000,
    maxDurationSec: 15,
    badgeColor: 'border-blue-500/70 bg-blue-950/60 text-blue-200',
    desc: '720p · 기본 10초 · 건당 2,000엔스',
  },
  ULTRA: {
    tier: 'ULTRA',
    apiTier: 'ultra',
    label: 'ULTRA',
    resolution: '720p',
    defaultDuration: 15,
    costEns: 3000,
    maxDurationSec: 15,
    badgeColor: 'border-amber-500/70 bg-amber-950/60 text-amber-200',
    desc: '720p · 기본 15초 · 건당 3,000엔스',
  },
};

export const SHORTFORM_BATCH_COUNT = 6;

export const GOOGLE_FLOW_URL = 'https://flow.google.com';

export const ENGINE_UPGRADING_NOTICE =
  '현재 더 저렴하고 가성비 높은 동영상 연동 엔진으로 교체 작업 중입니다. 엔스는 차감되지 않았으니(0원), 무료 제작 가이드를 이용해 보시기 바랍니다.';

export const FREE_GUIDE_ROWS = [
  {
    model: 'Omni 1.2 Flash',
    spec: '360p · 10초',
    cost: '10크레딧 (초당 1)',
    dailyLimit: '하루 최대 5개 (총 50초)',
    note: '가성비 추천',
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

export type ClipStatus = 'IDLE' | 'GENERATING' | 'COMPLETED' | 'REFUNDED';

export interface ShortformClipItem {
  id: string;
  clipNumber: number;
  sceneLabel: string;
  thumbnailUrl: string;
  motionPrompt: string;
  dialogue: string;
  resolution: VideoResolution;
  durationSec: number;
  status: ClipStatus;
  videoUrl?: string;
}

const SB_IDB_NAME = 'nstudio_storyboard_snapshots_v1';
const SB_IDB_STORE = 'snapshots';

function openStoryboardIdb(): Promise<IDBDatabase | null> {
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

async function readIdbSnapshots(
  snapshotKey: string,
): Promise<Record<string, [string, string, string]>> {
  const db = await openStoryboardIdb();
  if (!db) return {};
  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(SB_IDB_STORE)) {
        resolve({});
        return;
      }
      const tx = db.transaction(SB_IDB_STORE, 'readonly');
      const store = tx.objectStore(SB_IDB_STORE);
      const req = store.get(snapshotKey);
      req.onsuccess = () =>
        resolve((req.result as Record<string, [string, string, string]>) || {});
      req.onerror = () => resolve({});
    } catch {
      resolve({});
    }
  });
}

interface StoredCutLike {
  index?: number;
  visualPrompt?: string;
  dialogue?: string;
  actionDesc?: string;
  expressionDesc?: string;
  cameraAngle?: string;
  subtitleText?: string;
  imageUrl?: string;
}

interface StoredScenarioLike {
  id?: string;
  cuts?: StoredCutLike[];
}

interface StoredWorkspaceLike {
  scenarios?: StoredScenarioLike[];
  activeScenarioIdx?: number;
  slotImagesMap?: Record<string, [string, string, string]>;
  confirmedCutsMap?: Record<
    string,
    { compositeDataUrl?: string; imageUrl?: string; slotSnapshots?: [string, string, string] }
  >;
}

function buildDefaultMotionPrompt(cutNum: number, parts: { camera?: string; action?: string; dialogue?: string; visual?: string }): string {
  const pieces: string[] = [];
  if (parts.camera) pieces.push(`Camera: ${parts.camera}`);
  if (parts.action) pieces.push(`Action: ${parts.action}`);
  if (parts.dialogue) pieces.push(`Dialogue: "${parts.dialogue}"`);
  if (parts.visual) pieces.push(`Scene: ${parts.visual}`);
  if (pieces.length === 0) {
    return `[컷 #${cutNum}] 자연스러운 카메라 패닝과 인물의 미세한 표정 변화, 현장감 있는 기본 내장 오디오 포함`;
  }
  return `[컷 #${cutNum}] ${pieces.join(' | ')}`;
}

/**
 * 2단계(StoryboardPanel)가 저장한 localStorage / IndexedDB 컷 데이터를
 * 2영역 코드 수정 없이 읽기 전용으로 가져옵니다.
 */
export async function loadClipsFromStage2(
  projectTitle: string,
  chapterNumber: number,
  tierSpec: ShortformTierSpec,
  legacyStoryboards: StoryboardItem[] = [],
): Promise<ShortformClipItem[]> {
  const loaded: ShortformClipItem[] = [];

  if (typeof window !== 'undefined') {
    const enc = encodeURIComponent(projectTitle);
    const storageKey = `nstudio_storyboard_v1_${enc}_ch${chapterNumber}`;
    const snapshotKey = `nstudio_snapshots_v1_${enc}_ch${chapterNumber}`;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const ws = JSON.parse(raw) as StoredWorkspaceLike;
        const scIdx = typeof ws.activeScenarioIdx === 'number' ? ws.activeScenarioIdx : 0;
        const activeSc = Array.isArray(ws.scenarios) ? ws.scenarios[scIdx] || ws.scenarios[0] : null;
        const snaps = await readIdbSnapshots(snapshotKey);
        if (activeSc && Array.isArray(activeSc.cuts) && activeSc.cuts.length > 0) {
          activeSc.cuts.forEach((cut, idx) => {
            const cNum = typeof cut.index === 'number' ? cut.index : idx + 1;
            const slotKey = `${scIdx}-${cNum}`;
            const confKey = `${projectTitle}::ch${chapterNumber}::${activeSc.id || ''}::cut${cNum}`;
            const confRec = ws.confirmedCutsMap?.[confKey];
            const thumb =
              snaps[slotKey]?.[0] ||
              confRec?.slotSnapshots?.[0] ||
              ws.slotImagesMap?.[slotKey]?.[0] ||
              confRec?.imageUrl ||
              cut.imageUrl ||
              confRec?.compositeDataUrl ||
              '';
            const dialogue = String(cut.dialogue || cut.subtitleText || '').trim();
            loaded.push({
              id: `clip-ch${chapterNumber}-cut${cNum}`,
              clipNumber: cNum,
              sceneLabel: `컷 #${cNum}`,
              thumbnailUrl: thumb,
              dialogue,
              motionPrompt: buildDefaultMotionPrompt(cNum, {
                camera: cut.cameraAngle,
                action: cut.actionDesc || cut.expressionDesc,
                dialogue,
                visual: cut.visualPrompt,
              }),
              resolution: tierSpec.resolution,
              durationSec: tierSpec.defaultDuration,
              status: 'IDLE',
            });
          });
        }
      }
    } catch {
      // ignore read errors
    }
  }

  if (loaded.length === 0 && legacyStoryboards.length > 0) {
    legacyStoryboards.forEach((sb, idx) => {
      const cNum = sb.sceneNumber || idx + 1;
      loaded.push({
        id: `clip-legacy-${cNum}`,
        clipNumber: cNum,
        sceneLabel: `컷 #${cNum}`,
        thumbnailUrl: sb.referenceImageUrl || '',
        dialogue: sb.narrationOrDialogue || '',
        motionPrompt: buildDefaultMotionPrompt(cNum, {
          camera: sb.cameraAngle,
          dialogue: sb.narrationOrDialogue,
          visual: sb.visualPrompt,
        }),
        resolution: tierSpec.resolution,
        durationSec: tierSpec.defaultDuration,
        status: 'IDLE',
      });
    });
  }

  // 6클립 x 10초 기본 타임라인 보장
  while (loaded.length < SHORTFORM_BATCH_COUNT) {
    const nextNum = loaded.length + 1;
    loaded.push({
      id: `clip-slot-${nextNum}`,
      clipNumber: nextNum,
      sceneLabel: `컷 #${nextNum}`,
      thumbnailUrl: '',
      dialogue: '',
      motionPrompt: buildDefaultMotionPrompt(nextNum, {}),
      resolution: tierSpec.resolution,
      durationSec: tierSpec.defaultDuration,
      status: 'IDLE',
    });
  }

  return loaded;
}