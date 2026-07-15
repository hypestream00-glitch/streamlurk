import { AdminHeader } from '../components/admin/AdminHeader';
import { AdminSidebar } from '../components/admin/AdminSidebar';
import { AdminAnnouncementsPage } from '../features/admin/announcements/AdminAnnouncementsPage';
import { AdminCampaignsPage } from '../features/admin/campaigns/AdminCampaignsPage';
import { AdminDashboardPage } from '../features/admin/dashboard/AdminDashboardPage';
import { AdminEventsPage } from '../features/admin/events/AdminEventsPage';
import { AdminLicensesPage } from '../features/admin/licenses/AdminLicensesPage';
import { AdminLivesPage } from '../features/admin/lives/AdminLivesPage';
import { AdminLogsPage } from '../features/admin/logs/AdminLogsPage';
import { AdminSettingsPage } from '../features/admin/settings/AdminSettingsPage';
import { AdminUpdatesPage } from '../features/admin/updates/AdminUpdatesPage';
import { AdminUsersPage } from '../features/admin/users/AdminUsersPage';
import { useAdminNavigationStore } from '../store/adminNavigationStore';
import type { AdminView } from '../store/adminNavigationStore';

const ADMIN_VIEWS: Record<AdminView, () => JSX.Element> = {
  dashboard: AdminDashboardPage,
  users: AdminUsersPage,
  lives: AdminLivesPage,
  campaigns: AdminCampaignsPage,
  announcements: AdminAnnouncementsPage,
  events: AdminEventsPage,
  settings: AdminSettingsPage,
  logs: AdminLogsPage,
  licenses: AdminLicensesPage,
  updates: AdminUpdatesPage
};

export function AdminShell(): JSX.Element {
  const currentView = useAdminNavigationStore((state) => state.currentView);
  const CurrentPage = ADMIN_VIEWS[currentView];

  return (
    <div className="relative flex h-screen w-screen overflow-hidden bg-[#0b0d10] text-neutral-100">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_10%_0%,rgba(112,255,0,0.1),transparent_30%)]" />
      <div className="relative z-10 flex h-full w-full gap-3 p-3">
        <AdminSidebar />
        <div className="minimal-panel flex flex-1 flex-col overflow-hidden">
          <AdminHeader />
          <main className="flex-1 overflow-y-auto p-3">
            <CurrentPage />
          </main>
        </div>
      </div>
    </div>
  );
}



