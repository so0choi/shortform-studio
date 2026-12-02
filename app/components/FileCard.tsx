'use client';

import { useState } from 'react';
import { Attachment, fileUrl, fmtDuration, fmtSize } from './types';

interface Props {
  file: Attachment;
  mine?: boolean; // 내가 보낸 파일이면 true
}

// 편집 창·글 보기는 새 창이나 새 탭을 띄우지 않고 지금 화면 위에 겹쳐서 연다 (창이 여러 개 생기지 않게)
function openInside(url: string, title: string) {
  window.dispatchEvent(new CustomEvent('shorts-open-inside', { detail: { url, title } }));
}

function DownloadIcon() {
  return (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14" />
    </svg>
  );
}

// 말풍선 아래 버튼 줄: 저장 / Finder 에서 보기
function Actions({ file }: { file: Attachment }) {
  const [revealed, setRevealed] = useState(false);
  const reveal = async () => {
    await fetch('/api/reveal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: file.path }),
    }).catch(() => null);
    setRevealed(true);
    setTimeout(() => setRevealed(false), 2000);
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-2">
      <a
        href={fileUrl(file, '&download=1')}
        download={file.name}
        className="flex-1 flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-[#fee500] text-gray-900 text-xs font-semibold hover:brightness-95 active:scale-[0.98] transition"
      >
        <DownloadIcon />
        저장
      </a>
      <button
        onClick={reveal}
        className="px-3 py-1.5 rounded-lg bg-gray-100 text-gray-700 text-xs font-medium hover:bg-gray-200 active:scale-[0.98] transition"
      >
        {revealed ? '열었어요' : '폴더에서 보기'}
      </button>
      {/\.(md|txt)$/i.test(file.name) && (
        <button
          onClick={() => openInside(`/view?p=${encodeURIComponent(file.path)}`, file.name)}
          className="basis-full px-3 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:bg-gray-700 active:scale-[0.98] transition"
        >
          크게 보기
        </button>
      )}
      {file.kind === 'video' && (
        <button
          onClick={() => openInside(`/edit?p=${encodeURIComponent(file.path)}`, `자세히 수정 · ${file.name}`)}
          className="basis-full px-3 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-semibold hover:bg-gray-700 active:scale-[0.98] transition"
        >
          자세히 수정
        </button>
      )}
    </div>
  );
}

function Caption({ file }: { file: Attachment }) {
  const meta = [fmtDuration(file.duration), fmtSize(file.size), file.width && file.height ? `${file.width}×${file.height}` : '']
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="mt-2 min-w-0">
      <p className="text-xs font-medium text-gray-800 truncate" title={file.name}>
        {file.name}
      </p>
      <p className="text-[11px] text-gray-500">{meta}</p>
    </div>
  );
}

export default function FileCard({ file, mine }: Props) {
  const [failed, setFailed] = useState(false);
  const frame = `rounded-2xl shadow-sm p-2 bg-white ${mine ? 'rounded-tr-sm' : 'rounded-tl-sm'}`;

  if (file.kind === 'video') {
    const portrait = (file.height || 0) > (file.width || 0);
    return (
      <div className={`${frame} ${portrait ? 'w-52 lg:w-64' : 'w-64 lg:w-96'}`}>
        {failed ? (
          <div className="rounded-xl bg-gray-900 text-gray-200 text-xs text-center px-3 py-8 leading-relaxed">
            이 형식은 채팅창에서 바로 재생이 안 돼요.
            <br />
            저장해서 보실 수 있어요.
          </div>
        ) : (
          <video
            controls
            playsInline
            preload="none"
            poster={fileUrl(file, '&thumb=1')}
            src={fileUrl(file)}
            onError={() => setFailed(true)}
            className={`w-full rounded-xl bg-black ${portrait ? 'aspect-[9/16]' : 'aspect-video'} object-contain`}
          />
        )}
        <Caption file={file} />
        <Actions file={file} />
      </div>
    );
  }

  if (file.kind === 'audio') {
    return (
      <div className={`${frame} w-64`}>
        <audio controls preload="none" src={fileUrl(file)} className="w-full h-9" />
        <Caption file={file} />
        <Actions file={file} />
      </div>
    );
  }

  if (file.kind === 'image') {
    return (
      <div className={`${frame} w-52 lg:w-64`}>
        <a href={fileUrl(file)} target="_blank" rel="noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={fileUrl(file)} alt={file.name} className="w-full rounded-xl object-cover max-h-72 lg:max-h-[28rem]" />
        </a>
        <Caption file={file} />
        <Actions file={file} />
      </div>
    );
  }

  return (
    <div className={`${frame} w-64`}>
      <div className="flex items-center gap-2 px-1 pt-1">
        <div className="w-10 h-10 rounded-xl bg-gray-100 flex items-center justify-center flex-shrink-0">
          <svg className="w-6 h-6 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium text-gray-800 truncate" title={file.name}>
            {file.name}
          </p>
          <p className="text-[11px] text-gray-500">{fmtSize(file.size)}</p>
        </div>
      </div>
      <Actions file={file} />
    </div>
  );
}
