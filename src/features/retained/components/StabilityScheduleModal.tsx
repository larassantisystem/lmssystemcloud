import React, { useState, useEffect } from 'react';
import { X, Plus, FlaskConical, Check, CalendarPlus, Pencil, Trash2 } from 'lucide-react';
import { RetainedSampleRecord, StabilityMilestone } from '../types/retainedTypes';
import {
  retainedService,
  formatExpirationDisplay,
  formatMonthYearLabel,
} from '../retainedService';
import { useAuth } from '../../../core/auth/AuthContext';
import {
  ActiveAccountPasswordInput,
  verifyActiveAccountPassword,
} from './ActiveAccountPasswordInput';

interface StabilityScheduleModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: RetainedSampleRecord | null;
  onUpdateMilestones: (recordId: string, milestones: StabilityMilestone[]) => Promise<void> | void;
  userName?: string;
}

export const StabilityScheduleModal: React.FC<StabilityScheduleModalProps> = ({
  isOpen,
  onClose,
  record,
  onUpdateMilestones,
  userName = 'Budi (QC Lab)',
}) => {
  const { user } = useAuth();
  const activeOperatorName = user?.name || userName || 'Staf QC';

  const [milestones, setMilestones] = useState<StabilityMilestone[]>([]);

  // Popup 1: Tambah Jadwal Pengujian Baru (hanya Bulan & Tahun target)
  const [showAddPopup, setShowAddPopup] = useState(false);
  const [newMilestoneName, setNewMilestoneName] = useState('');
  const [newTargetMonth, setNewTargetMonth] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [verifyingAdd, setVerifyingAdd] = useState(false);

  // Popup 2: Konfirmasi Status Lolos / Gagal Uji (sekaligus menyimpan catatan)
  const [pendingDecision, setPendingDecision] = useState<{
    milestoneId: string;
    milestoneName: string;
    targetDate: string;
    notes: string;
    status: 'PASSED' | 'FAILED';
  } | null>(null);
  const [decisionPassword, setDecisionPassword] = useState('');
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [verifyingDecision, setVerifyingDecision] = useState(false);

  // Popup 3: Edit Nama / Bulan Target Jadwal
  const [pendingEdit, setPendingEdit] = useState<{
    milestoneId: string;
    milestoneName: string;
    targetDate: string;
  } | null>(null);
  const [editPassword, setEditPassword] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [verifyingEdit, setVerifyingEdit] = useState(false);

  // Popup 4: Hapus Jadwal Pengujian
  const [pendingDelete, setPendingDelete] = useState<StabilityMilestone | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [verifyingDelete, setVerifyingDelete] = useState(false);

  useEffect(() => {
    if (isOpen && record) {
      setMilestones(record.stabilityMilestones || []);
      setShowAddPopup(false);
      setNewMilestoneName('');
      setNewTargetMonth('');
      setAddPassword('');
      setAddError(null);
      setPendingDecision(null);
      setDecisionPassword('');
      setDecisionError(null);
      setPendingEdit(null);
      setEditPassword('');
      setEditError(null);
      setPendingDelete(null);
      setDeletePassword('');
      setDeleteError(null);
    }
  }, [isOpen, record]);

  if (!isOpen || !record) return null;

  const handleOpenAddPopup = () => {
    setNewMilestoneName('');
    setNewTargetMonth(new Date().toISOString().slice(0, 7));
    setAddPassword('');
    setAddError(null);
    setShowAddPopup(true);
  };

  const handleConfirmAddMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMilestoneName.trim() || !newTargetMonth) return;
    setAddError(null);
    setVerifyingAdd(true);
    try {
      const check = await verifyActiveAccountPassword(user, addPassword);
      if (!check.valid) {
        setAddError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }

      const added: StabilityMilestone = {
        id: `m-${Date.now()}`,
        milestoneName: newMilestoneName.trim(),
        targetDate: newTargetMonth,
        status: 'PENDING',
      };
      const updated = [...milestones, added];
      await onUpdateMilestones(record.id, updated);
      setMilestones(updated);
      setShowAddPopup(false);
      setNewMilestoneName('');
      setNewTargetMonth('');
      setAddPassword('');
    } catch (err: any) {
      setAddError(err?.message || 'Gagal menyimpan jadwal ke database.');
    } finally {
      setVerifyingAdd(false);
    }
  };

  const handleRequestDecision = (m: StabilityMilestone, status: 'PASSED' | 'FAILED') => {
    setPendingDecision({
      milestoneId: m.id,
      milestoneName: m.milestoneName,
      targetDate: m.targetDate,
      notes: m.notes || '',
      status,
    });
    setDecisionPassword('');
    setDecisionError(null);
  };

  const handleConfirmDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingDecision) return;
    setDecisionError(null);
    setVerifyingDecision(true);
    try {
      const check = await verifyActiveAccountPassword(user, decisionPassword);
      if (!check.valid) {
        setDecisionError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }

      const today = new Date().toISOString().slice(0, 10);
      const updated = milestones.map((m) => {
        if (m.id === pendingDecision.milestoneId) {
          return {
            ...m,
            status: pendingDecision.status,
            notes: pendingDecision.notes,
            testedBy: activeOperatorName,
            testedDate: today,
          };
        }
        return m;
      });
      await onUpdateMilestones(record.id, updated);
      setMilestones(updated);
      setPendingDecision(null);
      setDecisionPassword('');
    } catch (err: any) {
      setDecisionError(err?.message || 'Gagal menyimpan hasil pengujian ke database.');
    } finally {
      setVerifyingDecision(false);
    }
  };

  const handleUpdateMilestoneNotes = (milestoneId: string, notes: string) => {
    setMilestones((prev) =>
      prev.map((m) => (m.id === milestoneId ? { ...m, notes } : m))
    );
  };

  const handleRequestEdit = (m: StabilityMilestone) => {
    const normalizedMonth = /^\d{4}-\d{2}/.test(String(m.targetDate || ''))
      ? String(m.targetDate).slice(0, 7)
      : new Date().toISOString().slice(0, 7);
    setPendingEdit({
      milestoneId: m.id,
      milestoneName: m.milestoneName,
      targetDate: normalizedMonth,
    });
    setEditPassword('');
    setEditError(null);
  };

  const handleConfirmEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEdit || !pendingEdit.milestoneName.trim() || !pendingEdit.targetDate) return;
    setEditError(null);
    setVerifyingEdit(true);
    try {
      const check = await verifyActiveAccountPassword(user, editPassword);
      if (!check.valid) {
        setEditError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }

      const updated = milestones.map((m) =>
        m.id === pendingEdit.milestoneId
          ? {
              ...m,
              milestoneName: pendingEdit.milestoneName.trim(),
              targetDate: pendingEdit.targetDate,
            }
          : m
      );
      await onUpdateMilestones(record.id, updated);
      setMilestones(updated);
      setPendingEdit(null);
      setEditPassword('');
    } catch (err: any) {
      setEditError(err?.message || 'Gagal memperbarui jadwal di database.');
    } finally {
      setVerifyingEdit(false);
    }
  };

  const handleRequestDelete = (m: StabilityMilestone) => {
    setPendingDelete(m);
    setDeletePassword('');
    setDeleteError(null);
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingDelete) return;
    setDeleteError(null);
    setVerifyingDelete(true);
    try {
      const check = await verifyActiveAccountPassword(user, deletePassword);
      if (!check.valid) {
        setDeleteError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }

      const updated = milestones.filter((m) => m.id !== pendingDelete.id);
      await onUpdateMilestones(record.id, updated);
      setMilestones(updated);
      setPendingDelete(null);
      setDeletePassword('');
    } catch (err: any) {
      setDeleteError(err?.message || 'Gagal menghapus jadwal di database.');
    } finally {
      setVerifyingDelete(false);
    }
  };

  const deadline = retainedService.getEffectiveDeadline(record);

  return (
    <>
      {/* Main Modal: Jadwal & Hasil Pengujian Retained Sample */}
      <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
        <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-150">
          {/* Header */}
          <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-blue-500/20 text-blue-300 rounded-xl">
                <FlaskConical className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm">Jadwal &amp; Hasil Pengujian Retained Sample</h3>
                <p className="text-[11px] text-slate-400 font-mono">
                  {record.sampleCode} - {record.sampleName} (Batch: {record.batchNumber})
                </p>
              </div>
            </div>
            <button type="button" onClick={onClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Content */}
          <div className="p-6 overflow-y-auto space-y-5 flex-1">
            <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl text-xs space-y-1">
              <div className="flex flex-wrap justify-between gap-2 font-bold text-slate-900">
                <span>Lokasi Rak: {record.rackLocation}</span>
                <span>Kondisi: {record.storageCondition}</span>
              </div>
              <div className="text-slate-500 flex flex-wrap gap-3">
                <span>
                  Batas Retensi: <strong className="font-mono tabular-nums text-slate-800">{deadline}</strong> ({record.retentionPeriodMonths} Bulan)
                </span>
                <span>·</span>
                <span>
                  ED Produk: <strong className="font-mono tabular-nums text-slate-800">{formatExpirationDisplay(record)}</strong>
                </span>
              </div>
            </div>

            {/* Jadwal pengujian list */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-black tracking-wider text-slate-600">
                    Jadwal Pengujian Retained Sample
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    Standar jadwal pengujian: 3, 6, 9, 12, 18, hingga 24 Bulan
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenAddPopup}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Jadwal Baru</span>
                </button>
              </div>

              <div className="space-y-2.5">
                {milestones.length === 0 ? (
                  <div className="p-6 rounded-2xl border border-dashed border-slate-200 bg-slate-50 text-center text-xs text-slate-500">
                    Belum ada jadwal pengujian untuk sampel ini. Klik <strong>Tambah Jadwal Baru</strong> untuk membuat jadwal.
                  </div>
                ) : (
                  milestones.map((m) => (
                    <div key={m.id} className="p-3.5 rounded-2xl border border-slate-200 bg-white space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-bold text-slate-900">{m.milestoneName}</span>
                            <span className="text-slate-300">·</span>
                            <span className="font-mono tabular-nums text-slate-500">
                              Target Bulan: {formatMonthYearLabel(m.targetDate)}
                            </span>
                            <span className="text-slate-300">·</span>
                            {m.status === 'PASSED' ? (
                              <span className="font-bold text-emerald-700">Lolos Uji</span>
                            ) : m.status === 'FAILED' ? (
                              <span className="font-bold text-rose-700">Gagal</span>
                            ) : (
                              <span className="font-bold text-amber-700">Menunggu</span>
                            )}
                          </div>
                          {m.testedDate && (
                            <p className="text-[11px] text-slate-500">
                              Diuji oleh {m.testedBy} pada <span className="font-mono tabular-nums">{m.testedDate}</span>
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRequestEdit(m)}
                            title="Edit nama atau bulan target jadwal"
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRequestDelete(m)}
                            title="Hapus jadwal pengujian"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                    <input
                      type="text"
                      value={m.notes || ''}
                      onChange={(e) => handleUpdateMilestoneNotes(m.id, e.target.value)}
                      placeholder="Catatan hasil pengamatan organoleptik, pH, viskositas..."
                      className="w-full text-xs border border-slate-200 rounded-xl px-3 py-2 text-slate-700 bg-slate-50/70 focus:bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />

                    {/* Tombol Lolos / Gagal di bawah catatan untuk menyimpan catatan & status */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-slate-400">
                        Klik Lolos atau Gagal untuk menyimpan catatan &amp; hasil uji
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleRequestDecision(m, 'PASSED')}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                            m.status === 'PASSED'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200'
                          }`}
                        >
                          Lolos
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRequestDecision(m, 'FAILED')}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                            m.status === 'FAILED'
                              ? 'bg-rose-600 text-white'
                              : 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
                          }`}
                        >
                          Gagal
                        </button>
                      </div>
                    </div>
                  </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Footer: hanya tombol Tutup */}
          <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-100 bg-white">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl text-xs font-bold bg-slate-900 hover:bg-black text-white cursor-pointer whitespace-nowrap"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>

      {/* Popup 1: Tambah Jadwal Pengujian Baru (hanya bulan & tahun target) */}
      {showAddPopup && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmAddMilestone}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-500/20 text-amber-300 rounded-xl">
                  <CalendarPlus className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Tambah Jadwal Pengujian Baru</h4>
                  <p className="text-[11px] text-slate-400 font-mono">{record.sampleCode} · {record.batchNumber}</p>
                </div>
              </div>
              <button
                type="button"
                disabled={verifyingAdd}
                onClick={() => setShowAddPopup(false)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nama Jadwal Pengujian <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newMilestoneName}
                  onChange={(e) => setNewMilestoneName(e.target.value)}
                  placeholder="Contoh: 30 Bulan atau Uji Ulang Khusus"
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Bulan Target Pengujian <span className="text-rose-500">*</span>
                </label>
                <input
                  type="month"
                  required
                  value={newTargetMonth}
                  onChange={(e) => setNewTargetMonth(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono tabular-nums font-semibold bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                {newTargetMonth && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Format tersimpan: <span className="font-mono font-semibold text-slate-700">{formatMonthYearLabel(newTargetMonth)}</span>
                  </p>
                )}
              </div>

              <ActiveAccountPasswordInput
                compact
                value={addPassword}
                onChange={(val) => {
                  setAddPassword(val);
                  if (addError) setAddError(null);
                }}
                error={addError}
                disabled={verifyingAdd}
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                disabled={verifyingAdd}
                onClick={() => setShowAddPopup(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={verifyingAdd}
                className="px-4 py-2 bg-slate-900 hover:bg-black disabled:opacity-60 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{verifyingAdd ? 'Memverifikasi...' : 'Tambah Jadwal'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Popup 2: Konfirmasi Status Lolos / Gagal Uji (sekaligus menyimpan catatan) */}
      {pendingDecision && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmDecision}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div
                  className={`p-2 rounded-xl ${
                    pendingDecision.status === 'PASSED'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-rose-500/20 text-rose-300'
                  }`}
                >
                  <Check className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">
                    Konfirmasi Status {pendingDecision.status === 'PASSED' ? 'Lolos Uji' : 'Gagal Uji'}
                  </h4>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {pendingDecision.milestoneName} · Target {formatMonthYearLabel(pendingDecision.targetDate)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={verifyingDecision}
                onClick={() => setPendingDecision(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="text-xs text-slate-600 space-y-2">
                <p className="leading-relaxed">
                  Anda akan menyimpan hasil pengujian jadwal{' '}
                  <strong className="text-slate-900">{pendingDecision.milestoneName}</strong> untuk sampel{' '}
                  <strong className="text-slate-900">{record.sampleName}</strong> sebagai{' '}
                  <strong
                    className={
                      pendingDecision.status === 'PASSED' ? 'text-emerald-700' : 'text-rose-700'
                    }
                  >
                    {pendingDecision.status === 'PASSED' ? 'LOLOS UJI' : 'GAGAL UJI'}
                  </strong>
                  .
                </p>
                <div className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700">
                  <span className="font-bold text-slate-800">Catatan tersimpan:</span>{' '}
                  <span>{pendingDecision.notes.trim() || '(Tidak ada catatan)'}</span>
                </div>
              </div>

              <ActiveAccountPasswordInput
                compact
                autoFocus
                value={decisionPassword}
                onChange={(val) => {
                  setDecisionPassword(val);
                  if (decisionError) setDecisionError(null);
                }}
                error={decisionError}
                disabled={verifyingDecision}
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                disabled={verifyingDecision}
                onClick={() => setPendingDecision(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={verifyingDecision}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                  pendingDecision.status === 'PASSED'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {verifyingDecision
                    ? 'Memverifikasi...'
                    : pendingDecision.status === 'PASSED'
                    ? 'Konfirmasi Lolos Uji'
                    : 'Konfirmasi Gagal Uji'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Popup 3: Edit Jadwal Pengujian */}
      {pendingEdit && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmEdit}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-500/20 text-blue-300 rounded-xl">
                  <Pencil className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Edit Jadwal Pengujian</h4>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {record.sampleCode} · {record.batchNumber}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={verifyingEdit}
                onClick={() => setPendingEdit(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nama Jadwal Pengujian <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={pendingEdit.milestoneName}
                  onChange={(e) =>
                    setPendingEdit((prev) => (prev ? { ...prev, milestoneName: e.target.value } : prev))
                  }
                  placeholder="Contoh: 12 Bulan"
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Bulan Target Pengujian <span className="text-rose-500">*</span>
                </label>
                <input
                  type="month"
                  required
                  value={pendingEdit.targetDate}
                  onChange={(e) =>
                    setPendingEdit((prev) => (prev ? { ...prev, targetDate: e.target.value } : prev))
                  }
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono tabular-nums font-semibold bg-white text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                {pendingEdit.targetDate && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Format tersimpan:{' '}
                    <span className="font-mono font-semibold text-slate-700">
                      {formatMonthYearLabel(pendingEdit.targetDate)}
                    </span>
                  </p>
                )}
              </div>

              <ActiveAccountPasswordInput
                compact
                value={editPassword}
                onChange={(val) => {
                  setEditPassword(val);
                  if (editError) setEditError(null);
                }}
                error={editError}
                disabled={verifyingEdit}
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                disabled={verifyingEdit}
                onClick={() => setPendingEdit(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={verifyingEdit}
                className="px-4 py-2 bg-slate-900 hover:bg-black disabled:opacity-60 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{verifyingEdit ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Popup 4: Hapus Jadwal Pengujian */}
      {pendingDelete && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmDelete}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-rose-500/20 text-rose-300 rounded-xl">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Konfirmasi Hapus Jadwal</h4>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {pendingDelete.milestoneName} · Target {formatMonthYearLabel(pendingDelete.targetDate)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={verifyingDelete}
                onClick={() => setPendingDelete(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Jadwal pengujian <strong className="text-slate-900">{pendingDelete.milestoneName}</strong> untuk
                sampel <strong className="text-slate-900">{record.sampleName}</strong> akan dihapus permanen.
                Masukkan password akun aktif untuk melanjutkan.
              </p>

              <ActiveAccountPasswordInput
                compact
                autoFocus
                value={deletePassword}
                onChange={(val) => {
                  setDeletePassword(val);
                  if (deleteError) setDeleteError(null);
                }}
                error={deleteError}
                disabled={verifyingDelete}
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                disabled={verifyingDelete}
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={verifyingDelete}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{verifyingDelete ? 'Menghapus...' : 'Konfirmasi Hapus'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
};
