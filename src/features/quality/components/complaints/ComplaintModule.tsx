import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  MessageSquareWarning,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  COMPLAINT_CHANNEL_LABELS,
  COMPLAINT_CUSTOMER_TYPE_LABELS,
  COMPLAINT_STATUS_LABELS,
  ComplaintSeverity,
  ComplaintStatus,
  QualityComplaintRecord,
  isComplaintOverdue,
} from '../../types/complaintTypes';
import {
  isAdminOrManagerRole,
  isSupervisorOrAboveRole,
} from '../../types/deviationTypes';
import { complaintService } from '../../services/complaintService';
import { ComplaintCreateModal } from './ComplaintCreateModal';
import { ComplaintEditModal } from './ComplaintEditModal';
import { ComplaintInvestigationFormModal } from './ComplaintInvestigationFormModal';
import { ComplaintDeleteConfirmModal } from './ComplaintDeleteConfirmModal';
import { ComplaintDetailWorkspace } from './ComplaintDetailWorkspace';
import { UserProfile } from '../../../../types';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { capaService } from '../../services/capaService';
import { CapaActionRecord, getCapaOverdueDays } from '../../types/capaTypes';
import {
  downloadPdfBlob,
  generateComplaintReportPdf,
} from '../../../../core/google/officialReportPdfService';

interface ComplaintModuleProps {
  currentUser: UserProfile;
  embeddedInQuality?: boolean;
}

type StatusGroupFilter =
  | 'ALL'
  | 'NEW_AND_QA'
  | 'CONTAINMENT'
  | 'INITIAL_ANALYSIS'
  | 'INVESTIGATION'
  | 'CAPA_FLOW'
  | 'EFFECTIVENESS'
  | 'CLOSED';

export const ComplaintModule: React.FC<ComplaintModuleProps> = ({
  currentUser,
  embeddedInQuality = false,
}) => {
  const [complaints, setComplaints] = useState<QualityComplaintRecord[]>([]);
  const [complaintCapas, setComplaintCapas] = useState<CapaActionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusGroupFilter>('ALL');
  const [riskFilter, setRiskFilter] = useState<'ALL' | ComplaintSeverity>('ALL');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedComplaint, setSelectedComplaint] = useState<QualityComplaintRecord | null>(null);
  const [editingComplaint, setEditingComplaint] = useState<QualityComplaintRecord | null>(null);
  const [investigationFormComplaint, setInvestigationFormComplaint] = useState<QualityComplaintRecord | null>(null);
  const [deletingTarget, setDeletingTarget] = useState<{
    complaint: QualityComplaintRecord;
    linkedCapaCount: number;
  } | null>(null);
  const [pdfExportingId, setPdfExportingId] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);

  const loadData = async (force = false) => {
    setLoading(true);
    try {
      const [list, allCapas] = await Promise.all([
        complaintService.getComplaints(force),
        capaService.getCapas(force).catch(() => []),
      ]);
      setComplaints(list);
      setComplaintCapas(allCapas.filter((c) => c.sourceType === 'COMPLAINT'));

      setSelectedComplaint((prev) => {
        if (!prev) {
          try {
            const savedId = typeof window !== 'undefined' ? localStorage.getItem('lms_selected_complaint_id') : null;
            if (savedId) {
              const matched = list.find((c) => c.id === savedId);
              if (matched) return matched;
            }
          } catch {}
          return null;
        }
        return list.find((c) => c.id === prev.id) || prev;
      });
    } catch (err) {
      console.warn('[ComplaintModule] Failed loading complaints:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    try {
      if (selectedComplaint?.id) {
        localStorage.setItem('lms_selected_complaint_id', selectedComplaint.id);
      } else {
        localStorage.removeItem('lms_selected_complaint_id');
      }
    } catch {}
  }, [selectedComplaint?.id]);

  useEffect(() => {
    loadData();
    const onCapaUpdated = () => loadData(true);
    window.addEventListener('capa_actions_updated', onCapaUpdated);
    return () => window.removeEventListener('capa_actions_updated', onCapaUpdated);
  }, []);

  // Dashboard 1: Status Kasus Utama
  const caseStats = useMemo(() => {
    const active = complaints.filter((c) => c.status !== 'CLOSED' && c.status !== 'REJECTED');
    const newOrQa = active.filter((c) => c.status === 'NEW_COMPLAINT' || c.status === 'QA_ASSESSMENT');
    const investigation = active.filter(
      (c) =>
        c.status === 'CONTAINMENT' ||
        c.status === 'INITIAL_ANALYSIS' ||
        c.status === 'INVESTIGATION'
    );
    const capaOrEff = active.filter(
      (c) =>
        c.status === 'ROOT_CAUSE_CAPA' ||
        c.status === 'CAPA_IMPLEMENTATION' ||
        c.status === 'EFFECTIVENESS_VERIFICATION'
    );
    const overdue = active.filter((c) => isComplaintOverdue(c));
    return {
      active: active.length,
      newOrQa: newOrQa.length,
      investigation: investigation.length,
      capaOrEff: capaOrEff.length,
      overdue: overdue.length,
    };
  }, [complaints]);

  // Dashboard 2: Tugas Investigasi Departemen (independen)
  const taskStats = useMemo(() => {
    const allTasks = complaints
      .filter((c) => c.status !== 'CLOSED' && c.status !== 'REJECTED')
      .flatMap((c) => c.investigation.investigationTasks || []);
    return {
      total: allTasks.length,
      running: allTasks.filter((t) => t.status === 'ASSIGNED' || t.status === 'IN_PROGRESS').length,
      submitted: allTasks.filter((t) => t.status === 'SUBMITTED').length,
      returned: allTasks.filter((t) => t.status === 'RETURNED').length,
      approved: allTasks.filter((t) => t.status === 'APPROVED').length,
    };
  }, [complaints]);

  // Dashboard 3: Tindakan CAPA Keluhan (independen)
  const capaStats = useMemo(() => {
    const activeCapas = complaintCapas.filter((c) => c.status !== 'VERIFIED');
    return {
      total: complaintCapas.length,
      inProgress: activeCapas.filter((c) => c.status === 'OPEN' || c.status === 'IN_PROGRESS').length,
      waitingQa: activeCapas.filter((c) => c.status === 'COMPLETED').length,
      verified: complaintCapas.filter((c) => c.status === 'VERIFIED').length,
      overdue: activeCapas.filter((c) => getCapaOverdueDays(c) > 0).length,
    };
  }, [complaintCapas]);

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter === 'NEW_AND_QA' && c.status !== 'NEW_COMPLAINT' && c.status !== 'QA_ASSESSMENT') {
        return false;
      }
      if (statusFilter === 'CONTAINMENT' && c.status !== 'CONTAINMENT') return false;
      if (statusFilter === 'INITIAL_ANALYSIS' && c.status !== 'INITIAL_ANALYSIS') return false;
      if (statusFilter === 'INVESTIGATION' && c.status !== 'INVESTIGATION') return false;
      if (
        statusFilter === 'CAPA_FLOW' &&
        c.status !== 'ROOT_CAUSE_CAPA' &&
        c.status !== 'CAPA_IMPLEMENTATION'
      ) {
        return false;
      }
      if (statusFilter === 'EFFECTIVENESS' && c.status !== 'EFFECTIVENESS_VERIFICATION') {
        return false;
      }
      if (statusFilter === 'CLOSED' && c.status !== 'CLOSED' && c.status !== 'REJECTED') {
        return false;
      }
      if (riskFilter !== 'ALL' && c.severity !== riskFilter) return false;

      if (!q) return true;
      return (
        c.complaintNumber.toLowerCase().includes(q) ||
        c.customerName.toLowerCase().includes(q) ||
        c.contactPerson.toLowerCase().includes(q) ||
        c.productName.toLowerCase().includes(q) ||
        c.batchNumber.toLowerCase().includes(q) ||
        c.complaintCategory.toLowerCase().includes(q) ||
        (c.productCode || '').toLowerCase().includes(q)
      );
    });
  }, [complaints, statusFilter, riskFilter, searchQuery]);

  const canRegister =
    currentUser.role === 'admin' ||
    ['sales', 'quality', 'management'].includes(currentUser.department);
  const canSupervisorEdit = isSupervisorOrAboveRole(currentUser.role);
  const canAdminOrManagerDelete = isAdminOrManagerRole(currentUser.role);

  const handleExportPdf = async (
    e: React.MouseEvent,
    complaint: QualityComplaintRecord,
    linkedCapas: CapaActionRecord[]
  ) => {
    e.stopPropagation();
    setPdfExportingId(complaint.id);
    setBannerError(null);
    try {
      const payload = await generateComplaintReportPdf(complaint, undefined, linkedCapas);
      downloadPdfBlob(payload.blob, payload.fileName);
    } catch (err) {
      console.error('Failed to export complaint PDF:', err);
      setBannerError(`Gagal membuat PDF untuk ${complaint.complaintNumber}.`);
    } finally {
      setPdfExportingId(null);
    }
  };

  if (selectedComplaint) {
    return (
      <ComplaintDetailWorkspace
        complaint={selectedComplaint}
        currentUser={currentUser}
        onBack={() => setSelectedComplaint(null)}
        onUpdated={(updated) => {
          setComplaints((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
          setSelectedComplaint(updated);
        }}
        onDeleted={(deletedId, deletedNumber) => {
          setSelectedComplaint(null);
          setComplaints((prev) => prev.filter((c) => c.id !== deletedId));
          setDeleteNotice(`Laporan keluhan ${deletedNumber} berhasil dihapus secara permanen.`);
          loadData(true);
        }}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            {!embeddedInQuality && (
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <MessageSquareWarning className="w-5 h-5" />
              </div>
            )}
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                Complaint Handling CPKB (11 Tahap)
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Pemantauan terpisah untuk status kasus utama, penugasan investigasi departemen, dan implementasi CAPA.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => loadData(true)}
              title="Muat ulang data keluhan"
              className="p-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-600 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            {canRegister && (
              <button
                type="button"
                onClick={() => setIsCreateOpen(true)}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Catat Keluhan Baru</span>
              </button>
            )}
          </div>
        </div>

        {/* 3 Separate Monitoring Dashboards */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-4 border-t border-slate-200">
          {/* Panel 1: Status Kasus Utama */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Status Kasus Utama</span>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {caseStats.active} Aktif
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div>
                <div className="text-[11px] text-slate-500">Baru / QA</div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                  {caseStats.newOrQa}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Investigasi</div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                  {caseStats.investigation}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">CAPA / Eff</div>
                <div className="text-base font-bold font-mono tabular-nums text-amber-700">
                  {caseStats.capaOrEff}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Lewat SLA</div>
                <div className="text-base font-bold font-mono tabular-nums text-red-700">
                  {caseStats.overdue}
                </div>
              </div>
            </div>
          </div>

          {/* Panel 2: Tugas Investigasi Departemen */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Tugas Investigasi Departemen</span>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {taskStats.total} Tugas Aktif
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div>
                <div className="text-[11px] text-slate-500">Berjalan</div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                  {taskStats.running}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Review QA</div>
                <div className="text-base font-bold font-mono tabular-nums text-amber-700">
                  {taskStats.submitted}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Revisi</div>
                <div className="text-base font-bold font-mono tabular-nums text-red-700">
                  {taskStats.returned}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Disetujui</div>
                <div className="text-base font-bold font-mono tabular-nums text-emerald-700">
                  {taskStats.approved}
                </div>
              </div>
            </div>
          </div>

          {/* Panel 3: Tindakan CAPA Keluhan */}
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">Progres CAPA Keluhan</span>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {capaStats.total} Total CAPA
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div>
                <div className="text-[11px] text-slate-500">Berjalan</div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                  {capaStats.inProgress}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Cek QA</div>
                <div className="text-base font-bold font-mono tabular-nums text-amber-700">
                  {capaStats.waitingQa}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Terverifikasi</div>
                <div className="text-base font-bold font-mono tabular-nums text-emerald-700">
                  {capaStats.verified}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Terlambat</div>
                <div className="text-base font-bold font-mono tabular-nums text-red-700">
                  {capaStats.overdue}
                </div>
              </div>
            </div>
          </div>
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

      {/* Filters & Concise Main List */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'ALL', label: 'Semua' },
                { id: 'NEW_AND_QA', label: 'New & QA' },
                { id: 'CONTAINMENT', label: 'Containment' },
                { id: 'INITIAL_ANALYSIS', label: 'Analisa Awal' },
                { id: 'INVESTIGATION', label: 'Investigasi' },
                { id: 'CAPA_FLOW', label: 'RCA & CAPA' },
                { id: 'EFFECTIVENESS', label: 'Efektivitas' },
                { id: 'CLOSED', label: 'Selesai' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <select
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value as any)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="ALL">Semua Risiko</option>
              <option value="MINOR">Minor</option>
              <option value="MAJOR">Major</option>
              <option value="CRITICAL">Critical / KTD</option>
            </select>

            <div className="relative sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari No. Komplain, Pelanggan, Batch..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>
        </div>

        {/* Concise List Table (No. Komplain & Identitas Utama) */}
        <div className="border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3.5">No. Komplain & Tgl Terima</th>
                <th className="py-2.5 px-3.5">Identitas Pelanggan</th>
                <th className="py-2.5 px-3.5">Produk & Batch Terdampak</th>
                <th className="py-2.5 px-3.5">Kategori & Risiko</th>
                <th className="py-2.5 px-3.5">Status Kasus Utama</th>
                <th className="py-2.5 px-3.5">SLA</th>
                <th className="py-2.5 px-3.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {loading && complaints.length === 0 ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="h-11">
                    <td className="px-3.5 py-2.5" colSpan={7}>
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : filteredComplaints.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center space-y-3">
                    <div className="text-sm font-semibold text-slate-800">
                      {complaints.length === 0
                        ? 'Belum ada keluhan pelanggan pada alur 10 tahap baru'
                        : 'Tidak ada keluhan yang cocok dengan filter'}
                    </div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Mulai catat keluhan baru melalui formulir 3 tab (Pelanggan, Produk, dan Bukti Keluhan) untuk memantau progres 11 langkah CPKB.
                    </p>
                    {canRegister && complaints.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setIsCreateOpen(true)}
                        className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Catat Keluhan Pertama</span>
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                filteredComplaints.map((cp) => {
                  const overdue = isComplaintOverdue(cp);
                  const tasks = cp.investigation.investigationTasks || [];
                  const approvedTasks = tasks.filter((t) => t.status === 'APPROVED').length;
                  const relatedCapas = complaintCapas.filter((ca) => ca.sourceId === cp.id);
                  const verifiedCapas = relatedCapas.filter((ca) => ca.status === 'VERIFIED').length;

                  return (
                    <tr
                      key={cp.id}
                      onClick={() => setSelectedComplaint(cp)}
                      className="hover:bg-slate-50 transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-900 tabular-nums">
                          {cp.complaintNumber}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {formatDateDDMMMYYYY(cp.receivedDate || cp.createdAt)}
                        </div>
                      </td>

                      <td className="py-2.5 px-3.5">
                        <div className="font-semibold text-slate-900 truncate max-w-[200px]">
                          {cp.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {COMPLAINT_CUSTOMER_TYPE_LABELS[cp.customerType]} · {COMPLAINT_CHANNEL_LABELS[cp.complaintChannel]}
                        </div>
                      </td>

                      <td className="py-2.5 px-3.5">
                        <div className="font-medium text-slate-900 truncate max-w-[220px]">
                          {cp.productName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono truncate max-w-[220px]">
                          {cp.affectedBatches.length > 0
                            ? `${cp.affectedBatches.length} Batch (${cp.batchNumber || '-'})`
                            : 'Batch: -'}
                        </div>
                      </td>

                      <td className="py-2.5 px-3.5">
                        <div className="text-slate-800 truncate max-w-[180px]">
                          {cp.complaintCategory}
                        </div>
                        <div
                          className={`text-[11px] font-semibold ${
                            cp.severity === 'CRITICAL'
                              ? 'text-red-700'
                              : cp.severity === 'MAJOR'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          Risiko {cp.severity}
                        </div>
                      </td>

                      <td className="py-2.5 px-3.5">
                        <div
                          className={`font-semibold ${
                            cp.status === 'CLOSED'
                              ? 'text-emerald-700'
                              : cp.status === 'REJECTED'
                              ? 'text-slate-500'
                              : overdue || cp.severity === 'CRITICAL'
                              ? 'text-red-700'
                              : 'text-slate-900'
                          }`}
                        >
                          {COMPLAINT_STATUS_LABELS[cp.status]}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500">
                          {tasks.length > 0 ? `${approvedTasks}/${tasks.length} Tugas` : '0 Tugas'} ·{' '}
                          {relatedCapas.length > 0 ? `${verifiedCapas}/${relatedCapas.length} CAPA` : '0 CAPA'}
                        </div>
                      </td>

                      <td className="py-2.5 px-3.5 whitespace-nowrap">
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            cp.status === 'CLOSED' || cp.status === 'REJECTED'
                              ? 'text-slate-400'
                              : overdue
                              ? 'text-red-700 font-bold'
                              : 'text-slate-600'
                          }`}
                        >
                          {cp.status === 'CLOSED'
                            ? 'Selesai'
                            : cp.status === 'REJECTED'
                            ? 'Ditutup'
                            : overdue
                            ? 'Lewat SLA'
                            : formatDateDDMMMYYYY(cp.slaDueAt)}
                        </span>
                      </td>

                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (canSupervisorEdit && cp.status !== 'CLOSED' && cp.status !== 'REJECTED') {
                                setEditingComplaint(cp);
                              }
                            }}
                            disabled={!canSupervisorEdit || cp.status === 'CLOSED' || cp.status === 'REJECTED'}
                            title={
                              !canSupervisorEdit
                                ? 'Edit keluhan hanya aktif untuk akun Supervisor ke atas'
                                : cp.status === 'CLOSED' || cp.status === 'REJECTED'
                                ? 'Keluhan berstatus Closed / Rejected tidak dapat diedit'
                                : 'Edit Data Keluhan'
                            }
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-white"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setInvestigationFormComplaint(cp);
                            }}
                            title="Cetak Form Investigasi Keluhan (F-DQA-005-01)"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-orange-50 hover:border-orange-300 text-slate-600 hover:text-orange-700 transition-colors cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={(e) => handleExportPdf(e, cp, relatedCapas)}
                            disabled={pdfExportingId === cp.id}
                            title="Ekspor PDF Laporan Keluhan CPKB"
                            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {pdfExportingId === cp.id ? (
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
                                  complaint: cp,
                                  linkedCapaCount: relatedCapas.length,
                                });
                              }}
                              title="Hapus Permanen Laporan Keluhan (Khusus Admin / Manager)"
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
                              setSelectedComplaint(cp);
                            }}
                            className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-semibold transition-colors cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                          >
                            <span>Buka Workspace</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ComplaintCreateModal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        currentUser={currentUser}
        onCreated={(created) => {
          setComplaints((prev) => [created, ...prev]);
          setSelectedComplaint(created);
        }}
      />

      {/* Edit Complaint Modal (Supervisor and above) */}
      <ComplaintEditModal
        isOpen={Boolean(editingComplaint)}
        complaint={editingComplaint}
        onClose={() => setEditingComplaint(null)}
        currentUser={currentUser}
        onSaved={(updated) => {
          setComplaints((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
          setEditingComplaint(null);
          loadData(true);
        }}
      />

      {/* Printable Complaint Investigation Form Modal */}
      <ComplaintInvestigationFormModal
        isOpen={Boolean(investigationFormComplaint)}
        onClose={() => setInvestigationFormComplaint(null)}
        complaint={investigationFormComplaint}
        defaultInvestigator={{ name: currentUser.name, nik: currentUser.nik }}
      />

      {/* Permanent Delete Confirmation Modal (Admin & Manager only) */}
      <ComplaintDeleteConfirmModal
        isOpen={Boolean(deletingTarget)}
        complaint={deletingTarget?.complaint || null}
        linkedCapaCount={deletingTarget?.linkedCapaCount || 0}
        currentUser={currentUser}
        onClose={() => setDeletingTarget(null)}
        onDeleted={(deletedId, deletedNumber) => {
          setComplaints((prev) => prev.filter((c) => c.id !== deletedId));
          setDeletingTarget(null);
          setDeleteNotice(`Laporan keluhan ${deletedNumber} berhasil dihapus secara permanen.`);
          loadData(true);
        }}
      />
    </div>
  );
};
