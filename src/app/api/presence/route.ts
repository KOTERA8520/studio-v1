import { NextRequest, NextResponse } from 'next/server';
import {
  getD1Database,
  getVerifiedUserFromRequest,
  readBindingOrEnv,
  verifyChairmanRequest,
} from '@/lib/ensPoints';

export const runtime = 'edge';

type PresenceD1 = NonNullable<ReturnType<typeof getD1Database>>;

async function createChairmanCookieToken(req: NextRequest): Promise<string> {
  const secret =
    String(
      readBindingOrEnv(req, 'CHAIRMAN_COOKIE_SECRET') ||
        readBindingOrEnv(req, 'CHAIRMAN_PASSCODE') ||
        readBindingOrEnv(req, 'GOOGLE_CLIENT_SECRET') ||
        readBindingOrEnv(req, 'GDRIVE_CLIENT_SECRET') ||
        '',
    ).trim() || 'KOTERA_CHAIRMAN_SECURE_SALT_2026';
  const issuedAt = String(Date.now());
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`CHAIRMAN:${issuedAt}`) as BufferSource);
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${issuedAt}.${hex}`;
}

async function ensurePresenceTable(db: PresenceD1) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS active_sessions (
        session_id TEXT PRIMARY KEY,
        is_member INTEGER NOT NULL DEFAULT 0,
        email TEXT NOT NULL DEFAULT '',
        nickname TEXT NOT NULL DEFAULT '',
        active_stage TEXT NOT NULL DEFAULT 'NOVEL',
        project_title TEXT NOT NULL DEFAULT '',
        first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
        last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();
}

export async function POST(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json({ success: false, error: 'D1 DB 바인딩 없음' }, { status: 500 });
    }
    await ensurePresenceTable(db);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawSid = String(body.sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    if (!rawSid) {
      return NextResponse.json({ success: false, error: 'sessionId 필요' }, { status: 400 });
    }

    const user = await getVerifiedUserFromRequest(req);
    const activeStage = String(body.activeStage || 'NOVEL').toUpperCase().slice(0, 20);
    const projectTitle = String(body.projectTitle || '').trim().slice(0, 60);

    await db
      .prepare(
        `INSERT INTO active_sessions (session_id, is_member, email, nickname, active_stage, project_title, first_seen_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(session_id) DO UPDATE SET
           is_member = excluded.is_member,
           email = excluded.email,
           nickname = excluded.nickname,
           active_stage = excluded.active_stage,
           project_title = excluded.project_title,
           last_seen_at = datetime('now')`,
      )
      .bind(
        rawSid,
        user ? 1 : 0,
        user ? user.email : '',
        user ? user.nickname : `손님 #${rawSid.slice(-4)}`,
        activeStage,
        projectTitle,
      )
      .run();

    await db
      .prepare(`DELETE FROM active_sessions WHERE last_seen_at < datetime('now', '-7 days')`)
      .run();

    return NextResponse.json({ success: true }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '접속 기록 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json({ success: false, error: 'D1 DB 바인딩 없음' }, { status: 500 });
    }
    const headerCode = req.headers.get('x-chairman-passcode') || '';
    const isChairman = await verifyChairmanRequest(req, headerCode);
    if (!isChairman) {
      return NextResponse.json({ success: false, error: '협회장님 인증이 필요합니다.' }, { status: 401 });
    }
    await ensurePresenceTable(db);

    const activeRows = await db
      .prepare(
        `SELECT session_id, is_member, email, nickname, active_stage, project_title, last_seen_at
         FROM active_sessions
         WHERE last_seen_at >= datetime('now', '-2 minutes')
         ORDER BY last_seen_at DESC`,
      )
      .all<{
        session_id: string;
        is_member: number;
        email: string;
        nickname: string;
        active_stage: string;
        project_title: string;
        last_seen_at: string;
      }>();

    const todayRow = await db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM active_sessions WHERE date(last_seen_at) = date('now')`,
      )
      .first<{ cnt: number }>();

    const list = activeRows.results || [];
    const memberCount = list.filter((r) => r.is_member === 1).length;
    const guestCount = list.length - memberCount;

    const res = NextResponse.json(
      {
        success: true,
        onlineTotal: list.length,
        memberCount,
        guestCount,
        todayUniqueCount: Number(todayRow?.cnt ?? 0),
        sessions: list,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );

    if (headerCode) {
      const token = await createChairmanCookieToken(req);
      res.cookies.set('nstudio_chairman_auth', token, {
        httpOnly: true,
        secure: req.nextUrl.origin.startsWith('https://'),
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
    }

    return res;
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '접속자 조회 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
