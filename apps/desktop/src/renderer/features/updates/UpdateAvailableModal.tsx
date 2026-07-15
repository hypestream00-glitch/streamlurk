import { useUpdateStore } from '../../store/updateStore';

export function UpdateAvailableModal(): JSX.Element | null {
  const state = useUpdateStore((store) => store.state);
  const showPrompt = useUpdateStore((store) => store.showPrompt);
  const startUpdateNow = useUpdateStore((store) => store.startUpdateNow);
  const remindLater = useUpdateStore((store) => store.remindLater);
  const dismissPrompt = useUpdateStore((store) => store.dismissPrompt);

  if (!showPrompt || !state) {
    return null;
  }

  const percent = Math.round(state.progress?.percent ?? 0);
  const isBusy = state.status === 'DOWNLOADING' || state.status === 'INSTALLING' || state.status === 'READY_ON_QUIT';

  return (
    <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-sm">
      <div className="w-full max-w-xl rounded-[28px] border border-white/10 bg-[#0b0f14] p-6 text-slate-100 shadow-2xl">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-[#9cff3b]">Atualização disponível</p>
        <h2 className="mt-3 text-2xl font-bold">Uma nova versão está pronta para instalar.</h2>
        <p className="mt-2 text-sm leading-6 text-slate-300">{state.message ?? 'O StreamLurk precisa atualizar para continuar.'}</p>

        <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center justify-between text-xs uppercase tracking-[0.2em] text-slate-400">
            <span>Progresso</span>
            <span>{percent}%</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#9cff3b] transition-all duration-300" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
          </div>
          {state.progress ? (
            <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
              <span>{Math.round(state.progress.bytesPerSecond / 1024)} KB/s</span>
              <span>{Math.round(state.progress.transferred / 1024 / 1024)} MB / {Math.round(state.progress.total / 1024 / 1024)} MB</span>
            </div>
          ) : null}
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void startUpdateNow()}
            className="rounded-2xl bg-[#9cff3b] px-4 py-3 text-sm font-semibold text-black transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Atualizar
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => remindLater()}
            className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 text-sm font-semibold text-slate-100 transition hover:bg-white/[0.07] disabled:cursor-not-allowed disabled:opacity-60"
          >
            Lembrar depois
          </button>
          <button
            type="button"
            onClick={() => dismissPrompt()}
            className="ml-auto rounded-2xl px-2 py-3 text-sm text-slate-400 transition hover:text-white"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}