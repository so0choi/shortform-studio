// 채팅 화면에서 쓰는 공용 타입과 도우미

export type FileKind = 'video' | 'audio' | 'image' | 'file';

export interface Attachment {
  name: string;
  path: string;
  kind: FileKind;
  size: number;
  duration?: number;
  width?: number;
  height?: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  chips?: string[];
  files?: Attachment[];
  timestamp: string; // ISO 문자열 (저장했다가 다시 읽을 수 있게)
}

export interface Busy {
  text: string;
  percent: number | null;
  startedAt: number;
}

export const fileUrl = (file: Attachment, extra = '') => `/api/file?p=${encodeURIComponent(file.path)}${extra}`;

export function fmtSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)}GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export function fmtDuration(seconds?: number): string {
  if (!seconds || seconds <= 0) return '';
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', hour12: true });
}
