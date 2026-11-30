import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  bookingTests,
  bookings,
  coupons,
  familyMembers,
  invoices,
  laboratories,
  laboratoryTests,
  medicalReports,
  notifications,
  patientAddresses,
  patientProfiles,
  payments,
  platformSettings,
  serviceableAreas,
  technicianAssignments,
  technicians,
  testCategories,
  testPackages,
  users,
} from '../../db/schema.ts';
import { ensureSeeded, REPORTS_STORAGE_DIR } from '../../db/seed.ts';
import {
  type AuthRequest,
  type UserRole,
  createAppToken,
  createSignedFileToken,
  hashPassword,
  requireAuth,
  verifyPassword,
  verifySignedFileToken,
} from '../../middleware/auth.ts';
import { findMatchingServiceArea, rankTechniciansForBooking } from '../../lib/geo.ts';
import { broadcastEvent } from '../realtime.ts';
import {
  createNotification,
  enrichBookings,
  generateBookingCode,
  logAudit,
  signSandboxRazorpayPayment,
  verifyRazorpayHmac,
} from '../helpers.ts';

// Ephemeral in-memory OTP & password reset store (5-minute TTL)
const otpStore = new Map<string, { code: string; expiresAt: number }>();
const resetStore = new Map<string, { code: string; email: string; expiresAt: number }>();

export const authAndPatientRouter = Router();

// --- PUBLIC CATALOG ---
authAndPatientRouter.get('/catalog', async (_req, res) => {
  try {
    await ensureSeeded();
    const [categories, tests, packages, activeCoupons, areas, settings, labs] = await Promise.all([
      db.select().from(testCategories).where(eq(testCategories.isActive, true)).orderBy(testCategories.displayOrder),
      db.select().from(laboratoryTests).where(eq(laboratoryTests.isActive, true)),
      db.select().from(testPackages).where(eq(testPackages.isActive, true)),
      db.select().from(coupons).where(eq(coupons.isActive, true)),
      db.select().from(serviceableAreas).where(eq(serviceableAreas.isActive, true)),
      db.select().from(platformSettings),
      db.select().from(laboratories).where(eq(laboratories.isActive, true)),
    ]);

    const settingsMap = Object.fromEntries(settings.map((s) => [s.key, s.value]));

    res.json({
      categories,
      tests,
      packages,
      coupons: activeCoupons,
      serviceableAreas: areas,
      laboratories: labs,
      settings: settingsMap,
    });
  } catch (err) {
    console.error('Failed to load catalog:', err);
    res.status(500).json({ error: 'Unable to load diagnostic catalog right now.' });
  }
});

// --- AUTHENTICATION ---
authAndPatientRouter.post('/auth/register', async (req, res) => {
  try {
    await ensureSeeded();
    const { fullName, email, mobileNumber, password, dpdpConsent } = req.body ?? {};
    if (!fullName || !email || !mobileNumber || !password) {
      return res.status(400).json({ error: 'Full name, email, mobile number, and password are required.' });
    }
    if (!dpdpConsent) {
      return res.status(400).json({ error: 'Please accept the healthcare data privacy notice to register.' });
    }
    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const [created] = await db
      .insert(users)
      .values({
        uid: `local-${crypto.randomUUID()}`,
        fullName: String(fullName).trim(),
        email: normalizedEmail,
        mobileNumber: String(mobileNumber).trim(),
        mobileVerified: false,
        passwordHash: hashPassword(String(password)),
        role: 'patient',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      })
      .returning();

    await db.insert(patientProfiles).values({
      userId: created.id,
      age: 30,
      gender: 'prefer_not_to_say',
    });

    const otpCode = String(crypto.randomInt(100000, 999999));
    otpStore.set(created.mobileNumber, { code: otpCode, expiresAt: Date.now() + 5 * 60 * 1000 });

    const token = createAppToken(created.id, created.uid, 'patient');
    await logAudit({
      actorUserId: created.id,
      actorRole: 'patient',
      action: 'PATIENT_REGISTERED',
      entityTable: 'users',
      entityId: created.id,
    });

    res.status(201).json({
      token,
      user: {
        id: created.id,
        uid: created.uid,
        fullName: created.fullName,
        email: created.email,
        mobileNumber: created.mobileNumber,
        mobileVerified: created.mobileVerified,
        role: created.role,
      },
      // Sandbox preview helper when external SMS gateway key is not configured
      sandboxOtpPreview: process.env.SMS_PROVIDER_API_KEY ? undefined : otpCode,
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed. Please try again.' });
  }
});

authAndPatientRouter.post('/auth/send-otp', async (req, res) => {
  const { mobileNumber } = req.body ?? {};
  if (!mobileNumber) return res.status(400).json({ error: 'Mobile number is required.' });
  const normalized = String(mobileNumber).trim();
  const otpCode = String(crypto.randomInt(100000, 999999));
  otpStore.set(normalized, { code: otpCode, expiresAt: Date.now() + 5 * 60 * 1000 });
  res.json({
    sent: true,
    sandboxOtpPreview: process.env.SMS_PROVIDER_API_KEY ? undefined : otpCode,
  });
});

authAndPatientRouter.post('/auth/verify-otp', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { mobileNumber, otp } = req.body ?? {};
    const targetMobile = String(mobileNumber || req.authUser!.mobileNumber).trim();
    const record = otpStore.get(targetMobile);
    if (!record || record.expiresAt < Date.now() || record.code !== String(otp).trim()) {
      return res.status(400).json({ error: 'Invalid or expired OTP code.' });
    }
    otpStore.delete(targetMobile);
    await db
      .update(users)
      .set({ mobileVerified: true, mobileNumber: targetMobile, updatedAt: new Date() })
      .where(eq(users.id, req.authUser!.id));
    res.json({ verified: true });
  } catch (err) {
    console.error('OTP verification failed:', err);
    res.status(500).json({ error: 'Failed to verify OTP.' });
  }
});

authAndPatientRouter.post('/auth/login', async (req, res) => {
  try {
    await ensureSeeded();
    const { identifier, password } = req.body ?? {};
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Email or mobile number and password are required.' });
    }
    const clean = String(identifier).trim().toLowerCase();
    const allMatching = await db.select().from(users).where(eq(users.email, clean)).limit(1);
    let userRow = allMatching[0];
    if (!userRow) {
      const byMobile = await db
        .select()
        .from(users)
        .where(eq(users.mobileNumber, String(identifier).trim()))
        .limit(1);
      userRow = byMobile[0];
    }

    if (!userRow || !verifyPassword(String(password), userRow.passwordHash)) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    if (!userRow.isActive) {
      return res.status(403).json({ error: 'Account is deactivated. Contact administrator.' });
    }

    const token = createAppToken(userRow.id, userRow.uid, userRow.role as UserRole);
    res.json({
      token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        fullName: userRow.fullName,
        email: userRow.email,
        mobileNumber: userRow.mobileNumber,
        mobileVerified: userRow.mobileVerified,
        role: userRow.role,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Unable to sign in.' });
  }
});

// Development demo role sign-in (maps exclusively to seeded @medihome.demo non-PII demo accounts)
authAndPatientRouter.post('/auth/demo-login', async (req, res) => {
  try {
    await ensureSeeded();
    const roleMap: Record<string, string> = {
      patient: 'patient@medihome.demo',
      technician: 'tech@medihome.demo',
      operations_manager: 'ops@medihome.demo',
      lab_admin: 'lab@medihome.demo',
      super_admin: 'admin@medihome.demo',
    };
    const requestedRole = String(req.body?.role || 'patient');
    const demoEmail = roleMap[requestedRole];
    if (!demoEmail) {
      return res.status(400).json({ error: 'Invalid demo role requested.' });
    }
    const [userRow] = await db.select().from(users).where(eq(users.email, demoEmail)).limit(1);
    if (!userRow) {
      return res.status(404).json({ error: 'Demo profile unavailable.' });
    }
    const token = createAppToken(userRow.id, userRow.uid, userRow.role as UserRole);
    res.json({
      token,
      user: {
        id: userRow.id,
        uid: userRow.uid,
        fullName: userRow.fullName,
        email: userRow.email,
        mobileNumber: userRow.mobileNumber,
        mobileVerified: userRow.mobileVerified,
        role: userRow.role,
      },
    });
  } catch (err) {
    console.error('Demo login error:', err);
    res.status(500).json({ error: 'Demo login failed.' });
  }
});

authAndPatientRouter.post('/auth/forgot-password', async (req, res) => {
  try {
    await ensureSeeded();
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) return res.status(400).json({ error: 'Email is required.' });
    const [found] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!found) {
      return res.json({ sent: true });
    }
    const code = String(crypto.randomInt(100000, 999999));
    resetStore.set(email, { code, email, expiresAt: Date.now() + 10 * 60 * 1000 });
    res.json({
      sent: true,
      sandboxResetCode: process.env.EMAIL_PROVIDER_API_KEY ? undefined : code,
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Failed to process password reset request.' });
  }
});

authAndPatientRouter.post('/auth/reset-password', async (req, res) => {
  try {
    const { email, code, newPassword } = req.body ?? {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const entry = resetStore.get(cleanEmail);
    if (!entry || entry.expiresAt < Date.now() || entry.code !== String(code).trim()) {
      return res.status(400).json({ error: 'Invalid or expired password reset code.' });
    }
    if (!newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    resetStore.delete(cleanEmail);
    await db
      .update(users)
      .set({ passwordHash: hashPassword(String(newPassword)), updatedAt: new Date() })
      .where(eq(users.email, cleanEmail));
    res.json({ reset: true });
  } catch (err) {
    console.error('Reset password error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

authAndPatientRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const [profile] = await db
      .select()
      .from(patientProfiles)
      .where(eq(patientProfiles.userId, req.authUser!.id))
      .limit(1);
    res.json({ user: req.authUser, profile: profile ?? null });
  } catch (err) {
    console.error('Auth me error:', err);
    res.status(500).json({ error: 'Failed to load account profile.' });
  }
});

authAndPatientRouter.put('/auth/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { fullName, mobileNumber, age, gender, dateOfBirth, bloodGroup, emergencyContact } =
      req.body ?? {};
    const userId = req.authUser!.id;

    if (fullName || mobileNumber) {
      await db
        .update(users)
        .set({
          fullName: fullName ? String(fullName).trim() : req.authUser!.fullName,
          mobileNumber: mobileNumber ? String(mobileNumber).trim() : req.authUser!.mobileNumber,
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));
    }

    await db
      .insert(patientProfiles)
      .values({
        userId,
        age: age ? Number(age) : null,
        gender: gender || 'prefer_not_to_say',
        dateOfBirth: dateOfBirth || null,
        bloodGroup: bloodGroup || null,
        emergencyContact: emergencyContact || null,
      })
      .onConflictDoUpdate({
        target: patientProfiles.userId,
        set: {
          age: age ? Number(age) : null,
          gender: gender || 'prefer_not_to_say',
          dateOfBirth: dateOfBirth || null,
          bloodGroup: bloodGroup || null,
          emergencyContact: emergencyContact || null,
          updatedAt: new Date(),
        },
      });

    const [updatedUser] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const [updatedProfile] = await db
      .select()
      .from(patientProfiles)
      .where(eq(patientProfiles.userId, userId))
      .limit(1);

    res.json({
      user: {
        id: updatedUser.id,
        uid: updatedUser.uid,
        fullName: updatedUser.fullName,
        email: updatedUser.email,
        mobileNumber: updatedUser.mobileNumber,
        mobileVerified: updatedUser.mobileVerified,
        role: updatedUser.role,
      },
      profile: updatedProfile,
    });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Failed to update profile.' });
  }
});

// --- FAMILY MEMBERS ---
authAndPatientRouter.get('/patient/family-members', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(familyMembers)
      .where(eq(familyMembers.patientUserId, req.authUser!.id))
      .orderBy(desc(familyMembers.createdAt));
    res.json(rows);
  } catch (err) {
    console.error('Fetch family members error:', err);
    res.status(500).json({ error: 'Unable to fetch family members.' });
  }
});

authAndPatientRouter.post('/patient/family-members', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { fullName, relationship, age, gender, mobileNumber } = req.body ?? {};
    if (!fullName || !relationship || !age || !gender) {
      return res.status(400).json({ error: 'Name, relationship, age, and gender are required.' });
    }
    const [created] = await db
      .insert(familyMembers)
      .values({
        patientUserId: req.authUser!.id,
        fullName: String(fullName).trim(),
        relationship: String(relationship).trim(),
        age: Number(age),
        gender: String(gender),
        mobileNumber: mobileNumber ? String(mobileNumber).trim() : null,
      })
      .returning();
    res.status(201).json(created);
  } catch (err) {
    console.error('Create family member error:', err);
    res.status(500).json({ error: 'Failed to add family member.' });
  }
});

authAndPatientRouter.delete('/patient/family-members/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const memberId = Number(req.params.id);
    await db
      .delete(familyMembers)
      .where(and(eq(familyMembers.id, memberId), eq(familyMembers.patientUserId, req.authUser!.id)));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete family member error:', err);
    res.status(500).json({ error: 'Failed to remove family member.' });
  }
});

// --- PATIENT ADDRESSES WITH SERVICEABILITY CHECK ---
authAndPatientRouter.get('/patient/addresses', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(patientAddresses)
      .where(eq(patientAddresses.patientUserId, req.authUser!.id))
      .orderBy(desc(patientAddresses.isDefault), desc(patientAddresses.createdAt));
    res.json(rows);
  } catch (err) {
    console.error('Fetch addresses error:', err);
    res.status(500).json({ error: 'Unable to load addresses.' });
  }
});

authAndPatientRouter.post('/patient/addresses', requireAuth, async (req: AuthRequest, res) => {
  try {
    const {
      label,
      addressLine1,
      addressLine2,
      landmark,
      city,
      state,
      pincode,
      latitude,
      longitude,
      googlePlaceId,
      isDefault,
    } = req.body ?? {};
    if (!addressLine1 || !city || !pincode || latitude == null || longitude == null) {
      return res.status(400).json({ error: 'Address line, city, pincode, and map coordinates are required.' });
    }

    const areas = await db.select().from(serviceableAreas);
    const matchedArea = findMatchingServiceArea(Number(latitude), Number(longitude), String(pincode), areas);

    if (isDefault) {
      await db
        .update(patientAddresses)
        .set({ isDefault: false })
        .where(eq(patientAddresses.patientUserId, req.authUser!.id));
    }

    const [created] = await db
      .insert(patientAddresses)
      .values({
        patientUserId: req.authUser!.id,
        label: String(label || 'Home').trim(),
        addressLine1: String(addressLine1).trim(),
        addressLine2: addressLine2 ? String(addressLine2).trim() : null,
        landmark: landmark ? String(landmark).trim() : null,
        city: String(city).trim(),
        state: String(state || 'Karnataka').trim(),
        pincode: String(pincode).trim(),
        latitude: Number(latitude),
        longitude: Number(longitude),
        googlePlaceId: googlePlaceId || null,
        serviceableAreaId: matchedArea?.id ?? null,
        isServiceable: Boolean(matchedArea),
        isDefault: Boolean(isDefault),
      })
      .returning();

    res.status(201).json({ address: created, matchedArea });
  } catch (err) {
    console.error('Create address error:', err);
    res.status(500).json({ error: 'Failed to save address.' });
  }
});

authAndPatientRouter.put('/patient/addresses/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const addrId = Number(req.params.id);
    const { label, addressLine1, addressLine2, landmark, city, state, pincode, latitude, longitude, isDefault } =
      req.body ?? {};

    const areas = await db.select().from(serviceableAreas);
    const matchedArea = findMatchingServiceArea(Number(latitude), Number(longitude), String(pincode), areas);

    if (isDefault) {
      await db
        .update(patientAddresses)
        .set({ isDefault: false })
        .where(eq(patientAddresses.patientUserId, req.authUser!.id));
    }

    const [updated] = await db
      .update(patientAddresses)
      .set({
        label: String(label || 'Home').trim(),
        addressLine1: String(addressLine1).trim(),
        addressLine2: addressLine2 ? String(addressLine2).trim() : null,
        landmark: landmark ? String(landmark).trim() : null,
        city: String(city).trim(),
        state: String(state || 'Karnataka').trim(),
        pincode: String(pincode).trim(),
        latitude: Number(latitude),
        longitude: Number(longitude),
        serviceableAreaId: matchedArea?.id ?? null,
        isServiceable: Boolean(matchedArea),
        isDefault: Boolean(isDefault),
        updatedAt: new Date(),
      })
      .where(and(eq(patientAddresses.id, addrId), eq(patientAddresses.patientUserId, req.authUser!.id)))
      .returning();

    if (!updated) return res.status(404).json({ error: 'Address not found.' });
    res.json({ address: updated, matchedArea });
  } catch (err) {
    console.error('Update address error:', err);
    res.status(500).json({ error: 'Failed to update address.' });
  }
});

authAndPatientRouter.delete('/patient/addresses/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const addrId = Number(req.params.id);
    await db
      .delete(patientAddresses)
      .where(and(eq(patientAddresses.id, addrId), eq(patientAddresses.patientUserId, req.authUser!.id)));
    res.json({ deleted: true });
  } catch (err) {
    console.error('Delete address error:', err);
    res.status(400).json({ error: 'Cannot delete an address linked to an existing booking.' });
  }
});

// --- COUPON VALIDATION ---
authAndPatientRouter.post('/coupons/validate', requireAuth, async (req, res) => {
  try {
    const { code, subtotal } = req.body ?? {};
    const cleanCode = String(code || '').trim().toUpperCase();
    const orderSub = Number(subtotal || 0);
    const [coupon] = await db.select().from(coupons).where(eq(coupons.code, cleanCode)).limit(1);
    if (!coupon || !coupon.isActive || new Date(coupon.validUntil) < new Date()) {
      return res.status(404).json({ error: 'Coupon code is invalid or expired.' });
    }
    if (orderSub < Number(coupon.minOrderInr)) {
      return res.status(400).json({
        error: `Minimum order value of ₹${Number(coupon.minOrderInr)} is required for ${coupon.code}.`,
      });
    }
    let discount =
      coupon.discountType === 'percentage'
        ? (orderSub * Number(coupon.discountValue)) / 100
        : Number(coupon.discountValue);
    if (coupon.maxDiscountInr) {
      discount = Math.min(discount, Number(coupon.maxDiscountInr));
    }
    discount = Math.min(discount, orderSub);
    res.json({ coupon, discountInr: Number(discount.toFixed(2)) });
  } catch (err) {
    console.error('Coupon validate error:', err);
    res.status(500).json({ error: 'Could not validate coupon.' });
  }
});

// --- PATIENT BOOKINGS & CHECKOUT ---
authAndPatientRouter.get('/bookings', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureSeeded();
    const user = req.authUser!;
    let rows;
    if (user.role === 'patient') {
      rows = await db
        .select()
        .from(bookings)
        .where(eq(bookings.patientUserId, user.id))
        .orderBy(desc(bookings.createdAt));
    } else if (user.role === 'technician') {
      const [tech] = await db.select().from(technicians).where(eq(technicians.userId, user.id)).limit(1);
      rows = tech
        ? await db
            .select()
            .from(bookings)
            .where(eq(bookings.assignedTechnicianId, tech.id))
            .orderBy(desc(bookings.createdAt))
        : [];
    } else {
      rows = await db.select().from(bookings).orderBy(desc(bookings.createdAt));
    }

    const enriched = await enrichBookings(rows, user.role);
    res.json(enriched);
  } catch (err) {
    console.error('Fetch bookings error:', err);
    res.status(500).json({ error: 'Unable to load bookings.' });
  }
});

authAndPatientRouter.get('/bookings/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const bookingId = Number(req.params.id);
    const [row] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    if (!row) return res.status(404).json({ error: 'Booking not found.' });

    const user = req.authUser!;
    if (user.role === 'patient' && row.patientUserId !== user.id) {
      return res.status(403).json({ error: 'Forbidden: You can only view your own bookings.' });
    }
    if (user.role === 'technician') {
      const [tech] = await db.select().from(technicians).where(eq(technicians.userId, user.id)).limit(1);
      if (!tech || row.assignedTechnicianId !== tech.id) {
        return res.status(403).json({ error: 'Forbidden: Booking is not assigned to you.' });
      }
    }

    const [enriched] = await enrichBookings([row], user.role);
    res.json(enriched);
  } catch (err) {
    console.error('Fetch booking detail error:', err);
    res.status(500).json({ error: 'Failed to load booking details.' });
  }
});

authAndPatientRouter.post('/bookings', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    const {
      items,
      addressId,
      familyMemberId,
      scheduledDate,
      scheduledSlot,
      specialInstructions,
      fastingAcknowledged,
      couponCode,
      paymentMethod,
    } = req.body ?? {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Please add at least one test or diagnostic package.' });
    }
    if (!addressId || !scheduledDate || !scheduledSlot) {
      return res.status(400).json({ error: 'Address, collection date, and time slot are required.' });
    }

    const [addr] = await db
      .select()
      .from(patientAddresses)
      .where(and(eq(patientAddresses.id, Number(addressId)), eq(patientAddresses.patientUserId, user.id)))
      .limit(1);
    if (!addr) return res.status(404).json({ error: 'Selected address not found.' });
    if (!addr.isServiceable) {
      return res.status(400).json({ error: 'Home sample collection is not available in the selected area.' });
    }

    // Resolve authoritative pricing from DB (never trust client price)
    const [allTests, allPackages, allLabs, settingsRows] = await Promise.all([
      db.select().from(laboratoryTests),
      db.select().from(testPackages),
      db.select().from(laboratories).where(eq(laboratories.isActive, true)),
      db.select().from(platformSettings),
    ]);
    const testById = new Map(allTests.map((t) => [t.id, t]));
    const pkgById = new Map(allPackages.map((p) => [p.id, p]));
    const settingsMap = Object.fromEntries(settingsRows.map((s) => [s.key, s.value as Record<string, boolean>]));

    if (paymentMethod === 'cash' && settingsMap.cash_payment_enabled?.enabled === false) {
      return res.status(400).json({ error: 'Cash on collection is currently disabled by administrator.' });
    }

    let subtotal = 0;
    let requiresFasting = false;
    const requiredSkills = new Set<string>();
    const lineItems: {
      testId: number | null;
      packageId: number | null;
      itemName: string;
      sampleType: string;
      priceInr: number;
    }[] = [];

    for (const item of items) {
      if (item.kind === 'package') {
        const pkg = pkgById.get(Number(item.id));
        if (!pkg) continue;
        const price = Number(pkg.priceInr);
        subtotal += price;
        if (pkg.fastingRequired) requiresFasting = true;
        requiredSkills.add('venipuncture');
        lineItems.push({
          testId: null,
          packageId: pkg.id,
          itemName: pkg.name,
          sampleType: 'Whole Blood & Serum',
          priceInr: price,
        });
      } else {
        const test = testById.get(Number(item.id));
        if (!test) continue;
        const price = Number(test.discountedPriceInr || test.priceInr);
        subtotal += price;
        if (test.fastingRequired) requiresFasting = true;
        requiredSkills.add(test.requiredSkill || 'venipuncture');
        lineItems.push({
          testId: test.id,
          packageId: null,
          itemName: test.name,
          sampleType: test.sampleType,
          priceInr: price,
        });
      }
    }

    if (lineItems.length === 0) {
      return res.status(400).json({ error: 'No valid tests or packages selected.' });
    }
    if (requiresFasting && !fastingAcknowledged) {
      return res.status(400).json({ error: 'Please acknowledge the fasting and preparation instructions.' });
    }

    let discountInr = 0;
    let appliedCouponId: number | null = null;
    if (couponCode) {
      const [coupon] = await db
        .select()
        .from(coupons)
        .where(eq(coupons.code, String(couponCode).trim().toUpperCase()))
        .limit(1);
      if (coupon && coupon.isActive && subtotal >= Number(coupon.minOrderInr)) {
        discountInr =
          coupon.discountType === 'percentage'
            ? (subtotal * Number(coupon.discountValue)) / 100
            : Number(coupon.discountValue);
        if (coupon.maxDiscountInr) discountInr = Math.min(discountInr, Number(coupon.maxDiscountInr));
        discountInr = Math.min(discountInr, subtotal);
        appliedCouponId = coupon.id;
        await db
          .update(coupons)
          .set({ timesUsed: coupon.timesUsed + 1 })
          .where(eq(coupons.id, coupon.id));
      }
    }

    const totalInr = Math.max(0, Number((subtotal - discountInr).toFixed(2)));

    // Resolve patient display info (self or family member)
    let patientDisplayName = user.fullName;
    let patientAge = 32;
    let patientGender = 'prefer_not_to_say';
    let validFamilyId: number | null = null;

    if (familyMemberId) {
      const [fm] = await db
        .select()
        .from(familyMembers)
        .where(and(eq(familyMembers.id, Number(familyMemberId)), eq(familyMembers.patientUserId, user.id)))
        .limit(1);
      if (fm) {
        validFamilyId = fm.id;
        patientDisplayName = fm.fullName;
        patientAge = fm.age;
        patientGender = fm.gender;
      }
    } else {
      const [prof] = await db
        .select()
        .from(patientProfiles)
        .where(eq(patientProfiles.userId, user.id))
        .limit(1);
      if (prof) {
        if (prof.age) patientAge = prof.age;
        if (prof.gender) patientGender = prof.gender;
      }
    }

    const matchedLab =
      allLabs.find((l) => l.serviceableAreaId === addr.serviceableAreaId) || allLabs[0] || null;
    const bookingCode = generateBookingCode();
    const method = String(paymentMethod || 'upi');

    const [createdBooking] = await db
      .insert(bookings)
      .values({
        bookingCode,
        patientUserId: user.id,
        familyMemberId: validFamilyId,
        patientDisplayName,
        patientAge,
        patientGender,
        addressId: addr.id,
        addressSnapshot: addr,
        collectionLat: addr.latitude,
        collectionLng: addr.longitude,
        scheduledDate: String(scheduledDate),
        scheduledSlot: String(scheduledSlot),
        specialInstructions: specialInstructions ? String(specialInstructions).trim() : null,
        fastingAcknowledged: Boolean(fastingAcknowledged || !requiresFasting),
        status: 'booking_confirmed',
        assignedLaboratoryId: matchedLab?.id ?? null,
        couponId: appliedCouponId,
        subtotalInr: subtotal.toFixed(2),
        discountInr: discountInr.toFixed(2),
        totalInr: totalInr.toFixed(2),
        paymentStatus: method === 'cash' ? 'pending' : 'pending',
        paymentMethod: method,
      })
      .returning();

    await db.insert(bookingTests).values(
      lineItems.map((li) => ({
        bookingId: createdBooking.id,
        testId: li.testId,
        packageId: li.packageId,
        itemName: li.itemName,
        sampleType: li.sampleType,
        priceInr: li.priceInr.toFixed(2),
      }))
    );

    const [paymentRow] = await db
      .insert(payments)
      .values({
        bookingId: createdBooking.id,
        patientUserId: user.id,
        amountInr: totalInr.toFixed(2),
        method,
        status: 'pending',
      })
      .returning();

    await db.insert(invoices).values({
      invoiceNumber: `INV-${bookingCode}`,
      bookingId: createdBooking.id,
      paymentId: paymentRow.id,
      patientUserId: user.id,
      subtotalInr: subtotal.toFixed(2),
      discountInr: discountInr.toFixed(2),
      taxInr: '0.00',
      totalInr: totalInr.toFixed(2),
      lineItems: lineItems.map((l) => ({ name: l.itemName, amount: l.priceInr })),
    });

    // Optional autonomous auto-assignment if enabled by Super Admin
    if (settingsMap.auto_assignment_enabled?.enabled === true) {
      const [allTechRows, allUserRows, slotBookings] = await Promise.all([
        db.select().from(technicians),
        db.select().from(users),
        db
          .select()
          .from(bookings)
          .where(and(eq(bookings.scheduledDate, String(scheduledDate)), eq(bookings.scheduledSlot, String(scheduledSlot)))),
      ]);
      const userById = new Map(allUserRows.map((u) => [u.id, u]));
      const conflictingIds = new Set(
        slotBookings.filter((b) => b.assignedTechnicianId != null).map((b) => b.assignedTechnicianId!)
      );
      const ranked = rankTechniciansForBooking({
        collectionLat: addr.latitude,
        collectionLng: addr.longitude,
        scheduledDate: String(scheduledDate),
        scheduledSlot: String(scheduledSlot),
        bookingServiceAreaId: addr.serviceableAreaId,
        requiredSkills: Array.from(requiredSkills),
        technicians: allTechRows.map((t) => ({
          id: t.id,
          userId: t.userId,
          employeeCode: t.employeeCode,
          fullName: userById.get(t.userId)?.fullName ?? t.employeeCode,
          mobileNumber: userById.get(t.userId)?.mobileNumber ?? '',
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

      const best = ranked.find((c) => c.eligible);
      if (best) {
        await db
          .update(bookings)
          .set({ assignedTechnicianId: best.technician.id, status: 'technician_assigned' })
          .where(eq(bookings.id, createdBooking.id));
        await db.insert(technicianAssignments).values({
          bookingId: createdBooking.id,
          technicianId: best.technician.id,
          assignmentMode: 'auto_confirmed',
          suitabilityScore: String(best.score),
          status: 'pending_acceptance',
        });
        await db
          .update(technicians)
          .set({ activeWorkload: best.technician.activeWorkload + 1 })
          .where(eq(technicians.id, best.technician.id));
      }
    }

    await createNotification({
      userId: user.id,
      bookingId: createdBooking.id,
      eventType: 'booking_confirmed',
      title: 'Booking Confirmed',
      body: `Your home collection booking ${bookingCode} is confirmed for ${scheduledDate} (${scheduledSlot}).`,
    });

    await logAudit({
      actorUserId: user.id,
      actorRole: user.role,
      action: 'BOOKING_CREATED',
      entityTable: 'bookings',
      entityId: createdBooking.id,
      newData: { bookingCode, totalInr, paymentMethod: method },
    });

    const [fresh] = await db.select().from(bookings).where(eq(bookings.id, createdBooking.id)).limit(1);
    const [enriched] = await enrichBookings([fresh], user.role);

    broadcastEvent({
      type: 'booking:updated',
      payload: enriched as unknown as Record<string, unknown>,
      targetRoles: ['operations_manager', 'super_admin'],
      targetUserIds: [user.id],
      bookingId: createdBooking.id,
    });

    res.status(201).json(enriched);
  } catch (err) {
    console.error('Create booking error:', err);
    res.status(500).json({ error: 'Unable to confirm booking. Please try again.' });
  }
});

// --- RAZORPAY SANDBOX / LIVE PAYMENT FLOW ---
authAndPatientRouter.post('/payments/razorpay/order', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { bookingId, method } = req.body ?? {};
    const [booking] = await db
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, Number(bookingId)), eq(bookings.patientUserId, req.authUser!.id)))
      .limit(1);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });

    const amountPaise = Math.round(Number(booking.totalInr) * 100);
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;

    let orderId = `order_sbx_${crypto.randomBytes(6).toString('hex')}`;
    let sandboxMode = true;

    if (keyId && keySecret && !keyId.includes('YOUR_')) {
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: booking.bookingCode,
        }),
      });
      if (rzpRes.ok) {
        const orderData = (await rzpRes.json()) as { id: string };
        orderId = orderData.id;
        sandboxMode = false;
      }
    }

    await db
      .update(payments)
      .set({
        razorpayOrderId: orderId,
        method: String(method || booking.paymentMethod || 'upi'),
        updatedAt: new Date(),
      })
      .where(eq(payments.bookingId, booking.id));

    res.json({
      orderId,
      amountPaise,
      currency: 'INR',
      sandboxMode,
      razorpayKeyId: sandboxMode ? 'rzp_test_sandbox' : keyId,
    });
  } catch (err) {
    console.error('Payment order error:', err);
    res.status(500).json({ error: 'Could not initialize payment order.' });
  }
});

authAndPatientRouter.post('/payments/razorpay/verify', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { bookingId, orderId, paymentId, signature, method, simulateFailure } = req.body ?? {};
    const [booking] = await db
      .select()
      .from(bookings)
      .where(and(eq(bookings.id, Number(bookingId)), eq(bookings.patientUserId, req.authUser!.id)))
      .limit(1);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });

    if (simulateFailure) {
      await db.update(payments).set({ status: 'failed', updatedAt: new Date() }).where(eq(payments.bookingId, booking.id));
      await db.update(bookings).set({ paymentStatus: 'failed', updatedAt: new Date() }).where(eq(bookings.id, booking.id));
      return res.status(400).json({ verified: false, error: 'Payment declined in sandbox simulation.' });
    }

    const effectivePaymentId = paymentId || `pay_sbx_${crypto.randomBytes(6).toString('hex')}`;
    const effectiveSignature =
      signature || signSandboxRazorpayPayment(String(orderId), effectivePaymentId);

    const valid = verifyRazorpayHmac(String(orderId), effectivePaymentId, effectiveSignature);
    if (!valid) {
      await db.update(payments).set({ status: 'failed', updatedAt: new Date() }).where(eq(payments.bookingId, booking.id));
      return res.status(400).json({ verified: false, error: 'Payment signature verification failed.' });
    }

    await db
      .update(payments)
      .set({
        status: 'paid',
        method: String(method || booking.paymentMethod || 'upi'),
        razorpayOrderId: String(orderId),
        razorpayPaymentId: effectivePaymentId,
        razorpaySignature: effectiveSignature,
        paidAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(payments.bookingId, booking.id));

    await db
      .update(bookings)
      .set({
        paymentStatus: 'paid',
        paymentMethod: String(method || booking.paymentMethod || 'upi'),
        updatedAt: new Date(),
      })
      .where(eq(bookings.id, booking.id));

    await createNotification({
      userId: req.authUser!.id,
      bookingId: booking.id,
      eventType: 'payment_confirmed',
      title: 'Payment Receipt Issued',
      body: `Payment of ₹${Number(booking.totalInr).toFixed(2)} received for ${booking.bookingCode}. Invoice INV-${booking.bookingCode} is ready.`,
    });

    await logAudit({
      actorUserId: req.authUser!.id,
      actorRole: req.authUser!.role,
      action: 'PAYMENT_VERIFIED',
      entityTable: 'payments',
      entityId: booking.id,
      newData: { orderId, paymentId: effectivePaymentId, amount: booking.totalInr },
    });

    res.json({ verified: true, paymentId: effectivePaymentId, invoiceNumber: `INV-${booking.bookingCode}` });
  } catch (err) {
    console.error('Verify payment error:', err);
    res.status(500).json({ error: 'Payment verification failed.' });
  }
});

// --- MEDICAL REPORTS (VERIFIED & TIME-LIMITED SIGNED URL ACCESS) ---
authAndPatientRouter.get('/reports', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.authUser!;
    let reportRows;
    if (user.role === 'patient') {
      reportRows = await db
        .select()
        .from(medicalReports)
        .where(
          and(
            eq(medicalReports.patientUserId, user.id),
            eq(medicalReports.isPublished, true),
            eq(medicalReports.verificationStatus, 'verified')
          )
        )
        .orderBy(desc(medicalReports.reportDate));
    } else if (['lab_admin', 'operations_manager', 'super_admin'].includes(user.role)) {
      reportRows = await db.select().from(medicalReports).orderBy(desc(medicalReports.createdAt));
    } else {
      return res.status(403).json({ error: 'Forbidden: Reports are restricted to authorized patients and lab staff.' });
    }

    const [allBookings, allLabs] = await Promise.all([
      db.select().from(bookings),
      db.select().from(laboratories),
    ]);
    const bookingMap = new Map(allBookings.map((b) => [b.id, b]));
    const labMap = new Map(allLabs.map((l) => [l.id, l]));

    res.json(
      reportRows.map((r) => {
        const b = bookingMap.get(r.bookingId);
        const l = labMap.get(r.laboratoryId);
        return {
          ...r,
          bookingCode: b?.bookingCode ?? '',
          patientDisplayName: b?.patientDisplayName ?? '',
          scheduledDate: b?.scheduledDate ?? r.reportDate,
          laboratoryName: l?.name ?? 'MediHome Reference Laboratory',
          nablAccreditationId: l?.nablAccreditationId ?? '',
        };
      })
    );
  } catch (err) {
    console.error('Fetch reports error:', err);
    res.status(500).json({ error: 'Unable to fetch medical reports.' });
  }
});

authAndPatientRouter.post('/reports/:id/signed-url', requireAuth, async (req: AuthRequest, res) => {
  try {
    const reportId = Number(req.params.id);
    const download = Boolean(req.body?.download);
    const [report] = await db.select().from(medicalReports).where(eq(medicalReports.id, reportId)).limit(1);
    if (!report) return res.status(404).json({ error: 'Report not found.' });

    const user = req.authUser!;
    const isAuthorizedPatient =
      user.role === 'patient' &&
      report.patientUserId === user.id &&
      report.isPublished &&
      report.verificationStatus === 'verified';
    const isAuthorizedStaff = ['lab_admin', 'operations_manager', 'super_admin'].includes(user.role);

    if (!isAuthorizedPatient && !isAuthorizedStaff) {
      return res.status(403).json({ error: 'Forbidden: You are not authorized to access this report.' });
    }

    const token = createSignedFileToken(report.id, user.id, 180);
    await logAudit({
      actorUserId: user.id,
      actorRole: user.role,
      action: download ? 'REPORT_DOWNLOADED' : 'REPORT_VIEWED',
      entityTable: 'medical_reports',
      entityId: report.id,
    });

    const url = `/api/reports/${report.id}/file?uid=${user.id}&token=${encodeURIComponent(token)}${download ? '&download=1' : ''}`;
    res.json({ signedUrl: url, expiresInSeconds: 180 });
  } catch (err) {
    console.error('Signed URL error:', err);
    res.status(500).json({ error: 'Failed to generate secure report access link.' });
  }
});

authAndPatientRouter.get('/reports/:id/file', async (req, res) => {
  try {
    const reportId = Number(req.params.id);
    const userId = Number(req.query.uid);
    const token = String(req.query.token || '');
    const download = req.query.download === '1';

    if (!verifySignedFileToken(reportId, userId, token)) {
      return res.status(403).json({ error: 'Secure report link is invalid or expired.' });
    }

    const [report] = await db.select().from(medicalReports).where(eq(medicalReports.id, reportId)).limit(1);
    if (!report) return res.status(404).json({ error: 'Report not found.' });

    // Strict path confinement check
    const safeName = path.basename(report.storagePath);
    const resolved = path.resolve(REPORTS_STORAGE_DIR, safeName);
    if (!resolved.startsWith(REPORTS_STORAGE_DIR + path.sep) || !fs.existsSync(resolved)) {
      return res.status(404).json({ error: 'Report PDF file is unavailable.' });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${path.basename(report.fileName).replace(/"/g, '')}"`
    );
    fs.createReadStream(resolved).pipe(res);
  } catch (err) {
    console.error('Serve report file error:', err);
    res.status(500).json({ error: 'Failed to stream medical report.' });
  }
});

// --- IN-APP NOTIFICATIONS ---
authAndPatientRouter.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.authUser!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(30);
    res.json(rows);
  } catch (err) {
    console.error('Notifications fetch error:', err);
    res.status(500).json({ error: 'Unable to fetch notifications.' });
  }
});

authAndPatientRouter.put('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true, readAt: new Date() })
      .where(and(eq(notifications.id, Number(req.params.id)), eq(notifications.userId, req.authUser!.id)));
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark notification read error:', err);
    res.status(500).json({ error: 'Failed to update notification.' });
  }
});

authAndPatientRouter.put('/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true, readAt: new Date() })
      .where(eq(notifications.userId, req.authUser!.id));
    res.json({ ok: true });
  } catch (err) {
    console.error('Read all notifications error:', err);
    res.status(500).json({ error: 'Failed to mark notifications read.' });
  }
});
