import type { SelectHTMLAttributes } from 'react';

interface SelectOption {
  value: string;
  label: string;
}

interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: SelectOption[];
}

export function SelectField({ label, options, id, ...selectProps }: SelectFieldProps): JSX.Element {
  const fieldId = id ?? label.toLowerCase().replace(/\s+/g, '-');

  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="text-xs font-medium text-neutral-400">
        {label}
      </label>
      <select
        id={fieldId}
        {...selectProps}
        className="w-full rounded-lg border border-border bg-elevated px-3 py-2 text-sm text-neutral-100 outline-none transition-colors duration-150 focus:border-primary/60"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}



