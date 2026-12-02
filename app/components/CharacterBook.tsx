'use client';

import { useCallback, useEffect, useState } from 'react';

interface Saved {
  name: string;
  file: string;
  style?: string;
  desc?: string;
  savedAt: string;
}
interface Sheet {
  name: string;
  file: string;
  madeAt: number;
}

const imageUrl = (file: string) => `/api/file?p=${encodeURIComponent(file)}`;

// 내 캐릭터 보관함 창: 저장한 캐릭터를 한눈에 보고, 골라서 영상에 쓰거나 지운다.
// 영상을 만들면서 생긴 인물 시트도 아래에 모아 보여 주고, 이름을 붙여 보관함에 넣을 수 있다.
export default function CharacterBook() {
  const [saved, setSaved] = useState<Saved[]>([]);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [big, setBig] = useState<string | null>(null);
  const [naming, setNaming] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const data = await fetch('/api/characters', { cache: 'no-store' })
      .then((r) => r.json())
      .catch(() => null);
    setSaved(Array.isArray(data?.saved) ? data.saved : []);
    setSheets(Array.isArray(data?.sheets) ? data.sheets : []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    // 창을 열 때 한 번 불러온다
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const say = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(''), 2500);
  };

  // 채팅으로 요청을 보내고 이 창을 닫는다 (채팅 화면이 받아서 처리한다)
  const pickForVideo = (name: string) => {
    window.parent?.postMessage({ type: 'shorts-edit-ask', text: `내 캐릭터 "${name}"(으)로 영상 만들어줘` }, window.location.origin);
  };

  const remove = async (name: string) => {
    if (!window.confirm(`"${name}" 캐릭터를 보관함에서 지울까요? 지우면 되돌릴 수 없어요.`)) return;
    const result = await fetch('/api/characters', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', name }) })
      .then((r) => r.json())
      .catch(() => null);
    say(result?.ok ? `"${name}" 을(를) 지웠어요` : '지우지 못했어요');
    load();
  };

  const keep = async (sheet: Sheet) => {
    const name = (naming[sheet.file] || '').trim();
    if (!name) {
      say('먼저 이름을 적어 주세요');
      return;
    }
    const result = await fetch('/api/characters', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', file: sheet.file, name }) })
      .then((r) => r.json())
      .catch(() => null);
    say(result?.ok ? `"${name}" (으)로 보관함에 넣었어요` : '넣지 못했어요');
    setNaming((now) => ({ ...now, [sheet.file]: '' }));
    load();
  };

  const savedFiles = new Set(saved.map((c) => c.file));
  const loose = sheets.filter((s) => !savedFiles.has(s.file));

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <div className="max-w-5xl mx-auto px-5 py-6">
        <h1 className="text-xl font-bold">내 캐릭터 보관함</h1>
        <p className="text-sm text-gray-500 mt-1">저장한 캐릭터는 다음 영상에서 같은 얼굴로 다시 쓸 수 있어요. 그림을 누르면 크게 보여요.</p>

        {!loaded ? (
          <p className="text-sm text-gray-500 mt-8">불러오는 중이에요…</p>
        ) : (
          <>
            <h2 className="text-sm font-semibold text-gray-700 mt-6 mb-2">저장한 캐릭터 {saved.length}</h2>
            {saved.length === 0 ? (
              <div className="rounded-2xl bg-white border border-gray-200 px-5 py-8 text-sm text-gray-500 text-center">
                아직 저장한 캐릭터가 없어요. 메뉴의 &quot;캐릭터 만들기&quot;로 만들거나, 아래 인물 시트에 이름을 붙여 넣어 보세요.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {saved.map((c) => (
                  <div key={c.name} className="rounded-2xl bg-white border border-gray-200 shadow-sm overflow-hidden flex flex-col">
                    <button onClick={() => setBig(c.file)} className="block bg-gray-100" aria-label={`${c.name} 크게 보기`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageUrl(c.file)} alt={c.name} className="w-full aspect-video object-contain" />
                    </button>
                    <div className="p-3 flex-1 flex flex-col">
                      <p className="font-semibold">
                        {c.name}
                        {c.style && <span className="ml-2 text-xs font-normal text-gray-500">{c.style}</span>}
                      </p>
                      {c.desc && <p className="text-xs text-gray-600 mt-1 leading-relaxed">{c.desc}</p>}
                      <p className="text-[11px] text-gray-400 mt-1">{new Date(c.savedAt).toLocaleDateString('ko-KR')} 저장</p>
                      <div className="flex gap-2 mt-3">
                        <button onClick={() => pickForVideo(c.name)} className="flex-1 px-3 py-2 rounded-lg bg-[#fee500] text-gray-900 text-xs font-semibold hover:brightness-95">
                          이 캐릭터로 영상 만들기
                        </button>
                        <button onClick={() => remove(c.name)} className="px-3 py-2 rounded-lg bg-gray-100 text-gray-600 text-xs hover:bg-gray-200">
                          지우기
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <h2 className="text-sm font-semibold text-gray-700 mt-8 mb-1">영상을 만들면서 생긴 인물 시트 {loose.length}</h2>
            <p className="text-xs text-gray-500 mb-2">계속 쓰고 싶은 인물은 이름을 적고 &quot;보관함에 넣기&quot;를 눌러 주세요.</p>
            {loose.length === 0 ? (
              <div className="rounded-2xl bg-white border border-gray-200 px-5 py-6 text-sm text-gray-500 text-center">아직 없어요.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {loose.map((s) => (
                  <div key={s.file} className="rounded-2xl bg-white border border-gray-200 overflow-hidden">
                    <button onClick={() => setBig(s.file)} className="block bg-gray-100 w-full" aria-label={`${s.name} 크게 보기`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imageUrl(s.file)} alt={s.name} loading="lazy" className="w-full aspect-video object-contain" />
                    </button>
                    <div className="p-3">
                      <p className="text-xs text-gray-700 truncate" title={s.name}>
                        {s.name}
                      </p>
                      <p className="text-[11px] text-gray-400">{new Date(s.madeAt).toLocaleDateString('ko-KR')}</p>
                      <div className="flex gap-2 mt-2">
                        <input
                          value={naming[s.file] || ''}
                          onChange={(e) => setNaming((now) => ({ ...now, [s.file]: e.target.value }))}
                          placeholder="이름 (예: 준호)"
                          className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-gray-100 text-xs focus:outline-none focus:ring-2 focus:ring-yellow-400"
                        />
                        <button onClick={() => keep(s)} className="px-3 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:bg-gray-700 flex-shrink-0">
                          보관함에 넣기
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {notice && <div className="fixed bottom-5 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-gray-900 text-white text-xs shadow-lg">{notice}</div>}

      {big && (
        <button onClick={() => setBig(null)} className="fixed inset-0 bg-black/80 flex items-center justify-center p-6 z-50" aria-label="닫기">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl(big)} alt="" className="max-w-full max-h-full object-contain rounded-xl" />
        </button>
      )}
    </div>
  );
}
