import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Copy,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Lock,
  PackageCheck,
  RotateCcw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { BiometricPanel } from '../components/BiometricPanel';
import { apiFetch, setAccessToken } from '../lib/api';
import {
  type BiometricCapability,
  authenticateWithBiometrics,
  detectBiometricCapability,
} from '../lib/biometrics';
import type { Department, UserProfile } from '../types';

interface SetupStatus {
  initialized: boolean;
  hasAdmin: boolean;
  hasStaff?: boolean;
  totalUsers: number;
  departments: Department[];
}

type PortalType = 'STAFF' | 'ADMIN';
type StaffMode = 'signin' | 'register';
type AuthMethod = 'password' | 'biometric';

export function AuthView({
  onAuthenticated,
}: {
  onAuthenticated: (user: UserProfile) => void;
}) {
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [portal, setPortal] = useState<PortalType>('STAFF');
  const [staffMode, setStaffMode] = useState<StaffMode>('signin');
  const [authMethod, setAuthMethod] = useState<AuthMethod>('password');
  const [capability, setCapability] = useState<BiometricCapability | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Sign-in state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');

  // Staff self-registration state
  const [registerForm, setRegisterForm] = useState({
    staff_number: '',
    full_name: '',
    department_id: '',
    job_title: '',
    email: '',
    telephone: '',
    username: '',
    password: '',
    confirm_password: '',
  });

  // First-time IT Administrator activation state (zero demo accounts)
  const [adminForm, setAdminForm] = useState({
    staff_number: '',
    full_name: '',
    department_id: '',
    job_title: 'IT Systems Administrator',
    email: '',
    telephone: '',
    username: '',
    password: '',
    confirm_password: '',
  });

  async function loadStatus() {
    setLoadingStatus(true);
    setLoadError('');
    try {
      const [status, cap] = await Promise.all([
        apiFetch<SetupStatus>('/api/auth/setup-status'),
        detectBiometricCapability(),
      ]);
      setSetupStatus(status);
      setCapability(cap);

      if (status.departments.length > 0) {
        const itDept = status.departments.find((d) => d.code === 'IT') || status.departments[0];
        const staffDefaultDept = status.departments.find((d) => d.code === 'OPD') || status.departments[0];
        setAdminForm((prev) => ({ ...prev, department_id: prev.department_id || String(itDept.id) }));
        setRegisterForm((prev) => ({
          ...prev,
          department_id: prev.department_id || String(staffDefaultDept.id),
        }));
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to connect to system server.');
    } finally {
      setLoadingStatus(false);
    }
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  function switchPortal(nextPortal: PortalType) {
    setPortal(nextPortal);
    setError('');
    setSuccessNotice('');
    setPassword('');
    setShowPassword(false);
  }

  function switchStaffMode(nextMode: StaffMode) {
    setStaffMode(nextMode);
    setError('');
    if (nextMode === 'register') {
      setSuccessNotice('');
    }
  }

  function jumpToStaffPortal(mode: StaffMode) {
    setPortal('STAFF');
    setStaffMode(mode);
    setError('');
    document.getElementById('portal-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function handleStaffRegister(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessNotice('');
    if (registerForm.password !== registerForm.confirm_password) {
      setError('Password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(registerForm),
      });
      const createdUsername = res.user.username;
      setUsername(createdUsername);
      setPassword('');
      setRegisterForm((prev) => ({
        ...prev,
        staff_number: '',
        full_name: '',
        job_title: '',
        email: '',
        telephone: '',
        username: '',
        password: '',
        confirm_password: '',
      }));
      setSuccessNotice(
        `Account created for ${res.user.full_name}. Please sign in with your credentials to access the Hospital Staff Portal.`
      );
      setStaffMode('signin');
      setAuthMethod('password');
      setSetupStatus((prev) => (prev ? { ...prev, initialized: true, totalUsers: prev.totalUsers + 1 } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create staff account.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAdminSetup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessNotice('');
    if (adminForm.password !== adminForm.confirm_password) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/setup-admin', {
        method: 'POST',
        body: JSON.stringify(adminForm),
      });
      setAccessToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to activate IT Administrator account.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePasswordLogin(e: React.FormEvent, targetPortal: PortalType) {
    e.preventDefault();
    setError('');
    setSuccessNotice('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password, portal: targetPortal }),
      });
      setAccessToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBiometricLogin(e: React.FormEvent, targetPortal: PortalType) {
    e.preventDefault();
    setError('');
    setSuccessNotice('');
    setSubmitting(true);
    try {
      const res = await authenticateWithBiometrics<UserProfile>(username.trim() || undefined, targetPortal);
      setAccessToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric authentication failed.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleCopyUrl() {
    navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    });
  }

  function renderSignInForm(targetPortal: PortalType) {
    const isAdminPortal = targetPortal === 'ADMIN';
    return (
      <div>
        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          <button
            type="button"
            onClick={() => {
              setAuthMethod('password');
              setError('');
            }}
            className={`min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 sm:gap-2 py-2 px-2 sm:px-3 text-[11px] sm:text-xs font-semibold rounded-md transition-colors min-w-0 ${
              authMethod === 'password'
                ? 'bg-white text-[#0B0B14] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              <span className="sm:hidden">Password</span>
              <span className="hidden sm:inline">Username &amp; Password</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMethod('biometric');
              setError('');
            }}
            className={`min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 sm:gap-2 py-2 px-2 sm:px-3 text-[11px] sm:text-xs font-semibold rounded-md transition-colors min-w-0 ${
              authMethod === 'biometric'
                ? 'bg-white text-[#0B0B14] shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Fingerprint className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">
              <span className="sm:hidden">Biometrics</span>
              <span className="hidden sm:inline">Biometric Passkey</span>
            </span>
          </button>
        </div>

        {successNotice && (
          <div className="mt-4 rounded-lg bg-emerald-50 border border-emerald-200 p-3.5 text-sm text-emerald-900 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{successNotice}</span>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">{error}</div>
        )}

        {authMethod === 'password' ? (
          <form onSubmit={(e) => void handlePasswordLogin(e, targetPortal)} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {isAdminPortal ? 'Administrator Email or Username' : 'Username or Email'}
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                placeholder={isAdminPortal ? 'Enter administrator email or username' : 'Enter your username or email'}
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-[#2563EB]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Password</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  className="w-full h-11 pl-3.5 pr-10 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-[#2563EB]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute inset-y-0 right-0 px-3 flex items-center text-slate-500 hover:text-slate-800"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 px-4 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                {submitting
                  ? 'Signing in...'
                  : isAdminPortal
                    ? 'Sign In to IT Admin Portal'
                    : 'Sign In'}
              </span>
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => void handleBiometricLogin(e, targetPortal)} className="mt-5 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Username or Email <span className="text-slate-400 font-normal">(optional for passkey autofill)</span>
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Leave blank to choose a saved passkey"
                autoComplete="username webauthn"
                className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-[#2563EB]"
              />
            </div>

            {capability?.inIframe && (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                <span>If your browser blocks biometric prompts inside an embedded frame, open the URL directly in a standalone tab.</span>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{copiedUrl ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || (capability !== null && !capability.supported)}
              className="w-full h-11 px-4 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Fingerprint className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{submitting ? 'Verifying Biometrics...' : 'Sign In with Biometrics'}</span>
            </button>

            <p className="text-xs text-slate-500 text-center">
              Sign in once with your password to enroll your device fingerprint, Face ID, or security key.
            </p>
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0B14] text-slate-900 flex flex-col overflow-x-hidden">
      {/* Clean 3-Zone Top Navigation Bar */}
      <header className="bg-white/95 backdrop-blur border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#portal"
            className="text-base sm:text-lg font-bold tracking-tight text-[#0B0B14] whitespace-nowrap shrink-0"
          >
            Lubaga IT Desk
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600" aria-label="Primary">
            <a href="#portal" className="hover:text-[#0B0B14] transition-colors whitespace-nowrap shrink-0">
              Staff Portal
            </a>
            <a href="#lifecycle" className="hover:text-[#0B0B14] transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#accountability" className="hover:text-[#0B0B14] transition-colors whitespace-nowrap shrink-0">
              Accountability
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => jumpToStaffPortal(staffMode === 'register' ? 'signin' : 'register')}
              className="min-h-[40px] px-3.5 sm:px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {staffMode === 'register' ? 'Staff Sign In' : 'Create Account'}
            </button>
          </div>
        </div>
      </header>

      {/* Hero + Portal Workspace on Deep Obsidian Midnight with Luminous Indigo-Amber Glow */}
      <section
        id="portal"
        className="relative overflow-hidden bg-[#0B0B14] text-white py-8 sm:py-16 lg:py-20 px-4 sm:px-8"
      >
        {/* Subtle Luminous Ambient Light Rays */}
        <div
          className="pointer-events-none absolute -bottom-24 -left-24 w-[520px] h-[520px] rounded-full bg-indigo-600/25 blur-[110px]"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -top-24 right-1/4 w-[420px] h-[420px] rounded-full bg-violet-600/20 blur-[120px]"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-20 right-0 w-[460px] h-[420px] rounded-full bg-amber-500/20 blur-[120px]"
          aria-hidden="true"
        />

        <div className="relative z-10 max-w-[1280px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-x-12 lg:gap-y-6 items-start lg:items-center">
          {/* Hero Branding (Top on both mobile and desktop left column) */}
          <div className="lg:col-span-6 lg:col-start-1 lg:row-start-1">
            <div className="flex sm:block items-center gap-4">
              <div className="w-16 h-16 sm:w-28 sm:h-28 rounded-full bg-white p-0.5 sm:p-1 shadow-[0_0_40px_rgba(99,102,241,0.35)] sm:mb-6 overflow-hidden shrink-0">
                <img
                  src="/assets/aistudio/Screenshot_2026-11-18_124954_3c9fb603.png"
                  alt="Uganda Martyrs' Hospital Lubaga Logo"
                  className="w-full h-full rounded-full object-cover object-[42%_50%] scale-[1.03]"
                />
              </div>

              <div className="min-w-0">
                <div className="text-[11px] sm:text-xs font-semibold tracking-wider uppercase text-amber-300/90">
                  Uganda Martyrs&apos; Hospital Lubaga
                </div>

                <h1 className="mt-1 sm:mt-3 text-2xl sm:text-5xl font-bold tracking-tight text-white leading-[1.15] text-balance">
                  IT Equipment{' '}
                  <span className="bg-gradient-to-r from-[#818CF8] via-[#C084FC] to-[#FB923C] bg-clip-text text-transparent">
                    Requisition &amp; Accountability Desk
                  </span>
                </h1>
              </div>
            </div>

            <p className="mt-3 sm:mt-4 text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
              Centralized digital control for hospital IT inventory, staff equipment requests, unit reservations, physical desk issuance, and verified returns.
            </p>
          </div>

          {/* Right Portal Card (Appears right below title on phone, and on right column on laptop) */}
          <div id="portal-card" className="lg:col-span-6 lg:col-start-7 lg:row-start-1 lg:row-span-2">
            <div className="w-full max-w-xl lg:ml-auto bg-white border border-white/20 rounded-xl shadow-[0_24px_64px_-16px_rgba(99,102,241,0.4)] overflow-hidden">
              {portal === 'STAFF' ? (
                <div className="p-5 sm:p-8">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                    <div>
                      <h2 className="text-lg sm:text-xl font-bold text-[#0B0B14]">Hospital Staff Portal</h2>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {staffMode === 'register'
                          ? 'Create your staff account first, then sign in to access the portal.'
                          : 'Sign in with your account credentials or enrolled device passkey.'}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 shrink-0">
                      <button
                        type="button"
                        onClick={() => switchStaffMode('signin')}
                        className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                          staffMode === 'signin'
                            ? 'bg-white text-[#0B0B14] shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Sign In
                      </button>
                      <button
                        type="button"
                        onClick={() => switchStaffMode('register')}
                        className={`min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                          staffMode === 'register'
                            ? 'bg-white text-[#0B0B14] shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Create Account
                      </button>
                    </div>
                  </div>

                  {staffMode === 'signin' ? (
                    <div className="mt-5">
                      {renderSignInForm('STAFF')}
                      <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                        <span>Do not have a staff account yet?</span>
                        <button
                          type="button"
                          onClick={() => switchStaffMode('register')}
                          className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                        >
                          Create Account
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-5">
                      {loadError && (
                        <div className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800 flex items-center justify-between gap-3">
                          <span>{loadError}</span>
                          <button
                            type="button"
                            onClick={() => void loadStatus()}
                            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
                          >
                            Retry
                          </button>
                        </div>
                      )}
                      {error && (
                        <div className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
                          {error}
                        </div>
                      )}

                      <form onSubmit={handleStaffRegister} className="space-y-3.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Staff Number</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g., LUB-MED-104"
                              value={registerForm.staff_number}
                              onChange={(e) => setRegisterForm({ ...registerForm, staff_number: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                            <input
                              type="text"
                              required
                              placeholder="Full legal name"
                              value={registerForm.full_name}
                              onChange={(e) => setRegisterForm({ ...registerForm, full_name: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                            <select
                              required
                              disabled={loadingStatus && !setupStatus}
                              value={registerForm.department_id}
                              onChange={(e) => setRegisterForm({ ...registerForm, department_id: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            >
                              {!setupStatus && <option value="">Loading departments...</option>}
                              {setupStatus?.departments.map((dept) => (
                                <option key={dept.id} value={dept.id}>
                                  {dept.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Job Title</label>
                            <input
                              type="text"
                              required
                              placeholder="e.g., Nursing Officer"
                              value={registerForm.job_title}
                              onChange={(e) => setRegisterForm({ ...registerForm, job_title: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Official Email</label>
                            <input
                              type="email"
                              required
                              placeholder="name@lubagahospital.org"
                              value={registerForm.email}
                              onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Telephone</label>
                            <input
                              type="tel"
                              required
                              placeholder="+256 7XX XXX XXX"
                              value={registerForm.telephone}
                              onChange={(e) => setRegisterForm({ ...registerForm, telephone: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1">
                            Username <span className="text-slate-400 font-normal">(any name or characters you prefer)</span>
                          </label>
                          <input
                            type="text"
                            required
                            placeholder="Enter preferred username"
                            value={registerForm.username}
                            onChange={(e) => setRegisterForm({ ...registerForm, username: e.target.value })}
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                            <input
                              type="password"
                              required
                              minLength={6}
                              placeholder="At least 6 characters"
                              value={registerForm.password}
                              onChange={(e) => setRegisterForm({ ...registerForm, password: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
                            <input
                              type="password"
                              required
                              minLength={6}
                              placeholder="Re-enter password"
                              value={registerForm.confirm_password}
                              onChange={(e) => setRegisterForm({ ...registerForm, confirm_password: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={submitting}
                          className="w-full h-11 px-4 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                          <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{submitting ? 'Creating Account...' : 'Create Staff Account'}</span>
                        </button>
                      </form>

                      <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
                        <span>Already created an account?</span>
                        <button
                          type="button"
                          onClick={() => switchStaffMode('signin')}
                          className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                        >
                          Sign In Now
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Bottom IT Administrator Portal Trigger */}
                  <div className="mt-6 -mx-5 -mb-5 sm:-mx-8 sm:-mb-8 px-5 sm:px-8 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">IT Department Desk Access</span>
                    <button
                      type="button"
                      onClick={() => switchPortal('ADMIN')}
                      className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B0B14] bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB] shrink-0" aria-hidden="true" />
                      <span>IT Administrator</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  {/* Specialized IT Administrator Portal Header Strip */}
                  <div className="bg-[#0B0B14] text-white px-5 sm:px-8 py-4 flex items-center justify-between gap-4 border-b border-white/10">
                    <div>
                      <h2 className="text-lg font-bold tracking-tight text-white">IT Administrator</h2>
                      <p className="text-xs text-slate-300 mt-0.5">
                        {setupStatus?.hasAdmin !== false
                          ? 'Enter your administrator credentials or use biometrics to sign in.'
                          : 'Enter your IT Administrator details to activate the console.'}
                      </p>
                    </div>
                    <ShieldCheck className="w-6 h-6 text-indigo-300 shrink-0" aria-hidden="true" />
                  </div>

                  <div className="p-5 sm:p-8">
                    {setupStatus?.hasAdmin !== false ? (
                      <div>
                        {renderSignInForm('ADMIN')}
                        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-3 text-xs text-slate-500">
                          <span>Not an IT Administrator?</span>
                          <button
                            type="button"
                            onClick={() => switchPortal('STAFF')}
                            className="inline-flex items-center gap-1.5 font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                          >
                            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Back to Staff Portal</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        {error && (
                          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
                            {error}
                          </div>
                        )}

                        <form onSubmit={handleAdminSetup} className="space-y-3.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">IT Staff Number</label>
                              <input
                                type="text"
                                required
                                placeholder="e.g., LUB-IT-001"
                                value={adminForm.staff_number}
                                onChange={(e) => setAdminForm({ ...adminForm, staff_number: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                              <input
                                type="text"
                                required
                                placeholder="Administrator full name"
                                value={adminForm.full_name}
                                onChange={(e) => setAdminForm({ ...adminForm, full_name: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Department</label>
                              <select
                                required
                                value={adminForm.department_id}
                                onChange={(e) => setAdminForm({ ...adminForm, department_id: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              >
                                {setupStatus?.departments.map((dept) => (
                                  <option key={dept.id} value={dept.id}>
                                    {dept.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Role Title</label>
                              <input
                                type="text"
                                required
                                value={adminForm.job_title}
                                onChange={(e) => setAdminForm({ ...adminForm, job_title: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Official Email</label>
                              <input
                                type="email"
                                required
                                placeholder="admin@lubagahospital.org"
                                value={adminForm.email}
                                onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Telephone</label>
                              <input
                                type="tel"
                                required
                                placeholder="+256 7XX XXX XXX"
                                value={adminForm.telephone}
                                onChange={(e) => setAdminForm({ ...adminForm, telephone: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Administrator Username
                            </label>
                            <input
                              type="text"
                              required
                              placeholder="Choose administrator username"
                              value={adminForm.username}
                              onChange={(e) => setAdminForm({ ...adminForm, username: e.target.value })}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Password</label>
                              <input
                                type="password"
                                required
                                minLength={6}
                                placeholder="At least 6 characters"
                                value={adminForm.password}
                                onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm Password</label>
                              <input
                                type="password"
                                required
                                minLength={6}
                                placeholder="Re-enter password"
                                value={adminForm.confirm_password}
                                onChange={(e) => setAdminForm({ ...adminForm, confirm_password: e.target.value })}
                                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                          </div>

                          <button
                            type="submit"
                            disabled={submitting}
                            className="w-full h-11 px-4 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                          >
                            <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{submitting ? 'Activating Admin Console...' : 'Activate & Enter Admin Console'}</span>
                          </button>
                        </form>

                        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-3 text-xs text-slate-500">
                          <span>Returning to staff login?</span>
                          <button
                            type="button"
                            onClick={() => switchPortal('STAFF')}
                            className="inline-flex items-center gap-1.5 font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                          >
                            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>Back to Staff Portal</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* 4-Card Luminous Dark Glass Process Grid (Below card on phone, left column row 2 on laptop) */}
          <div className="lg:col-span-6 lg:col-start-1 lg:row-start-2 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
              <div className="text-[11px] font-medium text-indigo-300">01. Request</div>
              <div className="mt-2 text-xs font-semibold text-white">Staff Requisition</div>
              <p className="mt-1 text-[11px] text-slate-400 leading-snug">Submit gear needs by department</p>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-indigo-400/30 p-3.5 shadow-[0_8px_28px_-10px_rgba(99,102,241,0.45)]">
              <div className="text-[11px] font-medium text-violet-300">02. Approve</div>
              <div className="mt-2 text-xs font-semibold text-white">Unit Reservation</div>
              <p className="mt-1 text-[11px] text-slate-400 leading-snug">Hold verified stock units</p>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
              <div className="text-[11px] font-medium text-amber-300">03. Issue</div>
              <div className="mt-2 text-xs font-semibold text-white">Desk Handover</div>
              <p className="mt-1 text-[11px] text-slate-400 leading-snug">Track active custody</p>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
              <div className="text-[11px] font-medium text-emerald-300">04. Return</div>
              <div className="mt-2 text-xs font-semibold text-white">Audit &amp; Restock</div>
              <p className="mt-1 text-[11px] text-slate-400 leading-snug">Inspect and close loans</p>
            </div>
          </div>
        </div>
      </section>

      {/* Crisp Light Precision Section with Subtle Flowing Wave SVG (Matching Light Frame Style) */}
      <section id="lifecycle" className="relative overflow-hidden bg-white py-20 px-5 sm:px-8 border-b border-slate-200">
        <svg
          className="pointer-events-none absolute inset-x-0 bottom-0 w-full h-56 opacity-45"
          viewBox="0 0 1440 240"
          fill="none"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0 190 C 360 90, 720 230, 1440 70" stroke="url(#lubagaWaveGrad)" strokeWidth="1.5" />
          <path d="M0 210 C 420 120, 820 250, 1440 105" stroke="url(#lubagaWaveGrad)" strokeWidth="1.2" opacity="0.7" />
          <path d="M0 230 C 480 150, 900 260, 1440 140" stroke="url(#lubagaWaveGrad)" strokeWidth="1" opacity="0.45" />
          <defs>
            <linearGradient id="lubagaWaveGrad" x1="0" y1="0" x2="1440" y2="0" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#6366F1" />
              <stop offset="55%" stopColor="#A855F7" />
              <stop offset="100%" stopColor="#F59E0B" />
            </linearGradient>
          </defs>
        </svg>

        <div className="relative z-10 max-w-[1280px] mx-auto">
          <div className="max-w-2xl mx-auto text-center">
            <div className="text-xs font-semibold uppercase tracking-wider text-[#2563EB]">
              Seamless Hospital Operations
            </div>
            <h2 className="mt-2.5 text-2xl sm:text-4xl font-bold tracking-tight text-[#0B0B14] text-balance">
              Hospital teams enjoy{' '}
              <span className="bg-gradient-to-r from-[#2563EB] via-[#7C3AED] to-[#EA580C] bg-clip-text text-transparent">
                seamless equipment access
              </span>
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
              Every device stays accounted for from the moment staff submit a request through IT review, unit pickup, and verified return.
            </p>
          </div>

          <div className="mt-12 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white/95 border border-slate-200 rounded-xl p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">01. Staff Request</span>
                <ClipboardList className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              </div>
              <h3 className="mt-3 text-lg font-bold text-[#0B0B14]">Catalog &amp; Requisition</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Hospital personnel view real-time available IT stock, select required quantities and return dates, and submit departmental requests in seconds.
              </p>
            </div>

            <div className="bg-white/95 border border-slate-200 rounded-xl p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">02. IT Desk Control</span>
                <PackageCheck className="w-4 h-4 text-violet-600" aria-hidden="true" />
              </div>
              <h3 className="mt-3 text-lg font-bold text-[#0B0B14]">Reservation &amp; Issuance</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Authorized IT staff approve requests, reserve individual asset-coded units, and record physical handover with expected return deadlines.
              </p>
            </div>

            <div className="bg-white/95 border border-slate-200 rounded-xl p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">03. Return &amp; Audit</span>
                <RotateCcw className="w-4 h-4 text-amber-600" aria-hidden="true" />
              </div>
              <h3 className="mt-3 text-lg font-bold text-[#0B0B14]">Condition Inspection</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Returned laptops, projectors, printers, and medical-admin peripherals are inspected at the desk, logged, and routed to available or maintenance stock.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Deep Obsidian Accountability Section */}
      <section id="accountability" className="relative bg-[#0B0B14] text-white py-20 px-5 sm:px-8 overflow-hidden">
        <div
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[640px] h-[260px] rounded-full bg-indigo-600/15 blur-[120px]"
          aria-hidden="true"
        />

        <div className="relative z-10 max-w-[1280px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-5">
            <div className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
              Hospital-Wide Visibility
            </div>
            <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white leading-tight text-balance">
              Clear accountability{' '}
              <span className="bg-gradient-to-r from-[#818CF8] via-[#C084FC] to-[#FB923C] bg-clip-text text-transparent">
                for every IT asset
              </span>
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Eliminate paper logbooks and unverified handoffs. Track exactly who holds each asset, when it is due back, and its full inspection history.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => jumpToStaffPortal('register')}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Create Staff Account</span>
                <ArrowUpRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => jumpToStaffPortal('signin')}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-semibold rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Staff Sign In</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {[
              { code: '01', name: 'Live Asset Availability', detail: 'Instant visibility into available, reserved, and issued units.' },
              { code: '02', name: 'Timed Reservations', detail: 'Approved requests hold designated asset-coded equipment for pickup.' },
              { code: '03', name: 'Due-Date Tracking', detail: 'Automatic overdue alerts keep borrowed gear returning on schedule.' },
              { code: '04', name: 'Verified Returns', detail: 'Desk inspection records equipment condition on every return.' },
            ].map((item) => (
              <div
                key={item.code}
                className="rounded-xl bg-white/[0.04] border border-white/10 p-5 hover:border-indigo-400/40 transition-colors"
              >
                <div className="font-mono text-[11px] font-semibold text-indigo-300">{item.code}</div>
                <div className="mt-1.5 text-sm font-semibold text-white">{item.name}</div>
                <div className="mt-1 text-xs text-slate-400 leading-relaxed">{item.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="bg-[#08080F] border-t border-white/10 py-6 px-5 sm:px-8 text-xs text-slate-400">
        <div className="max-w-[1280px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div>Uganda Martyrs&apos; Hospital Lubaga · Information Technology Department</div>
          <div>IT Equipment Requisition, Issuance &amp; Accountability Desk</div>
        </div>
      </footer>
    </div>
  );
}

export function ForcePasswordChangeView({
  user,
  onCompleted,
  onLogout,
}: {
  user: UserProfile;
  onCompleted: (updated: UserProfile) => void;
  onLogout: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [updatedUser, setUpdatedUser] = useState<UserProfile | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: UserProfile }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setUpdatedUser(res.user);
      setPasswordUpdated(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0B14] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-2xl space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl shadow-[0_24px_64px_-16px_rgba(99,102,241,0.35)] p-5 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-bold text-[#0B0B14]">Mandatory First-Login Security Setup</h2>
              <p className="mt-1 text-sm text-slate-600">
                Welcome, <span className="font-medium text-slate-900">{user.full_name}</span> ({user.staff_number}). Please replace your temporary password before accessing hospital equipment records.
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>

          {!passwordUpdated ? (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {error && <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Temporary Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full h-11 sm:h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">New Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-11 sm:h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full h-11 sm:h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Use at least 6 characters.
              </p>
              <button
                type="submit"
                disabled={saving}
                className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50"
              >
                {saving ? 'Updating Password...' : 'Update Password & Continue'}
              </button>
            </form>
          ) : (
            <div className="mt-5 space-y-5">
              <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-900">
                Your password has been updated. You can now enroll a biometric passkey below (optional) or proceed straight to your dashboard.
              </div>
              <BiometricPanel title="Enroll Biometric Login (Optional)" />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => updatedUser && onCompleted(updatedUser)}
                  className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors"
                >
                  Continue to Dashboard
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
