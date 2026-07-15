import { Card } from '../../components/ui/Card';
import { useLivesStore } from '../../store/livesStore';
import { usePreferencesStore } from '../../store/preferencesStore';
import { useUpdateStore } from '../../store/updateStore';
import { isPlayingStatus } from '../lives/liveStatus';

export function StatsPage(): JSX.Element {
  const lives = useLivesStore((state) => Object.values(state.lives));
  const updateState = useUpdateStore((state) => state.state);
  const quality = usePreferencesStore((state) => state.defaultQuality);
  const autoRefresh = usePreferencesStore((state) => state.autoRefresh);

  const activeSlots = lives.filter((live) => live.channel);
  const onlineLives = activeSlots.filter((live) => isPlayingStatus(live.status)).length;
  const opened = activeSlots.filter((live) => live.isLoaded);
  const watchedMinutes = Math.round(
    opened.reduce((total, live) => {
      if (!live.loadedAt) return total;
      return total + (Date.now() - new Date(live.loadedAt).getTime()) / 60_000;
    }, 0)
  );

  return (
    <div className="animate-fadeIn space-y-6">
      <div>
        <h1 className="section-title">Estatísticas operacionais</h1>
        <p className="section-copy mt-2">Leitura rápida do cliente desktop, distribuição e comportamento atual da grade.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <Card title="Usuários online">
          <p className="text-4xl font-semibold text-white">{Math.max(opened.length, 1)}</p>
          <p className="mt-2 text-sm text-slate-300">Sessões locais monitoradas neste cliente agora.</p>
        </Card>
        <Card title="Slots ativos">
          <p className="text-4xl font-semibold text-white">{activeSlots.length}</p>
          <p className="mt-2 text-sm text-slate-300">Slots recebidos do banco e prontos para o grid compartilhado.</p>
        </Card>
        <Card title="Lives online">
          <p className="text-4xl font-semibold text-white">{onlineLives}</p>
          <p className="mt-2 text-sm text-slate-300">Canais marcados como ao vivo dentro do estado atual do app.</p>
        </Card>
        <Card title="Tempo assistido">
          <p className="text-4xl font-semibold text-white">{watchedMinutes} min</p>
          <p className="mt-2 text-sm text-slate-300">Tempo agregado desde a abertura dos slots carregados nesta sessão.</p>
        </Card>
        <Card title="Versão">
          <p className="text-4xl font-semibold text-white">{updateState?.currentVersion ?? '--'}</p>
          <p className="mt-2 text-sm text-slate-300">Última versão detectada: {updateState?.latestVersion ?? 'sem release remoto'}</p>
        </Card>
        <Card title="Servidor">
          <p className="text-4xl font-semibold text-white">Online</p>
          <p className="mt-2 text-sm text-slate-300">Qualidade padrão {quality} · Auto refresh {autoRefresh ? 'ativo' : 'desligado'}.</p>
        </Card>
      </div>
    </div>
  );
}



