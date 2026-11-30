import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileText,
  FlaskConical,
  LogOut,
  RefreshCw,
  ShieldCheck,
  TestTube2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch, useRealtimeSocket } from '../../lib/api';
import type { Laboratory } from '../../types/medihome';
import { NotificationBell } from '../common/NotificationDrawer';
import { MedicalDisclaimerFooter, StatusText } from '../common/StatusDisplay';

interface LabSampleItem {
  id: number;
  bookingId: number;
  bookingCode: string;
  bookingStatus: string;
  patientId: number | null;
  patientName: string;
  patientAge: number;
  patientGender: string;
  sampleCode: string;
  sampleType: string;
  status: string;
  collectionTimestamp: string | null;
  collectionNotes: string | null;
  rejectionReason: string | null;
  technicianName: string;
  technicianCode: string;
  receivedByName: string | null;
  receivedAt: string | null;
  tests: { id: number; itemName: string; sampleType: string }[];
  processing: {
    id: number;
    testingStatus: string;
    assignedPersonnelName: string | null;
    processingNotes: string | null;
    authorizedReviewerName: string | null;
  } | null;
  report: {
    id: number;
    fileName: string;
    reportDate: string;
    version: number;
    verificationStatus: string;
    isPublished: boolean;
    reviewerName: string | null;
  } | null;
}

interface LabDashboardData {
  laboratory: Laboratory | null;
  stats: {
    incomingSamples: number;
    samplesReceived: number;
    underProcessing: number;
    recollectionRequired: number;
    completedTests: number;
    reportsPendingVerification: number;
    reportsUploaded: number;
  };
  samples: LabSampleItem[];
  reports: {
    id: number;
    bookingId: number;
    fileName: string;
    reportDate: string;
    version: number;
    verificationStatus: string;
    isPublished: boolean;
    reviewerName: string | null;
  }[];
}

type LabTab = 'receiving' | 'testing' | 'reports';

export const LaboratoryPortal: React.FC<{ onBackToAdmin?: () => void }> = ({ onBackToAdmin }) => {
  const { user, logout } = useAuth();
  const [tab, setTab] = useState<LabTab>('receiving');
  const [data, setData] = useState<LabDashboardData | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Reject sample modal
  const [rejectModal, setRejectModal] = useState<{ sample: LabSampleItem; reason: string } | null>(
    null
  );

  // Testing workflow modal
  const [testingModal, setTestingModal] = useState<{
    sample: LabSampleItem;
    testingStatus: string;
    assignedPersonnelName: string;
    authorizedReviewerName: string;
    processingNotes: string;
  } | null>(null);

  // Report upload modal
  const [uploadModal, setUploadModal] = useState<{
    sample: LabSampleItem;
    reviewerName: string;
    reportDate: string;
    notes: string;
    publishImmediately: boolean;
    file: File | null;
  } | null>(null);

  // PDF Preview modal
  const [pdfPreview, setPdfPreview] = useState<{ title: string; url: string } | null>(null);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner(null), 5000);
  };

  const loadLab = useCallback(async () => {
    try {
      const res = await apiFetch<LabDashboardData>('/laboratory/dashboard');
      setData(res);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to load laboratory portal.');
    }
  }, []);

  useEffect(() => {
    loadLab();
  }, [loadLab]);

  useRealtimeSocket({
    userId: user?.id,
    role: user?.role,
    onEvent: (ev) => {
      if (ev.type === 'booking:updated' || ev.type === 'sample:updated') {
        loadLab();
      }
    },
  });

  const confirmReceipt = async (sample: LabSampleItem) => {
    setBusy(true);
    try {
      await apiFetch(`/laboratory/samples/${sample.id}/confirm-receipt`, {
        method: 'POST',
        body: JSON.stringify({ accept: true, verifiedSampleCode: sample.sampleCode }),
      });
      await loadLab();
      showToast(
        'ok',
        `Receipt confirmed for ${sample.sampleCode}. Booking ${sample.bookingCode} advanced to Sample Submitted to Laboratory.`
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to confirm receipt.');
    } finally {
      setBusy(false);
    }
  };

  const submitReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModal) return;
    setBusy(true);
    try {
      await apiFetch(`/laboratory/samples/${rejectModal.sample.id}/confirm-receipt`, {
        method: 'POST',
        body: JSON.stringify({ accept: false, rejectionReason: rejectModal.reason }),
      });
      setRejectModal(null);
      await loadLab();
      showToast('ok', 'Sample rejected — Operations alerted to dispatch complimentary recollection.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to reject sample.');
    } finally {
      setBusy(false);
    }
  };

  const submitTestingUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testingModal?.sample.processing) return;
    setBusy(true);
    try {
      await apiFetch(`/laboratory/processing/${testingModal.sample.processing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          testingStatus: testingModal.testingStatus,
          assignedPersonnelName: testingModal.assignedPersonnelName,
          authorizedReviewerName: testingModal.authorizedReviewerName,
          processingNotes: testingModal.processingNotes,
        }),
      });
      setTestingModal(null);
      await loadLab();
      showToast('ok', 'Laboratory testing status updated.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to update testing workflow.');
    } finally {
      setBusy(false);
    }
  };

  const submitReportUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadModal) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('bookingId', String(uploadModal.sample.bookingId));
      fd.append('reviewerName', uploadModal.reviewerName);
      fd.append('reportDate', uploadModal.reportDate);
      fd.append('notes', uploadModal.notes);
      fd.append('publishImmediately', String(uploadModal.publishImmediately));
      if (uploadModal.file) {
        fd.append('reportPdf', uploadModal.file);
      }
      await apiFetch('/laboratory/reports/upload', {
        method: 'POST',
        body: fd,
      });
      setUploadModal(null);
      await loadLab();
      showToast(
        'ok',
        uploadModal.publishImmediately
          ? 'Diagnostic PDF verified & published to patient portal!'
          : 'Diagnostic PDF uploaded as Pending Verification.'
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Report upload failed.');
    } finally {
      setBusy(false);
    }
  };

  const publishExistingReport = async (reportId: number) => {
    setBusy(true);
    try {
      await apiFetch(`/laboratory/reports/${reportId}/publish`, { method: 'PUT' });
      await loadLab();
      showToast('ok', 'Report verified and published. Patient has been notified.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to publish report.');
    } finally {
      setBusy(false);
    }
  };

  const previewReport = async (reportId: number, title: string) => {
    try {
      const res = await apiFetch<{ signedUrl: string }>(`/reports/${reportId}/signed-url`, {
        method: 'POST',
        body: JSON.stringify({ download: false }),
      });
      setPdfPreview({ title, url: res.signedUrl });
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to preview PDF.');
    }
  };

  const incomingSamples = useMemo(
    () => (data?.samples || []).filter((s) => s.status === 'handover_pending'),
    [data]
  );

  const labProcessingSamples = useMemo(
    () => (data?.samples || []).filter((s) => ['submitted_to_lab', 'accepted'].includes(s.status)),
    [data]
  );

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white">
            <FlaskConical className="h-4 w-4" />
          </div>
          <span className="font-display text-base font-bold text-slate-900">MediHome Lab</span>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {(
            [
              ['receiving', 'Sample Receiving', TestTube2],
              ['testing', 'Testing & Assays', FlaskConical],
              ['reports', 'PDF Reports & Sign-Off', FileText],
            ] as [LabTab, string, React.ComponentType<{ className?: string }>][]
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                tab === key
                  ? 'bg-sky-50 text-sky-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="border-t border-slate-200 p-4 text-xs">
          <p className="font-semibold text-slate-900 truncate">{user?.fullName}</p>
          <p className="text-slate-500">Laboratory Admin</p>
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

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold text-slate-500">Laboratory Portal</span>
            <span className="text-slate-300">/</span>
            <span className="font-display font-bold text-slate-900 capitalize">{tab}</span>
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
              onClick={loadLab}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            {user && <NotificationBell userId={user.id} role={user.role} />}
          </div>
        </header>

        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 lg:hidden">
          {(['receiving', 'testing', 'reports'] as LabTab[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize whitespace-nowrap ${
                tab === t ? 'bg-sky-50 text-sky-700' : 'text-slate-600'
              }`}
            >
              {t}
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
          {/* Lab Header Card & 7 KPIs */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 lg:col-span-5">
              <img
                src="/src/assets/images/lab_reference_facility_1796033058574.jpg"
                alt={data?.laboratory?.name || 'MediHome Reference Laboratory'}
                referrerPolicy="no-referrer"
                className="h-20 w-24 shrink-0 rounded-lg object-cover bg-slate-100"
              />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-700">
                  {data?.laboratory?.nablAccreditationId || 'NABL Accredited'}
                </p>
                <h1 className="font-display text-base font-bold text-slate-900 truncate">
                  {data?.laboratory?.name || 'MediHome Central Reference Lab'}
                </h1>
                <p className="mt-0.5 text-xs text-slate-500 truncate">
                  {data?.laboratory?.addressLine} · Reg: {data?.laboratory?.registrationNumber}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:col-span-7">
              {[
                { label: 'Incoming Handover', val: data?.stats.incomingSamples ?? 0, accent: (data?.stats.incomingSamples ?? 0) > 0 },
                { label: 'Received at Lab', val: data?.stats.samplesReceived ?? 0 },
                { label: 'Under Testing', val: data?.stats.underProcessing ?? 0 },
                { label: 'Recollection Req.', val: data?.stats.recollectionRequired ?? 0 },
                { label: 'Completed Tests', val: data?.stats.completedTests ?? 0 },
                { label: 'Pending Verify', val: data?.stats.reportsPendingVerification ?? 0 },
                { label: 'Published PDFs', val: data?.stats.reportsUploaded ?? 0 },
              ].map((s) => (
                <div
                  key={s.label}
                  className={`rounded-xl border bg-white p-3 ${
                    s.accent ? 'border-amber-300 bg-amber-50/30' : 'border-slate-200'
                  }`}
                >
                  <p className="text-[11px] text-slate-500">{s.label}</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {s.val}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* TAB 1: SAMPLE RECEIVING QUEUE */}
          {tab === 'receiving' && (
            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 p-4">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Incoming Samples Awaiting Physical Receipt Confirmation ({incomingSamples.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Authorized laboratory staff must verify tube integrity and barcode before confirming receipt.
                </p>
              </div>

              <div className="divide-y divide-slate-100">
                {incomingSamples.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {s.sampleCode}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono font-semibold text-sky-700">{s.bookingCode}</span>
                        <span className="text-slate-300">·</span>
                        <StatusText status={s.status} />
                      </div>
                      <p className="text-slate-800">
                        Patient: <strong>{s.patientName}</strong> (ID #{s.patientId}, {s.patientAge}y,{' '}
                        {s.patientGender}) · Sample: {s.sampleType}
                      </p>
                      <p className="text-slate-500">
                        Collected by {s.technicianName} ({s.technicianCode}) ·{' '}
                        {s.collectionTimestamp
                          ? new Date(s.collectionTimestamp).toLocaleString()
                          : 'Just collected'}
                      </p>
                      {s.collectionNotes && (
                        <p className="text-slate-600">Technician Notes: {s.collectionNotes}</p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => confirmReceipt(s)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 whitespace-nowrap"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>Confirm Sample Receipt</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setRejectModal({
                            sample: s,
                            reason: 'Sample hemolyzed during transit — recollection required',
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Reject / Recollect</span>
                      </button>
                    </div>
                  </div>
                ))}
                {incomingSamples.length === 0 && (
                  <p className="p-8 text-center text-xs text-slate-500">
                    No incoming samples currently awaiting receipt confirmation.
                  </p>
                )}
              </div>

              {/* All Sample Chain-of-Custody Log */}
              <div className="border-t border-slate-200 p-4">
                <h3 className="mb-3 font-display text-sm font-bold text-slate-900">
                  Recent Sample Chain-of-Custody Log
                </h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Sample Code</th>
                        <th className="px-3 py-2">Booking / Patient</th>
                        <th className="px-3 py-2">Technician</th>
                        <th className="px-3 py-2">Received By</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(data?.samples || []).map((s) => (
                        <tr key={s.id}>
                          <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">
                            {s.sampleCode}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className="font-mono text-sky-700">{s.bookingCode}</span> ·{' '}
                            {s.patientName}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">{s.technicianName}</td>
                          <td className="px-3 py-2.5 text-slate-600">
                            {s.receivedByName || 'Pending'}
                          </td>
                          <td className="px-3 py-2.5">
                            <StatusText status={s.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          )}

          {/* TAB 2: TESTING & WORKFLOW MANAGEMENT */}
          {tab === 'testing' && (
            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 p-4">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Laboratory Assay & Testing Queue ({labProcessingSamples.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Assign laboratory technologists, advance testing progress, and upload verified diagnostic PDF reports.
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {labProcessingSamples.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {s.bookingCode}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-mono text-slate-600">{s.sampleCode}</span>
                        <span className="text-slate-300">·</span>
                        <StatusText status={s.processing?.testingStatus || 'queued'} />
                      </div>
                      <p className="text-slate-800">
                        <strong>{s.patientName}</strong> ({s.patientAge}y, {s.patientGender}) —{' '}
                        {s.tests.map((t) => t.itemName).join(', ')}
                      </p>
                      <p className="text-slate-500">
                        Personnel: {s.processing?.assignedPersonnelName || 'Unassigned'} · Reviewer:{' '}
                        {s.processing?.authorizedReviewerName || 'Pending'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      {s.processing && (
                        <button
                          type="button"
                          onClick={() =>
                            setTestingModal({
                              sample: s,
                              testingStatus:
                                s.processing?.testingStatus === 'queued'
                                  ? 'testing_in_progress'
                                  : s.processing?.testingStatus || 'testing_in_progress',
                              assignedPersonnelName:
                                s.processing?.assignedPersonnelName || 'Sandeep Rao (Lab Tech)',
                              authorizedReviewerName:
                                s.processing?.authorizedReviewerName ||
                                `${user?.fullName || 'Dr. Kavitha Iyer'}, MD Pathology`,
                              processingNotes: s.processing?.processingNotes || '',
                            })
                          }
                          className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                        >
                          Update Testing Status
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setUploadModal({
                            sample: s,
                            reviewerName:
                              s.processing?.authorizedReviewerName ||
                              `${user?.fullName || 'Dr. Kavitha Iyer'}, MD Pathology`,
                            reportDate: new Date().toISOString().split('T')[0],
                            notes: 'Assays calibrated against NABL controls. Verified for clinical correlation.',
                            publishImmediately: true,
                            file: null,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>{s.report ? 'Upload Revised PDF' : 'Upload / Generate PDF'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* TAB 3: REPORTS VERIFICATION & PUBLISHING */}
          {tab === 'reports' && (
            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-200 p-4">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Diagnostic PDF Reports & Pathologist Verification Gate ({data?.reports.length ?? 0})
                </h2>
                <p className="text-xs text-slate-500">
                  Patients can ONLY view and download reports once verification status is Verified & Published.
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {(data?.reports || []).map((rep) => (
                  <div
                    key={rep.id}
                    className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="text-xs space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {rep.fileName}
                        </span>
                        <span className="text-slate-300">·</span>
                        <StatusText status={rep.verificationStatus} />
                      </div>
                      <p className="text-slate-500">
                        Report Date: <span className="font-mono">{rep.reportDate}</span> · v
                        {rep.version} · Reviewer: {rep.reviewerName || 'Pending'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => previewReport(rep.id, rep.fileName)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Preview PDF</span>
                      </button>
                      {!rep.isPublished && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => publishExistingReport(rep.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>Verify & Publish to Patient</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </main>

        <MedicalDisclaimerFooter />
      </div>

      {/* Reject Sample Modal */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={submitReject}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                Reject Sample {rejectModal.sample.sampleCode}
              </h3>
              <button type="button" onClick={() => setRejectModal(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Rejecting a specimen alerts Operations and the patient for a complimentary home recollection.
            </p>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Rejection Reason
              </label>
              <textarea
                rows={3}
                required
                value={rejectModal.reason}
                onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })}
                className="w-full rounded-lg border border-slate-200 p-2.5 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              Confirm Rejection & Trigger Recollection
            </button>
          </form>
        </div>
      )}

      {/* Testing Update Modal */}
      {testingModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={submitTestingUpdate}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900">
                Testing Workflow — {testingModal.sample.bookingCode}
              </h3>
              <button type="button" onClick={() => setTestingModal(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Testing Stage</label>
              <select
                value={testingModal.testingStatus}
                onChange={(e) => setTestingModal({ ...testingModal, testingStatus: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
              >
                <option value="queued">Queued</option>
                <option value="testing_in_progress">Testing In Progress (Notifies Patient)</option>
                <option value="completed">Testing Completed</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Assigned Lab Technologist
              </label>
              <input
                type="text"
                value={testingModal.assignedPersonnelName}
                onChange={(e) =>
                  setTestingModal({ ...testingModal, assignedPersonnelName: e.target.value })
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Authorized Pathologist / Reviewer
              </label>
              <input
                type="text"
                value={testingModal.authorizedReviewerName}
                onChange={(e) =>
                  setTestingModal({ ...testingModal, authorizedReviewerName: e.target.value })
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Internal Lab Processing Notes
              </label>
              <textarea
                rows={2}
                value={testingModal.processingNotes}
                onChange={(e) =>
                  setTestingModal({ ...testingModal, processingNotes: e.target.value })
                }
                className="w-full rounded-lg border border-slate-200 p-2.5 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-700"
            >
              Save Testing Status
            </button>
          </form>
        </div>
      )}

      {/* PDF Report Upload / Generation Modal */}
      {uploadModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={submitReportUpload}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Upload Verified PDF Report — {uploadModal.sample.bookingCode}
                </h3>
                <p className="text-xs text-slate-500">
                  Patient: {uploadModal.sample.patientName} · Sample: {uploadModal.sample.sampleCode}
                </p>
              </div>
              <button type="button" onClick={() => setUploadModal(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Authorized Reviewer Name
                </label>
                <input
                  type="text"
                  required
                  value={uploadModal.reviewerName}
                  onChange={(e) => setUploadModal({ ...uploadModal, reviewerName: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Report Date</label>
                <input
                  type="date"
                  required
                  value={uploadModal.reportDate}
                  onChange={(e) => setUploadModal({ ...uploadModal, reportDate: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Attach PDF Report (Optional — leave empty to auto-generate certified clinical PDF)
              </label>
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) =>
                  setUploadModal({ ...uploadModal, file: e.target.files?.[0] || null })
                }
                className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-sky-50 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-sky-700"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Pathologist Remarks
              </label>
              <textarea
                rows={2}
                value={uploadModal.notes}
                onChange={(e) => setUploadModal({ ...uploadModal, notes: e.target.value })}
                className="w-full rounded-lg border border-slate-200 p-2.5 text-xs"
              />
            </div>

            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={uploadModal.publishImmediately}
                onChange={(e) =>
                  setUploadModal({ ...uploadModal, publishImmediately: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 text-sky-600"
              />
              <span>
                Verify and publish immediately to patient portal (uncheck to save as Pending Verification draft first).
              </span>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-700"
            >
              {busy
                ? 'Processing PDF...'
                : uploadModal.file
                  ? 'Upload PDF Report'
                  : 'Generate & Save Clinical PDF Report'}
            </button>
          </form>
        </div>
      )}

      {/* PDF Preview Modal */}
      {pdfPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="font-display text-sm font-bold text-slate-900">{pdfPreview.title}</h3>
              <button type="button" onClick={() => setPdfPreview(null)}>
                <X className="h-5 w-5 text-slate-500" />
              </button>
            </div>
            <iframe title={pdfPreview.title} src={pdfPreview.url} className="h-full w-full flex-1" />
          </div>
        </div>
      )}
    </div>
  );
};
