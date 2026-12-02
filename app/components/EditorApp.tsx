'use client';

import dynamic from 'next/dynamic';

// 주소의 파일 경로를 브라우저에서 읽기 때문에 브라우저에서만 그린다
const Editor = dynamic(() => import('./Editor'), {
  ssr: false,
  loading: () => <div className="min-h-screen bg-gray-100" />,
});

export default function EditorApp() {
  return <Editor />;
}
