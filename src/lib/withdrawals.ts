import type { NextRequest } from 'next/server';
import {
  type D1DatabaseLike,
  readEnvString,
} from '@/lib/ensPoints';

export const WITHDRAWAL_MIN_ENS = 10_000;
export const WITHDRAWAL_UNIT_ENS = 10_000;
export const WITHDRAWAL_DEFAULT_TRANSFER_FEE_KRW = 500;
export const WITHDRAWAL_PRIVACY_CONSENT_VERSION = 'v1';

export const WITHDRAWAL_STATUSES = [
  'REQUESTED',
  'APPROVED_DEDUCTED',
  'PAID',
  'REJECTED',
  'CANCELED',
] as const;

export type WithdrawalStatus = (typeof WITHDRAWAL_STATUSES)[number];

export const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalStatus, string> = {
  REQUESTED: '신청 대기',
  APPROVED_DEDUCTED: '승인·차감 완료',
  PAID: '지급 완료',
  REJECTED: '반려',
  CANCELED: '신청 취소',
};

export const ALLOWED_STATUS_TRANSITIONS: Record<WithdrawalStatus, readonly WithdrawalStatus[]> = {
  REQUESTED: ['APPROVED_DEDUCTED', 'REJECTED', 'CANCELED'],
  APPROVED_DEDUCTED: ['PAID'],
  PAID: [],
  REJECTED: [],
  CANCELED: [],
};

export function isWithdrawalStatus(value: string): value is WithdrawalStatus {
  return (WITHDRAWAL_STATUSES as readonly string[]).includes(value);
}

export function canTransitionWithdrawalStatus(
  from: WithdrawalStatus,
  to: WithdrawalStatus,
): boolean {
  return ALLOWED_STATUS_TRANSITIONS[from].includes(to);
}

export interface WithdrawalRequestRow {
  id: number;
  request_no: string;
  idempotency_key: string;
  email: string;
  nickname: string;
  amount_ens: number;
  status: WithdrawalStatus;
  holder_name_enc: string;
  holder_name_masked: string;
  rrn_enc: string;
  rrn_masked: string;
  rrn_hmac: string;
  phone_enc: string;
  phone_masked: string;
  bank_name: string;
  account_number_enc: string;
  account_number_masked: string;
  account_holder_match: number;
  privacy_consent_at: string;
  privacy_consent_version: string;
  gross_krw: number | null;
  transfer_fee_krw: number;
  tax_rule_version: string | null;
  income_tax_rate_bps: number | null;
  local_tax_rate_bps: number | null;
  income_tax_krw: number | null;
  local_tax_krw: number | null;
  net_payout_krw: number | null;
  requested_at: string;
  approved_at: string | null;
  approved_by: string | null;
  paid_at: string | null;
  paid_by: string | null;
  transfer_ref: string | null;
  rejected_at: string | null;
  rejected_by: string | null;
  reject_reason: string | null;
  canceled_at: string | null;
  admin_memo: string | null;
  updated_at: string;
}

export interface WithdrawalPublicItem {
  id: number;
  requestNo: string;
  email: string;
  nickname: string;
  amountEns: number;
  status: WithdrawalStatus;
  statusLabel: string;
  holderNameMasked: string;
  rrnMasked: string;
  phoneMasked: string;
  bankName: string;
  accountNumberMasked: string;
  grossKrw: number | null;
  transferFeeKrw: number;
  taxRuleVersion: string | null;
  incomeTaxRateBps: number | null;
  localTaxRateBps: number | null;
  incomeTaxKrw: number | null;
  localTaxKrw: number | null;
  netPayoutKrw: number | null;
  requestedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  paidAt: string | null;
  paidBy: string | null;
  transferRef: string | null;
  rejectedAt: string | null;
  rejectedBy: string | null;
  rejectReason: string | null;
  canceledAt: string | null;
  adminMemo: string | null;
  piiPurged: boolean;
  updatedAt: string;
}

export interface WithdrawalTaxSettingsRow {
  id: number;
  rule_version: string;
  income_tax_rate_bps: number;
  local_tax_rate_bps: number;
  transfer_fee_krw: number;
  effective_from_paid_date: string;
  tax_note: string;
  updated_by: string;
  updated_at: string;
}

export interface WithdrawalAuditLogRow {
  id: number;
  request_id: number | null;
  request_no: string | null;
  action: string;
  actor_email: string;
  reason: string;
  meta_json: string;
  ip_address: string;
  user_agent: string;
  created_at: string;
}

export interface NormalizedWithdrawalInput {
  amountEns: number;
  holderName: string;
  rrnDigits: string;
  phoneDigits: string;
  bankName: string;
  accountNumberDigits: string;
  accountHolderMatch: boolean;
  privacyConsent: boolean;
}

export interface WithdrawalSettlementCalc {
  grossKrw: number;
  transferFeeKrw: number;
  taxRuleVersion: string;
  incomeTaxRateBps: number;
  localTaxRateBps: number;
  incomeTaxKrw: number;
  localTaxKrw: number;
  netPayoutKrw: number;
}

export interface AuditContext {
  actorEmail: string;
  ipAddress: string;
  userAgent: string;
}

export function extractAuditContext(req: NextRequest, actorEmail: string): AuditContext {
  const cfIp = String(req.headers.get('cf-connecting-ip') || '').trim();
  const forwarded = String(req.headers.get('x-forwarded-for') || '')
    .split(',')[0]
    ?.trim();
  const ua = String(req.headers.get('user-agent') || '').trim().slice(0, 240);
  return {
    actorEmail: actorEmail.trim().slice(0, 120),
    ipAddress: (cfIp || forwarded || 'unknown').slice(0, 64),
    userAgent: ua,
  };
}

export function toWithdrawalPublicItem(row: WithdrawalRequestRow): WithdrawalPublicItem {
  return {
    id: row.id,
    requestNo: row.request_no,
    email: row.email,
    nickname: row.nickname,
    amountEns: row.amount_ens,
    status: row.status,
    statusLabel: WITHDRAWAL_STATUS_LABELS[row.status] || row.status,
    holderNameMasked: row.holder_name_masked,
    rrnMasked: row.rrn_masked,
    phoneMasked: row.phone_masked,
    bankName: row.bank_name,
    accountNumberMasked: row.account_number_masked,
    grossKrw: row.gross_krw,
    transferFeeKrw: row.transfer_fee_krw,
    taxRuleVersion: row.tax_rule_version,
    incomeTaxRateBps: row.income_tax_rate_bps,
    localTaxRateBps: row.local_tax_rate_bps,
    incomeTaxKrw: row.income_tax_krw,
    localTaxKrw: row.local_tax_krw,
    netPayoutKrw: row.net_payout_krw,
    requestedAt: row.requested_at,
    approvedAt: row.approved_at,
    approvedBy: row.approved_by,
    paidAt: row.paid_at,
    paidBy: row.paid_by,
    transferRef: row.transfer_ref,
    rejectedAt: row.rejected_at,
    rejectedBy: row.rejected_by,
    rejectReason: row.reject_reason,
    canceledAt: row.canceled_at,
    adminMemo: row.admin_memo,
    piiPurged: row.rrn_enc === '__PURGED__',
    updatedAt: row.updated_at,
  };
}

export function getKstDateInfo(date = new Date()): {
  yyyymmdd: string;
  isoDate: string;
  isoDateTime: string;
} {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  const hh = String(kst.getUTCHours()).padStart(2, '0');
  const mm = String(kst.getUTCMinutes()).padStart(2, '0');
  const ss = String(kst.getUTCSeconds()).padStart(2, '0');
  return {
    yyyymmdd: `${y}${m}${d}`,
    isoDate: `${y}-${m}-${d}`,
    isoDateTime: `${y}-${m}-${d} ${hh}:${mm}:${ss}`,
  };
}

let withdrawalSchemaReady = false;

export async function ensureWithdrawalSchema(db: D1DatabaseLike): Promise<void> {
  if (withdrawalSchemaReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS withdrawal_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_no TEXT NOT NULL UNIQUE,
        idempotency_key TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL,
        nickname TEXT NOT NULL DEFAULT '',
        amount_ens INTEGER NOT NULL CHECK (amount_ens >= 10000 AND amount_ens % 10000 = 0),
        status TEXT NOT NULL CHECK (status IN ('REQUESTED', 'APPROVED_DEDUCTED', 'PAID', 'REJECTED', 'CANCELED')),
        holder_name_enc TEXT NOT NULL,
        holder_name_masked TEXT NOT NULL,
        rrn_enc TEXT NOT NULL,
        rrn_masked TEXT NOT NULL,
        rrn_hmac TEXT NOT NULL,
        phone_enc TEXT NOT NULL,
        phone_masked TEXT NOT NULL,
        bank_name TEXT NOT NULL,
        account_number_enc TEXT NOT NULL,
        account_number_masked TEXT NOT NULL,
        account_holder_match INTEGER NOT NULL DEFAULT 1,
        privacy_consent_at TEXT NOT NULL,
        privacy_consent_version TEXT NOT NULL DEFAULT 'v1',
        gross_krw INTEGER,
        transfer_fee_krw INTEGER NOT NULL DEFAULT 0,
        tax_rule_version TEXT,
        income_tax_rate_bps INTEGER,
        local_tax_rate_bps INTEGER,
        income_tax_krw INTEGER,
        local_tax_krw INTEGER,
        net_payout_krw INTEGER,
        requested_at TEXT NOT NULL DEFAULT (datetime('now')),
        approved_at TEXT,
        approved_by TEXT,
        paid_at TEXT,
        paid_by TEXT,
        transfer_ref TEXT,
        rejected_at TEXT,
        rejected_by TEXT,
        reject_reason TEXT,
        canceled_at TEXT,
        admin_memo TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_wd_one_active_per_email
       ON withdrawal_requests(email)
       WHERE status IN ('REQUESTED', 'APPROVED_DEDUCTED')`,
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_wd_status_requested
       ON withdrawal_requests(status, requested_at DESC)`,
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_wd_paid_at
       ON withdrawal_requests(paid_at)`,
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_wd_email
       ON withdrawal_requests(email, id DESC)`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS earned_ens_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL,
        delta_ens INTEGER NOT NULL,
        earned_after INTEGER NOT NULL,
        reason TEXT NOT NULL,
        ref_type TEXT NOT NULL,
        ref_id TEXT NOT NULL,
        actor_email TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_earned_logs_email
       ON earned_ens_logs(email, id DESC)`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS withdrawal_audit_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER,
        request_no TEXT,
        action TEXT NOT NULL,
        actor_email TEXT NOT NULL,
        reason TEXT NOT NULL DEFAULT '',
        meta_json TEXT NOT NULL DEFAULT '{}',
        ip_address TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `CREATE INDEX IF NOT EXISTS idx_wd_audit_request
       ON withdrawal_audit_logs(request_id, id DESC)`,
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS withdrawal_tax_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        rule_version TEXT NOT NULL DEFAULT '2026-INIT-ZERO',
        income_tax_rate_bps INTEGER NOT NULL DEFAULT 0,
        local_tax_rate_bps INTEGER NOT NULL DEFAULT 0,
        transfer_fee_krw INTEGER NOT NULL DEFAULT 500,
        effective_from_paid_date TEXT NOT NULL DEFAULT '2027-01-01',
        tax_note TEXT NOT NULL DEFAULT '기장세무사 확정 전 기본값(0%)',
        updated_by TEXT NOT NULL DEFAULT 'SYSTEM',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )`,
    )
    .run();

  await db
    .prepare(
      `INSERT OR IGNORE INTO withdrawal_tax_settings
        (id, rule_version, income_tax_rate_bps, local_tax_rate_bps, transfer_fee_krw, effective_from_paid_date, tax_note, updated_by)
       VALUES
        (1, '2027-FIXED-2.2', 200, 20, ?, '2027-01-01', '확정 원천징수율 (소득세 2.0% + 지방소득세 0.2% = 2.2%)', 'SYSTEM')`,
    )
    .bind(WITHDRAWAL_DEFAULT_TRANSFER_FEE_KRW)
    .run();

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
  withdrawalSchemaReady = true;
}

export async function getWithdrawalTaxSettings(
  db: D1DatabaseLike,
): Promise<WithdrawalTaxSettingsRow> {
  const row = await db
    .prepare(
      `SELECT id, rule_version, income_tax_rate_bps, local_tax_rate_bps,
              transfer_fee_krw, effective_from_paid_date, tax_note, updated_by, updated_at
       FROM withdrawal_tax_settings
       WHERE id = 1`,
    )
    .first<WithdrawalTaxSettingsRow>();

  if (row) return row;

  return {
    id: 1,
    rule_version: '2027-FIXED-2.2',
    income_tax_rate_bps: 200,
    local_tax_rate_bps: 20,
    transfer_fee_krw: WITHDRAWAL_DEFAULT_TRANSFER_FEE_KRW,
    effective_from_paid_date: '2027-01-01',
    tax_note: '확정 원천징수율 (소득세 2.0% + 지방소득세 0.2% = 2.2%)',
    updated_by: 'SYSTEM',
    updated_at: new Date().toISOString(),
  };
}

export function shouldApplyTaxRuleByPaidDate(
  paidDateIso: string,
  effectiveFromPaidDate: string,
): boolean {
  const p = String(paidDateIso || '').slice(0, 10);
  const eff = String(effectiveFromPaidDate || '2027-01-01').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p) || !/^\d{4}-\d{2}-\d{2}$/.test(eff)) return false;
  return p >= eff;
}

export function calculateWithdrawalSettlement(
  amountEns: number,
  settings: WithdrawalTaxSettingsRow,
): WithdrawalSettlementCalc {
  const grossKrw = Math.trunc(Number(amountEns));
  const incomeTaxRateBps = Math.max(0, Math.min(5000, Math.trunc(settings.income_tax_rate_bps)));
  const localTaxRateBps = Math.max(0, Math.min(1000, Math.trunc(settings.local_tax_rate_bps)));
  const transferFeeKrw = Math.max(0, Math.trunc(settings.transfer_fee_krw));

  // 정수 원 단위 버림 계산 (기장세무사 확정 기준에 따라 변경 가능)
  const incomeTaxKrw = Math.floor((grossKrw * incomeTaxRateBps) / 10_000);
  const localTaxKrw = Math.floor((grossKrw * localTaxRateBps) / 10_000);
  // 건당 이체수수료(500원)는 협회 비용 원장 반영(저자 지급액에서 차감하지 않음)
  const netPayoutKrw = Math.max(0, grossKrw - incomeTaxKrw - localTaxKrw);

  return {
    grossKrw,
    transferFeeKrw,
    taxRuleVersion: settings.rule_version,
    incomeTaxRateBps,
    localTaxRateBps,
    incomeTaxKrw,
    localTaxKrw,
    netPayoutKrw,
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 8192;
  let bin = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function readMasterKeyBytes(req: NextRequest): Uint8Array {
  const raw = readEnvString(req, ['WITHDRAWAL_ENC_KEY']);
  if (!raw) {
    throw new Error(
      '서버에 WITHDRAWAL_ENC_KEY 환경변수(Secret)가 설정되지 않았습니다. 관리자에게 문의해 주세요.',
    );
  }

  let keyBytes: Uint8Array;
  try {
    keyBytes = base64ToBytes(raw);
  } catch {
    throw new Error('WITHDRAWAL_ENC_KEY 형식이 올바른 Base64가 아닙니다.');
  }

  if (keyBytes.length !== 32) {
    throw new Error('WITHDRAWAL_ENC_KEY는 반드시 32바이트(Base64 44자) 키여야 합니다.');
  }

  return keyBytes;
}

async function importAesGcmKey(req: NextRequest): Promise<CryptoKey> {
  const keyBytes = readMasterKeyBytes(req);
  return crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function importDerivedHmacKey(req: NextRequest): Promise<CryptoKey> {
  const masterBytes = readMasterKeyBytes(req);
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    masterBytes as BufferSource,
    { name: 'HKDF' },
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode('KOTERA_NSTUDIO_WITHDRAWAL_RRN_SALT_V1') as BufferSource,
      info: enc.encode('RRN_HMAC_KEY_V1') as BufferSource,
    },
    baseKey,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign'],
  );
}

export async function encryptWithdrawalPii(
  req: NextRequest,
  plainText: string,
): Promise<string> {
  const key = await importAesGcmKey(req);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plainBytes = new TextEncoder().encode(plainText);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plainBytes as BufferSource,
  );
  return `v1:${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(cipherBuf))}`;
}

export async function decryptWithdrawalPii(
  req: NextRequest,
  encoded: string,
): Promise<string> {
  const parts = String(encoded || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'v1') {
    throw new Error('지원되지 않는 암호문 포맷입니다.');
  }
  const key = await importAesGcmKey(req);
  const iv = base64ToBytes(parts[1]);
  const cipherBytes = base64ToBytes(parts[2]);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    cipherBytes as BufferSource,
  );
  return new TextDecoder().decode(plainBuf);
}

export async function computeRrnHmacHex(
  req: NextRequest,
  rrnDigits: string,
): Promise<string> {
  const hmacKey = await importDerivedHmacKey(req);
  const data = new TextEncoder().encode(`RRN:${rrnDigits}`);
  const sig = await crypto.subtle.sign('HMAC', hmacKey, data as BufferSource);
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function maskKoreanName(rawName: string): string {
  const name = rawName.trim();
  if (!name) return '';
  if (name.length === 1) return '*';
  if (name.length === 2) return `${name[0]}*`;
  return `${name[0]}${'*'.repeat(name.length - 2)}${name[name.length - 1]}`;
}

export function maskRrn(rrnDigits: string): string {
  const digits = rrnDigits.replace(/\D/g, '');
  if (digits.length !== 13) return '******-*******';
  return `${digits.slice(0, 6)}-${digits[6]}******`;
}

export function maskPhone(phoneDigits: string): string {
  const digits = phoneDigits.replace(/\D/g, '');
  if (digits.length === 11) {
    return `${digits.slice(0, 3)}-****-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `${digits.slice(0, 3)}-***-${digits.slice(6)}`;
  }
  if (digits.length >= 4) {
    return `${'*'.repeat(digits.length - 4)}${digits.slice(-4)}`;
  }
  return '****';
}

export function maskAccountNumber(accountDigits: string): string {
  const digits = accountDigits.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export function formatRrnWithHyphen(rrnDigits: string): string {
  const digits = rrnDigits.replace(/\D/g, '');
  if (digits.length !== 13) return digits;
  return `${digits.slice(0, 6)}-${digits.slice(6)}`;
}

export function validateAndNormalizeWithdrawalInput(
  body: Record<string, unknown>,
): { ok: true; data: NormalizedWithdrawalInput } | { ok: false; error: string } {
  const rawAmount = Number(body.amountEns);
  const amountEns = Math.trunc(rawAmount);
  if (!Number.isFinite(rawAmount) || amountEns !== rawAmount) {
    return { ok: false, error: '출금 신청 금액은 정수 엔스 단위로 입력해 주세요.' };
  }
  if (amountEns < WITHDRAWAL_MIN_ENS) {
    return {
      ok: false,
      error: `최소 ${WITHDRAWAL_MIN_ENS.toLocaleString()}엔스 이상부터 출금 신청할 수 있습니다.`,
    };
  }
  if (amountEns % WITHDRAWAL_UNIT_ENS !== 0) {
    return {
      ok: false,
      error: `출금 신청은 ${WITHDRAWAL_UNIT_ENS.toLocaleString()}엔스 단위로만 가능합니다.`,
    };
  }

  const holderName = String(body.holderName || '').trim().replace(/\s+/g, ' ');
  if (holderName.length < 2 || holderName.length > 30) {
    return { ok: false, error: '예금주 성명을 정확히 입력해 주세요. (2~30자)' };
  }

  const rrnDigits = String(body.rrn || '').replace(/\D/g, '');
  if (!/^\d{13}$/.test(rrnDigits)) {
    return { ok: false, error: '주민등록번호 13자리를 정확히 입력해 주세요.' };
  }
  const month = Number(rrnDigits.slice(2, 4));
  const day = Number(rrnDigits.slice(4, 6));
  const genderDigit = Number(rrnDigits[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || genderDigit < 1 || genderDigit > 8) {
    return { ok: false, error: '주민등록번호 형식이 올바르지 않습니다.' };
  }

  const phoneDigits = String(body.phone || '').replace(/\D/g, '');
  if (!/^01\d{8,9}$/.test(phoneDigits)) {
    return { ok: false, error: '유효한 휴대폰 연락처(10~11자리)를 입력해 주세요.' };
  }

  const bankName = String(body.bankName || '').trim().slice(0, 20);
  if (bankName.length < 2) {
    return { ok: false, error: '은행명을 입력해 주세요.' };
  }

  const accountNumberDigits = String(body.accountNumber || '').replace(/\D/g, '');
  if (!/^\d{8,20}$/.test(accountNumberDigits)) {
    return { ok: false, error: '본인 명의 계좌번호(숫자 8~20자리)를 정확히 입력해 주세요.' };
  }

  const accountHolderMatch = Boolean(body.accountHolderMatch);
  if (!accountHolderMatch) {
    return { ok: false, error: '본인 명의 계좌 확인 항목에 체크해 주세요.' };
  }

  const privacyConsent = Boolean(body.privacyConsent);
  if (!privacyConsent) {
    return { ok: false, error: '원천징수 및 출금 처리를 위한 개인정보 수집·이용에 동의해 주세요.' };
  }

  return {
    ok: true,
    data: {
      amountEns,
      holderName,
      rrnDigits,
      phoneDigits,
      bankName,
      accountNumberDigits,
      accountHolderMatch,
      privacyConsent,
    },
  };
}

export async function generateNextWithdrawalRequestNo(
  db: D1DatabaseLike,
  date = new Date(),
): Promise<string> {
  const { yyyymmdd } = getKstDateInfo(date);
  const prefix = `WD-${yyyymmdd}-`;
  const row = await db
    .prepare(
      `SELECT MAX(CAST(SUBSTR(request_no, 13) AS INTEGER)) AS max_seq
       FROM withdrawal_requests
       WHERE request_no LIKE ?`,
    )
    .bind(`${prefix}%`)
    .first<{ max_seq: number | null }>();

  const nextSeq = (Number(row?.max_seq) || 0) + 1;
  return `${prefix}${String(nextSeq).padStart(4, '0')}`;
}

export async function recordWithdrawalAuditLog(
  db: D1DatabaseLike,
  params: {
    requestId?: number | null;
    requestNo?: string | null;
    action: string;
    ctx: AuditContext;
    reason?: string;
    meta?: Record<string, unknown>;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO withdrawal_audit_logs
        (request_id, request_no, action, actor_email, reason, meta_json, ip_address, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      params.requestId ?? null,
      params.requestNo ?? null,
      params.action.slice(0, 64),
      params.ctx.actorEmail.slice(0, 120),
      String(params.reason || '').slice(0, 300),
      JSON.stringify(params.meta || {}).slice(0, 2000),
      params.ctx.ipAddress.slice(0, 64),
      params.ctx.userAgent.slice(0, 240),
    )
    .run();
}

export async function sendWithdrawalNotice(
  db: D1DatabaseLike,
  email: string,
  message: string,
  actorEmail = 'SYSTEM',
): Promise<void> {
  // 정책: 쪽지에는 신청번호·상태·금액 위주로만 안내 (주민번호·계좌번호 등 개인정보 기재 절대 금지)
  await db
    .prepare(
      `INSERT INTO user_notices (email, ens_delta, message, is_read, actor_email)
       VALUES (?, 0, ?, 0, ?)`,
    )
    .bind(email.trim().toLowerCase(), message.slice(0, 600), actorEmail.slice(0, 100))
    .run();
}

export async function approveAndDeductWithdrawal(
  db: D1DatabaseLike,
  requestId: number,
  ctx: AuditContext,
  adminMemo = '',
): Promise<
  | { ok: true; row: WithdrawalRequestRow; earnedAfter: number; alreadyProcessed: false }
  | { ok: false; status: number; error: string }
> {
  if (typeof db.batch !== 'function') {
    return {
      ok: false,
      status: 500,
      error: '현재 D1 바인딩이 batch() 원자적 트랜잭션을 지원하지 않습니다.',
    };
  }

  const target = await db
    .prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`)
    .bind(requestId)
    .first<WithdrawalRequestRow>();

  if (!target) {
    return { ok: false, status: 404, error: '해당 출금 신청건을 찾을 수 없습니다.' };
  }

  if (target.status !== 'REQUESTED') {
    return {
      ok: false,
      status: 409,
      error: `이미 처리된 상태입니다. (현재 상태: ${WITHDRAWAL_STATUS_LABELS[target.status] || target.status})`,
    };
  }

  const settings = await getWithdrawalTaxSettings(db);
  const calc = calculateWithdrawalSettlement(target.amount_ens, settings);
  const deductKey = `WD_APPROVE:${target.request_no}`;
  const cleanMemo = adminMemo.trim().slice(0, 300);
  const auditMeta = JSON.stringify({
    amountEns: target.amount_ens,
    grossKrw: calc.grossKrw,
    transferFeeKrw: calc.transferFeeKrw,
    taxRuleVersion: calc.taxRuleVersion,
    incomeTaxKrw: calc.incomeTaxKrw,
    localTaxKrw: calc.localTaxKrw,
    netPayoutKrw: calc.netPayoutKrw,
  });

  // D1 batch() 단일 트랜잭션: 상태 전이 + earned_ens 조건부 차감 + 수익원장 멱등 삽입 + 감사로그 삽입
  const batchRes = await db.batch([
    db
      .prepare(
        `UPDATE withdrawal_requests
         SET status = 'APPROVED_DEDUCTED',
             gross_krw = ?,
             transfer_fee_krw = ?,
             tax_rule_version = ?,
             income_tax_rate_bps = ?,
             local_tax_rate_bps = ?,
             income_tax_krw = ?,
             local_tax_krw = ?,
             net_payout_krw = ?,
             approved_at = datetime('now'),
             approved_by = ?,
             admin_memo = CASE WHEN ? != '' THEN ? ELSE admin_memo END,
             updated_at = datetime('now')
         WHERE id = ?
           AND status = 'REQUESTED'
           AND COALESCE((SELECT earned_ens FROM ens_users WHERE email = withdrawal_requests.email), 0) >= withdrawal_requests.amount_ens
           AND NOT EXISTS (SELECT 1 FROM earned_ens_logs WHERE idempotency_key = ?)`,
      )
      .bind(
        calc.grossKrw,
        calc.transferFeeKrw,
        calc.taxRuleVersion,
        calc.incomeTaxRateBps,
        calc.localTaxRateBps,
        calc.incomeTaxKrw,
        calc.localTaxKrw,
        calc.netPayoutKrw,
        ctx.actorEmail,
        cleanMemo,
        cleanMemo,
        target.id,
        deductKey,
      ),
    db
      .prepare(
        `UPDATE ens_users
         SET earned_ens = earned_ens - ?,
             updated_at = datetime('now')
         WHERE email = ?
           AND earned_ens >= ?
           AND EXISTS (
             SELECT 1 FROM withdrawal_requests
             WHERE id = ? AND status = 'APPROVED_DEDUCTED'
           )
           AND NOT EXISTS (
             SELECT 1 FROM earned_ens_logs WHERE idempotency_key = ?
           )`,
      )
      .bind(target.amount_ens, target.email, target.amount_ens, target.id, deductKey),
    db
      .prepare(
        `INSERT OR IGNORE INTO earned_ens_logs
          (email, delta_ens, earned_after, reason, ref_type, ref_id, actor_email, idempotency_key)
         SELECT u.email, -w.amount_ens, u.earned_ens, ?, 'WITHDRAWAL', w.request_no, ?, ?
         FROM ens_users u
         JOIN withdrawal_requests w ON w.email = u.email
         WHERE w.id = ?
           AND w.status = 'APPROVED_DEDUCTED'`,
      )
      .bind(
        `저자 수익 환전 승인 차감 (${target.request_no})`,
        ctx.actorEmail,
        deductKey,
        target.id,
      ),
    db
      .prepare(
        `INSERT INTO withdrawal_audit_logs
          (request_id, request_no, action, actor_email, reason, meta_json, ip_address, user_agent)
         SELECT w.id, w.request_no, 'APPROVE_DEDUCT', ?, ?, ?, ?, ?
         FROM withdrawal_requests w
         WHERE w.id = ?
           AND w.status = 'APPROVED_DEDUCTED'
           AND NOT EXISTS (
             SELECT 1 FROM withdrawal_audit_logs
             WHERE request_id = w.id AND action = 'APPROVE_DEDUCT'
           )`,
      )
      .bind(
        ctx.actorEmail,
        cleanMemo || '관리자 확인 승인 및 수익 엔스 차감',
        auditMeta,
        ctx.ipAddress,
        ctx.userAgent,
        target.id,
      ),
  ]);

  const statusChanged = batchRes[0]?.meta?.changes ?? 0;
  const userDeducted = batchRes[1]?.meta?.changes ?? 0;

  if (statusChanged === 0 || userDeducted === 0) {
    const freshUser = await db
      .prepare(`SELECT earned_ens FROM ens_users WHERE email = ?`)
      .bind(target.email)
      .first<{ earned_ens: number }>();
    const freshReq = await db
      .prepare(`SELECT status FROM withdrawal_requests WHERE id = ?`)
      .bind(target.id)
      .first<{ status: WithdrawalStatus }>();

    if (freshReq && freshReq.status !== 'REQUESTED') {
      return {
        ok: false,
        status: 409,
        error: `이미 처리된 신청건입니다. (현재 상태: ${WITHDRAWAL_STATUS_LABELS[freshReq.status] || freshReq.status})`,
      };
    }

    const currentEarned = Number(freshUser?.earned_ens ?? 0);
    if (currentEarned < target.amount_ens) {
      return {
        ok: false,
        status: 409,
        error: `저자 수익 엔스 잔액이 부족합니다. (보유: ${currentEarned.toLocaleString()}엔스 / 신청: ${target.amount_ens.toLocaleString()}엔스)`,
      };
    }

    return { ok: false, status: 409, error: '동시 요청 충돌로 승인하지 못했습니다. 새로고침 후 다시 시도해 주세요.' };
  }

  const updatedRow = await db
    .prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`)
    .bind(target.id)
    .first<WithdrawalRequestRow>();
  const updatedUser = await db
    .prepare(`SELECT earned_ens FROM ens_users WHERE email = ?`)
    .bind(target.email)
    .first<{ earned_ens: number }>();

  if (!updatedRow) {
    return { ok: false, status: 500, error: '승인 후 신청건 재조회에 실패했습니다.' };
  }

  const totalTaxKrw = calc.incomeTaxKrw + calc.localTaxKrw;
  const totalRatePct = ((calc.incomeTaxRateBps + calc.localTaxRateBps) / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  await sendWithdrawalNotice(
    db,
    target.email,
    `[정산 승인] 신청번호 ${target.request_no} 승인 및 수익 엔스 차감이 완료되었습니다. (세전 ${calc.grossKrw.toLocaleString()}원 / 원천징수 ${totalRatePct}%: -${totalTaxKrw.toLocaleString()}원 / 실입금 예정액: ${calc.netPayoutKrw.toLocaleString()}원) 계좌 이체 완료 후 다시 안내드리겠습니다.`,
    ctx.actorEmail,
  );

  return {
    ok: true,
    row: updatedRow,
    earnedAfter: Number(updatedUser?.earned_ens ?? 0),
    alreadyProcessed: false,
  };
}