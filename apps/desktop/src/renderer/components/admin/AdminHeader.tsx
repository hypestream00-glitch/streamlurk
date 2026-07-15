import { AppIcon } from '../ui/AppIcon';
import { useAuthStore } from '../../store/authStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { useUpdateStore } from '../../store/updateStore';

export function AdminHeader(): JSX.Element {
  const username = useAuthStore((state) => state.session?.profile.username ?? 'Admin');
  const setWorkspaceMode = useWorkspaceStore((state) => state.setMode);
  const updateState = useUpdateStore((state) => state.state);

  return (
    <header className="flex shrink-0 items-center justify-between border-b border-white/10 bg-white/[0.02] px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="neon-glow flex h-9 w-9 items-center justify-center rounded-xl border border-[#70ff00]/30 bg-[#70ff00]/10 text-[#70ff00]">
          <AppIcon name="admin" className="h-4 w-4" />
        </span>
        <div>
          <p className="text-sm font-semibold text-white">PAINEL ADMIN</p>
          <p className="text-[11px] uppercase tracking-[0.14em] text-slate-400">Controle de slots</p>
        </div>
        <span className="rounded-full border border-[#70ff00]/30 bg-[#70ff00]/10 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-[#c9ff93]">
          ADMIN
        </span>
      </div>

      <div className="flex items-center gap-3">
        <div className="hidden rounded-xl border border-white/10 bg-white/[0.03] px-2.5 py-1.5 md:block">
          <p className="text-[10px] uppercase tracking-[0.22em] text-slate-500">Atualização</p>
          <p className="mt-0.5 text-xs font-medium text-white">{updateState?.latestVersion ?? updateState?.currentVersion ?? '--'}</p>
        </div>
        <span className="text-xs text-slate-400">{username}</span>
        <button
          type="button"
          onClick={() => setWorkspaceMode('app')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-all duration-200 hover:border-[#70ff00]/35 hover:text-[#c9ff93]"
        >
          <AppIcon name="dashboard" className="h-4 w-4" />
          Voltar ao app
        </button>
      </div>
    </header>
  );
}



