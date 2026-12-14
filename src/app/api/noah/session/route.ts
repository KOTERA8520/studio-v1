import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';

export const runtime = 'edge';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';
const GOOGLE_TOKEN_API = 'https://oauth2.googleapis.com/token';
const NOAH_FOLDER_NAME = '협회장집무실';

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

  const res = await fetch(GOOGLE_TOKEN_API, {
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
  let token =
    cookieStore.get('nstudio_gdrive_access')?.value ||
    cookieStore.get('nstudio_drive_token')?.value;
  const refreshToken =
    cookieStore.get('nstudio_gdrive_refresh')?.value ||
    cookieStore.get('nstudio_drive_refresh_token')?.value;

  if (!token && refreshToken) {
    token = (await refreshAccessToken(refreshToken)) || undefined;
  }
  return token || null;
}

async function findOrCreateFolder(token: string, folderName: string): Promise<string> {
  const escapedName = folderName.replace(/'/g, "\\'");
  const q = encodeURIComponent(
    `name = '${escapedName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false and 'root' in parents`
  );
  const res = await fetch(`${DRIVE_FILES_API}?q=${q}&fields=files(id,name)`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json: any = await res.json().catch(() => null);
  if (json?.files?.[0]?.id) return json.files[0].id;

  const createRes = await fetch(`${DRIVE_FILES_API}?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: ['root'],
    }),
  });
  const created: any = await createRes.json().catch(() => null);
  return created?.id;
}

function sanitizeSessionId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').trim();
  return cleaned || `session_${Date.now()}`;
}

function sanitizeTitleForDisplay(raw: string): string {
  const cleaned = raw.replace(/[\\/:*?"<>|]/g, '_').trim();
  return cleaned || '새 집무 대화';
}

export async function GET(req: NextRequest) {
  try {
    const token = await getValidToken();
    if (!token) {
      return NextResponse.json({ success: false, needAuth: true }, { status: 401 });
    }

    const fileId = req.nextUrl.searchParams.get('fileId')?.trim();
    if (fileId) {
      const safeId = encodeURIComponent(fileId);
      const metaRes = await fetch(`${DRIVE_FILES_API}/${safeId}?fields=id,name,modifiedTime`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const metaJson: any = await metaRes.json().catch(() => null);

      const contentRes = await fetch(`${DRIVE_FILES_API}/${safeId}?alt=media`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!contentRes.ok) {
        return NextResponse.json(
          { success: false, error: '세션 파일을 읽지 못했습니다.' },
          { status: contentRes.status }
        );
      }
      const sessionData: any = await contentRes.json().catch(() => null);
      return NextResponse.json({
        success: true,
        folderName: NOAH_FOLDER_NAME,
        file: metaJson,
        sessionData,
      });
    }

    const folderId = await findOrCreateFolder(token, NOAH_FOLDER_NAME);
    if (!folderId) {
      return NextResponse.json(
        { success: false, error: '협회장집무실 폴더를 생성하거나 찾지 못했습니다.' },
        { status: 500 }
      );
    }

    const q = encodeURIComponent(
      `'${folderId}' in parents and mimeType = 'application/json' and trashed = false`
    );
    const res = await fetch(
      `${DRIVE_FILES_API}?q=${q}&fields=files(id,name,modifiedTime,appProperties)&orderBy=modifiedTime desc&pageSize=60`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    const json: any = await res.json().catch(() => ({}));
    return NextResponse.json({
      success: true,
      folderName: NOAH_FOLDER_NAME,
      sessions: json?.files || [],
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || '세션 조회 중 오류' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const token = await getValidToken();
    if (!token) {
      return NextResponse.json({ success: false, needAuth: true }, { status: 401 });
    }

    const body: any = await req.json().catch(() => null);
    const sessionId = sanitizeSessionId(String(body?.sessionId || `session_${Date.now()}`));
    const title = sanitizeTitleForDisplay(String(body?.title || '새 집무 대화'));
    const fileName = `noah_${sessionId}.json`;
    const folderId = await findOrCreateFolder(token, NOAH_FOLDER_NAME);

    if (!folderId) {
      return NextResponse.json(
        { success: false, error: '협회장집무실 폴더를 생성하거나 찾지 못했습니다.' },
        { status: 500 }
      );
    }

    const q = encodeURIComponent(
      `'${folderId}' in parents and name = '${fileName}' and trashed = false`
    );
    const listRes = await fetch(`${DRIVE_FILES_API}?q=${q}&fields=files(id,name)`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const listJson: any = await listRes.json().catch(() => ({}));
    const matchedFiles: Array<{ id: string; name: string }> = Array.isArray(listJson?.files)
      ? listJson.files
      : [];
    const existingFileId = matchedFiles[0]?.id;

    const payloadToSave = {
      ...body,
      sessionId,
      title,
      folderName: NOAH_FOLDER_NAME,
      savedAt: new Date().toISOString(),
    };

    const boundary = `noah_boundary_${Date.now()}`;
    const metadata: Record<string, any> = existingFileId
      ? {
          name: fileName,
          appProperties: {
            sessionId,
            title,
          },
        }
      : {
          name: fileName,
          parents: [folderId],
          appProperties: {
            sessionId,
            title,
          },
        };

    const multipartBody =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
        metadata
      )}\r\n` +
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
        payloadToSave,
        null,
        2
      )}\r\n--${boundary}--`;

    const uploadUrl = existingFileId
      ? `${DRIVE_UPLOAD_API}/${existingFileId}?uploadType=multipart`
      : `${DRIVE_UPLOAD_API}?uploadType=multipart`;

    const uploadRes = await fetch(uploadUrl, {
      method: existingFileId ? 'PATCH' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    });

    const uploaded: any = await uploadRes.json().catch(() => null);
    if (!uploadRes.ok) {
      return NextResponse.json(
        {
          success: false,
          error: uploaded?.error?.message || '구글 드라이브 저장에 실패했습니다.',
        },
        { status: uploadRes.status }
      );
    }

    return NextResponse.json({
      success: true,
      folderName: NOAH_FOLDER_NAME,
      fileId: uploaded?.id || existingFileId,
      fileName,
      title,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || '세션 저장 중 오류' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const token = await getValidToken();
    if (!token) {
      return NextResponse.json({ success: false, needAuth: true }, { status: 401 });
    }

    const fileId = req.nextUrl.searchParams.get('fileId')?.trim();
    if (!fileId) {
      return NextResponse.json({ success: false, error: '삭제할 파일 ID가 없습니다.' }, { status: 400 });
    }

    const safeId = encodeURIComponent(fileId);
    const delRes = await fetch(`${DRIVE_FILES_API}/${safeId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!delRes.ok && delRes.status !== 404) {
      const errJson: any = await delRes.json().catch(() => ({}));
      return NextResponse.json(
        { success: false, error: errJson?.error?.message || '드라이브 파일 삭제 실패' },
        { status: delRes.status }
      );
    }

    return NextResponse.json({ success: true, deletedFileId: fileId });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || '세션 삭제 중 오류' },
      { status: 500 }
    );
  }
}
