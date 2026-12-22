import { useEffect, useId, useRef, useState } from 'react';
import { HelpCircle, X } from 'lucide-react';

interface FieldHelpProps {
  fieldLabel: string;
  whatToAsk: string;
  example?: string;
  crucial?: boolean;
  title?: string;
  align?: 'left' | 'right';
}

export function FieldHelp({
  fieldLabel,
  whatToAsk,
  example,
  crucial = false,
  title = 'O que solicitar ao ISP (provedor)',
  align = 'left',
}: FieldHelpProps) {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
        setPinned(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setPinned(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={containerRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => {
        if (!pinned) setOpen(false);
      }}
    >
      <button
        type="button"
        onClick={() => {
          if (pinned) {
            setPinned(false);
            setOpen(false);
          } else {
            setPinned(true);
            setOpen(true);
          }
        }}
        onFocus={() => setOpen(true)}
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={`Ajuda sobre ${fieldLabel}`}
        className={`inline-flex items-center justify-center h-5 w-5 rounded-full transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B4332] dark:focus-visible:outline-[#52B788] ${
          open
            ? 'text-[#1B4332] dark:text-[#52B788] bg-[#ECE7DC] dark:bg-[#232926]'
            : 'text-[#8C867C] dark:text-[#7A847E] hover:text-[#1B4332] dark:hover:text-[#52B788] hover:bg-[#ECE7DC]/70 dark:hover:bg-[#232926]'
        }`}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={popoverId}
          role="dialog"
          aria-label={`Orientação para ${fieldLabel}`}
          className={`absolute ${
            align === 'right' ? 'right-0' : 'right-0 sm:left-0 sm:right-auto'
          } top-6 z-50 w-72 sm:w-80 bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#343C38] rounded-xl shadow-2xl p-3.5 text-left space-y-2`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[13px] font-semibold text-[#141716] dark:text-[#F5F2EB]">
                {title}
              </p>
              {crucial && (
                <p className="text-xs font-medium text-[#B45309] dark:text-amber-400 mt-0.5">
                  Dado essencial para o processo funcionar
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setPinned(false);
                setOpen(false);
              }}
              aria-label="Fechar orientação"
              className="p-0.5 text-[#6B665D] hover:text-[#141716] dark:text-[#8C948F] dark:hover:text-[#F2EFE9] rounded cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <p className="text-[13px] text-[#57534E] dark:text-[#C9CFCB] leading-relaxed">
            {whatToAsk}
          </p>

          {example && (
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F] pt-2 border-t border-[#E8E2D5] dark:border-[#2C3330]">
              <span className="font-medium text-[#141716] dark:text-[#E7E3DA]">Exemplo: </span>
              <span className="font-mono">{example}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
