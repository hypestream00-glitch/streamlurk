import type { ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  isLoading?: boolean;
}

export function Button({
  isLoading = false,
  type = 'submit',
  children,
  disabled,
  ...buttonProps
}: ButtonProps): JSX.Element {
  return (
    <button
      type={type}
      disabled={disabled ?? isLoading}
      className="flex w-full items-center justify-center rounded-2xl border border-primary/30 bg-primary/90 px-4 py-3 text-sm font-semibold text-neutral-950 shadow-glow transition-all duration-200 hover:-translate-y-0.5 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-50"
      {...buttonProps}
    >
      {isLoading ? 'Aguarde...' : children}
    </button>
  );
}



