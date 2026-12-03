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

export interface DeviationReport {
  id: string;
  deviationNumber: string;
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
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
  closedBy?: string;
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
