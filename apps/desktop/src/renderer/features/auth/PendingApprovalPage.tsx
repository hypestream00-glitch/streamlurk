import { AuthLayout } from '../../components/auth/AuthLayout';
import { useAuthStore } from '../../store/authStore';

export function PendingApprovalPage(): JSX.Element {
  const signOut = useAuthStore((state) => state.signOut);

  return (
    <AuthLayout title="Conta em análise">
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-elevated text-2xl">
          ⏳
        </span>
        <p className="text-sm text-neutral-300">Aguardando aprovação do administrador.</p>
        <p className="text-xs text-neutral-600">
          Você receberá acesso assim que sua conta for revisada pela equipe do StreamLurk.
        </p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-2 text-xs text-neutral-500 transition-colors duration-150 hover:text-primary"
        >
          Sair
        </button>
      </div>
    </AuthLayout>
  );
}



