import React, { useState, useEffect, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  X,
  FileSpreadsheet,
  Upload,
  Download,
  CheckCircle2,
  AlertCircle,
  Lock,
} from 'lucide-react';
import { RetainedSampleCategory, RetainedSampleRecord } from '../types/retainedTypes';
import {
  flattenMasterProducts,
  parseMonthYearInput,
  parseBatchExpirationMonth,
  addMonthsToEndOfMonth,
  calculateRetentionDeadline,
  formatMonthYearLabel,
  MasterProductOption,
} from '../retainedService';
import { productService, formatToISODate } from '../../rnd/products/productService';
import { packagingService } from '../../rnd/materials/packagingService';
import { PackagingMaterial } from '../../../types';
import { useAuth } from '../../../core/auth/AuthContext';
import {
  ActiveAccountPasswordInput,
  verifyActiveAccountPassword,
} from './ActiveAccountPasswordInput';

interface RetainedExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: (
    records: Array<Omit<RetainedSampleRecord, 'id' | 'createdAt' | 'updatedAt' | 'stabilityMilestones'>>
  ) => Promise<void> | void;
  scopeMode?: 'all' | 'finished_goods' | 'raw_material';
}

interface ParsedImportRow {
  rowIndex: number;
  category: RetainedSampleCategory;
  sampleCode: string;
  sampleName: string;
  masterProductId?: string;
  masterVariantId?: string;
  masterPackagingId?: string;
  packagingCode?: string;
  packagingName?: string;
  batchNumber: string;
  internalLotNumber?: string;
  quantity: number;
  unit: string;
  rackLocation: string;
  storageCondition: string;
  samplingDate?: string;
  expirationMonth?: string;
  expirationDate: string;
  expSource?: 'excel' | 'batch';
  retentionPeriodMonths: number;
  retentionDeadlineDate: string;
  notes?: string;
  isValid: boolean;
  errorMsg?: string;
}

function normalizeHeader(h: string): string {
  return String(h || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function findCellValue(row: Record<string, any>, candidates: string[]): any {
  const keys = Object.keys(row);
  for (const key of keys) {
    const norm = normalizeHeader(key);
    if (candidates.some((c) => norm === c || norm.includes(c))) {
      return row[key];
    }
  }
  return undefined;
}

function parseCategory(raw: unknown, defaultScope: 'all' | 'finished_goods' | 'raw_material' = 'all'): RetainedSampleCategory {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) {
    return defaultScope === 'raw_material' ? 'raw_material' : 'finished_goods';
  }
  if (s.includes('produk') || s.includes('finished') || s === 'fg' || s === 'pj') {
    return 'finished_goods';
  }
  if (s.includes('kemas') || s.includes('pack') || s === 'pk') {
    return 'packaging';
  }
  if (s.includes('baku') || s.includes('raw') || s === 'rm' || s === 'bb') {
    return 'raw_material';
  }
  return defaultScope === 'raw_material' ? 'raw_material' : 'finished_goods';
}

export const RetainedExcelImportModal: React.FC<RetainedExcelImportModalProps> = ({
  isOpen,
  onClose,
  onImportComplete,
  scopeMode = 'all',
}) => {
  const { user } = useAuth();
  const activeOperatorName = user?.name || 'Staf QC';
  const activeOperatorNik = user?.nik || '';

  const [masterOptions, setMasterOptions] = useState<MasterProductOption[]>([]);
  const [masterPackaging, setMasterPackaging] = useState<PackagingMaterial[]>([]);
  const [loadingMaster, setLoadingMaster] = useState(false);
  const [fileName, setFileName] = useState<string>('');
  const [parsedRows, setParsedRows] = useState<ParsedImportRow[]>([]);
  const [parseError, setParseError] = useState<string | null>(null);
  const [showConfirmPopup, setShowConfirmPopup] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFileName('');
    setParsedRows([]);
    setParseError(null);
    setShowConfirmPopup(false);
    setPasswordInput('');
    setPasswordError(null);
    setIsVerifying(false);

    let cancelled = false;
    const loadMaster = async () => {
      setLoadingMaster(true);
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
        console.warn('[RetainedExcelImportModal] Failed to load master products/packaging:', err);
      } finally {
        if (!cancelled) setLoadingMaster(false);
      }
    };
    void loadMaster();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleDownloadTemplate = () => {
    const sampleMaster = masterOptions[0];
    const wb = XLSX.utils.book_new();

    if (scopeMode === 'finished_goods') {
      const samplePackaging = masterPackaging[0];
      const templateRows = [
        {
          Kategori: 'Produk Jadi',
          'Kode Produk / SKU': sampleMaster?.code || 'PJ0001-V1',
          'Nama Produk (Opsional)': sampleMaster?.name || 'Brightening Niacinamide Serum - 20ml',
          'Kode / Nama Kemasan': samplePackaging?.code || '',
          'Nomor Batch': '0199NV26',
          Jumlah: 10,
          Satuan: sampleMaster?.unit || 'botol',
          'Lokasi Rak': 'Rack FG-01 (Suhu Terkendali)',
          'Kondisi Penyimpanan': sampleMaster?.storageCondition || 'Suhu Ruang (25°C)',
          'Kedaluwarsa (MM/YYYY)': '',
          Catatan: 'Kosongkan Kedaluwarsa untuk hitung otomatis dari kode bulan No. Batch (+2 tahun).',
        },
      ];
      const wsTemplate = XLSX.utils.json_to_sheet(templateRows);
      wsTemplate['!cols'] = [
        { wch: 15 },
        { wch: 22 },
        { wch: 36 },
        { wch: 22 },
        { wch: 16 },
        { wch: 10 },
        { wch: 10 },
        { wch: 28 },
        { wch: 24 },
        { wch: 22 },
        { wch: 45 },
      ];
      XLSX.utils.book_append_sheet(wb, wsTemplate, 'Import_Retained_Produk_Jadi');
    } else if (scopeMode === 'raw_material') {
      const templateRows = [
        {
          Kategori: 'Bahan Baku',
          'Kode Item': 'RM-GLY-01',
          'Nama Sampel': 'Glycerin USP Kosmetik Grade',
          'Nomor Batch': 'GLY202609B',
          'No. Lot Internal': 'LBB2609001',
          Jumlah: 500,
          Satuan: 'gram',
          'Lokasi Rak': 'Rack R-01 (Suhu Ruang 25°C)',
          'Kondisi Penyimpanan': 'Suhu Ruang (25°C)',
          'Tanggal Sampling': '2026-09-01',
          'Tanggal Kedaluwarsa': '2028-09-30',
          'Masa Simpan (Bulan)': 36,
          Catatan: 'Contoh baris Bahan Baku',
        },
        {
          Kategori: 'Bahan Kemas',
          'Kode Item': 'PK-BTL-05',
          'Nama Sampel': 'Botol Pipet Amber 30ml',
          'Nomor Batch': 'BTL202609C',
          'No. Lot Internal': 'LBK2609002',
          Jumlah: 12,
          Satuan: 'pcs',
          'Lokasi Rak': 'Rack K-04 (Gudang Kemas)',
          'Kondisi Penyimpanan': 'Suhu Ruang Kering',
          'Tanggal Sampling': '2026-09-05',
          'Tanggal Kedaluwarsa': '2029-09-05',
          'Masa Simpan (Bulan)': 36,
          Catatan: 'Contoh baris Bahan Kemas',
        },
      ];
      const wsTemplate = XLSX.utils.json_to_sheet(templateRows);
      wsTemplate['!cols'] = [
        { wch: 15 },
        { wch: 18 },
        { wch: 34 },
        { wch: 16 },
        { wch: 16 },
        { wch: 10 },
        { wch: 10 },
        { wch: 28 },
        { wch: 24 },
        { wch: 18 },
        { wch: 20 },
        { wch: 20 },
        { wch: 35 },
      ];
      XLSX.utils.book_append_sheet(wb, wsTemplate, 'Import_Retained_Bahan_Baku');
    } else {
      const templateRows = [
        {
          Kategori: 'Produk Jadi',
          'Kode Produk / Item': sampleMaster?.code || 'PJ0001-V1',
          'Nama Sampel': sampleMaster?.name || 'Brightening Niacinamide Serum - 20ml',
          'Nomor Batch': 'BNS202609A',
          Jumlah: 10,
          Satuan: sampleMaster?.unit || 'botol',
          'Lokasi Rak': 'Rack FG-01 (Suhu Terkendali)',
          'Kondisi Penyimpanan': sampleMaster?.storageCondition || 'Suhu Ruang (25°C)',
          'Kedaluwarsa (MM/YYYY)': '09/2028',
          'No. Lot Internal': '',
          'Tanggal Sampling': '',
          'Masa Simpan (Bulan)': '',
          Catatan: 'Produk Jadi: Retensi otomatis +1 tahun setelah kedaluwarsa.',
        },
        {
          Kategori: 'Bahan Baku',
          'Kode Produk / Item': 'RM-GLY-01',
          'Nama Sampel': 'Glycerin USP Kosmetik Grade',
          'Nomor Batch': 'GLY202609B',
          Jumlah: 500,
          Satuan: 'gram',
          'Lokasi Rak': 'Rack R-01 (Suhu Ruang 25°C)',
          'Kondisi Penyimpanan': 'Suhu Ruang (25°C)',
          'Kedaluwarsa (MM/YYYY)': '2028-09-30',
          'No. Lot Internal': 'LBB2609001',
          'Tanggal Sampling': '2026-09-01',
          'Masa Simpan (Bulan)': 36,
          Catatan: 'Contoh baris kategori Bahan Baku',
        },
      ];
      const wsTemplate = XLSX.utils.json_to_sheet(templateRows);
      wsTemplate['!cols'] = [
        { wch: 15 },
        { wch: 20 },
        { wch: 36 },
        { wch: 16 },
        { wch: 10 },
        { wch: 10 },
        { wch: 28 },
        { wch: 24 },
        { wch: 22 },
        { wch: 18 },
        { wch: 18 },
        { wch: 20 },
        { wch: 45 },
      ];
      XLSX.utils.book_append_sheet(wb, wsTemplate, 'Import_Retained_Sample');
    }

    if (scopeMode !== 'raw_material') {
      const masterRefRows =
        masterOptions.length > 0
          ? masterOptions.map((m) => ({
              'Kode Produk / SKU': m.code,
              'Nama Produk / Varian': m.name,
              Tipe: m.type === 'variant' ? 'Varian / SKU' : 'Produk Induk',
              Brand: m.brand || '-',
              Satuan: m.unit,
              'Kondisi Penyimpanan': m.storageCondition,
            }))
          : [
              {
                'Kode Produk / SKU': 'Belum ada data',
                'Nama Produk / Varian': 'Tambahkan produk terlebih dahulu di R&D -> Master Produk Jadi',
                Tipe: '-',
                Brand: '-',
                Satuan: '-',
                'Kondisi Penyimpanan': '-',
              },
            ];

      const wsMaster = XLSX.utils.json_to_sheet(masterRefRows);
      wsMaster['!cols'] = [
        { wch: 22 },
        { wch: 42 },
        { wch: 16 },
        { wch: 22 },
        { wch: 12 },
        { wch: 28 },
      ];
      XLSX.utils.book_append_sheet(wb, wsMaster, 'Master_Produk_Jadi');

      const packagingRefRows =
        masterPackaging.length > 0
          ? masterPackaging.map((pm) => ({
              'Kode Kemasan': pm.code,
              'Nama Kemasan': pm.name,
              Jenis: pm.type === 'secondary' ? 'Kemasan Sekunder' : 'Kemasan Primer',
              Satuan: pm.unit || 'Pcs',
            }))
          : [
              {
                'Kode Kemasan': 'Belum ada data',
                'Nama Kemasan': 'Tambahkan kemasan di R&D -> Bahan Kemas',
                Jenis: '-',
                Satuan: '-',
              },
            ];
      const wsPack = XLSX.utils.json_to_sheet(packagingRefRows);
      wsPack['!cols'] = [{ wch: 18 }, { wch: 40 }, { wch: 20 }, { wch: 12 }];
      XLSX.utils.book_append_sheet(wb, wsPack, 'Master_Kemasan');
    }

    const prefix =
      scopeMode === 'finished_goods'
        ? 'Template_Retained_Produk_Jadi'
        : scopeMode === 'raw_material'
        ? 'Template_Retained_Bahan_Baku'
        : 'Template_Import_Retained_Sample';
    XLSX.writeFile(wb, `${prefix}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError(null);
    setFileName(file.name);

    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setParseError('File Excel tidak memiliki sheet yang dapat dibaca.');
        setParsedRows([]);
        return;
      }

      const sheet = workbook.Sheets[firstSheetName];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });

      if (!rawRows || rawRows.length === 0) {
        setParseError('File Excel kosong atau tidak memiliki baris data.');
        setParsedRows([]);
        return;
      }

      const today = new Date().toISOString().slice(0, 10);

      const evaluated: ParsedImportRow[] = rawRows.map((row, idx) => {
        const category = parseCategory(findCellValue(row, ['kategori', 'category']), scopeMode);
        const rawCode = String(findCellValue(row, ['kodeproduk', 'kodeitem', 'kode', 'sku', 'samplecode', 'code']) ?? '').trim();
        const rawName = String(findCellValue(row, ['namasampel', 'namaproduk', 'nama', 'samplename', 'name']) ?? '').trim();
        const rawPackaging = String(findCellValue(row, ['kodekemasan', 'namakemasan', 'kemasan', 'packaging']) ?? '').trim();
        const batchNumber = String(findCellValue(row, ['nomorbatch', 'nobatch', 'batch']) ?? '').trim();
        const qtyRaw = findCellValue(row, ['jumlah', 'qty', 'quantity']);
        const quantity = Number(qtyRaw);
        const rawUnit = String(findCellValue(row, ['satuan', 'unit']) ?? '').trim();
        const rackLocation = String(findCellValue(row, ['lokasirak', 'rak', 'rack', 'lokasi']) ?? '').trim();
        const rawStorage = String(findCellValue(row, ['kondisipenyimpanan', 'suhu', 'kondisi', 'storage']) ?? '').trim();
        const rawExp = findCellValue(row, ['kedaluwarsa', 'expired', 'exp', 'expiration']);
        const rawLot = String(findCellValue(row, ['lotinternal', 'nolot', 'lot']) ?? '').trim();
        const rawSampling = findCellValue(row, ['tanggalsampling', 'tglsampling', 'sampling']);
        const rawRetentionMonths = Number(findCellValue(row, ['masasimpan', 'retention']));
        const notes = String(findCellValue(row, ['catatan', 'notes', 'keterangan']) ?? '').trim();

        const errors: string[] = [];

        if (scopeMode === 'finished_goods' && category !== 'finished_goods') {
          errors.push('Menu 3.1 hanya untuk kategori Produk Jadi');
        } else if (scopeMode === 'raw_material' && category === 'finished_goods') {
          errors.push('Menu 3.2 hanya untuk Bahan Baku / Bahan Kemas');
        }

        if (!batchNumber) errors.push('Nomor Batch wajib diisi');
        if (isNaN(quantity) || quantity <= 0) errors.push('Jumlah harus > 0');
        if (!rackLocation) errors.push('Lokasi Rak wajib diisi');

        if (category === 'finished_goods') {
          const matched =
            masterOptions.find((m) => rawCode && m.code.toLowerCase() === rawCode.toLowerCase()) ||
            masterOptions.find((m) => rawName && m.name.toLowerCase() === rawName.toLowerCase());

          if (!matched) {
            errors.push(
              masterOptions.length === 0
                ? 'Master Produk Jadi belum tersedia'
                : `Produk Jadi "${rawCode || rawName || '-'}" tidak cocok dengan Master Produk Jadi`
            );
          }

          let matchedPackaging: PackagingMaterial | undefined;
          if (rawPackaging) {
            matchedPackaging =
              masterPackaging.find((pm) => pm.code.toLowerCase() === rawPackaging.toLowerCase()) ||
              masterPackaging.find((pm) => pm.name.toLowerCase() === rawPackaging.toLowerCase());
            if (!matchedPackaging) {
              errors.push(`Kemasan "${rawPackaging}" tidak ditemukan di Master Kemasan`);
            }
          }

          const rawExpTrimmed = String(rawExp ?? '').trim();
          const expFromExcel = rawExpTrimmed ? parseMonthYearInput(rawExp) : null;
          const expFromBatch = !rawExpTrimmed ? parseBatchExpirationMonth(batchNumber, 2) : null;
          const expParsed = expFromExcel || expFromBatch;
          const expSource: 'excel' | 'batch' | undefined = expFromExcel ? 'excel' : expFromBatch ? 'batch' : undefined;

          if (rawExpTrimmed && !expFromExcel) {
            errors.push('Kedaluwarsa harus format Bulan/Tahun (MM/YYYY atau YYYY-MM)');
          } else if (!rawExpTrimmed && !expFromBatch) {
            errors.push('Isi Kedaluwarsa (MM/YYYY) atau gunakan kode bulan/tahun pada Nomor Batch');
          }

          const expMonth = expParsed?.yyyyMm || '';
          const expDate = expParsed?.isoEndDate || '';
          const deadline = expMonth ? addMonthsToEndOfMonth(expMonth, 12) : '';

          return {
            rowIndex: idx + 2,
            category: 'finished_goods',
            sampleCode: matched?.code || rawCode || '-',
            sampleName: matched?.name || rawName || '-',
            masterProductId: matched?.productId,
            masterVariantId: matched?.variantId,
            masterPackagingId: matchedPackaging?.id,
            packagingCode: matchedPackaging?.code,
            packagingName: matchedPackaging?.name,
            batchNumber,
            internalLotNumber: undefined,
            quantity: isNaN(quantity) ? 0 : quantity,
            unit: rawUnit || matched?.unit || 'pcs',
            rackLocation,
            storageCondition: rawStorage || matched?.storageCondition || 'Suhu Ruang (25°C)',
            samplingDate: undefined,
            expirationMonth: expMonth,
            expirationDate: expDate,
            expSource,
            retentionPeriodMonths: 12,
            retentionDeadlineDate: deadline,
            notes: notes || undefined,
            isValid: errors.length === 0,
            errorMsg: errors.join('; '),
          };
        }

        // Raw Material / Packaging
        if (!rawCode) errors.push('Kode Item wajib diisi');
        if (!rawName) errors.push('Nama Sampel wajib diisi');

        const isoExp = formatToISODate(rawExp) || parseMonthYearInput(rawExp)?.isoEndDate || '';
        if (!isoExp) errors.push('Tanggal Kedaluwarsa tidak valid');

        const isoSampling = formatToISODate(rawSampling) || today;
        const retMonths = !isNaN(rawRetentionMonths) && rawRetentionMonths > 0 ? rawRetentionMonths : 36;
        const deadline = calculateRetentionDeadline(isoSampling, retMonths, isoExp, category);

        return {
          rowIndex: idx + 2,
          category,
          sampleCode: rawCode,
          sampleName: rawName,
          batchNumber,
          internalLotNumber: rawLot || '-',
          quantity: isNaN(quantity) ? 0 : quantity,
          unit: rawUnit || 'gram',
          rackLocation,
          storageCondition: rawStorage || 'Suhu Ruang (25°C)',
          samplingDate: isoSampling,
          expirationDate: isoExp,
          retentionPeriodMonths: retMonths,
          retentionDeadlineDate: deadline,
          notes: notes || undefined,
          isValid: errors.length === 0,
          errorMsg: errors.join('; '),
        };
      });

      setParsedRows(evaluated);
    } catch (err: any) {
      setParseError(`Gagal membaca file Excel: ${err?.message || 'Format file tidak didukung'}`);
      setParsedRows([]);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const validRows = parsedRows.filter((r) => r.isValid);
  const invalidCount = parsedRows.length - validRows.length;

  const handleRequestImport = () => {
    if (validRows.length === 0) return;
    setPasswordInput('');
    setPasswordError(null);
    setShowConfirmPopup(true);
  };

  const handleConfirmImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validRows.length === 0) return;
    setPasswordError(null);
    setIsVerifying(true);
    try {
      const check = await verifyActiveAccountPassword(user, passwordInput);
      if (!check.valid) {
        setPasswordError(check.error || 'Kata sandi tidak sesuai.');
        return;
      }

      const payloads: Array<Omit<RetainedSampleRecord, 'id' | 'createdAt' | 'updatedAt' | 'stabilityMilestones'>> =
        validRows.map((r) => ({
          sampleCode: r.sampleCode,
          sampleName: r.sampleName,
          category: r.category,
          masterProductId: r.masterProductId,
          masterVariantId: r.masterVariantId,
          masterPackagingId: r.masterPackagingId,
          packagingCode: r.packagingCode,
          packagingName: r.packagingName,
          batchNumber: r.batchNumber,
          internalLotNumber: r.internalLotNumber,
          quantity: r.quantity,
          unit: r.unit,
          rackLocation: r.rackLocation,
          storageCondition: r.storageCondition,
          samplingDate: r.samplingDate,
          expirationMonth: r.expirationMonth,
          expirationDate: r.expirationDate,
          retentionPeriodMonths: r.retentionPeriodMonths,
          retentionDeadlineDate: r.retentionDeadlineDate,
          status: 'ACTIVE',
          sampledBy: activeOperatorName,
          sampledByNik: activeOperatorNik || undefined,
          notes: r.notes,
        }));
      await onImportComplete(payloads);
      setShowConfirmPopup(false);
      onClose();
    } catch (err: any) {
      setPasswordError(err?.message || 'Gagal mengimpor data ke database.');
    } finally {
      setIsVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white w-full max-w-4xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] animate-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-emerald-500/20 text-emerald-300 rounded-xl">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-sm">Import Data Retained Sample dari Excel</h3>
              <p className="text-[11px] text-slate-400">
                Pencocokan otomatis Master Produk Jadi &amp; batas retensi +1 tahun setelah kedaluwarsa
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white p-1 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-5">
          {/* Active Operator Lock Notice */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-700">
              <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span>Petugas Pencatat Import Otomatis:</span>
              <strong className="text-slate-900">
                {activeOperatorName}
                {activeOperatorNik ? ` (${activeOperatorNik})` : ''}
              </strong>
            </div>
            <span className="text-[11px] text-slate-500">
              {loadingMaster
                ? 'Memuat Master Produk Jadi...'
                : `${masterOptions.length} item Master Produk Jadi (Induk & Varian) siap dicocokkan`}
            </span>
          </div>

          {/* Step 1 & Step 2 Controls */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold text-slate-900">1. Unduh Template Excel (.xlsx)</h4>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                  Template sudah berisi sheet referensi daftar Kode &amp; Nama dari Master Produk Jadi agar mudah disalin.
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4 text-amber-600" />
                <span>Download Template Excel</span>
              </button>
            </div>

            <div className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/40 p-4 flex flex-col justify-between gap-3">
              <div>
                <h4 className="text-xs font-bold text-slate-900">2. Unggah File Excel (.xlsx / .xls / .csv)</h4>
                <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                  {fileName
                    ? `File terpilih: ${fileName}`
                    : 'Format kedaluwarsa Produk Jadi: MM/YYYY, atau kosongkan agar otomatis diambil dari Nomor Batch (+2 tahun).'}
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                <span>{fileName ? 'Ganti File Excel' : 'Pilih File Excel'}</span>
              </button>
            </div>
          </div>

          {parseError && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs text-rose-800 flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Preview Results */}
          {parsedRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-900">Pratinjau Hasil Pembacaan Excel</span>
                <div className="flex items-center gap-3 font-mono tabular-nums">
                  <span className="text-slate-600">Total: {parsedRows.length} baris</span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-bold text-emerald-700">Valid: {validRows.length}</span>
                  {invalidCount > 0 && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-bold text-rose-700">Bermasalah: {invalidCount}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600 sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3">Baris</th>
                        <th className="py-2.5 px-3">Kategori</th>
                        <th className="py-2.5 px-3">Kode &amp; Nama Sampel</th>
                        <th className="py-2.5 px-3">No. Batch</th>
                        <th className="py-2.5 px-3">Jumlah</th>
                        <th className="py-2.5 px-3">Lokasi Rak</th>
                        <th className="py-2.5 px-3">Kedaluwarsa</th>
                        <th className="py-2.5 px-3">Batas Retensi</th>
                        <th className="py-2.5 px-3">Validasi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedRows.map((row) => (
                        <tr key={row.rowIndex} className={row.isValid ? 'bg-white' : 'bg-rose-50/50'}>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500">#{row.rowIndex}</td>
                          <td className="py-2.5 px-3 font-semibold text-slate-700">
                            {row.category === 'finished_goods'
                              ? 'Produk Jadi'
                              : row.category === 'packaging'
                              ? 'Bahan Kemas'
                              : 'Bahan Baku'}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-slate-900">{row.sampleName}</div>
                            <div className="text-[11px] font-mono text-slate-500">{row.sampleCode}</div>
                            {row.packagingName && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Kemasan: <span className="font-semibold text-slate-700">{row.packagingName}</span>
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold text-slate-800">{row.batchNumber || '-'}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800">
                            {row.quantity} {row.unit}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{row.rackLocation || '-'}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                            <div>
                              {row.category === 'finished_goods'
                                ? formatMonthYearLabel(row.expirationMonth || '')
                                : row.expirationDate || '-'}
                            </div>
                            {row.expSource === 'batch' && (
                              <div className="text-[10px] font-sans font-semibold text-amber-700 mt-0.5">
                                Dari No. Bets (+2 thn)
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                            {row.retentionDeadlineDate || '-'}
                          </td>
                          <td className="py-2.5 px-3">
                            {row.isValid ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Siap Impor
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold text-rose-700">{row.errorMsg}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between gap-3">
          <div className="text-[11px] text-slate-500">
            Hanya baris berstatus <strong>Siap Impor</strong> yang akan disimpan.
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={validRows.length === 0}
              onClick={handleRequestImport}
              className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-black flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Import {validRows.length} Data Valid</span>
            </button>
          </div>
        </div>
      </div>

      {/* Standalone Password Confirmation Popup */}
      {showConfirmPopup && (
        <div className="fixed inset-0 z-70 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmImport}
            className="bg-white w-full max-w-md rounded-3xl shadow-2xl border border-slate-200 overflow-hidden animate-in zoom-in-95 duration-150"
          >
            <div className="px-6 py-4 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-emerald-500/20 text-emerald-300 rounded-xl">
                  <FileSpreadsheet className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-sm">Konfirmasi Import Data Excel</h4>
                  <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                    {validRows.length} data valid · {fileName || 'File Excel'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => setShowConfirmPopup(false)}
                className="text-slate-400 hover:text-white p-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Anda akan menyimpan{' '}
                <strong className="font-mono tabular-nums text-slate-900">{validRows.length}</strong> data sampel
                pertinggal baru ke database. Masukkan password akun aktif untuk melanjutkan.
              </p>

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
                onClick={() => setShowConfirmPopup(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={isVerifying}
                className="px-4 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isVerifying ? 'Mengimpor...' : 'Konfirmasi & Import'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
