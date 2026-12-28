'use client';

import React, { useState } from 'react';
import {
  FREE_GUIDE_ROWS,
  GOOGLE_FLOW_URL,
  VIDEO_DIRECT_PAUSED_NOTICE,
  type GeneratedClipPrompt,
} from './shortformConfig';

interface FreeGuideModalProps {
  isOpen: boolean;
  selectedClip: GeneratedClipPrompt | null;
  onClose: () => void;
}

export function ShortformFreeGuideModal({
  isOpen,
  selectedClip,
  onClose,
}: FreeGuideModalProps) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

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
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-4 overflow-y-auto rounded-xl border border-emerald-500/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-emerald-300">
              🎁 Google Flow 무료 제작 가이드 (매일 50크레딧 · 0원)
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              생성된 6개 프롬프트와 캐릭터 레지스트리 참조 이미지를 세트 그대로 붙여넣으세요.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-bold text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950">
          <table className="w-full text-left text-[11px]">
            <thead className="border-b border-slate-800 bg-slate-900 text-slate-300">
              <tr>
                <th className="px-3 py-2">모델</th>
                <th className="px-3 py-2">해상도 · 길이</th>
                <th className="px-3 py-2">소모 크레딧</th>
                <th className="px-3 py-2">일일 무료 한도</th>
                <th className="px-3 py-2">비고</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800 text-slate-200">
              {FREE_GUIDE_ROWS.map((row, idx) => (
                <tr key={idx}>
                  <td className="px-3 py-2 font-semibold text-white">{row.model}</td>
                  <td className="px-3 py-2">{row.spec}</td>
                  <td className="px-3 py-2 text-amber-200">{row.cost}</td>
                  <td className="px-3 py-2 font-bold text-emerald-300">{row.dailyLimit}</td>
                  <td className="px-3 py-2 text-slate-400">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-1.5 rounded-lg border border-cyan-800/60 bg-cyan-950/30 p-3 text-[11px] leading-relaxed text-cyan-100">
          <div className="font-bold text-cyan-300">📌 실전 제작 4단계</div>
          <ol className="list-decimal space-y-1 pl-4">
            <li>
              <strong>캐릭터 이미지 첨부:</strong> 화면의 캐릭터 레지스트리 4종 시트(얼굴 정면 우선)를 다운로드해 Google Flow 참조 이미지로 함께 등록합니다.
            </li>
            <li>
              <strong>프롬프트 순차 입력:</strong> 클립 <strong>#1 ~ #5</strong>(10초 × 5개 = 총 50초)를 순서대로 복사·붙여넣기합니다. <strong>6번 클립</strong>은 익일 갱신된 50크레딧으로 완성할 수 있습니다.
            </li>
            <li>
              <strong>피크타임 회피:</strong> 무료 계정은 <strong>한국 시간 밤 11시~새벽 2시</strong>(UTC 오후 2시~5시)에 생성이 제한될 수 있으며, 첫 생성 시점 기준 24시간 뒤 재충전됩니다(이월 불가).
            </li>
            <li>
              <strong>무료 병합 완성:</strong> 생성된 클립들을 캡컷 등 무료 편집기에서 전환 효과를 넣어 1편의 숏폼으로 완성합니다.
            </li>
          </ol>
        </div>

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

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-2">
          <a
            href={GOOGLE_FLOW_URL}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white transition hover:bg-emerald-500"
          >
            Google Flow 열기 →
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
            Google Flow 무료 제작 가이드 보기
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