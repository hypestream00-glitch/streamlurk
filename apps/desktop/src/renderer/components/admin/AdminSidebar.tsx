import { AppIcon } from '../ui/AppIcon';
import streamlurkEmblem from '../../assets/streamlurk-emblem.svg';
import { useAuthStore } from '../../store/authStore';
import { useAdminNavigationStore } from '../../store/adminNavigationStore';

import { ADMIN_NAV_ITEMS } from './adminNavItems';

export function AdminSidebar(): JSX.Element {
  const currentView = useAdminNavigationStore((state) => state.currentView);
  const setView = useAdminNavigationStore((state) => state.setView);
  const username = useAuthStore((state) => state.session?.profile.username ?? 'Admin');

  return (
    <aside className="minimal-panel flex h-full w-60 shrink-0 flex-col p-3">
      <div className="mb-3 flex items-center gap-3 border-b border-white/10 pb-3">
        <div className="neon-glow flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl border border-[#70ff00]/30 bg-[#70ff00]/12">
          <img src={streamlurkEmblem} alt="StreamLurk" className="h-7 w-7 object-contain" />
        </div>
        <div className="flex min-w-0 flex-col leading-none">
          <span className="text-sm font-semibold tracking-tight text-white">StreamLurk</span>
          <span className="mt-1 text-[10px] uppercase tracking-[0.2em] text-slate-500">Admin</span>
        </div>
      </div>

      <nav className="flex-1 space-y-1.5">
        {ADMIN_NAV_ITEMS.map((item) => {
          const isActive = currentView === item.view;
          return (
            <button
              key={item.view}
              type="button"
              onClick={() => setView(item.view)}
              className={`group flex w-full items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-all duration-200 ${
                isActive
                  ? 'border-[#70ff00]/30 bg-[#70ff00]/10 text-[#c9ff93]'
                  : 'border-transparent text-slate-400 hover:border-white/10 hover:bg-white/[0.04] hover:text-white'
              }`}
            >
              <span className={`rounded-lg p-1.5 ${isActive ? 'bg-[#70ff00]/12' : 'bg-white/[0.04]'}`}>
                <AppIcon name={item.icon} className="h-3.5 w-3.5" />
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mt-2 border-t border-white/10 pt-3">
        <p className="text-xs uppercase tracking-[0.2em] text-slate-500">Conectado como</p>
        <p className="mt-1 truncate text-xs font-medium text-white">{username}</p>
      </div>
    </aside>
  );
}



