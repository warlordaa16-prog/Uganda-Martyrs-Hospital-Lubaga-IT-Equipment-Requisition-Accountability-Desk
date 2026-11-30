import { Copy, Fingerprint, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch, setAccessToken } from '../lib/api';
import {
  type BiometricCapability,
  authenticateWithBiometrics,
  detectBiometricCapability,
} from '../lib/biometrics';
import type { Department, UserProfile } from '../types';
import { BiometricPanel } from '../components/BiometricPanel';

interface SetupStatus {
  initialized: boolean;
  totalUsers: number;
  departments: Department[];
}

export function AuthView({
  onAuthenticated,
}: {
  onAuthenticated: (user: UserProfile) => void;
}) {
  const [setupStatus, setSetupStatus] = useState<SetupStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [authMode, setAuthMode] = useState<'biometric' | 'password'>('password');
  const [capability, setCapability] = useState<BiometricCapability | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  // First-run admin setup form state (zero demo accounts)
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

  useEffect(() => {
    async function init() {
      try {
        const [status, cap] = await Promise.all([
          apiFetch<SetupStatus>('/api/auth/setup-status'),
          detectBiometricCapability(),
        ]);
        setSetupStatus(status);
        setCapability(cap);
        if (status.departments.length > 0) {
          const itDept = status.departments.find((d) => d.code === 'IT') || status.departments[0];
          setAdminForm((prev) => ({ ...prev, department_id: String(itDept.id) }));
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to connect to system server.');
      } finally {
        setLoadingStatus(false);
      }
    }
    void init();
  }, []);

  async function handleAdminSetup(e: React.FormEvent) {
    e.preventDefault();
    setError('');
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
      setError(err instanceof Error ? err.message : 'Failed to initialize administrator account.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      setAccessToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBiometricLogin(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await authenticateWithBiometrics<UserProfile>(username.trim() || undefined);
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

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col lg:flex-row">
      {/* Left Institutional Panel */}
      <div className="lg:w-[44%] bg-[#0B1F3A] text-white p-8 lg:p-12 flex flex-col justify-between">
        <div>
          <div className="text-xs font-medium tracking-wider uppercase text-slate-300">
            Uganda Martyrs&apos; Hospital Lubaga
          </div>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-white leading-tight text-balance">
            IT Equipment Requisition &amp; Accountability Desk
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            Centralized digital control for hospital IT inventory, staff equipment requisitions, concurrency-safe unit reservations, physical issuance tracking, and return accountability.
          </p>
        </div>

        <div className="mt-10 border-t border-white/15 pt-6 space-y-4 text-sm text-slate-300">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-medium text-white">No Pre-Seeded Demo Accounts</div>
              <div className="text-xs text-slate-300 mt-0.5">
                Access is strictly provisioned by the IT Administrator. Staff accounts require an individual password update on first login.
              </div>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Fingerprint className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-medium text-white">FIDO2 / WebAuthn Biometric Security</div>
              <div className="text-xs text-slate-300 mt-0.5">
                Hardware-backed Touch ID, Face ID, Windows Hello, and security key verification with replay-protected counters.
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication / First-Run Setup Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-lg p-6 sm:p-8">
          {loadingStatus ? (
            <div className="py-12 text-center text-sm text-slate-500">Checking system initialization status...</div>
          ) : !setupStatus?.initialized ? (
            <div>
              <div className="border-b border-slate-200 pb-4">
                <h2 className="text-xl font-bold text-slate-900">System Initialization</h2>
                <p className="mt-1 text-sm text-slate-600">
                  No user accounts exist yet. Create the primary IT Administrator account to initialize Lubaga Hospital IT Equipment Desk.
                </p>
              </div>

              {error && (
                <div className="mt-4 rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>
              )}

              <form onSubmit={handleAdminSetup} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Staff Number</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g., LUB-IT-001"
                      value={adminForm.staff_number}
                      onChange={(e) => setAdminForm({ ...adminForm, staff_number: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      placeholder="Full legal name"
                      value={adminForm.full_name}
                      onChange={(e) => setAdminForm({ ...adminForm, full_name: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
                    <select
                      required
                      value={adminForm.department_id}
                      onChange={(e) => setAdminForm({ ...adminForm, department_id: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    >
                      {setupStatus?.departments.map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Job Title</label>
                    <input
                      type="text"
                      required
                      value={adminForm.job_title}
                      onChange={(e) => setAdminForm({ ...adminForm, job_title: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Official Email</label>
                    <input
                      type="email"
                      required
                      placeholder="name@lubagahospital.org"
                      value={adminForm.email}
                      onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Telephone</label>
                    <input
                      type="tel"
                      required
                      placeholder="+256 7XX XXX XXX"
                      value={adminForm.telephone}
                      onChange={(e) => setAdminForm({ ...adminForm, telephone: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Administrator Username</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., it.admin"
                    value={adminForm.username}
                    onChange={(e) => setAdminForm({ ...adminForm, username: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={adminForm.password}
                      onChange={(e) => setAdminForm({ ...adminForm, password: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Confirm Password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={adminForm.confirm_password}
                      onChange={(e) => setAdminForm({ ...adminForm, confirm_password: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                </div>
                <p className="text-xs text-slate-500">
                  Minimum 8 characters with uppercase, lowercase, and numeric characters. Once created, you can immediately enroll biometric authentication.
                </p>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
                >
                  {submitting ? 'Initializing System...' : 'Create Administrator Account & Launch'}
                </button>
              </form>
            </div>
          ) : (
            <div>
              <div className="border-b border-slate-200 pb-4">
                <h2 className="text-xl font-bold text-slate-900">Hospital Staff &amp; IT Sign In</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Authenticate with your enrolled biometric passkey or your IT-issued credentials.
                </p>
              </div>

              {/* Auth method segmented control */}
              <div className="mt-5 grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('biometric');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                    authMode === 'biometric' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Fingerprint className="w-4 h-4" aria-hidden="true" />
                  <span>Biometric Passkey</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('password');
                    setError('');
                  }}
                  className={`flex items-center justify-center gap-2 py-2 px-3 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
                    authMode === 'password' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  <span>Username &amp; Password</span>
                </button>
              </div>

              {error && (
                <div className="mt-4 rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>
              )}

              {authMode === 'biometric' ? (
                <form onSubmit={handleBiometricLogin} className="mt-5 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Username or Email <span className="text-slate-400 font-normal">(optional for passkey autofill)</span>
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="Leave blank to select a device passkey"
                      autoComplete="username webauthn"
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>

                  {capability?.inIframe && (
                    <div className="rounded-md bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                      <span>Using an embedded preview? Open directly in a standalone tab if your browser blocks biometric prompts inside iframes.</span>
                      <button
                        type="button"
                        onClick={handleCopyUrl}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                      >
                        <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{copiedUrl ? 'Copied' : 'Copy URL'}</span>
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting || (capability !== null && !capability.supported)}
                    className="w-full py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-semibold rounded-md transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Fingerprint className="w-4 h-4" aria-hidden="true" />
                    <span>{submitting ? 'Verifying Biometrics...' : 'Sign In with Biometrics'}</span>
                  </button>

                  <p className="text-xs text-slate-500 text-center">
                    First-time users must sign in once with their IT-issued credentials to enroll a biometric passkey.
                  </p>
                </form>
              ) : (
                <form onSubmit={handlePasswordLogin} className="mt-5 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Username or Official Email</label>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      autoComplete="username"
                      placeholder="Enter your username"
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Password</label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      placeholder="Enter your password"
                      className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-semibold rounded-md transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Lock className="w-4 h-4" aria-hidden="true" />
                    <span>{submitting ? 'Authenticating...' : 'Sign In'}</span>
                  </button>
                  <p className="text-xs text-slate-500 text-center">
                    Hospital staff accounts are provisioned by the Lubaga Hospital IT Department.
                  </p>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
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
    <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
      <div className="w-full max-w-2xl space-y-6">
        <div className="bg-white border border-slate-200 rounded-lg p-6 sm:p-8">
          <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900">Mandatory First-Login Security Setup</h2>
              <p className="mt-1 text-sm text-slate-600">
                Welcome, <span className="font-medium text-slate-900">{user.full_name}</span> ({user.staff_number}). Please replace your temporary password before accessing hospital equipment records.
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>

          {!passwordUpdated ? (
            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              {error && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Temporary Password</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Confirm New Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
                  />
                </div>
              </div>
              <p className="text-xs text-slate-500">
                Use at least 8 characters with uppercase, lowercase, and numeric characters.
              </p>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
              >
                {saving ? 'Updating Password...' : 'Update Password & Continue'}
              </button>
            </form>
          ) : (
            <div className="mt-5 space-y-5">
              <div className="rounded-md bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-900">
                Your password has been updated. You can now enroll a biometric passkey below (recommended) or proceed straight to your dashboard.
              </div>
              <BiometricPanel title="Enroll Biometric Login (Optional)" />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => updatedUser && onCompleted(updatedUser)}
                  className="px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-semibold rounded-md transition-colors"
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
