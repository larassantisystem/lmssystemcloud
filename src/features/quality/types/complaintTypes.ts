import { RootCauseAnalysis } from './deviationTypes';

export type ComplaintSourceType = 'MAKLON_B2B' | 'CONSUMER_RETAIL' | 'ADVERSE_EVENT';
export type ComplaintSeverity = 'MINOR' | 'MAJOR' | 'CRITICAL';
export type ComplaintStatus =
  | 'OPEN'
  | 'LAB_INVESTIGATION'
  | 'CROSS_DEPT_REVIEW'
  | 'WAITING_QM_APPROVAL'
  | 'CLOSED'
  | 'REJECTED';

export type ComplaintValidityDecision =
  | 'PENDING'
  | 'VALID_QUALITY'
  | 'VALID_PACKAGING_LOGISTICS'
  | 'INVALID_EXTERNAL';

export type ComplaintCustomerResolution =
  | 'PENDING'
  | 'REPLACEMENT'
  | 'REWORK'
  | 'CREDIT_NOTE'
  | 'TECHNICAL_LETTER'
  | 'BATCH_RECALL';

export interface ComplaintAdverseEventInfo {
  symptoms: string;
  onsetDuration: string;
  usageFrequency?: string;
  medicalAttentionRequired: boolean;
  medicalNotes?: string;
  bpomCosmetovigilanceRequired: boolean;
  bpomReportNumber?: string;
}

export interface ComplaintEvidenceFile {
  fileId: string;
  fileName: string;
  mimeType: string;
  previewUrl: string;
  webViewLink?: string;
  evidenceRole: 'CUSTOMER_PROOF' | 'RETURNED_SAMPLE' | 'LAB_RETEST' | 'OTHER';
  uploadedAt: string;
  uploadedBy: string;
}

export interface ComparativeLabParameter {
  id: string;
  parameterName: string;
  unit?: string;
  initialSpecValue: string;
  retainedSampleResult: string;
  returnedSampleResult: string;
  isOosRetained: boolean;
  isOosReturned: boolean;
  notes?: string;
}

export interface Fishbone5MData {
  primaryFactor: 'MAN' | 'MACHINE' | 'MATERIAL' | 'METHOD' | 'ENVIRONMENT';
  man: string;
  machine: string;
  material: string;
  method: string;
  environment: string;
}

export interface CrossDeptReviewItem {
  id: string;
  department: 'production' | 'warehouse' | 'rnd';
  departmentLabel: string;
  status: 'PENDING' | 'COMPLETED';
  requestedBy: string;
  requestedAt: string;
  questionPrompt: string;
  responseNotes?: string;
  respondedByName?: string;
  respondedByNik?: string;
  respondedAt?: string;
}

export interface BatchAuditSummary {
  ipcBulkNo?: string;
  ipcBulkStatus?: string;
  ipcFinishedStatus?: string;
  reworkDetected?: boolean;
  reworkBatchNo?: string;
  retainedSampleRack?: string;
  retainedSampleQty?: string;
  retainedSampleStatus?: string;
  retainedSampleExpiry?: string;
  bmrAuditNotes?: string;
  verifiedBy?: string;
  verifiedAt?: string;
}

export interface ComplaintInvestigationData {
  batchAudit: BatchAuditSummary;
  returnedSampleReceived: boolean;
  returnedSampleReceivedAt?: string;
  returnedSampleCondition?: string;
  comparativeParameters: ComparativeLabParameter[];
  labConclusion: string;
  labAnalystName?: string;
  labTestedAt?: string;
  rootCauseFiveWhys: RootCauseAnalysis;
  fishbone5M: Fishbone5MData;
  technicalSummary: string;
  departmentReviews: CrossDeptReviewItem[];
}

export interface ComplaintBatchActions {
  quarantineTriggered: boolean;
  quarantineLotRef?: string;
  quarantineQtyNote?: string;
  quarantineBy?: string;
  quarantineAt?: string;
  recallActivated: boolean;
  recallScope?: string;
  recallUnitsTotal?: number;
  recallUnitsRecovered?: number;
  recallNoticeDate?: string;
  recallNotes?: string;
}

export interface ComplaintTimelineEvent {
  id: string;
  timestamp: string;
  actorName: string;
  actorNik: string;
  actorDepartment: string;
  actionTitle: string;
  detail: string;
  stage: 'REGISTRATION' | 'BATCH_AUDIT' | 'LAB_TEST' | 'RCA_REVIEW' | 'BATCH_ACTION' | 'QM_APPROVAL' | 'PDF_ARCHIVE';
}

export interface QualityComplaintRecord {
  id: string;
  complaintNumber: string;
  sourceType: ComplaintSourceType;
  severity: ComplaintSeverity;
  status: ComplaintStatus;
  reporterName: string;
  reporterContact?: string;
  customerCompany?: string;
  salesChannel?: string;
  productId?: string;
  productCode?: string;
  productName: string;
  batchNumber: string;
  mfgDate?: string;
  expDate?: string;
  affectedQty: number;
  affectedUnit: string;
  complaintCategory: string;
  complaintDescription: string;
  adverseEvent?: ComplaintAdverseEventInfo;
  evidenceFiles: ComplaintEvidenceFile[];
  investigation: ComplaintInvestigationData;
  validityDecision: ComplaintValidityDecision;
  customerResolution: ComplaintCustomerResolution;
  resolutionNotes?: string;
  batchActions: ComplaintBatchActions;
  linkedIpcRef?: string;
  linkedRetainedId?: string;
  linkedDeviationId?: string;
  linkedDeviationNumber?: string;
  pdfDriveFileId?: string;
  pdfDriveUrl?: string;
  slaDueAt: string;
  timeline: ComplaintTimelineEvent[];
  createdByNik: string;
  createdByName: string;
  investigatedByNik?: string;
  investigatedByName?: string;
  approvedByNik?: string;
  approvedByName?: string;
  closedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const COMPLAINT_SOURCE_LABELS: Record<ComplaintSourceType, string> = {
  MAKLON_B2B: 'Maklon / B2B Client',
  CONSUMER_RETAIL: 'Konsumen Akhir',
  ADVERSE_EVENT: 'Efek Samping (KTD CPKB)',
};

export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  OPEN: 'Baru (Open)',
  LAB_INVESTIGATION: 'Investigasi Lab',
  CROSS_DEPT_REVIEW: 'Review Lintas Divisi',
  WAITING_QM_APPROVAL: 'Menunggu Approval QM',
  CLOSED: 'Selesai (Closed)',
  REJECTED: 'Ditutup / Tidak Valid',
};

export const COMPLAINT_SEVERITY_LABELS: Record<ComplaintSeverity, string> = {
  MINOR: 'Minor (7 Hari)',
  MAJOR: 'Major (3 Hari)',
  CRITICAL: 'Critical / KTD (24 Jam)',
};

export const COMPLAINT_VALIDITY_LABELS: Record<ComplaintValidityDecision, string> = {
  PENDING: 'Belum Diputuskan',
  VALID_QUALITY: 'Valid — Cacat Mutu / Proses Manufaktur',
  VALID_PACKAGING_LOGISTICS: 'Valid — Cacat Kemasan / Pengiriman',
  INVALID_EXTERNAL: 'Tidak Valid — Faktor Penyimpanan / Pemakaian Eksternal',
};

export const COMPLAINT_RESOLUTION_LABELS: Record<ComplaintCustomerResolution, string> = {
  PENDING: 'Menunggu Keputusan',
  REPLACEMENT: 'Penggantian Produk (Replacement)',
  REWORK: 'Sortir / Rework Terkontrol',
  CREDIT_NOTE: 'Credit Note / Pengembalian Dana',
  TECHNICAL_LETTER: 'Surat Klarifikasi Teknis Resmi',
  BATCH_RECALL: 'Penarikan Produk (Batch Recall)',
};

export const COMPLAINT_CATEGORIES = [
  'Perubahan Warna / Aroma',
  'Tekstur Memisah / Tidak Homogen',
  'Kebocoran Kemasan / Segel Rusak',
  'Volume / Bobot Netto Kurang',
  'Salah Label / Batch / Kedaluwarsa',
  'Kontaminasi Benda Asing / Jamur',
  'Reaksi Iritasi / Efek Samping Kulit (KTD)',
  'Lainnya',
] as const;

export function createDefaultComparativeParameters(): ComparativeLabParameter[] {
  return [
    {
      id: 'cmp-param-1',
      parameterName: 'Organoleptik (Warna & Penampakan)',
      unit: '-',
      initialSpecValue: 'Homogen, warna sesuai standar',
      retainedSampleResult: '',
      returnedSampleResult: '',
      isOosRetained: false,
      isOosReturned: false,
    },
    {
      id: 'cmp-param-2',
      parameterName: 'Aroma / Bau',
      unit: '-',
      initialSpecValue: 'Khas parfum standar, tidak tengik',
      retainedSampleResult: '',
      returnedSampleResult: '',
      isOosRetained: false,
      isOosReturned: false,
    },
    {
      id: 'cmp-param-3',
      parameterName: 'Derajat Keasaman (pH)',
      unit: 'pH',
      initialSpecValue: '5.50 - 6.50',
      retainedSampleResult: '',
      returnedSampleResult: '',
      isOosRetained: false,
      isOosReturned: false,
    },
    {
      id: 'cmp-param-4',
      parameterName: 'Viskositas',
      unit: 'cPs',
      initialSpecValue: 'Sesuai standar bulk/produk',
      retainedSampleResult: '',
      returnedSampleResult: '',
      isOosRetained: false,
      isOosReturned: false,
    },
    {
      id: 'cmp-param-5',
      parameterName: 'Integritas Kemasan, Segel & Kebocoran',
      unit: '-',
      initialSpecValue: 'Rapat, tidak bocor, label terbaca',
      retainedSampleResult: '',
      returnedSampleResult: '',
      isOosRetained: false,
      isOosReturned: false,
    },
    {
      id: 'cmp-param-6',
      parameterName: 'Cemaran Mikrobiologi (ALT / AKK)',
      unit: 'CFU/g',
      initialSpecValue: 'Negatif / Memenuhi batas BPOM',
      retainedSampleResult: '',
      returnedSampleResult: '',
      isOosRetained: false,
      isOosReturned: false,
    },
  ];
}

export function createDefaultInvestigation(batchNumber: string, productName: string): ComplaintInvestigationData {
  return {
    batchAudit: {
      bmrAuditNotes: '',
    },
    returnedSampleReceived: false,
    returnedSampleCondition: '',
    comparativeParameters: createDefaultComparativeParameters(),
    labConclusion: '',
    rootCauseFiveWhys: {
      method: '5_WHYS',
      category: 'METHOD',
      problemStatement: `Keluhan pada produk ${productName} (Batch ${batchNumber})`,
      why1: '',
      why2: '',
      why3: '',
      why4: '',
      why5: '',
      summary: '',
    },
    fishbone5M: {
      primaryFactor: 'METHOD',
      man: '',
      machine: '',
      material: '',
      method: '',
      environment: '',
    },
    technicalSummary: '',
    departmentReviews: [],
  };
}

export function computeSlaDueAt(severity: ComplaintSeverity, fromDate = new Date()): string {
  const target = new Date(fromDate.getTime());
  if (severity === 'CRITICAL') {
    target.setHours(target.getHours() + 24);
  } else if (severity === 'MAJOR') {
    target.setDate(target.getDate() + 3);
  } else {
    target.setDate(target.getDate() + 7);
  }
  return target.toISOString();
}

export function isComplaintOverdue(complaint: Pick<QualityComplaintRecord, 'status' | 'slaDueAt'>): boolean {
  if (complaint.status === 'CLOSED' || complaint.status === 'REJECTED') return false;
  if (!complaint.slaDueAt) return false;
  const due = new Date(complaint.slaDueAt).getTime();
  return Number.isFinite(due) && Date.now() > due;
}
