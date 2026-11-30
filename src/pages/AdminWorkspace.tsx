import { useState } from 'react';
import { NotificationsView, ProfileAndSecurityView } from '../components/NotificationsAndProfile';
import type { UserProfile } from '../types';
import {
  AdminCategoriesView,
  AdminDashboardView,
  AdminDepartmentsView,
  AdminInventoryView,
  AdminStaffView,
  type AdminSection,
} from './admin/AdminCoreViews';
import {
  AdminAuditLogsView,
  AdminBorrowedAndOverdueView,
  AdminIssuanceView,
  AdminReportsView,
  AdminRequisitionsView,
  AdminReservationsView,
  AdminReturnsView,
  AdminSettingsView,
} from './admin/AdminOperationsViews';

export type { AdminSection };

export function AdminWorkspace({
  user,
  section,
  onNavigate,
  onUserUpdated,
  onUnreadChange,
}: {
  user: UserProfile;
  section: AdminSection;
  onNavigate: (sec: AdminSection) => void;
  onUserUpdated: (u: UserProfile) => void;
  onUnreadChange: (count: number) => void;
}) {
  const [preselectedReservationId, setPreselectedReservationId] = useState<number | null>(null);

  switch (section) {
    case 'staff':
      return <AdminStaffView />;
    case 'departments':
      return <AdminDepartmentsView />;
    case 'categories':
      return <AdminCategoriesView />;
    case 'inventory':
      return <AdminInventoryView />;
    case 'requisitions':
      return <AdminRequisitionsView onNavigateToReservations={() => onNavigate('reservations')} />;
    case 'reservations':
      return (
        <AdminReservationsView
          onGoToIssue={(resvId) => {
            setPreselectedReservationId(resvId);
            onNavigate('issuance');
          }}
        />
      );
    case 'issuance':
      return <AdminIssuanceView preselectedReservationId={preselectedReservationId} />;
    case 'returns':
      return <AdminReturnsView />;
    case 'borrowed':
      return <AdminBorrowedAndOverdueView onlyOverdue={false} />;
    case 'overdue':
      return <AdminBorrowedAndOverdueView onlyOverdue={true} />;
    case 'reports':
      return <AdminReportsView />;
    case 'notifications':
      return <NotificationsView onUnreadChange={onUnreadChange} />;
    case 'audit':
      return <AdminAuditLogsView />;
    case 'settings':
      return <AdminSettingsView />;
    case 'profile':
      return <ProfileAndSecurityView user={user} onUserUpdated={onUserUpdated} />;
    default:
      return <AdminDashboardView onNavigate={onNavigate} />;
  }
}
