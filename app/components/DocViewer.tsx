'use client';

import { useEffect, useState } from 'react';
import { parseMarkdown } from './MessageBubble';

// 기획안·대본 같은 글 파일(.md, .txt)을 넓은 화면에서 읽기 좋게 보여 주는 새 창
export default function DocViewer() {
  const [text, setText] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [filePath, setFilePath] = useState('');

  useEffect(() => {
    const load = async () => {
      const p = new URLSearchParams(window.location.search).get('p') || '';
      await Promise.resolve();
      setFilePath(p);
      setName(decodeURIComponent(p.split('/').pop() || '문서'));
      if (!p) return setError('어떤 파일인지 알 수 없어요.');
      try {
        const r = await fetch(`/api/file?p=${encodeURIComponent(p)}`);
        if (!r.ok) throw new Error('파일을 찾지 못했어요');
        setText(await r.text());
      } catch (e) {
        setError(e instanceof Error ? e.message : '파일을 열지 못했어요');
      }
    };
    load();
  }, []);

  const copy = async () => {
    if (!text) return;
    await navigator.clipboard.writeText(text).catch(() => null);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="min-h-screen bg-[#f4f6f8]">
      <header className="sticky top-0 z-10 bg-white border-b border-gray-200 px-6 py-3 flex items-center gap-3">
        <h1 className="flex-1 min-w-0 text-base font-semibold text-gray-900 truncate">{name}</h1>
        <button onClick={copy} className="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 text-sm font-medium hover:bg-gray-200">
          {copied ? '복사했어요' : '전체 복사'}
        </button>
        <a href={`/api/file?p=${encodeURIComponent(filePath)}&download=1`} download={name} className="px-3 py-1.5 rounded-lg bg-[#fee500] text-gray-900 text-sm font-semibold hover:brightness-95">
          저장
        </a>
        <button onClick={() => window.print()} className="px-3 py-1.5 rounded-lg bg-gray-900 text-white text-sm font-medium hover:bg-gray-700">
          인쇄 · PDF
        </button>
      </header>
      <main className="max-w-4xl mx-auto px-6 py-8">
        {error && <p className="text-center text-gray-500 py-20">{error}</p>}
        {!error && text === null && <p className="text-center text-gray-400 py-20">불러오는 중…</p>}
        {text !== null && (
          <article
            className="bg-white rounded-2xl shadow-sm px-8 py-8 text-[16px] leading-8 text-gray-800 break-words
              [&_table]:!text-[15px] [&_table]:my-4 [&_th]:!px-3 [&_th]:!py-2 [&_td]:!px-3 [&_td]:!py-2 [&_td]:align-top
              [&_pre]:!text-[14px] [&_pre]:leading-7 [&_strong]:text-gray-900"
          >
            {parseMarkdown(text)}
          </article>
        )}
      </main>
    </div>
  );
}
