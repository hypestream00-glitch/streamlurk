type BadgeTone = 'positive' | 'neutral' | 'negative' | 'critical';

interface StatusBadgeProps {
  label: string;
  tone: BadgeTone;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  positive: 'border-emerald-400/25 bg-emerald-400/12 text-emerald-200',
  neutral: 'border-white/10 bg-white/[0.06] text-slate-300',
  negative: 'border-amber-400/25 bg-amber-400/12 text-amber-200',
  critical: 'border-rose-400/25 bg-rose-400/12 text-rose-200'
};

export function StatusBadge({ label, tone }: StatusBadgeProps): JSX.Element {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold uppercase tracking-[0.16em] ${TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}



