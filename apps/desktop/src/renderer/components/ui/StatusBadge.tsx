interface StatusBadgeProps {
  label: string;
  tone?: 'default' | 'success' | 'warning';
  pulse?: boolean;
}

const TONE_CLASS: Record<NonNullable<StatusBadgeProps['tone']>, string> = {
  default: 'border-white/12 bg-white/[0.04] text-slate-200',
  success: 'border-[#70ff00]/30 bg-[#70ff00]/10 text-[#c9ff93]',
  warning: 'border-amber-300/35 bg-amber-300/10 text-amber-200'
};

export function StatusBadge({ label, tone = 'default', pulse = false }: StatusBadgeProps): JSX.Element {
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] uppercase tracking-[0.14em] ${TONE_CLASS[tone]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${tone === 'success' ? 'bg-[#70ff00]' : 'bg-slate-300'} ${pulse ? 'animate-pulse' : ''}`} />
      {label}
    </span>
  );
}
