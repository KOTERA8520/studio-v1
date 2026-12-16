'use client';

import React, { useState } from 'react';

interface NoahGithubPatchModalProps {
  isOpen: boolean;
  onClose: () => void;
  passcode: string;
  onSendToChat?: (filePath: string, content: string) => void;
}

const QUICK_PATHS = [
  'src/app/noah/page.tsx',
  'src/app/api/noah/route.ts',
  'src/app/page.tsx',
  'src/app/api/kotera-chat/route.ts',
];

export default function NoahGithubPatchModal({
  isOpen,
  onClose,
  passcode,
  onSendToChat,
}: NoahGithubPatchModalProps) {
  const [filePath, setFilePath] = useState('src/app/noah/page.tsx');
  const [mode, setMode] = useState<'PATCH' | 'FULL'>('PATCH');
  const [patchInput, setPatchInput] = useState('');
  const [commitMessage, setCommitMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [previewInfo, setPreviewInfo] = useState<{
    oldLineCount: number;
    newLineCount: number;
    patchDetails: string[];
    changed: boolean;
  } | null>(null);
  const [loadedFileContent, setLoadedFileContent] = useState('');

  if (!isOpen) return null;

  const parsePatches = () => {
    const raw = patchInput.trim();
    if (!raw) throw new Error('패치 JSON을 입력해 주세요.');
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.map((item: any) => ({
      search: String(item?.search || ''),
      replace: String(item?.replace ?? ''),
    }));
  };

  const handleReadCurrentFile = async () => {
    setIsLoading(true);
    setErrorMsg('');
    setStatusMsg('');
    setPreviewInfo(null);
    try {
      const res = await fetch('/api/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'READ', path: filePath.trim(), passcode }),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      const contentStr = String(json.content || '');
      setLoadedFileContent(contentStr);
      const resolvedPath = json.path || filePath.trim();
      setStatusMsg(`✓ ${resolvedPath} 불러오기 완료 (총 ${json.lineCount}줄)`);
      if (onSendToChat && contentStr) {
        onSendToChat(resolvedPath, contentStr);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || '파일 조회 실패');
    } finally {
      setIsLoading(false);
    }
  };

  const handlePreview = async () => {
    setIsLoading(true);
    setErrorMsg('');
    setStatusMsg('');
    setPreviewInfo(null);
    try {
      const payload: any = {
        action: 'PREVIEW_PATCH',
        path: filePath.trim(),
        mode,
        passcode,
      };
      if (mode === 'PATCH') {
        payload.patches = parsePatches();
      } else {
        payload.fullContent = patchInput;
      }

      const res = await fetch('/api/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setPreviewInfo({
        oldLineCount: Number(json.oldLineCount || 0),
        newLineCount: Number(json.newLineCount || 0),
        patchDetails: Array.isArray(json.patchDetails) ? json.patchDetails : [],
        changed: Boolean(json.changed),
      });
      setStatusMsg(
        json.changed
          ? '✓ 사전 검증 통과! 아래 [GitHub 커밋 및 배포]를 눌러 반영할 수 있습니다.'
          : '⚠️ 기존 파일과 내용이 동일합니다.'
      );
    } catch (err: any) {
      setErrorMsg(err?.message || '사전 검증 실패');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCommit = async () => {
    if (!previewInfo?.changed) {
      setErrorMsg('먼저 [사전 검증]을 통과해 주세요.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const payload: any = {
        action: 'COMMIT_PATCH',
        path: filePath.trim(),
        mode,
        commitMessage: commitMessage.trim() || `[Noah] Patch ${filePath.trim()}`,
        passcode,
      };
      if (mode === 'PATCH') {
        payload.patches = parsePatches();
      } else {
        payload.fullContent = patchInput;
      }

      const res = await fetch('/api/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setPreviewInfo(null);
      setPatchInput('');
      setStatusMsg(
        `🚀 커밋 완료 (${String(json.commitSha || '').slice(0, 7)})! Cloudflare 자동 빌드가 시작되었습니다.`
      );
    } catch (err: any) {
      setErrorMsg(err?.message || '커밋 실패');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-emerald-500/50 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between bg-[#121824]">
          <div>
            <h3 className="text-sm font-bold text-emerald-300">
              🔧 GitHub 원클릭 자동 패치 (KOTERA8520/studio-v1)
            </h3>
            <p className="text-[11px] text-slate-400">
              사전 매칭 검증 후 안전 커밋 → Cloudflare 자동 빌드·배포 실행
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white text-sm font-bold"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto flex-1 text-xs">
          <div className="space-y-1.5">
            <label className="block text-slate-300 font-semibold">대상 파일 경로</label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_PATHS.map((qp) => (
                <button
                  key={qp}
                  type="button"
                  onClick={() => {
                    setFilePath(qp);
                    setPreviewInfo(null);
                  }}
                  className={`px-2 py-1 rounded border text-[11px] font-mono transition ${
                    filePath === qp
                      ? 'bg-emerald-950 border-emerald-500 text-emerald-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {qp}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={filePath}
                onChange={(e) => {
                  setFilePath(e.target.value);
                  setPreviewInfo(null);
                }}
                className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 font-mono text-xs text-white"
              />
              <button
                type="button"
                onClick={handleReadCurrentFile}
                disabled={isLoading}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-200 border border-slate-700 font-semibold shrink-0"
              >
                📄 현재 파일 읽기
              </button>
              {loadedFileContent && onSendToChat && (
                <button
                  type="button"
                  onClick={() => {
                    onSendToChat(filePath.trim(), loadedFileContent);
                    onClose();
                  }}
                  className="px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white border border-emerald-500 font-semibold shrink-0 shadow animate-pulse"
                  title="현재 읽어온 파일 전문을 김비서 채팅창으로 즉시 보내 분석을 시작합니다"
                >
                  🤖 김비서에게 즉시 분석 요청
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('PATCH');
                setPreviewInfo(null);
              }}
              className={`px-3 py-1.5 rounded-lg border font-semibold ${
                mode === 'PATCH'
                  ? 'bg-indigo-700 border-indigo-500 text-white'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              🔧 부분 패치 (JSON)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('FULL');
                setPreviewInfo(null);
              }}
              className={`px-3 py-1.5 rounded-lg border font-semibold ${
                mode === 'FULL'
                  ? 'bg-indigo-700 border-indigo-500 text-white'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              📄 전체 파일 덮어쓰기
            </button>
          </div>

          <div className="space-y-1">
            <label className="block text-slate-300 font-semibold">
              {mode === 'PATCH'
                ? '패치 JSON 블록 ([{"search": "바꿀 원본", "replace": "새 코드"}])'
                : '새 파일 전체 코드'}
            </label>
            <textarea
              value={patchInput}
              onChange={(e) => {
                setPatchInput(e.target.value);
                setPreviewInfo(null);
              }}
              rows={9}
              placeholder={
                mode === 'PATCH'
                  ? `[\n  {\n    "search": "찾을 기존 코드 블록",\n    "replace": "대체할 새 코드 블록"\n  }\n]`
                  : '전체 코드를 붙여넣으십시오.'
              }
              className="w-full bg-slate-950 border border-slate-700 rounded-lg p-3 font-mono text-xs text-emerald-200 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <input
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder="커밋 메시지 (선택 입력 — 예: 스크롤 고정 및 버튼 추가)"
            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-200"
          />

          {loadedFileContent && (
            <details className="bg-slate-950 border border-slate-800 rounded-lg p-2.5">
              <summary className="cursor-pointer text-cyan-300 font-semibold">
                불러온 현재 파일 원문 보기 ({loadedFileContent.split(/\r?\n/).length}줄)
              </summary>
              <pre className="mt-2 max-h-48 overflow-auto text-[11px] font-mono text-slate-300 whitespace-pre">
                {loadedFileContent}
              </pre>
            </details>
          )}

          {previewInfo && (
            <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-600/60 space-y-1 text-emerald-200">
              <div className="font-bold">
                사전 검증 결과: {previewInfo.oldLineCount}줄 → {previewInfo.newLineCount}줄
              </div>
              {previewInfo.patchDetails.map((d, idx) => (
                <div key={idx} className="text-[11px]">
                  • {d}
                </div>
              ))}
            </div>
          )}

          {statusMsg && (
            <div className="p-2.5 rounded-lg bg-cyan-950/50 border border-cyan-600/60 text-cyan-200 font-semibold">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-950/60 border border-rose-600/60 text-rose-200 font-semibold">
              ⚠️ {errorMsg}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-800 bg-slate-950 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handlePreview}
            disabled={isLoading || !patchInput.trim()}
            className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-bold transition"
          >
            {isLoading ? '처리 중...' : '🔍 사전 검증 (미리보기)'}
          </button>
          <button
            type="button"
            onClick={handleCommit}
            disabled={isLoading || !previewInfo?.changed}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold transition"
          >
            🚀 GitHub 커밋 및 배포
          </button>
        </div>
      </div>
    </div>
  );
}
