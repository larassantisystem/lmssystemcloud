export type DeviationStatus = 'DRAFT' | 'REVIEW' | 'CAPA' | 'CLOSED';
export type DeviationSeverity = 'MINOR' | 'MAJOR' | 'CRITICAL';
export type DeviationCategory = 'MATERIAL' | 'PRODUCTION' | 'EQUIPMENT' | 'PROCEDURE' | 'ENVIRONMENT';

export interface DepartmentImpact {
  department: string; // warehouse, production, quality, engineering, rnd, ppic, procurement, sales
  reviewedBy?: string;
  reviewDate?: string;
  impactDescription: string;
  hasImpact: boolean;
}

export type FishboneFactorCategory = 'MAN' | 'MACHINE' | 'MATERIAL' | 'METHOD' | 'ENVIRONMENT';
export type FishboneHypothesisStatus = 'INVESTIGATING' | 'ELIMINATED' | 'SELECTED';

export interface FishboneHypothesisItem {
  id: string;
  category: FishboneFactorCategory;
  factorTitle: string;
  investigationNotes: string;
  status: FishboneHypothesisStatus;
  updatedAt?: string;
}

export interface WhyStepDetail {
  why: string;
  because: string;
}

export interface WhyChainBranch {
  id: string;
  hypothesisId: string;
  category: FishboneFactorCategory;
  causeTitle: string;
  steps: string[];
  stepDetails?: WhyStepDetail[];
  branchRootCause?: string;
}

export interface RootCauseAnalysis {
  method: '5_WHYS' | 'FISHBONE' | 'GENERAL' | 'TIERED_FISHBONE_WHY';
  category: FishboneFactorCategory;
  problemStatement: string;
  why1?: string;
  why2?: string;
  why3?: string;
  why4?: string;
  why5?: string;
  fishbone5M?: {
    primaryFactor: FishboneFactorCategory;
    man?: string;
    machine?: string;
    material?: string;
    method?: string;
    environment?: string;
  };
  fishboneHypotheses?: FishboneHypothesisItem[];
  whyChains?: WhyChainBranch[];
  summary: string;
}

export interface CapaAction {
  id: string;
  deviationId: string;
  actionType: 'CORRECTIVE' | 'PREVENTIVE';
  description: string;
  assigneeName: string;
  assigneeNik: string;
  dueDate: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'VERIFIED';
  evidenceNotes?: string;
  completedAt?: string;
}

export type DeviationEvidenceRole = 'FIELD_PHOTO' | 'CODING_OR_EQUIPMENT' | 'SUPPORTING_DOC';

export interface DeviationEvidenceFile {
  id: string;
  role: DeviationEvidenceRole;
  fileId: string;
  fileName: string;
  mimeType: string;
  previewUrl: string;
  webViewLink: string;
  uploadedAt: string;
  uploadedBy: string;
}

export type DeviationDeptReviewStatus = 'PENDING' | 'SUBMITTED' | 'APPROVED' | 'RETURNED';

export interface DeviationDeptReviewItem {
  department: string;
  departmentLabel: string;
  status: DeviationDeptReviewStatus;
  hasImpact: boolean;
  impactDescription: string;
  reviewedBy?: string;
  reviewedByNik?: string;
  reviewDate?: string;
  evidenceFiles: DeviationEvidenceFile[];
  qaReviewNote?: string;
  qaReviewedBy?: string;
  qaReviewedAt?: string;
  revisionCount: number;
}

export interface DeviationTimelineEvent {
  id: string;
  timestamp: string;
  actorName: string;
  actorNik: string;
  actorDepartment?: string;
  actionTitle: string;
  detail: string;
  stage?: string;
}

export type DeviationProductRecoveryStatus =
  | 'PENDING'
  | 'NOT_REQUIRED'
  | 'IN_PROGRESS'
  | 'RELEASED'
  | 'REJECTED';

export interface DeviationProductRecoveryData {
  status: DeviationProductRecoveryStatus;
  recoveryMethod: string;
  bulkLotRef: string;
  actionPlan: string;
  retestResult: string;
  releaseDecisionNote: string;
  picName?: string;
  targetDate?: string;
  evidenceFiles: DeviationEvidenceFile[];
  updatedByName?: string;
  updatedByNik?: string;
  updatedAt?: string;
}

export interface DeviationWorkflowData {
  schemaVersion: 2;
  incidentDate: string;
  immediateAction: string;
  evidenceFiles: DeviationEvidenceFile[];
  qaTriage: {
    validated: boolean;
    validatedByName?: string;
    validatedByNik?: string;
    validatedAt?: string;
    verifiedCategory: DeviationCategory;
    riskLevel: DeviationSeverity;
    triageNotes: string;
  };
  batchQuarantine: {
    required: boolean;
    executed: boolean;
    lotRef?: string;
    holdNote?: string;
    executedBy?: string;
    executedAt?: string;
  };
  productRecovery?: DeviationProductRecoveryData;
  deptReviews: DeviationDeptReviewItem[];
  effectiveness: {
    criteria: string;
    resultSummary: string;
    isEffective?: boolean;
    verifiedByName?: string;
    verifiedByNik?: string;
    verifiedAt?: string;
  };
  timeline: DeviationTimelineEvent[];
}

export const SIX_STEP_DEVIATION_DEFINITIONS: Array<{
  step: number;
  key: string;
  title: string;
  subtitle: string;
}> = [
  {
    step: 1,
    key: 'REPORTED',
    title: 'Laporan & Bukti Awal',
    subtitle: 'Identitas penyimpangan, objek terdampak, tindakan segera, & bukti Drive',
  },
  {
    step: 2,
    key: 'QA_TRIAGE',
    title: 'Verifikasi QA & Pengamanan Batch',
    subtitle: 'Validasi kategori/risiko, penentuan departemen, & karantina stok gudang',
  },
  {
    step: 3,
    key: 'PRODUCT_RECOVERY',
    title: 'Product Recovery',
    subtitle: 'Penanganan product recovery, uji ulang QC, & verifikasi kelayakan rilis',
  },
  {
    step: 4,
    key: 'DEPT_REVIEW',
    title: 'Kajian Dampak Lintas Departemen',
    subtitle: 'Pengisian penilaian dampak oleh departemen terkait & review kelayakan oleh QA',
  },
  {
    step: 5,
    key: 'ROOT_CAUSE_CAPA',
    title: 'Analisa Root Cause & CAPA (CA & PA)',
    subtitle: 'RCA Bertingkat (Fishbone 5M -> Investigasi -> Why Dinamis) & penetapan Corrective + Preventive Action',
  },
  {
    step: 6,
    key: 'CAPA_IMPLEMENTATION',
    title: 'Pelaksanaan CAPA',
    subtitle: 'Pemantauan tiket CA & PA beserta tautan langsung ke menu Kontrol CAPA',
  },
  {
    step: 7,
    key: 'EFFECTIVENESS_CLOSURE',
    title: 'Verifikasi Efektivitas & Penutupan',
    subtitle: 'Evaluasi efektivitas QA/QM, penutupan laporan, & ekspor PDF CPKB',
  },
];

export const PRODUCT_RECOVERY_STATUS_LABELS: Record<DeviationProductRecoveryStatus, string> = {
  PENDING: 'Menunggu Rencana Recovery',
  NOT_REQUIRED: 'Tidak Perlu Recovery',
  IN_PROGRESS: 'Proses Recovery Berjalan',
  RELEASED: 'Product Recovery Selesai & Layak Rilis',
  REJECTED: 'Recovery Gagal / Ditolak',
};

export const DEVIATION_EVIDENCE_ROLE_LABELS: Record<DeviationEvidenceRole, string> = {
  FIELD_PHOTO: 'Foto Kondisi Lapangan',
  CODING_OR_EQUIPMENT: 'Foto Batch / Mesin / Label',
  SUPPORTING_DOC: 'Dokumen Pendukung',
};

export const DEVIATION_DEPT_REVIEW_STATUS_LABELS: Record<DeviationDeptReviewStatus, string> = {
  PENDING: 'Menunggu Kajian',
  SUBMITTED: 'Menunggu Review QA',
  APPROVED: 'Disetujui QA',
  RETURNED: 'Perlu Revisi',
};

export interface DeviationReport {
  id: string;
  deviationNumber: string;
  schemaVersion?: number;
  title: string;
  category: DeviationCategory;
  severity: DeviationSeverity;
  department: string; // Initiating department
  targetDepartments: string[]; // Departments involved in review
  batchNumber?: string;
  materialCode?: string;
  materialName?: string;
  description: string;
  initiatorName: string;
  initiatorNik: string;
  status: DeviationStatus;
  impacts?: DepartmentImpact[];
  rootCause?: RootCauseAnalysis;
  capaActions?: CapaAction[];
  workflowData?: DeviationWorkflowData;
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  closedBy?: string;
}

export const DEVIATION_EDIT_ALLOWED_ROLES = new Set(['supervisor', 'manager', 'admin']);

export function isSupervisorOrAboveRole(role?: string): boolean {
  return DEVIATION_EDIT_ALLOWED_ROLES.has((role || '').trim().toLowerCase());
}

export const DEVIATION_DELETE_ALLOWED_ROLES = new Set(['manager', 'admin']);

export function isAdminOrManagerRole(role?: string): boolean {
  return DEVIATION_DELETE_ALLOWED_ROLES.has((role || '').trim().toLowerCase());
}

export function isDeviationV2(deviation: Pick<DeviationReport, 'schemaVersion' | 'workflowData'>): boolean {
  return (deviation.schemaVersion ?? 1) >= 2 || deviation.workflowData?.schemaVersion === 2;
}

export function createDefaultDeviationWorkflow(params?: {
  incidentDate?: string;
  immediateAction?: string;
  category?: DeviationCategory;
  severity?: DeviationSeverity;
  targetDepartments?: string[];
}): DeviationWorkflowData {
  const depts = params?.targetDepartments?.length ? params.targetDepartments : ['production', 'quality'];
  return {
    schemaVersion: 2,
    incidentDate: params?.incidentDate || new Date().toISOString().slice(0, 10),
    immediateAction: params?.immediateAction || '',
    evidenceFiles: [],
    qaTriage: {
      validated: false,
      verifiedCategory: params?.category || 'PRODUCTION',
      riskLevel: params?.severity || 'MINOR',
      triageNotes: '',
    },
    batchQuarantine: {
      required: false,
      executed: false,
    },
    productRecovery: {
      status: 'PENDING',
      recoveryMethod: '',
      bulkLotRef: '',
      actionPlan: '',
      retestResult: '',
      releaseDecisionNote: '',
      evidenceFiles: [],
    },
    deptReviews: depts.map((dept) => {
      const key = String(dept || '').trim().toLowerCase();
      return {
        department: key,
        departmentLabel: DEVIATION_DEPARTMENT_LABELS[key] || key.toUpperCase(),
        status: 'PENDING',
        hasImpact: false,
        impactDescription: '',
        evidenceFiles: [],
        revisionCount: 0,
      };
    }),
    effectiveness: {
      criteria: '',
      resultSummary: '',
    },
    timeline: [],
  };
}

export const DEVIATION_STATUS_LABELS: Record<DeviationStatus, string> = {
  DRAFT: 'Draft / Baru',
  REVIEW: 'Kajian Dept',
  CAPA: 'Proses CAPA',
  CLOSED: 'Selesai (Closed)',
};

export const DEVIATION_CATEGORY_LABELS: Record<DeviationCategory, string> = {
  MATERIAL: 'Bahan Baku / Kemas',
  PRODUCTION: 'Proses Produksi',
  EQUIPMENT: 'Mesin / Peralatan',
  PROCEDURE: 'SOP / Dokumen',
  ENVIRONMENT: 'Lingkungan / HVAC',
};

export const DEVIATION_DEPARTMENT_LABELS: Record<string, string> = {
  production: 'Produksi',
  warehouse: 'Gudang',
  quality: 'Quality (QC/QA)',
  engineering: 'Teknik',
  rnd: 'RnD',
  ppic: 'PPIC',
  procurement: 'Procurement',
  sales: 'Sales / Marketing',
};

export const DEVIATION_SEVERITY_SLA_DAYS: Record<DeviationSeverity, number> = {
  CRITICAL: 1,
  MAJOR: 3,
  MINOR: 5,
};

export function getDeviationDepartmentLabel(dept?: string): string {
  const key = (dept || '').trim().toLowerCase();
  return DEVIATION_DEPARTMENT_LABELS[key] || (dept ? dept.toUpperCase() : '-');
}

function toLocalDayUtcMs(dateInput: string | number | Date): number | null {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(d.getTime())) return null;
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Counts working days (Hari Kerja / HK: Senin–Jumat) elapsed after start date up to end date.
 */
export function countWorkingDaysElapsed(
  startDateInput: string | number | Date,
  endDateInput: string | number | Date = Date.now()
): number {
  const startDayMs = toLocalDayUtcMs(startDateInput);
  const endDayMs = toLocalDayUtcMs(endDateInput);
  if (startDayMs === null || endDayMs === null || endDayMs <= startDayMs) return 0;

  const diffDays = Math.round((endDayMs - startDayMs) / 86400000);
  const fullWeeks = Math.floor(diffDays / 7);
  let workingDays = fullWeeks * 5;
  const remDays = diffDays % 7;

  for (let i = 1; i <= remDays; i += 1) {
    const dow = new Date(startDayMs + i * 86400000).getUTCDay();
    if (dow !== 0 && dow !== 6) {
      workingDays += 1;
    }
  }
  return workingDays;
}

export function getDeviationAgeDays(deviation: Pick<DeviationReport, 'createdAt' | 'closedAt' | 'status'>): number {
  const endSource =
    deviation.status === 'CLOSED' && deviation.closedAt && !Number.isNaN(new Date(deviation.closedAt).getTime())
      ? deviation.closedAt
      : Date.now();
  return countWorkingDaysElapsed(deviation.createdAt, endSource);
}

export function getDeviationSlaDays(severity: DeviationSeverity): number {
  return DEVIATION_SEVERITY_SLA_DAYS[severity] ?? 5;
}

export function getDeviationSlaOverdueDays(
  deviation: Pick<DeviationReport, 'createdAt' | 'closedAt' | 'status' | 'severity'>
): number {
  if (deviation.status === 'CLOSED') return 0;
  const age = getDeviationAgeDays(deviation);
  const sla = getDeviationSlaDays(deviation.severity);
  return age > sla ? age - sla : 0;
}

export function isDepartmentImpactCompleted(impact?: DepartmentImpact): boolean {
  if (!impact) return false;
  return Boolean((impact.reviewedBy && impact.reviewedBy.trim()) || (impact.impactDescription && impact.impactDescription.trim()));
}

export function getDeviationReviewProgress(deviation: Pick<DeviationReport, 'targetDepartments' | 'impacts'>): {
  targetDepartments: string[];
  completedDepartments: string[];
  pendingDepartments: string[];
  completedCount: number;
  totalCount: number;
  isAllReviewed: boolean;
} {
  const normalizedSet = new Set<string>();
  const rawTargets = Array.isArray(deviation.targetDepartments) && deviation.targetDepartments.length > 0
    ? deviation.targetDepartments
    : ['production', 'quality'];

  rawTargets.forEach((d) => {
    const key = String(d || '').trim().toLowerCase();
    if (key) normalizedSet.add(key);
  });

  const completedMap = new Map<string, DepartmentImpact>();
  (Array.isArray(deviation.impacts) ? deviation.impacts : []).forEach((imp) => {
    const key = String(imp?.department || '').trim().toLowerCase();
    if (!key) return;
    if (isDepartmentImpactCompleted(imp)) {
      normalizedSet.add(key);
      completedMap.set(key, imp);
    }
  });

  const targetDepartments = Array.from(normalizedSet);
  const completedDepartments = targetDepartments.filter((dept) => completedMap.has(dept));
  const pendingDepartments = targetDepartments.filter((dept) => !completedMap.has(dept));

  return {
    targetDepartments,
    completedDepartments,
    pendingDepartments,
    completedCount: completedDepartments.length,
    totalCount: targetDepartments.length,
    isAllReviewed: targetDepartments.length > 0 && pendingDepartments.length === 0,
  };
}
