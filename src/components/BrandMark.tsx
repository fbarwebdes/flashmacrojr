interface BrandMarkProps {
  compact?: boolean;
  inverted?: boolean;
}

export function BrandMark({ compact = false, inverted = false }: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none shrink-0">
      <span
        className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
          inverted
            ? 'bg-[#1B4332] border-[#2D6A4F] text-[#F5F2EB]'
            : 'bg-[#1B4332] dark:bg-[#2D6A4F] border-[#143326] dark:border-[#40916C]/50 text-[#F5F2EB]'
        }`}
        aria-hidden="true"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M5 17.5L11.5 6.5L14.5 11.5L19 6.5"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="19" cy="17" r="2.2" fill="#52B788" />
        </svg>
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span
            className={`font-display text-[15px] font-bold tracking-tight whitespace-nowrap ${
              inverted ? 'text-[#F5F2EB]' : 'text-[#141716] dark:text-[#F5F2EB]'
            }`}
          >
            FlashMacro Jr
          </span>
          <span
            className={`text-[10px] font-medium tracking-wide mt-0.5 whitespace-nowrap ${
              inverted ? 'text-[#A3B1AA]' : 'text-[#6B665D] dark:text-[#9CA39E]'
            }`}
          >
            ISP Operations
          </span>
        </span>
      )}
    </span>
  );
}
