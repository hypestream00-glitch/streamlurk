import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { AdminTable, tdClass } from '../../../components/admin/AdminTable';
import { StatusBadge } from '../../../components/admin/StatusBadge';

interface LicenseRow {
  id: string;
  user: string;
  status: 'active' | 'expired' | 'blocked';
  expiresAt: string;
}

const MOCK_LICENSES: LicenseRow[] = [
  { id: '1', user: 'Ana Souza', status: 'active', expiresAt: '12/12/2026' },
  { id: '2', user: 'Bruno Lima', status: 'active', expiresAt: '30/09/2026' },
  { id: '3', user: 'Carla Dias', status: 'expired', expiresAt: '01/06/2026' },
  { id: '4', user: 'Diego Alves', status: 'blocked', expiresAt: '—' }
];

const STATUS_MAP: Record<LicenseRow['status'], { label: string; tone: 'positive' | 'negative' | 'critical' }> = {
  active: { label: 'Ativa', tone: 'positive' },
  expired: { label: 'Expirada', tone: 'negative' },
  blocked: { label: 'Bloqueada', tone: 'critical' }
};

export function AdminLicensesPage(): JSX.Element {
  return (
    <div className="animate-fadeIn">
      <AdminPageHeader title="Licenças" description="Tabela de licenças da comunidade (placeholder)" />

      <AdminTable columns={['Usuário', 'Status', 'Expira em']}>
        {MOCK_LICENSES.map((license) => (
          <tr key={license.id}>
            <td className={tdClass}>{license.user}</td>
            <td className={tdClass}>
              <StatusBadge label={STATUS_MAP[license.status].label} tone={STATUS_MAP[license.status].tone} />
            </td>
            <td className={tdClass}>{license.expiresAt}</td>
          </tr>
        ))}
      </AdminTable>
    </div>
  );
}



