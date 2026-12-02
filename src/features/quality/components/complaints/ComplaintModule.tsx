import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  RefreshCw,
  Search,
  MessageSquareWarning,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';
import {
  COMPLAINT_SOURCE_LABELS,
  COMPLAINT_STATUS_LABELS,
  ComplaintSourceType,
  ComplaintStatus,
  QualityComplaintRecord,
  isComplaintOverdue,
} from '../../types/complaintTypes';
import { complaintService } from '../../services/complaintService';
import { ComplaintCreateModal } from './ComplaintCreateModal';
import { ComplaintDetailWorkspace } from './ComplaintDetailWorkspace';
import { UserProfile } from '../../../../types';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { googleDriveService } from '../../../../core/google/googleDriveService';

interface ComplaintModuleProps {
  currentUser: UserProfile;
  embeddedInQuality?: boolean;
}

export const ComplaintModule: React.FC<ComplaintModuleProps> = ({
  currentUser,
  embeddedInQuality = false,
}) => {
  const [complaints, setComplaints] = useState<QualityComplaintRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ComplaintStatus>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | ComplaintSourceType>('ALL');
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedComplaint, setSelectedComplaint] = useState<QualityComplaintRecord | null>(null);

  const loadComplaints = async (force = false) => {
    setLoading(true);
    try {
      const list = await complaintService.getComplaints(force);
      setComplaints(list);
      if (selectedComplaint) {
        const refreshed = list.find((c) => c.id === selectedComplaint.id);
        if (refreshed) setSelectedComplaint(refreshed);
      }
    } catch (err) {
      console.warn('[ComplaintModule] Failed loading complaints:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComplaints();
  }, []);

  const stats = useMemo(() => {
    const active = complaints.filter((c) => c.status !== 'CLOSED' && c.status !== 'REJECTED');
    const lab = complaints.filter((c) => c.status === 'OPEN' || c.status === 'LAB_INVESTIGATION');
    const crossDept = complaints.filter((c) => c.status === 'CROSS_DEPT_REVIEW');
    const critical = active.filter(
      (c) => c.severity === 'CRITICAL' || c.sourceType === 'ADVERSE_EVENT'
    );
    const overdue = active.filter((c) => isComplaintOverdue(c));
    return {
      active: active.length,
      lab: lab.length,
      crossDept: crossDept.length,
      critical: critical.length,
      overdue: overdue.length,
    };
  }, [complaints]);

  const filteredComplaints = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return complaints.filter((c) => {
      if (statusFilter !== 'ALL' && c.status !== statusFilter) return false;
      if (sourceFilter !== 'ALL' && c.sourceType !== sourceFilter) return false;
      if (!q) return true;
      return (
        c.complaintNumber.toLowerCase().includes(q) ||
        c.batchNumber.toLowerCase().includes(q) ||
        c.productName.toLowerCase().includes(q) ||
        c.reporterName.toLowerCase().includes(q) ||
        (c.customerCompany || '').toLowerCase().includes(q) ||
        (c.linkedDeviationNumber || '').toLowerCase().includes(q)
      );
    });
  }, [complaints, statusFilter, sourceFilter, searchQuery]);

  const canRegister =
    currentUser.role === 'admin' ||
    ['sales', 'quality', 'management'].includes(currentUser.department);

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
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            {!embeddedInQuality && (
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                <MessageSquareWarning className="w-5 h-5" />
              </div>
            )}
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                Complaint Handling & Investigasi CPKB
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Penanganan keluhan Maklon B2B, konsumen akhir, dan Cosmetovigilance (KTD) terhubung ke Batch IPC, Retained Sample, CAPA & Google Drive.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => loadComplaints(true)}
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

        {/* 5-Column Tabular KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-5 pt-5 border-t border-slate-200">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-medium text-slate-500">Tiket Aktif</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-0.5">
              {stats.active}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-medium text-slate-500">Investigasi Lab</div>
            <div className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-0.5">
              {stats.lab}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-medium text-slate-500">Review Lintas Divisi</div>
            <div className="text-xl font-bold text-amber-700 font-mono tabular-nums mt-0.5">
              {stats.crossDept}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[11px] font-medium text-slate-500">Kritis / Efek Samping</div>
            <div className="text-xl font-bold text-red-700 font-mono tabular-nums mt-0.5">
              {stats.critical}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-medium text-slate-500">Melewati SLA</div>
            <div className="text-xl font-bold text-red-700 font-mono tabular-nums mt-0.5">
              {stats.overdue}
            </div>
          </div>
        </div>
      </div>

      {/* Filters & Search Toolbar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                { id: 'ALL', label: 'Semua' },
                { id: 'OPEN', label: 'Baru' },
                { id: 'LAB_INVESTIGATION', label: 'Lab QC' },
                { id: 'CROSS_DEPT_REVIEW', label: 'Review Divisi' },
                { id: 'WAITING_QM_APPROVAL', label: 'Approval QM' },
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
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as any)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white text-slate-700"
            >
              <option value="ALL">Semua Jalur Keluhan</option>
              <option value="MAKLON_B2B">Maklon / B2B Client</option>
              <option value="CONSUMER_RETAIL">Konsumen Akhir</option>
              <option value="ADVERSE_EVENT">Efek Samping (KTD CPKB)</option>
            </select>

            <div className="relative sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari No. Tiket, Batch, Produk, Klien..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>
        </div>

        {/* Data Table */}
        <div className="border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2.5 px-3.5">No. Tiket & Tanggal</th>
                <th className="py-2.5 px-3.5">Produk & Nomor Batch</th>
                <th className="py-2.5 px-3.5">Pelapor / Jalur</th>
                <th className="py-2.5 px-3.5">Status & Tautan</th>
                <th className="py-2.5 px-3.5 text-right">SLA / Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {loading && complaints.length === 0 ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="h-11">
                    <td className="px-3.5 py-2.5" colSpan={5}>
                      <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                    </td>
                  </tr>
                ))
              ) : filteredComplaints.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 px-4 text-center space-y-3">
                    <div className="text-sm font-semibold text-slate-800">
                      {complaints.length === 0
                        ? 'Belum ada keluhan pelanggan yang tercatat'
                        : 'Tidak ada keluhan yang cocok dengan filter'}
                    </div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Catat keluhan klien Maklon B2B, konsumen retail, atau laporan efek samping kosmetika untuk memulai penelusuran batch, uji komparatif retained sample, dan arsip PDF CPKB.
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
                  const pendingDept = cp.investigation.departmentReviews.filter(
                    (r) => r.status === 'PENDING'
                  ).length;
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
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {formatDateDDMMMYYYY(cp.createdAt)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <div className="font-semibold text-slate-900 truncate max-w-[240px]">
                          {cp.productName}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          Batch {cp.batchNumber} · {cp.affectedQty} {cp.affectedUnit}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <div className="font-medium text-slate-800 truncate max-w-[200px]">
                          {cp.customerCompany || cp.reporterName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {COMPLAINT_SOURCE_LABELS[cp.sourceType]} · {cp.severity}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <div
                          className={`font-semibold ${
                            cp.status === 'CLOSED'
                              ? 'text-emerald-700'
                              : overdue || cp.severity === 'CRITICAL'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {COMPLAINT_STATUS_LABELS[cp.status]}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1.5 flex-wrap">
                          {cp.batchActions.quarantineTriggered && <span className="text-red-700 font-medium">Stok Hold</span>}
                          {cp.linkedDeviationNumber && (
                            <span className="font-mono text-slate-700">{cp.linkedDeviationNumber}</span>
                          )}
                          {pendingDept > 0 && <span>{pendingDept} review divisi pending</span>}
                          {cp.pdfDriveFileId && (
                            <a
                              href={googleDriveService.getFilePreviewUrl(cp.pdfDriveFileId)}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 text-emerald-700 font-medium hover:underline"
                            >
                              <span>PDF Drive</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <span
                            className={`text-[11px] font-mono tabular-nums ${
                              cp.status === 'CLOSED'
                                ? 'text-slate-400'
                                : overdue
                                ? 'text-red-700 font-bold'
                                : 'text-slate-600'
                            }`}
                          >
                            {cp.status === 'CLOSED'
                              ? 'Selesai'
                              : overdue
                              ? 'Lewat SLA'
                              : `SLA ${formatDateDDMMMYYYY(cp.slaDueAt)}`}
                          </span>
                          <ChevronRight className="w-4 h-4 text-slate-400" />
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
    </div>
  );
};
