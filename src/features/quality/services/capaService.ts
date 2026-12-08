import { supabase, isSupabaseConfigured } from '../../../core/auth/supabaseClient';
import { departmentNotificationService } from '../../../core/notifications/departmentNotificationService';
import {
  CapaActionRecord,
  CapaActionStatus,
  CapaActionType,
  CapaClosureEligibility,
  CapaEvidenceFile,
  CapaSeverity,
  CapaSourceType,
  canUserVerifyCapa,
  canUserWorkOnCapa,
} from '../types/capaTypes';

let inMemoryCapas: CapaActionRecord[] = [];
let lastCapaFetchTime = 0;
let legacySyncAttempted = false;
const CAPA_CACHE_TTL_MS = 30 * 1000;

export interface CreateCapaInput {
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
  dueDate: string;
}

export interface CapaActor {
  nik: string;
  name: string;
  role: string;
  department?: string;
  position?: string;
  jobTitle?: string;
  job_title?: string;
  jabatan?: string;
}

function parseJsonArray<T>(raw: any): T[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeStatus(rawStatus: any): CapaActionStatus {
  const s = String(rawStatus || 'OPEN').toUpperCase();
  if (s === 'PENDING') return 'OPEN';
  if (s === 'OPEN' || s === 'IN_PROGRESS' || s === 'COMPLETED' || s === 'VERIFIED') {
    return s;
  }
  return 'OPEN';
}

function mapDbRowToCapa(row: any): CapaActionRecord {
  return {
    id: String(row.id),
    capaNumber: String(row.capa_number || ''),
    sourceType: (row.source_type || 'DIRECT') as CapaSourceType,
    sourceId: row.source_id || undefined,
    sourceNumber: row.source_number || undefined,
    sourceTitle: row.source_title || undefined,
    actionType: (row.action_type === 'PREVENTIVE' ? 'PREVENTIVE' : 'CORRECTIVE') as CapaActionType,
    severity: (['MINOR', 'MAJOR', 'CRITICAL'].includes(String(row.severity || '').toUpperCase())
      ? String(row.severity).toUpperCase()
      : 'MAJOR') as CapaSeverity,
    title: String(row.title || row.description || 'Tindakan CAPA'),
    description: String(row.description || ''),
    rootCauseSummary: row.root_cause_summary || undefined,
    department: String(row.department || 'production'),
    assigneeNik: String(row.assignee_nik || ''),
    assigneeName: String(row.assignee_name || 'PIC Departemen'),
    dueDate: String(row.due_date || new Date().toISOString().slice(0, 10)),
    status: normalizeStatus(row.status),
    progressNotes: row.progress_notes || undefined,
    completionNotes: row.completion_notes || undefined,
    evidenceFiles: parseJsonArray<CapaEvidenceFile>(row.evidence_files_json),
    rejectionReason: row.rejection_reason || undefined,
    revisionCount: Number(row.revision_count) || 0,
    effectivenessNotes: row.effectiveness_notes || undefined,
    verifiedByNik: row.verified_by_nik || undefined,
    verifiedByName: row.verified_by_name || undefined,
    verifiedAt: row.verified_at || undefined,
    completedAt: row.completed_at || undefined,
    createdByNik: String(row.created_by_nik || 'SYSTEM'),
    createdByName: String(row.created_by_name || 'Sistem CPKB'),
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function emitCapaUpdated() {
  capaService.invalidateCache();
  departmentNotificationService.invalidateCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('capa_actions_updated'));
  }
}

async function ensureCapaTableOnRemoteIfNeeded(): Promise<void> {
  try {
    await fetch('/api/d1/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sql: `CREATE TABLE IF NOT EXISTS capa_actions (
          id TEXT PRIMARY KEY,
          capa_number TEXT UNIQUE NOT NULL,
          source_type TEXT NOT NULL DEFAULT 'DIRECT',
          source_id TEXT,
          source_number TEXT,
          source_title TEXT,
          action_type TEXT NOT NULL DEFAULT 'CORRECTIVE',
          severity TEXT NOT NULL DEFAULT 'MAJOR',
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          root_cause_summary TEXT,
          department TEXT NOT NULL DEFAULT 'production',
          assignee_nik TEXT NOT NULL,
          assignee_name TEXT NOT NULL,
          due_date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'OPEN',
          progress_notes TEXT,
          completion_notes TEXT,
          evidence_files_json TEXT DEFAULT '[]',
          rejection_reason TEXT,
          revision_count INTEGER DEFAULT 0,
          effectiveness_notes TEXT,
          verified_by_nik TEXT,
          verified_by_name TEXT,
          verified_at TEXT,
          completed_at TEXT,
          created_by_nik TEXT,
          created_by_name TEXT,
          created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );`,
        params: [],
        bypassCache: true,
      }),
    });
  } catch {
    // Non-blocking fallback
  }
}

function getCapaNumberPrefix(actionType: CapaActionType, yymm: string): string {
  return actionType === 'PREVENTIVE' ? `PA-${yymm}-` : `CA-${yymm}-`;
}

async function generateNextCapaNumber(actionType: CapaActionType): Promise<string> {
  const yymm = new Date().toISOString().slice(2, 7).replace('-', '');
  const prefix = getCapaNumberPrefix(actionType, yymm);
  let seq = 1;
  try {
    const { data } = await supabase!
      .from('capa_actions')
      .select('capa_number')
      .like('capa_number', `${prefix}%`)
      .order('created_at', { ascending: false })
      .limit(500);

    if (Array.isArray(data)) {
      data.forEach((r: any) => {
        const num = String(r.capa_number || '');
        if (num.startsWith(prefix)) {
          const tail = parseInt(num.slice(prefix.length), 10);
          if (!Number.isNaN(tail) && tail >= seq) {
            seq = tail + 1;
          }
        }
      });
    }
  } catch {
    seq = Math.floor(Math.random() * 900) + 100;
  }
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

export const capaService = {
  invalidateCache: () => {
    lastCapaFetchTime = 0;
  },

  getLocalCapas: (): CapaActionRecord[] => inMemoryCapas,

  syncLegacyDeviationCapas: async (): Promise<void> => {
    if (!isSupabaseConfigured || !supabase) return;
    try {
      const [{ data: devRows }, { data: existingCapas }] = await Promise.all([
        supabase
          .from('deviations')
          .select('id, deviation_number, title, severity, department, root_cause, capa_actions, initiator_nik, initiator_name, created_at')
          .limit(100),
        supabase
          .from('capa_actions')
          .select('id, source_id, description')
          .limit(500),
      ]);

      if (!Array.isArray(devRows) || devRows.length === 0) return;

      const existingIds = new Set((existingCapas || []).map((c: any) => String(c.id)));
      const existingKeys = new Set(
        (existingCapas || []).map(
          (c: any) => `${String(c.source_id || '')}::${String(c.description || '').trim().toLowerCase()}`
        )
      );

      const yymm = new Date().toISOString().slice(2, 7).replace('-', '');
      let nextCorrectiveSeq = 1;
      let nextPreventiveSeq = 1;
      for (const dev of devRows) {
        const legacyItems = parseJsonArray<any>(dev.capa_actions);
        if (legacyItems.length === 0) continue;

        let rootSummary = '';
        try {
          const parsedRc = typeof dev.root_cause === 'string' ? JSON.parse(dev.root_cause) : dev.root_cause;
          rootSummary = parsedRc?.summary || '';
        } catch {
          rootSummary = '';
        }

        for (const item of legacyItems) {
          const desc = String(item?.description || '').trim();
          if (!desc) continue;

          const itemActionType: CapaActionType =
            item?.actionType === 'PREVENTIVE' ? 'PREVENTIVE' : 'CORRECTIVE';
          const legacyId = String(item?.id || `capa-leg-${dev.id}-${nextCorrectiveSeq + nextPreventiveSeq}`);
          const dedupKey = `${String(dev.id)}::${desc.toLowerCase()}`;
          if (existingIds.has(legacyId) || existingKeys.has(dedupKey)) {
            continue;
          }

          const now = new Date().toISOString();
          const capaNumber =
            itemActionType === 'PREVENTIVE'
              ? `PA-${yymm}-${String(nextPreventiveSeq++).padStart(3, '0')}`
              : `CA-${yymm}-${String(nextCorrectiveSeq++).padStart(3, '0')}`;
          const mappedStatus = normalizeStatus(item?.status);

          await supabase.from('capa_actions').insert([
            {
              id: legacyId,
              capa_number: capaNumber,
              source_type: 'DEVIATION',
              source_id: dev.id,
              source_number: dev.deviation_number,
              source_title: dev.title,
              action_type: itemActionType,
              severity: dev.severity || 'MAJOR',
              title: desc.length > 80 ? `${desc.slice(0, 77)}...` : desc,
              description: desc,
              root_cause_summary: rootSummary || null,
              department: dev.department || 'production',
              assignee_nik: item?.assigneeNik || dev.initiator_nik || 'USER',
              assignee_name: item?.assigneeName || dev.initiator_name || 'PIC Departemen',
              due_date: item?.dueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
              status: mappedStatus,
              evidence_files_json: '[]',
              revision_count: 0,
              completed_at: mappedStatus === 'COMPLETED' || mappedStatus === 'VERIFIED' ? item?.completedAt || now : null,
              verified_at: mappedStatus === 'VERIFIED' ? now : null,
              verified_by_name: mappedStatus === 'VERIFIED' ? 'Quality Assurance' : null,
              created_by_nik: dev.initiator_nik || 'SYSTEM',
              created_by_name: dev.initiator_name || 'Sistem CPKB',
              created_at: dev.created_at || now,
              updated_at: now,
            },
          ]);

          existingIds.add(legacyId);
          existingKeys.add(dedupKey);
        }
      }
    } catch {
      // Non-fatal legacy sync
    }
  },

  getCapas: async (forceRefresh = false): Promise<CapaActionRecord[]> => {
    if (!isSupabaseConfigured || !supabase) return [];

    if (!forceRefresh && inMemoryCapas.length > 0 && Date.now() - lastCapaFetchTime < CAPA_CACHE_TTL_MS) {
      return inMemoryCapas;
    }

    try {
      let { data, error } = await supabase
        .from('capa_actions')
        .select('*')
        .order('due_date', { ascending: true })
        .limit(300);

      if (error && String(error.message || '').toLowerCase().includes('no such table')) {
        await ensureCapaTableOnRemoteIfNeeded();
        const retry = await supabase
          .from('capa_actions')
          .select('*')
          .order('due_date', { ascending: true })
          .limit(300);
        data = retry.data;
        error = retry.error;
      }

      if (error) {
        console.error('[capaService] Error fetching CAPA actions:', error.message);
        return inMemoryCapas;
      }

      if (!legacySyncAttempted) {
        legacySyncAttempted = true;
        await capaService.syncLegacyDeviationCapas();
        const refreshed = await supabase
          .from('capa_actions')
          .select('*')
          .order('due_date', { ascending: true })
          .limit(300);
        if (!refreshed.error && refreshed.data) {
          data = refreshed.data;
        }
      }

      const mapped = (data || []).map(mapDbRowToCapa);
      inMemoryCapas = mapped;
      lastCapaFetchTime = Date.now();
      return mapped;
    } catch (err) {
      console.error('[capaService] Exception fetching CAPA actions:', err);
      return inMemoryCapas;
    }
  },

  getCapasBySource: async (
    sourceType: CapaSourceType,
    sourceId: string,
    sourceNumber?: string,
    forceRefresh = false
  ): Promise<CapaActionRecord[]> => {
    const all = await capaService.getCapas(forceRefresh);
    return all.filter(
      (c) =>
        c.sourceType === sourceType &&
        (c.sourceId === sourceId || (sourceNumber && c.sourceNumber === sourceNumber))
    );
  },

  getCapasForComplaint: async (
    complaintId: string,
    linkedDeviationId?: string,
    forceRefresh = false
  ): Promise<CapaActionRecord[]> => {
    const all = await capaService.getCapas(forceRefresh);
    return all.filter(
      (c) =>
        (c.sourceType === 'COMPLAINT' && c.sourceId === complaintId) ||
        (Boolean(linkedDeviationId) && c.sourceType === 'DEVIATION' && c.sourceId === linkedDeviationId)
    );
  },

  createCapa: async (input: CreateCapaInput, actor: CapaActor): Promise<CapaActionRecord> => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Koneksi database belum aktif.');
    }
    if (!input.title.trim() || !input.description.trim()) {
      throw new Error('Judul dan deskripsi tindakan CAPA wajib diisi.');
    }
    if (!input.assigneeNik.trim() || !input.assigneeName.trim()) {
      throw new Error('Penanggung jawab (PIC) CAPA wajib dipilih.');
    }
    if (!input.dueDate) {
      throw new Error('Target tanggal selesai (Due Date) wajib diisi.');
    }

    const now = new Date().toISOString();
    const id = `capa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const normalizedActionType: CapaActionType =
      input.actionType === 'PREVENTIVE' ? 'PREVENTIVE' : 'CORRECTIVE';
    let capaNumber = await generateNextCapaNumber(normalizedActionType);

    const buildDbPayload = (num: string) => ({
      id,
      capa_number: num,
      source_type: input.sourceType,
      source_id: input.sourceId || null,
      source_number: input.sourceNumber || null,
      source_title: input.sourceTitle || null,
      action_type: normalizedActionType,
      severity: input.severity || 'MAJOR',
      title: input.title.trim(),
      description: input.description.trim(),
      root_cause_summary: input.rootCauseSummary?.trim() || null,
      department: input.department || 'production',
      assignee_nik: input.assigneeNik.trim(),
      assignee_name: input.assigneeName.trim(),
      due_date: input.dueDate.slice(0, 10),
      status: 'OPEN',
      progress_notes: null,
      completion_notes: null,
      evidence_files_json: '[]',
      rejection_reason: null,
      revision_count: 0,
      effectiveness_notes: null,
      verified_by_nik: null,
      verified_by_name: null,
      verified_at: null,
      completed_at: null,
      created_by_nik: actor.nik,
      created_by_name: actor.name,
      created_at: now,
      updated_at: now,
    });

    let dbPayload = buildDbPayload(capaNumber);
    let { error } = await supabase.from('capa_actions').insert([dbPayload]);
    if (error && String(error.message || '').toLowerCase().includes('no such table')) {
      await ensureCapaTableOnRemoteIfNeeded();
      const retry = await supabase.from('capa_actions').insert([dbPayload]);
      error = retry.error;
    } else if (error && String(error.message || '').toLowerCase().includes('unique')) {
      const yymm = new Date().toISOString().slice(2, 7).replace('-', '');
      const prefix = getCapaNumberPrefix(normalizedActionType, yymm);
      const fallbackTail = String((parseInt(capaNumber.slice(prefix.length), 10) || 1) + 1).padStart(3, '0');
      capaNumber = `${prefix}${fallbackTail}`;
      dbPayload = buildDbPayload(capaNumber);
      const retryUnique = await supabase.from('capa_actions').insert([dbPayload]);
      error = retryUnique.error;
    }
    if (error) {
      throw new Error(`Gagal membuat tindakan CAPA: ${error.message}`);
    }

    emitCapaUpdated();
    return mapDbRowToCapa(dbPayload);
  },

  startCapaWork: async (
    capa: CapaActionRecord,
    actor: CapaActor,
    progressNotes?: string
  ): Promise<CapaActionRecord> => {
    if (!canUserWorkOnCapa(actor, capa)) {
      throw new Error('Hanya PIC yang ditugaskan, departemen terkait, QA, atau Admin yang dapat memperbarui progres CAPA ini.');
    }
    const now = new Date().toISOString();
    const patch = {
      status: 'IN_PROGRESS' as CapaActionStatus,
      progress_notes: progressNotes?.trim() || capa.progressNotes || 'Eksekusi tindakan CAPA sedang dikerjakan PIC.',
      updated_at: now,
    };

    const { error } = await supabase!.from('capa_actions').update(patch).eq('id', capa.id);
    if (error) {
      throw new Error(`Gagal memperbarui status CAPA: ${error.message}`);
    }

    emitCapaUpdated();
    return {
      ...capa,
      status: 'IN_PROGRESS',
      progressNotes: patch.progress_notes,
      updatedAt: now,
    };
  },

  updateCapaProgress: async (
    capa: CapaActionRecord,
    actor: CapaActor,
    progressNotes: string,
    evidenceFiles?: CapaEvidenceFile[]
  ): Promise<CapaActionRecord> => {
    if (!canUserWorkOnCapa(actor, capa)) {
      throw new Error('Hanya PIC terkait, QA, atau Admin yang dapat memperbarui progres CAPA.');
    }
    if (capa.status === 'VERIFIED') {
      throw new Error('CAPA yang sudah diverifikasi dan ditutup tidak dapat diubah lagi.');
    }
    const now = new Date().toISOString();
    const nextStatus: CapaActionStatus = capa.status === 'OPEN' ? 'IN_PROGRESS' : capa.status;
    const nextFiles = evidenceFiles || capa.evidenceFiles;
    const patch = {
      status: nextStatus,
      progress_notes: progressNotes.trim(),
      evidence_files_json: JSON.stringify(nextFiles),
      updated_at: now,
    };

    const { error } = await supabase!.from('capa_actions').update(patch).eq('id', capa.id);
    if (error) {
      throw new Error(`Gagal menyimpan progres CAPA: ${error.message}`);
    }

    emitCapaUpdated();
    return {
      ...capa,
      status: nextStatus,
      progressNotes: patch.progress_notes,
      evidenceFiles: nextFiles,
      updatedAt: now,
    };
  },

  submitCapaCompletion: async (
    capa: CapaActionRecord,
    actor: CapaActor,
    completionNotes: string,
    evidenceFiles?: CapaEvidenceFile[]
  ): Promise<CapaActionRecord> => {
    if (!canUserWorkOnCapa(actor, capa)) {
      throw new Error('Hanya PIC yang ditugaskan, departemen terkait, QA, atau Admin yang dapat menyelesaikan item CAPA ini.');
    }
    if (!completionNotes.trim()) {
      throw new Error('Catatan hasil pelaksanaan wajib diisi sebelum mengajukan verifikasi QA.');
    }
    const nextFiles = evidenceFiles || capa.evidenceFiles;
    const now = new Date().toISOString();

    const patch = {
      status: 'COMPLETED',
      completion_notes: completionNotes.trim(),
      progress_notes: capa.progressNotes || completionNotes.trim(),
      evidence_files_json: JSON.stringify(nextFiles),
      rejection_reason: null,
      completed_at: now,
      updated_at: now,
    };

    const { error } = await supabase!.from('capa_actions').update(patch).eq('id', capa.id);
    if (error) {
      throw new Error(`Gagal mengajukan verifikasi QA: ${error.message}`);
    }

    emitCapaUpdated();
    return {
      ...capa,
      status: 'COMPLETED',
      completionNotes: patch.completion_notes,
      progressNotes: patch.progress_notes,
      evidenceFiles: nextFiles,
      rejectionReason: undefined,
      completedAt: now,
      updatedAt: now,
    };
  },

  verifyCapaAndClose: async (
    capa: CapaActionRecord,
    actor: CapaActor,
    effectivenessNotes: string
  ): Promise<CapaActionRecord> => {
    if (!canUserVerifyCapa(actor)) {
      throw new Error('Hanya tim QA, Quality Manager, atau Administrator yang berwenang memverifikasi & menutup CAPA.');
    }
    if (capa.status !== 'COMPLETED') {
      throw new Error('CAPA hanya dapat diverifikasi setelah PIC menandai status Selesai Dikerjakan (Menunggu Verifikasi QA).');
    }
    if (!effectivenessNotes.trim()) {
      throw new Error('Catatan hasil verifikasi efektivitas CAPA wajib diisi oleh QA/QM.');
    }

    const now = new Date().toISOString();
    const patch = {
      status: 'VERIFIED',
      effectiveness_notes: effectivenessNotes.trim(),
      rejection_reason: null,
      verified_by_nik: actor.nik,
      verified_by_name: actor.name,
      verified_at: now,
      updated_at: now,
    };

    const { error } = await supabase!.from('capa_actions').update(patch).eq('id', capa.id);
    if (error) {
      throw new Error(`Gagal memverifikasi CAPA: ${error.message}`);
    }

    emitCapaUpdated();
    return {
      ...capa,
      status: 'VERIFIED',
      effectivenessNotes: patch.effectiveness_notes,
      rejectionReason: undefined,
      verifiedByNik: actor.nik,
      verifiedByName: actor.name,
      verifiedAt: now,
      updatedAt: now,
    };
  },

  returnCapaForRevision: async (
    capa: CapaActionRecord,
    actor: CapaActor,
    reason: string
  ): Promise<CapaActionRecord> => {
    if (!canUserVerifyCapa(actor)) {
      throw new Error('Hanya tim QA, Quality Manager, atau Administrator yang berwenang mengembalikan CAPA untuk revisi.');
    }
    if (!reason.trim()) {
      throw new Error('Alasan pengembalian / revisi ke PIC wajib diisi.');
    }

    const now = new Date().toISOString();
    const nextRevision = (capa.revisionCount || 0) + 1;
    const patch = {
      status: 'IN_PROGRESS',
      rejection_reason: reason.trim(),
      revision_count: nextRevision,
      verified_by_nik: null,
      verified_by_name: null,
      verified_at: null,
      updated_at: now,
    };

    const { error } = await supabase!.from('capa_actions').update(patch).eq('id', capa.id);
    if (error) {
      throw new Error(`Gagal mengembalikan CAPA ke PIC: ${error.message}`);
    }

    emitCapaUpdated();
    return {
      ...capa,
      status: 'IN_PROGRESS',
      rejectionReason: patch.rejection_reason,
      revisionCount: nextRevision,
      verifiedByNik: undefined,
      verifiedByName: undefined,
      verifiedAt: undefined,
      updatedAt: now,
    };
  },

  attachEvidenceFiles: async (
    capa: CapaActionRecord,
    files: CapaEvidenceFile[]
  ): Promise<CapaActionRecord> => {
    const now = new Date().toISOString();
    const patch = {
      evidence_files_json: JSON.stringify(files),
      updated_at: now,
    };
    const { error } = await supabase!.from('capa_actions').update(patch).eq('id', capa.id);
    if (error) {
      throw new Error(`Gagal menyimpan lampiran bukti CAPA: ${error.message}`);
    }
    emitCapaUpdated();
    return {
      ...capa,
      evidenceFiles: files,
      updatedAt: now,
    };
  },

  deleteCapa: async (id: string): Promise<void> => {
    const { error } = await supabase!.from('capa_actions').delete().eq('id', id);
    if (error) {
      throw new Error(`Gagal menghapus item CAPA: ${error.message}`);
    }
    emitCapaUpdated();
  },

  checkSourceClosureEligibility: async (
    sourceType: 'DEVIATION' | 'COMPLAINT',
    sourceId: string,
    linkedDeviationId?: string
  ): Promise<CapaClosureEligibility> => {
    const items =
      sourceType === 'COMPLAINT'
        ? await capaService.getCapasForComplaint(sourceId, linkedDeviationId, true)
        : await capaService.getCapasBySource('DEVIATION', sourceId, undefined, true);

    const verifiedCount = items.filter((c) => c.status === 'VERIFIED').length;
    const pendingCapas = items.filter((c) => c.status !== 'VERIFIED');

    if (pendingCapas.length > 0) {
      return {
        canClose: false,
        totalCount: items.length,
        verifiedCount,
        pendingCount: pendingCapas.length,
        pendingCapas,
        reason: `Masih terdapat ${pendingCapas.length} dari ${items.length} item CAPA yang belum berstatus TERVERIFIKASI & TUTUP oleh QA/QM (${pendingCapas
          .map((p) => p.capaNumber)
          .join(', ')}).`,
      };
    }

    return {
      canClose: true,
      totalCount: items.length,
      verifiedCount,
      pendingCount: 0,
      pendingCapas: [],
    };
  },
};
