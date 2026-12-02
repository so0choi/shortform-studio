'use client';

import { useRef, useState } from 'react';
import FileCard from './FileCard';
import { Attachment } from './types';

// 이미지·영상이 여러 개일 때 옆으로 넘겨 보는 슬라이드 (카톡 묶음 사진처럼)
export default function MediaSlider({ files, mine }: { files: Attachment[]; mine?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);

  const go = (next: number) => {
    const el = track.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(files.length - 1, next));
    const child = el.children[clamped] as HTMLElement | undefined;
    if (child) el.scrollTo({ left: child.offsetLeft - el.offsetLeft, behavior: 'smooth' });
    setIndex(clamped);
  };

  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    let best = 0;
    let bestDistance = Infinity;
    Array.from(el.children).forEach((child, i) => {
      const distance = Math.abs((child as HTMLElement).offsetLeft - el.offsetLeft - el.scrollLeft);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = i;
      }
    });
    setIndex(best);
  };

  const arrow = 'w-7 h-7 rounded-full bg-white shadow text-gray-700 text-sm flex items-center justify-center disabled:opacity-30 hover:bg-gray-50';

  return (
    <div className="max-w-full">
      <div
        ref={track}
        onScroll={onScroll}
        className="flex gap-2 overflow-x-auto snap-x snap-mandatory pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {files.map((file, i) => (
          <div key={`${file.path}-${i}`} className="snap-start flex-shrink-0">
            <FileCard file={file} mine={mine} />
          </div>
        ))}
      </div>
      <div className={`flex items-center gap-2 mt-1 ${mine ? 'justify-end' : ''}`}>
        <button type="button" aria-label="이전" className={arrow} disabled={index === 0} onClick={() => go(index - 1)}>
          ‹
        </button>
        <span className="text-xs text-gray-600 tabular-nums">
          {index + 1} / {files.length}
        </span>
        <button type="button" aria-label="다음" className={arrow} disabled={index === files.length - 1} onClick={() => go(index + 1)}>
          ›
        </button>
        <span className="text-xs text-gray-500">옆으로 넘겨 보세요</span>
      </div>
    </div>
  );
}
