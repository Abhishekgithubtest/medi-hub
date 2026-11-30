import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Eye,
  FileText,
  Headphones,
  HeartPulse,
  Home,
  LogOut,
  MapPin,
  Navigation,
  Package,
  Phone,
  Plus,
  Receipt,
  Search,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Stethoscope,
  Tag,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useCart } from '../../contexts/CartContext';
import { apiFetch, useRealtimeSocket } from '../../lib/api';
import {
  BOOKING_PROGRESS_STEPS,
  type Coupon,
  type EnrichedBooking,
  type FamilyMember,
  type LaboratoryTest,
  type MedicalReportItem,
  type PatientAddress,
  type ServiceableArea,
  type TestCategory,
  type TestPackage,
} from '../../types/medihome';
import { NotificationBell } from '../common/NotificationDrawer';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { MedicalDisclaimerFooter, StatusText } from '../common/StatusDisplay';
import { type MapMarkerItem, MediHomeMap } from '../maps/MediHomeMap';

type PatientTab = 'home' | 'catalog' | 'cart' | 'bookings' | 'reports' | 'account';

const TIME_SLOTS = [
  '06:30 - 07:30',
  '07:30 - 08:30',
  '08:30 - 09:30',
  '09:30 - 10:30',
  '11:00 - 12:00',
  '14:00 - 15:00',
  '17:00 - 18:00',
];

function computeEtaMinutes(lat1: number, lng1: number, lat2: number, lng2: number): { km: number; mins: number } {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const km = Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(1));
  const mins = Math.max(4, Math.round((km / 24) * 60) + 3);
  return { km, mins };
}

export const PatientPortal: React.FC<{ onBackToAdmin?: () => void }> = ({ onBackToAdmin }) => {
  const { user, profile, logout, verifyOtp, refreshAccount } = useAuth();
  const cart = useCart();

  const [tab, setTab] = useState<PatientTab>('home');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Catalog & account data
  const [categories, setCategories] = useState<TestCategory[]>([]);
  const [tests, setTests] = useState<LaboratoryTest[]>([]);
  const [packages, setPackages] = useState<TestPackage[]>([]);
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [serviceAreas, setServiceAreas] = useState<ServiceableArea[]>([]);
  const [cashEnabled, setCashEnabled] = useState(true);

  const [bookings, setBookings] = useState<EnrichedBooking[]>([]);
  const [reports, setReports] = useState<MedicalReportItem[]>([]);
  const [addresses, setAddresses] = useState<PatientAddress[]>([]);
  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);

  // Catalog filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | 'all'>('all');
  const [catalogView, setCatalogView] = useState<'tests' | 'packages'>('tests');

  // Checkout state
  const [selectedFamilyId, setSelectedFamilyId] = useState<string>('self');
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [scheduledDate, setScheduledDate] = useState<string>(() => {
    const d = new Date(Date.now() + 86400000);
    return d.toISOString().split('T')[0];
  });
  const [scheduledSlot, setScheduledSlot] = useState<string>(TIME_SLOTS[1]);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [fastingAck, setFastingAck] = useState(false);
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discountInr: number } | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'upi' | 'card' | 'netbanking' | 'cash'>('upi');
  const [submittingBooking, setSubmittingBooking] = useState(false);
  const [confirmedBooking, setConfirmedBooking] = useState<EnrichedBooking | null>(null);

  // Sandbox Razorpay modal state
  const [rzpModal, setRzpModal] = useState<{
    booking: EnrichedBooking;
    orderId: string;
    amountInr: string;
    method: string;
    sandboxMode: boolean;
  } | null>(null);
  const [verifyingPayment, setVerifyingPayment] = useState(false);

  // Selected booking & PDF viewer
  const [activeBookingId, setActiveBookingId] = useState<number | null>(null);
  const [reportFilter, setReportFilter] = useState('');
  const [pdfViewer, setPdfViewer] = useState<{ title: string; url: string } | null>(null);

  // Address Form
  const [showAddrForm, setShowAddrForm] = useState(false);
  const [editingAddrId, setEditingAddrId] = useState<number | null>(null);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    addressLine1: '',
    addressLine2: '',
    landmark: '',
    city: 'Bengaluru',
    state: 'Karnataka',
    pincode: '560038',
    latitude: 12.9718,
    longitude: 77.6418,
    isDefault: true,
  });

  // Family Member Form
  const [fmForm, setFmForm] = useState({
    fullName: '',
    relationship: 'Parent',
    age: '',
    gender: 'female',
    mobileNumber: '',
  });

  // Profile & OTP Form
  const [profileForm, setProfileForm] = useState({
    fullName: user?.fullName || '',
    mobileNumber: user?.mobileNumber || '',
    age: profile?.age ? String(profile.age) : '',
    gender: profile?.gender || 'prefer_not_to_say',
    dateOfBirth: profile?.dateOfBirth || '',
    bloodGroup: profile?.bloodGroup || '',
    emergencyContact: profile?.emergencyContact || '',
  });
  const [otpPreview, setOtpPreview] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');

  useEffect(() => {
    setProfileForm({
      fullName: user?.fullName || '',
      mobileNumber: user?.mobileNumber || '',
      age: profile?.age ? String(profile.age) : '',
      gender: profile?.gender || 'prefer_not_to_say',
      dateOfBirth: profile?.dateOfBirth || '',
      bloodGroup: profile?.bloodGroup || '',
      emergencyContact: profile?.emergencyContact || '',
    });
  }, [user, profile]);

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner(null), 5000);
  };

  const loadAll = useCallback(async () => {
    try {
      const [catData, bookingList, reportList, addrList, fmList] = await Promise.all([
        apiFetch<{
          categories: TestCategory[];
          tests: LaboratoryTest[];
          packages: TestPackage[];
          coupons: Coupon[];
          serviceableAreas: ServiceableArea[];
          settings: Record<string, { enabled?: boolean }>;
        }>('/catalog'),
        apiFetch<EnrichedBooking[]>('/bookings'),
        apiFetch<MedicalReportItem[]>('/reports'),
        apiFetch<PatientAddress[]>('/patient/addresses'),
        apiFetch<FamilyMember[]>('/patient/family-members'),
      ]);
      setCategories(catData.categories);
      setTests(catData.tests);
      setPackages(catData.packages);
      setCoupons(catData.coupons);
      setServiceAreas(catData.serviceableAreas);
      setCashEnabled(catData.settings?.cash_payment_enabled?.enabled !== false);
      setBookings(bookingList);
      setReports(reportList);
      setAddresses(addrList);
      setFamilyMembers(fmList);
      if (addrList.length > 0 && !selectedAddressId) {
        const def = addrList.find((a) => a.isDefault && a.isServiceable) || addrList.find((a) => a.isServiceable) || addrList[0];
        if (def) setSelectedAddressId(String(def.id));
      }
      if (bookingList.length > 0 && activeBookingId == null) {
        setActiveBookingId(bookingList[0].id);
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to load MediHome data.');
    }
  }, [activeBookingId, selectedAddressId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Live updates for bookings & technician GPS location
  useRealtimeSocket({
    userId: user?.id,
    role: user?.role,
    onEvent: (ev) => {
      if (ev.type === 'booking:updated' || ev.type === 'sample:updated') {
        loadAll();
      } else if (ev.type === 'tech:location') {
        const { bookingId, latitude, longitude, recordedAt } = ev.payload as {
          bookingId: number;
          latitude: number;
          longitude: number;
          recordedAt: string;
        };
        setBookings((prev) =>
          prev.map((b) =>
            b.id === bookingId && b.technician
              ? {
                  ...b,
                  technician: {
                    ...b.technician,
                    currentLat: latitude,
                    currentLng: longitude,
                    lastLocationAt: recordedAt,
                  },
                }
              : b
          )
        );
      }
    },
  });

  const filteredTests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tests.filter((t) => {
      const catOk = selectedCategoryId === 'all' || t.categoryId === selectedCategoryId;
      const qOk =
        !q ||
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.testCode.toLowerCase().includes(q) ||
        t.sampleType.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [tests, selectedCategoryId, searchQuery]);

  const filteredPackages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return packages.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    );
  }, [packages, searchQuery]);

  const activeBookings = useMemo(
    () => bookings.filter((b) => !['report_ready', 'cancelled'].includes(b.status)),
    [bookings]
  );

  const selectedBooking = useMemo(
    () => bookings.find((b) => b.id === activeBookingId) || bookings[0] || null,
    [bookings, activeBookingId]
  );

  const addTestToCart = (t: LaboratoryTest) => {
    cart.addItem({
      kind: 'test',
      id: t.id,
      code: t.testCode,
      name: t.name,
      priceInr: Number(t.discountedPriceInr || t.priceInr),
      mrpInr: Number(t.priceInr),
      sampleType: t.sampleType,
      fastingRequired: t.fastingRequired,
      fastingHours: t.fastingHours,
      preparationInstructions: t.preparationInstructions,
      reportDeliveryEstimate: t.reportDeliveryEstimate,
    });
    showToast('ok', `Added ${t.name} to booking cart.`);
  };

  const addPackageToCart = (p: TestPackage) => {
    cart.addItem({
      kind: 'package',
      id: p.id,
      code: p.packageCode,
      name: p.name,
      priceInr: Number(p.priceInr),
      mrpInr: Number(p.mrpInr),
      sampleType: 'Whole Blood & Serum',
      fastingRequired: p.fastingRequired,
      fastingHours: p.fastingHours,
      preparationInstructions: p.preparationInstructions,
      reportDeliveryEstimate: p.reportDeliveryEstimate,
    });
    showToast('ok', `Added ${p.name} package to booking cart.`);
  };

  const handleApplyCoupon = async () => {
    if (!couponInput.trim()) return;
    try {
      const res = await apiFetch<{ coupon: Coupon; discountInr: number }>('/coupons/validate', {
        method: 'POST',
        body: JSON.stringify({ code: couponInput.trim(), subtotal: cart.subtotal }),
      });
      setAppliedCoupon({ code: res.coupon.code, discountInr: res.discountInr });
      showToast('ok', `Coupon ${res.coupon.code} applied (saved ₹${res.discountInr.toFixed(0)}).`);
    } catch (err) {
      setAppliedCoupon(null);
      showToast('err', err instanceof Error ? err.message : 'Invalid coupon code.');
    }
  };

  const handlePlaceBooking = async () => {
    if (cart.items.length === 0) return;
    if (!selectedAddressId) {
      showToast('err', 'Please select or add a serviceable home collection address.');
      return;
    }
    if (cart.requiresFasting && !fastingAck) {
      showToast('err', 'Please acknowledge the fasting & preparation instructions before confirming.');
      return;
    }

    setSubmittingBooking(true);
    try {
      const booking = await apiFetch<EnrichedBooking>('/bookings', {
        method: 'POST',
        body: JSON.stringify({
          items: cart.items.map((i) => ({ kind: i.kind, id: i.id })),
          addressId: Number(selectedAddressId),
          familyMemberId: selectedFamilyId === 'self' ? null : Number(selectedFamilyId),
          scheduledDate,
          scheduledSlot,
          specialInstructions,
          fastingAcknowledged: fastingAck || !cart.requiresFasting,
          couponCode: appliedCoupon?.code || undefined,
          paymentMethod,
        }),
      });

      if (paymentMethod === 'cash') {
        cart.clearCart();
        setAppliedCoupon(null);
        setFastingAck(false);
        setConfirmedBooking(booking);
        setActiveBookingId(booking.id);
        await loadAll();
        showToast('ok', `Booking ${booking.bookingCode} confirmed (Cash on Collection).`);
      } else {
        const order = await apiFetch<{
          orderId: string;
          amountPaise: number;
          sandboxMode: boolean;
        }>('/payments/razorpay/order', {
          method: 'POST',
          body: JSON.stringify({ bookingId: booking.id, method: paymentMethod }),
        });
        setRzpModal({
          booking,
          orderId: order.orderId,
          amountInr: booking.totalInr,
          method: paymentMethod,
          sandboxMode: order.sandboxMode,
        });
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to create booking.');
    } finally {
      setSubmittingBooking(false);
    }
  };

  const handleCompletePayment = async (simulateFailure: boolean) => {
    if (!rzpModal) return;
    setVerifyingPayment(true);
    try {
      await apiFetch('/payments/razorpay/verify', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: rzpModal.booking.id,
          orderId: rzpModal.orderId,
          method: rzpModal.method,
          simulateFailure,
        }),
      });
      const booked = rzpModal.booking;
      setRzpModal(null);
      cart.clearCart();
      setAppliedCoupon(null);
      setFastingAck(false);
      await loadAll();
      setConfirmedBooking({ ...booked, paymentStatus: 'paid' });
      setActiveBookingId(booked.id);
      showToast('ok', `Payment verified! Booking ${booked.bookingCode} is confirmed.`);
    } catch (err) {
      setRzpModal(null);
      await loadAll();
      showToast('err', err instanceof Error ? err.message : 'Payment could not be completed.');
    } finally {
      setVerifyingPayment(false);
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const path = editingAddrId ? `/patient/addresses/${editingAddrId}` : '/patient/addresses';
      const method = editingAddrId ? 'PUT' : 'POST';
      const res = await apiFetch<{ address: PatientAddress }>(path, {
        method,
        body: JSON.stringify(addrForm),
      });
      setShowAddrForm(false);
      setEditingAddrId(null);
      await loadAll();
      setSelectedAddressId(String(res.address.id));
      showToast(
        res.address.isServiceable ? 'ok' : 'err',
        res.address.isServiceable
          ? `Address saved — home sample collection is available in ${res.address.city} (${res.address.pincode}).`
          : `Address saved, but home collection is not yet serviceable in pincode ${res.address.pincode}.`
      );
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to save address.');
    }
  };

  const handleDeleteAddress = async (id: number) => {
    try {
      await apiFetch(`/patient/addresses/${id}`, { method: 'DELETE' });
      await loadAll();
      showToast('ok', 'Address removed.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to delete address.');
    }
  };

  const handleAddFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/patient/family-members', {
        method: 'POST',
        body: JSON.stringify(fmForm),
      });
      setFmForm({ fullName: '', relationship: 'Parent', age: '', gender: 'female', mobileNumber: '' });
      await loadAll();
      showToast('ok', 'Family member added to your account.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to add family member.');
    }
  };

  const handleRemoveFamily = async (id: number) => {
    await apiFetch(`/patient/family-members/${id}`, { method: 'DELETE' });
    await loadAll();
    showToast('ok', 'Family member removed.');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/auth/profile', {
        method: 'PUT',
        body: JSON.stringify(profileForm),
      });
      await refreshAccount();
      showToast('ok', 'Personal profile saved.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to update profile.');
    }
  };

  const handleSendOtp = async () => {
    try {
      const res = await apiFetch<{ sandboxOtpPreview?: string }>('/auth/send-otp', {
        method: 'POST',
        body: JSON.stringify({ mobileNumber: profileForm.mobileNumber }),
      });
      setOtpPreview(res.sandboxOtpPreview || 'Sent via SMS');
      showToast('ok', 'OTP generated for mobile verification.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to send OTP.');
    }
  };

  const handleVerifyMobileOtp = async () => {
    try {
      await verifyOtp(profileForm.mobileNumber, otpCode);
      setOtpPreview(null);
      setOtpCode('');
      showToast('ok', 'Mobile number verified successfully.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Invalid OTP.');
    }
  };

  const handleOpenReport = async (rep: MedicalReportItem, mode: 'view' | 'download' | 'share') => {
    try {
      const res = await apiFetch<{ signedUrl: string }>(`/reports/${rep.id}/signed-url`, {
        method: 'POST',
        body: JSON.stringify({ download: mode === 'download' }),
      });
      if (mode === 'view') {
        setPdfViewer({ title: `${rep.bookingCode} — ${rep.fileName}`, url: res.signedUrl });
      } else if (mode === 'download') {
        const a = document.createElement('a');
        a.href = res.signedUrl;
        a.download = rep.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } else {
        const fullShareUrl = `${window.location.origin}${res.signedUrl}`;
        await navigator.clipboard.writeText(fullShareUrl);
        showToast('ok', 'Temporary 3-minute secure report link copied to clipboard.');
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to open report.');
    }
  };

  const handleCancelBooking = async (bookingId: number) => {
    try {
      await apiFetch(`/operations/bookings/${bookingId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by patient from portal' }),
      });
      await loadAll();
      showToast('ok', 'Booking cancelled.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to cancel booking.');
    }
  };

  const totalAfterDiscount = Math.max(0, cart.subtotal - (appliedCoupon?.discountInr || 0));

  // Build tracking map markers for selected booking
  const trackingMapMarkers: MapMarkerItem[] = useMemo(() => {
    if (!selectedBooking) return [];
    const list: MapMarkerItem[] = [
      {
        id: `home-${selectedBooking.id}`,
        lat: selectedBooking.collectionLat,
        lng: selectedBooking.collectionLng,
        title: selectedBooking.addressSnapshot?.label || 'Collection Address',
        subtitle: selectedBooking.patientDisplayName,
        detail: `${selectedBooking.addressSnapshot?.addressLine1 || ''}, ${selectedBooking.addressSnapshot?.city || ''}`,
        kind: 'patient',
      },
    ];
    if (
      selectedBooking.trackingActive &&
      selectedBooking.technician &&
      selectedBooking.technician.currentLat != null &&
      selectedBooking.technician.currentLng != null
    ) {
      list.push({
        id: `tech-${selectedBooking.technician.id}`,
        lat: selectedBooking.technician.currentLat,
        lng: selectedBooking.technician.currentLng,
        title: selectedBooking.technician.fullName,
        subtitle: `Phlebotomist · ${selectedBooking.technician.employeeCode}`,
        detail: 'Live location shared during active home collection visit',
        kind: 'technician',
      });
    }
    return list;
  }, [selectedBooking]);

  const trackingEta = useMemo(() => {
    if (
      !selectedBooking?.trackingActive ||
      !selectedBooking.technician?.currentLat ||
      !selectedBooking.technician?.currentLng
    ) {
      return null;
    }
    return computeEtaMinutes(
      selectedBooking.technician.currentLat,
      selectedBooking.technician.currentLng,
      selectedBooking.collectionLat,
      selectedBooking.collectionLng
    );
  }, [selectedBooking]);

  const filteredReports = useMemo(() => {
    const q = reportFilter.trim().toLowerCase();
    return reports.filter(
      (r) =>
        !q ||
        r.patientDisplayName.toLowerCase().includes(q) ||
        r.bookingCode.toLowerCase().includes(q) ||
        r.reportDate.includes(q)
    );
  }, [reports, reportFilter]);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {/* Clean 3-Zone Top Bar */}
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setTab('home')}
            className="flex items-center gap-2.5 shrink-0"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-600 text-white">
              <Stethoscope className="h-5 w-5" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              MediHome
            </span>
          </button>

          {/* Zone 2: Primary Navigation */}
          <nav className="hidden items-center gap-1 md:flex">
            {(
              [
                ['home', 'Home'],
                ['catalog', 'Tests & Packages'],
                ['bookings', 'Bookings'],
                ['reports', 'Reports'],
                ['account', 'Account'],
              ] as [PatientTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTab(key);
                  setConfirmedBooking(null);
                }}
                className={`rounded-lg px-3 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  tab === key
                    ? 'bg-sky-50 text-sky-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single Primary CTA + Notifications */}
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
            {user && <NotificationBell userId={user.id} role={user.role} />}
            <button
              type="button"
              onClick={() => {
                setTab('cart');
                setConfirmedBooking(null);
              }}
              className="inline-flex items-center gap-2 rounded-lg bg-sky-600 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-sky-700 whitespace-nowrap shrink-0"
            >
              <ShoppingCart className="h-4 w-4" />
              <span>Cart ({cart.items.length})</span>
            </button>
          </div>
        </div>

        {/* Mobile Nav Row */}
        <div className="flex items-center gap-1 overflow-x-auto border-t border-slate-100 px-3 py-1.5 md:hidden">
          {(
            [
              ['home', 'Home'],
              ['catalog', 'Tests'],
              ['bookings', 'Bookings'],
              ['reports', 'Reports'],
              ['account', 'Account'],
            ] as [PatientTab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                tab === key ? 'bg-sky-50 text-sky-700' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Inline Notification Banner */}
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

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {/* ======================== HOME TAB ======================== */}
        {tab === 'home' && (
          <div className="space-y-8">
            {/* Hero Section */}
            <section className="grid grid-cols-1 gap-6 rounded-2xl border border-slate-200 bg-white p-6 lg:grid-cols-12 lg:p-8">
              <div className="flex flex-col justify-center space-y-4 lg:col-span-7">
                <p className="text-xs font-semibold uppercase tracking-wider text-sky-700">
                  Welcome back, {user?.fullName}
                </p>
                <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                  Book certified home blood & diagnostic tests in minutes.
                </h1>
                <p className="text-sm leading-relaxed text-slate-600">
                  Choose from NABL-accredited diagnostic assays, track your phlebotomist live during the visit, and download verified PDF reports anytime.
                </p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setTab('catalog');
                  }}
                  className="flex flex-col gap-2 sm:flex-row"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search CBC, HbA1c, Thyroid, Vitamin D, Full Body Checkup..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3 text-sm focus:border-sky-600 focus:bg-white focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 whitespace-nowrap shrink-0"
                  >
                    <span>Search Tests</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </form>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                  <span>{activeBookings.length} active appointment{activeBookings.length === 1 ? '' : 's'}</span>
                  <span>·</span>
                  <span>{reports.length} verified PDF report{reports.length === 1 ? '' : 's'}</span>
                  <span>·</span>
                  <span>{serviceAreas.length} active service zones</span>
                </div>
              </div>
              <div className="lg:col-span-5">
                <img
                  src="/src/assets/images/hero_home_collection_1796033056796.jpg"
                  alt="MediHome home blood sample collection"
                  referrerPolicy="no-referrer"
                  className="aspect-video lg:aspect-[4/3] w-full rounded-xl object-cover bg-slate-100"
                />
              </div>
            </section>

            {/* Active Appointment Quick Card */}
            {activeBookings.length > 0 && (
              <section className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="font-mono text-sm font-bold text-slate-900">
                        {activeBookings[0].bookingCode}
                      </span>
                      <span className="text-slate-300">·</span>
                      <StatusText status={activeBookings[0].status} />
                      <span className="text-slate-300">·</span>
                      <span className="text-xs text-slate-500">
                        {activeBookings[0].scheduledDate} ({activeBookings[0].scheduledSlot})
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-700">
                      Patient: <span className="font-medium">{activeBookings[0].patientDisplayName}</span> —{' '}
                      {activeBookings[0].tests.map((t) => t.itemName).join(', ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBookingId(activeBookings[0].id);
                      setTab('bookings');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 whitespace-nowrap shrink-0"
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    <span>
                      {activeBookings[0].trackingActive ? 'Track Technician Live' : 'View Booking Progress'}
                    </span>
                  </button>
                </div>
              </section>
            )}

            {/* Popular Tests Grid */}
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">Popular Diagnostic Tests</h2>
                  <p className="text-xs text-slate-500">Frequently booked individual blood and clinical tests</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCatalogView('tests');
                    setTab('catalog');
                  }}
                  className="text-xs font-semibold text-sky-700 hover:text-sky-800 whitespace-nowrap"
                >
                  View all {tests.length} tests →
                </button>
              </div>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {tests
                  .filter((t) => t.isPopular)
                  .slice(0, 6)
                  .map((t) => {
                    const inCart = cart.hasItem('test', t.id);
                    const price = Number(t.discountedPriceInr || t.priceInr);
                    return (
                      <div
                        key={t.id}
                        className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="font-display text-sm font-semibold text-slate-900">{t.name}</h3>
                            <span className="font-mono text-xs text-slate-400 shrink-0">{t.testCode}</span>
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-slate-600 line-clamp-2">
                            {t.description}
                          </p>
                          <p className="mt-3 text-xs text-slate-500">
                            {t.fastingRequired ? `${t.fastingHours}h fasting required` : 'No fasting required'} · {t.reportDeliveryEstimate} · {t.sampleType}
                          </p>
                        </div>
                        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3.5">
                          <div>
                            <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                              ₹{price.toFixed(0)}
                            </span>
                            {t.discountedPriceInr && Number(t.priceInr) > price && (
                              <span className="ml-2 font-mono text-xs text-slate-400 line-through tabular-nums">
                                ₹{Number(t.priceInr).toFixed(0)}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              inCart ? cart.removeItem('test', t.id) : addTestToCart(t)
                            }
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                              inCart
                                ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'bg-sky-600 text-white hover:bg-sky-700'
                            }`}
                          >
                            {inCart ? 'Added ✓' : 'Add Test'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </section>

            {/* Health Packages & Offers */}
            <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-8">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900">Preventive Health Packages</h2>
                    <p className="text-xs text-slate-500">Comprehensive panels with bundled savings</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCatalogView('packages');
                      setTab('catalog');
                    }}
                    className="text-xs font-semibold text-sky-700 hover:text-sky-800 whitespace-nowrap"
                  >
                    Browse packages →
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {packages.slice(0, 4).map((pkg) => {
                    const inCart = cart.hasItem('package', pkg.id);
                    return (
                      <div
                        key={pkg.id}
                        className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-[11px] font-medium text-sky-700">
                              {pkg.packageCode}
                            </span>
                            <span className="text-[11px] text-slate-500">{pkg.reportDeliveryEstimate}</span>
                          </div>
                          <h3 className="mt-1 font-display text-sm font-bold text-slate-900">{pkg.name}</h3>
                          <p className="mt-1 text-xs leading-relaxed text-slate-600">{pkg.description}</p>
                          <p className="mt-2.5 text-xs text-slate-500">
                            {pkg.includedTestIds.length} tests included ·{' '}
                            {pkg.fastingRequired ? `${pkg.fastingHours}h fasting` : 'No fasting'}
                          </p>
                        </div>
                        <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                          <div>
                            <span className="font-mono text-base font-bold text-slate-900 tabular-nums">
                              ₹{Number(pkg.priceInr).toFixed(0)}
                            </span>
                            <span className="ml-2 font-mono text-xs text-slate-400 line-through tabular-nums">
                              ₹{Number(pkg.mrpInr).toFixed(0)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              inCart ? cart.removeItem('package', pkg.id) : addPackageToCart(pkg)
                            }
                            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                              inCart
                                ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'bg-sky-600 text-white hover:bg-sky-700'
                            }`}
                          >
                            {inCart ? 'Added ✓' : 'Add Package'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Offers & Support Sidebar */}
              <div className="space-y-4 lg:col-span-4">
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <img
                    src="/src/assets/images/health_package_wellness_1796033060571.jpg"
                    alt="Preventive wellness diagnostic checkup package"
                    referrerPolicy="no-referrer"
                    className="aspect-[16/9] w-full object-cover bg-slate-100"
                  />
                  <div className="p-4">
                    <h3 className="font-display text-sm font-bold text-slate-900">Active Offers & Coupons</h3>
                    <div className="mt-3 space-y-2.5">
                      {coupons.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between rounded-lg border border-dashed border-sky-300 bg-sky-50/50 px-3 py-2"
                        >
                          <div>
                            <p className="font-mono text-xs font-bold text-sky-800">{c.code}</p>
                            <p className="text-[11px] text-slate-600">{c.description}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setCouponInput(c.code);
                              showToast('ok', `Coupon ${c.code} copied to your checkout.`);
                            }}
                            className="text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
                          >
                            Use
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Recent Reports & Customer Support */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <Headphones className="mt-0.5 h-5 w-5 text-sky-600 shrink-0" />
                    <div>
                      <h3 className="font-display text-sm font-bold text-slate-900">Patient Care & Support</h3>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        Questions about fasting guidelines, slot rescheduling, or home collection coverage?
                      </p>
                      <p className="mt-2 font-mono text-xs font-semibold text-slate-900">
                        +91-80-4123-8800 · 06:00 – 22:00 IST
                      </p>
                      <p className="text-xs text-slate-500">care@medihome.demo</p>
                    </div>
                  </div>
                  {reports.length > 0 && (
                    <div className="border-t border-slate-100 pt-3">
                      <button
                        type="button"
                        onClick={() => setTab('reports')}
                        className="flex w-full items-center justify-between text-xs font-semibold text-sky-700 hover:text-sky-800"
                      >
                        <span>Latest verified report: {reports[0].bookingCode}</span>
                        <span>Open →</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* ======================== TESTS & PACKAGES CATALOG ======================== */}
        {tab === 'catalog' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">Diagnostic Test Catalog</h1>
                <p className="text-sm text-slate-500">
                  Select individual laboratory tests or comprehensive health checkup packages.
                </p>
              </div>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 self-start">
                <button
                  type="button"
                  onClick={() => setCatalogView('tests')}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                    catalogView === 'tests' ? 'bg-sky-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Individual Tests ({tests.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogView('packages')}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap ${
                    catalogView === 'packages' ? 'bg-sky-600 text-white' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Health Packages ({packages.length})
                </button>
              </div>
            </div>

            {/* Search & Category Filter */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by test name, biomarker, sample type, or code..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3 text-sm focus:border-sky-600 focus:bg-white focus:outline-none"
                />
              </div>

              {catalogView === 'tests' && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId('all')}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      selectedCategoryId === 'all'
                        ? 'border-sky-600 bg-sky-50 text-sky-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    All Categories
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        selectedCategoryId === cat.id
                          ? 'border-sky-600 bg-sky-50 text-sky-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {catalogView === 'tests' ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {filteredTests.map((t) => {
                  const inCart = cart.hasItem('test', t.id);
                  const price = Number(t.discountedPriceInr || t.priceInr);
                  return (
                    <div
                      key={t.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="font-display text-base font-semibold text-slate-900">{t.name}</h3>
                            <p className="mt-0.5 font-mono text-xs text-slate-400">
                              {t.testCode} · Sample: {t.sampleType}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                              ₹{price.toFixed(0)}
                            </p>
                            {t.discountedPriceInr && Number(t.priceInr) > price && (
                              <p className="font-mono text-xs text-slate-400 line-through tabular-nums">
                                ₹{Number(t.priceInr).toFixed(0)}
                              </p>
                            )}
                          </div>
                        </div>
                        <p className="mt-2.5 text-xs leading-relaxed text-slate-600">{t.description}</p>
                        <div className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-600">
                          <p>
                            <span className="font-semibold text-slate-800">Preparation:</span>{' '}
                            {t.preparationInstructions}
                          </p>
                          <p className="text-slate-500">
                            {t.fastingRequired
                              ? `Fasting: ${t.fastingHours} hours required`
                              : 'Fasting: Not required'}{' '}
                            · Report: {t.reportDeliveryEstimate} · Home Collection Available
                          </p>
                        </div>
                      </div>
                      <div className="mt-4 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            inCart ? cart.removeItem('test', t.id) : addTestToCart(t)
                          }
                          className={`rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                            inCart
                              ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'bg-sky-600 text-white hover:bg-sky-700'
                          }`}
                        >
                          {inCart ? 'In Cart ✓' : 'Add to Cart'}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {filteredTests.length === 0 && (
                  <p className="col-span-full rounded-xl border border-slate-200 bg-white py-12 text-center text-sm text-slate-500">
                    No tests match your current search or category filter.
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {filteredPackages.map((pkg) => {
                  const inCart = cart.hasItem('package', pkg.id);
                  return (
                    <div
                      key={pkg.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h3 className="font-display text-base font-bold text-slate-900">{pkg.name}</h3>
                            <p className="mt-0.5 font-mono text-xs text-sky-700">
                              {pkg.packageCode} · {pkg.includedTestIds.length} tests bundled
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                              ₹{Number(pkg.priceInr).toFixed(0)}
                            </p>
                            <p className="font-mono text-xs text-slate-400 line-through tabular-nums">
                              MRP ₹{Number(pkg.mrpInr).toFixed(0)}
                            </p>
                          </div>
                        </div>
                        <p className="mt-2.5 text-xs leading-relaxed text-slate-600">{pkg.description}</p>
                        <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-600">
                          <span className="font-semibold text-slate-800">Preparation:</span>{' '}
                          {pkg.preparationInstructions} · Report: {pkg.reportDeliveryEstimate}
                        </p>
                      </div>
                      <div className="mt-4 flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            inCart ? cart.removeItem('package', pkg.id) : addPackageToCart(pkg)
                          }
                          className={`rounded-lg px-4 py-2 text-xs font-semibold whitespace-nowrap ${
                            inCart
                              ? 'border border-emerald-200 bg-emerald-50 text-emerald-700'
                              : 'bg-sky-600 text-white hover:bg-sky-700'
                          }`}
                        >
                          {inCart ? 'In Cart ✓' : 'Add Package to Cart'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ======================== CART & CHECKOUT ======================== */}
        {tab === 'cart' && (
          <div className="space-y-6">
            {confirmedBooking ? (
              <div className="mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-6">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="mt-0.5 h-7 w-7 text-emerald-600 shrink-0" />
                  <div>
                    <h1 className="font-display text-2xl font-bold text-slate-900">Booking Confirmed</h1>
                    <p className="mt-1 text-sm text-slate-600">
                      Unique Booking ID:{' '}
                      <span className="font-mono font-bold text-slate-900">{confirmedBooking.bookingCode}</span>
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 border-y border-slate-200 py-5 text-sm sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-slate-500">Patient</p>
                    <p className="font-medium text-slate-900">
                      {confirmedBooking.patientDisplayName} ({confirmedBooking.patientAge}y · {confirmedBooking.patientGender})
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Collection Schedule</p>
                    <p className="font-mono font-medium text-slate-900">
                      {confirmedBooking.scheduledDate} · {confirmedBooking.scheduledSlot}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Collection Address</p>
                    <p className="text-slate-800">
                      {confirmedBooking.addressSnapshot?.addressLine1}, {confirmedBooking.addressSnapshot?.city}{' '}
                      {confirmedBooking.addressSnapshot?.pincode}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Payment & Assignment</p>
                    <div className="mt-1 flex items-center gap-3">
                      <StatusText status={confirmedBooking.paymentStatus} />
                      <span className="text-slate-300">·</span>
                      <StatusText status={confirmedBooking.status} />
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Selected Tests & Invoice Summary
                  </h3>
                  <div className="mt-2 divide-y divide-slate-100 text-sm">
                    {confirmedBooking.tests.map((t) => (
                      <div key={t.id} className="flex justify-between py-2">
                        <span>{t.itemName}</span>
                        <span className="font-mono tabular-nums">₹{Number(t.priceInr).toFixed(2)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between pt-3 font-bold text-slate-900">
                      <span>Total Payable ({confirmedBooking.paymentMethod?.toUpperCase()})</span>
                      <span className="font-mono tabular-nums">₹{Number(confirmedBooking.totalInr).toFixed(2)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveBookingId(confirmedBooking.id);
                      setConfirmedBooking(null);
                      setTab('bookings');
                    }}
                    className="rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700"
                  >
                    Track Booking Status
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmedBooking(null);
                      setTab('catalog');
                    }}
                    className="rounded-lg border border-slate-200 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Book Another Test
                  </button>
                </div>
              </div>
            ) : cart.items.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center">
                <ShoppingCart className="mx-auto h-10 w-10 text-slate-300" />
                <h2 className="mt-3 font-display text-lg font-bold text-slate-900">Your booking cart is empty</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Browse our laboratory test catalog or preventive health packages to schedule home sample collection.
                </p>
                <button
                  type="button"
                  onClick={() => setTab('catalog')}
                  className="mt-5 rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700"
                >
                  Browse Tests & Packages
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="space-y-6 lg:col-span-8">
                  {/* Selected Items */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Selected Tests & Packages ({cart.items.length})
                    </h2>
                    <div className="mt-3 divide-y divide-slate-100">
                      {cart.items.map((item) => (
                        <div key={`${item.kind}-${item.id}`} className="flex items-start justify-between gap-4 py-3.5">
                          <div>
                            <p className="text-sm font-semibold text-slate-900">{item.name}</p>
                            <p className="mt-0.5 text-xs text-slate-500">
                              {item.sampleType} · {item.fastingRequired ? `${item.fastingHours}h fasting` : 'No fasting'} · {item.reportDeliveryEstimate}
                            </p>
                            <p className="mt-1 text-xs text-slate-600">{item.preparationInstructions}</p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              ₹{item.priceInr.toFixed(0)}
                            </span>
                            <button
                              type="button"
                              onClick={() => cart.removeItem(item.kind, item.id)}
                              className="text-slate-400 hover:text-red-600"
                              aria-label="Remove item"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Patient & Address & Schedule */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
                    <h2 className="font-display text-base font-bold text-slate-900">
                      Collection Details
                    </h2>

                    {/* Patient Selector */}
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                        Select Patient or Family Member
                      </label>
                      <select
                        value={selectedFamilyId}
                        onChange={(e) => setSelectedFamilyId(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm focus:border-sky-600 focus:outline-none"
                      >
                        <option value="self">
                          {user?.fullName} (Self{profile?.age ? `, ${profile.age}y` : ''})
                        </option>
                        {familyMembers.map((fm) => (
                          <option key={fm.id} value={String(fm.id)}>
                            {fm.fullName} ({fm.relationship}, {fm.age}y, {fm.gender})
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Home Collection Address */}
                    <div>
                      <div className="mb-1.5 flex items-center justify-between">
                        <label className="text-xs font-semibold text-slate-700">
                          Home Collection Address
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setTab('account');
                            setShowAddrForm(true);
                          }}
                          className="text-xs font-semibold text-sky-700 hover:underline"
                        >
                          + Add / Pin New Address
                        </button>
                      </div>
                      {addresses.length === 0 ? (
                        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                          No saved home addresses yet. Add a serviceable address on the map to continue.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          {addresses.map((addr) => (
                            <label
                              key={addr.id}
                              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 transition-colors ${
                                selectedAddressId === String(addr.id)
                                  ? 'border-sky-600 bg-sky-50/40'
                                  : 'border-slate-200 hover:bg-slate-50'
                              }`}
                            >
                              <input
                                type="radio"
                                name="addressId"
                                value={String(addr.id)}
                                checked={selectedAddressId === String(addr.id)}
                                onChange={(e) => setSelectedAddressId(e.target.value)}
                                className="mt-1 text-sky-600"
                              />
                              <div className="text-xs">
                                <p className="font-semibold text-slate-900">
                                  {addr.label}{' '}
                                  <span
                                    className={
                                      addr.isServiceable ? 'text-emerald-700 font-medium' : 'text-red-600 font-medium'
                                    }
                                  >
                                    · {addr.isServiceable ? 'Serviceable' : 'Outside service area'}
                                  </span>
                                </p>
                                <p className="mt-0.5 text-slate-600">
                                  {addr.addressLine1}, {addr.city} – {addr.pincode}
                                </p>
                              </div>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Date & Time Slot */}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                          Preferred Collection Date
                        </label>
                        <input
                          type="date"
                          value={scheduledDate}
                          min={new Date().toISOString().split('T')[0]}
                          onChange={(e) => setScheduledDate(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 font-mono text-sm focus:border-sky-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                          Preferred Time Slot
                        </label>
                        <select
                          value={scheduledSlot}
                          onChange={(e) => setScheduledSlot(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm focus:border-sky-600 focus:outline-none"
                        >
                          {TIME_SLOTS.map((slot) => (
                            <option key={slot} value={slot}>
                              {slot}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                        Special Instructions (Gate code, senior citizen care, pediatric needle, etc.)
                      </label>
                      <textarea
                        rows={2}
                        value={specialInstructions}
                        onChange={(e) => setSpecialInstructions(e.target.value)}
                        placeholder="Optional instructions for the phlebotomist..."
                        className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm focus:border-sky-600 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Right Checkout Summary Column */}
                <div className="space-y-4 lg:col-span-4">
                  {/* Mandatory Fasting & Prep Box */}
                  {cart.requiresFasting && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2.5">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 text-amber-700 shrink-0" />
                        <div>
                          <h3 className="text-xs font-bold text-amber-900">
                            Fasting & Preparation Instructions ({cart.maxFastingHours} Hours)
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-amber-800">
                            One or more selected tests require {cart.maxFastingHours}-hour overnight fasting. Only plain water is permitted prior to sample collection.
                          </p>
                        </div>
                      </div>
                      <label className="flex items-start gap-2 text-xs font-medium text-amber-950">
                        <input
                          type="checkbox"
                          checked={fastingAck}
                          onChange={(e) => setFastingAck(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-amber-400 text-sky-600"
                        />
                        <span>I have read and understood the fasting and preparation requirements.</span>
                      </label>
                    </div>
                  )}

                  {/* Pricing, Coupon & Payment */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                    <h2 className="font-display text-base font-bold text-slate-900">Payment Summary</h2>

                    {/* Coupon Input */}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={couponInput}
                        onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                        placeholder="Coupon code (e.g. WELCOME15)"
                        className="flex-1 rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs uppercase focus:border-sky-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleApplyCoupon}
                        className="rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Apply
                      </button>
                    </div>

                    <div className="space-y-2 border-y border-slate-100 py-3 text-sm">
                      <div className="flex justify-between text-slate-600">
                        <span>Subtotal</span>
                        <span className="font-mono tabular-nums">₹{cart.subtotal.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span>Home Sample Collection</span>
                        <span className="font-mono text-emerald-700">FREE</span>
                      </div>
                      {appliedCoupon && (
                        <div className="flex justify-between text-emerald-700">
                          <span>Coupon ({appliedCoupon.code})</span>
                          <span className="font-mono tabular-nums">-₹{appliedCoupon.discountInr.toFixed(2)}</span>
                        </div>
                      )}
                      <div className="flex justify-between pt-2 text-base font-bold text-slate-900">
                        <span>Total</span>
                        <span className="font-mono tabular-nums">₹{totalAfterDiscount.toFixed(2)}</span>
                      </div>
                    </div>

                    {/* Payment Options */}
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-slate-700">Payment Option</p>
                      {(
                        [
                          ['upi', 'UPI (GPay, PhonePe, BHIM)'],
                          ['card', 'Credit / Debit Card'],
                          ['netbanking', 'Net Banking'],
                          ...(cashEnabled ? [['cash', 'Cash on Sample Collection']] : []),
                        ] as ['upi' | 'card' | 'netbanking' | 'cash', string][]
                      ).map(([val, label]) => (
                        <label
                          key={val}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                            paymentMethod === val
                              ? 'border-sky-600 bg-sky-50/50 text-sky-900'
                              : 'border-slate-200 text-slate-700'
                          }`}
                        >
                          <input
                            type="radio"
                            name="paymentMethod"
                            checked={paymentMethod === val}
                            onChange={() => setPaymentMethod(val)}
                            className="text-sky-600"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={submittingBooking}
                      onClick={handlePlaceBooking}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-sky-700 disabled:opacity-50"
                    >
                      <CreditCard className="h-4 w-4" />
                      <span>
                        {submittingBooking
                          ? 'Processing...'
                          : paymentMethod === 'cash'
                            ? `Confirm Booking (₹${totalAfterDiscount.toFixed(0)})`
                            : `Proceed to Pay ₹${totalAfterDiscount.toFixed(0)}`}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ======================== BOOKINGS & LIVE TRACKING ======================== */}
        {tab === 'bookings' && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Booking List */}
            <div className="space-y-3 lg:col-span-4">
              <h1 className="font-display text-xl font-bold text-slate-900">Your Appointments</h1>
              {bookings.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
                  No bookings yet.
                </div>
              ) : (
                bookings.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setActiveBookingId(b.id)}
                    className={`block w-full rounded-xl border p-4 text-left transition-colors ${
                      selectedBooking?.id === b.id
                        ? 'border-sky-600 bg-white ring-1 ring-sky-600/20'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-slate-900">{b.bookingCode}</span>
                      <StatusText status={b.status} />
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-slate-900">{b.patientDisplayName}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">
                      {b.tests.map((t) => t.itemName).join(', ')}
                    </p>
                    <div className="mt-2.5 flex items-center justify-between text-xs text-slate-500">
                      <span className="font-mono">{b.scheduledDate} · {b.scheduledSlot}</span>
                      <span className="font-mono font-semibold text-slate-800 tabular-nums">
                        ₹{Number(b.totalInr).toFixed(0)}
                      </span>
                    </div>
                  </button>
                ))
              )}
            </div>

            {/* Selected Booking Details, 8-Step Tracker & Live Map */}
            <div className="space-y-5 lg:col-span-8">
              {selectedBooking ? (
                <>
                  {/* Header & 8-Step Visual Progress Tracker */}
                  <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-mono text-lg font-bold text-slate-900">
                            {selectedBooking.bookingCode}
                          </h2>
                          <span className="text-slate-300">·</span>
                          <StatusText status={selectedBooking.status} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">
                          Patient: <span className="font-medium text-slate-800">{selectedBooking.patientDisplayName}</span> ({selectedBooking.patientAge}y, {selectedBooking.patientGender}) · Scheduled {selectedBooking.scheduledDate} ({selectedBooking.scheduledSlot})
                        </p>
                      </div>
                      {['booking_confirmed', 'technician_assigned'].includes(selectedBooking.status) && (
                        <button
                          type="button"
                          onClick={() => handleCancelBooking(selectedBooking.id)}
                          className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 whitespace-nowrap"
                        >
                          Cancel Booking
                        </button>
                      )}
                    </div>

                    {selectedBooking.status === 'cancelled' ? (
                      <div className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-xs text-red-800">
                        This booking was cancelled. {selectedBooking.cancellationReason || ''}
                      </div>
                    ) : selectedBooking.status === 'recollection_required' ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        Our laboratory team requested a complimentary sample recollection. Operations is assigning a phlebotomist for a priority revisit.
                      </div>
                    ) : (
                      <div>
                        <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                          Diagnostic Collection & Laboratory Progress
                        </p>
                        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                          {BOOKING_PROGRESS_STEPS.map((step, idx) => {
                            const currentIdx = BOOKING_PROGRESS_STEPS.findIndex(
                              (s) => s.status === selectedBooking.status
                            );
                            const completed = idx <= currentIdx;
                            const isCurrent = idx === currentIdx;
                            return (
                              <div
                                key={step.status}
                                className={`rounded-lg border p-2.5 ${
                                  isCurrent
                                    ? 'border-sky-600 bg-sky-50/70'
                                    : completed
                                      ? 'border-emerald-200 bg-emerald-50/40'
                                      : 'border-slate-200 bg-slate-50/50'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <span className="font-mono text-[10px] font-bold text-slate-500">
                                    0{idx + 1}
                                  </span>
                                  {completed && (
                                    <CheckCircle2
                                      className={`h-3.5 w-3.5 ${
                                        isCurrent ? 'text-sky-600' : 'text-emerald-600'
                                      }`}
                                    />
                                  )}
                                </div>
                                <p
                                  className={`mt-1 text-xs font-semibold leading-snug ${
                                    completed ? 'text-slate-900' : 'text-slate-400'
                                  }`}
                                >
                                  {step.label}
                                </p>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Live Technician Tracking Card (strictly gated to active visits) */}
                  {selectedBooking.technician && (
                    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3.5">
                          <img
                            src="/src/assets/images/technician_portrait_1796033060568.jpg"
                            alt={selectedBooking.technician.fullName}
                            referrerPolicy="no-referrer"
                            className="h-12 w-12 rounded-xl object-cover border border-slate-200"
                          />
                          <div>
                            <p className="text-sm font-bold text-slate-900">
                              {selectedBooking.technician.fullName}
                            </p>
                            <p className="text-xs text-slate-500">
                              Certified Phlebotomist · {selectedBooking.technician.employeeCode} · Verified
                            </p>
                            {trackingEta && (
                              <p className="mt-0.5 font-mono text-xs font-semibold text-sky-700 tabular-nums">
                                Est. arrival ~{trackingEta.mins} min ({trackingEta.km} km away)
                              </p>
                            )}
                          </div>
                        </div>
                        <a
                          href={`tel:${selectedBooking.technician.mobileNumber}`}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Phone className="h-3.5 w-3.5 text-sky-600" />
                          <span>Call {selectedBooking.technician.mobileNumber}</span>
                        </a>
                      </div>

                      {selectedBooking.trackingActive ? (
                        <div className="space-y-2">
                          <MediHomeMap
                            center={{
                              lat:
                                selectedBooking.technician.currentLat ??
                                selectedBooking.collectionLat,
                              lng:
                                selectedBooking.technician.currentLng ??
                                selectedBooking.collectionLng,
                            }}
                            markers={trackingMapMarkers}
                            routeLine={
                              selectedBooking.technician.currentLat != null &&
                              selectedBooking.technician.currentLng != null
                                ? {
                                    from: {
                                      lat: selectedBooking.technician.currentLat,
                                      lng: selectedBooking.technician.currentLng,
                                    },
                                    to: {
                                      lat: selectedBooking.collectionLat,
                                      lng: selectedBooking.collectionLng,
                                    },
                                  }
                                : null
                            }
                            heightClass="h-72"
                          />
                          <p className="text-[11px] text-slate-500">
                            Live GPS location is shared exclusively during your active home collection visit with technician consent and automatically stops once collection completes.
                          </p>
                        </div>
                      ) : (
                        <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                          Live technician map tracking is inactive because this visit is not currently en route.
                        </p>
                      )}
                    </div>
                  )}

                  {/* Tests, Sample Info, Report & Invoice */}
                  <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Booked Tests & Sample Details
                      </h3>
                      <div className="divide-y divide-slate-100 text-xs">
                        {selectedBooking.tests.map((t) => (
                          <div key={t.id} className="flex justify-between py-2">
                            <div>
                              <p className="font-medium text-slate-900">{t.itemName}</p>
                              <p className="text-slate-500">{t.sampleType}</p>
                            </div>
                            <span className="font-mono font-semibold text-slate-800 tabular-nums">
                              ₹{Number(t.priceInr).toFixed(0)}
                            </span>
                          </div>
                        ))}
                      </div>
                      {selectedBooking.samples.length > 0 && (
                        <div className="border-t border-slate-100 pt-3 text-xs">
                          <p className="font-semibold text-slate-700">Sample Barcode</p>
                          {selectedBooking.samples.map((s) => (
                            <p key={s.id} className="mt-1 font-mono text-slate-600">
                              {s.sampleCode} · {s.status.replace(/_/g, ' ')}
                            </p>
                          ))}
                        </div>
                      )}
                      {selectedBooking.reports.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setTab('reports')}
                          className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>View Verified PDF Report</span>
                        </button>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="font-display text-sm font-bold text-slate-900">Invoice & Receipt</h3>
                        <Receipt className="h-4 w-4 text-slate-400" />
                      </div>
                      <div className="space-y-1.5 text-xs text-slate-600">
                        <p>
                          Invoice:{' '}
                          <span className="font-mono font-semibold text-slate-900">
                            {selectedBooking.invoice?.invoiceNumber || `INV-${selectedBooking.bookingCode}`}
                          </span>
                        </p>
                        <p>
                          Payment Method:{' '}
                          <span className="uppercase font-medium text-slate-800">
                            {selectedBooking.paymentMethod || 'UPI'}
                          </span>
                        </p>
                        <div className="flex items-center gap-2">
                          <span>Status:</span>
                          <StatusText status={selectedBooking.paymentStatus} />
                        </div>
                      </div>
                      <div className="space-y-1 border-t border-slate-100 pt-3 text-xs">
                        <div className="flex justify-between">
                          <span className="text-slate-500">Subtotal</span>
                          <span className="font-mono tabular-nums">₹{Number(selectedBooking.subtotalInr).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Discount</span>
                          <span className="font-mono text-emerald-700 tabular-nums">
                            -₹{Number(selectedBooking.discountInr).toFixed(2)}
                          </span>
                        </div>
                        <div className="flex justify-between pt-1.5 text-sm font-bold text-slate-900">
                          <span>Total</span>
                          <span className="font-mono tabular-nums">₹{Number(selectedBooking.totalInr).toFixed(2)}</span>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Lab: {selectedBooking.laboratory?.name || 'MediHome Reference Laboratory'}
                      </p>
                    </div>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-12 text-center text-sm text-slate-500">
                  Select a booking to view progress and live tracking.
                </div>
              )}
            </div>
          </div>
        )}

        {/* ======================== MEDICAL REPORTS ======================== */}
        {tab === 'reports' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">Verified Medical Reports</h1>
                <p className="text-sm text-slate-500">
                  Access pathologist-verified PDF diagnostic reports privately via time-limited secure links.
                </p>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={reportFilter}
                  onChange={(e) => setReportFilter(e.target.value)}
                  placeholder="Filter by patient, booking ID, or date..."
                  className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs focus:border-sky-600 focus:outline-none"
                />
              </div>
            </div>

            {filteredReports.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white py-14 text-center">
                <FileText className="mx-auto h-9 w-9 text-slate-300" />
                <p className="mt-3 text-sm font-medium text-slate-700">No verified reports available yet.</p>
                <p className="mt-1 text-xs text-slate-500">
                  Reports appear here automatically as soon as our laboratory pathologist verifies and publishes them.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {filteredReports.map((rep) => (
                  <div
                    key={rep.id}
                    className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-sky-700">{rep.bookingCode}</span>
                        <StatusText status={rep.verificationStatus} />
                      </div>
                      <h3 className="mt-1.5 font-display text-base font-bold text-slate-900">
                        {rep.patientDisplayName}
                      </h3>
                      <p className="mt-1 text-xs text-slate-600">{rep.fileName}</p>
                      <p className="mt-2 text-xs text-slate-500">
                        Report Date: <span className="font-mono">{rep.reportDate}</span> · v{rep.version} ·{' '}
                        {rep.laboratoryName}
                      </p>
                      {rep.reviewerName && (
                        <p className="mt-1 text-xs text-slate-500">
                          Authorized Signatory: <span className="font-medium text-slate-700">{rep.reviewerName}</span>
                        </p>
                      )}
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-3.5">
                      <button
                        type="button"
                        onClick={() => handleOpenReport(rep, 'view')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700 whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>View PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReport(rep, 'download')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenReport(rep, 'share')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share Link</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ======================== ACCOUNT, FAMILY & ADDRESSES ======================== */}
        {tab === 'account' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">Account, Family & Addresses</h1>
                <p className="text-sm text-slate-500">
                  Manage personal details, family members, and pinned home collection addresses.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <PWAInstallButton />
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              {/* Profile + Mobile OTP */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-slate-900">Personal Profile</h2>
                  <span
                    className={`text-xs font-semibold ${
                      user?.mobileVerified ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {user?.mobileVerified ? 'Mobile Verified ✓' : 'Mobile Unverified'}
                  </span>
                </div>

                <form onSubmit={handleSaveProfile} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-700">Full Name</label>
                    <input
                      type="text"
                      value={profileForm.fullName}
                      onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Mobile Number</label>
                    <input
                      type="tel"
                      value={profileForm.mobileNumber}
                      onChange={(e) => setProfileForm({ ...profileForm, mobileNumber: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Age</label>
                    <input
                      type="number"
                      value={profileForm.age}
                      onChange={(e) => setProfileForm({ ...profileForm, age: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Gender</label>
                    <select
                      value={profileForm.gender}
                      onChange={(e) => setProfileForm({ ...profileForm, gender: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
                    >
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                      <option value="other">Other</option>
                      <option value="prefer_not_to_say">Prefer not to say</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Blood Group</label>
                    <input
                      type="text"
                      value={profileForm.bloodGroup}
                      onChange={(e) => setProfileForm({ ...profileForm, bloodGroup: e.target.value })}
                      placeholder="e.g. O+"
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-slate-700">Emergency Contact</label>
                    <input
                      type="text"
                      value={profileForm.emergencyContact}
                      onChange={(e) => setProfileForm({ ...profileForm, emergencyContact: e.target.value })}
                      placeholder="+91-..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2 flex flex-wrap gap-2 pt-1">
                    <button
                      type="submit"
                      className="rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                    >
                      Save Profile
                    </button>
                    {!user?.mobileVerified && (
                      <button
                        type="button"
                        onClick={handleSendOtp}
                        className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                      >
                        Send Verification OTP
                      </button>
                    )}
                  </div>
                </form>

                {otpPreview && (
                  <div className="rounded-lg border border-sky-200 bg-sky-50 p-3.5 space-y-2 text-xs">
                    <p className="font-semibold text-sky-900">
                      Sandbox OTP Code: <span className="font-mono">{otpPreview}</span>
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="Enter 6-digit OTP"
                        className="flex-1 rounded-lg border border-sky-200 bg-white px-3 py-1.5 font-mono"
                      />
                      <button
                        type="button"
                        onClick={handleVerifyMobileOtp}
                        className="rounded-lg bg-sky-600 px-3.5 py-1.5 font-semibold text-white"
                      >
                        Verify
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Family Members */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-6 space-y-4">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Family Members ({familyMembers.length})
                </h2>
                <div className="divide-y divide-slate-100">
                  {familyMembers.map((fm) => (
                    <div key={fm.id} className="flex items-center justify-between py-2.5 text-xs">
                      <div>
                        <p className="font-semibold text-slate-900">{fm.fullName}</p>
                        <p className="text-slate-500">
                          {fm.relationship} · {fm.age} yrs · {fm.gender}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveFamily(fm.id)}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                  {familyMembers.length === 0 && (
                    <p className="py-3 text-xs text-slate-500">
                      Add parents, spouse, or children to book diagnostic tests on their behalf.
                    </p>
                  )}
                </div>

                <form onSubmit={handleAddFamily} className="grid grid-cols-2 gap-2.5 border-t border-slate-100 pt-4">
                  <input
                    type="text"
                    required
                    value={fmForm.fullName}
                    onChange={(e) => setFmForm({ ...fmForm, fullName: e.target.value })}
                    placeholder="Full name"
                    className="col-span-2 rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-sky-600 focus:outline-none"
                  />
                  <input
                    type="text"
                    required
                    value={fmForm.relationship}
                    onChange={(e) => setFmForm({ ...fmForm, relationship: e.target.value })}
                    placeholder="Relationship (e.g. Father)"
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs focus:border-sky-600 focus:outline-none"
                  />
                  <input
                    type="number"
                    required
                    min={1}
                    max={120}
                    value={fmForm.age}
                    onChange={(e) => setFmForm({ ...fmForm, age: e.target.value })}
                    placeholder="Age"
                    className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs focus:border-sky-600 focus:outline-none"
                  />
                  <select
                    value={fmForm.gender}
                    onChange={(e) => setFmForm({ ...fmForm, gender: e.target.value })}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-sky-600 focus:outline-none"
                  >
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Member</span>
                  </button>
                </form>
              </div>
            </div>

            {/* Saved Home Collection Addresses + Pin-Drop Map */}
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Home Collection Addresses ({addresses.length})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Pin your exact location on the map to validate home sample collection serviceability.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingAddrId(null);
                    setShowAddrForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{showAddrForm ? 'Close Form' : 'Add New Address'}</span>
                </button>
              </div>

              {showAddrForm && (
                <form
                  onSubmit={handleSaveAddress}
                  className="grid grid-cols-1 gap-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 lg:grid-cols-12"
                >
                  <div className="lg:col-span-7">
                    <MediHomeMap
                      center={{ lat: addrForm.latitude, lng: addrForm.longitude }}
                      markers={[
                        {
                          id: 'pin-home',
                          lat: addrForm.latitude,
                          lng: addrForm.longitude,
                          title: addrForm.label || 'Pinned Home',
                          kind: 'patient',
                        },
                      ]}
                      selectable
                      showSearch
                      heightClass="h-72"
                      onSelectLocation={(loc) => {
                        setAddrForm((prev) => ({
                          ...prev,
                          latitude: loc.lat,
                          longitude: loc.lng,
                          addressLine1: loc.formattedAddress || prev.addressLine1,
                          city: loc.city || prev.city,
                          state: loc.state || prev.state,
                          pincode: loc.pincode || prev.pincode,
                        }));
                      }}
                    />
                  </div>
                  <div className="space-y-3 lg:col-span-5">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">Label</label>
                        <input
                          type="text"
                          required
                          value={addrForm.label}
                          onChange={(e) => setAddrForm({ ...addrForm, label: e.target.value })}
                          placeholder="Home / Parents"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">Pincode</label>
                        <input
                          type="text"
                          required
                          value={addrForm.pincode}
                          onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value })}
                          placeholder="560038"
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Flat / House & Street</label>
                      <input
                        type="text"
                        required
                        value={addrForm.addressLine1}
                        onChange={(e) => setAddrForm({ ...addrForm, addressLine1: e.target.value })}
                        placeholder="Apt 4B, 12th Main Road"
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">City</label>
                        <input
                          type="text"
                          required
                          value={addrForm.city}
                          onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700">State</label>
                        <input
                          type="text"
                          value={addrForm.state}
                          onChange={(e) => setAddrForm({ ...addrForm, state: e.target.value })}
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                        />
                      </div>
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 tabular-nums">
                      Pinned GPS: {addrForm.latitude.toFixed(5)}, {addrForm.longitude.toFixed(5)}
                    </p>
                    <button
                      type="submit"
                      className="w-full rounded-lg bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-sky-700"
                    >
                      {editingAddrId ? 'Update & Validate Address' : 'Save & Validate Serviceability'}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {addresses.map((addr) => (
                  <div
                    key={addr.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-4 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">
                        {addr.label}{' '}
                        <span className={addr.isServiceable ? 'text-emerald-700' : 'text-red-600'}>
                          · {addr.isServiceable ? 'Home Collection Available' : 'Not Serviceable'}
                        </span>
                      </p>
                      <p className="mt-1 text-slate-600">
                        {addr.addressLine1}, {addr.city}, {addr.state} – {addr.pincode}
                      </p>
                      <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                        {addr.latitude.toFixed(5)}, {addr.longitude.toFixed(5)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAddrId(addr.id);
                          setAddrForm({
                            label: addr.label,
                            addressLine1: addr.addressLine1,
                            addressLine2: addr.addressLine2 || '',
                            landmark: addr.landmark || '',
                            city: addr.city,
                            state: addr.state,
                            pincode: addr.pincode,
                            latitude: addr.latitude,
                            longitude: addr.longitude,
                            isDefault: addr.isDefault,
                          });
                          setShowAddrForm(true);
                        }}
                        className="font-semibold text-sky-700 hover:underline"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteAddress(addr.id)}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* ======================== RAZORPAY SANDBOX CHECKOUT MODAL ======================== */}
      {rzpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-700">
                  Razorpay {rzpModal.sandboxMode ? 'Sandbox Test Mode' : 'Live Checkout'}
                </p>
                <h3 className="mt-1 font-display text-lg font-bold text-slate-900">
                  MediHome Diagnostic Payment
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setRzpModal(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-500">Booking ID</span>
                <span className="font-mono font-semibold text-slate-900">{rzpModal.booking.bookingCode}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Razorpay Order ID</span>
                <span className="font-mono text-slate-700">{rzpModal.orderId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Method</span>
                <span className="uppercase font-semibold text-slate-800">{rzpModal.method}</span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
                <span>Amount</span>
                <span className="font-mono tabular-nums">₹{Number(rzpModal.amountInr).toFixed(2)}</span>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={verifyingPayment}
                onClick={() => handleCompletePayment(false)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{verifyingPayment ? 'Verifying Signature...' : 'Authorize & Complete Payment'}</span>
              </button>
              <button
                type="button"
                disabled={verifyingPayment}
                onClick={() => handleCompletePayment(true)}
                className="w-full rounded-lg border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Simulate Payment Failure
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================== IN-APP PDF VIEWER MODAL ======================== */}
      {pdfViewer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-sky-600" />
                <h3 className="font-display text-sm font-bold text-slate-900">{pdfViewer.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPdfViewer(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <iframe
              title={pdfViewer.title}
              src={pdfViewer.url}
              className="h-full w-full flex-1 bg-slate-100"
            />
          </div>
        </div>
      )}

      <MedicalDisclaimerFooter />
    </div>
  );
};
