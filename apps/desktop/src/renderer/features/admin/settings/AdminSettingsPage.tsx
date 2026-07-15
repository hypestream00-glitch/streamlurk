import { useState } from 'react';

import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { Button } from '../../../components/ui/Button';
import { FormField } from '../../../components/ui/FormField';
import { TextareaField } from '../../../components/ui/TextareaField';
import { Toggle } from '../../../components/ui/Toggle';

export function AdminSettingsPage(): JSX.Element {
  const [maintenanceLock, setMaintenanceLock] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const [minVersion, setMinVersion] = useState('0.1.0');

  return (
    <div className="animate-fadeIn">
      <AdminPageHeader
        title="Configurações"
        description="Controles gerais do aplicativo (pré-visualização, ainda sem backend)"
      />

      <div className="max-w-lg space-y-5 rounded-xl border border-border bg-surface p-5">
        <Toggle
          label="Bloqueio de manutenção"
          description="Impede o acesso de todos os usuários imediatamente"
          checked={maintenanceLock}
          onChange={setMaintenanceLock}
        />
        <TextareaField
          label="Mensagem de manutenção"
          rows={3}
          value={maintenanceMessage}
          onChange={(event) => setMaintenanceMessage(event.target.value)}
        />
        <FormField
          label="Versão mínima exigida"
          value={minVersion}
          onChange={(event) => setMinVersion(event.target.value)}
        />
        <Button type="button">Salvar configurações</Button>
      </div>
    </div>
  );
}



