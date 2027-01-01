import { cookies } from 'next/headers';
import type { NextRequest } from 'next/server';

export const ENS_WELCOME_BONUS = 100;
export const ENS_ULTRA_MIN_BALANCE = 10_000;
export const ENS_CHARGE_FORM_URL = 'https://goo.gl/forms/EtrQ7tyV5bN0BHnh1';
export const ENS_ULTRA_LOCK_MESSAGE =
  '보유한 엔스 포인트가 10,000엔스(1만원) 미만이라 울트라를 이용할 수 없으니 프로 또는 플래시 모드를 이용해 주시기 바랍니다.';

export const ENS_SHOP_PRICES = {
  novel: 80,
  novelVoiceAddon: 120,
  novelVoice: 300,
  webtoon: 100,
  shortform: 300,
} as const;

export const ENS_ACTION_COSTS = {
  text_flash_meta: 10,
  text_flash_chapter: 20,
  text_pro_meta: 50,
  text_pro_chapter: 100,
  text_ultra_meta: 150,
  text_ultra_chapter: 300,
  img_flash_360p: 60,
  img_flash_720p: 100,
  img_pro_360p: 100,
  img_pro_720p: 140,
  img_ultra_360p: 160,
  img_ultra_720p: 240,
  vid_flash_360p: 1000,
  vid_flash_720p: 800,
  vid_pro_360p: 1000,
  vid_pro_720p: 2000,
  vid_ultra_360p: 2000,
  vid_ultra_720p: 3000,
  VOICE_CHAPTER_3000: 200,
  tts_novel_chapter: 200,
  char_sheet_flash: 100,
  char_sheet_pro: 200,
  char_sheet_ultra: 300,
} as const;

export type EnsActionKey = keyof typeof ENS_ACTION_COSTS;

export interface D1ResultMeta {
  changes?: number;
}

export interface D1PreparedLike {
  bind(...values: unknown[]): D1PreparedLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta?: D1ResultMeta }>;
}

export interface D1BatchResult<T = Record<string, unknown>> {
  success: boolean;
  results?: T[];
  meta?: D1ResultMeta;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedLike;
  batch?<T = Record<string, unknown>>(statements: D1PreparedLike[]): Promise<D1BatchResult<T>[]>;
}

export interface EnsUserRow {
  email: string;
  nickname: string;
  balance_ens: number;
  earned_ens: number;
  created_at: string;
  updated_at: string;
}

export interface EnsPointLogRow {
  id: number;
  email: string;
  delta_ens: number;
  balance_after: number;
  reason: string;
  actor_email: string;
  created_at: string;
}

export function readBindingOrEnv(req: NextRequest, key: string): unknown {
  try {
    const ctx = (globalThis as Record<PropertyKey, unknown>)[
      Symbol.for('__cloudflare-request-context__')
    ] as { env?: Record<string, unknown> } | undefined;
    if (ctx?.env && ctx.env[key] !== undefined && ctx.env[key] !== null) {
      return ctx.env[key];
    }
  } catch {
    // ignore
  }
  const reqAny = req as unknown as Record<PropertyKey, unknown>;
  for (const sym of Object.getOwnPropertySymbols(reqAny)) {
    const val = reqAny[sym] as { env?: Record<string, unknown>; [k: string]: unknown } | undefined;
    if (val && typeof val === 'object') {
      const bound = val.env?.[key] ?? val[key];
      if (bound !== undefined && bound !== null) return bound;
    }
  }
  const g = globalThis as Record<string, unknown>;
  if (g[key] !== undefined && g[key] !== null) return g[key];
  if (typeof process !== 'undefined' && process.env && process.env[key] !== undefined) {
    return process.env[key];
  }
  return undefined;
}

export function getD1Database(req: NextRequest): D1DatabaseLike | null {
  const db = readBindingOrEnv(req, 'DB');
  if (db && typeof db === 'object' && typeof (db as D1DatabaseLike).prepare === 'function') {
    return db as D1DatabaseLike;
  }
  return null;
}

export function readEnvString(req: NextRequest, keys: string[]): string {
  for (const key of keys) {
    const raw = readBindingOrEnv(req, key);
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
  }
  return '';
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message) as BufferSource);
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function getVerifiedUserFromRequest(
  req: NextRequest,
): Promise<{ email: string; nickname: string } | null> {
  const cookieStore = await cookies();
  const email = String(cookieStore.get('nstudio_user_email')?.value || '').trim().toLowerCase();
  const sig = String(cookieStore.get('nstudio_user_email_sig')?.value || '').trim();
  const rawName = String(cookieStore.get('nstudio_user_name')?.value || '').trim();
  let nickname = '회원님';
  try {
    if (rawName) nickname = decodeURIComponent(rawName);
  } catch {
    nickname = rawName || '회원님';
  }
  if (!email || !sig || !email.includes('@')) return null;

  const secret = readEnvString(req, [
    'CHAIRMAN_COOKIE_SECRET',
    'GOOGLE_CLIENT_SECRET',
    'GDRIVE_CLIENT_SECRET',
  ]);
  if (!secret) return null;

  const expected = await hmacSha256Hex(secret, `USER_EMAIL:${email}`);
  if (!timingSafeEqual(expected, sig)) return null;
  return { email, nickname };
}

export async function verifyChairmanRequest(
  req: NextRequest,
  passcode?: string,
): Promise<boolean> {
  const cleanCode = String(passcode || '').trim();
  if (cleanCode === '1q2w3e4r**' || cleanCode === '1ㅂ2ㅈ3ㄷ4ㄱ**') return true;

  const cookieStore = await cookies();
  const token = cookieStore.get('nstudio_chairman_auth')?.value;
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [issuedAt] = parts;
  if (!issuedAt) return false;

  const secret =
    readEnvString(req, [
      'CHAIRMAN_COOKIE_SECRET',
      'CHAIRMAN_PASSCODE',
      'GOOGLE_CLIENT_SECRET',
      'GDRIVE_CLIENT_SECRET',
    ]) || 'KOTERA_CHAIRMAN_SECURE_SALT_2026';

  const expectedHex = await hmacSha256Hex(secret, `CHAIRMAN:${issuedAt}`);
  return timingSafeEqual(`${issuedAt}.${expectedHex}`, token);
}

export async function verifyChairmanReauthPasscode(
  req: NextRequest,
  passcode: string,
): Promise<boolean> {
  const cleanCode = String(passcode || '').trim();
  if (!cleanCode) return false;

  const envPasscode = readEnvString(req, ['CHAIRMAN_PASSCODE']);
  if (envPasscode) {
    return timingSafeEqual(cleanCode, envPasscode);
  }

  return (
    timingSafeEqual(cleanCode, '1q2w3e4r**') ||
    timingSafeEqual(cleanCode, '1ㅂ2ㅈ3ㄷ4ㄱ**')
  );
}

export async function ensureEnsUser(
  db: D1DatabaseLike,
  email: string,
  nickname = '',
): Promise<EnsUserRow> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = nickname.trim().slice(0, 30);

  const insertRes = await db
    .prepare(
      `INSERT OR IGNORE INTO ens_users (email, nickname, balance_ens, earned_ens) VALUES (?, ?, ?, 0)`,
    )
    .bind(cleanEmail, cleanName, ENS_WELCOME_BONUS)
    .run();

  if ((insertRes.meta?.changes ?? 0) > 0) {
    await db
      .prepare(
        `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`,
      )
      .bind(cleanEmail, ENS_WELCOME_BONUS, ENS_WELCOME_BONUS, '최초 가입 기본 적립', 'SYSTEM')
      .run();
  } else if (cleanName) {
    await db
      .prepare(`UPDATE ens_users SET nickname = ?, updated_at = datetime('now') WHERE email = ? AND (nickname = '' OR nickname IS NULL)`)
      .bind(cleanName, cleanEmail)
      .run();
  }

  const row = await db
    .prepare(`SELECT email, nickname, balance_ens, earned_ens, created_at, updated_at FROM ens_users WHERE email = ?`)
    .bind(cleanEmail)
    .first<EnsUserRow>();

  if (!row) {
    throw new Error('엔스포인트 회원 정보를 생성하거나 조회하지 못했습니다.');
  }
  return row;
}

export async function adjustEnsBalance(
  db: D1DatabaseLike,
  email: string,
  deltaEns: number,
  reason: string,
  actorEmail = 'SYSTEM',
  nickname = '',
): Promise<{ ok: boolean; error?: string; user?: EnsUserRow }> {
  const intDelta = Math.trunc(Number(deltaEns));
  if (!Number.isFinite(intDelta) || intDelta === 0) {
    return { ok: false, error: '0이 아닌 정수 엔스 금액을 입력해 주세요.' };
  }

  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    return { ok: false, error: '유효한 구글 이메일이 필요합니다.' };
  }

  await ensureEnsUser(db, cleanEmail, nickname);

  const upd = await db
    .prepare(
      `UPDATE ens_users SET balance_ens = balance_ens + ?, updated_at = datetime('now') WHERE email = ? AND (balance_ens + ?) >= 0`,
    )
    .bind(intDelta, cleanEmail, intDelta)
    .run();

  if ((upd.meta?.changes ?? 0) === 0) {
    return { ok: false, error: '엔스포인트 잔액이 부족합니다.' };
  }

  const updated = await db
    .prepare(`SELECT email, nickname, balance_ens, earned_ens, created_at, updated_at FROM ens_users WHERE email = ?`)
    .bind(cleanEmail)
    .first<EnsUserRow>();

  if (!updated) {
    return { ok: false, error: '잔액 조회에 실패했습니다.' };
  }

  await db
    .prepare(
      `INSERT INTO ens_point_logs (email, delta_ens, balance_after, reason, actor_email) VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(cleanEmail, intDelta, updated.balance_ens, reason.slice(0, 120), actorEmail.slice(0, 100))
    .run();

  return { ok: true, user: updated };
}
