import { CheckCircle2, Copy, Fingerprint, ShieldCheck, Trash2 } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import {
  type BiometricCapability,
  detectBiometricCapability,
  enrollBiometricPasskey,
} from '../lib/biometrics';
import type { WebAuthnCredentialItem } from '../types';
import { ConfirmModal, formatDateTime } from './StatusText';

export function BiometricPanel({
  onUpdated,
  title = 'Biometric Passkey Authentication',
}: {
  onUpdated?: () => void;
  title?: string;
}) {
  const [credentials, setCredentials] = useState<WebAuthnCredentialItem[]>([]);
  const [capability, setCapability] = useState<BiometricCapability | null>(null);
  const [label, setLabel] = useState('Workstation / Mobile Biometric');
  const [loading, setLoading] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WebAuthnCredentialItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  async function loadData() {
    setLoading(true);
    try {
      const [cap, credRes] = await Promise.all([
        detectBiometricCapability(),
        apiFetch<{ credentials: WebAuthnCredentialItem[] }>('/api/auth/webauthn/credentials'),
      ]);
      setCapability(cap);
      setCredentials(credRes.credentials);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load biometric credentials.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  async function handleEnroll(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setEnrolling(true);
    try {
      await enrollBiometricPasskey(label);
      setSuccess('Biometric passkey enrolled successfully. You can now use device biometrics to sign in.');
      await loadData();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric enrollment failed.');
    } finally {
      setEnrolling(false);
    }
  }

  async function handleRevoke() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await apiFetch(`/api/auth/webauthn/credentials/${deleteTarget.id}`, { method: 'DELETE' });
      setDeleteTarget(null);
      setSuccess('Biometric passkey removed.');
      await loadData();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove biometric passkey.');
    } finally {
      setDeleting(false);
    }
  }

  function handleCopyUrl() {
    navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    });
  }

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Fingerprint className="w-5 h-5 text-[#0B1F3A] shrink-0" aria-hidden="true" />
            <span>{title}</span>
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Enroll FIDO2 / WebAuthn hardware biometrics (Touch ID, Face ID, Windows Hello, Android Fingerprint, or FIDO security key) for passwordless sign-in and step-up verification.
          </p>
        </div>
        <div className="text-xs font-mono text-slate-600 tabular-nums">
          {credentials.length} enrolled {credentials.length === 1 ? 'device' : 'devices'}
        </div>
      </div>

      {capability && !capability.supported && (
        <div className="mt-4 rounded-md bg-amber-50 border border-amber-200 p-3 text-sm text-amber-900">
          {capability.reason}
        </div>
      )}

      {capability?.inIframe && (
        <div className="mt-4 rounded-md bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-3">
          <span>
            Running inside an embedded frame. If your browser restricts WebAuthn prompts in frames, copy the app URL and open it in a standalone HTTPS tab to enroll or use device biometrics.
          </span>
          <button
            type="button"
            onClick={handleCopyUrl}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 bg-white border border-slate-300 rounded text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{copiedUrl ? 'URL Copied' : 'Copy App URL'}</span>
          </button>
        </div>
      )}

      {error && (
        <div className="mt-4 rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>
      )}
      {success && (
        <div className="mt-4 rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{success}</span>
        </div>
      )}

      <form onSubmit={handleEnroll} className="mt-5 flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
        <div className="flex-1">
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Device / Authenticator Label</label>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            required
            maxLength={80}
            placeholder="e.g., IT Desk Laptop Touch ID"
            className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
          />
        </div>
        <button
          type="submit"
          disabled={enrolling || (capability !== null && !capability.supported)}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] sm:min-h-0 px-4 py-2.5 sm:py-2 text-sm font-medium text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md transition-colors whitespace-nowrap disabled:opacity-50"
        >
          <Fingerprint className="w-4 h-4" aria-hidden="true" />
          <span>{enrolling ? 'Waiting for Biometric...' : 'Enroll Biometric Passkey'}</span>
        </button>
      </form>

      <div className="mt-6">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">Registered Biometric Authenticators</h4>
        {loading ? (
          <div className="text-sm text-slate-500 py-4">Loading registered authenticators...</div>
        ) : credentials.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-300 p-4 text-sm text-slate-600">
            No biometric authenticators enrolled yet. Enroll your device fingerprint, face unlock, or hardware security key above.
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden border border-slate-200 rounded-md divide-y divide-slate-200">
              {credentials.map((cred) => (
                <div key={cred.id} className="p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                      <span className="font-medium text-sm text-slate-900 truncate">{cred.label}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">{cred.device_type}</span>
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums space-y-0.5">
                    <div>Enrolled: {formatDateTime(cred.created_at)}</div>
                    <div>Last used: {formatDateTime(cred.last_used_at)}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(cred)}
                    className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 rounded border border-red-200"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Revoke Passkey</span>
                  </button>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">Authenticator Label</th>
                    <th className="py-2.5 px-3 font-medium">Type</th>
                    <th className="py-2.5 px-3 font-medium">Enrolled</th>
                    <th className="py-2.5 px-3 font-medium">Last Used</th>
                    <th className="py-2.5 px-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {credentials.map((cred) => (
                    <tr key={cred.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-medium text-slate-900 flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                        <span>{cred.label}</span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600 font-mono text-xs">{cred.device_type}</td>
                      <td className="py-2.5 px-3 text-slate-600 tabular-nums text-xs">{formatDateTime(cred.created_at)}</td>
                      <td className="py-2.5 px-3 text-slate-600 tabular-nums text-xs">{formatDateTime(cred.last_used_at)}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(cred)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded border border-red-200 whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Revoke</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Revoke Biometric Passkey"
        message={`Remove "${deleteTarget?.label}" from your account? That device will no longer be able to sign in with biometrics until re-enrolled.`}
        confirmLabel="Revoke Passkey"
        tone="danger"
        busy={deleting}
        onConfirm={handleRevoke}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
