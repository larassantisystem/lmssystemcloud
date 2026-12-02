import React, { useEffect, useState } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Upload,
  ExternalLink,
  FileText,
  Trash2,
  Loader2,
  Lock,
  Play,
  Send,
  RotateCcw,
  ShieldCheck,
  ArrowUpRight,
} from 'lucide-react';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';
import { googleDriveService } from '../../../../core/google/googleDriveService';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { capaService, CapaActor } from '../../services/capaService';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_DEPARTMENT_LABELS,
  CAPA_SOURCE_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
  CapaActionStatus,
  CapaEvidenceFile,
  canUserVerifyCapa,
  canUserWorkOnCapa,
  getCapaOverdueDays,
} from '../../types/capaTypes';

interface CapaDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  capa: CapaActionRecord | null;
  currentUser: CapaActor;
  onUpdated: (updated: CapaActionRecord) => void;
  onDeleted?: (deletedId: string) => void;
  onNavigateSource?: (sourceType: 'DEVIATION' | 'COMPLAINT') => void;
}

const LIFECYCLE_STEPS: { status: CapaActionStatus; label: string }[] = [
  { status: 'OPEN', label: '1. Ditugaskan' },
  { status: 'IN_PROGRESS', label: '2. Dikerjakan PIC' },
  { status: 'COMPLETED', label: '3. Menunggu Verifikasi QA' },
  { status: 'VERIFIED', label: '4. Terverifikasi & Tutup' },
];

export const CapaDetailModal: React.FC<CapaDetailModalProps> = ({
  isOpen,
  onClose,
  capa,
  currentUser,
  onUpdated,
  onDeleted,
  onNavigateSource,
}) => {
  useEscapeKey(onClose, isOpen && !!capa);

  const [progressNotes, setProgressNotes] = useState('');
  const [completionNotes, setCompletionNotes] = useState('');
  const [effectivenessNotes, setEffectivenessNotes] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');
  const [showRejectBox, setShowRejectBox] = useState(false);

  const [evidenceFiles, setEvidenceFiles] = useState<CapaEvidenceFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && capa) {
      setProgressNotes(capa.progressNotes || '');
      setCompletionNotes(capa.completionNotes || capa.progressNotes || '');
      setEffectivenessNotes(capa.effectivenessNotes || '');
      setRejectionReason('');
      setShowRejectBox(false);
      setEvidenceFiles(capa.evidenceFiles || []);
      setErrorMsg(null);
      setSuccessMsg(null);
    }
  }, [isOpen, capa?.id, capa?.updatedAt]);

  if (!isOpen || !capa) return null;

  const canWork = canUserWorkOnCapa(currentUser, capa);
  const canVerify = canUserVerifyCapa(currentUser);
  const isVerified = capa.status === 'VERIFIED';
  const overdueDays = getCapaOverdueDays(capa);
  const currentStepIdx = LIFECYCLE_STEPS.findIndex((s) => s.status === capa.status);

  const handleUploadEvidence = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setUploading(true);
    try {
      const uploaded = await googleDriveService.uploadCapaEvidenceFile(
        file,
        capa.capaNumber,
        currentUser.name
      );
      const nextFiles = [
        {
          fileId: uploaded.fileId,
          fileName: uploaded.fileName,
          mimeType: uploaded.mimeType,
          previewUrl: uploaded.previewUrl,
          webViewLink: uploaded.webViewLink,
          uploadedAt: uploaded.uploadedAt,
          uploadedBy: uploaded.uploadedBy,
        },
        ...evidenceFiles,
      ];
      setEvidenceFiles(nextFiles);
      const updated = await capaService.attachEvidenceFiles(capa, nextFiles);
      onUpdated(updated);
      setSuccessMsg(`Lampiran "${uploaded.fileName}" berhasil diunggah ke Google Drive.`);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengunggah lampiran bukti ke Google Drive.');
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveEvidence = async (fileId: string) => {
    if (isVerified) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const nextFiles = evidenceFiles.filter((f) => f.fileId !== fileId);
      setEvidenceFiles(nextFiles);
      const updated = await capaService.attachEvidenceFiles(capa, nextFiles);
      onUpdated(updated);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menghapus lampiran.');
    } finally {
      setSaving(false);
    }
  };

  const handleStartWork = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await capaService.startCapaWork(capa, currentUser, progressNotes);
      onUpdated(updated);
      setSuccessMsg('Status CAPA diperbarui menjadi Sedang Dikerjakan.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memulai pengerjaan CAPA.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProgress = async () => {
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await capaService.updateCapaProgress(
        capa,
        currentUser,
        progressNotes,
        evidenceFiles
      );
      onUpdated(updated);
      setSuccessMsg('Catatan progres pelaksanaan berhasil disimpan.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan progres.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitCompletion = async () => {
    if (!completionNotes.trim()) {
      setErrorMsg('Isi catatan hasil pelaksanaan sebelum mengajukan verifikasi QA.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await capaService.submitCapaCompletion(
        capa,
        currentUser,
        completionNotes,
        evidenceFiles
      );
      onUpdated(updated);
      setSuccessMsg('CAPA selesai dikerjakan dan telah diajukan untuk verifikasi QA/QM.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengajukan verifikasi QA.');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyAndClose = async () => {
    if (!effectivenessNotes.trim()) {
      setErrorMsg('Catatan hasil verifikasi efektivitas wajib diisi oleh QA/QM.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await capaService.verifyCapaAndClose(capa, currentUser, effectivenessNotes);
      onUpdated(updated);
      setSuccessMsg('CAPA telah diverifikasi efektif dan ditutup.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal memverifikasi CAPA.');
    } finally {
      setSaving(false);
    }
  };

  const handleReturnRevision = async () => {
    if (!rejectionReason.trim()) {
      setErrorMsg('Alasan pengembalian / revisi wajib diisi.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await capaService.returnCapaForRevision(capa, currentUser, rejectionReason);
      onUpdated(updated);
      setShowRejectBox(false);
      setSuccessMsg('CAPA dikembalikan ke PIC untuk perbaikan.');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal mengembalikan CAPA ke PIC.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!canVerify || isVerified) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await capaService.deleteCapa(capa.id);
      if (onDeleted) onDeleted(capa.id);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menghapus item CAPA.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-4xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-mono font-bold text-slate-900">{capa.capaNumber}</span>
              <span>·</span>
              <span
                className={`font-semibold ${
                  capa.actionType === 'CORRECTIVE' ? 'text-blue-700' : 'text-indigo-700'
                }`}
              >
                {CAPA_ACTION_TYPE_LABELS[capa.actionType]}
              </span>
              <span>·</span>
              <span
                className={`font-semibold ${
                  capa.severity === 'CRITICAL'
                    ? 'text-red-700'
                    : capa.severity === 'MAJOR'
                    ? 'text-amber-700'
                    : 'text-slate-600'
                }`}
              >
                {capa.severity}
              </span>
              {overdueDays > 0 && (
                <>
                  <span>·</span>
                  <span className="font-bold text-red-600 tabular-nums">
                    Terlambat {overdueDays} hari
                  </span>
                </>
              )}
            </div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
              {capa.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs text-slate-800">
          {/* 4-Stage Lifecycle Stepper */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {LIFECYCLE_STEPS.map((step, idx) => {
              const isCompleted = idx < currentStepIdx || (idx === currentStepIdx && capa.status === 'VERIFIED');
              const isCurrent = idx === currentStepIdx && capa.status !== 'VERIFIED';
              return (
                <div
                  key={step.status}
                  className={`px-3 py-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                    isCompleted
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : isCurrent
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-slate-50 border-slate-200 text-slate-500'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      isCompleted ? 'bg-emerald-600' : isCurrent ? 'bg-amber-400' : 'bg-slate-300'
                    }`}
                  />
                  <span className="truncate">{step.label}</span>
                </div>
              );
            })}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-medium flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {capa.rejectionReason && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-1">
              <div className="font-bold text-amber-900">
                Dikembalikan QA untuk Perbaikan (Revisi ke-{capa.revisionCount})
              </div>
              <p className="text-amber-900">{capa.rejectionReason}</p>
            </div>
          )}

          {/* Metadata Summary Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
            <div>
              <span className="text-[11px] text-slate-500 block">Sumber Masalah</span>
              <span className="font-semibold text-slate-900 block mt-0.5">
                {CAPA_SOURCE_LABELS[capa.sourceType]}
              </span>
              {capa.sourceNumber && (
                <div className="flex items-center gap-1 mt-0.5">
                  <span className="font-mono text-[11px] text-slate-700">{capa.sourceNumber}</span>
                  {onNavigateSource && (capa.sourceType === 'DEVIATION' || capa.sourceType === 'COMPLAINT') && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigateSource(capa.sourceType as 'DEVIATION' | 'COMPLAINT');
                      }}
                      className="text-[11px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                    >
                      Buka <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              )}
            </div>

            <div>
              <span className="text-[11px] text-slate-500 block">PIC Pelaksana</span>
              <span className="font-semibold text-slate-900 block mt-0.5">{capa.assigneeName}</span>
              <span className="text-[11px] text-slate-500 font-mono">
                NIK {capa.assigneeNik} · {CAPA_DEPARTMENT_LABELS[capa.department] || capa.department}
              </span>
            </div>

            <div>
              <span className="text-[11px] text-slate-500 block">Target Selesai</span>
              <span
                className={`font-mono font-semibold block mt-0.5 tabular-nums ${
                  overdueDays > 0 ? 'text-red-600' : 'text-slate-900'
                }`}
              >
                {formatDateDDMMMYYYY(capa.dueDate)}
              </span>
              {overdueDays > 0 ? (
                <span className="text-[11px] font-bold text-red-600 tabular-nums">
                  Terlambat {overdueDays} hari
                </span>
              ) : (
                <span className="text-[11px] text-slate-500">Sesuai jadwal</span>
              )}
            </div>

            <div>
              <span className="text-[11px] text-slate-500 block">Status Saat Ini</span>
              <span className="font-semibold text-slate-900 block mt-0.5">
                {CAPA_STATUS_LABELS[capa.status]}
              </span>
              <span className="text-[11px] text-slate-500">
                Dibuat oleh {capa.createdByName}
              </span>
            </div>
          </div>

          {/* Description & Root Cause */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 space-y-1.5">
              <h3 className="font-bold text-slate-900">Instruksi Tindakan CAPA</h3>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{capa.description}</p>
            </div>
            <div className="p-4 rounded-xl border border-slate-200 space-y-1.5">
              <h3 className="font-bold text-slate-900">Akar Masalah (Root Cause) Terkait</h3>
              <p className="text-slate-600 leading-relaxed whitespace-pre-wrap">
                {capa.rootCauseSummary || 'Mengikuti hasil investigasi pada dokumen sumber.'}
              </p>
            </div>
          </div>

          {/* Evidence Files via Server Proxy (Google Drive) */}
          <div className="p-4 rounded-xl border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-slate-900">Bukti Lampiran Pelaksanaan (Google Drive)</h3>
                <p className="text-[11px] text-slate-500">
                  Foto perbaikan, rekaman kalibrasi, daftar hadir training, atau revisi SOP terarsip otomatis di Drive.
                </p>
              </div>
              {canWork && !isVerified && (
                <label className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{uploading ? 'Mengunggah...' : 'Unggah Bukti ke Drive'}</span>
                  <input
                    type="file"
                    accept="image/*,.pdf,.doc,.docx,.xls,.xlsx"
                    className="hidden"
                    disabled={uploading}
                    onChange={handleUploadEvidence}
                  />
                </label>
              )}
            </div>

            {evidenceFiles.length === 0 ? (
              <div className="p-4 rounded-lg border border-dashed border-slate-200 text-center text-slate-500">
                Belum ada berkas bukti pelaksanaan yang diunggah.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {evidenceFiles.map((file) => {
                  const previewUrl = googleDriveService.getFilePreviewUrl(file.fileId);
                  return (
                    <div
                      key={file.fileId}
                      className="px-3 py-2.5 flex items-center justify-between gap-3 bg-white"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{file.fileName}</div>
                          <div className="text-[11px] text-slate-500">
                            Diunggah oleh {file.uploadedBy} · {formatDateDDMMMYYYY(file.uploadedAt)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={previewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <span>Lihat</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                        {canWork && !isVerified && (
                          <button
                            type="button"
                            onClick={() => handleRemoveEvidence(file.fileId)}
                            disabled={saving}
                            title="Hapus lampiran dari daftar"
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* PIC Execution Section */}
          {!isVerified && (
            <div className="p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-slate-900">Pelaksanaan Pekerjaan oleh PIC</h3>
                {!canWork && (
                  <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" /> Hanya PIC ({capa.assigneeName}) atau Departemen terkait
                  </span>
                )}
              </div>

              {capa.status === 'OPEN' && canWork && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <span className="text-slate-700">
                    Mulai pekerjaan agar QA dan pelapor mengetahui tindakan CAPA sedang ditangani.
                  </span>
                  <button
                    type="button"
                    onClick={handleStartWork}
                    disabled={saving}
                    className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Mulai Kerjakan</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Catatan Progres Lapangan
                  </label>
                  <textarea
                    rows={3}
                    disabled={!canWork || capa.status === 'COMPLETED'}
                    value={progressNotes}
                    onChange={(e) => setProgressNotes(e.target.value)}
                    placeholder="Catat perkembangan pengerjaan saat ini..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white disabled:bg-slate-50 text-slate-800"
                  />
                  {canWork && capa.status !== 'COMPLETED' && (
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={handleSaveProgress}
                        disabled={saving}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer whitespace-nowrap"
                      >
                        Simpan Progres
                      </button>
                    </div>
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Ringkasan Hasil Selesai (Untuk Verifikasi QA)
                  </label>
                  <textarea
                    rows={3}
                    disabled={!canWork || capa.status === 'COMPLETED'}
                    value={completionNotes}
                    onChange={(e) => setCompletionNotes(e.target.value)}
                    placeholder="Tuliskan hasil akhir perbaikan/pencegahan yang telah selesai dikerjakan..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white disabled:bg-slate-50 text-slate-800"
                  />
                  {canWork && (capa.status === 'OPEN' || capa.status === 'IN_PROGRESS') && (
                    <div className="mt-2 flex justify-end">
                      <button
                        type="button"
                        onClick={handleSubmitCompletion}
                        disabled={saving}
                        className="px-3.5 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Selesai & Ajukan Verifikasi QA</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* QA / QM Verification Section */}
          <div className="p-4 rounded-xl border border-slate-200 space-y-3 bg-slate-50/50">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-700" />
                <span>Verifikasi Efektivitas & Penutupan QA / Quality Manager</span>
              </h3>
              {!canVerify && !isVerified && (
                <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                  <Lock className="w-3 h-3" /> Hanya QA / Quality Manager / Admin
                </span>
              )}
            </div>

            {isVerified ? (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 space-y-1">
                <div className="font-bold text-emerald-900">
                  Terverifikasi Efektif & Ditutup oleh {capa.verifiedByName} ({capa.verifiedByNik}) ·{' '}
                  {capa.verifiedAt ? formatDateDDMMMYYYY(capa.verifiedAt) : '-'}
                </div>
                <p>{capa.effectivenessNotes}</p>
              </div>
            ) : capa.status === 'COMPLETED' ? (
              canVerify ? (
                <div className="space-y-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Hasil Pemeriksaan Efektivitas QA/QM <span className="text-red-600">*</span>
                    </label>
                    <textarea
                      rows={2}
                      value={effectivenessNotes}
                      onChange={(e) => setEffectivenessNotes(e.target.value)}
                      placeholder="Verifikasi kesesuaian bukti, perubahan SOP, atau hasil uji ulang sebelum menutup CAPA..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                    />
                  </div>

                  {showRejectBox && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                      <label className="block font-semibold text-amber-900">
                        Alasan Pengembalian / Revisi ke PIC <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                        placeholder="Jelaskan kekurangan bukti atau tindakan yang perlu diperbaiki PIC..."
                        className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white text-slate-800"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setShowRejectBox(false)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 font-semibold cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={handleReturnRevision}
                          disabled={saving}
                          className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                        >
                          Konfirmasi Kembalikan ke PIC
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {!showRejectBox ? (
                      <button
                        type="button"
                        onClick={() => setShowRejectBox(true)}
                        className="px-3.5 py-2 rounded-lg border border-amber-300 text-amber-800 hover:bg-amber-50 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Kembalikan ke PIC (Revisi)</span>
                      </button>
                    ) : (
                      <div />
                    )}

                    <button
                      type="button"
                      onClick={handleVerifyAndClose}
                      disabled={saving}
                      className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                      <span>Verifikasi Efektif & Tutup CAPA</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-slate-600">
                  PIC telah menyelesaikan tindakan ini pada{' '}
                  {capa.completedAt ? formatDateDDMMMYYYY(capa.completedAt) : '-'}. Menunggu pemeriksaan efektivitas dari tim QA/QM.
                </div>
              )
            ) : (
              <div className="text-slate-500">
                Verifikasi QA akan aktif setelah PIC menandai pekerjaan selesai dan mengajukan verifikasi.
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0 text-xs">
          <div>
            {canVerify && !isVerified && (
              <button
                type="button"
                onClick={handleDelete}
                disabled={saving}
                className="px-3 py-1.5 rounded-lg text-red-600 hover:bg-red-50 font-semibold cursor-pointer whitespace-nowrap"
              >
                Hapus Item CAPA
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer whitespace-nowrap"
          >
            Tutup Detail
          </button>
        </div>
      </div>
    </div>
  );
};
