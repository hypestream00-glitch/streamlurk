import { AppIcon } from '../../components/ui/AppIcon';
import { useUpdateStore } from '../../store/updateStore';

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB'];
  let size = value;
  let unitIndex = 0;

  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }

  return `${size.toFixed(size >= 10 || unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

export function UpdateAvailableModal(): JSX.Element | null {
  const state = useUpdateStore((store) => store.state);
  const showPrompt = useUpdateStore((store) => store.showPrompt);
  const startUpdateNow = useUpdateStore((store) => store.startUpdateNow);
  const remindLater = useUpdateStore((store) => store.remindLater);
  const dismissPrompt = useUpdateStore((store) => store.dismissPrompt);

  if (!showPrompt || !state) {
    return null;
  }

  const percent = Math.max(0, Math.min(100, Math.round(state.progress?.percent ?? 0)));
  const downloading = state.status === 'DOWNLOADING';
  const installing = state.status === 'INSTALLING' || state.status === 'READY_ON_QUIT';

  const speed = state.progress?.bytesPerSecond ?? 0;
  const transferred = state.progress?.transferred ?? 0;
  const total = state.progress?.total ?? 0;

  const title = downloading || installing
    ? 'Atualizando StreamLurk'
    : 'Existe uma nova versão do StreamLurk disponível.';

  const description = downloading
    ? 'Download em andamento. O aplicativo será reiniciado automaticamente ao concluir.'
    : installing
      ? 'Instalando atualização e preparando reinício automático.'
      : `Versão ${state.latestVersion ?? 'nova'} encontrada. Deseja atualizar agora?`;

  return (
    <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/55 px-4">
      <div className="w-full max-w-xl overflow-hidden rounded-[28px] border border-white/15 bg-[#12151d] shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
        <div className="relative p-7">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(circle_at_top,rgba(112,255,0,0.18),transparent_62%)]" />
          <div className="relative">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#70ff00]/30 bg-[#70ff00]/12 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#c9ff93]">
              <AppIcon name="update" className="h-4 w-4" />
              Atualização
            </div>

            <h2 className="mt-4 text-2xl font-bold text-white">{title}</h2>
            <p className="mt-2 text-sm leading-7 text-slate-300">{description}</p>

            <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
              <div className="flex items-center justify-between text-xs uppercase tracking-[0.2em] text-slate-400">
                <span>Progresso</span>
                <span>{percent}%</span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-[#70ff00] transition-all duration-200" style={{ width: `${percent}%` }} />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
                <span>Velocidade: {formatBytes(speed)}/s</span>
                <span>{formatBytes(transferred)} / {formatBytes(total)}</span>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void startUpdateNow()}
                disabled={downloading || installing}
                className="inline-flex items-center gap-2 rounded-xl bg-[#70ff00] px-4 py-2 text-sm font-semibold text-[#0a0c10] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <AppIcon name="update" className="h-4 w-4" />
                Atualizar agora
              </button>

              <button
                type="button"
                onClick={() => remindLater()}
                disabled={downloading || installing}
                className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/[0.03] px-4 py-2 text-sm font-semibold text-slate-200 transition hover:border-white/35 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Lembrar depois
              </button>

              <button
                type="button"
                onClick={() => dismissPrompt()}
                className="inline-flex items-center gap-2 rounded-xl border border-transparent px-2 py-2 text-xs text-slate-400 transition hover:text-slate-200"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
