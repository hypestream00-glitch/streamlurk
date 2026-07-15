import { useEffect } from 'react';

import { useAuthStore } from '../store/authStore';
import { useUpdateStore } from '../store/updateStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import { MandatoryUpdatePage } from '../features/updates/MandatoryUpdatePage';

import { AdminShell } from './AdminShell';
import { AppShell } from './AppShell';

export function AuthorizedArea(): JSX.Element {
  const isAdmin = useAuthStore((state) => state.session?.profile.role === 'admin');
  const mode = useWorkspaceStore((state) => state.mode);
  const setMode = useWorkspaceStore((state) => state.setMode);
  const updateState = useUpdateStore((state) => state.state);

  // Trava de segurança: se por algum motivo o modo admin ficar ativo para um
  // usuário sem o papel de admin (ex: sessão trocada em runtime), volta ao app.
  useEffect(() => {
    if (mode === 'admin' && !isAdmin) {
      setMode('app');
    }
  }, [mode, isAdmin, setMode]);

  if (mode === 'admin' && isAdmin) {
    return <AdminShell />;
  }

  if (updateState?.blockUsage) {
    return <MandatoryUpdatePage />;
  }

  return <AppShell />;
}



