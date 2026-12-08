import React, { useState, useEffect } from 'react';
import {
  X,
  HardDrive,
  Cloud,
  CheckCircle2,
  FolderPlus,
  RefreshCw,
  Search,
  ExternalLink,
  Trash2,
  FileText,
  Folder,
  Upload,
  AlertTriangle,
  ShieldCheck,
  Database,
  Info,
  Loader2,
  Server,
  Clock,
} from 'lucide-react';
import {
  googleDriveService,
  DriveFileItem,
  DriveAuthError,
  DriveArchiveQueueItem,
  CPKB_FOLDERS,
  CPKB_ROOT_FOLDER_NAME,
  DEFAULT_DRIVE_ACCOUNT_EMAIL,
} from './googleDriveService';
import { warehouseService } from '../../features/warehouse/warehouseService';
import { qualityService } from '../../features/quality/qualityService';
import { useEscapeKey } from '../utils/useEscapeKey';
import {
  BatchArchiveSyncState,
  generateConsolidatedGrnArchivePdf,
  generateConsolidatedQcArchivePdf,
  subscribeBatchSyncState,
  startBatchSyncApprovedReports,
} from './officialReportPdfService';

interface GoogleDriveModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialFolder?: { id: string; name: string } | null;
}

function formatBytes(bytesStr?: string): string {
  const num = Number(bytesStr);
  if (!num || isNaN(num)) return '-';
  if (num >= 1024 ** 3) return `${(num / 1024 ** 3).toFixed(2)} GB`;
  if (num >= 1024 ** 2) return `${(num / 1024 ** 2).toFixed(1)} MB`;
  if (num >= 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${num} B`;
}

export const GoogleDriveModal: React.FC<GoogleDriveModalProps> = ({
  isOpen,
  onClose,
  initialFolder = null,
}) => {
  useEscapeKey(onClose, isOpen);

  const [isConnected, setIsConnected] = useState<boolean>(googleDriveService.isConnected());
  const [accountEmail, setAccountEmail] = useState<string>(DEFAULT_DRIVE_ACCOUNT_EMAIL);
  const [authMode, setAuthMode] = useState<'service_account' | 'oauth_refresh_token' | 'unconfigured'>('unconfigured');
  const [statusErrorCode, setStatusErrorCode] = useState<string | null>(null);
  const [statusErrorReason, setStatusErrorReason] = useState<string | null>(null);
  const [statusDiagnosticHint, setStatusDiagnosticHint] = useState<string | null>(null);
  const [statusErrorMessage, setStatusErrorMessage] = useState<string | null>(null);
  const [lastRefreshAt, setLastRefreshAt] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<any>(googleDriveService.getCurrentUser());
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [actionMessage, setActionMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);

  // Files list, queue items & in-app folder trail
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [queueItems, setQueueItems] = useState<DriveArchiveQueueItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [folderTrail, setFolderTrail] = useState<Array<{ id: string; name: string }>>([]);
  const [storageInfo, setStorageInfo] = useState<any>(null);

  // Folder creation state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  // Confirmation Modal for Destructive Deletion
  const [fileToDelete, setFileToDelete] = useState<DriveFileItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [batchSyncState, setBatchSyncState] = useState<BatchArchiveSyncState | null>(null);

  const activeFolderId =
    folderTrail.length > 0 ? folderTrail[folderTrail.length - 1].id : undefined;

  useEffect(() => {
    return subscribeBatchSyncState(setBatchSyncState);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const initialTrail = initialFolder?.id ? [initialFolder] : [];
    setFolderTrail(initialTrail);

    const unsubscribe = googleDriveService.subscribeAuthState((state) => {
      setIsConnected(state.isConnected);
      setAccountEmail(state.accountEmail || DEFAULT_DRIVE_ACCOUNT_EMAIL);
      setAuthMode(state.authMode || 'unconfigured');
      setStatusErrorCode(state.errorCode || null);
      setStatusErrorReason(state.errorReason || null);
      setStatusDiagnosticHint(state.diagnosticHint || null);
      setStatusErrorMessage(state.statusMessage || null);
      setLastRefreshAt(state.lastRefreshAt || null);
      setCurrentUser(state.user);
      if (!state.isConnected) {
        setFiles([]);
        setStorageInfo(null);
      }
    });

    const unsubQueue = googleDriveService.subscribeArchiveQueue((items) => {
      setQueueItems(items);
    });

    void handleCheckServerAndLoad(initialFolder?.id, false);
    const intervalId = window.setInterval(() => {
      if (!googleDriveService.isConnected()) {
        void handleCheckServerAndLoad(initialFolder?.id, true);
      }
    }, 15_000);

    return () => {
      unsubscribe();
      unsubQueue();
      window.clearInterval(intervalId);
    };
  }, [isOpen, initialFolder?.id]);

  const handleDriveError = (err: any, fallbackMessage: string) => {
    if (err instanceof DriveAuthError) {
      setActionMessage({
        text: err.message,
        type: 'info',
      });
      return;
    }
    setActionMessage({ text: err?.message || fallbackMessage, type: 'error' });
  };

  const fetchDriveData = async (targetFolderId = activeFolderId, queryOverride = searchQuery) => {
    setIsLoading(true);
    try {
      const [driveFiles, about] = await Promise.all([
        googleDriveService.listFiles({
          folderId: queryOverride.trim() ? undefined : targetFolderId,
          query: queryOverride,
        }),
        googleDriveService.getAbout().catch(() => null),
      ]);
      setFiles(driveFiles);
      if (about) {
        setStorageInfo(about.storageQuota);
        if (about.user) {
          setCurrentUser(about.user);
          if (about.user.emailAddress) {
            setAccountEmail(about.user.emailAddress);
          }
        }
      }
    } catch (err: any) {
      console.warn('[GoogleDrive] Fetch notice:', err);
      handleDriveError(err, 'Gagal memuat data Google Drive');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCheckServerAndLoad = async (targetFolderId = activeFolderId, silent = false) => {
    if (!silent) {
      setIsLoading(true);
      setActionMessage(null);
    }
    try {
      const [status] = await Promise.all([
        googleDriveService.refreshServerStatus(),
        googleDriveService.getArchiveQueue(false).catch(() => null),
      ]);
      setIsConnected(status.connected);
      setAccountEmail(status.accountEmail || DEFAULT_DRIVE_ACCOUNT_EMAIL);
      setAuthMode(status.authMode || 'unconfigured');
      setStatusErrorCode(status.connected ? null : status.errorCode || null);
      setStatusErrorReason(status.connected ? null : status.errorReason || null);
      setStatusDiagnosticHint(status.connected ? null : status.diagnosticHint || null);
      setStatusErrorMessage(status.connected ? null : status.message || null);
      setLastRefreshAt(status.lastRefreshAt || null);
      if (status.user) setCurrentUser(status.user);
      if (status.storageQuota) setStorageInfo(status.storageQuota);

      if (status.connected) {
        const driveFiles = await googleDriveService.listFiles({
          folderId: searchQuery.trim() ? undefined : targetFolderId,
          query: searchQuery,
        });
        setFiles(driveFiles);
      }
    } catch (err: any) {
      if (!silent) {
        handleDriveError(err, 'Gagal memeriksa koneksi Google Drive server.');
      }
    } finally {
      if (!silent) {
        setIsLoading(false);
      }
    }
  };

  const handleOpenFolder = async (folder: { id: string; name: string }) => {
    setSearchQuery('');
    setFolderTrail((prev) => [...prev, folder]);
    await fetchDriveData(folder.id, '');
  };

  const handleNavigateBreadcrumb = async (index: number) => {
    setSearchQuery('');
    if (index < 0) {
      setFolderTrail([]);
      await fetchDriveData(undefined, '');
      return;
    }
    const nextTrail = folderTrail.slice(0, index + 1);
    setFolderTrail(nextTrail);
    await fetchDriveData(nextTrail[nextTrail.length - 1]?.id, '');
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;

    const folderLabel = newFolderName.trim();
    setIsLoading(true);
    try {
      await googleDriveService.createFolder(folderLabel, activeFolderId);
      setNewFolderName('');
      setIsCreatingFolder(false);
      await fetchDriveData(activeFolderId);
      setActionMessage({ text: `Folder "${folderLabel}" berhasil dibuat di Drive.`, type: 'success' });
    } catch (err: any) {
      handleDriveError(err, 'Gagal membuat folder.');
    } finally {
      setIsLoading(false);
    }
  };

  // Explicit confirmation required for file deletion
  const handleConfirmDelete = async () => {
    if (!fileToDelete) return;
    setIsDeleting(true);
    try {
      await googleDriveService.deleteFile(fileToDelete.id);
      setActionMessage({ text: `File "${fileToDelete.name}" berhasil dihapus dari Drive.`, type: 'success' });
      setFileToDelete(null);
      await fetchDriveData();
    } catch (err: any) {
      handleDriveError(err, 'Gagal menghapus file.');
    } finally {
      setIsDeleting(false);
    }
  };

  // Inisialisasi / Sinkronkan Struktur 5 Folder Standar CPKB
  const handleInitFolders = async () => {
    setIsLoading(true);
    setActionMessage(null);
    try {
      await googleDriveService.ensureCpkbFolders();
      await fetchDriveData();
      setActionMessage({
        text: `Struktur 5 Folder Standar CPKB berhasil disinkronkan ke folder "${CPKB_ROOT_FOLDER_NAME}"!`,
        type: 'success',
      });
    } catch (err: any) {
      handleDriveError(err, 'Gagal menyiapkan folder CPKB.');
    } finally {
      setIsLoading(false);
    }
  };

  // Quick Backup GRN as PDF to Google Drive
  const handleBackupGrn = async () => {
    setIsLoading(true);
    setActionMessage(null);
    try {
      const grns = await warehouseService.getGrnRecords();
      if (!grns || grns.length === 0) {
        setActionMessage({ text: 'Belum ada data GRN yang tersedia untuk diarsipkan ke PDF.', type: 'info' });
        return;
      }
      const payload = await generateConsolidatedGrnArchivePdf(grns);

      await googleDriveService.uploadFile(
        payload.fileName,
        'application/pdf',
        payload.blob,
        undefined,
        'grn',
        payload.description
      );
      await fetchDriveData();
      setActionMessage({
        text: `Arsip PDF GRN berhasil diunggah ke folder "03 - Laporan Penerimaan Gudang (GRN)": "${payload.fileName}"`,
        type: 'success',
      });
    } catch (err: any) {
      handleDriveError(err, 'Gagal mengarsipkan PDF GRN.');
    } finally {
      setIsLoading(false);
    }
  };

  // Quick Backup QC Official Reports as PDF to Google Drive
  const handleBackupQc = async () => {
    setIsLoading(true);
    setActionMessage(null);
    try {
      const reports = await qualityService.getReports();
      if (!reports || reports.length === 0) {
        setActionMessage({ text: 'Belum ada laporan QC yang tersedia untuk diarsipkan ke PDF.', type: 'info' });
        return;
      }
      const payload = await generateConsolidatedQcArchivePdf(reports);

      await googleDriveService.uploadFile(
        payload.fileName,
        'application/pdf',
        payload.blob,
        undefined,
        'qc',
        payload.description
      );
      await fetchDriveData();
      setActionMessage({
        text: `Arsip PDF Laporan Resmi QC berhasil diunggah ke folder "02 - Arsip Laporan Uji QC & Sertifikasi Mutu": "${payload.fileName}"`,
        type: 'success',
      });
    } catch (err: any) {
      handleDriveError(err, 'Gagal mengarsipkan PDF QC.');
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen) return null;

  const pendingQueueItems = queueItems.filter((item) => item.status !== 'ARCHIVED');

  const formatRefreshTime = (iso?: string | null) => {
    if (!iso) return '-';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '-';
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden border border-slate-200 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-blue-700 via-indigo-700 to-purple-800 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/10 rounded-xl backdrop-blur-xs">
              <Cloud className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="font-black text-sm tracking-wide flex items-center gap-2 flex-wrap">
                <span>Google Drive Integration</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-white/20 border border-white/30 text-white font-normal">
                  {isConnected
                    ? `${accountEmail} (${authMode === 'service_account' ? 'Service Account' : 'Auto OAuth'})`
                    : `${accountEmail} (Pemulihan Otomatis)`}
                </span>
              </h3>
              <p className="text-[11px] text-blue-100">
                Arsip & pembaruan token otomatis di server untuk dokumen CPKB, CoA, GRN, QC, Komplain & Deviasi.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Message Alert */}
        {actionMessage && (
          <div
            className={`px-5 py-2.5 text-xs font-semibold flex items-center justify-between ${
              actionMessage.type === 'success'
                ? 'bg-emerald-50 text-emerald-800 border-b border-emerald-200'
                : actionMessage.type === 'info'
                ? 'bg-blue-50 text-blue-800 border-b border-blue-200'
                : 'bg-rose-50 text-rose-800 border-b border-rose-200'
            }`}
          >
            <div className="flex items-center gap-2">
              {actionMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : actionMessage.type === 'info' ? (
                <Info className="w-4 h-4 text-blue-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{actionMessage.text}</span>
            </div>
            <button
              onClick={() => setActionMessage(null)}
              className="text-slate-400 hover:text-slate-600 text-xs cursor-pointer"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Content Body */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {!isConnected ? (
            /* Disconnected / Auto-Recovery Diagnostic View (Zero Manual Buttons) */
            <div className="py-2 max-w-2xl mx-auto space-y-5">
              <div className="text-center space-y-2.5">
                <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto border border-amber-200">
                  <Server className="w-7 h-7" />
                </div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-bold uppercase tracking-wider">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-700" />
                  <span>Pemantauan Koneksi Otomatis Aktif (Tanpa Tombol)</span>
                </div>
                <h4 className="font-black text-slate-900 text-base">
                  Koneksi Server Drive ({accountEmail}) Memerlukan Pembaruan Kredensial Server
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed max-w-xl mx-auto">
                  {statusErrorMessage ||
                    `Server terus memantau dan memperbarui akses Drive (${accountEmail}) otomatis di latar belakang tanpa otorisasi browser.`}
                </p>
                <div className="text-[11px] font-mono tabular-nums text-slate-500">
                  Pemeriksaan otomatis tiap 15 detik • Terakhir diperiksa: {formatRefreshTime(lastRefreshAt)}
                  {statusErrorCode ? ` • Kode: ${statusErrorCode}` : ''}
                  {statusErrorReason ? ` (${statusErrorReason})` : ''}
                </div>
              </div>

              {/* Root Cause & Permanent Server Configuration Card */}
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5 text-left">
                <div className="flex items-center gap-2 text-amber-950 font-bold text-xs">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Diagnosis & Solusi Permanen Agar Tidak Pernah Expired</span>
                </div>
                <p className="text-[11px] text-amber-900 leading-relaxed">
                  {statusDiagnosticHint ||
                    'Google OAuth yang masih berstatus "Testing" di Google Cloud Console otomatis kedaluwarsa setiap 7 hari (invalid_grant). Setelah dicabut Google, token lama tidak dapat diperbarui tanpa memperbarui secret server satu kali.'}
                </p>
                <div className="bg-white border border-amber-200 rounded-xl p-3 text-[11px] text-slate-700 space-y-1.5">
                  <div className="font-bold text-slate-900">
                    Langkah Permanen di Environment Server (Tanpa Otorisasi Ulang di Aplikasi):
                  </div>
                  <ol className="list-decimal pl-4 space-y-1">
                    <li>
                      Di Google Cloud Console &rarr; <strong>OAuth Consent Screen</strong>, ubah Publishing Status dari{' '}
                      <strong>Testing</strong> menjadi <strong>In Production</strong> agar Refresh Token tidak pernah mati setelah 7 hari.
                    </li>
                    <li>
                      Perbarui <strong>GOOGLE_DRIVE_REFRESH_TOKEN</strong> satu kali di Server Secrets (atau gunakan{' '}
                      <code className="font-mono text-[10px] bg-slate-100 px-1 py-0.5 rounded">GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON</code>{' '}
                      untuk Shared Drive / Google Workspace).
                    </li>
                    <li>
                      Setelah secret tersimpan, server otomatis menyambung kembali dalam hitungan detik dan mengunggah seluruh antrean PDF tertunda tanpa tombol apa pun.
                    </li>
                  </ol>
                </div>
              </div>

              {/* Pending PDF Archive Queue Table */}
              {pendingQueueItems.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden text-left">
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="text-xs font-bold text-slate-900">
                        Antrean Pengarsipan PDF Tertunda
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] font-bold px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 whitespace-nowrap shrink-0">
                      {pendingQueueItems.length} Dokumen
                    </span>
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                    {pendingQueueItems.map((item) => (
                      <div key={item.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono tabular-nums font-bold text-slate-900">
                              {item.doc_number}
                            </span>
                            <span className="px-1.5 py-0.5 rounded border border-amber-200 bg-amber-50 text-amber-800 text-[10px] font-bold whitespace-nowrap shrink-0">
                              {item.status}
                            </span>
                            <span className="text-[10px] font-mono tabular-nums text-slate-400">
                              Retry: {item.retry_count}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-600 truncate" title={item.file_name}>
                            {item.file_name}
                          </div>
                          {item.last_error && (
                            <div className="text-[10px] text-rose-600 line-clamp-1" title={item.last_error}>
                              {item.last_error}
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap shrink-0">
                          Auto-upload saat pulih
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Connected State: Drive Explorer & Backup Tools */
            <div className="space-y-6">
              {/* Pending Archive Queue Auto-Sync Banner (while connected) */}
              {pendingQueueItems.length > 0 && (
                <div className="bg-blue-50 border border-blue-200 rounded-xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-blue-950 font-bold text-xs">
                      <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                      <span>Sinkronisasi Otomatis Antrean PDF Tertunda</span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] font-bold px-2 py-0.5 rounded bg-blue-100 border border-blue-300 text-blue-900 whitespace-nowrap shrink-0">
                      {pendingQueueItems.length} PDF
                    </span>
                  </div>
                  <div className="max-h-36 overflow-y-auto bg-white border border-blue-200 rounded-lg divide-y divide-slate-100">
                    {pendingQueueItems.map((item) => (
                      <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0 flex items-center gap-2">
                          <span className="font-mono tabular-nums font-bold text-slate-800 shrink-0">
                            {item.doc_number}
                          </span>
                          <span className="text-slate-600 truncate">{item.file_name}</span>
                        </div>
                        <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-bold text-[10px] whitespace-nowrap shrink-0">
                          {item.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Account Status Card */}
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {currentUser?.photoLink || currentUser?.photoURL ? (
                    <img
                      src={currentUser?.photoLink || currentUser?.photoURL}
                      alt="Avatar"
                      className="w-10 h-10 rounded-full border border-slate-200"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-blue-600 text-white font-black text-sm flex items-center justify-center">
                      {(accountEmail || 'L')[0].toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">
                        {currentUser?.displayName || 'Larassanti System Drive'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                        Tersambung Otomatis (Tanpa Otorisasi)
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 flex items-center gap-2 flex-wrap">
                      <span>{accountEmail}</span>
                      {storageInfo?.usageInDrive && (
                        <span className="text-[10px] text-slate-400">
                          • Terpakai: {formatBytes(storageInfo.usageInDrive)}
                          {storageInfo.limit ? ` / ${formatBytes(storageInfo.limit)}` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fetchDriveData()}
                    disabled={isLoading}
                    className="p-2 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Segarkan daftar berkas Google Drive"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                    <span>Segarkan Berkas</span>
                  </button>
                </div>
              </div>

              {/* Standard CPKB Folder Hierarchy Card */}
              <div className="bg-gradient-to-br from-slate-50 to-blue-50/40 border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Folder className="w-4 h-4 text-blue-700" />
                    <div>
                      <span className="text-xs font-black uppercase text-slate-800 tracking-wider">
                        Struktur 5 Folder Standar CPKB
                      </span>
                      <p className="text-[10px] text-slate-500 font-mono">
                        Root: /{CPKB_ROOT_FOLDER_NAME}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleInitFolders}
                    disabled={isLoading}
                    className="px-3 py-1.5 rounded-xl border border-blue-300 bg-white hover:bg-blue-50 text-blue-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-2xs disabled:opacity-50"
                  >
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>Sinkronkan Struktur Folder</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                  {CPKB_FOLDERS.map((folder, idx) => (
                    <div
                      key={folder.key}
                      className="p-2.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs space-y-0.5"
                    >
                      <div className="text-[11px] font-bold text-slate-800 flex items-center gap-1.5 truncate">
                        <span className="w-4 h-4 rounded-md bg-blue-100 text-blue-700 font-mono text-[9px] font-black flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <span className="truncate" title={folder.name}>
                          {folder.name.split(' - ')[1] || folder.name}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 line-clamp-1" title={folder.description}>
                        {folder.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Quick CPKB Backup Actions */}
              <div className="space-y-2">
                <span className="text-xs font-black uppercase text-slate-600 tracking-wider">
                  Arsip Resmi PDF CPKB ke Google Drive
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await startBatchSyncApprovedReports();
                      if (res.status === 'completed') {
                        await fetchDriveData();
                      }
                    }}
                    disabled={isLoading || batchSyncState?.status === 'running' || batchSyncState?.status === 'scanning'}
                    className="sm:col-span-2 p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 transition-colors flex items-center justify-between text-left cursor-pointer group disabled:opacity-60"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                        <Cloud className="w-3.5 h-3.5 text-emerald-700" />
                        <span>
                          {batchSyncState?.status === 'running'
                            ? `Mengunggah PDF Disetujui (${batchSyncState.uploadedCount + batchSyncState.failedCount}/${batchSyncState.pendingUpload})...`
                            : batchSyncState?.status === 'prompt' && batchSyncState.pendingUpload > 0
                            ? `Upload ${batchSyncState.pendingUpload} Laporan Disetujui yang Belum Ada di Drive (Per PDF)`
                            : 'Upload Semua Laporan QC Disetujui ke Drive (1 PDF per Laporan)'}
                        </span>
                      </div>
                      <div className="text-[11px] text-emerald-800">
                        {batchSyncState?.message || 'Otomatis memindai seluruh laporan yang sudah di-approval & mengunggah PDF resmi yang belum ada ke Folder 02 (tanpa duplikat)'}
                      </div>
                    </div>
                    {batchSyncState?.status === 'running' || batchSyncState?.status === 'scanning' ? (
                      <Loader2 className="w-4 h-4 text-emerald-700 animate-spin shrink-0" />
                    ) : (
                      <Upload className="w-4 h-4 text-emerald-700 shrink-0" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleBackupGrn}
                    disabled={isLoading}
                    className="p-3.5 rounded-xl border border-blue-200 bg-blue-50/50 hover:bg-blue-100/70 transition-colors flex items-center justify-between text-left cursor-pointer group"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-blue-900 group-hover:text-blue-950 flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5 text-blue-700" />
                        <span>Arsipkan Laporan GRN (.pdf)</span>
                      </div>
                      <div className="text-[11px] text-blue-700">
                        Kompilasi PDF resmi seluruh bukti penerimaan gudang BB & BK
                      </div>
                    </div>
                    <Upload className="w-4 h-4 text-blue-600 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={handleBackupQc}
                    disabled={isLoading}
                    className="p-3.5 rounded-xl border border-purple-200 bg-purple-50/50 hover:bg-purple-100/70 transition-colors flex items-center justify-between text-left cursor-pointer group"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-purple-900 group-hover:text-purple-950 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-purple-700" />
                        <span>Kompilasi Gabungan QC (.pdf)</span>
                      </div>
                      <div className="text-[11px] text-purple-700">
                        Gabungkan seluruh sertifikat uji & otorisasi lab dalam 1 file PDF
                      </div>
                    </div>
                    <Upload className="w-4 h-4 text-purple-600 shrink-0" />
                  </button>
                </div>
              </div>

              {/* Drive File Explorer Section */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-slate-500" />
                    <span className="text-xs font-black uppercase text-slate-700 tracking-wider">
                      Daftar Berkas Google Drive ({files.length} item)
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setIsCreatingFolder(!isCreatingFolder)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <FolderPlus className="w-3.5 h-3.5 text-blue-600" />
                      <span>Buat Folder</span>
                    </button>
                  </div>
                </div>

                {/* Create Folder Form */}
                {isCreatingFolder && (
                  <form onSubmit={handleCreateFolder} className="flex items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-xl">
                    <input
                      type="text"
                      placeholder="Nama folder baru (contoh: Arsip CPKB 2026)"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                      autoFocus
                    />
                    <button
                      type="submit"
                      disabled={isLoading || !newFolderName.trim()}
                      className="px-3 py-1.5 text-xs font-bold bg-blue-600 text-white rounded-lg hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsCreatingFolder(false)}
                      className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-700 cursor-pointer"
                    >
                      Batal
                    </button>
                  </form>
                )}

                {/* Search Bar */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    placeholder="Cari file di Google Drive..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void fetchDriveData();
                    }}
                    className="w-full pl-9 pr-20 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => fetchDriveData()}
                    className="absolute right-2 top-1.5 px-2.5 py-1 text-[11px] font-bold text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
                  >
                    Cari
                  </button>
                </div>

                {/* Folder Breadcrumb Navigation */}
                {folderTrail.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap text-[11px] bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    <button
                      type="button"
                      onClick={() => handleNavigateBreadcrumb(-1)}
                      className="font-bold text-blue-700 hover:underline cursor-pointer"
                    >
                      Semua File Drive
                    </button>
                    {folderTrail.map((item, idx) => (
                      <React.Fragment key={item.id}>
                        <span className="text-slate-400">/</span>
                        <button
                          type="button"
                          onClick={() => handleNavigateBreadcrumb(idx)}
                          className={`cursor-pointer truncate max-w-[200px] ${
                            idx === folderTrail.length - 1
                              ? 'font-bold text-slate-900'
                              : 'font-semibold text-blue-700 hover:underline'
                          }`}
                        >
                          {item.name}
                        </button>
                      </React.Fragment>
                    ))}
                  </div>
                )}

                {/* Files Table */}
                <div className="border border-slate-200 rounded-xl overflow-hidden max-h-64 overflow-y-auto">
                  {files.length === 0 ? (
                    <div className="py-8 text-center text-slate-400 text-xs">
                      {isLoading ? 'Memuat berkas...' : 'Tidak ada berkas yang ditemukan di Google Drive.'}
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs border-collapse">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px]">
                        <tr>
                          <th className="p-2.5">Nama Berkas</th>
                          <th className="p-2.5">Tipe</th>
                          <th className="p-2.5 text-right">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                        {files.map((f) => {
                          const isFolder = f.mimeType === 'application/vnd.google-apps.folder';
                          const previewUrl = googleDriveService.getFilePreviewUrl(f.id);
                          return (
                            <tr
                              key={f.id}
                              onClick={isFolder ? () => handleOpenFolder({ id: f.id, name: f.name }) : undefined}
                              className={`hover:bg-slate-50/80 transition-colors ${isFolder ? 'cursor-pointer' : ''}`}
                            >
                              <td className="p-2.5 font-sans font-medium text-slate-800 flex items-center gap-2">
                                {isFolder ? (
                                  <Folder className="w-4 h-4 text-amber-500 shrink-0" />
                                ) : (
                                  <FileText className="w-4 h-4 text-blue-500 shrink-0" />
                                )}
                                <span className={`truncate max-w-xs ${isFolder ? 'text-blue-700 font-semibold hover:underline' : ''}`} title={f.name}>
                                  {f.name}
                                </span>
                              </td>
                              <td className="p-2.5 text-slate-500">
                                {isFolder ? 'Folder' : f.mimeType.split('/').pop() || 'File'}
                              </td>
                              <td className="p-2.5 text-right font-sans" onClick={(e) => e.stopPropagation()}>
                                <div className="flex items-center justify-end gap-1.5">
                                  {isFolder ? (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenFolder({ id: f.id, name: f.name })}
                                      className="px-2 py-0.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                                      title="Buka isi folder di dalam ERP"
                                    >
                                      Buka
                                    </button>
                                  ) : (
                                    <a
                                      href={previewUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="p-1 text-blue-600 hover:text-blue-800 rounded hover:bg-blue-50"
                                      title="Buka berkas PDF/CoA langsung tanpa login Gmail"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" />
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setFileToDelete(f)}
                                    className="p-1 text-rose-500 hover:text-rose-700 rounded hover:bg-rose-50 cursor-pointer"
                                    title="Hapus file"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <div className="flex items-center gap-1.5 font-mono text-[11px]">
            <Cloud className="w-3.5 h-3.5 text-blue-600" />
            <span>Google Drive Server Proxy ({accountEmail})</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 font-semibold text-slate-700 cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>

      {/* Confirmation Dialog for Destructive Operations */}
      {fileToDelete && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in duration-100">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-5 border border-slate-200 space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h4 className="font-black text-sm text-slate-900">Konfirmasi Hapus Berkas</h4>
                <p className="text-[11px] text-slate-500">Tindakan ini tidak dapat dibatalkan</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Apakah Anda yakin ingin menghapus berkas <strong>"{fileToDelete.name}"</strong> dari Google Drive{' '}
              <strong>{accountEmail}</strong>?
            </p>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setFileToDelete(null)}
                disabled={isDeleting}
                className="px-3.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-4 py-1.5 text-xs font-bold bg-rose-600 text-white rounded-xl hover:bg-rose-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeleting ? 'Menghapus...' : 'Ya, Hapus'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
