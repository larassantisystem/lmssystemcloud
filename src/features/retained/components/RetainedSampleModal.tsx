import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Package, Save, Search, Check, Lock, ChevronDown, AlertCircle } from 'lucide-react';
import { RetainedSampleRecord, RetainedSampleCategory } from '../types/retainedTypes';
import {
  calculateRetentionDeadline,
  flattenMasterProducts,
  getEndOfMonthDate,
  formatMonthYearLabel,
  parseBatchExpirationMonth,
  MasterProductOption,
} from '../retainedService';
import { productService } from '../../rnd/products/productService';
import { packagingService } from '../../rnd/materials/packagingService';
import { PackagingMaterial } from '../../../types';
import { useAuth } from '../../../core/auth/AuthContext';
import {
  ActiveAccountPasswordInput,
  verifyActiveAccountPassword,
} from './ActiveAccountPasswordInput';

interface RetainedSampleModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: Partial<RetainedSampleRecord>) => Promise<void> | void;
  initialData?: RetainedSampleRecord | null;
  scopeMode?: 'all' | 'finished_goods' | 'raw_material';
  userName?: string;
}

export const RetainedSampleModal: React.FC<RetainedSampleModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialData,
  scopeMode = 'all',
  userName = 'Staf QC',
}) => {
  const { user } = useAuth();
  const activeOperatorName = user?.name || userName || 'Staf QC';
  const activeOperatorNik = user?.nik || '';

  const [sampleCode, setSampleCode] = useState('');
  const [sampleName, setSampleName] = useState('');
  const [category, setCategory] = useState<RetainedSampleCategory>('raw_material');
  const [masterProductId, setMasterProductId] = useState<string | undefined>(undefined);
  const [masterVariantId, setMasterVariantId] = useState<string | undefined>(undefined);

  const [batchNumber, setBatchNumber] = useState('');
  const [internalLotNumber, setInternalLotNumber] = useState('');
  const [quantity, setQuantity] = useState<number>(100);
  const [unit, setUnit] = useState('gram');
  const [rackLocation, setRackLocation] = useState('Rack R-01 (Suhu Ruang)');
  const [storageCondition, setStorageCondition] = useState('Suhu Ruang (25°C)');
  const [samplingDate, setSamplingDate] = useState(new Date().toISOString().slice(0, 10));
  const [expirationDate, setExpirationDate] = useState(new Date(Date.now() + 730 * 86400000).toISOString().slice(0, 10));
  const [expirationMonth, setExpirationMonth] = useState(new Date(Date.now() + 730 * 86400000).toISOString().slice(0, 7));
  const [retentionPeriodMonths, setRetentionPeriodMonths] = useState<number>(36);
  const [sampledBy, setSampledBy] = useState(activeOperatorName);
  const [notes, setNotes] = useState('');

  // Master Produk Jadi Picker State
  const [masterOptions, setMasterOptions] = useState<MasterProductOption[]>([]);
  const [loadingMaster, setLoadingMaster] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  // Master Kemasan Picker State (untuk Produk Jadi)
  const [masterPackaging, setMasterPackaging] = useState<PackagingMaterial[]>([]);
  const [loadingPackaging, setLoadingPackaging] = useState(false);
  const [masterPackagingId, setMasterPackagingId] = useState<string | undefined>(undefined);
  const [packagingCode, setPackagingCode] = useState('');
  const [packagingName, setPackagingName] = useState('');
  const [packagingSearch, setPackagingSearch] = useState('');
  const [isPackagingDropdownOpen, setIsPackagingDropdownOpen] = useState(false);

  const [isExpiryManual, setIsExpiryManual] = useState(false);
  const [pendingPayload, setPendingPayload] = useState<Partial<RetainedSampleRecord> | null>(null);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const [formError, setFormError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const packagingDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFormError(null);
    setProductSearch('');
    setPackagingSearch('');
    setIsDropdownOpen(false);
    setIsPackagingDropdownOpen(false);

    const defaultCat: RetainedSampleCategory =
      scopeMode === 'finished_goods' ? 'finished_goods' : 'raw_material';
    const cat = initialData?.category || defaultCat;
    setCategory(cat);
    setSampleCode(initialData?.sampleCode || '');
    setSampleName(initialData?.sampleName || '');
    setMasterProductId(initialData?.masterProductId);
    setMasterVariantId(initialData?.masterVariantId);
    setMasterPackagingId(initialData?.masterPackagingId);
    setPackagingCode(initialData?.packagingCode || '');
    setPackagingName(initialData?.packagingName || '');
    setBatchNumber(initialData?.batchNumber || '');
    setInternalLotNumber(initialData?.internalLotNumber || '');
    setQuantity(initialData?.quantity ?? (cat === 'finished_goods' ? 5 : 100));
    setUnit(initialData?.unit || (cat === 'finished_goods' ? 'pcs' : 'gram'));
    setRackLocation(initialData?.rackLocation || (cat === 'finished_goods' ? 'Rack FG-01 (Suhu Terkendali)' : 'Rack R-01 (Suhu Ruang)'));
    setStorageCondition(initialData?.storageCondition || 'Suhu Ruang (25°C)');
    setSamplingDate(initialData?.samplingDate || new Date().toISOString().slice(0, 10));
    const defaultExpDate = new Date(Date.now() + 730 * 86400000).toISOString().slice(0, 10);
    setExpirationDate(initialData?.expirationDate || defaultExpDate);
    setExpirationMonth(
      initialData?.expirationMonth ||
        (initialData?.expirationDate ? initialData.expirationDate.slice(0, 7) : defaultExpDate.slice(0, 7))
    );
    setRetentionPeriodMonths(initialData?.retentionPeriodMonths ?? 36);
    setSampledBy(initialData?.sampledBy || activeOperatorName);
    setNotes(initialData?.notes || '');
    setIsExpiryManual(Boolean(initialData));
    setPendingPayload(null);
    setPasswordInput('');
    setPasswordError(null);
    setIsVerifying(false);
  }, [isOpen, initialData, activeOperatorName, scopeMode]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    const loadMaster = async () => {
      setLoadingMaster(true);
      setLoadingPackaging(true);
      try {
        const [products, packagings] = await Promise.all([
          productService.getProducts(),
          packagingService.getPackagingMaterials(),
        ]);
        if (!cancelled) {
          setMasterOptions(flattenMasterProducts(products));
          setMasterPackaging(packagings);
        }
      } catch (err) {
        console.warn('[RetainedSampleModal] Failed to load master products/packaging:', err);
      } finally {
        if (!cancelled) {
          setLoadingMaster(false);
          setLoadingPackaging(false);
        }
      }
    };
    void loadMaster();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
      }
      if (packagingDropdownRef.current && !packagingDropdownRef.current.contains(event.target as Node)) {
        setIsPackagingDropdownOpen(false);
      }
    };
    if (isDropdownOpen || isPackagingDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isDropdownOpen, isPackagingDropdownOpen]);

  const filteredMasterOptions = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return masterOptions.slice(0, 60);
    return masterOptions
      .filter(
        (opt) =>
          opt.code.toLowerCase().includes(q) ||
          opt.name.toLowerCase().includes(q) ||
          opt.brand.toLowerCase().includes(q) ||
          (opt.variantName || '').toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [masterOptions, productSearch]);

  const filteredPackagingOptions = useMemo(() => {
    const q = packagingSearch.trim().toLowerCase();
    if (!q) return masterPackaging.slice(0, 60);
    return masterPackaging
      .filter(
        (pm) =>
          pm.code.toLowerCase().includes(q) ||
          pm.name.toLowerCase().includes(q) ||
          (pm.type || '').toLowerCase().includes(q) ||
          (pm.supplier || '').toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [masterPackaging, packagingSearch]);

  if (!isOpen) return null;

  const isFinishedGoods = category === 'finished_goods';
  const detectedBatchExpiry = parseBatchExpirationMonth(batchNumber, 2);

  const handleBatchNumberChange = (nextVal: string) => {
    setBatchNumber(nextVal);
    if (isFinishedGoods && !isExpiryManual) {
      const parsed = parseBatchExpirationMonth(nextVal, 2);
      if (parsed) {
        setExpirationMonth(parsed.yyyyMm);
        setExpirationDate(parsed.isoEndDate);
      }
    }
  };

  const handleCategoryChange = (nextCat: RetainedSampleCategory) => {
    setCategory(nextCat);
    setFormError(null);
    if (nextCat === 'finished_goods') {
      if (!initialData || initialData.category !== 'finished_goods') {
        setSampleCode('');
        setSampleName('');
        setMasterProductId(undefined);
        setMasterVariantId(undefined);
        setUnit('pcs');
        setQuantity(5);
        setRackLocation('Rack FG-01 (Suhu Terkendali)');
      }
      if (!isExpiryManual && batchNumber.trim()) {
        const parsed = parseBatchExpirationMonth(batchNumber, 2);
        if (parsed) {
          setExpirationMonth(parsed.yyyyMm);
          setExpirationDate(parsed.isoEndDate);
        }
      }
      setSampledBy(activeOperatorName);
    } else if (unit === 'pcs' && !initialData) {
      setUnit('gram');
      setQuantity(100);
      setRackLocation('Rack R-01 (Suhu Ruang)');
    }
  };

  const handleSelectMasterOption = (opt: MasterProductOption) => {
    setSampleCode(opt.code);
    setSampleName(opt.name);
    setMasterProductId(opt.productId);
    setMasterVariantId(opt.variantId);
    if (opt.unit) setUnit(opt.unit);
    if (opt.storageCondition) setStorageCondition(opt.storageCondition);
    setIsDropdownOpen(false);
    setProductSearch('');
    setFormError(null);
  };

  const handleSelectMasterPackaging = (pm: PackagingMaterial) => {
    setMasterPackagingId(pm.id);
    setPackagingCode(pm.code);
    setPackagingName(pm.name);
    setIsPackagingDropdownOpen(false);
    setPackagingSearch('');
    setFormError(null);
  };

  const computedDeadline = isFinishedGoods
    ? calculateRetentionDeadline(undefined, 12, undefined, 'finished_goods', expirationMonth)
    : calculateRetentionDeadline(samplingDate, retentionPeriodMonths, expirationDate, category);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (isFinishedGoods && (!sampleCode.trim() || !sampleName.trim())) {
      setFormError('Pilih Produk Jadi terlebih dahulu dari daftar Master Produk Jadi.');
      return;
    }

    if (isFinishedGoods && !expirationMonth) {
      setFormError('Pilih bulan dan tahun kedaluwarsa produk jadi.');
      return;
    }

    const payload: Partial<RetainedSampleRecord> = isFinishedGoods
      ? {
          sampleCode: sampleCode.trim(),
          sampleName: sampleName.trim(),
          category: 'finished_goods',
          masterProductId,
          masterVariantId,
          masterPackagingId,
          packagingCode: packagingCode.trim() || undefined,
          packagingName: packagingName.trim() || undefined,
          batchNumber: batchNumber.trim(),
          internalLotNumber: undefined,
          quantity: Number(quantity) || 0,
          unit: unit.trim() || 'pcs',
          rackLocation: rackLocation.trim(),
          storageCondition: storageCondition.trim(),
          samplingDate: undefined,
          expirationMonth,
          expirationDate: getEndOfMonthDate(expirationMonth) || expirationDate,
          retentionPeriodMonths: 12,
          retentionDeadlineDate: computedDeadline,
          sampledBy: activeOperatorName,
          sampledByNik: activeOperatorNik || undefined,
          notes: notes.trim(),
        }
      : {
          sampleCode: sampleCode.trim(),
          sampleName: sampleName.trim(),
          category,
          batchNumber: batchNumber.trim(),
          internalLotNumber: internalLotNumber.trim() || '-',
          quantity: Number(quantity) || 0,
          unit: unit.trim() || 'gram',
          rackLocation: rackLocation.trim(),
          storageCondition: storageCondition.trim(),
          samplingDate,
          expirationDate,
          expirationMonth: undefined,
          retentionPeriodMonths: Number(retentionPeriodMonths) || 36,
          retentionDeadlineDate: computedDeadline,
          sampledBy: sampledBy.trim() || activeOperatorName,
          sampledByNik: activeOperatorNik || undefined,
          notes: notes.trim(),
        };

    setPasswordInput('');
    setPasswordError(null);
    setPendingPayload(payload);
  };

  const handleConfirmSavePopup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingPayload) return;
    setPasswordError(null);
    setIsVerifying(true);
    try {
      const check = await verifyActiveAccountPassword(user, passwordInput);
      if (!check.valid) {
        setPasswordError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }
      await onSave(pendingPayload);
      setPendingPayload(null);
      setPasswordInput('');
      onClose();
    } catch (err: any) {
      setPasswordError(err?.message || 'Gagal menyimpan data ke database.');
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white w-full max-w-2xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-500/20 text-amber-300 rounded-xl">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm">
                {initialData ? 'Koreksi Data Sampel Pertinggal' : 'Pencatatan Sampel Pertinggal Baru'}
              </h3>
              <p className="text-[11px] text-slate-400">Manajemen Retained Sample CPKB (QC 3.1)</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 flex-1">
          {formError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800 flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* Kategori & Pencarian Master (untuk Produk Jadi) atau Kode Manual */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Kategori Sampel <span className="text-rose-500">*</span>
              </label>
              {scopeMode === 'finished_goods' ? (
                <div className="w-full text-xs border border-slate-200 bg-slate-50 rounded-xl px-3.5 py-2.5 font-semibold text-slate-700 flex items-center justify-between gap-2">
                  <span>Produk Jadi (Finished Goods)</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </div>
              ) : (
                <select
                  value={category}
                  onChange={(e) => handleCategoryChange(e.target.value as RetainedSampleCategory)}
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold bg-white text-slate-800 focus:ring-2 focus:ring-amber-500"
                >
                  <option value="raw_material">Bahan Baku (Raw Material)</option>
                  <option value="packaging">Bahan Kemas (Packaging Material)</option>
                  {scopeMode === 'all' && <option value="finished_goods">Produk Jadi (Finished Goods)</option>}
                </select>
              )}
            </div>

            {!isFinishedGoods ? (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Kode Item / Material <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={sampleCode}
                  onChange={(e) => setSampleCode(e.target.value)}
                  placeholder="Contoh: RM-GLY-01 atau PK-BTL-05"
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                />
              </div>
            ) : (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Kode Produk Jadi (Dari Master) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  readOnly
                  value={sampleCode}
                  placeholder="Otomatis terisi setelah pilih produk"
                  className="w-full text-xs border border-slate-200 bg-slate-50 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-slate-700 cursor-not-allowed"
                />
              </div>
            )}
          </div>

          {isFinishedGoods ? (
            <div className="space-y-3">
              {/* Searchable Picker Master Produk Jadi (Induk & Varian) */}
              <div className="relative" ref={dropdownRef}>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Pilih Master Produk Jadi (Induk &amp; Varian/SKU) <span className="text-rose-500">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setIsDropdownOpen((prev) => !prev)}
                  className="w-full text-left text-xs border border-slate-300 bg-white hover:border-amber-500 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <span className={sampleName ? 'font-semibold text-slate-900 truncate' : 'text-slate-400 truncate'}>
                    {sampleName
                      ? `${sampleCode} · ${sampleName}`
                      : loadingMaster
                      ? 'Memuat data Master Produk Jadi...'
                      : 'Cari & pilih Produk Induk atau Varian/SKU...'}
                  </span>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                </button>

                {isDropdownOpen && (
                  <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden">
                    <div className="p-2.5 border-b border-slate-100 bg-slate-50">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          autoFocus
                          value={productSearch}
                          onChange={(e) => setProductSearch(e.target.value)}
                          placeholder="Ketik kode PJ, SKU varian, nama produk, atau brand..."
                          className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />
                      </div>
                    </div>

                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                      {loadingMaster ? (
                        <div className="py-6 text-center text-xs text-slate-500">Memuat Master Produk Jadi...</div>
                      ) : filteredMasterOptions.length > 0 ? (
                        filteredMasterOptions.map((opt) => {
                          const isSelected =
                            opt.code === sampleCode &&
                            (opt.variantId ? opt.variantId === masterVariantId : opt.productId === masterProductId);
                          return (
                            <button
                              key={opt.optionKey}
                              type="button"
                              onClick={() => handleSelectMasterOption(opt)}
                              className={`w-full px-3.5 py-2.5 text-left hover:bg-amber-50/70 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                                isSelected ? 'bg-amber-50' : ''
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900 truncate">{opt.name}</div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5 truncate">
                                  <span className="font-mono font-semibold text-slate-700">{opt.code}</span>
                                  <span>·</span>
                                  <span>{opt.type === 'variant' ? 'Varian / SKU' : 'Produk Induk'}</span>
                                  {opt.brand && (
                                    <>
                                      <span>·</span>
                                      <span>{opt.brand}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              {isSelected && <Check className="w-4 h-4 text-amber-600 shrink-0" />}
                            </button>
                          );
                        })
                      ) : (
                        <div className="py-6 text-center text-xs text-slate-500">
                          {masterOptions.length === 0
                            ? 'Belum ada data di Master Produk Jadi (R&D).'
                            : 'Produk atau varian tidak ditemukan.'}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="relative" ref={packagingDropdownRef}>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Kemasan (Dari Master Kemasan)
                </label>
                <button
                  type="button"
                  onClick={() => setIsPackagingDropdownOpen((prev) => !prev)}
                  className="w-full text-left text-xs border border-slate-300 bg-white hover:border-amber-500 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                >
                  <span className={packagingName ? 'font-semibold text-slate-900 truncate' : 'text-slate-400 truncate'}>
                    {packagingName
                      ? `${packagingCode} · ${packagingName}`
                      : loadingPackaging
                      ? 'Memuat data Master Kemasan...'
                      : 'Cari & pilih Kemasan dari Master Kemasan...'}
                  </span>
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                </button>

                {isPackagingDropdownOpen && (
                  <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded-2xl shadow-xl z-50 overflow-hidden">
                    <div className="p-2.5 border-b border-slate-100 bg-slate-50">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          autoFocus
                          value={packagingSearch}
                          onChange={(e) => setPackagingSearch(e.target.value)}
                          placeholder="Ketik kode K, nama botol/pot/box, atau jenis kemasan..."
                          className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-xl text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500"
                        />
                      </div>
                    </div>

                    <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                      {loadingPackaging ? (
                        <div className="py-6 text-center text-xs text-slate-500">Memuat Master Kemasan...</div>
                      ) : filteredPackagingOptions.length > 0 ? (
                        filteredPackagingOptions.map((pm) => {
                          const isSelected = pm.id === masterPackagingId || pm.code === packagingCode;
                          return (
                            <button
                              key={pm.id}
                              type="button"
                              onClick={() => handleSelectMasterPackaging(pm)}
                              className={`w-full px-3.5 py-2.5 text-left hover:bg-amber-50/70 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                                isSelected ? 'bg-amber-50' : ''
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-slate-900 truncate">{pm.name}</div>
                                <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5 truncate">
                                  <span className="font-mono font-semibold text-slate-700">{pm.code}</span>
                                  <span>·</span>
                                  <span>{pm.type === 'secondary' ? 'Kemasan Sekunder' : 'Kemasan Primer'}</span>
                                  {pm.unit && (
                                    <>
                                      <span>·</span>
                                      <span>{pm.unit}</span>
                                    </>
                                  )}
                                </div>
                              </div>
                              {isSelected && <Check className="w-4 h-4 text-amber-600 shrink-0" />}
                            </button>
                          );
                        })
                      ) : (
                        <div className="py-6 text-center text-xs text-slate-500">
                          {masterPackaging.length === 0
                            ? 'Belum ada data di Master Kemasan (R&D).'
                            : 'Kemasan tidak ditemukan.'}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nama Sampel <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={sampleName}
                onChange={(e) => setSampleName(e.target.value)}
                placeholder="Contoh: Glycerin USP / Botol Pipet 30ml"
                className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
              />
            </div>
          )}

          {/* Batch & Lot Internal (Lot Internal disembunyikan untuk Produk Jadi) */}
          {isFinishedGoods ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nomor Batch <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={batchNumber}
                  onChange={(e) => handleBatchNumberChange(e.target.value)}
                  placeholder="Contoh: 0199NV26"
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                />
                {detectedBatchExpiry && (
                  <p className="text-[11px] text-amber-700 mt-1 font-medium">
                    Kode bulan bets: <span className="font-mono font-bold">{formatMonthYearLabel(detectedBatchExpiry.prodYyyyMm)}</span> → ED +2 thn
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Jumlah Sampel <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(Number(e.target.value))}
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono tabular-nums font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Satuan <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  placeholder="pcs / botol / tube"
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                />
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nomor Batch <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={batchNumber}
                    onChange={(e) => setBatchNumber(e.target.value)}
                    placeholder="Contoh: GLY202603A"
                    className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">No. Lot Internal</label>
                  <input
                    type="text"
                    value={internalLotNumber}
                    onChange={(e) => setInternalLotNumber(e.target.value)}
                    placeholder="Contoh: LBB2603001"
                    className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Jumlah Sampel <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={quantity}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                    className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono tabular-nums font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Satuan <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="gram / ml / pcs"
                    className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Masa Simpan (Bulan)</label>
                  <input
                    type="number"
                    min="1"
                    value={retentionPeriodMonths}
                    onChange={(e) => setRetentionPeriodMonths(Number(e.target.value))}
                    className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono tabular-nums font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>
            </>
          )}

          {/* Lokasi Rak & Kondisi Penyimpanan */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Lokasi Rak Gudang Sampel <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={rackLocation}
                onChange={(e) => setRackLocation(e.target.value)}
                placeholder="Contoh: Rack FG-01 (Suhu Terkendali)"
                className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Kondisi Penyimpanan</label>
              <input
                type="text"
                value={storageCondition}
                onChange={(e) => setStorageCondition(e.target.value)}
                placeholder="Suhu Ruang (25°C) / Chamber 40°C"
                className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
              />
            </div>
          </div>

          {/* Kedaluwarsa & Petugas */}
          {isFinishedGoods ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Kedaluwarsa (Bulan &amp; Tahun) <span className="text-rose-500">*</span>
                </label>
                <input
                  type="month"
                  required
                  value={expirationMonth}
                  onChange={(e) => {
                    setExpirationMonth(e.target.value);
                    setIsExpiryManual(true);
                  }}
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-mono tabular-nums font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                />
                <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-1.5">
                  <span>
                    Format: <span className="font-mono font-semibold text-slate-700">{formatMonthYearLabel(expirationMonth)}</span>
                  </span>
                  {detectedBatchExpiry && expirationMonth === detectedBatchExpiry.yyyyMm && (
                    <span className="text-emerald-700 font-semibold">
                      · Otomatis dari No. Bets (+2 thn)
                    </span>
                  )}
                  {detectedBatchExpiry && expirationMonth !== detectedBatchExpiry.yyyyMm && (
                    <button
                      type="button"
                      onClick={() => {
                        setExpirationMonth(detectedBatchExpiry.yyyyMm);
                        setExpirationDate(detectedBatchExpiry.isoEndDate);
                        setIsExpiryManual(false);
                      }}
                      className="text-amber-700 hover:text-amber-800 font-bold underline cursor-pointer"
                    >
                      Ambil dari No. Bets ({formatMonthYearLabel(detectedBatchExpiry.yyyyMm)})
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Petugas (Akun Aktif)</label>
                <div className="w-full text-xs border border-slate-200 bg-slate-50 rounded-xl px-3.5 py-2.5 font-semibold text-slate-700 flex items-center justify-between gap-2">
                  <span className="truncate">
                    {activeOperatorName}
                    {activeOperatorNik ? ` · ${activeOperatorNik}` : ''}
                  </span>
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Otomatis menggunakan akun pengguna yang sedang login.</p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tanggal Sampling</label>
                <input
                  type="date"
                  value={samplingDate}
                  onChange={(e) => setSamplingDate(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Tanggal Kedaluwarsa Produk</label>
                <input
                  type="date"
                  value={expirationDate}
                  onChange={(e) => setExpirationDate(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
                />
                {detectedBatchExpiry && expirationDate !== detectedBatchExpiry.isoEndDate && (
                  <button
                    type="button"
                    onClick={() => setExpirationDate(detectedBatchExpiry.isoEndDate)}
                    className="text-[11px] text-amber-700 hover:text-amber-800 font-bold underline mt-1 cursor-pointer"
                  >
                    Isi dari No. Bets (+2 thn: {detectedBatchExpiry.isoEndDate})
                  </button>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Petugas Sampling (Akun Aktif)</label>
                <div className="w-full text-xs border border-slate-200 bg-slate-50 rounded-xl px-3.5 py-2.5 font-semibold text-slate-700 flex items-center justify-between gap-2">
                  <span className="truncate">{sampledBy}</span>
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </div>
              </div>
            </div>
          )}

          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700 flex items-center justify-between gap-2">
            <span>
              {isFinishedGoods
                ? 'Batas Akhir Retensi Otomatis (+1 Tahun setelah Bulan Kedaluwarsa):'
                : 'Batas Akhir Simpan Retensi Otomatis:'}
            </span>
            <strong className="font-mono tabular-nums text-slate-900 shrink-0">{computedDeadline}</strong>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Catatan Tambahan</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Catatan kondisi fisik kemasan atau instruksi khusus penyimpanan..."
              className="w-full text-xs border border-slate-300 rounded-xl px-3.5 py-2.5 font-semibold text-slate-800 focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-5 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-black shadow-md shadow-amber-600/20 flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <Save className="w-4 h-4" />
              <span>Simpan Sampel Pertinggal</span>
            </button>
          </div>
        </form>
      </div>

      {/* Standalone Password Confirmation Popup */}
      {pendingPayload && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmSavePopup}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-500/20 text-amber-300 rounded-xl">
                  <Save className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">
                    {initialData ? 'Konfirmasi Koreksi Sampel' : 'Konfirmasi Simpan Sampel Baru'}
                  </h4>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {pendingPayload.sampleCode} · {pendingPayload.batchNumber}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => setPendingPayload(null)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-700 space-y-1">
                <div className="font-bold text-slate-900">{pendingPayload.sampleName}</div>
                <div className="text-[11px] text-slate-500 flex flex-wrap gap-2">
                  <span>
                    Batch: <strong className="font-mono text-slate-800">{pendingPayload.batchNumber}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Jumlah:{' '}
                    <strong className="font-mono tabular-nums text-slate-800">
                      {pendingPayload.quantity} {pendingPayload.unit}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>Rak: {pendingPayload.rackLocation}</span>
                </div>
              </div>

              <ActiveAccountPasswordInput
                compact
                autoFocus
                value={passwordInput}
                onChange={(val) => {
                  setPasswordInput(val);
                  if (passwordError) setPasswordError(null);
                }}
                label="Konfirmasi Password Akun Aktif"
                error={passwordError}
                disabled={isVerifying}
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50/50">
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => setPendingPayload(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVerifying}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isVerifying ? 'Menyimpan...' : 'Konfirmasi & Simpan'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
