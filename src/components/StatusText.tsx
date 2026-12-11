import { AlertTriangle, CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import React from 'react';

const STATUS_STYLES: Record<
  string,
  { text: string; bg: string; border: string; label: string; tone: 'good' | 'warn' | 'bad' | 'blue' | 'neutral' }
> = {
  AVAILABLE: { text: 'text-emerald-800', bg: 'bg-emerald-50', border: 'border-emerald-200', label: 'Available', tone: 'good' },
  APPROVED: { text: 'text-emerald-800', bg: 'bg-emerald-50', border: 'border-emerald-200', label: 'Approved', tone: 'good' },
  RETURNED: { text: 'text-emerald-800', bg: 'bg-emerald-50', border: 'border-emerald-200', label: 'Returned', tone: 'good' },
  GOOD: { text: 'text-emerald-800', bg: 'bg-emerald-50', border: 'border-emerald-200', label: 'Good', tone: 'good' },
  EXCELLENT: { text: 'text-emerald-800', bg: 'bg-emerald-50', border: 'border-emerald-200', label: 'Excellent', tone: 'good' },
  SENT: { text: 'text-emerald-800', bg: 'bg-emerald-50', border: 'border-emerald-200', label: 'Sent', tone: 'good' },
  ACTIVE: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Active Reservation', tone: 'warn' },
  PENDING: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Pending Review', tone: 'warn' },
  RESERVED: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Reserved', tone: 'warn' },
  FAIR: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Fair', tone: 'warn' },
  UNDER_MAINTENANCE: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Under Maintenance', tone: 'warn' },
  NEEDS_MAINTENANCE: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Needs Maintenance', tone: 'warn' },
  PARTIALLY_ISSUED: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Partially Issued', tone: 'warn' },
  PARTIALLY_RETURNED: { text: 'text-amber-800', bg: 'bg-amber-50', border: 'border-amber-200', label: 'Partially Returned', tone: 'warn' },
  OUT: { text: 'text-blue-800', bg: 'bg-blue-50', border: 'border-blue-200', label: 'Out', tone: 'blue' },
  BORROWED: { text: 'text-blue-800', bg: 'bg-blue-50', border: 'border-blue-200', label: 'Out (Borrowed)', tone: 'blue' },
  OUTSTANDING: { text: 'text-blue-800', bg: 'bg-blue-50', border: 'border-blue-200', label: 'Out (Borrowed)', tone: 'blue' },
  ISSUED: { text: 'text-blue-800', bg: 'bg-blue-50', border: 'border-blue-200', label: 'Out (Issued)', tone: 'blue' },
  APPROVAL_DELAYED: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Waited Too Long', tone: 'bad' },
  WAITING_LONG: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Waited Too Long', tone: 'bad' },
  OVERDUE: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Overdue', tone: 'bad' },
  REJECTED: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Rejected', tone: 'bad' },
  DAMAGED: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Damaged', tone: 'bad' },
  LOST: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Lost', tone: 'bad' },
  POOR: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Poor', tone: 'bad' },
  FAILED: { text: 'text-red-800', bg: 'bg-red-50', border: 'border-red-200', label: 'Failed', tone: 'bad' },
  EXPIRED: { text: 'text-slate-700', bg: 'bg-slate-100', border: 'border-slate-200', label: 'Expired', tone: 'neutral' },
  RELEASED: { text: 'text-slate-700', bg: 'bg-slate-100', border: 'border-slate-200', label: 'Released', tone: 'neutral' },
  CANCELLED: { text: 'text-slate-700', bg: 'bg-slate-100', border: 'border-slate-200', label: 'Cancelled', tone: 'neutral' },
  RETIRED: { text: 'text-slate-700', bg: 'bg-slate-100', border: 'border-slate-200', label: 'Retired', tone: 'neutral' },
};

export function formatWaitDuration(hours: number): string {
  const safeHours = Math.max(0, Number(hours || 0));
  if (safeHours < 1) {
    const mins = Math.max(1, Math.round(safeHours * 60));
    return `${mins}m`;
  }
  if (safeHours < 24) {
    return `${safeHours.toFixed(1).replace(/\.0$/, '')}h`;
  }
  const days = Math.floor(safeHours / 24);
  const remHours = Math.round(safeHours % 24);
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function StatusTag({ status, customLabel }: { status: string; customLabel?: string }) {
  const meta = STATUS_STYLES[status] || {
    text: 'text-slate-700',
    bg: 'bg-slate-100',
    border: 'border-slate-200',
    label: status,
    tone: 'neutral',
  };

  const Icon =
    meta.tone === 'good'
      ? CheckCircle2
      : meta.tone === 'warn' || meta.tone === 'blue'
        ? Clock
        : meta.tone === 'bad'
          ? status === 'REJECTED'
            ? XCircle
            : AlertTriangle
          : ShieldAlert;

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-xs font-medium rounded border whitespace-nowrap ${meta.bg} ${meta.text} ${meta.border}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{customLabel || meta.label}</span>
    </span>
  );
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-UG', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateOnly(value: string | null | undefined): string {
  if (!value) return '—';
  return value.slice(0, 10);
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  tone = 'navy',
  busy = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: 'navy' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4" role="dialog" aria-modal="true">
      <div className="w-full sm:max-w-md rounded-t-2xl sm:rounded-lg bg-white border border-slate-200 shadow-lg p-5 sm:p-6 max-h-[90vh] overflow-y-auto pb-safe">
        <h3 className="text-base font-semibold text-slate-900">{title}</h3>
        <p className="mt-2 text-sm text-slate-600 leading-relaxed whitespace-pre-line">{message}</p>
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-6 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 sm:gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`w-full sm:w-auto min-h-[44px] sm:min-h-0 px-4 py-2 text-sm font-medium text-white rounded-md transition-colors whitespace-nowrap disabled:opacity-60 ${
              tone === 'danger' ? 'bg-red-700 hover:bg-red-800' : 'bg-[#0B1F3A] hover:bg-[#14325B]'
            }`}
          >
            {busy ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
