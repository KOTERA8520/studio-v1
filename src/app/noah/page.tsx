'use client';

import React, { useState, useEffect, useRef } from 'react';

interface ChatAttachment {
  name: string;
  mimeType: string;
  data: string; // Base64
}

interface MessageItem {
  id: string;
  role: 'user' | 'model';
  text: string;
  attachments?: ChatAttachment[];
}

interface SessionItem {
  id: string;
  name: string;
  modifiedTime: string;
}

export default function NoahCommandCenterPage() {
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [passcodeError, setPasscodeError] = useState('');

  const [persona, setPersona] = useState<'secretary' | 'lawyer' | 'rnd'>('secretary');
  const [customSystemInstruction, setCustomSystemInstruction] = useState('');
  const [isSysPanelOpen, setIsSysPanelOpen] = useState(false);

  const [messages, setMessages] = useState<MessageItem[]>([
    {
      id: 'init-1',
      role: 'model',
      text: '사단법인 한국기술개발협회 협회장님, 안녕하십니까. 하이드로젠 엔진 기반 전담 최고 전략 사령부입니다. 명령을 내려주십시오.',
    },
  ]);
  const [inputMessage, setInputMessage] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);

  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState(`session_${Date.now()}`);
  const [currentSessionTitle, setCurrentSessionTitle] = useState('새 집무 대화');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [driveSyncNotice, setDriveSyncNotice] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: isStreaming ? 'auto' : 'smooth',
    });
  }, [messages, isStreaming]);

  const fetchSessionsFromDrive = async () => {
    try {
      const res = await fetch('/api/noah/session');
      const json: any = await res.json().catch(() => null);
      if (json?.success && Array.isArray(json.sessions)) {
        setSessions(json.sessions);
      }
    } catch {}
  };

  useEffect(() => {
    if (isAuthorized) {
      fetchSessionsFromDrive();
    }
  }, [isAuthorized]);

  useEffect(() => {
    if (!isAuthorized || messages.length <= 1 || isStreaming) return;
    const timer = setTimeout(async () => {
      try {
        setDriveSyncNotice('구글 드라이브 저장 중...');
        const res = await fetch('/api/noah/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: currentSessionId,
            title: currentSessionTitle,
            persona,
            messages,
          }),
        });
        const json: any = await res.json().catch(() => ({}));
        if (json?.success) {
          setDriveSyncNotice('✓ 구글 드라이브 저장됨');
          fetchSessionsFromDrive();
          setTimeout(() => setDriveSyncNotice(''), 2000);
        }
      } catch {
        setDriveSyncNotice('');
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, [messages, isAuthorized, currentSessionId, currentSessionTitle, persona, isStreaming]);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode === '1q2w3e4r**' || passcode === '1ㅂ2ㅈ3ㄷ4ㄱ**') {
      setIsAuthorized(true);
      setPasscodeError('');
    } else {
      setPasscodeError('인증번호가 일치하지 않습니다.');
    }
  };

  const handleLoadSession = async (fileId: string) => {
    try {
      setDriveSyncNotice('대화 불러오는 중...');
      const res = await fetch(`/api/noah/session?fileId=${fileId}`);
      const json: any = await res.json().catch(() => null);
      if (json?.success && json?.sessionData) {
        const data = json.sessionData;
        setMessages(data.messages || []);
        setCurrentSessionId(data.sessionId || fileId);
        setCurrentSessionTitle(data.title || '집무 대화');
        if (data.persona) setPersona(data.persona);
        setDriveSyncNotice('✓ 불러오기 완료');
        setTimeout(() => setDriveSyncNotice(''), 2000);
      }
    } catch {
      setDriveSyncNotice('불러오기 실패');
      setTimeout(() => setDriveSyncNotice(''), 2000);
    }
  };

  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const reader = new FileReader();
      reader.onload = () => {
        const base64Str = String(reader.result).split(',')[1] || '';
        setAttachments((prev) => [
          ...prev,
          {
            name: file.name,
            mimeType: file.type || 'application/octet-stream',
            data: base64Str,
          },
        ]);
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  // ★ 줄 단위 버퍼링이 적용된 스트리밍 파서 (청크 잘림으로 인한 토큰 누락 방지)
  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = inputMessage.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming) return;

    const userMsg: MessageItem = {
      id: `msg_${Date.now()}`,
      role: 'user',
      text: trimmed,
      attachments: attachments.length > 0 ? [...attachments] : undefined,
    };

    if (messages.length <= 1 && trimmed) {
      setCurrentSessionTitle(trimmed.slice(0, 15));
    }

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInputMessage('');
    setAttachments([]);
    setIsStreaming(true);

    const modelMsgId = `model_${Date.now()}`;
    setMessages((prev) => [...prev, { id: modelMsgId, role: 'model', text: '' }]);

    const flushMessageText = (textToRender: string) => {
      setMessages((prev) =>
        prev.map((msg) => (msg.id === modelMsgId ? { ...msg, text: textToRender } : msg))
      );
    };

    try {
      const res = await fetch('/api/noah', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          persona,
          customSystemInstruction,
          messages: nextMessages.map((m) => ({
            role: m.role,
            text: m.text,
            attachments: m.attachments,
          })),
        }),
      });

      if (!res.ok) {
        const json: any = await res.json().catch(() => ({}));
        throw new Error(json?.error || `HTTP ${res.status}`);
      }

      const reader = res.body?.getReader();
      const decoder = new TextDecoder('utf-8');
      let streamedFullText = '';
      let lineBuffer = '';

      const processSseLine = (rawLine: string) => {
        const trimmedLine = rawLine.trim();
        if (!trimmedLine.startsWith('data:')) return;
        const dataStr = trimmedLine.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') return;

        try {
          const parsed = JSON.parse(dataStr);
          const parts = parsed?.candidates?.[0]?.content?.parts;
          if (Array.isArray(parts)) {
            for (const p of parts) {
              if (typeof p?.text === 'string' && p?.thought !== true) {
                streamedFullText += p.text;
              }
            }
          }
          flushMessageText(streamedFullText);
        } catch {
          // 온전한 JSON 라인이 아닐 경우 무시 (버퍼로 재조립됨)
        }
      };

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          lineBuffer += decoder.decode(value, { stream: true });
          const lines = lineBuffer.split('\n');
          // 마지막 요소는 아직 개행(\n)이 오지 않은 미완성 줄이므로 버퍼에 보관
          lineBuffer = lines.pop() ?? '';

          for (const line of lines) {
            processSseLine(line);
          }
        }

        // 스트림 종료 후 버퍼에 남은 마지막 줄 처리
        lineBuffer += decoder.decode();
        if (lineBuffer.trim()) {
          processSseLine(lineBuffer);
        }
      }
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === modelMsgId
            ? { ...msg, text: `⚠️ 하이드로젠 응답 오류: ${err?.message || '통신 실패'}` }
            : msg
        )
      );
    } finally {
      setIsStreaming(false);
    }
  };

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 font-sans text-slate-100">
        <form onSubmit={handleUnlock} className="bg-slate-900 border border-emerald-500/50 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-4 shadow-2xl">
          <div className="text-center space-y-2">
            <div className="text-3xl">🏛️</div>
            <h1 className="text-xl font-bold text-emerald-400">사단법인 한국기술개발협회</h1>
            <p className="text-xs text-slate-400">협회장님 전용 하이드로젠 전략 사령부 (noah.kotera.or.kr)</p>
          </div>
          <div className="space-y-1.5 pt-2">
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="협회장 인증번호 입력"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2.5 text-center text-sm font-semibold tracking-wider text-emerald-300 focus:outline-none focus:border-emerald-400"
              autoFocus
            />
            {passcodeError && <div className="text-[11px] text-rose-400 text-center">{passcodeError}</div>}
          </div>
          <button type="submit" className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition shadow-lg">
            집무실 입장하기 →
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-[#121824] px-4 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="text-xl">🏛️</span>
          <div>
            <h1 className="text-sm font-bold text-emerald-400 flex items-center gap-2">
              KOTERA 최고 전략 사령부
              <span className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-700/60 px-2 py-0.5 rounded font-mono">
                gemini-4-hydrogen (US Relay)
              </span>
            </h1>
            <p className="text-[11px] text-slate-400">noah.kotera.or.kr · 전담 수석 비서실</p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {driveSyncNotice && <span className="text-cyan-300 font-mono text-[11px] animate-pulse">{driveSyncNotice}</span>}
          <button
            onClick={() => setIsSysPanelOpen((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
              isSysPanelOpen ? 'bg-indigo-700 text-white border-indigo-500' : 'bg-slate-900 text-slate-300 border-slate-700'
            }`}
          >
            ⚙️ System Instructions
          </button>
          <button
            onClick={() => setIsAuthorized(false)}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-300 border border-slate-700 text-xs"
          >
            집무실 잠금
          </button>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        <aside className="w-64 border-r border-slate-800 bg-slate-950 p-3 flex flex-col gap-3">
          <button
            onClick={() => {
              setCurrentSessionId(`session_${Date.now()}`);
              setCurrentSessionTitle('새 집무 대화');
              setMessages([{ id: `init_${Date.now()}`, role: 'model', text: '새 집무 대화를 시작합니다. 명령을 내려주십시오, 협회장님.' }]);
            }}
            className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow"
          >
            <span>+</span> 새 대화 시작하기
          </button>

          <div className="space-y-1.5 pt-1">
            <div className="text-[11px] font-bold text-slate-400 px-1">비서진 전환</div>
            <div className="grid grid-cols-1 gap-1">
              {[
                { key: 'secretary', label: '💼 김비서 (전략·개발)', desc: '총괄 전략 및 시스템 아키텍트' },
                { key: 'lawyer', label: '⚖️ 고변호사 (법률·정관)', desc: '혁신법·지침·소송·계약 검토' },
                { key: 'rnd', label: '📊 김수석 (R&D·심사)', desc: '과제기획·변별포인트·K값 평가' },
              ].map((p) => (
                <button
                  key={p.key}
                  onClick={() => setPersona(p.key as any)}
                  className={`p-2 rounded-lg border text-left transition ${
                    persona === p.key ? 'bg-slate-900 border-emerald-400 text-emerald-300' : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <div className="text-xs font-bold">{p.label}</div>
                  <div className="text-[10px] opacity-75">{p.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0 pt-2 border-t border-slate-800">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-400 px-1 mb-1">
              <span>지난 대화 (구글 드라이브)</span>
              <button onClick={fetchSessionsFromDrive} className="text-[10px] text-cyan-400 hover:underline">새로고침</button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 pr-1 text-xs text-slate-300">
              {sessions.length === 0 ? (
                <div className="text-[11px] text-slate-500 p-2">저장된 지난 대화가 없습니다.</div>
              ) : (
                sessions.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => handleLoadSession(s.id)}
                    className="w-full text-left p-2 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 truncate transition flex flex-col gap-0.5"
                  >
                    <span className="font-semibold truncate">{s.name.replace(/_session_\d+\.json$/, '')}</span>
                    <span className="text-[9px] text-slate-500">{new Date(s.modifiedTime).toLocaleDateString()}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>

        <main className="flex-1 flex flex-col bg-slate-900">
          <div className="bg-slate-950/80 border-b border-slate-800 px-4 py-2 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-slate-400 shrink-0">대화명:</span>
              {isEditingTitle ? (
                <input
                  value={currentSessionTitle}
                  onChange={(e) => setCurrentSessionTitle(e.target.value)}
                  onBlur={() => setIsEditingTitle(false)}
                  onKeyDown={(e) => e.key === 'Enter' && setIsEditingTitle(false)}
                  className="bg-slate-900 border border-emerald-500 rounded px-2 py-0.5 text-xs text-white font-semibold"
                  autoFocus
                />
              ) : (
                <span onClick={() => setIsEditingTitle(true)} className="font-bold text-emerald-300 truncate cursor-pointer hover:underline" title="클릭하여 대화명 수정">
                  {currentSessionTitle} ✏️
                </span>
              )}
            </div>
            <span className="text-[10px] text-slate-500">세션 ID: {currentSessionId}</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.map((m) => {
              const isModel = m.role === 'model';
              return (
                <div key={m.id} className={`flex gap-3 ${isModel ? 'items-start' : 'items-start justify-end'}`}>
                  {isModel && <div className="w-8 h-8 rounded-lg bg-emerald-950 border border-emerald-500/60 flex items-center justify-center text-sm shrink-0">🏛️</div>}
                  <div className={`max-w-4xl rounded-xl p-3.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                    isModel ? 'bg-slate-950 border border-slate-800 text-slate-200' : 'bg-emerald-700 text-white font-medium'
                  }`}>
                    {m.text}
                    {m.attachments && (
                      <div className="mt-2 pt-2 border-t border-white/20 flex flex-wrap gap-1">
                        {m.attachments.map((att, idx) => (
                          <span key={idx} className="bg-black/30 px-2 py-0.5 rounded text-[10px] text-white/90">📎 {att.name}</span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          <div className="p-3 border-t border-slate-800 bg-slate-950">
            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <span key={idx} className="bg-slate-800 border border-slate-700 px-2 py-1 rounded text-[11px] text-cyan-300 flex items-center gap-1.5">
                    📎 {att.name}
                    <button onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))} className="text-slate-400 hover:text-white">✕</button>
                  </span>
                ))}
              </div>
            )}
            <form onSubmit={handleSendMessage} className="flex gap-2 items-center">
              <input type="file" multiple ref={fileInputRef} onChange={handleFileAttach} className="hidden" />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="문서·PDF·이미지 첨부"
                className="p-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-sm transition"
              >
                📎
              </button>
              <input
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                placeholder="지시하실 명령 또는 질의사항을 입력하십시오 (Enter 전송)..."
                disabled={isStreaming}
                className="flex-1 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-2 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={isStreaming || (!inputMessage.trim() && attachments.length === 0)}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs transition"
              >
                {isStreaming ? '출력 중...' : '전송'}
              </button>
            </form>
          </div>
        </main>

        {isSysPanelOpen && (
          <aside className="w-80 border-l border-slate-800 bg-slate-950 p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-xs font-bold text-indigo-300">⚙️ System Instructions</h3>
              <button onClick={() => setIsSysPanelOpen(false)} className="text-slate-400 hover:text-white text-xs">✕</button>
            </div>
            <p className="text-[11px] text-slate-400">
              하이드로젠에게 실시간으로 주입할 맞춤형 프롬프트(페르소나, 출력 규칙, 표 생성 지침 등)입니다.
            </p>
            <textarea
              value={customSystemInstruction}
              onChange={(e) => setCustomSystemInstruction(e.target.value)}
              placeholder="예: '모든 답변은 마크다운 표(Table) 양식을 적극 활용하여 꼼꼼하게 보고하라' 등"
              rows={15}
              className="flex-1 w-full bg-slate-900 border border-slate-800 rounded-lg p-2.5 text-xs text-slate-200 resize-none focus:outline-none focus:border-indigo-500 font-mono"
            />
            <button
              onClick={() => setCustomSystemInstruction('')}
              className="py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium"
            >
              기본 페르소나로 초기화
            </button>
          </aside>
        )}
      </div>
    </div>
  );
}
