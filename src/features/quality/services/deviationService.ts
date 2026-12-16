import { supabase, isSupabaseConfigured } from '../../../core/auth/supabaseClient';
import {
  DEVIATION_DEPARTMENT_LABELS,
  DeviationCategory,
  DeviationDeptReviewItem,
  DeviationEvidenceFile,
  DeviationReport,
  DeviationSeverity,
  DeviationTimelineEvent,
  DeviationWorkflowData,
  createDefaultDeviationWorkflow,
  isAdminOrManagerRole,
} from '../types/deviationTypes';
import { productService } from '../../rnd/products/productService';
import { ipcBulkService } from './ipcBulkService';
import { stockService } from '../../warehouse/stockService';
import { departmentNotificationService } from '../../../core/notifications/departmentNotificationService';

// In-memory runtime cache untuk efisiensi EGRESS (BUKAN local storage)
let inMemoryDeviations: DeviationReport[] = [];
let lastDeviationFetchTime = 0;
let schemaV2Ensured = false;
const DEVIATION_CACHE_TTL_MS = 60 * 1000; // 60 detik cache di RAM

const BASE_SELECT_COLUMNS =
  'id, deviation_number, title, category, severity, department, target_departments, batch_number, material_code, material_name, description, initiator_name, initiator_nik, status, impacts, root_cause, capa_actions, immediate_action, created_at, updated_at, closed_at, closed_by';
const V2_SELECT_COLUMNS = `${BASE_SELECT_COLUMNS}, schema_version, workflow_json`;

function safeParseJson<T>(val: any, fallback: T): T {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return fallback;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      return fallback;
    }
  }
  return val as T;
}

async function ensureDeviationSchemaV2ColumnsOnRemote(): Promise<void> {
  if (schemaV2Ensured) return;
  const statements = [
    `ALTER TABLE deviations ADD COLUMN schema_version INTEGER DEFAULT 1;`,
    `ALTER TABLE deviations ADD COLUMN workflow_json TEXT DEFAULT '{}';`,
  ];
  for (const sql of statements) {
    try {
      await fetch('/api/d1/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sql, params: [], bypassCache: true }),
      });
    } catch {
      // Ignore if column already exists
    }
  }
  schemaV2Ensured = true;
}

function mapDbRowToDeviation(d: any): DeviationReport {
  const parsedImpacts = safeParseJson<any[]>(d.impacts, []);
  const parsedCapa = safeParseJson<any[]>(d.capa_actions, []);
  const parsedTargets = safeParseJson<string[]>(d.target_departments, ['production', 'quality']);
  const parsedRootCause = safeParseJson<any>(d.root_cause, null);
  const rawWorkflow = safeParseJson<Partial<DeviationWorkflowData> | null>(d.workflow_json, null);
  const schemaVersion = Number(d.schema_version || rawWorkflow?.schemaVersion || 1);

  let workflowData: DeviationWorkflowData | undefined;
  if (schemaVersion >= 2 || rawWorkflow?.schemaVersion === 2) {
    const base = createDefaultDeviationWorkflow({
      incidentDate: rawWorkflow?.incidentDate || (d.created_at ? String(d.created_at).slice(0, 10) : undefined),
      immediateAction: rawWorkflow?.immediateAction || d.immediate_action || '',
      category: d.category || 'PRODUCTION',
      severity: d.severity || 'MINOR',
      targetDepartments: Array.isArray(parsedTargets) && parsedTargets.length > 0 ? parsedTargets : ['production', 'quality'],
    });
    workflowData = {
      ...base,
      ...rawWorkflow,
      schemaVersion: 2,
      evidenceFiles: Array.isArray(rawWorkflow?.evidenceFiles) ? rawWorkflow.evidenceFiles : [],
      qaTriage: {
        ...base.qaTriage,
        ...(rawWorkflow?.qaTriage || {}),
      },
      batchQuarantine: {
        ...base.batchQuarantine,
        ...(rawWorkflow?.batchQuarantine || {}),
      },
      productRecovery: {
        ...base.productRecovery!,
        ...(rawWorkflow?.productRecovery || {}),
        evidenceFiles: Array.isArray(rawWorkflow?.productRecovery?.evidenceFiles)
          ? rawWorkflow.productRecovery.evidenceFiles
          : [],
      },
      deptReviews:
        Array.isArray(rawWorkflow?.deptReviews) && rawWorkflow.deptReviews.length > 0
          ? rawWorkflow.deptReviews.map((rev) => ({
              ...rev,
              department: String(rev.department || '').trim().toLowerCase(),
              departmentLabel:
                rev.departmentLabel ||
                DEVIATION_DEPARTMENT_LABELS[String(rev.department || '').trim().toLowerCase()] ||
                String(rev.department || '').toUpperCase(),
              evidenceFiles: Array.isArray(rev.evidenceFiles) ? rev.evidenceFiles : [],
              revisionCount: Number(rev.revisionCount || 0),
            }))
          : base.deptReviews,
      effectiveness: {
        ...base.effectiveness,
        ...(rawWorkflow?.effectiveness || {}),
      },
      timeline: Array.isArray(rawWorkflow?.timeline) ? rawWorkflow.timeline : [],
    };
  }

  return {
    id: d.id,
    deviationNumber: d.deviation_number,
    schemaVersion,
    title: d.title,
    category: d.category || 'PRODUCTION',
    severity: d.severity || 'MINOR',
    department: d.department || 'production',
    targetDepartments:
      Array.isArray(parsedTargets) && parsedTargets.length > 0 ? parsedTargets : ['production', 'quality'],
    batchNumber: d.batch_number || undefined,
    materialCode: d.material_code || undefined,
    materialName: d.material_name || undefined,
    description: d.description || '',
    initiatorName: d.initiator_name || 'User',
    initiatorNik: d.initiator_nik || 'USER',
    status: d.status || 'DRAFT',
    impacts: Array.isArray(parsedImpacts) ? parsedImpacts : [],
    rootCause: parsedRootCause || undefined,
    capaActions: Array.isArray(parsedCapa) ? parsedCapa : [],
    workflowData,
    createdAt: d.created_at,
    updatedAt: d.updated_at,
    closedAt: d.closed_at || undefined,
    closedBy: d.closed_by || undefined,
  };
}

function emitDeviationsUpdated() {
  departmentNotificationService.invalidateCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('deviations_updated'));
  }
}

export interface DeviationBatchOption {
  batchNumber: string;
  productCode?: string;
  productName: string;
  mixingDate?: string;
  ipcStatus?: string;
}

export interface DeviationMaterialOption {
  code: string;
  name: string;
  type: 'PRODUCT' | 'RAW_MATERIAL';
}

export const deviationService = {
  invalidateCache: () => {
    lastDeviationFetchTime = 0;
  },

  getLocalDeviations: (): DeviationReport[] => inMemoryDeviations,

  generateNextNumber: async (): Promise<string> => {
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '').slice(2);
    const prefix = `DEV-${dateStr}-`;
    let count = 1;
    try {
      const { data } = await supabase!
        .from('deviations')
        .select('deviation_number')
        .like('deviation_number', `${prefix}%`)
        .order('created_at', { ascending: false })
        .limit(100);

      if (Array.isArray(data)) {
        data.forEach((r: any) => {
          const num = String(r.deviation_number || '');
          const match = num.match(/-(\d+)$/);
          if (match) {
            const tail = parseInt(match[1], 10);
            if (!Number.isNaN(tail) && tail >= count) {
              count = tail + 1;
            }
          }
        });
      }
    } catch {
      count = Math.floor(Math.random() * 900) + 100;
    }
    return `${prefix}${String(count).padStart(3, '0')}`;
  },

  lookupDeviationCatalog: async (): Promise<{
    items: DeviationMaterialOption[];
    batches: DeviationBatchOption[];
  }> => {
    const [prodsRes, rawRes, ipcRes] = await Promise.allSettled([
      productService.getProducts(),
      supabase ? supabase.from('raw_materials').select('code, name').limit(300) : Promise.resolve({ data: [] }),
      ipcBulkService.getBatches(),
    ]);

    const items: DeviationMaterialOption[] = [];
    if (prodsRes.status === 'fulfilled' && Array.isArray(prodsRes.value)) {
      prodsRes.value.forEach((p: any) => {
        if (p.name) {
          items.push({
            code: p.productCode || p.code || '',
            name: p.name,
            type: 'PRODUCT',
          });
        }
      });
    }
    if (rawRes.status === 'fulfilled' && Array.isArray((rawRes.value as any)?.data)) {
      (rawRes.value as any).data.forEach((rm: any) => {
        if (rm.name) {
          items.push({
            code: rm.code || '',
            name: rm.name,
            type: 'RAW_MATERIAL',
          });
        }
      });
    }

    const batches: DeviationBatchOption[] = [];
    if (ipcRes.status === 'fulfilled' && Array.isArray(ipcRes.value)) {
      ipcRes.value.forEach((b) => {
        if (b.batchNo) {
          batches.push({
            batchNumber: b.batchNo,
            productCode: b.productCode,
            productName: b.productName || '-',
            mixingDate: b.mixingDate,
            ipcStatus: b.status,
          });
        }
      });
    }

    return { items, batches };
  },

  getDeviations: async (forceRefresh = false): Promise<DeviationReport[]> => {
    if (!isSupabaseConfigured || !supabase) {
      console.warn('[deviationService] Database not configured.');
      return [];
    }

    const isCacheValid =
      !forceRefresh &&
      inMemoryDeviations.length > 0 &&
      Date.now() - lastDeviationFetchTime < DEVIATION_CACHE_TTL_MS;
    if (isCacheValid) {
      return inMemoryDeviations;
    }

    try {
      let { data, error } = await supabase
        .from('deviations')
        .select(V2_SELECT_COLUMNS)
        .order('created_at', { ascending: false })
        .limit(200);

      if (error && String(error.message || '').toLowerCase().includes('no such column')) {
        await ensureDeviationSchemaV2ColumnsOnRemote();
        const retry = await supabase
          .from('deviations')
          .select(V2_SELECT_COLUMNS)
          .order('created_at', { ascending: false })
          .limit(200);
        data = retry.data;
        error = retry.error;

        if (error) {
          const fallback = await supabase
            .from('deviations')
            .select(BASE_SELECT_COLUMNS)
            .order('created_at', { ascending: false })
            .limit(200);
          data = fallback.data;
          error = fallback.error;
        }
      }

      if (error) {
        console.error('[deviationService] Error fetching deviations:', error.message);
        return inMemoryDeviations;
      }

      if (!data) return [];

      const mapped = data.map(mapDbRowToDeviation);
      inMemoryDeviations = mapped;
      lastDeviationFetchTime = Date.now();
      return mapped;
    } catch (e) {
      console.error('[deviationService] Exception fetching deviations:', e);
      return inMemoryDeviations;
    }
  },

  saveDeviation: async (
    record: Omit<DeviationReport, 'id' | 'createdAt' | 'updatedAt' | 'deviationNumber'> & {
      deviationNumber?: string;
    }
  ): Promise<DeviationReport> => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Database belum dikonfigurasi untuk menyimpan deviasi secara permanen.');
    }

    const deviationNumber = record.deviationNumber?.trim() || (await deviationService.generateNextNumber());
    const now = new Date().toISOString();
    const isV2 = (record.schemaVersion ?? 1) >= 2 || record.workflowData?.schemaVersion === 2;

    const newReport: DeviationReport = {
      ...record,
      schemaVersion: isV2 ? 2 : 1,
      id: `dev-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      deviationNumber,
      createdAt: now,
      updatedAt: now,
      capaActions: record.capaActions || [],
      impacts: record.impacts || [],
    };

    const payload: Record<string, any> = {
      id: newReport.id,
      deviation_number: newReport.deviationNumber,
      title: newReport.title,
      category: newReport.category,
      severity: newReport.severity,
      department: newReport.department,
      target_departments: JSON.stringify(newReport.targetDepartments || ['production', 'quality']),
      batch_number: newReport.batchNumber || null,
      material_code: newReport.materialCode || null,
      material_name: newReport.materialName || null,
      description: newReport.description,
      initiator_name: newReport.initiatorName,
      initiator_nik: newReport.initiatorNik,
      status: newReport.status,
      impacts: JSON.stringify(newReport.impacts || []),
      root_cause: newReport.rootCause ? JSON.stringify(newReport.rootCause) : null,
      capa_actions: JSON.stringify(newReport.capaActions || []),
      created_at: newReport.createdAt,
      updated_at: newReport.updatedAt,
      date: newReport.createdAt.slice(0, 10),
    };

    if (isV2 && newReport.workflowData) {
      payload.schema_version = 2;
      payload.workflow_json = JSON.stringify(newReport.workflowData);
      payload.immediate_action = newReport.workflowData.immediateAction || '';
    }

    let { error } = await supabase.from('deviations').insert([payload]);
    if (error && (String(error.message || '').toLowerCase().includes('no such column') || String(error.message || '').toLowerCase().includes('has no column'))) {
      await ensureDeviationSchemaV2ColumnsOnRemote();
      const retry = await supabase.from('deviations').insert([payload]);
      error = retry.error;
    }

    if (error) {
      console.error('[deviationService] Insert deviation error:', error.message);
      throw new Error(`Gagal menyimpan ke database: ${error.message}`);
    }

    lastDeviationFetchTime = 0;
    inMemoryDeviations = [newReport, ...inMemoryDeviations];
    emitDeviationsUpdated();
    return newReport;
  },

  updateDeviation: async (id: string, updatedData: Partial<DeviationReport>): Promise<DeviationReport> => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Database belum dikonfigurasi.');
    }

    let { data: currentRow, error: fetchErr } = await supabase
      .from('deviations')
      .select(V2_SELECT_COLUMNS)
      .eq('id', id)
      .single();

    if (fetchErr && String(fetchErr.message || '').toLowerCase().includes('no such column')) {
      await ensureDeviationSchemaV2ColumnsOnRemote();
      const fallbackFetch = await supabase
        .from('deviations')
        .select(BASE_SELECT_COLUMNS)
        .eq('id', id)
        .single();
      currentRow = fallbackFetch.data;
      fetchErr = fallbackFetch.error;
    }

    if (fetchErr || !currentRow) {
      throw new Error('Laporan deviasi tidak ditemukan di database.');
    }

    const updatedAt = new Date().toISOString();
    const payload: Record<string, any> = {
      updated_at: updatedAt,
    };

    if (updatedData.title !== undefined) payload.title = updatedData.title;
    if (updatedData.status !== undefined) payload.status = updatedData.status;
    if (updatedData.severity !== undefined) payload.severity = updatedData.severity;
    if (updatedData.category !== undefined) payload.category = updatedData.category;
    if (updatedData.targetDepartments !== undefined) {
      payload.target_departments = JSON.stringify(updatedData.targetDepartments);
    }
    if (updatedData.batchNumber !== undefined) payload.batch_number = updatedData.batchNumber || null;
    if (updatedData.materialCode !== undefined) payload.material_code = updatedData.materialCode || null;
    if (updatedData.materialName !== undefined) payload.material_name = updatedData.materialName || null;
    if (updatedData.description !== undefined) payload.description = updatedData.description;
    if (updatedData.impacts !== undefined) payload.impacts = JSON.stringify(updatedData.impacts);
    if (updatedData.rootCause !== undefined) {
      payload.root_cause = updatedData.rootCause ? JSON.stringify(updatedData.rootCause) : null;
    }
    if (updatedData.capaActions !== undefined) {
      payload.capa_actions = JSON.stringify(updatedData.capaActions);
    }
    if (updatedData.schemaVersion !== undefined) {
      payload.schema_version = updatedData.schemaVersion;
    }
    if (updatedData.workflowData !== undefined) {
      payload.schema_version = 2;
      payload.workflow_json = JSON.stringify({ ...updatedData.workflowData, schemaVersion: 2 });
      payload.immediate_action = updatedData.workflowData.immediateAction || '';
    }
    if (updatedData.closedAt !== undefined) payload.closed_at = updatedData.closedAt;
    if (updatedData.closedBy !== undefined) payload.closed_by = updatedData.closedBy;

    let { error } = await supabase.from('deviations').update(payload).eq('id', id);
    if (error && (String(error.message || '').toLowerCase().includes('no such column') || String(error.message || '').toLowerCase().includes('has no column'))) {
      await ensureDeviationSchemaV2ColumnsOnRemote();
      const retry = await supabase.from('deviations').update(payload).eq('id', id);
      error = retry.error;
    }

    if (error) {
      console.error('[deviationService] Update deviation error:', error.message);
      throw new Error(`Gagal memperbarui data di database: ${error.message}`);
    }

    const baseMapped = mapDbRowToDeviation(currentRow);
    const updated: DeviationReport = {
      ...baseMapped,
      ...updatedData,
      updatedAt,
    };

    inMemoryDeviations = inMemoryDeviations.map((d) => (d.id === id ? updated : d));
    lastDeviationFetchTime = 0;
    emitDeviationsUpdated();

    return updated;
  },

  updateWorkflowStep: async (
    deviation: DeviationReport,
    patch: {
      status?: DeviationReport['status'];
      category?: DeviationCategory;
      severity?: DeviationSeverity;
      targetDepartments?: string[];
      rootCause?: DeviationReport['rootCause'];
      closedAt?: string;
      closedBy?: string;
      workflowPatch?: Partial<DeviationWorkflowData>;
    },
    timelineEvent?: Omit<DeviationTimelineEvent, 'id' | 'timestamp'>
  ): Promise<DeviationReport> => {
    const baseWf =
      deviation.workflowData ||
      createDefaultDeviationWorkflow({
        category: deviation.category,
        severity: deviation.severity,
        targetDepartments: deviation.targetDepartments,
      });

    const nextTimeline = [...(baseWf.timeline || [])];
    if (timelineEvent) {
      nextTimeline.unshift({
        ...timelineEvent,
        id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: new Date().toISOString(),
      });
    }

    const nextWf: DeviationWorkflowData = {
      ...baseWf,
      ...(patch.workflowPatch || {}),
      schemaVersion: 2,
      timeline: nextTimeline,
    };

    // Sync deptReviews -> legacy impacts array so monitoring & PDF stay consistent
    const syncedImpacts = (nextWf.deptReviews || [])
      .filter((rev) => rev.status === 'SUBMITTED' || rev.status === 'APPROVED')
      .map((rev) => ({
        department: rev.department,
        reviewedBy: rev.reviewedBy,
        reviewDate: rev.reviewDate,
        impactDescription: rev.impactDescription,
        hasImpact: rev.hasImpact,
      }));

    return deviationService.updateDeviation(deviation.id, {
      schemaVersion: 2,
      status: patch.status ?? deviation.status,
      category: patch.category ?? deviation.category,
      severity: patch.severity ?? deviation.severity,
      targetDepartments: patch.targetDepartments ?? deviation.targetDepartments,
      rootCause: patch.rootCause !== undefined ? patch.rootCause : deviation.rootCause,
      closedAt: patch.closedAt !== undefined ? patch.closedAt : deviation.closedAt,
      closedBy: patch.closedBy !== undefined ? patch.closedBy : deviation.closedBy,
      impacts: syncedImpacts,
      workflowData: nextWf,
    });
  },

  triggerBatchQuarantine: async (
    deviation: DeviationReport,
    holdNote: string,
    actor: { name: string; nik: string; role: string; department?: string }
  ): Promise<DeviationReport> => {
    const now = new Date().toISOString();
    const lotRef = deviation.batchNumber?.trim() || deviation.materialCode?.trim() || deviation.deviationNumber;

    await stockService.saveStockMovement({
      id: `hold-dev-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: now,
      materialCode: deviation.materialCode || lotRef,
      materialName: deviation.materialName || deviation.title,
      materialType: 'raw',
      lotInternalNumber: lotRef,
      movementType: 'BATCH_HOLD_QUARANTINE',
      referenceNumber: deviation.deviationNumber,
      qtyBefore: 0,
      qtyChange: 0,
      qtyAfter: 0,
      unit: 'Batch',
      performer: {
        name: actor.name,
        role: actor.role,
        department: actor.department || 'quality',
      },
      notes: `KARANTINA / HOLD STOK akibat Deviasi ${deviation.deviationNumber}. ${holdNote || ''}`.trim(),
    });

    if (deviation.batchNumber?.trim()) {
      try {
        await supabase
          .from('ipc_bulk_batches')
          .update({
            notes: `[QUARANTINE HOLD - ${deviation.deviationNumber}] ${holdNote || 'Ditahan QA saat penanganan deviasi'}`,
            updated_at: now,
          })
          .eq('batch_no', deviation.batchNumber.trim());
      } catch {
        // Non-blocking if batch isn't an IPC record
      }
    }

    return deviationService.updateWorkflowStep(
      deviation,
      {
        status: deviation.status === 'DRAFT' ? 'REVIEW' : deviation.status,
        workflowPatch: {
          batchQuarantine: {
            required: true,
            executed: true,
            lotRef,
            holdNote: holdNote || `Penahanan stok ${lotRef} diaktifkan.`,
            executedBy: `${actor.name} (${actor.nik})`,
            executedAt: now,
          },
        },
      },
      {
        actorName: actor.name,
        actorNik: actor.nik,
        actorDepartment: actor.department || 'quality',
        actionTitle: 'Step 2 — Karantina / Hold Batch Diaktifkan',
        detail: `Hold stok untuk ${lotRef} dicatat ke Gudang. Catatan: ${holdNote || '-'}`,
        stage: 'QA_TRIAGE',
      }
    );
  },

  deleteDeviation: async (
    id: string,
    options?: { deviationNumber?: string; actorRole?: string }
  ): Promise<boolean> => {
    if (options?.actorRole !== undefined && !isAdminOrManagerRole(options.actorRole)) {
      throw new Error('Akses ditolak: Hanya akun Admin atau Manager yang dapat menghapus laporan deviasi secara permanen.');
    }
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Database belum dikonfigurasi.');
    }

    // Best-effort cleanup of linked CAPA tickets created from this deviation
    let deletedLinkedCapas = false;
    try {
      const { error: capaByIdErr } = await supabase
        .from('capa_actions')
        .delete()
        .eq('source_type', 'DEVIATION')
        .eq('source_id', id);
      if (!capaByIdErr) deletedLinkedCapas = true;

      if (options?.deviationNumber) {
        const { error: capaByNumErr } = await supabase
          .from('capa_actions')
          .delete()
          .eq('source_type', 'DEVIATION')
          .eq('source_number', options.deviationNumber);
        if (!capaByNumErr) deletedLinkedCapas = true;
      }
    } catch (e) {
      console.warn('[deviationService] Cleanup linked CAPAs warning:', e);
    }

    // Best-effort unlink any complaint that escalated to this deviation
    try {
      await supabase
        .from('quality_complaints')
        .update({ linked_deviation_id: null })
        .eq('linked_deviation_id', id);
    } catch (e) {
      console.warn('[deviationService] Unlink complaint warning:', e);
    }

    const { error } = await supabase.from('deviations').delete().eq('id', id);
    if (error) {
      console.error('[deviationService] Delete error:', error.message);
      throw new Error(`Gagal menghapus data dari database: ${error.message}`);
    }
    inMemoryDeviations = inMemoryDeviations.filter((d) => d.id !== id);
    lastDeviationFetchTime = 0;
    departmentNotificationService.invalidateCache();
    emitDeviationsUpdated();
    if (deletedLinkedCapas && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('capa_actions_updated'));
    }
    return true;
  },
};
