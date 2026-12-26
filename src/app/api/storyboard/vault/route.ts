import { NextRequest, NextResponse } from 'next/server';
import { getD1Database, getVerifiedUserFromRequest } from '@/lib/ensPoints';

export const runtime = 'edge';

type VaultD1 = NonNullable<ReturnType<typeof getD1Database>>;

async function ensureStoryboardVaultTables(db: VaultD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_character_vault (
        author_email TEXT NOT NULL,
        project_title TEXT NOT NULL,
        characters_json TEXT NOT NULL,
        wardrobe_json TEXT NOT NULL,
        updated_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (author_email, project_title)
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_character_sheets (
        author_email TEXT NOT NULL,
        project_title TEXT NOT NULL,
        char_id TEXT NOT NULL,
        sheet_type TEXT NOT NULL,
        image_data TEXT NOT NULL,
        updated_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (author_email, project_title, char_id, sheet_type)
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_webtoon_ws (
        author_email TEXT NOT NULL,
        project_title TEXT NOT NULL,
        chapter_no INTEGER NOT NULL,
        workspace_json TEXT NOT NULL,
        updated_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (author_email, project_title, chapter_no)
      )`,
    )
    .run();
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_webtoon_cut_imgs (
        author_email TEXT NOT NULL,
        project_title TEXT NOT NULL,
        chapter_no INTEGER NOT NULL,
        slot_key TEXT NOT NULL,
        slot_idx INTEGER NOT NULL,
        image_data TEXT NOT NULL,
        updated_at TEXT DEFAULT (datetime('now')),
        PRIMARY KEY (author_email, project_title, chapter_no, slot_key, slot_idx)
      )`,
    )
    .run();
}

export async function GET(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 DB 바인딩 없음' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const user = await getVerifiedUserFromRequest(req);
    if (!user) {
      return NextResponse.json(
        { success: false, needLogin: true },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const mode = String(req.nextUrl.searchParams.get('mode') || 'CHAR').toUpperCase();
    const projectTitle = String(req.nextUrl.searchParams.get('projectTitle') || '').trim().slice(0, 100);
    if (!projectTitle) {
      return NextResponse.json({ success: false, error: 'projectTitle 필요' }, { status: 400 });
    }

    await ensureStoryboardVaultTables(db);

    if (mode === 'CHAR') {
      const charRow = await db
        .prepare(
          `SELECT characters_json, wardrobe_json FROM author_character_vault WHERE author_email = ? AND project_title = ?`,
        )
        .bind(user.email, projectTitle)
        .first<{ characters_json: string; wardrobe_json: string }>();

      const sheetRows = await db
        .prepare(
          `SELECT char_id, sheet_type, image_data FROM author_character_sheets WHERE author_email = ? AND project_title = ?`,
        )
        .bind(user.email, projectTitle)
        .all<{ char_id: string; sheet_type: string; image_data: string }>();

      const charSnapshotsMap: Record<string, Record<string, string>> = {};
      for (const r of sheetRows.results || []) {
        if (!charSnapshotsMap[r.char_id]) charSnapshotsMap[r.char_id] = {};
        charSnapshotsMap[r.char_id][r.sheet_type] = r.image_data;
      }

      let characters: unknown[] = [];
      let chapterWardrobeMap: Record<number, Record<string, string>> = {};
      try {
        if (charRow?.characters_json) characters = JSON.parse(charRow.characters_json);
      } catch {
        characters = [];
      }
      try {
        if (charRow?.wardrobe_json) chapterWardrobeMap = JSON.parse(charRow.wardrobe_json);
      } catch {
        chapterWardrobeMap = {};
      }

      return NextResponse.json(
        { success: true, characters, chapterWardrobeMap, charSnapshotsMap },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const chapterNo = Math.max(1, Math.trunc(Number(req.nextUrl.searchParams.get('chapterNo') ?? 1)) || 1);
    const wsRow = await db
      .prepare(
        `SELECT workspace_json FROM author_webtoon_ws WHERE author_email = ? AND project_title = ? AND chapter_no = ?`,
      )
      .bind(user.email, projectTitle, chapterNo)
      .first<{ workspace_json: string }>();

    const imgRows = await db
      .prepare(
        `SELECT slot_key, slot_idx, image_data FROM author_webtoon_cut_imgs WHERE author_email = ? AND project_title = ? AND chapter_no = ?`,
      )
      .bind(user.email, projectTitle, chapterNo)
      .all<{ slot_key: string; slot_idx: number; image_data: string }>();

    const slotSnapshotsMap: Record<string, [string, string, string]> = {};
    for (const r of imgRows.results || []) {
      if (!slotSnapshotsMap[r.slot_key]) slotSnapshotsMap[r.slot_key] = ['', '', ''];
      if (r.slot_idx >= 0 && r.slot_idx <= 2) {
        slotSnapshotsMap[r.slot_key][r.slot_idx] = r.image_data;
      }
    }

    let workspace: Record<string, unknown> | null = null;
    try {
      if (wsRow?.workspace_json) workspace = JSON.parse(wsRow.workspace_json);
    } catch {
      workspace = null;
    }

    return NextResponse.json(
      { success: true, workspace, slotSnapshotsMap },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '금고 조회 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 DB 바인딩 없음' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const user = await getVerifiedUserFromRequest(req);
    if (!user) {
      return NextResponse.json(
        { success: false, needLogin: true },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const mode = String(body.mode || '').toUpperCase();
    const projectTitle = String(body.projectTitle || '').trim().slice(0, 100);
    if (!projectTitle) {
      return NextResponse.json({ success: false, error: 'projectTitle 필요' }, { status: 400 });
    }

    await ensureStoryboardVaultTables(db);

    if (mode === 'SAVE_CHAR') {
      const characters = Array.isArray(body.characters) ? body.characters : [];
      const chapterWardrobeMap =
        body.chapterWardrobeMap && typeof body.chapterWardrobeMap === 'object' ? body.chapterWardrobeMap : {};
      const charSnapshotsMap =
        body.charSnapshotsMap && typeof body.charSnapshotsMap === 'object'
          ? (body.charSnapshotsMap as Record<string, Record<string, string>>)
          : {};

      const slimChars = characters.map((c: Record<string, unknown>) => {
        const sheets = (c.sheets && typeof c.sheets === 'object' ? c.sheets : {}) as Record<
          string,
          { imageUrl?: string; confirmed?: boolean; confirmedAt?: string }
        >;
        const slimSheets: Record<string, { confirmed: boolean; confirmedAt?: string }> = {};
        for (const k of ['bodyFront', 'bodyBack', 'faceFront', 'faceSide']) {
          slimSheets[k] = {
            confirmed: Boolean(sheets[k]?.confirmed),
            ...(sheets[k]?.confirmedAt ? { confirmedAt: sheets[k].confirmedAt } : {}),
          };
        }
        return { ...c, sheets: slimSheets };
      });

      await db
        .prepare(
          `INSERT INTO author_character_vault (author_email, project_title, characters_json, wardrobe_json, updated_at)
           VALUES (?, ?, ?, ?, datetime('now'))
           ON CONFLICT(author_email, project_title) DO UPDATE SET
             characters_json = excluded.characters_json,
             wardrobe_json = excluded.wardrobe_json,
             updated_at = datetime('now')`,
        )
        .bind(user.email, projectTitle, JSON.stringify(slimChars), JSON.stringify(chapterWardrobeMap))
        .run();

      for (const [charId, sheetObj] of Object.entries(charSnapshotsMap)) {
        if (!sheetObj || typeof sheetObj !== 'object') continue;
        for (const [sheetType, img] of Object.entries(sheetObj)) {
          const clean = String(img || '').trim();
          if (!clean.startsWith('data:image/') || clean.length > 350_000) continue;
          await db
            .prepare(
              `INSERT INTO author_character_sheets (author_email, project_title, char_id, sheet_type, image_data, updated_at)
               VALUES (?, ?, ?, ?, ?, datetime('now'))
               ON CONFLICT(author_email, project_title, char_id, sheet_type) DO UPDATE SET
                 image_data = excluded.image_data,
                 updated_at = datetime('now')`,
            )
            .bind(user.email, projectTitle, charId, sheetType, clean)
            .run();
        }
      }

      const validIds = new Set(slimChars.map((c) => String((c as { id?: unknown }).id || '')));
      const existingSheetChars = await db
        .prepare(`SELECT DISTINCT char_id FROM author_character_sheets WHERE author_email = ? AND project_title = ?`)
        .bind(user.email, projectTitle)
        .all<{ char_id: string }>();
      for (const row of existingSheetChars.results || []) {
        if (!validIds.has(row.char_id)) {
          await db
            .prepare(`DELETE FROM author_character_sheets WHERE author_email = ? AND project_title = ? AND char_id = ?`)
            .bind(user.email, projectTitle, row.char_id)
            .run();
        }
      }

      return NextResponse.json(
        { success: true, savedCount: slimChars.length },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (mode === 'RESET_CHAPTER_CUTS') {
      const chapterNo = Math.max(1, Math.trunc(Number(body.chapterNo ?? 1)) || 1);
      const del = await db
        .prepare(`DELETE FROM author_webtoon_cut_imgs WHERE author_email = ? AND project_title = ? AND chapter_no = ?`)
        .bind(user.email, projectTitle, chapterNo)
        .run();
      return NextResponse.json(
        { success: true, deletedCuts: Number(del?.meta?.changes || 0) },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (mode === 'SAVE_CHAPTER') {
      const chapterNo = Math.max(1, Math.trunc(Number(body.chapterNo ?? 1)) || 1);
      const workspace = body.workspace && typeof body.workspace === 'object' ? body.workspace : null;
      const slotSnapshotsMap =
        body.slotSnapshotsMap && typeof body.slotSnapshotsMap === 'object'
          ? (body.slotSnapshotsMap as Record<string, string[]>)
          : {};

      if (workspace) {
        const wsStr = JSON.stringify(workspace);
        if (wsStr.length <= 450_000) {
          await db
            .prepare(
              `INSERT INTO author_webtoon_ws (author_email, project_title, chapter_no, workspace_json, updated_at)
               VALUES (?, ?, ?, ?, datetime('now'))
               ON CONFLICT(author_email, project_title, chapter_no) DO UPDATE SET
                 workspace_json = excluded.workspace_json,
                 updated_at = datetime('now')`,
            )
            .bind(user.email, projectTitle, chapterNo, wsStr)
            .run();
        }
      }

      for (const [slotKey, arr] of Object.entries(slotSnapshotsMap)) {
        if (!Array.isArray(arr)) continue;
        for (let sIdx = 0; sIdx < 3; sIdx += 1) {
          const clean = String(arr[sIdx] || '').trim();
          const isDataImg = clean.startsWith('data:image/') && clean.length <= 400_000;
          const isHttpImg = /^https?:\/\//i.test(clean) && clean.length <= 2048;
          if (!isDataImg && !isHttpImg) continue;
          await db
            .prepare(
              `INSERT INTO author_webtoon_cut_imgs (author_email, project_title, chapter_no, slot_key, slot_idx, image_data, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
               ON CONFLICT(author_email, project_title, chapter_no, slot_key, slot_idx) DO UPDATE SET
                 image_data = excluded.image_data,
                 updated_at = datetime('now')`,
            )
            .bind(user.email, projectTitle, chapterNo, slotKey, sIdx, clean)
            .run();
        }
      }

      return NextResponse.json(
        { success: true, chapterNo },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return NextResponse.json({ success: false, error: '지원하지 않는 mode입니다.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '금고 저장 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
