'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ModelTier } from '@/types/studio';

interface DaChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

interface DaChatWidgetProps {
  daTitle: string;
  isChairman: boolean;
  driveConnected: boolean;
  hasConfirmedChapter: boolean;
  hasConfirmedVideo: boolean;
  mode?: 'STUDIO' | 'SHOP';
  studioContext: {
    activeStage: string;
    projectTitle: string;
    currentChapter: number;
    genre: string;
    selectedTier: ModelTier;
  };
  onSessionUpdate?: (next: {
    driveConnected: boolean;
    userName: string;
    isChairman: boolean;
  }) => void;
}

export default function DaChatWidget({
  daTitle,
  isChairman,
  driveConnected,
  hasConfirmedChapter,
  hasConfirmedVideo,
  mode = 'STUDIO',
  studioContext,
  onSessionUpdate,
}: DaChatWidgetProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [messages, setMessages] = useState<DaChatMessage[]>([]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (messages.length === 0) {
      setMessages([
        {
          id: 'da-welcome',
          role: 'model',
          text:
            mode === 'SHOP'
              ? `${daTitle}, 엔스튜디오 출판 상점에 오신 것을 환영합니다! 오늘의 신작·이달의 화제작·수면용 보이스북·숏폼/웹툰 코너 안내와 엔스포인트 충전·열람 방법을 편하게 물어보십시오.`
              : `${daTitle}, 반갑습니다. 엔스튜디오 감독비서(DA)입니다. 작업실 사용 방법이나 웹소설·웹툰·숏폼 연출에 대해 무엇이든 물어보십시오.`,
        },
      ]);
    }
  }, [daTitle, messages.length, mode]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isOpen]);

  const handleSend = async (e?: React.FormEvent, presetText?: string) => {
    if (e) e.preventDefault();
    const raw = (presetText ?? input).trim();
    if (!raw || isSending) return;

    const looksLikeAuth = raw.includes('나야') && raw.length >= 8;
    const displayUserText = looksLikeAuth ? '나야 (본인 인증 코드 입력)' : raw;

    const userMsg: DaChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: displayUserText,
    };

    const historyForApi = messages
      .filter((m) => m.id !== 'da-welcome')
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setIsSending(true);

    try {
      const res = await fetch('/api/da', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          message: raw,
          history: historyForApi,
          mode,
          hasConfirmedChapter,
          hasConfirmedVideo,
          studioContext,
        }),
      });

      const json: any = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `DA 응답 오류 (HTTP ${res.status})`);
      }

      if (
        onSessionUpdate &&
        typeof json.isChairman === 'boolean' &&
        typeof json.driveConnected === 'boolean'
      ) {
        onSessionUpdate({
          driveConnected: Boolean(json.driveConnected),
          userName: String(json.userName || ''),
          isChairman: Boolean(json.isChairman),
        });
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}`,
          role: 'model',
          text: String(json.reply || ''),
        },
      ]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'model',
          text:
            err?.message ||
            '일시적인 통신 지연이 발생했습니다. 잠시 후 다시 말씀해 주십시오.',
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleLockChairman = async () => {
    if (isSending) return;
    setIsSending(true);
    try {
      const res = await fetch('/api/da', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action: 'LOCK_CHAIRMAN' }),
      });
      const json: any = await res.json().catch(() => null);
      if (res.ok && json?.success) {
        onSessionUpdate?.({
          driveConnected: Boolean(json.driveConnected),
          userName: String(json.userName || ''),
          isChairman: false,
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `lock-${Date.now()}`,
            role: 'model',
            text: String(json.reply || '총감독 모드가 잠금 처리되었습니다.'),
          },
        ]);
      }
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="fixed bottom-4 left-4 z-40">
      {!isOpen ? (
        <button
          onClick={() => setIsOpen(true)}
          className={`px-4 py-2.5 rounded-full border shadow-2xl text-xs font-bold flex items-center gap-2 transition ${
            isChairman
              ? 'bg-amber-950/95 hover:bg-amber-900 text-amber-200 border-amber-500'
              : 'bg-slate-900/95 hover:bg-slate-800 text-emerald-300 border-emerald-500/70'
          }`}
        >
          <span>{mode === 'SHOP' ? '🏪' : '🎬'}</span>
          <span>{mode === 'SHOP' ? '상점 안내비서 (DA)' : '감독비서 (DA)'}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-950/80 text-slate-200 border border-slate-700">
            {daTitle}
          </span>
        </button>
      ) : (
        <div className="w-[340px] sm:w-[390px] h-[480px] bg-slate-900 border border-emerald-500/60 rounded-xl shadow-2xl flex flex-col overflow-hidden">
          <div className="px-3.5 py-2.5 bg-[#121824] border-b border-slate-800 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                <span>{mode === 'SHOP' ? '🏪 상점 안내비서 (DA)' : '🎬 감독비서 (DA)'}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded border ${
                    isChairman
                      ? 'bg-amber-950/80 text-amber-200 border-amber-500/70'
                      : 'bg-slate-950 text-cyan-200 border-slate-700'
                  }`}
                >
                  {daTitle}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 truncate mt-0.5">
                {mode === 'SHOP'
                  ? '코너 소개 · 열람 · 엔스 충전 안내 중'
                  : driveConnected
                    ? '작업실 입장 상태 · 창작/연출 지원 중'
                    : '비로그인 상태 · 사용법 및 창작 코칭 지원'}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isChairman && (
                <button
                  onClick={handleLockChairman}
                  disabled={isSending}
                  className="text-[10px] px-2 py-1 rounded bg-rose-950 hover:bg-rose-900 text-rose-200 border border-rose-700 font-semibold"
                  title="총감독 인증 즉시 잠금"
                >
                  잠금
                </button>
              )}
              <button
                onClick={() => setIsOpen(false)}
                className="text-slate-400 hover:text-white text-sm font-bold px-1.5"
              >
                ✕
              </button>
            </div>
          </div>

          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs bg-slate-950/80"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${
                  m.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-3 py-2 whitespace-pre-wrap leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-slate-800 text-slate-100 border border-slate-700'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            ))}
            {isSending && (
              <div className="flex justify-start">
                <div className="rounded-lg px-3 py-2 bg-slate-800 text-emerald-300 border border-slate-700 text-[11px]">
                  감독비서(DA)가 답변을 정리 중입니다...
                </div>
              </div>
            )}
          </div>

          {mode === 'SHOP' && (
            <div className="px-2.5 py-1.5 bg-slate-900 border-t border-slate-800 flex flex-wrap gap-1.5 text-[10px]">
              {['오늘의 신작 알려줘', '수면용 작품 추천', '엔스 충전 방법'].map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={isSending}
                  onClick={() => void handleSend(undefined, q)}
                  className="rounded-full border border-emerald-500/50 bg-emerald-950/50 px-2.5 py-1 font-semibold text-emerald-200 hover:bg-emerald-900/70 disabled:opacity-40"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={handleSend}
            className="p-2.5 bg-[#121824] border-t border-slate-800 flex items-center gap-2"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={mode === 'SHOP' ? '코너 추천, 열람 방법, 엔스 충전 질문...' : '사용법, 연출 질문 또는 메시지 입력...'}
              className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={!input.trim() || isSending}
              className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold transition shrink-0"
            >
              전송
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
