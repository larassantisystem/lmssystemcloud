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

export interface RootCauseAnalysis {
  method: '5_WHYS' | 'FISHBONE' | 'GENERAL';
  category: 'MAN' | 'MACHINE' | 'MATERIAL' | 'METHOD' | 'ENVIRONMENT';
  problemStatement: string;
  why1?: string;
  why2?: string;
  why3?: string;
  why4?: string;
  why5?: string;
  fishbone5M?: {
    primaryFactor: 'MAN' | 'MACHINE' | 'MATERIAL' | 'METHOD' | 'ENVIRONMENT';
    man?: string;
    machine?: string;
    material?: string;
    method?: string;
    environment?: string;
  };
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
    key: 'DEPT_REVIEW',
    title: 'Kajian Dampak Lintas Departemen',
    subtitle: 'Pengisian dampak oleh departemen terkait & review kelayakan oleh QA',
  },
  {
    step: 4,
    key: 'ROOT_CAUSE_CAPA',
    title: 'Analisa Root Cause & Penetapan CAPA',
    subtitle: 'Asisten AI RCA, 5-Why / Fishbone 5M, & pembuatan CA/PA terpusat',
  },
  {
    step: 5,
    key: 'CAPA_IMPLEMENTATION',
    title: 'Pelaksanaan CAPA',
    subtitle: 'Tautan langsung per nomor CA/PA menuju menu Kontrol CAPA',
  },
  {
    step: 6,
    key: 'EFFECTIVENESS_CLOSURE',
    title: 'Verifikasi Efektivitas & Penutupan',
    subtitle: 'Evaluasi efektivitas QA/QM, penutupan laporan, & ekspor PDF CPKB',
  },
];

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
  CRITICAL: 3,
  MAJOR: 7,
  MINOR: 14,
};

export function getDeviationDepartmentLabel(dept?: string): string {
  const key = (dept || '').trim().toLowerCase();
  return DEVIATION_DEPARTMENT_LABELS[key] || (dept ? dept.toUpperCase() : '-');
}

export function getDeviationAgeDays(deviation: Pick<DeviationReport, 'createdAt' | 'closedAt' | 'status'>): number {
  const startMs = new Date(deviation.createdAt).getTime();
  if (Number.isNaN(startMs)) return 0;
  const endMs =
    deviation.status === 'CLOSED' && deviation.closedAt && !Number.isNaN(new Date(deviation.closedAt).getTime())
      ? new Date(deviation.closedAt).getTime()
      : Date.now();
  return Math.max(0, Math.floor((endMs - startMs) / 86400000));
}

export function getDeviationSlaDays(severity: DeviationSeverity): number {
  return DEVIATION_SEVERITY_SLA_DAYS[severity] ?? 14;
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
