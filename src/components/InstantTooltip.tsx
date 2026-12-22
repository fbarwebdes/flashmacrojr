import type { CSSProperties, ReactNode } from 'react';
import { useState } from 'react';

interface InstantTooltipProps {
  title: string;
  description: string;
  badge?: string;
  detail?: string;
  colorDotClass?: string;
  position?: 'top' | 'bottom';
  align?: 'left' | 'center' | 'right';
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

export function InstantTooltip({
  title,
  description,
  badge,
  detail,
  colorDotClass,
  position = 'top',
  align = 'center',
  className = 'inline-flex',
  style,
  children,
}: InstantTooltipProps) {
  const [visible, setVisible] = useState(false);

  const posClass =
    position === 'top' ? 'bottom-full mb-2' : 'top-full mt-2';

  const alignClass =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  return (
    <div
      className={`relative ${className}`}
      style={style}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      {children}
      {visible && (
        <div
          role="tooltip"
          className={`pointer-events-none absolute ${posClass} ${alignClass} z-50 w-64 sm:w-72 max-w-[calc(100vw-2rem)] rounded-xl border border-[#D4CEC2] dark:border-[#343C38] bg-[#141716]/95 dark:bg-[#0D100F]/95 text-[#F5F2EB] shadow-2xl px-3.5 py-2.5 text-left backdrop-blur-sm break-words`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {colorDotClass && (
                <span
                  className={`h-2.5 w-2.5 rounded-full shrink-0 ${colorDotClass}`}
                  aria-hidden="true"
                />
              )}
              <span className="text-xs font-semibold text-[#F5F2EB] truncate">
                {title}
              </span>
            </div>
            {badge && (
              <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-white/10 text-emerald-300 shrink-0 tabular-nums">
                {badge}
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-[#D4CEC2]">
            {description}
          </p>
          {detail && (
            <p className="mt-1.5 pt-1.5 border-t border-white/10 text-[10px] leading-snug text-[#9CA39E]">
              {detail}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

