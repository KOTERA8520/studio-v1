import { NextRequest, NextResponse } from 'next/server';
import {
  adjustEnsBalance,
  getD1Database,
  verifyChairmanRequest,
  type EnsPointLogRow,
  type EnsUserRow,
} from '@/lib/ensPoints';

export const runtime = 'edge';

export async function GET(req: NextRequest) {
  try {
    const isAdmin = await verifyChairmanRequest(req, req.headers.get('x-chairman-passcode') || '');
    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: '협회장님 인증이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const mode = String(req.nextUrl.searchParams.get('mode') || '').trim().toLowerCase();
    if (mode === 'free_charges') {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS free_charge_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            amount_ens INTEGER NOT NULL,
            reason TEXT NOT NULL,
            year_month TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          )`,
        )
        .run();
      const kst = new Date(Date.now() + 9 * 60 * 60 * 1000);
      const ym = `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}`;
      const [listRes, monthRes, totalRes] = await Promise.all([
        db
          .prepare(
            `SELECT id, email, amount_ens, reason, year_month, created_at
             FROM free_charge_requests
             ORDER BY id DESC
             LIMIT 100`,
          )
          .all<{ id: number; email: string; amount_ens: number; reason: string; year_month: string; created_at: string }>(),
        db
          .prepare(
            `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_ens), 0) AS total_ens
             FROM free_charge_requests
             WHERE year_month = ?`,
          )
          .bind(ym)
          .first<{ cnt: number; total_ens: number }>(),
        db
          .prepare(
            `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount_ens), 0) AS total_ens
             FROM free_charge_requests`,
          )
          .first<{ cnt: number; total_ens: number }>(),
      ]);
      return NextResponse.json(
        {
          success: true,
          yearMonth: ym,
          monthlyCount: Number(monthRes?.cnt || 0),
          monthlyEns: Number(monthRes?.total_ens || 0),
          monthlyCapEns: 30_000,
          totalCount: Number(totalRes?.cnt || 0),
          totalEns: Number(totalRes?.total_ens || 0),
          items: listRes.results || [],
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const q = String(req.nextUrl.searchParams.get('q') || '').trim().toLowerCase();
    const detailEmail = String(req.nextUrl.searchParams.get('detailEmail') || '').trim().toLowerCase();

    const usersRes = q
      ? await db
          .prepare(
            `SELECT email, nickname, balance_ens, earned_ens, created_at, updated_at FROM ens_users WHERE email LIKE ? ORDER BY updated_at DESC LIMIT 30`,
          )
          .bind(`%${q}%`)
          .all<EnsUserRow>()
      : await db
          .prepare(
            `SELECT email, nickname, balance_ens, earned_ens, created_at, updated_at FROM ens_users ORDER BY updated_at DESC LIMIT 30`,
          )
          .all<EnsUserRow>();

    let logs: EnsPointLogRow[] = [];
    if (detailEmail) {
      const logRes = await db
        .prepare(
          `SELECT id, email, delta_ens, balance_after, reason, actor_email, created_at FROM ens_point_logs WHERE email = ? ORDER BY id DESC LIMIT 30`,
        )
        .bind(detailEmail)
        .all<EnsPointLogRow>();
      logs = logRes.results || [];
    }

    return NextResponse.json(
      { success: true, users: usersRes.results || [], logs },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '관리자 조회 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const isAdmin = await verifyChairmanRequest(req, String(body.passcode || '') || req.headers.get('x-chairman-passcode') || '');
    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: '협회장님 인증이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const email = String(body.email || '').trim().toLowerCase();
    const deltaEns = Math.trunc(Number(body.deltaEns));
    const reasonInput = String(body.reason || '').trim();
    const giftMessage = String(body.giftMessage || '').trim().slice(0, 600);
    const defaultReason = deltaEns >= 0 ? '협회장님 수동 충전' : '협회장님 수동 차감(환불/정정)';
    const reason = reasonInput || defaultReason;

    if (!email || !email.includes('@')) {
      return NextResponse.json(
        { success: false, error: '충전/차감 대상 구글 이메일을 입력해 주세요.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (!Number.isFinite(deltaEns) || deltaEns === 0) {
      return NextResponse.json(
        { success: false, error: '0이 아닌 정수 엔스 금액(예: 10000 또는 -5000)을 입력해 주세요.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const result = await adjustEnsBalance(db, email, deltaEns, reason, 'CHAIRMAN');
    if (!result.ok || !result.user) {
      return NextResponse.json(
        { success: false, error: result.error || '포인트 조정에 실패했습니다.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (giftMessage) {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS user_notices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            ens_delta INTEGER NOT NULL DEFAULT 0,
            message TEXT NOT NULL,
            is_read INTEGER NOT NULL DEFAULT 0,
            actor_email TEXT NOT NULL DEFAULT 'CHAIRMAN',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          )`,
        )
        .run();
      await db
        .prepare(
          `INSERT INTO user_notices (email, ens_delta, message, is_read, actor_email) VALUES (?, ?, ?, 0, 'CHAIRMAN')`,
        )
        .bind(email, deltaEns > 0 ? deltaEns : 0, giftMessage)
        .run();
    }

    const logRes = await db
      .prepare(
        `SELECT id, email, delta_ens, balance_after, reason, actor_email, created_at FROM ens_point_logs WHERE email = ? ORDER BY id DESC LIMIT 30`,
      )
      .bind(email)
      .all<EnsPointLogRow>();

    return NextResponse.json(
      { success: true, user: result.user, logs: logRes.results || [], giftSent: Boolean(giftMessage) },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '관리자 포인트 조정 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
