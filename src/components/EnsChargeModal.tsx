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

type ModalTab = 'WALLET' | 'LOGS' | 'NOTICES';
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

  useEffect(() => {
    if (!isOpen || !email) return;
    void fetchNotices();
    if (activeTab === 'LOGS') {
      void fetchLogs();
    }
  }, [isOpen, email, activeTab]);

  if (!isOpen) return null;

  const shortfall = Math.max(0, ultraMinBalance - balanceEns);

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

        <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-800 bg-slate-950 p-1 text-xs">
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
            onClick={() => setActiveTab('LOGS')}
            className={`rounded-md py-2 font-bold transition ${
              activeTab === 'LOGS'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            📜 사용·충전 내역서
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
            🎁 받은 선물 쪽지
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
