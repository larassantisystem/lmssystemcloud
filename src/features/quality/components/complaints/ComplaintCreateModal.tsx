import React, { useEffect, useState } from 'react';
import { X, Upload, Search, AlertTriangle, CheckCircle2, FileImage, Trash2, Loader2 } from 'lucide-react';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_SOURCE_LABELS,
  ComplaintSeverity,
  ComplaintSourceType,
  QualityComplaintRecord,
} from '../../types/complaintTypes';
import { BatchContextLookupItem, complaintService } from '../../services/complaintService';
import { googleDriveService } from '../../../../core/google/googleDriveService';

interface ComplaintCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: { name: string; nik: string; role: string; department?: string };
  onCreated: (created: QualityComplaintRecord) => void;
}

export const ComplaintCreateModal: React.FC<ComplaintCreateModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onCreated,
}) => {
  const [sourceType, setSourceType] = useState<ComplaintSourceType>('MAKLON_B2B');
  const [severity, setSeverity] = useState<ComplaintSeverity>('MAJOR');
  const [reporterName, setReporterName] = useState('');
  const [reporterContact, setReporterContact] = useState('');
  const [customerCompany, setCustomerCompany] = useState('');
  const [salesChannel, setSalesChannel] = useState('Maklon B2B Direct');
  const [productName, setProductName] = useState('');
  const [productCode, setProductCode] = useState('');
  const [productId, setProductId] = useState<string | undefined>(undefined);
  const [batchNumber, setBatchNumber] = useState('');
  const [affectedQty, setAffectedQty] = useState<number>(1);
  const [affectedUnit, setAffectedUnit] = useState('Pcs');
  const [complaintCategory, setComplaintCategory] = useState<string>(COMPLAINT_CATEGORIES[0]);
  const [complaintDescription, setComplaintDescription] = useState('');

  // Adverse Event / Cosmetovigilance (KTD CPKB)
  const [symptoms, setSymptoms] = useState('');
  const [onsetDuration, setOnsetDuration] = useState('');
  const [medicalAttentionRequired, setMedicalAttentionRequired] = useState(false);
  const [bpomCosmetovigilanceRequired, setBpomCosmetovigilanceRequired] = useState(true);
  const [bpomReportNumber, setBpomReportNumber] = useState('');

  // Batch Autocomplete
  const [batchOptions, setBatchOptions] = useState<BatchContextLookupItem[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [selectedBatchCtx, setSelectedBatchCtx] = useState<BatchContextLookupItem | null>(null);
  const [batchSearchOpen, setBatchSearchOpen] = useState(false);

  // Staged local evidence files uploaded to Drive upon creation
  const [queuedFiles, setQueuedFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitStageText, setSubmitStageText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    complaintService
      .lookupBatchCatalog()
      .then(({ batchOptions: opts, products: prods }) => {
        setBatchOptions(opts);
        setProducts(prods);
      })
      .catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    if (sourceType === 'ADVERSE_EVENT') {
      setSeverity('CRITICAL');
      setComplaintCategory('Reaksi Iritasi / Efek Samping Kulit (KTD)');
      setSalesChannel('Cosmetovigilance / Konsumen');
    } else if (sourceType === 'MAKLON_B2B') {
      setSalesChannel('Maklon B2B Direct');
    } else {
      setSalesChannel('Marketplace / Retail');
    }
  }, [sourceType]);

  if (!isOpen) return null;

  const filteredBatches = batchOptions
    .filter((b) => {
      const q = `${batchNumber} ${productName}`.trim().toLowerCase();
      if (!q) return true;
      return (
        b.batchNumber.toLowerCase().includes(q) ||
        b.productName.toLowerCase().includes(q) ||
        (b.productCode || '').toLowerCase().includes(q)
      );
    })
    .slice(0, 8);

  const handleSelectBatch = (ctx: BatchContextLookupItem) => {
    setBatchNumber(ctx.batchNumber);
    setProductName(ctx.productName);
    setProductCode(ctx.productCode || '');
    setProductId(ctx.productId);
    setSelectedBatchCtx(ctx);
    setBatchSearchOpen(false);
  };

  const handleFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setQueuedFiles((prev) => [...prev, ...files].slice(0, 8));
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!reporterName.trim() || !productName.trim() || !batchNumber.trim() || !complaintDescription.trim()) {
      setErrorMsg('Nama pelapor, nama produk, nomor batch, dan uraian keluhan wajib diisi.');
      return;
    }
    if (sourceType === 'ADVERSE_EVENT' && !symptoms.trim()) {
      setErrorMsg('Untuk laporan Efek Samping (KTD), gejala klinis wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      setSubmitStageText('Mendaftarkan tiket ke database ERP...');
      const created = await complaintService.createComplaint(
        {
          sourceType,
          severity,
          reporterName,
          reporterContact,
          customerCompany,
          salesChannel,
          productId,
          productCode,
          productName,
          batchNumber,
          affectedQty,
          affectedUnit,
          complaintCategory,
          complaintDescription,
          batchContext: selectedBatchCtx,
          adverseEvent:
            sourceType === 'ADVERSE_EVENT'
              ? {
                  symptoms,
                  onsetDuration: onsetDuration || '-',
                  medicalAttentionRequired,
                  bpomCosmetovigilanceRequired,
                  bpomReportNumber: bpomReportNumber || undefined,
                }
              : undefined,
        },
        currentUser
      );

      let finalRecord = created;
      if (queuedFiles.length > 0) {
        const uploadedList = [];
        for (let i = 0; i < queuedFiles.length; i++) {
          const f = queuedFiles[i];
          setSubmitStageText(`Mengunggah lampiran bukti (${i + 1}/${queuedFiles.length}) ke Google Drive...`);
          try {
            const uploaded = await googleDriveService.uploadComplaintEvidenceFile(
              f,
              created.complaintNumber,
              'CUSTOMER_PROOF',
              currentUser.name
            );
            uploadedList.push(uploaded);
          } catch (uploadErr: any) {
            console.warn('Upload evidence warning:', uploadErr);
          }
        }
        if (uploadedList.length > 0) {
          finalRecord = await complaintService.updateComplaint(
            created.id,
            { evidenceFiles: uploadedList },
            {
              actorName: currentUser.name,
              actorNik: currentUser.nik,
              actorDepartment: currentUser.department || 'sales',
              actionTitle: 'Lampiran Bukti Diunggah ke Google Drive',
              detail: `${uploadedList.length} file bukti pelanggan disimpan di folder Keluhan Pelanggan & Cosmetovigilance.`,
              stage: 'REGISTRATION',
            }
          );
        }
      }

      onCreated(finalRecord);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan registrasi keluhan.');
    } finally {
      setSubmitting(false);
      setSubmitStageText('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl shadow-xl overflow-hidden my-6">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h2 className="text-base font-bold text-slate-900">Registrasi Keluhan Pelanggan & KTD CPKB</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Input oleh Sales / QA dengan penelusuran otomatis Batch IPC, Retained Sample, dan Google Drive.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Jalur Keluhan */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-700 block">Jalur & Jenis Keluhan</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(['MAKLON_B2B', 'CONSUMER_RETAIL', 'ADVERSE_EVENT'] as ComplaintSourceType[]).map((st) => {
                const active = sourceType === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setSourceType(st)}
                    className={`text-left p-3 rounded-xl border text-xs transition-colors cursor-pointer ${
                      active
                        ? st === 'ADVERSE_EVENT'
                          ? 'bg-red-50 border-red-400 text-red-900 font-semibold'
                          : 'bg-slate-900 border-slate-900 text-white font-semibold'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <div className="whitespace-nowrap truncate">{COMPLAINT_SOURCE_LABELS[st]}</div>
                    <div className={`text-[11px] mt-0.5 ${active ? (st === 'ADVERSE_EVENT' ? 'text-red-700' : 'text-slate-300') : 'text-slate-500'}`}>
                      {st === 'MAKLON_B2B'
                        ? 'Klien brand / distributor B2B'
                        : st === 'CONSUMER_RETAIL'
                        ? 'Pembeli akhir / marketplace'
                        : 'Prioritas Kritis · SLA 24 Jam'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Batch & Produk Autocomplete */}
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">Penelusuran Produk & Nomor Batch</span>
              {selectedBatchCtx && (
                <span className="text-[11px] font-medium text-emerald-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Terhubung: {selectedBatchCtx.ipcNo || 'Batch ERP'}
                  {selectedBatchCtx.retainedSample ? ` · Rak ${selectedBatchCtx.retainedSample.rackNo}` : ''}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative space-y-1">
                <label className="text-xs font-medium text-slate-700 block">Nomor Batch Terdampak *</label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    value={batchNumber}
                    onFocus={() => setBatchSearchOpen(true)}
                    onChange={(e) => {
                      setBatchNumber(e.target.value);
                      setSelectedBatchCtx(null);
                      setBatchSearchOpen(true);
                    }}
                    placeholder="Ketik / pilih no. batch (mis. BTC-...)"
                    className="w-full pl-8 pr-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
                {batchSearchOpen && filteredBatches.length > 0 && (
                  <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-48 overflow-y-auto divide-y divide-slate-100">
                    {filteredBatches.map((item) => (
                      <button
                        key={`${item.batchNumber}-${item.ipcNo || ''}`}
                        type="button"
                        onClick={() => handleSelectBatch(item)}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 text-xs cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">{item.batchNumber}</span>
                          <span className="text-[11px] text-slate-500">{item.ipcNo || 'Batch'}</span>
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {item.productName}
                          {item.retainedSample ? ` · Retained: Rak ${item.retainedSample.rackNo}` : ''}
                        </div>
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setBatchSearchOpen(false)}
                      className="w-full text-center py-1.5 text-[11px] text-slate-500 hover:bg-slate-50 cursor-pointer"
                    >
                      Tutup saran batch
                    </button>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 block">Nama Produk *</label>
                <input
                  type="text"
                  required
                  list="complaint-product-list"
                  value={productName}
                  onChange={(e) => {
                    const val = e.target.value;
                    setProductName(val);
                    const match = products.find((p) => p.name.toLowerCase() === val.toLowerCase());
                    if (match) {
                      setProductCode(match.code);
                      setProductId(match.id);
                    }
                  }}
                  placeholder="Pilih atau ketik nama produk"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <datalist id="complaint-product-list">
                  {products.map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
                </datalist>
              </div>
            </div>
          </div>

          {/* Pelapor & Kuantitas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 block">Nama Pelapor / PIC Klien *</label>
              <input
                type="text"
                required
                value={reporterName}
                onChange={(e) => setReporterName(e.target.value)}
                placeholder="Contoh: Ibu Rina / Tim QC Brand X"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 block">Perusahaan / Brand / Toko</label>
              <input
                type="text"
                value={customerCompany}
                onChange={(e) => setCustomerCompany(e.target.value)}
                placeholder="Contoh: PT Glow Cantik Nusantara / Shopee"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 block">Kontak Pelapor (WhatsApp / Email)</label>
              <input
                type="text"
                value={reporterContact}
                onChange={(e) => setReporterContact(e.target.value)}
                placeholder="0812xxxx / email@domain.com"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-1 space-y-1">
                <label className="text-xs font-medium text-slate-700 block">Jumlah</label>
                <input
                  type="number"
                  min={1}
                  value={affectedQty}
                  onChange={(e) => setAffectedQty(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <div className="col-span-1 space-y-1">
                <label className="text-xs font-medium text-slate-700 block">Satuan</label>
                <input
                  type="text"
                  value={affectedUnit}
                  onChange={(e) => setAffectedUnit(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <div className="col-span-1 space-y-1">
                <label className="text-xs font-medium text-slate-700 block">Prioritas</label>
                <select
                  value={severity}
                  disabled={sourceType === 'ADVERSE_EVENT'}
                  onChange={(e) => setSeverity(e.target.value as ComplaintSeverity)}
                  className="w-full px-2 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 disabled:bg-red-50 disabled:text-red-800"
                >
                  <option value="MINOR">Minor (7 Hari)</option>
                  <option value="MAJOR">Major (3 Hari)</option>
                  <option value="CRITICAL">Critical (24 Jam)</option>
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 block">Kategori Keluhan</label>
              <select
                value={complaintCategory}
                onChange={(e) => setComplaintCategory(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              >
                {COMPLAINT_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-700 block">Kanal Penjualan / Sumber</label>
              <input
                type="text"
                value={salesChannel}
                onChange={(e) => setSalesChannel(e.target.value)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>

          {/* KTD / Cosmetovigilance section */}
          {sourceType === 'ADVERSE_EVENT' && (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-3">
              <div className="text-xs font-bold text-red-900">
                Data Kejadian Tidak Diinginkan (Cosmetovigilance CPKB)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-red-900 block">Gejala / Reaksi Klinis *</label>
                  <input
                    type="text"
                    required
                    value={symptoms}
                    onChange={(e) => setSymptoms(e.target.value)}
                    placeholder="Contoh: Kemerahan, rasa perih, ruam di pipi"
                    className="w-full px-3 py-2 text-xs bg-white border border-red-200 rounded-lg"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-red-900 block">Durasi Pemakaian hingga Timbul Gejala</label>
                  <input
                    type="text"
                    value={onsetDuration}
                    onChange={(e) => setOnsetDuration(e.target.value)}
                    placeholder="Contoh: 2 jam setelah aplikasi pertama"
                    className="w-full px-3 py-2 text-xs bg-white border border-red-200 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-5 pt-1 text-xs text-red-900">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={medicalAttentionRequired}
                    onChange={(e) => setMedicalAttentionRequired(e.target.checked)}
                    className="rounded border-red-300"
                  />
                  <span>Memerlukan penanganan medis / dokter</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bpomCosmetovigilanceRequired}
                    onChange={(e) => setBpomCosmetovigilanceRequired(e.target.checked)}
                    className="rounded border-red-300"
                  />
                  <span>Wajib evaluasi pelaporan Cosmetovigilance BPOM</span>
                </label>
              </div>
              {bpomCosmetovigilanceRequired && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-red-900 block">Nomor Referensi Laporan BPOM (Jika Sudah Ada)</label>
                  <input
                    type="text"
                    value={bpomReportNumber}
                    onChange={(e) => setBpomReportNumber(e.target.value)}
                    placeholder="Opsional, bisa diisi setelah evaluasi QA"
                    className="w-full px-3 py-2 text-xs bg-white border border-red-200 rounded-lg"
                  />
                </div>
              )}
            </div>
          )}

          {/* Deskripsi Keluhan */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-700 block">Rincian Keluhan / Kronologi Pelapor *</label>
            <textarea
              required
              rows={3}
              value={complaintDescription}
              onChange={(e) => setComplaintDescription(e.target.value)}
              placeholder="Jelaskan kondisi produk, keluhan pelanggan, nomor SO/pengiriman, dan permintaan awal klien..."
              className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          {/* Lampiran Foto / Video ke Google Drive */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">
                Lampiran Bukti Foto / Dokumen (Otomatis ke Google Drive)
              </label>
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                <span>Pilih File Bukti</span>
                <input
                  type="file"
                  multiple
                  accept="image/*,application/pdf,video/*"
                  onChange={handleFilePick}
                  className="hidden"
                />
              </label>
            </div>

            {queuedFiles.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {queuedFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileImage className="w-4 h-4 text-slate-500 shrink-0" />
                      <span className="truncate text-slate-700">{file.name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setQueuedFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-red-600 p-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{submitting ? submitStageText || 'Menyimpan...' : 'Daftarkan Keluhan'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
