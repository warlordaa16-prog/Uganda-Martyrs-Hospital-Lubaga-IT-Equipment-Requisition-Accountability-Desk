import {
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  Mail,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { ConfirmModal, StatusTag, formatDateOnly, formatDateTime } from '../../components/StatusText';
import { ApiError, apiFetch, downloadAuthenticatedFile } from '../../lib/api';
import { performBiometricStepUp } from '../../lib/biometrics';
import type { Department, EquipmentCategory, EquipmentModel } from '../../types';

// ======================== 6. REQUISITIONS APPROVAL ========================

export function AdminRequisitionsView({ onNavigateToReservations }: { onNavigateToReservations: () => void }) {
  const [requisitions, setRequisitions] = useState<Array<Record<string, unknown>>>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const [approveTarget, setApproveTarget] = useState<Record<string, unknown> | null>(null);
  const [rejectTarget, setRejectTarget] = useState<Record<string, unknown> | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [busy, setBusy] = useState(false);

  async function loadRequisitions() {
    setLoading(true);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiFetch<{ requisitions: Array<Record<string, unknown>> }>(`/api/admin/requisitions${qs}`);
      setRequisitions(res.requisitions);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRequisitions();
  }, [statusFilter]);

  async function handleApprove() {
    if (!approveTarget) return;
    setBusy(true);
    setError('');
    setSuccess('');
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
      setSuccess(
        `Approved ${res.requisitionNumber}. Reserved physical unit(s): ${res.allocatedCodes.join(', ')}.`
      );
      setApproveTarget(null);
      await loadRequisitions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to approve requisition.');
      setApproveTarget(null);
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    if (!rejectTarget) return;
    if (!rejectionReason.trim()) {
      setError('A rejection reason is mandatory.');
      return;
    }
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/requisitions/${rejectTarget.id}/reject`, {
        method: 'POST',
        body: JSON.stringify({ rejection_reason: rejectionReason }),
      });
      setSuccess(`Rejected requisition ${String(rejectTarget.requisition_number)}.`);
      setRejectTarget(null);
      setRejectionReason('');
      await loadRequisitions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reject requisition.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Equipment Requisitions &amp; Approval Queue</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Approving a requisition atomically locks and allocates physical unit(s) as RESERVED within a database transaction.
          </p>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="w-full sm:w-auto px-3 py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="">All Requisitions</option>
          <option value="PENDING">Pending Review</option>
          <option value="APPROVED">Approved (Reserved)</option>
          <option value="ISSUED">Issued</option>
          <option value="RETURNED">Returned</option>
          <option value="REJECTED">Rejected</option>
          <option value="EXPIRED">Expired</option>
        </select>
      </div>

      {error && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 whitespace-pre-line">{error}</div>}
      {success && (
        <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 flex flex-wrap items-center justify-between gap-3">
          <span>{success}</span>
          <button
            type="button"
            onClick={onNavigateToReservations}
            className="text-xs font-semibold text-emerald-900 underline min-h-[36px] flex items-center"
          >
            Go to Reservations / Issuance
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading requisitions...</div>
        ) : requisitions.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No requisitions match this filter.</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {requisitions.map((r) => {
                const items = (r.items as Array<Record<string, unknown>>) || [];
                const resvs = (r.reservations as Array<Record<string, unknown>>) || [];
                return (
                  <div key={String(r.id)} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-semibold text-slate-900">{String(r.requisition_number)}</div>
                        <div className="text-sm font-semibold text-slate-900 mt-0.5">{String(r.staff_name)}</div>
                        <div className="text-xs text-slate-500">
                          {String(r.staff_number)} · {String(r.department_name)}
                        </div>
                      </div>
                      <StatusTag status={String(r.status)} />
                    </div>

                    <div className="space-y-1 text-sm">
                      {items.map((it) => (
                        <div key={String(it.id)} className="text-slate-900">
                          <span className="font-semibold font-mono">{String(it.quantity_requested)}x</span>{' '}
                          {String(it.equipment_name)}
                          {String(r.status) === 'PENDING' && (
                            <span className="ml-2 text-xs text-slate-500 tabular-nums">
                              ({String(it.current_available || 0)} avail)
                            </span>
                          )}
                        </div>
                      ))}
                      {resvs.length > 0 && (
                        <div className="text-xs font-mono text-[#0B1F3A]">
                          Allocated: {resvs.map((rv) => String(rv.asset_code)).join(', ')}
                        </div>
                      )}
                    </div>

                    <div className="text-xs text-slate-600">{String(r.purpose)}</div>
                    {Boolean(r.rejection_reason) && (
                      <div className="text-xs text-red-700">Reason: {String(r.rejection_reason)}</div>
                    )}

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 font-mono tabular-nums">
                      <span>Need: {formatDateOnly(String(r.required_date))}</span>
                      <span>Return: {formatDateOnly(String(r.expected_return_date))}</span>
                    </div>

                    {String(r.status) === 'PENDING' && (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setApproveTarget(r)}
                          className="w-full px-3 py-2.5 min-h-[44px] text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors"
                        >
                          Approve &amp; Reserve
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectTarget(r);
                            setRejectionReason('');
                          }}
                          className="w-full px-3 py-2.5 min-h-[44px] text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-md transition-colors"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Requisition #</th>
                    <th className="py-3 px-4 font-medium">Staff &amp; Department</th>
                    <th className="py-3 px-4 font-medium">Requested Equipment</th>
                    <th className="py-3 px-4 font-medium">Purpose</th>
                    <th className="py-3 px-4 font-medium">Dates</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {requisitions.map((r) => {
                    const items = (r.items as Array<Record<string, unknown>>) || [];
                    const resvs = (r.reservations as Array<Record<string, unknown>>) || [];
                    return (
                      <tr key={String(r.id)} className="hover:bg-slate-50 align-top">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {String(r.requisition_number)}
                          <div className="text-[11px] font-normal text-slate-400 mt-1 tabular-nums">
                            {formatDateTime(String(r.created_at))}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{String(r.staff_name)}</div>
                          <div className="text-xs text-slate-500">
                            {String(r.staff_number)} · {String(r.department_name)}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {items.map((it) => (
                            <div key={String(it.id)} className="text-slate-900">
                              <span className="font-semibold font-mono">{String(it.quantity_requested)}x</span>{' '}
                              {String(it.equipment_name)}
                              {String(r.status) === 'PENDING' && (
                                <span className="ml-2 text-xs text-slate-500 tabular-nums">
                                  ({String(it.current_available || 0)} avail)
                                </span>
                              )}
                            </div>
                          ))}
                          {resvs.length > 0 && (
                            <div className="mt-1 text-xs font-mono text-[#0B1F3A]">
                              Allocated: {resvs.map((rv) => String(rv.asset_code)).join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-xs">
                          <div>{String(r.purpose)}</div>
                          {Boolean(r.rejection_reason) && (
                            <div className="mt-1 text-xs text-red-700">Reason: {String(r.rejection_reason)}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          <div>Need: {formatDateOnly(String(r.required_date))}</div>
                          <div>Return: {formatDateOnly(String(r.expected_return_date))}</div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusTag status={String(r.status)} />
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                          {String(r.status) === 'PENDING' ? (
                            <>
                              <button
                                type="button"
                                onClick={() => setApproveTarget(r)}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded transition-colors"
                              >
                                Approve &amp; Reserve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectTarget(r);
                                  setRejectionReason('');
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded transition-colors"
                              >
                                Reject
                              </button>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400">Processed</span>
                          )}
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

      <ConfirmModal
        open={Boolean(approveTarget)}
        title={`Approve & Reserve ${String(approveTarget?.requisition_number || '')}`}
        message={`This will lock available physical unit(s) in the database and reserve them exclusively for ${String(approveTarget?.staff_name || '')} with a collection deadline.`}
        confirmLabel="Approve & Reserve Units"
        busy={busy}
        onConfirm={() => void handleApprove()}
        onCancel={() => setApproveTarget(null)}
      />

      <ConfirmModal
        open={Boolean(rejectTarget)}
        title={`Reject ${String(rejectTarget?.requisition_number || '')}`}
        message="Provide a clear reason for rejecting this equipment requisition. Equipment availability will remain unchanged."
        confirmLabel="Reject Requisition"
        tone="danger"
        busy={busy}
        onConfirm={() => void handleReject()}
        onCancel={() => setRejectTarget(null)}
      >
        <textarea
          rows={3}
          required
          value={rejectionReason}
          onChange={(e) => setRejectionReason(e.target.value)}
          placeholder="Mandatory rejection reason..."
          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
        />
      </ConfirmModal>
    </div>
  );
}

// ======================== 7. RESERVATIONS ========================

export function AdminReservationsView({ onGoToIssue }: { onGoToIssue: (reservationId: number) => void }) {
  const [reservations, setReservations] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadAll() {
    setLoading(true);
    try {
      const res = await apiFetch<{ reservations: Array<Record<string, unknown>> }>('/api/admin/reservations');
      setReservations(res.reservations);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function handleExtend(id: number) {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/reservations/${id}/extend`, {
        method: 'POST',
        body: JSON.stringify({ hours: 24 }),
      });
      setSuccess('Reservation collection deadline extended by 24 hours.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to extend reservation.');
    }
  }

  async function handleRelease(id: number) {
    setError('');
    setSuccess('');
    try {
      await apiFetch(`/api/admin/reservations/${id}/release`, { method: 'POST' });
      setSuccess('Reservation released and unit returned to AVAILABLE status.');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to release reservation.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Equipment Reservations</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Manage allocated physical units awaiting staff collection. Expired reservations automatically release units back to AVAILABLE.
        </p>
      </div>

      {error && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>}
      {success && <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{success}</div>}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading reservations...</div>
        ) : reservations.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No reservation records yet.</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {reservations.map((r) => (
                <div key={String(r.id)} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs font-semibold text-slate-900">{String(r.asset_code)}</div>
                      <div className="text-sm font-semibold text-slate-900 mt-0.5">{String(r.equipment_name)}</div>
                    </div>
                    <StatusTag status={String(r.status)} />
                  </div>
                  <div className="text-xs text-slate-600">
                    <span className="font-medium text-slate-800">{String(r.staff_name)}</span> · {String(r.department_name)}
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                    <span>{String(r.requisition_number)}</span>
                    <span>Due: {formatDateTime(String(r.expires_at))}</span>
                  </div>
                  {String(r.status) === 'ACTIVE' && (
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onGoToIssue(Number(r.id))}
                        className="col-span-3 sm:col-span-1 px-3 py-2.5 min-h-[42px] text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
                      >
                        Issue Equipment
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleExtend(Number(r.id))}
                        className="px-3 py-2 min-h-[42px] text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-100"
                      >
                        +24h
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRelease(Number(r.id))}
                        className="col-span-2 px-3 py-2 min-h-[42px] text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50"
                      >
                        Release Reservation
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Asset Code</th>
                    <th className="py-3 px-4 font-medium">Equipment</th>
                    <th className="py-3 px-4 font-medium">Staff &amp; Dept</th>
                    <th className="py-3 px-4 font-medium">Req #</th>
                    <th className="py-3 px-4 font-medium">Collection Deadline</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {reservations.map((r) => (
                    <tr key={String(r.id)} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900">{String(r.asset_code)}</td>
                      <td className="py-3 px-4 font-medium text-slate-900">{String(r.equipment_name)}</td>
                      <td className="py-3 px-4">
                        <div className="text-slate-900">{String(r.staff_name)}</div>
                        <div className="text-xs text-slate-500">{String(r.department_name)}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700">{String(r.requisition_number)}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">{formatDateTime(String(r.expires_at))}</td>
                      <td className="py-3 px-4">
                        <StatusTag status={String(r.status)} />
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        {String(r.status) === 'ACTIVE' && (
                          <>
                            <button
                              type="button"
                              onClick={() => onGoToIssue(Number(r.id))}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded"
                            >
                              Issue Equipment
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleExtend(Number(r.id))}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100"
                            >
                              +24h
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRelease(Number(r.id))}
                              className="px-2.5 py-1 text-xs font-medium text-red-700 border border-red-200 rounded hover:bg-red-50"
                            >
                              Release
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ======================== 8. EQUIPMENT ISSUANCE ========================

export function AdminIssuanceView({ preselectedReservationId }: { preselectedReservationId: number | null }) {
  const [activeReservations, setActiveReservations] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState(preselectedReservationId ? String(preselectedReservationId) : '');
  const [condition, setCondition] = useState('GOOD');
  const [accessories, setAccessories] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadActiveReservations() {
    const res = await apiFetch<{ reservations: Array<Record<string, unknown>> }>('/api/admin/reservations');
    const active = res.reservations.filter((r) => String(r.status) === 'ACTIVE');
    setActiveReservations(active);
    if (preselectedReservationId && active.some((a) => Number(a.id) === preselectedReservationId)) {
      setSelectedId(String(preselectedReservationId));
    } else if (!selectedId && active[0]) {
      setSelectedId(String(active[0].id));
    }
  }

  useEffect(() => {
    void loadActiveReservations();
  }, [preselectedReservationId]);

  const selectedResv = activeReservations.find((r) => String(r.id) === selectedId);

  async function handleIssue(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ issuanceNumber: string; assetCode: string }>('/api/admin/issuances', {
        method: 'POST',
        body: JSON.stringify({
          reservation_id: Number(selectedId),
          condition_at_issuance: condition,
          accessories_handed_over: accessories,
          remarks,
        }),
      });
      setSuccess(`Issued ${res.assetCode} under ${res.issuanceNumber}. Equipment status is now BORROWED.`);
      setAccessories('');
      setRemarks('');
      setSelectedId('');
      await loadActiveReservations();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record equipment issuance.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Physical Equipment Issuance</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Hand over reserved equipment to hospital staff. Only units with an active, non-expired reservation can be issued.
        </p>
      </div>

      {error && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>}
      {success && <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{success}</div>}

      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6">
        {activeReservations.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">
            No active approved reservations waiting for physical collection. Approve a pending requisition first.
          </div>
        ) : (
          <form onSubmit={handleIssue} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Select Active Reservation</label>
              <select
                required
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
              >
                <option value="">Choose reserved asset...</option>
                {activeReservations.map((r) => (
                  <option key={String(r.id)} value={String(r.id)}>
                    {String(r.asset_code)} — {String(r.equipment_name)} ({String(r.staff_name)} · {String(r.requisition_number)})
                  </option>
                ))}
              </select>
            </div>

            {selectedResv && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-4 text-xs">
                <div>
                  <span className="text-slate-500 block">Staff Recipient</span>
                  <span className="font-semibold text-slate-900">
                    {String(selectedResv.staff_name)} ({String(selectedResv.staff_number)})
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Department</span>
                  <span className="font-semibold text-slate-900">{String(selectedResv.department_name)}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Expected Return Date</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatDateOnly(String(selectedResv.expected_return_date))}
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Condition at Issuance</label>
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
                >
                  <option value="EXCELLENT">Excellent</option>
                  <option value="GOOD">Good</option>
                  <option value="FAIR">Fair</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Accessories Handed Over</label>
                <input
                  type="text"
                  value={accessories}
                  onChange={(e) => setAccessories(e.target.value)}
                  placeholder="e.g., Power adapter, carry bag, HDMI dongle"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Issuance Remarks</label>
              <textarea
                rows={2}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Optional handover notes..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting || !selectedId}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md disabled:opacity-50"
              >
                <Send className="w-4 h-4" aria-hidden="true" />
                <span>{submitting ? 'Recording Issuance...' : 'Confirm Physical Issuance'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

// ======================== 9. EQUIPMENT RETURNS ========================

export function AdminReturnsView() {
  const [outstanding, setOutstanding] = useState<Array<Record<string, unknown>>>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [returnTarget, setReturnTarget] = useState<Record<string, unknown> | null>(null);
  const [condition, setCondition] = useState('GOOD');
  const [missingAcc, setMissingAcc] = useState('');
  const [damageDesc, setDamageDesc] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadOutstanding() {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ status: 'OUTSTANDING' });
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiFetch<{ issuances: Array<Record<string, unknown>> }>(`/api/admin/issuances?${qs.toString()}`);
      setOutstanding(res.issuances);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOutstanding();
  }, [search]);

  async function handleConfirmReturn(e: React.FormEvent) {
    e.preventDefault();
    if (!returnTarget) return;
    setError('');
    setSuccess('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ assetCode: string; nextUnitStatus: string }>('/api/admin/returns', {
        method: 'POST',
        body: JSON.stringify({
          issuance_id: Number(returnTarget.id),
          condition_on_return: condition,
          missing_accessories: missingAcc,
          damage_description: damageDesc,
          remarks,
        }),
      });
      setSuccess(`Confirmed return of ${res.assetCode}. Equipment status updated to ${res.nextUnitStatus}.`);
      setReturnTarget(null);
      setCondition('GOOD');
      setMissingAcc('');
      setDamageDesc('');
      setRemarks('');
      await loadOutstanding();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record equipment return.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Physical Equipment Returns &amp; Inspection</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Only authorized IT personnel can confirm physical returns and assess unit condition.
        </p>
      </div>

      {error && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>}
      {success && <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800">{success}</div>}

      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="relative w-full sm:max-w-lg">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by asset code, equipment name, borrower, department, or req #..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading outstanding equipment...</div>
        ) : outstanding.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No outstanding borrowed equipment to return.</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {outstanding.map((iss) => {
                const daysOverdue = Number(iss.days_overdue || 0);
                return (
                  <div key={String(iss.id)} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-semibold text-slate-900">{String(iss.asset_code)}</div>
                        <div className="text-sm font-semibold text-slate-900 mt-0.5">{String(iss.equipment_name)}</div>
                      </div>
                      {daysOverdue > 0 ? (
                        <StatusTag status="OVERDUE" customLabel={`${daysOverdue}d Overdue`} />
                      ) : (
                        <StatusTag status="BORROWED" />
                      )}
                    </div>
                    <div className="text-xs text-slate-600">
                      <span className="font-medium text-slate-800">{String(iss.borrower_name)}</span> · {String(iss.department_name)}
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>{String(iss.issuance_number)} · {String(iss.requisition_number)}</span>
                      <span>Due: {formatDateOnly(String(iss.expected_return_date))}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReturnTarget(iss);
                        setCondition('GOOD');
                        setMissingAcc('');
                        setDamageDesc('');
                        setRemarks('');
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Confirm Return</span>
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Asset Code</th>
                    <th className="py-3 px-4 font-medium">Equipment</th>
                    <th className="py-3 px-4 font-medium">Borrower</th>
                    <th className="py-3 px-4 font-medium">Req / Issuance #</th>
                    <th className="py-3 px-4 font-medium">Due Date</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {outstanding.map((iss) => {
                    const daysOverdue = Number(iss.days_overdue || 0);
                    return (
                      <tr key={String(iss.id)} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">{String(iss.asset_code)}</td>
                        <td className="py-3 px-4 font-medium text-slate-900">{String(iss.equipment_name)}</td>
                        <td className="py-3 px-4">
                          <div className="text-slate-900">{String(iss.borrower_name)}</div>
                          <div className="text-xs text-slate-500">{String(iss.department_name)}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600">
                          <div>{String(iss.issuance_number)}</div>
                          <div>{String(iss.requisition_number)}</div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700">
                          {formatDateOnly(String(iss.expected_return_date))}
                        </td>
                        <td className="py-3 px-4">
                          {daysOverdue > 0 ? (
                            <StatusTag status="OVERDUE" customLabel={`${daysOverdue}d Overdue`} />
                          ) : (
                            <StatusTag status="BORROWED" />
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setReturnTarget(iss);
                              setCondition('GOOD');
                              setMissingAcc('');
                              setDamageDesc('');
                              setRemarks('');
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded"
                          >
                            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Confirm Return</span>
                          </button>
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

      {returnTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleConfirmReturn} className="w-full max-w-lg bg-white border border-slate-200 rounded-t-2xl sm:rounded-lg shadow-lg p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto pb-safe">
            <h3 className="text-base font-semibold text-slate-900 border-b border-slate-200 pb-3">
              Confirm Physical Return: {String(returnTarget.asset_code)}
            </h3>
            <div className="bg-slate-50 border border-slate-200 rounded p-3 text-xs space-y-1">
              <div>
                <strong>Equipment:</strong> {String(returnTarget.equipment_name)} ({String(returnTarget.issuance_number)})
              </div>
              <div>
                <strong>Returned By:</strong> {String(returnTarget.borrower_name)} · {String(returnTarget.department_name)}
              </div>
              {Boolean(returnTarget.accessories_handed_over) && (
                <div>
                  <strong>Accessories Issued:</strong> {String(returnTarget.accessories_handed_over)}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Condition on Return</label>
              <select
                required
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
              >
                <option value="GOOD">Good (Set unit to AVAILABLE)</option>
                <option value="FAIR">Fair (Set unit to AVAILABLE)</option>
                <option value="NEEDS_MAINTENANCE">Needs Maintenance (Set unit to UNDER_MAINTENANCE)</option>
                <option value="DAMAGED">Damaged (Set unit to DAMAGED)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Missing Accessories (if any)</label>
              <input
                type="text"
                value={missingAcc}
                onChange={(e) => setMissingAcc(e.target.value)}
                placeholder="Leave blank if complete"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>

            {condition === 'DAMAGED' && (
              <div>
                <label className="block text-xs font-medium text-red-700 mb-1">Damage Description (Required)</label>
                <textarea
                  required
                  rows={2}
                  value={damageDesc}
                  onChange={(e) => setDamageDesc(e.target.value)}
                  placeholder="Describe physical or functional damage..."
                  className="w-full px-3 py-2 text-sm border border-red-300 rounded-md"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Receiving IT Officer Remarks</label>
              <input
                type="text"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Confirm Physical Return'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ======================== 10 & 11. BORROWED & OVERDUE ========================

export function AdminBorrowedAndOverdueView({ onlyOverdue }: { onlyOverdue: boolean }) {
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<{ issuances: Array<Record<string, unknown>> }>('/api/admin/issuances?status=OUTSTANDING')
      .then((res) => {
        const list = onlyOverdue
          ? res.issuances.filter((r) => Number(r.days_overdue || 0) > 0)
          : res.issuances;
        setRows(list);
      })
      .finally(() => setLoading(false));
  }, [onlyOverdue]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">
          {onlyOverdue ? 'Overdue Equipment Tracker' : 'Currently Borrowed Equipment'}
        </h2>
        <p className="text-sm text-slate-600 mt-0.5">
          {onlyOverdue
            ? 'Items past expected return date remain BORROWED until physically inspected and confirmed returned by IT.'
            : 'All IT equipment currently in the custody of hospital staff.'}
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading equipment custody records...</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            {onlyOverdue ? 'Zero overdue equipment records.' : 'No equipment is currently borrowed.'}
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {rows.map((r) => {
                const daysOverdue = Number(r.days_overdue || 0);
                return (
                  <div key={String(r.id)} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono text-xs font-semibold text-slate-900">{String(r.asset_code)}</div>
                        <div className="text-sm font-semibold text-slate-900 mt-0.5">{String(r.equipment_name)}</div>
                      </div>
                      {daysOverdue > 0 ? (
                        <StatusTag status="OVERDUE" customLabel={`${daysOverdue}d Overdue`} />
                      ) : (
                        <StatusTag status="BORROWED" />
                      )}
                    </div>
                    <div className="text-xs text-slate-700">
                      <span className="font-medium text-slate-900">{String(r.borrower_name)}</span> ({String(r.borrower_phone)}) · {String(r.department_name)}
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500 font-mono tabular-nums">
                      <span>Issued: {formatDateOnly(String(r.issued_at))}</span>
                      <span className="text-slate-900">Due: {formatDateOnly(String(r.expected_return_date))}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Asset Code</th>
                    <th className="py-3 px-4 font-medium">Equipment</th>
                    <th className="py-3 px-4 font-medium">Borrower</th>
                    <th className="py-3 px-4 font-medium">Department</th>
                    <th className="py-3 px-4 font-medium">Issued On</th>
                    <th className="py-3 px-4 font-medium">Expected Return</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((r) => {
                    const daysOverdue = Number(r.days_overdue || 0);
                    return (
                      <tr key={String(r.id)} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">{String(r.asset_code)}</td>
                        <td className="py-3 px-4 font-medium text-slate-900">{String(r.equipment_name)}</td>
                        <td className="py-3 px-4">
                          <div className="text-slate-900">{String(r.borrower_name)}</div>
                          <div className="text-xs text-slate-500">{String(r.borrower_phone)}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">{String(r.department_name)}</td>
                        <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-600">
                          {formatDateOnly(String(r.issued_at))}
                        </td>
                        <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-900">
                          {formatDateOnly(String(r.expected_return_date))}
                        </td>
                        <td className="py-3 px-4">
                          {daysOverdue > 0 ? (
                            <StatusTag status="OVERDUE" customLabel={`${daysOverdue}d Overdue`} />
                          ) : (
                            <StatusTag status="BORROWED" />
                          )}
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
    </div>
  );
}

// ======================== 12. REPORTS & CSV/EXCEL EXPORTS ========================

const REPORT_TYPES = [
  { id: 'complete_inventory', label: '1. Complete Equipment Inventory' },
  { id: 'available_equipment', label: '2. Available Equipment' },
  { id: 'reserved_equipment', label: '3. Reserved Equipment' },
  { id: 'currently_borrowed', label: '4. Currently Borrowed Equipment' },
  { id: 'overdue_equipment', label: '5. Overdue Equipment' },
  { id: 'borrowing_history', label: '6. Equipment Borrowing History' },
  { id: 'staff_borrowing_history', label: '7. Staff Borrowing History' },
  { id: 'department_utilization', label: '8. Department Equipment Utilization' },
  { id: 'damaged_equipment', label: '9. Damaged Equipment' },
  { id: 'maintenance_records', label: '10. Equipment Maintenance Records' },
  { id: 'requisition_statistics', label: '11. Requisition Approval & Rejection Statistics' },
];

export function AdminReportsView() {
  const [reportType, setReportType] = useState('complete_inventory');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [equipmentId, setEquipmentId] = useState('');
  const [assetCode, setAssetCode] = useState('');
  const [status, setStatus] = useState('');

  const [departments, setDepartments] = useState<Department[]>([]);
  const [staffList, setStaffList] = useState<Array<{ id: number; full_name: string; staff_number: string }>>([]);
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [models, setModels] = useState<EquipmentModel[]>([]);

  const [columns, setColumns] = useState<string[]>([]);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([
      apiFetch<{ departments: Department[] }>('/api/admin/departments'),
      apiFetch<{ users: Array<{ id: number; full_name: string; staff_number: string }> }>('/api/admin/staff'),
      apiFetch<{ categories: EquipmentCategory[] }>('/api/admin/categories'),
      apiFetch<{ models: EquipmentModel[] }>('/api/admin/equipment'),
    ]).then(([d, s, c, e]) => {
      setDepartments(d.departments);
      setStaffList(s.users);
      setCategories(c.categories);
      setModels(e.models);
    });
  }, []);

  function buildParams() {
    const p = new URLSearchParams({ type: reportType });
    if (dateFrom) p.set('dateFrom', dateFrom);
    if (dateTo) p.set('dateTo', dateTo);
    if (departmentId) p.set('departmentId', departmentId);
    if (staffId) p.set('staffId', staffId);
    if (categoryId) p.set('categoryId', categoryId);
    if (equipmentId) p.set('equipmentId', equipmentId);
    if (assetCode.trim()) p.set('assetCode', assetCode.trim());
    if (status) p.set('status', status);
    return p;
  }

  async function runReport() {
    setLoading(true);
    try {
      const res = await apiFetch<{ columns: string[]; rows: Array<Record<string, unknown>> }>(
        `/api/admin/reports?${buildParams().toString()}`
      );
      setColumns(res.columns);
      setRows(res.rows);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void runReport();
  }, [reportType, dateFrom, dateTo, departmentId, staffId, categoryId, equipmentId, assetCode, status]);

  async function handleExport(format: 'csv' | 'excel') {
    const p = buildParams();
    p.set('format', format);
    await downloadAuthenticatedFile(`/api/admin/reports/export?${p.toString()}`, `lubaga_it_${reportType}.csv`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Administrative Reports &amp; Exports</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Generate filtered operational reports directly from SQLite database records and export to CSV or Excel.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md whitespace-nowrap"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('excel')}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
            <span>Export Excel-Compatible CSV</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="sm:col-span-2">
          <label className="block text-xs font-medium text-slate-700 mb-1">Report Type</label>
          <select
            value={reportType}
            onChange={(e) => setReportType(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white font-medium min-h-[44px] sm:min-h-0"
          >
            {REPORT_TYPES.map((rt) => (
              <option key={rt.id} value={rt.id}>
                {rt.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Date From</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Date To</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
          >
            <option value="">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Staff Member</label>
          <select
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
          >
            <option value="">All Staff</option>
            {staffList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.full_name} ({s.staff_number})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Equipment Model</label>
          <select
            value={equipmentId}
            onChange={(e) => setEquipmentId(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
          >
            <option value="">All Equipment</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Asset Code</label>
          <input
            type="text"
            value={assetCode}
            onChange={(e) => setAssetCode(e.target.value)}
            placeholder="e.g., LAP-001"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono uppercase min-h-[44px] sm:min-h-0"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Unit Status</label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white min-h-[44px] sm:min-h-0"
          >
            <option value="">Any Status</option>
            <option value="AVAILABLE">Available</option>
            <option value="RESERVED">Reserved</option>
            <option value="BORROWED">Borrowed</option>
            <option value="UNDER_MAINTENANCE">Under Maintenance</option>
            <option value="DAMAGED">Damaged</option>
          </select>
        </div>
      </div>

      {/* Report Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-600 flex justify-between gap-2">
          <span className="truncate">{REPORT_TYPES.find((r) => r.id === reportType)?.label}</span>
          <span className="font-mono tabular-nums shrink-0">{rows.length} record(s)</span>
        </div>
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Generating report...</div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No records match the selected filters.</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {rows.map((row, idx) => (
                <div key={idx} className="p-4 space-y-1.5">
                  {columns.map((col) => (
                    <div key={col} className="flex items-start justify-between gap-3 text-xs">
                      <span className="text-slate-500 uppercase tracking-wide shrink-0">
                        {col.replace(/_/g, ' ')}
                      </span>
                      <span className="font-mono text-slate-900 text-right break-words">
                        {row[col] == null || row[col] === '' ? '—' : String(row[col])}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    {columns.map((col) => (
                      <th key={col} className="py-2.5 px-3 font-semibold uppercase tracking-wider whitespace-nowrap">
                        {col.replace(/_/g, ' ')}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {rows.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      {columns.map((col) => (
                        <td key={col} className="py-2.5 px-3 text-slate-800 whitespace-nowrap font-mono">
                          {row[col] == null || row[col] === '' ? '—' : String(row[col])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ======================== 13. AUDIT LOGS ========================

export function AdminAuditLogsView() {
  const [logs, setLogs] = useState<Array<Record<string, unknown>>>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
    apiFetch<{ logs: Array<Record<string, unknown>> }>(`/api/admin/audit-logs${qs}`)
      .then((res) => setLogs(res.logs))
      .finally(() => setLoading(false));
  }, [search]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Immutable Audit Logs</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Chronological security and accountability trail of all account, inventory, requisition, issuance, and return events.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="relative w-full sm:max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search audit events, users, or descriptions..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading audit logs...</div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-200">
              {logs.map((l) => (
                <div key={String(l.id)} className="p-4 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#0B1F3A]">{String(l.action)}</span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      {formatDateTime(String(l.created_at))}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-900">
                    {l.full_name ? `${String(l.full_name)} (${String(l.username)})` : 'System'}
                  </div>
                  <div className="text-xs text-slate-700">{String(l.description)}</div>
                  <div className="flex justify-between gap-2 text-[11px] font-mono text-slate-500">
                    <span>
                      {String(l.entity_type)} {l.entity_id ? `#${String(l.entity_id)}` : ''}
                    </span>
                    <span>IP: {String(l.ip_address || '—')}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Timestamp</th>
                    <th className="py-3 px-4 font-medium">Actor</th>
                    <th className="py-3 px-4 font-medium">Action</th>
                    <th className="py-3 px-4 font-medium">Entity</th>
                    <th className="py-3 px-4 font-medium">Description</th>
                    <th className="py-3 px-4 font-medium">IP Address</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {logs.map((l) => (
                    <tr key={String(l.id)} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDateTime(String(l.created_at))}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 whitespace-nowrap">
                        {l.full_name ? `${String(l.full_name)} (${String(l.username)})` : 'System'}
                      </td>
                      <td className="py-2.5 px-4 font-mono font-semibold text-[#0B1F3A] whitespace-nowrap">
                        {String(l.action)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600 whitespace-nowrap">
                        {String(l.entity_type)} {l.entity_id ? `#${String(l.entity_id)}` : ''}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{String(l.description)}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500 whitespace-nowrap">{String(l.ip_address || '—')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ======================== 14. SETTINGS, SMTP & BACKUP ========================

export function AdminSettingsView() {
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [failedEmails, setFailedEmails] = useState<Array<Record<string, unknown>>>([]);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function loadSettings() {
    const res = await apiFetch<{
      settings: Record<string, string>;
      smtpConfigured: boolean;
      failedEmails: Array<Record<string, unknown>>;
    }>('/api/admin/settings');
    setSettings(res.settings);
    setSmtpConfigured(res.smtpConfigured);
    setFailedEmails(res.failedEmails);
  }

  useEffect(() => {
    void loadSettings();
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings }),
      });
      setMsg('System configuration saved.');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function retryEmail(id: number) {
    setMsg('');
    setErr('');
    const res = await apiFetch<{ sent: boolean; error?: string }>(`/api/admin/notifications/${id}/retry-email`, {
      method: 'POST',
    });
    if (res.sent) {
      setMsg('Notification email delivered.');
    } else {
      setErr(res.error || 'Email delivery failed.');
    }
    await loadSettings();
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">System Settings, SMTP &amp; Database Backup</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Configure reservation expiry windows, biometric step-up enforcement, email retry queue, and backups.
        </p>
      </div>

      {err && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{err}</div>}
      {msg && (
        <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{msg}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Hospital Name</label>
            <input
              type="text"
              value={settings.hospital_name || ''}
              onChange={(e) => setSettings({ ...settings, hospital_name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Managing Department</label>
            <input
              type="text"
              value={settings.department_name || ''}
              onChange={(e) => setSettings({ ...settings, department_name: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md min-h-[44px] sm:min-h-0"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Reservation Collection Deadline (Hours)</label>
            <input
              type="number"
              min={1}
              max={168}
              value={settings.reservation_expiry_hours || '24'}
              onChange={(e) => setSettings({ ...settings, reservation_expiry_hours: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono min-h-[44px] sm:min-h-0"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Max Failed Login Attempts Before Lockout</label>
            <input
              type="number"
              min={3}
              max={20}
              value={settings.max_login_attempts || '5'}
              onChange={(e) => setSettings({ ...settings, max_login_attempts: e.target.value })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono min-h-[44px] sm:min-h-0"
            />
          </div>
        </div>

        <label className="flex items-start gap-2.5 pt-2 text-sm text-slate-700">
          <input
            type="checkbox"
            checked={settings.require_biometric_for_sensitive_admin === 'true'}
            onChange={(e) =>
              setSettings({ ...settings, require_biometric_for_sensitive_admin: e.target.checked ? 'true' : 'false' })
            }
            className="mt-1 rounded border-slate-300 w-4 h-4 shrink-0"
          />
          <span>
            <strong className="text-slate-900 block">Require Biometric Step-Up Verification for Sensitive Admin Operations</strong>
            <span className="text-xs text-slate-500">
              When enabled and you have a biometric passkey enrolled, approving requisitions and resetting staff passwords require live fingerprint/passkey confirmation.
            </span>
          </span>
        </label>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="w-full sm:w-auto px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

      {/* SMTP & Failed Emails */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#0B1F3A]" aria-hidden="true" />
            <span>SMTP Email Delivery Status</span>
          </h3>
          <StatusTag
            status={smtpConfigured ? 'AVAILABLE' : 'PENDING'}
            customLabel={smtpConfigured ? 'SMTP Configured' : 'In-App Only (SMTP Env Unset)'}
          />
        </div>
        <p className="text-xs text-slate-600">
          Email credentials are read strictly from server environment variables (<code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, <code>SMTP_PASS</code>). Dashboard notifications always operate independently so SMTP errors never block equipment transactions.
        </p>

        {failedEmails.length > 0 && (
          <div className="border border-slate-200 rounded-md divide-y divide-slate-200">
            {failedEmails.map((fe) => (
              <div key={String(fe.id)} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 break-words">
                    {String(fe.title)} → {String(fe.recipient_email)}
                  </div>
                  <div className="text-red-700 mt-0.5 break-words">{String(fe.email_error)}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void retryEmail(Number(fe.id))}
                  className="w-full sm:w-auto px-3 py-2 sm:py-1 min-h-[40px] sm:min-h-0 bg-white border border-slate-300 rounded font-medium hover:bg-slate-50 whitespace-nowrap"
                >
                  Retry Send
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Database Backup */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-4">
        <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2 border-b border-slate-200 pb-3">
          <Database className="w-4 h-4 text-[#0B1F3A]" aria-hidden="true" />
          <span>Database Backup &amp; Schema Export</span>
        </h3>
        <div className="flex flex-col sm:flex-row flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile('/api/admin/backup/json', 'lubaga_it_backup.json')}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-medium text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md"
          >
            <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Download Full Database Snapshot (JSON)</span>
          </button>
          <button
            type="button"
            onClick={() => void downloadAuthenticatedFile('/api/admin/backup/schema-sql', 'lubaga_it_equipment_mysql_schema.sql')}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 text-sm font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
          >
            <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Download MySQL InnoDB Reference Schema (.sql)</span>
          </button>
        </div>
      </div>
    </div>
  );
}
