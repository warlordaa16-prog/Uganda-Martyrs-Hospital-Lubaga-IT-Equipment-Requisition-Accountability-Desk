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
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  Shield,
  ShieldAlert,
  User,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { ApiError, apiFetch, onUnauthorizedSession, setAccessToken, setActivePortal } from './lib/api';
import { AdminWorkspace, type AdminSection } from './pages/AdminWorkspace';
import { AuthView, ForcePasswordChangeView } from './pages/AuthView';
import { StaffWorkspace, type StaffSection } from './pages/StaffWorkspace';
import type { UserProfile } from './types';

interface NavItem<T extends string> {
  id: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

type AuthStatus =
  | 'initializing'
  | 'authenticated'
  | 'unauthenticated'
  | 'expired'
  | 'connection_error';

const ADMIN_NAV: Array<NavItem<AdminSection>> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'requisitions', label: 'Booking Requests', icon: ClipboardCheck },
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
  { id: 'request', label: 'Book for Item', icon: FileText },
  { id: 'requisitions', label: 'My Bookings', icon: ClipboardList },
  { id: 'reservations', label: 'My Reservations', icon: CalendarClock },
  { id: 'borrowed', label: 'My Borrowed Equipment', icon: PackageCheck },
  { id: 'history', label: 'Borrowing History', icon: History },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'profile', label: 'My Profile & Biometrics', icon: User },
  { id: 'password', label: 'Change Password', icon: KeyRound },
];

const ADMIN_SECTION_IDS = new Set<string>(ADMIN_NAV.map((i) => i.id));
const STAFF_SECTION_IDS = new Set<string>(STAFF_NAV.map((i) => i.id));

function getUrlRouteState(): {
  wantsAdminPortal: boolean;
  wantsStaffPortal: boolean;
  adminSection: AdminSection;
  staffSection: StaffSection;
} {
  if (typeof window === 'undefined') {
    return { wantsAdminPortal: false, wantsStaffPortal: false, adminSection: 'dashboard', staffSection: 'dashboard' };
  }
  const path = window.location.pathname.toLowerCase();
  const rawHash = window.location.hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(rawHash);
  const queryParams = new URLSearchParams(window.location.search);
  const hashPortal = (hashParams.get('portal') || queryParams.get('portal') || '').toUpperCase();
  const sec = hashParams.get('sec') || queryParams.get('sec') || '';
  const wantsAdminPortal = path.startsWith('/admin') || hashPortal === 'ADMIN';
  const wantsStaffPortal = !wantsAdminPortal && hashPortal === 'STAFF';

  return {
    wantsAdminPortal,
    wantsStaffPortal,
    adminSection: ADMIN_SECTION_IDS.has(sec) ? (sec as AdminSection) : 'dashboard',
    staffSection: STAFF_SECTION_IDS.has(sec) ? (sec as StaffSection) : 'dashboard',
  };
}

function updateUrlHash(portal: 'ADMIN' | 'STAFF', section: string) {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  params.set('portal', portal);
  params.set('sec', section);
  const nextHash = `#${params.toString()}`;
  if (window.location.hash !== nextHash) {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
  }
}

class WorkspaceErrorBoundary extends React.Component<
  { children: React.ReactNode; onResetView: () => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; onResetView: () => void }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'An unexpected rendering error occurred.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
            <div className="flex items-center gap-2.5 text-red-700">
              <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-900">Portal Display Error</h2>
            </div>
            <p className="text-sm text-slate-600">{this.state.message}</p>
            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  this.props.onResetView();
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
              >
                Reset to Dashboard
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const initialRoute = getUrlRouteState();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus>('initializing');
  const [sessionNotice, setSessionNotice] = useState('');
  const [connectionErrorMsg, setConnectionErrorMsg] = useState('');
  const [wantsAdminRoute, setWantsAdminRoute] = useState<boolean>(initialRoute.wantsAdminPortal);
  const [adminSection, setAdminSection] = useState<AdminSection>(initialRoute.adminSection);
  const [staffSection, setStaffSection] = useState<StaffSection>(initialRoute.staffSection);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [liveAdminAlerts, setLiveAdminAlerts] = useState<
    Array<{ id: number; type: string; title: string; message: string; created_at: string }>
  >([]);
  const [dismissedAlertMaxId, setDismissedAlertMaxId] = useState<number>(0);

  const verifySession = useCallback(async (isInitialRestore: boolean) => {
    if (isInitialRestore) {
      setAuthStatus('initializing');
      setConnectionErrorMsg('');
    }
    const routeState = getUrlRouteState();
    if (routeState.wantsAdminPortal) {
      setActivePortal('ADMIN');
    } else if (routeState.wantsStaffPortal) {
      setActivePortal('STAFF');
    }
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
      if (!res?.user) {
        setAccessToken(null);
        setUser(null);
        setAuthStatus('unauthenticated');
        return;
      }
      const userPortal = res.user.role === 'ADMIN' ? 'ADMIN' : 'STAFF';
      setActivePortal(userPortal);
      setUser(res.user);
      setAuthStatus('authenticated');
      setSessionNotice('');
      setConnectionErrorMsg('');
      if (isInitialRestore && !routeState.wantsAdminPortal && !routeState.wantsStaffPortal) {
        setWantsAdminRoute(userPortal === 'ADMIN');
        updateUrlHash(userPortal, userPortal === 'ADMIN' ? routeState.adminSection : routeState.staffSection);
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAccessToken(null);
        setUser(null);
        const genuinelyExpired = Boolean(err.data?.expired);
        if (genuinelyExpired || (!isInitialRestore && err.status === 401)) {
          setAuthStatus('expired');
          setSessionNotice(err.message || 'Your session has expired. Please sign in again.');
        } else if (!isInitialRestore && err.status === 403) {
          setAuthStatus('expired');
          setSessionNotice(err.message || 'Your account access changed. Please sign in again.');
        } else {
          setAuthStatus('unauthenticated');
          setSessionNotice('');
        }
      } else {
        // Network / transient 5xx error: preserve existing user if already authenticated,
        // or show recoverable connection screen on initial boot instead of wiping auth state.
        if (isInitialRestore) {
          setConnectionErrorMsg(
            err instanceof Error ? err.message : 'Unable to reach the hospital server right now.'
          );
          setAuthStatus('connection_error');
        }
      }
    }
  }, []);

  useEffect(() => {
    void verifySession(true);
  }, [verifySession]);

  useEffect(() => {
    const unsubscribe = onUnauthorizedSession((msg) => {
      setUser(null);
      setAuthStatus('expired');
      setSessionNotice(msg || 'Your session has expired or was signed out. Please sign in again.');
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated' || !user) {
      setLiveAdminAlerts([]);
      return;
    }
    let cancelled = false;
    async function pollNotifications() {
      try {
        const res = await apiFetch<{
          unreadCount: number;
          notifications: Array<{ id: number; type: string; title: string; message: string; is_read: number; created_at: string }>;
        }>('/api/notifications');
        if (cancelled) return;
        setUser((prev) => (prev ? { ...prev, unread_notifications: res.unreadCount } : prev));
        if (user?.role === 'ADMIN') {
          const urgent = res.notifications.filter(
            (n) => !n.is_read && (n.type === 'NEW_REQUISITION' || n.type === 'APPROVAL_DELAYED')
          );
          setLiveAdminAlerts(urgent);
        } else {
          setLiveAdminAlerts([]);
        }
      } catch {
        // Keep existing session state intact on transient polling failures
      }
    }
    void pollNotifications();
    const sessionInterval = setInterval(() => {
      void verifySession(false);
    }, 60_000);
    const notifInterval = setInterval(() => {
      void pollNotifications();
    }, 10_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void verifySession(false);
        void pollNotifications();
      }
    };
    const handleFocus = () => {
      void pollNotifications();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);
    return () => {
      cancelled = true;
      clearInterval(sessionInterval);
      clearInterval(notifInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
    };
  }, [authStatus, user?.id, user?.role, verifySession]);

  useEffect(() => {
    function handleHashOrPopState() {
      const next = getUrlRouteState();
      setWantsAdminRoute(next.wantsAdminPortal);
      setAdminSection(next.adminSection);
      setStaffSection(next.staffSection);
    }
    window.addEventListener('hashchange', handleHashOrPopState);
    window.addEventListener('popstate', handleHashOrPopState);
    return () => {
      window.removeEventListener('hashchange', handleHashOrPopState);
      window.removeEventListener('popstate', handleHashOrPopState);
    };
  }, []);

  async function handleLogout() {
    const loggedOutPortal = user?.role === 'ADMIN' ? 'ADMIN' : wantsAdminRoute ? 'ADMIN' : 'STAFF';
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-App-Portal': loggedOutPortal },
      });
    } catch {
      // Clear local session regardless
    }
    setAccessToken(null);
    setActivePortal(loggedOutPortal);
    setUser(null);
    setAuthStatus('unauthenticated');
    setSessionNotice('');
    setWantsAdminRoute(loggedOutPortal === 'ADMIN');
    setAdminSection('dashboard');
    setStaffSection('dashboard');
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `/#portal=${loggedOutPortal}`);
    }
  }

  function handleReturnToAuthorizedPortal() {
    setActivePortal('STAFF');
    setWantsAdminRoute(false);
    setStaffSection('dashboard');
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/#portal=STAFF&sec=dashboard');
    }
  }

  function handleResetErrorView() {
    setAdminSection('dashboard');
    setStaffSection('dashboard');
    if (user) {
      updateUrlHash(user.role === 'ADMIN' ? 'ADMIN' : 'STAFF', 'dashboard');
    }
  }

  if (authStatus === 'initializing') {
    return (
      <div className="min-h-screen bg-[#0B0B14] flex flex-col items-center justify-center p-6 text-center">
        <div className="w-14 h-14 rounded-full bg-white p-0.5 shadow-lg mb-4 overflow-hidden">
          <img
            src="/assets/aistudio/Screenshot_2026-11-18_124954_3c9fb603.png"
            alt="Lubaga Hospital Logo"
            className="w-full h-full rounded-full object-cover object-[42%_50%] scale-[1.03]"
          />
        </div>
        <div className="text-sm font-medium text-white">Restoring authenticated session...</div>
        <div className="mt-1 text-xs text-slate-400">Verifying credentials with Lubaga IT Desk</div>
      </div>
    );
  }

  if (authStatus === 'connection_error' && !user) {
    return (
      <div className="min-h-screen bg-[#0B0B14] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl shadow-xl p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-amber-700">
            <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-900">Temporary Connection Issue</h2>
          </div>
          <p className="text-sm text-slate-600">
            {connectionErrorMsg || 'Could not verify your session with the server. Your session has not been cleared.'}
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => void verifySession(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry Session Check</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthStatus('unauthenticated');
                setSessionNotice('');
              }}
              className="px-4 py-2 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Go to Sign In
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (authStatus !== 'authenticated' || !user) {
    return (
      <WorkspaceErrorBoundary onResetView={handleResetErrorView}>
        <AuthView
          initialPortal={wantsAdminRoute ? 'ADMIN' : 'STAFF'}
          sessionNotice={authStatus === 'expired' ? sessionNotice : ''}
          onAuthenticated={(u) => {
            const currentRoute = getUrlRouteState();
            const userPortal = u.role === 'ADMIN' ? 'ADMIN' : 'STAFF';
            setActivePortal(userPortal);
            setUser(u);
            setAuthStatus('authenticated');
            setSessionNotice('');
            if (u.role === 'ADMIN') {
              const nextSec = currentRoute.adminSection || 'dashboard';
              setAdminSection(nextSec);
              setWantsAdminRoute(true);
              updateUrlHash('ADMIN', nextSec);
            } else {
              const nextSec = currentRoute.staffSection || 'dashboard';
              setStaffSection(nextSec);
              setWantsAdminRoute(false);
              updateUrlHash('STAFF', nextSec);
            }
          }}
        />
      </WorkspaceErrorBoundary>
    );
  }

  if (user.must_change_password === 1) {
    return (
      <WorkspaceErrorBoundary onResetView={handleResetErrorView}>
        <ForcePasswordChangeView
          user={user}
          onCompleted={(updated) => setUser(updated)}
          onLogout={() => void handleLogout()}
        />
      </WorkspaceErrorBoundary>
    );
  }

  const isAdmin = user.role === 'ADMIN';

  // Role & Portal Guard: prevent authenticated non-admin users from accessing admin routes/portals
  if (!isAdmin && wantsAdminRoute) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
          <div className="flex items-center gap-2.5 text-red-700">
            <ShieldAlert className="w-6 h-6 shrink-0" aria-hidden="true" />
            <h2 className="text-lg font-bold text-slate-900">Administrator Access Required</h2>
          </div>
          <p className="text-sm text-slate-600 leading-relaxed">
            You are signed in as <strong className="text-slate-900">{user.full_name}</strong> ({user.role}), which does not have permission to open the IT Administration portal.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={handleReturnToAuthorizedPortal}
              className="px-4 py-2.5 text-xs font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md"
            >
              Return to Staff Portal
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="px-4 py-2.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems = isAdmin ? ADMIN_NAV : STAFF_NAV;
  const activeId = isAdmin ? adminSection : staffSection;
  const activeLabel = navItems.find((n) => n.id === activeId)?.label || 'Dashboard';

  function selectNav(id: string) {
    if (isAdmin) {
      const next = id as AdminSection;
      setAdminSection(next);
      updateUrlHash('ADMIN', next);
    } else {
      const next = id as StaffSection;
      setStaffSection(next);
      updateUrlHash('STAFF', next);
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

      <nav className="relative z-10 flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Primary Navigation">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => selectNav(item.id)}
              className={`w-full min-h-[44px] lg:min-h-0 flex items-center justify-between gap-2.5 px-3 py-2.5 lg:py-2 text-sm lg:text-xs font-medium rounded-md transition-colors text-left ${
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

      <div className="p-3 border-t border-white/10 pb-safe space-y-1">
        {isAdmin && (
          <a
            href="/#portal=STAFF"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full min-h-[44px] lg:min-h-0 flex items-center gap-2.5 px-3 py-2.5 lg:py-2 text-sm lg:text-xs font-medium text-indigo-200 hover:bg-white/10 hover:text-white rounded-md transition-colors"
          >
            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Open Staff Portal</span>
          </a>
        )}
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="w-full min-h-[44px] lg:min-h-0 flex items-center gap-2.5 px-3 py-2.5 lg:py-2 text-sm lg:text-xs font-medium text-slate-200 hover:bg-white/10 hover:text-white rounded-md transition-colors"
        >
          <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  const mobileBottomNav: Array<{ id: string; label: string; icon: React.ComponentType<{ className?: string }> }> = isAdmin
    ? [
        { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
        { id: 'requisitions', label: 'Bookings', icon: ClipboardCheck },
        { id: 'returns', label: 'Returns', icon: RotateCcw },
        { id: 'inventory', label: 'Stock', icon: Laptop },
      ]
    : [
        { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
        { id: 'available', label: 'Catalog', icon: Laptop },
        { id: 'request', label: 'Book', icon: FileText },
        { id: 'borrowed', label: 'Borrowed', icon: PackageCheck },
      ];

  return (
    <WorkspaceErrorBoundary onResetView={handleResetErrorView}>
      <div className="min-h-screen bg-[#F8FAFC] flex overflow-x-hidden">
        {/* Desktop Fixed Sidebar */}
        <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-200 sticky top-0 h-screen">
          {sidebarContent}
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Navigation Menu">
            <div className="w-72 max-w-[82vw] h-full shadow-2xl">{sidebarContent}</div>
            <div
              className="flex-1 bg-slate-900/60 backdrop-blur-xs"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Close menu"
            />
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute top-3 right-3 min-w-[44px] min-h-[44px] flex items-center justify-center bg-white rounded-lg text-slate-900 shadow-md"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}

        {/* Main Content Shell */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden min-w-[44px] min-h-[44px] -ml-1 flex items-center justify-center rounded-md text-slate-700 hover:bg-slate-100 shrink-0"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="text-sm text-slate-500 truncate min-w-0">
                <span className="hidden sm:inline">{isAdmin ? 'IT Administration' : 'Staff Portal'}</span>
                <span className="hidden sm:inline mx-2" aria-hidden="true">/</span>
                <span className="font-semibold text-slate-900 truncate">{activeLabel}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              <PWAInstallButton compact />
              <button
                type="button"
                onClick={() => selectNav('notifications')}
                className="relative min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {user.unread_notifications > 0 && (
                  <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 bg-red-600 text-white text-[10px] font-mono font-bold rounded flex items-center justify-center tabular-nums">
                    {user.unread_notifications}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => selectNav('profile')}
                className="min-h-[44px] px-1.5 flex flex-col justify-center text-right hover:opacity-80 transition-opacity max-w-[140px] sm:max-w-none"
              >
                <div className="text-xs font-semibold text-slate-900 truncate">{user.full_name}</div>
                <div className="text-[11px] text-slate-500 truncate">
                  {user.staff_number} · {user.role === 'ADMIN' ? 'IT Admin' : user.department_code}
                </div>
              </button>
            </div>
          </header>

          {isAdmin &&
            (() => {
              const visibleAlerts = liveAdminAlerts.filter((a) => a.id > dismissedAlertMaxId);
              if (visibleAlerts.length === 0) return null;
              const hasDelayed = visibleAlerts.some((a) => a.type === 'APPROVAL_DELAYED');
              const newest = visibleAlerts[0];
              const maxId = Math.max(...visibleAlerts.map((a) => a.id));
              return (
                <div
                  role="status"
                  className={`border-b px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 ${
                    hasDelayed
                      ? 'bg-red-50 border-red-200 text-red-950'
                      : 'bg-blue-50 border-blue-200 text-blue-950'
                  }`}
                >
                  <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                    {hasDelayed ? (
                      <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
                    ) : (
                      <Bell className="w-4 h-4 text-blue-700 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">
                        {newest.title}
                        {visibleAlerts.length > 1 ? ` (+${visibleAlerts.length - 1} more unread)` : ''}
                      </div>
                      <div className="text-xs opacity-90 line-clamp-1">{newest.message}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => selectNav('requisitions')}
                      className={`px-3 py-1.5 text-xs font-semibold text-white rounded-md transition-colors ${
                        hasDelayed ? 'bg-red-700 hover:bg-red-800' : 'bg-blue-700 hover:bg-blue-800'
                      }`}
                    >
                      Review Booking Requests
                    </button>
                    <button
                      type="button"
                      onClick={() => selectNav('notifications')}
                      className="px-2.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-md"
                    >
                      Inbox
                    </button>
                    <button
                      type="button"
                      onClick={() => setDismissedAlertMaxId(maxId)}
                      className="p-1.5 rounded-md hover:bg-black/5 text-slate-600"
                      aria-label="Dismiss alert banner"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })()}

          <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-20 lg:pb-8 max-w-[1440px] w-full mx-auto min-w-0">
            {isAdmin ? (
              <AdminWorkspace
                user={user}
                section={adminSection}
                onNavigate={(sec) => selectNav(sec)}
                onUserUpdated={setUser}
                onUnreadChange={(cnt) => setUser((prev) => (prev ? { ...prev, unread_notifications: cnt } : prev))}
              />
            ) : (
              <StaffWorkspace
                user={user}
                section={staffSection}
                onNavigate={(sec) => selectNav(sec)}
                onUserUpdated={setUser}
                onUnreadChange={(cnt) => setUser((prev) => (prev ? { ...prev, unread_notifications: cnt } : prev))}
              />
            )}
          </main>
        </div>

        {/* Mobile Bottom Quick Navigation */}
        <nav
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
          aria-label="Mobile Quick Navigation"
        >
          <div className="grid grid-cols-5 h-14 items-center">
            {mobileBottomNav.map((item) => {
              const Icon = item.icon;
              const active = item.id === activeId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectNav(item.id)}
                  className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                    active ? 'text-[#2563EB] font-semibold' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" aria-hidden="true" />
                  <span className="truncate max-w-[64px]">{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-600 hover:text-slate-900 transition-colors"
            >
              <Menu className="w-5 h-5 shrink-0" aria-hidden="true" />
              <span>More</span>
            </button>
          </div>
        </nav>
        <OfflineIndicator />
      </div>
    </WorkspaceErrorBoundary>
  );
}
