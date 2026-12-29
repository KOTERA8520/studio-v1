'use client';

import React, { useEffect, useState } from 'react';
import {
  FREE_PLATFORM_DISCLAIMER,
  FREE_VIDEO_PLATFORMS,
  VIDEO_DIRECT_PAUSED_NOTICE,
  type GeneratedClipPrompt,
} from './shortformConfig';

interface FreeGuideModalProps {
  isOpen: boolean;
  initialPlatformId?: string;
  selectedClip: GeneratedClipPrompt | null;
  onClose: () => void;
}

export function ShortformFreeGuideModal({
  isOpen,
  initialPlatformId,
  selectedClip,
  onClose,
}: FreeGuideModalProps) {
  const [activePlatformId, setActivePlatformId] = useState<string>(
    initialPlatformId || FREE_VIDEO_PLATFORMS[0].id,
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (isOpen && initialPlatformId) {
      setActivePlatformId(initialPlatformId);
    }
  }, [isOpen, initialPlatformId]);

  if (!isOpen) return null;

  const activePlatform =
    FREE_VIDEO_PLATFORMS.find((p) => p.id === activePlatformId) ||
    FREE_VIDEO_PLATFORMS[0];

  const handleCopy = async () => {
    if (!selectedClip?.flowPromptEn) return;
    try {
      await navigator.clipboard.writeText(selectedClip.flowPromptEn);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
    >
      {/* flex-col 대신 space-y + overflow-y-auto로 변경해 탭 찌그러짐 원천 차단 */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-3xl space-y-3.5 overflow-y-auto rounded-xl border border-emerald-500/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        {/* 헤더 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-emerald-300">
              🎁 무료 숏폼 영상 제작 가이드 ({FREE_VIDEO_PLATFORMS.length}종 자유 선택)
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              생성된 6개 프롬프트와 캐릭터 4종 통합 시트를 원하는 무료 플랫폼에 올려 제작하세요.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 text-sm font-bold text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        {/* 고정 면책 안내 문구 */}
        <div className="rounded-lg border border-amber-500/50 bg-amber-950/30 px-3 py-2 text-[11px] leading-relaxed text-amber-100">
          ※ {FREE_PLATFORM_DISCLAIMER}
        </div>

        {/* 플랫폼 선택 탭 (찌그러짐 방지: shrink-0 + whitespace-nowrap + flex-wrap) */}
        <div className="flex shrink-0 flex-wrap items-center gap-2 pt-0.5">
          {FREE_VIDEO_PLATFORMS.map((p, idx) => {
            const active = p.id === activePlatform.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setActivePlatformId(p.id)}
                className={`shrink-0 whitespace-nowrap rounded-lg border px-4 py-2 text-xs font-extrabold transition ${
                  active
                    ? 'border-emerald-400 bg-emerald-600/25 text-emerald-100 shadow ring-1 ring-emerald-400/50'
                    : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500 hover:text-white'
                }`}
              >
                {idx + 1}. {p.name}
              </button>
            );
          })}
        </div>

        {/* 선택된 플랫폼 상세 카드 */}
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-extrabold text-white">
                  {activePlatform.name}
                </span>
                <span className="rounded border border-emerald-600/60 bg-emerald-950/70 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                  {activePlatform.badge}
                </span>
                {activePlatform.variableBadge && (
                  <span className="rounded border border-amber-500/70 bg-amber-950/70 px-2 py-0.5 text-[10px] font-extrabold text-amber-200">
                    {activePlatform.variableBadge}
                  </span>
                )}
              </div>
              <div className="mt-1 text-[11px] text-amber-200">
                무료 한도: {activePlatform.dailyLimit}
              </div>
            </div>
            <a
              href={activePlatform.url}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 whitespace-nowrap rounded-lg bg-emerald-500 px-3.5 py-2 text-[11px] font-extrabold text-slate-950 hover:bg-emerald-400"
            >
              {activePlatform.name} 열기 ↗
            </a>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-3 py-2 text-[11px] text-slate-200">
            <strong className="text-cyan-300">핵심 모델:</strong> {activePlatform.models}
          </div>

          {/* 3종 통일 5열 표 (모델 | 해상도·길이 | 소모 크레딧 | 일일/월간 한도 | 비고) */}
          <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-900/50">
            <table className="w-full text-left text-[11px]">
              <thead className="border-b border-slate-800 bg-slate-900 text-slate-300">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2">모델</th>
                  <th className="whitespace-nowrap px-3 py-2">해상도 · 길이</th>
                  <th className="whitespace-nowrap px-3 py-2">소모 크레딧</th>
                  <th className="whitespace-nowrap px-3 py-2">일일 무료 한도</th>
                  <th className="whitespace-nowrap px-3 py-2">비고</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800 text-slate-200">
                {activePlatform.tableRows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-800/40">
                    <td className="whitespace-nowrap px-3 py-2 font-bold text-white">
                      {row.model}
                    </td>
                    <td className="px-3 py-2">{row.spec}</td>
                    <td className="px-3 py-2 font-semibold text-amber-200">{row.cost}</td>
                    <td className="px-3 py-2 font-bold text-emerald-300">{row.dailyLimit}</td>
                    <td className="px-3 py-2 text-slate-300">{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 실전 4단계 */}
          <div className="space-y-1.5 rounded-lg border border-cyan-800/60 bg-cyan-950/25 p-3 text-[11px] leading-relaxed text-cyan-100">
            <div className="font-bold text-cyan-300">📌 실전 제작 4단계 ({activePlatform.name})</div>
            <ol className="list-decimal space-y-1 pl-4">
              {activePlatform.steps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ol>
          </div>

          {/* 유의사항 */}
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/25 px-3 py-2 text-[11px] leading-relaxed text-rose-100">
            <strong className="text-rose-300">⚠️ 주의사항:</strong> {activePlatform.caution}
          </div>
        </div>

        {/* 현재 선택 프롬프트 복사 영역 */}
        {selectedClip && (
          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-purple-300">
                현재 선택: 클립 #{selectedClip.clipNumber} ({selectedClip.timeRange})
              </span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="rounded bg-purple-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-purple-500"
              >
                {copied ? '✓ 복사 완료' : '📋 영문 프롬프트 복사'}
              </button>
            </div>
            <div className="max-h-24 overflow-y-auto rounded border border-slate-800 bg-slate-900 p-2 text-[11px] text-slate-300">
              {selectedClip.flowPromptEn}
            </div>
          </div>
        )}

        {/* 하단 액션 */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-2">
          <a
            href={activePlatform.url}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white transition hover:bg-emerald-500"
          >
            {activePlatform.name} 바로가기 →
          </a>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            닫기
          </button>
        </div>
      </div>
    </div>
  );
}

interface VideoPausedModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFreeGuide: () => void;
}

export function ShortformVideoPausedModal({
  isOpen,
  onClose,
  onOpenFreeGuide,
}: VideoPausedModalProps) {
  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md space-y-4 rounded-xl border border-cyan-500/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <h3 className="text-base font-extrabold text-cyan-300">
            ℹ️ 동영상 직접 생성 보류 안내 (0원)
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-bold text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>
        <p className="rounded-lg border border-cyan-500/30 bg-cyan-950/30 p-3.5 text-xs font-semibold leading-relaxed text-cyan-100">
          {VIDEO_DIRECT_PAUSED_NOTICE}
        </p>
        <div className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 px-3 py-2 text-[11px] font-bold text-emerald-300">
          ✓ 유료 영상 API 호출 0회 · 엔스 차감 0원 보장
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={onOpenFreeGuide}
            className="w-full rounded-lg bg-emerald-500 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-emerald-400"
          >
            무료 숏폼 제작 가이드 ({FREE_VIDEO_PLATFORMS.length}종) 보기
          </button>
          <button
            type="button"
            onClick={onClose}
            className="w-full rounded-lg bg-slate-800 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            확인
          </button>
        </div>
      </div>
    </div>
  );
}