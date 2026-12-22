import React, { useState, useEffect } from 'react';
import {
  Package,
  PackagePlus,
  FlaskConical,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  BellRing,
  Trash2,
  History,
  X,
  ArchiveRestore,
  FileSpreadsheet,
} from 'lucide-react';
import {
  RetainedSampleRecord,
  RetainedSampleStats,
  StabilityMilestone,
  RetainedAutoCleanupLog,
} from '../types/retainedTypes';
import { retainedService } from '../retainedService';
import { RetainedSampleTable, RetainedStatusFilter } from './RetainedSampleTable';
import { RetainedSampleModal } from './RetainedSampleModal';
import { StabilityScheduleModal } from './StabilityScheduleModal';
import { RetainedExcelImportModal } from './RetainedExcelImportModal';
import { useAuth } from '../../../core/auth/AuthContext';
import {
  ActiveAccountPasswordInput,
  verifyActiveAccountPassword,
} from './ActiveAccountPasswordInput';

export type RetainedScopeMode = 'all' | 'finished_goods' | 'raw_material';

interface RetainedSampleModuleProps {
  scopeMode?: RetainedScopeMode;
}

export const RetainedSampleModule: React.FC<RetainedSampleModuleProps> = ({ scopeMode = 'all' }) => {
  const { user } = useAuth();
  const [samples, setSamples] = useState<RetainedSampleRecord[]>([]);
  const [autoCleanupEnabled, setAutoCleanupEnabled] = useState<boolean>(true);
  const [cleanupLogs, setCleanupLogs] = useState<RetainedAutoCleanupLog[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RetainedStatusFilter>('all');

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [editingSample, setEditingSample] = useState<RetainedSampleRecord | null>(null);
  const [stabilitySample, setStabilitySample] = useState<RetainedSampleRecord | null>(null);

  const [sampleToDelete, setSampleToDelete] = useState<RetainedSampleRecord | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isVerifyingDelete, setIsVerifyingDelete] = useState(false);

  const [sampleToDispose, setSampleToDispose] = useState<RetainedSampleRecord | null>(null);
  const [disposalReason, setDisposalReason] = useState('Masa simpan retensi berakhir / pemusnahan berkala');
  const [disposePassword, setDisposePassword] = useState('');
  const [disposeError, setDisposeError] = useState<string | null>(null);
  const [isVerifyingDispose, setIsVerifyingDispose] = useState(false);

  const [showCleanupLogModal, setShowCleanupLogModal] = useState(false);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [clearLogsPassword, setClearLogsPassword] = useState('');
  const [clearLogsError, setClearLogsError] = useState<string | null>(null);
  const [isVerifyingClearLogs, setIsVerifyingClearLogs] = useState(false);

  const [pendingAutoCleanupToggle, setPendingAutoCleanupToggle] = useState<boolean | null>(null);
  const [togglePassword, setTogglePassword] = useState('');
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [isVerifyingToggle, setIsVerifyingToggle] = useState(false);

  const scopedSamples = React.useMemo(() => {
    if (scopeMode === 'finished_goods') {
      return samples.filter((s) => s.category === 'finished_goods');
    }
    if (scopeMode === 'raw_material') {
      return samples.filter((s) => s.category === 'raw_material' || s.category === 'packaging');
    }
    return samples;
  }, [samples, scopeMode]);

  const stats: RetainedSampleStats = React.useMemo(
    () => retainedService.calculateStats(scopedSamples),
    [scopedSamples]
  );

  const refreshData = async (forceRefresh = false) => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const [freshSamples, logs, autoPref] = await Promise.all([
        retainedService.getSamples(true, forceRefresh),
        retainedService.getAutoCleanupLogs(forceRefresh),
        retainedService.isAutoCleanupEnabled(forceRefresh),
      ]);
      setSamples(freshSamples);
      setCleanupLogs(logs);
      setAutoCleanupEnabled(autoPref);
    } catch (err: any) {
      setLoadError(err?.message || 'Gagal memuat data sampel pertinggal dari Cloudflare D1.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void refreshData(false);
  }, []);

  useEffect(() => {
    setStatusFilter('all');
    setImportNotice(null);
  }, [scopeMode]);

  const handleRequestToggleAutoCleanup = () => {
    setTogglePassword('');
    setToggleError(null);
    setPendingAutoCleanupToggle(!autoCleanupEnabled);
  };

  const handleConfirmToggleAutoCleanup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingAutoCleanupToggle === null) return;
    setToggleError(null);
    setIsVerifyingToggle(true);
    try {
      const check = await verifyActiveAccountPassword(user, togglePassword);
      if (!check.valid) {
        setToggleError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }
      await retainedService.setAutoCleanupEnabled(pendingAutoCleanupToggle);
      setAutoCleanupEnabled(pendingAutoCleanupToggle);
      const nextValue = pendingAutoCleanupToggle;
      setPendingAutoCleanupToggle(null);
      setTogglePassword('');
      if (nextValue) {
        await refreshData(true);
      }
    } catch (err: any) {
      setToggleError(err?.message || 'Gagal menyimpan pengaturan ke database.');
    } finally {
      setIsVerifyingToggle(false);
    }
  };

  const handleSaveSample = async (data: Partial<RetainedSampleRecord>) => {
    if (editingSample) {
      await retainedService.updateSample(editingSample.id, data);
      setEditingSample(null);
    } else {
      await retainedService.createSample(data as any);
    }
    await refreshData(true);
  };

  const handleConfirmDelete = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!sampleToDelete) return;
    setDeleteError(null);
    setIsVerifyingDelete(true);
    try {
      const check = await verifyActiveAccountPassword(user, deletePassword);
      if (!check.valid) {
        setDeleteError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }
      await retainedService.deleteSample(sampleToDelete.id);
      setSampleToDelete(null);
      setDeletePassword('');
      await refreshData(true);
    } catch (err: any) {
      setDeleteError(err?.message || 'Gagal menghapus data dari database.');
    } finally {
      setIsVerifyingDelete(false);
    }
  };

  const handleConfirmDispose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sampleToDispose) return;
    setDisposeError(null);
    setIsVerifyingDispose(true);
    try {
      const check = await verifyActiveAccountPassword(user, disposePassword);
      if (!check.valid) {
        setDisposeError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }
      await retainedService.disposeSample(
        sampleToDispose.id,
        disposalReason.trim() || 'Pemusnahan sampel pertinggal',
        user?.name || 'Staf QC'
      );
      setSampleToDispose(null);
      setDisposePassword('');
      await refreshData(true);
    } catch (err: any) {
      setDisposeError(err?.message || 'Gagal memproses pemusnahan di database.');
    } finally {
      setIsVerifyingDispose(false);
    }
  };

  const handleConfirmClearLogs = async (e: React.FormEvent) => {
    e.preventDefault();
    setClearLogsError(null);
    setIsVerifyingClearLogs(true);
    try {
      const check = await verifyActiveAccountPassword(user, clearLogsPassword);
      if (!check.valid) {
        setClearLogsError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }
      await retainedService.clearAutoCleanupLogs();
      setCleanupLogs([]);
      setConfirmClearLogs(false);
      setClearLogsPassword('');
    } catch (err: any) {
      setClearLogsError(err?.message || 'Gagal mengosongkan riwayat di database.');
    } finally {
      setIsVerifyingClearLogs(false);
    }
  };

  const handleUpdateMilestones = async (recordId: string, milestones: StabilityMilestone[]) => {
    const updated = await retainedService.updateSample(recordId, { stabilityMilestones: milestones });
    if (updated) {
      setStabilitySample(updated);
    }
    await refreshData(true);
  };

  const handleImportComplete = async (
    records: Array<Omit<RetainedSampleRecord, 'id' | 'createdAt' | 'updatedAt' | 'stabilityMilestones'>>
  ) => {
    const created = await retainedService.bulkCreateSamples(records);
    await refreshData(true);
    if (created.length > 0) {
      setImportNotice(`${created.length} data sampel pertinggal berhasil diimpor dari Excel oleh ${user?.name || 'Staf QC'} ke Cloudflare D1.`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="bg-white p-6 rounded-3xl border border-slate-200/90">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-600 text-white flex items-center justify-center shrink-0">
              <Package className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black text-slate-900">
                {scopeMode === 'finished_goods'
                  ? 'Retained Sample Produk Jadi CPKB'
                  : scopeMode === 'raw_material'
                  ? 'Retained Sample Bahan Baku CPKB'
                  : 'Retained Sample (Sampel Pertinggal) CPKB'}
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {scopeMode === 'finished_goods'
                  ? 'Pengelolaan sampel pertinggal produk jadi terhubung Master Produk Jadi, kedaluwarsa bulan/tahun, & batas retensi +1 tahun.'
                  : scopeMode === 'raw_material'
                  ? 'Pengelolaan fisik sampel pertinggal bahan baku dan bahan kemas beserta no. lot internal, tanggal sampling, lokasi rak, & jadwal pengujian retained sample.'
                  : 'Pengelolaan fisik sampel pertinggal bahan baku, bahan kemas, dan produk jadi beserta lokasi rak serta jadwal pengujian retained sample (QC 3.1).'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRequestToggleAutoCleanup}
              className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                autoCleanupEnabled
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
              title="Hapus data otomatis setelah masa simpan retensi berakhir"
            >
              <span>Auto-Hapus Kedaluwarsa: {autoCleanupEnabled ? 'Aktif' : 'Nonaktif'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setConfirmClearLogs(false);
                setClearLogsPassword('');
                setClearLogsError(null);
                setShowCleanupLogModal(true);
              }}
              className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <History className="w-4 h-4 text-slate-500" />
              <span>Riwayat Pembersihan ({cleanupLogs.length})</span>
            </button>

            <button
              type="button"
              onClick={() => void refreshData(true)}
              disabled={isLoading}
              title="Muat ulang data dari Cloudflare D1"
              className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setIsImportModalOpen(true)}
              className="px-3.5 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>Import Excel</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingSample(null);
                setIsAddModalOpen(true);
              }}
              className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0"
            >
              <PackagePlus className="w-4 h-4" />
              <span>Catat Sampel Baru</span>
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-6 pt-6 border-t border-slate-100">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
              statusFilter === 'all' ? 'bg-slate-100 border-slate-300' : 'bg-slate-50 border-slate-200/80 hover:bg-slate-100'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
              <span>Total Sampel</span>
              <Package className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="text-xl font-black text-slate-900 mt-1 font-mono tabular-nums">
              {stats.totalSamples} <span className="text-xs font-sans font-semibold text-slate-400">Lot</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('active')}
            className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
              statusFilter === 'active' ? 'bg-emerald-100/80 border-emerald-300' : 'bg-emerald-50/70 border-emerald-200/80 hover:bg-emerald-100/60'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-800">
              <span>Aktif Simpan</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            <div className="text-xl font-black text-emerald-900 mt-1 font-mono tabular-nums">
              {stats.activeSamples} <span className="text-xs font-sans font-semibold text-emerald-600">Sampel</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('expiring_soon')}
            className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
              statusFilter === 'expiring_soon' ? 'bg-amber-100 border-amber-300' : 'bg-amber-50/80 border-amber-200/80 hover:bg-amber-100/70'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-amber-800">
              <span>Mendekati Batas (≤30h)</span>
              <BellRing className="w-3.5 h-3.5 text-amber-600" />
            </div>
            <div className="text-xl font-black text-amber-900 mt-1 font-mono tabular-nums">
              {stats.expiringSoonCount} <span className="text-xs font-sans font-semibold text-amber-700">Peringatan</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('stability_due')}
            className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
              statusFilter === 'stability_due' ? 'bg-blue-100 border-blue-300' : 'bg-blue-50/70 border-blue-200/80 hover:bg-blue-100/70'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-blue-800">
              <span>Jadwal Pengujian Jatuh Tempo</span>
              <FlaskConical className="w-3.5 h-3.5 text-blue-600" />
            </div>
            <div className="text-xl font-black text-blue-900 mt-1 font-mono tabular-nums">
              {stats.stabilityDueCount} <span className="text-xs font-sans font-semibold text-blue-600">Jadwal</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter('expired')}
            className={`p-3.5 rounded-2xl border text-left transition-colors cursor-pointer ${
              statusFilter === 'expired' ? 'bg-rose-100 border-rose-300' : 'bg-rose-50/70 border-rose-200/80 hover:bg-rose-100/70'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-rose-800">
              <span>Masa Retensi Habis</span>
              <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
            </div>
            <div className="text-xl font-black text-rose-900 mt-1 font-mono tabular-nums">
              {stats.expiredCount} <span className="text-xs font-sans font-semibold text-rose-600">Sampel</span>
            </div>
          </button>
        </div>
      </div>

      {/* Automated Alert Notification Banner for Expiring Soon / Stability Due */}
      {(stats.expiringSoonCount > 0 || stats.stabilityDueCount > 0) && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-950">
            <BellRing className="w-4 h-4 text-amber-600 shrink-0" />
            <div>
              <span className="font-bold">Peringatan Otomatis Penyimpanan &amp; Jadwal Pengujian:</span>{' '}
              <span>
                {stats.expiringSoonCount > 0 && `${stats.expiringSoonCount} sampel mendekati batas masa simpan (≤ 30 hari)`}
                {stats.expiringSoonCount > 0 && stats.stabilityDueCount > 0 && ' · '}
                {stats.stabilityDueCount > 0 && `${stats.stabilityDueCount} jadwal pengujian retained sample perlu diperiksa`}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {stats.expiringSoonCount > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('expiring_soon')}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Lihat Mendekati Batas
              </button>
            )}
            {stats.stabilityDueCount > 0 && (
              <button
                type="button"
                onClick={() => setStatusFilter('stability_due')}
                className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Lihat Jadwal Pengujian
              </button>
            )}
          </div>
        </div>
      )}

      {/* Import Success Notice */}
      {importNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{importNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setImportNotice(null)}
            className="text-emerald-700 hover:text-emerald-900 p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Load Error Banner */}
      {loadError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-rose-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void refreshData(true)}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold hover:bg-rose-700 cursor-pointer whitespace-nowrap"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Table view */}
      <RetainedSampleTable
        samples={scopedSamples}
        scopeMode={scopeMode}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        onEdit={(rec) => setEditingSample(rec)}
        onRequestDelete={(rec) => {
          setDeletePassword('');
          setDeleteError(null);
          setSampleToDelete(rec);
        }}
        onRequestDispose={(rec) => {
          setDisposalReason('Masa simpan retensi berakhir / pemusnahan berkala');
          setDisposePassword('');
          setDisposeError(null);
          setSampleToDispose(rec);
        }}
        onOpenStability={(rec) => setStabilitySample(rec)}
      />

      {/* Add / Edit Modal */}
      <RetainedSampleModal
        isOpen={isAddModalOpen || !!editingSample}
        onClose={() => {
          setIsAddModalOpen(false);
          setEditingSample(null);
        }}
        onSave={handleSaveSample}
        initialData={editingSample}
        scopeMode={scopeMode}
        userName={user?.name || 'Staf QC'}
      />

      {/* Excel Import Modal */}
      <RetainedExcelImportModal
        isOpen={isImportModalOpen}
        onClose={() => setIsImportModalOpen(false)}
        onImportComplete={handleImportComplete}
        scopeMode={scopeMode}
      />

      {/* Stability Milestones Modal */}
      <StabilityScheduleModal
        isOpen={!!stabilitySample}
        onClose={() => setStabilitySample(null)}
        record={stabilitySample}
        onUpdateMilestones={handleUpdateMilestones}
        userName={user?.name || 'Budi (QC Lab)'}
      />

      {/* Delete Confirmation Modal */}
      {sampleToDelete && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form onSubmit={handleConfirmDelete} className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-100 text-rose-700 rounded-xl">
                  <Trash2 className="w-4 h-4" />
                </div>
                <h4 className="font-bold text-sm text-slate-900">Hapus Data Sampel Pertinggal</h4>
              </div>
              <button type="button" onClick={() => setSampleToDelete(null)} className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Apakah Anda yakin ingin menghapus rekaman sampel pertinggal{' '}
              <strong className="text-slate-900">{sampleToDelete.sampleName}</strong> (Batch:{' '}
              <span className="font-mono font-bold">{sampleToDelete.batchNumber}</span>)?
            </p>
            <ActiveAccountPasswordInput
              compact
              autoFocus
              value={deletePassword}
              onChange={(val) => {
                setDeletePassword(val);
                if (deleteError) setDeleteError(null);
              }}
              error={deleteError}
              disabled={isVerifyingDelete}
            />
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isVerifyingDelete}
                onClick={() => setSampleToDelete(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVerifyingDelete}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {isVerifyingDelete ? 'Memverifikasi...' : 'Hapus Sampel'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Dispose Confirmation Modal */}
      {sampleToDispose && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form onSubmit={handleConfirmDispose} className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-slate-100 text-slate-700 rounded-xl">
                  <ArchiveRestore className="w-4 h-4" />
                </div>
                <h4 className="font-bold text-sm text-slate-900">Pemusnahan Sampel Pertinggal</h4>
              </div>
              <button type="button" onClick={() => setSampleToDispose(null)} className="text-slate-400 hover:text-slate-600 p-1 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 space-y-3">
              <p>
                Tandai <strong className="text-slate-900">{sampleToDispose.sampleName}</strong> (Batch{' '}
                <span className="font-mono font-bold">{sampleToDispose.batchNumber}</span>) sebagai dimusnahkan.
              </p>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Alasan Pemusnahan</label>
                <input
                  type="text"
                  required
                  value={disposalReason}
                  onChange={(e) => setDisposalReason(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-xl px-3 py-2 text-slate-800"
                />
              </div>
              <ActiveAccountPasswordInput
                compact
                value={disposePassword}
                onChange={(val) => {
                  setDisposePassword(val);
                  if (disposeError) setDisposeError(null);
                }}
                error={disposeError}
                disabled={isVerifyingDispose}
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={isVerifyingDispose}
                onClick={() => setSampleToDispose(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVerifyingDispose}
                className="px-4 py-2 bg-slate-900 hover:bg-black disabled:opacity-60 text-white rounded-xl text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {isVerifyingDispose ? 'Memverifikasi...' : 'Konfirmasi Pemusnahan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Auto-Cleanup Audit Log Modal */}
      {showCleanupLogModal && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <History className="w-5 h-5 text-amber-300" />
                <div>
                  <h3 className="font-bold text-sm">Riwayat Penghapusan Otomatis Masa Retensi</h3>
                  <p className="text-[11px] text-slate-400">
                    Catatan sampel yang otomatis dibersihkan setelah masa penyimpanan berakhir
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setShowCleanupLogModal(false)} className="text-slate-400 hover:text-white p-1 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto flex-1 space-y-2.5">
              {cleanupLogs.length > 0 ? (
                cleanupLogs.map((log) => (
                  <div key={log.id} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">
                        {log.sampleCode} · {log.sampleName}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">{log.cleanedAt.slice(0, 10)}</span>
                    </div>
                    <div className="text-slate-600">
                      Batch: <span className="font-mono font-semibold">{log.batchNumber}</span> · Rak: {log.rackLocation}
                    </div>
                    <div className="text-[11px] text-slate-500">{log.reason}</div>
                  </div>
                ))
              ) : (
                <div className="py-10 text-center text-xs text-slate-500">
                  Belum ada sampel yang dibersihkan otomatis karena seluruh sampel masih dalam batas masa simpan.
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between">
              {cleanupLogs.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setClearLogsPassword('');
                    setClearLogsError(null);
                    setConfirmClearLogs(true);
                  }}
                  className="text-xs font-bold text-rose-600 hover:text-rose-700 cursor-pointer whitespace-nowrap"
                >
                  Kosongkan Riwayat
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setShowCleanupLogModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Standalone Popup: Konfirmasi Kosongkan Riwayat Pembersihan */}
      {confirmClearLogs && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmClearLogs}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-500/20 text-rose-300 rounded-xl">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Konfirmasi Kosongkan Riwayat</h4>
                  <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                    {cleanupLogs.length} catatan pembersihan
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isVerifyingClearLogs}
                onClick={() => setConfirmClearLogs(false)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Seluruh riwayat penghapusan otomatis masa retensi akan dihapus permanen dari database. Masukkan password akun aktif untuk melanjutkan.
              </p>

              <ActiveAccountPasswordInput
                compact
                autoFocus
                value={clearLogsPassword}
                onChange={(val) => {
                  setClearLogsPassword(val);
                  if (clearLogsError) setClearLogsError(null);
                }}
                error={clearLogsError}
                disabled={isVerifyingClearLogs}
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                disabled={isVerifyingClearLogs}
                onClick={() => setConfirmClearLogs(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVerifyingClearLogs}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {isVerifyingClearLogs ? 'Memverifikasi...' : 'Konfirmasi Kosongkan'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Standalone Popup: Konfirmasi Ubah Auto-Hapus Kedaluwarsa */}
      {pendingAutoCleanupToggle !== null && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmToggleAutoCleanup}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-500/20 text-amber-300 rounded-xl">
                  <History className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">
                    {pendingAutoCleanupToggle ? 'Aktifkan Auto-Hapus Kedaluwarsa' : 'Nonaktifkan Auto-Hapus Kedaluwarsa'}
                  </h4>
                  <p className="text-[11px] text-slate-400">Pengaturan pembersihan otomatis masa retensi</p>
                </div>
              </div>
              <button
                type="button"
                disabled={isVerifyingToggle}
                onClick={() => setPendingAutoCleanupToggle(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                {pendingAutoCleanupToggle
                  ? 'Sampel yang telah melewati batas akhir retensi akan otomatis dibersihkan dan dicatat ke riwayat pembersihan.'
                  : 'Pembersihan otomatis sampel yang melewati batas retensi akan dijeda sampai diaktifkan kembali.'}
              </p>

              <ActiveAccountPasswordInput
                compact
                autoFocus
                value={togglePassword}
                onChange={(val) => {
                  setTogglePassword(val);
                  if (toggleError) setToggleError(null);
                }}
                error={toggleError}
                disabled={isVerifyingToggle}
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                disabled={isVerifyingToggle}
                onClick={() => setPendingAutoCleanupToggle(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVerifyingToggle}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-black disabled:opacity-60 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
              >
                {isVerifyingToggle ? 'Memverifikasi...' : 'Konfirmasi Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
