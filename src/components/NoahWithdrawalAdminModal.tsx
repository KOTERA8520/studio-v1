'use client';

import React, { useEffect, useState } from 'react';

interface WithdrawalAdminItem {
  id: number;
  requestNo: string;
  email: string;
  nickname: string;
  amountEns: number;
  status: 'REQUESTED' | 'APPROVED_DEDUCTED' | 'PAID' | 'REJECTED' | 'CANCELED';
  statusLabel: string;
  holderNameMasked: string;
  rrnMasked: string;
  phoneMasked: string;
  bankName: string;
  accountNumberMasked: string;
  grossKrw: number | null;
  transferFeeKrw: number;
  taxRuleVersion: string | null;
  incomeTaxRateBps: number | null;
  localTaxRateBps: number | null;
  incomeTaxKrw: number | null;
  localTaxKrw: number | null;
  netPayoutKrw: number | null;
  requestedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  paidAt: string | null;
  paidBy: string | null;
  transferRef: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectReason: string | null;
  canceledAt: string | null;
  adminMemo: string | null;
  piiPurged?: boolean;
  updatedAt: string;
}

interface WithdrawalSummary {
  requestedCount: number;
  requestedEns: number;
  approvedCount: number;
  approvedEns: number;
  paidCount: number;
  paidNetKrw: number;
  totalFeeKrw: number;
}

interface TaxSettings {
  ruleVersion: string;
  incomeTaxRateBps: number;
  localTaxRateBps: number;
  transferFeeKrw: number;
  effectiveFromPaidDate: string;
  taxNote: string;
  updatedBy: string;
  updatedAt: string;
}

interface AuditLogItem {
  id: number;
  action: string;
  actor_email: string;
  reason: string;
  meta_json: string;
  ip_address: string;
  created_at: string;
}

interface RevealedPii {
  holderName: string;
  rrn: string;
  phone: string;
  bankName: string;
  accountNumber: string;
}

interface NoahWithdrawalAdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  passcode: string;
}

type AdminTab = 'LIST' | 'EXPORT' | 'TAX';

function getTodayKstIso(): string {
  const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function NoahWithdrawalAdminModal({
  isOpen,
  onClose,
  passcode,
}: NoahWithdrawalAdminModalProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('LIST');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const [summary, setSummary] = useState<WithdrawalSummary>({
    requestedCount: 0,
    requestedEns: 0,
    approvedCount: 0,
    approvedEns: 0,
    paidCount: 0,
    paidNetKrw: 0,
    totalFeeKrw: 0,
  });
  const [taxSettings, setTaxSettings] = useState<TaxSettings | null>(null);
  const [items, setItems] = useState<WithdrawalAdminItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  // 원문 열람 (재인증) 상태 - 모달 닫기/항목 전환 시 즉시 비움
  const [revealedPii, setRevealedPii] = useState<RevealedPii | null>(null);
  const [reauthPasscode, setReauthPasscode] = useState('');
  const [reauthReason, setReauthReason] = useState('계좌 이체 및 원천징수 확인');
  const [showReauthBox, setShowReauthBox] = useState(false);
  const [showPurgeBox, setShowPurgeBox] = useState(false);
  const [purgePasscode, setPurgePasscode] = useState('');
  const [purgeReason, setPurgeReason] = useState('세무신고 완료 후 민감 원문 파기');

  // 처리 입력값
  const [adminMemo, setAdminMemo] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [paidDate, setPaidDate] = useState(getTodayKstIso);

  // Export 상태
  const [expStatus, setExpStatus] = useState('PAID');
  const [expPeriod, setExpPeriod] = useState('ALL');
  const [expFromDate, setExpFromDate] = useState('');
  const [expToDate, setExpToDate] = useState('');
  const [expReauthCode, setExpReauthCode] = useState('');
  const [expReason, setExpReason] = useState('기장세무사 저자 수익 정산 신고자료 제출');

  // 세율 설정 입력 상태
  const [taxVersionInput, setTaxVersionInput] = useState('2027-FIXED-2.2');
  const [taxIncomePctInput, setTaxIncomePctInput] = useState('2');
  const [taxLocalPctInput, setTaxLocalPctInput] = useState('0.2');
  const [taxFeeInput, setTaxFeeInput] = useState('500');
  const [taxEffectiveDateInput, setTaxEffectiveDateInput] = useState('2027-01-01');
  const [taxNoteInput, setTaxNoteInput] = useState('');

  const clearSensitiveState = () => {
    setRevealedPii(null);
    setReauthPasscode('');
    setShowReauthBox(false);
    setShowPurgeBox(false);
    setPurgePasscode('');
    setExpReauthCode('');
  };

  const fetchList = async (opts?: { status?: string; q?: string; detailId?: number | null }) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams();
      params.set('status', opts?.status ?? statusFilter);
      const cleanQ = (opts?.q ?? query).trim();
      if (cleanQ) params.set('q', cleanQ);
      const targetDetailId = opts?.detailId !== undefined ? opts.detailId : selectedId;
      if (targetDetailId) params.set('detailId', String(targetDetailId));

      const res = await fetch(`/api/noah/withdrawal-admin?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
        headers: { 'x-chairman-passcode': passcode },
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        summary?: WithdrawalSummary;
        taxSettings?: TaxSettings;
        items?: WithdrawalAdminItem[];
        auditLogs?: AuditLogItem[];
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '출금 정산 목록 조회 실패');
      }
      if (json.summary) setSummary(json.summary);
      if (json.taxSettings) {
        setTaxSettings(json.taxSettings);
        setTaxVersionInput(json.taxSettings.ruleVersion);
        setTaxIncomePctInput(String(json.taxSettings.incomeTaxRateBps / 100));
        setTaxLocalPctInput(String(json.taxSettings.localTaxRateBps / 100));
        setTaxFeeInput(String(json.taxSettings.transferFeeKrw));
        setTaxEffectiveDateInput(json.taxSettings.effectiveFromPaidDate);
        setTaxNoteInput(json.taxSettings.taxNote);
      }
      setItems(Array.isArray(json.items) ? json.items : []);
      if (targetDetailId) {
        setAuditLogs(Array.isArray(json.auditLogs) ? json.auditLogs : []);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '조회 오류');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) {
      clearSensitiveState();
      return;
    }
    setNotice('');
    setErrorMsg('');
    void fetchList({ status: statusFilter, q: query, detailId: selectedId });
  }, [isOpen]);

  if (!isOpen) return null;

  const selectedItem = items.find((it) => it.id === selectedId) || null;

  const handleSelectItem = (item: WithdrawalAdminItem) => {
    setSelectedId(item.id);
    setRevealedPii(null);
    setReauthPasscode('');
    setShowReauthBox(false);
    setShowPurgeBox(false);
    setPurgePasscode('');
    setAdminMemo(item.adminMemo || '');
    setRejectReason('');
    setTransferRef(item.transferRef || '');
    setPaidDate(item.paidAt ? item.paidAt.slice(0, 10) : getTodayKstIso());
    setNotice('');
    setErrorMsg('');
    void fetchList({ detailId: item.id });
  };

  const handleApprove = async () => {
    if (!selectedItem) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        `[${selectedItem.requestNo}] ${selectedItem.amountEns.toLocaleString()}엔스를 승인하고 저자 수익 엔스 잔고를 즉시 차감하시겠습니까?`,
      )
    ) {
      return;
    }
    setSubmitting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/noah/withdrawal-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          action: 'APPROVE',
          requestId: selectedItem.id,
          adminMemo: adminMemo.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '승인 처리 실패');
      }
      setNotice(`✓ ${json.message || '승인·차감 완료'}`);
      await fetchList({ detailId: selectedItem.id });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '승인 처리 오류');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!selectedItem) return;
    if (rejectReason.trim().length < 2) {
      setErrorMsg('반려 사유를 2자 이상 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/noah/withdrawal-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          action: 'REJECT',
          requestId: selectedItem.id,
          rejectReason: rejectReason.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '반려 처리 실패');
      }
      setNotice(`✓ ${json.message || '반려 처리 완료'}`);
      setRejectReason('');
      await fetchList({ detailId: selectedItem.id });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '반려 처리 오류');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!selectedItem) return;
    if (transferRef.trim().length < 2) {
      setErrorMsg('이체확인증 번호(또는 거래 참조번호)를 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/noah/withdrawal-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          action: 'MARK_PAID',
          requestId: selectedItem.id,
          transferRef: transferRef.trim(),
          paidDate,
          adminMemo: adminMemo.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '지급 완료 전환 실패');
      }
      setNotice(`✓ ${json.message || '지급 완료(PAID) 전환 완료'}`);
      await fetchList({ detailId: selectedItem.id });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '지급 완료 오류');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevealPii = async () => {
    if (!selectedItem) return;
    if (!reauthPasscode.trim()) {
      setErrorMsg('원문 열람을 위해 협회장 인증번호를 다시 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/noah/withdrawal-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          action: 'REVEAL_PII',
          requestId: selectedItem.id,
          reauthPasscode: reauthPasscode.trim(),
          reason: reauthReason.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        pii?: RevealedPii;
        error?: string;
      };
      if (!res.ok || !json.success || !json.pii) {
        throw new Error(json.error || '원문 열람 실패');
      }
      setRevealedPii(json.pii);
      setReauthPasscode('');
      setShowReauthBox(false);
      setNotice('✓ 재인증 완료 — 열람 사실이 감사로그에 기록되었습니다.');
      void fetchList({ detailId: selectedItem.id });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '원문 열람 오류');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePurgePii = async (mode: 'SINGLE' | 'ALL_PAID') => {
    const targetCode = mode === 'ALL_PAID' ? expReauthCode.trim() : purgePasscode.trim();
    const targetReason = mode === 'ALL_PAID' ? expReason.trim() : purgeReason.trim();
    if (!targetCode) {
      setErrorMsg('원문 파기를 위해 협회장 인증번호를 재입력해 주세요.');
      return;
    }
    if (targetReason.length < 2) {
      setErrorMsg('파기 사유를 2자 이상 입력해 주세요.');
      return;
    }
    const confirmMsg =
      mode === 'ALL_PAID'
        ? '지급 완료(PAID) 상태인 모든 건의 원문(주민번호·계좌·연락처·성명)을 영구 파기하시겠습니까?\n(세무 CSV 제출을 먼저 완료한 뒤 실행해 주세요. 되돌릴 수 없습니다.)'
        : `[${selectedItem?.requestNo || ''}] 건의 원문(주민번호·계좌·연락처·성명)을 영구 파기하시겠습니까? (되돌릴 수 없습니다.)`;
    if (typeof window !== 'undefined' && !window.confirm(confirmMsg)) return;

    setSubmitting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/noah/withdrawal-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          action: 'PURGE_PII',
          mode,
          requestId: mode === 'SINGLE' ? selectedItem?.id : undefined,
          reauthPasscode: targetCode,
          reason: targetReason,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '민감 원문 파기 실패');
      }
      setRevealedPii(null);
      setShowPurgeBox(false);
      setPurgePasscode('');
      setExpReauthCode('');
      setNotice(`✓ ${json.message || '민감 원문 파기 완료'}`);
      await fetchList({ detailId: selectedItem?.id ?? null });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '민감 원문 파기 오류');
    } finally {
      setSubmitting(false);
    }
  };

  const handleExportCsv = async (includeUnmasked: boolean) => {
    if (includeUnmasked && !expReauthCode.trim()) {
      setErrorMsg('원문 포함 CSV 다운로드를 위해 인증번호를 재입력해 주세요.');
      return;
    }
    setSubmitting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/noah/withdrawal-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          action: 'EXPORT_CSV',
          status: expStatus,
          period: expPeriod,
          fromDate: expFromDate,
          toDate: expToDate,
          includeUnmasked,
          reauthPasscode: includeUnmasked ? expReauthCode.trim() : '',
          reason: expReason.trim(),
        }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `CSV 다운로드 실패 (HTTP ${res.status})`);
      }
      const disp = res.headers.get('content-disposition') || '';
      const nameMatch = disp.match(/filename="([^"]+)"/);
      const fileName = nameMatch ? nameMatch[1] : 'nstudio_author_settlement.csv';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (includeUnmasked) setExpReauthCode('');
      setNotice(`✓ ${fileName} 다운로드 완료 (감사로그 기록됨)`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'CSV 다운로드 오류');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTaxSettings = async () => {
    setSubmitting(true);
    setNotice('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/noah/withdrawal-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          action: 'UPDATE_TAX_SETTINGS',
          ruleVersion: taxVersionInput.trim(),
          incomeTaxRatePercent: Number(taxIncomePctInput),
          localTaxRatePercent: Number(taxLocalPctInput),
          transferFeeKrw: Math.trunc(Number(taxFeeInput)),
          effectiveFromPaidDate: taxEffectiveDateInput.trim(),
          taxNote: taxNoteInput.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        taxSettings?: TaxSettings;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || '세율 설정 저장 실패');
      }
      if (json.taxSettings) setTaxSettings(json.taxSettings);
      setNotice(`✓ ${json.message || '세율 및 수수료 설정이 저장되었습니다.'}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '세율 설정 오류');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={() => {
        clearSensitiveState();
        onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-6xl flex-col gap-3 rounded-xl border border-indigo-500/70 bg-slate-900 p-4 sm:p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-bold text-indigo-300">
              💸 저자 수익 엔스 출금 · 정산 관리 (협회장님 전용)
            </h2>
            <p className="text-[11px] text-slate-400">
              KOTERA 단일 법인 정산 · 기본 마스킹 표시 · 원문 열람 시 재인증 및 감사로그 필수 · 알바생 급여명세서와 완전 분리
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              clearSensitiveState();
              onClose();
            }}
            className="text-sm font-bold text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
          <div className="rounded-lg border border-amber-500/40 bg-slate-950 p-2">
            <div className="text-[10px] text-slate-400">신청 대기 (REQUESTED)</div>
            <div className="text-sm font-extrabold text-amber-300">
              {summary.requestedCount}건 · {summary.requestedEns.toLocaleString()}원
            </div>
          </div>
          <div className="rounded-lg border border-indigo-500/40 bg-slate-950 p-2">
            <div className="text-[10px] text-slate-400">승인·이체대기</div>
            <div className="text-sm font-extrabold text-indigo-300">
              {summary.approvedCount}건 · {summary.approvedEns.toLocaleString()}원
            </div>
          </div>
          <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-2">
            <div className="text-[10px] text-slate-400">지급 완료 (PAID)</div>
            <div className="text-sm font-extrabold text-emerald-300">
              {summary.paidCount}건 · {summary.paidNetKrw.toLocaleString()}원
            </div>
          </div>
          <div className="rounded-lg border border-cyan-500/40 bg-slate-950 p-2">
            <div className="text-[10px] text-slate-400">협회 이체수수료 누적</div>
            <div className="text-sm font-extrabold text-cyan-300">
              {summary.totalFeeKrw.toLocaleString()}원
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('LIST')}
            className={`rounded-md py-1.5 font-bold transition ${
              activeTab === 'LIST' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            📋 신청 목록 · 승인 · 지급
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('EXPORT')}
            className={`rounded-md py-1.5 font-bold transition ${
              activeTab === 'EXPORT' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            📥 세무 정산 CSV 내보내기
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('TAX')}
            className={`rounded-md py-1.5 font-bold transition ${
              activeTab === 'TAX' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            ⚙️ 세율 · 수수료 설정
          </button>
        </div>

        {errorMsg && (
          <div className="rounded border border-rose-500/60 bg-rose-950/50 px-3 py-1.5 text-xs font-semibold text-rose-200">
            {errorMsg}
          </div>
        )}
        {notice && (
          <div className="rounded border border-emerald-500/60 bg-emerald-950/40 px-3 py-1.5 text-xs font-semibold text-emerald-200">
            {notice}
          </div>
        )}

        {activeTab === 'LIST' && (
          <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden md:grid-cols-12">
            <div className="md:col-span-6 flex min-h-0 flex-col gap-2">
              <div className="flex flex-wrap gap-1.5 text-xs">
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    const next = e.target.value;
                    setStatusFilter(next);
                    void fetchList({ status: next });
                  }}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200"
                >
                  <option value="ALL">전체 상태</option>
                  <option value="REQUESTED">신청 대기</option>
                  <option value="APPROVED_DEDUCTED">승인·차감 완료</option>
                  <option value="PAID">지급 완료</option>
                  <option value="REJECTED">반려</option>
                  <option value="CANCELED">신청 취소</option>
                </select>
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void fetchList();
                  }}
                  placeholder="신청번호 / 이메일 / 닉네임 검색"
                  className="flex-1 min-w-[140px] rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void fetchList()}
                  className="rounded bg-cyan-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-cyan-500 disabled:opacity-50"
                >
                  {loading ? '조회중' : '↻ 조회'}
                </button>
              </div>

              <div className="min-h-[240px] flex-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2 space-y-1.5">
                {items.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    표시할 출금 신청건이 없습니다.
                  </div>
                ) : (
                  items.map((item) => {
                    const active = item.id === selectedId;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectItem(item)}
                        className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                          active
                            ? 'border-indigo-400 bg-indigo-950/35'
                            : 'border-slate-800 bg-slate-900 hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-cyan-300">{item.requestNo}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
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
                        <div className="mt-1 flex items-center justify-between gap-2">
                          <span className="truncate text-slate-200">{item.email}</span>
                          <span className="shrink-0 font-extrabold text-amber-200">
                            {item.amountEns.toLocaleString()}엔스
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
                          <span>
                            {item.holderNameMasked} · {item.bankName} ({item.accountNumberMasked})
                          </span>
                          <span>{String(item.requestedAt || '').slice(0, 16)}</span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="md:col-span-6 flex min-h-0 flex-col gap-2.5 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
              {!selectedItem ? (
                <div className="py-16 text-center text-xs text-slate-500">
                  좌측 목록에서 출금 신청건을 선택하세요.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                    <div>
                      <div className="font-mono text-sm font-bold text-cyan-300">
                        {selectedItem.requestNo}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {selectedItem.email} · {selectedItem.statusLabel}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-extrabold text-amber-200">
                        {selectedItem.amountEns.toLocaleString()}엔스
                      </div>
                      <div className="text-[10px] text-slate-400">
                        수수료(협회부담): {selectedItem.transferFeeKrw.toLocaleString()}원
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                      <span className="font-bold text-slate-200">
                        {selectedItem.piiPurged
                          ? '🛡️ 개인정보 원문 파기됨 (마스킹만 보존)'
                          : revealedPii
                            ? '🔓 개인정보 원문 (임시 표시)'
                            : '🔒 개인정보 (마스킹)'}
                      </span>
                      {!selectedItem.piiPurged && (
                        revealedPii ? (
                          <button
                            type="button"
                            onClick={() => setRevealedPii(null)}
                            className="rounded border border-slate-600 bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                          >
                            다시 가리기
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setShowReauthBox((prev) => !prev)}
                            className="rounded border border-amber-500/70 bg-amber-950/60 px-2 py-0.5 text-[10px] font-bold text-amber-200 hover:bg-amber-900"
                          >
                            재인증 후 원문 열람
                          </button>
                        )
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div>
                        <span className="text-slate-400">예금주: </span>
                        <span className="font-semibold text-white">
                          {revealedPii ? revealedPii.holderName : selectedItem.holderNameMasked}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400">연락처: </span>
                        <span className="font-mono text-white">
                          {revealedPii ? revealedPii.phone : selectedItem.phoneMasked}
                        </span>
                      </div>
                      <div className="col-span-2">
                        <span className="text-slate-400">주민등록번호: </span>
                        <span className="font-mono font-semibold text-amber-200">
                          {revealedPii ? revealedPii.rrn : selectedItem.rrnMasked}
                        </span>
                      </div>
                      <div className="col-span-2">
                        <span className="text-slate-400">계좌정보: </span>
                        <span className="font-mono font-semibold text-emerald-200">
                          {selectedItem.bankName}{' '}
                          {revealedPii ? revealedPii.accountNumber : selectedItem.accountNumberMasked}
                        </span>
                      </div>
                    </div>

                    {showReauthBox && !revealedPii && (
                      <div className="mt-2 space-y-1.5 rounded border border-amber-600/60 bg-slate-950 p-2">
                        <input
                          type="password"
                          value={reauthPasscode}
                          onChange={(e) => setReauthPasscode(e.target.value)}
                          placeholder="협회장 인증번호 재입력"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
                        />
                        <input
                          value={reauthReason}
                          onChange={(e) => setReauthReason(e.target.value)}
                          placeholder="열람 사유 (감사로그 기록)"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
                        />
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleRevealPii()}
                          className="w-full rounded bg-amber-500 py-1.5 text-[11px] font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                        >
                          재인증 확인 및 원문 열람
                        </button>
                      </div>
                    )}
                  </div>

                  {selectedItem.status !== 'REQUESTED' && (
                    <div className="grid grid-cols-3 gap-1.5 rounded border border-slate-800 bg-slate-900/50 p-2 text-center text-[10px]">
                      <div>
                        <div className="text-slate-400">세전금액</div>
                        <div className="font-bold text-white">
                          {(selectedItem.grossKrw ?? selectedItem.amountEns).toLocaleString()}원
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">원천세 합계</div>
                        <div className="font-bold text-rose-300">
                          {((selectedItem.incomeTaxKrw || 0) + (selectedItem.localTaxKrw || 0)).toLocaleString()}원
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">실지급액</div>
                        <div className="font-bold text-emerald-300">
                          {(selectedItem.netPayoutKrw ?? selectedItem.amountEns).toLocaleString()}원
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedItem.status === 'REQUESTED' && (
                    <div className="space-y-2 rounded-lg border border-indigo-700/60 bg-indigo-950/20 p-2.5">
                      {(() => {
                        const incomeBps = taxSettings?.incomeTaxRateBps ?? 200;
                        const localBps = taxSettings?.localTaxRateBps ?? 20;
                        const gross = selectedItem.amountEns;
                        const incTax = Math.floor((gross * incomeBps) / 10000);
                        const locTax = Math.floor((gross * localBps) / 10000);
                        const totalTax = incTax + locTax;
                        const net = Math.max(0, gross - totalTax);
                        const totalPct = ((incomeBps + localBps) / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
                        return (
                          <div className="rounded-lg border border-emerald-500/50 bg-slate-950 p-2.5 text-[11px] space-y-1">
                            <div className="flex items-center justify-between text-slate-300">
                              <span>세전 신청금액</span>
                              <span className="font-mono font-bold text-white">{gross.toLocaleString()}원</span>
                            </div>
                            <div className="flex items-center justify-between text-rose-300">
                              <span>원천징수 예정 ({totalPct}%)</span>
                              <span className="font-mono font-bold">-{totalTax.toLocaleString()}원 (소득 {incTax.toLocaleString()} + 지방 {locTax.toLocaleString()})</span>
                            </div>
                            <div className="flex items-center justify-between border-t border-slate-800 pt-1 text-xs font-extrabold text-emerald-300">
                              <span>승인 후 실제 송금 예정액</span>
                              <span className="font-mono text-sm">{net.toLocaleString()}원</span>
                            </div>
                          </div>
                        );
                      })()}
                      <input
                        value={adminMemo}
                        onChange={(e) => setAdminMemo(e.target.value)}
                        placeholder="관리자 메모 (선택)"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleApprove()}
                        className="w-full rounded-lg bg-emerald-600 py-2 text-xs font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        ✓ 확인 승인 (저자 수익 엔스 차감 트랜잭션 실행)
                      </button>
                      <div className="flex gap-1.5 pt-1 border-t border-slate-800">
                        <input
                          value={rejectReason}
                          onChange={(e) => setRejectReason(e.target.value)}
                          placeholder="반려 사유 입력 (예: 본인 명의 불일치)"
                          className="flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => void handleReject()}
                          className="rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-600 disabled:opacity-50"
                        >
                          반려
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedItem.status === 'APPROVED_DEDUCTED' && (
                    <div className="space-y-2 rounded-lg border border-emerald-700/60 bg-emerald-950/20 p-2.5">
                      <div className="text-[11px] font-bold text-emerald-300">
                        계좌 이체 완료 후 PAID 전환
                      </div>
                      {(() => {
                        const gross = selectedItem.grossKrw ?? selectedItem.amountEns;
                        const incTax = selectedItem.incomeTaxKrw ?? 0;
                        const locTax = selectedItem.localTaxKrw ?? 0;
                        const totalTax = incTax + locTax;
                        const net = selectedItem.netPayoutKrw ?? Math.max(0, gross - totalTax);
                        const totalPct = (((selectedItem.incomeTaxRateBps ?? 0) + (selectedItem.localTaxRateBps ?? 0)) / 100)
                          .toFixed(2)
                          .replace(/\.00$/, '')
                          .replace(/(\.\d)0$/, '$1');
                        return (
                          <div className="rounded-lg border-2 border-emerald-400/80 bg-slate-950 p-3 text-center space-y-1">
                            <div className="text-[11px] font-bold text-emerald-300">
                              🏦 실제 협회 계좌에서 송금할 금액 (원천징수 {totalPct}% 공제 후)
                            </div>
                            <div className="font-mono text-xl font-extrabold text-emerald-200">
                              {net.toLocaleString()}원
                            </div>
                            <div className="text-[10px] text-slate-300">
                              세전 {gross.toLocaleString()}원 − 원천세 {totalTax.toLocaleString()}원 (소득세 {incTax.toLocaleString()}원 + 지방소득세 {locTax.toLocaleString()}원) · 협회 이체수수료 {selectedItem.transferFeeKrw.toLocaleString()}원 별도
                            </div>
                          </div>
                        );
                      })()}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="date"
                          value={paidDate}
                          onChange={(e) => setPaidDate(e.target.value)}
                          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                        <input
                          value={transferRef}
                          onChange={(e) => setTransferRef(e.target.value)}
                          placeholder="이체확인증/거래번호 (필수)"
                          className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                      <input
                        value={adminMemo}
                        onChange={(e) => setAdminMemo(e.target.value)}
                        placeholder="관리자 메모 (선택)"
                        className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleMarkPaid()}
                        className="w-full rounded-lg bg-indigo-600 py-2 text-xs font-extrabold text-white hover:bg-indigo-500 disabled:opacity-50"
                      >
                        💸 지급 완료 (PAID) 전환하기
                      </button>
                    </div>
                  )}

                  {selectedItem.status === 'PAID' && (
                    <div className="rounded border border-emerald-700/60 bg-emerald-950/30 p-2.5 text-[11px] text-emerald-200 space-y-1.5">
                      <div>
                        지급 완료일: <b>{String(selectedItem.paidAt || '').slice(0, 10)}</b> · 참조번호:{' '}
                        <b>{selectedItem.transferRef || '-'}</b>
                      </div>
                      <div>
                        실지급액: <b>{(selectedItem.netPayoutKrw ?? selectedItem.amountEns).toLocaleString()}원</b>{' '}
                        (세전 {(selectedItem.grossKrw ?? selectedItem.amountEns).toLocaleString()}원 / 원천세 -{((selectedItem.incomeTaxKrw || 0) + (selectedItem.localTaxKrw || 0)).toLocaleString()}원)
                      </div>
                      <div className="border-t border-emerald-800/60 pt-1.5 flex items-center justify-between gap-2">
                        {selectedItem.piiPurged ? (
                          <span className="text-[10px] font-bold text-cyan-300">
                            ✓ 민감 개인정보 원문(주민번호·계좌·연락처·성명) 영구 파기 완료
                          </span>
                        ) : (
                          <>
                            <span className="text-[10px] text-slate-300">세무사 제출 완료 후 원문 삭제 가능</span>
                            <button
                              type="button"
                              onClick={() => setShowPurgeBox((prev) => !prev)}
                              className="rounded border border-rose-500/70 bg-rose-950/70 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-900"
                            >
                              🗑️ 민감 원문 파기
                            </button>
                          </>
                        )}
                      </div>
                      {showPurgeBox && !selectedItem.piiPurged && (
                        <div className="space-y-1.5 rounded border border-rose-600/60 bg-slate-950 p-2">
                          <input
                            type="password"
                            value={purgePasscode}
                            onChange={(e) => setPurgePasscode(e.target.value)}
                            placeholder="협회장 인증번호 재입력"
                            className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
                          />
                          <input
                            value={purgeReason}
                            onChange={(e) => setPurgeReason(e.target.value)}
                            placeholder="파기 사유 (예: 기장세무사 제출 및 신고 완료)"
                            className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
                          />
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => void handlePurgePii('SINGLE')}
                            className="w-full rounded bg-rose-600 py-1.5 text-[11px] font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            재인증 확인 및 이 건 민감 원문 영구 파기
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-1 border-t border-slate-800 pt-2">
                    <div className="text-[11px] font-bold text-slate-300">감사로그</div>
                    <div className="max-h-32 overflow-y-auto space-y-1 text-[10px]">
                      {auditLogs.length === 0 ? (
                        <div className="text-slate-500">감사로그가 없습니다.</div>
                      ) : (
                        auditLogs.map((log) => (
                          <div
                            key={log.id}
                            className="rounded border border-slate-800 bg-slate-900 px-2 py-1 flex items-center justify-between gap-2"
                          >
                            <span className="truncate text-slate-200">
                              <b className="text-cyan-300">{log.action}</b> · {log.reason || '-'}
                            </span>
                            <span className="shrink-0 font-mono text-slate-500">
                              {String(log.created_at || '').slice(5, 16)}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {activeTab === 'EXPORT' && (
          <div className="space-y-3 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs">
            <div className="rounded border border-amber-500/50 bg-amber-950/30 p-3 text-[11px] text-amber-100">
              <b>세무 분리 원칙:</b> 본 CSV 파일은 <b>저자 수익 엔스 현금 정산 전용</b>이며, 알바생(근로/일용) 급여명세서와 반드시 별도 파일/시트로 분리 보관·신고하십시오. (UTF-8 BOM 적용 — 엑셀에서 한글 깨짐 없이 바로 열림)
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">상태 필터</label>
                <select
                  value={expStatus}
                  onChange={(e) => setExpStatus(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="PAID">지급 완료(PAID)만</option>
                  <option value="APPROVED_DEDUCTED">승인·이체대기만</option>
                  <option value="ALL">전체 상태</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">2027년 지급분 구분</label>
                <select
                  value={expPeriod}
                  onChange={(e) => setExpPeriod(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="ALL">전체 기간</option>
                  <option value="PRE_2027">2026년 이전 지급분</option>
                  <option value="FROM_2027">2027-01-01 이후 지급분</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">시작일</label>
                <input
                  type="date"
                  value={expFromDate}
                  onChange={(e) => setExpFromDate(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">종료일</label>
                <input
                  type="date"
                  value={expToDate}
                  onChange={(e) => setExpToDate(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleExportCsv(false)}
              className="w-full rounded-lg bg-emerald-600 py-2.5 text-xs font-extrabold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              📥 마스킹 정산 CSV 다운로드 (내부 검토용)
            </button>

            <div className="space-y-2 rounded-lg border border-rose-700/60 bg-rose-950/20 p-3">
              <div className="font-bold text-rose-200">
                🔓 기장세무사 제출용 원문 포함 CSV 다운로드 (재인증·감사로그 필수)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="password"
                  value={expReauthCode}
                  onChange={(e) => setExpReauthCode(e.target.value)}
                  placeholder="협회장 인증번호 재입력"
                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  value={expReason}
                  onChange={(e) => setExpReason(e.target.value)}
                  placeholder="다운로드 사유 (감사로그 기록)"
                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleExportCsv(true)}
                  className="w-full rounded-lg bg-amber-500 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  재인증 후 원문 포함 CSV 다운로드
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handlePurgePii('ALL_PAID')}
                  className="w-full rounded-lg bg-rose-700 py-2 text-xs font-extrabold text-white hover:bg-rose-600 disabled:opacity-50"
                >
                  🗑️ 지급완료(PAID) 전체 원문 일괄 파기
                </button>
              </div>
              <div className="text-[10px] text-rose-200/80">
                ※ 반드시 기장세무사 제출용 원문 CSV를 먼저 내려받은 뒤 &apos;일괄 파기&apos;를 실행하세요. 정산 원장·마스킹 기록은 영구 보존됩니다.
              </div>
            </div>
          </div>
        )}

        {activeTab === 'TAX' && (
          <div className="space-y-3 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs">
            <div className="rounded border border-cyan-500/40 bg-cyan-950/20 p-3 text-[11px] text-cyan-100">
              세율·수수료 변경은 <b>변경 이후 새로 승인되는 건부터 스냅샷으로 반영</b>됩니다. 이미 승인·지급된 기존 원장 금액은 소급 변경되지 않습니다.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-300">규칙 버전명</label>
                <input
                  value={taxVersionInput}
                  onChange={(e) => setTaxVersionInput(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-300">적용 기준 지급일 (YYYY-MM-DD)</label>
                <input
                  type="date"
                  value={taxEffectiveDateInput}
                  onChange={(e) => setTaxEffectiveDateInput(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-300">소득세율 (%) — 예: 3</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={50}
                  value={taxIncomePctInput}
                  onChange={(e) => setTaxIncomePctInput(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-300">지방소득세율 (%) — 예: 0.3</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={10}
                  value={taxLocalPctInput}
                  onChange={(e) => setTaxLocalPctInput(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-300">협회 건당 이체수수료 (원)</label>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={taxFeeInput}
                  onChange={(e) => setTaxFeeInput(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-300">비고 (기장세무사 확정 메모 등)</label>
                <input
                  value={taxNoteInput}
                  onChange={(e) => setTaxNoteInput(e.target.value)}
                  className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                />
              </div>
            </div>
            {taxSettings && (
              <div className="text-[10px] text-slate-400">
                최근 변경: {taxSettings.updatedBy} ({String(taxSettings.updatedAt || '').slice(0, 16)})
              </div>
            )}
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSaveTaxSettings()}
              className="w-full rounded-lg bg-amber-500 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              세율 · 수수료 설정 저장
            </button>
          </div>
        )}
      </div>
    </div>
  );
}