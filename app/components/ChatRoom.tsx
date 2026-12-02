'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import MessageBubble from './MessageBubble';
import ChatInput from './ChatInput';
import ChipButtons from './ChipButtons';
import StageBar, { STAGES } from './StageBar';
import ResultsPanel from './ResultsPanel';
import SideMenu from './SideMenu';
import SearchModal from './SearchModal';
import { Attachment, Busy, Message } from './types';

export type { Message } from './types';

const STORE_KEY = 'shorts-chat-v2';
const PENDING_KEY = 'shorts-pending-job';
const CHAT_ID_KEY = 'shorts-chat-id'; // 지난 대화를 다시 열었을 때 그 대화의 보관 번호

const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

function welcome(): Message {
  return {
    id: newId(),
    role: 'assistant',
    content:
      '안녕하세요! 숏폼 전문가 홍아린이에요 🐹\n\n영상을 **채팅창에 끌어다 놓거나 ＋ 버튼**으로 보내 주시면 편집해서 다시 보내 드려요. 완성본은 말풍선의 **저장** 버튼으로 받으실 수 있어요.\n\n• **편집** — 무음 컷, 자막, 세로 변환을 한 번에\n• **캡컷** — 자막을 한 줄씩 고칠 수 있는 프로젝트로\n• **기획** — 기획안, 대본, 캡션 글쓰기\n\n📎 **내 모델·내 제품으로 만들고 싶다면** 사진을 ＋ 버튼으로 올려 주세요. 인물 사진은 영상의 모델로, 제품 사진은 그 제품 그대로 나오게 써요. 제품 소개 자료(PPT·PDF)만 주셔도 돼요.\n\n편하게 말로 시켜 주세요. 무엇부터 해 볼까요?',
    chips: ['🎬 영상 만들기 시작', '⚡ 빠른 시연 (예시 자료)', '예시: 흑당 버블티 CF 단계별로 만들기', '이 영상 편집해줘', '폴더 확인해줘', '뭐 할 수 있어?'],
    timestamp: new Date().toISOString(),
  };
}

function loadMessages(): Message[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch {
    // 저장된 대화가 깨졌으면 새로 시작
  }
  return [welcome()];
}

interface UploadState {
  name: string;
  index: number;
  total: number;
  percent: number;
}

// 파일 하나를 올린다 (진행률 표시를 위해 XHR 사용)
function uploadFile(file: File, onProgress: (percent: number) => void): Promise<Attachment> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText);
        if (xhr.status === 200 && data.file) resolve(data.file);
        else reject(new Error(data.error || '업로드에 실패했어요'));
      } catch {
        reject(new Error('업로드에 실패했어요'));
      }
    };
    xhr.onerror = () => reject(new Error('서버에 연결하지 못했어요'));
    xhr.send(file);
  });
}

export default function ChatRoom() {
  const viewOnly = useRef(false);
  const [messages, setMessages] = useState<Message[]>(loadMessages);
  // 넓은 화면에서 결과물 모음을 펼쳐 둘지 (기본은 접힘: 화면이 단순하게 보이도록)
  const [showResults, setShowResults] = useState(() => {
    try {
      return localStorage.getItem('shorts-show-results') === '1';
    } catch {
      return false;
    }
  });
  const [busy, setBusy] = useState<Busy | null>(null);
  const [upload, setUpload] = useState<UploadState | null>(null);
  // 입력창에 걸어 둔 파일: 고르면 바로 보내지 않고 여기 모아 두었다가, 보내기를 누를 때 글과 함께 보낸다 (카톡처럼)
  const [attached, setAttached] = useState<Attachment[]>([]);
  const attachedRef = useRef<Attachment[]>([]);
  useEffect(() => {
    attachedRef.current = attached;
  }, [attached]);
  const [now, setNow] = useState(() => Date.now());
  const [dragging, setDragging] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const messagesRef = useRef<Message[]>(messages);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragDepth = useRef(0);
  const pollingJob = useRef<string | null>(null); // 이 창이 지금 기다리는 작업
  const chatEpoch = useRef(0); // 새 채팅을 누를 때마다 올라간다 (그 전에 보낸 요청의 답은 버린다)

  // 대화를 브라우저에 저장 (새로고침해도 남게)
  useEffect(() => {
    messagesRef.current = messages;
    try {
      if (viewOnly.current) return; // 보기 전용 주소로 연 대화는 내 대화를 덮어쓰지 않는다
      localStorage.setItem(STORE_KEY, JSON.stringify(messages.slice(-300)));
    } catch {
      // 저장 공간이 없으면 그냥 넘어간다
    }
  }, [messages]);

  // 새 말풍선이 생기면 맨 아래로. 처음 열 때는 애니메이션 없이 바로 맨 아래를 보여 준다.
  const firstScroll = useRef(true);
  useEffect(() => {
    const instant = firstScroll.current;
    firstScroll.current = false;
    messagesEndRef.current?.scrollIntoView({ behavior: instant ? 'auto' : 'smooth' });
    if (!instant) return;
    // 영상 미리보기가 뒤늦게 자리를 차지해도 맨 아래에 머물도록 한 번 더
    const timer = setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'auto' }), 400);
    return () => clearTimeout(timer);
  }, [messages, busy?.text, upload?.name]);

  // 작업 중에는 경과 시간을 1초마다 갱신
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  // 단계별 제작이 몇 단계인지 (화면 위 단계 표시줄)
  const [stage, setStage] = useState<number | null>(null);

  // 보기 전용 주소: /?view=<지난 대화 id>&upto=<앞에서 몇 개까지>&show=<그 글자가 있는 말풍선으로 이동>&stage=<단계 표시>
  // 지난 대화를 내 대화에 섞지 않고 그대로 보여 준다 (소개 자료용 화면을 만들거나 특정 대화를 다시 볼 때).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('view');
    if (!id) return;
    viewOnly.current = true;
    fetch(`/api/history?id=${encodeURIComponent(id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((saved) => {
        if (!saved?.messages?.length) return;
        const upto = Number(params.get('upto')) || saved.messages.length;
        setMessages(saved.messages.slice(0, upto));
        const show = params.get('show');
        const stageParam = Number(params.get('stage'));
        setTimeout(() => {
          if (stageParam >= 1 && stageParam <= 6) setStage(stageParam);
          if (params.get('panel') === '1') setShowResults(true);
          if (!show) return;
          const list = document.querySelectorAll('[data-message]');
          const target = Array.from(list).find((el) => (el.textContent || '').includes(show));
          const offset = Number(params.get('offset')) || 0;
          if (target) {
            target.scrollIntoView({ block: 'start' });
            const scroller = target.closest('.overflow-y-auto');
            if (scroller) scroller.scrollTop += offset - 12;
          }
        }, 1200);
      })
      .catch(() => null);
  }, []);
  const refreshStage = useCallback(async () => {
    const data = await fetch('/api/project', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
    setStage(typeof data?.stage === 'number' ? data.stage : null);
  }, []);

  // 같은 프로그램을 창 두 개로 열어 둔 경우: 다른 창에서 진행한 대화를 이 창에도 바로 보여 준다
  // (안 그러면 한쪽 창에서 만든 이미지가 다른 창에는 안 보여서 단계를 건너뛴 것처럼 보인다)
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORE_KEY) return;
      try {
        const next = event.newValue ? JSON.parse(event.newValue) : null;
        setMessages(Array.isArray(next) && next.length > 0 ? next : [welcome()]);
        fetch('/api/project')
          .then((r) => r.json())
          .then((d) => setStage(typeof d.stage === 'number' ? d.stage : null))
          .catch(() => null);
      } catch {
        // 읽지 못하면 그대로 둔다
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refreshStage();
  }, [refreshStage]);

  const append = useCallback((message: Omit<Message, 'id' | 'timestamp'>) => {
    setMessages((prev) => [...prev, { ...message, id: newId(), timestamp: new Date().toISOString() }]);
  }, []);

  // 편집 창·글 보기를 지금 화면 위에 겹쳐서 연다
  const [inside, setInside] = useState<{ url: string; title: string } | null>(null);
  useEffect(() => {
    const onOpen = (event: Event) => setInside((event as CustomEvent).detail);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setInside(null);
    };
    window.addEventListener('shorts-open-inside', onOpen);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('shorts-open-inside', onOpen);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // 처음 켰을 때 Claude·힉스필드 연결이 안 돼 있으면 설정 창을 먼저 띄운다 (수강생이 어디서 막혔는지 바로 보게)
  useEffect(() => {
    if (viewOnly.current) return;
    fetch('/api/setup', { cache: 'no-store' })
      .then((r) => r.json())
      .then((setup) => {
        if (setup && setup.ready === false) window.dispatchEvent(new CustomEvent('shorts-open-inside', { detail: { url: '/setup', title: '설정 · 연결 확인' } }));
      })
      .catch(() => null);
  }, []);

  // 편집 창에서 온 요청을 채팅으로 보내는 통로 (sendMessage 는 아래에서 만들어져서 ref 로 잇는다)
  const askRef = useRef<((text: string) => void) | null>(null);

  // 세부 수정 창에서 다시 만든 영상을 채팅에도 올려 준다
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      // 편집 창의 "AI로 다시 만들기": 편집 창을 닫고 그 요청을 채팅으로 보낸다
      if (event.data?.type === 'shorts-edit-ask' && typeof event.data.text === 'string') {
        setInside(null);
        askRef.current?.(event.data.text);
        return;
      }
      if (event.data?.type !== 'shorts-edit-done' || !event.data.file?.path) return;
      append({
        role: 'assistant',
        content: '자세히 수정에서 고친 영상이에요 ✍️',
        files: [event.data.file as Attachment],
        chips: ['캡컷으로 보내줘', '완성본 폴더 보여줘'],
      });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [append]);

  const finish = useCallback(
    (reply: { content?: string; chips?: string[]; files?: Attachment[] } | undefined, jobId?: string) => {
      // 창을 여러 개 열어 두면 같은 작업을 창마다 기다린다. 답은 먼저 받은 창 하나만 붙이고,
      // 나머지 창은 저장된 대화가 바뀐 것을 받아서 따라간다 (같은 답이 두 번 붙거나 다른 대화에 끼어들지 않게).
      if (jobId) {
        let current: string | null = null;
        try {
          current = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null')?.jobId ?? null;
        } catch {
          current = null;
        }
        if (current !== jobId) {
          setBusy(null);
          refreshStage();
          return;
        }
      }
      localStorage.removeItem(PENDING_KEY);
      setBusy(null);
      refreshStage();
      append({
        role: 'assistant',
        content: reply?.content || '답을 받지 못했어요. 다시 한번 말씀해 주시겠어요? 🙏',
        chips: reply?.chips?.length ? reply.chips : undefined,
        files: reply?.files?.length ? reply.files : undefined,
      });
    },
    [append, refreshStage]
  );

  // 오래 걸리는 작업은 1초마다 진행 상황을 물어본다
  const poll = useCallback(
    async (jobId: string, startedAt: number) => {
      if (pollingJob.current === jobId) return;
      pollingJob.current = jobId;
      localStorage.setItem(PENDING_KEY, JSON.stringify({ jobId, startedAt }));
      let failures = 0;
      try {
        for (;;) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          if (pollingJob.current !== jobId) return; // 새 채팅으로 넘어갔거나 다른 작업을 기다리게 됐다
          let data;
          try {
            data = await (await fetch(`/api/job?id=${encodeURIComponent(jobId)}`, { cache: 'no-store' })).json();
            failures = 0;
          } catch {
            if (++failures < 15) continue; // 서버가 잠깐 재시작 중일 수 있다
            finish({ content: '서버와 연결이 끊겼어요 😢 앱이 켜져 있는지 확인하고 다시 말씀해 주세요.' }, jobId);
            return;
          }
          if (data.missing) {
            finish({ content: '앗, 작업하던 중에 앱이 다시 시작돼서 작업이 끊겼어요 😢 한 번만 다시 말씀해 주시겠어요?' }, jobId);
            return;
          }
          if (data.done) {
            finish(data.reply, jobId);
            return;
          }
          setBusy({ text: data.text || '작업 중이에요', percent: data.percent ?? null, startedAt });
        }
      } finally {
        if (pollingJob.current === jobId) pollingJob.current = null;
      }
    },
    [finish]
  );

  // 다른 창에서 대화가 바뀌거나 작업이 시작되면 이 창도 똑같이 따라간다.
  // (창마다 따로 놀면, 한 창에서 돌던 작업의 답이 다른 창의 새 대화에 끼어든다)
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (viewOnly.current) return;
      if (event.key === STORE_KEY) {
        try {
          const saved = event.newValue ? JSON.parse(event.newValue) : null;
          setMessages(Array.isArray(saved) && saved.length > 0 ? saved : [welcome()]);
          if (!event.newValue) setStage(null);
        } catch {
          // 깨진 값이면 그대로 둔다
        }
      }
      if (event.key === PENDING_KEY) {
        try {
          const pending = event.newValue ? JSON.parse(event.newValue) : null;
          if (pending?.jobId) {
            const startedAt = pending.startedAt || Date.now();
            setBusy({ text: '다른 창에서 시킨 작업을 하고 있어요', percent: null, startedAt });
            poll(pending.jobId, startedAt);
          } else {
            pollingJob.current = null;
            setBusy(null);
            refreshStage();
          }
        } catch {
          // 무시
        }
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [poll, refreshStage]);

  // 새로고침 전에 돌던 작업이 있으면 이어서 기다린다
  useEffect(() => {
    try {
      const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
      if (pending?.jobId) {
        const startedAt = pending.startedAt || Date.now();
        // 화면을 다시 열었을 때 한 번만 실행되는 복구라 여기서 상태를 바꿔도 된다
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setBusy({ text: '하던 작업을 이어서 확인하고 있어요', percent: null, startedAt });
        poll(pending.jobId, startedAt);
      }
    } catch {
      localStorage.removeItem(PENDING_KEY);
    }
  }, [poll]);

  const sendMessage = useCallback(
    async (content: string, files?: Attachment[]) => {
      // 따로 파일을 주지 않았으면 입력창에 걸어 둔 파일을 같이 보낸다
      if (!files && attachedRef.current.length > 0) files = attachedRef.current;
      if (busy || (!content.trim() && !files?.length)) return;
      if (files === attachedRef.current) setAttached([]);
      const userMessage: Message = {
        id: newId(),
        role: 'user',
        content: content.trim(),
        files: files?.length ? files : undefined,
        timestamp: new Date().toISOString(),
      };
      const next = [...messagesRef.current, userMessage];
      messagesRef.current = next;
      setMessages(next);
      const startedAt = Date.now();
      const epoch = chatEpoch.current;
      setBusy({ text: '생각하고 있어요', percent: null, startedAt });

      try {
        const response = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messages: next.slice(-30).map((m) => ({ role: m.role, content: m.content, files: m.files })),
          }),
        });
        const data = await response.json();
        if (epoch !== chatEpoch.current) return; // 답을 기다리는 사이 새 채팅으로 넘어갔다
        if (data.done) finish(data.reply);
        else if (data.jobId) {
          setBusy({ text: data.text || '작업 중이에요', percent: data.percent ?? null, startedAt });
          poll(data.jobId, startedAt);
        } else finish(undefined);
      } catch (error) {
        console.error(error);
        if (epoch !== chatEpoch.current) return;
        finish({ content: '서버에 연결하지 못했어요 😢 앱이 켜져 있는지 확인하고 다시 시도해 주세요.', chips: ['다시 시도'] });
      }
    },
    [busy, finish, poll]
  );

  // 파일은 고르는 즉시 이 Mac 으로 올려 두고 입력창 위에 걸어 둔다. 보내기를 눌러야 대화로 간다.
  const handleFiles = useCallback(
    async (files: File[]) => {
      if (busy || upload || files.length === 0) return;
      const uploaded: Attachment[] = [];
      const failed: string[] = [];
      for (let i = 0; i < files.length; i++) {
        setUpload({ name: files[i].name, index: i + 1, total: files.length, percent: 0 });
        try {
          uploaded.push(await uploadFile(files[i], (percent) => setUpload({ name: files[i].name, index: i + 1, total: files.length, percent })));
        } catch (error) {
          failed.push(`${files[i].name} (${error instanceof Error ? error.message : '실패'})`);
        }
      }
      setUpload(null);
      if (failed.length > 0) {
        append({ role: 'assistant', content: `이 파일은 받지 못했어요 😢\n\n${failed.map((f) => `• ${f}`).join('\n')}\n\n다시 한번 보내 주시겠어요?` });
      }
      if (uploaded.length > 0) setAttached((now) => [...now, ...uploaded.filter((f) => !now.some((x) => x.path === f.path))].slice(0, 20));
    },
    [append, busy, upload]
  );

  // 지금 대화를 보관함(~/Movies/숏폼스튜디오/대화기록)에 넣는다. 다시 연 대화는 같은 자리에 덮어쓴다.
  const archiveChat = () => {
    if (!messages.some((m) => m.role === 'user')) return;
    const id = localStorage.getItem(CHAT_ID_KEY) || undefined;
    fetch('/api/history', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, messages }) }).catch(() => null);
  };

  // 지난 대화를 다시 연다 (지금 대화는 먼저 보관)
  const openPastChat = async (chatId: string) => {
    if (busy) return;
    archiveChat();
    const saved = await fetch(`/api/history?id=${chatId}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (!saved?.messages?.length) return;
    localStorage.setItem(CHAT_ID_KEY, chatId);
    setMessages(saved.messages);
    setStage(null);
    fetch('/api/project', { method: 'DELETE' }).catch(() => null);
  };

  useEffect(() => {
    askRef.current = (text: string) => sendMessage(text);
  }, [sendMessage]);

  const handleMenuSelect = (menuId: string) => {
    const commands: Record<string, string> = {
      make: '🎬 영상 만들기 시작',
      demo: '⚡ 빠른 시연 (예시 자료)',
      character: '🎭 캐릭터 만들기',
      voice: '🎙️ 목소리 고르기',
      edit: '이 영상 편집해줘',
      subtitle: '자막 넣어줘',
      vertical: '세로로 변환해줘',
      design: '자막 디자인 보여줘',
      merge: '클립 합쳐줘',
      capcut: '캡컷으로 보내줘',
      image: '이미지 만들고 싶어',
      plan: '기획안 작성해줘',
      caption: '캡션이랑 해시태그 써줘',
      guide: '지침 보기',
      folder_open: '폴더 확인해줘',
      outputs: '완성본 폴더 보여줘',
    };
    if (menuId === 'settings') {
      window.dispatchEvent(new CustomEvent('shorts-open-inside', { detail: { url: '/setup', title: '설정 · 연결 확인' } }));
      return;
    }
    if (menuId === 'characters') {
      // 보관함은 채팅 답이 아니라 창으로 연다 (그림을 한눈에 보고, 고르고, 지울 수 있게)
      window.dispatchEvent(new CustomEvent('shorts-open-inside', { detail: { url: '/characters', title: '내 캐릭터 보관함' } }));
      return;
    }
    if (menuId === 'new_chat') {
      // 작업 중이어도 바로 새 채팅으로 넘어간다: 하던 작업은 멈추고, 늦게 오는 답은 버린다
      const wasBusy = Boolean(busy);
      chatEpoch.current += 1;
      pollingJob.current = null;
      localStorage.removeItem(PENDING_KEY);
      setBusy(null);
      setUpload(null);
      setAttached([]);
      archiveChat();
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem(CHAT_ID_KEY);
      setMessages([welcome()]);
      setStage(null);
      fetch(`/api/project${wasBusy ? '?stop=1' : ''}`, { method: 'DELETE' }).catch(() => null);
    } else if (menuId === 'history') {
      setIsSearchOpen(true);
    } else if (commands[menuId]) {
      sendMessage(commands[menuId]);
    }
  };

  const handleJumpToMessage = (messageId: string) => {
    const element = messageRefs.current.get(messageId);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      element.classList.add('bg-yellow-100');
      setTimeout(() => element.classList.remove('bg-yellow-100'), 2000);
    }
  };

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types || []).includes('Files');
  const elapsed = busy ? Math.max(0, Math.round((now - busy.startedAt) / 1000)) : 0;
  const locked = Boolean(busy || upload);
  const madeCount = new Set(messages.filter((m) => m.role === 'assistant').flatMap((m) => (m.files || []).map((f) => f.path))).size;
  const toggleResults = () => {
    setShowResults((v) => {
      try {
        localStorage.setItem('shorts-show-results', v ? '0' : '1');
      } catch {
        // 저장이 안 돼도 화면은 그대로 동작한다
      }
      return !v;
    });
  };

  return (
    <div
      className="relative flex h-screen bg-[#b2c7d9]"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault();
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        handleFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <div className="flex-1 min-w-0 flex flex-col">
      {/* Header */}
      <header className="bg-[#b2c7d9] px-4 py-3 flex items-center border-b border-[#a0b5c7]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/hongarin.png" alt="" className="w-8 h-8 rounded-full mr-2" />
        <div>
          <h1 className="text-base font-semibold text-gray-800 leading-tight">홍아린의 숏폼 스튜디오</h1>
          <p className="text-[11px] text-gray-600 leading-tight">{busy ? '작업 중…' : upload ? '파일 받는 중…' : '대화 가능'}</p>
        </div>
        <div className="ml-auto flex items-center gap-4 text-gray-700">
          {/* 넓은 화면에서만: 만든 결과물 모음을 옆에 펼치거나 접는다 */}
          <button
            onClick={toggleResults}
            aria-pressed={showResults}
            className={`hidden lg:flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold transition ${showResults ? 'bg-gray-800 text-white' : 'bg-white/70 text-gray-700 hover:bg-white'}`}
          >
            만든 것 {madeCount > 0 ? madeCount : ''} {showResults ? '접기' : '보기'}
          </button>
          <button onClick={() => setIsSearchOpen(true)} aria-label="대화 검색" className="hover:text-gray-900 transition-colors">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </button>
          <button onClick={() => setIsMenuOpen(true)} aria-label="메뉴" className="hover:text-gray-900 transition-colors">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </button>
        </div>
      </header>
      {stage !== null && stage >= 1 && stage <= 6 && (
        <StageBar stage={stage} disabled={Boolean(busy)} onPick={(n) => sendMessage(stage && n < stage ? `${n}단계 ${STAGES[n - 1]} 다시 볼게요 (고칠 수 있게 보여줘)` : stage && n === stage ? `${n}단계 ${STAGES[n - 1]} 이어서 해줘` : `${n}단계 ${STAGES[n - 1]}(으)로 넘어가줘`)} />
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto">
       <div className="px-4 py-3 lg:px-6 lg:py-5 space-y-3 lg:space-y-4 w-full max-w-3xl mx-auto">
        {messages.map((message, index) => (
          <div
            key={message.id}
            ref={(el) => {
              if (el) messageRefs.current.set(message.id, el);
            }}
            data-message
            className="transition-colors duration-500 rounded-lg"
          >
            <MessageBubble message={message} />
            {message.role === 'assistant' && message.chips && !locked && index === messages.length - 1 && (
              <ChipButtons chips={message.chips} onChipClick={(chip) => sendMessage(chip)} />
            )}
          </div>
        ))}

        {/* 파일 올리는 중 (내 말풍선 쪽) */}
        {upload && (
          <div className="flex justify-end">
            <div className="bg-[#fee500] rounded-2xl rounded-tr-sm px-4 py-2.5 shadow-sm w-56">
              <p className="text-xs text-gray-800 truncate">
                {upload.total > 1 ? `(${upload.index}/${upload.total}) ` : ''}
                {upload.name}
              </p>
              <div className="mt-1.5 h-1.5 bg-black/10 rounded-full overflow-hidden">
                <div className="h-full bg-gray-800 rounded-full transition-all" style={{ width: `${upload.percent}%` }} />
              </div>
              <p className="text-[11px] text-gray-700 mt-1">보내는 중 {upload.percent}%</p>
            </div>
          </div>
        )}

        {/* 홍아린이 작업 중 */}
        {busy && (
          <div className="flex items-start gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/hongarin.png" alt="홍아린" className="w-10 h-10 rounded-full" />
            <div className="flex flex-col">
              <span className="text-xs text-gray-600 mb-1 ml-1">홍아린</span>
              <div className="bg-white rounded-2xl rounded-tl-sm px-4 py-3 shadow-sm min-w-[11rem] max-w-[16rem]">
                <div className="flex items-center gap-2">
                  <div className="flex gap-1">
                    <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
                    <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
                    <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
                  </div>
                  <span className="text-sm text-gray-700">{busy.text}</span>
                </div>
                {busy.percent !== null && (
                  <div className="mt-2 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                    <div className="h-full bg-[#fee500] rounded-full transition-all duration-700" style={{ width: `${busy.percent}%` }} />
                  </div>
                )}
                {(busy.percent !== null || elapsed >= 5) && (
                  <p className="text-[11px] text-gray-400 mt-1.5">
                    {busy.percent !== null ? `${busy.percent}% · ` : ''}
                    {elapsed >= 60 ? `${Math.floor(elapsed / 60)}분 ${elapsed % 60}초` : `${elapsed}초`} 지났어요
                    {elapsed >= 20 ? ' · 창을 닫아도 계속돼요' : ''}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
       </div>
      </div>

      {/* Input */}
      <div className="bg-white">
        <div className="w-full max-w-3xl mx-auto">
          <ChatInput onSendMessage={(text) => sendMessage(text)} onFiles={handleFiles} disabled={locked} attached={attached} onRemove={(path) => setAttached((now) => now.filter((f) => f.path !== path))} />
        </div>
      </div>
      </div>

      {/* 넓은 화면: 오른쪽에 만든 결과물이 모인다 */}
      {showResults && <ResultsPanel messages={messages} onJump={handleJumpToMessage} />}

      {/* 파일을 끌어왔을 때 */}
      {dragging && (
        <div className="absolute inset-0 z-30 bg-[#fee500]/90 flex flex-col items-center justify-center pointer-events-none">
          <svg className="w-14 h-14 text-gray-800 mb-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 16V5m0 0l-4 4m4-4l4 4M5 19h14" />
          </svg>
          <p className="text-lg font-semibold text-gray-900">여기에 놓으면 홍아린에게 보내요</p>
          <p className="text-sm text-gray-700 mt-1">영상 · 음성 · 사진 여러 개도 돼요</p>
        </div>
      )}

      {/* 편집 창·글 보기: 같은 화면 위에 겹쳐서 보여 주고, 닫으면 채팅으로 돌아온다 */}
      {inside && (
        <div className="fixed inset-0 z-[60] bg-black/50 flex flex-col lg:p-6" onClick={() => setInside(null)}>
          <div className="flex-1 min-h-0 flex flex-col bg-white lg:rounded-2xl overflow-hidden shadow-2xl w-full max-w-6xl mx-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 px-4 py-2.5 border-b border-gray-200 bg-gray-50">
              <button onClick={() => setInside(null)} className="px-3 py-1.5 rounded-full bg-gray-900 text-white text-xs font-semibold hover:bg-gray-700">
                ← 채팅으로 돌아가기
              </button>
              <p className="text-sm font-medium text-gray-700 truncate">{inside.title}</p>
            </div>
            <iframe src={inside.url} title={inside.title} className="flex-1 w-full border-0" />
          </div>
        </div>
      )}

      <SideMenu isOpen={isMenuOpen} onClose={() => setIsMenuOpen(false)} onMenuSelect={handleMenuSelect} />
      <SearchModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} messages={messages} onJumpToMessage={handleJumpToMessage} onOpenChat={openPastChat} />
    </div>
  );
}
