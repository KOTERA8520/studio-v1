'use client';

import React, { useState, useEffect, useRef } from 'react';

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
}

const QUICK_QUESTIONS = [
  '제109기 기업R&D지도사 교육연수 일정과 비용이 궁금합니다.',
  '매칭펀딩 R&D 기획지원사업 지원 조건을 알려주세요.',
  '기업R&D지도사 자격증과 단기교육연수과정에 대해 알려주세요',
  '지원신청서 접수 방법과 공식 연락처를 알려주세요.',
];

function renderInlineWithLinks(text: string, isUser: boolean) {
  const cleaned = text.replace(/\*\*/g, '');
  const parts = cleaned.split(/(https?:\/\/[^\s)<>]+)/g);
  return parts.map((part, idx) => {
    if (/^https?:\/\/[^\s)<>]+$/.test(part)) {
      return (
        <a
          key={`link-${idx}`}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className={
            isUser
              ? 'underline text-blue-100 break-all'
              : 'underline text-blue-600 hover:text-blue-800 font-semibold break-all'
          }
        >
          {part}
        </a>
      );
    }
    return <React.Fragment key={`txt-${idx}`}>{part}</React.Fragment>;
  });
}

function isTableRow(line: string) {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.split('|').length >= 3;
}

function isSeparatorRow(line: string) {
  const cells = line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function parseTableCells(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

function renderMessageContent(text: string, isUser: boolean) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    if (
      !isUser &&
      i + 1 < lines.length &&
      isTableRow(lines[i]) &&
      isSeparatorRow(lines[i + 1])
    ) {
      const headers = parseTableCells(lines[i]);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(parseTableCells(lines[i]));
        i += 1;
      }

      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-2.5 w-full overflow-x-auto rounded-lg border border-slate-300 bg-white"
        >
          <table className="w-full border-collapse text-left text-[15px] leading-snug">
            <thead className="bg-[#0A1F44] text-white">
              <tr>
                {headers.map((h, hIdx) => (
                  <th
                    key={`th-${hIdx}`}
                    className="border border-slate-600 px-3 py-2 font-bold whitespace-nowrap"
                  >
                    {renderInlineWithLinks(h, false)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr
                  key={`tr-${rIdx}`}
                  className={rIdx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                >
                  {headers.map((_, cIdx) => (
                    <td
                      key={`td-${rIdx}-${cIdx}`}
                      className="border border-slate-200 px-3 py-2 text-slate-800 align-top min-w-[90px]"
                    >
                      {renderInlineWithLinks(row[cIdx] ?? '', false)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      !(
        !isUser &&
        i + 1 < lines.length &&
        isTableRow(lines[i]) &&
        isSeparatorRow(lines[i + 1])
      )
    ) {
      paragraphLines.push(lines[i]);
      i += 1;
    }

    blocks.push(
      <div key={`p-${i}`} className="whitespace-pre-wrap">
        {renderInlineWithLinks(paragraphLines.join('\n'), isUser)}
      </div>,
    );
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

export default function KoteraWidgetPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'model',
      text:
        '회원님, 안녕하십니까.\n' +
        '사단법인 한국기술개발협회(KOTERA) 공식 상담창구 AI기업R&D지도사 도우미입니다.\n\n' +
        '• 제109기 기업R&D지도사 교육연수·자격 안내\n' +
        '• 매칭펀딩 R&D 기획지원사업 안내\n' +
        '• 협회 정회원·접수 절차·공식 연락처 확인\n\n' +
        '궁금하신 내용을 입력하시거나 아래 질문을 선택해 주십시오.',
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isEmbedded, setIsEmbedded] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      setIsEmbedded(window.self !== window.top);
    } catch {
      setIsEmbedded(true);
    }
  }, []);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  const sendMessage = async (textToSend?: string) => {
    const trimmed = (textToSend ?? input).trim();
    if (!trimmed || isLoading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!textToSend) setInput('');
    setIsLoading(true);

    try {
      const res = await fetch('/api/kotera-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: messages
            .filter((m) => m.id !== 'welcome')
            .slice(-6)
            .map((m) => ({ role: m.role, text: m.text })),
        }),
      });

      const json: any = await res.json().catch(() => null);
      const replyText =
        res.ok && json?.success && json?.reply
          ? String(json.reply)
          : json?.error ||
            '일시적으로 답변을 불러오지 못했습니다. 협회 사무국(02-572-8520)으로 문의해 주십시오.';

      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}`,
          role: 'model',
          text: replyText,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `m-${Date.now()}`,
          role: 'model',
          text: '네트워크 연결이 원활하지 않습니다. 협회 사무국(02-572-8520 / info@kotera.or.kr)으로 문의해 주십시오.',
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleCloseWidget = () => {
    if (typeof window !== 'undefined' && window.parent) {
      window.parent.postMessage({ type: 'KOTERA_WIDGET_CLOSE' }, '*');
    }
  };

  return (
    <div className="h-screen w-full bg-slate-50 text-slate-900 flex flex-col font-sans overflow-hidden">
      <header className="bg-[#0A1F44] text-white px-4 py-3.5 flex items-center justify-between shrink-0 shadow">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
            <h1 className="text-base font-bold truncate">
              AI기업R&amp;D지도사 도우미
            </h1>
          </div>
          <p className="text-xs text-slate-300 truncate mt-0.5">
            (사)한국기술개발협회 공식 상담 · 문의 02-572-8520
          </p>
        </div>

        {isEmbedded && (
          <button
            type="button"
            onClick={handleCloseWidget}
            aria-label="상담창 닫기"
            className="text-slate-300 hover:text-white text-base font-bold px-2.5 py-1 rounded hover:bg-white/10 transition"
          >
            ✕
          </button>
        )}
      </header>

      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-slate-100"
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[92%] rounded-xl px-4 py-3 text-[16px] leading-[1.7] shadow-sm ${
                  isUser
                    ? 'bg-[#1D4ED8] text-white rounded-br-none'
                    : 'bg-white text-slate-800 border border-slate-200 rounded-bl-none'
                }`}
              >
                {renderMessageContent(msg.text, isUser)}
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="flex justify-start">
            <div className="bg-white border border-slate-200 rounded-xl rounded-bl-none px-4 py-3 text-[15px] text-slate-500 shadow-sm">
              AI기업R&amp;D지도사 도우미가 협회 공식 공고문과 규정을 확인하고 있습니다...
            </div>
          </div>
        )}
      </div>

      <div className="bg-white border-t border-slate-200 px-3 pt-2.5 pb-1.5 flex gap-2 overflow-x-auto shrink-0">
        {QUICK_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={isLoading}
            onClick={() => sendMessage(q)}
            className="shrink-0 text-[13px] bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 rounded-full px-3 py-1.5 transition disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage();
        }}
        className="bg-white border-t border-slate-200 p-3 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={input}
          maxLength={600}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              sendMessage();
            }
          }}
          placeholder="제109기 기업R&D지도사·매칭펀딩 등 궁금한 점을 입력하세요..."
          className="flex-1 bg-slate-100 border border-slate-300 rounded-lg px-3.5 py-2.5 text-[15px] text-slate-900 focus:outline-none focus:border-blue-600"
        />
        <button
          type="submit"
          disabled={isLoading || !input.trim()}
          className="bg-[#0A1F44] hover:bg-[#13326b] disabled:opacity-40 text-white text-[15px] font-bold px-4 py-2.5 rounded-lg transition shrink-0"
        >
          전송
        </button>
      </form>
    </div>
  );
}
