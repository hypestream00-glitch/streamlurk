export function AppBackground(): JSX.Element {
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,_rgba(124,255,0,0.16),_transparent_28%),radial-gradient(circle_at_80%_10%,_rgba(0,255,200,0.12),_transparent_22%),linear-gradient(180deg,#0b0f13_0%,#0f1117_35%,#11161d_100%)]" />
      <div className="absolute inset-x-0 top-[-12rem] mx-auto h-[28rem] w-[28rem] rounded-full bg-primary/15 blur-3xl" />
      <div className="absolute right-[-8rem] top-20 h-72 w-72 rounded-full bg-emerald-400/10 blur-3xl" />
      <div className="absolute left-[10%] top-[30%] h-56 w-56 rounded-full bg-sky-400/10 blur-3xl" />
      <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.02)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.02)_1px,transparent_1px)] bg-[size:80px_80px] opacity-30" />
      <div className="absolute inset-0 opacity-60">
        {Array.from({ length: 24 }, (_, index) => (
          <span
            key={index}
            className="absolute h-1 w-1 animate-float rounded-full bg-white/50"
            style={{
              left: `${(index * 11) % 100}%`,
              top: `${(index * 17) % 100}%`,
              animationDelay: `${index * 0.18}s`,
              animationDuration: `${4 + (index % 6)}s`
            }}
          />
        ))}
      </div>
    </div>
  );
}
