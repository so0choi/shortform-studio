'use client';

import dynamic from 'next/dynamic';

// 대화 기록을 브라우저 저장소에서 읽어 오기 때문에 브라우저에서만 그린다
const ChatRoom = dynamic(() => import('./ChatRoom'), {
  ssr: false,
  loading: () => <div className="h-screen bg-[#b2c7d9]" />,
});

export default function ChatApp() {
  return <ChatRoom />;
}
