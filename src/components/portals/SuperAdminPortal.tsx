import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Building2,
  ClipboardList,
  FlaskConical,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Tag,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch } from '../../lib/api';
import type {
  Coupon,
  Laboratory,
  LaboratoryTest,
  ServiceableArea,
  TestCategory,
  TestPackage,
  UserRole,
} from '../../types/medihome';
import { NotificationBell } from '../common/NotificationDrawer';
import { MedicalDisclaimerFooter } from '../common/StatusDisplay';

interface AdminOverviewData {
  summary: {
    totalPatients: number;
    totalTechnicians: number;
    totalLaboratories: number;
    totalBookings: number;
    totalRevenueInr: number;
    activeServiceAreas: number;
    statusBreakdown: Record<string, number>;
  };
  users: {
    id: number;
    fullName: string;
    email: string;
    mobileNumber: string;
    role: UserRole;
    isActive: boolean;
    createdAt: string;
  }[];
  laboratories: Laboratory[];
  categories: TestCategory[];
  tests: LaboratoryTest[];
  packages: TestPackage[];
  serviceableAreas: ServiceableArea[];
  coupons: Coupon[];
  settings: Record<string, { enabled?: boolean }>;
  auditLogs: {
    id: number;
    actorUserId: number | null;
    actorRole: string;
    action: string;
    entityTable: string;
    entityId: number | null;
    createdAt: string;
  }[];
}

type AdminSection = 'analytics' | 'users' | 'catalog' | 'network' | 'coupons' | 'audit';

const CHART_COLORS = ['#0284C7', '#059669', '#D97706', '#6366F1', '#DC2626', '#475569'];

export const SuperAdminPortal: React.FC<{
  onPreviewPortal: (role: Exclude<UserRole, 'super_admin'>) => void;
}> = ({ onPreviewPortal }) => {
  const { user, logout } = useAuth();
  const [section, setSection] = useState<AdminSection>('analytics');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Create forms
  const [testForm, setTestForm] = useState({
    categoryId: '',
    testCode: '',
    name: '',
    priceInr: '',
    sampleType: 'Serum (Plain Tube)',
    fastingRequired: false,
    fastingHours: '0',
    reportDeliveryEstimate: 'Within 18 hours',
  });
  const [labForm, setLabForm] = useState({
    name: '',
    registrationNumber: '',
    nablAccreditationId: '',
    city: 'Bengaluru',
    pincode: '560038',
    addressLine: '',
  });
  const [areaForm, setAreaForm] = useState({
    city: 'Bengaluru',
    areaName: '',
    pincode: '',
    centerLat: '12.9716',
    centerLng: '77.5946',
    radiusKm: '12',
  });
  const [couponForm, setCouponForm] = useState({
    code: '',
    description: '',
    discountType: 'percentage',
    discountValue: '15',
    maxDiscountInr: '500',
    minOrderInr: '500',
  });

  const showToast = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner(null), 5000);
  };

  const loadAdmin = useCallback(async () => {
    try {
      const res = await apiFetch<AdminOverviewData>('/admin/overview');
      setData(res);
      if (res.categories.length > 0 && !testForm.categoryId) {
        setTestForm((prev) => ({ ...prev, categoryId: String(res.categories[0].id) }));
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to load admin overview.');
    }
  }, [testForm.categoryId]);

  useEffect(() => {
    loadAdmin();
  }, [loadAdmin]);

  const toggleSetting = async (key: string, currentVal: boolean) => {
    try {
      await apiFetch('/admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ key, value: { enabled: !currentVal } }),
      });
      await loadAdmin();
      showToast('ok', `Updated ${key.replace(/_/g, ' ')}.`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to save setting.');
    }
  };

  const updateUserRole = async (id: number, role: UserRole, isActive: boolean) => {
    try {
      await apiFetch(`/admin/users/${id}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role, isActive }),
      });
      await loadAdmin();
      showToast('ok', 'User permissions updated.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Unable to update user.');
    }
  };

  const createTest = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/admin/tests', { method: 'POST', body: JSON.stringify(testForm) });
      setTestForm({
        categoryId: data?.categories[0]?.id ? String(data.categories[0].id) : '',
        testCode: '',
        name: '',
        priceInr: '',
        sampleType: 'Serum (Plain Tube)',
        fastingRequired: false,
        fastingHours: '0',
        reportDeliveryEstimate: 'Within 18 hours',
      });
      await loadAdmin();
      showToast('ok', 'Laboratory test added to catalog.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to create test.');
    }
  };

  const createLab = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/admin/laboratories', { method: 'POST', body: JSON.stringify(labForm) });
      setLabForm({
        name: '',
        registrationNumber: '',
        nablAccreditationId: '',
        city: 'Bengaluru',
        pincode: '560038',
        addressLine: '',
      });
      await loadAdmin();
      showToast('ok', 'Diagnostic laboratory registered.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to register lab.');
    }
  };

  const createArea = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/admin/serviceable-areas', { method: 'POST', body: JSON.stringify(areaForm) });
      setAreaForm({
        city: 'Bengaluru',
        areaName: '',
        pincode: '',
        centerLat: '12.9716',
        centerLng: '77.5946',
        radiusKm: '12',
      });
      await loadAdmin();
      showToast('ok', 'Serviceable home-collection zone added.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to add service area.');
    }
  };

  const createCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/admin/coupons', { method: 'POST', body: JSON.stringify(couponForm) });
      setCouponForm({
        code: '',
        description: '',
        discountType: 'percentage',
        discountValue: '15',
        maxDiscountInr: '500',
        minOrderInr: '500',
      });
      await loadAdmin();
      showToast('ok', 'Promotional coupon created.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to create coupon.');
    }
  };

  const statusChartData = useMemo(() => {
    if (!data) return [];
    return Object.entries(data.summary.statusBreakdown).map(([status, count]) => ({
      name: status.replace(/_/g, ' '),
      count,
    }));
  }, [data]);

  const autoAssignEnabled = data?.settings?.auto_assignment_enabled?.enabled === true;
  const cashEnabled = data?.settings?.cash_payment_enabled?.enabled !== false;

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Building2 className="h-4 w-4" />
          </div>
          <span className="font-display text-base font-bold text-slate-900">MediHome Admin</span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {(
            [
              ['analytics', 'Analytics & Settings', BarChart3],
              ['users', 'Users & Roles', Users],
              ['catalog', 'Test Catalog', FlaskConical],
              ['network', 'Labs & Service Areas', MapPin],
              ['coupons', 'Coupons & Offers', Tag],
              ['audit', 'Security Audit Logs', ShieldCheck],
            ] as [AdminSection, string, React.ComponentType<{ className?: string }>][]
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                section === key
                  ? 'bg-sky-50 text-sky-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </button>
          ))}

          <div className="mt-4 border-t border-slate-200 pt-4">
            <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Inspect Role Portals
            </p>
            {(
              [
                ['patient', 'Patient Portal'],
                ['technician', 'Technician Portal'],
                ['operations_manager', 'Operations Portal'],
                ['lab_admin', 'Laboratory Portal'],
              ] as [Exclude<UserRole, 'super_admin'>, string][]
            ).map(([role, label]) => (
              <button
                key={role}
                type="button"
                onClick={() => onPreviewPortal(role)}
                className="block w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-sky-700"
              >
                Open {label} →
              </button>
            ))}
          </div>
        </nav>

        <div className="border-t border-slate-200 p-4 text-xs">
          <p className="font-semibold text-slate-900 truncate">{user?.fullName}</p>
          <p className="text-slate-500">Super Administrator</p>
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
            <span className="font-semibold text-slate-500">Super Admin</span>
            <span className="text-slate-300">/</span>
            <span className="font-display font-bold text-slate-900 capitalize">{section}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadAdmin}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            {user && <NotificationBell userId={user.id} role={user.role} />}
          </div>
        </header>

        <div className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 lg:hidden">
          {(['analytics', 'users', 'catalog', 'network', 'coupons', 'audit'] as AdminSection[]).map(
            (s) => (
              <button
                key={s}
                type="button"
                onClick={() => setSection(s)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize whitespace-nowrap ${
                  section === s ? 'bg-sky-50 text-sky-700' : 'text-slate-600'
                }`}
              >
                {s}
              </button>
            )
          )}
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
          {/* ANALYTICS & SETTINGS */}
          {section === 'analytics' && (
            <>
              <section className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  { label: 'Total Revenue', val: `₹${(data?.summary.totalRevenueInr ?? 0).toLocaleString()}` },
                  { label: 'Total Bookings', val: data?.summary.totalBookings ?? 0 },
                  { label: 'Patients', val: data?.summary.totalPatients ?? 0 },
                  { label: 'Phlebotomists', val: data?.summary.totalTechnicians ?? 0 },
                  { label: 'Partner Labs', val: data?.summary.totalLaboratories ?? 0 },
                  { label: 'Service Zones', val: data?.summary.activeServiceAreas ?? 0 },
                ].map((k) => (
                  <div key={k.label} className="rounded-xl border border-slate-200 bg-white p-4">
                    <p className="text-xs text-slate-500">{k.label}</p>
                    <p className="mt-1 font-mono text-xl font-bold text-slate-900 tabular-nums">
                      {k.val}
                    </p>
                  </div>
                ))}
              </section>

              {/* Platform Control Toggles */}
              <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Autonomous Technician Auto-Assignment
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      When enabled, new bookings automatically assign the highest-ranked available phlebotomist without waiting for Operations confirmation.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleSetting('auto_assignment_enabled', autoAssignEnabled)}
                    className={`ml-4 rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
                      autoAssignEnabled
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {autoAssignEnabled ? 'Enabled' : 'Ops Approval Only'}
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-5">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Cash on Sample Collection
                    </h3>
                    <p className="mt-1 text-xs text-slate-500">
                      Allow patients to pay the phlebotomist in cash at home in addition to UPI, Cards, and Net Banking.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleSetting('cash_payment_enabled', cashEnabled)}
                    className={`ml-4 rounded-lg border px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
                      cashEnabled
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {cashEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>
              </section>

              {/* Business Charts */}
              <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="mb-4 font-display text-sm font-bold text-slate-900">
                    Booking Volume by Lifecycle Stage
                  </h3>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={statusChartData}>
                        <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#0284C7" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="mb-4 font-display text-sm font-bold text-slate-900">
                    Operational Status Distribution
                  </h3>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={statusChartData}
                          dataKey="count"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          outerRadius={82}
                          label
                        >
                          {statusChartData.map((_, i) => (
                            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </section>
            </>
          )}

          {/* USERS & ROLES */}
          {section === 'users' && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 p-4">
                <h2 className="font-display text-base font-bold text-slate-900">
                  User Directory & Role Access Control ({data?.users.length ?? 0})
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Name</th>
                      <th className="px-4 py-3">Email & Mobile</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.users || []).map((u) => (
                      <tr key={u.id}>
                        <td className="px-4 py-3 font-semibold text-slate-900">{u.fullName}</td>
                        <td className="px-4 py-3 text-slate-600">
                          <p>{u.email}</p>
                          <p className="font-mono text-[11px] text-slate-400">{u.mobileNumber}</p>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            value={u.role}
                            onChange={(e) =>
                              updateUserRole(u.id, e.target.value as UserRole, u.isActive)
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                          >
                            <option value="patient">Patient</option>
                            <option value="technician">Phlebotomist / Technician</option>
                            <option value="operations_manager">Operations Manager</option>
                            <option value="lab_admin">Laboratory Admin</option>
                            <option value="super_admin">Super Admin</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => updateUserRole(u.id, u.role, !u.isActive)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                              u.isActive
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                : 'border-red-200 bg-red-50 text-red-700'
                            }`}
                          >
                            {u.isActive ? 'Active' : 'Deactivated'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {/* TEST CATALOG */}
          {section === 'catalog' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form
                onSubmit={createTest}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 lg:col-span-4 h-fit"
              >
                <h2 className="font-display text-base font-bold text-slate-900">Add Laboratory Test</h2>
                <select
                  required
                  value={testForm.categoryId}
                  onChange={(e) => setTestForm({ ...testForm, categoryId: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                >
                  {(data?.categories || []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  placeholder="Test Code (e.g. CRP01)"
                  value={testForm.testCode}
                  onChange={(e) => setTestForm({ ...testForm, testCode: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                />
                <input
                  type="text"
                  required
                  placeholder="Test Name"
                  value={testForm.name}
                  onChange={(e) => setTestForm({ ...testForm, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    required
                    placeholder="Price (INR)"
                    value={testForm.priceInr}
                    onChange={(e) => setTestForm({ ...testForm, priceInr: e.target.value })}
                    className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Sample Type"
                    value={testForm.sampleType}
                    onChange={(e) => setTestForm({ ...testForm, sampleType: e.target.value })}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={testForm.fastingRequired}
                    onChange={(e) =>
                      setTestForm({
                        ...testForm,
                        fastingRequired: e.target.checked,
                        fastingHours: e.target.checked ? '10' : '0',
                      })
                    }
                  />
                  <span>Requires overnight fasting</span>
                </label>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                >
                  Add Test to Catalog
                </button>
              </form>

              <div className="rounded-xl border border-slate-200 bg-white lg:col-span-8 overflow-hidden">
                <div className="border-b border-slate-200 p-4">
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Active Diagnostic Tests ({data?.tests.length ?? 0})
                  </h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {(data?.tests || []).map((t) => (
                    <div key={t.id} className="flex items-center justify-between px-4 py-3 text-xs">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {t.name}{' '}
                          <span className="font-mono text-slate-400">({t.testCode})</span>
                        </p>
                        <p className="text-slate-500">
                          {t.sampleType} · {t.reportDeliveryEstimate}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-slate-900 tabular-nums">
                        ₹{Number(t.discountedPriceInr || t.priceInr).toFixed(0)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* LABS & SERVICE AREAS */}
          {section === 'network' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <div className="space-y-4">
                <form
                  onSubmit={createLab}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
                >
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Register Partner Laboratory
                  </h2>
                  <input
                    type="text"
                    required
                    placeholder="Laboratory Name"
                    value={labForm.name}
                    onChange={(e) => setLabForm({ ...labForm, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Registration No."
                      value={labForm.registrationNumber}
                      onChange={(e) =>
                        setLabForm({ ...labForm, registrationNumber: e.target.value })
                      }
                      className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                    />
                    <input
                      type="text"
                      placeholder="NABL ID"
                      value={labForm.nablAccreditationId}
                      onChange={(e) =>
                        setLabForm({ ...labForm, nablAccreditationId: e.target.value })
                      }
                      className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="City"
                      value={labForm.city}
                      onChange={(e) => setLabForm({ ...labForm, city: e.target.value })}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Pincode"
                      value={labForm.pincode}
                      onChange={(e) => setLabForm({ ...labForm, pincode: e.target.value })}
                      className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                  >
                    Add Laboratory
                  </button>
                </form>

                <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                  {(data?.laboratories || []).map((l) => (
                    <div key={l.id} className="p-4 text-xs">
                      <p className="font-semibold text-slate-900">{l.name}</p>
                      <p className="text-slate-500">
                        {l.city} – {l.pincode} · {l.nablAccreditationId || l.registrationNumber}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-4">
                <form
                  onSubmit={createArea}
                  className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
                >
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Add Serviceable Home-Collection Area
                  </h2>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="City"
                      value={areaForm.city}
                      onChange={(e) => setAreaForm({ ...areaForm, city: e.target.value })}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Area Name"
                      value={areaForm.areaName}
                      onChange={(e) => setAreaForm({ ...areaForm, areaName: e.target.value })}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Pincode"
                      value={areaForm.pincode}
                      onChange={(e) => setAreaForm({ ...areaForm, pincode: e.target.value })}
                      className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                    />
                    <input
                      type="number"
                      step="any"
                      required
                      placeholder="Lat"
                      value={areaForm.centerLat}
                      onChange={(e) => setAreaForm({ ...areaForm, centerLat: e.target.value })}
                      className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                    />
                    <input
                      type="number"
                      step="any"
                      required
                      placeholder="Lng"
                      value={areaForm.centerLng}
                      onChange={(e) => setAreaForm({ ...areaForm, centerLng: e.target.value })}
                      className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                  >
                    Activate Service Area
                  </button>
                </form>

                <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                  {(data?.serviceableAreas || []).map((a) => (
                    <div key={a.id} className="flex items-center justify-between p-4 text-xs">
                      <div>
                        <p className="font-semibold text-slate-900">
                          {a.areaName}, {a.city}
                        </p>
                        <p className="font-mono text-slate-500">
                          Pincode {a.pincode} · Radius {a.radiusKm} km
                        </p>
                      </div>
                      <span className="font-semibold text-emerald-700">Active</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* COUPONS */}
          {section === 'coupons' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <form
                onSubmit={createCoupon}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-3 lg:col-span-4 h-fit"
              >
                <h2 className="font-display text-base font-bold text-slate-900">Create Coupon</h2>
                <input
                  type="text"
                  required
                  placeholder="Code (e.g. SENIOR20)"
                  value={couponForm.code}
                  onChange={(e) =>
                    setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs uppercase"
                />
                <input
                  type="text"
                  placeholder="Description"
                  value={couponForm.description}
                  onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={couponForm.discountType}
                    onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value })}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <option value="percentage">Percentage (%)</option>
                    <option value="flat">Flat (INR)</option>
                  </select>
                  <input
                    type="number"
                    required
                    placeholder="Value"
                    value={couponForm.discountValue}
                    onChange={(e) =>
                      setCouponForm({ ...couponForm, discountValue: e.target.value })
                    }
                    className="rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                >
                  Save Coupon
                </button>
              </form>

              <div className="rounded-xl border border-slate-200 bg-white lg:col-span-8 divide-y divide-slate-100">
                {(data?.coupons || []).map((c) => (
                  <div key={c.id} className="flex items-center justify-between p-4 text-xs">
                    <div>
                      <p className="font-mono text-sm font-bold text-sky-700">{c.code}</p>
                      <p className="text-slate-600">{c.description}</p>
                    </div>
                    <p className="font-mono font-semibold text-slate-900">
                      {c.discountType === 'percentage'
                        ? `${Number(c.discountValue)}% OFF`
                        : `₹${Number(c.discountValue)} OFF`}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* AUDIT LOGS */}
          {section === 'audit' && (
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 p-4">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Security & Compliance Audit Logs ({data?.auditLogs.length ?? 0})
                </h2>
                <p className="text-xs text-slate-500">
                  Immutable log of bookings, assignments, sample chain-of-custody, report access, and role changes.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Timestamp</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Action</th>
                      <th className="px-4 py-3">Entity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(data?.auditLogs || []).map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 capitalize text-slate-700">
                          {log.actorRole.replace(/_/g, ' ')}
                        </td>
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                          {log.action}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600">
                          {log.entityTable}
                          {log.entityId ? ` #${log.entityId}` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </main>

        <MedicalDisclaimerFooter />
      </div>
    </div>
  );
};
