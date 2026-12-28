'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import DaChatWidget from '@/components/DaChatWidget';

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
  has_audio?: number | boolean;
  cover_image?: string;
  view_count?: number;
  created_at: string;
}

interface UnlockedContent {
  id: string;
  category: 'novel' | 'novelVoice' | 'webtoon' | 'shortform';
  title: string;
  chapterNo: number;
  contentText: string | null;
  audioBase64?: string | null;
  hasAudio?: boolean;
  voiceUnlocked?: boolean;
  voiceAddonPriceEns?: number;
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
  const [filterCat, setFilterCat] = useState<'latest' | 'byWork' | 'novel' | 'webtoon' | 'shortform'>('latest');
  const [items, setItems] = useState<ShopItem[]>([]);
  const [purchasedIds, setPurchasedIds] = useState<string[]>([]);
  const [voicePurchasedIds, setVoicePurchasedIds] = useState<string[]>([]);
  const [loggedInEmail, setLoggedInEmail] = useState('');
  const [isChairman, setIsChairman] = useState(false);
  const [balanceEns, setBalanceEns] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState<ShopItem | null>(null);
  const [unlocked, setUnlocked] = useState<UnlockedContent | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [notice, setNotice] = useState('');
  const [authorDeleteItem, setAuthorDeleteItem] = useState<ShopItem | null>(null);
  const [authorDeleteReason, setAuthorDeleteReason] = useState('');
  const [authorDeleting, setAuthorDeleting] = useState(false);
  const [audioPlaybackRate, setAudioPlaybackRate] = useState(1.0);
  const [voiceUnlocking, setVoiceUnlocking] = useState(false);
  const [isVoiceConfirmOpen, setIsVoiceConfirmOpen] = useState(false);
  const [autoFocusEnabled, setAutoFocusEnabled] = useState(true);
  const [activeParaIdx, setActiveParaIdx] = useState(-1);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);
  const shopAudioRef = useRef<HTMLAudioElement | null>(null);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const paraRefs = useRef<Array<HTMLParagraphElement | null>>([]);
  const userScrollPauseUntilRef = useRef(0);
  const shortformPlayerWrapRef = useRef<HTMLDivElement | null>(null);
  const [shortformExpanded, setShortformExpanded] = useState(false);

  const handleToggleShortformFullscreen = () => {
    const el = shortformPlayerWrapRef.current;
    if (!el) {
      setShortformExpanded((p) => !p);
      return;
    }
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
      return;
    }
    if (typeof el.requestFullscreen === 'function') {
      void el.requestFullscreen().catch(() => setShortformExpanded((p) => !p));
    } else {
      setShortformExpanded((p) => !p);
    }
  };

  const compressCoverImageFile = async (file: File): Promise<string> => {
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('이미지 파일을 읽을 수 없습니다.'));
        i.src = objUrl;
      });
      const maxW = 540;
      const scale = img.width > maxW ? maxW / img.width : 1;
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('캔버스 생성 실패');
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.8);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  };
  const [coverModalItem, setCoverModalItem] = useState<ShopItem | null>(null);
  const [coverCandidates, setCoverCandidates] = useState<Array<{ slotIdx: number; imageData: string }>>([]);
  const [coverCurrentImage, setCoverCurrentImage] = useState('');
  const [coverLoading, setCoverLoading] = useState(false);
  const [coverSaving, setCoverSaving] = useState(false);

  const loadShop = async (cat: typeof filterCat) => {
    setLoading(true);
    try {
      const qs = cat === 'latest' || cat === 'byWork' ? '' : `?category=${cat}`;
      const [shopRes, ensRes] = await Promise.all([
        fetch(`/api/shop${qs}`, { cache: 'no-store', credentials: 'include' }),
        fetch('/api/ens', { cache: 'no-store', credentials: 'include' }),
      ]);
      const shopJson = (await shopRes.json().catch(() => ({}))) as {
        success?: boolean;
        items?: ShopItem[];
        purchasedIds?: string[];
        voicePurchasedIds?: string[];
        loggedInEmail?: string;
        isChairman?: boolean;
      };
      if (shopJson.success) {
        setItems(shopJson.items || []);
        setPurchasedIds(shopJson.purchasedIds || []);
        setVoicePurchasedIds(shopJson.voicePurchasedIds || []);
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

  const displayedItems = useMemo(() => {
    const copied = [...items];
    if (filterCat === 'byWork') {
      const baseTitleOf = (t: string) => {
        const idx = t.lastIndexOf(' (제');
        if (idx > 0 && t.endsWith('장)')) return t.slice(0, idx).trim();
        return t.trim();
      };
      const catOrder: Record<ShopItem['category'], number> = {
        novel: 0,
        novelVoice: 1,
        webtoon: 2,
        shortform: 3,
      };
      copied.sort((a, b) => {
        const titleA = baseTitleOf(a.title);
        const titleB = baseTitleOf(b.title);
        const titleCmp = titleA.localeCompare(titleB, 'ko');
        if (titleCmp !== 0) return titleCmp;
        const catDiff = (catOrder[a.category] ?? 9) - (catOrder[b.category] ?? 9);
        if (catDiff !== 0) return catDiff;
        const chDiff = (Number(a.chapter_no) || 0) - (Number(b.chapter_no) || 0);
        if (chDiff !== 0) return chDiff;
        return String(b.created_at || '').localeCompare(String(a.created_at || ''));
      });
      return copied;
    }
    copied.sort((a, b) =>
      String(b.created_at || '').localeCompare(String(a.created_at || '')),
    );
    return copied;
  }, [items, filterCat]);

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

  const handleChairmanQuickAction = async (item: ShopItem, action: 'HIDDEN' | 'DELETE') => {
    setNotice('');
    if (action === 'DELETE' && !window.confirm(`《${item.title}》 상품을 영구 삭제하시겠습니까?`)) {
      return;
    }
    const res = await fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(
        action === 'DELETE'
          ? { action: 'ADMIN_DELETE', itemId: item.id }
          : { action: 'ADMIN_SET_STATUS', itemIds: [item.id], nextStatus: 'HIDDEN' },
      ),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) {
      setNotice(json.error || '관리자 조치에 실패했습니다.');
      return;
    }
    setNotice(
      action === 'DELETE'
        ? `✓ 《${item.title}》 영구 삭제 완료`
        : `✓ 《${item.title}》 임시창고(HIDDEN) 이동 완료`,
    );
    if (selectedItem?.id === item.id) {
      setSelectedItem(null);
      setUnlocked(null);
    }
    await loadShop(filterCat);
  };

  const handleAuthorDelete = async () => {
    if (!authorDeleteItem) return;
    const reason = authorDeleteReason.trim();
    if (reason.length < 2) {
      setNotice('삭제 사유를 2자 이상 입력해 주세요.');
      return;
    }
    setAuthorDeleting(true);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'AUTHOR_DELETE',
          itemId: authorDeleteItem.id,
          reason,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !json.success) {
        setNotice(json.error || '출판물 삭제에 실패했습니다.');
        return;
      }
      if (selectedItem?.id === authorDeleteItem.id) {
        setSelectedItem(null);
        setUnlocked(null);
      }
      setAuthorDeleteItem(null);
      setAuthorDeleteReason('');
      setNotice(json.message || '✓ 출판상점에서 삭제되었습니다.');
      await loadShop(filterCat);
    } catch {
      setNotice('삭제 요청 중 통신 오류가 발생했습니다.');
    } finally {
      setAuthorDeleting(false);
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

  const readerParagraphs = useMemo(() => {
    if (!unlocked?.contentText || unlocked.contentText.startsWith('{')) return [];
    const lines = unlocked.contentText
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    let cumChars = 0;
    const raw = lines.map((text) => {
      const len = Math.max(1, text.length);
      const start = cumChars;
      cumChars += len;
      return { text, start, end: cumChars };
    });
    const total = Math.max(1, cumChars);
    return raw.map((item) => ({
      text: item.text,
      startRatio: item.start / total,
      endRatio: item.end / total,
    }));
  }, [unlocked?.contentText]);

  useEffect(() => {
    setActiveParaIdx(-1);
    setIsAudioPlaying(false);
    setIsVoiceConfirmOpen(false);
    paraRefs.current = [];
  }, [unlocked?.id]);

  const syncAudioFocus = () => {
    const el = shopAudioRef.current;
    if (!el || !el.duration || !Number.isFinite(el.duration) || readerParagraphs.length === 0) return;
    const progress = Math.max(0, Math.min(0.9999, el.currentTime / el.duration));
    let foundIdx = readerParagraphs.findIndex((p) => progress >= p.startRatio && progress < p.endRatio);
    if (foundIdx === -1) foundIdx = readerParagraphs.length - 1;
    setActiveParaIdx(foundIdx);
    if (autoFocusEnabled && Date.now() > userScrollPauseUntilRef.current) {
      const container = readerScrollRef.current;
      const targetPara = paraRefs.current[foundIdx];
      if (container && targetPara) {
        const p = readerParagraphs[foundIdx];
        const span = Math.max(0.0001, p.endRatio - p.startRatio);
        const intra = Math.max(0, Math.min(1, (progress - p.startRatio) / span));
        const paraTop = targetPara.offsetTop - container.offsetTop;
        const desired = Math.max(0, paraTop + targetPara.offsetHeight * intra * 0.7 - container.clientHeight * 0.35);
        container.scrollTo({ top: desired, behavior: 'smooth' });
      }
    }
  };

  const handleOpenCoverPicker = async (item: ShopItem) => {
    setCoverModalItem(item);
    setCoverCandidates([]);
    setCoverCurrentImage(item.cover_image || '');
    setCoverLoading(true);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'GET_COVER_CANDIDATES', itemId: item.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        currentCover?: string;
        candidates?: Array<{ slotIdx: number; imageData: string }>;
        error?: string;
      };
      if (!res.ok || !json.success) {
        setNotice(json.error || '표지 후보를 불러오지 못했습니다.');
        return;
      }
      setCoverCurrentImage(json.currentCover || item.cover_image || '');
      setCoverCandidates(Array.isArray(json.candidates) ? json.candidates : []);
    } catch {
      setNotice('표지 후보 조회 중 통신 오류가 발생했습니다.');
    } finally {
      setCoverLoading(false);
    }
  };

  const handleSelectCover = async (imageData: string) => {
    if (!coverModalItem) return;
    setCoverSaving(true);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'SET_COVER', itemId: coverModalItem.id, coverImage: imageData }),
      });
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; coverImage?: string; message?: string; error?: string };
      if (!res.ok || !json.success) {
        setNotice(json.error || '표지 변경에 실패했습니다.');
        return;
      }
      const nextCover = json.coverImage || imageData;
      setItems((prev) => prev.map((it) => (it.id === coverModalItem.id ? { ...it, cover_image: nextCover } : it)));
      setCoverCurrentImage(nextCover);
      setCoverModalItem(null);
      setNotice(json.message || '✓ 표지 이미지가 변경되었습니다 (0엔스).');
    } catch {
      setNotice('표지 변경 중 통신 오류가 발생했습니다.');
    } finally {
      setCoverSaving(false);
    }
  };

  const handleUnlockVoice = async () => {
    if (!unlocked) return;
    setVoiceUnlocking(true);
    setNotice('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'UNLOCK_VOICE', itemId: unlocked.id }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        reRead?: boolean;
        paidEns?: number;
        balanceEns?: number;
        audioBase64?: string | null;
        error?: string;
      };
      if (!res.ok || !json.success || !json.audioBase64) {
        setNotice(json.error || '보이스북 추가 결제에 실패했습니다.');
        return;
      }
      if (typeof json.balanceEns === 'number') setBalanceEns(json.balanceEns);
      if (!voicePurchasedIds.includes(unlocked.id)) {
        setVoicePurchasedIds((prev) => [...prev, unlocked.id]);
      }
      setIsVoiceConfirmOpen(false);
      setUnlocked((prev) =>
        prev ? { ...prev, audioBase64: json.audioBase64, voiceUnlocked: true } : prev,
      );
      setNotice(
        json.reRead
          ? '✓ 이미 보유한 보이스북입니다 (추가 차감 0엔스).'
          : `✓ 보이스북 추가 결제(${(json.paidEns ?? 120).toLocaleString()}엔스) 완료 · 저자에게 50% 자동 적립됨.`,
      );
      setTimeout(() => {
        if (shopAudioRef.current) {
          shopAudioRef.current.playbackRate = audioPlaybackRate;
          void shopAudioRef.current.play().catch(() => {});
        }
      }, 150);
    } catch {
      setNotice('보이스북 결제 요청 중 통신 오류가 발생했습니다.');
    } finally {
      setVoiceUnlocking(false);
    }
  };

  const recordItemView = (itemId: string) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId ? { ...it, view_count: Number(it.view_count || 0) + 1 } : it,
      ),
    );
    void fetch('/api/shop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ action: 'VIEW', itemId }),
    }).catch(() => {});
  };

  const openItemDetail = (item: ShopItem) => {
    setSelectedItem(item);
    setUnlocked(null);
    setNotice('');
    recordItemView(item.id);
  };

  const curationSections = useMemo(() => {
    const baseTitleOf = (t: string) => {
      const idx = t.lastIndexOf(' (제');
      if (idx > 0 && t.endsWith('장)')) return t.slice(0, idx).trim();
      return t.trim();
    };
    const buildGroups = (source: ShopItem[], groupByCategory: boolean) => {
      const map = new Map<string, { key: string; baseTitle: string; category: ShopItem['category']; items: ShopItem[]; latestAt: string; totalViews: number }>();
      for (const it of source) {
        const baseTitle = baseTitleOf(it.title);
        const key = groupByCategory ? `${baseTitle}::${it.category}` : baseTitle;
        const existing = map.get(key);
        const v = Number(it.view_count || 0);
        const dt = String(it.created_at || '');
        if (!existing) {
          map.set(key, { key, baseTitle, category: it.category, items: [it], latestAt: dt, totalViews: v });
        } else {
          existing.items.push(it);
          existing.totalViews += v;
          if (dt > existing.latestAt) existing.latestAt = dt;
        }
      }
      const groups = Array.from(map.values());
      for (const g of groups) {
        g.items.sort((a, b) => (Number(a.chapter_no) || 0) - (Number(b.chapter_no) || 0));
      }
      return groups;
    };

    const newRaw = buildGroups(items, true).sort((a, b) => b.latestAt.localeCompare(a.latestAt));
    const seenTitles = new Set<string>();
    const todayNew: typeof newRaw = [];
    for (const g of newRaw) {
      if (seenTitles.has(g.baseTitle)) continue;
      seenTitles.add(g.baseTitle);
      todayNew.push(g);
      if (todayNew.length >= 6) break;
    }

    const monthlyHot = buildGroups(items, true)
      .sort((a, b) => b.totalViews - a.totalViews || b.latestAt.localeCompare(a.latestAt))
      .slice(0, 6);

    const sleepVoice = buildGroups(
      items.filter((it) => it.category === 'novel' && Boolean(it.has_audio)),
      false,
    )
      .sort((a, b) => b.totalViews - a.totalViews || b.latestAt.localeCompare(a.latestAt))
      .slice(0, 6);

    const snackVisual = buildGroups(
      items.filter((it) => it.category === 'shortform' || it.category === 'webtoon'),
      true,
    )
      .sort((a, b) => b.totalViews - a.totalViews || b.latestAt.localeCompare(a.latestAt))
      .slice(0, 6);

    return { todayNew, monthlyHot, sleepVoice, snackVisual };
  }, [items]);

  const renderCurationSection = (
    badge: string,
    heading: string,
    desc: string,
    accentCls: string,
    groups: typeof curationSections.todayNew,
  ) => {
    if (groups.length === 0) return null;
    const seriesGroups = groups.filter((g) => g.items.length > 1);
    const singleGroups = groups.filter((g) => g.items.length === 1);
    return (
      <section className={`rounded-2xl border p-4 space-y-3 ${accentCls}`}>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <span className="inline-block rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-amber-200">
              {badge}
            </span>
            <h2 className="mt-1 text-base font-extrabold text-white">{heading}</h2>
            <p className="text-[11px] text-slate-300">{desc}</p>
          </div>
        </div>
        <div className="space-y-3">
          {singleGroups.length > 0 && (
            <div className="flex flex-wrap gap-3">
              {singleGroups.map((g) => {
                const it = g.items[0];
                const meta = CATEGORY_META[it.category] || CATEGORY_META.novel;
                return (
                  <button
                    key={`cur-single-${it.id}`}
                    type="button"
                    onClick={() => openItemDetail(it)}
                    className={`shrink-0 w-36 overflow-hidden rounded-xl border text-left shadow transition hover:-translate-y-0.5 ${meta.panelCls}`}
                  >
                    <div className="relative aspect-[4/5] w-full p-2.5 flex flex-col justify-between overflow-hidden">
                      {it.cover_image && (
                        <>
                          <img src={it.cover_image} alt={it.title} className="absolute inset-0 h-full w-full object-cover" />
                          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-black/45" />
                        </>
                      )}
                      <div className="relative z-10 flex h-full flex-col justify-between">
                        <div className="flex items-center justify-between gap-1">
                          <span className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${meta.badgeCls}`}>
                            {meta.label}
                          </span>
                          <span className="rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                            {it.is_completed ? '완결본' : `제${it.chapter_no}장`}
                          </span>
                        </div>
                        <div className="text-[11px] font-bold leading-snug text-white line-clamp-2">
                          {it.title}
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-amber-200 font-semibold">
                          <span>{it.price_ens.toLocaleString()}엔스</span>
                          <span className="text-slate-200">👁 {Number(it.view_count || 0).toLocaleString()}</span>
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          {seriesGroups.map((g) => {
            const meta = CATEGORY_META[g.category] || CATEGORY_META.novel;
            return (
              <div key={g.key} className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${meta.badgeCls}`}>
                    {meta.label}
                  </span>
                  <span className="font-extrabold text-slate-100">《{g.baseTitle}》</span>
                  <span className="text-[11px] text-slate-400">
                    총 {g.items.length}화 · 조회 {g.totalViews.toLocaleString()}
                  </span>
                </div>
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {g.items.map((it) => (
                    <button
                      key={`cur-${g.key}-${it.id}`}
                      type="button"
                      onClick={() => openItemDetail(it)}
                      className={`shrink-0 w-36 overflow-hidden rounded-xl border text-left shadow transition hover:-translate-y-0.5 ${meta.panelCls}`}
                    >
                      <div className="relative aspect-[4/5] w-full p-2.5 flex flex-col justify-between overflow-hidden">
                        {it.cover_image && (
                          <>
                            <img src={it.cover_image} alt={it.title} className="absolute inset-0 h-full w-full object-cover" />
                            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-black/45" />
                          </>
                        )}
                        <div className="relative z-10 flex h-full flex-col justify-between">
                          <span className="self-start rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-bold text-white">
                            {it.is_completed ? '완결본' : `제${it.chapter_no}장`}
                          </span>
                          <div className="text-[11px] font-bold leading-snug text-white line-clamp-2">
                            {it.title}
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-amber-200 font-semibold">
                            <span>{it.price_ens.toLocaleString()}엔스</span>
                            <span className="text-slate-200">👁 {Number(it.view_count || 0).toLocaleString()}</span>
                          </div>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-800 bg-[#121824]/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <a
              href="/shop"
              className="inline-flex items-center gap-3 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400"
              title="N스튜디오 출판상점"
            >
              <img
                src="/nstudio_logo2.jpg"
                alt="N스튜디오"
                className="h-9 sm:h-11 w-auto max-w-[220px] object-contain rounded-lg"
              />
              <span className="border-l border-slate-700 pl-3 text-lg sm:text-2xl font-extrabold tracking-tight text-amber-300">
                출판상점
              </span>
            </a>
            <a
              href="/"
              className="hidden sm:inline-flex rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              ← 창작실
            </a>
          </div>
          <div className="flex items-center gap-2 text-xs">
            {isChairman && (
              <span className="rounded bg-amber-400 px-2 py-1 text-[11px] font-extrabold text-slate-950">
                👑 협회장 모드
              </span>
            )}
            <div className="rounded-lg border border-amber-500/60 bg-slate-950 px-3 py-1.5 font-bold">
              💎{' '}
              <span className="font-mono text-emerald-300">
                {loggedInEmail ? `${balanceEns.toLocaleString()}엔스` : '로그인 필요'}
              </span>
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
              { id: 'latest', label: '최신순' },
              { id: 'byWork', label: '작품별' },
              { id: 'novel', label: '웹소설' },
              { id: 'webtoon', label: '웹툰' },
              { id: 'shortform', label: '숏폼 드라마' },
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

        {notice && (
          <div className="rounded-xl border border-amber-500/40 bg-slate-900/90 px-4 py-2.5 text-xs font-semibold text-amber-200">
            {notice}
          </div>
        )}

        {filterCat === 'latest' && (
          <div className="space-y-4">
            <section className="rounded-2xl border border-amber-400/50 bg-gradient-to-r from-[#1c150a] via-slate-900 to-[#0d1f1b] p-5 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <span className="inline-block rounded-full bg-amber-400 px-2.5 py-0.5 text-[10px] font-extrabold text-slate-950">
                    SPECIAL EXHIBITION · 정문 특별판매전
                  </span>
                  <h2 className="text-xl sm:text-2xl font-extrabold text-white">
                    N스튜디오 출판 상점에 오신 것을 환영합니다
                  </h2>
                  <p className="text-xs text-slate-300">
                    웹소설 · 보이스북 · 웹툰 · 숏폼 드라마까지, 지금 가장 뜨거운 창작물을 한자리에서 만나보세요.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <a
                    href="https://goo.gl/forms/EtrQ7tyV5bN0BHnh1"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-xl bg-amber-500 px-4 py-2 font-extrabold text-slate-950 hover:bg-amber-400"
                  >
                    💎 엔스 충전
                  </a>
                  <a
                    href="/"
                    className="rounded-xl border border-emerald-500/60 bg-emerald-950/60 px-4 py-2 font-bold text-emerald-200 hover:bg-emerald-900/70"
                  >
                    ✍️ 작가 스튜디오
                  </a>
                </div>
              </div>
            </section>

            {renderCurationSection(
              'NEW RELEASE',
              '🔥 오늘의 신작 코너',
              '가장 최근 연재가 올라온 단일 장르 시리즈만 순서대로 소개합니다.',
              'border-emerald-700/50 bg-emerald-950/20',
              curationSections.todayNew,
            )}
            {renderCurationSection(
              'BEST VIEWED',
              '👑 이달의 화제작 코너',
              '조회수가 가장 높은 작품(장르별 단독 묶음)을 만나보세요.',
              'border-amber-600/50 bg-amber-950/15',
              curationSections.monthlyHot,
            )}
            {renderCurationSection(
              'VOICEBOOK NIGHT',
              '🌙 수면할 때 좋은 작품',
              '귀로 편하게 듣는 TTS 보이스북 결합 웹소설 인기 시리즈입니다.',
              'border-indigo-500/50 bg-indigo-950/20',
              curationSections.sleepVoice,
            )}
            {renderCurationSection(
              'SNACK TIME',
              '⚡ 시간 떼우기 좋은 작품',
              '가볍고 몰입감 넘치는 인기 숏폼 드라마 · 웹툰 모음입니다.',
              'border-blue-600/50 bg-blue-950/20',
              curationSections.snackVisual,
            )}
          </div>
        )}

        {loading ? (
          <div className="py-16 text-center text-sm text-slate-400">작품 목록을 불러오는 중입니다...</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 py-16 text-center text-sm text-slate-400">
            아직 승인·출판된 작품이 없습니다. N스튜디오에서 1장을 확정한 뒤 [출판하기]로 첫 작품을 등록해 보세요!
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {displayedItems.map((item) => {
              const meta = CATEGORY_META[item.category] || CATEGORY_META.novel;
              const owned = item.author_email === loggedInEmail || purchasedIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => openItemDetail(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openItemDetail(item);
                    }
                  }}
                  className={`flex cursor-pointer flex-col overflow-hidden rounded-2xl border text-left shadow-lg transition hover:-translate-y-0.5 hover:shadow-2xl ${meta.panelCls}`}
                >
                  <div className="relative flex aspect-[4/5] w-full flex-col justify-between overflow-hidden p-4">
                    {item.cover_image && (
                      <>
                        <img
                          src={item.cover_image}
                          alt={item.title}
                          className="absolute inset-0 h-full w-full object-cover transition duration-300"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-black/50" />
                      </>
                    )}
                    <div className="relative z-10 flex h-full w-full flex-col justify-between">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className={`rounded border px-2 py-0.5 text-[10px] font-bold ${meta.badgeCls}`}>
                            {meta.label} · {item.is_completed ? '완결본' : `제${item.chapter_no}장`}
                          </span>
                          {item.category === 'novel' && Boolean(item.has_audio) && (
                            <span className="rounded border border-indigo-400/60 bg-indigo-950/90 px-1.5 py-0.5 text-[10px] font-bold text-indigo-200">
                              🎙️ 보이스북
                            </span>
                          )}
                        </div>
                        {isChairman ? (
                          <span className="rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950">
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
                        <span className="truncate">{item.author_name || '작가'} · 👁 {Number(item.view_count || 0).toLocaleString()}</span>
                        <span className="font-mono font-extrabold text-amber-200">
                          {item.price_ens.toLocaleString()}엔스
                        </span>
                      </div>
                    </div>
                  </div>
                  {(isChairman || item.author_email === loggedInEmail) && (
                    <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-white/15 bg-black/40 px-3 py-2 text-[11px]">
                      {(item.author_email === loggedInEmail || isChairman) &&
                        (item.category === 'novel' || item.category === 'webtoon' || item.category === 'shortform') && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleOpenCoverPicker(item);
                            }}
                            className="rounded bg-cyan-600 px-2 py-1 font-bold text-white hover:bg-cyan-500"
                          >
                            🖼️ 표지 변경
                          </button>
                        )}
                      {item.author_email === loggedInEmail && !isChairman && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAuthorDeleteItem(item);
                            setAuthorDeleteReason('');
                          }}
                          className="rounded bg-rose-600 px-2 py-1 font-bold text-white hover:bg-rose-500"
                        >
                          🗑️ 삭제
                        </button>
                      )}
                      {isChairman && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleChairmanQuickAction(item, 'HIDDEN');
                            }}
                            className="rounded bg-amber-500 px-2 py-1 font-bold text-slate-950 hover:bg-amber-400"
                          >
                            임시창고
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleChairmanQuickAction(item, 'DELETE');
                            }}
                            className="rounded bg-rose-600 px-2 py-1 font-bold text-white hover:bg-rose-500"
                          >
                            삭제
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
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
            className={`flex max-h-[90vh] w-full flex-col gap-3 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl ${shortformExpanded ? 'max-w-4xl' : 'max-w-2xl'}`}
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
              <div className="flex shrink-0 items-center gap-2">
                {(selectedItem.author_email === loggedInEmail || isChairman) &&
                  (selectedItem.category === 'novel' || selectedItem.category === 'webtoon' || selectedItem.category === 'shortform') && (
                    <button
                      type="button"
                      onClick={() => void handleOpenCoverPicker(selectedItem)}
                      className="rounded-lg bg-cyan-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-cyan-500"
                    >
                      🖼️ 표지 변경
                    </button>
                  )}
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
                {unlocked.hasAudio && !unlocked.voiceUnlocked && (
                  <div className="space-y-2 rounded-xl border border-indigo-500/60 bg-indigo-950/50 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="font-bold text-indigo-200">🎙️ 보이스북(TTS) 듣기 가능</div>
                        <div className="text-[11px] text-slate-300">
                          추가 {(unlocked.voiceAddonPriceEns ?? 120).toLocaleString()}엔스 결제 시 음성 듣기·배속 스크롤·MP3 다운로드가 열립니다 (재청취 0엔스).
                        </div>
                      </div>
                      {!isVoiceConfirmOpen && (
                        <button
                          type="button"
                          onClick={() => setIsVoiceConfirmOpen(true)}
                          className="rounded-lg bg-indigo-500 px-3 py-1.5 font-extrabold text-white hover:bg-indigo-400"
                        >
                          ▶️ 듣기 (+{(unlocked.voiceAddonPriceEns ?? 120).toLocaleString()}엔스)
                        </button>
                      )}
                    </div>
                    {isVoiceConfirmOpen && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/50 bg-slate-950/90 p-2.5">
                        <span className="text-[11px] font-semibold text-amber-200">
                          추가로 {(unlocked.voiceAddonPriceEns ?? 120).toLocaleString()}엔스를 결제하시겠습니까? (저자 50% 자동 적립)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setIsVoiceConfirmOpen(false)}
                            className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200"
                          >
                            취소
                          </button>
                          <button
                            type="button"
                            disabled={voiceUnlocking}
                            onClick={() => void handleUnlockVoice()}
                            className="rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                          >
                            {voiceUnlocking ? '결제 중...' : `${(unlocked.voiceAddonPriceEns ?? 120).toLocaleString()}엔스 결제하고 듣기`}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {audioSrc && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-700/60 bg-slate-950 p-2.5">
                    <audio
                      ref={shopAudioRef}
                      controls
                      src={audioSrc}
                      onLoadedMetadata={() => {
                        if (shopAudioRef.current) shopAudioRef.current.playbackRate = audioPlaybackRate;
                      }}
                      onPlay={() => {
                        setIsAudioPlaying(true);
                        syncAudioFocus();
                      }}
                      onPause={() => setIsAudioPlaying(false)}
                      onEnded={() => {
                        setIsAudioPlaying(false);
                        setActiveParaIdx(-1);
                      }}
                      onSeeked={syncAudioFocus}
                      onRateChange={syncAudioFocus}
                      onTimeUpdate={syncAudioFocus}
                      className="h-9 min-w-[180px] flex-1"
                    />
                    <select
                      value={audioPlaybackRate}
                      onChange={(e) => {
                        const rate = Number(e.target.value);
                        setAudioPlaybackRate(rate);
                        if (shopAudioRef.current) {
                          shopAudioRef.current.playbackRate = rate;
                          syncAudioFocus();
                        }
                      }}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-indigo-200"
                    >
                      <option value={0.8}>0.8x</option>
                      <option value={1.0}>1.0x</option>
                      <option value={1.2}>1.2x</option>
                      <option value={1.5}>1.5x</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setAutoFocusEnabled((prev) => !prev)}
                      className={`rounded border px-2 py-1 text-[11px] font-bold transition ${
                        autoFocusEnabled
                          ? 'border-amber-400/70 bg-amber-500/20 text-amber-200'
                          : 'border-slate-700 bg-slate-900 text-slate-400'
                      }`}
                    >
                      {autoFocusEnabled ? '포커스 ON' : '포커스 OFF'}
                    </button>
                    <a
                      href={audioSrc}
                      download={`${unlocked.title}_제${unlocked.chapterNo}장_보이스북.mp3`}
                      className="rounded bg-indigo-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-indigo-500"
                    >
                      🎧 MP3 다운로드
                    </a>
                  </div>
                )}
                <div
                  ref={readerScrollRef}
                  onWheel={() => {
                    userScrollPauseUntilRef.current = Date.now() + 3000;
                  }}
                  onTouchMove={() => {
                    userScrollPauseUntilRef.current = Date.now() + 3000;
                  }}
                  className="max-h-[60vh] overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-sm leading-relaxed text-slate-200"
                >
                  {unlocked.category === 'shortform' && unlocked.driveFileId?.startsWith('YT:') ? (
                    <div className="space-y-3">
                      <div ref={shortformPlayerWrapRef}
                        className={`mx-auto flex w-full flex-col overflow-hidden rounded-xl border border-rose-500/60 bg-black shadow-lg ${shortformExpanded ? 'max-w-full' : 'max-w-[360px]'}`}>
                        <iframe
                          src={`https://www.youtube.com/embed/${unlocked.driveFileId.slice(3)}?rel=0`}
                          title={unlocked.title}
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                          allowFullScreen
                          className={`w-full flex-1 border-0 ${shortformExpanded ? 'h-[65vh]' : 'aspect-[9/16]'}`}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShortformExpanded((p) => !p)}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700"
                        >
                          {shortformExpanded ? '↙ 기본 크기' : '↔ 화면 크게'}
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleShortformFullscreen}
                          className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-rose-500"
                        >
                          ⛶ 전체화면(전체모드) 확대
                        </button>
                      </div>
                      <div className="text-center text-[11px] text-slate-400">
                        ▶️ 유튜브(일부 공개) 스트리밍 전용 상품입니다.
                      </div>
                      {unlocked.contentText && (
                        <div className="whitespace-pre-wrap rounded-lg border border-slate-800 bg-slate-900/80 p-3 text-xs leading-relaxed text-slate-300">
                          {unlocked.contentText}
                        </div>
                      )}
                    </div>
                  ) : unlocked.category === 'shortform' && unlocked.driveFileId ? (
                    <div className="space-y-3">
                      <div ref={shortformPlayerWrapRef}
                        className={`mx-auto flex w-full flex-col overflow-hidden rounded-xl border border-amber-500/50 bg-black shadow-lg ${shortformExpanded ? 'max-w-full' : 'max-w-[340px]'}`}>
                        <iframe
                          src={`https://drive.google.com/file/d/${unlocked.driveFileId}/preview`}
                          title={unlocked.title}
                          allow="autoplay; fullscreen"
                          allowFullScreen
                          className={`w-full flex-1 border-0 ${shortformExpanded ? 'h-[65vh]' : 'aspect-[9/16]'}`}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShortformExpanded((p) => !p)}
                          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-700"
                        >
                          {shortformExpanded ? '↙ 기본 크기' : '↔ 화면 크게'}
                        </button>
                        <button
                          type="button"
                          onClick={handleToggleShortformFullscreen}
                          className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-extrabold text-white hover:bg-indigo-500"
                        >
                          ⛶ 전체화면(전체모드) 확대
                        </button>
                        <a
                          href={`https://drive.google.com/uc?export=download&id=${unlocked.driveFileId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                        >
                          ⬇️ MP4 영상 다운로드
                        </a>
                        <a
                          href={`https://drive.google.com/file/d/${unlocked.driveFileId}/view`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          구글 드라이브에서 보기 ↗
                        </a>
                      </div>
                      {unlocked.contentText && (
                        <div className="whitespace-pre-wrap rounded-lg border border-slate-800 bg-slate-900/80 p-3 text-xs leading-relaxed text-slate-300">
                          {unlocked.contentText}
                        </div>
                      )}
                    </div>
                  ) : unlocked.contentText?.startsWith('{') ? (
                    (() => {
                      try {
                        const parsed = JSON.parse(unlocked.contentText || '{}') as { cuts?: Array<{ imageUrl: string; caption?: string }> };
                        const cuts = Array.isArray(parsed.cuts) ? parsed.cuts : [];
                        if (cuts.length === 0) {
                          return <div className="text-xs text-slate-400">등록된 웹툰 컷 이미지가 없습니다.</div>;
                        }
                        return (
                          <div className="space-y-3">
                            {cuts.map((c, i) => (
                              <div key={i} className="overflow-hidden rounded-lg border border-slate-800 bg-black">
                                <img src={c.imageUrl} alt={`컷 ${i + 1}`} className="w-full" />
                                {c.caption && (
                                  <div className="bg-slate-950/95 px-3 py-2 text-center text-xs font-bold text-amber-100">
                                    {c.caption}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        );
                      } catch {
                        return <div className="whitespace-pre-wrap">{unlocked.contentText}</div>;
                      }
                    })()
                  ) : readerParagraphs.length > 0 ? (
                    <div className="space-y-2.5">
                      {readerParagraphs.map((para, idx) => {
                        const isActive = autoFocusEnabled && Boolean(audioSrc) && idx === activeParaIdx;
                        return (
                          <p
                            key={`para-${idx}`}
                            ref={(el) => {
                              paraRefs.current[idx] = el;
                            }}
                            className={`rounded-lg px-2.5 py-1.5 transition-colors duration-300 ${
                              isActive
                                ? isAudioPlaying
                                  ? 'bg-indigo-500/20 font-semibold text-amber-100 ring-1 ring-indigo-400/40'
                                  : 'bg-indigo-500/10 text-slate-100'
                                : 'text-slate-300'
                            }`}
                          >
                            {para.text}
                          </p>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap">
                      {unlocked.contentText || '등록된 본문 파일이 준비 중입니다.'}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {coverModalItem && (
        <div
          onClick={() => setCoverModalItem(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col gap-3 rounded-2xl border border-cyan-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div>
                <h3 className="text-base font-extrabold text-cyan-300">🖼️ 판넬 표지 이미지 선택 (0엔스)</h3>
                <p className="text-[11px] text-slate-400">{coverModalItem.title} · 확정된 웹툰 15컷 중 1장 선택</p>
              </div>
              <button
                type="button"
                onClick={() => setCoverModalItem(null)}
                className="text-sm font-bold text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <div className="space-y-1.5 rounded-xl border border-cyan-700/60 bg-slate-950 p-3 text-xs">
              <div className="font-bold text-cyan-300">📤 내 PC에서 별도 대표(대문) 이미지 직접 올리기 (0엔스)</div>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/*"
                disabled={coverSaving}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const dataUrl = await compressCoverImageFile(f);
                    await handleSelectCover(dataUrl);
                  } catch (err) {
                    setNotice(err instanceof Error ? err.message : '이미지 처리 실패');
                  }
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200"
              />
            </div>
            {coverLoading ? (
              <div className="py-10 text-center text-xs text-cyan-300">15컷 표지 후보를 불러오는 중...</div>
            ) : coverCandidates.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-700 px-4 py-10 text-center text-xs leading-relaxed text-slate-300">
                아직 등록된 웹툰 15컷 표지 후보가 없습니다.<br />
                2단계 웹툰 스튜디오에서 컷을 완성한 뒤 <span className="font-bold text-indigo-300">[🖼️ 표지 15컷 상점 반영]</span> 버튼을 눌러 주세요 (0엔스).
              </div>
            ) : (
              <div className="grid max-h-[60vh] grid-cols-3 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-5">
                {coverCandidates.map((cand) => {
                  const isCurrent = coverCurrentImage === cand.imageData;
                  return (
                    <button
                      key={`cov-${cand.slotIdx}`}
                      type="button"
                      disabled={coverSaving}
                      onClick={() => void handleSelectCover(cand.imageData)}
                      className={`group relative aspect-[4/5] overflow-hidden rounded-xl border text-left transition ${isCurrent ? 'border-emerald-400 ring-2 ring-emerald-400/70' : 'border-slate-700 hover:border-cyan-400'} disabled:opacity-50`}
                    >
                      <img
                        src={cand.imageData}
                        alt={`후보 ${cand.slotIdx + 1}`}
                        className="h-full w-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 bg-black/75 px-1.5 py-0.5 text-center text-[10px] font-bold text-white">
                        {isCurrent ? '✓ 현재 표지' : `컷 #${cand.slotIdx + 1}`}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end border-t border-slate-800 pt-2">
              <button
                type="button"
                onClick={() => setCoverModalItem(null)}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {authorDeleteItem && (
        <div
          onClick={() => {
            if (!authorDeleting) {
              setAuthorDeleteItem(null);
              setAuthorDeleteReason('');
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3 rounded-2xl border border-rose-500/60 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div>
                <h3 className="text-base font-extrabold text-rose-300">🗑️ 출판물 삭제</h3>
                <p className="text-[11px] text-slate-400">{authorDeleteItem.title}</p>
              </div>
              <button
                type="button"
                disabled={authorDeleting}
                onClick={() => {
                  setAuthorDeleteItem(null);
                  setAuthorDeleteReason('');
                }}
                className="text-sm font-bold text-slate-400 hover:text-white disabled:opacity-50"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <p className="text-slate-300">
                출판상점에서 즉시 제외됩니다. 기존 구매 독자의 열람권은 보호됩니다.
              </p>
              <label className="block font-semibold text-slate-300">
                삭제 사유 (2자 이상)
                <input
                  type="text"
                  value={authorDeleteReason}
                  onChange={(e) => setAuthorDeleteReason(e.target.value)}
                  placeholder="예: 회차 재정비 후 재등록 예정"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={authorDeleting}
                  onClick={() => {
                    setAuthorDeleteItem(null);
                    setAuthorDeleteReason('');
                  }}
                  className="rounded-lg bg-slate-800 px-3.5 py-2 font-semibold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
                >
                  취소
                </button>
                <button
                  type="button"
                  disabled={authorDeleting}
                  onClick={() => void handleAuthorDelete()}
                  className="rounded-lg bg-rose-600 px-3.5 py-2 font-bold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  {authorDeleting ? '삭제 중...' : '삭제 확정'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      <DaChatWidget
        mode="SHOP"
        daTitle={isChairman ? '협회장님' : '고객님'}
        isChairman={isChairman}
        driveConnected={Boolean(loggedInEmail)}
        hasConfirmedChapter={false}
        hasConfirmedVideo={false}
        studioContext={{
          activeStage: 'SHOP',
          projectTitle: 'N스튜디오 출판 상점',
          currentChapter: 0,
          genre: '',
          selectedTier: 'FLASH',
        }}
      />
    </div>
  );
}