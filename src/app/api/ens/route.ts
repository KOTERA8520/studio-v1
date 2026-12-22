import { NextRequest, NextResponse } from 'next/server';
import {
  ENS_ACTION_COSTS,
  ENS_CHARGE_FORM_URL,
  ENS_ULTRA_LOCK_MESSAGE,
  ENS_ULTRA_MIN_BALANCE,
  adjustEnsBalance,
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
  type EnsActionKey,
  type EnsPointLogRow,
} from '@/lib/ensPoints';

export const runtime = 'edge';

export async function GET(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const userSession = await getVerifiedUserFromRequest(req);
    if (!userSession) {
      return NextResponse.json(
        {
          success: true,
          loggedIn: false,
          balanceEns: 0,
          earnedEns: 0,
          canUseUltra: false,
          ultraMinBalance: ENS_ULTRA_MIN_BALANCE,
          chargeFormUrl: ENS_CHARGE_FORM_URL,
          actionCosts: ENS_ACTION_COSTS,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const user = await ensureEnsUser(db, userSession.email, userSession.nickname);
    const logsRes = await db
      .prepare(
        `SELECT id, email, delta_ens, balance_after, reason, actor_email, created_at FROM ens_point_logs WHERE email = ? ORDER BY id DESC LIMIT 20`,
      )
      .bind(user.email)
      .all<EnsPointLogRow>();

    return NextResponse.json(
      {
        success: true,
        loggedIn: true,
        email: user.email,
        nickname: user.nickname || userSession.nickname,
        balanceEns: user.balance_ens,
        earnedEns: user.earned_ens,
        canUseUltra: user.balance_ens >= ENS_ULTRA_MIN_BALANCE,
        ultraMinBalance: ENS_ULTRA_MIN_BALANCE,
        ultraLockMessage: ENS_ULTRA_LOCK_MESSAGE,
        chargeFormUrl: ENS_CHARGE_FORM_URL,
        actionCosts: ENS_ACTION_COSTS,
        recentLogs: logsRes.results || [],
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '엔스포인트 조회 오류' },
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

    const userSession = await getVerifiedUserFromRequest(req);
    if (!userSession) {
      return NextResponse.json(
        { success: false, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || '').trim().toUpperCase();

    if (action === 'CONSUME') {
      const actionKey = String(body.actionKey || '').trim() as EnsActionKey;
      if (!(actionKey in ENS_ACTION_COSTS)) {
        return NextResponse.json(
          { success: false, error: `지원하지 않는 과금 항목입니다. (${actionKey})` },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const currentUser = await ensureEnsUser(db, userSession.email, userSession.nickname);
      const isUltraAction = actionKey.includes('_ultra_');
      if (isUltraAction && currentUser.balance_ens < ENS_ULTRA_MIN_BALANCE) {
        return NextResponse.json(
          { success: false, code: 'ULTRA_LOCKED', error: ENS_ULTRA_LOCK_MESSAGE, balanceEns: currentUser.balance_ens },
          { status: 403, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const cost = ENS_ACTION_COSTS[actionKey];
      const memo = String(body.memo || actionKey).trim();
      const result = await adjustEnsBalance(
        db,
        userSession.email,
        -cost,
        `사용: ${memo}`,
        userSession.email,
        userSession.nickname,
      );

      if (!result.ok || !result.user) {
        return NextResponse.json(
          { success: false, code: 'INSUFFICIENT_ENS', error: result.error || '엔스포인트가 부족합니다.', chargeFormUrl: ENS_CHARGE_FORM_URL },
          { status: 402, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      return NextResponse.json(
        {
          success: true,
          deductedEns: cost,
          balanceEns: result.user.balance_ens,
          earnedEns: result.user.earned_ens,
          canUseUltra: result.user.balance_ens >= ENS_ULTRA_MIN_BALANCE,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (action === 'CONVERT_EARNED') {
      const amount = Math.trunc(Number(body.amount || 0));
      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json(
          { success: false, error: '전환할 수익 엔스는 1 이상의 정수여야 합니다.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      await ensureEnsUser(db, userSession.email, userSession.nickname);
      const upd = await db
        .prepare(
          `UPDATE ens_users SET earned_ens = earned_ens - ?, balance_ens = balance_ens + ?, updated_at = datetime('now') WHERE email = ? AND earned_ens >= ?`,
        )
        .bind(amount, amount, userSession.email, amount)
        .run();

      if ((upd.meta?.changes ?? 0) === 0) {
        return NextResponse.json(
          { success: false, error: '전환 가능한 저자 수익 엔스가 부족합니다.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }

      const updated = await ensureEnsUser(db, userSession.email, userSession.nickname);
      await db
        .prepare(
          `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(userSession.email, amount, updated.balance_ens, '저자 수익 -> 충전 엔스 전환', userSession.email)
        .run();

      return NextResponse.json(
        {
          success: true,
          balanceEns: updated.balance_ens,
          earnedEns: updated.earned_ens,
          canUseUltra: updated.balance_ens >= ENS_ULTRA_MIN_BALANCE,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    return NextResponse.json(
      { success: false, error: '지원하지 않는 action입니다.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '엔스포인트 처리 오류' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
