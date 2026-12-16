"use client";

import React, { useState } from "react";

// Lucide 아이콘을 대체하는 순수 인라인 SVG 컴포넌트 (패키지 의존성 완전 제거)
const CopyIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const CheckIcon = () => (
  <svg className="w-4 h-4 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <polyline points="20 6 9 17 4 12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const WrapTextIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <line x1="3" y1="6" x2="21" y2="6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M3 12h15a3 3 0 1 1 0 6h-4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <polyline points="16 16 14 18 16 20" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <line x1="3" y1="18" x2="10" y2="18" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const AlignLeftIcon = () => (
  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <line x1="21" y1="6" x2="3" y2="6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <line x1="15" y1="12" x2="3" y2="12" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <line x1="17" y1="18" x2="3" y2="18" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

interface NeonCodeBoxProps {
  code: string;
  language?: string;
  title?: string;
}

export default function NeonCodeBox({
  code,
  language = "typescript",
  title = "Terminal / Code",
}: NeonCodeBoxProps) {
  const [copied, setCopied] = useState(false);
  const [isWrap, setIsWrap] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="w-full my-4 rounded-xl overflow-hidden border border-slate-800 bg-[#0d1117] shadow-2xl">
      {/* 헤더 바 */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-slate-900/80 border-b border-slate-800 backdrop-blur-sm">
        <div className="flex items-center space-x-2">
          <div className="w-3 h-3 rounded-full bg-rose-500/80" />
          <div className="w-3 h-3 rounded-full bg-amber-500/80" />
          <div className="w-3 h-3 rounded-full bg-emerald-500/80" />
          <span className="ml-2 text-xs font-mono text-slate-400 font-medium tracking-wide">
            {title} ({language})
          </span>
        </div>
        
        {/* 컨트롤 버튼부 */}
        <div className="flex items-center space-x-1.5">
          <button
            onClick={() => setIsWrap(!isWrap)}
            title={isWrap ? "줄바꿈 해제" : "자동 줄바꿈"}
            className="p-1.5 text-slate-400 hover:text-cyan-400 hover:bg-slate-800 rounded-md transition-all duration-200"
          >
            {isWrap ? <AlignLeftIcon /> : <WrapTextIcon />}
          </button>
          <button
            onClick={handleCopy}
            title="코드 복사"
            className="flex items-center space-x-1 px-2 py-1 text-xs text-slate-400 hover:text-emerald-400 hover:bg-slate-800 rounded-md transition-all duration-200"
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            <span className="font-mono">{copied ? "Copied!" : "Copy"}</span>
          </button>
        </div>
      </div>

      {/* 코드 영역 */}
      <pre
        className={`p-4 font-mono text-sm leading-relaxed text-slate-200 ${
          isWrap ? "whitespace-pre-wrap break-all" : "overflow-x-auto whitespace-pre"
        }`}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}