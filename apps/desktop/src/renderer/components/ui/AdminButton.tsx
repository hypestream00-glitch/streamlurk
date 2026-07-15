import { AppIcon } from './AppIcon';

interface AdminButtonProps {
  visible: boolean;
  onClick: () => void;
}

export function AdminButton({ visible, onClick }: AdminButtonProps): JSX.Element | null {
  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={onClick}
      className="neon-glow inline-flex items-center gap-2 rounded-xl border border-[#70ff00]/35 bg-[#70ff00]/14 px-4 py-2 text-sm font-semibold uppercase tracking-[0.1em] text-[#d8ffb0] transition-transform duration-150 hover:scale-[1.02]"
    >
      <AppIcon name="admin" className="h-4 w-4" />
      PAINEL ADMIN
    </button>
  );
}
