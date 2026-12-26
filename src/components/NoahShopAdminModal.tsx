'use client';

import React, { useEffect, useState } from 'react';

interface AdminShopItem {
  id: string;
  category: 'novel' | 'novelVoice' | 'webtoon' | 'shortform';
  title: string;
  author_email: string;
  author_name: string;
  is_completed: number;
  chapter_no: number;
  price_ens: number;
  status: string;
  revision?: number;
  revision_status?: string;
  cancel_reason?: string;
  admin_reason?: string;
  resubmit_note?: string;
  pending_ens?: number;
  refunded_at?: string;
  audio_bytes?: number;
  has_snapshot_audio?: number;
  created_at: string;
}

interface AdminStorageStats {
  totalItems: number;
  hiddenItems: number;
  orphanVoiceItems: number;
  staleSnapshots: number;
  inlineAudioBytes: number;
  snapshotBytes: number;
  audioChunks: { totalRows: number; totalBytes: number; orphanRows: number; orphanBytes: number };
  webtoonCuts: { totalRows: number; totalBytes: number; orphanRows: number; orphanBytes: number };
  covers: { totalRows: number; totalBytes: number; orphanRows: number; orphanBytes?: number };
  coverCandidates: { totalRows: number; totalBytes: number; orphanRows?: number; orphanBytes?: number };
  vault?: {
    vaultCount: number;
    sheetRows: number;
    orphanSheets: number;
    wsCount: number;
    cutRows: number;
    totalBytes: number;
  };
}

function toIntKb(bytes: number): string {
  const n = Math.max(0, Math.trunc(Number(bytes || 0)));
  return `${Math.trunc(n / 1024).toLocaleString()}KB`;
}

interface AdminVaultRow {
  authorEmail: string;
  projectTitle: string;
  updatedAt: string;
  sheetCount: number;
  chapterCount: number;
  cutCount: number;
  totalBytes: number;
}

interface NoahShopAdminModalProps {
  isOpen: boolean;
  onClose: () => void;
  passcode: string;
}

export default function NoahShopAdminModal({
  isOpen,
  onClose,
  passcode,
}: NoahShopAdminModalProps) {
  const [items, setItems] = useState<AdminShopItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'APPROVED' | 'HIDDEN' | 'BANNED'>('ALL');
  const [storageStats, setStorageStats] = useState<AdminStorageStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [cleaningAll, setCleaningAll] = useState(false);
  const [d1Plan, setD1Plan] = useState<'FREE' | 'PAID'>('FREE');
  const [vaultOpen, setVaultOpen] = useState(false);
  const [vaultRows, setVaultRows] = useState<AdminVaultRow[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultDeletingKey, setVaultDeletingKey] = useState('');

  const loadVaultList = async () => {
    setVaultLoading(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'ADMIN_VAULT_LIST', passcode }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; vaults?: AdminVaultRow[]; error?: string };
      if (!res.ok || !json.success) {
        setNotice(json.error || '작업실 금고 목록 조회 실패');
        return;
      }
      setVaultRows(Array.isArray(json.vaults) ? json.vaults : []);
    } catch {
      setNotice('작업실 금고 조회 중 통신 오류가 발생했습니다.');
    } finally {
      setVaultLoading(false);
    }
  };

  const handleDeleteVault = async (row: AdminVaultRow) => {
    if (
      !window.confirm(
        `《${row.projectTitle}》(${row.authorEmail}) 작업실 금고를 비우시겠습니까?\n(작업실 컷 ${row.cutCount}컷 · 캐릭터 시트 ${row.sheetCount}장 · ${toIntKb(row.totalBytes)} 삭제되며, 이미 출판 상점에 등록된 상품에는 영향이 없습니다)`,
      )
    ) {
      return;
    }
    const rowKey = `${row.authorEmail}::${row.projectTitle}`;
    setVaultDeletingKey(rowKey);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'ADMIN_VAULT_DELETE',
          authorEmail: row.authorEmail,
          projectTitle: row.projectTitle,
          passcode,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
      if (!res.ok || !json.success) {
        setNotice(json.error || '작업실 금고 비우기 실패');
        return;
      }
      setNotice(`✓ 《${row.projectTitle}》 작업실 금고(${toIntKb(row.totalBytes)}) 비우기 완료`);
      await Promise.all([loadVaultList(), loadStorageStats()]);
    } finally {
      setVaultDeletingKey('');
    }
  };

  const loadStorageStats = async () => {
    setStatsLoading(true);
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'ADMIN_STORAGE_STATS', passcode }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; stats?: AdminStorageStats };
      if (res.ok && json.success && json.stats) {
        setStorageStats(json.stats);
      }
    } catch {
      // ignore
    } finally {
      setStatsLoading(false);
    }
  };

  const handlePurgeAllOrphans = async () => {
    if (!window.confirm('부모 상품이 없는 불용조각(오디오·웹툰 컷·표지·미사용 표지후보·구버전 보이스북·스냅샷·작업실 미사용 시트)을 일괄 청소하시겠습니까? (현재 상점 작품과 연결된 표지 후보는 안전하게 보존됩니다)')) {
      return;
    }
    setCleaningAll(true);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'ADMIN_PURGE_ORPHAN_ALL', purgeUnusedCoverCandidates: true, passcode }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        error?: string;
        deletedAudioChunks?: number;
        deletedWebtoonCuts?: number;
        deletedCovers?: number;
        deletedOrphanVoices?: number;
        clearedSnapshots?: number;
        deletedCandRows?: number;
        deletedVaultOrphans?: number;
      };
      if (!res.ok || !json.success) {
        setNotice(json.error || '불용조각 청소 실패');
        return;
      }
      setNotice(
        `✓ 청소 완료 — 오디오조각 ${json.deletedAudioChunks || 0} · 웹툰컷 ${json.deletedWebtoonCuts || 0} · 표지 ${json.deletedCovers || 0} · 미사용후보 ${json.deletedCandRows || 0} · 구보이스 ${json.deletedOrphanVoices || 0} · 스냅샷 ${json.clearedSnapshots || 0} · 금고불용조각 ${json.deletedVaultOrphans || 0}건 정리`,
      );
      void loadItems();
    } finally {
      setCleaningAll(false);
    }
  };

  const handlePurgeHiddenAll = async () => {
    const count = storageStats?.hiddenItems || 0;
    if (count === 0) {
      setNotice('삭제할 임시창고(HIDDEN)·차단(BANNED) 항목이 없습니다.');
      return;
    }
    if (!window.confirm(`임시창고/차단 작품 ${count}개와 그에 딸린 음성 조각·웹툰 컷·표지를 모두 영구 삭제하시겠습니까?`)) {
      return;
    }
    setCleaningAll(true);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'ADMIN_PURGE_HIDDEN_ALL', passcode }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; deletedCount?: number };
      if (!res.ok || !json.success) {
        setNotice(json.error || '임시창고/차단 일괄 삭제 실패');
        return;
      }
      setNotice(`✓ 임시창고/차단 ${json.deletedCount || 0}개 및 하위 오디오·웹툰 컷 완전 삭제 완료`);
      void loadItems();
    } finally {
      setCleaningAll(false);
    }
  };

  const loadItems = async () => {
    setLoading(true);
    void loadStorageStats();
    try {
      const res = await fetch('/api/shop?mode=ADMIN', {
        cache: 'no-store',
        credentials: 'include',
        headers: { 'x-chairman-passcode': passcode },
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        items?: AdminShopItem[];
        error?: string;
      };
      if (!res.ok || !json.success) {
        setNotice(json.error || `출판 목록 조회 실패 (HTTP ${res.status})`);
        return;
      }
      setItems(json.items || []);
    } catch {
      setNotice('출판 목록 조회 중 통신 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setNotice('');
    void loadItems();
  }, [isOpen]);

  if (!isOpen) return null;

  const handleAction = async (
    itemId: string,
    action: 'ADMIN_CANCEL_APPROVE' | 'ADMIN_CANCEL_REJECT' | 'ADMIN_BAN' | 'ADMIN_DELETE',
  ) => {
    let reason = '';
    if (action === 'ADMIN_BAN') {
      const input = window.prompt('저자에게 전달할 차단/삭제 사유를 입력해 주세요 (예: 음란물/저품질):');
      if (input === null) return;
      reason = input.trim();
    } else if (action === 'ADMIN_DELETE') {
      if (!window.confirm('DB에서 영구 삭제하시겠습니까? (기존 구매 기록 보호가 필요하면 취소 승인/차단을 권장합니다)')) {
        return;
      }
    }

    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action, itemId, reason, passcode }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) {
      setNotice(json.error || '처리 실패');
      return;
    }
    setNotice(
      action === 'ADMIN_CANCEL_APPROVE'
        ? '✓ 출판 취소 승인 완료 (신규 노출 중지 · 기존 구매자 열람 유지)'
        : action === 'ADMIN_CANCEL_REJECT'
          ? '✓ 취소 요청 반려 완료 (정상 판매 유지)'
          : action === 'ADMIN_BAN'
            ? '✓ 즉시 차단 및 저자 인앱 통보 완료'
            : '✓ 영구 삭제 완료',
    );
    void loadItems();
  };

  const handleClearAudio = async (itemId: string, title: string) => {
    if (!window.confirm(`《${title}》에 저장된 음성파일(audio_base64·스냅샷)을 비우시겠습니까?`)) {
      return;
    }
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'ADMIN_CLEAR_AUDIO', itemId, passcode }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) {
      setNotice(json.error || '음성파일 비우기 실패');
      return;
    }
    setNotice(`✓ 《${title}》 음성파일 정리 완료`);
    void loadItems();
  };

  const handleRevisionDecision = async (itemId: string, decision: 'APPROVE' | 'REJECT') => {
    let adminReason = '';
    if (decision === 'REJECT') {
      const input = window.prompt('교체 반려 사유를 입력해 주세요 (예치 엔스 자동 환원):');
      if (input === null) return;
      adminReason = input.trim() || '교체 요청이 반려되었습니다.';
    }
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        action: decision === 'APPROVE' ? 'ADMIN_APPROVE_REVISION' : 'ADMIN_REJECT_REVISION',
        itemId,
        adminReason,
        passcode,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: string;
      refundedEns?: number;
      revision?: number;
    };
    if (!res.ok || !json.success) {
      setNotice(json.error || '교체 검토 처리 실패');
      return;
    }
    setNotice(
      decision === 'APPROVE'
        ? `✓ 교체 승인 및 v${json.revision || ''} 반영 완료`
        : `✓ 교체 반려 완료 (환원: ${(json.refundedEns || 0).toLocaleString()}엔스)`,
    );
    void loadItems();
  };

  const handlePurgeOrphanVoice = async () => {
    if (!window.confirm('미채택·비승인 상태의 보이스북(novelVoice) 불용조각과 반려/완료된 미채택 스냅샷을 일괄 정리하시겠습니까?')) {
      return;
    }
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'ADMIN_PURGE_ORPHAN_VOICE', passcode }),
    });
    const json = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      error?: string;
      deletedVoiceCount?: number;
      clearedSnapshotCount?: number;
    };
    if (!res.ok || !json.success) {
      setNotice(json.error || '미채택 불용조각 정리 실패');
      return;
    }
    setNotice(
      `✓ 미채택 보이스북 ${json.deletedVoiceCount || 0}건 삭제 · 스냅샷 ${json.clearedSnapshotCount || 0}건 정리 완료`,
    );
    void loadItems();
  };

  const handlePurgeHidden = async () => {
    const hiddenTargets = items.filter((it) => it.status === 'HIDDEN' || it.status === 'BANNED');
    const targetIds = hiddenTargets.map((it) => it.id);
    if (targetIds.length === 0) {
      setNotice('임시창고(HIDDEN) 또는 차단(BANNED) 항목이 없습니다.');
      return;
    }
    if (!window.confirm(`임시창고/차단 항목 ${targetIds.length}개를 영구 삭제(휴지통 비우기)하시겠습니까?`)) {
      return;
    }
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        action: 'ADMIN_PURGE_HIDDEN',
        itemIds: targetIds,
        passcode,
      }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; deletedCount?: number };
    if (!res.ok || !json.success) {
      setNotice(json.error || '휴지통 비우기 실패');
      return;
    }
    setNotice(`✓ 임시창고/차단 ${json.deletedCount || targetIds.length}개 영구 삭제 완료`);
    void loadItems();
  };

  const filteredItems = items.filter((item) => {
    if (statusFilter === 'ALL') return true;
    return item.status === statusFilter;
  });

  return (
    <div
      onClick={() => onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-4xl flex-col gap-3 rounded-xl border border-emerald-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h2 className="text-base font-bold text-emerald-300">🏪 출판관리</h2>
          <button type="button" onClick={() => onClose()} className="text-sm font-bold text-slate-400 hover:text-white">
            ✕
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: 'ALL', label: '전체' },
              { id: 'APPROVED', label: '출판중' },
              { id: 'HIDDEN', label: '임시창고' },
              { id: 'BANNED', label: '차단' },
            ] as const).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded px-2.5 py-1 font-bold transition ${
                  statusFilter === tab.id ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handlePurgeOrphanVoice()}
              className="rounded border border-amber-600 bg-amber-950 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-900"
            >
              미채택 불용조각 일괄정리
            </button>
            <button
              type="button"
              onClick={() => void handlePurgeHidden()}
              className="rounded border border-rose-700 bg-rose-950 px-2.5 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-900"
            >
              휴지통 비우기
            </button>
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-cyan-800/70 bg-slate-950/90 p-2.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-cyan-300">
              📊 D1 저장소 용량 & 불용조각 계기판 {statsLoading ? '(집계 중...)' : ''}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={statsLoading || cleaningAll}
                onClick={() => void loadStorageStats()}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                🔄 새로고침
              </button>
              <button
                type="button"
                disabled={cleaningAll}
                onClick={() => void handlePurgeAllOrphans()}
                className="rounded border border-emerald-500/70 bg-emerald-700 px-2.5 py-1 font-bold text-white hover:bg-emerald-600 disabled:opacity-50"
              >
                {cleaningAll ? '청소 중...' : '🧹 불용조각 일괄 청소'}
              </button>
              <button
                type="button"
                disabled={cleaningAll || (storageStats?.hiddenItems || 0) === 0}
                onClick={() => void handlePurgeHiddenAll()}
                className="rounded border border-rose-600/70 bg-rose-950 px-2.5 py-1 font-bold text-rose-200 hover:bg-rose-900 disabled:opacity-40"
              >
                🗑️ 임시·차단 전체 삭제 ({storageStats?.hiddenItems || 0})
              </button>
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !vaultOpen;
                  setVaultOpen(nextOpen);
                  if (nextOpen) void loadVaultList();
                }}
                className={`rounded border px-2.5 py-1 font-bold transition ${
                  vaultOpen
                    ? 'border-emerald-400 bg-emerald-600 text-white'
                    : 'border-emerald-600/70 bg-emerald-950 text-emerald-200 hover:bg-emerald-900'
                }`}
              >
                📂 작업실 금고 상세 ({storageStats ? `${Math.trunc(((storageStats.vault?.totalBytes || 0) * 100) / (d1Plan === 'FREE' ? 500 * 1024 * 1024 : 10 * 1024 * 1024 * 1024))}%` : '조회'}) {vaultOpen ? '▲' : '▼'}
              </button>
            </div>
          </div>
          {storageStats && (() => {
            const capBytes = d1Plan === 'FREE' ? 500 * 1024 * 1024 : 10 * 1024 * 1024 * 1024;
            const capLabel = d1Plan === 'FREE' ? '500MB (512,000KB)' : '10GB (10,485,760KB)';
            const audioBytes = storageStats.audioChunks.totalBytes + storageStats.inlineAudioBytes;
            const webtoonBytes = storageStats.webtoonCuts.totalBytes;
            const coverBytes = storageStats.covers.totalBytes + storageStats.coverCandidates.totalBytes;
            const snapBytes = storageStats.snapshotBytes;
            const vaultBytes = storageStats.vault?.totalBytes || 0;
            const usedBytes = audioBytes + webtoonBytes + coverBytes + snapBytes + vaultBytes;
            const remainBytes = Math.max(0, capBytes - usedBytes);
            const usedPct = Math.min(100, Math.trunc((usedBytes * 100) / capBytes));
            const remainPct = Math.max(0, 100 - usedPct);
            const r = 52;
            const circ = 2 * Math.PI * r;
            const coverOrphans = storageStats.covers.orphanRows + (storageStats.coverCandidates.orphanRows || 0);
            const segs = [
              { key: 'audio', label: '오디오(음성)', bytes: audioBytes, color: '#818cf8', dotCls: 'bg-indigo-400', meta: `${storageStats.audioChunks.totalRows}조각 · 불용조각 ${storageStats.audioChunks.orphanRows}` },
              { key: 'webtoon', label: '웹툰 컷', bytes: webtoonBytes, color: '#38bdf8', dotCls: 'bg-sky-400', meta: `${storageStats.webtoonCuts.totalRows}컷 · 불용조각 ${storageStats.webtoonCuts.orphanRows}` },
              { key: 'cover', label: '표지·15컷 후보', bytes: coverBytes, color: '#facc15', dotCls: 'bg-amber-400', meta: `표지 ${storageStats.covers.totalRows} · 후보 ${storageStats.coverCandidates.totalRows} · 불용조각 ${coverOrphans}` },
              { key: 'snap', label: '미채택 스냅샷', bytes: snapBytes, color: '#f87171', dotCls: 'bg-rose-400', meta: `${storageStats.staleSnapshots}건 · 구보이스 ${storageStats.orphanVoiceItems}` },
              { key: 'vault', label: '작업실 금고(Vault)', bytes: vaultBytes, color: '#34d399', dotCls: 'bg-emerald-400', meta: `웹툰컷 ${storageStats.vault?.cutRows || 0} · 시트 ${storageStats.vault?.sheetRows || 0} · 불용조각 ${storageStats.vault?.orphanSheets || 0}` },
            ];
            let offsetAccum = 0;
            return (
              <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
                <div className="flex flex-col items-center gap-1.5 shrink-0">
                  <div className="relative h-36 w-36">
                    <svg viewBox="0 0 130 130" className="h-full w-full -rotate-90">
                      <circle cx="65" cy="65" r={r} fill="none" stroke="#1e293b" strokeWidth="16" />
                      {segs.map((s) => {
                        if (s.bytes <= 0) return null;
                        const rawLen = (s.bytes / capBytes) * circ;
                        const segLen = Math.min(circ - offsetAccum, Math.max(2, rawLen));
                        const curOffset = offsetAccum;
                        offsetAccum += segLen;
                        return (
                          <circle
                            key={s.key}
                            cx="65"
                            cy="65"
                            r={r}
                            fill="none"
                            stroke={s.color}
                            strokeWidth="16"
                            strokeDasharray={`${segLen} ${circ}`}
                            strokeDashoffset={-curOffset}
                          />
                        );
                      })}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                      <span className="text-[9px] text-slate-400">전체 100%</span>
                      <span className="font-mono text-lg font-extrabold leading-tight text-white">사용 {usedPct}%</span>
                      <span className="text-[10px] font-bold text-emerald-300">잔여 {remainPct}%</span>
                    </div>
                  </div>
                  <div className="inline-flex rounded border border-slate-700 bg-slate-900 p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setD1Plan('FREE')}
                      className={`rounded px-2 py-0.5 font-bold ${d1Plan === 'FREE' ? 'bg-cyan-600 text-white' : 'text-slate-400'}`}
                    >
                      무료 500MB
                    </button>
                    <button
                      type="button"
                      onClick={() => setD1Plan('PAID')}
                      className={`rounded px-2 py-0.5 font-bold ${d1Plan === 'PAID' ? 'bg-cyan-600 text-white' : 'text-slate-400'}`}
                    >
                      유료 10GB
                    </button>
                  </div>
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="grid grid-cols-1 gap-1 rounded border border-slate-800 bg-slate-900/80 px-2.5 py-1.5 text-[11px] sm:grid-cols-3">
                    <div><span className="text-slate-400">전체(100%): </span><span className="font-mono font-bold text-white">{capLabel}</span></div>
                    <div><span className="text-slate-400">사용({usedPct}%): </span><span className="font-mono font-bold text-amber-200">{toIntKb(usedBytes)}</span></div>
                    <div><span className="text-slate-400">잔여({remainPct}%): </span><span className="font-mono font-bold text-emerald-300">{toIntKb(remainBytes)}</span></div>
                  </div>
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {segs.map((s) => {
                      const segPct = Math.trunc((s.bytes * 100) / capBytes);
                      const shareOfUsed = usedBytes > 0 ? Math.trunc((s.bytes * 100) / usedBytes) : 0;
                      return (
                        <div key={`leg-${s.key}`} className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${s.dotCls}`} />
                            <div className="min-w-0">
                              <div className="truncate font-bold text-slate-100">{s.label}</div>
                              <div className="text-[10px] text-slate-400">{s.meta}</div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right font-mono">
                            <div className="font-bold text-white">{toIntKb(s.bytes)}</div>
                            <div className="text-[10px] text-slate-300">전체 {segPct}% · 사용중 {shareOfUsed}%</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}
          {vaultOpen && (
            <div className="mt-2 space-y-2 rounded-lg border border-emerald-700/60 bg-slate-900/90 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-emerald-300">
                  📂 작업실 금고 프로젝트별 점유 현황 (용량 큰 순 · 총 {vaultRows.length}건)
                </span>
                <button
                  type="button"
                  disabled={vaultLoading}
                  onClick={() => void loadVaultList()}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                >
                  {vaultLoading ? '조회 중...' : '목록 새로고침'}
                </button>
              </div>
              {vaultLoading ? (
                <div className="py-4 text-center text-slate-400">금고 목록을 불러오는 중입니다...</div>
              ) : vaultRows.length === 0 ? (
                <div className="py-4 text-center text-slate-400">저장된 작업실 금고 데이터가 없습니다.</div>
              ) : (
                <div className="max-h-56 overflow-y-auto rounded border border-slate-800">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 bg-slate-950 text-slate-300">
                      <tr>
                        <th className="border-b border-slate-800 px-2 py-1.5">작성자</th>
                        <th className="border-b border-slate-800 px-2 py-1.5">프로젝트명</th>
                        <th className="border-b border-slate-800 px-2 py-1.5 text-right">장수</th>
                        <th className="border-b border-slate-800 px-2 py-1.5 text-right">웹툰 컷</th>
                        <th className="border-b border-slate-800 px-2 py-1.5 text-right">캐릭터 시트</th>
                        <th className="border-b border-slate-800 px-2 py-1.5 text-right">용량</th>
                        <th className="border-b border-slate-800 px-2 py-1.5 text-center">관리</th>
                      </tr>
                    </thead>
                    <tbody>
                      {vaultRows.map((row) => {
                        const rowKey = `${row.authorEmail}::${row.projectTitle}`;
                        const isDeleting = vaultDeletingKey === rowKey;
                        return (
                          <tr key={rowKey} className="border-b border-slate-800/70 hover:bg-slate-950/60">
                            <td className="max-w-[160px] truncate px-2 py-1.5 text-slate-300" title={row.authorEmail}>{row.authorEmail}</td>
                            <td className="max-w-[180px] truncate px-2 py-1.5 font-bold text-white" title={row.projectTitle}>{row.projectTitle}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-slate-300">{row.chapterCount}장</td>
                            <td className="px-2 py-1.5 text-right font-mono text-sky-300">{row.cutCount}컷</td>
                            <td className="px-2 py-1.5 text-right font-mono text-indigo-300">{row.sheetCount}장</td>
                            <td className="px-2 py-1.5 text-right font-mono font-bold text-amber-200">{toIntKb(row.totalBytes)}</td>
                            <td className="px-2 py-1.5 text-center">
                              <button
                                type="button"
                                disabled={Boolean(vaultDeletingKey)}
                                onClick={() => void handleDeleteVault(row)}
                                className="rounded border border-rose-700 bg-rose-950 px-2 py-0.5 text-[10px] font-bold text-rose-200 hover:bg-rose-900 disabled:opacity-40"
                              >
                                {isDeleting ? '삭제중' : '금고 비우기'}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {notice && <div className="text-xs font-semibold text-emerald-300">{notice}</div>}

        <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
          {loading ? (
            <div className="py-10 text-center text-slate-400">조회 중...</div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-slate-400">출판된 작품이 없습니다.</div>
          ) : (
            filteredItems.map((item) => (
              <div
                key={item.id}
                className={`flex flex-wrap items-start justify-between gap-2 rounded-lg border p-3 ${
                  item.status === 'CANCEL_REQUESTED' || item.revision_status === 'PENDING' || item.revision_status === 'RESUBMITTED'
                    ? 'border-amber-400/70 bg-amber-950/20'
                    : 'border-slate-800 bg-slate-950'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 font-bold text-white">
                    <span>
                      [{item.category.toUpperCase()}] {item.title} ({item.is_completed ? '완결' : `${item.chapter_no}장`} · v{item.revision || 1})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {item.author_name} ({item.author_email}) · {item.price_ens.toLocaleString()}엔스 · 상태:{' '}
                    <span className="font-bold text-emerald-300">{item.status}</span>
                    {item.revision_status && item.revision_status !== 'NONE' && (
                      <span className="ml-2 rounded bg-indigo-950 px-1.5 py-0.5 text-[10px] font-bold text-indigo-200">
                        교체:{item.revision_status}
                      </span>
                    )}
                    {Number(item.pending_ens || 0) > 0 && (
                      <span className="ml-2 text-amber-300">예치 {Number(item.pending_ens).toLocaleString()}엔스</span>
                    )}
                    {item.refunded_at && (
                      <span className="ml-2 text-cyan-300">환원완료</span>
                    )}
                    <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-cyan-200">
                      {Number(item.audio_bytes || 0) > 0
                        ? `🔊 음성 ${Math.max(1, Math.round(Number(item.audio_bytes) / 1024)).toLocaleString()}KB`
                        : '음성없음'}
                    </span>
                    {Number(item.has_snapshot_audio || 0) > 0 && (
                      <span className="ml-1.5 rounded bg-amber-950 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                        📦 미채택스냅샷
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                    <div className="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px]">
                      <span className="font-bold text-amber-300">요청 사유: </span>
                      <span className="text-slate-200">{item.cancel_reason || '-'}</span>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px]">
                      <span className="font-bold text-rose-300">반려 사유: </span>
                      <span className="text-slate-200">{item.admin_reason || '-'}</span>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900 px-2 py-1 text-[11px]">
                      <span className="font-bold text-cyan-300">재요청 메모: </span>
                      <span className="text-slate-200">{item.resubmit_note || '-'}</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(item.revision_status === 'PENDING' || item.revision_status === 'RESUBMITTED') && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRevisionDecision(item.id, 'APPROVE')}
                        className="rounded bg-emerald-600 px-2.5 py-1 font-bold text-white hover:bg-emerald-500"
                      >
                        교체 승인
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevisionDecision(item.id, 'REJECT')}
                        className="rounded bg-amber-600 px-2.5 py-1 font-bold text-slate-950 hover:bg-amber-500"
                      >
                        교체 반려+환원
                      </button>
                    </>
                  )}
                  {item.status === 'CANCEL_REQUESTED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleAction(item.id, 'ADMIN_CANCEL_APPROVE')}
                        className="rounded bg-amber-500 px-2.5 py-1 font-bold text-slate-950 hover:bg-amber-400"
                      >
                        취소 승인(판매중지)
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAction(item.id, 'ADMIN_CANCEL_REJECT')}
                        className="rounded bg-slate-700 px-2.5 py-1 font-bold text-white hover:bg-slate-600"
                      >
                        반려
                      </button>
                    </>
                  )}
                  {item.status !== 'BANNED' && (
                    <button
                      type="button"
                      onClick={() => void handleAction(item.id, 'ADMIN_BAN')}
                      className="rounded bg-rose-600 px-2.5 py-1 font-bold text-white hover:bg-rose-500"
                    >
                      🚨 즉시 차단+통보
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleClearAudio(item.id, item.title)}
                    className="rounded border border-cyan-700 bg-cyan-950 px-2.5 py-1 font-bold text-cyan-200 hover:bg-cyan-900"
                  >
                    음성비우기
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleAction(item.id, 'ADMIN_DELETE')}
                    className="rounded border border-rose-800 bg-rose-950 px-2.5 py-1 font-bold text-rose-200 hover:bg-rose-900"
                  >
                    영구삭제
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
