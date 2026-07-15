import { AppIcon } from '../../components/ui/AppIcon';
import { useUpdateStore } from '../../store/updateStore';

export function MandatoryUpdatePage(): JSX.Element {
  const updateState = useUpdateStore((state) => state.state);
  const checkUpdates = useUpdateStore((state) => state.check);

  const percent = Math.round(updateState?.progress?.percent ?? 0);
  const statusMessage = updateState?.message ?? 'Atualização obrigatória em andamento.';

  return (
    <section className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#0b0d10] px-6 py-10 text-slate-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_10%,rgba(112,255,0,0.16),transparent_32%),radial-gradient(circle_at_85%_80%,rgba(112,255,0,0.08),transparent_28%)]" />
      <div className="relative w-full max-w-2xl rounded-[30px] border border-white/10 bg-black/35 p-8 shadow-panel backdrop-blur-xl">
        <div className="inline-flex items-center gap-2 rounded-full border border-[#70ff00]/25 bg-[#70ff00]/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-[#c9ff93]">
          <AppIcon name="update" className="h-4 w-4" />
          Atualização obrigatória
        </div>

        <h1 className="mt-5 text-3xl font-bold text-white">É necessário atualizar o StreamLurk para continuar.</h1>
        <p className="mt-3 text-sm leading-7 text-slate-300">{statusMessage}</p>

        <div className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="flex items-center justify-between text-xs uppercase tracking-[0.22em] text-slate-400">
            <span>Progresso</span>
            <span>{percent}%</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#70ff00] transition-all duration-300" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
          </div>
        </div>

        <div className="mt-7 flex flex-wrap gap-3">
          <button type="button" onClick={() => void checkUpdates()} className="action-chip">
            <AppIcon name="refresh" className="h-4 w-4" />
            Tentar novamente
          </button>
        </div>
      </div>
    </section>
  );
}
