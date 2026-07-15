import type { LiveQuality } from '@streamlurk/shared';

interface QualitySelectorProps {
  value: LiveQuality;
  onChange: (quality: LiveQuality) => void;
}

const OPTIONS: LiveQuality[] = ['160p', '360p', '480p', '720p', 'auto'];

export function QualitySelector({ value, onChange }: QualitySelectorProps): JSX.Element {
  return (
    <label className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-200">
      <span className="uppercase tracking-[0.12em] text-slate-400">Qualidade</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as LiveQuality)}
        className="rounded-md bg-[#11151b] px-2 py-1 text-xs text-white"
      >
        {OPTIONS.map((option) => (
          <option key={option} value={option}>
            {option === 'auto' ? 'Auto' : option}
          </option>
        ))}
      </select>
    </label>
  );
}
