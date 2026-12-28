'use client';

import React, { useState } from 'react';

interface ShortformPublishModalProps {
  isOpen: boolean;
  projectTitle: string;
  chapterNumber: number;
  driveConnected: boolean;
  defaultSummaryText?: string;
  onClose: () => void;
  onPublished?: (message: string) => void;
}

export function ShortformPublishModal({
  isOpen,
  projectTitle,
  chapterNumber,
  driveConnected,
  defaultSummaryText = '',
  onClose,
  onPublished,
}: ShortformPublishModalProps) {
  const [uploadMode, setUploadMode] = useState<'ONECLICK' | 'LINK'>('ONECLICK');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const [driveLinkInput, setDriveLinkInput] = useState('');
  const [testingLink, setTestingLink] = useState(false);

  const [verifiedFileId, setVerifiedFileId] = useState('');
  const [verifiedFolderInfo, setVerifiedFolderInfo] = useState('');
  const [descriptionText, setDescriptionText] = useState(defaultSummaryText);
  const [agreedSplit, setAgreedSplit] = useState(true);

  const [publishing, setPublishing] = useState(false);
  const [notice, setNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [dupItem, setDupItem] = useState<{
    id: string;
    title: string;
    revision: number;
  } | null>(null);

  if (!isOpen) return null;

  const shopTitle = `${projectTitle} (제${chapterNumber}장)`;

  const handleOneClickUpload = async () => {
    if (!driveConnected) {
      setErrorMsg('상단 [스튜디오 작업실 입장하기]로 구글 드라이브를 먼저 연결해 주세요.');
      return;
    }
    if (!selectedFile) {
      setErrorMsg('완성된 숏폼 영상 파일(MP4 등)을 먼저 선택해 주세요.');
      return;
    }
    setUploading(true);
    setErrorMsg('');
    setNotice('구글 드라이브 업로드 및 공개 권한 자동 설정 중...');
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('projectTitle', projectTitle);
      fd.append('chapterNumber', String(chapterNumber));

      const res = await fetch('/api/drive/shortform-upload', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        fileId?: string;
        fileName?: string;
        folderPath?: string;
        error?: string;
      } | null;

      if (!res.ok || !json?.success || !json.fileId) {
        setErrorMsg(json?.error || `업로드 실패 (HTTP ${res.status})`);
        setNotice('');
        return;
      }

      setVerifiedFileId(json.fileId);
      setVerifiedFolderInfo(`${json.folderPath} / ${json.fileName}`);
      setNotice(
        '✓ 구글 드라이브 업로드 및 공개 설정 완료! 아래 미리보기를 확인하신 뒤 [출판 상점 등록]만 누르시면 됩니다.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '업로드 중 통신 오류가 발생했습니다.');
      setNotice('');
    } finally {
      setUploading(false);
    }
  };

  const handleVerifyDriveLink = async () => {
    if (!driveLinkInput.trim()) {
      setErrorMsg('구글 드라이브 공유 링크 주소를 입력해 주세요.');
      return;
    }
    setTestingLink(true);
    setErrorMsg('');
    setNotice('연결 테스트 중 (다른 회원 열람 가능 여부 확인)...');
    try {
      const res = await fetch('/api/drive/shortform-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ linkOrId: driveLinkInput.trim() }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        fileId?: string;
        message?: string;
        error?: string;
      } | null;

      if (!res.ok || !json?.success || !json.fileId) {
        setVerifiedFileId('');
        setErrorMsg(json?.error || '연결 테스트에 실패했습니다.');
        setNotice('');
        return;
      }

      setVerifiedFileId(json.fileId);
      setVerifiedFolderInfo(`Drive File ID: ${json.fileId}`);
      setNotice(
        json.message ||
          '✓ 연결 테스트 성공! 이제 아래 [출판 상점 등록]만 누르시면 완료됩니다.',
      );
    } catch {
      setVerifiedFileId('');
      setErrorMsg('연결 테스트 중 통신 오류가 발생했습니다.');
      setNotice('');
    } finally {
      setTestingLink(false);
    }
  };

  const handlePublish = async (publishMode?: 'REPLACE' | 'NEW', targetItemId?: string) => {
    if (!verifiedFileId) {
      setErrorMsg('먼저 영상 업로드 또는 연결 테스트를 완료해 주세요.');
      return;
    }
    if (!agreedSplit) {
      setErrorMsg('수익배분 50:50 및 운영 정책에 동의해 주세요.');
      return;
    }

    setPublishing(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/shop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'PUBLISH',
          category: 'shortform',
          title: shopTitle,
          chapterNo: chapterNumber,
          isCompleted: 0,
          driveFileId: verifiedFileId,
          contentText: descriptionText.trim(),
          agreedRevenueSplit: true,
          ...(publishMode ? { publishMode } : {}),
          ...(targetItemId ? { targetItemId } : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        duplicateFound?: boolean;
        existingItem?: { id: string; title: string; revision: number };
        message?: string;
        error?: string;
      } | null;

      if (res.status === 409 && json?.duplicateFound && json.existingItem) {
        setDupItem(json.existingItem);
        setNotice('이미 등록된 숏폼 상품이 있습니다. 교체 또는 신규 등록을 선택해 주세요.');
        return;
      }

      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || '숏폼 출판 등록에 실패했습니다.');
        return;
      }

      const okMsg = `✓ 《${shopTitle}》 숏폼 드라마 출판 상점 등록 완료! (300엔스 고정 · 작가 50% 정산)`;
      onPublished?.(okMsg);
      onClose();
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-xl flex-col gap-3.5 overflow-y-auto rounded-2xl border border-amber-500/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-amber-300">
              📤 숏폼 드라마 출판 상점 등록 ({shopTitle})
            </h3>
            <p className="mt-0.5 text-[11px] text-slate-300">
              판매가 <strong className="text-amber-200">300엔스 고정</strong> · 수익배분 <strong>50:50</strong> (작가 150엔스 / 운영 150엔스)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-sm font-bold text-slate-400 hover:text-white"
          >
            ✕
          </button>
        </div>

        {/* 방식 선택 탭 */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <button
            type="button"
            onClick={() => {
              setUploadMode('ONECLICK');
              setErrorMsg('');
            }}
            className={`rounded-lg border py-2 font-extrabold transition ${
              uploadMode === 'ONECLICK'
                ? 'border-emerald-400 bg-emerald-600/25 text-emerald-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            🚀 원클릭 자동 업로드 (추천)
          </button>
          <button
            type="button"
            onClick={() => {
              setUploadMode('LINK');
              setErrorMsg('');
            }}
            className={`rounded-lg border py-2 font-extrabold transition ${
              uploadMode === 'LINK'
                ? 'border-cyan-400 bg-cyan-600/25 text-cyan-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            🔗 드라이브 링크 직접 등록
          </button>
        </div>

        {uploadMode === 'ONECLICK' ? (
          <div className="space-y-2.5 rounded-xl border border-emerald-700/60 bg-slate-950 p-3.5 text-xs">
            <div className="font-bold text-emerald-300">
              내 PC의 완성 MP4 파일을 선택하면 구글 드라이브 저장·공개 설정까지 자동 처리됩니다
            </div>
            <p className="text-[11px] leading-relaxed text-slate-300">
              • 별도로 구글 드라이브 창에 들어가 공유 설정을 바꿀 필요가 없습니다. (최대 50MB)
              <br />• 300엔스를 결제한 인증 회원에게만 웹 스트리밍 재생 및 다운로드가 열립니다.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="file"
                accept="video/mp4,video/quicktime,video/webm,video/*"
                onChange={(e) => {
                  const f = e.target.files?.[0] || null;
                  setSelectedFile(f);
                  setVerifiedFileId('');
                  setErrorMsg('');
                }}
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200"
              />
              <button
                type="button"
                disabled={uploading || !selectedFile}
                onClick={() => void handleOneClickUpload()}
                className="rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {uploading ? '업로드·공개 설정 중...' : '드라이브 자동 업로드'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5 rounded-xl border border-cyan-700/60 bg-slate-950 p-3.5 text-xs">
            <div className="font-bold text-cyan-300">
              ⚠️ 링크 등록 전 필수 주의사항 (실수 방지 안내)
            </div>
            <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-slate-300">
              <li>구글 드라이브에 완성 영상(MP4)을 올린 뒤 파일 우클릭 → <strong>[공유]</strong> 클릭</li>
              <li>일반 액세스를 반드시 <strong>[제한됨] → [링크가 있는 모든 사용자 (뷰어)]</strong>로 변경</li>
              <li>[링크 복사] 후 아래 칸에 붙여넣고 <strong>[🔍 연결 테스트]</strong>를 꼭 눌러주세요.</li>
            </ol>
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={driveLinkInput}
                onChange={(e) => {
                  setDriveLinkInput(e.target.value);
                  setVerifiedFileId('');
                  setErrorMsg('');
                }}
                placeholder="https://drive.google.com/file/d/.../view"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500"
              />
              <button
                type="button"
                disabled={testingLink || !driveLinkInput.trim()}
                onClick={() => void handleVerifyDriveLink()}
                className="shrink-0 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-cyan-500 disabled:opacity-40"
              >
                {testingLink ? '확인 중...' : '🔍 연결 테스트'}
              </button>
            </div>
          </div>
        )}

        {/* 연결 성공 + 웹 스트리밍 미리보기 */}
        {verifiedFileId && (
          <div className="space-y-2 rounded-xl border border-emerald-500/70 bg-emerald-950/25 p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-emerald-300">
                ✓ 연결 확인 완료 · 웹 스트리밍 미리보기
              </span>
              <span className="truncate text-[10px] text-slate-300">{verifiedFolderInfo}</span>
            </div>
            <div className="mx-auto w-full max-w-[200px] overflow-hidden rounded-lg border border-slate-700 bg-black">
              <iframe
                src={`https://drive.google.com/file/d/${verifiedFileId}/preview`}
                title="연결 테스트 미리보기"
                allow="autoplay; fullscreen"
                className="aspect-[9/16] w-full border-0"
              />
            </div>
          </div>
        )}

        <div className="space-y-1 text-xs">
          <label className="block text-[11px] font-semibold text-slate-300">
            작품 소개 / 숏폼 줄거리 (상점 열람 화면에 함께 표시 · 선택)
          </label>
          <textarea
            rows={2}
            value={descriptionText}
            onChange={(e) => setDescriptionText(e.target.value)}
            placeholder="시청자에게 보여줄 간단한 숏폼 드라마 소개를 입력하세요."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-2 text-xs text-slate-100"
          />
        </div>

        <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2.5 text-[11px] font-semibold text-amber-100">
          <input
            type="checkbox"
            checked={agreedSplit}
            onChange={(e) => setAgreedSplit(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-amber-500"
          />
          <span>
            판매가 300엔스 고정 및 수익배분 50:50(작가 150엔스 / 운영 150엔스)에 동의하며, 구매 인증 회원에게 스트리밍·다운로드를 제공합니다.
          </span>
        </label>

        {dupItem && (
          <div className="space-y-2 rounded-lg border border-amber-400/70 bg-amber-950/50 p-3 text-xs">
            <div className="font-bold text-amber-200">
              ⚠️ 동일 상품이 이미 존재합니다: {dupItem.title} (v{dupItem.revision})
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={publishing}
                onClick={() => void handlePublish('REPLACE', dupItem.id)}
                className="rounded-lg bg-emerald-600 py-2 font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                🔄 기존 상품 교체
              </button>
              <button
                type="button"
                disabled={publishing}
                onClick={() => void handlePublish('NEW')}
                className="rounded-lg bg-indigo-600 py-2 font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                ✨ 새 상품 등록
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-rose-500/60 bg-rose-950/50 px-3 py-2 text-xs font-semibold text-rose-200">
            {errorMsg}
          </div>
        )}
        {notice && (
          <div className="rounded-lg border border-emerald-500/60 bg-emerald-950/40 px-3 py-2 text-xs font-semibold text-emerald-200">
            {notice}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-slate-800 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            취소
          </button>
          {!dupItem && (
            <button
              type="button"
              disabled={publishing || !verifiedFileId || !agreedSplit}
              onClick={() => void handlePublish()}
              className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {publishing ? '출판 등록 중...' : '동의 및 출판 상점 등록 (300엔스)'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}