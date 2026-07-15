import { AppLayout } from '../components/layout/AppLayout';
import { TopBar } from '../components/layout/TopBar';
import { AboutPage } from '../features/settings/AboutPage';
import { LivesPage } from '../features/lives/LivesPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { useNavigationStore } from '../store/navigationStore';
import type { AppView } from '../store/navigationStore';

const VIEWS: Record<AppView, JSX.Element> = {
  dashboard: <LivesPage />,
  lives: <LivesPage />,
  community: <LivesPage />,
  announcements: <LivesPage />,
  events: <LivesPage />,
  stats: <LivesPage />,
  settings: <SettingsPage />,
  about: <AboutPage />
};

export function AppShell(): JSX.Element {
  const currentView = useNavigationStore((state) => state.currentView);
  const currentPage = VIEWS[currentView];

  return (
    <AppLayout>
      <TopBar />
      <main className="main-content flex-1 overflow-y-auto p-2 lg:p-2.5">
        {currentPage}
      </main>
    </AppLayout>
  );
}



