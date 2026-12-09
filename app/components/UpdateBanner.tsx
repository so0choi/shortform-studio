'use client';

// 새 버전이 나오면 화면 오른쪽 위에 알려 주고, [지금 업데이트] 를 누르면 프로그램이 잠깐 꺼졌다가
// 새 버전으로 다시 켜진다(실행기가 한다). 수강생은 까만 창(터미널)을 만질 필요가 없다.
// 켤 때 자동으로 새 버전이 된 경우(실행 파일·맥 앱 모두 켤 때 받아 둔 새 버전으로 바꾼다)에도
// "새 버전으로 바뀌었어요" 를 한 번 알려 준다 — 버튼을 기다리던 사람이 헷갈리지 않게.
import { useCallback, useEffect, useRef, useState } from 'react';
import { autoUpdatedNotice } from '@/lib/updateNotice';

interface Info {
  current: string;
  latest?: string;
  notes?: string;
  available: boolean;
  canRestart: boolean;
  blocked?: string;
  failed?: string;
  lastResult?: { version: string; ok: boolean; reason: string; retry: boolean; at: string };
  desktop?: boolean;
}
type Phase = 'idle' | 'confirm' | 'sending' | 'updating';

const SEEN_KEY = 'shorts-update-seen'; // "바뀌었어요" 를 이미 보여 준 버전 (껐다 켜도 남게 localStorage)
const seen = {
  get: () => { try { return localStorage.getItem(SEEN_KEY) || ''; } catch { return ''; } },
  set: (v: string) => { try { localStorage.setItem(SEEN_KEY, v); } catch {} },
};
const UPDATING_KEY = 'shorts-updating'; // 업데이트를 시작한 화면이 새로고침 뒤 결과를 보여 주려고 남겨 둔다
const LATER_KEY = 'shorts-update-later';
const RECHECK_MS = 30 * 60 * 1000;
const SLOW_MS = 20 * 60 * 1000;

const store = {
  get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch {} },
  del: (k: string) => { try { sessionStorage.removeItem(k); } catch {} },
};

async function getInfo(fresh = false): Promise<Info | null> {
  try {
    const res = await fetch(`/api/update${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as Info) : null;
  } catch { return null; }
}

export default function UpdateBanner() {
  const [info, setInfo] = useState<Info | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState('');
  // 서버에서 그릴 때는 sessionStorage 가 없어 빈 값. 정보가 오기 전에는 아무것도 안 그리므로 어긋나지 않는다.
  const [later, setLater] = useState(() => store.get(LATER_KEY) || '');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [slow, setSlow] = useState(false);
  const polling = useRef(false);
  // 설정 화면은 다른 화면 안에 끼워(iframe) 보여 준다. 그 안에서는 그리지 않는다(바깥 화면에 이미 있음).
  const [embedded, setEmbedded] = useState(false);

  const load = useCallback(async (fresh = false) => {
    const next = await getInfo(fresh);
    if (next) setInfo(next);
    return next;
  }, []);

  // 처음 열 때: 업데이트 직후라면 결과를 알려 주고, 아니면 새 버전이 있는지 본다
  const init = useCallback(async () => {
    const from = store.get(UPDATING_KEY);
    const next = await load(Boolean(from));
    if (!next) return;
    if (!from) {
      // 켤 때 자동으로 새 버전이 됐으면(최근 24시간 안의 성공 기록이 지금 버전) 한 번만 알려 준다
      const text = autoUpdatedNotice(next, seen.get());
      if (text) {
        seen.set(next.current);
        setResult({ ok: true, text });
      }
      return;
    }
    store.del(UPDATING_KEY);
    if (next.current !== from) {
      seen.set(next.current);
      setResult({ ok: true, text: `새 버전(${next.current})으로 바꿨어요!` });
    }
    else setResult({ ok: false, text: `업데이트를 마치지 못해서 지금 버전(${next.current})으로 켰어요.${next.lastResult?.reason ? ` (${next.lastResult.reason})` : ''}` });
  }, [load]);
  useEffect(() => {
    if (window.self !== window.top) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEmbedded(true);
      return;
    }
    init();
    const t = setInterval(() => load(false), RECHECK_MS);
    return () => clearInterval(t);
  }, [init, load]);

  // 업데이트 중: 서버가 꺼졌다가 다시 켜지면 새로고침한다
  const waitForRestart = useCallback(async () => {
    if (polling.current) return;
    polling.current = true;
    const started = Date.now();
    let sawDown = false;
    for (;;) {
      await new Promise((r) => setTimeout(r, 3000));
      if (Date.now() - started > SLOW_MS) setSlow(true);
      try {
        const res = await fetch('/api/update', { cache: 'no-store' });
        if (res.ok && sawDown) { window.location.reload(); return; }
        if (!res.ok) sawDown = true;
      } catch { sawDown = true; }
    }
  }, []);

  const start = async () => {
    if (!info) return;
    setPhase('sending');
    setMessage('');
    try {
      const res = await fetch('/api/update', { method: 'POST' });
      const body = (await res.json()) as { ok: boolean; message?: string };
      if (!body.ok) { setPhase('idle'); setMessage(body.message || '지금은 업데이트할 수 없어요.'); return; }
      store.set(UPDATING_KEY, info.current);
      setPhase('updating');
      waitForRestart();
    } catch {
      setPhase('idle');
      setMessage('업데이트를 시작하지 못했어요. 잠시 뒤 다시 눌러 주세요.');
    }
  };

  if (embedded) return null;

  if (phase === 'updating') {
    return (
      <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 px-4">
        <div className="w-full max-w-sm rounded-2xl bg-white px-6 py-6 shadow-2xl text-center">
          <div className="mx-auto mb-4 h-10 w-10 rounded-full border-4 border-gray-200 border-t-[#fee500] animate-spin" />
          <p className="font-bold text-gray-900">새 버전으로 바꾸고 있어요</p>
          <p className="mt-2 text-sm text-gray-600 leading-relaxed">
            {info?.desktop ? '보통 1~2분 걸려요.' : '보통 2~5분, 길면 10분쯤 걸려요.'} 끝나면 이 화면이 저절로 새로고침돼요.
            <br />
            {info?.desktop ? '이 창은 닫지 말고 그대로 두세요.' : '이 화면과 까만 창(터미널)은 닫지 말고 그대로 두세요.'}
          </p>
          {slow && (
            <p className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 leading-relaxed">
              평소보다 오래 걸리고 있어요. Claude 앱에 &ldquo;숏폼 스튜디오가 다시 안 켜져요&rdquo;라고 물어보세요.
            </p>
          )}
        </div>
      </div>
    );
  }

  const card = 'fixed z-[100] right-4 bottom-24 w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-white border border-gray-200 shadow-xl px-5 py-4 text-sm text-gray-800';

  if (result) {
    return (
      <div className={card} role="status">
        <p className={`font-semibold ${result.ok ? 'text-green-800' : 'text-amber-900'}`}>{result.ok ? '✅ ' : '⚠️ '}{result.text}</p>
        <button onClick={() => setResult(null)} className="mt-3 px-4 py-2 rounded-lg bg-gray-100 text-xs font-semibold hover:bg-gray-200">닫기</button>
      </div>
    );
  }

  if (!info?.latest || info.latest === info.current) return null;
  const hide = () => { store.set(LATER_KEY, info.latest || ''); setLater(info.latest || ''); setPhase('idle'); };
  if (later === info.latest) return null;

  // 자동으로 받을 수 없는 경우: 안내만
  if (info.blocked || info.failed) {
    return (
      <div className={card} role="status">
        <p className="font-semibold">🎁 새 버전({info.latest})이 나왔어요</p>
        <p className="mt-1 text-xs text-gray-600 leading-relaxed">
          {info.blocked || `이 컴퓨터에서는 자동으로 받지 못했어요. 강사에게 알려 주세요. (${info.failed})`}
        </p>
        <button onClick={hide} className="mt-3 px-4 py-2 rounded-lg bg-gray-100 text-xs font-semibold hover:bg-gray-200">닫기</button>
      </div>
    );
  }
  if (!info.available) return null;

  return (
    <div className={card} role="status">
      <p className="font-semibold">🎁 새 버전({info.latest})이 나왔어요</p>
      {info.notes && <p className="mt-1 text-xs text-gray-600 leading-relaxed">{info.notes}</p>}
      {info.lastResult && !info.lastResult.ok && info.lastResult.version === info.latest && (
        <p className="mt-2 text-xs text-amber-800 leading-relaxed">지난번에는 받지 못했어요({info.lastResult.reason}). 다시 눌러 보세요.</p>
      )}
      {!info.canRestart ? (
        <>
          <p className="mt-2 text-xs text-gray-600 leading-relaxed">프로그램을 껐다가 다시 켜면 새 버전을 받아요.</p>
          <button onClick={hide} className="mt-3 px-4 py-2 rounded-lg bg-gray-100 text-xs font-semibold hover:bg-gray-200">닫기</button>
        </>
      ) : phase === 'confirm' || phase === 'sending' ? (
        <>
          <p className="mt-2 text-xs text-gray-700 leading-relaxed bg-yellow-50 border border-yellow-200 rounded-lg px-3 py-2">
            업데이트하는 동안({info.desktop ? '1~2분' : '2~5분'}) 프로그램이 잠깐 꺼졌다 켜져요. 만들고 있는 영상이 있으면 끝난 뒤에 눌러 주세요. 만든 영상과 대화는 그대로 남아요.
          </p>
          <div className="mt-3 flex gap-2">
            <button onClick={start} disabled={phase === 'sending'} className="px-4 py-2 rounded-lg bg-[#fee500] text-gray-900 text-sm font-bold hover:brightness-95 disabled:opacity-50">
              {phase === 'sending' ? '시작하는 중…' : '업데이트 시작'}
            </button>
            <button onClick={() => setPhase('idle')} disabled={phase === 'sending'} className="px-4 py-2 rounded-lg bg-gray-100 text-sm font-semibold hover:bg-gray-200 disabled:opacity-50">취소</button>
          </div>
        </>
      ) : (
        <div className="mt-3 flex gap-2">
          <button onClick={() => setPhase('confirm')} className="px-4 py-2 rounded-lg bg-[#fee500] text-gray-900 text-sm font-bold hover:brightness-95">지금 업데이트</button>
          <button onClick={hide} className="px-4 py-2 rounded-lg bg-gray-100 text-sm font-semibold hover:bg-gray-200">나중에</button>
        </div>
      )}
      {message && <p className="mt-2 text-xs text-red-600 leading-relaxed">{message}</p>}
    </div>
  );
}
