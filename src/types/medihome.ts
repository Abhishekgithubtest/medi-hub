export type UserRole =
  | 'patient'
  | 'technician'
  | 'operations_manager'
  | 'lab_admin'
  | 'super_admin';

export type BookingStatus =
  | 'booking_confirmed'
  | 'technician_assigned'
  | 'technician_on_the_way'
  | 'technician_arrived'
  | 'sample_collected'
  | 'sample_submitted_to_lab'
  | 'testing_in_progress'
  | 'report_ready'
  | 'cancelled'
  | 'recollection_required';

export const BOOKING_PROGRESS_STEPS: { status: BookingStatus; label: string; shortLabel: string }[] = [
  { status: 'booking_confirmed', label: 'Booking Confirmed', shortLabel: 'Confirmed' },
  { status: 'technician_assigned', label: 'Technician Assigned', shortLabel: 'Assigned' },
  { status: 'technician_on_the_way', label: 'Technician On The Way', shortLabel: 'En Route' },
  { status: 'technician_arrived', label: 'Technician Arrived', shortLabel: 'Arrived' },
  { status: 'sample_collected', label: 'Sample Collected', shortLabel: 'Collected' },
  { status: 'sample_submitted_to_lab', label: 'Sample Submitted To Laboratory', shortLabel: 'At Lab' },
  { status: 'testing_in_progress', label: 'Testing In Progress', shortLabel: 'Testing' },
  { status: 'report_ready', label: 'Report Ready', shortLabel: 'Report Ready' },
];

export interface AuthUser {
  id: number;
  uid: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  mobileVerified: boolean;
  role: UserRole;
  isActive?: boolean;
}

export interface PatientProfile {
  id: number;
  userId: number;
  dateOfBirth: string | null;
  age: number | null;
  gender: string | null;
  bloodGroup: string | null;
  emergencyContact: string | null;
}

export interface FamilyMember {
  id: number;
  patientUserId: number;
  fullName: string;
  relationship: string;
  age: number;
  gender: string;
  mobileNumber: string | null;
}

export interface PatientAddress {
  id: number;
  patientUserId: number;
  label: string;
  addressLine1: string;
  addressLine2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  latitude: number;
  longitude: number;
  serviceableAreaId: number | null;
  isServiceable: boolean;
  isDefault: boolean;
}

export interface TestCategory {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  displayOrder: number;
}

export interface LaboratoryTest {
  id: number;
  categoryId: number;
  testCode: string;
  name: string;
  description: string;
  priceInr: string;
  discountedPriceInr: string | null;
  preparationInstructions: string;
  fastingRequired: boolean;
  fastingHours: number;
  reportDeliveryEstimate: string;
  sampleType: string;
  requiredSkill: string;
  collectionOptions: string[];
  isPopular: boolean;
}

export interface TestPackage {
  id: number;
  packageCode: string;
  name: string;
  description: string;
  priceInr: string;
  mrpInr: string;
  fastingRequired: boolean;
  fastingHours: number;
  preparationInstructions: string;
  reportDeliveryEstimate: string;
  includedTestIds: number[];
  isPopular: boolean;
}

export interface Coupon {
  id: number;
  code: string;
  description: string | null;
  discountType: 'percentage' | 'flat';
  discountValue: string;
  maxDiscountInr: string | null;
  minOrderInr: string;
  validUntil: string;
  isActive: boolean;
}

export interface ServiceableArea {
  id: number;
  city: string;
  areaName: string;
  pincode: string;
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  isActive: boolean;
}

export interface Laboratory {
  id: number;
  name: string;
  registrationNumber: string;
  nablAccreditationId: string | null;
  contactPhone: string;
  contactEmail: string;
  addressLine: string;
  city: string;
  pincode: string;
  latitude: number;
  longitude: number;
  isActive: boolean;
}

export interface EnrichedBooking {
  id: number;
  bookingCode: string;
  patientUserId: number;
  patientDisplayName: string;
  patientAge: number;
  patientGender: string;
  patientContact?: string;
  addressSnapshot: PatientAddress;
  collectionLat: number;
  collectionLng: number;
  scheduledDate: string;
  scheduledSlot: string;
  specialInstructions: string | null;
  fastingAcknowledged: boolean;
  status: BookingStatus;
  assignedTechnicianId: number | null;
  assignedLaboratoryId: number | null;
  subtotalInr: string;
  discountInr: string;
  totalInr: string;
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  paymentMethod: string | null;
  cancellationReason: string | null;
  createdAt: string;
  trackingActive: boolean;
  tests: { id: number; itemName: string; sampleType: string; priceInr: string }[];
  samples: {
    id: number;
    sampleCode: string;
    sampleType: string;
    status: string;
    collectionTimestamp: string | null;
    rejectionReason: string | null;
  }[];
  processing: {
    id: number;
    testingStatus: string;
    assignedPersonnelName: string | null;
    authorizedReviewerName: string | null;
  } | null;
  reports: {
    id: number;
    fileName: string;
    reportDate: string;
    version: number;
    verificationStatus: string;
    isPublished: boolean;
    reviewerName: string | null;
  }[];
  invoice: {
    invoiceNumber: string;
    subtotalInr: string;
    discountInr: string;
    totalInr: string;
    issuedAt: string;
  } | null;
  technician: {
    id: number;
    employeeCode: string;
    fullName: string;
    mobileNumber: string;
    verificationStatus: string;
    currentLat: number | null;
    currentLng: number | null;
    lastLocationAt: string | null;
  } | null;
  laboratory: Laboratory | null;
}

export interface MedicalReportItem {
  id: number;
  bookingId: number;
  bookingCode: string;
  patientDisplayName: string;
  fileName: string;
  fileSizeBytes: number;
  reportDate: string;
  version: number;
  verificationStatus: string;
  isPublished: boolean;
  reviewerName: string | null;
  laboratoryName: string;
  nablAccreditationId: string;
}

export interface NotificationItem {
  id: number;
  bookingId: number | null;
  eventType: string;
  title: string;
  body: string;
  isRead: boolean;
  createdAt: string;
}

export interface CartItem {
  kind: 'test' | 'package';
  id: number;
  code: string;
  name: string;
  priceInr: number;
  mrpInr: number;
  sampleType: string;
  fastingRequired: boolean;
  fastingHours: number;
  preparationInstructions: string;
  reportDeliveryEstimate: string;
}
