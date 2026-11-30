import fs from 'fs';
import path from 'path';
import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  bookingTests,
  bookings,
  coupons,
  familyMembers,
  invoices,
  laboratories,
  laboratoryProcessing,
  laboratoryTests,
  medicalReports,
  notifications,
  operationsStaff,
  patientAddresses,
  patientProfiles,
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
} from './schema.ts';
import { hashPassword } from '../middleware/auth.ts';
import { generateDiagnosticReportPdf } from '../lib/pdfGenerator.ts';

let seedPromise: Promise<void> | null = null;

export const REPORTS_STORAGE_DIR = path.resolve(process.cwd(), 'storage', 'medical-reports');
export const EVIDENCE_STORAGE_DIR = path.resolve(process.cwd(), 'storage', 'collection-evidence');

export function ensureStorageDirs() {
  fs.mkdirSync(REPORTS_STORAGE_DIR, { recursive: true });
  fs.mkdirSync(EVIDENCE_STORAGE_DIR, { recursive: true });
}

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeed().catch((err) => {
      seedPromise = null;
      console.error('Database seed failed:', err);
      throw err;
    });
  }
  return seedPromise;
}

async function runSeed() {
  ensureStorageDirs();
  const existingCategories = await db.select({ total: count() }).from(testCategories);
  if ((existingCategories[0]?.total ?? 0) > 0) {
    return;
  }

  // 1. Platform Settings
  await db
    .insert(platformSettings)
    .values([
      { key: 'auto_assignment_enabled', value: { enabled: false, requireOpsConfirmation: true } },
      { key: 'cash_payment_enabled', value: { enabled: true } },
    ])
    .onConflictDoNothing();

  // 2. Serviceable Areas
  const insertedAreas = await db
    .insert(serviceableAreas)
    .values([
      {
        city: 'Bengaluru',
        areaName: 'Indiranagar & Koramangala',
        pincode: '560038',
        centerLat: 12.9716,
        centerLng: 77.6412,
        radiusKm: 14,
      },
      {
        city: 'Bengaluru',
        areaName: 'Whitefield & Marathahalli',
        pincode: '560066',
        centerLat: 12.9698,
        centerLng: 77.7499,
        radiusKm: 12,
      },
      {
        city: 'Mumbai',
        areaName: 'Bandra & Andheri West',
        pincode: '400050',
        centerLat: 19.0596,
        centerLng: 72.8295,
        radiusKm: 15,
      },
      {
        city: 'New Delhi',
        areaName: 'South Delhi (Hauz Khas)',
        pincode: '110016',
        centerLat: 28.5494,
        centerLng: 77.2001,
        radiusKm: 14,
      },
    ])
    .returning();

  const blrArea = insertedAreas[0];
  const mumbaiArea = insertedAreas[2];

  // 3. Partner Laboratories
  const insertedLabs = await db
    .insert(laboratories)
    .values([
      {
        name: 'MediHome Central Reference Lab — Bengaluru',
        registrationNumber: 'KA-CLIN-2026-001',
        nablAccreditationId: 'NABL-MC-4102',
        contactPhone: '+91-80-40128800',
        contactEmail: 'lab.blr@medihome.demo',
        addressLine: '100 Feet Road, HAL 2nd Stage, Indiranagar',
        city: 'Bengaluru',
        pincode: '560038',
        latitude: 12.9784,
        longitude: 77.6408,
        serviceableAreaId: blrArea.id,
      },
      {
        name: 'MediHome West Clinical Diagnostics — Mumbai',
        registrationNumber: 'MH-CLIN-2026-014',
        nablAccreditationId: 'NABL-MC-5219',
        contactPhone: '+91-22-61204400',
        contactEmail: 'lab.bom@medihome.demo',
        addressLine: 'Linking Road, Bandra West',
        city: 'Mumbai',
        pincode: '400050',
        latitude: 19.0644,
        longitude: 72.8358,
        serviceableAreaId: mumbaiArea.id,
      },
    ])
    .returning();

  const blrLab = insertedLabs[0];
  const mumLab = insertedLabs[1];

  // 4. All 11 Test Categories
  const categoryNames = [
    ['Blood Tests', 'blood-tests', 'Routine hematology and blood biochemistry assays'],
    ['Diabetes Tests', 'diabetes-tests', 'Glycemic monitoring including HbA1c and fasting glucose'],
    ['Thyroid Tests', 'thyroid-tests', 'Complete thyroid hormone panel (T3, T4, TSH)'],
    ['Liver Function Tests', 'liver-function-tests', 'Hepatic enzyme, bilirubin, and serum protein markers'],
    ['Kidney Function Tests', 'kidney-function-tests', 'Renal filtration, creatinine, urea, and electrolyte panels'],
    ['Vitamin Tests', 'vitamin-tests', 'Micronutrient and vitamin deficiency screening'],
    ['Full Body Checkups', 'full-body-checkups', 'Comprehensive preventive annual health evaluations'],
    ['Lipid Profile', 'lipid-profile', 'Cardiovascular cholesterol and triglyceride assessment'],
    ['CBC', 'cbc', 'Complete blood count with differential leukocyte count'],
    ['Urine Tests', 'urine-tests', 'Routine urinalysis, microscopy, and culture screens'],
    ['Other Diagnostic Tests', 'other-diagnostic-tests', 'Specialized iron, inflammation, and cardiac risk markers'],
  ];

  const insertedCats = await db
    .insert(testCategories)
    .values(
      categoryNames.map(([name, slug, description], idx) => ({
        name,
        slug,
        description,
        displayOrder: idx + 1,
      }))
    )
    .returning();

  const catBySlug = Object.fromEntries(insertedCats.map((c) => [c.slug, c.id]));

  // 5. Laboratory Tests
  const insertedTests = await db
    .insert(laboratoryTests)
    .values([
      {
        categoryId: catBySlug['cbc'],
        testCode: 'CBC-01',
        name: 'Complete Blood Count (CBC)',
        description: 'Measures hemoglobin, RBC, WBC differential, hematocrit, and platelet indices across 24 parameters.',
        priceInr: '350.00',
        discountedPriceInr: '299.00',
        preparationInstructions: 'No fasting required. Drink water normally before collection.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 6-12 hours',
        sampleType: 'EDTA Whole Blood',
        requiredSkill: 'venipuncture',
        isPopular: true,
      },
      {
        categoryId: catBySlug['diabetes-tests'],
        testCode: 'HBA1C-01',
        name: 'HbA1c (Glycated Hemoglobin)',
        description: 'HPLC-certified evaluation of average blood glucose levels over the previous 2 to 3 months.',
        priceInr: '550.00',
        discountedPriceInr: '449.00',
        preparationInstructions: 'No fasting required. Sample can be collected at any time of day.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 12 hours',
        sampleType: 'EDTA Whole Blood',
        requiredSkill: 'venipuncture',
        isPopular: true,
      },
      {
        categoryId: catBySlug['diabetes-tests'],
        testCode: 'FBS-01',
        name: 'Fasting Blood Sugar (FBS)',
        description: 'Measures baseline plasma glucose concentration after an overnight fast.',
        priceInr: '150.00',
        discountedPriceInr: '119.00',
        preparationInstructions: '8 to 10 hours overnight fasting required. Plain water is permitted.',
        fastingRequired: true,
        fastingHours: 10,
        reportDeliveryEstimate: 'Within 6 hours',
        sampleType: 'Fluoride Plasma',
        requiredSkill: 'venipuncture',
        isPopular: false,
      },
      {
        categoryId: catBySlug['thyroid-tests'],
        testCode: 'THY-01',
        name: 'Thyroid Profile Total (T3, T4, TSH)',
        description: 'Evaluates Total T3, Total T4, and ultrasensitive TSH to screen thyroid gland balance.',
        priceInr: '650.00',
        discountedPriceInr: '499.00',
        preparationInstructions: 'Morning collection recommended. Inform phlebotomist of thyroid medications.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 18 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: true,
      },
      {
        categoryId: catBySlug['lipid-profile'],
        testCode: 'LIP-01',
        name: 'Lipid Profile Complete',
        description: 'Measures Total Cholesterol, HDL, LDL, VLDL, Triglycerides, and TC/HDL ratio.',
        priceInr: '750.00',
        discountedPriceInr: '599.00',
        preparationInstructions: '10 to 12 hours strict overnight fasting required. Avoid alcohol for 24 hours prior.',
        fastingRequired: true,
        fastingHours: 12,
        reportDeliveryEstimate: 'Within 18 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: true,
      },
      {
        categoryId: catBySlug['liver-function-tests'],
        testCode: 'LFT-01',
        name: 'Liver Function Test (LFT)',
        description: '11-parameter hepatic panel including Bilirubin, SGOT (AST), SGPT (ALT), ALP, GGT, and Albumin.',
        priceInr: '800.00',
        discountedPriceInr: '649.00',
        preparationInstructions: '8 to 10 hours fasting recommended for optimal baseline accuracy.',
        fastingRequired: true,
        fastingHours: 8,
        reportDeliveryEstimate: 'Within 24 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: false,
      },
      {
        categoryId: catBySlug['kidney-function-tests'],
        testCode: 'KFT-01',
        name: 'Kidney Function Test (KFT / RFT)',
        description: 'Evaluates Serum Creatinine, Blood Urea Nitrogen, Uric Acid, eGFR, Sodium, Potassium, and Chloride.',
        priceInr: '800.00',
        discountedPriceInr: '649.00',
        preparationInstructions: 'No fasting required. Stay normally hydrated.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 24 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: false,
      },
      {
        categoryId: catBySlug['vitamin-tests'],
        testCode: 'VITD-01',
        name: 'Vitamin D (25-Hydroxy Total)',
        description: 'CLIA assay measuring circulating 25-OH Vitamin D2 and D3 levels for bone and immune health.',
        priceInr: '1299.00',
        discountedPriceInr: '899.00',
        preparationInstructions: 'No fasting required.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 24 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: true,
      },
      {
        categoryId: catBySlug['vitamin-tests'],
        testCode: 'VITB12-01',
        name: 'Vitamin B12 (Cyanocobalamin)',
        description: 'Assesses circulating Vitamin B12 status supporting nerve function and red blood cell production.',
        priceInr: '950.00',
        discountedPriceInr: '699.00',
        preparationInstructions: '6 to 8 hours fasting preferred; avoid B12 supplements on the morning of collection.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 24 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: true,
      },
      {
        categoryId: catBySlug['urine-tests'],
        testCode: 'URI-01',
        name: 'Urine Routine & Microscopy',
        description: 'Evaluates physical, chemical (glucose, protein, ketones), and microscopic sediment parameters.',
        priceInr: '250.00',
        discountedPriceInr: '199.00',
        preparationInstructions: 'Collect midstream first-morning sample in the sterile container provided.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 12 hours',
        sampleType: 'Sterile Urine',
        requiredSkill: 'urine_collection',
        isPopular: false,
      },
      {
        categoryId: catBySlug['blood-tests'],
        testCode: 'IRON-01',
        name: 'Iron Studies & Ferritin',
        description: 'Measures Serum Iron, TIBC, Transferrin Saturation, and Ferritin stores.',
        priceInr: '900.00',
        discountedPriceInr: '749.00',
        preparationInstructions: '10 hours overnight fasting required. Avoid iron supplements for 24 hours prior.',
        fastingRequired: true,
        fastingHours: 10,
        reportDeliveryEstimate: 'Within 24 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: false,
      },
      {
        categoryId: catBySlug['other-diagnostic-tests'],
        testCode: 'HSCRP-01',
        name: 'High-Sensitivity CRP (hs-CRP)',
        description: 'Quantifies low-grade systemic inflammation and cardiovascular risk markers.',
        priceInr: '700.00',
        discountedPriceInr: '549.00',
        preparationInstructions: 'No fasting required.',
        fastingRequired: false,
        fastingHours: 0,
        reportDeliveryEstimate: 'Within 24 hours',
        sampleType: 'Serum',
        requiredSkill: 'venipuncture',
        isPopular: false,
      },
    ])
    .returning();

  // 6. Health Packages
  await db.insert(testPackages).values([
    {
      packageCode: 'PKG-FULL-72',
      name: 'MediHome Essential Full Body Checkup',
      description: '72 clinical parameters covering CBC, HbA1c, Fasting Glucose, Thyroid Profile, Lipid Profile, LFT, KFT, and Urine Routine.',
      priceInr: '1499.00',
      mrpInr: '3199.00',
      fastingRequired: true,
      fastingHours: 10,
      preparationInstructions: '10 to 12 hours overnight fasting required. Plain water is allowed.',
      reportDeliveryEstimate: 'Within 24 hours',
      includedTestIds: insertedTests.slice(0, 7).map((t) => t.id),
      isPopular: true,
    },
    {
      packageCode: 'PKG-SENIOR-94',
      name: 'Comprehensive Senior Care Panel',
      description: '94 parameters designed for ages 50+, including Vitamin D, Vitamin B12, HbA1c, Cardiac hs-CRP, Kidney, Liver, and Lipid Profile.',
      priceInr: '2499.00',
      mrpInr: '4999.00',
      fastingRequired: true,
      fastingHours: 12,
      preparationInstructions: '10 to 12 hours overnight fasting required. Continue prescribed daily medications with plain water unless advised otherwise.',
      reportDeliveryEstimate: 'Within 24-36 hours',
      includedTestIds: insertedTests.map((t) => t.id),
      isPopular: true,
    },
    {
      packageCode: 'PKG-DIAB-THY',
      name: 'Diabetes & Thyroid Monitoring Package',
      description: 'Targeted metabolic panel with HbA1c, Fasting Blood Sugar, Total Thyroid Profile (T3, T4, TSH), and Kidney Creatinine.',
      priceInr: '999.00',
      mrpInr: '1850.00',
      fastingRequired: true,
      fastingHours: 10,
      preparationInstructions: '8 to 10 hours overnight fasting required prior to morning sample collection.',
      reportDeliveryEstimate: 'Within 18 hours',
      includedTestIds: [insertedTests[1].id, insertedTests[2].id, insertedTests[3].id, insertedTests[6].id],
      isPopular: true,
    },
    {
      packageCode: 'PKG-VIT-PLUS',
      name: 'Fatigue & Vitamin Wellness Screen',
      description: 'Checks Vitamin D, Vitamin B12, Iron Studies & Ferritin, Complete Blood Count, and Thyroid Profile.',
      priceInr: '1799.00',
      mrpInr: '3499.00',
      fastingRequired: true,
      fastingHours: 10,
      preparationInstructions: '10 hours overnight fasting required. Pause iron or vitamin supplements for 24 hours prior.',
      reportDeliveryEstimate: 'Within 24 hours',
      includedTestIds: [insertedTests[0].id, insertedTests[3].id, insertedTests[7].id, insertedTests[8].id, insertedTests[10].id],
      isPopular: false,
    },
  ]);

  // 7. Coupons
  const sixMonthsOut = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000);
  await db.insert(coupons).values([
    {
      code: 'MEDIHOME20',
      description: '20% off on home diagnostic bookings above Rs. 799 (max Rs. 400)',
      discountType: 'percentage',
      discountValue: '20.00',
      maxDiscountInr: '400.00',
      minOrderInr: '799.00',
      validUntil: sixMonthsOut,
    },
    {
      code: 'FIRST150',
      description: 'Flat Rs. 150 off on orders above Rs. 499',
      discountType: 'flat',
      discountValue: '150.00',
      maxDiscountInr: '150.00',
      minOrderInr: '499.00',
      validUntil: sixMonthsOut,
    },
    {
      code: 'SENIOR250',
      description: 'Flat Rs. 250 off on full body packages above Rs. 1,400',
      discountType: 'flat',
      discountValue: '250.00',
      maxDiscountInr: '250.00',
      minOrderInr: '1400.00',
      validUntil: sixMonthsOut,
    },
  ]);

  // 8. Seed Demo Users across all 5 roles
  const demoPassHash = hashPassword('MediHome@2026');
  const insertedUsers = await db
    .insert(users)
    .values([
      {
        uid: 'demo-patient-ananya',
        fullName: 'Ananya Sharma',
        email: 'patient@medihome.demo',
        mobileNumber: '+91-9845011223',
        mobileVerified: true,
        passwordHash: demoPassHash,
        role: 'patient',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      },
      {
        uid: 'demo-tech-sunita',
        fullName: 'Sunita Rao',
        email: 'tech@medihome.demo',
        mobileNumber: '+91-9845022334',
        mobileVerified: true,
        passwordHash: demoPassHash,
        role: 'technician',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      },
      {
        uid: 'demo-tech-rakesh',
        fullName: 'Rakesh Verma',
        email: 'rakesh.tech@medihome.demo',
        mobileNumber: '+91-9845033445',
        mobileVerified: true,
        passwordHash: demoPassHash,
        role: 'technician',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      },
      {
        uid: 'demo-tech-priya',
        fullName: 'Priya Menon',
        email: 'priya.tech@medihome.demo',
        mobileNumber: '+91-9820044556',
        mobileVerified: true,
        passwordHash: demoPassHash,
        role: 'technician',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      },
      {
        uid: 'demo-ops-manager',
        fullName: 'Vikram Deshmukh',
        email: 'ops@medihome.demo',
        mobileNumber: '+91-9845055667',
        mobileVerified: true,
        passwordHash: demoPassHash,
        role: 'operations_manager',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      },
      {
        uid: 'demo-lab-admin',
        fullName: 'Dr. Kavitha Nair',
        email: 'lab@medihome.demo',
        mobileNumber: '+91-9845066778',
        mobileVerified: true,
        passwordHash: demoPassHash,
        role: 'lab_admin',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      },
      {
        uid: 'demo-super-admin',
        fullName: 'Rohan Kulkarni',
        email: 'admin@medihome.demo',
        mobileNumber: '+91-9845077889',
        mobileVerified: true,
        passwordHash: demoPassHash,
        role: 'super_admin',
        dpdpConsentAccepted: true,
        dpdpConsentAt: new Date(),
      },
    ])
    .returning();

  const [patientUser, techSunitaUser, techRakeshUser, techPriyaUser, opsUser, labUser, adminUser] =
    insertedUsers;

  // Patient Profile & Family Members
  await db.insert(patientProfiles).values({
    userId: patientUser.id,
    dateOfBirth: '1991-06-14',
    age: 35,
    gender: 'female',
    bloodGroup: 'B+',
    emergencyContact: '+91-9845099112',
  });

  const insertedFamily = await db
    .insert(familyMembers)
    .values([
      {
        patientUserId: patientUser.id,
        fullName: 'Meera Sharma',
        relationship: 'Mother',
        age: 62,
        gender: 'female',
        mobileNumber: '+91-9845011229',
      },
      {
        patientUserId: patientUser.id,
        fullName: 'Arjun Sharma',
        relationship: 'Spouse',
        age: 37,
        gender: 'male',
        mobileNumber: '+91-9845011230',
      },
    ])
    .returning();

  // Patient Addresses
  const insertedAddresses = await db
    .insert(patientAddresses)
    .values([
      {
        patientUserId: patientUser.id,
        label: 'Home — Indiranagar',
        addressLine1: 'Flat 402, Palm Grove Residency, 12th Main',
        addressLine2: 'HAL 2nd Stage, Indiranagar',
        landmark: 'Near ESI Hospital',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560038',
        latitude: 12.9718,
        longitude: 77.6418,
        serviceableAreaId: blrArea.id,
        isServiceable: true,
        isDefault: true,
      },
      {
        patientUserId: patientUser.id,
        label: 'Parents Home — Koramangala',
        addressLine1: 'No. 18, 4th Block, 80 Feet Road',
        addressLine2: 'Koramangala',
        landmark: 'Opposite Sony World Junction',
        city: 'Bengaluru',
        state: 'Karnataka',
        pincode: '560034',
        latitude: 12.9352,
        longitude: 77.6245,
        serviceableAreaId: blrArea.id,
        isServiceable: true,
        isDefault: false,
      },
    ])
    .returning();

  // Technicians
  const insertedTechs = await db
    .insert(technicians)
    .values([
      {
        userId: techSunitaUser.id,
        employeeCode: 'PHL-BLR-101',
        verificationStatus: 'verified',
        certificationNumber: 'DMLT-KA-8841',
        isAvailable: true,
        skills: ['venipuncture', 'urine_collection', 'swab_collection', 'pediatric'],
        maxConcurrentJobs: 5,
        activeWorkload: 1,
        homeServiceAreaId: blrArea.id,
        assignedLaboratoryId: blrLab.id,
        currentLat: 12.9756,
        currentLng: 77.6382,
        lastLocationAt: new Date(),
      },
      {
        userId: techRakeshUser.id,
        employeeCode: 'PHL-BLR-102',
        verificationStatus: 'verified',
        certificationNumber: 'DMLT-KA-9104',
        isAvailable: true,
        skills: ['venipuncture', 'urine_collection', 'swab_collection'],
        maxConcurrentJobs: 4,
        activeWorkload: 0,
        homeServiceAreaId: blrArea.id,
        assignedLaboratoryId: blrLab.id,
        currentLat: 12.9592,
        currentLng: 77.6476,
        lastLocationAt: new Date(),
      },
      {
        userId: techPriyaUser.id,
        employeeCode: 'PHL-BOM-201',
        verificationStatus: 'verified',
        certificationNumber: 'DMLT-MH-7723',
        isAvailable: true,
        skills: ['venipuncture', 'urine_collection', 'swab_collection'],
        maxConcurrentJobs: 4,
        activeWorkload: 0,
        homeServiceAreaId: mumbaiArea.id,
        assignedLaboratoryId: mumLab.id,
        currentLat: 19.0621,
        currentLng: 72.8331,
        lastLocationAt: new Date(),
      },
    ])
    .returning();

  const [techSunita] = insertedTechs;

  // Operations & Lab Staff records
  await db.insert(operationsStaff).values([
    {
      userId: opsUser.id,
      employeeCode: 'OPS-BLR-01',
      department: 'operations',
      permissions: { assignTechnician: true, reschedule: true, cancel: true, receiveSample: false, publishReport: false },
    },
    {
      userId: labUser.id,
      employeeCode: 'LAB-BLR-01',
      laboratoryId: blrLab.id,
      department: 'pathology_lab',
      permissions: { assignTechnician: false, reschedule: false, cancel: false, receiveSample: true, publishReport: true },
    },
  ]);

  // 9. Realistic Demo Bookings spanning the full lifecycle
  const today = new Date().toISOString().split('T')[0];
  const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];

  const [activeBooking, unassignedBooking, handoverBooking, completedBooking] = await db
    .insert(bookings)
    .values([
      {
        bookingCode: 'MH-2026-482910',
        patientUserId: patientUser.id,
        patientDisplayName: 'Ananya Sharma',
        patientAge: 35,
        patientGender: 'female',
        addressId: insertedAddresses[0].id,
        addressSnapshot: insertedAddresses[0],
        collectionLat: insertedAddresses[0].latitude,
        collectionLng: insertedAddresses[0].longitude,
        scheduledDate: today,
        scheduledSlot: '07:00 AM - 08:00 AM',
        specialInstructions: 'Please ring bell 402; fasting sample ready.',
        fastingAcknowledged: true,
        status: 'technician_on_the_way',
        assignedTechnicianId: techSunita.id,
        assignedLaboratoryId: blrLab.id,
        subtotalInr: '1397.00',
        discountInr: '150.00',
        totalInr: '1247.00',
        paymentStatus: 'paid',
        paymentMethod: 'upi',
      },
      {
        bookingCode: 'MH-2026-482945',
        patientUserId: patientUser.id,
        familyMemberId: insertedFamily[0].id,
        patientDisplayName: 'Meera Sharma',
        patientAge: 62,
        patientGender: 'female',
        addressId: insertedAddresses[1].id,
        addressSnapshot: insertedAddresses[1],
        collectionLat: insertedAddresses[1].latitude,
        collectionLng: insertedAddresses[1].longitude,
        scheduledDate: tomorrow,
        scheduledSlot: '08:00 AM - 09:00 AM',
        specialInstructions: 'Senior citizen patient — gentle venipuncture preferred.',
        fastingAcknowledged: true,
        status: 'booking_confirmed',
        assignedLaboratoryId: blrLab.id,
        subtotalInr: '2499.00',
        discountInr: '250.00',
        totalInr: '2249.00',
        paymentStatus: 'paid',
        paymentMethod: 'razorpay_online',
      },
      {
        bookingCode: 'MH-2026-482890',
        patientUserId: patientUser.id,
        familyMemberId: insertedFamily[1].id,
        patientDisplayName: 'Arjun Sharma',
        patientAge: 37,
        patientGender: 'male',
        addressId: insertedAddresses[0].id,
        addressSnapshot: insertedAddresses[0],
        collectionLat: insertedAddresses[0].latitude,
        collectionLng: insertedAddresses[0].longitude,
        scheduledDate: today,
        scheduledSlot: '06:30 AM - 07:30 AM',
        fastingAcknowledged: true,
        status: 'sample_collected',
        assignedTechnicianId: techSunita.id,
        assignedLaboratoryId: blrLab.id,
        subtotalInr: '1048.00',
        discountInr: '0.00',
        totalInr: '1048.00',
        paymentStatus: 'paid',
        paymentMethod: 'card',
      },
      {
        bookingCode: 'MH-2026-481204',
        patientUserId: patientUser.id,
        patientDisplayName: 'Ananya Sharma',
        patientAge: 35,
        patientGender: 'female',
        addressId: insertedAddresses[0].id,
        addressSnapshot: insertedAddresses[0],
        collectionLat: insertedAddresses[0].latitude,
        collectionLng: insertedAddresses[0].longitude,
        scheduledDate: yesterday,
        scheduledSlot: '07:00 AM - 08:00 AM',
        fastingAcknowledged: true,
        status: 'report_ready',
        assignedTechnicianId: techSunita.id,
        assignedLaboratoryId: blrLab.id,
        subtotalInr: '1499.00',
        discountInr: '150.00',
        totalInr: '1349.00',
        paymentStatus: 'paid',
        paymentMethod: 'upi',
      },
    ])
    .returning();

  // Booking Tests
  await db.insert(bookingTests).values([
    {
      bookingId: activeBooking.id,
      testId: insertedTests[0].id,
      itemName: 'Complete Blood Count (CBC)',
      sampleType: 'EDTA Whole Blood',
      priceInr: '299.00',
    },
    {
      bookingId: activeBooking.id,
      testId: insertedTests[3].id,
      itemName: 'Thyroid Profile Total (T3, T4, TSH)',
      sampleType: 'Serum',
      priceInr: '499.00',
    },
    {
      bookingId: activeBooking.id,
      testId: insertedTests[4].id,
      itemName: 'Lipid Profile Complete',
      sampleType: 'Serum',
      priceInr: '599.00',
    },
    {
      bookingId: unassignedBooking.id,
      itemName: 'Comprehensive Senior Care Panel',
      sampleType: 'Whole Blood & Serum',
      priceInr: '2499.00',
    },
    {
      bookingId: handoverBooking.id,
      testId: insertedTests[1].id,
      itemName: 'HbA1c (Glycated Hemoglobin)',
      sampleType: 'EDTA Whole Blood',
      priceInr: '449.00',
    },
    {
      bookingId: handoverBooking.id,
      testId: insertedTests[4].id,
      itemName: 'Lipid Profile Complete',
      sampleType: 'Serum',
      priceInr: '599.00',
    },
    {
      bookingId: completedBooking.id,
      itemName: 'MediHome Essential Full Body Checkup',
      sampleType: 'Whole Blood, Serum & Urine',
      priceInr: '1499.00',
    },
  ]);

  // Technician Assignments & Initial GPS breadcrumb for activeBooking
  const [activeAssignment] = await db
    .insert(technicianAssignments)
    .values([
      {
        bookingId: activeBooking.id,
        technicianId: techSunita.id,
        assignedBy: opsUser.id,
        assignmentMode: 'auto_suggested',
        suitabilityScore: '92.40',
        status: 'on_the_way',
        locationSharingConsent: true,
        acceptedAt: new Date(Date.now() - 25 * 60000),
        journeyStartedAt: new Date(Date.now() - 12 * 60000),
      },
      {
        bookingId: handoverBooking.id,
        technicianId: techSunita.id,
        assignedBy: opsUser.id,
        assignmentMode: 'manual',
        status: 'handover_pending',
        locationSharingConsent: true,
        patientIdentityVerified: true,
        acceptedAt: new Date(Date.now() - 90 * 60000),
        journeyStartedAt: new Date(Date.now() - 75 * 60000),
        arrivedAt: new Date(Date.now() - 60 * 60000),
      },
      {
        bookingId: completedBooking.id,
        technicianId: techSunita.id,
        assignedBy: opsUser.id,
        assignmentMode: 'manual',
        status: 'completed',
        locationSharingConsent: true,
        patientIdentityVerified: true,
        completedAt: new Date(Date.now() - 20 * 3600000),
      },
    ])
    .returning();

  await db.insert(technicianLocations).values({
    technicianId: techSunita.id,
    assignmentId: activeAssignment.id,
    bookingId: activeBooking.id,
    latitude: 12.9756,
    longitude: 77.6382,
    heading: 145,
    speedMps: 6.2,
    accuracyM: 8,
  });

  // Sample Records: 1 awaiting lab confirmation (handoverBooking) + 1 completed (completedBooking)
  const [pendingSample, completedSample] = await db
    .insert(sampleRecords)
    .values([
      {
        bookingId: handoverBooking.id,
        sampleCode: 'SMP-BLR-90412',
        sampleType: 'EDTA Whole Blood & Serum',
        status: 'handover_pending',
        collectedByTechnicianId: techSunita.id,
        collectionTimestamp: new Date(Date.now() - 45 * 60000),
        collectionNotes: 'Two vacutainer tubes sealed in cold-chain pouch (4°C).',
        handoverRequestedAt: new Date(Date.now() - 20 * 60000),
      },
      {
        bookingId: completedBooking.id,
        sampleCode: 'SMP-BLR-89210',
        sampleType: 'Whole Blood, Serum & Urine',
        status: 'accepted',
        collectedByTechnicianId: techSunita.id,
        collectionTimestamp: new Date(Date.now() - 24 * 3600000),
        collectionNotes: 'Fasting sample verified at 07:12 AM.',
        handoverRequestedAt: new Date(Date.now() - 22 * 3600000),
        receivedByLabStaffId: labUser.id,
        receivedAt: new Date(Date.now() - 21 * 3600000),
      },
    ])
    .returning();

  await db.insert(sampleStatusHistory).values([
    {
      sampleId: pendingSample.id,
      previousStatus: 'collected',
      newStatus: 'handover_pending',
      changedBy: techSunitaUser.id,
      remarks: 'Sample delivered to receiving bay; awaiting lab staff receipt verification.',
    },
    {
      sampleId: completedSample.id,
      previousStatus: 'handover_pending',
      newStatus: 'submitted_to_lab',
      changedBy: labUser.id,
      remarks: 'Barcode verified and accepted at Bengaluru Central Reference Lab.',
    },
  ]);

  await db.insert(laboratoryProcessing).values({
    bookingId: completedBooking.id,
    laboratoryId: blrLab.id,
    sampleId: completedSample.id,
    assignedPersonnelName: 'Suresh Menon (Sr. Lab Technologist)',
    testingStatus: 'completed',
    processingNotes: 'All 72 biochemical and hematological parameters validated against quality controls.',
    authorizedReviewerName: 'Dr. Kavitha Nair, MD Pathology',
    reviewerUserId: labUser.id,
    startedAt: new Date(Date.now() - 20 * 3600000),
    completedAt: new Date(Date.now() - 14 * 3600000),
  });

  // Generate real viewable PDF for completedBooking
  const pdfFileName = 'MediHome-Report-MH-2026-481204.pdf';
  const pdfDiskPath = path.join(REPORTS_STORAGE_DIR, pdfFileName);
  const pdfBuf = generateDiagnosticReportPdf({
    bookingCode: completedBooking.bookingCode,
    patientName: 'Ananya Sharma',
    patientAge: 35,
    patientGender: 'Female',
    sampleCode: completedSample.sampleCode,
    reportDate: yesterday,
    laboratoryName: blrLab.name,
    nablId: blrLab.nablAccreditationId || 'NABL-MC-4102',
    reviewerName: 'Dr. Kavitha Nair, MD Pathology',
    tests: [
      { name: 'Complete Blood Count (CBC)', sampleType: 'EDTA Whole Blood' },
      { name: 'HbA1c (Glycated Hemoglobin)', sampleType: 'EDTA Whole Blood' },
      { name: 'Thyroid Profile Total (T3, T4, TSH)', sampleType: 'Serum' },
      { name: 'Lipid Profile Complete', sampleType: 'Serum' },
      { name: 'Liver Function Test (LFT)', sampleType: 'Serum' },
      { name: 'Kidney Function Test (KFT)', sampleType: 'Serum' },
      { name: 'Urine Routine & Microscopy', sampleType: 'Sterile Urine' },
    ],
    notes: 'All assay controls passed internal NABL quality benchmarks.',
  });
  fs.writeFileSync(pdfDiskPath, pdfBuf);

  await db.insert(medicalReports).values({
    bookingId: completedBooking.id,
    patientUserId: patientUser.id,
    laboratoryId: blrLab.id,
    storagePath: pdfFileName,
    fileName: pdfFileName,
    fileSizeBytes: pdfBuf.length,
    reportDate: yesterday,
    version: 1,
    verificationStatus: 'verified',
    uploadedBy: labUser.id,
    verifiedBy: labUser.id,
    verifiedAt: new Date(Date.now() - 13 * 3600000),
    isPublished: true,
    publishedAt: new Date(Date.now() - 13 * 3600000),
    reviewerName: 'Dr. Kavitha Nair, MD Pathology',
  });

  // Payments & Invoices
  const seededPayments = await db
    .insert(payments)
    .values([
      {
        bookingId: activeBooking.id,
        patientUserId: patientUser.id,
        amountInr: '1247.00',
        method: 'upi',
        status: 'paid',
        razorpayOrderId: 'order_sandbox_482910',
        razorpayPaymentId: 'pay_sandbox_482910',
        paidAt: new Date(Date.now() - 3 * 3600000),
      },
      {
        bookingId: completedBooking.id,
        patientUserId: patientUser.id,
        amountInr: '1349.00',
        method: 'upi',
        status: 'paid',
        razorpayOrderId: 'order_sandbox_481204',
        razorpayPaymentId: 'pay_sandbox_481204',
        paidAt: new Date(Date.now() - 28 * 3600000),
      },
    ])
    .returning();

  await db.insert(invoices).values([
    {
      invoiceNumber: 'INV-MH-2026-482910',
      bookingId: activeBooking.id,
      paymentId: seededPayments[0].id,
      patientUserId: patientUser.id,
      subtotalInr: '1397.00',
      discountInr: '150.00',
      taxInr: '0.00',
      totalInr: '1247.00',
      lineItems: [
        { name: 'Complete Blood Count (CBC)', amount: 299 },
        { name: 'Thyroid Profile Total (T3, T4, TSH)', amount: 499 },
        { name: 'Lipid Profile Complete', amount: 599 },
      ],
    },
    {
      invoiceNumber: 'INV-MH-2026-481204',
      bookingId: completedBooking.id,
      paymentId: seededPayments[1].id,
      patientUserId: patientUser.id,
      subtotalInr: '1499.00',
      discountInr: '150.00',
      taxInr: '0.00',
      totalInr: '1349.00',
      lineItems: [{ name: 'MediHome Essential Full Body Checkup', amount: 1499 }],
    },
  ]);

  // Notifications & Audit Log
  await db.insert(notifications).values([
    {
      userId: patientUser.id,
      bookingId: activeBooking.id,
      eventType: 'technician_on_the_way',
      title: 'Phlebotomist On The Way',
      body: 'Sunita Rao has started travelling to your Indiranagar address for booking MH-2026-482910.',
      isRead: false,
    },
    {
      userId: patientUser.id,
      bookingId: completedBooking.id,
      eventType: 'report_ready',
      title: 'Verified Diagnostic Report Ready',
      body: 'Your verified PDF report for MH-2026-481204 is available to view and download.',
      isRead: false,
    },
    {
      userId: opsUser.id,
      bookingId: unassignedBooking.id,
      eventType: 'booking_confirmed',
      title: 'New Unassigned Booking',
      body: 'Booking MH-2026-482945 (Meera Sharma, Koramangala) requires phlebotomist assignment.',
      isRead: false,
    },
  ]);

  await db.insert(auditLogs).values({
    actorUserId: adminUser.id,
    actorRole: 'super_admin',
    action: 'PLATFORM_INITIALIZED',
    entityTable: 'platform_settings',
    newData: { message: 'Initial MediHome clinical catalog and demo workflows seeded' },
  });
}
