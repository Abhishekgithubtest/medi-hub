import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Stethoscope,
  User,
  Users,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { apiFetch } from '../../lib/api';
import type { UserRole } from '../../types/medihome';
import { MedicalDisclaimerFooter } from '../common/StatusDisplay';

type AuthTab = 'login' | 'register' | 'reset';

const DEMO_ROLES: {
  role: UserRole;
  label: string;
  sublabel: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { role: 'patient', label: 'Patient', sublabel: 'Book tests & track', Icon: User },
  { role: 'technician', label: 'Phlebotomist', sublabel: 'Field collection', Icon: Stethoscope },
  { role: 'operations_manager', label: 'Operations', sublabel: 'Dispatch & map', Icon: Activity },
  { role: 'lab_admin', label: 'Laboratory', sublabel: 'Samples & PDFs', Icon: FlaskConical },
  { role: 'super_admin', label: 'Super Admin', sublabel: 'Platform control', Icon: Building2 },
];

export const AuthScreen: React.FC = () => {
  const { signInWithGoogle, loginWithPassword, registerPatient, loginDemoRole, verifyOtp } = useAuth();
  const [tab, setTab] = useState<AuthTab>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Login form
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Register form
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regMobile, setRegMobile] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [dpdpConsent, setDpdpConsent] = useState(true);

  // Inline OTP step (optional immediately after register)
  const [pendingOtpMobile, setPendingOtpMobile] = useState<string | null>(null);
  const [sandboxOtp, setSandboxOtp] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState('');

  // Reset password flow
  const [resetEmail, setResetEmail] = useState('');
  const [resetRequested, setResetRequested] = useState(false);
  const [sandboxResetCode, setSandboxResetCode] = useState<string | null>(null);
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await loginWithPassword(identifier, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await registerPatient({
        fullName,
        email: regEmail,
        mobileNumber: regMobile,
        password: regPassword,
        dpdpConsent,
      });
      if (res.sandboxOtpPreview) {
        setPendingOtpMobile(regMobile);
        setSandboxOtp(res.sandboxOtpPreview);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingOtpMobile) return;
    setError(null);
    setBusy(true);
    try {
      await verifyOtp(pendingOtpMobile, otpInput);
      setPendingOtpMobile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In was cancelled or failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDemoRole = async (role: UserRole) => {
    setError(null);
    setBusy(true);
    try {
      await loginDemoRole(role);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await apiFetch<{ sent: boolean; sandboxResetCode?: string }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: resetEmail }),
      });
      setResetRequested(true);
      setSandboxResetCode(res.sandboxResetCode ?? null);
      setInfo('If an account exists for that email, a 6-digit reset code has been generated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request password reset.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await apiFetch('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email: resetEmail, code: resetCode, newPassword }),
      });
      setResetRequested(false);
      setSandboxResetCode(null);
      setResetCode('');
      setNewPassword('');
      setTab('login');
      setIdentifier(resetEmail);
      setInfo('Password updated. You can now sign in with your new password.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      {/* Clean single-row header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-600 text-white">
              <Stethoscope className="h-5 w-5" />
            </div>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900">
              MediHome
            </span>
          </div>
          <div className="hidden items-center gap-6 text-xs text-slate-500 sm:flex">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              NABL Accredited Partner Labs
            </span>
            <span>·</span>
            <span>Certified Home Phlebotomy</span>
            <span>·</span>
            <span>Verified Digital Reports</span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-7xl flex-1 items-center px-4 py-8 sm:px-6 lg:py-12">
        <div className="grid w-full grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-12">
          {/* Editorial Clinical Hero Column */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-sky-700">
                Home Diagnostic & Laboratory Platform
              </p>
              <h1 className="font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl lg:text-[42px] lg:leading-[1.12]">
                Clinical pathology at your doorstep, tracked to the minute.
              </h1>
              <p className="max-w-xl text-base leading-relaxed text-slate-600">
                Book certified home sample collections, follow your phlebotomist live during the visit, and access verified PDF laboratory reports from one unified healthcare platform.
              </p>
            </div>

            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
              <img
                src="/src/assets/images/hero_home_collection_1796033056796.jpg"
                alt="Certified MediHome phlebotomist preparing sterile home blood sample collection"
                referrerPolicy="no-referrer"
                className="aspect-video w-full object-cover bg-slate-100"
              />
              <div className="grid grid-cols-3 divide-x divide-slate-200 border-t border-slate-200 bg-white px-4 py-3.5 text-center">
                <div>
                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">60 min</p>
                  <p className="text-xs text-slate-500">Earliest home slot</p>
                </div>
                <div>
                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">2–8°C</p>
                  <p className="text-xs text-slate-500">Cold-chain transit</p>
                </div>
                <div>
                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">12–24 hr</p>
                  <p className="text-xs text-slate-500">Verified PDF report</p>
                </div>
              </div>
            </div>

            {/* Instant Role-Based Demo Access */}
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Role-Based Portal Preview
                  </h2>
                  <p className="text-xs text-slate-500">
                    Explore any authorized MediHome role with live Cloud SQL data
                  </p>
                </div>
                <Users className="h-4 w-4 text-slate-400" />
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {DEMO_ROLES.map(({ role, label, sublabel, Icon }) => (
                  <button
                    key={role}
                    type="button"
                    disabled={busy}
                    onClick={() => handleDemoRole(role)}
                    className="flex flex-col items-start rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 text-left transition-colors hover:border-sky-300 hover:bg-sky-50 disabled:opacity-50"
                  >
                    <Icon className="mb-1.5 h-4 w-4 text-sky-600" />
                    <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {label}
                    </span>
                    <span className="text-[11px] text-slate-500 leading-tight">{sublabel}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Auth Card Column */}
          <div className="lg:col-span-6">
            <div className="mx-auto max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
              <div className="mb-6 flex border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    setError(null);
                  }}
                  className={`flex-1 pb-3 text-sm font-semibold transition-colors whitespace-nowrap ${
                    tab === 'login'
                      ? 'border-b-2 border-sky-600 text-sky-700'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('register');
                    setError(null);
                  }}
                  className={`flex-1 pb-3 text-sm font-semibold transition-colors whitespace-nowrap ${
                    tab === 'register'
                      ? 'border-b-2 border-sky-600 text-sky-700'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Patient Registration
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('reset');
                    setError(null);
                  }}
                  className={`flex-1 pb-3 text-sm font-semibold transition-colors whitespace-nowrap ${
                    tab === 'reset'
                      ? 'border-b-2 border-sky-600 text-sky-700'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Reset
                </button>
              </div>

              {error && (
                <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              {info && (
                <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                  {info}
                </div>
              )}

              {pendingOtpMobile ? (
                <form onSubmit={handleVerifyOtp} className="space-y-4">
                  <div className="rounded-lg border border-sky-200 bg-sky-50 p-3.5 text-xs text-sky-900">
                    <p className="font-semibold">Verify Mobile Number</p>
                    <p className="mt-1">
                      Enter the 6-digit OTP sent to <span className="font-mono">{pendingOtpMobile}</span>.
                    </p>
                    {sandboxOtp && (
                      <p className="mt-2 font-mono text-xs font-semibold text-sky-800">
                        Sandbox OTP: {sandboxOtp}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">6-Digit OTP</label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={otpInput}
                      onChange={(e) => setOtpInput(e.target.value)}
                      placeholder="Enter OTP"
                      className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 font-mono text-sm tracking-widest focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Verify & Continue
                  </button>
                </form>
              ) : tab === 'login' ? (
                <div className="space-y-5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleGoogleLogin}
                    className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50"
                  >
                    <svg className="h-4 w-4" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                      />
                    </svg>
                    Continue with Google
                  </button>

                  <div className="relative flex items-center">
                    <div className="flex-1 border-t border-slate-200" />
                    <span className="px-3 text-xs text-slate-400">or sign in with password</span>
                    <div className="flex-1 border-t border-slate-200" />
                  </div>

                  <form onSubmit={handlePasswordLogin} className="space-y-4">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        Email or Mobile Number
                      </label>
                      <div className="relative">
                        <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                        <input
                          type="text"
                          required
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder="patient@medihome.demo"
                          className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm focus:border-sky-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">Password</label>
                      <div className="relative">
                        <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                        <input
                          type="password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                          className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm focus:border-sky-600 focus:outline-none"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-700 disabled:opacity-50"
                    >
                      <span>{busy ? 'Signing in...' : 'Sign In to MediHome'}</span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </form>

                  <p className="text-center text-xs text-slate-500">
                    Demo password for seeded accounts: <span className="font-mono font-medium text-slate-700">MediHome@2026</span>
                  </p>
                </div>
              ) : tab === 'register' ? (
                <form onSubmit={handleRegister} className="space-y-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Full Name</label>
                    <div className="relative">
                      <User className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g., Ananya Sharma"
                        className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm focus:border-sky-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Mobile Number</label>
                    <div className="relative">
                      <Phone className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="tel"
                        required
                        value={regMobile}
                        onChange={(e) => setRegMobile(e.target.value)}
                        placeholder="+91-98450-12345"
                        className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm focus:border-sky-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Email Address</label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="email"
                        required
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm focus:border-sky-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Password</label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="Minimum 6 characters"
                        className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm focus:border-sky-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={dpdpConsent}
                      onChange={(e) => setDpdpConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-sky-600"
                    />
                    <span>
                      I consent to MediHome securely processing my diagnostic booking details, home collection location, and laboratory reports in accordance with healthcare privacy standards.
                    </span>
                  </label>

                  <button
                    type="submit"
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-700 disabled:opacity-50"
                  >
                    <span>{busy ? 'Creating account...' : 'Create Patient Account'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </form>
              ) : !resetRequested ? (
                <form onSubmit={handleRequestReset} className="space-y-4">
                  <p className="text-xs leading-relaxed text-slate-600">
                    Enter your registered email address to receive a one-time password reset code.
                  </p>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Registered Email</label>
                    <input
                      type="email"
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                  >
                    <KeyRound className="h-4 w-4" />
                    <span>{busy ? 'Sending code...' : 'Send Reset Code'}</span>
                  </button>
                </form>
              ) : (
                <form onSubmit={handleConfirmReset} className="space-y-4">
                  {sandboxResetCode && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                      Sandbox reset code: <span className="font-mono font-bold">{sandboxResetCode}</span>
                    </div>
                  )}
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">6-Digit Reset Code</label>
                    <input
                      type="text"
                      required
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value)}
                      placeholder="123456"
                      className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 font-mono text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">New Password</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full rounded-lg border border-slate-200 px-3.5 py-2.5 text-sm focus:border-sky-600 focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-50"
                  >
                    Update Password
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>

      <MedicalDisclaimerFooter />
    </div>
  );
};
