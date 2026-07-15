import { useEffect } from 'react';

import { useToastStore, type ToastTone } from '../../store/toastStore';

import { AppIcon } from './AppIcon';

const TOAST_ACCENT: Record<ToastTone, string> = {
  success: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-100',
  error: 'border-rose-400/30 bg-rose-400/10 text-rose-100',
  warning: 'border-amber-400/30 bg-amber-400/10 text-amber-100',
  info: 'border-cyan-400/30 bg-cyan-400/10 text-cyan-100'
};

const TOAST_ICON: Record<ToastTone, 'check' | 'spark' | 'announcement'> = {
  success: 'check',
  error: 'announcement',
  warning: 'spark',
  info: 'spark'
};

export function ToastViewport(): JSX.Element {
  const toasts = useToastStore((state) => state.toasts);
  const remove = useToastStore((state) => state.remove);

  useEffect(() => {
    const timers = toasts.map((toast) =>
      window.setTimeout(() => {
        remove(toast.id);
      }, 4200)
    );

    return () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
      }
    };
  }, [toasts, remove]);

  return (
    <div className="pointer-events-none fixed right-5 top-5 z-50 flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-3">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto animate-toast rounded-2xl border border-white/10 bg-white/8 p-4 shadow-2xl shadow-black/35 backdrop-blur-xl"
        >
          <div className={`mb-3 inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.24em] ${TOAST_ACCENT[toast.tone]}`}>
            <AppIcon name={TOAST_ICON[toast.tone]} className="h-3.5 w-3.5" />
            {toast.tone}
          </div>
          <div>
            <p className="text-sm font-semibold text-white">{toast.title}</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-300">{toast.description}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
