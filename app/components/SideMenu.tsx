'use client';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onMenuSelect: (menu: string) => void;
  docked?: boolean; // 넓은 화면(PC)에서 왼쪽에 항상 보이는 칸으로 그린다
}

const menuItems = [
  { id: 'new_chat', icon: '💬', label: '새 채팅', description: '지금 대화는 보관하고 새로 시작' },
  { id: 'history', icon: '🗂️', label: '지난 대화 · 검색', description: '전에 만든 프로젝트 대화 다시 열기' },
  { id: 'make', icon: '🎬', label: '영상 만들기 (단계별)', description: '기획 → 이미지 → 소리 → 영상화 → 편집' },
  { id: 'character', icon: '🎭', label: '캐릭터 만들기', description: '여러 각도·표정 시트를 만들어 얼굴 고정' },
  { id: 'characters', icon: '🧑‍🎨', label: '내 캐릭터 보관함', description: '저장한 캐릭터 보기 · 영상에 다시 쓰기' },
  { id: 'voice', icon: '🎙️', label: '목소리 고르기', description: '갈래별로 들어 보고 기본 목소리 정하기' },
  { id: 'demo', icon: '⚡', label: '빠른 시연', description: '예시 자료로 6단계를 빠르게 보여 주기' },
  { id: 'edit', icon: '✂️', label: '영상 편집', description: '무음 컷 · 자막 · 세로 변환 한 번에' },
  { id: 'subtitle', icon: '💬', label: '자막 넣기', description: '받아쓰기로 자막 만들어 입히기' },
  { id: 'design', icon: '🎨', label: '자막 디자인 · 글꼴', description: '예시를 보고 자막 모양 고르기' },
  { id: 'merge', icon: '🎞️', label: '클립 합치기', description: '여러 영상을 이어 붙이기' },
  { id: 'capcut', icon: '🎬', label: '캡컷으로 보내기', description: '자막을 고칠 수 있는 프로젝트로' },
  { id: 'image', icon: '🎨', label: '이미지 만들기', description: '썸네일 배경 · 삽화 그리기' },
  { id: 'plan', icon: '📝', label: '기획안 작성', description: '스토리 · 대본표 · 프롬프트' },
  { id: 'caption', icon: '#️⃣', label: '캡션 · 해시태그', description: '업로드용 글쓰기' },
  { id: 'outputs', icon: '📥', label: '완성본', description: '만든 영상 다시 받기' },
  { id: 'folder_open', icon: '📁', label: '작업 폴더', description: '소재와 결과물 폴더 보기' },
  { id: 'guide', icon: '📚', label: '제작 지침', description: '기획 · 프롬프트 · 검산 지침' },
  { id: 'settings', icon: '⚙️', label: '설정 확인', description: '편집 도구 · 연결 상태' },
];

export default function SideMenu({ isOpen, onClose, onMenuSelect, docked }: Props) {
  if (docked) {
    return (
      <aside className="hidden lg:flex flex-col w-56 xl:w-64 flex-shrink-0 bg-white border-r border-gray-200">
        <div className="bg-[#b2c7d9] px-4 py-4 flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/hongarin.png" alt="홍아린" className="w-11 h-11 rounded-full border-2 border-white" />
          <div>
            <p className="font-semibold text-gray-800 leading-tight">홍아린</p>
            <p className="text-xs text-gray-600">숏폼 전문가</p>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto py-2">
          {menuItems.map((item) => (
            <button key={item.id} onClick={() => onMenuSelect(item.id)} className="w-full px-4 py-2 flex items-center gap-3 hover:bg-gray-100 transition-colors text-left">
              <span className="text-lg w-6 text-center">{item.icon}</span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-800">{item.label}</p>
                <p className="text-[11px] text-gray-500 truncate">{item.description}</p>
              </div>
            </button>
          ))}
        </div>
      </aside>
    );
  }
  if (!isOpen) return null;

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/40 z-40"
        onClick={onClose}
      />

      {/* Menu Panel */}
      <div className="fixed right-0 top-0 h-full w-72 bg-white z-50 shadow-xl transform transition-transform">
        {/* Header */}
        <div className="bg-[#b2c7d9] px-4 py-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-800">메뉴</h2>
            <button
              onClick={onClose}
              className="p-1 hover:bg-black/10 rounded-full transition-colors"
            >
              <svg className="w-6 h-6 text-gray-700" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Profile */}
          <div className="mt-4 flex items-center gap-3">
            <img
              src="/hongarin.png"
              alt="홍아린"
              className="w-14 h-14 rounded-full border-2 border-white"
            />
            <div>
              <p className="font-semibold text-gray-800">홍아린</p>
              <p className="text-sm text-gray-600">숏폼 전문가</p>
            </div>
          </div>
        </div>

        {/* Menu Items */}
        <div className="py-2 overflow-y-auto" style={{ maxHeight: 'calc(100% - 190px)' }}>
          {menuItems.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                onMenuSelect(item.id);
                onClose();
              }}
              className="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-gray-100 transition-colors text-left"
            >
              <span className="text-xl w-7 text-center">{item.icon}</span>
              <div>
                <p className="font-medium text-gray-800">{item.label}</p>
                <p className="text-xs text-gray-500">{item.description}</p>
              </div>
            </button>
          ))}
        </div>

        {/* Footer */}
        <div className="absolute bottom-0 left-0 right-0 p-4 border-t border-gray-200">
          <p className="text-xs text-gray-400 text-center">
            Claude · ffmpeg · whisper · CapCut
          </p>
        </div>
      </div>
    </>
  );
}
