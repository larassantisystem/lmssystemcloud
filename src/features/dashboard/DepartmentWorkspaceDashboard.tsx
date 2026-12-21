import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  CheckCircle2,
  Layers,
  Boxes,
  Beaker,
  Sliders,
  ArrowRight,
  Package,
  KeyRound,
  Activity,
  RefreshCw,
  Truck,
  Scale,
  Users,
  Building2,
  FileCheck,
  SlidersHorizontal,
  Zap,
  RotateCcw,
  ClipboardCheck,
  MessageSquareWarning,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../../core/auth/AuthContext';
import { Department } from '../../types';
import { materialService } from '../rnd/materials/materialService';
import { packagingService } from '../rnd/materials/packagingService';
import {
  departmentNotificationService,
  DepartmentNotificationItem,
} from '../../core/notifications/departmentNotificationService';

interface DepartmentWorkspaceDashboardProps {
  onNavigate: (tab: Department, subTab?: string) => void;
}

export const DepartmentWorkspaceDashboard: React.FC<DepartmentWorkspaceDashboardProps> = ({
  onNavigate,
}) => {
  const { user } = useAuth();

  // Admin & Management default to consolidated cross-department view
  const [selectedDeptView, setSelectedDeptView] = useState<Department | 'all'>(() => {
    if (
      user?.role === 'admin' ||
      user?.department === 'management' ||
      user?.department === 'admin'
    ) {
      return 'all';
    }
    return user?.department || 'quality';
  });

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const [notifications, setNotifications] = useState<DepartmentNotificationItem[]>([]);

  const [summaryStats, setSummaryStats] = useState(() =>
    departmentNotificationService.getSummaryStatsSnapshot()
  );

  // Clock & Shift
  const [currentTime, setCurrentTime] = useState<string>('');
  const [currentDate, setCurrentDate] = useState<string>('');

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
      setCurrentDate(
        now.toLocaleDateString('id-ID', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          year: 'numeric',
        })
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (user?.department) {
      if (
        user.role === 'admin' ||
        user.department === 'management' ||
        user.department === 'admin'
      ) {
        setSelectedDeptView('all');
      } else {
        setSelectedDeptView(user.department);
      }
    }
  }, [user]);

  const loadData = async (forceRefresh = false) => {
    try {
      const notifs = await departmentNotificationService.getNotifications(forceRefresh);
      setNotifications(notifs);
      setSummaryStats(departmentNotificationService.getSummaryStatsSnapshot());
    } catch (e) {
      console.error('Error loading dashboard data:', e);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleManualRefresh = () => {
    setIsRefreshing(true);
    departmentNotificationService.invalidateCache();
    loadData(true);
  };

  const isConsolidatedView = selectedDeptView === 'all';
  const activeDept: Department = isConsolidatedView
    ? user?.department || 'quality'
    : selectedDeptView;
  const canSwitchPerspective =
    user?.role === 'admin' || user?.department === 'management' || user?.department === 'admin';

  const currentShift = useMemo(() => {
    const hour = new Date().getHours();
    if (hour >= 7 && hour < 15)
      return { name: 'Shift 1 (Pagi)', hours: '07:00 - 15:00' };
    if (hour >= 15 && hour < 23)
      return { name: 'Shift 2 (Sore)', hours: '15:00 - 23:00' };
    return { name: 'Shift 3 (Malam)', hours: '23:00 - 07:00' };
  }, []);

  const relevantNotifs = useMemo(() => {
    if (isConsolidatedView) return notifications.slice(0, 7);
    return notifications.filter((n) => n.department === selectedDeptView).slice(0, 7);
  }, [notifications, selectedDeptView, isConsolidatedView]);

  const getDeptTitle = (dept: Department | 'all') => {
    if (dept === 'all') return 'Konsolidasi Lintas Departemen Pabrik';
    switch (dept) {
      case 'quality':
        return 'Quality Assurance & Quality Control (QA/QC)';
      case 'warehouse':
        return 'Warehouse & Logistik (Gudang)';
      case 'rnd':
        return 'Research & Development (RnD Formulasi)';
      case 'ppic':
        return 'Production Planning & Inventory Control (PPIC)';
      case 'production':
        return 'Produksi (Mixing, Filling, Packaging)';
      case 'procurement':
        return 'Procurement & Purchasing';
      case 'sales':
        return 'Sales & Commercial';
      case 'admin':
        return 'System Administration & HR';
      case 'management':
        return 'Direksi & General Management';
      case 'deviations':
        return 'Pelaporan Deviasi Mutu';
      case 'capa':
        return 'Kontrol Tindakan CAPA';
      case 'complaints':
        return 'Penanganan Keluhan Pelanggan';
      default:
        return String(dept).toUpperCase();
    }
  };

  // GRN & QC pipeline segments computed purely from existing summaryStats (0 extra row reads)
  const pipelineSegments = useMemo(() => {
    const segments = [
      {
        key: 'quarantine',
        label: 'Karantina',
        count: summaryStats.whQuarantineCount || 0,
        barClass: 'bg-amber-500',
        dotClass: 'bg-amber-500',
        textClass: 'text-amber-800',
      },
      {
        key: 'testing',
        label: 'Sedang Uji Lab',
        count: summaryStats.whUnderTestingCount || 0,
        barClass: 'bg-blue-500',
        dotClass: 'bg-blue-500',
        textClass: 'text-blue-800',
      },
      {
        key: 'auth',
        label: 'Review QM',
        count: summaryStats.whAwaitingAuthCount || 0,
        barClass: 'bg-indigo-500',
        dotClass: 'bg-indigo-500',
        textClass: 'text-indigo-800',
      },
      {
        key: 'reverted',
        label: 'Dikembalikan QC',
        count: summaryStats.whRevertedCount || 0,
        barClass: 'bg-orange-500',
        dotClass: 'bg-orange-500',
        textClass: 'text-orange-800',
      },
      {
        key: 'released',
        label: 'Rilis (Siap Pakai)',
        count: summaryStats.whReleasedCount || 0,
        barClass: 'bg-emerald-600',
        dotClass: 'bg-emerald-600',
        textClass: 'text-emerald-800',
      },
      {
        key: 'rejected',
        label: 'Ditolak',
        count: summaryStats.whRejectedCount || 0,
        barClass: 'bg-rose-600',
        dotClass: 'bg-rose-600',
        textClass: 'text-rose-800',
      },
    ];
    const total = segments.reduce((sum, s) => sum + s.count, 0);
    return { segments, total };
  }, [summaryStats]);

  const releasedSharePct =
    pipelineSegments.total > 0
      ? Math.round(((summaryStats.whReleasedCount || 0) / pipelineSegments.total) * 100)
      : 0;

  const showQualityGovernanceScope =
    isConsolidatedView ||
    activeDept === 'quality' ||
    activeDept === 'admin' ||
    activeDept === 'management' ||
    activeDept === 'capa' ||
    activeDept === 'deviations' ||
    activeDept === 'complaints';

  const showWarehouseScope = isConsolidatedView || activeDept === 'warehouse';
  const showQualityLabScope = isConsolidatedView || activeDept === 'quality';
  const showRndScope = isConsolidatedView || activeDept === 'rnd';
  const showAdminScope =
    isConsolidatedView || activeDept === 'admin' || activeDept === 'management';

  const hasAnyPriorityTasks =
    (showQualityLabScope &&
      (summaryStats.qcPendingQmCount > 0 || summaryStats.qcPendingLabCount > 0)) ||
    (showWarehouseScope &&
      (summaryStats.whRevertedCount > 0 || summaryStats.whQuarantineCount > 0)) ||
    (showQualityGovernanceScope &&
      (summaryStats.activeCapaCount > 0 ||
        summaryStats.activeDeviationCount > 0 ||
        summaryStats.activeComplaintCount > 0)) ||
    showRndScope ||
    showAdminScope;


  const totalQcQueueCount =
    (summaryStats.qcPendingLabCount || 0) + (summaryStats.qcPendingQmCount || 0);
  const totalGovernanceActive =
    (summaryStats.activeCapaCount || 0) +
    (summaryStats.activeDeviationCount || 0) +
    (summaryStats.activeComplaintCount || 0);
  const totalGovernanceCritical =
    (summaryStats.overdueCapaCount || 0) +
    (summaryStats.overdueDeviationCount || 0) +
    (summaryStats.criticalComplaintCount || 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6 font-sans pb-10">
      {/* 1. Header Banner & Shift Status */}
      <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 text-white p-6 sm:p-8 border border-slate-700/80 shadow-xl relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row md:items-start justify-between gap-6">
          <div className="space-y-3 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className="font-semibold text-emerald-300">CPKB Manufaktur BPOM RI</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-200">
                {currentShift.name} ({currentShift.hours})
              </span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="font-mono tabular-nums text-slate-300 hidden sm:inline">
                {currentDate} · {currentTime}
              </span>
            </div>

            <div>
              <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-tight text-balance">
                {isConsolidatedView
                  ? 'Dashboard Operasional Lintas Departemen'
                  : `Beranda Departemen ${getDeptTitle(activeDept).split('(')[0].trim()}`}
              </h1>
              <p className="text-xs sm:text-sm text-slate-300 mt-1.5 max-w-3xl leading-relaxed">
                Selamat bertugas, <strong className="text-white font-bold">{user?.name}</strong>
                {' '}· NIK <span className="font-mono text-emerald-300">{user?.nik}</span>
                {' '}· <span className="text-slate-200">{user?.role?.toUpperCase()}</span>
                {' '}· Departemen <span className="text-slate-200">{user?.department?.toUpperCase()}</span>
              </p>
            </div>
          </div>

          {/* Right Action: Perspective Switcher & Refresh */}
          <div className="shrink-0 flex flex-col sm:flex-row md:flex-col items-stretch sm:items-center md:items-end gap-3 border-t md:border-t-0 border-slate-800 pt-4 md:pt-0">
            {canSwitchPerspective && (
              <div className="flex flex-col gap-1 w-full sm:w-auto">
                <label className="text-[11px] font-semibold text-slate-300 flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
                  <span>Perspektif Tampilan</span>
                </label>
                <select
                  value={selectedDeptView}
                  onChange={(e) => setSelectedDeptView(e.target.value as Department | 'all')}
                  className="bg-slate-900 text-white text-xs font-semibold rounded-xl px-3 py-2 border border-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="all">Konsolidasi Seluruh Pabrik</option>
                  <option value="quality">Departemen Quality (QA/QC)</option>
                  <option value="warehouse">Departemen Warehouse (Gudang)</option>
                  <option value="rnd">Departemen RnD (Formulasi)</option>
                  <option value="ppic">Departemen PPIC (Perencanaan)</option>
                  <option value="admin">Departemen Admin &amp; Manajemen</option>
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold border border-slate-600 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-slate-300 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Memperbarui...' : 'Sinkronkan Data'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2B. Row 2: Dedicated Quality Governance Cards — CAPA, Deviasi, Komplain */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Card 1: Kontrol CAPA */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900">Kontrol CAPA</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Corrective &amp; Preventive Action terpusat
              </div>
            </div>
            <ClipboardCheck className="w-4 h-4 text-blue-600 shrink-0" />
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-slate-900 tabular-nums">
                {summaryStats.activeCapaCount}
              </span>
              <span className="text-xs text-slate-500">CAPA Aktif</span>
            </div>
            <div className="text-[11px] font-semibold tabular-nums text-right">
              {summaryStats.overdueCapaCount > 0 ? (
                <span className="text-rose-700">
                  {summaryStats.overdueCapaCount} Lewat Tenggat
                </span>
              ) : (
                <span className="text-emerald-700">Sesuai Jadwal</span>
              )}
              <span className="text-slate-400 mx-1">·</span>
              <span className="text-slate-600">{summaryStats.waitingQaCapaCount} Review QA</span>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Verifikasi efektivitas QA</span>
            <button
              type="button"
              onClick={() => onNavigate('capa')}
              className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Buka Kontrol CAPA</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Card 2: Pelaporan Deviasi */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900">Pelaporan Deviasi</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Triage QA, pengamanan batch, dan kajian departemen
              </div>
            </div>
            <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-slate-900 tabular-nums">
                {summaryStats.activeDeviationCount}
              </span>
              <span className="text-xs text-slate-500">Deviasi Aktif</span>
            </div>
            <div className="text-[11px] font-semibold tabular-nums text-right">
              {summaryStats.overdueDeviationCount > 0 ? (
                <span className="text-rose-700">
                  {summaryStats.overdueDeviationCount} Kritis / Lewat SLA
                </span>
              ) : (
                <span className="text-emerald-700">Terkendali dalam SLA</span>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Audit alur deviasi CPKB</span>
            <button
              type="button"
              onClick={() => onNavigate('deviations')}
              className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 hover:text-amber-900 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Buka Deviasi</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Card 3: Complaint Handling */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-900">Complaint Handling</div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Penanganan keluhan pelanggan 10 tahap CPKB
              </div>
            </div>
            <MessageSquareWarning className="w-4 h-4 text-rose-600 shrink-0" />
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <div className="flex items-baseline gap-1.5">
              <span className="text-2xl font-black text-slate-900 tabular-nums">
                {summaryStats.activeComplaintCount}
              </span>
              <span className="text-xs text-slate-500">Keluhan Aktif</span>
            </div>
            <div className="text-[11px] font-semibold tabular-nums text-right">
              {summaryStats.criticalComplaintCount > 0 ? (
                <span className="text-rose-700">
                  {summaryStats.criticalComplaintCount} Kritis / Lewat SLA
                </span>
              ) : (
                <span className="text-emerald-700">Dalam Batas SLA</span>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Investigasi &amp; respon pelanggan</span>
            <button
              type="button"
              onClick={() => onNavigate('complaints')}
              className="inline-flex items-center gap-1 text-xs font-bold text-rose-700 hover:text-rose-900 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Buka Keluhan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* 2C. GRN & QC Status Proportion Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-black text-slate-900">
              Proporsi Status Alur GRN &amp; QC
            </h2>
            <p className="text-xs text-slate-500">
              Distribusi lot penerimaan material dari Karantina hingga Otorisasi Rilis (data agregat cache).
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs tabular-nums">
            <span className="text-slate-600">
              Total Lot Terpantau:{' '}
              <strong className="text-slate-900">{pipelineSegments.total.toLocaleString('id-ID')}</strong>
            </span>
            <span className="text-slate-300">·</span>
            <span className="text-emerald-700 font-bold">
              Tingkat Rilis: {releasedSharePct}%
            </span>
          </div>
        </div>

        {pipelineSegments.total > 0 ? (
          <>
            <div
              className="w-full h-3.5 rounded-full bg-slate-100 overflow-hidden flex border border-slate-200/80"
              role="img"
              aria-label="Bar proporsi status GRN dan QC"
            >
              {pipelineSegments.segments
                .filter((seg) => seg.count > 0)
                .map((seg) => {
                  const pct = (seg.count / pipelineSegments.total) * 100;
                  return (
                    <div
                      key={seg.key}
                      style={{ width: `${pct}%`, minWidth: '6px' }}
                      className={`${seg.barClass} h-full border-r border-white/40 last:border-r-0 transition-opacity hover:opacity-90`}
                      title={`${seg.label}: ${seg.count} Lot (${pct.toFixed(1)}%)`}
                    />
                  );
                })}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-1">
              {pipelineSegments.segments.map((seg) => {
                const pct =
                  pipelineSegments.total > 0
                    ? ((seg.count / pipelineSegments.total) * 100).toFixed(1)
                    : '0.0';
                return (
                  <div
                    key={seg.key}
                    className="flex flex-col gap-0.5 border-t border-slate-100 pt-2"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                      <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${seg.dotClass}`} />
                      <span className="truncate">{seg.label}</span>
                    </div>
                    <div className="flex items-baseline gap-1.5 pl-4 tabular-nums">
                      <span className={`text-sm font-black ${seg.textClass}`}>
                        {seg.count.toLocaleString('id-ID')}
                      </span>
                      <span className="text-[11px] text-slate-400">({pct}%)</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="py-4 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
            Belum ada data lot GRN untuk ditampilkan pada grafik proporsi.
          </div>
        )}
      </div>

      {/* 3. Main Two-Column Layout: Action Items Queue + Shortcuts vs Activity Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 Columns: Action Items & Quick Shortcuts */}
        <div className="lg:col-span-2 space-y-5">
          <div className="bg-white rounded-3xl border border-slate-200/90 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center border border-amber-200">
                  <Zap className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    Antrean Tugas &amp; Tindakan Segera
                  </h3>
                  <p className="text-xs text-slate-500">
                    Prioritas operasional untuk {getDeptTitle(selectedDeptView)}.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              {/* Quality Lab & QM Approval */}
              {showQualityLabScope && summaryStats.qcPendingQmCount > 0 && (
                <div className="p-4 rounded-2xl bg-indigo-50/70 border border-indigo-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-indigo-950 tabular-nums">
                      Prioritas QM · {summaryStats.qcPendingQmCount} Lot Menunggu Otorisasi Rilis
                    </div>
                    <p className="text-[11px] text-indigo-900/80">
                      Hasil uji laboratorium telah selesai diinput dan menunggu tanda tangan digital Quality Manager.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('quality', 'approval')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Buka Otorisasi</span>
                  </button>
                </div>
              )}

              {showQualityLabScope && summaryStats.qcPendingLabCount > 0 && (
                <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-amber-950 tabular-nums">
                      Uji Lab QC · {summaryStats.qcPendingLabCount} Sampel Dalam Antrean Uji
                    </div>
                    <p className="text-[11px] text-amber-900/80">
                      Lakukan sampling sesuai MIL-STD-105E dan input hasil parameter fisika, kimia, serta mikro.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('quality', 'queue')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Beaker className="w-3.5 h-3.5" />
                    <span>Uji Sampel</span>
                  </button>
                </div>
              )}

              {/* Warehouse Reverted & Quarantine Tasks */}
              {showWarehouseScope && summaryStats.whRevertedCount > 0 && (
                <div className="p-4 rounded-2xl bg-orange-50/80 border border-orange-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-orange-950 tabular-nums">
                      Dikembalikan QC · {summaryStats.whRevertedCount} Lot Perlu Koreksi Gudang
                    </div>
                    <p className="text-[11px] text-orange-900/80">
                      Periksa alasan pengembalian dari tim QC dan perbaiki data penerimaan GRN agar masuk kembali ke antrean karantina.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('warehouse', 'inbound')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Buka GRN Gudang</span>
                  </button>
                </div>
              )}

              {showWarehouseScope && summaryStats.whQuarantineCount > 0 && (
                <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-amber-950 tabular-nums">
                      Karantina Gudang · {summaryStats.whQuarantineCount} Lot Menunggu QC
                    </div>
                    <p className="text-[11px] text-amber-900/80">
                      Material belum dapat dialokasikan untuk penimbangan produksi sebelum status Rilis QC terbit.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('warehouse', 'stock-raw')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Package className="w-3.5 h-3.5" />
                    <span>Cek Status Stok</span>
                  </button>
                </div>
              )}

              {/* CAPA Tasks */}
              {showQualityGovernanceScope && summaryStats.activeCapaCount > 0 && (
                <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-blue-950 tabular-nums">
                      Kontrol CAPA · {summaryStats.activeCapaCount} Tindakan Aktif (
                      {summaryStats.overdueCapaCount} Terlambat · {summaryStats.waitingQaCapaCount} Verifikasi QA)
                    </div>
                    <p className="text-[11px] text-blue-900/80">
                      Pantau penyelesaian tindakan korektif/preventif dan verifikasi efektivitas oleh QA.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('capa')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ClipboardCheck className="w-3.5 h-3.5" />
                    <span>Buka CAPA</span>
                  </button>
                </div>
              )}

              {/* Deviation Tasks */}
              {showQualityGovernanceScope && summaryStats.activeDeviationCount > 0 && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-slate-900 tabular-nums">
                      Pelaporan Deviasi · {summaryStats.activeDeviationCount} Laporan Berjalan (
                      {summaryStats.overdueDeviationCount} Kritis / Lewat SLA)
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Tinjau triage QA, kajian dampak lintas departemen, dan disposisi batch terkait deviasi.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('deviations')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Buka Deviasi</span>
                  </button>
                </div>
              )}

              {/* Complaint Tasks */}
              {showQualityGovernanceScope && summaryStats.activeComplaintCount > 0 && (
                <div className="p-4 rounded-2xl bg-rose-50/70 border border-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-rose-950 tabular-nums">
                      Complaint Handling · {summaryStats.activeComplaintCount} Keluhan Aktif (
                      {summaryStats.criticalComplaintCount} Kritis / Lewat SLA)
                    </div>
                    <p className="text-[11px] text-rose-900/80">
                      Segera tindak lanjuti investigasi departemen, evaluasi QA, dan tanggapan pelanggan.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('complaints')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <MessageSquareWarning className="w-3.5 h-3.5" />
                    <span>Buka Keluhan</span>
                  </button>
                </div>
              )}

              {/* RnD Tasks */}
              {showRndScope && (
                <div className="p-4 rounded-2xl bg-purple-50/60 border border-purple-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-purple-950 tabular-nums">
                      RnD &amp; Formulasi · {summaryStats.formulaActiveCount} Formula Aktif ·{' '}
                      {summaryStats.formulaDraftCount} Draft Pengembangan
                    </div>
                    <p className="text-[11px] text-purple-900/80">
                      Spesifikasi material B/K dan formula bulk tersinkronisasi langsung dengan parameter QC dan PPIC.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('rnd', 'formula')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>Buka Formulasi</span>
                  </button>
                </div>
              )}

              {/* Admin / Management Audit Shortcut */}
              {showAdminScope && (
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="text-xs font-bold text-slate-900">
                      Administrasi User &amp; Jejak Audit CPKB
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Kelola peran pengguna serta inspeksi log tanda tangan digital rilis dan mutasi data.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('admin', 'users')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Karyawan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('admin', 'audit')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Audit Log</span>
                    </button>
                  </div>
                </div>
              )}

              {!hasAnyPriorityTasks && (
                <div className="py-8 text-center space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto border border-emerald-200">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <h4 className="text-xs font-bold text-slate-800">Semua Antrean Operasional Bersih</h4>
                  <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                    Tidak ada tugas mendesak yang tertahan pada perspektif departemen ini.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Quick Module Shortcuts Grid */}
          <div className="bg-white rounded-3xl border border-slate-200/90 p-5 sm:p-6 space-y-4">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-slate-700" />
              <span>Pintasan Cepat Modul</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {showQualityLabScope && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('quality', 'queue')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors cursor-pointer text-left"
                  >
                    <Beaker className="w-5 h-5 text-amber-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Uji Mutu Lab QC</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Sampling &amp; input hasil uji</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('quality', 'approval')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-indigo-400 hover:bg-indigo-50/40 transition-colors cursor-pointer text-left"
                  >
                    <KeyRound className="w-5 h-5 text-indigo-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Otorisasi QM</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Tanda tangan rilis lot</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('quality', 'archive')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/40 transition-colors cursor-pointer text-left"
                  >
                    <FileCheck className="w-5 h-5 text-emerald-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Arsip Sertifikat CoA</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Riwayat lot &amp; PDF resmi</div>
                  </button>
                </>
              )}

              {showQualityGovernanceScope && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('capa')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 transition-colors cursor-pointer text-left"
                  >
                    <ClipboardCheck className="w-5 h-5 text-blue-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Kontrol CAPA</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Tindak lanjut korektif</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('deviations')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors cursor-pointer text-left"
                  >
                    <ShieldAlert className="w-5 h-5 text-amber-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Pelaporan Deviasi</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Kajian dampak &amp; batch</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('complaints')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-rose-400 hover:bg-rose-50/40 transition-colors cursor-pointer text-left"
                  >
                    <MessageSquareWarning className="w-5 h-5 text-rose-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Complaint Handling</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Keluhan &amp; surat tanggapan</div>
                  </button>
                </>
              )}

              {showWarehouseScope && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('warehouse', 'inbound')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-orange-400 hover:bg-orange-50/40 transition-colors cursor-pointer text-left"
                  >
                    <Truck className="w-5 h-5 text-orange-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Penerimaan GRN</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Input &amp; Dikembalikan QC</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('warehouse', 'stock-raw')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-amber-400 hover:bg-amber-50/40 transition-colors cursor-pointer text-left"
                  >
                    <Package className="w-5 h-5 text-amber-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Stok Bahan Baku</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Kartu stok FEFO &amp; karantina</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('warehouse', 'weighing')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 transition-colors cursor-pointer text-left"
                  >
                    <Scale className="w-5 h-5 text-blue-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Ruang Timbang</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Alokasi lot rilis produksi</div>
                  </button>
                </>
              )}

              {showRndScope && (
                <>
                  <button
                    type="button"
                    onClick={() => onNavigate('rnd', 'materials')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-purple-400 hover:bg-purple-50/40 transition-colors cursor-pointer text-left"
                  >
                    <Beaker className="w-5 h-5 text-purple-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Master Bahan Baku</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Kode B &amp; spesifikasi teknis</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('rnd', 'products')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-purple-400 hover:bg-purple-50/40 transition-colors cursor-pointer text-left"
                  >
                    <Boxes className="w-5 h-5 text-purple-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Produk Jadi (PJ)</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Varian &amp; spesifikasi BPOM</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate('rnd', 'formula')}
                    className="p-4 rounded-2xl bg-slate-50 border border-slate-200 hover:border-purple-400 hover:bg-purple-50/40 transition-colors cursor-pointer text-left"
                  >
                    <Sliders className="w-5 h-5 text-purple-600 mb-2" />
                    <div className="text-xs font-bold text-slate-900">Formulasi &amp; BOM</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Resep bulk &amp; kalkulasi gramatur</div>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Right 1 Column: Live Department Activity Feed & Plant Identity */}
        <div className="space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200/90 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-600" />
                <h3 className="text-xs font-black text-slate-900">Log Aktivitas Terkini</h3>
              </div>
              <span className="text-[11px] font-medium text-slate-400">Ringkasan Cache</span>
            </div>

            <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
              {relevantNotifs.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-slate-400">
                  <CheckCircle2 className="w-8 h-8 mx-auto text-slate-300" />
                  <p className="text-xs font-semibold text-slate-600">
                    Belum ada rekaman aktivitas baru
                  </p>
                </div>
              ) : (
                relevantNotifs.map((notif) => (
                  <button
                    key={notif.id}
                    type="button"
                    onClick={() => {
                      if (notif.linkTo && typeof notif.linkTo === 'object' && notif.linkTo.tab) {
                        onNavigate(notif.linkTo.tab as Department, notif.linkTo.subTab);
                      } else if (notif.linkTo !== 'open-google-drive') {
                        onNavigate(notif.department, notif.subTab);
                      } else {
                        onNavigate('quality', 'archive');
                      }
                    }}
                    className={`w-full p-3 rounded-2xl border transition-colors cursor-pointer text-left ${
                      notif.isRead
                        ? 'bg-slate-50/60 border-slate-200 hover:border-slate-300'
                        : 'bg-blue-50/50 border-blue-200 hover:border-blue-400'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="font-semibold uppercase">
                        {notif.department}
                      </span>
                      <span className="font-mono tabular-nums text-slate-400">
                        {notif.timestamp
                          ? new Date(notif.timestamp).toLocaleTimeString('id-ID', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : '-'}
                      </span>
                    </div>
                    <div className="text-xs font-bold text-slate-900 mt-1 leading-snug">
                      {notif.title}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">
                      {notif.message}
                    </p>
                  </button>
                ))
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>Jejak Audit Operasional</span>
              <span className="font-semibold text-slate-700">CPKB BPOM Tervalidasi</span>
            </div>
          </div>

          <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white rounded-3xl p-5 border border-slate-700 space-y-2">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
              <span className="text-xs font-bold text-slate-100">
                PT. Larassanti Makmur Sejahtera
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              Fasilitas manufaktur kosmetika berstandar CPKB Golongan A dengan otorisasi pelepasan lot terikat tanda tangan digital.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
