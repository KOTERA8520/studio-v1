'use client';

import React, { useEffect, useState } from 'react';

interface AdminShopItem {
  id: string;
  category: 'novel' | 'webtoon' | 'shortform';
  title: string;
  author_email: string;
  author_name: string;
  is_completed: number;
  chapter_no: number;
  price_ens: number;
  status: string;
  created_at: string;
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

  const loadItems = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/shop?mode=ADMIN', { cache: 'no-store', credentials: 'include' });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        items?: AdminShopItem[];
        error?: string;
      };
      if (!res.ok || !json.success) {
        setNotice(json.error || '출판 목록 조회 실패');
        return;
      }
      setItems(json.items || []);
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

  const handleDecision = async (itemId: string, decision: 'ADMIN_APPROVE' | 'ADMIN_REJECT') => {
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: decision, itemId, passcode }),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) {
      setNotice(json.error || '처리 실패');
      return;
    }
    setNotice(decision === 'ADMIN_APPROVE' ? '✓ 승인 완료 (상점 공개됨)' : '✓ 반려 처리됨');
    void loadItems();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col gap-3 rounded-xl border border-emerald-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <h2 className="text-base font-bold text-emerald-300">🏪 출판 상점 승인 관리</h2>
          <button type="button" onClick={onClose} className="text-sm font-bold text-slate-400 hover:text-white">
            ✕
          </button>
        </div>

        {notice && <div className="text-xs font-semibold text-emerald-300">{notice}</div>}

        <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
          {loading ? (
            <div className="py-10 text-center text-slate-400">조회 중...</div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-slate-400">출판 신청 내역이 없습니다.</div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3"
              >
                <div className="min-w-0">
                  <div className="font-bold text-white">
                    [{item.category.toUpperCase()}] {item.title} ({item.is_completed ? '완결' : `${item.chapter_no}장`})
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {item.author_name} ({item.author_email}) · {item.price_ens.toLocaleString()}엔스 · 상태:{' '}
                    <span className={item.status === 'APPROVED' ? 'text-emerald-300' : item.status === 'PENDING' ? 'text-amber-300' : 'text-rose-300'}>
                      {item.status}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleDecision(item.id, 'ADMIN_APPROVE')}
                    className="rounded bg-emerald-600 px-3 py-1 font-bold text-white hover:bg-emerald-500"
                  >
                    승인
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDecision(item.id, 'ADMIN_REJECT')}
                    className="rounded bg-rose-900 px-3 py-1 font-bold text-rose-100 hover:bg-rose-800"
                  >
                    반려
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
