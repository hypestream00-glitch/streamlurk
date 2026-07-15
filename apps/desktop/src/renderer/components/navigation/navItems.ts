import type { AppIconName } from '../ui/AppIcon';
import type { AppView } from '../../store/navigationStore';

export interface NavItem {
  view: AppView;
  label: string;
  icon: AppIconName;
}

export const NAV_ITEMS: NavItem[] = [
  { view: 'dashboard', label: 'Home', icon: 'dashboard' },
  { view: 'lives', label: 'Lives', icon: 'live' },
  { view: 'community', label: 'Comunidade', icon: 'community' },
  { view: 'announcements', label: 'Avisos', icon: 'announcement' },
  { view: 'events', label: 'Eventos', icon: 'event' },
  { view: 'stats', label: 'Estatísticas', icon: 'stats' },
  { view: 'settings', label: 'Configurações', icon: 'settings' }
];



