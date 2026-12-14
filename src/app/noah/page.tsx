'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';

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

const LOCAL_STORAGE_KEY = 'KOTERA_NOAH_COMMAND_STATE_V2';
const DRIVE_FOLDER_LABEL = '협회장집무실';

const INITIAL_ASSISTANTS: AssistantProfile[] = [
  {
    id: 'secretary',
    name: '김비서',
    roleDesc: '전략·개발 총괄 비서',
    baseKey: 'secretary',
    instruction: `당신은 사단법인 한국기술개발협회(KOTERA) 협회장님 전담 수석 전략 비서 '김비서'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며, 정중하고 예의 바른 격식 보고체를 사용합니다.
- 금액은 '천원 단위' 정수 표기를 기본으로 하며 반올림·소수점은 금지합니다.
- 표(Table)와 구분선을 적극 활용하여 결론부터 보고하는 가독성 최우선 원칙을 지킵니다.
- 답변은 분량 제한 없이 중간에 끊기지 않고 상세하고 완결되게 작성하십시오.`,
  },
  {
    id: 'lawyer',
    name: '고변호사',
    roleDesc: '법률·정관·규정 검토',
    baseKey: 'lawyer',
    instruction: `당신은 사단법인 한국기술개발협회 협회장님 전속 수석 법률고문 '고변호사'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며 정중하고 냉철한 법률 보고체를 사용합니다.
- 국가연구개발혁신법, 기업부설연구소법, 중기부 R&D 관리지침, 비영리법인 정관, 계약서 검토, 행정소송 및 제재처분 방어를 전문으로 합니다.
- 조문과 법적 근거를 명확히 제시하고 중간에 끊기지 않고 완결되게 보고하십시오.`,
  },
  {
    id: 'rnd',
    name: '김수석',
    roleDesc: 'R&D 과제·심사·평가',
    baseKey: 'rnd',
    instruction: `당신은 사단법인 한국기술개발협회 수석 평가위원 '김수석'입니다.
- 사용자는 반드시 '협회장님'으로 호칭하며 실전적이고 날카로운 평가관 어조를 사용합니다.
- 정부 R&D 과제 심사, 사업계획서 검토, 변별 포인트, 평가위원 질의응답 시나리오, K값 및 기술금융 전략을 전문으로 합니다.
- 심사위원 관점에서 가점과 탈락 요인을 분석하고 중간에 끊기지 않고 완결되게 보고하십시오.`,
  },
];

function createWelcomeMessage(assistantName: string): MessageItem {
  return {
    id: `init_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    role: 'model',
    text: `사단법인 한국기술개발협회 협회장님, 안녕하십니까. ${assistantName}입니다. 명령을 내려주십시오.`,
  };
}

function resolveSessionDisplayTitle(s: SessionItem): string {
  if (s.appProperties?.title && s.appProperties.title.trim()) {
    return s.appProperties.title.trim();
  }
  return s.name
    .replace(/^noah_session_\d+_\w+\.json$/, '')
    .replace(/^noah_session_\d+\.json$/, '')
    .replace(/_session_\d+\.json$/, '')
    .replace(/\.json$/, '') || '집무 대화';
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
  const [draftInstruction, setDraftInstruction] = useState(INITIAL_ASSISTANTS[0].instruction);
  const [instructionSavedNotice, setInstructionSavedNotice] = useState('');
  const [isSysPanelOpen, setIsSysPanelOpen] = useState(false);

  const [isAddingAssistant, setIsAddingAssistant] = useState(false);
  const [newAssistantName, setNewAssistantName] = useState('');
  const [newAssistantDesc, setNewAssistantDesc] = useState('');

  const [inputMessage, setInputMessage] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);

  const [isDriveConnected, setIsDriveConnected] = useState(false);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [isManualSaving, setIsManualSaving] = useState(false);
  const [driveSyncNotice, setDriveSyncNotice] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoLoadedOnEnterRef = useRef(false);

  const activeAssistant =
    assistants.find((a) => a.id === activeAssistantId) || assistants[0];
  const currentSessionId =
    sessionIdByAssistant[activeAssistant.id] || `session_${activeAssistant.id}`;
  const currentSessionTitle =
    sessionTitleByAssistant[activeAssistant.id] || `${activeAssistant.name} 집무 대화`;
  const messages =
    messagesByAssistant[activeAssistant.id] || [createWelcomeMessage(activeAssistant.name)];

  // 활성 비서 변경 시 우측 편집창(이름/인스트럭션) 동기화
  useEffect(() => {
    setDraftAssistantName(activeAssistant.name);
    setDraftInstruction(activeAssistant.instruction);
    setTitleDraft(currentSessionTitle);
    setIsEditingTitle(false);
    setInstructionSavedNotice('');
  }, [activeAssistant.id, activeAssistant.name, activeAssistant.instruction, currentSessionTitle]);

  // 1) 새로고침 / Ctrl+Shift+R 복원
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
      }
    } catch {}
    finally {
      setIsHydrated(true);
    }
  }, []);

  // 2) 로컬 상태 즉시 저장 (새로고침 / Ctrl+Shift+R 보호)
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
  ]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: isStreaming ? 'auto' : 'smooth',
    });
  }, [messages, isStreaming]);

  const handleLoadSession = useCallback(async (fileId: string, silent = false) => {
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

        if (Array.isArray(data.assistantProfile) && data.assistantProfile.length > 0) {
          setAssistants(data.assistantProfile);
        }

        if (targetAssistantId && !assistants.some((a) => a.id === targetAssistantId)) {
          const restoredProfile: AssistantProfile = {
            id: targetAssistantId,
            name: data.assistantName || '추가 비서',
            roleDesc: '맞춤형 전담 비서',
            baseKey: data.persona === 'lawyer' || data.persona === 'rnd' ? data.persona : 'secretary',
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
  }, [activeAssistant.id, assistants]);

  const fetchSessionsFromDrive = useCallback(
    async (options?: { autoOpenLatestIfFresh?: boolean }) => {
      try {
        const res = await fetch('/api/noah/session');
        const json: any = await res.json().catch(() => null);
        if (res.status === 401 || json?.needAuth) {
          setIsDriveConnected(false);
          setDriveSyncNotice('드라이브 미연결 (로컬 보관 중)');
          return;
        }
        if (json?.success && Array.isArray(json.sessions)) {
          setIsDriveConnected(true);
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
        }
      } catch {}
    },
    [handleLoadSession, messages.length]
  );

  useEffect(() => {
    if (isHydrated && isAuthorized) {
      fetchSessionsFromDrive({ autoOpenLatestIfFresh: true });
    }
  }, [isHydrated, isAuthorized, fetchSessionsFromDrive]);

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

  // 제목 수정 중에는 자동 저장을 멈추고, 확정 후에만 저장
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
    const nextInstruction = draftInstruction;

    setAssistants((prev) =>
      prev.map((a) =>
        a.id === activeAssistant.id
          ? { ...a, name: nextName, instruction: nextInstruction }
          : a
      )
    );
    setInstructionSavedNotice(`✓ ${nextName} 인스트럭션 및 설정이 저장되었습니다.`);
    setTimeout(() => setInstructionSavedNotice(''), 2500);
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
      instruction: `당신은 사단법인 한국기술개발협회(KOTERA) 협회장님 전담 비서 '${trimmedName}'입니다.\n- 사용자는 반드시 '협회장님'으로 호칭하며 정중하고 명확하게 보고하십시오.\n- 답변은 중간에 끊기지 않고 상세하고 완결되게 작성하십시오.`,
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
    const newSid = `session_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const defaultTitle = `${activeAssistant.name} 새 대화`;
    setSessionIdByAssistant((prev) => ({ ...prev, [activeAssistant.id]: newSid }));
    setSessionTitleByAssistant((prev) => ({ ...prev, [activeAssistant.id]: defaultTitle }));
    setMessagesByAssistant((prev) => ({
      ...prev,
      [activeAssistant.id]: [createWelcomeMessage(activeAssistant.name)],
    }));
  };

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (passcode === '1q2w3e4r**' || passcode === '1ㅂ2ㅈ3ㄷ4ㄱ**') {
      autoLoadedOnEnterRef.current = false;
      setIsAuthorized(true);
      setPasscodeError('');
    } else {
      setPasscodeError('인증번호가 일치하지 않습니다.');
    }
  };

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

  const handleConnectGoogleDrive = () => {
    const authUrl = '/api/drive/auth';
    if (window.top && window.top !== window.self) {
      window.top.location.href = authUrl;
    } else {
      window.location.href = authUrl;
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
          // 온전한 JSON 라인이 아닐 경우 버퍼로 재조립
        }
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
            ? { ...msg, text: `⚠️ 하이드로젠 응답 오류: ${err?.message || '통신 실패'}` }
            : msg
        ),
      }));
    } finally {
      setIsStreaming(false);
    }
  };

  if (!isHydrated) {
    return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">집무실 상태 복원 중...</div>;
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
              협회장님 전용 하이드로젠 전략 사령부 (noah.kotera.or.kr)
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
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-[#121824] px-4 py-2.5 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <span className="text-xl">🏛️</span>
          <div>
            <h1 className="text-sm font-bold text-emerald-400 flex items-center gap-2 flex-wrap">
              KOTERA 최고 전략 사령부
              <span className="text-[10px] bg-emerald-950 text-emerald-300 border border-emerald-700/60 px-2 py-0.5 rounded font-mono">
                gemini-4-hydrogen (US Relay)
              </span>
              <span className="text-[10px] bg-cyan-950 text-cyan-300 border border-cyan-700/60 px-2 py-0.5 rounded">
                폴더: {DRIVE_FOLDER_LABEL}
              </span>
            </h1>
            <p className="text-[11px] text-slate-400">
              noah.kotera.or.kr · 현재 담당: {activeAssistant.name}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs flex-wrap">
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
              🔗 구글 드라이브 연결하기
            </button>
          )}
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
            onClick={() => setIsSysPanelOpen((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition ${
              isSysPanelOpen
                ? 'bg-indigo-700 text-white border-indigo-500'
                : 'bg-slate-900 text-slate-300 border-slate-700'
            }`}
          >
            ⚙️ System Instructions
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

      <div className="flex-1 flex overflow-hidden">
        <aside className="w-64 border-r border-slate-800 bg-slate-950 p-3 flex flex-col gap-3">
          <button
            type="button"
            onClick={handleStartNewSessionForCurrentAssistant}
            className="w-full py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow"
          >
            <span>+</span> {activeAssistant.name} 새 대화 시작
          </button>

          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-slate-400">비서진 전환</span>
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

            <div className="grid grid-cols-1 gap-1 max-h-56 overflow-y-auto pr-0.5">
              {assistants.map((a) => {
                const isSelected = a.id === activeAssistant.id;
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setActiveAssistantId(a.id)}
                    className={`p-2 rounded-lg border text-left transition ${
                      isSelected
                        ? 'bg-slate-900 border-emerald-400 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div className="text-xs font-bold truncate">💼 {a.name}</div>
                    <div className="text-[10px] opacity-75 truncate">{a.roleDesc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0 pt-2 border-t border-slate-800">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-400 px-1 mb-1">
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
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => handleLoadSession(s.id)}
                    className="w-full text-left p-2 rounded bg-slate-900 hover:bg-slate-800 border border-slate-800 truncate transition flex flex-col gap-0.5"
                  >
                    <span className="font-semibold truncate">{resolveSessionDisplayTitle(s)}</span>
                    <span className="text-[9px] text-slate-500">
                      {new Date(s.modifiedTime).toLocaleDateString()}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </aside>

        <main className="flex-1 flex flex-col bg-slate-900">
          <div className="bg-slate-950/80 border-b border-slate-800 px-4 py-2 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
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
            <span className="text-[10px] text-slate-500">세션 ID: {currentSessionId}</span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.map((m) => {
              const isModel = m.role === 'model';
              return (
                <div
                  key={m.id}
                  className={`flex gap-3 ${isModel ? 'items-start' : 'items-start justify-end'}`}
                >
                  {isModel && (
                    <div className="w-8 h-8 rounded-lg bg-emerald-950 border border-emerald-500/60 flex items-center justify-center text-sm shrink-0">
                      🏛️
                    </div>
                  )}
                  <div
                    className={`max-w-4xl rounded-xl p-3.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap ${
                      isModel
                        ? 'bg-slate-950 border border-slate-800 text-slate-200'
                        : 'bg-emerald-700 text-white font-medium'
                    }`}
                  >
                    {m.text}
                    {m.attachments && (
                      <div className="mt-2 pt-2 border-t border-white/20 flex flex-wrap gap-1">
                        {m.attachments.map((att, idx) => (
                          <span
                            key={idx}
                            className="bg-black/30 px-2 py-0.5 rounded text-[10px] text-white/90"
                          >
                            📎 {att.name}
                          </span>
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
                  <span
                    key={idx}
                    className="bg-slate-800 border border-slate-700 px-2 py-1 rounded text-[11px] text-cyan-300 flex items-center gap-1.5"
                  >
                    📎 {att.name}
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-white"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
            <form onSubmit={handleSendMessage} className="flex gap-2 items-center">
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
                className="p-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 text-sm transition"
              >
                📎
              </button>
              <input
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                placeholder={`${activeAssistant.name}에게 지시하실 명령 또는 질의사항을 입력하십시오 (Enter 전송)...`}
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

            <div className="flex-1 flex flex-col gap-1 min-h-0">
              <label className="text-[11px] font-semibold text-slate-300">
                개별 System Instructions
              </label>
              <textarea
                value={draftInstruction}
                onChange={(e) => setDraftInstruction(e.target.value)}
                placeholder={`${activeAssistant.name} 전용 시스템 인스트럭션을 입력하세요.`}
                rows={12}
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
    </div>
  );
}
