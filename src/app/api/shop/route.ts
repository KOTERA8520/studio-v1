import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_SHOP_PRICES,
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
  verifyChairmanRequest,
} from '@/lib/ensPoints';

export const runtime = 'edge';

interface ShopItemRow {
  id: string;
  category: 'novel' | 'novelVoice' | 'webtoon' | 'shortform';
  title: string;
  author_email: string;
  author_name: string;
  is_completed: number;
  chapter_no: number;
  price_ens: number;
  content_text: string | null;
  audio_base64: string | null;
  vault_index: number | null;
  drive_file_id: string | null;
  status: string;
  revision: number;
  cancel_reason: string | null;
  admin_reason: string | null;
  created_at: string;
  updated_at: string;
}

export async function GET(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const mode = String(req.nextUrl.searchParams.get('mode') || 'PUBLIC').toUpperCase();
    const category = String(req.nextUrl.searchParams.get('category') || '').trim().toLowerCase();

    if (mode === 'ADMIN') {
      const isAdmin = await verifyChairmanRequest(req);
      if (!isAdmin) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      const res = await db
        .prepare(
          `SELECT id, category, title, author_email, author_name, is_completed, chapter_no, price_ens, status, COALESCE(revision, 1) AS revision, COALESCE(cancel_reason, '') AS cancel_reason, COALESCE(admin_reason, '') AS admin_reason, created_at, updated_at FROM shop_items ORDER BY CASE WHEN status = 'CANCEL_REQUESTED' THEN 0 ELSE 1 END, created_at DESC LIMIT 100`,
        )
        .all<ShopItemRow>();
      return NextResponse.json(
        { success: true, items: res.results || [] },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const validCat = category;
    const itemsRes = validCat
      ? await db
          .prepare(
            `SELECT id, category, title, author_email, author_name, is_completed, chapter_no, price_ens, status, COALESCE(revision, 1) AS revision, COALESCE(cancel_reason, '') AS cancel_reason, created_at, updated_at FROM shop_items WHERE status IN ('APPROVED', 'CANCEL_REQUESTED') AND category = ? ORDER BY created_at DESC LIMIT 100`,
          )
          .bind(validCat)
          .all<ShopItemRow>()
      : await db
          .prepare(
            `SELECT id, category, title, author_email, author_name, is_completed, chapter_no, price_ens, status, COALESCE(revision, 1) AS revision, COALESCE(cancel_reason, '') AS cancel_reason, created_at, updated_at FROM shop_items WHERE status IN ('APPROVED', 'CANCEL_REQUESTED') ORDER BY created_at DESC LIMIT 100`,
          )
          .all<ShopItemRow>();

    const userSession = await getVerifiedUserFromRequest(req);
    let purchasedIds: string[] = [];
    let bannedNotices: Array<{ id: string; title: string; status: string; admin_reason: string; updated_at: string }> = [];

    if (userSession) {
      const pRes = await db
        .prepare(`SELECT item_id FROM shop_purchases WHERE buyer_email = ?`)
        .bind(userSession.email)
        .all<{ item_id: string }>();
      purchasedIds = (pRes.results || []).map((r) => r.item_id);

      const bRes = await db
        .prepare(
          `SELECT id, title, status, COALESCE(admin_reason, '') AS admin_reason, updated_at FROM shop_items WHERE author_email = ? AND status IN ('BANNED', 'HIDDEN') ORDER BY updated_at DESC LIMIT 10`,
        )
        .bind(userSession.email)
        .all<{ id: string; title: string; status: string; admin_reason: string; updated_at: string }>();
      bannedNotices = bRes.results || [];
    }

    const isChairmanSession = await verifyChairmanRequest(req);

    return NextResponse.json(
      {
        success: true,
        items: itemsRes.results || [],
        purchasedIds,
        bannedNotices,
        loggedInEmail: userSession?.email || '',
        isChairman: isChairmanSession,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '출판 상점 조회 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || '').trim().toUpperCase();

    if (
      action === 'ADMIN_APPROVE' ||
      action === 'ADMIN_REJECT' ||
      action === 'ADMIN_CANCEL_APPROVE' ||
      action === 'ADMIN_CANCEL_REJECT' ||
      action === 'ADMIN_BAN' ||
      action === 'ADMIN_DELETE'
    ) {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      const targetItemId = String(body.itemId || '').trim();
      if (!targetItemId) {
        return NextResponse.json({ success: false, error: 'itemId가 필요합니다.' }, { status: 400 });
      }

      const targetItem = await db
        .prepare(`SELECT id, title, author_email, author_name FROM shop_items WHERE id = ?`)
        .bind(targetItemId)
        .first<{ id: string; title: string; author_email: string; author_name: string }>();

      if (!targetItem) {
        return NextResponse.json({ success: false, error: '해당 작품을 찾을 수 없습니다.' }, { status: 404 });
      }

      if (action === 'ADMIN_DELETE') {
        await db.prepare(`DELETE FROM shop_items WHERE id = ?`).bind(targetItemId).run();
        return NextResponse.json({ success: true, itemId: targetItemId, status: 'DELETED' });
      }

      if (action === 'ADMIN_CANCEL_APPROVE') {
        await db
          .prepare(`UPDATE shop_items SET status = 'HIDDEN', admin_reason = '저자 요청에 의한 판매 중지 승인', updated_at = datetime('now') WHERE id = ?`)
          .bind(targetItemId)
          .run();
        return NextResponse.json({ success: true, itemId: targetItemId, status: 'HIDDEN' });
      }

      if (action === 'ADMIN_CANCEL_REJECT') {
        await db
          .prepare(`UPDATE shop_items SET status = 'APPROVED', cancel_reason = '', updated_at = datetime('now') WHERE id = ?`)
          .bind(targetItemId)
          .run();
        return NextResponse.json({ success: true, itemId: targetItemId, status: 'APPROVED' });
      }

      if (action === 'ADMIN_BAN') {
        const banReason = String(body.reason || '').trim().slice(0, 200) || '운영 정책 위반(저품질·부적절 콘텐츠)';
        await db
          .prepare(`UPDATE shop_items SET status = 'BANNED', admin_reason = ?, updated_at = datetime('now') WHERE id = ?`)
          .bind(banReason, targetItemId)
          .run();

        const authorUser = await ensureEnsUser(db, targetItem.author_email, targetItem.author_name);
        await db
          .prepare(
            `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, 0, ?, ?, 'ADMIN')`,
          )
          .bind(
            targetItem.author_email,
            authorUser.balance_ens,
            `[출판 차단 통보] 《${targetItem.title}》 — 사유: ${banReason}`,
          )
          .run();

        return NextResponse.json({ success: true, itemId: targetItemId, status: 'BANNED', adminReason: banReason });
      }

      const statusValue = action === 'ADMIN_APPROVE' ? 'APPROVED' : 'REJECTED';
      await db
        .prepare(`UPDATE shop_items SET status = ?, updated_at = datetime('now') WHERE id = ?`)
        .bind(statusValue, targetItemId)
        .run();
      return NextResponse.json({ success: true, itemId: targetItemId, status: statusValue });
    }

    const userSession = await getVerifiedUserFromRequest(req);
    if (!userSession) {
      return NextResponse.json(
        { success: false, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'PUBLISH') {
      if (!body.agreedRevenueSplit) {
        return NextResponse.json(
          { success: false, error: '수익배분 50:50 및 운영진 보관 동의가 필요합니다.' },
          { status: 400 },
        );
      }
      const rawCat = String(body.category || '').trim();
      const category = rawCat === 'novelVoice' || rawCat === 'webtoon' || rawCat === 'shortform' ? rawCat : 'novel';
      const title = String(body.title || '').trim().slice(0, 80);
      const isCompleted = body.isCompleted ? 1 : 0;
      const chapterNo = Math.max(1, Math.trunc(Number(body.chapterNo ?? 1)) || 1);
      const contentText = typeof body.contentText === 'string' ? body.contentText.trim() : '';
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';

      if (!title) {
        return NextResponse.json({ success: false, error: '작품 제목이 필요합니다.' }, { status: 400 });
      }

      let priceEns: number = (ENS_SHOP_PRICES as Record<string, number>)[category] || 100;
      if (isCompleted === 1) {
        const customPrice = Math.trunc(Number(body.customPriceEns || 0));
        if (!Number.isFinite(customPrice) || customPrice < 200 || customPrice % 100 !== 0) {
          return NextResponse.json(
            { success: false, error: '완결본 가격은 200엔스 이상, 100엔스 단위(짝수 정산)로 입력해 주세요.' },
            { status: 400 },
          );
        }
        priceEns = customPrice;
      }

      const itemId = `shop_${category}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      await ensureEnsUser(db, userSession.email, userSession.nickname);

      await db
        .prepare(
          `INSERT INTO shop_items (id, category, title, author_email, author_name, is_completed, chapter_no, price_ens, content_text, audio_base64, status, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', 1)`,
        )
        .bind(
          itemId,
          category,
          title,
          userSession.email,
          userSession.nickname,
          isCompleted,
          chapterNo,
          priceEns,
          contentText || null,
          audioBase64 || null,
        )
        .run();

      return NextResponse.json({
        success: true,
        itemId,
        priceEns,
        status: 'APPROVED',
        message: '출판이 완료되었습니다! 출판 상점에 즉시 진열되었습니다.',
      });
    }

    if (action === 'UNLOCK') {
      const itemId = String(body.itemId || '').trim();
      if (!itemId) {
        return NextResponse.json({ success: false, error: 'itemId가 필요합니다.' }, { status: 400 });
      }
      const item = await db
        .prepare(`SELECT * FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<ShopItemRow>();
      if (!item) {
        return NextResponse.json({ success: false, error: '해당 작품을 찾을 수 없습니다.' }, { status: 404 });
      }

      const isAuthor = item.author_email === userSession.email;
      const isChairmanUser = await verifyChairmanRequest(req, String(body.passcode || ''));
      const existingPurchase = await db
        .prepare(`SELECT id FROM shop_purchases WHERE buyer_email = ? AND item_id = ?`)
        .bind(userSession.email, itemId)
        .first<{ id: number }>();

      const canView =
        item.status === 'APPROVED' ||
        item.status === 'CANCEL_REQUESTED' ||
        (item.status === 'HIDDEN' && (isAuthor || isChairmanUser || Boolean(existingPurchase))) ||
        (item.status === 'BANNED' && isChairmanUser);

      if (!canView) {
        return NextResponse.json({ success: false, error: '현재 열람이 제한된 작품입니다.' }, { status: 403 });
      }

      if (isAuthor || isChairmanUser || existingPurchase) {
        const viewerUser = await ensureEnsUser(db, userSession.email, userSession.nickname);
        return NextResponse.json({
          success: true,
          reRead: true,
          paidEns: 0,
          balanceEns: viewerUser.balance_ens,
          earnedEns: viewerUser.earned_ens,
          item: {
            id: item.id,
            category: item.category,
            title: item.title,
            chapterNo: item.chapter_no,
            contentText: item.content_text,
            audioBase64: item.audio_base64,
            driveFileId: item.drive_file_id,
          },
        });
      }

      await ensureEnsUser(db, userSession.email, userSession.nickname);
      await ensureEnsUser(db, item.author_email, item.author_name);

      const price = Math.trunc(item.price_ens);
      const authorShare = Math.trunc(price / 2);
      const platformShare = price - authorShare;

      const deduct = await db
        .prepare(
          `UPDATE ens_users SET balance_ens = balance_ens - ?, updated_at = datetime('now') WHERE email = ? AND balance_ens >= ?`,
        )
        .bind(price, userSession.email, price)
        .run();

      if ((deduct.meta?.changes ?? 0) === 0) {
        return NextResponse.json(
          { success: false, code: 'INSUFFICIENT_ENS', error: `엔스포인트가 부족합니다. (필요: ${price.toLocaleString()}엔스)` },
          { status: 402 },
        );
      }

---

### 3️⃣ 부분 패치: `src/app/page.tsx` *(1단계 보이스북 상점 출판 버튼 추가)*

* **대상 파일 경로:** `src/app/page.tsx`
* **커밋 메시지:** `feat: 1단계 보이스북 생성 직후 출판상점(300엔스 오디오북) 등록 버튼 추가`

```json
[
  {
    "search": "              {ttsAudioUrl && (\n                <div className=\"flex flex-wrap items-center gap-2 pt-1\">\n                  <audio controls src={ttsAudioUrl} className=\"h-9 flex-1 min-w-[200px]\" />\n                  <a\n                    href={ttsAudioUrl}\n                    download={`${currentProjectTitle}_제${currentChapter}장_보이스북.mp3`}\n                    className=\"rounded bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-white\"\n                  >\n                    🎧 MP3 다운로드\n                  </a>\n                </div>\n              )}",
    "replace": "              {ttsAudioUrl && (\n                <div className=\"space-y-2 pt-1\">\n                  <div className=\"flex flex-wrap items-center gap-2\">\n                    <audio controls src={ttsAudioUrl} className=\"h-9 flex-1 min-w-[200px]\" />\n                    <a\n                      href={ttsAudioUrl}\n                      download={`${currentProjectTitle}_제${currentChapter}장_보이스북.mp3`}\n                      className=\"rounded bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-white\"\n                    >\n                      🎧 MP3 다운로드\n                    </a>\n                    <button\n                      type=\"button\"\n                      onClick={async () => {\n                        if (!window.confirm(`《${currentProjectTitle} (제${currentChapter}장 보이스북)》을(를) 출판상점에 오디오북(300엔스)으로 등록하시겠습니까? (수익배분 50:50)`)) return;\n                        setTtsNotice('오디오북 상점 등록 중...');\n                        try {\n                          const res = await fetch('/api/shop', {\n                            method: 'POST',\n                            headers: { 'Content-Type': 'application/json' },\n                            credentials: 'include',\n                            body: JSON.stringify({\n                              action: 'PUBLISH',\n                              category: 'novelVoice',\n                              title: `${currentProjectTitle} (제${currentChapter}장 보이스북)`,\n                              chapterNo: currentChapter,\n                              isCompleted: 0,\n                              contentText: novelContent,\n                              audioBase64: ttsAudioUrl,\n                              agreedRevenueSplit: true,\n                            }),\n                          });\n                          const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };\n                          if (!res.ok || !json.success) {\n                            setTtsNotice(json.error || '오디오북 상점 등록 실패');\n                            return;\n                          }\n                          setTtsNotice('✓ 오디오북이 출판상점에 성공적으로 등록되었습니다!');\n                        } catch {\n                          setTtsNotice('오디오북 상점 등록 통신 오류');\n                        }\n                      }}\n                      className=\"rounded bg-amber-500 hover:bg-amber-400 px-3.5 py-1.5 text-[11px] font-extrabold text-slate-950\"\n                    >\n                      🎧 오디오북 출판하기 (300엔스)\n                    </button>\n                  </div>\n                </div>\n              )}"
  }
]
