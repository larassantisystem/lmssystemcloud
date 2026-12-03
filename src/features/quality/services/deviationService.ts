import { supabase, isSupabaseConfigured } from '../../../core/auth/supabaseClient';
import { DeviationReport } from '../types/deviationTypes';

// In-memory runtime cache untuk efisiensi EGRESS (BUKAN local storage)
let inMemoryDeviations: DeviationReport[] = [];
let lastDeviationFetchTime = 0;
const DEVIATION_CACHE_TTL_MS = 60 * 1000; // 60 detik cache di RAM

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

function mapDbRowToDeviation(d: any): DeviationReport {
  const parsedImpacts = safeParseJson<any[]>(d.impacts, []);
  const parsedCapa = safeParseJson<any[]>(d.capa_actions, []);
  const parsedTargets = safeParseJson<string[]>(d.target_departments, ['production', 'quality']);
  const parsedRootCause = safeParseJson<any>(d.root_cause, null);

  return {
    id: d.id,
    deviationNumber: d.deviation_number,
    title: d.title,
    category: d.category || 'PRODUCTION',
    severity: d.severity || 'MINOR',
    department: d.department || 'production',
    targetDepartments: Array.isArray(parsedTargets) && parsedTargets.length > 0 ? parsedTargets : ['production', 'quality'],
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
    createdAt: d.created_at,
    updatedAt: d.updated_at,
    closedAt: d.closed_at || undefined,
    closedBy: d.closed_by || undefined,
  };
}

function emitDeviationsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('deviations_updated'));
  }
}

export const deviationService = {
  invalidateCache: () => {
    lastDeviationFetchTime = 0;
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
      const { data, error } = await supabase
        .from('deviations')
        .select(
          'id, deviation_number, title, category, severity, department, target_departments, batch_number, material_code, material_name, description, initiator_name, initiator_nik, status, impacts, root_cause, capa_actions, created_at, updated_at, closed_at, closed_by'
        )
        .order('created_at', { ascending: false })
        .limit(200);

      if (error) {
        console.error('[deviationService] Error fetching deviations:', error.message);
        return [];
      }

      if (!data) return [];

      const mapped = data.map(mapDbRowToDeviation);
      inMemoryDeviations = mapped;
      lastDeviationFetchTime = Date.now();
      return mapped;
    } catch (e) {
      console.error('[deviationService] Exception fetching deviations:', e);
      return [];
    }
  },

  saveDeviation: async (
    record: Omit<DeviationReport, 'id' | 'createdAt' | 'updatedAt' | 'deviationNumber'>
  ): Promise<DeviationReport> => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Database belum dikonfigurasi untuk menyimpan deviasi secara permanen.');
    }

    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '').slice(2);
    let count = 1;
    try {
      const { data: latestDev } = await supabase
        .from('deviations')
        .select('deviation_number')
        .order('created_at', { ascending: false })
        .limit(1);

      if (latestDev && latestDev.length > 0 && latestDev[0].deviation_number) {
        const match = latestDev[0].deviation_number.match(/-(\d+)$/);
        if (match) {
          count = parseInt(match[1], 10) + 1;
        }
      }
    } catch {
      count = Math.floor(Math.random() * 900) + 100;
    }
    const deviationNumber = `DEV-${dateStr}-${String(count).padStart(3, '0')}`;

    const newReport: DeviationReport = {
      ...record,
      id: `dev-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      deviationNumber,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      capaActions: record.capaActions || [],
      impacts: record.impacts || [],
    };

    const payload = {
      id: newReport.id,
      deviation_number: newReport.deviationNumber,
      title: newReport.title,
      category: newReport.category,
      severity: newReport.severity,
      department: newReport.department,
      target_departments: newReport.targetDepartments,
      batch_number: newReport.batchNumber || null,
      material_code: newReport.materialCode || null,
      material_name: newReport.materialName || null,
      description: newReport.description,
      initiator_name: newReport.initiatorName,
      initiator_nik: newReport.initiatorNik,
      status: newReport.status,
      impacts: newReport.impacts,
      root_cause: newReport.rootCause || null,
      capa_actions: newReport.capaActions,
      created_at: newReport.createdAt,
      updated_at: newReport.updatedAt,
      date: newReport.createdAt.slice(0, 10),
    };

    const { error } = await supabase.from('deviations').insert([payload]);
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

    const { data: currentList, error: fetchErr } = await supabase
      .from('deviations')
      .select(
        'id, deviation_number, title, category, severity, department, target_departments, batch_number, material_code, material_name, description, initiator_name, initiator_nik, status, impacts, root_cause, capa_actions, created_at, updated_at, closed_at, closed_by'
      )
      .eq('id', id)
      .single();
    if (fetchErr || !currentList) {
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
    if (updatedData.targetDepartments !== undefined) payload.target_departments = updatedData.targetDepartments;
    if (updatedData.batchNumber !== undefined) payload.batch_number = updatedData.batchNumber || null;
    if (updatedData.materialCode !== undefined) payload.material_code = updatedData.materialCode || null;
    if (updatedData.materialName !== undefined) payload.material_name = updatedData.materialName || null;
    if (updatedData.description !== undefined) payload.description = updatedData.description;
    if (updatedData.impacts !== undefined) payload.impacts = updatedData.impacts;
    if (updatedData.rootCause !== undefined) payload.root_cause = updatedData.rootCause;
    if (updatedData.capaActions !== undefined) payload.capa_actions = updatedData.capaActions;
    if (updatedData.closedAt !== undefined) payload.closed_at = updatedData.closedAt;
    if (updatedData.closedBy !== undefined) payload.closed_by = updatedData.closedBy;

    const { error } = await supabase.from('deviations').update(payload).eq('id', id);
    if (error) {
      console.error('[deviationService] Update deviation error:', error.message);
      throw new Error(`Gagal memperbarui data di database: ${error.message}`);
    }

    const baseMapped = mapDbRowToDeviation(currentList);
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

  deleteDeviation: async (id: string): Promise<boolean> => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Database belum dikonfigurasi.');
    }

    const { error } = await supabase.from('deviations').delete().eq('id', id);
    if (error) {
      console.error('[deviationService] Delete error:', error.message);
      throw new Error(`Gagal menghapus data dari database: ${error.message}`);
    }
    inMemoryDeviations = inMemoryDeviations.filter((d) => d.id !== id);
    lastDeviationFetchTime = 0;
    emitDeviationsUpdated();
    return true;
  },
};
