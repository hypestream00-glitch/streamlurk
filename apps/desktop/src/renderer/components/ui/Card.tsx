import type { ReactNode } from 'react';

interface CardProps {
  title: string;
  children: ReactNode;
  className?: string;
}

export function Card({ title, children, className = '' }: CardProps): JSX.Element {
  return (
    <section
      className={`glass-subtle p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/20 ${className}`}
    >
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-[0.2em] text-slate-400">{title}</h2>
      {children}
    </section>
  );
}



