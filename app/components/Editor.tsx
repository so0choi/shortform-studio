'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

// 세부 수정 창: 영상 하나의 자막(글자·시간), 제목·고지 문구, 글꼴, 디자인을 직접 고쳐서 다시 만든다.

interface Sub {
  id: string;
  start: number;
  end: number;
  text: string;
  strong?: boolean; // 강조 줄
}

// 캡컷식 효과 (영상에 입힐 때와 같은 이름)
interface Fx {
  motion?: string;
  transition?: string;
  subAnim?: string;
  clean?: boolean;
}
interface Option {
  key: string;
  label: string;
}

interface FontOption extends Option {
  name: string;
  file: string;
}

// 자막 디자인 한 벌 (영상에 입힐 때와 같은 값). 색은 ASS 표기(&HAABBGGRR)
interface DesignOption extends Option {
  text: string;
  edge: string;
  box: boolean;
  outline: number;
  shadow: number;
  size: number;
  y: number;
  font: string;
  hint: string;
  accent: string; // 강조색
  strongFont: string; // 강조 줄 글꼴
  strongText: string; // 강조 줄 글자색 (비면 강조색)
  strongEdge: string; // 강조 줄 테두리색 (비면 보통 줄과 같음)
  strongScale: number;
}

interface State {
  name: string;
  path: string;
  hasMeta: boolean;
  duration: number;
  cuts: Array<{ start: number; end: number }>;
  silences: Array<{ start: number; end: number }>;
  subY: number | null;
  subScale: number | null;
  subColor: string | null;
  accentColor: string | null;
  edgeColor: string | null;
  fx: Fx;
  transitions: Array<{ key: string; label: string }>;
  subAnims: Array<{ key: string; label: string }>;
  narrated: boolean;
  subs: Array<{ start: number; end: number; text: string; strong?: boolean }>;
  title: string;
  notice: string;
  font: string;
  design: string;
  fonts: FontOption[];
  designs: DesignOption[];
  base: string;
  burned: boolean;
  width: number;
  height: number;
  titleFont: string;
  extraFonts: Array<{ name: string; file: string }>;
}

// ASS 색(&HAABBGGRR) → CSS 색
const cssColor = (ass: string) => {
  const hex = ass.replace(/[^0-9a-fA-F]/g, '').padStart(8, '0').slice(-6);
  return `#${hex.slice(4, 6)}${hex.slice(2, 4)}${hex.slice(0, 2)}`;
};

const fileUrl = (p: string, extra = '') => `/api/file?p=${encodeURIComponent(p)}${extra}`;
const newId = () => Math.random().toString(36).slice(2, 10);
const clock = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

// 디자인마다 고르는 버튼에 보여 줄 색 (자막 예시와 같은 색)
const SWATCH: Record<string, string> = {
  clean: 'bg-gray-600 text-white [text-shadow:0_0_2px_#000]',
  chunky: 'bg-gray-700 text-white [text-shadow:0_0_2px_#000] ring-1 ring-[#39FF14]',
  tall: 'bg-gray-800 text-white ring-1 ring-[#FFE500]',
  mix: 'bg-gray-700 text-white [text-shadow:0_0_2px_#000] ring-1 ring-[#FF2D2D]',
  serif: 'bg-stone-500 text-white font-serif ring-1 ring-[#FF8A1E]',
  bold: 'bg-gray-600 text-white font-black [text-shadow:0_0_3px_#000]',
  info: 'bg-gray-600 text-white [text-shadow:0_0_2px_#000]',
  mint: 'bg-[#00FFE4] text-black',
  white: 'bg-gray-700 text-white [text-shadow:0_0_2px_#000]',
  yellow: 'bg-gray-700 text-[#FFE500] [text-shadow:0_0_2px_#000]',
  black: 'bg-black text-white',
  paper: 'bg-white text-black border border-gray-300',
  sun: 'bg-[#FFE500] text-black',
  pink: 'bg-[#FF4D8A] text-white',
};

export default function Editor() {
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState('');
  const [subs, setSubs] = useState<Sub[]>([]);
  const [title, setTitle] = useState('');
  const [notice, setNotice] = useState('');
  const [font, setFont] = useState('');
  const [design, setDesign] = useState('');
  // 자막 위치(세로, 1920 기준)와 크기 배율. null 이면 디자인 기본값을 따른다
  const [subY, setSubY] = useState<number | null>(null);
  const [subScale, setSubScale] = useState<number | null>(null);
  // 사용자가 고른 글자색·강조색 (#RRGGBB). null 이면 디자인 색
  const [subColor, setSubColor] = useState<string | null>(null);
  const [accentColor, setAccentColor] = useState<string | null>(null);
  const [edgeColor, setEdgeColor] = useState<string | null>(null);
  const [fx, setFx] = useState<Fx>({});
  // 자를 무음 구간 (시작 시각으로 구분)
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState<{ text: string; percent: number | null } | null>(null);
  const [message, setMessage] = useState('');
  const [dirty, setDirty] = useState(false);
  // 되돌리기: 컷을 바꾸거나 다시 만들 때마다 바로 전 파일을 기억해 둔다
  const [history, setHistory] = useState<string[]>([]);
  // 컷 바꾸기 창: 몇 번째 컷을 바꾸는 중인지, 어떤 방법을 골랐는지
  const [swap, setSwap] = useState<{ index: number; mode: 'menu' | 'library' | 'ai' } | null>(null);
  const [library, setLibrary] = useState<Array<{ name: string; path: string; kind: string }>>([]);
  const [aiText, setAiText] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(320);

  // 미리보기 화면의 폭을 재서, 영상(1080 기준)의 글자 크기를 같은 비율로 줄여 보여 준다
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setStageWidth(el.clientWidth || 320));
    observer.observe(el);
    return () => observer.disconnect();
  }, [state?.path]);

  // 재생 중에는 화면이 바뀔 때마다 지금 시각을 읽어 자막을 정확히 맞춘다
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const el = video.current;
      if (el && !el.paused) setNow(el.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  const load = useCallback(async (path: string) => {
    const response = await fetch(`/api/edit?p=${encodeURIComponent(path)}`).catch(() => null);
    if (!response?.ok) {
      setError('영상을 찾지 못했어요. 채팅창에서 영상 말풍선의 "자세히 수정" 버튼으로 다시 열어 주세요.');
      return;
    }
    const data: State = await response.json();
    setState(data);
    setSubs(data.subs.map((s) => ({ ...s, id: newId() })));
    setTitle(data.title);
    setNotice(data.notice);
    setFont(data.font);
    setDesign(data.design);
    setSubY(data.subY);
    setSubScale(data.subScale);
    setSubColor(data.subColor);
    setAccentColor(data.accentColor);
    setEdgeColor(data.edgeColor);
    setFx(data.fx || {});
    setPicked(new Set(data.silences.filter((r) => r.end - r.start >= 0.5).map((r) => r.start)));
    setDirty(false);
  }, []);

  useEffect(() => {
    const path = new URLSearchParams(window.location.search).get('p') || '';
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!path) setError('수정할 영상이 지정되지 않았어요. 채팅창에서 영상 말풍선의 "자세히 수정" 버튼으로 열어 주세요.');
    else load(path);
  }, [load]);

  const change = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setDirty(true);
    setMessage('');
  };

  const updateSub = (id: string, patch: Partial<Sub>) => {
    setSubs((list) => list.map((s) => (s.id === id ? { ...s, ...patch } : s)));
    setDirty(true);
    setMessage('');
  };

  const removeSub = (id: string) => {
    setSubs((list) => list.filter((s) => s.id !== id));
    setDirty(true);
  };

  const addSub = () => {
    const start = Number(now.toFixed(1));
    const end = Number(Math.min(state?.duration || start + 2, start + 2).toFixed(1));
    setSubs((list) => [...list, { id: newId(), start, end, text: '' }].sort((a, b) => a.start - b.start));
    setDirty(true);
  };

  const seek = (t: number) => {
    if (video.current) {
      video.current.currentTime = t + 0.01;
      video.current.play().catch(() => null);
    }
  };

  const run = async (payload: Record<string, unknown>, doneText: string) => {
    if (!state || busy) return;
    setBusy({ text: '시작하는 중이에요', percent: null });
    setMessage('');
    const response = await fetch('/api/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: state.path, ...payload }),
    }).catch(() => null);
    const started = response?.ok ? await response.json() : null;
    if (!started?.jobId) {
      setBusy(null);
      setMessage('다시 만들기를 시작하지 못했어요. 앱이 켜져 있는지 확인해 주세요.');
      return;
    }
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const job = await fetch(`/api/job?id=${started.jobId}`).then((r) => r.json()).catch(() => null);
      if (!job || job.missing) {
        setBusy(null);
        setMessage('작업 상태를 확인하지 못했어요. 채팅창의 완성본 폴더를 확인해 주세요.');
        return;
      }
      if (job.done) {
        setBusy(null);
        const made = (job.reply?.files || [])[0];
        if (made?.path) {
          setHistory((list) => [...list, state.path].slice(-20));
          setMessage(`${doneText} 새 파일: ${made.name} (채팅창에도 올려 뒀어요)`);
          // 채팅창에도 새 영상을 올려 준다
          (window.opener || (window.parent !== window ? window.parent : null))?.postMessage({ type: 'shorts-edit-done', file: made }, window.location.origin);
          await load(made.path);
          window.history.replaceState(null, '', `/edit?p=${encodeURIComponent(made.path)}`);
        } else {
          setMessage(String(job.reply?.content || '다시 만들지 못했어요.').replace(/[`*]/g, ''));
        }
        return;
      }
      setBusy({ text: job.text, percent: job.percent });
    }
  };

  const apply = () => run({ subs: subs.map(({ start, end, text, strong }) => ({ start, end, text, strong })), title, notice, font, design, subY, subScale, subColor, accentColor, edgeColor, fx: { motion: fx.motion || 'none', transition: fx.transition || 'none', subAnim: fx.subAnim || 'none', clean: Boolean(fx.clean) } }, '저장용 영상으로 만들었어요!');
  // 자막 한 줄을 둘로 나눈다 (가운데에서 가장 가까운 띄어쓰기 기준, 시간은 글자 수 비율)
  const splitSub = (id: string) => {
    setSubs((list) =>
      list.flatMap((s) => {
        if (s.id !== id) return [s];
        const text = s.text.trim();
        const spaces = [...text.matchAll(/ /g)].map((m) => m.index ?? 0);
        const at = spaces.length ? spaces.reduce((best, i) => (Math.abs(i - text.length / 2) < Math.abs(best - text.length / 2) ? i : best)) : Math.ceil(text.length / 2);
        const a = text.slice(0, at).trim();
        const b = text.slice(at).trim();
        if (!a || !b) return [s];
        const mid = Number((s.start + ((s.end - s.start) * a.length) / (a.length + b.length)).toFixed(2));
        return [
          { ...s, end: mid, text: a },
          { ...s, id: newId(), start: mid, text: b },
        ];
      })
    );
    setDirty(true);
  };
  // 윗줄과 합친다
  const joinSub = (id: string) => {
    setSubs((list) => {
      const i = list.findIndex((s) => s.id === id);
      if (i < 1) return list;
      const merged = { ...list[i - 1], end: list[i].end, text: `${list[i - 1].text} ${list[i].text}`.trim(), strong: list[i - 1].strong || list[i].strong };
      return [...list.slice(0, i - 1), merged, ...list.slice(i + 1)];
    });
    setDirty(true);
  };
  const cutPicked = () => {
    if (!state) return;
    const ranges = state.silences.filter((r) => picked.has(r.start));
    if (ranges.length === 0) return;
    run({ action: 'ranges', ranges, ...current() }, `말 없는 구간 ${ranges.length}곳을 잘랐어요!`);
  };

  // 지금까지 고친 자막·문구도 함께 보낸다 (컷을 바꿔도 고친 글자가 사라지지 않게)
  const current = () => ({ subs: subs.map(({ start, end, text, strong }) => ({ start, end, text, strong })), title, notice, font, design, subY, subScale, subColor, accentColor, edgeColor, fx: { motion: fx.motion || 'none', transition: fx.transition || 'none', subAnim: fx.subAnim || 'none', clean: Boolean(fx.clean) } });
  const cutRun = (payload: Record<string, unknown>, doneText: string) => {
    setSwap(null);
    run({ action: 'cut', ...current(), ...payload }, doneText);
  };
  const undo = async () => {
    const prev = history[history.length - 1];
    if (!prev || busy) return;
    setHistory((list) => list.slice(0, -1));
    await load(prev);
    window.history.replaceState(null, '', `/edit?p=${encodeURIComponent(prev)}`);
    setMessage('바로 전 상태로 되돌렸어요.');
  };
  // 이번 대화에서 만들거나 올린 사진·영상 (채팅과 같은 브라우저 저장소에서 읽는다)
  const openLibrary = (index: number) => {
    try {
      const saved = JSON.parse(localStorage.getItem('shorts-chat-v2') || '[]') as Array<{ files?: Array<{ name: string; path: string; kind: string }> }>;
      const seen = new Set<string>();
      const list: Array<{ name: string; path: string; kind: string }> = [];
      for (const m of saved.slice().reverse()) {
        for (const f of m.files || []) {
          if ((f.kind !== 'image' && f.kind !== 'video') || seen.has(f.path) || f.path === state?.path) continue;
          seen.add(f.path);
          list.push(f);
        }
      }
      setLibrary(list);
    } catch {
      setLibrary([]);
    }
    setSwap({ index, mode: 'library' });
  };
  const uploadAndSwap = async (file: File, index: number) => {
    setSwap(null);
    setBusy({ text: '파일을 올리는 중이에요', percent: null });
    const response = await fetch(`/api/upload?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file }).catch(() => null);
    const data = response?.ok ? await response.json() : null;
    setBusy(null);
    if (!data?.file?.path) {
      setMessage('파일을 올리지 못했어요. 다시 시도해 주세요.');
      return;
    }
    cutRun({ op: 'replace', index, media: data.file.path }, `${index + 1}번째 컷을 바꿨어요!`);
  };
  // AI 로 다시 만들기는 채팅에서 홍아린이 한다: 요청을 채팅으로 보내고 편집 창은 닫는다
  const askAi = (index: number) => {
    if (!state) return;
    const c = state.cuts[index];
    const text = `[컷 다시 만들기] "${state.name}" 영상의 ${index + 1}번째 컷(${clock(c.start)}~${clock(c.end)}, ${(c.end - c.start).toFixed(1)}초)만 다시 만들어 주세요.\n요청: ${aiText.trim() || '더 자연스럽게'}\n만든 뒤 이 영상의 그 컷만 새 것으로 바꿔 주세요.\n(파일: ${state.path})`;
    (window.opener || (window.parent !== window ? window.parent : null))?.postMessage({ type: 'shorts-edit-ask', text }, window.location.origin);
    setSwap(null);
    setAiText('');
    setMessage('채팅으로 요청을 보냈어요. 채팅 화면에서 홍아린이 새 컷을 만들어 바꿔 드려요.');
  };

  if (error) {
    return <div className="min-h-screen bg-gray-100 flex items-center justify-center p-8 text-sm text-gray-700 text-center">{error}</div>;
  }
  if (!state) return <div className="min-h-screen bg-gray-100" />;

  const input = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#fee500]';
  const active = subs.find((s) => now >= s.start && now < s.end)?.id;

  // ── 바로 보이는 미리보기: 바탕 영상 위에 자막·제목·문구를 화면에서 직접 그린다 ──
  const k = stageWidth / 1080; // 영상 1080 폭 기준 → 미리보기 폭
  const em = 0.82; // 자막 크기 값 → 실제 글자 높이 비율
  const d = state.designs.find((x) => x.key === design) || state.designs[0];
  const pickedFont = state.fonts.find((f) => f.key === font) || state.fonts[0];
  const subFont = d?.font && font === state.fonts[0]?.key ? d.font : pickedFont?.name || 'sans-serif';
  const currentSub = subs.find((s) => now >= s.start && now < s.end && s.text.trim());
  const faces = [
    ...state.fonts.map((f) => ({ name: f.name, file: f.file })),
    ...state.extraFonts,
    { name: 'Pretendard ExtraBold', file: state.titleFont },
  ].filter((f, i, arr) => arr.findIndex((x) => x.name === f.name) === i);
const accent = accentColor || cssColor(d?.accent || '&H0000E5FF'); // 강조색 (영상에 입힐 때와 같은 색)
  const strongColor = accentColor || (d?.strongText ? cssColor(d.strongText) : accent);
  const PALETTE = ['#FFFFFF', '#FFE500', '#39FF14', '#00FFE4', '#FF8A1E', '#FF2D2D', '#FF4D8A', '#7C5CFF', '#1A1A1B'];
  const posY = Math.min(1800, Math.max(160, subY ?? d?.y ?? 1070));
  const scale = Math.min(1.6, Math.max(0.6, subScale ?? 1));
  const outlined = (px: number, color: string): React.CSSProperties => ({ WebkitTextStroke: `${Math.max(1, px * 2 * k)}px ${color}`, paintOrder: 'stroke fill' });

  return (
    <div className="min-h-screen bg-gray-100 text-gray-900">
      <header className="sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-base font-semibold">세부 수정</h1>
          <p className="text-xs text-gray-500 truncate">{state.name}</p>
        </div>
        {busy ? (
          <div className="text-xs text-gray-600 text-right">
            <p>{busy.text}</p>
            <div className="mt-1 h-1.5 w-40 rounded-full bg-gray-200 overflow-hidden">
              <div className="h-full bg-[#fee500] transition-all" style={{ width: `${busy.percent ?? 5}%` }} />
            </div>
          </div>
        ) : (
          <>
            {history.length > 0 && (
              <button type="button" onClick={undo} title="바로 전 상태로 돌아가요" className="px-3 py-2 rounded-lg bg-gray-100 text-sm font-medium hover:bg-gray-200">
                ↩ 되돌리기
              </button>
            )}
            <a
              href={fileUrl(state.path, '&download=1')}
              download={state.name}
              title="마지막으로 만든 파일을 내려받아요"
              className="px-3 py-2 rounded-lg bg-gray-100 text-sm font-medium hover:bg-gray-200"
            >
              파일 받기
            </a>
            <button
              type="button"
              onClick={apply}
              disabled={!dirty}
              className="px-4 py-2 rounded-lg bg-[#fee500] text-sm font-semibold disabled:opacity-40 hover:brightness-95"
            >
              저장용으로 만들기
            </button>
          </>
        )}
      </header>

      {/* 컷 바꾸기 창 */}
      <input
        ref={picker}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          const index = Number(e.target.dataset.index || -1);
          e.target.value = '';
          if (file && index >= 0) uploadAndSwap(file, index);
        }}
      />
      {swap && (
        <div className="fixed inset-0 z-30 bg-black/40 flex items-center justify-center p-4" onClick={() => setSwap(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 pt-4 pb-3 border-b border-gray-100 flex items-center">
              <h3 className="text-sm font-semibold flex-1">
                컷 {swap.index + 1} 바꾸기 <span className="font-normal text-gray-500">· {(state.cuts[swap.index].end - state.cuts[swap.index].start).toFixed(1)}초</span>
              </h3>
              <button type="button" onClick={() => setSwap(null)} className="text-xs text-gray-500 hover:text-gray-800">닫기</button>
            </div>
            {swap.mode === 'menu' && (
              <div className="p-4 space-y-2">
                {[
                  { key: 'file', icon: '📁', label: '내 파일로 바꾸기', hint: '가지고 있는 사진이나 영상을 올려요', go: () => { if (picker.current) { picker.current.dataset.index = String(swap.index); picker.current.click(); } } },
                  { key: 'lib', icon: '🖼️', label: '만든 것 중에서 고르기', hint: '이번 대화에서 만들거나 올린 사진·영상', go: () => openLibrary(swap.index) },
                  { key: 'ai', icon: '✨', label: 'AI로 다시 만들기', hint: '한마디 적으면 이 컷만 새로 만들어요 (크레딧 사용)', go: () => setSwap({ index: swap.index, mode: 'ai' }) },
                ].map((o) => (
                  <button key={o.key} type="button" onClick={o.go} className="w-full flex items-center gap-3 rounded-xl border border-gray-200 px-4 py-3 text-left hover:bg-gray-50">
                    <span className="text-xl">{o.icon}</span>
                    <span>
                      <span className="block text-sm font-semibold text-gray-900">{o.label}</span>
                      <span className="block text-xs text-gray-500">{o.hint}</span>
                    </span>
                  </button>
                ))}
                <p className="text-[11px] text-gray-500 pt-1">바꿔도 이 컷의 길이와 소리는 그대로예요. 길이가 다른 영상은 속도를 조금 맞춰서 넣어요.</p>
              </div>
            )}
            {swap.mode === 'library' && (
              <div className="p-4 overflow-y-auto">
                {library.length === 0 ? (
                  <p className="text-sm text-gray-500 text-center py-8">이번 대화에서 만든 사진·영상이 아직 없어요.</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2">
                    {library.map((f) => (
                      <button key={f.path} type="button" title={f.name} onClick={() => cutRun({ op: 'replace', index: swap.index, media: f.path }, `${swap.index + 1}번째 컷을 바꿨어요!`)} className="rounded-lg overflow-hidden border border-gray-200 hover:border-gray-900 text-left">
                        <div className="relative aspect-[9/16] bg-black">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={f.kind === 'video' ? fileUrl(f.path, '&thumb=1') : fileUrl(f.path)} alt="" loading="lazy" className="w-full h-full object-contain" />
                          {f.kind === 'video' && <span className="absolute left-1 bottom-1 px-1 rounded bg-black/70 text-white text-[10px]">▶ 영상</span>}
                        </div>
                        <p className="px-1.5 py-1 text-[10px] text-gray-600 truncate">{f.name}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {swap.mode === 'ai' && (
              <div className="p-4 space-y-3">
                <label className="block text-xs text-gray-600">
                  어떻게 바꿀까요?
                  <textarea value={aiText} onChange={(e) => setAiText(e.target.value)} rows={3} autoFocus placeholder="예: 표정을 더 밝게, 제품을 얼굴 가까이 들고 있게" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#fee500]" />
                </label>
                <p className="text-[11px] text-gray-500">채팅으로 돌아가서 홍아린이 이 컷만 새로 만들어 바꿔 드려요. 이미지 1장은 약 1크레딧, 영상으로 만들면 초당 약 3크레딧이 들어요.</p>
                <button type="button" onClick={() => askAi(swap.index)} className="w-full rounded-lg bg-[#fee500] px-4 py-2.5 text-sm font-semibold hover:brightness-95">
                  채팅에서 다시 만들기
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {message && <p className="mx-4 mt-3 rounded-lg bg-white border border-gray-200 px-3 py-2 text-sm">{message}</p>}

      <div className="p-4 grid gap-4 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)] items-start">
        <div className="md:sticky md:top-20">
          <style>{'@keyframes subpop{from{transform:scale(.72)}to{transform:scale(1)}}.sub-pop{display:inline-block;animation:subpop .13s ease-out}'}</style>
          <style>{faces.map((f) => `@font-face{font-family:"${f.name}";src:url("${fileUrl(f.file)}");font-display:swap}`).join('')}</style>
          <div ref={stage} className="relative w-full overflow-hidden rounded-xl bg-black" style={{ aspectRatio: `${state.width} / ${state.height}` }}>
            <video
              key={state.base}
              ref={video}
              controls
              playsInline
              src={fileUrl(state.base)}
              poster={fileUrl(state.base, '&thumb=1')}
              onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
              onSeeked={(e) => setNow(e.currentTarget.currentTime)}
              className="absolute inset-0 h-full w-full object-contain"
            />
            {/* 자막·제목·문구 미리보기 (영상을 다시 만들지 않아도 바로 보임) */}
            <div className="pointer-events-none absolute inset-0">
              {title.trim() && (
                <div className="absolute left-0 right-0 flex justify-center" style={{ top: `${(205 / 1920) * 100}%` }}>
                  <span style={{ fontFamily: '"Pretendard ExtraBold"', fontSize: 92 * em * k, lineHeight: 1.25, color: '#fff', background: '#1B1A1A', padding: `${14 * k}px ${22 * k}px`, textAlign: 'center', maxWidth: '88%' }}>{title}</span>
                </div>
              )}
              {currentSub && d && (
                <div className="absolute left-0 right-0 flex justify-center" style={{ top: `${(posY / 1920) * 100}%`, transform: 'translateY(-50%)' }}>
                  <span
                    key={`${currentSub.id}-${currentSub.strong ? 's' : 'n'}`}
                    className={currentSub.strong ? 'sub-pop' : undefined}
                    style={{
                      fontFamily: currentSub.strong ? `"${d.strongFont}"` : `"${subFont}"`,
                      fontSize: d.size * em * k * scale * (currentSub.strong ? (currentSub.text.replace(/\*/g, '').length > 8 ? 1 + (d.strongScale - 1) * 0.45 : d.strongScale) : 1),
                      lineHeight: 1.2,
                      color: currentSub.strong ? strongColor : subColor || cssColor(d.text),
                      textAlign: 'center',
                      whiteSpace: 'pre-wrap',
                      maxWidth: '92%',
                      ...(d.box
                        ? { background: edgeColor || cssColor(d.edge), padding: `${d.outline * 2 * k}px ${d.outline * 3.2 * k}px` }
                        : { ...outlined(d.outline, edgeColor || cssColor(currentSub.strong && d.strongEdge ? d.strongEdge : d.edge)), textShadow: d.shadow ? `${d.shadow * k}px ${d.shadow * k}px ${2 * k}px rgba(0,0,0,.55)` : undefined }),
                    }}
                  >
                    {currentSub.text.split(/(\*[^*\n]+\*)/).map((part, n) =>
                      /^\*[^*]+\*$/.test(part) ? (
                        <span key={n} style={{ color: currentSub.strong ? '#fff' : accent }}>
                          {part.slice(1, -1)}
                        </span>
                      ) : (
                        part.replace(/\*/g, '')
                      )
                    )}
                  </span>
                </div>
              )}
              {notice.trim() && (
                <div className="absolute left-0 right-0 flex justify-center" style={{ bottom: `${(150 / 1920) * 100}%` }}>
                  <span style={{ fontFamily: '"Pretendard ExtraBold"', fontSize: 40 * em * k, color: '#fff', textAlign: 'center', maxWidth: '90%', ...outlined(4, '#000') }}>{notice}</span>
                </div>
              )}
            </div>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            지금 {clock(now)} / {clock(state.duration)} · <b className="text-gray-700">고치는 대로 위 화면에 바로 보여요.</b> 파일로 받으려면 &quot;저장용으로 만들기&quot;를 눌러 주세요.
            {state.burned && ' (이 영상은 자막이 이미 들어간 파일이라, 새로 고친 자막이 기존 자막 위에 겹쳐 보일 수 있어요.)'}
          </p>
        </div>

        <div className="space-y-4 min-w-0">
          {/* 컷 목록: 컷마다 보기 · 바꾸기 · 순서 · 빼기 */}
          {state.cuts.length > 0 && (
            <section className="bg-white rounded-xl p-4">
              <h2 className="text-sm font-semibold">컷 {state.cuts.length}개</h2>
              <p className="text-xs text-gray-500 mt-0.5 mb-3">그림을 누르면 그 장면으로 가요. 마음에 안 드는 컷만 골라 바꿀 수 있어요.</p>
              <ul className="space-y-2">
                {state.cuts.map((c, i) => {
                  const on = now >= c.start && now < c.end;
                  const words = subs.filter((s) => (s.start + s.end) / 2 >= c.start && (s.start + s.end) / 2 < c.end).map((s) => s.text).join(' ');
                  const small = 'px-2.5 py-1.5 rounded-md text-xs font-medium disabled:opacity-30';
                  return (
                    <li key={`${c.start}-${i}`} className={`flex items-center gap-3 rounded-lg p-2 ${on ? 'bg-yellow-50 ring-1 ring-[#fee500]' : 'bg-gray-50'}`}>
                      <button type="button" onClick={() => seek(c.start)} title="이 컷 보기" className="flex-shrink-0 w-12 rounded-md overflow-hidden bg-black" style={{ aspectRatio: `${state.width} / ${state.height}` }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={fileUrl(state.base, `&thumb=1&t=${((c.start + c.end) / 2).toFixed(2)}`)} alt="" loading="lazy" className="w-full h-full object-cover" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-gray-800">
                          컷 {i + 1} <span className="font-normal text-gray-500 tabular-nums">· {clock(c.start)}~{clock(c.end)} ({(c.end - c.start).toFixed(1)}초)</span>
                        </p>
                        <p className="text-xs text-gray-600 truncate">{words || '(자막 없음)'}</p>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button type="button" disabled={Boolean(busy)} onClick={() => setSwap({ index: i, mode: 'menu' })} className={`${small} bg-gray-900 text-white hover:bg-gray-700`}>
                          바꾸기
                        </button>
                        <button type="button" disabled={Boolean(busy) || i === 0} onClick={() => cutRun({ op: 'move', index: i, to: i - 1 }, '컷 순서를 바꿨어요!')} aria-label="앞으로 옮기기" title="앞으로 옮기기" className={`${small} bg-white border border-gray-300 hover:bg-gray-100`}>
                          ↑
                        </button>
                        <button type="button" disabled={Boolean(busy) || i === state.cuts.length - 1} onClick={() => cutRun({ op: 'move', index: i, to: i + 1 }, '컷 순서를 바꿨어요!')} aria-label="뒤로 옮기기" title="뒤로 옮기기" className={`${small} bg-white border border-gray-300 hover:bg-gray-100`}>
                          ↓
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(busy) || state.cuts.length < 2}
                          onClick={() => window.confirm(`컷 ${i + 1}을 뺄까요? 그 구간의 소리와 자막도 함께 빠져요. (되돌리기로 돌아올 수 있어요)`) && cutRun({ op: 'remove', index: i }, `컷 ${i + 1}을 뺐어요!`)}
                          className={`${small} text-gray-500 hover:bg-gray-200`}
                        >
                          빼기
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {state.narrated && <p className="mt-2 text-[11px] text-gray-500">나레이션이 깔린 영상이라, 순서를 옮기면 그림만 옮기고 목소리는 그대로 둬요.</p>}
            </section>
          )}

          <section className="bg-white rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold">제목 · 고지 문구</h2>
            <label className="block text-xs text-gray-600">
              화면 위 제목 (비우면 없음)
              <input className={`${input} mt-1`} value={title} onChange={(e) => change(setTitle)(e.target.value)} placeholder="예: 하루 97원 비타민C" />
            </label>
            <label className="block text-xs text-gray-600">
              화면 아래 작은 문구 (비우면 없음)
              <input className={`${input} mt-1`} value={notice} onChange={(e) => change(setNotice)(e.target.value)} placeholder="예: 광고 포함" />
            </label>
          </section>

          <section className="bg-white rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold">자막 모양</h2>
            <div>
              <p className="text-xs text-gray-600 mb-1.5">디자인</p>
              <div className="flex flex-wrap gap-2">
                {state.designs.map((d) => (
                  <button
                    key={d.key}
                    type="button"
                    onClick={() => change(setDesign)(d.key)}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold ${SWATCH[d.key] || 'bg-gray-200'} ${design === d.key ? 'ring-2 ring-offset-2 ring-gray-900' : ''}`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
            <label className="block text-xs text-gray-600">
              글꼴
              <select className={`${input} mt-1`} value={font} onChange={(e) => change(setFont)(e.target.value)}>
                {state.fonts.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-[11px] text-gray-500">{d?.hint}</p>
            {(
              [
                { label: '글자색', value: subColor, set: setSubColor, base: cssColor(d?.text || '&H00FFFFFF') },
                { label: '강조색', value: accentColor, set: setAccentColor, base: cssColor(d?.accent || '&H0000E5FF') },
                { label: d?.box ? '상자색' : '테두리', value: edgeColor, set: setEdgeColor, base: cssColor(d?.edge || '&H00000000') },
              ] as const
            ).map((row) => (
              <div key={row.label} className="flex items-center gap-2 flex-wrap">
                <p className="text-xs text-gray-600 w-12">{row.label}</p>
                <button type="button" onClick={() => change(row.set)(null)} title="디자인에 정해진 색" className={`px-2 py-1 rounded-md text-[11px] font-medium ${row.value === null ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
                  디자인 색
                </button>
                {PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => change(row.set)(c)}
                    aria-label={`${row.label} ${c}`}
                    className={`w-6 h-6 rounded-full border ${row.value?.toUpperCase() === c ? 'ring-2 ring-offset-2 ring-gray-900 border-transparent' : 'border-gray-300'}`}
                    style={{ background: c }}
                  />
                ))}
                <label className="flex items-center gap-1 text-[11px] text-gray-500 cursor-pointer">
                  <input type="color" value={row.value || row.base} onChange={(e) => change(row.set)(e.target.value)} className="w-6 h-6 rounded border border-gray-300 p-0 bg-transparent cursor-pointer" aria-label={`${row.label} 직접 고르기`} />
                  직접
                </label>
              </div>
            ))}
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs text-gray-600">자막 위치 (위 ↔ 아래)</p>
                <div className="flex gap-1">
                  {[
                    { label: '위', y: 430 },
                    { label: '가운데', y: 960 },
                    { label: '아래', y: 1430 },
                  ].map((o) => (
                    <button key={o.label} type="button" onClick={() => change(setSubY)(o.y)} className={`px-2 py-1 rounded-md text-[11px] font-medium ${Math.abs(posY - o.y) < 6 ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
                      {o.label}
                    </button>
                  ))}
                  <button type="button" onClick={() => change(setSubY)(null)} className={`px-2 py-1 rounded-md text-[11px] font-medium ${subY === null ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
                    디자인 기본
                  </button>
                </div>
              </div>
              <input type="range" min={200} max={1750} step={10} value={posY} onChange={(e) => change(setSubY)(Number(e.target.value))} aria-label="자막 위치" className="w-full accent-gray-900" />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-xs text-gray-600">글자 크기 {Math.round(scale * 100)}%</p>
                <button type="button" onClick={() => change(setSubScale)(null)} className="px-2 py-1 rounded-md text-[11px] font-medium bg-gray-100 text-gray-700 hover:bg-gray-200">
                  기본 크기
                </button>
              </div>
              <input type="range" min={60} max={160} step={5} value={Math.round(scale * 100)} onChange={(e) => change(setSubScale)(Number(e.target.value) / 100)} aria-label="글자 크기" className="w-full accent-gray-900" />
            </div>
          </section>

          {/* 캡컷식 효과: 색감 · 화면 움직임 · 컷 전환 · 자막 등장 · 소리 정리 */}
          <section className="bg-white rounded-xl p-4 space-y-3">
            <div>
              <h2 className="text-sm font-semibold">효과</h2>
              <p className="text-xs text-gray-500 mt-0.5">고른 뒤 &quot;저장용으로 만들기&quot;를 누르면 입혀져요. 영상 길이는 바뀌지 않아요.</p>
            </div>
            {(
              [
                { label: '화면 움직임', key: 'motion', options: [{ key: '', label: '없음' }, { key: 'push', label: '천천히 다가가기' }, { key: 'punch', label: '컷마다 툭 당기기' }] },
                { label: '화면 전환', key: 'transition', options: [{ key: '', label: '없음' }, ...state.transitions] },
                { label: '자막 효과', key: 'subAnim', options: [{ key: '', label: '없음' }, ...state.subAnims] },
              ] as const
            ).map((row) => (
              <div key={row.key} className="flex items-center gap-2 flex-wrap">
                <p className="text-xs text-gray-600 w-20">{row.label}</p>
                {row.options.map((o) => {
                  const on = (fx[row.key] || '') === o.key;
                  return (
                    <button
                      key={o.key || 'none'}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setFx((v) => ({ ...v, [row.key]: o.key || undefined }));
                        setDirty(true);
                        setMessage('');
                      }}
                      className={`px-2.5 py-1.5 rounded-md text-xs font-medium ${on ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                    >
                      {o.label}
                    </button>
                  );
                })}
              </div>
            ))}
            <label className="flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(fx.clean)}
                onChange={(e) => {
                  setFx((v) => ({ ...v, clean: e.target.checked }));
                  setDirty(true);
                }}
                className="w-4 h-4 accent-gray-900"
              />
              잡음 줄이고 소리 크기 고르게
            </label>
          </section>

          {/* 말 없는 구간: 어디가 비었는지 보여 주고 골라서 자른다 */}
          <section className="bg-white rounded-xl p-4">
            <h2 className="text-sm font-semibold">말 없는 구간 {state.silences.length}곳</h2>
            {state.silences.length === 0 ? (
              <p className="text-xs text-gray-500 mt-1">0.35초 넘게 조용한 구간이 없어요. (배경음악이 깔려 있으면 찾지 못해요)</p>
            ) : (
              <>
                <p className="text-xs text-gray-500 mt-0.5 mb-3">시간을 누르면 그 자리로 가요. 자를 곳만 골라서 한 번에 자를 수 있어요.</p>
                <div className="flex flex-wrap gap-1.5">
                  {state.silences.map((r) => {
                    const on = picked.has(r.start);
                    return (
                      <span key={r.start} className={`inline-flex items-center rounded-full border text-xs overflow-hidden ${on ? 'border-sky-500 bg-sky-50 text-sky-800' : 'border-gray-300 bg-white text-gray-500'}`}>
                        <button type="button" onClick={() => seek(Math.max(0, r.start - 0.6))} title="이 구간 듣기" className="pl-2.5 pr-1.5 py-1 tabular-nums hover:underline">
                          {clock(r.start)}
                        </button>
                        <button
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setPicked((set) => {
                              const next = new Set(set);
                              if (next.has(r.start)) next.delete(r.start);
                              else next.add(r.start);
                              return next;
                            })
                          }
                          className="pl-1.5 pr-2.5 py-1 font-semibold border-l border-current/20"
                        >
                          {(r.end - r.start).toFixed(1)}초 {on ? '✓' : ''}
                        </button>
                      </span>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 mt-3">
                  <button type="button" onClick={cutPicked} disabled={Boolean(busy) || picked.size === 0} className="px-3 py-2 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:bg-gray-700 disabled:opacity-40">
                    ✂️ 고른 {picked.size}곳 자르기 (약 {state.silences.filter((r) => picked.has(r.start)).reduce((n, r) => n + Math.max(0, r.end - r.start - 0.16), 0).toFixed(1)}초 줄어요)
                  </button>
                  <button type="button" onClick={() => setPicked(new Set(state.silences.map((r) => r.start)))} className="px-2.5 py-2 rounded-lg bg-gray-100 text-xs font-medium hover:bg-gray-200">
                    전부 고르기
                  </button>
                  <button type="button" onClick={() => setPicked(new Set())} className="px-2.5 py-2 rounded-lg bg-gray-100 text-xs font-medium hover:bg-gray-200">
                    고르기 풀기
                  </button>
                </div>
              </>
            )}
          </section>

          <section className="bg-white rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold">자막 {subs.length}줄</h2>
              <button type="button" onClick={addSub} className="px-3 py-1.5 rounded-lg bg-gray-100 text-xs font-medium hover:bg-gray-200">
                ＋ 지금 위치({clock(now)})에 줄 추가
              </button>
            </div>
            <p className="mb-3 text-xs text-gray-500">
              <b className="text-gray-700">강조</b>를 누르면 그 줄이 크고 굵게 나와요. 낱말 하나만 색을 바꾸려면 <b className="text-gray-700">*24,900원*</b> 처럼 별표로 감싸세요.
            </p>
            {!state.hasMeta && (
              <p className="mb-3 text-xs text-gray-500">이 영상은 앱에서 자막을 넣은 영상이 아니라서 기존 자막은 고칠 수 없어요. 새 자막·제목·문구를 얹을 수는 있어요.</p>
            )}
            <ul className="space-y-2">
              {subs.map((s) => (
                <li key={s.id} className={`flex flex-wrap items-center gap-2 rounded-lg p-2 ${active === s.id ? 'bg-yellow-50 ring-1 ring-[#fee500]' : 'bg-gray-50'}`}>
                  <button type="button" onClick={() => seek(s.start)} className="text-xs text-gray-600 underline tabular-nums w-10 text-left" title="이 줄로 이동">
                    {clock(s.start)}
                  </button>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    aria-label="시작(초)"
                    value={s.start}
                    onChange={(e) => updateSub(s.id, { start: Number(e.target.value) })}
                    className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-xs tabular-nums"
                  />
                  <span className="text-xs text-gray-400">~</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    aria-label="끝(초)"
                    value={s.end}
                    onChange={(e) => updateSub(s.id, { end: Number(e.target.value) })}
                    className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-xs tabular-nums"
                  />
                  <input
                    aria-label="자막 글자"
                    value={s.text}
                    onChange={(e) => updateSub(s.id, { text: e.target.value })}
                    className="flex-1 min-w-[10rem] rounded-md border border-gray-300 px-2 py-1.5 text-sm"
                    placeholder="자막 글자"
                  />
                  <button
                    type="button"
                    onClick={() => updateSub(s.id, { strong: !s.strong })}
                    aria-pressed={Boolean(s.strong)}
                    title="이 줄을 크고 굵게, 강조색으로 보여 줘요"
                    className={`px-2 py-1.5 rounded-md text-xs font-bold ${s.strong ? 'bg-[#fee500] text-gray-900' : 'bg-white border border-gray-300 text-gray-500 hover:bg-gray-100'}`}
                  >
                    강조
                  </button>
                  <button type="button" onClick={() => splitSub(s.id)} title="이 줄을 둘로 나눠요" className="px-2 py-1.5 rounded-md text-xs text-gray-600 bg-white border border-gray-300 hover:bg-gray-100">
                    나누기
                  </button>
                  <button type="button" onClick={() => joinSub(s.id)} disabled={subs[0]?.id === s.id} title="윗줄과 합쳐요" className="px-2 py-1.5 rounded-md text-xs text-gray-600 bg-white border border-gray-300 hover:bg-gray-100 disabled:opacity-30">
                    ↑합치기
                  </button>
                  <button type="button" onClick={() => removeSub(s.id)} aria-label="이 줄 지우기" className="px-2 py-1.5 rounded-md text-xs text-gray-500 hover:bg-gray-200">
                    지우기
                  </button>
                </li>
              ))}
            </ul>
            {subs.length === 0 && <p className="text-xs text-gray-500">자막이 없어요. 위의 &quot;줄 추가&quot;로 넣을 수 있어요.</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
