'use client';

import React, { useEffect, useState } from 'react';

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

interface EnsLogItem {
  id: number;
  email: string;
  delta_ens: number;
  balance_after: number;
  reason: string;
  actor_email: string;
  created_at: string;
}

interface UserNoticeItem {
  id: number;
  email: string;
  ens_delta: number;
  message: string;
  is_read: number;
  actor_email: string;
  created_at: string;
}

interface WithdrawalItem {
  id: number;
  requestNo: string;
  email: string;
  amountEns: number;
  status: 'REQUESTED' | 'APPROVED_DEDUCTED' | 'PAID' | 'REJECTED' | 'CANCELED';
  statusLabel: string;
  holderNameMasked: string;
  rrnMasked: string;
  phoneMasked: string;
  bankName: string;
  accountNumberMasked: string;
  grossKrw: number | null;
  incomeTaxKrw: number | null;
  localTaxKrw: number | null;
  netPayoutKrw: number | null;
  requestedAt: string;
  approvedAt: string | null;
  paidAt: string | null;
  transferRef: string | null;
  rejectReason: string | null;
  canceledAt: string | null;
}

type ModalTab = 'WALLET' | 'WITHDRAW' | 'LOGS' | 'NOTICES';
type LogFilter = 'ALL' | 'SPENT' | 'ADDED' | 'REFUND';

const CHARGE_PRESETS = [
  { label: '1천원', ens: '1,000엔스', desc: '체험·소량 충전' },
  { label: '5천원', ens: '5,000엔스', desc: '웹툰·소설 집중 제작' },
  { label: '1만원', ens: '10,000엔스', desc: '울트라 모드 입장 가능' },
  { label: '기타', ens: '1천원 ~ 10만원', desc: '원하는 금액 직접 기재' },
];

function cleanLogReason(raw: string): string {
  return String(raw || '')
    .replace(/\s*\[KEY:[^\]]+\]/g, '')
    .replace(/\s*\[REFUND:[^\]]+\]/g, '')
    .trim();
}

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
  const [activeTab, setActiveTab] = useState<ModalTab>('WALLET');
  const [convertAmount, setConvertAmount] = useState('');
  const [converting, setConverting] = useState(false);
  const [notice, setNotice] = useState('');

  const [logs, setLogs] = useState<EnsLogItem[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState('');
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');
  const [totalSpent, setTotalSpent] = useState(0);
  const [totalAdded, setTotalAdded] = useState(0);
  const [totalRefunded, setTotalRefunded] = useState(0);

  const [notices, setNotices] = useState<UserNoticeItem[]>([]);
  const [noticesLoading, setNoticesLoading] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  const [wdItems, setWdItems] = useState<WithdrawalItem[]>([]);
  const [wdActiveItem, setWdActiveItem] = useState<WithdrawalItem | null>(null);
  const [wdIncomeRateBps, setWdIncomeRateBps] = useState(200);
  const [wdLocalRateBps, setWdLocalRateBps] = useState(20);
  const [wdLockedEarnedEns, setWdLockedEarnedEns] = useState(0);

  const [fcOpen, setFcOpen] = useState(false);
  const [fcReason, setFcReason] = useState('');
  const [fcSubmitting, setFcSubmitting] = useState(false);
  const [fcError, setFcError] = useState('');
  const [fcStatus, setFcStatus] = useState<{
    amountEns: number;
    cooldownDays: number;
    eligible: boolean;
    daysLeft: number;
    nextAvailableDate: string | null;
    monthlyCapReached: boolean;
  } | null>(null);
  const [wdLoading, setWdLoading] = useState(false);
  const [wdSubmitting, setWdSubmitting] = useState(false);
  const [wdNotice, setWdNotice] = useState('');
  const [wdError, setWdError] = useState('');
  const [wdAmount, setWdAmount] = useState('10000');
  const [wdHolderName, setWdHolderName] = useState('');
  const [wdRrn, setWdRrn] = useState('');
  const [wdShowRrn, setWdShowRrn] = useState(false);
  const [wdPhone, setWdPhone] = useState('');
  const [wdBankName, setWdBankName] = useState('');
  const [wdAccountNumber, setWdAccountNumber] = useState('');
  const [wdHolderMatch, setWdHolderMatch] = useState(false);
  const [wdPrivacyConsent, setWdPrivacyConsent] = useState(false);
  const [wdIdempKey, setWdIdempKey] = useState(() => `wd_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

  const fetchLogs = async () => {
    if (!email) return;
    setLogsLoading(true);
    setLogsError('');
    try {
      const res = await fetch('/api/ens?mode=logs', {
        cache: 'no-store',
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        logs?: EnsLogItem[];
        totalSpent?: number;
        totalAdded?: number;
        totalRefunded?: number;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '사용 내역을 불러오지 못했습니다.');
      }
      setLogs(Array.isArray(json.logs) ? json.logs : []);
      setTotalSpent(Number(json.totalSpent ?? 0));
      setTotalAdded(Number(json.totalAdded ?? 0));
      setTotalRefunded(Number(json.totalRefunded ?? 0));
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : '내역 조회 오류');
    } finally {
      setLogsLoading(false);
    }
  };

  const fetchNotices = async () => {
    if (!email) return;
    setNoticesLoading(true);
    try {
      const res = await fetch('/api/ens?mode=notices', {
        cache: 'no-store',
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        unreadCount?: number;
        notices?: UserNoticeItem[];
      };
      if (res.ok && json.success) {
        setNotices(Array.isArray(json.notices) ? json.notices : []);
        setUnreadCount(Number(json.unreadCount ?? 0));
      }
    } catch {
      // ignore
    } finally {
      setNoticesLoading(false);
    }
  };

  const handleMarkNoticeRead = async (noticeId: number | 'ALL') => {
    try {
      const res = await fetch('/api/ens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'READ_NOTICE', noticeId }),
      });
      if (res.ok) {
        if (noticeId === 'ALL') {
          setNotices((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
          setUnreadCount(0);
        } else {
          setNotices((prev) =>
            prev.map((n) => (n.id === noticeId ? { ...n, is_read: 1 } : n)),
          );
          setUnreadCount((prev) => Math.max(0, prev - 1));
        }
      }
    } catch {
      // ignore
    }
  };

  const fetchWithdrawals = async () => {
    if (!email) return;
    setWdLoading(true);
    setWdError('');
    try {
      const res = await fetch('/api/withdrawals', {
        cache: 'no-store',
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        items?: WithdrawalItem[];
        activeItem?: WithdrawalItem | null;
        balanceEns?: number;
        earnedEns?: number;
        lockedEarnedEns?: number;
        taxSettings?: {
          incomeTaxRateBps?: number;
          localTaxRateBps?: number;
        };
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '출금 내역을 불러오지 못했습니다.');
      }
      setWdItems(Array.isArray(json.items) ? json.items : []);
      setWdActiveItem(json.activeItem || null);
      if (typeof json.lockedEarnedEns === 'number') {
        setWdLockedEarnedEns(Math.max(0, json.lockedEarnedEns));
      }
      if (json.taxSettings) {
        if (typeof json.taxSettings.incomeTaxRateBps === 'number') {
          setWdIncomeRateBps(json.taxSettings.incomeTaxRateBps);
        }
        if (typeof json.taxSettings.localTaxRateBps === 'number') {
          setWdLocalRateBps(json.taxSettings.localTaxRateBps);
        }
      }
      if (typeof json.balanceEns === 'number' && typeof json.earnedEns === 'number') {
        onConverted(json.balanceEns, json.earnedEns);
      }
    } catch (err) {
      setWdError(err instanceof Error ? err.message : '출금 내역 조회 오류');
    } finally {
      setWdLoading(false);
    }
  };

  const handleSubmitWithdrawal = async () => {
    const amt = Math.trunc(Number(wdAmount));
    if (!Number.isFinite(amt) || amt < 10000 || amt % 10000 !== 0) {
      setWdError('최소 10,000엔스 이상, 10,000엔스 단위로 입력해 주세요.');
      return;
    }
    if (amt > earnedEns) {
      setWdError(`출금 가능한 저자 수익 엔스(${earnedEns.toLocaleString()}엔스)를 초과했습니다.`);
      return;
    }
    if (!wdHolderMatch || !wdPrivacyConsent) {
      setWdError('본인 명의 계좌 확인과 개인정보 수집·이용 동의에 모두 체크해 주세요.');
      return;
    }

    setWdSubmitting(true);
    setWdError('');
    setWdNotice('');
    try {
      const res = await fetch('/api/withdrawals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'CREATE',
          idempotencyKey: wdIdempKey,
          amountEns: amt,
          holderName: wdHolderName.trim(),
          rrn: wdRrn.replace(/\D/g, ''),
          phone: wdPhone.replace(/\D/g, ''),
          bankName: wdBankName.trim(),
          accountNumber: wdAccountNumber.replace(/\D/g, ''),
          accountHolderMatch: wdHolderMatch,
          privacyConsent: wdPrivacyConsent,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        item?: WithdrawalItem;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '출금 신청에 실패했습니다.');
      }
      setWdNotice(`✓ ${json.message || '출금 신청이 접수되었습니다.'}`);
      // 민감 입력값 즉시 초기화
      setWdRrn('');
      setWdAccountNumber('');
      setWdShowRrn(false);
      setWdHolderMatch(false);
      setWdPrivacyConsent(false);
      setWdIdempKey(`wd_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);
      await fetchWithdrawals();
      void fetchNotices();
    } catch (err) {
      setWdError(err instanceof Error ? err.message : '출금 신청 오류');
    } finally {
      setWdSubmitting(false);
    }
  };

  const handleCancelWithdrawal = async (requestId: number, requestNo: string) => {
    if (typeof window !== 'undefined' && !window.confirm(`출금 신청(${requestNo})을 취소하시겠습니까?`)) {
      return;
    }
    setWdError('');
    setWdNotice('');
    try {
      const res = await fetch('/api/withdrawals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'CANCEL', requestId }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '출금 신청 취소에 실패했습니다.');
      }
      setWdNotice(`✓ ${json.message || '신청이 취소되었습니다.'}`);
      await fetchWithdrawals();
      void fetchNotices();
    } catch (err) {
      setWdError(err instanceof Error ? err.message : '취소 처리 오류');
    }
  };

  const fetchFreeChargeStatus = async () => {
    if (!email) return;
    try {
      const res = await fetch('/api/ens', {
        cache: 'no-store',
        credentials: 'include',
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        freeCharge?: {
          amountEns: number;
          cooldownDays: number;
          eligible: boolean;
          daysLeft: number;
          nextAvailableDate: string | null;
          monthlyCapReached: boolean;
        };
      };
      if (res.ok && json.success && json.freeCharge) {
        setFcStatus(json.freeCharge);
      }
    } catch {
      // ignore
    }
  };

  const handleSubmitFreeCharge = async () => {
    const cleaned = fcReason.trim();
    if (cleaned.length < 10) {
      setFcError('무료충전 사유를 10자 이상 간단히 입력해 주세요.');
      return;
    }
    setFcSubmitting(true);
    setFcError('');
    setNotice('');
    try {
      const res = await fetch('/api/ens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'FREE_CHARGE_REQUEST', reason: cleaned }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        balanceEns?: number;
        earnedEns?: number;
        freeCharge?: {
          amountEns: number;
          cooldownDays: number;
          eligible: boolean;
          daysLeft: number;
          nextAvailableDate: string | null;
          monthlyCapReached: boolean;
        };
        message?: string;
        error?: string;
      };
      if (json.freeCharge) setFcStatus(json.freeCharge);
      if (!res.ok || !json.success) {
        throw new Error(json.error || '무료충전 요청에 실패했습니다.');
      }
      onConverted(json.balanceEns ?? balanceEns, json.earnedEns ?? earnedEns);
      setFcReason('');
      setFcOpen(false);
      setNotice(`✓ ${json.message || '200엔스가 즉시 충전되었습니다.'}`);
      void fetchNotices();
    } catch (err) {
      setFcError(err instanceof Error ? err.message : '무료충전 요청 오류');
    } finally {
      setFcSubmitting(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !email) return;
    void fetchNotices();
    void fetchWithdrawals();
    void fetchFreeChargeStatus();
    if (activeTab === 'LOGS') {
      void fetchLogs();
    }
  }, [isOpen, email, activeTab]);

  if (!isOpen) return null;

  const shortfall = Math.max(0, ultraMinBalance - balanceEns);
  const availableEarnedEns = Math.max(0, earnedEns - wdLockedEarnedEns);

  const filteredLogs = logs.filter((item) => {
    if (logFilter === 'SPENT') return item.delta_ens < 0;
    if (logFilter === 'REFUND') {
      return item.delta_ens > 0 && String(item.reason || '').includes('환불');
    }
    if (logFilter === 'ADDED') {
      return item.delta_ens > 0 && !String(item.reason || '').includes('환불');
    }
    return true;
  });

  const handleConvert = async () => {
    if (availableEarnedEns <= 0) {
      setNotice('출금 승인 대기 중인 금액이 잠겨 있어 현재 전환 가능한 수익 엔스가 없습니다.');
      return;
    }
    const amount = Math.trunc(Number(convertAmount || availableEarnedEns));
    if (!Number.isFinite(amount) || amount <= 0) {
      setNotice('전환할 수익 엔스 정수를 입력해 주세요.');
      return;
    }
    if (amount > availableEarnedEns) {
      setNotice(`출금 대기(잠김) 금액을 제외한 최대 ${availableEarnedEns.toLocaleString()}엔스까지만 전환할 수 있습니다.`);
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
        className="flex max-h-[88vh] w-full max-w-2xl flex-col space-y-4 rounded-xl border border-amber-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-bold text-amber-300">
              💎 엔스(ENS) 포인트 지갑 및 내역서
            </h3>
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

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('WALLET')}
            className={`rounded-md py-2 font-bold transition ${
              activeTab === 'WALLET'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            💎 잔액 · 충전
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('WITHDRAW')}
            className={`rounded-md py-2 font-bold transition ${
              activeTab === 'WITHDRAW'
                ? 'bg-indigo-500 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            💸 출금 신청
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('LOGS')}
            className={`rounded-md py-2 font-bold transition ${
              activeTab === 'LOGS'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            📜 사용·충전 내역
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('NOTICES')}
            className={`relative rounded-md py-2 font-bold transition ${
              activeTab === 'NOTICES'
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            🎁 선물 · 정산 쪽지
            {unreadCount > 0 && (
              <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                {unreadCount}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'WALLET' && (
          <div className="space-y-4 overflow-y-auto pr-1">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-3">
                <div className="text-[11px] text-slate-400">현재 충전 엔스</div>
                <div className="mt-1 text-lg font-extrabold text-emerald-300">
                  {balanceEns.toLocaleString()} <span className="text-xs font-semibold">엔스</span>
                </div>
                <div className="text-[10px] text-slate-400">1원 = 1엔스 (부가세 포함)</div>
              </div>
              <div className="rounded-lg border border-cyan-500/40 bg-slate-950 p-3">
                <div className="text-[11px] text-slate-400">저자 수익 엔스 (사용·출금 가능)</div>
                <div className={`mt-1 text-lg font-extrabold ${availableEarnedEns > 0 ? 'text-cyan-300' : 'text-slate-400'}`}>
                  {availableEarnedEns.toLocaleString()} <span className="text-xs font-semibold">엔스</span>
                </div>
                <div className="text-[10px] text-slate-400">
                  {wdLockedEarnedEns > 0
                    ? `보유 ${earnedEns.toLocaleString()} · 출금대기 잠김 -${wdLockedEarnedEns.toLocaleString()}`
                    : '제작비 전환 또는 정산용'}
                </div>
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

            {email && (
              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/20 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-xs font-bold text-emerald-300">
                    🎁 매월 200엔스 무료충전 (30일 1회)
                  </div>
                  {fcStatus && !fcStatus.eligible ? (
                    <span className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[10px] font-semibold text-slate-300">
                      {fcStatus.monthlyCapReached
                        ? '이번 달 지원 한도 소진'
                        : `다음 가능일: ${fcStatus.nextAvailableDate || ''} (${fcStatus.daysLeft}일 남음)`}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setFcError('');
                        setFcOpen((prev) => !prev);
                      }}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-extrabold text-white transition hover:bg-emerald-500"
                    >
                      {fcOpen ? '닫기' : '엔스 무료충전 요청하기'}
                    </button>
                  )}
                </div>

                {fcOpen && (!fcStatus || fcStatus.eligible) && (
                  <div className="space-y-2 border-t border-emerald-500/30 pt-2">
                    <p className="text-[11px] text-emerald-100 leading-relaxed">
                      매월(30일당 1회) <b>200엔스</b>까지 무료 충전을 요청하실 수 있습니다. 간단한 사유를 적어주시면 즉시 충전됩니다.
                    </p>
                    <textarea
                      rows={2}
                      maxLength={300}
                      value={fcReason}
                      onChange={(e) => setFcReason(e.target.value)}
                      placeholder="무료충전 사유를 10자 이상 입력해 주세요 (예: 3장 집필 마무리 테스트 중 엔스가 조금 부족합니다)"
                      className="w-full resize-none rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-slate-400">
                        {fcReason.trim().length} / 10자 이상
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setFcOpen(false);
                            setFcError('');
                          }}
                          className="rounded-lg bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          취소
                        </button>
                        <button
                          type="button"
                          disabled={fcSubmitting}
                          onClick={() => void handleSubmitFreeCharge()}
                          className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-[11px] font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          {fcSubmitting ? '충전 중...' : '확인 (200엔스 충전)'}
                        </button>
                      </div>
                    </div>
                    {fcError && (
                      <div className="text-[11px] font-semibold text-rose-400">{fcError}</div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-200">
                충전 단위 안내 (현금 무통장 · 결제선생 카드결제)
              </div>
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
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-cyan-300">저자 수익 → 충전 엔스 전환</span>
                  {wdLockedEarnedEns > 0 && (
                    <span className="rounded border border-amber-500/60 bg-amber-950/60 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                      🔒 출금대기 -{wdLockedEarnedEns.toLocaleString()}엔스 잠김
                    </span>
                  )}
                </div>
                {availableEarnedEns <= 0 ? (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-950/25 px-3 py-2 text-[11px] font-semibold text-amber-200">
                    출금 승인 대기 중인 신청이 있어 현재 전환할 수 있는 수익 엔스가 0엔스입니다. (반려·취소 시 자동 해제)
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      max={availableEarnedEns}
                      value={convertAmount}
                      onChange={(e) => setConvertAmount(e.target.value)}
                      placeholder={`최대 ${availableEarnedEns.toLocaleString()}엔스`}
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
                )}
              </div>
            )}

            {notice && <div className="text-[11px] font-semibold text-emerald-300">{notice}</div>}
          </div>
        )}

        {activeTab === 'WITHDRAW' && (
          <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-y-auto pr-1 text-xs">
            {!email ? (
              <div className="rounded-lg border border-dashed border-slate-700 py-10 text-center text-xs text-slate-400">
                구글 드라이브 로그인 후 저자 수익 엔스 출금을 신청할 수 있습니다.
              </div>
            ) : (
              <>
                <div className="rounded-lg border border-cyan-500/40 bg-slate-950 p-3 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <div className="text-[11px] text-slate-400">보유 저자 수익 엔스 (50% 적립분)</div>
                    <div className="mt-0.5 text-lg font-extrabold text-cyan-300">
                      {earnedEns.toLocaleString()} <span className="text-xs font-semibold">엔스</span>
                    </div>
                    {wdLockedEarnedEns > 0 && (
                      <div className="text-[10px] font-semibold text-amber-300">
                        🔒 출금 승인 대기(잠김): -{wdLockedEarnedEns.toLocaleString()}엔스
                      </div>
                    )}
                  </div>
                  <div className="sm:border-l sm:border-slate-800 sm:pl-3">
                    <div className="text-[11px] text-slate-400">지금 출금 신청 가능액 (1만 단위)</div>
                    <div className={`mt-0.5 text-lg font-extrabold ${availableEarnedEns >= 10000 ? 'text-emerald-300' : 'text-slate-500'}`}>
                      {(Math.floor(availableEarnedEns / 10000) * 10000).toLocaleString()} <span className="text-xs font-semibold">엔스</span>
                    </div>
                    <div className="text-[10px] text-slate-400">신청 시 즉시 잠금 · 관리자 승인 시 확정 차감</div>
                  </div>
                </div>

                {wdActiveItem ? (
                  <div className="rounded-lg border border-amber-500/60 bg-amber-950/30 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-200">
                        진행 중인 출금 신청: {wdActiveItem.requestNo}
                      </span>
                      <span className="rounded bg-amber-500/20 border border-amber-400/60 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                        {wdActiveItem.statusLabel}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-200">
                      신청 금액: <b>{wdActiveItem.amountEns.toLocaleString()}엔스</b> · 입금은행: {wdActiveItem.bankName} ({wdActiveItem.accountNumberMasked})
                    </div>
                    <div className="text-[10px] text-amber-200/80">
                      처리 중(대기/승인)인 건이 완료·반려·취소된 뒤 추가 신청할 수 있습니다.
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 space-y-2.5">
                    <div className="text-xs font-bold text-indigo-300">개인 저자 현금 출금 신청서</div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <label className="text-[11px] text-slate-300">신청 금액 (10,000엔스 단위)</label>
                        <div className="flex gap-1">
                          {[10000, 30000, 50000].map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setWdAmount(String(preset))}
                              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-slate-800"
                            >
                              {(preset / 10000).toLocaleString()}만
                            </button>
                          ))}
                          {earnedEns >= 10000 && (
                            <button
                              type="button"
                              onClick={() => setWdAmount(String(Math.floor(earnedEns / 10000) * 10000))}
                              className="rounded border border-indigo-600/60 bg-indigo-950/60 px-2 py-0.5 text-[10px] font-semibold text-indigo-200 hover:bg-indigo-900"
                            >
                              전액(1만단위)
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={10000}
                        step={10000}
                        value={wdAmount}
                        onChange={(e) => setWdAmount(e.target.value)}
                        className="w-full rounded border border-slate-700 bg-slate-900 px-3 py-1.5 font-mono text-xs font-bold text-cyan-200"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-[11px] text-slate-300">성명 (예금주 본인)</label>
                        <input
                          type="text"
                          autoComplete="off"
                          value={wdHolderName}
                          onChange={(e) => setWdHolderName(e.target.value)}
                          placeholder="홍길동"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] text-slate-300">연락처 (휴대폰)</label>
                        <input
                          type="tel"
                          autoComplete="off"
                          value={wdPhone}
                          onChange={(e) => setWdPhone(e.target.value)}
                          placeholder="01012345678"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] text-slate-300">주민등록번호 (13자리 · DB 암호화 보관)</label>
                        <button
                          type="button"
                          onClick={() => setWdShowRrn((prev) => !prev)}
                          className="text-[10px] text-slate-400 hover:text-cyan-300"
                        >
                          {wdShowRrn ? '숨기기' : '입력값 보기'}
                        </button>
                      </div>
                      <input
                        type={wdShowRrn ? 'text' : 'password'}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={14}
                        value={wdRrn}
                        onChange={(e) => setWdRrn(e.target.value.replace(/[^\d-]/g, ''))}
                        placeholder="숫자 13자리 (하이픈 없이 입력 가능)"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <label className="text-[11px] text-slate-300">은행명</label>
                        <input
                          type="text"
                          autoComplete="off"
                          value={wdBankName}
                          onChange={(e) => setWdBankName(e.target.value)}
                          placeholder="국민 / 신한 / 카카오뱅크"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <label className="text-[11px] text-slate-300">본인 명의 계좌번호</label>
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          value={wdAccountNumber}
                          onChange={(e) => setWdAccountNumber(e.target.value.replace(/[^\d-]/g, ''))}
                          placeholder="숫자만 입력 (하이픈 자동 제거)"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5 rounded border border-slate-800 bg-slate-900/60 p-2.5 text-[11px] text-slate-300">
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wdHolderMatch}
                          onChange={(e) => setWdHolderMatch(e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 accent-indigo-500"
                        />
                        <span>신청인 본인의 개인 저자 수익이며, 본인 명의 계좌임을 확인합니다.</span>
                      </label>
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wdPrivacyConsent}
                          onChange={(e) => setWdPrivacyConsent(e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 accent-indigo-500"
                        />
                        <span>원천징수 신고 및 계좌이체 정산을 위한 개인정보(성명·주민번호·연락처·계좌번호) 암호화 수집·이용에 동의합니다.</span>
                      </label>
                    </div>

                    {(() => {
                      const previewGross = Math.max(0, Math.trunc(Number(wdAmount) || 0));
                      const previewIncomeTax = Math.floor((previewGross * wdIncomeRateBps) / 10000);
                      const previewLocalTax = Math.floor((previewGross * wdLocalRateBps) / 10000);
                      const previewTotalTax = previewIncomeTax + previewLocalTax;
                      const previewNet = Math.max(0, previewGross - previewTotalTax);
                      const totalRatePct = ((wdIncomeRateBps + wdLocalRateBps) / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
                      const incomeRatePct = (wdIncomeRateBps / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
                      const localRatePct = (wdLocalRateBps / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
                      if (previewGross < 10000) return null;
                      return (
                        <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/20 p-2.5 text-[11px] space-y-1">
                          <div className="flex items-center justify-between text-slate-300">
                            <span>신청 금액 (세전)</span>
                            <span className="font-mono font-semibold">{previewGross.toLocaleString()}원</span>
                          </div>
                          <div className="flex items-center justify-between text-rose-300">
                            <span>원천징수 ({totalRatePct}%: 소득세 {incomeRatePct}% + 지방소득세 {localRatePct}%)</span>
                            <span className="font-mono font-semibold">-{previewTotalTax.toLocaleString()}원</span>
                          </div>
                          <div className="flex items-center justify-between border-t border-emerald-500/30 pt-1 text-xs font-extrabold text-emerald-300">
                            <span>실수령 예정액</span>
                            <span className="font-mono">{previewNet.toLocaleString()}원</span>
                          </div>
                        </div>
                      );
                    })()}

                    <button
                      type="button"
                      disabled={wdSubmitting || earnedEns < 10000}
                      onClick={() => void handleSubmitWithdrawal()}
                      className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-extrabold text-white transition hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {wdSubmitting
                        ? '신청 접수 중...'
                        : earnedEns < 10000
                          ? '최소 10,000엔스부터 신청 가능'
                          : `${(Math.trunc(Number(wdAmount) || 0)).toLocaleString()}엔스 출금 신청하기`}
                    </button>
                  </div>
                )}

                {wdError && <div className="text-[11px] font-semibold text-rose-400">{wdError}</div>}
                {wdNotice && <div className="text-[11px] font-semibold text-emerald-300">{wdNotice}</div>}

                <div className="space-y-2 border-t border-slate-800 pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-200">내 출금 신청 내역</span>
                    <button
                      type="button"
                      disabled={wdLoading}
                      onClick={() => void fetchWithdrawals()}
                      className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                    >
                      {wdLoading ? '조회 중...' : '↻ 새로고침'}
                    </button>
                  </div>
                  {wdLoading && wdItems.length === 0 ? (
                    <div className="py-4 text-center text-[11px] text-slate-400">내역을 불러오는 중...</div>
                  ) : wdItems.length === 0 ? (
                    <div className="rounded border border-dashed border-slate-800 py-5 text-center text-[11px] text-slate-500">
                      아직 출금 신청 내역이 없습니다.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {wdItems.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 text-[11px] space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono font-bold text-cyan-300">{item.requestNo}</span>
                              <span className="font-bold text-white">{item.amountEns.toLocaleString()}엔스</span>
                            </div>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                item.status === 'PAID'
                                  ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/70'
                                  : item.status === 'APPROVED_DEDUCTED'
                                    ? 'bg-indigo-950 text-indigo-200 border border-indigo-700/70'
                                    : item.status === 'REQUESTED'
                                      ? 'bg-amber-950 text-amber-200 border border-amber-700/70'
                                      : 'bg-slate-900 text-slate-400 border border-slate-700'
                              }`}
                            >
                              {item.statusLabel}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                            <span>
                              {item.bankName} ({item.accountNumberMasked}) · 신청 {String(item.requestedAt || '').slice(0, 16)}
                            </span>
                            {item.status === 'REQUESTED' && (
                              <button
                                type="button"
                                onClick={() => void handleCancelWithdrawal(item.id, item.requestNo)}
                                className="rounded border border-rose-700/70 bg-rose-950/70 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-900"
                              >
                                신청 취소
                              </button>
                            )}
                          </div>
                          {(item.status === 'APPROVED_DEDUCTED' || item.status === 'PAID') && (
                            <div className="text-[10px] text-emerald-300">
                              실입금{item.status === 'PAID' ? ' 완료' : ' 예정'}: <b>{(item.netPayoutKrw ?? item.amountEns).toLocaleString()}원</b>
                              {' '}(원천세 -{((item.incomeTaxKrw || 0) + (item.localTaxKrw || 0)).toLocaleString()}원)
                              {item.status === 'PAID' && item.paidAt ? ` · 지급일 ${String(item.paidAt).slice(0, 10)}` : ''}
                              {item.status === 'PAID' && item.transferRef ? ` · 참조번호: ${item.transferRef}` : ''}
                            </div>
                          )}
                          {item.status === 'REJECTED' && item.rejectReason && (
                            <div className="text-[10px] text-rose-300">반려 사유: {item.rejectReason}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'LOGS' && (
          <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-hidden">
            {!email ? (
              <div className="rounded-lg border border-dashed border-slate-700 py-10 text-center text-xs text-slate-400">
                구글 드라이브 연결(스튜디오 작업실 입장) 후 본인 엔스 사용 내역을 확인할 수 있습니다.
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg border border-rose-500/40 bg-slate-950 p-2.5">
                    <div className="text-[10px] text-slate-400">최근 총 사용(차감)</div>
                    <div className="mt-0.5 text-sm font-extrabold text-rose-300">
                      -{totalSpent.toLocaleString()}엔스
                    </div>
                  </div>
                  <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-2.5">
                    <div className="text-[10px] text-slate-400">최근 총 충전·선물</div>
                    <div className="mt-0.5 text-sm font-extrabold text-emerald-300">
                      +{totalAdded.toLocaleString()}엔스
                    </div>
                  </div>
                  <div className="rounded-lg border border-sky-500/40 bg-slate-950 p-2.5">
                    <div className="text-[10px] text-slate-400">최근 총 자동 환불</div>
                    <div className="mt-0.5 text-sm font-extrabold text-sky-300">
                      +{totalRefunded.toLocaleString()}엔스
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {(
                      [
                        { id: 'ALL', label: '전체' },
                        { id: 'SPENT', label: '사용(차감)' },
                        { id: 'ADDED', label: '충전·선물' },
                        { id: 'REFUND', label: '환불' },
                      ] as const
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setLogFilter(f.id)}
                        className={`rounded border px-2.5 py-1 font-semibold transition ${
                          logFilter === f.id
                            ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                            : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    disabled={logsLoading}
                    onClick={() => void fetchLogs()}
                    className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                  >
                    {logsLoading ? '새로고침 중...' : '↻ 새로고침'}
                  </button>
                </div>

                {logsError && (
                  <div className="text-xs font-semibold text-rose-400">{logsError}</div>
                )}

                <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950">
                  {logsLoading ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      사용·충전 내역을 불러오는 중입니다...
                    </div>
                  ) : filteredLogs.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      표시할 엔스 내역이 없습니다.
                    </div>
                  ) : (
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead className="sticky top-0 bg-slate-900 text-slate-400">
                        <tr className="border-b border-slate-800">
                          <th className="px-2.5 py-2 font-semibold">일시</th>
                          <th className="px-2 py-2 font-semibold">구분</th>
                          <th className="px-2.5 py-2 font-semibold">상세 사유</th>
                          <th className="px-2.5 py-2 text-right font-semibold">변동</th>
                          <th className="px-2.5 py-2 text-right font-semibold">잔액</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {filteredLogs.map((row) => {
                          const isRefund =
                            row.delta_ens > 0 && String(row.reason || '').includes('환불');
                          const isSpent = row.delta_ens < 0;
                          return (
                            <tr key={row.id} className="hover:bg-slate-900/60">
                              <td className="whitespace-nowrap px-2.5 py-2 font-mono text-[10px] text-slate-400">
                                {String(row.created_at || '').slice(5, 16)}
                              </td>
                              <td className="whitespace-nowrap px-2 py-2">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    isSpent
                                      ? 'bg-rose-950 text-rose-300 border border-rose-800/70'
                                      : isRefund
                                        ? 'bg-sky-950 text-sky-300 border border-sky-800/70'
                                        : 'bg-emerald-950 text-emerald-300 border border-emerald-800/70'
                                  }`}
                                >
                                  {isSpent ? '차감' : isRefund ? '환불' : '적립'}
                                </span>
                              </td>
                              <td className="px-2.5 py-2 text-slate-200">
                                {cleanLogReason(row.reason)}
                              </td>
                              <td
                                className={`whitespace-nowrap px-2.5 py-2 text-right font-mono font-bold ${
                                  isSpent
                                    ? 'text-rose-300'
                                    : isRefund
                                      ? 'text-sky-300'
                                      : 'text-emerald-300'
                                }`}
                              >
                                {row.delta_ens > 0 ? `+${row.delta_ens.toLocaleString()}` : row.delta_ens.toLocaleString()}
                              </td>
                              <td className="whitespace-nowrap px-2.5 py-2 text-right font-mono text-slate-300">
                                {row.balance_after.toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'NOTICES' && (
          <div className="flex min-h-0 flex-1 flex-col space-y-3 overflow-hidden">
            {!email ? (
              <div className="rounded-lg border border-dashed border-slate-700 py-10 text-center text-xs text-slate-400">
                로그인 후 운영진이 보낸 엔스 선물 쪽지를 확인할 수 있습니다.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    안 읽은 선물 쪽지:{' '}
                    <span className="font-bold text-rose-300">{unreadCount}건</span>
                  </span>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleMarkNoticeRead('ALL')}
                      className="rounded border border-cyan-500/60 bg-cyan-950/60 px-2.5 py-1 text-[11px] font-bold text-cyan-200 hover:bg-cyan-900"
                    >
                      모두 읽음 처리
                    </button>
                  )}
                </div>
                <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                  {noticesLoading ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      선물 쪽지를 확인하는 중...
                    </div>
                  ) : notices.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-800 py-10 text-center text-xs text-slate-400">
                      아직 도착한 운영진 선물 쪽지가 없습니다.
                    </div>
                  ) : (
                    notices.map((item) => (
                      <div
                        key={item.id}
                        className={`rounded-lg border p-3 text-xs space-y-1.5 ${
                          item.is_read === 0
                            ? 'border-amber-400/70 bg-amber-950/25'
                            : 'border-slate-800 bg-slate-950'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            {item.ens_delta > 0 && (
                              <span className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-extrabold text-slate-950">
                                🎁 +{item.ens_delta.toLocaleString()}엔스
                              </span>
                            )}
                            <span className="text-[10px] text-slate-400">
                              {String(item.created_at || '').slice(0, 16)}
                            </span>
                          </div>
                          {item.is_read === 0 ? (
                            <button
                              type="button"
                              onClick={() => void handleMarkNoticeRead(item.id)}
                              className="rounded bg-emerald-600 px-2.5 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-500"
                            >
                              확인
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-500">읽음</span>
                          )}
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed text-slate-200">
                          {item.message}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
