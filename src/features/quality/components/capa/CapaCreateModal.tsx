import React, { useEffect, useState } from 'react';
import { X, Plus, Loader2, AlertTriangle } from 'lucide-react';
import { supabase, isSupabaseConfigured } from '../../../../core/auth/supabaseClient';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';
import { capaService, CapaActor } from '../../services/capaService';
import {
  CAPA_DEPARTMENT_LABELS,
  CapaActionRecord,
  CapaActionType,
  CapaSeverity,
  CapaSourceType,
} from '../../types/capaTypes';

interface EmployeeOption {
  id: string;
  nik: string;
  name: string;
  department: string;
  role: string;
}

interface OriginTicketOption {
  id: string;
  number: string;
  title: string;
  severity: CapaSeverity;
  rootCauseSummary?: string;
}

interface CapaCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (created: CapaActionRecord) => void;
  currentUser: CapaActor;
  defaultSourceType?: CapaSourceType;
  defaultSourceId?: string;
  defaultSourceNumber?: string;
  defaultSourceTitle?: string;
  defaultRootCauseSummary?: string;
  defaultSeverity?: CapaSeverity;
  defaultActionType?: CapaActionType;
  defaultTitle?: string;
  defaultDescription?: string;
  defaultDepartment?: string;
  defaultDueDate?: string;
  lockSource?: boolean;
}

export const CapaCreateModal: React.FC<CapaCreateModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  currentUser,
  defaultSourceType = 'DIRECT',
  defaultSourceId,
  defaultSourceNumber,
  defaultSourceTitle,
  defaultRootCauseSummary = '',
  defaultSeverity = 'MAJOR',
  defaultActionType = 'CORRECTIVE',
  defaultTitle = '',
  defaultDescription = '',
  defaultDepartment,
  defaultDueDate,
  lockSource = false,
}) => {
  useEscapeKey(onClose, isOpen);

  const [sourceType, setSourceType] = useState<CapaSourceType>(defaultSourceType);
  const [sourceId, setSourceId] = useState<string>(defaultSourceId || '');
  const [sourceNumber, setSourceNumber] = useState<string>(defaultSourceNumber || '');
  const [sourceTitle, setSourceTitle] = useState<string>(defaultSourceTitle || '');
  const [actionType, setActionType] = useState<CapaActionType>(defaultActionType);
  const [severity, setSeverity] = useState<CapaSeverity>(defaultSeverity);
  const [title, setTitle] = useState(defaultTitle);
  const [description, setDescription] = useState(defaultDescription);
  const [rootCauseSummary, setRootCauseSummary] = useState(defaultRootCauseSummary);
  const [department, setDepartment] = useState<string>(
    defaultDepartment || currentUser.department || 'production'
  );
  const [assigneeNik, setAssigneeNik] = useState<string>('');
  const [assigneeName, setAssigneeName] = useState<string>('');
  const [dueDate, setDueDate] = useState<string>(() => {
    if (defaultDueDate) return defaultDueDate;
    const d = new Date(Date.now() + 7 * 86400000);
    return d.toISOString().slice(0, 10);
  });

  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [deviationOptions, setDeviationOptions] = useState<OriginTicketOption[]>([]);
  const [complaintOptions, setComplaintOptions] = useState<OriginTicketOption[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const targetDept = defaultDepartment || currentUser.department || 'production';
    setSourceType(defaultSourceType);
    setSourceId(defaultSourceId || '');
    setSourceNumber(defaultSourceNumber || '');
    setSourceTitle(defaultSourceTitle || '');
    setRootCauseSummary(defaultRootCauseSummary || '');
    setSeverity(defaultSeverity);
    setActionType(defaultActionType || 'CORRECTIVE');
    setTitle(defaultTitle || '');
    setDescription(defaultDescription || '');
    setDepartment(targetDept);
    setDueDate(
      defaultDueDate || new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
    );
    setErrorMsg(null);

    const loadReferenceOptions = async () => {
      if (!isSupabaseConfigured || !supabase) return;
      setLoadingRefs(true);
      try {
        const [{ data: empRows }, { data: devRows }, { data: cmpRows }] = await Promise.all([
          supabase.from('profiles').select('id, nik, name, department, role').order('name', { ascending: true }),
          lockSource
            ? Promise.resolve({ data: [] as any[] })
            : supabase
                .from('deviations')
                .select('id, deviation_number, title, severity, status')
                .order('created_at', { ascending: false })
                .limit(50),
          lockSource
            ? Promise.resolve({ data: [] as any[] })
            : supabase
                .from('quality_complaints')
                .select('id, complaint_number, product_name, batch_number, severity, status')
                .order('created_at', { ascending: false })
                .limit(50),
        ]);

        if (Array.isArray(empRows)) {
          const mappedEmps = empRows.map((e: any) => ({
            id: String(e.id),
            nik: String(e.nik || ''),
            name: String(e.name || ''),
            department: String(e.department || 'production'),
            role: String(e.role || 'staff'),
          }));
          setEmployees(mappedEmps);
          if (mappedEmps.length > 0) {
            const firstMatch =
              mappedEmps.find((m) => m.department === targetDept) ||
              mappedEmps.find((m) => m.department === (currentUser.department || 'production')) ||
              mappedEmps[0];
            if (firstMatch) {
              setAssigneeNik(firstMatch.nik);
              setAssigneeName(firstMatch.name);
              if (!defaultDepartment) {
                setDepartment(firstMatch.department);
              }
            }
          }
        }

        if (Array.isArray(devRows)) {
          setDeviationOptions(
            devRows
              .filter((d: any) => d.status !== 'CLOSED')
              .map((d: any) => ({
                id: String(d.id),
                number: String(d.deviation_number || d.id),
                title: String(d.title || '-'),
                severity: (['MINOR', 'MAJOR', 'CRITICAL'].includes(d.severity) ? d.severity : 'MAJOR') as CapaSeverity,
              }))
          );
        }

        if (Array.isArray(cmpRows)) {
          setComplaintOptions(
            cmpRows
              .filter((c: any) => c.status !== 'CLOSED' && c.status !== 'REJECTED')
              .map((c: any) => ({
                id: String(c.id),
                number: String(c.complaint_number || c.id),
                title: `${c.product_name || 'Produk'} (Batch ${c.batch_number || '-'})`,
                severity: (['MINOR', 'MAJOR', 'CRITICAL'].includes(c.severity) ? c.severity : 'MAJOR') as CapaSeverity,
              }))
          );
        }
      } catch {
        // Silent fallback
      } finally {
        setLoadingRefs(false);
      }
    };

    loadReferenceOptions();
  }, [
    isOpen,
    defaultSourceType,
    defaultSourceId,
    defaultSourceNumber,
    defaultSourceTitle,
    defaultRootCauseSummary,
    defaultSeverity,
    defaultActionType,
    defaultTitle,
    defaultDescription,
    defaultDepartment,
    defaultDueDate,
    lockSource,
  ]);

  if (!isOpen) return null;

  const handleSelectEmployee = (nik: string) => {
    const found = employees.find((e) => e.nik === nik);
    if (found) {
      setAssigneeNik(found.nik);
      setAssigneeName(found.name);
      setDepartment(found.department);
    } else {
      setAssigneeNik(nik);
    }
  };

  const handleSelectOriginTicket = (selectedId: string) => {
    const pool = sourceType === 'DEVIATION' ? deviationOptions : complaintOptions;
    const match = pool.find((item) => item.id === selectedId);
    if (match) {
      setSourceId(match.id);
      setSourceNumber(match.number);
      setSourceTitle(match.title);
      setSeverity(match.severity);
    } else {
      setSourceId('');
      setSourceNumber('');
      setSourceTitle('');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (sourceType !== 'DIRECT' && !sourceId) {
      setErrorMsg(
        sourceType === 'DEVIATION'
          ? 'Pilih nomor laporan deviasi sumber CAPA terlebih dahulu.'
          : 'Pilih nomor tiket keluhan pelanggan sumber CAPA terlebih dahulu.'
      );
      return;
    }
    if (!title.trim() || !description.trim()) {
      setErrorMsg('Judul ringkas dan rincian instruksi tindakan CAPA wajib diisi.');
      return;
    }
    if (!assigneeNik.trim() || !assigneeName.trim()) {
      setErrorMsg('Penanggung jawab (PIC) wajib dipilih.');
      return;
    }
    if (!dueDate) {
      setErrorMsg('Tanggal target selesai (Due Date) wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      const created = await capaService.createCapa(
        {
          sourceType,
          sourceId: sourceType === 'DIRECT' ? undefined : sourceId,
          sourceNumber: sourceType === 'DIRECT' ? undefined : sourceNumber,
          sourceTitle: sourceType === 'DIRECT' ? undefined : sourceTitle,
          actionType,
          severity,
          title: title.trim(),
          description: description.trim(),
          rootCauseSummary: rootCauseSummary.trim() || undefined,
          department,
          assigneeNik: assigneeNik.trim(),
          assigneeName: assigneeName.trim(),
          dueDate,
        },
        currentUser
      );
      onCreated(created);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menambahkan tindakan CAPA baru.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Tambah Tindakan CAPA (Corrective / Preventive)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tetapkan tindakan perbaikan atau pencegahan beserta PIC pelaksana dan batas waktu penyelesaian.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 text-xs">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Origin / Source Section */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Sumber CAPA</label>
                {lockSource ? (
                  <div className="px-3 py-2 rounded-lg bg-white border border-slate-200 font-semibold text-slate-800">
                    {sourceType === 'DEVIATION' ? 'Deviasi Mutu' : sourceType === 'COMPLAINT' ? 'Keluhan Pelanggan' : 'Inisiatif / Audit QA'}
                    {sourceNumber ? ` · ${sourceNumber}` : ''}
                  </div>
                ) : (
                  <select
                    value={sourceType}
                    onChange={(e) => {
                      const next = e.target.value as CapaSourceType;
                      setSourceType(next);
                      setSourceId('');
                      setSourceNumber('');
                      setSourceTitle('');
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-800"
                  >
                    <option value="DIRECT">Inisiatif / Audit Internal QA</option>
                    <option value="DEVIATION">Dari Laporan Deviasi Mutu</option>
                    <option value="COMPLAINT">Dari Investigasi Keluhan Pelanggan</option>
                  </select>
                )}
              </div>

              {sourceType !== 'DIRECT' && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {sourceType === 'DEVIATION' ? 'Nomor Deviasi Terkait' : 'Nomor Tiket Keluhan Terkait'}
                  </label>
                  {lockSource ? (
                    <div className="px-3 py-2 rounded-lg bg-white border border-slate-200 font-mono font-semibold text-slate-800 truncate">
                      {sourceNumber || '-'} {sourceTitle ? `— ${sourceTitle}` : ''}
                    </div>
                  ) : (
                    <select
                      value={sourceId}
                      onChange={(e) => handleSelectOriginTicket(e.target.value)}
                      disabled={loadingRefs}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-800"
                    >
                      <option value="">-- Pilih Dokumen Sumber --</option>
                      {(sourceType === 'DEVIATION' ? deviationOptions : complaintOptions).map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.number} — {opt.title}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Action Type, Severity & Due Date */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Jenis Tindakan <span className="text-red-600">*</span>
              </label>
              <select
                value={actionType}
                onChange={(e) => setActionType(e.target.value as CapaActionType)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
              >
                <option value="CORRECTIVE">Corrective (Koreksi Langsung)</option>
                <option value="PREVENTIVE">Preventive (Pencegahan Berulang)</option>
              </select>
              <div className="mt-1 text-[11px] font-mono text-slate-500">
                Nomor otomatis: {actionType === 'PREVENTIVE' ? 'PA-YYMM-XXX' : 'CA-YYMM-XXX'}
              </div>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Tingkat Risiko <span className="text-red-600">*</span>
              </label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as CapaSeverity)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
              >
                <option value="MINOR">MINOR</option>
                <option value="MAJOR">MAJOR</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Target Selesai (Due Date) <span className="text-red-600">*</span>
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800"
              />
            </div>
          </div>

          {/* PIC Selector */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                PIC Penanggung Jawab <span className="text-red-600">*</span>
              </label>
              {employees.length > 0 ? (
                <select
                  value={assigneeNik}
                  onChange={(e) => handleSelectEmployee(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-800"
                >
                  <option value="">-- Pilih Karyawan PIC --</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.nik}>
                      {emp.name} ({emp.nik}) · {CAPA_DEPARTMENT_LABELS[emp.department] || emp.department}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={assigneeName}
                  onChange={(e) => {
                    setAssigneeName(e.target.value);
                    if (!assigneeNik) setAssigneeNik('PIC-MANUAL');
                  }}
                  placeholder="Nama lengkap PIC pelaksana..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
                />
              )}
            </div>

            <div>
              <label className="block font-semibold text-slate-700 mb-1">Departemen Pelaksana</label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-800"
              >
                {Object.entries(CAPA_DEPARTMENT_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Title & Description */}
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Judul Singkat Tindakan CAPA <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Contoh: Kalibrasi ulang sensor suhu ruang mixing & update checklist harian"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-800"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Rincian Langkah Pekerjaan & Kriteria Selesai <span className="text-red-600">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Jelaskan langkah teknis yang wajib dilakukan PIC dan bukti foto/dokumen yang harus diunggah..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
            />
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Ringkasan Akar Masalah (Root Cause Terkait)
            </label>
            <textarea
              rows={2}
              value={rootCauseSummary}
              onChange={(e) => setRootCauseSummary(e.target.value)}
              placeholder="Opsional — ringkasan akar penyebab masalah yang ingin dituntaskan..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-800"
            />
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 text-slate-700 font-semibold hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Simpan & Tugaskan ke Menu CAPA</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
