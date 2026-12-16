import React, { useEffect, useState } from 'react';
import {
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
  ShieldAlert,
  Trash2,
  Upload,
  AlertTriangle,
} from 'lucide-react';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_CHANNEL_LABELS,
  COMPLAINT_CUSTOMER_TYPE_LABELS,
  COMPLAINT_EVIDENCE_ROLE_LABELS,
  COMPLAINT_RESOLUTION_LABELS,
  COMPLAINT_SEVERITY_LABELS,
  COMPLAINT_STATUS_LABELS,
  COMPLAINT_VALIDITY_LABELS,
  ComplaintCustomerResolution,
  ComplaintEvidenceFile,
  ComplaintEvidenceRole,
  ComplaintInvestigationData,
  ComplaintSeverity,
  ComplaintStatus,
  ComplaintValidityDecision,
  INVESTIGATION_DEPARTMENT_LABELS,
  INVESTIGATION_TASK_STATUS_LABELS,
  INITIAL_SUSPECTED_ORIGIN_LABELS,
  InitialSuspectedOrigin,
  InvestigationDepartment,
  InvestigationTaskItem,
  QualityComplaintRecord,
  TEN_STEP_DEFINITIONS,
  formatComplaintExpiredDate,
  isComplaintOverdue,
  normalizeComplaintCategory,
} from '../../types/complaintTypes';
import { complaintService } from '../../services/complaintService';
import { googleDriveService } from '../../../../core/google/googleDriveService';
import {
  autoArchiveComplaintReportPdf,
  autoArchiveCustomerResponsePdf,
  downloadPdfBlob,
  generateComplaintReportPdf,
  generateCustomerResponsePdf,
} from '../../../../core/google/officialReportPdfService';
import { isQualityManager } from '../../../../core/auth/permissionGuard';
import { UserProfile } from '../../../../types';
import { formatDateDDMMMYYYY } from '../../../../utils/dateUtils';
import { capaService } from '../../services/capaService';
import {
  CAPA_ACTION_TYPE_LABELS,
  CAPA_DEPARTMENT_LABELS,
  CAPA_STATUS_LABELS,
  CapaActionRecord,
  CapaActionType,
  getCapaOverdueDays,
} from '../../types/capaTypes';
import { CapaCreateModal } from '../capa/CapaCreateModal';
import { ComplaintEditModal } from './ComplaintEditModal';
import { ComplaintInvestigationFormModal } from './ComplaintInvestigationFormModal';
import { ComplaintDeleteConfirmModal } from './ComplaintDeleteConfirmModal';
import { RcaCapaAiAssistantPanel } from '../shared/RcaCapaAiAssistantPanel';
import { TieredRcaWorkspace } from '../shared/TieredRcaWorkspace';
import {
  FishboneFactorCategory,
  FishboneHypothesisItem,
  WhyChainBranch,
  isAdminOrManagerRole,
  isSupervisorOrAboveRole,
} from '../../types/deviationTypes';
import {
  buildSyncedRootCausePayload,
  ensureWhyBranchesForSelected,
  generateRcaId,
  getActiveWhyBranches,
  mergeAiWhyChainsWithSelectedHypotheses,
  normalizeTieredRcaState,
} from '../../utils/tieredRcaUtils';
import {
  RcaAiAnalysisStage,
  RcaCapaAiAnalyzeRequest,
} from '../../services/qualityAiService';

function normalizeComplaintInvestigation(
  rawInv: ComplaintInvestigationData,
  fallbackDesc: string
): ComplaintInvestigationData {
  const cloned: ComplaintInvestigationData = JSON.parse(JSON.stringify(rawInv));
  const normalizedRca = normalizeTieredRcaState({
    rootCause: cloned.rootCauseFiveWhys,
    fishbone5M: cloned.fishbone5M,
    fallbackProblemStatement: cloned.rootCauseFiveWhys?.problemStatement || fallbackDesc,
    fallbackSummary: cloned.technicalSummary || cloned.rootCauseFiveWhys?.summary || '',
  });
  const synced = buildSyncedRootCausePayload({
    problemStatement: normalizedRca.problemStatement,
    primaryFactor: normalizedRca.primaryFactor,
    hypotheses: normalizedRca.hypotheses,
    whyChains: normalizedRca.whyChains,
    summary: normalizedRca.summary,
  });
  cloned.rootCauseFiveWhys = {
    ...cloned.rootCauseFiveWhys,
    ...synced.rootCause,
    fishboneHypotheses: normalizedRca.hypotheses,
    whyChains: normalizedRca.whyChains,
  };
  cloned.fishbone5M = synced.fishbone5M;
  if (!cloned.technicalSummary && normalizedRca.summary) {
    cloned.technicalSummary = normalizedRca.summary;
  }
  return cloned;
}

interface ComplaintDetailWorkspaceProps {
  complaint: QualityComplaintRecord;
  currentUser: UserProfile;
  onBack: () => void;
  onUpdated: (updated: QualityComplaintRecord) => void;
  onDeleted?: (deletedId: string, complaintNumber: string) => void;
}

function getDefaultOpenStepForStatus(status: ComplaintStatus): number {
  switch (status) {
    case 'NEW_COMPLAINT':
      return 2;
    case 'QA_ASSESSMENT':
      return 2;
    case 'CONTAINMENT':
      return 3;
    case 'INITIAL_ANALYSIS':
      return 4;
    case 'INVESTIGATION':
      return 5;
    case 'ROOT_CAUSE_CAPA':
      return 8;
    case 'CAPA_IMPLEMENTATION':
      return 9;
    case 'EFFECTIVENESS_VERIFICATION':
      return 10;
    case 'CLOSED':
    case 'REJECTED':
      return 11;
    default:
      return 1;
  }
}

export const ComplaintDetailWorkspace: React.FC<ComplaintDetailWorkspaceProps> = ({
  complaint,
  currentUser,
  onBack,
  onUpdated,
  onDeleted,
}) => {
  const [showEditModal, setShowEditModal] = useState(false);
  const [showInvestigationForm, setShowInvestigationForm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [expandedStep, setExpandedStep] = useState<number>(() =>
    getDefaultOpenStepForStatus(complaint.status)
  );
  const [showTimeline, setShowTimeline] = useState(false);

  // Local editable copy of investigation synced when complaint changes
  const [inv, setInv] = useState<ComplaintInvestigationData>(() =>
    normalizeComplaintInvestigation(complaint.investigation, complaint.complaintDescription)
  );

  useEffect(() => {
    setInv(
      normalizeComplaintInvestigation(complaint.investigation, complaint.complaintDescription)
    );
    setValidityDecision(complaint.validityDecision);
    setCustomerResolution(complaint.customerResolution);
    setResolutionNotes(complaint.resolutionNotes || '');
    setRecallActivated(complaint.batchActions.recallActivated);
    setRecallScope(complaint.batchActions.recallScope || '');
    setRecallUnitsTotal(complaint.batchActions.recallUnitsTotal || complaint.affectedQty || 0);
    setRecallUnitsRecovered(complaint.batchActions.recallUnitsRecovered || 0);
    setRecallNotes(complaint.batchActions.recallNotes || '');
  }, [complaint]);

  // Step 1 extra upload role
  const [step1UploadRole, setStep1UploadRole] = useState<ComplaintEvidenceRole>('SUPPORTING_DOC');

  // Step 3 Containment & Recall
  const [quarantineNote, setQuarantineNote] = useState(complaint.batchActions.quarantineQtyNote || '');
  const [recallActivated, setRecallActivated] = useState<boolean>(complaint.batchActions.recallActivated);
  const [recallScope, setRecallScope] = useState<string>(complaint.batchActions.recallScope || '');
  const [recallUnitsTotal, setRecallUnitsTotal] = useState<number>(
    complaint.batchActions.recallUnitsTotal || complaint.affectedQty || 0
  );
  const [recallUnitsRecovered, setRecallUnitsRecovered] = useState<number>(
    complaint.batchActions.recallUnitsRecovered || 0
  );
  const [recallNotes, setRecallNotes] = useState<string>(complaint.batchActions.recallNotes || '');

  // Step 4 Investigation Assignment Builder
  const [taskDept, setTaskDept] = useState<InvestigationDepartment>('quality');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskInstruction, setTaskInstruction] = useState('');
  const [taskDueDate, setTaskDueDate] = useState(() =>
    new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)
  );

  // Step 5 Submission drafts per task
  const [taskFindingsDrafts, setTaskFindingsDrafts] = useState<Record<string, string>>({});
  const [uploadingTaskId, setUploadingTaskId] = useState<string | null>(null);

  // Step 6 QA Review notes per task
  const [qaReviewNoteDrafts, setQaReviewNoteDrafts] = useState<Record<string, string>>({});

  // Step 7 & 8 CAPA
  const [linkedCapas, setLinkedCapas] = useState<CapaActionRecord[]>([]);
  const [loadingCapas, setLoadingCapas] = useState(false);
  const [showCreateCapaModal, setShowCreateCapaModal] = useState(false);
  const [capaActionTab, setCapaActionTab] = useState<CapaActionType>('CORRECTIVE');
  const [capaDraftPreset, setCapaDraftPreset] = useState<{
    actionType?: CapaActionType;
    title?: string;
    description?: string;
    department?: string;
    dueDate?: string;
  } | null>(null);

  // Step 10 Customer Response & Closure
  const [validityDecision, setValidityDecision] = useState<ComplaintValidityDecision>(
    complaint.validityDecision
  );
  const [customerResolution, setCustomerResolution] = useState<ComplaintCustomerResolution>(
    complaint.customerResolution
  );
  const [resolutionNotes, setResolutionNotes] = useState<string>(complaint.resolutionNotes || '');

  // UI feedback
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const saving = savingKey !== null;
  const [uploadingFile, setUploadingFile] = useState(false);
  const [pdfBusyKey, setPdfBusyKey] = useState<string | null>(null);
  const pdfBusy = pdfBusyKey !== null;
  const [lastSavedNotice, setLastSavedNotice] = useState<{ step: number; text: string } | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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

  const isClosed = complaint.status === 'CLOSED' || complaint.status === 'REJECTED';
  const canSupervisorEdit = isSupervisorOrAboveRole(currentUser.role);
  const canAdminOrManagerDelete = isAdminOrManagerRole(currentUser.role);
  const userDept = currentUser.department;
  const userIsAdminOrQa = currentUser.role === 'admin' || userDept === 'quality';
  const userIsQm = isQualityManager(currentUser);
  const overdue = isComplaintOverdue(complaint);

  const tasks = inv.investigationTasks || [];
  const approvedTasksCount = tasks.filter((t) => t.status === 'APPROVED').length;
  const submittedTasksCount = tasks.filter((t) => t.status === 'SUBMITTED').length;
  const returnedTasksCount = tasks.filter((t) => t.status === 'RETURNED').length;

  const verifiedCapasCount = linkedCapas.filter((c) => c.status === 'VERIFIED').length;
  const pendingCapas = linkedCapas.filter((c) => c.status !== 'VERIFIED');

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

  // Manual Main Case Status switcher (independent from tasks/CAPAs)
  const handleChangeMainStatus = async (nextStatus: ComplaintStatus) => {
    if (nextStatus === complaint.status) return;
    setSavingKey('main-status');
    try {
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          status: nextStatus,
          closedAt: nextStatus === 'CLOSED' || nextStatus === 'REJECTED' ? new Date().toISOString() : undefined,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Status Kasus Utama Diubah ke ${COMPLAINT_STATUS_LABELS[nextStatus]}`,
          detail: `Diperbarui oleh ${currentUser.name} (${currentUser.department}).`,
          stage: 'QA_ASSESSMENT',
        }
      );
      onUpdated(updated);
      showToast('success', `Status kasus utama diperbarui ke ${COMPLAINT_STATUS_LABELS[nextStatus]}.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal memperbarui status kasus utama.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 1: Additional evidence upload
  const handleStep1Upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingFile(true);
    try {
      const uploaded = await googleDriveService.uploadComplaintEvidenceFile(
        file,
        complaint.complaintNumber,
        step1UploadRole,
        currentUser.name
      );
      const nextFiles: ComplaintEvidenceFile[] = [
        { ...uploaded, evidenceRole: step1UploadRole },
        ...complaint.evidenceFiles,
      ];
      const updated = await complaintService.updateComplaint(
        complaint.id,
        { evidenceFiles: nextFiles },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: `Upload Bukti (${COMPLAINT_EVIDENCE_ROLE_LABELS[step1UploadRole]})`,
          detail: `File "${uploaded.fileName}" diunggah ke Google Drive.`,
          stage: 'NEW_COMPLAINT',
        }
      );
      onUpdated(updated);
      showToast('success', `Bukti "${uploaded.fileName}" berhasil diunggah ke Google Drive.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengunggah bukti ke Google Drive.');
    } finally {
      setUploadingFile(false);
    }
  };

  // Step 2: QA Assessment Save
  const handleSaveQaAssessment = async () => {
    setSavingKey('qa-assessment');
    try {
      const qa = inv.qaAssessment;
      const nextRisk: ComplaintSeverity = qa.riskLevel || complaint.severity;
      const nextSourceType = qa.isAdverseEvent ? 'ADVERSE_EVENT' : complaint.sourceType === 'ADVERSE_EVENT' ? 'MAKLON_B2B' : complaint.sourceType;
      const nextInv: ComplaintInvestigationData = {
        ...inv,
        qaAssessment: {
          ...qa,
          assessedByName: currentUser.name,
          assessedByNik: currentUser.nik,
          assessedAt: new Date().toISOString(),
        },
      };
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          severity: nextRisk,
          sourceType: nextSourceType,
          complaintCategory: qa.verifiedCategory || complaint.complaintCategory,
          status: complaint.status === 'NEW_COMPLAINT' ? 'QA_ASSESSMENT' : complaint.status,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Step 2 — QA Assessment Disimpan',
          detail: `Validasi Info: ${qa.infoValidated ? 'Tervalidasi' : 'Belum'} · Kategori: ${qa.verifiedCategory || complaint.complaintCategory} · Risiko: ${nextRisk}.`,
          stage: 'QA_ASSESSMENT',
        }
      );
      onUpdated(updated);
      showToast('success', 'QA Assessment (Step 2) tersimpan.', 2);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan QA Assessment.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 3: Containment Save & Warehouse Quarantine
  const handleSaveContainment = async () => {
    setSavingKey('containment');
    try {
      const nextInv: ComplaintInvestigationData = {
        ...inv,
        containment: {
          ...inv.containment,
          coordinatedByName: currentUser.name,
          coordinatedAt: new Date().toISOString(),
        },
      };
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          batchActions: {
            ...complaint.batchActions,
            recallActivated,
            recallScope: recallActivated ? recallScope : undefined,
            recallUnitsTotal: recallActivated ? recallUnitsTotal : undefined,
            recallUnitsRecovered: recallActivated ? recallUnitsRecovered : undefined,
            recallNoticeDate: recallActivated
              ? complaint.batchActions.recallNoticeDate || new Date().toISOString()
              : undefined,
            recallNotes: recallActivated ? recallNotes : undefined,
          },
          status:
            complaint.status === 'NEW_COMPLAINT' || complaint.status === 'QA_ASSESSMENT'
              ? 'CONTAINMENT'
              : complaint.status,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Step 3 — Rencana & Koordinasi Containment Disimpan',
          detail: `Containment Diperlukan: ${inv.containment.containmentRequired ? 'Ya' : 'Tidak'} · Recall: ${recallActivated ? 'Aktif' : 'Tidak'}.`,
          stage: 'CONTAINMENT',
        }
      );
      onUpdated(updated);
      showToast('success', 'Containment (Step 3) tersimpan.', 3);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan containment.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleTriggerWarehouseHold = async () => {
    setSavingKey('warehouse-hold');
    try {
      const updated = await complaintService.triggerBatchQuarantine(
        complaint,
        quarantineNote,
        currentUser
      );
      onUpdated(updated);
      showToast('success', `Karantina stok batch ${complaint.batchNumber} berhasil dicatat di Gudang & IPC.`, 3);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengaktifkan karantina stok batch.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 4: Analisa Awal Keluhan (setelah Containment)
  const handleSaveInitialAnalysis = async () => {
    const ia = inv.initialAnalysis || {
      suspectedOrigin: 'BELUM_DIKETAHUI' as InitialSuspectedOrigin,
      preliminaryAnalysis: '',
      retainedSampleCheckSummary: '',
      recommendedInvestigationScope: '',
    };
    if (!ia.preliminaryAnalysis.trim()) {
      showToast('error', 'Uraian analisa awal keluhan wajib diisi.');
      return;
    }
    setSavingKey('initial-analysis');
    try {
      const nextInv: ComplaintInvestigationData = {
        ...inv,
        initialAnalysis: {
          ...ia,
          preliminaryAnalysis: ia.preliminaryAnalysis.trim(),
          retainedSampleCheckSummary: ia.retainedSampleCheckSummary?.trim() || '',
          recommendedInvestigationScope: ia.recommendedInvestigationScope?.trim() || '',
          analyzedByName: currentUser.name,
          analyzedByNik: currentUser.nik,
          analyzedAt: new Date().toISOString(),
        },
      };
      const nextStatus: ComplaintStatus =
        complaint.status === 'NEW_COMPLAINT' ||
        complaint.status === 'QA_ASSESSMENT' ||
        complaint.status === 'CONTAINMENT'
          ? 'INITIAL_ANALYSIS'
          : complaint.status;

      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          status: nextStatus,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Step 4 — Analisa Awal Keluhan Disimpan',
          detail: `Dugaan Awal: ${INITIAL_SUSPECTED_ORIGIN_LABELS[ia.suspectedOrigin] || ia.suspectedOrigin} · ${ia.preliminaryAnalysis.trim()}`,
          stage: 'INITIAL_ANALYSIS',
        }
      );
      onUpdated(updated);
      showToast('success', 'Analisa Awal Keluhan (Step 4) tersimpan.', 4);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan analisa awal keluhan.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 5: Assign Department Investigation Task
  const handleAssignTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !taskInstruction.trim()) {
      showToast('error', 'Judul tugas dan instruksi investigasi wajib diisi.');
      return;
    }
    setSavingKey('assign-task');
    try {
      const updated = await complaintService.addInvestigationTask(
        complaint,
        {
          department: taskDept,
          title: taskTitle,
          instruction: taskInstruction,
          dueDate: taskDueDate,
        },
        currentUser
      );
      onUpdated(updated);
      setTaskTitle('');
      setTaskInstruction('');
      showToast(
        'success',
        `Tugas investigasi dikirim ke ${INVESTIGATION_DEPARTMENT_LABELS[taskDept]} dengan notifikasi otomatis.`,
        5
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menugaskan investigasi.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 6: Department Task Start / Upload Evidence / Submit
  const handleTaskStartProgress = async (task: InvestigationTaskItem) => {
    setSavingKey(`task-start-${task.id}`);
    try {
      const updated = await complaintService.updateInvestigationTask(
        complaint,
        task.id,
        { status: 'IN_PROGRESS' },
        `Tugas Investigasi Dimulai (${task.departmentLabel})`,
        `${currentUser.name} mulai mengerjakan "${task.title}".`,
        currentUser
      );
      onUpdated(updated);
      showToast('success', `Tugas ${task.departmentLabel} ditandai sedang dikerjakan.`, 6);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal memperbarui status tugas.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleTaskEvidenceUpload = async (
    task: InvestigationTaskItem,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingTaskId(task.id);
    try {
      const uploaded = await googleDriveService.uploadComplaintEvidenceFile(
        file,
        complaint.complaintNumber,
        'INVESTIGATION_EVIDENCE',
        currentUser.name
      );
      const nextFile: ComplaintEvidenceFile = {
        ...uploaded,
        evidenceRole: 'INVESTIGATION_EVIDENCE',
        taskId: task.id,
      };
      const updated = await complaintService.updateInvestigationTask(
        complaint,
        task.id,
        { evidenceFiles: [nextFile, ...(task.evidenceFiles || [])] },
        `Unggah Bukti Investigasi (${task.departmentLabel})`,
        `File "${uploaded.fileName}" dilampirkan pada tugas "${task.title}".`,
        currentUser
      );
      onUpdated(updated);
      showToast('success', `Bukti "${uploaded.fileName}" diunggah ke Google Drive.`);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengunggah bukti investigasi.');
    } finally {
      setUploadingTaskId(null);
    }
  };

  const handleSubmitTaskFindings = async (task: InvestigationTaskItem) => {
    const findingsText = (taskFindingsDrafts[task.id] ?? task.findings ?? '').trim();
    if (!findingsText) {
      showToast('error', 'Hasil pemeriksaan investigasi wajib diisi sebelum dikirim.');
      return;
    }
    setSavingKey(`task-submit-${task.id}`);
    try {
      const updated = await complaintService.updateInvestigationTask(
        complaint,
        task.id,
        {
          status: 'SUBMITTED',
          findings: findingsText,
          submittedByName: currentUser.name,
          submittedByNik: currentUser.nik,
          submittedAt: new Date().toISOString(),
        },
        `Step 6 — Hasil Investigasi Dikirim (${task.departmentLabel})`,
        `${currentUser.name} mengirim hasil "${task.title}" untuk Review QA.`,
        currentUser
      );
      onUpdated(updated);
      showToast('success', `Hasil investigasi ${task.departmentLabel} dikirim untuk evaluasi QA (Step 7).`, 6);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal mengirim hasil investigasi.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 7: QA Investigation Review (Approve or Return)
  const handleQaReviewTask = async (
    task: InvestigationTaskItem,
    decision: 'APPROVED' | 'RETURNED'
  ) => {
    const note = (qaReviewNoteDrafts[task.id] ?? task.qaReviewNote ?? '').trim();
    if (decision === 'RETURNED' && !note) {
      showToast('error', 'Harap tuliskan catatan revisi sebelum mengembalikan hasil investigasi.');
      return;
    }
    setSavingKey(`task-review-${decision}-${task.id}`);
    try {
      const updated = await complaintService.updateInvestigationTask(
        complaint,
        task.id,
        {
          status: decision,
          qaReviewerName: currentUser.name,
          qaReviewedAt: new Date().toISOString(),
          qaReviewNote: note || (decision === 'APPROVED' ? 'Bukti & analisis memadai' : ''),
          revisionCount: decision === 'RETURNED' ? (task.revisionCount || 0) + 1 : task.revisionCount || 0,
        },
        decision === 'APPROVED'
          ? `Step 7 — Hasil Investigasi Disetujui QA (${task.departmentLabel})`
          : `Step 7 — Hasil Investigasi Dikembalikan QA (${task.departmentLabel})`,
        decision === 'APPROVED'
          ? `QA menyetujui tugas "${task.title}". ${note ? `Catatan: ${note}` : ''}`
          : `QA mengembalikan tugas "${task.title}" untuk revisi: "${note}".`,
        currentUser
      );
      onUpdated(updated);
      showToast(
        'success',
        decision === 'APPROVED'
          ? `Hasil investigasi ${task.departmentLabel} disetujui.`
          : `Hasil investigasi dikembalikan ke ${task.departmentLabel} dengan notifikasi revisi.`,
        7
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan review QA.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 7: Save Root Cause
  const updateTieredRcaInInv = (patch: {
    problemStatement?: string;
    primaryFactor?: FishboneFactorCategory;
    hypotheses?: FishboneHypothesisItem[];
    whyChains?: WhyChainBranch[];
    summary?: string;
  }) => {
    setInv((prev) => {
      const nextProblem =
        patch.problemStatement !== undefined
          ? patch.problemStatement
          : prev.rootCauseFiveWhys.problemStatement || '';
      const nextPrimary =
        patch.primaryFactor !== undefined
          ? patch.primaryFactor
          : prev.fishbone5M.primaryFactor || prev.rootCauseFiveWhys.category || 'METHOD';
      const nextHyps =
        patch.hypotheses !== undefined
          ? patch.hypotheses
          : prev.rootCauseFiveWhys.fishboneHypotheses || [];
      const nextChains =
        patch.whyChains !== undefined
          ? patch.whyChains
          : prev.rootCauseFiveWhys.whyChains || [];
      const nextSummary =
        patch.summary !== undefined
          ? patch.summary
          : prev.technicalSummary || prev.rootCauseFiveWhys.summary || '';

      const synced = buildSyncedRootCausePayload({
        problemStatement: nextProblem,
        primaryFactor: nextPrimary,
        hypotheses: nextHyps,
        whyChains: nextChains,
        summary: nextSummary,
      });

      return {
        ...prev,
        technicalSummary: nextSummary,
        fishbone5M: synced.fishbone5M,
        rootCauseFiveWhys: {
          ...prev.rootCauseFiveWhys,
          ...synced.rootCause,
          problemStatement: nextProblem,
          fishboneHypotheses: nextHyps,
          whyChains: nextChains,
          summary: nextSummary,
        },
      };
    });
  };

  const handleSaveFishboneOnly = async () => {
    const hyps = inv.rootCauseFiveWhys.fishboneHypotheses || [];
    const hasAnyFactor = hyps.some((h) => h.factorTitle.trim().length > 0);
    if (!hasAnyFactor) {
      showToast('error', 'Isi minimal satu kemungkinan penyebab pada Fishbone 5M sebelum menyimpan.');
      return;
    }

    setSavingKey('fishbone-only');
    try {
      const { rootCause: syncedRootCause, fishbone5M: syncedFishbone5M } =
        buildSyncedRootCausePayload({
          problemStatement:
            inv.rootCauseFiveWhys.problemStatement || complaint.complaintDescription,
          primaryFactor:
            inv.fishbone5M.primaryFactor || inv.rootCauseFiveWhys.category || 'METHOD',
          hypotheses: hyps,
          whyChains: inv.rootCauseFiveWhys.whyChains || [],
          summary: inv.technicalSummary || inv.rootCauseFiveWhys.summary || '',
        });

      const nextStatus = complaint.status === 'NEW_COMPLAINT' ? 'QA_ASSESSMENT' : complaint.status;

      const updated = await complaintService.updateComplaintInvestigation(
        complaint,
        {
          status: nextStatus,
          fishbone5M: syncedFishbone5M,
          rootCauseFiveWhys: {
            ...inv.rootCauseFiveWhys,
            ...syncedRootCause,
            problemStatement:
              inv.rootCauseFiveWhys.problemStatement || complaint.complaintDescription,
            fishboneHypotheses: hyps,
          },
          technicalSummary: inv.technicalSummary || inv.rootCauseFiveWhys.summary || '',
        },
        'Tahap 1 & 2 — Pemetaan Fishbone Keluhan Disimpan',
        `Pemetaan Fishbone 5M Keluhan (${hyps.length} faktor, ${hyps.filter((h) => h.status === 'SELECTED').length} terpilih) tersimpan sebelum Why 5.`,
        currentUser
      );
      onUpdated(updated);
      showToast('success', 'Pemetaan Fishbone Keluhan berhasil disimpan. Anda dapat melanjutkan analisa Why 5 kapan saja.', 5);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan pemetaan Fishbone Keluhan.');
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveRootCause = async () => {
    const hyps = inv.rootCauseFiveWhys.fishboneHypotheses || [];
    const hasAnyFactor = hyps.some((h) => h.factorTitle.trim().length > 0);
    const currentSummary = (inv.technicalSummary || inv.rootCauseFiveWhys.summary || '').trim();

    if (!currentSummary && !hasAnyFactor) {
      showToast(
        'error',
        'Isi minimal satu kemungkinan penyebab pada Fishbone 5M atau Kesimpulan Akar Penyebab.'
      );
      return;
    }

    setSavingKey('root-cause');
    try {
      const { rootCause: syncedRootCause, fishbone5M: syncedFishbone5M } =
        buildSyncedRootCausePayload({
          problemStatement:
            inv.rootCauseFiveWhys.problemStatement || complaint.complaintDescription,
          primaryFactor:
            inv.fishbone5M.primaryFactor || inv.rootCauseFiveWhys.category || 'METHOD',
          hypotheses: hyps,
          whyChains: inv.rootCauseFiveWhys.whyChains || [],
          summary: currentSummary,
        });

      const preparedInv: ComplaintInvestigationData = {
        ...inv,
        technicalSummary: currentSummary,
        fishbone5M: syncedFishbone5M,
        rootCauseFiveWhys: syncedRootCause,
      };

      const nextStatus: ComplaintStatus =
        currentSummary &&
        (complaint.status === 'NEW_COMPLAINT' ||
          complaint.status === 'QA_ASSESSMENT' ||
          complaint.status === 'CONTAINMENT' ||
          complaint.status === 'INITIAL_ANALYSIS' ||
          complaint.status === 'INVESTIGATION')
          ? 'ROOT_CAUSE_CAPA'
          : complaint.status;

      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: preparedInv,
          status: nextStatus,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Step 8 — Analisa RCA Bertingkat Disimpan',
          detail:
            currentSummary ||
            `Tahap Fishbone & Investigasi (${hyps.length} faktor, ${hyps.filter((h) => h.status === 'SELECTED').length} terpilih)`,
          stage: 'ROOT_CAUSE_CAPA',
        }
      );
      onUpdated(updated);
      showToast('success', 'Analisa RCA Bertingkat (Step 8) tersimpan.', 8);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan akar penyebab.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 10: Effectiveness Verification
  const handleSaveEffectiveness = async () => {
    const eff = inv.effectivenessVerification;
    if (!eff.criteria.trim()) {
      showToast('error', 'Kriteria efektivitas harus ditentukan terlebih dahulu.');
      return;
    }
    setSavingKey('effectiveness');
    try {
      const nextInv: ComplaintInvestigationData = {
        ...inv,
        effectivenessVerification: {
          ...eff,
          verifiedByName: currentUser.name,
          verifiedByNik: currentUser.nik,
          verifiedAt: new Date().toISOString(),
        },
      };
      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          status:
            complaint.status !== 'CLOSED' && complaint.status !== 'REJECTED'
              ? 'EFFECTIVENESS_VERIFICATION'
              : complaint.status,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: 'Step 10 — Evaluasi Efektivitas QA Disimpan',
          detail: `Kesimpulan: ${eff.isEffective === true ? 'EFEKTIF' : eff.isEffective === false ? 'BELUM EFEKTIF' : 'Evaluasi berjalan'} · ${eff.evaluationResult || '-'}`,
          stage: 'EFFECTIVENESS',
        }
      );
      onUpdated(updated);
      showToast('success', 'Evaluasi efektivitas (Step 10) tersimpan.', 10);
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan evaluasi efektivitas.');
    } finally {
      setSavingKey(null);
    }
  };

  // Step 11: PDF Exports
  const handleExportInvestigationPdf = async (archiveToDrive = false) => {
    setPdfBusyKey(archiveToDrive ? 'pdf-cpkb-archive' : 'pdf-cpkb');
    try {
      const payload = await generateComplaintReportPdf(complaint, undefined, linkedCapas);
      downloadPdfBlob(payload.blob, payload.fileName);

      if (archiveToDrive) {
        const res = await autoArchiveComplaintReportPdf(complaint, linkedCapas);
        if (res.ok && res.file) {
          const updated = await complaintService.updateComplaint(
            complaint.id,
            {
              pdfDriveFileId: res.file.id,
              pdfDriveUrl: res.file.webViewLink || googleDriveService.getFilePreviewUrl(res.file.id),
            },
            {
              actorName: currentUser.name,
              actorNik: currentUser.nik,
              actorDepartment: currentUser.department,
              actionTitle: 'PDF Laporan Investigasi CPKB Diarsipkan ke Google Drive',
              detail: `File ${res.file.name} tersimpan di Google Drive.`,
              stage: 'PDF_ARCHIVE',
            }
          );
          onUpdated(updated);
          showToast('success', 'Laporan Investigasi CPKB diunduh & diarsipkan ke Google Drive.', 11);
          return;
        }
        if (res.queued) {
          showToast(
            'success',
            'PDF terunduh. Koneksi Google Drive terputus sehingga pengarsipan masuk ke antrean otomatis.',
            11
          );
          return;
        }
        showToast('error', res.errorMessage || 'PDF terunduh, tetapi gagal diarsipkan ke Drive.');
        return;
      }
      showToast('success', 'PDF Laporan Investigasi CPKB berhasil diunduh.');
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal membuat PDF Laporan Investigasi.');
    } finally {
      setPdfBusyKey(null);
    }
  };

  const handleExportCustomerResponsePdf = async (archiveToDrive = false) => {
    setPdfBusyKey(archiveToDrive ? 'pdf-resp-archive' : 'pdf-resp');
    try {
      const latestComplaint: QualityComplaintRecord = {
        ...complaint,
        validityDecision,
        customerResolution,
        resolutionNotes,
        investigation: inv,
      };
      const payload = await generateCustomerResponsePdf(latestComplaint);
      downloadPdfBlob(payload.blob, payload.fileName);

      if (archiveToDrive) {
        const res = await autoArchiveCustomerResponsePdf(latestComplaint);
        if (res.ok && res.file) {
          const nextInv: ComplaintInvestigationData = {
            ...inv,
            customerResponse: {
              ...inv.customerResponse,
              responsePdfDriveFileId: res.file.id,
              responsePdfDriveUrl: res.file.webViewLink || googleDriveService.getFilePreviewUrl(res.file.id),
            },
          };
          const updated = await complaintService.updateComplaint(
            complaint.id,
            {
              investigation: nextInv,
              validityDecision,
              customerResolution,
              resolutionNotes,
            },
            {
              actorName: currentUser.name,
              actorNik: currentUser.nik,
              actorDepartment: currentUser.department,
              actionTitle: 'Surat Tanggapan Pelanggan Diarsipkan ke Google Drive',
              detail: `File ${res.file.name} tersimpan di Google Drive.`,
              stage: 'PDF_ARCHIVE',
            }
          );
          onUpdated(updated);
          showToast('success', 'Surat Tanggapan Pelanggan diunduh & diarsipkan ke Google Drive.', 11);
          return;
        }
        if (res.queued) {
          showToast(
            'success',
            'PDF terunduh. Koneksi Google Drive terputus sehingga pengarsipan masuk ke antrean otomatis.',
            11
          );
          return;
        }
        showToast('error', res.errorMessage || 'PDF terunduh, tetapi gagal diarsipkan ke Drive.');
        return;
      }
      showToast('success', 'PDF Surat Tanggapan Pelanggan berhasil diunduh.');
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal membuat PDF Surat Tanggapan Pelanggan.');
    } finally {
      setPdfBusyKey(null);
    }
  };

  // Step 11: Save Customer Response Draft / Final Closure
  const handleSaveCustomerResponse = async (closeCase: boolean, rejectCase = false) => {
    if (closeCase && !rejectCase) {
      if (validityDecision === 'PENDING' || customerResolution === 'PENDING') {
        showToast('error', 'Pilih putusan validitas dan resolusi pelanggan sebelum menutup kasus.');
        return;
      }
      if (pendingCapas.length > 0) {
        showToast(
          'error',
          `Masih ada ${pendingCapas.length} tindakan CAPA yang belum terverifikasi QA. Verifikasi CAPA terlebih dahulu di Modul CAPA Terpusat.`
        );
        return;
      }
      if (inv.effectivenessVerification.isEffective !== true) {
        showToast(
          'error',
          'Step 10 (Effectiveness Verification) harus berstatus EFEKTIF sebelum menutup kasus.'
        );
        setExpandedStep(10);
        return;
      }
    }

    setSavingKey(rejectCase ? 'closure-reject' : closeCase ? 'closure-close' : 'closure-draft');
    try {
      const nowIso = new Date().toISOString();
      const nextStatus: ComplaintStatus = rejectCase
        ? 'REJECTED'
        : closeCase
        ? 'CLOSED'
        : complaint.status;

      const nextInv: ComplaintInvestigationData = {
        ...inv,
        customerResponse: {
          ...inv.customerResponse,
          responseDate: inv.customerResponse.responseDate || nowIso.slice(0, 10),
          finalApproverName: closeCase || rejectCase ? currentUser.name : inv.customerResponse.finalApproverName,
          finalApproverNik: closeCase || rejectCase ? currentUser.nik : inv.customerResponse.finalApproverNik,
          finalApprovedAt: closeCase || rejectCase ? nowIso : inv.customerResponse.finalApprovedAt,
        },
      };

      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          investigation: nextInv,
          validityDecision,
          customerResolution,
          resolutionNotes,
          status: nextStatus,
          approvedByName: closeCase || rejectCase ? currentUser.name : complaint.approvedByName,
          approvedByNik: closeCase || rejectCase ? currentUser.nik : complaint.approvedByNik,
          closedAt: closeCase || rejectCase ? nowIso : complaint.closedAt,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department,
          actionTitle: rejectCase
            ? 'Step 11 — Kasus Ditutup (Tidak Valid / Rejected)'
            : closeCase
            ? 'Step 11 — Persetujuan Akhir & Penutupan Kasus (CLOSED)'
            : 'Step 11 — Draf Tanggapan Pelanggan Disimpan',
          detail: `Validitas: ${COMPLAINT_VALIDITY_LABELS[validityDecision]} · Resolusi: ${COMPLAINT_RESOLUTION_LABELS[customerResolution]}.`,
          stage: 'CLOSURE',
        }
      );

      onUpdated(updated);
      showToast(
        'success',
        closeCase
          ? `Kasus ${complaint.complaintNumber} resmi ditutup.`
          : rejectCase
          ? `Kasus ${complaint.complaintNumber} ditandai Tidak Valid / Ditutup.`
          : 'Tanggapan pelanggan tersimpan.',
        11
      );
    } catch (err: any) {
      showToast('error', err?.message || 'Gagal menyimpan Step 11.');
    } finally {
      setSavingKey(null);
    }
  };

  // Compute brief per-step status summary text shown on the 11-step list header
  const getStepSummaryLabel = (stepNum: number): { text: string; tone: 'emerald' | 'amber' | 'red' | 'slate' } => {
    switch (stepNum) {
      case 1:
        return {
          text: `${complaint.affectedBatches.length > 0 ? `${complaint.affectedBatches.length} Batch · ` : ''}${complaint.evidenceFiles.length} Bukti`,
          tone: 'emerald',
        };
      case 2:
        return inv.qaAssessment.assessedAt
          ? { text: `Tervalidasi · Risiko ${inv.qaAssessment.riskLevel}`, tone: 'emerald' }
          : { text: 'Menunggu QA Assessment', tone: 'amber' };
      case 3:
        if (complaint.batchActions.quarantineTriggered || complaint.batchActions.recallActivated) {
          return { text: 'Pengamanan Stok Aktif', tone: 'red' };
        }
        return inv.containment.coordinatedAt
          ? {
              text: inv.containment.containmentRequired ? 'Containment Terkoordinasi' : 'Tidak Perlu Hold',
              tone: 'emerald',
            }
          : { text: 'Belum Dievaluasi', tone: 'slate' };
      case 4:
        if (inv.initialAnalysis?.analyzedAt) {
          return { text: 'Analisa Awal Selesai', tone: 'emerald' };
        }
        if (inv.initialAnalysis?.preliminaryAnalysis?.trim()) {
          return { text: 'Draf Analisa Awal', tone: 'amber' };
        }
        return { text: 'Menunggu Analisa Awal', tone: 'slate' };
      case 5:
        return tasks.length > 0
          ? { text: `${tasks.length} Tugas Departemen`, tone: 'emerald' }
          : { text: 'Belum Ada Tugas', tone: 'slate' };
      case 6:
        if (tasks.length === 0) return { text: 'Menunggu Penugasan', tone: 'slate' };
        if (returnedTasksCount > 0) return { text: `${returnedTasksCount} Perlu Revisi`, tone: 'red' };
        if (approvedTasksCount + submittedTasksCount === tasks.length) {
          return { text: `${tasks.length}/${tasks.length} Terkirim`, tone: 'emerald' };
        }
        return { text: `${approvedTasksCount + submittedTasksCount}/${tasks.length} Terkirim`, tone: 'amber' };
      case 7:
        if (tasks.length === 0) return { text: 'Menunggu Tugas', tone: 'slate' };
        if (approvedTasksCount === tasks.length) return { text: `${approvedTasksCount}/${tasks.length} Disetujui QA`, tone: 'emerald' };
        if (submittedTasksCount > 0) return { text: `${submittedTasksCount} Menunggu Review QA`, tone: 'amber' };
        if (returnedTasksCount > 0) return { text: `${returnedTasksCount} Dikembalikan`, tone: 'red' };
        return { text: `${approvedTasksCount}/${tasks.length} Disetujui`, tone: 'slate' };
      case 8: {
        const hyps = inv.rootCauseFiveWhys.fishboneHypotheses || [];
        if (inv.technicalSummary || inv.rootCauseFiveWhys.summary) {
          return { text: `RCA Selesai · ${linkedCapas.length} CAPA`, tone: 'emerald' };
        }
        if (hyps.length > 0) {
          const selectedCount = hyps.filter((h) => h.status === 'SELECTED').length;
          return { text: `${hyps.length} Faktor · ${selectedCount} Terpilih`, tone: 'amber' };
        }
        return { text: `${linkedCapas.length} CAPA`, tone: 'slate' };
      }
      case 9:
        if (linkedCapas.length === 0) return { text: 'Belum Ada CAPA', tone: 'slate' };
        return pendingCapas.length === 0
          ? { text: `${verifiedCapasCount}/${linkedCapas.length} CAPA Selesai`, tone: 'emerald' }
          : { text: `${verifiedCapasCount}/${linkedCapas.length} Terverifikasi`, tone: 'amber' };
      case 10:
        if (inv.effectivenessVerification.isEffective === true) {
          return { text: 'Efektif (Terverifikasi QA)', tone: 'emerald' };
        }
        if (inv.effectivenessVerification.isEffective === false) {
          return { text: 'Belum Efektif', tone: 'red' };
        }
        return { text: 'Menunggu Verifikasi QA', tone: 'slate' };
      case 11:
        if (complaint.status === 'CLOSED') return { text: 'Kasus Ditutup', tone: 'emerald' };
        if (complaint.status === 'REJECTED') return { text: 'Ditutup (Tidak Valid)', tone: 'slate' };
        return { text: 'Menunggu Tanggapan & Tutup', tone: 'slate' };
      default:
        return { text: '-', tone: 'slate' };
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Breadcrumb & Action Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Daftar Keluhan</span>
          </button>
          <span className="text-slate-300">/</span>
          <span className="text-xs font-mono font-bold text-slate-900 truncate">
            {complaint.complaintNumber}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Independent Main Status Selector for QA/Admin */}
          {userIsAdminOrQa && (
            <select
              value={complaint.status}
              disabled={saving}
              onChange={(e) => handleChangeMainStatus(e.target.value as ComplaintStatus)}
              title="Status Kasus Utama (Independen dari status tugas & CAPA)"
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-800 cursor-pointer"
            >
              {(Object.keys(COMPLAINT_STATUS_LABELS) as ComplaintStatus[]).map((st) => (
                <option key={st} value={st}>
                  Status: {COMPLAINT_STATUS_LABELS[st]}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() => {
              if (canSupervisorEdit && !isClosed) setShowEditModal(true);
            }}
            disabled={!canSupervisorEdit || isClosed}
            title={
              !canSupervisorEdit
                ? 'Edit keluhan hanya aktif untuk akun Supervisor ke atas'
                : isClosed
                ? 'Keluhan berstatus Closed / Rejected tidak dapat diedit'
                : 'Edit Data Keluhan'
            }
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-white"
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" />
            <span>Edit Keluhan</span>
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
            onClick={() => handleExportInvestigationPdf(false)}
            disabled={pdfBusy}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {pdfBusyKey === 'pdf-cpkb' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <FileText className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{pdfBusyKey === 'pdf-cpkb' ? 'Menyiapkan PDF...' : 'Laporan CPKB PDF'}</span>
          </button>

          {canAdminOrManagerDelete && (
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              title="Hapus Permanen Laporan Keluhan (Khusus Admin / Manager)"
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
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
              {complaint.complaintNumber}
            </span>
            <span className="text-slate-300">·</span>
            <span
              className={`font-semibold ${
                complaint.status === 'CLOSED'
                  ? 'text-emerald-700'
                  : overdue || complaint.severity === 'CRITICAL'
                  ? 'text-red-700'
                  : 'text-slate-800'
              }`}
            >
              {COMPLAINT_STATUS_LABELS[complaint.status]}
            </span>
          </div>

          <div className="text-sm font-bold text-slate-900">
            {complaint.customerName} · {complaint.productName}{' '}
            {complaint.productCode ? `(${complaint.productCode})` : ''}
          </div>

          <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono tabular-nums">
            <span>{COMPLAINT_CUSTOMER_TYPE_LABELS[complaint.customerType]}</span>
            <span>·</span>
            <span>{COMPLAINT_CHANNEL_LABELS[complaint.complaintChannel]}</span>
            <span>·</span>
            <span>
              {complaint.affectedBatches.length > 0
                ? `${complaint.affectedBatches.length} Batch (${complaint.batchNumber || '-'})`
                : 'Batch: -'}
            </span>
            <span>·</span>
            <span>Risiko: {complaint.severity}</span>
            <span>·</span>
            <span className={overdue ? 'text-red-700 font-semibold' : ''}>
              {overdue ? 'Lewat SLA' : `SLA ${formatDateDDMMMYYYY(complaint.slaDueAt)}`}
            </span>
          </div>
        </div>

        {/* Independent Progress Strip: Tasks & CAPA */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-200 text-xs">
          <div>
            <div className="text-[11px] text-slate-500">Status Kasus Utama</div>
            <div className="font-semibold text-slate-900 mt-0.5">
              {COMPLAINT_STATUS_LABELS[complaint.status]}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Tugas Investigasi Departemen</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {approvedTasksCount}/{tasks.length} Disetujui QA
              {submittedTasksCount > 0 ? ` · ${submittedTasksCount} Review` : ''}
              {returnedTasksCount > 0 ? ` · ${returnedTasksCount} Revisi` : ''}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Tindakan CAPA Terkait</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {verifiedCapasCount}/{linkedCapas.length} Terverifikasi
            </div>
          </div>
          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={() => setShowTimeline((v) => !v)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" />
              <span>{showTimeline ? 'Sembunyikan Riwayat' : `Riwayat Aktivitas (${complaint.timeline.length})`}</span>
            </button>
          </div>
        </div>
      </div>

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
              ? 'Menyimpan perubahan ke server...'
              : pdfBusy
              ? 'Memproses dokumen PDF...'
              : feedback?.text}
          </span>
        </div>
      )}

      {showTimeline && (
        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2.5">
          <div className="text-xs font-bold text-slate-900">Jejak Audit Aktivitas Kasus</div>
          <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {complaint.timeline.map((evt) => (
              <div key={evt.id} className="py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1">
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
        </div>
      )}

      {/* DETAIL LIST 10 STEP */}
      <div className="bg-white border border-slate-200 rounded-2xl divide-y divide-slate-200 overflow-hidden">
        {TEN_STEP_DEFINITIONS.map((def) => {
          const isOpen = expandedStep === def.step;
          const summary = getStepSummaryLabel(def.step);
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
              {/* Clickable Step Header Row */}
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
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900">{def.title}</span>
                      <span className="text-[11px] text-slate-500">· {def.actor}</span>
                    </div>
                    <p className="text-xs text-slate-500 truncate">{def.description}</p>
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

              {/* Expanded Step Content */}
              {isOpen && (
                <div className="px-5 py-5 border-t border-slate-200 bg-white space-y-5">
                  {/* STEP 1: NEW COMPLAINT SUMMARY & EVIDENCE */}
                  {def.step === 1 && (
                    <div className="space-y-4 text-xs">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                          <div className="font-bold text-slate-900">Informasi Pelanggan</div>
                          <div className="grid grid-cols-2 gap-y-1.5 text-xs">
                            <span className="text-slate-500">No. Komplain</span>
                            <span className="font-mono font-semibold text-slate-900">{complaint.complaintNumber}</span>
                            <span className="text-slate-500">Tanggal Terima</span>
                            <span className="font-mono text-slate-800">{formatDateDDMMMYYYY(complaint.receivedDate)}</span>
                            <span className="text-slate-500">Nama Pelanggan</span>
                            <span className="font-semibold text-slate-900">{complaint.customerName}</span>
                            <span className="text-slate-500">Tipe Pelanggan</span>
                            <span className="text-slate-800">{COMPLAINT_CUSTOMER_TYPE_LABELS[complaint.customerType]}</span>
                            <span className="text-slate-500">Contact Person</span>
                            <span className="text-slate-800">{complaint.contactPerson}</span>
                            <span className="text-slate-500">Telepon / Email</span>
                            <span className="text-slate-800">{complaint.phoneOrEmail || '-'}</span>
                            <span className="text-slate-500">Kanal Keluhan</span>
                            <span className="text-slate-800">{COMPLAINT_CHANNEL_LABELS[complaint.complaintChannel]}</span>
                          </div>
                        </div>

                        <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                          <div className="font-bold text-slate-900">Informasi Produk & Sampel Fisik</div>
                          <div className="grid grid-cols-2 gap-y-1.5 text-xs">
                            <span className="text-slate-500">Nama Produk</span>
                            <span className="font-semibold text-slate-900">{complaint.productName}</span>
                            <span className="text-slate-500">Kode Produk</span>
                            <span className="font-mono text-slate-800">{complaint.productCode || '-'}</span>
                            <span className="text-slate-500">Kategori</span>
                            <span className="text-slate-800">{complaint.complaintCategory}</span>
                            <span className="text-slate-500">Sampel Fisik</span>
                            <span className="font-medium text-slate-900">
                              {complaint.physicalSampleReceived
                                ? `Diterima (${formatDateDDMMMYYYY(complaint.physicalSampleReceivedDate || '')})`
                                : 'Tidak / Belum Diterima'}
                            </span>
                          </div>
                          <div className="pt-2 border-t border-slate-200">
                            <span className="text-slate-500 block mb-1">Uraian Keluhan:</span>
                            <p className="text-slate-800 leading-relaxed">{complaint.complaintDescription}</p>
                          </div>
                        </div>
                      </div>

                      {/* Multi-Batch Table */}
                      <div className="border border-slate-200 rounded-xl overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                              <th className="py-2 px-3">No. Batch</th>
                              <th className="py-2 px-3">Expired Date (Bulan &amp; Tgl)</th>
                              <th className="py-2 px-3">Ref. IPC / Retained</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200">
                            {complaint.affectedBatches.length === 0 ? (
                              <tr>
                                <td className="py-2.5 px-3 text-slate-500" colSpan={3}>
                                  Tidak ada nomor batch atau expired date dicantumkan.
                                </td>
                              </tr>
                            ) : (
                              complaint.affectedBatches.map((b) => (
                                <tr key={b.id}>
                                  <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                                    {b.batchNumber || '-'}
                                  </td>
                                  <td className="py-2 px-3 font-mono tabular-nums text-slate-600">
                                    {formatComplaintExpiredDate(b.expiredDate)}
                                  </td>
                                  <td className="py-2 px-3 text-slate-600">
                                    {b.linkedIpcNo || '-'} {b.linkedRetainedRack ? `· Rak ${b.linkedRetainedRack}` : ''}
                                  </td>
                                </tr>
                              ))
                            )}
                          </tbody>
                        </table>
                      </div>

                      {/* Evidence Files + Upload More */}
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-slate-900">
                            Lampiran Bukti Keluhan ({complaint.evidenceFiles.length})
                          </span>
                          {!isClosed && (
                            <div className="flex items-center gap-2">
                              <select
                                value={step1UploadRole}
                                onChange={(e) => setStep1UploadRole(e.target.value as ComplaintEvidenceRole)}
                                className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
                              >
                                <option value="PRODUCT_PHOTO">Foto Produk</option>
                                <option value="VIDEO">Video</option>
                                <option value="PACKAGING_PHOTO">Foto Kemasan</option>
                                <option value="CODING_PHOTO">Foto Coding</option>
                                <option value="SUPPORTING_DOC">Dokumen Pendukung</option>
                              </select>
                              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                                {uploadingFile ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                                <span>Unggah Bukti</span>
                                <input type="file" onChange={handleStep1Upload} disabled={uploadingFile} className="hidden" />
                              </label>
                            </div>
                          )}
                        </div>

                        {complaint.evidenceFiles.length === 0 ? (
                          <div className="p-3 rounded-xl border border-dashed border-slate-200 text-slate-500 text-center">
                            Belum ada lampiran bukti awal yang diunggah.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                            {complaint.evidenceFiles.map((f) => (
                              <a
                                key={f.fileId}
                                href={f.webViewLink || googleDriveService.getFilePreviewUrl(f.fileId)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="font-medium text-slate-900 truncate">{f.fileName}</div>
                                  <div className="text-[11px] text-slate-500">
                                    {COMPLAINT_EVIDENCE_ROLE_LABELS[f.evidenceRole] || f.evidenceRole} · {f.uploadedBy}
                                  </div>
                                </div>
                                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* STEP 2: QA ASSESSMENT */}
                  {def.step === 2 && (
                    <div className="space-y-4 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Kategori Terverifikasi QA</label>
                          <select
                            disabled={!userIsAdminOrQa || isClosed}
                            value={normalizeComplaintCategory(
                              inv.qaAssessment.verifiedCategory || complaint.complaintCategory
                            )}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                qaAssessment: { ...prev.qaAssessment, verifiedCategory: e.target.value },
                              }))
                            }
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            {COMPLAINT_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Tingkat Risiko & SLA</label>
                          <select
                            disabled={!userIsAdminOrQa || isClosed}
                            value={inv.qaAssessment.riskLevel}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                qaAssessment: {
                                  ...prev.qaAssessment,
                                  riskLevel: e.target.value as ComplaintSeverity,
                                },
                              }))
                            }
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            {(Object.keys(COMPLAINT_SEVERITY_LABELS) as ComplaintSeverity[]).map((sev) => (
                              <option key={sev} value={sev}>
                                {COMPLAINT_SEVERITY_LABELS[sev]}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-5">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!userIsAdminOrQa || isClosed}
                            checked={inv.qaAssessment.infoValidated}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                qaAssessment: { ...prev.qaAssessment, infoValidated: e.target.checked },
                              }))
                            }
                          />
                          <span className="font-medium text-slate-800">
                            Informasi keluhan, batch & bukti awal telah divalidasi QA
                          </span>
                        </label>

                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!userIsAdminOrQa || isClosed}
                            checked={inv.qaAssessment.isAdverseEvent}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                qaAssessment: { ...prev.qaAssessment, isAdverseEvent: e.target.checked },
                              }))
                            }
                          />
                          <span className="font-medium text-red-700">
                            Tandai sebagai Kejadian Tidak Diinginkan (KTD / Cosmetovigilance)
                          </span>
                        </label>
                      </div>

                      <div className="space-y-1">
                        <label className="font-medium text-slate-700 block">Catatan Penilaian Awal QA</label>
                        <textarea
                          rows={3}
                          disabled={!userIsAdminOrQa || isClosed}
                          value={inv.qaAssessment.assessmentNotes}
                          onChange={(e) =>
                            setInv((prev) => ({
                              ...prev,
                              qaAssessment: { ...prev.qaAssessment, assessmentNotes: e.target.value },
                            }))
                          }
                          placeholder="Tuliskan hasil verifikasi kelengkapan data, potensi dampak ke batch lain, dan justifikasi tingkat risiko..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                      </div>

                      {inv.qaAssessment.assessedByName && (
                        <div className="text-[11px] text-slate-500">
                          Terakhir dinilai oleh {inv.qaAssessment.assessedByName} pada{' '}
                          {formatDateDDMMMYYYY(inv.qaAssessment.assessedAt || '')}
                        </div>
                      )}

                      {userIsAdminOrQa && !isClosed && (
                        <div className="flex items-center justify-end gap-3">
                          {lastSavedNotice?.step === 2 && savingKey !== 'qa-assessment' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Tersimpan</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={handleSaveQaAssessment}
                            disabled={saving}
                            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {savingKey === 'qa-assessment' && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            )}
                            <span>
                              {savingKey === 'qa-assessment'
                                ? 'Menyimpan QA Assessment...'
                                : 'Simpan QA Assessment'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 3: CONTAINMENT */}
                  {def.step === 3 && (
                    <div className="space-y-4 text-xs">
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!userIsAdminOrQa || isClosed}
                            checked={inv.containment.containmentRequired}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                containment: {
                                  ...prev.containment,
                                  containmentRequired: e.target.checked,
                                },
                              }))
                            }
                          />
                          <span className="font-semibold text-slate-900">
                            Diperlukan tindakan pengamanan segera (Containment / Hold Stok)
                          </span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Rencana Pengamanan (Containment Plan)</label>
                          <textarea
                            rows={2}
                            disabled={!userIsAdminOrQa || isClosed}
                            value={inv.containment.containmentActionPlan}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                containment: { ...prev.containment, containmentActionPlan: e.target.value },
                              }))
                            }
                            placeholder="Mis. Blokir pengiriman sisa batch di gudang, hentikan distribusi sementara..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Koordinasi Lintas Divisi</label>
                          <textarea
                            rows={2}
                            disabled={!userIsAdminOrQa || isClosed}
                            value={inv.containment.coordinationNotes}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                containment: { ...prev.containment, coordinationNotes: e.target.value },
                              }))
                            }
                            placeholder="PIC Gudang / Sales yang dihubungi, instruksi penyisiran stok..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          />
                        </div>
                      </div>

                      {/* Integrasi Langsung Karantina Gudang */}
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900 flex items-center gap-1.5">
                              <ShieldAlert className="w-4 h-4 text-amber-600" />
                              <span>Karantina / Hold Stok Batch di Gudang</span>
                            </div>
                            <p className="text-[11px] text-slate-500">
                              Terhubung langsung ke mutasi stok Gudang & catatan IPC Bulk untuk menahan seluruh batch terdampak ({complaint.batchNumber}).
                            </p>
                          </div>
                          {complaint.batchActions.quarantineTriggered && (
                            <span className="text-xs font-semibold text-red-700 whitespace-nowrap">
                              Karantina Aktif ({complaint.batchActions.quarantineBy})
                            </span>
                          )}
                        </div>

                        {!complaint.batchActions.quarantineTriggered && userIsAdminOrQa && !isClosed && (
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={quarantineNote}
                              onChange={(e) => setQuarantineNote(e.target.value)}
                              placeholder="Catatan instruksi karantina ke Gudang..."
                              className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                            />
                            <button
                              type="button"
                              onClick={handleTriggerWarehouseHold}
                              disabled={saving}
                              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              {savingKey === 'warehouse-hold' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'warehouse-hold'
                                  ? 'Memproses Karantina...'
                                  : 'Aktifkan Karantina Gudang'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Batch Recall Controls */}
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            disabled={!userIsAdminOrQa || isClosed}
                            checked={recallActivated}
                            onChange={(e) => setRecallActivated(e.target.checked)}
                          />
                          <span className="font-semibold text-slate-900">
                            Aktifkan Protokol Penarikan Produk (Batch Recall)
                          </span>
                        </label>

                        {recallActivated && (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1">
                              <label className="text-[11px] text-slate-600 block">Cakupan Recall</label>
                              <input
                                type="text"
                                value={recallScope}
                                onChange={(e) => setRecallScope(e.target.value)}
                                placeholder="Area / distributor terdampak"
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] text-slate-600 block">Target Unit Ditarik</label>
                              <input
                                type="number"
                                min={0}
                                value={recallUnitsTotal}
                                onChange={(e) => setRecallUnitsTotal(Number(e.target.value) || 0)}
                                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] text-slate-600 block">Unit Sudah Terkumpul</label>
                              <input
                                type="number"
                                min={0}
                                value={recallUnitsRecovered}
                                onChange={(e) => setRecallUnitsRecovered(Number(e.target.value) || 0)}
                                className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      {userIsAdminOrQa && !isClosed && (
                        <div className="flex items-center justify-end gap-3">
                          {lastSavedNotice?.step === 3 && savingKey !== 'containment' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Tersimpan</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={handleSaveContainment}
                            disabled={saving}
                            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {savingKey === 'containment' && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            )}
                            <span>
                              {savingKey === 'containment'
                                ? 'Menyimpan Containment...'
                                : 'Simpan Containment'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 4: ANALISA AWAL KELUHAN (SETELAH CONTAINMENT) */}
                  {def.step === 4 && (() => {
                    const ia = inv.initialAnalysis || {
                      suspectedOrigin: 'BELUM_DIKETAHUI' as InitialSuspectedOrigin,
                      preliminaryAnalysis: '',
                      retainedSampleCheckSummary: '',
                      recommendedInvestigationScope: '',
                    };
                    const updateInitialAnalysis = (
                      patch: Partial<NonNullable<ComplaintInvestigationData['initialAnalysis']>>
                    ) => {
                      setInv((prev) => ({
                        ...prev,
                        initialAnalysis: {
                          suspectedOrigin: prev.initialAnalysis?.suspectedOrigin || 'BELUM_DIKETAHUI',
                          preliminaryAnalysis: prev.initialAnalysis?.preliminaryAnalysis || '',
                          retainedSampleCheckSummary: prev.initialAnalysis?.retainedSampleCheckSummary || '',
                          recommendedInvestigationScope: prev.initialAnalysis?.recommendedInvestigationScope || '',
                          ...prev.initialAnalysis,
                          ...patch,
                        },
                      }));
                    };

                    return (
                      <div className="space-y-4 text-xs">
                        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
                          Diisi setelah tahap Containment (Step 03) untuk merangkum analisa awal penyebab keluhan, kondisi retained sample/catatan batch awal, serta fokus investigasi sebelum menugaskan departemen terkait.
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              Dugaan Sumber Penyebab Awal
                            </label>
                            <select
                              disabled={!userIsAdminOrQa || isClosed}
                              value={ia.suspectedOrigin}
                              onChange={(e) =>
                                updateInitialAnalysis({
                                  suspectedOrigin: e.target.value as InitialSuspectedOrigin,
                                })
                              }
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                            >
                              {(Object.keys(INITIAL_SUSPECTED_ORIGIN_LABELS) as InitialSuspectedOrigin[]).map(
                                (originKey) => (
                                  <option key={originKey} value={originKey}>
                                    {INITIAL_SUSPECTED_ORIGIN_LABELS[originKey]}
                                  </option>
                                )
                              )}
                            </select>
                          </div>

                          <div className="space-y-1">
                            <label className="font-medium text-slate-700 block">
                              Ringkasan Cek Retained Sample / Catatan Batch (Opsional)
                            </label>
                            <input
                              type="text"
                              disabled={!userIsAdminOrQa || isClosed}
                              value={ia.retainedSampleCheckSummary || ''}
                              onChange={(e) =>
                                updateInitialAnalysis({ retainedSampleCheckSummary: e.target.value })
                              }
                              placeholder="Mis. Retained sample normal/jernih, IPC release sesuai spesifikasi..."
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">
                            Uraian Analisa Awal Keluhan *
                          </label>
                          <textarea
                            rows={3}
                            disabled={!userIsAdminOrQa || isClosed}
                            value={ia.preliminaryAnalysis}
                            onChange={(e) =>
                              updateInitialAnalysis({ preliminaryAnalysis: e.target.value })
                            }
                            placeholder="Tuliskan analisa awal terkait dugaan mekanisme kerusakan/keluhan, hasil telaah bukti foto/sampel, dan kesesuaian keluhan dengan data produksi awal..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">
                            Rekomendasi Fokus &amp; Departemen Investigasi (Opsional)
                          </label>
                          <textarea
                            rows={2}
                            disabled={!userIsAdminOrQa || isClosed}
                            value={ia.recommendedInvestigationScope || ''}
                            onChange={(e) =>
                              updateInitialAnalysis({ recommendedInvestigationScope: e.target.value })
                            }
                            placeholder="Mis. Perlu cek histori suhu mixing oleh Produksi & uji ulang viskositas/pH oleh QC..."
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          />
                        </div>

                        {ia.analyzedByName && (
                          <div className="text-[11px] text-slate-500">
                            Terakhir dianalisa oleh {ia.analyzedByName} pada{' '}
                            {formatDateDDMMMYYYY(ia.analyzedAt || '')}
                          </div>
                        )}

                        {userIsAdminOrQa && !isClosed && (
                          <div className="flex items-center justify-end gap-3">
                            {lastSavedNotice?.step === 4 && savingKey !== 'initial-analysis' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={handleSaveInitialAnalysis}
                              disabled={saving}
                              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              {savingKey === 'initial-analysis' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'initial-analysis'
                                  ? 'Menyimpan Analisa Awal...'
                                  : 'Simpan Analisa Awal'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* STEP 5: INVESTIGATION ASSIGNMENT */}
                  {def.step === 5 && (
                    <div className="space-y-4 text-xs">
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
                        Satu keluhan dapat memiliki banyak tugas investigasi lintas departemen. Status setiap tugas berjalan independen dari status kasus utama dan langsung mengirim notifikasi ke departemen terkait.
                      </div>

                      {userIsAdminOrQa && !isClosed && (
                        <form onSubmit={handleAssignTask} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                          <div className="font-bold text-slate-900">Tambah Tugas Investigasi Departemen</div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="space-y-1">
                              <label className="text-[11px] font-medium text-slate-600 block">Departemen Tujuan *</label>
                              <select
                                value={taskDept}
                                onChange={(e) => setTaskDept(e.target.value as InvestigationDepartment)}
                                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                              >
                                {(Object.keys(INVESTIGATION_DEPARTMENT_LABELS) as InvestigationDepartment[]).map((d) => (
                                  <option key={d} value={d}>
                                    {INVESTIGATION_DEPARTMENT_LABELS[d]}
                                  </option>
                                ))}
                              </select>
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] font-medium text-slate-600 block">Judul Tugas *</label>
                              <input
                                type="text"
                                value={taskTitle}
                                onChange={(e) => setTaskTitle(e.target.value)}
                                placeholder="Mis. Uji Komparatif Retained Sample / Audit BMR"
                                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-[11px] font-medium text-slate-600 block">Target Selesai</label>
                              <input
                                type="date"
                                value={taskDueDate}
                                onChange={(e) => setTaskDueDate(e.target.value)}
                                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                              />
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 block">Instruksi Pemeriksaan *</label>
                            <textarea
                              rows={2}
                              value={taskInstruction}
                              onChange={(e) => setTaskInstruction(e.target.value)}
                              placeholder="Jelaskan parameter, dokumen batch, atau sampel yang harus diperiksa oleh departemen..."
                              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                            />
                          </div>
                          <div className="flex items-center justify-end gap-3">
                            {lastSavedNotice?.step === 5 && savingKey !== 'assign-task' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Terkirim</span>
                              </span>
                            )}
                            <button
                              type="submit"
                              disabled={saving}
                              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              {savingKey === 'assign-task' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Plus className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>
                                {savingKey === 'assign-task'
                                  ? 'Mengirim Penugasan...'
                                  : 'Tugaskan Departemen'}
                              </span>
                            </button>
                          </div>
                        </form>
                      )}

                      {/* Assigned Tasks List */}
                      {tasks.length === 0 ? (
                        <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-slate-500">
                          Belum ada tugas investigasi yang diberikan oleh QA.
                        </div>
                      ) : (
                        <div className="border border-slate-200 rounded-xl overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                                <th className="py-2 px-3">Departemen</th>
                                <th className="py-2 px-3">Tugas & Instruksi</th>
                                <th className="py-2 px-3">Target</th>
                                <th className="py-2 px-3">Status Tugas</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {tasks.map((t) => (
                                <tr key={t.id}>
                                  <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                                    {t.departmentLabel}
                                  </td>
                                  <td className="py-2.5 px-3">
                                    <div className="font-semibold text-slate-800">{t.title}</div>
                                    <div className="text-[11px] text-slate-500">{t.instruction}</div>
                                  </td>
                                  <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {t.dueDate ? formatDateDDMMMYYYY(t.dueDate) : '-'}
                                  </td>
                                  <td className="py-2.5 px-3 font-semibold whitespace-nowrap">
                                    <span
                                      className={
                                        t.status === 'APPROVED'
                                          ? 'text-emerald-700'
                                          : t.status === 'RETURNED'
                                          ? 'text-red-700'
                                          : t.status === 'SUBMITTED'
                                          ? 'text-amber-700'
                                          : 'text-slate-700'
                                      }
                                    >
                                      {INVESTIGATION_TASK_STATUS_LABELS[t.status]}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 6: INVESTIGATION SUBMISSION */}
                  {def.step === 6 && (
                    <div className="space-y-4 text-xs">
                      {tasks.length === 0 ? (
                        <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-slate-500">
                          Buat penugasan departemen terlebih dahulu di Step 5 (Investigation Assignment).
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {tasks.map((t) => {
                            const canWorkTask =
                              !isClosed &&
                              (userIsAdminOrQa || currentUser.department === t.department);
                            const currentFindings = taskFindingsDrafts[t.id] ?? t.findings ?? '';

                            return (
                              <div key={t.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                  <div>
                                    <div className="font-bold text-slate-900">
                                      {t.departmentLabel} — {t.title}
                                    </div>
                                    <div className="text-[11px] text-slate-600">Instruksi QA: {t.instruction}</div>
                                  </div>
                                  <span
                                    className={`text-xs font-semibold whitespace-nowrap ${
                                      t.status === 'APPROVED'
                                        ? 'text-emerald-700'
                                        : t.status === 'RETURNED'
                                        ? 'text-red-700'
                                        : t.status === 'SUBMITTED'
                                        ? 'text-amber-700'
                                        : 'text-slate-700'
                                    }`}
                                  >
                                    {INVESTIGATION_TASK_STATUS_LABELS[t.status]}
                                  </span>
                                </div>

                                {t.status === 'RETURNED' && t.qaReviewNote && (
                                  <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800">
                                    <strong>Catatan Revisi QA (Revisi ke-{t.revisionCount}):</strong> {t.qaReviewNote}
                                  </div>
                                )}

                                <div className="space-y-1">
                                  <label className="text-[11px] font-medium text-slate-700 block">
                                    Hasil Pemeriksaan Departemen
                                  </label>
                                  <textarea
                                    rows={3}
                                    disabled={!canWorkTask || t.status === 'APPROVED'}
                                    value={currentFindings}
                                    onChange={(e) =>
                                      setTaskFindingsDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                                    }
                                    placeholder="Tuliskan hasil pemeriksaan catatan batch, alat, bahan, uji lab, atau pengecekan stok..."
                                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg disabled:bg-slate-100"
                                  />
                                </div>

                                {/* Evidence list per task */}
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap gap-2">
                                    {(t.evidenceFiles || []).map((f) => (
                                      <a
                                        key={f.fileId}
                                        href={f.webViewLink || googleDriveService.getFilePreviewUrl(f.fileId)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                                      >
                                        <span>{f.fileName}</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    ))}
                                    {(t.evidenceFiles || []).length === 0 && (
                                      <span className="text-[11px] text-slate-500">Belum ada bukti tugas</span>
                                    )}
                                  </div>

                                  {canWorkTask && t.status !== 'APPROVED' && (
                                    <div className="flex flex-wrap items-center gap-2">
                                      {t.status === 'ASSIGNED' && (
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() => handleTaskStartProgress(t)}
                                          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                                        >
                                          {savingKey === `task-start-${t.id}` && (
                                            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                          )}
                                          <span>
                                            {savingKey === `task-start-${t.id}`
                                              ? 'Memproses...'
                                              : 'Mulai Kerjakan'}
                                          </span>
                                        </button>
                                      )}
                                      <label className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                                        {uploadingTaskId === t.id ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Upload className="w-3.5 h-3.5" />
                                        )}
                                        <span>{uploadingTaskId === t.id ? 'Mengunggah...' : 'Unggah Bukti'}</span>
                                        <input
                                          type="file"
                                          onChange={(e) => handleTaskEvidenceUpload(t, e)}
                                          disabled={uploadingTaskId === t.id}
                                          className="hidden"
                                        />
                                      </label>
                                      <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => handleSubmitTaskFindings(t)}
                                        className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                                      >
                                        {savingKey === `task-submit-${t.id}` && (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                        )}
                                        <span>
                                          {savingKey === `task-submit-${t.id}`
                                            ? 'Mengirim Hasil...'
                                            : 'Kirim Hasil Investigasi'}
                                        </span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 7: QA INVESTIGATION REVIEW */}
                  {def.step === 7 && (
                    <div className="space-y-4 text-xs">
                      {tasks.length === 0 ? (
                        <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-slate-500">
                          Belum ada tugas investigasi yang dapat ditinjau QA.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {tasks.map((t) => {
                            const reviewNoteVal = qaReviewNoteDrafts[t.id] ?? t.qaReviewNote ?? '';
                            return (
                              <div key={t.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                  <div>
                                    <div className="font-bold text-slate-900">
                                      {t.departmentLabel} — {t.title}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      {t.submittedByName
                                        ? `Dikirim oleh ${t.submittedByName} pada ${formatDateDDMMMYYYY(t.submittedAt || '')}`
                                        : 'Belum dikirim oleh departemen'}
                                    </div>
                                  </div>
                                  <span
                                    className={`text-xs font-semibold ${
                                      t.status === 'APPROVED'
                                        ? 'text-emerald-700'
                                        : t.status === 'RETURNED'
                                        ? 'text-red-700'
                                        : t.status === 'SUBMITTED'
                                        ? 'text-amber-700'
                                        : 'text-slate-600'
                                    }`}
                                  >
                                    {INVESTIGATION_TASK_STATUS_LABELS[t.status]}
                                  </span>
                                </div>

                                <div className="p-3 rounded-lg bg-white border border-slate-200 text-slate-800">
                                  {t.findings || <span className="text-slate-400">Hasil pemeriksaan belum diisi.</span>}
                                </div>

                                {(t.evidenceFiles || []).length > 0 && (
                                  <div className="flex flex-wrap gap-2">
                                    {t.evidenceFiles.map((f) => (
                                      <a
                                        key={f.fileId}
                                        href={f.webViewLink || googleDriveService.getFilePreviewUrl(f.fileId)}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                                      >
                                        <span>{f.fileName}</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </a>
                                    ))}
                                  </div>
                                )}

                                {userIsAdminOrQa && !isClosed && (t.status === 'SUBMITTED' || t.status === 'RETURNED') && (
                                  <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-slate-200">
                                    <input
                                      type="text"
                                      value={reviewNoteVal}
                                      onChange={(e) =>
                                        setQaReviewNoteDrafts((prev) => ({ ...prev, [t.id]: e.target.value }))
                                      }
                                      placeholder="Catatan evaluasi QA (wajib diisi jika dikembalikan untuk revisi)..."
                                      className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                                    />
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => handleQaReviewTask(t, 'RETURNED')}
                                      className="px-3 py-1.5 rounded-lg border border-red-300 bg-white hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                                    >
                                      {savingKey === `task-review-RETURNED-${t.id}` ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                      ) : (
                                        <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                      )}
                                      <span>
                                        {savingKey === `task-review-RETURNED-${t.id}`
                                          ? 'Mengembalikan...'
                                          : 'Kembalikan'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={saving}
                                      onClick={() => handleQaReviewTask(t, 'APPROVED')}
                                      className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                                    >
                                      {savingKey === `task-review-APPROVED-${t.id}` ? (
                                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                      ) : (
                                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                      )}
                                      <span>
                                        {savingKey === `task-review-APPROVED-${t.id}`
                                          ? 'Menyetujui...'
                                          : 'Setujui Hasil'}
                                      </span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 8: ROOT CAUSE & CAPA */}
                  {def.step === 8 && (() => {
                    const currentHypotheses = inv.rootCauseFiveWhys.fishboneHypotheses || [];
                    const selectedHypothesesCount = currentHypotheses.filter(
                      (h) => h.status === 'SELECTED' && h.factorTitle.trim().length > 0
                    ).length;

                    const buildComplaintAiPayload = (
                      userFocusHint: string,
                      analysisStage: RcaAiAnalysisStage
                    ): RcaCapaAiAnalyzeRequest => ({
                      moduleType: 'COMPLAINT',
                      analysisStage,
                      caseNumber: complaint.complaintNumber,
                      title: `${complaint.complaintCategory} — ${complaint.productName}`,
                      productOrMaterial: `${complaint.productName}${complaint.productCode ? ` (${complaint.productCode})` : ''}`,
                      batchInfo:
                        complaint.affectedBatches
                          .map((b) => b.batchNumber || '')
                          .filter(Boolean)
                          .join(', ') ||
                        complaint.batchNumber ||
                        '-',
                      category:
                        inv.qaAssessment.verifiedCategory || complaint.complaintCategory,
                      severity: inv.qaAssessment.riskLevel || complaint.severity,
                      description: complaint.complaintDescription,
                      qaAssessmentNotes: [
                        inv.qaAssessment.assessmentNotes,
                        inv.initialAnalysis?.preliminaryAnalysis
                          ? `Analisa Awal: ${inv.initialAnalysis.preliminaryAnalysis}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' | '),
                      containmentSummary: [
                        inv.containment.containmentActionPlan,
                        inv.containment.coordinationNotes,
                        complaint.batchActions.quarantineTriggered
                          ? 'Karantina stok gudang aktif.'
                          : '',
                        recallActivated
                          ? `Protokol recall aktif (${recallScope || 'Umum'}).`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' | '),
                      departmentInvestigations: tasks.map((t) => ({
                        department: t.departmentLabel,
                        title: t.title,
                        status: t.status,
                        findings: t.findings || '(Belum ada temuan)',
                      })),
                      selectedCauses: currentHypotheses
                        .filter((h) => h.status === 'SELECTED')
                        .map((h) => ({
                          hypothesisId: h.id,
                          category: h.category,
                          factorTitle: h.factorTitle,
                          investigationNotes: h.investigationNotes,
                        })),
                      eliminatedCauses: currentHypotheses
                        .filter((h) => h.status === 'ELIMINATED')
                        .map((h) => ({
                          category: h.category,
                          factorTitle: h.factorTitle,
                          investigationNotes: h.investigationNotes,
                        })),
                      existingRootCause: {
                        problemStatement: inv.rootCauseFiveWhys.problemStatement,
                        fishboneHypotheses: currentHypotheses.map((h) => ({
                          id: h.id,
                          category: h.category,
                          factorTitle: h.factorTitle,
                          investigationNotes: h.investigationNotes,
                          status: h.status,
                        })),
                        whyChains: getActiveWhyBranches(
                          currentHypotheses,
                          inv.rootCauseFiveWhys.whyChains || []
                        ).map((b) => ({
                          hypothesisId: b.hypothesisId,
                          category: b.category,
                          causeTitle: b.causeTitle,
                          steps: b.steps,
                          branchRootCause: b.branchRootCause || '',
                        })),
                        summary: inv.technicalSummary || inv.rootCauseFiveWhys.summary,
                      },
                      existingCapas: linkedCapas.map((c) => ({
                        actionType: c.actionType,
                        title: c.title,
                        department: c.department,
                        status: c.status,
                      })),
                      userFocusHint,
                    });

                    return (
                      <div className="space-y-4 text-xs">
                        <TieredRcaWorkspace
                          disabled={!userIsAdminOrQa || isClosed}
                          problemStatement={inv.rootCauseFiveWhys.problemStatement || ''}
                          onChangeProblemStatement={(val) =>
                            updateTieredRcaInInv({ problemStatement: val })
                          }
                          primaryFactor={
                            inv.fishbone5M.primaryFactor ||
                            inv.rootCauseFiveWhys.category ||
                            'METHOD'
                          }
                          onChangePrimaryFactor={(val) =>
                            updateTieredRcaInInv({ primaryFactor: val })
                          }
                          hypotheses={currentHypotheses}
                          onChangeHypotheses={(nextHyps, nextBranches) =>
                            updateTieredRcaInInv({
                              hypotheses: nextHyps,
                              whyChains: nextBranches,
                            })
                          }
                          whyChains={inv.rootCauseFiveWhys.whyChains || []}
                          onChangeWhyChains={(nextBranches) =>
                            updateTieredRcaInInv({ whyChains: nextBranches })
                          }
                          summary={
                            inv.technicalSummary || inv.rootCauseFiveWhys.summary || ''
                          }
                          onChangeSummary={(val) => updateTieredRcaInInv({ summary: val })}
                          summaryLabel="Kesimpulan Akhir Akar Penyebab (Root Cause Statement)"
                          summaryPlaceholder="Rumusan akar masalah utama berdasarkan hasil investigasi Fishbone & Why berantai..."
                          summaryRequired={false}
                          onSaveFishbone={handleSaveFishboneOnly}
                          savingFishbone={savingKey === 'fishbone-only'}
                          fishboneAiSlot={
                            <RcaCapaAiAssistantPanel
                              actorNik={currentUser.nik}
                              mode="FISHBONE"
                              disabled={!userIsAdminOrQa || isClosed}
                              buildRequestPayload={(userFocusHint) =>
                                buildComplaintAiPayload(userFocusHint, 'FISHBONE')
                              }
                              onApplyRootCause={(analysis) => {
                                const nextPrimary =
                                  analysis.fishbone5M?.primaryFactor ||
                                  inv.fishbone5M.primaryFactor ||
                                  'METHOD';
                                const nextHyps: FishboneHypothesisItem[] =
                                  Array.isArray(analysis.fishboneHypotheses) &&
                                  analysis.fishboneHypotheses.length > 0
                                    ? analysis.fishboneHypotheses.map((h) => ({
                                        id: generateRcaId(`fb-${h.category.toLowerCase()}`),
                                        category: h.category,
                                        factorTitle: h.factorTitle,
                                        investigationNotes: h.investigationNotes,
                                        status:
                                          h.status === 'SELECTED' ||
                                          h.status === 'ELIMINATED'
                                            ? h.status
                                            : 'INVESTIGATING',
                                        updatedAt: new Date().toISOString(),
                                      }))
                                    : currentHypotheses;
                                const nextChains = ensureWhyBranchesForSelected(
                                  nextHyps,
                                  inv.rootCauseFiveWhys.whyChains || []
                                );
                                updateTieredRcaInInv({
                                  problemStatement:
                                    analysis.problemStatement ||
                                    inv.rootCauseFiveWhys.problemStatement ||
                                    '',
                                  primaryFactor: nextPrimary,
                                  hypotheses: nextHyps,
                                  whyChains: nextChains,
                                });
                                showToast(
                                  'success',
                                  'Draf Fishbone 5M diterapkan. Lengkapi catatan investigasi dan tandai penyebab Terpilih sebelum menjalankan AI Tahap 3.',
                                  6
                                );
                              }}
                            />
                          }
                          whyAiSlot={
                            <RcaCapaAiAssistantPanel
                              actorNik={currentUser.nik}
                              mode="WHY_CAPA"
                              selectedCausesCount={selectedHypothesesCount}
                              disabled={!userIsAdminOrQa || isClosed}
                              buildRequestPayload={(userFocusHint) =>
                                buildComplaintAiPayload(userFocusHint, 'WHY_CAPA')
                              }
                              onApplyRootCause={(analysis) => {
                                const mergedChains =
                                  Array.isArray(analysis.whyChains) &&
                                  analysis.whyChains.length > 0
                                    ? mergeAiWhyChainsWithSelectedHypotheses(
                                        currentHypotheses,
                                        inv.rootCauseFiveWhys.whyChains || [],
                                        analysis.whyChains
                                      )
                                    : inv.rootCauseFiveWhys.whyChains || [];

                                const nextPrimary =
                                  inv.fishbone5M.primaryFactor ||
                                  inv.rootCauseFiveWhys.category ||
                                  'METHOD';
                                const nextSummary =
                                  analysis.rootCauseSummary ||
                                  inv.technicalSummary ||
                                  inv.rootCauseFiveWhys.summary ||
                                  '';

                                const synced = buildSyncedRootCausePayload({
                                  problemStatement:
                                    inv.rootCauseFiveWhys.problemStatement ||
                                    complaint.complaintDescription,
                                  primaryFactor: nextPrimary,
                                  hypotheses: currentHypotheses,
                                  whyChains: mergedChains,
                                  summary: nextSummary,
                                });

                                setInv((prev) => ({
                                  ...prev,
                                  rootCauseFiveWhys: {
                                    ...prev.rootCauseFiveWhys,
                                    ...synced.rootCause,
                                    fishboneHypotheses: currentHypotheses,
                                    whyChains: mergedChains,
                                  },
                                  fishbone5M: synced.fishbone5M,
                                  technicalSummary: nextSummary,
                                  effectivenessVerification: {
                                    ...prev.effectivenessVerification,
                                    criteria: prev.effectivenessVerification.criteria?.trim()
                                      ? prev.effectivenessVerification.criteria
                                      : analysis.suggestedEffectivenessCriteria,
                                  },
                                }));
                                showToast(
                                  'success',
                                  'Cabang Why dinamis & kesimpulan akar masalah diterapkan sesuai faktor Terpilih. Periksa lalu klik Simpan Root Cause.',
                                  6
                                );
                              }}
                              onSelectCapaRecommendation={(rec, analysis) => {
                                const targetDate = new Date(
                                  Date.now() + Math.max(1, rec.suggestedDueDays) * 86400000
                                )
                                  .toISOString()
                                  .slice(0, 10);
                                if (!inv.technicalSummary?.trim() && analysis.rootCauseSummary) {
                                  const mergedChains =
                                    Array.isArray(analysis.whyChains) &&
                                    analysis.whyChains.length > 0
                                      ? mergeAiWhyChainsWithSelectedHypotheses(
                                          currentHypotheses,
                                          inv.rootCauseFiveWhys.whyChains || [],
                                          analysis.whyChains
                                        )
                                      : inv.rootCauseFiveWhys.whyChains || [];
                                  updateTieredRcaInInv({
                                    whyChains: mergedChains,
                                    summary: analysis.rootCauseSummary,
                                  });
                                }
                                setCapaDraftPreset({
                                  actionType: rec.actionType,
                                  title: rec.title,
                                  description: rec.description,
                                  department: rec.recommendedDepartment,
                                  dueDate: targetDate,
                                });
                                setShowCreateCapaModal(true);
                              }}
                            />
                          }
                        />

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
                        <div className="flex flex-wrap items-center gap-2">
                          {userIsAdminOrQa && !isClosed && (
                            <button
                              type="button"
                              onClick={() => {
                                setCapaDraftPreset(null);
                                setShowCreateCapaModal(true);
                              }}
                              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Buat Tindakan CAPA Terpusat</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={openCentralCapaMenu}
                            className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <span>Buka Modul Kontrol CAPA</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {userIsAdminOrQa && !isClosed && (
                          <div className="flex items-center gap-3">
                            {lastSavedNotice?.step === 8 && savingKey !== 'root-cause' && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={handleSaveRootCause}
                              disabled={saving}
                              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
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
                      );
                    })()}

                  {/* STEP 9: CAPA IMPLEMENTATION (TAB CA & PA TERPISAH) */}
                  {def.step === 9 && (() => {
                    const caList = linkedCapas.filter((c) => c.actionType === 'CORRECTIVE');
                    const paList = linkedCapas.filter((c) => c.actionType === 'PREVENTIVE');
                    const activeStep9List = capaActionTab === 'CORRECTIVE' ? caList : paList;
                    const verifiedInTab = activeStep9List.filter(
                      (c) => c.status === 'VERIFIED'
                    ).length;
                    return (
                    <div className="space-y-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-slate-600">
                          Klik nomor atau tautan di setiap poin CA/PA untuk langsung membuka item tersebut di Kontrol CAPA.
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {userIsAdminOrQa && !isClosed && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setCapaDraftPreset({ actionType: 'CORRECTIVE' });
                                  setShowCreateCapaModal(true);
                                }}
                                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Tambah CA</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCapaDraftPreset({ actionType: 'PREVENTIVE' });
                                  setShowCreateCapaModal(true);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Tambah PA</span>
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={openCentralCapaMenu}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <span>Kontrol CAPA</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div
                          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
                          role="tablist"
                          aria-label="Tab CA dan PA Keluhan"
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
                            Corrective Action (CA) · {caList.length}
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
                            Preventive Action (PA) · {paList.length}
                          </button>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500">
                          {verifiedInTab}/{activeStep9List.length} Terverifikasi
                        </span>
                      </div>

                      {loadingCapas ? (
                        <div className="p-4 text-center text-slate-500">Memuat tindakan CAPA...</div>
                      ) : activeStep9List.length === 0 ? (
                        <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-slate-500">
                          {capaActionTab === 'CORRECTIVE'
                            ? 'Belum ada Corrective Action (CA) terdaftar untuk keluhan ini.'
                            : 'Belum ada Preventive Action (PA) terdaftar untuk keluhan ini.'}
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {activeStep9List.map((capa) => {
                            const overdueDays = getCapaOverdueDays(capa);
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
                                    {CAPA_ACTION_TYPE_LABELS[capa.actionType]} · PIC: {capa.assigneeName} ({CAPA_DEPARTMENT_LABELS[capa.department] || capa.department}) · Target {capa.dueDate}
                                    {overdueDays > 0 ? (
                                      <span className="text-red-600 font-semibold">
                                        {` · Terlambat ${overdueDays} hari`}
                                      </span>
                                    ) : (
                                      ''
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
                                        : overdueDays > 0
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

                  {/* STEP 10: EFFECTIVENESS VERIFICATION */}
                  {def.step === 10 && (
                    <div className="space-y-4 text-xs">
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                        <span className="text-slate-700">
                          Status Verifikasi CAPA Terkait:{' '}
                          <strong className="font-mono tabular-nums">
                            {verifiedCapasCount}/{linkedCapas.length} CAPA Terverifikasi
                          </strong>
                        </span>
                        {pendingCapas.length > 0 && (
                          <span className="text-amber-700 font-medium">
                            {pendingCapas.length} CAPA masih berjalan
                          </span>
                        )}
                      </div>

                      <div className="space-y-1">
                        <label className="font-medium text-slate-700 block">
                          Kriteria Keberhasilan Efektivitas *
                        </label>
                        <textarea
                          rows={2}
                          disabled={!userIsAdminOrQa || isClosed}
                          value={inv.effectivenessVerification.criteria}
                          onChange={(e) =>
                            setInv((prev) => ({
                              ...prev,
                              effectivenessVerification: {
                                ...prev.effectivenessVerification,
                                criteria: e.target.value,
                              },
                            }))
                          }
                          placeholder="Contoh: Tidak ada keluhan serupa pada 3 batch produksi berikutnya; hasil uji IPC memenuhi spec..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="font-medium text-slate-700 block">
                          Hasil Evaluasi Efektivitas QA
                        </label>
                        <textarea
                          rows={2}
                          disabled={!userIsAdminOrQa || isClosed}
                          value={inv.effectivenessVerification.evaluationResult}
                          onChange={(e) =>
                            setInv((prev) => ({
                              ...prev,
                              effectivenessVerification: {
                                ...prev.effectivenessVerification,
                                evaluationResult: e.target.value,
                              },
                            }))
                          }
                          placeholder="Tuliskan bukti monitoring dan kesimpulan efektivitas tindakan CAPA..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <span className="font-medium text-slate-700">Putusan Efektivitas:</span>
                        <button
                          type="button"
                          disabled={!userIsAdminOrQa || isClosed}
                          onClick={() =>
                            setInv((prev) => ({
                              ...prev,
                              effectivenessVerification: {
                                ...prev.effectivenessVerification,
                                isEffective: true,
                              },
                            }))
                          }
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                            inv.effectivenessVerification.isEffective === true
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          Efektif (Lanjut Closure)
                        </button>
                        <button
                          type="button"
                          disabled={!userIsAdminOrQa || isClosed}
                          onClick={() =>
                            setInv((prev) => ({
                              ...prev,
                              effectivenessVerification: {
                                ...prev.effectivenessVerification,
                                isEffective: false,
                              },
                            }))
                          }
                          className={`px-3 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                            inv.effectivenessVerification.isEffective === false
                              ? 'bg-red-700 text-white border-red-700'
                              : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          Belum Efektif (Perlu CAPA Lanjutan)
                        </button>
                      </div>

                      {userIsAdminOrQa && !isClosed && (
                        <div className="flex items-center justify-end gap-3">
                          {lastSavedNotice?.step === 10 && savingKey !== 'effectiveness' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Tersimpan</span>
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={handleSaveEffectiveness}
                            disabled={saving}
                            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {savingKey === 'effectiveness' && (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            )}
                            <span>
                              {savingKey === 'effectiveness'
                                ? 'Menyimpan Evaluasi...'
                                : 'Simpan Evaluasi Efektivitas'}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* STEP 11: CUSTOMER RESPONSE & CLOSURE */}
                  {def.step === 11 && (
                    <div className="space-y-4 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Validitas Keluhan *</label>
                          <select
                            disabled={isClosed}
                            value={validityDecision}
                            onChange={(e) => setValidityDecision(e.target.value as ComplaintValidityDecision)}
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            {(Object.keys(COMPLAINT_VALIDITY_LABELS) as ComplaintValidityDecision[]).map((v) => (
                              <option key={v} value={v}>
                                {COMPLAINT_VALIDITY_LABELS[v]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Resolusi ke Pelanggan *</label>
                          <select
                            disabled={isClosed}
                            value={customerResolution}
                            onChange={(e) => setCustomerResolution(e.target.value as ComplaintCustomerResolution)}
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            {(Object.keys(COMPLAINT_RESOLUTION_LABELS) as ComplaintCustomerResolution[]).map((r) => (
                              <option key={r} value={r}>
                                {COMPLAINT_RESOLUTION_LABELS[r]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Metode Penyampaian Tanggapan</label>
                          <select
                            disabled={isClosed}
                            value={inv.customerResponse.responseMethod}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                customerResponse: {
                                  ...prev.customerResponse,
                                  responseMethod: e.target.value as any,
                                },
                              }))
                            }
                            className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            <option value="EMAIL">Email Resmi</option>
                            <option value="SURAT_RESMI">Surat Resmi PDF</option>
                            <option value="WHATSAPP">WhatsApp</option>
                            <option value="MEETING">Meeting / Kunjungan Klien</option>
                            <option value="LAINNYA">Lainnya</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="font-medium text-slate-700 block">Tanggal Penyampaian Tanggapan</label>
                          <input
                            type="date"
                            disabled={isClosed}
                            value={inv.customerResponse.responseDate || new Date().toISOString().slice(0, 10)}
                            onChange={(e) =>
                              setInv((prev) => ({
                                ...prev,
                                customerResponse: {
                                  ...prev.customerResponse,
                                  responseDate: e.target.value,
                                },
                              }))
                            }
                            className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="font-medium text-slate-700 block">
                          Isi Surat Tanggapan Pelanggan & Catatan Penutupan
                        </label>
                        <textarea
                          rows={3}
                          disabled={isClosed}
                          value={inv.customerResponse.responseSummary || resolutionNotes}
                          onChange={(e) => {
                            const val = e.target.value;
                            setResolutionNotes(val);
                            setInv((prev) => ({
                              ...prev,
                              customerResponse: {
                                ...prev.customerResponse,
                                responseSummary: val,
                              },
                            }));
                          }}
                          placeholder="Tuliskan penjelasan resmi yang disampaikan kepada pelanggan terkait hasil investigasi dan solusi yang diberikan..."
                          className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                        />
                      </div>

                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={isClosed}
                          checked={inv.customerResponse.customerSatisfactionConfirmed}
                          onChange={(e) =>
                            setInv((prev) => ({
                              ...prev,
                              customerResponse: {
                                ...prev.customerResponse,
                                customerSatisfactionConfirmed: e.target.checked,
                              },
                            }))
                          }
                        />
                        <span className="font-medium text-slate-800">
                          Pelanggan telah menerima tanggapan / solusi dengan baik
                        </span>
                      </label>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleExportCustomerResponsePdf(true)}
                            disabled={pdfBusy}
                            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {pdfBusyKey === 'pdf-resp-archive' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <Download className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {pdfBusyKey === 'pdf-resp-archive'
                                ? 'Menyiapkan & Mengarsipkan...'
                                : 'Ekspor & Arsip Surat Tanggapan PDF'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleExportInvestigationPdf(true)}
                            disabled={pdfBusy}
                            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                          >
                            {pdfBusyKey === 'pdf-cpkb-archive' ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {pdfBusyKey === 'pdf-cpkb-archive'
                                ? 'Menyiapkan & Mengarsipkan...'
                                : 'Ekspor & Arsip Laporan CPKB PDF'}
                            </span>
                          </button>
                        </div>

                        {!isClosed && (userIsQm || userIsAdminOrQa) && (
                          <div className="flex flex-wrap items-center gap-2">
                            {lastSavedNotice?.step === 11 && !saving && (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Tersimpan</span>
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleSaveCustomerResponse(false, false)}
                              className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              {savingKey === 'closure-draft' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'closure-draft' ? 'Menyimpan...' : 'Simpan Draf'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleSaveCustomerResponse(false, true)}
                              className="px-3.5 py-2 rounded-lg border border-red-300 bg-white hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              {savingKey === 'closure-reject' && (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              )}
                              <span>
                                {savingKey === 'closure-reject'
                                  ? 'Memproses...'
                                  : 'Tolak / Tidak Valid'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleSaveCustomerResponse(true, false)}
                              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                            >
                              {savingKey === 'closure-close' ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 shrink-0" />
                              )}
                              <span>
                                {savingKey === 'closure-close'
                                  ? 'Menutup Kasus...'
                                  : 'Setujui & Tutup Kasus'}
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

      {/* Create CAPA Modal */}
      <CapaCreateModal
        isOpen={showCreateCapaModal}
        onClose={() => {
          setShowCreateCapaModal(false);
          setCapaDraftPreset(null);
        }}
        currentUser={currentUser}
        defaultSourceType="COMPLAINT"
        defaultSourceId={complaint.id}
        defaultSourceNumber={complaint.complaintNumber}
        defaultSourceTitle={`${complaint.productName} (Batch ${complaint.batchNumber})`}
        defaultRootCauseSummary={
          inv.technicalSummary || inv.rootCauseFiveWhys.summary || complaint.complaintDescription
        }
        defaultSeverity={complaint.severity}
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
          showToast('success', 'Tindakan CAPA baru ditambahkan ke Modul CAPA Terpusat.');
        }}
      />

      {/* Edit Complaint Modal (Supervisor and above) */}
      <ComplaintEditModal
        isOpen={showEditModal}
        complaint={complaint}
        onClose={() => setShowEditModal(false)}
        currentUser={currentUser}
        onSaved={(updated) => {
          onUpdated(updated);
          showToast('success', 'Perubahan data laporan keluhan berhasil disimpan.', 1);
        }}
      />

      {/* Printable Complaint Investigation Form Modal */}
      <ComplaintInvestigationFormModal
        isOpen={showInvestigationForm}
        onClose={() => setShowInvestigationForm(false)}
        complaint={complaint}
        defaultInvestigator={{ name: currentUser.name, nik: currentUser.nik }}
      />

      {/* Permanent Delete Confirmation Modal (Admin & Manager only) */}
      <ComplaintDeleteConfirmModal
        isOpen={showDeleteConfirm}
        complaint={complaint}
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
