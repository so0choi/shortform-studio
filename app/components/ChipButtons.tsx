'use client';

interface Props {
  chips: string[];
  onChipClick: (chip: string) => void;
}

export default function ChipButtons({ chips, onChipClick }: Props) {
  return (
    <div className="flex flex-wrap gap-2 ml-12 mt-2">
      {chips.map((chip) => (
        <button
          key={chip}
          onClick={() => onChipClick(chip)}
          className="px-4 py-2 bg-white border border-gray-300 rounded-full text-sm text-gray-700 hover:bg-gray-50 hover:border-gray-400 transition-colors shadow-sm active:scale-95"
        >
          {chip}
        </button>
      ))}
    </div>
  );
}
