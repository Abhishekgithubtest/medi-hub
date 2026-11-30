import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

// 1. users (Firebase Auth UID + optional email/password auth + RBAC role)
export const users = pgTable(
  'users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    fullName: text('full_name').notNull(),
    email: text('email').notNull().unique(),
    mobileNumber: text('mobile_number').notNull(),
    mobileVerified: boolean('mobile_verified').notNull().default(false),
    passwordHash: text('password_hash'),
    role: text('role').notNull().default('patient'), // patient | technician | operations_manager | lab_admin | super_admin
    isActive: boolean('is_active').notNull().default(true),
    dpdpConsentAccepted: boolean('dpdp_consent_accepted').notNull().default(false),
    dpdpConsentAt: timestamp('dpdp_consent_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_users_role').on(t.role), index('idx_users_email').on(t.email)]
);

// 22. serviceable_areas
export const serviceableAreas = pgTable('serviceable_areas', {
  id: serial('id').primaryKey(),
  city: text('city').notNull(),
  areaName: text('area_name').notNull(),
  pincode: text('pincode').notNull(),
  centerLat: doublePrecision('center_lat').notNull(),
  centerLng: doublePrecision('center_lng').notNull(),
  radiusKm: doublePrecision('radius_km').notNull().default(12),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 6. laboratories
export const laboratories = pgTable('laboratories', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  registrationNumber: text('registration_number').notNull().unique(),
  nablAccreditationId: text('nabl_accreditation_id'),
  contactPhone: text('contact_phone').notNull(),
  contactEmail: text('contact_email').notNull(),
  addressLine: text('address_line').notNull(),
  city: text('city').notNull(),
  pincode: text('pincode').notNull(),
  latitude: doublePrecision('latitude').notNull(),
  longitude: doublePrecision('longitude').notNull(),
  serviceableAreaId: integer('serviceable_area_id').references(() => serviceableAreas.id),
  operatingHours: jsonb('operating_hours').notNull().default({ open: '06:00', close: '22:00' }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 2. patient_profiles
export const patientProfiles = pgTable('patient_profiles', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  dateOfBirth: text('date_of_birth'),
  age: integer('age'),
  gender: text('gender').default('prefer_not_to_say'),
  bloodGroup: text('blood_group'),
  emergencyContact: text('emergency_contact'),
  preferredLanguage: text('preferred_language').default('en'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// 3. family_members
export const familyMembers = pgTable(
  'family_members',
  {
    id: serial('id').primaryKey(),
    patientUserId: integer('patient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fullName: text('full_name').notNull(),
    relationship: text('relationship').notNull(),
    age: integer('age').notNull(),
    gender: text('gender').notNull(),
    mobileNumber: text('mobile_number'),
    guardianConsentVerified: boolean('guardian_consent_verified').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_family_patient').on(t.patientUserId)]
);

// 4. technicians
export const technicians = pgTable(
  'technicians',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    employeeCode: text('employee_code').notNull().unique(),
    verificationStatus: text('verification_status').notNull().default('verified'), // pending | verified | suspended
    certificationNumber: text('certification_number'),
    isAvailable: boolean('is_available').notNull().default(true),
    workingHours: jsonb('working_hours')
      .notNull()
      .default({ start: '06:30', end: '20:30', days: [1, 2, 3, 4, 5, 6, 7] }),
    skills: jsonb('skills').$type<string[]>().notNull().default(['venipuncture', 'urine_collection', 'swab_collection']),
    maxConcurrentJobs: integer('max_concurrent_jobs').notNull().default(4),
    activeWorkload: integer('active_workload').notNull().default(0),
    homeServiceAreaId: integer('home_service_area_id').references(() => serviceableAreas.id),
    assignedLaboratoryId: integer('assigned_laboratory_id').references(() => laboratories.id),
    currentLat: doublePrecision('current_lat'),
    currentLng: doublePrecision('current_lng'),
    lastLocationAt: timestamp('last_location_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_technicians_available').on(t.isAvailable, t.verificationStatus)]
);

// 5. operations_staff
export const operationsStaff = pgTable('operations_staff', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  employeeCode: text('employee_code').notNull().unique(),
  laboratoryId: integer('laboratory_id').references(() => laboratories.id),
  department: text('department').notNull().default('operations'),
  permissions: jsonb('permissions')
    .notNull()
    .default({ assignTechnician: true, reschedule: true, cancel: true, receiveSample: false, publishReport: false }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 7. test_categories
export const testCategories = pgTable('test_categories', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(),
  slug: text('slug').notNull().unique(),
  description: text('description'),
  displayOrder: integer('display_order').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 8. laboratory_tests
export const laboratoryTests = pgTable(
  'laboratory_tests',
  {
    id: serial('id').primaryKey(),
    categoryId: integer('category_id')
      .notNull()
      .references(() => testCategories.id),
    testCode: text('test_code').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    priceInr: numeric('price_inr', { precision: 10, scale: 2 }).notNull(),
    discountedPriceInr: numeric('discounted_price_inr', { precision: 10, scale: 2 }),
    preparationInstructions: text('preparation_instructions').notNull().default('No special preparation required.'),
    fastingRequired: boolean('fasting_required').notNull().default(false),
    fastingHours: integer('fasting_hours').notNull().default(0),
    reportDeliveryEstimate: text('report_delivery_estimate').notNull().default('Within 24 hours'),
    sampleType: text('sample_type').notNull(),
    requiredSkill: text('required_skill').notNull().default('venipuncture'),
    collectionOptions: jsonb('collection_options').$type<string[]>().notNull().default(['home_collection']),
    isPopular: boolean('is_popular').notNull().default(false),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_tests_category').on(t.categoryId)]
);

// 9. test_packages
export const testPackages = pgTable('test_packages', {
  id: serial('id').primaryKey(),
  packageCode: text('package_code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  priceInr: numeric('price_inr', { precision: 10, scale: 2 }).notNull(),
  mrpInr: numeric('mrp_inr', { precision: 10, scale: 2 }).notNull(),
  fastingRequired: boolean('fasting_required').notNull().default(true),
  fastingHours: integer('fasting_hours').notNull().default(10),
  preparationInstructions: text('preparation_instructions').notNull(),
  reportDeliveryEstimate: text('report_delivery_estimate').notNull().default('Within 24-36 hours'),
  includedTestIds: jsonb('included_test_ids').$type<number[]>().notNull().default([]),
  isPopular: boolean('is_popular').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 12. patient_addresses
export const patientAddresses = pgTable(
  'patient_addresses',
  {
    id: serial('id').primaryKey(),
    patientUserId: integer('patient_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default('Home'),
    addressLine1: text('address_line_1').notNull(),
    addressLine2: text('address_line_2'),
    landmark: text('landmark'),
    city: text('city').notNull(),
    state: text('state').notNull(),
    pincode: text('pincode').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    googlePlaceId: text('google_place_id'),
    serviceableAreaId: integer('serviceable_area_id').references(() => serviceableAreas.id),
    isServiceable: boolean('is_serviceable').notNull().default(true),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_addresses_patient').on(t.patientUserId)]
);

// 23. coupons
export const coupons = pgTable('coupons', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  description: text('description'),
  discountType: text('discount_type').notNull(), // percentage | flat
  discountValue: numeric('discount_value', { precision: 10, scale: 2 }).notNull(),
  maxDiscountInr: numeric('max_discount_inr', { precision: 10, scale: 2 }),
  minOrderInr: numeric('min_order_inr', { precision: 10, scale: 2 }).notNull().default('0'),
  validFrom: timestamp('valid_from').notNull().defaultNow(),
  validUntil: timestamp('valid_until').notNull(),
  usageLimit: integer('usage_limit'),
  timesUsed: integer('times_used').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

// 10. bookings
export const bookings = pgTable(
  'bookings',
  {
    id: serial('id').primaryKey(),
    bookingCode: text('booking_code').notNull().unique(),
    patientUserId: integer('patient_user_id')
      .notNull()
      .references(() => users.id),
    familyMemberId: integer('family_member_id').references(() => familyMembers.id),
    patientDisplayName: text('patient_display_name').notNull(),
    patientAge: integer('patient_age').notNull(),
    patientGender: text('patient_gender').notNull(),
    addressId: integer('address_id')
      .notNull()
      .references(() => patientAddresses.id),
    addressSnapshot: jsonb('address_snapshot').notNull(),
    collectionLat: doublePrecision('collection_lat').notNull(),
    collectionLng: doublePrecision('collection_lng').notNull(),
    scheduledDate: text('scheduled_date').notNull(),
    scheduledSlot: text('scheduled_slot').notNull(),
    specialInstructions: text('special_instructions'),
    fastingAcknowledged: boolean('fasting_acknowledged').notNull().default(false),
    status: text('status').notNull().default('booking_confirmed'),
    assignedTechnicianId: integer('assigned_technician_id').references(() => technicians.id),
    assignedLaboratoryId: integer('assigned_laboratory_id').references(() => laboratories.id),
    couponId: integer('coupon_id').references(() => coupons.id),
    subtotalInr: numeric('subtotal_inr', { precision: 10, scale: 2 }).notNull(),
    discountInr: numeric('discount_inr', { precision: 10, scale: 2 }).notNull().default('0'),
    totalInr: numeric('total_inr', { precision: 10, scale: 2 }).notNull(),
    paymentStatus: text('payment_status').notNull().default('pending'), // pending | paid | failed | refunded
    paymentMethod: text('payment_method').default('upi'),
    cancellationReason: text('cancellation_reason'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('idx_bookings_patient').on(t.patientUserId),
    index('idx_bookings_status').on(t.status),
    index('idx_bookings_tech').on(t.assignedTechnicianId),
    index('idx_bookings_lab').on(t.assignedLaboratoryId),
  ]
);

// 11. booking_tests
export const bookingTests = pgTable(
  'booking_tests',
  {
    id: serial('id').primaryKey(),
    bookingId: integer('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    testId: integer('test_id').references(() => laboratoryTests.id),
    packageId: integer('package_id').references(() => testPackages.id),
    itemName: text('item_name').notNull(),
    sampleType: text('sample_type').notNull(),
    priceInr: numeric('price_inr', { precision: 10, scale: 2 }).notNull(),
  },
  (t) => [index('idx_booking_tests_booking').on(t.bookingId)]
);

// 13. technician_assignments
export const technicianAssignments = pgTable(
  'technician_assignments',
  {
    id: serial('id').primaryKey(),
    bookingId: integer('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    technicianId: integer('technician_id')
      .notNull()
      .references(() => technicians.id),
    assignedBy: integer('assigned_by').references(() => users.id),
    assignmentMode: text('assignment_mode').notNull().default('manual'), // manual | auto_suggested | auto_confirmed
    suitabilityScore: numeric('suitability_score', { precision: 5, scale: 2 }),
    status: text('status').notNull().default('pending_acceptance'),
    locationSharingConsent: boolean('location_sharing_consent').notNull().default(false),
    patientIdentityVerified: boolean('patient_identity_verified').notNull().default(false),
    assignedAt: timestamp('assigned_at').notNull().defaultNow(),
    acceptedAt: timestamp('accepted_at'),
    journeyStartedAt: timestamp('journey_started_at'),
    arrivedAt: timestamp('arrived_at'),
    completedAt: timestamp('completed_at'),
    notes: text('notes'),
  },
  (t) => [index('idx_assignments_booking').on(t.bookingId), index('idx_assignments_tech').on(t.technicianId)]
);

// 14. technician_locations
export const technicianLocations = pgTable(
  'technician_locations',
  {
    id: serial('id').primaryKey(),
    technicianId: integer('technician_id')
      .notNull()
      .references(() => technicians.id, { onDelete: 'cascade' }),
    assignmentId: integer('assignment_id').references(() => technicianAssignments.id, { onDelete: 'set null' }),
    bookingId: integer('booking_id').references(() => bookings.id, { onDelete: 'set null' }),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    heading: doublePrecision('heading'),
    speedMps: doublePrecision('speed_mps'),
    accuracyM: doublePrecision('accuracy_m'),
    recordedAt: timestamp('recorded_at').notNull().defaultNow(),
  },
  (t) => [index('idx_tech_loc_booking').on(t.bookingId), index('idx_tech_loc_tech').on(t.technicianId)]
);

// 15. sample_records
export const sampleRecords = pgTable(
  'sample_records',
  {
    id: serial('id').primaryKey(),
    bookingId: integer('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    sampleCode: text('sample_code').notNull().unique(),
    sampleType: text('sample_type').notNull(),
    status: text('status').notNull().default('pending_collection'), // pending_collection | collected | handover_pending | submitted_to_lab | accepted | rejected | recollection_requested
    collectedByTechnicianId: integer('collected_by_technician_id').references(() => technicians.id),
    collectionTimestamp: timestamp('collection_timestamp'),
    collectionNotes: text('collection_notes'),
    evidenceStoragePath: text('evidence_storage_path'),
    handoverRequestedAt: timestamp('handover_requested_at'),
    receivedByLabStaffId: integer('received_by_lab_staff_id').references(() => users.id),
    receivedAt: timestamp('received_at'),
    rejectionReason: text('rejection_reason'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_samples_booking').on(t.bookingId)]
);

// 16. sample_status_history
export const sampleStatusHistory = pgTable(
  'sample_status_history',
  {
    id: serial('id').primaryKey(),
    sampleId: integer('sample_id')
      .notNull()
      .references(() => sampleRecords.id, { onDelete: 'cascade' }),
    previousStatus: text('previous_status'),
    newStatus: text('new_status').notNull(),
    changedBy: integer('changed_by').references(() => users.id),
    remarks: text('remarks'),
    changedAt: timestamp('changed_at').notNull().defaultNow(),
  },
  (t) => [index('idx_sample_history_sample').on(t.sampleId)]
);

// 17. laboratory_processing
export const laboratoryProcessing = pgTable(
  'laboratory_processing',
  {
    id: serial('id').primaryKey(),
    bookingId: integer('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    laboratoryId: integer('laboratory_id')
      .notNull()
      .references(() => laboratories.id),
    sampleId: integer('sample_id').references(() => sampleRecords.id),
    assignedPersonnelName: text('assigned_personnel_name'),
    testingStatus: text('testing_status').notNull().default('queued'), // queued | testing_in_progress | completed | failed_recollection
    processingNotes: text('processing_notes'),
    authorizedReviewerName: text('authorized_reviewer_name'),
    reviewerUserId: integer('reviewer_user_id').references(() => users.id),
    startedAt: timestamp('started_at'),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_lab_proc_booking').on(t.bookingId), index('idx_lab_proc_lab').on(t.laboratoryId)]
);

// 18. medical_reports
export const medicalReports = pgTable(
  'medical_reports',
  {
    id: serial('id').primaryKey(),
    bookingId: integer('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    patientUserId: integer('patient_user_id')
      .notNull()
      .references(() => users.id),
    laboratoryId: integer('laboratory_id')
      .notNull()
      .references(() => laboratories.id),
    storagePath: text('storage_path').notNull(),
    fileName: text('file_name').notNull(),
    fileSizeBytes: integer('file_size_bytes').notNull(),
    reportDate: text('report_date').notNull(),
    version: integer('version').notNull().default(1),
    verificationStatus: text('verification_status').notNull().default('pending_verification'), // pending_verification | verified | rejected | replaced
    uploadedBy: integer('uploaded_by')
      .notNull()
      .references(() => users.id),
    verifiedBy: integer('verified_by').references(() => users.id),
    verifiedAt: timestamp('verified_at'),
    isPublished: boolean('is_published').notNull().default(false),
    publishedAt: timestamp('published_at'),
    reviewerName: text('reviewer_name'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_reports_patient').on(t.patientUserId), index('idx_reports_booking').on(t.bookingId)]
);

// 19. payments
export const payments = pgTable(
  'payments',
  {
    id: serial('id').primaryKey(),
    bookingId: integer('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    patientUserId: integer('patient_user_id')
      .notNull()
      .references(() => users.id),
    amountInr: numeric('amount_inr', { precision: 10, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('INR'),
    method: text('method').notNull(), // upi | card | netbanking | cash | razorpay_online
    status: text('status').notNull().default('pending'), // pending | paid | failed | refunded
    razorpayOrderId: text('razorpay_order_id'),
    razorpayPaymentId: text('razorpay_payment_id'),
    razorpaySignature: text('razorpay_signature'),
    gatewayPayload: jsonb('gateway_payload'),
    paidAt: timestamp('paid_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [index('idx_payments_booking').on(t.bookingId)]
);

// 20. invoices
export const invoices = pgTable('invoices', {
  id: serial('id').primaryKey(),
  invoiceNumber: text('invoice_number').notNull().unique(),
  bookingId: integer('booking_id')
    .notNull()
    .unique()
    .references(() => bookings.id, { onDelete: 'cascade' }),
  paymentId: integer('payment_id').references(() => payments.id),
  patientUserId: integer('patient_user_id')
    .notNull()
    .references(() => users.id),
  subtotalInr: numeric('subtotal_inr', { precision: 10, scale: 2 }).notNull(),
  discountInr: numeric('discount_inr', { precision: 10, scale: 2 }).notNull().default('0'),
  taxInr: numeric('tax_inr', { precision: 10, scale: 2 }).notNull().default('0'),
  totalInr: numeric('total_inr', { precision: 10, scale: 2 }).notNull(),
  lineItems: jsonb('line_items').notNull(),
  issuedAt: timestamp('issued_at').notNull().defaultNow(),
});

// 21. notifications
export const notifications = pgTable(
  'notifications',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    bookingId: integer('booking_id').references(() => bookings.id, { onDelete: 'cascade' }),
    channel: text('channel').notNull().default('in_app'), // in_app | sms | whatsapp | email
    eventType: text('event_type').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull(),
    deliveryStatus: text('delivery_status').notNull().default('sent'),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at'),
    metadata: jsonb('metadata').default({}),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_notifications_user').on(t.userId, t.isRead)]
);

// 24. audit_logs
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    actorUserId: integer('actor_user_id').references(() => users.id),
    actorRole: text('actor_role'),
    action: text('action').notNull(),
    entityTable: text('entity_table').notNull(),
    entityId: integer('entity_id'),
    oldData: jsonb('old_data'),
    newData: jsonb('new_data'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [index('idx_audit_entity').on(t.entityTable, t.entityId)]
);

// Supporting platform_settings table for Super Admin controls (auto-assignment, cash payments, etc.)
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: integer('updated_by').references(() => users.id),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
});

// Relations
export const usersRelations = relations(users, ({ one, many }) => ({
  patientProfile: one(patientProfiles, { fields: [users.id], references: [patientProfiles.userId] }),
  technician: one(technicians, { fields: [users.id], references: [technicians.userId] }),
  operationsStaff: one(operationsStaff, { fields: [users.id], references: [operationsStaff.userId] }),
  familyMembers: many(familyMembers),
  addresses: many(patientAddresses),
  bookings: many(bookings),
  notifications: many(notifications),
}));

export const bookingsRelations = relations(bookings, ({ one, many }) => ({
  patient: one(users, { fields: [bookings.patientUserId], references: [users.id] }),
  address: one(patientAddresses, { fields: [bookings.addressId], references: [patientAddresses.id] }),
  technician: one(technicians, { fields: [bookings.assignedTechnicianId], references: [technicians.id] }),
  laboratory: one(laboratories, { fields: [bookings.assignedLaboratoryId], references: [laboratories.id] }),
  tests: many(bookingTests),
  samples: many(sampleRecords),
  reports: many(medicalReports),
  payments: many(payments),
}));
