import { AlertTriangle, CheckCircle2, PackageCheck } from 'lucide-react';
import React from 'react';
import { formatDateOnly, formatDateTime, formatWaitDuration } from './StatusText';

export interface EquipmentAlertsPayload {
  delayedApprovals: Array<Record<string, unknown>>;
  currentlyOut: Array<Record<string, unknown>>;
  recentlyReturned: Array<Record<string, unknown>>;
}

export function EquipmentAlertsPanel({
  alerts,
  approvalAlertHours = 2,
  isAdmin = false,
  onOpenDelayedApprovals,
  onOpenOut,
  onOpenReturned,
}: {
  alerts?: EquipmentAlertsPayload;
  approvalAlertHours?: number;
  isAdmin?: boolean;
  onOpenDelayedApprovals?: () => void;
  onOpenOut?: () => void;
  onOpenReturned?: () => void;
}) {
  const delayed = alerts?.delayedApprovals || [];
  const out = alerts?.currentlyOut || [];
  const returned = alerts?.recentlyReturned || [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      {/* RED ALERT: Waited for Approval Too Long */}
      <div className="rounded-lg border border-red-200 bg-white overflow-hidden flex flex-col">
        <div className="px-4 py-3 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-red-900 min-w-0">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold uppercase tracking-wide truncate">
              Waited Too Long for Approval
            </span>
          </div>
          <span className="px-2 py-0.5 rounded bg-red-600 text-white font-mono text-xs font-bold tabular-nums shrink-0">
            {delayed.length}
          </span>
        </div>
        <div className="p-3.5 flex-1 space-y-2.5 bg-red-50/25">
          {delayed.length === 0 ? (
            <p className="text-xs text-slate-600 py-2">
              No requisitions waiting past {approvalAlertHours}h for approval.
            </p>
          ) : (
            delayed.slice(0, 4).map((item) => (
              <div
                key={String(item.id)}
                className="rounded-md border border-red-200 bg-white px-3 py-2 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-red-900">
                    {String(item.requisition_number)}
                  </span>
                  <span className="font-mono font-bold text-red-700 tabular-nums">
                    Waited {formatWaitDuration(Number(item.waiting_hours || 0))}
                  </span>
                </div>
                <div className="font-medium text-slate-900 truncate">
                  {String(item.items_summary || 'Equipment Request')}
                </div>
                {isAdmin && Boolean(item.staff_name) && (
                  <div className="text-slate-600 truncate">
                    {String(item.staff_name)} · {String(item.department_name || '')}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        {onOpenDelayedApprovals && (
          <div className="px-4 py-2.5 border-t border-red-100 bg-white">
            <button
              type="button"
              onClick={onOpenDelayedApprovals}
              className="text-xs font-semibold text-red-700 hover:underline"
            >
              {isAdmin ? 'Review Pending Approvals →' : 'View My Requisitions →'}
            </button>
          </div>
        )}
      </div>

      {/* BLUE ALERT: Equipment Out */}
      <div className="rounded-lg border border-blue-200 bg-white overflow-hidden flex flex-col">
        <div className="px-4 py-3 bg-blue-50 border-b border-blue-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-blue-900 min-w-0">
            <PackageCheck className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold uppercase tracking-wide truncate">
              Equipment Out
            </span>
          </div>
          <span className="px-2 py-0.5 rounded bg-blue-600 text-white font-mono text-xs font-bold tabular-nums shrink-0">
            {out.length}
          </span>
        </div>
        <div className="p-3.5 flex-1 space-y-2.5 bg-blue-50/25">
          {out.length === 0 ? (
            <p className="text-xs text-slate-600 py-2">No equipment is currently out.</p>
          ) : (
            out.slice(0, 4).map((item) => (
              <div
                key={String(item.id)}
                className="rounded-md border border-blue-200 bg-white px-3 py-2 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-blue-900">
                    {String(item.asset_code)}
                  </span>
                  <span className="font-mono font-semibold text-blue-700">OUT</span>
                </div>
                <div className="font-medium text-slate-900 truncate">
                  {String(item.equipment_name)}
                </div>
                <div className="text-slate-600 truncate tabular-nums">
                  {isAdmin && item.borrower_name ? `${String(item.borrower_name)} · ` : ''}
                  Due {formatDateOnly(String(item.expected_return_date))}
                </div>
              </div>
            ))
          )}
        </div>
        {onOpenOut && (
          <div className="px-4 py-2.5 border-t border-blue-100 bg-white">
            <button
              type="button"
              onClick={onOpenOut}
              className="text-xs font-semibold text-blue-700 hover:underline"
            >
              {isAdmin ? 'View Equipment Out →' : 'View Borrowed Items →'}
            </button>
          </div>
        )}
      </div>

      {/* GREEN ALERT: Equipment Returned */}
      <div className="rounded-lg border border-emerald-200 bg-white overflow-hidden flex flex-col">
        <div className="px-4 py-3 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-emerald-900 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span className="text-xs font-bold uppercase tracking-wide truncate">
              Equipment Returned
            </span>
          </div>
          <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-mono text-xs font-bold tabular-nums shrink-0">
            {returned.length}
          </span>
        </div>
        <div className="p-3.5 flex-1 space-y-2.5 bg-emerald-50/25">
          {returned.length === 0 ? (
            <p className="text-xs text-slate-600 py-2">No equipment returns recorded yet.</p>
          ) : (
            returned.slice(0, 4).map((item) => (
              <div
                key={String(item.id)}
                className="rounded-md border border-emerald-200 bg-white px-3 py-2 text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-emerald-900">
                    {String(item.asset_code)}
                  </span>
                  <span className="font-mono font-semibold text-emerald-700">RETURNED</span>
                </div>
                <div className="font-medium text-slate-900 truncate">
                  {String(item.equipment_name)}
                </div>
                <div className="text-slate-600 truncate tabular-nums">
                  {item.returned_by_name ? `By ${String(item.returned_by_name)} · ` : ''}
                  {formatDateTime(String(item.returned_at))}
                </div>
              </div>
            ))
          )}
        </div>
        {onOpenReturned && (
          <div className="px-4 py-2.5 border-t border-emerald-100 bg-white">
            <button
              type="button"
              onClick={onOpenReturned}
              className="text-xs font-semibold text-emerald-700 hover:underline"
            >
              {isAdmin ? 'View Returns Log →' : 'View Return History →'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
