'use client';

import React, { useEffect, useState } from 'react';

interface ShopItem {
  id: string;
  category: 'novel' | 'novelVoice' | 'webtoon' | 'shortform';
  title: string;
  author_email: string;
  author_name: string;
  is_completed: number;
  chapter_no: number;
  price_ens: number;
  status: string;
  created_at: string;
}

interface UnlockedContent {
  id: string;
  category: 'novel' | 'novelVoice' | 'webtoon' | 'shortform';
  title: string;
  chapterNo: number;
  contentText: string | null;
  audioBase64?: string | null;
  driveFileId: string | null;
  reRead: boolean;
}

const CATEGORY_META = {
  novel: {
    label: '웹소설',
    panelCls: 'bg-gradient-to-br from-emerald-700 via-emerald-800 to-emerald-950 border-emerald-400/70',
    badgeCls: 'bg-emerald-950/80 text-emerald-200 border-emerald-400/50',
  },
  novelVoice: {
    label: '보이스북',
    panelCls: 'bg-gradient-to-br from-indigo-700 via-indigo-900 to-slate-950 border-indigo-400/70',
    badgeCls: 'bg-indigo-950/80 text-indigo-200 border-indigo-400/50',
  },
  webtoon: {
    label: '웹툰',
    panelCls: 'bg-gradient-to-br from-blue-700 via-blue-800 to-blue-950 border-blue-400/70',
    badgeCls: 'bg-blue-950/80 text-blue-200 border-blue-400/50',
  },
  shortform: {
    label: '숏폼 드라마',
    panelCls: 'bg-gradient-to-br from-amber-700 via-yellow-900 to-stone-950 border-amber-400/70',
    badgeCls: 'bg-amber-950/80 text-amber-200 border-amber-400/50',
  },
} as const;

export default function PublishingShopPage() {
  const [filterCat, setFilterCat] = useState<'all' | 'novel' | 'novelVoice' | 'webtoon' | 'shortform'>('all');
  const [items, setItems] = useState<ShopItem[]>([]);
  const [purchasedIds, setPurchasedIds] = useState<string[]>([]);
  const [loggedInEmail, setLoggedInEmail] = useState('');
  const [isChairman, setIsChairman] = useState(false);
  const [balanceEns, setBalanceEns] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState<ShopItem | null>(null);
  const [unlocked, setUnlocked] = useState<UnlockedContent | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [notice, setNotice] = useState('');

  const loadShop = async (cat: typeof filterCat) => {
    setLoading(true);
    try {
      const qs = cat === 'all' ? '' : `?category=${cat}`;
      const [shopRes, ensRes] = await Promise.all([
        fetch(`/api/shop${qs}`, { cache: 'no-store', credentials: 'include' }),
        fetch('/api/ens', { cache: 'no-store', credentials: 'include' }),
      ]);
      const shopJson = (await shopRes.json().catch(() => ({}))) as {
        success?: boolean;
        items?: ShopItem[];
        purchasedIds?: string[];
        loggedInEmail?: string;
        isChairman?: boolean;
      };
      if (shopJson.success) {
        setItems(shopJson.items || []);
        setPurchasedIds(shopJson.purchasedIds || []);
        setLoggedInEmail(shopJson.loggedInEmail || '');
        setIsChairman(Boolean(shopJson.isChairman));
      }
      const ensJson = (await ensRes.json().catch(() => ({}))) as {
        success?: boolean;
        loggedIn?: boolean;
        balanceEns?: number;
      };
      if (ensJson.success && ensJson.loggedIn) {
        setBalanceEns(ensJson.balanceEns ?? 0);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadShop(filterCat);
  }, [filterCat]);

  const handleUnlock = async (item: ShopItem) => {
    setUnlocking(true);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'UNLOCK', itemId: item.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        reRead?: boolean;
        balanceEns?: number;
        error?: string;
        item?: Omit<UnlockedContent, 'reRead'>;
      };
      if (!res.ok || !json.success || !json.item) {
        setNotice(json.error || '열람 처리에 실패했습니다.');
        return;
      }
      if (typeof json.balanceEns === 'number') setBalanceEns(json.balanceEns);
      if (!purchasedIds.includes(item.id)) {
        setPurchasedIds((prev) => [...prev, item.id]);
      }
      setUnlocked({ ...json.item, reRead: Boolean(json.reRead) });
      setNotice(
        isChairman
          ? '👑 협회장님 전용 관리자 프리패스로 즉시 열람되었습니다 (0엔스 차감).'
          : json.reRead
            ? '✓ 이미 구매한 작품입니다 (추가 차감 0엔스).'
            : `✓ ${item.price_ens.toLocaleString()}엔스 결제 완료 · 저자에게 50% 자동 적립됨.`,
      );
    } catch {
      setNotice('열람 요청 중 통신 오류가 발생했습니다.');
    } finally {
      setUnlocking(false);
    }
  };

  const selectedMeta = selectedItem
    ? CATEGORY_META[selectedItem.category] || CATEGORY_META.novel
    : CATEGORY_META.novel;

  const audioSrc = unlocked?.audioBase64
    ? unlocked.audioBase64.startsWith('data:')
      ? unlocked.audioBase64
      : `data:audio/mpeg;base64,${unlocked.audioBase64}`
    : '';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#121824]/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <a
              href="/"
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              ← N스튜디오
            </a>
            <h1 className="text-base font-extrabold text-amber-300">🏪 N스튜디오 출판 상점</h1>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {isChairman && (
              <span className="rounded bg-amber-400 px-2 py-1 text-[11px] font-extrabold text-slate-950">
                👑 협회장 모드
              </span>
            )}
            <div className="rounded-lg border border-amber-500/60 bg-slate-950 px-3 py-1.5 font-bold">
              💎 <span className="font-mono text-emerald-300">{loggedInEmail ? `${balanceEns.toLocaleString()}엔스` : '로그인 필요'}</span>
            </div>
            <a
              href="https://goo.gl/forms/EtrQ7tyV5bN0BHnh1"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg bg-amber-500 px-3 py-1.5 font-extrabold text-slate-950 hover:bg-amber-400"
            >
              엔스 충전
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: '전체' },
              { id: 'novel', label: '웹소설 (초록)' },
              { id: 'novelVoice', label: '보이스북 (인디고)' },
              { id: 'webtoon', label: '웹툰 (파랑)' },
              { id: 'shortform', label: '숏폼 드라마 (어두운 골드)' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterCat(tab.id)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                filterCat === tab.id
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="py-16 text-center text-sm text-slate-400">작품 목록을 불러오는 중입니다...</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center text-sm text-slate-400">
            아직 승인·출판된 작품이 없습니다. N스튜디오에서 1장을 확정한 뒤 [출판하기]로 첫 작품을 등록해 보세요!
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {items.map((item) => {
              const meta = CATEGORY_META[item.category] || CATEGORY_META.novel;
              const owned = item.author_email === loggedInEmail || purchasedIds.includes(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedItem(item);
                    setUnlocked(null);
                    setNotice('');
                  }}
                  className={`flex flex-col overflow-hidden rounded-2xl border text-left shadow-lg transition hover:-translate-y-0.5 hover:shadow-2xl ${meta.panelCls}`}
                >
                  <div className="flex aspect-[4/5] w-full flex-col justify-between p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${meta.badgeCls}`}>
                        {meta.label} · {item.is_completed ? '완결본' : `제${item.chapter_no}장`}
                      </span>
                      {isChairman ? (
                        <span className="rounded bg-amber-400 text-slate-950 px-1.5 py-0.5 text-[10px] font-extrabold">
                          👑 검수
                        </span>
                      ) : owned ? (
                        <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold text-white">
                          보유
                        </span>
                      ) : null}
                    </div>
                    <div className="my-auto px-2 text-center font-serif text-lg font-extrabold leading-snug text-white drop-shadow">
                      {item.title}
                    </div>
                    <div className="flex items-center justify-between border-t border-white/20 pt-2 text-[11px] text-white/90">
                      <span className="truncate">{item.author_name || '작가'}</span>
                      <span className="font-mono font-extrabold text-amber-200">
                        {item.price_ens.toLocaleString()}엔스
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>

      {selectedItem && (
        <div
          onClick={() => {
            setSelectedItem(null);
            setUnlocked(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-3 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <div className="text-[11px] font-bold text-amber-300">
                  {selectedMeta.label} · {selectedItem.is_completed ? '완결본' : `연재 제${selectedItem.chapter_no}장`}
                </div>
                <h2 className="text-lg font-extrabold text-white">{selectedItem.title}</h2>
                <div className="text-xs text-slate-400">
                  저자: {selectedItem.author_name} · 열람가: {selectedItem.price_ens.toLocaleString()}엔스 (저자 50% 자동 적립)
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedItem(null);
                  setUnlocked(null);
                }}
                className="text-sm font-bold text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>

            {!unlocked ? (
              <div className="space-y-4 py-6 text-center">
                <p className="text-xs text-slate-300">
                  {isChairman
                    ? '👑 협회장님(총감독) 전용 관리자 프리패스 권한으로 엔스 차감 없이 본문이 즉시 공개됩니다.'
                    : '상세 페이지 입장은 무료입니다. 아래 버튼을 누르셔야 열람권 결제가 진행되며 본문이 공개됩니다.'}
                </p>
                {notice && <div className="text-xs font-semibold text-rose-400">{notice}</div>}
                <button
                  type="button"
                  disabled={unlocking}
                  onClick={() => void handleUnlock(selectedItem)}
                  className="rounded-xl bg-emerald-500 px-6 py-3 text-sm font-extrabold text-slate-950 shadow-lg hover:bg-emerald-400 disabled:opacity-50"
                >
                  {unlocking
                    ? '열람 확인 중...'
                    : isChairman
                      ? '👑 관리자 무료 검수 열람 (0엔스)'
                      : selectedItem.author_email === loggedInEmail || purchasedIds.includes(selectedItem.id)
                        ? '무료 재열람하기 (0엔스)'
                        : `열람하기 · ${selectedItem.price_ens.toLocaleString()}엔스 결제`}
                </button>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                {notice && <div className="text-xs font-semibold text-emerald-300">{notice}</div>}
                {audioSrc && (
                  <audio controls src={audioSrc} className="w-full" />
                )}
                <div className="max-h-[60vh] overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-sm leading-relaxed text-slate-200">
                  {unlocked.contentText?.startsWith('{') ? (
                    <div className="space-y-2">
                      {JSON.parse(unlocked.contentText).cuts.map((c: any, i: number) => (
                        <img key={i} src={c.imageUrl} alt={`컷 ${i + 1}`} className="w-full rounded" />
                      ))}
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap">{unlocked.contentText || '등록된 본문 파일이 준비 중입니다.'}</div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
