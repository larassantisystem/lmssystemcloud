import {
  RetainedSampleRecord,
  RetainedSampleStats,
  RetainedSampleCategory,
  StabilityMilestone,
  RetainedAutoCleanupLog,
} from './types/retainedTypes';
import { Product } from '../../types';
import { generateUUID } from '../../utils/uuid';
import { cloudflareD1 } from '../../core/cloudflare/cloudflareClient';

const LEGACY_STORAGE_KEY = 'lsm_retained_samples_v1';
const LEGACY_CLEANUP_LOG_KEY = 'lsm_retained_cleanup_logs_v1';
const LEGACY_AUTO_CLEANUP_PREF_KEY = 'lsm_retained_auto_cleanup_enabled_v1';
const CONFIG_SEEDED_KEY = 'retained_seeded_v1';
const CONFIG_AUTO_CLEANUP_KEY = 'retained_auto_cleanup_enabled_v1';
const CONFIG_SCHEDULE_STD_24M_KEY = 'retained_schedule_std_24m_v1';
const CACHE_TTL_MS = 45_000;

export const STANDARD_STABILITY_MONTHS = [3, 6, 9, 12, 18, 24] as const;

export interface MasterProductOption {
  optionKey: string;
  type: 'product' | 'variant';
  productId: string;
  variantId?: string;
  code: string;
  name: string;
  productName: string;
  variantName?: string;
  brand: string;
  storageCondition: string;
  unit: string;
}

export function flattenMasterProducts(products: Product[]): MasterProductOption[] {
  const options: MasterProductOption[] = [];
  products.forEach((p) => {
    const pCode = (p.productCode || p.code || '').trim();
    const cleanUnit = (p.unit || 'pcs').split('(')[0].trim() || 'pcs';
    const storageCond = p.storageConditions?.trim() || 'Suhu Ruang (25°C)';

    if (pCode || p.name) {
      options.push({
        optionKey: `prod:${p.id}`,
        type: 'product',
        productId: p.id,
        code: pCode,
        name: p.name,
        productName: p.name,
        brand: p.brand || '',
        storageCondition: storageCond,
        unit: cleanUnit,
      });
    }

    if (Array.isArray(p.variants)) {
      p.variants.forEach((v) => {
        const vCode = (v.sku || v.variantCode || '').trim();
        const vName = (v.variantName || '').trim();
        if (!vCode && !vName) return;
        options.push({
          optionKey: `var:${v.id}`,
          type: 'variant',
          productId: p.id,
          variantId: v.id,
          code: vCode || pCode,
          name: vName ? `${p.name} - ${vName}` : p.name,
          productName: p.name,
          variantName: vName,
          brand: p.brand || '',
          storageCondition: storageCond,
          unit: cleanUnit,
        });
      });
    }
  });
  return options;
}

export function getEndOfMonthDate(yyyyMm: string): string {
  const match = String(yyyyMm || '').trim().match(/^(\d{4})-(\d{2})/);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return '';
  const lastDay = new Date(Date.UTC(year, month, 0));
  return lastDay.toISOString().slice(0, 10);
}

export function addMonthsToEndOfMonth(yyyyMm: string, monthsToAdd: number): string {
  const match = String(yyyyMm || '').trim().match(/^(\d{4})-(\d{2})/);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return '';
  // JS Date UTC month is 0-indexed: (month - 1) + monthsToAdd + 1 => day 0 gives last day of target month
  const target = new Date(Date.UTC(year, month + monthsToAdd, 0));
  return target.toISOString().slice(0, 10);
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  mei: 5, may: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  agu: 8, ags: 8, agustus: 8, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  okt: 10, oktober: 10, oct: 10, october: 10,
  nov: 11, november: 11,
  des: 12, desember: 12, dec: 12, december: 12,
};

export function parseMonthYearInput(rawVal: unknown): { yyyyMm: string; isoEndDate: string } | null {
  if (rawVal === null || rawVal === undefined) return null;

  if (typeof rawVal === 'number' && rawVal > 20000 && rawVal < 100000) {
    const jsDate = new Date(Math.round((rawVal - 25569) * 86400 * 1000));
    if (!isNaN(jsDate.getTime())) {
      const yyyyMm = jsDate.toISOString().slice(0, 7);
      return { yyyyMm, isoEndDate: getEndOfMonthDate(yyyyMm) };
    }
  }

  const str = String(rawVal).trim();
  if (!str) return null;

  // Excel numeric string
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const num = Number(str);
    if (num > 20000 && num < 100000) {
      const jsDate = new Date(Math.round((num - 25569) * 86400 * 1000));
      if (!isNaN(jsDate.getTime())) {
        const yyyyMm = jsDate.toISOString().slice(0, 7);
        return { yyyyMm, isoEndDate: getEndOfMonthDate(yyyyMm) };
      }
    }
  }

  // YYYY-MM or YYYY/MM or YYYY-MM-DD
  const ymd = str.match(/^(\d{4})[-\/](\d{1,2})(?:[-\/]\d{1,2})?$/);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    if (month >= 1 && month <= 12 && year >= 2000 && year <= 2100) {
      const yyyyMm = `${year}-${String(month).padStart(2, '0')}`;
      return { yyyyMm, isoEndDate: getEndOfMonthDate(yyyyMm) };
    }
  }

  // MM/YYYY or MM-YYYY
  const my = str.match(/^(\d{1,2})[-\/](\d{4})$/);
  if (my) {
    const month = Number(my[1]);
    const year = Number(my[2]);
    if (month >= 1 && month <= 12 && year >= 2000 && year <= 2100) {
      const yyyyMm = `${year}-${String(month).padStart(2, '0')}`;
      return { yyyyMm, isoEndDate: getEndOfMonthDate(yyyyMm) };
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = str.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})$/);
  if (dmy) {
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (month >= 1 && month <= 12 && year >= 2000 && year <= 2100) {
      const yyyyMm = `${year}-${String(month).padStart(2, '0')}`;
      return { yyyyMm, isoEndDate: getEndOfMonthDate(yyyyMm) };
    }
  }

  // "Jun 2028", "Juni 2028", "2028 Jun"
  const textMatch = str.toLowerCase().replace(/[,.]/g, ' ').match(/^([a-z]+)\s+(\d{4})$/);
  if (textMatch) {
    const mNum = MONTH_NAME_MAP[textMatch[1]];
    const year = Number(textMatch[2]);
    if (mNum && year >= 2000 && year <= 2100) {
      const yyyyMm = `${year}-${String(mNum).padStart(2, '0')}`;
      return { yyyyMm, isoEndDate: getEndOfMonthDate(yyyyMm) };
    }
  }

  return null;
}

const TWO_LETTER_MONTH: Record<string, number> = {
  JA: 1,
  FB: 2, FE: 2,
  MR: 3,
  AP: 4,
  ME: 5, MY: 5,
  JN: 6, JU: 6,
  JL: 7,
  AG: 8, AU: 8,
  SP: 9, SE: 9,
  OK: 10, OC: 10,
  NV: 11, NO: 11,
  DS: 12, DE: 12, DC: 12,
};

const BATCH_LETTER_MONTH: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6,
  G: 7, H: 8, I: 9, J: 10, K: 11, L: 12,
};

const BATCH_ROMAN_MONTH: Record<string, number> = {
  I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6,
  VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12,
};

export interface BatchParsedExpiry {
  prodYyyyMm: string;
  yyyyMm: string;
  isoEndDate: string;
}

function buildBatchExpiryResult(prodYear: number, prodMonth: number, yearsToAdd: number): BatchParsedExpiry | null {
  if (prodYear < 2015 || prodYear > 2060 || prodMonth < 1 || prodMonth > 12) return null;
  const prodYyyyMm = `${prodYear}-${String(prodMonth).padStart(2, '0')}`;
  const expYear = prodYear + yearsToAdd;
  const yyyyMm = `${expYear}-${String(prodMonth).padStart(2, '0')}`;
  const isoEndDate = getEndOfMonthDate(yyyyMm);
  if (!isoEndDate) return null;
  return { prodYyyyMm, yyyyMm, isoEndDate };
}

/**
 * Mengambil kode bulan & tahun dari Nomor Batch/Bets dan menambahkan +2 tahun (default).
 * Prioritas utama format baku pabrik: xxxxYYzz (contoh: 0199NV26 -> urut 0199, bulan NV=Nov, tahun 26=2026).
 * Juga mendukung format lain: YYYYMM, YYMM, MMYY, YY+Huruf (A-L), dan Romawi.
 */
export function parseBatchExpirationMonth(batchNumber: string, yearsToAdd = 2): BatchParsedExpiry | null {
  const clean = String(batchNumber || '').trim().toUpperCase();
  if (!clean) return null;

  // 0. Format baku pabrik: xxxxYYzz (4 digit urut + 2 huruf kode bulan + 2 digit tahun, misal 0199NV26)
  // Juga mendukung variasi panjang urut >= 2 digit dengan opsional pemisah (misal 0199-NV-26 atau 0199NV2026)
  const seqMonthYearMatch = clean.match(/(?:^|[^A-Z0-9])\d{2,6}[-\/.]?([A-Z]{2})[-\/.]?(20[1-4]\d|[1-4]\d)(?=$|[^A-Z0-9])/);
  if (seqMonthYearMatch) {
    const monthCode = seqMonthYearMatch[1];
    const month = TWO_LETTER_MONTH[monthCode];
    if (month) {
      const rawYear = seqMonthYearMatch[2];
      const year = rawYear.length === 4 ? Number(rawYear) : 2000 + Number(rawYear);
      const res = buildBatchExpiryResult(year, month, yearsToAdd);
      if (res) return res;
    }
  }

  // 1. YYYYMM (e.g. 202609, 2026-09, BNS202604B, BCH-20260917-A1)
  const yyyyMmMatch = clean.match(/(?:^|[^0-9])(20[1-4]\d)[-\/.]?(0[1-9]|1[0-2])/);
  if (yyyyMmMatch) {
    const res = buildBatchExpiryResult(Number(yyyyMmMatch[1]), Number(yyyyMmMatch[2]), yearsToAdd);
    if (res) return res;
  }

  // 2. YYMM (e.g. 2604, B260401A, FG260901, BTC-PCT-260901)
  const yyMmMatch = clean.match(/(?:^|[^0-9])([2-4]\d)[-\/.]?(0[1-9]|1[0-2])/);
  if (yyMmMatch) {
    const res = buildBatchExpiryResult(2000 + Number(yyMmMatch[1]), Number(yyMmMatch[2]), yearsToAdd);
    if (res) return res;
  }

  // 3. MMYY (e.g. 0426, 09/26, B042601)
  const mmYyMatch = clean.match(/(?:^|[^0-9])(0[1-9]|1[0-2])[-\/.]?([2-4]\d)/);
  if (mmYyMatch) {
    const res = buildBatchExpiryResult(2000 + Number(mmYyMatch[2]), Number(mmYyMatch[1]), yearsToAdd);
    if (res) return res;
  }

  // 4a. YYYY + Letter A-L or YY + Letter A-L (e.g. 26D01, B26I03, 2026-D-01)
  const yrLetterMatch = clean.match(/(?:^|[^0-9])(20[1-4]\d|[2-4]\d)[-\/.]?([A-L])(?=$|[^A-Z])/);
  if (yrLetterMatch) {
    const rawYear = yrLetterMatch[1];
    const year = rawYear.length === 4 ? Number(rawYear) : 2000 + Number(rawYear);
    const month = BATCH_LETTER_MONTH[yrLetterMatch[2]];
    const res = buildBatchExpiryResult(year, month, yearsToAdd);
    if (res) return res;
  }

  // 4b. Letter A-L + separator + Year (e.g. D-26-01, IV/26 handled below, I/2026)
  const letterYrMatch = clean.match(/(?:^|[^A-Z])([A-L])[-\/.](20[1-4]\d|[2-4]\d)(?=$|[^0-9])/);
  if (letterYrMatch) {
    const rawYear = letterYrMatch[2];
    const year = rawYear.length === 4 ? Number(rawYear) : 2000 + Number(rawYear);
    const month = BATCH_LETTER_MONTH[letterYrMatch[1]];
    const res = buildBatchExpiryResult(year, month, yearsToAdd);
    if (res) return res;
  }

  // 5a. Roman month + separator + Year (e.g. 01/IV/26, B-IX-2026)
  const romanYrMatch = clean.match(/(?:^|[^A-Z])(XII|XI|IX|VIII|VII|VI|IV|III|II|I|X|V)[-\/.](20[1-4]\d|[2-4]\d)(?=$|[^0-9])/);
  if (romanYrMatch) {
    const rawYear = romanYrMatch[2];
    const year = rawYear.length === 4 ? Number(rawYear) : 2000 + Number(rawYear);
    const month = BATCH_ROMAN_MONTH[romanYrMatch[1]];
    const res = buildBatchExpiryResult(year, month, yearsToAdd);
    if (res) return res;
  }

  // 5b. Year + separator + Roman month (e.g. 26/IV/01, 2026-IX-01)
  const yrRomanMatch = clean.match(/(?:^|[^0-9])(20[1-4]\d|[2-4]\d)[-\/.](XII|XI|IX|VIII|VII|VI|IV|III|II|I|X|V)(?=$|[^A-Z])/);
  if (yrRomanMatch) {
    const rawYear = yrRomanMatch[1];
    const year = rawYear.length === 4 ? Number(rawYear) : 2000 + Number(rawYear);
    const month = BATCH_ROMAN_MONTH[yrRomanMatch[2]];
    const res = buildBatchExpiryResult(year, month, yearsToAdd);
    if (res) return res;
  }

  return null;
}

export function formatMonthYearLabel(yyyyMmOrIso: string): string {
  const match = String(yyyyMmOrIso || '').trim().match(/^(\d{4})-(\d{2})/);
  if (!match) return yyyyMmOrIso || '-';
  return `${match[2]}/${match[1]}`;
}

export function formatExpirationDisplay(sample: RetainedSampleRecord): string {
  if (sample.category === 'finished_goods') {
    const ym = sample.expirationMonth || (sample.expirationDate ? sample.expirationDate.slice(0, 7) : '');
    return ym ? formatMonthYearLabel(ym) : '-';
  }
  return sample.expirationDate || '-';
}

export function calculateRetentionDeadline(
  samplingDate: string | undefined,
  retentionPeriodMonths: number,
  fallbackExpiryDate?: string,
  category?: RetainedSampleCategory,
  expirationMonth?: string
): string {
  if (category === 'finished_goods') {
    const ym = expirationMonth || (fallbackExpiryDate ? fallbackExpiryDate.slice(0, 7) : '');
    const postExpiry = addMonthsToEndOfMonth(ym, 12);
    if (postExpiry) return postExpiry;
  }

  const base = samplingDate ? new Date(`${samplingDate}T00:00:00Z`) : new Date();
  if (isNaN(base.getTime())) {
    return fallbackExpiryDate || new Date().toISOString().slice(0, 10);
  }
  const months = Math.max(1, Number(retentionPeriodMonths) || 36);
  base.setUTCMonth(base.getUTCMonth() + months);
  return base.toISOString().slice(0, 10);
}

export function getDaysRemaining(targetDate: string, todayStr?: string): number {
  const today = todayStr || new Date().toISOString().slice(0, 10);
  const normalizedTarget = /^\d{4}-\d{2}$/.test(String(targetDate || '').trim())
    ? getEndOfMonthDate(targetDate)
    : targetDate;
  const t1 = new Date(`${today}T00:00:00Z`).getTime();
  const t2 = new Date(`${normalizedTarget}T00:00:00Z`).getTime();
  if (isNaN(t1) || isNaN(t2)) return 9999;
  return Math.ceil((t2 - t1) / 86400000);
}

const defaultSeedSamples: RetainedSampleRecord[] = [
  {
    id: 'ret-001',
    sampleCode: 'RM-GLY-01',
    sampleName: 'Glycerin USP Kosmetik Grade',
    category: 'raw_material',
    batchNumber: 'GLY202603A',
    internalLotNumber: 'LBB2603001',
    quantity: 500,
    unit: 'gram',
    rackLocation: 'Rack R-01 (Suhu Ruang 25°C)',
    storageCondition: 'Suhu Ruang (25°C / 60%RH)',
    samplingDate: '2026-03-01',
    expirationDate: '2028-03-01',
    retentionPeriodMonths: 36,
    retentionDeadlineDate: '2029-03-01',
    status: 'ACTIVE',
    sampledBy: 'Ayu (QC Lab)',
    notes: 'Sampel pertinggal kedatangan gudang batch pertama.',
    createdAt: '2026-03-01T08:00:00Z',
    updatedAt: '2026-03-01T08:00:00Z',
    stabilityMilestones: [
      { id: 'm-1', milestoneName: '3 Bulan', targetDate: '2026-06', status: 'PASSED', testedBy: 'Budi (QC)', testedDate: '2026-06-02', notes: 'Fisik & pH stabil.' },
      { id: 'm-2', milestoneName: '6 Bulan', targetDate: '2026-09', status: 'PASSED', testedBy: 'Budi (QC)', testedDate: '2026-09-03', notes: 'Memenuhi spesifikasi USP.' },
      { id: 'm-3', milestoneName: '9 Bulan', targetDate: '2026-12', status: 'PENDING' },
      { id: 'm-4', milestoneName: '12 Bulan', targetDate: '2027-03', status: 'PENDING' },
      { id: 'm-5', milestoneName: '18 Bulan', targetDate: '2027-09', status: 'PENDING' },
      { id: 'm-6', milestoneName: '24 Bulan', targetDate: '2028-03', status: 'PENDING' },
    ],
  },
  {
    id: 'ret-002',
    sampleCode: 'PJ0001-V1',
    sampleName: 'Brightening Niacinamide Serum - Botol 20ml',
    category: 'finished_goods',
    batchNumber: 'BNS202604B',
    quantity: 10,
    unit: 'botol',
    rackLocation: 'Rack FG-02 (Suhu Terkendali)',
    storageCondition: 'Suhu Ruang (25°C Terlindung Cahaya)',
    expirationMonth: '2028-04',
    expirationDate: '2028-04-30',
    retentionPeriodMonths: 12,
    retentionDeadlineDate: '2029-04-30',
    status: 'ACTIVE',
    sampledBy: 'Siti (QA Manager)',
    notes: 'Sampel pertinggal produk jadi (retensi +1 tahun setelah bulan kedaluwarsa).',
    createdAt: '2026-04-10T10:00:00Z',
    updatedAt: '2026-04-10T10:00:00Z',
    stabilityMilestones: [
      { id: 'm-201', milestoneName: '3 Bulan', targetDate: '2026-07', status: 'PASSED', testedBy: 'Ayu (QC)', testedDate: '2026-07-11', notes: 'Viskositas & warna stabil.' },
      { id: 'm-202', milestoneName: '6 Bulan', targetDate: '2026-10', status: 'PENDING' },
      { id: 'm-203', milestoneName: '9 Bulan', targetDate: '2027-01', status: 'PENDING' },
      { id: 'm-204', milestoneName: '12 Bulan', targetDate: '2027-04', status: 'PENDING' },
      { id: 'm-205', milestoneName: '18 Bulan', targetDate: '2027-10', status: 'PENDING' },
      { id: 'm-206', milestoneName: '24 Bulan', targetDate: '2028-04', status: 'PENDING' },
    ],
  },
  {
    id: 'ret-003',
    sampleCode: 'PK-BTL-05',
    sampleName: 'Botol Pipet Amber 30ml',
    category: 'packaging',
    batchNumber: 'BTL202501C',
    internalLotNumber: 'LBK2501008',
    quantity: 12,
    unit: 'pcs',
    rackLocation: 'Rack K-04 (Gudang Kemas)',
    storageCondition: 'Suhu Ruang Kering',
    samplingDate: '2025-01-10',
    expirationDate: '2027-01-10',
    retentionPeriodMonths: 24,
    retentionDeadlineDate: '2027-01-10',
    status: 'EXPIRING_SOON',
    sampledBy: 'Rizky (QC Kemas)',
    notes: 'Contoh pertinggal botol primer mendekati batas waktu retensi 24 bulan.',
    createdAt: '2025-01-10T09:00:00Z',
    updatedAt: '2025-01-10T09:00:00Z',
    stabilityMilestones: [
      { id: 'm-301', milestoneName: '3 Bulan', targetDate: '2025-04', status: 'PASSED', testedBy: 'Rizky (QC)', testedDate: '2025-04-12', notes: 'Kemasan baik.' },
      { id: 'm-302', milestoneName: '6 Bulan', targetDate: '2025-07', status: 'PASSED', testedBy: 'Rizky (QC)', testedDate: '2025-07-11', notes: 'Segel & warna konsisten.' },
      { id: 'm-303', milestoneName: '9 Bulan', targetDate: '2025-10', status: 'PASSED', testedBy: 'Rizky (QC)', testedDate: '2025-10-12', notes: 'Tidak ada perubahan bentuk.' },
      { id: 'm-304', milestoneName: '12 Bulan', targetDate: '2026-01', status: 'PASSED', testedBy: 'Rizky (QC)', testedDate: '2026-01-12', notes: 'Ulir tutup & pipet kedap.' },
      { id: 'm-305', milestoneName: '18 Bulan', targetDate: '2026-07', status: 'PENDING' },
      { id: 'm-306', milestoneName: '24 Bulan', targetDate: '2027-01', status: 'PENDING' },
    ],
  },
];

export function buildStandardStabilityMilestones(anchorYm: string, idPrefix?: string): StabilityMilestone[] {
  const cleanYm = /^\d{4}-\d{2}/.test(anchorYm) ? anchorYm.slice(0, 7) : new Date().toISOString().slice(0, 7);
  const prefix = idPrefix || generateUUID().slice(0, 6);
  return STANDARD_STABILITY_MONTHS.map((months) => ({
    id: `m-${prefix}-${months}m`,
    milestoneName: `${months} Bulan`,
    targetDate: addMonthsToEndOfMonth(cleanYm, months).slice(0, 7),
    status: 'PENDING' as const,
  }));
}

function resolveSampleAnchorMonth(sample: Pick<RetainedSampleRecord, 'category' | 'batchNumber' | 'samplingDate' | 'createdAt'>): string {
  if (sample.category === 'finished_goods') {
    const parsed = parseBatchExpirationMonth(sample.batchNumber || '', 2);
    if (parsed?.prodYyyyMm) return parsed.prodYyyyMm;
    return (sample.createdAt || new Date().toISOString()).slice(0, 7);
  }
  return (sample.samplingDate || sample.createdAt || new Date().toISOString()).slice(0, 7);
}

function extractMilestoneMonthNumber(name: string): number | null {
  const match = String(name || '').trim().match(/^(\d+)\s*bulan$/i);
  return match ? Number(match[1]) : null;
}

export function standardizeMilestonesTo24Months(sample: RetainedSampleRecord): {
  milestones: StabilityMilestone[];
  changed: boolean;
} {
  const anchorYm = resolveSampleAnchorMonth(sample);
  const uidPrefix = generateUUID().slice(0, 6);
  const currentList = Array.isArray(sample.stabilityMilestones) ? sample.stabilityMilestones : [];

  let changed = false;
  const byMonth = new Map<number, StabilityMilestone>();
  const customMilestones: StabilityMilestone[] = [];

  for (const m of currentList) {
    const normTarget = /^\d{4}-\d{2}/.test(String(m.targetDate || ''))
      ? String(m.targetDate).slice(0, 7)
      : m.targetDate;
    if (normTarget !== m.targetDate) {
      changed = true;
    }
    const normalized: StabilityMilestone = { ...m, targetDate: normTarget };
    const monthNum = extractMilestoneMonthNumber(normalized.milestoneName);
    if (monthNum && (STANDARD_STABILITY_MONTHS as readonly number[]).includes(monthNum) && !byMonth.has(monthNum)) {
      byMonth.set(monthNum, { ...normalized, milestoneName: `${monthNum} Bulan` });
    } else {
      customMilestones.push(normalized);
    }
  }

  for (const months of STANDARD_STABILITY_MONTHS) {
    if (!byMonth.has(months)) {
      changed = true;
      byMonth.set(months, {
        id: `m-${uidPrefix}-${months}m`,
        milestoneName: `${months} Bulan`,
        targetDate: addMonthsToEndOfMonth(anchorYm, months).slice(0, 7),
        status: 'PENDING',
      });
    }
  }

  const standardSorted = STANDARD_STABILITY_MONTHS.map((m) => byMonth.get(m)!);
  const merged = [...standardSorted, ...customMilestones].sort((a, b) => {
    const cmpDate = (a.targetDate || '').localeCompare(b.targetDate || '');
    if (cmpDate !== 0) return cmpDate;
    const mA = extractMilestoneMonthNumber(a.milestoneName) ?? 9999;
    const mB = extractMilestoneMonthNumber(b.milestoneName) ?? 9999;
    return mA - mB;
  });

  return { milestones: merged, changed };
}

function buildDefaultRecord(
  data: Omit<RetainedSampleRecord, 'id' | 'createdAt' | 'updatedAt' | 'stabilityMilestones'> & {
    stabilityMilestones?: StabilityMilestone[];
  },
  nowIso: string
): RetainedSampleRecord {
  const isFinishedGoods = data.category === 'finished_goods';
  const anchorDate = (!isFinishedGoods && data.samplingDate) ? data.samplingDate : nowIso.slice(0, 10);

  let expMonth = data.expirationMonth;
  let expDate = data.expirationDate;

  if (isFinishedGoods) {
    expMonth = expMonth || (expDate ? expDate.slice(0, 7) : nowIso.slice(0, 7));
    expDate = getEndOfMonthDate(expMonth) || expDate || nowIso.slice(0, 10);
  }

  const retentionMonths = isFinishedGoods ? 12 : (Number(data.retentionPeriodMonths) || 36);
  const retentionDeadlineDate =
    data.retentionDeadlineDate ||
    calculateRetentionDeadline(anchorDate, retentionMonths, expDate, data.category, expMonth);

  const baseTime = new Date(`${anchorDate}T00:00:00Z`).getTime() || Date.now();
  const addDays = (days: number) => new Date(baseTime + days * 86400000).toISOString().slice(0, 10);

  const anchorYm = resolveSampleAnchorMonth({
    category: data.category,
    batchNumber: data.batchNumber,
    samplingDate: isFinishedGoods ? undefined : anchorDate,
    createdAt: nowIso,
  });
  const defaultMilestones = buildStandardStabilityMilestones(anchorYm);

  return {
    id: `ret-${generateUUID().slice(0, 8)}`,
    sampleCode: data.sampleCode,
    sampleName: data.sampleName,
    category: data.category,
    masterProductId: data.masterProductId,
    masterVariantId: data.masterVariantId,
    masterPackagingId: data.masterPackagingId,
    packagingCode: data.packagingCode,
    packagingName: data.packagingName,
    batchNumber: data.batchNumber,
    internalLotNumber: isFinishedGoods ? undefined : (data.internalLotNumber || '-'),
    quantity: Number(data.quantity) || 0,
    unit: data.unit || 'pcs',
    rackLocation: data.rackLocation || 'Rack Utama-01',
    storageCondition: data.storageCondition || 'Suhu Ruang (25°C)',
    samplingDate: isFinishedGoods ? undefined : anchorDate,
    expirationDate: expDate || addDays(730),
    expirationMonth: isFinishedGoods ? expMonth : undefined,
    retentionPeriodMonths: retentionMonths,
    retentionDeadlineDate,
    status: data.status || 'ACTIVE',
    sampledBy: data.sampledBy || 'Staf QC',
    sampledByNik: data.sampledByNik,
    notes: data.notes,
    createdAt: nowIso,
    updatedAt: nowIso,
    stabilityMilestones: data.stabilityMilestones || defaultMilestones,
  };
}

let schemaInitPromise: Promise<void> | null = null;
let samplesCache: { ts: number; data: RetainedSampleRecord[] } | null = null;
let cleanupLogsCache: { ts: number; data: RetainedAutoCleanupLog[] } | null = null;
let autoCleanupPrefCache: { ts: number; enabled: boolean } | null = null;

async function ensureRetainedD1Schema(): Promise<void> {
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      await cloudflareD1.query(`
        CREATE TABLE IF NOT EXISTS retained_samples (
          id TEXT PRIMARY KEY,
          sample_code TEXT NOT NULL,
          sample_name TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'finished_goods',
          master_product_id TEXT,
          master_variant_id TEXT,
          master_packaging_id TEXT,
          packaging_code TEXT,
          packaging_name TEXT,
          batch_number TEXT NOT NULL,
          internal_lot_number TEXT,
          quantity REAL NOT NULL DEFAULT 0,
          unit TEXT NOT NULL DEFAULT 'pcs',
          rack_location TEXT NOT NULL,
          storage_condition TEXT NOT NULL DEFAULT 'Suhu Ruang (25°C)',
          sampling_date TEXT,
          expiration_date TEXT NOT NULL,
          expiration_month TEXT,
          retention_period_months INTEGER NOT NULL DEFAULT 12,
          retention_deadline_date TEXT,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          stability_milestones_json TEXT DEFAULT '[]',
          sampled_by TEXT NOT NULL,
          sampled_by_nik TEXT,
          notes TEXT,
          disposal_date TEXT,
          disposal_reason TEXT,
          disposed_by TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      await cloudflareD1.query(`
        CREATE TABLE IF NOT EXISTS retained_cleanup_logs (
          id TEXT PRIMARY KEY,
          sample_code TEXT NOT NULL,
          sample_name TEXT NOT NULL,
          batch_number TEXT NOT NULL,
          rack_location TEXT,
          retention_deadline_date TEXT,
          cleaned_at TEXT NOT NULL,
          reason TEXT
        );
      `);
      await cloudflareD1.query(`
        CREATE TABLE IF NOT EXISTS app_system_config (
          config_key TEXT PRIMARY KEY,
          config_value TEXT NOT NULL,
          env_fingerprint TEXT,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
    })().catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }
  return schemaInitPromise;
}

function parseMilestonesJson(raw: unknown): StabilityMilestone[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function mapRowToSample(row: any): RetainedSampleRecord {
  return {
    id: String(row.id),
    sampleCode: String(row.sample_code || ''),
    sampleName: String(row.sample_name || ''),
    category: (row.category || 'finished_goods') as RetainedSampleCategory,
    masterProductId: row.master_product_id || undefined,
    masterVariantId: row.master_variant_id || undefined,
    masterPackagingId: row.master_packaging_id || undefined,
    packagingCode: row.packaging_code || undefined,
    packagingName: row.packaging_name || undefined,
    batchNumber: String(row.batch_number || ''),
    internalLotNumber: row.internal_lot_number || undefined,
    quantity: Number(row.quantity) || 0,
    unit: String(row.unit || 'pcs'),
    rackLocation: String(row.rack_location || ''),
    storageCondition: String(row.storage_condition || 'Suhu Ruang (25°C)'),
    samplingDate: row.sampling_date || undefined,
    expirationDate: String(row.expiration_date || ''),
    expirationMonth: row.expiration_month || undefined,
    retentionPeriodMonths: Number(row.retention_period_months) || 12,
    retentionDeadlineDate: row.retention_deadline_date || undefined,
    status: (row.status || 'ACTIVE') as RetainedSampleRecord['status'],
    stabilityMilestones: parseMilestonesJson(row.stability_milestones_json),
    sampledBy: String(row.sampled_by || 'Staf QC'),
    sampledByNik: row.sampled_by_nik || undefined,
    notes: row.notes || undefined,
    disposalDate: row.disposal_date || undefined,
    disposalReason: row.disposal_reason || undefined,
    disposedBy: row.disposed_by || undefined,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
  };
}

function mapRowToCleanupLog(row: any): RetainedAutoCleanupLog {
  return {
    id: String(row.id),
    sampleCode: String(row.sample_code || ''),
    sampleName: String(row.sample_name || ''),
    batchNumber: String(row.batch_number || ''),
    rackLocation: String(row.rack_location || ''),
    retentionDeadlineDate: String(row.retention_deadline_date || ''),
    cleanedAt: String(row.cleaned_at || new Date().toISOString()),
    reason: String(row.reason || ''),
  };
}

async function insertSampleRow(rec: RetainedSampleRecord): Promise<void> {
  await cloudflareD1.query(
    `INSERT OR REPLACE INTO retained_samples (
      id, sample_code, sample_name, category,
      master_product_id, master_variant_id, master_packaging_id, packaging_code, packaging_name,
      batch_number, internal_lot_number, quantity, unit, rack_location, storage_condition,
      sampling_date, expiration_date, expiration_month, retention_period_months, retention_deadline_date,
      status, stability_milestones_json, sampled_by, sampled_by_nik, notes,
      disposal_date, disposal_reason, disposed_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      rec.id,
      rec.sampleCode,
      rec.sampleName,
      rec.category,
      rec.masterProductId ?? null,
      rec.masterVariantId ?? null,
      rec.masterPackagingId ?? null,
      rec.packagingCode ?? null,
      rec.packagingName ?? null,
      rec.batchNumber,
      rec.internalLotNumber ?? null,
      rec.quantity,
      rec.unit,
      rec.rackLocation,
      rec.storageCondition,
      rec.samplingDate ?? null,
      rec.expirationDate,
      rec.expirationMonth ?? null,
      rec.retentionPeriodMonths,
      rec.retentionDeadlineDate ?? null,
      rec.status,
      JSON.stringify(rec.stabilityMilestones || []),
      rec.sampledBy,
      rec.sampledByNik ?? null,
      rec.notes ?? null,
      rec.disposalDate ?? null,
      rec.disposalReason ?? null,
      rec.disposedBy ?? null,
      rec.createdAt,
      rec.updatedAt,
    ]
  );
}

async function insertCleanupLogRow(log: RetainedAutoCleanupLog): Promise<void> {
  await cloudflareD1.query(
    `INSERT OR IGNORE INTO retained_cleanup_logs (
      id, sample_code, sample_name, batch_number, rack_location, retention_deadline_date, cleaned_at, reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      log.id,
      log.sampleCode,
      log.sampleName,
      log.batchNumber,
      log.rackLocation,
      log.retentionDeadlineDate,
      log.cleanedAt,
      log.reason,
    ]
  );
}

async function seedOrMigrateIfFirstTime(): Promise<RetainedSampleRecord[] | null> {
  const cfgRes = await cloudflareD1.query(
    `SELECT config_value FROM app_system_config WHERE config_key = ? LIMIT 1`,
    [CONFIG_SEEDED_KEY]
  );
  if (cfgRes.results && cfgRes.results.length > 0) {
    return null;
  }

  let initialSamples: RetainedSampleRecord[] = defaultSeedSamples;
  let initialLogs: RetainedAutoCleanupLog[] = [];
  let legacyPref: string | null = null;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const rawSamples = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (rawSamples) {
        const parsed = JSON.parse(rawSamples);
        if (Array.isArray(parsed) && parsed.length > 0) {
          initialSamples = parsed;
        }
      }
      const rawLogs = localStorage.getItem(LEGACY_CLEANUP_LOG_KEY);
      if (rawLogs) {
        const parsedLogs = JSON.parse(rawLogs);
        if (Array.isArray(parsedLogs)) {
          initialLogs = parsedLogs;
        }
      }
      legacyPref = localStorage.getItem(LEGACY_AUTO_CLEANUP_PREF_KEY);
    } catch {
      // ignore localStorage read errors
    }
  }

  for (const rec of initialSamples) {
    await insertSampleRow(rec);
  }
  for (const log of initialLogs) {
    await insertCleanupLogRow(log);
  }
  if (legacyPref !== null) {
    await cloudflareD1.query(
      `INSERT OR IGNORE INTO app_system_config (config_key, config_value, updated_at) VALUES (?, ?, ?)`,
      [CONFIG_AUTO_CLEANUP_KEY, legacyPref, new Date().toISOString()]
    );
  }
  await cloudflareD1.query(
    `INSERT OR REPLACE INTO app_system_config (config_key, config_value, updated_at) VALUES (?, ?, ?)`,
    [CONFIG_SEEDED_KEY, 'true', new Date().toISOString()]
  );

  return initialSamples;
}

export const retainedService = {
  invalidateCache: (): void => {
    samplesCache = null;
    cleanupLogsCache = null;
  },

  isAutoCleanupEnabled: async (forceRefresh = false): Promise<boolean> => {
    if (!forceRefresh && autoCleanupPrefCache && Date.now() - autoCleanupPrefCache.ts < CACHE_TTL_MS) {
      return autoCleanupPrefCache.enabled;
    }
    await ensureRetainedD1Schema();
    const res = await cloudflareD1.query(
      `SELECT config_value FROM app_system_config WHERE config_key = ? LIMIT 1`,
      [CONFIG_AUTO_CLEANUP_KEY]
    );
    const val = res.results?.[0]?.config_value;
    const enabled = val === undefined || val === null ? true : String(val) === 'true';
    autoCleanupPrefCache = { ts: Date.now(), enabled };
    return enabled;
  },

  setAutoCleanupEnabled: async (enabled: boolean): Promise<void> => {
    await ensureRetainedD1Schema();
    await cloudflareD1.query(
      `INSERT OR REPLACE INTO app_system_config (config_key, config_value, updated_at) VALUES (?, ?, ?)`,
      [CONFIG_AUTO_CLEANUP_KEY, String(enabled), new Date().toISOString()]
    );
    autoCleanupPrefCache = { ts: Date.now(), enabled };
  },

  getAutoCleanupLogs: async (forceRefresh = false): Promise<RetainedAutoCleanupLog[]> => {
    if (!forceRefresh && cleanupLogsCache && Date.now() - cleanupLogsCache.ts < CACHE_TTL_MS) {
      return cleanupLogsCache.data;
    }
    await ensureRetainedD1Schema();
    const res = await cloudflareD1.query(
      `SELECT * FROM retained_cleanup_logs ORDER BY cleaned_at DESC LIMIT 100`
    );
    const logs = (res.results || []).map(mapRowToCleanupLog);
    cleanupLogsCache = { ts: Date.now(), data: logs };
    return logs;
  },

  clearAutoCleanupLogs: async (): Promise<void> => {
    await ensureRetainedD1Schema();
    await cloudflareD1.query(`DELETE FROM retained_cleanup_logs`);
    cleanupLogsCache = { ts: Date.now(), data: [] };
  },

  getEffectiveDeadline: (sample: RetainedSampleRecord): string => {
    if (sample.retentionDeadlineDate) return sample.retentionDeadlineDate;
    return calculateRetentionDeadline(
      sample.samplingDate,
      sample.retentionPeriodMonths,
      sample.expirationDate,
      sample.category,
      sample.expirationMonth
    );
  },

  processAutoRetentionCleanup: async (
    samples: RetainedSampleRecord[]
  ): Promise<{
    remaining: RetainedSampleRecord[];
    cleanedCount: number;
    newlyCleaned: RetainedAutoCleanupLog[];
  }> => {
    const today = new Date().toISOString().slice(0, 10);
    const autoEnabled = await retainedService.isAutoCleanupEnabled();

    if (!autoEnabled) {
      return { remaining: samples, cleanedCount: 0, newlyCleaned: [] };
    }

    const newlyCleaned: RetainedAutoCleanupLog[] = [];
    const expiredIds: string[] = [];
    const remaining: RetainedSampleRecord[] = [];

    samples.forEach((s) => {
      const deadline = retainedService.getEffectiveDeadline(s);
      if (deadline < today) {
        expiredIds.push(s.id);
        newlyCleaned.push({
          id: `clean-${generateUUID().slice(0, 8)}`,
          sampleCode: s.sampleCode,
          sampleName: s.sampleName,
          batchNumber: s.batchNumber,
          rackLocation: s.rackLocation,
          retentionDeadlineDate: deadline,
          cleanedAt: new Date().toISOString(),
          reason:
            s.category === 'finished_goods'
              ? `Masa retensi produk jadi (1 tahun setelah kedaluwarsa) berakhir pada ${deadline}.`
              : `Masa simpan retensi (${s.retentionPeriodMonths} bulan) berakhir pada ${deadline}.`,
        });
      } else {
        remaining.push(s);
      }
    });

    if (newlyCleaned.length > 0) {
      for (const log of newlyCleaned) {
        await insertCleanupLogRow(log);
      }
      for (const id of expiredIds) {
        await cloudflareD1.query(`DELETE FROM retained_samples WHERE id = ?`, [id]);
      }
      cleanupLogsCache = null;
      samplesCache = { ts: Date.now(), data: remaining };
    }

    return { remaining, cleanedCount: newlyCleaned.length, newlyCleaned };
  },

  getSamples: async (runAutoCleanup = true, forceRefresh = false): Promise<RetainedSampleRecord[]> => {
    await ensureRetainedD1Schema();

    let list: RetainedSampleRecord[];
    if (!forceRefresh && samplesCache && Date.now() - samplesCache.ts < CACHE_TTL_MS) {
      list = samplesCache.data;
    } else {
      const res = await cloudflareD1.query(
        `SELECT * FROM retained_samples ORDER BY created_at DESC`
      );
      list = (res.results || []).map(mapRowToSample);

      if (list.length === 0) {
        const seeded = await seedOrMigrateIfFirstTime();
        if (seeded && seeded.length > 0) {
          list = seeded;
        }
      }

      // Idempotent one-time standardization of existing records to standard 3, 6, 9, 12, 18, 24 Bulan schedule
      if (list.length > 0) {
        const stdRes = await cloudflareD1.query(
          `SELECT config_value FROM app_system_config WHERE config_key = ? LIMIT 1`,
          [CONFIG_SCHEDULE_STD_24M_KEY]
        );
        if (!stdRes.results || stdRes.results.length === 0) {
          const nextList: RetainedSampleRecord[] = [];
          for (const rec of list) {
            const { milestones, changed } = standardizeMilestonesTo24Months(rec);
            if (changed) {
              const updatedRec: RetainedSampleRecord = {
                ...rec,
                stabilityMilestones: milestones,
                updatedAt: new Date().toISOString(),
              };
              await insertSampleRow(updatedRec);
              nextList.push(updatedRec);
            } else {
              nextList.push(rec);
            }
          }
          list = nextList;
          await cloudflareD1.query(
            `INSERT OR REPLACE INTO app_system_config (config_key, config_value, updated_at) VALUES (?, ?, ?)`,
            [CONFIG_SCHEDULE_STD_24M_KEY, 'true', new Date().toISOString()]
          );
        }
      }

      samplesCache = { ts: Date.now(), data: list };
    }

    if (runAutoCleanup) {
      const { remaining } = await retainedService.processAutoRetentionCleanup(list);
      return remaining;
    }
    return list;
  },

  createSample: async (
    data: Omit<RetainedSampleRecord, 'id' | 'createdAt' | 'updatedAt' | 'stabilityMilestones'> & {
      stabilityMilestones?: StabilityMilestone[];
    }
  ): Promise<RetainedSampleRecord> => {
    await ensureRetainedD1Schema();
    const now = new Date().toISOString();
    const newRecord = buildDefaultRecord(data, now);
    await insertSampleRow(newRecord);
    if (samplesCache) {
      samplesCache = { ts: Date.now(), data: [newRecord, ...samplesCache.data] };
    }
    return newRecord;
  },

  bulkCreateSamples: async (
    items: Array<
      Omit<RetainedSampleRecord, 'id' | 'createdAt' | 'updatedAt' | 'stabilityMilestones'> & {
        stabilityMilestones?: StabilityMilestone[];
      }
    >
  ): Promise<RetainedSampleRecord[]> => {
    if (items.length === 0) return [];
    await ensureRetainedD1Schema();
    const now = new Date().toISOString();
    const newRecords = items.map((item) => buildDefaultRecord(item, now));
    for (const rec of newRecords) {
      await insertSampleRow(rec);
    }
    if (samplesCache) {
      samplesCache = { ts: Date.now(), data: [...newRecords, ...samplesCache.data] };
    }
    return newRecords;
  },

  updateSample: async (
    id: string,
    partial: Partial<RetainedSampleRecord>
  ): Promise<RetainedSampleRecord | null> => {
    await ensureRetainedD1Schema();
    const list = await retainedService.getSamples(false);
    const existing = list.find((item) => item.id === id);
    if (!existing) return null;

    const nextCategory = partial.category || existing.category;
    const isFinishedGoods = nextCategory === 'finished_goods';
    const nextExpMonth = isFinishedGoods
      ? (partial.expirationMonth ||
          existing.expirationMonth ||
          (partial.expirationDate || existing.expirationDate).slice(0, 7))
      : undefined;
    const nextExpDate =
      isFinishedGoods && nextExpMonth
        ? getEndOfMonthDate(nextExpMonth) || partial.expirationDate || existing.expirationDate
        : partial.expirationDate || existing.expirationDate;
    const nextSamplingDate = isFinishedGoods ? undefined : partial.samplingDate ?? existing.samplingDate;
    const nextRetentionMonths = isFinishedGoods
      ? 12
      : partial.retentionPeriodMonths !== undefined
      ? partial.retentionPeriodMonths
      : existing.retentionPeriodMonths;

    const nextDeadline =
      partial.retentionDeadlineDate ||
      calculateRetentionDeadline(nextSamplingDate, nextRetentionMonths, nextExpDate, nextCategory, nextExpMonth);

    const updatedRecord: RetainedSampleRecord = {
      ...existing,
      ...partial,
      category: nextCategory,
      internalLotNumber: isFinishedGoods ? undefined : partial.internalLotNumber ?? existing.internalLotNumber,
      samplingDate: nextSamplingDate,
      expirationMonth: nextExpMonth,
      expirationDate: nextExpDate,
      retentionPeriodMonths: nextRetentionMonths,
      retentionDeadlineDate: nextDeadline,
      updatedAt: new Date().toISOString(),
    };

    await insertSampleRow(updatedRecord);
    if (samplesCache) {
      samplesCache = {
        ts: Date.now(),
        data: samplesCache.data.map((item) => (item.id === id ? updatedRecord : item)),
      };
    }
    return updatedRecord;
  },

  deleteSample: async (id: string): Promise<void> => {
    await ensureRetainedD1Schema();
    await cloudflareD1.query(`DELETE FROM retained_samples WHERE id = ?`, [id]);
    if (samplesCache) {
      samplesCache = {
        ts: Date.now(),
        data: samplesCache.data.filter((item) => item.id !== id),
      };
    }
  },

  disposeSample: async (id: string, reason: string, disposedBy: string): Promise<RetainedSampleRecord | null> => {
    return retainedService.updateSample(id, {
      status: 'DISPOSED',
      disposalDate: new Date().toISOString().slice(0, 10),
      disposalReason: reason,
      disposedBy,
    });
  },

  isExpiringSoon: (sample: RetainedSampleRecord, withinDays = 30): boolean => {
    if (sample.status === 'DISPOSED') return false;
    const deadline = retainedService.getEffectiveDeadline(sample);
    const daysToDeadline = getDaysRemaining(deadline);
    const daysToExpiry = getDaysRemaining(sample.expirationDate);
    return (daysToDeadline >= 0 && daysToDeadline <= withinDays) || (daysToExpiry >= 0 && daysToExpiry <= withinDays);
  },

  hasStabilityDue: (sample: RetainedSampleRecord, withinDays = 14): boolean => {
    if (sample.status === 'DISPOSED') return false;
    return (sample.stabilityMilestones || []).some((m) => {
      if (m.status !== 'PENDING') return false;
      const days = getDaysRemaining(m.targetDate);
      return days <= withinDays;
    });
  },

  calculateStats: (samples: RetainedSampleRecord[]): RetainedSampleStats => {
    const totalSamples = samples.length;
    let activeSamples = 0;
    let expiringSoonCount = 0;
    let stabilityDueCount = 0;
    let expiredCount = 0;
    let disposedCount = 0;

    const today = new Date().toISOString().slice(0, 10);

    samples.forEach((s) => {
      if (s.status === 'DISPOSED') {
        disposedCount++;
        return;
      }
      const deadline = retainedService.getEffectiveDeadline(s);
      if (deadline < today || s.expirationDate < today) {
        expiredCount++;
        return;
      }
      if (retainedService.isExpiringSoon(s, 30)) {
        expiringSoonCount++;
      }
      if (retainedService.hasStabilityDue(s, 14)) {
        stabilityDueCount++;
      }
      activeSamples++;
    });

    return {
      totalSamples,
      activeSamples,
      expiringSoonCount,
      stabilityDueCount,
      expiredCount,
      disposedCount,
    };
  },
};

