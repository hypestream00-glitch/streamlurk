import type { ReactNode } from 'react';

import { Sidebar } from './Sidebar';

interface AppLayoutProps {
  children: ReactNode;
}

export function AppLayout({ children }: AppLayoutProps): JSX.Element {
  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-[#0b0d10] text-slate-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_0%_0%,rgba(112,255,0,0.12),transparent_28%),radial-gradient(circle_at_85%_15%,rgba(112,255,0,0.08),transparent_24%)]" />
      <div className="relative z-10 flex h-screen flex-col gap-2 p-2 lg:flex-row">
        <Sidebar />
        <section className="minimal-panel flex min-h-0 flex-1 flex-col p-2.5">{children}</section>
      </div>
    </div>
  );
}
