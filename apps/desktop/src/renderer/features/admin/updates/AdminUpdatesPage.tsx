import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { AppIcon } from '../../../components/ui/AppIcon';
import { Card } from '../../../components/ui/Card';
import { useUpdateStore } from '../../../store/updateStore';

const CHANGELOG = [
  {
    version: '0.1.36',
    date: '10/07/2026',
    notes:
      'Lives agora carregam automaticamente sem clicar em abrir player, com automacao no topo e trocas baseadas em canais realmente LIVE na Kick.'
  },
  {
    version: '0.1.32',
    date: '09/07/2026',
    notes:
      'Botao Aplicar agora forca a automacao imediatamente e remove canais que nao aparecem como LIVE na Kick.'
  },
  {
    version: '0.1.31',
    date: '08/07/2026',
    notes:
      'Slots manuais agora também saem/trocam quando offline; detector de offline no player ficou mais robusto.'
  },
  {
    version: '0.1.30',
    date: '08/07/2026',
    notes:
      'Filtro de offline reforcado com consulta na API da Kick para manter apenas streamers realmente LIVE nos slots automaticos.'
  },
  {
    version: '0.1.29',
    date: '08/07/2026',
    notes:
      'Remocao da fila global da tela admin e troca automatica reforcada para limpar/trocar slots com canais offline.'
  },
  {
    version: '0.1.28',
    date: '08/07/2026',
    notes:
      'Botao de pular canais offline agora detecta offline real do player Kick e remove/troca canais offline automaticamente.'
  },
  {
    version: '0.1.27',
    date: '08/07/2026',
    notes:
      'Correcao do auto carregamento de lives para voltar a abrir canais configurados mesmo com rotacao OFF.'
  },
  {
    version: '0.1.26',
    date: '08/07/2026',
    notes:
      'Correção do carregamento automático para não puxar canais offline quando o gerenciamento automático está desligado.'
  },
  {
    version: '0.1.25',
    date: '07/07/2026',
    notes:
      'Novos usuarios agora entram auto aprovados (sem etapa manual de aprovacao), mantendo apenas bloqueio/desbloqueio e permissao de admin no painel.'
  },
  {
    version: '0.1.24',
    date: '07/07/2026',
    notes:
      'Lives agora carregam automaticamente sem clicar em abrir player, com rotacao ON/OFF no topo e troca automatica entre canais online ativos a cada 1 hora.'
  },
  {
    version: '0.1.23',
    date: '05/07/2026',
    notes: 'Correcao visual do branding no topo e sidebar, removendo sobreposicao e compactacao do logo.'
  },
  {
    version: '0.1.22',
    date: '05/07/2026',
    notes: 'Release de update para validacao imediata do fluxo de atualizacao no app instalado.'
  },
  {
    version: '0.1.21',
    date: '05/07/2026',
    notes: 'Release de update com identidade visual refinada e icones do instalador atualizados para a nova marca.'
  },
  {
    version: '0.1.20',
    date: '05/07/2026',
    notes: 'Slots com canal salvo manualmente agora ficam protegidos e nao sao alterados pelo gerenciamento automatico.'
  },
  {
    version: '0.1.19',
    date: '05/07/2026',
    notes: 'Atualizacao de identidade visual com novo icone na interface e no executavel.'
  },
  {
    version: '0.1.0',
    date: '04/07/2026',
    notes: 'Novo shell premium, dashboard refeito, painel admin enxuto, player com qualidade persistente e base de auto update.'
  }
];

export function AdminUpdatesPage(): JSX.Element {
  const updateState = useUpdateStore((state) => state.state);
  const checkUpdates = useUpdateStore((state) => state.check);

  return (
    <div className="animate-fadeIn space-y-6">
      <AdminPageHeader title="Atualizações" description="Versão instalada, canal de distribuição e ações de auto update." />

      <div className="grid gap-4 md:grid-cols-[0.9fr_1.1fr]">
        <Card title="Versão instalada">
          <p className="text-4xl font-semibold text-white">{updateState?.currentVersion ?? '--'}</p>
          <p className="mt-3 text-sm text-slate-300">{updateState?.message ?? 'Canal de atualização pronto para GitHub Releases.'}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={() => void checkUpdates()} className="action-chip">
              <AppIcon name="update" className="h-4 w-4" />
              Verificar
            </button>
          </div>
        </Card>

        <Card title="Histórico">
          <ul className="space-y-3">
            {CHANGELOG.map((entry) => (
              <li key={entry.version} className="rounded-3xl border border-white/10 bg-black/10 p-4 text-sm">
                <p className="font-medium text-white">
                  v{entry.version} <span className="text-xs font-normal text-slate-500">— {entry.date}</span>
                </p>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">{entry.notes}</p>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}



