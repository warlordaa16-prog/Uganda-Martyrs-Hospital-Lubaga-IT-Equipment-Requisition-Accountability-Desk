import { Bell, CheckCheck, CheckCircle2, KeyRound, Mail, User } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';
import type { NotificationItem, UserProfile } from '../types';
import { BiometricPanel } from './BiometricPanel';
import { StatusTag, formatDateTime } from './StatusText';

export function NotificationsView({ onUnreadChange }: { onUnreadChange: (count: number) => void }) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadNotifications() {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ notifications: NotificationItem[]; unreadCount: number }>('/api/notifications');
      setItems(res.notifications);
      onUnreadChange(res.unreadCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadNotifications();
  }, []);

  async function markRead(id: number) {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      await loadNotifications();
    } catch {
      // ignore
    }
  }

  async function markAllRead() {
    try {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      await loadNotifications();
    } catch {
      // ignore
    }
  }

  const unreadCount = items.filter((n) => n.is_read === 0).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Notifications</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Real-time requisition, reservation, issuance, overdue, and return alerts.
          </p>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md transition-colors whitespace-nowrap"
          >
            <CheckCheck className="w-4 h-4" aria-hidden="true" />
            <span>Mark All Read ({unreadCount})</span>
          </button>
        )}
      </div>

      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadNotifications()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {(!error || items.length > 0) && (
      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading notifications...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center">
            <Bell className="w-8 h-8 text-slate-400 mx-auto mb-2" aria-hidden="true" />
            <div className="text-sm font-medium text-slate-900">No notifications yet</div>
            <p className="text-xs text-slate-500 mt-1">Equipment updates and approval notices will appear here.</p>
          </div>
        ) : (
          items.map((item) => {
            const alertStyle =
              item.type === 'EQUIPMENT_RETURNED'
                ? {
                    row: 'border-l-4 border-l-emerald-600 bg-emerald-50/40',
                    status: 'RETURNED',
                    label: 'Returned',
                  }
                : item.type === 'APPROVAL_DELAYED'
                  ? {
                      row: 'border-l-4 border-l-red-600 bg-red-50/45',
                      status: 'APPROVAL_DELAYED',
                      label: 'Waited Too Long',
                    }
                  : item.type === 'EQUIPMENT_OVERDUE' || item.type === 'EQUIPMENT_DAMAGED'
                    ? {
                        row: 'border-l-4 border-l-red-600 bg-red-50/40',
                        status: item.type === 'EQUIPMENT_DAMAGED' ? 'DAMAGED' : 'OVERDUE',
                        label: item.type === 'EQUIPMENT_DAMAGED' ? 'Damaged' : 'Overdue',
                      }
                    : item.type === 'EQUIPMENT_ISSUED'
                      ? {
                          row: 'border-l-4 border-l-blue-600 bg-blue-50/40',
                          status: 'OUT',
                          label: 'Out',
                        }
                      : item.type === 'NEW_REQUISITION'
                        ? {
                            row: 'border-l-4 border-l-[#2563EB] bg-blue-50/25',
                            status: 'PENDING',
                            label: 'New Requisition',
                          }
                        : null;

            return (
              <div
                key={item.id}
                className={`p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                  alertStyle ? alertStyle.row : item.is_read === 0 ? 'bg-slate-50/80' : 'bg-white'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-slate-900 text-sm">{item.title}</span>
                    {alertStyle && <StatusTag status={alertStyle.status} customLabel={alertStyle.label} />}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatDateTime(item.created_at)}</span>
                    {item.is_read === 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#0B1F3A]">Unread</span>
                      </>
                    )}
                    {item.email_status !== 'NOT_APPLICABLE' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3 h-3" aria-hidden="true" />
                          <StatusTag status={item.email_status} customLabel={`Email ${item.email_status}`} />
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-sm text-slate-700 leading-relaxed">{item.message}</p>
                </div>
                {item.is_read === 0 && (
                  <button
                    type="button"
                    onClick={() => markRead(item.id)}
                    className="min-h-[40px] sm:min-h-0 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 whitespace-nowrap shrink-0 self-start"
                  >
                    Mark Read
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
      )}
    </div>
  );
}

export function ProfileAndSecurityView({
  user,
  onUserUpdated,
  initialTab = 'profile',
}: {
  user: UserProfile;
  onUserUpdated: (updated: UserProfile) => void;
  initialTab?: 'profile' | 'password';
}) {
  const [fullName, setFullName] = useState(user.full_name);
  const [email, setEmail] = useState(user.email);
  const [telephone, setTelephone] = useState(user.telephone);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState('');
  const [profileErr, setProfileErr] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');

  async function refreshUser() {
    const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
    onUserUpdated(res.user);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileErr('');
    setProfileMsg('');
    setProfileSaving(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({ full_name: fullName, email, telephone }),
      });
      onUserUpdated(res.user);
      setProfileMsg('Contact profile updated.');
    } catch (err) {
      setProfileErr(err instanceof Error ? err.message : 'Unable to update profile.');
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwErr('');
    setPwMsg('');
    if (newPassword !== confirmPassword) {
      setPwErr('New password and confirmation do not match.');
      return;
    }
    setPwSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; user: UserProfile }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwMsg('Password changed successfully.');
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : 'Unable to change password.');
    } finally {
      setPwSaving(false);
    }
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h2 className="text-xl font-bold text-slate-900">
          {initialTab === 'password' ? 'Change Password & Biometric Security' : 'My Profile & Security'}
        </h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Manage your hospital contact details, password, and hardware biometric authentication passkeys.
        </p>
      </div>

      {/* Biometric Passkey Management */}
      <BiometricPanel onUpdated={() => void refreshUser()} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Profile Form */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2 border-b border-slate-200 pb-3">
            <User className="w-4 h-4 text-[#0B1F3A]" aria-hidden="true" />
            <span>Staff Account Information</span>
          </h3>

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-md p-3">
            <div>
              <span className="text-slate-500 block">Staff Number</span>
              <span className="font-mono font-medium text-slate-900">{user.staff_number}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Username</span>
              <span className="font-mono font-medium text-slate-900">{user.username}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Department</span>
              <span className="font-medium text-slate-900">{user.department_name}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Role &amp; Title</span>
              <span className="font-medium text-slate-900">{user.job_title} ({user.role})</span>
            </div>
          </div>

          {profileErr && <div className="mt-3 rounded bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">{profileErr}</div>}
          {profileMsg && (
            <div className="mt-3 rounded bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{profileMsg}</span>
            </div>
          )}

          <form onSubmit={handleSaveProfile} className="mt-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Telephone Number</label>
              <input
                type="tel"
                required
                value={telephone}
                onChange={(e) => setTelephone(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
              />
            </div>
            <button
              type="submit"
              disabled={profileSaving}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
            >
              {profileSaving ? 'Saving...' : 'Save Profile'}
            </button>
          </form>
        </div>

        {/* Password Change Form */}
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2 border-b border-slate-200 pb-3">
            <KeyRound className="w-4 h-4 text-[#0B1F3A]" aria-hidden="true" />
            <span>Change Account Password</span>
          </h3>

          {pwErr && <div className="mt-4 rounded bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">{pwErr}</div>}
          {pwMsg && (
            <div className="mt-4 rounded bg-emerald-50 border border-emerald-200 p-2.5 text-xs text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{pwMsg}</span>
            </div>
          )}

          <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">New Password</label>
              <input
                type="password"
                required
                minLength={6}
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
                minLength={6}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
              />
            </div>
            <p className="text-xs text-slate-500">
              Minimum 6 characters.
            </p>
            <button
              type="submit"
              disabled={pwSaving}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-medium rounded-md transition-colors disabled:opacity-50"
            >
              {pwSaving ? 'Updating...' : 'Update Password'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
