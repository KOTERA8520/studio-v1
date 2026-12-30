export interface ProjectWebtoonCoverItem {
  chapterNo: number;
  label: string;
  src: string;
}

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

async function idbGetAllByKeys(
  keys: string[],
): Promise<Record<string, Record<string, [string, string, string]> | null>> {
  const result: Record<string, Record<string, [string, string, string]> | null> = {};
  const db = await openSnapshotDb();
  if (!db) return result;

  await Promise.all(
    keys.map(
      (key) =>
        new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const store = tx.objectStore(IDB_STORE);
            const req = store.get(key);
            req.onsuccess = () => {
              result[key] =
                (req.result as Record<string, [string, string, string]> | undefined) ?? null;
              resolve();
            };
            req.onerror = () => resolve();
          } catch {
            resolve();
          }
        }),
    ),
  );

  return result;
}

interface StoredCutLike {
  index: number;
  imageUrl?: string;
}

interface StoredScenarioLike {
  id: string;
  cuts?: StoredCutLike[];
}

interface StoredConfirmedRecordLike {
  imageUrl?: string;
  slotImages?: [string, string, string];
  slotSnapshots?: [string, string, string];
  compositeDataUrl?: string;
}

interface StoredWorkspaceLike {
  version?: number;
  selectedChapterNum?: number;
  scenarios?: StoredScenarioLike[];
  activeScenarioIdx?: number;
  slotImagesMap?: Record<string, [string, string, string]>;
  confirmedCutsMap?: Record<string, StoredConfirmedRecordLike>;
  confirmedSlotsMap?: Record<string, [boolean, boolean, boolean]>;
}

export async function collectProjectConfirmedWebtoonImages(
  projectTitle: string,
  totalChapters = 30,
): Promise<ProjectWebtoonCoverItem[]> {
  if (typeof window === 'undefined' || !projectTitle) return [];

  const encodedTitle = encodeURIComponent(projectTitle);
  const snapshotKeys: string[] = [`nstudio_snapshots_v1_${encodedTitle}`];
  for (let ch = 1; ch <= totalChapters; ch += 1) {
    snapshotKeys.push(`nstudio_snapshots_v1_${encodedTitle}_ch${ch}`);
  }

  const idbMap = await idbGetAllByKeys(snapshotKeys);
  const items: ProjectWebtoonCoverItem[] = [];
  const seenSrc = new Set<string>();

  const pushUnique = (chapterNo: number, label: string, src: string) => {
    const clean = String(src || '').trim();
    if (!clean || seenSrc.has(clean)) return;
    seenSrc.add(clean);
    items.push({ chapterNo, label, src: clean });
  };

  const scanWorkspace = (
    parsed: StoredWorkspaceLike | null,
    snaps: Record<string, [string, string, string]> | null,
    fallbackChapterNo: number,
  ) => {
    if (!parsed) return;
    const chNo = Number(parsed.selectedChapterNum) || fallbackChapterNo;
    const scenarios = Array.isArray(parsed.scenarios) ? parsed.scenarios : [];
    const slotImagesMap = parsed.slotImagesMap ?? {};
    const confirmedCutsMap = parsed.confirmedCutsMap ?? {};
    const confirmedSlotsMap = parsed.confirmedSlotsMap ?? {};

    scenarios.forEach((sc, scIdx) => {
      const cuts = Array.isArray(sc?.cuts) ? sc.cuts : [];
      cuts.forEach((cut) => {
        const confKey = `${projectTitle}::ch${chNo}::${sc.id}::cut${cut.index}`;
        const confRec = confirmedCutsMap[confKey];
        const confSlots = confirmedSlotsMap[confKey] ?? [false, false, false];
        const slotKey = `${scIdx}-${cut.index}`;

        for (let sIdx = 0; sIdx < 3; sIdx += 1) {
          if (!confRec && !confSlots[sIdx]) continue;
          const src =
            snaps?.[slotKey]?.[sIdx] ||
            confRec?.slotSnapshots?.[sIdx] ||
            slotImagesMap?.[slotKey]?.[sIdx] ||
            confRec?.slotImages?.[sIdx] ||
            (sIdx === 0 ? confRec?.imageUrl || cut.imageUrl || '' : '') ||
            confRec?.compositeDataUrl ||
            '';
          if (src) {
            pushUnique(chNo, `제${chNo}장 #${cut.index}-${sIdx + 1}`, src);
          }
        }
      });
    });

    // 시나리오 배열과 매칭되지 않는 잔여 confirmedCutsMap 기록까지 모두 수집
    for (const [confKey, rec] of Object.entries(confirmedCutsMap)) {
      if (!rec) continue;
      const parts = confKey.split('::');
      const parsedCh = Number(String(parts[1] || '').replace('ch', '')) || chNo;
      const parsedCut = Number(String(parts[3] || '').replace('cut', '')) || 1;
      for (let sIdx = 0; sIdx < 3; sIdx += 1) {
        const src =
          rec.slotSnapshots?.[sIdx] ||
          rec.slotImages?.[sIdx] ||
          (sIdx === 0 ? rec.imageUrl || '' : '') ||
          '';
        if (src) {
          pushUnique(parsedCh, `제${parsedCh}장 #${parsedCut}-${sIdx + 1}`, src);
        }
      }
      if (rec.compositeDataUrl) {
        pushUnique(parsedCh, `제${parsedCh}장 #${parsedCut}`, rec.compositeDataUrl);
      }
    }
  };

  for (let ch = 1; ch <= totalChapters; ch += 1) {
    try {
      const storageKey = `nstudio_storyboard_v1_${encodedTitle}_ch${ch}`;
      const snapshotKey = `nstudio_snapshots_v1_${encodedTitle}_ch${ch}`;
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as StoredWorkspaceLike;
      scanWorkspace(parsed, idbMap[snapshotKey] ?? null, ch);
    } catch {
      // ignore malformed chapter storage
    }
  }

  // 레거시 단일 키까지 함께 확인
  try {
    const legacyRaw = window.localStorage.getItem(`nstudio_storyboard_v1_${encodedTitle}`);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as StoredWorkspaceLike;
      scanWorkspace(parsed, idbMap[`nstudio_snapshots_v1_${encodedTitle}`] ?? null, 1);
    }
  } catch {
    // ignore
  }

  // 브라우저 로컬이 비어 있어도 출판 상점에 올라간 1~30장 웹툰 컷/표지 후보를 함께 수집
  try {
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        action: 'GET_PROJECT_WEBTOON_COVERS',
        projectTitle,
      }),
    });
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        items?: Array<{ chapterNo?: number; label?: string; src?: string }>;
      } | null;
      if (json?.success && Array.isArray(json.items)) {
        for (const it of json.items) {
          if (it?.src) {
            pushUnique(Number(it.chapterNo || 1), String(it.label || '상점 컷'), it.src);
          }
        }
      }
    }
  } catch {
    // ignore network error
  }

  return items;
}