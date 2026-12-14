import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const NOAH_FOLDER_NAME = '엔스튜디오-협회장집무실';

function readServerEnv(names: string[]): string {
  const g = globalThis as any;
  for (const name of names) {
    const val = process.env[name] || g?.[name];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

async function refreshAccessToken(refreshToken: string): Promise<string | null> {
  const clientId = readServerEnv(['GOOGLE_CLIENT_ID', 'GDRIVE_CLIENT_ID']);
  const clientSecret = readServerEnv(['GOOGLE_CLIENT_SECRET', 'GDRIVE_CLIENT_SECRET']);
  if (!clientId || !clientSecret || !refreshToken) return null;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  if (!res.ok) return null;
  const data: any = await res.json().catch(() => null);
  return data?.access_token || null;
}

async function getValidToken(): Promise<string | null> {
  const cookieStore = await cookies();
  let token = cookieStore.get('nstudio_gdrive_access')?.value || cookieStore.get('nstudio_drive_token')?.value;
  const refreshToken = cookieStore.get('nstudio_gdrive_refresh')?.value || cookieStore.get('nstudio_drive_refresh_token')?.value;

  if (!token && refreshToken) {
    token = await refreshAccessToken(refreshToken) || undefined;
  }
  return token || null;
}

async function findOrCreateFolder(token: string, folderName: string): Promise<string> {
  const q = encodeURIComponent(`name = '${folderName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false and 'root' in parents`);
  const res = await fetch(`${DRIVE_FILES_API}?q=${q}&fields=files(id)`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json: any = await res.json().catch(() => null);
  if (json?.files?.[0]?.id) return json.files[0].id;

  const createRes = await fetch(`${DRIVE_FILES_API}?fields=id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: folderName, mimeType: 'application/vnd.google-apps.folder', parents: ['root'] }),
  });
  const created: any = await createRes.json().catch(() => null);
  return created?.id;
}

// 지난 대화 목록 불러오기
export async function GET() {
  try {
    const token = await getValidToken();
    if (!token) return NextResponse.json({ success: false, needAuth: true }, { status: 401 });

    const folderId = await findOrCreateFolder(token, NOAH_FOLDER_NAME);
    const q = encodeURIComponent(`'${folderId}' in parents and mimeType = 'application/json' and trashed = false`);
    const res = await fetch(`${DRIVE_FILES_API}?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=30`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const json: any = await res.json().catch(() => ({}));
    return NextResponse.json({ success: true, sessions: json?.files || [] });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message }, { status: 500 });
  }
}

// 대화 세션 자동 저장 (오토세이브)
export async function POST(req: NextRequest) {
  try {
    const token = await getValidToken();
    if (!token) return NextResponse.json({ success: false, needAuth: true }, { status: 401 });

    const body: any = await req.json().catch(() => null);
    const sessionId = String(body?.sessionId || `session_${Date.now()}`);
    const title = String(body?.title || '집무 대화');
    const fileName = `${title}_${sessionId}.json`;
    const folderId = await findOrCreateFolder(token, NOAH_FOLDER_NAME);

    // 기존 파일 검색
    const q = encodeURIComponent(`'${folderId}' in parents and name = '${fileName}' and trashed = false`);
    const listRes = await fetch(`${DRIVE_FILES_API}?q=${q}&fields=files(id)`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const listJson: any = await listRes.json().catch(() => ({}));
    const existingFileId = listJson?.files?.[0]?.id;

    const boundary = `noah_boundary_${Date.now()}`;
    const metadata = existingFileId ? { name: fileName } : { name: fileName, parents: [folderId] };
    const multipartBody =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(body, null, 2)}\r\n--${boundary}--`;

    const uploadUrl = existingFileId
      ? `${DRIVE_UPLOAD_API}/${existingFileId}?uploadType=multipart`
      : `${DRIVE_UPLOAD_API}?uploadType=multipart`;

    const uploadRes = await fetch(uploadUrl, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipartBody,
    });

    const uploaded: any = await uploadRes.json().catch(() => null);
    return NextResponse.json({ success: true, fileId: uploaded?.id, fileName });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message }, { status: 500 });
  }
}
