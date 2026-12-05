'use client';

import React, { useState, useEffect } from 'react';
import { ModelTier, StoryboardItem, VideoClipUnit } from '@/types/studio';

const STORAGE_KEY = 'ONE_STOP_STUDIO_V1_STATE';
const TOTAL_CHAPTERS = 30;

function formatFriendlyErrorMessage(rawMessage: string, tier: ModelTier): string {
  const lower = (rawMessage || '').toLowerCase();
  const isBusyOrTimeout =
    lower.includes('524') ||
    lower.includes('504') ||
    lower.includes('503') ||
    lower.includes('502') ||
    lower.includes('429') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('overloaded') ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('resource_exhausted') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('비어 있습니다') ||
    lower.includes('max_tokens');

  if (!isBusyOrTimeout) {
    return rawMessage || '요청 처리 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.';
  }

  if (tier === 'ULTRA') {
    return '지금은 AI 사용자가 많아 잠시 후 다시 명령하시거나 PRO 또는 FLASH 모드를 사용하여 다시 시도해 보세요.';
  }
  if (tier === 'PRO') {
    return '지금은 AI 사용자가 많아 잠시 후 다시 명령하시거나 FLASH 모드를 사용하여 다시 시도해 보세요.';
  }
  return '지금은 AI 사용자가 많아 잠시 후 다시 명령해 주세요.';
}

export default function OneStopStudioPage() {
  const [isHydrated, setIsHydrated] = useState(false);

  const [selectedTier, setSelectedTier] = useState<ModelTier>('FLASH');
  const [apiMode, setApiMode] = useState<'SERVICE_API' | 'BYOK'>('SERVICE_API');
  const [byokKey, setByokKey] = useState('');
  const [isNovelLoading, setIsNovelLoading] = useState(false);
  const [isSbLoading, setIsSbLoading] = useState(false);
  const [isVideoBatchRunning, setIsVideoBatchRunning] = useState(false);
  const [copiedNovel, setCopiedNovel] = useState(false);

  const [genre, setGenre] = useState('회귀/판타지 무협');
  const [protagonist, setProtagonist] = useState('검은 도포를 입은 20대 초반의 냉철한 검사, 오른쪽 눈 밑에 흉터');
  const [ifVariable, setIfVariable] = useState('기본 전개: 사부님의 비급을 무사히 전수받음');
  const [currentChapter, setCurrentChapter] = useState(1);
  const [chapterVersion, setChapterVersion] = useState(1);
  const [novelContent, setNovelContent] = useState('');

  const [storyboards, setStoryboards] = useState<StoryboardItem[]>([]);
  const [selectedSceneIdx, setSelectedSceneIdx] = useState<number>(0);

  const [videoClipsByScene, setVideoClipsByScene] = useState<Record<number, VideoClipUnit[]>>({});

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.selectedTier) setSelectedTier(parsed.selectedTier);
        if (parsed.genre) setGenre(parsed.genre);
        if (parsed.protagonist) setProtagonist(parsed.protagonist);
        if (parsed.ifVariable) setIfVariable(parsed.ifVariable);
        if (typeof parsed.currentChapter === 'number') setCurrentChapter(parsed.currentChapter);
        if (parsed.chapterVersion) setChapterVersion(parsed.chapterVersion);
        if (parsed.novelContent) setNovelContent(parsed.novelContent);
        if (parsed.storyboards) setStoryboards(parsed.storyboards);
        if (typeof parsed.selectedSceneIdx === 'number') setSelectedSceneIdx(parsed.selectedSceneIdx);
        if (parsed.videoClipsByScene) setVideoClipsByScene(parsed.videoClipsByScene);
      }
    } catch (e) {
      console.error('localStorage 복원 실패:', e);
    } finally {
      setIsHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!isHydrated) return;
    const stateToSave = {
      selectedTier,
      genre,
      protagonist,
      ifVariable,
      currentChapter,
      chapterVersion,
      novelContent,
      storyboards,
      selectedSceneIdx,
      videoClipsByScene,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stateToSave));
  }, [
    isHydrated,
    selectedTier,
    genre,
    protagonist,
    ifVariable,
    currentChapter,
    chapterVersion,
    novelContent,
    storyboards,
    selectedSceneIdx,
    videoClipsByScene,
  ]);

  const handleResetWorkspace = () => {
    if (!confirm('저장된 모든 작업 데이터를 초기화하시겠습니까?')) return;
    localStorage.removeItem(STORAGE_KEY);
    window.location.reload();
  };

  const requestApi = async (step: string, payload: any) => {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        step,
        tier: selectedTier,
        payload,
        keyConfig: { mode: apiMode, userProvidedKey: byokKey },
      }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      throw new Error(json?.error || `HTTP ${res.status} API 호출 오류`);
    }
    return json.data;
  };

  const handleGenerateNovel = async (
    mode: 'NEW_FIRST' | 'BRANCH' | 'NEXT_CHAPTER' = 'NEW_FIRST'
  ) => {
    setIsNovelLoading(true);
    try {
      let targetChapter = currentChapter;
      let nextVer = 1;
      let previousContent = '';

      if (mode === 'NEW_FIRST') {
        targetChapter = 1;
        nextVer = 1;
      } else if (mode === 'BRANCH') {
        targetChapter = currentChapter;
        nextVer = chapterVersion + 1;
      } else if (mode === 'NEXT_CHAPTER') {
        if (currentChapter >= TOTAL_CHAPTERS) {
          alert(`이미 마지막 제${TOTAL_CHAPTERS}장입니다.`);
          return;
        }
        targetChapter = currentChapter + 1;
        nextVer = 1;
        previousContent = novelContent;
      }

      const data = await requestApi('NOVEL', {
        genre,
        protagonistSetting: protagonist,
        ifEvent: ifVariable,
        chapterNumber: targetChapter,
        totalChapters: TOTAL_CHAPTERS,
        previousContent,
      });

      setCurrentChapter(targetChapter);
      setChapterVersion(nextVer);
      setNovelContent(`[제${targetChapter}장 - 버전 v1.${nextVer}]\n` + data.content);
    } catch (e: any) {
      alert(formatFriendlyErrorMessage(e?.message || '', selectedTier));
    } finally {
      setIsNovelLoading(false);
    }
  };

  const handleGenerateStoryboards = async () => {
    if (!novelContent) return alert('먼저 1단계 웹소설을 생성하십시오.');
    setIsSbLoading(true);
    try {
      const data = await requestApi('STORYBOARD', {
        novelContent,
        protagonistSetting: protagonist,
        ifEvent: ifVariable,
        chapterNumber: currentChapter,
      });
      setStoryboards(data.storyboards);
      setSelectedSceneIdx(0);
    } catch (e: any) {
      alert(formatFriendlyErrorMessage(e?.message || '', selectedTier));
    } finally {
      setIsSbLoading(false);
    }
  };

  const handleGenerateStoryboardImage = async (idx: number) => {
    const targetSb = storyboards[idx];
    if (!targetSb) return;

    setStoryboards((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, imageStatus: 'GENERATING' } : item))
    );

    try {
      const data = await requestApi('STORYBOARD_IMAGE', {
        sceneNumber: targetSb.sceneNumber,
        visualPrompt: targetSb.visualPrompt,
      });

      setStoryboards((prev) =>
        prev.map((item, i) =>
          i === idx
            ? { ...item, referenceImageUrl: data.imageUrl, imageStatus: 'COMPLETED' }
            : item
        )
      );
    } catch (e: any) {
      setStoryboards((prev) =>
        prev.map((item, i) => (i === idx ? { ...item, imageStatus: 'FAILED' } : item))
      );
      alert(formatFriendlyErrorMessage(e?.message || '', selectedTier));
    }
  };

  const handleGenerateVideoQueue = async () => {
    if (storyboards.length === 0) return alert('먼저 2단계 콘티를 생성하십시오.');
    const currentScene = storyboards[selectedSceneIdx];
    const sceneNum = currentScene.sceneNumber;

    setIsVideoBatchRunning(true);

    const initialQueue: VideoClipUnit[] = Array.from({ length: 6 }, (_, i) => ({
      clipIndex: i + 1,
      durationSec: 10,
      motionPrompt: `[콘티 #${sceneNum} - 클립 #${i + 1}] (${i * 10}s~${(i + 1) * 10}s) ${currentScene.cameraAngle} | ${currentScene.visualPrompt}`,
      status: 'QUEUED',
      usedTier: selectedTier,
    }));

    setVideoClipsByScene((prev) => ({ ...prev, [sceneNum]: initialQueue }));

    for (let i = 0; i < 6; i++) {
      const clipIdx = i + 1;

      setVideoClipsByScene((prev) => ({
        ...prev,
        [sceneNum]: prev[sceneNum].map((c) =>
          c.clipIndex === clipIdx ? { ...c, status: 'GENERATING' } : c
        ),
      }));

      try {
        const data = await requestApi('VIDEO_SINGLE', {
          sceneNumber: sceneNum,
          clipIndex: clipIdx,
          motionPrompt: initialQueue[i].motionPrompt,
          referenceImageUrl: currentScene.referenceImageUrl,
        });

        setVideoClipsByScene((prev) => ({
          ...prev,
          [sceneNum]: prev[sceneNum].map((c) =>
            c.clipIndex === clipIdx
              ? { ...c, status: 'COMPLETED', videoUrl: data.videoUrl }
              : c
          ),
        }));
      } catch (err) {
        setVideoClipsByScene((prev) => ({
          ...prev,
          [sceneNum]: prev[sceneNum].map((c) =>
            c.clipIndex === clipIdx ? { ...c, status: 'FAILED' } : c
          ),
        }));
      }
    }

    setIsVideoBatchRunning(false);
  };

  const copyToClipboard = (text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    alert('클립보드에 복사되었습니다.');
  };

  const handleCopyNovel = () => {
    if (!novelContent) return;
    navigator.clipboard.writeText(novelContent);
    setCopiedNovel(true);
    setTimeout(() => setCopiedNovel(false), 1500);
  };

  const currentSceneNumber = storyboards[selectedSceneIdx]?.sceneNumber || 1;
  const currentClips = videoClipsByScene[currentSceneNumber] || [];

  if (!isHydrated) return <div className="min-h-screen bg-slate-950 text-slate-400 p-6">스튜디오 상태 복원 중...</div>;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      <header className="border-b border-slate-800 bg-slate-900 px-6 py-3 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <span className="font-bold text-lg text-emerald-400">STUDIO v1.1</span>
          <button
            onClick={handleResetWorkspace}
            className="text-xs bg-rose-950 hover:bg-rose-900 text-rose-300 border border-rose-800 px-2.5 py-1 rounded transition"
          >
            작업 초기화
          </button>
        </div>

        <div className="flex items-center space-x-3 text-xs">
          <div className="flex items-center space-x-1 bg-slate-800 p-1 rounded">
            {(['FLASH', 'PRO', 'ULTRA'] as ModelTier[]).map((tier) => (
              <button
                key={tier}
                onClick={() => setSelectedTier(tier)}
                className={`px-3 py-1 rounded font-semibold transition ${
                  selectedTier === tier ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {tier}
              </button>
            ))}
          </div>

          <select
            value={apiMode}
            onChange={(e) => setApiMode(e.target.value as any)}
            className="bg-slate-800 border border-slate-700 rounded px-2 py-1.5"
          >
            <option value="SERVICE_API">서버 API 모드</option>
            <option value="BYOK">BYOK (개인 키 입력)</option>
          </select>

          {apiMode === 'BYOK' && (
            <input
              type="password"
              placeholder="API Key 입력..."
              value={byokKey}
              onChange={(e) => setByokKey(e.target.value)}
              className="bg-slate-950 border border-slate-700 rounded px-2 py-1 w-36"
            />
          )}
        </div>
      </header>

      <main className="flex-1 grid grid-cols-12 gap-4 p-4 overflow-hidden">
        <section className="col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3">
          <div className="flex justify-between items-center border-b border-slate-800 pb-2">
            <h2 className="font-bold text-emerald-400">
              1단계: 웹소설 집필 ({currentChapter}장 / 총 {TOTAL_CHAPTERS}장)
            </h2>
            <span className="text-xs text-slate-400">버전: v1.{chapterVersion}</span>
          </div>

          <div className="bg-slate-950/90 border border-slate-800 rounded px-3 py-2 text-[11px] text-slate-300">
            1장 분량: <span className="text-emerald-400 font-semibold">약 3분 영상 분량</span> · 총 {TOTAL_CHAPTERS}장 구성(약 {TOTAL_CHAPTERS * 3}분 분량)
          </div>

          <div className="space-y-2 text-xs">
            <label className="block text-slate-400">장르 설정</label>
            <input
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
            />
            <label className="block text-slate-400">주인공 마스터 외형/설정 (전 단계 일관성 시드)</label>
            <textarea
              rows={2}
              value={protagonist}
              onChange={(e) => setProtagonist(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 rounded p-2 text-slate-200"
            />
          </div>

          <div className="bg-slate-950 border border-amber-900/60 rounded p-3 space-y-2 text-xs">
            <div className="font-semibold text-amber-400">⚡ IF 시나리오 분기 변수</div>
            <input
              value={ifVariable}
              onChange={(e) => setIfVariable(e.target.value)}
              className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-slate-200"
            />
            <div className="flex space-x-2">
              <button
                onClick={() => handleGenerateNovel('NEW_FIRST')}
                disabled={isNovelLoading}
                className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
              >
                {isNovelLoading ? '생성 중...' : '1장 초안 생성'}
              </button>
              <button
                onClick={() => handleGenerateNovel('BRANCH')}
                disabled={isNovelLoading || !novelContent}
                className="flex-1 bg-amber-600 hover:bg-amber-500 text-white font-semibold py-2 rounded transition disabled:opacity-40"
              >
                IF 변수 반영 재생성
              </button>
            </div>
            <button
              onClick={() => handleGenerateNovel('NEXT_CHAPTER')}
              disabled={isNovelLoading || !novelContent || currentChapter >= TOTAL_CHAPTERS}
              className="w-full bg-teal-700 hover:bg-teal-600 text-white font-semibold py-2 rounded transition disabled:opacity-40"
            >
              {currentChapter >= TOTAL_CHAPTERS
                ? `총 ${TOTAL_CHAPTERS}장 완료`
                : `다음 장(${currentChapter + 1}장) 이어 쓰기 ➔`}
            </button>
          </div>

          <div className="flex justify-between items-center">
            <span className="text-xs text-slate-400">생성된 본문</span>
            <button
              onClick={handleCopyNovel}
              disabled={!novelContent}
              className="text-xs bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 px-2.5 py-1 rounded transition disabled:opacity-40"
            >
              {copiedNovel ? '✓ 복사됨' : '본문 전체 복사'}
            </button>
          </div>

          {isNovelLoading ? (
            <div className="flex-1 w-full bg-slate-950 border border-emerald-900/50 rounded p-4 flex flex-col items-center justify-center text-center space-y-2 min-h-[220px]">
              <span className="text-3xl animate-bounce">✍️</span>
              <p className="text-sm font-medium text-emerald-300">
                조금만 기다리시면 이야기가 시작됩니다.
              </p>
              <p className="text-xs text-slate-400">
                제{currentChapter}장 분량(약 3분 영상 스토리)을 엮어내는 중입니다...
              </p>
            </div>
          ) : (
            <textarea
              value={novelContent}
              onChange={(e) => setNovelContent(e.target.value)}
              placeholder="생성된 웹소설 본문이 자동 저장됩니다."
              className="flex-1 w-full bg-slate-950 border border-slate-800 rounded p-3 text-sm leading-relaxed text-slate-200 resize-none min-h-[220px]"
            />
          )}
        </section>

        <section className="col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3">
          <div className="flex justify-between items-center border-b border-slate-800 pb-2">
            <h2 className="font-bold text-blue-400">2단계: 콘티 (10개) & 이미지 프리뷰</h2>
            <button
              onClick={handleGenerateStoryboards}
              disabled={isSbLoading || !novelContent}
              className="bg-blue-600 hover:bg-blue-500 text-xs text-white font-semibold px-3 py-1.5 rounded transition disabled:opacity-40"
            >
              {isSbLoading ? '추출 중...' : '10개 콘티 추출 ➔'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 pr-1 max-h-[75vh]">
            {storyboards.length === 0 ? (
              <div className="text-center text-slate-500 text-xs py-20">
                1단계 웹소설 생성 후 [10개 콘티 추출]을 클릭하십시오.
              </div>
            ) : (
              storyboards.map((sb, idx) => (
                <div
                  key={sb.id || sb.sceneNumber}
                  onClick={() => setSelectedSceneIdx(idx)}
                  className={`p-3 rounded border text-xs cursor-pointer transition ${
                    selectedSceneIdx === idx
                      ? 'bg-slate-800/90 border-blue-500'
                      : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex justify-between items-center mb-1.5">
                    <span className="font-bold text-blue-300">콘티 #{sb.sceneNumber} (영상 클립 시드)</span>
                    <div className="flex space-x-1.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleGenerateStoryboardImage(idx);
                        }}
                        disabled={sb.imageStatus === 'GENERATING'}
                        className="bg-indigo-600 hover:bg-indigo-500 px-2 py-0.5 rounded text-[11px] text-white font-medium disabled:opacity-40"
                      >
                        {sb.imageStatus === 'GENERATING' ? '렌더링...' : '🎨 콘티 이미지 생성'}
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          copyToClipboard(sb.visualPrompt);
                        }}
                        className="bg-slate-700 hover:bg-slate-600 px-2 py-0.5 rounded text-[11px] text-slate-200"
                      >
                        프롬프트 복사
                      </button>
                    </div>
                  </div>

                  <div className="text-slate-400 mb-1">🎥 {sb.cameraAngle}</div>
                  <div className="text-slate-200 mb-2">💬 {sb.narrationOrDialogue}</div>

                  {sb.referenceImageUrl && (
                    <div className="mb-2 bg-slate-950 p-2 rounded border border-slate-800 flex items-center space-x-3">
                      <img
                        src={sb.referenceImageUrl}
                        alt={`Scene ${sb.sceneNumber}`}
                        className="w-16 h-28 object-cover rounded border border-slate-700"
                      />
                      <div className="text-[11px] text-slate-400 space-y-1">
                        <div className="text-emerald-400 font-semibold">✓ 스토리보드 이미지 생성 완료</div>
                        <div>3단계 영상 생성 시 참조 키프레임으로 자동 연결됨</div>
                      </div>
                    </div>
                  )}

                  <div className="bg-slate-900 p-1.5 rounded text-[11px] text-slate-400 font-mono truncate">
                    {sb.visualPrompt}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="col-span-4 bg-slate-900 border border-slate-800 rounded-lg p-4 flex flex-col space-y-3">
          <div className="flex justify-between items-center border-b border-slate-800 pb-2">
            <div>
              <h2 className="font-bold text-purple-400">
                3단계: 콘티 #{currentSceneNumber} ➔ 10초×6클립
              </h2>
              <p className="text-[11px] text-slate-400">Cloudflare 타임아웃 방지용 순차 큐(Sequential Queue)</p>
            </div>
            <button
              onClick={handleGenerateVideoQueue}
              disabled={isVideoBatchRunning || storyboards.length === 0}
              className="bg-purple-600 hover:bg-purple-500 text-xs text-white font-semibold px-3 py-1.5 rounded transition disabled:opacity-40"
            >
              {isVideoBatchRunning ? '순차 생성 진행 중...' : '1~6번 순차 생성 시작'}
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 max-h-[75vh]">
            {currentClips.length === 0 ? (
              <div className="text-center text-slate-500 text-xs py-20">
                중앙에서 콘티 선택 후 [1~6번 순차 생성 시작]을 클릭하십시오.
              </div>
            ) : (
              currentClips.map((clip) => (
                <div key={clip.clipIndex} className="bg-slate-950 border border-slate-800 rounded p-3 text-xs space-y-2">
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-purple-300">
                      클립 #{clip.clipIndex} ({(clip.clipIndex - 1) * 10}s ~ {clip.clipIndex * 10}s)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                        clip.status === 'COMPLETED'
                          ? 'bg-emerald-950 text-emerald-400 border-emerald-800'
                          : clip.status === 'GENERATING'
                          ? 'bg-amber-950 text-amber-300 border-amber-700 animate-pulse'
                          : clip.status === 'QUEUED'
                          ? 'bg-slate-800 text-slate-400 border-slate-700'
                          : 'bg-rose-950 text-rose-400 border-rose-800'
                      }`}
                    >
                      {clip.status}
                    </span>
                  </div>

                  <p className="text-slate-300 text-[11px] line-clamp-2">{clip.motionPrompt}</p>

                  {clip.status === 'COMPLETED' && clip.videoUrl && (
                    <video
                      src={clip.videoUrl}
                      controls
                      className="w-full h-28 bg-black rounded border border-slate-800 object-cover"
                    />
                  )}

                  <div className="flex justify-between items-center pt-1">
                    <button
                      onClick={() => copyToClipboard(clip.motionPrompt)}
                      className="text-[11px] bg-slate-800 hover:bg-slate-700 px-2.5 py-1 rounded text-slate-300"
                    >
                      모션 프롬프트 복사
                    </button>
                    {clip.videoUrl && (
                      <a
                        href={clip.videoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] text-purple-400 hover:underline font-medium"
                      >
                        MP4 새 창 열기 ➔
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
