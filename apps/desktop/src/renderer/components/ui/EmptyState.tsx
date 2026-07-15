interface EmptyStateProps {
  icon: string;
  title: string;
  description: string;
}

export function EmptyState({ icon, title, description }: EmptyStateProps): JSX.Element {
  return (
    <div className="glass-panel flex h-full animate-fadeIn flex-col items-center justify-center gap-4 p-8 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full border border-white/10 bg-white/8 text-2xl shadow-glow">
        {icon}
      </span>
      <div>
        <p className="font-display text-xl font-bold text-white">{title}</p>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-300">{description}</p>
      </div>
    </div>
  );
}



