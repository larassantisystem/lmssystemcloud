import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import {
  DEVIATION_STATUS_LABELS,
  DeviationReport,
  isAdminOrManagerRole,
} from '../../types/deviationTypes';
import { deviationService } from '../../services/deviationService';
import { capaService } from '../../services/capaService';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';

interface DeviationDeleteConfirmModalProps {
  isOpen: boolean;
  deviation: DeviationReport | null;
  linkedCapaCount?: number;
  currentUser: { name: string; nik: string; role: string; department?: string };
  onClose: () => void;
  onDeleted: (deletedId: string, deviationNumber: string) => void;
}

export const DeviationDeleteConfirmModal: React.FC<DeviationDeleteConfirmModalProps> = ({
  isOpen,
  deviation,
  linkedCapaCount = 0,
  currentUser,
  onClose,
  onDeleted,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEscapeKey(() => {
    if (!isDeleting) onClose();
  }, isOpen && Boolean(deviation));

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setIsDeleting(false);
    }
  }, [isOpen, deviation?.id]);

  if (!isOpen || !deviation) return null;

  const canDelete = isAdminOrManagerRole(currentUser.role);

  const handleConfirmDelete = async () => {
    if (!canDelete) {
      setErrorMsg('Akses ditolak: Hanya akun Admin atau Manager yang dapat menghapus laporan deviasi.');
      return;
    }

    setIsDeleting(true);
    setErrorMsg(null);
    try {
      await deviationService.deleteDeviation(deviation.id, {
        deviationNumber: deviation.deviationNumber,
        actorRole: currentUser.role,
      });
      capaService.invalidateCache();
      onDeleted(deviation.id, deviation.deviationNumber);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menghapus laporan deviasi secara permanen.');
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => {
        if (!isDeleting) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-rose-50/70 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-100 border border-rose-200 text-rose-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900">Hapus Permanen Laporan Deviasi?</h3>
              <p className="text-xs text-slate-600 mt-0.5 font-mono font-semibold">
                {deviation.deviationNumber}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isDeleting}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-black/5 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
            <div className="font-semibold text-slate-900 leading-snug">{deviation.title}</div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
              <span>Status: {DEVIATION_STATUS_LABELS[deviation.status] || deviation.status}</span>
              {deviation.batchNumber && (
                <>
                  <span>·</span>
                  <span className="font-mono">Batch {deviation.batchNumber}</span>
                </>
              )}
              {deviation.materialName && (
                <>
                  <span>·</span>
                  <span className="truncate">{deviation.materialName}</span>
                </>
              )}
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-900 space-y-1 leading-relaxed">
            <p className="font-semibold">
              Data laporan deviasi yang dihapus tidak dapat dipulihkan kembali.
            </p>
            {linkedCapaCount > 0 && (
              <p className="text-[11px]">
                Sebanyak <strong className="tabular-nums">{linkedCapaCount} tiket CAPA</strong> yang terhubung dengan laporan ini juga akan ikut dihapus dari Kontrol CAPA.
              </p>
            )}
          </div>

          {!canDelete && (
            <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 font-medium">
              Akses terbatas: Hanya akun dengan peran Admin atau Manager yang dapat menghapus permanen laporan deviasi.
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl border border-rose-300 bg-rose-100/70 text-rose-900 font-medium">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!canDelete || isDeleting}
            onClick={handleConfirmDelete}
            className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Menghapus...</span>
              </>
            ) : (
              <>
                <Trash2 className="w-3.5 h-3.5" />
                <span>Ya, Hapus Permanen</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
