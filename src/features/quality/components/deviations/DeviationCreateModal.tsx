import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileImage,
  Loader2,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEVIATION_CATEGORY_LABELS,
  DEVIATION_DEPARTMENT_LABELS,
  DEVIATION_EVIDENCE_ROLE_LABELS,
  DeviationCategory,
  DeviationEvidenceFile,
  DeviationEvidenceRole,
  DeviationReport,
  DeviationSeverity,
  createDefaultDeviationWorkflow,
} from '../../types/deviationTypes';
import {
  DeviationBatchOption,
  DeviationMaterialOption,
  deviationService,
} from '../../services/deviationService';
import { googleDriveService } from '../../../../core/google/googleDriveService';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';

interface DeviationCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated: (created?: DeviationReport) => void;
  currentUser: { name: string; nik: string; role: string; department?: string };
}

type ModalTab = 'info' | 'evidence';

interface QueuedFileItem {
  id: string;
  file: File;
  role: DeviationEvidenceRole;
}

const EVIDENCE_SLOTS: Array<{
  role: DeviationEvidenceRole;
  label: string;
  accept: string;
  hint: string;
}> = [
  {
    role: 'FIELD_PHOTO',
    label: 'Foto Kondisi Lapangan',
    accept: 'image/*',
    hint: 'Foto penyimpangan proses, kemasan, atau area produksi',
  },
  {
    role: 'CODING_OR_EQUIPMENT',
    label: 'Foto Batch / Mesin / Label',
    accept: 'image/*',
    hint: 'Nomor batch, parameter mesin, atau label bahan baku',
  },
  {
    role: 'SUPPORTING_DOC',
    label: 'Dokumen Pendukung',
    accept: 'image/*,application/pdf,.doc,.docx,.xls,.xlsx',
    hint: 'Logsheet suhu, catatan penimbangan, BMR, atau berita acara',
  },
];

export const DeviationCreateModal: React.FC<DeviationCreateModalProps> = ({
  isOpen,
  onClose,
  onCreated,
  currentUser,
}) => {
  useEscapeKey(onClose, isOpen);

  const [activeTab, setActiveTab] = useState<ModalTab>('info');
  const [numberPreview, setNumberPreview] = useState('Otomatis');
  const [incidentDate, setIncidentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<DeviationCategory>('PRODUCTION');
  const [severity, setSeverity] = useState<DeviationSeverity>('MINOR');
  const [targetDepartments, setTargetDepartments] = useState<string[]>(['production', 'quality']);
  const [batchNumber, setBatchNumber] = useState('');
  const [materialCode, setMaterialCode] = useState('');
  const [materialName, setMaterialName] = useState('');
  const [description, setDescription] = useState('');
  const [immediateAction, setImmediateAction] = useState('');

  // Catalog lookups
  const [catalogItems, setCatalogItems] = useState<DeviationMaterialOption[]>([]);
  const [batchOptions, setBatchOptions] = useState<DeviationBatchOption[]>([]);
  const [showBatchSuggest, setShowBatchSuggest] = useState(false);
  const [showItemSuggest, setShowItemSuggest] = useState(false);

  // Tab 2: Queued evidence for Google Drive
  const [queuedFiles, setQueuedFiles] = useState<QueuedFileItem[]>([]);

  // Submit state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgressText, setSubmitProgressText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('info');
    setIncidentDate(new Date().toISOString().slice(0, 10));
    setTitle('');
    setCategory('PRODUCTION');
    setSeverity('MINOR');
    setTargetDepartments(['production', 'quality', 'engineering']);
    setBatchNumber('');
    setMaterialCode('');
    setMaterialName('');
    setDescription('');
    setImmediateAction('');
    setQueuedFiles([]);
    setShowBatchSuggest(false);
    setShowItemSuggest(false);
    setErrorMsg(null);
    setSubmitProgressText('');

    deviationService
      .generateNextNumber()
      .then((n) => setNumberPreview(n))
      .catch(() => setNumberPreview('Otomatis'));

    deviationService
      .lookupDeviationCatalog()
      .then(({ items, batches }) => {
        setCatalogItems(items);
        setBatchOptions(batches);
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const handleCategoryChange = (cat: DeviationCategory) => {
    setCategory(cat);
    if (cat === 'MATERIAL') {
      setTargetDepartments(['warehouse', 'quality', 'rnd']);
    } else if (cat === 'PRODUCTION') {
      setTargetDepartments(['production', 'quality', 'engineering']);
    } else if (cat === 'EQUIPMENT') {
      setTargetDepartments(['engineering', 'production', 'quality']);
    } else {
      setTargetDepartments(['quality', 'production']);
    }
  };

  const toggleTargetDept = (dept: string) => {
    if (targetDepartments.includes(dept)) {
      if (targetDepartments.length > 1) {
        setTargetDepartments(targetDepartments.filter((d) => d !== dept));
      }
    } else {
      setTargetDepartments([...targetDepartments, dept]);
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

  const handlePickFiles = (role: DeviationEvidenceRole, e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const additions: QueuedFileItem[] = files.map((file, idx) => ({
      id: `qf-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      file,
      role,
    }));
    setQueuedFiles((prev) => [...prev, ...additions].slice(0, 12));
  };

  const handleRemoveQueuedFile = (id: string) => {
    setQueuedFiles((prev) => prev.filter((item) => item.id !== id));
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

    if (!title.trim() || !description.trim()) {
      setActiveTab('info');
      setErrorMsg('Judul dan uraian kronologi deviasi pada Tab 1 wajib diisi.');
      return;
    }

    setIsSubmitting(true);
    setSubmitProgressText('Menyimpan laporan deviasi ke Cloudflare D1...');

    try {
      const workflow = createDefaultDeviationWorkflow({
        incidentDate,
        immediateAction: immediateAction.trim(),
        category,
        severity,
        targetDepartments,
      });

      workflow.timeline = [
        {
          id: `evt-${Date.now()}`,
          timestamp: new Date().toISOString(),
          actorName: currentUser.name || 'Pelapor',
          actorNik: currentUser.nik || 'USER',
          actorDepartment: currentUser.department || 'production',
          actionTitle: 'Tahap 1 — Laporan Deviasi Dibuat',
          detail: `${title.trim()} (${DEVIATION_CATEGORY_LABELS[category]}, Risiko ${severity})`,
          stage: 'REPORTED',
        },
      ];

      let saved = await deviationService.saveDeviation({
        deviationNumber: numberPreview !== 'Otomatis' ? numberPreview : undefined,
        schemaVersion: 2,
        title: title.trim(),
        category,
        severity,
        department: currentUser.department || 'production',
        targetDepartments,
        batchNumber: batchNumber.trim() || undefined,
        materialCode: materialCode.trim() || undefined,
        materialName: materialName.trim() || undefined,
        description: description.trim(),
        initiatorName: currentUser.name || 'User Pelapor',
        initiatorNik: currentUser.nik || 'USER',
        status: 'DRAFT',
        impacts: [],
        capaActions: [],
        workflowData: workflow,
      });

      if (queuedFiles.length > 0) {
        const uploadedEvidence: DeviationEvidenceFile[] = [];
        for (let i = 0; i < queuedFiles.length; i++) {
          const item = queuedFiles[i];
          setSubmitProgressText(`Mengunggah bukti ke Google Drive (${i + 1}/${queuedFiles.length})...`);
          try {
            const res = await googleDriveService.uploadDeviationEvidenceFile(
              item.file,
              saved.deviationNumber,
              item.role,
              currentUser.name || 'User Pelapor'
            );
            uploadedEvidence.push({
              id: `ev-${Date.now()}-${i}`,
              role: item.role,
              fileId: res.fileId,
              fileName: res.fileName,
              mimeType: res.mimeType,
              previewUrl: res.previewUrl,
              webViewLink: res.webViewLink,
              uploadedAt: res.uploadedAt,
              uploadedBy: res.uploadedBy,
            });
          } catch (uploadErr: any) {
            console.warn('[DeviationCreateModal] Upload bukti gagal:', uploadErr);
          }
        }

        if (uploadedEvidence.length > 0) {
          setSubmitProgressText('Menyimpan tautan bukti Drive...');
          saved = await deviationService.updateWorkflowStep(
            saved,
            {
              workflowPatch: {
                evidenceFiles: uploadedEvidence,
              },
            },
            {
              actorName: currentUser.name || 'Pelapor',
              actorNik: currentUser.nik || 'USER',
              actorDepartment: currentUser.department || 'production',
              actionTitle: `${uploadedEvidence.length} Lampiran Bukti Diunggah ke Google Drive`,
              detail: uploadedEvidence.map((f) => f.fileName).join(', '),
              stage: 'REPORTED',
            }
          );
        }
      }

      onCreated(saved);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan laporan deviasi.');
    } finally {
      setIsSubmitting(false);
      setSubmitProgressText('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-3xl w-full overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Buat Laporan Deviasi Baru (Alur 6 Tahap)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                No. Draft: {numberPreview} · Pelapor: {currentUser.name} ({(currentUser.department || 'production').toUpperCase()})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 2-Tab Navigation */}
        <div className="px-6 pt-3 pb-0 border-b border-slate-200 bg-white flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('info')}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'info'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            1. Informasi Penyimpangan & Batch
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('evidence')}
            className={`px-3.5 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'evidence'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            2. Bukti & Lampiran Drive ({queuedFiles.length})
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-4 text-xs text-slate-800">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {activeTab === 'info' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">
                    Topik / Judul Penyimpangan <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Contoh: Suhu ruang mixing melebihi batas SOP saat produksi batch #24"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white focus:outline-hidden focus:ring-2 focus:ring-slate-900 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Tanggal Kejadian</label>
                  <input
                    type="date"
                    value={incidentDate}
                    onChange={(e) => setIncidentDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Kategori Masalah</label>
                  <select
                    value={category}
                    onChange={(e) => handleCategoryChange(e.target.value as DeviationCategory)}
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
                  <label className="block font-semibold text-slate-700 mb-1">Estimasi Tingkat Risiko</label>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as DeviationSeverity)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
                  >
                    <option value="MINOR">Minor (SLA 14 hari)</option>
                    <option value="MAJOR">Mayor (SLA 7 hari)</option>
                    <option value="CRITICAL">Kritis (SLA 3 hari)</option>
                  </select>
                </div>
              </div>

              {/* Objek Terdampak: Batch & Produk / Material */}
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
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Jelaskan apa yang terjadi, di mana, kapan terdeteksi, dan kondisi standar SOP yang terlewati..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Tindakan Pengamanan Awal di Lapangan (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={immediateAction}
                  onChange={(e) => setImmediateAction(e.target.value)}
                  placeholder="Contoh: Proses dihentikan sementara, material dipisahkan ke area hold, atau kalibrasi dicek ulang..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">
                  Departemen Peninjau Dampak (Minimal 1)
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
            </div>
          )}

          {activeTab === 'evidence' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-600">
                Foto kondisi lapangan, foto label/mesin, atau dokumen pendukung akan otomatis diunggah ke folder Google Drive{' '}
                <strong className="font-mono text-slate-900">Laporan Deviasi Mutu CPKB / {numberPreview}</strong> saat laporan disimpan.
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {EVIDENCE_SLOTS.map((slot) => (
                  <label
                    key={slot.role}
                    className="p-4 rounded-xl border border-dashed border-slate-300 hover:border-slate-500 hover:bg-slate-50 transition-colors cursor-pointer flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <Upload className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                        <span>{slot.label}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1">{slot.hint}</p>
                    </div>
                    <span className="text-[11px] font-semibold text-blue-700">Pilih File...</span>
                    <input
                      type="file"
                      multiple
                      accept={slot.accept}
                      onChange={(e) => handlePickFiles(slot.role, e)}
                      className="hidden"
                    />
                  </label>
                ))}
              </div>

              {queuedFiles.length > 0 ? (
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {queuedFiles.map((qf) => (
                    <div key={qf.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileImage className="w-4 h-4 text-slate-500 shrink-0" />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{qf.file.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {DEVIATION_EVIDENCE_ROLE_LABELS[qf.role]} · {Math.max(1, Math.round(qf.file.size / 1024))} KB
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveQueuedFile(qf.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-6 rounded-xl border border-slate-200 text-center text-slate-500">
                  Belum ada file dipilih. Langkah ini opsional — lampiran juga bisa ditambahkan nanti di Tahap 1.
                </div>
              )}
            </div>
          )}

          {/* Footer Controls */}
          <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {activeTab === 'evidence' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('info')}
                  disabled={isSubmitting}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Kembali ke Informasi</span>
                </button>
              )}
              {activeTab === 'info' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('evidence')}
                  disabled={isSubmitting}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>Lanjut ke Bukti Drive</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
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
                disabled={isSubmitting}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                <span>{isSubmitting ? submitProgressText || 'Menyimpan...' : 'Simpan Laporan Deviasi'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
