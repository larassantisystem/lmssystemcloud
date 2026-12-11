import React, { useEffect, useState } from 'react';
import {
  X,
  Upload,
  Search,
  AlertTriangle,
  CheckCircle2,
  FileImage,
  Trash2,
  Loader2,
  Plus,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_CHANNEL_LABELS,
  COMPLAINT_CUSTOMER_TYPE_LABELS,
  COMPLAINT_EVIDENCE_ROLE_LABELS,
  COMPLAINT_MONTH_OPTIONS,
  ComplaintBatchItem,
  ComplaintChannel,
  ComplaintCustomerType,
  ComplaintEvidenceFile,
  ComplaintEvidenceRole,
  QualityComplaintRecord,
  toMonthDayString,
} from '../../types/complaintTypes';
import { BatchContextLookupItem, complaintService } from '../../services/complaintService';
import { googleDriveService } from '../../../../core/google/googleDriveService';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';

interface ComplaintCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: { name: string; nik: string; role: string; department?: string };
  onCreated: (created: QualityComplaintRecord) => void;
}

type ModalTab = 'customer' | 'product' | 'evidence';

interface QueuedEvidenceItem {
  id: string;
  file: File;
  role: ComplaintEvidenceRole;
}

const EVIDENCE_UPLOAD_ROLES: Array<{
  role: ComplaintEvidenceRole;
  label: string;
  accept: string;
  hint: string;
}> = [
  { role: 'PRODUCT_PHOTO', label: 'Foto Produk', accept: 'image/*', hint: 'Kondisi tekstur, warna, atau cacat produk' },
  { role: 'VIDEO', label: 'Video', accept: 'video/*', hint: 'Rekaman kondisi produk / kebocoran' },
  { role: 'PACKAGING_PHOTO', label: 'Foto Kemasan', accept: 'image/*', hint: 'Kemasan primer/sekunder/segel' },
  { role: 'CODING_PHOTO', label: 'Foto Coding', accept: 'image/*', hint: 'Nomor batch & expired date tercetak' },
  { role: 'SUPPORTING_DOC', label: 'Dokumen Pendukung', accept: 'image/*,application/pdf,.doc,.docx,.xls,.xlsx', hint: 'Surat jalan, invoice, laporan distributor, dll' },
];

const createEmptyBatchRow = (): ComplaintBatchItem => ({
  id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  batchNumber: '',
  expiredDate: '',
});

export const ComplaintCreateModal: React.FC<ComplaintCreateModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onCreated,
}) => {
  useEscapeKey(onClose, isOpen);

  const [activeTab, setActiveTab] = useState<ModalTab>('customer');

  // Tab 1 – Informasi Pelanggan
  const [complaintNumberPreview, setComplaintNumberPreview] = useState('Otomatis');
  const [receivedDate, setReceivedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [customerName, setCustomerName] = useState('');
  const [customerType, setCustomerType] = useState<ComplaintCustomerType>('DISTRIBUTOR');
  const [contactPerson, setContactPerson] = useState('');
  const [phoneOrEmail, setPhoneOrEmail] = useState('');
  const [complaintChannel, setComplaintChannel] = useState<ComplaintChannel>('WHATSAPP');

  // Tab 2 – Informasi Produk & Multi-Batch
  const [productId, setProductId] = useState<string | undefined>(undefined);
  const [productCode, setProductCode] = useState('');
  const [productName, setProductName] = useState('');
  const [affectedBatches, setAffectedBatches] = useState<ComplaintBatchItem[]>([createEmptyBatchRow()]);
  const [activeBatchSuggestRowId, setActiveBatchSuggestRowId] = useState<string | null>(null);
  const [complaintCategory, setComplaintCategory] = useState<string>(COMPLAINT_CATEGORIES[0]);
  const [complaintDescription, setComplaintDescription] = useState('');

  // Adverse Event / KTD details when KTD category selected
  const [symptoms, setSymptoms] = useState('');
  const [onsetDuration, setOnsetDuration] = useState('');
  const [medicalAttentionRequired, setMedicalAttentionRequired] = useState(false);
  const [bpomCosmetovigilanceRequired, setBpomCosmetovigilanceRequired] = useState(true);

  // Tab 3 – Bukti Keluhan & Sampel Fisik
  const [queuedEvidence, setQueuedEvidence] = useState<QueuedEvidenceItem[]>([]);
  const [physicalSampleReceived, setPhysicalSampleReceived] = useState(false);
  const [physicalSampleReceivedDate, setPhysicalSampleReceivedDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [physicalSampleCondition, setPhysicalSampleCondition] = useState('');

  // Catalog lookups
  const [batchOptions, setBatchOptions] = useState<BatchContextLookupItem[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [customerSuggestions, setCustomerSuggestions] = useState<string[]>([]);
  const [matchedBatchContexts, setMatchedBatchContexts] = useState<Record<string, BatchContextLookupItem>>({});

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [submitStageText, setSubmitStageText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab('customer');
    setReceivedDate(new Date().toISOString().slice(0, 10));
    setCustomerName('');
    setCustomerType('DISTRIBUTOR');
    setContactPerson('');
    setPhoneOrEmail('');
    setComplaintChannel('WHATSAPP');
    setProductId(undefined);
    setProductCode('');
    setProductName('');
    setAffectedBatches([createEmptyBatchRow()]);
    setComplaintCategory(COMPLAINT_CATEGORIES[0]);
    setComplaintDescription('');
    setSymptoms('');
    setOnsetDuration('');
    setMedicalAttentionRequired(false);
    setQueuedEvidence([]);
    setPhysicalSampleReceived(false);
    setPhysicalSampleReceivedDate(new Date().toISOString().slice(0, 10));
    setPhysicalSampleCondition('');
    setMatchedBatchContexts({});
    setErrorMsg(null);

    complaintService
      .generateNextNumber()
      .then((num) => setComplaintNumberPreview(num))
      .catch(() => setComplaintNumberPreview('Otomatis'));

    complaintService
      .lookupCatalogData()
      .then(({ batchOptions: opts, products: prods, customerSuggestions: custs }) => {
        setBatchOptions(opts);
        setProducts(prods);
        setCustomerSuggestions(custs);
      })
      .catch(() => {});
  }, [isOpen]);

  if (!isOpen) return null;

  const isAdverseCategory = complaintCategory === 'Keamanan';

  const handleProductSelect = (selectedIdOrName: string) => {
    const match = products.find(
      (p) => p.id === selectedIdOrName || p.name === selectedIdOrName
    );
    if (match) {
      setProductId(match.id);
      setProductName(match.name);
      setProductCode(match.code || '');
    } else {
      setProductId(undefined);
      setProductName(selectedIdOrName);
      setProductCode('');
    }
  };

  const updateBatchRow = (rowId: string, patch: Partial<ComplaintBatchItem>) => {
    setAffectedBatches((prev) =>
      prev.map((row) => (row.id === rowId ? { ...row, ...patch } : row))
    );
  };

  const addBatchRow = () => {
    setAffectedBatches((prev) => [...prev, createEmptyBatchRow()]);
  };

  const removeBatchRow = (rowId: string) => {
    setAffectedBatches((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== rowId) : prev));
  };

  const handleSelectBatchContext = (rowId: string, ctx: BatchContextLookupItem) => {
    updateBatchRow(rowId, {
      batchNumber: ctx.batchNumber,
      expiredDate: ctx.retainedSample?.expiryDate
        ? toMonthDayString(String(ctx.retainedSample.expiryDate))
        : undefined,
      linkedIpcNo: ctx.ipcNo,
      linkedIpcStatus: ctx.ipcStatus,
      linkedRetainedRack: ctx.retainedSample?.rackNo,
      linkedRetainedStatus: ctx.retainedSample?.status,
    });
    setMatchedBatchContexts((prev) => ({ ...prev, [rowId]: ctx }));
    if (!productName && ctx.productName) {
      const prodMatch = products.find(
        (p) => p.name.toLowerCase() === ctx.productName.toLowerCase() || (ctx.productCode && p.code === ctx.productCode)
      );
      if (prodMatch) {
        setProductId(prodMatch.id);
        setProductName(prodMatch.name);
        setProductCode(prodMatch.code);
      } else {
        setProductName(ctx.productName);
        setProductCode(ctx.productCode || '');
      }
    }
    setActiveBatchSuggestRowId(null);
  };

  const handlePickEvidence = (role: ComplaintEvidenceRole, e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const additions: QueuedEvidenceItem[] = files.map((file, idx) => ({
      id: `q-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      file,
      role,
    }));
    setQueuedEvidence((prev) => [...prev, ...additions].slice(0, 15));
  };

  const handleRemoveQueuedEvidence = (id: string) => {
    setQueuedEvidence((prev) => prev.filter((item) => item.id !== id));
  };

  const validateAndSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!customerName.trim() || !contactPerson.trim()) {
      setActiveTab('customer');
      setErrorMsg('Nama pelanggan dan Contact Person pada Tab 1 wajib diisi.');
      return;
    }

    const normalizedBatches = affectedBatches
      .map((b) => ({
        ...b,
        batchNumber: (b.batchNumber || '').trim(),
        expiredDate: toMonthDayString(b.expiredDate) || undefined,
      }))
      .filter((b) => Boolean(b.batchNumber || b.expiredDate));

    if (!productName.trim() || !complaintDescription.trim()) {
      setActiveTab('product');
      setErrorMsg('Nama produk dan uraian keluhan pada Tab 2 wajib diisi.');
      return;
    }

    setSubmitting(true);
    try {
      setSubmitStageText('Menyimpan registrasi keluhan (Step 1)...');
      const contexts = normalizedBatches
        .map((b) => matchedBatchContexts[b.id])
        .filter(Boolean);

      const hasAdverseDetails =
        isAdverseCategory &&
        Boolean(symptoms.trim() || onsetDuration.trim() || medicalAttentionRequired);

      const created = await complaintService.createComplaint(
        {
          complaintNumber: complaintNumberPreview !== 'Otomatis' ? complaintNumberPreview : undefined,
          receivedDate,
          customerName,
          customerType,
          contactPerson,
          phoneOrEmail,
          complaintChannel,
          productId,
          productCode,
          productName,
          affectedBatches: normalizedBatches,
          complaintCategory,
          complaintDescription,
          physicalSampleReceived,
          physicalSampleReceivedDate: physicalSampleReceived ? physicalSampleReceivedDate : undefined,
          physicalSampleCondition: physicalSampleReceived ? physicalSampleCondition : undefined,
          batchContexts: contexts,
          adverseEvent: hasAdverseDetails
            ? {
                symptoms: symptoms.trim(),
                onsetDuration: onsetDuration.trim() || '-',
                medicalAttentionRequired,
                bpomCosmetovigilanceRequired,
              }
            : undefined,
        },
        currentUser
      );

      let finalRecord = created;
      if (queuedEvidence.length > 0) {
        const uploadedList: ComplaintEvidenceFile[] = [];
        let uploadFailedCount = 0;

        for (let i = 0; i < queuedEvidence.length; i++) {
          const item = queuedEvidence[i];
          setSubmitStageText(
            `Mengunggah ${COMPLAINT_EVIDENCE_ROLE_LABELS[item.role]} (${i + 1}/${queuedEvidence.length}) ke Google Drive...`
          );
          try {
            const uploaded = await googleDriveService.uploadComplaintEvidenceFile(
              item.file,
              created.complaintNumber,
              item.role,
              currentUser.name
            );
            uploadedList.push({
              ...uploaded,
              evidenceRole: item.role,
            });
          } catch (uploadErr) {
            uploadFailedCount++;
            console.warn('Upload evidence warning:', uploadErr);
          }
        }

        if (uploadedList.length > 0 || uploadFailedCount > 0) {
          finalRecord = await complaintService.updateComplaint(
            created.id,
            { evidenceFiles: uploadedList },
            {
              actorName: currentUser.name,
              actorNik: currentUser.nik,
              actorDepartment: currentUser.department || 'sales',
              actionTitle:
                uploadedList.length > 0
                  ? 'Bukti Keluhan Diunggah ke Google Drive'
                  : 'Catatan Unggah Bukti Keluhan',
              detail:
                uploadFailedCount > 0
                  ? `${uploadedList.length} bukti berhasil diunggah; ${uploadFailedCount} file gagal diunggah (dapat diunggah ulang pada Step 1/Step 5).`
                  : `${uploadedList.length} bukti keluhan disimpan ke folder Google Drive.`,
              stage: 'NEW_COMPLAINT',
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

  const tab1Ready = Boolean(customerName.trim() && contactPerson.trim());
  const tab2Ready = Boolean(productName.trim() && complaintDescription.trim());

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl shadow-xl overflow-hidden my-6">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-slate-50">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              New Complaint — Registrasi Keluhan Baru
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Input oleh Sales / Customer Service / QA · Mendukung multi-batch & klasifikasi bukti lengkap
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

        {/* 3-Tab Switcher */}
        <div className="px-6 pt-4 border-b border-slate-200 bg-white">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            <button
              type="button"
              onClick={() => setActiveTab('customer')}
              className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                activeTab === 'customer'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>1. Informasi Pelanggan</span>
              {tab1Ready && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('product')}
              className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                activeTab === 'product'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>2. Informasi Produk</span>
              {tab2Ready && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('evidence')}
              className={`flex-1 px-3 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap flex items-center justify-center gap-1.5 ${
                activeTab === 'evidence'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span>3. Bukti Keluhan ({queuedEvidence.length} File)</span>
            </button>
          </div>
          <div className="h-3" />
        </div>

        <form onSubmit={validateAndSubmit} className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* TAB 1: INFORMASI PELANGGAN */}
          {activeTab === 'customer' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Complaint Number (Otomatis)</label>
                  <input
                    type="text"
                    readOnly
                    value={complaintNumberPreview}
                    className="w-full px-3 py-2 text-xs font-mono font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Date Received *</label>
                  <input
                    type="date"
                    required
                    value={receivedDate}
                    onChange={(e) => setReceivedDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Customer Name *</label>
                  <input
                    type="text"
                    required
                    list="complaint-customer-suggestions"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Pilih atau ketik nama pelanggan / brand / toko"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <datalist id="complaint-customer-suggestions">
                    {customerSuggestions.map((cust) => (
                      <option key={cust} value={cust} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Customer Type *</label>
                  <select
                    value={customerType}
                    onChange={(e) => setCustomerType(e.target.value as ComplaintCustomerType)}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  >
                    {(Object.keys(COMPLAINT_CUSTOMER_TYPE_LABELS) as ComplaintCustomerType[]).map((ct) => (
                      <option key={ct} value={ct}>
                        {COMPLAINT_CUSTOMER_TYPE_LABELS[ct]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Contact Person *</label>
                  <input
                    type="text"
                    required
                    value={contactPerson}
                    onChange={(e) => setContactPerson(e.target.value)}
                    placeholder="Nama PIC pelapor / konsumen"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Phone / Email</label>
                  <input
                    type="text"
                    value={phoneOrEmail}
                    onChange={(e) => setPhoneOrEmail(e.target.value)}
                    placeholder="0812xxxx / email@perusahaan.com"
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 block">Complaint Channel *</label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {(Object.keys(COMPLAINT_CHANNEL_LABELS) as ComplaintChannel[]).map((ch) => {
                    const active = complaintChannel === ch;
                    return (
                      <button
                        key={ch}
                        type="button"
                        onClick={() => setComplaintChannel(ch)}
                        className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {COMPLAINT_CHANNEL_LABELS[ch]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: INFORMASI PRODUK (MULTI-BATCH) */}
          {activeTab === 'product' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Product Name (Master Produk) *</label>
                  <select
                    value={productId || (products.some((p) => p.name === productName) ? productName : '__CUSTOM__')}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__CUSTOM__') {
                        setProductId(undefined);
                        return;
                      }
                      handleProductSelect(val);
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                  >
                    <option value="">-- Pilih Produk dari Master Produk --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.code ? `(${p.code})` : ''}
                      </option>
                    ))}
                    <option value="__CUSTOM__">Lainnya / Input Manual</option>
                  </select>
                  {(!productId && !products.some((p) => p.id === productId)) && (
                    <input
                      type="text"
                      value={productName}
                      onChange={(e) => setProductName(e.target.value)}
                      placeholder="Atau ketik nama produk secara manual..."
                      className="mt-1.5 w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 block">Product Code (Otomatis)</label>
                  <input
                    type="text"
                    value={productCode}
                    onChange={(e) => setProductCode(e.target.value)}
                    placeholder="Auto dari master"
                    className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800"
                  />
                </div>
              </div>

              {/* Multi-batch container (Batch & Expired Date opsional) */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900">
                      Informasi Batch &amp; Expired Date (Opsional)
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Isi nomor batch dan/atau expired date (bulan &amp; tanggal) jika tersedia; keduanya tidak wajib diisi.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={addBatchRow}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Batch</span>
                  </button>
                </div>

                <div className="space-y-3">
                  {affectedBatches.map((batchRow, idx) => {
                    const q = (batchRow.batchNumber || '').trim().toLowerCase();
                    const suggestions = batchOptions
                      .filter((opt) =>
                        !q
                          ? true
                          : opt.batchNumber.toLowerCase().includes(q) ||
                            opt.productName.toLowerCase().includes(q)
                      )
                      .slice(0, 6);

                    const rawExp = batchRow.expiredDate || '';
                    const expMatch = rawExp.match(/^(\d{2})?-(\d{2})?$/);
                    const expMonth = expMatch ? expMatch[1] || '' : '';
                    const expDay = expMatch ? expMatch[2] || '' : '';
                    const maxDaysForMonth =
                      expMonth === '02'
                        ? 29
                        : ['04', '06', '09', '11'].includes(expMonth)
                        ? 30
                        : 31;

                    return (
                      <div
                        key={batchRow.id}
                        className="p-3 rounded-xl bg-white border border-slate-200 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-slate-700 font-mono">
                            Batch #{idx + 1}
                            {batchRow.linkedIpcNo ? ` · IPC ${batchRow.linkedIpcNo}` : ''}
                            {batchRow.linkedRetainedRack ? ` · Retained Rak ${batchRow.linkedRetainedRack}` : ''}
                          </span>
                          {affectedBatches.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeBatchRow(batchRow.id)}
                              className="text-xs text-red-600 hover:text-red-800 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Hapus</span>
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="relative space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 block">
                              Batch Number (Opsional)
                            </label>
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                              <input
                                type="text"
                                value={batchRow.batchNumber || ''}
                                onFocus={() => setActiveBatchSuggestRowId(batchRow.id)}
                                onChange={(e) => {
                                  updateBatchRow(batchRow.id, { batchNumber: e.target.value });
                                  setActiveBatchSuggestRowId(batchRow.id);
                                }}
                                placeholder="No. Batch (jika ada)"
                                className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                              />
                            </div>

                            {activeBatchSuggestRowId === batchRow.id && suggestions.length > 0 && (
                              <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-44 overflow-y-auto divide-y divide-slate-100">
                                {suggestions.map((opt) => (
                                  <button
                                    key={`${opt.batchNumber}-${opt.ipcNo || ''}`}
                                    type="button"
                                    onClick={() => handleSelectBatchContext(batchRow.id, opt)}
                                    className="w-full text-left px-3 py-2 hover:bg-slate-50 text-xs cursor-pointer"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-mono font-semibold text-slate-900">{opt.batchNumber}</span>
                                      <span className="text-[11px] text-slate-500">{opt.ipcNo || 'Batch'}</span>
                                    </div>
                                    <div className="text-[11px] text-slate-600 truncate">
                                      {opt.productName}
                                      {opt.retainedSample ? ` · Rak ${opt.retainedSample.rackNo}` : ''}
                                    </div>
                                  </button>
                                ))}
                                <button
                                  type="button"
                                  onClick={() => setActiveBatchSuggestRowId(null)}
                                  className="w-full text-center py-1 text-[11px] text-slate-500 hover:bg-slate-50 cursor-pointer"
                                >
                                  Tutup saran
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="space-y-1">
                            <label className="text-[11px] font-medium text-slate-600 block">
                              Expired Date — Bulan &amp; Tanggal (Opsional)
                            </label>
                            <div className="grid grid-cols-2 gap-2">
                              <select
                                value={expMonth}
                                onChange={(e) => {
                                  const nextMonth = e.target.value;
                                  if (!nextMonth && !expDay) {
                                    updateBatchRow(batchRow.id, { expiredDate: '' });
                                    return;
                                  }
                                  const nextMax =
                                    nextMonth === '02'
                                      ? 29
                                      : ['04', '06', '09', '11'].includes(nextMonth)
                                      ? 30
                                      : 31;
                                  const clampedDay =
                                    expDay && parseInt(expDay, 10) > nextMax
                                      ? String(nextMax).padStart(2, '0')
                                      : expDay;
                                  updateBatchRow(batchRow.id, {
                                    expiredDate: `${nextMonth}-${clampedDay}`,
                                  });
                                }}
                                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                              >
                                <option value="">-- Bulan --</option>
                                {COMPLAINT_MONTH_OPTIONS.map((m) => (
                                  <option key={m.value} value={m.value}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>

                              <select
                                value={expDay}
                                onChange={(e) => {
                                  const nextDay = e.target.value;
                                  if (!expMonth && !nextDay) {
                                    updateBatchRow(batchRow.id, { expiredDate: '' });
                                    return;
                                  }
                                  updateBatchRow(batchRow.id, {
                                    expiredDate: `${expMonth}-${nextDay}`,
                                  });
                                }}
                                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                              >
                                <option value="">-- Tanggal --</option>
                                {Array.from({ length: maxDaysForMonth }, (_, i) =>
                                  String(i + 1).padStart(2, '0')
                                ).map((d) => (
                                  <option key={d} value={d}>
                                    {d}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 block">Complaint Category *</label>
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

              {isAdverseCategory && (
                <div className="p-4 rounded-xl bg-red-50 border border-red-200 space-y-3">
                  <div className="text-xs font-bold text-red-900">
                    Detail Kejadian Tidak Diinginkan / Keamanan (Opsional — isi jika terkait KTD CPKB)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-red-900 block">Gejala Klinis (Opsional)</label>
                      <input
                        type="text"
                        value={symptoms}
                        onChange={(e) => setSymptoms(e.target.value)}
                        placeholder="Contoh: Kemerahan, perih, bengkak"
                        className="w-full px-3 py-2 text-xs bg-white border border-red-200 rounded-lg"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-xs font-medium text-red-900 block">Durasi Pemakaian hingga Gejala</label>
                      <input
                        type="text"
                        value={onsetDuration}
                        onChange={(e) => setOnsetDuration(e.target.value)}
                        placeholder="Contoh: 2 jam setelah aplikasi"
                        className="w-full px-3 py-2 text-xs bg-white border border-red-200 rounded-lg"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-red-900">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={medicalAttentionRequired}
                        onChange={(e) => setMedicalAttentionRequired(e.target.checked)}
                      />
                      <span>Memerlukan penanganan medis</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bpomCosmetovigilanceRequired}
                        onChange={(e) => setBpomCosmetovigilanceRequired(e.target.checked)}
                      />
                      <span>Wajib evaluasi pelaporan BPOM</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 block">Complaint Description *</label>
                <textarea
                  rows={3}
                  value={complaintDescription}
                  onChange={(e) => setComplaintDescription(e.target.value)}
                  placeholder="Jelaskan kronologi keluhan, kondisi penyimpanan pelanggan, nomor DO/SO, serta permintaan awal pelanggan..."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>
          )}

          {/* TAB 3: BUKTI KELUHAN */}
          {activeTab === 'evidence' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {EVIDENCE_UPLOAD_ROLES.map((slot) => {
                  const filesForSlot = queuedEvidence.filter((q) => q.role === slot.role);
                  return (
                    <div
                      key={slot.role}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col justify-between gap-2.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">{slot.label}</span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500">
                            {filesForSlot.length} file
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">{slot.hint}</p>
                      </div>

                      <label className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                        <Upload className="w-3.5 h-3.5" />
                        <span>Pilih {slot.label}</span>
                        <input
                          type="file"
                          multiple
                          accept={slot.accept}
                          onChange={(e) => handlePickEvidence(slot.role, e)}
                          className="hidden"
                        />
                      </label>
                    </div>
                  );
                })}
              </div>

              {queuedEvidence.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-800">
                    File Siap Diunggah ke Google Drive ({queuedEvidence.length})
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {queuedEvidence.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileImage className="w-4 h-4 text-slate-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-slate-800">{item.file.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {COMPLAINT_EVIDENCE_ROLE_LABELS[item.role]}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveQueuedEvidence(item.id)}
                          className="text-slate-400 hover:text-red-600 p-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Sampel fisik diterima atau tidak */}
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-3">
                <div className="text-xs font-semibold text-slate-900">
                  Status Penerimaan Sampel Fisik Keluhan
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-600 block">
                      Sampel Fisik Diterima?
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPhysicalSampleReceived(true)}
                        className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                          physicalSampleReceived
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        Ya, Diterima
                      </button>
                      <button
                        type="button"
                        onClick={() => setPhysicalSampleReceived(false)}
                        className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium border cursor-pointer ${
                          !physicalSampleReceived
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        Tidak / Belum
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-600 block">
                      Tanggal Penerimaan Sampel
                    </label>
                    <input
                      type="date"
                      disabled={!physicalSampleReceived}
                      value={physicalSampleReceived ? physicalSampleReceivedDate : ''}
                      onChange={(e) => setPhysicalSampleReceivedDate(e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-slate-600 block">
                      Kondisi Sampel Fisik (Opsional)
                    </label>
                    <input
                      type="text"
                      disabled={!physicalSampleReceived}
                      value={physicalSampleCondition}
                      onChange={(e) => setPhysicalSampleCondition(e.target.value)}
                      placeholder="Mis. 2 botol segel terbuka, bocor"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Footer Navigation */}
          <div className="flex items-center justify-between gap-2.5 pt-4 border-t border-slate-200">
            <div className="flex items-center gap-2">
              {activeTab !== 'customer' && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    setActiveTab(activeTab === 'evidence' ? 'product' : 'customer')
                  }
                  className="px-3.5 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Sebelumnya</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>

              {activeTab !== 'evidence' ? (
                <button
                  type="button"
                  onClick={() =>
                    setActiveTab(activeTab === 'customer' ? 'product' : 'evidence')
                  }
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <span>Lanjut</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{submitting ? submitStageText || 'Menyimpan...' : 'Simpan & Daftarkan Keluhan'}</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
