import { AppIcon } from '../../components/ui/AppIcon';
import { Card } from '../../components/ui/Card';
import { useAuthStore } from '../../store/authStore';
import { useLivesStore } from '../../store/livesStore';
import { useNavigationStore } from '../../store/navigationStore';
import { usePreferencesStore } from '../../store/preferencesStore';
import { useUpdateStore } from '../../store/updateStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { isPlayingStatus } from '../lives/liveStatus';

const LIVE_ACCENT: Record<string, string> = {
  playing: 'bg-emerald-400/18 text-emerald-200',
  loading_player: 'bg-amber-400/18 text-amber-200',
  checking: 'bg-amber-300/18 text-amber-200',
  retrying: 'bg-amber-300/18 text-amber-200',
  offline: 'bg-white/8 text-slate-300',
  idle: 'bg-white/8 text-slate-400',
  blocked: 'bg-rose-500/18 text-rose-200',
  online: 'bg-emerald-300/18 text-emerald-200',
  error: 'bg-rose-400/18 text-rose-200'
};

export function DashboardPage(): JSX.Element {
  const profile = useAuthStore((state) => state.session?.profile ?? null);
  const lives = useLivesStore((state) => Object.values(state.lives));
  const lastSyncedAt = useLivesStore((state) => state.lastSyncedAt);
  const setView = useNavigationStore((state) => state.setView);
  const setMode = useWorkspaceStore((state) => state.setMode);
  const theme = usePreferencesStore((state) => state.theme);
  const quality = usePreferencesStore((state) => state.defaultQuality);
  const favorites = usePreferencesStore((state) => state.favoriteSlots);
  const updateState = useUpdateStore((state) => state.state);

  const configured = lives.filter((live) => live.channel);
  const liveNow = configured.filter((live) => isPlayingStatus(live.status)).length;
  const openNow = configured.filter((live) => live.isLoaded).length;
  const offlineNow = configured.filter((live) => live.status === 'offline').length;
  const isAdmin = profile?.role === 'admin';
  const username = profile?.username ?? 'membro';
  const featuredSlots = [...configured]
    .sort((left, right) => {
      const leftScore = Number(favorites.includes(left.slot)) * 10 + Number(left.isLoaded) * 2 + Number(isPlayingStatus(left.status));
      const rightScore = Number(favorites.includes(right.slot)) * 10 + Number(right.isLoaded) * 2 + Number(isPlayingStatus(right.status));
      return rightScore - leftScore || left.slot - right.slot;
    })
    .slice(0, 4);

  return (
    <div className="animate-fadeIn space-y-6">
      <section className="relative overflow-hidden rounded-[30px] border border-white/10 bg-[linear-gradient(135deg,rgba(124,255,0,0.15),rgba(255,255,255,0.03)_42%,rgba(0,0,0,0.16)_100%)] p-8 shadow-panel shadow-black/30">
        <div className="absolute inset-0 bg-hero-grid bg-[size:72px_72px] opacity-20" />
        <div className="absolute -right-10 top-8 h-48 w-48 rounded-full bg-primary/12 blur-3xl" />
        <div className="absolute bottom-0 left-20 h-32 w-32 rounded-full bg-cyan-400/10 blur-3xl" />

        <div className="relative grid gap-6 xl:grid-cols-[1.4fr_0.9fr]">
          <div>
            <div className="action-chip mb-5">
              <AppIcon name="spark" className="h-4 w-4" />
              Experiência premium em tempo real
            </div>
            <h1 className="max-w-3xl font-display text-4xl font-bold tracking-tight text-white xl:text-5xl">
              StreamLurk transforma sua grade da Kick em um hub elegante, rápido e pronto para operação diária.
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-7 text-slate-300 xl:text-base">
              Olá, {username}. Seus slots sincronizam pelo Supabase Realtime, abrem com qualidade controlada e mantêm o painel pronto para distribuição com update automático.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => setView('lives')}
                className="inline-flex items-center gap-2 rounded-2xl bg-primary px-5 py-3 text-sm font-semibold text-neutral-950 shadow-glow transition-all duration-200 hover:-translate-y-0.5"
              >
                <AppIcon name="live" className="h-4 w-4" />
                Abrir lives
              </button>
              <button
                type="button"
                onClick={() => setView('settings')}
                className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-5 py-3 text-sm font-semibold text-white transition-all duration-200 hover:border-primary/40 hover:text-primary"
              >
                <AppIcon name="settings" className="h-4 w-4" />
                Configurações
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setMode('admin')}
                  className="inline-flex items-center gap-2 rounded-2xl border border-primary/20 bg-primary/10 px-5 py-3 text-sm font-semibold text-primary transition-all duration-200 hover:border-primary/40"
                >
                  <AppIcon name="admin" className="h-4 w-4" />
                  Painel admin
                </button>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1">
            <div className="glass-subtle p-5">
              <p className="text-[11px] uppercase tracking-[0.24em] text-slate-500">Stack visual</p>
              <p className="mt-3 text-2xl font-semibold text-white">{theme}</p>
              <p className="mt-2 text-sm text-slate-300">Tema escuro com glow neon, blur e camadas profundas.</p>
            </div>
            <div className="glass-subtle p-5">
              <p className="text-[11px] uppercase tracking-[0.24em] text-slate-500">Update channel</p>
              <p className="mt-3 text-2xl font-semibold text-white">{updateState?.latestVersion ?? updateState?.currentVersion ?? '--'}</p>
              <p className="mt-2 text-sm text-slate-300">{updateState?.message ?? 'Monitoramento contínuo do desktop pronto para releases.'}</p>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
        <Card title="Slots ativos">
          <p className="text-4xl font-semibold text-white">{configured.length}</p>
          <p className="mt-2 text-sm text-slate-300">Configuração viva compartilhada com todos os clientes conectados.</p>
        </Card>
        <Card title="Lives online">
          <p className="text-4xl font-semibold text-white">{liveNow}</p>
          <p className="mt-2 text-sm text-slate-300">Canais marcados como ao vivo no grid atual.</p>
        </Card>
        <Card title="Players abertos">
          <p className="text-4xl font-semibold text-white">{openNow}</p>
          <p className="mt-2 text-sm text-slate-300">WebViews montadas e prontas para consumo imediato.</p>
        </Card>
        <Card title="Qualidade padrão">
          <p className="text-4xl font-semibold text-white">{quality}</p>
          <p className="mt-2 text-sm text-slate-300">Preferência persistida para novos carregamentos e reaplicações.</p>
        </Card>
        <Card title="Servidor">
          <p className="text-4xl font-semibold text-white">Online</p>
          <p className="mt-2 text-sm text-slate-300">Supabase Realtime sincronizando slots sem reinício.</p>
        </Card>
      </section>

      <div className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
        <Card title="Slots em destaque" className="min-h-[22rem]">
          <div className="grid gap-3 md:grid-cols-2">
            {featuredSlots.length > 0 ? (
              featuredSlots.map((live) => (
                <div key={live.id} className="rounded-3xl border border-white/10 bg-black/10 p-4 transition-all duration-200 hover:border-primary/30 hover:bg-white/[0.03]">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-[0.22em] text-slate-500">Slot {live.slot}</p>
                      <p className="mt-2 text-lg font-semibold text-white">{live.channel}</p>
                    </div>
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] ${LIVE_ACCENT[live.status] ?? 'bg-white/8 text-slate-300'}`}>
                      {live.status}
                    </span>
                  </div>
                  <p className="mt-4 text-sm text-slate-300">
                    {live.isLoaded ? 'Player ativo com sincronização local.' : 'Pronto para abrir com qualidade controlada.'}
                  </p>
                  <div className="mt-5 flex items-center gap-2 text-xs text-slate-400">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2 py-1">
                      <AppIcon name="star" className="h-3.5 w-3.5" />
                      {favorites.includes(live.slot) ? 'Favorito' : 'Slot monitorado'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2 py-1">
                      <AppIcon name="live" className="h-3.5 w-3.5" />
                      {live.isLoaded ? 'Aberto' : 'Fechado'}
                    </span>
                  </div>
                </div>
              ))
            ) : (
              <div className="col-span-full rounded-3xl border border-dashed border-white/10 bg-black/10 p-8 text-center text-sm text-slate-300">
                Assim que o admin salvar canais no painel de lives, eles aparecem aqui automaticamente para todos.
              </div>
            )}
          </div>
        </Card>

        <Card title="Sincronização e presença">
          <div className="space-y-4">
            <div className="rounded-3xl border border-white/10 bg-black/10 p-4">
              <p className="text-[11px] uppercase tracking-[0.24em] text-slate-500">Último sync</p>
              <p className="mt-2 text-lg font-semibold text-white">
                {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString('pt-BR') : 'Aguardando primeira leitura'}
              </p>
            </div>
            <div className="rounded-3xl border border-white/10 bg-black/10 p-4">
              <p className="text-[11px] uppercase tracking-[0.24em] text-slate-500">Estado da grade</p>
              <div className="mt-3 space-y-3 text-sm text-slate-300">
                <div className="flex items-center justify-between">
                  <span>Players prontos</span>
                  <strong className="text-white">{openNow}</strong>
                </div>
                <div className="flex items-center justify-between">
                  <span>Slots offline</span>
                  <strong className="text-white">{offlineNow}</strong>
                </div>
                <div className="flex items-center justify-between">
                  <span>Favoritos</span>
                  <strong className="text-white">{favorites.length}</strong>
                </div>
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}



