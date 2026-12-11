import {
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  Edit3,
  Fingerprint,
  KeyRound,
  Layers,
  Plus,
  Search,
  Trash2,
  UserPlus,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { ChartCanvas } from '../../components/ChartCanvas';
import { EquipmentAlertsPanel, type EquipmentAlertsPayload } from '../../components/EquipmentAlertsPanel';
import { ConfirmModal, StatusTag, formatDateOnly, formatDateTime, formatWaitDuration } from '../../components/StatusText';
import { ApiError, apiFetch } from '../../lib/api';
import { performBiometricStepUp } from '../../lib/biometrics';
import type {
  CategoryStockItem,
  Department,
  EquipmentCategory,
  EquipmentModel,
  EquipmentUnit,
  WebAuthnCredentialItem,
} from '../../types';

export type AdminSection =
  | 'dashboard'
  | 'staff'
  | 'departments'
  | 'inventory'
  | 'categories'
  | 'requisitions'
  | 'reservations'
  | 'issuance'
  | 'returns'
  | 'borrowed'
  | 'overdue'
  | 'reports'
  | 'notifications'
  | 'audit'
  | 'settings'
  | 'profile';

// ======================== 1. ADMIN DASHBOARD ========================

export function AdminDashboardView({ onNavigate }: { onNavigate: (sec: AdminSection) => void }) {
  const [data, setData] = useState<{
    summary: {
      totalUnits: number;
      availableUnits: number;
      reservedUnits: number;
      borrowedUnits: number;
      overdueCount: number;
      maintenanceUnits: number;
      damagedUnits: number;
      pendingRequisitions: number;
      tatExceededCount?: number;
      delayedApprovalCount?: number;
      returnedCount?: number;
    };
    approvalAlertHours?: number;
    alerts?: EquipmentAlertsPayload;
    categoryStock?: CategoryStockItem[];
    pendingBookingRequests?: Array<Record<string, unknown>>;
    charts: {
      statusDistribution: Array<{ status: string; count: number }>;
      borrowingTrends: Array<{ month: string; count: number }>;
      topBorrowedEquipment: Array<{ name: string; borrow_count: number }>;
      departmentStats: Array<{ department_name: string; code: string; borrow_count: number }>;
      outstandingVsOverdue: { onTimeBorrowed: number; overdue: number };
    };
    overdueItems: Array<Record<string, unknown>>;
    recentRequisitions: Array<Record<string, unknown>>;
    recentIssuances?: Array<Record<string, unknown>>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [approveTarget, setApproveTarget] = useState<Record<string, unknown> | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Record<string, unknown> | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [dashError, setDashError] = useState('');
  const [dashSuccess, setDashSuccess] = useState('');

  async function loadDashboard(silent = false) {
    if (!silent) {
      setLoading(true);
      setDashError('');
    }
    try {
      const res = await apiFetch<typeof data>('/api/admin/dashboard');
      setData(res);
      if (silent) setDashError('');
    } catch (err) {
      if (!silent) {
        setDashError(err instanceof Error ? err.message : 'Unable to load IT Administrator dashboard.');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    void loadDashboard(false);
    const interval = setInterval(() => {
      void loadDashboard(true);
    }, 15_000);
    return () => clearInterval(interval);
  }, []);

  async function handleQuickApprove() {
    if (!approveTarget) return;
    setActionBusy(true);
    setDashError('');
    setDashSuccess('');
    try {
      let res: { allocatedCodes: string[]; requisitionNumber: string };
      try {
        res = await apiFetch(`/api/admin/requisitions/${approveTarget.id}/approve`, { method: 'POST' });
      } catch (err) {
        if (err instanceof ApiError && err.status === 428) {
          const stepUpToken = await performBiometricStepUp();
          res = await apiFetch(`/api/admin/requisitions/${approveTarget.id}/approve`, {
            method: 'POST',
            stepUpToken,
          });
        } else {
          throw err;
        }
      }
      setDashSuccess(
        `Accepted ${res.requisitionNumber}. Reserved unit(s): ${res.allocatedCodes.join(', ')}. Staff member notified via Email & SMS.`
      );
      setApproveTarget(null);
      await loadDashboard();
    } catch (err) {
      setDashError(err instanceof Error ? err.message : 'Unable to accept booking request.');
      setApproveTarget(null);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleQuickReject() {
    if (!rejectTarget) return;
    if (!rejectionReason.trim()) {
      setDashError('Please provide a reason for rejecting this booking request.');
      return;
    }
    setActionBusy(true);
    setDashError('');
    setDashSuccess('');
    try {
      await apiFetch(`/api/admin/requisitions/${rejectTarget.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ rejection_reason: rejectionReason }),
      });
      setDashSuccess(`Rejected booking request ${String(rejectTarget.requisition_number)}. Staff member notified.`);
      setRejectTarget(null);
      setRejectionReason('');
      await loadDashboard();
    } catch (err) {
      setDashError(err instanceof Error ? err.message : 'Unable to reject booking request.');
    } finally {
      setActionBusy(false);
    }
  }

  const availabilityConfig = useMemo(() => {
    const dist = data?.charts.statusDistribution || [];
    const colorMap: Record<string, string> = {
      AVAILABLE: '#15803d',
      RESERVED: '#d97706',
      BORROWED: '#2563eb',
      UNDER_MAINTENANCE: '#64748b',
      DAMAGED: '#b91c1c',
      RETIRED: '#94a3b8',
      LOST: '#7f1d1d',
    };
    return {
      type: 'doughnut' as const,
      data: {
        labels: dist.length ? dist.map((d) => d.status.replace(/_/g, ' ')) : ['No Units Yet'],
        datasets: [
          {
            data: dist.length ? dist.map((d) => d.count) : [1],
            backgroundColor: dist.length ? dist.map((d) => colorMap[d.status] || '#475569') : ['#e2e8f0'],
            borderWidth: 1,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' as const, labels: { boxWidth: 12, font: { size: 11 } } } },
      },
    };
  }, [data]);

  const trendsConfig = useMemo(() => {
    const trends = data?.charts.borrowingTrends || [];
    return {
      type: 'line' as const,
      data: {
        labels: trends.length ? trends.map((t) => t.month) : ['No History'],
        datasets: [
          {
            label: 'Equipment Issuances',
            data: trends.length ? trends.map((t) => t.count) : [0],
            borderColor: '#0b1f3a',
            backgroundColor: 'rgba(11, 31, 58, 0.08)',
            fill: true,
            tension: 0.25,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
      },
    };
  }, [data]);

  const topEquipConfig = useMemo(() => {
    const rows = data?.charts.topBorrowedEquipment || [];
    return {
      type: 'bar' as const,
      data: {
        labels: rows.length ? rows.map((r) => r.name) : ['No Issuances'],
        datasets: [
          {
            label: 'Times Borrowed',
            data: rows.length ? rows.map((r) => r.borrow_count) : [0],
            backgroundColor: '#0b1f3a',
            borderRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { precision: 0 } } },
      },
    };
  }, [data]);

  const deptConfig = useMemo(() => {
    const rows = data?.charts.departmentStats || [];
    return {
      type: 'bar' as const,
      data: {
        labels: rows.length ? rows.map((r) => r.code) : ['No Data'],
        datasets: [
          {
            label: 'Department Issuances',
            data: rows.length ? rows.map((r) => r.borrow_count) : [0],
            backgroundColor: '#1e40af',
            borderRadius: 4,
          },
        ],
      },
      options: {
        indexAxis: 'y' as const,
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { x: { beginAtZero: true, ticks: { precision: 0 } } },
      },
    };
  }, [data]);

  const overdueChartConfig = useMemo(() => {
    const onTime = data?.charts.outstandingVsOverdue.onTimeBorrowed || 0;
    const overdue = data?.charts.outstandingVsOverdue.overdue || 0;
    const hasData = onTime + overdue > 0;
    return {
      type: 'pie' as const,
      data: {
        labels: hasData ? ['On-Schedule Borrowed', 'Overdue'] : ['None Borrowed'],
        datasets: [
          {
            data: hasData ? [onTime, overdue] : [1],
            backgroundColor: hasData ? ['#2563eb', '#dc2626'] : ['#e2e8f0'],
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' as const, labels: { boxWidth: 12, font: { size: 11 } } } },
      },
    };
  }, [data]);

  if (dashError && !data) {
    return (
      <div className="bg-white border border-red-200 rounded-lg p-6 space-y-3">
        <div className="text-sm font-semibold text-red-800">{dashError}</div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
        >
          Retry
        </button>
      </div>
    );
  }

  if (loading || !data) {
    return <div className="p-8 text-sm text-slate-500">Loading IT Administrator dashboard...</div>;
  }

  const tatExceededCount = data.summary.tatExceededCount || 0;
  const categoryStock = data.categoryStock || [];
  const pendingBookings = data.pendingBookingRequests || [];

  const cards = [
    { label: 'Total Equipment Units', value: data.summary.totalUnits, tone: 'text-slate-900', action: () => onNavigate('inventory') },
    { label: 'Available Equipment', value: data.summary.availableUnits, tone: 'text-emerald-700', action: () => onNavigate('inventory') },
    { label: 'Reserved Equipment', value: data.summary.reservedUnits, tone: 'text-amber-700', action: () => onNavigate('reservations') },
    { label: 'Out (Borrowed)', value: data.summary.borrowedUnits, tone: 'text-blue-700', action: () => onNavigate('borrowed') },
    { label: 'Overdue Equipment', value: data.summary.overdueCount, tone: data.summary.overdueCount > 0 ? 'text-red-700' : 'text-slate-900', action: () => onNavigate('overdue') },
    { label: 'Under Maintenance', value: data.summary.maintenanceUnits, tone: 'text-amber-700', action: () => onNavigate('inventory') },
    { label: 'Pending Booking Requests', value: data.summary.pendingRequisitions, tone: data.summary.pendingRequisitions > 0 ? 'text-amber-700' : 'text-slate-900', action: () => onNavigate('requisitions') },
    { label: 'TAT Exceeded (>24hrs)', value: tatExceededCount, tone: tatExceededCount > 0 ? 'text-red-700' : 'text-slate-900', action: () => onNavigate('requisitions') },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">IT Operations Dashboard</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Live equipment stock by category, pending booking requests, TAT (&gt;24hrs) monitoring, and custody analytics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => onNavigate('requisitions')}
            className="flex-1 sm:flex-none justify-center px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md transition-colors whitespace-nowrap"
          >
            Booking Requests ({data.summary.pendingRequisitions})
          </button>
          <button
            type="button"
            onClick={() => onNavigate('returns')}
            className="flex-1 sm:flex-none justify-center px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
          >
            Record Return
          </button>
        </div>
      </div>

      {dashError && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 whitespace-pre-line">{dashError}</div>}
      {dashSuccess && (
        <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{dashSuccess}</span>
        </div>
      )}

      {/* Color-Coded Alerts Panel (Red: Waited Too Long, Blue: Out, Green: Returned) */}
      <EquipmentAlertsPanel
        alerts={data.alerts}
        approvalAlertHours={data.approvalAlertHours}
        isAdmin
        onOpenDelayedApprovals={() => onNavigate('requisitions')}
        onOpenOut={() => onNavigate('borrowed')}
        onOpenReturned={() => onNavigate('returns')}
      />

      {/* 8 Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {cards.map((card) => (
          <button
            key={card.label}
            type="button"
            onClick={card.action}
            className="text-left bg-white border border-slate-200 hover:border-slate-300 rounded-lg p-3.5 sm:p-4 transition-colors"
          >
            <div className="text-xs font-medium text-slate-500 leading-snug">{card.label}</div>
            <div className={`mt-2 text-2xl font-bold font-mono tabular-nums ${card.tone}`}>{card.value}</div>
          </button>
        ))}
      </div>

      {/* Item Categories in Stock (Qty) */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Item Categories in Stock (Qty)</h3>
            <p className="text-xs text-slate-500">Live available quantity across every IT equipment category.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="text-xs font-semibold text-[#0B1F3A] hover:underline"
          >
            Manage Stock &amp; Units
          </button>
        </div>
        {categoryStock.length === 0 ? (
          <div className="py-4 text-xs text-slate-500">No active categories registered.</div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            {categoryStock.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => onNavigate('inventory')}
                className="text-left rounded-lg border border-slate-200 hover:border-[#2563EB] bg-slate-50/70 hover:bg-white p-3 transition-colors"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {cat.code_prefix}
                  </span>
                  <span
                    className={`text-[11px] font-mono font-semibold ${
                      Number(cat.available_units || 0) > 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {Number(cat.available_units || 0)} avail
                  </span>
                </div>
                <div className="mt-1.5 text-sm font-semibold text-slate-900 truncate">{cat.name}</div>
                <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                  {Number(cat.total_units || 0)} total · {Number(cat.borrowed_units || 0)} out
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Pending Booking Requests Quick Action Queue */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Pending Booking Requests ({pendingBookings.length})</h3>
            <p className="text-xs text-slate-500">Accept or reject incoming equipment bookings right from the dashboard.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('requisitions')}
            className="text-xs font-semibold text-[#0B1F3A] hover:underline"
          >
            Open Full Workflow
          </button>
        </div>
        {pendingBookings.length === 0 ? (
          <div className="p-6 text-center text-sm text-slate-500">No pending booking requests right now.</div>
        ) : (
          <div className="divide-y divide-slate-200">
            {pendingBookings.map((reqItem) => {
              const isScheduled = String(reqItem.booking_mode || '') === 'SCHEDULED';
              const isDelayed = Boolean(reqItem.approval_delayed);
              const waitingHours = Number(reqItem.waiting_hours || 0);
              return (
                <div
                  key={String(reqItem.id)}
                  className={`p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                    isDelayed ? 'bg-red-50/50 hover:bg-red-50/80' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">{String(reqItem.requisition_number)}</span>
                      <span className="text-xs font-semibold text-slate-800">{String(reqItem.staff_name)}</span>
                      <span className="text-xs text-slate-500">· {String(reqItem.department_name)}</span>
                      {isDelayed && (
                        <StatusTag
                          status="APPROVAL_DELAYED"
                          customLabel={`Waited ${formatWaitDuration(waitingHours)}`}
                        />
                      )}
                      {isScheduled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[11px] font-medium">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span>Scheduled: {formatDateTime(String(reqItem.scheduled_at || reqItem.required_date))}</span>
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-medium text-slate-900">{String(reqItem.items_summary || '—')}</div>
                    <div className="text-xs text-slate-600">{String(reqItem.purpose)}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setApproveTarget(reqItem)}
                      className="flex-1 lg:flex-none px-3.5 py-2 min-h-[40px] lg:min-h-0 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(reqItem);
                        setRejectionReason('');
                      }}
                      className="flex-1 lg:flex-none px-3.5 py-2 min-h-[40px] lg:min-h-0 text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-md transition-colors"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Overdue Alert Table (prominent if overdue exists) */}
      {data.overdueItems.length > 0 && (
        <div className="bg-white border border-red-300 rounded-lg overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 bg-red-50 border-b border-red-200 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-red-900">Overdue Equipment Requiring Immediate Return</h3>
            <button
              type="button"
              onClick={() => onNavigate('overdue')}
              className="text-xs font-semibold text-red-800 hover:underline min-h-[36px] sm:min-h-0 flex items-center"
            >
              Open Overdue Tracker
            </button>
          </div>

          <div className="md:hidden divide-y divide-red-100">
            {data.overdueItems.map((item) => (
              <div key={String(item.id)} className="p-4 space-y-2 bg-red-50/20">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-xs font-semibold text-slate-900">{String(item.asset_code)}</div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5">{String(item.equipment_name)}</div>
                  </div>
                  <span className="font-mono text-xs font-bold text-red-700 tabular-nums shrink-0">
                    {String(item.days_overdue)}d overdue
                  </span>
                </div>
                <div className="text-xs text-slate-700">
                  {String(item.borrower_name)} · {String(item.department_name)}
                </div>
                <div className="text-xs text-slate-500 font-mono tabular-nums">
                  Due: {formatDateOnly(String(item.expected_return_date))}
                </div>
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Asset Code</th>
                  <th className="py-2.5 px-4 font-medium">Equipment</th>
                  <th className="py-2.5 px-4 font-medium">Borrower</th>
                  <th className="py-2.5 px-4 font-medium">Department</th>
                  <th className="py-2.5 px-4 font-medium">Expected Return</th>
                  <th className="py-2.5 px-4 font-medium text-right">Days Overdue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {data.overdueItems.map((item) => (
                  <tr key={String(item.id)} className="hover:bg-red-50/40">
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">{String(item.asset_code)}</td>
                    <td className="py-2.5 px-4 text-slate-900">{String(item.equipment_name)}</td>
                    <td className="py-2.5 px-4 text-slate-700">{String(item.borrower_name)}</td>
                    <td className="py-2.5 px-4 text-slate-600">{String(item.department_name)}</td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-700">
                      {formatDateOnly(String(item.expected_return_date))}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono font-bold text-red-700 tabular-nums">
                      {String(item.days_overdue)}d
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5 Chart.js Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Equipment Availability Distribution</h3>
          <ChartCanvas config={availabilityConfig} heightClass="h-56" />
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 lg:col-span-2">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Equipment Borrowing Trends (Monthly)</h3>
          <ChartCanvas config={trendsConfig} heightClass="h-56" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-5">
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Most Frequently Borrowed Equipment</h3>
          <ChartCanvas config={topEquipConfig} heightClass="h-56" />
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Department Borrowing Statistics</h3>
          <ChartCanvas config={deptConfig} heightClass="h-56" />
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Outstanding vs. Overdue</h3>
          <ChartCanvas config={overdueChartConfig} heightClass="h-56" />
        </div>
      </div>

      {/* Recent Requisitions */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Recent Equipment Requisitions</h3>
          <button
            type="button"
            onClick={() => onNavigate('requisitions')}
            className="text-xs font-medium text-[#0B1F3A] hover:underline min-h-[36px] sm:min-h-0 flex items-center"
          >
            Manage All
          </button>
        </div>
        {data.recentRequisitions.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No requisitions submitted yet.</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {data.recentRequisitions.map((r) => {
                const isDelayed = Boolean(r.approval_delayed);
                const waitingHours = Number(r.waiting_hours || 0);
                return (
                  <div key={String(r.id)} className={`p-4 space-y-2 ${isDelayed ? 'bg-red-50/40' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-semibold text-slate-900">{String(r.requisition_number)}</div>
                        <div className="text-sm font-medium text-slate-900 mt-0.5">{String(r.staff_name)}</div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <StatusTag status={String(r.status)} />
                        {isDelayed && (
                          <StatusTag status="APPROVAL_DELAYED" customLabel={`Waited ${formatWaitDuration(waitingHours)}`} />
                        )}
                      </div>
                    </div>
                    <div className="text-xs text-slate-600">{String(r.department_name)}</div>
                    <div className="text-xs text-slate-700">{String(r.items_summary || '—')}</div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">
                      Required: {formatDateOnly(String(r.required_date))}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Req #</th>
                    <th className="py-2.5 px-4 font-medium">Staff Member</th>
                    <th className="py-2.5 px-4 font-medium">Department</th>
                    <th className="py-2.5 px-4 font-medium">Items</th>
                    <th className="py-2.5 px-4 font-medium">Required</th>
                    <th className="py-2.5 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.recentRequisitions.map((r) => {
                    const isDelayed = Boolean(r.approval_delayed);
                    const waitingHours = Number(r.waiting_hours || 0);
                    return (
                      <tr key={String(r.id)} className={isDelayed ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-slate-50'}>
                        <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">{String(r.requisition_number)}</td>
                        <td className="py-2.5 px-4 text-slate-900">{String(r.staff_name)}</td>
                        <td className="py-2.5 px-4 text-slate-600">{String(r.department_name)}</td>
                        <td className="py-2.5 px-4 text-slate-700">{String(r.items_summary || '—')}</td>
                        <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600">
                          {formatDateOnly(String(r.required_date))}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <StatusTag status={String(r.status)} />
                            {isDelayed && (
                              <StatusTag status="APPROVAL_DELAYED" customLabel={`Waited ${formatWaitDuration(waitingHours)}`} />
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Recent Issuances & Returns */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Recent Equipment Issuances &amp; Returns</h3>
          <button
            type="button"
            onClick={() => onNavigate('borrowed')}
            className="text-xs font-medium text-[#0B1F3A] hover:underline min-h-[36px] sm:min-h-0 flex items-center"
          >
            View All Custody Records
          </button>
        </div>
        {(data.recentIssuances || []).length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No equipment issuances recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Issuance #</th>
                  <th className="py-2.5 px-4 font-medium">Asset</th>
                  <th className="py-2.5 px-4 font-medium">Borrower</th>
                  <th className="py-2.5 px-4 font-medium">Issued</th>
                  <th className="py-2.5 px-4 font-medium">Returned</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(data.recentIssuances || []).map((iss) => (
                  <tr key={String(iss.id)} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-mono text-xs font-semibold text-slate-900">{String(iss.issuance_number)}</td>
                    <td className="py-2.5 px-4 text-slate-900">
                      {String(iss.equipment_name)}{' '}
                      <span className="font-mono text-xs text-slate-500">({String(iss.asset_code)})</span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{String(iss.borrower_name)}</td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {formatDateTime(String(iss.issued_at))}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs tabular-nums text-slate-600">
                      {iss.returned_at ? formatDateTime(String(iss.returned_at)) : '—'}
                    </td>
                    <td className="py-2.5 px-4">
                      <StatusTag status={String(iss.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(approveTarget)}
        title={`Accept Booking Request ${String(approveTarget?.requisition_number || '')}`}
        message={`This will reserve available physical unit(s) for ${String(approveTarget?.staff_name || '')}, send an Email & SMS confirmation, and enable Equipment Issuance.`}
        confirmLabel="Accept & Reserve"
        busy={actionBusy}
        onConfirm={() => void handleQuickApprove()}
        onCancel={() => setApproveTarget(null)}
      />

      <ConfirmModal
        open={Boolean(rejectTarget)}
        title={`Reject Booking Request ${String(rejectTarget?.requisition_number || '')}`}
        message="Provide a clear reason for rejecting this booking request. The staff member will be notified via Email & SMS."
        confirmLabel="Reject Request"
        tone="danger"
        busy={actionBusy}
        onConfirm={() => void handleQuickReject()}
        onCancel={() => setRejectTarget(null)}
      >
        <textarea
          rows={3}
          required
          value={rejectionReason}
          onChange={(e) => setRejectionReason(e.target.value)}
          placeholder="Mandatory rejection reason..."
          className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md"
        />
      </ConfirmModal>
    </div>
  );
}

// ======================== 2. STAFF MANAGEMENT ========================

export function AdminStaffView() {
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [form, setForm] = useState({
    staff_number: '',
    full_name: '',
    department_id: '',
    job_title: '',
    email: '',
    telephone: '',
    username: '',
    temporary_password: '',
    role: 'STAFF',
    is_active: true,
  });

  const [resetTarget, setResetTarget] = useState<Record<string, unknown> | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [biometricsTarget, setBiometricsTarget] = useState<{
    user: Record<string, unknown>;
    creds: WebAuthnCredentialItem[];
  } | null>(null);

  async function loadAll() {
    setLoading(true);
    setError('');
    try {
      const [uRes, dRes] = await Promise.all([
        apiFetch<{ users: Array<Record<string, unknown>> }>('/api/admin/staff'),
        apiFetch<{ departments: Department[] }>('/api/admin/departments'),
      ]);
      setUsers(uRes.users);
      setDepartments(dRes.departments);
      if (!form.department_id && dRes.departments.length > 0) {
        setForm((prev) => ({ ...prev, department_id: String(dRes.departments[0].id) }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load staff directory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function openCreate() {
    setEditingUserId(null);
    setError('');
    setForm({
      staff_number: '',
      full_name: '',
      department_id: departments[0] ? String(departments[0].id) : '',
      job_title: '',
      email: '',
      telephone: '',
      username: '',
      temporary_password: '',
      role: 'STAFF',
      is_active: true,
    });
    setShowForm(true);
  }

  function openEdit(u: Record<string, unknown>) {
    setEditingUserId(Number(u.id));
    setError('');
    setForm({
      staff_number: String(u.staff_number),
      full_name: String(u.full_name),
      department_id: String(u.department_id),
      job_title: String(u.job_title),
      email: String(u.email),
      telephone: String(u.telephone),
      username: String(u.username),
      temporary_password: '',
      role: String(u.role),
      is_active: Number(u.is_active) === 1,
    });
    setShowForm(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      if (editingUserId) {
        await apiFetch(`/api/admin/staff/${editingUserId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        setSuccess(`Updated account for ${form.full_name}.`);
      } else {
        await apiFetch('/api/admin/staff', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        setSuccess(`Created account for ${form.full_name}. User must change password on first login.`);
      }
      setShowForm(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save staff account.');
    }
  }

  async function handleResetPassword() {
    if (!resetTarget) return;
    setError('');
    try {
      try {
        await apiFetch(`/api/admin/staff/${resetTarget.id}/reset-password`, {
          method: 'POST',
          body: JSON.stringify({ temporary_password: resetPasswordVal }),
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 428) {
          const stepUpToken = await performBiometricStepUp();
          await apiFetch(`/api/admin/staff/${resetTarget.id}/reset-password`, {
            method: 'POST',
            body: JSON.stringify({ temporary_password: resetPasswordVal }),
            stepUpToken,
          });
        } else {
          throw err;
        }
      }
      setSuccess(`Password reset for ${String(resetTarget.full_name)}.`);
      setResetTarget(null);
      setResetPasswordVal('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    }
  }

  async function openBiometrics(u: Record<string, unknown>) {
    setError('');
    try {
      const res = await apiFetch<{ credentials: WebAuthnCredentialItem[] }>(`/api/admin/staff/${u.id}/biometrics`);
      setBiometricsTarget({ user: u, creds: res.credentials });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load biometric passkeys for this user.');
    }
  }

  async function revokeBiometric(credId: number) {
    setError('');
    try {
      await apiFetch(`/api/auth/webauthn/credentials/${credId}`, { method: 'DELETE' });
      if (biometricsTarget) {
        await openBiometrics(biometricsTarget.user);
      }
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke biometric passkey.');
    }
  }

  const filtered = users.filter((u) => {
    const hay = `${u.staff_number} ${u.full_name} ${u.username} ${u.email} ${u.department_name}`.toLowerCase();
    return hay.includes(search.toLowerCase());
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Staff Account Management</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Provision hospital staff credentials, manage activation status, reset passwords, and audit biometric passkeys.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md transition-colors whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>Create Staff Account</span>
        </button>
      </div>

      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {success && (
        <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{success}</span>
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-base font-semibold text-slate-900">
              {editingUserId ? 'Edit Staff Account' : 'Create New Hospital Staff Account'}
            </h3>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900 min-h-[36px] px-2"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Staff Number</label>
              <input
                type="text"
                required
                spellCheck={false}
                placeholder="e.g., LUB-STF-014"
                value={form.staff_number}
                onChange={(e) => setForm({ ...form, staff_number: e.target.value })}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                spellCheck={false}
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
              <select
                required
                value={form.department_id}
                onChange={(e) => setForm({ ...form, department_id: e.target.value })}
                className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Job Title</label>
              <input
                type="text"
                required
                spellCheck={false}
                value={form.job_title}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                required
                spellCheck={false}
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Telephone</label>
              <input
                type="tel"
                required
                spellCheck={false}
                value={form.telephone}
                onChange={(e) => setForm({ ...form, telephone: e.target.value })}
                className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
            {!editingUserId && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Username</label>
                  <input
                    type="text"
                    required
                    spellCheck={false}
                    value={form.username}
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Temporary Password</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={form.temporary_password}
                    onChange={(e) => setForm({ ...form, temporary_password: e.target.value })}
                    className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                  />
                </div>
              </>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">System Role</label>
              <select
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
              >
                <option value="STAFF">Hospital Staff</option>
                <option value="ADMIN">IT Administrator</option>
              </select>
            </div>
          </div>

          {editingUserId && (
            <label className="inline-flex items-center gap-2 text-sm text-slate-700 min-h-[44px] sm:min-h-0">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                className="rounded border-slate-300 w-4 h-4"
              />
              <span>Account Active (uncheck to deactivate access immediately)</span>
            </label>
          )}

          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 sm:gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
            >
              {editingUserId ? 'Save Changes' : 'Create Account'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="relative w-full sm:max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            spellCheck={false}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter staff by name, staff #, username, or department..."
            className="w-full pl-9 pr-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading staff directory...</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {filtered.map((u) => (
                <div key={String(u.id)} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-semibold text-slate-900">{String(u.staff_number)}</div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{String(u.full_name)}</div>
                      <div className="text-xs text-slate-500 truncate">
                        {String(u.job_title)} · {String(u.department_name)}
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      {Number(u.is_active) === 1 ? (
                        <StatusTag status="AVAILABLE" customLabel="Active" />
                      ) : (
                        <StatusTag status="DAMAGED" customLabel="Disabled" />
                      )}
                      {u.is_verified === 0 && <StatusTag status="PENDING" customLabel="Pending OTP" />}
                    </div>
                  </div>
                  <div className="text-xs text-slate-600 space-y-0.5">
                    <div className="truncate">{String(u.email)}</div>
                    <div className="font-mono">
                      @{String(u.username)} · {String(u.role)}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void openBiometrics(u)}
                      className="inline-flex items-center justify-center gap-1 px-2 py-2 min-h-[42px] text-xs font-mono font-medium text-[#0B1F3A] border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      <Fingerprint className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{String(u.biometric_count || 0)} keys</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(u)}
                      className="inline-flex items-center justify-center gap-1 px-2 py-2 min-h-[42px] text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      <Edit3 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setResetTarget(u);
                        setResetPasswordVal('');
                      }}
                      className="inline-flex items-center justify-center gap-1 px-2 py-2 min-h-[42px] text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>Reset PW</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Staff #</th>
                    <th className="py-3 px-4 font-medium">Name &amp; Title</th>
                    <th className="py-3 px-4 font-medium">Department</th>
                    <th className="py-3 px-4 font-medium">Username</th>
                    <th className="py-3 px-4 font-medium">Role</th>
                    <th className="py-3 px-4 font-medium">Biometrics</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filtered.map((u) => (
                    <tr key={String(u.id)} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">{String(u.staff_number)}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{String(u.full_name)}</div>
                        <div className="text-xs text-slate-500">{String(u.job_title)} · {String(u.email)}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">{String(u.department_name)}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700">{String(u.username)}</td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-800">{String(u.role)}</td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => void openBiometrics(u)}
                          className="inline-flex items-center gap-1 text-xs font-mono text-[#0B1F3A] hover:underline"
                        >
                          <Fingerprint className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{String(u.biometric_count || 0)} keys</span>
                        </button>
                      </td>
                      <td className="py-3 px-4 space-x-1 whitespace-nowrap">
                        {Number(u.is_active) === 1 ? (
                          <StatusTag status="AVAILABLE" customLabel="Active" />
                        ) : (
                          <StatusTag status="DAMAGED" customLabel="Disabled" />
                        )}
                        {u.is_verified === 0 && <StatusTag status="PENDING" customLabel="Pending OTP" />}
                      </td>
                      <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(u)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(u);
                            setResetPasswordVal('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                        >
                          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Reset PW</span>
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
        open={Boolean(resetTarget)}
        title={`Reset Password for ${String(resetTarget?.full_name || '')}`}
        message="Set a new temporary password. The user will be required to change it on their next login, and active sessions will be revoked."
        confirmLabel="Reset Password"
        onConfirm={() => void handleResetPassword()}
        onCancel={() => setResetTarget(null)}
      >
        <input
          type="password"
          value={resetPasswordVal}
          onChange={(e) => setResetPasswordVal(e.target.value)}
          placeholder="New temporary password (at least 6 characters)"
          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
        />
      </ConfirmModal>

      {biometricsTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-t-2xl sm:rounded-lg bg-white border border-slate-200 shadow-lg p-5 sm:p-6 max-h-[90vh] overflow-y-auto pb-safe">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 gap-3">
              <h3 className="text-base font-semibold text-slate-900">
                Biometric Passkeys: {String(biometricsTarget.user.full_name)}
              </h3>
              <button
                type="button"
                onClick={() => setBiometricsTarget(null)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 min-h-[36px] px-2.5 border border-slate-200 rounded-md"
              >
                Close
              </button>
            </div>
            <div className="mt-4">
              {biometricsTarget.creds.length === 0 ? (
                <p className="text-sm text-slate-500 py-4">No biometric passkeys enrolled for this user.</p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {biometricsTarget.creds.map((c) => (
                    <div key={c.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium text-slate-900">{c.label}</div>
                        <div className="text-xs text-slate-500 tabular-nums">
                          Enrolled {formatDateTime(c.created_at)} · Last used {formatDateTime(c.last_used_at)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void revokeBiometric(c.id)}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-1 px-3 py-2 sm:py-1 min-h-[42px] sm:min-h-0 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Revoke</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ======================== 3. DEPARTMENTS ========================

export function AdminDepartmentsView() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [hod, setHod] = useState('');
  const [location, setLocation] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadDepts() {
    setError('');
    try {
      const res = await apiFetch<{ departments: Department[] }>('/api/admin/departments');
      setDepartments(res.departments);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load departments.');
    }
  }

  useEffect(() => {
    void loadDepts();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      if (editingId) {
        await apiFetch(`/api/admin/departments/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify({ name, code, head_of_department: hod, location, is_active: 1 }),
        });
        setSuccess('Department updated.');
      } else {
        await apiFetch('/api/admin/departments', {
          method: 'POST',
          body: JSON.stringify({ name, code, head_of_department: hod, location }),
        });
        setSuccess('Department registered.');
      }
      setEditingId(null);
      setName('');
      setCode('');
      setHod('');
      setLocation('');
      await loadDepts();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save department.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Hospital Departments</h2>
        <p className="text-sm text-slate-600 mt-0.5">Register and manage Lubaga Hospital clinical and administrative departments.</p>
      </div>

      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadDepts()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {success && <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{success}</div>}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Department Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Intensive Care Unit (ICU)"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Code</label>
          <input
            type="text"
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="e.g., ICU"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono uppercase min-h-[44px] sm:min-h-0"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
          <input
            type="text"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
            placeholder="Wing / Floor"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md whitespace-nowrap"
          >
            {editingId ? 'Update' : 'Add Dept'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setName('');
                setCode('');
                setHod('');
                setLocation('');
              }}
              className="px-3 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md text-slate-700"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="md:hidden divide-y divide-slate-200">
          {departments.map((d) => (
            <div key={d.id} className="p-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-xs font-semibold text-slate-900">{d.code}</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5 flex items-center gap-1.5">
                  <Building2 className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">{d.name}</span>
                </div>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {d.location || 'No location'} · {d.staff_count || 0} staff
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingId(d.id);
                  setName(d.name);
                  setCode(d.code);
                  setHod(d.head_of_department);
                  setLocation(d.location);
                }}
                className="px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-100 shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 font-medium">Code</th>
                <th className="py-3 px-4 font-medium">Department Name</th>
                <th className="py-3 px-4 font-medium">Location</th>
                <th className="py-3 px-4 font-medium text-right">Registered Staff</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {departments.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">{d.code}</td>
                  <td className="py-3 px-4 font-medium text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    <span>{d.name}</span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">{d.location || '—'}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{d.staff_count || 0}</td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(d.id);
                        setName(d.name);
                        setCode(d.code);
                        setHod(d.head_of_department);
                        setLocation(d.location);
                      }}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ======================== 4. EQUIPMENT CATEGORIES ========================

export function AdminCategoriesView() {
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState('');
  const [description, setDescription] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EquipmentCategory | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadCats() {
    setError('');
    try {
      const res = await apiFetch<{ categories: EquipmentCategory[] }>('/api/admin/categories');
      setCategories(res.categories);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load categories.');
    }
  }

  useEffect(() => {
    void loadCats();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      if (editingId) {
        await apiFetch(`/api/admin/categories/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify({ name, code_prefix: prefix, description }),
        });
        setSuccess(`Updated category "${name.trim()}".`);
      } else {
        await apiFetch('/api/admin/categories', {
          method: 'POST',
          body: JSON.stringify({ name, code_prefix: prefix, description }),
        });
        setSuccess(`Added category "${name.trim()}".`);
      }
      setEditingId(null);
      setName('');
      setPrefix('');
      setDescription('');
      await loadCats();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save category.');
    }
  }

  async function handleDeleteCategory() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/categories/${deleteTarget.id}`, { method: 'DELETE' });
      setSuccess(`Removed category "${deleteTarget.name}".`);
      setDeleteTarget(null);
      await loadCats();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove category.');
      setDeleteTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Equipment Categories</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Dynamically add, update, or remove equipment categories and unique asset code prefixes (e.g., LAP-001, PROJ-001).
        </p>
      </div>

      {success && <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{success}</div>}
      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadCats()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end">
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Category Name</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Barcode Scanners"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Asset Prefix</label>
          <input
            type="text"
            required
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="e.g., SCAN"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono uppercase min-h-[44px] sm:min-h-0"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief description"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
        <div className="flex gap-2">
          <button
            type="submit"
            className="flex-1 px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md whitespace-nowrap"
          >
            {editingId ? 'Update' : 'Add Category'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setName('');
                setPrefix('');
                setDescription('');
              }}
              className="px-3 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md text-slate-700"
            >
              Cancel
            </button>
          )}
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="md:hidden divide-y divide-slate-200">
          {categories.map((c) => (
            <div key={c.id} className="p-4 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-xs font-semibold text-slate-900">{c.code_prefix}</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <span className="truncate">{c.name}</span>
                </div>
                {c.description && <div className="text-xs text-slate-500 mt-0.5">{c.description}</div>}
                <div className="text-xs text-slate-600 font-mono tabular-nums mt-1">
                  {c.model_count || 0} models · {c.unit_count || 0} units
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(c.id);
                    setName(c.name);
                    setPrefix(c.code_prefix);
                    setDescription(c.description);
                  }}
                  className="px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-100"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(c)}
                  className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-3 px-4 font-medium">Prefix</th>
                <th className="py-3 px-4 font-medium">Category Name</th>
                <th className="py-3 px-4 font-medium">Description</th>
                <th className="py-3 px-4 font-medium text-right">Models</th>
                <th className="py-3 px-4 font-medium text-right">Physical Units</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {categories.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900">{c.code_prefix}</td>
                  <td className="py-3 px-4 font-medium text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-slate-400" aria-hidden="true" />
                    <span>{c.name}</span>
                  </td>
                  <td className="py-3 px-4 text-slate-600">{c.description || '—'}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{c.model_count || 0}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{c.unit_count || 0}</td>
                  <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(c.id);
                        setName(c.name);
                        setPrefix(c.code_prefix);
                        setDescription(c.description);
                      }}
                      className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Remove Equipment Category"
        message={
          deleteTarget
            ? `Are you sure you want to remove "${deleteTarget.name}" (${deleteTarget.code_prefix})? Categories containing equipment items must have their items removed first.`
            : ''
        }
        confirmLabel="Remove Category"
        tone="danger"
        busy={deleteBusy}
        onConfirm={() => void handleDeleteCategory()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

// ======================== 5. EQUIPMENT INVENTORY ========================

export function AdminInventoryView() {
  const [models, setModels] = useState<EquipmentModel[]>([]);
  const [units, setUnits] = useState<EquipmentUnit[]>([]);
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [tab, setTab] = useState<'units' | 'models'>('units');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Add model modal/form
  const [showModelForm, setShowModelForm] = useState(false);
  const [modelForm, setModelForm] = useState({ category_id: '', name: '', brand: '', model: '', description: '' });
  const [editingModel, setEditingModel] = useState<EquipmentModel | null>(null);

  // Add unit form
  const [showUnitForm, setShowUnitForm] = useState(false);
  const [unitForm, setUnitForm] = useState({
    equipment_id: '',
    quantity: '1',
    asset_code: '',
    serial_number: '',
    acquisition_date: new Date().toISOString().slice(0, 10),
    physical_condition: 'GOOD',
    current_location: 'IT Equipment Store',
    notes: '',
  });

  // Edit / remove unit modals
  const [editingUnit, setEditingUnit] = useState<EquipmentUnit | null>(null);
  const [deleteUnitTarget, setDeleteUnitTarget] = useState<EquipmentUnit | null>(null);
  const [deleteModelTarget, setDeleteModelTarget] = useState<EquipmentModel | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  async function loadAll() {
    setError('');
    try {
      const [eqRes, catRes] = await Promise.all([
        apiFetch<{ models: EquipmentModel[]; units: EquipmentUnit[] }>('/api/admin/equipment'),
        apiFetch<{ categories: EquipmentCategory[] }>('/api/admin/categories'),
      ]);
      setModels(eqRes.models);
      setUnits(eqRes.units);
      setCategories(catRes.categories);
      if (!modelForm.category_id && catRes.categories[0]) {
        setModelForm((prev) => ({ ...prev, category_id: String(catRes.categories[0].id) }));
      }
      if (!unitForm.equipment_id && eqRes.models[0]) {
        setUnitForm((prev) => ({ ...prev, equipment_id: String(eqRes.models[0].id) }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load equipment inventory.');
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function suggestNextCode(equipmentId: string) {
    if (!equipmentId) return;
    try {
      const res = await apiFetch<{ nextCode: string }>(`/api/admin/units/next-code?equipmentId=${equipmentId}`);
      setUnitForm((prev) => ({ ...prev, asset_code: res.nextCode }));
    } catch {
      // ignore
    }
  }

  async function handleAddModel(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const created = await apiFetch<{ id: number }>('/api/admin/equipment', {
        method: 'POST',
        body: JSON.stringify(modelForm),
      });
      setSuccess(`Registered equipment catalog item "${modelForm.name}".`);
      setShowModelForm(false);
      setModelForm({ category_id: categories[0] ? String(categories[0].id) : '', name: '', brand: '', model: '', description: '' });
      await loadAll();
      setUnitForm((prev) => ({ ...prev, equipment_id: String(created.id) }));
      void suggestNextCode(String(created.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register equipment model.');
    }
  }

  async function handleAddUnits(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const res = await apiFetch<{ assetCodes: string[] }>('/api/admin/units', {
        method: 'POST',
        body: JSON.stringify(unitForm),
      });
      setSuccess(`Registered physical unit(s): ${res.assetCodes.join(', ')}`);
      setShowUnitForm(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to register physical unit.');
    }
  }

  async function handleUpdateUnit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingUnit) return;
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/units/${editingUnit.id}`, {
        method: 'PUT',
        body: JSON.stringify(editingUnit),
      });
      setSuccess(`Updated unit ${editingUnit.asset_code}.`);
      setEditingUnit(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update unit.');
    }
  }

  async function handleUpdateModel(e: React.FormEvent) {
    e.preventDefault();
    if (!editingModel) return;
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/equipment/${editingModel.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          category_id: editingModel.category_id,
          name: editingModel.name,
          brand: editingModel.brand,
          model: editingModel.model,
          description: editingModel.description,
        }),
      });
      setSuccess(`Updated catalog item "${editingModel.name}".`);
      setEditingModel(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update catalog item.');
    }
  }

  async function handleToggleModelActive(m: EquipmentModel) {
    setError('');
    setSuccess('');
    try {
      const nextActive = m.is_active === 0;
      await apiFetch(`/api/admin/equipment/${m.id}/toggle-active`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: nextActive }),
      });
      setSuccess(`${nextActive ? 'Enabled' : 'Disabled'} catalog item "${m.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change catalog item status.');
    }
  }

  async function handleDeleteUnit() {
    if (!deleteUnitTarget) return;
    setDeleteBusy(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/units/${deleteUnitTarget.id}`, { method: 'DELETE' });
      setSuccess(`Removed physical unit ${deleteUnitTarget.asset_code} (${deleteUnitTarget.equipment_name}).`);
      setDeleteUnitTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove physical unit.');
      setDeleteUnitTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleDeleteModel() {
    if (!deleteModelTarget) return;
    setDeleteBusy(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/equipment/${deleteModelTarget.id}`, { method: 'DELETE' });
      setSuccess(`Removed catalog item "${deleteModelTarget.name}".`);
      setDeleteModelTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove catalog item.');
      setDeleteModelTarget(null);
    } finally {
      setDeleteBusy(false);
    }
  }

  function openAddUnitsForModel(modelId: number) {
    setShowModelForm(false);
    setShowUnitForm(true);
    setUnitForm((prev) => ({
      ...prev,
      equipment_id: String(modelId),
      quantity: '1',
      serial_number: '',
    }));
    void suggestNextCode(String(modelId));
  }

  const filteredUnits = units.filter((u) => {
    if (statusFilter && u.status !== statusFilter) return false;
    const hay = `${u.asset_code} ${u.equipment_name} ${u.category_name} ${u.serial_number} ${u.current_holder_name || ''}`.toLowerCase();
    return hay.includes(search.toLowerCase());
  });

  const filteredModels = models.filter((m) => {
    const hay = `${m.name} ${m.brand} ${m.model} ${m.category_name}`.toLowerCase();
    return hay.includes(search.toLowerCase());
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Equipment Inventory &amp; Physical Units</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Register equipment catalog types and individually tracked physical asset units (e.g., LAP-001, PROJ-001).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              setShowModelForm((v) => !v);
              setShowUnitForm(false);
            }}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>New Catalog Item</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setShowUnitForm((v) => !v);
              setShowModelForm(false);
              if (unitForm.equipment_id) void suggestNextCode(unitForm.equipment_id);
            }}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Register Physical Unit(s)</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {success && <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{success}</div>}

      {showModelForm && (
        <form onSubmit={handleAddModel} className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4">
          <h3 className="text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
            Register Equipment Catalog Model
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                required
                value={modelForm.category_id}
                onChange={(e) => setModelForm({ ...modelForm, category_id: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.code_prefix})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Equipment Name</label>
              <input
                type="text"
                required
                placeholder="e.g., Dell Latitude 5440 Laptop"
                value={modelForm.name}
                onChange={(e) => setModelForm({ ...modelForm, name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Brand</label>
              <input
                type="text"
                placeholder="e.g., Dell, Epson, Anker"
                value={modelForm.brand}
                onChange={(e) => setModelForm({ ...modelForm, brand: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
              <input
                type="text"
                placeholder="e.g., Latitude 5440"
                value={modelForm.model}
                onChange={(e) => setModelForm({ ...modelForm, model: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description / Specifications</label>
            <input
              type="text"
              value={modelForm.description}
              onChange={(e) => setModelForm({ ...modelForm, description: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
            />
          </div>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowModelForm(false)}
              className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] rounded-md"
            >
              Save Catalog Item
            </button>
          </div>
        </form>
      )}

      {showUnitForm && (
        <form onSubmit={handleAddUnits} className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4">
          <h3 className="text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
            Add Physical Equipment Unit(s) with Unique Asset Codes
          </h3>
          {models.length === 0 ? (
            <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
              Please create an Equipment Catalog Item first before registering physical units.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Equipment Catalog Item</label>
                  <select
                    required
                    value={unitForm.equipment_id}
                    onChange={(e) => {
                      setUnitForm({ ...unitForm, equipment_id: e.target.value });
                      void suggestNextCode(e.target.value);
                    }}
                    className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
                  >
                    {models
                      .filter((m) => m.is_active !== 0)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.category_name})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Quantity to Register</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={50}
                    value={unitForm.quantity}
                    onChange={(e) => setUnitForm({ ...unitForm, quantity: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono min-h-[44px] sm:min-h-0"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Asset Code {Number(unitForm.quantity) > 1 ? '(auto-generated sequentially)' : '(unique)'}
                  </label>
                  <input
                    type="text"
                    disabled={Number(unitForm.quantity) > 1}
                    value={Number(unitForm.quantity) > 1 ? 'Auto-generated sequential codes' : unitForm.asset_code}
                    onChange={(e) => setUnitForm({ ...unitForm, asset_code: e.target.value })}
                    placeholder="e.g., LAP-001"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono uppercase disabled:bg-slate-100 min-h-[44px] sm:min-h-0"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Serial Number (for single unit)</label>
                  <input
                    type="text"
                    disabled={Number(unitForm.quantity) > 1}
                    value={unitForm.serial_number}
                    onChange={(e) => setUnitForm({ ...unitForm, serial_number: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono disabled:bg-slate-100 min-h-[44px] sm:min-h-0"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Physical Condition</label>
                  <select
                    value={unitForm.physical_condition}
                    onChange={(e) => setUnitForm({ ...unitForm, physical_condition: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
                  >
                    <option value="EXCELLENT">Excellent</option>
                    <option value="GOOD">Good</option>
                    <option value="FAIR">Fair</option>
                    <option value="POOR">Poor</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Storage Location</label>
                  <input
                    type="text"
                    value={unitForm.current_location}
                    onChange={(e) => setUnitForm({ ...unitForm, current_location: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                  />
                </div>
              </div>
              <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowUnitForm(false)}
                  className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] rounded-md"
                >
                  Register Unit(s)
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {/* Filter & View Switcher */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="grid grid-cols-2 sm:flex items-center gap-1 p-1 bg-slate-100 rounded-md border border-slate-200">
          <button
            type="button"
            onClick={() => setTab('units')}
            className={`px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-semibold rounded whitespace-nowrap ${
              tab === 'units' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
            }`}
          >
            Physical Units ({units.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('models')}
            className={`px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-semibold rounded whitespace-nowrap ${
              tab === 'models' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
            }`}
          >
            Catalog Models ({models.length})
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 lg:justify-end">
          <div className="relative w-full sm:w-auto sm:min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search asset code, name, holder..."
              className="w-full pl-9 pr-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md"
            />
          </div>
          {tab === 'units' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">All Statuses</option>
              <option value="AVAILABLE">Available</option>
              <option value="RESERVED">Reserved</option>
              <option value="BORROWED">Borrowed</option>
              <option value="UNDER_MAINTENANCE">Under Maintenance</option>
              <option value="DAMAGED">Damaged</option>
              <option value="RETIRED">Retired</option>
              <option value="LOST">Lost</option>
            </select>
          )}
        </div>
      </div>

      {tab === 'units' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {filteredUnits.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No physical equipment units match your filter. Click &ldquo;Register Physical Unit(s)&rdquo; to add assets.
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-200">
                {filteredUnits.map((u) => (
                  <div key={u.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-semibold text-slate-900">{u.asset_code}</div>
                        <div className="text-sm font-semibold text-slate-900 mt-0.5">{u.equipment_name}</div>
                        <div className="text-xs text-slate-500">
                          {u.category_name}
                          {[u.brand, u.model].filter(Boolean).length > 0 ? ` · ${[u.brand, u.model].filter(Boolean).join(' ')}` : ''}
                        </div>
                      </div>
                      <StatusTag status={u.status} />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span>SN: <span className="font-mono">{u.serial_number || '—'}</span></span>
                      <StatusTag status={u.physical_condition} />
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <div className="text-xs text-slate-600 min-w-0">
                        {u.current_holder_name ? (
                          <span className="font-medium text-slate-800">
                            {u.current_holder_name} ({u.current_holder_department})
                          </span>
                        ) : (
                          <span>Location: {u.current_location}</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setEditingUnit(u)}
                          className="px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-100"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={u.status === 'BORROWED' || u.status === 'RESERVED'}
                          onClick={() => setDeleteUnitTarget(u)}
                          className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-3 px-4 font-medium">Asset Code</th>
                      <th className="py-3 px-4 font-medium">Equipment</th>
                      <th className="py-3 px-4 font-medium">Category</th>
                      <th className="py-3 px-4 font-medium">Serial #</th>
                      <th className="py-3 px-4 font-medium">Condition</th>
                      <th className="py-3 px-4 font-medium">Custody / Location</th>
                      <th className="py-3 px-4 font-medium">Status</th>
                      <th className="py-3 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredUnits.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">{u.asset_code}</td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{u.equipment_name}</div>
                          <div className="text-xs text-slate-500">{[u.brand, u.model].filter(Boolean).join(' ')}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">{u.category_name}</td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600">{u.serial_number || '—'}</td>
                        <td className="py-3 px-4">
                          <StatusTag status={u.physical_condition} />
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700">
                          {u.current_holder_name ? (
                            <div>
                              <div className="font-medium text-slate-900">{u.current_holder_name}</div>
                              <div className="text-slate-500">{u.current_holder_department}</div>
                            </div>
                          ) : (
                            u.current_location
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <StatusTag status={u.status} />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          <button
                            type="button"
                            onClick={() => setEditingUnit(u)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={u.status === 'BORROWED' || u.status === 'RESERVED'}
                            onClick={() => setDeleteUnitTarget(u)}
                            title={
                              u.status === 'BORROWED' || u.status === 'RESERVED'
                                ? 'Cannot remove a unit while reserved or out'
                                : 'Remove unit'
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Remove</span>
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
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="md:hidden divide-y divide-slate-200">
            {filteredModels.map((m) => {
              const isDisabled = m.is_active === 0;
              return (
                <div key={m.id} className={`p-4 space-y-2.5 ${isDisabled ? 'bg-slate-50 opacity-80' : ''}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900">{m.name}</div>
                      <div className="text-xs text-slate-500">
                        {m.category_name} · {[m.brand, m.model].filter(Boolean).join(' · ') || '—'}
                      </div>
                    </div>
                    <StatusTag status={isDisabled ? 'DAMAGED' : 'AVAILABLE'} customLabel={isDisabled ? 'Disabled' : 'Active'} />
                  </div>
                  <div className="grid grid-cols-5 gap-1.5 text-center bg-slate-50 rounded-md p-2 text-[11px] font-mono tabular-nums">
                    <div>
                      <div className="text-slate-400">Total</div>
                      <div className="font-bold text-slate-900">{m.total_units || 0}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Avail</div>
                      <div className="font-bold text-emerald-700">{m.available_units || 0}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Resv</div>
                      <div className="font-bold text-amber-700">{m.reserved_units || 0}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Borr</div>
                      <div className="font-bold text-slate-900">{m.borrowed_units || 0}</div>
                    </div>
                    <div>
                      <div className="text-slate-400">Issue</div>
                      <div className="font-bold text-red-700">{(m.maintenance_units || 0) + (m.damaged_units || 0)}</div>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    {!isDisabled && (
                      <button
                        type="button"
                        onClick={() => openAddUnitsForModel(m.id)}
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Add Units</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingModel(m)}
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-100"
                    >
                      <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Edit Item</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleModelActive(m)}
                      className={`inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium border rounded-md ${
                        isDisabled
                          ? 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                          : 'text-amber-700 border-amber-200 hover:bg-amber-50'
                      }`}
                    >
                      <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isDisabled ? 'Enable' : 'Disable'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteModelTarget(m)}
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-medium">Equipment Model</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Total</th>
                  <th className="py-3 px-4 font-medium text-right">Available</th>
                  <th className="py-3 px-4 font-medium text-right">Reserved</th>
                  <th className="py-3 px-4 font-medium text-right">Borrowed</th>
                  <th className="py-3 px-4 font-medium text-right">Maint / Damaged</th>
                  <th className="py-3 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredModels.map((m) => {
                  const isDisabled = m.is_active === 0;
                  return (
                    <tr key={m.id} className={`hover:bg-slate-50 ${isDisabled ? 'bg-slate-50/70 text-slate-500' : ''}`}>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{m.name}</div>
                        <div className="text-xs text-slate-500">{[m.brand, m.model].filter(Boolean).join(' · ') || '—'}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">{m.category_name}</td>
                      <td className="py-3 px-4">
                        <StatusTag status={isDisabled ? 'DAMAGED' : 'AVAILABLE'} customLabel={isDisabled ? 'Disabled' : 'Active'} />
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{m.total_units || 0}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 font-semibold">
                        {m.available_units || 0}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-700">{m.reserved_units || 0}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{m.borrowed_units || 0}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-red-700">
                        {(m.maintenance_units || 0) + (m.damaged_units || 0)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        {!isDisabled && (
                          <button
                            type="button"
                            onClick={() => openAddUnitsForModel(m.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded"
                          >
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Add Units</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditingModel(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                        >
                          <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleModelActive(m)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border rounded ${
                            isDisabled
                              ? 'text-emerald-700 border-emerald-300 hover:bg-emerald-50'
                              : 'text-amber-700 border-amber-200 hover:bg-amber-50'
                          }`}
                        >
                          <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isDisabled ? 'Enable' : 'Disable'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteModelTarget(m)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {editingUnit && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleUpdateUnit} className="w-full max-w-lg bg-white border border-slate-200 rounded-t-2xl sm:rounded-lg shadow-lg p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto pb-safe">
            <h3 className="text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
              Edit Physical Unit: {editingUnit.asset_code}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Asset Code</label>
                <input
                  type="text"
                  required
                  value={editingUnit.asset_code}
                  onChange={(e) => setEditingUnit({ ...editingUnit, asset_code: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono uppercase min-h-[44px] sm:min-h-0"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Serial Number</label>
                <input
                  type="text"
                  value={editingUnit.serial_number}
                  onChange={(e) => setEditingUnit({ ...editingUnit, serial_number: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono min-h-[44px] sm:min-h-0"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Physical Condition</label>
                <select
                  value={editingUnit.physical_condition}
                  onChange={(e) =>
                    setEditingUnit({
                      ...editingUnit,
                      physical_condition: e.target.value as EquipmentUnit['physical_condition'],
                    })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
                >
                  <option value="EXCELLENT">Excellent</option>
                  <option value="GOOD">Good</option>
                  <option value="FAIR">Fair</option>
                  <option value="POOR">Poor</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <select
                  value={editingUnit.status}
                  disabled={editingUnit.status === 'BORROWED' || editingUnit.status === 'RESERVED'}
                  onChange={(e) =>
                    setEditingUnit({ ...editingUnit, status: e.target.value as EquipmentUnit['status'] })
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white disabled:bg-slate-100 min-h-[44px] sm:min-h-0"
                >
                  <option value="AVAILABLE">Available</option>
                  <option value="UNDER_MAINTENANCE">Under Maintenance</option>
                  <option value="DAMAGED">Damaged</option>
                  <option value="RETIRED">Retired</option>
                  <option value="LOST">Lost</option>
                  {(editingUnit.status === 'BORROWED' || editingUnit.status === 'RESERVED') && (
                    <option value={editingUnit.status}>{editingUnit.status}</option>
                  )}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
                <input
                  type="text"
                  value={editingUnit.current_location}
                  onChange={(e) => setEditingUnit({ ...editingUnit, current_location: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUnit(null)}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] rounded-md"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {editingModel && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleUpdateModel} className="w-full max-w-lg bg-white border border-slate-200 rounded-t-2xl sm:rounded-lg shadow-lg p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto pb-safe">
            <h3 className="text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
              Edit Catalog Item: {editingModel.name}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                <select
                  required
                  value={editingModel.category_id}
                  onChange={(e) => setEditingModel({ ...editingModel, category_id: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.code_prefix})
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Equipment Name</label>
                <input
                  type="text"
                  required
                  spellCheck={false}
                  value={editingModel.name}
                  onChange={(e) => setEditingModel({ ...editingModel, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Brand</label>
                <input
                  type="text"
                  spellCheck={false}
                  value={editingModel.brand || ''}
                  onChange={(e) => setEditingModel({ ...editingModel, brand: e.target.value })}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Model</label>
                <input
                  type="text"
                  spellCheck={false}
                  value={editingModel.model || ''}
                  onChange={(e) => setEditingModel({ ...editingModel, model: e.target.value })}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Description / Specifications</label>
                <textarea
                  rows={2}
                  value={editingModel.description || ''}
                  onChange={(e) => setEditingModel({ ...editingModel, description: e.target.value })}
                  className="w-full px-3 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingModel(null)}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] rounded-md"
              >
                Save Catalog Item
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteUnitTarget)}
        title="Remove Physical Unit"
        message={
          deleteUnitTarget
            ? `Permanently remove physical unit ${deleteUnitTarget.asset_code} (${deleteUnitTarget.equipment_name})? Units with historical custody records cannot be permanently deleted and should be marked Retired or Lost instead.`
            : ''
        }
        confirmLabel="Remove Unit"
        tone="danger"
        busy={deleteBusy}
        onConfirm={() => void handleDeleteUnit()}
        onCancel={() => setDeleteUnitTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteModelTarget)}
        title="Remove Equipment Catalog Item"
        message={
          deleteModelTarget
            ? `Permanently remove "${deleteModelTarget.name}" and any unissued physical units? Items with historical booking or custody records cannot be permanently deleted and should be disabled instead.`
            : ''
        }
        confirmLabel="Remove Item"
        tone="danger"
        busy={deleteBusy}
        onConfirm={() => void handleDeleteModel()}
        onCancel={() => setDeleteModelTarget(null)}
      />
    </div>
  );
}
