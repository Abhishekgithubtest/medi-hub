import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  ShieldCheck,
  Stethoscope,
  TestTube2,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch, useRealtimeSocket } from '../../lib/api';
import type { EnrichedBooking } from '../../types/medihome';
import { NotificationBell } from '../common/NotificationDrawer';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { MedicalDisclaimerFooter, StatusText } from '../common/StatusDisplay';
import { type MapMarkerItem, MediHomeMap } from '../maps/MediHomeMap';

interface TechProfile {
  id: number;
  employeeCode: string;
  fullName: string;
  mobileNumber: string;
  verificationStatus: string;
  isAvailable: boolean;
  workingHours: { start: string; end: string; days: number[] };
  skills: string[];
  activeWorkload: number;
  maxConcurrentJobs: number;
  currentLat: number | null;
  currentLng: number | null;
}

interface TechDashboardResponse {
  technician: TechProfile;
  bookings: EnrichedBooking[];
  stats: {
    todayCount: number;
    pendingAcceptance: number;
    activeInProgress: number;
    completedCollections: number;
  };
}

type MobileTab = 'jobs' | 'active' | 'profile';

export const TechnicianPortal: React.FC<{ onBackToAdmin?: () => void }> = ({ onBackToAdmin }) => {
  const { user, logout } = useAuth();
  const [data, setData] = useState<TechDashboardResponse | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobileTab, setMobileTab] = useState<MobileTab>('jobs');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'active' | 'done'>('all');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Explicit GPS sharing consent & watcher
  const [gpsConsent, setGpsConsent] = useState(true);
  const [gpsActive, setGpsActive] = useState(false);
  const watchIdRef = useRef<number | null>(null);

  // Sample collection fields
  const [identityVerified, setIdentityVerified] = useState(false);
  const [sampleCode, setSampleCode] = useState('');
  const [sampleType, setSampleType] = useState('EDTA Whole Blood & Serum');
  const [collectionNotes, setCollectionNotes] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);

  // Working hours edit
  const [workStart, setWorkStart] = useState('06:30');
  const [workEnd, setWorkEnd] = useState('20:30');

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner(null), 5000);
  };

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiFetch<TechDashboardResponse>('/technician/dashboard');
      setData(res);
      if (res.technician.workingHours) {
        setWorkStart(res.technician.workingHours.start || '06:30');
        setWorkEnd(res.technician.workingHours.end || '20:30');
      }
      setSelectedId((prev) => {
        if (prev && res.bookings.some((b) => b.id === prev)) return prev;
        return res.bookings[0]?.id ?? null;
      });
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to load technician schedule.');
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useRealtimeSocket({
    userId: user?.id,
    role: user?.role,
    onEvent: (ev) => {
      if (ev.type === 'booking:updated' || ev.type === 'sample:updated') {
        loadDashboard();
      }
    },
  });

  const selectedJob = useMemo(
    () => data?.bookings.find((b) => b.id === selectedId) || data?.bookings[0] || null,
    [data, selectedId]
  );

  useEffect(() => {
    if (selectedJob) {
      setSampleCode(`SMP-${selectedJob.bookingCode.slice(-6)}`);
      setSampleType(selectedJob.tests[0]?.sampleType || 'EDTA Whole Blood & Serum');
      setIdentityVerified(false);
      setCollectionNotes('');
      setEvidenceFile(null);
    }
  }, [selectedJob?.id]);

  // Automatic geolocation watch ONLY while an active visit is en route/arrived and consent is enabled
  const stopGpsWatch = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setGpsActive(false);
  }, []);

  useEffect(() => {
    const isTransitJob =
      selectedJob &&
      ['technician_on_the_way', 'technician_arrived'].includes(selectedJob.status);

    if (!isTransitJob || !gpsConsent) {
      stopGpsWatch();
      return;
    }

    if (navigator.geolocation && watchIdRef.current === null) {
      setGpsActive(true);
      watchIdRef.current = navigator.geolocation.watchPosition(
        async (pos) => {
          try {
            await apiFetch('/technician/location', {
              method: 'POST',
              body: JSON.stringify({
                bookingId: selectedJob.id,
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
                heading: pos.coords.heading,
                speedMps: pos.coords.speed,
                accuracyM: pos.coords.accuracy,
                consent: true,
              }),
            });
          } catch {
            // silent retry on next GPS update
          }
        },
        () => {
          // geolocation denied or unavailable on desktop — manual GPS ping button remains available
          setGpsActive(false);
        },
        { enableHighAccuracy: true, maximumAge: 10000 }
      );
    }

    return () => stopGpsWatch();
  }, [selectedJob?.id, selectedJob?.status, gpsConsent, stopGpsWatch]);

  const toggleAvailability = async () => {
    if (!data) return;
    setBusy(true);
    try {
      await apiFetch('/technician/profile', {
        method: 'PUT',
        body: JSON.stringify({ isAvailable: !data.technician.isAvailable }),
      });
      await loadDashboard();
      showToast(
        'ok',
        !data.technician.isAvailable ? 'Status updated to Available.' : 'Status updated to Unavailable.'
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to update availability.');
    } finally {
      setBusy(false);
    }
  };

  const saveWorkingHours = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/technician/profile', {
        method: 'PUT',
        body: JSON.stringify({
          workingHours: { start: workStart, end: workEnd, days: [1, 2, 3, 4, 5, 6, 7] },
        }),
      });
      await loadDashboard();
      showToast('ok', 'Working hours updated.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to save working hours.');
    } finally {
      setBusy(false);
    }
  };

  const runJobAction = async (action: 'accept' | 'start_journey' | 'arrive' | 'collect_sample') => {
    if (!selectedJob) return;
    setBusy(true);
    try {
      if (action === 'collect_sample') {
        if (!identityVerified) {
          showToast('err', 'Verify the patient identity before recording sample collection.');
          setBusy(false);
          return;
        }
        const fd = new FormData();
        fd.append('action', 'collect_sample');
        fd.append('patientIdentityVerified', 'true');
        fd.append('sampleCode', sampleCode);
        fd.append('sampleType', sampleType);
        fd.append('collectionTime', new Date().toISOString());
        fd.append('collectionNotes', collectionNotes);
        if (evidenceFile) {
          fd.append('evidence', evidenceFile);
        }
        await apiFetch(`/technician/jobs/${selectedJob.id}/status`, {
          method: 'POST',
          body: fd,
        });
        stopGpsWatch();
        showToast(
          'ok',
          `Sample ${sampleCode} collected. Transport to laboratory for receiving staff confirmation.`
        );
      } else {
        await apiFetch(`/technician/jobs/${selectedJob.id}/status`, {
          method: 'POST',
          body: JSON.stringify({
            action,
            locationSharingConsent: gpsConsent,
          }),
        });
        const msgMap = {
          accept: 'Assignment accepted.',
          start_journey: 'Journey started — live location sharing enabled for this visit.',
          arrive: 'Marked arrived at patient residence.',
        };
        showToast('ok', msgMap[action]);
      }
      await loadDashboard();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Workflow action failed.');
    } finally {
      setBusy(false);
    }
  };

  const sendSimulatedGpsStep = async () => {
    if (!selectedJob || !data) return;
    if (!gpsConsent) {
      showToast('err', 'Enable GPS Location Sharing Consent first.');
      return;
    }
    const curLat = data.technician.currentLat ?? selectedJob.collectionLat - 0.015;
    const curLng = data.technician.currentLng ?? selectedJob.collectionLng - 0.015;
    // Move 35% closer to patient home coordinates
    const nextLat = Number((curLat + (selectedJob.collectionLat - curLat) * 0.35).toFixed(6));
    const nextLng = Number((curLng + (selectedJob.collectionLng - curLng) * 0.35).toFixed(6));
    try {
      await apiFetch('/technician/location', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: selectedJob.id,
          latitude: nextLat,
          longitude: nextLng,
          consent: true,
        }),
      });
      await loadDashboard();
      showToast('ok', `Live GPS coordinate transmitted (${nextLat}, ${nextLng}).`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'GPS update failed.');
    }
  };

  const filteredBookings = useMemo(() => {
    const list = data?.bookings || [];
    if (statusFilter === 'pending') return list.filter((b) => b.status === 'technician_assigned');
    if (statusFilter === 'active') {
      return list.filter((b) =>
        ['technician_on_the_way', 'technician_arrived', 'sample_collected'].includes(b.status)
      );
    }
    if (statusFilter === 'done') {
      return list.filter((b) =>
        ['sample_submitted_to_lab', 'testing_in_progress', 'report_ready'].includes(b.status)
      );
    }
    return list;
  }, [data, statusFilter]);

  const mapMarkers: MapMarkerItem[] = useMemo(() => {
    if (!selectedJob) return [];
    const list: MapMarkerItem[] = [
      {
        id: `pt-${selectedJob.id}`,
        lat: selectedJob.collectionLat,
        lng: selectedJob.collectionLng,
        title: selectedJob.patientDisplayName,
        subtitle: selectedJob.addressSnapshot?.addressLine1,
        kind: 'patient',
      },
    ];
    if (data?.technician.currentLat != null && data?.technician.currentLng != null) {
      list.push({
        id: `tech-me`,
        lat: data.technician.currentLat,
        lng: data.technician.currentLng,
        title: `${data.technician.fullName} (You)`,
        kind: 'technician',
      });
    }
    if (selectedJob.laboratory) {
      list.push({
        id: `lab-${selectedJob.laboratory.id}`,
        lat: selectedJob.laboratory.latitude,
        lng: selectedJob.laboratory.longitude,
        title: selectedJob.laboratory.name,
        subtitle: 'Assigned Laboratory',
        kind: 'lab',
      });
    }
    return list;
  }, [selectedJob, data]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 pb-20 text-slate-900 md:pb-0">
      {/* Top Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-600 text-white">
              <Stethoscope className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-base font-bold text-slate-900 truncate">
                MediHome Technician
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {data?.technician.employeeCode || 'Phlebotomy Field Portal'} ·{' '}
                {data?.technician.verificationStatus === 'verified' ? 'Verified' : 'Pending'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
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
              disabled={busy || !data}
              onClick={toggleAvailability}
              className={`min-h-[40px] rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                data?.technician.isAvailable
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {data?.technician.isAvailable ? 'Available' : 'Unavailable'}
            </button>
            {user && <NotificationBell userId={user.id} role={user.role} />}
            <button
              type="button"
              onClick={logout}
              className="hidden h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 md:inline-flex"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {banner && (
        <div
          className={`border-b px-4 py-2.5 text-xs font-medium ${
            banner.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          <div className="mx-auto flex max-w-7xl items-center justify-between">
            <span>{banner.text}</span>
            <button type="button" onClick={() => setBanner(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 space-y-6">
        {/* Daily Collection Stats */}
        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: 'Scheduled Today', val: data?.stats.todayCount ?? 0 },
            { label: 'Pending Acceptance', val: data?.stats.pendingAcceptance ?? 0 },
            { label: 'Active Collections', val: data?.stats.activeInProgress ?? 0 },
            { label: 'Delivered to Lab', val: data?.stats.completedCollections ?? 0 },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">{stat.label}</p>
              <p className="mt-1 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                {stat.val}
              </p>
            </div>
          ))}
        </section>

        {/* Main Multi-Column Workspace (responsive mobile tabs vs desktop 12-col split) */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
          {/* Left Column: Assigned Jobs Queue */}
          <section
            className={`space-y-3 md:col-span-5 ${mobileTab !== 'jobs' ? 'hidden md:block' : ''}`}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-slate-900">Assigned Jobs</h2>
              <div className="flex gap-1">
                {(['all', 'pending', 'active', 'done'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setStatusFilter(f)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize ${
                      statusFilter === f
                        ? 'bg-sky-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              {filteredBookings.map((job) => (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(job.id);
                    setMobileTab('active');
                  }}
                  className={`block w-full rounded-xl border p-4 text-left transition-colors ${
                    selectedJob?.id === job.id
                      ? 'border-sky-600 bg-white ring-1 ring-sky-600/20'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900">
                      {job.bookingCode}
                    </span>
                    <StatusText status={job.status} />
                  </div>
                  <p className="mt-1.5 text-sm font-semibold text-slate-900">
                    {job.patientDisplayName} ({job.patientAge}y)
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {job.addressSnapshot?.addressLine1}, {job.addressSnapshot?.city}{' '}
                    {job.addressSnapshot?.pincode}
                  </p>
                  <p className="mt-2 font-mono text-xs text-slate-500">
                    {job.scheduledDate} · {job.scheduledSlot} · {job.tests.length} test(s)
                  </p>
                </button>
              ))}
              {filteredBookings.length === 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                  No jobs match this filter.
                </div>
              )}
            </div>
          </section>

          {/* Right Column: Active Job Execution + Navigation + Sample Collection */}
          <section
            className={`space-y-5 md:col-span-7 ${mobileTab === 'profile' ? 'hidden md:block' : mobileTab === 'jobs' ? 'hidden md:block' : ''}`}
          >
            {selectedJob ? (
              <>
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="font-mono text-lg font-bold text-slate-900">
                          {selectedJob.bookingCode}
                        </h2>
                        <StatusText status={selectedJob.status} />
                      </div>
                      <p className="mt-1 text-sm font-semibold text-slate-900">
                        {selectedJob.patientDisplayName} · {selectedJob.patientAge}y ·{' '}
                        {selectedJob.patientGender}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {selectedJob.addressSnapshot?.addressLine1},{' '}
                        {selectedJob.addressSnapshot?.city} – {selectedJob.addressSnapshot?.pincode}
                      </p>
                      {selectedJob.specialInstructions && (
                        <p className="mt-1.5 text-xs font-medium text-amber-800">
                          Note: {selectedJob.specialInstructions}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {selectedJob.patientContact && (
                        <a
                          href={`tel:${selectedJob.patientContact}`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <Phone className="h-4 w-4 text-sky-600" />
                          <span>Call Patient</span>
                        </a>
                      )}
                      <a
                        href={`https://www.google.com/maps/dir/?api=1&destination=${selectedJob.collectionLat},${selectedJob.collectionLng}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                      >
                        <Navigation className="h-4 w-4" />
                        <span>Google Maps Navigation</span>
                      </a>
                    </div>
                  </div>

                  {/* Required Tests & Sample Types */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                    <p className="font-semibold text-slate-800">Tests & Sample Tubes Required</p>
                    <ul className="mt-1.5 space-y-1 text-slate-600">
                      {selectedJob.tests.map((t) => (
                        <li key={t.id} className="flex justify-between gap-2">
                          <span>{t.itemName}</span>
                          <span className="font-mono text-slate-500">{t.sampleType}</span>
                        </li>
                      ))}
                    </ul>
                    {selectedJob.laboratory && (
                      <p className="mt-2 border-t border-slate-200 pt-2 text-slate-600">
                        Deliver Sample To:{' '}
                        <span className="font-semibold text-slate-900">
                          {selectedJob.laboratory.name}
                        </span>{' '}
                        ({selectedJob.laboratory.addressLine})
                      </p>
                    )}
                  </div>

                  {/* GPS Consent & Workflow Action Buttons */}
                  {['technician_assigned', 'technician_on_the_way', 'technician_arrived'].includes(
                    selectedJob.status
                  ) && (
                    <div className="space-y-3 border-t border-slate-100 pt-4">
                      <label className="flex items-start gap-2.5 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={gpsConsent}
                          onChange={(e) => setGpsConsent(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600"
                        />
                        <span>
                          I consent to sharing my live GPS coordinates with the patient and operations team during this active home collection visit only.
                        </span>
                      </label>

                      <div className="flex flex-wrap gap-2.5">
                        {selectedJob.status === 'technician_assigned' && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => runJobAction('accept')}
                              className="min-h-[44px] flex-1 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                            >
                              1. Accept Assignment
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => runJobAction('start_journey')}
                              className="min-h-[44px] flex-1 rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-700"
                            >
                              2. Start Journey (Live GPS)
                            </button>
                          </>
                        )}

                        {selectedJob.status === 'technician_on_the_way' && (
                          <>
                            <button
                              type="button"
                              onClick={sendSimulatedGpsStep}
                              className="min-h-[44px] flex-1 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
                            >
                              Update Live GPS Ping {gpsActive ? '(Auto-Watching)' : ''}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => runJobAction('arrive')}
                              className="min-h-[44px] flex-1 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700"
                            >
                              3. Mark Arrived at Home
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Sample Collection Form (when arrived) */}
                  {selectedJob.status === 'technician_arrived' && (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        4. Record Sample Collection & Prepare Lab Handover
                      </h3>
                      <label className="flex items-start gap-2.5 text-xs font-medium text-slate-800">
                        <input
                          type="checkbox"
                          checked={identityVerified}
                          onChange={(e) => setIdentityVerified(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600"
                        />
                        <span>
                          Verified patient identity ({selectedJob.patientDisplayName}, {selectedJob.patientAge}y) and fasting compliance before venipuncture.
                        </span>
                      </label>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            Sample Barcode / Tube ID
                          </label>
                          <input
                            type="text"
                            value={sampleCode}
                            onChange={(e) => setSampleCode(e.target.value.toUpperCase())}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs uppercase"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            Specimen Type
                          </label>
                          <input
                            type="text"
                            value={sampleType}
                            onChange={(e) => setSampleType(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Collection Notes & Cold-Chain Temp
                        </label>
                        <input
                          type="text"
                          value={collectionNotes}
                          onChange={(e) => setCollectionNotes(e.target.value)}
                          placeholder="e.g. Clean venipuncture, barcode verified, stored at 4°C"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">
                          Optional Sample Tube Photo (JPG/PNG)
                        </label>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                          className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-sky-700"
                        />
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runJobAction('collect_sample')}
                        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <TestTube2 className="h-4 w-4" />
                        <span>Mark Sample Collected & Start Lab Handover</span>
                      </button>
                    </div>
                  )}

                  {/* Hard Chain-of-Custody Guard Notice */}
                  {selectedJob.status === 'sample_collected' && (
                    <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <div>
                        <p className="font-bold">Awaiting Laboratory Staff Receipt Confirmation</p>
                        <p className="mt-1 leading-relaxed">
                          Sample{' '}
                          <span className="font-mono font-semibold">
                            {selectedJob.samples[0]?.sampleCode || 'Recorded'}
                          </span>{' '}
                          is collected and ready for handover at{' '}
                          <span className="font-semibold">
                            {selectedJob.laboratory?.name || 'the assigned diagnostic laboratory'}
                          </span>
                          . Authorized laboratory receiving staff must verify physical receipt before status advances to Submitted to Laboratory.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Route Map */}
                  <MediHomeMap
                    center={{ lat: selectedJob.collectionLat, lng: selectedJob.collectionLng }}
                    markers={mapMarkers}
                    routeLine={
                      data?.technician.currentLat != null && data?.technician.currentLng != null
                        ? {
                            from: {
                              lat: data.technician.currentLat,
                              lng: data.technician.currentLng,
                            },
                            to: {
                              lat: selectedJob.collectionLat,
                              lng: selectedJob.collectionLng,
                            },
                          }
                        : null
                    }
                    heightClass="h-64"
                  />
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
                Select an assigned collection job to view navigation and workflow steps.
              </div>
            )}
          </section>

          {/* Technician Working Hours & Profile Card */}
          <section
            className={`md:col-span-12 ${mobileTab !== 'profile' ? 'hidden md:block' : ''}`}
          >
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-display text-sm font-bold text-slate-900">
                    Technician Shift, Skills & Verification
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {data?.technician.fullName} · {data?.technician.employeeCode} · Skills:{' '}
                    {(data?.technician.skills || []).join(', ')} · Workload:{' '}
                    {data?.technician.activeWorkload ?? 0}/{data?.technician.maxConcurrentJobs ?? 5}
                  </p>
                </div>
                <form onSubmit={saveWorkingHours} className="flex flex-wrap items-center gap-2">
                  <input
                    type="time"
                    value={workStart}
                    onChange={(e) => setWorkStart(e.target.value)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
                  />
                  <span className="text-xs text-slate-400">to</span>
                  <input
                    type="time"
                    value={workEnd}
                    onChange={(e) => setWorkEnd(e.target.value)}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 font-mono text-xs"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                  >
                    Save Hours
                  </button>
                  <PWAInstallButton />
                  <button
                    type="button"
                    onClick={logout}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 md:hidden"
                  >
                    Sign Out
                  </button>
                </form>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Mobile Bottom Thumb-Zone Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-3 border-t border-slate-200 bg-white md:hidden">
        {(
          [
            ['jobs', 'Jobs', ClipboardList],
            ['active', 'Active Visit', Navigation],
            ['profile', 'Shift & Profile', UserCheck],
          ] as [MobileTab, string, React.ComponentType<{ className?: string }>][]
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setMobileTab(key)}
            className={`flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-semibold ${
              mobileTab === key ? 'text-sky-700' : 'text-slate-500'
            }`}
          >
            <Icon className="h-5 w-5" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="hidden md:block">
        <MedicalDisclaimerFooter />
      </div>
    </div>
  );
};
