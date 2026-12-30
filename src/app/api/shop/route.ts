import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_SHOP_PRICES,
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
  verifyChairmanRequest,
} from '@/lib/ensPoints';

export const runtime = 'edge';

type ShopD1 = NonNullable<ReturnType<typeof getD1Database>>;
const INLINE_AUDIO_LIMIT = 750_000;
const AUDIO_CHUNK_SIZE = 500_000;
const MAX_TOTAL_AUDIO_B64 = 8_000_000;

async function ensureAudioChunksTable(db: ShopD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS shop_audio_chunks (item_id TEXT NOT NULL, chunk_idx INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (item_id, chunk_idx))`,
    )
    .run();
}

async function deleteShopAudioChunks(db: ShopD1, itemId: string) {
  try {
    await db.prepare(`DELETE FROM shop_audio_chunks WHERE item_id = ?`).bind(itemId).run();
  } catch {
    // table may not exist yet
  }
}

async function saveShopAudio(db: ShopD1, itemId: string, audioBase64: string): Promise<string | null> {
  const cleaned = audioBase64.trim();
  if (!cleaned) return null;
  if (cleaned.length <= INLINE_AUDIO_LIMIT) {
    await deleteShopAudioChunks(db, itemId);
    return cleaned;
  }
  await ensureAudioChunksTable(db);
  await deleteShopAudioChunks(db, itemId);
  let idx = 0;
  for (let pos = 0; pos < cleaned.length; pos += AUDIO_CHUNK_SIZE) {
    const part = cleaned.slice(pos, pos + AUDIO_CHUNK_SIZE);
    await db
      .prepare(`INSERT INTO shop_audio_chunks (item_id, chunk_idx, data) VALUES (?, ?, ?)`)
      .bind(itemId, idx, part)
      .run();
    idx += 1;
  }
  return 'CHUNKED';
}

async function loadShopAudio(db: ShopD1, itemId: string, rawAudioBase64: string | null): Promise<string | null> {
  if (!rawAudioBase64) return null;
  if (rawAudioBase64 !== 'CHUNKED') return rawAudioBase64;
  try {
    await ensureAudioChunksTable(db);
    const rows = await db
      .prepare(`SELECT data FROM shop_audio_chunks WHERE item_id = ? ORDER BY chunk_idx ASC`)
      .bind(itemId)
      .all<{ data: string }>();
    const joined = (rows.results || []).map((r) => r.data).join('');
    return joined || null;
  } catch {
    return null;
  }
}

async function ensureVoicePurchasesTable(db: ShopD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS shop_voice_purchases (id INTEGER PRIMARY KEY AUTOINCREMENT, buyer_email TEXT NOT NULL, item_id TEXT NOT NULL, paid_ens INTEGER NOT NULL, author_share_ens INTEGER NOT NULL, platform_share_ens INTEGER NOT NULL, created_at TEXT DEFAULT (datetime('now')), UNIQUE(buyer_email, item_id))`,
    )
    .run();
}

async function ensureCoverTables(db: ShopD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS shop_item_covers (item_id TEXT PRIMARY KEY, cover_image TEXT NOT NULL, project_title TEXT DEFAULT '', chapter_no INTEGER DEFAULT 1, updated_at TEXT DEFAULT (datetime('now')))`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS shop_cover_candidates (id INTEGER PRIMARY KEY AUTOINCREMENT, author_email TEXT NOT NULL, project_title TEXT NOT NULL, chapter_no INTEGER NOT NULL, slot_idx INTEGER NOT NULL, image_data TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now')), UNIQUE(author_email, project_title, chapter_no, slot_idx))`,
    )
    .run();
}

function normalizeBaseProjectTitle(title: string): string {
  return String(title || '').replace(/\s*\(제\d+장\)\s*$/, '').trim();
}

async function ensureViewCountsTable(db: ShopD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS shop_item_views (item_id TEXT PRIMARY KEY, view_count INTEGER DEFAULT 0, updated_at TEXT DEFAULT (datetime('now')))`,
    )
    .run();
}

async function ensureVaultInspectTables(db: ShopD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_character_vault (author_email TEXT NOT NULL, project_title TEXT NOT NULL, characters_json TEXT NOT NULL, wardrobe_json TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (author_email, project_title))`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_character_sheets (author_email TEXT NOT NULL, project_title TEXT NOT NULL, char_id TEXT NOT NULL, sheet_type TEXT NOT NULL, image_data TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (author_email, project_title, char_id, sheet_type))`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_webtoon_ws (author_email TEXT NOT NULL, project_title TEXT NOT NULL, chapter_no INTEGER NOT NULL, workspace_json TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (author_email, project_title, chapter_no))`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_webtoon_cut_imgs (author_email TEXT NOT NULL, project_title TEXT NOT NULL, chapter_no INTEGER NOT NULL, slot_key TEXT NOT NULL, slot_idx INTEGER NOT NULL, image_data TEXT NOT NULL, updated_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (author_email, project_title, chapter_no, slot_key, slot_idx))`,
    )
    .run();
}

interface WebtoonCutInput {
  imageUrl: string;
  caption?: string;
}

async function ensureWebtoonCutsTable(db: ShopD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS shop_webtoon_cuts (item_id TEXT NOT NULL, cut_idx INTEGER NOT NULL, image_data TEXT NOT NULL, caption TEXT DEFAULT '', PRIMARY KEY (item_id, cut_idx))`,
    )
    .run();
}

async function deleteShopWebtoonCuts(db: ShopD1, itemId: string) {
  try {
    await db.prepare(`DELETE FROM shop_webtoon_cuts WHERE item_id = ?`).bind(itemId).run();
  } catch {
    // table may not exist yet
  }
}

function sanitizeWebtoonCuts(raw: unknown): WebtoonCutInput[] {
  if (!Array.isArray(raw)) return [];
  const out: WebtoonCutInput[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as { imageUrl?: unknown; caption?: unknown };
    const url = String(rec.imageUrl || '').trim();
    if (!url) continue;
    if ((!url.startsWith('data:image/') && !url.startsWith('https://')) || url.length > 450_000) continue;
    out.push({
      imageUrl: url,
      caption: String(rec.caption || '').trim().slice(0, 300),
    });
    if (out.length >= 30) break;
  }
  return out;
}

async function saveShopWebtoonCuts(db: ShopD1, itemId: string, cuts: WebtoonCutInput[]): Promise<number> {
  await ensureWebtoonCutsTable(db);
  await deleteShopWebtoonCuts(db, itemId);
  for (let i = 0; i < cuts.length; i += 1) {
    await db
      .prepare(`INSERT INTO shop_webtoon_cuts (item_id, cut_idx, image_data, caption) VALUES (?, ?, ?, ?)`)
      .bind(itemId, i, cuts[i].imageUrl, cuts[i].caption || '')
      .run();
  }
  return cuts.length;
}

async function loadShopWebtoonCutsJson(db: ShopD1, itemId: string, rawContent: string | null): Promise<string | null> {
  if (rawContent !== 'WEBTOON_CUTS') return rawContent;
  try {
    await ensureWebtoonCutsTable(db);
    const rows = await db
      .prepare(`SELECT image_data, caption FROM shop_webtoon_cuts WHERE item_id = ? ORDER BY cut_idx ASC`)
      .bind(itemId)
      .all<{ image_data: string; caption: string }>();
    const cuts = (rows.results || []).map((r) => ({
      imageUrl: r.image_data,
      caption: r.caption || '',
    }));
    return JSON.stringify({ cuts });
  } catch {
    return null;
  }
}

function extractCleanDriveFileId(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^YT:[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const ytMatch = trimmed.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/,
  );
  if (ytMatch?.[1]) return `YT:${ytMatch[1]}`;
  const m1 = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (m1?.[1]) return m1[1];
  const m2 = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (m2?.[1]) return m2[1];
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;
  return '';
}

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
  view_count?: number;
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
    const rawIds = String(req.nextUrl.searchParams.get('id') || '').trim();
    const requestedIds = rawIds
      ? Array.from(new Set(rawIds.split(',').map((v) => v.trim()).filter(Boolean)))
      : [];

    if (mode === 'ADMIN') {
      const isAdmin = await verifyChairmanRequest(req, req.headers.get('x-chairman-passcode') || '');
      if (!isAdmin) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      const res = await db
        .prepare(
          `SELECT id, category, title, author_email, author_name, is_completed, chapter_no, price_ens, status, COALESCE(revision, 1) AS revision, COALESCE(revision_status, 'NONE') AS revision_status, COALESCE(cancel_reason, '') AS cancel_reason, COALESCE(admin_reason, '') AS admin_reason, COALESCE(resubmit_note, '') AS resubmit_note, COALESCE(pending_ens, 0) AS pending_ens, COALESCE(refunded_at, '') AS refunded_at, COALESCE(LENGTH(audio_base64), 0) AS audio_bytes, CASE WHEN archive_snapshot LIKE '%"audio_base64":"data:%' OR archive_snapshot LIKE '%"audio_base64":"%base64,%' THEN 1 ELSE 0 END AS has_snapshot_audio, created_at, updated_at FROM shop_items ORDER BY CASE WHEN revision_status IN ('AUTHOR_DELETED', 'AUTO_REPLACED', 'PENDING', 'RESUBMITTED') THEN 0 WHEN status = 'CANCEL_REQUESTED' THEN 1 ELSE 2 END, updated_at DESC, created_at DESC LIMIT 150`,
        )
        .all<ShopItemRow>();
      return NextResponse.json(
        { success: true, items: res.results || [] },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const validCat = category;
    try {
      await ensureCoverTables(db);
      await ensureViewCountsTable(db);
    } catch {
      // ignore
    }
    const whereClauses: string[] = ["s.status IN ('APPROVED', 'CANCEL_REQUESTED')"];
    const bindParams: Array<string | number> = [];
    if (validCat) {
      whereClauses.push('s.category = ?');
      bindParams.push(validCat);
    }
    if (requestedIds.length > 0) {
      const placeholders = requestedIds.map(() => '?').join(', ');
      whereClauses.push(`s.id IN (${placeholders})`);
      bindParams.push(...requestedIds);
    }
    const queryLimit = requestedIds.length > 0 ? Math.min(requestedIds.length, 100) : 100;
    const itemsRes = await db
      .prepare(
        `SELECT s.id, s.category, s.title, s.author_email, s.author_name, s.is_completed, s.chapter_no, s.price_ens, s.status, COALESCE(s.revision, 1) AS revision, COALESCE(s.cancel_reason, '') AS cancel_reason, CASE WHEN s.audio_base64 IS NOT NULL AND LENGTH(s.audio_base64) > 0 THEN 1 ELSE 0 END AS has_audio, COALESCE(c.cover_image, '') AS cover_image, COALESCE(v.view_count, 0) AS view_count, s.created_at, s.updated_at FROM shop_items s LEFT JOIN shop_item_covers c ON c.item_id = s.id LEFT JOIN shop_item_views v ON v.item_id = s.id WHERE ${whereClauses.join(' AND ')} ORDER BY s.created_at DESC LIMIT ?`,
      )
      .bind(...bindParams, queryLimit)
      .all<ShopItemRow>();

    const userSession = await getVerifiedUserFromRequest(req);
    let purchasedIds: string[] = [];
    let voicePurchasedIds: string[] = [];
    let bannedNotices: Array<{ id: string; title: string; status: string; admin_reason: string; updated_at: string }> = [];

    if (userSession) {
      const pRes = await db
        .prepare(`SELECT item_id FROM shop_purchases WHERE buyer_email = ?`)
        .bind(userSession.email)
        .all<{ item_id: string }>();
      purchasedIds = (pRes.results || []).map((r) => r.item_id);
      try {
        await ensureVoicePurchasesTable(db);
        const vpRes = await db
          .prepare(`SELECT item_id FROM shop_voice_purchases WHERE buyer_email = ?`)
          .bind(userSession.email)
          .all<{ item_id: string }>();
        voicePurchasedIds = (vpRes.results || []).map((r) => r.item_id);
      } catch {
        voicePurchasedIds = [];
      }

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
        voicePurchasedIds,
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

    if (action === 'VIEW') {
      const itemId = String(body.itemId || '').trim();
      if (!itemId) {
        return NextResponse.json({ success: false, error: 'itemId가 필요합니다.' }, { status: 400 });
      }
      await ensureViewCountsTable(db);
      const exists = await db
        .prepare(`SELECT id FROM shop_items WHERE id = ? AND status IN ('APPROVED', 'CANCEL_REQUESTED')`)
        .bind(itemId)
        .first<{ id: string }>();
      if (!exists) {
        return NextResponse.json({ success: false, error: '작품을 찾을 수 없습니다.' }, { status: 404 });
      }
      await db
        .prepare(
          `INSERT INTO shop_item_views (item_id, view_count, updated_at) VALUES (?, 1, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET view_count = view_count + 1, updated_at = datetime('now')`,
        )
        .bind(itemId)
        .run();
      const row = await db
        .prepare(`SELECT view_count FROM shop_item_views WHERE item_id = ?`)
        .bind(itemId)
        .first<{ view_count: number }>();
      return NextResponse.json({ success: true, itemId, viewCount: Number(row?.view_count || 1) });
    }

    if (action === 'ADMIN_VAULT_LIST') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      await ensureVaultInspectTables(db);
      const charRows = await db
        .prepare(
          `SELECT keys.author_email,
                  keys.project_title,
                  COALESCE(v.updated_at, (SELECT MAX(w.updated_at) FROM author_webtoon_ws w WHERE w.author_email = keys.author_email AND w.project_title = keys.project_title), '') AS updated_at,
                  COALESCE(LENGTH(v.characters_json), 0) + COALESCE(LENGTH(v.wardrobe_json), 0) AS meta_bytes,
                  (SELECT COUNT(*) FROM author_character_sheets s WHERE s.author_email = keys.author_email AND s.project_title = keys.project_title) AS sheet_count,
                  (SELECT COALESCE(SUM(LENGTH(s.image_data)), 0) FROM author_character_sheets s WHERE s.author_email = keys.author_email AND s.project_title = keys.project_title) AS sheet_bytes,
                  (SELECT COUNT(*) FROM author_webtoon_ws w WHERE w.author_email = keys.author_email AND w.project_title = keys.project_title) AS chapter_count,
                  (SELECT COALESCE(SUM(LENGTH(w.workspace_json)), 0) FROM author_webtoon_ws w WHERE w.author_email = keys.author_email AND w.project_title = keys.project_title) AS ws_bytes,
                  (SELECT COUNT(*) FROM author_webtoon_cut_imgs c WHERE c.author_email = keys.author_email AND c.project_title = keys.project_title) AS cut_count,
                  (SELECT COALESCE(SUM(LENGTH(c.image_data)), 0) FROM author_webtoon_cut_imgs c WHERE c.author_email = keys.author_email AND c.project_title = keys.project_title) AS cut_bytes
           FROM (
             SELECT author_email, project_title FROM author_character_vault
             UNION
             SELECT author_email, project_title FROM author_character_sheets
             UNION
             SELECT author_email, project_title FROM author_webtoon_ws
             UNION
             SELECT author_email, project_title FROM author_webtoon_cut_imgs
           ) keys
           LEFT JOIN author_character_vault v ON v.author_email = keys.author_email AND v.project_title = keys.project_title
           LIMIT 150`,
        )
        .all<{ author_email: string; project_title: string; updated_at: string; meta_bytes: number; sheet_count: number; sheet_bytes: number; chapter_count: number; ws_bytes: number; cut_count: number; cut_bytes: number }>();
      const vaults = (charRows.results || [])
        .map((r) => ({
          authorEmail: r.author_email,
          projectTitle: r.project_title,
          updatedAt: r.updated_at,
          sheetCount: Number(r.sheet_count || 0),
          chapterCount: Number(r.chapter_count || 0),
          cutCount: Number(r.cut_count || 0),
          totalBytes:
            Number(r.meta_bytes || 0) +
            Number(r.sheet_bytes || 0) +
            Number(r.ws_bytes || 0) +
            Number(r.cut_bytes || 0),
        }))
        .sort((a, b) => b.totalBytes - a.totalBytes);
      return NextResponse.json({ success: true, vaults }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'ADMIN_VAULT_DELETE') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      const authorEmail = String(body.authorEmail || '').trim().toLowerCase();
      const projectTitle = String(body.projectTitle || '').trim();
      if (!authorEmail || !projectTitle) {
        return NextResponse.json({ success: false, error: 'authorEmail과 projectTitle이 필요합니다.' }, { status: 400 });
      }
      await ensureVaultInspectTables(db);
      await db.prepare(`DELETE FROM author_character_sheets WHERE author_email = ? AND project_title = ?`).bind(authorEmail, projectTitle).run();
      await db.prepare(`DELETE FROM author_character_vault WHERE author_email = ? AND project_title = ?`).bind(authorEmail, projectTitle).run();
      await db.prepare(`DELETE FROM author_webtoon_cut_imgs WHERE author_email = ? AND project_title = ?`).bind(authorEmail, projectTitle).run();
      await db.prepare(`DELETE FROM author_webtoon_ws WHERE author_email = ? AND project_title = ?`).bind(authorEmail, projectTitle).run();
      return NextResponse.json({ success: true, authorEmail, projectTitle });
    }

    if (action === 'ADMIN_STORAGE_STATS') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      await ensureAudioChunksTable(db);
      await ensureWebtoonCutsTable(db);
      await ensureCoverTables(db);
      await ensureVaultInspectTables(db);

      const itemStats = await db
        .prepare(
          `SELECT COUNT(*) AS total_count,
                  SUM(CASE WHEN status IN ('HIDDEN', 'BANNED') THEN 1 ELSE 0 END) AS hidden_count,
                  SUM(CASE WHEN category = 'novelVoice' AND status != 'APPROVED' AND COALESCE(revision_status, 'NONE') != 'PENDING' THEN 1 ELSE 0 END) AS orphan_voice_count,
                  SUM(CASE WHEN archive_snapshot IS NOT NULL AND COALESCE(revision_status, 'NONE') IN ('REJECTED', 'APPROVED', 'NONE') THEN 1 ELSE 0 END) AS stale_snapshot_count,
                  COALESCE(SUM(CASE WHEN audio_base64 IS NOT NULL AND audio_base64 != 'CHUNKED' THEN LENGTH(audio_base64) ELSE 0 END), 0) AS inline_audio_bytes,
                  COALESCE(SUM(LENGTH(archive_snapshot)), 0) AS snapshot_bytes
           FROM shop_items`,
        )
        .first<{
          total_count: number;
          hidden_count: number;
          orphan_voice_count: number;
          stale_snapshot_count: number;
          inline_audio_bytes: number;
          snapshot_bytes: number;
        }>();

      const audioStats = await db
        .prepare(
          `SELECT COUNT(*) AS total_rows,
                  COALESCE(SUM(LENGTH(data)), 0) AS total_bytes,
                  SUM(CASE WHEN item_id NOT IN (SELECT id FROM shop_items WHERE audio_base64 = 'CHUNKED') THEN 1 ELSE 0 END) AS orphan_rows,
                  COALESCE(SUM(CASE WHEN item_id NOT IN (SELECT id FROM shop_items WHERE audio_base64 = 'CHUNKED') THEN LENGTH(data) ELSE 0 END), 0) AS orphan_bytes
           FROM shop_audio_chunks`,
        )
        .first<{ total_rows: number; total_bytes: number; orphan_rows: number; orphan_bytes: number }>();

      const webtoonStats = await db
        .prepare(
          `SELECT COUNT(*) AS total_rows,
                  COALESCE(SUM(LENGTH(image_data)), 0) AS total_bytes,
                  SUM(CASE WHEN item_id NOT IN (SELECT id FROM shop_items) THEN 1 ELSE 0 END) AS orphan_rows,
                  COALESCE(SUM(CASE WHEN item_id NOT IN (SELECT id FROM shop_items) THEN LENGTH(image_data) ELSE 0 END), 0) AS orphan_bytes
           FROM shop_webtoon_cuts`,
        )
        .first<{ total_rows: number; total_bytes: number; orphan_rows: number; orphan_bytes: number }>();

      const coverStats = await db
        .prepare(
          `SELECT COUNT(*) AS total_rows,
                  COALESCE(SUM(LENGTH(cover_image)), 0) AS total_bytes,
                  SUM(CASE WHEN item_id NOT IN (SELECT id FROM shop_items) THEN 1 ELSE 0 END) AS orphan_rows,
                  COALESCE(SUM(CASE WHEN item_id NOT IN (SELECT id FROM shop_items) THEN LENGTH(cover_image) ELSE 0 END), 0) AS orphan_bytes
           FROM shop_item_covers`,
        )
        .first<{ total_rows: number; total_bytes: number; orphan_rows: number; orphan_bytes: number }>();

      const candStats = await db
        .prepare(
          `SELECT COUNT(*) AS total_rows,
                  COALESCE(SUM(LENGTH(image_data)), 0) AS total_bytes,
                  SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM shop_items s WHERE s.author_email = shop_cover_candidates.author_email AND s.chapter_no = shop_cover_candidates.chapter_no AND (s.title = shop_cover_candidates.project_title OR s.title = shop_cover_candidates.project_title || ' (제' || shop_cover_candidates.chapter_no || '장)')) THEN 1 ELSE 0 END) AS orphan_rows,
                  COALESCE(SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM shop_items s WHERE s.author_email = shop_cover_candidates.author_email AND s.chapter_no = shop_cover_candidates.chapter_no AND (s.title = shop_cover_candidates.project_title OR s.title = shop_cover_candidates.project_title || ' (제' || shop_cover_candidates.chapter_no || '장)')) THEN LENGTH(image_data) ELSE 0 END), 0) AS orphan_bytes
           FROM shop_cover_candidates`,
        )
        .first<{ total_rows: number; total_bytes: number; orphan_rows: number; orphan_bytes: number }>();

      const vaultCharStats = await db
        .prepare(
          `SELECT COUNT(*) AS vault_count, COALESCE(SUM(LENGTH(characters_json) + LENGTH(wardrobe_json)), 0) AS meta_bytes FROM author_character_vault`,
        )
        .first<{ vault_count: number; meta_bytes: number }>();
      const vaultSheetStats = await db
        .prepare(
          `SELECT COUNT(*) AS total_rows, COALESCE(SUM(LENGTH(image_data)), 0) AS total_bytes, SUM(CASE WHEN (author_email || '::' || project_title) NOT IN (SELECT author_email || '::' || project_title FROM author_character_vault) THEN 1 ELSE 0 END) AS orphan_rows FROM author_character_sheets`,
        )
        .first<{ total_rows: number; total_bytes: number; orphan_rows: number }>();
      const vaultWsStats = await db
        .prepare(
          `SELECT COUNT(*) AS ws_count, COALESCE(SUM(LENGTH(workspace_json)), 0) AS ws_bytes FROM author_webtoon_ws`,
        )
        .first<{ ws_count: number; ws_bytes: number }>();
      const vaultCutStats = await db
        .prepare(
          `SELECT COUNT(*) AS total_rows, COALESCE(SUM(LENGTH(image_data)), 0) AS total_bytes FROM author_webtoon_cut_imgs`,
        )
        .first<{ total_rows: number; total_bytes: number }>();

      return NextResponse.json(
        {
          success: true,
          stats: {
            totalItems: Number(itemStats?.total_count || 0),
            hiddenItems: Number(itemStats?.hidden_count || 0),
            orphanVoiceItems: Number(itemStats?.orphan_voice_count || 0),
            staleSnapshots: Number(itemStats?.stale_snapshot_count || 0),
            inlineAudioBytes: Number(itemStats?.inline_audio_bytes || 0),
            snapshotBytes: Number(itemStats?.snapshot_bytes || 0),
            audioChunks: {
              totalRows: Number(audioStats?.total_rows || 0),
              totalBytes: Number(audioStats?.total_bytes || 0),
              orphanRows: Number(audioStats?.orphan_rows || 0),
              orphanBytes: Number(audioStats?.orphan_bytes || 0),
            },
            webtoonCuts: {
              totalRows: Number(webtoonStats?.total_rows || 0),
              totalBytes: Number(webtoonStats?.total_bytes || 0),
              orphanRows: Number(webtoonStats?.orphan_rows || 0),
              orphanBytes: Number(webtoonStats?.orphan_bytes || 0),
            },
            covers: {
              totalRows: Number(coverStats?.total_rows || 0),
              totalBytes: Number(coverStats?.total_bytes || 0),
              orphanRows: Number(coverStats?.orphan_rows || 0),
              orphanBytes: Number(coverStats?.orphan_bytes || 0),
            },
            coverCandidates: {
              totalRows: Number(candStats?.total_rows || 0),
              totalBytes: Number(candStats?.total_bytes || 0),
              orphanRows: Number(candStats?.orphan_rows || 0),
              orphanBytes: Number(candStats?.orphan_bytes || 0),
            },
            vault: {
              vaultCount: Number(vaultCharStats?.vault_count || 0),
              sheetRows: Number(vaultSheetStats?.total_rows || 0),
              orphanSheets: Number(vaultSheetStats?.orphan_rows || 0),
              wsCount: Number(vaultWsStats?.ws_count || 0),
              cutRows: Number(vaultCutStats?.total_rows || 0),
              totalBytes:
                Number(vaultCharStats?.meta_bytes || 0) +
                Number(vaultSheetStats?.total_bytes || 0) +
                Number(vaultWsStats?.ws_bytes || 0) +
                Number(vaultCutStats?.total_bytes || 0),
            },
          },
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'ADMIN_PURGE_ORPHAN_ALL') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      await ensureAudioChunksTable(db);
      await ensureWebtoonCutsTable(db);
      await ensureCoverTables(db);

      const dAudio = await db
        .prepare(`DELETE FROM shop_audio_chunks WHERE item_id NOT IN (SELECT id FROM shop_items WHERE audio_base64 = 'CHUNKED')`)
        .run();
      const dWebtoon = await db
        .prepare(`DELETE FROM shop_webtoon_cuts WHERE item_id NOT IN (SELECT id FROM shop_items)`)
        .run();
      const dCovers = await db
        .prepare(`DELETE FROM shop_item_covers WHERE item_id NOT IN (SELECT id FROM shop_items)`)
        .run();
      const dVoice = await db
        .prepare(
          `DELETE FROM shop_items WHERE category = 'novelVoice' AND status != 'APPROVED' AND COALESCE(revision_status, 'NONE') != 'PENDING'`,
        )
        .run();
      const dSnap = await db
        .prepare(
          `UPDATE shop_items SET archive_snapshot = NULL, updated_at = datetime('now') WHERE archive_snapshot IS NOT NULL AND COALESCE(revision_status, 'NONE') IN ('REJECTED', 'APPROVED', 'NONE')`,
        )
        .run();
      let deletedCandRows = 0;
      if (body.purgeUnusedCoverCandidates === true) {
        const dCand = await db
          .prepare(
            `DELETE FROM shop_cover_candidates WHERE NOT EXISTS (SELECT 1 FROM shop_items s WHERE s.author_email = shop_cover_candidates.author_email AND s.chapter_no = shop_cover_candidates.chapter_no AND (s.title = shop_cover_candidates.project_title OR s.title = shop_cover_candidates.project_title || ' (제' || shop_cover_candidates.chapter_no || '장)'))`,
          )
          .run();
        deletedCandRows = Number(dCand?.meta?.changes || 0);
      }
      await ensureVaultInspectTables(db);
      const dVaultSheets = await db
        .prepare(
          `DELETE FROM author_character_sheets WHERE (author_email || '::' || project_title) NOT IN (SELECT author_email || '::' || project_title FROM author_character_vault)`,
        )
        .run();
      const dEmptyVault = await db
        .prepare(`DELETE FROM author_character_vault WHERE characters_json = '[]' AND wardrobe_json = '{}'`)
        .run();
      const deletedVaultOrphans = Number(dVaultSheets?.meta?.changes || 0) + Number(dEmptyVault?.meta?.changes || 0);
      return NextResponse.json({
        success: true,
        deletedAudioChunks: Number(dAudio?.meta?.changes || 0),
        deletedWebtoonCuts: Number(dWebtoon?.meta?.changes || 0),
        deletedCovers: Number(dCovers?.meta?.changes || 0),
        deletedOrphanVoices: Number(dVoice?.meta?.changes || 0),
        clearedSnapshots: Number(dSnap?.meta?.changes || 0),
        deletedCandRows,
        deletedVaultOrphans,
      });
    }

    if (action === 'ADMIN_PURGE_HIDDEN_ALL') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      await ensureAudioChunksTable(db);
      await ensureWebtoonCutsTable(db);
      await ensureCoverTables(db);
      const hiddenRows = await db
        .prepare(`SELECT id FROM shop_items WHERE status IN ('HIDDEN', 'BANNED')`)
        .all<{ id: string }>();
      let deletedCount = 0;
      for (const r of hiddenRows.results || []) {
        await db.prepare(`DELETE FROM shop_items WHERE id = ?`).bind(r.id).run();
        await deleteShopAudioChunks(db, r.id);
        await deleteShopWebtoonCuts(db, r.id);
        try {
          await db.prepare(`DELETE FROM shop_item_covers WHERE item_id = ?`).bind(r.id).run();
        } catch {
          // ignore
        }
        deletedCount += 1;
      }
      return NextResponse.json({ success: true, deletedCount });
    }

    if (action === 'ADMIN_ACK_LOG') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      const targetItemId = String(body.itemId || '').trim();
      if (!targetItemId) {
        return NextResponse.json({ success: false, error: 'itemId가 필요합니다.' }, { status: 400 });
      }
      await db
        .prepare(`UPDATE shop_items SET revision_status = 'ACKED', updated_at = datetime('now') WHERE id = ?`)
        .bind(targetItemId)
        .run();
      return NextResponse.json({ success: true, itemId: targetItemId, revisionStatus: 'ACKED' });
    }

    if (action === 'ADMIN_PURGE_ORPHAN_VOICE') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      const delVoice = await db
        .prepare(
          `DELETE FROM shop_items
           WHERE category = 'novelVoice'
             AND status != 'APPROVED'
             AND COALESCE(revision_status, 'NONE') != 'PENDING'`,
        )
        .run();
      const clearedSnapshot = await db
        .prepare(
          `UPDATE shop_items
           SET archive_snapshot = NULL,
               updated_at = datetime('now')
           WHERE archive_snapshot IS NOT NULL
             AND COALESCE(revision_status, 'NONE') IN ('REJECTED', 'APPROVED', 'NONE')`,
        )
        .run();
      return NextResponse.json({
        success: true,
        deletedVoiceCount: Number(delVoice?.meta?.changes || 0),
        clearedSnapshotCount: Number(clearedSnapshot?.meta?.changes || 0),
      });
    }

    if (action === 'ADMIN_PURGE_HIDDEN') {
      const isChairmanAuthorized = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (!isChairmanAuthorized) {
        return NextResponse.json({ success: false, error: '관리자 인증이 필요합니다.' }, { status: 401 });
      }
      const rawIds = Array.isArray(body.itemIds) ? body.itemIds : body.itemId ? [body.itemId] : [];
      const itemIds = rawIds.map((v) => String(v || '').trim()).filter(Boolean);
      if (itemIds.length === 0) {
        return NextResponse.json({ success: false, error: '완전 삭제할 임시창고 항목이 없습니다.' }, { status: 400 });
      }
      let deletedCount = 0;
      for (const id of itemIds) {
        const res = await db
          .prepare(`DELETE FROM shop_items WHERE id = ? AND status IN ('HIDDEN', 'BANNED')`)
          .bind(id)
          .run();
        if (Number(res?.meta?.changes || 0) > 0) {
          await deleteShopAudioChunks(db, id);
          await deleteShopWebtoonCuts(db, id);
          try {
            await db.prepare(`DELETE FROM shop_item_covers WHERE item_id = ?`).bind(id).run();
          } catch {
            // ignore
          }
        }
        deletedCount += Number(res?.meta?.changes || 0);
      }
      return NextResponse.json({ success: true, deletedCount, status: 'PURGED' });
    }

    if (
      action === 'ADMIN_APPROVE' ||
      action === 'ADMIN_REJECT' ||
      action === 'ADMIN_CANCEL_APPROVE' ||
      action === 'ADMIN_CANCEL_REJECT' ||
      action === 'ADMIN_BAN' ||
      action === 'ADMIN_DELETE' ||
      action === 'ADMIN_SET_STATUS' ||
      action === 'ADMIN_CLEAR_AUDIO' ||
      action === 'ADMIN_APPROVE_REVISION' ||
      action === 'ADMIN_REJECT_REVISION'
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
        await deleteShopAudioChunks(db, targetItemId);
        await deleteShopWebtoonCuts(db, targetItemId);
        return NextResponse.json({ success: true, itemId: targetItemId, status: 'DELETED' });
      }

      if (action === 'ADMIN_SET_STATUS') {
        const rawIds = Array.isArray(body.itemIds) ? body.itemIds : targetItemId ? [targetItemId] : [];
        const itemIds = rawIds.map((v) => String(v || '').trim()).filter(Boolean);
        const nextStatus = String(body.nextStatus || '').trim().toUpperCase();
        if (itemIds.length === 0 || !['APPROVED', 'HIDDEN', 'BANNED'].includes(nextStatus)) {
          return NextResponse.json({ success: false, error: '대상 상품과 상태 값이 올바르지 않습니다.' }, { status: 400 });
        }
        let updatedCount = 0;
        for (const id of itemIds) {
          const res = await db
            .prepare(`UPDATE shop_items SET status = ?, updated_at = datetime('now') WHERE id = ?`)
            .bind(nextStatus, id)
            .run();
          updatedCount += Number(res?.meta?.changes || 0);
        }
        return NextResponse.json({ success: true, itemIds, updatedCount, status: nextStatus });
      }

      if (action === 'ADMIN_CLEAR_AUDIO') {
        const rawIds = Array.isArray(body.itemIds) ? body.itemIds : targetItemId ? [targetItemId] : [];
        const itemIds = rawIds.map((v) => String(v || '').trim()).filter(Boolean);
        if (itemIds.length === 0) {
          return NextResponse.json({ success: false, error: '음성을 비울 대상을 선택해 주세요.' }, { status: 400 });
        }
        let clearedCount = 0;
        for (const id of itemIds) {
          const row = await db
            .prepare(`SELECT id, archive_snapshot FROM shop_items WHERE id = ?`)
            .bind(id)
            .first<{ id: string; archive_snapshot: string | null }>();
          if (!row) continue;
          let cleanedSnapshot: string | null = null;
          if (row.archive_snapshot) {
            try {
              const parsed = JSON.parse(row.archive_snapshot) as Record<string, unknown>;
              parsed.audio_base64 = null;
              cleanedSnapshot = JSON.stringify(parsed);
            } catch {
              cleanedSnapshot = null;
            }
          }
          const res = await db
            .prepare(
              `UPDATE shop_items
               SET audio_base64 = NULL,
                   archive_snapshot = ?,
                   updated_at = datetime('now')
               WHERE id = ?`,
            )
            .bind(cleanedSnapshot, id)
            .run();
          await deleteShopAudioChunks(db, id);
          clearedCount += Number(res?.meta?.changes || 0);
        }
        return NextResponse.json({ success: true, itemIds, clearedCount, audioCleared: true });
      }

      if (action === 'ADMIN_APPROVE_REVISION') {
        const row = await db
          .prepare(`SELECT id, title, content_text, audio_base64, archive_snapshot, COALESCE(revision, 1) AS revision FROM shop_items WHERE id = ?`)
          .bind(targetItemId)
          .first<{ id: string; title: string; content_text: string | null; audio_base64: string | null; archive_snapshot: string | null; revision: number }>();
        if (!row) {
          return NextResponse.json({ success: false, error: '해당 작품을 찾을 수 없습니다.' }, { status: 404 });
        }
        let snapContent: string | null = null;
        let snapAudio: string | null = null;
        let sourceVoiceItemId: string | null = null;
        if (row.archive_snapshot) {
          try {
            const parsed = JSON.parse(row.archive_snapshot) as { content_text?: string | null; audio_base64?: string | null; sourceVoiceItemId?: string | null };
            snapContent = typeof parsed.content_text === 'string' ? parsed.content_text : null;
            snapAudio = typeof parsed.audio_base64 === 'string' ? parsed.audio_base64 : null;
            sourceVoiceItemId = typeof parsed.sourceVoiceItemId === 'string' && parsed.sourceVoiceItemId.trim() ? parsed.sourceVoiceItemId.trim() : null;
          } catch {
            // ignore invalid snapshot json
          }
        }
        const nextContent = typeof body.contentText === 'string' && body.contentText.trim() ? body.contentText.trim() : snapContent ?? row.content_text;
        const nextAudio = typeof body.audioBase64 === 'string' && body.audioBase64.trim() ? body.audioBase64.trim() : snapAudio ?? row.audio_base64;
        const nextRev = Number(row.revision || 1) + 1;
        await db
          .prepare(
            `UPDATE shop_items
             SET revision = ?,
                 content_text = ?,
                 audio_base64 = ?,
                 archive_snapshot = NULL,
                 status = 'APPROVED',
                 revision_status = 'APPROVED',
                 pending_ens = 0,
                 updated_at = datetime('now')
             WHERE id = ?`,
          )
          .bind(nextRev, nextContent, nextAudio, targetItemId)
          .run();
        if (sourceVoiceItemId && sourceVoiceItemId !== targetItemId && body.cleanupSourceVoice !== false) {
          await db
            .prepare(`DELETE FROM shop_items WHERE id = ? AND category = 'novelVoice'`)
            .bind(sourceVoiceItemId)
            .run();
        }
        return NextResponse.json({ success: true, itemId: targetItemId, revision: nextRev, status: 'APPROVED' });
      }

      if (action === 'ADMIN_REJECT_REVISION') {
        const adminReason = String(body.adminReason || body.reason || '교체 요청이 반려되었습니다.').trim().slice(0, 200);
        const row = await db
          .prepare(`SELECT id, title, author_email, author_name, COALESCE(pending_ens, 0) AS pending_ens, COALESCE(refunded_at, '') AS refunded_at FROM shop_items WHERE id = ?`)
          .bind(targetItemId)
          .first<{ id: string; title: string; author_email: string; author_name: string; pending_ens: number; refunded_at: string }>();
        if (!row) {
          return NextResponse.json({ success: false, error: '해당 작품을 찾을 수 없습니다.' }, { status: 404 });
        }
        const refundAmount = Math.max(0, Math.trunc(Number(row.pending_ens || 0)));
        let refundedEns = 0;
        if (row.author_email && refundAmount > 0 && !row.refunded_at) {
          const authorUser = await ensureEnsUser(db, row.author_email, row.author_name);
          await db
            .prepare(`UPDATE ens_users SET balance_ens = balance_ens + ?, updated_at = datetime('now') WHERE email = ?`)
            .bind(refundAmount, row.author_email)
            .run();
          const afterUser = await ensureEnsUser(db, row.author_email, row.author_name);
          await db
            .prepare(`INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, 'ADMIN')`)
            .bind(row.author_email, refundAmount, afterUser.balance_ens, `[교체 반려 환원] 《${row.title}》 — 사유: ${adminReason}`)
            .run();
          refundedEns = refundAmount;
          void authorUser;
        }
        await db
          .prepare(
            `UPDATE shop_items
             SET admin_reason = ?,
                 revision_status = 'REJECTED',
                 pending_ens = 0,
                 refunded_at = CASE WHEN ? > 0 AND COALESCE(refunded_at, '') = '' THEN datetime('now') ELSE refunded_at END,
                 updated_at = datetime('now')
             WHERE id = ?`,
          )
          .bind(adminReason, refundedEns, targetItemId)
          .run();
        return NextResponse.json({ success: true, itemId: targetItemId, refundedEns, status: 'REJECTED' });
      }

      if (action === 'ADMIN_CANCEL_APPROVE') {
        await db
          .prepare(`UPDATE shop_items SET status = 'HIDDEN', cancel_reason = '저자 요청에 의한 판매 중지 승인', updated_at = datetime('now') WHERE id = ?`)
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

    if (action === 'SYNC_COVERS') {
      const rawTitle = normalizeBaseProjectTitle(String(body.projectTitle || body.title || ''));
      const chapterNo = Math.max(1, Math.trunc(Number(body.chapterNo ?? 1)) || 1);
      const rawCovers = Array.isArray(body.covers) ? body.covers : [];
      const cleanCovers = rawCovers
        .map((c) => String(c || '').trim())
        .filter((c) => (c.startsWith('data:image/') || c.startsWith('https://')) && c.length <= 300_000)
        .slice(0, 15);
      if (!rawTitle || cleanCovers.length === 0) {
        return NextResponse.json(
          { success: false, error: '저장할 표지 이미지 후보(1장 이상)와 작품 제목이 필요합니다.' },
          { status: 400 },
        );
      }
      await ensureCoverTables(db);
      await db
        .prepare(`DELETE FROM shop_cover_candidates WHERE author_email = ? AND project_title = ? AND chapter_no = ?`)
        .bind(userSession.email, rawTitle, chapterNo)
        .run();
      for (let i = 0; i < cleanCovers.length; i += 1) {
        await db
          .prepare(
            `INSERT INTO shop_cover_candidates (author_email, project_title, chapter_no, slot_idx, image_data) VALUES (?, ?, ?, ?, ?)`,
          )
          .bind(userSession.email, rawTitle, chapterNo, i, cleanCovers[i])
          .run();
      }
      const matchedItems = await db
        .prepare(
          `SELECT id, title FROM shop_items WHERE author_email = ? AND category IN ('novel', 'webtoon') AND chapter_no = ? AND (title = ? OR title = ?)`,
        )
        .bind(userSession.email, chapterNo, rawTitle, `${rawTitle} (제${chapterNo}장)`)
        .all<{ id: string; title: string }>();
      let assignedCount = 0;
      for (const m of matchedItems.results || []) {
        const existingCover = await db
          .prepare(`SELECT item_id FROM shop_item_covers WHERE item_id = ?`)
          .bind(m.id)
          .first<{ item_id: string }>();
        if (!existingCover || body.forceRandom === true) {
          const picked = cleanCovers[Math.floor(Math.random() * cleanCovers.length)];
          await db
            .prepare(
              `INSERT INTO shop_item_covers (item_id, cover_image, project_title, chapter_no, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET cover_image = excluded.cover_image, project_title = excluded.project_title, chapter_no = excluded.chapter_no, updated_at = datetime('now')`,
            )
            .bind(m.id, picked, rawTitle, chapterNo)
            .run();
          assignedCount += 1;
        }
      }
      return NextResponse.json({
        success: true,
        savedCount: cleanCovers.length,
        assignedCount,
        message: `✓ ${cleanCovers.length}컷 표지 후보 반영 완료 (판넬 ${assignedCount}개 랜덤 표지 적용 · 0엔스)`,
      });
    }

    if (action === 'GET_COVER_CANDIDATES') {
      const itemId = String(body.itemId || '').trim();
      if (!itemId) {
        return NextResponse.json({ success: false, error: 'itemId가 필요합니다.' }, { status: 400 });
      }
      const item = await db
        .prepare(`SELECT id, title, author_email, chapter_no FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; title: string; author_email: string; chapter_no: number }>();
      if (!item) {
        return NextResponse.json({ success: false, error: '상품을 찾을 수 없습니다.' }, { status: 404 });
      }
      const isChairmanUser = await verifyChairmanRequest(req);
      if (item.author_email !== userSession.email && !isChairmanUser) {
        return NextResponse.json({ success: false, error: '저자 본인만 표지를 변경할 수 있습니다.' }, { status: 403 });
      }
      await ensureCoverTables(db);
      const baseTitle = normalizeBaseProjectTitle(item.title);
      const candRes = await db
        .prepare(
          `SELECT slot_idx, image_data FROM shop_cover_candidates WHERE author_email = ? AND chapter_no = ? AND (project_title = ? OR project_title = ?) ORDER BY slot_idx ASC LIMIT 15`,
        )
        .bind(item.author_email, item.chapter_no, baseTitle, item.title)
        .all<{ slot_idx: number; image_data: string }>();
      const curCover = await db
        .prepare(`SELECT cover_image FROM shop_item_covers WHERE item_id = ?`)
        .bind(item.id)
        .first<{ cover_image: string }>();
      return NextResponse.json({
        success: true,
        itemId: item.id,
        currentCover: curCover?.cover_image || '',
        candidates: (candRes.results || []).map((r) => ({
          slotIdx: r.slot_idx,
          imageData: r.image_data,
        })),
      });
    }

    if (action === 'SET_COVER') {
      const itemId = String(body.itemId || '').trim();
      const coverImage = String(body.coverImage || '').trim();
      if (!itemId || !coverImage) {
        return NextResponse.json({ success: false, error: 'itemId와 선택할 표지 이미지가 필요합니다.' }, { status: 400 });
      }
      if ((!coverImage.startsWith('data:image/') && !coverImage.startsWith('https://')) || coverImage.length > 350_000) {
        return NextResponse.json({ success: false, error: '유효하지 않거나 용량이 큰 표지 이미지입니다.' }, { status: 400 });
      }
      const item = await db
        .prepare(`SELECT id, title, author_email, chapter_no FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; title: string; author_email: string; chapter_no: number }>();
      if (!item) {
        return NextResponse.json({ success: false, error: '상품을 찾을 수 없습니다.' }, { status: 404 });
      }
      const isChairmanUser = await verifyChairmanRequest(req);
      if (item.author_email !== userSession.email && !isChairmanUser) {
        return NextResponse.json({ success: false, error: '저자 본인만 표지를 변경할 수 있습니다.' }, { status: 403 });
      }
      await ensureCoverTables(db);
      const baseTitle = normalizeBaseProjectTitle(item.title);
      await db
        .prepare(
          `INSERT INTO shop_item_covers (item_id, cover_image, project_title, chapter_no, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET cover_image = excluded.cover_image, project_title = excluded.project_title, chapter_no = excluded.chapter_no, updated_at = datetime('now')`,
        )
        .bind(itemId, coverImage, baseTitle, item.chapter_no)
        .run();
      return NextResponse.json({
        success: true,
        itemId,
        coverImage,
        message: '✓ 표지 이미지가 변경되었습니다 (0엔스).',
      });
    }

    if (action === 'AUTHOR_RESTORE_WEBTOON') {
      const itemId = String(body.itemId || '').trim();
      if (!itemId) {
        return NextResponse.json({ success: false, error: 'itemId가 필요합니다.' }, { status: 400 });
      }
      const item = await db
        .prepare(`SELECT id, category, title, author_email, chapter_no, content_text FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; category: string; title: string; author_email: string; chapter_no: number; content_text: string | null }>();
      if (!item || item.category !== 'webtoon') {
        return NextResponse.json({ success: false, error: '해당 웹툰 상품을 찾을 수 없습니다.' }, { status: 404 });
      }
      const isChairmanUser = await verifyChairmanRequest(req, String(body.passcode || ''));
      if (item.author_email !== userSession.email && !isChairmanUser) {
        const maskedAuthor = item.author_email.replace(/^(.{2}).*(@.*)$/, '$1***$2');
        return NextResponse.json(
          {
            success: false,
            error: `이 웹툰은 다른 계정(${maskedAuthor})으로 출판되었습니다. 출판하신 계정으로 로그인하거나 협회장 집무실 인증 상태에서 역가져오기를 실행해 주세요.`,
          },
          { status: 403 },
        );
      }
      const cutsJson = await loadShopWebtoonCutsJson(db, item.id, item.content_text);
      let cuts: Array<{ imageUrl: string; caption?: string }> = [];
      if (cutsJson) {
        try {
          const parsed = JSON.parse(cutsJson) as { cuts?: Array<{ imageUrl: string; caption?: string }> } | Array<{ imageUrl: string; caption?: string }>;
          cuts = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cuts) ? parsed.cuts : [];
        } catch {
          cuts = [];
        }
      }
      return NextResponse.json(
        {
          success: true,
          itemId: item.id,
          title: item.title,
          chapterNo: item.chapter_no,
          cuts,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'GET_PROJECT_WEBTOON_COVERS') {
      const rawTitle = normalizeBaseProjectTitle(String(body.projectTitle || body.title || ''));
      if (!rawTitle) {
        return NextResponse.json({ success: true, items: [] });
      }
      await ensureCoverTables(db);
      await ensureWebtoonCutsTable(db);
      const isChairmanUser = await verifyChairmanRequest(req, String(body.passcode || ''));
      const titleLike = `${rawTitle} (제%장)`;

      const webtoonCutRes = isChairmanUser
        ? await db
            .prepare(
              `SELECT s.chapter_no, c.cut_idx, c.image_data
               FROM shop_items s
               JOIN shop_webtoon_cuts c ON c.item_id = s.id
               WHERE s.category = 'webtoon'
                 AND s.status IN ('APPROVED', 'CANCEL_REQUESTED')
                 AND (s.title = ? OR s.title LIKE ?)
               ORDER BY s.chapter_no ASC, c.cut_idx ASC
               LIMIT 90`,
            )
            .bind(rawTitle, titleLike)
            .all<{ chapter_no: number; cut_idx: number; image_data: string }>()
        : await db
            .prepare(
              `SELECT s.chapter_no, c.cut_idx, c.image_data
               FROM shop_items s
               JOIN shop_webtoon_cuts c ON c.item_id = s.id
               WHERE s.category = 'webtoon'
                 AND s.author_email = ?
                 AND s.status IN ('APPROVED', 'CANCEL_REQUESTED')
                 AND (s.title = ? OR s.title LIKE ?)
               ORDER BY s.chapter_no ASC, c.cut_idx ASC
               LIMIT 90`,
            )
            .bind(userSession.email, rawTitle, titleLike)
            .all<{ chapter_no: number; cut_idx: number; image_data: string }>();

      const items: Array<{ chapterNo: number; label: string; src: string }> = [];
      const seen = new Set<string>();
      for (const r of webtoonCutRes.results || []) {
        const src = String(r.image_data || '').trim();
        if (!src || seen.has(src)) continue;
        seen.add(src);
        items.push({
          chapterNo: Number(r.chapter_no || 1),
          label: `제${Number(r.chapter_no || 1)}장 #${Number(r.cut_idx || 0) + 1}`,
          src,
        });
      }

      const candRes = isChairmanUser
        ? await db
            .prepare(
              `SELECT chapter_no, slot_idx, image_data
               FROM shop_cover_candidates
               WHERE project_title = ? OR project_title LIKE ?
               ORDER BY chapter_no ASC, slot_idx ASC
               LIMIT 90`,
            )
            .bind(rawTitle, titleLike)
            .all<{ chapter_no: number; slot_idx: number; image_data: string }>()
        : await db
            .prepare(
              `SELECT chapter_no, slot_idx, image_data
               FROM shop_cover_candidates
               WHERE author_email = ? AND (project_title = ? OR project_title LIKE ?)
               ORDER BY chapter_no ASC, slot_idx ASC
               LIMIT 90`,
            )
            .bind(userSession.email, rawTitle, titleLike)
            .all<{ chapter_no: number; slot_idx: number; image_data: string }>();

      for (const r of candRes.results || []) {
        const src = String(r.image_data || '').trim();
        if (!src || seen.has(src)) continue;
        seen.add(src);
        items.push({
          chapterNo: Number(r.chapter_no || 1),
          label: `제${Number(r.chapter_no || 1)}장 표지#${Number(r.slot_idx || 0) + 1}`,
          src,
        });
      }

      return NextResponse.json(
        { success: true, items },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'CHECK_DUPLICATE') {
      const rawCat = String(body.category || '').trim();
      const category = rawCat === 'novelVoice' || rawCat === 'webtoon' || rawCat === 'shortform' ? rawCat : 'novel';
      const title = String(body.title || '').trim().slice(0, 80);
      const chapterNo = Math.max(1, Math.trunc(Number(body.chapterNo ?? 1)) || 1);
      if (!title) {
        return NextResponse.json({ success: true, exists: false, existingItem: null });
      }
      const dup = await db
        .prepare(
          `SELECT id, title, chapter_no, is_completed, price_ens, COALESCE(revision, 1) AS revision, CASE WHEN audio_base64 IS NOT NULL AND LENGTH(audio_base64) > 0 THEN 1 ELSE 0 END AS has_audio FROM shop_items WHERE author_email = ? AND category = ? AND title = ? AND chapter_no = ? AND status IN ('APPROVED', 'CANCEL_REQUESTED') ORDER BY updated_at DESC LIMIT 1`,
        )
        .bind(userSession.email, category, title, chapterNo)
        .first<{ id: string; title: string; chapter_no: number; is_completed: number; price_ens: number; revision: number; has_audio: number }>();
      return NextResponse.json({
        success: true,
        exists: Boolean(dup),
        existingItem: dup
          ? {
              id: dup.id,
              title: dup.title,
              chapterNo: dup.chapter_no,
              isCompleted: dup.is_completed,
              priceEns: dup.price_ens,
              revision: dup.revision,
              hasAudio: Boolean(dup.has_audio),
            }
          : null,
      });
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
      const rawAudioInput = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const rawCoverImage = typeof body.coverImage === 'string' ? body.coverImage.trim() : '';
      const customCoverImage =
        (rawCoverImage.startsWith('data:image/') || rawCoverImage.startsWith('https://')) &&
        rawCoverImage.length <= 350_000
          ? rawCoverImage
          : '';
      const audioBase64 = rawAudioInput.replace(/^data:audio\/[^;]+;base64,/i, '');
      const publishMode = String(body.publishMode || '').trim().toUpperCase();
      const targetItemId = String(body.targetItemId || '').trim();
      const webtoonCuts = category === 'webtoon' ? sanitizeWebtoonCuts(body.webtoonCuts) : [];
      const driveFileId =
        category === 'shortform'
          ? extractCleanDriveFileId(String(body.driveFileId || body.driveUrl || ''))
          : '';

      if (!title) {
        return NextResponse.json({ success: false, error: '작품 제목이 필요합니다.' }, { status: 400 });
      }
      if (category === 'shortform' && !driveFileId) {
        return NextResponse.json(
          {
            success: false,
            error: '숏폼 드라마 출판을 위해 구글 드라이브 업로드 또는 링크 연결 테스트를 먼저 완료해 주세요.',
          },
          { status: 400 },
        );
      }
      if (audioBase64.length > MAX_TOTAL_AUDIO_B64) {
        return NextResponse.json(
          { success: false, error: '보이스북 음성 용량이 최대 허용치(약 8MB)를 초과했습니다.' },
          { status: 400 },
        );
      }

      let priceEns: number = (ENS_SHOP_PRICES as Record<string, number>)[category] || 100;
      if (isCompleted === 1 && category !== 'shortform') {
        const customPrice = Math.trunc(Number(body.customPriceEns || 0));
        if (!Number.isFinite(customPrice) || customPrice < 200 || customPrice % 100 !== 0) {
          return NextResponse.json(
            { success: false, error: '완결본 가격은 200엔스 이상, 100엔스 단위(짝수 정산)로 입력해 주세요.' },
            { status: 400 },
          );
        }
        priceEns = customPrice;
      }

      await ensureEnsUser(db, userSession.email, userSession.nickname);

      if (publishMode === 'REPLACE' && targetItemId) {
        const existing = await db
          .prepare(`SELECT id, author_email, content_text, audio_base64, COALESCE(revision, 1) AS revision FROM shop_items WHERE id = ?`)
          .bind(targetItemId)
          .first<{ id: string; author_email: string; content_text: string | null; audio_base64: string | null; revision: number }>();
        if (!existing) {
          return NextResponse.json({ success: false, error: '교체할 기존 출판 상품을 찾을 수 없습니다.' }, { status: 404 });
        }
        if (existing.author_email !== userSession.email) {
          return NextResponse.json({ success: false, error: '작성자 본인만 기존 출판 상품을 교체할 수 있습니다.' }, { status: 403 });
        }
        const nextRev = Number(existing.revision || 1) + 1;
        let nextContent = contentText || existing.content_text;
        if (category === 'webtoon' && webtoonCuts.length > 0) {
          await saveShopWebtoonCuts(db, targetItemId, webtoonCuts);
          nextContent = 'WEBTOON_CUTS';
        }
        const nextAudio = audioBase64
          ? await saveShopAudio(db, targetItemId, audioBase64)
          : existing.audio_base64;

        if (customCoverImage) {
          try {
            await ensureCoverTables(db);
            await db
              .prepare(
                `INSERT INTO shop_item_covers (item_id, cover_image, project_title, chapter_no, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET cover_image = excluded.cover_image, project_title = excluded.project_title, chapter_no = excluded.chapter_no, updated_at = datetime('now')`,
              )
              .bind(targetItemId, customCoverImage, normalizeBaseProjectTitle(title), chapterNo)
              .run();
          } catch {
            // ignore cover save error
          }
        }

        await db
          .prepare(
            `UPDATE shop_items SET title = ?, is_completed = ?, chapter_no = ?, price_ens = ?, content_text = ?, audio_base64 = ?, drive_file_id = COALESCE(NULLIF(?, ''), drive_file_id), revision = ?, status = 'APPROVED', updated_at = datetime('now') WHERE id = ?`,
          )
          .bind(
            title,
            isCompleted,
            chapterNo,
            priceEns,
            nextContent || null,
            nextAudio || null,
            driveFileId,
            nextRev,
            targetItemId,
          )
          .run();
        return NextResponse.json({
          success: true,
          replaced: true,
          itemId: targetItemId,
          revision: nextRev,
          priceEns,
          hasAudio: Boolean(nextAudio),
          status: 'APPROVED',
          message: nextAudio
            ? `기존 상품(v${nextRev})이 소설 본문 + 보이스북(TTS) 일체형으로 교체되었습니다!`
            : `기존 상품(v${nextRev})이 최신 내용으로 교체되었습니다!`,
        });
      }

      if (publishMode !== 'NEW') {
        const dup = await db
          .prepare(
            `SELECT id, title, chapter_no, is_completed, price_ens, COALESCE(revision, 1) AS revision, CASE WHEN audio_base64 IS NOT NULL AND LENGTH(audio_base64) > 0 THEN 1 ELSE 0 END AS has_audio FROM shop_items WHERE author_email = ? AND category = ? AND title = ? AND chapter_no = ? AND status IN ('APPROVED', 'CANCEL_REQUESTED') ORDER BY updated_at DESC LIMIT 1`,
          )
          .bind(userSession.email, category, title, chapterNo)
          .first<{ id: string; title: string; chapter_no: number; is_completed: number; price_ens: number; revision: number; has_audio: number }>();
        if (dup) {
          return NextResponse.json(
            {
              success: false,
              duplicateFound: true,
              existingItem: {
                id: dup.id,
                title: dup.title,
                chapterNo: dup.chapter_no,
                isCompleted: dup.is_completed,
                priceEns: dup.price_ens,
                revision: dup.revision,
                hasAudio: Boolean(dup.has_audio),
              },
              error: '동일한 제목·회차의 상품이 이미 출판상점에 등록되어 있습니다. 기존 상품을 교체할지 새 상품으로 등록할지 선택해 주세요.',
            },
            { status: 409 },
          );
        }
      }

      const itemId = `shop_${category}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const storedAudio = audioBase64 ? await saveShopAudio(db, itemId, audioBase64) : null;
      let storedContent: string | null = contentText || null;
      if (category === 'webtoon' && webtoonCuts.length > 0) {
        await saveShopWebtoonCuts(db, itemId, webtoonCuts);
        storedContent = 'WEBTOON_CUTS';
      }
      try {
        await db
          .prepare(
            `INSERT INTO shop_items (id, category, title, author_email, author_name, is_completed, chapter_no, price_ens, content_text, audio_base64, drive_file_id, status, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', 1)`,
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
            storedContent,
            storedAudio,
            driveFileId || null,
          )
          .run();
      } catch (insErr) {
        await deleteShopAudioChunks(db, itemId);
        await deleteShopWebtoonCuts(db, itemId);
        throw insErr;
      }

      let autoCoverAssigned = false;
      try {
        await ensureCoverTables(db);
        const baseTitle = normalizeBaseProjectTitle(title);
        if (customCoverImage) {
          await db
            .prepare(
              `INSERT INTO shop_item_covers (item_id, cover_image, project_title, chapter_no, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET cover_image = excluded.cover_image, project_title = excluded.project_title, chapter_no = excluded.chapter_no, updated_at = datetime('now')`,
            )
            .bind(itemId, customCoverImage, baseTitle, chapterNo)
            .run();
          autoCoverAssigned = true;
        }
        if (!autoCoverAssigned && category !== 'shortform') {
          const candRes = await db
            .prepare(
              `SELECT image_data FROM shop_cover_candidates WHERE author_email = ? AND chapter_no = ? AND (project_title = ? OR project_title = ?) ORDER BY slot_idx ASC LIMIT 15`,
            )
            .bind(userSession.email, chapterNo, baseTitle, title)
            .all<{ image_data: string }>();
          const pool = (candRes.results || []).map((r) => r.image_data).filter(Boolean);
          if (pool.length > 0) {
            const picked = pool[Math.floor(Math.random() * pool.length)];
            await db
              .prepare(
                `INSERT INTO shop_item_covers (item_id, cover_image, project_title, chapter_no, updated_at) VALUES (?, ?, ?, ?, datetime('now')) ON CONFLICT(item_id) DO UPDATE SET cover_image = excluded.cover_image, updated_at = datetime('now')`,
              )
              .bind(itemId, picked, baseTitle, chapterNo)
              .run();
            autoCoverAssigned = true;
          }
        }
      } catch {
        // ignore auto-cover error
      }

      return NextResponse.json({
        success: true,
        itemId,
        priceEns,
        hasAudio: Boolean(audioBase64),
        autoCoverAssigned,
        status: 'APPROVED',
        message: audioBase64
          ? '소설 본문과 보이스북(TTS)이 일체화되어 출판 상점에 진열되었습니다!'
          : '출판이 완료되었습니다! 출판 상점에 즉시 진열되었습니다.',
      });
    }

    if (action === 'REVISE') {
      const itemId = String(body.itemId || '').trim();
      const nextContent = typeof body.contentText === 'string' ? body.contentText.trim() : '';
      const nextTitle = String(body.title || '').trim().slice(0, 80);
      if (!itemId || !nextContent) {
        return NextResponse.json({ success: false, error: '작품 ID와 수정 본문이 필요합니다.' }, { status: 400 });
      }
      const existing = await db
        .prepare(`SELECT id, author_email, title, COALESCE(revision, 1) AS revision FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; author_email: string; title: string; revision: number }>();
      if (!existing) {
        return NextResponse.json({ success: false, error: '작품을 찾을 수 없습니다.' }, { status: 404 });
      }
      if (existing.author_email !== userSession.email) {
        return NextResponse.json({ success: false, error: '작성자 본인만 개정판을 등록할 수 있습니다.' }, { status: 403 });
      }

      const nextRev = existing.revision + 1;
      await db
        .prepare(
          `UPDATE shop_items SET title = ?, content_text = ?, revision = ?, updated_at = datetime('now') WHERE id = ?`,
        )
        .bind(nextTitle || existing.title, nextContent, nextRev, itemId)
        .run();

      return NextResponse.json({
        success: true,
        itemId,
        revision: nextRev,
        message: `✓ v${nextRev} 개정판이 동일 상품 박스에 반영되었습니다. 기존 구매 독자도 무상 열람 가능합니다.`,
      });
    }

    if (action === 'AUTHOR_DELETE') {
      const itemId = String(body.itemId || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 200);
      if (!itemId || reason.length < 2) {
        return NextResponse.json({ success: false, error: '삭제 사유를 2자 이상 입력해 주세요.' }, { status: 400 });
      }
      const existing = await db
        .prepare(`SELECT id, author_email, title FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; author_email: string; title: string }>();
      if (!existing) {
        return NextResponse.json({ success: false, error: '작품을 찾을 수 없습니다.' }, { status: 404 });
      }
      if (existing.author_email !== userSession.email) {
        return NextResponse.json({ success: false, error: '작성자 본인만 출판물을 삭제할 수 있습니다.' }, { status: 403 });
      }
      await db
        .prepare(
          `UPDATE shop_items SET status = 'HIDDEN', revision_status = 'AUTHOR_DELETED', cancel_reason = ?, updated_at = datetime('now') WHERE id = ?`,
        )
        .bind(`[저자삭제] ${reason}`, itemId)
        .run();
      return NextResponse.json({
        success: true,
        itemId,
        status: 'HIDDEN',
        message: '✓ 출판상점에서 즉시 삭제(제외)되었습니다. 기존 구매 독자 열람권은 보호됩니다.',
      });
    }

    if (action === 'REQUEST_CANCEL') {
      const itemId = String(body.itemId || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 200);
      if (!itemId || reason.length < 2) {
        return NextResponse.json({ success: false, error: '출판 취소 사유를 입력해 주세요.' }, { status: 400 });
      }
      const existing = await db
        .prepare(`SELECT id, author_email FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; author_email: string }>();
      if (!existing) {
        return NextResponse.json({ success: false, error: '작품을 찾을 수 없습니다.' }, { status: 404 });
      }
      if (existing.author_email !== userSession.email) {
        return NextResponse.json({ success: false, error: '작성자 본인만 출판 취소를 요청할 수 있습니다.' }, { status: 403 });
      }

      await db
        .prepare(
          `UPDATE shop_items SET status = 'CANCEL_REQUESTED', cancel_reason = ?, updated_at = datetime('now') WHERE id = ?`,
        )
        .bind(reason, itemId)
        .run();

      return NextResponse.json({
        success: true,
        itemId,
        status: 'CANCEL_REQUESTED',
        message: '출판 취소 요청이 편집실에 접수되었습니다. 승인 전까지 기존 독자는 정상 열람 가능합니다.',
      });
    }

    if (action === 'REQUEST_REVISION' || action === 'ATTACH_VOICEBOOK') {
      const itemId = String(body.targetItemId || body.itemId || '').trim();
      const reason = String(body.reason || (action === 'ATTACH_VOICEBOOK' ? '보이스북(TTS) 병합 요청' : '')).trim().slice(0, 200);
      const costEns = 0;
      const incomingAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const sourceVoiceItemId = String(body.sourceVoiceItemId || '').trim();

      if (!itemId || reason.length < 2) {
        return NextResponse.json({ success: false, error: '상품 ID와 교체/병합 사유(2자 이상)를 입력해 주세요.' }, { status: 400 });
      }
      const existing = await db
        .prepare(`SELECT id, author_email, title, content_text, audio_base64 FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; author_email: string; title: string; content_text: string | null; audio_base64: string | null }>();
      if (!existing) {
        return NextResponse.json({ success: false, error: '작품을 찾을 수 없습니다.' }, { status: 404 });
      }
      if (existing.author_email !== userSession.email) {
        return NextResponse.json({ success: false, error: '작성자 본인만 교체 또는 보이스북 연결을 요청할 수 있습니다.' }, { status: 403 });
      }

      let resolvedAudio = incomingAudio;
      if (!resolvedAudio && sourceVoiceItemId) {
        const voiceRow = await db
          .prepare(`SELECT audio_base64 FROM shop_items WHERE id = ? AND author_email = ?`)
          .bind(sourceVoiceItemId, userSession.email)
          .first<{ audio_base64: string | null }>();
        resolvedAudio = String(voiceRow?.audio_base64 || '').trim();
      }
      if (action === 'ATTACH_VOICEBOOK' && !resolvedAudio) {
        return NextResponse.json({ success: false, error: '연결할 보이스북 오디오 데이터가 없습니다.' }, { status: 400 });
      }

      if (costEns > 0) {
        const deduct = await db
          .prepare(`UPDATE ens_users SET balance_ens = balance_ens - ?, updated_at = datetime('now') WHERE email = ? AND balance_ens >= ?`)
          .bind(costEns, userSession.email, costEns)
          .run();
        if ((deduct.meta?.changes ?? 0) === 0) {
          return NextResponse.json({ success: false, code: 'INSUFFICIENT_ENS', error: `교체 예치 엔스가 부족합니다. (필요: ${costEns.toLocaleString()}엔스)` }, { status: 402 });
        }
        const afterDeduct = await ensureEnsUser(db, userSession.email, userSession.nickname);
        await db
          .prepare(`INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`)
          .bind(userSession.email, -costEns, afterDeduct.balance_ens, `[교체 승인 예치] 《${existing.title}》 — ${reason}`, userSession.email)
          .run();
      }
      const snapshotJson = JSON.stringify({
        content_text: typeof body.contentText === 'string' && body.contentText.trim() ? body.contentText.trim() : existing.content_text,
        audio_base64: resolvedAudio || existing.audio_base64 || null,
        mergeMode: action === 'ATTACH_VOICEBOOK' ? 'VOICEBOOK_ATTACH' : 'REVISION',
        sourceVoiceItemId: sourceVoiceItemId || null,
        requestedAt: new Date().toISOString(),
      });
      const revRow = await db
        .prepare(`SELECT COALESCE(revision, 1) AS revision FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ revision: number }>();
      const nextRev = Number(revRow?.revision || 1) + 1;
      const nextContent = typeof body.contentText === 'string' && body.contentText.trim() ? body.contentText.trim() : existing.content_text;
      const nextAudio = resolvedAudio || existing.audio_base64 || null;
      void snapshotJson;
      await db
        .prepare(
          `UPDATE shop_items
           SET revision = ?,
               content_text = ?,
               audio_base64 = ?,
               status = 'APPROVED',
               revision_status = 'AUTO_REPLACED',
               cancel_reason = ?,
               resubmit_note = '',
               pending_ens = 0,
               refunded_at = '',
               archive_snapshot = NULL,
               updated_at = datetime('now')
           WHERE id = ?`,
        )
        .bind(nextRev, nextContent, nextAudio, `[저자교체] ${reason}`, itemId)
        .run();
      return NextResponse.json({
        success: true,
        itemId,
        revision: nextRev,
        revisionStatus: 'AUTO_REPLACED',
        pendingEns: 0,
        mergedAudio: Boolean(resolvedAudio),
        message: `✓ 승인 대기 없이 즉시 v${nextRev}로 교체되었습니다! (운영진 모니터링 기록됨)`,
      });
    }

    if (action === 'RESUBMIT_REVISION') {
      const itemId = String(body.itemId || '').trim();
      const note = String(body.resubmitNote || body.reason || '').trim().slice(0, 200);
      if (!itemId || note.length < 2) {
        return NextResponse.json({ success: false, error: '재요청 메모를 입력해 주세요.' }, { status: 400 });
      }
      const existing = await db
        .prepare(`SELECT id, author_email FROM shop_items WHERE id = ?`)
        .bind(itemId)
        .first<{ id: string; author_email: string }>();
      if (!existing) {
        return NextResponse.json({ success: false, error: '작품을 찾을 수 없습니다.' }, { status: 404 });
      }
      if (existing.author_email !== userSession.email) {
        return NextResponse.json({ success: false, error: '작성자 본인만 재요청할 수 있습니다.' }, { status: 403 });
      }
      await db
        .prepare(
          `UPDATE shop_items
           SET revision_status = 'RESUBMITTED',
               resubmit_note = ?,
               updated_at = datetime('now')
           WHERE id = ?`,
        )
        .bind(note, itemId)
        .run();
      return NextResponse.json({ success: true, itemId, revisionStatus: 'RESUBMITTED', message: '재요청 메모가 전달되었습니다.' });
    }

    if (action === 'UNLOCK_VOICE') {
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
      const hasAudio = Boolean(item.audio_base64 && item.audio_base64.trim().length > 0);
      if (!hasAudio) {
        return NextResponse.json({ success: false, error: '이 작품에는 보이스북 음성이 등록되어 있지 않습니다.' }, { status: 400 });
      }
      await ensureVoicePurchasesTable(db);
      const isAuthor = item.author_email === userSession.email;
      const isChairmanUser = await verifyChairmanRequest(req, String(body.passcode || ''));
      const existingTextPurchase = await db
        .prepare(`SELECT id FROM shop_purchases WHERE buyer_email = ? AND item_id = ?`)
        .bind(userSession.email, itemId)
        .first<{ id: number }>();
      const existingVoicePurchase = await db
        .prepare(`SELECT id FROM shop_voice_purchases WHERE buyer_email = ? AND item_id = ?`)
        .bind(userSession.email, itemId)
        .first<{ id: number }>();
      const canView =
        item.status === 'APPROVED' ||
        item.status === 'CANCEL_REQUESTED' ||
        (item.status === 'HIDDEN' && (isAuthor || isChairmanUser || Boolean(existingTextPurchase))) ||
        (item.status === 'BANNED' && isChairmanUser);
      if (!canView) {
        return NextResponse.json({ success: false, error: '현재 열람이 제한된 작품입니다.' }, { status: 403 });
      }
      if (isAuthor || isChairmanUser || existingVoicePurchase) {
        const viewerUser = await ensureEnsUser(db, userSession.email, userSession.nickname);
        const resolvedAudio = await loadShopAudio(db, item.id, item.audio_base64);
        return NextResponse.json({
          success: true,
          reRead: true,
          paidEns: 0,
          balanceEns: viewerUser.balance_ens,
          earnedEns: viewerUser.earned_ens,
          voiceUnlocked: true,
          audioBase64: resolvedAudio,
        });
      }
      if (item.category === 'novel' && !existingTextPurchase) {
        return NextResponse.json({ success: false, error: '먼저 기본 본문 열람권을 결제해 주세요.' }, { status: 403 });
      }
      await ensureEnsUser(db, userSession.email, userSession.nickname);
      await ensureEnsUser(db, item.author_email, item.author_name);
      const voicePrice = ENS_SHOP_PRICES.novelVoiceAddon;
      const authorShare = Math.trunc(voicePrice / 2);
      const platformShare = voicePrice - authorShare;
      const deduct = await db
        .prepare(
          `UPDATE ens_users SET balance_ens = balance_ens - ?, updated_at = datetime('now') WHERE email = ? AND balance_ens >= ?`,
        )
        .bind(voicePrice, userSession.email, voicePrice)
        .run();
      if ((deduct.meta?.changes ?? 0) === 0) {
        return NextResponse.json(
          { success: false, code: 'INSUFFICIENT_ENS', error: `엔스포인트가 부족합니다. (필요: ${voicePrice.toLocaleString()}엔스)` },
          { status: 402 },
        );
      }
      await db
        .prepare(
          `INSERT INTO shop_voice_purchases (buyer_email, item_id, paid_ens, author_share_ens, platform_share_ens) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(userSession.email, itemId, voicePrice, authorShare, platformShare)
        .run();
      await db
        .prepare(
          `UPDATE ens_users SET earned_ens = earned_ens + ?, updated_at = datetime('now') WHERE email = ?`,
        )
        .bind(authorShare, item.author_email)
        .run();
      const buyerAfter = await ensureEnsUser(db, userSession.email, userSession.nickname);
      const authorAfter = await ensureEnsUser(db, item.author_email, item.author_name);
      await db
        .prepare(
          `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(userSession.email, -voicePrice, buyerAfter.balance_ens, `보이스북 추가 열람: ${item.title}`, userSession.email)
        .run();
      await db
        .prepare(
          `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(item.author_email, authorShare, authorAfter.balance_ens, `보이스북 수익(50%): ${item.title}`, userSession.email)
        .run();
      const resolvedAudio = await loadShopAudio(db, item.id, item.audio_base64);
      return NextResponse.json({
        success: true,
        reRead: false,
        paidEns: voicePrice,
        authorShareEns: authorShare,
        balanceEns: buyerAfter.balance_ens,
        earnedEns: buyerAfter.earned_ens,
        voiceUnlocked: true,
        audioBase64: resolvedAudio,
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

      const hasAudioFlag = Boolean(item.audio_base64 && item.audio_base64.trim().length > 0);
      const isNovelSplit = item.category === 'novel' && hasAudioFlag;
      let hasVoicePurchase = false;
      if (isNovelSplit && !isAuthor && !isChairmanUser) {
        try {
          await ensureVoicePurchasesTable(db);
          const vp = await db
            .prepare(`SELECT id FROM shop_voice_purchases WHERE buyer_email = ? AND item_id = ?`)
            .bind(userSession.email, itemId)
            .first<{ id: number }>();
          hasVoicePurchase = Boolean(vp);
        } catch {
          hasVoicePurchase = false;
        }
      }
      const voiceUnlocked = !isNovelSplit || isAuthor || isChairmanUser || hasVoicePurchase;

      if (isAuthor || isChairmanUser || existingPurchase) {
        const viewerUser = await ensureEnsUser(db, userSession.email, userSession.nickname);
        const resolvedAudio = hasAudioFlag && voiceUnlocked ? await loadShopAudio(db, item.id, item.audio_base64) : null;
        const resolvedContent = item.category === 'webtoon' ? await loadShopWebtoonCutsJson(db, item.id, item.content_text) : item.content_text;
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
            contentText: resolvedContent,
            audioBase64: resolvedAudio,
            hasAudio: hasAudioFlag,
            voiceUnlocked,
            voiceAddonPriceEns: ENS_SHOP_PRICES.novelVoiceAddon,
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

      await db
        .prepare(
          `INSERT INTO shop_purchases (buyer_email, item_id, paid_ens, author_share_ens, platform_share_ens) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(userSession.email, itemId, price, authorShare, platformShare)
        .run();

      await db
        .prepare(
          `UPDATE ens_users SET earned_ens = earned_ens + ?, updated_at = datetime('now') WHERE email = ?`,
        )
        .bind(authorShare, item.author_email)
        .run();

      const buyerAfter = await ensureEnsUser(db, userSession.email, userSession.nickname);
      const authorAfter = await ensureEnsUser(db, item.author_email, item.author_name);

      await db
        .prepare(
          `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(userSession.email, -price, buyerAfter.balance_ens, `출판상점 열람: ${item.title}`, userSession.email)
        .run();

      await db
        .prepare(
          `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(item.author_email, authorShare, authorAfter.balance_ens, `출판상점 수익(50%): ${item.title}`, userSession.email)
        .run();

      const resolvedAudio = hasAudioFlag && voiceUnlocked ? await loadShopAudio(db, item.id, item.audio_base64) : null;
      const resolvedContent = item.category === 'webtoon' ? await loadShopWebtoonCutsJson(db, item.id, item.content_text) : item.content_text;
      return NextResponse.json({
        success: true,
        reRead: false,
        paidEns: price,
        authorShareEns: authorShare,
        balanceEns: buyerAfter.balance_ens,
        earnedEns: buyerAfter.earned_ens,
        item: {
          id: item.id,
          category: item.category,
          title: item.title,
          chapterNo: item.chapter_no,
          contentText: resolvedContent,
          audioBase64: resolvedAudio,
          hasAudio: hasAudioFlag,
          voiceUnlocked,
          voiceAddonPriceEns: ENS_SHOP_PRICES.novelVoiceAddon,
          driveFileId: item.drive_file_id,
        },
      });
    }

    return NextResponse.json({ success: false, error: '지원하지 않는 action입니다.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '출판 상점 처리 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}