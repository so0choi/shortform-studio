'use client';

import FileCard from './FileCard';
import MediaSlider from './MediaSlider';
import { Message, fmtTime } from './types';

interface Props {
  message: Message;
}

// 한 줄 안의 **굵게** 와 `코드` 처리
function renderInline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  if (parts.length === 1) return text;
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={i} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={i} className="bg-gray-100 text-gray-900 rounded px-1 py-0.5 text-xs">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

const tableCells = (line: string) =>
  line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());

// 간단한 마크다운 파싱
export function parseMarkdown(text: string): React.ReactNode[] {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];

  let inCodeBlock = false;
  let codeContent: string[] = [];
  let codeLanguage = '';
  let tableRows: string[][] = [];

  const flushTable = (key: string) => {
    if (tableRows.length === 0) return;
    const [head, ...body] = tableRows;
    elements.push(
      <div key={key} className="my-2 overflow-x-auto">
        <table className="text-xs border-collapse w-full">
          <thead>
            <tr>
              {head.map((cell, i) => (
                <th key={i} className="border border-gray-200 bg-gray-50 px-2 py-1 text-left font-semibold whitespace-nowrap">
                  {renderInline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i} className="border border-gray-200 px-2 py-1 align-top">
                    {renderInline(cell)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    tableRows = [];
  };

  lines.forEach((line, index) => {
    // 표 (| a | b |) — 구분선 줄은 건너뛴다
    if (!inCodeBlock && line.trim().startsWith('|')) {
      if (!/^\s*\|[\s:|-]+\|\s*$/.test(line)) tableRows.push(tableCells(line));
      if (index === lines.length - 1) flushTable(`table-${index}`);
      return;
    }
    flushTable(`table-${index}`);

    // 코드 블록 시작/끝
    if (line.startsWith('```')) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLanguage = line.slice(3).trim();
        codeContent = [];
      } else {
        inCodeBlock = false;
        elements.push(
          <div key={`code-${index}`} className="my-2 rounded-lg overflow-hidden">
            {codeLanguage && (
              <div className="bg-gray-700 text-gray-300 text-xs px-3 py-1">
                {codeLanguage}
              </div>
            )}
            <pre className="bg-gray-800 text-gray-100 text-xs p-3 overflow-x-auto">
              <code>{codeContent.join('\n')}</code>
            </pre>
          </div>
        );
      }
      return;
    }

    if (inCodeBlock) {
      codeContent.push(line);
      return;
    }

    // 헤더
    if (line.startsWith('## ')) {
      elements.push(
        <h2 key={index} className="font-bold text-base mt-3 mb-1">
          {line.slice(3)}
        </h2>
      );
      return;
    }

    if (line.startsWith('# ')) {
      elements.push(
        <h1 key={index} className="font-bold text-lg mt-3 mb-1">
          {line.slice(2)}
        </h1>
      );
      return;
    }

    // 구분선
    if (line === '---') {
      elements.push(<hr key={index} className="my-2 border-gray-300" />);
      return;
    }

    // 빈 줄
    if (line === '') {
      elements.push(<div key={index} className="h-2" />);
      return;
    }

    // 리스트 아이템
    if (line.startsWith('- ') || line.startsWith('• ')) {
      elements.push(
        <div key={index} className="flex gap-1 leading-relaxed">
          <span>•</span>
          <span className="min-w-0">{renderInline(line.slice(2))}</span>
        </div>
      );
      return;
    }

    // 번호 목록
    const numbered = line.match(/^(\d+)\.\s+(.*)$/);
    if (numbered) {
      elements.push(
        <div key={index} className="flex gap-1.5 leading-relaxed">
          <span className="text-gray-500 flex-shrink-0">{numbered[1]}.</span>
          <span className="min-w-0">{renderInline(numbered[2])}</span>
        </div>
      );
      return;
    }

    // 소제목
    if (line.startsWith('### ')) {
      elements.push(
        <h3 key={index} className="font-semibold text-sm mt-2 mb-0.5">
          {renderInline(line.slice(4))}
        </h3>
      );
      return;
    }

    // 일반 텍스트
    elements.push(
      <p key={index} className="leading-relaxed">
        {renderInline(line)}
      </p>
    );
  });

  return elements;
}

export default function MessageBubble({ message }: Props) {
  const isUser = message.role === 'user';
  const files = message.files || [];
  // 이미지·영상이 2개 이상이면 슬라이드로 묶어 보여 준다
  const visuals = files.filter((f) => f.kind === 'image' || f.kind === 'video');
  const others = files.filter((f) => f.kind !== 'image' && f.kind !== 'video');
  const time = <span className="text-xs text-gray-500 flex-shrink-0">{fmtTime(message.timestamp)}</span>;

  if (isUser) {
    return (
      <div className="flex flex-col items-end gap-1.5">
        {visuals.length >= 2 && <MediaSlider files={visuals} mine />}
        {(visuals.length >= 2 ? others : files).map((file) => (
          <FileCard key={file.path} file={file} mine />
        ))}
        {message.content && (
          <div className="flex justify-end items-end gap-1 max-w-full">
            {time}
            <div className="max-w-[75%] bg-[#fee500] rounded-2xl rounded-tr-sm px-4 py-2 shadow-sm">
              <p className="text-sm lg:text-[15px] text-gray-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.content}</p>
            </div>
          </div>
        )}
        {!message.content && <div className="flex justify-end">{time}</div>}
      </div>
    );
  }

  return (
    <div className="flex items-start gap-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/hongarin.png" alt="홍아린" className="w-10 h-10 rounded-full flex-shrink-0" />
      <div className="flex flex-col max-w-[80%] min-w-0">
        <span className="text-xs text-gray-600 mb-1 ml-1">홍아린</span>
        {message.content && (
          <div className="flex items-end gap-1">
            <div className="bg-white rounded-2xl rounded-tl-sm px-4 py-2 shadow-sm min-w-0">
              <div className="text-sm lg:text-[15px] lg:leading-relaxed text-gray-800 break-words [overflow-wrap:anywhere]">{parseMarkdown(message.content)}</div>
            </div>
            {files.length === 0 && time}
          </div>
        )}
        {files.length > 0 && (
          <div className="flex flex-col gap-1.5 mt-1.5">
            {visuals.length >= 2 && <MediaSlider files={visuals} />}
            {(visuals.length >= 2 ? others : files).map((file) => (
              <div key={file.path} className="flex items-end gap-1">
                <FileCard file={file} />
              </div>
            ))}
            <div className="flex">{time}</div>
          </div>
        )}
      </div>
    </div>
  );
}
