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
  cancel_reason?: string;
  admin_reason?: string;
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
          <div>
            <h2 className="text-base font-bold text-emerald-300">🏪 출판관리 (취소 승인 · 즉시 차단)</h2>
            <p className="text-[11px] text-slate-400">
              취소 요청 건은 기존 독자 보호를 위해 [취소 승인(판매중지)] 처리되며, 저품질/위반작은 즉시 차단 + 사유 통보됩니다.
            </p>
          </div>
          <button type="button" onClick={() => onClose()} className="text-sm font-bold text-slate-400 hover:text-white">
            ✕
          </button>
        </div>

        {notice && <div className="text-xs font-semibold text-emerald-300">{notice}</div>}

        <div className="flex-1 space-y-2 overflow-y-auto pr-1 text-xs">
          {loading ? (
            <div className="py-10 text-center text-slate-400">조회 중...</div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-slate-400">출판된 작품이 없습니다.</div>
          ) : (
            items.map((item) => (
              <div
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 ${
                  item.status === 'CANCEL_REQUESTED'
                    ? 'border-amber-400/70 bg-amber-950/20'
                    : 'border-slate-800 bg-slate-950'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-bold text-white">
                    [{item.category.toUpperCase()}] {item.title} ({item.is_completed ? '완결' : `${item.chapter_no}장`} · v{item.revision || 1})
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {item.author_name} ({item.author_email}) · {item.price_ens.toLocaleString()}엔스 · 상태:{' '}
                    <span
                      className={
                        item.status === 'APPROVED'
                          ? 'font-bold text-emerald-300'
                          : item.status === 'CANCEL_REQUESTED'
                            ? 'font-bold text-amber-300'
                            : 'font-bold text-rose-300'
                      }
                    >
                      {item.status}
                    </span>
                  </div>
                  {item.cancel_reason && (
                    <div className="text-[11px] font-semibold text-amber-200">
                      취소 요청 사유: {item.cancel_reason}
                    </div>
                  )}
                  {item.admin_reason && (
                    <div className="text-[11px] font-semibold text-rose-300">
                      관리자 조치 사유: {item.admin_reason}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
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
```[cite: 8]

커밋·배포 후 내 집무실에서 **출판관리** 열었을 때 목록이 뜨는지, 혹시 401/에러 문구가 뜨는지 바로 확인해 주세요.
