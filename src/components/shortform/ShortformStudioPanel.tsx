'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { ModelTier, StoryboardItem } from '@/types/studio';
import {
  SHORTFORM_BATCH_COUNT,
  SHORTFORM_TIER_SPECS,
  loadClipsFromStage2,
  type ShortformClipItem,
  type VideoResolution,
} from './shortformConfig';
import {
  ShortformCostWarningModal,
  ShortformEngineNoticeModal,
  ShortformFreeGuideModal,
} from './ShortformGuideModals';

interface ShortformStudioPanelProps {
  projectTitle: string;
  chapterNumber: number;
  globalTier: ModelTier;
  balanceEns: number;
  driveConnected: boolean;
  layoutMode?: 'SINGLE' | 'SPLIT_2' | 'SPLIT_3';
  legacyStoryboards?: StoryboardItem[];
  onRefreshBalance?: () => void;
  onSaveToDrive?: () => void;
  onNotice?: (message: string) => void;
}

const STATUS_BADGE_MAP: Record<
  ShortformClipItem['status'],
  { label: string; className: string }
> = {
  IDLE: { label: '대기', className: 'bg-slate-800 text-slate-300' },
  GENERATING: { label: '생성중', className: 'bg-amber-950 text-amber-300' },
  COMPLETED: { label: '완료', className: 'bg-emerald-950 text-emerald-300' },
  REFUNDED: { label: '실패·환불됨', className: 'bg-rose-950 text-rose-300' },
};

export function ShortformStudioPanel({
  projectTitle,
  chapterNumber,
  globalTier,
  balanceEns,
  driveConnected,
  layoutMode = 'SINGLE',
  legacyStoryboards = [],
  onRefreshBalance,
  onSaveToDrive,
  onNotice,
}: ShortformStudioPanelProps) {
  const tierSpec = SHORTFORM_TIER_SPECS[globalTier];

  const [clips, setClips] = useState<ShortformClipItem[]>([]);
  const [selectedClipId, setSelectedClipId] = useState<string>('');
  const [resolution, setResolution] = useState<VideoResolution>(tierSpec.resolution);
  const [durationSec, setDurationSec] = useState<number>(tierSpec.defaultDuration);
  const [isLoadingClips, setIsLoadingClips] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  // 모달 상태
  const [warningModal, setWarningModal] = useState<{ open: boolean; isBatch: boolean }>({
    open: false,
    isBatch: false,
  });
  const [freeGuideOpen, setFreeGuideOpen] = useState(false);
  const [engineNoticeOpen, setEngineNoticeOpen] = useState(false);

  const reloadStage2Clips = async () => {
    setIsLoadingClips(true);
    try {
      const next = await loadClipsFromStage2(
        projectTitle,
        chapterNumber,
        tierSpec,
        legacyStoryboards,
      );
      setClips(next);
      setSelectedClipId((prev) =>
        next.some((c) => c.id === prev) ? prev : next[0]?.id || '',
      );
    } finally {
      setIsLoadingClips(false);
    }
  };

  useEffect(() => {
    void reloadStage2Clips();
  }, [projectTitle, chapterNumber]);

  // 상단 FLASH / PRO / ULTRA 스위치 실시간 동기화
  useEffect(() => {
    setResolution(tierSpec.resolution);
    setDurationSec(tierSpec.defaultDuration);
    setClips((prev) =>
      prev.map((c) => ({
        ...c,
        resolution: tierSpec.resolution,
        durationSec:
          tierSpec.resolution === '360p'
            ? Math.min(10, Math.max(3, c.durationSec || tierSpec.defaultDuration))
            : tierSpec.defaultDuration,
      })),
    );
  }, [globalTier, tierSpec.resolution, tierSpec.defaultDuration]);

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) || clips[0] || null,
    [clips, selectedClipId],
  );

  // 생성 중 경과 시간 타이머(실제 표시용)
  useEffect(() => {
    if (selectedClip?.status !== 'GENERATING') {
      setElapsedSec(0);
      return;
    }
    const timer = window.setInterval(() => setElapsedSec((prev) => prev + 1), 1000);
    return () => window.clearInterval(timer);
  }, [selectedClip?.status]);

  const singleCostEns = tierSpec.costEns;
  const batchCostEns = tierSpec.costEns * SHORTFORM_BATCH_COUNT;
  const is360p = resolution === '360p';

  const handleResolutionChange = (nextRes: VideoResolution) => {
    setResolution(nextRes);
    const nextDur = nextRes === '360p' && durationSec > 10 ? 10 : durationSec;
    setDurationSec(nextDur);
    if (selectedClip) {
      setClips((prev) =>
        prev.map((c) =>
          c.id === selectedClip.id ? { ...c, resolution: nextRes, durationSec: nextDur } : c,
        ),
      );
    }
  };

  const handleDurationChange = (nextDur: number) => {
    const safeDur = is360p ? Math.min(10, Math.max(3, nextDur)) : Math.min(15, Math.max(3, nextDur));
    setDurationSec(safeDur);
    if (selectedClip) {
      setClips((prev) =>
        prev.map((c) => (c.id === selectedClip.id ? { ...c, durationSec: safeDur } : c)),
      );
    }
  };

  const handlePromptChange = (text: string) => {
    if (!selectedClip) return;
    setClips((prev) =>
      prev.map((c) => (c.id === selectedClip.id ? { ...c, motionPrompt: text } : c)),
    );
  };

  const handleDeleteClip = (clipId: string) => {
    setClips((prev) => {
      if (prev.length <= 1) return prev;
      const filtered = prev.filter((c) => c.id !== clipId);
      if (selectedClipId === clipId) {
        setSelectedClipId(filtered[0]?.id || '');
      }
      return filtered;
    });
  };

  const handleOpenWarning = (isBatch: boolean) => {
    if (isSubmitting) return;
    if (is360p && durationSec > 10) {
      onNotice?.('360p 해상도는 최대 10초까지만 선택할 수 있습니다. (15초 요청 차단)');
      return;
    }
    setWarningModal({ open: true, isBatch });
  };

  const handleProceedWithoutCharge = () => {
    setIsSubmitting(true);
    setWarningModal({ open: false, isBatch: false });
    // 실제 유료 API 실호출 및 엔스 차감 0원 영구 보장
    setEngineNoticeOpen(true);
    onRefreshBalance?.();
    onNotice?.('엔스는 차감되지 않았습니다(0원). 무료 제작 가이드를 이용해 보세요.');
    window.setTimeout(() => setIsSubmitting(false), 300);
  };

  const handleCopyPrompt = async () => {
    if (!selectedClip?.motionPrompt) return;
    try {
      await navigator.clipboard.writeText(selectedClip.motionPrompt);
      setCopiedPrompt(true);
      onNotice?.(`${selectedClip.sceneLabel} 모션 프롬프트가 복사되었습니다.`);
      window.setTimeout(() => setCopiedPrompt(false), 1600);
    } catch {
      onNotice?.('클립보드 복사에 실패했습니다. 직접 선택해 복사해 주세요.');
    }
  };

  const innerGridClass =
    layoutMode === 'SPLIT_3'
      ? 'grid-cols-1'
      : layoutMode === 'SPLIT_2'
        ? 'grid-cols-1'
        : 'grid-cols-1 xl:grid-cols-[270px_minmax(0,1fr)_320px]';

  return (
    <div className="flex flex-col space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-3 text-slate-100 sm:p-4">
      {/* ① 상단 상태·생성 컨트롤 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 pb-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-purple-400">
              3단계: 숏폼영상 스튜디오 ({selectedClip?.sceneLabel || '컷 #1'})
            </h2>
            <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${tierSpec.badgeColor}`}>
              {tierSpec.label} · {resolution} · {durationSec}초 · {singleCostEns.toLocaleString()}엔스
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
              {SHORTFORM_BATCH_COUNT}클립 x {durationSec}초
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            프로젝트: <span className="font-semibold text-slate-200">{projectTitle}</span> (제{chapterNumber}장) · 상단 FLASH / PRO / ULTRA 선택값과 실시간 연동
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void reloadStage2Clips()}
            disabled={isLoadingClips}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
          >
            {isLoadingClips ? '불러오는 중...' : '2단계 컷 불러오기'}
          </button>
          <button
            type="button"
            onClick={() => setFreeGuideOpen(true)}
            className="rounded-lg border border-emerald-500/70 bg-emerald-950/70 px-3 py-1.5 text-[11px] font-extrabold text-emerald-200 transition hover:bg-emerald-900"
          >
            🎁 무료 제작 방법 (0원)
          </button>
          <button
            type="button"
            disabled={isSubmitting || !selectedClip}
            onClick={() => handleOpenWarning(false)}
            className="rounded-lg bg-purple-600 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-purple-500 disabled:opacity-40"
          >
            선택 컷 영상 생성 ({singleCostEns.toLocaleString()}엔스)
          </button>
          <button
            type="button"
            disabled={isSubmitting || clips.length === 0}
            onClick={() => handleOpenWarning(true)}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-indigo-500 disabled:opacity-40"
          >
            6클립 일괄 생성 ({batchCostEns.toLocaleString()}엔스)
          </button>
        </div>
      </div>

      {/* 4대 패널 본문 */}
      <div className={`grid gap-3 ${innerGridClass}`}>
        {/* ② 좌측: 소스 컷 선택 & 클립 리스트 */}
        <aside className="flex flex-col space-y-2 rounded-lg border border-slate-800 bg-slate-950/90 p-2.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 text-[11px]">
            <span className="font-bold text-purple-300">
              소스 컷 & 클립 ({clips.length}개)
            </span>
            <span className="text-[10px] text-slate-400">6클립 기준</span>
          </div>

          <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
            {clips.map((clip) => {
              const active = selectedClip?.id === clip.id;
              const badge = STATUS_BADGE_MAP[clip.status];
              return (
                <div
                  key={clip.id}
                  onClick={() => setSelectedClipId(clip.id)}
                  className={`cursor-pointer rounded-lg border p-2 text-xs transition ${
                    active
                      ? 'border-purple-400 bg-purple-950/40 ring-1 ring-purple-400/50'
                      : 'border-slate-800 bg-slate-900/80 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <div className="relative h-16 w-11 shrink-0 overflow-hidden rounded border border-slate-700 bg-slate-950">
                      {clip.thumbnailUrl ? (
                        <img
                          src={clip.thumbnailUrl}
                          alt={clip.sceneLabel}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-[10px] font-bold text-slate-500">
                          #{clip.clipNumber}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate font-bold text-slate-100">
                          {clip.sceneLabel}
                        </span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}>
                          {badge.label}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {clip.durationSec}s · {clip.resolution}
                      </div>
                      <p className="line-clamp-1 text-[10px] text-slate-400">
                        {clip.dialogue || clip.motionPrompt}
                      </p>
                      <div className="flex items-center gap-1 pt-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                          }}
                          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200 hover:bg-slate-700"
                          title="선택/재생"
                        >
                          ▶
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedClipId(clip.id);
                            handleOpenWarning(false);
                          }}
                          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-purple-200 hover:bg-slate-700"
                          title="재생성"
                        >
                          ↻
                        </button>
                        <button
                          type="button"
                          disabled={clips.length <= 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteClip(clip.id);
                          }}
                          className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-950 disabled:opacity-30"
                          title="삭제"
                        >
                          🗑
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* ③ 중앙: 9:16 숏폼 영상 프리뷰 플레이어 */}
        <div className="flex flex-col items-center justify-between space-y-3 rounded-lg border border-slate-800 bg-slate-950/90 p-3">
          <div className="flex w-full items-center justify-between text-[11px] text-slate-400">
            <span className="font-bold text-slate-200">
              9:16 프리뷰 · {selectedClip?.sceneLabel || '컷 #1'}
            </span>
            <span>
              {resolution} · {durationSec}초
            </span>
          </div>

          <div className="relative flex aspect-[9/16] w-full max-w-[270px] items-center justify-center overflow-hidden rounded-xl border border-slate-700 bg-black shadow-xl">
            {selectedClip?.videoUrl ? (
              <video
                src={selectedClip.videoUrl}
                controls
                playsInline
                className="h-full w-full object-contain"
              />
            ) : selectedClip?.status === 'GENERATING' ? (
              <div className="space-y-2 p-4 text-center">
                <div className="text-2xl animate-pulse">🎬</div>
                <div className="text-xs font-bold text-amber-300">
                  영상 생성 중... ({elapsedSec}초)
                </div>
              </div>
            ) : (
              <div className="relative flex h-full w-full flex-col items-center justify-center p-4 text-center">
                {selectedClip?.thumbnailUrl && (
                  <img
                    src={selectedClip.thumbnailUrl}
                    alt={selectedClip.sceneLabel}
                    className="absolute inset-0 h-full w-full object-cover opacity-30"
                  />
                )}
                <div className="relative z-10 space-y-3 rounded-lg border border-slate-700/70 bg-slate-950/85 p-3.5 backdrop-blur">
                  <div className="text-2xl">🎞️</div>
                  <p className="text-[11px] leading-relaxed text-slate-200">
                    좌측에서 웹툰 컷을 선택하거나 프롬프트를 입력해 생성하세요.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFreeGuideOpen(true)}
                      className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 hover:bg-emerald-400"
                    >
                      무료로 만들기 (0원 가이드)
                    </button>
                    <button
                      type="button"
                      disabled={isSubmitting || !selectedClip}
                      onClick={() => handleOpenWarning(false)}
                      className="rounded-lg border border-purple-500/70 bg-purple-950/80 px-3 py-1.5 text-[11px] font-bold text-purple-200 hover:bg-purple-900 disabled:opacity-40"
                    >
                      선택 컷 생성 ({singleCostEns.toLocaleString()}엔스)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="grid w-full grid-cols-3 gap-1.5 text-[11px]">
            <button
              type="button"
              disabled={!selectedClip?.videoUrl}
              onClick={() => {
                if (!selectedClip?.videoUrl) return;
                const a = document.createElement('a');
                a.href = selectedClip.videoUrl;
                a.download = `${projectTitle}_${selectedClip.sceneLabel}.mp4`;
                a.click();
              }}
              className="rounded-lg border border-slate-700 bg-slate-800 py-1.5 font-semibold text-slate-200 transition hover:bg-slate-700 disabled:opacity-40"
            >
              다운로드(MP4)
            </button>
            <button
              type="button"
              disabled={!driveConnected}
              onClick={() => onSaveToDrive?.()}
              className="rounded-lg border border-indigo-700/70 bg-indigo-950/80 py-1.5 font-semibold text-indigo-200 transition hover:bg-indigo-900 disabled:opacity-40"
            >
              드라이브 저장
            </button>
            <button
              type="button"
              disabled={isSubmitting || !selectedClip}
              onClick={() => handleOpenWarning(false)}
              className="rounded-lg border border-purple-600/70 bg-purple-950/80 py-1.5 font-semibold text-purple-200 transition hover:bg-purple-900 disabled:opacity-40"
            >
              재생성
            </button>
          </div>
        </div>

        {/* ④ 우측: 모션·프롬프트 & 오디오 설정 패널 */}
        <aside className="flex flex-col space-y-3 rounded-lg border border-slate-800 bg-slate-950/90 p-3 text-xs">
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
            <span className="font-bold text-cyan-300">
              모션·프롬프트 & 설정
            </span>
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-cyan-200 hover:bg-slate-700"
            >
              {copiedPrompt ? '✓ 복사됨' : '프롬프트 복사'}
            </button>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] text-slate-400">
              모션 / 연출 프롬프트 (한국어 · 영어 입력 가능)
            </label>
            <textarea
              rows={5}
              value={selectedClip?.motionPrompt || ''}
              onChange={(e) => handlePromptChange(e.target.value)}
              placeholder="웹툰 컷의 대사·카메라 움직임·표정 변화를 입력하세요."
              className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2 text-[11px] leading-relaxed text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-300">해상도</span>
              <div className="flex gap-1">
                {(['360p', '720p'] as VideoResolution[]).map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => handleResolutionChange(res)}
                    className={`rounded border px-2.5 py-1 text-[10px] font-bold transition ${
                      resolution === res
                        ? 'border-purple-400 bg-purple-600/30 text-purple-100'
                        : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    {res}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-300">영상 길이</span>
                <span className="font-mono font-bold text-emerald-300">{durationSec}초</span>
              </div>
              <input
                type="range"
                min={3}
                max={is360p ? 10 : 15}
                step={1}
                value={durationSec}
                onChange={(e) => handleDurationChange(Number(e.target.value))}
                className="w-full accent-purple-500"
              />
              <div className="grid grid-cols-3 gap-1 pt-0.5 text-[10px]">
                {[5, 10, 15].map((sec) => {
                  const disabled15 = is360p && sec === 15;
                  return (
                    <button
                      key={sec}
                      type="button"
                      disabled={disabled15}
                      onClick={() => handleDurationChange(sec)}
                      className={`rounded border py-1 font-bold transition ${
                        disabled15
                          ? 'cursor-not-allowed border-slate-800 bg-slate-950 text-slate-600 line-through'
                          : durationSec === sec
                            ? 'border-emerald-400 bg-emerald-600/25 text-emerald-200'
                            : 'border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
                      }`}
                    >
                      {sec}초
                    </button>
                  );
                })}
              </div>
              {is360p && (
                <p className="pt-1 text-[10px] font-semibold text-amber-300">
                  ※ 360p 해상도는 3~10초만 허용됩니다. (15초 요청 차단)
                </p>
              )}
            </div>
          </div>

          {/* 오디오 고정 안내 배지 (무음 옵션 미노출) */}
          <div className="flex items-center gap-2 rounded-lg border border-indigo-700/60 bg-indigo-950/40 px-2.5 py-2 text-[11px] font-semibold text-indigo-200">
            <span>🔊</span>
            <span>기본 내장 오디오 포함 생성</span>
          </div>

          {/* 과금 확인 영역 */}
          <div className="space-y-1.5 rounded-lg border border-amber-600/50 bg-slate-900 p-2.5 text-[11px]">
            <div className="font-bold text-amber-300">과금 확인 ({tierSpec.label})</div>
            <div className="flex justify-between">
              <span className="text-slate-400">현재 잔액</span>
              <span className="font-mono font-bold text-slate-100">
                {balanceEns.toLocaleString()}엔스
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">차감 예정 엔스 (1클립)</span>
              <span className="font-mono font-bold text-rose-300">
                -{singleCostEns.toLocaleString()}엔스
              </span>
            </div>
            <div className="flex justify-between border-t border-slate-800 pt-1">
              <span className="text-slate-400">생성 후 예상 잔액</span>
              <span className="font-mono font-bold text-emerald-300">
                {(balanceEns - singleCostEns).toLocaleString()}엔스
              </span>
            </div>
            <div className="text-[10px] text-slate-400">
              * 6클립 일괄 기준: {batchCostEns.toLocaleString()}엔스 ({(batchCostEns / 1000).toLocaleString()}천원)
            </div>
          </div>
        </aside>
      </div>

      <ShortformCostWarningModal
        isOpen={warningModal.open}
        isBatch={warningModal.isBatch}
        clipLabel={selectedClip?.sceneLabel || '컷 #1'}
        tierSpec={tierSpec}
        expectedCostEns={warningModal.isBatch ? batchCostEns : singleCostEns}
        balanceEns={balanceEns}
        onClose={() => setWarningModal({ open: false, isBatch: false })}
        onOpenFreeGuide={() => {
          setWarningModal({ open: false, isBatch: false });
          setFreeGuideOpen(true);
        }}
        onProceedAnyway={handleProceedWithoutCharge}
      />

      <ShortformFreeGuideModal
        isOpen={freeGuideOpen}
        clipLabel={selectedClip?.sceneLabel || '컷 #1'}
        motionPrompt={selectedClip?.motionPrompt || ''}
        onClose={() => setFreeGuideOpen(false)}
      />

      <ShortformEngineNoticeModal
        isOpen={engineNoticeOpen}
        onClose={() => setEngineNoticeOpen(false)}
        onOpenFreeGuide={() => {
          setEngineNoticeOpen(false);
          setFreeGuideOpen(true);
        }}
      />
    </div>
  );
}