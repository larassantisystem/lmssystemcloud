import {
  QcInspectionReport,
  QcInspectionStatus,
  QcNotification,
  QcParameterResult,
} from './types/qcTypes';
import { GrnRecord } from '../warehouse/types/grnTypes';
import { warehouseService } from '../warehouse/warehouseService';
import { packagingService } from '../rnd/materials/packagingService';
import { materialService } from '../rnd/materials/materialService';
import { calculateSamplingPlan } from './utils/milStd105e';
import { generateLotInternalNumber, generateDigitalSignatureHash, normalizeLotNumber, calculateAutoRetestDate, getUserJabatan } from './utils/qcNumbering';
import { analyzeLabResults, analyzeQueuePriorities } from './utils/qcAiAssistant';
import { authService } from '../../core/auth/authService';
import { isQualityManager } from '../../core/auth/permissionGuard';
import { UserProfile } from '../../types';
import { soundService } from '../../core/utils/soundService';
import { toggleContainerSampled } from './utils/samplingUtils';
import { syncQcReportToSupabase, syncQcReportToD1, packGrnNotes, unpackGrnNotes } from '../../core/utils/qcStorageSync';
import { sanitizeRevertReason, validateRevertReason } from './utils/revertReasonUtils';

const QC_REPORTS_STORAGE_KEY = 'lsm_qc_reports_v2';
const QC_NOTIFICATIONS_STORAGE_KEY = 'lsm_qc_notifications_v2';

let memoryNotifications: QcNotification[] = [];
let memoryReports: QcInspectionReport[] = [];
let lastReportsFetchTime = 0;
const QC_REPORTS_CACHE_TTL_MS = 2 * 60 * 1000; // 2 menit in-memory cache untuk menghemat Cloudflare D1 rows read
let pendingReportsPromise: Promise<QcInspectionReport[]> | null = null;

/**
 * Robust helper to match a QC Inspection Report by exact identifiers (id, grnId, grnNumber)
 */
function findMatchingQcReport(reports: QcInspectionReport[], targetId?: string | null): QcInspectionReport | undefined {
  if (!targetId) return undefined;
  const clean = targetId.trim();
  const withoutPrefix = clean.startsWith('qc-rep-') ? clean.replace(/^qc-rep-/, '') : clean;

  return reports.find((r) =>
    r.id === clean ||
    r.grnId === clean ||
    r.grnNumber === clean ||
    r.lotInternalNumber === clean ||
    r.reportNumber === clean ||
    r.id === `qc-rep-${clean}` ||
    r.grnId === withoutPrefix ||
    r.grnNumber === withoutPrefix ||
    (r.grnNumber && r.grnNumber.toLowerCase() === clean.toLowerCase()) ||
    (r.lotInternalNumber && r.lotInternalNumber.toLowerCase() === clean.toLowerCase()) ||
    (r.reportNumber && r.reportNumber.toLowerCase() === clean.toLowerCase())
  );
}

const syncParametersWithMasterTemplates = (
  currentParams: QcParameterResult[] = [],
  masterTemplates: Array<{ name: string; spec: string }>
): { aligned: QcParameterResult[]; changed: boolean } => {
  if (!masterTemplates || masterTemplates.length === 0) {
    return { aligned: currentParams, changed: false };
  }

  const masterPhCount = masterTemplates.filter((t) => {
    const tName = t.name.trim().toLowerCase();
    return tName === 'ph' || tName.startsWith('ph ') || tName.startsWith('ph(');
  }).length;
  const allowPhFallback = masterPhCount <= 1;

  const isParamMatch = (a: string, b: string, allowPh: boolean) => {
    const nA = a.trim().toLowerCase();
    const nB = b.trim().toLowerCase();
    if (nA === nB) return true;
    if (allowPh) {
      const isPhA = nA === 'ph' || nA.startsWith('ph ') || nA.startsWith('ph(');
      const isPhB = nB === 'ph' || nB.startsWith('ph ') || nB.startsWith('ph(');
      return isPhA && isPhB;
    }
    return false;
  };

  const nextParams: QcParameterResult[] = masterTemplates.map((item, idx) => {
    const matchedP =
      currentParams.find((p) => isParamMatch(p.parameterName || '', item.name, false)) ||
      (allowPhFallback ? currentParams.find((p) => isParamMatch(p.parameterName || '', item.name, true)) : undefined);
    return {
      id: matchedP?.id || `param-${Date.now()}-${idx}`,
      parameterName: item.name,
      specification: item.spec,
      resultValue: matchedP?.resultValue || '',
      isCompliant: matchedP?.isCompliant ?? true,
      notes: matchedP?.notes || '',
    };
  });

  const extraCurrent = currentParams.filter((p) => {
    const pName = (p.parameterName || '').trim();
    const inMaster = masterTemplates.some((t) => isParamMatch(pName, t.name, allowPhFallback));
    if (inMaster) return false;
    // Only retain extra parameters that already contain analyst measurements or notes
    return String(p?.resultValue ?? '').trim() !== '' || String(p?.notes ?? '').trim() !== '';
  });

  const aligned = extraCurrent.length > 0 ? [...nextParams, ...extraCurrent] : nextParams;
  const sig = (arr: QcParameterResult[]) =>
    arr.map((p) => `${(p.parameterName || '').trim()}::${(p.specification || '').trim()}`).join('|');

  return {
    aligned,
    changed: sig(aligned) !== sig(currentParams),
  };
};

if (typeof window !== 'undefined') {
  window.addEventListener('master_materials_updated', () => {
    lastReportsFetchTime = 0;
    memoryReports = [];
  });
  window.addEventListener('warehouse_grn_updated', () => {
    lastReportsFetchTime = 0;
  });
}

export const qualityService = {
  invalidateCache: () => {
    lastReportsFetchTime = 0;
  },

  /**
   * Read cached QC inspection reports synchronously for instant (0ms) render
   */
  getLocalReports: (): QcInspectionReport[] => {
    if (memoryReports.length === 0 && typeof window !== 'undefined' && window.localStorage) {
      try {
        const raw = localStorage.getItem(QC_REPORTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            memoryReports = parsed;
          }
        }
      } catch {}
    }
    return memoryReports;
  },

  /**
   * Get a single QC Inspection Report by ID, GRN Number, or Internal Lot Number
   */
  getReportById: async (reportId: string): Promise<QcInspectionReport | null> => {
    let report = findMatchingQcReport(memoryReports, reportId) || undefined;
    if (!report) {
      const allReports = await qualityService.getReports();
      report = findMatchingQcReport(allReports, reportId) || undefined;
    }

    // Always attempt to fetch from physical D1 table first for persistent parameters & signatures
    try {
      const res = await fetch(`/api/qc?id=${encodeURIComponent(reportId)}`);
      if (res.ok) {
        const json = await res.json();
        const d1Row = json.data;
        if (d1Row) {
          let parsedParams = [];
          try {
            parsedParams = typeof d1Row.parameters_json === 'string' ? JSON.parse(d1Row.parameters_json) : (d1Row.parameters_json || []);
          } catch {}
          let d1StaffSig = undefined;
          try {
            d1StaffSig = typeof d1Row.staff_signature_json === 'string' ? JSON.parse(d1Row.staff_signature_json) : d1Row.staff_signature_json;
            if (d1StaffSig && Object.keys(d1StaffSig).length === 0) d1StaffSig = undefined;
          } catch {}
          let d1QmSig = undefined;
          try {
            d1QmSig = typeof d1Row.qm_signature_json === 'string' ? JSON.parse(d1Row.qm_signature_json) : d1Row.qm_signature_json;
            if (d1QmSig && Object.keys(d1QmSig).length === 0) d1QmSig = undefined;
          } catch {}

          if (!report) {
            report = {
              id: d1Row.id,
              grnId: d1Row.grn_id,
              grnNumber: d1Row.grn_number,
              lotInternalNumber: d1Row.lot_internal_number,
              reportNumber: d1Row.report_number || d1Row.lot_internal_number,
              materialCode: d1Row.material_code,
              materialName: d1Row.material_name,
              materialType: d1Row.material_type || 'raw',
              batchNumberVendor: d1Row.batch_number || '',
              quantityReceived: Number(d1Row.quantity_received || 0),
              unit: d1Row.unit || 'kg',
              containerCount: Number(d1Row.container_count || 1),
              containerType: d1Row.container_type || 'Drum / Zak',
              manufacturer: d1Row.manufacturer || '',
              distributor: d1Row.distributor || '',
              receivedDate: d1Row.received_date || '',
              expiryDate: d1Row.expiry_date || '',
              retestDate: d1Row.retest_date || '',
              storageConditions: d1Row.storage_conditions || '',
              status: d1Row.status,
              parameters: parsedParams,
              samplingInfo: {},
              staffDecision: d1Row.staff_decision,
              staffNotes: d1Row.staff_notes || '',
              staffSignature: d1StaffSig,
              qmDecision: d1Row.qm_decision,
              qmNotes: d1Row.qm_notes || '',
              qmDeviationNumber: d1Row.qm_deviation_number || '',
              qmSignature: d1QmSig,
              revertReason: sanitizeRevertReason(d1Row.revert_reason),
              revertedBy: d1Row.reverted_by || undefined,
              revertedAt: d1Row.reverted_at || undefined,
              actualSampleSize: d1Row.actual_sample_size !== null ? Number(d1Row.actual_sample_size) : undefined,
              actualSampleUnit: d1Row.actual_sample_unit || undefined,
              sampledContainers: d1Row.sampled_containers || undefined,
              sampledBy: d1Row.sampled_by || undefined,
              samplingDateTime: d1Row.sampling_date_time || undefined,
              createdAt: d1Row.created_at || new Date().toISOString(),
              updatedAt: d1Row.updated_at || new Date().toISOString(),
            } as any;
          } else {
            if (parsedParams && parsedParams.length > 0) {
              report.parameters = parsedParams;
            }
            if (d1Row.status) report.status = d1Row.status;
            if (d1Row.staff_decision) report.staffDecision = d1Row.staff_decision;
            if (d1Row.staff_notes !== undefined) report.staffNotes = d1Row.staff_notes;
            if (d1StaffSig) report.staffSignature = d1StaffSig;
            if (d1Row.qm_decision) report.qmDecision = d1Row.qm_decision;
            if (d1Row.qm_notes !== undefined) report.qmNotes = d1Row.qm_notes;
            if (d1Row.qm_deviation_number !== undefined) report.qmDeviationNumber = d1Row.qm_deviation_number;
            if (d1QmSig) report.qmSignature = d1QmSig;
            const d1Revert = sanitizeRevertReason(d1Row.revert_reason);
            if (d1Revert) report.revertReason = d1Revert;
            else report.revertReason = sanitizeRevertReason(report.revertReason);
            if (d1Row.reverted_by) report.revertedBy = d1Row.reverted_by;
            if (d1Row.reverted_at) report.revertedAt = d1Row.reverted_at;
            if (d1Row.lot_internal_number) {
              report.lotInternalNumber = d1Row.lot_internal_number;
              report.reportNumber = d1Row.lot_internal_number;
            }
          }
        }
      }
    } catch (e) {
      console.warn('[qualityService] Direct /api/qc fetch error:', e);
    }

    // Always attempt to fetch full GRN detail from backend to guarantee complete parameters & staff signatures
    const lookupKey = report?.grnId || report?.grnNumber || reportId;
    if (lookupKey) {
      try {
        const fullGrn = await warehouseService.getGrnDetail(lookupKey);
        if (fullGrn && fullGrn.qcPayload) {
          if (!report) {
            const allReports = await qualityService.getReports();
            report = findMatchingQcReport(allReports, lookupKey) || undefined;
          }
          if (report) {
            if (fullGrn.qcPayload.parameters && fullGrn.qcPayload.parameters.length > 0 && (!report.parameters || report.parameters.length === 0)) {
              report.parameters = fullGrn.qcPayload.parameters;
            }
            if (fullGrn.qcPayload.staffDecision && !report.staffDecision) {
              report.staffDecision = fullGrn.qcPayload.staffDecision;
            }
            if (fullGrn.qcPayload.staffNotes !== undefined && !report.staffNotes) {
              report.staffNotes = fullGrn.qcPayload.staffNotes;
            }
            if (fullGrn.qcPayload.staffSignature && !report.staffSignature) {
              report.staffSignature = fullGrn.qcPayload.staffSignature;
            }
            if (fullGrn.qcPayload.qmDecision && !report.qmDecision) {
              report.qmDecision = fullGrn.qcPayload.qmDecision;
            }
            if (fullGrn.qcPayload.qmNotes !== undefined && !report.qmNotes) {
              report.qmNotes = fullGrn.qcPayload.qmNotes;
            }
            if (fullGrn.qcPayload.qmDeviationNumber !== undefined && !report.qmDeviationNumber) {
              report.qmDeviationNumber = fullGrn.qcPayload.qmDeviationNumber;
            }
            if (fullGrn.qcPayload.qmSignature && !report.qmSignature) {
              report.qmSignature = fullGrn.qcPayload.qmSignature;
            }
            if (fullGrn.qcPayload.aiAssessment && !report.aiAssessment) {
              report.aiAssessment = fullGrn.qcPayload.aiAssessment;
            }
            if (fullGrn.qcPayload.lotInternalNumber && !report.lotInternalNumber) {
              report.lotInternalNumber = fullGrn.qcPayload.lotInternalNumber;
              report.reportNumber = fullGrn.qcPayload.lotInternalNumber;
            }
            if (fullGrn.qcPayload.status && report.status === 'QUARANTINE') {
              report.status = fullGrn.qcPayload.status;
            }
            const grnRevert = sanitizeRevertReason(fullGrn.revertReason || fullGrn.qcPayload.revertReason);
            if (grnRevert && !sanitizeRevertReason(report.revertReason)) {
              report.revertReason = grnRevert;
            }
            if (!report.revertedBy && (fullGrn.revertedBy || fullGrn.qcPayload.revertedBy)) {
              report.revertedBy = fullGrn.revertedBy || fullGrn.qcPayload.revertedBy;
            }
            if (!report.revertedAt && (fullGrn.revertedAt || fullGrn.qcPayload.revertedAt)) {
              report.revertedAt = fullGrn.revertedAt || fullGrn.qcPayload.revertedAt;
            }
            if (!report.qmRevertToLabReason && sanitizeRevertReason(fullGrn.qcPayload.qmRevertToLabReason)) {
              report.qmRevertToLabReason = sanitizeRevertReason(fullGrn.qcPayload.qmRevertToLabReason);
              report.qmRevertToLabBy = fullGrn.qcPayload.qmRevertToLabBy;
              report.qmRevertToLabAt = fullGrn.qcPayload.qmRevertToLabAt;
            }
          }
        }
      } catch (err) {
        console.warn('[qualityService] getReportById detail fetch notice:', err);
      }
    }

    // Synchronize unfinished single report directly with latest Master Data specs
    if (report) {
      const isAuthorizedByQm =
        ['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED'].includes(report.status) || Boolean(report.qmSignature);
      if (!isAuthorizedByQm && (report.materialCode || report.materialName)) {
        try {
          const isPack =
            ['packaging', 'pm', 'bahan kemas', 'packaging_material', 'bk'].includes(
              (report.materialType || '').trim().toLowerCase()
            ) ||
            (report.materialType || '').toLowerCase().includes('kemas') ||
            (report.materialType || '').toLowerCase().includes('pack');

          const specRes = await fetch('/api/materials/qc-specs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              isPack
                ? {
                    packagingCodes: report.materialCode ? [report.materialCode] : [],
                    packagingNames: report.materialName ? [report.materialName] : [],
                  }
                : {
                    rawCodes: report.materialCode ? [report.materialCode] : [],
                    rawNames: report.materialName ? [report.materialName] : [],
                  }
            ),
          })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);

          const list = isPack ? specRes?.packaging : specRes?.raw;
          const cleanCode = (report.materialCode || '').trim().toLowerCase();
          const cleanName = (report.materialName || '').trim().toLowerCase();
          const matchedMat = Array.isArray(list)
            ? (cleanCode ? list.find((m: any) => (m.code || '').trim().toLowerCase() === cleanCode) : undefined) ||
              (cleanName ? list.find((m: any) => (m.name || '').trim().toLowerCase() === cleanName) : undefined)
            : null;

          if (matchedMat?.qcParameters && matchedMat.qcParameters.length > 0) {
            const templates = matchedMat.qcParameters
              .filter((p: any) => (p.name && p.name.trim()) || (p.parameterName && p.parameterName.trim()))
              .map((p: any) => ({
                name: (p.name || p.parameterName || 'Parameter').trim(),
                spec: p.specification || p.acceptanceCondition || 'Sesuai Standar Spesifikasi Mutu',
              }));
            const { aligned, changed } = syncParametersWithMasterTemplates(report.parameters || [], templates);
            if (changed) {
              report.parameters = aligned;
            }
          }
        } catch {}
      }
    }

    return report || null;
  },

  /**
   * Get all QC inspection reports, synchronizing with latest warehouse GRN records and Master Data (Bagian B)
   */
  getReports: async (forceRefresh = false): Promise<QcInspectionReport[]> => {
    if (
      !forceRefresh &&
      memoryReports.length > 0 &&
      Date.now() - lastReportsFetchTime < QC_REPORTS_CACHE_TTL_MS
    ) {
      return memoryReports;
    }

    if (!forceRefresh && pendingReportsPromise) {
      return pendingReportsPromise;
    }

    const fetchAndSync = async (): Promise<QcInspectionReport[]> => {
    let storedReports: QcInspectionReport[] = [...memoryReports];

    // Fetch GRN records and physical QC reports first; resolve ONLY missing master QC specs via targeted endpoint
    const [grnRecords, d1QcRows] = await Promise.all([
      warehouseService.getGrnRecords(),
      fetch('/api/qc')
        .then((r) => (r.ok ? r.json() : { data: [] }))
        .then((j) => (Array.isArray(j?.data) ? j.data : []))
        .catch(() => []),
    ]);

    // Start with local RAM cache as fallback, then overlay fresh Master QC specs for all active/unfinished GRNs (keyed strictly by code/id)
    const packagingMap = new Map<string, any>();
    const rawMap = new Map<string, any>();
    const makeMatKey = (m: any) =>
      m?.code ? `code:${String(m.code).trim().toLowerCase()}` : `id:${String(m?.id || m?.name || '').trim().toLowerCase()}`;
    for (const pm of packagingService.getLocalPackagingMaterials()) {
      packagingMap.set(makeMatKey(pm), pm);
    }
    for (const rm of materialService.getLocalMaterials()) {
      rawMap.set(makeMatKey(rm), rm);
    }

    const d1QcMapByGrn = new Map<string, any>();
    for (const row of d1QcRows) {
      if (row?.id) d1QcMapByGrn.set(String(row.id), row);
      if (row?.grn_id) d1QcMapByGrn.set(String(row.grn_id), row);
      if (row?.grn_number) d1QcMapByGrn.set(String(row.grn_number), row);
      if (row?.lot_internal_number) d1QcMapByGrn.set(String(row.lot_internal_number), row);
    }

    const rawCodesToFetch = new Set<string>();
    const rawNamesToFetch = new Set<string>();
    const packagingCodesToFetch = new Set<string>();
    const packagingNamesToFetch = new Set<string>();

    for (const grn of grnRecords) {
      const st = String(grn.qcPayload?.status || grn.qcStatus || '').toUpperCase();
      const isFinalized = ['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED', 'RELEASED', 'RELEASE_DEVIATION'].includes(st);
      const stableId = grn.id ? (grn.id.startsWith('qc-rep-') ? grn.id : `qc-rep-${grn.id}`) : `qc-rep-${grn.grnNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const existingMem = storedReports.find((r) => r.id === stableId || r.grnId === grn.id || r.grnNumber === grn.grnNumber);
      const matchedD1Quick =
        d1QcMapByGrn.get(stableId) ||
        (grn.id ? d1QcMapByGrn.get(String(grn.id)) : undefined) ||
        (grn.grnNumber ? d1QcMapByGrn.get(String(grn.grnNumber)) : undefined) ||
        (grn.internalLotNumber ? d1QcMapByGrn.get(String(grn.internalLotNumber)) : undefined);
      let hasD1Params = false;
      if (matchedD1Quick?.parameters_json) {
        try {
          const parsed =
            typeof matchedD1Quick.parameters_json === 'string'
              ? JSON.parse(matchedD1Quick.parameters_json)
              : matchedD1Quick.parameters_json;
          hasD1Params = Array.isArray(parsed) && parsed.length > 0;
        } catch {}
      }
      // Skip master lookup for finalized batches that already have saved parameters
      if (
        isFinalized &&
        (hasD1Params || (existingMem?.parameters?.length || 0) > 0 || (grn.qcPayload?.parameters?.length || 0) > 0)
      ) {
        continue;
      }

      const isPack = ['packaging', 'pm', 'bahan kemas', 'packaging_material', 'bk'].includes((grn.materialType || '').trim().toLowerCase()) ||
        (grn.materialType || '').toLowerCase().includes('kemas') ||
        (grn.materialType || '').toLowerCase().includes('pack');

      if (isPack) {
        if (grn.materialCode?.trim()) packagingCodesToFetch.add(grn.materialCode.trim());
        else if (grn.materialName?.trim()) packagingNamesToFetch.add(grn.materialName.trim());
      } else {
        if (grn.materialCode?.trim()) rawCodesToFetch.add(grn.materialCode.trim());
        else if (grn.materialName?.trim()) rawNamesToFetch.add(grn.materialName.trim());
      }
    }

    if (
      rawCodesToFetch.size > 0 ||
      rawNamesToFetch.size > 0 ||
      packagingCodesToFetch.size > 0 ||
      packagingNamesToFetch.size > 0
    ) {
      try {
        const specRes = await fetch('/api/materials/qc-specs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rawCodes: Array.from(rawCodesToFetch),
            rawNames: Array.from(rawNamesToFetch),
            packagingCodes: Array.from(packagingCodesToFetch),
            packagingNames: Array.from(packagingNamesToFetch),
          }),
        }).then((r) => (r.ok ? r.json() : null));

        if (Array.isArray(specRes?.raw)) {
          for (const rm of specRes.raw) {
            rawMap.set(makeMatKey(rm), rm);
          }
        }
        if (Array.isArray(specRes?.packaging)) {
          for (const pm of specRes.packaging) {
            packagingMap.set(makeMatKey(pm), pm);
          }
        }
      } catch (err) {
        console.warn('[qualityService] Targeted QC spec fetch notice:', err);
      }
    }
    const rawMaterials: any[] = Array.from(rawMap.values());
    const packagingMaterials: any[] = Array.from(packagingMap.values());
    let isModified = false;

    // Prune orphan quarantine reports if the GRN was deleted in warehouse
    const validGrnIds = new Set(grnRecords.map(g => g.id));
    const validGrnNumbers = new Set(grnRecords.map(g => g.grnNumber));
    const initialReportCount = storedReports.length;
    storedReports = storedReports.filter(r => {
      if (r.status === 'QUARANTINE') {
        return validGrnIds.has(r.grnId) || validGrnNumbers.has(r.grnNumber);
      }
      return true;
    });
    if (storedReports.length !== initialReportCount) {
      isModified = true;
    }

    // Synchronize GRN records into QC Reports
    grnRecords.forEach((grn) => {
      const stableId = grn.id ? (grn.id.startsWith('qc-rep-') ? grn.id : `qc-rep-${grn.id}`) : `qc-rep-${grn.grnNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
      const existingReport = storedReports.find((r) => r.id === stableId || r.grnId === grn.id || r.grnNumber === grn.grnNumber || (grn.internalLotNumber && r.lotInternalNumber === grn.internalLotNumber));

      const matchedD1 =
        d1QcRows.find((d: any) => d.id === stableId) ||
        d1QcRows.find((d: any) => d.id === grn.id || d.id === `qc-rep-${grn.id}`) ||
        d1QcRows.find((d: any) => d.grn_id === grn.id) ||
        d1QcRows.find((d: any) => d.grn_number === grn.grnNumber) ||
        (grn.internalLotNumber ? d1QcRows.find((d: any) => d.lot_internal_number === grn.internalLotNumber) : undefined);

      let d1Params: any[] = [];
      let d1StaffSig: any = undefined;
      let d1QmSig: any = undefined;
      let d1AiAssessment: any = undefined;
      if (matchedD1) {
        try {
          d1Params = typeof matchedD1.parameters_json === 'string' ? JSON.parse(matchedD1.parameters_json) : (matchedD1.parameters_json || []);
        } catch {}
        try {
          d1StaffSig = typeof matchedD1.staff_signature_json === 'string' ? JSON.parse(matchedD1.staff_signature_json) : matchedD1.staff_signature_json;
          if (d1StaffSig && Object.keys(d1StaffSig).length === 0) d1StaffSig = undefined;
        } catch {}
        try {
          d1QmSig = typeof matchedD1.qm_signature_json === 'string' ? JSON.parse(matchedD1.qm_signature_json) : matchedD1.qm_signature_json;
          if (d1QmSig && Object.keys(d1QmSig).length === 0) d1QmSig = undefined;
        } catch {}
        try {
          d1AiAssessment = typeof matchedD1.ai_assessment === 'string' ? JSON.parse(matchedD1.ai_assessment) : matchedD1.ai_assessment;
        } catch {}
      }

      // Resolve dynamic QC parameters strictly from Master Data (Bagian B)
      let resolvedParams: Array<{ name: string; spec: string }> = [];
      const isPackagingType = ['packaging', 'pm', 'bahan kemas', 'packaging_material', 'bk'].includes((grn.materialType || '').trim().toLowerCase()) ||
        (grn.materialType || '').toLowerCase().includes('kemas') ||
        (grn.materialType || '').toLowerCase().includes('pack');

      const cleanCode = (grn.materialCode || '').trim().toLowerCase();
      const cleanName = (grn.materialName || '').trim().toLowerCase();

      if (isPackagingType) {
        let matchedPM = grn.materialId ? packagingMaterials.find((pm) => pm.id === grn.materialId) : undefined;
        if (!matchedPM && cleanCode) {
          matchedPM = packagingMaterials.find((pm) => (pm.code || "").trim().toLowerCase() === cleanCode);
        }
        if (!matchedPM && cleanName) {
          matchedPM = packagingMaterials.find((pm) => (pm.name || "").trim().toLowerCase() === cleanName);
        }
        if (matchedPM?.qcParameters && matchedPM.qcParameters.length > 0) {
          resolvedParams = matchedPM.qcParameters
            .filter((p: any) => (p.name && p.name.trim()) || (p.parameterName && p.parameterName.trim()))
            .map((p: any) => ({
              name: (p.name || p.parameterName || 'Parameter').trim(),
              spec: p.specification || p.acceptanceCondition || 'Sesuai Standar Spesifikasi Mutu',
            }));
        }
      } else {
        let matchedRM = grn.materialId ? rawMaterials.find((rm) => rm.id === grn.materialId) : undefined;
        if (!matchedRM && cleanCode) {
          matchedRM = rawMaterials.find((rm) => (rm.code || "").trim().toLowerCase() === cleanCode);
        }
        if (!matchedRM && cleanName) {
          matchedRM = rawMaterials.find((rm) => (rm.name || "").trim().toLowerCase() === cleanName);
        }
        if (matchedRM?.qcParameters && matchedRM.qcParameters.length > 0) {
          resolvedParams = matchedRM.qcParameters
            .filter((p: any) => (p.name && p.name.trim()) || (p.parameterName && p.parameterName.trim()))
            .map((p: any) => ({
              name: (p.name || p.parameterName || 'Parameter').trim(),
              spec: p.specification || p.acceptanceCondition || 'Sesuai Standar Spesifikasi Mutu',
            }));
        }
      }

      // Exact criteria strictly from Master Bagian B (zero hardcoded defaults)
      const effectiveParamTemplates = resolvedParams;
      if (effectiveParamTemplates.length > 0) {
        grn.qcParametersCount = effectiveParamTemplates.length;
      }

      if (!existingReport) {
        // Calculate sampling plan
        const samplingInfo = calculateSamplingPlan(
          grn.materialType,
          grn.quantityReceived,
          grn.containerCount,
          grn.unit,
          grn.containerType
        );

        let parameters: QcParameterResult[] = effectiveParamTemplates.map((item, idx) => ({
          id: `param-${Date.now()}-${idx}`,
          parameterName: item.name,
          specification: item.spec,
          resultValue: '',
          isCompliant: true,
        }));

        let staffDecision: any = undefined;
        let staffNotes = '';
        let staffSignature: any = undefined;
        let qmDecision: any = undefined;
        let qmDeviationNumber = '';
        let qmNotes = '';
        let qmSignature: any = undefined;
        let aiAssessment: any = undefined;
        let retestDate: string | undefined = undefined;
        let revertReason: string | undefined = undefined;
        let revertedBy: string | undefined = undefined;
        let revertedAt: string | undefined = undefined;
        let qmRevertToLabReason: string | undefined = undefined;
        let qmRevertToLabBy: string | undefined = undefined;
        let qmRevertToLabAt: string | undefined = undefined;

        // Restore from physical D1 table if available, or fallback to remote QC payload
        if (matchedD1) {
          if (matchedD1.staff_decision) staffDecision = matchedD1.staff_decision;
          if (matchedD1.staff_notes !== undefined && matchedD1.staff_notes !== null) staffNotes = matchedD1.staff_notes;
          if (d1StaffSig) staffSignature = d1StaffSig;
          if (matchedD1.qm_decision) qmDecision = matchedD1.qm_decision;
          if (matchedD1.qm_deviation_number) qmDeviationNumber = matchedD1.qm_deviation_number;
          if (matchedD1.qm_notes !== undefined && matchedD1.qm_notes !== null) qmNotes = matchedD1.qm_notes;
          if (d1QmSig) qmSignature = d1QmSig;
          if (d1AiAssessment) aiAssessment = d1AiAssessment;
          if (matchedD1.retest_date) retestDate = matchedD1.retest_date;
          revertReason = sanitizeRevertReason(matchedD1.revert_reason || grn.revertReason || grn.qcPayload?.revertReason);
          revertedBy = matchedD1.reverted_by || grn.revertedBy || grn.qcPayload?.revertedBy || undefined;
          revertedAt = matchedD1.reverted_at || grn.revertedAt || grn.qcPayload?.revertedAt || undefined;
          qmRevertToLabReason = sanitizeRevertReason(grn.qcPayload?.qmRevertToLabReason);
          qmRevertToLabBy = grn.qcPayload?.qmRevertToLabBy || undefined;
          qmRevertToLabAt = grn.qcPayload?.qmRevertToLabAt || undefined;
        } else if (grn.qcPayload) {
          staffDecision = grn.qcPayload.staffDecision;
          staffNotes = grn.qcPayload.staffNotes || '';
          staffSignature = grn.qcPayload.staffSignature;
          qmDecision = grn.qcPayload.qmDecision;
          qmDeviationNumber = grn.qcPayload.qmDeviationNumber || '';
          qmNotes = grn.qcPayload.qmNotes || '';
          qmSignature = grn.qcPayload.qmSignature;
          aiAssessment = grn.qcPayload.aiAssessment;
          retestDate = grn.qcPayload.retestDate;
          revertReason = sanitizeRevertReason(grn.revertReason || grn.qcPayload.revertReason);
          revertedBy = grn.revertedBy || grn.qcPayload.revertedBy || undefined;
          revertedAt = grn.revertedAt || grn.qcPayload.revertedAt || undefined;
          qmRevertToLabReason = sanitizeRevertReason(grn.qcPayload.qmRevertToLabReason);
          qmRevertToLabBy = grn.qcPayload.qmRevertToLabBy || undefined;
          qmRevertToLabAt = grn.qcPayload.qmRevertToLabAt || undefined;
        } else {
          revertReason = sanitizeRevertReason(grn.revertReason);
          revertedBy = grn.revertedBy || undefined;
          revertedAt = grn.revertedAt || undefined;
        }

        if (effectiveParamTemplates.length > 0) {
          const currentSavedParams = (d1Params && d1Params.length > 0)
            ? d1Params
            : (grn.qcPayload?.parameters || (existingReport as any)?.parameters || []);
          const { aligned } = syncParametersWithMasterTemplates(currentSavedParams, effectiveParamTemplates);
          parameters = aligned;
        }
        
        if (!retestDate && grn.materialType === 'raw') {
          retestDate = grn.retestDate || calculateAutoRetestDate('raw', grn.expiryDate, grn.receivedDate);
        }

        const effectiveStatus: QcInspectionStatus = (matchedD1?.status as QcInspectionStatus) ||
          (grn.qcPayload?.status as QcInspectionStatus) ||
          (grn.qcStatus as QcInspectionStatus) ||
          'QUARANTINE';
        const isOfficialDone = ['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED'].includes(effectiveStatus);

        let rawLot = matchedD1?.lot_internal_number || grn.internalLotNumber || grn.qcPayload?.lotInternalNumber;
        let lotInternalNumber = rawLot
          ? normalizeLotNumber(rawLot, grn.receivedDate)
          : generateLotInternalNumber(grn.materialType, storedReports, grn.receivedDate);

        // Fill fallback digital signatures if official status is done but payload signatures were null
        if (isOfficialDone) {
          if (!staffSignature) {
            staffSignature = {
              signerName: grn.sampledBy || 'Ayu',
              signerNik: 'LMS20001',
              signerRole: 'Staf Analis QC',
              signedAt: grn.createdAt || new Date().toISOString(),
              signatureHash: generateDigitalSignatureHash('LMS20001', grn.sampledBy || 'Ayu', effectiveStatus === 'REJECTED' ? 'REJECT' : 'RELEASE', lotInternalNumber || grn.grnNumber),
            };
          }
          if (!qmSignature) {
            qmSignature = {
              signerName: 'Michael',
              signerNik: 'LMS20003',
              signerRole: 'Quality Manager',
              signedAt: grn.createdAt || new Date().toISOString(),
              signatureHash: generateDigitalSignatureHash('LMS20003', 'Michael', effectiveStatus === 'REJECTED' ? 'REJECT' : 'RELEASE', lotInternalNumber || grn.grnNumber),
            };
          }
          if (!qmDecision) {
            qmDecision = effectiveStatus === 'REJECTED' ? 'REJECT' : (effectiveStatus === 'PASSED_WITH_DEVIATION' ? 'RELEASE_BY_DEVIATION' : 'RELEASE');
          }
        }

        const newReport: QcInspectionReport = {
          id: stableId,
          grnId: grn.id,
          grnNumber: grn.grnNumber,
          lotInternalNumber: lotInternalNumber || undefined,
          reportNumber: lotInternalNumber || undefined,
          materialType: grn.materialType,
          materialCode: grn.materialCode,
          materialName: grn.materialName,
          manufacturer: grn.manufacturer,
          distributor: grn.distributor,
          poNumber: grn.poNumber,
          deliveryNoteNumber: grn.deliveryNoteNumber,
          batchNumberVendor: grn.batchNumber || 'N/A',
          receivedDate: grn.receivedDate,
          expiryDate: grn.expiryDate,
          quantityReceived: grn.quantityReceived,
          unit: grn.unit,
          containerCount: grn.containerCount,
          containerType: grn.containerType,
          storageLocation: grn.storageLocation,
          storageConditions: grn.storageConditions,
          status: effectiveStatus,
          samplingInfo,
          parameters,
          staffDecision,
          staffNotes,
          staffSignature,
          qmDecision,
          qmDeviationNumber,
          qmNotes,
          qmSignature,
          aiAssessment,
          retestDate,
          revertReason,
          revertedBy,
          revertedAt,
          qmRevertToLabReason,
          qmRevertToLabBy,
          qmRevertToLabAt,
          sampledContainers: grn.sampledContainers || grn.qcPayload?.sampledContainers || undefined,
          sampledBy: grn.sampledBy || grn.qcPayload?.sampledBy || undefined,
          samplingDateTime: grn.samplingDateTime || grn.qcPayload?.samplingDateTime || undefined,
          actualSampleSize: grn.actualSampleSize !== undefined ? grn.actualSampleSize : grn.qcPayload?.actualSampleSize,
          actualSampleUnit: grn.actualSampleUnit || grn.qcPayload?.actualSampleUnit,
          createdAt: grn.createdAt || new Date().toISOString(),
          updatedAt: grn.qcPayload?.updatedAt || new Date().toISOString(),
        };

        storedReports.push(newReport);
        isModified = true;
      } else {
        // Ensure ID is stable
        if (existingReport.id !== stableId) {
          existingReport.id = stableId;
        }
        // Sync basic warehouse edits into memory; only persist to D1 when persisted fields actually differ from D1
        let needsUpdate = false;
        let needsD1Sync = false;

        // Synchronize remote status into existingReport if Supabase has latest status
        const canonicalRemoteStatus = grn.qcPayload?.status || (grn.qcStatus as QcInspectionStatus);
        if (canonicalRemoteStatus && existingReport.status !== canonicalRemoteStatus) {
          const isDowngradeToQuarantine = canonicalRemoteStatus === 'QUARANTINE' && existingReport.status !== 'QUARANTINE' && !grn.qcPayload?.status;
          if (!isDowngradeToQuarantine) {
            existingReport.status = canonicalRemoteStatus;
            existingReport.updatedAt = new Date().toISOString();
            needsUpdate = true;
            if (!matchedD1 || matchedD1.status !== canonicalRemoteStatus) {
              needsD1Sync = true;
            }
          }
        }

        if (grn.internalLotNumber && (!existingReport.lotInternalNumber || existingReport.lotInternalNumber !== grn.internalLotNumber)) {
          existingReport.lotInternalNumber = grn.internalLotNumber;
          existingReport.reportNumber = grn.internalLotNumber;
          needsUpdate = true;
          if (!matchedD1 || matchedD1.lot_internal_number !== grn.internalLotNumber) {
            needsD1Sync = true;
          }
        }

        // Merge physical D1 record into memory (highest priority; NEVER write D1 data back to D1!)
        if (matchedD1) {
          if (matchedD1.status && existingReport.status !== matchedD1.status) {
            existingReport.status = matchedD1.status;
            needsUpdate = true;
          }
          if (d1StaffSig && !existingReport.staffSignature) {
            existingReport.staffSignature = d1StaffSig;
            needsUpdate = true;
          }
          if (matchedD1.staff_decision && !existingReport.staffDecision) {
            existingReport.staffDecision = matchedD1.staff_decision;
            needsUpdate = true;
          }
          if (matchedD1.staff_notes !== undefined && (!existingReport.staffNotes || existingReport.staffNotes === '')) {
            existingReport.staffNotes = matchedD1.staff_notes;
            needsUpdate = true;
          }
          if (d1QmSig && !existingReport.qmSignature) {
            existingReport.qmSignature = d1QmSig;
            needsUpdate = true;
          }
          if (matchedD1.qm_decision && !existingReport.qmDecision) {
            existingReport.qmDecision = matchedD1.qm_decision;
            needsUpdate = true;
          }
          if (matchedD1.qm_notes !== undefined && (!existingReport.qmNotes || existingReport.qmNotes === '')) {
            existingReport.qmNotes = matchedD1.qm_notes;
            needsUpdate = true;
          }
          if (matchedD1.qm_deviation_number !== undefined && !existingReport.qmDeviationNumber) {
            existingReport.qmDeviationNumber = matchedD1.qm_deviation_number;
            needsUpdate = true;
          }
          if (matchedD1.lot_internal_number && (!existingReport.lotInternalNumber || existingReport.lotInternalNumber !== matchedD1.lot_internal_number)) {
            existingReport.lotInternalNumber = matchedD1.lot_internal_number;
            existingReport.reportNumber = matchedD1.lot_internal_number;
            needsUpdate = true;
          }
          const d1RevertReason = sanitizeRevertReason(matchedD1.revert_reason);
          if (d1RevertReason && sanitizeRevertReason(existingReport.revertReason) !== d1RevertReason) {
            existingReport.revertReason = d1RevertReason;
            needsUpdate = true;
          } else {
            const sanitizedExisting = sanitizeRevertReason(existingReport.revertReason);
            if (existingReport.revertReason !== sanitizedExisting) {
              existingReport.revertReason = sanitizedExisting;
              needsUpdate = true;
            }
          }
          if (matchedD1.reverted_by && existingReport.revertedBy !== matchedD1.reverted_by) {
            existingReport.revertedBy = matchedD1.reverted_by;
            needsUpdate = true;
          }
          if (matchedD1.reverted_at && existingReport.revertedAt !== matchedD1.reverted_at) {
            existingReport.revertedAt = matchedD1.reverted_at;
            needsUpdate = true;
          }
          if (d1Params && d1Params.length > 0) {
            existingReport.parameters = d1Params;
          }
        }

        // Hydrate revert metadata from GRN / qcPayload when missing in memory
        const grnRevertReason = sanitizeRevertReason(grn.revertReason || grn.qcPayload?.revertReason);
        if (grnRevertReason && !sanitizeRevertReason(existingReport.revertReason)) {
          existingReport.revertReason = grnRevertReason;
          needsUpdate = true;
          if (!matchedD1 || !sanitizeRevertReason(matchedD1.revert_reason)) needsD1Sync = true;
        }
        if (!existingReport.revertedBy && (grn.revertedBy || grn.qcPayload?.revertedBy)) {
          existingReport.revertedBy = grn.revertedBy || grn.qcPayload?.revertedBy;
          needsUpdate = true;
        }
        if (!existingReport.revertedAt && (grn.revertedAt || grn.qcPayload?.revertedAt)) {
          existingReport.revertedAt = grn.revertedAt || grn.qcPayload?.revertedAt;
          needsUpdate = true;
        }
        if (!existingReport.qmRevertToLabReason && sanitizeRevertReason(grn.qcPayload?.qmRevertToLabReason)) {
          existingReport.qmRevertToLabReason = sanitizeRevertReason(grn.qcPayload?.qmRevertToLabReason);
          existingReport.qmRevertToLabBy = grn.qcPayload?.qmRevertToLabBy;
          existingReport.qmRevertToLabAt = grn.qcPayload?.qmRevertToLabAt;
          needsUpdate = true;
        }

        // Merge remote QC payload if available (only mark D1 sync if D1 actually lacks or differs from payload)
        if (grn.qcPayload) {
          if (grn.qcPayload.status && existingReport.status !== grn.qcPayload.status) {
            existingReport.status = grn.qcPayload.status;
            needsUpdate = true;
            if (!matchedD1 || matchedD1.status !== grn.qcPayload.status) needsD1Sync = true;
          }
          if (grn.qcPayload.staffSignature && !existingReport.staffSignature) {
            existingReport.staffSignature = grn.qcPayload.staffSignature;
            needsUpdate = true;
            if (!matchedD1 || !d1StaffSig) needsD1Sync = true;
          }
          if (grn.qcPayload.qmSignature && !existingReport.qmSignature) {
            existingReport.qmSignature = grn.qcPayload.qmSignature;
            needsUpdate = true;
            if (!matchedD1 || !d1QmSig) needsD1Sync = true;
          }
          if (grn.qcPayload.qmDecision && existingReport.qmDecision !== grn.qcPayload.qmDecision) {
            existingReport.qmDecision = grn.qcPayload.qmDecision;
            needsUpdate = true;
            if (!matchedD1 || matchedD1.qm_decision !== grn.qcPayload.qmDecision) needsD1Sync = true;
          }
          if (grn.qcPayload.staffDecision && existingReport.staffDecision !== grn.qcPayload.staffDecision) {
            existingReport.staffDecision = grn.qcPayload.staffDecision;
            needsUpdate = true;
            if (!matchedD1 || matchedD1.staff_decision !== grn.qcPayload.staffDecision) needsD1Sync = true;
          }
          if (grn.qcPayload.staffNotes !== undefined && grn.qcPayload.staffNotes !== '' && existingReport.staffNotes !== grn.qcPayload.staffNotes) {
            existingReport.staffNotes = grn.qcPayload.staffNotes;
            needsUpdate = true;
            if (!matchedD1 || (matchedD1.staff_notes || '') !== grn.qcPayload.staffNotes) needsD1Sync = true;
          }
          if (grn.qcPayload.qmNotes !== undefined && grn.qcPayload.qmNotes !== '' && existingReport.qmNotes !== grn.qcPayload.qmNotes) {
            existingReport.qmNotes = grn.qcPayload.qmNotes;
            needsUpdate = true;
            if (!matchedD1 || (matchedD1.qm_notes || '') !== grn.qcPayload.qmNotes) needsD1Sync = true;
          }
          if (grn.qcPayload.qmDeviationNumber !== undefined && grn.qcPayload.qmDeviationNumber !== '' && existingReport.qmDeviationNumber !== grn.qcPayload.qmDeviationNumber) {
            existingReport.qmDeviationNumber = grn.qcPayload.qmDeviationNumber;
            needsUpdate = true;
            if (!matchedD1 || (matchedD1.qm_deviation_number || '') !== grn.qcPayload.qmDeviationNumber) needsD1Sync = true;
          }
          if (grn.qcPayload.parameters && Array.isArray(grn.qcPayload.parameters) && grn.qcPayload.parameters.length > 0 && (!d1Params || d1Params.length === 0)) {
            const isAuthorizedByQm = [
              'PASSED',
              'PASSED_WITH_DEVIATION',
              'REJECTED',
            ].includes(existingReport.status) || Boolean(existingReport.qmSignature);

            existingReport.parameters = grn.qcPayload.parameters.map((remoteP: any) => {
              const localP = existingReport.parameters?.find((lp) => {
                const lpName = (lp.parameterName || '').trim().toLowerCase();
                const rpName = (remoteP.parameterName || '').trim().toLowerCase();
                if (lpName === rpName) return true;
                if ((rpName === 'ph' || rpName.startsWith('ph ') || rpName.startsWith('ph(')) &&
                    (lpName === 'ph' || lpName.startsWith('ph ') || lpName.startsWith('ph('))) {
                  return true;
                }
                return lp.id === remoteP.id;
              });
              const remoteVal = typeof remoteP.resultValue === 'string' ? remoteP.resultValue.trim() : '';
              const localVal = localP && typeof localP.resultValue === 'string' ? localP.resultValue.trim() : '';
              const finalVal = remoteVal !== '' ? remoteP.resultValue : (localVal !== '' ? localP?.resultValue : '');

              let finalSpec = remoteP.specification;
              if (!isAuthorizedByQm && effectiveParamTemplates.length > 0) {
                const matchedTemplate = effectiveParamTemplates.find((t) => {
                  const tName = t.name.trim().toLowerCase();
                  const rpName = (remoteP.parameterName || '').trim().toLowerCase();
                  return tName === rpName ||
                    ((tName === 'ph' || tName.startsWith('ph ') || tName.startsWith('ph(')) &&
                     (rpName === 'ph' || rpName.startsWith('ph ') || rpName.startsWith('ph(')));
                });
                if (matchedTemplate) {
                  finalSpec = matchedTemplate.spec;
                }
              }

              return {
                ...remoteP,
                specification: finalSpec,
                resultValue: finalVal,
                isCompliant: remoteP.isCompliant !== undefined ? remoteP.isCompliant : (localP?.isCompliant ?? true),
              };
            });
            needsUpdate = true;
            needsD1Sync = true;
          }
          if (grn.qcPayload.aiAssessment && !existingReport.aiAssessment) {
            existingReport.aiAssessment = grn.qcPayload.aiAssessment;
            needsUpdate = true;
            if (!matchedD1 || !d1AiAssessment) needsD1Sync = true;
          }
          if (grn.qcPayload.lotInternalNumber && (!existingReport.lotInternalNumber || existingReport.lotInternalNumber !== grn.qcPayload.lotInternalNumber)) {
            existingReport.lotInternalNumber = grn.qcPayload.lotInternalNumber;
            existingReport.reportNumber = grn.qcPayload.lotInternalNumber;
            needsUpdate = true;
            if (!matchedD1 || matchedD1.lot_internal_number !== grn.qcPayload.lotInternalNumber) needsD1Sync = true;
          }
          const targetRetest = grn.qcPayload.retestDate || grn.retestDate || (existingReport.materialType === 'raw' ? calculateAutoRetestDate('raw', existingReport.expiryDate, existingReport.receivedDate) : undefined);
          if (targetRetest && existingReport.retestDate !== targetRetest) {
            existingReport.retestDate = targetRetest;
            needsUpdate = true;
            if (!matchedD1 || (matchedD1.retest_date || '') !== targetRetest) needsD1Sync = true;
          }
        }

        // If official report is done, ensure lotInternalNumber and signatures exist
        const isOfficialDone = ['PASSED', 'PASSED_WITH_DEVIATION', 'REJECTED'].includes(existingReport.status);
        if (isOfficialDone) {
          const currentLot = existingReport.lotInternalNumber || grn.internalLotNumber;
          const normalized = currentLot
            ? normalizeLotNumber(currentLot, grn.receivedDate)
            : generateLotInternalNumber(grn.materialType, storedReports, grn.receivedDate);
          if (existingReport.lotInternalNumber !== normalized) {
            existingReport.lotInternalNumber = normalized;
            existingReport.reportNumber = normalized;
            needsUpdate = true;
            if (!matchedD1 || matchedD1.lot_internal_number !== normalized) needsD1Sync = true;
          }
          if (!existingReport.staffSignature || existingReport.staffSignature.signerName === 'Staf Analis QC') {
            existingReport.staffSignature = {
              signerName: existingReport.sampledBy || 'Ayu',
              signerNik: 'LMS20001',
              signerRole: 'Staf Analis QC',
              signedAt: grn.createdAt || existingReport.createdAt || new Date().toISOString(),
              signatureHash: generateDigitalSignatureHash('LMS20001', existingReport.sampledBy || 'Ayu', existingReport.status === 'REJECTED' ? 'REJECT' : 'RELEASE', existingReport.lotInternalNumber || existingReport.grnNumber),
            };
            needsUpdate = true;
            needsD1Sync = true;
          }
          if (!existingReport.qmSignature || existingReport.qmSignature.signerName === 'Quality Manager (Apoteker PJ)' || existingReport.qmSignature.signerName === 'Quality Manager') {
            existingReport.qmSignature = {
              signerName: 'Michael',
              signerNik: 'LMS20003',
              signerRole: 'Quality Manager',
              signedAt: grn.createdAt || existingReport.createdAt || new Date().toISOString(),
              signatureHash: generateDigitalSignatureHash('LMS20003', 'Michael', existingReport.status === 'REJECTED' ? 'REJECT' : 'RELEASE', existingReport.lotInternalNumber || existingReport.grnNumber),
            };
            needsUpdate = true;
            needsD1Sync = true;
          }
          if (!existingReport.qmDecision) {
            existingReport.qmDecision = existingReport.status === 'REJECTED' ? 'REJECT' : (existingReport.status === 'PASSED_WITH_DEVIATION' ? 'RELEASE_BY_DEVIATION' : 'RELEASE');
            needsUpdate = true;
            if (!matchedD1 || !matchedD1.qm_decision) needsD1Sync = true;
          }
          if (!grn.qcPayload && !matchedD1) {
            syncQcReportToSupabase(existingReport, grn.notes).catch((e) => {
              console.warn('[qualityService] Background payload sync to Supabase warning:', e);
            });
          }
        }

        if (grn.sampledContainers && (!existingReport.sampledContainers || existingReport.sampledContainers !== grn.sampledContainers)) {
          existingReport.sampledContainers = grn.sampledContainers;
          existingReport.sampledBy = grn.sampledBy || existingReport.sampledBy;
          existingReport.samplingDateTime = grn.samplingDateTime || existingReport.samplingDateTime;
          if (grn.actualSampleSize !== undefined && grn.actualSampleSize !== null) {
            existingReport.actualSampleSize = grn.actualSampleSize;
            existingReport.actualSampleUnit = grn.actualSampleUnit;
          }
          needsUpdate = true;
          if (!matchedD1 || matchedD1.sampled_containers !== grn.sampledContainers) needsD1Sync = true;
        }
        
        // Only transition REVERTED_TO_WAREHOUSE back to QUARANTINE if QC DB already reflects QUARANTINE or Warehouse explicitly logged repair
        const wasRepairedByWarehouse =
          typeof grn.notes === 'string' &&
          grn.notes.includes('Diperbaiki oleh Gudang') &&
          matchedD1?.status !== 'REVERTED_TO_WAREHOUSE';

        if (grn.qcStatus === 'QUARANTINE' && existingReport.status === 'REVERTED_TO_WAREHOUSE' && wasRepairedByWarehouse) {
          existingReport.status = 'QUARANTINE';
          existingReport.updatedAt = new Date().toISOString();
          needsUpdate = true;
          needsD1Sync = true;
        } else if (existingReport.status === 'REVERTED_TO_WAREHOUSE' && grn.qcStatus !== 'REVERTED_TO_WAREHOUSE') {
          // Follow QC authoritative status and auto-heal stale warehouse_grn row
          fetch('/api/grn', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: grn.id,
              grnNumber: grn.grnNumber,
              qcStatus: 'REVERTED_TO_WAREHOUSE',
              revertReason: sanitizeRevertReason(existingReport.revertReason) || null,
              revertedBy: existingReport.revertedBy || null,
              revertedAt: existingReport.revertedAt || null,
            }),
          }).catch(() => {});
        }

        if (
          existingReport.quantityReceived !== grn.quantityReceived ||
          existingReport.containerCount !== grn.containerCount ||
          existingReport.unit !== grn.unit ||
          existingReport.containerType !== grn.containerType
        ) {
          existingReport.quantityReceived = grn.quantityReceived;
          existingReport.containerCount = grn.containerCount;
          existingReport.unit = grn.unit;
          existingReport.containerType = grn.containerType;
          existingReport.samplingInfo = calculateSamplingPlan(
            grn.materialType,
            grn.quantityReceived,
            grn.containerCount,
            grn.unit,
            grn.containerType
          );
          needsUpdate = true;
          if (
            !matchedD1 ||
            Number(matchedD1.quantity_received || 0) !== Number(grn.quantityReceived || 0) ||
            Number(matchedD1.container_count || 1) !== Number(grn.containerCount || 1)
          ) {
            needsD1Sync = true;
          }
        }

        if (grn.batchNumber && grn.batchNumber !== existingReport.batchNumberVendor) {
          existingReport.batchNumberVendor = grn.batchNumber;
          needsUpdate = true;
          if (!matchedD1 || matchedD1.batch_number !== grn.batchNumber) needsD1Sync = true;
        }
        if (grn.manufacturer && grn.manufacturer !== existingReport.manufacturer) {
          existingReport.manufacturer = grn.manufacturer;
          needsUpdate = true;
          if (!matchedD1 || matchedD1.manufacturer !== grn.manufacturer) needsD1Sync = true;
        }
        if (grn.distributor && grn.distributor !== existingReport.distributor) {
          existingReport.distributor = grn.distributor;
          needsUpdate = true;
          if (!matchedD1 || matchedD1.distributor !== grn.distributor) needsD1Sync = true;
        }
        // deliveryNoteNumber & poNumber are warehouse fields not persisted on qc_inspection_reports
        if (grn.deliveryNoteNumber && grn.deliveryNoteNumber !== existingReport.deliveryNoteNumber) {
          existingReport.deliveryNoteNumber = grn.deliveryNoteNumber;
          needsUpdate = true;
        }
        if (grn.poNumber && grn.poNumber !== existingReport.poNumber) {
          existingReport.poNumber = grn.poNumber;
          needsUpdate = true;
        }
        if (grn.expiryDate && grn.expiryDate !== existingReport.expiryDate) {
          existingReport.expiryDate = grn.expiryDate;
          needsUpdate = true;
          if (!matchedD1 || matchedD1.expiry_date !== grn.expiryDate) needsD1Sync = true;
        }
        if (grn.actualSampleSize !== undefined && grn.actualSampleSize !== null && grn.actualSampleSize !== existingReport.actualSampleSize) {
          existingReport.actualSampleSize = grn.actualSampleSize;
          needsUpdate = true;
          if (!matchedD1 || Number(matchedD1.actual_sample_size ?? -1) !== Number(grn.actualSampleSize)) needsD1Sync = true;
        }
        if (grn.actualSampleUnit && grn.actualSampleUnit !== existingReport.actualSampleUnit) {
          existingReport.actualSampleUnit = grn.actualSampleUnit;
          needsUpdate = true;
          if (!matchedD1 || matchedD1.actual_sample_unit !== grn.actualSampleUnit) needsD1Sync = true;
        }

        // Live Synchronization with Master Bahan Kemas / Bahan Baku (Bagian B)
        const isAuthorizedByQm = [
          'PASSED',
          'PASSED_WITH_DEVIATION',
          'REJECTED',
        ].includes(existingReport.status) || Boolean(existingReport.qmSignature);

        const shouldSyncMasterParams =
          !isAuthorizedByQm &&
          effectiveParamTemplates.length > 0;

        if (shouldSyncMasterParams) {
          const currentParams = existingReport.parameters || [];
          const { aligned: combinedParams, changed } = syncParametersWithMasterTemplates(
            currentParams,
            effectiveParamTemplates
          );

          if (changed || currentParams.length === 0) {
            const prevSerialized = JSON.stringify(d1Params || currentParams);
            const nextSerialized = JSON.stringify(combinedParams);

            existingReport.parameters = combinedParams;
            needsUpdate = true;
            if (!matchedD1 || prevSerialized !== nextSerialized) {
              needsD1Sync = true;
            }
          }
        }

        if (needsUpdate) {
          isModified = true;
        }
        if (needsD1Sync) {
          syncQcReportToD1(existingReport).catch((e) => {
            console.warn('[qualityService] Failed to persist synchronized master params to D1:', e);
          });
        }
      }
    });

    // Also include any standalone D1 reports (e.g. Lot LBB2610050) that might not be in warehouse_grn records
    d1QcRows.forEach((row: any) => {
      const alreadyIn = storedReports.some(
        (r) => r.id === row.id || (row.lot_internal_number && r.lotInternalNumber === row.lot_internal_number) || (row.grn_number && r.grnNumber === row.grn_number)
      );
      if (!alreadyIn) {
        let p = [];
        try { p = typeof row.parameters_json === 'string' ? JSON.parse(row.parameters_json) : (row.parameters_json || []); } catch {}
        let sSig = undefined;
        try { sSig = typeof row.staff_signature_json === 'string' ? JSON.parse(row.staff_signature_json) : row.staff_signature_json; if (sSig && Object.keys(sSig).length === 0) sSig = undefined; } catch {}
        let qSig = undefined;
        try { qSig = typeof row.qm_signature_json === 'string' ? JSON.parse(row.qm_signature_json) : row.qm_signature_json; if (qSig && Object.keys(qSig).length === 0) qSig = undefined; } catch {}

        storedReports.push({
          id: row.id,
          grnId: row.grn_id,
          grnNumber: row.grn_number,
          reportNumber: row.report_number || row.lot_internal_number,
          lotInternalNumber: row.lot_internal_number,
          materialCode: row.material_code,
          materialName: row.material_name,
          materialType: row.material_type || 'raw',
          batchNumberVendor: row.batch_number || '',
          quantityReceived: Number(row.quantity_received || 0),
          unit: row.unit || 'kg',
          containerCount: Number(row.container_count || 1),
          containerType: row.container_type || 'Drum / Zak',
          manufacturer: row.manufacturer || '',
          distributor: row.distributor || '',
          receivedDate: row.received_date || '',
          expiryDate: row.expiry_date || '',
          retestDate: row.retest_date || '',
          storageConditions: row.storage_conditions || '',
          status: (row.status as QcInspectionStatus) || 'QUARANTINE',
          parameters: p,
          samplingInfo: {},
          staffDecision: row.staff_decision,
          staffNotes: row.staff_notes || '',
          staffSignature: sSig,
          qmDecision: row.qm_decision,
          qmNotes: row.qm_notes || '',
          qmDeviationNumber: row.qm_deviation_number || '',
          qmSignature: qSig,
          revertReason: sanitizeRevertReason(row.revert_reason),
          revertedBy: row.reverted_by || undefined,
          revertedAt: row.reverted_at || undefined,
          actualSampleSize: row.actual_sample_size !== null ? Number(row.actual_sample_size) : undefined,
          actualSampleUnit: row.actual_sample_unit || undefined,
          sampledContainers: row.sampled_containers || undefined,
          sampledBy: row.sampled_by || undefined,
          samplingDateTime: row.sampling_date_time || undefined,
          createdAt: row.created_at || new Date().toISOString(),
          updatedAt: row.updated_at || new Date().toISOString(),
        } as any);
        isModified = true;
      }
    });

    memoryReports = storedReports;
    lastReportsFetchTime = Date.now();
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(QC_REPORTS_STORAGE_KEY, JSON.stringify(storedReports));
      } catch {}
    }
    return storedReports;
    };

    const runPromise = fetchAndSync().finally(() => {
      if (pendingReportsPromise === runPromise) {
        pendingReportsPromise = null;
      }
    });
    if (!forceRefresh) {
      pendingReportsPromise = runPromise;
    }
    return runPromise;
  },

  /**
   * Start QC inspection process (Transitions QUARANTINE -> QUALITY_CONTROL_PROCESS)
   */
  startInspectionProcess: async (reportId: string, user: UserProfile): Promise<QcInspectionReport> => {
    let reports = await qualityService.getReports();
    let report = findMatchingQcReport(reports, reportId);

    if (!report) {
      // Fallback: check warehouse records
      const grnRecords = await warehouseService.getGrnRecords();
      const matchedGrn = grnRecords.find((g) => g.id === reportId || g.grnNumber === reportId);
      if (matchedGrn) {
        reports = await qualityService.getReports();
        report = findMatchingQcReport(reports, matchedGrn.grnNumber) || findMatchingQcReport(reports, matchedGrn.id);
      }
    }

    if (!report) throw new Error('Laporan QC tidak ditemukan');

    report.status = 'QUALITY_CONTROL_PROCESS';
    report.sampledBy = user.name;
    report.updatedAt = new Date().toISOString();

    // Update GRN status in warehouse
    await qualityService.syncGrnStatus(report.grnId, 'QUALITY_CONTROL_PROCESS');
    await syncQcReportToSupabase(report);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qc_reports_updated', { detail: { id: report.id, report } }));
    }

    // Broadcast info notification
    await qualityService.createNotification({
      title: 'Sampling & Pengujian Dimulai',
      message: `Staf QC ${user.name} telah memulai proses sampling & pengujian untuk ${report.materialName} (${report.grnNumber}).`,
      type: 'INFO',
      targetDepartments: ['quality', 'warehouse'],
      targetRoles: ['manager', 'supervisor', 'staff'],
      reportId: report.id,
      grnNumber: report.grnNumber,
    });

    return report;
  },

  /**
   * Revert report back to warehouse with mandatory reason & password verification
   */
  /**
   * Cancel / Revert an inspection report, with selectable destination:
   * - 'warehouse': Revert back to warehouse (status 'REVERTED_TO_WAREHOUSE') so warehouse can correct GRN data.
   * - 'analyst': Revert back to QC Lab testing (status 'QUALITY_CONTROL_PROCESS') so lab analyst can re-test / edit parameters.
   */
  cancelRelease: async (
    reportId: string,
    destination: 'warehouse' | 'analyst',
    reason: string,
    user: UserProfile,
    passwordInput: string
  ): Promise<QcInspectionReport> => {
    if (!passwordInput) {
      throw new Error('Kata sandi otorisasi wajib diisi.');
    }
    const verifyRes = await authService.verifyPassword(user.nik, passwordInput);
    if (!verifyRes.valid) {
      throw new Error(verifyRes.error || 'Kata sandi tidak valid. Otorisasi pembatalan / revert ditolak.');
    }

    const reasonCheck = validateRevertReason(
      reason,
      destination === 'warehouse' ? 'Alasan pengembalian ke Gudang' : 'Alasan pembatalan release'
    );
    if (!reasonCheck.valid) {
      throw new Error(reasonCheck.error || 'Alasan pembatalan / revert wajib diisi dengan jelas (minimal 5 karakter).');
    }
    const cleanReason = reasonCheck.cleaned;

    let reports = await qualityService.getReports();
    let report = findMatchingQcReport(reports, reportId);
    if (!report) {
      const grnRecords = await warehouseService.getGrnRecords();
      const matchedGrn = grnRecords.find((g) => g.id === reportId || g.grnNumber === reportId);
      if (matchedGrn) {
        reports = await qualityService.getReports();
        report = findMatchingQcReport(reports, matchedGrn.grnNumber) || findMatchingQcReport(reports, matchedGrn.id);
      }
    }
    if (!report) throw new Error('Laporan QC tidak ditemukan');

    const now = new Date().toISOString();
    const isFromRelease = report.status === 'PASSED' || report.status === 'PASSED_WITH_DEVIATION';

    // Clear QM release authorization because release is cancelled / reverted
    report.qmSignature = undefined;
    report.qmDecision = undefined;
    report.qmDeviationNumber = undefined;
    report.qmNotes = undefined;

    if (destination === 'warehouse') {
      report.status = 'REVERTED_TO_WAREHOUSE';
      report.revertReason = cleanReason;
      report.revertedBy = `${user.name} (${user.role.toUpperCase()})`;
      report.revertedAt = now;
      report.updatedAt = now;

      // Sync to warehouse
      await qualityService.syncGrnStatus(report.grnId, 'REVERTED_TO_WAREHOUSE', {
        notes: isFromRelease
          ? `Pembatalan Rilis ke Gudang oleh ${user.name}: "${cleanReason}"`
          : cleanReason,
        revertReason: cleanReason,
        revertedBy: `${user.name} (${user.role.toUpperCase()})`,
        revertedAt: report.revertedAt,
      });

      // Broadcast warning notification to Warehouse & Quality
      await qualityService.createNotification({
        title: isFromRelease ? 'Rilis Dibatalkan (Dikembalikan ke Gudang)' : 'Penerimaan Direvert oleh QC',
        message: `Bahan ${report.materialName} (${report.grnNumber}) ${isFromRelease ? 'dibatalkan rilisnya dan ' : ''}dikembalikan ke Gudang oleh ${user.name}. Alasan: "${cleanReason}". Gudang dapat melakukan koreksi data.`,
        type: 'WARNING',
        targetDepartments: ['warehouse', 'quality'],
        targetRoles: ['staff', 'supervisor', 'manager'],
        reportId: report.id,
        grnNumber: report.grnNumber,
      });
    } else {
      // destination === 'analyst' (Ke Analisa)
      report.status = 'QUALITY_CONTROL_PROCESS';
      report.qmRevertToLabReason = cleanReason;
      report.qmRevertToLabBy = `${user.name} (${user.role.toUpperCase()})`;
      report.qmRevertToLabAt = now;
      report.updatedAt = now;

      // Reset staff decision so analyst can re-analyze, re-evaluate parameters, and re-submit
      report.staffDecision = undefined;
      report.staffSignature = undefined;

      // Sync to warehouse
      await qualityService.syncGrnStatus(report.grnId, 'QUALITY_CONTROL_PROCESS', {
        notes: isFromRelease
          ? `Pembatalan Rilis ke Analisa Lab QC oleh ${user.name}: "${cleanReason}"`
          : `Dikembalikan ke Proses Analisa Lab oleh ${user.name}: "${cleanReason}"`,
      });

      // Broadcast notification to Quality Department
      await qualityService.createNotification({
        title: isFromRelease ? 'Rilis Dibatalkan (Dikembalikan ke Uji Lab)' : 'Dikembalikan ke Proses Analisa Lab',
        message: `Bahan ${report.materialName} (${report.grnNumber}) ${isFromRelease ? 'dibatalkan rilisnya dan ' : ''}dikembalikan ke meja Analis QC oleh ${user.name} untuk pengujian/koreksi hasil analisa. Catatan: "${cleanReason}".`,
        type: 'WARNING',
        targetDepartments: ['quality'],
        targetRoles: ['staff', 'supervisor', 'admin', 'manager'],
        reportId: report.id,
        lotInternalNumber: report.lotInternalNumber,
        grnNumber: report.grnNumber,
      });
    }

    await syncQcReportToSupabase(report);

    // Invalidate stock cache so warehouse inventory instantly updates and doesn't treat lot as released
    import('../warehouse/stockService')
      .then(({ stockService }) => stockService.invalidateStockCache())
      .catch(() => {});

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qc_reports_updated', { detail: { id: report.id, report } }));
    }

    soundService.play('revert');

    return report;
  },

  /**
   * Revert report back to warehouse with mandatory reason & password verification (alias of cancelRelease to 'warehouse')
   */
  revertToWarehouse: async (
    reportId: string,
    reason: string,
    user: UserProfile,
    passwordInput: string
  ): Promise<QcInspectionReport> => {
    return qualityService.cancelRelease(reportId, 'warehouse', reason, user, passwordInput);
  },

  /**
   * Revert report from Awaiting QM Authorization back to Lab Testing Process (Proses Uji Lab)
   * with mandatory revision instructions and Quality Manager password verification.
   */
  revertToLabProcess: async (
    reportId: string,
    revisionInstruction: string,
    qmUser: UserProfile,
    passwordInput: string
  ): Promise<QcInspectionReport> => {
    if (!isQualityManager(qmUser)) {
      throw new Error('Akses Ditolak: Hanya Quality Manager atau Super Admin yang memiliki hak mengembalikan laporan ke uji lab.');
    }
    if (!passwordInput) {
      throw new Error('Kata sandi otorisasi Quality Manager wajib diisi.');
    }
    const verifyRes = await authService.verifyPassword(qmUser.nik, passwordInput);
    if (!verifyRes.valid) {
      throw new Error(verifyRes.error || 'Kata sandi tidak valid. Otorisasi pengembalian ke uji lab ditolak.');
    }

    const instructionCheck = validateRevertReason(revisionInstruction, 'Instruksi/alasan revisi uji lab');
    if (!instructionCheck.valid) {
      throw new Error(instructionCheck.error || 'Instruksi/alasan revisi uji lab wajib diisi dengan jelas (minimal 5 karakter).');
    }
    const cleanInstruction = instructionCheck.cleaned;

    let reports = await qualityService.getReports();
    let report = findMatchingQcReport(reports, reportId);
    if (!report) {
      const grnRecords = await warehouseService.getGrnRecords();
      const matchedGrn = grnRecords.find((g) => g.id === reportId || g.grnNumber === reportId);
      if (matchedGrn) {
        reports = await qualityService.getReports();
        report = findMatchingQcReport(reports, matchedGrn.grnNumber) || findMatchingQcReport(reports, matchedGrn.id);
      }
    }
    if (!report) throw new Error('Laporan QC tidak ditemukan');

    const now = new Date().toISOString();

    report.status = 'QUALITY_CONTROL_PROCESS';
    report.qmRevertToLabReason = cleanInstruction;
    report.qmRevertToLabBy = `${qmUser.name} (Quality Manager)`;
    report.qmRevertToLabAt = now;
    report.updatedAt = now;

    // Sync to warehouse
    await qualityService.syncGrnStatus(report.grnId, 'QUALITY_CONTROL_PROCESS', {
      notes: `Revisi Uji Lab dari QM (${qmUser.name}): "${cleanInstruction}"`,
    });
    await syncQcReportToSupabase(report);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qc_reports_updated', { detail: { id: report.id, report } }));
    }

    // Broadcast notification to Quality Department
    await qualityService.createNotification({
      title: 'Laporan Dikembalikan ke Uji Lab oleh QM',
      message: `Laporan Lot ${report.lotInternalNumber || report.grnNumber} (${report.materialName}) dikembalikan ke Uji Lab oleh QM (${qmUser.name}). Catatan revisi: "${cleanInstruction}".`,
      type: 'WARNING',
      targetDepartments: ['quality'],
      targetRoles: ['staff', 'supervisor', 'admin'],
      reportId: report.id,
      lotInternalNumber: report.lotInternalNumber,
      grnNumber: report.grnNumber,
    });

    soundService.play('warning');

    return report;
  },

  /**
   * Save QC inspection draft in real-time to SQLite physical table and local storage
   */
  saveInspectionDraft: async (draftData: {
    id?: string;
    grnId?: string;
    grnNumber?: string;
    lotInternalNumber?: string;
    parameters: QcParameterResult[];
    staffNotes?: string;
    staffDecision?: 'RELEASE' | 'REJECT';
    actualSampleSize?: number;
    actualSampleUnit?: string;
    retestDate?: string;
    sampledContainers?: string;
    samplingDateTime?: string;
    materialCode?: string;
    materialName?: string;
    materialType?: string;
  }): Promise<{ success: boolean; savedAt: string }> => {
    const nowIso = new Date().toISOString();
    // 1. Instant local storage persistence for browser crash / refresh safety
    try {
      const draftKey = `lsm_qc_draft_${draftData.lotInternalNumber || draftData.grnNumber || draftData.id}`;
      localStorage.setItem(draftKey, JSON.stringify({ ...draftData, savedAt: nowIso }));
    } catch {}

    // 2. Persist to Cloudflare D1 physical table via /api/qc/draft
    try {
      const res = await fetch('/api/qc/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draftData),
      });
      if (res.ok) {
        return { success: true, savedAt: nowIso };
      }
    } catch (e) {
      console.warn('[qualityService] Failed to auto-save draft to D1:', e);
    }
    return { success: true, savedAt: nowIso };
  },

  /**
   * Retrieve cached inspection draft
   */
  getInspectionDraft: (identifier?: string | null): any | null => {
    if (!identifier || typeof window === 'undefined' || !window.localStorage) return null;
    try {
      const raw = localStorage.getItem(`lsm_qc_draft_${identifier}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  /**
   * Submit Staff QC analysis, confirm with password, issue Internal Lot Number, and transition to AWAITING_QM_AUTHORIZATION
   */
  submitStaffAnalysis: async (
    reportId: string,
    parameters: QcParameterResult[],
    staffDecision: 'RELEASE' | 'REJECT',
    staffNotes: string,
    staffUser: UserProfile,
    passwordInput: string,
    actualSampleSize?: number,
    actualSampleUnit?: string,
    retestDate?: string,
    sampledContainers?: string,
    samplingDateTime?: string
  ): Promise<QcInspectionReport> => {
    // 1. Verify staff password
    const effectiveNik = staffUser.nik || (staffUser as any).email || (staffUser as any).id || 'LMS20001';
    const verifyRes = await authService.verifyPassword(effectiveNik, passwordInput);
    if (!verifyRes.valid) {
      throw new Error(verifyRes.error || 'Kata sandi staf tidak valid. Otorisasi tanda tangan digital ditolak.');
    }

    let reports = await qualityService.getReports();
    let report = findMatchingQcReport(reports, reportId);
    if (!report) {
      const grnRecords = await warehouseService.getGrnRecords();
      const matchedGrn = grnRecords.find((g) => g.id === reportId || g.grnNumber === reportId);
      if (matchedGrn) {
        reports = await qualityService.getReports();
        report = findMatchingQcReport(reports, matchedGrn.grnNumber) || findMatchingQcReport(reports, matchedGrn.id);
      }
    }
    if (!report) throw new Error('Laporan QC tidak ditemukan');

    // 2. Generate or preserve Internal Lot / Report Number (LBB... / LBK...)
    if (!report.lotInternalNumber) {
      report.lotInternalNumber = generateLotInternalNumber(report.materialType, reports, report.receivedDate, report.grnNumber);
      report.reportNumber = report.lotInternalNumber;
    }

    // 3. Perform AI Assessment
    const aiAssessment = analyzeLabResults(report.materialName, report.materialType, parameters);

    // 4. Record Staff Digital Signature
    const signatureHash = generateDigitalSignatureHash(
      staffUser.nik,
      staffUser.name,
      staffDecision,
      report.lotInternalNumber
    );

    // Re-resolve master parameters using cached master data
    const packagingMaterials = await packagingService.getPackagingMaterials();
    const rawMaterials = await materialService.getMaterials();
    
    let masterParams: Array<{ name: string; spec: string }> = [];
    const isPackagingType = ['packaging', 'pm', 'bahan kemas', 'packaging_material', 'bk'].includes((report.materialType || '').trim().toLowerCase()) ||
      (report.materialType || '').toLowerCase().includes('kemas') ||
      (report.materialType || '').toLowerCase().includes('pack');
    const cleanCode = (report.materialCode || '').trim().toLowerCase();
    const cleanName = (report.materialName || '').trim().toLowerCase();

    if (isPackagingType) {
      let matchedPM = (report as any).materialId ? packagingMaterials.find((item) => item.id === (report as any).materialId) : undefined;
      if (!matchedPM && cleanCode) {
        matchedPM = packagingMaterials.find((item) => (item.code || "").trim().toLowerCase() === cleanCode);
      }
      if (!matchedPM && cleanName) {
        matchedPM = packagingMaterials.find((item) => (item.name || "").trim().toLowerCase() === cleanName);
      }
      const pm = matchedPM;
      if (pm?.qcParameters && pm.qcParameters.length > 0) {
        masterParams = pm.qcParameters
          .filter(p => (p.name && p.name.trim()) || (p.parameterName && p.parameterName.trim()))
          .map(p => ({
            name: (p.name || p.parameterName || 'Parameter').trim(),
            spec: p.specification || p.acceptanceCondition || 'Sesuai Standar Spesifikasi Mutu'
          }));
      }
    } else {
      let matchedRM = (report as any).materialId ? rawMaterials.find((item) => item.id === (report as any).materialId) : undefined;
      if (!matchedRM && cleanCode) {
        matchedRM = rawMaterials.find((item) => (item.code || "").trim().toLowerCase() === cleanCode);
      }
      if (!matchedRM && cleanName) {
        matchedRM = rawMaterials.find((item) => (item.name || "").trim().toLowerCase() === cleanName);
      }
      const rm = matchedRM;
      if (rm?.qcParameters && rm.qcParameters.length > 0) {
        masterParams = rm.qcParameters
          .filter(p => (p.name && p.name.trim()) || (p.parameterName && p.parameterName.trim()))
          .map(p => ({
            name: (p.name || p.parameterName || 'Parameter').trim(),
            spec: p.specification || p.acceptanceCondition || 'Sesuai Standar Spesifikasi Mutu'
          }));
      }
    }

    // Retain submitted parameters mapped to master parameters, or preserve submitted parameters
    if (masterParams.length > 0) {
      report.parameters = masterParams.map((mp, idx) => {
        const matchedSubmitted = parameters.find(p => {
          const pName = (p.parameterName || '').trim().toLowerCase();
          const mName = mp.name.trim().toLowerCase();
          if (pName === mName) return true;
          if ((mName === 'ph' || mName.startsWith('ph ') || mName.startsWith('ph(')) &&
              (pName === 'ph' || pName.startsWith('ph ') || pName.startsWith('ph('))) {
            return true;
          }
          return false;
        });
        return {
          id: matchedSubmitted?.id || `param-${Date.now()}-${idx}`,
          parameterName: mp.name,
          specification: mp.spec,
          resultValue: matchedSubmitted?.resultValue !== undefined ? matchedSubmitted.resultValue : '',
          isCompliant: matchedSubmitted?.isCompliant ?? true,
          notes: matchedSubmitted?.notes || '',
        };
      });

      // Also retain any extra submitted parameters (including custom parameters or specific pH parameters)
      const extraSubmitted = parameters.filter(p => {
        const pName = (p.parameterName || '').trim().toLowerCase();
        return !masterParams.some(mp => {
          const mName = mp.name.trim().toLowerCase();
          return pName === mName ||
            ((mName === 'ph' || mName.startsWith('ph ') || mName.startsWith('ph(')) &&
             (pName === 'ph' || pName.startsWith('ph ') || pName.startsWith('ph(')));
        });
      });
      if (extraSubmitted.length > 0) {
        report.parameters = [...report.parameters, ...extraSubmitted];
      }
    } else {
      report.parameters = parameters;
    }

    report.staffDecision = staffDecision;
    report.staffNotes = staffNotes || '';
    if (actualSampleSize !== undefined && actualSampleSize !== null && !isNaN(Number(actualSampleSize))) {
      report.actualSampleSize = Number(actualSampleSize);
      report.actualSampleUnit = actualSampleUnit || (report.materialType === 'raw' ? 'gram' : 'pcs');
    }
    if (retestDate) {
      report.retestDate = retestDate;
    } else if (!report.retestDate && report.materialType === 'raw') {
      report.retestDate = calculateAutoRetestDate('raw', report.expiryDate, report.receivedDate);
    }
    if (sampledContainers) {
      report.sampledContainers = sampledContainers;
    }
    report.samplingDateTime = samplingDateTime || new Date().toISOString();
    report.sampledBy = staffUser.name;

    report.staffSignature = {
      signerName: staffUser.name,
      signerNik: staffUser.nik,
      signerRole: getUserJabatan(staffUser),
      signedAt: new Date().toISOString(),
      signatureHash,
      notes: staffNotes,
    };

    report.aiAssessment = {
      priorityScore: 75,
      priorityRank: 'HIGH',
      priorityReason: 'Analisa lab selesai diinput oleh analis QC.',
      complianceScore: aiAssessment.complianceScore,
      deviationRisk: aiAssessment.deviationRisk,
      summary: aiAssessment.summary,
      suggestedAction: aiAssessment.suggestedAction,
    };

    report.status = 'AWAITING_QM_AUTHORIZATION';
    report.updatedAt = new Date().toISOString();

    // 1. Sync complete QC report payload directly to physical D1 database and Supabase
    await syncQcReportToD1(report);
    await syncQcReportToSupabase(report);

    // 2. Keep local memory cache updated immediately
    const memIdx = memoryReports.findIndex((m) => m.id === report.id || m.grnNumber === report.grnNumber);
    if (memIdx !== -1) {
      memoryReports[memIdx] = { ...report };
    } else {
      memoryReports.push({ ...report });
    }

    // 3. Sync GRN status to warehouse
    await qualityService.syncGrnStatus(report.grnId, 'AWAITING_QM_AUTHORIZATION', {
      actualSampleSize: report.actualSampleSize,
      actualSampleUnit: report.actualSampleUnit,
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qc_reports_updated', { detail: { id: report.id, report } }));
    }

    // Broadcast notification to Quality Manager & Supervisor
    await qualityService.createNotification({
      title: 'Menunggu Otorisasi Quality Manager',
      message: `Hasil analisa untuk Lot ${report.lotInternalNumber} (${report.materialName}) telah diselesaikan oleh ${staffUser.name} [Rekomendasi Staf: ${staffDecision === 'RELEASE' ? 'Memenuhi Syarat (Rilis)' : 'Tidak Memenuhi Syarat (Reject)'}]. Menunggu otorisasi Quality Manager.`,
      type: 'ALERT',
      targetDepartments: ['quality'],
      targetRoles: ['manager', 'supervisor', 'admin'],
      reportId: report.id,
      lotInternalNumber: report.lotInternalNumber,
      grnNumber: report.grnNumber,
    });

    soundService.play('info');

    return report;
  },

  /**
   * Final Authorization by Quality Manager with Password Verification
   */
  authorizeQualityManager: async (
    reportId: string,
    decision: 'RELEASE' | 'RELEASE_BY_DEVIATION' | 'REJECT',
    deviationNumber: string,
    qmNotes: string,
    qmUser: UserProfile,
    passwordInput: string
  ): Promise<QcInspectionReport> => {
    // 0. Verify Quality Manager role authority
    if (!isQualityManager(qmUser)) {
      throw new Error('Akses Ditolak: Otorisasi pelepasan/penolakan mutu (QM Authorization) hanya dapat dilakukan oleh Quality Manager atau Super Admin.');
    }

    // 1. Verify Quality Manager password
    const verifyRes = await authService.verifyPassword(qmUser.nik, passwordInput);
    if (!verifyRes.valid) {
      throw new Error(verifyRes.error || 'Kata sandi Quality Manager tidak valid. Otorisasi keputusan mutu ditolak.');
    }

    if (decision === 'RELEASE_BY_DEVIATION' && (!deviationNumber || deviationNumber.trim().length < 3)) {
      throw new Error('Nomor Form Deviasi / Kajian Risiko wajib dicantumkan untuk pelepasan berdeviasi.');
    }

    let reports = await qualityService.getReports();
    let report = findMatchingQcReport(reports, reportId);
    if (!report) {
      const grnRecords = await warehouseService.getGrnRecords();
      const matchedGrn = grnRecords.find((g) => g.id === reportId || g.grnNumber === reportId);
      if (matchedGrn) {
        reports = await qualityService.getReports();
        report = findMatchingQcReport(reports, matchedGrn.grnNumber) || findMatchingQcReport(reports, matchedGrn.id);
      }
    }
    if (!report) throw new Error('Laporan QC tidak ditemukan');

    // 2. Generate Manager Digital Signature
    const signatureHash = generateDigitalSignatureHash(
      qmUser.nik,
      qmUser.name,
      decision,
      report.lotInternalNumber || report.grnNumber
    );

    report.qmDecision = decision;
    report.qmDeviationNumber = deviationNumber || '';
    report.qmNotes = qmNotes || '';
    report.qmSignature = {
      signerName: qmUser.name,
      signerNik: qmUser.nik,
      signerRole: 'Quality Manager',
      signedAt: new Date().toISOString(),
      signatureHash,
      notes: qmNotes,
    };

    let finalStatus: QcInspectionStatus = 'PASSED';
    let labelColor = 'HIJAU (DILULUSKAN)';

    if (decision === 'RELEASE') {
      finalStatus = 'PASSED';
      labelColor = 'HIJAU (DILULUSKAN / RELEASE)';
    } else if (decision === 'RELEASE_BY_DEVIATION') {
      finalStatus = 'PASSED_WITH_DEVIATION';
      labelColor = 'HIJAU (DILULUSKAN DENGAN DEVIASI)';
    } else {
      finalStatus = 'REJECTED';
      labelColor = 'MERAH (DITOLAK / REJECTED)';
    }

    report.status = finalStatus;
    report.updatedAt = new Date().toISOString();

    // Sync to physical D1 database, warehouse, and Supabase
    await syncQcReportToD1(report);
    await qualityService.syncGrnStatus(report.grnId, finalStatus);
    await syncQcReportToSupabase(report);

    qualityService.invalidateCache();

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qc_reports_updated', { detail: { id: report.id, report } }));
      window.dispatchEvent(new CustomEvent('warehouse_grn_updated', { detail: { grnId: report.grnId } }));
    }

    // Multi-Broadcast Notification (SPV, Staf QC, and Warehouse)
    const decisionText =
      decision === 'RELEASE'
        ? 'DILULUSKAN (RELEASE)'
        : decision === 'RELEASE_BY_DEVIATION'
        ? `DILULUSKAN DENGAN DEVIASI (No: ${deviationNumber})`
        : 'DITOLAK (REJECTED)';

    // Notification to Warehouse
    await qualityService.createNotification({
      title: `Disposisi Mutu Lot ${report.lotInternalNumber}: ${decisionText}`,
      message:
        decision === 'REJECT'
          ? `Bahan ${report.materialName} (No. Lot: ${report.lotInternalNumber}, GRN: ${report.grnNumber}) DITOLAK oleh Quality Manager (${qmUser.name}). Gudang segera tempel label MERAH dan pindahkan ke Ruang Karantina Tolak/Retur.`
          : `Bahan ${report.materialName} (No. Lot: ${report.lotInternalNumber}, GRN: ${report.grnNumber}) telah ${decisionText} oleh Quality Manager (${qmUser.name}). Gudang silakan pasang label HIJAU dan pindahkan ke rak stok aktif siap timbang.`,
      type: decision === 'REJECT' ? 'ALERT' : 'SUCCESS',
      targetDepartments: ['warehouse', 'quality', 'ppic'],
      targetRoles: ['staff', 'supervisor', 'manager'],
      reportId: report.id,
      lotInternalNumber: report.lotInternalNumber,
      grnNumber: report.grnNumber,
    });

    if (decision === 'REJECT') {
      soundService.play('warning');
    } else {
      soundService.play('success');
    }

    return report;
  },

  /**
   * Update sampling status for a specific container of a QC Inspection Report & Warehouse GRN
   * Persists both to local storage and remote database (Supabase warehouse_grn)
   */
  updateContainerSampling: async (
    reportOrGrnId: string,
    containerIndex: number,
    isSampled: boolean,
    user?: UserProfile | null,
    actualSampleSize?: number,
    actualSampleUnit?: string
  ): Promise<{ report: QcInspectionReport; grn?: GrnRecord }> => {
    let reports = await qualityService.getReports();
    let report = reports.find(
      (r) =>
        r.id === reportOrGrnId ||
        r.grnId === reportOrGrnId ||
        r.grnNumber === reportOrGrnId ||
        r.lotInternalNumber === reportOrGrnId
    );

    if (!report) {
      // Fallback: search in warehouse records directly
      const grnRecords = await warehouseService.getGrnRecords();
      const matchedGrn = grnRecords.find(
        (g) => g.id === reportOrGrnId || g.grnNumber === reportOrGrnId || (g as any).internalLotNumber === reportOrGrnId
      );
      if (matchedGrn) {
        reports = await qualityService.getReports();
        report = reports.find((r) => r.grnId === matchedGrn.id || r.grnNumber === matchedGrn.grnNumber);
      }
    }

    if (!report) {
      throw new Error(`Catatan QC untuk ID/GRN/Lot ${reportOrGrnId} tidak ditemukan.`);
    }

    const defaultCount = report.samplingInfo?.sampleSizeQuantity || 1;
    const newSampledStr = toggleContainerSampled(
      report.sampledContainers,
      containerIndex,
      report.containerCount,
      report.containerType,
      isSampled,
      defaultCount
    );

    const operatorName = user?.name || (user as any)?.fullName || report.sampledBy || 'Staf Analis QC';
    const nowIso = new Date().toISOString();

    report.sampledContainers = newSampledStr;
    report.sampledBy = operatorName;
    report.samplingDateTime = nowIso;
    if (actualSampleSize !== undefined && actualSampleSize !== null && !isNaN(Number(actualSampleSize))) {
      report.actualSampleSize = Number(actualSampleSize);
      if (actualSampleUnit) {
        report.actualSampleUnit = actualSampleUnit;
      }
    }
    report.updatedAt = nowIso;

    // Sync to Warehouse & Supabase database
    let updatedGrn: GrnRecord | undefined;
    try {
      const records = await warehouseService.getGrnRecords();
      const targetGrn = records.find((g) => g.id === report!.grnId || g.grnNumber === report!.grnNumber);
      if (targetGrn) {
        targetGrn.sampledContainers = newSampledStr;
        targetGrn.sampledBy = operatorName;
        targetGrn.samplingDateTime = nowIso;
        if (actualSampleSize !== undefined && actualSampleSize !== null && !isNaN(Number(actualSampleSize))) {
          targetGrn.actualSampleSize = Number(actualSampleSize);
        }
        if (actualSampleUnit) {
          targetGrn.actualSampleUnit = actualSampleUnit;
        }

        updatedGrn = await warehouseService.updateGrnRecord(targetGrn.id, {
          sampledContainers: newSampledStr,
          sampledBy: operatorName,
          samplingDateTime: nowIso,
          actualSampleSize: targetGrn.actualSampleSize,
          actualSampleUnit: targetGrn.actualSampleUnit,
        });
      }
    } catch (err) {
      console.warn('Failed to sync sampling to warehouse/database:', err);
    }

    soundService.play('success');

    await syncQcReportToSupabase(report);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('qc_reports_updated', { detail: { id: report.id, report } }));
    }

    // Notify listeners / custom event for real-time reactivity across tabs/components
    window.dispatchEvent(
      new CustomEvent('qc_sampling_updated', {
        detail: {
          reportId: report.id,
          grnNumber: report.grnNumber,
          containerIndex,
          isSampled,
          sampledContainers: newSampledStr,
          sampledBy: operatorName,
          samplingDateTime: nowIso,
        },
      })
    );

    return { report, grn: updatedGrn };
  },

  /**
   * Helper to sync status with warehouse GRN records in storage and database
   */
  syncGrnStatus: async (
    grnId: string,
    newStatus: string,
    options?: string | {
      notes?: string;
      revertReason?: string;
      revertedBy?: string;
      revertedAt?: string;
      actualSampleSize?: number;
      actualSampleUnit?: string;
      sampledContainers?: string;
      sampledBy?: string;
      samplingDateTime?: string;
    }
  ) => {
    try {
      const records = await warehouseService.getGrnRecords();
      const target = records.find((r) => r.id === grnId || r.grnNumber === grnId);
      if (target) {
        const opts = typeof options === 'string' ? { notes: options } : (options || {});
        target.qcStatus = newStatus as any;
        if (target.qcPayload) {
          target.qcPayload.status = newStatus as any;
        }
        const matchingReport = memoryReports.find((r) => r.grnId === target.id || r.grnNumber === target.grnNumber || r.id === target.id);
        if (matchingReport) {
          matchingReport.status = newStatus as QcInspectionStatus;
          target.qcPayload = {
            lotInternalNumber: matchingReport.lotInternalNumber,
            reportNumber: matchingReport.reportNumber,
            status: matchingReport.status,
            parameters: matchingReport.parameters,
            staffDecision: matchingReport.staffDecision,
            staffNotes: matchingReport.staffNotes,
            staffSignature: matchingReport.staffSignature,
            qmDecision: matchingReport.qmDecision,
            qmDeviationNumber: matchingReport.qmDeviationNumber,
            qmNotes: matchingReport.qmNotes,
            qmSignature: matchingReport.qmSignature,
            aiAssessment: matchingReport.aiAssessment,
            actualSampleSize: matchingReport.actualSampleSize,
            actualSampleUnit: matchingReport.actualSampleUnit,
            sampledContainers: matchingReport.sampledContainers,
            sampledBy: matchingReport.sampledBy,
            samplingDateTime: matchingReport.samplingDateTime,
            retestDate: matchingReport.retestDate,
          };
          const { userNotes } = unpackGrnNotes(opts.notes || target.notes);
          target.notes = packGrnNotes(userNotes, matchingReport);
        } else if (opts.notes) {
          target.notes = opts.notes;
        }
        if (opts.revertReason !== undefined) target.revertReason = sanitizeRevertReason(opts.revertReason);
        if (opts.revertedBy !== undefined) target.revertedBy = opts.revertedBy;
        if (opts.revertedAt !== undefined) target.revertedAt = opts.revertedAt;
        if (opts.actualSampleSize !== undefined) target.actualSampleSize = opts.actualSampleSize;
        if (opts.actualSampleUnit !== undefined) target.actualSampleUnit = opts.actualSampleUnit;
        if (opts.sampledContainers !== undefined) target.sampledContainers = opts.sampledContainers;
        if (opts.sampledBy !== undefined) target.sampledBy = opts.sampledBy;
        if (opts.samplingDateTime !== undefined) target.samplingDateTime = opts.samplingDateTime;

        // Preserve historical revert notes on GRN record across subsequent QC/release transitions
        const finalRevertReason = sanitizeRevertReason(opts.revertReason !== undefined ? opts.revertReason : target.revertReason);
        const finalRevertedBy = opts.revertedBy !== undefined ? opts.revertedBy : target.revertedBy;
        const finalRevertedAt = opts.revertedAt !== undefined ? opts.revertedAt : target.revertedAt;

        if (target.qcPayload) {
          target.qcPayload = {
            ...target.qcPayload,
            revertReason: finalRevertReason,
            revertedBy: finalRevertedBy,
            revertedAt: finalRevertedAt,
            qmRevertToLabReason: matchingReport?.qmRevertToLabReason,
            qmRevertToLabBy: matchingReport?.qmRevertToLabBy,
            qmRevertToLabAt: matchingReport?.qmRevertToLabAt,
          };
          const { userNotes } = unpackGrnNotes(opts.notes || target.notes);
          target.notes = packGrnNotes(userNotes, target.qcPayload);
        }

        // Synchronize directly with Supabase & D1 via warehouseService
        await warehouseService.updateGrnRecord(target.id, {
          qcStatus: newStatus as any,
          notes: opts.notes || target.notes,
          qcPayload: target.qcPayload,
          revertReason: finalRevertReason,
          revertedBy: finalRevertedBy,
          revertedAt: finalRevertedAt,
          actualSampleSize: opts.actualSampleSize !== undefined ? opts.actualSampleSize : target.actualSampleSize,
          actualSampleUnit: opts.actualSampleUnit !== undefined ? opts.actualSampleUnit : target.actualSampleUnit,
          sampledContainers: target.sampledContainers,
          sampledBy: target.sampledBy,
          samplingDateTime: target.samplingDateTime,
        });
      }
    } catch (e) {
      console.warn('Failed to sync GRN status:', e);
    }
  },

  /**
   * Notification Center Management
   */
  getNotifications: (): QcNotification[] => {
    return memoryNotifications;
  },

  createNotification: async (notif: Omit<QcNotification, 'id' | 'timestamp' | 'isRead'>) => {
    const existing = qualityService.getNotifications();
    const newNotif: QcNotification = {
      ...notif,
      id: `notif-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      timestamp: new Date().toISOString(),
      isRead: false,
    };
    memoryNotifications = [newNotif, ...existing].slice(0, 50); // Keep latest 50
    return newNotif;
  },

  markNotificationAsRead: (id: string) => {
    const existing = qualityService.getNotifications();
    memoryNotifications = existing.map((n) => (n.id === id ? { ...n, isRead: true } : n));
  },

  markAllNotificationsAsRead: () => {
    const existing = qualityService.getNotifications();
    memoryNotifications = existing.map((n) => ({ ...n, isRead: true }));
  },

  /**
   * Delete QC inspection report when corresponding GRN is deleted in warehouse
   */
  deleteReportByGrnId: async (grnId: string): Promise<void> => {
    memoryReports = memoryReports.filter((r) => r.grnId !== grnId && r.id !== grnId && r.id !== `qc-rep-${grnId}`);
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(QC_REPORTS_STORAGE_KEY, JSON.stringify(memoryReports));
      } catch {}
    }
    try {
      await fetch(`/api/qc?id=${encodeURIComponent(grnId)}`, { method: 'DELETE' }).catch(() => {});
    } catch {}
  },

  /**
   * Manually synchronize quarantine reports with latest Master Data criteria
   */
  syncQuarantineWithMaster: async (reportId?: string): Promise<{ updatedCount: number; message: string }> => {
    const reports = await qualityService.getReports();

    let updatedCount = 0;
    const targetReports = reportId
      ? reports.filter((r) => r.id === reportId || r.grnNumber === reportId)
      : reports.filter((r) => r.status === 'QUARANTINE' || r.status === 'QUALITY_CONTROL_PROCESS');

    const packagingMaterials: any[] = [...packagingService.getLocalPackagingMaterials()];
    const rawMaterials: any[] = [...materialService.getLocalMaterials()];

    const rawCodes: string[] = [];
    const rawNames: string[] = [];
    const packagingCodes: string[] = [];
    const packagingNames: string[] = [];

    for (const rep of targetReports) {
      const isPack = ['packaging', 'pm', 'bahan kemas', 'packaging_material', 'bk'].includes((rep.materialType || '').trim().toLowerCase()) ||
        (rep.materialType || '').toLowerCase().includes('kemas') ||
        (rep.materialType || '').toLowerCase().includes('pack');
      if (isPack) {
        if (rep.materialCode) packagingCodes.push(rep.materialCode);
        if (rep.materialName) packagingNames.push(rep.materialName);
      } else {
        if (rep.materialCode) rawCodes.push(rep.materialCode);
        if (rep.materialName) rawNames.push(rep.materialName);
      }
    }

    if (rawCodes.length || rawNames.length || packagingCodes.length || packagingNames.length) {
      const specRes = await fetch('/api/materials/qc-specs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawCodes, rawNames, packagingCodes, packagingNames }),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (Array.isArray(specRes?.raw)) rawMaterials.push(...specRes.raw);
      if (Array.isArray(specRes?.packaging)) packagingMaterials.push(...specRes.packaging);
    }

    for (const rep of targetReports) {
      let masterParams: Array<{ name: string; spec: string }> = [];
      const isPackagingType = ['packaging', 'pm', 'bahan kemas', 'packaging_material', 'bk'].includes((rep.materialType || '').trim().toLowerCase()) ||
        (rep.materialType || '').toLowerCase().includes('kemas') ||
        (rep.materialType || '').toLowerCase().includes('pack');
      const cleanCode = (rep.materialCode || '').trim().toLowerCase();
      const cleanName = (rep.materialName || '').trim().toLowerCase();

      if (isPackagingType) {
        let matchedPM = (rep as any).materialId ? packagingMaterials.find((p) => p.id === (rep as any).materialId) : undefined;
        if (!matchedPM && cleanCode) {
          matchedPM = packagingMaterials.find((p) => (p.code || '').trim().toLowerCase() === cleanCode);
        }
        if (!matchedPM && cleanName) {
          matchedPM = packagingMaterials.find((p) => (p.name || '').trim().toLowerCase() === cleanName);
        }
        const pm = matchedPM;
        if (pm?.qcParameters && pm.qcParameters.length > 0) {
          masterParams = pm.qcParameters
            .filter((p: any) => (p.name && p.name.trim()) || (p.parameterName && p.parameterName.trim()))
            .map((p: any) => ({
              name: (p.name || p.parameterName || 'Parameter').trim(),
              spec: p.specification || p.acceptanceCondition || 'Sesuai Standar Spesifikasi Mutu'
            }));
        }
      } else {
        let matchedRM = (rep as any).materialId ? rawMaterials.find((r) => r.id === (rep as any).materialId) : undefined;
        if (!matchedRM && cleanCode) {
          matchedRM = rawMaterials.find((r) => (r.code || '').trim().toLowerCase() === cleanCode);
        }
        if (!matchedRM && cleanName) {
          matchedRM = rawMaterials.find((r) => (r.name || '').trim().toLowerCase() === cleanName);
        }
        const rm = matchedRM;
        if (rm?.qcParameters && rm.qcParameters.length > 0) {
          masterParams = rm.qcParameters
            .filter((p: any) => (p.name && p.name.trim()) || (p.parameterName && p.parameterName.trim()))
            .map((p: any) => ({
              name: (p.name || p.parameterName || 'Parameter').trim(),
              spec: p.specification || p.acceptanceCondition || 'Sesuai Standar Spesifikasi Mutu'
            }));
        }
      }

      if (masterParams.length > 0) {
        rep.parameters = masterParams.map((item, idx) => ({
          id: `param-${Date.now()}-${idx}`,
          parameterName: item.name,
          specification: item.spec,
          resultValue: rep.parameters.find((p) => p.parameterName === item.name)?.resultValue || '',
          isCompliant: rep.parameters.find((p) => p.parameterName === item.name)?.isCompliant ?? true,
        }));
        updatedCount++;
        await syncQcReportToSupabase(rep);
      }
    }

    return {
      updatedCount,
      message: `Berhasil menyinkronkan ${updatedCount} catatan inspeksi QC dengan kriteria Master Data terbaru.`,
    };
  },
};
