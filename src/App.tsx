import React, { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { CartProvider } from './contexts/CartContext';
import { AuthScreen } from './components/auth/AuthScreen';
import { OfflineIndicator } from './components/common/PWAInstallButton';
import { PatientPortal } from './components/portals/PatientPortal';
import { TechnicianPortal } from './components/portals/TechnicianPortal';
import { OperationsPortal } from './components/portals/OperationsPortal';
import { LaboratoryPortal } from './components/portals/LaboratoryPortal';
import { SuperAdminPortal } from './components/portals/SuperAdminPortal';
import type { UserRole } from './types/medihome';

const MediHomeRouter: React.FC = () => {
  const { user, loading } = useAuth();
  const [adminPreviewPortal, setAdminPreviewPortal] = useState<Exclude<
    UserRole,
    'super_admin'
  > | null>(null);

  // Reset preview mode whenever signed-in user changes
  useEffect(() => {
    setAdminPreviewPortal(null);
  }, [user?.id, user?.role]);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <div className="space-y-2 text-center">
          <p className="font-display text-lg font-bold text-slate-900">MediHome</p>
          <p className="text-xs text-slate-500">Loading diagnostic platform...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen />;
  }

  // Strict RBAC routing: only super_admin can inspect other role portals
  if (user.role === 'super_admin') {
    if (adminPreviewPortal === 'patient') {
      return <PatientPortal onBackToAdmin={() => setAdminPreviewPortal(null)} />;
    }
    if (adminPreviewPortal === 'technician') {
      return <TechnicianPortal onBackToAdmin={() => setAdminPreviewPortal(null)} />;
    }
    if (adminPreviewPortal === 'operations_manager') {
      return <OperationsPortal onBackToAdmin={() => setAdminPreviewPortal(null)} />;
    }
    if (adminPreviewPortal === 'lab_admin') {
      return <LaboratoryPortal onBackToAdmin={() => setAdminPreviewPortal(null)} />;
    }
    return <SuperAdminPortal onPreviewPortal={(role) => setAdminPreviewPortal(role)} />;
  }

  if (user.role === 'technician') return <TechnicianPortal />;
  if (user.role === 'operations_manager') return <OperationsPortal />;
  if (user.role === 'lab_admin') return <LaboratoryPortal />;
  return <PatientPortal />;
};

export default function App() {
  return (
    <AuthProvider>
      <CartProvider>
        <OfflineIndicator />
        <MediHomeRouter />
      </CartProvider>
    </AuthProvider>
  );
}
