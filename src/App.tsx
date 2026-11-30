import {
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  FileText,
  History,
  KeyRound,
  Laptop,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  RotateCcw,
  Send,
  Settings,
  Shield,
  User,
  Users,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch, getAccessToken, setAccessToken } from './lib/api';
import { AdminWorkspace, type AdminSection } from './pages/AdminWorkspace';
import { AuthView, ForcePasswordChangeView } from './pages/AuthView';
import { StaffWorkspace, type StaffSection } from './pages/StaffWorkspace';
import type { UserProfile } from './types';

interface NavItem<T extends string> {
  id: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ADMIN_NAV: Array<NavItem<AdminSection>> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'requisitions', label: 'Requisitions', icon: ClipboardCheck },
  { id: 'reservations', label: 'Reservations', icon: CalendarClock },
  { id: 'issuance', label: 'Equipment Issuance', icon: Send },
  { id: 'returns', label: 'Equipment Returns', icon: RotateCcw },
  { id: 'borrowed', label: 'Borrowed Equipment', icon: PackageCheck },
  { id: 'overdue', label: 'Overdue Equipment', icon: AlertTriangle },
  { id: 'inventory', label: 'Equipment Inventory', icon: Laptop },
  { id: 'categories', label: 'Equipment Categories', icon: Layers },
  { id: 'staff', label: 'Staff Management', icon: Users },
  { id: 'departments', label: 'Departments', icon: Building2 },
  { id: 'reports', label: 'Reports & Analytics', icon: BarChart3 },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'audit', label: 'Audit Logs', icon: Shield },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'profile', label: 'Profile & Biometrics', icon: User },
];

const STAFF_NAV: Array<NavItem<StaffSection>> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'available', label: 'Available Equipment', icon: Laptop },
  { id: 'request', label: 'Request Equipment', icon: FileText },
  { id: 'requisitions', label: 'My Requisitions', icon: ClipboardList },
  { id: 'reservations', label: 'My Reservations', icon: CalendarClock },
  { id: 'borrowed', label: 'My Borrowed Equipment', icon: PackageCheck },
  { id: 'history', label: 'Borrowing History', icon: History },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'profile', label: 'My Profile & Biometrics', icon: User },
  { id: 'password', label: 'Change Password', icon: KeyRound },
];

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checkingSession, setCheckingSession] = useState<boolean>(() => Boolean(getAccessToken()));
  const [adminSection, setAdminSection] = useState<AdminSection>('dashboard');
  const [staffSection, setStaffSection] = useState<StaffSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const existingToken = getAccessToken();
    if (!existingToken) {
      setCheckingSession(false);
      return;
    }
    let cancelled = false;
    apiFetch<{ user: UserProfile }>('/api/auth/me')
      .then((res) => {
        if (!cancelled) {
          setUser(res.user);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAccessToken(null);
          setUser(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setCheckingSession(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    const interval = setInterval(() => {
      apiFetch<{ user: UserProfile }>('/api/auth/me')
        .then((res) => setUser(res.user))
        .catch(() => {
          setAccessToken(null);
          setUser(null);
        });
    }, 60_000);
    return () => clearInterval(interval);
  }, [user?.id]);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    }
    setAccessToken(null);
    setUser(null);
    setAdminSection('dashboard');
    setStaffSection('dashboard');
  }

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#0B0B14] flex items-center justify-center p-6">
        <div className="text-sm text-slate-300">Restoring session...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthView
        onAuthenticated={(u) => {
          setUser(u);
          setAdminSection('dashboard');
          setStaffSection('dashboard');
        }}
      />
    );
  }

  if (user.must_change_password === 1) {
    return (
      <ForcePasswordChangeView
        user={user}
        onCompleted={(updated) => setUser(updated)}
        onLogout={() => void handleLogout()}
      />
    );
  }

  const isAdmin = user.role === 'ADMIN';
  const navItems = isAdmin ? ADMIN_NAV : STAFF_NAV;
  const activeId = isAdmin ? adminSection : staffSection;
  const activeLabel = navItems.find((n) => n.id === activeId)?.label || 'Dashboard';

  function selectNav(id: string) {
    if (isAdmin) {
      setAdminSection(id as AdminSection);
    } else {
      setStaffSection(id as StaffSection);
    }
    setMobileMenuOpen(false);
  }

  const sidebarContent = (
    <div className="h-full flex flex-col bg-[#0B0B14] text-white relative overflow-hidden">
      <div
        className="pointer-events-none absolute -top-24 -left-16 w-64 h-64 rounded-full bg-indigo-600/20 blur-3xl"
        aria-hidden="true"
      />
      <div className="relative z-10 px-5 py-5 border-b border-white/10">
        <div className="w-14 h-14 rounded-full bg-white p-0.5 shadow-sm mb-3 overflow-hidden">
          <img
            src="/assets/aistudio/Screenshot_2026-11-18_124954_3c9fb603.png"
            alt="Lubaga Hospital Logo"
            className="w-full h-full rounded-full object-cover object-[42%_50%] scale-[1.03]"
          />
        </div>
        <div className="text-[11px] font-medium uppercase tracking-wider text-slate-300">
          Lubaga Hospital IT Desk
        </div>
        <div className="mt-1 text-sm font-bold text-white leading-snug">
          Equipment Accountability
        </div>
      </div>

      <nav className="relative z-10 flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Primary Navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectNav(item.id)}
              className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium rounded-md transition-colors text-left ${
                active
                  ? 'bg-[#2563EB] text-white font-semibold shadow-sm'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'notifications' && user.unread_notifications > 0 && (
                <span
                  className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded ${
                    active ? 'bg-white text-[#0B0B14] font-semibold' : 'bg-amber-500 text-slate-950 font-semibold'
                  }`}
                >
                  {user.unread_notifications}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10">
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 hover:text-white rounded-md transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex">
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{sidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close menu"
          />
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="absolute top-3 right-3 p-2 bg-white rounded-md text-slate-900"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded border border-slate-300 text-slate-700 hover:bg-slate-50"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs sm:text-sm text-slate-500 truncate">
              <span>{isAdmin ? 'IT Administration' : 'Staff Portal'}</span>
              <span className="mx-2" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900">{activeLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => selectNav('notifications')}
              className="relative p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {user.unread_notifications > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 bg-red-600 text-white text-[10px] font-mono font-bold rounded flex items-center justify-center tabular-nums">
                  {user.unread_notifications}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => selectNav('profile')}
              className="text-right hover:opacity-80 transition-opacity"
            >
              <div className="text-xs font-semibold text-slate-900 whitespace-nowrap">{user.full_name}</div>
              <div className="text-[11px] text-slate-500 whitespace-nowrap">
                {user.staff_number} · {user.role === 'ADMIN' ? 'IT Admin' : user.department_code}
              </div>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          {isAdmin ? (
            <AdminWorkspace
              user={user}
              section={adminSection}
              onNavigate={setAdminSection}
              onUserUpdated={setUser}
              onUnreadChange={(cnt) => setUser((prev) => (prev ? { ...prev, unread_notifications: cnt } : prev))}
            />
          ) : (
            <StaffWorkspace
              user={user}
              section={staffSection}
              onNavigate={setStaffSection}
              onUserUpdated={setUser}
              onUnreadChange={(cnt) => setUser((prev) => (prev ? { ...prev, unread_notifications: cnt } : prev))}
            />
          )}
        </main>
      </div>
    </div>
  );
}
