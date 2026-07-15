import { AuthLayout } from '../../components/auth/AuthLayout';
import { useAuthStore } from '../../store/authStore';

export function BlockedAccountPage(): JSX.Element {
  const signOut = useAuthStore((state) => state.signOut);
  const blockedReason = useAuthStore((state) => state.session?.profile.blockedReason ?? null);

  return (
    <AuthLayout title="Conta bloqueada">
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10 text-2xl">
          🚫
        </span>
        <p className="text-sm text-neutral-300">Sua conta foi bloqueada.</p>
        {blockedReason && <p className="text-xs text-neutral-600">Motivo: {blockedReason}</p>}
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



