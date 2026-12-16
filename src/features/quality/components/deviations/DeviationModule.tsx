import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Filter,
  Loader2,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  DEVIATION_CATEGORY_LABELS,
  DEVIATION_DEPARTMENT_LABELS,
  DEVIATION_STATUS_LABELS,
  DeviationReport,
  DeviationSeverity,
  getDeviationAgeDays,
  getDeviationDepartmentLabel,
  getDeviationReviewProgress,
  getDeviationSlaDays,
  getDeviationSlaOverdueDays,
  isAdminOrManagerRole,
  isDeviationV2,
  isSupervisorOrAboveRole,
} from '../../types/deviationTypes';
import { deviationService } from '../../services/deviationService';
import { capaService } from '../../services/capaService';
import { CapaActionRecord, getCapaOverdueDays } from '../../types/capaTypes';
import { DeviationCreateModal } from './DeviationCreateModal';
import { DeviationDetailWorkspace } from './DeviationDetailWorkspace';
import { DeviationInvestigationFormModal } from './DeviationInvestigationFormModal';
import { DeviationEditModal } from './DeviationEditModal';
import { DeviationDeleteConfirmModal } from './DeviationDeleteConfirmModal';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import {
  downloadPdfBlob,
  generateDeviationReportPdf,
} from '../../../../core/google/officialReportPdfService';

interface DeviationModuleProps {
  currentUser: { name: string; nik: string; role: string; department?: string };
}

type QuickTabKey =
  | 'ALL'
  | 'CRITICAL_OR_SLA'
  | 'OVERDUE'
  | 'PENDING_REVIEW'
  | 'CAPA'
  | 'CLOSED';

interface EnrichedDeviation {
  deviation: DeviationReport;
  ageDays: number;
  slaDays: number;
  overdueDays: number;
  reviewProgress: ReturnType<typeof getDeviationReviewProgress>;
  linkedCapas: CapaActionRecord[];
  verifiedCapaCount: number;
  overdueCapaCount: number;
  capaPics: string[];
  needsMyDeptReview: boolean;
}

const SEVERITY_DISPLAY: Record<DeviationSeverity, { label: string; textClass: string; dotClass: string }> = {
  CRITICAL: { label: 'KRITIS', textClass: 'text-rose-700', dotClass: 'bg-rose-600' },
  MAJOR: { label: 'MAYOR', textClass: 'text-amber-700', dotClass: 'bg-amber-500' },
  MINOR: { label: 'MINOR', textClass: 'text-slate-600', dotClass: 'bg-slate-400' },
};

const STATUS_DISPLAY: Record<DeviationReport['status'], { dotClass: string; textClass: string }> = {
  DRAFT: { dotClass: 'bg-slate-400', textClass: 'text-slate-700' },
  REVIEW: { dotClass: 'bg-blue-600', textClass: 'text-blue-800' },
  CAPA: { dotClass: 'bg-amber-500', textClass: 'text-amber-800' },
  CLOSED: { dotClass: 'bg-emerald-600', textClass: 'text-emerald-800' },
};

export const DeviationModule: React.FC<DeviationModuleProps> = ({ currentUser }) => {
  const [deviations, setDeviations] = useState<DeviationReport[]>([]);
  const [allCapas, setAllCapas] = useState<CapaActionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [quickTab, setQuickTab] = useState<QuickTabKey>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | DeviationSeverity>('ALL');
  const [departmentFilter, setDepartmentFilter] = useState<string>('ALL');
  const [picFilter, setPicFilter] = useState<string>('ALL');

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedDeviation, setSelectedDeviation] = useState<DeviationReport | null>(null);
  const [editingDeviation, setEditingDeviation] = useState<DeviationReport | null>(null);
  const [deletingTarget, setDeletingTarget] = useState<{
    deviation: DeviationReport;
    linkedCapaCount: number;
  } | null>(null);
  const [investigationFormDeviation, setInvestigationFormDeviation] = useState<DeviationReport | null>(null);
  const [pdfExportingId, setPdfExportingId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);

  const loadData = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setBannerError(null);

    try {
      const [devRes, capaRes] = await Promise.allSettled([
        deviationService.getDeviations(forceRefresh),
        capaService.getCapas(forceRefresh),
      ]);

      if (devRes.status === 'fulfilled') {
        const list = devRes.value;
        setDeviations(list);
        setSelectedDeviation((prev) => {
          if (!prev) {
            try {
              const savedId = typeof window !== 'undefined' ? localStorage.getItem('lms_selected_deviation_id') : null;
              if (savedId) {
                const matched = list.find((item) => item.id === savedId);
                if (matched) return matched;
              }
            } catch {}
            return null;
          }
          return list.find((item) => item.id === prev.id) || prev;
        });
      } else {
        setBannerError('Gagal memuat daftar laporan deviasi. Silakan coba muat ulang.');
      }

      if (capaRes.status === 'fulfilled') {
        setAllCapas(capaRes.value);
      }
    } catch (e) {
      console.warn('Failed to load deviation monitoring data:', e);
      setBannerError('Terjadi kendala saat mengambil data deviasi.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    try {
      if (selectedDeviation?.id) {
        localStorage.setItem('lms_selected_deviation_id', selectedDeviation.id);
      } else {
        localStorage.removeItem('lms_selected_deviation_id');
      }
    } catch {}
  }, [selectedDeviation?.id]);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  useEffect(() => {
    const handleSync = () => {
      loadData(true);
    };
    window.addEventListener('deviations_updated', handleSync);
    window.addEventListener('capa_actions_updated', handleSync);
    return () => {
      window.removeEventListener('deviations_updated', handleSync);
      window.removeEventListener('capa_actions_updated', handleSync);
    };
  }, [loadData]);

  const canSupervisorEdit = isSupervisorOrAboveRole(currentUser.role);
  const canAdminOrManagerDelete = isAdminOrManagerRole(currentUser.role);
  const userDeptKey = (currentUser.department || '').trim().toLowerCase();
  const userNameLower = (currentUser.name || '').trim().toLowerCase();
  const userNikLower = (currentUser.nik || '').trim().toLowerCase();

  const enrichedList = useMemo<EnrichedDeviation[]>(() => {
    const deviationCapas = allCapas.filter((c) => c.sourceType === 'DEVIATION');

    return deviations.map((deviation) => {
      const ageDays = getDeviationAgeDays(deviation);
      const slaDays = getDeviationSlaDays(deviation.severity);
      const overdueDays = getDeviationSlaOverdueDays(deviation);
      const reviewProgress = getDeviationReviewProgress(deviation);

      const linkedCapas = deviationCapas.filter(
        (c) =>
          (c.sourceId && c.sourceId === deviation.id) ||
          (c.sourceNumber && c.sourceNumber === deviation.deviationNumber)
      );
      const verifiedCapaCount = linkedCapas.filter((c) => c.status === 'VERIFIED').length;
      const overdueCapaCount = linkedCapas.filter((c) => getCapaOverdueDays(c) > 0).length;

      const picSet = new Set<string>();
      linkedCapas.forEach((c) => {
        if (c.assigneeName && c.assigneeName.trim()) picSet.add(c.assigneeName.trim());
      });

      const needsMyDeptReview =
        deviation.status !== 'CLOSED' &&
        Boolean(userDeptKey) &&
        (isDeviationV2(deviation) && deviation.workflowData
          ? deviation.workflowData.deptReviews.some(
              (r) =>
                r.department === userDeptKey &&
                (r.status === 'PENDING' || r.status === 'RETURNED')
            )
          : reviewProgress.pendingDepartments.includes(userDeptKey));

      return {
        deviation,
        ageDays,
        slaDays,
        overdueDays,
        reviewProgress,
        linkedCapas,
        verifiedCapaCount,
        overdueCapaCount,
        capaPics: Array.from(picSet),
        needsMyDeptReview,
      };
    });
  }, [deviations, allCapas, userDeptKey]);

  const picOptions = useMemo(() => {
    const names = new Set<string>();
    enrichedList.forEach((item) => {
      if (item.deviation.initiatorName?.trim()) {
        names.add(item.deviation.initiatorName.trim());
      }
      item.capaPics.forEach((p) => names.add(p));
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'id'));
  }, [enrichedList]);

  const stats = useMemo(() => {
    const total = enrichedList.length;
    const openItems = enrichedList.filter((i) => i.deviation.status !== 'CLOSED');
    const closedItems = enrichedList.filter((i) => i.deviation.status === 'CLOSED');
    const overdueItems = openItems.filter((i) => i.overdueDays > 0 || i.overdueCapaCount > 0);
    const criticalOrOverdueItems = openItems.filter(
      (i) => i.deviation.severity === 'CRITICAL' || i.overdueDays > 0 || i.overdueCapaCount > 0
    );
    const pendingReviewItems = openItems.filter((i) => !i.reviewProgress.isAllReviewed);
    const myDeptPendingCount = openItems.filter((i) => i.needsMyDeptReview).length;
    const capaItems = enrichedList.filter((i) => i.deviation.status === 'CAPA');
    const capaWithOverdueCount = capaItems.filter((i) => i.overdueCapaCount > 0).length;

    return {
      total,
      openCount: openItems.length,
      closedCount: closedItems.length,
      completionPct: total > 0 ? Math.round((closedItems.length / total) * 100) : 0,
      overdueCount: overdueItems.length,
      criticalOrOverdueCount: criticalOrOverdueItems.length,
      pendingReviewCount: pendingReviewItems.length,
      myDeptPendingCount,
      capaCount: capaItems.length,
      capaWithOverdueCount,
    };
  }, [enrichedList]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return enrichedList.filter((item) => {
      const { deviation, reviewProgress, linkedCapas, overdueDays, overdueCapaCount, needsMyDeptReview, capaPics } = item;

      // 1. Quick Tab
      if (quickTab === 'CRITICAL_OR_SLA') {
        if (deviation.status === 'CLOSED') return false;
        if (deviation.severity !== 'CRITICAL' && overdueDays === 0 && overdueCapaCount === 0) return false;
      } else if (quickTab === 'OVERDUE') {
        if (deviation.status === 'CLOSED') return false;
        if (overdueDays === 0 && overdueCapaCount === 0) return false;
      } else if (quickTab === 'PENDING_REVIEW') {
        if (deviation.status === 'CLOSED' || reviewProgress.isAllReviewed) return false;
      } else if (quickTab === 'CAPA') {
        if (deviation.status !== 'CAPA') return false;
      } else if (quickTab === 'CLOSED') {
        if (deviation.status !== 'CLOSED') return false;
      }

      // 2. Severity filter
      if (severityFilter !== 'ALL' && deviation.severity !== severityFilter) {
        return false;
      }

      // 3. Department filter (initiating dept, target review depts, or linked CAPA dept)
      if (departmentFilter !== 'ALL') {
        const deptKey = departmentFilter.toLowerCase();
        const matchesInit = (deviation.department || '').trim().toLowerCase() === deptKey;
        const matchesReview = reviewProgress.targetDepartments.includes(deptKey);
        const matchesCapa = linkedCapas.some((c) => (c.department || '').trim().toLowerCase() === deptKey);
        if (!matchesInit && !matchesReview && !matchesCapa) return false;
      }

      // 4. PIC / Responsibility filter
      if (picFilter === 'MY_DEPT_PENDING') {
        if (!needsMyDeptReview) return false;
      } else if (picFilter === 'MY_REPORTS') {
        const isInitiator =
          (userNikLower && deviation.initiatorNik.toLowerCase() === userNikLower) ||
          (userNameLower && deviation.initiatorName.toLowerCase() === userNameLower);
        const isAssignedCapa = linkedCapas.some(
          (c) =>
            (userNikLower && c.assigneeNik.toLowerCase() === userNikLower) ||
            (userNameLower && c.assigneeName.toLowerCase() === userNameLower)
        );
        if (!isInitiator && !isAssignedCapa) return false;
      } else if (picFilter === 'OVERDUE_CAPA') {
        if (overdueCapaCount === 0) return false;
      } else if (picFilter.startsWith('PIC:')) {
        const targetPic = picFilter.slice(4).toLowerCase();
        const matchesInitPic = deviation.initiatorName.trim().toLowerCase() === targetPic;
        const matchesCapaPic = capaPics.some((p) => p.toLowerCase() === targetPic);
        if (!matchesInitPic && !matchesCapaPic) return false;
      }

      // 5. Search query (number, title, description, batch, material, initiator, CAPA PIC)
      if (q) {
        const haystack = [
          deviation.deviationNumber,
          deviation.title,
          deviation.description,
          deviation.batchNumber || '',
          deviation.materialCode || '',
          deviation.materialName || '',
          deviation.initiatorName,
          DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category,
          ...capaPics,
          ...linkedCapas.map((c) => c.capaNumber),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [
    enrichedList,
    quickTab,
    searchQuery,
    severityFilter,
    departmentFilter,
    picFilter,
    userNikLower,
    userNameLower,
  ]);

  const hasActiveFilters =
    quickTab !== 'ALL' ||
    searchQuery.trim() !== '' ||
    severityFilter !== 'ALL' ||
    departmentFilter !== 'ALL' ||
    picFilter !== 'ALL';

  const resetFilters = () => {
    setQuickTab('ALL');
    setSearchQuery('');
    setSeverityFilter('ALL');
    setDepartmentFilter('ALL');
    setPicFilter('ALL');
  };

  const openCentralCapa = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('navigate-to-module', { detail: { tab: 'capa' } }));
    }
  };

  const handleExportPdf = async (
    e: React.MouseEvent,
    deviation: DeviationReport,
    linkedCapas: CapaActionRecord[]
  ) => {
    e.stopPropagation();
    setPdfExportingId(deviation.id);
    setBannerError(null);
    try {
      const payload = await generateDeviationReportPdf(deviation, linkedCapas);
      downloadPdfBlob(payload.blob, payload.fileName);
    } catch (err) {
      console.error('Failed to export deviation PDF:', err);
      setBannerError(`Gagal membuat PDF untuk ${deviation.deviationNumber}.`);
    } finally {
      setPdfExportingId(null);
    }
  };

  // Render full-page workspace when a deviation is opened
  if (selectedDeviation) {
    return (
      <DeviationDetailWorkspace
        deviation={selectedDeviation}
        currentUser={currentUser}
        onBack={() => setSelectedDeviation(null)}
        onUpdated={(updated) => {
          setSelectedDeviation(updated);
          setDeviations((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
          loadData(true);
        }}
        onDeleted={(deletedId, deletedNumber) => {
          setSelectedDeviation(null);
          setDeviations((prev) => prev.filter((d) => d.id !== deletedId));
          setDeleteNotice(`Laporan deviasi ${deletedNumber} berhasil dihapus secara permanen.`);
          loadData(true);
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Summary Strip */}
      <div className="bg-white p-5 sm:p-6 rounded-xl border border-slate-200">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-orange-600 text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900">
                Pemantauan & Investigasi Deviasi CPKB
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Pantau status kajian lintas departemen, umur kasus (aging & SLA), kemajuan CAPA terpusat, dan ekspor laporan resmi CPKB.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing}
              title="Muat Ulang Data"
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Segarkan</span>
            </button>
            <button
              type="button"
              onClick={openCentralCapa}
              className="px-3.5 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Wrench className="w-3.5 h-3.5 text-slate-600" />
              <span>Buka Kontrol CAPA</span>
            </button>
            <button
              type="button"
              onClick={() => setIsCreateOpen(true)}
              className="px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Buat Laporan Deviasi</span>
            </button>
          </div>
        </div>

        {/* 5-Card Executive Monitoring Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-5 pt-5 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setQuickTab('ALL')}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              quickTab === 'ALL'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-slate-50 hover:bg-slate-100/80 border-slate-200 text-slate-900'
            }`}
          >
            <span className={`text-[11px] font-semibold block ${quickTab === 'ALL' ? 'text-slate-300' : 'text-slate-500'}`}>
              Deviasi Terbuka
            </span>
            <span className="text-xl font-bold mt-1 block tabular-nums">{stats.openCount}</span>
            <span className={`text-[11px] mt-1 block tabular-nums ${quickTab === 'ALL' ? 'text-slate-300' : 'text-slate-500'}`}>
              Dari {stats.total} total laporan
            </span>
          </button>

          <button
            type="button"
            onClick={() => setQuickTab('CRITICAL_OR_SLA')}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              quickTab === 'CRITICAL_OR_SLA'
                ? 'bg-rose-700 text-white border-rose-700'
                : stats.overdueCount > 0
                  ? 'bg-rose-50/70 hover:bg-rose-50 border-rose-200 text-rose-950'
                  : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            <span
              className={`text-[11px] font-semibold block ${
                quickTab === 'CRITICAL_OR_SLA'
                  ? 'text-rose-100'
                  : stats.overdueCount > 0
                    ? 'text-rose-700'
                    : 'text-slate-500'
              }`}
            >
              Kritis / Lewat SLA
            </span>
            <span className="text-xl font-bold mt-1 block tabular-nums">
              {stats.criticalOrOverdueCount}
            </span>
            <span
              className={`text-[11px] mt-1 block tabular-nums ${
                quickTab === 'CRITICAL_OR_SLA'
                  ? 'text-rose-100'
                  : stats.overdueCount > 0
                    ? 'text-rose-700 font-medium'
                    : 'text-slate-500'
              }`}
            >
              {stats.overdueCount > 0
                ? `${stats.overdueCount} kasus melewati SLA`
                : 'Semua kasus sesuai SLA'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setQuickTab('PENDING_REVIEW')}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              quickTab === 'PENDING_REVIEW'
                ? 'bg-blue-700 text-white border-blue-700'
                : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            <span
              className={`text-[11px] font-semibold block ${
                quickTab === 'PENDING_REVIEW' ? 'text-blue-100' : 'text-slate-500'
              }`}
            >
              Menunggu Kajian Dept
            </span>
            <span className="text-xl font-bold mt-1 block tabular-nums">
              {stats.pendingReviewCount}
            </span>
            <span
              className={`text-[11px] mt-1 block tabular-nums ${
                quickTab === 'PENDING_REVIEW'
                  ? 'text-blue-100'
                  : stats.myDeptPendingCount > 0
                    ? 'text-blue-700 font-medium'
                    : 'text-slate-500'
              }`}
            >
              {stats.myDeptPendingCount > 0
                ? `${stats.myDeptPendingCount} butuh kajian dept Anda`
                : 'Pantau kelengkapan dept'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setQuickTab('CAPA')}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              quickTab === 'CAPA'
                ? 'bg-amber-700 text-white border-amber-700'
                : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            <span
              className={`text-[11px] font-semibold block ${
                quickTab === 'CAPA' ? 'text-amber-100' : 'text-slate-500'
              }`}
            >
              Dalam Proses CAPA
            </span>
            <span className="text-xl font-bold mt-1 block tabular-nums">{stats.capaCount}</span>
            <span
              className={`text-[11px] mt-1 block tabular-nums ${
                quickTab === 'CAPA'
                  ? 'text-amber-100'
                  : stats.capaWithOverdueCount > 0
                    ? 'text-rose-700 font-medium'
                    : 'text-slate-500'
              }`}
            >
              {stats.capaWithOverdueCount > 0
                ? `${stats.capaWithOverdueCount} ada CAPA terlambat`
                : 'Eksekusi & verifikasi QA'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setQuickTab('CLOSED')}
            className={`col-span-2 lg:col-span-1 text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              quickTab === 'CLOSED'
                ? 'bg-emerald-700 text-white border-emerald-700'
                : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-900'
            }`}
          >
            <span
              className={`text-[11px] font-semibold block ${
                quickTab === 'CLOSED' ? 'text-emerald-100' : 'text-slate-500'
              }`}
            >
              Selesai (Closed)
            </span>
            <span className="text-xl font-bold mt-1 block tabular-nums">{stats.closedCount}</span>
            <span
              className={`text-[11px] mt-1 block tabular-nums ${
                quickTab === 'CLOSED' ? 'text-emerald-100' : 'text-slate-500'
              }`}
            >
              {stats.completionPct}% rasio penyelesaian
            </span>
          </button>
        </div>
      </div>

      {bannerError && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs font-medium flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{bannerError}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerError(null)}
            className="text-rose-700 hover:text-rose-900 font-semibold cursor-pointer whitespace-nowrap"
          >
            Tutup
          </button>
        </div>
      )}

      {deleteNotice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-4 py-3 rounded-xl text-xs font-medium flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{deleteNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setDeleteNotice(null)}
            className="p-1 rounded hover:bg-emerald-100 text-emerald-700 cursor-pointer shrink-0"
            title="Tutup pemberitahuan"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Monitoring Table Container */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {/* Quick Tabs + Filter Controls */}
        <div className="p-4 sm:p-5 border-b border-slate-200 space-y-3.5">
          {/* Quick Tabs */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              {(
                [
                  { key: 'ALL', label: `Semua (${stats.total})` },
                  { key: 'CRITICAL_OR_SLA', label: `Kritis & Prioritas (${stats.criticalOrOverdueCount})` },
                  { key: 'OVERDUE', label: `Lewat SLA / Terlambat (${stats.overdueCount})` },
                  { key: 'PENDING_REVIEW', label: `Menunggu Kajian (${stats.pendingReviewCount})` },
                  { key: 'CAPA', label: `Proses CAPA (${stats.capaCount})` },
                  { key: 'CLOSED', label: `Selesai (${stats.closedCount})` },
                ] as { key: QuickTabKey; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setQuickTab(tab.key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    quickTab === tab.key
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filter</span>
              </button>
            )}
          </div>

          {/* Search & Multi-Facet Filters */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari no. deviasi, topik, no. batch, material, atau PIC..."
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500 focus:bg-white text-slate-800 font-medium"
              />
            </div>

            <div className="md:col-span-2">
              <div className="relative flex items-center">
                <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
                <select
                  value={severityFilter}
                  onChange={(e) => setSeverityFilter(e.target.value as 'ALL' | DeviationSeverity)}
                  aria-label="Filter Tingkat Keparahan"
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg pl-8 pr-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500 text-slate-700 font-medium cursor-pointer"
                >
                  <option value="ALL">Semua Keparahan</option>
                  <option value="CRITICAL">Kritis (SLA 1 HK)</option>
                  <option value="MAJOR">Mayor (SLA 3 HK)</option>
                  <option value="MINOR">Minor (SLA 5 HK)</option>
                </select>
              </div>
            </div>

            <div className="md:col-span-2">
              <select
                value={departmentFilter}
                onChange={(e) => setDepartmentFilter(e.target.value)}
                aria-label="Filter Departemen"
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500 text-slate-700 font-medium cursor-pointer"
              >
                <option value="ALL">Semua Departemen</option>
                {Object.entries(DEVIATION_DEPARTMENT_LABELS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <select
                value={picFilter}
                onChange={(e) => setPicFilter(e.target.value)}
                aria-label="Filter Penanggung Jawab"
                className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-orange-500 text-slate-700 font-medium cursor-pointer"
              >
                <option value="ALL">Semua Penanggung Jawab / Tugas</option>
                <option value="MY_DEPT_PENDING">Butuh Kajian Dept Saya</option>
                <option value="MY_REPORTS">Laporan / CAPA Saya</option>
                <option value="OVERDUE_CAPA">Memiliki CAPA Terlambat</option>
                {picOptions.length > 0 && (
                  <optgroup label="Penanggung Jawab Spesifik">
                    {picOptions.map((name) => (
                      <option key={name} value={`PIC:${name}`}>
                        PIC: {name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>
        </div>

        {/* Structured Monitoring Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase font-bold text-[10px] tracking-wider">
                <th className="py-3 px-4 whitespace-nowrap">No. Deviasi & Tgl</th>
                <th className="py-3 px-4">Topik, Batch & Pelapor</th>
                <th className="py-3 px-4 min-w-[200px]">Kajian Departemen</th>
                <th className="py-3 px-4 whitespace-nowrap">Keparahan & Umur</th>
                <th className="py-3 px-4 min-w-[180px]">Progres CAPA</th>
                <th className="py-3 px-4 whitespace-nowrap">Status</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={`skeleton-${idx}`} className="animate-pulse">
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-28 bg-slate-200 rounded mb-1.5" />
                      <div className="h-2.5 w-20 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-52 bg-slate-200 rounded mb-1.5" />
                      <div className="h-2.5 w-36 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3 w-28 bg-slate-200 rounded mb-1.5" />
                      <div className="h-1.5 w-full bg-slate-100 rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3 w-20 bg-slate-200 rounded mb-1.5" />
                      <div className="h-2.5 w-24 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3 w-28 bg-slate-200 rounded mb-1.5" />
                      <div className="h-1.5 w-full bg-slate-100 rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-24 bg-slate-200 rounded" />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="h-7 w-28 bg-slate-200 rounded ml-auto" />
                    </td>
                  </tr>
                ))
              ) : filteredItems.length > 0 ? (
                filteredItems.map((item) => {
                  const {
                    deviation,
                    ageDays,
                    slaDays,
                    overdueDays,
                    reviewProgress,
                    linkedCapas,
                    verifiedCapaCount,
                    overdueCapaCount,
                    capaPics,
                    needsMyDeptReview,
                  } = item;

                  const sevStyle = SEVERITY_DISPLAY[deviation.severity] || SEVERITY_DISPLAY.MINOR;
                  const statusStyle = STATUS_DISPLAY[deviation.status] || STATUS_DISPLAY.DRAFT;
                  const reviewPct =
                    reviewProgress.totalCount > 0
                      ? Math.round((reviewProgress.completedCount / reviewProgress.totalCount) * 100)
                      : 0;
                  const capaPct =
                    linkedCapas.length > 0
                      ? Math.round((verifiedCapaCount / linkedCapas.length) * 100)
                      : 0;
                  const pendingLabels = reviewProgress.pendingDepartments.map((d) =>
                    getDeviationDepartmentLabel(d)
                  );
                  const pendingPreview =
                    pendingLabels.length > 2
                      ? `${pendingLabels.slice(0, 2).join(', ')} +${pendingLabels.length - 2}`
                      : pendingLabels.join(', ');

                  const isSlaAlert = overdueDays > 0 || overdueCapaCount > 0;
                  const remainingSla = Math.max(0, slaDays - ageDays);

                  return (
                    <tr
                      key={deviation.id}
                      onClick={() => setSelectedDeviation(deviation)}
                      className={`transition-colors cursor-pointer group ${
                        isSlaAlert
                          ? 'bg-rose-50/25 hover:bg-rose-50/50'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      {/* 1. No Deviasi & Tgl */}
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <span className="font-mono font-bold text-slate-900 group-hover:text-orange-600 transition-colors block tabular-nums">
                          {deviation.deviationNumber}
                        </span>
                        <span className="text-[11px] text-slate-500 mt-0.5 block tabular-nums">
                          {formatDateDDMMMYYYY(deviation.createdAt)}
                        </span>
                        <span className="text-[10px] font-medium text-slate-400 mt-0.5 block">
                          {DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category}
                        </span>
                      </td>

                      {/* 2. Topik, Batch & Pelapor */}
                      <td className="py-3.5 px-4 align-top max-w-xs">
                        <div className="font-semibold text-slate-900 group-hover:text-orange-700 transition-colors line-clamp-2">
                          {deviation.title}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1 space-y-0.5">
                          {(deviation.batchNumber || deviation.materialCode || deviation.materialName) && (
                            <div className="text-slate-600 font-medium truncate">
                              {deviation.batchNumber ? `Batch: ${deviation.batchNumber}` : ''}
                              {deviation.batchNumber && (deviation.materialCode || deviation.materialName)
                                ? ' · '
                                : ''}
                              {deviation.materialCode || deviation.materialName
                                ? `Mat: ${[deviation.materialCode, deviation.materialName].filter(Boolean).join(' - ')}`
                                : ''}
                            </div>
                          )}
                          <div className="truncate">
                            Pelapor: <span className="font-medium text-slate-700">{deviation.initiatorName}</span>{' '}
                            <span className="text-slate-400">
                              ({getDeviationDepartmentLabel(deviation.department)})
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* 3. Kajian Departemen */}
                      <td className="py-3.5 px-4 align-top">
                        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="font-semibold text-slate-800">
                            {reviewProgress.completedCount}/{reviewProgress.totalCount} Dept Dikaji
                          </span>
                          <span className="text-slate-500 font-medium">{reviewPct}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
                          <div
                            className={`h-full rounded-full transition-all ${
                              reviewProgress.isAllReviewed ? 'bg-emerald-500' : 'bg-blue-600'
                            }`}
                            style={{ width: `${reviewPct}%` }}
                          />
                        </div>
                        {reviewProgress.isAllReviewed ? (
                          <span className="text-[11px] text-emerald-700 font-medium flex items-center gap-1 mt-1.5">
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                            <span>Semua dept selesai mengkaji</span>
                          </span>
                        ) : (
                          <div className="mt-1.5 space-y-0.5" title={`Menunggu: ${pendingLabels.join(', ')}`}>
                            <span className="text-[11px] text-amber-700 font-medium block truncate max-w-[210px]">
                              Belum: {pendingPreview || '-'}
                            </span>
                            {needsMyDeptReview && (
                              <span className="text-[10px] font-bold text-orange-700 block">
                                Perlu kajian dept Anda
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 4. Keparahan & Aging / SLA */}
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${sevStyle.dotClass}`} />
                          <span className={`text-[11px] font-bold tracking-wide ${sevStyle.textClass}`}>
                            {sevStyle.label}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-700 font-semibold mt-1 flex items-center gap-1 tabular-nums">
                          <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>Umur: {ageDays} HK</span>
                        </div>
                        {deviation.status === 'CLOSED' ? (
                          <span className="text-[10px] text-emerald-700 font-medium mt-0.5 block tabular-nums">
                            Ditutup ({slaDays} HK SLA)
                          </span>
                        ) : overdueDays > 0 ? (
                          <span className="text-[10px] text-rose-700 font-bold mt-0.5 flex items-center gap-1 tabular-nums">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>Lewat SLA +{overdueDays} HK</span>
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-500 mt-0.5 block tabular-nums">
                            SLA {slaDays} HK (sisa {remainingSla} HK)
                          </span>
                        )}
                      </td>

                      {/* 5. Progres CAPA */}
                      <td className="py-3.5 px-4 align-top">
                        {linkedCapas.length > 0 ? (
                          <div>
                            <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                              <span className="font-semibold text-slate-800">
                                {verifiedCapaCount}/{linkedCapas.length} Terverifikasi
                              </span>
                              <span className="text-slate-500 font-medium">{capaPct}%</span>
                            </div>
                            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden mt-1">
                              <div
                                className={`h-full rounded-full transition-all ${
                                  overdueCapaCount > 0
                                    ? 'bg-rose-500'
                                    : verifiedCapaCount === linkedCapas.length
                                      ? 'bg-emerald-500'
                                      : 'bg-amber-500'
                                }`}
                                style={{ width: `${capaPct}%` }}
                              />
                            </div>
                            {overdueCapaCount > 0 ? (
                              <span className="text-[11px] text-rose-700 font-semibold flex items-center gap-1 mt-1.5 tabular-nums">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>{overdueCapaCount} CAPA terlambat</span>
                              </span>
                            ) : verifiedCapaCount === linkedCapas.length ? (
                              <span className="text-[11px] text-emerald-700 font-medium mt-1.5 block">
                                Siap verifikasi tutup
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500 mt-1.5 block truncate max-w-[190px]">
                                PIC: {capaPics.join(', ') || '-'}
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="text-[11px]">
                            <span className="text-slate-400 font-medium block">Belum ada CAPA</span>
                            {deviation.status === 'CAPA' && (
                              <span className="text-amber-700 font-semibold mt-0.5 block">
                                Perlu buat tindakan CAPA
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 6. Status */}
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className={`w-2 h-2 rounded-sm shrink-0 ${statusStyle.dotClass}`} />
                          <span className={`text-xs font-bold ${statusStyle.textClass}`}>
                            {DEVIATION_STATUS_LABELS[deviation.status] || deviation.status}
                          </span>
                        </div>
                        {deviation.closedAt && (
                          <span className="text-[10px] text-slate-400 mt-1 block tabular-nums">
                            {formatDateDDMMMYYYY(deviation.closedAt)}
                          </span>
                        )}
                      </td>

                      {/* 7. Aksi */}
                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canSupervisorEdit && deviation.status !== 'CLOSED') {
                                setEditingDeviation(deviation);
                              }
                            }}
                            disabled={!canSupervisorEdit || deviation.status === 'CLOSED'}
                            title={
                              !canSupervisorEdit
                                ? 'Edit laporan hanya aktif untuk akun Supervisor ke atas'
                                : deviation.status === 'CLOSED'
                                ? 'Laporan berstatus Closed tidak dapat diedit'
                                : 'Edit Laporan Deviasi'
                            }
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setInvestigationFormDeviation(deviation);
                            }}
                            title="Cetak Form Investigasi Lapangan (F-DQA-004-01)"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-orange-50 hover:border-orange-300 text-slate-600 hover:text-orange-700 transition-colors cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleExportPdf(e, deviation, linkedCapas)}
                            disabled={pdfExportingId === deviation.id}
                            title="Ekspor PDF Laporan Deviasi CPKB"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {pdfExportingId === deviation.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                          </button>
                          {canAdminOrManagerDelete && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setDeletingTarget({
                                  deviation,
                                  linkedCapaCount: linkedCapas.length,
                                });
                              }}
                              title="Hapus Permanen Laporan Deviasi (Khusus Admin / Manager)"
                              className="p-1.5 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 hover:border-rose-300 text-rose-600 hover:text-rose-700 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <span className="w-px h-4 bg-slate-200 mx-0.5 shrink-0" aria-hidden="true" />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedDeviation(deviation);
                            }}
                            className="px-3 py-1.5 bg-slate-900 hover:bg-orange-600 text-white rounded-lg text-[11px] font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <span>Buka Workspace</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="text-center py-12 px-4">
                    <div className="max-w-md mx-auto space-y-2.5">
                      <FileText className="w-8 h-8 text-slate-300 mx-auto" />
                      {hasActiveFilters ? (
                        <>
                          <p className="text-sm font-semibold text-slate-700">
                            Tidak ada deviasi yang sesuai dengan filter saat ini
                          </p>
                          <p className="text-xs text-slate-500">
                            Coba ubah kata kunci pencarian, departemen, atau reset filter untuk melihat seluruh laporan deviasi.
                          </p>
                          <button
                            type="button"
                            onClick={resetFilters}
                            className="mt-1 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reset Semua Filter</span>
                          </button>
                        </>
                      ) : (
                        <>
                          <p className="text-sm font-semibold text-slate-700">
                            Belum ada laporan deviasi yang tercatat
                          </p>
                          <p className="text-xs text-slate-500">
                            Buat laporan penyimpangan baru untuk memulai investigasi lintas departemen dan pemantauan CAPA.
                          </p>
                          <button
                            type="button"
                            onClick={() => setIsCreateOpen(true)}
                            className="mt-1 px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5"
                          >
                            <Plus className="w-4 h-4" />
                            <span>Buat Laporan Deviasi</span>
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Table Footer Count */}
        {!loading && enrichedList.length > 0 && (
          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
            <span>
              Menampilkan <strong className="text-slate-800">{filteredItems.length}</strong> dari{' '}
              <strong className="text-slate-800">{enrichedList.length}</strong> laporan deviasi
            </span>
            <span>
              Standar SLA CPKB: Kritis ≤ 1 HK · Mayor ≤ 3 HK · Minor ≤ 5 HK (Hari Kerja)
            </span>
          </div>
        )}
      </div>

      {/* Create Modal */}
      <DeviationCreateModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreated={(created) => {
          loadData(true);
          if (created && isDeviationV2(created)) {
            setSelectedDeviation(created);
          }
        }}
        currentUser={currentUser}
      />

      {/* Printable Field Investigation Form Modal */}
      <DeviationInvestigationFormModal
        isOpen={Boolean(investigationFormDeviation)}
        onClose={() => setInvestigationFormDeviation(null)}
        deviation={investigationFormDeviation}
        defaultInvestigator={{ name: currentUser.name, nik: currentUser.nik }}
      />

      {/* Edit Deviation Modal (Supervisor and above) */}
      <DeviationEditModal
        isOpen={Boolean(editingDeviation)}
        deviation={editingDeviation}
        onClose={() => setEditingDeviation(null)}
        currentUser={currentUser}
        onSaved={(updated) => {
          setDeviations((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
          setEditingDeviation(null);
          loadData(true);
        }}
      />

      {/* Permanent Delete Confirmation Modal (Admin & Manager only) */}
      <DeviationDeleteConfirmModal
        isOpen={Boolean(deletingTarget)}
        deviation={deletingTarget?.deviation || null}
        linkedCapaCount={deletingTarget?.linkedCapaCount || 0}
        currentUser={currentUser}
        onClose={() => setDeletingTarget(null)}
        onDeleted={(deletedId, deletedNumber) => {
          setDeviations((prev) => prev.filter((d) => d.id !== deletedId));
          setDeletingTarget(null);
          setDeleteNotice(`Laporan deviasi ${deletedNumber} berhasil dihapus secara permanen.`);
          loadData(true);
        }}
      />
    </div>
  );
};
