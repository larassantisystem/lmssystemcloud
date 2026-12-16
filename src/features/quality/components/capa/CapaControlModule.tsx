import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  RefreshCw,
  Search,
  Paperclip,
  ArrowUpRight,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../../../../core/auth/AuthContext';
import { authService } from '../../../../core/auth/authService';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { capaService, CapaActor } from '../../services/capaService';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_DEPARTMENT_LABELS,
  CAPA_SOURCE_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
  canUserVerifyCapa,
  getCapaOverdueDays,
  isCapaOverdue,
} from '../../types/capaTypes';
import { CapaCreateModal } from './CapaCreateModal';
import { CapaDetailModal } from './CapaDetailModal';

type CapaActionTab = 'CORRECTIVE' | 'PREVENTIVE';

type CapaFilterTab =
  | 'ALL'
  | 'MINE'
  | 'OVERDUE'
  | 'WAITING_QA'
  | 'VERIFIED';

export interface CapaFocusTarget {
  capaId?: string;
  capaNumber?: string;
  requestedAt?: number;
}

interface CapaControlModuleProps {
  currentUser?: CapaActor;
  onNavigateSource?: (sourceType: 'DEVIATION' | 'COMPLAINT') => void;
  focusCapaTarget?: CapaFocusTarget | null;
  onFocusCapaHandled?: () => void;
}

export const CapaControlModule: React.FC<CapaControlModuleProps> = ({
  currentUser: propUser,
  onNavigateSource,
  focusCapaTarget,
  onFocusCapaHandled,
}) => {
  const { user: authUser } = useAuth();
  const activeUser: CapaActor = propUser ||
    authUser ||
    authService.getCurrentUser() || {
      nik: 'USER',
      name: 'User CPKB',
      role: 'staff',
      department: 'production',
    };

  const [capas, setCapas] = useState<CapaActionRecord[]>(() => capaService.getLocalCapas());
  const [loading, setLoading] = useState<boolean>(capaService.getLocalCapas().length === 0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionTypeTab, setActionTypeTab] = useState<CapaActionTab>('CORRECTIVE');
  const [filterTab, setFilterTab] = useState<CapaFilterTab>('ALL');
  const [deptFilter, setDeptFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedCapa, setSelectedCapa] = useState<CapaActionRecord | null>(null);

  const [pendingFocus, setPendingFocus] = useState<CapaFocusTarget | null>(focusCapaTarget || null);
  const refreshedForFocusRef = React.useRef<string | null>(null);

  const loadData = async (forceRefresh = false) => {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await capaService.getCapas(forceRefresh);
      setCapas(list);
      setSelectedCapa((prev) => {
        if (!prev) {
          try {
            const savedId = typeof window !== 'undefined' ? localStorage.getItem('lms_selected_capa_id') : null;
            if (savedId) {
              const matched = list.find((c) => c.id === savedId);
              if (matched) return matched;
            }
          } catch {}
          return null;
        }
        return list.find((c) => c.id === prev.id) || prev;
      });
    } catch (err: any) {
      setLoadError(err?.message || 'Gagal memuat daftar CAPA dari database.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    try {
      if (selectedCapa?.id) {
        localStorage.setItem('lms_selected_capa_id', selectedCapa.id);
      } else {
        localStorage.removeItem('lms_selected_capa_id');
      }
    } catch {}
  }, [selectedCapa?.id]);

  useEffect(() => {
    loadData();
    const handleEvent = () => {
      loadData(true);
    };
    const handleDirectNavigate = (e: Event) => {
      const custom = e as CustomEvent<{ tab?: string; capaId?: string; capaNumber?: string }>;
      if (custom.detail?.capaId || custom.detail?.capaNumber) {
        refreshedForFocusRef.current = null;
        setPendingFocus({
          capaId: custom.detail.capaId,
          capaNumber: custom.detail.capaNumber,
          requestedAt: Date.now(),
        });
      }
    };
    window.addEventListener('capa_actions_updated', handleEvent);
    window.addEventListener('navigate-to-module', handleDirectNavigate);
    return () => {
      window.removeEventListener('capa_actions_updated', handleEvent);
      window.removeEventListener('navigate-to-module', handleDirectNavigate);
    };
  }, []);

  useEffect(() => {
    if (focusCapaTarget && (focusCapaTarget.capaId || focusCapaTarget.capaNumber)) {
      refreshedForFocusRef.current = null;
      setPendingFocus(focusCapaTarget);
    }
  }, [focusCapaTarget?.capaId, focusCapaTarget?.capaNumber, focusCapaTarget?.requestedAt]);

  useEffect(() => {
    if (!pendingFocus) return;

    const targetNumber = pendingFocus.capaNumber?.trim();
    const targetId = pendingFocus.capaId?.trim();
    const focusKey = `${targetId || ''}:${targetNumber || ''}:${pendingFocus.requestedAt || 0}`;

    setFilterTab('ALL');
    setDeptFilter('ALL');
    if (targetNumber) {
      setSearchQuery(targetNumber);
    }

    const match = capas.find(
      (c) =>
        (targetId && c.id === targetId) ||
        (targetNumber && c.capaNumber.toLowerCase() === targetNumber.toLowerCase())
    );

    if (match) {
      setActionTypeTab(match.actionType === 'PREVENTIVE' ? 'PREVENTIVE' : 'CORRECTIVE');
      setSelectedCapa(match);
      setPendingFocus(null);
      onFocusCapaHandled?.();
      return;
    }

    if (!loading && refreshedForFocusRef.current !== focusKey) {
      refreshedForFocusRef.current = focusKey;
      loadData(true);
    } else if (!loading && refreshedForFocusRef.current === focusKey) {
      setPendingFocus(null);
      onFocusCapaHandled?.();
    }
  }, [pendingFocus, capas, loading]);

  const isMyTask = (c: CapaActionRecord) => {
    if (activeUser.nik && c.assigneeNik && activeUser.nik.toLowerCase() === c.assigneeNik.toLowerCase()) {
      return true;
    }
    if (activeUser.department && c.department === activeUser.department && c.status !== 'VERIFIED') {
      return true;
    }
    return false;
  };

  const tabCounts = useMemo(() => {
    const caItems = capas.filter((c) => c.actionType === 'CORRECTIVE');
    const paItems = capas.filter((c) => c.actionType === 'PREVENTIVE');
    return {
      caTotal: caItems.length,
      caActive: caItems.filter((c) => c.status !== 'VERIFIED').length,
      paTotal: paItems.length,
      paActive: paItems.filter((c) => c.status !== 'VERIFIED').length,
    };
  }, [capas]);

  const scopedCapas = useMemo(
    () => capas.filter((c) => c.actionType === actionTypeTab),
    [capas, actionTypeTab]
  );

  const stats = useMemo(() => {
    const active = scopedCapas.filter((c) => c.status !== 'VERIFIED');
    const mine = active.filter((c) => isMyTask(c));
    const overdue = active.filter((c) => isCapaOverdue(c));
    const waitingQa = scopedCapas.filter((c) => c.status === 'COMPLETED');
    const verified = scopedCapas.filter((c) => c.status === 'VERIFIED');
    return {
      totalActive: active.length,
      mine: mine.length,
      overdue: overdue.length,
      waitingQa: waitingQa.length,
      verified: verified.length,
      all: scopedCapas.length,
    };
  }, [scopedCapas, activeUser.nik, activeUser.department]);

  const filteredCapas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedCapas
      .filter((c) => {
        if (filterTab === 'MINE' && (!isMyTask(c) || c.status === 'VERIFIED')) return false;
        if (filterTab === 'OVERDUE' && !isCapaOverdue(c)) return false;
        if (filterTab === 'WAITING_QA' && c.status !== 'COMPLETED') return false;
        if (filterTab === 'VERIFIED' && c.status !== 'VERIFIED') return false;

        if (deptFilter !== 'ALL' && c.department !== deptFilter) return false;

        if (q) {
          const hay = [
            c.capaNumber,
            c.title,
            c.description,
            c.sourceNumber || '',
            c.sourceTitle || '',
            c.assigneeName,
            c.assigneeNik,
            c.department,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }

        return true;
      })
      .sort((a, b) => {
        // Overdue non-verified first, then earliest dueDate, then VERIFIED at bottom
        if (a.status === 'VERIFIED' && b.status !== 'VERIFIED') return 1;
        if (a.status !== 'VERIFIED' && b.status === 'VERIFIED') return -1;
        const aOver = getCapaOverdueDays(a);
        const bOver = getCapaOverdueDays(b);
        if (aOver !== bOver) return bOver - aOver;
        return (a.dueDate || '').localeCompare(b.dueDate || '');
      });
  }, [scopedCapas, filterTab, deptFilter, searchQuery]);

  const handleNavigateOrigin = (sourceType: 'DEVIATION' | 'COMPLAINT') => {
    if (onNavigateSource) {
      onNavigateSource(sourceType);
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('navigate-to-module', {
          detail: { tab: sourceType === 'DEVIATION' ? 'deviations' : 'complaints' },
        })
      );
    }
  };

  const canCreateDirect =
    canUserVerifyCapa(activeUser) || activeUser.role === 'manager' || activeUser.role === 'supervisor';

  return (
    <div className="space-y-5">
      {/* Header Surface */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              Pusat Kontrol CAPA (Corrective & Preventive Action)
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Daftar terpusat seluruh tindakan perbaikan dan pencegahan dari Deviasi Mutu, Keluhan Pelanggan, dan Audit QA.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => loadData(true)}
              title="Muat Ulang Data CAPA"
              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {canCreateDirect && (
              <button
                type="button"
                onClick={() => setIsCreateOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>{actionTypeTab === 'CORRECTIVE' ? 'Tambah CA' : 'Tambah PA'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Primary Split Tabs: Corrective Action (CA) vs Preventive Action (PA) */}
        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200"
            role="tablist"
            aria-label="Pemisahan Tab CA dan PA"
          >
            <button
              type="button"
              role="tab"
              aria-selected={actionTypeTab === 'CORRECTIVE'}
              onClick={() => {
                setActionTypeTab('CORRECTIVE');
                setFilterTab('ALL');
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                actionTypeTab === 'CORRECTIVE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Corrective Action (CA) · {tabCounts.caTotal}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={actionTypeTab === 'PREVENTIVE'}
              onClick={() => {
                setActionTypeTab('PREVENTIVE');
                setFilterTab('ALL');
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                actionTypeTab === 'PREVENTIVE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Preventive Action (PA) · {tabCounts.paTotal}
            </button>
          </div>
          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
            {actionTypeTab === 'CORRECTIVE'
              ? `${tabCounts.caActive} CA aktif berjalan`
              : `${tabCounts.paActive} PA aktif berjalan`}
          </div>
        </div>

        {/* 4 Concise KPI Counters */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-4">
          <button
            type="button"
            onClick={() => setFilterTab('ALL')}
            className="text-left p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-slate-50/60 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500">
              {actionTypeTab === 'CORRECTIVE' ? 'CA Aktif Berjalan' : 'PA Aktif Berjalan'}
            </div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{stats.totalActive}</div>
            <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              {stats.verified} sudah terverifikasi
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterTab('MINE')}
            className="text-left p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-slate-50/60 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500">Tugas Saya / Divisi</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{stats.mine}</div>
            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
              {CAPA_DEPARTMENT_LABELS[activeUser.department || ''] || activeUser.name}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterTab('OVERDUE')}
            className={`text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
              stats.overdue > 0
                ? 'border-red-200 bg-red-50/50 hover:border-red-300'
                : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
            }`}
          >
            <div className={`text-[11px] font-medium ${stats.overdue > 0 ? 'text-red-700' : 'text-slate-500'}`}>
              Melewati Tenggat (Overdue)
            </div>
            <div className={`text-2xl font-bold mt-1 tabular-nums ${stats.overdue > 0 ? 'text-red-600' : 'text-slate-900'}`}>
              {stats.overdue}
            </div>
            <div className={`text-[11px] mt-0.5 ${stats.overdue > 0 ? 'text-red-600 font-medium' : 'text-slate-500'}`}>
              {stats.overdue > 0 ? 'Perlu eskalasi & tindak lanjut segera' : 'Tidak ada item terlambat'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setFilterTab('WAITING_QA')}
            className="text-left p-3.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-slate-50/60 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-medium text-slate-500">Menunggu Verifikasi QA</div>
            <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">{stats.waitingQa}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Siap diperiksa efektivitas oleh QA/QM
            </div>
          </button>
        </div>
      </div>

      {/* Main Control Table */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        {/* Filter Tabs & Controls */}
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(
              [
                { id: 'ALL', label: `Semua ${actionTypeTab === 'CORRECTIVE' ? 'CA' : 'PA'} (${stats.all})` },
                { id: 'MINE', label: `Tugas Saya (${stats.mine})` },
                { id: 'OVERDUE', label: `Terlambat (${stats.overdue})` },
                { id: 'WAITING_QA', label: `Verifikasi QA (${stats.waitingQa})` },
                { id: 'VERIFIED', label: `Selesai (${stats.verified})` },
              ] as { id: CapaFilterTab; label: string }[]
            ).map((t) => {
              const active = filterTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setFilterTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                    active
                      ? t.id === 'OVERDUE'
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari No. CAPA, judul tindakan, PIC, atau nomor sumber..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-slate-400 text-slate-800"
              />
            </div>

            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg font-medium text-slate-700"
            >
              <option value="ALL">Semua Departemen PIC</option>
              {Object.entries(CAPA_DEPARTMENT_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Table Body */}
        {loadError ? (
          <div className="p-8 text-center text-xs text-red-700 space-y-2">
            <AlertTriangle className="w-6 h-6 mx-auto text-red-600" />
            <p className="font-semibold">{loadError}</p>
            <button
              type="button"
              onClick={() => loadData(true)}
              className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 font-semibold cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        ) : loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-12 rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : filteredCapas.length === 0 ? (
          <div className="p-12 text-center space-y-2 text-xs text-slate-500">
            <CheckCircle2 className="w-7 h-7 mx-auto text-slate-300" />
            <p className="font-semibold text-slate-700">
              Tidak ada item{' '}
              {actionTypeTab === 'CORRECTIVE' ? 'Corrective Action (CA)' : 'Preventive Action (PA)'}{' '}
              pada filter ini
            </p>
            <p className="text-slate-400">
              Item {actionTypeTab === 'CORRECTIVE' ? 'CA' : 'PA'} otomatis muncul saat ditambahkan dari Pelaporan Deviasi, Investigasi Keluhan, atau tombol{' '}
              {actionTypeTab === 'CORRECTIVE' ? 'Tambah CA' : 'Tambah PA'}.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 text-[11px] font-semibold">
                  <th className="py-3 px-4">No. CAPA & Jenis</th>
                  <th className="py-3 px-4">Tindakan & Sumber</th>
                  <th className="py-3 px-4">PIC & Departemen</th>
                  <th className="py-3 px-4">Target Selesai</th>
                  <th className="py-3 px-4">Lampiran</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCapas.map((capa) => {
                  const overdueDays = getCapaOverdueDays(capa);
                  return (
                    <tr
                      key={capa.id}
                      onClick={() => setSelectedCapa(capa)}
                      className="hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4 align-top">
                        <div className="font-mono font-bold text-slate-900">{capa.capaNumber}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          <span className={capa.actionType === 'CORRECTIVE' ? 'text-blue-700 font-medium' : 'text-indigo-700 font-medium'}>
                            {capa.actionType === 'CORRECTIVE' ? 'Corrective' : 'Preventive'}
                          </span>
                          {' · '}
                          <span
                            className={
                              capa.severity === 'CRITICAL'
                                ? 'text-red-600 font-semibold'
                                : capa.severity === 'MAJOR'
                                ? 'text-amber-700 font-medium'
                                : 'text-slate-600'
                            }
                          >
                            {capa.severity}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top max-w-sm">
                        <div className="font-semibold text-slate-900 line-clamp-2">{capa.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1">
                          <span>{CAPA_SOURCE_LABELS[capa.sourceType]}</span>
                          {capa.sourceNumber && (
                            <>
                              <span>·</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (capa.sourceType === 'DEVIATION' || capa.sourceType === 'COMPLAINT') {
                                    handleNavigateOrigin(capa.sourceType);
                                  }
                                }}
                                className="font-mono text-slate-700 hover:text-blue-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <span>{capa.sourceNumber}</span>
                                <ArrowUpRight className="w-2.5 h-2.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top">
                        <div className="font-semibold text-slate-800">{capa.assigneeName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {CAPA_DEPARTMENT_LABELS[capa.department] || capa.department}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div
                          className={`font-mono font-semibold tabular-nums ${
                            overdueDays > 0 ? 'text-red-600' : 'text-slate-800'
                          }`}
                        >
                          {formatDateDDMMMYYYY(capa.dueDate)}
                        </div>
                        {overdueDays > 0 && (
                          <div className="text-[11px] font-bold text-red-600 mt-0.5 tabular-nums">
                            Terlambat {overdueDays} hari
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-slate-600 tabular-nums">
                          <Paperclip className="w-3.5 h-3.5 text-slate-400" />
                          <span>{capa.evidenceFiles.length} file</span>
                        </span>
                      </td>

                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              capa.status === 'VERIFIED'
                                ? 'bg-emerald-600'
                                : capa.status === 'COMPLETED'
                                ? 'bg-blue-600'
                                : capa.status === 'IN_PROGRESS'
                                ? 'bg-amber-500'
                                : 'bg-slate-400'
                            }`}
                          />
                          <span>{CAPA_STATUS_LABELS[capa.status]}</span>
                        </span>
                      </td>

                      <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCapa(capa);
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-900 hover:text-white hover:border-slate-900 text-slate-700 font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {capa.status === 'COMPLETED' && canUserVerifyCapa(activeUser)
                            ? 'Verifikasi'
                            : capa.status === 'VERIFIED'
                            ? 'Detail'
                            : 'Kelola'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create & Detail Modals */}
      <CapaCreateModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        onCreated={(created) => {
          setActionTypeTab(created.actionType === 'PREVENTIVE' ? 'PREVENTIVE' : 'CORRECTIVE');
          loadData(true);
        }}
        currentUser={activeUser}
        defaultActionType={actionTypeTab}
      />

      <CapaDetailModal
        isOpen={Boolean(selectedCapa)}
        onClose={() => setSelectedCapa(null)}
        capa={selectedCapa}
        currentUser={activeUser}
        onUpdated={(updated) => {
          setSelectedCapa(updated);
          setCapas((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
        }}
        onDeleted={(deletedId) => {
          setSelectedCapa(null);
          setCapas((prev) => prev.filter((c) => c.id !== deletedId));
        }}
        onNavigateSource={handleNavigateOrigin}
      />
    </div>
  );
};
