interface ToggleProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  description?: string;
}

export function Toggle({ label, checked, onChange, description }: ToggleProps): JSX.Element {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 py-1">
      <span>
        <span className="block text-sm text-neutral-200">{label}</span>
        {description && <span className="block text-xs text-neutral-500">{description}</span>}
      </span>
      <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="peer sr-only"
        />
        <span className="absolute inset-0 rounded-full bg-elevated transition-colors duration-150 peer-checked:bg-primary" />
        <span className="absolute left-1 h-3.5 w-3.5 rounded-full bg-neutral-950 transition-transform duration-150 peer-checked:translate-x-4" />
      </span>
    </label>
  );
}



