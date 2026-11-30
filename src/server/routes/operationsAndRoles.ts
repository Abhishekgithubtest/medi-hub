import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  auditLogs,
  bookingTests,
  bookings,
  coupons,
  laboratories,
  laboratoryProcessing,
  laboratoryTests,
  medicalReports,
  operationsStaff,
  payments,
  platformSettings,
  sampleRecords,
  sampleStatusHistory,
  serviceableAreas,
  technicianAssignments,
  technicianLocations,
  technicians,
  testCategories,
  testPackages,
  users,
} from '../../db/schema.ts';
import {
  ensureSeeded,
  ensureStorageDirs,
  EVIDENCE_STORAGE_DIR,
  REPORTS_STORAGE_DIR,
} from '../../db/seed.ts';
import { type AuthRequest, requireAuth, requireRole } from '../../middleware/auth.ts';
import { rankTechniciansForBooking } from '../../lib/geo.ts';
import { generateDiagnosticReportPdf } from '../../lib/pdfGenerator.ts';
import { broadcastEvent } from '../realtime.ts';
import { createNotification, enrichBookings, logAudit } from '../helpers.ts';

ensureStorageDirs();

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(new Error('Only PDF medical reports (max 10 MB) are permitted.'));
  },
});

const evidenceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) cb(null, true);
    else cb(new Error('Only JPG, PNG, or WebP evidence images are allowed.'));
  },
});

export const operationsAndRolesRouter = Router();

// ============================================================================
// 1. PHLEBOTOMIST / TECHNICIAN PORTAL APIs
// ============================================================================

operationsAndRolesRouter.get(
  '/technician/dashboard',
  requireAuth,
  requireRole(['technician', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const user = req.authUser!;
      let techRow = (
        await db.select().from(technicians).where(eq(technicians.userId, user.id)).limit(1)
      )[0];

      // Allow super_admin previewing technician portal to inspect primary demo technician
      if (!techRow && user.role === 'super_admin') {
        techRow = (await db.select().from(technicians).limit(1))[0];
      }
      if (!techRow) return res.status(404).json({ error: 'Technician profile not found.' });

      const [assignedBookings, techUser] = await Promise.all([
        db
          .select()
          .from(bookings)
          .where(eq(bookings.assignedTechnicianId, techRow.id))
          .orderBy(desc(bookings.createdAt)),
        db.select().from(users).where(eq(users.id, techRow.userId)).limit(1),
      ]);

      const enriched = await enrichBookings(assignedBookings, 'technician');
      const todayStr = new Date().toISOString().split('T')[0];

      res.json({
        technician: {
          ...techRow,
          fullName: techUser[0]?.fullName ?? techRow.employeeCode,
          mobileNumber: techUser[0]?.mobileNumber ?? '',
        },
        bookings: enriched,
        stats: {
          todayCount: enriched.filter((b) => b.scheduledDate === todayStr).length,
          pendingAcceptance: enriched.filter((b) => b.status === 'technician_assigned').length,
          activeInProgress: enriched.filter((b) =>
            ['technician_on_the_way', 'technician_arrived', 'sample_collected'].includes(b.status)
          ).length,
          completedCollections: enriched.filter((b) =>
            ['sample_submitted_to_lab', 'testing_in_progress', 'report_ready'].includes(b.status)
          ).length,
        },
      });
    } catch (err) {
      console.error('Technician dashboard error:', err);
      res.status(500).json({ error: 'Unable to load technician dashboard.' });
    }
  }
);

operationsAndRolesRouter.put(
  '/technician/profile',
  requireAuth,
  requireRole(['technician', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const { isAvailable, workingHours } = req.body ?? {};
      const [techRow] = await db
        .select()
        .from(technicians)
        .where(eq(technicians.userId, req.authUser!.id))
        .limit(1);
      const targetId = techRow?.id ?? (await db.select().from(technicians).limit(1))[0]?.id;
      if (!targetId) return res.status(404).json({ error: 'Technician profile not found.' });

      const [updated] = await db
        .update(technicians)
        .set({
          ...(typeof isAvailable === 'boolean' ? { isAvailable } : {}),
          ...(workingHours ? { workingHours } : {}),
          updatedAt: new Date(),
        })
        .where(eq(technicians.id, targetId))
        .returning();

      res.json(updated);
    } catch (err) {
      console.error('Technician profile update error:', err);
      res.status(500).json({ error: 'Failed to update technician availability.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/technician/jobs/:bookingId/status',
  requireAuth,
  requireRole(['technician', 'super_admin']),
  evidenceUpload.single('evidence'),
  async (req: AuthRequest, res) => {
    try {
      const bookingId = Number(req.params.bookingId);
      const {
        action,
        locationSharingConsent,
        patientIdentityVerified,
        sampleCode,
        sampleType,
        collectionTime,
        collectionNotes,
      } = req.body ?? {};

      // CRITICAL WORKFLOW GUARD: Technicians can NEVER directly mark sample as submitted_to_lab
      if (action === 'submit_to_lab' || action === 'sample_submitted_to_lab') {
        return res.status(403).json({
          error:
            'Authorized laboratory staff must verify and confirm physical sample receipt before a sample can be marked Submitted to Laboratory.',
        });
      }

      const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });

      const user = req.authUser!;
      let techId = booking.assignedTechnicianId;
      if (user.role === 'technician') {
        const [tech] = await db.select().from(technicians).where(eq(technicians.userId, user.id)).limit(1);
        if (!tech || booking.assignedTechnicianId !== tech.id) {
          return res.status(403).json({ error: 'Forbidden: This assignment does not belong to you.' });
        }
        techId = tech.id;
      }

      const [assignment] = await db
        .select()
        .from(technicianAssignments)
        .where(eq(technicianAssignments.bookingId, booking.id))
        .orderBy(desc(technicianAssignments.assignedAt))
        .limit(1);

      let nextBookingStatus = booking.status;
      let notifyEvent: { eventType: string; title: string; body: string } | null = null;

      if (action === 'accept') {
        if (assignment) {
          await db
            .update(technicianAssignments)
            .set({ status: 'accepted', acceptedAt: new Date() })
            .where(eq(technicianAssignments.id, assignment.id));
        }
      } else if (action === 'start_journey') {
        if (!locationSharingConsent && locationSharingConsent !== 'true') {
          return res.status(400).json({
            error: 'Explicit GPS location sharing consent is required before starting transit.',
          });
        }
        nextBookingStatus = 'technician_on_the_way';
        if (assignment) {
          await db
            .update(technicianAssignments)
            .set({
              status: 'on_the_way',
              locationSharingConsent: true,
              journeyStartedAt: new Date(),
            })
            .where(eq(technicianAssignments.id, assignment.id));
        }
        notifyEvent = {
          eventType: 'technician_on_the_way',
          title: 'Phlebotomist On The Way',
          body: `Your phlebotomist has started travelling for booking ${booking.bookingCode}. You can now track arrival live.`,
        };
      } else if (action === 'arrive') {
        nextBookingStatus = 'technician_arrived';
        if (assignment) {
          await db
            .update(technicianAssignments)
            .set({ status: 'arrived', arrivedAt: new Date() })
            .where(eq(technicianAssignments.id, assignment.id));
        }
        notifyEvent = {
          eventType: 'technician_arrived',
          title: 'Phlebotomist Arrived',
          body: `Your MediHome phlebotomist has arrived at your home for booking ${booking.bookingCode}.`,
        };
      } else if (action === 'collect_sample') {
        if (!patientIdentityVerified && patientIdentityVerified !== 'true') {
          return res.status(400).json({ error: 'Please verify patient identity before recording collection.' });
        }
        const code = String(sampleCode || `SMP-${crypto.randomInt(10000, 99999)}`).trim().toUpperCase();
        const type = String(sampleType || 'EDTA Whole Blood & Serum').trim();

        let evidencePath: string | null = null;
        if (req.file) {
          const safeExt = req.file.mimetype === 'image/png' ? '.png' : '.jpg';
          const fileName = `ev-${booking.id}-${Date.now()}${safeExt}`;
          fs.writeFileSync(path.join(EVIDENCE_STORAGE_DIR, fileName), req.file.buffer);
          evidencePath = fileName;
        }

        const [sample] = await db
          .insert(sampleRecords)
          .values({
            bookingId: booking.id,
            sampleCode: code,
            sampleType: type,
            status: 'handover_pending',
            collectedByTechnicianId: techId,
            collectionTimestamp: collectionTime ? new Date(collectionTime) : new Date(),
            collectionNotes: collectionNotes ? String(collectionNotes).trim() : null,
            evidenceStoragePath: evidencePath,
            handoverRequestedAt: new Date(),
          })
          .returning();

        await db.insert(sampleStatusHistory).values({
          sampleId: sample.id,
          previousStatus: 'pending_collection',
          newStatus: 'handover_pending',
          changedBy: user.id,
          remarks: `Collected (${code}). Transporting to assigned diagnostic laboratory for staff receipt confirmation.`,
        });

        nextBookingStatus = 'sample_collected';
        if (assignment) {
          await db
            .update(technicianAssignments)
            .set({ status: 'handover_pending', patientIdentityVerified: true })
            .where(eq(technicianAssignments.id, assignment.id));
        }

        notifyEvent = {
          eventType: 'sample_collected',
          title: 'Sample Collected Safely',
          body: `Sample ${code} has been collected for ${booking.bookingCode} and is in cold-chain transit to the laboratory.`,
        };
      } else {
        return res.status(400).json({ error: 'Unsupported technician workflow action.' });
      }

      if (nextBookingStatus !== booking.status) {
        await db
          .update(bookings)
          .set({ status: nextBookingStatus, updatedAt: new Date() })
          .where(eq(bookings.id, booking.id));
      }

      if (notifyEvent) {
        await createNotification({
          userId: booking.patientUserId,
          bookingId: booking.id,
          ...notifyEvent,
        });
      }

      await logAudit({
        actorUserId: user.id,
        actorRole: user.role,
        action: `TECHNICIAN_${String(action).toUpperCase()}`,
        entityTable: 'bookings',
        entityId: booking.id,
        newData: { status: nextBookingStatus },
      });

      const [fresh] = await db.select().from(bookings).where(eq(bookings.id, booking.id)).limit(1);
      const [enriched] = await enrichBookings([fresh], user.role);

      broadcastEvent({
        type: 'booking:updated',
        payload: enriched as unknown as Record<string, unknown>,
        targetRoles: ['operations_manager', 'lab_admin', 'super_admin'],
        targetUserIds: [booking.patientUserId],
        bookingId: booking.id,
      });

      res.json(enriched);
    } catch (err) {
      console.error('Technician workflow error:', err);
      res.status(500).json({ error: 'Failed to update job status.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/technician/location',
  requireAuth,
  requireRole(['technician', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const { bookingId, latitude, longitude, heading, speedMps, accuracyM, consent } = req.body ?? {};
      if (!consent) {
        return res.status(400).json({ error: 'Location sharing consent is required.' });
      }
      if (latitude == null || longitude == null) {
        return res.status(400).json({ error: 'Latitude and longitude are required.' });
      }

      const [booking] = await db.select().from(bookings).where(eq(bookings.id, Number(bookingId))).limit(1);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });

      const activeStates = ['technician_assigned', 'technician_on_the_way', 'technician_arrived'];
      if (!activeStates.includes(booking.status)) {
        return res.status(400).json({ error: 'Location tracking is only allowed during active assigned visits.' });
      }

      const techId = booking.assignedTechnicianId;
      if (!techId) return res.status(400).json({ error: 'No technician assigned to this booking.' });

      await db.insert(technicianLocations).values({
        technicianId: techId,
        bookingId: booking.id,
        latitude: Number(latitude),
        longitude: Number(longitude),
        heading: heading != null ? Number(heading) : null,
        speedMps: speedMps != null ? Number(speedMps) : null,
        accuracyM: accuracyM != null ? Number(accuracyM) : null,
      });

      await db
        .update(technicians)
        .set({
          currentLat: Number(latitude),
          currentLng: Number(longitude),
          lastLocationAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(technicians.id, techId));

      broadcastEvent({
        type: 'tech:location',
        payload: {
          technicianId: techId,
          bookingId: booking.id,
          latitude: Number(latitude),
          longitude: Number(longitude),
          recordedAt: new Date().toISOString(),
        },
        targetRoles: ['operations_manager', 'super_admin'],
        targetUserIds: [booking.patientUserId],
        bookingId: booking.id,
      });

      res.json({ updated: true });
    } catch (err) {
      console.error('Technician GPS error:', err);
      res.status(500).json({ error: 'Failed to update live location.' });
    }
  }
);

// ============================================================================
// 2. OPERATIONS TEAM DASHBOARD APIs
// ============================================================================

operationsAndRolesRouter.get(
  '/operations/overview',
  requireAuth,
  requireRole(['operations_manager', 'super_admin']),
  async (_req, res) => {
    try {
      await ensureSeeded();
      const [allBookings, allTechRows, allUserRows, allLabs, allSamples, allReports, settingsRows] =
        await Promise.all([
          db.select().from(bookings).orderBy(desc(bookings.createdAt)),
          db.select().from(technicians),
          db.select().from(users),
          db.select().from(laboratories),
          db.select().from(sampleRecords),
          db.select().from(medicalReports),
          db.select().from(platformSettings),
        ]);

      const enrichedBookings = await enrichBookings(allBookings, 'operations_manager');
      const userMap = new Map(allUserRows.map((u) => [u.id, u]));
      const todayStr = new Date().toISOString().split('T')[0];

      const kpis = {
        totalBookings: enrichedBookings.length,
        newBookings: enrichedBookings.filter((b) => b.createdAt && new Date(b.createdAt).toISOString().startsWith(todayStr)).length,
        unassignedBookings: enrichedBookings.filter((b) => !b.assignedTechnicianId && b.status === 'booking_confirmed').length,
        assignedBookings: enrichedBookings.filter((b) => b.status === 'technician_assigned').length,
        activeCollections: enrichedBookings.filter((b) =>
          ['technician_on_the_way', 'technician_arrived'].includes(b.status)
        ).length,
        samplesAwaitingLab: enrichedBookings.filter((b) => b.status === 'sample_collected').length,
        samplesUnderTesting: enrichedBookings.filter((b) =>
          ['sample_submitted_to_lab', 'testing_in_progress'].includes(b.status)
        ).length,
        reportsPendingUpload: enrichedBookings.filter((b) =>
          ['sample_submitted_to_lab', 'testing_in_progress'].includes(b.status)
        ).length,
        completedBookings: enrichedBookings.filter((b) => b.status === 'report_ready').length,
        cancelledBookings: enrichedBookings.filter((b) => b.status === 'cancelled').length,
      };

      // Operational Alerts Feed
      const alerts: {
        id: string;
        severity: 'high' | 'medium' | 'info';
        category: string;
        bookingId: number;
        bookingCode: string;
        message: string;
      }[] = [];

      for (const b of enrichedBookings) {
        if (!b.assignedTechnicianId && b.status === 'booking_confirmed') {
          alerts.push({
            id: `unassigned-${b.id}`,
            severity: 'high',
            category: 'Unassigned Booking',
            bookingId: b.id,
            bookingCode: b.bookingCode,
            message: `${b.patientDisplayName} (${b.scheduledDate}, ${b.scheduledSlot}) needs technician assignment.`,
          });
        }
        if (b.status === 'recollection_required') {
          alerts.push({
            id: `recollect-${b.id}`,
            severity: 'high',
            category: 'Sample Rejected / Recollection',
            bookingId: b.id,
            bookingCode: b.bookingCode,
            message: `Lab rejected specimen for ${b.bookingCode}. Reassign phlebotomist for recollection.`,
          });
        }
        if (b.status === 'sample_collected') {
          alerts.push({
            id: `handover-${b.id}`,
            severity: 'medium',
            category: 'Awaiting Lab Submission',
            bookingId: b.id,
            bookingCode: b.bookingCode,
            message: `Sample collected for ${b.bookingCode}; awaiting laboratory receiving staff confirmation.`,
          });
        }
        if (b.status === 'cancelled') {
          alerts.push({
            id: `cancelled-${b.id}`,
            severity: 'info',
            category: 'Cancelled Booking',
            bookingId: b.id,
            bookingCode: b.bookingCode,
            message: `Booking ${b.bookingCode} was cancelled${b.cancellationReason ? `: ${b.cancellationReason}` : '.'}`,
          });
        }
      }

      const techList = allTechRows.map((t) => {
        const u = userMap.get(t.userId);
        return {
          ...t,
          fullName: u?.fullName ?? t.employeeCode,
          mobileNumber: u?.mobileNumber ?? '',
          email: u?.email ?? '',
          assignedJobsCount: enrichedBookings.filter(
            (b) =>
              b.assignedTechnicianId === t.id &&
              !['report_ready', 'cancelled'].includes(b.status)
          ).length,
        };
      });

      const settingsMap = Object.fromEntries(settingsRows.map((s) => [s.key, s.value]));

      res.json({
        kpis,
        bookings: enrichedBookings,
        technicians: techList,
        laboratories: allLabs,
        alerts,
        samplesCount: allSamples.length,
        reportsCount: allReports.length,
        settings: settingsMap,
      });
    } catch (err) {
      console.error('Operations overview error:', err);
      res.status(500).json({ error: 'Unable to load operations overview.' });
    }
  }
);

operationsAndRolesRouter.get(
  '/operations/bookings/:id/suggest-technicians',
  requireAuth,
  requireRole(['operations_manager', 'super_admin']),
  async (req, res) => {
    try {
      const bookingId = Number(req.params.id);
      const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });

      const [allTechRows, allUserRows, sameSlotBookings, bTests, allTests] = await Promise.all([
        db.select().from(technicians),
        db.select().from(users),
        db
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.scheduledDate, booking.scheduledDate),
              eq(bookings.scheduledSlot, booking.scheduledSlot)
            )
          ),
        db.select().from(bookingTests).where(eq(bookingTests.bookingId, booking.id)),
        db.select().from(laboratoryTests),
      ]);

      const userMap = new Map(allUserRows.map((u) => [u.id, u]));
      const testMap = new Map(allTests.map((t) => [t.id, t]));
      const reqSkills = new Set<string>(['venipuncture']);
      for (const bt of bTests) {
        const t = bt.testId ? testMap.get(bt.testId) : null;
        if (t?.requiredSkill) reqSkills.add(t.requiredSkill);
      }

      const conflictingIds = new Set(
        sameSlotBookings
          .filter(
            (b) =>
              b.id !== booking.id &&
              b.assignedTechnicianId != null &&
              !['cancelled', 'report_ready'].includes(b.status)
          )
          .map((b) => b.assignedTechnicianId!)
      );

      const snapshot = booking.addressSnapshot as { serviceableAreaId?: number | null } | null;

      const ranked = rankTechniciansForBooking({
        collectionLat: booking.collectionLat,
        collectionLng: booking.collectionLng,
        scheduledDate: booking.scheduledDate,
        scheduledSlot: booking.scheduledSlot,
        bookingServiceAreaId: snapshot?.serviceableAreaId ?? null,
        requiredSkills: Array.from(reqSkills),
        technicians: allTechRows.map((t) => ({
          id: t.id,
          userId: t.userId,
          employeeCode: t.employeeCode,
          fullName: userMap.get(t.userId)?.fullName ?? t.employeeCode,
          mobileNumber: userMap.get(t.userId)?.mobileNumber ?? '',
          verificationStatus: t.verificationStatus,
          isAvailable: t.isAvailable,
          workingHours: (t.workingHours as { start: string; end: string; days: number[] }) || {
            start: '06:30',
            end: '20:30',
            days: [1, 2, 3, 4, 5, 6, 7],
          },
          skills: (t.skills as string[]) || ['venipuncture'],
          maxConcurrentJobs: t.maxConcurrentJobs,
          activeWorkload: t.activeWorkload,
          homeServiceAreaId: t.homeServiceAreaId,
          assignedLaboratoryId: t.assignedLaboratoryId,
          currentLat: t.currentLat,
          currentLng: t.currentLng,
        })),
        conflictingTechnicianIds: conflictingIds,
      });

      res.json({ bookingId: booking.id, bookingCode: booking.bookingCode, candidates: ranked });
    } catch (err) {
      console.error('Suggest technicians error:', err);
      res.status(500).json({ error: 'Unable to calculate technician suggestions.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/operations/bookings/:id/assign',
  requireAuth,
  requireRole(['operations_manager', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      const { technicianId, assignmentMode, suitabilityScore, laboratoryId } = req.body ?? {};
      const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });

      const [tech] = await db
        .select()
        .from(technicians)
        .where(eq(technicians.id, Number(technicianId)))
        .limit(1);
      if (!tech) return res.status(404).json({ error: 'Technician not found.' });

      const [techUser] = await db.select().from(users).where(eq(users.id, tech.userId)).limit(1);

      // Decrement previous technician workload if reassigning
      if (booking.assignedTechnicianId && booking.assignedTechnicianId !== tech.id) {
        const [prevTech] = await db
          .select()
          .from(technicians)
          .where(eq(technicians.id, booking.assignedTechnicianId))
          .limit(1);
        if (prevTech) {
          await db
            .update(technicians)
            .set({ activeWorkload: Math.max(0, prevTech.activeWorkload - 1) })
            .where(eq(technicians.id, prevTech.id));
        }
      }

      const assignedLabId = Number(laboratoryId) || tech.assignedLaboratoryId || booking.assignedLaboratoryId;

      await db.insert(technicianAssignments).values({
        bookingId: booking.id,
        technicianId: tech.id,
        assignedBy: req.authUser!.id,
        assignmentMode: String(assignmentMode || 'manual'),
        suitabilityScore: suitabilityScore != null ? String(suitabilityScore) : null,
        status: 'pending_acceptance',
      });

      await db
        .update(bookings)
        .set({
          assignedTechnicianId: tech.id,
          assignedLaboratoryId: assignedLabId,
          status: 'technician_assigned',
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, booking.id));

      await db
        .update(technicians)
        .set({ activeWorkload: tech.activeWorkload + 1, updatedAt: new Date() })
        .where(eq(technicians.id, tech.id));

      await Promise.all([
        createNotification({
          userId: booking.patientUserId,
          bookingId: booking.id,
          eventType: 'technician_assigned',
          title: 'Phlebotomist Assigned',
          body: `${techUser?.fullName || tech.employeeCode} has been assigned for booking ${booking.bookingCode}.`,
        }),
        createNotification({
          userId: tech.userId,
          bookingId: booking.id,
          eventType: 'technician_assigned',
          title: 'New Home Collection Assignment',
          body: `Booking ${booking.bookingCode} (${booking.patientDisplayName}, ${booking.scheduledSlot}) assigned to you.`,
        }),
        logAudit({
          actorUserId: req.authUser!.id,
          actorRole: req.authUser!.role,
          action: 'TECHNICIAN_ASSIGNED',
          entityTable: 'bookings',
          entityId: booking.id,
          newData: { technicianId: tech.id, assignmentMode },
        }),
      ]);

      const [fresh] = await db.select().from(bookings).where(eq(bookings.id, booking.id)).limit(1);
      const [enriched] = await enrichBookings([fresh], req.authUser!.role);

      broadcastEvent({
        type: 'booking:updated',
        payload: enriched as unknown as Record<string, unknown>,
        targetRoles: ['operations_manager', 'super_admin'],
        targetUserIds: [booking.patientUserId, tech.userId],
        bookingId: booking.id,
      });

      res.json(enriched);
    } catch (err) {
      console.error('Assign technician error:', err);
      res.status(500).json({ error: 'Failed to assign technician.' });
    }
  }
);

operationsAndRolesRouter.put(
  '/operations/bookings/:id/reschedule',
  requireAuth,
  requireRole(['operations_manager', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      const { scheduledDate, scheduledSlot } = req.body ?? {};
      if (!scheduledDate || !scheduledSlot) {
        return res.status(400).json({ error: 'New date and time slot are required.' });
      }
      const [updated] = await db
        .update(bookings)
        .set({
          scheduledDate: String(scheduledDate),
          scheduledSlot: String(scheduledSlot),
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, bookingId))
        .returning();
      if (!updated) return res.status(404).json({ error: 'Booking not found.' });

      await createNotification({
        userId: updated.patientUserId,
        bookingId: updated.id,
        eventType: 'booking_rescheduled',
        title: 'Appointment Rescheduled',
        body: `Booking ${updated.bookingCode} has been rescheduled to ${scheduledDate} (${scheduledSlot}).`,
      });

      res.json(updated);
    } catch (err) {
      console.error('Reschedule error:', err);
      res.status(500).json({ error: 'Failed to reschedule booking.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/operations/bookings/:id/cancel',
  requireAuth,
  requireRole(['operations_manager', 'super_admin', 'patient']),
  async (req: AuthRequest, res) => {
    try {
      const bookingId = Number(req.params.id);
      const { reason } = req.body ?? {};
      const [existing] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
      if (!existing) return res.status(404).json({ error: 'Booking not found.' });

      if (req.authUser!.role === 'patient' && existing.patientUserId !== req.authUser!.id) {
        return res.status(403).json({ error: 'Forbidden' });
      }

      const nextPaymentStatus = existing.paymentStatus === 'paid' ? 'refunded' : existing.paymentStatus;

      const [updated] = await db
        .update(bookings)
        .set({
          status: 'cancelled',
          paymentStatus: nextPaymentStatus,
          cancellationReason: String(reason || 'Cancelled upon request'),
          updatedAt: new Date(),
        })
        .where(eq(bookings.id, bookingId))
        .returning();

      if (nextPaymentStatus === 'refunded') {
        await db
          .update(payments)
          .set({ status: 'refunded', updatedAt: new Date() })
          .where(eq(payments.bookingId, bookingId));
      }

      if (existing.assignedTechnicianId) {
        const [tech] = await db
          .select()
          .from(technicians)
          .where(eq(technicians.id, existing.assignedTechnicianId))
          .limit(1);
        if (tech) {
          await db
            .update(technicians)
            .set({ activeWorkload: Math.max(0, tech.activeWorkload - 1) })
            .where(eq(technicians.id, tech.id));
        }
      }

      await createNotification({
        userId: existing.patientUserId,
        bookingId: existing.id,
        eventType: 'booking_cancelled',
        title: 'Booking Cancelled',
        body: `Booking ${existing.bookingCode} has been cancelled.${nextPaymentStatus === 'refunded' ? ' Refund initiated.' : ''}`,
      });

      await logAudit({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'BOOKING_CANCELLED',
        entityTable: 'bookings',
        entityId: existing.id,
        newData: { reason },
      });

      res.json(updated);
    } catch (err) {
      console.error('Cancel booking error:', err);
      res.status(500).json({ error: 'Failed to cancel booking.' });
    }
  }
);

// ============================================================================
// 3. LABORATORY ADMIN PORTAL APIs
// ============================================================================

operationsAndRolesRouter.get(
  '/laboratory/dashboard',
  requireAuth,
  requireRole(['lab_admin', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      await ensureSeeded();
      const [staffRow] = await db
        .select()
        .from(operationsStaff)
        .where(eq(operationsStaff.userId, req.authUser!.id))
        .limit(1);
      const labRows = await db.select().from(laboratories);
      const activeLab =
        labRows.find((l) => l.id === staffRow?.laboratoryId) || labRows[0] || null;

      const [samples, processing, reports, allBookings, allTechs, allUsers, allBookingTests] =
        await Promise.all([
          db.select().from(sampleRecords).orderBy(desc(sampleRecords.createdAt)),
          db.select().from(laboratoryProcessing).orderBy(desc(laboratoryProcessing.createdAt)),
          db.select().from(medicalReports).orderBy(desc(medicalReports.createdAt)),
          db.select().from(bookings),
          db.select().from(technicians),
          db.select().from(users),
          db.select().from(bookingTests),
        ]);

      const bookingMap = new Map(allBookings.map((b) => [b.id, b]));
      const userMap = new Map(allUsers.map((u) => [u.id, u]));
      const techMap = new Map(
        allTechs.map((t) => [
          t.id,
          { ...t, fullName: userMap.get(t.userId)?.fullName ?? t.employeeCode },
        ])
      );

      const enrichedSamples = samples.map((s) => {
        const b = bookingMap.get(s.bookingId);
        const tech = s.collectedByTechnicianId ? techMap.get(s.collectedByTechnicianId) : null;
        const receiver = s.receivedByLabStaffId ? userMap.get(s.receivedByLabStaffId) : null;
        const proc = processing.find((p) => p.sampleId === s.id || p.bookingId === s.bookingId) ?? null;
        const rep = reports.find((r) => r.bookingId === s.bookingId) ?? null;
        return {
          ...s,
          bookingCode: b?.bookingCode ?? '',
          bookingStatus: b?.status ?? '',
          patientId: b?.patientUserId ?? null,
          patientName: b?.patientDisplayName ?? '',
          patientAge: b?.patientAge ?? 0,
          patientGender: b?.patientGender ?? '',
          tests: allBookingTests.filter((bt) => bt.bookingId === s.bookingId),
          technicianName: tech?.fullName ?? 'Unassigned',
          technicianCode: tech?.employeeCode ?? '',
          receivedByName: receiver?.fullName ?? null,
          processing: proc,
          report: rep,
        };
      });

      const stats = {
        incomingSamples: enrichedSamples.filter((s) => s.status === 'handover_pending').length,
        samplesReceived: enrichedSamples.filter((s) => ['submitted_to_lab', 'accepted'].includes(s.status)).length,
        underProcessing: processing.filter((p) => p.testingStatus === 'testing_in_progress').length,
        recollectionRequired: enrichedSamples.filter((s) => s.status === 'rejected').length,
        completedTests: processing.filter((p) => p.testingStatus === 'completed').length,
        reportsPendingVerification: reports.filter((r) => r.verificationStatus === 'pending_verification').length,
        reportsUploaded: reports.filter((r) => r.isPublished).length,
      };

      res.json({
        laboratory: activeLab,
        stats,
        samples: enrichedSamples,
        reports,
      });
    } catch (err) {
      console.error('Laboratory dashboard error:', err);
      res.status(500).json({ error: 'Unable to load laboratory portal.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/laboratory/samples/:sampleId/confirm-receipt',
  requireAuth,
  requireRole(['lab_admin', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const sampleId = Number(req.params.sampleId);
      const { accept, rejectionReason, verifiedSampleCode } = req.body ?? {};
      const [sample] = await db.select().from(sampleRecords).where(eq(sampleRecords.id, sampleId)).limit(1);
      if (!sample) return res.status(404).json({ error: 'Sample record not found.' });

      const [booking] = await db.select().from(bookings).where(eq(bookings.id, sample.bookingId)).limit(1);
      if (!booking) return res.status(404).json({ error: 'Associated booking not found.' });

      const labId = booking.assignedLaboratoryId || (await db.select().from(laboratories).limit(1))[0]?.id;

      if (accept) {
        await db
          .update(sampleRecords)
          .set({
            status: 'submitted_to_lab',
            sampleCode: verifiedSampleCode ? String(verifiedSampleCode).trim().toUpperCase() : sample.sampleCode,
            receivedByLabStaffId: req.authUser!.id,
            receivedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(sampleRecords.id, sample.id));

        await db.insert(sampleStatusHistory).values({
          sampleId: sample.id,
          previousStatus: sample.status,
          newStatus: 'submitted_to_lab',
          changedBy: req.authUser!.id,
          remarks: `Physical sample receipt confirmed by ${req.authUser!.fullName}.`,
        });

        await db
          .update(bookings)
          .set({ status: 'sample_submitted_to_lab', updatedAt: new Date() })
          .where(eq(bookings.id, booking.id));

        await db.insert(laboratoryProcessing).values({
          bookingId: booking.id,
          laboratoryId: labId!,
          sampleId: sample.id,
          testingStatus: 'queued',
        });

        // Complete technician assignment and free workload slot
        if (booking.assignedTechnicianId) {
          await db
            .update(technicianAssignments)
            .set({ status: 'completed', completedAt: new Date() })
            .where(eq(technicianAssignments.bookingId, booking.id));
          const [tech] = await db
            .select()
            .from(technicians)
            .where(eq(technicians.id, booking.assignedTechnicianId))
            .limit(1);
          if (tech) {
            await db
              .update(technicians)
              .set({ activeWorkload: Math.max(0, tech.activeWorkload - 1) })
              .where(eq(technicians.id, tech.id));
          }
        }

        await createNotification({
          userId: booking.patientUserId,
          bookingId: booking.id,
          eventType: 'sample_submitted_to_lab',
          title: 'Sample Received at Laboratory',
          body: `The diagnostic laboratory has confirmed receipt of sample ${sample.sampleCode} for ${booking.bookingCode}.`,
        });
      } else {
        const reason = String(rejectionReason || 'Sample hemolyzed or insufficient volume');
        await db
          .update(sampleRecords)
          .set({
            status: 'rejected',
            receivedByLabStaffId: req.authUser!.id,
            receivedAt: new Date(),
            rejectionReason: reason,
            updatedAt: new Date(),
          })
          .where(eq(sampleRecords.id, sample.id));

        await db.insert(sampleStatusHistory).values({
          sampleId: sample.id,
          previousStatus: sample.status,
          newStatus: 'rejected',
          changedBy: req.authUser!.id,
          remarks: `Sample rejected: ${reason}`,
        });

        await db
          .update(bookings)
          .set({ status: 'recollection_required', updatedAt: new Date() })
          .where(eq(bookings.id, booking.id));

        await createNotification({
          userId: booking.patientUserId,
          bookingId: booking.id,
          eventType: 'recollection_required',
          title: 'Complimentary Sample Recollection Requested',
          body: `Our laboratory team requested a fresh sample for ${booking.bookingCode} (${reason}). Operations will coordinate a free revisit.`,
        });
      }

      await logAudit({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: accept ? 'LAB_SAMPLE_RECEIPT_CONFIRMED' : 'LAB_SAMPLE_REJECTED',
        entityTable: 'sample_records',
        entityId: sample.id,
        newData: { accept, rejectionReason },
      });

      broadcastEvent({
        type: 'sample:updated',
        payload: { sampleId: sample.id, bookingId: booking.id, accepted: Boolean(accept) },
        targetRoles: ['operations_manager', 'lab_admin', 'super_admin', 'technician'],
        targetUserIds: [booking.patientUserId],
        bookingId: booking.id,
      });

      res.json({ ok: true });
    } catch (err) {
      console.error('Lab confirm receipt error:', err);
      res.status(500).json({ error: 'Failed to record sample receipt decision.' });
    }
  }
);

operationsAndRolesRouter.put(
  '/laboratory/processing/:id',
  requireAuth,
  requireRole(['lab_admin', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const procId = Number(req.params.id);
      const { testingStatus, assignedPersonnelName, processingNotes, authorizedReviewerName } =
        req.body ?? {};

      const [existing] = await db
        .select()
        .from(laboratoryProcessing)
        .where(eq(laboratoryProcessing.id, procId))
        .limit(1);
      if (!existing) return res.status(404).json({ error: 'Processing record not found.' });

      const [updated] = await db
        .update(laboratoryProcessing)
        .set({
          testingStatus: String(testingStatus || existing.testingStatus),
          assignedPersonnelName: assignedPersonnelName ?? existing.assignedPersonnelName,
          processingNotes: processingNotes ?? existing.processingNotes,
          authorizedReviewerName: authorizedReviewerName ?? existing.authorizedReviewerName,
          reviewerUserId: req.authUser!.id,
          startedAt:
            testingStatus === 'testing_in_progress' && !existing.startedAt
              ? new Date()
              : existing.startedAt,
          completedAt: testingStatus === 'completed' ? new Date() : existing.completedAt,
          updatedAt: new Date(),
        })
        .where(eq(laboratoryProcessing.id, procId))
        .returning();

      if (testingStatus === 'testing_in_progress') {
        await db
          .update(bookings)
          .set({ status: 'testing_in_progress', updatedAt: new Date() })
          .where(eq(bookings.id, existing.bookingId));

        const [b] = await db.select().from(bookings).where(eq(bookings.id, existing.bookingId)).limit(1);
        if (b) {
          await createNotification({
            userId: b.patientUserId,
            bookingId: b.id,
            eventType: 'testing_in_progress',
            title: 'Laboratory Testing In Progress',
            body: `Your diagnostic sample for ${b.bookingCode} is now undergoing laboratory analysis.`,
          });
        }
      }

      res.json(updated);
    } catch (err) {
      console.error('Lab processing update error:', err);
      res.status(500).json({ error: 'Failed to update testing workflow.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/laboratory/reports/upload',
  requireAuth,
  requireRole(['lab_admin', 'super_admin']),
  pdfUpload.single('reportPdf'),
  async (req: AuthRequest, res) => {
    try {
      const { bookingId, reportDate, reviewerName, publishImmediately, notes } = req.body ?? {};
      const [booking] = await db
        .select()
        .from(bookings)
        .where(eq(bookings.id, Number(bookingId)))
        .limit(1);
      if (!booking) return res.status(404).json({ error: 'Booking not found.' });

      const [bTests, bSamples, labRows, prevReports] = await Promise.all([
        db.select().from(bookingTests).where(eq(bookingTests.bookingId, booking.id)),
        db.select().from(sampleRecords).where(eq(sampleRecords.bookingId, booking.id)),
        db.select().from(laboratories),
        db.select().from(medicalReports).where(eq(medicalReports.bookingId, booking.id)),
      ]);

      const lab =
        labRows.find((l) => l.id === booking.assignedLaboratoryId) || labRows[0];
      const nextVersion = prevReports.length + 1;
      const effectiveDate = String(reportDate || new Date().toISOString().split('T')[0]);
      const effectiveReviewer = String(reviewerName || `${req.authUser!.fullName}, MD Pathology`);

      let pdfBuffer: Buffer;
      let fileName: string;

      if (req.file) {
        pdfBuffer = req.file.buffer;
        fileName = path.basename(req.file.originalname).replace(/[^a-zA-Z0-9._-]/g, '_');
      } else {
        // Generate standards-compliant verified clinical PDF report
        fileName = `MediHome-Report-${booking.bookingCode}-v${nextVersion}.pdf`;
        pdfBuffer = generateDiagnosticReportPdf({
          bookingCode: booking.bookingCode,
          patientName: booking.patientDisplayName,
          patientAge: booking.patientAge,
          patientGender: booking.patientGender,
          sampleCode: bSamples[0]?.sampleCode ?? 'SMP-VERIFIED',
          reportDate: effectiveDate,
          laboratoryName: lab?.name ?? 'MediHome Reference Laboratory',
          nablId: lab?.nablAccreditationId ?? 'NABL-MC-4102',
          reviewerName: effectiveReviewer,
          tests: bTests.map((t) => ({ name: t.itemName, sampleType: t.sampleType })),
          notes: notes ? String(notes) : undefined,
        });
      }

      const storedFileName = `${booking.bookingCode}-v${nextVersion}-${Date.now()}.pdf`;
      fs.writeFileSync(path.join(REPORTS_STORAGE_DIR, storedFileName), pdfBuffer);

      const shouldPublish = publishImmediately === true || publishImmediately === 'true';

      // Mark previous versions replaced if publishing a new verified version
      if (prevReports.length > 0 && shouldPublish) {
        await db
          .update(medicalReports)
          .set({ verificationStatus: 'replaced', isPublished: false })
          .where(eq(medicalReports.bookingId, booking.id));
      }

      const [createdReport] = await db
        .insert(medicalReports)
        .values({
          bookingId: booking.id,
          patientUserId: booking.patientUserId,
          laboratoryId: lab.id,
          storagePath: storedFileName,
          fileName,
          fileSizeBytes: pdfBuffer.length,
          reportDate: effectiveDate,
          version: nextVersion,
          verificationStatus: shouldPublish ? 'verified' : 'pending_verification',
          uploadedBy: req.authUser!.id,
          verifiedBy: shouldPublish ? req.authUser!.id : null,
          verifiedAt: shouldPublish ? new Date() : null,
          isPublished: shouldPublish,
          publishedAt: shouldPublish ? new Date() : null,
          reviewerName: effectiveReviewer,
        })
        .returning();

      await db
        .update(laboratoryProcessing)
        .set({
          testingStatus: 'completed',
          authorizedReviewerName: effectiveReviewer,
          reviewerUserId: req.authUser!.id,
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(laboratoryProcessing.bookingId, booking.id));

      if (shouldPublish) {
        await db
          .update(bookings)
          .set({ status: 'report_ready', updatedAt: new Date() })
          .where(eq(bookings.id, booking.id));

        await createNotification({
          userId: booking.patientUserId,
          bookingId: booking.id,
          eventType: 'report_ready',
          title: 'Diagnostic Report Ready',
          body: `Your verified diagnostic PDF report for ${booking.bookingCode} is now ready to view and download.`,
        });
      }

      await logAudit({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: shouldPublish ? 'REPORT_UPLOADED_AND_PUBLISHED' : 'REPORT_UPLOADED_PENDING',
        entityTable: 'medical_reports',
        entityId: createdReport.id,
        newData: { bookingCode: booking.bookingCode, version: nextVersion, reviewer: effectiveReviewer },
      });

      broadcastEvent({
        type: 'booking:updated',
        payload: { id: booking.id, status: shouldPublish ? 'report_ready' : booking.status },
        targetRoles: ['operations_manager', 'lab_admin', 'super_admin'],
        targetUserIds: [booking.patientUserId],
        bookingId: booking.id,
      });

      res.status(201).json(createdReport);
    } catch (err) {
      console.error('Upload report error:', err);
      res.status(500).json({ error: 'Failed to upload diagnostic report.' });
    }
  }
);

operationsAndRolesRouter.put(
  '/laboratory/reports/:id/publish',
  requireAuth,
  requireRole(['lab_admin', 'super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const reportId = Number(req.params.id);
      const [report] = await db
        .select()
        .from(medicalReports)
        .where(eq(medicalReports.id, reportId))
        .limit(1);
      if (!report) return res.status(404).json({ error: 'Report not found.' });

      const [updated] = await db
        .update(medicalReports)
        .set({
          verificationStatus: 'verified',
          verifiedBy: req.authUser!.id,
          verifiedAt: new Date(),
          isPublished: true,
          publishedAt: new Date(),
        })
        .where(eq(medicalReports.id, reportId))
        .returning();

      await db
        .update(bookings)
        .set({ status: 'report_ready', updatedAt: new Date() })
        .where(eq(bookings.id, report.bookingId));

      await createNotification({
        userId: report.patientUserId,
        bookingId: report.bookingId,
        eventType: 'report_ready',
        title: 'Verified Medical Report Published',
        body: `Your verified diagnostic PDF report (${report.fileName}) is ready to view in your MediHome account.`,
      });

      await logAudit({
        actorUserId: req.authUser!.id,
        actorRole: req.authUser!.role,
        action: 'REPORT_VERIFIED_AND_PUBLISHED',
        entityTable: 'medical_reports',
        entityId: report.id,
      });

      res.json(updated);
    } catch (err) {
      console.error('Publish report error:', err);
      res.status(500).json({ error: 'Failed to publish report.' });
    }
  }
);

// ============================================================================
// 4. SUPER ADMIN DASHBOARD APIs
// ============================================================================

operationsAndRolesRouter.get(
  '/admin/overview',
  requireAuth,
  requireRole(['super_admin']),
  async (_req, res) => {
    try {
      await ensureSeeded();
      const [
        allUsers,
        allTechs,
        allLabs,
        allCategories,
        allTests,
        allPackages,
        allAreas,
        allCoupons,
        allBookings,
        allPayments,
        allSettings,
        recentAudits,
      ] = await Promise.all([
        db
          .select({
            id: users.id,
            fullName: users.fullName,
            email: users.email,
            mobileNumber: users.mobileNumber,
            role: users.role,
            isActive: users.isActive,
            createdAt: users.createdAt,
          })
          .from(users)
          .orderBy(desc(users.createdAt)),
        db.select().from(technicians),
        db.select().from(laboratories),
        db.select().from(testCategories).orderBy(testCategories.displayOrder),
        db.select().from(laboratoryTests),
        db.select().from(testPackages),
        db.select().from(serviceableAreas),
        db.select().from(coupons),
        db.select().from(bookings).orderBy(desc(bookings.createdAt)),
        db.select().from(payments),
        db.select().from(platformSettings),
        db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(40),
      ]);

      const totalRevenueInr = allPayments
        .filter((p) => p.status === 'paid')
        .reduce((acc, p) => acc + Number(p.amountInr), 0);

      const statusBreakdown = allBookings.reduce<Record<string, number>>((acc, b) => {
        acc[b.status] = (acc[b.status] || 0) + 1;
        return acc;
      }, {});

      res.json({
        summary: {
          totalPatients: allUsers.filter((u) => u.role === 'patient').length,
          totalTechnicians: allTechs.length,
          totalLaboratories: allLabs.length,
          totalBookings: allBookings.length,
          totalRevenueInr: Number(totalRevenueInr.toFixed(2)),
          activeServiceAreas: allAreas.filter((a) => a.isActive).length,
          statusBreakdown,
        },
        users: allUsers,
        technicians: allTechs,
        laboratories: allLabs,
        categories: allCategories,
        tests: allTests,
        packages: allPackages,
        serviceableAreas: allAreas,
        coupons: allCoupons,
        settings: Object.fromEntries(allSettings.map((s) => [s.key, s.value])),
        auditLogs: recentAudits,
      });
    } catch (err) {
      console.error('Admin overview error:', err);
      res.status(500).json({ error: 'Unable to load Super Admin dashboard.' });
    }
  }
);

operationsAndRolesRouter.put(
  '/admin/settings',
  requireAuth,
  requireRole(['super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const { key, value } = req.body ?? {};
      if (!key || typeof value !== 'object') {
        return res.status(400).json({ error: 'Setting key and JSON value are required.' });
      }
      const [updated] = await db
        .insert(platformSettings)
        .values({ key: String(key), value, updatedBy: req.authUser!.id, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: platformSettings.key,
          set: { value, updatedBy: req.authUser!.id, updatedAt: new Date() },
        })
        .returning();

      await logAudit({
        actorUserId: req.authUser!.id,
        actorRole: 'super_admin',
        action: 'SETTING_UPDATED',
        entityTable: 'platform_settings',
        newData: { key, value },
      });

      res.json(updated);
    } catch (err) {
      console.error('Update setting error:', err);
      res.status(500).json({ error: 'Failed to save platform setting.' });
    }
  }
);

operationsAndRolesRouter.put(
  '/admin/users/:id/role',
  requireAuth,
  requireRole(['super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const targetUserId = Number(req.params.id);
      const { role, isActive } = req.body ?? {};
      const validRoles = ['patient', 'technician', 'operations_manager', 'lab_admin', 'super_admin'];
      if (role && !validRoles.includes(role)) {
        return res.status(400).json({ error: 'Invalid role specified.' });
      }
      const [updated] = await db
        .update(users)
        .set({
          ...(role ? { role } : {}),
          ...(typeof isActive === 'boolean' ? { isActive } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, targetUserId))
        .returning();
      if (!updated) return res.status(404).json({ error: 'User not found.' });

      await logAudit({
        actorUserId: req.authUser!.id,
        actorRole: 'super_admin',
        action: 'USER_ROLE_UPDATED',
        entityTable: 'users',
        entityId: targetUserId,
        newData: { role: updated.role, isActive: updated.isActive },
      });
      res.json(updated);
    } catch (err) {
      console.error('Update user role error:', err);
      res.status(500).json({ error: 'Failed to update user role.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/admin/tests',
  requireAuth,
  requireRole(['super_admin']),
  async (req: AuthRequest, res) => {
    try {
      const {
        categoryId,
        testCode,
        name,
        description,
        priceInr,
        discountedPriceInr,
        preparationInstructions,
        fastingRequired,
        fastingHours,
        reportDeliveryEstimate,
        sampleType,
      } = req.body ?? {};
      if (!categoryId || !testCode || !name || !priceInr || !sampleType) {
        return res.status(400).json({ error: 'Category, code, name, price, and sample type are required.' });
      }
      const [created] = await db
        .insert(laboratoryTests)
        .values({
          categoryId: Number(categoryId),
          testCode: String(testCode).trim().toUpperCase(),
          name: String(name).trim(),
          description: String(description || 'Clinical laboratory assay.').trim(),
          priceInr: Number(priceInr).toFixed(2),
          discountedPriceInr: discountedPriceInr ? Number(discountedPriceInr).toFixed(2) : null,
          preparationInstructions: String(preparationInstructions || 'No special preparation required.'),
          fastingRequired: Boolean(fastingRequired),
          fastingHours: Number(fastingHours || 0),
          reportDeliveryEstimate: String(reportDeliveryEstimate || 'Within 24 hours'),
          sampleType: String(sampleType).trim(),
        })
        .returning();
      res.status(201).json(created);
    } catch (err) {
      console.error('Create test error:', err);
      res.status(500).json({ error: 'Failed to create laboratory test.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/admin/serviceable-areas',
  requireAuth,
  requireRole(['super_admin']),
  async (req, res) => {
    try {
      const { city, areaName, pincode, centerLat, centerLng, radiusKm } = req.body ?? {};
      if (!city || !areaName || !pincode || centerLat == null || centerLng == null) {
        return res.status(400).json({ error: 'All serviceable area fields are required.' });
      }
      const [created] = await db
        .insert(serviceableAreas)
        .values({
          city: String(city).trim(),
          areaName: String(areaName).trim(),
          pincode: String(pincode).trim(),
          centerLat: Number(centerLat),
          centerLng: Number(centerLng),
          radiusKm: Number(radiusKm || 12),
        })
        .returning();
      res.status(201).json(created);
    } catch (err) {
      console.error('Create serviceable area error:', err);
      res.status(500).json({ error: 'Failed to add serviceable area.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/admin/coupons',
  requireAuth,
  requireRole(['super_admin']),
  async (req, res) => {
    try {
      const { code, description, discountType, discountValue, maxDiscountInr, minOrderInr } =
        req.body ?? {};
      if (!code || !discountType || !discountValue) {
        return res.status(400).json({ error: 'Coupon code, type, and discount value are required.' });
      }
      const [created] = await db
        .insert(coupons)
        .values({
          code: String(code).trim().toUpperCase(),
          description: String(description || ''),
          discountType: String(discountType),
          discountValue: Number(discountValue).toFixed(2),
          maxDiscountInr: maxDiscountInr ? Number(maxDiscountInr).toFixed(2) : null,
          minOrderInr: Number(minOrderInr || 0).toFixed(2),
          validUntil: new Date(Date.now() + 180 * 86400000),
        })
        .returning();
      res.status(201).json(created);
    } catch (err) {
      console.error('Create coupon error:', err);
      res.status(500).json({ error: 'Failed to create coupon.' });
    }
  }
);

operationsAndRolesRouter.post(
  '/admin/laboratories',
  requireAuth,
  requireRole(['super_admin']),
  async (req, res) => {
    try {
      const {
        name,
        registrationNumber,
        nablAccreditationId,
        contactPhone,
        contactEmail,
        addressLine,
        city,
        pincode,
        latitude,
        longitude,
      } = req.body ?? {};
      if (!name || !registrationNumber || !city || !pincode) {
        return res.status(400).json({ error: 'Laboratory name, registration number, city, and pincode are required.' });
      }
      const [created] = await db
        .insert(laboratories)
        .values({
          name: String(name).trim(),
          registrationNumber: String(registrationNumber).trim(),
          nablAccreditationId: nablAccreditationId ? String(nablAccreditationId).trim() : null,
          contactPhone: String(contactPhone || '+91-80-40000000'),
          contactEmail: String(contactEmail || 'lab@medihome.demo'),
          addressLine: String(addressLine || city),
          city: String(city).trim(),
          pincode: String(pincode).trim(),
          latitude: Number(latitude || 12.9716),
          longitude: Number(longitude || 77.6412),
        })
        .returning();
      res.status(201).json(created);
    } catch (err) {
      console.error('Create lab error:', err);
      res.status(500).json({ error: 'Failed to register laboratory.' });
    }
  }
);
