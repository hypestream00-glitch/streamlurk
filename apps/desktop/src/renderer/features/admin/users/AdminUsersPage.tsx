import { useEffect, useMemo, useState } from 'react';

import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { AdminTable, tdClass } from '../../../components/admin/AdminTable';
import { StatusBadge } from '../../../components/admin/StatusBadge';
import { Card } from '../../../components/ui/Card';
import { useAdminUsersStore } from '../../../store/adminUsersStore';

const STATUS_MAP: Record<'approved' | 'pending' | 'blocked', { label: string; tone: 'positive' | 'neutral' | 'critical' }> = {
  approved: { label: 'Aprovado', tone: 'positive' },
  pending: { label: 'Pendente', tone: 'neutral' },
  blocked: { label: 'Bloqueado', tone: 'critical' }
};

const APP_MAP: Record<'online' | 'reconnecting' | 'offline', { label: string; tone: 'positive' | 'negative' | 'neutral' }> = {
  online: { label: 'ONLINE', tone: 'positive' },
  reconnecting: { label: 'RECONECTANDO', tone: 'negative' },
  offline: { label: 'OFFLINE', tone: 'neutral' }
};

const FILTERS = ['all', 'online', 'reconnecting', 'offline', 'live-online'] as const;
type PresenceFilter = (typeof FILTERS)[number];

const ROLE_MAP: Record<'admin' | 'user', { label: string; tone: 'positive' | 'neutral' }> = {
  admin: { label: 'Admin', tone: 'positive' },
  user: { label: 'Usuário', tone: 'neutral' }
};

function formatRelativeTime(value: string | null): string {
  if (!value) return 'Sem registro';

  const diffSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 1000));
  if (diffSeconds < 5) return 'Agora';
  if (diffSeconds < 60) return `há ${diffSeconds} segundos`;

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `há ${diffMinutes} min`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `há ${diffHours} h`;

  const diffDays = Math.floor(diffHours / 24);
  return `há ${diffDays} dias`;
}

export function AdminUsersPage(): JSX.Element {
  const users = useAdminUsersStore((state) => state.users);
  const summary = useAdminUsersStore((state) => state.summary);
  const isLoading = useAdminUsersStore((state) => state.isLoading);
  const errorMessage = useAdminUsersStore((state) => state.errorMessage);
  const bootstrap = useAdminUsersStore((state) => state.bootstrap);
  const updateUser = useAdminUsersStore((state) => state.updateUser);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PresenceFilter>('all');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!selectedUserId && users[0]?.userId) {
      setSelectedUserId(users[0].userId);
    }
  }, [selectedUserId, users]);

  const filteredUsers = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return users.filter((user) => {
      const matchesQuery =
        normalizedQuery.length === 0 ||
        user.name.toLowerCase().includes(normalizedQuery) ||
        user.channel?.toLowerCase().includes(normalizedQuery) ||
        user.email?.toLowerCase().includes(normalizedQuery);

      const matchesFilter =
        filter === 'all' ||
        (filter === 'online' && user.appStatus === 'online') ||
        (filter === 'reconnecting' && user.appStatus === 'reconnecting') ||
        (filter === 'offline' && user.appStatus === 'offline') ||
        (filter === 'live-online' && user.liveOnline);

      return matchesQuery && matchesFilter;
    });
  }, [filter, query, users]);

  const selectedUser = filteredUsers.find((user) => user.userId === selectedUserId) ?? filteredUsers[0] ?? null;

  const handleStatusChange = async (userId: string, nextStatus: 'approved' | 'blocked'): Promise<void> => {
    await updateUser(userId, { status: nextStatus, blockedReason: nextStatus === 'blocked' ? 'Bloqueado pelo administrador.' : null });
  };

  const handleRoleChange = async (userId: string, role: 'admin' | 'user'): Promise<void> => {
    await updateUser(userId, { role });
  };

  return (
    <div className="animate-fadeIn space-y-4">
      <AdminPageHeader
        title="Usuários"
        description={`${summary?.totalUsers ?? users.length} contas na comunidade, com presença do app separada do status real LIVE na Kick.`}
      />

      {errorMessage && <p className="mb-3 text-sm text-red-400">{errorMessage}</p>}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setFilter(item)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors duration-150 ${
                filter === item
                  ? 'border-[#70ff00]/35 bg-[#70ff00]/14 text-[#ccff9e]'
                  : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-white'
              }`}
            >
              {item === 'all' ? 'Todos' : item === 'live-online' ? 'Live Online' : item === 'reconnecting' ? 'Reconectando' : item === 'online' ? 'Online' : 'Offline'}
            </button>
          ))}
        </div>

        <label className="flex min-w-[260px] items-center rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-slate-300">
          <span className="mr-2 text-slate-500">Buscar</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nome, canal ou email"
            className="w-full bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
          />
        </label>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.35fr_0.65fr]">
        <Card title="Tabela de usuários">
          {isLoading ? (
            <p className="text-sm text-slate-400">Carregando usuários...</p>
          ) : (
            <AdminTable columns={['Nome', 'Canal', 'Conta', 'App', 'Última conexão', 'Ações']}>
              {filteredUsers.length === 0 ? (
                <tr>
                  <td className={tdClass} colSpan={6}>
                    Nenhum usuário encontrado com os filtros atuais.
                  </td>
                </tr>
              ) : (
                filteredUsers.map((user) => (
                  <tr key={user.userId} className="cursor-pointer transition-colors hover:bg-white/[0.03]" onClick={() => setSelectedUserId(user.userId)}>
                    <td className={tdClass}>
                      <p className="font-medium text-white">{user.name}</p>
                      <p className="text-xs text-neutral-500">{user.email ?? '--'}</p>
                    </td>
                    <td className={tdClass}>{user.channel ?? '--'}</td>
                    <td className={tdClass}>
                      <StatusBadge label={STATUS_MAP[user.accountStatus].label} tone={STATUS_MAP[user.accountStatus].tone} />
                    </td>
                    <td className={tdClass}>
                      <StatusBadge label={APP_MAP[user.appStatus].label} tone={APP_MAP[user.appStatus].tone} />
                    </td>
                    <td className={tdClass}>{formatRelativeTime(user.lastHeartbeat ?? user.connectedAt ?? user.appLastSeen)}</td>
                    <td className={tdClass}>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleStatusChange(user.userId, user.accountStatus === 'blocked' ? 'approved' : 'blocked');
                          }}
                          className="rounded-md border border-border px-2.5 py-1 text-xs text-neutral-400 transition-colors duration-150 hover:border-neutral-500 hover:text-neutral-200"
                        >
                          {user.accountStatus === 'blocked' ? 'Desbloquear' : 'Bloquear'}
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleRoleChange(user.userId, user.role === 'admin' ? 'user' : 'admin');
                          }}
                          className="rounded-md border border-border px-2.5 py-1 text-xs text-neutral-400 transition-colors duration-150 hover:border-primary/40 hover:text-primary"
                        >
                          {user.role === 'admin' ? 'Remover admin' : 'Tornar admin'}
                        </button>
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            setSelectedUserId(user.userId);
                          }}
                          className="rounded-md border border-border px-2.5 py-1 text-xs text-neutral-400 transition-colors duration-150 hover:border-primary/40 hover:text-primary"
                        >
                          Ver detalhes
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </AdminTable>
          )}
        </Card>

        <Card title="Painel lateral">
          {selectedUser ? (
            <div className="space-y-4">
              <div>
                <p className="text-xl font-semibold text-white">{selectedUser.name}</p>
                <p className="text-sm text-slate-400">{selectedUser.email ?? '--'}</p>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Conta</p>
                  <StatusBadge label={STATUS_MAP[selectedUser.accountStatus].label} tone={STATUS_MAP[selectedUser.accountStatus].tone} />
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Função</p>
                  <StatusBadge label={ROLE_MAP[selectedUser.role].label} tone={ROLE_MAP[selectedUser.role].tone} />
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">App</p>
                  <StatusBadge label={APP_MAP[selectedUser.appStatus].label} tone={APP_MAP[selectedUser.appStatus].tone} />
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Online desde</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.connectedAt ? new Date(selectedUser.connectedAt).toLocaleString('pt-BR') : '--'}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Último heartbeat</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.lastHeartbeat ? new Date(selectedUser.lastHeartbeat).toLocaleString('pt-BR') : '--'}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Versão</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.version ?? '--'}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Dispositivo</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.deviceId ?? '--'}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Live</p>
                  <StatusBadge label={selectedUser.liveOnline ? 'ONLINE' : 'OFFLINE'} tone={selectedUser.liveOnline ? 'positive' : 'neutral'} />
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Slots ocupados</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.slotCount}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Filas</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.queueCount}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Pontos</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.points}</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 p-3">
                  <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Canal</p>
                  <p className="mt-1 text-sm text-white">{selectedUser.channel ?? '--'}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleStatusChange(selectedUser.userId, selectedUser.accountStatus === 'blocked' ? 'approved' : 'blocked')}
                  className="rounded-md border border-border px-2.5 py-1 text-xs text-neutral-400 transition-colors duration-150 hover:border-neutral-500 hover:text-neutral-200"
                >
                  {selectedUser.accountStatus === 'blocked' ? 'Desbloquear conta' : 'Bloquear conta'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleRoleChange(selectedUser.userId, selectedUser.role === 'admin' ? 'user' : 'admin')}
                  className="rounded-md border border-border px-2.5 py-1 text-xs text-neutral-400 transition-colors duration-150 hover:border-primary/40 hover:text-primary"
                >
                  {selectedUser.role === 'admin' ? 'Remover admin' : 'Tornar admin'}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedUserId(null)}
                  className="rounded-md border border-border px-2.5 py-1 text-xs text-neutral-400 transition-colors duration-150 hover:border-primary/40 hover:text-primary"
                >
                  Limpar seleção
                </button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-400">Selecione um usuário para ver detalhes de presença, fila e pontos.</p>
          )}
        </Card>
      </div>
    </div>
  );
}



