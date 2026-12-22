/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { AuthProvider, useAuth } from './core/auth/AuthContext';
import { LoginPage } from './core/auth/LoginPage';
import { DashboardLayout } from './core/ui-components/DashboardLayout';
import { RndModule } from './components/RndModule';
import { EmployeeManagementModule } from './features/admin/EmployeeManagementModule';
import { WarehouseModule } from './features/warehouse/components/WarehouseModule';
import { QualityModule } from './features/quality/components/QualityModule';
import { PublicCoaVerificationPage } from './features/quality/components/PublicCoaVerificationPage';
import { DeviationModule } from './features/quality/components/deviations/DeviationModule';
import { CapaControlModule, CapaFocusTarget } from './features/quality/components/capa/CapaControlModule';
import { ComplaintModule } from './features/quality/components/complaints/ComplaintModule';
import { PpicModule } from './features/ppic/PpicModule';
import { authService } from './core/auth/authService';
import { DepartmentWorkspaceDashboard } from './features/dashboard/DepartmentWorkspaceDashboard';
import { Department } from './types';
import {
  FlaskConical,
  CalendarDays,
  CheckCircle2,
  Package,
  ShoppingCart,
  TrendingUp,
  ShieldCheck,
  ArrowRight,
  Layers,
  CheckCircle,
  Boxes,
  Beaker,
  Sliders,
  ChevronRight
} from 'lucide-react';

const VALID_TABS: (Department | 'dashboard')[] = [
  'dashboard',
  'rnd',
  'ppic',
  'warehouse',
  'quality',
  'procurement',
  'sales',
  'management',
  'admin',
  'production',
  'deviations',
  'capa',
  'complaints',
];

const VALID_RND_SUBTABS = ['materials', 'packaging', 'products', 'formula', 'bom-calculator'] as const;
const VALID_ADMIN_SUBTABS = ['users', 'audit'] as const;
const VALID_WAREHOUSE_SUBTABS = ['inbound', 'stock-raw', 'stock-packaging', 'weighing', 'finished-goods'] as const;
const VALID_QUALITY_SUBTABS = [
  'queue',
  'testing',
  'approval',
  'archive',
  'ipc-bulk',
  'ipc-finished',
  'ipc-rework',
  'retained-finished',
  'retained-raw',
  'retained',
  'stability',
  'sop',
  'deviations',
  'capa',
  'complaints',
] as const;

export type QualitySubTab = (typeof VALID_QUALITY_SUBTABS)[number];
export type RndSubTab = (typeof VALID_RND_SUBTABS)[number];
export type AdminSubTab = (typeof VALID_ADMIN_SUBTABS)[number];
export type WarehouseSubTab = (typeof VALID_WAREHOUSE_SUBTABS)[number];

const MainAppContent: React.FC = () => {
  const { user, isAuthenticated, isLoading } = useAuth();

  const [activeTab, setActiveTab] = useState<Department | 'dashboard'>(() => {
    if (typeof window !== 'undefined') {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('coa') || urlParams.get('coaId') || urlParams.get('reportId') || urlParams.get('lot')) {
          return 'quality';
        }
        const paramTab = urlParams.get('tab') as Department | 'dashboard';
        if (paramTab && VALID_TABS.includes(paramTab)) {
          return paramTab;
        }
        const savedTab = localStorage.getItem('lms_last_active_tab') as Department | 'dashboard';
        if (savedTab && VALID_TABS.includes(savedTab)) {
          return savedTab;
        }
      } catch {
        // ignore localStorage access issues
      }
    }
    return 'dashboard';
  });

  const [activeRndSubTab, setActiveRndSubTab] = useState<RndSubTab>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('lms_last_rnd_subtab') as RndSubTab;
        if (saved && (VALID_RND_SUBTABS as readonly string[]).includes(saved)) {
          return saved;
        }
      } catch {}
    }
    return 'products';
  });

  const [activeAdminSubTab, setActiveAdminSubTab] = useState<AdminSubTab>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('lms_last_admin_subtab') as AdminSubTab;
        if (saved && (VALID_ADMIN_SUBTABS as readonly string[]).includes(saved)) {
          return saved;
        }
      } catch {}
    }
    return 'users';
  });

  const [activeWarehouseSubTab, setActiveWarehouseSubTab] = useState<WarehouseSubTab>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('lms_last_warehouse_subtab') as WarehouseSubTab;
        if (saved && (VALID_WAREHOUSE_SUBTABS as readonly string[]).includes(saved)) {
          return saved;
        }
      } catch {}
    }
    return 'inbound';
  });

  const [activeQualitySubTab, setActiveQualitySubTab] = useState<QualitySubTab>(() => {
    if (typeof window !== 'undefined') {
      try {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('coa') || urlParams.get('coaId') || urlParams.get('reportId') || urlParams.get('lot')) {
          return 'archive';
        }
        const saved = localStorage.getItem('lms_last_quality_subtab') as QualitySubTab;
        if (saved && (VALID_QUALITY_SUBTABS as readonly string[]).includes(saved)) {
          return saved;
        }
      } catch {}
    }
    return 'queue';
  });

  const [scannedCoaQuery, setScannedCoaQuery] = React.useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const urlParams = new URLSearchParams(window.location.search);
    return urlParams.get('coa') || urlParams.get('coaId') || urlParams.get('reportId') || urlParams.get('lot');
  });

  // Auto-switch to Quality tab if scanned via QR Code with ?coa= param
  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const coaQuery = urlParams.get('coa') || urlParams.get('coaId') || urlParams.get('reportId') || urlParams.get('lot');
      if (coaQuery) {
        setScannedCoaQuery(coaQuery);
        setActiveTab('quality');
        setActiveQualitySubTab('archive');
      }
    }
  }, [isAuthenticated]);

  // Persist active tab & subtabs to localStorage whenever they change
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (activeTab) {
        localStorage.setItem('lms_last_active_tab', activeTab);
      }
    } catch {}
  }, [activeTab]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (activeRndSubTab) {
        localStorage.setItem('lms_last_rnd_subtab', activeRndSubTab);
      }
    } catch {}
  }, [activeRndSubTab]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (activeAdminSubTab) {
        localStorage.setItem('lms_last_admin_subtab', activeAdminSubTab);
      }
    } catch {}
  }, [activeAdminSubTab]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (activeWarehouseSubTab) {
        localStorage.setItem('lms_last_warehouse_subtab', activeWarehouseSubTab);
      }
    } catch {}
  }, [activeWarehouseSubTab]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (activeQualitySubTab) {
        localStorage.setItem('lms_last_quality_subtab', activeQualitySubTab);
      }
    } catch {}
  }, [activeQualitySubTab]);

  const [pendingCapaTarget, setPendingCapaTarget] = React.useState<CapaFocusTarget | null>(null);

  // Cross-module navigation helper (e.g., from Deviation/Complaint -> Menu CAPA)
  React.useEffect(() => {
    const handleCrossNavigate = (e: Event) => {
      const custom = e as CustomEvent<{
        tab?: Department | 'dashboard';
        subTab?: string;
        capaId?: string;
        capaNumber?: string;
      }>;
      const targetTab = custom.detail?.tab;
      const targetSubTab = custom.detail?.subTab;
      if (custom.detail?.capaId || custom.detail?.capaNumber) {
        setPendingCapaTarget({
          capaId: custom.detail.capaId,
          capaNumber: custom.detail.capaNumber,
          requestedAt: Date.now(),
        });
      }
      if (targetTab) {
        setActiveTab(targetTab);
      }
      if (targetSubTab && targetTab === 'quality') {
        setActiveQualitySubTab(targetSubTab as any);
      }
    };
    window.addEventListener('navigate-to-module', handleCrossNavigate);
    return () => window.removeEventListener('navigate-to-module', handleCrossNavigate);
  }, []);

  // Jika diakses melalui scan QR Code label (?coa=...), langsung tampilkan sertifikat CoA resmi tanpa terhalang login
  if (scannedCoaQuery) {
    return (
      <PublicCoaVerificationPage
        lotQuery={scannedCoaQuery}
        onExit={() => {
          if (typeof window !== 'undefined' && window.history?.replaceState) {
            const cleanUrl = window.location.pathname;
            window.history.replaceState({}, document.title, cleanUrl);
          }
          setScannedCoaQuery(null);
        }}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center font-sans">
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 border-4 border-purple-200 border-t-purple-700 rounded-full animate-spin"></div>
          <span className="text-xs font-bold text-slate-600 tracking-wide">Memuat Sesi Operasional...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <LoginPage />;
  }

  const handleSelectSubTab = (subTabId: string) => {
    if (['materials', 'packaging', 'products', 'formula', 'bom-calculator'].includes(subTabId)) {
      setActiveRndSubTab(subTabId as any);
      setActiveTab('rnd');
    } else if (['users', 'audit'].includes(subTabId)) {
      setActiveAdminSubTab(subTabId as any);
      setActiveTab('admin');
    } else if (['inbound', 'stock-raw', 'stock-packaging', 'weighing', 'finished-goods'].includes(subTabId)) {
      setActiveWarehouseSubTab(subTabId as any);
      setActiveTab('warehouse');
    } else if (
      [
        'queue',
        'testing',
        'approval',
        'archive',
        'ipc-bulk',
        'ipc-finished',
        'ipc-rework',
        'retained-finished',
        'retained-raw',
        'retained',
        'stability',
        'sop',
        'capa',
        'complaints',
        'deviations',
      ].includes(subTabId)
    ) {
      setActiveQualitySubTab(subTabId as any);
      setActiveTab('quality');
    }
  };

  const handleNavigateFromDashboard = (dept: Department, subTab?: string) => {
    setActiveTab(dept);
    if (subTab) {
      if (dept === 'rnd') setActiveRndSubTab(subTab as any);
      else if (dept === 'admin') setActiveAdminSubTab(subTab as any);
      else if (dept === 'warehouse') setActiveWarehouseSubTab(subTab as any);
      else if (dept === 'quality') setActiveQualitySubTab(subTab as any);
    }
  };

  return (
    <DashboardLayout
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      activeSubTab={
        activeTab === 'rnd'
          ? activeRndSubTab
          : activeTab === 'admin'
          ? activeAdminSubTab
          : activeTab === 'warehouse'
          ? activeWarehouseSubTab
          : activeTab === 'quality'
          ? activeQualitySubTab
          : undefined
      }
      onSelectSubTab={handleSelectSubTab}
    >
      {activeTab === 'dashboard' && (
        <DepartmentWorkspaceDashboard onNavigate={handleNavigateFromDashboard} />
      )}

      {activeTab === 'rnd' && (
        <div className="max-w-7xl mx-auto space-y-3">
          <RndModule
            activeSubTab={activeRndSubTab}
            onSelectSubTab={setActiveRndSubTab}
          />
        </div>
      )}

      {activeTab === 'admin' && (
        <div className="max-w-6xl mx-auto">
          <EmployeeManagementModule
            activeSubTab={activeAdminSubTab}
            onSelectSubTab={setActiveAdminSubTab}
          />
        </div>
      )}

      {activeTab === 'warehouse' && (
        <div className="max-w-6xl mx-auto">
          <WarehouseModule
            activeSubTab={activeWarehouseSubTab}
            onSelectSubTab={(sub) => setActiveWarehouseSubTab(sub as any)}
          />
        </div>
      )}

      {activeTab === 'quality' && (
        <div className="max-w-6xl mx-auto">
          <QualityModule
            subTab={activeQualitySubTab}
            onSelectSubTab={(sub) => setActiveQualitySubTab(sub as any)}
            focusCapaTarget={pendingCapaTarget}
            onFocusCapaHandled={() => setPendingCapaTarget(null)}
          />
        </div>
      )}

      {activeTab === 'ppic' && (
        <div className="max-w-6xl mx-auto">
          <PpicModule />
        </div>
      )}

      {activeTab === 'deviations' && (
        <div className="max-w-6xl mx-auto space-y-4">
          <DeviationModule
            currentUser={user || authService.getCurrentUser() || { name: 'User', nik: 'USER', role: 'Staff' }}
          />
        </div>
      )}

      {activeTab === 'capa' && (
        <div className="max-w-7xl mx-auto space-y-4">
          <CapaControlModule
            currentUser={
              user ||
              authService.getCurrentUser() || {
                nik: 'USER',
                name: 'User',
                role: 'staff',
                department: 'production',
              }
            }
            onNavigateSource={(src) => setActiveTab(src === 'DEVIATION' ? 'deviations' : 'complaints')}
            focusCapaTarget={pendingCapaTarget}
            onFocusCapaHandled={() => setPendingCapaTarget(null)}
          />
        </div>
      )}

      {activeTab === 'complaints' && (
        <div className="max-w-7xl mx-auto space-y-4">
          <ComplaintModule
            currentUser={
              user ||
              authService.getCurrentUser() || {
                id: 'u-default',
                nik: 'USER',
                name: 'User',
                role: 'staff',
                department: 'sales',
                email: '',
              }
            }
          />
        </div>
      )}

      {activeTab !== 'rnd' && activeTab !== 'admin' && activeTab !== 'warehouse' && activeTab !== 'quality' && activeTab !== 'deviations' && activeTab !== 'capa' && activeTab !== 'complaints' && activeTab !== 'ppic' && activeTab !== 'dashboard' && (
        <div className="max-w-4xl mx-auto py-16 text-center space-y-6">
          <div className="w-20 h-20 rounded-3xl bg-white border border-slate-200 flex items-center justify-center mx-auto shadow-xs text-slate-700">
            {activeTab === 'ppic' && <CalendarDays className="w-9 h-9 text-blue-700" />}
            {activeTab === 'quality' && <CheckCircle2 className="w-9 h-9 text-amber-700" />}
            {activeTab === 'warehouse' && <Package className="w-9 h-9 text-orange-700" />}
            {activeTab === 'procurement' && <ShoppingCart className="w-9 h-9 text-purple-700" />}
            {activeTab === 'sales' && <TrendingUp className="w-9 h-9 text-pink-700" />}
            {activeTab === 'admin' && <ShieldCheck className="w-9 h-9 text-indigo-700" />}
          </div>
          
          <div className="space-y-2">
            <h2 className="text-lg font-black text-slate-900 uppercase tracking-wider">
              Modul {activeTab === 'ppic' ? 'PPIC (Planning)' : activeTab === 'quality' ? 'Quality (QA/QC)' : activeTab === 'warehouse' ? 'Warehouse (Gudang)' : activeTab === 'procurement' ? 'Procurement' : activeTab === 'sales' ? 'Sales' : 'Admin & Role'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto leading-relaxed">
              Modul ini terhubung secara demand-driven dengan data master dari RnD (BOM, Spesifikasi teknis, dan Resep bulk B0001, K0001, PJ0001).
            </p>
          </div>

          <div className="flex justify-center gap-3">
            <button
              onClick={() => setActiveTab('dashboard')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold transition-all cursor-pointer"
            >
              Kembali ke Beranda
            </button>
            <button
              onClick={() => setActiveTab('rnd')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold shadow-md shadow-purple-700/20 transition-all cursor-pointer"
            >
              <span>Buka Modul RnD</span>
              <ArrowRight className="w-4 h-4 text-white" />
            </button>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <MainAppContent />
    </AuthProvider>
  );
}
