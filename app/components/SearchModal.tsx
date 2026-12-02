'use client';

import { useState, useEffect, useRef } from 'react';
import { Message } from './types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  messages: Message[];
  onJumpToMessage: (messageId: string) => void;
  onOpenChat: (chatId: string) => void; // 지난 대화를 다시 연다
}

interface PastChat {
  id: string;
  title: string;
  savedAt: string;
  count: number;
  videos: number;
}
interface PastHit {
  id: string;
  title: string;
  savedAt: string;
  role: string;
  snippet: string;
  timestamp: string;
}

// 검색창: 지금 대화 + 지난 대화(보관함)를 함께 찾는다. 검색어가 없으면 지난 대화 목록을 보여 준다.
export default function SearchModal({ isOpen, onClose, messages, onJumpToMessage, onOpenChat }: Props) {
  const [query, setQuery] = useState('');
  const [chats, setChats] = useState<PastChat[]>([]);
  const [hits, setHits] = useState<PastHit[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    inputRef.current?.focus();
    fetch('/api/history')
      .then((r) => r.json())
      .then((d) => setChats(Array.isArray(d.chats) ? d.chats : []))
      .catch(() => setChats([]));
  }, [isOpen]);

  // Esc 로 닫기
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const keyword = query.trim().toLowerCase();

  // 지난 대화 검색 (입력을 멈추면 0.25초 뒤에 찾는다)
  useEffect(() => {
    if (!isOpen || !keyword) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(`/api/history?q=${encodeURIComponent(keyword)}`)
        .then((r) => r.json())
        .then((d) => {
          if (!cancelled) setHits(Array.isArray(d.hits) ? d.hits : []);
        })
        .catch(() => {
          if (!cancelled) setHits([]);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, keyword]);

  const results = keyword
    ? messages.filter((msg) => msg.content.toLowerCase().includes(keyword) || (msg.files || []).some((f) => f.name.toLowerCase().includes(keyword)))
    : [];
  const pastHits = keyword ? hits : [];

  if (!isOpen) return null;

  const highlightText = (text: string, highlight: string) => {
    if (!highlight.trim()) return text;
    const escaped = highlight.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
    return parts.map((part, i) =>
      part.toLowerCase() === highlight.trim().toLowerCase() ? (
        <mark key={i} className="bg-yellow-200 rounded px-0.5">
          {part}
        </mark>
      ) : (
        part
      )
    );
  };

  const formatDate = (iso: string) => new Date(iso).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  const snippetOf = (text: string) => {
    const at = text.toLowerCase().indexOf(keyword);
    return text.slice(Math.max(0, at - 30), at + 90);
  };

  const removeChat = async (id: string) => {
    if (!window.confirm('이 대화 기록을 지울까요? (만든 영상 파일은 지워지지 않아요)')) return;
    await fetch(`/api/history?id=${id}`, { method: 'DELETE' }).catch(() => null);
    setChats((prev) => prev.filter((c) => c.id !== id));
  };

  const heading = 'px-4 py-2 text-xs font-semibold text-gray-500 bg-gray-50 border-b border-gray-100';

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-40" onClick={onClose} />

      <div className="fixed inset-x-0 top-0 z-50 bg-white shadow-xl max-h-[80vh] overflow-hidden flex flex-col">
        <div className="p-4 border-b border-gray-200 bg-[#b2c7d9]">
          <div className="flex items-center gap-3">
            <button onClick={onClose} aria-label="닫기" className="p-1 hover:bg-black/10 rounded-full transition-colors">
              <svg className="w-6 h-6 text-gray-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <div className="flex-1 relative">
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="지금 대화와 지난 대화에서 찾기"
                className="w-full px-4 py-2 bg-white rounded-full text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400"
              />
              {query && (
                <button onClick={() => setQuery('')} aria-label="지우기" className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          </div>
          {query && (
            <p className="mt-2 text-sm text-gray-600 ml-10">
              지금 대화 {results.length}개 · 지난 대화 {pastHits.length}개 찾았어요
            </p>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {/* 검색어가 없을 때: 지난 대화 목록 */}
          {!query && (
            <>
              <p className={heading}>지난 대화 {chats.length}개 · &ldquo;새 채팅&rdquo;을 누를 때마다 여기에 쌓여요</p>
              {chats.length === 0 && <p className="p-8 text-center text-sm text-gray-500">아직 보관된 대화가 없어요. 새 채팅을 시작하면 지금 대화가 여기에 저장돼요.</p>}
              {chats.map((chat) => (
                <div key={chat.id} className="flex items-center border-b border-gray-100 hover:bg-gray-50">
                  <button
                    onClick={() => {
                      onOpenChat(chat.id);
                      onClose();
                    }}
                    className="flex-1 min-w-0 p-4 text-left"
                  >
                    <p className="text-sm font-medium text-gray-800 truncate">{chat.title}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                      {formatDate(chat.savedAt)} · 말풍선 {chat.count}개{chat.videos ? ` · 영상 ${chat.videos}개` : ''}
                    </p>
                  </button>
                  <button onClick={() => removeChat(chat.id)} className="px-3 py-2 mr-2 text-xs text-gray-400 hover:text-red-500">
                    지우기
                  </button>
                </div>
              ))}
            </>
          )}

          {query && results.length === 0 && pastHits.length === 0 && (
            <div className="p-8 text-center text-gray-500">
              <p>&ldquo;{query}&rdquo; 검색 결과가 없어요</p>
            </div>
          )}

          {results.length > 0 && <p className={heading}>지금 대화</p>}
          {results.map((msg) => (
            <button
              key={msg.id}
              onClick={() => {
                onJumpToMessage(msg.id);
                onClose();
              }}
              className="w-full p-4 border-b border-gray-100 hover:bg-gray-50 transition-colors text-left"
            >
              <div className="flex items-start gap-3">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold ${msg.role === 'user' ? 'bg-[#fee500] text-gray-800' : 'bg-gray-200 text-gray-600'}`}>
                  {msg.role === 'user' ? '나' : '홍'}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-gray-700 line-clamp-2">{highlightText(snippetOf(msg.content || (msg.files || []).map((f) => f.name).join(' ')), query)}</p>
                  <p className="text-xs text-gray-400 mt-1">{formatDate(msg.timestamp)}</p>
                </div>
              </div>
            </button>
          ))}

          {pastHits.length > 0 && <p className={heading}>지난 대화 (누르면 그 대화를 다시 열어요)</p>}
          {pastHits.map((hit, i) => (
            <button
              key={`${hit.id}-${i}`}
              onClick={() => {
                onOpenChat(hit.id);
                onClose();
              }}
              className="w-full p-4 border-b border-gray-100 hover:bg-gray-50 transition-colors text-left"
            >
              <p className="text-xs font-semibold text-gray-500 truncate">{hit.title}</p>
              <p className="text-sm text-gray-700 line-clamp-2 mt-0.5">{highlightText(hit.snippet, query)}</p>
              <p className="text-xs text-gray-400 mt-1">
                {hit.role === 'user' ? '나' : '홍아린'} · {formatDate(hit.timestamp || hit.savedAt)}
              </p>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
