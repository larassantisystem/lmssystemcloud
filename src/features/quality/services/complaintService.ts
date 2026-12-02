import { supabase, isSupabaseConfigured } from '../../../core/auth/supabaseClient';
import {
  QualityComplaintRecord,
  ComplaintSourceType,
  ComplaintSeverity,
  ComplaintStatus,
  ComplaintInvestigationData,
  ComplaintEvidenceFile,
  ComplaintTimelineEvent,
  ComplaintAdverseEventInfo,
  ComparativeLabParameter,
  createDefaultInvestigation,
  computeSlaDueAt,
} from '../types/complaintTypes';
import { deviationService } from './deviationService';
import { ipcBulkService } from './ipcBulkService';
import { productService } from '../../rnd/products/productService';
import { stockService } from '../../warehouse/stockService';
import { initialRetainedSamples } from '../utils/qcExtData';
import { departmentNotificationService } from '../../../core/notifications/departmentNotificationService';
import { DeviationCategory } from '../types/deviationTypes';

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

function mapRowToComplaint(row: any): QualityComplaintRecord {
  const defaultInv = createDefaultInvestigation(row.batch_number || '-', row.product_name || 'Produk');
  const parsedInv = safeJsonParse<Partial<ComplaintInvestigationData>>(row.investigation_json, {});
  const investigation: ComplaintInvestigationData = {
    ...defaultInv,
    ...parsedInv,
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
    sourceType: (row.source_type || 'CONSUMER_RETAIL') as ComplaintSourceType,
    severity: (row.severity || 'MAJOR') as ComplaintSeverity,
    status: (row.status || 'OPEN') as ComplaintStatus,
    reporterName: row.reporter_name || '-',
    reporterContact: row.reporter_contact || '',
    customerCompany: row.customer_company || '',
    salesChannel: row.sales_channel || '',
    productId: row.product_id || undefined,
    productCode: row.product_code || undefined,
    productName: row.product_name || '-',
    batchNumber: row.batch_number || '-',
    mfgDate: row.mfg_date || undefined,
    expDate: row.exp_date || undefined,
    affectedQty: Number(row.affected_qty || 1),
    affectedUnit: row.affected_unit || 'Pcs',
    complaintCategory: row.complaint_category || 'Cacat Mutu Fisik',
    complaintDescription: row.complaint_description || '',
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
  sourceType: ComplaintSourceType;
  severity: ComplaintSeverity;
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
  evidenceFiles?: ComplaintEvidenceFile[];
  batchContext?: BatchContextLookupItem | null;
}

export const complaintService = {
  invalidateCache: () => {
    lastComplaintsFetchTime = 0;
  },

  getComplaints: async (forceRefresh = false): Promise<QualityComplaintRecord[]> => {
    if (
      !forceRefresh &&
      inMemoryComplaints.length > 0 &&
      Date.now() - lastComplaintsFetchTime < COMPLAINT_CACHE_TTL_MS
    ) {
      return [...inMemoryComplaints];
    }

    if (!isSupabaseConfigured || !supabase) {
      return [...inMemoryComplaints];
    }

    try {
      const { data, error } = await supabase
        .from('quality_complaints')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300);

      if (error) {
        console.warn('[complaintService] Failed fetching complaints:', error.message);
        return [...inMemoryComplaints];
      }

      const mapped = (data || []).map(mapRowToComplaint);
      inMemoryComplaints = mapped;
      lastComplaintsFetchTime = Date.now();
      return [...mapped];
    } catch (e) {
      console.warn('[complaintService] Exception fetching complaints:', e);
      return [...inMemoryComplaints];
    }
  },

  lookupBatchCatalog: async (): Promise<{
    batchOptions: BatchContextLookupItem[];
    products: Array<{ id: string; code: string; name: string }>;
  }> => {
    const [ipcBatches, products] = await Promise.all([
      ipcBulkService.getBatches().catch(() => []),
      productService.getProducts().catch(() => []),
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

    return { batchOptions, products: prodList };
  },

  generateNextNumber: async (): Promise<string> => {
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const prefix = `COMP/${yy}${mm}-`;

    const existing = await complaintService.getComplaints(true).catch(() => inMemoryComplaints);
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
    const complaintNumber = await complaintService.generateNextNumber();
    const now = new Date();
    const effectiveSeverity: ComplaintSeverity =
      input.sourceType === 'ADVERSE_EVENT' ? 'CRITICAL' : input.severity;
    const slaDueAt = computeSlaDueAt(effectiveSeverity, now);

    const investigation = createDefaultInvestigation(input.batchNumber, input.productName);
    if (input.batchContext) {
      const ctx = input.batchContext;
      investigation.batchAudit = {
        ipcBulkNo: ctx.ipcNo,
        ipcBulkStatus: ctx.ipcStatus,
        retainedSampleRack: ctx.retainedSample?.rackNo,
        retainedSampleQty: ctx.retainedSample?.qty,
        retainedSampleStatus: ctx.retainedSample?.status,
        retainedSampleExpiry: ctx.retainedSample?.expiryDate,
        bmrAuditNotes: ctx.ipcNo
          ? `Terhubung otomatis ke hasil uji IPC ${ctx.ipcNo} (Status: ${ctx.ipcStatus || '-'}).`
          : '',
      };
      // Populate baseline initial specifications from matched IPC Batch
      investigation.comparativeParameters = investigation.comparativeParameters.map((p): ComparativeLabParameter => {
        if (p.parameterName.includes('Organoleptik') && ctx.appearance) {
          return { ...p, initialSpecValue: ctx.appearance };
        }
        if (p.parameterName.includes('(pH)') && ctx.pH !== undefined) {
          return { ...p, initialSpecValue: `${ctx.pH.toFixed(2)} (IPC Rilis)` };
        }
        if (p.parameterName.includes('Viskositas') && ctx.viscosity !== undefined) {
          return { ...p, initialSpecValue: `${ctx.viscosity} cPs (IPC Rilis)` };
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
      actionTitle: 'Registrasi Keluhan Masuk',
      detail: `Tiket ${complaintNumber} dibuat (${input.sourceType}, Prioritas ${effectiveSeverity}) untuk ${input.productName} Batch ${input.batchNumber}.`,
      stage: 'REGISTRATION',
    };

    const id = `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const payload = {
      id,
      complaint_number: complaintNumber,
      source_type: input.sourceType,
      severity: effectiveSeverity,
      status: 'OPEN',
      reporter_name: input.reporterName.trim(),
      reporter_contact: input.reporterContact?.trim() || '',
      customer_company: input.customerCompany?.trim() || '',
      sales_channel: input.salesChannel?.trim() || '',
      product_id: input.productId || input.batchContext?.productId || null,
      product_code: input.productCode || input.batchContext?.productCode || null,
      product_name: input.productName.trim(),
      batch_number: input.batchNumber.trim(),
      mfg_date: input.mfgDate || input.batchContext?.mixingDate || null,
      exp_date: input.expDate || input.batchContext?.retainedSample?.expiryDate || null,
      affected_qty: Number(input.affectedQty) || 1,
      affected_unit: input.affectedUnit || 'Pcs',
      complaint_category: input.complaintCategory,
      complaint_description: input.complaintDescription.trim(),
      adverse_event_json: JSON.stringify(input.adverseEvent || {}),
      evidence_files_json: JSON.stringify(input.evidenceFiles || []),
      investigation_json: JSON.stringify(investigation),
      validity_decision: 'PENDING',
      customer_resolution: 'PENDING',
      resolution_notes: '',
      batch_actions_json: JSON.stringify({ quarantineTriggered: false, recallActivated: false }),
      linked_ipc_ref: input.batchContext?.ipcNo || null,
      linked_retained_id: input.batchContext?.retainedSample?.id || null,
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
    const list = await complaintService.getComplaints(true);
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
      reporter_name: merged.reporterName,
      reporter_contact: merged.reporterContact || '',
      customer_company: merged.customerCompany || '',
      sales_channel: merged.salesChannel || '',
      product_code: merged.productCode || null,
      product_name: merged.productName,
      batch_number: merged.batchNumber,
      affected_qty: merged.affectedQty,
      affected_unit: merged.affectedUnit,
      complaint_category: merged.complaintCategory,
      complaint_description: merged.complaintDescription,
      adverse_event_json: JSON.stringify(merged.adverseEvent || {}),
      evidence_files_json: JSON.stringify(merged.evidenceFiles || []),
      investigation_json: JSON.stringify(merged.investigation),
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

  triggerBatchQuarantine: async (
    complaint: QualityComplaintRecord,
    lotNote: string,
    actor: { name: string; nik: string; role: string; department?: string }
  ): Promise<QualityComplaintRecord> => {
    const now = new Date().toISOString();

    // 1. Log audit stock quarantine hold movement
    await stockService.saveStockMovement({
      id: `hold-${Date.now()}`,
      timestamp: now,
      materialCode: complaint.productCode || complaint.batchNumber,
      materialName: complaint.productName,
      materialType: 'raw',
      lotInternalNumber: complaint.batchNumber,
      movementType: 'BATCH_HOLD_QUARANTINE',
      referenceNumber: complaint.complaintNumber,
      qtyBefore: complaint.affectedQty,
      qtyChange: 0,
      qtyAfter: complaint.affectedQty,
      unit: complaint.affectedUnit || 'Pcs',
      performer: {
        name: actor.name,
        role: actor.role,
        department: actor.department || 'quality',
      },
      notes: `KARANTINA / HOLD STOK BATCH akibat investigasi keluhan ${complaint.complaintNumber}. ${lotNote}`,
    });

    // 2. Flag matching IPC bulk batch if exists in D1
    try {
      await supabase
        .from('ipc_bulk_batches')
        .update({
          notes: `[QUARANTINE HOLD - ${complaint.complaintNumber}] ${lotNote}`,
          updated_at: now,
        })
        .eq('batch_no', complaint.batchNumber);
    } catch {}

    const nextActions = {
      ...complaint.batchActions,
      quarantineTriggered: true,
      quarantineLotRef: complaint.batchNumber,
      quarantineQtyNote: lotNote || `Penahanan seluruh sisa stok batch ${complaint.batchNumber}`,
      quarantineBy: `${actor.name} (${actor.nik})`,
      quarantineAt: now,
    };

    return await complaintService.updateComplaint(
      complaint.id,
      { batchActions: nextActions },
      {
        actorName: actor.name,
        actorNik: actor.nik,
        actorDepartment: actor.department || 'quality',
        actionTitle: 'Karantina Sisa Stok Batch Diaktifkan',
        detail: `Sisa stok batch ${complaint.batchNumber} ditahan/karantina oleh ${actor.name}. Catatan: ${nextActions.quarantineQtyNote}`,
        stage: 'BATCH_ACTION',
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
        ...(complaint.investigation.departmentReviews || []).map((r) => r.department),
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
      description: `Eskalasi otomatis dari penanganan keluhan ${complaint.complaintNumber} (${complaint.customerCompany || complaint.reporterName}).\nKeluhan: ${complaint.complaintDescription}${oosParams ? `\nTemuan OOS Lab: ${oosParams}` : ''}\nKesimpulan Teknis: ${complaint.investigation.technicalSummary || complaint.investigation.labConclusion || '-'}`,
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
        actionTitle: `Eskalasi ke Deviasi & CAPA (${createdDev.deviationNumber})`,
        detail: `Tiket deviasi ${createdDev.deviationNumber} dibuat otomatis beserta data 5-Why & Fishbone 5M.`,
        stage: 'BATCH_ACTION',
      }
    );

    return { complaint: updated, deviationNumber: createdDev.deviationNumber };
  },
};
