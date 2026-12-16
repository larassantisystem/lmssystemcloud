import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileText,
  Lock,
  Pencil,
  Plus,
  Printer,
  Save,
  ShieldAlert,
  Trash2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  DEVIATION_CATEGORY_LABELS,
  DEVIATION_DEPARTMENT_LABELS,
  DEVIATION_STATUS_LABELS,
  DeviationReport,
  DeviationSeverity,
  RootCauseAnalysis,
  getDeviationAgeDays,
  getDeviationDepartmentLabel,
  getDeviationReviewProgress,
  getDeviationSlaDays,
  getDeviationSlaOverdueDays,
  isAdminOrManagerRole,
  isDepartmentImpactCompleted,
  isDeviationV2,
  isSupervisorOrAboveRole,
} from '../../types/deviationTypes';
import { deviationService } from '../../services/deviationService';
import { capaService } from '../../services/capaService';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_DEPARTMENT_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
  getCapaOverdueDays,
} from '../../types/capaTypes';
import { supabase, isSupabaseConfigured } from '../../../../core/auth/supabaseClient';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import {
  downloadPdfBlob,
  generateDeviationReportPdf,
} from '../../../../core/google/officialReportPdfService';
import { RcaCapaAiAssistantPanel } from '../shared/RcaCapaAiAssistantPanel';
import { DeviationSixStepWorkspace } from './DeviationSixStepWorkspace';
import { DeviationInvestigationFormModal } from './DeviationInvestigationFormModal';
import { DeviationEditModal } from './DeviationEditModal';
import { DeviationDeleteConfirmModal } from './DeviationDeleteConfirmModal';

export type DeviationWorkspaceStep = 'detail' | 'review' | 'rca' | 'capa' | 'closure';

interface DeviationDetailWorkspaceProps {
  deviation: DeviationReport;
  currentUser: { name: string; nik: string; role: string; department?: string };
  initialStep?: DeviationWorkspaceStep;
  onBack: () => void;
  onUpdated: (updated: DeviationReport) => void;
  onDeleted?: (deletedId: string, deviationNumber: string) => void;
}

const DeviationLegacyDetailWorkspace: React.FC<DeviationDetailWorkspaceProps> = ({
  deviation,
  currentUser,
  initialStep = 'review',
  onBack,
  onUpdated,
  onDeleted,
}) => {
  const [activeStep, setActiveStep] = useState<DeviationWorkspaceStep>(initialStep);
  const [showSop12Drawer, setShowSop12Drawer] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [showInvestigationForm, setShowInvestigationForm] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Linked CAPAs from Centralized CAPA Control Center
  const [linkedCapas, setLinkedCapas] = useState<CapaActionRecord[]>([]);
  const [loadingCapas, setLoadingCapas] = useState(false);
  const [employees, setEmployees] = useState<{ nik: string; name: string; department: string }[]>([]);

  // Stage 2: Department review form popup state
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [reviewModalError, setReviewModalError] = useState<string | null>(null);
  const [reviewDept, setReviewDept] = useState<string>(currentUser.department || 'production');
  const [reviewHasImpact, setReviewHasImpact] = useState<boolean>(true);
  const [reviewDesc, setReviewDesc] = useState<string>('');

  // Stage 3: RCA form state
  const [rcaMethod, setRcaMethod] = useState<'5_WHYS' | 'FISHBONE' | 'GENERAL' | 'TIERED_FISHBONE_WHY'>(
    deviation.rootCause?.method || '5_WHYS'
  );
  const [rcaCategory, setRcaCategory] = useState<'MAN' | 'MACHINE' | 'MATERIAL' | 'METHOD' | 'ENVIRONMENT'>(
    deviation.rootCause?.category || 'METHOD'
  );
  const [problemStatement, setProblemStatement] = useState(
    deviation.rootCause?.problemStatement || deviation.description || ''
  );
  const [why1, setWhy1] = useState(deviation.rootCause?.why1 || '');
  const [why2, setWhy2] = useState(deviation.rootCause?.why2 || '');
  const [why3, setWhy3] = useState(deviation.rootCause?.why3 || '');
  const [why4, setWhy4] = useState(deviation.rootCause?.why4 || '');
  const [why5, setWhy5] = useState(deviation.rootCause?.why5 || '');
  const [rcaSummary, setRcaSummary] = useState(deviation.rootCause?.summary || '');

  // Stage 4: Add CAPA form state
  const [newCapaTitle, setNewCapaTitle] = useState('');
  const [newCapaDesc, setNewCapaDesc] = useState('');
  const [newCapaType, setNewCapaType] = useState<'CORRECTIVE' | 'PREVENTIVE'>('CORRECTIVE');
  const [newCapaAssigneeNik, setNewCapaAssigneeNik] = useState('');
  const [newCapaAssigneeName, setNewCapaAssigneeName] = useState('');
  const [newCapaDept, setNewCapaDept] = useState(currentUser.department || 'production');
  const [newCapaDueDate, setNewCapaDueDate] = useState(
    () => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  );

  // Sync local form state when switching deviations
  useEffect(() => {
    setRcaMethod(deviation.rootCause?.method || '5_WHYS');
    setRcaCategory(deviation.rootCause?.category || 'METHOD');
    setProblemStatement(deviation.rootCause?.problemStatement || deviation.description || '');
    setWhy1(deviation.rootCause?.why1 || '');
    setWhy2(deviation.rootCause?.why2 || '');
    setWhy3(deviation.rootCause?.why3 || '');
    setWhy4(deviation.rootCause?.why4 || '');
    setWhy5(deviation.rootCause?.why5 || '');
    setRcaSummary(deviation.rootCause?.summary || '');
    setFeedback(null);
  }, [deviation.id]);

  const loadLinkedCapas = async (forceRefresh = false) => {
    setLoadingCapas(true);
    try {
      const items = await capaService.getCapasBySource(
        'DEVIATION',
        deviation.id,
        deviation.deviationNumber,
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

    if (isSupabaseConfigured && supabase) {
      (async () => {
        try {
          const { data } = await supabase
            .from('profiles')
            .select('nik, name, department')
            .order('name', { ascending: true });
          if (Array.isArray(data) && data.length > 0) {
            setEmployees(data);
            if (!newCapaAssigneeNik) {
              const matched = data.find((e: any) => e.department === (deviation.department || 'production')) || data[0];
              setNewCapaAssigneeNik(matched.nik);
              setNewCapaAssigneeName(matched.name);
              setNewCapaDept(matched.department || 'production');
            }
          }
        } catch {}
      })();
    }

    const onCapaUpdated = () => loadLinkedCapas(true);
    window.addEventListener('capa_actions_updated', onCapaUpdated);
    return () => window.removeEventListener('capa_actions_updated', onCapaUpdated);
  }, [deviation.id]);

  const canSupervisorEdit = isSupervisorOrAboveRole(currentUser.role);
  const canAdminOrManagerDelete = isAdminOrManagerRole(currentUser.role);
  const isAdminOrQa =
    currentUser.role === 'admin' ||
    currentUser.role === 'manager' ||
    currentUser.department === 'quality';

  const ageDays = getDeviationAgeDays(deviation);
  const slaDays = getDeviationSlaDays(deviation.severity);
  const slaOverdueDays = getDeviationSlaOverdueDays(deviation);
  const reviewProg = useMemo(() => getDeviationReviewProgress(deviation), [deviation]);

  const completedImpactsMap = useMemo(() => {
    const map = new Map<string, NonNullable<DeviationReport['impacts']>[number]>();
    (deviation.impacts || []).forEach((imp) => {
      const key = String(imp.department || '').trim().toLowerCase();
      if (key && isDepartmentImpactCompleted(imp)) {
        map.set(key, imp);
      }
    });
    return map;
  }, [deviation.impacts]);

  const pendingCapas = linkedCapas.filter((c) => c.status !== 'VERIFIED');
  const verifiedCapasCount = linkedCapas.filter((c) => c.status === 'VERIFIED').length;
  const overdueCapasCount = linkedCapas.filter((c) => getCapaOverdueDays(c) > 0).length;
  const hasUnverifiedCapas = pendingCapas.length > 0;
  const isRcaDone = Boolean(deviation.rootCause?.summary?.trim() || deviation.rootCause?.why1?.trim());

  const openCentralCapaMenu = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('navigate-to-module', { detail: { tab: 'capa' } }));
    }
  };

  const handleExportPdf = async () => {
    setPdfBusy(true);
    setFeedback(null);
    try {
      const payload = await generateDeviationReportPdf(deviation, linkedCapas);
      downloadPdfBlob(payload.blob, payload.fileName);
      setFeedback({ type: 'success', text: `Dokumen ${payload.fileName} berhasil diunduh.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal membuat PDF laporan deviasi.' });
    } finally {
      setPdfBusy(false);
    }
  };

  const handleUpdateStatus = async (newStatus: 'DRAFT' | 'REVIEW' | 'CAPA' | 'CLOSED') => {
    setFeedback(null);
    setIsSubmitting(true);
    try {
      if (newStatus === 'CLOSED') {
        const eligibility = await capaService.checkSourceClosureEligibility('DEVIATION', deviation.id);
        if (!eligibility.canClose) {
          setFeedback({
            type: 'error',
            text:
              eligibility.reason ||
              'Deviasi tidak dapat ditutup sebelum seluruh item CAPA berstatus Terverifikasi QA.',
          });
          setIsSubmitting(false);
          return;
        }
      }

      const updated = await deviationService.updateDeviation(deviation.id, {
        status: newStatus,
        closedAt: newStatus === 'CLOSED' ? new Date().toISOString() : undefined,
        closedBy: newStatus === 'CLOSED' ? currentUser.name : undefined,
      });
      onUpdated(updated);
      setFeedback({
        type: 'success',
        text:
          newStatus === 'CLOSED'
            ? 'Laporan deviasi telah diverifikasi dan resmi ditutup (Closed).'
            : `Status deviasi diperbarui ke ${DEVIATION_STATUS_LABELS[newStatus]}.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal memperbarui status deviasi.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleUpdateSeverity = async (newSeverity: DeviationSeverity) => {
    setFeedback(null);
    try {
      setIsSubmitting(true);
      const updated = await deviationService.updateDeviation(deviation.id, { severity: newSeverity });
      onUpdated(updated);
      setFeedback({ type: 'success', text: `Tingkat keparahan diperbarui menjadi ${newSeverity}.` });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal memperbarui tingkat keparahan.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleTargetDepartment = async (deptKey: string) => {
    if (!isAdminOrQa && deviation.initiatorNik !== currentUser.nik) return;
    if (deviation.status === 'CLOSED') return;

    const currentTargets = [...reviewProg.targetDepartments];
    const exists = currentTargets.includes(deptKey);
    if (exists && currentTargets.length <= 1) {
      setFeedback({ type: 'error', text: 'Minimal harus ada 1 departemen peninjau yang ditugaskan.' });
      return;
    }
    const nextTargets = exists
      ? currentTargets.filter((d) => d !== deptKey)
      : [...currentTargets, deptKey];

    try {
      setIsSubmitting(true);
      const updated = await deviationService.updateDeviation(deviation.id, {
        targetDepartments: nextTargets,
      });
      onUpdated(updated);
      setFeedback({ type: 'success', text: 'Daftar departemen peninjau berhasil diperbarui.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal memperbarui daftar departemen.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const syncReviewFormForDept = (deptKey: string) => {
    const normalized = (deptKey || 'production').trim().toLowerCase();
    setReviewDept(normalized);
    setReviewModalError(null);
    const existing = completedImpactsMap.get(normalized);
    if (existing) {
      setReviewHasImpact(existing.hasImpact);
      setReviewDesc(existing.impactDescription || '');
    } else {
      setReviewHasImpact(true);
      setReviewDesc('');
    }
  };

  const handleSelectDeptForReview = (deptKey: string) => {
    syncReviewFormForDept(deptKey);
    setIsReviewModalOpen(true);
  };

  const handleSaveDepartmentImpact = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setReviewModalError(null);
    if (!reviewDesc.trim()) {
      setReviewModalError('Mohon tuliskan uraian hasil kajian/analisis dampak departemen.');
      return;
    }

    try {
      setIsSubmitting(true);
      const deptKey = reviewDept.trim().toLowerCase();
      const existingCompleted = (deviation.impacts || []).filter(
        (i) => String(i.department || '').trim().toLowerCase() !== deptKey && isDepartmentImpactCompleted(i)
      );

      const newEntry = {
        department: deptKey,
        hasImpact: reviewHasImpact,
        impactDescription: reviewDesc.trim(),
        reviewedBy: `${currentUser.name} (${currentUser.nik})`,
        reviewDate: new Date().toISOString(),
      };

      const nextTargets = reviewProg.targetDepartments.includes(deptKey)
        ? reviewProg.targetDepartments
        : [...reviewProg.targetDepartments, deptKey];

      const updatedImpacts = [...existingCompleted, newEntry];
      const updatedStatus = deviation.status === 'DRAFT' ? 'REVIEW' : deviation.status;

      const updated = await deviationService.updateDeviation(deviation.id, {
        impacts: updatedImpacts,
        targetDepartments: nextTargets,
        status: updatedStatus,
      });
      onUpdated(updated);
      setReviewDesc('');
      setIsReviewModalOpen(false);
      setFeedback({
        type: 'success',
        text: `Kajian dari departemen ${getDeviationDepartmentLabel(deptKey)} berhasil disimpan.`,
      });
    } catch (err: any) {
      setReviewModalError(err?.message || 'Gagal menyimpan kajian departemen.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveRca = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      setIsSubmitting(true);
      const rootCause: RootCauseAnalysis = {
        method: rcaMethod,
        category: rcaCategory,
        problemStatement,
        why1,
        why2,
        why3,
        why4,
        why5,
        summary: rcaSummary,
      };

      const updated = await deviationService.updateDeviation(deviation.id, {
        rootCause,
        status: deviation.status === 'REVIEW' || deviation.status === 'DRAFT' ? 'CAPA' : deviation.status,
      });
      onUpdated(updated);
      setFeedback({ type: 'success', text: 'Analisa akar masalah (Root Cause) berhasil disimpan.' });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal menyimpan analisa Root Cause.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddCapa = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!newCapaTitle.trim() || !newCapaDesc.trim() || !newCapaAssigneeName.trim() || !newCapaDueDate) {
      setFeedback({
        type: 'error',
        text: 'Mohon lengkapi judul, deskripsi CAPA, PIC penanggung jawab, dan tanggal target selesai.',
      });
      return;
    }

    try {
      setIsSubmitting(true);
      const created = await capaService.createCapa(
        {
          sourceType: 'DEVIATION',
          sourceId: deviation.id,
          sourceNumber: deviation.deviationNumber,
          sourceTitle: deviation.title,
          actionType: newCapaType,
          severity: deviation.severity,
          title: newCapaTitle.trim(),
          description: newCapaDesc.trim(),
          rootCauseSummary: rcaSummary || deviation.rootCause?.summary || undefined,
          department: newCapaDept || 'production',
          assigneeNik: newCapaAssigneeNik || 'PIC-MANUAL',
          assigneeName: newCapaAssigneeName.trim(),
          dueDate: newCapaDueDate,
        },
        {
          nik: currentUser.nik,
          name: currentUser.name,
          role: currentUser.role,
          department: currentUser.department,
        }
      );

      let latestDev = deviation;
      if (deviation.status === 'DRAFT' || deviation.status === 'REVIEW') {
        latestDev = await deviationService.updateDeviation(deviation.id, { status: 'CAPA' });
      }

      setNewCapaTitle('');
      setNewCapaDesc('');
      await loadLinkedCapas(true);
      onUpdated(latestDev);
      setFeedback({
        type: 'success',
        text: `Item ${created.capaNumber} berhasil dibuat dan diteruskan ke Menu Kontrol CAPA.`,
      });
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Gagal menambahkan item CAPA.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const stepperItems: Array<{
    id: DeviationWorkspaceStep;
    stepNum: number;
    label: string;
    meta: string;
    done: boolean;
  }> = [
    {
      id: 'detail',
      stepNum: 1,
      label: 'Detail & Klasifikasi',
      meta: deviation.severity,
      done: true,
    },
    {
      id: 'review',
      stepNum: 2,
      label: 'Kajian Departemen',
      meta: `${reviewProg.completedCount}/${reviewProg.totalCount} Dept`,
      done: reviewProg.isAllReviewed,
    },
    {
      id: 'rca',
      stepNum: 3,
      label: 'Analisa Root Cause',
      meta: isRcaDone ? 'Lengkap' : 'Belum diisi',
      done: isRcaDone,
    },
    {
      id: 'capa',
      stepNum: 4,
      label: 'Tindakan CAPA',
      meta:
        linkedCapas.length > 0
          ? `${verifiedCapasCount}/${linkedCapas.length} Terverifikasi`
          : 'Belum ada item',
      done: linkedCapas.length > 0 && pendingCapas.length === 0,
    },
    {
      id: 'closure',
      stepNum: 5,
      label: 'Verifikasi & Tutup',
      meta: deviation.status === 'CLOSED' ? 'Closed' : 'Menunggu',
      done: deviation.status === 'CLOSED',
    },
  ];

  const sop12Stages = [
    { no: 1, stage: 'Pelaporan dan registrasi penyimpangan', pic: 'Departemen pelapor / QA', done: true },
    { no: 2, stage: 'Uraian kejadian dan standar terdampak', pic: 'Departemen pelapor', done: Boolean(deviation.description?.trim()) },
    { no: 3, stage: 'Tindakan segera & pengamanan produk', pic: 'Departemen terkait', done: deviation.status !== 'DRAFT' },
    { no: 4, stage: 'Klasifikasi kategori & tingkat risiko', pic: 'Quality Assurance / QM', done: Boolean(deviation.severity) },
    {
      no: 5,
      stage: `Kajian dampak lintas departemen (${reviewProg.completedCount}/${reviewProg.totalCount})`,
      pic: 'Departemen ditugaskan',
      done: reviewProg.isAllReviewed,
    },
    { no: 6, stage: 'Investigasi & pengumpulan bukti lapangan', pic: 'Departemen terkait & QA', done: isRcaDone },
    { no: 7, stage: 'Analisa akar penyebab (5 Whys / Fishbone)', pic: 'Tim Investigasi & QA', done: isRcaDone },
    { no: 8, stage: 'Penilaian dampak & keputusan produk', pic: 'QA bersama departemen', done: deviation.status === 'CAPA' || deviation.status === 'CLOSED' },
    { no: 9, stage: 'Penyusunan & penugasan CAPA ke Kontrol CAPA', pic: 'Penanggung jawab & QA', done: linkedCapas.length > 0 },
    {
      no: 10,
      stage: 'Eksekusi CAPA oleh PIC beserta lampiran Drive',
      pic: 'PIC masing-masing CAPA',
      done: linkedCapas.length > 0 && linkedCapas.every((c) => c.status === 'COMPLETED' || c.status === 'VERIFIED'),
    },
    {
      no: 11,
      stage: 'Verifikasi efektivitas CAPA oleh QA/QM',
      pic: 'Quality Manager / QA',
      done: linkedCapas.length > 0 && pendingCapas.length === 0,
    },
    { no: 12, stage: 'Kesimpulan akhir & penutupan laporan deviasi', pic: 'Quality Manager', done: deviation.status === 'CLOSED' },
  ];

  return (
    <div className="space-y-5">
      {/* Top Breadcrumb & Primary Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Daftar</span>
          </button>
          <div className="flex items-center gap-1.5 text-xs text-slate-500 truncate">
            <span>Pelaporan Deviasi</span>
            <span>/</span>
            <span className="font-mono font-semibold text-slate-900">{deviation.deviationNumber}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (canSupervisorEdit && deviation.status !== 'CLOSED') setShowEditModal(true);
            }}
            disabled={!canSupervisorEdit || deviation.status === 'CLOSED'}
            title={
              !canSupervisorEdit
                ? 'Edit laporan hanya aktif untuk akun Supervisor ke atas'
                : deviation.status === 'CLOSED'
                ? 'Laporan berstatus Closed tidak dapat diedit'
                : 'Edit data laporan deviasi'
            }
            className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-white"
          >
            <Pencil className="w-3.5 h-3.5" />
            <span>Edit Laporan</span>
          </button>
          <button
            type="button"
            onClick={() => setShowInvestigationForm(true)}
            className="px-3 py-2 rounded-lg border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Form Investigasi</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSop12Drawer((v) => !v)}
            className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ClipboardList className="w-3.5 h-3.5 text-slate-500" />
            <span>{showSop12Drawer ? 'Tutup Checklist 12 SOP' : 'Checklist 12 SOP'}</span>
          </button>
          <button
            type="button"
            onClick={openCentralCapaMenu}
            className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Wrench className="w-3.5 h-3.5 text-slate-600" />
            <span>Kontrol CAPA</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={pdfBusy}
            className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{pdfBusy ? 'Menyiapkan PDF...' : 'Ekspor PDF CPKB'}</span>
          </button>
          {canAdminOrManagerDelete && (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              title="Hapus Permanen Laporan Deviasi (Khusus Admin / Manager)"
              className="px-3 py-2 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Hapus</span>
            </button>
          )}
        </div>
      </div>

      {/* Case Header Summary Surface */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-bold text-slate-900">{deviation.deviationNumber}</span>
              <span aria-hidden="true">·</span>
              <span>{DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category}</span>
              <span aria-hidden="true">·</span>
              <span>Pelapor: {deviation.initiatorName} ({getDeviationDepartmentLabel(deviation.department)})</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">Tgl Lapor: {formatDateDDMMMYYYY(deviation.createdAt)}</span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 leading-snug">{deviation.title}</h1>
            {(deviation.batchNumber || deviation.materialCode || deviation.materialName) && (
              <p className="text-xs text-slate-600">
                Objek Terdampak:{' '}
                <span className="font-mono font-semibold text-slate-900">
                  {deviation.batchNumber ? `Batch ${deviation.batchNumber}` : ''}
                </span>
                {deviation.batchNumber && (deviation.materialCode || deviation.materialName) ? ' · ' : ''}
                <span className="font-medium text-slate-800">
                  {[deviation.materialCode, deviation.materialName].filter(Boolean).join(' - ')}
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0 text-xs">
            <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50">
              <span className="text-[11px] text-slate-500 block">Keparahan & SLA</span>
              <span
                className={`font-bold tabular-nums ${
                  deviation.severity === 'CRITICAL'
                    ? 'text-red-700'
                    : deviation.severity === 'MAJOR'
                    ? 'text-amber-700'
                    : 'text-slate-800'
                }`}
              >
                {deviation.severity} (SLA {slaDays} HK)
              </span>
            </div>

            <div
              className={`px-3 py-2 rounded-lg border ${
                slaOverdueDays > 0
                  ? 'border-red-200 bg-red-50'
                  : 'border-slate-200 bg-slate-50'
              }`}
            >
              <span className="text-[11px] text-slate-500 block">Umur Kasus (Aging)</span>
              <span
                className={`font-bold tabular-nums ${
                  slaOverdueDays > 0 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {ageDays} HK
                {slaOverdueDays > 0 ? ` · Lewat SLA ${slaOverdueDays} HK` : ''}
              </span>
            </div>

            <div className="px-3 py-2 rounded-lg border border-slate-200 bg-slate-50">
              <span className="text-[11px] text-slate-500 block">Status Alur</span>
              <span
                className={`font-bold ${
                  deviation.status === 'CLOSED'
                    ? 'text-emerald-700'
                    : deviation.status === 'CAPA'
                    ? 'text-amber-700'
                    : deviation.status === 'REVIEW'
                    ? 'text-blue-700'
                    : 'text-slate-700'
                }`}
              >
                {DEVIATION_STATUS_LABELS[deviation.status]}
              </span>
            </div>
          </div>
        </div>

        {/* 5-Stage Progress Stepper */}
        <div className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-3 border-t border-slate-100">
          {stepperItems.map((step) => {
            const isActive = activeStep === step.id;
            return (
              <button
                key={step.id}
                type="button"
                onClick={() => setActiveStep(step.id)}
                className={`text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                  isActive
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : step.done
                    ? 'border-emerald-200 bg-emerald-50/60 text-slate-900 hover:bg-emerald-50'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className={`font-semibold tabular-nums ${isActive ? 'text-slate-300' : 'text-slate-500'}`}>
                    Tahap {step.stepNum}
                  </span>
                  {step.done && (
                    <CheckCircle2 className={`w-3.5 h-3.5 ${isActive ? 'text-emerald-300' : 'text-emerald-600'}`} />
                  )}
                </div>
                <div className="font-semibold text-xs mt-0.5 truncate">{step.label}</div>
                <div className={`text-[11px] mt-0.5 tabular-nums truncate ${isActive ? 'text-slate-300' : 'text-slate-500'}`}>
                  {step.meta}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Feedback Banner */}
      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg border text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[11px] font-semibold underline cursor-pointer shrink-0"
          >
            Tutup
          </button>
        </div>
      )}

      {/* Optional Collapsible 12-Step CPKB Checklist */}
      {showSop12Drawer && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Checklist 12 Tahapan Penanganan Deviasi CPKB</h2>
              <p className="text-xs text-slate-500">
                Status setiap tahapan dihitung otomatis dari progres kajian departemen, RCA, dan verifikasi CAPA.
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-700 tabular-nums">
              {sop12Stages.filter((s) => s.done).length}/12 Selesai
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {sop12Stages.map((item) => (
              <div
                key={item.no}
                className={`p-3 rounded-lg border text-xs ${
                  item.done ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-slate-50/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-slate-500 tabular-nums">
                    {String(item.no).padStart(2, '0')}
                  </span>
                  <span className={`text-[11px] font-semibold ${item.done ? 'text-emerald-700' : 'text-slate-500'}`}>
                    {item.done ? 'Selesai' : 'Menunggu'}
                  </span>
                </div>
                <div className="font-semibold text-slate-900 mt-1">{item.stage}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">PIC: {item.pic}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Stage 1: Detail & Klasifikasi */}
      {activeStep === 'detail' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 mb-2">Kronologi & Deskripsi Penyimpangan</h2>
                <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-800 leading-relaxed whitespace-pre-wrap">
                  {deviation.description || '-'}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-slate-900">
                    Departemen Peninjau yang Ditugaskan ({reviewProg.completedCount}/{reviewProg.totalCount} Selesai)
                  </h3>
                  {(isAdminOrQa || deviation.initiatorNik === currentUser.nik) && deviation.status !== 'CLOSED' && (
                    <span className="text-[11px] text-slate-500">Klik untuk tambah/hapus departemen peninjau</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {Object.entries(DEVIATION_DEPARTMENT_LABELS).map(([deptKey, deptLabel]) => {
                    const isAssigned = reviewProg.targetDepartments.includes(deptKey);
                    const isDone = completedImpactsMap.has(deptKey);
                    return (
                      <button
                        key={deptKey}
                        type="button"
                        disabled={isSubmitting || (!isAdminOrQa && deviation.initiatorNik !== currentUser.nik) || deviation.status === 'CLOSED'}
                        onClick={() => handleToggleTargetDepartment(deptKey)}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-default ${
                          isDone
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                            : isAssigned
                            ? 'border-amber-300 bg-amber-50 text-amber-900'
                            : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                        }`}
                      >
                        <span>{deptLabel}</span>
                        <span className="text-[11px]">
                          {isDone ? '✓ Dikaji' : isAssigned ? '· Menunggu' : '+ Undang'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-3 text-xs">
                <h3 className="font-bold text-slate-900">Klasifikasi & Metadata Kasus</h3>
                <div className="space-y-2">
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Kategori</span>
                    <span className="font-semibold text-slate-900">
                      {DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Dept Pelapor</span>
                    <span className="font-semibold text-slate-900">
                      {getDeviationDepartmentLabel(deviation.department)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">No. Batch</span>
                    <span className="font-mono font-semibold text-slate-900">{deviation.batchNumber || '-'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500">Material</span>
                    <span className="font-semibold text-slate-900 text-right">
                      {[deviation.materialCode, deviation.materialName].filter(Boolean).join(' · ') || '-'}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Tingkat Keparahan (Otoritas QA / QM)
                  </label>
                  {isAdminOrQa && deviation.status !== 'CLOSED' ? (
                    <select
                      value={deviation.severity}
                      disabled={isSubmitting}
                      onChange={(e) => handleUpdateSeverity(e.target.value as DeviationSeverity)}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs font-semibold bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="MINOR">MINOR (SLA 5 HK)</option>
                      <option value="MAJOR">MAJOR (SLA 3 HK)</option>
                      <option value="CRITICAL">CRITICAL (SLA 1 HK)</option>
                    </select>
                  ) : (
                    <p className="font-bold text-slate-900">
                      {deviation.severity} (SLA {slaDays} HK)
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-slate-100">
            <span className="text-xs text-slate-500">
              Terakhir diperbarui: {formatDateDDMMMYYYY(deviation.updatedAt || deviation.createdAt)}
            </span>
            <div className="flex items-center gap-2">
              {deviation.status === 'DRAFT' && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={async () => {
                    await handleUpdateStatus('REVIEW');
                    setActiveStep('review');
                  }}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Mulai Kajian Lintas Departemen</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
              {deviation.status !== 'DRAFT' && (
                <button
                  type="button"
                  onClick={() => setActiveStep('review')}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Lanjut ke Kajian Departemen</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Stage 2: Kajian Lintas Departemen */}
      {activeStep === 'review' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-slate-600" />
                <span>Status Kajian Peninjau Lintas Departemen</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pantau departemen mana yang sudah mengisi kajian dampak dan mana yang masih menunggu. Klik tombol di setiap baris untuk mengisi atau memperbarui kajian.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="text-xs font-bold text-slate-900 tabular-nums whitespace-nowrap">
                {reviewProg.completedCount}/{reviewProg.totalCount} Selesai
              </span>
              {deviation.status !== 'CLOSED' && (
                <button
                  type="button"
                  onClick={() => {
                    const userDept = (currentUser.department || '').trim().toLowerCase();
                    const defaultDept =
                      (userDept && reviewProg.pendingDepartments.includes(userDept) ? userDept : null) ||
                      reviewProg.pendingDepartments[0] ||
                      userDept ||
                      reviewProg.targetDepartments[0] ||
                      'production';
                    handleSelectDeptForReview(defaultDept);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Isi Kajian Departemen</span>
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
            {reviewProg.targetDepartments.map((deptKey) => {
              const imp = completedImpactsMap.get(deptKey);
              const isDone = Boolean(imp);
              return (
                <div key={deptKey} className="p-4 sm:p-5 bg-white space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold text-slate-900">{getDeviationDepartmentLabel(deptKey)}</span>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      {isDone ? (
                        <span className={`inline-flex items-center gap-1 font-semibold ${imp!.hasImpact ? 'text-amber-700' : 'text-emerald-700'}`}>
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{imp!.hasImpact ? 'Ada Dampak Operasional' : 'Tidak Ada Dampak Signifikan'}</span>
                        </span>
                      ) : (
                        <span className="font-semibold text-amber-700 inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>Menunggu Kajian</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3 text-[11px] text-slate-500">
                      {isDone && imp && (
                        <span className="tabular-nums">
                          {imp.reviewedBy} · {imp.reviewDate ? formatDateDDMMMYYYY(imp.reviewDate) : '-'}
                        </span>
                      )}
                      {deviation.status !== 'CLOSED' && (
                        <button
                          type="button"
                          onClick={() => handleSelectDeptForReview(deptKey)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                            isDone
                              ? 'border border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                              : 'bg-orange-600 hover:bg-orange-700 text-white'
                          }`}
                        >
                          {isDone ? 'Edit Kajian' : 'Isi Kajian'}
                        </button>
                      )}
                    </div>
                  </div>

                  {isDone && imp ? (
                    <p className="text-xs text-slate-700 bg-slate-50 p-3.5 rounded-lg border border-slate-100 leading-relaxed whitespace-pre-wrap">
                      {imp.impactDescription}
                    </p>
                  ) : (
                    <p className="text-xs text-slate-400 italic">
                      Departemen {getDeviationDepartmentLabel(deptKey)} belum mengirimkan hasil kajian dampak mutu/proses.
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-xs">
            <span className="text-slate-500">
              {reviewProg.isAllReviewed
                ? 'Seluruh departemen peninjau telah mengisi kajian dampak.'
                : `Masih menunggu ${reviewProg.pendingDepartments.length} departemen peninjau.`}
            </span>
            <button
              type="button"
              onClick={() => setActiveStep('rca')}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>Lanjut ke Tahap RCA</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Stage 3: Analisa Akar Masalah (RCA) */}
      {activeStep === 'rca' && (
        <form onSubmit={handleSaveRca} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Analisa Akar Masalah (Root Cause Analysis)</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Identifikasi akar penyebab penyimpangan menggunakan metode 5 Whys dan kategori 5M sebagai dasar penentuan CAPA.
              </p>
            </div>
            <span className={`font-semibold ${isRcaDone ? 'text-emerald-700' : 'text-amber-700'}`}>
              {isRcaDone ? 'Analisa RCA Terisi' : 'Menunggu Pengisian RCA'}
            </span>
          </div>

          <RcaCapaAiAssistantPanel
            actorNik={currentUser.nik}
            disabled={deviation.status === 'CLOSED'}
            buildRequestPayload={(userFocusHint) => ({
              moduleType: 'DEVIATION',
              caseNumber: deviation.deviationNumber,
              title: deviation.title,
              productOrMaterial: [deviation.materialCode, deviation.materialName].filter(Boolean).join(' — ') || '-',
              batchInfo: deviation.batchNumber || '-',
              category: DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category,
              severity: deviation.severity,
              description: deviation.description,
              departmentInvestigations: (deviation.targetDepartments || []).map((deptKey) => {
                const impact = (deviation.impacts || []).find((i) => i.department === deptKey);
                return {
                  department: getDeviationDepartmentLabel(deptKey),
                  title: 'Kajian Dampak Departemen',
                  status: isDepartmentImpactCompleted(impact) ? 'SELESAI' : 'MENUNGGU',
                  findings: impact
                    ? `${impact.hasImpact ? 'Berdampak' : 'Tidak berdampak'}: ${impact.impactDescription || '-'}`
                    : 'Belum diisi',
                };
              }),
              existingRootCause: {
                problemStatement,
                why1,
                why2,
                why3,
                why4,
                why5,
                summary: rcaSummary,
              },
              existingCapas: linkedCapas.map((c) => ({
                actionType: c.actionType,
                title: c.title,
                department: c.department,
                status: c.status,
              })),
              userFocusHint,
            })}
            onApplyRootCause={(analysis) => {
              setRcaMethod('5_WHYS');
              setRcaCategory(analysis.fishbone5M.primaryFactor);
              setProblemStatement(analysis.problemStatement);
              setWhy1(analysis.fiveWhys.why1);
              setWhy2(analysis.fiveWhys.why2);
              setWhy3(analysis.fiveWhys.why3);
              setWhy4(analysis.fiveWhys.why4);
              setWhy5(analysis.fiveWhys.why5);
              setRcaSummary(analysis.rootCauseSummary);
              setFeedback({
                type: 'success',
                text: 'Analisa AI diterapkan ke form 5-Whys & Kategori 5M. Periksa lalu klik Simpan Analisa Root Cause.',
              });
            }}
            onSelectCapaRecommendation={(rec, analysis) => {
              const targetDate = new Date(
                Date.now() + Math.max(1, rec.suggestedDueDays) * 86400000
              )
                .toISOString()
                .slice(0, 10);
              if (!rcaSummary.trim()) {
                setRcaSummary(analysis.rootCauseSummary);
              }
              setNewCapaType(rec.actionType);
              setNewCapaTitle(rec.title);
              setNewCapaDesc(rec.description);
              setNewCapaDept(rec.recommendedDepartment);
              setNewCapaDueDate(targetDate);
              const matchedEmp = employees.find((e) => e.department === rec.recommendedDepartment);
              if (matchedEmp) {
                setNewCapaAssigneeNik(matchedEmp.nik);
                setNewCapaAssigneeName(matchedEmp.name);
              }
              setActiveStep('capa');
              setFeedback({
                type: 'success',
                text: 'Rekomendasi CAPA AI diisikan ke formulir CAPA. Pilih PIC lalu klik Tambahkan ke Kontrol CAPA.',
              });
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Metode Analisa</label>
              <select
                value={rcaMethod}
                disabled={deviation.status === 'CLOSED'}
                onChange={(e) => setRcaMethod(e.target.value as any)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-medium bg-white"
              >
                <option value="5_WHYS">5 Whys Analysis</option>
                <option value="FISHBONE">Fishbone (Ishikawa 5M)</option>
                <option value="GENERAL">General Investigation</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Kategori Akar Masalah (5M)</label>
              <select
                value={rcaCategory}
                disabled={deviation.status === 'CLOSED'}
                onChange={(e) => setRcaCategory(e.target.value as any)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2 font-medium bg-white"
              >
                <option value="MAN">Man (Personel / Operator)</option>
                <option value="MACHINE">Machine (Mesin / Utilitas)</option>
                <option value="MATERIAL">Material (Bahan Baku / Kemas)</option>
                <option value="METHOD">Method (SOP / Prosedur)</option>
                <option value="ENVIRONMENT">Environment (Ruangan / HVAC)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Pernyataan Masalah (Problem Statement)</label>
            <input
              type="text"
              disabled={deviation.status === 'CLOSED'}
              value={problemStatement}
              onChange={(e) => setProblemStatement(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 font-medium bg-white"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-4">
            {[
              { label: 'Why 1 — Mengapa penyimpangan ini terjadi?', val: why1, setVal: setWhy1 },
              { label: 'Why 2 — Mengapa kondisi pertama tersebut terjadi?', val: why2, setVal: setWhy2 },
              { label: 'Why 3 — Faktor apa yang menyebabkan kondisi kedua?', val: why3, setVal: setWhy3 },
              { label: 'Why 4 — Mengapa kontrol sistem tidak mencegahnya?', val: why4, setVal: setWhy4 },
              { label: 'Why 5 — Akar penyebab mendasar (Root Cause)', val: why5, setVal: setWhy5 },
            ].map((item, idx) => (
              <div key={idx} className={idx === 4 ? 'md:col-span-2' : ''}>
                <label className="block font-semibold text-slate-600 mb-1">{item.label}</label>
                <input
                  type="text"
                  disabled={deviation.status === 'CLOSED'}
                  value={item.val}
                  onChange={(e) => item.setVal(e.target.value)}
                  placeholder={`Langkah ${idx + 1}...`}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                />
              </div>
            ))}
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">Kesimpulan Akar Masalah (Root Cause Summary)</label>
            <textarea
              rows={3}
              disabled={deviation.status === 'CLOSED'}
              value={rcaSummary}
              onChange={(e) => setRcaSummary(e.target.value)}
              placeholder="Ringkas akar masalah utama yang harus diselesaikan melalui tindakan Corrective dan Preventive..."
              className="w-full border border-slate-300 rounded-lg p-3 bg-white"
            />
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            {deviation.status !== 'CLOSED' ? (
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{isSubmitting ? 'Menyimpan...' : 'Simpan Analisa Root Cause'}</span>
              </button>
            ) : (
              <span className="text-slate-500">Dokumen terkunci (Closed)</span>
            )}
            <button
              type="button"
              onClick={() => setActiveStep('capa')}
              className="px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <span>Lanjut ke Tindakan CAPA</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </form>
      )}

      {/* Stage 4: Tindakan CAPA */}
      {activeStep === 'capa' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 text-xs">
          {/* Left 7 cols: Linked CAPA Monitoring List */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Daftar CAPA Terhubung ({verifiedCapasCount}/{linkedCapas.length} Terverifikasi)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Eksekusi progres oleh PIC, unggah bukti Drive, dan verifikasi QA dilakukan terpusat di Menu Kontrol CAPA.
                </p>
              </div>
              <button
                type="button"
                onClick={openCentralCapaMenu}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <span>Buka Kontrol CAPA</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {overdueCapasCount > 0 && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-900 font-medium flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span>Terdapat {overdueCapasCount} item CAPA yang melewati tanggal target penyelesaian.</span>
              </div>
            )}

            {loadingCapas ? (
              <p className="text-center text-slate-400 py-8">Memuat status CAPA dari Menu Kontrol CAPA...</p>
            ) : linkedCapas.length > 0 ? (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {linkedCapas.map((capa) => {
                  const overdueDays = getCapaOverdueDays(capa);
                  return (
                    <div key={capa.id} className="p-4 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          <button
                            type="button"
                            onClick={() => {
                              if (typeof window !== 'undefined') {
                                window.dispatchEvent(
                                  new CustomEvent('navigate-to-module', {
                                    detail: {
                                      tab: 'capa',
                                      capaId: capa.id,
                                      capaNumber: capa.capaNumber,
                                    },
                                  })
                                );
                              }
                            }}
                            className="font-mono font-bold text-blue-700 hover:text-blue-900 hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <span>{capa.capaNumber}</span>
                            <ArrowUpRight className="w-3 h-3 shrink-0" />
                          </button>
                          <span>·</span>
                          <span className={capa.actionType === 'CORRECTIVE' ? 'text-blue-700 font-semibold' : 'text-indigo-700 font-semibold'}>
                            {CAPA_ACTION_TYPE_LABELS[capa.actionType]}
                          </span>
                          <span>·</span>
                          <span>{CAPA_DEPARTMENT_LABELS[capa.department] || capa.department}</span>
                          {overdueDays > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-bold text-red-600 tabular-nums">
                                Terlambat {overdueDays} hari
                              </span>
                            </>
                          )}
                        </div>
                        <div className="font-bold text-slate-900 text-xs">{capa.title}</div>
                        <p className="text-[11px] text-slate-500">
                          PIC: <strong className="text-slate-800">{capa.assigneeName}</strong> · Target:{' '}
                          <strong className={`font-mono tabular-nums ${overdueDays > 0 ? 'text-red-600' : 'text-slate-800'}`}>
                            {formatDateDDMMMYYYY(capa.dueDate)}
                          </strong>{' '}
                          · {capa.evidenceFiles.length} lampiran Drive
                        </p>
                      </div>

                      <div className="shrink-0">
                        <span
                          className={`font-semibold text-xs whitespace-nowrap ${
                            capa.status === 'VERIFIED'
                              ? 'text-emerald-700'
                              : capa.status === 'COMPLETED'
                              ? 'text-blue-700'
                              : capa.status === 'IN_PROGRESS'
                              ? 'text-amber-700'
                              : 'text-slate-600'
                          }`}
                        >
                          {CAPA_STATUS_LABELS[capa.status]}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-6 rounded-lg border border-dashed border-slate-300 text-center text-slate-500">
                Belum ada item CAPA yang ditugaskan dari deviasi ini. Tambahkan di formulir sebelah kanan.
              </div>
            )}
          </div>

          {/* Right 5 cols: Create CAPA Form */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Tambahkan Item CAPA Baru</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Item yang dibuat otomatis masuk ke Menu Kontrol CAPA dan mengirim notifikasi ke PIC terkait.
              </p>
            </div>

            {deviation.status === 'CLOSED' ? (
              <p className="text-xs text-slate-500 italic">
                Deviasi sudah ditutup. Tidak dapat menambahkan CAPA baru.
              </p>
            ) : (
              <form onSubmit={handleAddCapa} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Jenis Aksi</label>
                    <select
                      value={newCapaType}
                      onChange={(e) => setNewCapaType(e.target.value as 'CORRECTIVE' | 'PREVENTIVE')}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                    >
                      <option value="CORRECTIVE">Corrective Action (Koreksi)</option>
                      <option value="PREVENTIVE">Preventive Action (Pencegahan)</option>
                    </select>
                    <div className="mt-1 text-[11px] font-mono text-slate-500">
                      Nomor: {newCapaType === 'PREVENTIVE' ? 'PA-YYMM-XXX' : 'CA-YYMM-XXX'}
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Target Selesai</label>
                    <input
                      type="date"
                      required
                      value={newCapaDueDate}
                      onChange={(e) => setNewCapaDueDate(e.target.value)}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 font-mono bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">PIC Penanggung Jawab</label>
                  {employees.length > 0 ? (
                    <select
                      value={newCapaAssigneeNik}
                      onChange={(e) => {
                        const emp = employees.find((x) => x.nik === e.target.value);
                        if (emp) {
                          setNewCapaAssigneeNik(emp.nik);
                          setNewCapaAssigneeName(emp.name);
                          setNewCapaDept(emp.department || 'production');
                        }
                      }}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                    >
                      <option value="">-- Pilih Karyawan PIC --</option>
                      {employees.map((emp) => (
                        <option key={emp.nik} value={emp.nik}>
                          {emp.name} ({emp.nik}) · {CAPA_DEPARTMENT_LABELS[emp.department] || emp.department}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={newCapaAssigneeName}
                      onChange={(e) => {
                        setNewCapaAssigneeName(e.target.value);
                        if (!newCapaAssigneeNik) setNewCapaAssigneeNik('PIC-MANUAL');
                      }}
                      placeholder="Nama PIC / Staf..."
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                    />
                  )}
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Departemen Pelaksana</label>
                  <select
                    value={newCapaDept}
                    onChange={(e) => setNewCapaDept(e.target.value)}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                  >
                    {Object.entries(CAPA_DEPARTMENT_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Judul Singkat Tindakan</label>
                  <input
                    type="text"
                    required
                    value={newCapaTitle}
                    onChange={(e) => setNewCapaTitle(e.target.value)}
                    placeholder="Contoh: Kalibrasi timbangan & briefing ulang operator"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 bg-white"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Deskripsi & Kriteria Bukti</label>
                  <textarea
                    rows={3}
                    required
                    value={newCapaDesc}
                    onChange={(e) => setNewCapaDesc(e.target.value)}
                    placeholder="Uraian langkah kerja serta bukti dokumen yang wajib dilampirkan PIC..."
                    className="w-full border border-slate-300 rounded-lg p-3 bg-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isSubmitting ? 'Menambahkan...' : 'Tambahkan ke Kontrol CAPA'}</span>
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Stage 5: Verifikasi & Penutupan */}
      {activeStep === 'closure' && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5 text-xs">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-900">Verifikasi Kesiapan & Penutupan Laporan Deviasi</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Otorisasi penutupan deviasi hanya aktif apabila seluruh kajian departemen selesai, analisa RCA lengkap, dan seluruh item CAPA terverifikasi QA.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className={`p-4 rounded-lg border ${reviewProg.isAllReviewed ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'}`}>
              <span className="text-[11px] text-slate-500 block">1. Kajian Lintas Departemen</span>
              <span className={`font-bold text-sm mt-1 block tabular-nums ${reviewProg.isAllReviewed ? 'text-emerald-800' : 'text-amber-800'}`}>
                {reviewProg.completedCount}/{reviewProg.totalCount} Departemen Selesai
              </span>
              {!reviewProg.isAllReviewed && (
                <p className="text-[11px] text-amber-800 mt-1">
                  Menunggu: {reviewProg.pendingDepartments.map((d) => getDeviationDepartmentLabel(d)).join(', ')}
                </p>
              )}
            </div>

            <div className={`p-4 rounded-lg border ${isRcaDone ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'}`}>
              <span className="text-[11px] text-slate-500 block">2. Analisa Root Cause (RCA)</span>
              <span className={`font-bold text-sm mt-1 block ${isRcaDone ? 'text-emerald-800' : 'text-amber-800'}`}>
                {isRcaDone ? 'Lengkap & Tersimpan' : 'Belum Lengkap'}
              </span>
              {deviation.rootCause?.summary && (
                <p className="text-[11px] text-slate-600 mt-1 line-clamp-2">{deviation.rootCause.summary}</p>
              )}
            </div>

            <div className={`p-4 rounded-lg border ${!hasUnverifiedCapas && linkedCapas.length > 0 ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/50'}`}>
              <span className="text-[11px] text-slate-500 block">3. Verifikasi CAPA Terpusat</span>
              <span className={`font-bold text-sm mt-1 block tabular-nums ${!hasUnverifiedCapas && linkedCapas.length > 0 ? 'text-emerald-800' : 'text-amber-800'}`}>
                {linkedCapas.length === 0
                  ? 'Belum Ada CAPA'
                  : `${verifiedCapasCount}/${linkedCapas.length} Terverifikasi QA`}
              </span>
              {hasUnverifiedCapas && (
                <p className="text-[11px] text-amber-800 mt-1">
                  {pendingCapas.length} CAPA masih menunggu penyelesaian/verifikasi.
                </p>
              )}
            </div>
          </div>

          {hasUnverifiedCapas && deviation.status !== 'CLOSED' && (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
              <div className="font-bold text-amber-950 flex items-center gap-2">
                <Lock className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Penutupan Terkunci: {pendingCapas.length} dari {linkedCapas.length} CAPA Belum Terverifikasi QA
                </span>
              </div>
              <ul className="space-y-1 text-[11px] text-amber-900 pl-5 list-disc">
                {pendingCapas.map((pc) => (
                  <li key={pc.id}>
                    <span className="font-mono font-semibold">{pc.capaNumber}</span> — {pc.title} ({CAPA_STATUS_LABELS[pc.status]} · PIC {pc.assigneeName})
                  </li>
                ))}
              </ul>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={openCentralCapaMenu}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Selesaikan / Verifikasi di Menu CAPA</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
            {deviation.status === 'CLOSED' ? (
              <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Laporan deviasi telah diverifikasi dan resmi ditutup oleh {deviation.closedBy || 'Quality Manager'} pada{' '}
                  {deviation.closedAt ? formatDateDDMMMYYYY(deviation.closedAt) : '-'}.
                </span>
              </div>
            ) : isAdminOrQa ? (
              <button
                type="button"
                disabled={isSubmitting || hasUnverifiedCapas}
                onClick={() => handleUpdateStatus('CLOSED')}
                className="px-5 py-2.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Verifikasi & Tutup Laporan Deviasi (Close)</span>
              </button>
            ) : (
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 flex items-center gap-2">
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                <span>Hanya Quality Manager atau Administrator yang berwenang menutup laporan deviasi.</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleExportPdf}
              disabled={pdfBusy}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-4 h-4 text-slate-600" />
              <span>{pdfBusy ? 'Menyiapkan PDF...' : 'Unduh Laporan Resmi PDF'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Popup Modal: Isi / Perbarui Kajian Departemen */}
      {isReviewModalOpen && deviation.status !== 'CLOSED' && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-modal-title"
          onClick={() => {
            if (!isSubmitting) setIsReviewModalOpen(false);
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <h3 id="review-modal-title" className="text-sm font-bold text-slate-900">
                  {completedImpactsMap.has(reviewDept)
                    ? 'Perbarui Kajian Departemen'
                    : 'Isi Kajian Departemen'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {deviation.deviationNumber} · Peninjau: <strong className="text-slate-800">{currentUser.name}</strong> ({getDeviationDepartmentLabel(currentUser.department)})
                </p>
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsReviewModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                aria-label="Tutup popup kajian"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDepartmentImpact} className="p-5 space-y-4 text-xs">
              {reviewModalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{reviewModalError}</span>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Departemen Peninjau</label>
                <select
                  value={reviewDept}
                  onChange={(e) => syncReviewFormForDept(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 font-medium bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  {Object.entries(DEVIATION_DEPARTMENT_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl} {reviewProg.pendingDepartments.includes(k) ? '(Menunggu Kajian)' : completedImpactsMap.has(k) ? '(Sudah Dikaji)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Penilaian Dampak Mutu / Proses</label>
                <select
                  value={reviewHasImpact ? 'yes' : 'no'}
                  onChange={(e) => setReviewHasImpact(e.target.value === 'yes')}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 font-medium bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="yes">Ya, Ada Dampak Operasional / Mutu</option>
                  <option value="no">Tidak Ada Dampak Signifikan</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Hasil Kajian & Analisis Risiko <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={5}
                  required
                  value={reviewDesc}
                  onChange={(e) => setReviewDesc(e.target.value)}
                  placeholder="Jelaskan dampak terhadap alur kerja, stabilitas, jadwal produksi, atau pengendalian stok..."
                  className="w-full border border-slate-300 rounded-lg p-3 font-normal bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsReviewModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>{isSubmitting ? 'Menyimpan...' : 'Simpan Kajian'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <DeviationInvestigationFormModal
        isOpen={showInvestigationForm}
        onClose={() => setShowInvestigationForm(false)}
        deviation={deviation}
        defaultInvestigator={{ name: currentUser.name, nik: currentUser.nik }}
      />

      <DeviationEditModal
        isOpen={showEditModal}
        deviation={deviation}
        onClose={() => setShowEditModal(false)}
        currentUser={currentUser}
        onSaved={(updated) => {
          onUpdated(updated);
          setFeedback({ type: 'success', text: 'Perubahan data laporan deviasi berhasil disimpan.' });
        }}
      />

      <DeviationDeleteConfirmModal
        isOpen={showDeleteConfirm}
        deviation={deviation}
        linkedCapaCount={linkedCapas.length}
        currentUser={currentUser}
        onClose={() => setShowDeleteConfirm(false)}
        onDeleted={(deletedId, deletedNumber) => {
          setShowDeleteConfirm(false);
          if (onDeleted) {
            onDeleted(deletedId, deletedNumber);
          } else {
            onBack();
          }
        }}
      />
    </div>
  );
};

export const DeviationDetailWorkspace: React.FC<DeviationDetailWorkspaceProps> = (props) => {
  if (isDeviationV2(props.deviation)) {
    return (
      <DeviationSixStepWorkspace
        deviation={props.deviation}
        currentUser={props.currentUser}
        onBack={props.onBack}
        onUpdated={props.onUpdated}
        onDeleted={props.onDeleted}
      />
    );
  }
  return <DeviationLegacyDetailWorkspace {...props} />;
};

