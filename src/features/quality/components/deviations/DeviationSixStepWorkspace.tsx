import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  History,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import {
  DEVIATION_CATEGORY_LABELS,
  DEVIATION_DEPARTMENT_LABELS,
  DEVIATION_DEPT_REVIEW_STATUS_LABELS,
  DEVIATION_EVIDENCE_ROLE_LABELS,
  DEVIATION_STATUS_LABELS,
  DeviationCategory,
  DeviationDeptReviewItem,
  DeviationEvidenceFile,
  DeviationEvidenceRole,
  DeviationProductRecoveryStatus,
  DeviationReport,
  DeviationSeverity,
  DeviationStatus,
  DeviationWorkflowData,
  FishboneFactorCategory,
  FishboneHypothesisItem,
  PRODUCT_RECOVERY_STATUS_LABELS,
  SIX_STEP_DEVIATION_DEFINITIONS,
  WhyChainBranch,
  createDefaultDeviationWorkflow,
  getDeviationAgeDays,
  getDeviationDepartmentLabel,
  getDeviationSlaDays,
  getDeviationSlaOverdueDays,
  isAdminOrManagerRole,
  isSupervisorOrAboveRole,
} from '../../types/deviationTypes';
import { deviationService } from '../../services/deviationService';
import { capaService } from '../../services/capaService';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_DEPARTMENT_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
  CapaActionType,
  getCapaOverdueDays,
} from '../../types/capaTypes';
import { googleDriveService } from '../../../../core/google/googleDriveService';
import {
  autoArchiveDeviationReportPdf,
  downloadPdfBlob,
  generateDeviationReportPdf,
} from '../../../../core/google/officialReportPdfService';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { RcaCapaAiAssistantPanel } from '../shared/RcaCapaAiAssistantPanel';
import { TieredRcaWorkspace } from '../shared/TieredRcaWorkspace';
import { CapaCreateModal } from '../capa/CapaCreateModal';
import { DeviationInvestigationFormModal } from './DeviationInvestigationFormModal';
import { DeviationEditModal } from './DeviationEditModal';
import { DeviationDeleteConfirmModal } from './DeviationDeleteConfirmModal';
import {
  RcaAiAnalysisStage,
  RcaCapaAiAnalysisResult,
  RcaCapaAiAnalyzeRequest,
  RcaCapaAiRecommendation,
} from '../../services/qualityAiService';
import {
  buildSyncedRootCausePayload,
  ensureWhyBranchesForSelected,
  generateRcaId,
  getActiveWhyBranches,
  mergeAiWhyChainsWithSelectedHypotheses,
  normalizeTieredRcaState,
} from '../../utils/tieredRcaUtils';

interface DeviationSixStepWorkspaceProps {
  deviation: DeviationReport;
  currentUser: { name: string; nik: string; role: string; department?: string };
  onBack: () => void;
  onUpdated: (updated: DeviationReport) => void;
  onDeleted?: (deletedId: string, deviationNumber: string) => void;
}

function getNormalizedWorkflow(dev: DeviationReport): DeviationWorkflowData {
  if (dev.workflowData && dev.workflowData.schemaVersion === 2) {
    return JSON.parse(JSON.stringify(dev.workflowData));
  }
  return createDefaultDeviationWorkflow({
    incidentDate: dev.createdAt.slice(0, 10),
    category: dev.category,
    severity: dev.severity,
    targetDepartments: dev.targetDepartments,
  });
}

function getDefaultOpenStep(dev: DeviationReport, wf: DeviationWorkflowData, capaCount: number): number {
  if (dev.status === 'CLOSED') return 7;
  if (dev.status === 'CAPA') return capaCount > 0 ? 6 : 5;
  if (!wf.qaTriage.validated) return 2;
  const recoveryDone =
    wf.productRecovery &&
    ['RELEASED', 'NOT_REQUIRED', 'REJECTED'].includes(wf.productRecovery.status);
  if (!recoveryDone) return 3;
  const allApproved = wf.deptReviews.length > 0 && wf.deptReviews.every((r) => r.status === 'APPROVED');
  if (!allApproved) return 4;
  return 5;
}

export const DeviationSixStepWorkspace: React.FC<DeviationSixStepWorkspaceProps> = ({
  deviation,
  currentUser,
  onBack,
  onUpdated,
  onDeleted,
}) => {
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [wf, setWf] = useState<DeviationWorkflowData>(() => getNormalizedWorkflow(deviation));
  const [linkedCapas, setLinkedCapas] = useState<CapaActionRecord[]>([]);
  const [loadingCapas, setLoadingCapas] = useState(false);

  const [expandedStep, setExpandedStep] = useState<number>(() =>
    getDefaultOpenStep(deviation, getNormalizedWorkflow(deviation), 0)
  );
  const [showTimeline, setShowTimeline] = useState(false);

  // Step 1
  const [immediateActionDraft, setImmediateActionDraft] = useState(
    () => getNormalizedWorkflow(deviation).immediateAction || ''
  );
  const [step1UploadRole, setStep1UploadRole] = useState<DeviationEvidenceRole>('SUPPORTING_DOC');
  const [uploadingStep1, setUploadingStep1] = useState(false);

  // Step 2: QA Triage & Quarantine
  const [verifiedCategory, setVerifiedCategory] = useState<DeviationCategory>(
    () => getNormalizedWorkflow(deviation).qaTriage.verifiedCategory || deviation.category
  );
  const [riskLevel, setRiskLevel] = useState<DeviationSeverity>(
    () => getNormalizedWorkflow(deviation).qaTriage.riskLevel || deviation.severity
  );
  const [triageDepts, setTriageDepts] = useState<string[]>(() =>
    deviation.targetDepartments.length > 0 ? deviation.targetDepartments : ['production', 'quality']
  );
  const [triageNotes, setTriageNotes] = useState(
    () => getNormalizedWorkflow(deviation).qaTriage.triageNotes || ''
  );

  // Step 3: Product Recovery
  const [recoveryStatus, setRecoveryStatus] = useState<DeviationProductRecoveryStatus>(
    () => getNormalizedWorkflow(deviation).productRecovery?.status || 'PENDING'
  );
  const [recoveryMethod, setRecoveryMethod] = useState(
    () => getNormalizedWorkflow(deviation).productRecovery?.recoveryMethod || ''
  );
  const [recoveryBulkLotRef, setRecoveryBulkLotRef] = useState(
    () => getNormalizedWorkflow(deviation).productRecovery?.bulkLotRef || deviation.batchNumber || ''
  );
  const [recoveryActionPlan, setRecoveryActionPlan] = useState(
    () => getNormalizedWorkflow(deviation).productRecovery?.actionPlan || ''
  );
  const [recoveryRetestResult, setRecoveryRetestResult] = useState(
    () => getNormalizedWorkflow(deviation).productRecovery?.retestResult || ''
  );
  const [recoveryReleaseNote, setRecoveryReleaseNote] = useState(
    () => getNormalizedWorkflow(deviation).productRecovery?.releaseDecisionNote || ''
  );
  const [recoveryPicName, setRecoveryPicName] = useState(
    () => getNormalizedWorkflow(deviation).productRecovery?.picName || ''
  );
  const [recoveryTargetDate, setRecoveryTargetDate] = useState(
    () => getNormalizedWorkflow(deviation).productRecovery?.targetDate || ''
  );
  const [uploadingRecovery, setUploadingRecovery] = useState(false);

  // Step 4: Department Review Drafts
  const [deptDrafts, setDeptDrafts] = useState<
    Record<string, { hasImpact: boolean; impactDescription: string }>
  >({});
  const [qaReviewNotes, setQaReviewNotes] = useState<Record<string, string>>({});
  const [uploadingDept, setUploadingDept] = useState<string | null>(null);

  // Step 4: Tiered RCA & CAPA Creation
  const [primaryFactor, setPrimaryFactor] = useState<FishboneFactorCategory>(
    () =>
      normalizeTieredRcaState({
        rootCause: deviation.rootCause,
        fallbackProblemStatement: deviation.description,
      }).primaryFactor
  );
  const [problemStatement, setProblemStatement] = useState(
    () =>
      normalizeTieredRcaState({
        rootCause: deviation.rootCause,
        fallbackProblemStatement: deviation.description,
      }).problemStatement
  );
  const [fishboneHypotheses, setFishboneHypotheses] = useState<FishboneHypothesisItem[]>(
    () =>
      normalizeTieredRcaState({
        rootCause: deviation.rootCause,
        fallbackProblemStatement: deviation.description,
      }).hypotheses
  );
  const [whyChains, setWhyChains] = useState<WhyChainBranch[]>(
    () =>
      normalizeTieredRcaState({
        rootCause: deviation.rootCause,
        fallbackProblemStatement: deviation.description,
      }).whyChains
  );
  const [rcaSummary, setRcaSummary] = useState(deviation.rootCause?.summary || '');

  const [showCreateCapaModal, setShowCreateCapaModal] = useState(false);
  const [capaActionTab, setCapaActionTab] = useState<CapaActionType>('CORRECTIVE');
  const [capaDraftPreset, setCapaDraftPreset] = useState<{
    actionType?: CapaActionType;
    title?: string;
    description?: string;
    department?: string;
    dueDate?: string;
  } | null>(null);

  // Step 6: Effectiveness & Closure
  const [effCriteria, setEffCriteria] = useState(
    () => getNormalizedWorkflow(deviation).effectiveness.criteria || ''
  );
  const [effResult, setEffResult] = useState(
    () => getNormalizedWorkflow(deviation).effectiveness.resultSummary || ''
  );
  const [effVerdict, setEffVerdict] = useState<boolean | undefined>(
    () => getNormalizedWorkflow(deviation).effectiveness.isEffective
  );

  // Save & PDF progress feedback
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const saving = savingKey !== null;
  const [pdfBusyKey, setPdfBusyKey] = useState<string | null>(null);
  const pdfBusy = pdfBusyKey !== null;
  const [showInvestigationForm, setShowInvestigationForm] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [lastSavedNotice, setLastSavedNotice] = useState<{ step: number; text: string } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Sync local state whenever incoming deviation prop updates
  useEffect(() => {
    const nextWf = getNormalizedWorkflow(deviation);
    setWf(nextWf);
    setImmediateActionDraft(nextWf.immediateAction || '');
    setVerifiedCategory(nextWf.qaTriage.verifiedCategory || deviation.category);
    setRiskLevel(nextWf.qaTriage.riskLevel || deviation.severity);
    setTriageDepts(
      deviation.targetDepartments.length > 0 ? deviation.targetDepartments : ['production', 'quality']
    );
    setTriageNotes(nextWf.qaTriage.triageNotes || '');
    setRecoveryStatus(nextWf.productRecovery?.status || 'PENDING');
    setRecoveryMethod(nextWf.productRecovery?.recoveryMethod || '');
    setRecoveryBulkLotRef(nextWf.productRecovery?.bulkLotRef || deviation.batchNumber || '');
    setRecoveryActionPlan(nextWf.productRecovery?.actionPlan || '');
    setRecoveryRetestResult(nextWf.productRecovery?.retestResult || '');
    setRecoveryReleaseNote(nextWf.productRecovery?.releaseDecisionNote || '');
    setRecoveryPicName(nextWf.productRecovery?.picName || '');
    setRecoveryTargetDate(nextWf.productRecovery?.targetDate || '');

    const normalizedRca = normalizeTieredRcaState({
      rootCause: deviation.rootCause,
      fallbackProblemStatement: deviation.description,
    });
    setPrimaryFactor(normalizedRca.primaryFactor);
    setProblemStatement(normalizedRca.problemStatement);
    setFishboneHypotheses(normalizedRca.hypotheses);
    setWhyChains(normalizedRca.whyChains);
    setRcaSummary(normalizedRca.summary);

    setEffCriteria(nextWf.effectiveness.criteria || '');
    setEffResult(nextWf.effectiveness.resultSummary || '');
    setEffVerdict(nextWf.effectiveness.isEffective);
  }, [deviation]);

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
    const handleCapaUpdated = () => loadLinkedCapas(true);
    window.addEventListener('capa_actions_updated', handleCapaUpdated);
    return () => window.removeEventListener('capa_actions_updated', handleCapaUpdated);
  }, [deviation.id, deviation.deviationNumber]);

  const isClosed = deviation.status === 'CLOSED';
  const canSupervisorEdit = isSupervisorOrAboveRole(currentUser.role);
  const canAdminOrManagerDelete = isAdminOrManagerRole(currentUser.role);
  const userDept = (currentUser.department || '').trim().toLowerCase();
  const userIsAdminOrQa = currentUser.role === 'admin' || userDept === 'quality';
  const userIsQm =
    currentUser.role === 'admin' ||
    (currentUser.role === 'manager' && (userDept === 'quality' || userDept === 'management'));
  const userIsInitiator =
    Boolean(currentUser.nik && deviation.initiatorNik === currentUser.nik) ||
    Boolean(currentUser.name && deviation.initiatorName === currentUser.name);

  const ageDays = getDeviationAgeDays(deviation);
  const slaDays = getDeviationSlaDays(deviation.severity);
  const overdueDays = getDeviationSlaOverdueDays(deviation);

  const deptReviews = wf.deptReviews || [];
  const approvedReviewsCount = deptReviews.filter((r) => r.status === 'APPROVED').length;
  const submittedReviewsCount = deptReviews.filter((r) => r.status === 'SUBMITTED').length;
  const returnedReviewsCount = deptReviews.filter((r) => r.status === 'RETURNED').length;

  const correctiveCapas = linkedCapas.filter((c) => c.actionType === 'CORRECTIVE');
  const preventiveCapas = linkedCapas.filter((c) => c.actionType === 'PREVENTIVE');
  const verifiedCorrectiveCount = correctiveCapas.filter((c) => c.status === 'VERIFIED').length;
  const verifiedPreventiveCount = preventiveCapas.filter((c) => c.status === 'VERIFIED').length;
  const verifiedCapasCount = linkedCapas.filter((c) => c.status === 'VERIFIED').length;
  const pendingCapasCount = linkedCapas.length - verifiedCapasCount;

  const canEditProductRecovery =
    !isClosed &&
    (userIsAdminOrQa ||
      userIsInitiator ||
      ['production', 'rnd', 'quality', 'warehouse'].includes(userDept) ||
      deptReviews.some((r) => r.department === userDept));

  const openCreateCapaWithType = (actionType: CapaActionType) => {
    setCapaDraftPreset({ actionType });
    setShowCreateCapaModal(true);
  };

  const showToast = (type: 'success' | 'error', text: string, step?: number) => {
    setFeedback({ type, text });
    if (type === 'success' && step) {
      setLastSavedNotice({ step, text });
      setTimeout(() => {
        setLastSavedNotice((prev) => (prev?.step === step && prev?.text === text ? null : prev));
      }, 6000);
    }
    setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 6000);
  };

  const openCentralCapaMenu = () => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('navigate-to-module', { detail: { tab: 'capa' } }));
    }
  };

  const openCapaByNumber = (capa: CapaActionRecord) => {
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
  };

  const getStepSummary = (step: number): { text: string; tone: 'slate' | 'amber' | 'emerald' | 'red' } => {
    switch (step) {
      case 1:
        return {
          text: `${wf.evidenceFiles.length} bukti Drive`,
          tone: 'emerald',
        };
      case 2:
        if (wf.qaTriage.validated && wf.batchQuarantine.executed) {
          return { text: 'Terverifikasi + Batch Hold', tone: 'emerald' };
        }
        if (wf.qaTriage.validated) {
          return { text: 'Terverifikasi QA', tone: 'emerald' };
        }
        return { text: 'Menunggu Verifikasi QA', tone: 'amber' };
      case 3: {
        const recStatus = wf.productRecovery?.status || 'PENDING';
        if (recStatus === 'RELEASED') {
          return { text: 'Bulk Terselamatkan & Layak Rilis', tone: 'emerald' };
        }
        if (recStatus === 'NOT_REQUIRED') {
          return { text: 'Tidak Perlu Recovery', tone: 'emerald' };
        }
        if (recStatus === 'IN_PROGRESS') {
          return { text: 'Recovery Berjalan', tone: 'amber' };
        }
        if (recStatus === 'REJECTED') {
          return { text: 'Recovery Gagal / Ditolak', tone: 'red' };
        }
        return { text: 'Menunggu Product Recovery', tone: 'amber' };
      }
      case 4:
        if (deptReviews.length === 0) return { text: 'Belum ada dept', tone: 'slate' };
        if (returnedReviewsCount > 0) {
          return { text: `${returnedReviewsCount} Perlu Revisi`, tone: 'red' };
        }
        if (approvedReviewsCount === deptReviews.length) {
          return { text: `${approvedReviewsCount}/${deptReviews.length} Disetujui`, tone: 'emerald' };
        }
        if (submittedReviewsCount > 0) {
          return { text: `${submittedReviewsCount} Menunggu Review QA`, tone: 'amber' };
        }
        return { text: `${approvedReviewsCount}/${deptReviews.length} Selesai`, tone: 'amber' };
      case 5: {
        if (deviation.rootCause?.summary) {
          return {
            text: `${correctiveCapas.length} CA · ${preventiveCapas.length} PA · RCA Selesai`,
            tone: 'emerald',
          };
        }
        const hyps = deviation.rootCause?.fishboneHypotheses || [];
        if (hyps.length > 0) {
          const selectedCount = hyps.filter((h) => h.status === 'SELECTED').length;
          return { text: `${hyps.length} Faktor · ${selectedCount} Terpilih`, tone: 'amber' };
        }
        return { text: 'Belum Dianalisa', tone: 'slate' };
      }
      case 6:
        if (linkedCapas.length === 0) return { text: 'Belum Ada CAPA', tone: 'slate' };
        if (verifiedCapasCount === linkedCapas.length) {
          return { text: `${verifiedCapasCount}/${linkedCapas.length} Terverifikasi`, tone: 'emerald' };
        }
        return { text: `${verifiedCapasCount}/${linkedCapas.length} Terverifikasi`, tone: 'amber' };
      case 7:
        if (isClosed) return { text: 'Selesai (Closed)', tone: 'emerald' };
        if (wf.effectiveness.isEffective === true) return { text: 'Efektif · Siap Tutup', tone: 'emerald' };
        if (wf.effectiveness.isEffective === false) return { text: 'Belum Efektif', tone: 'red' };
        return { text: 'Menunggu Evaluasi', tone: 'slate' };
      default:
        return { text: '-', tone: 'slate' };
    }
  };

  // Manual Main Case Status Switcher
  const handleChangeMainStatus = async (nextStatus: DeviationStatus) => {
    if (nextStatus === deviation.status) return;
    setSavingKey('main-status');
    try {
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          status: nextStatus,
          closedAt: nextStatus === 'CLOSED' ? new Date().toISOString() : undefined,
          closedBy: nextStatus === 'CLOSED' ? `${currentUser.name} (${currentUser.nik})` : undefined,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Status Laporan Diubah ke ${DEVIATION_STATUS_LABELS[nextStatus]}`,
          detail: `Diperbarui manual oleh ${currentUser.name}`,
          stage: nextStatus,
        }
      );
      onUpdated(updated);
      showToast('success', `Status laporan diperbarui menjadi ${DEVIATION_STATUS_LABELS[nextStatus]}.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal memperbarui status deviasi.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 1: Save immediate action & upload Drive evidence
  const handleSaveImmediateAction = async () => {
    setSavingKey('step1-immediate');
    try {
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          workflowPatch: {
            immediateAction: immediateActionDraft.trim(),
          },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Tahap 1 — Pembaruan Tindakan Segera',
          detail: immediateActionDraft.trim() || '-',
          stage: 'REPORTED',
        }
      );
      onUpdated(updated);
      showToast('success', 'Tindakan segera tersimpan ke Cloudflare D1.', 1);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan tindakan segera.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleUploadStep1Evidence = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingStep1(true);
    try {
      const uploaded = await googleDriveService.uploadDeviationEvidenceFile(
        file,
        deviation.deviationNumber,
        step1UploadRole,
        currentUser.name
      );
      const nextEvidence: DeviationEvidenceFile = {
        id: `ev-${Date.now()}`,
        role: step1UploadRole,
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        previewUrl: uploaded.previewUrl,
        webViewLink: uploaded.webViewLink,
        uploadedAt: uploaded.uploadedAt,
        uploadedBy: uploaded.uploadedBy,
      };
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          workflowPatch: {
            evidenceFiles: [...(wf.evidenceFiles || []), nextEvidence],
          },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Tahap 1 — Unggah Bukti Google Drive',
          detail: `${DEVIATION_EVIDENCE_ROLE_LABELS[step1UploadRole]}: ${uploaded.fileName}`,
          stage: 'REPORTED',
        }
      );
      onUpdated(updated);
      showToast('success', `Bukti "${uploaded.fileName}" tersimpan ke Google Drive.`, 1);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengunggah bukti ke Google Drive.');
    } finally {
      setUploadingStep1(false);
    }
  };

  // Step 2: QA Verification & Target Departments + Batch Quarantine
  const handleToggleTriageDept = (dept: string) => {
    setTriageDepts((prev) => {
      if (prev.includes(dept)) {
        return prev.length > 1 ? prev.filter((d) => d !== dept) : prev;
      }
      return [...prev, dept];
    });
  };

  const handleSaveQaTriage = async () => {
    setSavingKey('qa-triage');
    try {
      const existingReviews = wf.deptReviews || [];
      const triageKeys = triageDepts.map((d) => d.trim().toLowerCase());
      const nextDeptReviews: DeviationDeptReviewItem[] = [];
      const handledKeys = new Set<string>();

      // 1. Preserve existing reviews in their exact order and content
      existingReviews.forEach((rev) => {
        const key = rev.department.trim().toLowerCase();
        if (rev.status === 'SUBMITTED' || rev.status === 'APPROVED' || triageKeys.includes(key)) {
          nextDeptReviews.push(rev);
          handledKeys.add(key);
        }
      });

      // 2. Append newly added departments as PENDING
      triageKeys.forEach((key) => {
        if (!handledKeys.has(key)) {
          nextDeptReviews.push({
            department: key,
            departmentLabel: DEVIATION_DEPARTMENT_LABELS[key] || key.toUpperCase(),
            status: 'PENDING',
            hasImpact: false,
            impactDescription: '',
            evidenceFiles: [],
            revisionCount: 0,
          });
          handledKeys.add(key);
        }
      });

      const nextStatus: DeviationStatus = deviation.status === 'DRAFT' ? 'REVIEW' : deviation.status;
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          status: nextStatus,
          category: verifiedCategory,
          severity: riskLevel,
          targetDepartments: triageDepts,
          workflowPatch: {
            qaTriage: {
              validated: true,
              validatedByName: currentUser.name,
              validatedByNik: currentUser.nik,
              validatedAt: new Date().toISOString(),
              verifiedCategory,
              riskLevel,
              triageNotes: triageNotes.trim(),
            },
            deptReviews: nextDeptReviews,
          },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department || 'quality',
          actionTitle: 'Tahap 2 — Verifikasi QA & Penetapan Departemen Peninjau',
          detail: `Kategori ${DEVIATION_CATEGORY_LABELS[verifiedCategory]}, Risiko ${riskLevel}. Departemen: ${triageDepts
            .map((d) => getDeviationDepartmentLabel(d))
            .join(', ')}`,
          stage: 'QA_TRIAGE',
        }
      );
      onUpdated(updated);
      setExpandedStep(3);
      showToast('success', 'Verifikasi QA tersimpan & notifikasi dikirim ke departemen terkait.', 2);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan verifikasi QA.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 3: Product Recovery
  const handleSaveProductRecovery = async () => {
    if (
      recoveryStatus !== 'NOT_REQUIRED' &&
      !recoveryActionPlan.trim() &&
      !recoveryMethod.trim()
    ) {
      showToast(
        'error',
        'Isi metode atau uraian tindakan product recovery terlebih dahulu, atau pilih "Tidak Perlu Recovery".'
      );
      return;
    }

    setSavingKey('product-recovery');
    try {
      const now = new Date().toISOString();
      const existingFiles = wf.productRecovery?.evidenceFiles || [];
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          status: deviation.status === 'DRAFT' ? 'REVIEW' : deviation.status,
          workflowPatch: {
            productRecovery: {
              status: recoveryStatus,
              recoveryMethod: recoveryMethod.trim(),
              bulkLotRef: recoveryBulkLotRef.trim() || deviation.batchNumber || '',
              actionPlan: recoveryActionPlan.trim(),
              retestResult: recoveryRetestResult.trim(),
              releaseDecisionNote: recoveryReleaseNote.trim(),
              picName: recoveryPicName.trim(),
              targetDate: recoveryTargetDate.trim(),
              evidenceFiles: existingFiles,
              updatedByName: currentUser.name,
              updatedByNik: currentUser.nik,
              updatedAt: now,
            },
          },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department || 'production',
          actionTitle: `Tahap 3 — Product Recovery (${PRODUCT_RECOVERY_STATUS_LABELS[recoveryStatus]})`,
          detail: [
            recoveryMethod.trim() ? `Metode: ${recoveryMethod.trim()}` : '',
            recoveryBulkLotRef.trim() ? `Bulk/Lot: ${recoveryBulkLotRef.trim()}` : '',
            recoveryActionPlan.trim() || recoveryReleaseNote.trim() || '-',
          ]
            .filter(Boolean)
            .join(' · '),
          stage: 'PRODUCT_RECOVERY',
        }
      );
      onUpdated(updated);
      showToast('success', 'Data & status Product Recovery tersimpan ke Cloudflare D1.', 3);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan data Product Recovery.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleUploadRecoveryEvidence = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingRecovery(true);
    try {
      const uploaded = await googleDriveService.uploadDeviationEvidenceFile(
        file,
        deviation.deviationNumber,
        'PRODUCT_RECOVERY',
        currentUser.name
      );
      const nextFile: DeviationEvidenceFile = {
        id: `ev-rec-${Date.now()}`,
        role: 'SUPPORTING_DOC',
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        previewUrl: uploaded.previewUrl,
        webViewLink: uploaded.webViewLink,
        uploadedAt: uploaded.uploadedAt,
        uploadedBy: uploaded.uploadedBy,
      };
      const baseRec = wf.productRecovery || {
        status: recoveryStatus,
        recoveryMethod: recoveryMethod.trim(),
        bulkLotRef: recoveryBulkLotRef.trim(),
        actionPlan: recoveryActionPlan.trim(),
        retestResult: recoveryRetestResult.trim(),
        releaseDecisionNote: recoveryReleaseNote.trim(),
        picName: recoveryPicName.trim(),
        targetDate: recoveryTargetDate.trim(),
        evidenceFiles: [],
      };
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          workflowPatch: {
            productRecovery: {
              ...baseRec,
              evidenceFiles: [...(baseRec.evidenceFiles || []), nextFile],
            },
          },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Tahap 3 — Bukti Product Recovery / Hasil Uji Ulang',
          detail: uploaded.fileName,
          stage: 'PRODUCT_RECOVERY',
        }
      );
      onUpdated(updated);
      showToast('success', `Bukti Product Recovery "${uploaded.fileName}" tersimpan ke Google Drive.`, 3);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengunggah bukti Product Recovery.');
    } finally {
      setUploadingRecovery(false);
    }
  };

  // Step 4: Department Review Submit & QA Approve / Return
  const getDraftForDept = (rev: DeviationDeptReviewItem) => {
    return (
      deptDrafts[rev.department] || {
        hasImpact: rev.hasImpact,
        impactDescription: rev.impactDescription || '',
      }
    );
  };

  const handleDeptDraftChange = (
    dept: string,
    patch: Partial<{ hasImpact: boolean; impactDescription: string }>
  ) => {
    setDeptDrafts((prev) => {
      const existingRev = deptReviews.find((r) => r.department === dept);
      const current = prev[dept] || {
        hasImpact: existingRev?.hasImpact ?? false,
        impactDescription: existingRev?.impactDescription ?? '',
      };
      return {
        ...prev,
        [dept]: { ...current, ...patch },
      };
    });
  };

  const handleUploadDeptEvidence = async (
    dept: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadingDept(dept);
    try {
      const uploaded = await googleDriveService.uploadDeviationEvidenceFile(
        file,
        deviation.deviationNumber,
        `DEPT_${dept.toUpperCase()}`,
        currentUser.name
      );
      const nextFile: DeviationEvidenceFile = {
        id: `ev-dept-${Date.now()}`,
        role: 'SUPPORTING_DOC',
        fileId: uploaded.fileId,
        fileName: uploaded.fileName,
        mimeType: uploaded.mimeType,
        previewUrl: uploaded.previewUrl,
        webViewLink: uploaded.webViewLink,
        uploadedAt: uploaded.uploadedAt,
        uploadedBy: uploaded.uploadedBy,
      };
      const nextReviews = deptReviews.map((rev) =>
        rev.department === dept
          ? { ...rev, evidenceFiles: [...(rev.evidenceFiles || []), nextFile] }
          : rev
      );
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          workflowPatch: { deptReviews: nextReviews },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Tahap 4 — Bukti Kajian ${getDeviationDepartmentLabel(dept)}`,
          detail: uploaded.fileName,
          stage: 'DEPT_REVIEW',
        }
      );
      onUpdated(updated);
      showToast('success', `Bukti kajian ${getDeviationDepartmentLabel(dept)} tersimpan ke Drive.`, 4);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengunggah bukti kajian departemen.');
    } finally {
      setUploadingDept(null);
    }
  };

  const handleSubmitDeptReview = async (rev: DeviationDeptReviewItem) => {
    const draft = getDraftForDept(rev);
    if (!draft.impactDescription.trim()) {
      showToast('error', `Isi hasil kajian dampak untuk ${rev.departmentLabel} terlebih dahulu.`);
      return;
    }

    setSavingKey(`dept-submit-${rev.department}`);
    try {
      const now = new Date().toISOString();
      const nextReviews: DeviationDeptReviewItem[] = deptReviews.map((item) =>
        item.department === rev.department
          ? {
              ...item,
              status: 'SUBMITTED',
              hasImpact: draft.hasImpact,
              impactDescription: draft.impactDescription.trim(),
              reviewedBy: currentUser.name,
              reviewedByNik: currentUser.nik,
              reviewDate: now,
            }
          : item
      );
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          status: deviation.status === 'DRAFT' ? 'REVIEW' : deviation.status,
          workflowPatch: { deptReviews: nextReviews },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Tahap 4 — Kajian ${rev.departmentLabel} Dikirim`,
          detail: `${draft.hasImpact ? 'Ada Dampak' : 'Tidak Ada Dampak'}: ${draft.impactDescription.trim()}`,
          stage: 'DEPT_REVIEW',
        }
      );
      onUpdated(updated);
      showToast('success', `Kajian ${rev.departmentLabel} terkirim untuk direview QA.`, 4);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengirim kajian departemen.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleQaReviewDept = async (
    rev: DeviationDeptReviewItem,
    decision: 'APPROVED' | 'RETURNED'
  ) => {
    const note = (qaReviewNotes[rev.department] || '').trim();
    if (decision === 'RETURNED' && !note) {
      showToast('error', 'Tuliskan catatan revisi QA sebelum mengembalikan kajian ke departemen.');
      return;
    }

    setSavingKey(`dept-qa-${rev.department}`);
    try {
      const now = new Date().toISOString();
      const nextReviews: DeviationDeptReviewItem[] = deptReviews.map((item) =>
        item.department === rev.department
          ? {
              ...item,
              status: decision,
              qaReviewNote: note || (decision === 'APPROVED' ? 'Kajian disetujui QA' : item.qaReviewNote),
              qaReviewedBy: `${currentUser.name} (${currentUser.nik})`,
              qaReviewedAt: now,
              revisionCount: decision === 'RETURNED' ? (item.revisionCount || 0) + 1 : item.revisionCount || 0,
            }
          : item
      );
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          workflowPatch: { deptReviews: nextReviews },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department || 'quality',
          actionTitle:
            decision === 'APPROVED'
              ? `Tahap 4 — Kajian ${rev.departmentLabel} Disetujui QA`
              : `Tahap 4 — Kajian ${rev.departmentLabel} Dikembalikan untuk Revisi`,
          detail: note || '-',
          stage: 'DEPT_REVIEW',
        }
      );
      onUpdated(updated);
      showToast(
        'success',
        decision === 'APPROVED'
          ? `Kajian ${rev.departmentLabel} disetujui QA.`
          : `Kajian ${rev.departmentLabel} dikembalikan untuk revisi.`,
        4
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan hasil review QA.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 5: Separated Stage AI Assistants + Save Root Cause + Create CAPA (CA & PA)
  const buildDeviationAiPayload = (
    userFocusHint: string,
    analysisStage: RcaAiAnalysisStage
  ): RcaCapaAiAnalyzeRequest => ({
    moduleType: 'DEVIATION',
    analysisStage,
    capaScope: 'ALL',
    caseNumber: deviation.deviationNumber,
    title: deviation.title,
    productOrMaterial:
      [deviation.materialCode, deviation.materialName].filter(Boolean).join(' - ') ||
      deviation.title,
    batchInfo: deviation.batchNumber || '-',
    category: DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category,
    severity: deviation.severity,
    description: deviation.description,
    qaAssessmentNotes: wf.qaTriage.triageNotes,
    containmentSummary: [
      wf.immediateAction,
      wf.batchQuarantine.executed
        ? `Batch Hold Aktif (${wf.batchQuarantine.lotRef}): ${wf.batchQuarantine.holdNote}`
        : '',
      wf.productRecovery && wf.productRecovery.status !== 'PENDING'
        ? `Product Recovery (${PRODUCT_RECOVERY_STATUS_LABELS[wf.productRecovery.status]}): ${wf.productRecovery.recoveryMethod || '-'} — ${wf.productRecovery.actionPlan || '-'}${wf.productRecovery.retestResult ? ` | Re-test: ${wf.productRecovery.retestResult}` : ''}`
        : '',
    ]
      .filter(Boolean)
      .join(' | '),
    departmentInvestigations: deptReviews.map((rev) => ({
      department: rev.departmentLabel,
      title: rev.hasImpact ? 'Terdampak' : 'Tidak Terdampak',
      status: rev.status,
      findings: rev.impactDescription,
    })),
    selectedCauses: fishboneHypotheses
      .filter((h) => h.status === 'SELECTED')
      .map((h) => ({
        hypothesisId: h.id,
        category: h.category,
        factorTitle: h.factorTitle,
        investigationNotes: h.investigationNotes,
      })),
    eliminatedCauses: fishboneHypotheses
      .filter((h) => h.status === 'ELIMINATED')
      .map((h) => ({
        category: h.category,
        factorTitle: h.factorTitle,
        investigationNotes: h.investigationNotes,
      })),
    existingRootCause: {
      problemStatement,
      fishboneHypotheses: fishboneHypotheses.map((h) => ({
        id: h.id,
        category: h.category,
        factorTitle: h.factorTitle,
        investigationNotes: h.investigationNotes,
        status: h.status,
      })),
      whyChains: getActiveWhyBranches(fishboneHypotheses, whyChains).map((b) => ({
        hypothesisId: b.hypothesisId,
        category: b.category,
        causeTitle: b.causeTitle,
        steps: b.steps,
        branchRootCause: b.branchRootCause || '',
      })),
      summary: rcaSummary,
    },
    existingCapas: linkedCapas.map((c) => ({
      actionType: c.actionType,
      title: c.title,
      department: c.department,
      status: c.status,
    })),
    userFocusHint,
  });

  const handleApplyAiFishbone = (analysis: RcaCapaAiAnalysisResult) => {
    const nextPrimary = analysis.fishbone5M?.primaryFactor || primaryFactor || 'METHOD';
    setPrimaryFactor(nextPrimary);
    if (analysis.problemStatement) {
      setProblemStatement(analysis.problemStatement);
    }

    if (Array.isArray(analysis.fishboneHypotheses) && analysis.fishboneHypotheses.length > 0) {
      const nextHyps: FishboneHypothesisItem[] = analysis.fishboneHypotheses.map((h) => ({
        id: generateRcaId(`fb-${h.category.toLowerCase()}`),
        category: h.category,
        factorTitle: h.factorTitle,
        investigationNotes: h.investigationNotes,
        status:
          h.status === 'SELECTED' || h.status === 'ELIMINATED'
            ? h.status
            : 'INVESTIGATING',
        updatedAt: new Date().toISOString(),
      }));
      setFishboneHypotheses(nextHyps);
      setWhyChains(ensureWhyBranchesForSelected(nextHyps, whyChains));
    }

    showToast(
      'success',
      'Draf Fishbone 5M diterapkan. Lengkapi catatan investigasi dan tandai penyebab Terpilih sebelum menjalankan AI Tahap 3.',
      5
    );
  };

  const handleApplyAiWhyAndCapa = (analysis: RcaCapaAiAnalysisResult) => {
    if (Array.isArray(analysis.whyChains) && analysis.whyChains.length > 0) {
      const mergedChains = mergeAiWhyChainsWithSelectedHypotheses(
        fishboneHypotheses,
        whyChains,
        analysis.whyChains
      );
      setWhyChains(mergedChains);
    }

    if (analysis.rootCauseSummary) {
      setRcaSummary(analysis.rootCauseSummary);
    }
    if (analysis.suggestedEffectivenessCriteria && !effCriteria.trim()) {
      setEffCriteria(analysis.suggestedEffectivenessCriteria);
    }
    showToast(
      'success',
      'Cabang Why dinamis & kesimpulan akar masalah diterapkan sesuai faktor Terpilih. Klik Simpan Root Cause untuk menyimpan.',
      5
    );
  };

  const handleSelectAiCapaRec = (
    rec: RcaCapaAiRecommendation,
    analysis: RcaCapaAiAnalysisResult
  ) => {
    if (!rcaSummary.trim() && analysis.rootCauseSummary) {
      handleApplyAiWhyAndCapa(analysis);
    }
    const dueDays = Math.max(1, Number(rec.suggestedDueDays || 7));
    const dueDateStr = new Date(Date.now() + dueDays * 86400000).toISOString().slice(0, 10);
    setCapaDraftPreset({
      actionType: rec.actionType,
      title: rec.title,
      description: rec.description,
      department: rec.recommendedDepartment,
      dueDate: dueDateStr,
    });
    setShowCreateCapaModal(true);
  };

  const handleSaveFishboneOnly = async () => {
    const hasAnyFactor = fishboneHypotheses.some((h) => h.factorTitle.trim().length > 0);
    if (!hasAnyFactor) {
      showToast('error', 'Isi minimal satu kemungkinan penyebab pada Fishbone 5M sebelum menyimpan.');
      return;
    }

    setSavingKey('fishbone-only');
    try {
      const { rootCause: syncedRootCause } = buildSyncedRootCausePayload({
        problemStatement: problemStatement.trim() || deviation.description,
        primaryFactor,
        hypotheses: fishboneHypotheses,
        whyChains,
        summary: rcaSummary,
      });

      const nextStatus: DeviationStatus =
        deviation.status === 'DRAFT' ? 'REVIEW' : deviation.status;

      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          status: nextStatus,
          rootCause: syncedRootCause,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department || 'quality',
          actionTitle: 'Tahap 1 & 2 — Pemetaan Fishbone 5M Disimpan',
          detail: `Pemetaan Fishbone 5M (${fishboneHypotheses.length} faktor, ${fishboneHypotheses.filter((h) => h.status === 'SELECTED').length} terpilih) tersimpan sebelum Why 5.`,
          stage: 'ROOT_CAUSE_CAPA',
        }
      );
      onUpdated(updated);
      showToast('success', 'Pemetaan Fishbone 5M berhasil disimpan. Anda dapat melanjutkan analisa Why 5 kapan saja.', 5);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan pemetaan Fishbone.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveRootCause = async () => {
    const hasAnyFactor = fishboneHypotheses.some((h) => h.factorTitle.trim().length > 0);
    if (!rcaSummary.trim() && !hasAnyFactor) {
      showToast(
        'error',
        'Isi minimal satu kemungkinan penyebab pada Fishbone 5M atau Kesimpulan Akar Masalah.'
      );
      return;
    }

    setSavingKey('root-cause');
    try {
      const { rootCause: syncedRootCause } = buildSyncedRootCausePayload({
        problemStatement: problemStatement.trim() || deviation.description,
        primaryFactor,
        hypotheses: fishboneHypotheses,
        whyChains,
        summary: rcaSummary,
      });

      const nextStatus: DeviationStatus =
        rcaSummary.trim() && (deviation.status === 'DRAFT' || deviation.status === 'REVIEW')
          ? 'CAPA'
          : deviation.status;
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          status: nextStatus,
          rootCause: syncedRootCause,
          workflowPatch: {
            effectiveness: {
              ...wf.effectiveness,
              criteria: effCriteria.trim(),
            },
          },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department || 'quality',
          actionTitle: 'Tahap 5 — Analisa RCA Bertingkat Disimpan',
          detail:
            rcaSummary.trim() ||
            `Tahap Fishbone & Investigasi (${fishboneHypotheses.length} faktor, ${fishboneHypotheses.filter((h) => h.status === 'SELECTED').length} terpilih)`,
          stage: 'ROOT_CAUSE_CAPA',
        }
      );
      onUpdated(updated);
      showToast('success', 'Analisa RCA Bertingkat tersimpan ke Cloudflare D1.', 5);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan analisa Root Cause.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 7: Save Effectiveness & Close Deviation + CPKB PDF Export
  const handleSaveEffectiveness = async (closeNow = false) => {
    if (closeNow && !effCriteria.trim()) {
      showToast('error', 'Lengkapi Kriteria Efektivitas terlebih dahulu sebelum menutup deviasi.');
      return;
    }
    if (closeNow && pendingCapasCount > 0) {
      showToast(
        'error',
        `Masih ada ${pendingCapasCount} tindakan CAPA yang belum terverifikasi QA. Selesaikan di Kontrol CAPA terlebih dahulu.`
      );
      return;
    }

    setSavingKey(closeNow ? 'close-deviation' : 'effectiveness');
    try {
      const now = new Date().toISOString();
      const updated = await deviationService.updateWorkflowStep(
        deviation,
        {
          status: closeNow ? 'CLOSED' : deviation.status,
          closedAt: closeNow ? now : deviation.closedAt,
          closedBy: closeNow ? `${currentUser.name} (${currentUser.nik})` : deviation.closedBy,
          workflowPatch: {
            effectiveness: {
              criteria: effCriteria.trim(),
              resultSummary: effResult.trim(),
              isEffective: closeNow ? true : effVerdict,
              verifiedByName: currentUser.name,
              verifiedByNik: currentUser.nik,
              verifiedAt: now,
            },
          },
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department || 'quality',
          actionTitle: closeNow
            ? 'Tahap 7 — Laporan Deviasi Ditutup Resmi (CLOSED)'
            : 'Tahap 7 — Verifikasi Efektivitas Disimpan',
          detail: effResult.trim() || effCriteria.trim() || 'Evaluasi efektivitas diperbarui.',
          stage: 'EFFECTIVENESS_CLOSURE',
        }
      );
      onUpdated(updated);
      showToast(
        'success',
        closeNow
          ? 'Laporan deviasi resmi ditutup (CLOSED).'
          : 'Evaluasi efektivitas tersimpan ke Cloudflare D1.',
        7
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan evaluasi / penutupan deviasi.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleExportPdf = async (archiveToDrive = false) => {
    setPdfBusyKey(archiveToDrive ? 'pdf-archive' : 'pdf-download');
    try {
      const payload = await generateDeviationReportPdf(deviation, linkedCapas);
      downloadPdfBlob(payload.blob, payload.fileName);

      if (archiveToDrive) {
        const res = await autoArchiveDeviationReportPdf(deviation, linkedCapas);
        if (res.ok) {
          showToast('success', 'Laporan PDF CPKB berhasil diunduh dan diarsipkan ke Google Drive.', 7);
        } else if (res.queued) {
          showToast(
            'success',
            'PDF berhasil diunduh. Koneksi Google Drive sedang terputus sehingga pengarsipan otomatis dimasukkan ke antrean.',
            7
          );
        } else {
          showToast('error', res.errorMessage || 'PDF terunduh, tetapi gagal mengarsipkan ke Google Drive.');
        }
      } else {
        showToast('success', `PDF ${payload.fileName} berhasil diunduh.`);
      }
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal membuat atau mengarsipkan PDF Laporan Deviasi.');
    } finally {
      setPdfBusyKey(null);
    }
  };

  return (
    <div className="space-y-4 pb-10">
      {/* Top Breadcrumb Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Daftar</span>
          </button>
          <span className="text-slate-300">/</span>
          <span className="text-xs font-mono font-bold text-slate-900 truncate">
            {deviation.deviationNumber}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (canSupervisorEdit && !isClosed) setShowEditModal(true);
            }}
            disabled={!canSupervisorEdit || isClosed}
            title={
              !canSupervisorEdit
                ? 'Edit laporan hanya aktif untuk akun Supervisor ke atas'
                : isClosed
                ? 'Laporan berstatus Closed tidak dapat diedit'
                : 'Edit data laporan deviasi'
            }
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-white"
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" />
            <span>Edit Laporan</span>
          </button>

          <button
            type="button"
            onClick={() => setShowInvestigationForm(true)}
            className="px-3 py-1.5 rounded-lg border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
          >
            <Printer className="w-3.5 h-3.5 shrink-0" />
            <span>Form Investigasi</span>
          </button>

          <button
            type="button"
            onClick={openCentralCapaMenu}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>Kontrol CAPA</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => handleExportPdf(false)}
            disabled={pdfBusy}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {pdfBusyKey === 'pdf-download' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Download className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{pdfBusyKey === 'pdf-download' ? 'Menyiapkan PDF...' : 'Ekspor PDF CPKB'}</span>
          </button>

          {canAdminOrManagerDelete && (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              title="Hapus Permanen Laporan Deviasi (Khusus Admin / Manager)"
              className="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>Hapus</span>
            </button>
          )}
        </div>
      </div>

      {/* Case Summary Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-mono font-bold text-slate-900">{deviation.deviationNumber}</span>
              <span className="text-slate-300">·</span>
              <span
                className={`font-bold ${
                  deviation.severity === 'CRITICAL'
                    ? 'text-red-700'
                    : deviation.severity === 'MAJOR'
                    ? 'text-amber-700'
                    : 'text-slate-600'
                }`}
              >
                {deviation.severity}
              </span>
              <span className="text-slate-300">·</span>
              <span
                className={`font-semibold ${
                  isClosed ? 'text-emerald-700' : overdueDays > 0 ? 'text-red-700' : 'text-slate-800'
                }`}
              >
                {DEVIATION_STATUS_LABELS[deviation.status]}
              </span>
              {wf.batchQuarantine.executed && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="font-semibold text-rose-700">Batch Karantina / Hold</span>
                </>
              )}
            </div>

            <h2 className="text-base font-bold text-slate-900">{deviation.title}</h2>

            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums">
              <span>{DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category}</span>
              <span>·</span>
              <span>Kejadian: {formatDateDDMMMYYYY(wf.incidentDate || deviation.createdAt)}</span>
              {deviation.batchNumber && (
                <>
                  <span>·</span>
                  <span>Batch: {deviation.batchNumber}</span>
                </>
              )}
              {(deviation.materialCode || deviation.materialName) && (
                <>
                  <span>·</span>
                  <span>
                    {[deviation.materialCode, deviation.materialName].filter(Boolean).join(' - ')}
                  </span>
                </>
              )}
              <span>·</span>
              <span>
                Pelapor: {deviation.initiatorName} ({getDeviationDepartmentLabel(deviation.department)})
              </span>
              <span>·</span>
              <span className={overdueDays > 0 ? 'text-red-700 font-semibold' : ''}>
                {isClosed
                  ? `Ditutup (${ageDays} HK)`
                  : overdueDays > 0
                  ? `Lewat SLA +${overdueDays} HK`
                  : `Umur ${ageDays}/${slaDays} HK SLA`}
              </span>
            </div>
          </div>

          {userIsAdminOrQa && (
            <div className="shrink-0">
              <select
                value={deviation.status}
                disabled={saving}
                onChange={(e) => handleChangeMainStatus(e.target.value as DeviationStatus)}
                title="Status Kasus Utama"
                className="px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-800 cursor-pointer"
              >
                {(Object.keys(DEVIATION_STATUS_LABELS) as DeviationStatus[]).map((st) => (
                  <option key={st} value={st}>
                    Status: {DEVIATION_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* 5-Column Summary Metric Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-slate-200 text-xs">
          <div>
            <div className="text-[11px] text-slate-500">Verifikasi QA &amp; Batch</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {wf.qaTriage.validated ? 'Terverifikasi QA' : 'Menunggu QA'}
              {wf.batchQuarantine.executed ? ' · Hold Aktif' : ''}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Product Recovery</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {PRODUCT_RECOVERY_STATUS_LABELS[wf.productRecovery?.status || 'PENDING']}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Kajian Lintas Departemen</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {approvedReviewsCount}/{deptReviews.length} Disetujui QA
              {submittedReviewsCount > 0 ? ` · ${submittedReviewsCount} Review` : ''}
              {returnedReviewsCount > 0 ? ` · ${returnedReviewsCount} Revisi` : ''}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">CAPA Terkait (CA &amp; PA)</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {verifiedCapasCount}/{linkedCapas.length} Terverifikasi ({correctiveCapas.length} CA · {preventiveCapas.length} PA)
            </div>
          </div>
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => setShowTimeline((v) => !v)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" />
              <span>
                {showTimeline ? 'Sembunyikan Riwayat' : `Riwayat (${(wf.timeline || []).length})`}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Floating Progress / Status Toast */}
      {(saving || pdfBusy || feedback) && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-xl border shadow-lg text-xs font-medium flex items-center gap-2.5 ${
            saving || pdfBusy
              ? 'bg-slate-900 border-slate-800 text-white'
              : feedback?.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {saving || pdfBusy ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          ) : feedback?.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>
            {saving
              ? 'Menyimpan perubahan ke Cloudflare D1...'
              : pdfBusy
              ? 'Memproses laporan PDF CPKB...'
              : feedback?.text}
          </span>
        </div>
      )}

      {/* Collapsible Timeline */}
      {showTimeline && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-bold text-slate-900">Jejak Audit Aktivitas Deviasi</div>
          {(wf.timeline || []).length === 0 ? (
            <div className="text-xs text-slate-500">Belum ada catatan aktivitas.</div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {(wf.timeline || []).map((evt) => (
                <div
                  key={evt.id}
                  className="py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{evt.actionTitle}</span>
                    <span className="text-slate-500"> — {evt.detail}</span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {evt.actorName} · {formatDateDDMMMYYYY(evt.timestamp)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6-STEP ACCORDION LIST */}
      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-200 overflow-hidden">
        {SIX_STEP_DEVIATION_DEFINITIONS.map((def) => {
          const isOpen = expandedStep === def.step;
          const summary = getStepSummary(def.step);
          const toneCls =
            summary.tone === 'emerald'
              ? 'text-emerald-700'
              : summary.tone === 'amber'
              ? 'text-amber-700'
              : summary.tone === 'red'
              ? 'text-red-700'
              : 'text-slate-500';

          return (
            <div key={def.step} className="bg-white">
              <button
                type="button"
                onClick={() => setExpandedStep(isOpen ? 0 : def.step)}
                className={`w-full px-5 py-3.5 text-left flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                  isOpen ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <span className="w-7 h-7 rounded-lg bg-slate-900 text-white text-xs font-mono font-bold flex items-center justify-center shrink-0 tabular-nums">
                    {String(def.step).padStart(2, '0')}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900">{def.title}</div>
                    <p className="text-xs text-slate-500 truncate">{def.subtitle}</p>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className={`text-xs font-semibold whitespace-nowrap ${toneCls}`}>
                    {summary.text}
                  </span>
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-slate-500" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="px-5 py-5 border-t border-slate-200 bg-white space-y-5 text-xs">
                  {/* STEP 1: LAPORAN & BUKTI AWAL */}
                  {def.step === 1 && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                          <div className="font-bold text-slate-900">Identitas Laporan</div>
                          <div className="grid grid-cols-2 gap-y-1.5">
                            <span className="text-slate-500">Nomor Deviasi</span>
                            <span className="font-mono font-semibold text-slate-900">
                              {deviation.deviationNumber}
                            </span>
                            <span className="text-slate-500">Tanggal Kejadian</span>
                            <span className="font-mono text-slate-800">
                              {formatDateDDMMMYYYY(wf.incidentDate || deviation.createdAt)}
                            </span>
                            <span className="text-slate-500">Kategori</span>
                            <span className="text-slate-800">
                              {DEVIATION_CATEGORY_LABELS[deviation.category] || deviation.category}
                            </span>
                            <span className="text-slate-500">Tingkat Risiko</span>
                            <span className="font-semibold text-slate-900">{deviation.severity}</span>
                            <span className="text-slate-500">Pelapor</span>
                            <span className="text-slate-800">
                              {deviation.initiatorName} ({deviation.initiatorNik})
                            </span>
                          </div>
                        </div>

                        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                          <div className="font-bold text-slate-900">Objek / Batch Terdampak</div>
                          <div className="grid grid-cols-2 gap-y-1.5">
                            <span className="text-slate-500">Nomor Batch / Lot</span>
                            <span className="font-mono font-semibold text-slate-900">
                              {deviation.batchNumber || '-'}
                            </span>
                            <span className="text-slate-500">Kode Material / Produk</span>
                            <span className="font-mono text-slate-800">
                              {deviation.materialCode || '-'}
                            </span>
                            <span className="text-slate-500">Nama Material / Produk</span>
                            <span className="text-slate-800">{deviation.materialName || '-'}</span>
                            <span className="text-slate-500">Dept Terlibat</span>
                            <span className="text-slate-800">
                              {triageDepts.map((d) => getDeviationDepartmentLabel(d)).join(', ')}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-1.5">
                        <div className="font-bold text-slate-900">Kronologi Penyimpangan</div>
                        <p className="text-slate-700 leading-relaxed whitespace-pre-line">
                          {deviation.description}
                        </p>
                      </div>

                      {/* Editable Immediate Action */}
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
                        <label className="font-bold text-slate-900 block">
                          Tindakan Pengamanan Segera (Immediate / Containment Action)
                        </label>
                        <textarea
                          rows={2}
                          disabled={isClosed || (!userIsAdminOrQa && !userIsInitiator)}
                          value={immediateActionDraft}
                          onChange={(e) => setImmediateActionDraft(e.target.value)}
                          placeholder="Tindakan langsung di lapangan saat penyimpangan terdeteksi..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                        />
                        {!isClosed && (userIsAdminOrQa || userIsInitiator) && (
                          <div className="flex items-center justify-end gap-3">
                            {lastSavedNotice?.step === 1 && savingKey !== 'step1-immediate' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={handleSaveImmediateAction}
                              className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              {savingKey === 'step1-immediate' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'step1-immediate'
                                  ? 'Menyimpan...'
                                  : 'Simpan Tindakan Segera'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Google Drive Evidence Section */}
                      <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900">
                              Lampiran Bukti Google Drive ({wf.evidenceFiles.length})
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Disimpan terstruktur di folder Regulasi CPKB / Laporan Deviasi Mutu CPKB / {deviation.deviationNumber}
                            </div>
                          </div>

                          {!isClosed && (
                            <div className="flex items-center gap-2">
                              <select
                                value={step1UploadRole}
                                disabled={uploadingStep1}
                                onChange={(e) =>
                                  setStep1UploadRole(e.target.value as DeviationEvidenceRole)
                                }
                                className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                              >
                                {(Object.keys(DEVIATION_EVIDENCE_ROLE_LABELS) as DeviationEvidenceRole[]).map(
                                  (roleKey) => (
                                    <option key={roleKey} value={roleKey}>
                                      {DEVIATION_EVIDENCE_ROLE_LABELS[roleKey]}
                                    </option>
                                  )
                                )}
                              </select>
                              <label
                                className={`px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                                  uploadingStep1 ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                                }`}
                              >
                                {uploadingStep1 ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                ) : (
                                  <Upload className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>
                                  {uploadingStep1 ? 'Mengunggah...' : 'Unggah ke Drive'}
                                </span>
                                <input
                                  type="file"
                                  disabled={uploadingStep1}
                                  accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"
                                  onChange={handleUploadStep1Evidence}
                                  className="hidden"
                                />
                              </label>
                            </div>
                          )}
                        </div>

                        {wf.evidenceFiles.length === 0 ? (
                          <div className="p-3 rounded-lg border border-dashed border-slate-200 text-slate-500 text-center">
                            Belum ada lampiran bukti di Google Drive.
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                            {wf.evidenceFiles.map((file) => (
                              <div
                                key={file.id}
                                className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-slate-900 truncate">
                                    {file.fileName}
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                    {DEVIATION_EVIDENCE_ROLE_LABELS[file.role] || file.role} ·{' '}
                                    {file.uploadedBy} · {formatDateDDMMMYYYY(file.uploadedAt)}
                                  </div>
                                </div>
                                <a
                                  href={file.webViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                                >
                                  <span>Lihat</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* STEP 2: VERIFIKASI QA & PENGAMANAN BATCH */}
                  {def.step === 2 && (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="font-bold text-slate-900">
                            Klasifikasi & Penugasan Kajian Departemen (QA)
                          </div>
                          {wf.qaTriage.validated && (
                            <span className="text-[11px] text-emerald-700 font-medium font-mono">
                              Diverifikasi {wf.qaTriage.validatedByName} ·{' '}
                              {wf.qaTriage.validatedAt
                                ? formatDateDDMMMYYYY(wf.qaTriage.validatedAt)
                                : '-'}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              Kategori Final Deviasi
                            </label>
                            <select
                              disabled={!userIsAdminOrQa || isClosed}
                              value={verifiedCategory}
                              onChange={(e) =>
                                setVerifiedCategory(e.target.value as DeviationCategory)
                              }
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                            >
                              {(Object.keys(DEVIATION_CATEGORY_LABELS) as DeviationCategory[]).map(
                                (catKey) => (
                                  <option key={catKey} value={catKey}>
                                    {DEVIATION_CATEGORY_LABELS[catKey]}
                                  </option>
                                )
                              )}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              Tingkat Keparahan / Risiko CPKB
                            </label>
                            <select
                              disabled={!userIsAdminOrQa || isClosed}
                              value={riskLevel}
                              onChange={(e) => setRiskLevel(e.target.value as DeviationSeverity)}
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                            >
                              <option value="MINOR">Minor (SLA 5 HK)</option>
                              <option value="MAJOR">Mayor (SLA 3 HK)</option>
                              <option value="CRITICAL">Kritis (SLA 1 HK)</option>
                            </select>
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="font-medium text-slate-700 block">
                            Departemen yang Wajib Mengkaji Penyimpangan
                          </label>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            {Object.entries(DEVIATION_DEPARTMENT_LABELS).map(([deptKey, label]) => {
                              const checked = triageDepts.includes(deptKey);
                              return (
                                <label
                                  key={deptKey}
                                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium ${
                                    checked
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-700 border-slate-200'
                                  } ${!userIsAdminOrQa || isClosed ? 'opacity-70' : 'cursor-pointer'}`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={!userIsAdminOrQa || isClosed}
                                    onChange={() => handleToggleTriageDept(deptKey)}
                                    className="sr-only"
                                  />
                                  <span className="truncate">{label}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">
                            Catatan Triase / Arahan QA
                          </label>
                          <textarea
                            rows={2}
                            disabled={!userIsAdminOrQa || isClosed}
                            value={triageNotes}
                            onChange={(e) => setTriageNotes(e.target.value)}
                            placeholder="Arahan investigasi awal atau catatan batas disposisi batch..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          />
                        </div>

                        {userIsAdminOrQa && !isClosed && (
                          <div className="flex items-center justify-end gap-3 pt-1">
                            {lastSavedNotice?.step === 2 && savingKey !== 'qa-triage' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={handleSaveQaTriage}
                              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              {savingKey === 'qa-triage' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'qa-triage'
                                  ? 'Menyimpan Verifikasi...'
                                  : wf.qaTriage.validated
                                  ? 'Perbarui Verifikasi QA'
                                  : 'Verifikasi QA & Buka Kajian Dept'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* STEP 3: PRODUCT RECOVERY */}
                  {def.step === 3 && (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="font-bold text-slate-900 text-xs">
                              Product Recovery
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Catat protokol rework/reprocess/penyesuaian produk beserta hasil uji ulang QC agar produk yang menyimpang memenuhi spesifikasi dan dapat dirilis.
                            </p>
                          </div>
                          {wf.productRecovery?.updatedAt && (
                            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
                              Diperbarui {wf.productRecovery.updatedByName || '-'} ·{' '}
                              {formatDateDDMMMYYYY(wf.productRecovery.updatedAt)}
                            </span>
                          )}
                        </div>

                        {/* Status Product Recovery */}
                        <div className="space-y-1.5">
                          <label className="font-medium text-slate-700 block">
                            Status Product Recovery &amp; Kelayakan Rilis
                          </label>
                          <div className="flex flex-wrap gap-2">
                            {(
                              [
                                'PENDING',
                                'IN_PROGRESS',
                                'RELEASED',
                                'NOT_REQUIRED',
                                'REJECTED',
                              ] as DeviationProductRecoveryStatus[]
                            ).map((st) => {
                              const active = recoveryStatus === st;
                              const activeTone =
                                st === 'RELEASED' || st === 'NOT_REQUIRED'
                                  ? 'bg-emerald-700 text-white border-emerald-700'
                                  : st === 'REJECTED'
                                  ? 'bg-red-700 text-white border-red-700'
                                  : st === 'IN_PROGRESS'
                                  ? 'bg-amber-600 text-white border-amber-600'
                                  : 'bg-slate-900 text-white border-slate-900';
                              return (
                                <button
                                  key={st}
                                  type="button"
                                  disabled={!canEditProductRecovery}
                                  onClick={() => setRecoveryStatus(st)}
                                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                                    active
                                      ? activeTone
                                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                                  } ${!canEditProductRecovery ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'}`}
                                >
                                  {PRODUCT_RECOVERY_STATUS_LABELS[st]}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Quick Method Presets + Reference Details */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div className="md:col-span-2 space-y-1.5">
                            <label className="font-medium text-slate-700 block">
                              Metode / Jenis Tindakan Product Recovery
                            </label>
                            <div className="flex flex-wrap gap-1.5 pb-1">
                              {[
                                'Penyesuaian Formula / Re-adjustment (pH / Viskositas)',
                                'Homogenisasi / Re-mixing Ulang',
                                'Filtrasi / Penyaringan Ulang',
                                'Sortir & Pemisahan Bulk / Kemas',
                                'Re-test Parameter Mutu QC (Tanpa Rework)',
                              ].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  disabled={!canEditProductRecovery}
                                  onClick={() => setRecoveryMethod(preset)}
                                  className={`px-2.5 py-1 rounded-md border text-[11px] font-medium ${
                                    recoveryMethod === preset
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                  } ${!canEditProductRecovery ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                            <input
                              type="text"
                              disabled={!canEditProductRecovery}
                              value={recoveryMethod}
                              onChange={(e) => setRecoveryMethod(e.target.value)}
                              placeholder="Tuliskan metode recovery bulk (mis. Re-adjustment pH, filtrasi 100 mesh, re-mixing 30 menit)..."
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label className="font-medium text-slate-700 block">
                              Batch / Tanki / Qty Bulk Terdampak
                            </label>
                            <input
                              type="text"
                              disabled={!canEditProductRecovery}
                              value={recoveryBulkLotRef}
                              onChange={(e) => setRecoveryBulkLotRef(e.target.value)}
                              placeholder="Mis. Batch B-012 / Tanki M2 (250 kg)"
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg font-mono text-slate-800"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              PIC Pelaksana Recovery
                            </label>
                            <input
                              type="text"
                              disabled={!canEditProductRecovery}
                              value={recoveryPicName}
                              onChange={(e) => setRecoveryPicName(e.target.value)}
                              placeholder="Nama PIC Produksi / RnD / QC..."
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              Tanggal / Target Penyelesaian Recovery
                            </label>
                            <input
                              type="date"
                              disabled={!canEditProductRecovery}
                              value={recoveryTargetDate}
                              onChange={(e) => setRecoveryTargetDate(e.target.value)}
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">
                            Uraian Tindakan Product Recovery (Protokol &amp; Langkah Teknis)
                          </label>
                          <textarea
                            rows={3}
                            disabled={!canEditProductRecovery}
                            value={recoveryActionPlan}
                            onChange={(e) => setRecoveryActionPlan(e.target.value)}
                            placeholder="Jelaskan langkah product recovery (mis. penambahan bahan adjust terukur sesuai perhitungan RnD, re-homogenisasi kecepatan tinggi 20 menit, atau penyaringan ulang) agar memenuhi standar..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                          />
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              Hasil Uji Ulang QC / Verifikasi Parameter Pasca-Recovery
                            </label>
                            <textarea
                              rows={2}
                              disabled={!canEditProductRecovery}
                              value={recoveryRetestResult}
                              onChange={(e) => setRecoveryRetestResult(e.target.value)}
                              placeholder="Mis. pH 5.6 (spec 5.5–6.0), Viskositas 12.400 cPs (MS), Organoleptis homogen..."
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                            />
                          </div>

                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              Catatan Keputusan Rilis Bulk (QA / QC)
                            </label>
                            <textarea
                              rows={2}
                              disabled={!canEditProductRecovery}
                              value={recoveryReleaseNote}
                              onChange={(e) => setRecoveryReleaseNote(e.target.value)}
                              placeholder="Mis. Bulk dinyatakan memenuhi spesifikasi pasca-recovery dan disetujui rilis ke tahap filling..."
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800"
                            />
                          </div>
                        </div>

                        {/* Lampiran Dokumen / Hasil Uji Ulang Product Recovery */}
                        <div className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="font-bold text-slate-900">
                                Lampiran Hasil Uji Ulang / Berita Acara Recovery ({(wf.productRecovery?.evidenceFiles || []).length})
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Opsional: unggah hasil analisa QC pasca-recovery atau catatan rework bulk ke Google Drive.
                              </div>
                            </div>
                            {canEditProductRecovery && (
                              <label
                                className={`px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                                  uploadingRecovery ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
                                }`}
                              >
                                {uploadingRecovery ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                ) : (
                                  <Upload className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>{uploadingRecovery ? 'Mengunggah...' : 'Unggah Bukti Drive'}</span>
                                <input
                                  type="file"
                                  disabled={uploadingRecovery}
                                  accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"
                                  onChange={handleUploadRecoveryEvidence}
                                  className="hidden"
                                />
                              </label>
                            )}
                          </div>

                          {(wf.productRecovery?.evidenceFiles || []).length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {(wf.productRecovery?.evidenceFiles || []).map((f) => (
                                <a
                                  key={f.id}
                                  href={f.webViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-700 inline-flex items-center gap-1 text-[11px]"
                                >
                                  <FileText className="w-3 h-3 shrink-0" />
                                  <span className="truncate max-w-[220px]">{f.fileName}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <div className="flex items-center gap-3">
                            {canEditProductRecovery && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={handleSaveProductRecovery}
                                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                              >
                                {savingKey === 'product-recovery' && (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                )}
                                <span>
                                  {savingKey === 'product-recovery'
                                    ? 'Menyimpan...'
                                    : 'Simpan Product Recovery'}
                                </span>
                              </button>
                            )}
                            {lastSavedNotice?.step === 3 && savingKey !== 'product-recovery' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedStep(4)}
                            className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                          >
                            <span>Lanjut ke Tahap 4 (Kajian Dampak Lintas Dept)</span>
                            <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* STEP 4: KAJIAN DAMPAK LINTAS DEPARTEMEN */}
                  {def.step === 4 && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                        <span>
                          Setiap departemen terkait mengisi penilaian dampak operasional/mutu dan mengirimnya untuk disetujui QA.
                        </span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {approvedReviewsCount}/{deptReviews.length} Disetujui QA
                        </span>
                      </div>

                      {deptReviews.length === 0 ? (
                        <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-slate-500">
                          Belum ada departemen peninjau dipilih. Tetapkan di Tahap 2 (Verifikasi QA).
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {deptReviews.map((rev) => {
                            const draft = getDraftForDept(rev);
                            const canEditDept =
                              !isClosed &&
                              (userIsAdminOrQa || userDept === rev.department) &&
                              (rev.status === 'PENDING' || rev.status === 'RETURNED');
                            const canQaReview =
                              !isClosed && userIsAdminOrQa && rev.status === 'SUBMITTED';
                            const statusCls =
                              rev.status === 'APPROVED'
                                ? 'text-emerald-700'
                                : rev.status === 'RETURNED'
                                ? 'text-red-700'
                                : rev.status === 'SUBMITTED'
                                ? 'text-amber-700'
                                : 'text-slate-500';

                            return (
                              <div
                                key={rev.department}
                                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <div className="font-bold text-slate-900 text-xs">
                                      Departemen {rev.departmentLabel}
                                    </div>
                                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                      {rev.reviewedBy
                                        ? `Dikaji oleh ${rev.reviewedBy} · ${
                                            rev.reviewDate
                                              ? formatDateDDMMMYYYY(rev.reviewDate)
                                              : '-'
                                          }`
                                        : 'Belum ada masukan kajian'}
                                    </div>
                                  </div>
                                  <span className={`font-semibold text-xs ${statusCls}`}>
                                    {DEVIATION_DEPT_REVIEW_STATUS_LABELS[rev.status]}
                                  </span>
                                </div>

                                {rev.qaReviewNote && (
                                  <div
                                    className={`p-2.5 rounded-lg border text-[11px] ${
                                      rev.status === 'RETURNED'
                                        ? 'bg-red-50 border-red-200 text-red-800'
                                        : 'bg-white border-slate-200 text-slate-700'
                                    }`}
                                  >
                                    <strong>Catatan QA:</strong> {rev.qaReviewNote}
                                  </div>
                                )}

                                {canEditDept ? (
                                  <div className="space-y-2.5 pt-1">
                                    <div className="flex flex-wrap items-center gap-3">
                                      <span className="font-medium text-slate-700">Dampak Mutu / Proses:</span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleDeptDraftChange(rev.department, { hasImpact: true })
                                        }
                                        className={`px-3 py-1 rounded-lg border font-semibold cursor-pointer ${
                                          draft.hasImpact
                                            ? 'bg-amber-700 text-white border-amber-700'
                                            : 'bg-white text-slate-700 border-slate-200'
                                        }`}
                                      >
                                        Ada Dampak
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleDeptDraftChange(rev.department, { hasImpact: false })
                                        }
                                        className={`px-3 py-1 rounded-lg border font-semibold cursor-pointer ${
                                          !draft.hasImpact
                                            ? 'bg-slate-900 text-white border-slate-900'
                                            : 'bg-white text-slate-700 border-slate-200'
                                        }`}
                                      >
                                        Tidak Ada Dampak
                                      </button>
                                    </div>

                                    <textarea
                                      rows={4}
                                      value={draft.impactDescription}
                                      onChange={(e) =>
                                        handleDeptDraftChange(rev.department, {
                                          impactDescription: e.target.value,
                                        })
                                      }
                                      placeholder={`Uraian kajian dampak, analisis risiko, dan kesimpulan teknis dari ${rev.departmentLabel}...`}
                                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-slate-900"
                                    />

                                    {(rev.evidenceFiles || []).length > 0 && (
                                      <div className="flex flex-wrap gap-2 pt-0.5">
                                        {rev.evidenceFiles.map((f) => (
                                          <a
                                            key={f.id}
                                            href={f.webViewLink}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1 text-[11px]"
                                          >
                                            <FileText className="w-3 h-3 shrink-0" />
                                            <span className="truncate max-w-[200px]">{f.fileName}</span>
                                            <ExternalLink className="w-3 h-3 shrink-0" />
                                          </a>
                                        ))}
                                      </div>
                                    )}

                                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                      <label
                                        className={`px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5 ${
                                          uploadingDept === rev.department
                                            ? 'opacity-60 cursor-not-allowed'
                                            : 'cursor-pointer'
                                        }`}
                                      >
                                        {uploadingDept === rev.department ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                        ) : (
                                          <Upload className="w-3.5 h-3.5 shrink-0" />
                                        )}
                                        <span>
                                          {uploadingDept === rev.department
                                            ? 'Mengunggah...'
                                            : 'Lampirkan Bukti Drive'}
                                        </span>
                                        <input
                                          type="file"
                                          disabled={uploadingDept === rev.department}
                                          onChange={(e) => handleUploadDeptEvidence(rev.department, e)}
                                          className="hidden"
                                        />
                                      </label>

                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => handleSubmitDeptReview(rev)}
                                        className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                                      >
                                        {savingKey === `dept-submit-${rev.department}` && (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                        )}
                                        <span>
                                          {savingKey === `dept-submit-${rev.department}`
                                            ? 'Mengirim...'
                                            : 'Kirim Kajian ke QA'}
                                        </span>
                                      </button>
                                    </div>
                                  </div>
                                ) : rev.impactDescription ? (
                                  /* Kajian Terkirim ke QA / Disetujui: Bentuk & Susunan Asli Pengkaji Tetap Terjaga */
                                  <div className="space-y-3 pt-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-[11px] font-semibold text-slate-500">
                                        Penilaian Dampak:
                                      </span>
                                      <span
                                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                          rev.hasImpact
                                            ? 'bg-amber-50 border-amber-300 text-amber-800'
                                            : 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                        }`}
                                      >
                                        {rev.hasImpact ? (
                                          <>
                                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                            <span>Ada Dampak Operasional / Mutu</span>
                                          </>
                                        ) : (
                                          <>
                                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                            <span>Tidak Ada Dampak Signifikan</span>
                                          </>
                                        )}
                                      </span>
                                    </div>

                                    <div className="space-y-1">
                                      <div className="flex items-center justify-between text-[11px] text-slate-500 font-medium">
                                        <span>Uraian Hasil Kajian &amp; Analisis Risiko:</span>
                                        <span className="text-slate-400">Susunan asli pengkaji ({rev.departmentLabel})</span>
                                      </div>
                                      <div className="p-3.5 bg-white rounded-xl border border-slate-200 text-xs text-slate-800 leading-relaxed whitespace-pre-wrap break-words font-sans shadow-2xs">
                                        {rev.impactDescription}
                                      </div>
                                    </div>

                                    {(rev.evidenceFiles || []).length > 0 && (
                                      <div className="space-y-1 pt-0.5">
                                        <div className="text-[11px] font-semibold text-slate-600">
                                          Lampiran Bukti Pengkaji:
                                        </div>
                                        <div className="flex flex-wrap gap-2">
                                          {rev.evidenceFiles.map((f) => (
                                            <a
                                              key={f.id}
                                              href={f.webViewLink}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 inline-flex items-center gap-1.5 text-[11px] font-medium transition-colors"
                                            >
                                              <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                              <span className="truncate max-w-[220px]">{f.fileName}</span>
                                              <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
                                            </a>
                                          ))}
                                        </div>
                                      </div>
                                    )}

                                    {rev.status === 'APPROVED' && (
                                      <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/70 text-xs text-emerald-900 flex items-start gap-2.5">
                                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                                        <div className="space-y-0.5 min-w-0 flex-1">
                                          <div className="font-bold">
                                            Disetujui QA {rev.qaReviewedBy ? `· ${rev.qaReviewedBy}` : ''}
                                            {rev.qaReviewedAt ? ` (${formatDateDDMMMYYYY(rev.qaReviewedAt)})` : ''}
                                          </div>
                                          {rev.qaReviewNote && rev.qaReviewNote !== 'Kajian disetujui QA' && (
                                            <p className="text-emerald-800 text-[11px] whitespace-pre-wrap">
                                              {rev.qaReviewNote}
                                            </p>
                                          )}
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="p-3 bg-white rounded-xl border border-slate-200 text-xs text-slate-400 italic">
                                    Departemen {rev.departmentLabel} belum mengirimkan hasil kajian dampak.
                                  </div>
                                )}

                                {canQaReview && (
                                  <div className="pt-3 border-t border-slate-200 space-y-2.5 bg-amber-50/40 p-3.5 rounded-xl border border-amber-200">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="font-bold text-amber-950 text-xs flex items-center gap-1.5">
                                        <Users className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                                        <span>Tinjauan &amp; Keputusan QA (Kajian Pengkaji Tetap Utuh)</span>
                                      </div>
                                      <span className="text-[11px] text-amber-800 font-medium">
                                        Kajian pengkaji tidak diubah saat QA memvalidasi
                                      </span>
                                    </div>
                                    <input
                                      type="text"
                                      value={qaReviewNotes[rev.department] || ''}
                                      onChange={(e) =>
                                        setQaReviewNotes((prev) => ({
                                          ...prev,
                                          [rev.department]: e.target.value,
                                        }))
                                      }
                                      placeholder="Tulis catatan review QA (wajib diisi jika dikembalikan untuk revisi)..."
                                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-slate-900 text-slate-900"
                                    />
                                    <div className="flex items-center justify-end gap-2 pt-1">
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => handleQaReviewDept(rev, 'RETURNED')}
                                        className="px-3.5 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-red-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap text-xs disabled:opacity-60"
                                      >
                                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                        <span>Kembalikan Revisi ke Pengkaji</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => handleQaReviewDept(rev, 'APPROVED')}
                                        className="px-4 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap text-xs disabled:opacity-60"
                                      >
                                        {savingKey === `dept-qa-${rev.department}` ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                        ) : (
                                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                        )}
                                        <span>Setujui Kajian (QA Approved)</span>
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                  <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => setExpandedStep(5)}
                          className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <span>Lanjut ke Tahap 5 (Analisa Root Cause &amp; CAPA)</span>
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* STEP 5: ANALISA ROOT CAUSE & CAPA (CA & PA) */}
                  {def.step === 5 && (
                    <div className="space-y-5">
                      <TieredRcaWorkspace
                        disabled={!userIsAdminOrQa || isClosed}
                        problemStatement={problemStatement}
                        onChangeProblemStatement={setProblemStatement}
                        primaryFactor={primaryFactor}
                        onChangePrimaryFactor={setPrimaryFactor}
                        hypotheses={fishboneHypotheses}
                        onChangeHypotheses={(nextHyps, nextBranches) => {
                          setFishboneHypotheses(nextHyps);
                          setWhyChains(nextBranches);
                        }}
                        whyChains={whyChains}
                        onChangeWhyChains={setWhyChains}
                        summary={rcaSummary}
                        onChangeSummary={setRcaSummary}
                        summaryLabel="Kesimpulan Akhir Akar Penyebab (Root Cause Statement)"
                        summaryPlaceholder="Kesimpulan utama akar penyebab penyimpangan berdasarkan hasil investigasi Fishbone & Why berantai..."
                        summaryRequired={false}
                        onSaveFishbone={handleSaveFishboneOnly}
                        savingFishbone={savingKey === 'fishbone-only'}
                        fishboneAiSlot={
                          <RcaCapaAiAssistantPanel
                            actorNik={currentUser.nik}
                            mode="FISHBONE"
                            disabled={!userIsAdminOrQa || isClosed}
                            buildRequestPayload={(userFocusHint) =>
                              buildDeviationAiPayload(userFocusHint, 'FISHBONE')
                            }
                            onApplyRootCause={handleApplyAiFishbone}
                          />
                        }
                        whyAiSlot={
                          <RcaCapaAiAssistantPanel
                            actorNik={currentUser.nik}
                            mode="WHY_CAPA"
                            capaScope="ALL"
                            selectedCausesCount={
                              fishboneHypotheses.filter(
                                (h) => h.status === 'SELECTED' && h.factorTitle.trim().length > 0
                              ).length
                            }
                            disabled={!userIsAdminOrQa || isClosed}
                            buildRequestPayload={(userFocusHint) =>
                              buildDeviationAiPayload(userFocusHint, 'WHY_CAPA')
                            }
                            onApplyRootCause={handleApplyAiWhyAndCapa}
                            onSelectCapaRecommendation={handleSelectAiCapaRec}
                          />
                        }
                      />

                      {/* CAPA (CA & PA) Summary Strip inside Step 5 */}
                      {(() => {
                        const activeStep5Items =
                          capaActionTab === 'CORRECTIVE' ? correctiveCapas : preventiveCapas;
                        return (
                          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="font-bold text-slate-900 text-xs">
                                  Corrective &amp; Preventive Action (CAPA) dari Analisa Akar Masalah
                                </div>
                                <p className="text-[11px] text-slate-500">
                                  Tetapkan tindakan perbaikan korektif (CA) dan pencegahan sistemik (PA) berdasarkan hasil RCA agar penyimpangan tertangani tuntas dan tidak terulang.
                                </p>
                              </div>
                              <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                                {verifiedCorrectiveCount}/{correctiveCapas.length} CA · {verifiedPreventiveCount}/{preventiveCapas.length} PA Terverifikasi
                              </span>
                            </div>

                            <div
                              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
                              role="tablist"
                              aria-label="Tab CA dan PA Tahap 5"
                            >
                              <button
                                type="button"
                                role="tab"
                                aria-selected={capaActionTab === 'CORRECTIVE'}
                                onClick={() => setCapaActionTab('CORRECTIVE')}
                                className={`px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                                  capaActionTab === 'CORRECTIVE'
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Corrective Action (CA) · {correctiveCapas.length}
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={capaActionTab === 'PREVENTIVE'}
                                onClick={() => setCapaActionTab('PREVENTIVE')}
                                className={`px-3 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                                  capaActionTab === 'PREVENTIVE'
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600 hover:text-slate-900'
                                }`}
                              >
                                Preventive Action (PA) · {preventiveCapas.length}
                              </button>
                            </div>

                            {activeStep5Items.length > 0 ? (
                              <div className="space-y-1.5">
                                {activeStep5Items.map((capa) => (
                                  <div
                                    key={capa.id}
                                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0 flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => openCapaByNumber(capa)}
                                        className="font-mono font-bold text-indigo-700 hover:text-indigo-900 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                      >
                                        <span>{capa.capaNumber}</span>
                                        <ArrowUpRight className="w-3 h-3 shrink-0" />
                                      </button>
                                      <span className="font-semibold text-slate-900">{capa.title}</span>
                                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                                        ({CAPA_DEPARTMENT_LABELS[capa.department] || capa.department} · Target {capa.dueDate})
                                      </span>
                                    </div>
                                    <span
                                      className={`text-[11px] font-semibold whitespace-nowrap ${
                                        capa.status === 'VERIFIED'
                                          ? 'text-emerald-700'
                                          : capa.status === 'COMPLETED'
                                          ? 'text-amber-700'
                                          : 'text-slate-700'
                                      }`}
                                    >
                                      {CAPA_STATUS_LABELS[capa.status]}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-500">
                                {capaActionTab === 'CORRECTIVE'
                                  ? 'Belum ada Corrective Action (CA) terdaftar. Gunakan rekomendasi AI di atas atau klik Buat Corrective Action (CA).'
                                  : 'Belum ada Preventive Action (PA) terdaftar. Gunakan rekomendasi AI di atas atau klik Buat Preventive Action (PA).'}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                        <div className="flex flex-wrap items-center gap-2">
                          {userIsAdminOrQa && !isClosed && (
                            <>
                              <button
                                type="button"
                                onClick={() => openCreateCapaWithType('CORRECTIVE')}
                                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Buat Corrective Action (CA)</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openCreateCapaWithType('PREVENTIVE')}
                                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Buat Preventive Action (PA)</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={openCentralCapaMenu}
                            className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <span>Kontrol CAPA</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {userIsAdminOrQa && !isClosed && (
                          <div className="flex items-center gap-3">
                            {lastSavedNotice?.step === 5 && savingKey !== 'root-cause' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={handleSaveRootCause}
                              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              {savingKey === 'root-cause' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'root-cause'
                                  ? 'Menyimpan Root Cause...'
                                  : 'Simpan Root Cause'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* STEP 6: PELAKSANAAN CAPA (TAB CA & PA TERPISAH) */}
                  {def.step === 6 && (() => {
                    const activeStep6Items =
                      capaActionTab === 'CORRECTIVE' ? correctiveCapas : preventiveCapas;
                    const verifiedInTab = activeStep6Items.filter(
                      (i) => i.status === 'VERIFIED'
                    ).length;
                    return (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-slate-600">
                          Pantau pelaksanaan Corrective Action (CA) dan Preventive Action (PA) dari Tahap 5. Klik nomor untuk membuka langsung di Kontrol CAPA.
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {userIsAdminOrQa && !isClosed && (
                            <>
                              <button
                                type="button"
                                onClick={() => openCreateCapaWithType('CORRECTIVE')}
                                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Tambah CA</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openCreateCapaWithType('PREVENTIVE')}
                                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Tambah PA</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={openCentralCapaMenu}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <span>Kontrol CAPA</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* CA vs PA Tab Bar */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div
                          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
                          role="tablist"
                          aria-label="Tab Pelaksanaan CA dan PA"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={capaActionTab === 'CORRECTIVE'}
                            onClick={() => setCapaActionTab('CORRECTIVE')}
                            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                              capaActionTab === 'CORRECTIVE'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Corrective Action (CA) · {correctiveCapas.length}
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={capaActionTab === 'PREVENTIVE'}
                            onClick={() => setCapaActionTab('PREVENTIVE')}
                            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                              capaActionTab === 'PREVENTIVE'
                                ? 'bg-white text-slate-900 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            Preventive Action (PA) · {preventiveCapas.length}
                          </button>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {verifiedInTab}/{activeStep6Items.length} Terverifikasi
                        </span>
                      </div>

                      {loadingCapas ? (
                        <div className="p-4 text-center text-slate-500">Memuat tindakan CAPA...</div>
                      ) : activeStep6Items.length === 0 ? (
                        <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-slate-500">
                          {capaActionTab === 'CORRECTIVE'
                            ? 'Belum ada tiket Corrective Action (CA) untuk deviasi ini.'
                            : 'Belum ada tiket Preventive Action (PA) untuk deviasi ini.'}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {activeStep6Items.map((capa) => {
                            const overdue = getCapaOverdueDays(capa);
                            return (
                              <div
                                key={capa.id}
                                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-50 hover:border-slate-300 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                              >
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => openCapaByNumber(capa)}
                                      className="font-mono font-bold text-blue-700 hover:text-blue-900 hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                    >
                                      <span>{capa.capaNumber}</span>
                                      <ArrowUpRight className="w-3 h-3 shrink-0" />
                                    </button>
                                    <span className="text-slate-300">·</span>
                                    <span className="font-semibold text-slate-900">{capa.title}</span>
                                  </div>
                                  <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                                    {CAPA_ACTION_TYPE_LABELS[capa.actionType]} · PIC: {capa.assigneeName} (
                                    {CAPA_DEPARTMENT_LABELS[capa.department] || capa.department}) · Target{' '}
                                    {capa.dueDate}
                                    {overdue > 0 && (
                                      <span className="text-red-600 font-semibold">
                                        {` · Terlambat ${overdue} hari`}
                                      </span>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-3 shrink-0">
                                  <span
                                    className={`text-xs font-semibold whitespace-nowrap ${
                                      capa.status === 'VERIFIED'
                                        ? 'text-emerald-700'
                                        : capa.status === 'COMPLETED'
                                        ? 'text-amber-700'
                                        : overdue > 0
                                        ? 'text-red-700'
                                        : 'text-slate-700'
                                    }`}
                                  >
                                    {CAPA_STATUS_LABELS[capa.status]}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => openCapaByNumber(capa)}
                                    className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-900 hover:text-white hover:border-slate-900 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    <span>Buka {capa.capaNumber}</span>
                                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    );
                  })()}

                  {/* STEP 7: VERIFIKASI EFEKTIVITAS & PENUTUPAN */}
                  {def.step === 7 && (
                    <div className="space-y-4">
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-slate-700">
                          Status Verifikasi CAPA Terkait:{' '}
                          <strong className="font-mono tabular-nums">
                            {verifiedCapasCount}/{linkedCapas.length} CAPA Terverifikasi
                          </strong>
                        </span>
                        {pendingCapasCount > 0 ? (
                          <span className="text-amber-700 font-medium">
                            {pendingCapasCount} CAPA masih berjalan di Kontrol CAPA
                          </span>
                        ) : linkedCapas.length > 0 ? (
                          <span className="text-emerald-700 font-medium">
                            Semua CAPA terverifikasi · Siap ditutup
                          </span>
                        ) : null}
                      </div>

                      <div className="space-y-1">
                        <label className="font-medium text-slate-700 block">
                          Kriteria Keberhasilan Efektivitas *
                        </label>
                        <textarea
                          rows={2}
                          disabled={!userIsAdminOrQa || isClosed}
                          value={effCriteria}
                          onChange={(e) => setEffCriteria(e.target.value)}
                          placeholder="Contoh: Tidak ada penyimpangan berulang pada 3 batch berikutnya dan parameter IPC memenuhi batas spesifikasi..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="font-medium text-slate-700 block">
                          Hasil Evaluasi Efektivitas QA / QM
                        </label>
                        <textarea
                          rows={2}
                          disabled={!userIsAdminOrQa || isClosed}
                          value={effResult}
                          onChange={(e) => setEffResult(e.target.value)}
                          placeholder="Ringkasan hasil pemantauan bukti perbaikan dan kesimpulan verifikasi..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-medium text-slate-700">Putusan Efektivitas:</span>
                        <button
                          type="button"
                          disabled={!userIsAdminOrQa || isClosed}
                          onClick={() => setEffVerdict(true)}
                          className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                            effVerdict === true
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          Efektif (Siap Tutup)
                        </button>
                        <button
                          type="button"
                          disabled={!userIsAdminOrQa || isClosed}
                          onClick={() => setEffVerdict(false)}
                          className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer ${
                            effVerdict === false
                              ? 'bg-red-700 text-white border-red-700'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          Belum Efektif (Perlu CAPA Lanjutan)
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={pdfBusy}
                            onClick={() => handleExportPdf(false)}
                            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            {pdfBusyKey === 'pdf-download' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <Download className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {pdfBusyKey === 'pdf-download'
                                ? 'Menyiapkan PDF...'
                                : 'Unduh PDF CPKB'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={pdfBusy}
                            onClick={() => handleExportPdf(true)}
                            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                          >
                            {pdfBusyKey === 'pdf-archive' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {pdfBusyKey === 'pdf-archive'
                                ? 'Mengarsipkan ke Drive...'
                                : 'Ekspor & Arsip ke Drive'}
                            </span>
                          </button>
                        </div>

                        {!isClosed && (userIsQm || userIsAdminOrQa) && (
                          <div className="flex flex-wrap items-center gap-2">
                            {lastSavedNotice?.step === 7 && !saving && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleSaveEffectiveness(false)}
                              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              {savingKey === 'effectiveness' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'effectiveness'
                                  ? 'Menyimpan...'
                                  : 'Simpan Evaluasi'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleSaveEffectiveness(true)}
                              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60"
                            >
                              {savingKey === 'close-deviation' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>
                                {savingKey === 'close-deviation'
                                  ? 'Menutup Laporan...'
                                  : 'Tutup Laporan Deviasi (CLOSED)'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Create Centralized CAPA Modal */}
      <CapaCreateModal
        isOpen={showCreateCapaModal}
        onClose={() => {
          setShowCreateCapaModal(false);
          setCapaDraftPreset(null);
        }}
        currentUser={currentUser}
        defaultSourceType="DEVIATION"
        defaultSourceId={deviation.id}
        defaultSourceNumber={deviation.deviationNumber}
        defaultSourceTitle={deviation.title}
        defaultRootCauseSummary={rcaSummary || deviation.description}
        defaultSeverity={riskLevel || deviation.severity}
        defaultActionType={capaDraftPreset?.actionType}
        defaultTitle={capaDraftPreset?.title}
        defaultDescription={capaDraftPreset?.description}
        defaultDepartment={capaDraftPreset?.department}
        defaultDueDate={capaDraftPreset?.dueDate}
        lockSource={true}
        onCreated={(created) => {
          setCapaDraftPreset(null);
          setCapaActionTab(created.actionType === 'PREVENTIVE' ? 'PREVENTIVE' : 'CORRECTIVE');
          loadLinkedCapas(true);
          showToast('success', 'Tindakan CAPA baru ditambahkan ke Kontrol CAPA Terpusat.');
        }}
      />

      {/* Printable Field Investigation Form Modal */}
      <DeviationInvestigationFormModal
        isOpen={showInvestigationForm}
        onClose={() => setShowInvestigationForm(false)}
        deviation={deviation}
        defaultInvestigator={{ name: currentUser.name, nik: currentUser.nik }}
      />

      {/* Edit Deviation Modal (Supervisor and above) */}
      <DeviationEditModal
        isOpen={showEditModal}
        deviation={deviation}
        onClose={() => setShowEditModal(false)}
        currentUser={currentUser}
        onSaved={(updated) => {
          onUpdated(updated);
          showToast('success', 'Perubahan data laporan deviasi berhasil disimpan.', 1);
        }}
      />

      {/* Permanent Delete Confirmation Modal (Admin & Manager only) */}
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
