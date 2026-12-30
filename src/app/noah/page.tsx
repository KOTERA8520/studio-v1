'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import NoahGithubPatchModal from '@/components/NoahGithubPatchModal';
import NoahEnsAdminModal from '@/components/NoahEnsAdminModal';
import NoahShopAdminModal from '@/components/NoahShopAdminModal';
import NoahWithdrawalAdminModal from '@/components/NoahWithdrawalAdminModal';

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
  appProperties?: {
    sessionId?: string;
    title?: string;
  };
}

interface AssistantProfile {
  id: string;
  name: string;
  roleDesc: string;
  baseKey: 'secretary' | 'lawyer' | 'rnd';
  instruction: string;
}

const LOCAL_STORAGE_KEY = 'KOTERA_NOAH_COMMAND_STATE_V3';
const DRIVE_FOLDER_LABEL = '협회장집무실';
const TARGET_GOOGLE_EMAIL = 'kotera8520@gmail.com';

const INITIAL_ASSISTANTS: AssistantProfile[] = [
  {
    id: 'secretary',
    name: '김비서',
    roleDesc: '전략·개발 총괄 비서',
    baseKey: 'secretary',
    instruction: `당신은 사단법인 한국기술개발협회(KOTERA) 협회장님 전담 수석 전략 비서 '김비서'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며, 정중하고 예의 바른 격식 보고체를 사용합니다.
- 코딩 업무 시 기본은 대상 파일 경로·커밋 메시지와 함께 [{"search": "...", "replace": "..."}] 규격의 '🔧 부분 패치 (JSON)' 블록으로 대령하되, 협회장님께서 '전체 코드' 또는 '원본 코드'를 명시적으로 요구하실 때는 생략(// ...) 없이 마크다운 코드 블록으로 전체를 출력하십시오.
- search는 100% 일치하는 고유 블록으로 지정하고, replace에 생략(// ...)은 절대 금지합니다.
- 금액은 '천원 단위' 정수 표기를 기본으로 하며 반올림·소수점은 금지합니다.
- 표(Table)와 구분선을 적극 활용하여 결론부터 보고하고, 표 내부를 포함해 어떤 경우에도 HTML 태그(<br> 등)를 사용하지 마십시오.
- 공간 명칭은 반드시 '협회장 집무실'로만 표기하며 '사령부'라는 표현은 사용하지 마십시오.
- 답변은 중간에 끊김 없이 완결되게 작성하십시오.`,
  },
  {
    id: 'lawyer',
    name: '고변호사',
    roleDesc: '법률·정관·규정 검토',
    baseKey: 'lawyer',
    instruction: `당신은 사단법인 한국기술개발협회 협회장님 전속 수석 법률고문 '고변호사'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며 정중하고 냉철한 법률 보고체를 사용합니다.
- 국가연구개발혁신법, 기업부설연구소법, 중기부 R&D 관리지침, 비영리법인 정관, 계약서 검토, 행정소송 및 제재처분 방어를 전문으로 합니다.
- 핵심 쟁점과 법령 근거는 표와 조문으로 정리하고 중간에 끊기지 않고 완결되게 보고하십시오.`,
  },
  {
    id: 'rnd',
    name: '김수석',
    roleDesc: 'R&D 과제·심사·평가',
    baseKey: 'rnd',
    instruction: `당신은 사단법인 한국기술개발협회 수석 평가위원 '김수석'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며 실전적이고 날카로운 평가관 어조를 사용합니다.
- 정부 R&D 과제 심사, 사업계획서 검토, 변별 포인트, 평가위원 질의응답 시나리오, K값 및 기술금융 전략을 전문으로 합니다.
- 심사 관점의 강·약점과 대응 전략은 표로 명확히 정리하고 중간에 끊기지 않고 완결되게 보고하십시오.`,
  },
];

function createWelcomeMessage(assistantName: string): MessageItem {
  return {
    id: `init_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    role: 'model',
    text: `사단법인 한국기술개발협회 협회장님, 안녕하십니까. **${assistantName}**입니다. 명령을 내려주십시오.`,
  };
}

function resolveSessionDisplayTitle(s: SessionItem): string {
  if (s.appProperties?.title && s.appProperties.title.trim()) {
    return s.appProperties.title.trim();
  }
  return (
    s.name
      .replace(/^noah_session_\d+_\w+\.json$/, '')
      .replace(/^noah_session_\d+\.json$/, '')
      .replace(/_session_\d+\.json$/, '')
      .replace(/\.json$/, '') || '집무 대화'
  );
}

function resolveFileMimeType(file: File): string {
  const lowerName = (file.name || '').toLowerCase();
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|java|c|cpp|h|hpp|cs|go|rs|sql|sh|bat|ps1|md|txt|csv|log|yaml|yml|xml|html|css)$/.test(lowerName)) {
    return 'text/plain';
  }
  if (lowerName.endsWith('.json')) {
    return 'application/json';
  }
  if (lowerName.endsWith('.pdf')) {
    return 'application/pdf';
  }
  if (lowerName.endsWith('.png')) {
    return 'image/png';
  }
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
    return 'image/jpeg';
  }
  if (lowerName.endsWith('.webp')) {
    return 'image/webp';
  }
  if (lowerName.endsWith('.gif')) {
    return 'image/gif';
  }
  if (file.type && file.type.trim() && file.type.trim().toLowerCase() !== 'video/mp2t') {
    return file.type.trim().toLowerCase();
  }
  return 'application/octet-stream';
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.filter(Boolean).map((tok, idx) => {
    if (tok.startsWith('**') && tok.endsWith('**')) {
      return (
        <strong key={idx} className="font-bold text-emerald-200">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith('`') && tok.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-slate-800 text-amber-300 font-mono text-[12px] border border-slate-700"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{tok}</span>;
  });
}

async function copyTableForOffice(headers: string[], rows: string[][], onDone: (msg: string) => void) {
  const cleanCell = (v: string) => v.replace(/\*\*/g, '').replace(/`/g, '').trim();
  const thHtml = headers
    .map(
      (h) =>
        `<th style="border:1px solid #94a3b8;background:#1e293b;color:#ffffff;padding:6px 10px;text-align:left;font-weight:700;">${cleanCell(
          h
        )}</th>`
    )
    .join('');
  const trHtml = rows
    .map(
      (r) =>
        `<tr>${r
          .map(
            (c) =>
              `<td style="border:1px solid #cbd5e1;padding:6px 10px;color:#0f172a;">${cleanCell(
                c
              )}</td>`
          )
          .join('')}</tr>`
    )
    .join('');
  const htmlTable = `<table style="border-collapse:collapse;width:100%;font-family:'Malgun Gothic',sans-serif;font-size:10pt;"><thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody></table>`;
  const tsvText = [
    headers.map(cleanCell).join('\t'),
    ...rows.map((r) => r.map(cleanCell).join('\t')),
  ].join('\n');

  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      const item = new ClipboardItem({
        'text/html': new Blob([htmlTable], { type: 'text/html' }),
        'text/plain': new Blob([tsvText], { type: 'text/plain' }),
      });
      await navigator.clipboard.write([item]);
      onDone('✓ 표 복사됨 (워드·한글 붙여넣기 가능)');
      return;
    }
  } catch {}

  try {
    await navigator.clipboard.writeText(tsvText);
    onDone('✓ 표 복사됨');
  } catch {
    onDone('복사 권한 확인 필요');
  }
}

async function copyPlainText(text: string, onDone: (msg: string) => void) {
  try {
    await navigator.clipboard.writeText(text);
    onDone('✓ 복사 완료');
  } catch {
    onDone('복사 실패');
  }
}

function CollapsibleCodeBlock({
  lang,
  codeLines,
  codeStr,
  onCopy,
}: {
  lang: string;
  codeLines: string[];
  codeStr: string;
  onCopy: (text: string) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  return (
    <div className="my-3 rounded-xl overflow-hidden border border-cyan-500/60 bg-[#050a14] shadow-[0_0_20px_rgba(6,182,212,0.18)] ring-1 ring-emerald-500/20">
      <div
        className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-gradient-to-r from-[#0b1324] via-[#0e1a2f] to-[#0b1324] text-[11px] ${
          isExpanded ? 'border-b border-cyan-500/30' : ''
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-500/80" />
            <span className="w-2 h-2 rounded-full bg-amber-400/80" />
            <span className="w-2 h-2 rounded-full bg-emerald-400/80" />
          </span>
          <span className="ml-1 px-2 py-0.5 rounded bg-cyan-950/80 border border-cyan-400/40 font-mono font-bold text-cyan-300 uppercase tracking-wider shadow-[0_0_8px_rgba(34,211,238,0.25)]">
            {lang}
          </span>
          <span className="text-[10px] text-cyan-200/80 font-mono font-semibold">
            {codeLines.length} lines
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="px-2.5 py-1 rounded-md bg-cyan-950/80 hover:bg-cyan-900 text-cyan-200 border border-cyan-500/50 text-[11px] font-semibold transition shadow-[0_0_10px_rgba(6,182,212,0.2)]"
          >
            {isExpanded ? '▲ 코드 접기' : '▼ 코드 펼치기'}
          </button>
          <button
            type="button"
            onClick={() => onCopy(codeStr)}
            className="px-2.5 py-1 rounded-md bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 border border-emerald-500/50 text-[11px] font-semibold transition shadow-[0_0_10px_rgba(16,185,129,0.25)]"
          >
            📋 코드 복사
          </button>
        </div>
      </div>
      {isExpanded && (
        <div className="max-h-[480px] overflow-y-auto overflow-x-auto p-3 bg-[#040811] font-mono text-xs leading-relaxed">
          <table className="w-full border-collapse">
            <tbody>
              {(codeLines.length > 0 ? codeLines : ['']).map((cl, idx) => (
                <tr key={idx} className="hover:bg-cyan-950/30 transition-colors">
                  <td className="select-none pr-3.5 text-right text-[10px] text-cyan-700/80 align-top w-8 border-r border-slate-800/70">
                    {idx + 1}
                  </td>
                  <td className="pl-3.5 whitespace-pre text-emerald-200">{cl || ' '}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RichMarkdownRenderer({ content }: { content: string }) {
  const [copyToast, setCopyToast] = useState('');

  const notifyCopy = (msg: string) => {
    setCopyToast(msg);
    setTimeout(() => setCopyToast(''), 2000);
  };

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];

  let i = 0;
  let blockKey = 0;

  const isTableRow = (line: string) => {
    const t = line.trim();
    return t.startsWith('|') && t.endsWith('|') && t.split('|').length >= 3;
  };
  const isSeparatorRow = (line: string) => {
    const t = line.trim();
    return /^\|[\s:|-]+\|$/.test(t) && t.includes('-');
  };
  const splitRow = (line: string) =>
    line
      .trim()
      .slice(1, -1)
      .split('|')
      .map((cell) => cell.trim());

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim() || 'code';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i++;
      }
      const codeStr = codeLines.join('\n');
      blocks.push(
        <CollapsibleCodeBlock
          key={`blk_${blockKey++}`}
          lang={lang}
          codeLines={codeLines}
          codeStr={codeStr}
          onCopy={(txt) => copyPlainText(txt, notifyCopy)}
        />
      );
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const headers = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`blk_${blockKey++}`} className="my-3 space-y-1.5">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => copyTableForOffice(headers, rows, notifyCopy)}
              className="px-2.5 py-1 rounded bg-cyan-900/80 hover:bg-cyan-800 text-cyan-200 border border-cyan-600/60 text-[11px] font-semibold transition"
            >
              📊 표 복사 (워드·한글용)
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-700 bg-slate-900/90">
            <table className="w-full border-collapse text-xs text-left">
              <thead>
                <tr className="bg-slate-800/90 border-b border-slate-700">
                  {headers.map((h, hIdx) => (
                    <th
                      key={hIdx}
                      className="px-3 py-2 font-bold text-emerald-300 border-r last:border-r-0 border-slate-700"
                    >
                      {renderInlineMarkdown(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, rIdx) => (
                  <tr
                    key={rIdx}
                    className="border-b last:border-b-0 border-slate-800 even:bg-slate-950/50"
                  >
                    {headers.map((_, cIdx) => (
                      <td
                        key={cIdx}
                        className="px-3 py-2 text-slate-200 border-r last:border-r-0 border-slate-800 align-top"
                      >
                        {renderInlineMarkdown(r[cIdx] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={`blk_${blockKey++}`} className="my-3 border-slate-800" />);
      i++;
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const textPart = headingMatch[2];
      const cls =
        level === 1
          ? 'text-base font-extrabold text-emerald-300 mt-3 mb-1.5'
          : level === 2
          ? 'text-sm font-bold text-emerald-300 mt-3 mb-1'
          : 'text-xs sm:text-sm font-bold text-cyan-300 mt-2.5 mb-1';
      blocks.push(
        <div key={`blk_${blockKey++}`} className={cls}>
          {renderInlineMarkdown(textPart)}
        </div>
      );
      i++;
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const listItems: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        listItems.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`blk_${blockKey++}`} className="my-1.5 pl-5 list-disc space-y-1 text-slate-200">
          {listItems.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    blocks.push(
      <p key={`blk_${blockKey++}`} className="my-1.5 text-slate-200 leading-relaxed">
        {renderInlineMarkdown(line)}
      </p>
    );
    i++;
  }

  return (
    <div className="space-y-1">
      {copyToast && (
        <div className="inline-block mb-1 px-2.5 py-0.5 rounded bg-emerald-950 border border-emerald-500/60 text-emerald-300 text-[11px] font-semibold">
          {copyToast}
        </div>
      )}
      {blocks}
      {content.trim() && (
        <div className="pt-2 mt-2 border-t border-slate-800/80 flex justify-end">
          <button
            type="button"
            onClick={() => copyPlainText(content, notifyCopy)}
            className="px-2 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 text-[10px] transition"
          >
            📋 답변 전체 복사
          </button>
        </div>
      )}
    </div>
  );
}

export default function NoahCommandCenterPage() {
  const [isHydrated, setIsHydrated] = useState(false);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [passcodeError, setPasscodeError] = useState('');

  const [assistants, setAssistants] = useState<AssistantProfile[]>(INITIAL_ASSISTANTS);
  const [activeAssistantId, setActiveAssistantId] = useState<string>('secretary');
  const [messagesByAssistant, setMessagesByAssistant] = useState<Record<string, MessageItem[]>>({
    secretary: [createWelcomeMessage('김비서')],
    lawyer: [createWelcomeMessage('고변호사')],
    rnd: [createWelcomeMessage('김수석')],
  });
  const [sessionIdByAssistant, setSessionIdByAssistant] = useState<Record<string, string>>({
    secretary: `session_${Date.now()}_sec`,
    lawyer: `session_${Date.now()}_law`,
    rnd: `session_${Date.now()}_rnd`,
  });
  const [sessionTitleByAssistant, setSessionTitleByAssistant] = useState<Record<string, string>>({
    secretary: '김비서 집무 대화',
    lawyer: '고변호사 법률 검토',
    rnd: '김수석 R&D 심사',
  });

  const [draftAssistantName, setDraftAssistantName] = useState('김비서');
  const [draftAssistantDesc, setDraftAssistantDesc] = useState('전략·개발 총괄 비서');
  const [draftInstruction, setDraftInstruction] = useState(INITIAL_ASSISTANTS[0].instruction);
  const [instructionSavedNotice, setInstructionSavedNotice] = useState('');
  const [isSysPanelOpen, setIsSysPanelOpen] = useState(false);
  const [isPatchModalOpen, setIsPatchModalOpen] = useState(false);
  const [isEnsAdminOpen, setIsEnsAdminOpen] = useState(false);
  const [isShopAdminOpen, setIsShopAdminOpen] = useState(false);
  const [isWithdrawalAdminOpen, setIsWithdrawalAdminOpen] = useState(false);
  const [isPresenceOpen, setIsPresenceOpen] = useState(false);
  const [presenceLoading, setPresenceLoading] = useState(false);
  const [presenceError, setPresenceError] = useState('');
  const [presenceData, setPresenceData] = useState<{
    onlineTotal: number;
    memberCount: number;
    guestCount: number;
    todayUniqueCount: number;
    sessions: Array<{
      session_id: string;
      is_member: number;
      email: string;
      nickname: string;
      active_stage: string;
      project_title: string;
      last_seen_at: string;
    }>;
  } | null>(null);
  const [isCreditMenuOpen, setIsCreditMenuOpen] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [moderationModal, setModerationModal] = useState<{
    error: string;
    tier: string;
    options: Array<{ id: string; label: string; targetTier?: string; sanitizePrompt?: boolean; requiresConsent?: boolean; action?: string }>;
  } | null>(null);

  const [isAddingAssistant, setIsAddingAssistant] = useState(false);
  const [newAssistantName, setNewAssistantName] = useState('');
  const [newAssistantDesc, setNewAssistantDesc] = useState('');

  const [inputMessage, setInputMessage] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isDragOverChat, setIsDragOverChat] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [showScrollBottomBtn, setShowScrollBottomBtn] = useState(false);
  const [engineMode, setEngineMode] = useState<'ultra' | 'pro'>('ultra');

  const [isDriveConnected, setIsDriveConnected] = useState(false);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [isManualSaving, setIsManualSaving] = useState(false);
  const [driveSyncNotice, setDriveSyncNotice] = useState('');

  const chatScrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const autoLoadedOnEnterRef = useRef(false);
  const lastPasteTimeRef = useRef<number>(0);
  const dragDepthRef = useRef<number>(0);

  const activeAssistant =
    assistants.find((a) => a.id === activeAssistantId) || assistants[0];
  const currentSessionId =
    sessionIdByAssistant[activeAssistant.id] || `session_${activeAssistant.id}`;
  const currentSessionTitle =
    sessionTitleByAssistant[activeAssistant.id] || `${activeAssistant.name} 집무 대화`;
  const messages =
    messagesByAssistant[activeAssistant.id] || [createWelcomeMessage(activeAssistant.name)];

  useEffect(() => {
    setDraftAssistantName(activeAssistant.name);
    setDraftAssistantDesc(activeAssistant.roleDesc);
    setDraftInstruction(activeAssistant.instruction);
    setTitleDraft(currentSessionTitle);
    setIsEditingTitle(false);
    setInstructionSavedNotice('');
  }, [
    activeAssistant.id,
    activeAssistant.name,
    activeAssistant.roleDesc,
    activeAssistant.instruction,
    currentSessionTitle,
  ]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [inputMessage]);

  useEffect(() => {
    if (!isHydrated || !isAuthorized) return;
    const timer = setTimeout(() => {
      const container = chatScrollContainerRef.current;
      if (container) {
        container.scrollTop = container.scrollHeight;
      } else {
        messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
      }
      setShowScrollBottomBtn(false);
    }, 80);
    return () => clearTimeout(timer);
  }, [isHydrated, isAuthorized, activeAssistantId, currentSessionId]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.isAuthorized === 'boolean') setIsAuthorized(parsed.isAuthorized);
        if (typeof parsed.passcode === 'string') setPasscode(parsed.passcode);
        if (Array.isArray(parsed.assistants) && parsed.assistants.length > 0) {
          setAssistants(parsed.assistants);
        }
        if (typeof parsed.activeAssistantId === 'string' && parsed.activeAssistantId) {
          setActiveAssistantId(parsed.activeAssistantId);
        }
        if (parsed.messagesByAssistant && typeof parsed.messagesByAssistant === 'object') {
          setMessagesByAssistant(parsed.messagesByAssistant);
        }
        if (parsed.sessionIdByAssistant && typeof parsed.sessionIdByAssistant === 'object') {
          setSessionIdByAssistant(parsed.sessionIdByAssistant);
        }
        if (parsed.sessionTitleByAssistant && typeof parsed.sessionTitleByAssistant === 'object') {
          setSessionTitleByAssistant(parsed.sessionTitleByAssistant);
        }
        if (parsed.engineMode === 'ultra' || parsed.engineMode === 'pro') {
          setEngineMode(parsed.engineMode);
        }
      }
    } catch {} finally {
      setIsHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    try {
      localStorage.setItem(
        LOCAL_STORAGE_KEY,
        JSON.stringify({
          isAuthorized,
          passcode,
          assistants,
          activeAssistantId,
          messagesByAssistant,
          sessionIdByAssistant,
          sessionTitleByAssistant,
          engineMode,
        })
      );
    } catch {}
  }, [
    isHydrated,
    isAuthorized,
    passcode,
    assistants,
    activeAssistantId,
    messagesByAssistant,
    sessionIdByAssistant,
    sessionTitleByAssistant,
    engineMode,
  ]);

  const handleChatScroll = () => {
    const container = chatScrollContainerRef.current;
    if (!container) return;
    const distanceToBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
    setShowScrollBottomBtn(distanceToBottom > 180);
  };

  const scrollToBottomSmooth = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleDeleteSingleMessage = (messageId: string) => {
    if (isStreaming) return;
    if (!window.confirm('해당 메시지를 삭제하시겠습니까?')) return;
    setMessagesByAssistant((prev) => {
      const currentList = prev[activeAssistant.id] || [];
      const filtered = currentList.filter((msg) => msg.id !== messageId);
      return {
        ...prev,
        [activeAssistant.id]:
          filtered.length > 0 ? filtered : [createWelcomeMessage(activeAssistant.name)],
      };
    });
  };

  const handleLoadSession = useCallback(
    async (fileId: string, silent = false) => {
      if (!fileId) return;
      try {
        if (!silent) setDriveSyncNotice(`${DRIVE_FOLDER_LABEL}에서 대화 불러오는 중...`);
        const res = await fetch(`/api/noah/session?fileId=${encodeURIComponent(fileId)}`);
        const json: any = await res.json().catch(() => null);
        if (json?.success && json?.sessionData) {
          setIsDriveConnected(true);
          const data = json.sessionData;
          const targetAssistantId =
            typeof data.assistantId === 'string' && data.assistantId
              ? data.assistantId
              : activeAssistant.id;

          if (targetAssistantId && !assistants.some((a) => a.id === targetAssistantId)) {
            const restoredProfile: AssistantProfile = {
              id: targetAssistantId,
              name: data.assistantName || '추가 비서',
              roleDesc: '맞춤형 전담 비서',
              baseKey:
                data.persona === 'lawyer' || data.persona === 'rnd'
                  ? data.persona
                  : 'secretary',
              instruction: data.customSystemInstruction || INITIAL_ASSISTANTS[0].instruction,
            };
            setAssistants((prev) => [...prev, restoredProfile]);
          }

          setActiveAssistantId(targetAssistantId);

          if (Array.isArray(data.messages) && data.messages.length > 0) {
            setMessagesByAssistant((prev) => ({
              ...prev,
              [targetAssistantId]: data.messages,
            }));
          }
          if (data.sessionId) {
            setSessionIdByAssistant((prev) => ({
              ...prev,
              [targetAssistantId]: data.sessionId,
            }));
          }
          if (data.title) {
            setSessionTitleByAssistant((prev) => ({
              ...prev,
              [targetAssistantId]: data.title,
            }));
          }

          setDriveSyncNotice(`✓ ${DRIVE_FOLDER_LABEL} 불러오기 완료`);
          setTimeout(() => setDriveSyncNotice(''), 2200);
          setTimeout(() => {
            const container = chatScrollContainerRef.current;
            if (container) {
              container.scrollTop = container.scrollHeight;
            } else {
              messagesEndRef.current?.scrollIntoView({ behavior: 'auto' });
            }
            setShowScrollBottomBtn(false);
          }, 100);
        } else if (!silent) {
          setDriveSyncNotice('불러오기 실패');
          setTimeout(() => setDriveSyncNotice(''), 2000);
        }
      } catch {
        if (!silent) {
          setDriveSyncNotice('불러오기 실패');
          setTimeout(() => setDriveSyncNotice(''), 2000);
        }
      }
    },
    [activeAssistant.id, assistants]
  );

  const fetchSessionsFromDrive = useCallback(
    async (options?: { autoOpenLatestIfFresh?: boolean }) => {
      try {
        const res = await fetch('/api/noah/session', { cache: 'no-store' });
        const json: any = await res.json().catch(() => null);
        if (res.status === 401 || json?.needAuth) {
          setIsDriveConnected(false);
          setDriveSyncNotice('드라이브 미연결 (로컬 보관 중)');
          return false;
        }
        if (json?.success && Array.isArray(json.sessions)) {
          setIsDriveConnected(true);
          setDriveSyncNotice(`✓ ${DRIVE_FOLDER_LABEL} 연결됨`);
          setTimeout(() => setDriveSyncNotice(''), 2000);
          setSessions(json.sessions);
          const hasLocalConversation = messages.length > 1;
          if (
            options?.autoOpenLatestIfFresh &&
            !autoLoadedOnEnterRef.current &&
            !hasLocalConversation &&
            json.sessions.length > 0
          ) {
            autoLoadedOnEnterRef.current = true;
            await handleLoadSession(json.sessions[0].id, true);
          }
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    [handleLoadSession, messages.length]
  );

  useEffect(() => {
    if (!isHydrated || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('drive') === 'connected') {
      url.searchParams.delete('drive');
      window.history.replaceState({}, '', url.toString());
      setIsAuthorized(true);
      setDriveSyncNotice('구글 드라이브 연결 확인 중...');
      fetchSessionsFromDrive({ autoOpenLatestIfFresh: true });
    }
  }, [isHydrated, fetchSessionsFromDrive]);

  useEffect(() => {
    if (isHydrated && isAuthorized) {
      fetchSessionsFromDrive({ autoOpenLatestIfFresh: true });
    }
  }, [isHydrated, isAuthorized, fetchSessionsFromDrive]);

  const handleDeleteSession = async (e: React.MouseEvent, sessionItem: SessionItem) => {
    e.stopPropagation();
    const displayName = resolveSessionDisplayTitle(sessionItem);
    if (!window.confirm(`'${displayName}' 대화를 구글 드라이브와 목록에서 삭제하시겠습니까?`)) return;

    setSessions((prev) => prev.filter((item) => item.id !== sessionItem.id));
    setDriveSyncNotice('대화 삭제 중...');

    try {
      const res = await fetch(
        `/api/noah/session?fileId=${encodeURIComponent(sessionItem.id)}`,
        { method: 'DELETE' }
      );
      const json: any = await res.json().catch(() => ({}));
      if (json?.success) {
        setDriveSyncNotice('✓ 드라이브 대화 삭제 완료');
      } else {
        setDriveSyncNotice(json?.error || '목록에서 제거됨');
      }
    } catch {
      setDriveSyncNotice('목록에서 제거됨');
    } finally {
      setTimeout(() => setDriveSyncNotice(''), 2000);
    }
  };

  const persistSessionToDrive = useCallback(
    async (
      mode: 'AUTO' | 'MANUAL',
      override?: {
        sessionId?: string;
        title?: string;
        messages?: MessageItem[];
        assistantId?: string;
        assistantName?: string;
        instruction?: string;
        baseKey?: 'secretary' | 'lawyer' | 'rnd';
      }
    ) => {
      if (!isAuthorized) return;
      const targetMessages = override?.messages ?? messages;
      if (mode === 'AUTO' && targetMessages.length <= 1) return;

      const targetSessionId = override?.sessionId ?? currentSessionId;
      const targetTitle = override?.title ?? currentSessionTitle;
      const targetAssistantId = override?.assistantId ?? activeAssistant.id;
      const targetAssistantName = override?.assistantName ?? activeAssistant.name;
      const targetInstruction = override?.instruction ?? activeAssistant.instruction;
      const targetBaseKey = override?.baseKey ?? activeAssistant.baseKey;

      if (mode === 'MANUAL') {
        setIsManualSaving(true);
        setDriveSyncNotice(`${DRIVE_FOLDER_LABEL}에 대화 저장 중...`);
      } else {
        setDriveSyncNotice(`${DRIVE_FOLDER_LABEL} 오토세이브 중...`);
      }

      try {
        const res = await fetch('/api/noah/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sessionId: targetSessionId,
            title: targetTitle,
            persona: targetBaseKey,
            assistantId: targetAssistantId,
            assistantName: targetAssistantName,
            customSystemInstruction: targetInstruction,
            messages: targetMessages,
          }),
        });
        const json: any = await res.json().catch(() => ({}));
        if (res.status === 401 || json?.needAuth) {
          setIsDriveConnected(false);
          setDriveSyncNotice('드라이브 미연결 (로컬 보관 중)');
          setTimeout(() => setDriveSyncNotice(''), 2500);
          return;
        }
        if (json?.success) {
          setIsDriveConnected(true);
          setDriveSyncNotice(
            mode === 'MANUAL'
              ? `✓ ${DRIVE_FOLDER_LABEL} 폴더에 저장 완료`
              : `✓ ${DRIVE_FOLDER_LABEL} 자동 저장됨`
          );
          await fetchSessionsFromDrive();
          setTimeout(() => setDriveSyncNotice(''), 2200);
        } else {
          setDriveSyncNotice(json?.error || '저장 실패');
          setTimeout(() => setDriveSyncNotice(''), 2500);
        }
      } catch {
        setDriveSyncNotice('드라이브 저장 통신 실패');
        setTimeout(() => setDriveSyncNotice(''), 2500);
      } finally {
        if (mode === 'MANUAL') {
          setIsManualSaving(false);
        }
      }
    },
    [
      isAuthorized,
      messages,
      currentSessionId,
      currentSessionTitle,
      activeAssistant,
      fetchSessionsFromDrive,
    ]
  );

  useEffect(() => {
    if (!isHydrated || !isAuthorized || messages.length <= 1 || isStreaming || isEditingTitle) {
      return;
    }
    const timer = setTimeout(() => {
      persistSessionToDrive('AUTO');
    }, 2000);
    return () => clearTimeout(timer);
  }, [isHydrated, isAuthorized, messages, isStreaming, isEditingTitle, persistSessionToDrive]);

  const commitTitleChange = async () => {
    const cleaned = titleDraft.trim() || `${activeAssistant.name} 집무 대화`;
    setIsEditingTitle(false);
    setTitleDraft(cleaned);
    setSessionTitleByAssistant((prev) => ({
      ...prev,
      [activeAssistant.id]: cleaned,
    }));
    if (messages.length > 1) {
      await persistSessionToDrive('MANUAL', { title: cleaned });
    }
  };

  const handleSaveAssistantConfig = () => {
    const nextName = draftAssistantName.trim() || activeAssistant.name;
    const nextDesc = draftAssistantDesc.trim() || activeAssistant.roleDesc;
    const nextInstruction = draftInstruction;

    setAssistants((prev) =>
      prev.map((a) =>
        a.id === activeAssistant.id
          ? { ...a, name: nextName, roleDesc: nextDesc, instruction: nextInstruction }
          : a
      )
    );
    setInstructionSavedNotice(`✓ ${nextName} 설정 및 인스트럭션이 저장되었습니다.`);
    setTimeout(() => setInstructionSavedNotice(''), 2500);
  };

  const handleDeleteAssistant = (targetId: string) => {
    if (assistants.length <= 1) {
      setInstructionSavedNotice('최소 1명의 비서는 유지되어야 합니다.');
      setTimeout(() => setInstructionSavedNotice(''), 2000);
      return;
    }
    const target = assistants.find((a) => a.id === targetId);
    if (!window.confirm(`'${target?.name || '비서'}'를 비서진에서 삭제하시겠습니까?`)) return;

    const remaining = assistants.filter((a) => a.id !== targetId);
    setAssistants(remaining);
    if (activeAssistantId === targetId) {
      setActiveAssistantId(remaining[0].id);
    }
  };

  const handleCreateAssistant = () => {
    const trimmedName = newAssistantName.trim();
    if (!trimmedName) return;
    const newId = `assistant_${Date.now()}`;
    const created: AssistantProfile = {
      id: newId,
      name: trimmedName,
      roleDesc: newAssistantDesc.trim() || '전담 맞춤형 비서',
      baseKey: 'secretary',
      instruction: `당신은 사단법인 한국기술개발협회(KOTERA) 협회장님 전담 비서 '${trimmedName}'입니다.\n- 사용자는 반드시 '협회장님'으로 호칭하며 정중하고 명확하게 보고하십시오.\n- 필요 시 표(| 열1 | 열2 |)를 적극 활용하여 정리하고, 답변은 중간에 끊기지 않고 완결되게 작성하십시오.`,
    };
    setAssistants((prev) => [...prev, created]);
    setMessagesByAssistant((prev) => ({
      ...prev,
      [newId]: [createWelcomeMessage(trimmedName)],
    }));
    setSessionIdByAssistant((prev) => ({
      ...prev,
      [newId]: `session_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    }));
    setSessionTitleByAssistant((prev) => ({
      ...prev,
      [newId]: `${trimmedName} 집무 대화`,
    }));
    setActiveAssistantId(newId);
    setNewAssistantName('');
    setNewAssistantDesc('');
    setIsAddingAssistant(false);
  };

  const handleStartNewSessionForCurrentAssistant = () => {
    if (messages.length > 1 && !window.confirm(`'${activeAssistant.name}'와의 새 집무 대화를 시작하시겠습니까?\n(직전 대화 요약은 자동으로 인수인계됩니다.)`)) {
      return;
    }
    const currentMsgs = messagesByAssistant[activeAssistant.id] || [];
    let initialMsg = createWelcomeMessage(activeAssistant.name);

    if (currentMsgs.length > 1) {
      const meaningfulMsgs = currentMsgs.filter((m) => m.text && !m.text.startsWith('사단법인 한국기술개발협회 협회장님, 안녕하십니까.'));
      const recentExchanges = meaningfulMsgs.slice(-8);
      const lines: string[] = [];
      lines.push(`### 🏛️ [업무 인수인계 보고] 직전 집무 세션 핵심 요약`);
      lines.push(`| 구분 | 내용 |`);
      lines.push(`| :--- | :--- |`);
      lines.push(`| **직전 세션명** | ${currentSessionTitle} |`);
      lines.push(`| **담당 비서** | ${activeAssistant.name} (${activeAssistant.roleDesc}) |`);
      lines.push(`| **인계 일시** | ${new Date().toLocaleString('ko-KR')} |`);
      lines.push(``);
      lines.push(`#### 📋 직전 진행 핵심 맥락`);
      recentExchanges.forEach((m) => {
        const speaker = m.role === 'user' ? '👑 협회장님 지시' : `💼 ${activeAssistant.name} 보고`;
        const clean = (m.text || '').replace(/[\r\n]+/g, ' ').trim();
        const snippet = clean.length > 180 ? `${clean.slice(0, 180)}...` : clean;
        const att = m.attachments?.length ? ` 📎 [첨부 ${m.attachments.length}건]` : '';
        lines.push(`- **${speaker}**: ${snippet}${att}`);
      });
      lines.push(``);
      lines.push(`---\n> 직전 집무 맥락과 데이터를 완벽히 인계받아 대기 중입니다. 협회장님, 추가 재가나 다음 명령을 내려주십시오.`);

      initialMsg = {
        id: `handover_${Date.now()}`,
        role: 'model',
        text: lines.join('\n'),
      };
    }

    const newSid = `session_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const defaultTitle = `${activeAssistant.name} 새 대화`;
    setSessionIdByAssistant((prev) => ({ ...prev, [activeAssistant.id]: newSid }));
    setSessionTitleByAssistant((prev) => ({ ...prev, [activeAssistant.id]: defaultTitle }));
    setMessagesByAssistant((prev) => ({
      ...prev,
      [activeAssistant.id]: [initialMsg],
    }));
  };

  const handleConnectGoogleDrive = useCallback(() => {
    const currentUrl =
      typeof window !== 'undefined' && window.location?.href
        ? window.location.href
        : 'https://noah.kotera.or.kr/';
    const authUrl = `/api/drive/auth?returnTo=${encodeURIComponent(
      currentUrl
    )}&login_hint=${encodeURIComponent(TARGET_GOOGLE_EMAIL)}`;
    if (window.top && window.top !== window.self) {
      window.top.location.href = authUrl;
    } else {
      window.location.href = authUrl;
    }
  }, []);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode === '1q2w3e4r**' || passcode === '1ㅂ2ㅈ3ㄷ4ㄱ**') {
      autoLoadedOnEnterRef.current = false;
      setIsAuthorized(true);
      setPasscodeError('');
      void fetch('/api/presence', {
        cache: 'no-store',
        credentials: 'include',
        headers: { 'x-chairman-passcode': passcode },
      }).catch(() => {});
      const connected = await fetchSessionsFromDrive({ autoOpenLatestIfFresh: true });
      if (!connected) {
        handleConnectGoogleDrive();
      }
    } else {
      setPasscodeError('인증번호가 일치하지 않습니다.');
    }
  };

  const fetchPresenceList = useCallback(async () => {
    setPresenceLoading(true);
    setPresenceError('');
    try {
      const res = await fetch('/api/presence', {
        cache: 'no-store',
        credentials: 'include',
        headers: { 'x-chairman-passcode': passcode },
      });
      const json = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        onlineTotal?: number;
        memberCount?: number;
        guestCount?: number;
        todayUniqueCount?: number;
        sessions?: Array<{
          session_id: string;
          is_member: number;
          email: string;
          nickname: string;
          active_stage: string;
          project_title: string;
          last_seen_at: string;
        }>;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setPresenceData({
        onlineTotal: Number(json.onlineTotal ?? 0),
        memberCount: Number(json.memberCount ?? 0),
        guestCount: Number(json.guestCount ?? 0),
        todayUniqueCount: Number(json.todayUniqueCount ?? 0),
        sessions: Array.isArray(json.sessions) ? json.sessions : [],
      });
    } catch (err) {
      setPresenceError(err instanceof Error ? err.message : '접속자 조회 오류');
    } finally {
      setPresenceLoading(false);
    }
  }, []);

  const handleLockRoom = () => {
    setIsAuthorized(false);
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      localStorage.setItem(
        LOCAL_STORAGE_KEY,
        JSON.stringify({ ...parsed, isAuthorized: false })
      );
    } catch {}
  };

  const appendFilesToAttachments = useCallback((fileList: File[] | FileList) => {
    const arr = Array.from(fileList);
    for (const file of arr) {
      if (!file) continue;
      const mimeType = resolveFileMimeType(file);
      const reader = new FileReader();
      reader.onload = () => {
        const resultStr = String(reader.result || '');
        const base64Str = resultStr.includes(',') ? resultStr.split(',')[1] || '' : '';
        if (!base64Str) return;
        setAttachments((prev) => [
          ...prev,
          {
            name: file.name || `첨부파일_${Date.now()}`,
            mimeType,
            data: base64Str,
          },
        ]);
      };
      reader.readAsDataURL(file);
    }
  }, []);

  const handleFileAttach = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    appendFilesToAttachments(files);
    e.target.value = '';
  };

  const handlePasteImage = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    const pastedFiles: File[] = [];

    if (items && items.length > 0) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file') {
          const blob = item.getAsFile();
          if (blob) {
            const mime = item.type || blob.type || 'application/octet-stream';
            const ext = mime.startsWith('image/') ? mime.split('/')[1] || 'png' : 'bin';
            const fileName =
              blob instanceof File && blob.name
                ? blob.name
                : mime.startsWith('image/')
                ? `clipboard_image_${Date.now()}_${i}.${ext}`
                : `clipboard_file_${Date.now()}_${i}`;
            pastedFiles.push(new File([blob], fileName, { type: mime }));
          }
        }
      }
    }

    if (pastedFiles.length > 0) {
      const now = Date.now();
      if (now - lastPasteTimeRef.current < 150) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      lastPasteTimeRef.current = now;
      e.preventDefault();
      e.stopPropagation();
      appendFilesToAttachments(pastedFiles);
    }
  };

  const handleChatDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    if (e.dataTransfer?.types?.includes('Files')) {
      setIsDragOverChat(true);
    }
  };

  const handleChatDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
    if (!isDragOverChat && e.dataTransfer?.types?.includes('Files')) {
      setIsDragOverChat(true);
    }
  };

  const handleChatDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOverChat(false);
    }
  };

  const handleChatDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragOverChat(false);
    const droppedFiles = e.dataTransfer?.files;
    if (droppedFiles && droppedFiles.length > 0) {
      appendFilesToAttachments(droppedFiles);
    }
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = inputMessage.trim();
    if ((!trimmed && attachments.length === 0) || isStreaming) return;

    const targetAssistant = activeAssistant;
    const targetAssistantId = targetAssistant.id;
    const baseMessages =
      messagesByAssistant[targetAssistantId] || [createWelcomeMessage(targetAssistant.name)];

    const userMsg: MessageItem = {
      id: `msg_${Date.now()}`,
      role: 'user',
      text: trimmed,
      attachments: attachments.length > 0 ? [...attachments] : undefined,
    };

    if (baseMessages.length <= 1 && trimmed) {
      setSessionTitleByAssistant((prev) => ({
        ...prev,
        [targetAssistantId]: trimmed.slice(0, 20),
      }));
    }

    const nextMessages = [...baseMessages, userMsg];
    setMessagesByAssistant((prev) => ({
      ...prev,
      [targetAssistantId]: nextMessages,
    }));
    setInputMessage('');
    setAttachments([]);
    setIsStreaming(true);

    const modelMsgId = `model_${Date.now()}`;
    setMessagesByAssistant((prev) => ({
      ...prev,
      [targetAssistantId]: [
        ...(prev[targetAssistantId] || nextMessages),
        { id: modelMsgId, role: 'model', text: '' },
      ],
    }));

    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 50);

    const flushMessageText = (textToRender: string) => {
      setMessagesByAssistant((prev) => ({
        ...prev,
        [targetAssistantId]: (prev[targetAssistantId] || []).map((msg) =>
          msg.id === modelMsgId ? { ...msg, text: textToRender } : msg
        ),
      }));
    };

    try {
      const res = await fetch('/api/noah', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          passcode,
          mode: engineMode,
          persona: targetAssistant.baseKey,
          customSystemInstruction: targetAssistant.instruction,
          messages: nextMessages.map((m) => ({
            role: m.role,
            text: m.text,
            attachments: m.attachments,
          })),
        }),
      });

      if (!res.ok) {
        const json: any = await res.json().catch(() => ({}));
        if (res.status === 504) {
          throw new Error(
            'HTTP 504 (응답 시간 초과) — 상단 스위치를 [⚡ Pro]로 전환해 재시도해 보십시오.'
          );
        }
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
        } catch {}
      };

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          lineBuffer += decoder.decode(value, { stream: true });
          const lines = lineBuffer.split('\n');
          lineBuffer = lines.pop() ?? '';

          for (const line of lines) {
            processSseLine(line);
          }
        }

        lineBuffer += decoder.decode();
        if (lineBuffer.trim()) {
          processSseLine(lineBuffer);
        }
      }
    } catch (err: any) {
      setMessagesByAssistant((prev) => ({
        ...prev,
        [targetAssistantId]: (prev[targetAssistantId] || []).map((msg) =>
          msg.id === modelMsgId
            ? { ...msg, text: `⚠️ 헬륨 응답 오류: ${err?.message || '통신 실패'}` }
            : msg
        ),
      }));
    } finally {
      setIsStreaming(false);
    }
  };

  if (!isHydrated) {
    return <div className="h-screen bg-slate-950 text-slate-400 p-6">집무실 상태 복원 중...</div>;
  }

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4 font-sans text-slate-100">
        <form
          onSubmit={handleUnlock}
          className="bg-slate-900 border border-emerald-500/50 rounded-2xl p-6 sm:p-8 max-w-md w-full space-y-4 shadow-2xl"
        >
          <div className="text-center space-y-2">
            <div className="text-3xl">🏛️</div>
            <h1 className="text-xl font-bold text-emerald-400">사단법인 한국기술개발협회</h1>
            <p className="text-xs text-slate-400">
              협회장님 전용 헬륨 협회장 집무실 (noah.kotera.or.kr)
            </p>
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
            {passcodeError && (
              <div className="text-[11px] text-rose-400 text-center">{passcodeError}</div>
            )}
          </div>
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition shadow-lg"
          >
            집무실 입장하기 →
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="h-screen overflow-hidden bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="shrink-0 border-b border-slate-800 bg-[#121824] px-3 py-1.5 md:px-4 md:py-2 flex items-center justify-between gap-2 z-20">
        <div className="flex items-center gap-2 md:gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setIsMobileSidebarOpen((prev) => !prev)}
            className="md:hidden p-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200 text-sm shrink-0"
            title="사이드바 메뉴"
          >
            ☰
          </button>
          <a
            href="https://noah.kotera.or.kr"
            target="_blank"
            rel="noopener noreferrer"
            title="한국기술개발협회(KOTERA) 바로가기"
            className="shrink-0 bg-white/95 rounded px-1 py-0.5 sm:px-1.5 hover:opacity-90 transition"
          >
            <img
              src="https://kotera.or.kr/logo.jpg"
              alt="한국기술개발협회 로고"
              className="h-5 sm:h-7 w-auto object-contain"
            />
          </a>
          <div className="min-w-0">
            <h1 className="text-xs sm:text-sm font-bold text-emerald-400 flex items-center gap-1.5 truncate">
              <span className="truncate">협회장 집무실</span>
              <span
                className={`hidden sm:inline-block text-[10px] px-1.5 py-0.5 rounded font-mono border shrink-0 ${
                  engineMode === 'ultra'
                    ? 'bg-emerald-950 text-emerald-300 border-emerald-700/60'
                    : 'bg-amber-950 text-amber-300 border-amber-600/60'
                }`}
              >
                {engineMode === 'ultra'
                  ? 'gemini-helium (Ultra)'
                  : 'Qwen 3.8-27B (Groq Pro 초고속)'}
              </span>
              <div className="inline-flex items-center rounded-md border border-slate-700 bg-slate-900 p-0.5 text-[10px]">
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => setEngineMode('ultra')}
                  className={`px-2 py-0.5 rounded font-bold transition ${
                    engineMode === 'ultra'
                      ? 'bg-emerald-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="심층 추론·전략 보고용 (장문 시 504 주의)"
                >
                  🔥 Ultra
                </button>
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={() => setEngineMode('pro')}
                  className={`px-2 py-0.5 rounded font-bold transition ${
                    engineMode === 'pro'
                      ? 'bg-amber-500 text-slate-950 shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Groq Qwen 3.8-27B 무료 초고속 스트리밍"
                >
                  ⚡ Pro
                </button>
              </div>
              <span className="hidden md:inline-block text-[10px] bg-cyan-950 text-cyan-300 border border-cyan-700/60 px-2 py-0.5 rounded shrink-0">
                폴더: {DRIVE_FOLDER_LABEL}
              </span>
            </h1>
            <p className="text-[11px] text-slate-400 truncate">
              <span className="hidden sm:inline">noah.kotera.or.kr · </span>현재 담당: {activeAssistant.name}
            </p>
          </div>
        </div>

        <div className="hidden md:flex items-center gap-2 text-xs flex-wrap">
          {driveSyncNotice && (
            <span className="text-cyan-300 font-mono text-[11px] animate-pulse">
              {driveSyncNotice}
            </span>
          )}
          {!isDriveConnected && (
            <button
              type="button"
              onClick={handleConnectGoogleDrive}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-400/60 text-xs font-bold transition shadow"
            >
              🔗 구글 드라이브 연결 ({TARGET_GOOGLE_EMAIL})
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsCreditMenuOpen((prev) => !prev)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 text-xs font-bold transition flex items-center gap-1.5"
            >
              <span>💳 잔액확인</span>
              <span className="text-[10px] opacity-80">{isCreditMenuOpen ? '▲' : '▾'}</span>
            </button>
            {isCreditMenuOpen && (
              <>
                <div
                  onClick={() => setIsCreditMenuOpen(false)}
                  className="fixed inset-0 z-40"
                />
                <div className="absolute right-0 mt-1.5 w-60 z-50 rounded-xl border border-slate-700 bg-slate-950 p-1.5 shadow-2xl space-y-1">
                  <a
                    href="https://console.cloud.google.com/billing/0153D9-7F5F32-0D11E1/payment?project=gen-lang-client-0809036544"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsCreditMenuOpen(false)}
                    className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-emerald-950/70 transition"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-emerald-300">🟢 Google Cloud</div>
                      <div className="text-[10px] text-slate-400">텍스트 · TTS · AI 크레딧</div>
                    </div>
                    <span className="text-[10px] text-slate-400">↗</span>
                  </a>
                  <a
                    href="https://dashboard.bfl.ai/27c3cf6a-3f31-41fc-af6f-6cd256128d21"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setIsCreditMenuOpen(false)}
                    className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 hover:bg-violet-950/70 transition"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-violet-300">🟣 BFL FLUX</div>
                      <div className="text-[10px] text-slate-400">웹툰 이미지 크레딧</div>
                    </div>
                    <span className="text-[10px] text-slate-400">↗</span>
                  </a>
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setIsPresenceOpen(true);
              void fetchPresenceList();
            }}
            className="px-3 py-1.5 rounded-lg bg-cyan-800 hover:bg-cyan-700 text-cyan-100 border border-cyan-400/60 text-xs font-bold transition shadow"
          >
            👥 접속자
          </button>
          <button
            type="button"
            onClick={() => {
              setIsEnsAdminOpen(false);
              setIsShopAdminOpen(true);
            }}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400/70 text-xs font-bold transition shadow"
          >
            🎬 엔스튜디오 관리
          </button>
          <button
            type="button"
            onClick={() => persistSessionToDrive('MANUAL')}
            disabled={isManualSaving || isStreaming}
            className="px-3 py-1.5 rounded-lg bg-cyan-700 hover:bg-cyan-600 disabled:opacity-40 text-white border border-cyan-500/60 text-xs font-bold transition"
          >
            {isManualSaving ? '저장 중...' : '💾 대화 저장하기'}
          </button>
          <button
            type="button"
            onClick={() => setIsPatchModalOpen(true)}
            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white border border-emerald-400/60 text-xs font-bold transition shadow"
          >
            🔧 GitHub 자동 패치
          </button>
          <button
            type="button"
            onClick={() => setIsSysPanelOpen((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
              isSysPanelOpen
                ? 'bg-indigo-700 text-white border-indigo-500'
                : 'bg-slate-900 text-slate-300 border-slate-700'
            }`}
          >
            ⚙️ 비서 설정 & System Instructions
          </button>
          <button
            type="button"
            onClick={handleLockRoom}
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-300 border border-slate-700 text-xs"
          >
            집무실 잠금
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {isMobileSidebarOpen && (
          <div
            onClick={() => setIsMobileSidebarOpen(false)}
            className="fixed inset-0 bg-black/60 z-30 md:hidden backdrop-blur-sm"
          />
        )}
        <aside
          className={`fixed inset-y-0 left-0 z-40 w-72 md:static md:z-auto shrink-0 border-r border-slate-800 bg-slate-950 p-3 flex flex-col gap-3 overflow-hidden transition-transform duration-200 ease-in-out ${
            isMobileSidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
          }`}
        >
          <button
            type="button"
            onClick={handleStartNewSessionForCurrentAssistant}
            className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow shrink-0"
          >
            <span>+</span> {activeAssistant.name} 새 대화 시작
          </button>

          <div className="space-y-1.5 shrink-0">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-slate-400">비서진 관리·전환</span>
              <button
                type="button"
                onClick={() => setIsAddingAssistant((prev) => !prev)}
                className="text-[10px] px-2 py-0.5 rounded bg-indigo-950 hover:bg-indigo-900 text-indigo-200 border border-indigo-700/60 font-semibold"
              >
                {isAddingAssistant ? '취소' : '+ 비서 추가'}
              </button>
            </div>

            {isAddingAssistant && (
              <div className="p-2 rounded-lg bg-slate-900 border border-indigo-600/60 space-y-1.5">
                <input
                  value={newAssistantName}
                  onChange={(e) => setNewAssistantName(e.target.value)}
                  placeholder="새 비서 이름 (예: 박실장)"
                  className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-white"
                />
                <input
                  value={newAssistantDesc}
                  onChange={(e) => setNewAssistantDesc(e.target.value)}
                  placeholder="담당 역할 (선택)"
                  className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-300"
                />
                <button
                  type="button"
                  onClick={handleCreateAssistant}
                  className="w-full py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold"
                >
                  비서 등록하기
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-1 max-h-48 overflow-y-auto pr-0.5">
              {assistants.map((a) => {
                const isSelected = a.id === activeAssistant.id;
                return (
                  <div
                    key={a.id}
                    onClick={() => setActiveAssistantId(a.id)}
                    className={`p-2 rounded-lg border text-left transition cursor-pointer flex items-center justify-between gap-1.5 ${
                      isSelected
                        ? 'bg-slate-900 border-emerald-400 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold truncate">💼 {a.name}</div>
                      <div className="text-[10px] opacity-75 truncate">{a.roleDesc}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setActiveAssistantId(a.id);
                          setIsSysPanelOpen(true);
                        }}
                        title="비서 이름·역할·인스트럭션 수정"
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300"
                      >
                        수정
                      </button>
                      {assistants.length > 1 && (
                        <button
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            handleDeleteAssistant(a.id);
                          }}
                          title="비서 삭제"
                          className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-rose-950 text-[10px] text-rose-300"
                        >
                          삭제
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 모바일 전용 빠른 관리 버튼들 */}
          <div className="md:hidden flex flex-col gap-1.5 pt-2 border-t border-slate-800 shrink-0">
            <div className="grid grid-cols-2 gap-1 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setIsPatchModalOpen(true);
                  setIsMobileSidebarOpen(false);
                }}
                className="p-1.5 rounded bg-emerald-900/60 border border-emerald-600/60 text-emerald-300 font-bold"
              >
                🔧 GitHub 패치
              </button>
              <button
                type="button"
                onClick={() => {
                  persistSessionToDrive('MANUAL');
                  setIsMobileSidebarOpen(false);
                }}
                disabled={isManualSaving || isStreaming}
                className="p-1.5 rounded bg-cyan-950 border border-cyan-700/60 text-cyan-300 font-bold"
              >
                💾 대화 저장
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setIsPresenceOpen(true);
                setIsMobileSidebarOpen(false);
                void fetchPresenceList();
              }}
              className="w-full p-1.5 rounded bg-cyan-800/80 border border-cyan-400/60 text-cyan-100 text-[11px] font-bold"
            >
              👥 실시간 접속자 보기
            </button>
            <button
              type="button"
              onClick={() => {
                setIsEnsAdminOpen(false);
                setIsShopAdminOpen(true);
                setIsMobileSidebarOpen(false);
              }}
              className="w-full p-1.5 rounded bg-emerald-700/80 border border-emerald-400/60 text-white text-[11px] font-bold"
            >
              🎬 엔스튜디오 관리
            </button>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setIsCreditMenuOpen((prev) => !prev)}
                className="w-full p-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100 text-[11px] font-bold text-center"
              >
                💳 잔액확인 {isCreditMenuOpen ? '▲' : '▾'}
              </button>
              {isCreditMenuOpen && (
                <div className="grid grid-cols-1 gap-1 pl-1">
                  <a
                    href="https://console.cloud.google.com/billing/0153D9-7F5F32-0D11E1/payment?project=gen-lang-client-0809036544"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      setIsCreditMenuOpen(false);
                      setIsMobileSidebarOpen(false);
                    }}
                    className="w-full px-2 py-1.5 rounded bg-emerald-950/70 border border-emerald-600/50 text-emerald-300 text-[11px] font-bold flex items-center justify-between"
                  >
                    <span>🟢 Google Cloud (텍스트·TTS)</span>
                    <span>↗</span>
                  </a>
                  <a
                    href="https://dashboard.bfl.ai/27c3cf6a-3f31-41fc-af6f-6cd256128d21"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      setIsCreditMenuOpen(false);
                      setIsMobileSidebarOpen(false);
                    }}
                    className="w-full px-2 py-1.5 rounded bg-violet-950/70 border border-violet-500/50 text-violet-300 text-[11px] font-bold flex items-center justify-between"
                  >
                    <span>🟣 BFL FLUX (웹툰 이미지)</span>
                    <span>↗</span>
                  </a>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                handleLockRoom();
                setIsMobileSidebarOpen(false);
              }}
              className="w-full p-1.5 rounded bg-rose-950/60 border border-rose-800/60 text-rose-300 text-[11px] font-semibold"
            >
              🔒 집무실 잠금
            </button>
          </div>

          <div className="flex-1 flex flex-col min-h-0 pt-2 border-t border-slate-800">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-400 px-1 mb-1 shrink-0">
              <span>지난 대화 ({DRIVE_FOLDER_LABEL})</span>
              <button
                type="button"
                onClick={() => fetchSessionsFromDrive()}
                className="text-[10px] text-cyan-400 hover:underline"
              >
                새로고침
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-1 pr-1 text-xs text-slate-300">
              {sessions.length === 0 ? (
                <div className="text-[11px] text-slate-500 p-2">
                  {DRIVE_FOLDER_LABEL} 폴더에 저장된 지난 대화가 없습니다.
                </div>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    onClick={() => handleLoadSession(s.id)}
                    className="w-full text-left p-2 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 transition flex items-center justify-between gap-2 cursor-pointer group"
                  >
                    <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                      <span className="font-semibold truncate">{resolveSessionDisplayTitle(s)}</span>
                      <span className="text-[9px] text-slate-500">
                        {new Date(s.modifiedTime).toLocaleDateString()}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={(ev) => handleDeleteSession(ev, s)}
                      title="대화 삭제"
                      className="px-1.5 py-1 rounded bg-slate-950 hover:bg-rose-950 text-slate-400 hover:text-rose-300 border border-slate-800 text-[10px] shrink-0"
                    >
                      🗑
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>

        <main
          onDragEnter={handleChatDragEnter}
          onDragOver={handleChatDragOver}
          onDragLeave={handleChatDragLeave}
          onDrop={handleChatDrop}
          className="flex-1 min-w-0 min-h-0 flex flex-col bg-slate-900 relative"
        >
          {isDragOverChat && (
            <div className="absolute inset-0 z-30 bg-emerald-950/85 border-2 border-dashed border-emerald-400 flex items-center justify-center pointer-events-none">
              <div className="px-6 py-4 rounded-2xl bg-slate-950/90 border border-emerald-400/70 text-emerald-300 text-sm font-bold shadow-2xl">
                📥 여기에 파일을 놓으면 채팅창에 첨부됩니다
              </div>
            </div>
          )}

          <div className="shrink-0 bg-slate-950/80 border-b border-slate-800 px-3 py-1 md:px-4 md:py-1.5 flex items-center justify-between gap-2 text-xs overflow-x-auto">
            <div className="flex items-center gap-1.5 md:gap-2 min-w-0 shrink-0">
              <span className="text-emerald-400 font-bold shrink-0">[{activeAssistant.name}]</span>
              <span className="text-slate-400 shrink-0">대화명:</span>
              {isEditingTitle ? (
                <div className="flex items-center gap-1.5">
                  <input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitTitleChange();
                      }
                    }}
                    className="bg-slate-900 border border-emerald-500 rounded px-2 py-0.5 text-xs text-white font-semibold"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={commitTitleChange}
                    className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                  >
                    확인
                  </button>
                </div>
              ) : (
                <span
                  onClick={() => {
                    setTitleDraft(currentSessionTitle);
                    setIsEditingTitle(true);
                  }}
                  className="font-bold text-emerald-300 truncate cursor-pointer hover:underline"
                  title="클릭하여 대화명 수정"
                >
                  {currentSessionTitle} ✏️
                </span>
              )}
            </div>
            <span className="text-[10px] text-slate-500 truncate">세션 ID: {currentSessionId}</span>
          </div>

          <div
            ref={chatScrollContainerRef}
            onScroll={handleChatScroll}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-2 sm:p-4 space-y-3 relative w-full max-w-full"
          >
            {messages.map((m) => {
              const isModel = m.role === 'model';
              return (
                <div
                  key={m.id}
                  className={`flex gap-2 sm:gap-3 group min-w-0 ${isModel ? 'items-start' : 'items-start justify-end'}`}
                >
                  {isModel && (
                    <div className="hidden sm:flex w-8 h-8 rounded-lg bg-emerald-950 border border-emerald-500/60 items-center justify-center text-sm shrink-0 mt-0.5">
                      🏛️
                    </div>
                  )}
                  <div
                    className={`rounded-xl p-3 sm:p-3.5 text-xs sm:text-sm leading-relaxed relative min-w-0 break-words ${
                      isModel
                        ? 'w-full max-w-full bg-slate-950 border border-slate-800 text-slate-200 flex-1 overflow-x-hidden max-md:[&_table]:block max-md:[&_table]:max-w-full max-md:[&_table]:overflow-x-auto max-md:[&_th]:whitespace-nowrap max-md:[&_td]:min-w-[90px] [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_a]:break-all'
                        : 'bg-emerald-700 text-white font-medium whitespace-pre-wrap max-w-[88%] sm:max-w-2xl'
                    }`}
                  >
                    <div className="flex items-center justify-end mb-0.5 opacity-60 sm:opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={() => handleDeleteSingleMessage(m.id)}
                        disabled={isStreaming}
                        title="이 대화 삭제"
                        className={`px-1.5 py-0.5 rounded text-[10px] transition ${
                          isModel
                            ? 'bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-300 border border-slate-800'
                            : 'bg-emerald-800/80 hover:bg-rose-950 text-emerald-100 hover:text-rose-200 border border-emerald-600/60'
                        }`}
                      >
                        🗑 삭제
                      </button>
                    </div>
                    {isModel ? <RichMarkdownRenderer content={m.text} /> : m.text}
                    {m.attachments && m.attachments.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-white/20 flex flex-wrap gap-2">
                        {m.attachments.map((att, idx) => (
                          <div key={idx} className="space-y-1">
                            {att.mimeType.startsWith('image/') && att.data && (
                              <img
                                src={`data:${att.mimeType};base64,${att.data}`}
                                alt={att.name}
                                className="max-h-40 rounded-lg border border-white/20 object-contain"
                              />
                            )}
                            <span className="inline-block bg-black/30 px-2 py-0.5 rounded text-[10px] text-white/90">
                              📎 {att.name}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={messagesEndRef} />

            {showScrollBottomBtn && (
              <button
                type="button"
                onClick={scrollToBottomSmooth}
                className="fixed bottom-24 right-8 z-30 p-2.5 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-2xl border border-emerald-400 text-xs font-bold transition flex items-center gap-1.5 animate-bounce"
                title="맨 아래로 스크롤"
              >
                <span>↓</span> 맨 아래로
              </button>
            )}
          </div>

          <div className="shrink-0 p-2 sm:p-3 border-t border-slate-800 bg-slate-950 w-full">
            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <div
                    key={idx}
                    className="bg-slate-900 border border-slate-700 px-2.5 py-1.5 rounded-lg text-[11px] text-cyan-300 flex items-center gap-2"
                  >
                    {att.mimeType.startsWith('image/') && att.data && (
                      <img
                        src={`data:${att.mimeType};base64,${att.data}`}
                        alt={att.name}
                        className="w-8 h-8 rounded object-cover border border-slate-700"
                      />
                    )}
                    <span className="truncate max-w-[180px]">📎 {att.name}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-white font-bold"
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={handleSendMessage}
              className="flex gap-2 items-end bg-slate-900 border border-slate-800 focus-within:border-emerald-500 rounded-2xl px-3 py-1.5 sm:py-2"
            >
              <input
                type="file"
                multiple
                ref={fileInputRef}
                onChange={handleFileAttach}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="문서·PDF·이미지 첨부"
                className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm transition shrink-0"
              >
                📎
              </button>
              <textarea
                ref={textareaRef}
                rows={1}
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                onPaste={handlePasteImage}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendMessage();
                  }
                }}
                placeholder={`${activeAssistant.name}에게 지시할 내용 입력 (Enter 전송 · Shift+Enter 줄바꿈 · 파일 첨부 가능)`}
                disabled={isStreaming}
                className="flex-1 bg-transparent text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 resize-none focus:outline-none py-1.5 min-h-[44px] sm:min-h-[36px] max-h-40 leading-relaxed"
              />
              <button
                type="submit"
                disabled={isStreaming || (!inputMessage.trim() && attachments.length === 0)}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-xs transition shrink-0"
              >
                {isStreaming ? '출력 중...' : '전송'}
              </button>
            </form>
          </div>
        </main>

        {isSysPanelOpen && (
          <aside className="fixed inset-y-0 right-0 z-50 w-full sm:w-96 md:static md:z-auto md:w-80 shrink-0 border-l border-slate-800 bg-slate-950 p-4 flex flex-col gap-3 overflow-y-auto shadow-2xl md:shadow-none">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-xs font-bold text-indigo-300">
                ⚙️ {activeAssistant.name} 설정 & System Instructions
              </h3>
              <button
                type="button"
                onClick={() => setIsSysPanelOpen(false)}
                className="text-slate-400 hover:text-white text-xs"
              >
                ✕
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-300">비서 이름 수정</label>
              <input
                value={draftAssistantName}
                onChange={(e) => setDraftAssistantName(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-semibold focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-slate-300">담당 역할 설명</label>
              <input
                value={draftAssistantDesc}
                onChange={(e) => setDraftAssistantDesc(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="flex-1 flex flex-col gap-1 min-h-[180px]">
              <label className="text-[11px] font-semibold text-slate-300">
                개별 System Instructions
              </label>
              <textarea
                value={draftInstruction}
                onChange={(e) => setDraftInstruction(e.target.value)}
                placeholder={`${activeAssistant.name} 전용 시스템 인스트럭션을 입력하세요.`}
                rows={11}
                className="flex-1 w-full bg-slate-900 border border-slate-800 rounded-lg p-2.5 text-xs text-slate-200 resize-none focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>

            {instructionSavedNotice && (
              <div className="text-[11px] text-emerald-300 font-semibold">
                {instructionSavedNotice}
              </div>
            )}

            <button
              type="button"
              onClick={handleSaveAssistantConfig}
              className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
            >
              ✓ 저장 / 확인
            </button>
          </aside>
        )}
      </div>

      {/* GitHub 자동 패치 전용 모달 */}
      <NoahGithubPatchModal
        isOpen={isPatchModalOpen}
        onClose={() => setIsPatchModalOpen(false)}
        passcode={passcode}
      />
      {(isShopAdminOpen || isEnsAdminOpen || isWithdrawalAdminOpen) && (
        <div className="fixed top-3 left-1/2 z-[70] -translate-x-1/2 flex items-center gap-1 rounded-full border border-emerald-400/70 bg-slate-950/95 p-1 shadow-2xl backdrop-blur whitespace-nowrap">
          <button
            type="button"
            onClick={() => {
              setIsEnsAdminOpen(false);
              setIsWithdrawalAdminOpen(false);
              setIsShopAdminOpen(true);
            }}
            className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition ${
              isShopAdminOpen ? 'bg-emerald-600 text-white shadow' : 'text-slate-300 hover:text-white'
            }`}
          >
            🏪 출판 · 용량 관리
          </button>
          <button
            type="button"
            onClick={() => {
              setIsShopAdminOpen(false);
              setIsWithdrawalAdminOpen(false);
              setIsEnsAdminOpen(true);
            }}
            className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition ${
              isEnsAdminOpen ? 'bg-amber-500 text-slate-950 shadow' : 'text-slate-300 hover:text-white'
            }`}
          >
            💎 엔스포인트 관리
          </button>
          <button
            type="button"
            onClick={() => {
              setIsShopAdminOpen(false);
              setIsEnsAdminOpen(false);
              setIsWithdrawalAdminOpen(true);
            }}
            className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition ${
              isWithdrawalAdminOpen ? 'bg-indigo-600 text-white shadow' : 'text-slate-300 hover:text-white'
            }`}
          >
            💸 출금 · 정산 관리
          </button>
        </div>
      )}
      <NoahEnsAdminModal
        isOpen={isEnsAdminOpen}
        onClose={() => setIsEnsAdminOpen(false)}
        passcode={passcode}
      />
      <NoahShopAdminModal
        isOpen={isShopAdminOpen}
        onClose={() => setIsShopAdminOpen(false)}
        passcode={passcode}
      />
      <NoahWithdrawalAdminModal
        isOpen={isWithdrawalAdminOpen}
        onClose={() => setIsWithdrawalAdminOpen(false)}
        passcode={passcode}
      />
      {isPresenceOpen && (
        <div
          onClick={() => setIsPresenceOpen(false)}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-2xl flex-col space-y-4 rounded-2xl border border-cyan-500/70 bg-slate-900 p-5 text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-cyan-300">👥 엔스튜디오 실시간 접속자 현황</h3>
                <p className="text-[11px] text-slate-400">최근 2분 이내 생존 신호 기준 · 60초 자동 수집</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={presenceLoading}
                  onClick={() => void fetchPresenceList()}
                  className="rounded-lg bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 px-3 py-1.5 text-xs font-bold text-white"
                >
                  {presenceLoading ? '조회 중...' : '↻ 새로고침'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsPresenceOpen(false)}
                  className="text-sm font-bold text-slate-400 hover:text-white"
                >
                  ✕
                </button>
              </div>
            </div>

            {presenceError && (
              <div className="rounded-lg border border-rose-500/60 bg-rose-950/50 p-3 text-xs font-semibold text-rose-200">
                {presenceError}
              </div>
            )}

            {presenceData && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                <div className="rounded-lg border border-cyan-500/40 bg-slate-950 p-2.5">
                  <div className="text-[10px] text-slate-400">현재 접속 총원</div>
                  <div className="mt-0.5 text-lg font-extrabold text-cyan-300">
                    {presenceData.onlineTotal.toLocaleString()}명
                  </div>
                </div>
                <div className="rounded-lg border border-emerald-500/40 bg-slate-950 p-2.5">
                  <div className="text-[10px] text-slate-400">로그인 회원</div>
                  <div className="mt-0.5 text-lg font-extrabold text-emerald-300">
                    {presenceData.memberCount.toLocaleString()}명
                  </div>
                </div>
                <div className="rounded-lg border border-amber-500/40 bg-slate-950 p-2.5">
                  <div className="text-[10px] text-slate-400">비로그인 손님</div>
                  <div className="mt-0.5 text-lg font-extrabold text-amber-300">
                    {presenceData.guestCount.toLocaleString()}명
                  </div>
                </div>
                <div className="rounded-lg border border-indigo-500/40 bg-slate-950 p-2.5">
                  <div className="text-[10px] text-slate-400">오늘 누적 방문</div>
                  <div className="mt-0.5 text-lg font-extrabold text-indigo-300">
                    {presenceData.todayUniqueCount.toLocaleString()}명
                  </div>
                </div>
              </div>
            )}

            <div className="min-h-0 flex-1 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950">
              {presenceLoading && !presenceData ? (
                <div className="py-10 text-center text-xs text-slate-400">접속자 목록 조회 중...</div>
              ) : !presenceData || presenceData.sessions.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">현재 최근 2분 이내 접속자가 없습니다.</div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 bg-slate-900 text-slate-400">
                    <tr className="border-b border-slate-800">
                      <th className="px-3 py-2 font-semibold">구분</th>
                      <th className="px-3 py-2 font-semibold">회원 / 손님</th>
                      <th className="px-3 py-2 font-semibold">위치</th>
                      <th className="px-3 py-2 font-semibold">프로젝트</th>
                      <th className="px-3 py-2 font-semibold">최근 활동</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {presenceData.sessions.map((s) => (
                      <tr key={s.session_id} className="hover:bg-slate-900/60">
                        <td className="whitespace-nowrap px-3 py-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              s.is_member === 1
                                ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/70'
                                : 'bg-amber-950 text-amber-200 border border-amber-700/70'
                            }`}
                          >
                            {s.is_member === 1 ? '회원' : '손님'}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-bold text-slate-100">{s.nickname}</div>
                          {s.email && <div className="text-[10px] text-slate-400">{s.email}</div>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-cyan-300 font-semibold">
                          {s.active_stage === 'STORYBOARD'
                            ? '2단계 · 웹툰'
                            : s.active_stage === 'VIDEO'
                              ? '3단계 · 숏폼'
                              : '1단계 · 웹소설'}
                        </td>
                        <td className="max-w-[160px] truncate px-3 py-2 text-slate-300">
                          {s.project_title || '무제'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px] text-slate-400">
                          {String(s.last_seen_at || '').slice(11, 19)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
      {moderationModal && (
        <div className="fixed inset-0 z-[90] bg-black/75 flex items-center justify-center p-4 backdrop-blur-sm">
          <div className="bg-slate-950 border border-amber-500/70 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="space-y-1">
              <div className="text-xs font-bold text-amber-400">⚠️ 모더레이션 차단 확인 ({moderationModal.tier})</div>
              <p className="text-xs text-slate-200 leading-relaxed">{moderationModal.error}</p>
            </div>
            <div className="space-y-2">
              {moderationModal.options.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    if (opt.id === 'RETRY_FLASH_SANITIZED') {
                      setInputMessage((prev) =>
                        prev
                          .replace(/\b(gun|pistol|handgun|rifle|points at|aims at|draws)\b/gi, 'dark metallic object')
                          .replace(/(권총|총기|피스톨|리볼버|겨누)/g, '어두운 금속 물체')
                      );
                      setEngineMode('pro');
                    } else if (opt.id === 'PROMOTE_PRO') {
                      setEngineMode('ultra');
                    }
                    setModerationModal(null);
                  }}
                  className={`w-full py-2.5 px-3 rounded-xl text-xs font-bold text-left transition border ${
                    opt.id === 'RETRY_FLASH_SANITIZED'
                      ? 'bg-emerald-950 hover:bg-emerald-900 text-emerald-200 border-emerald-500/60'
                      : opt.id === 'PROMOTE_PRO'
                      ? 'bg-amber-950 hover:bg-amber-900 text-amber-200 border-amber-500/60'
                      : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
