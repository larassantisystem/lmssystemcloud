import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Pencil,
  Save,
  X,
} from 'lucide-react';
import {
  DEVIATION_CATEGORY_LABELS,
  DEVIATION_DEPARTMENT_LABELS,
  DeviationCategory,
  DeviationDeptReviewItem,
  DeviationReport,
  DeviationSeverity,
  DeviationWorkflowData,
  createDefaultDeviationWorkflow,
  isDeviationV2,
  isSupervisorOrAboveRole,
} from '../../types/deviationTypes';
import {
  DeviationBatchOption,
  DeviationMaterialOption,
  deviationService,
} from '../../services/deviationService';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';

interface DeviationEditModalProps {
  isOpen: boolean;
  deviation: DeviationReport | null;
  onClose: () => void;
  onSaved: (updated: DeviationReport) => void;
  currentUser: { name: string; nik: string; role: string; department?: string };
}

export const DeviationEditModal: React.FC<DeviationEditModalProps> = ({
  isOpen,
  deviation,
  onClose,
  onSaved,
  currentUser,
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  useEscapeKey(() => {
    if (!isSubmitting) onClose();
  }, isOpen && Boolean(deviation));

  const [incidentDate, setIncidentDate] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DeviationCategory>('PRODUCTION');
  const [severity, setSeverity] = useState<DeviationSeverity>('MINOR');
  const [targetDepartments, setTargetDepartments] = useState<string[]>(['production', 'quality']);
  const [batchNumber, setBatchNumber] = useState('');
  const [materialCode, setMaterialCode] = useState('');
  const [materialName, setMaterialName] = useState('');
  const [description, setDescription] = useState('');
  const [immediateAction, setImmediateAction] = useState('');

  // Catalog lookup suggestions
  const [catalogItems, setCatalogItems] = useState<DeviationMaterialOption[]>([]);
  const [batchOptions, setBatchOptions] = useState<DeviationBatchOption[]>([]);
  const [showBatchSuggest, setShowBatchSuggest] = useState(false);
  const [showItemSuggest, setShowItemSuggest] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canEditByRole = isSupervisorOrAboveRole(currentUser.role);
  const isV2 = deviation ? isDeviationV2(deviation) : false;

  useEffect(() => {
    if (!isOpen || !deviation) return;

    const wfIncidentDate = deviation.workflowData?.incidentDate;
    const fallbackDate = deviation.createdAt ? deviation.createdAt.slice(0, 10) : new Date().toISOString().slice(0, 10);

    setIncidentDate(wfIncidentDate || fallbackDate);
    setTitle(deviation.title || '');
    setCategory(deviation.category || 'PRODUCTION');
    setSeverity(deviation.severity || 'MINOR');
    setTargetDepartments(
      Array.isArray(deviation.targetDepartments) && deviation.targetDepartments.length > 0
        ? deviation.targetDepartments.map((d) => String(d).trim().toLowerCase()).filter(Boolean)
        : ['production', 'quality']
    );
    setBatchNumber(deviation.batchNumber || '');
    setMaterialCode(deviation.materialCode || '');
    setMaterialName(deviation.materialName || '');
    setDescription(deviation.description || '');
    setImmediateAction(deviation.workflowData?.immediateAction || '');
    setShowBatchSuggest(false);
    setShowItemSuggest(false);
    setErrorMsg(null);

    deviationService
      .lookupDeviationCatalog()
      .then(({ items, batches }) => {
        setCatalogItems(items);
        setBatchOptions(batches);
      })
      .catch(() => {});
  }, [isOpen, deviation]);

  if (!isOpen || !deviation) return null;

  const toggleTargetDept = (dept: string) => {
    const normalized = dept.trim().toLowerCase();
    if (targetDepartments.includes(normalized)) {
      if (targetDepartments.length > 1) {
        setTargetDepartments(targetDepartments.filter((d) => d !== normalized));
      }
    } else {
      setTargetDepartments([...targetDepartments, normalized]);
    }
  };

  const handleSelectBatch = (b: DeviationBatchOption) => {
    setBatchNumber(b.batchNumber);
    if (b.productCode && !materialCode) setMaterialCode(b.productCode);
    if (b.productName && !materialName) setMaterialName(b.productName);
    setShowBatchSuggest(false);
  };

  const handleSelectCatalogItem = (item: DeviationMaterialOption) => {
    setMaterialCode(item.code);
    setMaterialName(item.name);
    setShowItemSuggest(false);
  };

  const filteredBatches = batchOptions
    .filter((b) => {
      const q = batchNumber.trim().toLowerCase();
      if (!q) return true;
      return (
        b.batchNumber.toLowerCase().includes(q) ||
        b.productName.toLowerCase().includes(q) ||
        (b.productCode || '').toLowerCase().includes(q)
      );
    })
    .slice(0, 8);

  const filteredItems = catalogItems
    .filter((it) => {
      const q = materialName.trim().toLowerCase();
      if (!q) return true;
      return it.name.toLowerCase().includes(q) || it.code.toLowerCase().includes(q);
    })
    .slice(0, 8);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!canEditByRole) {
      setErrorMsg('Akses ditolak: Hanya akun Supervisor ke atas yang dapat mengedit laporan deviasi.');
      return;
    }

    if (deviation.status === 'CLOSED') {
      setErrorMsg('Laporan deviasi yang sudah berstatus Closed tidak dapat diedit.');
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    const trimmedBatch = batchNumber.trim();
    const trimmedMaterialCode = materialCode.trim();
    const trimmedMaterialName = materialName.trim();
    const trimmedImmediate = immediateAction.trim();

    if (!trimmedTitle || !trimmedDescription) {
      setErrorMsg('Topik / judul dan uraian kronologi kejadian wajib diisi.');
      return;
    }

    if (targetDepartments.length === 0) {
      setErrorMsg('Pilih minimal 1 departemen yang mengkaji penyimpangan.');
      return;
    }

    setIsSubmitting(true);
    try {
      const changedFields: string[] = [];
      if (trimmedTitle !== (deviation.title || '')) changedFields.push('Judul');
      if (category !== deviation.category) changedFields.push('Kategori');
      if (severity !== deviation.severity) changedFields.push('Tingkat Risiko');
      if (trimmedBatch !== (deviation.batchNumber || '')) changedFields.push('No. Batch');
      if (trimmedMaterialCode !== (deviation.materialCode || '') || trimmedMaterialName !== (deviation.materialName || '')) {
        changedFields.push('Produk/Material');
      }
      if (trimmedDescription !== (deviation.description || '')) changedFields.push('Kronologi');
      if (isV2 && incidentDate !== (deviation.workflowData?.incidentDate || '')) changedFields.push('Tgl Kejadian');
      if (isV2 && trimmedImmediate !== (deviation.workflowData?.immediateAction || '')) changedFields.push('Tindakan Segera');
      const prevDepts = [...(deviation.targetDepartments || [])].map((d) => d.trim().toLowerCase()).sort().join(',');
      const nextDeptsSorted = [...targetDepartments].sort().join(',');
      if (prevDepts !== nextDeptsSorted) changedFields.push('Departemen Terkait');

      const updatePayload: Partial<DeviationReport> = {
        title: trimmedTitle,
        category,
        severity,
        targetDepartments,
        batchNumber: trimmedBatch || undefined,
        materialCode: trimmedMaterialCode || undefined,
        materialName: trimmedMaterialName || undefined,
        description: trimmedDescription,
      };

      if (isV2) {
        const baseWf: DeviationWorkflowData = deviation.workflowData
          ? JSON.parse(JSON.stringify(deviation.workflowData))
          : createDefaultDeviationWorkflow({
              incidentDate: incidentDate || deviation.createdAt.slice(0, 10),
              immediateAction: trimmedImmediate,
              category,
              severity,
              targetDepartments,
            });

        const existingReviews = baseWf.deptReviews || [];
        const targetKeys = targetDepartments.map((d) => d.trim().toLowerCase());
        const syncedDeptReviews: DeviationDeptReviewItem[] = [];
        const handledKeys = new Set<string>();

        // 1. Preserve existing reviews in their exact sequence, format, and content.
        // Reviews that have already been submitted to QA or approved are never dropped or modified.
        existingReviews.forEach((rev) => {
          const key = rev.department.trim().toLowerCase();
          if (rev.status === 'SUBMITTED' || rev.status === 'APPROVED' || targetKeys.includes(key)) {
            syncedDeptReviews.push(rev);
            handledKeys.add(key);
          }
        });

        // 2. Append any newly added target departments as PENDING
        targetKeys.forEach((key) => {
          if (!handledKeys.has(key)) {
            syncedDeptReviews.push({
              department: key,
              departmentLabel: DEVIATION_DEPARTMENT_LABELS[key] || key.toUpperCase(),
              status: 'PENDING',
              hasImpact: false,
              impactDescription: '',
              evidenceFiles: [],
              revisionCount: 0,
            });
            handledKeys.add(key);
          }
        });

        const syncedImpacts = syncedDeptReviews
          .filter((rev) => rev.status === 'SUBMITTED' || rev.status === 'APPROVED')
          .map((rev) => ({
            department: rev.department,
            reviewedBy: rev.reviewedBy,
            reviewDate: rev.reviewDate,
            impactDescription: rev.impactDescription,
            hasImpact: rev.hasImpact,
          }));

        const nextTimeline = [...(baseWf.timeline || [])];
        nextTimeline.unshift({
          id: `evt-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          timestamp: new Date().toISOString(),
          actorName: currentUser.name || 'Supervisor',
          actorNik: currentUser.nik || 'USER',
          actorDepartment: currentUser.department || 'quality',
          actionTitle: 'Data Laporan Deviasi Diedit',
          detail:
            changedFields.length > 0
              ? `Pembaruan pada: ${changedFields.join(', ')}`
              : `Laporan disimpan ulang oleh ${currentUser.name}`,
          stage: deviation.status,
        });

        updatePayload.schemaVersion = 2;
        updatePayload.impacts = syncedImpacts;
        updatePayload.workflowData = {
          ...baseWf,
          schemaVersion: 2,
          incidentDate: incidentDate || baseWf.incidentDate || deviation.createdAt.slice(0, 10),
          immediateAction: trimmedImmediate,
          qaTriage: {
            ...baseWf.qaTriage,
            verifiedCategory: category,
            riskLevel: severity,
          },
          deptReviews: syncedDeptReviews,
          timeline: nextTimeline,
        };
      }

      const updated = await deviationService.updateDeviation(deviation.id, updatePayload);
      onSaved(updated);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan perubahan laporan deviasi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-3xl w-full overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Pencil className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Edit Laporan Deviasi — {deviation.deviationNumber}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                Akses Supervisor ke atas · Editor: {currentUser.name} ({(currentUser.role || '').toUpperCase()})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Tutup"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4 text-xs text-slate-800">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className={`grid grid-cols-1 ${isV2 ? 'sm:grid-cols-3' : ''} gap-3`}>
            <div className={isV2 ? 'sm:col-span-2' : ''}>
              <label className="block font-semibold text-slate-700 mb-1">
                Topik / Judul Penyimpangan <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Judul singkat penyimpangan..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-slate-900 text-slate-900"
              />
            </div>
            {isV2 && (
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Tanggal Kejadian</label>
                <input
                  type="date"
                  value={incidentDate}
                  onChange={(e) => setIncidentDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Kategori Masalah</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as DeviationCategory)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-medium text-slate-800"
              >
                {Object.entries(DEVIATION_CATEGORY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-700 mb-1">Tingkat Risiko / Keparahan</label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as DeviationSeverity)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
              >
                <option value="MINOR">Minor (SLA 5 HK)</option>
                <option value="MAJOR">Mayor (SLA 3 HK)</option>
                <option value="CRITICAL">Kritis (SLA 1 HK)</option>
              </select>
            </div>
          </div>

          {/* Batch & Material */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative">
              <label className="block font-semibold text-slate-700 mb-1">Nomor Batch / Lot</label>
              <input
                type="text"
                value={batchNumber}
                onFocus={() => setShowBatchSuggest(true)}
                onBlur={() => setTimeout(() => setShowBatchSuggest(false), 180)}
                onChange={(e) => {
                  setBatchNumber(e.target.value);
                  setShowBatchSuggest(true);
                }}
                placeholder="Ketik atau pilih no. batch..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
              />
              {showBatchSuggest && filteredBatches.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {filteredBatches.map((b) => (
                    <button
                      key={b.batchNumber}
                      type="button"
                      onMouseDown={() => handleSelectBatch(b)}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 cursor-pointer"
                    >
                      <div className="font-mono font-semibold text-slate-900">{b.batchNumber}</div>
                      <div className="text-[11px] text-slate-500 truncate">{b.productName}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="sm:col-span-2 relative">
              <label className="block font-semibold text-slate-700 mb-1">
                Produk / Bahan Baku Terdampak
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={materialCode}
                  onChange={(e) => setMaterialCode(e.target.value)}
                  placeholder="Kode"
                  className="w-28 px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-800"
                />
                <input
                  type="text"
                  value={materialName}
                  onFocus={() => setShowItemSuggest(true)}
                  onBlur={() => setTimeout(() => setShowItemSuggest(false), 180)}
                  onChange={(e) => {
                    setMaterialName(e.target.value);
                    setShowItemSuggest(true);
                  }}
                  placeholder="Nama produk / bahan baku / mesin terkait..."
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                />
              </div>
              {showItemSuggest && filteredItems.length > 0 && (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-20 max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {filteredItems.map((it, idx) => (
                    <button
                      key={`${it.code}-${idx}`}
                      type="button"
                      onMouseDown={() => handleSelectCatalogItem(it)}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <span className="font-medium text-slate-900 truncate">{it.name}</span>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {it.code || (it.type === 'PRODUCT' ? 'PRODUK' : 'BAHAN')}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Uraian Kronologi Kejadian <span className="text-red-600">*</span>
            </label>
            <textarea
              required
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Jelaskan apa yang terjadi, di mana, kapan terdeteksi, dan kondisi standar SOP yang terlewati..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
            />
          </div>

          {isV2 && (
            <div>
              <label className="block font-semibold text-slate-700 mb-1">
                Tindakan Pengamanan Awal di Lapangan
              </label>
              <textarea
                rows={2}
                value={immediateAction}
                onChange={(e) => setImmediateAction(e.target.value)}
                placeholder="Contoh: Proses dihentikan sementara, material dipisahkan ke area hold..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
              />
            </div>
          )}

          <div>
            <label className="block font-semibold text-slate-700 mb-1.5">
              Departemen yang Wajib Mengkaji Penyimpangan (Minimal 1)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(DEVIATION_DEPARTMENT_LABELS).map(([key, label]) => {
                const selected = targetDepartments.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleTargetDept(key)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Footer Controls */}
          <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !canEditByRole}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Save className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isSubmitting ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
