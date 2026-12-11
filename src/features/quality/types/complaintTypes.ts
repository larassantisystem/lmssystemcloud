import { RootCauseAnalysis } from './deviationTypes';

export type ComplaintCustomerType = 'DISTRIBUTOR' | 'RESELLER' | 'END_USER';
export type ComplaintChannel = 'WHATSAPP' | 'EMAIL' | 'TELEPON' | 'SALES' | 'LAINNYA';
export type ComplaintSourceType = 'MAKLON_B2B' | 'CONSUMER_RETAIL' | 'ADVERSE_EVENT';
export type ComplaintSeverity = 'MINOR' | 'MAJOR' | 'CRITICAL';

export type ComplaintStatus =
  | 'NEW_COMPLAINT'
  | 'QA_ASSESSMENT'
  | 'CONTAINMENT'
  | 'INVESTIGATION'
  | 'ROOT_CAUSE_CAPA'
  | 'CAPA_IMPLEMENTATION'
  | 'EFFECTIVENESS_VERIFICATION'
  | 'CLOSED'
  | 'REJECTED';

export type InvestigationTaskStatus =
  | 'ASSIGNED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'APPROVED'
  | 'RETURNED';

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

export type ComplaintEvidenceRole =
  | 'PRODUCT_PHOTO'
  | 'VIDEO'
  | 'PACKAGING_PHOTO'
  | 'CODING_PHOTO'
  | 'SUPPORTING_DOC'
  | 'INVESTIGATION_EVIDENCE'
  | 'CUSTOMER_PROOF'
  | 'RETURNED_SAMPLE'
  | 'LAB_RETEST'
  | 'OTHER';

export interface ComplaintEvidenceFile {
  fileId: string;
  fileName: string;
  mimeType: string;
  previewUrl: string;
  webViewLink?: string;
  evidenceRole: ComplaintEvidenceRole;
  uploadedAt: string;
  uploadedBy: string;
  taskId?: string;
}

export interface ComplaintBatchItem {
  id: string;
  batchNumber: string;
  productionDate?: string;
  expiredDate?: string;
  quantityComplained: number;
  unit: string;
  quantityDistributed?: number;
  linkedIpcNo?: string;
  linkedIpcStatus?: string;
  linkedRetainedRack?: string;
  linkedRetainedStatus?: string;
}

export interface ComplaintAdverseEventInfo {
  symptoms: string;
  onsetDuration: string;
  usageFrequency?: string;
  medicalAttentionRequired: boolean;
  medicalNotes?: string;
  bpomCosmetovigilanceRequired: boolean;
  bpomReportNumber?: string;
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

export type InvestigationDepartment =
  | 'quality'
  | 'production'
  | 'warehouse'
  | 'rnd'
  | 'ppic'
  | 'procurement'
  | 'sales';

export interface InvestigationTaskItem {
  id: string;
  department: InvestigationDepartment;
  departmentLabel: string;
  title: string;
  instruction: string;
  dueDate?: string;
  status: InvestigationTaskStatus;
  assignedByName: string;
  assignedByNik?: string;
  assignedAt: string;
  findings?: string;
  evidenceFiles: ComplaintEvidenceFile[];
  submittedByName?: string;
  submittedByNik?: string;
  submittedAt?: string;
  qaReviewerName?: string;
  qaReviewedAt?: string;
  qaReviewNote?: string;
  revisionCount: number;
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

export interface QaAssessmentData {
  infoValidated: boolean;
  verifiedCategory: string;
  riskLevel: ComplaintSeverity;
  isAdverseEvent: boolean;
  assessmentNotes: string;
  assessedByName?: string;
  assessedByNik?: string;
  assessedAt?: string;
}

export interface ContainmentData {
  containmentRequired: boolean;
  containmentActionPlan: string;
  coordinationNotes: string;
  warehouseHoldExecuted: boolean;
  coordinatedByName?: string;
  coordinatedAt?: string;
}

export interface EffectivenessVerificationData {
  criteria: string;
  evaluationResult: string;
  isEffective: boolean | null;
  verifiedByName?: string;
  verifiedByNik?: string;
  verifiedAt?: string;
}

export interface CustomerResponseData {
  responseMethod: 'EMAIL' | 'WHATSAPP' | 'SURAT_RESMI' | 'MEETING' | 'LAINNYA';
  responseDate?: string;
  responseSummary: string;
  customerSatisfactionConfirmed: boolean;
  responsePdfDriveFileId?: string;
  responsePdfDriveUrl?: string;
  finalApproverName?: string;
  finalApproverNik?: string;
  finalApprovedAt?: string;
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
  schemaVersion: 2;
  // Tab 1 extra metadata
  receivedDate: string;
  customerName: string;
  customerType: ComplaintCustomerType;
  contactPerson: string;
  phoneOrEmail: string;
  complaintChannel: ComplaintChannel;
  // Tab 2 multi-batch
  affectedBatches: ComplaintBatchItem[];
  // Tab 3 physical sample
  physicalSampleReceived: boolean;
  physicalSampleReceivedDate?: string;
  physicalSampleCondition?: string;
  // Stage 2..10 structured workflow payloads
  qaAssessment: QaAssessmentData;
  containment: ContainmentData;
  investigationTasks: InvestigationTaskItem[];
  effectivenessVerification: EffectivenessVerificationData;
  customerResponse: CustomerResponseData;
  // Lab & RCA tools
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
  stage:
    | 'NEW_COMPLAINT'
    | 'QA_ASSESSMENT'
    | 'CONTAINMENT'
    | 'INVESTIGATION'
    | 'ROOT_CAUSE_CAPA'
    | 'EFFECTIVENESS'
    | 'CLOSURE'
    | 'REGISTRATION'
    | 'BATCH_AUDIT'
    | 'LAB_TEST'
    | 'RCA_REVIEW'
    | 'BATCH_ACTION'
    | 'QM_APPROVAL'
    | 'PDF_ARCHIVE';
}

export interface QualityComplaintRecord {
  id: string;
  complaintNumber: string;
  schemaVersion: number;
  sourceType: ComplaintSourceType;
  severity: ComplaintSeverity;
  status: ComplaintStatus;
  // Customer & Reporter
  receivedDate: string;
  customerName: string;
  customerType: ComplaintCustomerType;
  contactPerson: string;
  phoneOrEmail: string;
  complaintChannel: ComplaintChannel;
  reporterName: string;
  reporterContact?: string;
  customerCompany?: string;
  salesChannel?: string;
  // Product & Multi-batch
  productId?: string;
  productCode?: string;
  productName: string;
  batchNumber: string;
  affectedBatches: ComplaintBatchItem[];
  mfgDate?: string;
  expDate?: string;
  affectedQty: number;
  affectedUnit: string;
  complaintCategory: string;
  complaintDescription: string;
  // Evidence & Physical sample
  physicalSampleReceived: boolean;
  physicalSampleReceivedDate?: string;
  adverseEvent?: ComplaintAdverseEventInfo;
  evidenceFiles: ComplaintEvidenceFile[];
  // Full 10-stage data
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

export const COMPLAINT_CUSTOMER_TYPE_LABELS: Record<ComplaintCustomerType, string> = {
  DISTRIBUTOR: 'Distributor',
  RESELLER: 'Reseller',
  END_USER: 'End User',
};

export const COMPLAINT_CHANNEL_LABELS: Record<ComplaintChannel, string> = {
  WHATSAPP: 'WhatsApp',
  EMAIL: 'Email',
  TELEPON: 'Telepon',
  SALES: 'Sales',
  LAINNYA: 'Lainnya',
};

export const COMPLAINT_SOURCE_LABELS: Record<ComplaintSourceType, string> = {
  MAKLON_B2B: 'Maklon / B2B Client',
  CONSUMER_RETAIL: 'Konsumen Akhir',
  ADVERSE_EVENT: 'Efek Samping (KTD CPKB)',
};

export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  NEW_COMPLAINT: 'New Complaint',
  QA_ASSESSMENT: 'QA Assessment',
  CONTAINMENT: 'Containment',
  INVESTIGATION: 'Investigation',
  ROOT_CAUSE_CAPA: 'Root Cause & CAPA',
  CAPA_IMPLEMENTATION: 'CAPA Implementation',
  EFFECTIVENESS_VERIFICATION: 'Effectiveness Verification',
  CLOSED: 'Closed',
  REJECTED: 'Rejected / Tidak Valid',
};

export const INVESTIGATION_TASK_STATUS_LABELS: Record<InvestigationTaskStatus, string> = {
  ASSIGNED: 'Ditugaskan',
  IN_PROGRESS: 'Sedang Diperiksa',
  SUBMITTED: 'Menunggu Review QA',
  APPROVED: 'Disetujui QA',
  RETURNED: 'Dikembalikan QA',
};

export const INVESTIGATION_DEPARTMENT_LABELS: Record<InvestigationDepartment, string> = {
  quality: 'QC / Quality Lab',
  production: 'Produksi',
  warehouse: 'Gudang / Warehouse',
  rnd: 'RnD / Formulasi',
  ppic: 'PPIC',
  procurement: 'Procurement',
  sales: 'Sales & CS',
};

export const COMPLAINT_EVIDENCE_ROLE_LABELS: Record<ComplaintEvidenceRole, string> = {
  PRODUCT_PHOTO: 'Foto Produk',
  VIDEO: 'Video',
  PACKAGING_PHOTO: 'Foto Kemasan',
  CODING_PHOTO: 'Foto Coding / Batch',
  SUPPORTING_DOC: 'Dokumen Pendukung',
  INVESTIGATION_EVIDENCE: 'Bukti Investigasi Dept',
  CUSTOMER_PROOF: 'Bukti Pelanggan',
  RETURNED_SAMPLE: 'Sampel Retur',
  LAB_RETEST: 'Uji Ulang Lab',
  OTHER: 'Lainnya',
};

export const COMPLAINT_SEVERITY_LABELS: Record<ComplaintSeverity, string> = {
  MINOR: 'Minor / Rendah (SLA 7 Hari)',
  MAJOR: 'Major / Menengah (SLA 3 Hari)',
  CRITICAL: 'Critical / Kritis KTD (SLA 24 Jam)',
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

export const TEN_STEP_DEFINITIONS: ReadonlyArray<{
  step: number;
  key: string;
  title: string;
  actor: string;
  description: string;
}> = [
  {
    step: 1,
    key: 'NEW_COMPLAINT',
    title: 'New Complaint',
    actor: 'Sales / CS / QA',
    description: 'Registrasi pelanggan, produk multi-batch, dan bukti awal keluhan.',
  },
  {
    step: 2,
    key: 'QA_ASSESSMENT',
    title: 'QA Assessment',
    actor: 'QA',
    description: 'Validasi informasi, penentuan kategori mutu, dan tingkat risiko.',
  },
  {
    step: 3,
    key: 'CONTAINMENT',
    title: 'Containment',
    actor: 'QA & Gudang',
    description: 'Penentuan kebutuhan pengamanan, karantina stok batch, dan koordinasi recall.',
  },
  {
    step: 4,
    key: 'INVESTIGATION_ASSIGNMENT',
    title: 'Investigation Assignment',
    actor: 'QA',
    description: 'Pemberian multi-tugas investigasi kepada departemen terkait.',
  },
  {
    step: 5,
    key: 'INVESTIGATION_SUBMISSION',
    title: 'Investigation Submission',
    actor: 'Departemen Terkait',
    description: 'Pengisian hasil pemeriksaan masing-masing departemen dan unggah bukti.',
  },
  {
    step: 6,
    key: 'QA_INVESTIGATION_REVIEW',
    title: 'QA Investigation Review',
    actor: 'QA',
    description: 'Evaluasi bukti dan persetujuan atau pengembalian hasil investigasi.',
  },
  {
    step: 7,
    key: 'ROOT_CAUSE_CAPA',
    title: 'Root Cause & CAPA',
    actor: 'QA & Dept Terkait',
    description: 'RCA bertingkat (Fishbone 5M, investigasi penyebab, Why dinamis) & rencana CAPA.',
  },
  {
    step: 8,
    key: 'CAPA_IMPLEMENTATION',
    title: 'CAPA Implementation',
    actor: 'PIC Departemen',
    description: 'Pelaksanaan tindakan CAPA sesuai PIC dan target waktu.',
  },
  {
    step: 9,
    key: 'EFFECTIVENESS_VERIFICATION',
    title: 'Effectiveness Verification',
    actor: 'QA',
    description: 'Evaluasi efektivitas tindakan berdasarkan kriteria keberhasilan.',
  },
  {
    step: 10,
    key: 'CUSTOMER_RESPONSE_CLOSURE',
    title: 'Customer Response & Closure',
    actor: 'QA / QM & CS',
    description: 'Penyampaian tanggapan pelanggan, PDF resmi, persetujuan akhir, dan penutupan.',
  },
];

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

export function createDefaultInvestigation(
  batchNumber: string,
  productName: string,
  overrides?: Partial<ComplaintInvestigationData>
): ComplaintInvestigationData {
  return {
    schemaVersion: 2,
    receivedDate: new Date().toISOString().slice(0, 10),
    customerName: '',
    customerType: 'DISTRIBUTOR',
    contactPerson: '',
    phoneOrEmail: '',
    complaintChannel: 'WHATSAPP',
    affectedBatches: [],
    physicalSampleReceived: false,
    qaAssessment: {
      infoValidated: false,
      verifiedCategory: '',
      riskLevel: 'MAJOR',
      isAdverseEvent: false,
      assessmentNotes: '',
    },
    containment: {
      containmentRequired: false,
      containmentActionPlan: '',
      coordinationNotes: '',
      warehouseHoldExecuted: false,
    },
    investigationTasks: [],
    effectivenessVerification: {
      criteria: '',
      evaluationResult: '',
      isEffective: null,
    },
    customerResponse: {
      responseMethod: 'EMAIL',
      responseSummary: '',
      customerSatisfactionConfirmed: false,
    },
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
    ...overrides,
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

export function isComplaintOverdue(
  complaint: Pick<QualityComplaintRecord, 'status' | 'slaDueAt'>
): boolean {
  if (complaint.status === 'CLOSED' || complaint.status === 'REJECTED') return false;
  if (!complaint.slaDueAt) return false;
  const due = new Date(complaint.slaDueAt).getTime();
  return Number.isFinite(due) && Date.now() > due;
}
