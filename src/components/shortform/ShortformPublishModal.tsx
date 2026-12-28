'use client';

import React, { useState } from 'react';

interface ShortformPublishModalProps {
  isOpen: boolean;
  projectTitle: string;
  chapterNumber: number;
  driveConnected: boolean;
  defaultSummaryText?: string;
  copyrightChoice: 'UNSELECTED' | 'YES' | 'NO';
  onChangeCopyrightChoice: (choice: 'UNSELECTED' | 'YES' | 'NO') => void;
  onClose: () => void;
  onPublished?: (message: string) => void;
}

async function compressImageFileToDataUrl(
  file: File,
  maxW = 540,
  quality = 0.8,
): Promise<string> {
  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('이미지 파일을 읽을 수 없습니다.'));
      i.src = objUrl;
    });
    const scale = img.width > maxW ? maxW / img.width : 1;
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('캔버스 생성 실패');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

async function captureVideoFirstFrame(file: File, maxW = 540): Promise<string> {
  const objUrl = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = objUrl;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('timeout')), 5000);
      video.onloadeddata = () => {
        try {
          video.currentTime = Math.min(0.5, (video.duration || 1) / 4);
        } catch {
          window.clearTimeout(timer);
          resolve();
        }
      };
      video.onseeked = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('video decode err'));
      };
    });

    if (!video.videoWidth || !video.videoHeight) return '';
    const scale = video.videoWidth > maxW ? maxW / video.videoWidth : 1;
    const w = Math.max(1, Math.round(video.videoWidth * scale));
    const h = Math.max(1, Math.round(video.videoHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(video, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return '';
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

export function ShortformPublishModal({
  isOpen,
  projectTitle,
  chapterNumber,
  driveConnected,
  defaultSummaryText = '',
  copyrightChoice,
  onChangeCopyrightChoice,
  onClose,
  onPublished,
}: ShortformPublishModalProps) {
  const [uploadMode, setUploadMode] = useState<'ONECLICK' | 'LINK' | 'YOUTUBE'>('ONECLICK');
  const [customTitle, setCustomTitle] = useState('');
  const [coverImage, setCoverImage] = useState('');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const [driveLinkInput, setDriveLinkInput] = useState('');
  const [youtubeLinkInput, setYoutubeLinkInput] = useState('');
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

  const trimmedTitle = customTitle.trim();
  const isYoutube = verifiedFileId.startsWith('YT:');

  const ensureCopyrightConfirmed = (): boolean => {
    if (copyrightChoice === 'NO') {
      setErrorMsg(
        "외부에서 불러온 동영상(숏폼) 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다.",
      );
      return false;
    }
    if (copyrightChoice !== 'YES') {
      setErrorMsg(
        "먼저 '외부에서 불러온 동영상(숏폼)의 저작권 및 법적 책임은 이용자 본인에게 있음을 확인합니다' 항목에서 [예]를 체크해 주세요.",
      );
      return false;
    }
    return true;
  };

  const handleOneClickUpload = async () => {
    if (!ensureCopyrightConfirmed()) return;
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
      if (!coverImage) {
        const autoFrame = await captureVideoFirstFrame(selectedFile);
        if (autoFrame) setCoverImage(autoFrame);
      }

      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('projectTitle', trimmedTitle || projectTitle);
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

      if (!trimmedTitle) {
        const baseName = selectedFile.name.replace(/\.[^.]+$/, '').trim();
        if (baseName) setCustomTitle(baseName);
      }
      setVerifiedFileId(json.fileId);
      setVerifiedFolderInfo(`${json.folderPath} / ${json.fileName}`);
      setNotice(
        '✓ 구글 드라이브 업로드 및 공개 설정 완료! 상품 제목과 대표 이미지를 확인한 뒤 [출판 상점 등록]을 눌러주세요.',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '업로드 중 통신 오류가 발생했습니다.');
      setNotice('');
    } finally {
      setUploading(false);
    }
  };

  const handleVerifyExternalLink = async (type: 'GDRIVE' | 'YOUTUBE') => {
    if (!ensureCopyrightConfirmed()) return;
    const rawLink = (type === 'YOUTUBE' ? youtubeLinkInput : driveLinkInput).trim();
    if (!rawLink) {
      setErrorMsg(
        type === 'YOUTUBE'
          ? '유튜브 영상 주소(일부 공개/공개)를 입력해 주세요.'
          : '구글 드라이브 공유 링크 주소를 입력해 주세요.',
      );
      return;
    }
    setTestingLink(true);
    setErrorMsg('');
    setNotice('연결 테스트 중 (제목·대표컷·시청 가능 여부 확인)...');
    try {
      const res = await fetch('/api/drive/shortform-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ linkType: type, linkOrId: rawLink }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        fileId?: string;
        title?: string;
        thumbnailUrl?: string;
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
      setVerifiedFolderInfo(
        json.title ? `YouTube: ${json.title}` : `ID: ${json.fileId}`,
      );
      if (json.title && !trimmedTitle) {
        setCustomTitle(json.title.slice(0, 80));
      }
      if (json.thumbnailUrl) {
        setCoverImage(json.thumbnailUrl);
      }
      setNotice(
        json.message ||
          '✓ 연결 테스트 성공! 제목과 대표 이미지를 확인한 뒤 [출판 상점 등록]을 눌러주세요.',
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
    if (!ensureCopyrightConfirmed()) return;
    if (!trimmedTitle) {
      setErrorMsg('출판 상점에 등록할 숏폼 제목을 직접 입력해 주세요.');
      return;
    }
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
          title: trimmedTitle,
          chapterNo: chapterNumber,
          isCompleted: 0,
          driveFileId: verifiedFileId,
          coverImage: coverImage || '',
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
        setNotice('이미 동일한 제목의 숏폼 상품이 있습니다. 교체 또는 신규 등록을 선택해 주세요.');
        return;
      }

      if (!res.ok || !json?.success) {
        setErrorMsg(json?.error || '숏폼 출판 등록에 실패했습니다.');
        return;
      }

      const okMsg = `✓ 《${trimmedTitle}》 숏폼 드라마 출판 상점 등록 완료! (300엔스 고정 · 작가 50% 정산)`;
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
              📤 숏폼 드라마 출판 상점 등록 (외부 영상 전용)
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

        {/* 외부 동영상 저작권 책임 확인 */}
        <div className="space-y-2 rounded-xl border border-amber-600/60 bg-slate-950 p-3 text-xs">
          <div className="font-bold text-amber-300">
            🛡️ 외부 동영상(숏폼) 저작권 책임 확인 (필수)
          </div>
          <p className="text-[11px] leading-relaxed text-slate-200">
            외부에서 불러온 동영상(숏폼)의 저작권 및 법적 책임은 이용자 본인에게 있음을 확인합니다.
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-emerald-200">
              <input
                type="checkbox"
                checked={copyrightChoice === 'YES'}
                onChange={(e) => {
                  onChangeCopyrightChoice(e.target.checked ? 'YES' : 'UNSELECTED');
                  setErrorMsg('');
                }}
                className="h-4 w-4 accent-emerald-500"
              />
              <span>예 (책임 확인 및 동의)</span>
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-rose-200">
              <input
                type="checkbox"
                checked={copyrightChoice === 'NO'}
                onChange={(e) => {
                  if (e.target.checked) {
                    onChangeCopyrightChoice('NO');
                    setVerifiedFileId('');
                    setErrorMsg(
                      "외부에서 불러온 동영상(숏폼) 저작권 책임 확인에 '아니오'를 체크하시면 서비스를 이용에 제한이 있습니다.",
                    );
                  } else {
                    onChangeCopyrightChoice('UNSELECTED');
                    setErrorMsg('');
                  }
                }}
                className="h-4 w-4 accent-rose-500"
              />
              <span>아니오</span>
            </label>
          </div>
        </div>

        {/* 방식 선택 3종 탭 */}
        <div className="grid grid-cols-3 gap-1.5 text-[11px]">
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
            🚀 원클릭 업로드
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
            🔗 드라이브 링크
          </button>
          <button
            type="button"
            onClick={() => {
              setUploadMode('YOUTUBE');
              setErrorMsg('');
            }}
            className={`rounded-lg border py-2 font-extrabold transition ${
              uploadMode === 'YOUTUBE'
                ? 'border-rose-400 bg-rose-600/25 text-rose-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            ▶️ 유튜브 링크
          </button>
        </div>

        {uploadMode === 'ONECLICK' ? (
          <div className="space-y-2.5 rounded-xl border border-emerald-700/60 bg-slate-950 p-3.5 text-xs">
            <div className="font-bold text-emerald-300">
              내 PC 완성 MP4 선택 → 구글 드라이브 저장·공개 설정 자동 처리 (최대 50MB)
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="file"
                disabled={copyrightChoice !== 'YES'}
                accept="video/mp4,video/quicktime,video/webm,video/*"
                onChange={async (e) => {
                  if (!ensureCopyrightConfirmed()) return;
                  const f = e.target.files?.[0] || null;
                  setSelectedFile(f);
                  setVerifiedFileId('');
                  setErrorMsg('');
                  if (f && !coverImage) {
                    const frame = await captureVideoFirstFrame(f);
                    if (frame) setCoverImage(frame);
                  }
                }}
                className="flex-1 rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 disabled:opacity-40"
              />
              <button
                type="button"
                disabled={uploading || !selectedFile || copyrightChoice !== 'YES'}
                onClick={() => void handleOneClickUpload()}
                className="rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {uploading ? '업로드·공개 설정 중...' : '드라이브 자동 업로드'}
              </button>
            </div>
          </div>
        ) : uploadMode === 'LINK' ? (
          <div className="space-y-2.5 rounded-xl border border-cyan-700/60 bg-slate-950 p-3.5 text-xs">
            <div className="font-bold text-cyan-300">⚠️ 구글 드라이브 링크 등록 주의사항</div>
            <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-slate-300">
              <li>구글 드라이브 파일 우클릭 → <strong>[공유]</strong> → 일반 액세스를 <strong>[링크가 있는 모든 사용자 (뷰어)]</strong>로 변경</li>
              <li>[링크 복사] 후 붙여넣고 <strong>[🔍 연결 테스트]</strong>를 눌러주세요.</li>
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
                disabled={testingLink || !driveLinkInput.trim() || copyrightChoice !== 'YES'}
                onClick={() => void handleVerifyExternalLink('GDRIVE')}
                className="shrink-0 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-cyan-500 disabled:opacity-40"
              >
                {testingLink ? '확인 중...' : '🔍 연결 테스트'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5 rounded-xl border border-rose-700/60 bg-slate-950 p-3.5 text-xs">
            <div className="font-bold text-rose-300">▶️ 유튜브(일부 공개 · Unlisted) 링크 등록 안내</div>
            <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-relaxed text-slate-300">
              <li>유튜브 공개 상태를 <strong>[일부 공개]</strong>로 설정한 뒤 링크를 붙여넣고 <strong>[🔍 연결 테스트]</strong>를 눌러주세요.</li>
              <li>연결 성공 시 <strong>유튜브 영상 제목과 대표 썸네일</strong>이 자동으로 불러와집니다.</li>
            </ol>
            <div className="flex gap-2 pt-1">
              <input
                type="text"
                value={youtubeLinkInput}
                onChange={(e) => {
                  setYoutubeLinkInput(e.target.value);
                  setVerifiedFileId('');
                  setErrorMsg('');
                }}
                placeholder="https://youtube.com/shorts/... 또는 https://youtu.be/..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500"
              />
              <button
                type="button"
                disabled={testingLink || !youtubeLinkInput.trim() || copyrightChoice !== 'YES'}
                onClick={() => void handleVerifyExternalLink('YOUTUBE')}
                className="shrink-0 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-extrabold text-white hover:bg-rose-500 disabled:opacity-40"
              >
                {testingLink ? '확인 중...' : '🔍 연결 테스트'}
              </button>
            </div>
          </div>
        )}

        {/* 출판 상점 제목 직접 입력 (필수) */}
        <div className="space-y-1 rounded-xl border border-amber-500/50 bg-slate-950 p-3 text-xs">
          <label className="block font-bold text-amber-300">
            🏷️ 출판 상점 등록 제목 (직접 입력 필수)
          </label>
          <input
            type="text"
            maxLength={80}
            value={customTitle}
            onChange={(e) => {
              setCustomTitle(e.target.value);
              setDupItem(null);
            }}
            placeholder="상점에 진열될 숏폼 제목을 직접 타이핑하세요 (유튜브 연결 시 자동 입력 후 수정 가능)"
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-bold text-white placeholder:text-slate-500"
          />
        </div>

        {/* 대표(대문) 이미지 설정 */}
        <div className="space-y-2 rounded-xl border border-cyan-700/60 bg-slate-950 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-cyan-300">
              🖼️ 상점 대표(대문) 이미지 설정 (웹툰 15컷 미사용)
            </span>
            {coverImage && (
              <button
                type="button"
                onClick={() => setCoverImage('')}
                className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300 hover:bg-slate-700"
              >
                대문 비우기
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="h-20 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
              {coverImage ? (
                <img src={coverImage} alt="대표 대문" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full items-center justify-center p-1 text-center text-[9px] text-slate-500">
                  대표컷 없음
                </div>
              )}
            </div>
            <div className="flex-1 space-y-1.5">
              <p className="text-[11px] text-slate-300">
                유튜브 링크는 썸네일이 자동 적용되며, 별도 대문 이미지(JPG/PNG)를 직접 올리실 수도 있습니다.
              </p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/*"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  try {
                    const dataUrl = await compressImageFileToDataUrl(f);
                    setCoverImage(dataUrl);
                    setErrorMsg('');
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : '이미지 변환 실패');
                  }
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
              />
            </div>
          </div>
        </div>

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
                src={
                  isYoutube
                    ? `https://www.youtube.com/embed/${verifiedFileId.slice(3)}?rel=0`
                    : `https://drive.google.com/file/d/${verifiedFileId}/preview`
                }
                title="연결 테스트 미리보기"
                allow="autoplay; fullscreen; encrypted-media"
                allowFullScreen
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
            판매가 300엔스 고정 및 수익배분 50:50(작가 150엔스 / 운영 150엔스)에 동의하며, 구매 인증 회원에게 영상을 제공합니다.
          </span>
        </label>

        {dupItem && (
          <div className="space-y-2 rounded-lg border border-amber-400/70 bg-amber-950/50 p-3 text-xs">
            <div className="font-bold text-amber-200">
              ⚠️ 동일 제목의 상품이 이미 존재합니다: {dupItem.title} (v{dupItem.revision})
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
              disabled={
                publishing ||
                !trimmedTitle ||
                !verifiedFileId ||
                !agreedSplit ||
                copyrightChoice !== 'YES'
              }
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