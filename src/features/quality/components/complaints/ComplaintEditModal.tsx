import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Loader2,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  COMPLAINT_CATEGORIES,
  COMPLAINT_CHANNEL_LABELS,
  COMPLAINT_CUSTOMER_TYPE_LABELS,
  COMPLAINT_MONTH_OPTIONS,
  COMPLAINT_SEVERITY_LABELS,
  ComplaintBatchItem,
  ComplaintChannel,
  ComplaintCustomerType,
  ComplaintSeverity,
  ComplaintSourceType,
  QualityComplaintRecord,
  toMonthDayString,
} from '../../types/complaintTypes';
import { isSupervisorOrAboveRole } from '../../types/deviationTypes';
import { BatchContextLookupItem, complaintService } from '../../services/complaintService';
import { useEscapeKey } from '../../../../core/utils/useEscapeKey';

interface ComplaintEditModalProps {
  isOpen: boolean;
  complaint: QualityComplaintRecord | null;
  onClose: () => void;
  onSaved: (updated: QualityComplaintRecord) => void;
  currentUser: { name: string; nik: string; role: string; department?: string };
}

const createEmptyBatchRow = (): ComplaintBatchItem => ({
  id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  batchNumber: '',
  expiredDate: '',
});

export const ComplaintEditModal: React.FC<ComplaintEditModalProps> = ({
  isOpen,
  complaint,
  onClose,
  onSaved,
  currentUser,
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  useEscapeKey(() => {
    if (!isSubmitting) onClose();
  }, isOpen && Boolean(complaint));

  const [receivedDate, setReceivedDate] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerType, setCustomerType] = useState<ComplaintCustomerType>('DISTRIBUTOR');
  const [contactPerson, setContactPerson] = useState('');
  const [phoneOrEmail, setPhoneOrEmail] = useState('');
  const [complaintChannel, setComplaintChannel] = useState<ComplaintChannel>('WHATSAPP');

  const [productId, setProductId] = useState<string | undefined>(undefined);
  const [productCode, setProductCode] = useState('');
  const [productName, setProductName] = useState('');
  const [affectedBatches, setAffectedBatches] = useState<ComplaintBatchItem[]>([createEmptyBatchRow()]);
  const [activeBatchSuggestRowId, setActiveBatchSuggestRowId] = useState<string | null>(null);
  const [complaintCategory, setComplaintCategory] = useState<string>(COMPLAINT_CATEGORIES[0]);
  const [severity, setSeverity] = useState<ComplaintSeverity>('MAJOR');
  const [complaintDescription, setComplaintDescription] = useState('');

  // Adverse event (KTD)
  const [symptoms, setSymptoms] = useState('');
  const [onsetDuration, setOnsetDuration] = useState('');
  const [medicalAttentionRequired, setMedicalAttentionRequired] = useState(false);
  const [bpomCosmetovigilanceRequired, setBpomCosmetovigilanceRequired] = useState(true);

  // Physical sample
  const [physicalSampleReceived, setPhysicalSampleReceived] = useState(false);
  const [physicalSampleReceivedDate, setPhysicalSampleReceivedDate] = useState('');
  const [physicalSampleCondition, setPhysicalSampleCondition] = useState('');

  // Lookups
  const [batchOptions, setBatchOptions] = useState<BatchContextLookupItem[]>([]);
  const [products, setProducts] = useState<Array<{ id: string; code: string; name: string }>>([]);
  const [customerSuggestions, setCustomerSuggestions] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canEditByRole = isSupervisorOrAboveRole(currentUser.role);

  useEffect(() => {
    if (!isOpen || !complaint) return;
    setReceivedDate(complaint.receivedDate || complaint.createdAt.slice(0, 10));
    setCustomerName(complaint.customerName || '');
    setCustomerType(complaint.customerType || 'DISTRIBUTOR');
    setContactPerson(complaint.contactPerson || '');
    setPhoneOrEmail(complaint.phoneOrEmail || '');
    setComplaintChannel(complaint.complaintChannel || 'WHATSAPP');
    setProductId(complaint.productId);
    setProductCode(complaint.productCode || '');
    setProductName(complaint.productName || '');
    setAffectedBatches(
      Array.isArray(complaint.affectedBatches) && complaint.affectedBatches.length > 0
        ? complaint.affectedBatches.map((b) => ({ ...b }))
        : [
            {
              id: `b-${Date.now()}`,
              batchNumber: complaint.batchNumber && complaint.batchNumber !== '-' ? complaint.batchNumber : '',
              expiredDate: complaint.expDate || '',
              linkedIpcNo: complaint.linkedIpcRef,
              linkedRetainedRack: complaint.linkedRetainedId,
            },
          ]
    );
    setActiveBatchSuggestRowId(null);
    setComplaintCategory(complaint.complaintCategory || COMPLAINT_CATEGORIES[0]);
    setSeverity(complaint.severity || 'MAJOR');
    setComplaintDescription(complaint.complaintDescription || '');
    setSymptoms(complaint.adverseEvent?.symptoms || '');
    setOnsetDuration(complaint.adverseEvent?.onsetDuration || '');
    setMedicalAttentionRequired(Boolean(complaint.adverseEvent?.medicalAttentionRequired));
    setBpomCosmetovigilanceRequired(
      complaint.adverseEvent?.bpomCosmetovigilanceRequired !== undefined
        ? complaint.adverseEvent.bpomCosmetovigilanceRequired
        : true
    );
    setPhysicalSampleReceived(Boolean(complaint.physicalSampleReceived));
    setPhysicalSampleReceivedDate(
      complaint.physicalSampleReceivedDate || new Date().toISOString().slice(0, 10)
    );
    setPhysicalSampleCondition(complaint.investigation?.physicalSampleCondition || '');
    setErrorMsg(null);

    complaintService
      .lookupCatalogData()
      .then(({ batchOptions: opts, products: prods, customerSuggestions: custs }) => {
        setBatchOptions(opts);
        setProducts(prods);
        setCustomerSuggestions(custs);
      })
      .catch(() => {});
  }, [isOpen, complaint]);

  if (!isOpen || !complaint) return null;

  const isClosedOrRejected = complaint.status === 'CLOSED' || complaint.status === 'REJECTED';
  const isAdverseCategory = complaintCategory.toLowerCase().includes('efek samping');

  const handleProductSelect = (selectedId: string) => {
    const matched = products.find((p) => p.id === selectedId);
    if (matched) {
      setProductId(matched.id);
      setProductCode(matched.code);
      setProductName(matched.name);
    } else {
      setProductId(undefined);
    }
  };

  const addBatchRow = () => {
    setAffectedBatches((prev) => [...prev, createEmptyBatchRow()]);
  };

  const removeBatchRow = (rowId: string) => {
    setAffectedBatches((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== rowId) : prev));
  };

  const updateBatchRow = (rowId: string, patch: Partial<ComplaintBatchItem>) => {
    setAffectedBatches((prev) => prev.map((r) => (r.id === rowId ? { ...r, ...patch } : r)));
  };

  const handleSelectBatchContext = (rowId: string, ctx: BatchContextLookupItem) => {
    updateBatchRow(rowId, {
      batchNumber: ctx.batchNumber,
      linkedIpcNo: ctx.ipcNo,
      linkedRetainedRack: ctx.retainedSample?.rackNo,
    });
    if (!productName.trim() && ctx.productName) {
      setProductId(ctx.productId);
      setProductCode(ctx.productCode || '');
      setProductName(ctx.productName);
    }
    setActiveBatchSuggestRowId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!canEditByRole) {
      setErrorMsg('Akses ditolak: Hanya akun Supervisor ke atas yang dapat mengedit data keluhan.');
      return;
    }

    if (isClosedOrRejected) {
      setErrorMsg('Keluhan yang sudah berstatus Closed / Rejected tidak dapat diedit.');
      return;
    }

    if (!customerName.trim() || !contactPerson.trim()) {
      setErrorMsg('Nama pelanggan dan contact person wajib diisi.');
      return;
    }

    if (!productName.trim() || !complaintDescription.trim()) {
      setErrorMsg('Nama produk dan uraian keluhan wajib diisi.');
      return;
    }

    setIsSubmitting(true);
    try {
      const normalizedBatches = affectedBatches
        .map((b) => ({
          ...b,
          batchNumber: (b.batchNumber || '').trim(),
          expiredDate: toMonthDayString(b.expiredDate) || undefined,
        }))
        .filter((b) => Boolean(b.batchNumber || b.expiredDate));

      const batchStrings = normalizedBatches.map((b) => b.batchNumber).filter(Boolean);
      const batchSummaryStr = batchStrings.length > 0 ? batchStrings.join(', ') : '-';
      const primaryExpStr = normalizedBatches.find((b) => b.expiredDate)?.expiredDate || null;
      const primaryBatch = normalizedBatches[0];

      const nextSourceType: ComplaintSourceType = isAdverseCategory
        ? 'ADVERSE_EVENT'
        : customerType === 'END_USER'
        ? 'CONSUMER_RETAIL'
        : 'MAKLON_B2B';

      const hasAdverseDetails =
        isAdverseCategory &&
        Boolean(symptoms.trim() || onsetDuration.trim() || medicalAttentionRequired);

      const nextInvestigation = {
        ...complaint.investigation,
        receivedDate,
        customerName: customerName.trim(),
        customerType,
        contactPerson: contactPerson.trim(),
        phoneOrEmail: phoneOrEmail.trim(),
        complaintChannel,
        affectedBatches: normalizedBatches,
        physicalSampleReceived,
        physicalSampleReceivedDate: physicalSampleReceived ? physicalSampleReceivedDate : undefined,
        physicalSampleCondition: physicalSampleReceived ? physicalSampleCondition.trim() : undefined,
        qaAssessment: {
          ...complaint.investigation.qaAssessment,
          riskLevel: severity,
        },
      };

      const updated = await complaintService.updateComplaint(
        complaint.id,
        {
          sourceType: nextSourceType,
          severity,
          receivedDate,
          customerName: customerName.trim(),
          customerCompany: customerName.trim(),
          customerType,
          contactPerson: contactPerson.trim(),
          reporterName: contactPerson.trim(),
          phoneOrEmail: phoneOrEmail.trim(),
          reporterContact: phoneOrEmail.trim(),
          complaintChannel,
          salesChannel: complaintChannel,
          productId,
          productCode: productCode.trim() || undefined,
          productName: productName.trim(),
          batchNumber: batchSummaryStr,
          affectedBatches: normalizedBatches,
          expDate: primaryExpStr || undefined,
          complaintCategory,
          complaintDescription: complaintDescription.trim(),
          physicalSampleReceived,
          physicalSampleReceivedDate: physicalSampleReceived ? physicalSampleReceivedDate : undefined,
          adverseEvent: hasAdverseDetails
            ? {
                symptoms: symptoms.trim(),
                onsetDuration: onsetDuration.trim() || '-',
                medicalAttentionRequired,
                bpomCosmetovigilanceRequired,
              }
            : undefined,
          linkedIpcRef: primaryBatch?.linkedIpcNo || complaint.linkedIpcRef,
          linkedRetainedId: primaryBatch?.linkedRetainedRack || complaint.linkedRetainedId,
          investigation: nextInvestigation,
        },
        {
          actorName: currentUser.name,
          actorNik: currentUser.nik,
          actorDepartment: currentUser.department || 'quality',
          actionTitle: 'Data Keluhan Diperbarui (Edit Laporan)',
          detail: `${customerName.trim()} · ${productName.trim()} (Batch: ${batchSummaryStr}) · Risiko: ${severity} · Oleh ${currentUser.name} (${currentUser.role}).`,
          stage: 'REGISTRATION',
        }
      );

      onSaved(updated);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menyimpan perubahan data keluhan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-4xl w-full overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Pencil className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Edit Data Keluhan — {complaint.complaintNumber}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Perubahan data pelanggan, produk/batch, dan uraian keluhan dicatat ke histori audit (khusus Supervisor ke atas).
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer disabled:opacity-40 shrink-0"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 overflow-y-auto flex-1 text-xs">
          {!canEditByRole && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
              <span>Akses terbatas: Hanya akun Supervisor, Manager, atau Admin yang dapat mengedit data keluhan.</span>
            </div>
          )}

          {isClosedOrRejected && (
            <div className="p-3 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-slate-500" />
              <span>Laporan keluhan yang sudah berstatus Closed / Rejected tidak dapat diedit lagi.</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-medium flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Customer Info */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              1. Informasi Pelanggan & Kanal
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Tanggal Terima *</span>
                <input
                  type="date"
                  required
                  value={receivedDate}
                  onChange={(e) => setReceivedDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-mono focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Nama Pelanggan / Brand *</span>
                <input
                  type="text"
                  required
                  list="edit-complaint-customer-suggestions"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
                <datalist id="edit-complaint-customer-suggestions">
                  {customerSuggestions.map((cust) => (
                    <option key={cust} value={cust} />
                  ))}
                </datalist>
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Tipe Pelanggan *</span>
                <select
                  value={customerType}
                  onChange={(e) => setCustomerType(e.target.value as ComplaintCustomerType)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  {(Object.keys(COMPLAINT_CUSTOMER_TYPE_LABELS) as ComplaintCustomerType[]).map((ct) => (
                    <option key={ct} value={ct}>
                      {COMPLAINT_CUSTOMER_TYPE_LABELS[ct]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Contact Person *</span>
                <input
                  type="text"
                  required
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Telepon / Email</span>
                <input
                  type="text"
                  value={phoneOrEmail}
                  onChange={(e) => setPhoneOrEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Kanal Keluhan *</span>
                <select
                  value={complaintChannel}
                  onChange={(e) => setComplaintChannel(e.target.value as ComplaintChannel)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  {(Object.keys(COMPLAINT_CHANNEL_LABELS) as ComplaintChannel[]).map((ch) => (
                    <option key={ch} value={ch}>
                      {COMPLAINT_CHANNEL_LABELS[ch]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Product, Multi-batch, Severity & Category */}
          <div className="space-y-3 pt-3 border-t border-slate-200">
            <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
              2. Informasi Produk, Batch & Klasifikasi
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2 space-y-1">
                <label className="font-semibold text-slate-700 block">Nama Produk *</label>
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
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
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
                    placeholder="Nama produk..."
                    className="mt-1.5 w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                )}
              </div>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Kode Produk</span>
                <input
                  type="text"
                  value={productCode}
                  onChange={(e) => setProductCode(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50 font-mono text-slate-800"
                />
              </label>

              <label className="sm:col-span-2 block space-y-1">
                <span className="font-semibold text-slate-700 block">Kategori Keluhan *</span>
                <select
                  value={complaintCategory}
                  onChange={(e) => setComplaintCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  {COMPLAINT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="font-semibold text-slate-700 block">Tingkat Risiko *</span>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as ComplaintSeverity)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  {(Object.keys(COMPLAINT_SEVERITY_LABELS) as ComplaintSeverity[]).map((sv) => (
                    <option key={sv} value={sv}>
                      {COMPLAINT_SEVERITY_LABELS[sv]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Multi-batch */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">Daftar Batch & Expired Date Terdampak</span>
                <button
                  type="button"
                  onClick={addBatchRow}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Tambah Batch</span>
                </button>
              </div>

              <div className="space-y-2.5">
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
                    <div key={batchRow.id} className="p-3 rounded-lg bg-white border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-mono font-semibold text-slate-700">
                          Batch #{idx + 1}
                        </span>
                        {affectedBatches.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeBatchRow(batchRow.id)}
                            className="text-[11px] text-rose-600 hover:text-rose-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Hapus</span>
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                            placeholder="No. Batch (opsional)"
                            className="w-full pl-8 pr-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                          />
                          {activeBatchSuggestRowId === batchRow.id && suggestions.length > 0 && (
                            <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-xl shadow-lg max-h-40 overflow-y-auto divide-y divide-slate-100">
                              {suggestions.map((opt) => (
                                <button
                                  key={`${opt.batchNumber}-${opt.ipcNo || ''}`}
                                  type="button"
                                  onClick={() => handleSelectBatchContext(batchRow.id, opt)}
                                  className="w-full text-left px-3 py-1.5 hover:bg-slate-50 text-xs cursor-pointer"
                                >
                                  <div className="font-mono font-semibold text-slate-900">{opt.batchNumber}</div>
                                  <div className="text-[11px] text-slate-500 truncate">{opt.productName}</div>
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
                              updateBatchRow(batchRow.id, { expiredDate: `${nextMonth}-${clampedDay}` });
                            }}
                            className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            <option value="">-- Bulan Exp --</option>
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
                              updateBatchRow(batchRow.id, { expiredDate: `${expMonth}-${nextDay}` });
                            }}
                            className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                          >
                            <option value="">-- Tgl --</option>
                            {Array.from({ length: maxDaysForMonth }, (_, idxDay) => {
                              const dd = String(idxDay + 1).padStart(2, '0');
                              return (
                                <option key={dd} value={dd}>
                                  {dd}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="font-semibold text-slate-700 block">Uraian / Kronologi Keluhan *</span>
              <textarea
                rows={3}
                required
                value={complaintDescription}
                onChange={(e) => setComplaintDescription(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </label>

            {isAdverseCategory && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5">
                <div className="font-bold text-rose-900">Detail Efek Samping / Kejadian Tidak Diinginkan (KTD)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="font-semibold text-rose-900 block">Gejala / Reaksi Kulit</span>
                    <input
                      type="text"
                      value={symptoms}
                      onChange={(e) => setSymptoms(e.target.value)}
                      placeholder="Misal: Kemerahan, gatal, ruam..."
                      className="w-full px-3 py-1.5 rounded-lg border border-rose-200 bg-white"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="font-semibold text-rose-900 block">Waktu Timbul (Onset)</span>
                    <input
                      type="text"
                      value={onsetDuration}
                      onChange={(e) => setOnsetDuration(e.target.value)}
                      placeholder="Misal: 2 jam setelah pemakaian"
                      className="w-full px-3 py-1.5 rounded-lg border border-rose-200 bg-white"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-rose-900">
                    <input
                      type="checkbox"
                      checked={medicalAttentionRequired}
                      onChange={(e) => setMedicalAttentionRequired(e.target.checked)}
                    />
                    <span>Memerlukan penanganan medis / dokter</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-rose-900">
                    <input
                      type="checkbox"
                      checked={bpomCosmetovigilanceRequired}
                      onChange={(e) => setBpomCosmetovigilanceRequired(e.target.checked)}
                    />
                    <span>Wajib pelaporan Cosmetovigilance BPOM</span>
                  </label>
                </div>
              </div>
            )}

            {/* Physical sample */}
            <div className="p-3.5 rounded-xl border border-slate-200 space-y-2.5">
              <label className="inline-flex items-center gap-2 font-semibold text-slate-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={physicalSampleReceived}
                  onChange={(e) => setPhysicalSampleReceived(e.target.checked)}
                />
                <span>Sampel fisik retur dari pelanggan sudah diterima</span>
              </label>

              {physicalSampleReceived && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700 block">Tanggal Terima Sampel</span>
                    <input
                      type="date"
                      value={physicalSampleReceivedDate}
                      onChange={(e) => setPhysicalSampleReceivedDate(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700 block">Kondisi Sampel Saat Diterima</span>
                    <input
                      type="text"
                      value={physicalSampleCondition}
                      onChange={(e) => setPhysicalSampleCondition(e.target.value)}
                      placeholder="Segel utuh / terbuka / bocor..."
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </label>
                </div>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={!canEditByRole || isClosedOrRejected || isSubmitting}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Simpan Perubahan</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
