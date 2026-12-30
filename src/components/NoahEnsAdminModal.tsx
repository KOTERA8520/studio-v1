'use client';

import React, { useEffect, useState } from 'react';

interface EnsUserItem {
  email: string;
  nickname: string;
  balance_ens: number;
  earned_ens: number;
  updated_at: string;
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

interface EarnedEnsLogItem {
  id: number;
  email: string;
  delta_ens: number;
  earned_after: number;
  reason: string;
  ref_type: string;
  actor_email: string;
  created_at: string;
}

interface FreeChargeLogItem {
  id: number;
  email: string;
  amount_ens: number;
  reason: string;
  year_month: string;
  created_at: string;
}

interface NoahEnsAdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  passcode: string;
}

export default function NoahEnsAdminModal({
  isOpen,
  onClose,
  passcode,
}: NoahEnsAdminModalProps) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState<EnsUserItem[]>([]);
  const [selectedEmail, setSelectedEmail] = useState('');
  const [selectedUser, setSelectedUser] = useState<EnsUserItem | null>(null);
  const [logs, setLogs] = useState<EnsLogItem[]>([]);
  const [earnedLogs, setEarnedLogs] = useState<EarnedEnsLogItem[]>([]);
  const [targetType, setTargetType] = useState<'BALANCE' | 'EARNED'>('BALANCE');
  const [adminTab, setAdminTab] = useState<'ADJUST' | 'FREE_CHARGES'>('ADJUST');
  const [fcLoading, setFcLoading] = useState(false);
  const [fcSummary, setFcSummary] = useState({
    yearMonth: '',
    monthlyCount: 0,
    monthlyEns: 0,
    monthlyCapEns: 30000,
    totalCount: 0,
    totalEns: 0,
  });
  const [fcItems, setFcItems] = useState<FreeChargeLogItem[]>([]);
  const [deltaInput, setDeltaInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [giftMessageInput, setGiftMessageInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');

  const fetchUsers = async (q: string, detailEmail?: string) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (detailEmail) params.set('detailEmail', detailEmail);
      const res = await fetch(`/api/noah/ens-admin?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
        headers: { 'x-chairman-passcode': passcode },
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        users?: EnsUserItem[];
        logs?: EnsLogItem[];
        earnedLogs?: EarnedEnsLogItem[];
        error?: string;
      };
      if (!res.ok || !json.success) {
        setNotice(json.error || '회원 목록 조회 실패');
        return;
      }
      setUsers(json.users || []);
      if (detailEmail) {
        setLogs(json.logs || []);
        setEarnedLogs(json.earnedLogs || []);
        const found = (json.users || []).find((u) => u.email === detailEmail) || null;
        if (found) setSelectedUser(found);
      }
    } catch {
      setNotice('통신 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  const fetchFreeCharges = async () => {
    setFcLoading(true);
    try {
      const res = await fetch('/api/noah/ens-admin?mode=free_charges', {
        cache: 'no-store',
        credentials: 'include',
        headers: { 'x-chairman-passcode': passcode },
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        yearMonth?: string;
        monthlyCount?: number;
        monthlyEns?: number;
        monthlyCapEns?: number;
        totalCount?: number;
        totalEns?: number;
        items?: FreeChargeLogItem[];
        error?: string;
      };
      if (!res.ok || !json.success) {
        setNotice(json.error || '무료충전 내역 조회 실패');
        return;
      }
      setFcSummary({
        yearMonth: json.yearMonth || '',
        monthlyCount: Number(json.monthlyCount || 0),
        monthlyEns: Number(json.monthlyEns || 0),
        monthlyCapEns: Number(json.monthlyCapEns || 30000),
        totalCount: Number(json.totalCount || 0),
        totalEns: Number(json.totalEns || 0),
      });
      setFcItems(Array.isArray(json.items) ? json.items : []);
    } catch {
      setNotice('무료충전 내역 통신 오류');
    } finally {
      setFcLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setNotice('');
    if (adminTab === 'FREE_CHARGES') {
      void fetchFreeCharges();
    } else {
      void fetchUsers(query, selectedEmail || undefined);
    }
  }, [isOpen, adminTab]);

  if (!isOpen) return null;

  const parsedDelta = deltaInput.trim() ? Math.trunc(Number(deltaInput)) : 0;
  const baseBalance = selectedUser
    ? (targetType === 'EARNED' ? selectedUser.earned_ens : selectedUser.balance_ens)
    : (targetType === 'EARNED' ? 0 : 100);
  const previewAfter =
    Number.isFinite(parsedDelta) && parsedDelta !== 0 ? baseBalance + parsedDelta : null;

  const handleSelectEmail = (u: EnsUserItem) => {
    setSelectedEmail(u.email);
    setSelectedUser(u);
    setNotice('');
    void fetchUsers(query, u.email);
  };

  const handleApplyDelta = async () => {
    const targetEmail = (selectedEmail || query).trim().toLowerCase();
    if (!targetEmail || !targetEmail.includes('@')) {
      setNotice('충전·차감할 구글 이메일(@gmail.com)을 선택하거나 정확히 입력해 주세요.');
      return;
    }
    if (!Number.isFinite(parsedDelta) || parsedDelta === 0) {
      setNotice('0이 아닌 정수(예: 10000 또는 -5000)를 입력해 주세요.');
      return;
    }

    setSubmitting(true);
    setNotice('');
    try {
      const res = await fetch('/api/noah/ens-admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-chairman-passcode': passcode },
        credentials: 'include',
        body: JSON.stringify({
          passcode,
          email: targetEmail,
          targetType,
          deltaEns: parsedDelta,
          reason: reasonInput.trim(),
          giftMessage: giftMessageInput.trim(),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: EnsUserItem;
        logs?: EnsLogItem[];
        earnedLogs?: EarnedEnsLogItem[];
        error?: string;
      };
      if (!res.ok || !json.success || !json.user) {
        setNotice(json.error || '포인트 조정 실패');
        return;
      }
      setSelectedUser(json.user);
      setSelectedEmail(json.user.email);
      setLogs(json.logs || []);
      setEarnedLogs(json.earnedLogs || []);
      const sentGift = Boolean(giftMessageInput.trim());
      setDeltaInput('');
      setReasonInput('');
      setGiftMessageInput('');
      const afterText = targetType === 'EARNED'
        ? `저자 수익 ${json.user.earned_ens.toLocaleString()}엔스`
        : `충전 잔액 ${json.user.balance_ens.toLocaleString()}엔스`;
      setNotice(
        `✓ ${json.user.email} 적용 완료 → 현재 ${afterText}${sentGift ? ' (쪽지 함께 발송됨)' : ''}`,
      );
      void fetchUsers(query, json.user.email);
    } catch {
      setNotice('조정 요청 중 오류가 발생했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col gap-3 rounded-xl border border-amber-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 className="text-base font-bold text-amber-300">💎 엔스포인트 관리 (협회장님 전용)</h2>
            <p className="text-[11px] text-slate-400">
              이메일 검색 → 대상 선택 → 가감액(+충전 / -차감) 입력 방식 (직접 덮어쓰기 차단)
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

        <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
          <button
            type="button"
            onClick={() => setAdminTab('ADJUST')}
            className={`rounded-md py-1.5 font-bold transition ${
              adminTab === 'ADJUST' ? 'bg-amber-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            💎 포인트 조정
          </button>
          <button
            type="button"
            onClick={() => setAdminTab('FREE_CHARGES')}
            className={`rounded-md py-1.5 font-bold transition ${
              adminTab === 'FREE_CHARGES' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            🎁 무료충전 내역 (200엔스/30일)
          </button>
        </div>

        {adminTab === 'FREE_CHARGES' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
            <div className="grid grid-cols-3 gap-2 text-center text-xs">
              <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-2.5">
                <div className="text-[10px] text-slate-400">이번 달 ({fcSummary.yearMonth || '-'}) 건수</div>
                <div className="text-base font-extrabold text-emerald-300">{fcSummary.monthlyCount}건</div>
              </div>
              <div className="rounded-lg border border-amber-500/40 bg-slate-950 p-2.5">
                <div className="text-[10px] text-slate-400">이번 달 지급 / 상한</div>
                <div className="text-sm font-extrabold text-amber-300">
                  {fcSummary.monthlyEns.toLocaleString()} / {fcSummary.monthlyCapEns.toLocaleString()}엔스
                </div>
              </div>
              <div className="rounded-lg border border-cyan-500/40 bg-slate-950 p-2.5">
                <div className="text-[10px] text-slate-400">누적 지급 합계</div>
                <div className="text-sm font-extrabold text-cyan-300">
                  {fcSummary.totalCount}건 · {fcSummary.totalEns.toLocaleString()}엔스
                </div>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                disabled={fcLoading}
                onClick={() => void fetchFreeCharges()}
                className="rounded border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {fcLoading ? '조회 중...' : '↻ 새로고침'}
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2 space-y-1.5 text-xs">
              {fcItems.length === 0 ? (
                <div className="py-10 text-center text-slate-500">아직 무료충전 요청 내역이 없습니다.</div>
              ) : (
                fcItems.map((it) => (
                  <div key={it.id} className="rounded-lg border border-slate-800 bg-slate-900 p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white truncate">{it.email}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-extrabold text-emerald-300">+{it.amount_ens.toLocaleString()}엔스</span>
                        <span className="font-mono text-[10px] text-slate-400">{String(it.created_at || '').slice(0, 16)}</span>
                      </div>
                    </div>
                    <p className="whitespace-pre-wrap text-[11px] text-amber-100 leading-relaxed">
                      사유: {it.reason}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void fetchUsers(query);
                }}
                placeholder="구글 이메일 앞부분 검색 (예: kotera8520)"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              />
              <button
                type="button"
                onClick={() => void fetchUsers(query)}
                disabled={loading}
                className="rounded-lg bg-cyan-600 px-3 py-2 text-xs font-bold text-white hover:bg-cyan-500 disabled:opacity-50"
              >
                {loading ? '검색중' : '검색'}
              </button>
            </div>

            <div className="max-h-72 flex-1 space-y-1.5 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950 p-2">
              {users.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400">
                  검색된 회원이 없습니다. 우측에 전체 이메일을 직접 입력하면 기본 100엔스와 함께 신규 적립됩니다.
                </div>
              ) : (
                users.map((u) => {
                  const active = selectedEmail === u.email;
                  return (
                    <button
                      key={u.email}
                      type="button"
                      onClick={() => handleSelectEmail(u)}
                      className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                        active
                          ? 'border-amber-400 bg-amber-950/30 text-amber-100'
                          : 'border-slate-800 bg-slate-900 hover:border-slate-700 text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-bold">{u.email}</span>
                        <span className="shrink-0 font-extrabold text-emerald-300">
                          {u.balance_ens.toLocaleString()}엔스
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[10px] text-slate-400">
                        <span>{u.nickname || '회원'}</span>
                        <span>수익 {u.earned_ens.toLocaleString()}엔스</span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3">
            <div className="space-y-1">
              <div className="text-[11px] text-slate-400">선택된 구글 이메일</div>
              <input
                value={selectedEmail}
                onChange={(e) => {
                  setSelectedEmail(e.target.value);
                  setSelectedUser(users.find((u) => u.email === e.target.value.trim().toLowerCase()) || null);
                }}
                placeholder="example@gmail.com"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-bold text-white"
              />
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setTargetType('BALANCE')}
                  className={`rounded-md border py-1.5 font-bold transition ${
                    targetType === 'BALANCE'
                      ? 'border-emerald-400 bg-emerald-950/60 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  💎 충전 엔스
                </button>
                <button
                  type="button"
                  onClick={() => setTargetType('EARNED')}
                  className={`rounded-md border py-1.5 font-bold transition ${
                    targetType === 'EARNED'
                      ? 'border-cyan-400 bg-cyan-950/60 text-cyan-200'
                      : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  💸 저자 수익 엔스
                </button>
              </div>
              {targetType === 'EARNED' && (
                <div className="rounded border border-amber-500/50 bg-amber-950/30 px-2 py-1 text-[10px] text-amber-200">
                  ⚠️ 현금 출금 대상 수익 엔스입니다. 사유 입력 필수 (원장 <code>earned_ens_logs</code> 기록)
                </div>
              )}
              {selectedUser ? (
                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="text-slate-300">
                    현재 {targetType === 'EARNED' ? '저자 수익 엔스' : '충전 엔스'}
                  </span>
                  <span className={`font-extrabold ${targetType === 'EARNED' ? 'text-cyan-300' : 'text-emerald-300'}`}>
                    {(targetType === 'EARNED' ? selectedUser.earned_ens : selectedUser.balance_ens).toLocaleString()}엔스
                  </span>
                </div>
              ) : (
                <div className="pt-1 text-[10px] text-amber-300">
                  {targetType === 'EARNED'
                    ? '신규 이메일인 경우 저자 수익 엔스 0 + 입력액으로 적립됩니다.'
                    : '신규 이메일인 경우 기본 100엔스 + 입력액으로 적립됩니다.'}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap gap-1">
                {[1000, 5000, 10000, 50000, -1000, -5000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDeltaInput(String(preset))}
                    className={`rounded border px-2 py-1 text-[10px] font-bold ${
                      preset > 0
                        ? 'border-emerald-700 bg-emerald-950/60 text-emerald-300 hover:bg-emerald-900'
                        : 'border-rose-700 bg-rose-950/60 text-rose-300 hover:bg-rose-900'
                    }`}
                  >
                    {preset > 0 ? `+${preset.toLocaleString()}` : preset.toLocaleString()}
                  </button>
                ))}
              </div>
              <input
                type="number"
                value={deltaInput}
                onChange={(e) => setDeltaInput(e.target.value)}
                placeholder="가감 엔스 입력 (예: 10000 또는 -5000)"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-bold text-amber-200"
              />
              <input
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder="사유 메모 (예: 1만원 무통장 입금 확인 / 오입금 환불)"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
              />
              <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-slate-900/70 p-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[11px] font-bold text-amber-300">🎁 선물 쪽지 멘트 (선택 · 유저 팝업/우편함)</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (!reasonInput.trim()) setReasonInput('협회장님 응원 선물');
                        setGiftMessageInput(
                          '엔스튜디오를 이용해 주셔서 진심으로 감사드립니다! 감사의 마음으로 엔스를 선물로 드립니다. 주변에도 많이 홍보해 주시고, 처음이라 부족하고 불편한 점은 너그러이 혜량해 주십시오.'
                        );
                      }}
                      className="rounded border border-amber-600/60 bg-amber-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-900"
                    >
                      홍보 감사 템플릿
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!reasonInput.trim()) setReasonInput('오픈 초기 양해 선물');
                        setGiftMessageInput(
                          '오픈 초기라 아직 다듬어가는 중이라 불편한 점이 많으실 줄 압니다. 너그러이 혜량해 주시길 부탁드리며, 응원의 마음으로 엔스를 선물로 드립니다! 많은 이용과 홍보 부탁드립니다.'
                        );
                      }}
                      className="rounded border border-cyan-600/60 bg-cyan-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-900"
                    >
                      양해 부탁 템플릿
                    </button>
                  </div>
                </div>
                <textarea
                  rows={3}
                  value={giftMessageInput}
                  onChange={(e) => setGiftMessageInput(e.target.value)}
                  placeholder="비워두면 쪽지 없이 포인트만 반영됩니다. 입력 시 유저가 입장할 때 축하 팝업과 우편함으로 전달됩니다."
                  className="w-full resize-none rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-[11px] text-amber-100 placeholder:text-slate-500"
                />
              </div>
              {previewAfter !== null && (
                <div className="rounded border border-amber-500/40 bg-amber-950/30 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
                  적용 미리보기: {baseBalance.toLocaleString()} →{' '}
                  <span className={previewAfter < 0 ? 'text-rose-400' : 'text-emerald-300'}>
                    {previewAfter.toLocaleString()}엔스
                  </span>
                </div>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleApplyDelta()}
                className={`w-full rounded-lg py-2 text-xs font-extrabold disabled:opacity-50 ${
                  targetType === 'EARNED'
                    ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                    : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
                }`}
              >
                {submitting
                  ? '적용 중...'
                  : targetType === 'EARNED'
                    ? '저자 수익 엔스 반영하기'
                    : '충전 엔스 반영하기'}
              </button>
            </div>

            {notice && (
              <div className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300">
                {notice}
              </div>
            )}

            <div className="space-y-1 border-t border-slate-800 pt-2">
              <div className="text-[11px] font-bold text-slate-300">
                최근 {targetType === 'EARNED' ? '저자 수익 엔스' : '충전 엔스'} 변동 이력
              </div>
              <div className="max-h-36 space-y-1 overflow-y-auto text-[10px]">
                {targetType === 'EARNED' ? (
                  earnedLogs.length === 0 ? (
                    <div className="text-slate-500">수익 엔스 이력이 없습니다.</div>
                  ) : (
                    earnedLogs.map((l) => (
                      <div
                        key={l.id}
                        className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900 px-2 py-1"
                      >
                        <span className="truncate text-slate-300">{l.reason}</span>
                        <span
                          className={`shrink-0 font-bold ${
                            l.delta_ens >= 0 ? 'text-cyan-300' : 'text-rose-300'
                          }`}
                        >
                          {l.delta_ens >= 0 ? `+${l.delta_ens.toLocaleString()}` : l.delta_ens.toLocaleString()} (수익 {l.earned_after.toLocaleString()})
                        </span>
                      </div>
                    ))
                  )
                ) : logs.length === 0 ? (
                  <div className="text-slate-500">이력이 없습니다.</div>
                ) : (
                  logs.map((l) => (
                    <div
                      key={l.id}
                      className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900 px-2 py-1"
                    >
                      <span className="truncate text-slate-300">{l.reason}</span>
                      <span
                        className={`shrink-0 font-bold ${
                          l.delta_ens >= 0 ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {l.delta_ens >= 0 ? `+${l.delta_ens.toLocaleString()}` : l.delta_ens.toLocaleString()} (잔 {l.balance_after.toLocaleString()})
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
