import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  FlaskConical,
  GitBranch,
  Loader2,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
  AlertTriangle,
} from 'lucide-react';
import {
  COMPLAINT_RESOLUTION_LABELS,
  COMPLAINT_SEVERITY_LABELS,
  COMPLAINT_SOURCE_LABELS,
  COMPLAINT_STATUS_LABELS,
  COMPLAINT_VALIDITY_LABELS,
  ComparativeLabParameter,
  ComplaintCustomerResolution,
  ComplaintEvidenceFile,
  ComplaintInvestigationData,
  ComplaintValidityDecision,
  CrossDeptReviewItem,
  QualityComplaintRecord,
} from '../../types/complaintTypes';
import { complaintService } from '../../services/complaintService';
import { googleDriveService } from '../../../../core/google/googleDriveService';
import {
  autoArchiveComplaintReportPdf,
  downloadPdfBlob,
  generateComplaintReportPdf,
} from '../../../../core/google/officialReportPdfService';
import { isQualityManager } from '../../../../core/auth/permissionGuard';
import { UserProfile } from '../../../../types';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { capaService } from '../../services/capaService';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
  getCapaOverdueDays,
} from '../../types/capaTypes';
import { CapaCreateModal } from '../capa/CapaCreateModal';

interface ComplaintDetailWorkspaceProps {
  complaint: QualityComplaintRecord;
  currentUser: UserProfile;
  onBack: () => void;
  onUpdated: (updated: QualityComplaintRecord) => void;
}

type InvestigationStepTab = 'batch-evidence' | 'comparative-lab' | 'rca-review' | 'decision-approval';
type RcaSubTab = 'five-whys' | 'fishbone' | 'dept-review';

export const ComplaintDetailWorkspace: React.FC<ComplaintDetailWorkspaceProps> = ({
  complaint,
  currentUser,
  onBack,
  onUpdated,
}) => {
  const [activeStep, setActiveStep] = useState<InvestigationStepTab>('batch-evidence');
  const [rcaSubTab, setRcaSubTab] = useState<RcaSubTab>('five-whys');

  // Local editable investigation state synced from complaint prop
  const [inv, setInv] = useState<ComplaintInvestigationData>(() =>
    JSON.parse(JSON.stringify(complaint.investigation))
  );
  const [validityDecision, setValidityDecision] = useState<ComplaintValidityDecision>(
    complaint.validityDecision
  );
  const [customerResolution, setCustomerResolution] = useState<ComplaintCustomerResolution>(
    complaint.customerResolution
  );
  const [resolutionNotes, setResolutionNotes] = useState<string>(complaint.resolutionNotes || '');
  const [bpomReportNumber, setBpomReportNumber] = useState<string>(
    complaint.adverseEvent?.bpomReportNumber || ''
  );

  // Batch Recall fields
  const [recallActivated, setRecallActivated] = useState<boolean>(
    complaint.batchActions.recallActivated
  );
  const [recallScope, setRecallScope] = useState<string>(complaint.batchActions.recallScope || '');
  const [recallUnitsTotal, setRecallUnitsTotal] = useState<number>(
    complaint.batchActions.recallUnitsTotal || complaint.affectedQty || 0
  );
  const [recallUnitsRecovered, setRecallUnitsRecovered] = useState<number>(
    complaint.batchActions.recallUnitsRecovered || 0
  );
  const [recallNotes, setRecallNotes] = useState<string>(complaint.batchActions.recallNotes || '');

  // Cross-dept review builder
  const [newReviewDept, setNewReviewDept] = useState<'production' | 'warehouse' | 'rnd'>('production');
  const [newReviewPrompt, setNewReviewPrompt] = useState('');
  const [deptResponses, setDeptResponses] = useState<Record<string, string>>({});

  // Quarantine prompt
  const [quarantineNote, setQuarantineNote] = useState('');
  const [showQuarantineBox, setShowQuarantineBox] = useState(false);

  // Evidence upload role
  const [evidenceRole, setEvidenceRole] =
    useState<ComplaintEvidenceFile['evidenceRole']>('RETURNED_SAMPLE');

  // Busy states & feedback
  const [saving, setSaving] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Linked CAPAs (direct + via linkedDeviationId)
  const [linkedCapas, setLinkedCapas] = useState<CapaActionRecord[]>([]);
  const [loadingCapas, setLoadingCapas] = useState(false);
  const [showCreateCapaModal, setShowCreateCapaModal] = useState(false);

  const loadLinkedCapas = async (forceRefresh = false) => {
    setLoadingCapas(true);
    try {
      const items = await capaService.getCapasForComplaint(
        complaint.id,
        complaint.linkedDeviationId,
        forceRefresh
      );
      setLinkedCapas(items);
    } catch {
      setLinkedCapas([]);
    } finally {
      setLoadingCapas(false);
    }
  };

  useEffect(() => {
    loadLinkedCapas(true);
    const onCapaUpdated = () => loadLinkedCapas(true);
    window.addEventListener('capa_actions_updated', onCapaUpdated);
    return () => window.removeEventListener('capa_actions_updated', onCapaUpdated);
  }, [complaint.id, complaint.linkedDeviationId]);

  const pendingCapas = linkedCapas.filter((c) => c.status !== 'VERIFIED');
  const hasUnverifiedCapas = pendingCapas.length > 0;

  const openCentralCapaMenu = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('navigate-to-module', { detail: { tab: 'capa' } }));
    }
  };

  const isClosed = complaint.status === 'CLOSED';
  const userDept = currentUser.department;
  const userIsAdminOrQa = currentUser.role === 'admin' || userDept === 'quality';
  const userIsQm = isQualityManager(currentUser);

  const showToast = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 6000);
  };

  // Evidence upload directly to server Google Drive proxy
  const handleUploadMoreEvidence = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingFile(true);
    try {
      const uploaded = await googleDriveService.uploadComplaintEvidenceFile(
        file,
        complaint.complaintNumber,
        evidenceRole,
        currentUser.name
      );
      const nextFiles = [uploaded, ...complaint.evidenceFiles];
      const updated = await complaintService.updateComplaint(
        complaint.id,
        { evidenceFiles: nextFiles },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Upload Lampiran (${evidenceRole})`,
          detail: `File "${uploaded.fileName}" diunggah ke Google Drive.`,
          stage: 'BATCH_AUDIT',
        }
      );
      onUpdated(updated);
      showToast('success', `Lampiran "${uploaded.fileName}" tersimpan di Google Drive.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengunggah file lampiran ke Google Drive.');
    } finally {
      setUploadingFile(false);
    }
  };

  // Save Stage 2A: Batch Audit & Returned Sample Receipt
  const handleSaveBatchAudit = async () => {
    setSaving(true);
    try {
      const nextInv: ComplaintInvestigationData = {
        ...inv,
        batchAudit: {
          ...inv.batchAudit,
          verifiedBy: currentUser.name,
          verifiedAt: new Date().toISOString(),
        },
      };
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          status: complaint.status === 'OPEN' ? 'LAB_INVESTIGATION' : complaint.status,
          investigatedByName: complaint.investigatedByName || currentUser.name,
          investigatedByNik: complaint.investigatedByNik || currentUser.nik,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Audit Batch & Sampel Retur Diperbarui',
          detail: `Sampel Retur: ${nextInv.returnedSampleReceived ? 'Diterima' : 'Belum Diterima'}. Catatan BMR/IPC diperbarui.`,
          stage: 'BATCH_AUDIT',
        }
      );
      setInv(updated.investigation);
      onUpdated(updated);
      showToast('success', 'Data audit batch & status sampel retur berhasil disimpan.');
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan audit batch.');
    } finally {
      setSaving(false);
    }
  };

  // Stage 2B Comparative Lab parameter helpers
  const updateLabParam = (
    idx: number,
    patch: Partial<ComparativeLabParameter>
  ) => {
    setInv((prev) => {
      const copy = [...prev.comparativeParameters];
      copy[idx] = { ...copy[idx], ...patch };
      return { ...prev, comparativeParameters: copy };
    });
  };

  const addLabParam = () => {
    setInv((prev) => ({
      ...prev,
      comparativeParameters: [
        ...prev.comparativeParameters,
        {
          id: `cmp-param-${Date.now()}`,
          parameterName: 'Parameter Tambahan',
          unit: '-',
          initialSpecValue: '-',
          retainedSampleResult: '',
          returnedSampleResult: '',
          isOosRetained: false,
          isOosReturned: false,
        },
      ],
    }));
  };

  const removeLabParam = (idx: number) => {
    setInv((prev) => ({
      ...prev,
      comparativeParameters: prev.comparativeParameters.filter((_, i) => i !== idx),
    }));
  };

  const handleSaveLabComparison = async () => {
    setSaving(true);
    try {
      const nextInv: ComplaintInvestigationData = {
        ...inv,
        labAnalystName: currentUser.name,
        labTestedAt: new Date().toISOString(),
      };
      const hasOosRetained = nextInv.comparativeParameters.some((p) => p.isOosRetained);
      const hasOosReturned = nextInv.comparativeParameters.some((p) => p.isOosReturned);
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          status:
            complaint.status === 'OPEN' || complaint.status === 'LAB_INVESTIGATION'
              ? 'LAB_INVESTIGATION'
              : complaint.status,
          investigatedByName: currentUser.name,
          investigatedByNik: currentUser.nik,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Uji Lab Komparatif Disimpan',
          detail: `Retained OOS: ${hasOosRetained ? 'YA' : 'Tidak'} | Sampel Retur OOS: ${hasOosReturned ? 'YA' : 'Tidak'}. ${nextInv.labConclusion || ''}`,
          stage: 'LAB_TEST',
        }
      );
      setInv(updated.investigation);
      onUpdated(updated);
      showToast('success', 'Hasil uji komparatif 3-arah tersimpan permanen.');
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan hasil uji komparatif.');
    } finally {
      setSaving(false);
    }
  };

  // Stage 2C: Save 5-Why, Fishbone 5M, Technical Summary
  const handleSaveRca = async () => {
    setSaving(true);
    try {
      const nextInv: ComplaintInvestigationData = {
        ...inv,
        rootCauseFiveWhys: {
          ...inv.rootCauseFiveWhys,
          category: inv.fishbone5M.primaryFactor,
          summary: inv.technicalSummary || inv.rootCauseFiveWhys.summary,
        },
      };
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          status:
            nextInv.departmentReviews.some((r) => r.status === 'PENDING')
              ? 'CROSS_DEPT_REVIEW'
              : 'WAITING_QM_APPROVAL',
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Analisis Akar Masalah (5-Why & Fishbone 5M) Disimpan',
          detail: `Faktor dominan: ${nextInv.fishbone5M.primaryFactor}. ${nextInv.technicalSummary || ''}`,
          stage: 'RCA_REVIEW',
        }
      );
      setInv(updated.investigation);
      onUpdated(updated);
      showToast('success', 'Analisis 5-Why, Fishbone 5M & ringkasan teknis disimpan.');
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan RCA.');
    } finally {
      setSaving(false);
    }
  };

  // Stage 2C: Request Review from Production / Warehouse / RnD
  const handleRequestDeptReview = async () => {
    if (!newReviewPrompt.trim()) {
      showToast('error', 'Tuliskan pertanyaan atau hal yang harus diperiksa departemen terkait.');
      return;
    }
    const labels: Record<'production' | 'warehouse' | 'rnd', string> = {
      production: 'Produksi (Mixing & Filling)',
      warehouse: 'Warehouse (Gudang & Pengiriman)',
      rnd: 'R&D (Formula & Kemasan)',
    };
    const newItem: CrossDeptReviewItem = {
      id: `rev-${Date.now()}`,
      department: newReviewDept,
      departmentLabel: labels[newReviewDept],
      status: 'PENDING',
      requestedBy: `${currentUser.name} (${currentUser.nik})`,
      requestedAt: new Date().toISOString(),
      questionPrompt: newReviewPrompt.trim(),
    };
    const nextReviews = [...inv.departmentReviews, newItem];
    const nextInv = { ...inv, departmentReviews: nextReviews };

    setSaving(true);
    try {
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          status: 'CROSS_DEPT_REVIEW',
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Permintaan Review ke ${labels[newReviewDept]}`,
          detail: newItem.questionPrompt,
          stage: 'RCA_REVIEW',
        }
      );
      setInv(updated.investigation);
      onUpdated(updated);
      setNewReviewPrompt('');
      showToast('success', `Permintaan verifikasi dikirim ke tim ${labels[newReviewDept]}.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengirim permintaan review.');
    } finally {
      setSaving(false);
    }
  };

  // Stage 2C: Submit Department Review Response
  const handleSubmitDeptResponse = async (reviewId: string) => {
    const answer = (deptResponses[reviewId] || '').trim();
    if (!answer) {
      showToast('error', 'Isi catatan hasil pemeriksaan departemen terlebih dahulu.');
      return;
    }

    const nextReviews: CrossDeptReviewItem[] = inv.departmentReviews.map((r) =>
      r.id === reviewId
        ? {
            ...r,
            status: 'COMPLETED',
            responseNotes: answer,
            respondedByName: currentUser.name,
            respondedByNik: currentUser.nik,
            respondedAt: new Date().toISOString(),
          }
        : r
    );
    const targetRev = nextReviews.find((r) => r.id === reviewId);
    const allCompleted = nextReviews.every((r) => r.status === 'COMPLETED');
    const nextInv = { ...inv, departmentReviews: nextReviews };

    setSaving(true);
    try {
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          status: allCompleted ? 'WAITING_QM_APPROVAL' : 'CROSS_DEPT_REVIEW',
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Tanggapan Review ${targetRev?.departmentLabel || ''}`,
          detail: answer,
          stage: 'RCA_REVIEW',
        }
      );
      setInv(updated.investigation);
      onUpdated(updated);
      showToast('success', 'Hasil verifikasi departemen berhasil dicatat.');
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan tanggapan departemen.');
    } finally {
      setSaving(false);
    }
  };

  // Stage 2D: Trigger Stock Quarantine Hold
  const handleTriggerQuarantine = async () => {
    setSaving(true);
    try {
      const updated = await complaintService.triggerBatchQuarantine(
        complaint,
        quarantineNote.trim() || 'Penahanan stok batch akibat temuan investigasi keluhan.',
        currentUser
      );
      onUpdated(updated);
      setShowQuarantineBox(false);
      setQuarantineNote('');
      showToast('success', `Karantina sisa stok batch ${complaint.batchNumber} berhasil diaktifkan.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengaktifkan karantina stok batch.');
    } finally {
      setSaving(false);
    }
  };

  // Stage 2D: Escalate to Deviation & CAPA
  const handleEscalateCapa = async () => {
    setSaving(true);
    try {
      const res = await complaintService.escalateToDeviationCapa(
        { ...complaint, investigation: inv },
        currentUser
      );
      onUpdated(res.complaint);
      showToast('success', `Tiket Deviasi & CAPA ${res.deviationNumber} berhasil dibuat otomatis.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal membuat tiket Deviasi & CAPA.');
    } finally {
      setSaving(false);
    }
  };

  // Stage 2D: Save Resolution / Recall Draft or Finalize QM Approval + Auto PDF to Drive
  const handleSaveDecisionDraft = async () => {
    setSaving(true);
    try {
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: inv,
          validityDecision,
          customerResolution,
          resolutionNotes,
          adverseEvent: complaint.adverseEvent
            ? { ...complaint.adverseEvent, bpomReportNumber }
            : undefined,
          batchActions: {
            ...complaint.batchActions,
            recallActivated,
            recallScope,
            recallUnitsTotal,
            recallUnitsRecovered,
            recallNoticeDate: recallActivated
              ? complaint.batchActions.recallNoticeDate || new Date().toISOString().slice(0, 10)
              : undefined,
            recallNotes,
          },
          status:
            complaint.status === 'CLOSED' ? 'CLOSED' : 'WAITING_QM_APPROVAL',
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Rancangan Putusan & Resolusi Disimpan',
          detail: `Validitas: ${COMPLAINT_VALIDITY_LABELS[validityDecision]} · Resolusi: ${COMPLAINT_RESOLUTION_LABELS[customerResolution]}`,
          stage: 'BATCH_ACTION',
        }
      );
      onUpdated(updated);
      showToast('success', 'Rancangan putusan diajukan untuk otorisasi Quality Manager.');
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan rancangan putusan.');
    } finally {
      setSaving(false);
    }
  };

  const handleQmApproveAndClose = async () => {
    if (!userIsQm) {
      showToast('error', 'Hanya Quality Manager atau Admin yang berhak mensahkan penutupan akhir.');
      return;
    }
    if (validityDecision === 'PENDING' || customerResolution === 'PENDING') {
      showToast('error', 'Pilih keputusan validitas dan resolusi pelanggan terlebih dahulu.');
      return;
    }
    if (
      (complaint.severity === 'CRITICAL' || complaint.sourceType === 'ADVERSE_EVENT') &&
      (!inv.labConclusion.trim() || !inv.technicalSummary.trim())
    ) {
      showToast(
        'error',
        'Kasus Critical / Efek Samping KTD wajib melengkapi Kesimpulan Lab (Tahap 2B) dan Ringkasan Teknis RCA (Tahap 2C) sebelum ditutup.'
      );
      return;
    }

    setSaving(true);
    try {
      const eligibility = await capaService.checkSourceClosureEligibility(
        'COMPLAINT',
        complaint.id,
        complaint.linkedDeviationId
      );
      if (!eligibility.canClose) {
        showToast(
          'error',
          eligibility.reason ||
            'Keluhan tidak dapat ditutup sebelum seluruh item CAPA terkait berstatus Terverifikasi QA.'
        );
        setSaving(false);
        return;
      }

      const closedAt = new Date().toISOString();
      let updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: inv,
          validityDecision,
          customerResolution,
          resolutionNotes,
          adverseEvent: complaint.adverseEvent
            ? { ...complaint.adverseEvent, bpomReportNumber }
            : undefined,
          batchActions: {
            ...complaint.batchActions,
            recallActivated,
            recallScope,
            recallUnitsTotal,
            recallUnitsRecovered,
            recallNoticeDate: recallActivated
              ? complaint.batchActions.recallNoticeDate || closedAt.slice(0, 10)
              : undefined,
            recallNotes,
          },
          status: 'CLOSED',
          approvedByName: currentUser.name,
          approvedByNik: currentUser.nik,
          closedAt,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Otorisasi Quality Manager — Kasus Ditutup (CLOSED)',
          detail: `Disahkan oleh ${currentUser.name} (${currentUser.nik}). Validitas: ${COMPLAINT_VALIDITY_LABELS[validityDecision]}.`,
          stage: 'QM_APPROVAL',
        }
      );

      // Generate & auto-upload official PDF report to Google Drive
      setPdfBusy(true);
      const archiveRes = await autoArchiveComplaintReportPdf(updated);
      if (archiveRes.ok && archiveRes.file) {
        updated = await complaintService.updateComplaint(
          updated.id,
          {
            pdfDriveFileId: archiveRes.file.id,
            pdfDriveUrl: googleDriveService.getFilePreviewUrl(archiveRes.file.id),
          },
          {
            actorName: currentUser.name,
            actorNik: currentUser.nik,
            actorDepartment: currentUser.department,
            actionTitle: 'Laporan PDF Resmi Diarsipkan ke Google Drive',
            detail: `File "${archiveRes.file.name}" berhasil diunggah ke folder Keluhan Pelanggan & Cosmetovigilance.`,
            stage: 'PDF_ARCHIVE',
          }
        );
        showToast('success', 'Kasus disahkan QM dan laporan PDF resmi otomatis tersimpan di Google Drive.');
      } else {
        showToast(
          'error',
          `Kasus ditutup, namun upload PDF Drive gagal: ${archiveRes.errorMessage || 'Periksa koneksi Drive'}`
        );
      }

      onUpdated(updated);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengesahkan penutupan keluhan.');
    } finally {
      setSaving(false);
      setPdfBusy(false);
    }
  };

  const handleDownloadPdf = async () => {
    setPdfBusy(true);
    try {
      const payload = await generateComplaintReportPdf({
        ...complaint,
        investigation: inv,
        validityDecision,
        customerResolution,
        resolutionNotes,
      });
      downloadPdfBlob(payload.blob, payload.fileName);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal membuat file PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  const handleManualArchivePdf = async () => {
    setPdfBusy(true);
    try {
      const archiveRes = await autoArchiveComplaintReportPdf(complaint);
      if (archiveRes.ok && archiveRes.file) {
        const updated = await complaintService.updateComplaint(
          complaint.id,
          {
            pdfDriveFileId: archiveRes.file.id,
            pdfDriveUrl: googleDriveService.getFilePreviewUrl(archiveRes.file.id),
          },
          {
            actorName: currentUser.name,
            actorNik: currentUser.nik,
            actorDepartment: currentUser.department,
            actionTitle: 'Arsip Ulang PDF ke Google Drive',
            detail: `File "${archiveRes.file.name}" berhasil diunggah.`,
            stage: 'PDF_ARCHIVE',
          }
        );
        onUpdated(updated);
        showToast('success', 'Laporan PDF resmi berhasil diunggah ke Google Drive.');
      } else {
        showToast('error', archiveRes.errorMessage || 'Gagal mengarsipkan PDF.');
      }
    } finally {
      setPdfBusy(false);
    }
  };

  const oosRetainedCount = inv.comparativeParameters.filter((p) => p.isOosRetained).length;
  const oosReturnedCount = inv.comparativeParameters.filter((p) => p.isOosReturned).length;

  return (
    <div className="space-y-5">
      {/* Top Action & Context Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-3 flex-wrap">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Kembali ke Daftar</span>
              </button>
              <h1 className="text-lg font-bold text-slate-900 font-mono tabular-nums">
                {complaint.complaintNumber}
              </h1>
              <span
                className={`text-xs font-semibold ${
                  complaint.status === 'CLOSED'
                    ? 'text-emerald-700'
                    : complaint.severity === 'CRITICAL'
                    ? 'text-red-700'
                    : 'text-amber-700'
                }`}
              >
                {COMPLAINT_STATUS_LABELS[complaint.status]}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold text-slate-900">{complaint.productName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">Batch {complaint.batchNumber}</span>
              <span aria-hidden="true">·</span>
              <span>{COMPLAINT_SOURCE_LABELS[complaint.sourceType]}</span>
              <span aria-hidden="true">·</span>
              <span>{COMPLAINT_SEVERITY_LABELS[complaint.severity]}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Masuk {formatDateDDMMMYYYY(complaint.createdAt)}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={pdfBusy}
              className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh PDF</span>
            </button>
            {complaint.pdfDriveFileId ? (
              <a
                href={googleDriveService.getFilePreviewUrl(complaint.pdfDriveFileId)}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Lihat PDF Arsip Drive</span>
              </a>
            ) : (
              isClosed && (
                <button
                  type="button"
                  onClick={handleManualArchivePdf}
                  disabled={pdfBusy}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {pdfBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>Arsipkan PDF ke Drive</span>
                </button>
              )
            )}
          </div>
        </div>

        {/* Stepper Tabs */}
        <div className="mt-5 pt-4 border-t border-slate-200 flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              { id: 'batch-evidence', label: '2A. Audit Batch & Bukti', icon: FileText },
              { id: 'comparative-lab', label: '2B. Uji Lab Komparatif', icon: FlaskConical },
              { id: 'rca-review', label: '2C. RCA (5-Why / 5M) & Review Divisi', icon: GitBranch },
              { id: 'decision-approval', label: '2D. Putusan, Karantina/CAPA & QM', icon: ShieldAlert },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeStep === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveStep(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-medium flex items-center gap-2 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Split Workspace: Main Investigation Left + Audit Timeline Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 space-y-5">
          {/* STAGE 2A: AUDIT BATCH & BUKTI */}
          {activeStep === 'batch-evidence' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-6">
              <div className="space-y-2">
                <h2 className="text-sm font-bold text-slate-900">Ringkasan Laporan Keluhan</h2>
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-2">
                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-slate-600">
                    <span>
                      Pelapor: <strong className="text-slate-900">{complaint.reporterName}</strong>
                    </span>
                    <span>
                      Klien/Perusahaan: <strong className="text-slate-900">{complaint.customerCompany || '-'}</strong>
                    </span>
                    <span>
                      Kontak: <strong className="text-slate-900">{complaint.reporterContact || '-'}</strong>
                    </span>
                    <span className="tabular-nums">
                      Terdampak: <strong className="text-slate-900">{complaint.affectedQty} {complaint.affectedUnit}</strong>
                    </span>
                  </div>
                  <p className="text-slate-800 leading-relaxed pt-1">{complaint.complaintDescription}</p>
                </div>

                {complaint.sourceType === 'ADVERSE_EVENT' && complaint.adverseEvent && (
                  <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
                    <div className="font-bold">Detail Efek Samping / KTD CPKB</div>
                    <div>Gejala: {complaint.adverseEvent.symptoms}</div>
                    <div>
                      Onset: {complaint.adverseEvent.onsetDuration} · Medis:{' '}
                      {complaint.adverseEvent.medicalAttentionRequired ? 'Ya' : 'Tidak'} · Wajib BPOM:{' '}
                      {complaint.adverseEvent.bpomCosmetovigilanceRequired ? 'Ya' : 'Tidak'}
                    </div>
                  </div>
                )}
              </div>

              {/* Batch Genealogy & Retained Sample */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <h3 className="text-sm font-bold text-slate-900">2A. Penelusuran Batch IPC & Retained Sample</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Referensi Uji IPC</div>
                    <div className="font-mono font-bold text-slate-900 mt-1">
                      {inv.batchAudit.ipcBulkNo || complaint.linkedIpcRef || 'Input Manual'}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      Status: {inv.batchAudit.ipcBulkStatus || '-'}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Lokasi Retained Sample</div>
                    <div className="font-mono font-bold text-slate-900 mt-1">
                      {inv.batchAudit.retainedSampleRack ? `Rak ${inv.batchAudit.retainedSampleRack}` : 'Belum Terdata'}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      Stok: {inv.batchAudit.retainedSampleQty || '-'} · Exp: {inv.batchAudit.retainedSampleExpiry || '-'}
                    </div>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-500">Penerimaan Sampel Retur</div>
                    <label className="mt-1.5 inline-flex items-center gap-2 font-semibold text-slate-900 cursor-pointer">
                      <input
                        type="checkbox"
                        disabled={isClosed || !userIsAdminOrQa}
                        checked={inv.returnedSampleReceived}
                        onChange={(e) =>
                          setInv((prev) => ({
                            ...prev,
                            returnedSampleReceived: e.target.checked,
                            returnedSampleReceivedAt: e.target.checked
                              ? prev.returnedSampleReceivedAt || new Date().toISOString().slice(0, 10)
                              : undefined,
                          }))
                        }
                      />
                      <span>{inv.returnedSampleReceived ? 'Sudah Diterima Lab' : 'Belum Diterima'}</span>
                    </label>
                  </div>
                </div>

                {inv.returnedSampleReceived && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 block">Tanggal Terima Sampel Retur</label>
                      <input
                        type="date"
                        disabled={isClosed || !userIsAdminOrQa}
                        value={inv.returnedSampleReceivedAt || ''}
                        onChange={(e) =>
                          setInv((prev) => ({ ...prev, returnedSampleReceivedAt: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-slate-700 block">Kondisi Fisik Segel & Kemasan Retur</label>
                      <input
                        type="text"
                        disabled={isClosed || !userIsAdminOrQa}
                        value={inv.returnedSampleCondition || ''}
                        onChange={(e) =>
                          setInv((prev) => ({ ...prev, returnedSampleCondition: e.target.value }))
                        }
                        placeholder="Contoh: Segel terbuka sebagian, tutup botol retak"
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">
                    Catatan Audit Catatan Bets (BMR/BPR), Penimbangan & Penyimpanan
                  </label>
                  <textarea
                    rows={3}
                    disabled={isClosed || !userIsAdminOrQa}
                    value={inv.batchAudit.bmrAuditNotes || ''}
                    onChange={(e) =>
                      setInv((prev) => ({
                        ...prev,
                        batchAudit: { ...prev.batchAudit, bmrAuditNotes: e.target.value },
                      }))
                    }
                    placeholder="Catat hasil penelusuran log mixing, kalibrasi timbangan, suhu gudang, atau riwayat rework..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>

                {!isClosed && userIsAdminOrQa && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleSaveBatchAudit}
                      disabled={saving}
                      className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {saving ? 'Menyimpan...' : 'Simpan Audit Batch & Retur'}
                    </button>
                  </div>
                )}
              </div>

              {/* Evidence Drive Files */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    Lampiran Bukti Google Drive ({complaint.evidenceFiles.length})
                  </h3>
                  {!isClosed && (
                    <div className="flex items-center gap-2">
                      <select
                        value={evidenceRole}
                        onChange={(e) =>
                          setEvidenceRole(e.target.value as ComplaintEvidenceFile['evidenceRole'])
                        }
                        className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                      >
                        <option value="CUSTOMER_PROOF">Bukti Pelanggan</option>
                        <option value="RETURNED_SAMPLE">Foto Sampel Retur</option>
                        <option value="LAB_RETEST">Dokumentasi Uji Lab</option>
                      </select>
                      <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap">
                        {uploadingFile ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>{uploadingFile ? 'Mengunggah...' : 'Upload ke Drive'}</span>
                        <input
                          type="file"
                          disabled={uploadingFile}
                          accept="image/*,application/pdf,video/*"
                          onChange={handleUploadMoreEvidence}
                          className="hidden"
                        />
                      </label>
                    </div>
                  )}
                </div>

                {complaint.evidenceFiles.length === 0 ? (
                  <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                    Belum ada foto atau dokumen bukti terlampir pada tiket ini.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {complaint.evidenceFiles.map((ev) => (
                      <a
                        key={ev.fileId}
                        href={googleDriveService.getFilePreviewUrl(ev.fileId)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 hover:bg-slate-50 transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">{ev.fileName}</div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {ev.evidenceRole} · {ev.uploadedBy}
                          </div>
                        </div>
                        <ExternalLink className="w-4 h-4 text-slate-400 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STAGE 2B: UJI LAB KOMPARATIF 3-ARAH */}
          {activeStep === 'comparative-lab' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    2B. Uji Lab Komparatif: Spec Awal vs Retained Sample vs Sampel Retur
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Bandingkan sampel pertinggal QA dengan barang retur untuk memastikan sumber penyimpangan.
                  </p>
                </div>
                {!isClosed && userIsAdminOrQa && (
                  <button
                    type="button"
                    onClick={addLabParam}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Parameter</span>
                  </button>
                )}
              </div>

              {(oosRetainedCount > 0 || oosReturnedCount > 0) && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex items-center justify-between gap-3">
                  <span>
                    Terdeteksi penyimpangan (OOS):{' '}
                    <strong>{oosRetainedCount} parameter pada Retained Sample</strong> ·{' '}
                    <strong>{oosReturnedCount} parameter pada Sampel Retur</strong>.
                    {oosRetainedCount > 0
                      ? ' Cacat terkonfirmasi pada sampel pabrik — pertimbangkan Karantina Batch & CAPA.'
                      : ' Retained Sample tetap memenuhi syarat.'}
                  </span>
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-3">Parameter Uji</th>
                      <th className="py-2.5 px-3">Spec Rilis Awal</th>
                      <th className="py-2.5 px-3">Hasil Retained Sample</th>
                      <th className="py-2.5 px-3">Hasil Sampel Retur</th>
                      <th className="py-2.5 px-3 text-center">OOS</th>
                      {!isClosed && userIsAdminOrQa && <th className="py-2.5 px-2"></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {inv.comparativeParameters.map((row, idx) => (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="p-2 min-w-[170px]">
                          <input
                            type="text"
                            disabled={isClosed || !userIsAdminOrQa}
                            value={row.parameterName}
                            onChange={(e) => updateLabParam(idx, { parameterName: e.target.value })}
                            className="w-full px-2 py-1.5 border border-slate-200 rounded text-xs font-medium"
                          />
                        </td>
                        <td className="p-2 min-w-[140px]">
                          <input
                            type="text"
                            disabled={isClosed || !userIsAdminOrQa}
                            value={row.initialSpecValue}
                            onChange={(e) => updateLabParam(idx, { initialSpecValue: e.target.value })}
                            className="w-full px-2 py-1.5 border border-slate-200 rounded text-xs font-mono tabular-nums"
                          />
                        </td>
                        <td className="p-2 min-w-[150px]">
                          <input
                            type="text"
                            disabled={isClosed || !userIsAdminOrQa}
                            value={row.retainedSampleResult}
                            onChange={(e) => updateLabParam(idx, { retainedSampleResult: e.target.value })}
                            placeholder="Hasil uji rak QA"
                            className={`w-full px-2 py-1.5 border rounded text-xs font-mono tabular-nums ${
                              row.isOosRetained ? 'border-red-300 bg-red-50 text-red-900' : 'border-slate-200'
                            }`}
                          />
                        </td>
                        <td className="p-2 min-w-[150px]">
                          <input
                            type="text"
                            disabled={isClosed || !userIsAdminOrQa}
                            value={row.returnedSampleResult}
                            onChange={(e) => updateLabParam(idx, { returnedSampleResult: e.target.value })}
                            placeholder="Hasil sampel retur"
                            className={`w-full px-2 py-1.5 border rounded text-xs font-mono tabular-nums ${
                              row.isOosReturned ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200'
                            }`}
                          />
                        </td>
                        <td className="p-2 whitespace-nowrap">
                          <div className="flex flex-col gap-1 text-[11px]">
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={isClosed || !userIsAdminOrQa}
                                checked={row.isOosRetained}
                                onChange={(e) => updateLabParam(idx, { isOosRetained: e.target.checked })}
                              />
                              <span className={row.isOosRetained ? 'text-red-700 font-semibold' : 'text-slate-600'}>
                                Retained
                              </span>
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={isClosed || !userIsAdminOrQa}
                                checked={row.isOosReturned}
                                onChange={(e) => updateLabParam(idx, { isOosReturned: e.target.checked })}
                              />
                              <span className={row.isOosReturned ? 'text-amber-700 font-semibold' : 'text-slate-600'}>
                                Retur
                              </span>
                            </label>
                          </div>
                        </td>
                        {!isClosed && userIsAdminOrQa && (
                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() => removeLabParam(idx)}
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                              title="Hapus Baris"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-slate-700 block">
                  Kesimpulan Analis QC Laboratorium
                </label>
                <textarea
                  rows={3}
                  disabled={isClosed || !userIsAdminOrQa}
                  value={inv.labConclusion}
                  onChange={(e) => setInv((prev) => ({ ...prev, labConclusion: e.target.value }))}
                  placeholder="Simpulkan perbandingan antara Retained Sample dan Sampel Retur (mis. Retained memenuhi spek, retur mengalami pemisahan fase akibat paparan panas)..."
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              {!isClosed && userIsAdminOrQa && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveLabComparison}
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                  >
                    {saving ? 'Menyimpan...' : 'Simpan Hasil Uji Komparatif'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STAGE 2C: RCA (5-WHY + FISHBONE 5M) & REVIEW LINTAS DEPARTEMEN */}
          {activeStep === 'rca-review' && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    2C. Analisis Akar Masalah (5-Why, Fishbone 5M) & Review Departemen
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    QA memimpin analisis akar penyebab dan dapat meminta verifikasi teknis ke Produksi, Gudang, atau R&D.
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  {(
                    [
                      { id: 'five-whys', label: '5-Why' },
                      { id: 'fishbone', label: 'Fishbone 5M' },
                      { id: 'dept-review', label: `Review Divisi (${inv.departmentReviews.length})` },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setRcaSubTab(st.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                        rcaSubTab === st.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              {rcaSubTab === 'five-whys' && (
                <div className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 block">Pernyataan Masalah Utama</label>
                    <input
                      type="text"
                      disabled={isClosed || !userIsAdminOrQa}
                      value={inv.rootCauseFiveWhys.problemStatement}
                      onChange={(e) =>
                        setInv((prev) => ({
                          ...prev,
                          rootCauseFiveWhys: {
                            ...prev.rootCauseFiveWhys,
                            problemStatement: e.target.value,
                          },
                        }))
                      }
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                  {(['why1', 'why2', 'why3', 'why4', 'why5'] as const).map((field, i) => (
                    <div key={field} className="space-y-1">
                      <label className="text-xs font-medium text-slate-600 block">
                        Mengapa {i + 1} (Why {i + 1})
                      </label>
                      <input
                        type="text"
                        disabled={isClosed || !userIsAdminOrQa}
                        value={inv.rootCauseFiveWhys[field] || ''}
                        onChange={(e) =>
                          setInv((prev) => ({
                            ...prev,
                            rootCauseFiveWhys: {
                              ...prev.rootCauseFiveWhys,
                              [field]: e.target.value,
                            },
                          }))
                        }
                        placeholder={`Lapisan penyebab ke-${i + 1}...`}
                        className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>
                  ))}
                </div>
              )}

              {rcaSubTab === 'fishbone' && (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 block">Faktor Penyebab Dominan (5M)</label>
                    <select
                      disabled={isClosed || !userIsAdminOrQa}
                      value={inv.fishbone5M.primaryFactor}
                      onChange={(e) =>
                        setInv((prev) => ({
                          ...prev,
                          fishbone5M: {
                            ...prev.fishbone5M,
                            primaryFactor: e.target.value as any,
                          },
                        }))
                      }
                      className="w-full sm:w-72 px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="METHOD">METHOD (Prosedur / SOP / Proses)</option>
                      <option value="MACHINE">MACHINE (Mesin / Alat / Kalibrasi)</option>
                      <option value="MATERIAL">MATERIAL (Bahan Baku / Kemas)</option>
                      <option value="MAN">MAN (Operator / Human Error)</option>
                      <option value="ENVIRONMENT">ENVIRONMENT (Suhu / Kelembapan / Ekspedisi)</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {(
                      [
                        { key: 'man', label: 'Man (SDM / Operator / Pelatihan)' },
                        { key: 'machine', label: 'Machine (Mesin Mixing / Filling / Torsi)' },
                        { key: 'material', label: 'Material (Bahan Baku / Kemas Primer)' },
                        { key: 'method', label: 'Method (SOP / Instruksi Kerja / Pengujian)' },
                        { key: 'environment', label: 'Environment (Suhu Ruang / Gudang / Ekspedisi)' },
                      ] as const
                    ).map((item) => (
                      <div key={item.key} className="space-y-1">
                        <label className="text-xs font-medium text-slate-700 block">{item.label}</label>
                        <textarea
                          rows={2}
                          disabled={isClosed || !userIsAdminOrQa}
                          value={inv.fishbone5M[item.key]}
                          onChange={(e) =>
                            setInv((prev) => ({
                              ...prev,
                              fishbone5M: { ...prev.fishbone5M, [item.key]: e.target.value },
                            }))
                          }
                          placeholder={`Analisis aspek ${item.key.toUpperCase()}...`}
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {rcaSubTab !== 'dept-review' && (
                <div className="pt-3 border-t border-slate-200 space-y-3">
                  <div className="space-y-1">
                    <label className="text-xs font-semibold text-slate-700 block">
                      Ringkasan Teknis Akhir Akar Masalah (Masuk ke Laporan PDF Resmi)
                    </label>
                    <textarea
                      rows={3}
                      disabled={isClosed || !userIsAdminOrQa}
                      value={inv.technicalSummary}
                      onChange={(e) => setInv((prev) => ({ ...prev, technicalSummary: e.target.value }))}
                      placeholder="Tuliskan kesimpulan akar masalah yang jelas, objektif, dan dapat dipertanggungjawabkan..."
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>

                  {!isClosed && userIsAdminOrQa && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleSaveRca}
                        disabled={saving}
                        className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {saving ? 'Menyimpan...' : 'Simpan Analisis RCA'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {rcaSubTab === 'dept-review' && (
                <div className="space-y-4">
                  {!isClosed && userIsAdminOrQa && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                        <Users className="w-4 h-4 text-slate-600" />
                        <span>Tugaskan Review Lintas Departemen</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          value={newReviewDept}
                          onChange={(e) => setNewReviewDept(e.target.value as any)}
                          className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        >
                          <option value="production">Produksi (Mixing & Filling)</option>
                          <option value="warehouse">Warehouse (Gudang & Kirim)</option>
                          <option value="rnd">R&D (Formula & Kemas)</option>
                        </select>
                        <input
                          type="text"
                          value={newReviewPrompt}
                          onChange={(e) => setNewReviewPrompt(e.target.value)}
                          placeholder="Contoh: Cek log setting mesin capping & suhu ruang filling batch ini"
                          className="sm:col-span-2 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleRequestDeptReview}
                          disabled={saving}
                          className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                        >
                          Kirim Permintaan Review
                        </button>
                      </div>
                    </div>
                  )}

                  {inv.departmentReviews.length === 0 ? (
                    <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-500">
                      Belum ada permintaan review lintas departemen untuk keluhan ini.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {inv.departmentReviews.map((rev) => {
                        const canReply =
                          !isClosed &&
                          rev.status === 'PENDING' &&
                          (currentUser.role === 'admin' ||
                            currentUser.department === rev.department ||
                            currentUser.department === 'quality');
                        return (
                          <div key={rev.id} className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900">{rev.departmentLabel}</span>
                              <span
                                className={`text-xs font-semibold ${
                                  rev.status === 'COMPLETED' ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {rev.status === 'COMPLETED' ? 'Selesai Diverifikasi' : 'Menunggu Tanggapan'}
                              </span>
                            </div>
                            <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-lg border border-slate-100">
                              <span className="text-slate-500">Permintaan QA:</span> {rev.questionPrompt}
                            </div>

                            {rev.status === 'COMPLETED' ? (
                              <div className="text-xs text-slate-800 bg-emerald-50/70 p-3 rounded-lg border border-emerald-200 space-y-1">
                                <div className="font-semibold text-emerald-900">
                                  Hasil Verifikasi ({rev.respondedByName} · NIK {rev.respondedByNik})
                                </div>
                                <div>{rev.responseNotes}</div>
                              </div>
                            ) : canReply ? (
                              <div className="space-y-2">
                                <textarea
                                  rows={2}
                                  value={deptResponses[rev.id] || ''}
                                  onChange={(e) =>
                                    setDeptResponses((prev) => ({ ...prev, [rev.id]: e.target.value }))
                                  }
                                  placeholder="Tuliskan hasil pemeriksaan teknis dari departemen Anda..."
                                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                                />
                                <div className="flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => handleSubmitDeptResponse(rev.id)}
                                    disabled={saving}
                                    className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                                  >
                                    Kirim Tanggapan Verifikasi
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-500">
                                Menunggu PIC departemen {rev.departmentLabel} mengisi hasil pemeriksaan.
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* STAGE 2D: PUTUSAN, AKSI BATCH SERIUS & OTORISASI QM */}
          {activeStep === 'decision-approval' && (
            <div className="space-y-5">
              {/* Putusan Validitas & Resolusi */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <h2 className="text-sm font-bold text-slate-900">
                  2D. Putusan Validitas & Resolusi Komersial Pelanggan
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 block">Validitas Keluhan</label>
                    <select
                      disabled={isClosed || !userIsAdminOrQa}
                      value={validityDecision}
                      onChange={(e) => setValidityDecision(e.target.value as ComplaintValidityDecision)}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      {Object.entries(COMPLAINT_VALIDITY_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 block">Tindak Lanjut ke Pelanggan</label>
                    <select
                      disabled={isClosed || !userIsAdminOrQa}
                      value={customerResolution}
                      onChange={(e) => setCustomerResolution(e.target.value as ComplaintCustomerResolution)}
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                    >
                      {Object.entries(COMPLAINT_RESOLUTION_LABELS).map(([k, lbl]) => (
                        <option key={k} value={k}>
                          {lbl}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {complaint.sourceType === 'ADVERSE_EVENT' && (
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-slate-700 block">
                      Nomor Pelaporan Cosmetovigilance BPOM (Jika Wajib Lapor)
                    </label>
                    <input
                      type="text"
                      disabled={isClosed || !userIsAdminOrQa}
                      value={bpomReportNumber}
                      onChange={(e) => setBpomReportNumber(e.target.value)}
                      placeholder="Contoh: BPOM-CV-2026-0041"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">
                    Catatan Resmi Resolusi & Tanggapan ke Klien
                  </label>
                  <textarea
                    rows={3}
                    disabled={isClosed || !userIsAdminOrQa}
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    placeholder="Uraikan kesepakatan penggantian, hasil klarifikasi teknis, atau tindakan pencegahan ke depan..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {/* Panel Aksi Batch Serius: Karantina Stok + CAPA + Recall */}
              <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <h3 className="text-sm font-bold text-slate-900">
                  Pengendalian Risiko Batch Serius (Karantina, CAPA & Recall)
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* 1. Karantina Stok */}
                  <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">1. Karantina Sisa Stok Batch</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          complaint.batchActions.quarantineTriggered ? 'text-red-700' : 'text-slate-500'
                        }`}
                      >
                        {complaint.batchActions.quarantineTriggered ? 'HOLD AKTIF' : 'Belum Aktif'}
                      </span>
                    </div>
                    {complaint.batchActions.quarantineTriggered ? (
                      <div className="text-xs text-slate-700 bg-red-50 p-2.5 rounded-lg border border-red-200 space-y-0.5">
                        <div className="font-semibold text-red-900">
                          Batch {complaint.batchActions.quarantineLotRef} Ditahan
                        </div>
                        <div>{complaint.batchActions.quarantineQtyNote}</div>
                        <div className="text-[11px] text-red-700">Oleh: {complaint.batchActions.quarantineBy}</div>
                      </div>
                    ) : (
                      <>
                        <p className="text-[11px] text-slate-600">
                          Tahan sisa stok batch {complaint.batchNumber} di gudang/QC agar tidak terkirim sebelum evaluasi tuntas.
                        </p>
                        {!isClosed && userIsAdminOrQa && !showQuarantineBox && (
                          <button
                            type="button"
                            onClick={() => setShowQuarantineBox(true)}
                            className="px-3 py-1.5 rounded-lg border border-red-300 text-red-700 hover:bg-red-50 text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Aktifkan Karantina Stok
                          </button>
                        )}
                        {showQuarantineBox && (
                          <div className="space-y-2 pt-1">
                            <input
                              type="text"
                              value={quarantineNote}
                              onChange={(e) => setQuarantineNote(e.target.value)}
                              placeholder="Alasan / perkiraan qty ditahan..."
                              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                            />
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={handleTriggerQuarantine}
                                disabled={saving}
                                className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer"
                              >
                                Konfirmasi Hold
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowQuarantineBox(false)}
                                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 cursor-pointer"
                              >
                                Batal
                              </button>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* 2. Escalate Deviation */}
                  <div className="p-4 rounded-xl border border-slate-200 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">2. Eskalasi Laporan Deviasi</span>
                      <span
                        className={`text-[11px] font-semibold font-mono ${
                          complaint.linkedDeviationNumber ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {complaint.linkedDeviationNumber || 'Belum Ada'}
                      </span>
                    </div>
                    {complaint.linkedDeviationNumber ? (
                      <div className="text-xs text-emerald-900 bg-emerald-50 p-2.5 rounded-lg border border-emerald-200">
                        Terhubung ke tiket <strong className="font-mono">{complaint.linkedDeviationNumber}</strong> di modul Pelaporan Deviasi (beserta data 5-Why & Fishbone 5M).
                      </div>
                    ) : (
                      <>
                        <p className="text-[11px] text-slate-600">
                          Buat tiket Pelaporan Deviasi otomatis dengan membawa hasil lab dan 5-Why dari keluhan ini.
                        </p>
                        {!isClosed && userIsAdminOrQa && (
                          <button
                            type="button"
                            onClick={handleEscalateCapa}
                            disabled={saving}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-semibold cursor-pointer whitespace-nowrap"
                          >
                            1-Klik Buat Laporan Deviasi
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {/* 2B. Tindakan CAPA Terhubung (Corrective & Preventive) */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-3 bg-slate-50/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-slate-900 block">
                        Tindakan CAPA Terhubung ({linkedCapas.filter((c) => c.status === 'VERIFIED').length}/{linkedCapas.length} Terverifikasi)
                      </span>
                      <p className="text-[11px] text-slate-500">
                        Tambahkan tindakan Corrective & Preventive langsung dari investigasi keluhan. Kontrol progres PIC, bukti Drive & verifikasi QA dilakukan terpusat di Menu CAPA.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {linkedCapas.length > 0 && (
                        <button
                          type="button"
                          onClick={openCentralCapaMenu}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <span>Buka Menu CAPA</span>
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {!isClosed && userIsAdminOrQa && (
                        <button
                          type="button"
                          onClick={() => setShowCreateCapaModal(true)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Tambah Tindakan CAPA</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {loadingCapas ? (
                    <div className="text-xs text-slate-400 py-2">Memuat daftar CAPA terkait...</div>
                  ) : linkedCapas.length === 0 ? (
                    <div className="text-[11px] text-slate-500 p-3 rounded-lg bg-white border border-dashed border-slate-200">
                      Belum ada item CAPA terhubung ke keluhan ini.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg bg-white">
                      {linkedCapas.map((capa) => {
                        const overdueDays = getCapaOverdueDays(capa);
                        return (
                          <div key={capa.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                <span className="font-mono font-bold text-slate-900">{capa.capaNumber}</span>
                                <span>·</span>
                                <span className={capa.actionType === 'CORRECTIVE' ? 'text-blue-700 font-semibold' : 'text-indigo-700 font-semibold'}>
                                  {CAPA_ACTION_TYPE_LABELS[capa.actionType]}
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
                              <div className="font-semibold text-slate-900 mt-0.5">{capa.title}</div>
                              <div className="text-[11px] text-slate-500">
                                PIC: {capa.assigneeName} · Target: {formatDateDDMMMYYYY(capa.dueDate)} · {capa.evidenceFiles.length} bukti Drive
                              </div>
                            </div>
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 whitespace-nowrap shrink-0">
                              <span
                                className={`w-2 h-2 rounded-full ${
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
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 3. Protokol Recall */}
                <div className="p-4 rounded-xl border border-slate-200 space-y-3">
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-900 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={isClosed || !userIsAdminOrQa}
                      checked={recallActivated}
                      onChange={(e) => setRecallActivated(e.target.checked)}
                    />
                    <span>3. Aktifkan Protokol Penarikan Produk (Batch Recall CPKB)</span>
                  </label>

                  {recallActivated && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-slate-700 block">Cakupan Penarikan / Klien</label>
                        <input
                          type="text"
                          disabled={isClosed || !userIsAdminOrQa}
                          value={recallScope}
                          onChange={(e) => setRecallScope(e.target.value)}
                          placeholder="Distributor / Seluruh Batch"
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-slate-700 block">Total Unit Tersebar</label>
                        <input
                          type="number"
                          min={0}
                          disabled={isClosed || !userIsAdminOrQa}
                          value={recallUnitsTotal}
                          onChange={(e) => setRecallUnitsTotal(Number(e.target.value) || 0)}
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-slate-700 block">Unit Sudah Ditarik Kembali</label>
                        <input
                          type="number"
                          min={0}
                          disabled={isClosed || !userIsAdminOrQa}
                          value={recallUnitsRecovered}
                          onChange={(e) => setRecallUnitsRecovered(Number(e.target.value) || 0)}
                          className="w-full px-3 py-2 text-xs font-mono tabular-nums border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div className="sm:col-span-3 space-y-1">
                        <label className="text-xs font-medium text-slate-700 block">Catatan Pelaksanaan Recall</label>
                        <input
                          type="text"
                          disabled={isClosed || !userIsAdminOrQa}
                          value={recallNotes}
                          onChange={(e) => setRecallNotes(e.target.value)}
                          placeholder="Nomor surat penarikan, jadwal pemusnahan, atau rekonsiliasi batch..."
                          className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Closure Gate Warning if CAPAs are pending */}
                {!isClosed && hasUnverifiedCapas && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">
                          Penutupan Keluhan Terkunci: {pendingCapas.length} item CAPA belum selesai & terverifikasi QA
                        </div>
                        <div className="text-[11px] text-amber-900 mt-0.5">
                          Selesaikan dan verifikasi terlebih dahulu: {pendingCapas.map((p) => p.capaNumber).join(', ')}.
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={openCentralCapaMenu}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span>Buka Menu CAPA</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Action Footer */}
                {!isClosed ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200">
                    <div className="text-xs text-slate-500">
                      {!userIsQm && (
                        <span className="inline-flex items-center gap-1.5 text-amber-700 font-medium">
                          <Lock className="w-3.5 h-3.5" />
                          Penutupan final membutuhkan otorisasi Quality Manager / Admin.
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      {userIsAdminOrQa && (
                        <button
                          type="button"
                          onClick={handleSaveDecisionDraft}
                          disabled={saving}
                          className="px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                        >
                          Ajukan ke Quality Manager
                        </button>
                      )}
                      {userIsQm && (
                        <button
                          type="button"
                          onClick={handleQmApproveAndClose}
                          disabled={saving || pdfBusy || hasUnverifiedCapas}
                          className="px-5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
                        >
                          {(saving || pdfBusy) && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          <span>Sahkan, Tutup & Upload PDF ke Drive</span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center justify-between flex-wrap gap-2">
                    <div>
                      <strong>Dokumen Terkunci (CLOSED)</strong> · Disahkan oleh{' '}
                      {complaint.approvedByName} ({complaint.approvedByNik}) pada{' '}
                      {complaint.closedAt ? formatDateDDMMMYYYY(complaint.closedAt) : '-'}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Sidebar: Audit Trail Timeline */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Jejak Audit Investigasi</h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {complaint.timeline.length} log
            </span>
          </div>

          <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto pr-1">
            {complaint.timeline.map((evt) => (
              <div key={evt.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700">{evt.actorName}</span>
                  <span className="font-mono tabular-nums">
                    {new Date(evt.timestamp).toLocaleString('id-ID', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
                <div className="text-xs font-semibold text-slate-900">{evt.actionTitle}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{evt.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Add CAPA Modal Linked to This Complaint */}
      <CapaCreateModal
        isOpen={showCreateCapaModal}
        onClose={() => setShowCreateCapaModal(false)}
        currentUser={{
          nik: currentUser.nik,
          name: currentUser.name,
          role: currentUser.role,
          department: currentUser.department,
        }}
        defaultSourceType="COMPLAINT"
        defaultSourceId={complaint.id}
        defaultSourceNumber={complaint.complaintNumber}
        defaultSourceTitle={`${complaint.productName} (Batch ${complaint.batchNumber})`}
        defaultRootCauseSummary={inv.technicalSummary || inv.rootCauseFiveWhys.summary || inv.labConclusion || ''}
        defaultSeverity={complaint.severity}
        lockSource={true}
        onCreated={async (created) => {
          await loadLinkedCapas(true);
          try {
            const updated = await complaintService.updateComplaint(
              complaint.id,
              {},
              {
                actorName: currentUser.name,
                actorNik: currentUser.nik,
                actorDepartment: currentUser.department,
                actionTitle: `Tindakan CAPA Ditambahkan (${created.capaNumber})`,
                detail: `[${created.actionType}] ${created.title} · PIC: ${created.assigneeName} (Target: ${created.dueDate})`,
                stage: 'BATCH_ACTION',
              }
            );
            onUpdated(updated);
          } catch {}
          showToast('success', `Tindakan ${created.capaNumber} ditambahkan ke Menu Kontrol CAPA.`);
        }}
      />
    </div>
  );
};
