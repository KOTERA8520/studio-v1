'use client';

import React, { useState } from 'react';

interface EnsChargeModalProps {
  isOpen: boolean;
  onClose: () => void;
  email: string;
  balanceEns: number;
  earnedEns: number;
  ultraMinBalance: number;
  chargeFormUrl: string;
  onConverted: (nextBalance: number, nextEarned: number) => void;
}

const CHARGE_PRESETS = [
  { label: '1천원', ens: '1,000엔스', desc: '체험·소량 충전' },
  { label: '5천원', ens: '5,000엔스', desc: '웹툰·소설 집중 제작' },
  { label: '1만원', ens: '10,000엔스', desc: '울트라 모드 입장 가능' },
  { label: '기타', ens: '1천원 ~ 10만원', desc: '원하는 금액 직접 기재' },
];

export function EnsChargeModal({
  isOpen,
  onClose,
  email,
  balanceEns,
  earnedEns,
  ultraMinBalance,
  chargeFormUrl,
  onConverted,
}: EnsChargeModalProps) {
  const [convertAmount, setConvertAmount] = useState('');
  const [converting, setConverting] = useState(false);
  const [notice, setNotice] = useState('');

  if (!isOpen) return null;

  const shortfall = Math.max(0, ultraMinBalance - balanceEns);

  const handleConvert = async () => {
    const amount = Math.trunc(Number(convertAmount || earnedEns));
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice('전환할 수익 엔스 정수를 입력해 주세요.');
      return;
    }
    setConverting(true);
    setNotice('');
    try {
      const res = await fetch('/api/ens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'CONVERT_EARNED', amount }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        balanceEns?: number;
        earnedEns?: number;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '전환에 실패했습니다.');
      }
      onConverted(json.balanceEns ?? balanceEns, json.earnedEns ?? earnedEns);
      setConvertAmount('');
      setNotice(`✓ ${amount.toLocaleString()}엔스를 충전 엔스로 전환했습니다.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : '전환 오류');
    } finally {
      setConverting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg space-y-4 rounded-xl border border-amber-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-amber-300">💎 엔스(ENS) 포인트 지갑 및 충전</h3>
            <p className="text-[11px] text-slate-400">
              {email ? `로그인 계정: ${email}` : '구글 드라이브 연결 후 자동 연동됩니다.'}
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

        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-3">
            <div className="text-[11px] text-slate-400">현재 충전 엔스</div>
            <div className="mt-1 text-lg font-extrabold text-emerald-300">
              {balanceEns.toLocaleString()} <span className="text-xs font-semibold">엔스</span>
            </div>
            <div className="text-[10px] text-slate-400">1원 = 1엔스 (부가세 포함)</div>
          </div>
          <div className="rounded-lg border border-cyan-500/40 bg-slate-950 p-3">
            <div className="text-[11px] text-slate-400">저자 수익 엔스 (50% 적립)</div>
            <div className="mt-1 text-lg font-extrabold text-cyan-300">
              {earnedEns.toLocaleString()} <span className="text-xs font-semibold">엔스</span>
            </div>
            <div className="text-[10px] text-slate-400">제작비 전환 또는 정산용</div>
          </div>
        </div>

        <div className="rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-2 text-[11px]">
          {shortfall === 0 ? (
            <span className="font-semibold text-emerald-300">
              ✓ 울트라 모드 이용 가능 (보유 기준 {ultraMinBalance.toLocaleString()}엔스 충족)
            </span>
          ) : (
            <span className="font-semibold text-amber-200">
              울트라 모드 이용까지 {shortfall.toLocaleString()}엔스({shortfall.toLocaleString()}원) 부족합니다.
            </span>
          )}
        </div>

        <div className="space-y-2">
          <div className="text-xs font-bold text-slate-200">충전 단위 안내 (현금 무통장 · 결제선생 카드결제)</div>
          <div className="grid grid-cols-2 gap-2">
            {CHARGE_PRESETS.map((item) => (
              <div
                key={item.label}
                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2"
              >
                <div className="text-xs font-bold text-white">{item.label}</div>
                <div className="text-[11px] font-semibold text-amber-300">{item.ens}</div>
                <div className="text-[10px] text-slate-400">{item.desc}</div>
              </div>
            ))}
          </div>
          <a
            href={chargeFormUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1 flex w-full items-center justify-center rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 transition hover:bg-amber-400"
          >
            충전 신청서 열기 (무통장 / 카드결제) →
          </a>
        </div>

        {earnedEns > 0 && (
          <div className="space-y-2 border-t border-slate-800 pt-3">
            <div className="text-xs font-semibold text-cyan-300">저자 수익 → 충전 엔스 전환</div>
            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                max={earnedEns}
                value={convertAmount}
                onChange={(e) => setConvertAmount(e.target.value)}
                placeholder={`최대 ${earnedEns.toLocaleString()}엔스`}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                disabled={converting}
                onClick={() => void handleConvert()}
                className="rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {converting ? '전환 중...' : '전환하기'}
              </button>
            </div>
          </div>
        )}

        {notice && <div className="text-[11px] font-semibold text-emerald-300">{notice}</div>}
      </div>
    </div>
  );
}
