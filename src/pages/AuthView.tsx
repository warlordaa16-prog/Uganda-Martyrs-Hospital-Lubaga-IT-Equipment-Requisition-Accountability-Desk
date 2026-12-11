import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { BiometricPanel } from '../components/BiometricPanel';
import { OfflineIndicator, PWAInstallButton } from '../components/PWAControls';
import { ApiError, apiFetch, setAccessToken, setActivePortal } from '../lib/api';
import type { CategoryStockItem, Department, UserProfile } from '../types';

const REMEMBERED_STAFF_ID_KEY = 'lubaga_remembered_staff_id';
const REMEMBERED_ADMIN_ID_KEY = 'lubaga_remembered_admin_id';

function readRememberedIdentifier(portal: 'STAFF' | 'ADMIN'): string {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return window.localStorage.getItem(portal === 'ADMIN' ? REMEMBERED_ADMIN_ID_KEY : REMEMBERED_STAFF_ID_KEY) || '';
  } catch {
    return '';
  }
}

function saveRememberedIdentifier(portal: 'STAFF' | 'ADMIN', identifier: string, remember: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const key = portal === 'ADMIN' ? REMEMBERED_ADMIN_ID_KEY : REMEMBERED_STAFF_ID_KEY;
    const clean = identifier.trim();
    if (remember && clean) {
      window.localStorage.setItem(key, clean);
    } else if (!remember) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors
  }
}

interface SetupStatus {
  initialized: boolean;
  hasAdmin: boolean;
  hasStaff?: boolean;
  totalUsers: number;
  departments: Department[];
  publicOverview?: {
    summary: {
      totalUnits: number;
      availableUnits: number;
      reservedUnits: number;
      borrowedUnits: number;
      activeCategories: number;
    };
    categoryStock: CategoryStockItem[];
  };
}

type PortalType = 'STAFF' | 'ADMIN';
type StaffMode = 'signin' | 'register' | 'activate';

export function AuthView({
  onAuthenticated,
  sessionNotice = '',
  initialPortal = 'STAFF',
}: {
  onAuthenticated: (user: UserProfile) => void;
  sessionNotice?: string;
  initialPortal?: PortalType;
}) {
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [portal, setPortal] = useState<PortalType>(initialPortal);
  const [staffMode, setStaffMode] = useState<StaffMode>('signin');

  // Sign-in state (pre-filled with non-secret remembered username/email only)
  const [username, setUsername] = useState(() => readRememberedIdentifier(initialPortal));
  const [password, setPassword] = useState('');
  const [rememberAccount, setRememberAccount] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');

  // Activation OTP state
  const [activationEmail, setActivationEmail] = useState('');
  const [activationOtp, setActivationOtp] = useState('');
  const [previewOtp, setPreviewOtp] = useState('');
  const [resendingOtp, setResendingOtp] = useState(false);

  // Staff self-registration state
  const [registerForm, setRegisterForm] = useState({
    first_name: '',
    last_name: '',
    telephone: '',
    department_id: '',
    service_element: '',
    useCustomServiceElement: false,
    email: '',
    username: '',
    password: '',
    confirm_password: '',
  });

  // First-time IT Administrator activation state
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
      const status = await apiFetch<SetupStatus>('/api/auth/setup-status');
      setSetupStatus(status);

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
    const params = new URLSearchParams(window.location.search);
    const token = params.get('activate_token');
    const emailParam = params.get('email');
    if (token) {
      setPortal('STAFF');
      setStaffMode('activate');
      if (emailParam) setActivationEmail(emailParam);
      setSubmitting(true);
      apiFetch<{ token: string; user: UserProfile }>('/api/auth/verify-activation', {
        method: 'POST',
        body: JSON.stringify({ token, email: emailParam || undefined }),
      })
        .then((res) => {
          if (!res.user) {
            throw new Error('Account profile could not be loaded after verification.');
          }
          window.history.replaceState({}, document.title, window.location.pathname);
          setAccessToken(res.token || null);
          onAuthenticated(res.user);
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Activation link verification failed. Please enter your 6-digit OTP.');
        })
        .finally(() => {
          setSubmitting(false);
        });
    }
  }, []);

  function switchPortal(nextPortal: PortalType) {
    setPortal(nextPortal);
    setActivePortal(nextPortal);
    setError('');
    setSuccessNotice('');
    setUsername(readRememberedIdentifier(nextPortal));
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
    setActivePortal('STAFF');
    setStaffMode(mode);
    setError('');
    setUsername(readRememberedIdentifier('STAFF'));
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
    if (registerForm.useCustomServiceElement && !registerForm.service_element.trim()) {
      setError('Please enter your Service Element or Department name.');
      return;
    }

    setSubmitting(true);
    setActivePortal('STAFF');
    try {
      const payload = {
        first_name: registerForm.first_name.trim(),
        last_name: registerForm.last_name.trim(),
        telephone: registerForm.telephone.trim(),
        department_id: registerForm.useCustomServiceElement ? undefined : registerForm.department_id,
        service_element: registerForm.useCustomServiceElement ? registerForm.service_element.trim() : undefined,
        email: registerForm.email.trim(),
        username: registerForm.username.trim() || undefined,
        password: registerForm.password,
      };
      const res = await apiFetch<{
        ok: boolean;
        requiresActivation?: boolean;
        email?: string;
        emailSent?: boolean;
        emailStatus?: string;
        emailError?: string;
        previewOtp?: string;
        token?: string;
        user: UserProfile;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const targetEmail = res.email || res.user.email;
      const loginId = res.user.username || targetEmail;
      saveRememberedIdentifier('STAFF', loginId, true);
      setUsername(loginId);
      setPassword('');
      setRegisterForm((prev) => ({
        ...prev,
        first_name: '',
        last_name: '',
        telephone: '',
        service_element: '',
        useCustomServiceElement: false,
        email: '',
        username: '',
        password: '',
        confirm_password: '',
      }));
      setSetupStatus((prev) => (prev ? { ...prev, initialized: true, totalUsers: prev.totalUsers + 1 } : prev));

      if (!res.requiresActivation && res.token && res.user) {
        setAccessToken(res.token);
        setActivePortal(res.user.role === 'ADMIN' ? 'ADMIN' : 'STAFF');
        onAuthenticated(res.user);
        return;
      }

      setActivationEmail(targetEmail);
      setActivationOtp('');
      setPreviewOtp(res.previewOtp || '');
      setStaffMode('activate');
      if (res.emailSent) {
        setSuccessNotice(
          `A 6-digit OTP verification code has been sent to ${targetEmail}. Check your email inbox to activate your account.`
        );
      } else if (res.previewOtp) {
        setSuccessNotice(
          `Account created for ${targetEmail}. No server email provider secret is configured yet, so your preview OTP is displayed below.`
        );
      } else {
        setError(
          res.emailError
            ? `Account created, but sending OTP email to ${targetEmail} failed: ${res.emailError}`
            : `Account created, but sending OTP email to ${targetEmail} failed. Click "Resend OTP" to try again.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create staff account.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerifyActivation(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccessNotice('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/verify-activation', {
        method: 'POST',
        body: JSON.stringify({ email: activationEmail.trim(), otp: activationOtp.trim() }),
      });
      if (!res.user) {
        throw new Error('Unable to load account profile after activation.');
      }
      setAccessToken(res.token || null);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid or expired activation OTP.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResendOtp() {
    if (!activationEmail.trim()) {
      setError('Enter your registered email address first.');
      return;
    }
    setResendingOtp(true);
    setError('');
    setSuccessNotice('');
    try {
      const res = await apiFetch<{
        ok: boolean;
        email: string;
        emailSent?: boolean;
        emailStatus?: string;
        emailError?: string;
        previewOtp?: string;
      }>('/api/auth/resend-activation', {
        method: 'POST',
        body: JSON.stringify({ email: activationEmail.trim() }),
      });
      setPreviewOtp(res.previewOtp || '');
      if (res.emailSent) {
        setSuccessNotice(`A fresh 6-digit verification OTP has been sent to ${res.email}.`);
      } else if (res.previewOtp) {
        setSuccessNotice(`A fresh preview OTP has been generated for ${res.email} (server email gateway unset).`);
      } else {
        setError(
          res.emailError
            ? `Failed to email OTP to ${res.email}: ${res.emailError}`
            : `Failed to email OTP to ${res.email}. Please check server email settings and retry.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend activation OTP.');
    } finally {
      setResendingOtp(false);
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
      if (!res.user) {
        throw new Error('Unable to load administrator profile.');
      }
      setAccessToken(res.token || null);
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
    setActivePortal(targetPortal);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password, portal: targetPortal }),
      });
      if (!res.user) {
        throw new Error('Unable to load account profile.');
      }
      const userPortal: PortalType = res.user.role === 'ADMIN' ? 'ADMIN' : 'STAFF';
      saveRememberedIdentifier(userPortal, username.trim() || res.user.username || res.user.email, rememberAccount);
      setAccessToken(res.token || null);
      setActivePortal(userPortal);
      onAuthenticated(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403 && err.data?.requiresActivation) {
        const emailFromErr = typeof err.data.email === 'string' ? err.data.email : username;
        const previewFromErr = typeof err.data.previewOtp === 'string' ? err.data.previewOtp : '';
        const emailSentFromErr = Boolean(err.data.emailSent);
        const emailErrorFromErr = typeof err.data.emailError === 'string' ? err.data.emailError : '';
        setPortal('STAFF');
        setActivePortal('STAFF');
        setActivationEmail(emailFromErr);
        setActivationOtp('');
        setPreviewOtp(previewFromErr);
        setStaffMode('activate');
        if (emailSentFromErr) {
          setSuccessNotice(`Account verification required. A fresh 6-digit OTP has been sent to ${emailFromErr}.`);
        } else if (previewFromErr) {
          setSuccessNotice(`Account verification required for ${emailFromErr}. Use the preview OTP below to activate.`);
        } else {
          setError(emailErrorFromErr ? `${err.message} (${emailErrorFromErr})` : err.message);
        }
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function renderLoadErrorBanner() {
    if (!loadError) return null;
    return (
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
    );
  }

  function renderSignInForm(targetPortal: PortalType) {
    const isAdminPortal = targetPortal === 'ADMIN';
    const usernameInputId = isAdminPortal ? 'admin-login-username' : 'staff-login-username';
    const passwordInputId = isAdminPortal ? 'admin-login-password' : 'staff-login-password';
    return (
      <div>
        {renderLoadErrorBanner()}

        {sessionNotice && !error && !successNotice && (
          <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 p-3.5 text-sm text-amber-900">
            {sessionNotice}
          </div>
        )}

        {successNotice && (
          <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 p-3.5 text-sm text-emerald-900 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{successNotice}</span>
          </div>
        )}

        {error && (
          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">{error}</div>
        )}

        <form
          method="post"
          action="/api/auth/login"
          onSubmit={(e) => void handlePasswordLogin(e, targetPortal)}
          className="space-y-4"
        >
          <div>
            <label htmlFor={usernameInputId} className="block text-xs font-semibold text-slate-700 mb-1.5">
              {isAdminPortal ? 'Administrator Email or Username' : 'Email or Username'}
            </label>
            <input
              id={usernameInputId}
              name="username"
              type="text"
              required
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              placeholder={isAdminPortal ? 'Enter administrator email or username' : 'Enter your email or username'}
              className="w-full h-11 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-[#2563EB]"
            />
          </div>

          <div>
            <label htmlFor={passwordInputId} className="block text-xs font-semibold text-slate-700 mb-1.5">
              Password
            </label>
            <div className="relative">
              <input
                id={passwordInputId}
                name="password"
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="Enter your password"
                className="w-full h-11 pl-3.5 pr-10 text-sm text-slate-900 placeholder:text-slate-400 border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] focus:border-[#2563EB]"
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

          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={rememberAccount}
              onChange={(e) => {
                setRememberAccount(e.target.checked);
                if (!e.target.checked) {
                  saveRememberedIdentifier(targetPortal, '', false);
                }
              }}
              className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
            />
            <span>Remember my email or username on this device</span>
          </label>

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
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0B14] text-slate-900 flex flex-col overflow-x-hidden">
      {/* Clean 3-Zone Top Navigation Bar */}
      <header className="bg-white/95 backdrop-blur border-b border-slate-200 sticky top-0 z-40">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => document.getElementById('portal')?.scrollIntoView({ behavior: 'smooth' })}
            className="text-base sm:text-lg font-bold tracking-tight text-[#0B0B14] whitespace-nowrap shrink-0 text-left"
          >
            Lubaga IT Desk
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600" aria-label="Primary">
            <button
              type="button"
              onClick={() => jumpToStaffPortal('signin')}
              className="hover:text-[#0B0B14] transition-colors whitespace-nowrap shrink-0"
            >
              Staff Portal
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact />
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
        className="relative flex-1 flex items-center overflow-hidden bg-[#0B0B14] text-white py-8 sm:py-16 lg:py-20 px-4 sm:px-8"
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

        <div className="relative z-10 max-w-[1280px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-12 items-center">
          {/* Hero Branding (Top on mobile and left column on laptop) */}
          <div className="lg:col-span-6">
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
          <div id="portal-card" className="lg:col-span-6">
            <div className="w-full max-w-xl lg:ml-auto bg-white text-slate-900 border border-white/20 rounded-xl shadow-[0_24px_64px_-16px_rgba(99,102,241,0.4)] overflow-hidden">
              {portal === 'STAFF' ? (
                <div className="p-5 sm:p-8">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                    <div>
                      <h2 className="text-lg sm:text-xl font-bold text-[#0B0B14]">Hospital Staff Portal</h2>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {staffMode === 'register'
                          ? 'Create your staff account first, then sign in to access the portal.'
                          : 'Sign in with your registered email or username and password.'}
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
                      <div className="mt-5 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                        <span>Do not have a staff account yet?</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setActivationEmail(username.includes('@') ? username : '');
                              switchStaffMode('activate');
                            }}
                            className="font-medium text-slate-600 hover:text-[#2563EB] hover:underline whitespace-nowrap"
                          >
                            Verify OTP
                          </button>
                          <button
                            type="button"
                            onClick={() => switchStaffMode('register')}
                            className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                          >
                            Create Account
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : staffMode === 'activate' ? (
                    <div className="mt-5 space-y-4">
                      <div className="rounded-lg bg-indigo-50 border border-indigo-200 p-3.5 text-xs text-indigo-950 flex items-start gap-2.5">
                        <MailCheck className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" aria-hidden="true" />
                        <div>
                          <div className="font-semibold">Account Activation Required</div>
                          <p className="mt-0.5 text-indigo-900/90">
                            Enter the 6-digit OTP code sent to your email/SMS or open your activation mail link before logging into the dashboard.
                          </p>
                        </div>
                      </div>

                      {previewOtp && (
                        <div className="rounded-lg bg-amber-50 border border-amber-300 p-3.5 text-xs text-amber-950 space-y-1">
                          <div>
                            <span className="font-semibold">Preview OTP (Email gateway secret not configured yet):</span>{' '}
                            <span className="font-mono text-sm font-bold tracking-widest text-amber-900">{previewOtp}</span>
                          </div>
                          <p className="text-[11px] text-amber-900/80">
                            To send real OTP emails to registered inboxes, configure an email provider in server Secrets (Gmail App Password, SMTP, Resend, SendGrid, or Brevo).
                          </p>
                        </div>
                      )}

                      {successNotice && (
                        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3.5 text-sm text-emerald-900 flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{successNotice}</span>
                        </div>
                      )}

                      {error && (
                        <div className="rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">{error}</div>
                      )}

                      <form onSubmit={handleVerifyActivation} className="space-y-3.5">
                        <div>
                          <label htmlFor="activate-email" className="block text-xs font-semibold text-slate-700 mb-1">
                            Registered Email
                          </label>
                          <input
                            id="activate-email"
                            name="email"
                            type="email"
                            required
                            autoComplete="email"
                            spellCheck={false}
                            value={activationEmail}
                            onChange={(e) => setActivationEmail(e.target.value)}
                            placeholder="name@lubagahospital.org"
                            className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                          />
                        </div>

                        <div>
                          <label htmlFor="activate-otp" className="block text-xs font-semibold text-slate-700 mb-1">
                            6-Digit Activation OTP Code
                          </label>
                          <input
                            id="activate-otp"
                            name="otp"
                            type="text"
                            required
                            maxLength={6}
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            spellCheck={false}
                            value={activationOtp}
                            onChange={(e) => setActivationOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="Enter 6-digit OTP"
                            className="w-full h-11 px-3 text-base font-mono tracking-[0.3em] text-center text-slate-900 placeholder:text-slate-400 placeholder:tracking-normal placeholder:text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={submitting || activationOtp.length < 6}
                          className="w-full h-11 px-4 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                          <MailCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>{submitting ? 'Verifying OTP...' : 'Verify & Activate Account'}</span>
                        </button>
                      </form>

                      <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          disabled={resendingOtp}
                          onClick={() => void handleResendOtp()}
                          className="inline-flex items-center gap-1.5 font-semibold text-[#2563EB] hover:underline disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${resendingOtp ? 'animate-spin' : ''}`} aria-hidden="true" />
                          <span>{resendingOtp ? 'Sending...' : 'Resend OTP'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => switchStaffMode('signin')}
                          className="font-medium text-slate-600 hover:text-slate-900 hover:underline"
                        >
                          Back to Sign In
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-5">
                      {renderLoadErrorBanner()}
                      {error && (
                        <div className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
                          {error}
                        </div>
                      )}

                      <form method="post" action="/api/auth/register" onSubmit={handleStaffRegister} className="space-y-3.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label htmlFor="register-first-name" className="block text-xs font-semibold text-slate-700 mb-1">
                              First Name
                            </label>
                            <input
                              id="register-first-name"
                              name="first_name"
                              type="text"
                              required
                              autoComplete="given-name"
                              spellCheck={false}
                              placeholder="First name"
                              value={registerForm.first_name}
                              onChange={(e) => setRegisterForm({ ...registerForm, first_name: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                          <div>
                            <label htmlFor="register-last-name" className="block text-xs font-semibold text-slate-700 mb-1">
                              Last Name
                            </label>
                            <input
                              id="register-last-name"
                              name="last_name"
                              type="text"
                              required
                              autoComplete="family-name"
                              spellCheck={false}
                              placeholder="Last name"
                              value={registerForm.last_name}
                              onChange={(e) => setRegisterForm({ ...registerForm, last_name: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label htmlFor="register-telephone" className="block text-xs font-semibold text-slate-700 mb-1">
                              Phone Number
                            </label>
                            <input
                              id="register-telephone"
                              name="telephone"
                              type="tel"
                              required
                              autoComplete="tel"
                              spellCheck={false}
                              placeholder="+256 7XX XXX XXX"
                              value={registerForm.telephone}
                              onChange={(e) => setRegisterForm({ ...registerForm, telephone: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={registerForm.useCustomServiceElement ? 'register-service-element' : 'register-department'}
                              className="block text-xs font-semibold text-slate-700 mb-1"
                            >
                              Service Element / Department
                            </label>
                            {!registerForm.useCustomServiceElement ? (
                              <select
                                id="register-department"
                                name="department_id"
                                required
                                spellCheck={false}
                                disabled={loadingStatus && !setupStatus}
                                value={registerForm.department_id}
                                onChange={(e) => {
                                  if (e.target.value === '__custom__') {
                                    setRegisterForm({ ...registerForm, useCustomServiceElement: true });
                                  } else {
                                    setRegisterForm({ ...registerForm, department_id: e.target.value });
                                  }
                                }}
                                className="w-full h-10 px-3 text-sm text-slate-900 border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              >
                                {!setupStatus && <option value="">Loading departments...</option>}
                                {setupStatus?.departments.map((dept) => (
                                  <option key={dept.id} value={dept.id}>
                                    {dept.name}
                                  </option>
                                ))}
                                <option value="__custom__">+ Other / Custom Service Element</option>
                              </select>
                            ) : (
                              <div className="flex gap-1.5">
                                <input
                                  id="register-service-element"
                                  name="service_element"
                                  type="text"
                                  required
                                  spellCheck={false}
                                  placeholder="Enter Service Element or Dept"
                                  value={registerForm.service_element}
                                  onChange={(e) => setRegisterForm({ ...registerForm, service_element: e.target.value })}
                                  className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRegisterForm({ ...registerForm, useCustomServiceElement: false, service_element: '' })
                                  }
                                  className="px-2.5 h-10 text-xs font-medium text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50 shrink-0"
                                >
                                  List
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label htmlFor="register-email" className="block text-xs font-semibold text-slate-700 mb-1">
                              Email Address
                            </label>
                            <input
                              id="register-email"
                              name="email"
                              type="email"
                              required
                              autoComplete="email"
                              spellCheck={false}
                              placeholder="name@lubagahospital.org"
                              value={registerForm.email}
                              onChange={(e) => setRegisterForm({ ...registerForm, email: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                          <div>
                            <label htmlFor="register-username" className="block text-xs font-semibold text-slate-700 mb-1">
                              Username <span className="text-slate-400 font-normal">(optional)</span>
                            </label>
                            <input
                              id="register-username"
                              name="username"
                              type="text"
                              autoComplete="username"
                              spellCheck={false}
                              placeholder="Defaults to your email"
                              value={registerForm.username}
                              onChange={(e) => setRegisterForm({ ...registerForm, username: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                          <div>
                            <label htmlFor="register-password" className="block text-xs font-semibold text-slate-700 mb-1">
                              Password
                            </label>
                            <input
                              id="register-password"
                              name="password"
                              type="password"
                              required
                              minLength={6}
                              autoComplete="new-password"
                              placeholder="At least 6 characters"
                              value={registerForm.password}
                              onChange={(e) => setRegisterForm({ ...registerForm, password: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>
                          <div>
                            <label htmlFor="register-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1">
                              Confirm Password
                            </label>
                            <input
                              id="register-confirm-password"
                              name="confirm_password"
                              type="password"
                              required
                              minLength={6}
                              autoComplete="new-password"
                              placeholder="Re-enter password"
                              value={registerForm.confirm_password}
                              onChange={(e) => setRegisterForm({ ...registerForm, confirm_password: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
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
                          ? 'Enter your administrator credentials to sign in.'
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
                        {renderLoadErrorBanner()}
                        {error && (
                          <div className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3.5 text-sm text-red-800">
                            {error}
                          </div>
                        )}

                        <form method="post" action="/api/auth/setup-admin" onSubmit={handleAdminSetup} className="space-y-3.5">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label htmlFor="admin-setup-staff-number" className="block text-xs font-semibold text-slate-700 mb-1">
                                IT Staff Number
                              </label>
                              <input
                                id="admin-setup-staff-number"
                                name="staff_number"
                                type="text"
                                required
                                spellCheck={false}
                                placeholder="e.g., LUB-IT-001"
                                value={adminForm.staff_number}
                                onChange={(e) => setAdminForm({ ...adminForm, staff_number: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                            <div>
                              <label htmlFor="admin-setup-full-name" className="block text-xs font-semibold text-slate-700 mb-1">
                                Full Name
                              </label>
                              <input
                                id="admin-setup-full-name"
                                name="full_name"
                                type="text"
                                required
                                autoComplete="name"
                                spellCheck={false}
                                placeholder="Administrator full name"
                                value={adminForm.full_name}
                                onChange={(e) => setAdminForm({ ...adminForm, full_name: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label htmlFor="admin-setup-department" className="block text-xs font-semibold text-slate-700 mb-1">
                                Department
                              </label>
                              <select
                                id="admin-setup-department"
                                name="department_id"
                                required
                                spellCheck={false}
                                value={adminForm.department_id}
                                onChange={(e) => setAdminForm({ ...adminForm, department_id: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              >
                                {setupStatus?.departments.map((dept) => (
                                  <option key={dept.id} value={dept.id}>
                                    {dept.name}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label htmlFor="admin-setup-job-title" className="block text-xs font-semibold text-slate-700 mb-1">
                                Role Title
                              </label>
                              <input
                                id="admin-setup-job-title"
                                name="job_title"
                                type="text"
                                required
                                autoComplete="organization-title"
                                spellCheck={false}
                                value={adminForm.job_title}
                                onChange={(e) => setAdminForm({ ...adminForm, job_title: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label htmlFor="admin-setup-email" className="block text-xs font-semibold text-slate-700 mb-1">
                                Official Email
                              </label>
                              <input
                                id="admin-setup-email"
                                name="email"
                                type="email"
                                required
                                autoComplete="email"
                                placeholder="admin@lubagahospital.org"
                                value={adminForm.email}
                                onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                            <div>
                              <label htmlFor="admin-setup-telephone" className="block text-xs font-semibold text-slate-700 mb-1">
                                Telephone
                              </label>
                              <input
                                id="admin-setup-telephone"
                                name="telephone"
                                type="tel"
                                required
                                autoComplete="tel"
                                placeholder="+256 7XX XXX XXX"
                                value={adminForm.telephone}
                                onChange={(e) => setAdminForm({ ...adminForm, telephone: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                          </div>

                          <div>
                            <label htmlFor="admin-setup-username" className="block text-xs font-semibold text-slate-700 mb-1">
                              Administrator Username
                            </label>
                            <input
                              id="admin-setup-username"
                              name="username"
                              type="text"
                              required
                              autoComplete="username"
                              spellCheck={false}
                              placeholder="Choose administrator username"
                              value={adminForm.username}
                              onChange={(e) => setAdminForm({ ...adminForm, username: e.target.value })}
                              className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                            <div>
                              <label htmlFor="admin-setup-password" className="block text-xs font-semibold text-slate-700 mb-1">
                                Password
                              </label>
                              <input
                                id="admin-setup-password"
                                name="password"
                                type="password"
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="At least 6 characters"
                                value={adminForm.password}
                                onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                              />
                            </div>
                            <div>
                              <label htmlFor="admin-setup-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1">
                                Confirm Password
                              </label>
                              <input
                                id="admin-setup-confirm-password"
                                name="confirm_password"
                                type="password"
                                required
                                minLength={6}
                                autoComplete="new-password"
                                placeholder="Re-enter password"
                                value={adminForm.confirm_password}
                                onChange={(e) => setAdminForm({ ...adminForm, confirm_password: e.target.value })}
                                className="w-full h-10 px-3 text-sm text-slate-900 placeholder:text-slate-400 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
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

        </div>
      </section>

      {/* Public Non-PII Live Hospital Equipment Stock Overview (visible even when signed out) */}
      {setupStatus?.publicOverview && (
        <section className="bg-[#0E0E1A] border-t border-white/10 py-10 px-4 sm:px-8 text-white">
          <div className="max-w-[1280px] mx-auto space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-lg sm:text-xl font-bold text-white">Live Hospital IT Equipment Stock</h2>
                <p className="text-xs sm:text-sm text-slate-400 mt-0.5">
                  Current store availability across active categories. Sign in to view your personal bookings and past entries.
                </p>
              </div>
              <button
                type="button"
                onClick={() => jumpToStaffPortal('signin')}
                className="px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
              >
                Sign In to View My Entries
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white/5 border border-white/10 rounded-lg p-4">
                <div className="text-xs text-slate-400">Total Registered Units</div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-white">
                  {setupStatus.publicOverview.summary.totalUnits}
                </div>
              </div>
              <div className="bg-white/5 border border-white/10 rounded-lg p-4">
                <div className="text-xs text-slate-400">Available in Store</div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-400">
                  {setupStatus.publicOverview.summary.availableUnits}
                </div>
              </div>
              <div className="bg-white/5 border border-white/10 rounded-lg p-4">
                <div className="text-xs text-slate-400">Currently Borrowed</div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-indigo-300">
                  {setupStatus.publicOverview.summary.borrowedUnits}
                </div>
              </div>
              <div className="bg-white/5 border border-white/10 rounded-lg p-4">
                <div className="text-xs text-slate-400">Equipment Categories</div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-300">
                  {setupStatus.publicOverview.summary.activeCategories}
                </div>
              </div>
            </div>

            {setupStatus.publicOverview.categoryStock.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {setupStatus.publicOverview.categoryStock.map((cat) => {
                  const avail = Number(cat.available_units || 0);
                  const total = Number(cat.total_units || 0);
                  const borrowed = Number(cat.borrowed_units || 0);
                  return (
                    <div
                      key={cat.id}
                      className="bg-white/5 border border-white/10 rounded-lg p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-indigo-300 bg-indigo-500/15 px-2 py-0.5 rounded">
                          {cat.code_prefix}
                        </span>
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            avail > 0 ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {avail} avail
                        </span>
                      </div>
                      <div className="mt-2 text-sm font-semibold text-white truncate">{cat.name}</div>
                      <div className="mt-1 text-[11px] text-slate-400 font-mono tabular-nums">
                        Stock: {total} · Out: {borrowed}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Quiet Footer */}
      <footer className="bg-[#08080F] border-t border-white/10 py-6 px-5 sm:px-8 text-xs text-slate-400">
        <div className="max-w-[1280px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div>Uganda Martyrs&apos; Hospital Lubaga · Information Technology Department</div>
          <div>IT Equipment Requisition, Issuance &amp; Accountability Desk</div>
        </div>
      </footer>
      <OfflineIndicator />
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
                <label htmlFor="force-current-password" className="block text-xs font-semibold text-slate-700 mb-1">
                  Temporary Password
                </label>
                <input
                  id="force-current-password"
                  name="currentPassword"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full h-11 sm:h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="force-new-password" className="block text-xs font-semibold text-slate-700 mb-1">
                    New Password
                  </label>
                  <input
                    id="force-new-password"
                    name="newPassword"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-11 sm:h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
                <div>
                  <label htmlFor="force-confirm-password" className="block text-xs font-semibold text-slate-700 mb-1">
                    Confirm New Password
                  </label>
                  <input
                    id="force-confirm-password"
                    name="confirmPassword"
                    type="password"
                    required
                    minLength={6}
                    autoComplete="new-password"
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
