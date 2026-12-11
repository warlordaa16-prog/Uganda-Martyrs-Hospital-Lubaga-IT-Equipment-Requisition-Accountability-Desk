import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Clock,
  Laptop,
  Layers,
  Search,
  Zap,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { EquipmentAlertsPanel, type EquipmentAlertsPayload } from '../components/EquipmentAlertsPanel';
import { NotificationsView, ProfileAndSecurityView } from '../components/NotificationsAndProfile';
import { StatusTag, formatDateOnly, formatDateTime, formatWaitDuration } from '../components/StatusText';
import { ApiError, apiFetch } from '../lib/api';
import type { CategoryStockItem, EquipmentCategory, EquipmentModel, UserProfile } from '../types';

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
  const [selectedCategoryForRequest, setSelectedCategoryForRequest] = useState<number | null>(null);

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
          setSelectedCategoryForRequest(null);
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
        preselectedCategoryId={selectedCategoryForRequest}
        onSubmitted={() => {
          setSelectedEquipmentForRequest(null);
          setSelectedCategoryForRequest(null);
          onNavigate('requisitions');
        }}
      />
    );
  }
  if (section === 'requisitions') return <StaffRequisitions />;
  if (section === 'reservations') return <StaffReservations />;
  if (section === 'borrowed') return <StaffBorrowedItems />;
  if (section === 'history') return <StaffBorrowingHistory />;

  return (
    <StaffDashboardHome
      onNavigate={onNavigate}
      onBookCategory={(catId) => {
        setSelectedEquipmentForRequest(null);
        setSelectedCategoryForRequest(catId);
        onNavigate('request');
      }}
    />
  );
}

function StaffDashboardHome({
  onNavigate,
  onBookCategory,
}: {
  onNavigate: (sec: StaffSection) => void;
  onBookCategory: (categoryId: number) => void;
}) {
  const [data, setData] = useState<{
    stats: {
      pendingRequisitions: number;
      activeReservations: number;
      borrowedCount: number;
      overdueCount: number;
      delayedApprovalCount?: number;
      returnedCount?: number;
    };
    approvalAlertHours?: number;
    alerts?: EquipmentAlertsPayload;
    categoryStock?: CategoryStockItem[];
    borrowedItems: Array<Record<string, unknown>>;
    activeReservations: Array<Record<string, unknown>>;
    recentRequisitions?: Array<Record<string, unknown>>;
    recentHistory?: Array<Record<string, unknown>>;
    recentNotifications: Array<Record<string, unknown>>;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  async function loadDashboard() {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiFetch<typeof data>('/api/staff/dashboard');
      setData(res);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load equipment dashboard.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadDashboard();
  }, []);

  if (loadError && !data) {
    return (
      <div className="bg-white border border-red-200 rounded-lg p-6 space-y-3">
        <div className="text-sm font-semibold text-red-800">{loadError}</div>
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
    return <div className="p-8 text-sm text-slate-500">Loading your equipment dashboard...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Staff Equipment Dashboard</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            View live item categories in stock, book equipment for immediate or scheduled use, and track active loans.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('request')}
          className="w-full sm:w-auto min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-md transition-colors whitespace-nowrap"
        >
          <span>Book for Item</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {/* Color-Coded Alerts Panel (Red: Waited Too Long, Blue: Out, Green: Returned) */}
      <EquipmentAlertsPanel
        alerts={data.alerts}
        approvalAlertHours={data.approvalAlertHours}
        isAdmin={false}
        onOpenDelayedApprovals={() => onNavigate('requisitions')}
        onOpenOut={() => onNavigate('borrowed')}
        onOpenReturned={() => onNavigate('history')}
      />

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
          <div className="text-xs font-medium text-slate-500">Out (Currently Borrowed)</div>
          <div className="mt-2 text-2xl font-bold text-blue-700 font-mono tabular-nums">{data.stats.borrowedCount}</div>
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

      {/* Item Categories in Stock */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-[#2563EB]" aria-hidden="true" />
              <span>Item Categories in Stock</span>
            </h3>
            <p className="text-xs text-slate-500">Tap any category card to book equipment directly.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('available')}
            className="text-xs font-semibold text-[#2563EB] hover:underline"
          >
            Browse Full Catalog
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {(data.categoryStock || []).map((cat) => {
            const avail = Number(cat.available_units || 0);
            const total = Number(cat.total_units || 0);
            const borrowed = Number(cat.borrowed_units || 0);
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onBookCategory(cat.id)}
                className="text-left bg-white border border-slate-200 hover:border-[#2563EB] rounded-lg p-4 transition-all shadow-2xs hover:shadow-sm group"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-[#2563EB] bg-indigo-50 px-2 py-0.5 rounded">
                    {cat.code_prefix}
                  </span>
                  <span
                    className={`font-mono text-xs font-bold tabular-nums ${
                      avail > 0 ? 'text-emerald-700' : 'text-slate-400'
                    }`}
                  >
                    {avail} Avail
                  </span>
                </div>
                <div className="mt-2.5 text-sm font-bold text-slate-900 group-hover:text-[#2563EB] transition-colors truncate">
                  {cat.name}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                  Stock: {total} · Borrowed: {borrowed}
                </div>
              </button>
            );
          })}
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

      {/* Active Reservations Ready for Collection */}
      {data.activeReservations.length > 0 && (
        <div className="bg-white border border-emerald-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-emerald-50/70 border-b border-emerald-200 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-emerald-950">Approved Reservations Ready for Collection</h3>
            <button
              type="button"
              onClick={() => onNavigate('reservations')}
              className="text-xs font-semibold text-emerald-800 hover:underline"
            >
              View Reservations
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {data.activeReservations.map((resv) => (
              <div key={String(resv.id)} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {String(resv.equipment_name)}{' '}
                    <span className="font-mono text-xs text-slate-500">({String(resv.asset_code)})</span>
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                    Req {String(resv.requisition_number)} · Collect before {formatDateTime(String(resv.expires_at))}
                  </div>
                </div>
                <StatusTag status={String(resv.status)} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* My Recent Bookings & Past Entries */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">My Bookings &amp; Past Entries</h3>
            <p className="text-xs text-slate-500">All submitted equipment requests and their current status.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('requisitions')}
            className="text-xs font-medium text-[#0B1F3A] hover:underline"
          >
            View All Bookings
          </button>
        </div>
        {(data.recentRequisitions || []).length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-500">No bookings submitted yet.</div>
        ) : (
          <div className="divide-y divide-slate-200">
            {(data.recentRequisitions || []).map((r) => {
              const isDelayed = Boolean(r.approval_delayed);
              const waitingHours = Number(r.waiting_hours || 0);
              return (
                <div
                  key={String(r.id)}
                  className={`px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                    isDelayed ? 'bg-red-50/40' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">{String(r.requisition_number)}</span>
                      <span className="text-sm font-medium text-slate-900">{String(r.items_summary || 'Equipment Request')}</span>
                    </div>
                    <div className="text-xs text-slate-600 mt-0.5 truncate">{String(r.purpose)}</div>
                    <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                      Need: {formatDateOnly(String(r.required_date))} · Return: {formatDateOnly(String(r.expected_return_date))}
                      {r.rejection_reason ? ` · Note: ${String(r.rejection_reason)}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <StatusTag status={String(r.status)} />
                    {isDelayed && (
                      <StatusTag status="APPROVAL_DELAYED" customLabel={`Waited ${formatWaitDuration(waitingHours)}`} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Borrowing & Return History */}
      {(data.recentHistory || []).length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Recent Borrowing &amp; Return History</h3>
              <p className="text-xs text-slate-500">Past equipment issuances and verified returns.</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-medium text-[#0B1F3A] hover:underline"
            >
              Full History
            </button>
          </div>
          <div className="divide-y divide-slate-200">
            {(data.recentHistory || []).map((h) => (
              <div key={String(h.id)} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-slate-900">
                    {String(h.equipment_name)}{' '}
                    <span className="font-mono text-xs text-slate-500">({String(h.asset_code)})</span>
                  </div>
                  <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                    {String(h.issuance_number)} · Issued {formatDateTime(String(h.issued_at))}
                    {h.returned_at ? ` · Returned ${formatDateTime(String(h.returned_at))}` : ''}
                  </div>
                </div>
                <StatusTag status={String(h.status)} />
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function StaffAvailableEquipment({ onRequestEquipment }: { onRequestEquipment: (equipmentId: number) => void }) {
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [equipment, setEquipment] = useState<EquipmentModel[]>([]);
  const [categoryId, setCategoryId] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  async function loadEquipment() {
    setLoading(true);
    setLoadError('');
    try {
      const params = new URLSearchParams();
      if (categoryId) params.set('categoryId', categoryId);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiFetch<{ categories: EquipmentCategory[]; equipment: EquipmentModel[] }>(
        `/api/staff/equipment?${params.toString()}`
      );
      setCategories(res.categories);
      setEquipment(res.equipment);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load IT equipment catalog.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadEquipment();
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

      {loadError ? (
        <div className="bg-white border border-red-200 rounded-lg p-6 flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm text-red-800">{loadError}</span>
          <button
            type="button"
            onClick={() => void loadEquipment()}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#14325B] rounded-md shrink-0"
          >
            Retry
          </button>
        </div>
      ) : loading ? (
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
  preselectedCategoryId,
  onSubmitted,
}: {
  user: UserProfile;
  preselectedEquipmentId: number | null;
  preselectedCategoryId: number | null;
  onSubmitted: () => void;
}) {
  const [categories, setCategories] = useState<EquipmentCategory[]>([]);
  const [equipmentList, setEquipmentList] = useState<EquipmentModel[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [categoryId, setCategoryId] = useState(preselectedCategoryId ? String(preselectedCategoryId) : '');
  const [equipmentId, setEquipmentId] = useState(preselectedEquipmentId ? String(preselectedEquipmentId) : '');
  const [quantity, setQuantity] = useState('1');
  const [purpose, setPurpose] = useState('');
  const [bookingMode, setBookingMode] = useState<'NOW' | 'SCHEDULED'>('NOW');
  const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const tomorrowLocal = new Date(Date.now() + 24 * 3600000 - new Date().getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
  const [scheduledAt, setScheduledAt] = useState(nowLocal);
  const [expectedReturnAt, setExpectedReturnAt] = useState(tomorrowLocal);
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [unavailableNotice, setUnavailableNotice] = useState<{ message: string; earliestReturn?: string | null } | null>(null);
  const [successMsg, setSuccessMsg] = useState('');

  async function loadCatalog() {
    setLoadingCatalog(true);
    setError('');
    try {
      const res = await apiFetch<{ categories: EquipmentCategory[]; equipment: EquipmentModel[] }>('/api/staff/equipment');
      setCategories(res.categories);
      setEquipmentList(res.equipment);
      if (preselectedEquipmentId) {
        const match = res.equipment.find((e) => e.id === preselectedEquipmentId);
        if (match) {
          setCategoryId(String(match.category_id));
          setEquipmentId(String(match.id));
        }
      } else if (preselectedCategoryId) {
        setCategoryId(String(preselectedCategoryId));
        const firstInCat = res.equipment.find((e) => e.category_id === preselectedCategoryId);
        if (firstInCat) setEquipmentId(String(firstInCat.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load equipment catalog.');
    } finally {
      setLoadingCatalog(false);
    }
  }

  useEffect(() => {
    void loadCatalog();
  }, [preselectedEquipmentId, preselectedCategoryId]);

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
      const effectiveStart = bookingMode === 'SCHEDULED' ? scheduledAt : nowLocal;
      const requiredDate = effectiveStart.slice(0, 10);
      const returnDate = expectedReturnAt ? expectedReturnAt.slice(0, 10) : requiredDate;

      const res = await apiFetch<{ requisition_number: string }>('/api/staff/requisitions', {
        method: 'POST',
        body: JSON.stringify({
          equipment_id: Number(equipmentId),
          quantity_requested: Number(quantity),
          purpose,
          booking_mode: bookingMode,
          scheduled_at: effectiveStart,
          expected_return_at: expectedReturnAt,
          required_date: requiredDate,
          expected_return_date: returnDate,
          notes,
        }),
      });
      setSuccessMsg(
        `Booking ${res.requisition_number} submitted (${bookingMode === 'SCHEDULED' ? 'Scheduled' : 'Book Now'}). Email & SMS notifications dispatched to ictsupport@lubagahospital.org.`
      );
      setTimeout(() => onSubmitted(), 1100);
    } catch (err) {
      if (err instanceof ApiError && err.data?.unavailable) {
        setUnavailableNotice({
          message: err.message,
          earliestReturn: (err.data.earliestExpectedReturn as string | null) || null,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Unable to submit booking request.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">Book for Item</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Select an item category and item, describe your purpose, and book immediately or schedule via calendar date &amp; time.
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

      {error && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          {equipmentList.length === 0 && (
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      )}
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
            <span className="text-slate-500 block">Service Element / Dept</span>
            <span className="font-semibold text-slate-900">{user.department_name}</span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Item Category</label>
            <select
              value={categoryId}
              disabled={loadingCatalog}
              onChange={(e) => {
                const nextCat = e.target.value;
                setCategoryId(nextCat);
                const matches = nextCat
                  ? equipmentList.filter((item) => String(item.category_id) === nextCat)
                  : equipmentList;
                setEquipmentId(matches.length === 1 ? String(matches[0].id) : '');
              }}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            >
              <option value="">All Categories ({equipmentList.length} items)</option>
              {categories.map((c) => {
                const catCount = equipmentList.filter((item) => item.category_id === c.id).length;
                return (
                  <option key={c.id} value={c.id}>
                    {c.name} ({catCount})
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Item</label>
            <select
              required
              disabled={loadingCatalog || filteredEquipment.length === 0}
              value={equipmentId}
              onChange={(e) => {
                setEquipmentId(e.target.value);
                setUnavailableNotice(null);
              }}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#2563EB] disabled:bg-slate-50 disabled:text-slate-500"
            >
              <option value="">
                {loadingCatalog
                  ? 'Loading equipment items...'
                  : filteredEquipment.length === 0
                    ? 'No items available in this category'
                    : 'Select item...'}
              </option>
              {filteredEquipment.map((eq) => (
                <option key={eq.id} value={eq.id}>
                  {eq.name} ({eq.available_units || 0} available)
                </option>
              ))}
            </select>
            {!loadingCatalog && filteredEquipment.length === 0 && (
              <p className="mt-1 text-[11px] text-amber-700">
                No catalog items exist in this category yet. Select &ldquo;All Categories&rdquo; or ask IT Admin to register items.
              </p>
            )}
          </div>
        </div>

        {/* Item Description Panel */}
        {selectedModel && (
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-4 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-900">
                {selectedModel.name}{' '}
                {[selectedModel.brand, selectedModel.model].filter(Boolean).length > 0 &&
                  `(${[selectedModel.brand, selectedModel.model].filter(Boolean).join(' ')})`}
              </span>
              <span
                className={`font-mono text-xs font-bold tabular-nums px-2 py-0.5 rounded ${
                  Number(selectedModel.available_units || 0) > 0
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-800'
                }`}
              >
                {selectedModel.available_units || 0} in stock
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              <strong className="text-slate-700">Item Description:</strong>{' '}
              {selectedModel.description || `${selectedModel.category_name} equipment ready for hospital deployment.`}
            </p>
          </div>
        )}

        {/* Book Now OR Schedule Toggle */}
        <div className="space-y-3">
          <label className="block text-xs font-semibold text-slate-700">Booking Option</label>
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg border border-slate-200">
            <button
              type="button"
              onClick={() => setBookingMode('NOW')}
              className={`min-h-[44px] sm:min-h-[40px] flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${
                bookingMode === 'NOW' ? 'bg-[#0B0B14] text-white shadow-sm' : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Book Now (Immediate)</span>
            </button>
            <button
              type="button"
              onClick={() => setBookingMode('SCHEDULED')}
              className={`min-h-[44px] sm:min-h-[40px] flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-md transition-colors ${
                bookingMode === 'SCHEDULED'
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Schedule (Date &amp; Time)</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Quantity</label>
            <input
              type="number"
              required
              min={1}
              max={50}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>
          {bookingMode === 'SCHEDULED' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Scheduled Date &amp; Time</label>
              <input
                type="datetime-local"
                required
                value={scheduledAt}
                onChange={(e) => setScheduledAt(e.target.value)}
                className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
              />
            </div>
          )}
          <div className={bookingMode === 'NOW' ? 'sm:col-span-2' : ''}>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Expected Return Date &amp; Time</label>
            <input
              type="datetime-local"
              required
              min={bookingMode === 'SCHEDULED' ? scheduledAt : nowLocal}
              value={expectedReturnAt}
              onChange={(e) => setExpectedReturnAt(e.target.value)}
              className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Purpose</label>
          <textarea
            required
            rows={3}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Describe the hospital duty, clinical conference, ward round, or administrative event..."
            className="w-full px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">Additional Notes (Optional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g., Need HDMI adapter or extension cable included if possible"
            className="w-full min-h-[44px] sm:min-h-0 px-3 py-2 text-sm text-slate-900 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
          />
        </div>

        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
          <span className="text-xs text-slate-500">
            Submitting dispatches Email &amp; SMS alert to <strong className="text-slate-700">ictsupport@lubagahospital.org</strong>.
          </span>
          <button
            type="submit"
            disabled={submitting}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-0 px-5 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-50"
          >
            {submitting
              ? 'Submitting Booking...'
              : bookingMode === 'SCHEDULED'
                ? 'Submit Scheduled Booking'
                : 'Submit Book Now Request'}
          </button>
        </div>
      </form>
    </div>
  );
}

function StaffRequisitions() {
  const [requisitions, setRequisitions] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  async function loadRequisitions() {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiFetch<{ requisitions: Array<Record<string, unknown>> }>('/api/staff/requisitions');
      setRequisitions(res.requisitions);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load requisitions.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRequisitions();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Requisitions</h2>
        <p className="text-sm text-slate-600 mt-0.5">Track approval status and IT review notes for your submitted requests.</p>
      </div>

      {loadError && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadRequisitions()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {(!loadError || requisitions.length > 0) && (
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
                const isDelayed = Boolean(r.approval_delayed);
                const waitingHours = Number(r.waiting_hours || 0);
                return (
                  <div key={String(r.id)} className={`p-4 space-y-2.5 ${isDelayed ? 'bg-red-50/40' : ''}`}>
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">{String(r.requisition_number)}</span>
                      <div className="flex flex-col items-end gap-1">
                        <StatusTag status={String(r.status)} />
                        {isDelayed && (
                          <StatusTag status="APPROVAL_DELAYED" customLabel={`Waited ${formatWaitDuration(waitingHours)}`} />
                        )}
                      </div>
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
                    const isDelayed = Boolean(r.approval_delayed);
                    const waitingHours = Number(r.waiting_hours || 0);
                    return (
                      <tr key={String(r.id)} className={isDelayed ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-slate-50'}>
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
                          <div className="flex flex-col items-start gap-1">
                            <StatusTag status={String(r.status)} />
                            {isDelayed && (
                              <StatusTag status="APPROVAL_DELAYED" customLabel={`Waited ${formatWaitDuration(waitingHours)}`} />
                            )}
                          </div>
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
      )}
    </div>
  );
}

function StaffReservations() {
  const [reservations, setReservations] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  async function loadReservations() {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiFetch<{ reservations: Array<Record<string, unknown>> }>('/api/staff/reservations');
      setReservations(res.reservations);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load reservations.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadReservations();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Approved Reservations</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Units allocated to your approved requisitions. Collect from the IT Department before the collection deadline.
        </p>
      </div>

      {loadError && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadReservations()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {(!loadError || reservations.length > 0) && (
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
      )}
    </div>
  );
}

function StaffBorrowedItems() {
  const [borrowed, setBorrowed] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  async function loadBorrowed() {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiFetch<{ borrowed: Array<Record<string, unknown>> }>('/api/staff/borrowed');
      setBorrowed(res.borrowed);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load borrowed items.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadBorrowed();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Currently Borrowed Equipment</h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Return equipment directly to an authorized IT Officer so your custody record can be formally closed.
        </p>
      </div>

      {loadError && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadBorrowed()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {(!loadError || borrowed.length > 0) && (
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
      )}
    </div>
  );
}

function StaffBorrowingHistory() {
  const [history, setHistory] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  async function loadHistory() {
    setLoading(true);
    setLoadError('');
    try {
      const res = await apiFetch<{ history: Array<Record<string, unknown>> }>('/api/staff/history');
      setHistory(res.history);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load borrowing history.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadHistory();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">My Borrowing History</h2>
        <p className="text-sm text-slate-600 mt-0.5">Complete personal issuance and IT return verification log.</p>
      </div>

      {loadError && (
        <div className="rounded-md bg-red-50 border border-red-200 p-3 text-sm text-red-800 flex flex-wrap items-center justify-between gap-3">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="px-3 py-1 bg-white border border-red-300 rounded text-xs font-semibold text-red-800 hover:bg-red-100 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {(!loadError || history.length > 0) && (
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
      )}
    </div>
  );
}
