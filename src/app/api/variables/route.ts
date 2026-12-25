import { NextRequest, NextResponse } from 'next/server';
import { getD1Database, getVerifiedUserFromRequest } from '@/lib/ensPoints';

export const runtime = 'edge';

type VarD1 = NonNullable<ReturnType<typeof getD1Database>>;

interface VariableRow {
  id: string;
  author_email: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}

function mapRow(row: VariableRow) {
  return {
    id: row.id,
    authorId: row.author_email,
    title: row.title,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function ensureAuthorVariablesTable(db: VarD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS author_variables (
        id TEXT PRIMARY KEY,
        author_email TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      )`,
    )
    .run();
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
    const user = await getVerifiedUserFromRequest(req);
    if (!user) {
      return NextResponse.json(
        { success: false, needLogin: true, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    await ensureAuthorVariablesTable(db);
    const res = await db
      .prepare(
        `SELECT id, author_email, title, content, created_at, updated_at
         FROM author_variables
         WHERE author_email = ?
         ORDER BY updated_at DESC, created_at DESC
         LIMIT 200`,
      )
      .bind(user.email)
      .all<VariableRow>();

    return NextResponse.json(
      { success: true, items: (res.results || []).map(mapRow) },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '가변요소 조회 오류' },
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
    const user = await getVerifiedUserFromRequest(req);
    if (!user) {
      return NextResponse.json(
        { success: false, needLogin: true, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const title = String(body.title || '').trim().slice(0, 100);
    const content = String(body.content || '').trim().slice(0, 5000);
    if (!title || !content) {
      return NextResponse.json(
        { success: false, error: '제목과 내용을 모두 입력해 주세요.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    await ensureAuthorVariablesTable(db);
    const id = `var_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await db
      .prepare(
        `INSERT INTO author_variables (id, author_email, title, content)
         VALUES (?, ?, ?, ?)`,
      )
      .bind(id, user.email, title, content)
      .run();

    const created = await db
      .prepare(
        `SELECT id, author_email, title, content, created_at, updated_at
         FROM author_variables
         WHERE id = ? AND author_email = ?`,
      )
      .bind(id, user.email)
      .first<VariableRow>();

    return NextResponse.json(
      { success: true, item: created ? mapRow(created) : { id, authorId: user.email, title, content, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '가변요소 저장 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const user = await getVerifiedUserFromRequest(req);
    if (!user) {
      return NextResponse.json(
        { success: false, needLogin: true, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const id = String(body.id || '').trim();
    const title = String(body.title || '').trim().slice(0, 100);
    const content = String(body.content || '').trim().slice(0, 5000);
    if (!id || !title || !content) {
      return NextResponse.json(
        { success: false, error: '수정할 항목 ID, 제목, 내용이 모두 필요합니다.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    await ensureAuthorVariablesTable(db);
    const upd = await db
      .prepare(
        `UPDATE author_variables
         SET title = ?, content = ?, updated_at = datetime('now')
         WHERE id = ? AND author_email = ?`,
      )
      .bind(title, content, id, user.email)
      .run();

    if ((upd.meta?.changes ?? 0) === 0) {
      return NextResponse.json(
        { success: false, error: '해당 가변요소를 찾을 수 없거나 수정 권한이 없습니다.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const updated = await db
      .prepare(
        `SELECT id, author_email, title, content, created_at, updated_at
         FROM author_variables
         WHERE id = ? AND author_email = ?`,
      )
      .bind(id, user.email)
      .first<VariableRow>();

    return NextResponse.json(
      { success: true, item: updated ? mapRow(updated) : null },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '가변요소 수정 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const user = await getVerifiedUserFromRequest(req);
    if (!user) {
      return NextResponse.json(
        { success: false, needLogin: true, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    let id = String(req.nextUrl.searchParams.get('id') || '').trim();
    if (!id) {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      id = String(body.id || '').trim();
    }
    if (!id) {
      return NextResponse.json(
        { success: false, error: '삭제할 항목 ID가 필요합니다.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    await ensureAuthorVariablesTable(db);
    await db
      .prepare(`DELETE FROM author_variables WHERE id = ? AND author_email = ?`)
      .bind(id, user.email)
      .run();

    return NextResponse.json(
      { success: true, deletedId: id },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '가변요소 삭제 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
