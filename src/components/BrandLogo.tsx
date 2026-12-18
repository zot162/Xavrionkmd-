interface BrandLogoProps {
  compact?: boolean;
  subtitle?: string;
}

export function BrandLogo({ compact = false, subtitle }: BrandLogoProps) {
  return (
    <div className="flex items-center gap-3 min-w-0">
      <svg
        width={compact ? 26 : 30}
        height={compact ? 26 : 30}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="1" y="1" width="30" height="30" rx="6" fill="#0F172A" stroke="#334155" strokeWidth="1.25" />
        <path
          d="M8.5 9.5L15 16L8.5 22.5"
          stroke="#E2E8F0"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M23.5 9.5L17 16L23.5 22.5"
          stroke="#6366F1"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M16 6.5V25.5" stroke="#10B981" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.85" />
      </svg>
      <div className="min-w-0 leading-none">
        <div className="font-display text-[15px] font-bold tracking-[0.06em] text-white whitespace-nowrap">
          XAVRIONKMD
        </div>
        {subtitle && (
          <div className="text-[10px] font-medium tracking-[0.14em] text-slate-400 mt-1 whitespace-nowrap">
            {subtitle}
          </div>
        )}
      </div>
    </div>
  );
}
