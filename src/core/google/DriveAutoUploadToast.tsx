import React, { useEffect, useState } from 'react';
import {
  Cloud,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ExternalLink,
  Download,
  Loader2,
  X,
  Upload,
  FolderOpen,
  StopCircle,
  Info,
} from 'lucide-react';
import {
  googleDriveService,
  DriveArchiveQueueItem,
  DriveAuthState,
} from './googleDriveService';
import {
  AutoUploadJobEvent,
  BatchArchiveSyncState,
  subscribeAutoUploadJobs,
  dismissAutoUploadJob,
  uploadOfficialPdfPayload,
  downloadPdfBlob,
  subscribeBatchSyncState,
  startBatchSyncApprovedReports,
  cancelBatchSyncApprovedReports,
  dismissBatchSyncBanner,
} from './officialReportPdfService';

export const DriveAutoUploadToast: React.FC = () => {
  const [jobs, setJobs] = useState<AutoUploadJobEvent[]>([]);
  const [batchState, setBatchState] = useState<BatchArchiveSyncState | null>(null);
  const [queueItems, setQueueItems] = useState<DriveArchiveQueueItem[]>([]);
  const [driveAuth, setDriveAuth] = useState<DriveAuthState | null>(null);
  const [queueBannerDismissed, setQueueBannerDismissed] = useState(false);

  useEffect(() => {
    const unsubJobs = subscribeAutoUploadJobs((nextJobs) => {
      setJobs(nextJobs);
    });
    const unsubBatch = subscribeBatchSyncState((nextBatch) => {
      setBatchState(nextBatch);
    });
    const unsubQueue = googleDriveService.subscribeArchiveQueue((items) => {
      setQueueItems(items);
    });
    const unsubAuth = googleDriveService.subscribeAuthState((state) => {
      setDriveAuth(state);
    });
    return () => {
      unsubJobs();
      unsubBatch();
      unsubQueue();
      unsubAuth();
    };
  }, []);

  const pendingQueueItems = queueItems.filter((item) => item.status !== 'ARCHIVED');

  useEffect(() => {
    if (pendingQueueItems.length > 0) {
      setQueueBannerDismissed(false);
    }
  }, [pendingQueueItems.length]);

  // Auto-dismiss completed single-file success notifications after 12 seconds
  useEffect(() => {
    const successJobs = jobs.filter((j) => j.status === 'success');
    if (successJobs.length === 0) return;

    const timers = successJobs.map((j) =>
      setTimeout(() => {
        dismissAutoUploadJob(j.id);
      }, 12000)
    );

    return () => {
      timers.forEach((t) => clearTimeout(t));
    };
  }, [jobs]);

  const showBatchCard = batchState && batchState.status !== 'idle';
  const showQueueCard = pendingQueueItems.length > 0 && !queueBannerDismissed;

  if (jobs.length === 0 && !showBatchCard && !showQueueCard) return null;

  const progressTotal = batchState?.pendingUpload || 0;
  const progressDone = (batchState?.uploadedCount || 0) + (batchState?.failedCount || 0);
  const progressPercent =
    progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0;

  const openDriveStatusModal = () => {
    window.dispatchEvent(new CustomEvent('open-google-drive-explorer'));
  };

  return (
    <div className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2.5 w-full max-w-sm pointer-events-none px-4 sm:px-0 no-print">
      {/* Persistent Drive Archive Queue Warning Card */}
      {showQueueCard && (
        <div
          className={`pointer-events-auto rounded-2xl border shadow-xl p-3.5 text-xs transition-all animate-in fade-in slide-in-from-bottom-2 ${
            driveAuth?.isConnected
              ? 'bg-blue-50 border-blue-200 text-blue-950'
              : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="mt-0.5 shrink-0">
                {driveAuth?.isConnected ? (
                  <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600" />
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <div className="font-bold flex items-center gap-1.5 flex-wrap">
                  <Clock className="w-3.5 h-3.5 shrink-0 opacity-75" />
                  <span>Antrean Pengarsipan Drive</span>
                  <span
                    className={`font-mono tabular-nums text-[10px] font-bold px-1.5 py-0.5 rounded border whitespace-nowrap shrink-0 ${
                      driveAuth?.isConnected
                        ? 'bg-blue-100 border-blue-300 text-blue-900'
                        : 'bg-amber-100 border-amber-300 text-amber-900'
                    }`}
                  >
                    {pendingQueueItems.length} PDF
                  </span>
                </div>
                <p className="text-[11px] leading-snug opacity-90 break-words">
                  {driveAuth?.isConnected
                    ? `Menyinkronkan ${pendingQueueItems.length} PDF tertunda ke Google Drive (${driveAuth.accountEmail}) secara otomatis.`
                    : `Koneksi Google Drive (${driveAuth?.accountEmail || 'larassantisystem@gmail.com'}) terputus sementara. PDF disimpan di antrean server dan akan diunggah otomatis saat koneksi pulih.`}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setQueueBannerDismissed(true)}
              className="p-1 rounded-lg hover:bg-black/5 text-slate-500 cursor-pointer shrink-0"
              title="Tutup sementara"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 mt-2.5 pl-6">
            <button
              type="button"
              onClick={openDriveStatusModal}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-amber-300 text-amber-900 font-bold text-[11px] transition-colors cursor-pointer"
            >
              <Info className="w-3 h-3" />
              <span>Detail Status Drive</span>
            </button>
          </div>
        </div>
      )}

      {/* Batch Approved Reports Sync Card (235+ Backlog) */}
      {showBatchCard && batchState && (
        <div
          className={`pointer-events-auto rounded-2xl border shadow-xl p-3.5 text-xs transition-all animate-in fade-in slide-in-from-bottom-2 ${
            batchState.status === 'completed'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : batchState.status === 'running' || batchState.status === 'scanning'
              ? 'bg-indigo-50 border-indigo-200 text-indigo-950'
              : batchState.status === 'prompt' || batchState.status === 'cancelled'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-rose-50 border-rose-200 text-rose-950'
          }`}
        >
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="mt-0.5 shrink-0">
                {batchState.status === 'running' || batchState.status === 'scanning' ? (
                  <Loader2 className="w-4 h-4 text-indigo-600 animate-spin" />
                ) : batchState.status === 'completed' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertTriangle
                    className={`w-4 h-4 ${
                      batchState.status === 'error' ? 'text-rose-600' : 'text-amber-600'
                    }`}
                  />
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 shrink-0 opacity-75" />
                  <span className="truncate">
                    Arsip PDF Laporan Disetujui ({batchState.totalApproved || batchState.pendingUpload} Item)
                  </span>
                </div>
                <p className="text-[11px] leading-snug opacity-90 break-words">
                  {batchState.message}
                </p>
              </div>
            </div>

            {batchState.status !== 'running' && batchState.status !== 'scanning' && (
              <button
                type="button"
                onClick={dismissBatchSyncBanner}
                className="p-1 rounded-lg hover:bg-black/5 text-slate-500 cursor-pointer shrink-0"
                title="Tutup"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {batchState.status === 'running' && progressTotal > 0 && (
            <div className="mt-2.5 pl-6 space-y-1">
              <div className="w-full h-2 rounded-full bg-indigo-200/80 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-indigo-900/80">
                <span>
                  {progressDone} / {progressTotal} PDF ({progressPercent}%)
                </span>
                {batchState.alreadyInDrive > 0 && (
                  <span>{batchState.alreadyInDrive} dilewati</span>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 mt-2.5 pl-6">
            {batchState.status === 'running' && (
              <button
                type="button"
                onClick={cancelBatchSyncApprovedReports}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-indigo-300 text-indigo-800 font-bold text-[11px] transition-colors cursor-pointer"
              >
                <StopCircle className="w-3 h-3" />
                <span>Hentikan Sementara</span>
              </button>
            )}

            {(batchState.status === 'prompt' ||
              batchState.status === 'cancelled' ||
              batchState.status === 'error') && (
              <button
                type="button"
                onClick={() => {
                  void startBatchSyncApprovedReports();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] transition-colors cursor-pointer"
              >
                <Upload className="w-3 h-3" />
                <span>
                  {batchState.status === 'prompt'
                    ? `Upload Semua (${batchState.pendingUpload} PDF)`
                    : 'Lanjutkan Upload'}
                </span>
              </button>
            )}

            {(batchState.folderId || batchState.folderWebViewLink) && batchState.status !== 'running' && (
              <button
                type="button"
                onClick={() => {
                  window.dispatchEvent(
                    new CustomEvent('open-google-drive-explorer', {
                      detail: { folderId: batchState.folderId, folderName: '02 - Arsip Laporan Uji QC & Sertifikasi Mutu' },
                    })
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3 h-3" />
                <span>Lihat Folder Drive</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Single-Report Automatic Upload Cards */}
      {jobs.map((job) => {
        const isUploading = job.status === 'uploading';
        const isSuccess = job.status === 'success';
        const isQueued = job.status === 'queued';
        const isWarning = job.status === 'needs_action' || isQueued;

        return (
          <div
            key={job.id}
            className={`pointer-events-auto rounded-2xl border shadow-xl p-3.5 text-xs transition-all animate-in fade-in slide-in-from-bottom-2 ${
              isSuccess
                ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                : isUploading
                ? 'bg-blue-50 border-blue-200 text-blue-950'
                : isWarning
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-rose-50 border-rose-200 text-rose-950'
            }`}
          >
            <div className="flex items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="mt-0.5 shrink-0">
                  {isUploading ? (
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin" />
                  ) : isSuccess ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  ) : isQueued ? (
                    <Clock className="w-4 h-4 text-amber-600" />
                  ) : (
                    <AlertTriangle className={`w-4 h-4 ${isWarning ? 'text-amber-600' : 'text-rose-600'}`} />
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="font-bold flex items-center gap-1.5 flex-wrap">
                    <Cloud className="w-3.5 h-3.5 shrink-0 opacity-75" />
                    <span className="truncate">{job.documentLabel}</span>
                    {isQueued && (
                      <span className="px-1.5 py-0.5 rounded border border-amber-300 bg-amber-100 text-amber-900 text-[10px] font-bold whitespace-nowrap shrink-0">
                        Menunggu Antrean Drive
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] leading-snug opacity-90 break-words">
                    {job.message}
                  </p>
                </div>
              </div>

              {!isUploading && (
                <button
                  type="button"
                  onClick={() => dismissAutoUploadJob(job.id)}
                  className="p-1 rounded-lg hover:bg-black/5 text-slate-500 cursor-pointer shrink-0"
                  title="Tutup notifikasi"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {!isUploading && (
              <div className="flex flex-wrap items-center gap-2 mt-2.5 pl-6">
                {job.webViewLink && (
                  <a
                    href={job.webViewLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] transition-colors"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Buka di Drive</span>
                  </a>
                )}

                {(isQueued || job.status === 'needs_action') && (
                  <button
                    type="button"
                    onClick={openDriveStatusModal}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 font-bold text-[11px] transition-colors cursor-pointer"
                  >
                    <Info className="w-3 h-3" />
                    <span>Detail Status Drive</span>
                  </button>
                )}

                {job.status === 'error' && (
                  <button
                    type="button"
                    onClick={() => {
                      void uploadOfficialPdfPayload(job.payload, {
                        jobId: job.id,
                        queueMeta: job.queueMeta,
                      });
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] transition-colors cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Coba Upload Ulang</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => downloadPdfBlob(job.payload.blob, job.fileName)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold text-[11px] transition-colors cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Unduh PDF</span>
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

