import { NextRequest, NextResponse } from 'next/server';
import {
  ensureEnsUser,
  getD1Database,
  getVerifiedUserFromRequest,
} from '@/lib/ensPoints';
import {
  WITHDRAWAL_MIN_ENS,
  WITHDRAWAL_PRIVACY_CONSENT_VERSION,
  WITHDRAWAL_UNIT_ENS,
  type WithdrawalRequestRow,
  computeRrnHmacHex,
  encryptWithdrawalPii,
  ensureWithdrawalSchema,
  extractAuditContext,
  generateNextWithdrawalRequestNo,
  getWithdrawalTaxSettings,
  maskAccountNumber,
  maskKoreanName,
  maskPhone,
  maskRrn,
  recordWithdrawalAuditLog,
  sendWithdrawalNotice,
  toWithdrawalPublicItem,
  validateAndNormalizeWithdrawalInput,
} from '@/lib/withdrawals';

export const runtime = 'edge';

const NO_STORE = { 'Cache-Control': 'no-store' };

function makeServerIdempotencyKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `wd_${Date.now()}_${hex}`;
}

export async function GET(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: NO_STORE },
      );
    }

    const userSession = await getVerifiedUserFromRequest(req);
    if (!userSession) {
      return NextResponse.json(
        { success: false, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: NO_STORE },
      );
    }

    await ensureWithdrawalSchema(db);
    const user = await ensureEnsUser(db, userSession.email, userSession.nickname);
    const settings = await getWithdrawalTaxSettings(db);

    const rowsRes = await db
      .prepare(
        `SELECT *
         FROM withdrawal_requests
         WHERE email = ?
         ORDER BY id DESC
         LIMIT 50`,
      )
      .bind(user.email)
      .all<WithdrawalRequestRow>();

    const rows = rowsRes.results || [];
    const items = rows.map(toWithdrawalPublicItem);
    const activeItem =
      items.find((item) => item.status === 'REQUESTED' || item.status === 'APPROVED_DEDUCTED') ||
      null;

    // APPROVED_DEDUCTED는 이미 earned_ens에서 차감 완료되었으므로 REQUESTED만 잠금(홀드) 집계
    const lockedRow = await db
      .prepare(
        `SELECT COALESCE(SUM(amount_ens), 0) AS locked_ens
         FROM withdrawal_requests
         WHERE email = ? AND status = 'REQUESTED'`,
      )
      .bind(user.email)
      .first<{ locked_ens: number | null }>();
    const lockedEarnedEns = Math.max(0, Math.trunc(Number(lockedRow?.locked_ens || 0)));
    const availableEarnedEns = Math.max(0, user.earned_ens - lockedEarnedEns);

    return NextResponse.json(
      {
        success: true,
        email: user.email,
        balanceEns: user.balance_ens,
        earnedEns: user.earned_ens,
        lockedEarnedEns,
        availableEarnedEns,
        minEns: WITHDRAWAL_MIN_ENS,
        unitEns: WITHDRAWAL_UNIT_ENS,
        transferFeeKrw: settings.transfer_fee_krw,
        taxSettings: {
          ruleVersion: settings.rule_version,
          incomeTaxRateBps: settings.income_tax_rate_bps,
          localTaxRateBps: settings.local_tax_rate_bps,
          effectiveFromPaidDate: settings.effective_from_paid_date,
        },
        activeItem,
        items,
      },
      { status: 200, headers: NO_STORE },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '출금 내역 조회 오류' },
      { status: 500, headers: NO_STORE },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: NO_STORE },
      );
    }

    const userSession = await getVerifiedUserFromRequest(req);
    if (!userSession) {
      return NextResponse.json(
        { success: false, error: '구글 드라이브 로그인이 필요합니다.' },
        { status: 401, headers: NO_STORE },
      );
    }

    await ensureWithdrawalSchema(db);
    const user = await ensureEnsUser(db, userSession.email, userSession.nickname);
    const ctx = extractAuditContext(req, user.email);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || 'CREATE').trim().toUpperCase();

    if (action === 'CREATE') {
      const validated = validateAndNormalizeWithdrawalInput(body);
      if (!validated.ok) {
        return NextResponse.json(
          { success: false, error: validated.error },
          { status: 400, headers: NO_STORE },
        );
      }
      const data = validated.data;

      // 클라이언트 멱등성 키 검증 (재시도 중복 생성 방지)
      const rawIdemp = String(body.idempotencyKey || '')
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 64);
      const idempotencyKey = rawIdemp.length >= 8 ? rawIdemp : makeServerIdempotencyKey();

      const dupByKey = await db
        .prepare(`SELECT * FROM withdrawal_requests WHERE idempotency_key = ? LIMIT 1`)
        .bind(idempotencyKey)
        .first<WithdrawalRequestRow>();
      if (dupByKey) {
        return NextResponse.json(
          {
            success: true,
            duplicate: true,
            item: toWithdrawalPublicItem(dupByKey),
            message: `이미 접수된 요청입니다. (신청번호: ${dupByKey.request_no})`,
          },
          { status: 200, headers: NO_STORE },
        );
      }

      // 1인 1건 진행 중 중복 신청 방지
      const activeExisting = await db
        .prepare(
          `SELECT id, request_no, status
           FROM withdrawal_requests
           WHERE email = ? AND status IN ('REQUESTED', 'APPROVED_DEDUCTED')
           LIMIT 1`,
        )
        .bind(user.email)
        .first<{ id: number; request_no: string; status: string }>();
      if (activeExisting) {
        return NextResponse.json(
          {
            success: false,
            code: 'ACTIVE_REQUEST_EXISTS',
            error: `이미 처리 중인 출금 신청건(${activeExisting.request_no})이 있습니다. 완료·반려·취소 후 다시 신청해 주세요.`,
          },
          { status: 409, headers: NO_STORE },
        );
      }

      // 신청 시점 잔고 사전 확인 (실제 차감은 관리자 승인 시점에 수행)
      if (user.earned_ens < data.amountEns) {
        return NextResponse.json(
          {
            success: false,
            code: 'INSUFFICIENT_EARNED_ENS',
            error: `출금 가능한 저자 수익 엔스가 부족합니다. (보유: ${user.earned_ens.toLocaleString()}엔스 / 신청: ${data.amountEns.toLocaleString()}엔스)`,
          },
          { status: 400, headers: NO_STORE },
        );
      }

      // 민감 개인정보 AES-256-GCM 암호화 + HMAC 해시 (키 미설정 시 Fail-Closed)
      let holderNameEnc: string;
      let rrnEnc: string;
      let rrnHmac: string;
      let phoneEnc: string;
      let accountNumberEnc: string;
      try {
        [holderNameEnc, rrnEnc, rrnHmac, phoneEnc, accountNumberEnc] = await Promise.all([
          encryptWithdrawalPii(req, data.holderName),
          encryptWithdrawalPii(req, data.rrnDigits),
          computeRrnHmacHex(req, data.rrnDigits),
          encryptWithdrawalPii(req, data.phoneDigits),
          encryptWithdrawalPii(req, data.accountNumberDigits),
        ]);
      } catch (cryptoErr) {
        return NextResponse.json(
          {
            success: false,
            error:
              cryptoErr instanceof Error
                ? cryptoErr.message
                : '개인정보 암호화 처리에 실패했습니다.',
          },
          { status: 500, headers: NO_STORE },
        );
      }

      const holderNameMasked = maskKoreanName(data.holderName);
      const rrnMasked = maskRrn(data.rrnDigits);
      const phoneMasked = maskPhone(data.phoneDigits);
      const accountNumberMasked = maskAccountNumber(data.accountNumberDigits);
      const privacyConsentAt = new Date().toISOString();

      let createdRow: WithdrawalRequestRow | null = null;
      let lastInsertError = '';

      for (let attempt = 0; attempt < 5; attempt += 1) {
        const requestNo = await generateNextWithdrawalRequestNo(db);
        try {
          await db
            .prepare(
              `INSERT INTO withdrawal_requests (
                request_no, idempotency_key, email, nickname, amount_ens, status,
                holder_name_enc, holder_name_masked,
                rrn_enc, rrn_masked, rrn_hmac,
                phone_enc, phone_masked,
                bank_name, account_number_enc, account_number_masked,
                account_holder_match, privacy_consent_at, privacy_consent_version
              ) VALUES (?, ?, ?, ?, ?, 'REQUESTED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
            )
            .bind(
              requestNo,
              idempotencyKey,
              user.email,
              user.nickname || userSession.nickname || '',
              data.amountEns,
              holderNameEnc,
              holderNameMasked,
              rrnEnc,
              rrnMasked,
              rrnHmac,
              phoneEnc,
              phoneMasked,
              data.bankName,
              accountNumberEnc,
              accountNumberMasked,
              privacyConsentAt,
              WITHDRAWAL_PRIVACY_CONSENT_VERSION,
            )
            .run();

          createdRow = await db
            .prepare(`SELECT * FROM withdrawal_requests WHERE request_no = ? LIMIT 1`)
            .bind(requestNo)
            .first<WithdrawalRequestRow>();
          break;
        } catch (insertErr) {
          const msg = insertErr instanceof Error ? insertErr.message : String(insertErr);
          lastInsertError = msg;

          if (/UNIQUE/i.test(msg)) {
            if (/idempotency_key/i.test(msg)) {
              const existByKey = await db
                .prepare(`SELECT * FROM withdrawal_requests WHERE idempotency_key = ? LIMIT 1`)
                .bind(idempotencyKey)
                .first<WithdrawalRequestRow>();
              if (existByKey) {
                return NextResponse.json(
                  {
                    success: true,
                    duplicate: true,
                    item: toWithdrawalPublicItem(existByKey),
                    message: `이미 접수된 요청입니다. (신청번호: ${existByKey.request_no})`,
                  },
                  { status: 200, headers: NO_STORE },
                );
              }
            }
            if (/withdrawal_requests\.email/i.test(msg) || /idx_wd_one_active/i.test(msg)) {
              return NextResponse.json(
                {
                  success: false,
                  code: 'ACTIVE_REQUEST_EXISTS',
                  error: '이미 처리 중인 출금 신청건이 있습니다. 완료·반려·취소 후 다시 신청해 주세요.',
                },
                { status: 409, headers: NO_STORE },
              );
            }
            if (/request_no/i.test(msg)) {
              continue;
            }
          }
          throw insertErr;
        }
      }

      if (!createdRow) {
        return NextResponse.json(
          {
            success: false,
            error: lastInsertError || '출금 신청번호 발급에 실패했습니다. 다시 시도해 주세요.',
          },
          { status: 500, headers: NO_STORE },
        );
      }

      await recordWithdrawalAuditLog(db, {
        requestId: createdRow.id,
        requestNo: createdRow.request_no,
        action: 'REQUEST_CREATE',
        ctx,
        reason: '저자 수익 엔스 현금 출금 신청',
        meta: {
          amountEns: createdRow.amount_ens,
          bankName: createdRow.bank_name,
        },
      });

      await sendWithdrawalNotice(
        db,
        user.email,
        `[출금 신청 접수] 신청번호 ${createdRow.request_no} (${createdRow.amount_ens.toLocaleString()}엔스)가 접수되었습니다. 관리자 확인 승인 시 수익 엔스가 차감되며, 처리 결과는 쪽지로 안내드립니다.`,
        'SYSTEM',
      );

      return NextResponse.json(
        {
          success: true,
          item: toWithdrawalPublicItem(createdRow),
          message: `출금 신청이 접수되었습니다. (신청번호: ${createdRow.request_no})`,
        },
        { status: 201, headers: NO_STORE },
      );
    }

    if (action === 'CANCEL') {
      const requestId = Math.trunc(Number(body.requestId));
      if (!Number.isFinite(requestId) || requestId <= 0) {
        return NextResponse.json(
          { success: false, error: '취소할 신청 ID가 올바르지 않습니다.' },
          { status: 400, headers: NO_STORE },
        );
      }

      const upd = await db
        .prepare(
          `UPDATE withdrawal_requests
           SET status = 'CANCELED',
               canceled_at = datetime('now'),
               updated_at = datetime('now')
           WHERE id = ? AND email = ? AND status = 'REQUESTED'`,
        )
        .bind(requestId, user.email)
        .run();

      if ((upd.meta?.changes ?? 0) === 0) {
        const existing = await db
          .prepare(`SELECT id, status FROM withdrawal_requests WHERE id = ? AND email = ? LIMIT 1`)
          .bind(requestId, user.email)
          .first<{ id: number; status: string }>();

        if (!existing) {
          return NextResponse.json(
            { success: false, error: '해당 출금 신청건을 찾을 수 없습니다.' },
            { status: 404, headers: NO_STORE },
          );
        }
        return NextResponse.json(
          {
            success: false,
            error: '신청 대기(REQUESTED) 상태에서만 본인이 취소할 수 있습니다.',
          },
          { status: 409, headers: NO_STORE },
        );
      }

      const updatedRow = await db
        .prepare(`SELECT * FROM withdrawal_requests WHERE id = ? LIMIT 1`)
        .bind(requestId)
        .first<WithdrawalRequestRow>();

      if (updatedRow) {
        await recordWithdrawalAuditLog(db, {
          requestId: updatedRow.id,
          requestNo: updatedRow.request_no,
          action: 'REQUEST_CANCEL',
          ctx,
          reason: '신청자 본인 취소',
        });

        await sendWithdrawalNotice(
          db,
          user.email,
          `[출금 신청 취소] 신청번호 ${updatedRow.request_no} (${updatedRow.amount_ens.toLocaleString()}엔스)가 본인 요청으로 취소되었습니다.`,
          'SYSTEM',
        );
      }

      return NextResponse.json(
        {
          success: true,
          item: updatedRow ? toWithdrawalPublicItem(updatedRow) : null,
          message: '출금 신청이 취소되었습니다.',
        },
        { status: 200, headers: NO_STORE },
      );
    }

    return NextResponse.json(
      { success: false, error: '지원하지 않는 action입니다.' },
      { status: 400, headers: NO_STORE },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '출금 요청 처리 오류' },
      { status: 500, headers: NO_STORE },
    );
  }
}