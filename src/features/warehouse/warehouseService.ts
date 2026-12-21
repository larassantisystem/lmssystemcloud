import { GrnRecord, GrnStats, GrnPaginatedQuery, GrnPaginatedResponse } from './types/grnTypes';
import { supabase, isSupabaseConfigured } from '../../core/auth/supabaseClient';
import * as supabaseClient from '../../core/auth/supabaseClient';
import { calculateSamplingPlan } from '../quality/utils/milStd105e';
import { packGrnNotes, unpackGrnNotes } from '../../core/utils/qcStorageSync';
import { generateLotInternalNumber, normalizeLotNumber, calculateAutoRetestDate } from '../quality/utils/qcNumbering';
import { formatToIsoDateString } from '../../core/utils/dateUtils';
import { authService } from '../../core/auth/authService';
import { sanitizeRevertReason } from '../quality/utils/revertReasonUtils';

const WAREHOUSE_GRN_STORAGE_KEY = 'lsm_warehouse_grn_v1';

const defaultGrnRecords: GrnRecord[] = [];

export const UNRELEASED_QC_STATUSES = ['QUARANTINE', 'QUALITY_CONTROL_PROCESS', 'AWAITING_QM_AUTHORIZATION', 'REVERTED_TO_WAREHOUSE', 'DIKEMBALIKAN KE GUDANG'];
export const RELEASED_QC_STATUSES = ['PASSED', 'PASSED_WITH_DEVIATION', 'RELEASED', 'RELEASE_DEVIATION'];
export const REJECTED_QC_STATUSES = ['REJECTED'];

// In-memory runtime cache untuk efisiensi EGRESS (BUKAN local storage)
let inMemoryGrnRecords: GrnRecord[] = [];
let lastGrnFetchTime = 0;
const GRN_CACHE_TTL_MS = 10 * 60 * 1000; // 10 menit cache di RAM

// In-memory runtime cache per kueri paginasi
const paginatedGrnCache = new Map<string, { timestamp: number; data: GrnPaginatedResponse }>();
const PAGINATED_CACHE_TTL_MS = 10 * 60 * 1000; // 10 menit cache di RAM

interface GrnStatsAggregateResponse {
  stats: GrnStats;
  counts: {
    rawCount: number;
    packagingCount: number;
    revertedCount?: number;
    raw: { unreleasedCount: number; releasedCount: number };
    packaging: { unreleasedCount: number; releasedCount: number };
  };
}
let cachedGrnStatsAgg: { timestamp: number; data: GrnStatsAggregateResponse } | null = null;
let pendingGrnStatsAggPromise: Promise<GrnStatsAggregateResponse | null> | null = null;
const GRN_STATS_CACHE_TTL_MS = 60 * 1000;

const knownMissingColumns = new Set<string>();

/**
 * Builds standard Supabase payload conforming to the primary warehouse_grn schema
 * with snake_case column names (supplier_batch_number, purchase_order_number, expiration_date).
 */
function buildPrimarySupabasePayload(record: GrnRecord): Record<string, any> {
  const normalizedReceivedDate = formatToIsoDateString(record.receivedDate);
  const dateParts = normalizedReceivedDate.split('-');
  const yy = dateParts[0].length === 4 ? dateParts[0].slice(2) : dateParts[0];
  const mm = (dateParts[1] || '01').padStart(2, '0');
  const typeCode = record.materialType === 'raw' ? 'BB' : 'BK';
  const lotCode = `L${typeCode}${yy}${mm}001`;

  // Default expiration date if not set (packaging or materials with long shelf life)
  let expDate = record.expiryDate;
  if (!expDate) {
    const rDate = new Date(normalizedReceivedDate);
    rDate.setFullYear(rDate.getFullYear() + 2);
    expDate = rDate.toISOString().slice(0, 10);
  }
  const normalizedExpDate = formatToIsoDateString(expDate);

  const autoRetestDate = record.materialType === 'raw'
    ? (record.retestDate || calculateAutoRetestDate('raw', normalizedExpDate, normalizedReceivedDate))
    : null;
  const normalizedRetestDate = autoRetestDate ? formatToIsoDateString(autoRetestDate) : null;

  const rawQcStatus = (record.qcStatus as string) || 'QUARANTINE';
  const mappedQcStatus = (rawQcStatus === 'RELEASED' || rawQcStatus === 'RELEASE_DEVIATION') ? 'PASSED' : rawQcStatus;

  const payload: Record<string, any> = {
    grn_number: record.grnNumber,
    material_type: record.materialType === 'packaging' ? 'packaging' : 'raw',
    material_id: record.materialId || null,
    material_code: record.materialCode,
    material_name: record.materialName,
    delivery_note_number: record.deliveryNoteNumber || '-',
    purchase_order_number: record.poNumber || (record as any).purchaseOrderNumber || '-',
    supplier_batch_number: record.batchNumber || (record as any).supplierBatchNumber || '-',
    internal_lot_number: record.internalLotNumber || (record as any).internal_lot_number || lotCode,
    received_date: normalizedReceivedDate,
    expiration_date: normalizedExpDate,
    retest_date: normalizedRetestDate,
    quantity_received: Number(record.quantityReceived) || 0,
    unit: record.unit || 'kg',
    container_count: Number(record.containerCount) || 1,
    container_type: record.containerType || 'Drum / Zak',
    distributor: record.distributor || '-',
    manufacturer: record.manufacturer || '-',
    storage_location: record.storageLocation || 'Gudang Karantina',
    storage_conditions: record.storageConditions || null,
    qc_status: mappedQcStatus,
    qc_parameters_count: Number(record.qcParametersCount) || 0,
    seal_condition: ['intact', 'broken', 'tampered'].includes(record.sealCondition as string)
      ? record.sealCondition
      : 'intact',
    packaging_condition: ['clean', 'damaged', 'wet', 'contaminated'].includes(record.packagingCondition as string)
      ? record.packagingCondition
      : 'clean',
    coa_attachment: record.coaAttachment || null,
    received_by: record.receivedBy || 'Staf Gudang',
    received_by_nik: (record as any).receivedByNik || 'NIK-WH-001',
    notes: packGrnNotes(record.notes, record.qcPayload) || null,
  };

  // Conditionally include optional physical columns if they have values and are not known to be absent
  const sanitizedRevertReason = sanitizeRevertReason(record.revertReason);
  if (sanitizedRevertReason && !knownMissingColumns.has('revert_reason')) payload.revert_reason = sanitizedRevertReason;
  if (record.revertedBy && !knownMissingColumns.has('reverted_by')) payload.reverted_by = record.revertedBy;
  if (record.revertedAt && !knownMissingColumns.has('reverted_at')) payload.reverted_at = record.revertedAt;
  if (record.actualSampleSize !== undefined && record.actualSampleSize !== null && !knownMissingColumns.has('actual_sample_size')) {
    payload.actual_sample_size = Number(record.actualSampleSize);
  }
  if (record.actualSampleUnit && !knownMissingColumns.has('actual_sample_unit')) payload.actual_sample_unit = record.actualSampleUnit;
  if (record.sampledContainers && !knownMissingColumns.has('sampled_containers')) payload.sampled_containers = record.sampledContainers;
  if (record.sampledBy && !knownMissingColumns.has('sampled_by')) payload.sampled_by = record.sampledBy;
  if (record.samplingDateTime && !knownMissingColumns.has('sampling_date_time')) payload.sampling_date_time = record.samplingDateTime;
  if (record.coaDriveFileId && !knownMissingColumns.has('coa_drive_file_id')) payload.coa_drive_file_id = record.coaDriveFileId;
  if (record.coaDriveViewLink && !knownMissingColumns.has('coa_drive_view_link')) payload.coa_drive_view_link = record.coaDriveViewLink;

  const resolvedCurrentQty = Number(
    record.currentQuantity !== undefined
      ? record.currentQuantity
      : (record.qcPayload?.currentQuantity !== undefined
          ? record.qcPayload.currentQuantity
          : record.quantityReceived)
  );
  if (!isNaN(resolvedCurrentQty) && !knownMissingColumns.has('current_quantity')) {
    payload.current_quantity = resolvedCurrentQty;
  }

  return payload;
}

/**
 * Adaptive execution helper that catches PostgREST schema cache errors (PGRST204)
 * or Postgres column mismatch errors (42703), strips the non-existent column,
 * swaps column aliases when needed, and retries automatically.
 */
async function executeWithSchemaAdaptiveRetry(
  tableName: string,
  initialPayload: Record<string, any>,
  record: GrnRecord,
  mode: 'insert' | 'upsert'
): Promise<{ data: any; error: any }> {
  const payload = { ...initialPayload };
  // Remove any previously identified missing columns
  for (const col of knownMissingColumns) {
    delete payload[col];
  }

  let attempts = 0;
  const maxAttempts = 20;

  while (attempts < maxAttempts) {
    attempts++;
    let result: { data: any; error: any };

    if (mode === 'insert') {
      result = await supabase!.from(tableName).insert(payload).select('id, grn_number').single();
    } else {
      result = await supabase!.from(tableName).upsert(payload, { onConflict: 'grn_number' }).select('id, grn_number').single();
    }

    if (!result.error) {
      return result;
    }

    const error = result.error;
    const errMsg = error.message || '';

    // Handle check constraint error (code 23514: e.g. warehouse_grn_qc_status_check)
    if (
      error.code === '23514' ||
      errMsg.toLowerCase().includes('check constraint') ||
      errMsg.includes('warehouse_grn_qc_status_check')
    ) {
      console.warn(
        `[warehouseService] Check constraint violation on 'qc_status' ('${payload.qc_status}'). Applying adaptive status mapping (Attempt ${attempts})...`
      );
      const currentStatus = String(payload.qc_status || '').toUpperCase();
      if (currentStatus === 'RELEASED' || currentStatus === 'RELEASE_DEVIATION' || currentStatus === 'PASSED_WITH_DEVIATION') {
        payload.qc_status = 'PASSED';
      } else if (currentStatus === 'PASSED') {
        payload.qc_status = 'RELEASED';
      } else if (
        currentStatus === 'QUALITY_CONTROL_PROCESS' ||
        currentStatus === 'AWAITING_QM_AUTHORIZATION' ||
        currentStatus === 'REVERTED_TO_WAREHOUSE'
      ) {
        payload.qc_status = 'QUARANTINE';
      } else {
        payload.qc_status = 'QUARANTINE';
      }
      continue;
    }

    const isMissingColumn =
      error.code === 'PGRST204' ||
      error.code === '42703' ||
      errMsg.toLowerCase().includes('column') ||
      errMsg.includes('schema cache');

    if (!isMissingColumn) {
      return result;
    }

    // Extract column name from error:
    // e.g. "Could not find the 'batch_number' column of 'warehouse_grn' in the schema cache"
    // or SQLite/Cloudflare D1: "table warehouse_grn has no column named coa_drive_file_id: SQLITE_ERROR"
    const match =
      errMsg.match(/Could not find the ['"]([^'"]+)['"] column/i) ||
      errMsg.match(/has no column named\s+['"]?([a-zA-Z0-9_]+)['"]?/i) ||
      errMsg.match(/no such column:\s*['"]?([a-zA-Z0-9_]+)['"]?/i) ||
      errMsg.match(/column ['"]([^'"]+)['"]/i) ||
      errMsg.match(/['"]([^'"]+)['"] column/i);

    if (match && match[1]) {
      const missingCol = match[1];
      knownMissingColumns.add(missingCol);
      console.warn(`[warehouseService] Column '${missingCol}' not in Supabase schema. Adjusting payload (Attempt ${attempts})...`);
      delete payload[missingCol];

      // Handle common column alias swaps
      if (missingCol === 'supplier_batch_number' && !payload.batch_number && !knownMissingColumns.has('batch_number')) {
        payload.batch_number = record.batchNumber || '-';
      } else if (missingCol === 'purchase_order_number' && !payload.po_number && !knownMissingColumns.has('po_number')) {
        payload.po_number = record.poNumber || '-';
      } else if (missingCol === 'expiration_date' && !payload.expiry_date && !knownMissingColumns.has('expiry_date')) {
        payload.expiry_date = record.expiryDate || record.receivedDate;
      } else if (missingCol === 'batch_number' && !payload.supplier_batch_number && !knownMissingColumns.has('supplier_batch_number')) {
        payload.supplier_batch_number = record.batchNumber || '-';
      } else if (missingCol === 'po_number' && !payload.purchase_order_number && !knownMissingColumns.has('purchase_order_number')) {
        payload.purchase_order_number = record.poNumber || '-';
      } else if (missingCol === 'expiry_date' && !payload.expiration_date && !knownMissingColumns.has('expiration_date')) {
        payload.expiration_date = record.expiryDate || record.receivedDate;
      }
    } else {
      return result;
    }
  }

  // Final fallback attempt with basic essential payload
  const fallbackPayload: Record<string, any> = {
    grn_number: record.grnNumber,
    material_type: record.materialType === 'packaging' ? 'packaging' : 'raw',
    material_code: record.materialCode,
    material_name: record.materialName,
    received_date: record.receivedDate || new Date().toISOString().slice(0, 10),
    quantity_received: Number(record.quantityReceived) || 0,
    unit: record.unit || 'kg',
    qc_status: ((record.qcStatus as string) === 'RELEASED' || (record.qcStatus as string) === 'RELEASE_DEVIATION') ? 'PASSED' : (record.qcStatus || 'QUARANTINE'),
    notes: packGrnNotes(record.notes, record.qcPayload) || null,
  };

  if (mode === 'insert') {
    return await supabase!.from(tableName).insert(fallbackPayload).select('id, grn_number').single();
  } else {
    return await supabase!.from(tableName).upsert(fallbackPayload, { onConflict: 'grn_number' }).select('id, grn_number').single();
  }
}

function withTimeout<T>(promise: PromiseLike<T>, ms: number = 2500): Promise<T> {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Database query timed out after ${ms}ms`)), ms)
    ),
  ]);
}

function mapDbRowToGrnRecord(d: any): GrnRecord {
  const { userNotes, qcPayload } = unpackGrnNotes(d.notes);
  const unnormalizedLot = d.internal_lot_number || d.internalLotNumber || '';
  const normalizedLot = normalizeLotNumber(unnormalizedLot, d.received_date || d.receivedDate);

  const isOpnameGrn =
    (d.grn_number || '').startsWith('GRN-OPNAME-') ||
    (d.batch_number || '') === 'STK-OPNAME' ||
    (d.manufacturer || '') === 'Stock Opname Adjustment';

  const rawDbStatus = String(d.qc_status || d.qcStatus || '').toUpperCase();
  const payloadStatus = qcPayload?.status ? String(qcPayload.status).toUpperCase() : '';
  const serverQcReportStatus = String(d.qc_report_status || d.qcReportStatus || '').toUpperCase();

  // Check matching QC report in localStorage if available
  let localQcReportStatus = '';
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const rawQc = localStorage.getItem('lsm_qc_reports_v2');
      if (rawQc) {
        const parsed = JSON.parse(rawQc);
        if (Array.isArray(parsed)) {
          const matched = parsed.find((r: any) => 
            r.grnId === d.id || 
            r.grnNumber === (d.grn_number || d.grnNumber) ||
            r.id === d.id ||
            r.id === `qc-rep-${d.id}`
          );
          if (matched && matched.status) {
            localQcReportStatus = String(matched.status).toUpperCase();
          }
        }
      }
    } catch {}
  }

  const cleanedRevertReason = sanitizeRevertReason(d.revert_reason || d.revertReason || qcPayload?.revertReason);

  let resolvedQcStatus = 'QUARANTINE';
  if (isOpnameGrn) {
    resolvedQcStatus = 'RELEASED';
  } else if (
    serverQcReportStatus === 'REVERTED_TO_WAREHOUSE' ||
    payloadStatus === 'REVERTED_TO_WAREHOUSE' ||
    rawDbStatus === 'REVERTED_TO_WAREHOUSE' ||
    rawDbStatus === 'DIKEMBALIKAN KE GUDANG' ||
    localQcReportStatus === 'REVERTED_TO_WAREHOUSE' ||
    (Boolean(cleanedRevertReason) &&
      ![
        'QUARANTINE',
        'QUALITY_CONTROL_PROCESS',
        'AWAITING_QM_AUTHORIZATION',
        'PASSED',
        'PASSED_WITH_DEVIATION',
        'RELEASED',
        'RELEASE_DEVIATION',
        'REJECTED',
      ].includes(rawDbStatus))
  ) {
    resolvedQcStatus = 'REVERTED_TO_WAREHOUSE';
  } else if (
    rawDbStatus === 'PASSED' ||
    rawDbStatus === 'RELEASED' ||
    rawDbStatus === 'PASSED_WITH_DEVIATION' ||
    rawDbStatus === 'RELEASE_DEVIATION' ||
    payloadStatus === 'PASSED' ||
    payloadStatus === 'RELEASED' ||
    payloadStatus === 'PASSED_WITH_DEVIATION' ||
    payloadStatus === 'RELEASE_DEVIATION' ||
    localQcReportStatus === 'PASSED' ||
    localQcReportStatus === 'PASSED_WITH_DEVIATION' ||
    localQcReportStatus === 'RELEASED' ||
    localQcReportStatus === 'RELEASE_DEVIATION'
  ) {
    resolvedQcStatus = (
      rawDbStatus === 'PASSED_WITH_DEVIATION' ||
      payloadStatus === 'PASSED_WITH_DEVIATION' ||
      localQcReportStatus === 'PASSED_WITH_DEVIATION' ||
      rawDbStatus === 'RELEASE_DEVIATION' ||
      payloadStatus === 'RELEASE_DEVIATION'
    )
      ? 'PASSED_WITH_DEVIATION'
      : 'RELEASED';
  } else if (rawDbStatus === 'REJECTED' || payloadStatus === 'REJECTED' || localQcReportStatus === 'REJECTED') {
    resolvedQcStatus = 'REJECTED';
  } else if (payloadStatus === 'QUALITY_CONTROL_PROCESS' || rawDbStatus === 'QUALITY_CONTROL_PROCESS' || localQcReportStatus === 'QUALITY_CONTROL_PROCESS') {
    resolvedQcStatus = 'QUALITY_CONTROL_PROCESS';
  } else if (payloadStatus === 'AWAITING_QM_AUTHORIZATION' || rawDbStatus === 'AWAITING_QM_AUTHORIZATION' || localQcReportStatus === 'AWAITING_QM_AUTHORIZATION') {
    resolvedQcStatus = 'AWAITING_QM_AUTHORIZATION';
  } else {
    resolvedQcStatus = d.qc_status || d.qcStatus || 'QUARANTINE';
  }


  let coaAtt = (d as any).coa_attachment || (d as any).coaAttachment || (qcPayload as any)?.coaAttachment || '';
  let driveFileId = (d as any).coa_drive_file_id || (d as any).coaDriveFileId || (qcPayload as any)?.coaDriveFileId;
  let driveViewLink = (d as any).coa_drive_view_link || (d as any).coaDriveViewLink || (qcPayload as any)?.coaDriveViewLink;

  // Auto-parse if coa_attachment contains a Drive link or JSON metadata
  if (coaAtt && typeof coaAtt === 'string') {
    if (coaAtt.startsWith('{') && coaAtt.endsWith('}')) {
      try {
        const parsed = JSON.parse(coaAtt);
        if (parsed.fileId) driveFileId = parsed.fileId;
        if (parsed.viewLink) driveViewLink = parsed.viewLink;
        if (parsed.fileName) coaAtt = parsed.fileName;
      } catch (_) {}
    } else if (coaAtt.includes('drive.google.com/file/d/')) {
      const match = coaAtt.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (match && match[1]) {
        driveFileId = match[1];
        driveViewLink = coaAtt;
      }
    }
  }

  const rawMatTypeStr = String(d.material_type || d.materialType || 'raw').trim().toLowerCase();
  const normalizedMaterialType: 'raw' | 'packaging' =
    rawMatTypeStr === 'packaging' ||
    rawMatTypeStr === 'pm' ||
    rawMatTypeStr === 'bk' ||
    rawMatTypeStr === 'bahan kemas' ||
    rawMatTypeStr === 'packaging_material' ||
    rawMatTypeStr.includes('kemas') ||
    rawMatTypeStr.includes('pack')
      ? 'packaging'
      : 'raw';

  return {
    id: d.id,
    grnNumber: d.grn_number || d.grnNumber,
    internalLotNumber: normalizedLot,
    materialType: normalizedMaterialType,
    materialId: d.material_id || d.materialId || '',
    materialCode: d.material_code || d.materialCode,
    materialName: d.material_name || d.materialName,
    manufacturer: d.manufacturer || '-',
    distributor: d.distributor || '-',
    poNumber: d.purchase_order_number || d.po_number || d.poNumber || '-',
    deliveryNoteNumber: d.delivery_note_number || d.deliveryNoteNumber || '-',
    batchNumber: d.supplier_batch_number || d.batch_number || d.batchNumber || '-',
    receivedDate: d.received_date || d.receivedDate,
    expiryDate: d.expiration_date || d.expiry_date || d.expiryDate,
    retestDate:
      d.retest_date ||
      d.retestDate ||
      qcPayload?.retestDate ||
      ((d.material_type || d.materialType || 'raw') === 'raw'
        ? calculateAutoRetestDate('raw', d.expiration_date || d.expiry_date || d.expiryDate, d.received_date || d.receivedDate)
        : undefined),
    quantityReceived: Number(d.quantity_received || d.quantityReceived || 0),
    currentQuantity: Number(d.current_quantity || 0) > 0
      ? Number(d.current_quantity)
      : (Number(qcPayload?.currentQuantity || 0) > 0
          ? Number(qcPayload?.currentQuantity)
          : Number(d.quantity_received || d.quantityReceived || 0)),
    unit: d.unit || 'kg',
    containerCount: Number(d.container_count || d.containerCount || 1),
    containerType: d.container_type || d.containerType || 'Drum / Zak',
    storageLocation: d.storage_location || d.storageLocation || 'Gudang Karantina',
    storageConditions: d.storage_conditions || d.storageConditions,
    qcStatus: resolvedQcStatus as any,
    qcParametersCount: Number(d.qc_parameters_count || d.qcParametersCount || 0),
    receivedBy: d.received_by || d.receivedBy || 'Staf Gudang',
    createdAt: d.created_at || d.createdAt || new Date().toISOString(),
    notes: userNotes,
    qcPayload: qcPayload || undefined,
    revertReason: cleanedRevertReason,
    revertedBy: d.reverted_by || d.revertedBy || qcPayload?.revertedBy,
    revertedAt: d.reverted_at || d.revertedAt || qcPayload?.revertedAt,
    actualSampleSize: d.actual_sample_size !== undefined && d.actual_sample_size !== null
      ? Number(d.actual_sample_size)
      : (qcPayload?.actualSampleSize !== undefined ? qcPayload.actualSampleSize : d.actualSampleSize),
    actualSampleUnit: d.actual_sample_unit || qcPayload?.actualSampleUnit || d.actualSampleUnit,
    sampledContainers: d.sampled_containers || qcPayload?.sampledContainers || d.sampledContainers,
    sampledBy: d.sampled_by || qcPayload?.sampledBy || d.sampledBy,
    samplingDateTime: d.sampling_date_time || qcPayload?.samplingDateTime || d.samplingDateTime,
    sealCondition: d.seal_condition,
    packagingCondition: d.packaging_condition,
    coaAttachment: coaAtt || undefined,
    coaDriveFileId: driveFileId || undefined,
    coaDriveViewLink: driveViewLink || undefined,
  };
}

export const warehouseService = {
  /**
   * Audit Supabase connection and table status
   */
  auditDatabaseStatus: async (): Promise<{
    isConfigured: boolean;
    tableExists: boolean;
    supabaseCount: number;
    localCount: number;
    error: string | null;
  }> => {
    const local = warehouseService.getLocalRecords();
    if (!isSupabaseConfigured || !supabase) {
      return {
        isConfigured: false,
        tableExists: false,
        supabaseCount: 0,
        localCount: local.length,
        error: 'Supabase URL atau Anon Key belum dikonfigurasi pada environment variable.',
      };
    }

    try {
      const { count, error } = await supabase
        .from('warehouse_grn')
        .select('id', { count: 'exact', head: true });

      if (error) {
        return {
          isConfigured: true,
          tableExists: false,
          supabaseCount: 0,
          localCount: local.length,
          error: `[${error.code}] ${error.message}`,
        };
      }

      return {
        isConfigured: true,
        tableExists: true,
        supabaseCount: count ?? 0,
        localCount: local.length,
        error: null,
      };
    } catch (err: any) {
      return {
        isConfigured: true,
        tableExists: false,
        supabaseCount: 0,
        localCount: local.length,
        error: err.message || String(err),
      };
    }
  },

  /**
   * Audit tabel public.stock_movements di Supabase (Opsi 2)
   */
  auditStockMovementsStatus: async (): Promise<{
    isConfigured: boolean;
    tableExists: boolean;
    movementsCount: number;
    error: string | null;
  }> => {
    if (!isSupabaseConfigured || !supabase) {
      return {
        isConfigured: false,
        tableExists: false,
        movementsCount: 0,
        error: 'Supabase URL atau Anon Key belum terkonfigurasi.',
      };
    }
    try {
      const { count, error } = await supabase
        .from('stock_movements')
        .select('id', { count: 'exact', head: true });

      if (error) {
        return {
          isConfigured: true,
          tableExists: false,
          movementsCount: 0,
          error: `[${error.code}] ${error.message}`,
        };
      }
      return {
        isConfigured: true,
        tableExists: true,
        movementsCount: count ?? 0,
        error: null,
      };
    } catch (err: any) {
      return {
        isConfigured: true,
        tableExists: false,
        movementsCount: 0,
        error: err.message || String(err),
      };
    }
  },

  /**
   * Sync all local records to Supabase table
   */
  syncLocalToSupabase: async (): Promise<{
    syncedCount: number;
    failedCount: number;
    error?: string;
  }> => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Supabase belum terkonfigurasi.');
    }

    const localRecords = warehouseService.getLocalRecords();
    if (localRecords.length === 0) {
      return { syncedCount: 0, failedCount: 0 };
    }

    let syncedCount = 0;
    let failedCount = 0;
    let lastErr = '';

    for (const record of localRecords) {
      const initialPayload = buildPrimarySupabasePayload(record);
      const { error } = await executeWithSchemaAdaptiveRetry(
        'warehouse_grn',
        initialPayload,
        record,
        'upsert'
      );

      if (error) {
        failedCount++;
        lastErr = `[${error.code}] ${error.message}`;
      } else {
        syncedCount++;
      }
    }

    return { syncedCount, failedCount, error: lastErr || undefined };
  },

  /**
   * Helper to retrieve localStorage records safely
   */
  getLocalRecords: (): GrnRecord[] => {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = localStorage.getItem('lsm_warehouse_grn_v1');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      } catch {}
    }
    return [];
  },

  invalidateCache: () => {
    lastGrnFetchTime = 0;
    paginatedGrnCache.clear();
    cachedGrnStatsAgg = null;
  },

  getGrnRecords: async (forceRefresh = false, releaseGroup: 'unreleased' | 'released' | 'all' = 'all'): Promise<GrnRecord[]> => {
    const isCacheValid = !forceRefresh && inMemoryGrnRecords.length > 0 && (Date.now() - lastGrnFetchTime < GRN_CACHE_TTL_MS);
    if (!isCacheValid) {
      // Prioritize Cloudflare D1
      if (supabaseClient.isCloudflareConfigured) {
        try {
          // Fetch from D1 API - query summary columns including notes for qcPayload unpack
          const response = await fetch('/api/d1/query', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
              sql: 'SELECT id, grn_number, material_type, material_code, material_name, manufacturer, distributor, delivery_note_number, purchase_order_number, supplier_batch_number, batch_number, internal_lot_number, received_date, expiration_date, quantity_received, unit, container_count, container_type, qc_status, coa_attachment, coa_drive_file_id, coa_drive_view_link, revert_reason, reverted_by, reverted_at, notes, created_at FROM warehouse_grn ORDER BY created_at DESC LIMIT 2000', 
              params: [] 
            })
          });
          const data = await response.json();
          if (data.results) {
            const mapped = data.results.map((d: any) => ({
               ...d,
               grnNumber: d.grn_number,
               materialType: d.material_type,
               materialCode: d.material_code,
               materialName: d.material_name,
               // ... map other fields
            })).map(mapDbRowToGrnRecord);
            inMemoryGrnRecords = mapped;
            lastGrnFetchTime = Date.now();
          }
        } catch (err) {
          console.warn('[warehouseService] D1 fetch failed:', err);
        }
      }

      if (inMemoryGrnRecords.length === 0 && isSupabaseConfigured && supabase) {
        try {
          let { data, error }: { data: any; error: any } = await withTimeout(
            supabase
              .from('warehouse_grn')
              .select('id, grn_number, material_type, material_code, material_name, manufacturer, distributor, delivery_note_number, purchase_order_number, supplier_batch_number, batch_number, internal_lot_number, received_date, expiration_date, quantity_received, current_quantity, unit, container_count, container_type, qc_status, revert_reason, reverted_by, reverted_at, notes, created_at')
              .order('created_at', { ascending: false })
              .limit(2000),
            15000
          );

          if (error && (error.code === 'PGRST204' || error.message?.includes('column') || error.message?.includes('schema cache'))) {
            const fallbackRes = await supabase
              .from('warehouse_grn')
              .select('id, grn_number, material_type, material_code, material_name, internal_lot_number, received_date, quantity_received, unit, qc_status, notes, created_at')
              .order('created_at', { ascending: false })
              .limit(2000);
            data = fallbackRes.data;
            error = fallbackRes.error;
          }

          if (!error && data && data.length > 0) {
            const mapped: GrnRecord[] = data
              .filter((d: any) => d.grn_number !== 'SYSTEM-STOCK-LEDGER')
              .map(mapDbRowToGrnRecord);

            inMemoryGrnRecords = mapped;
            lastGrnFetchTime = Date.now();
          } else if (error) {
            console.warn('[warehouseService] Supabase GRN query warning:', error.message);
          }
        } catch (err) {
          console.warn('[warehouseService] Supabase GRN fetch error:', err);
        }
      }

      if (inMemoryGrnRecords.length === 0) {
        inMemoryGrnRecords = warehouseService.getLocalRecords();
      }
    }

    if (releaseGroup === 'unreleased') {
      return inMemoryGrnRecords.filter((r) => UNRELEASED_QC_STATUSES.includes(r.qcStatus));
    }
    if (releaseGroup === 'released') {
      return inMemoryGrnRecords.filter((r) => RELEASED_QC_STATUSES.includes(r.qcStatus));
    }
    return inMemoryGrnRecords;
  },

  getGrnListSummary: async (limit = 2000): Promise<GrnRecord[]> => {
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('warehouse_grn')
          .select('id, grn_number, material_type, material_code, material_name, received_date, quantity_received, unit, qc_status, created_at')
          .order('created_at', { ascending: false })
          .limit(limit);

        if (!error && data) {
          return data.map(mapDbRowToGrnRecord);
        }
      } catch (err) {
        console.warn('[warehouseService] GRN summary fetch error:', err);
      }
    }
    return (await warehouseService.getGrnRecords()).slice(0, limit);
  },

  getGrnStatsAggregate: async (forceRefresh = false): Promise<GrnStatsAggregateResponse | null> => {
    if (!forceRefresh && cachedGrnStatsAgg && (Date.now() - cachedGrnStatsAgg.timestamp < GRN_STATS_CACHE_TTL_MS)) {
      return cachedGrnStatsAgg.data;
    }
    if (!forceRefresh && pendingGrnStatsAggPromise) {
      return pendingGrnStatsAggPromise;
    }

    pendingGrnStatsAggPromise = (async () => {
      try {
        const res = await fetch('/api/grn/stats');
        if (res.ok) {
          const json = await res.json();
          if (json?.stats && json?.counts) {
            const payload: GrnStatsAggregateResponse = {
              stats: json.stats,
              counts: json.counts,
            };
            cachedGrnStatsAgg = { timestamp: Date.now(), data: payload };
            return payload;
          }
        }
      } catch (err) {
        console.warn('[warehouseService] /api/grn/stats fallback:', err);
      }

      // Fallback using cached or fetched GRN list only if /api/grn/stats fails
      try {
        const allRecords = await warehouseService.getGrnRecords(false, 'all');
        const stats = warehouseService.calculateStats(allRecords);
        const isPkg = (r: GrnRecord) => {
          const t = String(r.materialType || '').toLowerCase().trim();
          return t === 'packaging' || t === 'pm' || t === 'bk' || t.includes('kemas');
        };
        const rawList = allRecords.filter((r) => !isPkg(r));
        const pkgList = allRecords.filter(isPkg);
        const payload: GrnStatsAggregateResponse = {
          stats,
          counts: {
            rawCount: rawList.length,
            packagingCount: pkgList.length,
            revertedCount: allRecords.filter((r) => r.qcStatus === 'REVERTED_TO_WAREHOUSE').length,
            raw: {
              unreleasedCount: rawList.filter((r) => UNRELEASED_QC_STATUSES.includes(r.qcStatus)).length,
              releasedCount: rawList.filter((r) => RELEASED_QC_STATUSES.includes(r.qcStatus)).length,
            },
            packaging: {
              unreleasedCount: pkgList.filter((r) => UNRELEASED_QC_STATUSES.includes(r.qcStatus)).length,
              releasedCount: pkgList.filter((r) => RELEASED_QC_STATUSES.includes(r.qcStatus)).length,
            },
          },
        };
        cachedGrnStatsAgg = { timestamp: Date.now(), data: payload };
        return payload;
      } catch {
        return null;
      }
    })().finally(() => {
      pendingGrnStatsAggPromise = null;
    });

    return pendingGrnStatsAggPromise;
  },

  getGrnStatsServer: async (forceRefresh = false): Promise<GrnStats | null> => {
    const agg = await warehouseService.getGrnStatsAggregate(forceRefresh);
    return agg?.stats || null;
  },

  getGrnCategoryCounts: async (forceRefresh = false): Promise<{ rawCount: number; packagingCount: number; revertedCount: number }> => {
    const agg = await warehouseService.getGrnStatsAggregate(forceRefresh);
    return {
      rawCount: agg?.counts?.rawCount ?? 0,
      packagingCount: agg?.counts?.packagingCount ?? 0,
      revertedCount: agg?.counts?.revertedCount ?? agg?.stats?.revertedToWarehouse ?? 0,
    };
  },

  getGrnGroupCounts: async (materialType?: 'raw' | 'packaging', forceRefresh = false): Promise<{ unreleasedCount: number; releasedCount: number }> => {
    const agg = await warehouseService.getGrnStatsAggregate(forceRefresh);
    if (!agg?.counts) return { unreleasedCount: 0, releasedCount: 0 };
    if (materialType === 'packaging') return agg.counts.packaging;
    if (materialType === 'raw') return agg.counts.raw;
    return {
      unreleasedCount: agg.counts.raw.unreleasedCount + agg.counts.packaging.unreleasedCount,
      releasedCount: agg.counts.raw.releasedCount + agg.counts.packaging.releasedCount,
    };
  },

  /**
   * Mengambil data LENGKAP untuk satu GRN secara on-demand saat pengguna membuka detail
   * (SELECT * FROM warehouse_grn WHERE id = ? OR grn_number = ? LIMIT 1).
   */
  getGrnDetail: async (idOrGrnNumber: string): Promise<GrnRecord | null> => {
    if (!idOrGrnNumber) return null;
    const cleanKey = String(idOrGrnNumber).trim();

    // 1. Prioritas endpoint server /api/grn?id=... (melakukan SELECT * di D1 untuk 1 kode GRN)
    try {
      const res = await fetch(`/api/grn?id=${encodeURIComponent(cleanKey)}`);
      if (res.ok) {
        const json = await res.json();
        if (json.data) {
          const fullRecord = mapDbRowToGrnRecord(json.data);
          const idx = inMemoryGrnRecords.findIndex(
            (r) => r.id === fullRecord.id || r.grnNumber === fullRecord.grnNumber
          );
          if (idx !== -1) {
            inMemoryGrnRecords[idx] = { ...inMemoryGrnRecords[idx], ...fullRecord };
          }
          return fullRecord;
        }
      }
    } catch (err) {
      console.warn('[warehouseService] /api/grn?id detail fetch notice:', err);
    }

    // 2. Direct Cloudflare D1 query fallback
    if (supabaseClient.isCloudflareConfigured) {
      try {
        const response = await fetch('/api/d1/query', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sql: 'SELECT * FROM warehouse_grn WHERE id = ? OR grn_number = ? LIMIT 1',
            params: [cleanKey, cleanKey],
          }),
        });
        const data = await response.json();
        if (data.results && data.results.length > 0) {
          const fullRecord = mapDbRowToGrnRecord(data.results[0]);
          return fullRecord;
        }
      } catch (err) {
        console.warn('[warehouseService] D1 direct detail query notice:', err);
      }
    }

    // 3. Supabase fallback
    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase
          .from('warehouse_grn')
          .select('*')
          .or(`id.eq.${cleanKey},grn_number.eq.${cleanKey}`)
          .maybeSingle();

        if (!error && data) {
          return mapDbRowToGrnRecord(data);
        }
      } catch (err) {
        console.warn('[warehouseService] Supabase getGrnDetail notice:', err);
      }
    }

    return inMemoryGrnRecords.find((r) => r.id === cleanKey || r.grnNumber === cleanKey) || null;
  },

  getGrnRecordById: async (id: string): Promise<GrnRecord | null> => {
    return await warehouseService.getGrnDetail(id);
  },

  /**
   * Server-Side Pagination untuk tabel Penerimaan Barang (GRN).
   * Menarik hanya sejumlah halaman (misal 25 baris) dari Supabase (.range(from, to))
   * dan menghitung total baris akurat menggunakan { count: 'exact' } untuk efisiensi maksimal Egress.
   */
  getGrnRecordsPaginated: async (params: GrnPaginatedQuery = {}): Promise<GrnPaginatedResponse> => {
    const {
      page = 1,
      pageSize = 25,
      materialType = 'all',
      status = 'ALL',
      releaseGroup = 'all',
      search = '',
      forceRefresh = false,
    } = params;

    const cacheKey = `${page}_${pageSize}_${materialType}_${status}_${releaseGroup}_${search.trim().toLowerCase()}`;
    const cached = paginatedGrnCache.get(cacheKey);
    if (!forceRefresh && cached && (Date.now() - cached.timestamp < PAGINATED_CACHE_TTL_MS)) {
      return cached.data;
    }

    // 1. Prioritaskan endpoint server-side /api/grn (D1 dengan caching, full column projection & releaseGroup)
    try {
      const qParams = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (materialType && materialType !== 'all') qParams.set('materialType', materialType);
      if (status && status !== 'ALL') qParams.set('status', status);
      if (releaseGroup && releaseGroup !== 'all') qParams.set('releaseGroup', releaseGroup);
      if (search && search.trim()) qParams.set('search', search.trim());

      const res = await fetch(`/api/grn?${qParams.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const records: GrnRecord[] = (data.records || [])
          .filter((d: any) => d.grn_number !== 'SYSTEM-STOCK-LEDGER')
          .map(mapDbRowToGrnRecord);

        const result: GrnPaginatedResponse = {
          records,
          totalItems: Number(data.totalItems) || records.length,
          totalPages: Number(data.totalPages) || 1,
          page,
          pageSize,
        };

        paginatedGrnCache.set(cacheKey, { timestamp: Date.now(), data: result });
        return result;
      }
    } catch (apiErr) {
      console.warn('[warehouseService] /api/grn fetch notice, switching to fallback:', apiErr);
    }

    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    // 2. Fallback dari memori cache
    let list = inMemoryGrnRecords.length > 0 ? inMemoryGrnRecords : await warehouseService.getGrnRecords();
    if (materialType && materialType !== 'all') {
      list = list.filter((r) => {
        const normalizedType = String(r.materialType || '').toLowerCase().trim();
        const isPackaging = normalizedType === 'packaging' || normalizedType === 'pm' || normalizedType === 'bk' || normalizedType.includes('kemas');
        return materialType === 'packaging' ? isPackaging : !isPackaging;
      });
    }
    if (status && status !== 'ALL') {
      if (status === 'PASSED' || status === 'RELEASED') {
        list = list.filter((r) => r.qcStatus === 'PASSED' || r.qcStatus === 'RELEASED' || r.qcStatus === 'PASSED_WITH_DEVIATION' || r.qcStatus === 'RELEASE_DEVIATION');
      } else {
        list = list.filter((r) => r.qcStatus === status);
      }
    } else if (releaseGroup && releaseGroup !== 'all') {
      if (releaseGroup === 'unreleased') {
        list = list.filter((r) => UNRELEASED_QC_STATUSES.includes(r.qcStatus));
      } else if (releaseGroup === 'released') {
        list = list.filter((r) => RELEASED_QC_STATUSES.includes(r.qcStatus));
      }
    }
    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((r) =>
        r.grnNumber.toLowerCase().includes(q) ||
        r.materialCode.toLowerCase().includes(q) ||
        r.materialName.toLowerCase().includes(q) ||
        r.distributor.toLowerCase().includes(q) ||
        r.manufacturer.toLowerCase().includes(q) ||
        (r.batchNumber && r.batchNumber.toLowerCase().includes(q)) ||
        (r.internalLotNumber && r.internalLotNumber.toLowerCase().includes(q))
      );
    }
    const totalItems = list.length;
    const totalPages = Math.ceil(totalItems / pageSize) || 1;
    const sliced = list.slice(from, to + 1);

    const fallbackResult: GrnPaginatedResponse = {
      records: sliced,
      totalItems,
      totalPages,
      page,
      pageSize,
    };

    paginatedGrnCache.set(cacheKey, { timestamp: Date.now(), data: fallbackResult });
    return fallbackResult;
  },

  saveGrnRecord: async (
    record: Omit<GrnRecord, 'id' | 'createdAt'> & { grnNumber?: string }
  ): Promise<GrnRecord> => {
    const existing = await warehouseService.getGrnRecords();

    // Format: GRN-BB-YYMMDD-XX atau GRN-BK-YYMMDD-XX
    const dateParts = (record.receivedDate || new Date().toISOString().slice(0, 10)).split('-');
    const yy = dateParts[0].length === 4 ? dateParts[0].slice(2) : dateParts[0];
    const mm = (dateParts[1] || '01').padStart(2, '0');
    const dd = (dateParts[2] || '01').padStart(2, '0');
    const dateCode = `${yy}${mm}${dd}`;

    const typePrefix = record.materialType === 'raw' ? 'GRN-BB' : 'GRN-BK';
    const targetPrefix = `${typePrefix}-${dateCode}-`;

    let maxSeq = 0;
    existing.forEach((r) => {
      if (r.grnNumber && r.grnNumber.startsWith(targetPrefix)) {
        const parts = r.grnNumber.split('-');
        const lastPart = parts[parts.length - 1];
        const num = parseInt(lastPart, 10);
        if (!isNaN(num) && num > maxSeq) {
          maxSeq = num;
        }
      }
    });

    let grnNumber = record.grnNumber;
    if (!grnNumber) {
      const nextSeq = String(maxSeq + 1).padStart(2, '0');
      grnNumber = `${targetPrefix}${nextSeq}`;
    }

    const internalLotNumber = normalizeLotNumber(
      record.internalLotNumber?.trim() ||
      generateLotInternalNumber(record.materialType, existing, record.receivedDate)
    );

    const newRecord: GrnRecord = {
      ...record,
      id: `grn-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
      grnNumber,
      internalLotNumber,
      currentQuantity: record.currentQuantity !== undefined ? Number(record.currentQuantity) : Number(record.quantityReceived),
      createdAt: new Date().toISOString(),
    };

    // Save to Supabase if configured with schema adaptive retry
    if (isSupabaseConfigured && supabase) {
      let insertAttempts = 0;
      let currentGrnNumber = grnNumber;
      let currentMaxSeq = maxSeq;

      while (insertAttempts < 5) {
        insertAttempts++;
        try {
          const newRecordWithGrn = { ...newRecord, grnNumber: currentGrnNumber };
          const initialPayload = buildPrimarySupabasePayload(newRecordWithGrn);
          const { data, error } = await executeWithSchemaAdaptiveRetry(
            'warehouse_grn',
            initialPayload,
            newRecordWithGrn,
            'insert'
          );

          if (error) {
            if (error.code === '23505' || error.message?.includes('duplicate key value')) {
              // Duplicate GRN Number, increment seq and retry
              if (record.grnNumber) {
                 // If explicitly provided, just append a random string to avoid targetPrefix reset
                 currentGrnNumber = `${record.grnNumber}-${Math.random().toString(36).substr(2, 4).toUpperCase()}`;
              } else {
                 currentMaxSeq++;
                 currentGrnNumber = `${targetPrefix}${String(currentMaxSeq + 1).padStart(2, '0')}`;
              }
              continue;
            }
            console.error('[warehouseService] Supabase insert error:', error);
            throw new Error(`Gagal menyimpan ke database: ${error.message}`);
          } else if (data && data.id) {
            newRecord.id = data.id;
            newRecord.grnNumber = currentGrnNumber;
            console.log('[warehouseService] Sukses menyimpan GRN ke Supabase ID:', data.id);
            break;
          }
        } catch (err: any) {
          console.error('[warehouseService] Supabase GRN insert exception:', err);
          if (insertAttempts >= 5) {
            throw err;
          }
        }
      }
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('warehouse_grn_updated', { detail: { id: newRecord.id, record: newRecord } }));
    }

    // Perbarui in-memory cache secara langsung (0 byte tambahan egress)
    inMemoryGrnRecords = [newRecord, ...inMemoryGrnRecords.filter((r) => r.id !== newRecord.id && r.grnNumber !== newRecord.grnNumber)];
    lastGrnFetchTime = Date.now();
    paginatedGrnCache.clear();

    // Persist to local storage across browser refreshes
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(WAREHOUSE_GRN_STORAGE_KEY, JSON.stringify(inMemoryGrnRecords));
      } catch {}
    }

    // Direct background sync to Cloudflare D1 Local SQLite Engine
    try {
      fetch('/api/grn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newRecord),
      }).catch(() => {});
    } catch {}

    return newRecord;
  },

  updateGrnRecord: async (
    id: string,
    updatedData: Partial<GrnRecord>
  ): Promise<GrnRecord> => {
    const existing = await warehouseService.getGrnRecords();
    let index = existing.findIndex(
      (item) =>
        item.id === id ||
        item.grnNumber === id ||
        (item.internalLotNumber && item.internalLotNumber === id) ||
        id === `qc-rep-${item.id}` ||
        (item.id && id.endsWith(item.id)) ||
        (updatedData.grnNumber && item.grnNumber === updatedData.grnNumber)
    );

    if (index === -1) {
      console.warn('[warehouseService] Catatan GRN tidak ditemukan secara langsung dengan ID:', id);
      if (updatedData.grnNumber) {
        index = existing.findIndex((item) => item.grnNumber === updatedData.grnNumber);
      }
    }

    if (index === -1) {
      throw new Error(`Catatan GRN (${id}) tidak ditemukan.`);
    }

    const matchedItem = existing[index];

    // Protect against concurrency: retrieve current remote row to preserve remote payload
    let remotePayload: any = null;
    if (isSupabaseConfigured && supabase) {
      try {
        const isUuid = Boolean(matchedItem.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(matchedItem.id));
        const query = supabase
          .from('warehouse_grn')
          .select('notes, internal_lot_number, qc_status');
        const { data: remoteRow } = isUuid
          ? await query.eq('id', matchedItem.id).maybeSingle()
          : await query.eq('grn_number', matchedItem.grnNumber).maybeSingle();

        if (remoteRow?.notes) {
          const { userNotes, qcPayload } = unpackGrnNotes(remoteRow.notes);
          if (qcPayload && !updatedData.qcPayload) {
            remotePayload = qcPayload;
          }
          if (userNotes && updatedData.notes === undefined) {
            matchedItem.notes = userNotes;
          }
        }
      } catch (e) {
        console.warn('[warehouseService] Pre-fetch remote row warning:', e);
      }
    }

    const baseQcPayload =
      updatedData.qcPayload !== undefined
        ? updatedData.qcPayload
        : (matchedItem.qcPayload || remotePayload);

    const resolvedPayload =
      baseQcPayload && updatedData.qcStatus
        ? {
            ...baseQcPayload,
            status: updatedData.qcStatus,
            revertReason: sanitizeRevertReason(
              updatedData.revertReason !== undefined ? updatedData.revertReason : matchedItem.revertReason
            ),
            revertedBy: updatedData.revertedBy !== undefined ? updatedData.revertedBy : matchedItem.revertedBy,
            revertedAt: updatedData.revertedAt !== undefined ? updatedData.revertedAt : matchedItem.revertedAt,
          }
        : baseQcPayload;

    const updatedRecord: GrnRecord = {
      ...matchedItem,
      ...updatedData,
      revertReason: sanitizeRevertReason(
        updatedData.revertReason !== undefined ? updatedData.revertReason : matchedItem.revertReason
      ),
      currentQuantity: updatedData.currentQuantity !== undefined
        ? Number(updatedData.currentQuantity)
        : (updatedData.qcPayload?.currentQuantity !== undefined
            ? Number(updatedData.qcPayload.currentQuantity)
            : (matchedItem.currentQuantity !== undefined
                ? Number(matchedItem.currentQuantity)
                : Number(matchedItem.quantityReceived))),
      qcPayload: resolvedPayload,
    };

    if (isSupabaseConfigured && supabase) {
      try {
        const payload = buildPrimarySupabasePayload(updatedRecord);
        const { error } = await executeWithSchemaAdaptiveRetry(
          'warehouse_grn',
          payload,
          updatedRecord,
          'upsert'
        );
        if (error) {
          console.warn('[warehouseService] Adaptive update to Supabase failed:', error);
        } else {
          console.log('[warehouseService] GRN successfully synced to Supabase:', updatedRecord.grnNumber);
        }
      } catch (e) {
        console.warn('[warehouseService] Failed to update Supabase record:', e);
      }
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('warehouse_grn_updated', { detail: { id, record: updatedRecord } }));
    }

    // Perbarui in-memory cache secara langsung
    const foundIdx = inMemoryGrnRecords.findIndex((r) => r.id === id || r.grnNumber === id || r.id === updatedRecord.id);
    if (foundIdx >= 0) {
      inMemoryGrnRecords[foundIdx] = updatedRecord;
    } else {
      inMemoryGrnRecords = [updatedRecord, ...inMemoryGrnRecords];
    }
    lastGrnFetchTime = Date.now();
    paginatedGrnCache.clear();
    cachedGrnStatsAgg = null;

    // Persist to local storage across browser refreshes
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(WAREHOUSE_GRN_STORAGE_KEY, JSON.stringify(inMemoryGrnRecords));
      } catch {}
    }

    // Direct sync to Cloudflare D1 Local SQLite Engine (GRN + linked QC status)
    try {
      await fetch('/api/grn', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: updatedRecord.id,
          grnNumber: updatedRecord.grnNumber,
          grn_number: updatedRecord.grnNumber,
          qcStatus: updatedRecord.qcStatus,
          qc_status: updatedRecord.qcStatus,
          notes: packGrnNotes(updatedRecord.notes, updatedRecord.qcPayload) || updatedRecord.notes,
          manufacturer: updatedRecord.manufacturer,
          distributor: updatedRecord.distributor,
          batchNumber: updatedRecord.batchNumber,
          deliveryNoteNumber: updatedRecord.deliveryNoteNumber,
          poNumber: updatedRecord.poNumber,
          quantityReceived: updatedRecord.quantityReceived,
          unit: updatedRecord.unit,
          containerCount: updatedRecord.containerCount,
          containerType: updatedRecord.containerType,
          receivedDate: updatedRecord.receivedDate,
          expiryDate: updatedRecord.expiryDate,
          storageLocation: updatedRecord.storageLocation,
          storageConditions: updatedRecord.storageConditions,
          currentQuantity: updatedRecord.currentQuantity,
          current_quantity: updatedRecord.currentQuantity,
          revertReason: sanitizeRevertReason(updatedRecord.revertReason) || null,
          revert_reason: sanitizeRevertReason(updatedRecord.revertReason) || null,
          revertedBy: updatedRecord.revertedBy || null,
          reverted_by: updatedRecord.revertedBy || null,
          revertedAt: updatedRecord.revertedAt || null,
          reverted_at: updatedRecord.revertedAt || null,
          sampledContainers: updatedRecord.sampledContainers || null,
          sampled_containers: updatedRecord.sampledContainers || null,
          sampledBy: updatedRecord.sampledBy || null,
          sampled_by: updatedRecord.sampledBy || null,
          samplingDateTime: updatedRecord.samplingDateTime || null,
          sampling_date_time: updatedRecord.samplingDateTime || null,
          coaAttachment: updatedRecord.coaAttachment || null,
          coa_attachment: updatedRecord.coaAttachment || null,
          coaDriveFileId: updatedRecord.coaDriveFileId || null,
          coa_drive_file_id: updatedRecord.coaDriveFileId || null,
          coaDriveViewLink: updatedRecord.coaDriveViewLink || null,
          coa_drive_view_link: updatedRecord.coaDriveViewLink || null,
        }),
      }).catch(() => {});

      if (updatedData.qcStatus) {
        await fetch('/api/qc/status', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: updatedRecord.id,
            grnId: updatedRecord.id,
            grnNumber: updatedRecord.grnNumber,
            status: updatedData.qcStatus,
            batchNumber: updatedRecord.batchNumber,
            manufacturer: updatedRecord.manufacturer,
            distributor: updatedRecord.distributor,
            quantityReceived: updatedRecord.quantityReceived,
            unit: updatedRecord.unit,
            containerCount: updatedRecord.containerCount,
            containerType: updatedRecord.containerType,
            expiryDate: updatedRecord.expiryDate,
          }),
        }).catch(() => {});
      }
    } catch {}

    return updatedRecord;
  },

  /**
   * Memperbarui dokumen CoA pada record GRN di Supabase dan in-memory cache
   */
  updateGrnCoa: async (
    grnIdentifier: string,
    coaData: { coaAttachment?: string; coaDriveFileId?: string; coaDriveViewLink?: string }
  ): Promise<GrnRecord | null> => {
    const existing = await warehouseService.getGrnRecords();
    const target = existing.find((r) => r.id === grnIdentifier || r.grnNumber === grnIdentifier);
    if (!target) return null;
    return await warehouseService.updateGrnRecord(target.id, {
      ...coaData,
    });
  },

  deleteGrnRecord: async (id: string, isSuperAdminOverride = false): Promise<boolean> => {
    const existing = await warehouseService.getGrnRecords();
    const target = existing.find((item) => item.id === id || item.grnNumber === id);
    if (!target) return true;

    // Check if user is Super Admin
    const currentUser = authService.getCurrentUser();
    const isSuperAdmin =
      isSuperAdminOverride ||
      currentUser?.role === 'admin' ||
      currentUser?.nik?.toLowerCase() === 'admin';

    // Kepatuhan Integritas Data CPKB: Tolak hapus jika sudah masuk Sedang Uji, Menunggu Otorisasi, Rilis, atau Ditolak (Kecuali Super Admin Override)
    if (!isSuperAdmin && target.qcStatus !== 'QUARANTINE' && target.qcStatus !== 'REVERTED_TO_WAREHOUSE') {
      const statusLabel =
        target.qcStatus === 'QUALITY_CONTROL_PROCESS'
          ? 'Sedang Uji'
          : target.qcStatus === 'AWAITING_QM_AUTHORIZATION'
          ? 'Menunggu Otorisasi QM'
          : target.qcStatus === 'PASSED' || target.qcStatus === 'RELEASED'
          ? 'Rilis'
          : target.qcStatus === 'PASSED_WITH_DEVIATION'
          ? 'Rilis dengan Deviasi'
          : 'Ditolak';
      throw new Error(
        `Penghapusan ditolak: Penerimaan (${target.grnNumber}) sudah berada dalam tahap "${statusLabel}". Gudang tidak dapat menghapus data yang sedang/sudah diuji. Silakan koordinasi dengan tim QC untuk melakukan pembatalan/revert inspeksi terlebih dahulu.`
      );
    }

    if (isSupabaseConfigured && supabase) {
      try {
        if (target?.grnNumber) {
          await supabase.from('warehouse_grn').delete().eq('grn_number', target.grnNumber);
        } else {
          await supabase.from('warehouse_grn').delete().eq('id', id);
        }
      } catch (e) {
        console.warn('[warehouseService] Failed to delete from Supabase:', e);
      }
    }

    // Direct background deletion from Cloudflare D1 Local SQLite Engine
    try {
      fetch(`/api/grn?id=${encodeURIComponent(target?.grnNumber || id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    } catch {}

    // Update in-memory cache
    inMemoryGrnRecords = inMemoryGrnRecords.filter((r) => r.id !== id && r.grnNumber !== id && (!target || r.id !== target.id));
    lastGrnFetchTime = Date.now();
    paginatedGrnCache.clear();

    // Persist to local storage across browser refreshes
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(WAREHOUSE_GRN_STORAGE_KEY, JSON.stringify(inMemoryGrnRecords));
      } catch {}
    }

    return true;
  },

  /**
   * Mengosongkan seluruh data GRN dan mutasi stok di Supabase & in-memory cache
   */
  clearAllWarehouseData: async (): Promise<boolean> => {
    inMemoryGrnRecords = [];
    lastGrnFetchTime = 0;
    paginatedGrnCache.clear();
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.removeItem(WAREHOUSE_GRN_STORAGE_KEY);
      } catch {}
    }
    if (isSupabaseConfigured && supabase) {
      try {
        await Promise.allSettled([
          supabase.from('warehouse_grn').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
          supabase.from('stock_movements').delete().neq('id', '00000000-0000-0000-0000-000000000000'),
        ]);
      } catch (e) {
        console.warn('[warehouseService] Error clearing data from Supabase:', e);
      }
    }
    return true;
  },

  calculateStats: (records: GrnRecord[]): GrnStats => {
    return {
      totalIncoming: records.length,
      inQuarantine: records.filter((r) => r.qcStatus === 'QUARANTINE').length,
      underTesting: records.filter((r) => r.qcStatus === 'QUALITY_CONTROL_PROCESS').length,
      awaitingAuth: records.filter((r) => r.qcStatus === 'AWAITING_QM_AUTHORIZATION').length,
      passedQC: records.filter((r) => RELEASED_QC_STATUSES.includes(r.qcStatus) || r.qcStatus === 'PASSED' || r.qcStatus === 'RELEASED' || r.qcStatus === 'PASSED_WITH_DEVIATION' || r.qcStatus === 'RELEASE_DEVIATION').length,
      rejectedQC: records.filter((r) => REJECTED_QC_STATUSES.includes(r.qcStatus) || r.qcStatus === 'REJECTED').length,
      revertedToWarehouse: records.filter((r) => r.qcStatus === 'REVERTED_TO_WAREHOUSE').length,
      rawMaterialsCount: records.filter((r) => r.materialType === 'raw').length,
      packagingCount: records.filter((r) => r.materialType === 'packaging').length,
    };
  },
};
