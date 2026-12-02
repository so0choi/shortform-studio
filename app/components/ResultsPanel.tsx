'use client';

import { useMemo, useState } from 'react';
import { Attachment, Message, fileUrl, fmtDuration } from './types';

// 넓은 화면(PC)에서 채팅 오른쪽에 붙는 칸: 이번 대화에서 만든 영상·이미지·문서를 한눈에 모아 보여 준다.
// 누르면 그 결과물이 나온 말풍선으로 이동한다.
type Tab = 'all' | 'video' | 'image' | 'etc';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'all', label: '전체' },
  { id: 'video', label: '영상' },
  { id: 'image', label: '이미지' },
  { id: 'etc', label: '소리·문서' },
];

export default function ResultsPanel({ messages, onJump }: { messages: Message[]; onJump: (messageId: string) => void }) {
  const [tab, setTab] = useState<Tab>('all');
  const items = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ file: Attachment; messageId: string }> = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message.role !== 'assistant') continue;
      for (const file of message.files || []) {
        if (seen.has(file.path)) continue;
        seen.add(file.path);
        list.push({ file, messageId: message.id });
      }
    }
    return list;
  }, [messages]);
  const shown = items.filter(({ file }) => (tab === 'all' ? true : tab === 'etc' ? file.kind === 'audio' || file.kind === 'file' : file.kind === tab));

  return (
    <aside className="hidden lg:flex flex-col w-72 xl:w-80 flex-shrink-0 bg-white border-l border-gray-200">
      <div className="px-4 pt-4 pb-2 border-b border-gray-100">
        <h2 className="text-sm font-semibold text-gray-800">
          이번 대화에서 만든 것 <span className="text-gray-400 font-normal">{items.length}</span>
        </h2>
        <div className="flex gap-1 mt-2">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-2.5 py-1 rounded-full text-xs font-medium transition ${tab === t.id ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3">
        {shown.length === 0 ? (
          <p className="text-xs text-gray-400 text-center leading-relaxed mt-10 px-4">
            아직 없어요.
            <br />
            만든 이미지와 영상이 여기에 차례로 모여요.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {shown.map(({ file, messageId }) => {
              const visual = file.kind === 'image' || file.kind === 'video';
              return (
                <button
                  key={file.path}
                  onClick={() => onJump(messageId)}
                  title={`${file.name} — 누르면 대화에서 그 자리로 가요`}
                  className={`group text-left rounded-xl overflow-hidden bg-gray-50 border border-gray-200 hover:border-gray-400 transition ${visual ? '' : 'col-span-2'}`}
                >
                  {visual ? (
                    <div className="relative aspect-[9/16] bg-black">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={file.kind === 'video' ? fileUrl(file, '&thumb=1') : fileUrl(file)} alt="" loading="lazy" className="w-full h-full object-contain" />
                      {file.kind === 'video' && (
                        <span className="absolute left-1.5 bottom-1.5 px-1.5 py-0.5 rounded bg-black/70 text-white text-[10px] font-medium">▶ {fmtDuration(file.duration)}</span>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 px-3 pt-2.5">
                      <span className="text-base">{file.kind === 'audio' ? '🎧' : '📄'}</span>
                      <span className="text-[11px] text-gray-500">{file.kind === 'audio' ? `소리 ${fmtDuration(file.duration)}` : '문서'}</span>
                    </div>
                  )}
                  <p className="px-2 py-1.5 text-[11px] text-gray-700 truncate">{file.name}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
}
