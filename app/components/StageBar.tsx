'use client';

// 단계별 제작의 진행 표시줄. 단계를 누르면 그 단계로 이동하자고 말해 준다.
export const STAGES = ['기획', '이미지', '소리', '영상화', '확인', '편집'];

export default function StageBar({ stage, disabled, onPick }: { stage: number; disabled: boolean; onPick: (n: number) => void }) {
  return (
    <nav aria-label="제작 단계" className="bg-white/70 border-b border-[#a0b5c7] px-2 py-1.5 flex gap-1 overflow-x-auto [scrollbar-width:none]">
      {STAGES.map((name, i) => {
        const n = i + 1;
        const state = n < stage ? 'done' : n === stage ? 'now' : 'todo';
        return (
          <button
            key={name}
            type="button"
            disabled={disabled}
            aria-current={n === stage ? 'step' : undefined}
            title={state === 'done' ? `${name} 단계 결과 다시 보기·고치기` : state === 'now' ? `${name} 단계 이어서 하기` : `${name} 단계로 넘어가기`}
            onClick={() => onPick(n)}
            className={`flex-1 min-w-[3.2rem] rounded-full px-2 py-1 text-[11px] font-semibold whitespace-nowrap transition ${
              state === 'now' ? 'bg-[#fee500] text-gray-900' : state === 'done' ? 'bg-gray-800 text-white' : 'bg-white text-gray-500 border border-gray-200'
            } ${disabled ? 'opacity-60' : 'hover:brightness-95 cursor-pointer'}`}
          >
            {state === 'done' ? '✓ ' : `${n} `}
            {name}
          </button>
        );
      })}
    </nav>
  );
}
