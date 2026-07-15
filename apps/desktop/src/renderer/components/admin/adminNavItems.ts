import type { AppIconName } from '../ui/AppIcon';
import type { AdminView } from '../../store/adminNavigationStore';

export interface AdminNavItem {
  view: AdminView;
  label: string;
  icon: AppIconName;
}

export const ADMIN_NAV_ITEMS: AdminNavItem[] = [
  { view: 'dashboard', label: 'Dashboard admin', icon: 'admin' },
  { view: 'users', label: 'Usuários', icon: 'community' },
  { view: 'lives', label: 'Lives', icon: 'live' },
  { view: 'campaigns', label: 'Campanhas', icon: 'spark' },
  { view: 'announcements', label: 'Avisos', icon: 'announcement' },
  { view: 'events', label: 'Eventos', icon: 'event' },
  { view: 'settings', label: 'Configurações', icon: 'settings' },
  { view: 'logs', label: 'Logs', icon: 'stats' },
  { view: 'licenses', label: 'Licenças', icon: 'star' },
  { view: 'updates', label: 'Atualizações', icon: 'update' }
];



