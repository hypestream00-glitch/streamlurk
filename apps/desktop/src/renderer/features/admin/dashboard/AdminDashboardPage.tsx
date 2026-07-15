import { useEffect } from 'react';

import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { Card } from '../../../components/ui/Card';
import { useAdminNavigationStore } from '../../../store/adminNavigationStore';
import { useAdminUsersStore } from '../../../store/adminUsersStore';

export function AdminDashboardPage(): JSX.Element {
  const summary = useAdminUsersStore((state) => state.summary);
  const bootstrap = useAdminUsersStore((state) => state.bootstrap);
  const setAdminView = useAdminNavigationStore((state) => state.setView);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  return (
    <div className="animate-fadeIn space-y-6">
      <AdminPageHeader title="Dashboard admin" description="Visão geral da comunidade, da presença real do app e do canal de atualização do desktop." />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-6">
        <Card title="Usuários cadastrados">
          <p className="text-4xl font-semibold text-white">{summary?.totalUsers ?? 0}</p>
          <p className="mt-2 text-sm text-slate-300">Usuários cadastrados na comunidade.</p>
        </Card>

        <Card title="Clientes conectados">
          <p className="text-4xl font-semibold text-white">{summary?.connectedUsers ?? 0}</p>
          <p className="mt-2 text-sm text-slate-300">Heartbeats válidos nos últimos 60 segundos.</p>
        </Card>

        <Card title="Usuários online">
          <p className="text-4xl font-semibold text-white">{summary?.onlineUsers ?? 0}</p>
          <p className="mt-2 text-sm text-slate-300">Aplicativo aberto e heartbeat dentro do intervalo normal.</p>
        </Card>

        <Card title="Reconectando">
          <p className="text-4xl font-semibold text-white">{summary?.reconnectingUsers ?? 0}</p>
          <p className="mt-2 text-sm text-slate-300">Heartbeat entre 35 e 60 segundos.</p>
        </Card>

        <Card title="Usuários offline">
          <p className="text-4xl font-semibold text-white">{summary?.offlineUsers ?? 0}</p>
          <p className="mt-2 text-sm text-slate-300">Heartbeat expirado ou app fechado.</p>
        </Card>

        <Card title="Lives elegíveis">
          <p className="text-4xl font-semibold text-white">{summary?.liveOnlineUsers ?? 0}</p>
          <p className="mt-2 text-sm text-slate-300">Canal LIVE + app conectado, elegível para rotação automática.</p>
        </Card>

        <Card title="Lives online">
          <p className="text-4xl font-semibold text-white">{summary?.liveOnlineUsers ?? 0}</p>
          <p className="mt-2 text-sm text-slate-300">Canais Kick marcados como online no status do app.</p>
        </Card>
      </div>

      <Card title="Operação diária">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-slate-300">
            A gestão detalhada de presença, filtros, busca e painel lateral foi centralizada na página Usuários para evitar duplicidade.
          </p>
          <button
            type="button"
            onClick={() => setAdminView('users')}
            className="rounded-xl border border-[#70ff00]/35 bg-[#70ff00]/14 px-4 py-2 text-sm font-semibold text-[#ccff9e] transition-colors hover:border-[#70ff00]/55"
          >
            Abrir Usuários
          </button>
        </div>
      </Card>
    </div>
  );
}



