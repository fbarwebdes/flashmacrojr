interface BrandMarkProps {
  compact?: boolean;
  inverted?: boolean;
  showTagline?: boolean;
}

/**
 * TR.Up official brand mark:
 * Bold "TR" + vivid emerald ".Up" with an integrated upward arrow icon (100% inline SVG).
 */
export function BrandMark({
  compact = false,
  inverted = false,
  showTagline = false,
}: BrandMarkProps) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none shrink-0">
      <span
        className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
          inverted
            ? 'bg-emerald-600 border-emerald-500 text-white'
            : 'bg-slate-900 dark:bg-emerald-600 border-slate-800 dark:border-emerald-500 text-white'
        }`}
        aria-hidden="true"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          {/* Integrated rising arrow representing ".Up" */}
          <circle cx="7" cy="17" r="2.2" fill={inverted ? '#FFFFFF' : '#34D399'} />
          <path
            d="M12.5 18V6.5M12.5 6.5L7.5 11.5M12.5 6.5L17.5 11.5"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>

      {!compact && (
        <span className="flex flex-col leading-none">
          <span className="inline-flex items-baseline gap-0.5 text-lg font-extrabold tracking-tight whitespace-nowrap">
            <span className={inverted ? 'text-white' : 'text-slate-900 dark:text-white'}>
              TR
            </span>
            <span className="inline-flex items-center text-emerald-600 dark:text-emerald-400">
              <svg
                width="10"
                height="12"
                viewBox="0 0 10 12"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                className="mr-0.5 -mb-0.5"
                aria-hidden="true"
              >
                <circle cx="5" cy="9.5" r="1.6" fill="currentColor" />
                <path
                  d="M5 7V1.8M5 1.8L2.4 4.4M5 1.8L7.6 4.4"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              Up
            </span>
          </span>
          {showTagline && (
            <span
              className={`text-[11px] font-medium mt-1 whitespace-nowrap ${
                inverted ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              subida massiva de CPEs via TR-069
            </span>
          )}
        </span>
      )}
    </span>
  );
}
