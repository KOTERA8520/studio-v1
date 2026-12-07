'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface ProjectBatchBundle {
  activeChapter?: number;
  indexText?: string;
  indexConfirmed?: boolean;
  chapters?: Record<string, string>;
  manuscript?: Record<string, unknown>;
  webtoon?: Record<string, unknown>;
  shortform?: Record<string, unknown>;
  [key: string]: unknown;
}

interface DriveBatchAutoSaveProps {
  projectKey: string;
  activeChapter: number;
  bundle: ProjectBatchBundle;
  enabled?: boolean;
  autoSaveDelayMs?: number;
  onBatchLoaded: (loadedBundle: ProjectBatchBundle, keepChapter: number) => void;
  onStatusChange?: (statusText: string) => void;
}

export default function DriveBatchAutoSave({
  projectKey,
  activeChapter,
  bundle,
  enabled = true,
  autoSaveDelayMs = 2500,
  onBatchLoaded,
  onStatusChange,
}: DriveBatchAutoSaveProps) {
  const [autoSaveEnabled, setAutoSaveEnabled] = useState<boolean>(true);
  const [status, setStatus] = useState<string>('대기 중');
  const [busy, setBusy] = useState<boolean>(false);

  const isFirstRenderRef = useRef<boolean>(true);
  const lastSavedSnapshotRef = useRef<string>('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestStateRef = useRef({
    projectKey,
    activeChapter,
    bundle,
  });

  latestStateRef.current = { projectKey, activeChapter, bundle };

  const updateStatus = useCallback(
    (msg: string) => {
      setStatus(msg);
      onStatusChange?.(msg);
    },
    [onStatusChange]
  );

  // 프로젝트키 기준 전체 작업 일괄 저장
  const saveAllBatch = useCallback(
    async (isAuto = false) => {
      const { projectKey: key, activeChapter: ch, bundle: currentBundle } =
        latestStateRef.current;

      const cleanKey = String(key || '').trim();
      if (!cleanKey) {
        if (!isAuto) updateStatus('프로젝트키를 먼저 입력해 주세요.');
        return;
      }

      // 저장할 전체 번들 구성(현재 장 번호도 기록하되, 불러올 때 유지 여부와 별도로 보관)
      const fullBundle: ProjectBatchBundle = {
        ...currentBundle,
        lastSavedChapter: ch,
      };

      const snapshot = JSON.stringify({ key: cleanKey, bundle: fullBundle });
      if (isAuto && snapshot === lastSavedSnapshotRef.current) {
        return;
      }

      setBusy(true);
      updateStatus(isAuto ? '구글 드라이브 자동저장 중...' : '전체 작업 일괄 저장 중...');

      try {
        const res = await fetch('/api/drive/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectKey: cleanKey,
            bundle: fullBundle,
          }),
        });

        const data = (await res.json()) as {
          success?: boolean;
          error?: string;
          savedAt?: string;
        };

        if (!res.ok || !data.success) {
          throw new Error(data.error || '드라이브 저장 실패');
        }

        lastSavedSnapshotRef.current = snapshot;
        const timeLabel = new Date().toLocaleTimeString('ko-KR', {
          hour12: false,
        });
        updateStatus(
          isAuto
            ? `구글 드라이브 자동저장 완료 (${timeLabel})`
            : `프로젝트 전체 일괄 저장 완료 (${timeLabel})`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : '저장 오류';
        updateStatus(`저장 실패: ${msg}`);
      } finally {
        setBusy(false);
      }
    },
    [updateStatus]
  );

  // 프로젝트키 기준 전체 작업 일괄 불러오기 (현재 보고 있던 장 유지)
  const loadAllBatch = useCallback(async () => {
    const { projectKey: key, activeChapter: currentViewingChapter } =
      latestStateRef.current;

    const cleanKey = String(key || '').trim();
    if (!cleanKey) {
      updateStatus('불러올 프로젝트키를 입력해 주세요.');
      return;
    }

    setBusy(true);
    updateStatus(`프로젝트키(${cleanKey}) 전체 작업 불러오는 중...`);

    try {
      const res = await fetch(
        `/api/drive/load?projectKey=${encodeURIComponent(cleanKey)}`,
        {
          method: 'GET',
          cache: 'no-store',
        }
      );

      const data = (await res.json()) as {
        success?: boolean;
        error?: string;
        bundle?: ProjectBatchBundle;
        data?: ProjectBatchBundle;
      };

      if (!res.ok || !data.success) {
        throw new Error(data.error || '드라이브 불러오기 실패');
      }

      const loaded = (data.bundle || data.data || {}) as ProjectBatchBundle;

      // 중요: 제2장에서 불러왔으면 제2장(currentViewingChapter)을 그대로 유지
      const keepChapter =
        currentViewingChapter >= 1 ? currentViewingChapter : 1;

      const normalizedBundle: ProjectBatchBundle = {
        ...loaded,
        activeChapter: keepChapter,
      };

      lastSavedSnapshotRef.current = JSON.stringify({
        key: cleanKey,
        bundle: normalizedBundle,
      });

      onBatchLoaded(normalizedBundle, keepChapter);
      updateStatus(
        `전체 작업 일괄 불러오기 완료 (현재 제${keepChapter}장 유지)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '불러오기 오류';
      updateStatus(`불러오기 실패: ${msg}`);
    } finally {
      setBusy(false);
    }
  }, [onBatchLoaded, updateStatus]);

  // 오토세이브: 작업 내용이나 프로젝트키가 바뀔 때 디바운스 후 자동 저장
  useEffect(() => {
    if (!enabled || !autoSaveEnabled) return;

    if (isFirstRenderRef.current) {
      isFirstRenderRef.current = false;
      return;
    }

    const cleanKey = String(projectKey || '').trim();
    if (!cleanKey) return;

    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }

    timerRef.current = setTimeout(() => {
      void saveAllBatch(true);
    }, autoSaveDelayMs);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [
    enabled,
    autoSaveEnabled,
    projectKey,
    bundle,
    autoSaveDelayMs,
    saveAllBatch,
  ]);

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs text-slate-200">
      <button
        type="button"
        disabled={busy}
        onClick={() => void saveAllBatch(false)}
        className="rounded bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-500 disabled:opacity-50"
      >
        전체 일괄 저장
      </button>

      <button
        type="button"
        disabled={busy}
        onClick={() => void loadAllBatch()}
        className="rounded bg-emerald-600 px-3 py-1.5 font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
      >
        프로젝트키 전체 불러오기
      </button>

      <label className="ml-1 inline-flex cursor-pointer items-center gap-1.5 select-none">
        <input
          type="checkbox"
          checked={autoSaveEnabled}
          onChange={(e) => setAutoSaveEnabled(e.target.checked)}
          className="h-3.5 w-3.5 rounded accent-blue-500"
        />
        <span>구글 드라이브 오토세이브</span>
      </label>

      <span className="ml-auto text-slate-400">{status}</span>
    </div>
  );
}
