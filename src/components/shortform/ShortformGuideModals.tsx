'use client';

import React, { useState } from 'react';
import {
  ENGINE_UPGRADING_NOTICE,
  FREE_GUIDE_ROWS,
  GOOGLE_FLOW_URL,
  type ShortformTierSpec,
} from './shortformConfig';

interface CostWarningModalProps {
  isOpen: boolean;
  isBatch: boolean;
  clipLabel: string;
  tierSpec: ShortformTierSpec;
  expectedCostEns: number;
  balanceEns: number;
  onClose: () => void;
  onOpenFreeGuide: () => void;
  onProceedAnyway: () => void;
}

export function ShortformCostWarningModal({
  isOpen,
  isBatch,
  clipLabel,
  tierSpec,
  expectedCostEns,
  balanceEns,
  onClose,
  onOpenFreeGuide,
  onProceedAnyway,
}: CostWarningModalProps) {
  if (!isOpen) return null;
  const afterBalance = balanceEns - expectedCostEns;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg space-y-4 rounded-xl border border-amber-500/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-amber-300">
              ⚠️ 고비용 동영상 생성 알림
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {isBatch ? '6클립 일괄 생성' : `${clipLabel} 단일 생성`} · {tierSpec.label} ({tierSpec.resolution})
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

        <div className="space-y-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-3.5 text-xs leading-relaxed text-rose-100">
          <p className="font-bold">
            유료 API로 직접 동영상을 생성하면 <span className="text-amber-300">{expectedCostEns.toLocaleString()}엔스 ({(expectedCostEns / 1000).toLocaleString()}천원)</span>의 상당한 비용이 소모됩니다.
          </p>
          <p className="text-[11px] text-rose-200/90">
            같은 50초(10초 × 5개) 분량도 외부 무료 웹서비스를 활용하면 비용 0원으로 제작할 수 있습니다. 진행하시기 전에 무료 제작 방법을 먼저 확인해 보시겠습니까?
          </p>
        </div>

        <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
          <div className="flex justify-between">
            <span className="text-slate-400">현재 잔액</span>
            <span className="font-mono font-bold text-slate-200">
              {balanceEns.toLocaleString()}엔스
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">예상 차감 엔스</span>
            <span className="font-mono font-bold text-rose-300">
              -{expectedCostEns.toLocaleString()}엔스
            </span>
          </div>
          <div className="flex justify-between border-t border-slate-800 pt-1.5">
            <span className="text-slate-400">생성 후 예상 잔액</span>
            <span className="font-mono font-bold text-emerald-300">
              {afterBalance.toLocaleString()}엔스
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={onOpenFreeGuide}
            className="w-full rounded-lg bg-emerald-500 py-3 text-xs font-extrabold text-slate-950 shadow transition hover:bg-emerald-400"
          >
            🎁 무료로 동영상 생성하는 방법 보기 (0원 · 50초 제작)
          </button>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onProceedAnyway}
              className="rounded-lg border border-purple-500/60 bg-purple-950/70 py-2.5 text-xs font-bold text-purple-200 transition hover:bg-purple-900"
            >
              그래도 진행하기
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-slate-800 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-slate-700"
            >
              취소
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface FreeGuideModalProps {
  isOpen: boolean;
  clipLabel: string;
  motionPrompt: string;
  onClose: () => void;
}

export function ShortformFreeGuideModal({
  isOpen,
  clipLabel,
  motionPrompt,
  onClose,
}: FreeGuideModalProps) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(motionPrompt);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard error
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
              🎁 Google Flow 무료 숏폼 동영상 제작 가이드 (0원)
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-400">
              구독 여부와 관계없이 모든 계정에 매일 50크레딧이 제공됩니다.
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
                <th className="px-3 py-2">일일 무료 제작량</th>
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
          <div className="font-bold text-cyan-300">📌 무료 제작 핵심 팁</div>
          <ul className="list-disc space-y-1 pl-4">
            <li>
              <strong>갱신 주기:</strong> 첫 생성 실행 시점 기준 24시간마다 50크레딧이 다시 충전됩니다. (미사용분 이월 불가)
            </li>
            <li>
              <strong>피크타임 회피:</strong> 무료 사용자는 <strong>한국 시간 밤 11시~새벽 2시</strong>(UTC 오후 2시~5시)에 영상 생성이 제한될 수 있으므로 낮·저녁 시간대 이용을 권장합니다.
            </li>
            <li>
              <strong>무료 병합 완성:</strong> 10초 클립 5개(총 50초)를 만든 뒤 캡컷 등 무료 편집기에서 전환 효과를 넣어 1편의 숏폼으로 합치시면 됩니다.
            </li>
          </ul>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-purple-300">
              현재 선택된 프롬프트 ({clipLabel})
            </span>
            <button
              type="button"
              onClick={() => void handleCopyPrompt()}
              className="rounded bg-purple-600 px-3 py-1 text-[11px] font-bold text-white transition hover:bg-purple-500"
            >
              {copied ? '✓ 복사 완료!' : '📋 프롬프트 복사'}
            </button>
          </div>
          <div className="max-h-24 overflow-y-auto rounded border border-slate-800 bg-slate-900 p-2 text-[11px] leading-relaxed text-slate-300">
            {motionPrompt || '프롬프트를 먼저 입력해 주세요.'}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-2">
          <a
            href={GOOGLE_FLOW_URL}
            target="_blank"
            rel="noreferrer"
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white transition hover:bg-emerald-500"
          >
            Google Flow 바로가기 →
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

interface EngineNoticeModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenFreeGuide: () => void;
}

export function ShortformEngineNoticeModal({
  isOpen,
  onClose,
  onOpenFreeGuide,
}: EngineNoticeModalProps) {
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
            ℹ️ 안내 말씀 (엔스 차감 0원)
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
          {ENGINE_UPGRADING_NOTICE}
        </p>

        <div className="rounded-lg border border-emerald-700/50 bg-emerald-950/30 px-3 py-2 text-[11px] font-bold text-emerald-300">
          ✓ 실제 외부 API 호출 0회 · 엔스 잔액 차감 0원 확인됨
        </div>

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={onOpenFreeGuide}
            className="w-full rounded-lg bg-emerald-500 py-2.5 text-xs font-extrabold text-slate-950 transition hover:bg-emerald-400"
          >
            무료로 동영상 생성하는 방법 보기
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