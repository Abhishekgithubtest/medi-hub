import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  LogOut,
  Map as MapIcon,
  RefreshCw,
  Search,
  Sparkles,
  Stethoscope,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch, useRealtimeSocket } from '../../lib/api';
import type { EnrichedBooking, Laboratory } from '../../types/medihome';
import { NotificationBell } from '../common/NotificationDrawer';
import { MedicalDisclaimerFooter, StatusText } from '../common/StatusDisplay';
import { type MapMarkerItem, MediHomeMap } from '../maps/MediHomeMap';

interface OpsOverview {
  kpis: {
    totalBookings: number;
    newBookings: number;
    unassignedBookings: number;
    assignedBookings: number;
    activeCollections: number;
    samplesAwaitingLab: number;
    samplesUnderTesting: number;
    reportsPendingUpload: number;
    completedBookings: number;
    cancelledBookings: number;
  };
  bookings: EnrichedBooking[];
  technicians: {
    id: number;
    employeeCode: string;
    fullName: string;
    mobileNumber: string;
    verificationStatus: string;
    isAvailable: boolean;
    skills: string[];
    activeWorkload: number;
    maxConcurrentJobs: number;
    assignedJobsCount: number;
    currentLat: number | null;
    currentLng: number | null;
    lastLocationAt: string | null;
  }[];
  laboratories: Laboratory[];
  alerts: {
    id: string;
    severity: 'high' | 'medium' | 'info';
    category: string;
    bookingId: number;
    bookingCode: string;
    message: string;
  }[];
}

interface RankedCandidate {
  technician: {
    id: number;
    employeeCode: string;
    fullName: string;
    mobileNumber: string;
    isAvailable: boolean;
    activeWorkload: number;
    maxConcurrentJobs: number;
    skills: string[];
    assignedLaboratoryId: number | null;
  };
  score: number;
  distanceKm: number;
  estimatedEtaMinutes: number;
  eligible: boolean;
  reasons: string[];
}

type OpsSection = 'overview' | 'bookings' | 'map' | 'technicians';

export const OperationsPortal: React.FC<{ onBackToAdmin?: () => void }> = ({ onBackToAdmin }) => {
  const { user, logout } = useAuth();
  const [section, setSection] = useState<OpsSection>('overview');
  const [data, setData] = useState<OpsOverview | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');

  // Map layer toggles
  const [showTechLayer, setShowTechLayer] = useState(true);
  const [showBookingLayer, setShowBookingLayer] = useState(true);
  const [showLabLayer, setShowLabLayer] = useState(true);

  // Assign / Auto-suggest modal
  const [assignModal, setAssignModal] = useState<{
    booking: EnrichedBooking;
    candidates: RankedCandidate[];
    loading: boolean;
    selectedLabId: number | null;
  } | null>(null);

  // Reschedule modal
  const [rescheduleModal, setRescheduleModal] = useState<{
    booking: EnrichedBooking;
    date: string;
    slot: string;
  } | null>(null);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner(null), 5000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch<OpsOverview>('/operations/overview');
      setData(res);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to load operations overview.');
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useRealtimeSocket({
    userId: user?.id,
    role: user?.role,
    onEvent: (ev) => {
      if (['booking:updated', 'sample:updated', 'tech:location'].includes(ev.type)) {
        loadOverview();
      }
    },
  });

  const openAssignModal = async (booking: EnrichedBooking) => {
    setAssignModal({
      booking,
      candidates: [],
      loading: true,
      selectedLabId: booking.assignedLaboratoryId ?? data?.laboratories[0]?.id ?? null,
    });
    try {
      const res = await apiFetch<{ candidates: RankedCandidate[] }>(
        `/operations/bookings/${booking.id}/suggest-technicians`
      );
      setAssignModal((prev) =>
        prev ? { ...prev, candidates: res.candidates, loading: false } : null
      );
    } catch (err) {
      setAssignModal(null);
      showToast('err', err instanceof Error ? err.message : 'Unable to fetch suggestions.');
    }
  };

  const confirmAssignment = async (
    technicianId: number,
    mode: 'auto_confirmed' | 'manual',
    suitabilityScore?: number
  ) => {
    if (!assignModal) return;
    try {
      await apiFetch(`/operations/bookings/${assignModal.booking.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({
          technicianId,
          assignmentMode: mode,
          suitabilityScore,
          laboratoryId: assignModal.selectedLabId,
        }),
      });
      setAssignModal(null);
      await loadOverview();
      showToast('ok', `Phlebotomist assigned to ${assignModal.booking.bookingCode}.`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Assignment failed.');
    }
  };

  const handleRescheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleModal) return;
    try {
      await apiFetch(`/operations/bookings/${rescheduleModal.booking.id}/reschedule`, {
        method: 'PUT',
        body: JSON.stringify({
          scheduledDate: rescheduleModal.date,
          scheduledSlot: rescheduleModal.slot,
        }),
      });
      setRescheduleModal(null);
      await loadOverview();
      showToast('ok', 'Booking rescheduled and patient notified.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to reschedule.');
    }
  };

  const handleCancelBooking = async (booking: EnrichedBooking) => {
    try {
      await apiFetch(`/operations/bookings/${booking.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by Operations dispatch team' }),
      });
      await loadOverview();
      showToast('ok', `Booking ${booking.bookingCode} cancelled.`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  const filteredBookings = useMemo(() => {
    const list = data?.bookings || [];
    const q = search.trim().toLowerCase();
    return list.filter((b) => {
      const statusOk =
        statusFilter === 'all' ||
        (statusFilter === 'unassigned'
          ? !b.assignedTechnicianId && b.status === 'booking_confirmed'
          : b.status === statusFilter);
      const dateOk = !dateFilter || b.scheduledDate === dateFilter;
      const qOk =
        !q ||
        b.bookingCode.toLowerCase().includes(q) ||
        b.patientDisplayName.toLowerCase().includes(q) ||
        (b.patientContact || '').toLowerCase().includes(q) ||
        (b.technician?.fullName || '').toLowerCase().includes(q);
      return statusOk && dateOk && qOk;
    });
  }, [data, search, statusFilter, dateFilter]);

  const opsMapMarkers: MapMarkerItem[] = useMemo(() => {
    if (!data) return [];
    const markers: MapMarkerItem[] = [];
    if (showBookingLayer) {
      for (const b of data.bookings) {
        if (b.status === 'cancelled' || b.status === 'report_ready') continue;
        const unassigned = !b.assignedTechnicianId || b.status === 'recollection_required';
        markers.push({
          id: `b-${b.id}`,
          lat: b.collectionLat,
          lng: b.collectionLng,
          title: `${b.bookingCode} · ${b.patientDisplayName}`,
          subtitle: `${b.scheduledDate} (${b.scheduledSlot})`,
          detail: unassigned
            ? 'Needs technician assignment'
            : `Assigned to ${b.technician?.fullName || 'Technician'} · ${b.status.replace(/_/g, ' ')}`,
          kind: unassigned ? 'unassigned' : 'patient',
        });
      }
    }
    if (showTechLayer) {
      for (const t of data.technicians) {
        if (t.currentLat == null || t.currentLng == null) continue;
        markers.push({
          id: `t-${t.id}`,
          lat: t.currentLat,
          lng: t.currentLng,
          title: `${t.fullName} (${t.employeeCode})`,
          subtitle: t.isAvailable ? 'Available · Active' : 'Unavailable',
          detail: `Workload: ${t.activeWorkload}/${t.maxConcurrentJobs} · Skills: ${(t.skills || []).join(', ')}`,
          kind: 'technician',
        });
      }
    }
    if (showLabLayer) {
      for (const l of data.laboratories) {
        markers.push({
          id: `l-${l.id}`,
          lat: l.latitude,
          lng: l.longitude,
          title: l.name,
          subtitle: l.nablAccreditationId || l.registrationNumber,
          detail: l.addressLine,
          kind: 'lab',
        });
      }
    }
    return markers;
  }, [data, showBookingLayer, showTechLayer, showLabLayer]);

  const kpiCards = [
    { label: 'Total Bookings', value: data?.kpis.totalBookings ?? 0 },
    { label: 'New Today', value: data?.kpis.newBookings ?? 0 },
    { label: 'Unassigned', value: data?.kpis.unassignedBookings ?? 0, urgent: (data?.kpis.unassignedBookings ?? 0) > 0 },
    { label: 'Assigned', value: data?.kpis.assignedBookings ?? 0 },
    { label: 'Active Collections', value: data?.kpis.activeCollections ?? 0 },
    { label: 'Awaiting Lab Receipt', value: data?.kpis.samplesAwaitingLab ?? 0 },
    { label: 'Under Testing', value: data?.kpis.samplesUnderTesting ?? 0 },
    { label: 'Reports Pending', value: data?.kpis.reportsPendingUpload ?? 0 },
    { label: 'Completed', value: data?.kpis.completedBookings ?? 0 },
    { label: 'Cancelled', value: data?.kpis.cancelledBookings ?? 0 },
  ];

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white">
            <Stethoscope className="h-4 w-4" />
          </div>
          <span className="font-display text-base font-bold text-slate-900">MediHome Ops</span>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {(
            [
              ['overview', 'Command Overview', Activity],
              ['bookings', 'Bookings & Dispatch', ClipboardList],
              ['map', 'Live Operations Map', MapIcon],
              ['technicians', 'Technicians Fleet', Users],
            ] as [OpsSection, string, React.ComponentType<{ className?: string }>][]
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                section === key
                  ? 'bg-sky-50 text-sky-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </nav>
        <div className="border-t border-slate-200 p-4 text-xs">
          <p className="font-semibold text-slate-900 truncate">{user?.fullName}</p>
          <p className="text-slate-500">Operations Manager</p>
          <button
            type="button"
            onClick={logout}
            className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 py-2 font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold text-slate-500">Operations</span>
            <span className="text-slate-300">/</span>
            <span className="font-display font-bold text-slate-900 capitalize">{section}</span>
          </div>
          <div className="flex items-center gap-2">
            {onBackToAdmin && (
              <button
                type="button"
                onClick={onBackToAdmin}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                Back to Admin
              </button>
            )}
            <button
              type="button"
              onClick={loadOverview}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            {user && <NotificationBell userId={user.id} role={user.role} />}
          </div>
        </header>

        {/* Mobile Nav Bar */}
        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 lg:hidden">
          {(['overview', 'bookings', 'map', 'technicians'] as OpsSection[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSection(s)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize whitespace-nowrap ${
                section === s ? 'bg-sky-50 text-sky-700' : 'text-slate-600'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        {banner && (
          <div
            className={`border-b px-6 py-2.5 text-xs font-medium ${
              banner.kind === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            <div className="flex items-center justify-between">
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 space-y-6 p-4 sm:p-6">
          {/* 10 Real-Time Operational KPIs */}
          {section === 'overview' && (
            <>
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {kpiCards.map((k) => (
                  <div
                    key={k.label}
                    className={`rounded-xl border bg-white p-4 ${
                      k.urgent ? 'border-red-300 bg-red-50/30' : 'border-slate-200'
                    }`}
                  >
                    <p className="text-xs text-slate-500">{k.label}</p>
                    <p
                      className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                        k.urgent ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {k.value}
                    </p>
                  </div>
                ))}
              </section>

              <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
                {/* Live Operations Map Preview */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-8 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-base font-bold text-slate-900">
                        Live Operations Dispatch Map
                      </h2>
                      <p className="text-xs text-slate-500">
                        Green: Assigned patient · Red: Unassigned / Recollection · Blue: Active phlebotomist · Slate: Partner lab
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('map')}
                      className="text-xs font-semibold text-sky-700 hover:underline"
                    >
                      Expand map →
                    </button>
                  </div>
                  <MediHomeMap
                    center={{ lat: 12.9718, lng: 77.6418 }}
                    markers={opsMapMarkers}
                    heightClass="h-80"
                  />
                </div>

                {/* Operational Alerts Feed */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Operational Alerts ({data?.alerts.length ?? 0})
                    </h2>
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                  </div>
                  <div className="max-h-80 space-y-2.5 overflow-y-auto">
                    {(data?.alerts || []).map((al) => {
                      const matched = data?.bookings.find((b) => b.id === al.bookingId);
                      return (
                        <div
                          key={al.id}
                          className={`rounded-lg border p-3 text-xs ${
                            al.severity === 'high'
                              ? 'border-red-200 bg-red-50/50'
                              : al.severity === 'medium'
                                ? 'border-amber-200 bg-amber-50/50'
                                : 'border-slate-200 bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{al.category}</span>
                            <span className="font-mono text-[11px] text-slate-500">
                              {al.bookingCode}
                            </span>
                          </div>
                          <p className="mt-1 text-slate-600">{al.message}</p>
                          {matched && (al.category.includes('Unassigned') || al.category.includes('Recollection')) && (
                            <button
                              type="button"
                              onClick={() => openAssignModal(matched)}
                              className="mt-2 inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline"
                            >
                              <Sparkles className="h-3 w-3" />
                              <span>Auto-Suggest & Assign Technician</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {(data?.alerts || []).length === 0 && (
                      <p className="py-8 text-center text-xs text-slate-500">
                        All operations are running on schedule.
                      </p>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}

          {/* Bookings Management Table (shown on overview + bookings) */}
          {(section === 'overview' || section === 'bookings') && (
            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Bookings & Dispatch Queue ({filteredBookings.length})
                </h2>
                <div className="flex flex-wrap gap-2">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Booking ID, patient, mobile..."
                      className="rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">All Statuses</option>
                    <option value="unassigned">Unassigned Only</option>
                    <option value="booking_confirmed">Confirmed</option>
                    <option value="technician_assigned">Assigned</option>
                    <option value="technician_on_the_way">En Route</option>
                    <option value="sample_collected">Awaiting Lab Receipt</option>
                    <option value="testing_in_progress">Testing</option>
                    <option value="recollection_required">Recollection</option>
                    <option value="report_ready">Report Ready</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                  <input
                    type="date"
                    value={dateFilter}
                    onChange={(e) => setDateFilter(e.target.value)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Booking ID</th>
                      <th className="px-4 py-3">Patient & Area</th>
                      <th className="px-4 py-3">Schedule</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Technician</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBookings.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {b.bookingCode}
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="font-semibold text-slate-900">{b.patientDisplayName}</p>
                          <p className="text-slate-500">
                            {b.addressSnapshot?.city} {b.addressSnapshot?.pincode} · {b.tests.length} test(s)
                          </p>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-slate-700 whitespace-nowrap">
                          <p>{b.scheduledDate}</p>
                          <p className="text-slate-500">{b.scheduledSlot}</p>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <StatusText status={b.status} />
                        </td>
                        <td className="px-4 py-3.5">
                          {b.technician ? (
                            <div>
                              <p className="font-medium text-slate-900">{b.technician.fullName}</p>
                              <p className="font-mono text-[11px] text-slate-500">
                                {b.technician.employeeCode}
                              </p>
                            </div>
                          ) : (
                            <span className="font-semibold text-red-600">Unassigned</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-mono tabular-nums whitespace-nowrap">
                          <p className="font-semibold text-slate-900">₹{Number(b.totalInr).toFixed(0)}</p>
                          <StatusText status={b.paymentStatus} />
                        </td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {!['report_ready', 'cancelled'].includes(b.status) && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openAssignModal(b)}
                                  className="rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-700"
                                >
                                  {b.technician ? 'Reassign' : 'Assign'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setRescheduleModal({
                                      booking: b,
                                      date: b.scheduledDate,
                                      slot: b.scheduledSlot,
                                    })
                                  }
                                  className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Reschedule
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCancelBooking(b)}
                                  className="rounded-lg border border-red-200 px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                                >
                                  Cancel
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* Full Live Map View */}
          {section === 'map' && (
            <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Interactive Operations Map
                  </h2>
                  <p className="text-xs text-slate-500">
                    Click any marker to inspect live phlebotomist telemetry, unassigned homes, or partner laboratories.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={showBookingLayer}
                      onChange={(e) => setShowBookingLayer(e.target.checked)}
                    />
                    <span>Bookings</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={showTechLayer}
                      onChange={(e) => setShowTechLayer(e.target.checked)}
                    />
                    <span>Active Technicians</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5">
                    <input
                      type="checkbox"
                      checked={showLabLayer}
                      onChange={(e) => setShowLabLayer(e.target.checked)}
                    />
                    <span>Laboratories</span>
                  </label>
                </div>
              </div>
              <MediHomeMap
                center={{ lat: 12.9718, lng: 77.6418 }}
                markers={opsMapMarkers}
                heightClass="h-[520px]"
              />
            </section>
          )}

          {/* Technicians Roster View */}
          {section === 'technicians' && (
            <section className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {(data?.technicians || []).map((t) => (
                <div key={t.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-2.5">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="font-display text-sm font-bold text-slate-900">{t.fullName}</p>
                      <p className="font-mono text-xs text-slate-500">{t.employeeCode} · {t.mobileNumber}</p>
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        t.isAvailable ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {t.isAvailable ? 'Available' : 'Unavailable'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    Workload: <span className="font-mono font-semibold">{t.activeWorkload}/{t.maxConcurrentJobs}</span> · Active jobs: {t.assignedJobsCount}
                  </p>
                  <p className="text-xs text-slate-500">
                    Skills: {(t.skills || []).join(', ')}
                  </p>
                  {t.currentLat != null && t.currentLng != null && (
                    <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                      Last GPS: {t.currentLat.toFixed(5)}, {t.currentLng.toFixed(5)}
                    </p>
                  )}
                </div>
              ))}
            </section>
          )}
        </main>

        <MedicalDisclaimerFooter />
      </div>

      {/* ======================== ASSIGN / AUTO-SUGGEST MODAL ======================== */}
      {assignModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-200 p-5">
              <div>
                <p className="text-xs font-semibold text-sky-700">
                  7-Factor Automated & Manual Assignment Engine
                </p>
                <h3 className="mt-0.5 font-display text-lg font-bold text-slate-900">
                  Assign Phlebotomist — {assignModal.booking.bookingCode}
                </h3>
                <p className="text-xs text-slate-500">
                  {assignModal.booking.patientDisplayName} · {assignModal.booking.scheduledDate} (
                  {assignModal.booking.scheduledSlot}) · {assignModal.booking.addressSnapshot?.city}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModal(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Destination Diagnostic Laboratory
                </label>
                <select
                  value={assignModal.selectedLabId ?? ''}
                  onChange={(e) =>
                    setAssignModal((prev) =>
                      prev ? { ...prev, selectedLabId: Number(e.target.value) } : null
                    )
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  {(data?.laboratories || []).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.city} – {l.pincode})
                    </option>
                  ))}
                </select>
              </div>

              {assignModal.loading ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Evaluating proximity, availability, working hours, workload, slot conflicts, and skills...
                </p>
              ) : (
                <div className="space-y-3">
                  {assignModal.candidates.map((cand, idx) => (
                    <div
                      key={cand.technician.id}
                      className={`rounded-xl border p-4 ${
                        idx === 0 && cand.eligible
                          ? 'border-sky-500 bg-sky-50/40'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-bold text-slate-900">
                              {cand.technician.fullName}
                            </p>
                            <span className="font-mono text-xs text-slate-500">
                              {cand.technician.employeeCode}
                            </span>
                            {idx === 0 && cand.eligible && (
                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700">
                                <Sparkles className="h-3 w-3" />
                                Top Match
                              </span>
                            )}
                          </div>
                          <p className="mt-1 font-mono text-xs text-slate-600 tabular-nums">
                            Score: <strong>{cand.score}/100</strong> · {cand.distanceKm} km away (~
                            {cand.estimatedEtaMinutes} min) · Workload {cand.technician.activeWorkload}/
                            {cand.technician.maxConcurrentJobs}
                          </p>
                          <p className="mt-1 text-xs text-slate-500">
                            {cand.reasons.join(' · ')}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {idx === 0 && cand.eligible ? (
                            <button
                              type="button"
                              onClick={() =>
                                confirmAssignment(cand.technician.id, 'auto_confirmed', cand.score)
                              }
                              className="rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap"
                            >
                              Confirm Auto-Assign
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                confirmAssignment(cand.technician.id, 'manual', cand.score)
                              }
                              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                            >
                              Assign Manually
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ======================== RESCHEDULE MODAL ======================== */}
      {rescheduleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleRescheduleSubmit}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                Reschedule {rescheduleModal.booking.bookingCode}
              </h3>
              <button
                type="button"
                onClick={() => setRescheduleModal(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">New Date</label>
              <input
                type="date"
                required
                value={rescheduleModal.date}
                onChange={(e) => setRescheduleModal({ ...rescheduleModal, date: e.target.value })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">New Time Slot</label>
              <select
                value={rescheduleModal.slot}
                onChange={(e) => setRescheduleModal({ ...rescheduleModal, slot: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm"
              >
                {[
                  '06:30 - 07:30',
                  '07:30 - 08:30',
                  '08:30 - 09:30',
                  '09:30 - 10:30',
                  '11:00 - 12:00',
                  '14:00 - 15:00',
                  '17:00 - 18:00',
                ].map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700"
            >
              Confirm Reschedule
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
