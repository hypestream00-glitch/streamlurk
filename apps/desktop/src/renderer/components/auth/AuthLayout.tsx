import type { ReactNode } from 'react';

import streamlurkEmblem from '../../assets/streamlurk-emblem.svg';
import streamlurkLockup from '../../assets/streamlurk-lockup.svg';

interface AuthLayoutProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthLayout({ title, subtitle, children, footer }: AuthLayoutProps): JSX.Element {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-base p-6">
      <div className="w-full max-w-sm animate-fadeIn">
        <div className="mb-8 flex flex-col items-center gap-2 text-center">
          <img src={streamlurkEmblem} alt="StreamLurk" className="h-11 w-11 rounded-xl object-cover" />
          <img src={streamlurkLockup} alt="StreamLurk Control Hub" className="h-9 w-[184px] rounded-xl object-cover" />
          <h1 className="text-lg font-medium text-neutral-100">{title}</h1>
          {subtitle && <p className="text-sm text-neutral-500">{subtitle}</p>}
        </div>

        <div className="rounded-xl border border-border bg-surface p-6">{children}</div>

        {footer && <div className="mt-5 text-center text-sm text-neutral-500">{footer}</div>}
      </div>
    </div>
  );
}



