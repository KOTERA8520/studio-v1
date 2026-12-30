import { NextRequest, NextResponse } from 'next/server';
import {
  getD1Database,
  verifyChairmanReauthPasscode,
  verifyChairmanRequest,
} from '@/lib/ensPoints';
import {
  WITHDRAWAL_STATUS_LABELS,
  type WithdrawalAuditLogRow,
  type WithdrawalRequestRow,
  approveAndDeductWithdrawal,
  decryptWithdrawalPii,
  ensureWithdrawalSchema,
  extractAuditContext,
  formatRrnWithHyphen,
  getKstDateInfo,
  getWithdrawalTaxSettings,
  isWithdrawalStatus,
  recordWithdrawalAuditLog,
  sendWithdrawalNotice,
  toWithdrawalPublicItem,
} from '@/lib/withdrawals';

export const runtime = 'edge';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
};

function sanitizeCsvFormula(raw: string): string {
  const s = String(raw ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

function escapeCsvCell(value: unknown): string {
  const text = sanitizeCsvFormula(value === null || value === undefined ? '' : String(value));
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function formatRatePercentFromBps(bps: number | null): string {
  if (bps === null || bps === undefined || !Number.isFinite(bps)) return '';
  return (bps / 100).toFixed(2).replace(/\.00$/, '');
}

function buildCsvRowsHeader(): string[] {
  return [
    '신청번호',
    '상태',
    '지급일(KST)',
    '지급연도구분',
    '승인일(KST)',
    '신청일(KST)',
    '이메일',
    '예금주성명',
    '주민등록번호',
    '연락처',
    '은행명',
    '계좌번호',
    '세전금액(원)',
    '세율규칙버전',
    '소득세율(%)',
    '지방소득세율(%)',
    '소득세(원)',
    '지방소득세(원)',
    '실지급액(원)',
    '협회이체수수료(원)',
    '이체확인증번호',
    '관리자메모',
  ];
}

function classifyTaxPeriodLabel(paidAt: string | null): string {
  if (!paidAt) return '미지급';
  const datePart = String(paidAt).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return '미지급';
  return datePart >= '2027-01-01' ? '2027년이후지급분' : '2026년이전지급분';
}

function getHeaderPasscode(req: NextRequest, body?: Record<string, unknown>): string {
  const fromBody = body ? String(body.passcode || '').trim() : '';
  const fromHeader = String(req.headers.get('x-chairman-passcode') || '').trim();
  return fromBody || fromHeader;
}

export async function GET(req: NextRequest) {
  try {
    const isAdmin = await verifyChairmanRequest(req, getHeaderPasscode(req));
    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: '협회장님 인증이 필요합니다.' },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    await ensureWithdrawalSchema(db);

    const statusParam = String(req.nextUrl.searchParams.get('status') || 'ALL')
      .trim()
      .toUpperCase();
    const q = String(req.nextUrl.searchParams.get('q') || '').trim().toLowerCase();
    const detailId = Math.trunc(Number(req.nextUrl.searchParams.get('detailId') || 0));

    const conditions: string[] = [];
    const binds: unknown[] = [];

    if (statusParam !== 'ALL' && isWithdrawalStatus(statusParam)) {
      conditions.push('status = ?');
      binds.push(statusParam);
    }
    if (q) {
      conditions.push('(LOWER(email) LIKE ? OR LOWER(request_no) LIKE ? OR LOWER(nickname) LIKE ?)');
      const like = `%${q}%`;
      binds.push(like, like, like);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const listRes = await db
      .prepare(
        `SELECT *
         FROM withdrawal_requests
         ${whereSql}
         ORDER BY id DESC
         LIMIT 200`,
      )
      .bind(...binds)
      .all<WithdrawalRequestRow>();

    const summaryRes = await db
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'REQUESTED' THEN 1 ELSE 0 END) AS requested_count,
           SUM(CASE WHEN status = 'REQUESTED' THEN amount_ens ELSE 0 END) AS requested_ens,
           SUM(CASE WHEN status = 'APPROVED_DEDUCTED' THEN 1 ELSE 0 END) AS approved_count,
           SUM(CASE WHEN status = 'APPROVED_DEDUCTED' THEN amount_ens ELSE 0 END) AS approved_ens,
           SUM(CASE WHEN status = 'PAID' THEN 1 ELSE 0 END) AS paid_count,
           SUM(CASE WHEN status = 'PAID' THEN COALESCE(net_payout_krw, amount_ens) ELSE 0 END) AS paid_net_krw,
           SUM(CASE WHEN status IN ('APPROVED_DEDUCTED', 'PAID') THEN transfer_fee_krw ELSE 0 END) AS total_fee_krw
         FROM withdrawal_requests`,
      )
      .first<{
        requested_count: number | null;
        requested_ens: number | null;
        approved_count: number | null;
        approved_ens: number | null;
        paid_count: number | null;
        paid_net_krw: number | null;
        total_fee_krw: number | null;
      }>();

    let auditLogs: WithdrawalAuditLogRow[] = [];
    if (Number.isFinite(detailId) && detailId > 0) {
      const logRes = await db
        .prepare(
          `SELECT id, request_id, request_no, action, actor_email, reason, meta_json, ip_address, user_agent, created_at
           FROM withdrawal_audit_logs
           WHERE request_id = ?
           ORDER BY id DESC
           LIMIT 50`,
        )
        .bind(detailId)
        .all<WithdrawalAuditLogRow>();
      auditLogs = logRes.results || [];
    }

    const taxSettings = await getWithdrawalTaxSettings(db);

    return NextResponse.json(
      {
        success: true,
        summary: {
          requestedCount: Number(summaryRes?.requested_count || 0),
          requestedEns: Number(summaryRes?.requested_ens || 0),
          approvedCount: Number(summaryRes?.approved_count || 0),
          approvedEns: Number(summaryRes?.approved_ens || 0),
          paidCount: Number(summaryRes?.paid_count || 0),
          paidNetKrw: Number(summaryRes?.paid_net_krw || 0),
          totalFeeKrw: Number(summaryRes?.total_fee_krw || 0),
        },
        taxSettings: {
          ruleVersion: taxSettings.rule_version,
          incomeTaxRateBps: taxSettings.income_tax_rate_bps,
          localTaxRateBps: taxSettings.local_tax_rate_bps,
          transferFeeKrw: taxSettings.transfer_fee_krw,
          effectiveFromPaidDate: taxSettings.effective_from_paid_date,
          taxNote: taxSettings.tax_note,
          updatedBy: taxSettings.updated_by,
          updatedAt: taxSettings.updated_at,
        },
        items: (listRes.results || []).map(toWithdrawalPublicItem),
        auditLogs,
      },
      { status: 200, headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '정산 목록 조회 오류' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const isAdmin = await verifyChairmanRequest(req, getHeaderPasscode(req, body));
    if (!isAdmin) {
      return NextResponse.json(
        { success: false, error: '협회장님 인증이 필요합니다.' },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const db = getD1Database(req);
    if (!db) {
      return NextResponse.json(
        { success: false, error: 'D1 데이터베이스(DB) 바인딩이 연결되지 않았습니다.' },
        { status: 500, headers: NO_STORE_HEADERS },
      );
    }

    await ensureWithdrawalSchema(db);
    const ctx = extractAuditContext(req, 'CHAIRMAN');
    const action = String(body.action || '').trim().toUpperCase();

    if (action === 'APPROVE') {
      const requestId = Math.trunc(Number(body.requestId));
      if (!Number.isFinite(requestId) || requestId <= 0) {
        return NextResponse.json(
          { success: false, error: '유효한 출금 신청 ID가 필요합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      const adminMemo = String(body.adminMemo || '').trim();
      const approved = await approveAndDeductWithdrawal(db, requestId, ctx, adminMemo);
      if (!approved.ok) {
        return NextResponse.json(
          { success: false, error: approved.error },
          { status: approved.status, headers: NO_STORE_HEADERS },
        );
      }
      return NextResponse.json(
        {
          success: true,
          item: toWithdrawalPublicItem(approved.row),
          earnedAfter: approved.earnedAfter,
          message: `${approved.row.request_no} 승인 및 수익 엔스 ${approved.row.amount_ens.toLocaleString()}엔스 차감 완료`,
        },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    if (action === 'REJECT') {
      const requestId = Math.trunc(Number(body.requestId));
      const rejectReason = String(body.rejectReason || '').trim().slice(0, 300);
      if (!Number.isFinite(requestId) || requestId <= 0) {
        return NextResponse.json(
          { success: false, error: '유효한 출금 신청 ID가 필요합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      if (rejectReason.length < 2) {
        return NextResponse.json(
          { success: false, error: '반려 사유를 2자 이상 입력해 주세요.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }

      const upd = await db
        .prepare(
          `UPDATE withdrawal_requests
           SET status = 'REJECTED',
               rejected_at = datetime('now'),
               rejected_by = ?,
               reject_reason = ?,
               updated_at = datetime('now')
           WHERE id = ? AND status = 'REQUESTED'`,
        )
        .bind(ctx.actorEmail, rejectReason, requestId)
        .run();

      if ((upd.meta?.changes ?? 0) === 0) {
        const existing = await db
          .prepare(`SELECT status FROM withdrawal_requests WHERE id = ? LIMIT 1`)
          .bind(requestId)
          .first<{ status: string }>();
        if (!existing) {
          return NextResponse.json(
            { success: false, error: '해당 출금 신청건을 찾을 수 없습니다.' },
            { status: 404, headers: NO_STORE_HEADERS },
          );
        }
        return NextResponse.json(
          { success: false, error: '신청 대기(REQUESTED) 상태에서만 반려할 수 있습니다.' },
          { status: 409, headers: NO_STORE_HEADERS },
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
          action: 'REJECT',
          ctx,
          reason: rejectReason,
        });

        await sendWithdrawalNotice(
          db,
          updatedRow.email,
          `[출금 반려] 신청번호 ${updatedRow.request_no} (${updatedRow.amount_ens.toLocaleString()}엔스)가 반려되었습니다. 사유: ${rejectReason} (수익 엔스는 차감되지 않았습니다.)`,
          ctx.actorEmail,
        );
      }

      return NextResponse.json(
        {
          success: true,
          item: updatedRow ? toWithdrawalPublicItem(updatedRow) : null,
          message: '출금 신청이 반려되었습니다.',
        },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    if (action === 'MARK_PAID') {
      const requestId = Math.trunc(Number(body.requestId));
      const transferRef = String(body.transferRef || '').trim().slice(0, 100);
      const rawPaidDate = String(body.paidDate || '').trim();
      const adminMemo = String(body.adminMemo || '').trim().slice(0, 300);

      if (!Number.isFinite(requestId) || requestId <= 0) {
        return NextResponse.json(
          { success: false, error: '유효한 출금 신청 ID가 필요합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      if (transferRef.length < 2) {
        return NextResponse.json(
          { success: false, error: '이체확인증 번호(또는 거래 참조번호)를 입력해 주세요.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }

      const nowKst = getKstDateInfo();
      let paidAtValue = nowKst.isoDateTime;
      if (rawPaidDate) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(rawPaidDate)) {
          return NextResponse.json(
            { success: false, error: '지급일 형식은 YYYY-MM-DD 여야 합니다.' },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        paidAtValue = `${rawPaidDate} ${nowKst.isoDateTime.slice(11)}`;
      }

      const upd = await db
        .prepare(
          `UPDATE withdrawal_requests
           SET status = 'PAID',
               paid_at = ?,
               paid_by = ?,
               transfer_ref = ?,
               admin_memo = CASE WHEN ? != '' THEN ? ELSE admin_memo END,
               updated_at = datetime('now')
           WHERE id = ? AND status = 'APPROVED_DEDUCTED'`,
        )
        .bind(paidAtValue, ctx.actorEmail, transferRef, adminMemo, adminMemo, requestId)
        .run();

      if ((upd.meta?.changes ?? 0) === 0) {
        const existing = await db
          .prepare(`SELECT status FROM withdrawal_requests WHERE id = ? LIMIT 1`)
          .bind(requestId)
          .first<{ status: string }>();
        if (!existing) {
          return NextResponse.json(
            { success: false, error: '해당 출금 신청건을 찾을 수 없습니다.' },
            { status: 404, headers: NO_STORE_HEADERS },
          );
        }
        return NextResponse.json(
          { success: false, error: '승인·차감 완료(APPROVED_DEDUCTED) 상태에서만 지급 완료 처리할 수 있습니다.' },
          { status: 409, headers: NO_STORE_HEADERS },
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
          action: 'MARK_PAID',
          ctx,
          reason: adminMemo || '계좌 이체 완료 확인',
          meta: {
            paidAt: paidAtValue,
            transferRef,
            netPayoutKrw: updatedRow.net_payout_krw ?? updatedRow.amount_ens,
            transferFeeKrw: updatedRow.transfer_fee_krw,
          },
        });

        const paidGross = updatedRow.gross_krw ?? updatedRow.amount_ens;
        const paidTax = (updatedRow.income_tax_krw ?? 0) + (updatedRow.local_tax_krw ?? 0);
        const paidNet = updatedRow.net_payout_krw ?? Math.max(0, paidGross - paidTax);
        await sendWithdrawalNotice(
          db,
          updatedRow.email,
          `[지급 완료] 신청번호 ${updatedRow.request_no} 계좌 이체가 완료되었습니다. (세전 ${paidGross.toLocaleString()}원 / 원천징수 -${paidTax.toLocaleString()}원 / 실입금액 ${paidNet.toLocaleString()}원 / 지급일: ${paidAtValue.slice(0, 10)} / 참조번호: ${transferRef})`,
          ctx.actorEmail,
        );
      }

      return NextResponse.json(
        {
          success: true,
          item: updatedRow ? toWithdrawalPublicItem(updatedRow) : null,
          message: `지급 완료(PAID) 처리되었습니다. (${updatedRow?.request_no || ''})`,
        },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    if (action === 'REVEAL_PII') {
      const requestId = Math.trunc(Number(body.requestId));
      const reauthPasscode = String(body.reauthPasscode || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 200);

      if (!Number.isFinite(requestId) || requestId <= 0) {
        return NextResponse.json(
          { success: false, error: '유효한 출금 신청 ID가 필요합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      if (reason.length < 2) {
        return NextResponse.json(
          { success: false, error: '원문 열람 사유를 2자 이상 입력해 주세요.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }

      const reauthOk = await verifyChairmanReauthPasscode(req, reauthPasscode);
      if (!reauthOk) {
        await recordWithdrawalAuditLog(db, {
          requestId,
          action: 'REVEAL_PII_DENIED',
          ctx,
          reason: `재인증 실패: ${reason}`,
        });
        return NextResponse.json(
          { success: false, error: '재인증 비밀번호가 일치하지 않습니다.' },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }

      const row = await db
        .prepare(`SELECT * FROM withdrawal_requests WHERE id = ? LIMIT 1`)
        .bind(requestId)
        .first<WithdrawalRequestRow>();
      if (!row) {
        return NextResponse.json(
          { success: false, error: '해당 출금 신청건을 찾을 수 없습니다.' },
          { status: 404, headers: NO_STORE_HEADERS },
        );
      }
      if (row.rrn_enc === '__PURGED__') {
        return NextResponse.json(
          { success: false, error: '세무 신고 완료 후 민감 개인정보 원문이 이미 영구 파기된 건입니다.' },
          { status: 410, headers: NO_STORE_HEADERS },
        );
      }

      let holderName = '';
      let rrnDigits = '';
      let phoneDigits = '';
      let accountNumberDigits = '';
      try {
        [holderName, rrnDigits, phoneDigits, accountNumberDigits] = await Promise.all([
          decryptWithdrawalPii(req, row.holder_name_enc),
          decryptWithdrawalPii(req, row.rrn_enc),
          decryptWithdrawalPii(req, row.phone_enc),
          decryptWithdrawalPii(req, row.account_number_enc),
        ]);
      } catch (decErr) {
        return NextResponse.json(
          {
            success: false,
            error:
              decErr instanceof Error
                ? decErr.message
                : '암호문 복호화에 실패했습니다. WITHDRAWAL_ENC_KEY를 확인해 주세요.',
          },
          { status: 500, headers: NO_STORE_HEADERS },
        );
      }

      // 개인정보 평문은 감사로그에 절대 기록하지 않음
      await recordWithdrawalAuditLog(db, {
        requestId: row.id,
        requestNo: row.request_no,
        action: 'REVEAL_PII',
        ctx,
        reason,
      });

      return NextResponse.json(
        {
          success: true,
          requestNo: row.request_no,
          pii: {
            holderName,
            rrn: formatRrnWithHyphen(rrnDigits),
            phone: phoneDigits,
            bankName: row.bank_name,
            accountNumber: accountNumberDigits,
          },
        },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    if (action === 'UPDATE_TAX_SETTINGS') {
      const ruleVersion = String(body.ruleVersion || '').trim().slice(0, 40);
      const rawIncomePct = Number(body.incomeTaxRatePercent);
      const rawLocalPct = Number(body.localTaxRatePercent);
      const transferFeeKrw = Math.trunc(Number(body.transferFeeKrw));
      const effectiveFromPaidDate = String(body.effectiveFromPaidDate || '2027-01-01').trim();
      const taxNote = String(body.taxNote || '').trim().slice(0, 200);

      if (!ruleVersion) {
        return NextResponse.json(
          { success: false, error: '세율 규칙 버전명을 입력해 주세요.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      if (!Number.isFinite(rawIncomePct) || rawIncomePct < 0 || rawIncomePct > 50) {
        return NextResponse.json(
          { success: false, error: '소득세율(%)은 0~50 사이 숫자여야 합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      if (!Number.isFinite(rawLocalPct) || rawLocalPct < 0 || rawLocalPct > 10) {
        return NextResponse.json(
          { success: false, error: '지방소득세율(%)은 0~10 사이 숫자여야 합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      if (!Number.isFinite(transferFeeKrw) || transferFeeKrw < 0 || transferFeeKrw > 10000) {
        return NextResponse.json(
          { success: false, error: '건당 이체수수료(원)는 0~10,000원 사이 정수여야 합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveFromPaidDate)) {
        return NextResponse.json(
          { success: false, error: '적용 기준 지급일 형식은 YYYY-MM-DD 여야 합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }

      const incomeTaxRateBps = Math.round(rawIncomePct * 100);
      const localTaxRateBps = Math.round(rawLocalPct * 100);

      await db
        .prepare(
          `UPDATE withdrawal_tax_settings
           SET rule_version = ?,
               income_tax_rate_bps = ?,
               local_tax_rate_bps = ?,
               transfer_fee_krw = ?,
               effective_from_paid_date = ?,
               tax_note = ?,
               updated_by = ?,
               updated_at = datetime('now')
           WHERE id = 1`,
        )
        .bind(
          ruleVersion,
          incomeTaxRateBps,
          localTaxRateBps,
          transferFeeKrw,
          effectiveFromPaidDate,
          taxNote,
          ctx.actorEmail,
        )
        .run();

      await recordWithdrawalAuditLog(db, {
        requestId: null,
        requestNo: null,
        action: 'UPDATE_TAX_SETTINGS',
        ctx,
        reason: taxNote || '세율/수수료 설정 변경',
        meta: {
          ruleVersion,
          incomeTaxRateBps,
          localTaxRateBps,
          transferFeeKrw,
          effectiveFromPaidDate,
        },
      });

      const updated = await getWithdrawalTaxSettings(db);
      return NextResponse.json(
        {
          success: true,
          taxSettings: {
            ruleVersion: updated.rule_version,
            incomeTaxRateBps: updated.income_tax_rate_bps,
            localTaxRateBps: updated.local_tax_rate_bps,
            transferFeeKrw: updated.transfer_fee_krw,
            effectiveFromPaidDate: updated.effective_from_paid_date,
            taxNote: updated.tax_note,
            updatedBy: updated.updated_by,
            updatedAt: updated.updated_at,
          },
          message: '세율 및 수수료 설정이 저장되었습니다.',
        },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    if (action === 'EXPORT_CSV') {
      const statusFilter = String(body.status || 'PAID').trim().toUpperCase();
      const periodFilter = String(body.period || 'ALL').trim().toUpperCase();
      const fromDate = String(body.fromDate || '').trim();
      const toDate = String(body.toDate || '').trim();
      const includeUnmasked = Boolean(body.includeUnmasked);

      if (includeUnmasked) {
        const reauthPasscode = String(body.reauthPasscode || '').trim();
        const reason = String(body.reason || '').trim().slice(0, 200);
        if (reason.length < 2) {
          return NextResponse.json(
            { success: false, error: '원문 포함 CSV 다운로드 사유를 2자 이상 입력해 주세요.' },
            { status: 400, headers: NO_STORE_HEADERS },
          );
        }
        const reauthOk = await verifyChairmanReauthPasscode(req, reauthPasscode);
        if (!reauthOk) {
          await recordWithdrawalAuditLog(db, {
            requestId: null,
            action: 'EXPORT_UNMASKED_CSV_DENIED',
            ctx,
            reason: `재인증 실패: ${reason}`,
          });
          return NextResponse.json(
            { success: false, error: '재인증 비밀번호가 일치하지 않습니다.' },
            { status: 403, headers: NO_STORE_HEADERS },
          );
        }
      }

      const conditions: string[] = [];
      const binds: unknown[] = [];

      if (statusFilter !== 'ALL' && isWithdrawalStatus(statusFilter)) {
        conditions.push('status = ?');
        binds.push(statusFilter);
      }
      if (periodFilter === 'PRE_2027') {
        conditions.push("paid_at IS NOT NULL AND substr(paid_at, 1, 10) < '2027-01-01'");
      } else if (periodFilter === 'FROM_2027') {
        conditions.push("paid_at IS NOT NULL AND substr(paid_at, 1, 10) >= '2027-01-01'");
      }
      if (fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
        conditions.push('substr(COALESCE(paid_at, approved_at, requested_at), 1, 10) >= ?');
        binds.push(fromDate);
      }
      if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
        conditions.push('substr(COALESCE(paid_at, approved_at, requested_at), 1, 10) <= ?');
        binds.push(toDate);
      }

      const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const exportRes = await db
        .prepare(
          `SELECT *
           FROM withdrawal_requests
           ${whereSql}
           ORDER BY COALESCE(paid_at, approved_at, requested_at) ASC, id ASC`,
        )
        .bind(...binds)
        .all<WithdrawalRequestRow>();

      const rows = exportRes.results || [];
      const csvLines: string[] = [buildCsvRowsHeader().map(escapeCsvCell).join(',')];

      for (const r of rows) {
        let holderName = r.holder_name_masked;
        let rrn = r.rrn_masked;
        let phone = r.phone_masked;
        let accountNumber = r.account_number_masked;

        if (includeUnmasked) {
          if (r.rrn_enc === '__PURGED__') {
            holderName = `${r.holder_name_masked}(파기됨)`;
            rrn = `${r.rrn_masked}(파기됨)`;
            phone = `${r.phone_masked}(파기됨)`;
            accountNumber = `${r.account_number_masked}(파기됨)`;
          } else {
            const [decName, decRrn, decPhone, decAcc] = await Promise.all([
              decryptWithdrawalPii(req, r.holder_name_enc),
              decryptWithdrawalPii(req, r.rrn_enc),
              decryptWithdrawalPii(req, r.phone_enc),
              decryptWithdrawalPii(req, r.account_number_enc),
            ]);
            holderName = decName;
            rrn = formatRrnWithHyphen(decRrn);
            phone = decPhone;
            accountNumber = decAcc;
          }
        }

        csvLines.push(
          [
            r.request_no,
            WITHDRAWAL_STATUS_LABELS[r.status] || r.status,
            r.paid_at ? r.paid_at.slice(0, 10) : '',
            classifyTaxPeriodLabel(r.paid_at),
            r.approved_at ? r.approved_at.slice(0, 16) : '',
            r.requested_at ? r.requested_at.slice(0, 16) : '',
            r.email,
            holderName,
            rrn,
            phone,
            r.bank_name,
            accountNumber,
            r.gross_krw ?? r.amount_ens,
            r.tax_rule_version ?? '',
            formatRatePercentFromBps(r.income_tax_rate_bps),
            formatRatePercentFromBps(r.local_tax_rate_bps),
            r.income_tax_krw ?? 0,
            r.local_tax_krw ?? 0,
            r.net_payout_krw ?? r.amount_ens,
            r.transfer_fee_krw,
            r.transfer_ref ?? '',
            r.admin_memo ?? '',
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }

      await recordWithdrawalAuditLog(db, {
        requestId: null,
        action: includeUnmasked ? 'EXPORT_UNMASKED_CSV' : 'EXPORT_MASKED_CSV',
        ctx,
        reason: String(body.reason || (includeUnmasked ? '기장세무사 제출용 원문 내보내기' : '정산 내역 마스킹 내보내기')).slice(0, 200),
        meta: {
          rowCount: rows.length,
          statusFilter,
          periodFilter,
          fromDate,
          toDate,
          includeUnmasked,
        },
      });

      const bom = '\uFEFF';
      const csvBody = bom + csvLines.join('\r\n');
      const { yyyymmdd } = getKstDateInfo();
      const scopeTag =
        periodFilter === 'FROM_2027'
          ? 'from2027'
          : periodFilter === 'PRE_2027'
            ? 'pre2027'
            : 'all';
      const maskTag = includeUnmasked ? 'unmasked' : 'masked';
      const fileName = `nstudio_author_settlement_${scopeTag}_${maskTag}_${yyyymmdd}.csv`;

      return new NextResponse(csvBody, {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${fileName}"`,
        },
      });
    }

    if (action === 'PURGE_PII') {
      const mode = String(body.mode || 'SINGLE').trim().toUpperCase();
      const reauthPasscode = String(body.reauthPasscode || '').trim();
      const reason = String(body.reason || '').trim().slice(0, 200);

      if (reason.length < 2) {
        return NextResponse.json(
          { success: false, error: '민감 개인정보 파기 사유를 2자 이상 입력해 주세요.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }
      const reauthOk = await verifyChairmanReauthPasscode(req, reauthPasscode);
      if (!reauthOk) {
        await recordWithdrawalAuditLog(db, {
          requestId: mode === 'SINGLE' ? Math.trunc(Number(body.requestId)) || null : null,
          action: 'PURGE_PII_DENIED',
          ctx,
          reason: `재인증 실패: ${reason}`,
        });
        return NextResponse.json(
          { success: false, error: '재인증 비밀번호가 일치하지 않습니다.' },
          { status: 403, headers: NO_STORE_HEADERS },
        );
      }

      if (mode === 'ALL_PAID') {
        const updAll = await db
          .prepare(
            `UPDATE withdrawal_requests
             SET holder_name_enc = '__PURGED__',
                 rrn_enc = '__PURGED__',
                 phone_enc = '__PURGED__',
                 account_number_enc = '__PURGED__',
                 updated_at = datetime('now')
             WHERE status = 'PAID' AND rrn_enc != '__PURGED__'`,
          )
          .run();
        const purgedCount = updAll.meta?.changes ?? 0;
        await recordWithdrawalAuditLog(db, {
          requestId: null,
          requestNo: null,
          action: 'PURGE_PII_ALL_PAID',
          ctx,
          reason,
          meta: { purgedCount },
        });
        return NextResponse.json(
          {
            success: true,
            purgedCount,
            message: `지급 완료(PAID) ${purgedCount}건의 민감 개인정보 원문을 영구 파기했습니다. (정산 원장·마스킹 기록은 보존됨)`,
          },
          { status: 200, headers: NO_STORE_HEADERS },
        );
      }

      const requestId = Math.trunc(Number(body.requestId));
      if (!Number.isFinite(requestId) || requestId <= 0) {
        return NextResponse.json(
          { success: false, error: '유효한 출금 신청 ID가 필요합니다.' },
          { status: 400, headers: NO_STORE_HEADERS },
        );
      }

      const upd = await db
        .prepare(
          `UPDATE withdrawal_requests
           SET holder_name_enc = '__PURGED__',
               rrn_enc = '__PURGED__',
               phone_enc = '__PURGED__',
               account_number_enc = '__PURGED__',
               updated_at = datetime('now')
           WHERE id = ? AND status = 'PAID' AND rrn_enc != '__PURGED__'`,
        )
        .bind(requestId)
        .run();

      if ((upd.meta?.changes ?? 0) === 0) {
        const existing = await db
          .prepare(`SELECT status, rrn_enc FROM withdrawal_requests WHERE id = ? LIMIT 1`)
          .bind(requestId)
          .first<{ status: string; rrn_enc: string }>();
        if (!existing) {
          return NextResponse.json(
            { success: false, error: '해당 출금 신청건을 찾을 수 없습니다.' },
            { status: 404, headers: NO_STORE_HEADERS },
          );
        }
        if (existing.rrn_enc === '__PURGED__') {
          return NextResponse.json(
            { success: false, error: '이미 원문이 파기된 건입니다.' },
            { status: 409, headers: NO_STORE_HEADERS },
          );
        }
        return NextResponse.json(
          { success: false, error: '지급 완료(PAID) 상태인 건만 민감 개인정보를 파기할 수 있습니다.' },
          { status: 409, headers: NO_STORE_HEADERS },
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
          action: 'PURGE_PII',
          ctx,
          reason,
        });
      }

      return NextResponse.json(
        {
          success: true,
          item: updatedRow ? toWithdrawalPublicItem(updatedRow) : null,
          message: `${updatedRow?.request_no || ''} 민감 개인정보 원문이 영구 파기되었습니다.`,
        },
        { status: 200, headers: NO_STORE_HEADERS },
      );
    }

    return NextResponse.json(
      { success: false, error: '지원하지 않는 action입니다.' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : '정산 관리자 처리 오류' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}