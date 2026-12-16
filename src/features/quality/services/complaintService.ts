import { supabase, isSupabaseConfigured } from '../../../core/auth/supabaseClient';
import {
  QualityComplaintRecord,
  ComplaintSourceType,
  ComplaintSeverity,
  ComplaintStatus,
  ComplaintCustomerType,
  ComplaintChannel,
  ComplaintBatchItem,
  ComplaintInvestigationData,
  ComplaintEvidenceFile,
  ComplaintTimelineEvent,
  ComplaintAdverseEventInfo,
  ComparativeLabParameter,
  InvestigationDepartment,
  InvestigationTaskItem,
  INVESTIGATION_DEPARTMENT_LABELS,
  createDefaultInvestigation,
  computeSlaDueAt,
  normalizeComplaintCategory,
  toMonthDayString,
} from '../types/complaintTypes';
import { deviationService } from './deviationService';
import { ipcBulkService } from './ipcBulkService';
import { productService } from '../../rnd/products/productService';
import { stockService } from '../../warehouse/stockService';
import { initialRetainedSamples } from '../utils/qcExtData';
import { departmentNotificationService } from '../../../core/notifications/departmentNotificationService';
import { DeviationCategory, isAdminOrManagerRole } from '../types/deviationTypes';

let inMemoryComplaints: QualityComplaintRecord[] = [];
let lastComplaintsFetchTime = 0;
const COMPLAINT_CACHE_TTL_MS = 30 * 1000;

function safeJsonParse<T>(raw: any, fallback: T): T {
  if (raw === null || raw === undefined || raw === '') return fallback;
  if (typeof raw === 'object') return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

function normalizeStatus(rawStatus: any): ComplaintStatus {
  const s = String(rawStatus || 'NEW_COMPLAINT').toUpperCase();
  const valid: ComplaintStatus[] = [
    'NEW_COMPLAINT',
    'QA_ASSESSMENT',
    'CONTAINMENT',
    'INITIAL_ANALYSIS',
    'INVESTIGATION',
    'ROOT_CAUSE_CAPA',
    'CAPA_IMPLEMENTATION',
    'EFFECTIVENESS_VERIFICATION',
    'CLOSED',
    'REJECTED',
  ];
  if (valid.includes(s as ComplaintStatus)) return s as ComplaintStatus;
  if (s === 'OPEN') return 'NEW_COMPLAINT';
  if (s === 'LAB_INVESTIGATION' || s === 'CROSS_DEPT_REVIEW') return 'INVESTIGATION';
  if (s === 'WAITING_QM_APPROVAL') return 'EFFECTIVENESS_VERIFICATION';
  return 'NEW_COMPLAINT';
}

function mapRowToComplaint(row: any): QualityComplaintRecord {
  const defaultInv = createDefaultInvestigation(row.batch_number || '-', row.product_name || 'Produk');
  const parsedInv = safeJsonParse<Partial<ComplaintInvestigationData>>(row.investigation_json, {});
  const schemaVersion = Number((parsedInv as any).schemaVersion || 1);

  const affectedBatches: ComplaintBatchItem[] = Array.isArray(parsedInv.affectedBatches)
    ? parsedInv.affectedBatches.map((b) => ({
        ...b,
        batchNumber: b.batchNumber ? String(b.batchNumber).trim() : '',
        expiredDate: b.expiredDate ? toMonthDayString(b.expiredDate) : undefined,
      }))
    : row.batch_number && row.batch_number !== '-'
    ? [
        {
          id: `batch-fallback-${row.id}`,
          batchNumber: row.batch_number,
          expiredDate: row.exp_date ? toMonthDayString(row.exp_date) : undefined,
          linkedIpcNo: row.linked_ipc_ref || undefined,
          linkedRetainedRack: row.linked_retained_id || undefined,
        },
      ]
    : [];

  const normalizedCat = normalizeComplaintCategory(row.complaint_category);

  const investigation: ComplaintInvestigationData = {
    ...defaultInv,
    ...parsedInv,
    schemaVersion: 2,
    receivedDate: parsedInv.receivedDate || (row.created_at ? String(row.created_at).slice(0, 10) : new Date().toISOString().slice(0, 10)),
    customerName: parsedInv.customerName || row.customer_company || row.reporter_name || '-',
    customerType: (parsedInv.customerType || 'DISTRIBUTOR') as ComplaintCustomerType,
    contactPerson: parsedInv.contactPerson || row.reporter_name || '-',
    phoneOrEmail: parsedInv.phoneOrEmail || row.reporter_contact || '',
    complaintChannel: (parsedInv.complaintChannel || 'WHATSAPP') as ComplaintChannel,
    affectedBatches,
    physicalSampleReceived: Boolean(parsedInv.physicalSampleReceived),
    physicalSampleReceivedDate: parsedInv.physicalSampleReceivedDate || undefined,
    physicalSampleCondition: parsedInv.physicalSampleCondition || undefined,
    qaAssessment: {
      ...defaultInv.qaAssessment,
      ...(parsedInv.qaAssessment || {}),
      verifiedCategory: normalizeComplaintCategory(parsedInv.qaAssessment?.verifiedCategory || normalizedCat),
      riskLevel: (parsedInv.qaAssessment?.riskLevel || row.severity || 'MAJOR') as ComplaintSeverity,
    },
    containment: {
      ...defaultInv.containment,
      ...(parsedInv.containment || {}),
    },
    initialAnalysis: {
      suspectedOrigin: 'BELUM_DIKETAHUI',
      preliminaryAnalysis: '',
      retainedSampleCheckSummary: '',
      recommendedInvestigationScope: '',
      ...(parsedInv.initialAnalysis || {}),
    },
    investigationTasks: Array.isArray(parsedInv.investigationTasks) ? parsedInv.investigationTasks : [],
    effectivenessVerification: {
      ...defaultInv.effectivenessVerification,
      ...(parsedInv.effectivenessVerification || {}),
    },
    customerResponse: {
      ...defaultInv.customerResponse,
      ...(parsedInv.customerResponse || {}),
    },
    batchAudit: { ...defaultInv.batchAudit, ...(parsedInv.batchAudit || {}) },
    comparativeParameters:
      Array.isArray(parsedInv.comparativeParameters) && parsedInv.comparativeParameters.length > 0
        ? parsedInv.comparativeParameters
        : defaultInv.comparativeParameters,
    rootCauseFiveWhys: {
      ...defaultInv.rootCauseFiveWhys,
      ...(parsedInv.rootCauseFiveWhys || {}),
    },
    fishbone5M: {
      ...defaultInv.fishbone5M,
      ...(parsedInv.fishbone5M || {}),
    },
    departmentReviews: Array.isArray(parsedInv.departmentReviews) ? parsedInv.departmentReviews : [],
  };

  const parsedBatchActions = safeJsonParse<any>(row.batch_actions_json, {});
  const parsedAdverse = safeJsonParse<ComplaintAdverseEventInfo | undefined>(row.adverse_event_json, undefined);
  const hasAdverseContent = parsedAdverse && Boolean(parsedAdverse.symptoms || parsedAdverse.onsetDuration);

  return {
    id: row.id,
    complaintNumber: row.complaint_number,
    schemaVersion,
    sourceType: (row.source_type || 'MAKLON_B2B') as ComplaintSourceType,
    severity: (row.severity || 'MAJOR') as ComplaintSeverity,
    status: normalizeStatus(row.status),
    receivedDate: investigation.receivedDate,
    customerName: investigation.customerName,
    customerType: investigation.customerType,
    contactPerson: investigation.contactPerson,
    phoneOrEmail: investigation.phoneOrEmail,
    complaintChannel: investigation.complaintChannel,
    reporterName: investigation.contactPerson || row.reporter_name || '-',
    reporterContact: investigation.phoneOrEmail || row.reporter_contact || '',
    customerCompany: investigation.customerName || row.customer_company || '',
    salesChannel: row.sales_channel || investigation.complaintChannel,
    productId: row.product_id || undefined,
    productCode: row.product_code || undefined,
    productName: row.product_name || '-',
    batchNumber:
      (row.batch_number && row.batch_number !== '-' ? row.batch_number : '') ||
      affectedBatches.map((b) => (b.batchNumber || '').trim()).filter(Boolean).join(', ') ||
      '-',
    affectedBatches,
    mfgDate: undefined,
    expDate: toMonthDayString(row.exp_date || affectedBatches.find((b) => b.expiredDate)?.expiredDate) || undefined,
    affectedQty: 0,
    affectedUnit: row.affected_unit || 'Pcs',
    complaintCategory: normalizedCat,
    complaintDescription: row.complaint_description || '',
    physicalSampleReceived: investigation.physicalSampleReceived,
    physicalSampleReceivedDate: investigation.physicalSampleReceivedDate,
    adverseEvent: hasAdverseContent ? parsedAdverse : undefined,
    evidenceFiles: safeJsonParse<ComplaintEvidenceFile[]>(row.evidence_files_json, []),
    investigation,
    validityDecision: row.validity_decision || 'PENDING',
    customerResolution: row.customer_resolution || 'PENDING',
    resolutionNotes: row.resolution_notes || '',
    batchActions: {
      quarantineTriggered: Boolean(parsedBatchActions.quarantineTriggered),
      quarantineLotRef: parsedBatchActions.quarantineLotRef,
      quarantineQtyNote: parsedBatchActions.quarantineQtyNote,
      quarantineBy: parsedBatchActions.quarantineBy,
      quarantineAt: parsedBatchActions.quarantineAt,
      recallActivated: Boolean(parsedBatchActions.recallActivated),
      recallScope: parsedBatchActions.recallScope,
      recallUnitsTotal: parsedBatchActions.recallUnitsTotal,
      recallUnitsRecovered: parsedBatchActions.recallUnitsRecovered,
      recallNoticeDate: parsedBatchActions.recallNoticeDate,
      recallNotes: parsedBatchActions.recallNotes,
    },
    linkedIpcRef: row.linked_ipc_ref || undefined,
    linkedRetainedId: row.linked_retained_id || undefined,
    linkedDeviationId: row.linked_deviation_id || undefined,
    linkedDeviationNumber: row.linked_deviation_number || undefined,
    pdfDriveFileId: row.pdf_drive_file_id || undefined,
    pdfDriveUrl: row.pdf_drive_url || undefined,
    slaDueAt: row.sla_due_at || computeSlaDueAt((row.severity || 'MAJOR') as ComplaintSeverity),
    timeline: safeJsonParse<ComplaintTimelineEvent[]>(row.timeline_json, []),
    createdByNik: row.created_by_nik || 'USER',
    createdByName: row.created_by_name || 'User ERP',
    investigatedByNik: row.investigated_by_nik || undefined,
    investigatedByName: row.investigated_by_name || undefined,
    approvedByNik: row.approved_by_nik || undefined,
    approvedByName: row.approved_by_name || undefined,
    closedAt: row.closed_at || undefined,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export interface BatchContextLookupItem {
  batchNumber: string;
  productId?: string;
  productCode?: string;
  productName: string;
  source: 'IPC_BULK' | 'PRODUCT_MASTER';
  ipcNo?: string;
  ipcStatus?: string;
  mixingDate?: string;
  pH?: number;
  viscosity?: number;
  appearance?: string;
  gravity?: number;
  retainedSample?: {
    id: string;
    rackNo: string;
    qty: string;
    expiryDate: string;
    status: string;
  };
}

export interface CreateComplaintInput {
  complaintNumber?: string;
  receivedDate: string;
  customerName: string;
  customerType: ComplaintCustomerType;
  contactPerson: string;
  phoneOrEmail: string;
  complaintChannel: ComplaintChannel;
  productId?: string;
  productCode?: string;
  productName: string;
  affectedBatches: ComplaintBatchItem[];
  complaintCategory: string;
  complaintDescription: string;
  physicalSampleReceived: boolean;
  physicalSampleReceivedDate?: string;
  physicalSampleCondition?: string;
  adverseEvent?: ComplaintAdverseEventInfo;
  evidenceFiles?: ComplaintEvidenceFile[];
  batchContexts?: BatchContextLookupItem[];
}

export const complaintService = {
  invalidateCache: () => {
    lastComplaintsFetchTime = 0;
  },

  // Returns v2 (10-stage) records for new post-update workflow by default
  getComplaints: async (forceRefresh = false, includeLegacy = false): Promise<QualityComplaintRecord[]> => {
    if (
      !forceRefresh &&
      inMemoryComplaints.length > 0 &&
      Date.now() - lastComplaintsFetchTime < COMPLAINT_CACHE_TTL_MS
    ) {
      return includeLegacy
        ? [...inMemoryComplaints]
        : inMemoryComplaints.filter((c) => c.schemaVersion >= 2);
    }

    if (!isSupabaseConfigured || !supabase) {
      return includeLegacy
        ? [...inMemoryComplaints]
        : inMemoryComplaints.filter((c) => c.schemaVersion >= 2);
    }

    try {
      const { data, error } = await supabase
        .from('quality_complaints')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);

      if (error) {
        console.warn('[complaintService] Failed fetching complaints:', error.message);
        return includeLegacy
          ? [...inMemoryComplaints]
          : inMemoryComplaints.filter((c) => c.schemaVersion >= 2);
      }

      const mapped: QualityComplaintRecord[] = (data || []).map(mapRowToComplaint);
      inMemoryComplaints = mapped;
      lastComplaintsFetchTime = Date.now();
      return includeLegacy
        ? [...mapped]
        : mapped.filter((c) => c.schemaVersion >= 2);
    } catch (e) {
      console.warn('[complaintService] Exception fetching complaints:', e);
      return includeLegacy
        ? [...inMemoryComplaints]
        : inMemoryComplaints.filter((c) => c.schemaVersion >= 2);
    }
  },

  lookupCatalogData: async (): Promise<{
    batchOptions: BatchContextLookupItem[];
    products: Array<{ id: string; code: string; name: string }>;
    customerSuggestions: string[];
  }> => {
    const [ipcBatches, products, allComplaints] = await Promise.all([
      ipcBulkService.getBatches().catch(() => []),
      productService.getProducts().catch(() => []),
      complaintService.getComplaints(false, true).catch(() => []),
    ]);

    const retainedMap = new Map(
      initialRetainedSamples.map((r) => [r.batchNo.trim().toUpperCase(), r])
    );

    const batchOptions: BatchContextLookupItem[] = ipcBatches.map((b) => {
      const retained = retainedMap.get((b.batchNo || '').trim().toUpperCase());
      return {
        batchNumber: b.batchNo,
        productCode: b.productCode,
        productName: b.productName,
        source: 'IPC_BULK',
        ipcNo: b.ipcNo || b.id,
        ipcStatus: b.status,
        mixingDate: b.mixingDate,
        pH: b.pH,
        viscosity: b.viscosity,
        appearance: b.appearance,
        gravity: b.gravity,
        retainedSample: retained
          ? {
              id: retained.id,
              rackNo: retained.rackNo,
              qty: retained.qty,
              expiryDate: retained.expiryDate,
              status: retained.status,
            }
          : undefined,
      };
    });

    const prodList = products.map((p) => ({
      id: p.id,
      code: p.productCode || p.code || '',
      name: p.name,
    }));

    const customerSet = new Set<string>();
    allComplaints.forEach((c) => {
      if (c.customerName && c.customerName !== '-') customerSet.add(c.customerName.trim());
      if (c.customerCompany && c.customerCompany !== '-') customerSet.add(c.customerCompany.trim());
    });

    return {
      batchOptions,
      products: prodList,
      customerSuggestions: Array.from(customerSet).sort((a, b) => a.localeCompare(b)),
    };
  },

  generateNextNumber: async (): Promise<string> => {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const prefix = `COMP/${yy}${mm}-`;

    const existing = await complaintService.getComplaints(true, true).catch(() => inMemoryComplaints);
    let maxSeq = 0;
    for (const c of existing) {
      if (c.complaintNumber && c.complaintNumber.startsWith(prefix)) {
        const part = parseInt(c.complaintNumber.slice(prefix.length), 10);
        if (!isNaN(part) && part > maxSeq) maxSeq = part;
      }
    }
    return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
  },

  createComplaint: async (
    input: CreateComplaintInput,
    actor: { name: string; nik: string; department?: string }
  ): Promise<QualityComplaintRecord> => {
    const complaintNumber = input.complaintNumber?.trim() || (await complaintService.generateNextNumber());
    const now = new Date();

    const normalizedCategory = normalizeComplaintCategory(input.complaintCategory);
    const isAdverse =
      Boolean(input.adverseEvent?.symptoms?.trim()) ||
      normalizedCategory === 'Keamanan';

    const sourceType: ComplaintSourceType = isAdverse
      ? 'ADVERSE_EVENT'
      : input.customerType === 'END_USER'
      ? 'CONSUMER_RETAIL'
      : 'MAKLON_B2B';

    const initialSeverity: ComplaintSeverity = isAdverse ? 'CRITICAL' : 'MAJOR';
    const slaDueAt = computeSlaDueAt(initialSeverity, now);

    const batches: ComplaintBatchItem[] = (input.affectedBatches || [])
      .map((b) => ({
        id: b.id,
        batchNumber: (b.batchNumber || '').trim(),
        expiredDate: toMonthDayString(b.expiredDate) || undefined,
        linkedIpcNo: b.linkedIpcNo,
        linkedIpcStatus: b.linkedIpcStatus,
        linkedRetainedRack: b.linkedRetainedRack,
        linkedRetainedStatus: b.linkedRetainedStatus,
      }))
      .filter((b) => Boolean(b.batchNumber || b.expiredDate));

    const primaryBatch = batches[0];
    const batchSummaryStr = batches.map((b) => (b.batchNumber || '').trim()).filter(Boolean).join(', ') || '-';
    const primaryExpStr = batches.find((b) => b.expiredDate)?.expiredDate || null;

    const investigation = createDefaultInvestigation(batchSummaryStr, input.productName, {
      schemaVersion: 2,
      receivedDate: input.receivedDate || now.toISOString().slice(0, 10),
      customerName: input.customerName.trim(),
      customerType: input.customerType,
      contactPerson: input.contactPerson.trim(),
      phoneOrEmail: input.phoneOrEmail.trim(),
      complaintChannel: input.complaintChannel,
      affectedBatches: batches,
      physicalSampleReceived: input.physicalSampleReceived,
      physicalSampleReceivedDate: input.physicalSampleReceived
        ? input.physicalSampleReceivedDate || now.toISOString().slice(0, 10)
        : undefined,
      physicalSampleCondition: input.physicalSampleCondition,
      returnedSampleReceived: input.physicalSampleReceived,
      returnedSampleReceivedAt: input.physicalSampleReceived ? input.physicalSampleReceivedDate : undefined,
      qaAssessment: {
        infoValidated: false,
        verifiedCategory: normalizedCategory,
        riskLevel: initialSeverity,
        isAdverseEvent: isAdverse,
        assessmentNotes: '',
      },
    });

    const firstCtx = (input.batchContexts || [])[0];
    if (firstCtx) {
      investigation.batchAudit = {
        ipcBulkNo: firstCtx.ipcNo,
        ipcBulkStatus: firstCtx.ipcStatus,
        retainedSampleRack: firstCtx.retainedSample?.rackNo,
        retainedSampleQty: firstCtx.retainedSample?.qty,
        retainedSampleStatus: firstCtx.retainedSample?.status,
        retainedSampleExpiry: firstCtx.retainedSample?.expiryDate,
        bmrAuditNotes: firstCtx.ipcNo
          ? `Terhubung otomatis ke hasil uji IPC ${firstCtx.ipcNo} (Status: ${firstCtx.ipcStatus || '-'}).`
          : '',
      };
      investigation.comparativeParameters = investigation.comparativeParameters.map((p): ComparativeLabParameter => {
        if (p.parameterName.includes('Organoleptik') && firstCtx.appearance) {
          return { ...p, initialSpecValue: firstCtx.appearance };
        }
        if (p.parameterName.includes('(pH)') && firstCtx.pH !== undefined) {
          return { ...p, initialSpecValue: `${firstCtx.pH.toFixed(2)} (IPC Rilis)` };
        }
        if (p.parameterName.includes('Viskositas') && firstCtx.viscosity !== undefined) {
          return { ...p, initialSpecValue: `${firstCtx.viscosity} cPs (IPC Rilis)` };
        }
        return p;
      });
    }

    const firstEvent: ComplaintTimelineEvent = {
      id: `evt-${Date.now()}`,
      timestamp: now.toISOString(),
      actorName: actor.name,
      actorNik: actor.nik,
      actorDepartment: actor.department || 'sales',
      actionTitle: 'Step 1 — Registrasi Keluhan Baru',
      detail: `Tiket ${complaintNumber} dibuat untuk ${input.customerName} (${input.productName}${batchSummaryStr !== '-' ? `, Batch: ${batchSummaryStr}` : ''}).`,
      stage: 'NEW_COMPLAINT',
    };

    const id = `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const payload = {
      id,
      complaint_number: complaintNumber,
      source_type: sourceType,
      severity: initialSeverity,
      status: 'NEW_COMPLAINT',
      reporter_name: input.contactPerson.trim() || input.customerName.trim(),
      reporter_contact: input.phoneOrEmail.trim(),
      customer_company: input.customerName.trim(),
      sales_channel: input.complaintChannel,
      product_id: input.productId || firstCtx?.productId || null,
      product_code: input.productCode || firstCtx?.productCode || null,
      product_name: input.productName.trim(),
      batch_number: batchSummaryStr,
      mfg_date: null,
      exp_date: primaryExpStr,
      affected_qty: 0,
      affected_unit: 'Pcs',
      complaint_category: normalizedCategory,
      complaint_description: input.complaintDescription.trim(),
      adverse_event_json: JSON.stringify(input.adverseEvent || {}),
      evidence_files_json: JSON.stringify(input.evidenceFiles || []),
      investigation_json: JSON.stringify(investigation),
      validity_decision: 'PENDING',
      customer_resolution: 'PENDING',
      resolution_notes: '',
      batch_actions_json: JSON.stringify({ quarantineTriggered: false, recallActivated: false }),
      linked_ipc_ref: primaryBatch?.linkedIpcNo || firstCtx?.ipcNo || null,
      linked_retained_id: primaryBatch?.linkedRetainedRack || firstCtx?.retainedSample?.id || null,
      sla_due_at: slaDueAt,
      timeline_json: JSON.stringify([firstEvent]),
      created_by_nik: actor.nik,
      created_by_name: actor.name,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
    };

    const { error } = await supabase.from('quality_complaints').insert([payload]);
    if (error) {
      throw new Error(`Gagal menyimpan tiket keluhan: ${error.message}`);
    }

    complaintService.invalidateCache();
    departmentNotificationService.invalidateCache();
    return mapRowToComplaint(payload);
  },

  updateComplaint: async (
    id: string,
    updates: Partial<QualityComplaintRecord>,
    timelineEvent?: Omit<ComplaintTimelineEvent, 'id' | 'timestamp'>
  ): Promise<QualityComplaintRecord> => {
    const list = await complaintService.getComplaints(true, true);
    const current = list.find((c) => c.id === id);
    if (!current) {
      throw new Error('Data keluhan tidak ditemukan.');
    }

    const nextTimeline = [...current.timeline];
    if (timelineEvent) {
      nextTimeline.unshift({
        ...timelineEvent,
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: new Date().toISOString(),
      });
    }

    const merged: QualityComplaintRecord = {
      ...current,
      ...updates,
      timeline: nextTimeline,
      updatedAt: new Date().toISOString(),
    };

    const dbPatch: Record<string, any> = {
      status: merged.status,
      severity: merged.severity,
      source_type: merged.sourceType,
      reporter_name: merged.contactPerson || merged.reporterName,
      reporter_contact: merged.phoneOrEmail || merged.reporterContact || '',
      customer_company: merged.customerName || merged.customerCompany || '',
      sales_channel: merged.complaintChannel || merged.salesChannel || '',
      product_id: merged.productId || null,
      product_code: merged.productCode || null,
      product_name: merged.productName,
      batch_number: merged.batchNumber,
      mfg_date: merged.mfgDate || null,
      exp_date: merged.expDate || null,
      affected_qty: merged.affectedQty,
      affected_unit: merged.affectedUnit,
      complaint_category: merged.complaintCategory,
      complaint_description: merged.complaintDescription,
      adverse_event_json: JSON.stringify(merged.adverseEvent || {}),
      evidence_files_json: JSON.stringify(merged.evidenceFiles || []),
      investigation_json: JSON.stringify({ ...merged.investigation, schemaVersion: 2 }),
      validity_decision: merged.validityDecision,
      customer_resolution: merged.customerResolution,
      resolution_notes: merged.resolutionNotes || '',
      batch_actions_json: JSON.stringify(merged.batchActions),
      linked_ipc_ref: merged.linkedIpcRef || null,
      linked_retained_id: merged.linkedRetainedId || null,
      linked_deviation_id: merged.linkedDeviationId || null,
      linked_deviation_number: merged.linkedDeviationNumber || null,
      pdf_drive_file_id: merged.pdfDriveFileId || null,
      pdf_drive_url: merged.pdfDriveUrl || null,
      sla_due_at: merged.slaDueAt,
      timeline_json: JSON.stringify(merged.timeline),
      investigated_by_nik: merged.investigatedByNik || null,
      investigated_by_name: merged.investigatedByName || null,
      approved_by_nik: merged.approvedByNik || null,
      approved_by_name: merged.approvedByName || null,
      closed_at: merged.closedAt || null,
      updated_at: merged.updatedAt,
    };

    const { error } = await supabase.from('quality_complaints').update(dbPatch).eq('id', id);
    if (error) {
      throw new Error(`Gagal memperbarui keluhan: ${error.message}`);
    }

    complaintService.invalidateCache();
    departmentNotificationService.invalidateCache();
    return merged;
  },

  addInvestigationTask: async (
    complaint: QualityComplaintRecord,
    taskInput: {
      department: InvestigationDepartment;
      title: string;
      instruction: string;
      dueDate?: string;
    },
    actor: { name: string; nik: string; department?: string }
  ): Promise<QualityComplaintRecord> => {
    const newTask: InvestigationTaskItem = {
      id: `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      department: taskInput.department,
      departmentLabel: INVESTIGATION_DEPARTMENT_LABELS[taskInput.department],
      title: taskInput.title.trim(),
      instruction: taskInput.instruction.trim(),
      dueDate: taskInput.dueDate || undefined,
      status: 'ASSIGNED',
      assignedByName: actor.name,
      assignedByNik: actor.nik,
      assignedAt: new Date().toISOString(),
      evidenceFiles: [],
      revisionCount: 0,
    };

    const nextTasks = [...(complaint.investigation.investigationTasks || []), newTask];
    const nextInv: ComplaintInvestigationData = {
      ...complaint.investigation,
      investigationTasks: nextTasks,
    };

    const nextStatus: ComplaintStatus =
      complaint.status === 'NEW_COMPLAINT' ||
      complaint.status === 'QA_ASSESSMENT' ||
      complaint.status === 'CONTAINMENT' ||
      complaint.status === 'INITIAL_ANALYSIS'
        ? 'INVESTIGATION'
        : complaint.status;

    return await complaintService.updateComplaint(
      complaint.id,
      {
        investigation: nextInv,
        status: nextStatus,
      },
      {
        actorName: actor.name,
        actorNik: actor.nik,
        actorDepartment: actor.department || 'quality',
        actionTitle: `Tugas Investigasi ke ${newTask.departmentLabel}`,
        detail: `${newTask.title}: "${newTask.instruction}"`,
        stage: 'INVESTIGATION',
      }
    );
  },

  updateInvestigationTask: async (
    complaint: QualityComplaintRecord,
    taskId: string,
    patch: Partial<InvestigationTaskItem>,
    timelineTitle: string,
    timelineDetail: string,
    actor: { name: string; nik: string; department?: string }
  ): Promise<QualityComplaintRecord> => {
    const nextTasks = (complaint.investigation.investigationTasks || []).map((t) =>
      t.id === taskId ? { ...t, ...patch } : t
    );

    const nextInv: ComplaintInvestigationData = {
      ...complaint.investigation,
      investigationTasks: nextTasks,
    };

    return await complaintService.updateComplaint(
      complaint.id,
      { investigation: nextInv },
      {
        actorName: actor.name,
        actorNik: actor.nik,
        actorDepartment: actor.department || 'quality',
        actionTitle: timelineTitle,
        detail: timelineDetail,
        stage: 'INVESTIGATION',
      }
    );
  },

  triggerBatchQuarantine: async (
    complaint: QualityComplaintRecord,
    lotNote: string,
    actor: { name: string; nik: string; role: string; department?: string }
  ): Promise<QualityComplaintRecord> => {
    const now = new Date().toISOString();
    const batches = complaint.affectedBatches?.length
      ? complaint.affectedBatches
      : [
          {
            id: 'primary',
            batchNumber: complaint.batchNumber,
            quantityComplained: complaint.affectedQty,
            unit: complaint.affectedUnit,
          },
        ];

    for (const b of batches) {
      const batchNo = (b.batchNumber || '').trim();
      await stockService.saveStockMovement({
        id: `hold-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: now,
        materialCode: complaint.productCode || batchNo || complaint.complaintNumber,
        materialName: complaint.productName,
        materialType: 'raw',
        lotInternalNumber: batchNo || '-',
        movementType: 'BATCH_HOLD_QUARANTINE',
        referenceNumber: complaint.complaintNumber,
        qtyBefore: b.quantityComplained || complaint.affectedQty || 0,
        qtyChange: 0,
        qtyAfter: b.quantityComplained || complaint.affectedQty || 0,
        unit: b.unit || complaint.affectedUnit || 'Pcs',
        performer: {
          name: actor.name,
          role: actor.role,
          department: actor.department || 'quality',
        },
        notes: `KARANTINA / HOLD STOK BATCH akibat penanganan keluhan ${complaint.complaintNumber}. ${lotNote}`,
      });

      if (batchNo && batchNo !== '-') {
        try {
          await supabase
            .from('ipc_bulk_batches')
            .update({
              notes: `[QUARANTINE HOLD - ${complaint.complaintNumber}] ${lotNote}`,
              updated_at: now,
            })
            .eq('batch_no', batchNo);
        } catch {}
      }
    }

    const nextActions = {
      ...complaint.batchActions,
      quarantineTriggered: true,
      quarantineLotRef: complaint.batchNumber,
      quarantineQtyNote: lotNote || `Penahanan seluruh sisa stok batch ${complaint.batchNumber}`,
      quarantineBy: `${actor.name} (${actor.nik})`,
      quarantineAt: now,
    };

    const nextInv: ComplaintInvestigationData = {
      ...complaint.investigation,
      containment: {
        ...complaint.investigation.containment,
        containmentRequired: true,
        warehouseHoldExecuted: true,
        coordinatedByName: actor.name,
        coordinatedAt: now,
      },
    };

    return await complaintService.updateComplaint(
      complaint.id,
      {
        batchActions: nextActions,
        investigation: nextInv,
        status:
          complaint.status === 'NEW_COMPLAINT' || complaint.status === 'QA_ASSESSMENT'
            ? 'CONTAINMENT'
            : complaint.status,
      },
      {
        actorName: actor.name,
        actorNik: actor.nik,
        actorDepartment: actor.department || 'quality',
        actionTitle: 'Step 3 — Karantina Stok Batch Gudang Diaktifkan',
        detail: `Sisa stok batch ${complaint.batchNumber} dikarantina/hold oleh ${actor.name}. Catatan: ${nextActions.quarantineQtyNote}`,
        stage: 'CONTAINMENT',
      }
    );
  },

  escalateToDeviationCapa: async (
    complaint: QualityComplaintRecord,
    actor: { name: string; nik: string; department?: string }
  ): Promise<{ complaint: QualityComplaintRecord; deviationNumber: string }> => {
    if (complaint.linkedDeviationNumber) {
      return { complaint, deviationNumber: complaint.linkedDeviationNumber };
    }

    const factor = complaint.investigation.fishbone5M.primaryFactor;
    const categoryMap: Record<string, DeviationCategory> = {
      MATERIAL: 'MATERIAL',
      MACHINE: 'EQUIPMENT',
      METHOD: 'PROCEDURE',
      ENVIRONMENT: 'ENVIRONMENT',
      MAN: 'PRODUCTION',
    };

    const deptTargets = Array.from(
      new Set([
        'quality',
        'production',
        ...(complaint.investigation.investigationTasks || []).map((t) => t.department),
      ])
    );

    const oosParams = (complaint.investigation.comparativeParameters || [])
      .filter((p) => p.isOosRetained || p.isOosReturned)
      .map((p) => `${p.parameterName}: Retained=${p.retainedSampleResult || '-'}, Retur=${p.returnedSampleResult || '-'}`)
      .join('; ');

    const createdDev = await deviationService.saveDeviation({
      title: `[Keluhan ${complaint.complaintNumber}] ${complaint.productName} (Batch ${complaint.batchNumber})`,
      category: categoryMap[factor] || 'PRODUCTION',
      severity: complaint.severity,
      department: 'quality',
      targetDepartments: deptTargets,
      batchNumber: complaint.batchNumber,
      materialCode: complaint.productCode,
      materialName: complaint.productName,
      description: `Eskalasi otomatis dari penanganan keluhan ${complaint.complaintNumber} (${complaint.customerName}).\nKeluhan: ${complaint.complaintDescription}${oosParams ? `\nTemuan OOS Lab: ${oosParams}` : ''}\nKesimpulan Teknis: ${complaint.investigation.technicalSummary || complaint.investigation.labConclusion || '-'}`,
      initiatorName: actor.name,
      initiatorNik: actor.nik,
      status: 'REVIEW',
      rootCause: {
        ...complaint.investigation.rootCauseFiveWhys,
        category: factor,
        summary:
          complaint.investigation.technicalSummary ||
          complaint.investigation.rootCauseFiveWhys.summary ||
          complaint.investigation.labConclusion ||
          'Dalam analisis CAPA lanjutan',
      },
    });

    const updated = await complaintService.updateComplaint(
      complaint.id,
      {
        linkedDeviationId: createdDev.id,
        linkedDeviationNumber: createdDev.deviationNumber,
      },
      {
        actorName: actor.name,
        actorNik: actor.nik,
        actorDepartment: actor.department || 'quality',
        actionTitle: `Eskalasi ke Deviasi (${createdDev.deviationNumber})`,
        detail: `Tiket deviasi ${createdDev.deviationNumber} dibuat otomatis beserta data 5-Why & Fishbone 5M.`,
        stage: 'ROOT_CAUSE_CAPA',
      }
    );

    return { complaint: updated, deviationNumber: createdDev.deviationNumber };
  },

  deleteComplaint: async (
    id: string,
    options?: { complaintNumber?: string; actorRole?: string }
  ): Promise<boolean> => {
    if (options?.actorRole !== undefined && !isAdminOrManagerRole(options.actorRole)) {
      throw new Error('Akses ditolak: Hanya akun Admin atau Manager yang dapat menghapus laporan keluhan secara permanen.');
    }
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Database belum dikonfigurasi.');
    }

    let deletedLinkedCapas = false;
    try {
      const { error: capaByIdErr } = await supabase
        .from('capa_actions')
        .delete()
        .eq('source_type', 'COMPLAINT')
        .eq('source_id', id);
      if (!capaByIdErr) deletedLinkedCapas = true;

      if (options?.complaintNumber) {
        const { error: capaByNumErr } = await supabase
          .from('capa_actions')
          .delete()
          .eq('source_type', 'COMPLAINT')
          .eq('source_number', options.complaintNumber);
        if (!capaByNumErr) deletedLinkedCapas = true;
      }
    } catch (e) {
      console.warn('[complaintService] Cleanup linked CAPAs warning:', e);
    }

    const { error } = await supabase.from('quality_complaints').delete().eq('id', id);
    if (error) {
      console.error('[complaintService] Delete error:', error.message);
      throw new Error(`Gagal menghapus keluhan dari database: ${error.message}`);
    }

    inMemoryComplaints = inMemoryComplaints.filter((c) => c.id !== id);
    lastComplaintsFetchTime = 0;
    departmentNotificationService.invalidateCache();
    if (deletedLinkedCapas && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('capa_actions_updated'));
    }
    return true;
  },
};
