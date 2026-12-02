import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Laptop,
  Search,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { NotificationsView, ProfileAndSecurityView } from '../components/NotificationsAndProfile';
import { StatusTag, formatDateOnly, formatDateTime } from '../components/StatusText';
import { ApiError, apiFetch } from '../lib/api';
import type { EquipmentCategory, EquipmentModel, UserProfile } from '../types';

export type StaffSection =
  | 'dashboard'
  | 'available'
  | 'request'
  | 'requisitions'
  | 'reservations'
  | 'borrowed'
  | 'history'
  | 'notifications'
  | 'profile'
  | 'password';

export function StaffWorkspace({
  user,
  section,
  onNavigate,
  onUserUpdated,
  onUnreadChange,
}: {
  user: UserProfile;
  section: StaffSection;
  onNavigate: (sec: StaffSection) => void;
  onUserUpdated: (u: UserProfile) => void;
  onUnreadChange: (count: number) => void;
}) {
  const [selectedEquipmentForRequest, setSelectedEquipmentForRequest] = useState<number | null>(null);

  if (section === 'notifications') {
    return <NotificationsView onUnreadChange={onUnreadChange} />;
  }
  if (section === 'profile' || section === 'password') {
    return <ProfileAndSecurityView user={user} onUserUpdated={onUserUpdated} initialTab={section} />;
  }
  if (section === 'available') {
    return (
      <StaffAvailableEquipment
        onRequestEquipment={(eqId) => {
          setSelectedEquipmentForRequest(eqId);
          onNavigate('request');
        }}
      />
    );
  }
  if (section === 'request') {
    return (
      <StaffRequestForm
        user={user}
        preselectedEquipmentId={selectedEquipmentForRequest}
        onSubmitted={() => {
          setSelectedEquipmentForRequest(null);
          onNavigate('requisitions');
        }}
      />
    );
  }
  if (section === 'requisitions') return <StaffRequisitions />;
  if (section === 'reservations') return <StaffReservations />;
  if (section === 'borrowed') return <StaffBorrowedItems />;
  if (section === 'history') return <StaffBorrowingHistory />;

  return <StaffDashboardHome onNavigate={onNavigate} />;
}

function StaffDashboardHome({ onNavigate }: { onNavigate: (sec: StaffSection) => void }) {
  const [data, setData] = useState<{
    stats: { pendingRequisitions: number; activeReservations: number; borrowedCount: number; overdueCount: number };
    borrowedItems: Array<Record<string, unknown>>;
    activeReservations: Array<Record<string, unknown>>;
    recentNotifications: Array<Record<string, unknown>>;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<typeof data>('/api/staff/dashboard')
      .then((res) => setData(res))
      .finally(() => setLoading(false));
  }, []);

  if (loading || !data) {
    return <div className="p-8 text-sm text-slate-500">Loading your equipment dashboard...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Staff Equipment Dashboard</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Track your active requisitions, approved IT reservations, and borrowed hospital equipment.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('request')}
          className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md transition-colors whitespace-nowrap"
        >
          <span>Request Equipment</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">My Pending Requisitions</div>
          <div className="mt-2 text-2xl font-bold text-amber-700 font-mono tabular-nums">{data.stats.pendingRequisitions}</div>
          <button
            type="button"
            onClick={() => onNavigate('requisitions')}
            className="mt-3 text-xs font-medium text-[#0B1F3A] hover:underline"
          >
            View requisitions
          </button>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">My Approved Reservations</div>
          <div className="mt-2 text-2xl font-bold text-emerald-700 font-mono tabular-nums">{data.stats.activeReservations}</div>
          <button
            type="button"
            onClick={() => onNavigate('reservations')}
            className="mt-3 text-xs font-medium text-[#0B1F3A] hover:underline"
          >
            Ready for IT collection
          </button>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">Currently Borrowed</div>
          <div className="mt-2 text-2xl font-bold text-slate-900 font-mono tabular-nums">{data.stats.borrowedCount}</div>
          <button
            type="button"
            onClick={() => onNavigate('borrowed')}
            className="mt-3 text-xs font-medium text-[#0B1F3A] hover:underline"
          >
            View issued items
          </button>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="text-xs font-medium text-slate-500">My Overdue Equipment</div>
          <div className={`mt-2 text-2xl font-bold font-mono tabular-nums ${data.stats.overdueCount > 0 ? 'text-red-700' : 'text-slate-900'}`}>
            {data.stats.overdueCount}
          </div>
          <div className="mt-3 text-xs text-slate-500">
            {data.stats.overdueCount > 0 ? 'Immediate IT return required' : 'All returns on schedule'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Currently Borrowed */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">Equipment Currently Held by You</h3>
            <button
              type="button"
              onClick={() => onNavigate('borrowed')}
              className="text-xs font-medium text-[#0B1F3A] hover:underline"
            >
              View All
            </button>
          </div>
          {data.borrowedItems.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">You currently have no borrowed equipment.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {data.borrowedItems.map((item) => {
                const daysOverdue = Number(item.days_overdue || 0);
                return (
                  <div key={String(item.id)} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-slate-900">
                        {String(item.equipment_name)}{' '}
                        <span className="font-mono text-xs text-slate-500">({String(item.asset_code)})</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        Issued {formatDateOnly(String(item.issued_at))} · Expected return {formatDateOnly(String(item.expected_return_date))}
                      </div>
                    </div>
                    {daysOverdue > 0 ? (
                      <StatusTag status="OVERDUE" customLabel={`${daysOverdue}d Overdue`} />
                    ) : (
                      <StatusTag status="BORROWED" />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Recent Notifications */}
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">Recent Notifications</h3>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-medium text-[#0B1F3A] hover:underline"
            >
              Open Inbox
            </button>
          </div>
          {data.recentNotifications.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500">No notifications yet.</div>
          ) : (
            <div className="divide-y divide-slate-200">
              {data.recentNotifications.map((n) => (
                <div key={String(n.id)} className="py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900">{String(n.title)}</span>
                    <span className="text-xs text-slate-400 tabular-nums shrink-0">{formatDateTime(String(n.created_at))}</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 line-clamp-2">{String(n.message)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StaffAvailableEquipment({ onRequestEquipment }: { onRequestEquipment: (equipmentId: number) => void }) {
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [equipment, setEquipment] = useState<EquipmentModel[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (categoryId) params.set('categoryId', categoryId);
    if (search.trim()) params.set('search', search.trim());
    apiFetch<{ categories: EquipmentCategory[]; equipment: EquipmentModel[] }>(`/api/staff/equipment?${params.toString()}`)
      .then((res) => {
        setCategories(res.categories);
        setEquipment(res.equipment);
      })
      .finally(() => setLoading(false));
  }, [categoryId, search]);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Available IT Equipment Catalog</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Live equipment availability verified directly against IT Department unit custody records.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search equipment name, brand, model, or category..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
          />
        </div>
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
        >
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          Loading IT equipment catalog...
        </div>
      ) : equipment.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
          <Laptop className="w-8 h-8 text-slate-400 mx-auto mb-2" aria-hidden="true" />
          <div className="text-sm font-medium text-slate-900">No equipment found</div>
          <p className="text-xs text-slate-500 mt-1">
            Ask the IT Administrator to register equipment units in inventory or adjust your search filters.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {/* Mobile Touch Cards */}
          <div className="md:hidden divide-y divide-slate-200">
            {equipment.map((eq) => {
              const avail = Number(eq.available_units || 0);
              const busy = Number(eq.reserved_units || 0) + Number(eq.borrowed_units || 0);
              return (
                <div key={eq.id} className="p-4 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 text-sm">{eq.name}</div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {eq.category_name} · {[eq.brand, eq.model].filter(Boolean).join(' ') || 'Standard spec'}
                      </div>
                    </div>
                    {avail > 0 ? (
                      <StatusTag status="AVAILABLE" customLabel={`${avail} Avail`} />
                    ) : (
                      <StatusTag status="DAMAGED" customLabel="Unavailable" />
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 tabular-nums font-mono">
                    <span>Total: {eq.total_units || 0}</span>
                    <span className="text-emerald-700 font-semibold">Available: {avail}</span>
                    <span>In Use: {busy}</span>
                  </div>
                  {avail === 0 && eq.earliest_expected_return && (
                    <div className="text-xs text-slate-500 tabular-nums">
                      Next expected return: {formatDateOnly(eq.earliest_expected_return)}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => onRequestEquipment(eq.id)}
                    className="w-full min-h-[44px] px-4 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md transition-colors"
                  >
                    Request Equipment
                  </button>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4 font-medium">Equipment</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium text-right">Total</th>
                  <th className="py-3 px-4 font-medium text-right">Available</th>
                  <th className="py-3 px-4 font-medium text-right">Reserved / Out</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {equipment.map((eq) => {
                  const avail = Number(eq.available_units || 0);
                  const busy = Number(eq.reserved_units || 0) + Number(eq.borrowed_units || 0);
                  return (
                    <tr key={eq.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{eq.name}</div>
                        <div className="text-xs text-slate-500">
                          {[eq.brand, eq.model].filter(Boolean).join(' · ') || 'Standard hospital specification'}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">{eq.category_name}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{eq.total_units || 0}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-700">{avail}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600">{busy}</td>
                      <td className="py-3 px-4">
                        {avail > 0 ? (
                          <StatusTag status="AVAILABLE" customLabel={`${avail} Available`} />
                        ) : (
                          <div>
                            <StatusTag status="DAMAGED" customLabel="Unavailable" />
                            {eq.earliest_expected_return && (
                              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                                Next return: {formatDateOnly(eq.earliest_expected_return)}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => onRequestEquipment(eq.id)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded transition-colors whitespace-nowrap"
                        >
                          Request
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
    </div>
  );
}

function StaffRequestForm({
  user,
  preselectedEquipmentId,
  onSubmitted,
}: {
  user: UserProfile;
  preselectedEquipmentId: number | null;
  onSubmitted: () => void;
}) {
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [equipmentList, setEquipmentList] = useState<EquipmentModel[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [equipmentId, setEquipmentId] = useState(preselectedEquipmentId ? String(preselectedEquipmentId) : '');
  const [quantity, setQuantity] = useState('1');
  const [purpose, setPurpose] = useState('');
  const today = new Date().toISOString().slice(0, 10);
  const [requiredDate, setRequiredDate] = useState(today);
  const [expectedReturnDate, setExpectedReturnDate] = useState(today);
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [unavailableNotice, setUnavailableNotice] = useState<{ message: string; earliestReturn?: string | null } | null>(null);
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    apiFetch<{ categories: EquipmentCategory[]; equipment: EquipmentModel[] }>('/api/staff/equipment').then((res) => {
      setCategories(res.categories);
      setEquipmentList(res.equipment);
      if (preselectedEquipmentId) {
        const match = res.equipment.find((e) => e.id === preselectedEquipmentId);
        if (match) {
          setCategoryId(String(match.category_id));
          setEquipmentId(String(match.id));
        }
      }
    });
  }, [preselectedEquipmentId]);

  const filteredEquipment = categoryId
    ? equipmentList.filter((e) => String(e.category_id) === categoryId)
    : equipmentList;
  const selectedModel = equipmentList.find((e) => String(e.id) === equipmentId);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setUnavailableNotice(null);
    setSuccessMsg('');
    setSubmitting(true);

    try {
      const res = await apiFetch<{ requisition_number: string }>('/api/staff/requisitions', {
        method: 'POST',
        body: JSON.stringify({
          equipment_id: Number(equipmentId),
          quantity_requested: Number(quantity),
          purpose,
          required_date: requiredDate,
          expected_return_date: expectedReturnDate,
          notes,
        }),
      });
      setSuccessMsg(`Requisition ${res.requisition_number} submitted with status PENDING. IT Department has been notified.`);
      setTimeout(() => onSubmitted(), 900);
    } catch (err) {
      if (err instanceof ApiError && err.data?.unavailable) {
        setUnavailableNotice({
          message: err.message,
          earliestReturn: (err.data.earliestExpectedReturn as string | null) || null,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Unable to submit requisition.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Equipment Requisition Form</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Submit a formal borrowing request. Availability is validated in real time against IT Department custody records.
        </p>
      </div>

      {unavailableNotice && (
        <div className="rounded-lg bg-red-50 border border-red-300 p-5 text-red-900 space-y-2" role="alert">
          <div className="flex items-center gap-2 font-bold text-sm">
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0" aria-hidden="true" />
            <span>Equipment Unavailable</span>
          </div>
          <p className="text-sm whitespace-pre-line leading-relaxed">{unavailableNotice.message}</p>
          {unavailableNotice.earliestReturn && (
            <p className="text-xs font-medium text-red-800 pt-1 tabular-nums">
              Earliest expected return date from current borrower: {formatDateOnly(unavailableNotice.earliestReturn)}
            </p>
          )}
        </div>
      )}

      {error && <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800">{error}</div>}
      {successMsg && (
        <div className="rounded-md bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{successMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-lg p-4 sm:p-6 space-y-5">
        {/* Auto-populated Staff Info */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 bg-slate-50 border border-slate-200 rounded-md p-3.5 sm:p-4 text-xs">
          <div>
            <span className="text-slate-500 block">Requesting Staff</span>
            <span className="font-semibold text-slate-900">{user.full_name}</span>
          </div>
          <div>
            <span className="text-slate-500 block">Staff Number</span>
            <span className="font-mono font-semibold text-slate-900">{user.staff_number}</span>
          </div>
          <div>
            <span className="text-slate-500 block">Department</span>
            <span className="font-semibold text-slate-900">{user.department_name}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Equipment Category</label>
            <select
              value={categoryId}
              onChange={(e) => {
                setCategoryId(e.target.value);
                setEquipmentId('');
              }}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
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
            <label className="block text-xs font-medium text-slate-700 mb-1">Equipment Name</label>
            <select
              required
              value={equipmentId}
              onChange={(e) => {
                setEquipmentId(e.target.value);
                setUnavailableNotice(null);
              }}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
            >
              <option value="">Select equipment...</option>
              {filteredEquipment.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.name} ({eq.available_units || 0} available)
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedModel && (
          <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>
              Catalog: <strong className="text-slate-900">{selectedModel.name}</strong> ·{' '}
              {[selectedModel.brand, selectedModel.model].filter(Boolean).join(' ') || 'Standard'}
            </span>
            <span className="font-mono tabular-nums">
              Available units: <strong>{selectedModel.available_units || 0}</strong>
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Quantity Requested</label>
            <input
              type="number"
              required
              min={1}
              max={50}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-md font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Required Date</label>
            <input
              type="date"
              required
              value={requiredDate}
              onChange={(e) => setRequiredDate(e.target.value)}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Expected Return Date</label>
            <input
              type="date"
              required
              min={requiredDate}
              value={expectedReturnDate}
              onChange={(e) => setExpectedReturnDate(e.target.value)}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Official Purpose of Requisition</label>
          <textarea
            required
            rows={3}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Describe the hospital duty, clinical conference, ward audit, or administrative event..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Additional Notes (Optional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g., Need HDMI adapter or extension cable included if possible"
            className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]"
          />
        </div>

        <div className="pt-2 flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-5 py-2.5 bg-[#0B1F3A] hover:bg-[#14325B] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
          >
            {submitting ? 'Submitting Requisition...' : 'Submit Requisition'}
          </button>
        </div>
      </form>
    </div>
  );
}

function StaffRequisitions() {
  const [requisitions, setRequisitions] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ requisitions: Array<Record<string, unknown>> }>('/api/staff/requisitions')
      .then((res) => setRequisitions(res.requisitions))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Requisitions</h2>
        <p className="text-sm text-slate-600 mt-0.5">Track approval status and IT review notes for your submitted requests.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading requisitions...</div>
        ) : requisitions.length === 0 ? (
          <div className="p-10 text-center">
            <ClipboardList className="w-8 h-8 text-slate-400 mx-auto mb-2" aria-hidden="true" />
            <div className="text-sm font-medium text-slate-900">No requisitions submitted</div>
            <p className="text-xs text-slate-500 mt-1">Submitted equipment requests will appear here.</p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200">
              {requisitions.map((r) => {
                const items = (r.items as Array<Record<string, unknown>>) || [];
                return (
                  <div key={String(r.id)} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">{String(r.requisition_number)}</span>
                      <StatusTag status={String(r.status)} />
                    </div>
                    <div className="space-y-0.5">
                      {items.map((it) => (
                        <div key={String(it.id)} className="text-sm font-semibold text-slate-900">
                          {String(it.quantity_requested)}x {String(it.equipment_name)}
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-slate-600">{String(r.purpose)}</p>
                    <div className="text-xs text-slate-500 tabular-nums flex flex-wrap gap-x-3 gap-y-1">
                      <span>Need: {formatDateOnly(String(r.required_date))}</span>
                      <span>Return: {formatDateOnly(String(r.expected_return_date))}</span>
                    </div>
                    <div className="text-xs text-slate-600 pt-1">
                      {r.rejection_reason ? (
                        <span className="text-red-700 font-medium">Reason: {String(r.rejection_reason)}</span>
                      ) : r.reviewed_by_name ? (
                        <span>Reviewed by {String(r.reviewed_by_name)}</span>
                      ) : (
                        <span className="text-slate-400">Awaiting IT review</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Requisition #</th>
                    <th className="py-3 px-4 font-medium">Equipment Requested</th>
                    <th className="py-3 px-4 font-medium">Purpose</th>
                    <th className="py-3 px-4 font-medium">Dates</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium">Review Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {requisitions.map((r) => {
                    const items = (r.items as Array<Record<string, unknown>>) || [];
                    return (
                      <tr key={String(r.id)} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 whitespace-nowrap">
                          {String(r.requisition_number)}
                        </td>
                        <td className="py-3 px-4">
                          {items.map((it) => (
                            <div key={String(it.id)} className="text-slate-900 font-medium">
                              {String(it.quantity_requested)}x {String(it.equipment_name)}
                            </div>
                          ))}
                        </td>
                        <td className="py-3 px-4 text-slate-600 max-w-xs">{String(r.purpose)}</td>
                        <td className="py-3 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          <div>Need: {formatDateOnly(String(r.required_date))}</div>
                          <div>Return: {formatDateOnly(String(r.expected_return_date))}</div>
                        </td>
                        <td className="py-3 px-4">
                          <StatusTag status={String(r.status)} />
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {r.rejection_reason ? (
                            <span className="text-red-700">{String(r.rejection_reason)}</span>
                          ) : r.reviewed_by_name ? (
                            <span>Reviewed by {String(r.reviewed_by_name)}</span>
                          ) : (
                            'Awaiting IT review'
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

function StaffReservations() {
  const [reservations, setReservations] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ reservations: Array<Record<string, unknown>> }>('/api/staff/reservations')
      .then((res) => setReservations(res.reservations))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Approved Reservations</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Units allocated to your approved requisitions. Collect from the IT Department before the collection deadline.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading reservations...</div>
        ) : reservations.length === 0 ? (
          <div className="p-10 text-center">
            <Clock className="w-8 h-8 text-slate-400 mx-auto mb-2" aria-hidden="true" />
            <div className="text-sm font-medium text-slate-900">No reservations found</div>
            <p className="text-xs text-slate-500 mt-1">Once IT approves a requisition, allocated unit codes appear here.</p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200">
              {reservations.map((resv) => (
                <div key={String(resv.id)} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-bold text-slate-900">{String(resv.asset_code)}</span>
                      <div className="font-semibold text-sm text-slate-900 mt-0.5">{String(resv.equipment_name)}</div>
                      <div className="text-xs text-slate-500">{String(resv.category_name)}</div>
                    </div>
                    <StatusTag status={String(resv.status)} />
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums space-y-0.5">
                    <div>Requisition: <span className="font-mono">{String(resv.requisition_number)}</span></div>
                    <div>Collect before: {formatDateTime(String(resv.expires_at))}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Asset Code</th>
                    <th className="py-3 px-4 font-medium">Equipment</th>
                    <th className="py-3 px-4 font-medium">Requisition #</th>
                    <th className="py-3 px-4 font-medium">Collection Deadline</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {reservations.map((resv) => (
                    <tr key={String(resv.id)} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900">{String(resv.asset_code)}</td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{String(resv.equipment_name)}</div>
                        <div className="text-xs text-slate-500">{String(resv.category_name)}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700">{String(resv.requisition_number)}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">{formatDateTime(String(resv.expires_at))}</td>
                      <td className="py-3 px-4">
                        <StatusTag status={String(resv.status)} />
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

function StaffBorrowedItems() {
  const [borrowed, setBorrowed] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ borrowed: Array<Record<string, unknown>> }>('/api/staff/borrowed')
      .then((res) => setBorrowed(res.borrowed))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Currently Borrowed Equipment</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Return equipment directly to an authorized IT Officer so your custody record can be formally closed.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading borrowed items...</div>
        ) : borrowed.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">You have no outstanding borrowed equipment.</div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200">
              {borrowed.map((b) => {
                const daysOverdue = Number(b.days_overdue || 0);
                return (
                  <div key={String(b.id)} className="p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold text-slate-900">{String(b.asset_code)}</span>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <span className="font-mono text-xs text-slate-500">{String(b.issuance_number)}</span>
                        <div className="font-semibold text-sm text-slate-900 mt-0.5">{String(b.equipment_name)}</div>
                      </div>
                      {daysOverdue > 0 ? (
                        <StatusTag status="OVERDUE" customLabel={`${daysOverdue}d Overdue`} />
                      ) : (
                        <StatusTag status="BORROWED" />
                      )}
                    </div>
                    {Boolean(b.accessories_handed_over) && (
                      <div className="text-xs text-slate-500">Accessories: {String(b.accessories_handed_over)}</div>
                    )}
                    <div className="text-xs text-slate-600 tabular-nums space-y-0.5">
                      <div>Issued: {formatDateTime(String(b.issued_at))}</div>
                      <div className="font-medium text-slate-900">Expected Return: {formatDateOnly(String(b.expected_return_date))}</div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Issuance #</th>
                    <th className="py-3 px-4 font-medium">Asset Code</th>
                    <th className="py-3 px-4 font-medium">Equipment</th>
                    <th className="py-3 px-4 font-medium">Issued Date</th>
                    <th className="py-3 px-4 font-medium">Expected Return</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {borrowed.map((b) => {
                    const daysOverdue = Number(b.days_overdue || 0);
                    return (
                      <tr key={String(b.id)} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono text-xs text-slate-700">{String(b.issuance_number)}</td>
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">{String(b.asset_code)}</td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{String(b.equipment_name)}</div>
                          {Boolean(b.accessories_handed_over) && (
                            <div className="text-xs text-slate-500">Accessories: {String(b.accessories_handed_over)}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">{formatDateTime(String(b.issued_at))}</td>
                        <td className="py-3 px-4 text-xs font-medium text-slate-900 tabular-nums">
                          {formatDateOnly(String(b.expected_return_date))}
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

function StaffBorrowingHistory() {
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ history: Array<Record<string, unknown>> }>('/api/staff/history')
      .then((res) => setHistory(res.history))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Borrowing History</h2>
        <p className="text-sm text-slate-600 mt-0.5">Complete personal issuance and IT return verification log.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading borrowing history...</div>
        ) : history.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">No historical borrowing records yet.</div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200">
              {history.map((h) => (
                <div key={String(h.id)} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs font-bold text-slate-900">{String(h.asset_code)}</span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-mono text-xs text-slate-500">{String(h.issuance_number)}</span>
                      <div className="font-semibold text-sm text-slate-900 mt-0.5">{String(h.equipment_name)}</div>
                    </div>
                    <StatusTag status={String(h.status)} />
                  </div>
                  <div className="text-xs text-slate-600 tabular-nums flex flex-wrap gap-x-3 gap-y-1">
                    <span>Issued: {formatDateOnly(String(h.issued_at))}</span>
                    <span>Returned: {h.returned_at ? formatDateOnly(String(h.returned_at)) : '—'}</span>
                  </div>
                  {Boolean(h.condition_on_return) && (
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <span>Condition:</span>
                      <StatusTag status={String(h.condition_on_return)} />
                    </div>
                  )}
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-medium">Issuance #</th>
                    <th className="py-3 px-4 font-medium">Asset Code</th>
                    <th className="py-3 px-4 font-medium">Equipment</th>
                    <th className="py-3 px-4 font-medium">Issued</th>
                    <th className="py-3 px-4 font-medium">Returned</th>
                    <th className="py-3 px-4 font-medium">Condition</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {history.map((h) => (
                    <tr key={String(h.id)} className="hover:bg-slate-50">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700">{String(h.issuance_number)}</td>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-900">{String(h.asset_code)}</td>
                      <td className="py-3 px-4 font-medium text-slate-900">{String(h.equipment_name)}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">{formatDateOnly(String(h.issued_at))}</td>
                      <td className="py-3 px-4 text-xs text-slate-600 tabular-nums">
                        {h.returned_at ? formatDateOnly(String(h.returned_at)) : '—'}
                      </td>
                      <td className="py-3 px-4">
                        {h.condition_on_return ? <StatusTag status={String(h.condition_on_return)} /> : '—'}
                      </td>
                      <td className="py-3 px-4">
                        <StatusTag status={String(h.status)} />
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
