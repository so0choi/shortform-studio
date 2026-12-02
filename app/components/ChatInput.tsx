'use client';

import { useState, useRef, useEffect } from 'react';
import { Attachment, fileUrl } from './types';

interface Props {
  onSendMessage: (content: string) => void;
  onFiles: (files: File[]) => void; // 고른 파일은 입력창 위에 걸어 두고, 보내기를 누를 때 같이 보낸다
  disabled?: boolean;
  attached?: Attachment[]; // 걸어 둔 파일
  onRemove?: (path: string) => void;
}

export default function ChatInput({ onSendMessage, onFiles, disabled, attached = [], onRemove }: Props) {
  const [text, setText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);

  // 텍스트 영역 자동 높이 조절 (최대 약 5줄)
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 120)}px`;
    }
  }, [text]);

  // 답이 오면 다시 입력창에 커서를 둔다
  useEffect(() => {
    if (!disabled) textareaRef.current?.focus();
  }, [disabled]);

  const handleSubmit = () => {
    if ((!text.trim() && attached.length === 0) || disabled) return;
    onSendMessage(text.trim());
    setText('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // 한글 조합 중 Enter 는 글자 확정이라 전송하지 않는다
    if (e.key === 'Enter' && !e.shiftKey && !composing.current && !e.nativeEvent.isComposing) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files || []);
    if (files.length > 0) {
      e.preventDefault();
      onFiles(files);
    }
  };

  return (
    <div className="bg-white border-t border-gray-200">
      {attached.length > 0 && (
        <div className="flex items-center gap-2 px-3 pt-2 overflow-x-auto" aria-label="보낼 파일">
          {attached.map((file) => (
            <div key={file.path} className="relative flex-shrink-0 w-16 h-16 rounded-xl bg-gray-100 border border-gray-200 overflow-hidden" title={file.name}>
              {file.kind === 'image' || file.kind === 'video' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fileUrl(file, file.kind === 'video' ? '&thumb=1' : '')} alt={file.name} className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center px-1 text-[10px] text-gray-600 text-center break-all leading-tight">{file.name.slice(0, 18)}</div>
              )}
              {file.kind === 'video' && <span className="absolute bottom-0.5 left-1 text-[10px] text-white drop-shadow">▶</span>}
              <button
                onClick={() => onRemove?.(file.path)}
                aria-label={`${file.name} 빼기`}
                className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/60 text-white text-xs leading-none flex items-center justify-center hover:bg-black/80"
              >
                ×
              </button>
            </div>
          ))}
          <span className="flex-shrink-0 text-[11px] text-gray-500">{attached.length}개 · 보내기를 누르면 같이 가요</span>
        </div>
      )}
      <div className="flex items-end gap-2 p-2">
        <input
          type="file"
          multiple
          accept="video/*,audio/*,image/*,.mov,.mp4,.m4v,.mp3,.wav,.m4a,.srt,.txt,.md,.pdf,.pptx,.docx"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) onFiles(files);
            e.target.value = '';
          }}
          ref={fileInputRef}
          className="hidden"
        />
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled}
          title="영상·음성·사진 보내기"
          aria-label="파일 보내기"
          className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-full transition-colors flex-shrink-0 disabled:opacity-40"
        >
          <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
        </button>
        <textarea
          ref={textareaRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
          placeholder={disabled ? '작업 중이에요. 잠시만 기다려 주세요…' : attached.length > 0 ? '같이 보낼 말을 쓰고 Enter (파일만 보내도 돼요)' : '메시지 입력 (영상은 ＋ 버튼이나 끌어다 놓기)'}
          disabled={disabled}
          rows={1}
          className="flex-1 px-4 py-2.5 bg-gray-100 rounded-2xl text-sm focus:outline-none focus:ring-2 focus:ring-yellow-400 disabled:opacity-60 resize-none overflow-y-auto leading-relaxed"
          style={{ minHeight: '42px', maxHeight: '120px' }}
        />
        <button
          onClick={handleSubmit}
          disabled={disabled || (!text.trim() && attached.length === 0)}
          aria-label="보내기"
          className="p-2 text-yellow-500 hover:text-yellow-600 disabled:text-gray-300 transition-colors flex-shrink-0"
        >
          <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24">
            <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
          </svg>
        </button>
      </div>
    </div>
  );
}
