'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ModelTier } from '@/types/studio';
import {
  DEFAULT_VIDEO_STYLE_ID,
  FREE_VIDEO_PLATFORMS,
  MIN_REQUIRED_WEBTOON_CUTS,
  PROMPT_TIER_SPECS,
  SHORTFORM_CLIP_COUNT,
  VIDEO_STYLE_GROUPS,
  getVideoStyleById,
  loadSavedShortformPrompts,
  loadSavedVideoStyleId,
  loadStage2Bundle,
  saveShortformPrompts,
  saveVideoStyleId,
  type GeneratedClipPrompt,
  type Stage2Bundle,
} from './shortformConfig';
import {
  ShortformFreeGuideModal,
  ShortformVideoPausedModal,
} from './ShortformGuideModals';
import { ShortformPublishModal } from './ShortformPublishModal';
import {
  copyCharacterMasterSheetToClipboard,
  downloadCharacterMasterSheet,
} from './characterSheetExport';

export interface ShortformChapterPromptsRecord {
  clips: GeneratedClipPrompt[];
  confirmed?: boolean;
  confirmedAt?: string;
  updatedAt?: string;
}

interface ShortformStudioPanelProps {
  projectTitle: string;
  chapterNumber: number;
  totalChapters?: number;
  globalTier: ModelTier;
  balanceEns: number;
  driveConnected: boolean;
  isChairman?: boolean;
  layoutMode?: 'SINGLE' | 'SPLIT_2' | 'SPLIT_3';
  novelContent: string;
  worldviewText: string;
  characterText: string;
  shortformPromptsEntry?: ShortformChapterPromptsRecord | null;
  allChaptersPromptsMap?: Record<number, ShortformChapterPromptsRecord>;
  onChangeChapter?: (nextChapter: number) => void;
  onSaveChapterPrompts?: (
    chapterNum: number,
    clips: GeneratedClipPrompt[],
    confirmed: boolean,
  ) => void;
  onEnsChange?: (nextBalance: number, nextEarned: number, canUseUltra: boolean) => void;
  onNeedEnsCharge?: (msg?: string) => void;
  onSaveToDrive?: () => void;
  onNotice?: (msg: string) => void;
  onCoverImagesChange?: (images: string[]) => void;
}

export function ShortformStudioPanel({
  projectTitle,
  chapterNumber,
  totalChapters = 30,
  globalTier,
  balanceEns,
  driveConnected,
  isChairman = false,
  layoutMode = 'SINGLE',
  novelContent,
  worldviewText,
  characterText,
  shortformPromptsEntry = null,
  allChaptersPromptsMap = {},
  onChangeChapter,
  onSaveChapterPrompts,
  onEnsChange,
  onNeedEnsCharge,
  onSaveToDrive,
  onNotice,
  onCoverImagesChange,
}: ShortformStudioPanelProps) {
  const tierSpec = PROMPT_TIER_SPECS[globalTier];

  const [bundle, setBundle] = useState<Stage2Bundle>({
    scenarioTitle: '',
    frames: [],
    completedCutCount: 0,
    scenarioCuts: [],
    characters: [],
    source: 'empty',
  });
  const [loadingBundle, setLoadingBundle] = useState(false);

  const [selectedVideoStyleId, setSelectedVideoStyleId] = useState<string>(DEFAULT_VIDEO_STYLE_ID);
  const selectedVideoStyle = useMemo(
    () => getVideoStyleById(selectedVideoStyleId),
    [selectedVideoStyleId],
  );

  const [clips, setClips] = useState<GeneratedClipPrompt[]>([]);
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [selectedClipNum, setSelectedClipNum] = useState<number>(1);
  const [isGeneratingPrompts, setIsGeneratingPrompts] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [copyrightChoice, setCopyrightChoice] = useState<'UNSELECTED' | 'YES' | 'NO'>('UNSELECTED');

  const [freeGuideOpen, setFreeGuideOpen] = useState(false);
  const [freeGuideInitialId, setFreeGuideInitialId] = useState<string>(FREE_VIDEO_PLATFORMS[0].id);
  const [videoPausedOpen, setVideoPausedOpen] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);

  const [guideMenuOpen, setGuideMenuOpen] = useState(false);
  const [siteMenuOpen, setSiteMenuOpen] = useState(false);
  const guideMenuRef = useRef<HTMLDivElement | null>(null);
  const siteMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (guideMenuRef.current && !guideMenuRef.current.contains(e.target as Node)) {
        setGuideMenuOpen(false);
      }
      if (siteMenuRef.current && !siteMenuRef.current.contains(e.target as Node)) {
        setSiteMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const isWebtoonComplete = bundle.completedCutCount >= MIN_REQUIRED_WEBTOON_CUTS;
  const canGeneratePrompts = isWebtoonComplete && !isGeneratingPrompts;

  const refreshStage2 = async () => {
    setLoadingBundle(true);
    try {
      const next = await loadStage2Bundle(projectTitle, chapterNumber);
      setBundle(next);
    } finally {
      setLoadingBundle(false);
    }
  };

  useEffect(() => {
    void refreshStage2();
    setSelectedVideoStyleId(loadSavedVideoStyleId(projectTitle, chapterNumber));
  }, [projectTitle, chapterNumber]);

  useEffect(() => {
    const imgs: string[] = [];
    for (const f of bundle.frames) {
      if (f?.imageUrl && !imgs.includes(f.imageUrl)) {
        imgs.push(f.imageUrl);
      }
    }
    onCoverImagesChange?.(imgs.slice(0, 15));
  }, [bundle.frames]);

  useEffect(() => {
    if (shortformPromptsEntry && Array.isArray(shortformPromptsEntry.clips) && shortformPromptsEntry.clips.length > 0) {
      setClips(shortformPromptsEntry.clips);
      setIsConfirmed(Boolean(shortformPromptsEntry.confirmed));
      setSelectedClipNum(shortformPromptsEntry.clips[0]?.clipNumber || 1);
      saveShortformPrompts(projectTitle, chapterNumber, shortformPromptsEntry.clips);
    } else {
      const saved = loadSavedShortformPrompts(projectTitle, chapterNumber);
      setClips(saved);
      setIsConfirmed(false);
      setSelectedClipNum(saved[0]?.clipNumber || 1);
    }
    setStatusMessage('');
  }, [projectTitle, chapterNumber, shortformPromptsEntry]);

  const selectedClip = useMemo(
    () => clips.find((c) => c.clipNumber === selectedClipNum) || clips[0] || null,
    [clips, selectedClipNum],
  );

  const openFreeGuideFor = (platformId: string) => {
    setFreeGuideInitialId(platformId);
    setGuideMenuOpen(false);
    setFreeGuideOpen(true);
  };

  const handleVideoStyleChange = (nextStyleId: string) => {
    setSelectedVideoStyleId(nextStyleId);
    saveVideoStyleId(projectTitle, chapterNumber, nextStyleId);
  };

  const handleCopyText = async (key: string, text: string, label: string) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      onNotice?.(`${label} 복사 완료! 무료 제작 사이트에 그대로 붙여넣으세요.`);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1600);
    } catch {
      onNotice?.('클립보드 복사에 실패했습니다. 텍스트를 선택해 복사해 주세요.');
    }
  };

  const handleCopyAllPrompts = () => {
    if (clips.length === 0) return;
    const text = clips
      .map(
        (c) =>
          `=== 클립 #${c.clipNumber} (${c.timeRange}) · ${c.title} ===\n[동영상 모드] ${c.videoStyleLabel || selectedVideoStyle.label}\n[참조 캐릭터] ${c.refCharacterNames.join(', ') || '없음'}\n[영문 프롬프트]\n${c.flowPromptEn}\n[한글 연출]\n${c.flowPromptKo}\n[대사] ${c.dialogue || '-'}\n[오디오] ${c.audioNote}`,
      )
      .join('\n\n');
    void handleCopyText('ALL', text, '6클립 전체 프롬프트');
  };

  const handleDownloadRefSheet = (charName: string, sheetLabel: string, src: string) => {
    if (!src) return;
    const a = document.createElement('a');
    a.href = src;
    a.download = `${projectTitle}_${charName}_${sheetLabel}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onNotice?.(`[${charName} · ${sheetLabel}] 참조 이미지를 저장했습니다.`);
  };

  const handleConfirmChapterPrompts = () => {
    if (clips.length === 0) {
      setStatusMessage('먼저 6클립 프롬프트를 생성해 주세요.');
      return;
    }
    setIsConfirmed(true);
    saveShortformPrompts(projectTitle, chapterNumber, clips);
    onSaveChapterPrompts?.(chapterNumber, clips, true);
    const msg = `✓ 제${chapterNumber}장 숏폼 프롬프트(6클립)가 확정되었습니다. 구글 드라이브 저장·불러오기 시 원격지에서도 그대로 복원됩니다.`;
    setStatusMessage(msg);
    onNotice?.(msg);
  };

  const handleOpenPublishWithCopyrightCheck = () => {
    if (copyrightChoice === 'NO') {
      const msg =
        "외부에서 불러온 동영상(숏폼) 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다.";
      setStatusMessage(msg);
      onNotice?.(msg);
      return;
    }
    setPublishModalOpen(true);
  };

  const handleGenerateSixPrompts = async () => {
    if (isGeneratingPrompts) return;

    if (!driveConnected && !isChairman) {
      onNotice?.('상단 [스튜디오 작업실 입장하기]로 로그인한 뒤 이용해 주세요.');
      return;
    }

    if (!isWebtoonComplete) {
      setStatusMessage(
        `제${chapterNumber}장 웹툰 15컷이 완성되어야 프롬프트를 생성할 수 있습니다. (현재 ${bundle.completedCutCount}/${MIN_REQUIRED_WEBTOON_CUTS}컷)`,
      );
      return;
    }

    if (typeof window !== 'undefined') {
      const ok = window.confirm(
        `제${chapterNumber}장 숏폼 6클립 프롬프트를 생성하시겠습니까?\n\n• 동영상 모드(전 클립 통일): ${selectedVideoStyle.label}\n• 적용 티어: ${tierSpec.tier} (${tierSpec.engineLabel})\n• 차감 엔스: ${tierSpec.costEns}엔스 (시나리오 생성 단가 동일)\n• 현재 잔액: ${balanceEns.toLocaleString()}엔스 → 예상 잔액: ${(balanceEns - tierSpec.costEns).toLocaleString()}엔스\n• 참조 순서: ① 웹소설 전문 → ② 세계관·캐릭터 → ③ 시나리오 5컷`,
      );
      if (!ok) return;
    }

    setIsGeneratingPrompts(true);
    setStatusMessage(
      `[${selectedVideoStyle.label}] 모드로 6클립 프롬프트 생성 중... (${tierSpec.tier} · ${tierSpec.costEns}엔스)`,
    );

    try {
      const res = await fetch('/api/shortform-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          tier: globalTier,
          projectTitle,
          chapterNumber,
          completedCutCount: bundle.completedCutCount,
          videoStyleId: selectedVideoStyle.id,
          videoStyleLabel: selectedVideoStyle.label,
          videoStyleDesc: selectedVideoStyle.descKo,
          videoStylePromptEn: selectedVideoStyle.promptEn,
          videoStyleAntiDriftEn: selectedVideoStyle.antiDriftEn,
          novelContent,
          worldviewText,
          characterText,
          scenarioCuts: bundle.scenarioCuts,
          refCharacterNames: bundle.characters.map((c) => c.name),
        }),
      });

      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        clips?: GeneratedClipPrompt[];
        costEns?: number;
        chargedEns?: number;
        balanceEns?: number | null;
        earnedEns?: number | null;
        canUseUltra?: boolean;
        modelUsed?: string;
        code?: string;
        error?: string;
      } | null;

      if (typeof json?.balanceEns === 'number') {
        onEnsChange?.(
          json.balanceEns,
          typeof json.earnedEns === 'number' ? json.earnedEns : 0,
          Boolean(json.canUseUltra),
        );
      }

      if (!res.ok || !json?.success || !Array.isArray(json.clips)) {
        const errMsg = json?.error || `프롬프트 생성 실패 (HTTP ${res.status})`;
        setStatusMessage(errMsg);
        if (res.status === 402 || json?.code === 'INSUFFICIENT_ENS') {
          onNeedEnsCharge?.(errMsg);
        }
        return;
      }

      setClips(json.clips);
      setIsConfirmed(false);
      setSelectedClipNum(json.clips[0]?.clipNumber || 1);
      saveShortformPrompts(projectTitle, chapterNumber, json.clips);
      onSaveChapterPrompts?.(chapterNumber, json.clips, false);
      const okMsg = `✓ 제${chapterNumber}장 [${selectedVideoStyle.label}] 6클립 프롬프트 생성 완료! (${json.modelUsed || tierSpec.engineLabel} · ${json.chargedEns ?? 0}엔스 차감)`;
      setStatusMessage(okMsg);
      onNotice?.(okMsg);
    } catch (err) {
      setStatusMessage(
        err instanceof Error ? err.message : '프롬프트 생성 서버 통신 오류',
      );
    } finally {
      setIsGeneratingPrompts(false);
    }
  };

  const mainGridClass =
    layoutMode === 'SPLIT_3'
      ? 'grid-cols-1'
      : layoutMode === 'SPLIT_2'
        ? 'grid-cols-1'
        : 'grid-cols-1 xl:grid-cols-[270px_minmax(0,1fr)]';

  return (
    <div className="flex flex-col space-y-3 rounded-lg border border-slate-800 bg-slate-900 p-3 text-slate-100 sm:p-4">
      {/* ① 상단 상태·장 이동·생성·확정·출판 컨트롤 바 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 pb-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-purple-400">
              3단계: 숏폼 프롬프트·영상 스튜디오 (제{chapterNumber}장)
            </h2>
            <span className={`rounded border px-2 py-0.5 text-[11px] font-bold ${tierSpec.badgeClass}`}>
              {tierSpec.tier} · 프롬프트 {SHORTFORM_CLIP_COUNT}개 일괄 {tierSpec.costEns}엔스
            </span>
            <span
              className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                isWebtoonComplete
                  ? 'border-emerald-500/70 bg-emerald-950/70 text-emerald-300'
                  : 'border-rose-500/70 bg-rose-950/60 text-rose-200'
              }`}
            >
              {isWebtoonComplete
                ? `✓ 웹툰 완성 ${bundle.completedCutCount}/${MIN_REQUIRED_WEBTOON_CUTS}컷`
                : `🔒 웹툰 미완성 ${bundle.completedCutCount}/${MIN_REQUIRED_WEBTOON_CUTS}컷`}
            </span>
            {isConfirmed && (
              <span className="rounded border border-amber-400/70 bg-amber-950/70 px-2 py-0.5 text-[10px] font-extrabold text-amber-200">
                ✓ 제{chapterNumber}장 확정됨
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <button
              type="button"
              disabled={chapterNumber <= 1}
              onClick={() => onChangeChapter?.(chapterNumber - 1)}
              className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              ◀ 이전 장
            </button>
            <select
              value={chapterNumber}
              onChange={(e) => onChangeChapter?.(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 font-semibold text-slate-100"
            >
              {Array.from({ length: totalChapters }, (_, i) => i + 1).map((num) => {
                const entry = allChaptersPromptsMap[num];
                const tag = entry?.confirmed
                  ? ' (확정)'
                  : entry?.clips?.length
                    ? ' (생성됨)'
                    : '';
                return (
                  <option key={num} value={num}>
                    제{num}장{tag}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              disabled={chapterNumber >= totalChapters}
              onClick={() => onChangeChapter?.(chapterNumber + 1)}
              className="rounded bg-slate-800 px-2 py-1 text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              다음 장 ▶
            </button>
            <span className="ml-1 text-[10px] text-slate-400">
              참조: ① 웹소설({novelContent.length.toLocaleString()}자) → ② 세계관·캐릭터 → ③ 시나리오({bundle.scenarioCuts.length}컷)
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={loadingBundle}
            onClick={() => void refreshStage2()}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            {loadingBundle ? '불러오는 중...' : '2단계 15컷 새로고침'}
          </button>

          <div ref={guideMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setGuideMenuOpen((p) => !p);
                setSiteMenuOpen(false);
              }}
              className="rounded-lg border border-emerald-500/70 bg-emerald-950/70 px-3 py-1.5 text-[11px] font-extrabold text-emerald-200 hover:bg-emerald-900"
            >
              🎁 숏폼 무료제작 방법 ▾
            </button>
            {guideMenuOpen && (
              <div className="absolute right-0 z-40 mt-1 max-h-60 w-56 overflow-y-auto rounded-xl border border-emerald-500/60 bg-slate-950 p-1 shadow-2xl">
                {FREE_VIDEO_PLATFORMS.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openFreeGuideFor(p.id)}
                    className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left transition hover:bg-emerald-950/80"
                  >
                    <span className="text-[11px] font-extrabold text-white">
                      {idx + 1}. {p.name}
                    </span>
                    <span className="text-[10px] text-emerald-300">{p.badge}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={!canGeneratePrompts}
            onClick={() => void handleGenerateSixPrompts()}
            title={
              isWebtoonComplete
                ? `6클립 프롬프트 생성 (${tierSpec.costEns}엔스)`
                : `제${chapterNumber}장 웹툰 15컷을 먼저 완성해 주세요.`
            }
            className="rounded-lg bg-purple-600 px-3 py-1.5 text-[11px] font-extrabold text-white shadow transition hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isGeneratingPrompts
              ? '6클립 생성 중...'
              : `6클립 프롬프트 생성 (${tierSpec.costEns}엔스)`}
          </button>
          <button
            type="button"
            disabled={clips.length === 0}
            onClick={handleConfirmChapterPrompts}
            className={`rounded-lg px-3 py-1.5 text-[11px] font-extrabold transition disabled:opacity-40 ${
              isConfirmed
                ? 'border border-emerald-400 bg-emerald-700 text-emerald-100'
                : 'bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            {isConfirmed ? `✓ 제${chapterNumber}장 확정 완료` : `제${chapterNumber}장 프롬프트 확정`}
          </button>
          <button
            type="button"
            onClick={handleOpenPublishWithCopyrightCheck}
            className="rounded-lg border border-amber-400/80 bg-amber-500 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 shadow transition hover:bg-amber-400"
          >
            📤 숏폼 출판하기 (300엔스)
          </button>
          <button
            type="button"
            onClick={() => setVideoPausedOpen(true)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:border-cyan-500 hover:text-cyan-200"
            title="유료 영상 API 직접 호출은 현재 보류(0원 방어) 상태입니다."
          >
            직접 생성 (보류·0원)
          </button>
        </div>
      </div>

      {/* ★ 동영상 시각 모드 선택 바 (4대 계열 · 15종 · 2단계 웹툰 화풍과 독립 통일) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-purple-500/60 bg-purple-950/25 px-3 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          <span className="shrink-0 font-extrabold text-purple-300">
            🎨 동영상 모드 선택 (전 클립 통일):
          </span>
          <select
            value={selectedVideoStyleId}
            onChange={(e) => handleVideoStyleChange(e.target.value)}
            className="min-w-[240px] max-w-full rounded-lg border border-purple-400/70 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-white"
          >
            {VIDEO_STYLE_GROUPS.map((group) => (
              <optgroup key={group.category} label={group.category}>
                {group.items.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="text-[11px] text-purple-100 leading-snug">
          <span className="rounded bg-purple-900/70 px-1.5 py-0.5 text-[10px] font-bold text-purple-200 mr-1.5">
            {selectedVideoStyle.category}
          </span>
          {selectedVideoStyle.descKo}
        </div>
      </div>

      {/* 미완성 잠금 안내 배너 */}
      {!isWebtoonComplete && (
        <div className="rounded-lg border border-amber-500/60 bg-amber-950/35 px-3 py-2 text-xs text-amber-100">
          ⚠️ <strong>제{chapterNumber}장 웹툰 15컷이 완성되어야 동영상 6클립 프롬프트 생성이 열립니다.</strong>{' '}
          (현재 {bundle.completedCutCount}/{MIN_REQUIRED_WEBTOON_CUTS}컷 · 2단계에서 컷을 완성하신 뒤 [2단계 15컷 새로고침]을 눌러 주세요.)
        </div>
      )}

      {statusMessage && (
        <div className="rounded-lg border border-cyan-700/60 bg-cyan-950/30 px-3 py-2 text-xs font-semibold text-cyan-200">
          {statusMessage}
        </div>
      )}

      {/* ② 완성 웹툰 15컷 미리보기 + 캐릭터 레지스트리 4종 통합 시트 */}
      <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-950/90 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-bold text-blue-300">
            🖼️ 제{chapterNumber}장 웹툰 보드 ({bundle.completedCutCount}/{MIN_REQUIRED_WEBTOON_CUTS}컷)
            {bundle.scenarioTitle ? ` · ${bundle.scenarioTitle}` : ''}
          </span>
          <span className="text-[10px] text-slate-400">
            데이터 출처: {bundle.source === 'local' ? '브라우저 금고' : bundle.source === 'cloud' ? '계정 클라우드 금고' : '없음'}
          </span>
        </div>

        {bundle.frames.length === 0 ? (
          <div className="rounded border border-dashed border-slate-800 py-5 text-center text-[11px] text-slate-500">
            아직 제{chapterNumber}장 웹툰 컷이 없습니다. 2단계 웹툰 스튜디오에서 15컷을 완성해 주세요.
          </div>
        ) : (
          <div className="grid grid-cols-5 gap-1.5 sm:grid-cols-10 xl:grid-cols-[repeat(15,minmax(0,1fr))]">
            {bundle.frames.map((frame) => (
              <div
                key={`${frame.cutIndex}-${frame.slotIndex}`}
                className={`overflow-hidden rounded border bg-slate-900 ${
                  frame.imageUrl ? 'border-emerald-700/70' : 'border-slate-800 border-dashed'
                }`}
                title={frame.caption || frame.label}
              >
                <div className="relative aspect-[9/16] w-full bg-slate-950">
                  {frame.imageUrl ? (
                    <img
                      src={frame.imageUrl}
                      alt={frame.label}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full items-center justify-center text-[9px] text-slate-600">
                      빈칸
                    </div>
                  )}
                </div>
                <div className="truncate bg-slate-950/90 px-1 py-0.5 text-center text-[9px] text-slate-300">
                  {frame.cutIndex}-{frame.slotIndex + 1}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="border-t border-slate-800 pt-2.5">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-bold text-indigo-300">
              👤 캐릭터 레지스트리 참조 파일 ({bundle.characters.length}명) — [📦 4종 1장 저장]으로 인물당 1장씩만 올리세요!
            </span>

            <div ref={siteMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setSiteMenuOpen((p) => !p);
                  setGuideMenuOpen(false);
                }}
                className="rounded border border-emerald-600/70 bg-emerald-950/70 px-2.5 py-1 text-[10px] font-extrabold text-emerald-200 hover:bg-emerald-900"
              >
                ↗ 무료제작 사이트 바로가기 ▾
              </button>
              {siteMenuOpen && (
                <div className="absolute right-0 z-40 mt-1 max-h-60 w-56 overflow-y-auto rounded-xl border border-emerald-500/60 bg-slate-950 p-1 shadow-2xl">
                  {FREE_VIDEO_PLATFORMS.map((p, idx) => (
                    <a
                      key={p.id}
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setSiteMenuOpen(false)}
                      className="flex w-full flex-col rounded-lg px-2.5 py-2 text-left transition hover:bg-emerald-950/80"
                    >
                      <span className="text-[11px] font-extrabold text-white">
                        {idx + 1}. {p.name} ↗
                      </span>
                      <span className="text-[10px] text-emerald-300">{p.badge}</span>
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>

          {bundle.characters.length === 0 ? (
            <div className="text-[11px] text-slate-500">
              등록된 캐릭터 시트가 없습니다. 2단계 캐릭터 레지스트리에서 얼굴 정면·전신 시트를 확정하면 여기 자동으로 뜹니다.
            </div>
          ) : (
            <div className="flex gap-2 overflow-x-auto pb-1">
              {bundle.characters.map((ch) => (
                <div
                  key={ch.id}
                  className="shrink-0 space-y-1.5 rounded-lg border border-slate-800 bg-slate-900 p-2 text-[10px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-white">
                      {ch.name} {ch.role ? <span className="font-normal text-slate-400">({ch.role})</span> : null}
                    </div>
                    {ch.sheets.length > 0 && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await downloadCharacterMasterSheet(projectTitle, ch.name, ch.sheets);
                              const msg = `[${ch.name}] 4종 통합 시트 1장 PNG 저장 완료!`;
                              setStatusMessage(msg);
                              onNotice?.(msg);
                            } catch (err) {
                              setStatusMessage(
                                err instanceof Error ? err.message : '통합 시트 저장 실패',
                              );
                            }
                          }}
                          className="rounded border border-emerald-500/70 bg-emerald-950/70 px-1.5 py-0.5 text-[9px] font-bold text-emerald-200 hover:bg-emerald-900"
                        >
                          📦 4종 1장 저장
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await copyCharacterMasterSheetToClipboard(
                                ch.name,
                                ch.sheets,
                              );
                              const msg =
                                res === 'COPIED'
                                  ? `[${ch.name}] 4종 통합 시트 복사 완료! Ctrl+V로 붙여넣으세요.`
                                  : `[${ch.name}] 브라우저 보안 정책으로 파일로 저장되었습니다.`;
                              setStatusMessage(msg);
                              onNotice?.(msg);
                            } catch (err) {
                              setStatusMessage(
                                err instanceof Error ? err.message : '통합 시트 복사 실패',
                              );
                            }
                          }}
                          className="rounded border border-cyan-500/70 bg-cyan-950/70 px-1.5 py-0.5 text-[9px] font-bold text-cyan-200 hover:bg-cyan-900"
                        >
                          📋 1장 복사
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex gap-1.5">
                    {ch.sheets.length === 0 ? (
                      <span className="text-slate-500">이미지 없음</span>
                    ) : (
                      ch.sheets.map((sh) => (
                        <button
                          key={`${ch.id}-${sh.key}`}
                          type="button"
                          onClick={() => handleDownloadRefSheet(ch.name, sh.label, sh.imageUrl)}
                          title={`클릭하여 [${ch.name} ${sh.label}] 개별 참조 이미지 다운로드`}
                          className="group flex flex-col items-center gap-0.5"
                        >
                          <img
                            src={sh.imageUrl}
                            alt={`${ch.name} ${sh.label}`}
                            className="h-14 w-11 rounded border border-slate-700 object-cover group-hover:border-emerald-400"
                          />
                          <span className="text-[9px] text-slate-300 group-hover:text-emerald-300">
                            {sh.label} ⬇
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ③ 6클립(10초 x 6개) 프롬프트 제작 & 복사 워크스페이스 */}
      <div className={`grid gap-3 ${mainGridClass}`}>
        <aside className="flex flex-col space-y-2 rounded-lg border border-slate-800 bg-slate-950/90 p-2.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5 text-[11px]">
            <span className="font-bold text-purple-300">
              6클립 목록 (10초 × 6개)
            </span>
            {clips.length > 0 && (
              <button
                type="button"
                onClick={handleCopyAllPrompts}
                className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-cyan-200 hover:bg-slate-700"
              >
                {copiedKey === 'ALL' ? '✓ 복사됨' : '전체 복사'}
              </button>
            )}
          </div>

          {clips.length === 0 ? (
            <div className="py-8 text-center text-[11px] text-slate-500">
              위에서 <strong>동영상 모드</strong>를 고른 뒤 [6클립 프롬프트 생성] 버튼을 누르세요.
            </div>
          ) : (
            <div className="space-y-1.5">
              {clips.map((c) => {
                const active = selectedClip?.clipNumber === c.clipNumber;
                return (
                  <div
                    key={c.clipNumber}
                    onClick={() => setSelectedClipNum(c.clipNumber)}
                    className={`cursor-pointer rounded-lg border p-2 text-xs transition ${
                      active
                        ? 'border-purple-400 bg-purple-950/40 ring-1 ring-purple-400/50'
                        : 'border-slate-800 bg-slate-900/80 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-bold text-slate-100">
                        클립 #{c.clipNumber} ({c.timeRange})
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleCopyText(
                            `EN-${c.clipNumber}`,
                            c.flowPromptEn,
                            `클립 #${c.clipNumber} 영문 프롬프트`,
                          );
                        }}
                        className="rounded bg-purple-700/80 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-purple-600"
                      >
                        {copiedKey === `EN-${c.clipNumber}` ? '✓' : '복사'}
                      </button>
                    </div>
                    <div className="mt-0.5 truncate text-[10px] text-purple-200">{c.title}</div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>

        <div className="flex flex-col space-y-3 rounded-lg border border-slate-800 bg-slate-950/90 p-3 text-xs">
          {!selectedClip ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 py-12 text-center">
              <div className="text-3xl">🎬</div>
              <p className="max-w-md text-xs leading-relaxed text-slate-300">
                현재 선택 모드: <strong className="text-purple-300">{selectedVideoStyle.label}</strong>
                <br />
                웹툰 화풍과 무관하게 6개 전 클립을 선택한 동영상 모드로 통일해 생성합니다.
              </p>
              <div className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-[11px] text-slate-400">
                현재 잔액: <strong className="text-emerald-300">{balanceEns.toLocaleString()}엔스</strong> ·
                프롬프트 6개 생성 비용: <strong className="text-amber-300">{tierSpec.costEns}엔스 ({tierSpec.tier})</strong>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={!canGeneratePrompts}
                  onClick={() => void handleGenerateSixPrompts()}
                  className="rounded-lg bg-purple-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-purple-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  6클립 프롬프트 생성 ({tierSpec.costEns}엔스)
                </button>
                <button
                  type="button"
                  onClick={handleOpenPublishWithCopyrightCheck}
                  className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                >
                  📤 완성 영상 출판하기 (300엔스)
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-extrabold text-purple-300">
                      클립 #{selectedClip.clipNumber} ({selectedClip.timeRange}) · {selectedClip.title}
                    </h3>
                    {selectedClip.videoStyleLabel && (
                      <span className="rounded border border-purple-500/60 bg-purple-950/70 px-2 py-0.5 text-[10px] font-bold text-purple-200">
                        {selectedClip.videoStyleLabel}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    첨부 권장 캐릭터:{' '}
                    <span className="font-semibold text-amber-200">
                      {selectedClip.refCharacterNames.join(', ') || '위 레지스트리 참고'}
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        `EN-${selectedClip.clipNumber}`,
                        selectedClip.flowPromptEn,
                        `클립 #${selectedClip.clipNumber} 영문 프롬프트`,
                      )
                    }
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 text-[11px] font-extrabold text-slate-950 hover:bg-emerald-400"
                  >
                    {copiedKey === `EN-${selectedClip.clipNumber}`
                      ? '✓ 영문 복사됨!'
                      : '📋 영문 프롬프트 복사'}
                  </button>
                  <button
                    type="button"
                    disabled={!driveConnected}
                    onClick={() => onSaveToDrive?.()}
                    className="rounded-lg border border-indigo-600/70 bg-indigo-950/80 px-3 py-1.5 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-900 disabled:opacity-40"
                  >
                    드라이브 저장
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-[11px] font-bold text-emerald-300">
                  무료 영상 사이트 붙여넣기용 영문 프롬프트 (선택 동영상 모드 통일 반영됨)
                </div>
                <textarea
                  rows={5}
                  value={selectedClip.flowPromptEn}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setClips((prev) => {
                      const updated = prev.map((c) =>
                        c.clipNumber === selectedClip.clipNumber
                          ? { ...c, flowPromptEn: nextVal }
                          : c,
                      );
                      setIsConfirmed(false);
                      saveShortformPrompts(projectTitle, chapterNumber, updated);
                      onSaveChapterPrompts?.(chapterNumber, updated, false);
                      return updated;
                    });
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 text-xs leading-relaxed text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-cyan-300">
                    한국어 연출 설명
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyText(
                        `KO-${selectedClip.clipNumber}`,
                        selectedClip.flowPromptKo,
                        `클립 #${selectedClip.clipNumber} 한글 연출`,
                      )
                    }
                    className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-slate-700"
                  >
                    {copiedKey === `KO-${selectedClip.clipNumber}` ? '✓ 복사됨' : '한글 복사'}
                  </button>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap">
                  {selectedClip.flowPromptKo}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-[11px]">
                <div className="rounded-lg border border-slate-800 bg-slate-900 p-2">
                  <div className="font-bold text-amber-300">대사 / 내레이션</div>
                  <div className="mt-1 text-slate-200">{selectedClip.dialogue || '-'}</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900 p-2">
                  <div className="font-bold text-sky-300">카메라 워킹</div>
                  <div className="mt-1 text-slate-200">{selectedClip.cameraGuide}</div>
                </div>
                <div className="rounded-lg border border-slate-800 bg-slate-900 p-2">
                  <div className="font-bold text-indigo-300">🔊 기본 내장 오디오</div>
                  <div className="mt-1 text-slate-200">{selectedClip.audioNote}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-700/60 bg-emerald-950/30 p-3">
                <div className="text-[11px] text-emerald-100">
                  {isConfirmed
                    ? `✓ 제${chapterNumber}장 6클립 프롬프트가 확정되어 구글 드라이브 저장 대상에 반영되었습니다.`
                    : `6클립 프롬프트를 확인하셨으면 아래 [확정하기]를 눌러 원격지에서도 불러올 수 있도록 고정해 주세요.`}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmChapterPrompts}
                    className={`rounded-lg px-4 py-2 text-xs font-extrabold shadow transition ${
                      isConfirmed
                        ? 'border border-emerald-400 bg-emerald-700 text-emerald-100'
                        : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    }`}
                  >
                    {isConfirmed
                      ? `✓ 제${chapterNumber}장 확정 완료`
                      : `✓ 제${chapterNumber}장 프롬프트 확정하기`}
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenPublishWithCopyrightCheck}
                    className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow hover:bg-amber-400"
                  >
                    📤 숏폼 출판하기 (300엔스)
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ④ 외부 동영상(숏폼) 저작권 책임 확인 */}
      <div className="space-y-2 rounded-lg border border-amber-800/60 bg-slate-950 p-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-bold text-amber-300">
            🛡️ 외부에서 불러온 동영상(숏폼) 저작권 책임 확인
          </div>
          {copyrightChoice === 'YES' && (
            <span className="rounded border border-emerald-700 bg-emerald-950 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
              ✓ 책임 확인 동의됨
            </span>
          )}
        </div>
        <p className="text-[11px] leading-relaxed text-slate-300">
          외부에서 불러온 동영상(숏폼)의 저작권 및 법적 책임은 이용자 본인에게 있음을 확인합니다.
        </p>
        <div className="flex flex-wrap items-center gap-4 pt-1">
          <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-emerald-200">
            <input
              type="checkbox"
              checked={copyrightChoice === 'YES'}
              onChange={(e) => {
                setCopyrightChoice(e.target.checked ? 'YES' : 'UNSELECTED');
              }}
              className="h-4 w-4 accent-emerald-500"
            />
            <span>예 (책임 확인 및 동의)</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-rose-200">
            <input
              type="checkbox"
              checked={copyrightChoice === 'NO'}
              onChange={(e) => {
                if (e.target.checked) {
                  setCopyrightChoice('NO');
                  const msg =
                    "외부에서 불러온 동영상(숏폼)의 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다.";
                  setStatusMessage(msg);
                  onNotice?.(msg);
                } else {
                  setCopyrightChoice('UNSELECTED');
                }
              }}
              className="h-4 w-4 accent-rose-500"
            />
            <span>아니오</span>
          </label>
          <button
            type="button"
            onClick={handleOpenPublishWithCopyrightCheck}
            className="rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-extrabold text-slate-950 hover:bg-amber-400"
          >
            📤 외부 완성 영상 불러오기 · 출판 (300엔스)
          </button>
        </div>
      </div>

      <ShortformFreeGuideModal
        isOpen={freeGuideOpen}
        initialPlatformId={freeGuideInitialId}
        selectedClip={selectedClip}
        onClose={() => setFreeGuideOpen(false)}
      />

      <ShortformVideoPausedModal
        isOpen={videoPausedOpen}
        onClose={() => setVideoPausedOpen(false)}
        onOpenFreeGuide={() => openFreeGuideFor(FREE_VIDEO_PLATFORMS[0].id)}
      />

      <ShortformPublishModal
        isOpen={publishModalOpen}
        projectTitle={projectTitle}
        chapterNumber={chapterNumber}
        driveConnected={driveConnected}
        copyrightChoice={copyrightChoice}
        onChangeCopyrightChoice={setCopyrightChoice}
        defaultSummaryText={
          clips.length > 0
            ? clips.map((c) => `${c.clipNumber}. ${c.title} (${c.timeRange})`).join('\n')
            : ''
        }
        onClose={() => setPublishModalOpen(false)}
        onPublished={(msg) => {
          setStatusMessage(msg);
          onNotice?.(msg);
        }}
      />
    </div>
  );
}