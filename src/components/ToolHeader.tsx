import React from 'react';
import { ChevronRight } from 'lucide-react';

interface ToolHeaderProps {
  title: string;
  description: string;
  onBackHome: () => void;
  meta?: string;
  actions?: React.ReactNode;
}

export const ToolHeader: React.FC<ToolHeaderProps> = ({
  title,
  description,
  onBackHome,
  meta,
  actions,
}) => {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between pb-6 border-b border-[#E5DFD3]">
      <div className="min-w-0">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[13px] text-[#7A7267] mb-2">
          <button
            type="button"
            onClick={onBackHome}
            className="hover:text-[#1A1715] transition-colors"
          >
            Beranda
          </button>
          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[#A6834B]" />
          <span className="text-[#1A1715] font-medium truncate">{title}</span>
        </nav>

        <h1 className="font-display text-[26px] sm:text-[32px] font-semibold tracking-tight leading-[1.15] text-[#1A1715] text-balance">
          {title}
        </h1>
        <p className="mt-1.5 text-[14px] sm:text-[15px] text-[#575048]">{description}</p>
        {meta && (
          <p className="mt-2 text-[13px] text-[#7A7267] font-mono tabular-nums truncate">{meta}</p>
        )}
      </div>

      {actions && (
        <div className="flex items-center gap-2.5 shrink-0">{actions}</div>
      )}
    </div>
  );
};
