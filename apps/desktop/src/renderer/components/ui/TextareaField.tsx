import type { TextareaHTMLAttributes } from 'react';

interface TextareaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
}

export function TextareaField({ label, id, ...textareaProps }: TextareaFieldProps): JSX.Element {
  const fieldId = id ?? label.toLowerCase().replace(/\s+/g, '-');

  return (
    <div className="space-y-1.5">
      <label htmlFor={fieldId} className="text-xs font-medium text-neutral-400">
        {label}
      </label>
      <textarea
        id={fieldId}
        {...textareaProps}
        className="w-full resize-none rounded-lg border border-border bg-elevated px-3 py-2 text-sm text-neutral-100 outline-none transition-colors duration-150 placeholder:text-neutral-600 focus:border-primary/60"
      />
    </div>
  );
}



