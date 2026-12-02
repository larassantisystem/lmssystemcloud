import { UserProfile } from '../../../types';
import { isQualityManager } from '../../../core/auth/permissionGuard';

export type CapaSourceType = 'DEVIATION' | 'COMPLAINT' | 'DIRECT';
export type CapaActionType = 'CORRECTIVE' | 'PREVENTIVE';
export type CapaActionStatus = 'OPEN' | 'IN_PROGRESS' | 'COMPLETED' | 'VERIFIED';
export type CapaSeverity = 'MINOR' | 'MAJOR' | 'CRITICAL';

export interface CapaEvidenceFile {
  fileId: string;
  fileName: string;
  mimeType: string;
  previewUrl: string;
  webViewLink?: string;
  uploadedAt: string;
  uploadedBy: string;
  notes?: string;
}

export interface CapaActionRecord {
  id: string;
  capaNumber: string;
  sourceType: CapaSourceType;
  sourceId?: string;
  sourceNumber?: string;
  sourceTitle?: string;
  actionType: CapaActionType;
  severity: CapaSeverity;
  title: string;
  description: string;
  rootCauseSummary?: string;
  department: string;
  assigneeNik: string;
  assigneeName: string;
  dueDate: string; // YYYY-MM-DD
  status: CapaActionStatus;
  progressNotes?: string;
  completionNotes?: string;
  evidenceFiles: CapaEvidenceFile[];
  rejectionReason?: string;
  revisionCount: number;
  effectivenessNotes?: string;
  verifiedByNik?: string;
  verifiedByName?: string;
  verifiedAt?: string;
  completedAt?: string;
  createdByNik: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface CapaClosureEligibility {
  canClose: boolean;
  totalCount: number;
  verifiedCount: number;
  pendingCount: number;
  pendingCapas: CapaActionRecord[];
  reason?: string;
}

export const CAPA_SOURCE_LABELS: Record<CapaSourceType, string> = {
  DEVIATION: 'Deviasi Mutu',
  COMPLAINT: 'Keluhan Pelanggan',
  DIRECT: 'Inisiatif / Audit QA',
};

export const CAPA_ACTION_TYPE_LABELS: Record<CapaActionType, string> = {
  CORRECTIVE: 'Corrective Action',
  PREVENTIVE: 'Preventive Action',
};

export const CAPA_STATUS_LABELS: Record<CapaActionStatus, string> = {
  OPEN: 'Belum Dimulai',
  IN_PROGRESS: 'Sedang Dikerjakan',
  COMPLETED: 'Menunggu Verifikasi QA',
  VERIFIED: 'Terverifikasi & Tutup',
};

export const CAPA_DEPARTMENT_LABELS: Record<string, string> = {
  quality: 'Quality (QA/QC)',
  production: 'Produksi',
  warehouse: 'Gudang / Warehouse',
  rnd: 'RnD / Formulasi',
  ppic: 'PPIC',
  procurement: 'Procurement',
  sales: 'Sales & Marketing',
  management: 'Management',
  admin: 'Admin Sistem',
};

export function getCapaOverdueDays(
  capa: Pick<CapaActionRecord, 'dueDate' | 'status'>,
  nowDate: Date = new Date()
): number {
  if (!capa.dueDate || capa.status === 'VERIFIED') return 0;
  const due = new Date(`${capa.dueDate.slice(0, 10)}T23:59:59`);
  if (Number.isNaN(due.getTime())) return 0;
  const diffMs = nowDate.getTime() - due.getTime();
  if (diffMs <= 0) return 0;
  return Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
}

export function isCapaOverdue(
  capa: Pick<CapaActionRecord, 'dueDate' | 'status'>,
  nowDate: Date = new Date()
): boolean {
  return getCapaOverdueDays(capa, nowDate) > 0;
}

export function canUserWorkOnCapa(
  user: Pick<UserProfile, 'nik' | 'role' | 'department'> | { nik: string; role: string; department?: string } | null | undefined,
  capa: Pick<CapaActionRecord, 'assigneeNik' | 'department'>
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.department === 'quality') return true;
  if (user.nik && capa.assigneeNik && user.nik.toLowerCase() === capa.assigneeNik.toLowerCase()) {
    return true;
  }
  if (user.department && capa.department && user.department === capa.department) {
    return true;
  }
  return false;
}

export function canUserVerifyCapa(
  user: Partial<UserProfile> | { nik?: string; role?: string; department?: string; position?: string; jobTitle?: string; job_title?: string; jabatan?: string } | null | undefined
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.department === 'quality') return true;
  if (isQualityManager(user as UserProfile)) return true;
  return false;
}
