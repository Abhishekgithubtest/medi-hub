import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  FlaskConical,
  Navigation,
  ShieldCheck,
  TestTube2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { BookingStatus } from '../../types/medihome';

const STATUS_META: Record<
  string,
  { label: string; colorClass: string; Icon: React.ComponentType<{ className?: string }> }
> = {
  booking_confirmed: { label: 'Booking Confirmed', colorClass: 'text-sky-700', Icon: Clock },
  technician_assigned: { label: 'Technician Assigned', colorClass: 'text-sky-700', Icon: UserCheck },
  technician_on_the_way: { label: 'Technician On The Way', colorClass: 'text-sky-700', Icon: Navigation },
  technician_arrived: { label: 'Technician Arrived', colorClass: 'text-emerald-700', Icon: UserCheck },
  sample_collected: { label: 'Sample Collected', colorClass: 'text-amber-700', Icon: TestTube2 },
  sample_submitted_to_lab: { label: 'Submitted to Lab', colorClass: 'text-sky-700', Icon: FlaskConical },
  testing_in_progress: { label: 'Testing In Progress', colorClass: 'text-sky-700', Icon: FlaskConical },
  report_ready: { label: 'Report Ready', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
  cancelled: { label: 'Cancelled', colorClass: 'text-red-700', Icon: XCircle },
  recollection_required: { label: 'Recollection Required', colorClass: 'text-red-700', Icon: AlertTriangle },
  paid: { label: 'Paid', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
  pending: { label: 'Pending', colorClass: 'text-amber-700', Icon: Clock },
  failed: { label: 'Failed', colorClass: 'text-red-700', Icon: XCircle },
  refunded: { label: 'Refunded', colorClass: 'text-slate-600', Icon: Clock },
  handover_pending: { label: 'Awaiting Lab Receipt', colorClass: 'text-amber-700', Icon: Clock },
  submitted_to_lab: { label: 'Received at Lab', colorClass: 'text-sky-700', Icon: CheckCircle2 },
  accepted: { label: 'Accepted', colorClass: 'text-emerald-700', Icon: CheckCircle2 },
  rejected: { label: 'Rejected', colorClass: 'text-red-700', Icon: XCircle },
  verified: { label: 'Verified & Published', colorClass: 'text-emerald-700', Icon: ShieldCheck },
  pending_verification: { label: 'Pending Verification', colorClass: 'text-amber-700', Icon: Clock },
};

// Clean unboxed status display (icon + explicit text label; zero pill capsules)
export const StatusText: React.FC<{ status: BookingStatus | string; className?: string }> = ({
  status,
  className = '',
}) => {
  const meta = STATUS_META[status] || {
    label: status.replace(/_/g, ' '),
    colorClass: 'text-slate-700',
    Icon: Clock,
  };
  const Icon = meta.Icon;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${meta.colorClass} ${className}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span>{meta.label}</span>
    </span>
  );
};

export const MedicalDisclaimerFooter: React.FC = () => (
  <footer className="border-t border-slate-200 bg-white px-6 py-5 text-xs text-slate-500">
    <div className="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p>
        MediHome is a diagnostic sample collection booking and laboratory report management platform. It does not provide medical diagnoses or treatment recommendations. Consult a qualified physician for report interpretation.
      </p>
      <p className="whitespace-nowrap shrink-0 text-slate-400">
        © {new Date().getFullYear()} MediHome Diagnostics
      </p>
    </div>
  </footer>
);
