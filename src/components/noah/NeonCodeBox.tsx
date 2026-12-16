"use client";

import React, { useState } from "react";
import { Copy, Check, WrapText, AlignLeft } from "lucide-react";

interface NeonCodeBoxProps {
  language?: string;
  code: string;
}

export function NeonCodeBox({ language = "typescript", code }: NeonCodeBoxProps) {
  const [copied, setCopied] = useState(false);
  const [isWrapped, setIsWrapped] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("클립보드 복사 실패:", err);
    }
  };

  return (
    <div className="relative my-4 rounded-xl border border-cyan-500/50 bg-[#070b14] shadow-[0_0_20px_rgba(6,182,212,0.18)] overflow-hidden transition-all duration-300 hover:shadow-[0_0_25px_rgba(6,182,212,0.3)]">
      {/* 네온 상단 헤더 바 */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-cyan-500/30 bg-cyan-950/30 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <div className="flex gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80 shadow-[0_0_6px_rgba(244,63,94,0.6)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500/80 shadow-[0_0_6px_rgba(245,158,11,0.6)]" />
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80 shadow-[0_0_6px_rgba(16,185,129,0.6)]" />
          </div>
          <span className="ml-2 text-xs font-mono font-bold tracking-wider uppercase text-cyan-300">
            {language}
          </span>
        </div>

        {/* 제어 컨트롤 (줄바꿈 토글 + 복사) */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setIsWrapped(!isWrapped)}
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono text-cyan-200/80 hover:text-cyan-100 hover:bg-cyan-500/20 border border-cyan-500/30 transition-colors"
            title={isWrapped ? "줄바꿈 해제 (가로 스크롤)" : "자동 줄바꿈 켜기 (코드 잘림 방지)"}
          >
            {isWrapped ? <AlignLeft className="w-3.5 h-3.5" /> : <WrapText className="w-3.5 h-3.5" />}
            <span>{isWrapped ? "Nowrap" : "Wrap"}</span>
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-mono font-bold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/40 shadow-[0_0_10px_rgba(6,182,212,0.2)] transition-all"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? "COPIED!" : "COPY"}</span>
          </button>
        </div>
      </div>

      {/* 코드 본문 영역 (가로 스크롤 및 무제한 줄바꿈 보장) */}
      <div className={`p-4 font-mono text-xs md:text-sm leading-relaxed text-cyan-50/90 overflow-x-auto ${isWrapped ? "whitespace-pre-wrap break-all" : "whitespace-pre"}`}>
        <code>{code}</code>
      </div>
    </div>
  );
}
