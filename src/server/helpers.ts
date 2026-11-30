import crypto from 'crypto';
import { desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  bookingTests,
  invoices,
  laboratories,
  laboratoryProcessing,
  medicalReports,
  notifications,
  payments,
  sampleRecords,
  technicianAssignments,
  technicians,
  users,
} from '../db/schema.ts';
import { broadcastEvent } from './realtime.ts';

export async function createNotification(params: {
  userId: number;
  bookingId?: number | null;
  eventType: string;
  title: string;
  body: string;
  metadata?: Record<string, unknown>;
}) {
  try {
    const [inserted] = await db
      .insert(notifications)
      .values({
        userId: params.userId,
        bookingId: params.bookingId ?? null,
        channel: 'in_app',
        eventType: params.eventType,
        title: params.title,
        body: params.body,
        deliveryStatus: 'sent',
        metadata: params.metadata ?? {},
      })
      .returning();

    broadcastEvent({
      type: 'notification:new',
      payload: inserted as unknown as Record<string, unknown>,
      targetUserIds: [params.userId],
    });
    return inserted;
  } catch (err) {
    console.error('Failed to create notification:', err);
    return null;
  }
}

export async function logAudit(params: {
  actorUserId?: number | null;
  actorRole?: string | null;
  action: string;
  entityTable: string;
  entityId?: number | null;
  oldData?: unknown;
  newData?: unknown;
}) {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      actorRole: params.actorRole ?? null,
      action: params.action,
      entityTable: params.entityTable,
      entityId: params.entityId ?? null,
      oldData: params.oldData ?? null,
      newData: params.newData ?? null,
    });
  } catch (err) {
    console.error('Failed to log audit:', err);
  }
}

export function generateBookingCode(): string {
  const year = new Date().getFullYear();
  const num = crypto.randomInt(100000, 999999);
  return `MH-${year}-${num}`;
}

export function verifyRazorpayHmac(orderId: string, paymentId: string, signature: string): boolean {
  const secret = process.env.RAZORPAY_KEY_SECRET || 'sandbox_medihome_razorpay_secret';
  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signSandboxRazorpayPayment(orderId: string, paymentId: string): string {
  const secret = process.env.RAZORPAY_KEY_SECRET || 'sandbox_medihome_razorpay_secret';
  return crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
}

export async function enrichBookings(
  bookingRows: (typeof import('../db/schema.ts').bookings.$inferSelect)[],
  viewerRole: string
) {
  if (bookingRows.length === 0) return [];
  const bookingIds = bookingRows.map((b) => b.id);

  const [
    testsRows,
    samplesRows,
    processingRows,
    reportsRows,
    assignmentsRows,
    paymentsRows,
    invoicesRows,
    allTechs,
    allLabs,
    allUsers,
  ] = await Promise.all([
    db.select().from(bookingTests).where(inArray(bookingTests.bookingId, bookingIds)),
    db.select().from(sampleRecords).where(inArray(sampleRecords.bookingId, bookingIds)),
    db.select().from(laboratoryProcessing).where(inArray(laboratoryProcessing.bookingId, bookingIds)),
    db.select().from(medicalReports).where(inArray(medicalReports.bookingId, bookingIds)),
    db
      .select()
      .from(technicianAssignments)
      .where(inArray(technicianAssignments.bookingId, bookingIds))
      .orderBy(desc(technicianAssignments.assignedAt)),
    db.select().from(payments).where(inArray(payments.bookingId, bookingIds)),
    db.select().from(invoices).where(inArray(invoices.bookingId, bookingIds)),
    db.select().from(technicians),
    db.select().from(laboratories),
    db
      .select({
        id: users.id,
        fullName: users.fullName,
        mobileNumber: users.mobileNumber,
        email: users.email,
      })
      .from(users),
  ]);

  const userMap = new Map(allUsers.map((u) => [u.id, u]));
  const techMap = new Map(
    allTechs.map((t) => {
      const u = userMap.get(t.userId);
      return [
        t.id,
        {
          id: t.id,
          userId: t.userId,
          employeeCode: t.employeeCode,
          fullName: u?.fullName ?? t.employeeCode,
          mobileNumber: u?.mobileNumber ?? '',
          verificationStatus: t.verificationStatus,
          isAvailable: t.isAvailable,
          currentLat: t.currentLat,
          currentLng: t.currentLng,
          lastLocationAt: t.lastLocationAt,
        },
      ];
    })
  );
  const labMap = new Map(allLabs.map((l) => [l.id, l]));

  return bookingRows.map((b) => {
    const rawTech = b.assignedTechnicianId ? techMap.get(b.assignedTechnicianId) ?? null : null;
    const isTrackingActive = [
      'technician_assigned',
      'technician_on_the_way',
      'technician_arrived',
    ].includes(b.status);

    // Privacy safeguard: expose live technician GPS to patient ONLY during active transit
    const technician = rawTech
      ? {
          id: rawTech.id,
          employeeCode: rawTech.employeeCode,
          fullName: rawTech.fullName,
          mobileNumber: rawTech.mobileNumber,
          verificationStatus: rawTech.verificationStatus,
          currentLat: viewerRole === 'patient' && !isTrackingActive ? null : rawTech.currentLat,
          currentLng: viewerRole === 'patient' && !isTrackingActive ? null : rawTech.currentLng,
          lastLocationAt:
            viewerRole === 'patient' && !isTrackingActive ? null : rawTech.lastLocationAt,
        }
      : null;

    const patientUser = userMap.get(b.patientUserId);
    const bReports = reportsRows.filter((r) => {
      if (r.bookingId !== b.id) return false;
      if (viewerRole === 'patient') {
        return r.isPublished && r.verificationStatus === 'verified';
      }
      return true;
    });

    return {
      ...b,
      patientContact: patientUser?.mobileNumber ?? '',
      patientEmail: viewerRole === 'technician' ? undefined : patientUser?.email,
      tests: testsRows.filter((t) => t.bookingId === b.id),
      samples: samplesRows.filter((s) => s.bookingId === b.id),
      processing: processingRows.find((p) => p.bookingId === b.id) ?? null,
      reports: bReports,
      assignment: assignmentsRows.find((a) => a.bookingId === b.id) ?? null,
      payment: paymentsRows.find((p) => p.bookingId === b.id) ?? null,
      invoice: invoicesRows.find((i) => i.bookingId === b.id) ?? null,
      technician,
      laboratory: b.assignedLaboratoryId ? labMap.get(b.assignedLaboratoryId) ?? null : null,
      trackingActive: isTrackingActive,
    };
  });
}
